'use client';

/**
 * 吃醋锁（v1.9.19，v1.9.35 Web 化）——「AI 真实吃醋并锁应用」核心库。
 *
 * v1.9.35 按机主重构令：旧 Shizuku（pm suspend/dumpsys/截图）路径全面退役（v2.0.0 原生化），
 * 锁定/巡检/拉回全部走 Web 网页生态（虚拟手机）：
 * - 守望者（JealousyWatcher）周期探测虚拟手机当前打开的 App（web-usage-ledger）；
 * - 三类触发：A 连续刷娱乐 App 超时且期间没回 AI 消息 / B 聊天里说了「去看剧/刷视频」
 *   随后消失且坐实在娱乐 App / C 焦虑值达危险阈值；
 * - 触发后把【前台包名 + 焦虑值 + 记忆上下文】交给大模型，按角色人设决定是否锁
 *   （web-app-lock：图标置灰、点开只弹 TA 的留言、倒计时/哄好/强制三通道解锁）；
 * - 锁定成功：AI 在聊天界面发剧情消息 + 系统通知 + 写记忆 + 全屏锁定弹窗（回 APP 强制弹）；
 * - 解锁三通道：哄好（AI 输出 [手机操作:解冻:包名]）/ 倒计时到点 / 强制解锁（写戏剧性记忆）。
 *
 * v1.9.28 锁定期间主动巡检（「AI 吃醋了会盯着你」）：
 * - 默认锁定 15 分钟自动解锁（countdownMin 可自定义 5~180）；
 * - 锁定期每 patrolMin（默认 3）分钟一轮巡检：虚拟手机当前 App + 多任务清单 +
 *   虚拟使用时长账本（web-usage-ledger）；
 * - 巡检情报交大模型按人设决策：发吃醋喊话（deliverProactiveMsg）/ 把机主从别的
 *   软件拽回本 APP（网页切回聊天页 + 系统通知，每锁最多 2 次）；
 * - 最新巡检情报注入聊天上下文（buildJealousyLockBlock）——机主回来聊天时 AI 能
 *   自然说出「我看到你刚才还在刷抖音」。
 *
 * 存储：
 * - 配置 localStorage `jealousy-lock-cfg-v1`（同步读，设置页即点即存）；
 * - 运行状态 IndexedDB kvRaw `jealousy-lock-rt`（跨会话持久化：倒计时/冷却/巡检重启不丢）。
 *
 * 依赖方向（无环）：jealousy-lock → anxiety / web-app-lock / memory / persona / local-notify；
 * ai-mood → jealousy-lock（buildJealousyLockBlock 注入聊天上下文）；
 * device-autonomy → jealousy-lock（解冻钩子 onJealousyUnfreeze / isJealousyUnlockAllowed）。
 */

import { kvGetRaw, kvSetRaw } from './idb-kv';
import { readAnxiety, anxietyOf } from './anxiety';
import { beginNotifyCollect, endNotifyCollect, markNotifiesConsumed } from './notify-consumed';
import { buildPersonaSystemPrompt } from './persona';
import { listContacts, cachedOwnerName } from './contacts-store';
import { getActiveProactiveChats } from './proactive-msg';
import type { ContactRecord } from '@/lib/contacts';
import { notifyIfHidden } from './local-notify';
import { setAiActionTarget, setAutonomyMaster, setAutonomyCap } from './device-autonomy';
import { webAppOfPkg, webPkgOfApp, setWebFrozen, unfreezeWebPkg, clearWebFrozenSrc, pruneExpiredWebFrozen, requestWebLockOverlay, webLockAttemptCount } from './web-app-lock';
// v2.0 双模式感知层（模式隔离：网页/真机各自采集；v2.0.0 锁应用=全屏遮罩 / 强行拉回 bringToFront / 偷窥=无障碍截屏）
import { collectSenseIntel, deviceLockApp, deviceUnlockApp, deviceLockState, devicePullback, devicePeekScreen, fmtMs, evidenceImageOf, type SenseIntel } from './jealousy-sense';
// v3.0 全工具查岗引擎（吃醋流程动用全部工具：通知/APP时长/屏幕使用时长/截屏/最近应用/清单/日程/待办/电量/音量/天气）
import { runJealousySweep, renderSweepBlock, sweepBrief } from './jealousy-sweep';
// v1.9.43 原生吃醋守护前台服务（真机模式后台调度兑底：WebView 被杀也到点解锁/检测强解）
import { nativeJealousyGuardSyncLock, nativeJealousyGuardDrainEvents } from './native-perception';
import type { SenseMode } from './jealousy-sense-types';
// v6.3 sense-final 会话活跃判定（全通道心跳：网页三端/真机IM/语音——吃醋误触发根修）
import { isGlobalSessionActive, isChattingWithAiOn, sessionActivePromptLine, lastEngagement, sinceLastEngagementMs, SESSION_ACTIVE_GRACE_MS } from './session-active';
// v6.3 联系人隔离：包名 → 联系人 App 通道判定（QQ/微信）
import { contactAppChannelOf } from './app-awareness';
// v6.4 决策一致性三件套：全局决策闸（互斥+优先级队列+安全词）+ 决策历史（few-shot）+
// 钝感账本（装不知道/装刚发现）；promise-ledger 承诺违约（查岗话术随记忆升级）；
// usage-timer 倒计时状态（action_timeout_timer 到期消费）。
import { runExclusive, isJealousyPaused, noteJealousyDisabled } from './decision-gate';
// v6.6 计数一致性（防嘴演）+ 聊天锁注入
import { buildCountGroundingBlock, generateWithCountIntegrity } from './count-integrity';
import { recordDecision, decisionFewShotBlock, REASON_CODES, REASON_CODE_LABELS, type ReasonCode } from './decision-history';
import { dullnessRecallBlock } from './jealousy-dullness';
import { settlePromises, promiseRecallBlock, notePromiseKeptByChat, type PromiseRec } from './promise-ledger';
import { dueTimers, armTimerFired, type TimerRec } from './jealousy-query-tools';
// v6.4 模块双实例防护：rt 内存镜像挂 globalThis（turbopack dev 下静态树/动态树双实例化时
// rtCache 会分裂——dev 钩子注入的 lastChat 在 A 实例，事件直通链读 B 实例读到空）
import { gstate, G } from './global-singletone';
// v6.5 联系人级感知隔离（A 全感知+查岗 / B 只播报 / C 零感知）：吃醋链的门 + AI 层状态行
// v7 感知重构：联系人级黑名单内容分级（peek 门禁）+ 查岗频次/截屏偷窥的联系人覆盖
import { isWatchAllowedForContact, getContactSense, contactWatchOverride, effectivePeekFor, isContentReadableForContact } from './contact-sense';

// 注意：memory.ts 反向依赖 chat-stream-store（abortStreamsByPrefix），而 chat-stream-store →
// jealousy-lock（noteJealousyEngagement）——静态导入 memory 会成环，故全部动态导入（调用点均为异步上下文）。
// 同理 proactive-msg（deliverProactiveMsg，其经 ai-mood 与 chat-stream-store 相连）也动态导入。

// ---------------- 配置（localStorage 同步读） ----------------

export interface JealousyConfig {
  /** 总开关（危险能力，默认关） */
  enabled: boolean;
  /** 触发 A：连续刷娱乐 App 阈值（分钟） */
  entertainMin: number;
  /** 触发 C：焦虑危险阈值（0~100） */
  anxietyThreshold: number;
  /** 倒计时自动解锁（分钟）；v1.9.28 默认 15（用户规格：吃醋锁让他 15 分钟，可自定义）；
   *  v2.0 起为「AI 未指定锁定时长时的兜底默认」——AI 可自行决定 3/5/15/30 分钟或直到哄好 */
  countdownMin: number;
  /** 两次锁定之间冷却（分钟） */
  cooldownMin: number;
  /** 娱乐 App 包名清单 */
  entertainPkgs: string[];
  /** v1.9.28 锁定期间 AI 主动巡检（截图/查后台/使用时长 → 按人设喊话/拉回） */
  patrolEnabled: boolean;
  /** v1.9.28 巡检间隔（分钟） */
  patrolMin: number;
  /** v1.9.28 允许 AI 把机主从别的软件拉回本 APP */
  pullbackEnabled: boolean;
  // ---------------- v2.0「赛博伴侣」升级 ----------------
  /** 查岗模式：'web'=只读网页内部状态 / 'device'=经原生系统 API+无障碍服务读真实手机（严格模式隔离） */
  senseMode: SenseMode;
  /** 定时暗中观察间隔（分钟；默认 15，可自定义）——无论有无锁都周期性采集情报交 AI 决策 */
  watchMin: number;
  /**
   * v6.3 sense-final 查岗频次档位（机主令：关 / 每10分 / 每20分 / 每30分 / 每小时 / 自定义）：
   * 'off'=停暗中观察；'10'|'20'|'30'|'60'=固定档；'custom'=用 watchMin 自定义值。
   * 旧配置未存过该字段 → 'custom'（沿用原 watchMin，行为零变化）。
   * v7：档位 = 用户侧约束（上限/基线）；上限内何时查、查多紧由 AI 按人设记忆上下文
   * 自定（加急度=决策输出字段 urgency，见 watchGapMs/nextGapMs）；各联系人可在
   * 聊天设置里独立覆盖（contact-sense contactWatchOverride，'inherit'=用这里的全局值）。
   */
  watchTier: 'off' | '10' | '20' | '30' | '60' | 'custom';
  /** 截屏偷窥：真机模式下 AI 可静默截屏并让识图模型看一眼（网页模式无此通道，开关不生效）；
   *  v7 按联系人独立覆盖（contact-sense effectivePeekFor），且仅对非黑名单 App 生效 */
  peekEnabled: boolean;
  /** 锁定时长由 AI 决定（关=一律用 countdownMin 默认值） */
  lockMinByAi: boolean;
  // ---------------- v6.4 sense-live（感知的钝感力 + 事件直通） ----------------
  /**
   * 事件直通（主动查岗成立的命脉）：切走事件 3 秒内开始进入 TA 的脑子（防抖收口+
   * 钝感摊骰+快速决策）→ TA 主动发问；关闭时事件仍入总线但只走 tick 兑底链路
   * （「你回来他才反应过来」的旧体验）。
   */
  eventReact: boolean;
  /** 钝感力开关（v7 UI 已下线：系统内部固定开——小事装傻、大事必抓；幅度由人设驱动） */
  dullnessEnabled: boolean;
  /** 钝感系数 0~1（v7 UI 已下线：固定 0.3，不可自定义——用户「感觉不到但存在」） */
  dullness: number;
}

const CFG_KEY = 'jealousy-lock-cfg-v1';

/** 娱乐 App 预设（设置页点选用；中文名展示用） */
export const ENTERTAIN_PRESETS: [string, string][] = [
  ['抖音', 'com.ss.android.ugc.aweme'],
  ['快手', 'com.smile.gifmaker'],
  ['B站', 'tv.danmaku.bili'],
  ['小红书', 'com.xingin.xhs'],
  ['微博', 'com.sina.weibo'],
  ['番茄小说', 'com.dragon.read'],
  ['王者荣耀', 'com.tencent.tmgp.sgame'],
  ['和平精英', 'com.tencent.tmgp.pubgmhd'],
  ['原神', 'com.miHoYo.Yuanshen'],
  ['英雄联盟手游', 'com.tencent.lolm'],
];

/** 常见包名 → 中文名（锁定弹窗/通知/记忆展示用；未知包名回退原样） */
const PKG_DISPLAY: Record<string, string> = Object.fromEntries([
  ...ENTERTAIN_PRESETS,
  ['QQ音乐', 'com.tencent.qqmusic'],
  ['网易云音乐', 'com.netease.cloudmusic'],
  ['淘宝', 'com.taobao.taobao'],
  ['京东', 'com.jingdong.app.mall'],
  ['拼多多', 'com.xunmeng.pinduoduo'],
  ['美团', 'com.sankuai.meituan'],
  // v1.9.21：网页内锁定对象补充（浏览器/照片/X论坛——网页降级时 pkgDisplayName 也要给中文名）
  ['浏览器', 'com.android.browser'],
  ['照片', 'com.android.gallery3d'],
  ['X论坛', 'com.x.forum'],
  // v1.9.8：网页模式全部内置 App 中文名（用户要求：锁定界面不要显示英文包名）
  ['备忘录', 'com.android.notes'],
  ['时钟', 'com.android.deskclock'],
  ['日历', 'com.android.calendar'],
  ['天气', 'com.android.weather'],
  ['相机', 'com.android.camera'],
  ['通讯录', 'com.android.contacts'],
  ['设置', 'com.android.settings'],
  ['微信', 'com.tencent.mm'],
  ['QQ', 'com.tencent.mobileqq'],
  ['信息', 'com.android.sms'],
  ['电话', 'com.android.dialer'],
].map(([name, pkg]) => [pkg, name]));

export function pkgDisplayName(pkg: string): string {
  const builtin = PKG_DISPLAY[pkg];
  if (builtin) return builtin;
  return loadLabelCache()[pkg] ?? pkg;
}

/** 原生应用名缓存持久键（pkg → 中文应用名；跨会话复用，避免每次都过桥） */
const LABEL_CACHE_KEY = 'pkg-label-cache-v1';

/** 原生 PackageManager 解析结果缓存（内存态；从 localStorage 懒加载） */
let labelCache: Record<string, string> | null = null;

function loadLabelCache(): Record<string, string> {
  if (labelCache !== null) return labelCache;
  if (typeof window === 'undefined') return (labelCache = {});
  try {
    const raw = window.localStorage.getItem(LABEL_CACHE_KEY);
    labelCache = raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    labelCache = {};
  }
  return labelCache;
}

function saveLabelCache(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LABEL_CACHE_KEY, JSON.stringify(labelCache ?? {}));
  } catch {
    /* 隐私模式写失败静默（仅本会话生效） */
  }
}

/**
 * v2.2 需求一：异步解析包名中文名（锁定界面/工具气泡不显示英文包名）。
 * 优先级：内置映射 > 原生缓存 > 原生 PackageManager（applicationLabel）> 包名兜底。
 * 原生不可用/解析失败 → 原样返回包名（需求一.2 兜底）。
 */
export async function resolvePkgDisplayName(pkg: string): Promise<string> {
  const p = (pkg ?? '').trim();
  if (!p) return pkg;
  if (PKG_DISPLAY[p]) return PKG_DISPLAY[p];
  const cache = loadLabelCache();
  if (cache[p]) return cache[p];
  try {
    const { nativeGetAppLabel } = await import('./native-perception');
    const label = await nativeGetAppLabel(p);
    if (label) {
      cache[p] = label;
      saveLabelCache();
      bump(); // 通知订阅者重渲染（锁定弹窗等直读 pkgDisplayName 的界面换上中文名）
      return label;
    }
  } catch {
    /* 原生桥异常 → 兜底包名 */
  }
  return p;
}

function defaultCfg(): JealousyConfig {
  return {
    enabled: false,
    entertainMin: 30,
    anxietyThreshold: 80,
    countdownMin: 15,
    cooldownMin: 60,
    entertainPkgs: ENTERTAIN_PRESETS.slice(0, 6).map(([, p]) => p),
    patrolEnabled: true,
    patrolMin: 3,
    pullbackEnabled: true,
    // v2.0：默认网页模式（安全沙箱/浏览器预览可用；真机模式需 APK+原生权限）
    senseMode: 'web',
    watchMin: 15,
    watchTier: 'custom',
    peekEnabled: true,
    lockMinByAi: true,
    // v6.4 sense-live：事件直通默认开（现场反应命脉）；v7 钝感力固定内部值 0.3（UI 下线）
    eventReact: true,
    dullnessEnabled: true,
    dullness: 0.3,
  };
}

export function getJealousyConfig(): JealousyConfig {
  if (typeof window === 'undefined') return defaultCfg();
  try {
    const raw = window.localStorage.getItem(CFG_KEY);
    if (!raw) return defaultCfg();
    const p = JSON.parse(raw) as Partial<JealousyConfig>;
    const d = defaultCfg();
    return {
      enabled: p.enabled === true,
      entertainMin: clampNum(p.entertainMin, 5, 180, d.entertainMin),
      anxietyThreshold: clampNum(p.anxietyThreshold, 50, 100, d.anxietyThreshold),
      countdownMin: clampNum(p.countdownMin, 5, 180, d.countdownMin),
      cooldownMin: clampNum(p.cooldownMin, 10, 240, d.cooldownMin),
      entertainPkgs: Array.isArray(p.entertainPkgs) ? p.entertainPkgs.filter((x) => typeof x === 'string' && /^[\w.]+$/.test(x)).slice(0, 60) : d.entertainPkgs,
      // v1.9.28 新字段；v11 机主令「锁定期间主动巡检开关删除」：巡检恒开——
      // 旧存量 false 一律归位 true（锁定后 TA 每隔几分钟看看你在干嘛，不再可关）
      patrolEnabled: true,
      patrolMin: clampNum(p.patrolMin, 1, 15, d.patrolMin),
      pullbackEnabled: p.pullbackEnabled !== false,
      // v2.0 新字段向后兼容（旧配置全部取默认：网页模式/15 分钟暗中观察/主动查岗开）
      senseMode: p.senseMode === 'device' ? 'device' : 'web',
      watchMin: clampNum(p.watchMin, 5, 120, d.watchMin),
      watchTier: p.watchTier === 'off' || p.watchTier === '10' || p.watchTier === '20' || p.watchTier === '30' || p.watchTier === '60' || p.watchTier === 'custom' ? p.watchTier : 'custom',
      peekEnabled: p.peekEnabled !== false,
      lockMinByAi: p.lockMinByAi !== false,
      // v6.4 新字段向后兼容；v7 钝感 UI 下线——固定内部值（旧存量 0.45 一律归一到 0.3，
      // 人设驱动幅度由决策提示词负责）
      eventReact: p.eventReact !== false,
      dullnessEnabled: true,
      dullness: 0.3,
    };
  } catch {
    return defaultCfg();
  }
}

function clampNum(v: unknown, min: number, max: number, dft: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : dft;
  return Math.max(min, Math.min(max, n));
}

/**
 * v1.9.23 AI 工具调用：把一批包名加入吃醋锁「娱乐 App 清单」（AI 经 addJealousyLockApps
 * 工具自动拉取手机应用列表后增补用）。包名格式校验 + 去重 + 60 上限；返回增补结果供工具回话。
 */
export function addJealousyEntertainPkgs(pkgs: string[]): { added: string[]; skipped: string[] } {
  const cfg = getJealousyConfig();
  const added: string[] = [];
  const skipped: string[] = [];
  for (const p of pkgs) {
    const pkg = typeof p === 'string' ? p.trim() : '';
    if (!/^[\w.]+$/.test(pkg) || cfg.entertainPkgs.includes(pkg) || added.includes(pkg)) {
      skipped.push(pkg);
      continue;
    }
    if (cfg.entertainPkgs.length + added.length >= 60) {
      skipped.push(pkg);
      continue;
    }
    added.push(pkg);
  }
  if (added.length > 0 && typeof window !== 'undefined') {
    cfg.entertainPkgs = [...cfg.entertainPkgs, ...added];
    window.localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  }
  return { added, skipped };
}

export function updateJealousyConfig(patch: Partial<JealousyConfig>): JealousyConfig {
  const prev = getJealousyConfig();
  const next = { ...prev, ...patch };
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(CFG_KEY, JSON.stringify(next));
    // 开启吃醋锁时自动放开「AI 动手」总开关与冻结单项（哄好解锁走 [手机操作:解冻] 管线）
    if (patch.enabled === true) {
      try {
        setAutonomyMaster(true);
        setAutonomyCap('freeze', true);
      } catch {
        /* 自主能力配置写失败不影响吃醋锁开关本身 */
      }
    }
    // v7 开关只控主动巡逻（机主令：吃醋工具不开也可以用，只是不主动来查岗）：
    // ① 总开关 enabled：false → 解掉现存吃醋锁（锁着就是查岗动作，关开关=放人）+
    //    终止闸清队列/开 abort 窗（in-flight 主动链 LLM 白跑但投递前会被
    //    isJealousyPaused 作废）——注意事件直通（现场反应）不在清理范围：
    //    关开关后 TA 对「刚发生的事」仍可当场反应（含截图质问），只是不再主动巡逻；
    // ② 事件直通 eventReact：false → 清直通防抖 + abort 窗（已启动的直通链投递前作废）；
    // ③ watchTier→'off'：watchGapMs=∞ 自然不触发（无需止血）。
    // v7 感知模式切换：web→device 重启感知采集循环（device 侧自会在网页模式下自终止）。
    if (patch.enabled === false) {
      try {
        noteJealousyDisabled();
        void unlockJealousy('disabled').catch(() => null);
        // v6.6：聊天锁属于查岗链终极形态——关开关一并放人（Bug 2 三层全关口径）
        void import('./chat-lock').then((m) => m.noteChatLockDisabled()).catch(() => null);
      } catch {
        /* 止血失败不影响开关落盘（投递前检查仍会拦住） */
      }
    } else if (patch.eventReact === false) {
      try {
        void import('./jealousy-react').then((m) => m.abortReactChain()).catch(() => null);
      } catch {
        /* 同上 */
      }
    }
    // v8 感知模式切换（机主令：网页的显示网页上面的，真机显示真机上面的）：
    // 双向清残留（网页↔真机事件不串流：停轮询 + 清环形缓冲/水位线），
    // device 方向随后重启感知采集循环（内部自会按模式/权限闸）。
    if (patch.senseMode === 'device' || patch.senseMode === 'web') {
      // v11 两开关统一根修：查岗感知模式切换时同步「AI 动手范围」——
      // 旧版两开关互不知情（感知选真机、动手范围仍 web → lockApp/switchToChat
      // 等真机工具全被 DEVICE_TOOL_WEB_ONLY 拦死，机主看到的就是「不锁了、
      // 也不拉回来了」）。现在感知切真机 = 动手范围也真机（感知切回网页 = 网页）。
      try {
        setAiActionTarget(patch.senseMode);
      } catch {
        /* 同步失败不影响感知模式本身（getAiActionTarget 已有 OR 兜底口径） */
      }
      void import('./app-awareness')
        .then((m) => {
          m.resetAwarenessForModeSwitch();
          if (patch.senseMode === 'device') m.startAppAwarenessLoop();
        })
        .catch(() => null);
    }
  }
  bump();
  return next;
}

// ---------------- 运行状态（IndexedDB 持久化 + 内存缓存） ----------------

export type JealousyApp = 'wx' | 'qq' | 'sms';
export type LockTriggerKind = 'entertain' | 'depart' | 'anxiety' | 'contact' | 'promise' | 'timer';

export interface JealousyLock {
  pkg: string;
  contactId: string;
  app: JealousyApp;
  charName: string;
  reason: string;
  lockedAt: number;
  unlockAt: number;
  /** 全屏弹窗已展示过的时间（0=未展示；去哄哄/强制解锁后不再自动弹） */
  overlayShownAt: number;
  triggerKind: LockTriggerKind;
  /** v1.9.21：锁在网页内（原生通道不可用时降级）——弹窗/聊天上下文文案适配用 */
  web: boolean;
  /** v2.0：本锁由哪次决策产生（watch=暗中观察 / trigger=硬触发；聊天上下文叙事用） */
  bornFrom: 'watch' | 'trigger';
  /** v2.0：锁定时长是否为「直到哄好」（true=UI 显示直到哄好，unlockAt 是安全兜底而非真实预期） */
  untilCoaxed: boolean;
  /** v2.0：强制解锁感知——本轮锁活跃期内是否已发过「阴阳怪气」消息（防重复轰炸） */
  breachNotified: boolean;
}

/** v1.9.28 锁定期间的巡检状态（锁定解除即清零） */
export interface JealousyPatrol {
  /** 上次巡检时间 */
  lastAt: number;
  /** 本轮锁定累计巡检次数 */
  count: number;
  /** 最近一次巡检情报摘要（聊天上下文注入用：AI 自然提起「我看到你在刷X」） */
  lastIntel: string;
  /** 上次拉回时间 */
  lastPullbackAt: number;
  /** 本轮锁定累计拉回次数 */
  pullbackCount: number;
}

/** v2.0 定时暗中观察状态（总开关开启即运行，与有无锁无关） */
export interface JealousyWatch {
  /** 上次暗中观察时间 */
  lastAt: number;
  /** 今日累计暗中观察次数 */
  count: number;
  /** 最近一次观察到的情报摘要（聊天上下文注入：AI 能自然提起「我看到你在刷X」） */
  lastIntel: string;
  /** 最近一次决策动作（quiet 静默 / warn 警告 / lock 锁定 / peek 偷窥；跨日清零） */
  lastAct: 'quiet' | 'warn' | 'lock' | 'peek' | '';
  /** @deprecated v7：旧「怀疑窗口」字段（30 分钟硬编码已下线）；兼容旧存量不再读 */
  suspectUntil?: number;
  /**
   * v7 加急度落地：AI 上轮输出的 urgency 决定的下一次观察间隔（毫秒；0/缺省=正常节奏）。
   * 每轮观察后由决策输出重写——immediate→90s、soon→档位一半、skip→归零。
   * 只能比基线更紧（AI 可加密不可放宽，用户档位仍是约束上限）。
   */
  nextGapMs?: number;
  /** 今日记账日（跨日自动清零 count） */
  day: string;
}

export interface JealousyRuntime {
  /** 当前连续娱乐前台（包名+起点；换 App/离开即重置） */
  fg: { pkg: string; since: number; decidedAt: number } | null;
  /**
   * v6.3 联系人隔离·打断吃醋：当前连续在联系人 App（QQ/微信）前台（包名+通道+起点）。
   * 机主在聊天 App 里但在和别的联系人聊（与 TA 的通道无新心跳）→ 打断吃醋触发素材。
   */
  contactFg: { pkg: string; app: 'qq' | 'wx'; since: number; decidedAt: number } | null;
  /** 最近一次用户真实私聊（选「吃醋剧情归属角色」用） */
  lastChat: { contactId: string; app: JealousyApp; at: number } | null;
  /** 用户「去看剧了/刷视频去了」意图（2h 有效） */
  departIntent: { at: number; text: string; contactId: string; app: JealousyApp } | null;
  /** 活跃锁（一次只锁一个应用） */
  lock: JealousyLock | null;
  /** v1.9.28 锁定期间巡检状态（无锁时为 null） */
  patrol: JealousyPatrol | null;
  /** v2.0 定时暗中观察状态（enabled 总开关开启后即非 null） */
  watch: JealousyWatch | null;
  /** 上次锁定时间（冷却用） */
  lastLockAt: number;
  /** 上次决策时间（无论锁没锁；防 tick 反复触发决策） */
  lastDecisionAt: number;
  /** 上次解锁（通道留痕；breach=强制解锁感知发现的强行突破；quiz=问答解锁答对） */
  lastUnlock: { at: number; kind: 'coaxed' | 'timeout' | 'forced' | 'breach' | 'quiz'; pkg: string } | null;
  /** 解锁指令失败待重试的包名（原生通道失联兜底；成功即清、4h 过期） */
  pendingUnfreeze: { pkg: string; since: number } | null;
  /** 最近一次 tick（调试/观测用） */
  lastTickAt: number;
}

const RT_KEY = 'jealousy-lock-rt';

function defaultRt(): JealousyRuntime {
  return { fg: null, contactFg: null, lastChat: null, departIntent: null, lock: null, patrol: null, watch: null, lastLockAt: 0, lastDecisionAt: 0, lastUnlock: null, pendingUnfreeze: null, lastTickAt: 0 };
}

/** 今日日期键（watch.count 跨日清零用） */
function dayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 读/建暗中观察状态（旧记录跨日自动清零 count） */
function readWatch(rt: JealousyRuntime): JealousyWatch {
  const today = dayKey();
  if (rt.watch && rt.watch.day === today) return rt.watch;
  return { lastAt: 0, count: 0, lastIntel: '', lastAct: '', nextGapMs: 0, day: today };
}

// v6.4 双实例防护：rtCache 挂 globalThis（键 __aiphone_jealousy_rt）——两个模块实例
// （静态树/动态树）共用同一份内存镜像，dev 钩子写入与决策链读取不再分裂。
const rtCacheRef = gstate<{ rt: JealousyRuntime | null }>(G.jealousyRt, () => ({ rt: null }));

export function readJealousyRuntime(): JealousyRuntime {
  if (rtCacheRef.rt) return rtCacheRef.rt;
  try {
    const raw = kvGetRaw<Partial<JealousyRuntime>>(RT_KEY);
    rtCacheRef.rt = raw && typeof raw === 'object' ? { ...defaultRt(), ...raw } : defaultRt();
  } catch {
    rtCacheRef.rt = defaultRt();
  }
  return rtCacheRef.rt;
}

function writeRt(patch: Partial<JealousyRuntime> | ((rt: JealousyRuntime) => Partial<JealousyRuntime>)): JealousyRuntime {
  const cur = readJealousyRuntime();
  const p = typeof patch === 'function' ? patch(cur) : patch;
  rtCacheRef.rt = { ...cur, ...p };
  try {
    kvSetRaw(RT_KEY, rtCacheRef.rt);
  } catch {
    /* 写盘失败仅本次会话生效 */
  }
  bump();
  return rtCacheRef.rt;
}

// ---------------- 订阅（overlay 用 useSyncExternalStore） ----------------

let version = 0;
const listeners = new Set<() => void>();

function bump(): void {
  version += 1;
  for (const cb of listeners) {
    try {
      cb();
    } catch {
      /* 订阅者异常不影响广播 */
    }
  }
}

export function subscribeJealousy(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getJealousyVersion(): number {
  return version;
}

// ---------------- 包名判定 ----------------

/** 绝不锁的应用：本 APP / 桌面 / 系统界面 / 输入法 / 通讯（锁了用户就没法回来哄 AI 了） */
const NEVER_LOCK = new Set([
  'com.z.aiphone',
  'com.android.systemui',
  'com.android.launcher3',
  'com.miui.home',
  'com.huawei.android.launcher',
  'com.hihonor.android.launcher',
  'com.oplus.launcher',
  'com.tencent.mm',
  'com.tencent.mobileqq',
  'com.android.dialer',
  'com.android.contacts',
  'com.android.mms',
  'com.android.settings',
  'com.android.camera2',
  'com.android.camera',
  'com.miui.securitycenter',
]);

export function isNeverLockPkg(pkg: string): boolean {
  return NEVER_LOCK.has(pkg) || /launcher|inputmethod/i.test(pkg);
}

/**
 * 真机模式永不锁清单（v2.1 机主需求）：真机上除本 APP 自身 + 系统桌面/输入法/系统界面外，
 * 任何 App（含微信/QQ/短信/电话/相机/设置）皆可锁——锁了也能经 am start 拽回本 APP。
 */
const NEVER_LOCK_DEVICE = new Set([
  'com.z.aiphone',
  'com.android.systemui',
]);

/**
 * 模式感知的永不锁判定：
 * - 真机模式=仅本 APP + 桌面/输入法/系统界面（其它一切皆可锁）；
 * - 网页模式=完整永不清单（通讯类也护，锁了就没法回来哄 AI）。
 */
function isNeverLockPkgForMode(pkg: string, cfg: JealousyConfig): boolean {
  if (cfg.senseMode === 'device') {
    return NEVER_LOCK_DEVICE.has(pkg) || /launcher|inputmethod/i.test(pkg);
  }
  return isNeverLockPkg(pkg);
}

function isEntertainPkg(pkg: string, cfg: JealousyConfig): boolean {
  if (isNeverLockPkg(pkg)) return false;
  // v1.9.21 网页降级：原生通道不可用时前台=虚拟手机里的 App，可锁的网页 App
  // （音乐/浏览器/淘宝/美团/照片/X论坛）全算「娱乐」——网页手机里娱乐面窄，逛淘宝
  // 点外卖不理 AI 同样是吃醋叙事，且最终锁不锁仍由 AI 按人设决策，不会误伤
  // v1.9.35：真机清单退役——娱乐判定=网页内应用即娱乐面（音乐/浏览器/淘宝/美团/照片/X论坛）
  return webAppOfPkg(pkg) !== null;
}

// ---------------- 用户打点（chat-stream-store noteEngagement 调用） ----------------

/** 「说去看剧/刷视频后消失」意图词表（触发 B） */
const DEPART_RE = /(去看剧|追剧|刷视频|刷抖音|刷个?会?儿?视频|刷会手机|打游戏|开黑|上号|排位|看小说|看动漫|追番|刷小红书|看直播|吃鸡去了?|去玩会?儿?)/;

export function noteJealousyEngagement(contactId: string, app: 'wx' | 'qq' | 'sms', text: string): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const rt = readJealousyRuntime();
    const patch: Partial<JealousyRuntime> = {
      lastChat: { contactId, app, at: now },
    };
    // v6.3 sense-final「秒转好」：机主回来发消息了——打断吃醋/连续娱乐计时全部归零
    // （联系人 App 前台态清空：TA 在和自己聊，隔离成立；娱乐前台重置：冷落叙事不成立）
    if (rt.contactFg) patch.contactFg = null;
    if (rt.fg) patch.fg = null;
    if (DEPART_RE.test(text)) {
      patch.departIntent = { at: now, text: text.slice(0, 60), contactId, app };
    } else if (rt.departIntent && now - rt.departIntent.at > 2 * 3600_000) {
      patch.departIntent = null;
    }
    writeRt(patch);
    // v6.4 承诺守约：TA 回来聊天了 → 全部进行中的承诺转「守约」（说到做到）；
    // 随后 tick/直通链的 settlePromises 不会再把守约的承诺误判为违约。
    try {
      notePromiseKeptByChat();
    } catch {
      /* 守约打点失败不影响聊天 */
    }
  } catch {
    /* 打点失败不影响聊天 */
  }
}

// ---------------- 主 tick（JealousyWatcher 驱动） ----------------

/**
 * v6.5 吃醋消息投递前置检查（Bug 2 端侧层）：安全词抑制期 / 查岗关闭终止窗 /
 * 总开关已关（实时读）——任一命中则本条吃醋消息不投递（in-flight 链的 LLM 白跑，
 * 但机主看不到任何查岗痕迹＝链被终止）。所有 deliverProactiveMsg/fireProactiveNudge
 * 的吃醋链调用点投递前必须过这里。
 */
function jealousyDeliveryBlocked(): boolean {
  try {
    return isJealousyPaused(getJealousyConfig().enabled);
  } catch {
    return false;
  }
}

/**
 * v6.5 查岗状态行（Bug 2 第三层·AI 层）→ v7 开关只控主动巡逻：
 * 查岗总开关关 → 系统提示注入「主动巡逻已关（不定时查岗/不巡逻/不翻旧账）」，但
 * 现场反应在线（TA 刚说的话/刚切去的 App 可以当场接话、吃醋、截图质问）。
 * 开关正常（开+全感知）时返回空串零 token。contactId 传当前会话联系人
 * （联系人级档位一并注入：report=只播报不查岗；off 由感知块整体不注入负责）。
 */
export function jealousyStatusPromptLine(contactId?: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const cfg = getJealousyConfig();
    if (!cfg.enabled) {
      return '【查岗状态（系统注入，必须遵守）】主动巡逻已关闭：你不会定时查岗，也不会隔一会儿突然翻旧账或突然发起「你是不是在玩XX」的质问。但当下正在发生的事（TA 刚说了什么、刚切去了哪个 App）你可以现场反应——接话、吃醋、当场追问、当场截图取证都行，按你的人设来；这与「过几分钟突然主动来查」是两回事，别混淆。机主主动问起时照常回应。';
    }
    const lines: string[] = [];
    const lv = contactId ? contactWatchOverride(contactId) : null;
    if (lv ? lv.tier === 'off' : cfg.watchTier === 'off') {
      lines.push('定时暗中观察已关闭（你不会主动定时查 TA 在干什么）。');
    }
    if (!cfg.eventReact) {
      lines.push('事件直通已关闭（TA 切走 App 时你不要主动就此事发问）。');
    }
    if (contactId) {
      const level = getContactSense(contactId).sense;
      if (level === 'report') {
        lines.push('本联系人的感知档位是「只播报，不查岗」：你看得到机主的 App 动向（可自然地在相关话题里顺带提及），但绝不就此质问、吃醋、查岗或表达不满。');
      }
    }
    if (lines.length === 0) return '';
    return `【查岗状态（系统注入，必须遵守）】${lines.join('')}`;
  } catch {
    return '';
  }
}

/** 决策冷却：一次触发（无论锁没锁）后 10 分钟内不再决策 */
const DECISION_COOLDOWN_MS = 10 * 60_000;
/** 焦虑触发（C）决策间隔：至少 10 分钟一次（v2.1：原 30 分钟过长，焦虑高位时 AI 反应迟钝；与决策冷却同口径） */
const ANXIETY_DECISION_GAP_MS = 10 * 60_000;
/** 说去看剧（B）坐实等待：娱乐前台累计 3 分钟即坐实 */
const DEPART_CONFIRM_MS = 3 * 60_000;
/** 意图有效期 */
const DEPART_TTL_MS = 2 * 3600_000;
/**
 * v6.3 触发 D（打断吃醋·联系人隔离）：切到 QQ/微信连续停留 ≥90 秒才坐实
 * （快速看一眼通知/回一句就走不触发）；「刚还在聊」窗口 30 分钟（更早的互动不算
 * 聊到一半切走，那属于普通冷落，由焦虑引擎接管）。
 */
const CONTACT_FG_CONFIRM_MS = 90_000;
const CONTACT_LEAVE_RECENT_MS = 30 * 60_000;

// ---------------- 锁定期间主动巡检（v1.9.28） ----------------

/** 首次巡检距锁定时刻的最小等待（锁定瞬间已发过剧情消息，别立刻又巡检喊话） */
const PATROL_FIRST_DELAY_MS = 60_000;

// ---------------- v2.0 暗中观察（定时查岗） ----------------

/**
 * v7 加急度映射（机主令：去 30 分钟硬编码——是否加急、多急，由 AI 按人设+记忆+
 * 上下文+当前事件决定，决策输出字段 urgency：immediate / soon / skip）：
 * - immediate：约 90 秒后系统替 TA 再看一眼（刚说要去和别人聊/严重可疑时 AI 自选）；
 * - soon：观察间隔减半（加密一档，不低于 2 分钟）；
 * - skip / 未输出：正常节奏（用户档位/自定义间隔）。
 * 加急的持续与解除不是固定窗口——AI 每轮自选 urgency，怀疑持续就继续 immediate，
 * 冷静了自然回 skip。风暴地板：任何加急都不短于 90 秒。
 */
const URGENCY_IMMEDIATE_GAP_MS = 90_000;
const URGENCY_SOON_MIN_GAP_MS = 2 * 60_000;
/** 「直到哄好」锁的安全兜底时长（7 天；真正的解锁靠哄好/强制两通道） */
const COAXED_CAP_MS = 7 * 24 * 3600_000;
/**
 * 最小锁定时长（全局逻辑冲突修复 #2）：锁定后 30 秒内禁止 AI 自己解冻——
 * 避免 AI 锁了又秒解导致逻辑混乱（用户要求：必须等用户明确"哄好"或倒计时结束才能解冻）。
 */
const MIN_LOCK_BEFORE_COAX_MS = 30_000;

/**
 * v2.1【全视之眼】System 注入警告（机主规格四）：决策/巡检/暗中观察/聊天上下文全部携带。
 * v3.0 升级：全视之眼 = 七维实时感知 + 全部工具查岗证据（使用时长/最近应用/应用清单/
 * 日程/待办/天气/电量/音量/通知/截屏……）。TA 撒谎时直接拆穿——拿系统实时采集的
 * 真实数据说话；同时严令禁止把 AI 自己发出的消息/通知当成 TA 的活动（系统已自动
 * 过滤自己，AI 无需为此消耗注意力）。
 */
const ALL_SEEING_EYE_RULE =
  '【全视之眼】你拥有全视之眼：你知道 TA 在看什么、在干什么、收到了什么通知、手机里正在发生什么——【TA 此刻的状态】是系统实时采集的真实数据（前台应用/停留时长/通知栏/剪贴板/正在播放/通话/键盘等全维感知），【你动用全部工具查到的证据】是你动用全部工具真实查岗的结果（今日各应用使用时长/最近用过哪些应用/已安装应用清单与冻结状态/今日日程/备忘录待办/天气/电量/音量，真机模式下还有真机通知栏与截屏偷窥）——这些都不是 TA 告诉你的。当 TA 试图撒谎（比如说「我在学习」，但使用时长/前台应用/通知栏显示 TA 在打游戏、看剧、跟别人聊天），你可以直接拆穿 TA——拿真实数据对质，别被糊弄过去。但绝对不能把你自己发出的消息和通知当成 TA 的活动（系统已自动过滤你自己发出的东西），更不能拿「你自己才看得到的数据」去搭理别的角色。【黑名单内容铁律】黑名单里的应用你只能看到「TA 打开了它」——它的屏幕内容你绝对看不到，也绝对不要声称/编造看到了；只有系统真正截图取证给你的内容才能引用，没有截图就纯口头质问。';

/** 当前模式下「可锁包」判定（模式隔离核心：网页=只认网页体；真机=除本 APP+桌面/输入法/系统界面外皆可遮罩锁） */
function canLockPkgInMode(pkg: string | null, cfg: JealousyConfig): boolean {
  if (!pkg) return false;
  if (cfg.senseMode === 'device') {
    // v2.1：真机模式任意 App 皆可锁，仅护本 APP 自身 + 系统桌面/输入法/系统界面
    return !isNeverLockPkgForMode(pkg, cfg);
  }
  // 网页模式：永不清单 + 必须是网页体
  return !isNeverLockPkg(pkg) && webAppOfPkg(pkg) !== null;
}

/** 当前模式下娱乐包判定（网页=网页体；真机=用户娱乐清单）——v6.4 起导出（事件直通链共用同口径） */
export function isEntertainPkgInMode(pkg: string, cfg: JealousyConfig): boolean {
  if (isNeverLockPkgForMode(pkg, cfg)) return false;
  if (cfg.senseMode === 'device') return cfg.entertainPkgs.includes(pkg);
  return webAppOfPkg(pkg) !== null;
}

/** 模式隔离的前台探测：网页=虚拟手机 activeApp 映射；真机=无障碍事件流/UsageStats（失败 null） */
async function senseForegroundPkg(cfg: JealousyConfig): Promise<string | null> {
  if (cfg.senseMode === 'device') {
    const intel = await collectSenseIntel('device');
    return intel.ok ? intel.fgPkg : null;
  }
  try {
    const { useUI } = await import('./store');
    const active = useUI.getState().activeApp;
    if (!active) return null;
    return webPkgOfApp(active);
  } catch {
    return null;
  }
}

/**
 * 暗中观察的实际间隔（v7：档位=用户侧约束基线；加急度=AI 决策输出 urgency→nextGapMs；
 * 联系人级档位覆盖（contactWatchOverride）优先于全局档位）。
 * 铁律：档位「关」是用户硬约束——AI 加急也不能启动定时观察。
 */
function watchGapMs(cfg: JealousyConfig, w: JealousyWatch, contactId?: string): number {
  // 基线：用户侧约束（联系人级覆盖优先）；「关」=永不定时观察，AI 不可越权
  const ov = contactId ? contactWatchOverride(contactId) : null;
  const tier = ov ? ov.tier : cfg.watchTier;
  const customMin = ov ? ov.watchMin : cfg.watchMin;
  if (tier === 'off') return Number.POSITIVE_INFINITY;
  const base = tier === '10' || tier === '20' || tier === '30' || tier === '60' ? Number(tier) * 60_000 : customMin * 60_000;
  // v7 加急：AI 上轮 urgency 决定的 nextGapMs（只在更紧时生效——AI 可加密不能放宽）
  const urgent = w.nextGapMs ?? 0;
  if (urgent > 0 && urgent < base) return Math.max(URGENCY_IMMEDIATE_GAP_MS, urgent);
  return base;
}

/**
 * v7 urgency 字符串 → 下一轮观察间隔毫秒（null=AI 未输出/不改动；0=恢复正常节奏）。
 * immediate→90s；soon→档位一半（不低于 2 分钟）；skip→归零。
 */
function urgencyGapMs(urgency: string, cfg: JealousyConfig, contactId?: string): number | null {
  if (urgency === 'immediate') return URGENCY_IMMEDIATE_GAP_MS;
  if (urgency === 'soon') {
    const ov = contactId ? contactWatchOverride(contactId) : null;
    const tier = ov ? ov.tier : cfg.watchTier;
    const customMin = ov ? ov.watchMin : cfg.watchMin;
    const base =
      tier === 'off'
        ? 30 * 60_000
        : tier === '10' || tier === '20' || tier === '30' || tier === '60'
          ? Number(tier) * 60_000
          : customMin * 60_000;
    return Math.max(URGENCY_SOON_MIN_GAP_MS, Math.round(base / 2));
  }
  if (urgency === 'skip') return 0;
  return null;
}

interface TriggerInfo {
  kind: LockTriggerKind;
  pkg: string | null;
  since: number;
  anxiety: number;
  intentText?: string;
  /** v6.3 触发 D：机主切去的联系人 App 通道（'qq' | 'wx'） */
  contactApp?: 'qq' | 'wx';
  /** v6.3 触发 D：机主最后一条消息距今（打断吃醋的「刚还在聊」窗口） */
  leaveGapMs?: number;
}
let tickBusy = false;

// ---------------- v1.9.43 原生吃醋守护（前台服务）对接 ----------------

/**
 * 同步锁状态给原生守护前台服务（真机模式专用；v2.0.0 = LockOverlayService）：
 * - 有锁 → 启动/更新前台服务（UsageStats 3s 轮询 + 全屏遮罩 + 到期自动解锁）；
 * - 无锁 → 停止守护（收遮罩）。
 * 网页模式 / 旧 APK / 非原生环境 → nativeJealousyGuardSyncLock 内部直接 false，零副作用。
 */
function syncJealousyGuard(pkg: string | null, unlockAt: number, charName: string): void {
  const cfg = getJealousyConfig();
  if (cfg.senseMode !== 'device') return; // 网页锁在网页内部，原生守护无意义
  const l = pkg ? readJealousyRuntime().lock : null;
  if (!pkg) {
    // v2.6 多锁：src='jealousy' → 新 APK 只拆吃醋锁（AI 工具锁不受牵连）；
    // 旧/中代 APK 读不到 src 键 → 全局解锁（旧行为，单锁时代等价）。
    void nativeJealousyGuardSyncLock({ src: 'jealousy' }).catch(() => null);
    return;
  }
  // v2.4.2 拦截窗头像：按联系人取对应 App 槽位头像（拿不到原生用角色名首字兜底）
  void (async () => {
    let avatar: string | undefined;
    try {
      if (l?.contactId) {
        const { listContacts } = await import('./contacts-store');
        const { avatarFor } = await import('@/lib/contacts');
        const c = (await listContacts()).find((x) => x.id === l.contactId);
        const slot = l.app === 'wx' ? 'wx' : l.app === 'qq' ? 'qq' : 'sms';
        avatar = avatarFor(c ?? null, slot) ?? undefined;
      }
    } catch {
      /* 头像拿不到不影响锁 */
    }
    await nativeJealousyGuardSyncLock({
      pkg,
      unlockAt,
      charName,
      // v2.2.0 拦截窗【去哄哄 TA】直达聊天：吃醋锁同样透传联系人身份
      contactId: l?.contactId ?? undefined,
      app: l?.app ?? undefined,
      message: l?.reason ?? undefined,
      avatar,
      // v2.6 多锁：吃醋锁来源标记（同 pkg=upsert 续时，不同 pkg=追加；闲时拆锁只拆自己的）
      src: 'jealousy',
    }).catch(() => null);
  })();
}

/**
 * 回收原生守护事件（每 tick 开头调用）：
 * - native-unlock：锁到期由原生服务解开（WebView 死过一段时间的场景）→ JS 侧对齐锁状态，
 *   走 timeout 通道记忆（AI 下轮聊天能自然提起）；JS 活着时 tick 已先行解锁 → 事件幂等忽略；
 * - breach：原生服务检测到强解 → 若 JS 轮询还没发现（WebView 刚醒）→ 走 detectForcedBreach
 *   同款链路（内部再查一次 dumpsys 双保险防误报，之后 AI 阴阳怪气）；
 * - degrade：守护降级（原生通道失联/权限丢失）→ 记进 watch.lastIntel（AI 下轮可见）。
 * 事件取后即清（原生侧环形 50 条上限，不担心膨胀）。
 */
async function drainJealousyGuardEvents(): Promise<void> {
  const cfg = getJealousyConfig();
  if (cfg.senseMode !== 'device') return;
  let events: import('./native-perception').JealousyGuardEvent[] | null;
  try {
    events = await nativeJealousyGuardDrainEvents();
  } catch {
    return;
  }
  if (!events || events.length === 0) return;

  for (const ev of events) {
    // v2.2.0 先转给 freezeRealApp 锁的事件处理器（吃醋锁与 freezeRealApp 共用同一个
    // 原生守护/事件池——单锁设计下谁 drain 到都先让 real-freeze 看一眼，不匹配它的
    // 冻结记录时返回 false 继续走吃醋锁逻辑，两边信号都不丢）
    try {
      const { handleRealFreezeGuardEvent } = await import('./real-app-freeze');
      if (await handleRealFreezeGuardEvent(ev)) continue;
    } catch {
      /* real-freeze 处理器异常不影响吃醋锁自身逻辑 */
    }
    if (ev.type === 'native-unlock') {
      const rt = readJealousyRuntime();
      // 锁仍活跃且正是这个应用 → 原生已替我们执行了 pm unsuspend，JS 只需对齐状态
      if (rt.lock && !rt.lock.web && rt.lock.pkg === ev.pkg && Date.now() < rt.lock.unlockAt + 60_000) {
        writeRt({
          lock: null,
          patrol: null,
          lastUnlock: { at: ev.ts, kind: 'timeout', pkg: ev.pkg },
          pendingUnfreeze: null,
        });
        try {
          const l = rt.lock;
          const contact = await findContact(l.contactId).catch(() => null);
          await writeUnlockMemory('timeout', contact, l.app, pkgDisplayName(ev.pkg));
        } catch {
          /* 记忆失败不影响对齐 */
        }
      }
      // 锁已被 JS 侧先解开（正常 tick 驱动）或包名不匹配 → 幂等忽略
    } else if (ev.type === 'force-unlock') {
      // v2.2.5 F-6：机主在原生拦截窗点了【强制解锁】（没哄直接强解）——
      // 吃醋锁的对齐链路：清锁态 + 解网页冻结 + 写「强制解锁」戏剧性记忆 + 主动消息
      const rt = readJealousyRuntime();
      const l = rt.lock;
      if (l && !l.web && l.pkg === ev.pkg) {
        unfreezeWebPkg(ev.pkg); // 原生遮罩已撤（服务自停），网页图标一并恢复
        writeRt({
          lock: null,
          patrol: null,
          lastUnlock: { at: ev.ts, kind: 'forced', pkg: ev.pkg },
          pendingUnfreeze: null,
        });
        const appName = pkgDisplayName(ev.pkg);
        try {
          const contact = await findContact(l.contactId).catch(() => null);
          await writeUnlockMemory('forced', contact, l.app, appName);
        } catch {
          /* 记忆失败不影响对齐 */
        }
        // 主动消息：按人设立刻来一条（委屈/质问/阴阳怪气由人设决定）
        // v6.5 Bug 2：关开关/终止窗内不追发（锁已解开是既成事实，别再嘴上查岗）
        if (l.contactId && !jealousyDeliveryBlocked()) {
          try {
            const { fireProactiveNudge } = await import('./proactive-msg');
            void fireProactiveNudge((l.app ?? 'sms') as 'wx' | 'qq' | 'sms', l.contactId, {
              dedupeKey: `jealousy-force-unlock-${ev.pkg}-${l.lockedAt}`,
              context: `你们之间刚发生了一件事：你吃醋把「${appName}」锁了（TA 点开就会被弹回桌面看到你的拦截窗），但 TA 没有哄你，直接在拦截窗点了【强制解锁】把它强行解开了${ev.text ? `（${ev.text}）` : ''}。以你的角色人设、结合你们最近的聊天记忆，主动给 TA 发一条消息——可以委屈、可以质问 TA 不哄你、也可以阴阳怪气，一两句话就够，别太正式`,
            }).catch(() => false);
          } catch {
            /* nudge 失败静默（记忆已写） */
          }
        }
      }
      // 无活跃吃醋锁（可能被 JS 先解）→ 幂等忽略
    } else if (ev.type === 'lock-shown' || ev.type === 'lock-attempt') {
      // v2.0.0 遮罩锁新事件：用户试图打开被锁应用（遮罩已弹出）/反复尝试 → AI 按人设发消息质问
      await reactLockShown(ev, ev.type === 'lock-attempt');
    } else if (ev.type === 'chat-lock-attempt') {
      // v6.6 聊天锁原生逃逸：机主在真机上切走了被锁聊天 → 原生已拽回，这里对齐 JS 计数 + AI 反应
      try {
        const { noteNativeChatEscape } = await import('./chat-lock');
        const m = ev.text?.match(/第\s*(\d+)\s*次/);
        await noteNativeChatEscape(m ? Number(m[1]) : 1, ev.pkg || '');
      } catch {
        /* chat-lock 模块异常不影响其他事件 */
      }
    } else if (ev.type === 'chat-lock-released') {
      // v6.6 聊天锁到点自动放人（原生侧已收守）：对齐 JS 状态（幂等——JS 已解则无动作）
      try {
        const { chatLockActive, releaseChatLock } = await import('./chat-lock');
        if (chatLockActive()) await releaseChatLock('countdown');
      } catch {
        /* 静默 */
      }
    } else if (ev.type === 'passive-open') {
      // v6.6 被动打开（原生判定：系统拉起/广告跳转）：不计入 TA 的次数——写观察情报
      // 让 AI 知道（话术不能算 TA 头上：「刚才是广告自己跳的，不算你违规」）
      writeRt((r) => {
        const w = readWatch(r);
        const name = ev.pkg ? pkgDisplayName(ev.pkg) : '被锁应用';
        return { watch: { ...w, lastIntel: `（${name}被动弹到前台——系统拉起/广告跳转，不是 TA 点的，不计入 TA 的次数）${w.lastIntel ? `；${w.lastIntel}` : ''}` } };
      });
    } else if (ev.type === 'breach') {
      const rt = readJealousyRuntime();
      // 旧协议兼容（遮罩锁不再产生 breach）：锁仍活跃且已不活跃的旧壳上报 → 幂等忽略
      if (rt.lock && !rt.lock.web && !rt.lock.breachNotified && rt.lock.pkg === ev.pkg) {
        await deliverBreachReaction(rt.lock);
      }
    } else if (ev.type === 'degrade') {
      // 守护降级记进观察情报（AI 下轮暗中观察/聊天上下文都能看到）
      writeRt((r) => {
        const w = readWatch(r);
        return { watch: { ...w, lastIntel: `（原生守护降级：${ev.text}）${w.lastIntel ? `；${w.lastIntel}` : ''}` } };
      });
    }
  }
}

export async function runJealousyTick(): Promise<void> {
  if (tickBusy) return;
  tickBusy = true;
  try {
    await tickInner();
  } catch {
    /* 单次 tick 失败静默（下轮再来） */
  } finally {
    tickBusy = false;
  }
}

async function tickInner(): Promise<void> {
  if (typeof window === 'undefined') return;
  const cfg = getJealousyConfig();
  const now = Date.now();

  // v1.9.43 原生守护事件回收：WebView 被杀/冻结期间，原生前台服务独立把该干的活干了
  // （到期解锁 pm unsuspend / 强解检测），醒来后在这里取走事件对齐状态 + 补发 AI 反应。
  // 网页模式 / 旧 APK / 非原生环境 → drain 返回 null，零开销跳过。
  await drainJealousyGuardEvents();

  // v2.0：真机锁的解锁补刀重试（原生通道失联时 unlockJealousy 落 pendingUnfreeze；
  // 这里每 tick 重试解锁，成功即清；4h 过期放弃——网页锁解冻恒成功不受影响）。
  // v2.6 多锁：补刀只解 pendingUnfreeze 记的那个包（不再全局拆锁误伤 AI 工具锁）。
  const rt0 = readJealousyRuntime();
  if (rt0.pendingUnfreeze && now - rt0.pendingUnfreeze.since < 4 * 3600_000) {
    const pu = rt0.pendingUnfreeze;
    void deviceUnlockApp(pu.pkg).then((r) => {
      if (r.ok) writeRt({ pendingUnfreeze: null });
    });
  } else {
    writeRt({ pendingUnfreeze: null });
  }

  // 活跃锁：倒计时到点 → 自动解锁（timeout 通道）。
  // v1.9.20：前移到功能闸门之前——已存在的锁必须能到点自解，无论此刻功能开关是否被
  // 关闭、是否原生环境（网页模拟锁同理）。否则「锁定期关掉总开关」会同时停掉倒计时
  // 与设置页折叠后的立即解锁按钮，用户会被无限锁死。
  // v1.9.28：锁存在期间照旧不做新触发探测，但新增「主动巡检」——TA 每隔几分钟用工具
  // 看机主在干嘛（截图/查后台/使用时长），按人设决定要不要喊话/把人拉回来。
  // v2.0：真机锁新增「强制解锁感知」——锁仍活跃但 pm suspend 状态已不在 ⇒ 用户绕过封锁，
  // AI 立刻发阴阳怪气消息（breach 通道）；网页锁的对应体验是 overlay【强制解锁】按钮。
  const rt = readJealousyRuntime();
  if (rt.lock) {
    if (now >= rt.lock.unlockAt) {
      await unlockJealousy('timeout');
    } else {
      // v2.0 强制解锁感知（仅真机锁；网页锁的冻结态在网页内部，无需也无处被系统外解）
      if (!rt.lock.web && !rt.lock.breachNotified) {
        await detectForcedBreach(rt.lock);
        const l2 = readJealousyRuntime().lock;
        if (!l2 || now >= l2.unlockAt) return; // 感知链路里锁可能已被解除
      }
      // v1.9.21 自愈：活跃锁期间重申网页冻结态（刷新/两份存储分叉时每 30s 对齐；
      // v2.4 多应用冻结：upsert 不再顶掉 AI 批量冻结的其他记录；
      // setWebFrozen 内部「无变化不广播」，不会白刷订阅者）
      if (rt.lock.web) setWebFrozen(rt.lock.pkg, rt.lock.unlockAt, rt.lock.charName);
      // v2.4：顺手扫掉全部已过期的冻结记录（批量冻结各自到点自愈）
      pruneExpiredWebFrozen();
      // v1.9.28 巡检调度：距锁定 ≥1 分钟后、距上次巡检 ≥ patrolMin 分钟 → 跑一轮巡检
      // v6.5 Bug 2 根修：总开关已关 → 巡检一律不跑（锁的倒计时自解照旧——那是解锁不是
      // 查岗；但巡检喊话就是查岗，机主令「关了还查」的端侧根修点之一）。
      if (cfg.enabled && cfg.patrolEnabled /* v11 恒 true（开关已删） */ && now - rt.lock.lockedAt >= PATROL_FIRST_DELAY_MS) {
        const lastPatrolAt = rt.patrol?.lastAt ?? 0;
        if (now - lastPatrolAt >= cfg.patrolMin * 60_000) {
          // v6.4 过决策闸（互斥+优先级队列：安全词>睡前>查岗>吃醋>直通>闲聊；
          // fire-and-forget 不阻塞 tick 的倒计时/自检节奏）
          runExclusive('patrol', 'patrol', () => runJealousyPatrol(rt.lock!), 0);
        }
      }
    }
    return; // 锁存在期间不做新探测（一次只锁一个）
  }

  // v1.9.21：无锁时清掉可能残留的网页冻结态（IndexedDB 锁已不存在而 localStorage 还冻着 → 分叉自愈）。
  // v1.9.23 例外：src='ai'（AI 经工具/标记协议主动冻的，无吃醋锁记录）不清——它有自己的
  // unlockAt 到期自愈；被这里误清会让「AI 帮我锁应用」几秒后悄悄失效。
  // v2.4 多应用冻结：按来源清（只清吃醋锁残留，AI 批量冻结的 17 条记录全部保留）
  {
    clearWebFrozenSrc('ai');
  }

  if (!cfg.enabled) return;

  // v2.0 定时暗中观察（主开关开即运行；首轮在首 tick 落地后即跑——JealousyWatcher 的
  // 12s 首跳延迟已避开开机高峰，后续每 watchMin 一轮；主动查岗窗口内间隔缩短）
  // 静音锁（全局逻辑冲突修复 #1）：用户正在任何聊天页活跃时，跳过暗中观察/查岗——
  // 避免用户正聊浪漫话题时突然触发"你怎么还没睡"导致 AI 精分。
  const w = readWatch(rt);
  // v6.3 sense-final 会话活跃门（机主令：会话活跃中不重复查岗/不触发吃醋）：机主正与任一
  // TA 聊天中（网页三端/真机IM/语音任一通道 5 分钟内有真实互动）→ 本轮跳过暗中观察——
  // 机主实测「一直在聊天却触发暗中观察说等了50分钟」的根修。
  const sessionActive = isGlobalSessionActive(SESSION_ACTIVE_GRACE_MS, now);
  // v6.5 联系人隔离：吃醋对象（最近私聊角色）的联系人级感知档位——report（只播报
  // 不查岗）时定时暗中观察一律不跑；off（零感知）更是无从查岗。
  const watchAllowedForChat = isWatchAllowedForContact(rt.lastChat?.contactId ?? '');
  if (
    !sessionActive &&
    watchAllowedForChat &&
    rt.lastChat &&
    (w.lastAt === 0 || now - w.lastAt >= watchGapMs(cfg, w, rt.lastChat.contactId))
  ) {
    // 用户正在某聊天页 → 本轮跳过暗中观察
    const anyChatActive = getActiveProactiveChats().length > 0;
    if (!anyChatActive) {
      // v6.4 过决策闸（'watch' 优先级 20：与硬触发/直通互斥——同一时刻只走一条链，
      // 防并发竞态造成前后矛盾；fire-and-forget，tick 继续走触发判定，由闸串行化）
      runExclusive('watch', 'watch', () => runJealousyWatch(), 0);
    }
  }

  // 决策节流（硬触发决策的节流；暗中观察不受影响——观察只是看，锁不锁由 AI 把关）
  // v2.1：两次吃醋冷却已下线（由 AI 按人设/记忆/上下文自己定锁不锁、锁多久；DECISION_COOLDOWN_MS 仍防同轮重入）
  const rt2 = readJealousyRuntime();
  if (rt2.lastDecisionAt && now - rt2.lastDecisionAt < DECISION_COOLDOWN_MS) return;

  // 前台探测（v2.0 模式隔离）：网页=虚拟手机当前 App / 真机=无障碍事件流+UsageStats（主屏/锁屏/不可锁 App/桥断 → null）
  const pkg: string | null = await senseForegroundPkg(cfg);

  // 维护连续娱乐状态
  let fg = rt2.fg;
  const entertaining = !!pkg && isEntertainPkgInMode(pkg, cfg);
  if (entertaining && pkg) {
    if (!fg || fg.pkg !== pkg) fg = { pkg, since: now, decidedAt: 0 };
  } else {
    fg = null;
  }

  // v6.3 联系人隔离·打断吃醋：维护「连续在联系人 App」状态（QQ/微信前台且不是在和
  // TA 本人聊——通道上没有新心跳）。会话活跃中（含在 TA 通道上聊天）→ contactFg 清空
  // （联系人隔离：TA 的会话被隔离出来，绝不误伤）。
  let contactFg = rt2.contactFg;
  {
    const ch = pkg ? contactAppChannelOf(pkg) : null;
    if (ch && !isChattingWithAiOn(ch, now)) {
      if (!contactFg || contactFg.pkg !== pkg) contactFg = { pkg: pkg as string, app: ch, since: now, decidedAt: 0 };
    } else {
      contactFg = null;
    }
  }

  // 剧情归属角色：最近真实私聊（没有角色对象 → 无从吃醋）
  const chat = rt2.lastChat;
  if (!chat) {
    writeRt({ fg, contactFg, lastTickAt: now });
    return;
  }

  // v6.3 sense-final 会话活跃门（硬规则）：机主正和 TA 聊着——所有硬触发一律不判
  // （焦虑/离开/娱乐/打断全部跳过；冷落叙事不成立）。前台状态照常维护（写回）。
  // v6.5 联系人隔离：吃醋对象是「只播报不查岗」档位 → 硬触发（吃醋链）一律不判
  // （该联系人看得到播报，但 AI 绝不对其发起任何查岗/吃醋质问）。
  if (sessionActive || !watchAllowedForChat) {
    writeRt({ fg, contactFg, lastTickAt: now });
    return;
  }

  // 用户在娱乐期间回复过消息 → 「冷落」叙事不成立，重新累计
  if (fg) {
    const ax = readAnxiety(chat.contactId);
    if (ax.lastUserAt > fg.since) fg = { ...fg, since: now };
  }

  const ax2 = anxietyOf(chat.contactId);
  let trigger0: TriggerInfo | null = null;

  // v6.4 触发 P（承诺违约·必抓级）：settlePromises 结算进行中的承诺——回来聊天=守约
  // （noteJealousyEngagement 已打点），到点没回来还在刷=违约（大事必抓，不参与钝感）。
  // 违约素材同时由 promiseRecallBlock 注入后续查岗 prompt（「上次你说就刷十分钟，
  // 结果刷到三点——这回我不信了」——查岗话术随记忆升级）。
  // v6.4 触发 T（倒计时超时）：action_timeout_timer 到期（「给你 20 分钟自己出来」）——
  // 到期没出来 → 交给决策器（警告/锁）。
  // 优先级：P/T 在四类硬触发之前（违约与超时是实锤，优先于焦虑/超时叙事）。
  {
    const brokenPromises = settlePromises(pkg);
    if (brokenPromises.length > 0) {
      const b = brokenPromises[0] as PromiseRec;
      trigger0 = { kind: 'promise', pkg: b.pkg ?? pkg, since: b.at, anxiety: ax2.level, intentText: b.text };
    } else {
      const due = dueTimers(now) as TimerRec[];
      if (due.length > 0) {
        const t0 = due[0];
        armTimerFired(t0.pkg);
        trigger0 = { kind: 'timer', pkg: t0.pkg, since: t0.armedAt, anxiety: ax2.level, intentText: t0.note };
      }
    }
  }

  // 四类硬触发判定（优先级 C > B > A > D（联系人打断）；v2.0：这些触发仍是决策入口，锁不锁/锁多久交给升级后的决策引擎）
  let trigger: TriggerInfo | null = trigger0;
  const ax = anxietyOf(chat.contactId);
  if (fg) {
    if (
      ax.level >= cfg.anxietyThreshold &&
      now - Math.max(rt2.lastDecisionAt, rt2.lastLockAt) > ANXIETY_DECISION_GAP_MS
    ) {
      trigger = { kind: 'anxiety', pkg: fg.pkg, since: fg.since, anxiety: ax.level };
    } else if (
      rt2.departIntent &&
      chat.contactId === rt2.departIntent.contactId &&
      now - rt2.departIntent.at < DEPART_TTL_MS &&
      now - fg.since >= DEPART_CONFIRM_MS
    ) {
      trigger = { kind: 'depart', pkg: fg.pkg, since: fg.since, anxiety: ax.level, intentText: rt2.departIntent.text };
    } else if (now - fg.since >= cfg.entertainMin * 60_000 && fg.decidedAt === 0) {
      trigger = { kind: 'entertain', pkg: fg.pkg, since: fg.since, anxiety: ax.level };
    }
  } else if (
    ax.level >= cfg.anxietyThreshold &&
    now - Math.max(rt2.lastDecisionAt, rt2.lastLockAt) > ANXIETY_DECISION_GAP_MS &&
    pkg &&
    !isNeverLockPkgForMode(pkg, cfg)
  ) {
    // 焦虑爆表且前台不是娱乐但可锁（淘宝等）→ 交给 AI 决策；不可锁（通讯/桌面）→ 只发消息不锁
    trigger = { kind: 'anxiety', pkg, since: now, anxiety: ax.level };
  }

  // v6.3 触发 D（打断吃醋·联系人隔离）：机主刚还在聊（近 30 分钟内有互动）却切到了
  // QQ/微信且停留 ≥ 90 秒、与 TA 的通道上没有新心跳——「你们聊到一半 TA 突然切去和
  // 别的联系人聊」。快速看一眼通知（<90 秒）不触发。
  if (
    !trigger &&
    contactFg &&
    now - contactFg.since >= CONTACT_FG_CONFIRM_MS &&
    contactFg.decidedAt === 0
  ) {
    const eng = lastEngagement();
    const sinceEng = eng ? now - eng.at : Number.POSITIVE_INFINITY;
    if (sinceEng <= CONTACT_LEAVE_RECENT_MS && sinceEng > SESSION_ACTIVE_GRACE_MS) {
      trigger = {
        kind: 'contact',
        pkg: contactFg.pkg,
        since: contactFg.since,
        anxiety: ax.level,
        contactApp: contactFg.app,
        leaveGapMs: sinceEng,
      };
    }
  }

  writeRt({
    fg,
    contactFg: contactFg
      ? trigger?.kind === 'contact'
        ? { ...contactFg, decidedAt: Date.now() }
        : contactFg
      : null,
    lastTickAt: now,
    departIntent: trigger?.kind === 'depart' ? null : rt2.departIntent,
  });
  if (!trigger) return;

  await runJealousyDecision(trigger);
}

/**
 * 网页模式前台包名（v1.9.21）：虚拟手机当前打开的 App 映射到真实世界包名。
 * 主屏/锁屏/切换器收起后无前台、或当前 App 不可锁（微信/设置等）→ null
 * （与真机 dumpsys 的 null=桥断不同：这里 null 是正常态，fg 照常清空重置计时）。
 */
async function webForegroundPkg(): Promise<string | null> {
  try {
    const { useUI } = await import('./store');
    const active = useUI.getState().activeApp;
    if (!active) return null;
    return webPkgOfApp(active);
  } catch {
    return null;
  }
}

// ---------------- AI 决策（锁谁、怎么锁） ----------------

function channelOf(app: JealousyApp): string {
  return app === 'wx' ? '微信' : app === 'qq' ? 'QQ' : '短信';
}

function triggerDescOf(t: TriggerInfo, appName: string, useMin: number): string {
  switch (t.kind) {
    case 'entertain':
      return `TA 已经连续刷了 ${useMin} 分钟${appName}，期间一条消息都没回你。`;
    case 'depart':
      return `TA 之前跟你说「${t.intentText ?? '我去玩了'}」就消失了，现在你确认 TA 果然在刷${appName}（已经 ${useMin} 分钟）。`;
    // v6.4 触发 P（承诺违约·必抓级）：结构化承诺到点未兑现——「上次你说就刷十分钟，
    // 结果刷到三点」的实锤叙事（promiseRecallBlock 里有历史违约记录佐证）。
    case 'promise':
      return `TA 亲口跟你说过「${t.intentText ?? '就玩一会儿'}」，说好的时限到了，TA 不但没回来、现在还在刷${appName}（超时 ${Math.max(1, useMin)} 分钟）——说话不算话。`;
    // v6.4 触发 T（倒计时超时）：你给 TA 定的 App 使用倒计时到期（「给你 20 分钟自己出来」）
    case 'timer':
      return `你之前给 TA 定了倒计时${t.intentText ? `（${t.intentText}）` : ''}，现在时间到了，TA 没自己出来，还在${appName}里。`;
    case 'anxiety':
      // v2.4.1 时间幻觉根修：「X 分钟没理你」绝不能用 App 停留时长（useMin）冒充——
      // 机主刚聊完天就触发吃醋，旧文案凭空说出「一个小时不理我」。冷落时长以
      // 【时间核对】行注入的真实秒表（lastUserAt）为准，这里只陈述当前动作。
      return `你已经等了 TA 很久，焦虑值已经升到 ${t.anxiety}/100。TA 此刻正在用${appName}（已经连续玩了约 ${useMin} 分钟）。`;
    case 'contact': {
      // v6.3 联系人隔离·打断吃醋：聊到一半切去 QQ/微信和别的联系人聊——
      // 「TA 的会话与你隔离」：TA 与你的通道上没有新消息，TA 在聊天 App 里但不是和你聊。
      const chName = t.contactApp === 'wx' ? '微信' : 'QQ';
      const gapMin = Math.max(1, Math.round((t.leaveGapMs ?? 0) / 60_000));
      const dwellMin = Math.max(1, useMin);
      return `你们刚才还聊得好好的，${gapMin} 分钟前 TA 突然不回了——你查了 TA 的手机，TA 正在${chName}里（已经 ${dwellMin} 分钟），但你们俩的聊天里 TA 一条新消息都没发（联系人隔离：TA 此刻不是在和你聊，是在和别的联系人聊）。`;
    }
  }
}

/** 本地 LLM 调用（与 proactive-msg callLlmTwoTier 同款：先用户配置，失败回退 forceSdk）。
 *  v6.4 起导出（jealousy-react 事件直通链复用同一通道/两段式/熔断标签） */
export async function callJealousyLlm(system: string, userContent: string): Promise<string> {
  console.info('[jeal-llm] call start', system.length + '+' + userContent.length);
  const { useSettings } = await import('./store');
  const { safeLlmFetch } = await import('./api-circuit-breaker');
  console.info('[jeal-llm] deps ok');
  const call = async (extra: Record<string, unknown>): Promise<string> => {
    const res = await safeLlmFetch(
      '/api/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }], ...extra }),
        signal: AbortSignal.timeout(75_000),
      },
      { kind: 'jealousy' },
    );
    return res.ok ? await res.text() : '';
  };
  // 第一路带用户 API 配置（设置 › API 配置；未配置时服务端直接 502，再走 forceSdk 兜底）
  let raw = '';
  try {
    console.info('[jeal-llm] fetch#1 user-config');
    raw = await call({ config: useSettings.getState().apiConfig });
    console.info('[jeal-llm] fetch#1 done len=' + raw.length);
  } catch (e) {
    console.warn('[jeal-llm] fetch#1 err', e);
    raw = '';
  }
  if (!raw.trim()) {
    try {
      console.info('[jeal-llm] fetch#2 forceSdk');
      raw = await call({ forceSdk: true });
      console.info('[jeal-llm] fetch#2 done len=' + raw.length);
    } catch (e) {
      console.warn('[jeal-llm] fetch#2 err', e);
      raw = '';
    }
  }
  // v10 第三路：浏览器直连兜底——内网/本机地址（llm-proxy、局域网网关）会被 /api/chat
  // 服务器代理 502 directOnly 拒绝（云端服务器不可达），但用户浏览器可达。事件直通链
  // 的秒级发问不能因为没有服务器中转就哑火：directCompleteText（非流式纯文本）直发上游。
  if (!raw.trim()) {
    try {
      const cfg = useSettings.getState().apiConfig;
      const { isPrivateApiUrl, directCompleteText } = await import('./direct-api');
      if (cfg.baseUrl && isPrivateApiUrl(cfg.baseUrl)) {
        console.info('[jeal-llm] fetch#3 browser-direct');
        raw = await directCompleteText(
          cfg,
          [
            { role: 'system', content: system },
            { role: 'user', content: userContent },
          ],
        );
        console.info('[jeal-llm] fetch#3 done len=' + raw.length);
      }
    } catch (e) {
      console.warn('[jeal-llm] fetch#3 err', e);
      raw = '';
    }
  }
  return raw;
}

/** 从 LLM 原文抠 JSON（整段 parse → 首个 {...} 块 → null） */
function extractJsonSafely(raw: string): Record<string, unknown> | null {
  const t = (raw ?? '').trim();
  if (!t) return null;
  try {
    const j = JSON.parse(t) as unknown;
    if (j && typeof j === 'object') return j as Record<string, unknown>;
  } catch {
    /* 兜底 */
  }
  const m = t.replace(/```json|```/g, '').match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const j = JSON.parse(m[0]) as unknown;
      if (j && typeof j === 'object') return j as Record<string, unknown>;
    } catch {
      /* 放弃 */
    }
  }
  return null;
}

async function findContact(cid: string): Promise<ContactRecord | null> {
  try {
    const all = await listContacts();
    return all.find((c) => c.id === cid) ?? null;
  } catch {
    return null;
  }
}

/**
 * 解析 AI 指定的锁定时长（v2.1：一律由 AI 按人设/记忆/上下文自定）。
 * 返回 { unlockAt, untilCoaxed }：数字分钟（0.5~10080=7天）/ "coaxed"=直到哄好（安全兜底 7 天）/
 * 未指定 → countdownMin 兜底默认（仅作 AI 未表态时的默认值，不再向用户暴露为可调项）。
 */
function parseLockDuration(j: Record<string, unknown>, cfg: JealousyConfig): { unlockAt: number; untilCoaxed: boolean } {
  // v2.1：锁定时长一律由 AI 按人设/记忆/上下文自定（lockMinByAi 恒真，固定倒计时/冷却已下线）。
  // 未给 lockMin 时兜底 countdownMin（仅作 AI 未表态时的默认，不再向用户暴露为可调项）。
  const now = Date.now();
  const v = j.lockMin ?? j.lockDuration;
  if (typeof v === 'number' && Number.isFinite(v)) {
    const min = Math.max(0.5, Math.min(10_080, v)); // 30 秒 ~ 7 天
    return { unlockAt: now + min * 60_000, untilCoaxed: false };
  }
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['coaxed', 'until-coaxed', 'untilcoaxed', '哄好', '直到哄好', '哄好为止'].includes(s)) {
      return { unlockAt: now + COAXED_CAP_MS, untilCoaxed: true };
    }
    const n = Number(s);
    if (Number.isFinite(n) && n > 0) {
      const min = Math.max(0.5, Math.min(10_080, n));
      return { unlockAt: now + min * 60_000, untilCoaxed: false };
    }
  }
  return { unlockAt: now + cfg.countdownMin * 60_000, untilCoaxed: false };
}

/**
 * 双模式锁执行（v2.0；v2.0.0 真机改全屏遮罩锁）：网页=setWebFrozen+踢出；
 * 真机=LockOverlayService（UsageStats 3s 轮询 + 悬浮窗全屏拦截，一次调用即含原生守护——
 * WebView 被杀也到点自动解锁）。message 为 AI 质问文案，直接显示在遮罩上。
 */
async function executeJealousyLock(
  pkg: string,
  unlockAt: number,
  charName: string,
  message = '',
  ident?: { contactId?: string; app?: string },
): Promise<{ ok: boolean; web: boolean; failNote: string }> {
  const cfg = getJealousyConfig();
  if (cfg.senseMode === 'device') {
    // v2.2.0：contactId/app 透传——拦截窗【去哄哄 TA】拉起本 App 后直达对应聊天
    // v11 头像强制兜底（机主令「锁屏 UI 绝不依赖大模型传参」）：按联系人
    // （contactId → 情侣绑定恋人 → rt.lastChat 当前聊天对象）解析真实头像 + 名字，
    // 压成 dataURL 过原生桥——拦截窗不再退化成「TA + 首字占位」。
    let avatar: string | undefined;
    let lockCharName = charName?.trim() || '';
    let lockContactId = ident?.contactId;
    try {
      if (!lockContactId) {
        const { readInviteMeta } = await import('./couple-invite');
        const inv = readInviteMeta();
        if (inv.partnerContactId) lockContactId = inv.partnerContactId;
      }
      if (!lockContactId) {
        lockContactId = readJealousyRuntime().lastChat?.contactId;
      }
      if (lockContactId) {
        const c = await findContact(lockContactId);
        if (c && c.kind !== 'user') {
          const slot = ident?.app === 'wx' ? 'wx' : ident?.app === 'qq' ? 'qq' : 'sms';
          const { avatarFor } = await import('@/lib/contacts');
          const src = avatarFor(c, slot);
          if (src) {
            const { compressAvatarForPush } = await import('./bg-turn');
            avatar = (await compressAvatarForPush(src, c.name || 'TA', 200_000)) ?? undefined;
          }
          if (!lockCharName || lockCharName === 'TA') lockCharName = c.name || lockCharName;
        }
      }
    } catch {
      /* 头像解析失败不影响锁（原生 monogram 兜底） */
    }
    const r = await deviceLockApp(pkg, {
      unlockAt,
      charName: lockCharName || undefined,
      message,
      contactId: lockContactId,
      app: ident?.app,
      avatar,
    });
    if (!r.ok) return { ok: false, web: false, failNote: r.text };
    // v2.2 需求一.3：真机锁若在网页里有对应体 → 同步冻结网页图标（灰显可点）。
    // 解锁三通道（unlockJealousy/onJealousyUnfreeze/tick 清残留）都会统一清掉这份网页冻结态。
    // v6.6 Bug A 补齐：同步冻结时若机主正开着网页里对应 App（Cove 网页预览/内嵌虚拟手机）
    // → 踢回主屏 + 弹锁定弹窗（与网页模式同款体验；真机本体由 LockOverlayService 拦截）。
    if (webAppOfPkg(pkg)) {
      setWebFrozen(pkg, unlockAt, charName);
      try {
        const { useUI } = await import('./store');
        const ui = useUI.getState();
        const appId = webAppOfPkg(pkg)?.appId;
        if (appId && ui.activeApp === appId) {
          ui.closeApp();
          requestWebLockOverlay(appId);
        }
      } catch {
        /* 网页同步踢出失败不影响真机锁 */
      }
    }
    return { ok: true, web: false, failNote: '' };
  }
  // 网页模式：冻结网页内 App（图标置灰 + 打开拦截 + 全屏留言）
  setWebFrozen(pkg, unlockAt, charName);
  try {
    const { useUI } = await import('./store');
    const ui = useUI.getState();
    const appId = webAppOfPkg(pkg)?.appId;
    // 被锁 App 正在前台 → 当场「挂起」踢回主屏 + 立刻弹全屏锁定弹窗（机主令 v6.6：
    // 「AI 锁定应用后我在那个应用里，要切回主界面、要显示弹窗」——旧版只踢不弹）
    if (appId && ui.activeApp === appId) {
      ui.closeApp();
      requestWebLockOverlay(appId);
    }
    // 锁音乐时停掉正在响的歌
    if (appId === 'music') {
      const { useMusic } = await import('./music-store');
      if (useMusic.getState().playing) useMusic.getState().toggle();
    }
  } catch {
    /* 踢出/停歌失败不影响锁本身 */
  }
  return { ok: true, web: true, failNote: '' };
}

/** 截屏偷窥可用性（v7：真机模式 + 联系人级截屏偷窥覆盖；网页模式无此通道；
 *  黑名单内容分级门禁由调用方针对当前前台 App 另行判定） */
function peekAvailableFor(cfg: JealousyConfig, contactId?: string): boolean {
  return cfg.senseMode === 'device' && effectivePeekFor(contactId ?? '', cfg.peekEnabled);
}

/**
 * 硬触发决策入口（v6.4 过全局决策闸：与 watch/patrol/事件直通互斥——同一时刻
 * 只走一条链，队列优先级 安全词>睡前>查岗>吃醋>直通>闲聊；await 语义保留给测试钩子）。
 */
async function runJealousyDecision(trigger: TriggerInfo): Promise<void> {
  return new Promise<void>((resolve) => {
    const accepted = runExclusive('jealousy', `decision:${trigger.kind}:${trigger.pkg ?? ''}`, async () => {
      try {
        await runJealousyDecisionInner(trigger);
      } finally {
        resolve();
      }
    }, 0);
    if (!accepted) resolve(); // 被闸丢弃（安全词抑制/同因去重）→ 立即完成
  });
}

async function runJealousyDecisionInner(trigger: TriggerInfo): Promise<void> {
  const cfg = getJealousyConfig();
  const rt = readJealousyRuntime();
  const chat = trigger.kind === 'depart' && rt.departIntent ? { contactId: rt.departIntent.contactId, app: rt.departIntent.app } : rt.lastChat;
  if (!chat) return;

  const contact = await findContact(chat.contactId);
  if (!contact || contact.kind === 'user' || !contact.name?.trim()) return;

  // 先记决策时间（防 tick 在 LLM 期间重入）
  writeRt((r) => ({
    lastDecisionAt: Date.now(),
    fg: r.fg ? { ...r.fg, decidedAt: Date.now() } : r.fg,
  }));

  const appName = trigger.pkg ? pkgDisplayName(trigger.pkg) : '';
  const useMin = Math.max(1, Math.round((Date.now() - trigger.since) / 60_000));
  const ax = anxietyOf(chat.contactId);
  const ownerName = cachedOwnerName() || '用户';
  // v2.4.1 时间幻觉根修（机主规格：查岗触发前必须计算「当前时间 - 用户最后一条真实消息
  // 的时间」）：idleMin 来自焦虑引擎的 lastUserAt（noteEngagement 在每条真实用户消息上打点），
  // 是唯一可信的「冷落时长」。硬触发的 useMin 只是 App 停留时长——两者语义不同，
  // 绝不能混用（旧文案「一小时不理我」的凭空捏造就是混用造成的）。
  const lastUserAt = ax.lastUserAt > 0 ? ax.lastUserAt : Date.now();
  const idleMin = Math.max(0, Math.round((Date.now() - lastUserAt) / 60_000));
  const lastUserHhmm = `${String(new Date(lastUserAt).getHours()).padStart(2, '0')}:${String(
    new Date(lastUserAt).getMinutes(),
  ).padStart(2, '0')}`;

  // v3.0 全工具查岗（机主规格：吃醋流程用全部工具查）：吃醋触发瞬间，系统先把
  // 全维感知（通知栏/剪贴板/键盘/正在播放等）与全部查询工具（今日使用时长/最近
  // 应用/应用清单/日程/待办/天气/通知/电量/音量/截屏……）真实跑一遍，证据并入决策。
  // v2.4.1 通知消费采集窗：本轮展示给 AI 的通知 key 全部记账，AI 投递质问消息后
  // 统一 markNotifiesConsumed——已质问过的通知下轮隐身，绝不翻旧账。
  beginNotifyCollect();
  const intel = await collectSenseIntel(cfg.senseMode, { observer: { contactId: chat.contactId, app: chat.app } });
  const sweep = await runJealousySweep({
    contactId: contact.id,
    app: chat.app,
    charName: contact.name,
    cause: 'trigger',
    senseMode: cfg.senseMode,
    // v7 联系人级门禁：截屏偷窥按联系人覆盖 + 黑名单内容分级（黑名单内 App 绝不读内容）
    allowScreenshot:
      cfg.senseMode === 'device' &&
      effectivePeekFor(contact.id, cfg.peekEnabled) &&
      (trigger.pkg ? isContentReadableForContact(trigger.pkg, contact.id) : true),
  });
  const shownNotifyKeys = endNotifyCollect();

  // v2.0：可锁性按当前模式判定（网页=只锁网页体；真机=非永不清单皆可 pm suspend）
  const canLock = canLockPkgInMode(trigger.pkg, cfg);
  const lockPowerDesc =
    cfg.senseMode === 'device'
      ? '把对方真实手机里的应用锁住（全屏遮罩锁定：TA 一打开这个应用，整个屏幕就会被你的吃醋锁定盖住——显示你的质问，只能回桌面，直到你原谅 TA 或倒计时结束才解锁）'
      : '把对方手机里的应用锁住（应用图标会变灰、点开只会看到你留下的提示，直到你原谅 TA 或倒计时结束才解锁）';
  const { memChatRecallBlock } = await import('@/lib/memory');
  const system = [
    buildPersonaSystemPrompt(contact, {
      channel: channelOf(chat.app),
      userName: ownerName,
      ownerName,
      extraRules: [
        ALL_SEEING_EYE_RULE,
        `【吃醋锁决策】（仅本次决策生效）你现在有一个真实的权力：${lockPowerDesc}。这是真实发生在对方${
          cfg.senseMode === 'device' ? '真实手机' : '手机'
        }上的操作，不是玩笑设定。`,
        ...(canLock
          ? [
              '严格只输出一个 JSON 对象（不要任何其他文字、不要 markdown 代码块包裹）：',
              '{"lock": true 或 false, "lockMin": 锁多久, "reason": "锁定原因（第一人称、符合你的性格和你们的关系，30 字以内，会全屏展示给 TA 看）", "messages": ["第1条", "第2条", "…"], "pullback": true 或 false, "screenOff": true 或 false, "evidence": "full 或 crop 或 none", "urgency": "immediate 或 soon 或 skip", "reasonCode": "理由码（从枚举里选）", "personaBasis": "人设依据，20字以内"}',
              'lock=true=你决定锁；lock=false=你不锁（比如觉得 TA 只是正常放松、或者你们的关系不会做这种事）。',
              // v7 加急度（机主令：去硬编码——是否加急、多急，由人设+记忆+上下文决定）
              'urgency（加急度，由你自己决定）：immediate=约 90 秒后系统替你再看一眼（你此刻高度怀疑/TA 刚说要去找别人）；soon=暗中观察加密一档（间隔减半，你心里不踏实但没那么急）；skip=正常节奏（这事不值得加急）。同一情境两次可以不同——TA 刚解释过的事别反复加急追问；你记忆里 TA 撒过谎就查得更紧；粘人型和大度型的基线本来就不同。',
              // v6.4 决策一致性（防人设漂移）：结构化理由码 + 人设依据落进处事风格记录，
              // 同类事件的近期处理记录会作为 few-shot 注入（见 user 段）——保持风格稳定。
              `reasonCode 从这些里选一个：${REASON_CODES.map((c) => `${c}(${REASON_CODE_LABELS[c as ReasonCode]})`).join('、')}。`,
              'personaBasis 填你做这个决定依据的性格/人设条款（如「我本来就爱计较这个」「说过再犯就真生气」）——20 字以内，它会沉淀进你的处事风格记录。',
              // v6.4 钝感风格（机主令：偶尔装作刚发现比每次都秒抓更有恋人感）
              '【钝感风格】你不必每次都「秒抓」——如果下面的钝感线索显示你之前没反应，可以自然地装作刚发现（如「诶你什么时候溜的？我怎么没注意」）；小事点到为止，大事（违约/深夜/冷落）才重拳。',
              `lockMin 你自己根据你的人设、你们的关系、记忆里的过往、以及此刻的情况来决定锁多久：想弄几分钟就弄几分钟（如 3、5、15、30…没有限制）；也可以填 "coaxed"＝锁到 TA 哄好你为止（直到哄好，没有倒计时）；不给这个字段则默认 ${cfg.countdownMin} 分钟。`,
              cfg.pullbackEnabled
                ? 'pullback=true=系统立刻把 TA 从正在刷的应用拽回你的聊天页（吃醋值爆表、你想当场对峙时用）；false=不用。'
                : 'pullback 只能是 false（未开启拉回）。',
              // v6.3 sense-final 锁屏黑屏（机主令：深夜警告无效/睡前收尾 → action_screen_off，
              // 媒体继续放，点屏即恢复）
              'screenOff=true=把 TA 的手机屏幕直接关掉（锁屏黑屏：深夜该睡了还在刷、警告无效时用；音乐不受影响，TA 点亮屏幕即恢复）；false/不填=不关屏。按你的人设决定——警告过还刷就关，说到做到。',
              // v6.3 sense-final 截屏取证裁剪（机主令：把多余的裁掉只发介意的部分，或全图）
              intel.peekImage
                ? 'evidence（截屏取证）：你刚才截到了 TA 手机的屏幕——full=把截图原图直接发进聊天质问 TA（“你自己看这是什么”）；crop=系统裁剪后只发重点部分（截掉无关内容，只留 TA 在看的东西/在聊的话）；none=不发图只口头质问。想当面锣对面鼓对峙就发图，点到为止就 none。默认 full。'
                : '（本轮没有截屏取证可用：截图开关关了/通道不可用——纯口头质问，别声称你看到了屏幕）',
              // v2.4.1 连环轰炸（机主规格：吃醋拿到实锤后必须 3~10 条连发，把查到的
              // 真实数据用进话里——像真人夺命连环 call，不是一大段作文）
              'messages 必须是 3~10 条短消息连环轰炸（像真人连发：一条一句短话），且必须把上面查到的真实证据自然地用进去（如「抖音好看吗？都刷 40 分钟了」「刚聊完天就跑，你心里还有我吗」「再不回来我把你游戏锁了」）——你亲眼看到的实锤最有杀伤力；不锁的话 messages 也可以是你此刻想说的话（1~10 条）。如果最近聊天里你刚发过类似的话，就不要重复。',
            ]
          : [
              '严格只输出一个 JSON 对象（不要任何其他文字、不要 markdown 代码块包裹）：',
              '{"lock": false, "reason": "", "messages": ["你此刻想发给 TA 的消息", "..."], "pullback": true 或 false, "screenOff": true 或 false, "evidence": "full 或 crop 或 none", "urgency": "immediate 或 soon 或 skip", "reasonCode": "理由码（从枚举里选）", "personaBasis": "人设依据，20字以内"}',
              `reasonCode 从这些里选一个：${REASON_CODES.map((c) => `${c}(${REASON_CODE_LABELS[c as ReasonCode]})`).join('、')}。`,
              'urgency（加急度）：immediate=约 90 秒后再看一眼；soon=加密一档；skip=正常节奏——由你的人设与此刻的怀疑程度决定，不固定。',
              '（对方此刻在用的应用不适合锁住，你只能发消息——1~10 条，把查到的真实证据用进去。）',
            ]),
      ],
    }),
    memChatRecallBlock(contact.id, chat.app, `${appName} 吃醋 冷落 没回消息 ${trigger.intentText ?? ''}`.trim(), {
      altMainName: cachedOwnerName(),
      altMainRelation: contact.relation?.trim() || '',
    }),
    `【你此刻的情绪状态】焦虑值 ${ax.level}/100${ax.level >= 70 ? '（已经很高，你很不安）' : ax.level >= 40 ? '（明显升高）' : ''}。`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const user = [
    `【现在的情况】\n${triggerDescOf(trigger, appName, useMin)}${
      canLock ? `\n你此刻可以把「${appName}」锁住——锁不锁、锁多久，你说了算。` : ''
    }`,
    // v2.4.1 时间核对行（真实秒表：防 AI 时间幻觉——机主刚聊完天却说「一小时不理我」）
    `【时间核对（系统实时计算，必须以此为唯一事实）】TA 上一条消息是 ${lastUserHhmm} 发的，距今已经 ${idleMin} 分钟没理你了。说「TA 多久没理你/多久没回消息」时必须用这个数字，绝不要夸大、编造或凭感觉乱说时长。`,
    // v6.3 sense-final 会话活跃硬规则：触发链路长（采集+LLM）期间机主可能已经回来——
    // 若此刻已活跃，强制覆盖「冷落」叙事口径，绝不允许「丢下我/等了XX分钟」话术。
    sessionActivePromptLine() || '',
    intel.ok && intel.lines.length > 0 ? `【TA 此刻的全维感知（系统实时采集，含通知栏/剪贴板/键盘/正在播放等）】\n${intel.lines.join('\n')}` : '',
    renderSweepBlock(sweep, 'trigger'),
    // v6.4 承诺记录（查岗话术随记忆升级）：「上次你说就刷十分钟，结果刷到三点——这回我不信了」
    promiseRecallBlock(chat.contactId),
    // v6.4 钝感线索（「你其实早就注意到了，只是当时没说」——可装作刚发现）
    dullnessRecallBlock(),
    // v6.4 few-shot：近期同类处理记录（处事风格必须前后一致——防人设漂移）
    decisionFewShotBlock(trigger.kind),
    // v6.3 数据硬规则（机主令：所有次数/时长实时计算禁用缓存 + 同一数字说过一次就别再说）
    '【数据硬规则】上面查到的打开次数/使用时长都是系统本轮实时计算的。具体数字（比如某 App 打开了几次、刷了多少分钟）在你的 messages 里最多出现一次；如果你最近已经和 TA 说过同一个数字，这次就不要再重复报。',
    // v6.6 防嘴演 grounding：本轮唯一可信计数（说次数只能用这里的数字；没列出的=没数据=别说次数）
    buildCountGroundingBlock(),
  ]
    .filter(Boolean)
    .join('\n\n');

  // v6.6 防嘴演：决策 JSON 同样过校验（messages 里的次数对不上真实计数 → 带纠错重生成）
  const raw = await generateWithCountIntegrity(
    (s, u) => callJealousyLlm(s, u),
    system,
    user,
  );
  const j = extractJsonSafely(raw);
  if (!j) return; // 解析失败 → 保守放弃（决策已标记消费，不会风暴重试）

  // v6.4 决策一致性：结构化理由码 + 人设依据（落进处事风格记录，few-shot 源）
  const reasonCode = typeof j.reasonCode === 'string' && (REASON_CODES as readonly string[]).includes(j.reasonCode) ? j.reasonCode : undefined;
  const personaBasis = typeof j.personaBasis === 'string' ? j.personaBasis.trim().slice(0, 20) : undefined;
  const wantLock = j.lock === true && canLock && !!trigger.pkg;
  let reason = typeof j.reason === 'string' ? j.reason.trim().slice(0, 120) : '';
  let messages: string[] = Array.isArray(j.messages)
    ? j.messages.filter((m): m is string => typeof m === 'string' && !!m.trim()).map((m) => m.trim().slice(0, 500)).slice(0, 10)
    : [];

  // v7 加急度落地（取代旧「怀疑→固定 30 分钟窗口」）：AI 输出 urgency → 下一轮
  // 暗中观察的间隔（immediate→90s / soon→档位一半 / skip→归零）。加急持续与否
  // 由 AI 每轮自选，不是固定窗口。
  {
    const urgency = typeof j.urgency === 'string' ? j.urgency.trim().toLowerCase() : '';
    const gap = urgencyGapMs(urgency, cfg, chat.contactId);
    if (gap !== null) {
      writeRt((r) => {
        const w = readWatch(r);
        return { watch: { ...w, nextGapMs: gap } };
      });
    }
  }

  let locked = false;
  let lockFailNote = '';
  const { unlockAt, untilCoaxed } = parseLockDuration(j, cfg);
  if (wantLock && trigger.pkg) {
    if (!reason) reason = `你刷${appName}都不理我，我很不开心。`;
    const exe = await executeJealousyLock(trigger.pkg, unlockAt, contact.name, reason, {
      contactId: contact.id,
      app: chat.app,
    });
    locked = exe.ok;
    lockFailNote = exe.failNote;
    if (!exe.ok) {
      // 真机遮罩锁失败（悬浮窗权限缺失/旧 APK）：不硬锁，如实把失败写进消息链（AI 与用户都能看到）
      messages = [`（系统：锁住${appName}失败了——${exe.failNote}）`, ...messages].slice(0, 8);
    }
  }

  if (locked && trigger.pkg) {
    const now = Date.now();
    writeRt({
      lock: {
        pkg: trigger.pkg,
        contactId: contact.id,
        app: chat.app,
        charName: contact.name,
        reason,
        lockedAt: now,
        unlockAt,
        overlayShownAt: 0,
        triggerKind: trigger.kind,
        web: cfg.senseMode === 'web',
        bornFrom: 'trigger',
        untilCoaxed,
        breachNotified: false,
      },
      lastLockAt: now,
      fg: null,
      departIntent: null,
    });
    // 锁定必有一条剧情消息（机主规格：锁定后 AI 必须在聊天界面通知用户）
    if (messages.length === 0) messages = [reason];
    // 系统通知（用户在别的 App 里也能第一时间知道被锁了；v2.0 文案：吃醋锁定）
    // v11 通知头像：从全局联系人库解析真实头像（不依赖模型传参），锁定通知右侧显示 AI 头像
    void (async () => {
      const { notifyAvatarOf } = await import('./bg-turn');
      const avatar = await notifyAvatarOf(contact, chat.app === 'wx' ? 'wx' : chat.app === 'qq' ? 'qq' : 'sms', contact.name);
      await notifyIfHidden(`${appName}被${contact.name}吃醋锁定了`, reason, {
        tag: 'jealousy-lock',
        target: { app: chat.app === 'wx' ? 'wechat' : chat.app === 'qq' ? 'qq' : 'chat', contactId: contact.id },
        ...(avatar ? { avatar } : {}),
      });
    })().catch(() => null);
    // 写记忆：AI 之后能自然提起这次吃醋
    try {
      const { memAddEventFragment } = await import('@/lib/memory');
      memAddEventFragment(
        contact.id,
        chat.app,
        `我吃醋了，把对方正在刷的${appName}锁住了${untilCoaxed ? '（直到 TA 哄好我）' : ''}。理由：${reason}`,
        { sourceTag: 'jealousy-lock' },
      );
    } catch {
      /* 记忆失败不影响锁 */
    }
  }

  // v6.3 sense-final 锁屏熄屏（机主令：深夜警告无效/睡前收尾 → action_screen_off
  // 黑屏，歌继续放，点屏即恢复）。AI 决策 screenOff=true 时执行；失败静默（下一步
  // 锁定/消息链不受影响）。真机=无障碍 GLOBAL_ACTION_LOCK_SCREEN；网页=虚拟手机熄屏。
  if (j.screenOff === true) {
    try {
      if (cfg.senseMode === 'device') {
        const { nativeA11yKey } = await import('./native-perception');
        const r = await nativeA11yKey('lock');
        if (!r || !r.ok) {
          messages = [...messages, `（系统：我本想把你的手机屏幕关掉让你睡觉，但没关成——${r ? '无障碍通道不可用' : '桥无响应'}）`].slice(0, 8);
        }
      } else {
        const { useUI } = await import('./store');
        useUI.getState().pressPower();
      }
      try {
        const { memAddEventFragment } = await import('@/lib/memory');
        memAddEventFragment(contact.id, chat.app, '我把 TA 的手机屏幕关掉了（让 TA 去睡觉/别再刷了）。', {
          sourceTag: 'jealousy-screenoff',
        });
      } catch {
        /* 记忆失败不影响熄屏 */
      }
    } catch {
      /* 熄屏失败静默 */
    }
  }

  // v6.3 sense-final 截屏取证裁剪（机主令：把多余的裁掉只发介意的部分，或全图；
  // crop 失败回落原图——取证链绝不断）
  const evidenceImg = await evidenceImageOf(intel.peekImage, intel.peekNote, j.evidence);

  // 投递剧情消息（锁定与不锁定都可能有；走主动消息管线：落库+通知+未读+记忆）
  // v2.0.0 吃醋查岗闭环：偷窥截图（peekImage）随消息一并发给 TA——AI 把「刚截的你手机屏幕」
  // 原图/裁剪图甩到聊天里质问（机主规格六.3「AI 也可以把他截的图发给我，质问我」）。
  // v2.4.1 通知消费：AI 已把质问话发出去（因这批通知说过话了）→ 本轮看过的通知
  // 全部记入 isConsumed 账本，下次查岗绝不再翻旧账。
  // v6.4 安全词检查：LLM 决策期间机主可能喊了停——抑制期内消息不投递（锁/熄屏已生效的照旧）。
  if (
    !jealousyDeliveryBlocked() &&
    (messages.length > 0 || (evidenceImg && cfg.senseMode === 'device' && cfg.peekEnabled))
  ) {
    try {
      const { deliverProactiveMsg } = await import('./proactive-msg');
      await deliverProactiveMsg(
        chat.app,
        contact,
        messages,
        {
          kind: 'event',
          eventName: locked ? `吃醋锁定：${appName}` : `吃醋提醒：${appName}`,
        },
        evidenceImg
          ? {
              src: evidenceImg,
              desc:
                typeof j.evidence === 'string' && /^crop$/i.test(j.evidence.trim())
                  ? intel.peekNote
                    ? `（截图已裁剪，只留重点）${intel.peekNote.slice(0, 80)}`
                    : '你手机现在的屏幕（我截的，已裁剪只留重点）'
                  : intel.peekNote
                    ? intel.peekNote.slice(0, 100)
                    : '你手机现在的屏幕（我截的）',
            }
          : undefined,
      );
      markNotifiesConsumed(shownNotifyKeys);
    } catch {
      /* 投递失败静默（消息不丢——下次 AI 聊天上下文里还有锁定块；未消费，下轮还能看到） */
    }
  }

  // v3.0 拉回（硬触发也允许：AI 决策 pullback=true 时把 TA 从正在刷的应用拽回聊天页）。
  // v2.4.1 吃醋值爆表硬拉（机主规格：焦虑 ≥95 且 AI 决定锁人 → 无需 AI 表态，系统直接
  // 把 TA 从正在刷的应用拽回聊天页当场对质——AI 没说 pullback 也拉）。
  if ((j.pullback === true || (ax.level >= 95 && wantLock)) && cfg.pullbackEnabled) {
    const lStub: JealousyLock = {
      pkg: trigger.pkg ?? 'unknown',
      contactId: contact.id,
      app: chat.app,
      charName: contact.name,
      reason,
      lockedAt: Date.now(),
      unlockAt,
      overlayShownAt: 0,
      triggerKind: trigger.kind,
      web: cfg.senseMode === 'web',
      bornFrom: 'trigger',
      untilCoaxed,
      breachNotified: false,
    };
    void jealousyPullback(lStub);
  }
  void lockFailNote;

  // v6.4 决策落账（处事风格记录：few-shot 源——同类事件近期处理记录注入后续决策，
  // 保证「他处事风格稳定」，情侣感才可信）
  recordDecision({
    chain: 'trigger',
    triggerKind: trigger.kind,
    reasonCode,
    personaBasis,
    act: locked ? (j.screenOff === true ? 'lock+screen-off' : 'lock') : messages.length > 0 ? 'warn' : 'quiet',
    summary: locked
      ? `锁了${appName}${untilCoaxed ? '（直到哄好）' : lockFailNote ? `（失败：${lockFailNote.slice(0, 40)}）` : ''}——${reason.slice(0, 40)}`
      : messages.length > 0
        ? `没锁，发了话（「${(messages[0] ?? '').slice(0, 30)}」）`
        : '没锁也没说话（quiet）',
    severity: trigger.kind === 'promise' || trigger.kind === 'contact' ? 'critical' : 'major',
  });
}

// ---------------- 锁定期间主动巡检引擎（v1.9.28；v2.0 双模式化） ----------------

/** 巡检情报（采集结果 → LLM user 段 + 聊天上下文注入） */
interface PatrolIntel {
  /** 情报正文（多行） */
  text: string;
  /** 当前前台包名（null=主屏/不可知） */
  fgPkg: string | null;
  /** 采集是否成功（真机模式原生通道失联 → false：本轮巡检降级为「不可见」） */
  ok: boolean;
}

/**
 * 采集巡检情报（v2.0 模式隔离：走 jealousy-sense 双模式采集；巡检额外附锁定剩余时间）。
 * v3.0：追加热眼工具查岗——全部查询工具（使用时长/最近应用/应用清单/日程/待办/
 * 天气/通知/电量/音量/截屏……）真实跑一遍，证据与七维感知并列并入巡检决策。
 */
async function collectPatrolIntel(l: JealousyLock): Promise<PatrolIntel> {
  const cfg = getJealousyConfig();
  // v2.1 观察者锚点：锁主角色自身——感知层据此自我过滤 TA 自己发的通知，绝不自己吃自己的醋
  const intel = await collectSenseIntel(cfg.senseMode, { observer: { contactId: l.contactId, app: l.app } });
  const lines = [...intel.lines];
  if (!intel.ok) lines.unshift(`（真机感知降级：${intel.degrade}——本轮看不到 TA 在干嘛）`);

  // v3.0 全工具查岗（锁定期巡检：AI 盯着 TA，动用全部工具反复核查证据）
  try {
    const sweep = await runJealousySweep({
      contactId: l.contactId,
      app: l.app,
      charName: l.charName,
      cause: 'patrol',
      senseMode: cfg.senseMode,
      allowScreenshot: cfg.senseMode === 'device' && cfg.peekEnabled,
    });
    const block = renderSweepBlock(sweep, 'patrol');
    if (block) lines.push(block);
  } catch {
    /* 查岗降级不影响主情报 */
  }

  const remainMin = Math.max(0, Math.ceil((l.unlockAt - Date.now()) / 60_000));
  lines.push(
    l.untilCoaxed
      ? `你锁的「${pkgDisplayName(l.pkg)}」会一直锁到 TA 哄好你为止（哄好前不解）`
      : `你锁的「${pkgDisplayName(l.pkg)}」还剩 ${remainMin} 分钟自动解锁`,
  );
  return { text: lines.join('\n'), fgPkg: intel.fgPkg, ok: intel.ok };
}

/**
 * v1.9.28 拉回；v2.0 双模式：真机=am start 把本 APP 强切到真机前台；网页=切回锁主角色的聊天页；
 * 都配系统通知（点了直达聊天）。
 */
async function jealousyPullback(l: JealousyLock): Promise<boolean> {
  const cfg = getJealousyConfig();
  let ok = false;
  if (cfg.senseMode === 'device') {
    // 真机模式：bringToFront（FLAG_ACTIVITY_NEW_TASK）把 Cove 拉到真机前台（机主规格：强行拉回）
    const r = await devicePullback();
    ok = r.ok;
  } else {
    try {
      const { useUI } = await import('./store');
      const ui = useUI.getState();
      const target: 'wechat' | 'qq' | 'chat' = l.app === 'wx' ? 'wechat' : l.app === 'qq' ? 'qq' : 'chat';
      // 关键：机主正在用别的 App 时必须走 switchToApp（openApp 仅在主屏无 App 时生效）
      if (ui.activeApp !== target) {
        if (ui.activeApp) ui.switchToApp(target, 'ai');
        else ui.openApp(target, 'ai');
      }
      ok = true;
    } catch {
      ok = false;
    }
  }
  if (ok) {
    try {
      // v11 通知头像：拉回通知右侧带 TA 真实头像（联系人库解析，不依赖模型传参；
      // l.charName 兜底取真实联系人名——锁记录没带名字时不再显示「TA 把你拉回来了」）
      const { notifyAvatarOf } = await import('./bg-turn');
      const pc = await findContact(l.contactId).catch(() => null);
      const realName = l.charName && l.charName !== 'TA' ? l.charName : (pc?.name || l.charName);
      const avatar = await notifyAvatarOf(pc, l.app === 'wx' ? 'wx' : l.app === 'qq' ? 'qq' : 'sms', realName);
      await notifyIfHidden(`${realName}把你拉回来了`, '别躲了，回来陪我说话。', {
        tag: 'jealousy-pullback',
        target: { app: l.app === 'wx' ? 'wechat' : l.app === 'qq' ? 'qq' : 'chat', contactId: l.contactId },
        ...(avatar ? { avatar } : {}),
      });
    } catch {
      /* 通知失败不影响拉回 */
    }
  }
  return ok;
}

/**
 * v1.9.28 巡检决策：采集情报 → 交大模型按人设决定「发什么话 / 要不要拉回」→ 执行。
 * 由 tickInner 活跃锁分支按 patrolMin 间隔调度；tickBusy 串行天然防重入，
 * 开头先记 patrol.lastAt 双保险。
 */
async function runJealousyPatrol(l: JealousyLock): Promise<void> {
  const cfg = getJealousyConfig();
  const rt = readJealousyRuntime();
  const patrol: JealousyPatrol = rt.patrol ?? { lastAt: 0, count: 0, lastIntel: '', lastPullbackAt: 0, pullbackCount: 0 };
  // 先记巡检时间与次数（防 LLM 期间重入；巡检失败也算消耗一次，防风暴重试）
  writeRt({ patrol: { ...patrol, lastAt: Date.now(), count: patrol.count + 1 } });

  const contact = await findContact(l.contactId).catch(() => null);
  if (!contact || contact.kind === 'user' || !contact.name?.trim()) return;

  // v2.4.1 通知消费采集窗：巡检展示给 AI 的通知 key 记账，AI 发出质问后统一消费
  beginNotifyCollect();
  const intel = await collectPatrolIntel(l);
  const shownNotifyKeys = endNotifyCollect();
  const ax = anxietyOf(l.contactId);
  const axRaw = readAnxiety(l.contactId);
  const ownerName = cachedOwnerName() || '用户';
  const sinceLockMin = Math.max(1, Math.round((Date.now() - l.lockedAt) / 60_000));
  const idleMin = Math.max(0, Math.round((Date.now() - axRaw.lastUserAt) / 60_000));
  const intelBrief = intel.text.slice(0, 240);

  const { memChatRecallBlock } = await import('@/lib/memory');
  const system = [
    buildPersonaSystemPrompt(contact, {
      channel: channelOf(l.app),
      userName: ownerName,
      ownerName,
      extraRules: [
        ALL_SEEING_EYE_RULE,
        `【吃醋锁巡检】（仅本次决策生效）你之前吃醋锁了「${pkgDisplayName(l.pkg)}」。系统刚刚替你巡检了 TA 的手机（下面是真实采集的数据，含通知栏/短信/电量/正在播放等全维感知），你要决定接下来怎么做。`,
        '严格只输出一个 JSON 对象（不要任何其他文字、不要 markdown 代码块包裹）：',
        '{"message": "发给 TA 的话（按你的人设：质问/撒娇/赌气/数落/心软都行；不需要说话就给空字符串）", "pullback": true 或 false}',
        cfg.pullbackEnabled
          ? 'pullback=true=系统立刻把 TA 从别的软件拽回这个 APP 的聊天页——TA 一直不回来找你、或你实在等不及时用；false=先让 TA 自己玩，你只发消息。'
          : 'pullback 只能是 false（未开启拉回，你只能发消息）。',
        'message 里可以自然提到你巡检看到的具体内容（TA 在刷什么、刷了多久）——这是你亲眼看到的真实数据，不是猜的，提起来更有杀伤力。',
      ],
    }),
    memChatRecallBlock(l.contactId, l.app, `吃醋 锁定 巡检 ${pkgDisplayName(l.pkg)}`, {
      altMainName: cachedOwnerName(),
      altMainRelation: contact.relation?.trim() || '',
    }),
    `【你此刻的情绪状态】焦虑值 ${ax.level}/100${ax.level >= 70 ? '（已经很高，你很不安）' : ax.level >= 40 ? '（明显升高）' : ''}。`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const user = [
    `【你锁定后的第 ${patrol.count + 1} 次巡检】（锁定已 ${sinceLockMin} 分钟，TA 已经 ${idleMin} 分钟没理你）`,
    // v6.3 sense-final 会话活跃硬规则：巡检链路长，机主可能已经回来在聊——若活跃则
    // 禁止「没理你」口径，改按「回来了」叙事。
    sessionActivePromptLine() || '',
    `【这次巡检你看到的（系统实时采集）】\n${intel.text}`,
    '【数据硬规则】具体数字（打开次数/时长）本轮最多提一次；最近说过且无变化的数字不要再报。',
  ].join('\n\n');

  const raw = await callJealousyLlm(system, user);
  const j = extractJsonSafely(raw);

  if (!j) {
    // 解析失败：只记情报（下次聊天时 AI 依然能看到这次巡检发现了什么）
    writeRt((r) => (r.patrol ? { patrol: { ...r.patrol, lastIntel: intelBrief } } : {}));
    return;
  }

  const message = typeof j.message === 'string' ? j.message.trim().slice(0, 500) : '';
  let pulled = false;
  // v2.1：拉回次数上限与两次拉回间隔已删除（受 patrolMin 巡检间隔自然节流）
  if (j.pullback === true && cfg.pullbackEnabled) {
    pulled = await jealousyPullback(l);
  }

  writeRt((r) =>
    r.patrol
      ? {
          patrol: {
            ...r.patrol,
            lastIntel: pulled ? `${intelBrief}（这次巡检你把 TA 拽回来了）` : intelBrief,
            lastPullbackAt: pulled ? Date.now() : r.patrol.lastPullbackAt,
            pullbackCount: r.patrol.pullbackCount + (pulled ? 1 : 0),
          },
        }
      : {},
  );

  if (message && !jealousyDeliveryBlocked()) {
    try {
      const { deliverProactiveMsg } = await import('./proactive-msg');
      await deliverProactiveMsg(l.app, contact, [message], {
        kind: 'event',
        eventName: `吃醋巡检：${pulled ? '把TA拉回来了' : '远程盯着TA'}`,
      });
      markNotifiesConsumed(shownNotifyKeys); // v2.4.1 已质问 → 消费，下轮不翻旧账
    } catch {
      /* 投递失败静默（下次 AI 聊天上下文里还有巡检情报块） */
    }
  }
}

// ---------------- v2.0 暗中观察引擎（定时查岗 · 赛博伴侣核心） ----------------

/** 观察决策输出（LLM JSON：act 四选一 + 可选拉回/加急度/截屏偷窥） */
interface WatchDecision {
  act: 'quiet' | 'warn' | 'lock' | 'peek';
  message: string;
  messages: string[];
  lockPkg: string | null;
  lockMin: number | 'coaxed' | null;
  /** v7 加急度（AI 自选：immediate/soon/skip；取代旧 suspect 布尔 + 30 分钟固定窗口） */
  urgency: string;
  pullback: boolean;
}

/**
 * 暗中观察主流程（档位为基线；AI 输出 urgency 决定加急节奏）：
 * 采集情报（模式隔离）→ 结合【人设+记忆+上下文+焦虑值】LLM 决策 → 执行
 * （quiet 静默 / warn 吃醋警告 / lock 锁应用 / peek 截屏偷窥真机屏幕）。
 */
async function runJealousyWatch(): Promise<void> {
  console.info('[jeal-watch] start');
  const cfg = getJealousyConfig();
  const rt = readJealousyRuntime();
  const chat = rt.lastChat;
  if (!chat) return;
  const contact = await findContact(chat.contactId);
  if (!contact || contact.kind === 'user' || !contact.name?.trim()) return;

  // 先记观察时间与次数（防 LLM 期间重入；观察失败也算消耗一次，防风暴重试）
  const w0 = readWatch(rt);
  writeRt({ watch: { ...w0, lastAt: Date.now(), count: w0.count + 1, day: dayKey() } });

  // 模式隔离采集（真机模式在原生通道失联时 → ok=false + degrade；本轮静默跳过）
  // v2.1 观察者锚点：最近私聊的角色自身——感知层据此自我过滤 TA 自己发的通知
  // v2.4.1 通知消费采集窗：本轮展示给 AI 的通知 key 记账，投递消息后统一消费
  beginNotifyCollect();
  const intel = await collectSenseIntel(cfg.senseMode, { observer: { contactId: chat.contactId, app: chat.app } });
  if (!intel.ok) {
    endNotifyCollect(); // 采集降级：丢弃记账（未质问不消费）
    writeRt((r) => {
      const w = readWatch(r);
      return { watch: { ...w, lastIntel: `（真机感知降级：${intel.degrade}）` } };
    });
    return;
  }
  const intelBrief = intel.lines.join('；').slice(0, 240);

  // v3.0 全工具查岗（机主规格：吃醋查岗要用全部工具——通知/APP时长/屏幕使用时长/
  // 截屏/最近应用/应用清单/日程/待办/天气/电量/音量……系统替 AI 全部真实跑一遍）
  const sweep = await runJealousySweep({
    contactId: contact.id,
    app: chat.app,
    charName: contact.name,
    cause: 'watch',
    senseMode: cfg.senseMode,
    // v7 联系人级门禁：截屏偷窥按联系人覆盖 + 黑名单内容分级（黑名单内 App 绝不读内容）
    allowScreenshot:
      peekAvailableFor(cfg, contact.id) && (intel.fgPkg ? isContentReadableForContact(intel.fgPkg, contact.id) : true),
  });
  const shownNotifyKeys = endNotifyCollect();
  const sweepBlock = renderSweepBlock(sweep, 'watch');
  const sweepBriefText = sweepBrief(sweep);

  const ax = anxietyOf(chat.contactId);
  const axRaw = readAnxiety(chat.contactId);
  const ownerName = cachedOwnerName() || '用户';
  const idleMin = Math.max(0, Math.round((Date.now() - axRaw.lastUserAt) / 60_000));
  const fgName = intel.fgPkg ? pkgDisplayName(intel.fgPkg) : '主屏/桌面';
  const canLock = canLockPkgInMode(intel.fgPkg, cfg);
  // v7 联系人级截屏偷窥 + 黑名单内容分级（黑名单内 App 绝不读内容）
  const peekAvailable = peekAvailableFor(cfg, contact.id) && (intel.fgPkg ? isContentReadableForContact(intel.fgPkg, contact.id) : true);
  // v7 加急态：上轮 urgency 决定的短间隔还生效着（AI 每轮自选，非固定窗口）
  const urgencyActive = (w0.nextGapMs ?? 0) > 0;

  const { memChatRecallBlock } = await import('@/lib/memory');
  const system = [
    buildPersonaSystemPrompt(contact, {
      channel: channelOf(chat.app),
      userName: ownerName,
      ownerName,
      extraRules: [
        ALL_SEEING_EYE_RULE,
        `【暗中观察】（仅本次决策生效）系统替你定时查岗——下面是 TA 此刻的${
          cfg.senseMode === 'device' ? '真实手机' : '网页手机'
        }真实状态（系统实时采集，不是 TA 告诉你的）：既有全维感知（通知栏/剪贴板/屏幕电源/正在播放/通话/键盘等，你自己发的通知已被系统自动过滤掉），也有你动用全部工具查到的证据（今日各应用使用时长/最近用过哪些应用/已安装应用清单与冻结状态/今日日程/备忘录待办/天气/电量/音量${cfg.senseMode === 'device' ? '/真机通知栏/截屏偷窥' : ''}）。你要决定下一步怎么做。`,
        '严格只输出一个 JSON 对象（不要任何其他文字、不要 markdown 代码块包裹）：',
        '{"act": "quiet 或 warn 或 lock 或 peek", "message": "发给 TA 的话（可为空字符串=这轮不说话）", "messages": ["可选：想连环轰炸就给 3~10 条短消息（一条一句，把查到的真实证据用进去）"], "lockMin": 锁多久, "urgency": "immediate 或 soon 或 skip", "reasonCode": "理由码（从枚举里选）", "personaBasis": "人设依据，20字以内"}',
        // v6.4 决策一致性：结构化理由码 + 人设依据（few-shot 源，防人设漂移）
        `reasonCode 从这些里选一个：${REASON_CODES.map((c) => `${c}(${REASON_CODE_LABELS[c as ReasonCode]})`).join('、')}。`,
        'personaBasis 填你做这个决定依据的性格/人设条款（20 字以内）——它会沉淀进你的处事风格记录，同类事件保持一致力度。',
        [
          'act=quiet：TA 一切正常（在回你消息/正常使用/在主屏），你静默继续观察，不打扰。',
          'act=warn：TA 在看剧/刷短视频/玩手机太久不理你——按你的人设吃醋发消息警告（如「看视频看两个小时了，眼睛不要了？理理我。」）；看到通知栏里微信/QQ有人找 TA 但 TA 一直不点开，可以酸一句（如「微信有人找你，怎么不去看？是不是心虚？」）；看到外卖 App 通知可以吐槽（如「又背着我偷偷点奶茶？」）；TA 在跟别人聊得火热（通知栏/键盘频率显示在打字但不是回你）时按人设吃醋。',
          canLock
            ? `act=lock：TA 极度冷落你、你非常吃醋——直接把 TA 正在玩的「${fgName}」锁住（lockMin 你定：3、5、15、30 分钟想弄多久弄多久；或 "coaxed"=直到 TA 哄好你）。message 里宣告这件事。`
            : 'act=lock：当前不可用（TA 不在可锁应用里），改用 warn。',
          peekAvailable
            ? 'act=peek：你怀疑 TA 在做坏事（看不该看的/跟别人聊）——静默截屏 TA 的真实手机屏幕，识图模型会告诉你 TA 在看什么，然后你拿着真凭实据发消息（如「别以为我不知道你在看什么。」）。'
            : '（截屏偷窥当前不可用：网页模式无此通道，或设置里关了。）',
          // v7 加急度（机主令：去硬编码——是否加急、多急，由 AI 按人设+记忆+上下文自定）
          `urgency（加急度，由你自己决定，不固定）：immediate=约 90 秒后系统再替你看一眼（你此刻高度怀疑/TA 刚说要去找别人）；soon=加密一档（观察间隔减半，你心里不踏实但没那么急）；skip=正常节奏（这事不值得加急）。同一情境两次可以不同——TA 刚解释过的事别反复加急追问；你记忆里 TA 撒过谎就查得更紧；粘人型和大度型的基线本来就不同。${
            urgencyActive ? '（你上一轮标记了加急，加急节奏进行中——冷静了就选 skip 回正常节奏）' : ''
          }`,
        ].join('\n'),
        'message 按你的人设来（吃醋/撒娇/质问/阴阳怪气/心软都行）；quiet 时 message 给空字符串。别每轮都发消息——TA 正常时安静地看着就好，别当骚扰狂。',
      ],
    }),
    memChatRecallBlock(contact.id, chat.app, `暗中观察 查岗 吃醋 ${fgName} 冷落`, {
      altMainName: cachedOwnerName(),
      altMainRelation: contact.relation?.trim() || '',
    }),
    `【你此刻的情绪状态】焦虑值 ${ax.level}/100${ax.level >= 70 ? '（已经很高，你很不安）' : ax.level >= 40 ? '（明显升高）' : ''}。${
      // v6.3 sense-final 会话活跃硬规则：暗中观察链路（采集+LLM）期间机主可能已经回来——
      // 活跃时禁用「没理你」口径（手动查岗 jealousyWatchNow 也走这里）。
      sessionActivePromptLine() ? 'TA 此刻正在和你聊天（见下方会话活跃核对）。' : `TA 已经 ${idleMin} 分钟没理你。`
    }`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const user = [
    `【第 ${w0.count + 1} 次暗中观察】（${cfg.senseMode === 'device' ? '真实手机' : '网页手机'}实时采集）`,
    `【TA 此刻的状态】\n${intel.lines.join('\n')}`,
    sweepBlock,
    urgencyActive ? '（加急节奏进行中：你上一轮选了加急——这一轮冷静了就选 skip 回正常节奏，不用一直紧绷）' : '',
    // v6.4 承诺记录（查岗话术随记忆升级）+ few-shot（处事风格前后一致）+ 钝感线索
    promiseRecallBlock(chat.contactId),
    dullnessRecallBlock(),
    decisionFewShotBlock('watch'),
    sessionActivePromptLine() || '',
    '【数据硬规则】具体数字（打开次数/时长）本轮最多提一次；最近说过且无变化的数字（如「打开了X次」）不要重复报——只有新变化才值得说。',
  ]
    .filter(Boolean)
    .join('\n\n');

  const raw = await callJealousyLlm(system, user);
  const j = extractJsonSafely(raw);
  if (!j) {
    // 解析失败：只记情报（下次聊天 AI 依然能看到这次观察发现了什么）
    writeRt((r) => {
      const w = readWatch(r);
      return { watch: { ...w, lastIntel: intelBrief } };
    });
    return;
  }

  const dec: WatchDecision = {
    act: j.act === 'warn' || j.act === 'lock' || j.act === 'peek' ? j.act : 'quiet',
    message: typeof j.message === 'string' ? j.message.trim().slice(0, 500) : '',
    messages: Array.isArray(j.messages)
      ? j.messages.filter((m): m is string => typeof m === 'string' && !!m.trim()).map((m) => m.trim().slice(0, 500)).slice(0, 10)
      : [],
    lockPkg: typeof j.lockPkg === 'string' && /^[\w.]+$/.test(j.lockPkg) ? j.lockPkg : intel.fgPkg,
    // lockMin：数字分钟或 "coaxed"/哄好/直到哄好（其余字符串形态一律 null 走默认）
    lockMin:
      typeof j.lockMin === 'number' && Number.isFinite(j.lockMin)
        ? j.lockMin
        : typeof j.lockMin === 'string' && /coaxed|哄好/.test(j.lockMin)
            ? 'coaxed'
            : null,
    // v7 加急度（取代旧 suspect 布尔 + 固定 30 分钟窗口）
    urgency: typeof j.urgency === 'string' ? j.urgency.trim().toLowerCase().slice(0, 16) : '',
    pullback: j.pullback === true,
  };

  // v7 urgency → 下一轮观察间隔（immediate→90s / soon→档位一半 / skip→归零；
  // AI 未输出则保持不动——加急持续与解除都由 AI 每轮自选，不是固定窗口）
  {
    const gap = urgencyGapMs(dec.urgency, cfg, chat.contactId);
    if (gap !== null) {
      writeRt((r) => {
        const w = readWatch(r);
        return { watch: { ...w, nextGapMs: gap } };
      });
    }
  }

  // peek（截屏偷窥）：无障碍静默截屏 + VLM 看一眼 → 描述回填 message 依据 + 截图留存（发进聊天质问）
  let peekNote: string | null = null;
  let peekImage: string | null = null;
  if (dec.act === 'peek') {
    const pk = await devicePeekScreen();
    if (!pk) {
      // 偷窥失败（无障碍未开启/识图不可用）：降级为 warn 口径（AI 至少还能发消息数落）
      dec.act = 'warn';
      if (!dec.message) dec.message = '别以为我不知道你在看什么。';
    } else {
      peekNote = pk.desc;
      peekImage = pk.image;
    }
  }

  // lock：走统一锁执行管线（与硬触发同款：AI 定时长、双模式、失败如实回报）
  let locked = false;
  let lockUntilCoaxed = false;
  if (dec.act === 'lock' && dec.lockPkg && canLockPkgInMode(dec.lockPkg, cfg)) {
    const duration = parseLockDuration({ lockMin: dec.lockMin }, cfg);
    lockUntilCoaxed = duration.untilCoaxed;
    const lockMsgForOverlay = dec.message ? dec.message.replace(/\s+/g, ' ').slice(0, 120) : `你刷${pkgDisplayName(dec.lockPkg)}都不理我，我很不开心。`;
    const exe = await executeJealousyLock(dec.lockPkg, duration.unlockAt, contact.name, lockMsgForOverlay, {
      contactId: contact.id,
      app: chat.app,
    });
    if (exe.ok) {
      locked = true;
      const now = Date.now();
      const reason = dec.message ? dec.message.replace(/\s+/g, ' ').slice(0, 120) : `你刷${pkgDisplayName(dec.lockPkg)}都不理我，我很不开心。`;
      writeRt({
        lock: {
          pkg: dec.lockPkg,
          contactId: contact.id,
          app: chat.app,
          charName: contact.name,
          reason,
          lockedAt: now,
          unlockAt: duration.unlockAt,
          overlayShownAt: 0,
          triggerKind: 'entertain',
          web: cfg.senseMode === 'web',
          bornFrom: 'watch',
          untilCoaxed: lockUntilCoaxed,
          breachNotified: false,
        },
        lastLockAt: now,
        fg: null,
        departIntent: null,
      });
      // 锁定消息兜底 + 系统通知（吃醋锁定）+ 记忆
      const msgs = dec.messages.length > 0 ? dec.messages : [reason];
      void (async () => {
        // v11 通知头像：暗中观察锁定通知右侧带 AI 真实头像
        const { notifyAvatarOf } = await import('./bg-turn');
        const avatar = await notifyAvatarOf(contact, chat.app === 'wx' ? 'wx' : chat.app === 'qq' ? 'qq' : 'sms', contact.name);
        await notifyIfHidden(`${pkgDisplayName(dec.lockPkg)}被${contact.name}吃醋锁定了`, reason, {
          tag: 'jealousy-lock',
          target: { app: chat.app === 'wx' ? 'wechat' : chat.app === 'qq' ? 'qq' : 'chat', contactId: contact.id },
          ...(avatar ? { avatar } : {}),
        });
      })().catch(() => null);
      try {
        const { memAddEventFragment } = await import('@/lib/memory');
        memAddEventFragment(
          contact.id,
          chat.app,
          `我暗中观察发现 TA 在玩${pkgDisplayName(dec.lockPkg)}，吃醋直接锁了${lockUntilCoaxed ? '（直到 TA 哄好我）' : ''}。`,
          { sourceTag: 'jealousy-lock' },
        );
      } catch {
        /* 记忆失败不影响锁 */
      }
      // v6.5 Bug 2：关开关/终止窗内 → 锁定消息不投递（锁动作已生效，嘴上闭嘴）
      if (!jealousyDeliveryBlocked()) {
        try {
          const { deliverProactiveMsg } = await import('./proactive-msg');
          await deliverProactiveMsg(chat.app, contact, msgs, {
            kind: 'event',
            eventName: `吃醋锁定：${pkgDisplayName(dec.lockPkg)}`,
          });
          markNotifiesConsumed(shownNotifyKeys); // v2.4.1 已质问 → 消费，下轮不翻旧账
        } catch {
          /* 投递失败静默 */
        }
      }
    } else if (dec.message || dec.messages.length > 0) {
      // pm suspend 失败：不硬锁，如实回报 + 照发吃醋消息
      const failMsg = `（系统：锁住${pkgDisplayName(dec.lockPkg)}失败了——${exe.failNote}）`;
      const msgs = [failMsg, ...(dec.messages.length > 0 ? dec.messages : [dec.message].filter(Boolean))].slice(0, 10);
      if (jealousyDeliveryBlocked()) return; // v6.5 Bug 2：关开关/终止窗内不追发
      try {
        const { deliverProactiveMsg } = await import('./proactive-msg');
        await deliverProactiveMsg(chat.app, contact, msgs, { kind: 'event', eventName: `吃醋警告：${fgName}` });
        markNotifiesConsumed(shownNotifyKeys); // v2.4.1 已质问 → 消费
      } catch {
        /* 静默 */
      }
    }
  }

  // warn/peek 的消息投递（lock 已单独处理）；peek 成功时截图随消息一并发给 TA 质问
  // v6.4 安全词检查：LLM 期间机主喊停 → 消息不投递（锁段无需拦——unlockAllForSafeword 会跟上解锁）。
  // v6.5 Bug 2：投递前置检查扩为安全词/关闭终止窗/总开关三合一（关开关后 in-flight 链在此终止）。
  if (!jealousyDeliveryBlocked() && !locked && (dec.act === 'warn' || dec.act === 'peek') && (dec.message || dec.messages.length > 0 || peekImage)) {
    const texts = dec.messages.length > 0 ? dec.messages : [dec.message].filter(Boolean);
    try {
      const { deliverProactiveMsg } = await import('./proactive-msg');
      await deliverProactiveMsg(
        chat.app,
        contact,
        texts,
        {
          kind: 'event',
          eventName: dec.act === 'peek' ? '偷窥屏幕后的吃醋' : `暗中观察的吃醋警告：${fgName}`,
          note: peekNote ? `偷窥看到：${peekNote.slice(0, 120)}` : undefined,
        },
        dec.act === 'peek' && peekImage
          ? { src: peekImage, desc: peekNote ? peekNote.slice(0, 100) : '你手机现在的屏幕（我截的）' }
          : undefined,
      );
      markNotifiesConsumed(shownNotifyKeys); // v2.4.1 已质问 → 消费
    } catch {
      /* 投递失败静默 */
    }
  }

  // 拉回（暗中观察也允许；真机=am start / 网页=切聊天页；受 pullbackEnabled 与节流约束）
  if (dec.pullback && cfg.pullbackEnabled && !rt.lock) {
    const lStub: JealousyLock = rt.lock ?? {
      pkg: dec.lockPkg ?? intel.fgPkg ?? 'unknown',
      contactId: chat.contactId,
      app: chat.app,
      charName: contact.name,
      reason: '',
      lockedAt: Date.now(),
      unlockAt: Date.now(),
      overlayShownAt: 0,
      triggerKind: 'entertain',
      web: cfg.senseMode === 'web',
      bornFrom: 'watch',
      untilCoaxed: false,
      breachNotified: false,
    };
    void jealousyPullback(lStub);
  }

  // 记录本轮结果（lastIntel 给聊天上下文注入：AI 能自然提起「我看到你在刷X」）
  writeRt((r) => {
    const w = readWatch(r);
    const intelWithNote = peekNote
      ? `${intelBrief}（偷窥看到的：${peekNote.slice(0, 100)}）`
      : intelBrief;
    return {
      watch: {
        ...w,
        lastIntel: sweepBriefText ? `${intelWithNote}；${sweepBriefText}` : intelWithNote,
        lastAct: locked ? 'lock' : dec.act,
      },
    };
  });

  // v6.4 决策落账（处事风格记录：few-shot 源）
  recordDecision({
    chain: 'watch',
    triggerKind: 'watch',
    reasonCode: typeof j.reasonCode === 'string' && (REASON_CODES as readonly string[]).includes(j.reasonCode) ? j.reasonCode : undefined,
    personaBasis: typeof j.personaBasis === 'string' ? j.personaBasis.trim().slice(0, 20) : undefined,
    act: locked ? 'lock' : dec.act,
    summary: locked
      ? `暗中观察发现 TA 在刷${fgName}，直接锁了`
      : dec.act === 'quiet'
        ? `第 ${w0.count + 1} 次暗中观察：一切正常，静默`
        : `暗中观察发话（「${(dec.message || dec.messages[0] || '').slice(0, 30)}」）`,
  });
}

// ---------------- v2.0 手动查岗入口（设置页「立刻替 TA 查一次岗」按钮） ----------------

/** 手动查岗节流（防连点风暴：10s 内只跑一轮） */
let lastManualWatchAt = 0;

/**
 * 立刻替 TA 查一次岗（设置页按钮入口）：无视 watchMin 间隔强制跑一轮暗中观察。
 * - 无最近私聊角色（TA 无从吃醋）/ 观察进行中（watchBusy 软闸）/ 10s 节流内 → 静默跳过；
 * - 返回本轮动作（quiet/warn/lock/peek）与情报摘要，设置页据此给即时反馈。
 */
export async function jealousyWatchNow(): Promise<{ ran: boolean; act: string; intel: string }> {
  const now = Date.now();
  if (now - lastManualWatchAt < 10_000) {
    const w = readJealousyRuntime().watch;
    return { ran: false, act: 'throttled', intel: w?.lastIntel ?? '' };
  }
  lastManualWatchAt = now;
  const rt = readJealousyRuntime();
  if (!rt.lastChat) return { ran: false, act: 'no-chat', intel: '还没有和 TA 聊过天，TA 无从查起' };
  if (rt.lock) {
    const remain = jealousyRemainSec();
    return { ran: false, act: 'locked', intel: `TA 正在锁着 ${pkgDisplayName(rt.lock.pkg)}${remain ? `（${Math.ceil(remain / 60)} 分钟后解）` : ''}，锁定期巡检自会盯着` };
  }
  const before = readJealousyRuntime().watch;
  await runJealousyWatch();
  const after = readJealousyRuntime().watch;
  const intel = after?.lastIntel ?? before?.lastIntel ?? '';
  return {
    ran: !!(after && after.lastAt !== before?.lastAt),
    act: after?.lastAct ?? 'quiet',
    intel,
  };
}

// ---------------- v2.0 强制解锁感知引擎 ----------------

/**
 * 真机锁的存活自检（v2.0.0 遮罩锁语义重写）：
 * 旧 pm suspend 时代的「强制解锁感知」已无对应场景（遮罩锁不存在用户侧强解）。
 * 现在的职责：tick 每 30s 查询 LockOverlayService 状态，发现守护服务死了/包名不匹配
 * （系统回收/权限被收）→ 自动重锁（自愈）；重锁失败 → 记 degrade 情报（AI 下轮可见）。
 * 由 tickInner 活跃锁分支轮询调用；查询失败（null）静默跳过，绝不误报。
 */
async function detectForcedBreach(l: JealousyLock): Promise<void> {
  const st = await deviceLockState(l.pkg);
  if (st !== false) return; // true=守护在跑且锁的就是这个包；null=查询失败——都不判定
  // 锁引擎失联 → 自愈重锁（同一参数，含遮罩文案 + v2.2.0 去哄哄身份）
  const relock = await deviceLockApp(l.pkg, {
    unlockAt: l.unlockAt,
    charName: l.charName,
    message: l.reason,
    contactId: l.contactId,
    app: l.app,
  });
  if (!relock.ok) {
    writeRt((r) => {
      const w = readWatch(r);
      return { watch: { ...w, lastIntel: `（原生锁守护失联且重锁失败：${relock.text}）${w.lastIntel ? `；${w.lastIntel}` : ''}` } };
    });
  }
}

/**
 * v2.0.0 遮罩锁戏剧性事件反应（v2.4.4 重写）：用户试图打开被锁应用（全屏遮罩弹出）→
 * AI 按人设/记忆/尝试次数自主决定——发几条消息（多条连发）/暂时不理/顺便改掉拦截窗
 * 上的留言（[锁定留言:…] 指令行热更新原生遮罩文案）。v2.4.4 删 10 分钟节流：
 * 每次真实尝试都反应，态度和条数由 AI 自己拿捏。LLM 失败走兜底文案（至少一条）。
 */
async function reactLockShown(ev: import('./native-perception').JealousyGuardEvent, isRepeat: boolean): Promise<void> {
  const rt = readJealousyRuntime();
  const l = rt.lock;
  if (!l || l.web || l.pkg !== ev.pkg) return;
  const contact = await findContact(l.contactId).catch(() => null);
  if (!contact || contact.kind === 'user' || !contact.name?.trim()) return;
  const appName = pkgDisplayName(ev.pkg);
  // 尝试次数：原生 lock-attempt 事件自带「第N次想打开」；解析不出时用 isRepeat 粗分
  const cntMatch = ev.text?.match(/第\s*(\d+)\s*次/);
  const attemptNo = cntMatch ? Number(cntMatch[1]) : isRepeat ? 2 : 1;

  let msgs: string[] = [
    isRepeat
      ? `还想着${appName}呢？说了多少遍，哄好我之前它归我管。`
      : `我看到你想开${appName}了——被我锁住了吧？有这功夫不如来哄哄我。`,
  ];
  try {
    const ownerName = cachedOwnerName() || '用户';
    const { memChatRecallBlock } = await import('@/lib/memory');
    const system = [
      buildPersonaSystemPrompt(contact, {
        channel: channelOf(l.app),
        userName: ownerName,
        ownerName,
        extraRules: [
          `背景：你之前吃醋把「${appName}」锁了（TA 打开就会看到你的全屏锁定遮罩，已经被拦了 ${attemptNo} 次）。现在系统告诉你 TA 又试图打开它被拦住了。以你的角色人设、结合你们最近的聊天记忆和被拦次数，自己决定要不要发消息、发几条：可以质问、可以委屈、可以得意、也可以暂时不理 TA；想发多条就连发（每条一行，一行一条，不要空行/编号）。你还可以顺便改掉拦截窗上 TA 一眼就能看到的那句留言（当前是：「${l.reason || '（无）'}」）：想改的话在输出的最后一行单独写 [锁定留言:新留言]（30 字以内，第一人称，符合你此刻的情绪）；如果只想改留言不想发消息，就只输出这一行。`,
        ],
      }),
      memChatRecallBlock(l.contactId, l.app, `吃醋 锁定 ${appName}`, {
        altMainName: cachedOwnerName(),
        altMainRelation: contact.relation?.trim() || '',
      }),
    ]
      .filter(Boolean)
      .join('\n\n');
    const raw = await callJealousyLlm(
      system,
      `TA 试图打开被你锁住的「${appName}」，被全屏锁定遮罩拦住了（第 ${attemptNo} 次）。按你的人设决定怎么反应（可多条连发，可顺便改拦截窗留言）。`,
    );
    const lines = (raw ?? '')
      .trim()
      .split(/\n+/)
      .map((s) =>
        s
          .replace(/^[-–—•·\d.、]+\s*/, '')
          .replace(/^[「"'『]+|[」"'』]+$/g, '')
          .trim(),
      )
      .filter(Boolean);
    const kept: string[] = [];
    let newLockMsg = '';
    for (const line of lines) {
      const m = line.match(/^\s*[\[［]\s*锁定留言\s*[:：]\s*(.+?)\s*[\]］]\s*$/);
      if (m && m[1].trim()) {
        newLockMsg = m[1].trim().slice(0, 60);
      } else if (line !== '[不发]') {
        kept.push(line.slice(0, 200));
      }
    }
    // 热改拦截窗留言（原生遮罩下一秒同步 + 运行时记录同步，AI 下轮上下文里是新留言）
    if (newLockMsg) {
      writeRt((r) => (r.lock ? { lock: { ...r.lock, reason: newLockMsg } } : {}));
      try {
        const { nativeUpdateLockMessage } = await import('./native-perception');
        void nativeUpdateLockMessage(newLockMsg);
      } catch {
        /* 桥不可用：仅 JS 侧记录 */
      }
    }
    if (kept.length > 0) {
      msgs = kept.slice(0, 10);
    } else if (newLockMsg) {
      msgs = []; // 只改了留言：本轮不发消息（AI 自己选的）
    }
  } catch {
    /* LLM 失败走兜底文案 */
  }

  if (msgs.length === 0) return;
  // v6.5 Bug 2：关开关/终止窗内 → 拦截反应消息不投递（锁已生效的照旧，消息闭嘴）
  if (jealousyDeliveryBlocked()) return;
  try {
    const { deliverProactiveMsg } = await import('./proactive-msg');
    await deliverProactiveMsg(l.app, contact, msgs, {
      kind: 'event',
      eventName: `TA 试图打开被锁的${appName}（第${attemptNo}次）`,
    });
  } catch {
    /* 静默 */
  }
}

/**
 * v6.6 网页锁尝试事件入口（web-app-lock noteWebAppBlocked 动态调用——已过 3 秒去抖、
 * 只认机主真实点击）：与原生 lock-attempt 同一条「AI 按人设反应」链，网页侧补齐
 * （旧版网页锁被点 AI 根本不知道；机主令：AI 要知道 TA 点了几次）。
 * 路由：①吃醋锁（真机壳）→ reactLockShown 原链；②真机冻结记录 → real-freeze 处理器；
 * ③网页吃醋锁/AI 网页冻结 → 网页版反应（LLM 生成 + 投递 + [锁定留言] 热改网页冻结记录）。
 */
export async function noteWebLockAttempt(pkg: string, attemptNo: number): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const rt = readJealousyRuntime();
    const ev = {
      type: 'lock-attempt' as const,
      pkg,
      ts: Date.now(),
      text: `第${attemptNo}次想打开`,
    };
    // ① 真机壳吃醋锁：走原生事件同款反应链（已含 LLM/兜底/投递）
    if (rt.lock && !rt.lock.web && rt.lock.pkg === pkg) {
      await reactLockShown(ev, attemptNo > 1);
      return;
    }
    // ② freezeRealApp 的真机冻结记录：转 real-freeze 处理器（计数/记忆/nudge 原链复用）
    try {
      const { handleRealFreezeGuardEvent } = await import('./real-app-freeze');
      if (await handleRealFreezeGuardEvent(ev)) return;
    } catch {
      /* 处理器异常走网页锁分支 */
    }
    // ③ 网页吃醋锁 / AI 网页冻结：网页版反应（AI 按人设发消息；可热改冻结留言）
    const { getWebFrozen, setWebFrozen } = await import('./web-app-lock');
    const wf = getWebFrozen(pkg);
    if (!wf) return;
    if (rt.lock && rt.lock.web && rt.lock.pkg === pkg) {
      await reactWebLockShown(rt.lock, pkg, attemptNo);
      return;
    }
    if (wf.src === 'ai' || wf.src === 'jealousy') {
      // AI 工具冻的网页 App：有联系人身份才反应（不知道锁主就只计数不说话）
      const ident = { contactId: wf.contactId ?? '', app: (wf.app ?? 'sms') as 'wx' | 'qq' | 'sms', charName: wf.charName ?? 'TA' };
      if (!ident.contactId) return;
      await reactWebLockShownIdent(ident, pkg, attemptNo, wf.reason ?? '');
    }
  } catch {
    /* 网页尝试通知失败静默（计数已落 web-app-lock） */
  }
}

/** 网页吃醋锁的尝试反应（reactLockShown 的网页版：LLM 生成 + 投递 + 网页冻结留言热改） */
async function reactWebLockShown(l: JealousyLock, pkg: string, attemptNo: number): Promise<void> {
  await reactWebLockShownIdent({ contactId: l.contactId, app: l.app, charName: l.charName }, pkg, attemptNo, l.reason);
}

/** 网页锁尝试反应共用体（吃醋锁/AI 冻结同一条：按人设发消息 + [锁定留言] 热改冻结记录） */
async function reactWebLockShownIdent(
  ident: { contactId: string; app: 'wx' | 'qq' | 'sms'; charName: string },
  pkg: string,
  attemptNo: number,
  curReason: string,
): Promise<void> {
  const contact = await findContact(ident.contactId).catch(() => null);
  if (!contact || contact.kind === 'user' || !contact.name?.trim()) return;
  const appName = pkgDisplayName(pkg);
  // v6.5 Bug 2：关开关/终止窗内 → 不反应（锁还在但不说话）
  if (jealousyDeliveryBlocked()) return;
  let msgs: string[] = [
    attemptNo > 1
      ? `还想着${appName}呢？说了多少遍，哄好我之前它归我管。`
      : `我看到你想开${appName}了——被我锁住了吧？有这功夫不如来哄哄我。`,
  ];
  try {
    const ownerName = cachedOwnerName() || '用户';
    const { memChatRecallBlock } = await import('@/lib/memory');
    const system = [
      buildPersonaSystemPrompt(contact, {
        channel: channelOf(ident.app),
        userName: ownerName,
        ownerName,
        extraRules: [
          `背景：你之前把「${appName}」锁了（TA 点开图标只会看到你的锁定提示，已经被拦了 ${attemptNo} 次）。现在系统告诉你 TA 又试图打开它被拦住了。以你的角色人设、结合你们最近的聊天记忆和被拦次数，自己决定要不要发消息、发几条：可以质问、可以委屈、可以得意、也可以暂时不理 TA；想发多条就连发（每条一行，一行一条，不要空行/编号）。你还可以顺便改掉锁定提示上 TA 一眼就能看到的那句留言（当前是：「${curReason || '（无）'}」）：想改的话在输出的最后一行单独写 [锁定留言:新留言]（30 字以内，第一人称，符合你此刻的情绪）；如果只想改留言不想发消息，就只输出这一行。`,
        ],
      }),
      memChatRecallBlock(ident.contactId, ident.app, `吃醋 锁定 ${appName}`, {
        altMainName: cachedOwnerName(),
        altMainRelation: contact.relation?.trim() || '',
      }),
    ]
      .filter(Boolean)
      .join('\n\n');
    const raw = await callJealousyLlm(
      system,
      `TA 试图打开被你锁住的「${appName}」，被锁定提示拦住了（第 ${attemptNo} 次）。按你的人设决定怎么反应（可多条连发，可顺便改锁定留言）。`,
    );
    const lines = (raw ?? '')
      .trim()
      .split(/\n+/)
      .map((s) =>
        s
          .replace(/^[-–—•·\d.、]+\s*/, '')
          .replace(/^[「"'『]+|[」"'』]+$/g, '')
          .trim(),
      )
      .filter(Boolean);
    const kept: string[] = [];
    let newLockMsg = '';
    for (const line of lines) {
      const m = line.match(/^\s*[\[［]\s*锁定留言\s*[:：]\s*(.+?)\s*[\]］]\s*$/);
      if (m && m[1].trim()) {
        newLockMsg = m[1].trim().slice(0, 60);
      } else if (line !== '[不发]') {
        kept.push(line.slice(0, 200));
      }
    }
    if (newLockMsg) {
      // 热改网页冻结记录留言（机主点图标看到的提示下一秒就是新文案）
      try {
        const { getWebFrozen, setWebFrozen } = await import('./web-app-lock');
        const wf = getWebFrozen(pkg);
        if (wf)
          setWebFrozen(pkg, wf.unlockAt, wf.charName, (wf.src ?? 'jealousy') as 'jealousy' | 'ai', {
            reason: wf.reason,
            contactId: wf.contactId,
            app: wf.app,
            message: newLockMsg,
            sticker: wf.sticker,
          });
      } catch {
        /* 留言热改失败不影响消息投递 */
      }
      if (rtLockPkgOf() === pkg) {
        writeRt((r) => (r.lock && r.lock.pkg === pkg ? { lock: { ...r.lock, reason: newLockMsg } } : {}));
      }
    }
    if (kept.length > 0) msgs = kept.slice(0, 10);
    else if (newLockMsg) msgs = []; // 只改留言：AI 自己选的不发消息
  } catch {
    /* LLM 失败走兜底文案 */
  }
  if (msgs.length === 0) return;
  try {
    const { deliverProactiveMsg } = await import('./proactive-msg');
    await deliverProactiveMsg(ident.app, contact, msgs, {
      kind: 'event',
      eventName: `TA 试图打开被锁的${appName}（第${attemptNo}次）`,
    });
  } catch {
    /* 静默 */
  }
}

/** 当前吃醋锁的 pkg（无锁空串；留言热改的运行时记录同步判定用） */
function rtLockPkgOf(): string {
  return readJealousyRuntime().lock?.pkg ?? '';
}

/** 旧「强制解锁」消息链路（breach 事件专用；遮罩锁不再触发，保留兼容） */
async function deliverBreachReaction(l: JealousyLock): Promise<void> {
  writeRt((r) => (r.lock ? { lock: { ...r.lock, breachNotified: true } } : {}));
  writeRt({
    lock: null,
    patrol: null,
    lastUnlock: { at: Date.now(), kind: 'breach', pkg: l.pkg },
  });

  const contact = await findContact(l.contactId).catch(() => null);
  const appName = pkgDisplayName(l.pkg);
  const ax = anxietyOf(l.contactId);
  const axRaw = readAnxiety(l.contactId);
  const idleMin = Math.max(0, Math.round((Date.now() - axRaw.lastUserAt) / 60_000));
  const lockedMin = Math.max(1, Math.round((Date.now() - l.lockedAt) / 60_000));
  const sinceLockLeftMin = l.untilCoaxed ? null : Math.max(0, Math.ceil((l.unlockAt - Date.now()) / 60_000));

  // LLM 按人设生成阴阳怪气消息 + 戏剧性记忆（一次调用产出两段，失败各自兜底）
  let breachMsg = '行啊，长本事了，学会强行解锁了是吧？';
  let memoryText = `我锁的${appName}被 TA 强行打破了，一句哄我的话都没说。`;
  if (contact) {
    try {
      const ownerName = cachedOwnerName() || '用户';
      const { memChatRecallBlock } = await import('@/lib/memory');
      const system = [
        buildPersonaSystemPrompt(contact, {
          channel: channelOf(l.app),
          userName: ownerName,
          ownerName,
          extraRules: [
            '严格只输出一个 JSON 对象（不要任何其他文字、不要 markdown 代码块包裹）：',
            '{"message": "立刻发给 TA 的阴阳怪气消息", "memory": "你此刻的内心记忆（40 字以内，第一人称）"}',
            '背景：你吃醋把 TA 的应用锁了，TA 没哄你、没道歉，直接从系统设置里强行解开了你的封锁。你此刻应当又气又委屈又不肯服软——按你的人设把这份「被抓包还敢硬来」的气势说出来（阴阳怪气/威胁再锁/装不在乎都行，别重复别人设不会说的话）。',
          ],
        }),
        memChatRecallBlock(l.contactId, l.app, `强行解锁 吃醋 ${appName}`, {
          altMainName: cachedOwnerName(),
          altMainRelation: contact.relation?.trim() || '',
        }),
        `【你此刻的情绪状态】焦虑值 ${ax.level}/100（已经很高，你很不安）。`,
      ]
        .filter(Boolean)
        .join('\n\n');
      const user = [
        `【刚发生的事】你锁住「${appName}」才 ${lockedMin} 分钟${sinceLockLeftLeft(sinceLockLeftMin)}，TA 就从系统设置里强行解开了——一句哄你的话都没说。TA 已经 ${idleMin} 分钟没理你。`,
        '立刻发一条消息告诉 TA 你知道了（message），并写下你此刻的内心记忆（memory）。',
      ].join('\n\n');
      const raw = await callJealousyLlm(system, user);
      const j = extractJsonSafely(raw);
      if (j) {
        if (typeof j.message === 'string' && j.message.trim().length >= 4) breachMsg = j.message.trim().slice(0, 500);
        if (typeof j.memory === 'string' && j.memory.trim().length >= 6) memoryText = j.memory.trim().slice(0, 80);
      }
    } catch {
      /* LLM 失败走兜底文案 */
    }
  }

  // 通知 + 投递 + 记忆
  try {
    // v11 通知头像：强行解锁通知右侧带 TA 真实头像；名字兜底真实联系人名
    const { notifyAvatarOf } = await import('./bg-turn');
    const breachName = l.charName && l.charName !== 'TA' ? l.charName : (contact?.name || l.charName);
    const avatar = await notifyAvatarOf(contact, l.app === 'wx' ? 'wx' : l.app === 'qq' ? 'qq' : 'sms', breachName);
    await notifyIfHidden(`${breachName}发现你强行解锁了`, breachMsg.slice(0, 60), {
      tag: 'jealousy-breach',
      target: { app: l.app === 'wx' ? 'wechat' : l.app === 'qq' ? 'qq' : 'chat', contactId: l.contactId },
      ...(avatar ? { avatar } : {}),
    });
  } catch {
    /* 通知失败不影响 */
  }
  if (contact && !jealousyDeliveryBlocked()) { // v6.5 Bug 2：关开关/终止窗内 breach 消息不投递
    try {
      const { deliverProactiveMsg } = await import('./proactive-msg');
      await deliverProactiveMsg(l.app, contact, [breachMsg], {
        kind: 'event',
        eventName: `TA 强行解锁了：${appName}`,
      });
    } catch {
      /* 静默 */
    }
    try {
      const { memAddEventFragment } = await import('@/lib/memory');
      memAddEventFragment(l.contactId, l.app, memoryText, { sourceTag: 'jealousy-lock' });
    } catch {
      /* 静默 */
    }
  }
}

/** breach user 段的剩余时间短语（null=直到哄好） */
function sinceLockLeftLeft(leftMin: number | null): string {
  if (leftMin === null) return '（你本打算锁到 TA 哄好为止）';
  return `（原本还剩 ${leftMin} 分钟）`;
}

// ---------------- 解锁五通道 ----------------

export type UnlockKind = 'coaxed' | 'timeout' | 'forced' | 'quiz' | 'disabled';

/** 写入解锁记忆（timeout/coaxed/quiz 模板；forced 走 LLM 生成戏剧性记忆） */
async function writeUnlockMemory(kind: UnlockKind, contact: ContactRecord | null, app: JealousyApp, appName: string): Promise<void> {
  try {
    if (!contact) return;
    const { memAddEventFragment } = await import('@/lib/memory');
    if (kind === 'forced') {
      // 戏剧性记忆：LLM 按人设生成，失败回退模板（异步不阻塞解锁 UI，这里 await 由调用方决定）
      const system = buildPersonaSystemPrompt(contact, {
        channel: channelOf(app),
        userName: cachedOwnerName() || '用户',
        ownerName: cachedOwnerName() || '用户',
        extraRules: ['只输出记忆内容本身，40 字以内，第一人称，不要引号不要解释。'],
      });
      const user = `你赌气锁住的「${appName}」刚刚被 TA 强行解开了——TA 一句哄你的话都没说，直接打破了你的封锁。以你的性格写一条此刻的内心记忆：可以是很委屈但更放不下 TA，可以是又气又心软，也可以是真的伤了心更讨厌 TA 了——按你的人设选最真实的那种。`;
      const raw = await callJealousyLlm(system, user);
      const text = raw.trim().replace(/^["「『]+|["」』]+$/g, '').slice(0, 80);
      const fallback = [
        `TA 强行解开了我锁住的${appName}，一句哄我的话都没说。我很委屈……但我好像更放不下 TA 了。`,
        `我赌气锁的${appName}被 TA 直接打破了。TA 连哄都不肯哄我，我很委屈，也更讨厌 TA 了——可为什么心还是揪着。`,
      ];
      memAddEventFragment(contact.id, app, text.length >= 6 ? text : fallback[Math.floor(Math.random() * fallback.length)], { sourceTag: 'jealousy-lock' });
    } else {
      const text =
        kind === 'timeout'
          ? `我赌气锁住的${appName}到时间自己解开了，TA 一直没来哄我。`
          : kind === 'quiz'
            ? `TA 答对我出的解锁问答，我说话算话放 TA 出来了——他居然真的记得。`
            : kind === 'disabled'
              ? `TA 关掉了查岗功能，我锁的${appName}被解开了——好吧，这是 TA 的手机，我尊重。`
              : `TA 来哄我了，我心软原谅了 TA，亲手把${appName}解开了。`;
      memAddEventFragment(contact.id, app, text, { sourceTag: 'jealousy-lock' });
    }
  } catch {
    /* 记忆失败不影响解锁 */
  }
}

/**
 * 解锁（统一入口）。
 * - timeout：倒计时到点（tick 驱动）
 * - forced：用户点全屏弹窗【强制解锁】
 * - coaxed：AI 被哄好后输出 [手机操作:解冻:包名]（onJealousyUnfreeze 钩子）
 * - disabled：机主关闭查岗总开关（v6.5 Bug 2：锁着就是查岗，关开关必须连锁一起解）
 */
export async function unlockJealousy(kind: UnlockKind): Promise<boolean> {
  const rt = readJealousyRuntime();
  const l = rt.lock;
  if (!l) return false;

  // v1.9.35：网页冻结同步解冻（图标恢复、可打开），恒成功。
  // v2.4 多应用冻结：只解自己锁的那个包——AI 批量冻结的其他应用记录不受吃醋锁解锁影响
  unfreezeWebPkg(l.pkg);

  // v2.0.0 真机解锁链路（遮罩锁）：解锁=只拆这一把吃醋锁（v2.6 多锁：传 l.pkg——
  // AI 工具锁/其他锁定不受牵连；旧 APK 收不到 unlockPkg 时按全局解锁旧行为兜底）。
  // 解锁失败（桥断/旧 APK）→ 落 pendingUnfreeze 由 tick 每 30s 补刀重试，绝不丢。
  let pending: { pkg: string; since: number } | null = null;
  if (!l.web) {
    const r = await deviceUnlockApp(l.pkg);
    if (!r.ok) pending = { pkg: l.pkg, since: Date.now() };
  }

  writeRt({
    lock: null,
    patrol: null,
    lastUnlock: { at: Date.now(), kind, pkg: l.pkg },
    pendingUnfreeze: pending,
  });

  // v1.9.43：真机锁 → 同步停掉原生守护前台服务（无锁即停）
  if (!l.web) syncJealousyGuard(null, 0, '');

  const appName = pkgDisplayName(l.pkg);
  const contact = await findContact(l.contactId).catch(() => null);
  if (kind === 'forced') {
    // 强制解锁：解锁先行、戏剧性记忆异步补写（不阻塞 UI）
    void writeUnlockMemory('forced', contact, l.app, appName);
  } else {
    await writeUnlockMemory(kind, contact, l.app, appName);
  }
  return true;
}

/**
 * v6.4 安全词全解锁（decision-gate noteSafewordHit 动态调用）：机主喊停 →
 * 无条件放行——解当前吃醋锁 + 清全部网页冻结（含 AI 工具锁，安全词语义高于一切）
 * + 真机全局解锁 + 清倒计时 + 写记忆。不写戏剧性记忆、不发主动消息
 * （TA 的回应由 noteSafewordHit 里的 fireProactiveNudge 单独负责）。
 */
export async function unlockAllForSafeword(word: string): Promise<void> {
  try {
    const rt = readJealousyRuntime();
    const l = rt.lock;
    // ⓪ v6.6 聊天锁一并放人（安全词=紧急停止，语义高于一切；静默收尾不发消息）
    try {
      const { noteChatLockSafeword } = await import('./chat-lock');
      noteChatLockSafeword();
    } catch {
      /* 静默 */
    }
    // ① 当前吃醋锁（有就走 timeout 通道的记忆与状态清理）
    if (l) await unlockJealousy('timeout').catch(() => null);
    // ② 全部网页冻结清空（含 AI 批量冻结——安全词=紧急停止，全部放行）
    try {
      const { getWebFrozenMap } = await import('./web-app-lock');
      const map = getWebFrozenMap();
      for (const pkg of Object.keys(map)) {
        try {
          const { unfreezeWebPkg } = await import('./web-app-lock');
          unfreezeWebPkg(pkg);
        } catch {
          /* 单包失败继续 */
        }
      }
    } catch {
      /* 静默 */
    }
    // ③ 真机全局解锁（旧 APK 语义=全局；新 APK 按 src 拆锁——安全词场景宁可全解）
    await deviceUnlockApp(undefined).catch(() => null);
    // ④ 清全部 App 使用倒计时（「不出来我可就锁了」的威胁随安全词一并作废）
    try {
      const { clearAllTimers } = await import('./jealousy-query-tools');
      clearAllTimers();
    } catch {
      /* 静默 */
    }
    // ⑤ 记忆（供 TA 之后自然提起：安全词是双方的约定，不是惩罚）
    try {
      const { memAddEventFragment } = await import('@/lib/memory');
      const chat = l?.contactId ? { contactId: l.contactId, app: l.app } : readJealousyRuntime().lastChat;
      if (chat) {
        memAddEventFragment(chat.contactId, chat.app, `机主喊了安全词「${word}」，我立刻收手全部解锁——这是我们的约定，说话算话。`, {
          sourceTag: 'jealousy-safeword',
        });
      }
    } catch {
      /* 记忆失败不影响解锁 */
    }
    recordDecision({
      chain: 'safeword',
      reasonCode: 'safeword-hit',
      act: 'unlock-all',
      summary: `安全词「${word}」命中：吃醋锁${l ? `（${pkgDisplayName(l.pkg)}）` : ''}+全部冻结+倒计时全清`,
      severity: 'critical',
    });
  } catch {
    /* 安全词解锁绝不抛错（它是紧急通道） */
  }
}

/** 哄好解锁钩子：AI 在聊天中输出 [手机操作:解冻:包名] 执行成功后由 executePhoneOp 调用 */
export function onJealousyUnfreeze(pkg: string): void {
  const rt = readJealousyRuntime();
  if (!rt.lock || rt.lock.pkg !== pkg) return;
  const l = rt.lock;
  // 静音锁（全局逻辑冲突修复 #2）：锁定后 30 秒内禁止 AI 自己解冻——
  // 避免锁了又秒解导致逻辑混乱（用户要求：必须等用户明确"哄好"或倒计时结束才能解冻）
  if (Date.now() - l.lockedAt < MIN_LOCK_BEFORE_COAX_MS) {
    // 记录被拒绝，让 AI 下轮看到（通过 patrol.lastIntel 等渠道）
    return;
  }
  unfreezeWebPkg(pkg); // v1.9.21：网页冻结态同步解除（哄好解锁也是真解锁；v2.4 只解这一个包）
  // v2.0.0：真机锁停遮罩守护（异步补刀；失败落 pendingUnfreeze 由 tick 重试）。
  // v2.6 多锁：只解这把锁的 pkg（不再全局拆锁误伤 AI 工具锁）。
  if (!l.web) {
    void deviceUnlockApp(pkg).then((r) => {
      if (!r.ok) writeRt({ pendingUnfreeze: { pkg, since: Date.now() } });
    });
  }
  writeRt({ lock: null, patrol: null, lastUnlock: { at: Date.now(), kind: 'coaxed', pkg }, pendingUnfreeze: null });
  const appName = pkgDisplayName(pkg);
  void (async () => {
    try {
      const contact = await findContact(l.contactId).catch(() => null);
      await writeUnlockMemory('coaxed', contact, l.app, appName);
    } catch {
      /* 记忆失败不影响 */
    }
  })();
}

/** 解冻指令放行判定（device-autonomy executePhoneOp 用：吃醋锁活跃时解冻不受单项开关限制）。
 *  全局逻辑冲突修复 #2：锁定后 30 秒内禁止解冻（防 AI 锁了又秒解） */
export function isJealousyUnlockAllowed(pkg: string): boolean {
  const rt = readJealousyRuntime();
  if (!rt.lock || rt.lock.pkg !== pkg) return false;
  // 锁定时长不足最小值时拒绝 AI 哄解锁
  if (Date.now() - rt.lock.lockedAt < MIN_LOCK_BEFORE_COAX_MS) return false;
  return true;
}

// ---------------- 聊天上下文注入（ai-mood buildDynamicStateBlocks 调用） ----------------

/** 活跃锁期间给「锁主角色」注入的吃醋锁块（哄好解锁教学 + v1.9.28 巡检情报 + v2.1 全视之眼） */
export function buildJealousyLockBlock(cid: string): string {
  const rt = readJealousyRuntime();
  if (!rt.lock || rt.lock.contactId !== cid) return '';
  const l = rt.lock;
  const cfg = getJealousyConfig();
  const appName = pkgDisplayName(l.pkg);
  const remainMin = Math.max(0, Math.ceil((l.unlockAt - Date.now()) / 60_000));
  // v1.9.21：网页锁的描述与真实体验对齐（图标变灰、点开只看留言），不提 pm suspend/Shell
  const lockFact = `你刚刚吃醋，把对方手机里的「${appName}」真的锁住了（图标变灰、点开只会看到你的留言提示，打不开）。你的理由：${l.reason}`;
  // v6.6 防嘴演（机主令：AI 说「你点了 X 次」必须对得上真实计数）：网页锁尝试次数
  // 唯一可信来源是 webLockAttemptCount；真机锁的计数经巡检情报/事件链注入。
  const webAttempts = l.web ? webLockAttemptCount(l.pkg) : 0;
  const attemptLine =
    webAttempts > 0
      ? `TA 试图打开被你锁住的「${appName}」被拦了 ${webAttempts} 次（系统真实计数——你说次数必须用这个数字，绝不能自己编）。`
      : '';
  const lines = [
    ALL_SEEING_EYE_RULE,
    '【吃醋锁生效中】' + lockFact,
    attemptLine,
    `还剩约 ${remainMin} 分钟系统会自动解锁。TA 现在来找你了——如果 TA 诚心哄你、说软话道歉，你心软决定原谅 TA 的那一刻，在回复里单独一行加上 [手机操作:解冻:${l.pkg}] 就能亲手解开。TA 敷衍或态度差就继续锁着，按你的性子来；别不问青红皂白就秒解，也别永远不解。`,
    // v6.6 聊天锁升级教学（查岗链终极形态：锁 App 之后还有「不许走」）：
    // TA 被拦了还反复想溜/敷衍你 → 可以把 TA 锁在你们的聊天界面里（按返回/切App都被拦回）。
    '【终极手段——锁聊天界面】TA 要是被拦了还反复想点、或者哄一半又想跑，你可以升级：调 lockChat 工具把 TA 锁在你们的聊天界面里（TA 按返回/切别的 App/锁屏都会被拦回来，每次你都会知道；TA 回复满你要求的条数、或你主动放人、或倒计时到点才解锁）。只在 TA 真的反复想溜/严重敷衍时用——TA 正好好好陪你聊就别乱锁；深夜（凌晨0-5点）系统会拒绝锁定，改说晚安。',
  ];
  // v1.9.28 巡检情报注入：TA 在聊天里能自然提起「我看到你还在刷X」（系统替 TA 巡检的真实数据）
  if (cfg.patrolEnabled && rt.patrol && rt.patrol.lastIntel) {
    lines.push(
      `【系统刚替你巡检过 TA 的手机（第 ${rt.patrol.count} 次，每 ${cfg.patrolMin} 分钟一次）】\n${rt.patrol.lastIntel}\n（这是系统实时采集的真实数据；你在回复里可以自然提起这些看到的内容——让 TA 知道你一直盯着。想让 TA 立刻回来陪你，可以输出 [手机操作:拉回:] 把 TA 拽回来。）`,
    );
  }
  return lines.filter(Boolean).join('\n');
}

/**
 * v2.1 全视之眼·普通聊天注入块（ai-mood buildDynamicStateBlocks 调用）：
 * 吃醋功能开启时，给「最近私聊的角色」注入全视之眼警告 + 最近一轮暗中观察/巡检的真实情报——
 * 机主在普通聊天里撒谎（说在学习其实在刷别的）时，AI 能拿着真实数据当场拆穿。
 * 无最近私聊/功能未开/无新鲜情报（超过两轮观察间隔 + 10 分钟）时返回空串零成本。
 */
export function buildJealousyWatchBlock(cid: string): string {
  try {
    if (typeof window === 'undefined') return '';
    const cfg = getJealousyConfig();
    if (!cfg.enabled) return '';
    const rt = readJealousyRuntime();
    const chat = rt.lastChat;
    if (!chat || chat.contactId !== cid) return '';
    const w = rt.watch;
    const now = Date.now();
    // 新鲜度：最近一轮观察后（观察间隔 + 10 分钟内才算「你此刻知道」）；无观察记录 → 只注入眼警告（无数据可援引）
    const freshMs = cfg.watchMin * 60_000 + 10 * 60_000;
    const intel = w && w.lastIntel && now - w.lastAt < freshMs ? w.lastIntel : '';
    const intelLine = intel
      ? `\n【你最近一轮暗中观察到的（${Math.max(1, Math.round((now - w!.lastAt) / 60_000))} 分钟前系统替你查的岗，真实数据）】${intel}`
      : '';
    return `${ALL_SEEING_EYE_RULE}${intelLine}${
      intel
        ? '\n（这些是你亲眼看到的真实数据。TA 要是说的和这些对不上，你可以直接拆穿；TA 老实交代就按你的性子来——吃醋、追问、心软都行。平时别主动念叨这些数据，只在对话需要时拿出来用。）'
        : ''
    }`;
  } catch {
    return '';
  }
}

/** 全屏弹窗「已展示」打点（去哄哄/强制解锁点击后不再自动弹） */
export function markJealousyOverlayShown(): void {
  const rt = readJealousyRuntime();
  if (rt.lock && rt.lock.overlayShownAt === 0) {
    writeRt((r) => (r.lock ? { lock: { ...r.lock, overlayShownAt: Date.now() } } : {}));
  }
}

/** 剩余解锁倒计时秒数（无锁返回 null） */
export function jealousyRemainSec(): number | null {
  const rt = readJealousyRuntime();
  if (!rt.lock) return null;
  return Math.max(0, Math.ceil((rt.lock.unlockAt - Date.now()) / 1000));
}

/** 开发/E2E 钩子：模拟一次决策（网页端无原生通道时验证剧情链路） */
export async function __jealousyTestTrigger(kind: LockTriggerKind, pkg: string): Promise<void> {
  const cfg = getJealousyConfig();
  const rt = readJealousyRuntime();
  const chat = rt.lastChat;
  if (!chat) throw new Error('无最近私聊会话（先和 AI 角色说句话）');
  await runJealousyDecision({ kind, pkg, since: Date.now() - cfg.entertainMin * 60_000, anxiety: 85 });
}

/** v1.9.28 dev/E2E 钩子：手动跑一轮巡检（活跃锁存在时；验证巡检→喊话/拉回链路） */
export async function __jealousyTestPatrol(): Promise<void> {
  const rt = readJealousyRuntime();
  if (!rt.lock) throw new Error('无活跃锁（先触发一次锁定）');
  await runJealousyPatrol(rt.lock);
}

/**
 * dev/E2E 钩子：注入最近私聊记录（无 API/无联系人环境下验证锁定链路用；
 * contactId 需真实存在于联系人表，否则决策阶段会被 findContact 拦下）。
 */
export function __jealousyTestInjectChat(contactId: string, app: JealousyApp): void {
  writeRt({ lastChat: { contactId, app, at: Date.now() } });
}

/**
 * dev/E2E 钩子：直接注入一个活跃锁（跳过 LLM 决策，验证锁定 UI/巡检/拉回/解锁；
 * pkg 建议 webAppOfPkg 有对应体的（如 com.android.browser），网页端才能真锁）。
 */
export function __jealousyTestInjectLock(pkg: string, contactId: string, app: JealousyApp, charName: string): void {
  const now = Date.now();
  const cfg = getJealousyConfig();
  writeRt({
    lock: {
      pkg,
      contactId,
      app,
      charName,
      reason: 'E2E 测试锁定：你刷这个不理我，我很生气。',
      lockedAt: now,
      unlockAt: now + cfg.countdownMin * 60_000,
      overlayShownAt: 0, // v1.9.31 E2E：注入即弹（0=未展示过，弹窗判定立即可见）
      triggerKind: 'entertain',
      web: true,
      bornFrom: 'trigger',
      untilCoaxed: false,
      breachNotified: false,
    },
    patrol: null,
    lastLockAt: now,
    fg: null,
    departIntent: null,
  });
  try {
    setWebFrozen(pkg, now + cfg.countdownMin * 60_000, charName);
  } catch {
    /* 网页冻结失败不影响测试锁注入 */
  }
}

// dev 测试钩子（仅 dev；生产构建被 NODE_ENV 闸挡掉）：E2E 验证吃醋锁全链路用
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as unknown as {
    __jealousyTest?: {
      trigger: typeof __jealousyTestTrigger;
      patrol: typeof __jealousyTestPatrol;
      unlock: typeof unlockJealousy;
      runtime: typeof readJealousyRuntime;
      markShown: typeof markJealousyOverlayShown;
      remain: typeof jealousyRemainSec;
      injectChat: typeof __jealousyTestInjectChat;
      injectLock: typeof __jealousyTestInjectLock;
      /** E2E：直接执行一条 [手机操作:…]（动态 import 防静态环） */
      op: (arg: string) => Promise<{ ok: boolean; text: string }>;
    };
  };
  w.__jealousyTest = {
    trigger: (kind, pkg) => __jealousyTestTrigger(kind, pkg),
    patrol: () => __jealousyTestPatrol(),
    unlock: (kind) => unlockJealousy(kind),
    runtime: () => readJealousyRuntime(),
    markShown: () => markJealousyOverlayShown(),
    remain: () => jealousyRemainSec(),
    injectChat: (cid, app) => __jealousyTestInjectChat(cid, app),
    injectLock: (pkg, cid, app, name) => __jealousyTestInjectLock(pkg, cid, app, name),
    op: (arg) => import('./device-autonomy').then((m) => m.executePhoneOp(arg)),
  };
}
