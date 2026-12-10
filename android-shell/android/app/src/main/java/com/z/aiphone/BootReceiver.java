package com.z.aiphone;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 开机自启动接收器（v2.1.0）：手机重启后把 Cove 的守护能力自动拉回后台。
 *
 * 【开机清单】
 *  ① 常驻守护前台服务（KeepAliveService「Cove 正在守候」）——用户在
 *     设置 › 权限给予 › 常驻守护 开启过才拉起（开关持久化在 keepalive/enabled）；
 *  ② 重梳重启前还活跃的吃醋锁（LockOverlayService.rearmFromPrefs）——锁状态
 *     持久化在 jealousy_guard 里，重启前没到期/锁到哄好的锁重新武装遮罩，
 *     不重启手机就解锁不了的事不会发生。
 *
 * 【权限】RECEIVE_BOOT_COMPLETED（普通权限，安装即授予）；国产 ROM
 * （MIUI/EMUI/ColorOS…）需用户在系统设置里额外允许本应用「自启动」。
 * 接收器逻辑全部 try/catch 静默：开机场景没有任何 UI 可承载错误。
 */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null) return;
        // 第四十五轮：覆盖安装新 APK 后，桌面图标的别名启用态会被重置回 Manifest 默认
        // （3 号情书字标）——机主每次更新都看到「图标变回默认」。安装完成广播里静默恢复
        // 机主所选图标（不动进程、不弹 HOME，启动器自行刷新）。
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            try {
                MainActivity.restoreIconFromPrefs(ctx);
            } catch (Throwable ignored) {
            }
            // v2.5.13 机主令「常驻守护自动关闭」根修：覆盖安装会整体杀掉旧进程，新进程
            // 只跑本 Receiver——此前这里只恢复图标不重启守护，每次更新 APK 后守护就
            // 静默死了（「常驻守护自动关闭」的直接根源）。这里也尝试拉起守护
            // （Android 12+ 从后台广播起前台服务可能被系统拒绝——try/catch 静默，
            // 能拉起就拉起；起不来还有 App 每次启动（前台时机）的
            // KeepAliveService.ensureRunning 兜底）。
            try {
                KeepAliveService.startFromBoot(ctx);
            } catch (Throwable ignored) {
            }
            // v2.4.43（机主令「下载后不清理旧安装包」根修）：覆盖安装完成 = 刚下载的
            // 更新包已被系统消费完毕，Download 目录里的 AI-Phone-Update-*.apk /
            // AI-Phone.apk 全部彻底无用——静默删干净，本地存储零堆积
            try {
                NativePerceptionPlugin.cleanupUpdateApks(ctx, null);
            } catch (Throwable ignored) {
            }
            return;
        }
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        // ① 常驻守护（用户开启过才拉起）
        try {
            KeepAliveService.startFromBoot(ctx);
        } catch (Throwable ignored) {
            // ROM 拦截/前台服务限制：静默（下次打开 App 手动拉起）
        }
        // ② 重启前还活跃的吃醋锁重梳（未到期/锁到哄好 → 重新武装遮罩锁）
        try {
            LockOverlayService.rearmFromPrefs(ctx);
        } catch (Throwable ignored) {
            // 锁重梳失败：JS 侧下次心跳 detectForcedBreach 自愈重锁兜底
        }
    }
}
