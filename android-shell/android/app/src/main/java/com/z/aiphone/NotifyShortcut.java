package com.z.aiphone;

import android.app.Notification;
import android.app.Person;
import android.content.Context;
import android.content.Intent;
import android.content.LocusId;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.os.Build;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * v2.5.12（通知头像+消息条数根修）：Android 11+（API 30+）对话通知 + longLived 动态 Shortcut。
 *
 * 机主规格：
 * - 通知按【人】分组——同一 AI 角色的通知归成同一会话，锁屏/横幅按人显示角色头像
 *   （Person.setKey(roleKey) + setName(角色名) + setIcon(Icon.createWithBitmap(头像))）；
 * - Notification.MessagingStyle 携带最新一条消息（Person + 文本 + 时间戳），与既有
 *   title/text 口径并存（contentTitle/contentText 由调用方照常设置，heads-up 展示不受影响）；
 * - ShortcutManager.pushDynamicShortcut 维护 longLived 动态 Shortcut（setId(roleKey) +
 *   setShortLabel/setLongLabel(角色名) + setIcon(头像位图) + setLocusId + setIntent——
 *   复用通知点击直达 MainActivity 的 Intent）：头像缓存进系统由系统管理（跨重启仍在），
 *   通知 builder 再 setShortcutId(roleKey) + setLocusId——Bubble/锁屏「按人」显示的根基；
 * - 头像/角色名变化：每次发通知时按「名字+头像 src 稳定键」签名比对，变化即重推 Shortcut
 *   （NotifyAvatars.prefetch 落盘的同一份头像位图直接进 Shortcut——系统侧长期缓存）。
 *
 * minSdk 24 兼容：API < 30 全部跳过（applyConversation 返回 false，调用方回落既有
 * BigTextStyle 路径——v2.4.30 一消息一弹窗口径完全不变）。minSdk 见 variables.gradle。
 *
 * 线程约定：applyConversation 在通知构建线程（BgNotifyPoller 轮询线程 /
 * NativePerceptionPlugin NOTIFY_POOL 单线程池）同步调用——纯本地 ShortcutManager/Bitmap
 * 操作，零网络（头像位图由调用方从 NotifyAvatars 本地缓存取好传入）。
 */
public final class NotifyShortcut {

    /** 每个角色最近一次推送的 Shortcut 签名（roleKey → 名字+头像 src 键）：没变不重推 */
    private static final Map<String, String> LAST_SIG = new ConcurrentHashMap<>();
    /** 签名表上限（防无限膨胀；超限整组清空——下一条通知重推一遍即可，无正确性影响） */
    private static final int SIG_MAX = 64;

    private NotifyShortcut() {
    }

    /**
     * 给通知构建器套上「对话口径」（仅 API 30+）：
     * ① 确保 longLived 动态 Shortcut 存在且带最新头像（pushShortcut）；
     * ② Person + MessagingStyle（最新一条消息）；
     * ③ setShortcutId(roleKey) + setLocusId（通知按人分组 / 支持 Bubble）。
     * 任何一步失败返回 false（调用方回落 BigTextStyle 原口径继续弹——绝不因 Shortcut
     * 体系异常丢通知）；API < 30 直接返回 false。
     *
     * @param roleKey      角色稳定键（BgNotifyPoller 的会话键 / localNotify target 的 contactId/groupId）
     * @param name         角色名（通知标题口径）
     * @param avatar       头像位图（NotifyAvatars 本地缓存取的；null 则 Shortcut 不带图标）
     * @param avatarSrc    头像原始 src（仅用于变更签名比对，md5 稳定键——见 NotifyAvatars.keyOf）
     * @param text         本条消息文本
     * @param launchIntent 点击直达 Intent（与通知 contentPi 同一 Intent——MainActivity + extras）
     */
    public static boolean applyConversation(
            Context ctx, Notification.Builder b, String roleKey, String name,
            Bitmap avatar, String avatarSrc, String text, Intent launchIntent) {
        if (ctx == null || b == null || roleKey == null || roleKey.trim().isEmpty()) return false;
        if (Build.VERSION.SDK_INT < 30) return false; // minSdk 24：API<30 走原 BigTextStyle 路径
        try {
            String nm = (name == null || name.trim().isEmpty()) ? "TA" : name.trim();
            // ① longLived 动态 Shortcut（头像进系统缓存；名字/头像变更即重推）
            pushShortcut(ctx, roleKey, nm, avatar, avatarSrc, launchIntent);
            // ② Person + MessagingStyle（消息发送者=该 AI 角色，Person 键=roleKey）
            Person.Builder pb = new Person.Builder()
                    .setKey(roleKey)
                    .setName(nm)
                    .setBot(false);
            if (avatar != null) pb.setIcon(Icon.createWithBitmap(avatar));
            Person person = pb.build();
            Notification.MessagingStyle style = new Notification.MessagingStyle(person);
            style.addMessage(new Notification.MessagingStyle.Message(
                    text == null ? "" : text, System.currentTimeMillis(), person));
            b.setStyle(style);
            // ③ 按人分组：同 roleKey 通知归同一会话（锁屏按人显示头像；Bubble 可用）
            b.setShortcutId(roleKey);
            b.setLocusId(new LocusId(roleKey));
            return true;
        } catch (Throwable t) {
            return false; // Shortcut/Person 体系任何异常：回落调用方 BigTextStyle 原口径
        }
    }

    /**
     * 创建/更新 longLived 动态 Shortcut（API 30+）。pushDynamicShortcut：不存在则新增、
     * 已存在则原位更新；动态 Shortcut 超限时系统自动淘汰最旧的（异常也整体静默兜住）。
     * 签名（名字+头像 src 键）未变不重推——连发多条时只有第一条会触发 Shortcut 更新。
     */
    private static void pushShortcut(
            Context ctx, String roleKey, String name, Bitmap avatar, String avatarSrc, Intent launchIntent) {
        try {
            String avatarSig = "";
            try {
                if (avatarSrc != null && !avatarSrc.trim().isEmpty()) {
                    avatarSig = NotifyAvatars.keyOf(avatarSrc);
                }
            } catch (Throwable ignored) {
            }
            String sig = name + '\u0001' + avatarSig;
            if (sig.equals(LAST_SIG.get(roleKey))) return; // 名字/头像没变：不重推
            ShortcutManager sm = ctx.getSystemService(ShortcutManager.class);
            if (sm == null) return;
            ShortcutInfo.Builder sib = new ShortcutInfo.Builder(ctx, roleKey)
                    .setShortLabel(name)
                    .setLongLabel(name)
                    .setLongLived(true)
                    .setLocusId(new LocusId(roleKey));
            if (avatar != null) sib.setIcon(Icon.createWithBitmap(avatar));
            if (launchIntent != null) sib.setIntent(launchIntent);
            sm.pushDynamicShortcut(sib.build());
            if (LAST_SIG.size() > SIG_MAX) LAST_SIG.clear();
            LAST_SIG.put(roleKey, sig);
        } catch (Throwable ignored) {
            // Shortcut 推送失败（ROM 无 launcher 支持/超限等）：通知仍按 Person/MessagingStyle 弹
        }
    }
}
