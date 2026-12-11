'use client';

/**
 * 应用实时感知（Task 2「应用实时感知 + 两级隐私开关 + 上下文融合三场景数据底座」）。
 *
 * 机主令背景：AI 要能感知「他正在用什么 App」——
 * - 方案A（主）：UsageStatsManager（PACKAGE_USAGE_STATS 权限 + queryEvents() 拿
 *   ACTIVITY_RESUMED 事件 + PackageManager 查应用 label，秒级延迟）；
 * - 方案B（辅）：AccessibilityService（TYPE_WINDOW_STATE_CHANGED 事件，毫秒级但权限敏感）；
 *   真机侧两通道结合（原生桥 getAppEvents 方法，事件带 via 标记产出通道），本模块只管
 *   消费与隐私闸。
 *
 * 隐私开关（v7 sense-refactor：入口迁入聊天设置·按联系人）：
 * ① 总开关（master）：由各联系人「应用感知」总开关驱动（任一联系人开 → 开闸；
 *    全体关 = 停采集 + 停上报 + 清缓存三停一步到位，旧两级隐私总闸语义不变）；
 * ② 应用级黑名单（v7 内容分级）：命中包名不再丢弃——只记录「打开了什么应用」，
 *    绝不读取应用内的内容（内容读取在 peek/截图侧按联系人黑名单门禁；
 *    黑名单外 App 可以截图读取可见内容）。黑名单本身按联系人隔离
 *    （全局基线 + 联系人增补/移除，见 contact-sense.ts）。
 * 开关状态注入 system prompt（buildAppAwarenessBlock），对 AI 可见。
 *
 * 感知深度分级：黑名单内 App 只上报「打开了什么应用」；黑名单外 App 内容仅在
 * 截图取证（devicePeekScreen → VLM）后进入 AI 上下文，绝不无凭据编造。
 *
 * 网页端（手机模拟器）等价感知：模拟器 openApp/switchToApp 时直接调
 * reportSimAppOpen(source 'web-sim')，事件进同一条感知流——AI 在网页里同样
 * 「知道机主刚打开了哪个 App」。
 *
 * 三场景数据底座（供上层模块消费）：
 * - midnightRisk()：凌晨 0-5 点 + 当前 App 是短视频/游戏类（熬夜提醒/关心场景）；
 * - usageFreq(pkg)：近 1 小时该 App 打开次数（沉迷/陪伴场景）；
 * - interruptedChat()/awayMs()：机主离开聊天去别的 App 又回来的时长
 *   （「打断吃醋」场景；chat 页配合调 markLeaveChat/markReturnChat，本版仅留 API）。
 *
 * 架构范式对齐 system-perception.ts：模块级缓存 + 同步读（buildAppAwarenessBlock
 * 供 system prompt 注入，空数据返回 '' 零 token）+ startAppAwarenessLoop 异步采集
 * （模块级单例，chat 页发送消息时启动，重复调用无害）。
 */

import { isNativePerception, nativeCall, nativeMethodState } from './native-perception';
// v6.5 联系人级感知隔离：注入按联系人档位过滤（off 零感知）+ report 只播报不查岗禁令
import { getContactSense } from './contact-sense';

/* ---------------- 类型与常量 ---------------- */

/** 一条应用打开事件（已过隐私闸 + 已过滤系统 UI 噪声；source = 采集通道） */
export interface AppAwarenessEvent {
  /** Android 包名（网页模拟器事件为 sim.<appId> 命名空间） */
  pkg: string;
  /** 应用中文名（无 label 时回退包名尾段） */
  label: string;
  /** 事件时间戳（毫秒；native 事件带原生 ts，web-sim 事件取当下） */
  at: number;
  /** 产出通道：原生 UsageStats / 原生无障碍 / 网页模拟器 */
  source: 'native-usage' | 'native-a11y' | 'web-sim';
  /**
   * v6.6 口径根修（机主令「我没点它，AI 却说我点了 2 次」）：被动打开标记——
   * AI/工具自己拉起 App（拉回聊天/深链直达/自主导航）不算「机主主动打开」，
   * 次数统计（recentApps.opens / usageFreq）一律剔除 passive 事件；事件流叙事保留
   * （AI 知道自己拉起过，但绝不能算在机主头上）。
   */
  passive?: boolean;
  /**
   * v6.3 sense-final 一次性消费标记：事件被 AI「看过/说过」后置 true——同一条动静
   * 绝不给 AI 第二次「新消息感」（机主实测：打开了抖音 18 次之后没再开，AI 还翻来覆去
   * 说「你打开了抖音18次」——重复播报旧账的根修）。聚合统计（recentApps）仍含全部事件，
   * 只有「新动向」行只算未消费事件。
   */
  consumed?: boolean;
  /**
   * v6.4 事件类别：app=应用打开（缺省，含旧事件兼容）/ headset=耳机插拔 /
   * orientation=横竖屏·姿态（游戏检测）。非 app 类事件进「新动向」叙事，
   * 但不进 currentApp/recentApps 应用统计。
   */
  kind?: 'app' | 'headset' | 'orientation';
}

/** 环形缓冲容量（最近 60 条打开事件；模块级，页面刷新即清——不落盘，隐私最小化） */
const RING_MAX = 60;

/** 当前应用有效期：最新事件距今 10 分钟内才算「正在用/刚用过」 */
const CURRENT_APP_TTL = 10 * 60_000;

/** 近 1 小时聚合窗口 */
const RECENT_WINDOW = 60 * 60_000;

/** 本 APP 自身包名（android-shell applicationId）：自己的前台事件不算「别的应用」 */
const SELF_PKG = 'com.z.aiphone';

/**
 * 系统 UI 噪声包名清单（正则，不区分大小写）：这些「应用」是桌面/输入法/系统弹层，
 * 不是机主主动打开的 App——事件入口直接过滤（与黑名单同效：本地丢弃，不进缓存不上报）。
 * 覆盖：systemui（各 ROM 前缀）/ 桌面 launcher（含 launcher3、*.home）/ 锁屏 /
 * 各家输入法（inputmethod / 百度 input / 讯飞 / 搜狗）/ 安装器 / 权限弹窗 /
 * 墙纸选择器 / captive portal 登录页 / 系统通话弹层（in-call UI 是通话过程弹层，
 * 拨号行为本身由拨号盘 App 事件表达）。
 *
 * v14 追加（机主令「全局搜索/系统导航不算打开的 App」）：系统搜索层（各 ROM 的
 * 全局搜索/quicksearchbox/负一屏智能助理）+ 启动过渡层（splashscreen）。原生侧
 * SysNoise 已按「抽屉无启动入口 + 系统应用且名称含搜索/导航/助理」双口径根滤，
 * 这里是第二道兜底——覆盖各主要 ROM 的已知搜索层包名（不误伤真应用：百度
 * com.baidu.searchbox / 搜狗输入法 com.sogou.inputmethod 等正常应用不受影响）。
 * v15 追加（机主实测仍见「超级截屏」气泡）：各 ROM 截屏/录屏层包名。
 */
const SYSTEM_PKG_RE =
  /(systemui|launcher|keyguard|inputmethod|sogou\.input|baidu\.input|iflytek\.input|(^|\.)(input|ime|home|homeapp)($|\.)|packageinstaller|permissioncontroller|captiveportal|wallpaper|com\.android\.shell|com\.android\.provision|incallui|globalsearch|quicksearch|personalassistant|splashscreen|huawei\.search|hihonor\.search|miui\.search|heytap\.search|oplus\.search|vivo\.search|\.searchwidget|screenshot|screenrecord|screencapture)/i;

/**
 * v15 标签级系统层兜底（机主实测仍见「超级截屏/智慧桌面」）：应用名带「截屏/录屏/
 * 桌面」字样的原生事件是系统功能层，不算「机主打开的 App」（与原生侧 SysNoise ⑤
 * 同口径，这里拦的是原生没滤干净的边角——仅对非 sim.* 事件生效：网页手机里
 * 打开「照片/相机」是机主的真实动作，不走这道闸）。
 */
const SYSTEM_LABEL_RE = /(截屏|录屏|桌面)/;

/**
 * 娱乐/消遣类包名清单（正则，凌晨熬夜风险判定用）：抖音/快手/B站/王者/吃鸡/原神/
 * 微博/小红书/网易云 + 网页模拟器等价物（sim.* 命名空间）。
 */
const RECREATION_PKG_RE =
  /(ugc\.aweme|smile\.gifmaker|kuaishou|nebula|danmaku\.bili|bilibili|tmgp\.sgame|tmgp\.pubgm|pubgmhd|mihoyo|genshinimpact|yuanshen|sina\.weibo|xingin\.xhs|netease\.cloudmusic|sim\.music|sim\.forum)/i;

/** 默认黑名单（v7 迁至 privacy-constants.ts 单一事实源；此处再导出兼容旧引用） */
export { DEFAULT_BLACKLIST } from './privacy-constants';
import { DEFAULT_BLACKLIST } from './privacy-constants';

/** 默认黑名单 + 常用应用 包名 → 中文名（设置页展示 + prompt 块里兜底用） */
export const KNOWN_APP_NAMES: Record<string, string> = {
  'com.eg.android.AlipayGphone': '支付宝',
  'com.icbc': '工商银行',
  'com.chinamworld.main': '建设银行',
  'com.android.bankabc': '农业银行',
  'com.chinamworld.bocmbci': '中国银行',
  'cmb.pb': '招商银行',
  'com.bankcomm.mbank': '交通银行',
  'com.psbc.app': '邮储银行',
  'com.cebbank.emb': '光大银行',
  'com.spdb.mobile': '浦发银行',
  'com.unionpay': '云闪付',
  'com.tmri.trafficpolice': '交管12123',
  'com.android.contacts': '系统联系人',
  'com.android.dialer': '系统拨号',
  'com.android.incallui': '系统通话界面',
  'com.android.mms': '系统短信',
  'com.android.phone': '系统电话',
  'com.android.settings': '系统设置',
  // 常用应用（黑名单/感知块里出现时的友好名）
  'com.tencent.mm': '微信',
  'com.tencent.mobileqq': 'QQ',
  'com.ss.android.ugc.aweme': '抖音',
  'com.smile.gifmaker': '快手',
  'tv.danmaku.bili': '哔哩哔哩',
  'com.tencent.tmgp.sgame': '王者荣耀',
  'com.miHoYo.Yuanshen': '原神',
  'com.sina.weibo': '微博',
  'com.xingin.xhs': '小红书',
  'com.netease.cloudmusic': '网易云音乐',
  'com.taobao.taobao': '淘宝',
  'com.sankuai.meituan': '美团',
};

/**
 * 联系人 App 包名（v6.3 联系人隔离）：QQ/微信本体。打开它们 ≠ 去找别人——
 * 是否「在和 TA 本人聊」由 session-active.isChattingWithAiOn 判定（通道上有没有新心跳）。
 */
const CONTACT_APP_PKG: Record<string, 'qq' | 'wx'> = {
  'com.tencent.mobileqq': 'qq',
  'com.tencent.mm': 'wx',
  'sim.qq': 'qq',
  'sim.wechat': 'wx',
};

/** 是否联系人类 App（QQ/微信）；是则返回对应通道，否则 null */
export function contactAppChannelOf(pkg: string): 'qq' | 'wx' | null {
  return CONTACT_APP_PKG[(pkg ?? '').trim().toLowerCase()] ?? null;
}

/** 网页模拟器 AppId → 应用名（与 registry.tsx / web-usage-ledger 同口径） */
export const SIM_APP_LABELS: Record<string, string> = {
  chat: '信息',
  wechat: '微信',
  qq: 'QQ',
  taobao: '淘宝',
  phone: '电话',
  photos: '照片',
  camera: '相机',
  music: '音乐',
  browser: '浏览器',
  weather: '天气',
  clock: '时钟',
  themes: '主题',
  files: '文件',
  reminders: '提醒事项',
  calculator: '计算器',
  notes: '备忘录',
  calendar: '日历',
  recorder: '语音备忘录',
  contacts: '联系人',
  settings: '设置',
  appstore: 'App Store',
  memory: '记忆库',
  worldbook: '世界书',
  meituan: '美团',
  couple: '情侣空间',
  cottage: '拾光小屋',
  reading: '阅读',
  forum: 'X论坛',
  mcp: 'MCP',
  review: '审核',
};

/* ---------------- 两级隐私开关（localStorage 持久化） ---------------- */

/** localStorage 键：{ master: boolean, blacklist: string[] }（JSON） */
const PRIVACY_KEY = 'app-awareness-privacy';

interface PrivacyState {
  /** 总开关：false（默认）= 停采集+停上报+清缓存 */
  master: boolean;
  /** 应用级黑名单（包名小写；出厂 = DEFAULT_BLACKLIST） */
  blacklist: string[];
}

/** 模块级缓存（同步读快；写时刷盘 + 更新缓存） */
let privacyCache: PrivacyState | null = null;

function readPrivacy(): PrivacyState {
  if (privacyCache) return privacyCache;
  // v8 根修（机主反馈「打开微信不提示、真机打开不显示」的根因之一）：总闸默认 false
  // 但 v7 联系人开关 UI 默认显示「开」（sense=full）——两者不一致导致事件在入口
  // 静默丢弃（无气泡/无注入/无直通）。无存储记录时默认开闸（感知生效）；
  // 显式存过 master=false 的用户受尊重（联系人开关关→再开会写回 true）。
  const fallback: PrivacyState = { master: true, blacklist: [...DEFAULT_BLACKLIST] };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(PRIVACY_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<PrivacyState>;
      if (p && typeof p === 'object') {
        // 落盘后完全以存储为准：默认项可被机主删除，删了不复活（尊重显式选择）
        const blacklist = Array.isArray(p.blacklist)
          ? p.blacklist.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : [...DEFAULT_BLACKLIST];
        privacyCache = { master: p.master !== false, blacklist };
        return privacyCache;
      }
    }
  } catch {
    /* 存储损坏回落默认（不写回，等首次修改时再落盘） */
  }
  privacyCache = fallback;
  return fallback;
}

function writePrivacy(s: PrivacyState): void {
  privacyCache = s;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PRIVACY_KEY, JSON.stringify(s));
  } catch {
    /* 隐私模式写入失败静默（内存态继续有效，本会话内开关仍然生效） */
  }
}

/** 总开关状态（默认 false：机主必须显式打开才开始采集） */
export function getPrivacySwitch(): { master: boolean } {
  return { master: readPrivacy().master };
}

/**
 * 设置总开关。开 → 启动采集循环；关 → 停采集（自终止循环）+ 清空已缓存数据
 * （机主令：关 = 停采集+停上报+清缓存，三停一步到位）。
 */
export function setPrivacyMaster(on: boolean): void {
  const cur = readPrivacy();
  writePrivacy({ ...cur, master: on });
  if (on) {
    startAppAwarenessLoop();
  } else {
    clearAwarenessCache();
    stopAppAwarenessLoop();
  }
}

/** 当前全局黑名单基线（包名列表副本；v7：各联系人默认继承，事件不再因黑名单丢弃） */
export function getPrivacyBlacklist(): string[] {
  return [...readPrivacy().blacklist];
}

/** 加入全局基线（规范化：去空白 + 小写；重复静默；v7 联系人级增补走 contact-sense） */
export function addToPrivacyBlacklist(pkg: string): void {
  const norm = pkg.trim().toLowerCase();
  if (!norm) return;
  const cur = readPrivacy();
  if (cur.blacklist.some((b) => b.toLowerCase() === norm)) return;
  writePrivacy({ ...cur, blacklist: [...cur.blacklist, norm] });
}

/** 移出黑名单（默认项也可移除——移除后 AI 就能看到该应用了） */
export function removeFromPrivacyBlacklist(pkg: string): void {
  const norm = pkg.trim().toLowerCase();
  const cur = readPrivacy();
  writePrivacy({ ...cur, blacklist: cur.blacklist.filter((b) => b.toLowerCase() !== norm) });
}

/** 清空感知缓存（环形缓冲 + 离开/回来聊天辅助态；总开关关闭时调用） */
export function clearAwarenessCache(): void {
  events.length = 0;
  leaveChatAt.clear();
  returnChatAt.clear();
  lastAwayMs = 0;
  injectedSig = null; // v6.3 播报水位线一并复位
}

/* ---------------- v6.3 sense-final：一次性消费 + 播报水位线 ---------------- */

/**
 * 播报水位线（机主令「数据硬规则：所有次数/时长实时计算禁用缓存」的防重复侧）：
 * 上一次注入 system prompt 时的聚合签名（pkg→opens 清单）。本轮签名相同 = 机主
 * 没有任何新动作 → 注入块里明确告诉 AI「无新变化勿复述旧数字」。
 */
let injectedSig: string | null = null;

/** 全部当前事件标记为已消费（AI 已看过/说过）——新动向从此只算之后的新事件 */
export function markAwarenessConsumed(): void {
  for (const ev of events) ev.consumed = true;
}

/** 未消费的新事件（近 RECENT_WINDOW；升序）——「新动向」行的数据源。
 *  v6.5 联系人隔离：appFilter 非空时，通讯 App 事件（QQ/微信/信息）只保留通道匹配的
 *  （A 不该知道你切去和B聊——微信联系人 A 看不到「打开了 QQ」事件）。 */
export function unconsumedEvents(appFilter?: string | null): AppAwarenessEvent[] {
  const since = Date.now() - RECENT_WINDOW;
  return events.filter((e) => !e.consumed && e.at >= since && eventVisibleToChannel(e.pkg, appFilter));
}

/** 事件对某会话通道可见性。
 *  v4.7.0 通讯 App 隔离根修（机主令「真机打开 QQ 聊天里不显示我打开了QQ」）：
 *  旧版把 QQ/微信事件按通道隔离（微信会话看不到「打开了 QQ」）——播报行与注入块
 *  双双被吞，机主在默认会话里永远看不到 QQ 动向。现 QQ/微信与其他 App 同口径全通道
 *  可见（播报行是机主透明性提示；注入块让 AI 也能感知到「TA 打开了 QQ」现场反应）。
 *  仅保留 信息 App 本体（sim.chat）→ 只在 sms 会话可见（那是 sms 通道自己的 UI）。 */
function eventVisibleToChannel(pkg: string, appFilter?: string | null): boolean {
  if (!appFilter) return true;
  const p = (pkg ?? '').trim().toLowerCase();
  if (p === 'sim.chat') return appFilter === 'sms'; // 信息 App 本体：只有 sms 会话看得见
  return true;
}

/** 本轮聚合签名（pkg→opens 计数清单；与水位线比对用） */
function aggSignature(apps: RecentAppUsage[]): string {
  return apps.map((r) => `${r.pkg.toLowerCase()}=${r.opens}`).join('|');
}

/* ---------------- 事件入口（隐私闸 + 噪声过滤 + 环形缓冲） ---------------- */

/** 环形缓冲（最近 RING_MAX 条，模块级；按时间升序，web-sim/native 事件混排） */
const events: AppAwarenessEvent[] = [];

/** 无 label 时的兜底应用名：包名尾段 / KNOWN_APP_NAMES 命中 */
function fallbackLabel(pkg: string): string {
  return KNOWN_APP_NAMES[pkg] ?? KNOWN_APP_NAMES[pkg.toLowerCase()] ?? (pkg.split('.').pop() || pkg);
}

/** 追加进环形缓冲（保持时间升序 + 容量裁剪） */
function pushEvent(ev: AppAwarenessEvent): void {
  events.push(ev);
  // web-sim（当下时间）与 native（原生 ts）混流可能乱序：保一次排序纠偏（≤60 条，代价可忽略）
  for (let i = events.length - 1; i > 0; i--) {
    if (events[i].at < events[i - 1].at) {
      const t = events[i];
      events[i] = events[i - 1];
      events[i - 1] = t;
    } else break;
  }
  if (events.length > RING_MAX) events.splice(0, events.length - RING_MAX);
}

/**
 * 应用打开事件入口（机主令：所有通道的事件统一走这里过隐私闸）。
 * - 总开关关 → 丢弃（事件根本不进入缓存，即「停上报」）；
 * - 黑名单命中 → 本地丢弃，绝不离开设备；
 * - 系统 UI 噪声 / 本 App 自身前台事件 → 过滤；
 * - 双通道（usage + a11y）2 秒内重复报同一次打开 → 去重（保留更好的 label）。
 * at 可选：native 事件传原生 ts（毫秒），缺省取当下。
 */
export function reportAppOpen(
  pkg: string,
  label: string,
  source: AppAwarenessEvent['source'],
  at?: number,
  passive?: boolean,
): void {
  if (typeof window === 'undefined') return;
  const p = (pkg ?? '').trim();
  if (!p) return;
  // ① 两级隐私开关·第一级（总开关）：关 = 事件当场丢弃（v7：入口迁入聊天设置，
  //    由各联系人总开关驱动——任一联系人开着即开闸）
  if (!getPrivacySwitch().master) return;
  // ①b v13 模式口径（机主令「选了真机，还是显示网页里面的App」）：
  //    网页模式只认网页内 App（sim.*）事件——真机 App 零感知（不变）；
  //    真机模式只认原生事件（native-*）——内嵌手机里打开的 App 一律不进感知
  //    （TA 只看真实手机；真机通道未连通时感知为空 + 注入块降级提示如实告知 AI
  //    「看不到真机动向」，绝不拿内嵌手机的动作冒充真机动作）。v10 曾在真机模式
  //    同时放行 sim.*（当时原生通道常断，放行是补显示的权宜）——通道根修后收回。
  const isSimEvent = p.toLowerCase().startsWith('sim.');
  const webMode = jealousySenseModeIsWeb();
  if (webMode && !isSimEvent) return;
  if (!webMode && isSimEvent) return;
  // ② v7 黑名单内容分级（机主令：黑名单内只记名、黑名单外可读内容）：黑名单命中
  //    不再丢弃事件——照记「打开了什么应用」（名字层面），供播报/新动向行使用；
  //    内容读取（截屏/识图/取证）在读取侧按联系人黑名单门禁（contact-sense）。
  // ③ 系统 UI 噪声 + 本 App 自身（真机上打开的就是 AI 壳本身，不算「别的应用」）
  const norm = p.toLowerCase();
  if (SYSTEM_PKG_RE.test(norm) || norm === SELF_PKG) return;
  // ③b v15 标签级系统层兜底（截屏/录屏/桌面类——原生 SysNoise 没滤干净的边角；
  // sim.* 事件是机主在网页手机里的真实打开，不走这道闸）
  if (!isSimEvent) {
    const lb = (label ?? '').trim();
    if (lb && SYSTEM_LABEL_RE.test(lb)) return;
  }
  const ts = typeof at === 'number' && at > 0 ? at : Date.now();
  // ④ 双通道去重：同包名 2 秒内的重复事件视为同一次打开
  const last = events[events.length - 1];
  if (last && last.pkg.toLowerCase() === norm && Math.abs(ts - last.at) < 2_000) {
    if (label && label !== p && last.label === fallbackLabel(last.pkg)) last.label = label.trim();
    return;
  }
  // ⑤ 环形缓冲
  pushEvent({ pkg: p, label: (label ?? '').trim() || fallbackLabel(p), at: ts, source, passive: passive === true });
  // v11 通道健康记账：真机事件进流 → 原生通道确认存活（buildAwarenessBlockInner
  // 的降级提示据此判断——通道死了不再把 sim 事件当成机主的全部动作糊给 AI）
  if (source === 'native-usage' || source === 'native-a11y') lastNativeEventAt = ts;
  // ⑤b v6.5 感知播报（机主令：打开一个应用，聊天界面显示「我打开了xx」）：
  // 落一条 sys 系统行进最近聊天会话（不进 AI 上下文，纯机主可见的透明性提示）。
  // v6.6：被动打开（AI 自己拉起）不播报——那是你干的不算 TA 干的。
  // 动态 import 防环；fire-and-forget：播报失败不影响事件入账。
  if (passive !== true) {
    try {
      void import('./sense-report')
        .then((m) => m.noteAppOpenedForReport(p, (label ?? '').trim() || fallbackLabel(p)))
        .catch(() => null);
    } catch {
      /* 播报失败不影响事件入账 */
    }
  }
  // ⑥ v6.4 事件直通：切走事件 3 秒内开始进入 TA 的脑子（防抖收口 → 钝感摊骰 →
  // 快速决策 → 主动发问）。动态 import 防环（jealousy-react → jealousy-lock → app-awareness）；
  // fire-and-forget：直通链失败不影响事件入账（tick 链路仍是兜底）。
  // v6.6：被动打开（AI 拉起）不进直通链——不是机主切走，没醋可吃。
  if (passive !== true) {
    try {
      void import('./jealousy-react')
        .then((m) => m.noteReactEvent(p, (label ?? '').trim() || fallbackLabel(p)))
        .catch(() => null);
    } catch {
      /* 动态失败不影响事件入账 */
    }
  }
}

/**
 * v6.4 非 App 类感知事件入口（耳机插拔 / 横竖屏·姿态）：与 App 打开事件同一条流
 * （同隐私总闸、同环形缓冲、同「新动向」一次性消费叙事），但 kind 标记区分类别——
 * 不进 currentApp/recentApps 应用统计。真机侧耳机事件由感知轮询从原生桥取后上报；
 * 网页侧横竖屏由 sense-extras-events 监听后上报。
 */
export function reportSenseEvent(
  kind: 'headset' | 'orientation',
  detail: string,
  at?: number,
  source: AppAwarenessEvent['source'] = 'web-sim',
): void {
  if (typeof window === 'undefined') return;
  try {
    const d = (detail ?? '').trim().slice(0, 80);
    if (!d) return;
    // 同一道隐私总闸（耳机/姿态事件也是感知，开关关 = 不采集）
    if (!getPrivacySwitch().master) return;
    const ts = typeof at === 'number' && at > 0 ? at : Date.now();
    // 防抖：同类别同 detail 30 秒内不重复上报（上报侧已有防抖，这里是第二道防线）
    const last = events[events.length - 1];
    if (last && last.pkg === `sense.${kind}` && last.label === d && Math.abs(ts - last.at) < 30_000) return;
    pushEvent({ pkg: `sense.${kind}`, label: d, at: ts, source, kind });
  } catch {
    /* 静默 */
  }
}

/**
 * v6.4 聊天/信息类 App 判定（sim.chat=信息 App + 真机通讯三件套）：
 * 打开这些 App = 回来找 AI（或处理正事）——事件直通链不把它当「切走」吃醋素材。
 * QQ/微信由 contactAppChannelOf 单独判（那走触发 D 联系人隔离链）。
 */
const CHAT_PKG_SET = new Set([
  'sim.chat',
  'com.android.mms',
  'com.android.dialer',
  'com.android.contacts',
  'com.android.incallui',
]);
export function isChatPkg(pkg: string): boolean {
  const p = (pkg ?? '').trim().toLowerCase();
  if (!p) return false;
  if (CHAT_PKG_SET.has(p)) return true;
  return contactAppChannelOf(p) !== null;
}

/** 网页模拟器打开 App 的统一上报口（store.openApp/switchToApp 调用）：sim.<appId> 命名空间。
 *  v6.6：by='ai'（AI/工具拉起）→ passive 标记（不算机主自己打开） */
export function reportSimAppOpen(id: string, by?: 'user' | 'ai'): void {
  const key = (id ?? '').trim();
  if (!key) return;
  reportAppOpen(`sim.${key}`, SIM_APP_LABELS[key] ?? key, 'web-sim', undefined, by === 'ai');
}

/* ---------------- 感知快照（同步读，system prompt 注入用） ---------------- */

/** 近 1 小时按 App 聚合（v6.6：opens 只数机主主动打开 + 同 App 3 秒去抖；时长记账不变） */
export interface RecentAppUsage {
  pkg: string;
  label: string;
  /** 机主主动打开次数（passive 剔除 + 3 秒去抖——「TA 点了 X 次」的唯一口径） */
  opens: number;
  /** AI/系统被动拉起次数（不算机主头上；注入块单独标注） */
  passiveOpens: number;
  /** 前台时长估算（毫秒）：相邻事件间隔记账，最后一段封顶 10 分钟 */
  estMs: number;
}

/** 感知快照（buildAppAwarenessBlock / 三场景数据底座共用） */
export interface AppAwarenessSnapshot {
  /** 总开关状态（关 = 无任何感知数据） */
  master: boolean;
  /** 当前应用（最新事件距今 < 10 分钟才有效；null = 无有效数据） */
  currentApp: { pkg: string; label: string; at: number; source: AppAwarenessEvent['source'] } | null;
  /** 近 1 小时按 App 聚合（时长降序，最多 8 个） */
  recentApps: RecentAppUsage[];
  /** 原始事件（最近 20 条，升序；调试/上层展示用） */
  events: AppAwarenessEvent[];
  /** 机主最近一次离开聊天的时刻（markLeaveChat 写入；null = 从未离开） */
  lastLeaveChatAt: number | null;
  /** 机主最近一次回到聊天的时刻（markReturnChat 写入） */
  lastReturnChatAt: number | null;
  /** 最近一次「离开→回来」的时长（毫秒；用于「打断吃醋」场景） */
  lastAwayMs: number;
}

/** 最近 leave/return 记录（按会话键隔离，暂只留 API 供 chat 页接入） */
const leaveChatAt = new Map<string, number>();
const returnChatAt = new Map<string, number>();
let lastAwayMs = 0;

/**
 * 同步读感知快照（system prompt 注入用，零异步零等待）。
 * currentApp：最新事件距今 < CURRENT_APP_TTL 才有效；
 * recentApps：近 1 小时按 App 聚合的打开次数 + 时长估算（相邻事件间隔记账）。
 */
export function getAppAwarenessSnapshot(appFilter?: string | null): AppAwarenessSnapshot {
  const now = Date.now();
  const master = getPrivacySwitch().master;
  // v6.5 联系人隔离：通讯 App 事件按通道过滤（注入侧用；其他调用方不传 = 全量，行为不变）
  const scoped = appFilter ? events.filter((e) => eventVisibleToChannel(e.pkg, appFilter)) : events;
  const snap: AppAwarenessSnapshot = {
    master,
    currentApp: null,
    recentApps: [],
    events: scoped.slice(-20),
    lastLeaveChatAt: null,
    lastReturnChatAt: null,
    lastAwayMs,
  };
  // 离开/回来聊天：取全量会话里最近的一次（「打断吃醋」场景辅助字段）
  const leaves = [...leaveChatAt.values()].sort((a, b) => b - a);
  const returns = [...returnChatAt.values()].sort((a, b) => b - a);
  snap.lastLeaveChatAt = leaves[0] ?? null;
  snap.lastReturnChatAt = returns[0] ?? null;
  if (!master || scoped.length === 0) return snap;
  // 当前应用：最新的 app 类事件 < 10 分钟（v6.4：耳机/姿态事件不冒充「当前在用的 App」）
  let latest: AppAwarenessEvent | null = null;
  for (let i = scoped.length - 1; i >= 0; i--) {
    if (scoped[i].kind === undefined || scoped[i].kind === 'app') {
      latest = scoped[i];
      break;
    }
  }
  if (latest && now - latest.at < CURRENT_APP_TTL) {
    snap.currentApp = { pkg: latest.pkg, label: latest.label, at: latest.at, source: latest.source };
  }
  // 近 1 小时聚合：相邻事件间隔记账（事件 i 到事件 i+1 之间的前台时间记在 i 头上；
  // 最后一段封顶 10 分钟——currentApp 有效期同口径，过期不算「还开着」）
  // v6.4：只聚合 app 类事件（耳机/姿态不是 App 使用，不进次数/时长统计）
  const since = now - RECENT_WINDOW;
  const agg = new Map<string, RecentAppUsage>();
  // v6.6 去抖水位（同 App 3 秒内重复打开只算 1 次——机主令去抖规格）
  const lastOpenAt = new Map<string, number>();
  for (let i = 0; i < scoped.length; i++) {
    const ev = scoped[i];
    if (ev.kind !== undefined && ev.kind !== 'app') continue;
    if (ev.at < since) continue;
    // 找下一个 app 类事件（跨过中间的耳机/姿态事件）
    let j = i + 1;
    while (j < scoped.length && scoped[j].kind !== undefined && scoped[j].kind !== 'app') j++;
    const nextAt = j < scoped.length ? scoped[j].at : Math.min(now, ev.at + CURRENT_APP_TTL);
    const seg = Math.max(0, nextAt - ev.at);
    const row = agg.get(ev.pkg) ?? { pkg: ev.pkg, label: ev.label, opens: 0, passiveOpens: 0, estMs: 0 };
    if (ev.passive) {
      row.passiveOpens += 1;
    } else {
      const lastAt = lastOpenAt.get(ev.pkg);
      if (lastAt === undefined || ev.at - lastAt >= 3_000) row.opens += 1;
      if (lastAt === undefined || ev.at > lastAt) lastOpenAt.set(ev.pkg, ev.at);
    }
    row.estMs += seg;
    if (ev.label && ev.label !== ev.pkg) row.label = ev.label;
    agg.set(ev.pkg, row);
  }
  snap.recentApps = [...agg.values()].sort((a, b) => b.estMs - a.estMs).slice(0, 8);
  return snap;
}

/* ---------------- System Prompt 注入块 ---------------- */

/** 「x 分钟前」文案（0 分钟 = 「刚刚」） */
function agoText(at: number, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - at) / 60_000));
  if (m <= 0) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  return `${Math.floor(m / 60)} 小时${m % 60 > 0 ? ` ${m % 60} 分` : ''}前`;
}

/**
 * 构建「应用感知」system 注入块（chat/wx/qq 三端 systemFull 注入，紧随既有感知块）。
 * 空数据返回 ''（零 token）：总开关关 / 无任何事件 → 不注入。
 * 隐私开关状态写进块里让 AI 可见（机主令：开关状态对 AI 可见）。
 * v6.5：此无参版本为兼容包装（全量口径）；三端聊天页改用
 * buildAppAwarenessBlockForContact（联系人档位 + 通道隔离 + 查岗关禁令）。
 */
export function buildAppAwarenessBlock(): string {
  return buildAwarenessBlockInner(null, null);
}

/** v6.5 查岗总开关同步读（不 import jealousy-lock 防环：直接读同一 localStorage 键） */
function jealousyEnabledSync(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem('jealousy-lock-cfg-v1');
    if (!raw) return false;
    return (JSON.parse(raw) as { enabled?: boolean }).enabled === true;
  } catch {
    return false;
  }
}

/** v7 查岗模式同步读（同款防环直读）：网页模式 = 只记录网页访问，真机 App 零感知 */
function jealousySenseModeIsWeb(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem('jealousy-lock-cfg-v1');
    if (!raw) return true;
    return (JSON.parse(raw) as { senseMode?: string }).senseMode !== 'device';
  } catch {
    return true;
  }
}

/**
 * v6.5 联系人隔离版注入块（三端聊天页统一入口）。
 * - contactId 感知档位 off → 返回 ''（该联系人对你的手机动向零感知）；
 * - app（当前会话通道）：通讯 App 事件（QQ/微信/信息）只对通道匹配的联系人可见
 *   ——A 不该知道你切去和B聊（互斥铁律的事件层落地）；
 * - 查岗总开关已关 → 「新动向」事件行不注入（查岗类事件丢弃，机主令 Bug 2 事件层）
 *   + 数据行保留（普通前台感知播报可保留）+ 硬禁令「禁止就此质问」；
 * - 档位 report → 数据照旧 + 「只播报不查岗」禁令行（AI 层双保险之一）。
 * 注入成功即把当前事件标记已消费（旧一次性消费口径不变，经 AndConsume 包装）。
 */
export function buildAppAwarenessBlockForContact(contactId: string | null | undefined, app: 'wx' | 'qq' | 'sms' | null | undefined): string {
  if (typeof window === 'undefined') return '';
  if (contactId && getContactSense(contactId).sense === 'off') return ''; // 零感知：整块不注入
  return buildAwarenessBlockInner(app ?? null, contactId ?? null);
}

/** 注入块核心实现（appFilter：通道过滤；contactId：查联系人档位追加禁令） */
function buildAwarenessBlockInner(appFilter: string | null, contactId: string | null): string {
  if (typeof window === 'undefined') return '';
  const snap = getAppAwarenessSnapshot(appFilter);
  if (!snap.master) return ''; // 总开关关：AI 无此感知能力 → 零 token
  // v6.5 Bug 2 事件层：查岗总开关关 → 「新动向」（事件流）不注入（查岗类事件丢弃）；
  // 普通「最近在用/近1小时」统计行保留（普通前台感知播报）。开口行换成中立口径。
  const jealousyOn = jealousyEnabledSync();
  const senseLevel = contactId ? getContactSense(contactId).sense : 'full';
  const lines: string[] = [];
  // v6.3 sense-final「新动向」行：只报 AI 还没说过的新事件（一次性消费）。
  if (jealousyOn) {
    const fresh = unconsumedEvents(appFilter);
    if (fresh.length > 0) {
      const freshText = fresh
        .slice(-6)
        .map((e) => `${e.label}（${agoText(e.at)}）`)
        .join('、');
      lines.push(`- 新动向：${freshText}`);
    }
  }
  if (snap.currentApp) {
    lines.push(`- 最近在用：${snap.currentApp.label}（${agoText(snap.currentApp.at)}打开）`);
  }
  if (snap.recentApps.length > 0) {
    const detail = snap.recentApps
      .slice(0, 5)
      .map((r) => {
        const passivePart = r.passiveOpens > 0 ? `（另有 ${r.passiveOpens} 次是你自己拉起的，不算 TA 主动）` : '';
        return `${r.label} ×${r.opens} 次（约 ${Math.max(1, Math.round(r.estMs / 60_000))} 分钟）${passivePart}`;
      })
      .join('、');
    lines.push(`- 近 1 小时：${detail}`);
  }
  // 「打断吃醋」辅助：机主离开聊天又回来（chat 页接入 markLeaveChat/markReturnChat 后生效）
  if (snap.lastAwayMs >= 30_000 && snap.lastReturnChatAt && Date.now() - snap.lastReturnChatAt < CURRENT_APP_TTL) {
    const awayMin = Math.max(1, Math.round(snap.lastAwayMs / 60_000));
    lines.push(`- 上一轮机主离开聊天 ${awayMin} 分钟才回来（可能去忙别的/刷别的了）`);
  }
  // v11/v13 通道降级提示（真机模式但原生通道死了）：如实告诉 AI 读不到真机动向——
  // v13 起真机模式不再放行内嵌 App（sim.*）事件，通道断时感知为空。此处必须显式
  // 说明「看不到」而不是让 AI 拿空白瞎猜，并引导机主去开权限。浏览器预览里选真机
  // 模式同样触发（无原生通道 → 降级如实可见）。
  if (nativeChannelHealth() === 'degraded') {
    lines.push(
      '（真机感知通道当前不可用：读不到机主真实手机上的任何应用动向（内嵌手机里的动作不算）。请提醒机主到 设置›权限给予 开启「使用情况访问」和「无障碍服务」，并确认已安装最新 APK。在通道恢复前，不要编造机主在用什么 App，也不要把空白说成「机主什么都没干」）',
    );
  }
  if (lines.length === 0) return ''; // 开着但还没有任何事件 → 零 token
  // v6.3 播报水位线：本轮聚合与上一轮完全相同（机主没有任何新动作）→ 硬性防复述指令
  const sig = aggSignature(snap.recentApps);
  const unchanged = sig !== null && injectedSig === sig;
  injectedSig = sig;
  const rules: string[] = [
    '（隐私口径：黑名单里的应用只上报「打开了什么应用」——其屏幕内容你绝对看不到，也永远不要声称或编造看到了；黑名单外的应用内容也只有系统真正截图取证后才能引用——绝不要凭空描述任何 App 界面细节）',
  ];
  if (!jealousyOn) {
    // v7 开关只控主动巡逻：查岗总开关关 → 主动巡逻/定时查岗停，但现场反应在线
    rules.push(
      '（主动巡逻已关闭：你不会定时查岗，也不要隔一会儿突然翻出这些动向来质问。但当下正在发生的事——TA 刚说了什么、TA 此刻切去了哪个 App——你可以现场反应（接话、吃醋、当场追问都行，按人设来）；这与「过几分钟突然主动来查」是两回事）',
    );
  } else if (senseLevel === 'report') {
    rules.push(
      '（本联系人档位「只播报不查岗」：动向数据仅供自然聊天时顺带提及，绝不就此质问、吃醋或查岗）',
    );
  }
  if (unchanged) {
    rules.push(
      '（数据硬规则：本轮感知数据与上一轮完全一致——机主没有任何新的动作。之前你已经说过的打开次数/使用时长，没有变化就绝对不要再提；禁止翻旧账重复播报同一个数字）',
    );
  } else {
    rules.push('（数据硬规则：打开次数/时长是系统实时计算的——同一个数字你说过一次后，除非次数有了新变化，就不要再说一遍）');
  }
  const header = jealousyOn
    ? '【应用感知】你能感觉到机主正在用/刚用过什么 App（结合你的人设、记忆和当前聊天上下文自然地聊，不要机械复述清单；机主正在回你消息时，说明TA刚从那个 App 回来找你）：'
    : '【应用感知】你能感觉到机主正在用/刚用过什么 App（结合你的人设与当前聊天自然地聊即可；机主正在回你消息时，说明TA刚从那个 App 回来找你）：';
  return [header, ...lines, ...rules].join('\n');
}

/**
 * v6.3 sense-final：构建注入块并消费新事件（三端聊天 systemFull 注入统一入口）。
 * 返回注入块；构建成功即把当前事件标记已消费——「新动向」只给第一眼看到的那一轮，
 * 之后的轮次走防复述硬规则（机主实测「打开抖音18次重复播报」根修闭环）。
 * v6.5：带参版本（联系人档位 + 通道隔离 + 查岗关禁令）——三端聊天页统一入口；
 * 无参旧签名保留（兼容既有调用方，全量口径）。
 */
export function buildAppAwarenessBlockAndConsume(contactId?: string | null, app?: 'wx' | 'qq' | 'sms' | null): string {
  const block = buildAppAwarenessBlockForContact(contactId, app);
  if (block) markAwarenessConsumed();
  return block;
}

/* ---------------- 三场景数据底座 ---------------- */

/**
 * 场景①「熬夜风险」：凌晨 0-5 点 且 当前应用是短视频/游戏类
 * （RECREATION_PKG_RE：抖音/快手/B站/王者/吃鸡/原神/微博/小红书/网易云 + 模拟器等价物）。
 */
export function midnightRisk(now = Date.now()): boolean {
  const h = new Date(now).getHours();
  if (h < 0 || h >= 5) return false; // 仅 0:00-4:59 算凌晨
  const snap = getAppAwarenessSnapshot();
  return !!snap.currentApp && RECREATION_PKG_RE.test(snap.currentApp.pkg);
}

/** 场景②「使用频率」：近 1 小时该 App 的打开次数（v6.6：只数机主主动打开 + 同 App 3 秒去抖） */
export function usageFreq(pkg: string): number {
  const norm = (pkg ?? '').trim().toLowerCase();
  if (!norm) return 0;
  const since = Date.now() - RECENT_WINDOW;
  let count = 0;
  let lastAt: number | undefined;
  for (const e of events) {
    if (e.at < since) continue;
    if (e.kind !== undefined && e.kind !== 'app') continue;
    if (e.pkg.toLowerCase() !== norm) continue;
    if (e.passive) continue; // AI 拉起不算机主次数
    if (lastAt !== undefined && e.at - lastAt < 3_000) continue; // 3 秒去抖
    count += 1;
    lastAt = e.at;
  }
  return count;
}

/** v6.6 计数底座（count-integrity 防嘴演用）：某 App 近 1 小时主动/被动打开次数 */
export function openCountOf(pkg: string): { active: number; passive: number } {
  const norm = (pkg ?? '').trim().toLowerCase();
  if (!norm) return { active: 0, passive: 0 };
  const since = Date.now() - RECENT_WINDOW;
  let active = 0;
  let passive = 0;
  let lastAt: number | undefined;
  for (const e of events) {
    if (e.at < since) continue;
    if (e.kind !== undefined && e.kind !== 'app') continue;
    if (e.pkg.toLowerCase() !== norm) continue;
    if (e.passive) {
      passive += 1;
      continue;
    }
    if (lastAt !== undefined && e.at - lastAt < 3_000) continue;
    active += 1;
    lastAt = e.at;
  }
  return { active, passive };
}

/**
 * 场景③「打断吃醋」：机主离开聊天去别的 App 又回来的判定。
 * chat 页配合调用：切走聊天/打开别的 App 时 markLeaveChat(sessionKey)、
 * 回到聊天发消息时 markReturnChat(sessionKey)（本版仅留 API，接入点后续版本补）。
 */
export function markLeaveChat(chatSessionKey: string): void {
  if (!chatSessionKey) return;
  leaveChatAt.set(chatSessionKey, Date.now());
}

export function markReturnChat(chatSessionKey: string): void {
  if (!chatSessionKey) return;
  const left = leaveChatAt.get(chatSessionKey);
  if (left != null) {
    const away = Date.now() - left;
    if (away > 0) lastAwayMs = away;
    returnChatAt.set(chatSessionKey, Date.now());
  }
}

/** 离开超过 30 秒算一次「真离开」（回来 = 打断吃醋场景成立；还没回来也算离开中） */
export function interruptedChat(chatSessionKey: string): boolean {
  const left = leaveChatAt.get(chatSessionKey);
  if (left == null) return false;
  const ret = returnChatAt.get(chatSessionKey);
  if (ret != null && ret > left) return ret - left >= 30_000;
  return Date.now() - left >= 30_000;
}

/** 最近一次「离开→回来」的时长（毫秒；从未离开返回 0） */
export function awayMs(): number {
  return lastAwayMs;
}

/* ---------------- 采集循环（真机增量轮询；网页端无循环直报） ---------------- */

/** 原生 getAppEvents 返回契约（android-shell 侧 NativePerception 新方法） */
interface NativeAppEventsResult {
  ok?: boolean;
  reason?: string;
  /** 增量事件（since 之后；原生侧已按 ts 升序） */
  events?: { pkg?: string; label?: string; ts?: number; via?: string }[];
  /** v12 感知自检：使用情况权限是否已授（原生侧如实上报） */
  usageGranted?: boolean;
  /** v12 感知自检：无障碍服务是否在跑（原生侧如实上报） */
  a11yActive?: boolean;
}

/** 循环定时器句柄（模块级单例：startAppAwarenessLoop 重复调用无害） */
let loopTimer: number | null = null;
/** 降级标记：确认 APK 无 getAppEvents 方法 / 连续失败 3 次 → 本会话不再轮询。
 *  v11 自愈修复：记录降级时刻——5 分钟后允许重试（原生桥在 App 冷启动早期可能
 *  短暂无响应，连续 3 次失败把整个会话判死是过度惩罚：用户切到真机模式后
 *  感知永远只剩 sim 事件，AI 就「不知道机主打开了什么 App」）。 */
let pollBroken = false;
let pollBrokenAt = 0;
let pollFailCount = 0;
/** 增量水位（上一次成功轮询读到的最大事件 ts） */
let lastPollTs = 0;

/** 降级自愈窗：过了这个时间允许重试原生轮询（毫秒） */
const POLL_BROKEN_RETRY_MS = 5 * 60_000;
/** v11 通道健康记账：最近一条真机事件时刻 / 最近一次原生轮询成功时刻（0=从未） */
let lastNativeEventAt = 0;
let lastPollOkAt = 0;

/**
 * v11 真机通道健康快照（注入块/诊断用）：
 * - 'ok'：真机模式下原生轮询近期成功过（或刚收到过真机事件）——通道活着；
 * - 'degraded'：真机模式下读不到任何原生信号（权限未授/桥断/循环未起）——
 *   此时感知里只有 sim.* 事件，注入块会如实告诉 AI「只看得到内嵌 App 动作」，
 *   绝不把网页手机的动作冒充成机主在真实手机上干的事；
 * - 'web'：网页模式（无真机通道概念，恒健康）。
 */
export function nativeChannelHealth(): 'ok' | 'degraded' | 'web' {
  if (jealousySenseModeIsWeb()) return 'web';
  if (!isNativePerception()) return 'degraded';
  const now = Date.now();
  if (lastPollOkAt > 0 && now - lastPollOkAt < 30_000) return 'ok'; // 循环活着且轮询刚成功
  if (lastNativeEventAt > 0 && now - lastNativeEventAt < CURRENT_APP_TTL) return 'ok'; // 最近还有真机事件进来
  return 'degraded';
}

/** 降级标记是否仍应拦截采集（5 分钟自愈窗过后放行重试） */
function pollBrokenActive(): boolean {
  if (!pollBroken) return false;
  if (Date.now() - pollBrokenAt >= POLL_BROKEN_RETRY_MS) {
    // 自愈窗已过：清降级标记，允许 startAppAwarenessLoop 重试原生通道
    pollBroken = false;
    pollFailCount = 0;
    return false;
  }
  return true;
}

/**
 * 启动事件采集循环（模块级单例；chat 页发送消息时 + setPrivacyMaster(true) 时调用）。
 * - 总开关关 → 直接 return 不采集（机主令：关 = 停采集）；
 * - 网页端 → 无需轮询（模拟器 openApp 直接调 reportSimAppOpen，事件主动进流）；
 * - 真机 → 每 5 秒调原生桥 'getAppEvents'（传 since=lastPollTs 读增量事件），
 *   每条过 reportAppOpen 隐私闸后入环形缓冲；APK 无该方法（旧壳）→ 桥抛错/超时 →
 *   catch 后降级（nativeMethodState 三态探测 'no' 秒级回退；unknown 连续失败 3 次停）。
 */
export function startAppAwarenessLoop(): void {
  if (typeof window === 'undefined') return;
  if (loopTimer !== null) return; // 单例：已启动（重复调用无害）
  if (pollBrokenActive()) return; // 本会话已确认无原生通道（降级态；5 分钟自愈窗后放行重试）
  if (!getPrivacySwitch().master) return; // 总开关关 → 循环不启动（空转都没有）
  if (!isNativePerception()) return; // 网页端：模拟器直报（web-sim），无需轮询
  // v7 网页模式：只记录网页访问（模拟器 openApp 直报），真机 App 零感知 → 不轮询原生
  if (jealousySenseModeIsWeb()) return;
  // 增量窗口从 2 分钟前起：首轮即能拿到「刚在用什么」而不会灌入开机以来的海量历史
  lastPollTs = Math.max(lastPollTs, Date.now() - 120_000);
  loopTimer = window.setInterval(() => {
    void pollNativeAppEvents();
  }, 5_000);
  void pollNativeAppEvents(); // 立即跑首轮
}

/** 停止采集循环（setPrivacyMaster(false) / 降级 / 测试用；重复调用无害） */
export function stopAppAwarenessLoop(): void {
  if (loopTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(loopTimer);
  }
  loopTimer = null;
}

/** v8 模式切换清理：停原生轮询 + 清空环形缓冲/水位线（网页↔真机事件不串流，
 *  切换后注入块/播报立即只反映新模式的事件—— jealousy-lock.updateJealousyConfig 调）。
 *  v11 根修：同时复位降级标记 pollBroken/pollBrokenAt/pollFailCount 与增量水位线——
 *  旧版不清降级标记，用户在网页预览/旧壳里跑过一次（连续 3 次桥超时）后再切真机
 *  模式，startAppAwarenessLoop 永远直接 return：原生事件永远进不来，感知里只剩
 *  sim.* 事件 →「选了真机，显示的还是网页的 App，AI 也不知道我打开了什么」。 */
export function resetAwarenessForModeSwitch(): void {
  stopAppAwarenessLoop();
  pollBroken = false;
  pollBrokenAt = 0;
  pollFailCount = 0;
  lastPollTs = 0;
  clearAwarenessCache();
}

/**
 * v12 真机通道状态快照（设置页「感知自检」+ 诊断用）：
 * - usageGranted / a11yActive：最近一次 getAppEvents 原生返回的两通道权限/服务状态；
 * - lastPollOkAt / lastNativeEventAt：轮询与事件记账（nativeChannelHealth 同源）。
 */
export interface NativeChannelStatus {
  usageGranted: boolean;
  a11yActive: boolean;
  lastPollOkAt: number;
  lastNativeEventAt: number;
  health: 'ok' | 'degraded' | 'web';
}
let channelUsageGranted = false;
let channelA11yActive = false;

/** 同步读真机通道状态（未轮询过时权限位为 false；health 与 nativeChannelHealth 同口径） */
export function readNativeChannelStatus(): NativeChannelStatus {
  return {
    usageGranted: channelUsageGranted,
    a11yActive: channelA11yActive,
    lastPollOkAt,
    lastNativeEventAt,
    health: nativeChannelHealth(),
  };
}

/** 单轮增量轮询（循环体）：读原生 getAppEvents → 逐条 reportAppOpen 入流 */
async function pollNativeAppEvents(): Promise<void> {
  // 总开关被中途关掉 / v7 切回网页模式：自终止（网页模式下真机 App 零感知）
  if (!getPrivacySwitch().master || jealousySenseModeIsWeb()) {
    stopAppAwarenessLoop();
    return;
  }
  try {
    // 三态能力探测：新 APK 确认没有 getAppEvents → 秒级降级，省每 5 秒一次的桥超时
    const st = await nativeMethodState('getAppEvents');
    if (st === 'no') {
      pollBroken = true;
      pollBrokenAt = Date.now();
      stopAppAwarenessLoop();
      return;
    }
    const r = await nativeCall<NativeAppEventsResult>('getAppEvents', { since: lastPollTs }, 6_000);
    if (r && r.ok !== false) {
      pollFailCount = 0;
      lastPollOkAt = Date.now(); // v11 通道健康记账（r.ok===false=权限未授，不算成功）
      // v12 感知自检记账：原生如实上报的两通道状态（设置页「感知自检」读）
      channelUsageGranted = r.usageGranted === true;
      channelA11yActive = r.a11yActive === true;
      let maxTs = lastPollTs;
      for (const ev of r.events ?? []) {
        if (!ev || typeof ev.pkg !== 'string' || !ev.pkg) continue;
        const ts = typeof ev.ts === 'number' && ev.ts > 0 ? ev.ts : Date.now();
        if (ts <= lastPollTs) continue; // 增量去重（水位线以下不重放）
        if (ts > maxTs) maxTs = ts;
        // via=a11y → 无障碍通道（方案B 毫秒级）；否则 UsageStats 通道（方案A 秒级）
        reportAppOpen(
          ev.pkg,
          typeof ev.label === 'string' && ev.label.trim() ? ev.label.trim() : '',
          ev.via === 'a11y' ? 'native-a11y' : 'native-usage',
          ts,
        );
      }
      lastPollTs = maxTs;
    }
    // r.ok === false：原生侧如实拒绝（如「使用情况」权限未授予）——静默等机主授权，不计失败
  } catch {
    // 桥无响应（旧 APK 无方法）/ 超时 → 降级：连续 3 次失败后停轮询（v11：记降级
    // 时刻，5 分钟自愈窗后 startAppAwarenessLoop 会再放行重试——冷启动早期桥抖动
    // 不再把整个会话的感知判死）
    pollFailCount += 1;
    if (pollFailCount >= 3) {
      pollBroken = true;
      pollBrokenAt = Date.now();
      stopAppAwarenessLoop();
    }
  }
}

// ---------------- v11 自启动（开机即采集 + 回前台自愈） ----------------

/**
 * v11 感知采集自启动（机主令「应用感知有时候显示有时候不显示」根修）：
 * 旧版采集循环只在「聊天页发消息 / 切感知模式 / 开隐私总开关」时启动——
 * APK 冷启动后到发出第一条消息之前，真机事件永远进不来（轮询循环根本没跑），
 * 感知里只剩 sim.* 事件（网页手机的动作），AI 就说机主「在用网页里的 App」。
 * 现在模块加载即尝试启动（内部自守闸：网页模式/非 APK/总开关关 → 直接 return，
 * 重复调用无害）；APK 从后台回前台（WebView 定时器可能被系统冻结过）再拉一次。
 *
 * v12 双通道提速/根修（机主令「真机打开 QQ 不显示 + 网站模式显示慢」）：
 * ① 原生事件直推入口 window.__nativeAppEvent：无障碍服务（AiAccessibilityService）
 *   在真前台切换的瞬间经 evaluateJavascript 把事件推给本模块（毫秒级，不依赖
 *   JS 5 秒轮询——WebView 后台定时器被国产 ROM 冻结时轮询停摆，事件仍能进来；
 *   a11y 服务由系统独立绑定，抗进程冻结）。事件过 reportAppOpen 同一道隐私闸
 *   与模式闸，与轮询事件 2 秒去重天然合并；
 * ② 回前台立即补拉：旧版 visibilitychange 只调 startAppAwarenessLoop——循环
 *   挂着时（loopTimer !== null）直接 return，要等下一个 5 秒 tick 才补增量；
 *   现在回前台直接 pollNativeAppEvents() 立即拉（WebView 冻结期间攒下的
 *   UsageStats 历史 + a11y 环形缓冲增量一次到位，气泡秒出）。
 */
if (typeof window !== 'undefined') {
  try {
    startAppAwarenessLoop();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        startAppAwarenessLoop();
        void pollNativeAppEvents(); // v12：回前台立即补拉增量（不等下一 5s tick）
      }
    });
  } catch {
    /* 自启动失败静默（发消息时仍会再启动） */
  }
  // v12 原生事件直推入口（MainActivity.pushNativeAppEvent → evaluateJavascript 调用）：
  // a11y 服务事件驱动（TYPE_WINDOW_STATE_CHANGED 双闸校验后的真前台切换），毫秒级直达
  // 感知流——与 5 秒轮询（UsageStats 增量）双通道并存，同一次打开 2 秒去重合并。
  try {
    const w = window as typeof window & { __nativeAppEvent?: (pkg: string, ts: number) => void };
    if (typeof w.__nativeAppEvent !== 'function') {
      w.__nativeAppEvent = (pkg: string, ts: number): void => {
        reportAppOpen(
          String(pkg ?? '').trim(),
          '',
          'native-a11y',
          typeof ts === 'number' && ts > 0 ? ts : Date.now(),
        );
      };
    }
  } catch {
    /* 直推入口挂载失败：轮询兜底仍在 */
  }
}

// ---------------- dev 测试钩子 ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __appAwarenessTest?: unknown };
  w.__appAwarenessTest = { reportSimAppOpen, reportAppOpen, buildAppAwarenessBlockForContact, buildAppAwarenessBlock, getPrivacySwitch, setPrivacyMaster, markAwarenessConsumed, nativeChannelHealth, readNativeChannelStatus };
}
