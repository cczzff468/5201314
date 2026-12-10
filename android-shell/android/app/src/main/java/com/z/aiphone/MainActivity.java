package com.z.aiphone;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.telephony.PhoneStateListener;
import android.telephony.TelephonyCallback;
import android.telephony.TelephonyManager;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.widget.Toast;
import androidx.annotation.Keep;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    /** 公共下载目录里的目标文件名（与 getUriForFile / FileProvider 路径对应） */
    private static final String APK_FILE_NAME = "AI-Phone.apk";

    /** v2.4.22（第三十九轮）状态栏外观模式持久化：SharedPreferences 键——网页 IndexedDB
     *  是权威源，这里是原生侧镜像（冷启动 onCreate 先于网页加载即按记忆模式布局，防首帧闪错）
 *  'transparent'（透明融合·默认）/'hidden'（完全隐藏） */
    private static final String PREFS_NAME = "cove_prefs";
    private static final String KEY_SB_MODE = "statusbar_mode";
    private static final String KEY_SB_STATUS_STYLE = "statusbar_status_style";
    private static final String KEY_SB_NAV_STYLE = "statusbar_nav_style";

    /** 当前状态栏外观模式（volatile：insets 监听线程读、UI 线程写；默认 transparent——
     *  机主规格「透明融合（推荐）」；onCreate 里会被 SharedPreferences 记忆值覆盖） */
    private volatile String statusBarMode = "transparent";

    /** 最近一次网页下发的系统条图标明暗（LIGHT/DARK/DEFAULT；null=从未下发）——
     *  透明模式下状态栏常驻显示，冷启动网页水合前（可达秒级）先按记忆值上色，防图标错色闪现 */
    private volatile String lastStatusStyle = null;
    private volatile String lastNavStyle = null;

    /** v2.2.0 进程前后台跟踪（bringToFront 后台拉回豁免判定用）：
     *  onStart 置 true / onStop 置 false——生命周期回调都在主线程，volatile 读足够安全 */
    private static volatile boolean appInForeground = false;

    /** 本 App 是否在前台（NativePerceptionPlugin.bringToFront 后台启动限制判定用） */
    public static boolean isAppInForeground() {
        return appInForeground;
    }

    // ---------------- v12 感知事件直推（机主令「真机打开 QQ 聊天界面不显示」根修） ----------------

    /** Activity 静态引用（AiAccessibilityService 无 Activity 上下文，经它向 WebView 推事件；
     *  onCreate 登记 / onDestroy 清除；volatile：a11y 主线程回调读、UI 线程写） */
    private static volatile MainActivity activeInstance = null;

    /**
     * v12 无障碍事件直推 WebView（毫秒级，不依赖 JS 5 秒轮询）：
     * AiAccessibilityService 在「真前台切换双闸校验」通过的瞬间调用（appendOpenEvent 内），
     * 经 evaluateJavascript 触发网页 window.__nativeAppEvent(pkg, ts)——app-awareness.ts
     * 挂的入口把它送进同一条感知流（隐私闸/模式闸/去重全在 JS 侧统一把关）。
     * WebView 后台定时器被国产 ROM 冻结时轮询停摆，但 a11y 服务由系统独立绑定、
     * evaluateJavascript 投递到主线程仍执行——「切去 QQ 的瞬间」事件照样秒级进流。
     * Activity 未创建/WebView 未就绪：静默丢弃（JS 轮询 + a11y 环形缓冲兜底补拉）。
     */
    public static void pushNativeAppEvent(String pkg, long ts) {
        MainActivity act = activeInstance;
        if (act == null) return;
        try {
            android.webkit.WebView wv =
                    act.bridge != null ? act.bridge.getWebView() : null;
            if (wv == null) return;
            final String safePkg = pkg == null ? "" : pkg.replace("\\", "\\\\").replace("'", "\\'");
            final String js = "try{window.__nativeAppEvent&&window.__nativeAppEvent('" + safePkg + "'," + ts + "L)}catch(e){}";
            wv.post(() -> {
                try {
                    wv.evaluateJavascript(js, null);
                } catch (Throwable ignored) {
                    // WebView 已销毁等：静默（环形缓冲里事件仍在，回前台补拉）
                }
            });
        } catch (Throwable ignored) {
            // 任何异常不波及 a11y 服务
        }
    }

    /**
     * v4.6.0 原生聊天交接回调（ChatStreamRelay.onAppBackgrounded 原生 POST /api/chat/bg
     * 成功后调用）：作废 WebView 本地流——服务端 pending 队列是唯一事实源，防解冻后
     * 本地流继续落盘与服务端补投双回复。与 JS 侧 handoffStreamsToBgRelay 同一作废口径
     * （window.onNativeChatHandoff → handoffStreamsToBgRelay([sessionKey])）。
     * WebView 冻结期间 evaluateJavascript 排队，解冻时执行（不会丢）；Activity 未创建/
     * WebView 未就绪：静默（冻结的本地流本就不跑，作废与否无区别）。
     */
    public static void pushNativeChatHandoff(String sessionKey) {
        MainActivity act = activeInstance;
        if (act == null) return;
        try {
            android.webkit.WebView wv =
                    act.bridge != null ? act.bridge.getWebView() : null;
            if (wv == null) return;
            final String safeKey = sessionKey == null ? "" : sessionKey.replace("\\", "\\\\").replace("'", "\\'");
            final String js = "try{window.onNativeChatHandoff&&window.onNativeChatHandoff('" + safeKey + "')}catch(e){}";
            wv.post(() -> {
                try {
                    wv.evaluateJavascript(js, null);
                } catch (Throwable ignored) {
                    // WebView 已销毁等：静默（服务端队列已是唯一事实源）
                }
            });
        } catch (Throwable ignored) {
            // 任何异常不波及交接流程
        }
    }

    // ---------------- v2.4.45 电话抢占修复（机主令：通话时对方听不到我 = WebView 麦克风被抢占） ----------------

    /** 通话进行中（RINGING/OFFHOOK；NativePerceptionPlugin.notifyMicState 读它拒绝占用麦克风） */
    private static volatile boolean phoneCallActive = false;

    /** 通话是否进行中（插件麦克风占用前置检查用） */
    public static boolean isPhoneCallActive() {
        return phoneCallActive;
    }

    /**
     * v2.4.45 监听系统电话状态：RINGING/OFFHOOK → ①标记通话中（notifyMicState 拒绝新的麦克风
     * 占用）②evaluateJavascript 通知网页立刻释放所有常驻麦克风流（window.__nativePhoneCallState
     * (true)，agent-voice.ts 接收后 closePersistent 停掉全部 track）；IDLE → 通知恢复（
     * canListen 解锁，监听通道按 App 状态自行重建）。
     * 注意：全程不碰 AudioManager.setMode——本 App 从不设置 MODE_IN_COMMUNICATION/
     * MODE_IN_CALL（正常监听只活在默认 MODE_NORMAL），通话期间音频控制权完全交还系统电话。
     */
    private void registerPhoneCallWatcher() {
        try {
            TelephonyManager tm = (TelephonyManager) getSystemService(Context.TELEPHONY_SERVICE);
            if (tm == null) return;
            // 运行时权限未授予：先补请求（一次性系统弹窗；拒绝过也静默——监听不成立但其余功能不受影响）
            if (ContextCompat.checkSelfPermission(this, android.Manifest.permission.READ_PHONE_STATE)
                    != PackageManager.PERMISSION_GRANTED) {
                try {
                    androidx.core.app.ActivityCompat.requestPermissions(this,
                            new String[]{android.Manifest.permission.READ_PHONE_STATE}, 4245);
                } catch (Throwable ignored) {
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                tm.registerTelephonyCallback(getMainExecutor(), new PhoneCallCb(this));
            } else {
                tm.listen(new PhoneStateListener() {
                    @Override
                    public void onCallStateChanged(int state, String phoneNumber) {
                        onPhoneState(state);
                    }
                }, PhoneStateListener.LISTEN_CALL_STATE);
            }
        } catch (Throwable ignored) {
            // 无电话能力设备/权限被永久拒绝：注册失败不崩溃（App 内语音不受影响）
        }
    }

    /** API 31+ 回调（TelephonyCallback + CallStateListener 接口） */
    private static final class PhoneCallCb extends TelephonyCallback
            implements TelephonyCallback.CallStateListener {
        private final MainActivity act;
        PhoneCallCb(MainActivity act) { this.act = act; }
        @Override
        public void onCallStateChanged(int state) {
            act.onPhoneState(state);
        }
    }

    /** 状态跃迁统一处理（回调均在主线程；evaluateJavascript 必须主线程） */
    private void onPhoneState(int state) {
        boolean active =
                state == TelephonyManager.CALL_STATE_RINGING
                        || state == TelephonyManager.CALL_STATE_OFFHOOK;
        if (phoneCallActive == active) return;
        phoneCallActive = active;
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(
                        "window.__nativePhoneCallState && window.__nativePhoneCallState(" + active + ")",
                        null);
            }
        } catch (Throwable ignored) {
        }
    }

    /** 音量键翻页直通开关（阅读 App 通过 NativePerception.setVolumeKeyTurn 同步；
     *  开启时音量上/下键不再调系统音量，改为向 WebView 派发 window.__nativeVolTurn(dir)） */
    public static boolean volumeKeyTurn = false;

    /** 返回键/返回手势：上一次按下时间（双击退出的窗口判定） */
    private long lastBackAt = 0;

    /** v4.5.0 虚拟返回栈评估中（onBackPressed → evaluateJavascript("window.onVirtualBack()")
     *  回调未决时忽略连按；回真=弹一层模拟页面消费，回假=走 nativeBackExit） */
    private volatile boolean vBackPending = false;

    /** v2.4.6 安全区缓存（CSS px，即 dp）：HTML 解析期同步可读（网页首帧即按安全区布局,
     *  消「启动瞬间一次布局下移」）；inset 监听线程写、JS 桥线程读，volatile 保证可见。 */
    private volatile int safeTop = 0, safeRight = 0, safeBottom = 0, safeLeft = 0;

    /** v2.4.27（第四十六轮·键盘跟随根修）：全局布局兜底测得的键盘高度（dp）。
     *  窗口未缩（edge-to-edge，键盘悬在 WebView 上）= 键盘高（抬 --app-sab）；
     *  窗口已缩（老系统 adjustResize 生效，Chromium 已重排）归零（防双重抬升）。 */
    private volatile int kbFallbackDp = 0;

    /** v2.4.6 网页桥（addJavascriptInterface 在 super.onCreate 的 WebView 创建后立即挂上,
     *  先于任何页面加载 → 远程页 body 首位内联脚本同步 getSafeArea() 预注入 CSS 变量）。 */
    private final NativeBridge nativeBridge = new NativeBridge();

    /** v2.2.0 生命周期前后台打点（bringToFront 后台拉回豁免判定用） */
    @Override
    public void onStart() {
        super.onStart();
        appInForeground = true;
        // v2.4.27（第四十六轮·后台通知根修）：回前台——原生轮询器继续静默记录
        // （弹通知交还给网页 JS：灵动岛横幅 + localNotify 逐条串行队列），
        // 防同一批消息原生/网页双弹
        try {
            BgNotifyPoller.onAppForegrounded();
        } catch (Throwable ignored) {
        }
        // v4.6.0：回前台——聊天接力保活服务收摊（前台进程本来就活着，通知交还网页 JS；
        // 服务端 pending 队列仍在，聊天页 pullBgPending 照常补投）
        try {
            ChatRelayService.stopIfRunning(this);
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        appInForeground = false;
        // v2.4.12 撤销补藏哨兵：退后台后不再延迟补藏（免得切回来瞬问多余 hide 抢在布局前）
        reHideHandler.removeCallbacks(reHideRunnable);
        // v2.4.27（第四十六轮·后台通知根修）：退后台边界轮询——把当前 pending 消息
        // id 记为「已见」不弹（前台时网页已弹过横幅），此后新到消息才弹 heads-up
        try {
            BgNotifyPoller.onAppBackgrounded(this);
        } catch (Throwable ignored) {
        }
        // v4.6.0（机主令「App 切后台 AI 不回复」根修）：原生交接链——Activity onStop 是原生
        // 回调（永远触发，不依赖 WebView JS 存活），把活跃聊天流交接给服务端接力生成；
        // 「秒冻结」ROM 上 visibilitychange/pagehide/freeze 三个 JS 交接闸全没跑成的场景
        // 在这里兜住。POST 成功后经 pushNativeChatHandoff 作废本地流 + 拉起 ChatRelayService
        // （dataSync 前台服务）保进程——退后台期间 BgNotifyPoller 轮询弹 heads-up 通知。
        try {
            ChatStreamRelay.onAppBackgrounded(this);
        } catch (Throwable ignored) {
        }
    }

    /** v2.4.12 全屏隐藏终极加固（机主反馈「还是这样，没有变化」）：新旧两条通道同时下发——
     *  ① 传统 systemUiVisibility：FULLSCREEN + IMMERSIVE_STICKY + LAYOUT_STABLE/LAYOUT_FULLSCREEN
     *    （API 30 起废弃但实际仍生效；部分国产 ROM 只认这条；IMMERSIVE_STICKY 让顶部滑出后
     *    自动收回，防部分 ROM「滑出一次就赖着不走」）
     *  ② WindowInsetsControllerCompat.hide(statusBars)（API 30+ 官方路径 + 兼容包装）
     *  ③ FLAG_FULLSCREEN 窗口级兑底。三条全发，任何 ROM/任何场景命中其一即全屏。 */
    private void hideSystemBarsRobust() {
        try {
            View decor = getWindow() != null ? getWindow().getDecorView() : null;
            if (decor != null) {
                decor.setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
            }
        } catch (Throwable ignored) {
        }
        try {
            WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(
                    getWindow(), getWindow().getDecorView());
            bars.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsetsCompat.Type.statusBars());
        } catch (Throwable ignored) {
        }
        try {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        } catch (Throwable ignored) {
        }
    }

    /** v2.4.12 补藏哨兵：回前台/重获焦点后系统条可能被权限弹窗、转场动画晚一拍拉回——
     *  0.8s 与 2.5s 两次延迟补藏（onStop 撤销；用户主动滑出的瞬时条不受影响：
     *  IMMERSIVE_STICKY 自己会收）。仅 hidden 模式调度（transparent 模式状态栏本就该在）。
     */
    private final android.os.Handler reHideHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable reHideRunnable = this::hideSystemBarsRobust;

    private void scheduleRehideWatchdog() {
        reHideHandler.removeCallbacks(reHideRunnable);
        reHideHandler.postDelayed(reHideRunnable, 800L);
        reHideHandler.postDelayed(reHideRunnable, 2500L);
    }

    /** v2.4.22（第三十九轮）状态栏外观模式总入口 → v2.4.23（第四十轮）收敛：
     *  机主定调「不管透明融合/完全隐藏都让网页里面的状态栏显示出来」——网页自绘
     *  状态栏（iOS 风格时间/电量/WiFi）两模式一律常驻渲染，是唯一状态栏；原生侧两
     *  模式等效收敛为：物理系统条一律 hideSystemBarsRobust() 三通道齐发隐藏（传统
     *  FULLSCREEN+IMMERSIVE_STICKY / WindowInsetsControllerCompat.hide / FLAG_FULLSCREEN）
     *  ——防「物理条+自绘条」双状态栏；顶部边缘滑出物理条是系统瞬时浮层自动收回，
     *  不影响自绘状态栏常驻。persist=true 时同步写 SharedPreferences（网页桥路径；
     *  冷启动 onCreate 读回）。模式值仍保留持久化（UI 选择与历史语义，两模式原生等效）。
     *  生命周期回调（onResume/onWindowFocusChanged/onConfigurationChanged）一律重申隐藏
     *  ——权限弹窗/转场把系统条拉回时立即收（v2.4.23 起不再区分模式）。 */
    private void applyStatusBarMode(String mode, boolean persist) {
        if (mode == null || !("transparent".equals(mode) || "hidden".equals(mode))) {
            mode = "transparent";
        }
        statusBarMode = mode;
        if (persist) {
            try {
                getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                        .edit()
                        .putString(KEY_SB_MODE, mode)
                        .apply();
            } catch (Throwable ignored) {
            }
        }
        // v2.4.43：每次重申模式时同步重申系统条透明（权限弹窗/转场后部分 ROM 会给状态栏
        // 重新上色，不重申白边会回来）
        forceTransparentSystemBars();
        // v2.4.23 两模式统一：物理条隐藏（网页自绘状态栏唯一在场）+ edge-to-edge 保持
        hideSystemBarsRobust();
        // 图标明暗：按记忆值重申（无记忆随系统主题——网页水合后色调探针接管）
        applyBarStyle(lastStatusStyle, true);
        // 安全区口径两模式统一为仅挖孔（物理条隐藏下 systemBars.top 恒 0；主动推一次，
        // 部分 ROM 上不触发 insets 回调时也能把值送到网页）
        pushInsetsToWeb();
    }

    /** v2.4.12 ③ 系统状态栏重申（v2.4.22 起按当前模式重申）：切后台/权限弹窗等场景
     *  系统条可能被拉回，回来即按模式重申（transparent=show / hidden=hide）。
     *  （public：BridgeActivity 的 onResume 为 public，protected 会降权编译不过） */
    @Override
    public void onResume() {
        super.onResume();
        applyStatusBarMode(statusBarMode, false);
        scheduleRehideWatchdog();
    }

    /** v12 感知事件直推：Activity 销毁清静态引用（旋屏/系统回收重建时 onCreate 重登记）。
     *  v13 编译修复：BridgeActivity（Capacitor 8）的 onDestroy 是 public——protected
     *  降权覆盖编译不过（重打 APK 时才发现），对齐 public。 */
    @Override
    public void onDestroy() {
        if (activeInstance == this) activeInstance = null;
        super.onDestroy();
    }

    /** v2.4.12 ③ 窗口重获焦点（权限弹窗关闭/键盘收起等）时按当前模式重申，确保不回退 */
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyStatusBarMode(statusBarMode, false);
        }
    }

    /** v2.4.12 ③ 旋屏/系统配置变化（manifest 已声明 configChanges 不重载页面）后再按模式重申 */
    @Override
    public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyStatusBarMode(statusBarMode, false);
    }

    /** 音量键拦截：阅读器开启「音量键翻页」时消费音量键（不调系统音量），
     *  转发给 WebView 的 window.__nativeVolTurn(±1)；关闭时保持系统默认行为。
     *  纯浏览器/旧 APK 里音量键永远到不了网页层，这正是用户反馈"开了没反应"的根因。 */
    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (volumeKeyTurn
                && (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            dispatchVolumeTurn(keyCode == KeyEvent.KEYCODE_VOLUME_UP ? -1 : 1);
            return true; // 消费：不再调系统音量
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (volumeKeyTurn
                && (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            return true; // 同步消费，防止音量 UI 窗口弹出
        }
        return super.onKeyUp(keyCode, event);
    }

    /** 向 WebView 派发音量键翻页回调（音量上=-1 上一页；音量下=+1 下一页） */
    private void dispatchVolumeTurn(final int dir) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        this.bridge.getWebView().post(() -> {
            try {
                MainActivity.this.bridge.getWebView().evaluateJavascript(
                        "(window.__nativeVolTurn && window.__nativeVolTurn(" + dir + "))", null);
            } catch (Exception ignored) {
            }
        });
    }

    /** 返回键/返回手势处理（v4.5.0 机主令「模拟页面跟随系统返回键逐级后退」——
     *  聊天设置界面 → 聊天界面 → 微信主界面 → 主屏幕）：
     *  经典 onBackPressed 拦截 + evaluateJavascript 调 window.onVirtualBack()——
     *  网页虚拟栈返回 true = 弹一层模拟页面（消费，不再走原生默认）；
     *  false / 无桥 / 网页未挂（旧页面）= 原生默认行为。全 Android 版本通吃
     *  （Manifest 未启用 enableOnBackInvokedCallback，经典通道全版本生效；
     *  Capacitor Bridge 不注册返回键回调，本覆写是唯一入口）。
     *  评估异步防抖：evaluateJavascript 回调未决时再按忽略（vBackPending），
     *  3s 兜底复位防极端卡死。 */
    @Override
    public void onBackPressed() {
        if (vBackPending) return; // 上一次评估回调未决：忽略连按
        if (this.bridge == null || this.bridge.getWebView() == null) {
            nativeBackExit();
            return;
        }
        vBackPending = true;
        final android.os.Handler h = new android.os.Handler(android.os.Looper.getMainLooper());
        h.postDelayed(() -> vBackPending = false, 3000); // 兜底复位（WebView 冻结等极端）
        this.bridge.getWebView().post(() -> {
            try {
                MainActivity.this.bridge.getWebView().evaluateJavascript(
                        "(function(){try{return typeof window.onVirtualBack==='function'&&window.onVirtualBack()===true?'true':'false'}catch(e){return 'false'}})()",
                        value -> {
                            MainActivity.this.runOnUiThread(() -> vBackPending = false);
                            boolean handled = value != null && value.contains("true");
                            if (!handled) {
                                MainActivity.this.runOnUiThread(MainActivity.this::nativeBackExit);
                            }
                        });
            } catch (Throwable t) {
                MainActivity.this.runOnUiThread(() -> {
                    vBackPending = false;
                    MainActivity.this.nativeBackExit();
                });
            }
        });
    }

    /** 网页虚拟栈已空（已在主屏幕）：v1.9.42 既有语义——「再按一次退到后台」
     *  保活（moveTaskToBack 不销毁 WebView，聊天/登录态不丢；防悬浮球误触直接退出） */
    private void nativeBackExit() {
        long now = System.currentTimeMillis();
        if (now - lastBackAt < 2000) {
            lastBackAt = 0;
            moveTaskToBack(true);
            return;
        }
        lastBackAt = now;
        Toast.makeText(this, "再按一次退出 Cove", Toast.LENGTH_SHORT).show();
    }

    /** v2.4.43（机主令「刘海白边彻底干掉」）状态栏/导航栏强制全透明：任何 ROM 默认的
     *  半透明 scrim 或彩色状态栏底都不再可能出现；窗口背景同步改透明（styles.xml），
     *  WebView 未绘制区域露出的是 capacitor backgroundColor=#000000 机身黑，永不是白色 */
    private void forceTransparentSystemBars() {
        try {
            getWindow().setStatusBarColor(android.graphics.Color.TRANSPARENT);
            getWindow().setNavigationBarColor(android.graphics.Color.TRANSPARENT);
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // v12 感知事件直推：登记 Activity 静态引用（AiAccessibilityService 推事件用；
        // onDestroy 清除，Activity 重建（旋屏/回收）自然换新引用）
        activeInstance = this;
        // 原生感知插件注册（必须先于 super.onCreate）
        registerPlugin(NativePerceptionPlugin.class);

        // v2.4.6 ① 全屏沉浸：窗口强制 edge-to-edge——WebView 画到物理屏最边（含挖孔区）。
        // Capacitor 8 内置 SystemBars 插件默认会给 decor 打 padding（WebView<140 或无
        // viewport-fit 时），capacitor.config.ts 已配 insetsHandling: 'disable' 关掉它,
        // 安全区改由下方 ② 的原生桥下发，首帧即就位。
        // v2.4.43：状态栏/导航栏底色一并强制透明（机主令「刘海白边彻底干掉」——部分 ROM
        // 默认 statusBarColor 是浅色实底，edge-to-edge 下仍会在挖孔区杀出一条白边）。
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        forceTransparentSystemBars();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            // 允许内容画进挖孔区（横屏挖孔在侧边时左右同理）
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
            getWindow().setAttributes(lp);
        }

        super.onCreate(savedInstanceState);

        // v2.4.9 ⓪ 系统状态栏【隐藏】→ v2.4.23（第四十轮）起【两模式统一隐藏】：
        // 网页自绘状态栏（iOS 风格）恒常驻渲染是唯一状态栏（机主定调「不管透明融合/
        // 完全隐藏都让网页里的状态栏显示出来」）；SharedPreferences 记忆值先于网页加载
        // 生效（网页 IndexedDB 是权威源，冷启动时序上来不及）；默认 transparent；
        // 网页装载后会经 setStatusBarMode 桥幂等重申（两源漂移以 IndexedDB 为准）。
        // v2.4.12 的 hideSystemBarsRobust 三通道（IMMERSIVE_STICKY + 兼容控制器 +
        // FLAG_FULLSCREEN）两模式统一使用；顶部边缘滑出物理条是系统瞬时浮层，自动收。
        try {
            String savedMode = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .getString(KEY_SB_MODE, "transparent");
            lastStatusStyle = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .getString(KEY_SB_STATUS_STYLE, null);
            lastNavStyle = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .getString(KEY_SB_NAV_STYLE, null);
            applyStatusBarMode(savedMode, false);
        } catch (Throwable ignored) {
            applyStatusBarMode("transparent", false);
        }

        // v2.4.45 电话状态监听（通话中释放麦克风，系统电话不再被抢占）
        registerPhoneCallWatcher();

        // v2.4.23（第四十轮）：一次性别名迁移——默认图标 1 → 4（小词灵），
        // 存量设备覆盖安装后桌面图标无感切换（详见 migrateIconOnce 注释）
        migrateIconOnce();
        // 第四十五轮：恢复机主所选桌面图标（覆盖安装后别名启用态会被重置回默认 3 号，
        // 机主看到「图标变回情书字标」）——有记忆值时静默切回，无记忆值零动作。
        restoreIconFromPrefs(this);

        // v2.4.6 ② 安全区监听：缓存最新 insets + 把 dp 值经 evaluateJavascript 推给
        // window.__aiphoneApplySafeArea（网页侧更新 --app-sat/-sar/-sab/-sal,
        // configChanges 已声明 orientation/screenSize → 不重载页面，仅重排）。
        // v2.4.9 顶部口径：top 只取【挖孔】inset（v2.4.23 起两模式统一——物理系统条
        // 一律隐藏，systemBars.top 恒 0；网页自绘状态栏常驻、内容 28% 挖孔口径避让）。
        // 其余三边仍取 systemBars ∪ displayCutout 并集（底部导航条/横屏侧边挖孔照旧避让）。
        // 返回值保持「透传」：Chromium WebView 自己也监听 insets（键盘 visualViewport/
        // resizes-content 机制），在 decor 层 CONSUMED 会切断它——只读取、不拦截。
        final View decor = getWindow().getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
            Insets cut = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
            Insets sys = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            // v2.4.27（第四十六轮·键盘跟随根修）：键盘高度不再直接并入 ime inset——改由下方
            // 全局布局兜底测高统一供源（kbFallbackDp）：窗口为键盘缩小时（老系统 adjustResize
            // 实际生效）Chromium 已重排（ICB 收缩），再抬 --app-sab 会双重抬升；窗口不缩时
            // （API 30+ edge-to-edge，Manifest 新加的 adjustResize 只派发 insets 不缩窗口）
            // 兜底测得键盘高度抬 --app-sab，输入条贴键盘上沿。详见 installKeyboardHeightFallback。
            float density = getResources().getDisplayMetrics().density;
            // v2.4.23 两模式统一：top 仅挖孔（物理系统条一律隐藏，systemBars.top 恒 0）
            safeTop = Math.round(cut.top / density);
            safeRight = Math.round(Math.max(sys.right, cut.right) / density);
            int baseBottom = Math.round(Math.max(sys.bottom, cut.bottom) / density);
            safeBottom = Math.max(baseBottom, kbFallbackDp);
            safeLeft = Math.round(Math.max(sys.left, cut.left) / density);
            pushInsetsToWeb();
            // 第三十轮·网页浏览时系统状态栏再显示根修（v2.4.23 起两模式统一补藏——物理条
            // 模式状态栏本就该在，重藏反而打架）：IMMERSIVE_STICKY 的系统行为是「顶部滑出→悬停
            // 数秒→自动收回」，但网页里滚动/触摸（尤其 iframe 全屏铺到顶边时）会频繁触发顶部滑出，
            // 机主观感即「网页一打开系统状态栏就又显示了」。监听 statusBars 可见性：一旦冒头，
            // 350ms 后主动三通道齐发收回（等手势落定再藏，避免手势中途抢藏被系统再拉起拉锯）。
            try {
                if (insets.isVisible(WindowInsetsCompat.Type.statusBars())) {
                    android.os.Handler h = reHideHandler;
                    if (h != null) {
                        h.removeCallbacks(reHideRunnable);
                        h.postDelayed(reHideRunnable, 350L);
                    }
                }
            } catch (Throwable ignored) {
                // isVisible 老系统不可用时静默（IMMERSIVE_STICKY 自动收回兜底仍在）
            }
            return insets;
        });

        // v2.4.27（第四十六轮·键盘跟随根修）：全局布局兜底测高——IME insets 在旧 ROM
        // （API<30 或不派发 insets 的国产 ROM）上拿不到，这里用「可见显示框 vs 真实屏幕
        // 高度」的差值测键盘：窗口未缩（edge-to-edge，键盘悬在 WebView 上）差值=键盘高
        // → 并入 kbFallbackDp → --app-sab 抬升输入条；窗口已缩（老系统 adjustResize 生效，
        // decor 高度 < 屏幕）Chromium 已重排 → 归零防双重抬升。差值 <120dp 视为导航条/噪声。
        installKeyboardHeightFallback(decor);

        // v2.2.0 冷启动通知直达兜底：App 被杀后点通知栏里的聊天通知拉起 →
        // handleOnNewIntent 不会触发（不走 onNewIntent），extras 挂在 getIntent() 里。
        // 这里 postDelayed 1.8s（等 WebView 首屏加载）后交给插件注入链路直达聊天。
        try {
            Intent boot = getIntent();
            if (boot != null) {
                final String url = boot.getStringExtra("local_notify_url");
                final String target = boot.getStringExtra("local_notify_target");
                if ((url != null && !url.isEmpty()) || (target != null && !target.isEmpty())) {
                    final android.os.Handler h = new android.os.Handler(getMainLooper());
                    h.postDelayed(() -> {
                        try {
                            NativePerceptionPlugin.injectPendingOpenFromColdBoot(url, target);
                        } catch (Throwable ignored) {
                            // 兜底失败静默（用户自然落在首页）
                        }
                    }, 1800L);
                }
            }
        } catch (Throwable ignored) {
        }

        // v2.4.6 ③ 右缘常驻白条根除：Android WebView 页面可滚时会在右缘画一条经典
        // 滚动条轨道（浅色主题下就是白道，截图里 APP 有、网站没有的「右缘空白」）。
        // 本应用是全屏壳（网页侧 body 已锁 overflow:hidden），View 级滚动条没有存在
        // 意义——直接关掉竖/横滚动条与 overscroll 光晕。
        // v2.4.9 追加两道保险（右缘白条多轮未除的最后一搏）：scrollBarStyle 强制
        // INSIDE_OVERLAY（即使某处重新启用滚动条也是浮层绘制、绝不预留布局位）；
        // setScrollContainer(false)（把「可滚容器」身份摘掉，Chromium 滚动条预留
        // 通道的判定入口直接关闭）。
        if (this.bridge != null && this.bridge.getWebView() != null) {
            android.webkit.WebView webView = this.bridge.getWebView();
            webView.setVerticalScrollBarEnabled(false);
            webView.setHorizontalScrollBarEnabled(false);
            webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
            webView.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
            webView.setScrollContainer(false);

            // v2.4.6 网页安全区桥（WebView 建立即挂，任何页面首帧可同步读）
            webView.addJavascriptInterface(nativeBridge, "AIPhoneNative");

            // WebView 下载接管：安卓 WebView 默认没有下载处理（<a href="xx.apk" download>
            // 点击毫无反应的根因）。设置 DownloadListener → 系统下载管理器（通知栏进度）
            // → 下载完成自动弹安装（APK MIME 时）。
            webView.setDownloadListener(new DownloadListener() {
                @Override
                public void onDownloadStart(String url, String userAgent,
                        String contentDisposition, String mimetype, long contentLength) {
                    MainActivity.this.startDownload(url, userAgent);
                }
            });
        }
    }

    /** v2.4.21 图标别名组件全名（i=0~4 → .MainActivityIcon1~5，与 Manifest 一致；
     *  第四十一轮：机主换 3 号原图 + 新增 5 号元气气泡，五变体） */
    private String iconAliasComponent(int i) {
        return getPackageName() + ".MainActivityIcon" + (i + 1);
    }

    /** v2.4.21 别名序号解析：'1'~'5'（或全名 com.z.aiphone.MainActivityIconN）→ 0~4；
     *  （第四十一轮：五变体）；非法 → -1 */
    private static int parseIconAliasIndex(String aliasId) {
        if (aliasId == null) return -1;
        String s = aliasId.trim();
        int dot = s.lastIndexOf('.');
        if (dot >= 0) s = s.substring(dot + 1).replace("MainActivityIcon", "");
        if (s.length() != 1) return -1;
        char c = s.charAt(0);
        return (c >= '1' && c <= '5') ? c - '1' : -1;
    }

    /** v2.4.24（第四十一轮）一次性别名迁移：默认图标 4 → 3（情书字标·机主原图）。覆盖安装
     *  后各别名启用态按 Manifest 默认重置（3 号）无需迁移；但存量设备（v2.4.23 及之前
     *  装过）的 PackageManager 记忆仍是 4 号（或更早 1/2 号）启用——冷启动时（WebView
     *  加载前）一次性把启用态切到 3 号 + 落 SharedPreferences 标记（cove_prefs/
     *  icon_migrated_v88），之后不再介入（用户此后可经网页图标网格自由换）。不打
     *  HOME/不退进程——启动器收到 PACKAGE_CHANGED 广播后自行刷新桌面图标（个别启动器
     *  迟到几秒无害）。 */
    private void migrateIconOnce() {
        try {
            android.content.SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            if (sp.getBoolean("icon_migrated_v88", false)) return;
            PackageManager pm = getPackageManager();
            String pkg = getPackageName();
            boolean need = false;
            for (int i = 0; i < 5; i++) {
                int state = pm.getComponentEnabledSetting(new ComponentName(pkg, iconAliasComponent(i)));
                boolean enabled = state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                        || (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && i == 2);
                if (enabled && i != 2) { need = true; break; }
            }
            if (need) {
                pm.setComponentEnabledSetting(
                        new ComponentName(pkg, iconAliasComponent(2)),
                        PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                        PackageManager.DONT_KILL_APP);
                for (int i = 0; i < 5; i++) {
                    if (i == 2) continue;
                    pm.setComponentEnabledSetting(
                            new ComponentName(pkg, iconAliasComponent(i)),
                            PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                            PackageManager.DONT_KILL_APP);
                }
            }
            sp.edit().putBoolean("icon_migrated_v88", true).apply();
        } catch (Throwable ignored) {
        }
    }

    /** 第四十五轮：机主所选桌面图标记忆键（cove_prefs/icon_current = '1'~'5'）。
     *  覆盖安装新 APK 后 PackageManager 的别名启用态会重置回 Manifest 默认（3 号情书字标），
     *  机主每次更新都看到「图标变回默认」，故把选择落到 SharedPreferences，启动/覆盖安装后恢复。 */
    private static final String KEY_ICON_CURRENT = "icon_current";

    /** 读出当前启用的别名序号（0~4；无启用/异常 → -1） */
    private static int currentIconIndex(Context ctx) {
        try {
            PackageManager pm = ctx.getPackageManager();
            String pkg = ctx.getPackageName();
            for (int i = 0; i < 5; i++) {
                int state = pm.getComponentEnabledSetting(
                        new ComponentName(pkg, pkg + ".MainActivityIcon" + (i + 1)));
                boolean enabled = state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                        || (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && i == 2);
                if (enabled) return i;
            }
        } catch (Throwable ignored) {
        }
        return -1;
    }

    /** 静默切到指定别名（先启目标再关其余，DONT_KILL_APP，不弹 HOME/不退进程） */
    private static void applyIconAlias(Context ctx, int idx) {
        if (idx < 0 || idx > 4) return;
        try {
            PackageManager pm = ctx.getPackageManager();
            String pkg = ctx.getPackageName();
            pm.setComponentEnabledSetting(
                    new ComponentName(pkg, pkg + ".MainActivityIcon" + (idx + 1)),
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                    PackageManager.DONT_KILL_APP);
            for (int i = 0; i < 5; i++) {
                if (i == idx) continue;
                pm.setComponentEnabledSetting(
                        new ComponentName(pkg, pkg + ".MainActivityIcon" + (i + 1)),
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                        PackageManager.DONT_KILL_APP);
            }
        } catch (Throwable ignored) {
        }
    }

    /**
     * 按 SharedPreferences 里机主的选择恢复桌面图标（冷启动 / 覆盖安装广播时调用）。
     * 与当前启用态一致时零动作；不一致才切换（如更新 APK 后被重置回 3 号）。
     */
    static void restoreIconFromPrefs(Context ctx) {
        try {
            android.content.SharedPreferences sp =
                    ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String saved = sp.getString(KEY_ICON_CURRENT, null);
            if (saved == null) return;
            int idx = parseIconAliasIndex(saved);
            if (idx < 0) return;
            if (currentIconIndex(ctx) == idx) return;
            applyIconAlias(ctx, idx);
        } catch (Throwable ignored) {
        }
    }

    /**
     * v2.4.27（第四十六轮·键盘跟随根修）：全局布局兜底测高（经典 KeyboardHeightProvider 技术）。
     * 每次全局布局回调时：
     * 1. 窗口自身高度（decor.getHeight()）&lt; 真实屏幕高度 → 窗口已为键盘缩小（老系统
     *    adjustResize 真实生效）——Chromium 已重排（ICB 收缩、输入条已可见），kbFallback
     *    归零（再抬 --app-sab 会双重抬升）；
     * 2. 窗口满屏（edge-to-edge / API 30+ 不缩窗）时，「真实屏高 − 可见显示框底」的差值
     *    = 键盘高度（窗口没缩、键盘悬在 WebView 上遮住底边）→ kbFallback = 差值 →
     *    insets 监听把它并入 safeBottom 下发（--app-sab）→ 网页内容层底边随键盘抬升，
     *    聊天输入条贴在键盘上沿；
     * 3. 差值 &lt; 120dp 视为导航条/手势条/取整噪声（导航条 ≤~63dp，键盘 ≥~200dp），归零。
     * 值变化才推送（布局回调频繁，避免每次都 evaluateJavascript）。
     */
    private void installKeyboardHeightFallback(final View decor) {
        try {
            decor.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
                try {
                    android.graphics.Rect r = new android.graphics.Rect();
                    decor.getWindowVisibleDisplayFrame(r);
                    android.util.DisplayMetrics dm = new android.util.DisplayMetrics();
                    getWindowManager().getDefaultDisplay().getRealMetrics(dm);
                    int displayH = dm.heightPixels;
                    int decorH = decor.getHeight();
                    int diffPx = displayH - r.bottom;
                    float density = getResources().getDisplayMetrics().density;
                    int dp = Math.round(diffPx / density);
                    // 窗口已缩（Chromium 已重排）或差值过小（导航条/噪声）→ 0
                    if (decorH > 0 && decorH < displayH - Math.round(4 * density)) dp = 0;
                    if (dp < 120) dp = 0;
                    if (dp != kbFallbackDp) {
                        kbFallbackDp = dp;
                        // 重新计算 safeBottom 并推送（与 insets 监听同一条推送链）
                        float d2 = getResources().getDisplayMetrics().density;
                        Insets sys = Insets.of(0, 0, 0, 0);
                        try {
                            android.view.WindowInsets raw = decor.getRootWindowInsets();
                            if (raw != null) {
                                WindowInsetsCompat c = WindowInsetsCompat.toWindowInsetsCompat(raw);
                                sys = c.getInsets(WindowInsetsCompat.Type.systemBars()
                                        | WindowInsetsCompat.Type.displayCutout());
                            }
                        } catch (Throwable ignored) {
                        }
                        int base = Math.round(Math.max(Math.max(sys.bottom, 0), 0) / d2);
                        safeBottom = Math.max(base, kbFallbackDp);
                        pushInsetsToWeb();
                    }
                } catch (Throwable ignored) {
                    // 测高失败静默：insets 主通道（API 30+ adjustResize 派发）不受影响
                }
            });
        } catch (Throwable ignored) {
            // 监听注册失败静默（不影响其它链路）
        }
    }

    /** 把缓存安全区推给网页（页面未就绪时静默失败，下次 inset 变化/加载时会再推） */
    private void pushInsetsToWeb() {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final String payload = safeAreaJson();
        this.bridge.getWebView().post(() -> {
            try {
                this.bridge.getWebView().evaluateJavascript(
                        "try{window.__aiphoneApplySafeArea&&window.__aiphoneApplySafeArea('" + payload + "')}catch(e){}",
                        null);
            } catch (Exception ignored) {
            }
        });
    }

    private String safeAreaJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("top", safeTop);
            o.put("right", safeRight);
            o.put("bottom", safeBottom);
            o.put("left", safeLeft);
        } catch (Exception ignored) {
        }
        return o.toString();
    }

    /** v2.4.6 网页可调的原生桥（挂名 window.AIPhoneNative） */
    @Keep
    private class NativeBridge {
        /** 当前安全区（CSS px）。HTML 解析期同步调用——首帧即按安全区布局（消首帧位移）。 */
        @JavascriptInterface
        public String getSafeArea() {
            return safeAreaJson();
        }

        /** v2.4.27（第四十六轮·后台通知根修）①配置下发：
         *  json = { url: "https://xxx"（服务器 origin）, enabled: bool（通知总闸）, dnd: bool（免打扰） }
         *  网页（bg-relay-watcher）启动/每轮 peek/回前台时同步——原生 BgNotifyPoller
         *  据此拉起/停止 10s 轮询线程，在 App 退后台（WebView JS 冻结）时逐条弹
         *  heads-up（机主反馈「点进 APP 通知才出现」的根修）。旧壳/浏览器不存在此方法时
         *  网页端静默跳过，行为与从前完全一致。 */
        @JavascriptInterface
        public void setBgNotifyConfig(final String json) {
            try {
                BgNotifyPoller.setConfig(MainActivity.this, json);
            } catch (Throwable ignored) {
                // 桥异常不影响页面
            }
        }

        /** v2.4.51（机主令「MCP 听你的做」）MCP 常驻通道配置下发：
         *  json = { url: "https://xxx"（服务器 origin）, enabled: bool }。
         *  enabled=true → 拉起 McpClientService（常驻前台服务，HTTP 长轮询连 MCP Server
         *  :3030），把真机能力（通讯录/步数/音量/电量/亮度）暴露成 MCP 标准 Tools——
         *  WebView 退后台冻结时 AI 工具调用照常执行（旧链路 androidBridge 全部
         *  「桥无响应」超时的根治通道）。enabled=false → 停止服务。
         *  旧壳无此方法时网页端静默跳过，走旧 WebView 桥，行为与从前一致。 */
        @JavascriptInterface
        public void setMcpConfig(final String json) {
            try {
                McpClientService.setConfig(MainActivity.this, json);
            } catch (Throwable ignored) {
                // 桥异常不影响页面
            }
        }

        /** v2.4.27（第四十六轮·后台通知根修）②批次认领：返回
         *  { batchKeys: [...] }——退后台期间原生已弹过 heads-up 的批次（与网页守望者
         *  同构的去重键 `${sessionKey}#${count}#${hash}`）并清空队列；网页把它们并入
         *  seen 集合 + 会话横幅抑制，回前台后同一批消息不再弹第二轮（防双弹）。 */
        @JavascriptInterface
        public String consumeBgNotified() {
            try {
                return BgNotifyPoller.consumeNotifiedBatches(MainActivity.this);
            } catch (Throwable t) {
                return "{\"batchKeys\":[]}";
            }
        }

        /** v2.4.28（第四十七轮·后台通知双根修）③叫醒轮询器：网页在后台收到
         *  SSE 接力广播（WebView JS 还活着、但通知已让位原生防双弹）时调用——
         *  原生轮询线程立即拉一轮 + 逐条弹 heads-up（毫秒级，不等下个周期）。
         *  旧壳无此方法时网页静默跳过。 */
        @JavascriptInterface
        public void pokeBgNotify() {
            try {
                BgNotifyPoller.poke();
            } catch (Throwable ignored) {
                // 桥异常不影响页面
            }
        }

        /** v4.7.0 最近聊天会话同步：json = { sessionKey, title }——聊天页挂载时
         *  （registerBgSession）上报，ChatRelayService 前台通知「你的宝宝正在回复」
         *  据此从头像登记簿取该角色的真照片放通知右侧（圆形）。旧壳无此方法时
         *  网页端静默跳过（状态行不带头像，消息通知不受影响）。 */
        @JavascriptInterface
        public void noteLastChatSession(final String json) {
            try {
                org.json.JSONObject o = new org.json.JSONObject(json == null ? "{}" : json);
                ChatRelayService.noteLastSession(
                        o.optString("sessionKey", ""), o.optString("title", ""));
            } catch (Throwable ignored) {
                // 桥异常不影响页面
            }
        }

        /** v2.4.9 壳版本桥：网页据 getShellInfo 是否存在区分新旧壳——新壳系统状态栏已隐藏
         *  （网页自绘状态栏回归显示）；旧壳无此方法，网页维持 v2.4.8 行为（自绘状态栏
         *  隐藏、系统状态栏融入），避免旧 APK 先拿到新 CSS 时出现双状态栏。
         *  v2.4.21：版本同步 85 / 2.4.21（新增 activity-alias 图标四变体 + 换图标桥；
         *  第三十九轮收敛回两变体）。
         *  v2.4.22（第三十九轮）：版本同步 86 / 2.4.22（新增状态栏外观模式桥 setStatusBarMode：
         *  transparent 透明融合=物理系统条常驻透明显示+内容全额安全区避让 / hidden 完全隐藏=
         *  三通道隐藏真全屏）；statusBarMode 字段同步上报当前模式（诊断用，网页以 IndexedDB
         *  为权威源不依赖此字段）。
         *  v2.4.25（第四十二轮）：版本同步 89 / 2.4.25（开屏闪屏对齐情书字标默认图标）。
         *  v2.4.27（第四十六轮）：版本同步 91 / 2.4.27（键盘跟随 adjustResize + 全局布局
         *  兜底测高；后台通知原生轮询 BgNotifyPoller；锁屏遮罩沉浸式 FLAG_LAYOUT_NO_LIMITS）。
         * v2.4.28（第四十七轮）：版本同步 92 / 2.4.28（后台通知双根修：边界轮询竞态修复
         *  + 自适应快速轮询 4s + pokeBgNotify 唤醒桥）。 */
        @JavascriptInterface
        public String getShellInfo() {
            JSONObject o = new JSONObject();
            try {
                o.put("versionCode", 92);
                o.put("versionName", "2.4.28");
                o.put("fullscreen", true); // 壳能力标记：v2.4.9+（系统条可原生隐藏/显示）
                o.put("statusBarMode", statusBarMode); // v2.4.22：当前状态栏外观模式
            } catch (Exception ignored) {
            }
            return o.toString();
        }

        /** v2.4.22（第三十九轮）状态栏外观模式桥（机主规格）：
         *  - mode='transparent' 透明融合：WindowCompat.setDecorFitsSystemWindows(window,false)
         *    + 状态栏背景透明（TRANSPARENT）+ 状态栏常驻显示；图标明暗按 App 主题自动切换
         *    （网页色调探针持续下发，冷启动按 SharedPreferences 记忆值先行）；
         *  - mode='hidden' 完全隐藏：SYSTEM_UI_FLAG_FULLSCREEN + IMMERSIVE_STICKY 三通道
         *    齐藏（含兼容控制器 + FLAG_FULLSCREEN），顶边下拉临时呼出，内容画到挖孔与顶边。
         *  同步写 SharedPreferences——下次冷启动 onCreate 先于网页加载即按记忆模式布局。
         *  非法输入回退 transparent（网页侧已校验，双保险）。 */
        @JavascriptInterface
        public void setStatusBarMode(final String mode) {
            runOnUiThread(() -> applyStatusBarMode(mode, true));
        }

        /** v2.4.21 一键无感换图标（Activity Alias）①查询当前启用图标（第四十一轮五变体）：
         *  返回 '1'~'5'。判定口径：getComponentEnabledSetting 只回「上次设置值」——
         *  ENABLED=启用；DEFAULT=按 Manifest 默认（仅 3 号 enabled=true，其余 false）；
         *  DISABLED / DISABLED_USER=禁用。网页设置页图标网格挂载时先调它对齐选中态
         *  （APK 覆盖安装后别名重置回默认 3 号，与网页偏好可能漂移，以原生为准）。 */
        @JavascriptInterface
        public String getCurrentIcon() {
            try {
                PackageManager pm = getPackageManager();
                String pkg = getPackageName();
                // 第四十一轮：五变体 + 默认启用别名 = 3 号（DEFAULT 态按 Manifest 即 3 启用）
                for (int i = 0; i < 5; i++) {
                    ComponentName cn = new ComponentName(pkg, iconAliasComponent(i));
                    int state = pm.getComponentEnabledSetting(cn);
                    boolean enabled = state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                            || (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && i == 2);
                    if (enabled) return String.valueOf(i + 1);
                }
            } catch (Throwable ignored) {
            }
            return "3";
        }

        /** v2.4.21 一键无感换图标（Activity Alias）②切换：网页传 '1'~'5'（第四十一轮五变体）。
         *  【v2.4.24 卡死根治】返回状态串：'ok'=切换已受理（App 将退回桌面）/
         *  'bad_alias'=壳不认识该别名（旧壳收到新图标号；网页侧立即撤提示层恢复）。
         *  流程（机主规格·安卓标准方案）：
         *  ① 先启目标别名（防全禁断档——全禁时 App 在启动器瞬间无入口）再关其余，
         *    全程 DONT_KILL_APP（切换期间不杀进程，避免 WebView 中途黑屏）；
         *  ② HOME Intent 退回桌面 + 650ms 后 finishAffinity + System.exit(0) 硬退：
         *    进程级退出让启动器立即重查 launcher 组件——旧图标消失、新图标上桌面。
         *  650ms 延迟：给网页把提示层画完 + 服务器偏好 POST 发出（PWA manifest 同步）
         *  + HOME 转场完成的时间；退出时机过早会看到黑屏一闪。 */
        @JavascriptInterface
        public String switchAppIcon(final String aliasId) {
            final int idx = parseIconAliasIndex(aliasId);
            if (idx < 0) return "bad_alias"; // 非法输入：回状态串（网页侧立即恢复，不再卡提示层）
            // 第四十五轮：记住机主的选择（覆盖安装后 restoreIconFromPrefs 据此恢复，
            // 不再每次更新都退回默认 3 号情书字标）
            try {
                getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                        .edit().putString(KEY_ICON_CURRENT, String.valueOf(idx + 1)).apply();
            } catch (Throwable ignored) {
            }
            runOnUiThread(() -> {
                boolean ok = false;
                try {
                    PackageManager pm = getPackageManager();
                    String pkg = getPackageName();
                    // ① 先启目标（防断档）
                    pm.setComponentEnabledSetting(
                            new ComponentName(pkg, iconAliasComponent(idx)),
                            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                            PackageManager.DONT_KILL_APP);
                    // ② 再关其余（同一 MainActivity 的其它别名全部下线——旧图标消失）
                    for (int i = 0; i < 5; i++) {
                        if (i == idx) continue;
                        pm.setComponentEnabledSetting(
                                new ComponentName(pkg, iconAliasComponent(i)),
                                PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                                PackageManager.DONT_KILL_APP);
                    }
                    ok = true;
                } catch (Throwable ignored) {
                }
                if (!ok) return;
                // ③ 强制退回桌面（HOME Intent），随后硬退进程逼启动器重查图标
                try {
                    Intent home = new Intent(Intent.ACTION_MAIN);
                    home.addCategory(Intent.CATEGORY_HOME);
                    home.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(home);
                } catch (Throwable ignored) {
                }
                reHideHandler.postDelayed(() -> {
                    try {
                        finishAffinity();
                    } catch (Throwable ignored) {
                    }
                    System.exit(0);
                }, 650L);
            });
            return "ok";
        }

        /** 第四十五轮：静默恢复图标别名（网页开机自检用）——
         *  网页的图标偏好（IndexedDB）与原生启用态漂移时（覆盖安装后原生被重置回 3 号），
         *  网页调本方法把启用态切回机主所选：不弹 HOME、不退进程，只写记忆 + 切组件，
         *  启动器收到 PACKAGE_CHANGED 自行刷新。返回 'ok' / 'bad_alias'。 */
        @JavascriptInterface
        public String restoreAppIcon(final String aliasId) {
            final int idx = parseIconAliasIndex(aliasId);
            if (idx < 0) return "bad_alias";
            try {
                getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                        .edit().putString(KEY_ICON_CURRENT, String.valueOf(idx + 1)).apply();
                applyIconAlias(MainActivity.this, idx);
                return "ok";
            } catch (Throwable t) {
                return "bad_alias";
            }
        }

        /** 系统状态栏/导航栏图标明暗——状态栏/导航栏可分别设置（v2.4.9 拆分：状态栏已隐藏，
         *  呼出时浮在顶部背景上、用顶部明暗；导航栏在底部、用底部明暗——上下双色壁纸不再错色）：
         *  LIGHT=深色图标配浅背景；DARK=白色图标配深背景；DEFAULT=随系统主题。 */
        @JavascriptInterface
        public void setSystemBarStyles(String statusStyle, String navStyle) {
            applyBarStyle(statusStyle, true);
            applyBarStyle(navStyle, false);
        }

        /** 旧接口（v2.4.6~2.4.8）：状态栏/导航栏同色设置——保留兼容，网页新版改调上面的拆分版 */
        @JavascriptInterface
        public void setSystemBarsStyle(String style) {
            applyBarStyle(style, true);
            applyBarStyle(style, false);
        }

        // v2.4.22（第三十九轮）：applyBarStyle 上移至 MainActivity（applyStatusBarMode
        // 也要调）；桥方法只做委托
    }

    /** 单条系统条的图标明暗（statusBar=true 状态栏 / false 导航栏）。
     *  v2.4.22（第三十九轮）：同步记忆 + SharedPreferences 持久化——透明模式下状态栏
     *  常驻显示，冷启动网页水合前（色调探针接管前）先按记忆值上色，防图标错色闪现；
     *  本方法从 NativeBridge 上移至 MainActivity（applyStatusBarMode 也要调用）。
     *  LIGHT=深色图标配浅背景；DARK=白色图标配深背景；DEFAULT=随系统主题。 */
    private void applyBarStyle(String style, final boolean statusBar) {
        final String norm = style != null ? style.toUpperCase() : null;
        if (norm != null && (norm.equals("LIGHT") || norm.equals("DARK") || norm.equals("DEFAULT"))) {
            if (statusBar) lastStatusStyle = norm; else lastNavStyle = norm;
            try {
                getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                        .edit()
                        .putString(statusBar ? KEY_SB_STATUS_STYLE : KEY_SB_NAV_STYLE, norm)
                        .apply();
            } catch (Throwable ignored) {
            }
        }
        final boolean lightIcons = "DARK".equalsIgnoreCase(norm);
        final boolean isDefault = "DEFAULT".equalsIgnoreCase(norm);
        runOnUiThread(() -> {
            try {
                WindowInsetsControllerCompat ctl = WindowCompat.getInsetsController(
                        getWindow(), getWindow().getDecorView());
                if (isDefault) {
                    boolean night = (getResources().getConfiguration().uiMode
                            & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                            == android.content.res.Configuration.UI_MODE_NIGHT_YES;
                    if (statusBar) ctl.setAppearanceLightStatusBars(!night);
                    else ctl.setAppearanceLightNavigationBars(!night);
                } else {
                    if (statusBar) ctl.setAppearanceLightStatusBars(!lightIcons);
                    else ctl.setAppearanceLightNavigationBars(!lightIcons);
                }
            } catch (Exception ignored) {
            }
        });
    }

    /** 用系统 DownloadManager 下载（公共 Download 目录，通知栏自带进度条），
     *  失败兜底：交给外部浏览器处理。
     *  v2.4.43：下载前静默清理历史残留的更新包（AI-Phone-Update-*.apk），只留本次的；
     *  下载失败时半截文件也一并删除（不留垃圾）。 */
    private void startDownload(String url, String userAgent) {
        try {
            // 旧包全删（AI-Phone.apk 由 DownloadManager 重写覆盖，无需保留）
            NativePerceptionPlugin.cleanupUpdateApks(this, null);
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) request.addRequestHeader("Cookie", cookie);
            if (userAgent != null) request.addRequestHeader("User-Agent", userAgent);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, APK_FILE_NAME);
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                openInBrowser(url);
                return;
            }
            long downloadId = dm.enqueue(request);
            Toast.makeText(this, "开始下载 " + APK_FILE_NAME + "，完成后自动弹出安装",
                    Toast.LENGTH_SHORT).show();
            registerInstallReceiver(dm, downloadId);
        } catch (Exception e) {
            openInBrowser(url);
        }
    }

    /** 下载完成 → FileProvider content:// URI → 调起包安装器。
     *  注意不能直接用 file:// URI（API 24+ FileUriExposedException 崩溃）。 */
    private void registerInstallReceiver(final DownloadManager dm, final long downloadId) {
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
                if (id != downloadId) return;
                try {
                    context.unregisterReceiver(this);
                } catch (Exception ignored) {
                }
                File file = new File(
                        Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                        APK_FILE_NAME);
                if (!file.exists()) return;
                try {
                    Uri uri = FileProvider.getUriForFile(context,
                            context.getPackageName() + ".fileprovider", file);
                    Intent install = new Intent(Intent.ACTION_VIEW);
                    install.setDataAndType(uri, "application/vnd.android.package-archive");
                    install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    install.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(install);
                } catch (Exception e) {
                    // 安装器拉不起（极少见）：至少让用户知道文件在哪
                    Toast.makeText(context, "下载完成：文件在 Download/" + APK_FILE_NAME + "，请手动点击安装",
                            Toast.LENGTH_LONG).show();
                }
            }
        };
        // targetSdk 34+ 必须显式 flag；ACTION_DOWNLOAD_COMPLETE 是系统广播 → RECEIVER_EXPORTED
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        ContextCompat.registerReceiver(this, receiver, filter, ContextCompat.RECEIVER_EXPORTED);
    }

    /** 兜底：把下载 URL 交给系统选择浏览器/下载器处理 */
    private void openInBrowser(String url) {
        try {
            Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(view);
        } catch (Exception e) {
            Toast.makeText(this, "无法启动下载，请在浏览器打开本页重试", Toast.LENGTH_LONG).show();
        }
    }
}
