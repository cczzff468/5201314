package com.z.aiphone;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.app.AppOpsManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.Process;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.app.NotificationCompat;
import androidx.core.graphics.drawable.RoundedBitmapDrawable;
import androidx.core.graphics.drawable.RoundedBitmapDrawableFactory;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * 应用锁定遮罩服务（v2.0.0 去 Shizuku 化核心 / v2.2.0 「点击立即弹回桌面」重构）：
 * 真机「吃醋锁 / 应用锁定」的原生引擎。
 *
 * 【v2.2.0 拦截闭环（机主规格）】
 *   1) 双通道实时感知前台应用：
 *      - 无障碍事件流（AiAccessibilityService TYPE_WINDOW_STATE_CHANGED →
 *        notifyForegroundHit 静态钩子，零延迟）；
 *      - UsageStats 事件流轮询兜底（无障碍未开启时 2s 一轮）。
 *   2) 检测到锁定名单内的应用一露头 → 【立刻】双动作：
 *      - ACTION_MAIN + CATEGORY_HOME 弹回手机桌面（建锁前置校验悬浮窗权限，
 *        持有 overlay 视图 = 可见窗口，豁免 Android 10+ 后台启动限制）；
 *      - 紧接着弹出全局全屏拦截窗（TYPE_APPLICATION_OVERLAY，盖在桌面之上）：
 *        AI 质问文案 + 真实倒计时（每秒刷新）+【去哄哄 TA】（拉起本 App 直达聊天）+
 *        【我知道了】（收起遮罩，回桌面）。
 *      绝不等用户在被锁应用里做任何操作。
 *   3) 每拦截一次（用户反复手贱点被锁 App）→ openAttempts++ 且逐次落盘
 *      lock-attempt 事件（带第 N 次），JS 醒来后经 jealousyGuardDrainEvents
 *      取走 → AI 收到信号按人设记忆发消息（网页侧 real-app-freeze 处理）。
 *      v6.6 计数口径根修：① engage 时刻（锁决定下达时机主正在被锁 App 里，TA 没点）
 *      不计数，踢出+弹窗立即执行；② 5s 内无真实触摸证据 = 被动打开（系统/广告自动拉起）
 *      不计数，落 passive-open 事件备查。
 *   4) 到期（unlockAt）自动解锁并落盘 native-unlock 事件（JS 对账清记录）。
 *
 * 【与 JS 侧分工】建锁/续锁/解锁都由 JS 发起（经插件 lockApp / jealousyGuardSyncLock /
 * unlockApp 把 pkg/unlockAt/charName/message/contactId/app/src 同步过来；v2.6 多锁：
 * 同 pkg=upsert 续时、不同 pkg=追加——可同时锁任意数量；解锁可带 unlockPkg（单个解）
 * 或 scope=jealousy/ai（按来源拆锁）或不带（全局解，旧契约））。
 * 本服务只负责原生兜底：WebView 被杀/冻结时锁依然生效（前台服务独立于 WebView 存活）。
 *
 * 【v6.6 聊天锁（chat-lock）】JS 经插件 chatLockStart / chatLockStop 下发：机主被锁在本
 * App 聊天里——切到任何真机 App（白名单：电话/系统弹窗/输入法/安装器放行）→ 秒踢回桌面 +
 * 1.5s 后拉回本 App + 逃逸计数（chat-lock-attempt 事件）；倒计时到点/手动解除 →
 * chat-lock-released 事件。独立于锁表（locks）——两套机制并行互不干扰。
 *
 * 【安全】只锁 JS 指定的包名（^[\w.]+$ 校验，多锁逐把校验）；遮罩只覆盖不劫持数据；
 * 永不锁 com.android.systemui / 自身 / 拨号（锁屏界面被盖住会变成砖）。
 */
public class LockOverlayService extends Service {

    // ================= Intent extras / 静态锁状态 =================

    private static final String EXTRA_PKG = "pkg";
    private static final String EXTRA_UNLOCK_AT = "unlockAt";
    private static final String EXTRA_CHAR_NAME = "charName";
    private static final String EXTRA_MESSAGE = "message";
    /** v2.2.0：锁定者联系人 id + 所在 App（去哄哄按钮拉起本 App 后直达对应聊天） */
    private static final String EXTRA_CONTACT_ID = "contactId";
    private static final String EXTRA_APP_KIND = "appKind";
    /** v2.4.2 极简黑白灰拦截窗：锁定者头像 dataURL（网页侧联系人头像透传；空 = 首字 monogram 兜底） */
    private static final String EXTRA_AVATAR = "avatar";
    /** v2.6 多锁：锁来源（'jealousy'=吃醋锁状态机 / 'ai'=freezeRealApp 工具锁）。
     *  吃醋锁闲时同步只拆自己的锁，AI 工具锁互不干扰——「锁任意数量、同时锁」的共存基石。 */
    private static final String EXTRA_SRC = "src";
    /** v2.6 多锁：单锁解锁指令的 extras——「解锁哪个包」「按来源范围解（jealousy/ai）」。
     *  注意键名刻意不复用「pkg」（旧 syncLockInner 只认 pkg 且非空=建锁：新键对旧 APK
     *  完全不可见 → 旧 APK 行为 = 全局解锁旧行为，绝不误当锁指令）。 */
    private static final String EXTRA_UNLOCK_PKG = "unlockPkg";
    private static final String EXTRA_SCOPE = "scope";
    /** v2.6 多锁：intent 模式（"unlock"=解锁指令；缺省=旧锁契约） */
    private static final String EXTRA_MODE = "mode";
    private static final String MODE_UNLOCK = "unlock";
    /** v6.6 聊天锁：intent 模式（"chat-lock"=聊天锁拉起指令——只点亮轮询循环，不建锁/不解锁） */
    private static final String MODE_CHAT_LOCK = "chat-lock";

    /** 静态锁状态（跨实例共享；JS 经插件读写）→ v2.6 多锁：全部并入 LockEntry 按包名存表 */

    /** v2.6 多锁（机主令「锁应用可以锁任意数量，可以同时锁」）：单锁时代的全部 static
     *  字段（lockPkg/unlockAt/charName/…）收进 LockEntry，按 pkg 存入 ConcurrentHashMap；
     *  同一 pkg 重复建锁 = upsert（续时/换文案），不同 pkg 互不顶掉。快照/桥层保留
     *  单锁兼容形态（snapshot.pkg/unlockAt 取「主锁」），旧 WebView 零改动可用。 */
    public static final class LockEntry {
        public String pkg = "";
        /** 0 = 直到哄好（不判到期） */
        public long unlockAt = 0L;
        public String charName = "";
        public String message = "";
        public String contactId = "";
        /** 'wx' | 'qq' | 'sms'（空 = 无去哄哄按钮） */
        public String appKind = "";
        /** v2.2.5 F-2：被锁应用的中文应用名（PackageManager 标题；拦截窗标题用，不再裸显包名） */
        public String appLabel = "";
        /** 'jealousy' | 'ai'（缺省视为吃醋锁——旧单锁无从判来源） */
        public String src = "jealousy";
        /** v2.4.2 头像 dataURL（syncLock 透传；引擎线程解码成 avatarBmp） */
        public String avatarData = "";
        /** 头像位图（解码缓存；null = 用角色名首字 monogram 兜底） */
        public volatile Bitmap avatarBmp;
        /** 遮罩期间用户真实点开该被锁 App 的总次数（v2.4.2 语义：只在「真实进入」时 +1） */
        public int openAttempts = 0;
        /** v2.4.2 尝试次数语义根修：只有「不在→在」的真实跳变才算一次新尝试（字段语义见类头注释） */
        public boolean onLockedSticky = false;
        /** 两次尝试计数的最小间隔时间戳（防 kickHome 瞬间 ROM 把应用带回前台的抖动连计） */
        public long lastAttemptCountAt = 0L;
    }

    /** 活跃锁表（pkg → LockEntry；跨实例共享，JS 经插件读写）。静态表是多锁唯一事实源：
     *  syncLock/unlock 在桥线程直接 upsert/remove + 落盘，服务实例只负责轮询/遮罩。 */
    private static final java.util.concurrent.ConcurrentHashMap<String, LockEntry> locks =
            new java.util.concurrent.ConcurrentHashMap<>();
    /** 锁表读写的互斥锁（upsert/解锁/重梳串行化，防并发写盘交叉覆盖） */
    private static final Object LOCKS_MUTEX = new Object();

    // ================= v6.6 聊天锁原生守护（chat-lock） =================

    /**
     * v6.6 聊天锁（机主被锁在本 App 聊天里）：独立于锁表（locks）——两套机制并行互不干扰。
     * tick 轮询里做逃逸判定（fg 既非本 App 又非放行白名单 → 踢回 + 拉回本 App + 逃逸计数）。
     * 状态落自己的 "chat_lock" prefs（active+unlockAt+attempts 三键最小集——服务重启/
     * START_STICKY 回拉后重梳接续，直到到期才清）。
     */
    private static volatile boolean chatLockActive = false;
    private static volatile long chatLockUnlockAt = 0L;
    private static volatile int chatLockAttempts = 0;
    /** v6.6 聊天锁动作防抖（踢回+拉回共用时刻：3s 内只动作一次，防事件风暴/连环踢） */
    private static volatile long lastChatLockAt = 0L;

    /**
     * v6.6 聊天锁放行白名单（永不拦截）：电话/系统弹窗/输入法/安装器必须放行——
     * 来电和系统授权弹窗总不能拦。自身包名由 fg 判定本身放行。
     */
    private static final Pattern CHAT_LOCK_WHITELIST = Pattern.compile(
            "(incallui|dialer|contacts|mms|telecom|systemui|keyguard|inputmethod|packageinstaller|permissioncontroller)",
            Pattern.CASE_INSENSITIVE);

    /** v6.6 聊天锁持久化文件 + 键（镜像 jealousy_guard 的 prefs 存法） */
    private static final String CHAT_PREFS_NAME = "chat_lock";
    private static final String KEY_CHAT_ACTIVE = "chat_active";
    private static final String KEY_CHAT_UNLOCK_AT = "chat_unlock_at";
    private static final String KEY_CHAT_ATTEMPTS = "chat_attempts";

    /** v6.6 聊天锁状态落盘（active 时写入三键；非 active 整文件清空；start/stop/到期/计数时调用） */
    private static void persistChatLock(Context ctx) {
        try {
            Context app = ctx != null ? ctx : appCtx;
            if (app == null) return;
            SharedPreferences.Editor ed = app.getSharedPreferences(CHAT_PREFS_NAME, MODE_PRIVATE).edit();
            if (chatLockActive) {
                ed.putBoolean(KEY_CHAT_ACTIVE, true);
                ed.putLong(KEY_CHAT_UNLOCK_AT, chatLockUnlockAt);
                ed.putInt(KEY_CHAT_ATTEMPTS, chatLockAttempts);
            } else {
                ed.clear();
            }
            ed.apply();
        } catch (Throwable ignored) {
        }
    }

    /**
     * v6.6 读持久化聊天锁状态（返回 true = 原地恢复；已到期/脏数据 → 清记录返回 false）。
     * 仅在 onStartCommand 重梳路径调用（进程回收后静态位已重置，appCtx 必已赋值）。
     */
    private static boolean loadChatLock(Context ctx) {
        try {
            Context app = ctx != null ? ctx : appCtx;
            if (app == null) return false;
            SharedPreferences sp = app.getSharedPreferences(CHAT_PREFS_NAME, MODE_PRIVATE);
            if (!sp.getBoolean(KEY_CHAT_ACTIVE, false)) return false;
            long ua = sp.getLong(KEY_CHAT_UNLOCK_AT, 0L);
            if (ua != 0 && System.currentTimeMillis() >= ua) {
                // 已到期：直接清陈旧记录（JS 侧自有 unlockAt 对账；不另发事件免与 tick 到期事件重复）
                sp.edit().clear().apply();
                return false;
            }
            chatLockUnlockAt = ua;
            chatLockAttempts = Math.max(0, sp.getInt(KEY_CHAT_ATTEMPTS, 0));
            chatLockActive = true;
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    private static volatile boolean serviceRunning = false;
    private static volatile boolean overlayShowing = false;
    /** v2.6：当前遮罩展示的是哪把锁的拦截窗（换锁目标时先撤旧窗再上新窗） */
    private static volatile String overlayPkg = null;
    /** 两次尝试计数的最小间隔（防 kickHome 瞬间 ROM 把应用带回前台的抖动连计） */
    private static final long MIN_ATTEMPT_INTERVAL_MS = 2_500L;

    /** 按包名取锁（无 = null） */
    static LockEntry entryOf(String pkg) {
        return pkg == null ? null : locks.get(pkg);
    }

    /** 主锁（快照/旧单锁兼容字段取值）：吃醋锁优先（旧 JS deviceLockState 按 st.pkg
     *  对账的是吃醋锁）；无吃醋锁时取最早到期的一条（最紧急）。表空 = null。 */
    static LockEntry primaryEntry() {
        LockEntry best = null;
        for (LockEntry e : locks.values()) {
            boolean bestJealousy = best != null && "jealousy".equals(best.src);
            if ("jealousy".equals(e.src)) {
                if (best == null || !bestJealousy || urgency(e) < urgency(best)) best = e;
            } else if (best == null || !bestJealousy) {
                if (best == null || urgency(e) < urgency(best)) best = e;
            }
        }
        return best;
    }

    /** 到期紧急度（unlockAt=0 锁到哄好 → 视为最不紧急） */
    private static long urgency(LockEntry e) {
        return e.unlockAt == 0 ? Long.MAX_VALUE : e.unlockAt;
    }

    /** 事件落盘（协议与旧 JealousyGuardService 兼容：native-unlock / lock-shown / lock-attempt / degrade） */
    private static final String PREFS_NAME = "jealousy_guard"; // 沿用旧文件名：旧事件一并兼容
    private static final String EVENTS_KEY = "events";
    private static final int EVENT_RING_MAX = 50;

    /** v2.4.34 拦截计数全局同步（机主令「计数器必须全局同步」）：同一把锁
     *  （pkg+unlockAt 相同 = 同一次锁定事件）的尝试次数落盘，服务重启/START_STICKY
     *  回拉重梳后计数接续累计，不再归零重来。换锁（不同 pkg/unlockAt）自然从 0 起算。 */
    private static final String KEY_ATTEMPTS_COUNT = "attempts_count";
    private static final String KEY_ATTEMPTS_LOCK = "attempts_lock_id";
    /** v2.6 多锁计数表：{ "pkg#unlockAt": count }（v2.4.34 单槽字段迁移为 JSON Map——
     *  多把锁各自独立累计互不覆盖；旧单槽首读自动迁入） */
    private static final String KEY_ATTEMPTS_MAP = "attempts_map";

    /** 读计数表（含 v2.4.34 旧单槽迁移：首读把旧 attempts_count/attempts_lock_id 并入） */
    private static JSONObject attemptsMap(SharedPreferences sp) {
        JSONObject m = new JSONObject();
        try {
            String raw = sp.getString(KEY_ATTEMPTS_MAP, null);
            if (raw != null) {
                JSONObject parsed = new JSONObject(raw);
                java.util.Iterator<String> it = parsed.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    m.put(k, parsed.optInt(k, 0));
                }
            } else {
                // 旧单槽迁移（迁入后旧键顺手清掉，幂等）
                String legacyId = sp.getString(KEY_ATTEMPTS_LOCK, "");
                int legacyCount = sp.getInt(KEY_ATTEMPTS_COUNT, 0);
                if (!legacyId.isEmpty() && legacyCount > 0) {
                    m.put(legacyId, legacyCount);
                    sp.edit().remove(KEY_ATTEMPTS_COUNT).remove(KEY_ATTEMPTS_LOCK).apply();
                }
            }
        } catch (Throwable ignored) {
        }
        return m;
    }

    /** 同一把锁的尝试计数落盘（pkg#unlockAt 为锁身份；计 1 存 1，绝不丢；多锁各存各的） */
    private static void saveAttempts(Context ctx, String pkg, long ua, int count) {
        try {
            Context app = ctx != null ? ctx : appCtx;
            if (app == null) return;
            SharedPreferences sp = app.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            JSONObject m = attemptsMap(sp);
            m.put(pkg + "#" + ua, Math.max(0, count));
            sp.edit().putString(KEY_ATTEMPTS_MAP, m.toString()).apply();
        } catch (Throwable ignored) {
        }
    }

    /** 重梳/建锁时按锁身份找回已累计的尝试次数（不同锁身份 = 0） */
    private static int restoreAttempts(Context ctx, String pkg, long ua) {
        try {
            Context app = ctx != null ? ctx : appCtx;
            if (app == null) return 0;
            SharedPreferences sp = app.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            return Math.max(0, attemptsMap(sp).optInt(pkg + "#" + ua, 0));
        } catch (Throwable t) {
            return 0;
        }
    }

    /** v2.6 解锁时清掉该把锁的尝试计数（下次建锁从 0 起算；不动其他锁的计数） */
    private static void clearAttemptsFor(Context ctx, String pkg) {
        try {
            Context app = ctx != null ? ctx : appCtx;
            if (app == null || pkg == null) return;
            SharedPreferences sp = app.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            JSONObject m = attemptsMap(sp);
            String prefix = pkg + "#";
            boolean changed = false;
            java.util.Iterator<String> it = m.keys();
            while (it.hasNext()) {
                if (it.next().startsWith(prefix)) {
                    it.remove();
                    changed = true;
                }
            }
            if (changed) sp.edit().putString(KEY_ATTEMPTS_MAP, m.toString()).apply();
            sp.edit().remove(KEY_ATTEMPTS_COUNT).remove(KEY_ATTEMPTS_LOCK).apply(); // 旧单槽顺手清
        } catch (Throwable ignored) {
        }
    }

    /** 全部计数清空（全局解锁用） */
    private static void clearAttemptsAll(Context ctx) {
        try {
            Context app = ctx != null ? ctx : appCtx;
            if (app == null) return;
            app.getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .edit().remove(KEY_ATTEMPTS_MAP)
                    .remove(KEY_ATTEMPTS_COUNT).remove(KEY_ATTEMPTS_LOCK).apply();
        } catch (Throwable ignored) {
        }
    }

    /** v2.1.0 锁状态持久化（重启重梳用）：syncLock 建锁时写入、解锁时清空；
     * BootReceiver 开机后据此把重启前还活跃的吃醋锁重新武装。
     * v2.6 多锁：新键 active_locks = JSON 数组（每把锁一条对象）；下列旧单锁键保留作
     * 迁移源（首读并入数组后即清——本 APK 重梳只读新键）。 */
    private static final String KEY_ACTIVE_PKG = "active_pkg";
    private static final String KEY_ACTIVE_UNLOCK_AT = "active_unlock_at";
    private static final String KEY_ACTIVE_CHAR = "active_char";
    private static final String KEY_ACTIVE_MSG = "active_msg";
    private static final String KEY_ACTIVE_CONTACT = "active_contact";
    private static final String KEY_ACTIVE_APP_KIND = "active_app_kind";
    /** v2.4.2 拦截窗头像（重启重梳后头像不丢；超大头像不落盘只走会话内透传） */
    private static final String KEY_ACTIVE_AVATAR = "active_avatar";
    /** v2.6 多锁：活跃锁数组（[{pkg,unlockAt,charName,message,contactId,appKind,appLabel,src,avatar}]） */
    private static final String KEY_ACTIVE_LOCKS = "active_locks";

    /** 锁表落盘（静态表 → active_locks JSON 数组；表空则移除键） */
    private static void persistLocks(Context ctx) {
        try {
            Context app = ctx != null ? ctx : appCtx;
            if (app == null) return;
            JSONArray arr = new JSONArray();
            for (LockEntry e : locks.values()) {
                JSONObject o = new JSONObject();
                o.put("pkg", e.pkg);
                o.put("unlockAt", e.unlockAt);
                o.put("charName", e.charName);
                o.put("message", e.message);
                o.put("contactId", e.contactId);
                o.put("appKind", e.appKind);
                o.put("appLabel", e.appLabel);
                o.put("src", e.src);
                // 头像 ≤ 300KB 才落盘（与旧 KEY_ACTIVE_AVATAR 同款约束；超大只走会话内透传）
                o.put("avatar", e.avatarData != null && e.avatarData.length() <= 300_000 ? e.avatarData : "");
                arr.put(o);
            }
            SharedPreferences.Editor ed = app.getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit();
            if (arr.length() == 0) {
                ed.remove(KEY_ACTIVE_LOCKS);
                // 旧单锁键一并清（迁移完成/表空的共同出口）
                ed.remove(KEY_ACTIVE_PKG).remove(KEY_ACTIVE_UNLOCK_AT).remove(KEY_ACTIVE_CHAR)
                        .remove(KEY_ACTIVE_MSG).remove(KEY_ACTIVE_CONTACT)
                        .remove(KEY_ACTIVE_APP_KIND).remove(KEY_ACTIVE_AVATAR);
            } else {
                ed.putString(KEY_ACTIVE_LOCKS, arr.toString());
            }
            ed.apply();
        } catch (Throwable ignored) {
        }
    }

    /** 读持久化锁列表（新键优先；无新键时读旧单锁键迁移成一条；包名非法/脏数据丢弃） */
    private static List<LockEntry> loadPersistedLocks(Context ctx) {
        List<LockEntry> out = new ArrayList<>();
        try {
            Context app = ctx != null ? ctx : appCtx;
            if (app == null) return out;
            SharedPreferences sp = app.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String raw = sp.getString(KEY_ACTIVE_LOCKS, null);
            if (raw != null) {
                JSONArray arr = new JSONArray(raw);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.getJSONObject(i);
                    LockEntry e = entryFromJson(o);
                    if (e != null) out.add(e);
                }
                return out;
            }
            // 旧单锁迁移（一次性；下次 persistLocks 落新格式并顺手清旧键）
            String p = sp.getString(KEY_ACTIVE_PKG, null);
            if (p != null && p.trim().matches("^[\\w.]+$")) {
                JSONObject o = new JSONObject();
                o.put("pkg", p.trim());
                o.put("unlockAt", sp.getLong(KEY_ACTIVE_UNLOCK_AT, 0L));
                o.put("charName", sp.getString(KEY_ACTIVE_CHAR, ""));
                o.put("message", sp.getString(KEY_ACTIVE_MSG, ""));
                o.put("contactId", sp.getString(KEY_ACTIVE_CONTACT, ""));
                o.put("appKind", sp.getString(KEY_ACTIVE_APP_KIND, ""));
                o.put("appLabel", "");
                o.put("src", "jealousy"); // 旧单锁无从判来源，按吃醋锁口径（全局解锁同样能解）
                o.put("avatar", sp.getString(KEY_ACTIVE_AVATAR, ""));
                LockEntry e = entryFromJson(o);
                if (e != null) out.add(e);
            }
        } catch (Throwable ignored) {
        }
        return out;
    }

    /** JSON → LockEntry（包名非法返回 null） */
    private static LockEntry entryFromJson(JSONObject o) {
        try {
            String pkg = o.optString("pkg", "").trim();
            if (!pkg.matches("^[\\w.]+$")) return null;
            LockEntry e = new LockEntry();
            e.pkg = pkg;
            e.unlockAt = o.optLong("unlockAt", 0L);
            e.charName = o.optString("charName", "");
            e.message = o.optString("message", "");
            e.contactId = o.optString("contactId", "");
            e.appKind = o.optString("appKind", "");
            e.appLabel = o.optString("appLabel", "");
            e.src = o.optString("src", "jealousy");
            if (!"ai".equals(e.src)) e.src = "jealousy";
            e.avatarData = o.optString("avatar", "");
            return e;
        } catch (Throwable t) {
            return null;
        }
    }

    /** 清掉持久化的全部锁（全局解锁链路共用；ctx 显式传入——服务未运行的解锁路径 appCtx 可能还没建） */
    private static void clearPersistedLocks(Context ctx) {
        try {
            Context app = ctx != null ? ctx : appCtx;
            if (app == null) return;
            app.getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .edit().remove(KEY_ACTIVE_LOCKS)
                    .remove(KEY_ACTIVE_PKG).remove(KEY_ACTIVE_UNLOCK_AT)
                    .remove(KEY_ACTIVE_CHAR).remove(KEY_ACTIVE_MSG)
                    .remove(KEY_ACTIVE_CONTACT).remove(KEY_ACTIVE_APP_KIND)
                    .remove(KEY_ACTIVE_AVATAR).apply();
        } catch (Throwable ignored) {
        }
    }

    /** 常驻前台通知（IMPORTANCE_LOW 静默） */
    private static final String CHANNEL_ID = "lock_guard";
    private static final int NOTIFY_ID = 7791;

    /** 轮询周期：v2.3.0 F-3 再提速 1s → 700ms（无障碍实时钩子为主，这里只是无障碍
     *  未开启时的兜底——机主实测拦截窗弹出太慢：无障碍可用时零延迟，不可用时 ≤0.7s） */
    private static final long POLL_MS = 700L;

    /** 同一次拦截的防抖窗（800ms 内无障碍事件 + 轮询双通道同时命中只算一次） */
    private static final long HIT_DEBOUNCE_MS = 800L;
    private static volatile long lastHitAt = 0L;

    /** v2.2.0 拦截窗保持机制（v2.4.3 根修：去掉 15s 自动收窗）：机主实测「封印页打开后什么
     * 也没碰，它自己消失了」——正是旧版 OVERLAY_HOLD_MS=15s 到点自动 removeOverlay 所为。
     * 新口径：拦截窗一旦弹出就【常驻展示】（倒计时每秒刷新），只有四种情况收起——
     * ① 用户点【返回主屏幕】/【去哄哄】/【强制解锁】按钮；
     * ② 前台切回本 App（去哄哄/通知入口——绝不盖住自家聊天界面）；
     * ③ 到期/哄好解锁（internalUnlock → removeOverlay）；
     * ④ 权限丢失降级（degrade 路径仍保留遮罩现状不动）。 */

    /** degrade 事件节流（权限丢失类，每 5 分钟最多一条） */
    private static final long DEGRADE_EVENT_MS = 5 * 60_000L;
    private static volatile long lastDegradeEventAt = 0L;

    /** 永不锁名单（锁屏界面/系统 UI/自身/拨号：盖住锁屏 = 变砖） */
    private static final String[] NEVER_LOCK = {
            "com.android.systemui", "com.z.aiphone", "com.android.dialer",
            "com.android.incallui", "com.android.phone", "com.android.settings"
    };

    private HandlerThread engineThread;
    private Handler engine;
    /** v2.2.0 倒计时每秒刷新线程（遮罩可见期间驱动；与引擎线程分离防互相阻塞） */
    private Handler uiTickHandler;
    private HandlerThread uiTickThread;
    private WindowManager wm;
    private FrameLayout overlayView;

    /** v2.4.1 极速拦截：建锁时【预构建】好的拦截窗视图——命中时只剩 wm.addView（几毫秒），
     * 不再现场造 20+ 个 View（旧版从命中到可见的延迟大头）；参数变化/解锁时作废。
     * v2.6 多锁：预构建属于 prebuiltOverlayPkg 那把锁——命中别的锁时现场重建（老路）。 */
    private FrameLayout prebuiltOverlay;
    private volatile String prebuiltOverlayPkg = null;

    // ================= v2.6 多锁：锁表写入（桥线程/服务线程共用收口） =================

    /**
     * upsert 一把锁（v2.6 多锁核心写入口）：同 pkg = 更新（续时/换文案/接续计数），
     * 新 pkg = 追加（原有多把锁原封不动）——「锁任意数量、可同时锁」在这里落地。
     * 桥线程（syncLock）与服务线程（onStartCommand 幂等补齐）都走这里，互斥串行防
     * 并发写盘交叉；写完落盘 + 服务实例活着时预热头像/预构建视图。
     */
    private static void upsertEntry(Context ctx, String pkg, long ua, String charName, String message,
                                    String contactId, String appKind, String avatar, String src) {
        LockEntry e;
        // v6.6 engage 时刻前台证据：被锁 App 当前是否正在前台（=机主正在里面）——锁互斥内读出判定粘滞位
        String engageFg = null;
        synchronized (LOCKS_MUTEX) {
            e = locks.get(pkg);
            if (e == null) {
                e = new LockEntry();
                e.pkg = pkg;
                locks.put(pkg, e);
            }
            e.unlockAt = ua;
            e.charName = charName == null ? "" : charName.trim();
            e.message = message == null ? "" : message.trim();
            e.contactId = contactId == null ? "" : contactId.trim();
            e.appKind = appKind == null ? "" : appKind.trim();
            e.src = (src == null || src.trim().isEmpty()) ? "jealousy" : src.trim();
            e.appLabel = resolveAppLabel(ctx, pkg); // v2.2.5 F-2：拦截窗标题用中文应用名
            // v2.4.34 计数全局同步：同一把锁（pkg+unlockAt 相同）接续累计，换锁才归零
            e.openAttempts = restoreAttempts(ctx, pkg, ua);
            // v6.6 engage 时刻判定：锁指令下达时（AI 决定锁）机主当前正在被锁 App 里 → 不算 TA 的
            // 一次尝试（TA 没点、App 本来就开着），粘滞置位；否则旧规则：计数从「真实进入」重新起算。
            engageFg = instance != null ? instance.currentForegroundPkg() : null;
            e.onLockedSticky = engageFg != null && engageFg.equals(pkg); // v6.6 机主在被锁 App 里被锁：不算 TA 的一次尝试（TA 没点），踢出+弹窗立即执行
            e.lastAttemptCountAt = 0L;
            e.avatarData = avatar == null ? "" : avatar.trim();
            persistLocks(ctx);
        }
        // 头像解码走引擎线程（不卡桥线程返回）；服务未起时由 onStartCommand 路径再补
        LockOverlayService svc = instance;
        if (svc != null && svc.engine != null) {
            final LockEntry fe = e;
            svc.engine.post(() -> {
                try {
                    svc.decodeAvatar(fe);
                } catch (Throwable ignored) {
                }
            });
        }
        // v6.6 engage 时刻踢出+弹窗：锁指令落地瞬间机主就在被锁 App 里——不等下一轮 tick 的最多 700ms
        // （无障碍未开启纯轮询场景），直接 post 引擎线程秒踢回主屏 + 弹拦截窗（via=engage：粘滞位已屏蔽
        // 计数、lock-shown 也不双发）。桥线程路径服务未起（instance==null）→ 由 onStartCommand 的重入
        // upsert 在这里补枪。
        try {
            if (engageFg != null && engageFg.equals(pkg) && svc != null && svc.engine != null) {
                final String target = pkg;
                svc.engine.post(() -> {
                    try {
                        svc.handleLockHit(target, "engage");
                    } catch (Throwable ignored) {
                        // engage 链路绝不 crash
                    }
                });
            }
        } catch (Throwable ignored) {
            // engage 链路绝不 crash
        }
    }

    /**
     * v2.6 移除一把锁（过期/单个解锁/强解）：该锁的拦截计数落盘一并清；
     * 遮罩正展示这把锁 → 收窗；表空 → 停服务。线程安全（桥线程/引擎线程都可调）。
     */
    private static void removeEntryInternal(Context ctx, String pkg, String reason) {
        if (pkg == null || pkg.isEmpty()) return;
        synchronized (LOCKS_MUTEX) {
            if (locks.remove(pkg) == null) return;
            clearAttemptsFor(ctx, pkg);
            persistLocks(ctx);
        }
        LockOverlayService svc = instance;
        if (svc != null) {
            svc.onEntryRemoved(pkg);
        }
    }

    /** v2.6 实例侧收尾：收窗（这把锁正在屏上）+ 表空停服务（服务线程外调用安全） */
    private void onEntryRemoved(final String pkg) {
        try {
            if (pkg.equals(overlayPkg)) {
                removeOverlay();
            }
            if (locks.isEmpty()) {
                internalUnlockAll("locks-empty");
            }
        } catch (Throwable ignored) {
            // 收尾链路绝不 crash
        }
    }

    /**
     * v2.6 范围解锁：scope='jealousy'/'ai' 只拆该来源的锁（另一来源保持锁定）；
     * scope 空 = 全局解锁（旧契约兜底）。吃醋锁状态机闲时同步用 scope=jealousy，
     * 绝不再误拆 freezeRealApp 锁的多把锁。
     */
    private static void internalUnlockScoped(Context ctx, String scope, String reason) {
        if (scope == null || scope.trim().isEmpty()) {
            internalUnlockAll(reason);
            return;
        }
        List<String> victims = new ArrayList<>();
        synchronized (LOCKS_MUTEX) {
            for (LockEntry e : locks.values()) {
                if (scope.equals(e.src)) victims.add(e.pkg);
            }
        }
        for (String p : victims) {
            removeEntryInternal(ctx, p, reason);
        }
    }

    /** 全局解锁：收遮罩、清锁表/计数/持久化、停服务（reason 只用于日志口径，不落盘） */
    private static void internalUnlockAll(String reason) {
        synchronized (LOCKS_MUTEX) {
            locks.clear();
        }
        LockOverlayService svc = instance;
        if (svc != null) {
            try {
                svc.prebuiltOverlay = null;
                svc.prebuiltOverlayPkg = null;
                svc.removeOverlay();
            } catch (Throwable ignored) {
            }
        }
        // v6.6 聊天锁：锁表已清但聊天锁还活跃 → 服务必须继续活（聊天锁逃逸判定/到期都在
        // 服务实例的 tick 循环里），只收拾锁表本身：不停服务、不动聊天锁状态
        // （聊天锁解除时的停服务由 chatLockStop 发空 pkg 指令完成）。
        if (chatLockActive) {
            clearAttemptsAll(appCtx);
            clearPersistedLocks(appCtx);
            return;
        }
        instance = null;
        if (svc != null) {
            try {
                svc.stopForeground(STOP_FOREGROUND_REMOVE);
                svc.stopSelf();
            } catch (Throwable ignored) {
            }
        }
        clearAttemptsAll(appCtx);
        clearPersistedLocks(appCtx);
    }

    // ================= 生命周期 =================

    @Override
    public void onCreate() {
        super.onCreate();
        serviceRunning = true;
        instance = this; // v2.2.0 无障碍实时钩子直达入口
        appCtx = getApplicationContext();
        startForegroundNotify();
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        engineThread = new HandlerThread("lock_overlay_engine");
        engineThread.start();
        engine = new Handler(engineThread.getLooper());
        uiTickThread = new HandlerThread("lock_overlay_ui_tick");
        uiTickThread.start();
        uiTickHandler = new Handler(uiTickThread.getLooper());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // v2.4.13 悬浮窗失效根修：intent == null = START_STICKY 回拉（APK 覆盖安装/进程被系统
        // 回收后重启）——旧版无条件走 internalUnlock("js-unlock") 把还活跃的锁静默杀掉，
        // 机主侧表现即「悬浮窗权限明明授了，锁应用/通知时却再也弹不出（以前可以）」。
        // 覆盖安装 74→75→76 三连更（36 小时内）每次都触发这条路径，锁全部静默丢失。
        // 现在：先读持久化锁，未到期则【原地重新武装】（不走 syncLock 二次 startService，
        // 避免与本次 onStartCommand 重入竞态）；无记录/已到期/权限缺失才干净解锁停服务。
        if (intent == null) {
            boolean lockRearmed = rearmLockInPlace();
            // v6.6 聊天锁：锁表空但聊天锁记录仍活跃（START_STICKY 回拉/进程回收）→ 从持久化恢复静态位；
            // 锁表已重梳（tick/前台通知已起）→ 只恢复状态，不双启动轮询循环。
            boolean chatRearmed = false;
            try {
                chatRearmed = loadChatLock(this);
            } catch (Throwable ignored) {
            }
            if (lockRearmed || chatRearmed) {
                if (lockRearmed) {
                    LockEntry p0 = primaryEntry();
                    persistEvent("sticky-rearm", p0 != null ? p0.pkg : "", "START_STICKY 回拉后原地重梳武装");
                } else {
                    // 聊天锁单独重梳：前台通知 + 轮询循环需要手动点亮
                    startForegroundNotify();
                    scheduleTick(0L);
                }
                return START_STICKY;
            }
            internalUnlockAll("sticky-no-lock");
            return START_NOT_STICKY;
        }
        // v2.6 多锁：显式解锁指令（mode=unlock；unlockPkg/scope 是新键——旧 APK 读不到
        // 它们、也不认识 mode，行为=旧锁契约不受影响）。只有新插件会带这些 extras 调进来。
        if (MODE_UNLOCK.equals(intent.getStringExtra(EXTRA_MODE))) {
            String up = intent.getStringExtra(EXTRA_UNLOCK_PKG);
            String scope = intent.getStringExtra(EXTRA_SCOPE);
            if (up != null && !up.trim().isEmpty()) {
                removeEntryInternal(this, up.trim(), "js-unlock-pkg");
            } else if (scope != null && !scope.trim().isEmpty()) {
                internalUnlockScoped(this, scope.trim(), "js-unlock-scope");
            } else {
                internalUnlockAll("js-unlock");
            }
            return (locks.isEmpty() && !chatLockActive) ? START_NOT_STICKY : START_STICKY;
        }
        // v6.6 聊天锁拉起指令（mode=chat-lock）：chatLockStart 已在桥线程写好状态+落盘，这里只
        // 点亮轮询循环（逃逸判定/到期的入口）。绝不能走「空 pkg=全局解锁」旧路径（否则聊天锁
        // 被自己的拉起指令掐死），也不建任何 App 锁。
        if (MODE_CHAT_LOCK.equals(intent.getStringExtra(EXTRA_MODE))) {
            startForegroundNotify();
            scheduleTick(0L); // 立即首轮
            return START_STICKY;
        }
        String pkg = intent.getStringExtra(EXTRA_PKG);
        long ua = intent.getLongExtra(EXTRA_UNLOCK_AT, 0L);
        String cn = intent.getStringExtra(EXTRA_CHAR_NAME);
        String msg = intent.getStringExtra(EXTRA_MESSAGE);
        String cid = intent.getStringExtra(EXTRA_CONTACT_ID);
        String ak = intent.getStringExtra(EXTRA_APP_KIND);
        String av = intent.getStringExtra(EXTRA_AVATAR);
        String src = intent.getStringExtra(EXTRA_SRC);

        if (pkg == null || pkg.trim().isEmpty() || !pkg.matches("^[\\w.]+$")) {
            // pkg 空 = JS 显式全局解锁（旧契约）：收遮罩、停服务
            // （v6.6：聊天锁还活跃时 internalUnlockAll 会保服务，返回 sticky 让系统拉回）
            internalUnlockAll("js-unlock");
            return chatLockActive ? START_STICKY : START_NOT_STICKY;
        }
        // 永不锁名单：如实拒绝（JS 侧也有同款名单，这里兜底；v2.6 只拒这把锁，其他锁不动）
        for (String bad : NEVER_LOCK) {
            if (bad.equals(pkg)) {
                removeEntryInternal(this, pkg, "never-lock-" + pkg);
                return (locks.isEmpty() && !chatLockActive) ? START_NOT_STICKY : START_STICKY;
            }
        }

        // v2.6 多锁：upsert 这一把（syncLock 已在桥线程写过一次，这里幂等补齐——
        // 服务直接被 startService 拉起的路径也能建锁），其余锁互不动。
        upsertEntry(this, pkg, ua, cn, msg, cid, ak, av, src);
        startForegroundNotify();
        scheduleTick(0L); // 立即首轮
        prebuildOverlay(entryOf(pkg)); // v2.4.1 极速拦截：整棵 View 树建锁时就造好并预热
        return START_STICKY;
    }

    /**
     * v2.4.1 预构建拦截窗视图（机主规格：拦截时才建 View/加载资源会卡顿——把 UI 预热
     * 挪到建锁时）：主线程一次性建好整棵树缓存住，命中时只剩 addView 即刻可见。
     * 构建失败不致命（命中时现场重建的老路还在）。
     * v2.6 多锁：预构建绑定到指定锁（预缓存「最后建/最后拦」的那把；包名不匹配的
     * 命中现场重建，老路仍在，绝不互抢）。
     */
    private void prebuildOverlay(LockEntry e) {
        if (e == null || e.pkg == null || e.pkg.isEmpty()) return;
        try {
            final LockOverlayService svc = this;
            final String pkg = e.pkg;
            final Handler main = new Handler(Looper.getMainLooper());
            main.post(() -> {
                try {
                    LockEntry cur = locks.get(pkg);
                    if (cur == null) return; // 已解锁
                    FrameLayout v = svc.buildOverlayView(cur);
                    svc.prebuiltOverlay = v;
                    svc.prebuiltOverlayPkg = pkg;
                } catch (Throwable ignored) {
                    // 预构建失败：命中时走现场构建老路
                }
            });
        } catch (Throwable ignored) {
            // 预构建链路绝不 crash
        }
    }

    /** v2.2.5 F-2：解析被锁应用的中文应用名（PackageManager；失败回空串；静态版——桥线程 upsert 也要用） */
    private static String resolveAppLabel(Context ctx, String pkg) {
        try {
            Context c = ctx != null ? ctx : appCtx;
            if (c == null) return "";
            PackageManager pm = c.getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            CharSequence label = pm.getApplicationLabel(ai);
            return label == null ? "" : label.toString();
        } catch (Throwable t) {
            return "";
        }
    }

    /** v2.4.2 头像解码：dataURL → Bitmap（引擎线程调用；超 500KB/解码失败 = null → monogram 兜底）。
     *  v2.6 多锁：逐锁解码（每把锁自己的头像缓存），互不覆盖。 */
    private void decodeAvatar(LockEntry e) {
        if (e == null) return;
        Bitmap bmp = null;
        try {
            String dataUrl = e.avatarData;
            if (dataUrl != null && !dataUrl.isEmpty() && dataUrl.length() <= 500_000) {
                String b64 = dataUrl;
                int comma = dataUrl.indexOf(',');
                if (dataUrl.startsWith("data:") && comma > 0) b64 = dataUrl.substring(comma + 1);
                byte[] raw = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
                bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length);
                if (bmp != null && bmp.getWidth() <= 0) bmp = null;
            }
        } catch (Throwable t) {
            bmp = null;
        }
        e.avatarBmp = bmp;
        // 头像到位后重预构建一次（解码完成时树可能已按 monogram 建好——重建覆盖；
        // 该锁不在屏时才预热——展中树走每秒文本刷新，不重建防闪烁）
        if (!overlayShowing || !e.pkg.equals(overlayPkg)) {
            try {
                prebuildOverlay(e);
            } catch (Throwable ignored) {
            }
        }
    }

    @Override
    public void onDestroy() {
        serviceRunning = false;
        instance = null; // v2.6：实例回收（静态锁表/持久化由重梳链路接管）
        removeOverlay();
        if (engine != null) engine.removeCallbacksAndMessages(null);
        if (uiTickHandler != null) uiTickHandler.removeCallbacksAndMessages(null);
        if (engineThread != null) {
            engineThread.quitSafely();
            engineThread = null;
        }
        if (uiTickThread != null) {
            uiTickThread.quitSafely();
            uiTickThread = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ================= v2.2.0 无障碍实时钩子（AiAccessibilityService 调用） =================

    /**
     * 无障碍事件流实时回调：TYPE_WINDOW_STATE_CHANGED 检测到包名进入前台。
     * 只在本服务持锁（v2.6 多锁：包名在锁表内）时行动——零轮询延迟，露头即拦。
     * 服务未运行时静默（无锁可拦）。
     */
    public static void notifyForegroundHit(String pkg) {
        if (!serviceRunning || pkg == null || pkg.isEmpty()) return;
        if (!locks.containsKey(pkg)) return;
        final LockOverlayService svc = instance;
        if (svc == null || svc.engine == null) return;
        // 转发到引擎线程执行（无障碍事件在主线程回调，拦截逻辑统一走引擎线程防竞态）
        svc.engine.post(() -> {
            try {
                svc.handleLockHit(pkg, "a11y");
            } catch (Throwable ignored) {
                // 拦截链路绝不 crash
            }
        });
    }

    /** 运行中的服务实例（notifyForegroundHit 直达；onCreate 赋值 / onDestroy 清空） */
    private static volatile LockOverlayService instance;

    // ================= 引擎（2s 轮询兜底 + 拦截处理） =================
    private void scheduleTick(long delayMs) {
        if (engine == null) return;
        engine.postDelayed(this::tick, delayMs <= 0 ? 0 : delayMs);
    }

    private void tick() {
        try {
            // ① 逐把到期自动解锁（v2.6 多锁：各自到期各自解、互不影响；unlockAt=0 锁到哄好不判）
            long now = System.currentTimeMillis();
            for (LockEntry e : locks.values()) {
                if (e.unlockAt != 0 && now >= e.unlockAt) {
                    persistEvent("native-unlock", e.pkg, "");
                    removeEntryInternal(this, e.pkg, "expired");
                }
            }
            if (locks.isEmpty() && !chatLockActive) return; // 最后一把已到期：removeEntryInternal 已停服务收尾（v6.6：聊天锁还活跃 → 服务继续心跳做聊天锁逃逸判定）

            // ================= v6.6 聊天锁守护（机主被锁在本 App 聊天里，与锁表机制独立） =================
            // 放在锁到期循环之后、权限自检之前：倒计时到期不需要任何权限；逃逸判定自身以 fg!=null
            // 兜底（权限丢失的 return 路径永远无法无限期扣着聊天锁不放人）。
            try {
                if (chatLockActive) {
                    if (chatLockUnlockAt != 0 && now >= chatLockUnlockAt) {
                        // 倒计时到点自动放人：清状态+落盘+事件（JS 侧 drain 对账）
                        chatLockActive = false;
                        chatLockUnlockAt = 0L;
                        chatLockAttempts = 0;
                        persistChatLock(this);
                        persistEvent("chat-lock-released", "", "倒计时到点自动放人");
                        if (locks.isEmpty()) {
                            internalUnlockAll("chat-lock-expired"); // 锁表也空：使命完成，服务退役
                        }
                    } else {
                        // 逃逸判定：fg 既非本 App 又非放行白名单（电话/系统弹窗/输入法/安装器）→ 溜了：
                        // 踢回主屏 + 1.5s 后拉回本 App 聊天 + 逃逸计数 + 事件（3s 防抖防事件风暴）
                        String cfg = currentForegroundPkg();
                        if (cfg != null && !cfg.equals(getPackageName())
                                && !CHAT_LOCK_WHITELIST.matcher(cfg).find()
                                && now - lastChatLockAt > 3_000L) {
                            lastChatLockAt = now;
                            chatLockAttempts++;
                            persistChatLock(this); // 次数即时落盘（服务重启重梳接续累计）
                            persistEvent("chat-lock-attempt", cfg, "第" + chatLockAttempts + "次想溜");
                            boolean kicked = AiAccessibilityService.kickHome();
                            if (!kicked) goHome();
                            if (engine != null) {
                                // 先踢回主屏，1.5s 后再拉回本 App（防两枚 intent 撞车被 ROM 吞）
                                engine.postDelayed(this::relaunchOurChat, 1500L);
                            }
                        }
                    }
                }
            } catch (Throwable ignored) {
                // 聊天锁判定链路绝不 crash
            }

            // ② 权限自检：使用情况 / 悬浮窗（丢失 → degrade 事件，节流）
            if (!hasUsageAccess()) {
                degradeNow("usage-access-lost");
                scheduleTick(POLL_MS);
                return; // 无使用情况权限 = 看不见前台，无法判定（遮罩保留现状）
            }
            if (!Settings.canDrawOverlays(this)) {
                degradeNow("overlay-permission-lost");
                scheduleTick(POLL_MS);
                return;
            }

            // ③ 前台判定（UsageStats 事件流，取最近一条 RESUMED 的包名）——无障碍钩子的兜底通道。
            //  v2.6 多锁：前台包名命中锁表里任意一把 → 拦那把；各锁的「真实进入」粘滞位各自归位。
            String fg = currentForegroundPkg();
            LockEntry hit = fg != null ? locks.get(fg) : null;
            for (LockEntry e : locks.values()) {
                if (hit == null || !e.pkg.equals(hit.pkg)) e.onLockedSticky = false;
            }

            if (hit != null) {
                handleLockHit(hit.pkg, "poll"); // v2.2.0：检测到 → 立即回桌面 + 弹拦截窗
            } else {
                // v2.4.3 封印页常驻：不再自动收窗（机主实测 15s 自动消失的根因）。
                // 只有前台切回本 App 才立即收（绝不盖住自家聊天界面）。
                if (overlayShowing) {
                    boolean inOurApp = fg != null && fg.equals(getPackageName());
                    if (inOurApp) {
                        removeOverlay();
                    }
                }
            }
        } catch (Throwable ignored) {
            // 引擎绝不 crash
        }
        // v6.6：锁表里有锁或聊天锁活跃，轮询循环都续命（空锁表+聊天锁活跃是合法形态）
        if (!locks.isEmpty() || chatLockActive) scheduleTick(POLL_MS);
    }

    /**
     * v2.2.0 拦截核心：锁定应用露头（无障碍实时钩子或轮询兜底命中）→
     * v2.4.34 幽灵拦截第二道闸：无障碍通道命中后先用 UsageStats 交叉验证——
     * 最近几秒内确有该应用的 ACTIVITY_RESUMED（真实打开必有）才动手弹窗/踢回；
     * 验证不过（QQ 后台悬浮窗事件——无障碍服务首闸已拦掉大部分，这里是纵深防御）
     * 延迟 350ms 复核一次（真打开时 RESUMED 可能晚几百毫秒落账），仍不过 = 幽灵，丢弃。
     * 无使用情况权限时无法验证 → 保守放行（首闸的活跃窗口校验仍生效）。
     */
    private void handleLockHit(String pkg, String via) {
        try {
            if (pkg == null || !locks.containsKey(pkg)) return;
            if ("a11y".equals(via) && hasUsageAccess() && !freshResumedWithin(pkg, FRESH_RESUME_MS)) {
                final String target = pkg;
                engine.postDelayed(() -> {
                    try {
                        if (!locks.containsKey(target)) return; // 锁已解/已换
                        if (!hasUsageAccess() || freshResumedWithin(target, FRESH_RESUME_MS)) {
                            handleLockHitConfirmed(target, "a11y-recheck");
                        }
                        // 复核仍无新鲜 RESUMED → 幽灵事件（后台悬浮窗），静默丢弃：不弹窗、不计数
                    } catch (Throwable ignored) {
                        // 复核链路绝不 crash
                    }
                }, 350L);
                return;
            }
            handleLockHitConfirmed(pkg, via);
        } catch (Throwable ignored) {
            // 拦截链路绝不 crash
        }
    }

    /** 无障碍命中交叉验证窗口：真打开时 ACTIVITY_RESUMED 必在几秒内落账 */
    private static final long FRESH_RESUME_MS = 4_000L;

    /** UsageStats 交叉验证：最近 windowMs 内是否有该应用的真实 ACTIVITY_RESUMED */
    private boolean freshResumedWithin(String pkg, long windowMs) {
        if (pkg == null || pkg.isEmpty()) return false;
        try {
            UsageStatsManager usm = (UsageStatsManager) getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) return false;
            long now = System.currentTimeMillis();
            UsageEvents events = usm.queryEvents(now - windowMs, now);
            UsageEvents.Event ev = new UsageEvents.Event();
            while (events.hasNextEvent()) {
                events.getNextEvent(ev);
                if (ev.getEventType() == UsageEvents.Event.ACTIVITY_RESUMED
                        && pkg.equals(ev.getPackageName())) {
                    return true;
                }
            }
            return false;
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * 拦截执行（已过双闸校验）：
     * v2.2.5 F-3 顺序根修：① 先弹全屏拦截窗（WindowManager.addView 不受后台启动限制，
     *    窗口 add 即刻可见）→ ② 本 App 在 startActivity 那一刻已持有「可见窗口」，
     *    Home intent 被系统放行（Android 10+ 后台启动豁免的硬条件就是调用瞬间存在
     *    可见窗口——旧版先 goHome 后加窗，Home intent 被静默吞掉：机主实测「拦截窗
     *    显示太慢 / 弹不出来」正是这个）→ ③ 每次「真实进入」才计数（v2.4.2 语义修）。
     */
    private void handleLockHitConfirmed(String pkg, String via) {
        try {
            final LockEntry e = locks.get(pkg);
            if (e == null) return;
            long now = System.currentTimeMillis();
            // v2.3.0 F-10 到期硬闸（机主实测「到时间了点击应用还是会有弹窗」）：
            // 无障碍实时钩子可能在到期与下一轮 tick（1s）之间的窗口期命中——到期
            // 的锁绝不弹窗，直接走到期解锁链路（免得弹一个秒收的幽灵窗）。
            if (e.unlockAt != 0 && now >= e.unlockAt) {
                persistEvent("native-unlock", e.pkg, "");
                removeEntryInternal(this, e.pkg, "expired");
                return;
            }
            // 双通道防抖：800ms 内无障碍 + 轮询同时命中只算一次拦截
            if (now - lastHitAt < HIT_DEBOUNCE_MS) return;
            lastHitAt = now;

            // v2.4.2 尝试次数语义根修（机主实测「没动它次数也一直涨」）：
            // 只有「上一刻不在锁定 App → 现在在」的真实跳变才算一次新尝试；
            // kickHome 失败/停在原地时轮询每 700ms 的重复命中、被锁 App 内部
            // 弹窗触发的无障碍事件，一律不再重复计数。（v2.6 多锁：计数/粘滞位逐锁独立）
            boolean freshEntry = !e.onLockedSticky;
            e.onLockedSticky = true;
            if (freshEntry && now - e.lastAttemptCountAt >= MIN_ATTEMPT_INTERVAL_MS) {
                // v6.6 被动打开判定（机主令：被动打开不计次数，AI 话术不算 TA 头上）：5s 内有真实
                // 触摸证据（TYPE_VIEW_CLICKED 等，见 AiAccessibilityService.lastUserTouchAt）才计数；
                // 系统/广告自动拉起没有触摸证据 → 只踢出+弹窗，不加次数、不发 lock-attempt，另落
                // 一条 passive-open 事件备查（AI 据此换话术）。（无障碍未开启 → 触摸证据通道不存在、
                // 判不了：保守旧规则计数，绝不漏记 TA 的真实手贱）
                long lastTouch = AiAccessibilityService.lastUserTouchAt;
                boolean touchEvidence = lastTouch > 0 && now - lastTouch < 5000L;
                if (touchEvidence || !AiAccessibilityService.isConnected()) {
                    e.lastAttemptCountAt = now;
                    e.openAttempts++;
                    // v2.4.34 计数落盘（服务重启/重梳后接续，机主令「计数器必须全局同步」）
                    saveAttempts(getApplicationContext(), e.pkg, e.unlockAt, e.openAttempts);
                    // 每次真实尝试都落盘 lock-attempt（带累计次数——JS 醒来后驱动
                    // AI 按人设质问「又去点了？」）
                    persistEvent("lock-attempt", e.pkg, "第" + e.openAttempts + "次想打开");
                } else {
                    // v6.6 机主令：被动打开不计次数，AI 话术不算 TA 头上
                    persistEvent("passive-open", e.pkg, "系统/广告自动拉起，不计入TA的次数");
                }
            }

            // v2.4.1 先踢后弹（机主规格：旧版先弹窗后跳转，弹窗卡在被锁 App 上显得极慢）：
            // ① 秒踢：无障碍 GLOBAL_ACTION_HOME —— 系统无障碍通道执行，【不受 Android 10+
            //    后台 Activity 启动限制】、无需可见窗口豁免，被锁 App 瞬间退后台；
            // ② 瞬弹：预构建好的拦截窗（TYPE_APPLICATION_OVERLAY 最高层级）addView 即刻
            //    可见；v2.6 多锁：在屏的是别的锁 → 撤旧窗换上这把锁的窗（换锁目标场景）；
            // ③ 无障碍不可用兜底：先弹窗拿到「可见窗口」豁免后台启动限制，再补 Home
            //    intent（顺序不能反：没有可见窗口时 Home intent 会被系统静默吞掉）。
            boolean kicked = AiAccessibilityService.kickHome();
            if (!overlayShowing || !pkg.equals(overlayPkg)) {
                // v6.6 engage 不双发：锁建立瞬间的锁决定消息（via=engage）已告诉 AI 会弹拦截窗，
                // 不再另发 lock-shown（防 AI 收到假「TA 点开了被锁 App」信号）；拦截窗照弹。
                if (!"engage".equals(via)) {
                    persistEvent("lock-shown", e.pkg, e.message);
                }
                showOverlayFor(e);
            }
            if (!kicked) goHome();
            refreshOverlayTexts();
        } catch (Throwable ignored) {
            // 拦截链路绝不 crash
        }
    }

    /** 弹回手机主屏幕（Home Screen） */
    private void goHome() {
        try {
            Intent i = new Intent(Intent.ACTION_MAIN);
            i.addCategory(Intent.CATEGORY_HOME);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            startActivity(i);
        } catch (Throwable ignored) {
            // 个别 ROM 拦截：遮罩仍然弹出，用户点【我知道了】回桌面
        }
    }

    /**
     * v6.6 聊天锁：拉回本 App（回聊天界面；踢回主屏后 1.5s 再拉——防 Home 与拉回两枚
     * intent 撞车被 ROM 吞）。本 App 持有 SYSTEM_ALERT_WINDOW（锁遮罩的前置）→
     * 后台 startActivity 豁免，不受 Android 10+ 后台启动限制。
     */
    private void relaunchOurChat() {
        try {
            Intent i = new Intent(this, MainActivity.class);
            i.setPackage(getPackageName());
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(i);
        } catch (Throwable ignored) {
            // 拉回失败：至少踢回已生效（下一轮 tick 的 3s 防抖会再动作）
        }
    }

    /** v2.6：旧 internalUnlock/clearPersistedLock 已由 removeEntryInternal/internalUnlockScoped/
     *  internalUnlockAll/clearPersistedLocks 取代（多锁各自收尾，不再一锅端）。 */

    /** 权限失效 degrade 事件（节流；v2.6 多锁：pkg 记主锁口径） */
    private void degradeNow(String reason) {
        long now = System.currentTimeMillis();
        if (now - lastDegradeEventAt < DEGRADE_EVENT_MS) return;
        lastDegradeEventAt = now;
        LockEntry p = primaryEntry();
        persistEvent("degrade", p != null ? p.pkg : "", reason);
    }

    // ================= 前台判定（UsageStats 事件流） =================

    /** 最近一条 ACTIVITY_RESUMED 的包名 = 当前前台（无权限/无事件返回 null） */
    private String currentForegroundPkg() {
        try {
            UsageStatsManager usm = (UsageStatsManager) getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) return null;
            long now = System.currentTimeMillis();
            UsageEvents events = usm.queryEvents(now - 20_000L, now);
            UsageEvents.Event ev = new UsageEvents.Event();
            String last = null;
            while (events.hasNextEvent()) {
                events.getNextEvent(ev);
                if (ev.getEventType() == UsageEvents.Event.ACTIVITY_RESUMED) {
                    String p = ev.getPackageName();
                    if (p != null) last = p;
                }
            }
            return last;
        } catch (Throwable t) {
            return null;
        }
    }

    /** 「使用情况访问」AppOps 真实状态 */
    private boolean hasUsageAccess() {
        try {
            AppOpsManager aom = (AppOpsManager) getSystemService(Context.APP_OPS_SERVICE);
            return aom != null && aom.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(), getPackageName()) == AppOpsManager.MODE_ALLOWED;
        } catch (Throwable t) {
            return false;
        }
    }

    // ================= 全屏拦截窗（SYSTEM_ALERT_WINDOW） =================

    /** v2.6 多锁：弹出指定锁的拦截窗（同一时刻只可能有一个前台被锁 App → 单窗口；
     *  在屏的是别的锁 → 先撤旧窗再上新窗，防双窗叠加）。 */
    private void showOverlayFor(LockEntry entry) {
        if (entry == null || wm == null) return;
        final String pkg = entry.pkg;
        // v2.4.1 极速上屏：视图统一在主线程构建/上屏（a11y 回调本就在主线程；轮询路径
        // post 过来最多等一帧）。旧版从纯黑 setAlpha(0) 淡入 180ms 的入场动画已删——
        // 机主规格「瞬间弹窗」：addView 即刻可见，被锁 App 在同帧内已被秒踢回桌面。
        Runnable add = () -> {
            if (wm == null) return;
            LockEntry e = locks.get(pkg);
            if (e == null) return; // 已解锁
            if (overlayShowing && pkg.equals(overlayPkg)) return; // 同一把锁已在屏
            if (overlayView != null) { // 换锁目标：先撤旧窗（同线程顺序执行，无双父风险）
                try {
                    wm.removeView(overlayView);
                } catch (Throwable ignored) {
                }
                overlayView = null;
                overlayShowing = false;
            }
            try {
                int type = Build.VERSION.SDK_INT >= 26
                        ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                        : WindowManager.LayoutParams.TYPE_PHONE; // minSdk 24：老系统 TYPE_PHONE 仍可用

                WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                        WindowManager.LayoutParams.MATCH_PARENT,
                        WindowManager.LayoutParams.MATCH_PARENT,
                        type,
                        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                                | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                        PixelFormat.TRANSLUCENT); // v2.4.2 半透明：底下是桌面，毛玻璃遮罩要透
                // v2.4.27（第四十六轮·锁屏沉浸式根修）：加 FLAG_LAYOUT_NO_LIMITS——
                // TYPE_APPLICATION_OVERLAY 默认不越过系统状态栏，遮罩只盖到状态栏下沿，
                // 顶部那一条仍是未压暗的桌面 → 机主反馈「应用锁定界面系统状态栏没有沉浸式」。
                // 加 NO_LIMITS 后全屏遮罩（含毛玻璃/深色半透）延伸到状态栏和导航栏下方，
                // 顶部条带与下方遮罩逐像素连续；状态栏图标仍由系统画在最上层（时间/电量
                // 正常可见，正是锁屏该有的样子）。
                lp.flags |= WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
                // v2.4.32（机主再报「状态栏后面还是没有沉浸式」根修）：FLAG_LAYOUT_NO_LIMITS
                // 在部分 ROM（MIUI/HyperOS、ColorOS 等）上对 TYPE_APPLICATION_OVERLAY 不生效——
                // 这些 ROM 按 fitInsetsTypes 默认值（状态栏+导航栏）把窗口内缩到系统栏下方，
                // 顶部条带露出桌面底色。API 30+ 的正解是 setFitInsetsTypes(0)（不避让任何
                // 系统栏）+ setFitInsetsSides(0) + setFitInsetsIgnoringVisibility(true)：窗口
                // 物理尺寸即全屏，深色遮罩逐像素压到状态栏/导航栏下方（图标仍由系统画在
                // 最上层，正是锁屏该有的样子）。API 26~29 维持 NO_LIMITS 主通道。
                if (Build.VERSION.SDK_INT >= 30) {
                    try {
                        lp.setFitInsetsTypes(0);
                        lp.setFitInsetsSides(0);
                        lp.setFitInsetsIgnoringVisibility(true);
                    } catch (Throwable ignored) {
                        // 个别 ROM 不认 fitInsets：静默退化（NO_LIMITS 仍在）
                    }
                }
                // v2.4.2 毛玻璃（机主规格 backdrop-filter: blur(20px)）：API 31+ 开
                // FLAG_BLUR_BEHIND + setBlurBehindRadius —— 系统级背后实时模糊；
                // 不支持的 ROM 自动退化为纯深色遮罩（rgba(0,0,0,0.7) 由根视图承担）。
                if (Build.VERSION.SDK_INT >= 31) {
                    try {
                        lp.flags |= WindowManager.LayoutParams.FLAG_BLUR_BEHIND;
                        lp.setBlurBehindRadius(Math.round(20 * getResources().getDisplayMetrics().density));
                    } catch (Throwable ignored) {
                        // 个别 ROM 不认 blur：静默退化纯遮罩
                    }
                }

                // v2.6 多锁：预构建树只在本锁匹配时复用（别的锁的树字段对不上）；
                // 不匹配 → 现场构建（老路），预缓存作废。
                FrameLayout view = (prebuiltOverlay != null && pkg.equals(prebuiltOverlayPkg))
                        ? prebuiltOverlay : buildOverlayView(e);
                prebuiltOverlay = null; // 一次性：已上屏的树不再复用（防 WindowManager 双父）
                prebuiltOverlayPkg = null;
                // v2.4.27（锁屏沉浸式）：根视图挂 LAYOUT_STABLE/LAYOUT_FULLSCREEN/
                // LAYOUT_HIDE_NAVIGATION（部分国产 ROM 对 overlay 窗口认这套，双保险；
                // 不支持的 ROM 静默——FLAG_LAYOUT_NO_LIMITS 主通道已生效）
                try {
                    view.setSystemUiVisibility(
                            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
                } catch (Throwable ignored) {
                }
                wm.addView(view, lp);
                overlayView = view;
                overlayPkg = pkg; // v2.6：在屏的是哪把锁的窗
                overlayShowing = true;
                refreshOverlayTexts(); // 预构建视图上的倒计时/次数可能已过期，上屏即校准
                startUiTick(); // v2.2.0：遮罩期间倒计时每秒刷新
            } catch (Throwable t) {
                overlayShowing = false;
                overlayView = null;
            }
        };
        if (Looper.myLooper() == Looper.getMainLooper()) add.run();
        else new Handler(Looper.getMainLooper()).post(add);
    }

    /**
     * 构建拦截窗视图（v2.4.2 极简黑白灰 + 毛玻璃·苹果级系统风彻底重做）：
     * 全屏 rgba(0,0,0,0.7) 深色遮罩（窗口层叠 FLAG_BLUR_BEHIND 毛玻璃，隐约可见
     * 桌面图标）→ 顶部居中【AI 角色圆形头像】→ 角色名 → 大标题「{应用名} 已被锁定」
     * 纯白粗体 → 理由副题（浅灰）→ 纤细倒计时「剩余 X分Y秒 自动解锁」→ 暗红尝试
     * 次数（#FF453A）→ 毛玻璃胶囊【去哄哄】/ 深灰胶囊【返回主屏幕】/ 极弱下划线
     * 【强制解锁】（点击弹窗内二次确认卡）。全程无彩色（唯一暖色：#FF453A 警示红）。
     * v2.6 多锁：视图按 LockEntry 的字段构建（谁锁的什么、谁的头像、哪把锁的倒计时）。
     */
    private FrameLayout buildOverlayView(final LockEntry e) {
        final Context ctx = this;
        FrameLayout root = new FrameLayout(ctx);
        // v2.4.2 机主规格：全屏深色遮罩 rgba(0,0,0,0.7)（毛玻璃由窗口 FLAG_BLUR_BEHIND 承担）
        root.setBackgroundColor(Color.parseColor("#B3000000"));

        final String who = e.charName == null || e.charName.isEmpty() ? "TA" : e.charName;
        final String what = e.appLabel == null || e.appLabel.isEmpty() ? "这个应用" : e.appLabel;
        final String reason = e.message == null || e.message.isEmpty() ? "被我没收啦，说了要专心陪我。" : e.message;

        ScrollView sc = new ScrollView(ctx);
        sc.setFillViewport(true);
        sc.setVerticalScrollBarEnabled(false);
        sc.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(sc, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        // 内容整块垂直居中（小屏内容超高时 ScrollView 照常滚动，居中不裁切）
        FrameLayout viewport = new FrameLayout(ctx);
        sc.addView(viewport, new ScrollView.LayoutParams(
                ScrollView.LayoutParams.MATCH_PARENT, ScrollView.LayoutParams.MATCH_PARENT));

        LinearLayout box = new LinearLayout(ctx);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(dp(32), dp(18), dp(32), dp(28));
        viewport.addView(box, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        // ===== 顶部：AI 角色圆形头像（替代旧锁图标/粉色进度环——机主规格） =====
        FrameLayout avatarWrap = new FrameLayout(ctx);
        LinearLayout.LayoutParams avLp = new LinearLayout.LayoutParams(dp(104), dp(104));
        avLp.gravity = Gravity.CENTER_HORIZONTAL;
        avLp.topMargin = dp(10);
        Bitmap bmp = e.avatarBmp;
        boolean avatarOk = false;
        if (bmp != null) {
            try {
                ImageView iv = new ImageView(ctx);
                iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
                RoundedBitmapDrawable circ = RoundedBitmapDrawableFactory.create(getResources(), bmp);
                circ.setCircular(true);
                iv.setImageDrawable(circ);
                avatarWrap.addView(iv, new FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
                avatarOk = true;
            } catch (Throwable t) {
                avatarOk = false;
            }
        }
        if (!avatarOk) addMonogramAvatar(ctx, avatarWrap, who);
        // 极细白色描边环（苹果级头像规格）
        View ring = new View(ctx);
        GradientDrawable ringBg = new GradientDrawable();
        ringBg.setShape(GradientDrawable.OVAL);
        ringBg.setColor(Color.TRANSPARENT);
        ringBg.setStroke(dp(1), Color.parseColor("#3DFFFFFF"));
        ring.setBackground(ringBg);
        avatarWrap.addView(ring, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        box.addView(avatarWrap, avLp);

        // 角色名（头像下方，浅灰）
        TextView name = new TextView(ctx);
        name.setText(who);
        name.setTextSize(14);
        name.setTextColor(Color.parseColor("#99FFFFFF"));
        name.setGravity(Gravity.CENTER);
        name.setPadding(0, dp(12), 0, 0);
        box.addView(name);

        // 主标题：{应用名} 已被 {角色名} 锁定（v2.4.32 机主规格「xx（APP名）已被xxx（AI名）锁定」：
        // 一句话说清锁定关系——谁锁的什么；纯白粗体大字）
        TextView title = new TextView(ctx);
        title.setText(what + " 已被 " + who + " 锁定");
        title.setTextSize(26);
        title.setTypeface(Typeface.DEFAULT_BOLD, Typeface.BOLD);
        title.setTextColor(Color.WHITE);
        title.setGravity(Gravity.CENTER);
        title.setPadding(dp(4), dp(16), dp(4), 0);
        box.addView(title);

        // 副标题：锁定理由（AI 按人设记忆/上下文生成；锁定期可被 AI 随时改写，浅灰居中）
        TextView subtitle = new TextView(ctx);
        subtitle.setText(reason);
        subtitle.setTextSize(14);
        subtitle.setTextColor(Color.parseColor("#C7C7CC"));
        subtitle.setGravity(Gravity.CENTER);
        subtitle.setLineSpacing(dp(5), 1f);
        subtitle.setPadding(dp(10), dp(14), dp(10), 0);
        subtitle.setTag("subtitle");
        box.addView(subtitle);

        // 倒计时：纤细无衬线「剩余 X分Y秒 自动解锁」（机主规格）
        TextView countdown = new TextView(ctx);
        countdown.setTextSize(17);
        countdown.setTypeface(Typeface.create("sans-serif-light", Typeface.NORMAL));
        countdown.setTextColor(Color.parseColor("#EBEBF0"));
        countdown.setGravity(Gravity.CENTER);
        countdown.setPadding(dp(16), dp(22), dp(16), 0);
        countdown.setTag("countdown");
        countdown.setText(countdownText(e)); // v2.6 多锁：这把锁自己的倒计时
        box.addView(countdown);

        // 尝试次数（柔和暗红 #FF453A——机主规格「这是你第 N 次想打开它了」）
        TextView attempts = new TextView(ctx);
        attempts.setTextSize(13);
        attempts.setTextColor(Color.parseColor("#FF453A"));
        attempts.setGravity(Gravity.CENTER);
        attempts.setPadding(0, dp(10), 0, 0);
        attempts.setTag("attempts");
        box.addView(attempts);

        // 【去哄哄 TA】白色半透明毛玻璃胶囊（rgba(255,255,255,0.15)·圆角 99px·白字）
        Button coax = new Button(ctx);
        coax.setText("去哄哄 " + who);
        coax.setTextSize(16);
        coax.setTextColor(Color.WHITE);
        coax.setAllCaps(false);
        coax.setPadding(0, 0, 0, 0);
        coax.setStateListAnimator(null);
        GradientDrawable coaxBg = new GradientDrawable();
        coaxBg.setCornerRadius(dp(99));
        coaxBg.setColor(Color.parseColor("#26FFFFFF"));
        coaxBg.setStroke(dp(1), Color.parseColor("#40FFFFFF"));
        coax.setBackground(coaxBg);
        coax.setOnClickListener((v) -> {
            try {
                openChatWithTarget(e);
            } catch (Throwable ignored) {
            }
            // 立即收窗去聊天（锁仍然生效，遮罩绝不盖住自家聊天界面；再点被锁 App 露头即再弹）
            try {
                removeOverlay();
            } catch (Throwable ignored) {
            }
        });
        LinearLayout.LayoutParams coaxLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(54));
        coaxLp.topMargin = dp(34);
        box.addView(coax, coaxLp);

        // 【返回主屏幕】深灰色半透明胶囊（浅灰字）
        Button home = new Button(ctx);
        home.setText("返回主屏幕");
        home.setTextSize(15);
        home.setTextColor(Color.parseColor("#C7C7CC"));
        home.setAllCaps(false);
        home.setPadding(0, 0, 0, 0);
        home.setStateListAnimator(null);
        GradientDrawable homeBg = new GradientDrawable();
        homeBg.setCornerRadius(dp(99));
        homeBg.setColor(Color.parseColor("#802A2A2E"));
        homeBg.setStroke(dp(1), Color.parseColor("#26FFFFFF"));
        home.setBackground(homeBg);
        home.setOnClickListener((v) -> {
            try {
                goHome(); // 保险：若用户从其他入口进来，再送一程回桌面
            } catch (Throwable ignored) {
            }
            removeOverlay(); // 立即收起（点按钮=用户放弃打开，tick 会再判定）
        });
        LinearLayout.LayoutParams homeLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(46));
        homeLp.topMargin = dp(12);
        box.addView(home, homeLp);

        // 【强制解锁】极其微弱的底部文字链接（下划线；点击弹二次确认卡——机主规格）
        TextView force = new TextView(ctx);
        force.setText("强制解锁");
        force.setTextSize(12);
        force.setTextColor(Color.parseColor("#66FFFFFF"));
        force.setGravity(Gravity.CENTER);
        force.setPadding(0, dp(16), 0, dp(4));
        force.setPaintFlags(force.getPaintFlags() | Paint.UNDERLINE_TEXT_FLAG);
        force.setOnClickListener((v) -> {
            try {
                View cl = root.findViewWithTag("confirmLayer");
                if (cl != null) cl.setVisibility(View.VISIBLE);
            } catch (Throwable ignored) {
            }
        });
        box.addView(force);

        // ===== 强制解锁·二次确认卡（窗内浮层——遮罩窗口不可聚焦，不能用系统 Dialog）。
        //  v2.6 多锁：强解只解 e 这一把锁（其他锁照常拦截）。 =====
        root.addView(buildForceConfirmLayer(ctx, who, what, e), new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        return root;
    }

    /** 头像兜底：无头像/解码失败时用角色名首字的圆形 monogram（半透明白底 + 白粗字） */
    private void addMonogramAvatar(Context ctx, FrameLayout wrap, String who) {
        TextView mv = new TextView(ctx);
        String c = who == null || who.isEmpty() ? "TA" : who.trim();
        mv.setText(c.substring(0, c.offsetByCodePoints(0, 1)));
        mv.setTextSize(40);
        mv.setTypeface(Typeface.DEFAULT_BOLD, Typeface.BOLD);
        mv.setTextColor(Color.WHITE);
        mv.setGravity(Gravity.CENTER);
        GradientDrawable mb = new GradientDrawable();
        mb.setShape(GradientDrawable.OVAL);
        mb.setColor(Color.parseColor("#2EFFFFFF"));
        mv.setBackground(mb);
        wrap.addView(mv, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    }

    /** 强制解锁二次确认卡：全屏半透明黑浮层 + 居中深色圆角卡（取消 / 解锁 胶囊双钮）。 */
    private FrameLayout buildForceConfirmLayer(Context ctx, String who, String what, final LockEntry e) {
        FrameLayout layer = new FrameLayout(ctx);
        layer.setTag("confirmLayer");
        layer.setVisibility(View.GONE);
        layer.setClickable(true); // 挡住背后的按钮
        layer.setBackgroundColor(Color.parseColor("#99000000"));
        // 点空白 = 取消
        layer.setOnClickListener((v) -> v.setVisibility(View.GONE));

        LinearLayout card = new LinearLayout(ctx);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(24), dp(22), dp(24), dp(20));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setCornerRadius(dp(22));
        cardBg.setColor(Color.parseColor("#F21C1C1E"));
        cardBg.setStroke(dp(1), Color.parseColor("#26FFFFFF"));
        card.setBackground(cardBg);
        layer.addView(card, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        TextView ct = new TextView(ctx);
        ct.setText("强制解锁「" + what + "」？");
        ct.setTextSize(16);
        ct.setTypeface(Typeface.DEFAULT_BOLD, Typeface.BOLD);
        ct.setTextColor(Color.WHITE);
        ct.setGravity(Gravity.CENTER);
        card.addView(ct);

        TextView cb = new TextView(ctx);
        cb.setText(who + " 会知道你绕过了锁定");
        cb.setTextSize(13);
        cb.setTextColor(Color.parseColor("#99FFFFFF"));
        cb.setGravity(Gravity.CENTER);
        cb.setPadding(0, dp(8), 0, 0);
        card.addView(cb);

        LinearLayout row = new LinearLayout(ctx);
        row.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        rowLp.topMargin = dp(18);
        card.addView(row, rowLp);

        Button cancel = new Button(ctx);
        cancel.setText("取消");
        cancel.setTextSize(15);
        cancel.setTextColor(Color.parseColor("#EBEBF0"));
        cancel.setAllCaps(false);
        cancel.setPadding(0, 0, 0, 0);
        cancel.setStateListAnimator(null);
        GradientDrawable cancelBg = new GradientDrawable();
        cancelBg.setCornerRadius(dp(99));
        cancelBg.setColor(Color.parseColor("#3A3A3C"));
        cancel.setBackground(cancelBg);
        cancel.setOnClickListener((v) -> layer.setVisibility(View.GONE));
        LinearLayout.LayoutParams cLp = new LinearLayout.LayoutParams(0, dp(46), 1f);
        cLp.setMarginEnd(dp(6));
        row.addView(cancel, cLp);

        Button confirm = new Button(ctx);
        confirm.setText("解锁");
        confirm.setTextSize(15);
        confirm.setTextColor(Color.BLACK);
        confirm.setAllCaps(false);
        confirm.setPadding(0, 0, 0, 0);
        confirm.setStateListAnimator(null);
        GradientDrawable confirmBg = new GradientDrawable();
        confirmBg.setCornerRadius(dp(99));
        confirmBg.setColor(Color.WHITE);
        confirm.setBackground(confirmBg);
        confirm.setOnClickListener((v) -> {
            // 解锁前先落事件（removeEntryInternal 会移锁）——AI 感知强解的信号源。
            // v2.6 多锁：只强解 e 这一把（其他锁照常拦截）。
            try {
                persistEvent("force-unlock", e.pkg,
                        "机主没有哄，直接强制解锁（期间共拦截 " + e.openAttempts + " 次）");
            } catch (Throwable ignored) {
            }
            try {
                removeEntryInternal(getApplicationContext(), e.pkg, "user-force");
            } catch (Throwable ignored) {
            }
            try {
                new Handler(Looper.getMainLooper()).post(() -> {
                    try {
                        Toast.makeText(getApplicationContext(),
                                "已解锁（" + who + "会知道你强解的哦）", Toast.LENGTH_SHORT).show();
                    } catch (Throwable ignored) {
                    }
                });
            } catch (Throwable ignored) {
            }
        });
        LinearLayout.LayoutParams okLp = new LinearLayout.LayoutParams(0, dp(46), 1f);
        okLp.setMarginStart(dp(6));
        row.addView(confirm, okLp);

        return layer;
    }

    /**
     * 去哄哄：拉起 MainActivity 并带上 localNotify 同款 target extra
     * （{app:'wechat'|'qq'|'chat', contactId}）→ handleOnNewIntent →
     * injectLocalNotifyOpen → 网页导航总线直达对应聊天界面。
     * 冷启动（App 被杀过）由 MainActivity.onCreate 的 extras 兜底处理。
     * v2.2.5 F-5：contactId 缺失（AI 没带会话上下文）时不再不显示按钮——
     * 直接拉起 App 首页（聊天列表所在），TA 自己点进去哄。
     * v2.6 多锁：按 e 这把锁的锁定者跳转（多把锁各自的联系人各回各家）。
     */
    private void openChatWithTarget(LockEntry e) {
        final String contactId = e.contactId;
        final String appKind = e.appKind;
        try {
            if (contactId == null || contactId.isEmpty()) {
                Intent home = new Intent(this, MainActivity.class);
                home.setPackage(getPackageName());
                home.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                startActivity(home);
                return;
            }
            String navApp = "wx".equals(appKind) ? "wechat" : "qq".equals(appKind) ? "qq" : "chat";
            JSONObject target = new JSONObject();
            target.put("app", navApp);
            target.put("contactId", contactId);
            Intent i = new Intent(this, MainActivity.class);
            i.setPackage(getPackageName());
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            i.putExtra("local_notify_url", "/");
            i.putExtra("local_notify_target", target.toString());
            startActivity(i);
        } catch (Throwable ignored) {
            // 拉起失败：至少回 App 首页
            try {
                Intent i = new Intent(this, MainActivity.class);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                startActivity(i);
            } catch (Throwable ignored2) {
            }
        }
    }

    /** v2.2.0 倒计时每秒刷新（uiTickHandler 驱动；到期即时解锁免等下一轮 tick）。
     *  v2.6 多锁：在屏那把锁到期即时解（其余锁由 tick 逐把扫）。 */
    private void startUiTick() {
        if (uiTickHandler == null) return;
        uiTickHandler.removeCallbacksAndMessages(null);
        uiTickHandler.postDelayed(new Runnable() {
            @Override
            public void run() {
                try {
                    if (!overlayShowing || uiTickHandler == null) return;
                    LockEntry e = overlayPkg != null ? locks.get(overlayPkg) : null;
                    if (e == null) return; // 在屏锁已解（收窗在路上）
                    // 到期即时解锁（倒计时最后一秒落地，免等 2s 轮询）
                    if (e.unlockAt != 0 && System.currentTimeMillis() >= e.unlockAt) {
                        persistEvent("native-unlock", e.pkg, "");
                        removeEntryInternal(getApplicationContext(), e.pkg, "expired");
                        return;
                    }
                    refreshOverlayTexts();
                    uiTickHandler.postDelayed(this, 1000L);
                } catch (Throwable ignored) {
                    // UI 刷新绝不 crash
                }
            }
        }, 1000L);
    }

    /** 每秒刷新倒计时文案 + 拦截次数行 + 环形进度（v2.4.1：视图挂在主线程，非主线程调用自动转发） */
    private void refreshOverlayTexts() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            refreshOverlayTextsInner();
        } else {
            new Handler(Looper.getMainLooper()).post(this::refreshOverlayTextsInner);
        }
    }

    private void refreshOverlayTextsInner() {
        try {
            if (overlayView == null) return;
            LockEntry e = overlayPkg != null ? locks.get(overlayPkg) : null;
            if (e == null) return; // 在屏锁已解除（收窗在路上）
            TextView countdown = (TextView) overlayView.findViewWithTag("countdown");
            if (countdown != null) {
                countdown.setText(countdownText(e));
            }
            TextView attempts = (TextView) overlayView.findViewWithTag("attempts");
            if (attempts != null) {
                attempts.setText(e.openAttempts >= 2
                        ? "这是你第 " + e.openAttempts + " 次想打开它了"
                        : "");
            }
            // v2.4.4 锁定留言热更新：AI 按人设/记忆/尝试次数改写 message 后（updateLockMessage），
            // 展示中的遮罩下一秒即同步新文案（不重建 View 树，防闪烁）。
            TextView subtitle = (TextView) overlayView.findViewWithTag("subtitle");
            if (subtitle != null && e.message != null && !e.message.isEmpty()
                    && !e.message.equals(subtitle.getText().toString())) {
                subtitle.setText(e.message);
            }
        } catch (Throwable ignored) {
        }
    }

    /** v2.6 多锁：逐锁的倒计时文案（在屏那把锁的 unlockAt/charName） */
    private String countdownText(LockEntry e) {
        if (e.unlockAt == 0) return "哄好 " + (e.charName == null || e.charName.isEmpty() ? "TA" : e.charName) + " 之前，它就归我管";
        long left = e.unlockAt - System.currentTimeMillis();
        if (left <= 0) return "马上解锁…";
        long min = left / 60_000L;
        long sec = (left % 60_000L) / 1000L;
        if (min >= 1) return "剩余 " + min + "分" + (sec < 10 ? "0" : "") + sec + "秒 自动解锁";
        return "剩余 " + sec + "秒 自动解锁";
    }

    private void removeOverlay() {
        // v2.4.1：视图上屏/移除统一主线程（addView 绑定的 ViewRoot 线程必须一致）；
        // 收窗后立刻预构建下一发（用户再手贼点被锁 App 时又是零构建 addView）。
        // v2.6 多锁：预构建绑定最后在屏的那把锁（锁仍在表内才预热）。
        final String lastPkg = overlayPkg;
        Runnable rm = () -> {
            try {
                if (uiTickHandler != null) uiTickHandler.removeCallbacksAndMessages(null);
                if (overlayView != null && wm != null) wm.removeView(overlayView);
            } catch (Throwable ignored) {
            }
            overlayView = null;
            overlayShowing = false;
            overlayPkg = null;
            prebuiltOverlay = null; // 旧锁的预缓存一并作废（换锁目标时现场重建）
            prebuiltOverlayPkg = null;
            if (lastPkg != null) prebuildOverlay(locks.get(lastPkg));
        };
        if (Looper.myLooper() == Looper.getMainLooper()) rm.run();
        else new Handler(Looper.getMainLooper()).post(rm);
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    // ================= 前台服务通知 =================

    private void startForegroundNotify() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null && Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID, "应用锁定守护", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("吃醋锁/应用锁定生效期间的后台守护");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
            Notification n = new NotificationCompat.Builder(this, CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.ic_lock_lock)
                    .setContentTitle("吃醋守护运行中")
                    .setContentText("锁定名单应用将被立即弹回桌面")
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .build();
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFY_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFY_ID, n);
            }
        } catch (Throwable ignored) {
            // 通知失败不阻塞锁
        }
    }

    // ================= 事件落盘（环形 50 条，与旧协议兼容） =================

    /** 事件落盘用的应用级 context（onCreate 时缓存；服务存活期间必然可用） */
    private static volatile Context appCtx;

    /** 事件落盘（环形 50 条，与旧协议兼容） */
    private static void persistEvent(String type, String pkg, String text) {
        try {
            Context app = appCtx;
            if (app == null) return;
            SharedPreferences sp = app.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            JSONArray arr;
            try {
                arr = new JSONArray(sp.getString(EVENTS_KEY, "[]"));
            } catch (Throwable t) {
                arr = new JSONArray();
            }
            JSONObject o = new JSONObject();
            o.put("ts", System.currentTimeMillis());
            o.put("type", type);
            o.put("pkg", pkg == null ? "" : pkg);
            o.put("text", text == null ? "" : text);
            arr.put(o);
            while (arr.length() > EVENT_RING_MAX) {
                arr.remove(0);
            }
            sp.edit().putString(EVENTS_KEY, arr.toString()).apply();
        } catch (Throwable ignored) {
        }
    }

    // ================= JS 桥静态入口（插件调用） =================

    /**
     * 建锁/续锁（v2.6 多锁：upsert 这一把，其余锁不动；pkg 空=全局解锁停服务——旧契约）。
     * 返回 null=ok，否则失败原因。v2.4.2 新增 avatar（拦截窗头像 dataURL；空 = 角色名
     * 首字 monogram）；v2.6 新增 src（'jealousy'=吃醋锁 / 'ai'=freezeRealApp 工具锁，
     * 缺省 jealousy——旧单锁无从判来源的口径）。
     */
    public static String syncLock(Context ctx, String pkg, long ua, String charName, String message,
                                  String contactId, String appKind, String avatar, String src) {
        try {
            if (pkg == null || pkg.trim().isEmpty()) {
                // 解锁（旧契约：pkg 空 = 全局）：服务可能未运行（无锁可解）也算成功
                if (serviceRunning) {
                    Intent stop = new Intent(ctx, LockOverlayService.class);
                    stop.putExtra(EXTRA_PKG, ""); // 空包名走全局解锁分支
                    if (Build.VERSION.SDK_INT >= 26) {
                        ctx.startForegroundService(stop);
                    } else {
                        ctx.startService(stop);
                    }
                } else {
                    synchronized (LOCKS_MUTEX) {
                        locks.clear();
                    }
                }
                clearAttemptsAll(ctx);
                clearPersistedLocks(ctx); // v2.1.0 同步清掉持久化锁
                return null;
            }
            if (!pkg.matches("^[\\w.]+$")) return "bad-pkg";
            if (!Settings.canDrawOverlays(ctx)) return "no-overlay-permission";
            // v2.6 多锁：锁表 upsert + 落盘在桥线程先落（服务没拉起也先保住持久化，
            // BootReceiver/JS 自愈有据可查），再拉服务（onStartCommand 幂等补齐 + 起轮询）。
            upsertEntry(ctx, pkg.trim(), ua, charName, message, contactId, appKind, avatar, src);
            Intent i = new Intent(ctx, LockOverlayService.class);
            i.putExtra(EXTRA_PKG, pkg.trim());
            i.putExtra(EXTRA_UNLOCK_AT, ua);
            i.putExtra(EXTRA_CHAR_NAME, charName == null ? "" : charName);
            i.putExtra(EXTRA_MESSAGE, message == null ? "" : message);
            i.putExtra(EXTRA_CONTACT_ID, contactId == null ? "" : contactId);
            i.putExtra(EXTRA_APP_KIND, appKind == null ? "" : appKind);
            i.putExtra(EXTRA_AVATAR, avatar == null ? "" : avatar);
            i.putExtra(EXTRA_SRC, src == null ? "" : src);
            if (Build.VERSION.SDK_INT >= 26) {
                ctx.startForegroundService(i);
            } else {
                ctx.startService(i);
            }
            return null;
        } catch (Throwable t) {
            // Android 12+ 后台启动前台服务限制等
            return t.getMessage() == null ? "start-failed" : t.getMessage();
        }
    }

    /**
     * v2.6 解锁（新通道，机主令「把抖音解开」只解抖音）：
     * - unlockPkg 非空 = 只解该包（该锁的计数/持久化/遮罩一并收，其他锁不动）；
     * - unlockPkg 空 + scope='jealousy'/'ai' = 按来源拆锁（吃醋锁闲时同步只拆自己的；
     *   AI unfreezeRealApp 全解只拆 ai 锁）；
     * - 两者都空 = 全局解锁（旧契约兜底，旧 WebView 调 unlockApp() 不带参数走这里）。
     * 键名 unlockPkg/scope 对旧 APK 的 syncLockInner 不可见（它只认 pkg 且非空=建锁）——
     * 旧 APK + 新 WebView 组合下行为=旧行为（全局解锁），绝不会被误当锁指令。
     * 服务未运行（锁表必空）时直接清持久化，幂等成功。
     */
    public static String unlock(Context ctx, String unlockPkg, String scope) {
        try {
            boolean single = unlockPkg != null && !unlockPkg.trim().isEmpty();
            boolean scoped = !single && scope != null && !scope.trim().isEmpty();
            if (serviceRunning) {
                Intent i = new Intent(ctx, LockOverlayService.class);
                i.putExtra(EXTRA_MODE, MODE_UNLOCK);
                if (single) {
                    i.putExtra(EXTRA_UNLOCK_PKG, unlockPkg.trim());
                } else if (scoped) {
                    i.putExtra(EXTRA_SCOPE, scope.trim());
                }
                if (Build.VERSION.SDK_INT >= 26) {
                    ctx.startForegroundService(i);
                } else {
                    ctx.startService(i);
                }
                return null;
            }
            // 服务未运行：锁表必为空（internalUnlockAll/移除路径都清过表）——
            // 防御性直改静态表 + 清持久化（幂等成功，绝不报错）
            if (single) {
                removeEntryInternal(ctx, unlockPkg.trim(), "js-unlock-pkg");
            } else if (scoped) {
                internalUnlockScoped(ctx, scope.trim(), "js-unlock-scope");
            } else {
                synchronized (LOCKS_MUTEX) {
                    locks.clear();
                }
                clearAttemptsAll(ctx);
                clearPersistedLocks(ctx);
            }
            return null;
        } catch (Throwable t) {
            return t.getMessage() == null ? "unlock-failed" : t.getMessage();
        }
    }

    // ================= v6.6 聊天锁 JS 桥静态入口（插件 chatLockStart / chatLockStop 调用） =================

    /**
     * v6.6 聊天锁开启（插件桥 chatLockStart 调用）：置状态 + 落盘 + 拉服务（mode=chat-lock
     * 指令——绝不会被误当锁指令/全局解锁指令），逃逸判定/到期都落在 tick 轮询里。
     * unlockAt=0 = 锁到手动解除为止。charName/message/contactId/appKind 为预留参数
     * （未来聊天锁弹窗文案/直达聊天用——聊天锁本身无遮罩）。返回 null=ok / 失败原因。
     */
    public static String chatLockStart(Context ctx, long unlockAt, String charName, String message,
                                       String contactId, String appKind) {
        try {
            if (ctx == null) return "no-context";
            // 逃逸判定依赖 UsageStats 前台判定（currentForegroundPkg）：无使用情况权限循环就是瞎的——
            // 如实报原因（无障碍只是踢回通道的增强，无障碍缺失只弱化踢回、不影响瞎不瞎）。
            try {
                AppOpsManager aom = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
                boolean usage = aom != null && aom.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                        Process.myUid(), ctx.getPackageName()) == AppOpsManager.MODE_ALLOWED;
                if (!usage) return "no-usage-permission";
            } catch (Throwable ignored) {
                // 判不了：放行走老路（tick 的 degrade 路径有兜底）
            }
            chatLockUnlockAt = unlockAt;
            chatLockAttempts = 0; // 每次开启从头计数（续锁=新一轮）
            chatLockActive = true;
            lastChatLockAt = 0L; // 防抖清零：第一次逃逸立即动作
            persistChatLock(ctx);
            // 拉服务（镜像 syncLock 的启动模式；显式 mode=chat-lock 防止空 intent 被误当
            // 「空 pkg=全局解锁」把聊天锁掐死）。服务已运行 → 重发 intent 点亮轮询循环。
            Intent i = new Intent(ctx, LockOverlayService.class);
            i.putExtra(EXTRA_MODE, MODE_CHAT_LOCK);
            if (Build.VERSION.SDK_INT >= 26) {
                ctx.startForegroundService(i);
            } else {
                ctx.startService(i);
            }
            return null;
        } catch (Throwable t) {
            return t.getMessage() == null ? "start-failed" : t.getMessage();
        }
    }

    /**
     * v6.6 聊天锁解除（插件桥 chatLockStop 调用）：清状态 + 清持久化；锁表也空 → 停服务
     * （聊天锁活跃时 internalUnlockAll 会保服务，所以这里自己发空 pkg 指令收尾）。
     * 仅之前确实活跃（内存静态位或持久化记录——进程重启后静态位重置但记录仍在，须可清可
     * 事件）时落 chat-lock-released 事件，幂等重复调用不双发。返回 null=ok / 失败原因。
     */
    public static String chatLockStop(Context ctx) {
        try {
            if (ctx == null) return "no-context";
            boolean wasActive = chatLockActive;
            if (!wasActive) {
                // 进程重启后静态位已重置而记录仍在：按持久化记录判活跃（要清干净+要发事件）
                try {
                    Context app = ctx != null ? ctx : appCtx;
                    if (app != null) {
                        wasActive = app.getSharedPreferences(CHAT_PREFS_NAME, MODE_PRIVATE)
                                .getBoolean(KEY_CHAT_ACTIVE, false);
                    }
                } catch (Throwable ignored) {
                }
            }
            chatLockActive = false;
            chatLockUnlockAt = 0L;
            chatLockAttempts = 0;
            persistChatLock(ctx);
            if (wasActive) {
                persistEvent("chat-lock-released", "", "手动解除");
            }
            // 锁表也空 → 服务退役（还持有 App 锁则服务继续为锁表站岗）
            if (locks.isEmpty() && serviceRunning) {
                Intent stop = new Intent(ctx, LockOverlayService.class);
                stop.putExtra(EXTRA_PKG, ""); // 空包名走全局解锁路径（收遮罩+停服务）
                if (Build.VERSION.SDK_INT >= 26) {
                    ctx.startForegroundService(stop);
                } else {
                    ctx.startService(stop);
                }
            }
            return null;
        } catch (Throwable t) {
            return t.getMessage() == null ? "stop-failed" : t.getMessage();
        }
    }

    /**
     * v2.4.4 锁定期热更新留言（AI 按人设/记忆/尝试次数改写拦截窗文案）：
     * 只改 message + 持久化（重启重梳/下次弹窗都用新文案），绝不重置尝试计数/解锁时间；
     * 遮罩在展 → 下一秒 refreshOverlayTextsInner 同步；未展 → 重新预构建下一发。
     * v2.6 多锁：pkg 非空 = 只改那把锁的留言（旧调用不带 pkg = 全部锁，含旧单锁口径）。
     */
    public static String updateLockMessage(Context ctx, String pkg, String msg) {
        try {
            if (msg == null) msg = "";
            msg = msg.trim();
            if (msg.isEmpty()) return "empty-message";
            if (locks.isEmpty()) return "no-active-lock";
            boolean any = false;
            synchronized (LOCKS_MUTEX) {
                for (LockEntry e : locks.values()) {
                    if (pkg != null && !pkg.trim().isEmpty() && !pkg.equals(e.pkg)) continue;
                    e.message = msg;
                    any = true;
                }
                if (any) persistLocks(ctx);
            }
            if (!any) return "no-active-lock";
            LockOverlayService svc = instance;
            if (svc != null) {
                svc.refreshOverlayTexts(); // 展示中的遮罩即时换文案
                if (svc.overlayPkg != null) svc.prebuildOverlay(locks.get(svc.overlayPkg)); // 未展示的下一发也用新文案
            }
            return null;
        } catch (Throwable t) {
            return t.getMessage() == null ? "update-failed" : t.getMessage();
        }
    }

    /** 守护状态快照（v2.6 多锁：单锁兼容字段取「主锁」；lockList=全部活跃锁） */
    public static class Snapshot {
        public boolean running;
        public String pkg;
        public long unlockAt;
        public int eventCount;
        public boolean overlayShown;
        public boolean usageAccess;
        public boolean overlayPerm;
        public int openAttempts;
        /** v2.6：全部活跃锁（新 JS 判定锁定名单/续锁去重用；旧 JS 读不到就走 pkg 兼容字段） */
        public List<LockEntry> lockList = new ArrayList<>();
    }

    public static Snapshot snapshot(Context ctx) {
        Snapshot s = new Snapshot();
        s.running = serviceRunning && !locks.isEmpty();
        LockEntry primary = primaryEntry();
        s.pkg = primary != null ? primary.pkg : null;
        s.unlockAt = primary != null ? primary.unlockAt : 0L;
        s.overlayShown = overlayShowing;
        s.openAttempts = primary != null ? primary.openAttempts : 0;
        for (LockEntry e : locks.values()) {
            s.lockList.add(e);
        }
        s.eventCount = 0;
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            JSONArray arr = new JSONArray(sp.getString(EVENTS_KEY, "[]"));
            s.eventCount = arr.length();
        } catch (Throwable ignored) {
        }
        try {
            AppOpsManager aom = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            s.usageAccess = aom != null && aom.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(), ctx.getPackageName()) == AppOpsManager.MODE_ALLOWED;
        } catch (Throwable ignored) {
        }
        s.overlayPerm = Settings.canDrawOverlays(ctx);
        return s;
    }

    /** 取走并清空落盘事件 */
    public static List<JSONObject> drainEvents(Context ctx) {
        List<JSONObject> out = new ArrayList<>();
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String raw = sp.getString(EVENTS_KEY, "[]");
            sp.edit().remove(EVENTS_KEY).apply();
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                out.add(arr.getJSONObject(i));
            }
        } catch (Throwable ignored) {
            // 脏数据 → 当空处理（已清掉）
        }
        return out;
    }

    // ================= v2.1.0 开机重梳（BootReceiver 调用） =================

    /**
     * v2.4.13 START_STICKY 回拉原地重梳（onStartCommand intent==null 时调用）：
     * 读持久化锁表（v2.6 多锁：逐条恢复），未到期的【现场重新武装】（与建锁路径同构，
     * 但不再二次 startService，避免与本次 onStartCommand 重入竞态）；无记录/全部已到期/
     * 权限缺失→false（调用方走干净解锁停服务）。头像/留言/角色名/计数全部从持久化恢复，
     * 重梳后拦截窗体验与更新前完全一致。
     */
    private boolean rearmLockInPlace() {
        try {
            if (!Settings.canDrawOverlays(this)) return false; // 悬浮窗权限被系统重置→交 JS 自愈重锁
            List<LockEntry> persisted = loadPersistedLocks(this);
            long now = System.currentTimeMillis();
            boolean any = false;
            synchronized (LOCKS_MUTEX) {
                locks.clear();
                for (LockEntry e : persisted) {
                    if (e.unlockAt != 0 && now >= e.unlockAt) continue; // 已到期：不重梳
                    boolean never = false;
                    for (String bad : NEVER_LOCK) {
                        if (bad.equals(e.pkg)) {
                            never = true;
                            break;
                        }
                    }
                    if (never) continue;
                    // v2.4.34 计数全局同步：重梳同一把锁时接续累计（不同锁身份 restore 返回 0）
                    e.openAttempts = restoreAttempts(this, e.pkg, e.unlockAt);
                    e.onLockedSticky = false;
                    e.lastAttemptCountAt = 0L;
                    if (e.appLabel == null || e.appLabel.isEmpty()) {
                        e.appLabel = resolveAppLabel(this, e.pkg); // v2.2.5 F-2：拦截窗标题用中文应用名
                    }
                    locks.put(e.pkg, e);
                    any = true;
                }
                if (any) persistLocks(this);
            }
            if (!any) {
                clearPersistedLocks(this); // 全部到期/非法：清干净（JS drain 事件对账自然收敛）
                return false;
            }
            if (engine != null) {
                final List<LockEntry> snapshotList = new ArrayList<>(locks.values());
                engine.post(() -> {
                    for (LockEntry e : snapshotList) {
                        try {
                            decodeAvatar(e);
                        } catch (Throwable ignored) {
                        }
                    }
                });
            }
            startForegroundNotify();
            scheduleTick(0L);
            prebuildOverlay(primaryEntry());
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * 重启后重梳持久化的活跃锁（v2.6 多锁：逐把重梳）：重启前没到期（或锁到哄好
     * unlockAt=0）的锁重新武装遮罩锁；已过期/无锁则只清持久化记录。权限缺失（悬浮窗
     * 被系统回收）时 syncLock 会返回失败原因——静默保留持久化，用户重开 App 后 JS 侧
     * 自愈重锁。
     */
    public static void rearmFromPrefs(Context ctx) {
        try {
            List<LockEntry> persisted = loadPersistedLocks(ctx);
            if (persisted.isEmpty()) {
                clearPersistedLocks(ctx);
                return;
            }
            long now = System.currentTimeMillis();
            boolean any = false;
            for (LockEntry e : persisted) {
                // 已到期：不重梳（JS 醒来后 drain 事件对账自然收敛）
                if (e.unlockAt != 0 && now >= e.unlockAt) continue;
                boolean never = false;
                for (String bad : NEVER_LOCK) {
                    if (bad.equals(e.pkg)) {
                        never = true;
                        break;
                    }
                }
                if (never) continue;
                String fail = syncLock(ctx, e.pkg, e.unlockAt, e.charName, e.message,
                        e.contactId, e.appKind, e.avatarData, e.src);
                if (fail == null) any = true;
            }
            if (!any) clearPersistedLocks(ctx);
        } catch (Throwable ignored) {
            // 开机重梳绝不 crash
        }
    }
}
