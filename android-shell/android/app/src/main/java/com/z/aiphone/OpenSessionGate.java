package com.z.aiphone;

import java.util.Locale;

/**
 * v15 打开会话闸（机主令「在App里上传图片也算打开 / 返回App又报一遍；想要的是
 * 打开App→返回后台→再点进去才重新显示」根修）。
 *
 * 病灶：v14 只滤了系统层（桌面/搜索/导航），但「真应用内部的子窗口流」仍被当成
 * 独立打开连环上报——机主在 QQ/小红书里点上传 → 系统拉起相册/拍照/文件选择器
 * （另一进程包名）→「我打开了相册」；选完图返回原应用 → 原应用的窗口事件再次
 * 过闸 →「我打开了QQ」又来一遍。感知流被这种过渡窗刷屏，全是无 AI 接话的噪音。
 *
 * 会话语义（与机主期望一比一）：
 * - 「打开了XX」只在【新鲜打开】时播报：从桌面/别的应用切进来（或首次）；
 * - 同一会话内的重进【不重报】：子窗口（选图/拍照/文件）返回原应用、系统弹层
 *   回落，都算同一次会话的延续；
 * - 回桌面 = 结束会话（sessionClosed）——之后【再点进去】同应用才重新播报
 *  （机主原话「返回后台，再点进去才会显示」）；
 * - 换到另一个真应用 = 新会话，立即播报新应用（QQ→小红书 要报小红书）。
 *
 * 双通道接入（单一事实源，Java 侧统一把关）：
 * - a11y 通道（AiAccessibilityService.pendingValidate）：源端接入——子窗口判定
 *   用「前一稳定前台」这一更准的信号（picker 窗出现前 stable 还是真应用 = 宿主
 *   唤起的子窗口），判定后 onChildFlow 刷新宿主在场时间、不动会话；
 * - UsageStats 通道（NativePerceptionPlugin.getAppEvents）：轮询期兜底接入——
 *   a11y 服务未开时是唯一通道；ts 水位线与 a11y 共享，双通道同一次打开天然去重
 *  （晚到的更早事件按 stale 丢弃）。
 *
 * 线程模型：a11y 主线程回调 / 插件桥线程并发调用 → 全部 synchronized(LOCK)。
 * 状态进程级常驻（与感知环形容器同生命周期）；异常一律放行当真打开（宁漏报不误杀）。
 */
public final class OpenSessionGate {

    private OpenSessionGate() {
    }

    /**
     * 子窗口流窗口（毫秒）：真应用前台记录之后多久内出现的选图/拍照/文件窗算作
     * 该应用的子窗口。给得宽（10 分钟）——机主在应用里逛一阵才点上传是常态，
     * UsageStats 兜底通道没有「持续在场」信号，只能靠这个窗口兜；
     * a11y 主通道用 prevStable 精确判定，不受此窗口影响。
     */
    private static final long CHILD_FLOW_MS = 10 * 60_000L;

    private static final Object LOCK = new Object();

    /** 当前已播报的会话应用（null = 进程启动以来还没有播报过） */
    private static String sessionPkg;
    /** 回桌面标记：置 true 后同 pkg 回来要【重新播报】（返回后台再点进去） */
    private static boolean sessionClosed;
    /** 最近一次「真应用前台」包名（含被同会话抑制的重进——代表持续在场） */
    private static String lastRealPkg;
    /** 最近真应用前台时刻（子窗口判定基准） */
    private static long lastRealAt;
    /** 时间水位线：乱序/重放（双通道同一次打开）一律按 stale 丢弃 */
    private static long lastTs;

    /**
     * 真应用前台事件 → 是否播报「打开了XX」。
     * （仅收 SysNoise 已放行的真应用；桌面/系统层事件走 onLauncher。）
     */
    public static boolean onRealForeground(String pkg, long ts) {
        synchronized (LOCK) {
            try {
                if (pkg == null || pkg.isEmpty() || ts <= lastTs) return false;
                lastTs = ts;
                // ① 子窗口流（UsageStats 兜底口径）：选图/拍照/文件窗接在真应用之后、
                //    会话还开着（没回过桌面）→ 宿主的子窗口，不播报、会话不动，
                //    宿主在场时间续上（返回原应用也不会重报）。
                if (isPickerish(pkg) && !sessionClosed
                        && lastRealPkg != null && !lastRealPkg.equals(pkg)
                        && ts - lastRealAt <= CHILD_FLOW_MS) {
                    lastRealAt = ts;
                    return false;
                }
                // ② 同会话重进（子窗口返回/系统弹层回落）：不重报，但刷新在场。
                boolean sameSession = pkg.equals(sessionPkg) && !sessionClosed;
                lastRealPkg = pkg;
                lastRealAt = ts;
                if (sameSession) return false;
                // ③ 新鲜打开：桌面之后 / 别的应用之后 / 首次 —— 播报并接管会话。
                sessionPkg = pkg;
                sessionClosed = false;
                return true;
            } catch (Throwable t) {
                return false; // 状态异常保守跳过（绝不刷屏）
            }
        }
    }

    /** 桌面/回主屏幕事件：结束当前会话（下次同应用进来重新播报） */
    public static void onLauncher(long ts) {
        synchronized (LOCK) {
            try {
                if (ts <= lastTs) return;
                lastTs = ts;
                sessionClosed = true;
            } catch (Throwable ignored) {
            }
        }
    }

    /**
     * a11y 精确子窗口登记（机主在应用里点上传唤起选图/拍照窗）：
     * 宿主仍算「在场」（刷新 lastReal），会话不动——返回宿主不重报。
     */
    public static void onChildFlow(String hostPkg, long ts) {
        synchronized (LOCK) {
            try {
                if (hostPkg == null || hostPkg.isEmpty()) return;
                if (ts > lastTs) lastTs = ts;
                lastRealPkg = hostPkg;
                lastRealAt = ts;
            } catch (Throwable ignored) {
            }
        }
    }

    /**
     * 子窗口候选判定（选图/拍照/文件选择器——真应用上传图片时的过渡窗）：
     * 按包名「段」匹配（com.miui.gallery → gallery 段），比子串更准；
     * 覆盖各 ROM 相册/相机/文件管理 + 系统 DocumentsUI/PhotoPicker/MediaProvider。
     */
    public static boolean isPickerish(String pkg) {
        try {
            if (pkg == null || pkg.isEmpty()) return false;
            String[] segs = pkg.toLowerCase(Locale.ROOT).split("\\.");
            for (String s : segs) {
                if (s.isEmpty()) continue;
                if (s.equals("documentsui") || s.equals("photopicker") || s.equals("photospicker")
                        || s.equals("gallery") || s.equals("gallery3d") || s.equals("photos")
                        || s.startsWith("camera")
                        || s.equals("files") || s.equals("filemanager") || s.equals("myfiles")
                        || s.equals("fileexplorer") || s.equals("picker")
                        || s.equals("media") || s.equals("mediapicker")
                        || s.startsWith("screenshot") || s.startsWith("screenrecord")) {
                    return true;
                }
            }
            return false;
        } catch (Throwable t) {
            return false;
        }
    }
}
