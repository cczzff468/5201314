package com.z.aiphone;

import android.content.Context;
import android.content.SharedPreferences;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * v4.6.0（机主令「App 切后台 AI 不回复」根修·原生交接链）：
 *
 * 【病根】AI 回复由 WebView JS 发起（fetch /api/chat 流式读）。切后台后 WebView JS 被冻结
 * ——visibilitychange / pagehide / freeze 三个 JS 交接闸在「秒冻结」ROM 上经常一个都没跑成，
 * 服务端从没接管生成 → 回复彻底死在半路（机主实测：等再久，只要 AI 没发出一条，一切后台就再也不回）。
 *
 * 【方案】把交接闸从 JS 搬到原生生命周期：
 * - JS 流开始（beginChatStream）→ 经桥 noteChatStreamActive 把【完整接力请求体】
 *   （与 JS beacon 完全同构的 {mode:'generate', sessionKey, payload, meta}）登记到本类；
 * - MainActivity.onStop（原生回调，永远触发，不依赖 WebView JS 存活）→ onAppBackgrounded：
 *   对每条活跃流直接在原生侧 POST {base}/api/chat/bg（HttpURLConnection，交接请求本体
 *   由原生网络栈发出，冻结不了），POST 成功后 evaluateJavascript 调
 *   window.onNativeChatHandoff(sessionKey) 把本地流作废（WebView 冻结期间脚本排队，
 *   解冻时执行——与 JS 侧 handoffStreamsToBgRelay 同一作废口径，防双回复）；
 * - 服务端接管生成 → pending 队列 → BgNotifyPoller 轮询弹 heads-up 通知 →
 *   用户回前台聊天页 pullBgPending 统一投递（收到即渲染 + CSS 淡入）。
 *
 * 【保活】交接后拉起 ChatRelayService（dataSync 前台服务）——退后台期间系统不冻结本进程，
 * BgNotifyPoller 才有活的进程可轮询（通知即到即弹，不等回前台）。
 *
 * 【幂等】与 JS beacon 双发安全：服务端 generating 集合去重（先到者生效）；
 * JS 侧交接（handoffStreamsToBgRelay）会经 noteChatStreamDone 撤销登记——
 * 先跑成的一侧生效，另一侧空转。noteDone/重复 noteActive 幂等。
 */
public final class ChatStreamRelay {

    /** 与 BgNotifyPoller 同一份配置（setBgNotifyConfig 落的 base URL） */
    private static final String PREFS = "bg_notify";
    private static final String KEY_URL = "url";
    /** 交接 POST 超时 */
    private static final int HTTP_TIMEOUT_MS = 10_000;
    /** 请求体硬上限（与 JS fitBeaconPayload 同预算；防御性兜底） */
    private static final int BODY_MAX_BYTES = 200 * 1024;
    /** 单线程串行（交接请求互不抢连接；进程级单例） */
    private static final ExecutorService POOL = Executors.newSingleThreadExecutor();

    /** 会话键 → 完整接力请求体 JSON（POST /api/chat/bg 的 body 原文） */
    private static final Map<String, String> ACTIVE = new HashMap<>();
    /** 最近一次登记/交接/撤销时刻（ChatRelayService 静默期判定用） */
    private static volatile long lastActivityAt = 0L;
    /** 进程级应用上下文（noteActive 时缓存；ChatRelayService 读 bg_notify 配置用） */
    private static volatile Context appCtx = null;

    private ChatStreamRelay() {
    }

    /** 是否还有活跃流（交接后清空；ChatRelayService 停止判定用） */
    public static boolean hasActive() {
        synchronized (ChatStreamRelay.class) {
            return !ACTIVE.isEmpty();
        }
    }

    /** 最近一次活动时刻（ChatRelayService 静默期判定用） */
    public static long lastActivityAt() {
        return lastActivityAt;
    }

    /**
     * 流开始/进行中（JS beginChatStream / 工具轮快照刷新）：
     * 登记【完整接力请求体】。不拉服务（前台进程本来就活着；服务在真正退后台交接时才拉起，
     * 前台聊天不弹任何常驻通知）。
     */
    public static void noteActive(Context ctx, String sessionKey, String bodyJson) {
        try {
            if (ctx == null || sessionKey == null || sessionKey.trim().isEmpty()) return;
            if (bodyJson == null || bodyJson.trim().isEmpty()) return;
            if (bodyJson.length() > BODY_MAX_BYTES) return; // 防御性：异常巨体直接不登记（不炸内存）
            appCtx = ctx.getApplicationContext(); // v4.7.0：进程级上下文缓存（ChatRelayService 读配置用）
            synchronized (ChatStreamRelay.class) {
                ACTIVE.put(sessionKey, bodyJson);
            }
            lastActivityAt = System.currentTimeMillis();
        } catch (Throwable ignored) {
            // 登记绝不抛异常波及桥调用
        }
    }

    /** 进程级应用上下文（未初始化返回 null；跨组件静态可见） */
    public static Context lastAppContext() {
        return appCtx;
    }

    /** 流结束（finalize/error/换号中止/JS 侧已交接）：撤销登记——onStop 不再原生交接（防双发） */
    public static void noteDone(String sessionKey) {
        try {
            if (sessionKey == null || sessionKey.trim().isEmpty()) return;
            synchronized (ChatStreamRelay.class) {
                ACTIVE.remove(sessionKey);
            }
            lastActivityAt = System.currentTimeMillis();
        } catch (Throwable ignored) {
        }
    }

    /**
     * MainActivity.onStop（退后台/锁屏）调用：原生交接全部活跃流。
     * 单线程池串行 POST；成功后经 evaluateJavascript 作废本地流 + 拉起 ChatRelayService
     * 保进程（退后台期间 BgNotifyPoller 轮询弹通知）。
     */
    public static void onAppBackgrounded(Context ctx) {
        try {
            if (ctx == null) return;
            final Context app = ctx.getApplicationContext();
            final Map<String, String> snapshot = new HashMap<>();
            synchronized (ChatStreamRelay.class) {
                if (ACTIVE.isEmpty()) return;
                snapshot.putAll(ACTIVE);
            }
            lastActivityAt = System.currentTimeMillis();
            for (Map.Entry<String, String> e : snapshot.entrySet()) {
                final String sessionKey = e.getKey();
                final String bodyJson = e.getValue();
                POOL.execute(() -> {
                    boolean ok = false;
                    try {
                        ok = postRelay(app, bodyJson);
                    } catch (Throwable ignored) {
                        ok = false;
                    }
                    // 交接成功：撤销登记（防二次 onStop 重复交接 → 生成完成后重复 POST 会再次生成）
                    // + 作废 WebView 本地流（冻结期间脚本排队，解冻执行——服务端队列是唯一事实源）
                    if (ok) {
                        noteDone(sessionKey);
                        MainActivity.pushNativeChatHandoff(sessionKey);
                    }
                    // 失败保留登记（下轮 onStop/JS beacon 兜底；服务端从没接管，本地流解冻后照旧可用）
                });
            }
            // 保活：交接在途——拉起 dataSync 前台服务（进程不被冻结/Doze，通知即到即弹）
            try {
                ChatRelayService.startIfNotRunning(app);
            } catch (Throwable ignored) {
                // 保活失败不影响交接本体（进程仍可能在几分钟内活着）
            }
        } catch (Throwable ignored) {
            // onStop 里任何异常吞掉（不波及生命周期）
        }
    }

    /** 原生 POST {base}/api/chat/bg（body 原文 = JS beacon 同构请求体）；2xx = 成功 */
    private static boolean postRelay(Context appCtx, String bodyJson) {
        HttpURLConnection conn = null;
        try {
            String base = relayBase(appCtx);
            if (base == null) return false;
            conn = (HttpURLConnection) new URL(base + "/api/chat/bg").openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(HTTP_TIMEOUT_MS);
            conn.setReadTimeout(HTTP_TIMEOUT_MS);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            byte[] payload = bodyJson.getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(payload.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
                os.flush();
            }
            int code = conn.getResponseCode();
            return code >= 200 && code < 300;
        } catch (Throwable t) {
            return false;
        } finally {
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    /** 服务器 origin（bg_notify/url——JS setBgNotifyConfig 周期同步；无效返回 null） */
    private static String relayBase(Context appCtx) {
        try {
            SharedPreferences sp = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String base = sp.getString(KEY_URL, null);
            if (base == null) return null;
            String u = base.trim();
            while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
            if (!u.startsWith("http://") && !u.startsWith("https://")) return null;
            if (u.length() < 12) return null;
            return u;
        } catch (Throwable t) {
            return null;
        }
    }
}
