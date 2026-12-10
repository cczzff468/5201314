package com.z.aiphone;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;

import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * v14 系统噪声包判定器（机主令「全局搜索/系统导航不该算打开的 App + 打开 QQ 反而不显示」根修）。
 *
 * 病灶：各国产 ROM 的桌面搜索层（全局搜索）、系统导航/手势层、负一屏等系统组件
 * 会在每次回到桌面/切后台时发 TYPE_WINDOW_STATE_CHANGED + UsageStats RESUMED 事件，
 * 而感知链路此前只排除「默认桌面包名」一个——「全局搜索」「系统导航」这类系统层
 * 就被当成「机主打开的 App」刷进感知流，回一次桌面报一次；更糟的是 QQ 冷启动
 * 过渡期，桌面/搜索层的窗口事件会把待验证的 QQ 候选顶掉（候选替换逻辑无差别），
 * 350ms 后校验「活跃窗口≠候选」判幽灵丢弃——「打开 QQ 不显示」的直接根因之一。
 *
 * 判定口径（四级，逐级从严）：
 * ① 硬模式：包名即知是系统层的（systemui / 输入法 / 锁屏 / 安装器 / 启动过渡层 /
 *    各 ROM 桌面 launcher 子串）——免 PackageManager，零开销；
 * ② 默认桌面（系统实时解析 CATEGORY_HOME）：回桌面不算「打开应用」；
 * ③ 本应用自身（com.z.aiphone）：机主跟 AI 聊天不算「打开别的应用」；
 * ④ 应用抽屉里没有启动入口（getLaunchIntentForPackage == null）：不是机主能
 *    「打开」的应用（系统搜索层/导航层/内部组件绝大多数在此被拦）；
 * ⑤ 系统应用（FLAG_SYSTEM）+ 显示名是系统功能层（搜索/导航/助理/负一屏）：
 *    某些 ROM 的全局搜索可以从桌面下拉唤起但确实没有抽屉图标之外的场景
 *    ——按「应用名」判定（任何 ROM 的中文/英文命名都命中），比包名模式可靠，
 *    且不误伤真正的用户应用（百度 com.baidu.searchbox 非系统应用，不受影响）。
 *    v15 追加（机主实测仍见「超级截屏/智慧桌面」气泡）：截屏/录屏层（各 ROM 的
 *    超级截屏/屏幕录制窗）+ 桌面类层（智慧桌面/智能桌面——负一屏/桌面附属组件，
 *    名里带「桌面」的独立系统组件都是桌面层，不是机主主动打开的 App）。
 *
 * 结果进程级缓存（ConcurrentHashMap）——PackageManager 查询是 binder IPC，
 * 前台切换事件频率低，首查毫秒级、后续缓存命中零开销。
 * 判定异常一律按「真应用」处理（不误杀）；拿不到包名的（null/空）按噪声处理。
 */
public final class SysNoise {

    private SysNoise() {
    }

    /** 噪声判定缓存（pkg 小写 → verdict；进程级，前台包名种类有限，无需淘汰） */
    private static final Map<String, Boolean> CACHE = new ConcurrentHashMap<>();
    /** 已解析的默认桌面包名（null = 未解析；空串 = 解析失败不排除） */
    private static volatile String launcherPkg;
    private static volatile boolean launcherResolved = false;
    /** 本应用自身包名（懒解析一次） */
    private static volatile String selfPkg;

    /** 是否系统噪声包（桌面/系统搜索层/系统导航层/输入法等——不算「机主打开的 App」） */
    public static boolean isNoise(Context ctx, String pkg) {
        try {
            if (pkg == null) return true;
            String p = pkg.trim();
            if (p.isEmpty()) return true;
            String key = p.toLowerCase(Locale.ROOT);
            Boolean hit = CACHE.get(key);
            if (hit != null) return hit;
            boolean v = compute(ctx, p, key);
            CACHE.put(key, v);
            return v;
        } catch (Throwable t) {
            return false; // 判不了当真应用（宁漏报不误杀）
        }
    }

    private static boolean compute(Context ctx, String pkg, String key) {
        // ① 硬模式（包名即知系统层，零 PackageManager 开销）
        if (key.startsWith("com.android.systemui")
                || key.equals("android")
                || key.contains("inputmethod")
                || key.contains("keyguard")
                || key.contains("packageinstaller")
                || key.contains("permissioncontroller")
                || key.contains("splashscreen")          // Android 12+ 启动过渡层
                || key.contains("wallpaper")
                || key.contains("incallui")
                || key.contains("launcher")              // 各 ROM 桌面（com.miui.home 走②）
                || key.contains("screenshot")            // v15 各 ROM 截屏层（超级截屏窗）
                || key.contains("screenrecord")          // v15 屏幕录制层
                || key.contains("screencapture")) {       // v15 截屏捕获层
            return true;
        }
        // ② 默认桌面（系统实时解析；com.miui.home / com.huawei.android.launcher 等都命中）
        String lp = resolvedLauncher(ctx);
        if (lp != null && !lp.isEmpty() && key.equals(lp.toLowerCase(Locale.ROOT))) {
            return true;
        }
        // ③ 本应用自身
        if (selfPkg == null) {
            try {
                selfPkg = ctx.getPackageName();
            } catch (Throwable t) {
                selfPkg = "";
            }
        }
        if (selfPkg != null && !selfPkg.isEmpty() && key.equals(selfPkg.toLowerCase(Locale.ROOT))) {
            return true;
        }
        PackageManager pm = ctx.getPackageManager();
        // ④ 抽屉里没有启动入口 → 系统内部组件（各 ROM 全局搜索层/导航层/系统弹层多在此被拦）
        boolean launchable;
        try {
            launchable = pm.getLaunchIntentForPackage(pkg) != null;
        } catch (Throwable t) {
            launchable = false; // 查询失败 = 包不存在于本机（系统内部包）→ 噪声
        }
        if (!launchable) return true;
        // ⑤ 系统应用 + 显示名是系统功能层（全局搜索/系统导航/智能助理/负一屏——按名判定全 ROM 通杀）
        try {
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            boolean systemApp = (ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0
                    || (ai.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0;
            if (systemApp) {
                CharSequence labelCs = pm.getApplicationLabel(ai);
                String label = labelCs == null ? "" : labelCs.toString();
                String l = label.toLowerCase(Locale.ROOT);
                if (label.contains("搜索") || label.contains("导航") || label.contains("助理")
                        || label.contains("负一屏")
                        // v15（机主实测仍见「超级截屏/智慧桌面」气泡）：截屏/录屏层 + 桌面类层
                        || label.contains("截屏") || label.contains("录屏")
                        || label.contains("桌面")
                        || l.contains("search") || l.contains("navigation") || l.contains("assistant")
                        || l.contains("screenshot") || l.contains("screen record")
                        || l.contains("screenrecord")) {
                    return true;
                }
            }
        } catch (Throwable ignored) {
            // 拿不到应用信息的系统内部包已在 ④ 被拦，这里静默
        }
        return false;
    }

    /**
     * v15 桌面层判定（OpenSessionGate.onLauncher 的口径）：包名含 launcher 子串，
     * 或就是当前默认桌面（resolveActivity(CATEGORY_HOME) 实时解析，含各 ROM 自家桌面
     * com.miui.home / com.huawei.android.launcher 等）——回主屏幕 = 结束打开会话。
     * 与 isNoise ①② 同源，但独立成方法供会话闸单独调用（非桌面的系统层不关会话）。
     */
    public static boolean isLauncher(Context ctx, String pkg) {
        try {
            if (pkg == null) return false;
            String key = pkg.trim().toLowerCase(Locale.ROOT);
            if (key.isEmpty()) return false;
            if (key.contains("launcher")) return true;
            String lp = resolvedLauncher(ctx);
            return lp != null && !lp.isEmpty() && key.equals(lp.toLowerCase(Locale.ROOT));
        } catch (Throwable t) {
            return false; // 判不了不当桌面（不误关会话）
        }
    }

    /** 默认桌面包名（解析一次缓存；失败缓存空串 = 不排除，行为等同旧版） */
    private static String resolvedLauncher(Context ctx) {
        if (!launcherResolved) {
            try {
                Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
                ResolveInfo ri = ctx.getPackageManager()
                        .resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY);
                launcherPkg = (ri != null && ri.activityInfo != null) ? ri.activityInfo.packageName : "";
            } catch (Throwable t) {
                launcherPkg = "";
            }
            launcherResolved = true;
        }
        return launcherPkg;
    }
}
