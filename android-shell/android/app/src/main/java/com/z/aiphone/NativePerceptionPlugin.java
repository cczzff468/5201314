package com.z.aiphone;

import android.app.Activity;
import android.app.AlarmManager;
import android.app.AppOpsManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.drawable.Icon;
import android.media.AudioManager;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.os.Process;
import android.provider.MediaStore;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.util.Log;
import android.view.WindowManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.Bridge;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 原生感知插件（网页 window.Capacitor.Plugins.NativePerception）：
 *
 * 【v2.0.0 去 Shizuku 化大重构】全部真机能力改由安卓原生系统 API + 无障碍服务实现，
 * Shizuku 相关（binder 授权 / UserService AIDL / shell 白名单执行 / dumpsys /
 * screencap / uiautomator / ime 切换）全部移除：
 *
 * ① UsageStats 真机感知（不变）：getUsageSnapshot —— UsageStatsManager.queryEvents
 *    事件流配对聚合（RESUMED→PAUSED、息屏/锁屏即结算、今日裁剪、桌面排除）。
 *
 * ② 无障碍能力组（新）：accessibilityPermission / openAccessibilitySettings /
 *    a11yScreenshot（API30+ 静默截屏）/ a11yTap / a11ySwipe / a11yKey / a11yInput /
 *    getScreenSize / getForegroundApp（事件流前台，替代 dumpsys window）。
 *
 * ③ 应用锁定遮罩组（新，替代 pm suspend）：lockApp / unlockApp +
 *    jealousyGuardSyncLock / jealousyGuardStatus / jealousyGuardDrainEvents ——
 *    LockOverlayService 以 UsageStats 3s 轮询 + SYSTEM_ALERT_WINDOW 全屏遮罩实现拦截。
 *    v6.6 聊天锁原生守护：chatLockStart / chatLockStop —— 机主被锁在本 App 聊天里，切走
 *    真机 App → 踢回+拉回本 App + 逃逸计数（chat-lock-attempt / chat-lock-released 事件，
 *    同一 drainEvents 通道）。
 *
 * ④ 主动拉起（新，替代 am start）：bringToFront（FLAG_ACTIVITY_NEW_TASK 拉回本
 *    App 聊天）/ openApp（任意应用 LaunchIntent）。
 *
 * ⑤ 消息读取组（新，替代 content/dumpsys shell）：getRecentSMS（ContentResolver
 *    读短信收件箱）/ getRecentNotifications（MediaListenerService 通知环形缓冲）。
 *
 * ⑥ 原生信息组（新，替代 dumpsys）：getBatteryStatus（BatteryManager 粘性广播）/
 *    getVolume / setVolume（AudioManager）/ listInstalledApps（PackageManager）。
 *
 * ⑦ 媒体感知（不变）：NotificationListenerService（MediaListenerService）正在听什么歌。
 *
 * ⑧ 屏幕抓帧（不变）：MediaProjection 授权流（无障碍截屏的备选通道）。
 *
 * ⑨ 权限中心 11 项（新）：无障碍 / 使用情况 / 悬浮窗 / 通知使用 / 短信 / 通讯录 /
 *    日历 / 闹钟 / 位置 / 媒体文件 / 电池优化 —— 状态查询 + 原生 Intent 直达授权页。
 *
 * ⑩ Mobile Agent 底座（保留）：agentShouldStop / agentResetStop / agentNotify /
 *    agentNotifyEnd / localNotify（点击直达）/ setVolumeKeyTurn。
 */
@CapacitorPlugin(
    name = "NativePerception",
    permissions = {
        // v1.6.1 语音唤起修复：麦克风运行时权限（Manifest 已声明 RECORD_AUDIO）
        @Permission(strings = { android.Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        // Android 13+ 通知运行时权限（设置页「允许通知」开关用）
        @Permission(strings = { android.Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications"),
        // v1.9.36 位置运行时权限
        @Permission(strings = {
                android.Manifest.permission.ACCESS_FINE_LOCATION,
                android.Manifest.permission.ACCESS_COARSE_LOCATION
        }, alias = "location"),
        // v2.0.0 读取短信（危险权限；getRecentSMS 工具与权限中心共用）
        @Permission(strings = { android.Manifest.permission.READ_SMS }, alias = "sms"),
        // v2.0.0 通讯录读写
        @Permission(strings = {
                android.Manifest.permission.READ_CONTACTS,
                android.Manifest.permission.WRITE_CONTACTS
        }, alias = "contacts"),
        // v2.0.0 日历读写
        @Permission(strings = {
                android.Manifest.permission.READ_CALENDAR,
                android.Manifest.permission.WRITE_CALENDAR
        }, alias = "calendar"),
        // v2.0.0 媒体文件（Android 13+ 细分媒体权限组）
        @Permission(strings = {
                android.Manifest.permission.READ_MEDIA_IMAGES,
                android.Manifest.permission.READ_MEDIA_VIDEO,
                android.Manifest.permission.READ_MEDIA_AUDIO
        }, alias = "mediaFiles33"),
        // v2.0.0 媒体文件（Android 12 及以下：旧存储权限）
        @Permission(strings = { android.Manifest.permission.READ_EXTERNAL_STORAGE }, alias = "mediaFilesLegacy"),
        // v2.3.0 发送短信（SmsManager 静默发送）
        @Permission(strings = { android.Manifest.permission.SEND_SMS }, alias = "sendSms"),
        // v2.3.0 直接拨打电话（ACTION_CALL；未授权时降级拉拨号盘）
        @Permission(strings = { android.Manifest.permission.CALL_PHONE }, alias = "callPhone"),
        // v2.4.2 身体活动（getStepCount 计步 / getCurrentActivity 运动识别；API 29+ 危险权限）
        @Permission(strings = { "android.permission.ACTIVITY_RECOGNITION" }, alias = "activityRecognition")
    }
)
public class NativePerceptionPlugin extends Plugin {

    private static final int REQ_SCREEN_CAPTURE = 2;

    /** 跨零点会话回看窗口：事件查询从「今日 0 点 - 2h」起，聚合时按今日裁剪 */
    private static final long SESSION_LOOKBACK_MS = 2 * 3600_000L;
    /** 同 App 内部 Activity 切换判定阈值：PAUSED→RESUMED 间隔小于此值视为同一次使用 */
    private static final long INTRA_APP_GAP_MS = 3000L;

    private PluginCall pendingCaptureCall;

    // ================= 事件模型（UsageStats 聚合口径） =================

    /* 事件类型（归一化后）：
     *   1 = 前台（ACTIVITY_RESUMED / MOVE_TO_FOREGROUND）
     *   2 = 失焦（ACTIVITY_PAUSED / ACTIVITY_STOPPED，即 MOVE_TO_BACKGROUND）
     *   3 = 息屏（SCREEN_NON_INTERACTIVE 16）
     *   4 = 亮屏（SCREEN_INTERACTIVE 15）
     *   5 = 锁屏显示（KEYGUARD_SHOWN 17）
     *   6 = 锁屏解除/解锁（KEYGUARD_HIDDEN 18）
     *   7 = 关机（DEVICE_SHUTDOWN 26）
     *   8 = 开机（DEVICE_STARTUP 27）
     * 3~8 为「门控事件」：pkg 可能为空（系统事件无归属包）。 */
    private static final class Ev {
        static final int T_RESUMED = 1;
        static final int T_CLOSED = 2;
        static final int T_SCREEN_OFF = 3;
        static final int T_SCREEN_ON = 4;
        static final int T_KEYGUARD_SHOWN = 5;
        static final int T_KEYGUARD_HIDDEN = 6;
        static final int T_SHUTDOWN = 7;
        static final int T_BOOT = 8;

        final long ts;
        final int type;
        final String pkg; // 门控事件可为 null

        Ev(long ts, int type, String pkg) {
            this.ts = ts;
            this.type = type;
            this.pkg = pkg;
        }
    }

    // ================= UsageStats（真机感知 · 原生引擎） =================

    @PluginMethod
    public void hasUsagePermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", checkUsagePermission());
        ret.put("supported", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void openUsagePermissionSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开系统设置：" + e.getMessage());
        }
    }

    /**
     * 今日前台会话聚合（v2.0.0 仅原生引擎；source 参数保留兼容但一律走原生）：
     * 事件级配对计时（RESUMED→PAUSED），息屏/锁屏/切走即停止计时；
     * 桌面 Launcher 只用于结算上一会话，自身时长不计入（数字健康口径）；
     * 带回看窗口 + 按今日裁剪（跨零点长会话不丢、不串天）。
     */
    @PluginMethod
    public void getUsageSnapshot(PluginCall call) {
        if (!checkUsagePermission()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needPermission", true);
            call.resolve(ret);
            return;
        }
        try {
            long now = System.currentTimeMillis();
            long startOfDay = startOfDay(now);
            List<Ev> evs = queryEventsList(startOfDay - SESSION_LOOKBACK_MS, now);
            JSObject ret = buildSnapshot(evs, startOfDay, now);
            ret.put("ok", true);
            ret.put("engine", "native");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("查询使用情况失败：" + e.getMessage());
        }
    }

    /**
     * v6.2 应用打开事件增量流（机主令「AI 感知我正在用什么 App」——A+B 结合最优方案）：
     *
     *  - 通道A（主，秒级带历史）：UsageStatsManager.queryEvents(since, now) 过滤
     *    ACTIVITY_RESUMED —— PACKAGE_USAGE_STATS 权限，跨重启可回看；
     *  - 通道B（辅，毫秒级实时）：AiAccessibilityService TYPE_WINDOW_STATE_CHANGED
     *    双闸校验后的稳定前台切换环形缓冲 —— 无障碍权限，只补最近实时段；
     *  - 合并去重：同 pkg 在 5 秒窗口内视为同一次打开（a11y 通道优先保留）；
     *  - label：PackageManager 解析应用显示名（解析失败回落包名）。
     *
     * 契约（JS 侧 app-awareness.ts 轮询）：参数 { since: epochMs 水位线 }；
     * 返回 { ok: true, events: [{ pkg, label, ts, via: 'usage'|'a11y' }] }。
     *
     * 权限语义（与 getUsageSnapshot 同口径）：使用情况权限未授予 → ok=false
     * 如实拒绝（JS 侧静默等待机主授权，不计失败）；无障碍通道独立可用时仍吐
     * a11y 事件（ok=true 标 a11yOnly）。隐私：两级开关（总开关+应用黑名单）在
     * JS 侧把关——命中黑名单的事件在设备本地直接丢弃；本方法只报「打开了什么」，
     * 绝不采集 App 内内容（感知深度红线）。
     */
    @PluginMethod
    public void getAppEvents(PluginCall call) {
        long since = 0L;
        try {
            Long s = call.getLong("since");
            if (s != null) since = s;
        } catch (Throwable ignored) {
        }
        long now = System.currentTimeMillis();
        // 上限保护：水位线过早（如首次调用 since=0）→ 只回看最近 10 分钟，防全量扫描
        if (since < now - 600_000L) since = now - 600_000L;

        final PackageManager pm = getContext().getPackageManager();
        // 合并缓冲：pkg → { ts, via }（同 pkg 5s 窗口去重，a11y 优先）
        final Map<String, long[]> merged = new LinkedHashMap<>();
        final Map<String, String> viaMap = new HashMap<>();

        // ---- 通道A：UsageStats（权限未授予时跳过，不 reject——a11y 通道仍可吐实时段） ----
        boolean usageGranted = checkUsagePermission();
        if (usageGranted) {
            try {
                for (Ev ev : queryEventsList(since, now)) {
                    if (ev.type != Ev.T_RESUMED || ev.pkg == null || ev.pkg.isEmpty()) continue;
                    if (ev.ts <= since || ev.ts > now + 60_000L) continue;
                    // v15 桌面事件先入会话闸（回主屏幕 = 结束打开会话；不进事件流）
                    if (SysNoise.isLauncher(getContext(), ev.pkg)) {
                        OpenSessionGate.onLauncher(ev.ts);
                        continue;
                    }
                    // v14 噪声闸（机主令「全局搜索/系统导航不算打开的 App」根修）：
                    // 桌面/系统搜索层/系统导航层/无抽屉入口的系统组件不走 UsageStats 通道报事件
                    if (SysNoise.isNoise(getContext(), ev.pkg)) continue;
                    // v15 会话闸（机主令「App里上传图片/子窗口返回不该算打开，返回后台
                    // 再点进去才重新显示」）：a11y 通道在源端已过同一道闸（共享 ts 水位线，
                    // 同一次打开双通道天然去重）；这里是 UsageStats 兜底通道（a11y 服务
                    // 未开时的唯一通道）的同一套口径——子窗口流不报、同会话重进不重报。
                    if (!OpenSessionGate.onRealForeground(ev.pkg, ev.ts)) continue;
                    long[] cur = merged.get(ev.pkg);
                    if (cur == null) {
                        merged.put(ev.pkg, new long[]{ev.ts});
                        viaMap.put(ev.pkg, "usage");
                    }
                }
            } catch (Throwable ignored) {
                // A 通道异常不拖垮 B 通道
            }
        }

        // ---- 通道B：无障碍稳定前台切换（毫秒级，只补最近实时段） ----
        List<String[]> a11yEvents = AiAccessibilityService.drainOpenEventsSince(since);
        for (String[] e : a11yEvents) {
            try {
                String pkg = e[0];
                long ts = Long.parseLong(e[1]);
                if (pkg == null || pkg.isEmpty() || ts <= since) continue;
                // v14 噪声闸：与 A 通道同口径（a11y 服务侧已滤，这里双保险）
                if (SysNoise.isNoise(getContext(), pkg)) continue;
                long[] cur = merged.get(pkg);
                if (cur == null) {
                    merged.put(pkg, new long[]{ts});
                    viaMap.put(pkg, "a11y");
                } else if (Math.abs(ts - cur[0]) <= 5_000L) {
                    // 同一次打开的双通道重复报告：a11y 时间戳更准（毫秒级）+ 通道优先
                    cur[0] = ts;
                    viaMap.put(pkg, "a11y");
                } else if (ts > cur[0]) {
                    // 同 pkg 不同时刻的独立打开（间隔>5s）：只保留最早一条水位，
                    // 后续条目在本轮丢弃（下一轮 since 前移后自然吐出）——事件流以
                    // 「每轮每 pkg 至多一条」的节流口径输出，JS 环形缓冲照样能聚出频次
                }
            } catch (Throwable ignored) {
            }
        }

        // ---- 输出（按 ts 升序） ----
        JSArray events = new JSArray();
        List<Map.Entry<String, long[]>> sorted = new ArrayList<>(merged.entrySet());
        sorted.sort((a, b) -> Long.compare(a.getValue()[0], b.getValue()[0]));
        for (Map.Entry<String, long[]> en : sorted) {
            String pkg = en.getKey();
            long ts = en.getValue()[0];
            JSObject o = new JSObject();
            o.put("pkg", pkg);
            o.put("label", appLabel(pm, pkg));
            o.put("ts", ts);
            o.put("via", viaMap.getOrDefault(pkg, "usage"));
            events.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("usageGranted", usageGranted);
        ret.put("a11yActive", AiAccessibilityService.instance != null);
        ret.put("events", events);
        call.resolve(ret);
    }

    /** PackageManager 解析应用显示名（失败回落空串，JS 侧用包名兜底） */
    private String appLabel(PackageManager pm, String pkg) {
        try {
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            CharSequence label = pm.getApplicationLabel(ai);
            return label == null ? "" : label.toString();
        } catch (Throwable t) {
            return "";
        }
    }

    /** 今日 0 点（本地时区） */
    private long startOfDay(long now) {
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(now);
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    /** UsageStatsManager 事件流 → Ev 列表（前台/失焦 + 息屏/锁屏/开关机门控事件） */
    private List<Ev> queryEventsList(long from, long to) {
        List<Ev> out = new ArrayList<>();
        android.app.usage.UsageStatsManager usm =
                (android.app.usage.UsageStatsManager) getContext().getSystemService(Context.USAGE_STATS_SERVICE);
        android.app.usage.UsageEvents events = usm.queryEvents(from, to);
        android.app.usage.UsageEvents.Event ev = new android.app.usage.UsageEvents.Event();
        while (events.hasNextEvent()) {
            events.getNextEvent(ev);
            int type = ev.getEventType();
            int t;
            if (type == android.app.usage.UsageEvents.Event.ACTIVITY_RESUMED) {          // 1
                t = Ev.T_RESUMED;
            } else if (type == android.app.usage.UsageEvents.Event.ACTIVITY_PAUSED       // 2
                    || type == android.app.usage.UsageEvents.Event.ACTIVITY_STOPPED) {    // 23
                t = Ev.T_CLOSED;
            } else if (type == android.app.usage.UsageEvents.Event.SCREEN_NON_INTERACTIVE // 16
                    || type == android.app.usage.UsageEvents.Event.KEYGUARD_SHOWN         // 17
                    || type == android.app.usage.UsageEvents.Event.DEVICE_SHUTDOWN) {     // 26
                t = (type == android.app.usage.UsageEvents.Event.KEYGUARD_SHOWN)
                        ? Ev.T_KEYGUARD_SHOWN
                        : (type == android.app.usage.UsageEvents.Event.DEVICE_SHUTDOWN)
                        ? Ev.T_SHUTDOWN : Ev.T_SCREEN_OFF;
            } else if (type == android.app.usage.UsageEvents.Event.SCREEN_INTERACTIVE     // 15
                    || type == android.app.usage.UsageEvents.Event.KEYGUARD_HIDDEN        // 18
                    || type == android.app.usage.UsageEvents.Event.DEVICE_STARTUP) {      // 27
                t = (type == android.app.usage.UsageEvents.Event.KEYGUARD_HIDDEN)
                        ? Ev.T_KEYGUARD_HIDDEN
                        : (type == android.app.usage.UsageEvents.Event.DEVICE_STARTUP)
                        ? Ev.T_BOOT : Ev.T_SCREEN_ON;
            } else {
                continue; // SHUTDOWN 之外其余系统事件（CONFIGURATION_CHANGE 等）无关
            }
            out.add(new Ev(ev.getTimeStamp(), t, ev.getPackageName()));
        }
        return out;
    }

    /**
     * 会话聚合：todayApps/current/recentApps/history（v1.2.1 口径）：
     * 回看裁剪 / Launcher 排除 / 同 App 内页面切换不重复计数 /
     * 息屏、锁屏、关机即停 + 解锁后自动续计原 App。
     */
    private JSObject buildSnapshot(List<Ev> evs, long startOfDay, long now) {
        final PackageManager pm = getContext().getPackageManager();
        final String launcherPkg = defaultLauncherPkg();

        final Map<String, Long> durationByApp = new HashMap<>();
        final Map<String, Integer> opensByApp = new HashMap<>();
        final Map<String, Long> lastOpenByApp = new HashMap<>();
        final List<Long> historyTs = new ArrayList<>();
        final List<String> historyPkgs = new ArrayList<>();

        String openApp = null;
        long openStart = 0;
        String lastApp = null;
        long lastAppStart = 0;
        String lastClosedPkg = null;
        long lastClosedTs = 0;
        String autoResumePkg = null;
        boolean keyguardArmed = false;

        String longestApp = null;
        long longestMs = 0;
        int switchCount = 0;

        for (Ev ev : evs) {
            long ts = ev.ts;
            if (ts > now + 60_000L) continue;

            if (ev.type == Ev.T_RESUMED) {
                autoResumePkg = null;
                if (openApp != null && ts > openStart) {
                    long dur = settle(durationByApp, openApp, openStart, ts, startOfDay, now);
                    if (dur > longestMs) { longestMs = dur; longestApp = openApp; }
                    lastClosedPkg = openApp;
                    lastClosedTs = ts;
                }
                if (ev.pkg == null || ev.pkg.equals(launcherPkg)
                        // v14 噪声闸：系统搜索层/系统导航层等系统组件不进今日使用时长账
                        //（回桌面本来就不计，全局搜索这类桌面唤起层同口径）
                        || SysNoise.isNoise(getContext(), ev.pkg)) {
                    openApp = null;
                    continue;
                }
                boolean inToday = ts >= startOfDay;
                boolean intraAppSwitch = openApp == null
                        && ev.pkg.equals(lastClosedPkg)
                        && ts - lastClosedTs <= INTRA_APP_GAP_MS;
                openApp = ev.pkg;
                openStart = ts;
                if (inToday) {
                    if (!intraAppSwitch) {
                        opensByApp.merge(ev.pkg, 1, Integer::sum);
                        switchCount++;
                        lastOpenByApp.put(ev.pkg, ts);
                    }
                    lastApp = ev.pkg;
                    lastAppStart = ts;
                    historyTs.add(ts);
                    historyPkgs.add(ev.pkg);
                }
            } else if (ev.type == Ev.T_CLOSED) {
                if (openApp != null && openApp.equals(ev.pkg)) {
                    long dur = settle(durationByApp, openApp, openStart, ts, startOfDay, now);
                    if (dur > longestMs) { longestMs = dur; longestApp = openApp; }
                    lastClosedPkg = openApp;
                    lastClosedTs = ts;
                    openApp = null;
                }
            } else if (ev.type == Ev.T_SCREEN_OFF || ev.type == Ev.T_KEYGUARD_SHOWN || ev.type == Ev.T_SHUTDOWN) {
                if (ev.type == Ev.T_KEYGUARD_SHOWN) keyguardArmed = true;
                if (openApp != null && ts > openStart) {
                    long dur = settle(durationByApp, openApp, openStart, ts, startOfDay, now);
                    if (dur > longestMs) { longestMs = dur; longestApp = openApp; }
                    lastClosedPkg = openApp;
                    lastClosedTs = ts;
                    autoResumePkg = openApp;
                    openApp = null;
                }
                if (ev.type == Ev.T_SHUTDOWN) {
                    autoResumePkg = null;
                    keyguardArmed = false;
                }
            } else if (ev.type == Ev.T_KEYGUARD_HIDDEN) {
                keyguardArmed = false;
                if (openApp == null && autoResumePkg != null
                        && (launcherPkg == null || !autoResumePkg.equals(launcherPkg))) {
                    openApp = autoResumePkg;
                    openStart = ts;
                }
                autoResumePkg = null;
            } else if (ev.type == Ev.T_SCREEN_ON) {
                if (!keyguardArmed && openApp == null && autoResumePkg != null
                        && (launcherPkg == null || !autoResumePkg.equals(launcherPkg))) {
                    openApp = autoResumePkg;
                    openStart = ts;
                    autoResumePkg = null;
                }
            } else { // T_BOOT
                openApp = null;
                autoResumePkg = null;
                keyguardArmed = false;
            }
        }

        SimpleDateFormat hhmm = new SimpleDateFormat("HH:mm", Locale.getDefault());

        JSArray todayApps = new JSArray();
        List<Map.Entry<String, Long>> sorted = new ArrayList<>(durationByApp.entrySet());
        sorted.sort((a, b) -> Long.compare(b.getValue(), a.getValue()));
        long totalMs = 0;
        int appCount = 0;
        for (Map.Entry<String, Long> e : sorted) {
            totalMs += e.getValue();
            if (appCount++ >= 30) continue;
            JSObject o = new JSObject();
            o.put("app", e.getKey());
            o.put("name", appLabel(pm, e.getKey()));
            o.put("ms", e.getValue());
            o.put("opens", opensByApp.getOrDefault(e.getKey(), 0));
            Long lastOpen = lastOpenByApp.get(e.getKey());
            o.put("lastOpenTs", lastOpen == null ? 0 : lastOpen);
            todayApps.put(o);
        }

        JSArray recentApps = new JSArray();
        final long RECENT_WINDOW = 3 * 60 * 60 * 1000L;
        List<String> recentPkgs = new ArrayList<>();
        for (Map.Entry<String, Long> e : lastOpenByApp.entrySet()) {
            if (now - e.getValue() <= RECENT_WINDOW) recentPkgs.add(e.getKey());
        }
        recentPkgs.sort((a, b) -> Long.compare(lastOpenByApp.get(b), lastOpenByApp.get(a)));
        int recentCount = 0;
        for (String pkg : recentPkgs) {
            if (recentCount++ >= 10) break;
            JSObject o = new JSObject();
            o.put("app", pkg);
            o.put("name", appLabel(pm, pkg));
            Long ts = lastOpenByApp.get(pkg);
            o.put("hhmm", hhmm.format(new Date(ts == null ? now : ts)));
            o.put("opens", opensByApp.getOrDefault(pkg, 0));
            o.put("ms", durationByApp.getOrDefault(pkg, 0L));
            recentApps.put(o);
        }

        JSArray hist = new JSArray();
        int from = Math.max(0, historyPkgs.size() - 24);
        for (int i = from; i < historyPkgs.size(); i++) {
            JSObject o = new JSObject();
            o.put("hhmm", hhmm.format(new Date(historyTs.get(i))));
            o.put("app", historyPkgs.get(i));
            o.put("name", appLabel(pm, historyPkgs.get(i)));
            hist.put(o);
        }

        JSObject ret = new JSObject();
        if (openApp != null && openStart > 0) {
            JSObject cur = new JSObject();
            cur.put("app", openApp);
            cur.put("name", appLabel(pm, openApp));
            cur.put("ongoingMs", Math.max(0, now - openStart));
            cur.put("at", openStart);
            ret.put("current", cur);
        } else if (lastApp != null && lastAppStart > 0) {
            JSObject cur = new JSObject();
            cur.put("app", lastApp);
            cur.put("name", appLabel(pm, lastApp));
            cur.put("ongoingMs", 0);
            cur.put("at", lastAppStart);
            cur.put("closed", true);
            ret.put("current", cur);
        }
        ret.put("todayApps", todayApps);
        ret.put("todayTotalMs", totalMs);
        ret.put("switchCount", switchCount);
        ret.put("history", hist);
        ret.put("recentApps", recentApps);
        if (longestApp != null) {
            JSObject lg = new JSObject();
            lg.put("app", appLabel(pm, longestApp));
            lg.put("ms", longestMs);
            ret.put("longest", lg);
        }
        return ret;
    }

    /** 会话结算：[openStart, closeTs] ∩ [startOfDay, now]，返回计入的时长 */
    private long settle(Map<String, Long> durationByApp, String pkg, long openStart, long closeTs,
                        long startOfDay, long now) {
        long cs = Math.max(openStart, startOfDay);
        long ce = Math.min(closeTs, now);
        if (ce <= cs) return 0;
        long dur = ce - cs;
        durationByApp.merge(pkg, dur, Long::sum);
        return dur;
    }

    /** 默认桌面 Launcher 包名（解析失败返回 null = 不排除） */
    private String defaultLauncherPkg() {
        try {
            Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            ResolveInfo ri = getContext().getPackageManager()
                    .resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY);
            if (ri != null && ri.activityInfo != null) return ri.activityInfo.packageName;
        } catch (Throwable ignored) {
        }
        return null;
    }

    // ================= 无障碍服务（权限 + 能力组） =================

    /** 无障碍服务是否已开启（enabled_accessibility_services 含本服务组件）。
     *  v2.4.2 根修（机主实测「杀后台后权限中心显示未授权」）：旧版字符串 contains
     *  只认「pkg/.AiAccessibilityService」简写形态——多数 ROM 存的是全写
     *  「pkg/pkg.AiAccessibilityService」，进程被杀重拉后 isConnected 短暂为 false、
     *  字符串兑底又匹配不上 → 误报未授权。改为逐项 ComponentName.unflattenFromString
     *  归一化比对（简写/全写/大小写都吃得下），设置还在就永远如实报已授权。 */
    private boolean checkA11yEnabled() {
        if (AiAccessibilityService.isConnected()) return true;
        try {
            String flat = Settings.Secure.getString(
                    getContext().getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (flat == null || flat.isEmpty()) return false;
            ComponentName mine = new ComponentName(getContext(), AiAccessibilityService.class);
            for (String entry : flat.split(":")) {
                String e = entry.trim();
                if (e.isEmpty()) continue;
                try {
                    ComponentName cn = ComponentName.unflattenFromString(e);
                    if (mine.equals(cn)) return true;
                } catch (Throwable ignored) {
                    // 脏条目：跳过
                }
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    /** 无障碍服务权限状态（特殊权限：无运行时弹框，只能引导到系统设置页开启） */
    @PluginMethod
    public void accessibilityPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", checkA11yEnabled());
        ret.put("connected", AiAccessibilityService.isConnected());
        ret.put("canAsk", true); // 随时可跳系统设置页
        call.resolve(ret);
    }

    /** 跳系统「无障碍」设置页（用户手动找到「Cove」开启服务） */
    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开系统设置：" + e.getMessage());
        }
    }

    /**
     * 无障碍静默截屏（API 30+）：AiAccessibilityService.takeScreenshot → 宽 ≤720
     * 降采样 JPEG base64 dataURL（与旧 shizukuScreencap 输出同构）。
     * → {ok:true, frame} / {ok:false, reason:no-a11y|not-supported|empty|failed}
     */
    @PluginMethod
    public void a11yScreenshot(PluginCall call) {
        final AiAccessibilityService svc = AiAccessibilityService.instance;
        if (svc == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "no-a11y");
            call.resolve(ret);
            return;
        }
        final CountDownLatch latch = new CountDownLatch(1);
        final AtomicReference<String> frameRef = new AtomicReference<>(null);
        final AtomicReference<String> errRef = new AtomicReference<>("timeout");
        try {
            svc.shootScreenshot((dataUrl, error) -> {
                frameRef.set(dataUrl);
                errRef.set(error);
                latch.countDown();
            });
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "failed");
            call.resolve(ret);
            return;
        }
        new Thread(() -> {
            try {
                latch.await(12, TimeUnit.SECONDS);
            } catch (InterruptedException ignored) {
            }
            JSObject ret = new JSObject();
            String frame = frameRef.get();
            String err = errRef.get();
            if (frame != null && !frame.isEmpty()) {
                ret.put("ok", true);
                ret.put("frame", frame);
            } else {
                ret.put("ok", false);
                ret.put("reason", err == null ? "failed" : err);
            }
            call.resolve(ret);
        }, "a11y-screenshot").start();
    }

    /** 模拟点击（无障碍 dispatchGesture）→ {ok} / {ok:false, reason:no-a11y} */
    @PluginMethod
    public void a11yTap(PluginCall call) {
        Integer x = call.getInt("x", null);
        Integer y = call.getInt("y", null);
        AiAccessibilityService svc = AiAccessibilityService.instance;
        if (svc == null) {
            resolveA11yUnavailable(call);
            return;
        }
        if (x == null || y == null) {
            call.reject("缺少 x/y 参数");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("ok", svc.tap(x, y));
        call.resolve(ret);
    }

    /** 模拟滑动（无障碍 dispatchGesture）→ {ok} */
    @PluginMethod
    public void a11ySwipe(PluginCall call) {
        Integer x1 = call.getInt("x1", null);
        Integer y1 = call.getInt("y1", null);
        Integer x2 = call.getInt("x2", null);
        Integer y2 = call.getInt("y2", null);
        int dur = call.getInt("duration", 300);
        AiAccessibilityService svc = AiAccessibilityService.instance;
        if (svc == null) {
            resolveA11yUnavailable(call);
            return;
        }
        if (x1 == null || y1 == null || x2 == null || y2 == null) {
            call.reject("缺少坐标参数");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("ok", svc.swipe(x1, y1, x2, y2, dur));
        call.resolve(ret);
    }

    /** 模拟按键（无障碍 performGlobalAction：back/home/recents/notifications/lock）→ {ok} */
    @PluginMethod
    public void a11yKey(PluginCall call) {
        String key = call.getString("key", "");
        AiAccessibilityService svc = AiAccessibilityService.instance;
        if (svc == null) {
            resolveA11yUnavailable(call);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("ok", key != null && svc.globalAction(key));
        call.resolve(ret);
    }

    /**
     * 文本输入（无障碍 ACTION_SET_TEXT：向当前焦点输入框整体注入）。
     * → {ok:true} / {ok:false, reason:no-a11y|no-focus|not-editable|failed}
     */
    @PluginMethod
    public void a11yInput(PluginCall call) {
        String text = call.getString("text", "");
        AiAccessibilityService svc = AiAccessibilityService.instance;
        if (svc == null) {
            resolveA11yUnavailable(call);
            return;
        }
        if (text == null || text.isEmpty()) {
            call.reject("缺少 text 参数");
            return;
        }
        int code = svc.inputText(text);
        JSObject ret = new JSObject();
        ret.put("ok", code == 0);
        ret.put("reason", code == 0 ? "" : (code == 1 ? "no-focus" : code == 2 ? "not-editable" : "failed"));
        call.resolve(ret);
    }

    private void resolveA11yUnavailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("reason", "no-a11y");
        call.resolve(ret);
    }

    /** 屏幕像素尺寸（滑动坐标换算用；无障碍窗口表优先，DisplayMetrics 兜底） */
    @PluginMethod
    public void getScreenSize(PluginCall call) {
        JSObject ret = new JSObject();
        int[] wh = null;
        if (AiAccessibilityService.instance != null) {
            wh = AiAccessibilityService.instance.screenSize();
        }
        if (wh == null) {
            android.util.DisplayMetrics dm = getContext().getResources().getDisplayMetrics();
            if (dm.widthPixels > 0 && dm.heightPixels > 0) wh = new int[]{dm.widthPixels, dm.heightPixels};
        }
        if (wh != null) {
            ret.put("ok", true);
            ret.put("width", wh[0]);
            ret.put("height", wh[1]);
        } else {
            ret.put("ok", false);
            ret.put("reason", "unavailable");
        }
        call.resolve(ret);
    }

    /**
     * 当前前台应用（v2.0.0 替代 dumpsys window）：
     * 无障碍事件流优先（毫秒级实时）；未开无障碍 → UsageStats 近 20s 事件兜底。
     * → {ok:true, app, name, via:'a11y'|'usage'} / {ok:false, reason:no-permission}
     */
    @PluginMethod
    public void getForegroundApp(PluginCall call) {
        final PackageManager pm = getContext().getPackageManager();
        AiAccessibilityService.ForegroundInfo fg = AiAccessibilityService.currentForeground();
        if (fg != null) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("app", fg.pkg);
            ret.put("name", appLabel(pm, fg.pkg));
            ret.put("via", "a11y");
            ret.put("at", fg.at);
            call.resolve(ret);
            return;
        }
        // UsageStats 兜底（需「使用情况」权限）
        if (checkUsagePermission()) {
            new Thread(() -> {
                String pkg = lastResumedPkg(System.currentTimeMillis() - 20_000L, System.currentTimeMillis());
                JSObject ret = new JSObject();
                if (pkg != null && !pkg.isEmpty()) {
                    ret.put("ok", true);
                    ret.put("app", pkg);
                    ret.put("name", appLabel(pm, pkg));
                    ret.put("via", "usage");
                } else {
                    ret.put("ok", false);
                    ret.put("reason", "unknown");
                }
                call.resolve(ret);
            }, "fg-usage").start();
            return;
        }
        JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("reason", "no-permission");
        call.resolve(ret);
    }

    /** UsageStats 查询窗口内最近一条 ACTIVITY_RESUMED 的包名 */
    private String lastResumedPkg(long from, long to) {
        try {
            UsageStatsManager usm = (UsageStatsManager) getContext().getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) return null;
            UsageEvents events = usm.queryEvents(from, to);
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

    // ================= 主动拉起（替代 am start / monkey） =================

    /**
     * 把本 App 强行拉到前台（吃醋拉回/切回聊天）：FLAG_ACTIVITY_NEW_TASK。
     * MainActivity launchMode=singleTask：已运行只重排到前，不重开实例。
     *
     * v2.2.0 「在别的 App 切不回来」根修：Android 10+ 后台启动 Activity 限制——
     * App 在后台时普通 startActivity 会被系统静默拦截（不抛异常、只是没反应），这正是
     * 机主实测「我让 AI 切回聊天界面，但没切回来」的根因。修复策略：
     * ① App 在前台 → 直接 startActivity；
     * ② App 在后台 + 已授悬浮窗权限（SYSTEM_ALERT_WINDOW）→ 持有 overlay 视图的应用
     *    豁免后台启动限制，startActivity 直达；
     * ③ App 在后台 + 无悬浮窗权限 → 无法绕过（系统安全限制）：立刻发一条高优先级
     *    heads-up 通知（点击直达 App），返回 {ok:true, via:'notification'}——用户点
     *    一下通知即回，绝不足丢。返回 reason='no-overlay-permission' 供 JS 侧指引。
     */
    @PluginMethod
    public void bringToFront(PluginCall call) {
        final boolean appVisible = MainActivity.isAppInForeground();
        final boolean hasOverlayPerm = Settings.canDrawOverlays(getContext());
        // 前台 → 直拉；后台但有悬浮窗权限 → v2.2.5 F-8 根修：先垫一个即时小悬浮窗，
        // 让本 App 在 startActivity 那一刻持有「可见窗口」——Android 10+ 后台启动
        // Activity 的豁免条件是「调用瞬间存在可见窗口」，光有悬浮窗权限不算数
        // （这正是机主实测「显示[switchToChat]但手机没反应」的根因：startActivity
        // 被系统静默吞掉、旧代码还回 ok:true）；无悬浮窗权限 → heads-up 通知兑底。
        if (appVisible || hasOverlayPerm) {
            final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
            main.post(() -> {
                final android.view.View balWin = appVisible ? null : addBalExemptionOverlay();
                boolean launched = true;
                try {
                    Intent i = new Intent(getContext(), MainActivity.class);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                            | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                    getContext().startActivity(i);
                } catch (Throwable t) {
                    launched = false;
                }
                if (!launched) {
                    if (balWin != null) removeViewQuietly(balWin);
                    sendPullbackHeadsUp(); // 极个别 ROM 仍拦 → 高优先级通知兑底
                } else if (balWin != null) {
                    // 豁免窗口使命完成（startActivity 已放行），800ms 后撤下
                    main.postDelayed(() -> removeViewQuietly(balWin), 800L);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("via", appVisible ? "foreground" : (launched ? "overlay-window" : "notification"));
                call.resolve(ret);
            });
            return;
        }
        // 后台且无悬浮窗：系统不允许后台启动 Activity → heads-up 通知兑底
        boolean notified = sendPullbackHeadsUp();
        JSObject ret = new JSObject();
        ret.put("ok", notified);
        ret.put("via", "notification");
        if (!notified) {
            ret.put("reason", "background-blocked-no-overlay");
        }
        call.resolve(ret);
    }

    /**
     * v2.2.5 F-8：BAL 豁免小悬浮窗——1dp 全透明 TYPE_APPLICATION_OVERLAY 窗口，
     * addView 即刻生效（悬浮窗不需要后台启动豁免），随后 startActivity 因本 App
     * 持有可见窗口被系统放行。必须在主线程调用（WindowManager 视图线程亲和）。
     * 返回 null=添加失败（权限被回收等），调用方按实际结果走兑底。
     */
    private android.view.View addBalExemptionOverlay() {
        try {
            if (!Settings.canDrawOverlays(getContext())) return null;
            WindowManager wm = (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);
            if (wm == null) return null;
            android.view.View v = new android.view.View(getContext());
            v.setBackgroundColor(android.graphics.Color.TRANSPARENT);
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                    1, 1,
                    Build.VERSION.SDK_INT >= 26
                            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                            : WindowManager.LayoutParams.TYPE_PHONE,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                            | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                            | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                    android.graphics.PixelFormat.TRANSLUCENT);
            wm.addView(v, lp);
            return v;
        } catch (Throwable t) {
            return null;
        }
    }

    /** 静默移除一个 WindowManager 视图（豁免窗收尾；失败忽略） */
    private void removeViewQuietly(android.view.View v) {
        try {
            WindowManager wm = (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);
            if (wm != null) wm.removeView(v);
        } catch (Throwable ignored) {
        }
    }

    // ---------------- v2.4.36 通知小图标 = 机主所选 APP 图标（拉回/Agent 常驻渠道） ----------------

    /** 所选 APP 图标小位图缓存（url → 已缩放位图）：图标只有 5 枚×单一服务器地址，
 *  天然有界；超 8 条防御性清空（服务器地址变更等极端场景） */
    private static final Map<String, android.graphics.Bitmap> APP_SMALL_ICON_CACHE =
            new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * 机主所选 APP 图标 URL（与 BgNotifyPoller.chosenAppIconUrl 同口径）：
     * 图标号优先级 bg_notify/icon_choice（网页周期同步的最新选择）→
     * cove_prefs/icon_current（图标切换桥落盘）→ 默认 '3'；base 取 bg_notify/url
     * （轮询配置下发的服务器地址，图标 PNG 与页面同源同路径）。
     * 无配置/异常返回 null（调用方回落 ic_stat_cove 单色资源）。
     */
    private static String chosenAppSmallIconUrl(Context ctx) {
        try {
            if (ctx == null) return null;
            SharedPreferences sp = ctx.getSharedPreferences("bg_notify", Context.MODE_PRIVATE);
            String base = sp.getString("url", null);
            if (base == null || base.isEmpty()) return null;
            String cur = sp.getString("icon_choice", "");
            if (cur == null || !cur.matches("^[1-5]$")) {
                SharedPreferences cp = ctx.getSharedPreferences("cove_prefs", Context.MODE_PRIVATE);
                cur = cp.getString("icon_current", "3");
            }
            if (cur == null || cur.isEmpty()) cur = "3";
            return base + "/icons/app/icon-" + cur + "-192.png";
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * 当前通知小图标（机主所选 APP 图标，Icon.createWithBitmap 彩色位图）：
     * 下载+缩放缓存一次（NotifyAvatars 解码，同 URL 与后台轮询器共享 LRU）；
     * 失败/无配置返回 null → 调用方回落 ic_stat_cove。
     * 线程约定：主线程只读缓存（冷缓存时仅异步预热防 ANR，本次回落单色资源）；
     * 桥线程/后台线程冷缓存时同步下载一次（首次之后永远命中缓存）。
     */
    private static Icon currentAppSmallIcon(Context ctx) {
        try {
            if (ctx == null) return null;
            final String url = chosenAppSmallIconUrl(ctx);
            if (url == null) return null;
            android.graphics.Bitmap cached = APP_SMALL_ICON_CACHE.get(url);
            if (cached == null) {
                // v2.4.46 通知时刻绝不联网：冷缓存一律只异步预热（下次通知即用上位图），
                // 本轮回落 ic_stat_cove——不再有任何「通知线程同步下载 6s」的路径
                final String purl = url;
                try {
                    NOTIFY_POOL.execute(() -> {
                        try {
                            loadAppSmallIcon(purl);
                        } catch (Throwable ignored) {
                        }
                    });
                } catch (Throwable ignored) {
                }
                return null;
            }
            return Icon.createWithBitmap(cached);
        } catch (Throwable t) {
            return null;
        }
    }

    /** 下载+缩放所选 APP 图标进缓存（阻塞；命中即返回；失败返回 null） */
    private static android.graphics.Bitmap loadAppSmallIcon(String url) {
        try {
            android.graphics.Bitmap hit = APP_SMALL_ICON_CACHE.get(url);
            if (hit != null) return hit;
            android.graphics.Bitmap raw = NotifyAvatars.decode(url);
            if (raw == null) return null;
            android.graphics.Bitmap small = NotifyAvatars.asSmallIconBitmap(raw);
            if (small == null) return null;
            if (APP_SMALL_ICON_CACHE.size() > 8) APP_SMALL_ICON_CACHE.clear();
            APP_SMALL_ICON_CACHE.put(url, small);
            return small;
        } catch (Throwable t) {
            return null;
        }
    }

    /** 拉回兑底 heads-up 通知：高优先级渠道横幅，点一下就回 App（通知点击走 localNotify 同款跳转链） */
    private boolean sendPullbackHeadsUp() {
        try {
            Context ctx = getContext();
            NotificationManager nm =
                    (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return false;
            if (Build.VERSION.SDK_INT >= 33
                    && ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.POST_NOTIFICATIONS)
                            != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
            if (!nm.areNotificationsEnabled()) return false;
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(
                        PULLBACK_CHANNEL, "拉回提醒", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("AI 把你拉回聊天的高优先级提醒（点一下即可回去）");
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(ch);
            }
            Intent contentIntent = new Intent(ctx, MainActivity.class);
            contentIntent.setPackage(ctx.getPackageName());
            contentIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            contentIntent.putExtra(EXTRA_LOCAL_NOTIFY_URL, "/");
            PendingIntent pi = PendingIntent.getActivity(ctx, 9101, contentIntent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            // v2.4.48 小图标统一纯白剪影（机主令「清理 Cove 文字占位图」——所有通知
            // 小图标一律 ic_stat_cove，不再用所选 APP 图标彩色位图）
            Notification.Builder nb = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(ctx, PULLBACK_CHANNEL)
                    : new Notification.Builder(ctx.getApplicationContext());
            nb.setSmallIcon(R.drawable.ic_stat_cove);
            Notification n = nb
                    .setContentTitle("回来陪我说话")
                    .setContentText("点一下这里回到聊天")
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .setPriority(Notification.PRIORITY_HIGH)
                    .setCategory(Notification.CATEGORY_MESSAGE)
                    .build();
            nm.notify("pullback", 9101, n);
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    /** 【v3.1·机主令「https 主动探测 + setPackage 拉起已装 App」】原生 Intent 直唤外部链接/深链：
     *  三层链路（不赌 App Links 自动验证——assetlinks 服务器侧不可控）：
     *  ① 主动探测：pkgs 包名映射（Web 侧下发，服务端可配，主/备逐个尝试）已装且声明能
     *     处理该链接 → ACTION_VIEW + setPackage(pkg) 强制拉起对应 App（装了就进 App）；
     *     无映射时 queryIntentActivities 找【唯一非浏览器】handler（覆盖「装了A但链接是
     *     B 的 scheme」场景：谁声明能处理就拉谁；多个 handler 则不指定，交系统选择菜单）；
     *  ② 探测不到 → ACTION_VIEW 原样抛给系统（浏览器 / App 选择菜单自决）；
     *  ③ ActivityNotFoundException（无任何 handler/未装）→ 自动降级开 fallback 网页版；
     *  主备都失败 → 如实回 {ok:false, reason}（Web 侧 Toast+重试按钮闭环，无静默黑屏）。
     *  回执新增 via：app=强制拉起 / browser=系统自决 / fallback=降级网页版。
     *  绝不在本 App 内用 WebView/iframe 渲染卡片链接（反内嵌站点必黑屏——机主令）。 */
    @PluginMethod
    public void openUrl(PluginCall call) {
        final String urlRaw = call.getString("url", "");
        final String fbRaw = call.getString("fallback", "");
        final JSArray pkgsRaw = call.getArray("pkgs", null);
        final String url = urlRaw == null ? "" : urlRaw.trim();
        final String fallback = fbRaw == null ? "" : fbRaw.trim();
        final java.util.List<String> pkgs = new java.util.ArrayList<>();
        if (pkgsRaw != null) {
            for (int i = 0; i < pkgsRaw.length(); i++) {
                try {
                    String p = pkgsRaw.getString(i);
                    if (p != null && !p.trim().isEmpty() && !pkgs.contains(p.trim())) pkgs.add(p.trim());
                } catch (Exception ignore) { /* 跳过非法项 */ }
            }
        }
        if (url.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "empty-url");
            call.resolve(ret);
            return;
        }
        // 后台 + 无悬浮窗豁免 = Android 10+ 系统必然拦下（静默失败）——与旧 openApp 同款前置如实反馈
        final boolean appVisible = MainActivity.isAppInForeground();
        if (!appVisible && !Settings.canDrawOverlays(getContext())) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "no-overlay-permission");
            call.resolve(ret);
            return;
        }
        final Runnable doStart = () -> {
            try {
                Intent base = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                base.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                // ① v3.1 主动探测：已装 App 强制拉起（装了就进 App，不再落浏览器看白屏）
                final String targetPkg = resolveTargetPackage(base, pkgs);
                if (targetPkg != null) {
                    try {
                        Intent appIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                        appIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        appIntent.setPackage(targetPkg);
                        getContext().startActivity(appIntent);
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        ret.put("via", "app");
                        ret.put("launchedPkg", targetPkg);
                        call.resolve(ret);
                        return;
                    } catch (Exception e2) {
                        // setPackage 指定目标拉起失败（个别 App 拒外链）：落到 ② 系统自决
                    }
                }
                // ② 探测不到（未装/无 handler/多个 handler 交系统选择）：原样抛给系统
                getContext().startActivity(base);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("via", "browser");
                call.resolve(ret);
            } catch (Exception e) {
                // ③ 主链接没人接（ActivityNotFoundException / 非法 URI）：降级 fallback 网页版
                if (!fallback.isEmpty() && fallback.startsWith("http")) {
                    try {
                        Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(fallback));
                        browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        getContext().startActivity(browserIntent);
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        ret.put("fellBack", true);
                        ret.put("via", "fallback");
                        call.resolve(ret);
                        return;
                    } catch (Exception e2) {
                        JSObject ret = new JSObject();
                        ret.put("ok", false);
                        ret.put("reason", "no-handler");
                        call.resolve(ret);
                        return;
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no-handler");
                call.resolve(ret);
            }
        };
        if (!appVisible) {
            // BAL 豁免：后台拉起前先垫可见小悬浮窗再 startActivity（同 bringToFront 通道）
            final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
            main.post(() -> {
                android.view.View balWin = addBalExemptionOverlay();
                try {
                    doStart.run();
                } finally {
                    if (balWin != null) main.postDelayed(() -> removeViewQuietly(balWin), 800L);
                }
            });
            return;
        }
        doStart.run();
    }

    /**
     * v3.1 主动探测（机主令「queryIntentActivities 查询谁声明了能处理 + setPackage 强制指定」）：
     * ① pkgs 包名映射（服务端可配）：逐个 getPackageInfo 判已装 + queryIntentActivities(probe)
     *    判能处理 → 命中即返回（主包名优先、备选包名兜底，覆盖国内/国际双包名）；
     * ② 无映射/映射未装：queryIntentActivities(base) 收集【非浏览器】handler——
     *    恰好一个 → 该包（覆盖「装了A但链接是B的scheme」：谁声明能处理就拉谁）；
     *    多个 → null（不指定，系统弹选择菜单）；零个 → null（系统浏览器兜底）。
     * QUERY_ALL_PACKAGES 已授予，任意包可查询。
     */
    private String resolveTargetPackage(Intent base, java.util.List<String> pkgs) {
        try {
            final PackageManager pm = getContext().getPackageManager();
            final String self = getContext().getPackageName();
            // ① 包名映射（主 → 备逐个尝试）
            if (pkgs != null && !pkgs.isEmpty()) {
                for (String pkg : pkgs) {
                    if (pkg == null || pkg.isEmpty() || pkg.equals(self)) continue;
                    try {
                        pm.getPackageInfo(pkg, 0); // 未装 → NameNotFoundException 跳过
                    } catch (Exception notInstalled) {
                        continue;
                    }
                    Intent probe = new Intent(base);
                    probe.setPackage(pkg);
                    java.util.List<android.content.pm.ResolveInfo> canHandle = pm.queryIntentActivities(probe, 0);
                    if (canHandle != null && !canHandle.isEmpty()) return pkg;
                }
            }
            // ② 无映射可用：找唯一非浏览器 handler
            java.util.List<android.content.pm.ResolveInfo> handlers = pm.queryIntentActivities(base, 0);
            if (handlers == null || handlers.isEmpty()) return null;
            String firstApp = null;
            int appCount = 0;
            for (android.content.pm.ResolveInfo ri : handlers) {
                String p = ri.activityInfo != null ? ri.activityInfo.packageName : null;
                if (p == null || p.equals(self) || isBrowserPackage(p)) continue;
                appCount++;
                if (firstApp == null) firstApp = p;
            }
            return appCount == 1 ? firstApp : null; // 多个非浏览器 handler：交系统选择菜单
        } catch (Throwable t) {
            return null; // 探测异常：如实走系统自决
        }
    }

    /** 浏览器包判定（防止把 https 链接 setPackage 强塞给浏览器——那等于换皮落浏览器）：
     *  覆盖 Chrome/三星/华为/小米/vivo/OPPO/荣耀/火狐/Edge/夸克/UC/QQ/百度/Opera 等主流包名。 */
    private boolean isBrowserPackage(String pkg) {
        if (pkg == null) return false;
        final String p = pkg.toLowerCase();
        return p.equals("com.android.browser") || p.equals("com.android.chrome")
            || p.equals("com.chrome.beta") || p.equals("com.chrome.dev") || p.startsWith("com.google.android.apps.chrome")
            || p.startsWith("org.mozilla.") || p.equals("com.microsoft.emmx") || p.equals("com.opera.browser")
            || p.startsWith("com.sec.android.app.sbrowser") || p.startsWith("com.huawei.browser")
            || p.startsWith("com.mi.globalbrowser") || p.startsWith("com.vivo.browser")
            || p.startsWith("com.heytap.browser") || p.startsWith("com.hihonor.browser")
            || p.equals("com.quark.browser") || p.startsWith("com.ucmobile.") || p.equals("com.UCMobile")
            || p.equals("com.tencent.mtt") || p.equals("com.baidu.searchbox")
            || p.startsWith("com.brave.") || p.equals("com.duckduckgo.mobile.android")
            || p.equals("mark.via") || p.equals("info.guardianproject.orbot");
    }

    /** 已安装第三方应用清单（PackageManager；替代 pm list packages -3）→ {ok, apps:[{pkg,name}]} */
    @PluginMethod
    public void listInstalledApps(PluginCall call) {
        new Thread(() -> {
            try {
                PackageManager pm = getContext().getPackageManager();
                List<ApplicationInfo> apps = pm.getInstalledApplications(PackageManager.GET_META_DATA);
                JSArray arr = new JSArray();
                int n = 0;
                for (ApplicationInfo ai : apps) {
                    if ((ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0) continue; // 只列第三方
                    JSObject o = new JSObject();
                    o.put("pkg", ai.packageName);
                    o.put("name", pm.getApplicationLabel(ai).toString());
                    arr.put(o);
                    if (++n >= 500) break;
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("apps", arr);
                call.resolve(ret);
            } catch (Throwable t) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "failed");
                call.resolve(ret);
            }
        }, "list-apps").start();
    }

    // ================= 应用锁定遮罩（替代 pm suspend） =================

    /**
     * 锁定应用 lockApp({pkg, unlockAt?, charName?, message?, src?})：
     * LockOverlayService 以「UsageStats 3s 轮询 + 悬浮窗全屏遮罩」拦截（无需 Shizuku）。
     * unlockAt=0/缺省=锁到哄好为止。→ {ok:true} / {ok:false, reason}
     * v2.6 多锁（机主令「锁应用可以锁任意数量，可以同时锁」）：同 pkg=upsert 续时，
     * 不同 pkg=追加——连续锁抖音+王者荣耀互不顶掉。src 缺省 'ai'（freezeRealApp/lockApp
     * 工具锁；吃醋锁状态机经 jealousyGuardSyncLock 走 'jealousy'）。pkg 空=全局解锁（旧契约）。
     */
    @PluginMethod
    public void lockApp(PluginCall call) {
        syncLockInner(call, "ai");
    }

    /**
     * 解锁 unlockApp({unlockPkg?, scope?})（v2.6 多锁语义）：
     * - unlockPkg 非空 = 只解该包（「把抖音解开」只解抖音，王者荣耀等保持锁定）；
     * - unlockPkg 空 + scope='ai' = 拆全部 AI 工具锁（freezeRealApp/lockApp 建的）；
     * - 都不传 = 全局解锁（旧契约：撤下全部遮罩——旧 WebView 不带参数调用的旧行为）。
     * 键名 unlockPkg/scope 是新键：旧 APK 的 syncLockInner 读不到 → 走 pkg=null 全局解锁
     * 旧行为，绝不会误当锁指令（「pkg」键语义保持「非空=建锁」不变）。
     */
    @PluginMethod
    public void unlockApp(PluginCall call) {
        String unlockPkg = null;
        String scope = null;
        try {
            unlockPkg = call.getString("unlockPkg", null);
        } catch (Throwable ignored) {
        }
        try {
            scope = call.getString("scope", null);
        } catch (Throwable ignored) {
        }
        JSObject ret = new JSObject();
        try {
            String fail = LockOverlayService.unlock(getContext(), unlockPkg, scope);
            if (fail == null) {
                ret.put("ok", true);
            } else {
                ret.put("ok", false);
                ret.put("reason", fail);
            }
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", "解锁失败：" + (t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage()));
            call.resolve(ret);
        }
    }

    /**
     * 吃醋守护锁同步 jealousyGuardSyncLock({pkg, unlockAt?, charName?, message?, src?})：
     * 与 lockApp 同内核（方法名保留：web 侧 jealousy-lock.ts 状态机零改动兼容）。
     * v2.6 多锁：pkg 非空=upsert 这把吃醋锁（src 缺省 'jealousy'）；pkg 空 + src='jealousy'
     * = 只拆吃醋锁（AI 工具锁保持锁定）；pkg 空 + 无 src = 全局解锁（旧契约，旧 WebView 行为）。
     * 永不 reject，失败 {ok:false, reason}。
     */
    @PluginMethod
    public void jealousyGuardSyncLock(PluginCall call) {
        syncLockInner(call, "jealousy");
    }

    private void syncLockInner(PluginCall call, String defaultSrc) {
        String pkg = null;
        String charName = null;
        String message = null;
        String contactId = null;
        String appKind = null;
        String avatar = null; // v2.4.2 拦截窗头像 dataURL（网页侧联系人头像透传）
        String src = null;   // v2.6 多锁：锁来源（'jealousy'=吃醋锁 / 'ai'=freezeRealApp 工具锁）
        long unlockAt = 0L;
        try {
            pkg = call.getString("pkg", null);
        } catch (Throwable ignored) {
        }
        try {
            charName = call.getString("charName", null);
        } catch (Throwable ignored) {
        }
        try {
            message = call.getString("message", null);
        } catch (Throwable ignored) {
        }
        // v2.2.0：锁定者联系人 id + 所在 App（拦截窗【去哄哄 TA】按钮拉起本 App 后直达聊天）
        try {
            contactId = call.getString("contactId", null);
        } catch (Throwable ignored) {
        }
        try {
            appKind = call.getString("app", null);
        } catch (Throwable ignored) {
        }
        try {
            avatar = call.getString("avatar", null);
        } catch (Throwable ignored) {
        }
        try {
            src = call.getString("src", null);
        } catch (Throwable ignored) {
        }
        try {
            unlockAt = call.getLong("unlockAt", 0L);
        } catch (Throwable t) {
            unlockAt = 0L;
        }
        try {
            // v2.6 多锁：pkg 空 = 解锁。带 src → 按来源拆锁（吃醋锁闲时同步只拆自己的，
            // AI 工具锁不受牵连）；无 src → 全局解锁（旧契约）。
            String fail;
            if (pkg == null || pkg.trim().isEmpty()) {
                String effSrc = (src == null || src.trim().isEmpty()) ? null : src.trim();
                fail = LockOverlayService.unlock(getContext(), null, effSrc);
            } else {
                fail = LockOverlayService.syncLock(getContext(), pkg.trim(), unlockAt, charName, message,
                        contactId, appKind, avatar,
                        (src == null || src.trim().isEmpty()) ? defaultSrc : src.trim());
            }
            JSObject ret = new JSObject();
            if (fail == null) {
                ret.put("ok", true);
            } else {
                ret.put("ok", false);
                ret.put("reason", fail);
            }
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "同步锁定失败：" + (t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage()));
            call.resolve(ret);
        }
    }

    /**
     * 守护状态查询 jealousyGuardStatus() → {running, pkg, unlockAt, eventCount,
     * overlayShown, usageAccess, overlayPerm, locks}：overlayShown=遮罩当前是否盖着、
     * usageAccess/overlayPerm=两权限实时状态。查询失败不 reject，给全零安全形态。
     * v2.6 多锁：locks=[{pkg,unlockAt,src,openAttempts}...]（全部活跃锁——新 JS 判定
     * 锁定名单/续锁去重用）；pkg/unlockAt 保留单锁兼容口径（取主锁，旧 JS 零改动可用）。
     */
    @PluginMethod
    public void jealousyGuardStatus(PluginCall call) {
        try {
            LockOverlayService.Snapshot snap = LockOverlayService.snapshot(getContext());
            JSObject ret = new JSObject();
            ret.put("running", snap.running);
            ret.put("pkg", snap.pkg == null ? JSONObject.NULL : snap.pkg);
            ret.put("unlockAt", snap.unlockAt);
            ret.put("eventCount", snap.eventCount);
            ret.put("overlayShown", snap.overlayShown);
            ret.put("usageAccess", snap.usageAccess);
            ret.put("overlayPerm", snap.overlayPerm);
            JSArray lockArr = new JSArray();
            if (snap.lockList != null) {
                for (LockOverlayService.LockEntry e : snap.lockList) {
                    JSObject l = new JSObject();
                    l.put("pkg", e.pkg);
                    l.put("unlockAt", e.unlockAt);
                    l.put("src", e.src);
                    l.put("openAttempts", e.openAttempts);
                    lockArr.put(l);
                }
            }
            ret.put("locks", lockArr);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("running", false);
            ret.put("pkg", JSONObject.NULL);
            ret.put("unlockAt", 0L);
            ret.put("eventCount", 0);
            ret.put("overlayShown", false);
            ret.put("usageAccess", false);
            ret.put("overlayPerm", false);
            ret.put("locks", new JSArray());
            ret.put("reason", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * 取走守护事件 jealousyGuardDrainEvents() → {events:[{ts,type,pkg,text}...]}：
     * 事件类型：native-unlock（到期自动解锁）/ lock-shown（用户打开锁定 App，遮罩已弹）/
     * lock-attempt（遮罩期间仍想开）/ degrade（权限丢失）。
     * v6.6 新增：passive-open（系统/广告自动拉起被锁 App，不计次数）/ chat-lock-attempt
     * （聊天锁逃逸计数）/ chat-lock-released（聊天锁到期/手动解除）。旧事件/脏数据兼容为空数组。
     */
    @PluginMethod
    public void jealousyGuardDrainEvents(PluginCall call) {
        JSObject ret = new JSObject();
        JSArray events = new JSArray();
        try {
            List<JSONObject> list = LockOverlayService.drainEvents(getContext());
            if (list != null) {
                for (JSONObject o : list) {
                    JSObject ev = new JSObject();
                    ev.put("ts", o.optLong("ts", 0L));
                    ev.put("type", o.optString("type", ""));
                    ev.put("pkg", o.isNull("pkg") ? JSONObject.NULL : o.optString("pkg", ""));
                    ev.put("text", o.optString("text", ""));
                    events.put(ev);
                }
            }
        } catch (Throwable ignored) {
            // 兼容旧事件：解析失败 → 空数组（drain 内已清掉脏存储，幂等可重试）
        }
        ret.put("events", events);
        call.resolve(ret);
    }

    /**
     * v2.4.4 锁定期热更新留言 updateLockMessage({message, pkg?})：AI 按人设/记忆/尝试次数
     * 改写拦截窗上的锁定文案（不重置计数/倒计时；展示中的遮罩下一秒同步）。
     * v2.6 多锁：pkg 非空 = 只改那把锁的留言（多锁互不干扰）；不传 = 全部锁（旧单锁口径）。
     * → {ok:true} / {ok:false, reason}
     */
    @PluginMethod
    public void updateLockMessage(PluginCall call) {
        String msg = null;
        String pkg = null;
        try {
            msg = call.getString("message", null);
        } catch (Throwable ignored) {
        }
        try {
            pkg = call.getString("pkg", null);
        } catch (Throwable ignored) {
        }
        JSObject ret = new JSObject();
        try {
            String fail = LockOverlayService.updateLockMessage(getContext(), pkg, msg);
            ret.put("ok", fail == null);
            if (fail != null) ret.put("reason", fail);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "update-failed" : t.getMessage());
        }
        call.resolve(ret);
    }

    /**
     * v6.6 聊天锁原生守护 chatLockStart({unlockAt?, charName?, message?, contactId?, app?})：
     * 机主被锁在本 App 聊天：切走真机 App → 无障碍踢回+拉起本 App + 逃逸计数+事件
     * （chat-lock-attempt / 到期 chat-lock-released，同 jealousyGuardDrainEvents 通道）。
     * 电话/系统弹窗/输入法等白名单放行不拦截。unlockAt=0/缺省=锁到手动解除为止。
     * （charName/message/contactId/app 为预留参数，原生侧暂只做状态+逃逸判定）
     * → {ok:true} / {ok:false, reason}，永不 reject。
     */
    @PluginMethod
    public void chatLockStart(PluginCall call) {
        String charName = null;
        String message = null;
        String contactId = null;
        String app = null;
        long unlockAt = 0L;
        try {
            charName = call.getString("charName", null);
        } catch (Throwable ignored) {
        }
        try {
            message = call.getString("message", null);
        } catch (Throwable ignored) {
        }
        try {
            contactId = call.getString("contactId", null);
        } catch (Throwable ignored) {
        }
        try {
            app = call.getString("app", null);
        } catch (Throwable ignored) {
        }
        try {
            unlockAt = call.getLong("unlockAt", 0L);
        } catch (Throwable t) {
            unlockAt = 0L;
        }
        JSObject ret = new JSObject();
        try {
            String fail = LockOverlayService.chatLockStart(getContext(), unlockAt, charName, message,
                    contactId, app);
            if (fail == null) {
                ret.put("ok", true);
            } else {
                ret.put("ok", false);
                ret.put("reason", fail);
            }
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", "聊天锁开启失败：" + (t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage()));
            call.resolve(ret);
        }
    }

    /**
     * v6.6 聊天锁解除 chatLockStop() → {ok:true} / {ok:false, reason}，永不 reject。
     * 清聊天锁状态+持久化（锁表里有 App 锁则服务继续为锁站岗）；之前确实活跃才落
     * chat-lock-released 事件（幂等重复调用不双发）。
     */
    @PluginMethod
    public void chatLockStop(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            String fail = LockOverlayService.chatLockStop(getContext());
            if (fail == null) {
                ret.put("ok", true);
            } else {
                ret.put("ok", false);
                ret.put("reason", fail);
            }
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", "聊天锁解除失败：" + (t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage()));
            call.resolve(ret);
        }
    }

    /**
     * v2.4.4 桥能力探测 bridgeCapabilities()：旧 APK 里调不存在的方法时，Capacitor 只
     * 记日志不回包——网页侧会挂到超时（机主实测「导出一直正在导出」的根因）。
     * 新 APK 用这个方法一次性把「新增方法清单」报给网页：网页先探测再调用，
     * 旧 APK 探测 2.5s 超时即知方法不存在，秒级回退，不再长等。
     * → {ok:true, methods:["updateLockMessage",...]}
     *
     * v2.4.47 根修（第 8 轮⑤「原生工具真实性」）：旧登记表手工维护——v2.4.45 补到
     * 28 个后仍漏 76 个（getStepCount/getSleepData/getRecentSMS/getRecentNotifications/
     * lockApp/unlockApp/openApp/openSystemApp/bringToFront/listFiles/readFileContent/
     * saveTextToFile/downloadFile/getCurrentActivity/getForegroundApp/getUsageSnapshot/
     * listInstalledApps/getAppLabel/getNetworkInfo/getScreenSize 等 AI 工具链全在漏）。
     * 前端 nativeMethodState/nativeHasMethod 能力预检对漏登方法恒 'no'/'not-supported'
     * 秒级短路（方法明明就在 APK 里，AI 只能把「版本过旧/接口未挂载」转述给机主——
     * 第 8 轮「日历报原生接口未挂载」「AI 幻觉说解开了实际没解」的直接根因）。
     * 本版改为反射自动枚举本插件全部 @PluginMethod 方法（RUNTIME 保留注解）——
     * 新增方法零维护，登记表永不缺项；反射异常兜底空表（前端按 unknown 处理不误杀）。
     */
    @PluginMethod
    public void bridgeCapabilities(PluginCall call) {
        JSObject ret = new JSObject();
        JSArray methods = new JSArray();
        try {
            for (java.lang.reflect.Method m : NativePerceptionPlugin.class.getDeclaredMethods()) {
                if (m.isAnnotationPresent(PluginMethod.class)) {
                    methods.put(m.getName());
                }
            }
        } catch (Throwable ignored) {
            // 反射异常：维持空表语义（前端按能力未知处理，不会误杀任何调用）
        }
        ret.put("ok", true);
        ret.put("methods", methods);
        call.resolve(ret);
    }

    // ---------------- v2.4.45 电话抢占修复（机主令）：音频焦点 + 通话状态桥 ----------------

    /** 音频焦点持有者（abandonAudioFocus 用；请求/释放成对） */
    private android.media.AudioManager.OnAudioFocusChangeListener micFocusListener;

    /**
     * v2.4.45 麦克风占用上报 notifyMicState({active:boolean})：
     * - active=true：占用麦克风前先申请音频焦点（AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK，
     *   STREAM_MUSIC——同时让其它媒体 App 暂停/压低，好公民行为）；**通话中（MainActivity
     *   电话状态监听 RINGING/OFFHOOK）直接拒绝**返回 {ok:false, reason:'phone-call'}——
     *   老老实实闭嘴，音频控制权交还系统电话（「打电话对方听不到我」的根修）；
     * - active=false：释放音频焦点。
     * 注意：本 App 从不 AudioManager.setMode(MODE_IN_COMMUNICATION / MODE_IN_CALL)——
     * 正常监听只活在默认 MODE_NORMAL，不会劫持通话音频路由。
     */
    @PluginMethod
    public void notifyMicState(PluginCall call) {
        boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));
        try {
            android.media.AudioManager am = (android.media.AudioManager)
                    getContext().getSystemService(Context.AUDIO_SERVICE);
            JSObject ret = new JSObject();
            if (!active) {
                try {
                    if (micFocusListener != null && am != null) am.abandonAudioFocus(micFocusListener);
                } catch (Throwable ignored) {
                }
                micFocusListener = null;
                ret.put("ok", true);
                call.resolve(ret);
                return;
            }
            // 通话进行中：拒绝占用（系统电话优先，麦克风还给电话）
            if (MainActivity.isPhoneCallActive()) {
                ret.put("ok", false);
                ret.put("reason", "phone-call");
                call.resolve(ret);
                return;
            }
            if (am != null) {
                if (micFocusListener == null) {
                    micFocusListener = focusChange -> { /* 焦点丢失不强制动作：真正的释放由电话状态回调驱动 */ };
                }
                am.requestAudioFocus(micFocusListener, android.media.AudioManager.STREAM_MUSIC,
                        android.media.AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            }
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "audio-focus-failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * v2.4.45 通话状态查询 getPhoneCallState() → {active:boolean}：网页端 visibilitychange
     * 回前台时刷新电话状态（后台期间的状态跃迁可能因 WebView 冻结而丢失回调，查询兑底）。
     */
    @PluginMethod
    public void getPhoneCallState(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", MainActivity.isPhoneCallActive());
        call.resolve(ret);
    }

    /**
     * 最近短信 getRecentSMS({limit?})：ContentResolver 读收件箱（需 READ_SMS 运行时权限）。
     * → {ok:true, items:[{ts, address, body}]}（新→旧）/ {ok:false, reason:no-permission}
     */
    @PluginMethod
    public void getRecentSMS(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.READ_SMS)
                != PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "no-permission");
            call.resolve(ret);
            return;
        }
        int limit = 20;
        try {
            Integer l = call.getInt("limit", 20);
            if (l != null) limit = Math.max(1, Math.min(50, l));
        } catch (Throwable ignored) {
        }
        final int lim = limit;
        new Thread(() -> {
            JSObject ret = new JSObject();
            JSArray items = new JSArray();
            try {
                Cursor c = getContext().getContentResolver().query(
                        Uri.parse("content://sms/inbox"),
                        new String[]{"address", "body", "date"}, null, null, "date DESC");
                if (c != null) {
                    while (c.moveToNext() && items.length() < lim) {
                        String addr = c.getString(0);
                        String body = c.getString(1);
                        long date = c.getLong(2);
                        JSObject o = new JSObject();
                        o.put("address", addr == null ? "" : addr);
                        o.put("body", body == null ? "" : (body.length() > 300 ? body.substring(0, 300) : body));
                        o.put("ts", date);
                        items.put(o);
                    }
                    c.close();
                }
                ret.put("ok", true);
                ret.put("items", items);
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("reason", "failed");
            }
            call.resolve(ret);
        }, "sms-read").start();
    }

    /** 短信权限状态（READ_SMS 运行时权限） */
    @PluginMethod
    public void smsPermission(PluginCall call) {
        boolean granted = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.READ_SMS)
                == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("canAsk", !granted); // 简化口径：未授予即视为可申请（持久拒绝时系统不弹框，回传如实）
        call.resolve(ret);
    }

    /** 申请短信权限（弹系统授权框；持久拒绝时 canAsk=false 引导去应用详情页） */
    @PluginMethod
    public void requestSmsPermission(PluginCall call) {
        PermissionState s = getPermissionStates().get("sms");
        if (s == PermissionState.GRANTED) {
            resolvePerm(call, true, false);
            return;
        }
        if (s == PermissionState.PROMPT) {
            requestPermissionForAlias("sms", call, "smsPermissionCallback");
            return;
        }
        resolvePerm(call, false, false);
    }

    @PermissionCallback
    private void smsPermissionCallback(PluginCall call) {
        boolean granted = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.READ_SMS)
                == PackageManager.PERMISSION_GRANTED;
        resolvePerm(call, granted, false);
    }

    /**
     * 最近通知 getRecentNotifications({limit?})：MediaListenerService 通知环形缓冲
     * （需「通知使用权」）。→ {ok:true, items:[{ts, pkg, app, title, text}]}
     * / {ok:false, reason:no-permission}
     */
    @PluginMethod
    public void getRecentNotifications(PluginCall call) {
        if (!checkMediaPermission()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "no-permission");
            call.resolve(ret);
            return;
        }
        if (MediaListenerService.instance == null) {
            // 有权限但服务还没连上（刚授权/进程重启）：请求重绑，本轮先回空
            try {
                NotificationListenerService.requestRebind(
                        new ComponentName(getContext(), MediaListenerService.class));
            } catch (Throwable ignored) {
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("connecting", true);
            ret.put("items", new JSArray());
            call.resolve(ret);
            return;
        }
        int limit = 20;
        try {
            Integer l = call.getInt("limit", 20);
            if (l != null) limit = Math.max(1, Math.min(50, l));
        } catch (Throwable ignored) {
        }
        PackageManager pm = getContext().getPackageManager();
        JSObject ret = new JSObject();
        JSArray items = new JSArray();
        List<MediaListenerService.NotificationRec> recs = MediaListenerService.recentNotifications(limit);
        for (MediaListenerService.NotificationRec r : recs) {
            JSObject o = new JSObject();
            o.put("ts", r.ts);
            o.put("pkg", r.pkg);
            o.put("app", appLabel(pm, r.pkg));
            o.put("title", r.title);
            o.put("text", r.text);
            items.put(o);
        }
        ret.put("ok", true);
        ret.put("items", items);
        call.resolve(ret);
    }

    // ================= 通讯录 / 日历 / 闹钟 / 媒体文件 权限（权限中心） =================

    /** 通讯录读写权限状态（READ+WRITE 都授予才算 granted） */
    @PluginMethod
    public void contactsPermission(PluginCall call) {
        boolean read = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.READ_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
        boolean write = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.WRITE_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", read && write);
        ret.put("canAsk", !read || !write);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestContactsPermission(PluginCall call) {
        boolean read = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.READ_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
        boolean write = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.WRITE_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
        if (read && write) {
            resolvePerm(call, true, false);
            return;
        }
        PermissionState s = getPermissionStates().get("contacts");
        if (s == PermissionState.DENIED) {
            resolvePerm(call, false, false);
            return;
        }
        requestPermissionForAlias("contacts", call, "contactsPermissionCallback");
    }

    @PermissionCallback
    private void contactsPermissionCallback(PluginCall call) {
        boolean read = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.READ_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
        boolean write = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.WRITE_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
        resolvePerm(call, read && write, false);
    }

    /** 日历读写权限状态 */
    @PluginMethod
    public void calendarPermission(PluginCall call) {
        boolean read = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.READ_CALENDAR)
                == PackageManager.PERMISSION_GRANTED;
        boolean write = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.WRITE_CALENDAR)
                == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", read && write);
        ret.put("canAsk", !read || !write);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestCalendarPermission(PluginCall call) {
        boolean read = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.READ_CALENDAR)
                == PackageManager.PERMISSION_GRANTED;
        boolean write = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.WRITE_CALENDAR)
                == PackageManager.PERMISSION_GRANTED;
        if (read && write) {
            resolvePerm(call, true, false);
            return;
        }
        PermissionState s = getPermissionStates().get("calendar");
        if (s == PermissionState.DENIED) {
            resolvePerm(call, false, false);
            return;
        }
        requestPermissionForAlias("calendar", call, "calendarPermissionCallback");
    }

    @PermissionCallback
    private void calendarPermissionCallback(PluginCall call) {
        boolean read = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.READ_CALENDAR)
                == PackageManager.PERMISSION_GRANTED;
        boolean write = ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.WRITE_CALENDAR)
                == PackageManager.PERMISSION_GRANTED;
        resolvePerm(call, read && write, false);
    }

    /**
     * 闹钟与计时器权限状态（API 31+ SCHEDULE_EXACT_ALARM：canScheduleExactAlarms；
     * 31 以下系统默认允许精确闹钟，恒 granted）。
     */
    @PluginMethod
    public void alarmPermission(PluginCall call) {
        boolean granted = true;
        if (Build.VERSION.SDK_INT >= 31) {
            try {
                android.app.AlarmManager am = (android.app.AlarmManager)
                        getContext().getSystemService(Context.ALARM_SERVICE);
                granted = am != null && am.canScheduleExactAlarms();
            } catch (Throwable t) {
                granted = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("canAsk", true);
        call.resolve(ret);
    }

    /** 申请闹钟权限（API 31+ 跳系统「闹钟和提醒」授权页；31 以下无概念直通） */
    @PluginMethod
    public void requestAlarmPermission(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                Intent i = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                        Uri.fromParts("package", getContext().getPackageName(), null));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", e.getMessage() == null ? "start-activity-failed" : e.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * 文件读写与媒体访问权限状态：
     * 33+ = READ_MEDIA_IMAGES/VIDEO/AUDIO 三项；≤32 = READ_EXTERNAL_STORAGE。
     */
    @PluginMethod
    public void mediaFilesPermission(PluginCall call) {
        Context ctx = getContext();
        boolean granted;
        if (Build.VERSION.SDK_INT >= 33) {
            granted = ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_MEDIA_IMAGES)
                    == PackageManager.PERMISSION_GRANTED
                    && ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_MEDIA_VIDEO)
                    == PackageManager.PERMISSION_GRANTED
                    && ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_MEDIA_AUDIO)
                    == PackageManager.PERMISSION_GRANTED;
        } else {
            granted = ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED;
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("canAsk", !granted);
        call.resolve(ret);
    }

    /** 申请媒体文件权限（33+ 弹细分媒体权限框；≤32 弹旧存储权限框） */
    @PluginMethod
    public void requestMediaFilesPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33) {
            PermissionState s = getPermissionStates().get("mediaFiles33");
            if (s == PermissionState.GRANTED) {
                resolvePerm(call, true, false);
                return;
            }
            if (s == PermissionState.DENIED) {
                resolvePerm(call, false, false);
                return;
            }
            requestPermissionForAlias("mediaFiles33", call, "mediaFilesPermissionCallback");
            return;
        }
        PermissionState s = getPermissionStates().get("mediaFilesLegacy");
        if (s == PermissionState.GRANTED) {
            resolvePerm(call, true, false);
            return;
        }
        if (s == PermissionState.DENIED) {
            resolvePerm(call, false, false);
            return;
        }
        requestPermissionForAlias("mediaFilesLegacy", call, "mediaFilesPermissionCallback");
    }

    @PermissionCallback
    private void mediaFilesPermissionCallback(PluginCall call) {
        Context ctx = getContext();
        boolean granted;
        if (Build.VERSION.SDK_INT >= 33) {
            granted = ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_MEDIA_IMAGES)
                    == PackageManager.PERMISSION_GRANTED
                    || ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_MEDIA_VIDEO)
                    == PackageManager.PERMISSION_GRANTED
                    || ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_MEDIA_AUDIO)
                    == PackageManager.PERMISSION_GRANTED;
        } else {
            granted = ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED;
        }
        resolvePerm(call, granted, false);
    }

    private void resolvePerm(PluginCall call, boolean granted, boolean canAsk) {
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("canAsk", canAsk);
        call.resolve(ret);
    }

    /** 跳本应用系统详情页（运行时权限被持久拒绝后的兜底入口：手动开启） */
    @PluginMethod
    public void openAppDetailSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", getContext().getPackageName(), null));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开系统设置：" + e.getMessage());
        }
    }

    // ================= 原生信息（电量 / 音量） =================

    /** 电量状态（BatteryManager 粘性广播，替代 dumpsys battery）→ {ok, level, charging} */
    @PluginMethod
    public void getBatteryStatus(PluginCall call) {
        try {
            IntentFilter ifilter = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
            Intent battery = getContext().registerReceiver(null, ifilter);
            JSObject ret = new JSObject();
            if (battery != null) {
                int level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
                int status = battery.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                int pct = scale > 0 ? Math.round(level * 100f / scale) : -1;
                boolean charging = status == BatteryManager.BATTERY_STATUS_CHARGING
                        || status == BatteryManager.BATTERY_STATUS_FULL;
                ret.put("ok", true);
                ret.put("level", pct);
                ret.put("charging", charging);
            } else {
                ret.put("ok", false);
                ret.put("reason", "unavailable");
            }
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "failed");
            call.resolve(ret);
        }
    }

    /** 媒体音量（AudioManager，替代 media volume --stream 3）→ {ok, volume, max} */
    @PluginMethod
    public void getVolume(PluginCall call) {
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            JSObject ret = new JSObject();
            if (am != null) {
                ret.put("ok", true);
                ret.put("volume", am.getStreamVolume(AudioManager.STREAM_MUSIC));
                ret.put("max", am.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            } else {
                ret.put("ok", false);
                ret.put("reason", "unavailable");
            }
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "failed");
            call.resolve(ret);
        }
    }

    /** v2.3.0：AudioManager 流名 → STREAM 常量（setVolume/getVolume 的 stream 参数） */
    private int streamOfName(String stream) {
        if (stream == null) return AudioManager.STREAM_MUSIC;
        switch (stream.trim().toLowerCase(Locale.ROOT)) {
            case "alarm": case "闹钟": return AudioManager.STREAM_ALARM;
            case "ring": case "铃声": case "来电": return AudioManager.STREAM_RING;
            case "call": case "通话": case "voice": case "电话": return AudioManager.STREAM_VOICE_CALL;
            case "system": case "系统": return AudioManager.STREAM_SYSTEM;
            case "notification": case "通知": return AudioManager.STREAM_NOTIFICATION;
            default: return AudioManager.STREAM_MUSIC;
        }
    }

    /** 设置音量 setVolume({volume, stream, percentMode})：
     *  percentMode=true 时 volume 按 0-100 百分比解释（内部按该流实际最大档换算）；
     *  否则按绝对档位（旧协议，媒体流百分比换算在 Web 侧完成后传入）。
     *  stream 可选：media（默认）/ alarm / ring / call → {ok, volume, max, stream}
     *  v2.4.48 写后回读验证（机主令「调音量必须是真 AudioManager 生效，不许假装成功」）：
     *  setStreamVolume 后立即 getStreamVolume 读回实际档位——读回值与目标不一致
     *  （ROM 静默钳制/勿扰拦截等）时 ok=false 如实上报 verified:false，绝不谎报成功。
     */
    @PluginMethod
    public void setVolume(PluginCall call) {
        Integer v = call.getInt("volume", null);
        final String streamName = call.getString("stream", "media");
        final boolean percentMode = Boolean.TRUE.equals(call.getBoolean("percentMode", Boolean.FALSE));
        if (v == null) {
            call.reject("缺少 volume 参数");
            return;
        }
        try {
            // 极其纯正的 AudioManager 通道（机主规格原文）：
            // AudioManager audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            // int maxVolume = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            // audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, maxVolume, 0);
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            JSObject ret = new JSObject();
            if (am != null) {
                int stream = streamOfName(streamName);
                int max = am.getStreamMaxVolume(stream);
                int vol;
                if (percentMode) {
                    int pct = Math.max(0, Math.min(100, v));
                    vol = Math.max(0, Math.min(max, (int) Math.round(pct / 100.0 * max)));
                } else {
                    vol = Math.max(0, Math.min(max, v));
                }
                // v2.4.52（机主令：真实异常原样上报）：系统异常类名+消息原样带回——
                // AI 只许复述原文，禁止自己编造任何理由
                try {
                    am.setStreamVolume(stream, vol, 0);
                } catch (SecurityException | IllegalStateException | IllegalArgumentException e) {
                    ret.put("ok", false);
                    ret.put("reason", "system-error");
                    ret.put("detail", "音量调节被安卓系统拒绝（" + e.getClass().getSimpleName()
                            + (e.getMessage() != null ? "：" + e.getMessage() : "")
                            + "）——以上是系统返回的原始错误");
                    call.resolve(ret);
                    return;
                }
                // 写后回读验证：部分 ROM 异步生效——立即回读会读到旧值误报失败。
                // 等 300ms 再回读，不一致再写一次 + 等 300ms（两次机会）后才如实报差异。
                int actual = am.getStreamVolume(stream);
                if (actual != vol) {
                    try { Thread.sleep(300); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
                    actual = am.getStreamVolume(stream);
                    if (actual != vol) {
                        try {
                            am.setStreamVolume(stream, vol, 0);
                        } catch (SecurityException | IllegalStateException | IllegalArgumentException e) {
                            ret.put("ok", false);
                            ret.put("reason", "system-error");
                            ret.put("detail", "音量调节被安卓系统拒绝（" + e.getClass().getSimpleName()
                                    + (e.getMessage() != null ? "：" + e.getMessage() : "")
                                    + "）——以上是系统返回的原始错误");
                            call.resolve(ret);
                            return;
                        }
                        try { Thread.sleep(300); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
                        actual = am.getStreamVolume(stream);
                    }
                }
                boolean verified = actual == vol;
                ret.put("ok", verified);
                ret.put("verified", verified);
                ret.put("volume", actual);
                ret.put("target", vol);
                ret.put("max", max);
                ret.put("stream", streamName == null ? "media" : streamName.trim().toLowerCase(Locale.ROOT));
                if (!verified) {
                    ret.put("reason", "rom-blocked");
                    // 只报系统回读的客观事实，绝不写猜测性原因（旧版「勿扰模式/音量保护」猜测已删）
                    ret.put("detail", "系统回读实际生效档位 " + actual + "/" + max + "（目标 " + vol
                            + "），系统未返回原因");
                }
            } else {
                ret.put("ok", false);
                ret.put("reason", "unavailable");
            }
            call.resolve(ret);
        } catch (Throwable t) {
            // v2.4.52：真实异常原样上报（类名 + 系统消息），绝不吞错只报 "failed"
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "error");
            ret.put("detail", t.getClass().getSimpleName()
                    + (t.getMessage() != null ? "：" + t.getMessage() : ""));
            call.resolve(ret);
        }
    }

    // ================= v2.7 真机感知扩展（Wi-Fi/蓝牙耳机 / 勿扰 / 下个闹钟 / 横竖屏 / 省电引导 / 耳机插拔） =================

    /** 耳机插拔事件环形缓冲上限（超限丢最旧） */
    private static final int HEADSET_EVENTS_CAP = 50;
    /** 耳机插拔事件缓冲：元素 [0]=1 插入/0 拔出，[1]=epochMs（同步块保护；getHeadsetEvents 取后即清） */
    private final List<long[]> headsetEvents = new ArrayList<>();
    /** 耳机插拔广播 receiver（load() 注册 / handleOnDestroy() 反注册） */
    private BroadcastReceiver headsetReceiver;

    /**
     * v2.7 Wi-Fi 名 + 蓝牙耳机连接名（吃醋查岗场景「TA 在哪个网、戴着谁的耳机」）：
     *  - wifi：WifiManager.getConnectionInfo().getSSID()（去引号）。Android 8+ 无定位权限
     *    时系统只回 &lt;unknown ssid&gt; → wifi="&lt;unknown&gt;" + note 说明需定位权限
     *    （ACCESS_FINE_LOCATION 已在 Manifest 声明）；
     *  - bt：BluetoothManager.getAdapter() 未开蓝牙 → null；Android 12+ 需 BLUETOOTH_CONNECT
     *    运行时权限（SecurityException 降级 bt=null + note）。取 HEADSET + A2DP 两个音频
     *    profile 的已连接设备名（SDK 无 BluetoothProfile.HEADPHONE 常量，A2DP 即立体声
     *    蓝牙耳机通道）；蓝牙开着但没连耳机 → bt=null。
     * → { wifi, bt, ok, note? }
     */
    @PluginMethod
    public void getWifiBtState(PluginCall call) {
        JSObject ret = new JSObject();
        String note = null;
        // ---- Wi-Fi SSID ----
        String wifi = "<unknown>";
        try {
            WifiManager wm = (WifiManager) getContext().getApplicationContext()
                    .getSystemService(Context.WIFI_SERVICE);
            String ssid = wm == null ? null : wm.getConnectionInfo().getSSID();
            if (ssid != null) ssid = ssid.replace("\"", "").trim();
            if (ssid != null && !ssid.isEmpty() && !"<unknown ssid>".equalsIgnoreCase(ssid)) {
                wifi = ssid;
            } else {
                note = "读 Wi-Fi 名需要定位权限（Android 8+ 系统限制，未授权时只回 <unknown ssid>）";
            }
        } catch (SecurityException se) {
            wifi = "<unknown>";
            note = "读 Wi-Fi 名需要定位权限（系统拒绝：" + se.getClass().getSimpleName() + "）";
        } catch (Throwable t) {
            wifi = "<unknown>";
            note = "Wi-Fi 状态读取失败（" + t.getClass().getSimpleName() + "）";
        }
        // ---- 蓝牙耳机（HEADSET + A2DP profile 已连接设备名） ----
        String bt = null;
        try {
            BluetoothManager bm = (BluetoothManager) getContext()
                    .getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter adapter = bm == null ? null : bm.getAdapter();
            if (adapter != null && adapter.isEnabled()) {
                List<BluetoothDevice> devs = new ArrayList<>();
                try {
                    devs.addAll(bm.getConnectedDevices(BluetoothProfile.HEADSET));
                    devs.addAll(bm.getConnectedDevices(BluetoothProfile.A2DP));
                } catch (SecurityException se) {
                    // Android 12+ BLUETOOTH_CONNECT 运行时权限未授予（Manifest 已声明）
                    devs.clear();
                    note = "读蓝牙耳机名需要「附近的设备」运行时权限（Android 12+ BLUETOOTH_CONNECT，未授予）";
                }
                if (!devs.isEmpty()) {
                    String name = null;
                    try {
                        name = devs.get(0).getName();
                    } catch (SecurityException ignored) {
                        // 同上：权限缺失时设备名也读不出（保持 bt=null 降级）
                    } catch (Throwable ignored) {
                    }
                    bt = (name == null || name.isEmpty()) ? "已连接蓝牙耳机" : name;
                }
            }
        } catch (Throwable t) {
            bt = null; // 无蓝牙模块/系统服务不可用等，静默降级
        }
        ret.put("wifi", wifi);
        ret.put("bt", bt == null ? JSONObject.NULL : bt);
        ret.put("ok", true);
        if (note != null) ret.put("note", note);
        call.resolve(ret);
    }

    /**
     * v2.7 勿扰模式状态：NotificationManager.getCurrentInterruptionFilter()
     * == INTERRUPTION_FILTER_ALL → dnd=false（关闭）；其余（PRIORITY/NONE/ALARMS/UNKNOWN）
     * → dnd=true，filter 给人话名。→ { dnd, filter }
     */
    @PluginMethod
    public void getDndState(PluginCall call) {
        JSObject ret = new JSObject();
        boolean dnd;
        String filter;
        try {
            NotificationManager nm = (NotificationManager) getContext()
                    .getSystemService(Context.NOTIFICATION_SERVICE);
            int f = nm == null ? NotificationManager.INTERRUPTION_FILTER_ALL
                    : nm.getCurrentInterruptionFilter();
            switch (f) {
                case NotificationManager.INTERRUPTION_FILTER_ALL:
                    dnd = false;
                    filter = "关闭（全部提醒正常响）";
                    break;
                case NotificationManager.INTERRUPTION_FILTER_PRIORITY:
                    dnd = true;
                    filter = "仅优先级";
                    break;
                case NotificationManager.INTERRUPTION_FILTER_NONE:
                    dnd = true;
                    filter = "全部勿扰";
                    break;
                case NotificationManager.INTERRUPTION_FILTER_ALARMS:
                    dnd = true;
                    filter = "仅闹钟";
                    break;
                case NotificationManager.INTERRUPTION_FILTER_UNKNOWN:
                default:
                    dnd = true;
                    filter = "未知（按勿扰处理）";
                    break;
            }
        } catch (Throwable t) {
            dnd = false;
            filter = "读取失败（" + t.getClass().getSimpleName() + "）";
        }
        ret.put("dnd", dnd);
        ret.put("filter", filter);
        call.resolve(ret);
    }

    /**
     * v2.7 下一个系统闹钟：AlarmManager.getNextAlarmClock().getTriggerTime()；
     * 没设闹钟 → triggerAt=null label=null。label 在 Java 侧格式化为
     * 「今天 07:30 / 明天 07:30 / 后天 07:30 / 3 天外 M月d日 HH:mm」人话。→ { triggerAt, label }
     */
    @PluginMethod
    public void getNextAlarm(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            AlarmManager am = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
            AlarmManager.AlarmClockInfo next = am == null ? null : am.getNextAlarmClock();
            if (next == null) {
                ret.put("triggerAt", JSONObject.NULL);
                ret.put("label", JSONObject.NULL);
            } else {
                long at = next.getTriggerTime();
                ret.put("triggerAt", at);
                ret.put("label", alarmHumanLabel(at));
            }
        } catch (Throwable t) {
            ret.put("triggerAt", JSONObject.NULL);
            ret.put("label", JSONObject.NULL);
        }
        call.resolve(ret);
    }

    /** 闹钟时刻人话化（SimpleDateFormat HH:mm + 今天/明天/后天判断；复用 startOfDay 对齐零点） */
    private String alarmHumanLabel(long triggerAt) {
        try {
            long nowDay = startOfDay(System.currentTimeMillis());
            long atDay = startOfDay(triggerAt);
            long diffDays = Math.round((atDay - nowDay) / 86_400_000.0);
            String hm = new SimpleDateFormat("HH:mm", Locale.CHINA).format(new Date(triggerAt));
            if (diffDays <= 0) return "今天 " + hm;
            if (diffDays == 1) return "明天 " + hm;
            if (diffDays == 2) return "后天 " + hm;
            return new SimpleDateFormat("M月d日 HH:mm", Locale.CHINA).format(new Date(triggerAt));
        } catch (Throwable t) {
            return "";
        }
    }

    /**
     * v2.7 屏幕方向：configuration.orientation==ORIENTATION_LANDSCAPE → landscape=true；
     * fullscreen 用 isInMultiWindowMode() 取反做**近似判定**（分屏/多窗口=非全屏，
     * 拿不到 Activity 时 null）——刻意不做 SYSTEM_UI_FLAG 深挖，聊天场景够用。
     * → { landscape, fullscreen }
     */
    @PluginMethod
    public void getOrientation(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            boolean landscape = getContext().getResources().getConfiguration().orientation
                    == Configuration.ORIENTATION_LANDSCAPE;
            ret.put("landscape", landscape);
            Boolean fullscreen = null;
            try {
                Activity act = getActivity();
                if (act != null) fullscreen = !act.isInMultiWindowMode();
            } catch (Throwable ignored) {
            }
            ret.put("fullscreen", fullscreen == null ? JSONObject.NULL : fullscreen);
        } catch (Throwable t) {
            ret.put("landscape", false);
            ret.put("fullscreen", JSONObject.NULL);
        }
        call.resolve(ret);
    }

    /**
     * v2.7 省电模式引导（诚实降级语义）：普通应用无权直接切换系统省电模式，
     * 只能 startActivity(Settings.ACTION_BATTERY_SAVER_SETTINGS) 带 TA 到省电设置页。
     * 成功 → ok=true + 诚实文案；ActivityNotFound → ok:false 如实上报。→ { ok, text }
     */
    @PluginMethod
    public void enableLowPowerGuide(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            Intent i = new Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            ret.put("ok", true);
            ret.put("text", "已打开省电模式设置页（需要 TA 自己点一下开关——普通应用无权直接切换）");
        } catch (ActivityNotFoundException anfe) {
            ret.put("ok", false);
            ret.put("text", "这台手机没有系统省电设置页（ActivityNotFoundException）");
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("text", "打开省电设置页失败（" + t.getClass().getSimpleName() + "）");
        }
        call.resolve(ret);
    }

    /**
     * v2.7 耳机插拔事件流（取后即清，与 getAppEvents 增量语义一致）：receiver 在
     * load() 里注册（ACTION_HEADSET_PLUG state 1=插入 0=拔出；
     * AudioManager.ACTION_AUDIO_BECOMING_NOISY=拔出信号），事件进插件内环形列表
     * （ArrayList 上限 50，同步块）。注：HEADSET_PLUG 是粘性广播——注册瞬间系统会
     * 回放当前插拔状态，首个事件即当前态（正好当初始态，特性而非 bug）。
     * 耳机事件**不合流**进 getAppEvents：那边聚合按 pkg 键控、事件 schema 固定
     * {pkg,label,ts,via}，且被 app-awareness 每 5 秒轮询（取后即清会吃掉耳机事件，
     * 饿死本方法的独立 JS 消费方）——耳机走本方法独立通道。→ { events: [ { plugged, at } ] }
     */
    @PluginMethod
    public void getHeadsetEvents(PluginCall call) {
        List<long[]> drained = new ArrayList<>();
        synchronized (headsetEvents) {
            drained.addAll(headsetEvents);
            headsetEvents.clear(); // 取后即清
        }
        JSArray events = new JSArray();
        for (long[] e : drained) {
            JSObject o = new JSObject();
            o.put("plugged", e[0] == 1L);
            o.put("at", e[1]);
            events.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("events", events);
        call.resolve(ret);
    }

    // ================= 应用名解析 =================

    /**
     * 应用中文名解析（PackageManager；未安装/失败 → ok:false，网页侧兜底包名）。
     */
    @PluginMethod
    public void getAppLabel(PluginCall call) {
        final String pkgRaw = call.getString("pkg", "");
        final String pkg = pkgRaw == null ? "" : pkgRaw.trim();
        if (pkg.isEmpty() || !pkg.matches("[\\w.]+")) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "bad-pkg");
            call.resolve(ret);
            return;
        }
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                String label = appLabel(getContext().getPackageManager(), pkg);
                if (label != null && !label.trim().isEmpty() && !label.equals(pkg)) {
                    ret.put("ok", true);
                    ret.put("label", label.trim());
                } else {
                    ret.put("ok", false);
                }
            } catch (Throwable t) {
                ret.put("ok", false);
            }
            call.resolve(ret);
        }, "app-label").start();
    }

    // ================= v2.3.0 原生系统级工具（机主「AI 系统管家」需求）· v2.4.1 setRealAlarm 加固 =================

    /** 国产 ROM 时钟包候选（标准 action 解析不到 handler 时逐个 setPackage 再试） */
    private static final String[] CLOCK_PKG_CANDIDATES = {
            "com.android.deskclock",            // AOSP / 小米 / 华为 / 荣耀（多数魔改仍沿用）
            "com.sec.android.app.clockpackage", // 三星
            "com.coloros.alarmclock",           // OPPO / 一加（ColorOS）
            "com.coloros.clock",                // OPPO 新版
            "com.android.BBKClock",             // vivo（BBK）
            "com.vivo.clock",                   // vivo 新版
    };

    /**
     * 参数强健化（parseInt）：弱模型常把 hour/minute 发成浮点（19.0）、字符串（"19"）、
     * 甚至拼接时间（"19:58"）。Capacitor 的 call.getInt 遇到字符串/浮点会抛异常或返 null
     * ——这里全部手撸解析：Integer/Long → intValue；Double/Float → Math.round；
     * 字符串 → 剥空白/「点」后 parseInt；"19:58" 拆两半。绝不让参数形态毁掉定闹钟。
     */
    private static Integer coerceInt(Object raw) {
        try {
            if (raw == null || raw == org.json.JSONObject.NULL) return null;
            if (raw instanceof Integer || raw instanceof Long || raw instanceof Short || raw instanceof Byte) {
                return ((Number) raw).intValue();
            }
            if (raw instanceof Double || raw instanceof Float) {
                return (int) Math.round(((Number) raw).doubleValue());
            }
            if (raw instanceof Boolean) return null;
            String s = raw.toString().trim();
            if (s.isEmpty()) return null;
            // 纯数字（可能带小数尾巴 "19.0"）
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("^(\\d+)(?:\\.0+)?$").matcher(s);
            if (m.matches()) return Integer.parseInt(m.group(1));
            return null;
        } catch (Throwable t) {
            return null;
        }
    }

    /** "19:58" / "19：58" / "19点58" → [19, 58]；解析不到返回 null */
    private static int[] parseHmString(String s) {
        try {
            java.util.regex.Matcher m = java.util.regex.Pattern
                    .compile("^(\\d{1,2})\\s*[:：点时]\\s*(\\d{1,2})$").matcher(s.trim());
            if (!m.matches()) return null;
            return new int[]{Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2))};
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * 系统闹钟（AlarmClock.ACTION_SET_ALARM 标准协议，直接拉起系统时钟的闹钟设置）。
     *
     * v2.4.1 加固（机主规格三连）：
     * ① Intent 规范：AlarmClock.ACTION_SET_ALARM + EXTRA_HOUR / EXTRA_MINUTES 两个
     *    Integer Extras（绝不用字符串拼接时间——系统不认）；EXTRA_MESSAGE 备注直传。
     * ② 参数 parseInt 强转（coerceInt/parseHmString），非法 resolve ok:false + reason
     *    'bad-params'（不再 call.reject —— JS 侧拿到的是友好话术，不再是红色系统错误）。
     * ③ 国产 ROM 兼容链：标准 action resolveActivity 为空（阉割/包可见性过滤）→
     *    已知厂商时钟包逐个 setPackage 再试 → 仍不行 ACTION_SHOW_ALARMS 打开闹钟
     *    列表（reason='show-alarms'，让 JS 引导机主手动允许闹钟权限）→ 全失败
     *    reason='no-handler'。全链 try/catch，任何异常都 resolve 结构化结果。
     */
    @PluginMethod
    public void setRealAlarm(PluginCall call) {
        Integer hour = null;
        Integer minute = null;
        try {
            org.json.JSONObject data = call.getData();
            Object hourRaw = data == null ? null : data.opt("hour");
            Object minuteRaw = data == null ? null : data.opt("minute");
            hour = coerceInt(hourRaw);
            minute = coerceInt(minuteRaw);
            // 字符串拼接时间兜底：hour 发成 "19:58" 且 minute 缺失 → 拆两半补齐
            if ((hour == null || minute == null) && hourRaw != null && !(hourRaw instanceof Number)) {
                int[] hm = parseHmString(String.valueOf(hourRaw));
                if (hm != null) {
                    if (hour == null) hour = hm[0];
                    if (minute == null) minute = hm[1];
                }
            }
        } catch (Throwable t) {
            hour = null;
            minute = null;
        }
        final String label = call.getString("label", "");
        final boolean skipUi = Boolean.TRUE.equals(call.getBoolean("skipUi", Boolean.TRUE));
        if (hour == null || minute == null || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
            call.resolve(alarmFail("bad-params"));
            return;
        }
        try {
            final Intent i = new Intent(android.provider.AlarmClock.ACTION_SET_ALARM)
                    .putExtra(android.provider.AlarmClock.EXTRA_HOUR, hour)      // Integer Extra（0-23）
                    .putExtra(android.provider.AlarmClock.EXTRA_MINUTES, minute) // Integer Extra（0-59）
                    .putExtra(android.provider.AlarmClock.EXTRA_MESSAGE, label == null ? "" : label)
                    .putExtra(android.provider.AlarmClock.EXTRA_SKIP_UI, skipUi)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

            // ② 国产 ROM 兜底链：标准解析 → 厂商包候选 → 闹钟列表
            Intent resolved = resolveAlarmIntent(i);
            if (resolved == null) {
                call.resolve(alarmFail("no-handler"));
                return;
            }
            boolean appVisible = MainActivity.isAppInForeground();
            // 列表兜底 ≠ 定成功：只打开了闹钟页，如实上报 show-alarms（JS 引导手动允许权限）
            boolean showAlarmsOnly = android.provider.AlarmClock.ACTION_SHOW_ALARMS.equals(resolved.getAction());
            final Intent fi = resolved;
            if (!appVisible) {
                android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
                main.post(() -> {
                    android.view.View bal = addBalExemptionOverlay();
                    try {
                        getContext().startActivity(fi);
                    } finally {
                        if (bal != null) main.postDelayed(() -> removeViewQuietly(bal), 800L);
                    }
                });
            } else {
                getContext().startActivity(fi);
            }
            if (showAlarmsOnly) {
                call.resolve(alarmFail("show-alarms"));
                return;
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("hour", hour);
            ret.put("minute", minute);
            call.resolve(ret);
        } catch (android.content.ActivityNotFoundException anf) {
            call.resolve(alarmFail("no-handler"));
        } catch (SecurityException se) {
            call.resolve(alarmFail("security"));
        } catch (Throwable t) {
            call.resolve(alarmFail("start-failed"));
        }
    }

    /** setRealAlarm 失败结构（resolve 不 reject：JS 侧换友好话术，绝不闪红色系统错误） */
    private static JSObject alarmFail(String reason) {
        JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("reason", reason);
        return ret;
    }

    /**
     * 定闹钟 Intent 解析链：标准 action 全局解析 → 已知厂商时钟包 setPackage 再试 →
     * ACTION_SHOW_ALARMS（只打开闹钟列表，标记 show-alarms 由 JS 引导手动允许权限）。
     * 返回可直接 startActivity 的 Intent（已吸收 setPackage）；全链不通返回 null。
     */
    private Intent resolveAlarmIntent(Intent proto) {
        try {
            PackageManager pm = getContext().getPackageManager();
            if (proto.resolveActivity(pm) != null) return proto;
            // 国产 ROM：action 被 ROM 改名/包可见性过滤解析不到 → 显式点名厂商时钟包
            for (String pkg : CLOCK_PKG_CANDIDATES) {
                try {
                    Intent cand = new Intent(proto)
                            .setPackage(pkg)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (cand.resolveActivity(pm) != null) return cand;
                } catch (Throwable ignored) {
                    // 候选包不存在/不可见：试下一个
                }
            }
            // 最后兜底：打不开「直接定」通道，至少把系统闹钟列表打开（JS 引导机主允许权限）
            Intent show = new Intent(android.provider.AlarmClock.ACTION_SHOW_ALARMS)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (show.resolveActivity(pm) != null) {
                return show;
            }
        } catch (Throwable ignored) {
            // 解析链绝不抛
        }
        return null;
    }

    /**
     * 系统倒计时/计时器（AlarmClock.ACTION_SET_TIMER 标准协议）。
     * 参数：seconds（>0）、label（可选）。返回 ok / reason。
     */
    @PluginMethod
    public void startCountdown(PluginCall call) {
        Integer seconds = call.getInt("seconds", null);
        final String label = call.getString("label", "");
        if (seconds == null || seconds <= 0 || seconds > 24 * 3600 * 100) {
            call.reject("seconds 参数不合法（正整数秒）");
            return;
        }
        try {
            Intent i = new Intent(android.provider.AlarmClock.ACTION_SET_TIMER)
                    .putExtra(android.provider.AlarmClock.EXTRA_LENGTH, seconds)
                    .putExtra(android.provider.AlarmClock.EXTRA_MESSAGE, label == null ? "" : label)
                    .putExtra(android.provider.AlarmClock.EXTRA_SKIP_UI, true)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (i.resolveActivity(getContext().getPackageManager()) == null) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no-handler");
                call.resolve(ret);
                return;
            }
            boolean appVisible = MainActivity.isAppInForeground();
            final Intent fi = i;
            if (!appVisible) {
                android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
                main.post(() -> {
                    android.view.View bal = addBalExemptionOverlay();
                    try {
                        getContext().startActivity(fi);
                    } finally {
                        if (bal != null) main.postDelayed(() -> removeViewQuietly(bal), 800L);
                    }
                });
            } else {
                getContext().startActivity(i);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("seconds", seconds);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "start-failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * 写入系统日历（CalendarContract 直写 ContentResolver，静默无 UI）：
     * 找第一个可见日历账号 → INSERT Events。需要 WRITE_CALENDAR 运行时权限。
     * 参数：title（必填）、beginTs/endTs（毫秒时间戳，缺 end 用 begin+1h）、location（可选）、
     * allDay（可选：跨天日程）。直写失败（无默认日历/权限拒绝）降级 ACTION_INSERT
     * 意图（拉起日历应用预填好让机主确认）。
     */
    @PluginMethod
    public void createCalendarEvent(PluginCall call) {
        final String title = call.getString("title", "");
        Long beginTs = call.getLong("beginTs", null);
        Long endTs = call.getLong("endTs", null);
        final String location = call.getString("location", "");
        final boolean allDay = Boolean.TRUE.equals(call.getBoolean("allDay", Boolean.FALSE));
        if (title == null || title.trim().isEmpty()) {
            call.reject("缺少 title 参数");
            return;
        }
        final long begin = beginTs != null && beginTs > 0 ? beginTs : System.currentTimeMillis();
        final long end = endTs != null && endTs > begin ? endTs : begin + 3600_000L;
        final PluginCall fcall = call;
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                Context ctx = getContext();
                // v2.4.3 根修（机主实测「加日程失败」）：WRITE_CALENDAR 运行时权限未授予时，
                // 旧版直接 query CalendarContract → SecurityException → 只回「no-permission」，
                // ACTION_INSERT 预填降级永远走不到。新口径：无权限直接跳过直写，
                // 走 ACTION_INSERT 意图（无需任何权限，拉起日历应用预填好让机主点保存）；
                // 有权限才 query + insert。JS 侧已前置 requestCalendarPermission 弹授权框。
                boolean canWrite = ContextCompat.checkSelfPermission(
                        ctx, android.Manifest.permission.WRITE_CALENDAR) == PackageManager.PERMISSION_GRANTED;
                long calId = -1;
                String calName = "";
                if (canWrite) {
                    try (Cursor c = ctx.getContentResolver().query(
                            android.provider.CalendarContract.Calendars.CONTENT_URI,
                            new String[]{android.provider.CalendarContract.Calendars._ID,
                                    android.provider.CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
                                    android.provider.CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL},
                            android.provider.CalendarContract.Calendars.VISIBLE + "=1", null,
                            android.provider.CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL + " DESC")) {
                        if (c != null) {
                            while (c.moveToNext()) {
                                int access = c.getInt(2);
                                if (access >= android.provider.CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR) {
                                    calId = c.getLong(0);
                                    calName = c.getString(1);
                                    break;
                                }
                            }
                            if (calId < 0 && c.getCount() > 0) {
                                c.moveToFirst();
                                calId = c.getLong(0);
                                calName = c.getString(1);
                            }
                        }
                    }
                }
                if (calId > 0) {
                    // ② 直写 Events（静默）
                    android.content.ContentValues cv = new android.content.ContentValues();
                    cv.put(android.provider.CalendarContract.Events.CALENDAR_ID, calId);
                    cv.put(android.provider.CalendarContract.Events.TITLE, title.trim());
                    cv.put(android.provider.CalendarContract.Events.DTSTART, begin);
                    if (allDay) {
                        cv.put(android.provider.CalendarContract.Events.ALL_DAY, 1);
                        cv.put(android.provider.CalendarContract.Events.DTSTART, beginOfDay(begin));
                        cv.put(android.provider.CalendarContract.Events.DTEND, beginOfDay(end));
                    } else {
                        cv.put(android.provider.CalendarContract.Events.ALL_DAY, 0);
                        cv.put(android.provider.CalendarContract.Events.DTSTART, begin);
                        cv.put(android.provider.CalendarContract.Events.DTEND, end);
                    }
                    if (location != null && !location.trim().isEmpty()) {
                        cv.put(android.provider.CalendarContract.Events.EVENT_LOCATION, location.trim());
                    }
                    cv.put(android.provider.CalendarContract.Events.EVENT_TIMEZONE,
                            java.util.TimeZone.getDefault().getID());
                    Uri uri = ctx.getContentResolver()
                            .insert(android.provider.CalendarContract.Events.CONTENT_URI, cv);
                    if (uri != null) {
                        ret.put("ok", true);
                        ret.put("via", "insert");
                        ret.put("calendar", calName);
                        ret.put("eventTitle", title.trim());
                        fcall.resolve(ret);
                        return;
                    }
                }
                // ③ 直写失败 → 降级 ACTION_INSERT（拉起日历应用预填好）
                Intent i = new Intent(Intent.ACTION_INSERT)
                        .setData(android.provider.CalendarContract.Events.CONTENT_URI)
                        .putExtra(android.provider.CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin)
                        .putExtra(android.provider.CalendarContract.EXTRA_EVENT_END_TIME, end)
                        .putExtra(android.provider.CalendarContract.Events.TITLE, title.trim())
                        .putExtra(android.provider.CalendarContract.Events.ALL_DAY, allDay ? 1 : 0)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (i.resolveActivity(ctx.getPackageManager()) == null) {
                    ret.put("ok", false);
                    ret.put("reason", "no-calendar-app");
                    fcall.resolve(ret);
                    return;
                }
                boolean appVisible = MainActivity.isAppInForeground();
                final Intent fi = i;
                if (!appVisible) {
                    android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
                    main.post(() -> {
                        android.view.View bal = addBalExemptionOverlay();
                        try {
                            ctx.startActivity(fi);
                        } finally {
                            if (bal != null) main.postDelayed(() -> removeViewQuietly(bal), 800L);
                        }
                    });
                } else {
                    ctx.startActivity(i);
                }
                ret.put("ok", true);
                ret.put("via", "intent");
                ret.put("eventTitle", title.trim());
                fcall.resolve(ret);
            } catch (SecurityException se) {
                ret.put("ok", false);
                ret.put("reason", "no-permission");
                fcall.resolve(ret);
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("reason", t.getMessage() == null ? "failed" : t.getMessage());
                fcall.resolve(ret);
            }
        }, "cal-event").start();
    }

    /** 当天零点（allDay 日程的 DTSTART/DTEND 对齐） */
    private long beginOfDay(long ts) {
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.setTimeInMillis(ts);
        c.set(java.util.Calendar.HOUR_OF_DAY, 0);
        c.set(java.util.Calendar.MINUTE, 0);
        c.set(java.util.Calendar.SECOND, 0);
        c.set(java.util.Calendar.MILLISECOND, 0);
        return c.getTimeInMillis();
    }

    /**
     * 拨打电话：CALL_PHONE 权限已授 → Intent.ACTION_CALL 直接拨；未授权 →
     * ACTION_DIAL 拉起拨号盘预填号码（机主按一下拨号键）。返回 via 标记。
     */
    @PluginMethod
    public void makePhoneCall(PluginCall call) {
        final String phone = call.getString("phoneNumber", "");
        if (phone == null || phone.trim().isEmpty()) {
            call.reject("缺少 phoneNumber 参数");
            return;
        }
        try {
            Context ctx = getContext();
            boolean appVisible = MainActivity.isAppInForeground();
            boolean hasCallPerm = ContextCompat.checkSelfPermission(ctx,
                    android.Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED;
            Intent i;
            String via;
            if (hasCallPerm) {
                i = new Intent(Intent.ACTION_CALL, Uri.parse("tel:" + phone.trim()));
                via = "direct-call";
            } else {
                i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + phone.trim()));
                via = "dialer";
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            final Intent fi = i;
            if (!appVisible) {
                android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
                main.post(() -> {
                    android.view.View bal = addBalExemptionOverlay();
                    try {
                        ctx.startActivity(fi);
                    } finally {
                        if (bal != null) main.postDelayed(() -> removeViewQuietly(bal), 800L);
                    }
                });
            } else {
                ctx.startActivity(i);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("via", via);
            ret.put("phoneNumber", phone.trim());
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "start-failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * 发短信：SEND_SMS 权限已授 → SmsManager 静默直接发送；未授权 →
     * ACTION_SENDTO sms: 拉起短信应用预填收件人与正文。返回 via 标记。
     */
    @PluginMethod
    public void sendSMS(PluginCall call) {
        final String phone = call.getString("phoneNumber", "");
        final String message = call.getString("message", "");
        if (phone == null || phone.trim().isEmpty() || message == null || message.trim().isEmpty()) {
            call.reject("缺少 phoneNumber / message 参数");
            return;
        }
        try {
            Context ctx = getContext();
            boolean hasSmsPerm = ContextCompat.checkSelfPermission(ctx,
                    android.Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED;
            if (hasSmsPerm) {
                android.telephony.SmsManager sm = android.os.Build.VERSION.SDK_INT >= 31
                        ? ctx.getSystemService(android.telephony.SmsManager.class)
                        : android.telephony.SmsManager.getDefault();
                if (sm == null) {
                    JSObject ret = new JSObject();
                    ret.put("ok", false);
                    ret.put("reason", "no-sms-service");
                    call.resolve(ret);
                    return;
                }
                // 长短信自动分段发送
                java.util.ArrayList<String> parts = sm.divideMessage(message.trim());
                if (parts.size() <= 1) {
                    sm.sendTextMessage(phone.trim(), null, message.trim(), null, null);
                } else {
                    sm.sendMultipartTextMessage(phone.trim(), null, parts, null, null);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("via", "silent");
                ret.put("phoneNumber", phone.trim());
                call.resolve(ret);
            } else {
                // 降级：拉起短信应用预填（机主点一下发送）
                Intent i = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + phone.trim()))
                        .putExtra("sms_body", message.trim())
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                boolean appVisible = MainActivity.isAppInForeground();
                final Intent fi = i;
                if (!appVisible) {
                    android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
                    main.post(() -> {
                        android.view.View bal = addBalExemptionOverlay();
                        try {
                            ctx.startActivity(fi);
                        } finally {
                            if (bal != null) main.postDelayed(() -> removeViewQuietly(bal), 800L);
                        }
                    });
                } else {
                    ctx.startActivity(i);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("via", "compose");
                ret.put("phoneNumber", phone.trim());
                call.resolve(ret);
            }
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "send-failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * 查真机通讯录（ContactsContract 按显示名模糊匹配；需 READ_CONTACTS）：
     * 返回 contacts:[{name, phone}]（最多 20 条，含多号码展开）。
     * v4.4（机主令「修复通讯录超时与失败」）：① 3 秒硬超时——查询提交单线程执行器，
     * Future.get(3s) 超时立刻返回 {ok:false, reason:'timeout'}，不再拖满桥超时（机主
     * 实测「查通讯录一直等一会」= 原生查询卡死 Promise 不 resolve 的根修）；
     * ② CoveContacts logcat 日志：权限→关键词→耗时→结果条数全链路可见。
     */
    private static final ExecutorService CONTACT_EXECUTOR = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "contact-query");
        t.setDaemon(true);
        return t;
    });

    @PluginMethod
    public void searchRealContact(PluginCall call) {
        final String name = call.getString("name", "");
        if (name == null || name.trim().isEmpty()) {
            call.reject("缺少 name 参数");
            return;
        }
        final PluginCall fcall = call;
        final long t0 = System.currentTimeMillis();
        final Context ctx = getContext();
        final boolean permGranted = ctx != null && ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
        Log.i("CoveContacts", "searchRealContact start: name=" + name + " permission=" + (permGranted ? "granted" : "DENIED"));
        if (!permGranted) {
            // 权限未开启：立即明确返回（机主令：直接明确返回「权限未开启」，让 AI 提醒
            // 机主去开权限，绝不拖着让机主「等一会」）
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "no-permission");
            ret.put("count", 0);
            Log.w("CoveContacts", "searchRealContact no-permission → 立即返回（去 设置›应用›权限›通讯录 开启）");
            call.resolve(ret);
            return;
        }
        // 查询体（含智能重试）提交执行器：3 秒硬超时
        Future<JSObject> future = CONTACT_EXECUTOR.submit(() -> {
            JSObject ret = new JSObject();
            try {
                String kw = name.trim();
                java.util.ArrayList<JSONObject> out = queryRealContacts(ctx, kw);
                // v2.4.51 智能重试（机主报障「查妍妍显示没有找到」的根修）：
                // 全名 LIKE 0 条时逐字重试（「妍妍」→「妍」，兜住「小妍妍」「妍妍儿」
                // 「A妍妍」等变体），仍 0 条再剥离常见昵称前后缀重试
                if (out.isEmpty() && kw.length() >= 2) {
                    for (int i = 0; i < kw.length() && out.isEmpty(); i++) {
                        String c = String.valueOf(kw.charAt(i));
                        if (c.matches("[\\u4e00-\\u9fa5a-zA-Z]")) out = queryRealContacts(ctx, c);
                    }
                }
                if (out.isEmpty()) {
                    String stripped = kw.replaceFirst("^[小阿老]+", "").replaceFirst("儿$", "").trim();
                    if (!stripped.isEmpty() && !stripped.equals(kw)) out = queryRealContacts(ctx, stripped);
                }
                ret.put("ok", true);
                JSArray arr = new JSArray();
                for (JSONObject o : out) arr.put(o);
                ret.put("contacts", arr);
                ret.put("count", out.size());
            } catch (Throwable t) {
                Log.e("CoveContacts", "query failed: " + t);
                ret.put("ok", false);
                ret.put("reason", t.getMessage() == null ? "failed" : t.getMessage());
                ret.put("count", 0);
            }
            return ret;
        });
        try {
            JSObject ret = future.get(3, TimeUnit.SECONDS);
            Log.i("CoveContacts", "searchRealContact done: ok=" + ret.optBoolean("ok")
                    + " count=" + ret.optInt("count", 0) + " elapsed=" + (System.currentTimeMillis() - t0) + "ms");
            fcall.resolve(ret);
        } catch (TimeoutException te) {
            // 3 秒硬超时：立刻如实返回（future.cancel 打断后台查询；双 resolve 由
            // Capacitor 自动忽略，绝不悬挂机主的等待）
            future.cancel(true);
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "timeout");
            ret.put("count", 0);
            Log.e("CoveContacts", "searchRealContact TIMEOUT (>3000ms) → 如实返回 timeout（通讯库可能被占用，建议稍后重试）");
            fcall.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "failed" : t.getMessage());
            ret.put("count", 0);
            Log.e("CoveContacts", "searchRealContact error: " + t);
            fcall.resolve(ret);
        }
    }

    /**
     * 通讯录查询内核（v2.4.51 从 searchRealContact 提取）：按显示名 LIKE 匹配
     * 联系人 id → 逐个展开号码（含多号码），最多 20 条 [{name, phone, type}]。
     * searchRealContact 的智能重试（全名→逐字→剥前后缀）复用本内核。
     */
    private static java.util.ArrayList<JSONObject> queryRealContacts(Context ctx, String kw) {
        java.util.ArrayList<JSONObject> out = new java.util.ArrayList<>();
        try {
            // ① 按 display name 匹配联系人 id
            java.util.LinkedHashSet<Long> ids = new java.util.LinkedHashSet<>();
            try (Cursor c = ctx.getContentResolver().query(
                    android.provider.ContactsContract.Contacts.CONTENT_URI,
                    new String[]{android.provider.ContactsContract.Contacts._ID,
                            android.provider.ContactsContract.Contacts.DISPLAY_NAME},
                    android.provider.ContactsContract.Contacts.DISPLAY_NAME + " LIKE ?",
                    new String[]{"%" + kw + "%"}, null)) {
                if (c != null) {
                    while (c.moveToNext() && ids.size() < 20) {
                        ids.add(c.getLong(0));
                    }
                }
            }
            // ② 逐个取号码（含多号码）
            for (long id : ids) {
                try (Cursor p = ctx.getContentResolver().query(
                        android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                        new String[]{android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER,
                                android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                                android.provider.ContactsContract.CommonDataKinds.Phone.TYPE},
                        android.provider.ContactsContract.CommonDataKinds.Phone.CONTACT_ID + "=?",
                        new String[]{String.valueOf(id)}, null)) {
                    if (p != null) {
                        while (p.moveToNext() && out.size() < 20) {
                            String num = p.getString(0);
                            if (num == null || num.trim().isEmpty()) continue;
                            String nm = p.getString(1);
                            int type = p.getInt(2);
                            String typeLabel;
                            switch (type) {
                                case android.provider.ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE:
                                    typeLabel = "手机"; break;
                                case android.provider.ContactsContract.CommonDataKinds.Phone.TYPE_HOME:
                                    typeLabel = "宅电"; break;
                                case android.provider.ContactsContract.CommonDataKinds.Phone.TYPE_WORK:
                                    typeLabel = "工作"; break;
                                default: typeLabel = "电话"; break;
                            }
                            JSONObject o = new JSONObject();
                            o.put("name", nm == null ? kw : nm);
                            o.put("phone", num.trim());
                            o.put("type", typeLabel);
                            out.add(o);
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
        }
        return out;
    }

    /** 手电筒开关（CameraManager.setTorchMode；无需相机运行时权限） */
    @PluginMethod
    public void toggleFlashlight(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", Boolean.TRUE));
        try {
            android.hardware.camera2.CameraManager cm =
                    (android.hardware.camera2.CameraManager) getContext()
                            .getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no-camera-service");
                call.resolve(ret);
                return;
            }
            String found = null;
            boolean hasFlash = false;
            for (String id : cm.getCameraIdList()) {
                Boolean torch = cm.getCameraCharacteristics(id)
                        .get(android.hardware.camera2.CameraCharacteristics.FLASH_INFO_AVAILABLE);
                if (Boolean.TRUE.equals(torch)) {
                    found = id;
                    hasFlash = true;
                    break;
                }
            }
            if (!hasFlash || found == null) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no-flash");
                call.resolve(ret);
                return;
            }
            final String camId = found;
            cm.setTorchMode(camId, on);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("on", on);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * 真实 GPS 定位（LocationManager：lastKnownLocation 优先 + 8s 单次刷新；
     * Geocoder 解析城市）。需位置运行时权限。返回 lat/lng/accuracy/city/address。
     */
    @PluginMethod
    public void getRealLocation(PluginCall call) {
        final PluginCall fcall = call;
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                Context ctx = getContext();
                boolean fine = ContextCompat.checkSelfPermission(ctx,
                        android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
                boolean coarse = ContextCompat.checkSelfPermission(ctx,
                        android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
                if (!fine && !coarse) {
                    ret.put("ok", false);
                    ret.put("reason", "no-permission");
                    fcall.resolve(ret);
                    return;
                }
                android.location.LocationManager lm =
                        (android.location.LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
                if (lm == null) {
                    ret.put("ok", false);
                    ret.put("reason", "no-location-service");
                    fcall.resolve(ret);
                    return;
                }
                // ① lastKnownLocation（快）
                android.location.Location best = null;
                List<String> providers = lm.getProviders(true);
                for (String p : providers) {
                    try {
                        android.location.Location l = lm.getLastKnownLocation(p);
                        if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
                    } catch (SecurityException ignored) {
                    }
                }
                // ② 太旧（>2 分钟）或没有 → 单次请求刷新（最多 8 秒，GPS+网络双通道）
                boolean fresh = best != null && System.currentTimeMillis() - best.getTime() < 120_000L;
                if (!fresh) {
                    final CountDownLatch latch = new CountDownLatch(1);
                    final AtomicReference<android.location.Location> got = new AtomicReference<>(null);
                    android.location.LocationListener listener = new android.location.LocationListener() {
                        @Override
                        public void onLocationChanged(android.location.Location location) {
                            android.location.Location cur = got.get();
                            if (cur == null || location.getAccuracy() < cur.getAccuracy()) {
                                got.set(location);
                            }
                            latch.countDown();
                        }
                    };
                    try {
                        if (fine && lm.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER)) {
                            lm.requestLocationUpdates(android.location.LocationManager.GPS_PROVIDER,
                                    0, 0, listener, android.os.Looper.getMainLooper());
                        }
                        if (lm.isProviderEnabled(android.location.LocationManager.NETWORK_PROVIDER)) {
                            lm.requestLocationUpdates(android.location.LocationManager.NETWORK_PROVIDER,
                                    0, 0, listener, android.os.Looper.getMainLooper());
                        }
                        latch.await(8, TimeUnit.SECONDS);
                    } catch (Throwable ignored) {
                    } finally {
                        try {
                            lm.removeUpdates(listener);
                        } catch (Throwable ignored) {
                        }
                    }
                    if (got.get() != null
                            && (best == null || got.get().getTime() > best.getTime())) {
                        best = got.get();
                    }
                }
                if (best == null) {
                    ret.put("ok", false);
                    ret.put("reason", "no-fix");
                    fcall.resolve(ret);
                    return;
                }
                ret.put("ok", true);
                ret.put("lat", best.getLatitude());
                ret.put("lng", best.getLongitude());
                ret.put("accuracy", Math.round(best.getAccuracy()));
                // ③ Geocoder 城市解析（失败不影响定位结果）
                try {
                    android.location.Geocoder gc = new android.location.Geocoder(ctx, Locale.getDefault());
                    List<android.location.Address> addrs = gc.getFromLocation(
                            best.getLatitude(), best.getLongitude(), 1);
                    if (addrs != null && !addrs.isEmpty()) {
                        android.location.Address a = addrs.get(0);
                        String city = a.getLocality();
                        if (city == null || city.isEmpty()) city = a.getSubAdminArea();
                        if (city == null || city.isEmpty()) city = a.getAdminArea();
                        if (city != null && !city.isEmpty()) ret.put("city", city);
                        StringBuilder sb = new StringBuilder();
                        for (int i = 0; i <= Math.max(a.getMaxAddressLineIndex(), 0); i++) {
                            String line = a.getAddressLine(i);
                            if (line != null && !line.isEmpty()) {
                                if (sb.length() > 0) sb.append(" ");
                                sb.append(line);
                            }
                        }
                        if (sb.length() > 0) ret.put("address", sb.toString());
                    }
                } catch (Throwable ignored) {
                }
                fcall.resolve(ret);
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("reason", t.getMessage() == null ? "failed" : t.getMessage());
                fcall.resolve(ret);
            }
        }, "real-location").start();
    }

    /**
     * 系统应用直达（机主抱怨 openApp 只会找包名）：「时钟」「闹钟」「日历」「计算器」
     * 这类系统应用直接走标准 Intent 协议（ACTION_SHOW_ALARMS / Calendar / CALCULATOR
     * category 等），绝不遍历应用清单。返回 ok / via（intent / launch）/ reason。
     */
    @PluginMethod
    public void openSystemApp(PluginCall call) {
        final String nameRaw = call.getString("name", "");
        final String name = nameRaw == null ? "" : nameRaw.trim().toLowerCase(Locale.ROOT);
        if (name.isEmpty()) {
            call.reject("缺少 name 参数");
            return;
        }
        try {
            Context ctx = getContext();
            Intent direct = systemAppIntent(ctx, name);
            if (direct == null) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "unknown-app");
                call.resolve(ret);
                return;
            }
            boolean appVisible = MainActivity.isAppInForeground();
            final Intent fi = direct;
            if (!appVisible) {
                android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
                main.post(() -> {
                    android.view.View bal = addBalExemptionOverlay();
                    try {
                        ctx.startActivity(fi);
                    } finally {
                        if (bal != null) main.postDelayed(() -> removeViewQuietly(bal), 800L);
                    }
                });
            } else {
                ctx.startActivity(direct);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("via", "intent");
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "start-failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    /** 系统应用标准 Intent 映射（中英别名 → 标准协议；无匹配返回 null） */
    private Intent systemAppIntent(Context ctx, String name) {
        // 闹钟列表 / 时钟（标准 AlarmClock 协议，绝不需要包名）
        if (name.contains("闹钟") || name.contains("alarm")) {
            return new Intent(android.provider.AlarmClock.ACTION_SHOW_ALARMS)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        if (name.contains("时钟") || name.contains("clock") || name.contains("时间")
                || name.contains("计时") || name.contains("timer") || name.contains("秒表")) {
            Intent i = new Intent(android.provider.AlarmClock.ACTION_SHOW_TIMERS)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (i.resolveActivity(ctx.getPackageManager()) != null) return i;
            // 无计时器协议 → 拉系统时钟主包（常见 OEM 时钟）
            for (String pkg : new String[]{"com.android.deskclock", "com.sec.android.app.clockpackage",
                    "com.google.android.deskclock", "com.android.calendar"}) {
                Intent li = ctx.getPackageManager().getLaunchIntentForPackage(pkg);
                if (li != null) {
                    li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    return li;
                }
            }
            return new Intent(android.provider.AlarmClock.ACTION_SHOW_ALARMS)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 日历
        if (name.contains("日历") || name.contains("calendar") || name.contains("日程")) {
            Intent li = ctx.getPackageManager().getLaunchIntentForPackage("com.android.calendar");
            if (li == null) li = ctx.getPackageManager().getLaunchIntentForPackage("com.google.android.calendar");
            if (li != null) {
                li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                return li;
            }
            return new Intent(Intent.ACTION_VIEW)
                    .setData(android.provider.CalendarContract.Events.CONTENT_URI)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 计算器（CATEGORY_APP_CALCULATOR 标准协议）
        if (name.contains("计算") || name.contains("calculator") || name.contains("calc")) {
            return Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_CALCULATOR)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 设置
        if (name.contains("设置") || name.contains("setting")) {
            return new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 相机
        if (name.contains("相机") || name.contains("拍照") || name.contains("camera")) {
            // 相机无 CATEGORY_APP_CAMERA 常量：MediaStore 标准拍照模式 Intent
            return new Intent(android.provider.MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 图库/相册
        if (name.contains("图库") || name.contains("相册") || name.contains("照片")
                || name.contains("gallery") || name.contains("photo")) {
            return Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_GALLERY)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 联系人/通讯录
        if (name.contains("联系人") || name.contains("通讯录") || name.contains("contact")) {
            return new Intent(Intent.ACTION_VIEW)
                    .setData(android.provider.ContactsContract.Contacts.CONTENT_URI)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 拨号/电话
        if (name.contains("拨号") || name.contains("电话") || name.contains("dial") || name.contains("phone")) {
            return new Intent(Intent.ACTION_DIAL).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 短信/信息
        if (name.contains("短信") || name.contains("信息") || name.contains("sms") || name.contains("message")) {
            return new Intent(Intent.ACTION_MAIN)
                    .addCategory(Intent.CATEGORY_APP_MESSAGING)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 浏览器
        if (name.contains("浏览器") || name.contains("browser")) {
            return Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_BROWSER)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 邮件
        if (name.contains("邮件") || name.contains("email") || name.contains("邮箱")) {
            return Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_EMAIL)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        // 音乐（标准 CATEGORY_APP_MUSIC）
        if (name.contains("音乐") || name.contains("music") || name.contains("播放器")) {
            return Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_MUSIC)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        return null;
    }

    // ================= v2.4.2 系统级工具矩阵扩展（健康运动 / 文件管理 / 网络下载 / 系统设置 / 网络信息） =================

    /** 身体活动权限（ACTIVITY_RECOGNITION；API 29+ 危险权限，28- 安装即授予） */
    @PluginMethod
    public void activityRecognitionPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29) {
            resolvePerm(call, true, false);
            return;
        }
        PermissionState s = getPermissionStates().get("activityRecognition");
        JSObject ret = new JSObject();
        ret.put("granted", s == PermissionState.GRANTED);
        ret.put("canAsk", s == PermissionState.PROMPT);
        call.resolve(ret);
    }

    /** 申请身体活动权限（系统运行时弹框；计步/运动识别前置） */
    @PluginMethod
    public void requestActivityRecognitionPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29) {
            resolvePerm(call, true, false);
            return;
        }
        PermissionState s = getPermissionStates().get("activityRecognition");
        if (s == PermissionState.GRANTED) {
            resolvePerm(call, true, false);
            return;
        }
        if (s == PermissionState.PROMPT) {
            requestPermissionForAlias("activityRecognition", call, "activityRecognitionPermissionCallback");
            return;
        }
        resolvePerm(call, false, false);
    }

    @PermissionCallback
    private void activityRecognitionPermissionCallback(PluginCall call) {
        PermissionState s = getPermissionStates().get("activityRecognition");
        JSObject ret = new JSObject();
        ret.put("granted", s == PermissionState.GRANTED);
        ret.put("canAsk", s == PermissionState.PROMPT);
        call.resolve(ret);
    }

    /** 身体活动权限实时判定（29+ checkSelfPermission；28- 恒真） */
    private boolean hasActivityRecognition() {
        if (Build.VERSION.SDK_INT < 29) return true;
        return ContextCompat.checkSelfPermission(getContext(), "android.permission.ACTIVITY_RECOGNITION")
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    /**
     * 今日步数（SensorManager TYPE_STEP_COUNTER 硬件计步——机主规格）。
     * 传感器给的是「自上次开机累计值」——按「今日零点基线」折算成今日步数：
     * 基线持久化（dayKey + base + lastSeen），跨天滚动用昨天最后一次读数当新基线。
     * → {ok, steps, totalSinceReboot, estimated} / {ok:false, reason}
     * v4.4（机主令「修复步数读取」）：① 首采样 1.5s 没数据自动重试一次（+2.5s）——
     * 部分机型计步器首次唤醒慢（机主实测「步数有时候是0/乱码」根因之一）；
     * ② CoveHealth logcat 日志全链路：权限→传感器→原始累计值→基线→今日步数——
     * 排查「到底是没权限、传感器没数据、还是没传给大模型」一眼可见。
     */
    @PluginMethod
    public void getStepCount(PluginCall call) {
        boolean perm = hasActivityRecognition();
        Log.i("CoveHealth", "getStepCount start: activityRecognition=" + (perm ? "granted" : "DENIED"));
        if (!perm) {
            call.resolve(toolFail("no-permission"));
            return;
        }
        new Thread(() -> {
            JSObject r = readStepCounter();
            Log.i("CoveHealth", "getStepCount result: ok=" + r.optBoolean("ok")
                    + (r.optBoolean("ok")
                        ? " steps=" + r.optInt("steps", -1) + " totalSinceReboot=" + r.optLong("totalSinceReboot", -1)
                            + " estimated=" + r.optBoolean("estimated")
                        : " reason=" + r.optString("reason")));
            call.resolve(r);
        }, "step-counter").start();
    }

    /** 硬件计步传感器采样（≤1.5s 等首个事件，失败自动重试 +2.5s；后台线程）+ 今日基线折算 */
    private JSObject readStepCounter() {
        try {
            android.hardware.SensorManager sm =
                    (android.hardware.SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
            if (sm == null) {
                Log.w("CoveHealth", "readStepCounter: SENSOR_SERVICE 不可用");
                return toolFail("no-sensor");
            }
            android.hardware.Sensor stepSensor = sm.getDefaultSensor(android.hardware.Sensor.TYPE_STEP_COUNTER);
            if (stepSensor == null) {
                Log.w("CoveHealth", "readStepCounter: TYPE_STEP_COUNTER 传感器不存在（低端机型无计步器）");
                return toolFail("no-sensor");
            }

            Float total = sampleStepCounterOnce(sm, stepSensor, 1500);
            if (total == null) {
                // v4.4 首采样失败重试：部分机型计步器首次唤醒慢（冷启动 1.5s 内无事件）
                Log.i("CoveHealth", "readStepCounter: 首采样 1.5s 无事件，重试一次（+2.5s）");
                total = sampleStepCounterOnce(sm, stepSensor, 2500);
            }
            if (total == null) {
                Log.w("CoveHealth", "readStepCounter: 两次采样均无数据 → no-data（如实上报，前端会引导稍后重试）");
                return toolFail("no-data"); // 部分机型传感器静默
            }
            Log.i("CoveHealth", "readStepCounter: raw totalSinceReboot=" + total);

            // 今日基线折算（dayKey = yyyy-MM-dd；跨天用 lastSeen 当新基线）
            Calendar cal = Calendar.getInstance();
            String dayKey = String.format(Locale.US, "%04d-%02d-%02d",
                    cal.get(Calendar.YEAR), cal.get(Calendar.MONTH) + 1, cal.get(Calendar.DAY_OF_MONTH));
            android.content.SharedPreferences sp =
                    getContext().getSharedPreferences("health_steps", Context.MODE_PRIVATE);
            String storedDay = sp.getString("dayKey", "");
            float base = sp.getFloat("base", -1f);
            float lastSeen = sp.getFloat("lastSeen", -1f);
            float todayBase;
            boolean estimated;
            if (storedDay.equals(dayKey) && base >= 0) {
                todayBase = base;
                estimated = false;
            } else {
                // 跨天：昨天最后一次读数当新基线（没见过昨天 → 从当前读数起算，标注估算）
                todayBase = lastSeen >= 0 && total >= lastSeen && (total - lastSeen) < 20000 ? lastSeen : total;
                estimated = todayBase == total;
            }
            float today = Math.max(0f, total - todayBase);
            sp.edit().putString("dayKey", dayKey)
                    .putFloat("base", todayBase)
                    .putFloat("lastSeen", total)
                    .putLong("lastAt", System.currentTimeMillis())
                    .apply();
            Log.i("CoveHealth", "readStepCounter: dayKey=" + dayKey + " base=" + todayBase
                    + " lastSeen=" + lastSeen + " → today=" + Math.round(today) + "（estimated=" + estimated + "）");

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("steps", Math.round(today));
            ret.put("totalSinceReboot", Math.round(total));
            ret.put("estimated", estimated);
            return ret;
        } catch (Throwable t) {
            Log.e("CoveHealth", "readStepCounter failed: " + t);
            return toolFail("failed");
        }
    }

    /** 单次计步采样：注册监听 → 等首个事件（waitMs）→ 注销 → 返回累计值（无数据 null） */
    private Float sampleStepCounterOnce(android.hardware.SensorManager sm, android.hardware.Sensor stepSensor, long waitMs)
            throws InterruptedException {
        final CountDownLatch latch = new CountDownLatch(1);
        final AtomicReference<Float> stepsRef = new AtomicReference<>(null);
        android.hardware.SensorEventListener listener = new android.hardware.SensorEventListener() {
            @Override
            public void onSensorChanged(android.hardware.SensorEvent event) {
                if (event.values != null && event.values.length > 0) {
                    stepsRef.set(event.values[0]);
                    latch.countDown();
                }
            }

            @Override
            public void onAccuracyChanged(android.hardware.Sensor sensor, int accuracy) {
            }
        };
        sm.registerListener(listener, stepSensor, android.hardware.SensorManager.SENSOR_DELAY_FASTEST);
        boolean got = latch.await(waitMs, TimeUnit.MILLISECONDS);
        sm.unregisterListener(listener);
        return got ? stepsRef.get() : stepsRef.get(); // 即使超时也带回已到的事件值
    }

    /**
     * 当前运动状态（静止/步行/跑步/可能乘车）：加速度计采样 2.5s 幅值标准差 +
     * 过零节奏（步频代理）启发式判定（国产 ROM 无 Google ActivityRecognitionClient，
     * 加速度计是唯一普适通道；乘车与静坐手机放稳时物理不可区分——如实标注）。
     */
    @PluginMethod
    public void getCurrentActivity(PluginCall call) {
        if (!hasActivityRecognition()) {
            call.resolve(toolFail("no-permission"));
            return;
        }
        new Thread(() -> call.resolve(sampleActivity()), "activity-sample").start();
    }

    private JSObject sampleActivity() {
        try {
            android.hardware.SensorManager sm =
                    (android.hardware.SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
            if (sm == null) return toolFail("no-sensor");
            android.hardware.Sensor acc = sm.getDefaultSensor(android.hardware.Sensor.TYPE_ACCELEROMETER);
            if (acc == null) return toolFail("no-sensor");

            final Object lock = new Object();
            final List<Float> mags = new ArrayList<>();
            android.hardware.SensorEventListener listener = new android.hardware.SensorEventListener() {
                @Override
                public void onSensorChanged(android.hardware.SensorEvent event) {
                    if (event.values == null || event.values.length < 3) return;
                    float x = event.values[0], y = event.values[1], z = event.values[2];
                    float mag = (float) Math.sqrt(x * x + y * y + z * z);
                    synchronized (lock) {
                        if (mags.size() < 2000) mags.add(mag);
                    }
                }

                @Override
                public void onAccuracyChanged(android.hardware.Sensor sensor, int accuracy) {
                }
            };
            sm.registerListener(listener, acc, android.hardware.SensorManager.SENSOR_DELAY_GAME);
            try {
                Thread.sleep(2500L);
            } catch (InterruptedException ignored) {
            }
            sm.unregisterListener(listener);

            List<Float> samples;
            synchronized (lock) {
                samples = new ArrayList<>(mags);
            }
            if (samples.size() < 30) return toolFail("no-data");

            // 幅值统计：均值（≈重力 9.8）+ 标准差 + 相对均值过零节奏（步频代理）
            double sum = 0;
            for (float v : samples) sum += v;
            double mean = sum / samples.size();
            double var = 0;
            for (float v : samples) var += (v - mean) * (v - mean);
            double std = Math.sqrt(var / samples.size());
            int crossings = 0;
            for (int i = 1; i < samples.size(); i++) {
                if ((samples.get(i - 1) - mean) * (samples.get(i) - mean) < 0) crossings++;
            }
            double hz = crossings / 2.0 / 2.5;

            String activity;
            String detail;
            if (std < 0.18) {
                activity = "静止";
                detail = "手机很稳（可能静坐/躺着，或乘车时放在支架上——这两种物理上区分不了）";
            } else if (std < 1.6 && hz >= 1.3 && hz <= 2.8) {
                activity = "步行";
                detail = String.format(Locale.US, "有规律的脚步节奏（约 %.1f 步/秒）", hz);
            } else if (std >= 1.6) {
                activity = "跑步";
                detail = String.format(Locale.US, "震动幅度大（波动 ±%.1f m/s²），在剧烈运动", std);
            } else if (std < 0.6) {
                activity = "可能乘车";
                detail = "轻微持续颠簸（车身震动），也可能只是手持小幅晃动";
            } else {
                activity = "活动中";
                detail = String.format(Locale.US, "有持续晃动（波动 ±%.1f m/s²）", std);
            }

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("activity", activity);
            ret.put("detail", detail);
            ret.put("std", Math.round(std * 100) / 100.0);
            ret.put("samples", samples.size());
            return ret;
        } catch (Throwable t) {
            return toolFail("failed");
        }
    }

    /**
     * 昨晚睡眠估算（无健康数据接入时的诚实通道）：UsageStats 事件流里找
     * 「昨晚最后一次亮屏使用 → 今早第一次亮屏使用」的长间隔。需「使用情况访问」权限。
     */
    @PluginMethod
    public void getSleepData(PluginCall call) {
        if (!checkUsagePermission()) {
            call.resolve(toolFail("no-usage-permission"));
            return;
        }
        try {
            UsageStatsManager usm = (UsageStatsManager) getContext().getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) {
                call.resolve(toolFail("failed"));
                return;
            }
            Calendar cal = Calendar.getInstance();
            cal.add(Calendar.DAY_OF_MONTH, -1);
            cal.set(Calendar.HOUR_OF_DAY, 18);
            cal.set(Calendar.MINUTE, 0);
            cal.set(Calendar.SECOND, 0);
            long from = cal.getTimeInMillis();
            long to = System.currentTimeMillis();

            UsageEvents events = usm.queryEvents(from, to);
            UsageEvents.Event ev = new UsageEvents.Event();
            List<Long> activeTs = new ArrayList<>();
            while (events.hasNextEvent()) {
                events.getNextEvent(ev);
                int t = ev.getEventType();
                if (t == UsageEvents.Event.ACTIVITY_RESUMED
                        || t == UsageEvents.Event.ACTIVITY_PAUSED
                        || t == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                    activeTs.add(ev.getTimeStamp());
                }
            }
            if (activeTs.size() < 2) {
                call.resolve(toolFail("no-data"));
                return;
            }
            java.util.Collections.sort(activeTs);
            // 今早第一次使用：今天 04:00 后的第一条；昨晚最后一次使用：04:00 前的最后一条
            Calendar m = Calendar.getInstance();
            m.set(Calendar.HOUR_OF_DAY, 4);
            m.set(Calendar.MINUTE, 0);
            m.set(Calendar.SECOND, 0);
            long morningGate = m.getTimeInMillis();
            Long firstMorning = null;
            long lastNight = -1;
            for (Long ts : activeTs) {
                if (ts >= morningGate) {
                    firstMorning = ts;
                    break;
                }
            }
            for (Long ts : activeTs) {
                if (ts < morningGate) lastNight = ts;
            }
            if (firstMorning == null || lastNight < 0 || firstMorning - lastNight < 3 * 3600_000L) {
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("found", false);
                ret.put("note", "没能从手机使用记录里识别出昨晚一段连续 ≥3 小时的睡眠（可能熬夜到早上/数据不足）");
                call.resolve(ret);
                return;
            }
            long sleepMs = firstMorning - lastNight;
            SimpleDateFormat hm = new SimpleDateFormat("HH:mm", Locale.getDefault());
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("found", true);
            ret.put("sleepMinutes", Math.round(sleepMs / 60_000.0));
            ret.put("from", hm.format(new Date(lastNight)));
            ret.put("to", hm.format(new Date(firstMorning)));
            ret.put("estimated", true);
            call.resolve(ret);
        } catch (Throwable t) {
            call.resolve(toolFail("failed"));
        }
    }

    // ---------------- 文件管理（公共目录白名单：Download / DCIM / Pictures / Music / Movies / Documents） ----------------

    /** 公共目录白名单（文件工具只进这些顶层目录——绝不去翻应用私有目录） */
    private static final String[] FILE_TOP_DIRS = {"Download", "DCIM", "Pictures", "Music", "Movies", "Documents"};

    /**
     * 规范化相对路径：去头尾 /、..，映射中文别名；返回白名单内的 "Top/Sub" 形态，非法返回 null。
     * path 形如 "Download"、"下载/学习资料"、"DCIM/Camera"。
     */
    private String normalizePublicPath(String raw) {
        if (raw == null) return "Download";
        String p = raw.trim().replace("\\", "/");
        while (p.startsWith("/")) p = p.substring(1);
        while (p.endsWith("/")) p = p.substring(0, p.length() - 1);
        if (p.isEmpty()) return "Download";
        p = p.replace("下载", "Download").replace("相册", "DCIM").replace("照片", "DCIM")
                .replace("图片", "Pictures").replace("音乐", "Music").replace("电影", "Movies")
                .replace("视频", "Movies").replace("文档", "Documents");
        if (p.contains("..")) return null; // 防目录穿越
        int slash = p.indexOf('/');
        String top = slash > 0 ? p.substring(0, slash) : p;
        for (String d : FILE_TOP_DIRS) {
            if (top.equalsIgnoreCase(d)) {
                return slash > 0 ? d + "/" + p.substring(slash + 1) : d;
            }
        }
        return null;
    }

    /** 列出公共目录文件：File API 直读 + MediaStore 兜底合并（API 33+ 其他应用的非媒体文件 File 不可见） */
    @PluginMethod
    public void listFiles(PluginCall call) {
        String path = normalizePublicPath(call.getString("path", "Download"));
        if (path == null) {
            call.resolve(toolFail("bad-path", "只能看公共目录：Download(下载) / DCIM(相册) / Pictures / Music / Movies / Documents"));
            return;
        }
        new Thread(() -> {
            try {
                Context ctx = getContext();
                File dir = new File(Environment.getExternalStorageDirectory(), path);
                List<String> names = new ArrayList<>();
                JSArray items = new JSArray();
                File[] children = dir.isDirectory() && dir.canRead() ? dir.listFiles() : null;
                if (children != null) {
                    java.util.Arrays.sort(children, (a, b) -> {
                        if (a.isDirectory() != b.isDirectory()) return a.isDirectory() ? -1 : 1;
                        return a.getName().compareToIgnoreCase(b.getName());
                    });
                    int n = 0;
                    for (File f : children) {
                        if (f.getName().startsWith(".")) continue;
                        if (n++ >= 60) break;
                        JSObject o = new JSObject();
                        o.put("name", f.getName());
                        o.put("dir", f.isDirectory());
                        o.put("size", f.length());
                        items.put(o);
                        names.add(f.getName());
                    }
                }
                // MediaStore 兜底（API 29+）：File 看不到的已索引文件补进来
                if (Build.VERSION.SDK_INT >= 29 && items.length() < 60) {
                    try {
                        Cursor c = ctx.getContentResolver().query(
                                MediaStore.Files.getContentUri("external"),
                                new String[]{
                                        MediaStore.MediaColumns.DISPLAY_NAME,
                                        MediaStore.MediaColumns.SIZE,
                                        MediaStore.MediaColumns.MIME_TYPE},
                                MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?",
                                new String[]{path + "/%"}, null);
                        if (c != null) {
                            while (c.moveToNext() && items.length() < 60) {
                                String nm = c.getString(0);
                                if (nm == null || names.contains(nm)) continue;
                                names.add(nm);
                                JSObject o = new JSObject();
                                o.put("name", nm);
                                o.put("dir", false);
                                o.put("size", c.getLong(1));
                                String mime = c.getString(2);
                                if (mime != null) o.put("mime", mime);
                                items.put(o);
                            }
                            c.close();
                        }
                    } catch (Throwable ignored) {
                        // MediaStore 不可用：File 列表已够
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("path", path);
                ret.put("items", items);
                if (items.length() == 0) {
                    ret.put("note", "目录为空（或需要「媒体文件」权限才能看到其他应用保存的文件）");
                }
                call.resolve(ret);
            } catch (Throwable t) {
                call.resolve(toolFail("failed", "列目录失败：" + safeMsg(t)));
            }
        }, "list-files").start();
    }

    /** 读文本文件（≤256KB；二进制检测拒绝——图片/安装包读不出文字） */
    @PluginMethod
    public void readFileContent(PluginCall call) {
        String path = normalizePublicPath(call.getString("path", ""));
        if (path == null || path.equals("Download")) {
            call.resolve(toolFail("bad-path", "要填完整文件路径（如「Download/笔记.txt」）；只能读公共目录：Download / DCIM / Pictures / Music / Movies / Documents"));
            return;
        }
        final String fpath = path;
        new Thread(() -> {
            try {
                File f = new File(Environment.getExternalStorageDirectory(), fpath);
                byte[] data = null;
                if (f.isFile() && f.canRead() && f.length() <= 256 * 1024) {
                    try (java.io.FileInputStream fis = new java.io.FileInputStream(f)) {
                        data = new byte[(int) f.length()];
                        int read = fis.read(data);
                        if (read < 0) read = 0;
                        if (read < data.length) data = java.util.Arrays.copyOf(data, read);
                    }
                }
                // MediaStore 兜底（File 不可见时按绝对路径查索引）
                if (data == null && Build.VERSION.SDK_INT >= 29) {
                    data = readViaMediaStore(f.getAbsolutePath());
                }
                if (data == null) {
                    call.resolve(toolFail("not-found", "找不到或读不了这个文件（可能不存在/超过 256KB/需要「媒体文件」权限）——不确定文件名就先调 listFiles 看目录"));
                    return;
                }
                // 二进制嗅探：含 \0 → 拒读
                for (byte b : data) {
                    if (b == 0) {
                        call.resolve(toolFail("binary", "这是二进制文件（图片/音视频/安装包等），读不出文字内容"));
                        return;
                    }
                }
                String content;
                try {
                    content = new String(data, java.nio.charset.StandardCharsets.UTF_8);
                } catch (Throwable t) {
                    call.resolve(toolFail("binary", "这不是文本文件（编码解析失败）"));
                    return;
                }
                // 控制字符占比过高也算二进制
                int weird = 0;
                int check = Math.min(content.length(), 2000);
                for (int i = 0; i < check; i++) {
                    char ch = content.charAt(i);
                    if (ch < 9 || (ch > 13 && ch < 32)) weird++;
                }
                if (check > 0 && weird * 100 / check > 5) {
                    call.resolve(toolFail("binary", "这不是文本文件（控制字符过多）"));
                    return;
                }
                boolean truncated = content.length() > 16000;
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("path", fpath);
                ret.put("size", data.length);
                ret.put("content", truncated ? content.substring(0, 16000) + "\n…（内容过长已截断）" : content);
                ret.put("truncated", truncated);
                call.resolve(ret);
            } catch (Throwable t) {
                call.resolve(toolFail("failed", "读文件失败：" + safeMsg(t)));
            }
        }, "read-file").start();
    }

    /** MediaStore 按绝对路径读文件字节（API 29+；未索引返回 null） */
    private byte[] readViaMediaStore(String absolutePath) {
        Cursor c = null;
        try {
            c = getContext().getContentResolver().query(
                    MediaStore.Files.getContentUri("external"),
                    new String[]{MediaStore.MediaColumns._ID},
                    MediaStore.MediaColumns.DATA + "=?",
                    new String[]{absolutePath}, null);
            if (c == null) return null;
            if (!c.moveToFirst()) return null;
            long id = c.getLong(0);
            try (java.io.InputStream is = getContext().getContentResolver().openInputStream(
                    MediaStore.Files.getContentUri("external", id))) {
                if (is == null) return null;
                java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) > 0 && bos.size() <= 256 * 1024) bos.write(buf, 0, n);
                return bos.toByteArray();
            }
        } catch (Throwable t) {
            return null;
        } finally {
            if (c != null) {
                try {
                    c.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    /** 存文本文件到「Download/Cove/」（API 29+ MediaStore 直写；旧系统 File 直写） */
    @PluginMethod
    public void saveTextToFile(PluginCall call) {
        final String content = call.getString("content", "");
        final String rawName = call.getString("filename", "");
        if (content == null || content.isEmpty()) {
            call.resolve(toolFail("bad-params", "缺正文内容（content）"));
            return;
        }
        String name = rawName == null ? "" : rawName.trim();
        if (name.isEmpty()) {
            name = "AI保存-" + new SimpleDateFormat("MMdd-HHmmss", Locale.US).format(new Date()) + ".txt";
        }
        name = name.replace("/", "_").replace("\\", "_").replace(":", "_").replace("..", "_");
        if (name.length() > 60) name = name.substring(0, 60);
        final String fname = name;
        new Thread(() -> {
            try {
                Context ctx = getContext();
                byte[] bytes = content.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                String savedPath;
                if (Build.VERSION.SDK_INT >= 29) {
                    android.content.ContentValues cv = new android.content.ContentValues();
                    cv.put(MediaStore.MediaColumns.DISPLAY_NAME, fname);
                    cv.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
                    cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Cove");
                    cv.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    Uri uri = ctx.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) {
                        call.resolve(toolFail("failed", "系统拒绝了写入下载目录"));
                        return;
                    }
                    try (java.io.OutputStream os = ctx.getContentResolver().openOutputStream(uri)) {
                        if (os == null) throw new IllegalStateException("无法打开输出流");
                        os.write(bytes);
                    }
                    android.content.ContentValues done = new android.content.ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    ctx.getContentResolver().update(uri, done, null, null);
                    savedPath = "Download/Cove/" + fname;
                } else {
                    File dir = new File(Environment
                            .getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Cove");
                    if (!dir.exists() && !dir.mkdirs()) {
                        call.resolve(toolFail("failed", "创建下载子目录失败（存储权限）"));
                        return;
                    }
                    File f = new File(dir, fname);
                    try (java.io.FileOutputStream fos = new java.io.FileOutputStream(f)) {
                        fos.write(bytes);
                    }
                    savedPath = "Download/Cove/" + fname;
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("path", savedPath);
                ret.put("size", bytes.length);
                call.resolve(ret);
            } catch (Throwable t) {
                call.resolve(toolFail("failed", "保存失败：" + safeMsg(t)));
            }
        }, "save-file").start();
    }

    // ---------------- 网络下载（系统 DownloadManager） ----------------

    /** 系统下载器（DownloadManager）：把网络文件下到 Download/，完成后通知栏提示，AI 可告诉机主路径 */
    @PluginMethod
    public void downloadFile(PluginCall call) {
        try {
            final String url = call.getString("url", "");
            String rawName = call.getString("filename", "");
            if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
                call.resolve(toolFail("bad-params", "缺合法下载地址（url，要 http/https 开头）"));
                return;
            }
            String name = rawName == null ? "" : rawName.trim();
            if (name.isEmpty()) {
                int slash = url.lastIndexOf('/');
                name = slash >= 0 && slash < url.length() - 1
                        ? url.substring(slash + 1).split("\\?")[0] : "下载文件";
                if (name.isEmpty() || name.length() > 60) name = "下载文件-" + System.currentTimeMillis();
            }
            name = name.replace("/", "_").replace("\\", "_").replace(":", "_");
            android.app.DownloadManager.Request req = new android.app.DownloadManager.Request(Uri.parse(url));
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            req.setTitle(name);
            req.setDescription("Cove 正在下载");
            req.setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setAllowedOverMetered(true);
            req.setAllowedOverRoaming(true);
            android.app.DownloadManager dm =
                    (android.app.DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                call.resolve(toolFail("failed", "系统下载服务不可用"));
                return;
            }
            long id = dm.enqueue(req);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("id", id);
            ret.put("path", "Download/" + name);
            ret.put("note", "已交给系统下载器，完成后通知栏会提示；文件保存在 Download/" + name);
            call.resolve(ret);
        } catch (Throwable t) {
            call.resolve(toolFail("failed", "下载启动失败：" + safeMsg(t)));
        }
    }

    // ---------------- 系统设置跳转 + 网络状态 ----------------

    /** 打开系统设置页（Wi-Fi/蓝牙/应用管理等，Settings.ACTION_* 标准 Intent 直跳——机主规格） */
    @PluginMethod
    public void openSystemSetting(PluginCall call) {
        final String raw = call.getString("settingName", "");
        String n = raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
        Intent i = null;
        String label = raw;
        if (n.contains("wifi") || n.contains("无线") || n.contains("wi-fi") || n.contains("wlan")) {
            i = new Intent(Settings.ACTION_WIFI_SETTINGS);
            label = "Wi-Fi 设置";
        } else if (n.contains("蓝牙") || n.contains("bluetooth")) {
            i = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
            label = "蓝牙设置";
        } else if (n.contains("飞行") || n.contains("airplane")) {
            i = new Intent(Settings.ACTION_AIRPLANE_MODE_SETTINGS);
            label = "飞行模式";
        } else if (n.contains("全部应用") || n.contains("所有应用") || n.contains("all app")) {
            i = new Intent(Settings.ACTION_MANAGE_ALL_APPLICATIONS_SETTINGS);
            label = "全部应用管理";
        } else if (n.contains("应用") || n.contains("app") || n.contains("管理")) {
            i = new Intent(Settings.ACTION_APPLICATION_SETTINGS);
            label = "应用管理";
        } else if (n.contains("通知") || n.contains("notification")) {
            if (Build.VERSION.SDK_INT >= 26) {
                i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
                label = "本应用通知设置";
            } else {
                i = new Intent(Settings.ACTION_APPLICATION_SETTINGS);
                label = "应用管理";
            }
        } else if (n.contains("声音") || n.contains("音量") || n.contains("sound") || n.contains("volume")) {
            i = new Intent(Settings.ACTION_SOUND_SETTINGS);
            label = "声音设置";
        } else if (n.contains("显示") || n.contains("亮度") || n.contains("display") || n.contains("brightness")) {
            i = new Intent(Settings.ACTION_DISPLAY_SETTINGS);
            label = "显示设置";
        } else if (n.contains("电池") || n.contains("battery") || n.contains("省电")) {
            i = new Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS);
            label = "电池设置";
        } else if (n.contains("存储") || n.contains("storage") || n.contains("空间")) {
            i = new Intent(Settings.ACTION_INTERNAL_STORAGE_SETTINGS);
            label = "存储设置";
        } else if (n.contains("位置") || n.contains("定位") || n.contains("location")) {
            i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            label = "位置信息设置";
        } else if (n.contains("安全") || n.contains("security")) {
            i = new Intent(Settings.ACTION_SECURITY_SETTINGS);
            label = "安全设置";
        } else if (n.contains("日期") || n.contains("时间") || n.contains("date")) {
            i = new Intent(Settings.ACTION_DATE_SETTINGS);
            label = "日期和时间";
        } else if (n.contains("语言") || n.contains("locale") || n.contains("输入法")) {
            i = new Intent(Settings.ACTION_LOCALE_SETTINGS);
            label = "语言设置";
        } else if (n.contains("无障碍") || n.contains("accessibility")) {
            i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            label = "无障碍设置";
        } else if (n.contains("勿扰") || n.contains("dnd") || n.contains("zen")) {
            i = new Intent(Settings.ACTION_ZEN_MODE_PRIORITY_SETTINGS);
            label = "勿扰模式";
        } else if (n.contains("关于") || n.contains("about") || n.contains("本机")) {
            i = new Intent(Settings.ACTION_DEVICE_INFO_SETTINGS);
            label = "关于手机";
        } else if (n.contains("桌面") || n.contains("主屏") || n.contains("home")) {
            i = new Intent(Settings.ACTION_HOME_SETTINGS);
            label = "桌面设置";
        } else if (n.contains("投屏") || n.contains("cast")) {
            i = new Intent(Settings.ACTION_CAST_SETTINGS);
            label = "投屏设置";
        } else if (n.contains("nfc")) {
            i = new Intent(Settings.ACTION_NFC_SETTINGS);
            label = "NFC";
        } else if (n.contains("打印") || n.contains("print")) {
            i = new Intent(Settings.ACTION_PRINT_SETTINGS);
            label = "打印设置";
        }
        if (i == null) {
            call.resolve(toolFail("unknown-setting", "不认识「" + raw + "」这个设置页；支持：wifi/蓝牙/飞行模式/应用管理/通知/声音/显示/电池/存储/位置/安全/日期时间/语言/无障碍/勿扰/关于手机/桌面/投屏/nfc/打印"));
            return;
        }
        try {
            final Intent fi = i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            final String flabel = label;
            Context ctx = getContext();
            boolean appVisible = MainActivity.isAppInForeground();
            if (!appVisible) {
                android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
                main.post(() -> {
                    android.view.View bal = addBalExemptionOverlay();
                    try {
                        ctx.startActivity(fi);
                    } finally {
                        if (bal != null) main.postDelayed(() -> removeViewQuietly(bal), 800L);
                    }
                });
            } else {
                ctx.startActivity(fi);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("setting", flabel);
            call.resolve(ret);
        } catch (Throwable t) {
            call.resolve(toolFail("start-failed", "打开设置失败：" + safeMsg(t)));
        }
    }

    /** 网络状态：Wi-Fi / 移动网络 / 断网 + 信号强度（Wi-Fi 格数 / 蜂窝制式与格数） */
    @PluginMethod
    public void getNetworkInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            android.net.ConnectivityManager cm =
                    (android.net.ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            if (cm == null) {
                ret.put("type", "unknown");
                ret.put("detail", "读不到网络服务");
                call.resolve(ret);
                return;
            }
            android.net.Network nw = cm.getActiveNetwork();
            android.net.NetworkCapabilities caps = nw != null ? cm.getNetworkCapabilities(nw) : null;
            boolean online = caps != null
                    && caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
            if (!online) {
                ret.put("type", "offline");
                ret.put("detail", "当前没有可用网络（Wi-Fi 和流量都没连）");
                call.resolve(ret);
                return;
            }
            boolean wifi = caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI);
            boolean cell = caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR);
            if (wifi) {
                ret.put("type", "wifi");
                StringBuilder d = new StringBuilder("Wi-Fi 已连接");
                try {
                    android.net.wifi.WifiManager wmgr = (android.net.wifi.WifiManager)
                            ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                    if (wmgr != null) {
                        int rssi = wmgr.getConnectionInfo().getRssi();
                        int level = android.net.wifi.WifiManager.calculateSignalLevel(rssi, 5);
                        ret.put("wifiLevel", level);
                        String[] desc = {"很弱", "较弱", "一般", "良好", "满格"};
                        d.append("（信号").append(desc[Math.max(0, Math.min(4, level))])
                                .append("，").append(rssi).append(" dBm）");
                        String ssid = wmgr.getConnectionInfo().getSSID();
                        if (ssid != null) {
                            String clean = ssid.replace("\"", "");
                            if (!clean.isEmpty() && !"<unknown ssid>".equals(clean) && !clean.contains("unknown")) {
                                ret.put("ssid", clean);
                                d.append("，网络：").append(clean);
                            }
                        }
                    }
                } catch (Throwable ignored) {
                    // Wi-Fi 详情拿不到不影响主结论
                }
                ret.put("detail", d.toString());
            } else if (cell) {
                ret.put("type", "cellular");
                StringBuilder d = new StringBuilder("移动网络已连接");
                try {
                    android.telephony.TelephonyManager tm = (android.telephony.TelephonyManager)
                            ctx.getSystemService(Context.TELEPHONY_SERVICE);
                    if (tm != null) {
                        String gen = "移动网络";
                        try {
                            int nt = tm.getDataNetworkType();
                            gen = nt == android.telephony.TelephonyManager.NETWORK_TYPE_NR ? "5G"
                                    : nt == android.telephony.TelephonyManager.NETWORK_TYPE_LTE ? "4G"
                                    : nt == android.telephony.TelephonyManager.NETWORK_TYPE_HSDPA
                                    || nt == android.telephony.TelephonyManager.NETWORK_TYPE_HSUPA
                                    || nt == android.telephony.TelephonyManager.NETWORK_TYPE_HSPA
                                    || nt == android.telephony.TelephonyManager.NETWORK_TYPE_EVDO_0
                                    || nt == android.telephony.TelephonyManager.NETWORK_TYPE_EVDO_A ? "3G" : "2G";
                        } catch (Throwable ignored) {
                        }
                        d.append("（").append(gen).append("）");
                        ret.put("cellGen", gen);
                        try {
                            if (Build.VERSION.SDK_INT >= 28) {
                                int lvl = tm.getSignalStrength().getLevel(); // 0-4
                                ret.put("cellLevel", lvl);
                                String[] desc = {"很弱", "较弱", "一般", "良好", "满格"};
                                d.append("，信号").append(desc[Math.max(0, Math.min(4, lvl))]);
                            }
                        } catch (Throwable ignored) {
                        }
                    }
                } catch (Throwable ignored) {
                }
                ret.put("detail", d.toString());
            } else {
                ret.put("type", "other");
                ret.put("detail", "已联网（VPN/以太网等其他通道）");
            }
            call.resolve(ret);
        } catch (Throwable t) {
            call.resolve(toolFail("failed", "网络状态读取失败：" + safeMsg(t)));
        }
    }

    /** 通用失败结构（ok:false + reason + detail 人话） */
    private static JSObject toolFail(String reason, String detail) {
        JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("reason", reason);
        if (detail != null) ret.put("detail", detail);
        return ret;
    }

    private static JSObject toolFail(String reason) {
        return toolFail(reason, null);
    }

    /** 异常消息安全提取 */
    private static String safeMsg(Throwable t) {
        return t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
    }

    /** v2.3.0：发送短信权限查询/申请（权限中心 + sendSMS 工具前置） */
    @PluginMethod
    public void sendSmsPermission(PluginCall call) {
        PermissionState s = getPermissionStates().get("sendSms");
        JSObject ret = new JSObject();
        ret.put("granted", s == PermissionState.GRANTED);
        ret.put("canAsk", s == PermissionState.PROMPT);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestSendSmsPermission(PluginCall call) {
        PermissionState s = getPermissionStates().get("sendSms");
        if (s == PermissionState.GRANTED) {
            resolvePerm(call, true, false);
            return;
        }
        if (s == PermissionState.PROMPT) {
            requestPermissionForAlias("sendSms", call, "sendSmsPermissionCallback");
            return;
        }
        resolvePerm(call, false, false);
    }

    @PermissionCallback
    private void sendSmsPermissionCallback(PluginCall call) {
        PermissionState s = getPermissionStates().get("sendSms");
        JSObject ret = new JSObject();
        ret.put("granted", s == PermissionState.GRANTED);
        ret.put("canAsk", s == PermissionState.PROMPT);
        call.resolve(ret);
    }

    /** v2.3.0：拨打电话权限查询/申请 */
    @PluginMethod
    public void callPhonePermission(PluginCall call) {
        PermissionState s = getPermissionStates().get("callPhone");
        JSObject ret = new JSObject();
        ret.put("granted", s == PermissionState.GRANTED);
        ret.put("canAsk", s == PermissionState.PROMPT);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestCallPhonePermission(PluginCall call) {
        PermissionState s = getPermissionStates().get("callPhone");
        if (s == PermissionState.GRANTED) {
            resolvePerm(call, true, false);
            return;
        }
        if (s == PermissionState.PROMPT) {
            requestPermissionForAlias("callPhone", call, "callPhonePermissionCallback");
            return;
        }
        resolvePerm(call, false, false);
    }

    @PermissionCallback
    private void callPhonePermissionCallback(PluginCall call) {
        PermissionState s = getPermissionStates().get("callPhone");
        JSObject ret = new JSObject();
        ret.put("granted", s == PermissionState.GRANTED);
        ret.put("canAsk", s == PermissionState.PROMPT);
        call.resolve(ret);
    }

    // ================= Mobile Agent 底座（保留，与 Shizuku 无关） =================

    /** Agent 紧急停止广播 action（通知栏「■ 紧急停止」按钮 → 本插件动态 receiver 置位） */
    public static final String AGENT_STOP_ACTION = "com.z.aiphone.AGENT_STOP_ACTION";

    /** Agent 紧急停止标志（static volatile：广播 receiver 线程置位、网页 agentShouldStop 轮询读取） */
    private static volatile boolean AGENT_ABORT = false;

    /** Agent 常驻状态通知 id（agentNotify 刷新 / agentNotifyEnd 撤销共用） */
    private static final int AGENT_NOTIFY_ID = 7788;
    /** Agent 常驻通知渠道 id（仅首次创建） */
    private static final String AGENT_NOTIFY_CHANNEL = "agent_runner";

    private BroadcastReceiver agentStopReceiver;

    /**
     * v2.4.43（机主令「旧安装包堆积」根修）：静默清理 Download 目录里残留的旧版安装包。
     * 删除范围：历次 APP 内更新下载的 AI-Phone-Update-*.apk 与 MainActivity 旧通道的
     * AI-Phone.apk（keepName 非空且同名时保留——下载中/待安装的最新那一个）。
     * 调用时机：①插件 load（App 启动，后台线程）②downloadAndInstallApk 发起新下载前
     * （旧包全删只留新下的）③BootReceiver MY_PACKAGE_REPLACED（覆盖安装完成 = 旧包
     * 彻底无用）④MainActivity 旧通道 startDownload 前。返回删除的文件数。
     */
    public static int cleanupUpdateApks(Context ctx, String keepName) {
        if (ctx == null) return 0;
        int deleted = 0;
        try {
            File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            if (dir == null || !dir.isDirectory()) return 0;
            File[] files = dir.listFiles();
            if (files == null) return 0;
            for (File f : files) {
                String n = f.getName();
                boolean isUpdateApk = n.startsWith("AI-Phone-Update-") && n.endsWith(".apk");
                boolean isLegacyApk = n.equals("AI-Phone.apk");
                if (!(isUpdateApk || isLegacyApk)) continue;
                if (keepName != null && n.equals(keepName)) continue; // 正在用的新包不删
                try {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                    deleted++;
                } catch (Throwable ignored) {
                }
            }
        } catch (Throwable ignored) {
        }
        return deleted;
    }

    /**
     * 插件接入 bridge 的标准初始化点（注册「紧急停止」广播 receiver）。
     * v2.4.43：App 启动时同步静默清理残留旧 APK（后台线程，不阻断启动）。
     */
    @Override
    public void load() {
        super.load();
        instanceRef = this; // v2.2.0 冷启动通知直达兜底用
        // v2.5.13 常驻守护自动复活（机主令「常驻守护自动关闭」）：覆盖安装/进程被杀后
        // 服务不会自己回来；App 每次启动（前台）时按持久化开关自动拉起，一次修复永久生效
        try { KeepAliveService.ensureRunning(getContext()); } catch (Throwable ignored) {}
        // v2.4.43 启动静默清理：残留旧安装包全删（此时上一次安装必然已结束——覆盖安装
        // 完成的时刻就是新进程起来的时刻，不存在误删正在安装包的窗口）
        new Thread(() -> {
            try {
                cleanupUpdateApks(getContext(), null);
            } catch (Throwable ignored) {
            }
        }, "apk-startup-cleanup").start();
        if (agentStopReceiver != null) return; // 防重入（每 bridge 实例只 load 一次）
        // v2.7 耳机插拔广播注册（getWifiBtState/getHeadsetEvents 同族能力）：
        // ACTION_HEADSET_PLUG（state 1=插入 0=拔出）+ AudioManager.ACTION_AUDIO_BECOMING_NOISY
        // （音频即将外放=拔出信号）。两者都是系统 protected broadcast（只有系统能发）——
        // API 33+ 强制显式声明 exported 标志，这里用 RECEIVER_EXPORTED 兼容写法：
        // 广播源是系统不受「自定义导出」影响，RECEIVER_EXPORTED 在旧 API 上由
        // ContextCompat 自动忽略标志，不引入行为差异。
        if (headsetReceiver == null) {
            headsetReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if (intent == null) return;
                    String action = intent.getAction();
                    boolean plugged;
                    if (Intent.ACTION_HEADSET_PLUG.equals(action)) {
                        int state = intent.getIntExtra("state", -1);
                        if (state != 0 && state != 1) return; // 非法载荷丢弃
                        plugged = state == 1; // 1=插入 0=拔出
                    } else if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(action)) {
                        plugged = false; // 拔出耳机后音频即将外放
                    } else {
                        return;
                    }
                    long at = System.currentTimeMillis();
                    synchronized (headsetEvents) {
                        if (headsetEvents.size() >= HEADSET_EVENTS_CAP) {
                            headsetEvents.remove(0); // 环形：超上限丢最旧
                        }
                        headsetEvents.add(new long[]{plugged ? 1L : 0L, at});
                    }
                }
            };
            try {
                IntentFilter headsetFilter = new IntentFilter(Intent.ACTION_HEADSET_PLUG);
                headsetFilter.addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
                ContextCompat.registerReceiver(getContext(), headsetReceiver, headsetFilter,
                        ContextCompat.RECEIVER_EXPORTED);
            } catch (Throwable ignored) {
                // 注册失败（极端 ROM 限制）→ getHeadsetEvents 一直回空列表，不影响其他能力
                headsetReceiver = null;
            }
        }
        agentStopReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                AGENT_ABORT = true;
            }
        };
        ContextCompat.registerReceiver(getContext(), agentStopReceiver,
                new IntentFilter(AGENT_STOP_ACTION), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    protected void handleOnDestroy() {
        if (headsetReceiver != null) {
            // v2.7 耳机插拔 receiver 反注册（与 agentStopReceiver 同生命周期）
            try {
                getContext().unregisterReceiver(headsetReceiver);
            } catch (Throwable ignored) {
            }
            headsetReceiver = null;
        }
        if (agentStopReceiver != null) {
            try {
                getContext().unregisterReceiver(agentStopReceiver);
            } catch (Throwable ignored) {
            }
            agentStopReceiver = null;
        }
        super.handleOnDestroy();
    }

    /** Agent 是否已被要求紧急停止（网页侧每步动作前轮询） */
    @PluginMethod
    public void agentShouldStop(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("stop", AGENT_ABORT);
        call.resolve(ret);
    }

    /** 复位紧急停止标志（新任务开始时调用） */
    @PluginMethod
    public void agentResetStop(PluginCall call) {
        AGENT_ABORT = false;
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    // ================= 麦克风 / 通知运行时权限（保留） =================

    @PluginMethod
    public void micPermission(PluginCall call) {
        PermissionState s = getPermissionStates().get("microphone");
        JSObject ret = new JSObject();
        ret.put("granted", s == PermissionState.GRANTED);
        ret.put("canAsk", s == PermissionState.PROMPT);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestMicPermission(PluginCall call) {
        PermissionState s = getPermissionStates().get("microphone");
        if (s == PermissionState.GRANTED) {
            resolvePerm(call, true, false);
            return;
        }
        if (s == PermissionState.PROMPT) {
            requestPermissionForAlias("microphone", call, "micPermissionCallback");
            return;
        }
        resolvePerm(call, false, false);
    }

    @PermissionCallback
    private void micPermissionCallback(PluginCall call) {
        PermissionState s = getPermissionStates().get("microphone");
        JSObject ret = new JSObject();
        ret.put("granted", s == PermissionState.GRANTED);
        ret.put("canAsk", s == PermissionState.PROMPT);
        call.resolve(ret);
    }

    /** 系统通知权限真实状态（areNotificationsEnabled 覆盖 13+ 运行时权限与全版本总闸） */
    @PluginMethod
    public void notificationPermission(PluginCall call) {
        Context ctx = getContext();
        NotificationManager nm =
                (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        boolean granted = nm != null && nm.areNotificationsEnabled();
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("sdk", Build.VERSION.SDK_INT);
        ret.put("canAsk", Build.VERSION.SDK_INT >= 33 && !granted
                && ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33) {
            Context ctx = getContext();
            NotificationManager nm =
                    (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            JSObject ret = new JSObject();
            ret.put("granted", nm != null && nm.areNotificationsEnabled());
            ret.put("canAsk", false);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        Context ctx = getContext();
        NotificationManager nm =
                (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        JSObject ret = new JSObject();
        ret.put("granted", nm != null && nm.areNotificationsEnabled());
        ret.put("canAsk", false);
        call.resolve(ret);
    }

    // ================= 悬浮窗 / 电池优化 / 位置（保留） =================

    /** 悬浮窗权限状态：Settings.canDrawOverlays 真实状态 */
    @PluginMethod
    public void overlayPermission(PluginCall call) {
        Context ctx = getContext();
        boolean granted = Settings.canDrawOverlays(ctx);
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("canAsk", true);
        call.resolve(ret);
    }

    /** 悬浮窗权限申请：跳系统「在其他应用上层显示」开关页（本 APP 条目深链直达） */
    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        try {
            Context ctx = getContext();
            Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", e.getMessage() == null ? "start-activity-failed" : e.getMessage());
            call.resolve(ret);
        }
    }

    /** 电池优化豁免状态（是否在 Doze 白名单里） */
    @PluginMethod
    public void batteryPermission(PluginCall call) {
        Context ctx = getContext();
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        boolean granted = pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("canAsk", true);
        call.resolve(ret);
    }

    /** 电池优化豁免申请：系统确认弹窗（ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS） */
    @PluginMethod
    public void requestBatteryPermission(PluginCall call) {
        try {
            Context ctx = getContext();
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", e.getMessage() == null ? "start-activity-failed" : e.getMessage());
            call.resolve(ret);
        }
    }

    /** 位置权限状态（精确/粗略任一授予即 granted） */
    @PluginMethod
    public void locationPermission(PluginCall call) {
        Context ctx = getContext();
        boolean fine = ContextCompat.checkSelfPermission(ctx,
                android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(ctx,
                android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", fine || coarse);
        ret.put("fine", fine);
        ret.put("coarse", coarse);
        ret.put("canAsk", !fine && !coarse);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        boolean fine = ContextCompat.checkSelfPermission(getContext(),
                android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(getContext(),
                android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (fine || coarse) {
            resolvePerm(call, true, false);
            return;
        }
        requestPermissionForAlias("location", call, "locationPermissionCallback");
    }

    @PermissionCallback
    private void locationPermissionCallback(PluginCall call) {
        boolean fine = ContextCompat.checkSelfPermission(getContext(),
                android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(getContext(),
                android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", fine || coarse);
        ret.put("fine", fine);
        ret.put("coarse", coarse);
        ret.put("canAsk", false);
        call.resolve(ret);
    }

    // ================= Agent 常驻通知 + 本地通知（保留） =================

    /** Agent 执行期常驻状态通知（id 7788，渠道 agent_runner，IMPORTANCE_LOW 静默） */
    @PluginMethod
    public void agentNotify(PluginCall call) {
        String title = call.getString("title", "AI Agent 执行中");
        if (title == null || title.trim().isEmpty()) title = "AI Agent 执行中";
        String text = call.getString("text", "");
        try {
            Context ctx = getContext();
            NotificationManager nm =
                    (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no-notification-service");
                call.resolve(ret);
                return;
            }
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(
                        AGENT_NOTIFY_CHANNEL, "Agent 执行状态", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("Mobile Agent 任务执行期间的常驻状态通知");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
            Intent stopIntent = new Intent(AGENT_STOP_ACTION).setPackage(ctx.getPackageName());
            PendingIntent stopPi = PendingIntent.getBroadcast(ctx, 0, stopIntent,
                    PendingIntent.FLAG_IMMUTABLE);
            // v2.4.48 小图标统一纯白剪影（机主令「清理 Cove 文字占位图」）；
            // 紧急停止按钮与原 NotificationCompat.Action(0,…) 完全同构
            Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(ctx, AGENT_NOTIFY_CHANNEL)
                    : new Notification.Builder(ctx.getApplicationContext());
            builder.setSmallIcon(R.drawable.ic_stat_cove);
            builder.setContentTitle(title)
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .addAction(new Notification.Action.Builder(
                            0, "■ 紧急停止", stopPi).build());
            if (text != null && !text.isEmpty()) {
                builder.setContentText(text);
            }
            nm.cancel(AGENT_NOTIFY_ID);
            nm.notify(AGENT_NOTIFY_ID, builder.build());
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (SecurityException se) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "no-notification-permission");
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
            call.resolve(ret);
        }
    }

    /** Agent 结束：撤销常驻状态通知 */
    @PluginMethod
    public void agentNotifyEnd(PluginCall call) {
        try {
            NotificationManager nm =
                    (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(AGENT_NOTIFY_ID);
        } catch (Throwable ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    // ---------------- 本地通知（页面后台提醒统一出口） ----------------

    /** 本地通知渠道 id（与 Agent 常驻通知分开） */
    private static final String LOCAL_NOTIFY_CHANNEL = "local_notify";
    /** v2.4.13 悬浮横幅渠道：渠道重要性创建后不可改（IMPORTANCE_DEFAULT 永远不弹 heads-up），
     * 换新渠道 id 用 IMPORTANCE_HIGH，机主反馈的「系统通知时弹不出悬浮窗」——通知永不横幅
     * 弹出正是此因。headsUp=true（默认）走此渠道 + PRIORITY_HIGH。
     * v2.4.30 起单渠道常量被 LOCAL_NOTIFY_HIGH_CHANNELS 三渠道轮询取代（首项同 id 兼容）。 */
    /** v2.4.30（一消息一弹窗）：三条 IMPORTANCE_HIGH 渠道轮询——部分 ROM（MIUI 等）
     * 会折叠同渠道连发的高优通知，逐条轮换渠道 id 从渠道层面杜绝合并。 */
    private static final String[] LOCAL_NOTIFY_HIGH_CHANNELS = {
            "local_notify_high", "cove_msg_ch_2", "cove_msg_ch_3"
    };
    /** 渠道轮询计数器 */
    private static final java.util.concurrent.atomic.AtomicInteger LOCAL_NOTIFY_CH_ROT =
            new java.util.concurrent.atomic.AtomicInteger(0);
    /** v2.2.0 拉回 heads-up 兑底通知渠道 */
    private static final String PULLBACK_CHANNEL = "pullback_reminder";
    /** 无 tag 本地通知的自增 id 起点（避开 Agent 常驻通知 id 7788） */
    private static final java.util.concurrent.atomic.AtomicInteger LOCAL_NOTIFY_SEQ =
            new java.util.concurrent.atomic.AtomicInteger(8100);

    /** v2.2.0 已发出的带 tag 通知登记（localNotifyCancelByTagPrefix 按前缀批量撤销用；
     * 进程内有效——重启后通知本身也被系统清了，无对账需求） */
    private static final java.util.Set<String> issuedTags =
            java.util.Collections.synchronizedSet(new java.util.HashSet<>());

    /** localNotify 可选 url / target extra 键（点击直达） */
    private static final String EXTRA_LOCAL_NOTIFY_URL = "local_notify_url";
    private static final String EXTRA_LOCAL_NOTIFY_TARGET = "local_notify_target";

    /** v2.4.29：通知下发专用单线程池——头像（dataURL 解码 / http 下载）是阻塞操作，
     * 不能在 Capacitor 桥线程上做（会卡住其它插件调用）；串行也天然匹配网页侧
     * message-notifications 的串行链顺序。 */
    private static final java.util.concurrent.ExecutorService NOTIFY_POOL =
            java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
                Thread t = new Thread(r, "cove-local-notify");
                t.setDaemon(true);
                return t;
            });

    /** 本地通知 localNotify({title, body, tag?, url?, target?, headsUp?, avatar?, appIcon?})：页面后台时的即时提醒。
     *  v2.4.13：headsUp 默认 true——走 IMPORTANCE_HIGH 渠道弹出悬浮横幅（旧 DEFAULT 渠道
     *  从创建起就永不弹横幅）；传 false 退回旧静默渠道。
     *  v2.4.33 图标方向根修（机主规格「左边图标变成我选择的图标，右面显示AI头像」）：
     *  - appIcon（机主 设置›APP图标 所选那一枚的绝对 URL）→ 通知【小】图标彩色位图
     *    （Icon.createWithBitmap；缺失/失败回落 ic_stat_cove 单色气泡）；
     *  - avatar（角色头像：dataURL / 绝对 URL）→ 通知【大】图标（通知卡右侧显示 AI 头像；
     *    旧版 v2.4.30 方向反了——所选 APP 图标放大图标、头像只作回落）；
     *  - 正文自动 BigTextStyle：长消息下拉展开可见全文；
     *  - 头像解码/下载在 NOTIFY_POOL 后台线程（不堵桥）；验证仍同步快速失败。 */
    @PluginMethod
    public void localNotify(PluginCall call) {
        String title = call.getString("title", "");
        String body = call.getString("body", "");
        String tag = call.getString("tag", null);
        String url = call.getString("url", null);
        String target = call.getString("target", null);
        String avatar = call.getString("avatar", null);
        String appIcon = call.getString("appIcon", null);
        boolean headsUp = call.getBoolean("headsUp", true);
        JSObject ret = new JSObject();
        try {
            Context ctx = getContext();
            NotificationManager nm =
                    (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                ret.put("ok", false);
                ret.put("reason", "no-notification-service");
                call.resolve(ret);
                return;
            }
            if (Build.VERSION.SDK_INT >= 33
                    && ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.POST_NOTIFICATIONS)
                            != PackageManager.PERMISSION_GRANTED) {
                ret.put("ok", false);
                ret.put("reason", "no-notification-permission");
                call.resolve(ret);
                return;
            }
            if (!nm.areNotificationsEnabled()) {
                ret.put("ok", false);
                ret.put("reason", "notifications-disabled");
                call.resolve(ret);
                return;
            }
            String useChannel = LOCAL_NOTIFY_CHANNEL;
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(
                        LOCAL_NOTIFY_CHANNEL, "应用提醒", NotificationManager.IMPORTANCE_DEFAULT);
                ch.setDescription("页面在后台时的提醒通知（Agent 完成 / AI 来电 / 情侣小家动态等）");
                nm.createNotificationChannel(ch);
                if (headsUp) {
                    // 第三十轮·通知模块重构：IMPORTANCE_HIGH 渠道显式配响铃+震动（机主规格：
                    // 「确保能弹横幅、响铃、震动」——部分 ROM 只看渠道重要性不落默认音/震，
                    // 显式配置三件全齐）；渠道重要性创建后不可改，v2.4.13 起用新渠道 id。
                    // v2.4.30：三条高优渠道全部创建 + 逐条轮换使用（防部分 ROM 同渠道
                    // 折叠连发通知——一消息一弹窗的渠道层保险）。
                    for (int ci = 0; ci < LOCAL_NOTIFY_HIGH_CHANNELS.length; ci++) {
                        NotificationChannel high = new NotificationChannel(
                                LOCAL_NOTIFY_HIGH_CHANNELS[ci],
                                ci == 0 ? "AI 消息（横幅通知）" : ("AI 消息（横幅通知 " + (ci + 1) + "）"),
                                NotificationManager.IMPORTANCE_HIGH);
                        high.setDescription("AI 消息横幅通知：一条消息弹一条独立通知（绝不合并）；点击直达对应聊天");
                        high.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
                        high.enableVibration(true);
                        high.setVibrationPattern(new long[]{0, 180, 90, 180});
                        high.enableLights(true);
                        high.setLightColor(0xFF0A84FF);
                        try {
                            high.setSound(
                                    android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION),
                                    new android.media.AudioAttributes.Builder()
                                            .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION)
                                            .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                            .build());
                        } catch (Throwable ignored) {
                            // 默认铃音不可用时保持渠道默认音
                        }
                        nm.createNotificationChannel(high);
                    }
                    useChannel = LOCAL_NOTIFY_HIGH_CHANNELS[Math.abs(
                            LOCAL_NOTIFY_CH_ROT.getAndIncrement() % LOCAL_NOTIFY_HIGH_CHANNELS.length)];
                }
            }
            int id = (tag == null || tag.isEmpty()) ? LOCAL_NOTIFY_SEQ.getAndIncrement() : tag.hashCode();
            if (tag != null && !tag.isEmpty()) {
                issuedTags.add(tag); // v2.2.0 登记：按前缀批量撤销用
            }
            // v2.4.30：通知构建+图标解码放后台线程（不堵 Capacitor 桥）；
            // 桥侧立刻回 ok（验证已过，失败静默——与历史尽力而为口径一致）
            final Context fCtx = ctx;
            final NotificationManager fNm = nm;
            final String fChannel = useChannel;
            final int fId = id;
            final String fTitle = title, fBody = body, fTag = tag, fUrl = url, fTarget = target, fAvatar = avatar, fAppIcon = appIcon;
            final boolean fHeadsUp = headsUp;
            NOTIFY_POOL.execute(() -> {
                try {
                    postLocalNotify(fCtx, fNm, fChannel, fId, fTitle, fBody, fTag, fUrl, fTarget, fAvatar, fAppIcon, fHeadsUp);
                } catch (Throwable ignored) {
                    // 后台构建失败静默（历史行为：通知尽力而为）
                }
            });
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
            call.resolve(ret);
        }
    }

    /** v2.4.30：实际构建并下发一条本地通知（NOTIFY_POOL 后台线程）——
     *  v2.4.33 图标方向根修（机主规格「左边图标变成我选择的图标，右面显示AI头像」）：
     *  小图标 = 机主所选 APP 图标彩色位图（appIcon 参数→Icon.createWithBitmap；缺失回落
     *  ic_stat_cove 单色气泡） / 大图标 = 角色 AI 头像（avatar；缺失不带）——旧版 v2.4.30
     *  把所选 APP 图标放大图标、头像只作回落，方向反了（机主看到右侧是 Cove 图标而非
     *  TA 的头像）。构建统一走 NotifyAvatars.buildMessageNotification（与 BgNotifyPoller
     *  两路同构）；headsUp=false 保持静默口径（拉回兑底等安静提醒） */
    private void postLocalNotify(Context ctx, NotificationManager nm, String channel, int id,
            String title, String body, String tag, String url, String target, String avatar,
            String appIcon, boolean headsUp) {
        Intent contentIntent = new Intent(ctx, MainActivity.class);
        contentIntent.setPackage(ctx.getPackageName());
        contentIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        boolean hasDest = (url != null && !url.isEmpty()) || (target != null && !target.isEmpty());
        if (url != null && !url.isEmpty()) {
            contentIntent.putExtra(EXTRA_LOCAL_NOTIFY_URL, url);
        }
        if (target != null && !target.isEmpty()) {
            contentIntent.putExtra(EXTRA_LOCAL_NOTIFY_TARGET, target);
        }
        PendingIntent contentPi = PendingIntent.getActivity(ctx, id, contentIntent,
                hasDest
                        ? (PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)
                        : PendingIntent.FLAG_IMMUTABLE);
        // v2.4.48 通知图标统一口径：
        // 小图标固定 ic_stat_cove 纯白透明气泡剪影（机主令「清理左侧 Cove 文字占位图」）；
        // 大图标走 largeIconWithFallback 三级兜底（角色头像 → 角色名首字 monogram →
        // App 内置默认头像），出口方形不透明化（根治「经常不显示 + 黑边」）。
        // 未预取的 URL 头像本轮落兜底图，后台补预取（下一条通知起用真图，自愈）。
        if (avatar != null && !avatar.isEmpty()
                && (avatar.startsWith("http://") || avatar.startsWith("https://"))) {
            try {
                final Context apCtx = ctx;
                final String fa = avatar;
                NOTIFY_POOL.execute(() -> {
                    try {
                        NotifyAvatars.prefetch(apCtx.getApplicationContext(), fa);
                    } catch (Throwable ignored) {
                    }
                });
            } catch (Throwable ignored) {
            }
        }
        if (appIcon != null && !appIcon.isEmpty()
                && (appIcon.startsWith("http://") || appIcon.startsWith("https://"))) {
            // 小图标已固定白色剪影，appIcon 预取仅为图标切换页留存缓存（不影响通知）
            try {
                final Context ipCtx = ctx;
                final String ipUrl = appIcon;
                NOTIFY_POOL.execute(() -> {
                    try {
                        NotifyAvatars.prefetch(ipCtx.getApplicationContext(), ipUrl);
                    } catch (Throwable ignored) {
                    }
                });
            } catch (Throwable ignored) {
            }
        }
        String t = (title == null || title.isEmpty()) ? "提醒" : title;
        String b = body == null ? "" : body;
        // v2.5.12 对话通知 roleKey：target JSON 里的 contactId/groupId（真机会话稳定键；
        // message-notifications 逐条通知的 target 都是 {app, contactId?/groupId?}）——
        // 没有稳定键的通用提醒（agent 完成/来电等）不套对话口径，保留原 BigTextStyle 路径。
        String roleKey = null;
        String targetContactId = null;
        if (target != null && !target.trim().isEmpty()) {
            try {
                JSONObject tj = new JSONObject(target);
                String cid = tj.optString("contactId", "");
                String gid = tj.optString("groupId", "");
                String app = tj.optString("app", "");
                if (cid != null && !cid.isEmpty()) {
                    roleKey = "cove-" + app + "-" + cid;
                    targetContactId = cid;
                } else if (gid != null && !gid.isEmpty()) {
                    roleKey = "cove-" + app + "-g-" + gid;
                }
            } catch (Throwable ignored) {
            }
        }
        // v12 真照片四级链：avatar 参数直接解 → 登记簿兜底（会话键/contactId/角色名——
        // 聊天页挂载时 JS 已把压缩真头像 dataURL 经 registerNotifyAvatar 桥常驻登记+落盘）
        // → monogram → 内置默认头像——「谢」字文字兜底图从根上消灭。
        android.graphics.Bitmap largeBmp = NotifyAvatars.resolveLargeIcon(
                ctx, avatar, t, roleKey, targetContactId, t);
        // v4.7.0（机主令「把 AI 头像统一放右面」）：标准系统模板唯一通道——右侧 AI 头像
        // setLargeIcon（圆形）+ 系统排版；自定义 RemoteViews 与 Person+MessagingStyle
        // 对话口径均已删（HyperOS 上 MessagingStyle 头像渲染在左侧、右侧空置）。
        android.app.Notification n = NotifyAvatars.buildMessageNotification(
                ctx, channel, R.drawable.ic_stat_cove, null, largeBmp,
                t, b, contentPi, headsUp);
        if (tag != null && !tag.isEmpty()) {
            nm.notify(tag, id, n);
        } else {
            nm.notify(id, n);
        }
    }

    /**
     * v2.4.46 头像/图标预取桥 notifyAvatarPrefetch({avatars?: string[], appIcon?: string})：
     * JS 侧在【非通知时刻】主动调用（聊天页登记会话、图标同步、发通知前的预热）——
     * 原生在 NOTIFY_POOL 后台下载/解码并落 Cache 目录（notify-avatars/&lt;md5&gt;.png）+
     * 内存 LRU。之后通知时刻 decodeLocal 直接读本地，零网络（机主令「强制本地缓存路径，
     * 绝对禁止网络下载」——通知右侧大图头像裂开的根治）。
     */
    @PluginMethod
    public void notifyAvatarPrefetch(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            Context ctx = getContext().getApplicationContext();
            int warmed = 0;
            org.json.JSONArray avatars = call.getArray("avatars", null);
            if (avatars != null) {
                for (int i = 0; i < avatars.length() && i < 16; i++) {
                    final String a = avatars.optString(i, "");
                    if (a == null || a.isEmpty()) continue;
                    final Context fctx = ctx;
                    NOTIFY_POOL.execute(() -> {
                        try {
                            NotifyAvatars.prefetch(fctx, a);
                        } catch (Throwable ignored) {
                        }
                    });
                    warmed++;
                }
            }
            String appIcon = call.getString("appIcon", null);
            if (appIcon != null && !appIcon.isEmpty()) {
                final Context fctx = ctx;
                final String fi = appIcon;
                NOTIFY_POOL.execute(() -> {
                    try {
                        NotifyAvatars.prefetch(fctx, fi);
                    } catch (Throwable ignored) {
                    }
                });
                warmed++;
            }
            ret.put("ok", true);
            ret.put("warmed", warmed);
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * v12 通知头像常驻登记 registerNotifyAvatar({key, contactId?, title?, avatar})：
     * JS 侧聊天页挂载（registerBgSession）/头像确定时调用——把【压缩后的真头像 dataURL】
     * 交给原生层：NotifyAvatars.registerAvatarSource 三键登记（会话键/联系人id/角色名 →
     * 头像 md5）+ 后台预取落盘 PNG。此后任何通知时刻（WebView 冻结、beacon 没带上头像、
     * BgNotifyPoller 后台轮询）avatar 参数为空/解码失败都按登记簿兜底取真照片——
     * 「谢」字文字兜底图从根上消灭（机主令「通知头像常显 AI 真实照片」）。
     */
    @PluginMethod
    public void registerNotifyAvatar(PluginCall call) {
        String key = call.getString("key", "");
        String contactId = call.getString("contactId", null);
        String title = call.getString("title", null);
        String avatar = call.getString("avatar", null);
        JSObject ret = new JSObject();
        try {
            if (key == null || key.trim().isEmpty() || avatar == null || avatar.trim().isEmpty()) {
                ret.put("ok", false);
                ret.put("reason", "bad-args");
                call.resolve(ret);
                return;
            }
            NotifyAvatars.registerAvatarSource(
                    getContext().getApplicationContext(), key, contactId, title, avatar);
            ret.put("ok", true);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
        }
        call.resolve(ret);
    }

    /**
     * v4.6.0（机主令「App 切后台 AI 不回复」根修·原生交接链）：
     * 流开始/进行中登记 noteChatStreamActive({sessionKey, body})——
     * body = 与 JS beacon 完全同构的 /api/chat/bg POST 请求体 JSON
     * （{mode:'generate', sessionKey, payload:{messages, config}, meta:{...}}）。
     * MainActivity.onStop（原生生命周期回调，不依赖 WebView JS 存活）时由
     * ChatStreamRelay.onAppBackgrounded 原生 POST 交接——「秒冻结」ROM 上三个 JS
     * 交接闸全没跑成的场景在这里兜住。旧 APK 无此方法时 JS 静默失败（行为同旧版）。
     */
    @PluginMethod
    public void noteChatStreamActive(PluginCall call) {
        String sessionKey = call.getString("sessionKey", "");
        String body = call.getString("body", null);
        JSObject ret = new JSObject();
        try {
            if (sessionKey == null || sessionKey.trim().isEmpty() || body == null || body.trim().isEmpty()) {
                ret.put("ok", false);
                ret.put("reason", "bad-args");
                call.resolve(ret);
                return;
            }
            ChatStreamRelay.noteActive(getContext().getApplicationContext(), sessionKey, body);
            ret.put("ok", true);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
        }
        call.resolve(ret);
    }

    /**
     * v4.6.0：流结束撤销登记 noteChatStreamDone({sessionKey})——
     * finalize/error/换号中止/JS 侧已交接时调用，onStop 不再原生交接（防双发）。
     */
    @PluginMethod
    public void noteChatStreamDone(PluginCall call) {
        String sessionKey = call.getString("sessionKey", "");
        JSObject ret = new JSObject();
        try {
            ChatStreamRelay.noteDone(sessionKey == null ? "" : sessionKey);
            ret.put("ok", true);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
        }
        call.resolve(ret);
    }

    /** 撤销一条本地通知 localNotifyCancel({tag}) */
    @PluginMethod
    public void localNotifyCancel(PluginCall call) {
        String tag = call.getString("tag", null);
        JSObject ret = new JSObject();
        try {
            if (tag != null && !tag.isEmpty()) {
                NotificationManager nm =
                        (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(tag, tag.hashCode());
                    issuedTags.remove(tag);
                }
            }
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * v2.2.0 按前缀批量撤销本地通知 localNotifyCancelByTagPrefix({prefix})：
     * 进聊天界面后清掉所有未读的聊天消息通知（等价 LocalNotifications.removeAll，但只清
     * 本 App 发的聊天通知——常驻守护/锁定守护等系统常驻通知不受影响）。
     */
    @PluginMethod
    public void localNotifyCancelByTagPrefix(PluginCall call) {
        String prefix = call.getString("prefix", "");
        JSObject ret = new JSObject();
        try {
            int n = 0;
            if (prefix != null && !prefix.isEmpty()) {
                NotificationManager nm =
                        (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    String[] snapshot;
                    synchronized (issuedTags) {
                        snapshot = issuedTags.toArray(new String[0]);
                    }
                    for (String t : snapshot) {
                        if (t != null && t.startsWith(prefix)) {
                            nm.cancel(t, t.hashCode());
                            issuedTags.remove(t);
                            n++;
                        }
                    }
                }
            }
            ret.put("ok", true);
            ret.put("canceled", n);
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
            call.resolve(ret);
        }
    }

    // ---------------- 通知点击 → 目的地回传 WebView ----------------

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null) return;
        String url = intent.getStringExtra(EXTRA_LOCAL_NOTIFY_URL);
        String targetJson = intent.getStringExtra(EXTRA_LOCAL_NOTIFY_TARGET);
        boolean hasUrl = url != null && !url.isEmpty();
        boolean hasTarget = targetJson != null && !targetJson.isEmpty();
        if (!hasUrl && !hasTarget) return;
        injectLocalNotifyOpen(hasUrl ? url : null, hasTarget ? targetJson : null);
    }

    /** 向 WebView 注入 'local-notify-open' 事件（权限闸/渠道/去重等既有逻辑全部不变） */
    private void injectLocalNotifyOpen(String url, String targetJson) {
        try {
            Bridge bridge = getBridge();
            if (bridge == null) return;
            StringBuilder js = new StringBuilder("(function(){try{var d={");
            js.append(url != null ? "url:" + JSONObject.quote(url) : "");
            js.append("};");
            if (targetJson != null) {
                try {
                    Object parsed = new JSONTokener(targetJson).nextValue();
                    if (parsed instanceof JSONObject) {
                        js.append("try{var t=JSON.parse(")
                                .append(JSONObject.quote(targetJson))
                                .append(");if(t&&typeof t==='object')d.target=t;}catch(e){}");
                    }
                } catch (Throwable ignore) {
                }
            }
            js.append("var fire=function(){try{window.dispatchEvent(")
                    .append("new MessageEvent('local-notify-open',{data:d}))}catch(e){}};");
            js.append("if(document.readyState==='complete'){setTimeout(fire,60);}")
                    .append("else{try{window.__localNotifyPendingOpen=d;}catch(e){}")
                    .append("window.addEventListener('load',function(){setTimeout(fire,350);},{once:true});}");
            js.append("}catch(e){}})();");
            bridge.eval(js.toString(), null);
        } catch (Throwable t) {
            // 注入失败静默
        }
    }

    /**
     * v2.2.0 冷启动通知直达兜底（MainActivity.onCreate 延迟调用）：
     * App 被杀后点通知拉起时 handleOnNewIntent 不会触发——这里经插件实例补注入。
     * 首个插件实例延迟 1.8s 后 bridge 已就绪；找不到实例时静默（用户落在首页）。
     */
    public static void injectPendingOpenFromColdBoot(String url, String targetJson) {
        try {
            if ((url == null || url.isEmpty()) && (targetJson == null || targetJson.isEmpty())) return;
            NativePerceptionPlugin plugin = instanceRef;
            if (plugin == null || plugin.getBridge() == null) {
                // bridge 未就绪：再等 1.5s 兜一次（WebView 加载慢的机器）
                final android.os.Handler h = new android.os.Handler(android.os.Looper.getMainLooper());
                h.postDelayed(() -> {
                    try {
                        NativePerceptionPlugin p2 = instanceRef;
                        if (p2 != null && p2.getBridge() != null) {
                            p2.injectLocalNotifyOpen(url, targetJson);
                        }
                    } catch (Throwable ignored) {
                    }
                }, 1500L);
                return;
            }
            plugin.injectLocalNotifyOpen(url, targetJson);
        } catch (Throwable ignored) {
            // 冷启动兜底绝不 crash
        }
    }

    /** v2.2.0 插件实例引用（冷启动注入兜底用；load 赋值 / unload 清空） */
    private static volatile NativePerceptionPlugin instanceRef;

    // ================= 权限与工具 =================

    private boolean checkUsagePermission() {
        try {
            AppOpsManager aom = (AppOpsManager) getContext().getSystemService(Context.APP_OPS_SERVICE);
            int mode = aom.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(), getContext().getPackageName());
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    // v13 编译修复：此处曾重复定义 appLabel(PackageManager,String)（v12 在上文 §采集
    // 新增过一份，失败回落空串语义统一；JS 侧旧消费点均有 name||app 兜底）——重复定义
    // 编译不过，删除本份。

    // ================= 媒体感知（正在听什么歌） =================

    /** 「通知使用权」是否已授予本 APP */
    private boolean checkMediaPermission() {
        try {
            String flat = Settings.Secure.getString(
                    getContext().getContentResolver(), "enabled_notification_listeners");
            return flat != null && flat.contains(getContext().getPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void hasMediaPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", checkMediaPermission());
        ret.put("supported", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void openMediaPermissionSettings(PluginCall call) {
        try {
            try {
                if (Build.VERSION.SDK_INT >= 24) {
                    NotificationListenerService.requestRebind(
                            new ComponentName(getContext(), MediaListenerService.class));
                }
            } catch (Throwable ignored) {
            }
            Intent i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开系统设置：" + e.getMessage());
        }
    }

    /** 当前正在播放的媒体（歌名/歌手/专辑/状态） */
    @PluginMethod
    public void getNowPlaying(PluginCall call) {
        if (!checkMediaPermission()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needPermission", true);
            call.resolve(ret);
            return;
        }
        if (MediaListenerService.instance == null) {
            try {
                if (Build.VERSION.SDK_INT >= 24) {
                    NotificationListenerService.requestRebind(
                            new ComponentName(getContext(), MediaListenerService.class));
                }
            } catch (Throwable ignored) {
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("connecting", true);
            call.resolve(ret);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        MediaListenerService.Info info = MediaListenerService.latest();
        if (info != null) {
            JSObject p = new JSObject();
            p.put("app", appLabel(getContext().getPackageManager(), info.pkg));
            p.put("pkg", info.pkg);
            p.put("title", info.title == null ? "" : info.title);
            p.put("artist", info.artist == null ? "" : info.artist);
            p.put("album", info.album == null ? "" : info.album);
            p.put("state", info.state == null ? "" : info.state);
            p.put("updatedAt", info.updatedAt);
            ret.put("playing", p);
        } else {
            ret.put("playing", null);
        }
        call.resolve(ret);
    }

    // ================= v2.4.3 媒体传输控制 + 真机日历读取 + APP 内下载/更新 =================

    /**
     * 媒体传输控制（帮机主切歌）：action = next/prev/play/pause/toggle。
     * 数据链路：MediaListenerService.sendMediaCommand（MediaSessionManager 活跃会话
     * 优先 + 通知 token controller 兜底）。需要「通知使用权」（与正在听什么歌同权限）。
     */
    @PluginMethod
    public void controlMedia(PluginCall call) {
        final String action = call.getString("action", "");
        if (action == null || action.trim().isEmpty()) {
            call.reject("缺少 action 参数（next/prev/play/pause/toggle）");
            return;
        }
        JSObject ret = new JSObject();
        try {
            if (!checkMediaPermission()) {
                ret.put("ok", false);
                ret.put("reason", "no-media-permission");
                call.resolve(ret);
                return;
            }
            if (MediaListenerService.instance == null) {
                try {
                    if (Build.VERSION.SDK_INT >= 24) {
                        NotificationListenerService.requestRebind(
                                new ComponentName(getContext(), MediaListenerService.class));
                    }
                } catch (Throwable ignored) {
                }
                ret.put("ok", false);
                ret.put("reason", "connecting");
                call.resolve(ret);
                return;
            }
            boolean ok = MediaListenerService.sendMediaCommand(action.trim());
            ret.put("ok", ok);
            ret.put("action", action.trim());
            if (!ok) ret.put("reason", "no-active-session");
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * 读真机系统日历某天的日程（CalendarContract.Instances 查询）：
     * date 支持 "YYYY-MM-DD"，空 = 今天。需 READ_CALENDAR 权限（JS 侧已前置弹授权）。
     * 返回 events: [{title, begin, end, allDay, location}]（begin/end 毫秒时间戳）。
     */
    /**
     * 系统备忘录·创建（AI 备忘录真机工具，机主令：纯原生 Intent 方案 A，不依赖第三方插件）。
     * ACTION_INSERT + vnd.android.cursor.dir/note 拉起系统自带便签应用，标题/内容经
     * extras 预填（各 ROM 读的键名不一：title/content/notes/text 全带上，应用各取所需，
     * 不认的键自动忽略）。后台启动限制同 openApp 口径（Android 10+ 无悬浮窗权限静默拦截）。
     * → {ok:true} / {ok:false, reason:no-note-app|no-overlay-permission|error}
     */
    @PluginMethod
    public void createMemo(PluginCall call) {
        final String title = call.getString("title", "");
        final String content = call.getString("content", "");
        final boolean appVisible = MainActivity.isAppInForeground();
        if (!appVisible && !Settings.canDrawOverlays(getContext())) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "no-overlay-permission");
            call.resolve(ret);
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_INSERT);
            intent.setType("vnd.android.cursor.dir/note");
            if (title != null && !title.isEmpty()) intent.putExtra("title", title);
            if (content != null && !content.isEmpty()) {
                intent.putExtra("content", content);
                intent.putExtra("notes", content);
                intent.putExtra("text", content);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (android.content.ActivityNotFoundException e) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "no-note-app");
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "error:" + e.getClass().getSimpleName());
            call.resolve(ret);
        }
    }

    /**
     * 系统备忘录·读取最近列表（AI 备忘录真机工具）：ContentResolver 依次尝试常见
     * 系统便签 provider（AOSP NotePad 样板 + 各厂商），解析标题/正文摘要，最多 10 条。
     * 厂商便签多不对外提供 provider（权限拒绝/URI 不存在）→ {ok:false, reason:no-provider}，
     * 调用方兜底改读本机网页备忘录。
     * → {ok:true, memos:["标题：摘要",…]} / {ok:false, reason:no-provider}
     */
    @PluginMethod
    public void readMemos(PluginCall call) {
        final PluginCall fcall = call;
        new Thread(() -> {
            JSObject ret = new JSObject();
            String[] uris = {
                "content://notes/notes",
                "content://com.example.android.notepad/notes",
                "content://memo/notes",
                "content://com.miui.notes/notes"
            };
            String[] titleCols = {"title", "Title", "subject"};
            String[] bodyCols = {"note", "notes", "text", "body", "content"};
            java.util.List<String> rows = new java.util.ArrayList<>();
            for (String uri : uris) {
                rows.clear();
                try (android.database.Cursor c = getContext().getContentResolver().query(
                        android.net.Uri.parse(uri), null, null, null, "_id DESC")) {
                    if (c == null) continue;
                    while (c.moveToNext() && rows.size() < 10) {
                        String title = firstNonEmpty(c, titleCols);
                        String body = firstNonEmpty(c, bodyCols);
                        String label = (title == null || title.isEmpty()) ? body : title;
                        if (label != null && !label.trim().isEmpty()) {
                            label = label.trim();
                            String oneLine = label.replaceAll("\\s+", " ");
                            rows.add(oneLine.length() > 50 ? oneLine.substring(0, 50) : oneLine);
                        }
                    }
                    if (rows.isEmpty() && c.getCount() == 0) {
                        // provider 存在但为空：如实返回空列表（区别于 provider 不存在）
                        ret.put("ok", true);
                        ret.put("memos", new org.json.JSONArray());
                        fcall.resolve(ret);
                        return;
                    }
                } catch (Exception ignore) {
                    // 该 URI 不可用（权限拒绝/不存在）：试下一个
                }
                if (!rows.isEmpty()) break;
            }
            if (rows.isEmpty()) {
                ret.put("ok", false);
                ret.put("reason", "no-provider");
            } else {
                ret.put("ok", true);
                org.json.JSONArray arr = new org.json.JSONArray();
                for (String r : rows) arr.put(r);
                ret.put("memos", arr);
            }
            fcall.resolve(ret);
        }).start();
    }

    /** Cursor 里按候选列名取第一个非空字符串值 */
    private static String firstNonEmpty(android.database.Cursor c, String[] cols) {
        for (String col : cols) {
            try {
                int idx = c.getColumnIndex(col);
                if (idx >= 0 && !c.isNull(idx)) {
                    String v = c.getString(idx);
                    if (v != null && !v.trim().isEmpty()) return v;
                }
            } catch (Exception ignore) {
            }
        }
        return null;
    }

    public void getRealCalendarEvents(PluginCall call) {
        final String date = call.getString("date", "");
        final PluginCall fcall = call;
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                Context ctx = getContext();
                if (ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_CALENDAR)
                        != PackageManager.PERMISSION_GRANTED) {
                    ret.put("ok", false);
                    ret.put("reason", "no-permission");
                    fcall.resolve(ret);
                    return;
                }
                // 日期解析：YYYY-MM-DD / YYYY/MM-DD / 空 = 今天
                java.util.Calendar c = java.util.Calendar.getInstance();
                String d = date == null ? "" : date.trim();
                java.util.regex.Matcher m = java.util.regex.Pattern
                        .compile("^(\\d{4})[-/](\\d{1,2})[-/](\\d{1,2})$").matcher(d);
                if (m.matches()) {
                    c.set(Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)) - 1,
                            Integer.parseInt(m.group(3)), 0, 0, 0);
                    c.set(java.util.Calendar.MILLISECOND, 0);
                } else {
                    c.set(java.util.Calendar.HOUR_OF_DAY, 0);
                    c.set(java.util.Calendar.MINUTE, 0);
                    c.set(java.util.Calendar.SECOND, 0);
                    c.set(java.util.Calendar.MILLISECOND, 0);
                }
                long start = c.getTimeInMillis();
                long end = start + 86_400_000L;
                Uri uri = android.provider.CalendarContract.Instances.CONTENT_URI
                        .buildUpon().appendPath(String.valueOf(start))
                        .appendPath(String.valueOf(end)).build();
                JSArray events = new JSArray();
                try (Cursor cur = ctx.getContentResolver().query(uri, new String[]{
                        android.provider.CalendarContract.Instances.TITLE,
                        android.provider.CalendarContract.Instances.BEGIN,
                        android.provider.CalendarContract.Instances.END,
                        android.provider.CalendarContract.Instances.ALL_DAY,
                        android.provider.CalendarContract.Instances.EVENT_LOCATION}, null, null,
                        android.provider.CalendarContract.Instances.BEGIN + " ASC")) {
                    while (cur != null && cur.moveToNext()) {
                        String title = cur.getString(0);
                        if (title == null || title.trim().isEmpty()) continue;
                        JSObject e = new JSObject();
                        e.put("title", title.trim());
                        e.put("begin", cur.getLong(1));
                        e.put("end", cur.getLong(2));
                        e.put("allDay", cur.getInt(3) == 1);
                        String loc = cur.getString(4);
                        if (loc != null && !loc.trim().isEmpty()) e.put("location", loc.trim());
                        events.put(e);
                    }
                }
                ret.put("ok", true);
                ret.put("events", events);
                fcall.resolve(ret);
            } catch (SecurityException se) {
                ret.put("ok", false);
                ret.put("reason", "no-permission");
                fcall.resolve(ret);
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("reason", t.getMessage() == null ? "failed" : t.getMessage());
                fcall.resolve(ret);
            }
        }, "cal-read").start();
    }

    /**
     * APP 内保存 base64 数据到公共下载目录（v2.4.3 机主需求「导出备份无法下载」根修）：
     * Android WebView 里 blob: URL 的 <a download> 不触发 DownloadListener（静默失败），
     * 备份导出改走本方法——API 29+ MediaStore.Downloads（免权限），28- 直接写公共
     * Download 目录（WRITE_EXTERNAL_STORAGE 已声明 maxSdkVersion=28）。
     * 完成后 Toast 告知文件位置。
     */
    @PluginMethod
    public void saveBase64Download(PluginCall call) {
        final String filename = call.getString("filename", "");
        final String mime = call.getString("mime", "application/octet-stream");
        final String base64 = call.getString("base64", "");
        final PluginCall fcall = call;
        if (filename == null || filename.trim().isEmpty() || base64 == null || base64.isEmpty()) {
            call.reject("缺少 filename / base64 参数");
            return;
        }
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                Context ctx = getContext();
                byte[] raw;
                try {
                    String b64 = base64;
                    int comma = base64.indexOf(',');
                    if (base64.startsWith("data:") && comma > 0) b64 = base64.substring(comma + 1);
                    raw = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
                } catch (Throwable t) {
                    ret.put("ok", false);
                    ret.put("reason", "bad-base64");
                    fcall.resolve(ret);
                    return;
                }
                String name = filename.trim();
                if (Build.VERSION.SDK_INT >= 29) {
                    android.content.ContentValues cv = new android.content.ContentValues();
                    cv.put(MediaStore.Downloads.DISPLAY_NAME, name);
                    cv.put(MediaStore.Downloads.MIME_TYPE, mime == null || mime.isEmpty()
                            ? "application/octet-stream" : mime);
                    cv.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri uri = ctx.getContentResolver().insert(
                            MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) throw new IllegalStateException("insert-failed");
                    try (java.io.OutputStream os = ctx.getContentResolver().openOutputStream(uri)) {
                        if (os == null) throw new IllegalStateException("open-failed");
                        os.write(raw);
                        os.flush();
                    }
                    android.content.ContentValues done = new android.content.ContentValues();
                    done.put(MediaStore.Downloads.IS_PENDING, 0);
                    ctx.getContentResolver().update(uri, done, null, null);
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!dir.exists()) dir.mkdirs();
                    try (java.io.FileOutputStream fos = new java.io.FileOutputStream(new File(dir, name))) {
                        fos.write(raw);
                        fos.flush();
                    }
                }
                ret.put("ok", true);
                ret.put("path", "Download/" + name);
                ret.put("bytes", raw.length);
                fcall.resolve(ret);
                try {
                    final Context appCtx = ctx.getApplicationContext();
                    new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> {
                        try {
                            android.widget.Toast.makeText(appCtx,
                                    "已保存到 Download/" + name, android.widget.Toast.LENGTH_LONG).show();
                        } catch (Throwable ignored) {
                        }
                    });
                } catch (Throwable ignored) {
                }
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("reason", t.getMessage() == null ? "save-failed" : t.getMessage());
                fcall.resolve(ret);
            }
        }, "save-b64").start();
    }

    /** 【v3.0·机主令「大图弹窗底部【下载】保存到手机真实相册」】base64 图片写入系统相册：
     *  API 29+ MediaStore.Images（免权限，相册 App 即刻可见）；28- 直写公共 Pictures
     *  目录（WRITE_EXTERNAL_STORAGE 已声明 maxSdkVersion=28）。
     *  Web 侧传 dataURL 或纯 base64（带 data: 前缀自动剥），mime 缺省 image/png。
     *  → {ok, path} / {ok:false, reason}，完成后系统 Toast 告知已存相册。 */
    @PluginMethod
    public void saveImageToAlbum(PluginCall call) {
        final String base64Raw = call.getString("base64", "");
        final String nameRaw = call.getString("filename", "");
        final String mimeRaw = call.getString("mime", "image/png");
        final PluginCall fcall = call;
        if (base64Raw == null || base64Raw.isEmpty()) {
            call.reject("缺少 base64 参数");
            return;
        }
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                Context ctx = getContext();
                byte[] raw;
                String mime = mimeRaw == null || mimeRaw.isEmpty() ? "image/png" : mimeRaw;
                try {
                    String b64 = base64Raw;
                    int comma = base64Raw.indexOf(',');
                    if (base64Raw.startsWith("data:") && comma > 0) {
                        b64 = base64Raw.substring(comma + 1);
                        int semi = base64Raw.indexOf(';');
                        if (semi > 5) mime = base64Raw.substring(5, semi);
                    }
                    raw = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
                } catch (Throwable t) {
                    ret.put("ok", false);
                    ret.put("reason", "bad-base64");
                    fcall.resolve(ret);
                    return;
                }
                String ext = "image/jpeg".equals(mime) ? ".jpg" : "image/webp".equals(mime) ? ".webp" : ".png";
                String name = (nameRaw == null || nameRaw.trim().isEmpty()
                        ? "Cove-" + System.currentTimeMillis()
                        : nameRaw.trim().replaceAll("[\\\\/:*?\"<>|\\s]", "_"));
                if (!name.toLowerCase().endsWith(ext)) name = name + ext;
                final String shownName = name; // lambda 引用需 effectively final
                if (Build.VERSION.SDK_INT >= 29) {
                    android.content.ContentValues cv = new android.content.ContentValues();
                    cv.put(MediaStore.Images.Media.DISPLAY_NAME, name);
                    cv.put(MediaStore.Images.Media.MIME_TYPE, mime);
                    cv.put(MediaStore.Images.Media.IS_PENDING, 1);
                    Uri uri = ctx.getContentResolver().insert(
                            MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) throw new IllegalStateException("insert-failed");
                    try (java.io.OutputStream os = ctx.getContentResolver().openOutputStream(uri)) {
                        if (os == null) throw new IllegalStateException("open-failed");
                        os.write(raw);
                        os.flush();
                    }
                    android.content.ContentValues done = new android.content.ContentValues();
                    done.put(MediaStore.Images.Media.IS_PENDING, 0);
                    ctx.getContentResolver().update(uri, done, null, null);
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES);
                    if (!dir.exists()) dir.mkdirs();
                    try (java.io.FileOutputStream fos = new java.io.FileOutputStream(new File(dir, name))) {
                        fos.write(raw);
                        fos.flush();
                    }
                }
                ret.put("ok", true);
                ret.put("path", "Pictures/" + shownName);
                fcall.resolve(ret);
                try {
                    final Context appCtx = ctx.getApplicationContext();
                    new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> {
                        try {
                            android.widget.Toast.makeText(appCtx,
                                    "已保存到相册：" + shownName, android.widget.Toast.LENGTH_LONG).show();
                        } catch (Throwable ignored) {
                        }
                    });
                } catch (Throwable ignored) {
                }
            } catch (Throwable t) {
                ret.put("ok", false);
                ret.put("reason", t.getMessage() == null ? "save-failed" : t.getMessage());
                fcall.resolve(ret);
            }
        }, "save-img").start();
    }

    /**
     * APP 内下载 APK 并调起安装（v2.4.3 机主需求「更新 APP 在 APP 里面下载安装」）：
     * ① 检查 canRequestPackageInstalls（Android 8+ 「安装未知应用」授权）——未授权跳
     *    系统授权页并回 needPermission（JS 提示机主允许后重试）；
     * ② 已授权 → 系统 DownloadManager 后台下载（通知栏进度条），轮询完成 →
     *    FileProvider content:// URI 调起包安装器（REQUEST_INSTALL_PACKAGES 已声明）。
     * v2.4.4：记下 enqueue 的下载 id + 起始时间 → queryLastApkDownload 可查真实进度
     * （网页侧进度弹窗用；页面刷新后凭时间窗内最近一次下载继续查）。
     */
    /** 最近一次 APP 内 APK 下载（downloadAndInstallApk enqueue 后写入；静态跨页面存活） */
    private static volatile long lastDlId = -1L;
    private static volatile long lastDlAt = 0L;

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        final String url = call.getString("url", "");
        if (url == null || !url.startsWith("http")) {
            call.reject("缺少 url 参数（http/https 开头）");
            return;
        }
        try {
            Context ctx = getContext();
            if (!ctx.getPackageManager().canRequestPackageInstalls()) {
                // 未授权「安装未知应用」：跳本 APP 授权页，JS 提示机主允许后重试
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + ctx.getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("needPermission", true);
                call.resolve(ret);
                return;
            }
            final String name = "AI-Phone-Update-" + System.currentTimeMillis() + ".apk";
            // v2.4.45（机主令「下载状态卡死/任务叠加」根修）：发起新下载前先杀掉上一个还在
            // 跑的 DownloadManager 任务（dm.remove：取消下载 + 删半截文件）——旧版重试/再点
            // 更新会叠加多条系统下载任务（互相抢带宽 + 旧任务完成时弹田安装框），而且上一个
            // 卡死任务永远不释放；只清文件不取消任务是不够的。
            android.app.DownloadManager dm = (android.app.DownloadManager)
                    ctx.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) throw new IllegalStateException("no-download-manager");
            try {
                if (lastDlId != 0 && System.currentTimeMillis() - lastDlAt < 30 * 60_000L) {
                    dm.remove(lastDlId); // 取消旧任务 + 删它的半截文件（幂等：已完成/不存在也不报错）
                }
            } catch (Throwable ignored) {
                // 旧任务杀不掉不阻断新下载
            }
            // v2.4.43（机主令「不清理旧安装包」根修）：发起新下载前把 Download 目录里所有
            // 历史残留的更新包（AI-Phone-Update-*.apk / AI-Phone.apk）全部静默删掉，只保留
            // 即将下载的这一个（keepName = 本包名）——调用系统 Installer 前目录里永远只有最新包
            cleanupUpdateApks(ctx, name);
            android.app.DownloadManager.Request req = new android.app.DownloadManager.Request(Uri.parse(url));
            req.setTitle("Cove 更新包");
            req.setDescription("下载完成后自动弹出安装");
            req.setMimeType("application/vnd.android.package-archive");
            req.setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            final long id = dm.enqueue(req);
            lastDlId = id;
            lastDlAt = System.currentTimeMillis();
            final Context appCtx = ctx.getApplicationContext();
            new Thread(() -> {
                try {
                    boolean done = false;
                    for (int i = 0; i < 600 && !done; i++) {
                        Thread.sleep(1000L);
                        try (Cursor c = dm.query(
                                new android.app.DownloadManager.Query().setFilterById(id))) {
                            if (c != null && c.moveToFirst()) {
                                int status = c.getInt(c.getColumnIndex(
                                        android.app.DownloadManager.COLUMN_STATUS));
                                if (status == android.app.DownloadManager.STATUS_SUCCESSFUL) done = true;
                                else if (status == android.app.DownloadManager.STATUS_FAILED) {
                                    // v2.4.43：下载失败/被取消 → 半截临时 APK 立即删除（File.delete），
                                    // 不给存储留垃圾
                                    try {
                                        File partial = new File(Environment.getExternalStoragePublicDirectory(
                                                Environment.DIRECTORY_DOWNLOADS), name);
                                        if (partial.exists()) {
                                            //noinspection ResultOfMethodCallIgnored
                                            partial.delete();
                                        }
                                    } catch (Throwable ignored) {
                                    }
                                    return;
                                }
                            }
                        }
                    }
                    if (!done) return;
                    File apk = new File(Environment.getExternalStoragePublicDirectory(
                            Environment.DIRECTORY_DOWNLOADS), name);
                    if (!apk.exists()) return;
                    Uri uri = androidx.core.content.FileProvider.getUriForFile(appCtx,
                            appCtx.getPackageName() + ".fileprovider", apk);
                    Intent install = new Intent(Intent.ACTION_VIEW);
                    install.setDataAndType(uri, "application/vnd.android.package-archive");
                    install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    appCtx.startActivity(install);
                    // v2.4.43：安装框弹出后包文件仍是 Installer 要读的活体，不能立刻删——
                    // 删除时机交给「覆盖安装完成」（BootReceiver MY_PACKAGE_REPLACED 里的
                    // cleanupUpdateApks）与下一次 App 启动的启动清理，两条路径必命中其一
                } catch (Throwable ignored) {
                    // 安装链路绝不 crash（文件已在 Download 目录，机主可手动点装）
                }
            }, "apk-install").start();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("downloading", true);
            ret.put("dlId", id);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "start-failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * v2.4.4 查询 APP 内 APK 下载进度 queryLastApkDownload()：
     * → {status: "running"|"succeeded"|"failed"|"none", bytesSoFar, totalBytes}
     * 网页侧进度弹窗每秒轮询（downloadAndInstallApk 成功启动后）；跨页面刷新仍可查
     * （静态 id + 30 分钟时间窗内有效；超过即 none，弹窗自行收口）。
     */
    @PluginMethod
    public void queryLastApkDownload(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            final long id = lastDlId;
            if (id < 0 || System.currentTimeMillis() - lastDlAt > 30 * 60_000L) {
                ret.put("status", "none");
                ret.put("bytesSoFar", 0L);
                ret.put("totalBytes", 0L);
                call.resolve(ret);
                return;
            }
            android.app.DownloadManager dm = (android.app.DownloadManager)
                    getContext().getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) throw new IllegalStateException("no-download-manager");
            try (Cursor c = dm.query(new android.app.DownloadManager.Query().setFilterById(id))) {
                if (c == null || !c.moveToFirst()) {
                    // 记录被系统清掉（罕见）：按已完结处理，网页侧停止轮询
                    ret.put("status", "none");
                    ret.put("bytesSoFar", 0L);
                    ret.put("totalBytes", 0L);
                    call.resolve(ret);
                    return;
                }
                int status = c.getInt(c.getColumnIndex(android.app.DownloadManager.COLUMN_STATUS));
                long soFar = c.getLong(c.getColumnIndex(
                        android.app.DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                long total = c.getLong(c.getColumnIndex(
                        android.app.DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                if (status == android.app.DownloadManager.STATUS_SUCCESSFUL) {
                    ret.put("status", "succeeded");
                } else if (status == android.app.DownloadManager.STATUS_FAILED
                        || status == android.app.DownloadManager.STATUS_PAUSED) {
                    ret.put("status", "failed");
                } else {
                    ret.put("status", "running");
                }
                ret.put("bytesSoFar", soFar);
                ret.put("totalBytes", total);
            }
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("status", "none");
            ret.put("bytesSoFar", 0L);
            ret.put("totalBytes", 0L);
            ret.put("reason", t.getMessage() == null ? "query-failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    // ================= v2.1.0 修改系统设置（WRITE_SETTINGS：亮度/铃声）+ 常驻守护 + 开机自启 =================

    /** 修改系统设置权限状态（Settings.System.canWrite；WRITE_SETTINGS 特殊权限经系统开关页授予） */
    @PluginMethod
    public void writeSettingsPermission(PluginCall call) {
        boolean granted = Settings.System.canWrite(getContext());
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("canAsk", true); // 特殊权限：随时可跳系统开关页
        call.resolve(ret);
    }

    /** 跳系统「可修改系统设置」开关页（本 APP 条目深链直达） */
    @PluginMethod
    public void openWriteSettings(PluginCall call) {
        try {
            Context ctx = getContext();
            Intent i = new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS,
                    Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开系统设置：" + e.getMessage());
        }
    }

    /**
     * 读当前屏幕亮度 getBrightness() → {ok, percent(1-100), auto(自动亮度开)}。
     * 统一按「修改系统设置」权限门控（权限没开时给一致的降级口径引导开启）。
     */
    @PluginMethod
    public void getBrightness(PluginCall call) {
        try {
            if (!Settings.System.canWrite(getContext())) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no-write-settings");
                call.resolve(ret);
                return;
            }
            int mode = Settings.System.getInt(getContext().getContentResolver(),
                    Settings.System.SCREEN_BRIGHTNESS_MODE, 0);
            int raw = Settings.System.getInt(getContext().getContentResolver(),
                    Settings.System.SCREEN_BRIGHTNESS, 128);
            int percent = Math.max(1, Math.min(100, Math.round(raw * 100f / 255f)));
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("percent", percent);
            ret.put("auto", mode == Settings.System.SCREEN_BRIGHTNESS_MODE_AUTOMATIC);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "read-failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * 调屏幕亮度 setBrightness({percent:1-100})：先切手动亮度模式（自动模式下系统会盖掉
     * 手动值）再写 SCREEN_BRIGHTNESS（2-255 钳制，防全黑）。需「修改系统设置」权限。
     */
    @PluginMethod
    public void setBrightness(PluginCall call) {
        try {
            if (!Settings.System.canWrite(getContext())) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no-write-settings");
                call.resolve(ret);
                return;
            }
            int percent = 50;
            try {
                percent = call.getInt("percent", 50);
            } catch (Throwable ignored) {
            }
            percent = Math.max(1, Math.min(100, percent));
            int raw = Math.max(2, Math.min(255, Math.round(percent * 255f / 100f)));
            // 自动亮度 → 手动（个别 ROM 拒绝时仍尝试直接写亮度值）
            try {
                Settings.System.putInt(getContext().getContentResolver(),
                        Settings.System.SCREEN_BRIGHTNESS_MODE,
                        Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL);
            } catch (Throwable ignored) {
            }
            boolean ok = Settings.System.putInt(getContext().getContentResolver(),
                    Settings.System.SCREEN_BRIGHTNESS, raw);
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            if (ok) ret.put("percent", percent);
            else ret.put("reason", "write-failed");
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "write-failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    /**
     * 设置铃声模式 setRingerMode({mode: silent|vibrate|normal})：
     * 优先 AudioManager.setRingerMode（Android 24+ 静音需「勿扰/通知策略访问」，部分 ROM 才放开）；
     * 校验未生效 → 降级 setStreamVolume(STREAM_RING)（静音=零铃声量、正常=六成音量恢复；
     * vibrate 无音量等价物只能走 ringerMode）。
     */
    @PluginMethod
    public void setRingerMode(PluginCall call) {
        String mode = "normal";
        try {
            mode = call.getString("mode", "normal");
        } catch (Throwable ignored) {
        }
        if (mode == null) mode = "normal";
        mode = mode.trim().toLowerCase(Locale.ROOT);
        if (!mode.equals("silent") && !mode.equals("vibrate") && !mode.equals("normal")) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", "bad-mode");
            call.resolve(ret);
            return;
        }
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am == null) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("reason", "no-audio-manager");
                call.resolve(ret);
                return;
            }
            int target = mode.equals("silent") ? AudioManager.RINGER_MODE_SILENT
                    : mode.equals("vibrate") ? AudioManager.RINGER_MODE_VIBRATE
                    : AudioManager.RINGER_MODE_NORMAL;
            String via = "ringer-mode";
            boolean ok = false;
            try {
                am.setRingerMode(target);
                ok = am.getRingerMode() == target;
            } catch (Throwable ignored) {
                ok = false;
            }
            if (!ok && !mode.equals("vibrate")) {
                int max = am.getStreamMaxVolume(AudioManager.STREAM_RING);
                int v = mode.equals("silent") ? 0 : Math.max(1, Math.round(max * 0.6f));
                try {
                    am.setStreamVolume(AudioManager.STREAM_RING, v, 0);
                    via = "ring-volume";
                    ok = true;
                } catch (Throwable ignored) {
                    ok = false;
                }
            }
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            if (ok) {
                ret.put("mode", mode);
                ret.put("via", via);
            } else {
                ret.put("reason", "set-failed");
            }
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("reason", t.getMessage() == null ? "set-failed" : t.getMessage());
            call.resolve(ret);
        }
    }

    // ---------------- 常驻守护（前台服务）+ 开机自启动 ----------------

    /** 开启常驻守护（拉起 KeepAliveService「Cove 正在守候」前台服务 + 记自启开关） */
    @PluginMethod
    public void keepAliveStart(PluginCall call) {
        String fail = KeepAliveService.start(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", fail == null);
        if (fail != null) ret.put("reason", fail);
        call.resolve(ret);
    }

    /** 关闭常驻守护（停服务 + 清自启开关，BootReceiver 不再自启） */
    @PluginMethod
    public void keepAliveStop(PluginCall call) {
        KeepAliveService.stop(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    /** 守护状态快照：{running(服务存活), enabled(开机自启开关), bootPerm(RECEIVE_BOOT_COMPLETED 已授予)} */
    @PluginMethod
    public void keepAliveStatus(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("running", KeepAliveService.isRunning());
        ret.put("enabled", KeepAliveService.isEnabled(ctx));
        ret.put("bootPerm", bootPermGranted(ctx));
        call.resolve(ret);
    }

    /** 开机自启动权限状态：granted=RECEIVE_BOOT_COMPLETED（普通权限安装即授予）；
     *  enabled=常驻守护开关（BootReceiver 只在 enabled 时拉起服务）。
     *  国产 ROM 的自启动管理在 ROM 侧，需用户在系统设置里手动允许。 */
    @PluginMethod
    public void bootAutoStartStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", bootPermGranted(getContext()));
        ret.put("enabled", KeepAliveService.isEnabled(getContext()));
        ret.put("canAsk", true);
        call.resolve(ret);
    }

    private boolean bootPermGranted(Context ctx) {
        try {
            return ctx.getPackageManager().checkPermission(
                    "android.permission.RECEIVE_BOOT_COMPLETED", ctx.getPackageName())
                    == PackageManager.PERMISSION_GRANTED;
        } catch (Throwable t) {
            return false;
        }
    }

    // ================= 屏幕抓帧（MediaProjection 备选通道） =================

    @PluginMethod
    public void requestScreenCapture(PluginCall call) {
        try {
            android.media.projection.MediaProjectionManager mpm =
                    (android.media.projection.MediaProjectionManager) getContext()
                            .getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            Intent intent = mpm.createScreenCaptureIntent();
            pendingCaptureCall = call;
            startActivityForResult(call, intent, REQ_SCREEN_CAPTURE);
        } catch (Exception e) {
            call.reject("无法发起屏幕捕获：" + e.getMessage());
        }
    }

    @PluginMethod
    public void grabScreenFrame(PluginCall call) {
        ScreenCaptureService svc = ScreenCaptureService.instance;
        if (svc == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needSession", true);
            call.resolve(ret);
            return;
        }
        new Thread(() -> {
            try {
                String dataUrl = svc.grabFrameDataUrl();
                JSObject ret = new JSObject();
                if (dataUrl != null) {
                    ret.put("ok", true);
                    ret.put("frame", dataUrl);
                    call.resolve(ret);
                } else {
                    ret.put("ok", false);
                    call.resolve(ret);
                }
            } catch (Exception e) {
                call.reject("抓帧失败：" + e.getMessage());
            }
        }, "grab-frame").start();
    }

    @PluginMethod
    public void stopScreenCapture(PluginCall call) {
        ScreenCaptureService.stopCapture();
        call.resolve();
    }

    /** 音量键翻页直通开关（阅读 App 进/出阅读器与开关联动时同步） */
    @PluginMethod
    public void setVolumeKeyTurn(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled"));
        MainActivity.volumeKeyTurn = enabled;
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @Override
    protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
        super.handleOnActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_SCREEN_CAPTURE) {
            PluginCall call = pendingCaptureCall;
            pendingCaptureCall = null;
            if (call == null) return;
            JSObject ret = new JSObject();
            if (resultCode == Activity.RESULT_OK && data != null) {
                Intent svc = new Intent(getContext(), ScreenCaptureService.class);
                svc.putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, resultCode);
                svc.putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, data);
                if (Build.VERSION.SDK_INT >= 26) {
                    getContext().startForegroundService(svc);
                } else {
                    getContext().startService(svc);
                }
                ret.put("ok", true);
            } else {
                ret.put("ok", false);
                ret.put("canceled", true);
            }
            call.resolve(ret);
        }
    }
}
