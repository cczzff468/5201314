package com.z.aiphone;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Typeface;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.util.Base64;
import android.util.LruCache;
import android.widget.RemoteViews;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * v2.4.29（第四十八轮）：系统通知大图标（角色头像）解码工具。
 *
 * 机主规格（第四十九轮，推翻 v2.4.29 的合并排版）：
 * 一、AI 每发一条独立的消息，系统就弹一条独立的横幅通知——绝不合并、绝不原地更新
 * 二、v2.4.33 通知图标方向根修（机主规格「左边图标变成我选择的图标，右面显示AI头像」）：
 *  - 小图标（通知卡左上，原 ic_stat_cove 单色气泡）→ 换成【机主设置›APP图标 所选那一枚】
 *    的彩色位图（Icon.createWithBitmap——国产 ROM 通知头部原样渲染彩色位图，不再是被
 *    ROM 随意渲染的灰样式）；解码失败回落 ic_stat_cove。
 *  - 大图标（通知卡右侧）→ 改为【会话角色 AI 头像】（旧版 v2.4.30 把所选 APP 图标放大
 *    图标——方向反了，机主看到右侧是 Cove 图标而不是 TA 的头像）。
 * v2.4.33 抽出 buildMessageNotification 共用构建器（BgNotifyPoller.postHeadsUp 与
 * NativePerceptionPlugin.postLocalNotify 两路同构，图标口径一字不差）。
 *
 * 线程约定：decode()/buildMessageNotification 是同步阻塞（网络/解码），调用方必须在
 * 后台线程调用（BgNotifyPoller 轮询线程 / NativePerceptionPlugin 通知专用单线程池）。
 */
public final class NotifyAvatars {

    /** 头像下载/解码超时 */
    private static final int HTTP_TIMEOUT_MS = 6_000;
    /** 下载字节硬上限（正常头像 dataURL/JPEG 远小于此） */
    private static final int DOWNLOAD_MAX_BYTES = 2 * 1024 * 1024;
    /** 通知大图标足够用的最大边长（再大纯浪费内存） */
    private static final int MAX_DIM = 256;
    /** src 字符长度硬上限：超长 dataURL 直接放弃（防桥参数异常巨串拖垮解码） */
    private static final int SRC_MAX_CHARS = 600_000;
    /** LRU 条目数（头像很小，16 个会话绰绰有余） */
    private static final int CACHE_ENTRIES = 16;

    private static final LruCache<String, Bitmap> CACHE = new LruCache<String, Bitmap>(CACHE_ENTRIES) {
        @Override
        protected void entryRemoved(boolean evicted, String key, Bitmap oldValue, Bitmap newValue) {
            // 被淘汰的位图交给 GC（Bitmap 不主动 recycle，防仍被在途通知引用导致闪烁）
        }
    };

    /** v13 编译修复：v12 登记簿 registerAvatarSource 曾引用本类不存在的 SHOT_EXECUTOR
     *  （那是 AiAccessibilityService 的线程池名）——补本类专用预取线程（单线程串行足量：
     *  聊天页挂载登记 + prefetch 落盘都是轻活，进程级单例）。 */
    private static final java.util.concurrent.ExecutorService REG_PREFETCH_EXECUTOR =
            java.util.concurrent.Executors.newSingleThreadExecutor();

    private NotifyAvatars() {
    }

    /** 同步解码（后台线程调用）：缓存命中直接返回；失败返回 null（调用方跳过大图标） */
    public static Bitmap decode(String src) {
        if (src == null) return null;
        String s = src.trim();
        if (s.isEmpty() || s.length() > SRC_MAX_CHARS) return null;
        String key = keyOf(s);
        Bitmap hit = CACHE.get(key);
        if (hit != null) return hit;
        Bitmap out = null;
        try {
            if (s.startsWith("data:image/")) {
                out = decodeDataUrl(s);
            } else if (s.startsWith("http://") || s.startsWith("https://")) {
                out = download(s);
            }
        } catch (Throwable ignored) {
            out = null; // 任何解码异常：通知不带大图标，绝不影响通知本体
        }
        if (out != null) CACHE.put(key, out);
        return out;
    }

    /** dataURL → Bitmap：定位 "base64," 后解码 + 尺寸压到 MAX_DIM */
    private static Bitmap decodeDataUrl(String s) {
        int comma = s.indexOf(',');
        if (comma <= 0 || comma >= s.length() - 1) return null;
        String b64 = s.startsWith("data:image/", 0) && s.indexOf("base64", 5) >= 0
                ? s.substring(comma + 1)
                : null;
        if (b64 == null) return null;
        byte[] raw = Base64.decode(b64, Base64.DEFAULT);
        return decodeScaled(raw);
    }

    /** http(s) 下载 → Bitmap（6s 超时 / 2MB 上限 / 压到 MAX_DIM） */
    private static Bitmap download(String urlStr) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(HTTP_TIMEOUT_MS);
            conn.setReadTimeout(HTTP_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(true);
            if (conn.getResponseCode() != 200) return null;
            InputStream in = conn.getInputStream();
            if (in == null) return null;
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            while ((n = in.read(chunk)) > 0) {
                buf.write(chunk, 0, n);
                if (buf.size() > DOWNLOAD_MAX_BYTES) {
                    in.close();
                    return null; // 超上限：按坏图处理
                }
            }
            in.close();
            return decodeScaled(buf.toByteArray());
        } catch (Throwable t) {
            return null;
        } finally {
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    /** 字节 → Bitmap（先探尺寸再按需降采样，防大图瞬时占用整块内存） */
    private static Bitmap decodeScaled(byte[] raw) {
        if (raw == null || raw.length == 0) return null;
        BitmapFactory.Options probe = new BitmapFactory.Options();
        probe.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(raw, 0, raw.length, probe);
        if (probe.outWidth <= 0 || probe.outHeight <= 0) return null;
        BitmapFactory.Options opts = new BitmapFactory.Options();
        int maxSide = Math.max(probe.outWidth, probe.outHeight);
        if (maxSide > MAX_DIM) {
            opts.inSampleSize = Math.max(1, Math.round((float) maxSide / MAX_DIM));
        }
        Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length, opts);
        if (bmp == null) return null;
        int w = bmp.getWidth(), h = bmp.getHeight();
        int side = Math.max(w, h);
        if (side > MAX_DIM) {
            float scale = (float) MAX_DIM / side;
            Bitmap scaled = Bitmap.createScaledBitmap(bmp, Math.round(w * scale), Math.round(h * scale), true);
            if (scaled != null && scaled != bmp) bmp.recycle();
            return scaled;
        }
        return bmp;
    }

    /** 稳定短键：src 可能是超长 dataURL，直接当 LRU key 会撑内存——取 md5 前 16 hex。
     *  v2.5.12 改 public：NotifyShortcut 用同一函数算头像变更签名（Shortcut 重推比对用）。 */
    public static String keyOf(String src) {
        try {
            MessageDigest md = MessageDigest.getInstance("MD5");
            byte[] d = md.digest(src.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(16);
            for (int i = 0; i < 8; i++) sb.append(String.format("%02x", d[i]));
            return sb.toString();
        } catch (Throwable t) {
            return String.valueOf(src.hashCode());
        }
    }

    // ================= v2.4.46 本地文件缓存层（机主令「强制本地缓存路径，绝对禁止网络下载」） =================

    /** 头像缓存目录名（App CacheDir 下；系统空间紧张时可被系统回收——回收后回落 monogram） */
    private static final String AVATAR_DIR = "notify-avatars";
    /** 缓存目录条目上限（防无限膨胀；足够装下所有会话头像 + 5 枚 App 图标） */
    private static final int AVATAR_DIR_MAX = 48;

    /** src 稳定键 → Cache 目录里的文件（&lt;md5&gt;.png） */
    private static File avatarFile(Context ctx, String key) {
        File dir = new File(ctx.getCacheDir(), AVATAR_DIR);
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, key + ".png");
    }

    /** 缓存目录超限时删最旧文件（prefetch 落盘后调用；删除失败静默） */
    private static void trimAvatarDir(Context ctx) {
        try {
            File dir = new File(ctx.getCacheDir(), AVATAR_DIR);
            File[] files = dir.listFiles();
            if (files == null || files.length <= AVATAR_DIR_MAX) return;
            java.util.Arrays.sort(files, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
            int excess = files.length - AVATAR_DIR_MAX;
            for (int i = 0; i < excess; i++) {
                //noinspection ResultOfMethodCallIgnored
                files[i].delete();
            }
        } catch (Throwable ignored) {
        }
    }

    /** 本地 PNG 文件 → Bitmap（失败 null） */
    private static Bitmap decodeFile(File f) {
        try {
            if (f == null || !f.exists() || f.length() == 0 || f.length() > DOWNLOAD_MAX_BYTES) return null;
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            try (FileInputStream in = new FileInputStream(f)) {
                byte[] chunk = new byte[8192];
                int n;
                while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
            }
            return decodeScaled(buf.toByteArray());
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * 预取头像/图标（【允许网络】的唯一入口；JS 侧登记会话、同步图标、发通知前主动调用；
     * 网关轮询器收到陌生 URL 时也会后台补预取）：
     * 下载/解码头像 → 方形中心裁切 → 内存 LRU + Cache 目录 PNG 落盘。
     * 之后任何通知时刻 decodeLocal() 直接读本地（内存/文件），零网络。
     */
    public static boolean prefetch(Context ctx, String src) {
        try {
            if (ctx == null || src == null) return false;
            String s = src.trim();
            if (s.isEmpty() || s.length() > SRC_MAX_CHARS) return false;
            String key = keyOf(s);
            Bitmap hit = CACHE.get(key);
            if (hit != null) {
                // v2.5.12 「变更即落盘」补齐：内存命中但盘上缺文件（落盘失败过/系统清了 CacheDir/
                // trimAvatarDir 刚删过）时立即补写——通知零网络承诺不依赖进程存活与否的内存缓存
                File f = avatarFile(ctx, key);
                if (!f.exists() || f.length() == 0) {
                    try (FileOutputStream fo = new FileOutputStream(f)) {
                        hit.compress(Bitmap.CompressFormat.PNG, 90, fo);
                    } catch (Throwable ignored) {
                        // 补写失败：内存缓存仍有效（本进程内通知可用），下次 prefetch 再试
                    }
                }
                return true;
            }
            File f = avatarFile(ctx, key);
            if (f.exists() && f.length() > 0) {
                Bitmap fromFile = decodeFile(f);
                if (fromFile != null) {
                    CACHE.put(key, fromFile);
                    return true;
                }
            }
            Bitmap bmp = null;
            if (s.startsWith("data:image/")) {
                bmp = decodeDataUrl(s);
            } else if (s.startsWith("http://") || s.startsWith("https://")) {
                bmp = download(s); // 预取路径允许网络（通知路径绝不走这）
            }
            if (bmp == null) return false;
            bmp = squareCrop(bmp);
            CACHE.put(key, bmp);
            try (FileOutputStream fo = new FileOutputStream(f)) {
                bmp.compress(Bitmap.CompressFormat.PNG, 90, fo);
            } catch (Throwable ignored) {
                // 落盘失败：内存缓存仍有效（本次进程内通知可用）
            }
            trimAvatarDir(ctx);
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * 通知时刻取头像（【绝不网络】）：
     * - dataURL → 就地解码（数据自带，零网络）→ 方形化进缓存；
     * - http(s) URL → 内存 LRU → Cache 目录文件（prefetch 落的）；
     * - 都没有 → null（调用方 monogram 兜底）——宁可首字兜底也绝不现场下载。
     */
    public static Bitmap decodeLocal(Context ctx, String src) {
        try {
            if (src == null) return null;
            String s = src.trim();
            if (s.isEmpty() || s.length() > SRC_MAX_CHARS) return null;
            String key = keyOf(s);
            Bitmap hit = CACHE.get(key);
            if (hit != null) return hit;
            if (s.startsWith("data:image/")) {
                Bitmap out = squareCrop(decodeDataUrl(s));
                if (out != null) CACHE.put(key, out);
                return out;
            }
            if (s.startsWith("http://") || s.startsWith("https://")) {
                Bitmap fromFile = decodeFile(avatarFile(ctx, key));
                if (fromFile != null) {
                    // v2.4.48 文件路径同样过 flattenOpaque（prefetch 落盘虽已方形化，
                    // 但旧版本落盘的文件/写盘异常场景兜底——出口零透明像素）
                    fromFile = flattenOpaque(fromFile);
                    CACHE.put(key, fromFile);
                    return fromFile;
                }
                return null; // 未预取过：宁缺毋滥（monogram 兜底），绝不现场下载
            }
            return null;
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * v2.4.48 方形不透明化 + v11 白边根修（机主令「通知右侧头像剪裁不要有白边」）：
     * v2.4.48 背景：部分国产 ROM 渲染带 alpha 的大图标时把透明像素填成黑色（圆形
     * 头像 PNG 四角 → 「黑边」），旧版统一画到纯白画布上——但源头像是圆形/圆角透明底
     * 时，透明四角被白底顶出来，ROM 按方形/圆角渲染大图标就是肉眼可见的「白边」。
     * v11 满铺口径（与 JS 侧 compressAvatarForPush 同款）：
     * ① 中心方形裁切；
     * ② 探测四角透明度（圆头像的四角是透明像素）；
     * ③ 四角透明 → 源头像是圆图：裁它的【内接正方形】（边长 side/√2）放大铺满整块
     *    画布——圆的内接正方形恰好等于画布边长，四角刚好落在圆周上，透明区被完全
     *    裁掉（√2 放大只损失圆外空白，头像主体无损），白边从根上消失；
     * ④ 四角不透明（普通方形照片）→ 原样铺满画布（本来就没有白边）；
     * 白底只作兜底垫色——正常路径整块画布被头像铺满，绝无白角外露。
     */
    public static Bitmap flattenOpaque(Bitmap src) {
        try {
            if (src == null) return null;
            int w = src.getWidth(), h = src.getHeight();
            if (w <= 0 || h <= 0) return null;
            // ① 中心方形裁切
            int side = Math.min(w, h);
            int x = (w - side) / 2, y = (h - side) / 2;
            Bitmap square = (w == h) ? src : Bitmap.createBitmap(src, x, y, side, side);
            if (square == null) square = src;
            // ② 四角透明探测（圆头像的四角是透明像素 → 白底会顶出来成白边）
            boolean cornersTransparent = false;
            try {
                int inset = Math.max(1, side / 48);
                int[][] pts = {
                        {inset, inset}, {side - 1 - inset, inset},
                        {inset, side - 1 - inset}, {side - 1 - inset, side - 1 - inset}
                };
                for (int[] pt : pts) {
                    int px = square.getPixel(pt[0], pt[1]);
                    if ((px >>> 24) < 250) {
                        cornersTransparent = true;
                        break;
                    }
                }
            } catch (Throwable ignored) {
                // getPixel 失败（硬件位图等）→ 按不透明处理（原口径）
            }
            // ③ 圆图去白角：裁圆的内接正方形（side/√2）放大铺满整块画布
            if (cornersTransparent) {
                int inner = Math.max(1, (int) Math.round(side / Math.sqrt(2d)));
                int ix = (side - inner) / 2, iy = (side - inner) / 2;
                Bitmap crop = Bitmap.createBitmap(square, ix, iy, inner, inner);
                if (crop != null) {
                    Bitmap out = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888);
                    Canvas cv = new Canvas(out);
                    cv.drawColor(Color.WHITE); // 兜底垫色（内接方形恰好铺满，正常不露）
                    Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
                    cv.drawBitmap(crop, null, new android.graphics.RectF(0, 0, side, side), p);
                    if (crop != square) crop.recycle();
                    if (square != src) square.recycle();
                    return out;
                }
            }
            // ④ 不透明源头图：白底不透明画布重绘（消除全部 alpha 通道，防黑边）
            Bitmap out = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888);
            Canvas cv = new Canvas(out);
            cv.drawColor(Color.WHITE); // 纯白不透明底：ROM 没有任何透明可填黑
            Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
            cv.drawBitmap(square, 0, 0, p);
            if (square != src) square.recycle();
            return out;
        } catch (Throwable t) {
            return src;
        }
    }

    /** 方形中心裁切（v2.4.46，保留兼容旧调用）：一律再经 flattenOpaque 出口 */
    public static Bitmap squareCrop(Bitmap src) {
        if (src == null) return null;
        return flattenOpaque(src);
    }

    // ================= v2.4.33 共用消息通知构建器（图标方向根修） =================

    /**
     * 构建「AI 消息」通知（BgNotifyPoller 后台轮询 / localNotify 桥接两路共用）：
     *
     * - 小图标（通知卡左上）：v2.4.48 固定用 smallIconRes（ic_stat_cove 纯白透明气泡
     *   剪影 vector，机主令「左侧清理占位图——必须纯白色的透明剪影」）。旧版 v2.4.33
     *   曾用 Icon.createWithBitmap(所选 APP 图标彩色位图)，但机主所选 3 号图标是
     *   「Cove 情书字标」——通知左上永远显示 Cove 文字占位图，正是要清理的对象。
     *   smallIconBmp 参数保留但不再使用（兼容既有调用签名）。
     * - 大图标（通知卡右侧）：会话角色 AI 头像（largeBmp；null 则不带）。
     * - headsUp=true：PRIORITY_MAX + CATEGORY_MESSAGE + DEFAULT_ALL（声/震/亮屏）；
     *   false：静默口径（PRIORITY_DEFAULT，不动声色——拉回兑底等安静提醒用）。
     * - BigTextStyle 全文展开 + 点击直达（contentPi）+ autoCancel。
     *
     * @param channel API26+ 通知渠道（低版本忽略，传 null 安全）
     */
    public static Notification buildMessageNotification(
            Context ctx, String channel, int smallIconRes, Bitmap smallIconBmp, Bitmap largeBmp,
            String title, String text, PendingIntent contentPi, boolean headsUp) {
        // v2.5.12：旧签名保留（兼容既有调用口径）——无角色键走原 BigTextStyle 路径
        return buildMessageNotification(ctx, channel, smallIconRes, smallIconBmp, largeBmp,
                title, text, contentPi, headsUp, null, null, null);
    }

    /**
     * v2.5.12 对话通知重载（通知头像+消息条数根修）：
     * roleKey 非空且 API 30+ 时，经 NotifyShortcut.applyConversation 套上
     * Person（setKey+setName+setIcon）+ MessagingStyle（最新一条消息）+
     * setShortcutId/setLocusId + longLived 动态 Shortcut（头像位图交给系统缓存——锁屏/
     * 横幅按人显示角色头像；Shortcut 点击直达与通知 contentPi 同一 Intent）。
     * roleKey 为空 / API &lt; 30 / Shortcut 体系任何异常 → 全部回落原 BigTextStyle 路径
     * （v2.4.30 一消息一弹窗口径一字不变；title/text/contentPi 行为照旧）。
     *
     * @param roleKey       角色稳定键（BgNotifyPoller 的会话键 / localNotify target 的 contactId/groupId）
     * @param avatarSrc     头像原始 src（NotifyShortcut 变更签名比对用；可空）
     * @param contentIntent 点击直达 Intent（Shortcut 的 setIntent 复用；可空——为空则不推 Shortcut）
     */
    public static Notification buildMessageNotification(
            Context ctx, String channel, int smallIconRes, Bitmap smallIconBmp, Bitmap largeBmp,
            String title, String text, PendingIntent contentPi, boolean headsUp,
            String roleKey, String avatarSrc, Intent contentIntent) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 && channel != null
                ? new Notification.Builder(ctx, channel)
                : new Notification.Builder(ctx.getApplicationContext());
        // v2.4.48：小图标一律纯白剪影资源（Android 5.0+ 通知小图标按 alpha 蒙版渲染，
        // 白色填充即标准白色状态栏图标——与微信/信息等主流 App 同规格）
        b.setSmallIcon(smallIconRes);
        if (largeBmp != null) b.setLargeIcon(largeBmp);
        b.setContentTitle(title == null || title.isEmpty() ? "新消息" : title)
                .setContentText(text == null ? "" : text)
                .setAutoCancel(true)
                .setContentIntent(contentPi);
        // v2.5.12 对话口径（API 30+ 且有 roleKey）：Person+MessagingStyle+Shortcut
        // 按人分组；否则（API<30 / 无角色键 / Shortcut 异常回落）原 BigTextStyle 全文展开
        boolean conversation = false;
        if (roleKey != null && !roleKey.trim().isEmpty() && Build.VERSION.SDK_INT >= 30) {
            conversation = NotifyShortcut.applyConversation(ctx, b, roleKey,
                    title == null || title.isEmpty() ? "新消息" : title,
                    largeBmp, avatarSrc, text == null ? "" : text, contentIntent);
        }
        if (!conversation) {
            b.setStyle(new Notification.BigTextStyle().bigText(text == null ? "" : text));
        }
        if (headsUp) {
            b.setPriority(Notification.PRIORITY_MAX)
                    .setDefaults(Notification.DEFAULT_ALL)
                    .setCategory(Notification.CATEGORY_MESSAGE);
        } else {
            b.setPriority(Notification.PRIORITY_DEFAULT);
        }
        return b.build();
    }

    /**
     * v12 通知自定义布局重载（v15 机主令「两个APP图标→只留头部那枚；右面AI头像
     * 小一点、变成圆形」）：
     * 原本 v12 用 RemoteViews 放「左 App 图标 / 右 AI 头像 + 零角标」——v15 实测
     * ROM 通知头部本来就会渲染 App 图标，布局再放一枚就是「两个APP图标」：
     * - 删布局图标位（notify_msg / notify_msg_big 同步删 nt_icon，系统头部一枚为准）；
     * - 右侧 AI 头像缩到 40dp 且位图圆形裁切（circularize；真头像四级链不变）；
     * - 标题/正文/时间走 Material 通知文字样式（亮暗自适应）；正文折叠 1 行、展开 6 行；
     * - setSmallIcon 仍设（状态栏图标必须；自定义布局下系统不再画角标）；
     * - heads-up 用同折叠布局（setCustomHeadsUpContentView，API 26+）；
     * - roleKey 非空仍 setShortcutId（通知按人分组能力保留）。
     * RemoteViews 异常（布局缺失等 ROM 边角）→ 回落上一重载（系统布局保底绝不丢通知）。
     * appIconBmp 参数保留不再使用（兼容既有调用签名）。
     */
    public static Notification buildMessageNotification(
            Context ctx, String channel, int smallIconRes, Bitmap smallIconBmp, Bitmap largeBmp,
            String title, String text, PendingIntent contentPi, boolean headsUp,
            String roleKey, String avatarSrc, Intent contentIntent, Bitmap appIconBmp) {
        try {
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 && channel != null
                    ? new Notification.Builder(ctx, channel)
                    : new Notification.Builder(ctx.getApplicationContext());
            b.setSmallIcon(smallIconRes);
            b.setContentTitle(title == null || title.isEmpty() ? "新消息" : title)
                    .setContentText(text == null ? "" : text)
                    .setAutoCancel(true)
                    .setContentIntent(contentPi);
            b.setWhen(System.currentTimeMillis());
            b.setShowWhen(true);
            if (roleKey != null && !roleKey.trim().isEmpty()) {
                b.setShortcutId(roleKey);
            }
            // 自定义布局：v15 删布局 App 图标位（机主令「有两个APP图标」——ROM 通知头部
            // 本来就渲染一枚，布局再放一枚成两张）+ 右侧 AI 头像改小改圆（40dp 圆形位图）
            String pkg = ctx.getPackageName();
            RemoteViews rv = new RemoteViews(pkg, R.layout.notify_msg);
            RemoteViews rvBig = new RemoteViews(pkg, R.layout.notify_msg_big);
            String t = (title == null || title.isEmpty()) ? "新消息" : title;
            String tx = text == null ? "" : text;
            String when = "";
            try {
                java.text.SimpleDateFormat hm = new java.text.SimpleDateFormat("HH:mm", java.util.Locale.getDefault());
                when = hm.format(new java.util.Date());
            } catch (Throwable ignored) {
            }
            // v4.5.0 机主令「AI 头像又不显示了」根修：部分国产 ROM 的折叠态/锁屏/横幅
            // 不渲染 setCustomContentView（自定义小布局只对展开态生效），而 v15 重载恰好
            // 删掉了 setLargeIcon —— 标准模板通道右侧头像位直接空白。现补回：
            // setLargeIcon = 同一枚圆形 AI 头像（自定义布局与标准模板双通道都显示）。
            if (largeBmp != null) {
                Bitmap circ = circularize(largeBmp);
                b.setLargeIcon(circ); // 标准模板右侧大图标（折叠态/锁屏/不认自定义布局的 ROM）
                rv.setImageViewBitmap(R.id.nt_avatar, circ);
                rvBig.setImageViewBitmap(R.id.nt_avatar, circ);
            } else {
                rv.setViewVisibility(R.id.nt_avatar, android.view.View.GONE);
                rvBig.setViewVisibility(R.id.nt_avatar, android.view.View.GONE);
            }
            for (RemoteViews r : new RemoteViews[]{rv, rvBig}) {
                r.setTextViewText(R.id.nt_title, t);
                r.setTextViewText(R.id.nt_text, tx);
                r.setTextViewText(R.id.nt_when, when);
            }
            b.setCustomContentView(rv);
            b.setCustomBigContentView(rvBig);
            if (Build.VERSION.SDK_INT >= 26) {
                b.setCustomHeadsUpContentView(rv);
            }
            if (headsUp) {
                b.setPriority(Notification.PRIORITY_MAX)
                        .setDefaults(Notification.DEFAULT_ALL)
                        .setCategory(Notification.CATEGORY_MESSAGE);
            } else {
                b.setPriority(Notification.PRIORITY_DEFAULT);
            }
            return b.build();
        } catch (Throwable t) {
            // RemoteViews 任何异常：回落系统布局（通知本体绝不丢）
            return buildMessageNotification(ctx, channel, smallIconRes, smallIconBmp, largeBmp,
                    title, text, contentPi, headsUp, roleKey, avatarSrc, contentIntent);
        }
    }

    /**
     * v15 圆形头像（机主令「右面AI头像小一点、变成圆形」）：中心方形裁切 → 圆形蒙版
     * （四角透明）。RemoteViews 的 ImageView 是自家布局渲染（透明四角如实显示，
     * 不走系统 LargeIcon 渲染链）——透明四角不会被国产 ROM 填黑，圆形头像直接成立。
     * 任何异常返回原位图（头像永不缺席，宁方勿无）。
     */
    public static Bitmap circularize(Bitmap src) {
        try {
            if (src == null) return null;
            int w = src.getWidth(), h = src.getHeight();
            if (w <= 0 || h <= 0) return src;
            int side = Math.min(w, h);
            int x = (w - side) / 2, y = (h - side) / 2;
            Bitmap square = (w == h) ? src : Bitmap.createBitmap(src, x, y, side, side);
            if (square == null) square = src;
            Bitmap out = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888);
            Canvas cv = new Canvas(out);
            Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
            cv.drawCircle(side / 2f, side / 2f, side / 2f, p);
            p.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
            cv.drawBitmap(square, 0, 0, p);
            if (square != src && square != out) square.recycle();
            return out;
        } catch (Throwable t) {
            return src;
        }
    }

    /** v2.4.33：把任意位图裁成小图标友好尺寸（≈48dp·xxhdpi=144px，中心方形缩放）——
     *  所选 APP 图标 PNG（192/256px）直接做位图小图标偏大，缩一缩省内存且更清晰 */
    public static Bitmap asSmallIconBitmap(Bitmap src) {
        if (src == null) return null;
        try {
            final int side = 144;
            int w = src.getWidth(), h = src.getHeight();
            if (w <= side && h <= side) return src;
            float scale = (float) side / Math.max(w, h);
            Bitmap out = Bitmap.createScaledBitmap(
                    src, Math.round(w * scale), Math.round(h * scale), true);
            return out != null ? out : src;
        } catch (Throwable t) {
            return src;
        }
    }

    // ================= v2.4.34 头像 monogram 兜底（右侧头像永不缺席） =================

    /** monogram 位图 LRU（首字→位图；不同标题首字种类有限，缓存命中率高） */
    private static final LruCache<String, Bitmap> MONO_CACHE = new LruCache<>(12);

    /** v2.4.48 内置默认头像（机主令「终极兜底直接读 App 内置的默认头像，绝不许留空」）
     * 的单例缓存——res/drawable/ic_default_avatar.png 解码后方形不透明化，进程内复用 */
    private static volatile Bitmap DEFAULT_AVATAR;

    /**
     * 内置默认头像（res/drawable/ic_default_avatar.png；青灰底 + 白色对话气泡剪影）。
     * 解码 → 方形不透明化 → 单例缓存。任何一步失败返回 null（调用方再回落 monogram）。
     */
    public static Bitmap defaultAvatar(Context ctx) {
        if (DEFAULT_AVATAR != null) return DEFAULT_AVATAR;
        try {
            Bitmap raw = BitmapFactory.decodeResource(ctx.getResources(), R.drawable.ic_default_avatar);
            if (raw == null) return null;
            Bitmap flat = flattenOpaque(raw);
            if (flat != raw) raw.recycle();
            DEFAULT_AVATAR = flat;
            return flat;
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * v2.4.34（机主令「通知右侧头像不能一会有一会没有」）：会话没上报头像/头像解码失败时，
     * 用角色名首字画一张 monogram 圆形头像位图（灰白底 + 深灰粗字 + 细描边，与锁定拦截窗
     * 的 monogram 同一风格）——通知卡右侧永远有头像可看，绝不空缺。
     * v2.4.48 黑边根修：画布改为【不透明方形底】（旧版圆形外透明 → 部分 ROM 填黑边）。
     *
     * @param title 通知标题（角色名；取第一个 Unicode 字符）
     */
    public static Bitmap monogram(Context ctx, String title) {
        try {
            String c = title == null ? "" : title.trim();
            if (c.isEmpty()) c = "TA";
            String head = c.substring(0, c.offsetByCodePoints(0, 1));
            Bitmap hit = MONO_CACHE.get(head);
            if (hit != null) return hit;
            final int S = 128;
            Bitmap bmp = Bitmap.createBitmap(S, S, Bitmap.Config.ARGB_8888);
            Canvas cv = new Canvas(bmp);
            // v2.4.48 不透明方形底（根修黑边）：整张画布铺满青灰底色，零透明像素
            Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
            bg.setColor(Color.parseColor("#FF485A68"));
            cv.drawRect(0, 0, S, S, bg);
            // 圆形高光区：同色系稍亮（保持圆形头像观感，但没有透明边）
            Paint inner = new Paint(Paint.ANTI_ALIAS_FLAG);
            inner.setColor(Color.parseColor("#FF56707E"));
            cv.drawCircle(S / 2f, S / 2f, S / 2f - 4f, inner);
            // 首字：白色粗体居中
            Paint tp = new Paint(Paint.ANTI_ALIAS_FLAG);
            tp.setColor(Color.WHITE);
            tp.setTypeface(Typeface.DEFAULT_BOLD);
            tp.setTextSize(58f);
            tp.setTextAlign(Paint.Align.CENTER);
            // 垂直居中：ascent/descent 中线校正
            float ty = S / 2f - (tp.ascent() + tp.descent()) / 2f;
            cv.drawText(head, S / 2f, ty, tp);
            // 极细描边环（与拦截窗头像同规格；画在底色上不透底）
            Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
            ring.setStyle(Paint.Style.STROKE);
            ring.setStrokeWidth(2f);
            ring.setColor(Color.parseColor("#3DFFFFFF"));
            cv.drawCircle(S / 2f, S / 2f, S / 2f - 1f, ring);
            MONO_CACHE.put(head, bmp);
            return bmp;
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * v2.4.48 大图标终极取图（机主规格三级兜底）：
     * ① decodeLocal（会话角色头像：内存 LRU / Cache 目录 / dataURL）
     * ② monogram（角色名首字方形不透明头像）
     * ③ defaultAvatar（App 内置默认头像 res/drawable/ic_default_avatar）
     * —— 右侧大图头像绝不空白、绝不 Cove 水印、绝不黑边。
     */
    public static Bitmap largeIconWithFallback(Context ctx, String avatarSrc, String title) {
        Bitmap out = null;
        try {
            if (avatarSrc != null && !avatarSrc.trim().isEmpty()) {
                out = decodeLocal(ctx, avatarSrc);
            }
        } catch (Throwable ignored) {
        }
        if (out == null) {
            try {
                out = monogram(ctx, title == null ? "" : title);
            } catch (Throwable ignored) {
            }
        }
        if (out == null) {
            try {
                out = defaultAvatar(ctx);
            } catch (Throwable ignored) {
            }
        }
        // 出口统一不透明化（decodeLocal 的 dataURL/文件路径可能绕过 squareCrop）
        return out == null ? null : flattenOpaque(out);
    }

    // ================= v12 通知头像常驻登记簿（机主令「通知头像常显 AI 真实照片，不许掉回文字头像」） =================

    /** 登记簿存储（跨组件共享：NativePerceptionPlugin.registerNotifyAvatar 写，
     *  BgNotifyPoller / postLocalNotify 构建通知时读——同进程同 App，MODE_PRIVATE 即共享） */
    private static final String REG_PREFS = "notify_avatar_reg_v1";

    /**
     * 登记一条「角色 → 头像」映射（JS 侧聊天页挂载/头像确定时经 registerNotifyAvatar 桥调用）：
     * - key（会话键）/ contactId / title 三键都指向同一头像 md5 短键（登记簿只存 16 字符
     *   md5，不存大串 dataURL——头像本体由 prefetch 落盘 notify-avatars/&lt;md5&gt;.png）；
     * - REG_PREFETCH_EXECUTOR 后台预取落盘（通知时刻零网络承诺不变）。
     * 此后任何通知时刻 avatar 参数为空/解码失败，都按登记簿兜底取真照片——WebView 冻结、
     * beacon 没带上头像、BgNotifyPoller 后台轮询发通知等场景，从根上消灭「谢」字兜底图。
     */
    public static void registerAvatarSource(Context ctx, String key, String contactId, String title, String avatarSrc) {
        try {
            if (ctx == null || avatarSrc == null) return;
            String s = avatarSrc.trim();
            if (s.isEmpty() || s.length() > SRC_MAX_CHARS) return;
            final String md5 = keyOf(s);
            final Context appCtx = ctx.getApplicationContext();
            // 落登记簿（主线程外调用安全：SharedPreferences apply 异步；此处同步提交也仅写 3 短键）
            try {
                android.content.SharedPreferences sp = appCtx.getSharedPreferences(REG_PREFS, Context.MODE_PRIVATE);
                android.content.SharedPreferences.Editor ed = sp.edit();
                if (key != null && !key.trim().isEmpty()) ed.putString(key.trim(), md5);
                if (contactId != null && !contactId.trim().isEmpty()) ed.putString(contactId.trim(), md5);
                if (title != null && !title.trim().isEmpty()) ed.putString("t:" + title.trim(), md5);
                ed.apply();
            } catch (Throwable ignored) {
                // 登记簿写失败：落盘 PNG 仍在（decodeLocal 按 src 直接解 dataURL 依然可用）
            }
            REG_PREFETCH_EXECUTOR.execute(() -> {
                try {
                    prefetch(appCtx, s);
                } catch (Throwable ignored) {
                    // 预取失败：登记簿已记 md5，文件缺失时 decodeByMd5Key 返回 null → 原三级兜底
                }
            });
        } catch (Throwable ignored) {
            // 登记绝不抛异常波及桥调用
        }
    }

    /** 依次尝试多个键查登记簿（会话键 / contactId / t:角色名），返回第一个命中的头像 md5（null=未登记） */
    public static String registeredAvatarMd5(Context ctx, String... keys) {
        try {
            if (ctx == null || keys == null) return null;
            android.content.SharedPreferences sp = ctx.getApplicationContext()
                    .getSharedPreferences(REG_PREFS, Context.MODE_PRIVATE);
            for (String k : keys) {
                if (k == null || k.trim().isEmpty()) continue;
                String md5 = sp.getString(k.trim(), null);
                if (md5 != null && !md5.isEmpty()) return md5;
                // 标题键兜底（登记时角色名带 t: 前缀；查询方直接传角色名，这里两种都试）
                md5 = sp.getString("t:" + k.trim(), null);
                if (md5 != null && !md5.isEmpty()) return md5;
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    /** 按登记簿 md5 短键直读已落盘头像（内存 LRU → Cache 目录 PNG；通知时刻零网络） */
    public static Bitmap decodeByMd5Key(Context ctx, String md5) {
        try {
            if (ctx == null || md5 == null || md5.isEmpty()) return null;
            Bitmap hit = CACHE.get(md5);
            if (hit != null) return hit;
            Bitmap fromFile = decodeFile(avatarFile(ctx.getApplicationContext(), md5));
            if (fromFile != null) {
                fromFile = flattenOpaque(fromFile);
                CACHE.put(md5, fromFile);
                return fromFile;
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    /**
     * v12 通知大图标统一取图（真照片四级链，替代调用方直接调 largeIconWithFallback）：
     * ① avatar 参数直接解码（decodeLocal：dataURL 就地解 / 内存 LRU / 落盘 PNG）；
     * ② 登记簿兜底（regKeys：会话键 / contactId / 角色名——聊天页挂载时已把真照片
     *    常驻登记+落盘，WebView 冻结/beacon 没带上头像的场合在这里兜住）；
     * ③ monogram（角色名首字）；
     * ④ defaultAvatar（App 内置默认头像）——右侧头像绝不空白。
     */
    public static Bitmap resolveLargeIcon(Context ctx, String avatarSrc, String title, String... regKeys) {
        try {
            if (avatarSrc != null && !avatarSrc.trim().isEmpty()) {
                Bitmap direct = decodeLocal(ctx, avatarSrc);
                if (direct != null) return flattenOpaque(direct);
            }
            String md5 = registeredAvatarMd5(ctx, regKeys);
            if (md5 != null) {
                Bitmap reg = decodeByMd5Key(ctx, md5);
                if (reg != null) return reg;
            }
        } catch (Throwable ignored) {
        }
        return largeIconWithFallback(ctx, avatarSrc, title);
    }

    // ================= v12 通知左侧 App 图标取图（自定义布局用） =================

    /**
     * 左侧 App 图标（机主所选 设置›APP图标）：
     * - appIconSrc（dataURL，JS 侧 message-notifications 已转好过桥）→ decodeLocal；
     * - http(s) URL（BgNotifyPoller 的 chosenAppIconUrl）→ 允许网络的唯一路径：
     *   先 decodeLocal（预取落盘的），未预取过再同步下载一次（6s 超时；下载后落盘——
     *   下一条通知起走本地，与头像同款零网络承诺）；
     * - 解码失败/为空 → App 内置彩色图标 R.mipmap.ic_launcher（白色剪影状态栏图标
     *   在通知卡上会看不见，绝不做左侧回落）。
     */
    public static Bitmap resolveAppIconBitmap(Context ctx, String appIconSrc) {
        try {
            if (ctx == null) return null;
            if (appIconSrc != null && !appIconSrc.trim().isEmpty()) {
                String s = appIconSrc.trim();
                if (s.startsWith("data:image/")) {
                    Bitmap b = squareCrop(decodeDataUrl(s));
                    if (b != null) return b;
                } else if (s.startsWith("http://") || s.startsWith("https://")) {
                    Bitmap b = decodeLocal(ctx, s); // 预取落盘优先（零网络）
                    if (b == null) {
                        b = squareCrop(download(s)); // 首次同步下载（构建线程已在后台）
                        if (b != null) {
                            try {
                                String md5 = keyOf(s);
                                CACHE.put(md5, b);
                                try (FileOutputStream fo = new FileOutputStream(
                                        avatarFile(ctx.getApplicationContext(), md5))) {
                                    b.compress(Bitmap.CompressFormat.PNG, 90, fo);
                                } catch (Throwable ignored) {
                                }
                            } catch (Throwable ignored) {
                            }
                        }
                    }
                    if (b != null) return b;
                }
            }
            // 内置彩色 App 图标兜底（通知卡左侧永不空白）
            Bitmap def = BitmapFactory.decodeResource(ctx.getResources(), R.mipmap.ic_launcher);
            if (def != null) return asSmallIconBitmap(def);
        } catch (Throwable ignored) {
        }
        return null;
    }
}
