package com.z.aiphone;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/**
 * v4.6.0 聊天接力前台服务（dataSync，机主令「ChatForegroundService 负责 AI 请求的完整
 * 生命周期」的保活落地）：
 *
 * 【职责】聊天流刚交接给服务端的窗口期（退后台后服务端生成 ~30-90s）内保住本进程——
 * 系统不冻结/不 Doze 本进程，BgNotifyPoller 的轮询线程持续在跑，服务端接力回复一入队
 * 通知即到即弹（heads-up），不用等用户点回 APP。窗口期过后自动收摊（绝不常驻）。
 *
 * 【生命周期】
 * - 拉起：ChatStreamRelay.onAppBackgrounded（Activity onStop 且有活跃流交接）——只在
 *   「真正退后台 + 有流在跑」时出现，前台聊天绝不弹任何常驻通知；
 * - 收摊（三条件任一）：
 *   ① MainActivity.onStart（用户回前台——前台进程本来就活着，通知交还网页 JS）；
 *   ② 无活跃流且静默 ≥120s（服务端生成窗口已过、通知已弹完）；
 *   ③ 硬上限 10 分钟（Android 14+ dataSync 有系统级时长限制，10 分钟远在红线内）。
 *
 * 【Android 14+ 合规】前台服务必须声明类型：本服务用 dataSync（流式回复接力的数据同步
 * 语义）；FOREGROUND_SERVICE + FOREGROUND_SERVICE_DATA_SYNC 权限已在 Manifest 声明。
 * 通知走 IMPORTANCE_MIN 静默通道（不响不弹不浮，只在通知栏收一行——「你的宝宝
 * 正在回复⌯>𖥦<⌯💬」，点击回 APP）。
 *
 * v4.7.0（机主令：通知右侧头像统一 + 文案全套换新）：右侧 AI 头像与消息通知同一
 * 取图链（NotifyAvatars.resolveLargeIcon 四级链：登记簿真照片 → 角色名首字 →
 * 内置默认头像）——最近聊天的角色键在登记簿里（聊天页挂载时 registerNotifyAvatar
 * 常驻登记），这里按「最近会话」取到后 setLargeIcon 圆形展示；文案换机主新令：
 * 标题「小宝正在輸入中^•𖥦<^੭」/正文「i love u〃•ω‹〃ovu cove」（v4.8.1 机主令再换新）。
 */
public class ChatRelayService extends Service {

    private static final String CHANNEL_ID = "chat_relay";
    private static final int NOTIFY_ID = 7793;

    /** 无活跃流时的静默期上限：服务端生成窗口（快 30s / 慢 90s）+ 轮询间隔余量 */
    private static final long QUIET_STOP_MS = 120_000L;
    /** 硬上限（防任何边界导致常驻） */
    private static final long HARD_STOP_MS = 10 * 60_000L;
    /** 停止条件巡检间隔 */
    private static final long CHECK_MS = 15_000L;

    /** 实例存活标记（幂等拉起用；跨组件静态可见） */
    private static volatile boolean running = false;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable stopCheck = new Runnable() {
        @Override
        public void run() {
            try {
                if (!ChatStreamRelay.hasActive()
                        && System.currentTimeMillis() - ChatStreamRelay.lastActivityAt() >= QUIET_STOP_MS) {
                    stopSelf();
                    return;
                }
            } catch (Throwable ignored) {
                // 判定异常按继续巡检处理（下次再判）
            }
            handler.postDelayed(this, CHECK_MS);
        }
    };
    private long startedAt = 0L;

    /** 拉起本服务（ChatStreamRelay 交接时调用；已在跑则幂等跳过） */
    public static void startIfNotRunning(Context ctx) {
        try {
            if (ctx == null || running) return;
            Intent i = new Intent(ctx.getApplicationContext(), ChatRelayService.class);
            if (Build.VERSION.SDK_INT >= 26) {
                ctx.getApplicationContext().startForegroundService(i);
            } else {
                ctx.getApplicationContext().startService(i);
            }
        } catch (Throwable ignored) {
            // 拉起失败不影响交接本体（进程可能仍存活几分钟，通知照常）
        }
    }

    /** 用户回前台（MainActivity.onStart）：通知交还网页 JS，服务收摊 */
    public static void stopIfRunning(Context ctx) {
        try {
            if (ctx == null || !running) return;
            ctx.getApplicationContext().stopService(new Intent(ctx.getApplicationContext(), ChatRelayService.class));
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        startedAt = System.currentTimeMillis();
        startForegroundNotify();
        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                // 硬上限（防任何边界导致常驻；dataSync 系统红线 6 小时，10 分钟远在其内）
                try {
                    if (System.currentTimeMillis() - startedAt >= HARD_STOP_MS) {
                        stopSelf();
                        return;
                    }
                } catch (Throwable ignored) {
                }
                handler.postDelayed(this, 60_000L);
            }
        }, 60_000L);
        handler.postDelayed(stopCheck, CHECK_MS);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForegroundNotify();
        // START_NOT_STICKY：本服务是「交接窗口保活」而非守护——进程死了说明窗口已过或
        // 系统资源紧张，重建无意义（服务端 pending 队列仍在，回前台 pullBgPending 补投）。
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** 前台通知（IMPORTANCE_MIN 静默：不响不弹不浮，通知栏收一行；点击回 APP）。
     *  v4.7.0：右侧圆形 AI 头像（最近会话角色）+ 机主新文案。 */
    private void startForegroundNotify() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID, "聊天回复保活", NotificationManager.IMPORTANCE_MIN);
                ch.setDescription("AI 回复后台接收期间保活（自动收摊，不常驻）");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(this, CHANNEL_ID)
                    : new Notification.Builder(getApplicationContext());
            b.setSmallIcon(R.drawable.ic_stat_cove)
                    .setContentTitle("小宝正在輸入中^•𖥦<^੭")
                    .setContentText("i love u〃•ω‹〃ovu cove")
                    .setPriority(Notification.PRIORITY_MIN)
                    .setOngoing(true)
                    .setContentIntent(android.app.PendingIntent.getActivity(
                            this, 0,
                            new Intent(this, MainActivity.class)
                                    .setPackage(getPackageName())
                                    .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                            android.app.PendingIntent.FLAG_IMMUTABLE));
            // v4.7.0 右侧圆形 AI 头像：最近会话角色的登记簿真照片四级链（与消息通知同源）。
            // 登记簿键 = 会话键（wx:xxx / qq:xxx / sms:c:xxx）——最近会话键在 bg_notify/last_session
            // （聊天页挂载时 JS 经 noteChatStreamActive/beacon 同步的键，与轮询器同份配置）。
            // 任何一步失败都不带头像（静默状态行，绝不因头像砸了 startForeground）。
            try {
                String roleKey = readLastSessionKey();
                String roleTitle = readLastSessionTitle();
                if (roleKey != null || roleTitle != null) {
                    Bitmap av = NotifyAvatars.resolveLargeIcon(
                            this, null,
                            roleTitle == null ? "TA" : roleTitle,
                            roleKey, roleTitle);
                    if (av != null) b.setLargeIcon(NotifyAvatars.circularize(av));
                }
            } catch (Throwable ignored) {
                // 头像尽力而为：失败不带（状态行本体优先）
            }
            Notification n = b.build();
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFY_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIFY_ID, n);
            }
        } catch (Throwable ignored) {
            // 通知构建失败也要保住 startForeground（否则 ANR + 服务被杀）
            try {
                Notification.Builder b = Build.VERSION.SDK_INT >= 26
                        ? new Notification.Builder(this, CHANNEL_ID)
                        : new Notification.Builder(getApplicationContext());
                b.setSmallIcon(R.drawable.ic_stat_cove);
                startForeground(NOTIFY_ID, b.build());
            } catch (Throwable ignored2) {
                // 兜底也失败：让系统处理（本服务非关键路径）
            }
        }
    }

    /** 最近会话键（bg_notify/last_session——JS 聊天页挂载时同步；空返回 null） */
    private static String readLastSessionKey() {
        try {
            Context ctx = ChatStreamRelay.lastAppContext();
            if (ctx == null) return null;
            SharedPreferences sp = ctx.getSharedPreferences("bg_notify", Context.MODE_PRIVATE);
            String raw = sp.getString("last_session", "");
            if (raw == null || raw.trim().isEmpty()) return null;
            return raw.trim();
        } catch (Throwable t) {
            return null;
        }
    }

    /** 最近会话角色名（bg_notify/last_session_title——JS 聊天页挂载时同步；空返回 null） */
    private static String readLastSessionTitle() {
        try {
            Context ctx = ChatStreamRelay.lastAppContext();
            if (ctx == null) return null;
            SharedPreferences sp = ctx.getSharedPreferences("bg_notify", Context.MODE_PRIVATE);
            String raw = sp.getString("last_session_title", "");
            if (raw == null || raw.trim().isEmpty()) return null;
            return raw.trim();
        } catch (Throwable t) {
            return null;
        }
    }

    /** 供 JS 桥同步「最近会话」用（NativePerceptionPlugin.setBgNotifyConfig 落盘） */
    static void noteLastSession(String sessionKey, String title) {
        try {
            Context ctx = ChatStreamRelay.lastAppContext();
            if (ctx == null) return;
            SharedPreferences sp = ctx.getSharedPreferences("bg_notify", Context.MODE_PRIVATE);
            SharedPreferences.Editor ed = sp.edit();
            if (sessionKey != null && !sessionKey.trim().isEmpty()) ed.putString("last_session", sessionKey.trim());
            if (title != null && !title.trim().isEmpty()) ed.putString("last_session_title", title.trim());
            ed.apply();
        } catch (Throwable ignored) {
        }
    }
}
