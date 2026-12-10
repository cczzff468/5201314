'use client';

/**
 * 真机操作底座（v2.0.0 去 Shizuku 化重写）：
 *
 * 全部能力改经 native-perception 的原生桥实现（安卓系统 API + 无障碍服务）：
 *  - 点按/滑动/输入/按键 → AiAccessibilityService（dispatchGesture / ACTION_SET_TEXT /
 *    performGlobalAction）
 *  - 静默截屏 → AiAccessibilityService.takeScreenshot（API 30+，免授权弹窗）
 *  - 前台应用 → 无障碍事件流（实时）/ UsageStats 兜底
 *  - 应用锁定 → LockOverlayService（UsageStats 3s 轮询 + 悬浮窗全屏遮罩）
 *  - 拉起应用/拉回本 App → PackageManager LaunchIntent / FLAG_ACTIVITY_NEW_TASK
 *  - 电量/音量 → BatteryManager / AudioManager；通知/短信 → 通知环形缓冲 / ContentResolver
 *
 * 旧 Shizuku shell 通道（input/am/pm/monkey/dumpsys/media/wm 白名单执行）全部退役；
 * 「强杀应用」无公开 API 等价物（需 shell 权限），如实报不可用并建议用「锁定」替代。
 *
 * Web 模式（默认）完全不经过本模块——device-autonomy.executePhoneOp 里按
 * aiActionTarget 分流；本文件的 UI 类函数要求原生环境 + 无障碍服务已开启。
 */

import {
  isNativePerception,
  nativeA11yInput,
  nativeA11yKey,
  nativeA11yScreenshot,
  nativeA11ySwipe,
  nativeA11yTap,
  nativeBringToFront,
  nativeControlMedia,
  nativeCreateCalendarEvent,
  nativeDownloadFile,
  nativeGetCurrentActivity,
  nativeGetBatteryStatus,
  nativeGetBrightness,
  nativeGetForegroundApp,
  nativeGetNetworkInfo,
  nativeGetNowPlaying,
  nativeGetRealCalendarEvents,
  nativeGetRealLocation,
  nativeGetRecentNotifications,
  nativeGetRecentSMS,
  nativeGetScreenSize,
  nativeGetSleepData,
  nativeGetStepCount,
  nativeGetVolume,
  nativeListFiles,
  nativeListInstalledApps,
  nativeLockApp,
  nativeMakePhoneCall,
  nativeOpenSystemApp,
  nativeOpenSystemSetting,
  nativeReadFileContent,
  nativeSaveTextToFile,
  nativeSearchRealContact,
  nativeSendSMS,
  nativeSetBrightness,
  nativeSetRealAlarm,
  nativeSetRingerMode,
  nativeSetVolume,
  nativeSetVolumeStream,
  nativeStartCountdown,
  nativeToggleFlashlight,
  nativeUnlockApp,
} from './native-perception';
import {
  activityRecognitionPermission,
  callPhonePermission,
  contactsPermission,
  mediaFilesPermission,
  requestActivityRecognitionPermission,
  requestCallPhonePermission,
  requestContactsPermission,
  requestMediaFilesPermission,
  requestSendSmsPermission,
  requestSmsPermission,
  sendSmsPermission,
  smsPermission,
  type RuntimePermResult,
} from './native-perception';
import { useSettings } from './store';
import { devNotifyKeyOf, isNotifyConsumed, noteShownNotifyKeys } from './notify-consumed';

export type DeviceOpResult = { ok: boolean; text: string };

/**
 * v2.4.48 工具执行时自动补授运行时权限（照 v2.4.3 日历先例推广到全部工具）：
 * 机主实测「日历/闹钟能跑通但通讯录/短信/步数/文件用不了」的根因——这批工具是危险
 * 权限，从没弹过授权框就没授予，原生直接 no-permission 拒绝；日历能通正是因为它执行
 * 前会自动弹框。现在全部工具执行前探测 → 未授予自动弹系统授权框（App 恒在前台，
 * 机主点允许即可）→ 授予后本次直接执行成功。
 * 探测失败（浏览器/旧 APK 无对应方法）不拦执行（原生侧自有 no-permission 如实报错）。
 * 返回 true = 已授予/探测失败不拦；false = 机主明确拒绝。
 */
async function ensureRuntimePermission(
  probe: () => Promise<RuntimePermResult | null>,
  request: () => Promise<RuntimePermResult | null>,
): Promise<boolean> {
  try {
    const st = await probe();
    if (!st || st.granted) return true; // 已授予 / 探测失败不拦执行
    const r = await request(); // 弹系统授权框（62s 超时等机主点击）
    return Boolean(r?.granted);
  } catch {
    return true; // 探测异常不拦执行（原生侧如实报错）
  }
}

/** 本 APP 包名（锁定名单禁锁主体） */
export const OWN_PKG = 'com.z.aiphone';

/** 永不锁定/强杀名单（锁屏界面/系统 UI/自身/拨号：盖住锁屏 = 变砖） */
export const NEVER_LOCK_PKGS = [
  'com.z.aiphone',
  'com.android.systemui',
  'com.android.phone',
  'com.android.dialer',
  'com.android.incallui',
  'com.android.settings',
];

/** 无障碍/原生通道失败的统一文案（reason → 人话） */
function a11yGateText(reason?: string): string {
  if (reason === 'no-a11y') return '无障碍服务未开启：去 设置 › 权限给予 › 无障碍服务 开启「AI 手机操控与感知」（一次开启终身有效）';
  if (reason === 'not-supported') return '此功能需要 Android 11（API 30）及以上，静默截屏在更低版本不可用';
  if (reason === 'no-permission') return '缺少对应系统权限：去 设置 › 权限给予 逐项开启';
  if (reason === 'no-overlay-permission') return '悬浮窗权限未开启：去 设置 › 权限给予 › 悬浮窗权限 开启后才能全屏拦截';
  if (reason === 'no-write-settings') return '「修改系统设置」权限未开启：去 设置 › 权限给予 › 修改系统设置 打开开关后才能调亮度/设静音';
  if (reason === 'no-audio-manager') return '读不到音频服务（系统异常，稍后重试）';
  if (reason === 'no-focus') return '当前没有焦点输入框（先点一下要输入的输入框）';
  if (reason === 'not-editable') return '焦点处不是可编辑输入框';
  if (reason === 'not-found') return '应用未安装（找不到启动入口）';
  if (reason === 'old-apk') return 'APP 版本过旧：去 设置 › APP 更新 升级到 v2.0.0 及以上';
  if (reason) return `原生通道失败：${reason}`;
  return '原生通道失败';
}

/** 前置检查：必须原生环境（浏览器里直接给可读话术，不浪费桥超时） */
export function requireDevice(): DeviceOpResult | null {
  if (!isNativePerception()) {
    return { ok: false, text: '当前在浏览器里，无法操控真机——请用 APP（APK）打开，或在 设置 › 权限给予 把 AI 动手范围切回「网站里面」' };
  }
  return null;
}

// ================= 动手（UI 级操作：无障碍 dispatchGesture） =================

/** 点按坐标（无障碍手势） */
export async function labTap(x: number, y: number): Promise<DeviceOpResult> {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, text: '坐标不合法' };
  const r = await nativeA11yTap(x, y);
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!r.ok) return { ok: false, text: `点按失败：${a11yGateText(r.reason)}` };
  return { ok: true, text: `已点按 (${Math.round(x)}, ${Math.round(y)})` };
}

/** 滑动 (x1,y1) → (x2,y2)，duration 毫秒（无障碍手势） */
export async function labSwipe(x1: number, y1: number, x2: number, y2: number, duration = 300): Promise<DeviceOpResult> {
  const r = await nativeA11ySwipe(x1, y1, x2, y2, duration);
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!r.ok) return { ok: false, text: `滑动失败：${a11yGateText(r.reason)}` };
  return { ok: true, text: `已滑动 (${Math.round(x1)},${Math.round(y1)})→(${Math.round(x2)},${Math.round(y2)})` };
}

/** 常用按键 → 无障碍全局动作名（标记命令「按键:返回/主页/…」映射用） */
export const KEY_WORDS: Record<string, string> = {
  返回: 'back',
  back: 'back',
  主页: 'home',
  home: 'home',
  桌面: 'home',
  多任务: 'recents',
  切换: 'recents',
  appswitch: 'recents',
  recents: 'recents',
  通知: 'notifications',
  notifications: 'notifications',
  通知栏: 'notifications',
  锁屏: 'lock',
  lock: 'lock',
};

/**
 * 按键（无障碍 performGlobalAction）：
 * 支持返回/主页/多任务/通知栏/锁屏；音量类经 AudioManager 处理；
 * 其余按键（回车/删除/媒体键）无公开 API 等价物 → 如实报不可用。
 */
export async function labKey(keycode: number | string): Promise<DeviceOpResult> {
  const raw = String(keycode).trim().toLowerCase();
  const action = KEY_WORDS[raw] ?? KEY_WORDS[String(keycode)] ?? raw;
  if (action === '音量加' || action === 'volumeup' || action === '24') return volumeStep(1);
  if (action === '音量减' || action === 'volumedown' || action === '25') return volumeStep(-1);
  const r = await nativeA11yKey(action);
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!r.ok) {
    if (['back', 'home', 'recents', 'notifications', 'lock', 'power_dialog', 'quick_settings'].includes(action)) {
      return { ok: false, text: `按键失败：${a11yGateText(r.reason)}` };
    }
    return { ok: false, text: `按键「${keycode}」不支持：无障碍通道只支持 返回/主页/多任务/通知栏/锁屏（回车/删除/媒体键等无公开 API）` };
  }
  return { ok: true, text: `已按按键 ${keycode}` };
}

/** 音量步进（AudioManager；±1 档——按真机真实档位直设，不走 0-15 换算防降档） */
async function volumeStep(dir: 1 | -1): Promise<DeviceOpResult> {
  const r = await nativeGetVolume();
  if (r?.ok && typeof r.volume === 'number') {
    const max = typeof r.max === 'number' && r.max > 0 ? r.max : 15;
    const target = Math.max(0, Math.min(max, r.volume + dir));
    const rr = await nativeSetVolume(target);
    if (rr === null) return { ok: false, text: '桥无响应（原生调用超时）' };
    if (!rr.ok) return { ok: false, text: `音量调节失败：${a11yGateText(rr.reason)}` };
    const finalVol = typeof rr.volume === 'number' ? rr.volume : target;
    return { ok: true, text: `媒体音量已${dir > 0 ? '加' : '减'}一档（${finalVol}/${max}）` };
  }
  return { ok: false, text: '音量调节失败（原生通道不可用）' };
}

/** 输入文字（无障碍 ACTION_SET_TEXT：向当前焦点输入框整体注入，原生支持中文/emoji） */
export async function deviceInputText(text: string): Promise<DeviceOpResult> {
  const s = text.trim();
  if (!s) return { ok: false, text: '要输入的内容为空' };
  const r = await nativeA11yInput(s);
  if (r === null) return { ok: false, text: '输入失败：原生桥无响应' };
  if (!r.ok) return { ok: false, text: `输入失败：${a11yGateText(r.reason)}` };
  return { ok: true, text: `已输入：${s}` };
}

/** 还原输入法（v2.0.0 起 no-op：无障碍 SET_TEXT 不切换输入法，保留函数兼容旧调用方） */
export async function restoreIme(): Promise<void> {
  /* no-op */
}

// v3.0（机主令「彻底删除原生打开 App」）：labOpenApp 已删除——拉起真机 App 的通道
// 全面下线，外部跳转改走 card-link-router 的原生 openUrl（Intent.ACTION_VIEW）。
/** 把本 App 强行拉到前台（吃醋拉回/切回聊天）；v2.2.0 原生侧后台启动限制三段修复 */
export async function labBringToFront(): Promise<DeviceOpResult> {
  const r = await nativeBringToFront();
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!r.ok) {
    if (r.reason === 'background-blocked-no-overlay') {
      return {
        ok: false,
        text: '手机系统不允许后台直接拉起 APP（Android 10+ 安全限制）：已发一条高优先级通知，TA 点一下就能回到聊天。想彻底解锁后台拉回：去 设置 › 权限给予 开启「悬浮窗权限」',
      };
    }
    return { ok: false, text: `拉回失败：${a11yGateText(r.reason)}` };
  }
  // via: foreground/overlay-exempt = 直接切回；notification = 通知兑底（已弹横幅）
  if (r.via === 'notification') {
    return { ok: true, text: '已弹高优先级通知把 TA 喊回来（系统不允许后台硬拉，点通知即回聊天）' };
  }
  return { ok: true, text: '已把 Cove 拉到前台' };
}

/**
 * 强杀真机 App —— v2.0.0 去 Shizuku 化后不可用（am force-stop 需要 shell 权限，
 * 普通应用无公开 API 等价物）。如实报不可用，建议用「锁定」替代。
 */
export async function labForceStop(_pkg: string): Promise<DeviceOpResult> {
  return {
    ok: false,
    text: '去 Shizuku 化后普通应用无法强杀其他应用（系统安全限制）——可改用「锁定应用」：全屏遮罩拦截，效果更强',
  };
}

// ================= 看见（只读探测：原生系统 API） =================

/** 静默截屏（无障碍 takeScreenshot API 30+）：ok 时 text 为说明、image 为 dataURL */
export async function labScreencap(): Promise<DeviceOpResult & { image?: string }> {
  const r = await nativeA11yScreenshot();
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (r.ok && r.frame) return { ok: true, text: '截屏成功（无障碍静默截屏）', image: r.frame };
  return { ok: false, text: `截屏失败：${a11yGateText(r.reason)}` };
}

/** 屏幕分辨率（原生 DisplayMetrics；滑动/识屏坐标换算用） */
export async function labScreenSize(): Promise<{ w: number; h: number } | null> {
  const r = await nativeGetScreenSize();
  if (r?.ok && r.width && r.height) return { w: r.width, h: r.height };
  return null;
}

/** 实时前台应用（无障碍事件流优先，UsageStats 兜底） */
export async function labForegroundApp(): Promise<DeviceOpResult> {
  const r = await nativeGetForegroundApp();
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (r.ok && r.app) {
    const via = r.via === 'a11y' ? '（无障碍实时）' : '（使用情况兜底）';
    return { ok: true, text: `前台应用：${r.app}${r.name && r.name !== r.app ? `（${r.name}）` : ''}${via}` };
  }
  if (r.reason === 'no-permission') {
    return { ok: false, text: '查不到前台应用：需要开启「使用情况访问」或「无障碍服务」任一项（设置 › 权限给予）' };
  }
  return { ok: false, text: `前台应用查询失败：${a11yGateText(r.reason)}` };
}

/** 电量状态（BatteryManager 粘性广播） */
export async function labBattery(): Promise<DeviceOpResult> {
  const r = await nativeGetBatteryStatus();
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (r.ok && typeof r.level === 'number' && r.level >= 0) {
    return { ok: true, text: `电量 ${r.level}%${r.charging ? '（充电中）' : ''}` };
  }
  return { ok: false, text: `电量查询失败：${a11yGateText(r.reason)}` };
}

/** 音量档位（AudioManager STREAM_MUSIC；v2.11 改报百分比+档位双口径，配合 setVolume 0-100 百分比语义） */
export async function labVolume(): Promise<DeviceOpResult> {
  const r = await nativeGetVolume();
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (r.ok && typeof r.volume === 'number') {
    const max = typeof r.max === 'number' && r.max > 0 ? r.max : 15;
    const pct = Math.round((r.volume / max) * 100);
    return { ok: true, text: `媒体音量：${pct}%（档位 ${r.volume}/${max}；调大调小用 setVolume 填 0-100 的百分比）` };
  }
  return { ok: false, text: `音量查询失败：${a11yGateText(r.reason)}` };
}

/**
 * 调媒体音量（v2.11 百分比换算根修）：
 * 入参 percent 为 0-100 的通用百分比（0=静音，100=该手机实际最大），
 * 经原生查询真机 STREAM_MUSIC 实际最大档位换算成真实档位再设——
 * 修复旧版「硬钳 0-15」在最大档 20~30 的机型上「调大反而变小/调了没变化」的根因
 * （旧版：当前 18/30，AI 调大设 15 → 音量反降；当前 15 档再设 15 → 无变化）。
 */
export async function labSetVolume(percent: number): Promise<DeviceOpResult> {
  const pct = Math.max(0, Math.min(100, Math.round(percent)));
  // 查真机实际最大档位（失败兜底 15 档直设——原生侧仍会按真实 max 钳制）
  let max = 15;
  try {
    const g = await nativeGetVolume();
    if (g?.ok && typeof g.max === 'number' && g.max > 0) max = g.max;
  } catch {
    /* 查询失败按 15 档近似换算 */
  }
  const target = Math.max(0, Math.min(max, Math.round((pct / 100) * max)));
  const r = await nativeSetVolume(target);
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!r.ok) {
    // v2.4.48 写后回读验证失败（ROM 拦截/钳制）：如实报告实际生效档位，绝不谎报成功
    // v2.4.52（机主令）：删掉「可能被勿扰模式…」猜测文案——只报系统回读的客观事实；
    // system-error（SecurityException 等真实系统异常）原样转述类名与消息，绝不吞错
    if (r.reason === 'rom-blocked') {
      return { ok: false, text: `音量没调到位：系统回读实际生效 ${r.volume ?? '?'}/${max} 档（目标 ${target} 档），系统未返回原因——可以按音量键手动确认一下` };
    }
    if (r.reason === 'system-error' || r.reason === 'error') {
      const detail = typeof (r as { detail?: string }).detail === 'string' ? (r as { detail?: string }).detail : '';
      return { ok: false, text: `音量调节失败：${detail || '系统返回了错误但没说明原因'}` };
    }
    return { ok: false, text: `音量调节失败：${a11yGateText(r.reason)}` };
  }
  const finalVol = typeof r.volume === 'number' ? r.volume : target;
  const finalPct = Math.round((finalVol / max) * 100);
  return { ok: true, text: `媒体音量已调到 ${finalPct}%（档位 ${finalVol}/${max}，已回读系统确认生效）` };
}

/** 查屏幕亮度（Settings.System；percent 1-100 + 自动/手动模式） */
export async function labGetBrightness(): Promise<DeviceOpResult> {
  const r = await nativeGetBrightness();
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!r.ok) return { ok: false, text: `亮度查询失败：${a11yGateText(r.reason)}` };
  return { ok: true, text: `屏幕亮度：${r.percent}%（${r.auto ? '自动亮度开' : '手动'}）` };
}

/** 调屏幕亮度（percent 1-100；原生先切手动亮度模式再写 SCREEN_BRIGHTNESS，防全黑钳 2-255） */
export async function labSetBrightness(percent: number): Promise<DeviceOpResult> {
  const v = Math.max(1, Math.min(100, Math.round(percent)));
  const r = await nativeSetBrightness(v);
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!r.ok) return { ok: false, text: `亮度调节失败：${a11yGateText(r.reason)}` };
  return { ok: true, text: `屏幕亮度已调到 ${r.percent ?? v}%` };
}

/** 设置铃声模式（silent/vibrate/normal；ringerMode 优先，静音降级零铃声量） */
export async function labSetRingerMode(mode: 'silent' | 'vibrate' | 'normal'): Promise<DeviceOpResult> {
  const label = mode === 'silent' ? '静音' : mode === 'vibrate' ? '振动' : '正常响铃';
  const r = await nativeSetRingerMode(mode);
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!r.ok) return { ok: false, text: `铃声模式设置失败：${a11yGateText(r.reason)}` };
  return { ok: true, text: `铃声模式已设为${label}${r.via === 'ring-volume' ? '（铃声量方式）' : ''}` };
}

/** 指定音量流调音（alarm/ring/call；百分比语义，原生按流实际最大档换算——
 *  v2.3.0 机主需求：媒体/闹钟/通话音量分开调） */
export async function labSetVolumeStream(
  percent: number,
  stream: 'alarm' | 'ring' | 'call',
): Promise<DeviceOpResult> {
  const pct = Math.max(0, Math.min(100, Math.round(percent)));
  const label = stream === 'alarm' ? '闹钟' : stream === 'ring' ? '铃声' : '通话';
  const r = await nativeSetVolumeStream(pct, stream);
  if (!r.ok) return { ok: false, text: `${label}音量调节失败：${a11yGateText(r.reason)}` };
  return { ok: true, text: `${label}音量已调到 ${pct}%（档位 ${r.volume}/${r.max}）` };
}

// ================= v2.3.0 原生系统级工具（AI 系统管家） =================

/** 定系统闹钟（AlarmClock.ACTION_SET_ALARM 标准协议——直接进系统时钟，绝不找包名）。
 * v2.4.1 友好失败（机主规格：拉起失败提示「请手动允许设置闹钟权限」，绝不闪红色系统错误） */
export async function labSetRealAlarm(hour: number, minute: number, label?: string): Promise<DeviceOpResult> {
  const h = Math.max(0, Math.min(23, Math.round(hour)));
  const m = Math.max(0, Math.min(59, Math.round(minute)));
  const r = await nativeSetRealAlarm(h, m, label);
  if (!r.ok) {
    const permGuide = '请手动允许设置闹钟权限：打开手机 设置 › 应用管理 › 时钟 › 权限/自启动（允许后台弹出/显示悬浮窗），或直接打开「时钟」App 手动定一下这个时间';
    const why =
      r.reason === 'bad-params'
        ? '时间参数没传对（hour 要 0-23、minute 要 0-59 的整数）'
        : r.reason === 'no-handler'
          ? `这台手机上没有响应「定闹钟」标准指令的应用（可能被 ROM 阉割）——${permGuide}`
        : r.reason === 'show-alarms'
          ? `这台手机的时钟不收「直接定闹钟」指令，已帮你打开了闹钟页面——${permGuide}`
        : r.reason === 'security'
          ? `系统拒绝了这次闹钟写入——${permGuide}`
          : r.reason === 'start-failed'
            ? `拉起系统时钟失败——${permGuide}`
            : a11yGateText(r.reason);
    return { ok: false, text: `定闹钟失败：${why}` };
  }
  const mm = String(m).padStart(2, '0');
  return { ok: true, text: `已在系统时钟里定好闹钟：${h}:${mm}${label ? `（${label.slice(0, 30)}）` : ''}——打开手机时钟就能看到` };
}

/** 系统倒计时（AlarmClock.ACTION_SET_TIMER 标准协议） */
export async function labStartCountdown(seconds: number, label?: string): Promise<DeviceOpResult> {
  const s = Math.max(1, Math.round(seconds));
  const r = await nativeStartCountdown(s, label);
  if (!r.ok) {
    return {
      ok: false,
      text: `倒计时设置失败：${r.reason === 'no-handler' ? '手机上没有标准计时器应用（罕见）' : a11yGateText(r.reason)}`,
    };
  }
  const min = Math.floor(s / 60);
  const sec = s % 60;
  const human = min >= 1 ? (sec > 0 ? `${min} 分 ${sec} 秒` : `${min} 分钟`) : `${s} 秒`;
  return { ok: true, text: `已在系统时钟里开好倒计时：${human}${label ? `（${label.slice(0, 30)}）` : ''}——到点手机会响` };
}

/** 写系统日历（CalendarContract 直写；失败降级日历应用预填）。
 * v2.4.3 根修（机主实测「加日程失败」）：WRITE_CALENDAR 运行时权限从未授予时旧版必
 * SecurityException——现在写入前先自动弹系统授权框（聊天中 App 恒在前台，机主点
 * 允许即可）；拒绝/超时不拦写入，原生侧自动降级 ACTION_INSERT 拉起日历应用预填。 */
export async function labCreateCalendarEvent(opts: {
  title: string;
  beginTs?: number;
  endTs?: number;
  location?: string;
  allDay?: boolean;
}): Promise<DeviceOpResult> {
  // v2.4.3 权限自动补授：未授予 → 弹一次系统授权框（App 在前台时才会弹）
  try {
    const permMod = await import('./native-perception');
    const st = await permMod.calendarPermission();
    if (st && !st.granted) {
      await permMod.requestCalendarPermission();
    }
  } catch {
    /* 权限探测失败不拦写入（原生侧还有降级） */
  }
  const r = await nativeCreateCalendarEvent(opts);
  if (!r.ok) {
    return {
      ok: false,
      text: `日程写入失败（真实原因）：${
        r.reason === 'no-permission'
          ? '日历权限未开启：去 设置 › 权限给予 › 日历 开启'
          : r.reason === 'no-calendar-app'
            ? '手机上没有日历应用'
            : r.reason === 'old-apk'
              ? '原生接口未挂载：当前 APK 还没带上写系统日历的方法（到 设置 › 关于本机 › 检查更新 升级后再试）'
              : r.reason === 'phone-call'
                ? '通话进行中，日历写入被暂停（通话结束后可重试）'
                : `原生通道调用失败（${String(r.reason || '未知错误')}）——把括号里的错误原样告诉机主，不要猜测原因`
      }`,
    };
  }
  const begin = opts.beginTs ? new Date(opts.beginTs) : null;
  const when = begin
    ? `${begin.getMonth() + 1}月${begin.getDate()}日 ${String(begin.getHours()).padStart(2, '0')}:${String(begin.getMinutes()).padStart(2, '0')}`
    : '稍后';
  if (r.via === 'intent') {
    return { ok: true, text: `已打开日历并预填好日程「${opts.title.slice(0, 30)}」（${when}）——机主在日历里点一下保存就存进系统日历了` };
  }
  return { ok: true, text: `已写进系统日历：${r.calendar ? `${r.calendar}·` : ''}「${opts.title.slice(0, 30)}」（${when}）——打开手机日历就能看到` };
}

/** 读真机系统日历某天日程（需 READ_CALENDAR；未授权自动弹授权框） */
export async function labGetRealCalendarEvents(date?: string): Promise<DeviceOpResult> {
  try {
    const permMod = await import('./native-perception');
    const st = await permMod.calendarPermission();
    if (st && !st.granted) {
      await permMod.requestCalendarPermission();
    }
  } catch {
    /* 权限探测失败不拦查询 */
  }
  const r = await nativeGetRealCalendarEvents(date);
  if (!r.ok) {
    return {
      ok: false,
      text: `日历查询失败：${
        r.reason === 'no-permission'
          ? '日历权限未开启：去 设置 › 权限给予 › 日历 开启'
          : r.reason === 'old-apk'
            ? '当前安装的 APK 版本过旧，读不了系统日历——请到 设置 › 关于本机 › 检查更新 升级到最新 APK'
            : a11yGateText(r.reason)
      }`,
    };
  }
  const list = r.events ?? [];
  if (list.length === 0) return { ok: true, text: '系统日历里这天没有日程安排' };
  const fmtTs = (ts: number) => {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const rows = list
    .slice(0, 15)
    .map((e) => `· ${e.allDay ? '全天' : `${fmtTs(e.begin)}-${fmtTs(e.end)}`} ${e.title}${e.location ? `（${e.location}）` : ''}`);
  return { ok: true, text: `【真机系统日历日程】\n${rows.join('\n')}` };
}

/** 看机主现在在听什么歌（网易云/QQ音乐/Spotify 等后台播放中） */
export async function labGetNowPlaying(): Promise<DeviceOpResult> {
  const r = await nativeGetNowPlaying();
  if (r.reason === 'old-apk') {
    return { ok: false, text: '读不到正在听的歌：当前安装的 APK 版本过旧，没有听歌感知能力——请到 设置 › 关于本机 › 检查更新 升级到最新 APK' };
  }
  if (r.needPermission) {
    return { ok: false, text: '读不到歌单信息：「通知使用权」未开启——去 设置 › 权限给予 › 通知使用权 开启后，我就能知道你在听什么歌了' };
  }
  if (r.connecting) {
    return { ok: false, text: '正在连接媒体监听（刚开启权限/刚重启），几秒后再问我一次' };
  }
  if (!r.ok)
    return {
      ok: false,
      text: '读不到正在听的歌：原生通道失败（若一直失败，到 设置 › 关于本机 › 检查更新 升级到最新 APK 后重试）',
    };
  const p = r.playing;
  if (!p || (!p.title && p.state !== 'playing')) {
    return { ok: true, text: '现在没有任何 App 在放歌' };
  }
  const state = p.state === 'playing' ? '正在播放' : '暂停中';
  return {
    ok: true,
    text: `机主现在正在用【${p.app || '音乐App'}】听歌：
《${p.title || '未知歌曲'}》- ${p.artist || '未知歌手'}${p.album ? `（专辑：${p.album}）` : ''}\n状态：${state}`,
  };
}

/** 帮机主切歌/暂停/继续（真机后台音乐 App 的媒体控制） */
export async function labControlRealMedia(action: 'next' | 'prev' | 'play' | 'pause' | 'toggle'): Promise<DeviceOpResult> {
  const verbs: Record<string, string> = {
    next: '切到下一首',
    prev: '切回上一首',
    play: '继续播放',
    pause: '暂停播放',
    toggle: '切换播放/暂停',
  };
  const r = await nativeControlMedia(action);
  if (!r.ok) {
    if (r.reason === 'no-media-permission') {
      return { ok: false, text: '控制不了音乐：「通知使用权」未开启——去 设置 › 权限给予 › 通知使用权 开启' };
    }
    if (r.reason === 'old-apk')
      return { ok: false, text: '控制不了音乐：当前安装的 APK 版本过旧——请到 设置 › 关于本机 › 检查更新 升级到最新 APK' };
    if (r.reason === 'connecting') return { ok: false, text: '正在连接媒体监听，几秒后再试' };
    if (r.reason === 'no-active-session') return { ok: false, text: '现在没有正在播放的音乐（机主没在听歌）' };
    return { ok: false, text: `切歌失败：${a11yGateText(r.reason)}` };
  }
  return { ok: true, text: `已${verbs[action] ?? '操作'}——机主的耳机里应该已经变了` };
}

/** 拨打电话（CALL_PHONE 已授直接拨；未授先自动弹授权框，拒绝/失败拉拨号盘预填） */
export async function labMakePhoneCall(phoneNumber: string): Promise<DeviceOpResult> {
  // v2.4.48 自动补授：未授时自动弹「拨打电话」授权框（App 在前台），机主点允许即直接拨
  await ensureRuntimePermission(callPhonePermission, requestCallPhonePermission);
  const r = await nativeMakePhoneCall(phoneNumber);
  if (!r.ok) return { ok: false, text: `拨号失败：${a11yGateText(r.reason)}` };
  if (r.via === 'dialer') {
    return { ok: true, text: `已拉起拨号盘并填好号码 ${phoneNumber}（未授直接拨打权限——机主点一下拨号键就打出去；想让我直接拨就去 设置 › 权限给予 › 拨打电话 开启）` };
  }
  return { ok: true, text: `正在直接拨打电话：${phoneNumber}` };
}

/** 发短信（SEND_SMS 已授静默发；未授先自动弹授权框，拒绝/失败拉短信应用预填） */
export async function labSendSMS(phoneNumber: string, message: string): Promise<DeviceOpResult> {
  // v2.4.48 自动补授：未授时自动弹「发送短信」授权框，机主点允许即静默发
  await ensureRuntimePermission(sendSmsPermission, requestSendSmsPermission);
  const r = await nativeSendSMS(phoneNumber, message);
  if (!r.ok) return { ok: false, text: `短信发送失败：${a11yGateText(r.reason)}` };
  if (r.via === 'compose') {
    return { ok: true, text: `已打开短信应用并填好给 ${phoneNumber} 的内容（未授静默发送权限——机主点一下发送就发出去了；想让我静默发就去 设置 › 权限给予 › 发送短信 开启）` };
  }
  return { ok: true, text: `短信已静默发出：给 ${phoneNumber} 发了「${message.slice(0, 60)}」` };
}

/** 查真机通讯录（按名字模糊匹配；未授自动弹「通讯录」授权框，拒绝时如实报错）
 *  v4.4（机主令「修复通讯录超时与失败」）：原生侧 3 秒硬超时（查询卡死不再拖满桥超时）；
 *  每次调用打印 [原生通讯录] 排查日志（权限→查询→结果→耗时）——到底是没权限、
 *  卡死了、还是没把数据传给大模型，一眼可见。 */
export async function labSearchRealContact(name: string): Promise<DeviceOpResult> {
  const t0 = Date.now();
  // v2.4.48 自动补授：未授时自动弹「通讯录」授权框（机主实测「查通讯录用不了」的根因
  // ——从未弹过授权框就没授予，原生直接 no-permission 拒绝）
  const granted = await ensureRuntimePermission(contactsPermission, requestContactsPermission);
  console.info(`[原生通讯录] 查「${name}」· 权限=${granted ? '已授' : '未授/被拒'} · 耗时${Date.now() - t0}ms`);
  if (!granted) {
    return { ok: false, text: '通讯录查询失败：机主刚拒绝了通讯录授权（再试一次并在弹窗里点「允许」，或去 设置 › 应用 › 权限 › 通讯录 手动开启）' };
  }
  const r = await nativeSearchRealContact(name);
  console.info(`[原生通讯录] 原生返回 ok=${r.ok} count=${r.contacts?.length ?? 0} reason=${r.reason ?? '-'} · 总耗时${Date.now() - t0}ms`);
  if (!r.ok) {
    const why =
      r.reason === 'no-permission'
        ? '通讯录权限未开启：去 设置 › 权限给予 › 通讯录 开启'
        : r.reason === 'timeout'
          ? '通讯录查询超时（3 秒内原生查询没返回——系统通讯录库可能正被其它应用占用，稍后再试一次）'
          : a11yGateText(r.reason);
    return { ok: false, text: `通讯录查询失败：${why}` };
  }
  const list = r.contacts ?? [];
  if (list.length === 0) return { ok: true, text: `通讯录里没有找到叫「${name}」的联系人` };
  // v5.0（机主令「根据人设记忆上下文回答」）：空名字/空号码的脏记录如实处理——
  // 全空不再输出「名字：号码：」这种空模板行；有值的正常列，末尾附人设化转述提醒
  // （弱模型直接复读统计行的根修——工具结果里带一句汇报口径）。
  const clean = list
    .map((c) => ({ name: (c.name ?? '').trim(), phone: (c.phone ?? '').trim(), type: (c.type ?? '').trim() }))
    .filter((c) => c.name || c.phone);
  if (clean.length === 0) {
    return {
      ok: true,
      text: `通讯录查到 ${list.length} 条记录但名字和号码都是空的（可能是系统通讯录被厂商权限限制或记录无姓名/号码）——如实告诉机主查到了空记录，别输出「名字：号码：」这种空模板。`,
    };
  }
  const rows = clean.slice(0, 10).map((c) => `${c.name || '（未存名字）'}：${c.phone || '（未存号码）'}${c.type ? `（${c.type}）` : ''}`);
  return {
    ok: true,
    text: `通讯录找到 ${clean.length} 位：\n${rows.join('\n')}\n（汇报口径：结合你的人设和记忆里跟TA的关系，用自己的话把这些联系人告诉机主——如「找到妍妍啦，号码是138…」；绝不复读「通讯录找到N位」这种机器统计行，也绝不输出空模板。）`,
  };
}

/** 手电筒开关 */
export async function labToggleFlashlight(on: boolean): Promise<DeviceOpResult> {
  const r = await nativeToggleFlashlight(on);
  if (!r.ok) {
    return {
      ok: false,
      text: `手电筒操作失败：${r.reason === 'no-flash' ? '手机没有闪光灯（或不支持手电筒）' : a11yGateText(r.reason)}`,
    };
  }
  return { ok: true, text: `手电筒已${r.on ?? on ? '打开' : '关闭'}` };
}

/** 真实 GPS 定位（需位置权限） */
export async function labGetRealLocation(): Promise<DeviceOpResult> {
  const r = await nativeGetRealLocation();
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!r.ok) {
    return {
      ok: false,
      text: `定位失败：${r.reason === 'no-permission' ? '位置权限未开启：去 设置 › 权限给予 › 位置信息 开启' : r.reason === 'no-fix' ? '暂时拿不到定位（GPS 信号弱/定位服务未开，稍后再试）' : a11yGateText(r.reason)}`,
    };
  }
  const parts = [`GPS 定位成功：${r.city ?? '未知城市'}，经纬度 ${r.lat?.toFixed(4)}, ${r.lng?.toFixed(4)}（精度约 ${r.accuracy ?? '?'} 米）`];
  if (r.address) parts.push(`地址：${r.address.slice(0, 80)}`);
  return { ok: true, text: parts.join('\n') };
}

/** 系统应用直达（时钟/闹钟/日历/计算器…标准 Intent，不找包名） */
export async function labOpenSystemApp(name: string): Promise<DeviceOpResult> {
  const r = await nativeOpenSystemApp(name);
  if (!r.ok) {
    return {
      ok: false,
      text: `打开失败：${r.reason === 'unknown-app' ? `不认识「${name}」这个系统应用（可试：时钟/闹钟/日历/计算器/设置/相机/图库/联系人/拨号/短信/浏览器）` : a11yGateText(r.reason)}`,
    };
  }
  return { ok: true, text: `已打开系统「${name}」（标准系统入口直连）` };
}

// ================= v2.4.2 健康运动 / 文件管理 / 网络下载 / 系统设置 / 网络信息 =================

/** 今日步数（TYPE_STEP_COUNTER 硬件计步 + 今日零点基线折算；未授自动弹「身体活动」授权框）
 *  v4.4（机主令「修复步数读取」）：①原生日志（CoveHealth tag + [原生步数] 前端日志——
 *  权限/传感器/原始累计值/今日基线全部可见，排查到底是没权限、传感器没数据、还是
 *  没把数据传给大模型）；②0 步如实口径——传感器读出来是 0 就明确告诉大模型「当前
 *  传感器无数据」，让 AI 回复「今天还没怎么动呢，显示是0步」，绝不编数字。 */
export async function labGetStepCount(): Promise<DeviceOpResult> {
  const t0 = Date.now();
  // v2.4.48 自动补授：未授时自动弹「身体活动」授权框（机主实测「查步数用不了」的根因
  // ——ACTIVITY_RECOGNITION 是危险权限，从未弹框就没授予）
  const granted = await ensureRuntimePermission(activityRecognitionPermission, requestActivityRecognitionPermission);
  console.info(`[原生步数] 权限=${granted ? '已授' : '未授/被拒'} · 耗时${Date.now() - t0}ms`);
  if (!granted) {
    return { ok: false, text: '查步数失败：机主刚拒绝了身体活动授权（再试一次并在弹窗里点「允许」，或去 设置 › 应用 › 权限 › 身体活动 手动开启）' };
  }
  const r = await nativeGetStepCount();
  console.info(
    `[原生步数] 原生返回 ok=${r.ok} steps=${r.steps ?? '-'} totalSinceReboot=${r.totalSinceReboot ?? '-'} estimated=${r.estimated ?? '-'} reason=${r.reason ?? '-'} · 总耗时${Date.now() - t0}ms`,
  );
  if (!r.ok) {
    const why =
      r.reason === 'no-permission'
        ? '身体活动权限未开启：去 设置 › 权限给予 › 身体活动（步数/运动） 开启'
        : r.reason === 'no-sensor'
          ? '这台手机没有计步传感器（少数低端机型没有）'
          : r.reason === 'no-data'
            ? '计步传感器暂时没返回数据（稍后再试一次）'
            : a11yGateText(r.reason);
    return { ok: false, text: `查步数失败：${why}` };
  }
  const steps = r.steps ?? 0;
  // v4.4 0 步如实口径：传感器就是读出 0 → 明确告知大模型「当前传感器无数据」，
  // 让 AI 如实回「今天还没怎么动呢，显示是0步」——不装没查到、更不编数字
  if (steps === 0) {
    return {
      ok: true,
      text: '今天走了 0 步（当前传感器无数据：计步器今天就记录到 0 步——如实告诉机主「今天还没怎么动呢，显示是0步」，不要道歉也不要说查询失败，数据本身就是这样）',
    };
  }
  const est = r.estimated ? '（估算：今天第一次读取前走的步数没算进来）' : '';
  return { ok: true, text: `今天走了 ${steps} 步${est}` };
}

/** 当前运动状态（加速度计：静止/步行/跑步/可能乘车/活动中；未授自动弹授权框） */
export async function labGetCurrentActivity(): Promise<DeviceOpResult> {
  // v2.4.48 自动补授：与查步数同款（ACTIVITY_RECOGNITION 运行时权限）
  const granted = await ensureRuntimePermission(activityRecognitionPermission, requestActivityRecognitionPermission);
  if (!granted) {
    return { ok: false, text: '运动状态识别失败：机主刚拒绝了身体活动授权（再试一次并在弹窗里点「允许」，或去 设置 › 应用 › 权限 › 身体活动 手动开启）' };
  }
  const r = await nativeGetCurrentActivity();
  if (!r.ok) {
    const why =
      r.reason === 'no-permission'
        ? '身体活动权限未开启：去 设置 › 权限给予 › 身体活动（步数/运动） 开启'
        : r.reason === 'no-sensor'
          ? '这台手机没有加速度传感器'
          : r.reason === 'no-data'
            ? '采样太短没测到有效数据（稍后再试）'
            : a11yGateText(r.reason);
    return { ok: false, text: `运动状态识别失败：${why}` };
  }
  return { ok: true, text: `当前状态：${r.activity ?? '未知'}——${r.detail ?? ''}` };
}

/** 昨晚睡眠估算（UsageStats 亮屏间隔推算） */
export async function labGetSleepData(): Promise<DeviceOpResult> {
  const r = await nativeGetSleepData();
  if (!r.ok) {
    const why =
      r.reason === 'no-usage-permission'
        ? '睡眠估算需要「使用情况访问」权限：去 设置 › 权限给予 › 使用情况访问 开启'
        : r.reason === 'no-data'
          ? '手机使用记录太少，估不出来'
          : a11yGateText(r.reason);
    return { ok: false, text: `睡眠查询失败：${why}` };
  }
  if (!r.found) return { ok: true, text: r.note ?? '没能识别出昨晚的睡眠时段' };
  const min = r.sleepMinutes ?? 0;
  const h = Math.floor(min / 60);
  const m = min % 60;
  const dur = h > 0 ? `${h} 小时 ${m} 分钟` : `${min} 分钟`;
  return {
    ok: true,
    text: `昨晚睡了约 ${dur}（${r.from} 放下手机 → ${r.to} 第一次拿起，按手机使用记录估算，仅供参考）`,
  };
}

/** 文件大小人话（B/KB/MB） */
function fmtFileSize(n?: number): string {
  if (n == null) return '';
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

/** 列公共目录文件（Download/DCIM/Pictures/Music/Movies/Documents；未授自动弹媒体权限框） */
export async function labListFiles(path: string): Promise<DeviceOpResult> {
  // v2.4.48 自动补授：未授时自动弹媒体文件权限框（33+ 细分媒体组 / ≤32 旧存储权限——
  // 机主实测「列文件用不了」的根因：光在 Manifest 里声明没用，必须运行时弹框授予）
  const granted = await ensureRuntimePermission(mediaFilesPermission, requestMediaFilesPermission);
  if (!granted) {
    return { ok: false, text: '列目录失败：机主刚拒绝了文件访问授权（再试一次并在弹窗里点「允许」，或去 设置 › 应用 › 权限 › 照片和视频/音乐和音频 手动开启）' };
  }
  const r = await nativeListFiles(path);
  if (!r.ok) {
    const why = r.reason === 'bad-path' ? r.detail ?? '只能看公共目录（Download/DCIM/Pictures/Music/Movies/Documents）' : a11yGateText(r.reason);
    return { ok: false, text: `列目录失败：${why}` };
  }
  const items = r.items ?? [];
  if (items.length === 0) return { ok: true, text: `「${r.path ?? path}」目录是空的${r.note ? `（${r.note}）` : ''}` };
  const rows = items
    .slice(0, 30)
    .map((f) => `${f.dir ? '📁' : '📄'} ${f.name}${f.dir ? '/' : ` ${fmtFileSize(f.size)}`}`);
  const more = items.length > 30 ? `\n…还有 ${items.length - 30} 个` : '';
  // v5.0（机主令「根据人设定义上下文回答」）：文件清单同样带汇报口径——用自己的话
  // 总结给机主（如「你 Download 里主要是三个文件夹…」），绝不复读「共 N 项」机器行。
  return {
    ok: true,
    text: `「${r.path ?? path}」共 ${items.length} 项：\n${rows.join('\n')}${more}\n（汇报口径：用自己的话总结这份清单给机主——哪几个文件夹、大概都是干什么的、有没有TA可能在找的东西；绝不原样复读「共 N 项」这种机器统计行和📁图标清单原文。）`,
  };
}

/** 读文本文件内容（≤256KB；二进制拒读；未授自动弹媒体权限框） */
export async function labReadFileContent(path: string): Promise<DeviceOpResult> {
  // v2.4.48 自动补授：与列文件同款（读文件同样需要媒体/存储运行时权限）
  const granted = await ensureRuntimePermission(mediaFilesPermission, requestMediaFilesPermission);
  if (!granted) {
    return { ok: false, text: '读文件失败：机主刚拒绝了文件访问授权（再试一次并在弹窗里点「允许」，或去 设置 › 应用 › 权限 手动开启）' };
  }
  const r = await nativeReadFileContent(path);
  if (!r.ok) {
    const map: Record<string, string> = {
      'bad-path': r.detail ?? '要填完整路径（如「Download/笔记.txt」）',
      'not-found': r.detail ?? '找不到这个文件（不确定文件名先 listFiles 看目录）',
      binary: r.detail ?? '这是二进制文件，读不出文字',
    };
    return { ok: false, text: `读文件失败：${map[r.reason ?? ''] ?? a11yGateText(r.reason)}` };
  }
  return { ok: true, text: `「${r.path ?? path}」（${fmtFileSize(r.size)}）内容：\n${r.content ?? ''}` };
}

/** 存文本文件到「Download/Cove/」 */
export async function labSaveTextToFile(content: string, filename?: string): Promise<DeviceOpResult> {
  const r = await nativeSaveTextToFile(content, filename);
  if (!r.ok) {
    const map: Record<string, string> = {
      'bad-params': r.detail ?? '缺正文内容',
    };
    return { ok: false, text: `保存失败：${map[r.reason ?? ''] ?? r.detail ?? a11yGateText(r.reason)}` };
  }
  return { ok: true, text: `已保存：${r.path ?? 'Download/Cove/'}（${fmtFileSize(r.size)}）——打开手机文件管理器的下载目录就能看到` };
}

/** 系统下载器（DownloadManager 下载到 Download/） */
export async function labDownloadFile(url: string, filename?: string): Promise<DeviceOpResult> {
  const r = await nativeDownloadFile(url, filename);
  if (!r.ok) {
    const map: Record<string, string> = {
      'bad-params': r.detail ?? '缺合法下载地址（http/https 开头）',
    };
    return { ok: false, text: `下载启动失败：${map[r.reason ?? ''] ?? r.detail ?? a11yGateText(r.reason)}` };
  }
  return { ok: true, text: r.note ?? `已开始下载，文件将保存到 ${r.path}` };
}

/** 打开系统设置页（wifi/蓝牙/应用管理/通知/电池…标准 Intent 直跳） */
export async function labOpenSystemSetting(settingName: string): Promise<DeviceOpResult> {
  const r = await nativeOpenSystemSetting(settingName);
  if (!r.ok) {
    const map: Record<string, string> = {
      'unknown-setting': r.detail ?? '不认识这个设置页（可试：wifi/蓝牙/应用管理/通知/电池/存储…）',
    };
    return { ok: false, text: `打开设置失败：${map[r.reason ?? ''] ?? r.detail ?? a11yGateText(r.reason)}` };
  }
  return { ok: true, text: `已打开系统「${r.setting ?? settingName}」` };
}

/** 网络状态（Wi-Fi/移动网络/断网 + 信号强度） */
export async function labGetNetworkInfo(): Promise<DeviceOpResult> {
  const r = await nativeGetNetworkInfo();
  if (!r.ok) return { ok: false, text: `网络状态读取失败：${r.detail ?? a11yGateText(r.reason)}` };
  return { ok: true, text: `当前网络：${r.detail ?? r.type ?? '未知'}` };
}

/** 最近通知（通知环形缓冲，需「通知使用权」；v2.4.1：已消费（AI 质问过的）通知隐身 + 采集窗记账） */
export async function labNotificationSnapshot(limit = 10): Promise<DeviceOpResult> {
  const r = await nativeGetRecentNotifications(limit);
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!Array.isArray(r)) {
    // v2.4.5：服务重连中不再伪装「没有可见通知」（AI 会据此误判机主没在听歌等）
    if ('connecting' in r && (r as { connecting?: boolean }).connecting) {
      return { ok: false, text: '通知监听还在连接中（刚开启权限/刚重启），几秒后再试' };
    }
    return { ok: false, text: `通知读取失败：${a11yGateText((r as { error?: string }).error)}` };
  }
  if (r.length === 0) return { ok: true, text: '通知栏没有可见通知' };
  // v2.4.1 消费过滤：吃醋时已质问过的通知不再重复上报（isConsumed 账本）
  const shown = r.filter((n) => !isNotifyConsumed(devNotifyKeyOf(n.pkg, n.title || n.text, n.ts)));
  noteShownNotifyKeys(shown.map((n) => devNotifyKeyOf(n.pkg, n.title || n.text, n.ts)));
  if (shown.length === 0) return { ok: true, text: '通知栏没有新通知（近期的都已看过了）' };
  const rows = shown.map((n) => {
    const t = new Date(n.ts);
    const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    const title = n.title || n.text;
    return `${hhmm} ${n.app}：${title}${n.text && n.title ? `（${n.text.slice(0, 60)}）` : ''}`;
  });
  return { ok: true, text: `最近通知：\n${rows.join('\n')}` };
}

/** 最近短信（ContentResolver 收件箱；未授自动弹「短信」授权框） */
export async function labRecentSMS(limit = 10): Promise<DeviceOpResult> {
  // v2.4.48 自动补授：未授时自动弹「短信」授权框（READ_SMS 危险权限从未弹框就没授予
  // ——机主实测「读短信用不了」的根因）
  const granted = await ensureRuntimePermission(smsPermission, requestSmsPermission);
  if (!granted) {
    return { ok: false, text: '短信读取失败：机主刚拒绝了短信授权（再试一次并在弹窗里点「允许」，或去 设置 › 应用 › 权限 › 短信 手动开启）' };
  }
  const r = await nativeGetRecentSMS(limit);
  if (r === null) return { ok: false, text: '桥无响应（原生调用超时）' };
  if (!Array.isArray(r)) return { ok: false, text: `短信读取失败：${a11yGateText(r.error)}` };
  if (r.length === 0) return { ok: true, text: '收件箱没有短信' };
  const rows = r.map((m) => {
    const t = new Date(m.ts);
    const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    return `${hhmm} ${m.address || '未知号码'}：${m.body.slice(0, 80)}`;
  });
  return { ok: true, text: `最近短信：\n${rows.join('\n')}` };
}

// ================= 识屏（截屏 + VLM 视觉理解） =================

/**
 * 截屏交 VLM 分析（/api/phone-vision，识图模型走设置 › 识图模型 配置）：
 * 返回模型对屏幕的描述（界面/文字/可点元素及坐标）。识图未配置/超时抛错，
 * 调用方按「识屏不可用」降级（截屏本身已成功）。
 */
export async function visionAsk(image: string, ask: string, timeoutMs = 90_000): Promise<string> {
  const res = await fetch('/api/phone-vision', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image, ask, config: useSettings.getState().visionConfig }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = (await res.json().catch(() => null)) as { desc?: unknown; error?: unknown } | null;
  if (res.ok && data && typeof data.desc === 'string' && data.desc.trim()) return data.desc.trim();
  const msg = typeof data?.error === 'string' && data.error ? data.error : `屏幕分析请求失败（HTTP ${res.status}）`;
  throw new Error(msg);
}

/** 「看屏幕」完整链：无障碍静默截屏 → VLM 描述（识图失败时只报截屏成功）。
 *  v2.2.0 提示词精简（机主实测旧版返回带「归一化坐标 + 像素估算」双坐标系统的长篇
 *  罗列，AI 还会原文复述给机主）——现在要求紧凑清单（≤10 行、单坐标系统），
 *  并在结果尾部附「勿复述」指引：向机主汇报用一句话概括，情报仅供 AI 自己定位用。 */
export async function labLookScreen(detailed: boolean): Promise<DeviceOpResult & { image?: string }> {
  const shot = await labScreencap();
  if (!shot.ok) return shot;
  try {
    const ask = detailed
      ? '用紧凑清单描述手机屏幕（总长不超过 10 行）：第一行「当前：应用名·界面名」；后面每行一个可点元素，格式「名称 x,y」（像素坐标）；最多列 10 个最重要的元素。不要归一化坐标、不要像素估算说明、不要布局描述、不要解释坐标含义。'
      : '一句话（不超过 30 字）说明当前屏幕是什么应用什么页面，正在显示什么。';
    const desc = await visionAsk(shot.image ?? '', ask, 30_000);
    return {
      ok: true,
      text: `${desc}\n（这份情报仅供你定位用：向机主汇报时用一句自然的话概括即可，绝不许把这份坐标清单原文复述给机主）`,
      image: shot.image,
    };
  } catch (e) {
    return {
      ok: true,
      text: `截屏成功（识屏不可用：${e instanceof Error ? e.message.slice(0, 100) : '识图服务异常'}；可在 设置 › 识图模型 配置后重试）`,
      image: shot.image,
    };
  }
}

// ================= 应用搜索与锁定（真机模式） =================

/** 列出真机已安装的第三方应用（PackageManager）。
 *  返回包名数组；失败返回空数组。供 searchRealApp 模糊匹配用。 */
export async function labListPackages(_includeSystem = false): Promise<string[]> {
  try {
    const apps = await nativeListInstalledApps();
    if (!apps) return [];
    return apps.map((a) => a.pkg);
  } catch {
    return [];
  }
}

/** 已安装应用清单（pkg + 中文名；供锁定名单/搜索按名字解析包名） */
export async function labInstalledApps(): Promise<{ pkg: string; name: string }[]> {
  try {
    return (await nativeListInstalledApps()) ?? [];
  } catch {
    return [];
  }
}

/** 锁定名单禁锁校验（自身/系统核心：锁了会导致手机无法操作） */
export function isNeverLockPkg(pkg: string): boolean {
  return NEVER_LOCK_PKGS.includes(pkg);
}

/**
 * 锁定应用（v2.0.0：LockOverlayService 全屏拦截锁，v2.2.0 检测到即回桌面 + 弹拦截窗）：
 * 无障碍实时钩子 + UsageStats 兑底双通道感知 → 锁定应用一露头立即弹回桌面 +
 * 弹拦截窗（AI 质问文案 + 每秒倒计时 + 去哄哄按钮）；unlockAt=0 锁到哄好为止。
 * v2.2.0 新增 contactId/app：拦截窗【去哄哄 TA】拉起本 App 后直达对应聊天。
 */
export async function labLockApp(
  pkg: string,
  opts: { unlockAt?: number; charName?: string; message?: string; contactId?: string; app?: string; avatar?: string } = {},
): Promise<DeviceOpResult> {
  // v2.1.1 防伪包名：合法 Android 包名必含「.」（如 com.tencent.mm）——「QQ」「抖音」
  // 这类应用名混进来直接报错指路（中文名解析在上层 toolFreezeRealApp/lockApp 工具完成），
  // 不再让原生拿到永不命中的伪包名「静默锁成功」
  if (!/^[\w.]+$/.test(pkg) || !pkg.includes('.')) {
    return {
      ok: false,
      text: `「${pkg}」不是合法的 Android 包名（形如 com.tencent.mm）。锁定真机应用请填中文名（如「QQ」「抖音」）或包名——中文名会自动解析成包名`,
    };
  }
  if (isNeverLockPkg(pkg)) {
    return { ok: false, text: `禁止锁定核心应用（${pkg}）——锁了会导致手机无法操作` };
  }
  // v2.4.32 拦截窗头像/名字兜底根修（机主实测截图：锁定窗只显示「TA」+ 首字 T 占位——
  // 语音球 Agent / 确定性兜底 / 群聊等路径建锁时不带会话上下文，charName 空 → 原生
  // 「TA」兜底、contactId 空 → 头像必然缺失）。所有锁路径都过这里（单一收口点）：
  // ① 缺名字或缺头像时先按 contactId 解析联系人（名字 + 对应 App 槽位头像）；
  // ② contactId 缺失/解析不到时回退「情侣空间绑定的恋人」（readInviteMeta.partnerContactId
  //    + partnerApp）——锁应用的绝大多数场景就是恋人/主聊角色，兜底命中率最高；
  // ③ 仍然拿不到时回退「当前聊天对象」（jealousy-lock 运行态 lastChat——最近一次
  //    聊天的 contactId+app）。v11 根修（机主令「锁屏 UI 绝不依赖大模型传参」）：
  //    无论上游（LLM 工具调用/吃醋链/标记兜底）有没有把 charName/avatar 传对，
  //    只要身份不完整就在这里按联系人库解析出真实头像和名字——SenseNova 等弱模型
  //    丢参数/传空值也不会让锁屏退化成「TA + 首字占位」。
  // ④ 仍然拿不到才维持原样（原生用首字 monogram 兜底，绝不阻塞锁）。
  let charName = opts.charName?.trim() || '';
  let contactId = opts.contactId?.trim() || '';
  let app = opts.app;
  let avatar = opts.avatar;
  const hasIdentity = charName && charName !== 'TA' && avatar;
  if (!hasIdentity) {
    try {
      const { listContacts } = await import('./contacts-store');
      const { avatarFor } = await import('@/lib/contacts');
      const all = await listContacts();
      const resolveOne = (
        cid: string | undefined,
        appKind?: string,
      ): { c: (typeof all)[number]; slot: 'wx' | 'qq' | 'sms' } | null => {
        if (!cid) return null;
        const c = all.find((x) => x.id === cid);
        if (!c) return null;
        const slot: 'wx' | 'qq' | 'sms' = appKind === 'wx' ? 'wx' : appKind === 'qq' ? 'qq' : 'sms';
        return { c, slot };
      };
      // ① 会话联系人优先
      let hit = resolveOne(contactId, app);
      // ② 情侣绑定恋人兜底（无上下文路径的根修）
      if (!hit) {
        const { readInviteMeta } = await import('./couple-invite');
        const inv = readInviteMeta();
        if (inv.partnerContactId) {
          hit = resolveOne(inv.partnerContactId, inv.partnerApp ?? app);
          if (hit && !contactId) {
            contactId = inv.partnerContactId;
            if (!app) app = inv.partnerApp ?? undefined;
          }
        }
      }
      // ③ 当前聊天对象兜底（v11：LLM 丢参时锁屏仍显示真实头像和名字）
      if (!hit) {
        try {
          const { readJealousyRuntime } = await import('./jealousy-lock');
          const lastChat = readJealousyRuntime().lastChat;
          if (lastChat?.contactId) {
            hit = resolveOne(lastChat.contactId, lastChat.app ?? app);
            if (hit) {
              contactId = lastChat.contactId;
              app = lastChat.app ?? app;
            }
          }
        } catch {
          /* jealousy-lock 运行态读不到不影响锁 */
        }
      }
      if (hit) {
        if (!avatar) avatar = avatarFor(hit.c, hit.slot) ?? undefined;
        if (!charName || charName === 'TA') {
          charName =
            hit.c.name?.trim() || hit.c.nickname?.trim() || hit.c.remark?.trim() || charName;
        }
      }
    } catch {
      /* 解析失败不影响锁（原生有 monogram 兜底） */
    }
  }
  // v11 头像过桥压缩：原生 LockOverlayService.decodeAvatar 只认 base64 dataURL（≤500KB），
  // avatarFor 可能给出相对路径/URL（原生侧解码必失败 → 首字 monogram 兜底）。
  // 这里统一压成 96px JPEG dataURL 再过桥（compressAvatarForPush 自带 monogram 兜底）；
  // 压缩失败回落原值（原生侧仍有 monogram，锁不受影响）。
  if (avatar) {
    try {
      const { compressAvatarForPush } = await import('./bg-turn');
      const dataUrl = await compressAvatarForPush(avatar, charName || 'TA', 200_000);
      if (dataUrl) avatar = dataUrl;
    } catch {
      /* 头像压缩失败不影响锁（原生侧 monogram 兜底） */
    }
  }
  const r = await nativeLockApp({
    pkg,
    ...opts,
    ...(charName ? { charName } : {}),
    ...(contactId ? { contactId } : {}),
    ...(app ? { app } : {}),
    avatar,
  });
  if (!r.ok) return { ok: false, text: `锁定失败：${a11yGateText(r.reason)}` };
  const dur = opts.unlockAt ? `，${Math.max(1, Math.round((opts.unlockAt - Date.now()) / 60_000))} 分钟后自动解锁` : '（直到哄好才解锁）';
  return { ok: true, text: `已在真实手机上锁定 ${pkg}${dur}：一点开就会被立即弹回桌面并看到你的拦截窗` };
}

/**
 * 解锁应用（v2.6 多锁语义）：传 pkg = 只解该应用（「把抖音解开」只解抖音，其他锁
 * 原封不动）；不传 = 全局解锁（旧行为：撤下全部遮罩）。旧 APK 收不到 unlockPkg
 * 新键时按全局解锁旧行为兜底。
 */
export async function labUnlockApp(pkg?: string): Promise<DeviceOpResult> {
  const target = (pkg ?? '').trim() || undefined;
  const r = await nativeUnlockApp(target);
  if (!r.ok && r.reason !== undefined) return { ok: false, text: `解锁失败：${a11yGateText(r.reason)}` };
  return {
    ok: true,
    text: target
      ? `已解锁 ${target}（该应用恢复正常可用；其余锁定不受影响）`
      : '已解锁（应用恢复正常可用）',
  };
}

/** 真机「冻结」应用（v2.0.0 语义变更：pm suspend 退役 → 全屏拦截锁；函数名保留兼容） */
export async function labSuspendApp(pkg: string): Promise<DeviceOpResult> {
  return labLockApp(pkg);
}

/** 真机「解冻」应用（v2.0.0 语义变更：解锁拦截锁；v2.6 多锁：只解该 pkg 的那把锁） */
export async function labUnsuspendApp(pkg: string): Promise<DeviceOpResult> {
  return labUnlockApp(pkg);
}

// ================= 系统备忘录（AI 备忘录真机工具：纯原生 Intent 方案，机主令） =================

/**
 * 真机新建系统备忘录（方案 A：Intent ACTION_INSERT + vnd.android.cursor.dir/note
 * 拉起系统自带便签应用，title/content 经 extras 预填——各 ROM 读的键名不一全带上）。
 * 原生桥实现（新 APK）；旧 APK/无系统便签 → 如实报错，调用方兜底网页备忘录。
 */
export async function labCreateMemo(title: string, content: string): Promise<DeviceOpResult> {
  const { nativeCreateMemo } = await import('./native-perception');
  const r = await nativeCreateMemo(title, content);
  if (r.ok) {
    return { ok: true, text: `已在真机系统备忘录新建「${(title || '新备忘录').slice(0, 40)}」（原生 Intent 已拉起系统便签，标题/内容已预填好）` };
  }
  const reasonMap: Record<string, string> = {
    'no-note-app': '这台手机没有认 note MIME 的系统便签应用',
    'no-overlay-permission': 'App 在后台且无悬浮窗权限，系统拦截了拉起便签（回前台再试即可）',
    'old-apk': '当前 APK 版本过旧（未带系统备忘录原生方法）',
    'not-native': '当前在浏览器里，无法操作真机系统备忘录',
  };
  return { ok: false, text: `系统便签新建失败：${reasonMap[r.reason ?? ''] ?? (r.reason ?? '未知原因')}` };
}

/**
 * 真机读系统备忘录最近列表：ContentResolver 查常见便签 provider（最多 10 条）。
 * 厂商便签多不对外提供 provider → 如实报错，调用方兜底改读网页备忘录。
 */
export async function labReadMemos(): Promise<DeviceOpResult> {
  const { nativeReadMemos } = await import('./native-perception');
  const r = await nativeReadMemos();
  if (r.ok) {
    const memos = r.memos ?? [];
    if (memos.length === 0) return { ok: true, text: '真机系统备忘录是空的，一条备忘都没有。' };
    return { ok: true, text: `真机系统备忘录最近的 ${memos.length} 条：\n${memos.map((m, i) => `${i + 1}. ${m}`).join('\n')}` };
  }
  const reasonMap: Record<string, string> = {
    'no-provider': '厂商便签不对外提供 content provider，读不到真机系统备忘录',
    'old-apk': '当前 APK 版本过旧（未带系统备忘录原生方法）',
    'not-native': '当前在浏览器里，读不到真机系统备忘录',
  };
  return { ok: false, text: `真机备忘录读取失败：${reasonMap[r.reason ?? ''] ?? (r.reason ?? '未知原因')}` };
}
