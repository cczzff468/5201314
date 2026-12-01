package com.z.aiphone;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.IBinder;
import android.provider.Settings;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * MCP 常驻客户端服务（v2.4.51 · 机主令「MCP 听你的做」）。
 *
 * 【这是什么】把安卓原生能力（通讯录/步数/音量/电量/亮度）经 MCP（Model Context
 * Protocol，JSON-RPC 2.0）标准协议暴露成 Tools 的设备端执行器：
 *
 *   网页 AI 工具调用 → 网关(?XTransformPort=3030) → MCP Server(mini-services/mcp-server)
 *        → 本服务 HTTP 长轮询接任务 → 原生 API 执行 → POST 结果回 MCP Server → 回传 AI
 *
 * 【为什么】旧链路工具全在 WebView JS 里执行（androidBridge.postMessage）——App 一退
 * 后台 WebView 被冻结，回调永远不回，工具全部「桥无响应」超时（机主实测：查联系人、
 * 读步数、调音量全失败，AI 只能编「原生接口未挂载」）。本服务挂在常驻前台服务体系
 * （与 KeepAliveService 同款 specialUse 前台类型）里用 Java 线程直连服务器——
 * WebView 冻结、App 退后台，工具照常执行。
 *
 * 【生命周期】网页启动/回前台时经 AIPhoneNative.setMcpConfig({url, enabled}) 下发配置：
 * enabled=true → startService 拉起本服务（若未运行）；false → 停止。url = 服务器
 * origin（用户首启配置页填的预览地址），与 BgNotifyPoller 同源。
 *
 * 【协议细节（与 mini-services/mcp-server/index.ts 对接）】
 *  - POST {url}/device/register?XTransformPort=3030 {deviceId, kind:"android", tools:[…]}
 *  - GET  {url}/device/poll?deviceId=…&XTransformPort=3030（长轮询 ≤24s；reRegister:true 需重注册）
 *  - POST {url}/device/result?XTransformPort=3030 {requestId, ok, text}
 *  - 在线判定：40s 内有 poll 即在线；设备 5 分钟无心跳被服务器清理。
 *
 * 【工具矩阵（McpToolExecutor 段）】searchRealContact / getStepCount / getVolume /
 * setVolume / getBatteryStatus / getBrightness / setBrightness——全部与网页侧
 * device-ops.ts 的 labXxx 文本口径一致（AI 读起来无感切换）。其余工具仍走旧 WebView
 * 桥（网页端按设备在线表自动选择通道，本服务没注册的工具不会被路由过来）。
 */
public class McpClientService extends Service {

    private static final String PREFS_NAME = "mcp";
    private static final String KEY_URL = "url";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_DEVICE_ID = "deviceId";

    private static final String CHANNEL_ID = "mcp_client";
    private static final int NOTIFY_ID = 7793;

    /** 网关转发端口（沙箱网关 ?XTransformPort= 查询参数；MCP Server 固定 3030） */
    private static final String MCP_PORT_QUERY = "XTransformPort=3030";

    private static final int HTTP_TIMEOUT_MS = 10_000;
    private static final int POLL_READ_TIMEOUT_MS = 26_000; // 长轮询挂 24s + 余量
    private static final int RETRY_BACKOFF_MS = 5_000;
    private static final int IDLE_CONFIG_POLL_MS = 15_000;

    private static volatile boolean running = false;
    private Thread worker;

    // ================= 生命周期 =================

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        startForegroundNotify();
        worker = new Thread(this::workLoop, "mcp-client");
        worker.start();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (worker != null) worker.interrupt();
        running = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** 服务是否存活（网页桥查询用） */
    public static boolean isRunning() {
        return running;
    }

    // ================= 配置（网页桥 AIPhoneNative.setMcpConfig 下发） =================

    /**
     * 下发/更新 MCP 配置并拉起或停止本服务。
     * json = { url: "https://xxx"（服务器 origin）, enabled: bool }——url 规范同
     * BgNotifyPoller：http/https 开头、去尾部斜杠，非法一律视为关闭。
     */
    public static void setConfig(Context ctx, String json) {
        try {
            JSONObject o = new JSONObject(json == null ? "" : json);
            String url = normalizeUrl(o.optString("url", ""));
            boolean enabled = o.optBoolean("enabled", false) && url != null;
            SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            SharedPreferences.Editor ed = sp.edit().putBoolean(KEY_ENABLED, enabled);
            if (url != null) ed.putString(KEY_URL, url);
            // 设备 ID 首次生成后终身不变（服务器按它关联会话与在线状态）
            if (!sp.contains(KEY_DEVICE_ID)) {
                ed.putString(KEY_DEVICE_ID, "android-" + UUID.randomUUID().toString());
            }
            ed.apply();
            Intent it = new Intent(ctx, McpClientService.class);
            if (enabled) {
                ContextCompat.startForegroundService(ctx, it);
            } else {
                ctx.stopService(it);
            }
        } catch (Throwable ignored) {
            // 配置异常：不动现有状态
        }
    }

    /** URL 规范化：http/https 开头、去尾部斜杠；无效返回 null（与 BgNotifyPoller 同款） */
    private static String normalizeUrl(String raw) {
        if (raw == null) return null;
        String u = raw.trim();
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        if (!u.startsWith("http://") && !u.startsWith("https://")) return null;
        return u;
    }

    private static String deviceId(SharedPreferences sp) {
        return sp.getString(KEY_DEVICE_ID, "android-unknown");
    }

    // ================= 工作主循环 =================

    private void workLoop() {
        // 启动即注册一次；之后靠 poll 响应的 reRegister 标志与 401/未知设备信号重注册
        boolean registered = false;
        while (running && !Thread.currentThread().isInterrupted()) {
            try {
                SharedPreferences sp = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                String base = normalizeUrl(sp.getString(KEY_URL, null));
                if (!sp.getBoolean(KEY_ENABLED, false) || base == null) {
                    Thread.sleep(IDLE_CONFIG_POLL_MS); // 未启用：低频等配置
                    continue;
                }
                if (!registered) {
                    registered = register(base, sp);
                    if (!registered) {
                        Thread.sleep(RETRY_BACKOFF_MS); // 注册失败退避重试
                        continue;
                    }
                }
                // 长轮询接任务（挂 ≤24s；返回即处理，处理完立即进入下一轮）
                String body = httpGet(
                        base + "/device/poll?deviceId=" + deviceId(sp) + "&" + MCP_PORT_QUERY,
                        POLL_READ_TIMEOUT_MS);
                if (body == null) {
                    // 网络异常/服务器不可达：退避后重试（连续失败也无妨——服务器会因
                    // 40s 无心跳判离线，网页端自动降级 WebView 通道，不会卡死工具）
                    Thread.sleep(RETRY_BACKOFF_MS);
                    continue;
                }
                JSONObject root = new JSONObject(body);
                if (root.optBoolean("reRegister", false)) {
                    registered = false; // 服务器重启过/被清理：下轮重注册
                    continue;
                }
                JSONArray calls = root.optJSONArray("calls");
                if (calls == null || calls.length() == 0) continue; // 空轮（超时）：立即下一轮
                for (int i = 0; i < calls.length(); i++) {
                    JSONObject call = calls.optJSONObject(i);
                    if (call == null) continue;
                    handleCall(base, call);
                }
            } catch (InterruptedException ie) {
                return; // 服务停止
            } catch (Throwable t) {
                try {
                    Thread.sleep(RETRY_BACKOFF_MS);
                } catch (InterruptedException ie) {
                    return;
                }
            }
        }
    }

    /** 执行一个工具调用并把结果回传 MCP Server */
    private void handleCall(String base, JSONObject call) {
        String requestId = call.optString("requestId", "");
        String name = call.optString("name", "");
        JSONObject args = call.optJSONObject("args");
        if (args == null) args = new JSONObject();
        JSONObject result = McpToolExecutor.execute(this, name, args);
        try {
            JSONObject out = new JSONObject();
            out.put("requestId", requestId);
            out.put("ok", result.optBoolean("ok", false));
            out.put("text", result.optString("text", ""));
            httpPostJson(base + "/device/result?" + MCP_PORT_QUERY, out.toString(), HTTP_TIMEOUT_MS);
        } catch (Throwable ignored) {
            // 回传失败：服务器侧 30s 超时会自动以「设备无响应」失败，无需补偿
        }
    }

    // ================= 设备注册 =================

    /** 向 MCP Server 注册本机工具清单（成功 true；失败 false 触发退避重试） */
    private boolean register(String base, SharedPreferences sp) {
        try {
            JSONObject body = new JSONObject();
            body.put("deviceId", deviceId(sp));
            body.put("kind", "android");
            body.put("meta", new JSONObject().put("app", "Cove").put("sdk", Build.VERSION.SDK_INT));
            body.put("tools", McpToolExecutor.toolManifest());
            String resp = httpPostJson(
                    base + "/device/register?" + MCP_PORT_QUERY, body.toString(), HTTP_TIMEOUT_MS);
            return resp != null && new JSONObject(resp).optBoolean("ok", false);
        } catch (Throwable t) {
            return false;
        }
    }

    // ================= HTTP（与 BgNotifyPoller 同款，超时可调） =================

    private static String httpGet(String urlStr, int readTimeoutMs) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(HTTP_TIMEOUT_MS);
            conn.setReadTimeout(readTimeoutMs);
            conn.setInstanceFollowRedirects(true);
            int code = conn.getResponseCode();
            if (code != 200) return null;
            BufferedReader reader = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            char[] buf = new char[8192];
            int n;
            while ((n = reader.read(buf)) > 0) sb.append(buf, 0, n);
            reader.close();
            return sb.toString();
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

    private static String httpPostJson(String urlStr, String json, int timeoutMs) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setConnectTimeout(HTTP_TIMEOUT_MS);
            conn.setReadTimeout(timeoutMs);
            conn.setDoOutput(true);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(json.getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            if (code != 200) return null;
            BufferedReader reader = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            char[] buf = new char[8192];
            int n;
            while ((n = reader.read(buf)) > 0) sb.append(buf, 0, n);
            reader.close();
            return sb.toString();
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

    // ================= 前台通知（与 KeepAliveService 同款静默通道） =================

    private void startForegroundNotify() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID, "MCP 常驻连接", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("AI 工具调用的常驻通道（MCP 协议）");
            nm.createNotificationChannel(ch);
        }
        Notification n = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.presence_online)
                .setContentTitle("Cove 工具通道运行中")
                .setContentText("AI 可随时调用手机能力（通讯录/步数/音量等）")
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFY_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFY_ID, n);
            }
        } catch (Throwable ignored) {
            // 个别 ROM 前台启动失败：服务仍继续跑（只是没有常驻通知，更容易被回收）
        }
    }

    // ================= MCP 工具执行器（全部与网页 device-ops.ts 文本口径一致） =================

    /**
     * MCP 工具执行矩阵。每个工具返回 {ok, text}——text 是给 AI 读的最终文本，
     * 措辞与网页侧 device-ops.ts 的 labXxx 逐字对齐（AI 无感切换通道）。
     * 与 NativePerceptionPlugin 的同名 @PluginMethod 逻辑同源（部分增强），
     * 但完全不依赖 Capacitor 插件实例——纯 Context + 原生系统 API，服务层可执行。
     */
    static final class McpToolExecutor {

        /** 注册给 MCP Server 的工具清单（name/description/inputSchema） */
        static JSONArray toolManifest() {
            JSONArray tools = new JSONArray();
            tools.put(tool("searchRealContact",
                    "在机主的【真机通讯录】里搜联系人（读真实通讯录，返回名字+电话+号码类型）",
                    prop("name", "联系人名字（支持模糊，如：妈、小明、王医生）")));
            tools.put(tool("getStepCount",
                    "查看机主【今天走了多少步】（真机硬件计步传感器，今日零点起算）", null));
            tools.put(tool("getVolume", "查询机主真机媒体音量（百分比+档位双口径）", null));
            tools.put(tool("setVolume",
                    "调节机主真机音量（0-100 百分比；stream 可选 media/闹钟/铃声/通话，默认媒体）",
                    prop("volume", "目标音量百分比 0-100（0=静音，100=最大）")));
            tools.put(tool("getBatteryStatus", "查询机主真机电量与充电状态", null));
            tools.put(tool("getBrightness", "查询机主真机屏幕亮度（百分比+自动/手动）", null));
            tools.put(tool("setBrightness",
                    "调节机主真机屏幕亮度（1-100 百分比）",
                    prop("percent", "目标亮度百分比 1-100")));
            // v2.4.52（机主令「查文件必须返回真实文件名清单，不能空」）：文件工具上 MCP 常驻通道
            // ——App 退后台 WebView 冻结时查文件照常执行（File+MediaStore 双源真实清单）
            tools.put(tool("listFiles",
                    "列出机主真机公共目录里的文件（Download/DCIM/Pictures/Music/Movies/Documents；返回真实文件名清单）",
                    prop("path", "目录名（默认 Download；支持中文别名：下载/相册/图片/音乐/电影/视频/文档）")));
            tools.put(tool("readFileContent",
                    "读机主真机公共目录里的文本文件内容（≤256KB，二进制拒读）",
                    prop("path", "完整文件路径（如 Download/笔记.txt；不确定文件名先 listFiles 看目录）")));
            return tools;
        }

        private static JSONObject tool(String name, String desc, JSONObject props) {
            JSONObject t = new JSONObject();
            try {
                t.put("name", name);
                t.put("description", desc);
                JSONObject schema = new JSONObject();
                schema.put("type", "object");
                if (props != null) schema.put("properties", props);
                else schema.put("properties", new JSONObject());
                t.put("inputSchema", schema);
            } catch (Throwable ignored) {
            }
            return t;
        }

        private static JSONObject prop(String key, String desc) {
            JSONObject o = new JSONObject();
            try {
                JSONObject p = new JSONObject();
                p.put("type", "string");
                p.put("description", desc);
                o.put(key, p);
            } catch (Throwable ignored) {
            }
            return o;
        }

        /** 统一入口：未知工具返回可读错误（AI 原样转述） */
        static JSONObject execute(Context ctx, String name, JSONObject args) {
            try {
                if ("searchRealContact".equals(name)) return searchRealContact(ctx, args);
                if ("getStepCount".equals(name)) return getStepCount(ctx);
                if ("getVolume".equals(name)) return getVolume(ctx);
                if ("setVolume".equals(name)) return setVolume(ctx, args);
                if ("getBatteryStatus".equals(name)) return getBatteryStatus(ctx);
                if ("getBrightness".equals(name)) return getBrightness(ctx);
                if ("setBrightness".equals(name)) return setBrightness(ctx, args);
                if ("listFiles".equals(name)) return listFiles(ctx, args);
                if ("readFileContent".equals(name)) return readFileContent(ctx, args);
                return fail("未知工具：" + name + "（MCP 常驻通道当前支持：查联系人/查步数/查调音量/查电量/查调亮度/列文件/读文件）");
            } catch (Throwable t) {
                return fail("执行异常：" + (t.getMessage() == null ? "unknown" : t.getMessage()));
            }
        }

        private static JSONObject ok(String text) {
            JSONObject o = new JSONObject();
            try {
                o.put("ok", true);
                o.put("text", text);
            } catch (Throwable ignored) {
            }
            return o;
        }

        private static JSONObject fail(String text) {
            JSONObject o = new JSONObject();
            try {
                o.put("ok", false);
                o.put("text", text);
            } catch (Throwable ignored) {
            }
            return o;
        }

        // ---------- 通讯录（v2.4.51 增强：0 条自动单字重试——机主报障「查妍妍没有找到」） ----------

        /**
         * ContactsContract 按显示名模糊匹配；LIKE 无结果时取名字核心字重试一轮
         * （机主通讯录里常见「小妍妍」「妍妍儿」「A妍妍」等变体——单字 LIKE 能兜住）。
         * 需 READ_CONTACTS；未授权时返回可读指引（服务层弹不了系统授权框，
         * 网页端会引导机主去 设置 › 权限给予 开启）。
         */
        private static JSONObject searchRealContact(Context ctx, JSONObject args) {
            String name = args.optString("name", "").trim();
            if (name.isEmpty()) return fail("缺联系人名字（name）");
            if (ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_CONTACTS)
                    != PackageManager.PERMISSION_GRANTED) {
                return fail("通讯录权限未开启：请机主打开 Cove 到 设置 › 权限给予 › 通讯录 开启（或系统设置 › 应用 › Cove › 权限 › 通讯录）");
            }
            java.util.ArrayList<JSONObject> out = queryContacts(ctx, name);
            // v2.4.51 增强：0 条且名字 ≥2 字 → 逐字重试（「妍妍」→「妍」），仍 0 条再去常见前后缀
            if (out.isEmpty() && name.length() >= 2) {
                for (int i = 0; i < name.length() && out.isEmpty(); i++) {
                    String c = String.valueOf(name.charAt(i));
                    if (c.matches("[\\u4e00-\\u9fa5a-zA-Z]")) out = queryContacts(ctx, c);
                }
            }
            if (out.isEmpty()) {
                // 常见昵称前后缀剥离：「小妍妍」→「妍妍」、「妍妍儿」→「妍妍」
                String stripped = name.replaceFirst("^[小阿老]+", "").replaceFirst("儿$", "").trim();
                if (!stripped.isEmpty() && !stripped.equals(name)) out = queryContacts(ctx, stripped);
            }
            if (out.isEmpty()) return ok("通讯录里没有找到叫「" + name + "」的联系人");
            StringBuilder sb = new StringBuilder("通讯录找到 ").append(out.size()).append(" 位：\n");
            for (int i = 0; i < Math.min(out.size(), 10); i++) {
                JSONObject c = out.get(i);
                sb.append(c.optString("name")).append("：")
                        .append(c.optString("phone")).append("（").append(c.optString("type")).append("）");
                if (i < Math.min(out.size(), 10) - 1) sb.append("\n");
            }
            return ok(sb.toString());
        }

        /** ContactsContract 查询（显示名 LIKE；含多号码展开；最多 20 条——与插件同口径） */
        private static java.util.ArrayList<JSONObject> queryContacts(Context ctx, String kw) {
            java.util.ArrayList<JSONObject> out = new java.util.ArrayList<>();
            try {
                java.util.LinkedHashSet<Long> ids = new java.util.LinkedHashSet<>();
                try (android.database.Cursor c = ctx.getContentResolver().query(
                        android.provider.ContactsContract.Contacts.CONTENT_URI,
                        new String[]{android.provider.ContactsContract.Contacts._ID,
                                android.provider.ContactsContract.Contacts.DISPLAY_NAME},
                        android.provider.ContactsContract.Contacts.DISPLAY_NAME + " LIKE ?",
                        new String[]{"%" + kw + "%"}, null)) {
                    if (c != null) {
                        while (c.moveToNext() && ids.size() < 20) ids.add(c.getLong(0));
                    }
                }
                for (long id : ids) {
                    try (android.database.Cursor p = ctx.getContentResolver().query(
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
                                String typeLabel;
                                switch (p.getInt(2)) {
                                    case android.provider.ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE:
                                        typeLabel = "手机"; break;
                                    case android.provider.ContactsContract.CommonDataKinds.Phone.TYPE_HOME:
                                        typeLabel = "宅电"; break;
                                    case android.provider.ContactsContract.CommonDataKinds.Phone.TYPE_WORK:
                                        typeLabel = "工作"; break;
                                    default: typeLabel = "电话"; break;
                                }
                                JSONObject o = new JSONObject();
                                o.put("name", p.getString(1) == null ? kw : p.getString(1));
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

        // ---------- 步数（与插件 readStepCounter 同源；基线 SharedPreferences 互通） ----------

        private static JSONObject getStepCount(Context ctx) {
            if (!hasActivityRecognition(ctx)) {
                return fail("身体活动权限未开启：请机主打开 Cove 到 设置 › 权限给予 › 身体活动（步数/运动） 开启");
            }
            try {
                SensorManager sm = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
                if (sm == null) return fail("这台手机没有计步传感器（少数低端机型没有）");
                Sensor stepSensor = sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
                if (stepSensor == null) return fail("这台手机没有计步传感器（少数低端机型没有）");

                final CountDownLatch latch = new CountDownLatch(1);
                final AtomicReference<Float> stepsRef = new AtomicReference<>(null);
                SensorEventListener listener = new SensorEventListener() {
                    @Override
                    public void onSensorChanged(SensorEvent event) {
                        if (event.values != null && event.values.length > 0) {
                            stepsRef.set(event.values[0]);
                            latch.countDown();
                        }
                    }

                    @Override
                    public void onAccuracyChanged(Sensor sensor, int accuracy) {
                    }
                };
                sm.registerListener(listener, stepSensor, SensorManager.SENSOR_DELAY_FASTEST);
                boolean got = latch.await(1500, TimeUnit.MILLISECONDS);
                sm.unregisterListener(listener);
                Float total = stepsRef.get();
                if (!got || total == null) return fail("计步传感器暂时没返回数据（稍后再试一次）");

                // 今日基线折算（与插件共用 health_steps 存储区：两条通道基线一致）
                Calendar cal = Calendar.getInstance();
                String dayKey = String.format(Locale.US, "%04d-%02d-%02d",
                        cal.get(Calendar.YEAR), cal.get(Calendar.MONTH) + 1, cal.get(Calendar.DAY_OF_MONTH));
                SharedPreferences sp = ctx.getSharedPreferences("health_steps", Context.MODE_PRIVATE);
                String storedDay = sp.getString("dayKey", "");
                float base = sp.getFloat("base", -1f);
                float lastSeen = sp.getFloat("lastSeen", -1f);
                float todayBase;
                boolean estimated;
                if (storedDay.equals(dayKey) && base >= 0) {
                    todayBase = base;
                    estimated = false;
                } else {
                    todayBase = lastSeen >= 0 && total >= lastSeen && (total - lastSeen) < 20000 ? lastSeen : total;
                    estimated = todayBase == total;
                }
                float today = Math.max(0f, total - todayBase);
                sp.edit().putString("dayKey", dayKey)
                        .putFloat("base", todayBase)
                        .putFloat("lastSeen", total)
                        .putLong("lastAt", System.currentTimeMillis())
                        .apply();
                return ok("今天走了 " + Math.round(today) + " 步"
                        + (estimated ? "（估算：今天第一次读取前走的步数没算进来）" : ""));
            } catch (Throwable t) {
                return fail("计步传感器暂时没返回数据（稍后再试一次）");
            }
        }

        private static boolean hasActivityRecognition(Context ctx) {
            if (Build.VERSION.SDK_INT < 29) return true;
            return ContextCompat.checkSelfPermission(ctx, "android.permission.ACTIVITY_RECOGNITION")
                    == PackageManager.PERMISSION_GRANTED;
        }

        // ---------- 音量（AudioManager 直调 + 写后回读验证，与插件同源） ----------

        private static JSONObject getVolume(Context ctx) {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return fail("读不到音频服务（系统异常，稍后重试）");
            int vol = am.getStreamVolume(AudioManager.STREAM_MUSIC);
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            int pct = Math.round(vol * 100f / Math.max(1, max));
            return ok("媒体音量：" + pct + "%（档位 " + vol + "/" + max + "；调大调小用 setVolume 填 0-100 的百分比）");
        }

        private static JSONObject setVolume(Context ctx, JSONObject args) {
            int pct = args.optInt("volume", -1);
            if (pct < 0 || pct > 100) return fail("volume 要填 0-100 的百分比（0=静音，100=最大）");
            String streamName = args.optString("stream", "media");
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return fail("读不到音频服务（系统异常，稍后重试）");
            int stream = streamOfName(streamName);
            int max = am.getStreamMaxVolume(stream);
            int vol = Math.max(0, Math.min(max, Math.round(pct / 100f * max)));
            // v2.4.52（机主令：真实异常原样上报，绝不吞错、绝不猜原因）：
            // setStreamVolume 系统异常（SecurityException/IllegalStateException 等）原样抛出类名与
            // 系统消息——AI 只许复述这里的原文，禁止自己编造任何理由。
            try {
                am.setStreamVolume(stream, vol, 0);
            } catch (SecurityException | IllegalStateException | IllegalArgumentException e) {
                return fail("音量调节被安卓系统拒绝（" + e.getClass().getSimpleName()
                        + (e.getMessage() != null ? "：" + e.getMessage() : "") + "）——以上是系统返回的原始错误，请原样转述，不要添加任何猜测");
            }
            // v2.4.52 写后回读：部分 ROM 的 setStreamVolume 是异步生效——立即回读会读到旧值
            // 误报「没调到位」。先等 300ms 再回读，仍不一致就再写一次 + 等 300ms（共两次机会），
            // 之后还不一致才如实报差异（只报事实数据，不猜原因）。
            int actual = am.getStreamVolume(stream);
            if (actual != vol) {
                try { Thread.sleep(300); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
                actual = am.getStreamVolume(stream);
                if (actual != vol) {
                    try {
                        am.setStreamVolume(stream, vol, 0);
                    } catch (SecurityException | IllegalStateException | IllegalArgumentException e) {
                        return fail("音量调节被安卓系统拒绝（" + e.getClass().getSimpleName()
                                + (e.getMessage() != null ? "：" + e.getMessage() : "") + "）——以上是系统返回的原始错误，请原样转述，不要添加任何猜测");
                    }
                    try { Thread.sleep(300); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
                    actual = am.getStreamVolume(stream);
                }
            }
            if (actual != vol) {
                // 只报系统回读的客观事实（实际档位/目标档位），系统没有说明原因——绝不猜
                return fail("音量没调到位：系统回读实际生效 " + actual + "/" + max + " 档（目标是 "
                        + vol + " 档），系统未返回原因——请如实转述这句，让机主手动按音量键确认");
            }
            int finalPct = Math.round(actual * 100f / Math.max(1, max));
            return ok("媒体音量已调到 " + finalPct + "%（档位 " + actual + "/" + max + "，已回读系统确认生效）");
        }

        private static int streamOfName(String stream) {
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

        // ---------- 文件（v2.4.52 机主令「查文件必须返回真实文件名清单」：File + MediaStore 双源） ----------

        private static final String[] FILE_TOP_DIRS = {"Download", "DCIM", "Pictures", "Music", "Movies", "Documents"};

        /** 公共目录路径规范化（与插件 normalizePublicPath 同口径：中文名映射 + 防目录穿越） */
        private static String normalizePublicPath(String raw) {
            if (raw == null) return "Download";
            String p = raw.trim().replace("\\", "/");
            while (p.startsWith("/")) p = p.substring(1);
            while (p.endsWith("/")) p = p.substring(0, p.length() - 1);
            if (p.isEmpty()) return "Download";
            p = p.replace("下载", "Download").replace("相册", "DCIM").replace("照片", "DCIM")
                    .replace("图片", "Pictures").replace("音乐", "Music").replace("电影", "Movies")
                    .replace("视频", "Movies").replace("文档", "Documents");
            if (p.contains("..")) return null;
            int slash = p.indexOf('/');
            String top = slash > 0 ? p.substring(0, slash) : p;
            for (String d : FILE_TOP_DIRS) {
                if (top.equalsIgnoreCase(d)) {
                    return slash > 0 ? d + "/" + p.substring(slash + 1) : d;
                }
            }
            return null;
        }

        /** 媒体/存储读权限（33+ 细分媒体组 / ≤32 旧存储权限）——服务层弹不了授权框，未授时如实报 */
        private static boolean hasMediaAccess(Context ctx) {
            if (Build.VERSION.SDK_INT >= 33) {
                return ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
                        || ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED
                        || ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED
                        || ContextCompat.checkSelfPermission(ctx, "android.permission.READ_MEDIA_VISUAL_USER_SELECTED") == PackageManager.PERMISSION_GRANTED;
            }
            return ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
        }

        private static String fmtFileSize(long n) {
            if (n < 1024) return n + "B";
            if (n < 1024 * 1024) return String.format(Locale.US, "%.1fKB", n / 1024f);
            return String.format(Locale.US, "%.1fMB", n / 1024f / 1024f);
        }

        private static JSONObject listFiles(Context ctx, JSONObject args) {
            String path = normalizePublicPath(args.optString("path", "Download"));
            if (path == null) return fail("只能看公共目录：Download(下载) / DCIM(相册) / Pictures / Music / Movies / Documents");
            if (!hasMediaAccess(ctx)) {
                return fail("文件访问权限未开启：请机主打开 Cove（网页在前台时重试会自动弹授权框点「允许」，或去 设置 › 应用 › Cove › 权限 手动开启照片视频/音乐音频）");
            }
            try {
                java.io.File dir = new java.io.File(android.os.Environment.getExternalStorageDirectory(), path);
                java.util.ArrayList<String> lines = new java.util.ArrayList<>();
                java.util.HashSet<String> names = new java.util.HashSet<>();
                java.io.File[] children = dir.isDirectory() && dir.canRead() ? dir.listFiles() : null;
                if (children != null) {
                    java.util.Arrays.sort(children, (a, b) -> {
                        if (a.isDirectory() != b.isDirectory()) return a.isDirectory() ? -1 : 1;
                        return a.getName().compareToIgnoreCase(b.getName());
                    });
                    for (java.io.File f : children) {
                        if (f.getName().startsWith(".")) continue;
                        if (lines.size() >= 30) break;
                        names.add(f.getName());
                        lines.add(f.isDirectory()
                                ? "📁 " + f.getName() + "/"
                                : "📄 " + f.getName() + " " + fmtFileSize(f.length()));
                    }
                }
                // MediaStore 兜底（API 29+）：File 看不到的其他应用已索引文件补进来（真实清单绝不凭空为空）
                if (Build.VERSION.SDK_INT >= 29 && lines.size() < 30) {
                    try (android.database.Cursor c = ctx.getContentResolver().query(
                            android.provider.MediaStore.Files.getContentUri("external"),
                            new String[]{android.provider.MediaStore.MediaColumns.DISPLAY_NAME,
                                    android.provider.MediaStore.MediaColumns.SIZE},
                            android.provider.MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?",
                            new String[]{path + "/%"}, null)) {
                        if (c != null) {
                            while (c.moveToNext() && lines.size() < 30) {
                                String nm = c.getString(0);
                                if (nm == null || nm.startsWith(".") || names.contains(nm)) continue;
                                names.add(nm);
                                lines.add("📄 " + nm + " " + fmtFileSize(c.getLong(1)));
                            }
                        }
                    } catch (Throwable ignored) {
                        // MediaStore 不可用：File 清单已够
                    }
                }
                if (lines.isEmpty()) return ok("「" + path + "」目录是空的（或这个目录暂时没有可读文件）");
                return ok("「" + path + "」目录的真实文件清单（共 " + lines.size() + " 项）：\n" + String.join("\n", lines));
            } catch (Throwable t) {
                return fail("列目录失败：" + (t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage()));
            }
        }

        private static JSONObject readFileContent(Context ctx, JSONObject args) {
            String path = normalizePublicPath(args.optString("path", ""));
            if (path == null || !path.contains("/")) {
                return fail("要填完整文件路径（如「Download/笔记.txt」）；只能读公共目录：Download / DCIM / Pictures / Music / Movies / Documents（不确定文件名先调 listFiles 看目录清单）");
            }
            if (!hasMediaAccess(ctx)) {
                return fail("文件访问权限未开启：请机主打开 Cove（网页在前台时重试会自动弹授权框点「允许」，或去 设置 › 应用 › 权限 手动开启）");
            }
            try {
                java.io.File f = new java.io.File(android.os.Environment.getExternalStorageDirectory(), path);
                if (!f.isFile()) return fail("找不到这个文件：" + path + "（不确定文件名先调 listFiles 看目录清单）");
                if (f.length() > 256 * 1024) return fail("这个文件超过 256KB，读不了");
                byte[] data;
                try (java.io.FileInputStream fis = new java.io.FileInputStream(f)) {
                    data = new byte[(int) f.length()];
                    int read = fis.read(data);
                    if (read > 0 && read < data.length) data = java.util.Arrays.copyOf(data, read);
                }
                String text = new String(data, StandardCharsets.UTF_8);
                int weird = 0;
                for (int i = 0; i < text.length() && i < 4096; i++) {
                    char ch = text.charAt(i);
                    if (ch != '\n' && ch != '\r' && ch != '\t' && (ch < 0x20 || ch == 0xFFFD)) weird++;
                }
                if (weird > 4) return fail("这是二进制文件（图片/安装包这类），读不出文字");
                return ok("「" + path + "」（" + fmtFileSize(f.length()) + "）内容：\n" + text);
            } catch (Throwable t) {
                return fail("读文件失败：" + (t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage()));
            }
        }

        // ---------- 电量 ----------

        private static JSONObject getBatteryStatus(Context ctx) {
            BatteryManager bm = (BatteryManager) ctx.getSystemService(Context.BATTERY_SERVICE);
            if (bm == null) return fail("读不到电池服务（系统异常，稍后重试）");
            int level = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
            int status = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_STATUS);
            boolean charging = status == BatteryManager.BATTERY_STATUS_CHARGING
                    || status == BatteryManager.BATTERY_STATUS_FULL;
            if (level <= 0) return fail("暂时读不到电量（稍后再试一次）");
            return ok("电量 " + level + "%，" + (charging ? "正在充电" : "未接电源"));
        }

        // ---------- 亮度（Settings.System；写需要 WRITE_SETTINGS 特殊权限） ----------

        private static JSONObject getBrightness(Context ctx) {
            try {
                int b = Settings.System.getInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS);
                boolean auto = Settings.System.getInt(ctx.getContentResolver(),
                        Settings.System.SCREEN_BRIGHTNESS_MODE, 0) == 1;
                int pct = Math.round((b - 1) * 99f / 254f) + 1; // 1-255 → 1-100
                return ok("屏幕亮度：" + pct + "%（" + (auto ? "自动亮度开" : "手动") + "）");
            } catch (Throwable t) {
                return fail("亮度查询失败（系统异常，稍后重试）");
            }
        }

        private static JSONObject setBrightness(Context ctx, JSONObject args) {
            int pct = args.optInt("percent", args.optInt("volume", -1));
            if (pct < 1 || pct > 100) return fail("percent 要填 1-100 的百分比");
            if (!Settings.System.canWrite(ctx)) {
                return fail("「修改系统设置」权限未开启：请机主打开 Cove 到 设置 › 权限给予 › 修改系统设置 打开开关后才能调亮度");
            }
            try {
                // 先切手动亮度（自动模式下写 SCREEN_BRIGHTNESS 会被 ROM 覆盖）
                Settings.System.putInt(ctx.getContentResolver(),
                        Settings.System.SCREEN_BRIGHTNESS_MODE, 0);
                int v = Math.max(1, Math.min(255, Math.round(1 + (pct - 1) * 254f / 99f)));
                Settings.System.putInt(ctx.getContentResolver(),
                        Settings.System.SCREEN_BRIGHTNESS, v);
                return ok("屏幕亮度已调到 " + pct + "%");
            } catch (Throwable t) {
                return fail("亮度调节失败（系统异常，稍后重试）");
            }
        }
    }
}
