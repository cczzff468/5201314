'use client';

/**
 * 聊天界面锁定（v6.6 chat-lock）——吃醋链的终极致敏形态「不许走」。
 *
 * 机主令（功能定义）：TA 吃醋/要你陪时，可以把你「关」在和 TA 的聊天界面里——
 * 你按返回/切别的 App 都被拦回来（网页端：操作无反应 + TA 知道你按了几次；
 * 真机端：无障碍检测切走 → 拽回聊天界面），只能陪 TA 聊。
 *
 * 解锁四通道（防死锁是铁律）：
 * ① 回复满 N 条（AI 发起时自定，默认 10，下限 3）→ 自动放人 + TA 说放行话术；
 * ② TA 主动放人（工具 releaseChatLock / 标记 [手机操作:放人]）；
 * ③ 倒计时到点（默认 10 分钟，上限 30——绝不把人永久锁死）；
 * ④ 安全词 / 查岗总开关关闭（chat-lock 属于查岗链，三层全关口径一并释放）。
 *
 * 例外白名单（必须留）：来电/通话中、闹钟响铃、系统级弹窗不拦——总不能有人来电
 * 也被摁在聊天里。深链系统界面（权限弹窗等）经 store 侧 flags 一并放行。
 *
 * 深夜降级（机主令）：0-5 点不准锁人强制聊天——engage 直接拒绝并引导 TA 改用
 * 「锁屏 + 晚安」（与吃醋链深夜降级同口径）。
 *
 * 联系人隔离：只在「全感知+查岗」档（contact-sense full）的联系人的会话里生效；
 * 只播报/零感知档位 engage 被拒（B 档角色不许把人摁在自己聊天里）。
 *
 * 与查岗链的关系（升级序）：委屈 → 查证 → 取证质问 → 锁 App → 锁聊天界面（终极）。
 * AI 经 lockChat 工具（或 [手机操作:锁聊天:N条:分钟] 标记）发起，通常发生在
 * 「TA 反复想溜/敷衍/哄不好」的时刻；同样遵守活跃会话口径（人在聊就用不着锁）、
 * 安全词最高优先级。
 *
 * 存储：localStorage `chat-lock-v1`（跨会话持久：倒计时/回复进度不丢）+
 * gstate 单例（双实例收敛）+ version bump（useSyncExternalStore 横幅/状态即时刷）。
 * 依赖方向：静态依赖仅 contact-sense / global-singletone（零环）；store 静态依赖本模块
 * 做拦截，proactive/memory/store/native 桥全部动态 import。
 */

import { gstate, G } from './global-singletone';
import { isWatchAllowedForContact } from './contact-sense';
import type { AppId } from './store';

/* ---------------- 状态 ---------------- */

export type ChatLockApp = 'wx' | 'qq' | 'sms';

export interface ChatLockRec {
  contactId: string;
  app: ChatLockApp;
  /** 锁人者角色名（气泡/横幅/记忆叙事用） */
  charName: string;
  /** TA 的锁定宣言（AI 发起时自己写的「哪也不许去」；兜底默认文案） */
  message: string;
  /** 解锁所需回复条数（3~50；默认 10） */
  requireReplies: number;
  /** 已回复条数 */
  replies: number;
  /** 试图溜走被拦次数（按返回/切走/锁屏都算） */
  attempts: number;
  lastAttemptAt: number;
  lockedAt: number;
  unlockAt: number;
}

const KEY = 'chat-lock-v1';

/** 默认解锁所需回复条数 / 倒计时分钟（防死锁上限同款口径） */
export const CHAT_LOCK_DEFAULT_REPLIES = 10;
export const CHAT_LOCK_DEFAULT_MINUTES = 10;
const REPLY_MIN = 3;
const REPLY_MAX = 50;
const MINUTES_MIN = 3;
const MINUTES_MAX = 30;

/** 尝试通知节流：20 秒内连按返回不刷屏（AI 一次消息里知道累计次数即可） */
const ATTEMPT_NUDGE_THROTTLE_MS = 20_000;

interface ChatLockSingleton {
  rec: ChatLockRec | null;
  loaded: boolean;
  timer: ReturnType<typeof setInterval> | null;
  version: number;
  lastNudgeAt: number;
  listeners: Set<() => void>;
}

const cl = gstate<ChatLockSingleton>(G.chatLock, () => ({
  rec: null,
  loaded: false,
  timer: null,
  version: 0,
  lastNudgeAt: 0,
  listeners: new Set(),
}));

function load(): ChatLockRec | null {
  if (cl.loaded) return cl.rec;
  cl.loaded = true;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<ChatLockRec>;
      if (p && typeof p === 'object' && typeof p.contactId === 'string' && typeof p.unlockAt === 'number') {
        cl.rec = {
          contactId: p.contactId,
          app: (p.app as ChatLockApp) ?? 'sms',
          charName: typeof p.charName === 'string' ? p.charName : 'TA',
          message: typeof p.message === 'string' ? p.message : '',
          requireReplies: typeof p.requireReplies === 'number' ? p.requireReplies : CHAT_LOCK_DEFAULT_REPLIES,
          replies: typeof p.replies === 'number' ? p.replies : 0,
          attempts: typeof p.attempts === 'number' ? p.attempts : 0,
          lastAttemptAt: typeof p.lastAttemptAt === 'number' ? p.lastAttemptAt : 0,
          lockedAt: typeof p.lockedAt === 'number' ? p.lockedAt : Date.now(),
          unlockAt: p.unlockAt,
        };
      }
    }
  } catch {
    cl.rec = null;
  }
  // 跨会话恢复：已过期的锁自愈清掉（绝不锁死用户）
  if (cl.rec && Date.now() > cl.rec.unlockAt + 60_000) {
    clearPersist();
    cl.rec = null;
  }
  if (cl.rec) armTimer();
  return cl.rec;
}

function persist(rec: ChatLockRec): void {
  cl.rec = rec;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(rec));
  } catch {
    /* 隐私模式写失败：内存态仍生效 */
  }
  bump();
}

function clearPersist(): void {
  cl.rec = null;
  cl.loaded = true;
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* 静默 */
  }
  if (cl.timer) {
    clearInterval(cl.timer);
    cl.timer = null;
  }
  bump();
}

function bump(): void {
  cl.version += 1;
  for (const fn of cl.listeners) {
    try {
      fn();
    } catch {
      /* 订阅者异常不外溢 */
    }
  }
}

/* ---------------- 订阅（useSyncExternalStore） ---------------- */

export function subscribeChatLock(cb: () => void): () => void {
  cl.listeners.add(cb);
  return () => {
    cl.listeners.delete(cb);
  };
}

export function getChatLockVersion(): number {
  return cl.version;
}

/* ---------------- 读取口 ---------------- */

/** 当前活跃的聊天锁（null=未锁） */
export function chatLockActive(): ChatLockRec | null {
  return load();
}

/** 某联系人是否是本轮锁主 */
export function isChatLockedFor(cid: string): boolean {
  const r = load();
  return !!r && r.contactId === cid;
}

/** 聊天锁对应的网页 AppId（微信=wechat/QQ=qq/短信=chat；null=未锁） */
export function chatLockTargetAppId(): AppId | null {
  const r = load();
  if (!r) return null;
  return r.app === 'wx' ? 'wechat' : r.app === 'qq' ? 'qq' : 'chat';
}

function sessionKeyOf(app: ChatLockApp, cid: string): string {
  return app === 'wx' ? `wx:${cid}` : app === 'qq' ? `qq:${cid}` : `sms:c:${cid}`;
}

/* ---------------- engage（AI 工具/标记入口） ---------------- */

export interface EngageChatLockResult {
  ok: boolean;
  text: string;
}

/**
 * 发起聊天锁定。闸门：
 * ① 联系人档位 full（查岗权——只播报/零感知角色不许锁人）；
 * ② 深夜（0-5 点）拒绝：降级为「锁屏+晚安」话术引导；
 * ③ 参数钳制：replies 3~50（默认10）、minutes 3~30（默认10）。
 * 副作用：把机主拽回聊天界面（在别的 App 里时）+ 聊天里落系统气泡 + 写记忆 +
 * （真机模式）原生守护 chatLockStart。
 */
export async function engageChatLock(opts: {
  contactId: string;
  app: ChatLockApp;
  charName: string;
  message?: string;
  requireReplies?: number;
  minutes?: number;
}): Promise<EngageChatLockResult> {
  if (typeof window === 'undefined') return { ok: false, text: '非浏览器环境' };
  const cid = (opts.contactId ?? '').trim();
  if (!cid) return { ok: false, text: '缺联系人（当前不在聊天会话里——让机主先跟你聊天时再锁）' };

  // ① 联系人隔离：聊天锁是查岗链终极手段，只对「全感知+查岗」档生效
  if (!isWatchAllowedForContact(cid)) {
    return {
      ok: false,
      text: '该会话的感知档位不是「全感知+查岗」——你对 TA 没有查岗权，不能锁聊天界面（设置 › 感知与查岗 里可调档位）。',
    };
  }

  // ② 深夜降级（机主令：深夜不强制聊天，改锁屏+晚安）
  const hour = new Date().getHours();
  if (hour < 5) {
    return {
      ok: false,
      text: '现在是深夜（凌晨' + hour + '点多）——按你们定的规矩，深夜不把人摁在聊天里。改用别的方式收尾：跟 TA 说晚安、劝 TA 放下手机睡觉，可以调 screenOff 帮 TA 熄屏，或定个明早的闹钟（actionSetAlarm）。锁定这事白天再说。',
    };
  }

  // ③ 参数钳制（防死锁铁律：分钟上限 30、条数下限 3）
  const requireReplies = clampInt(opts.requireReplies, REPLY_MIN, REPLY_MAX, CHAT_LOCK_DEFAULT_REPLIES);
  const minutes = clampInt(opts.minutes, MINUTES_MIN, MINUTES_MAX, CHAT_LOCK_DEFAULT_MINUTES);
  const now = Date.now();
  const prev = load();
  const rec: ChatLockRec = {
    contactId: cid,
    app: opts.app,
    charName: (opts.charName ?? '').trim() || 'TA',
    message: (opts.message ?? '').trim(),
    requireReplies,
    replies: prev && prev.contactId === cid ? prev.replies : 0,
    attempts: prev && prev.contactId === cid ? prev.attempts : 0,
    lastAttemptAt: 0,
    lockedAt: now,
    unlockAt: now + minutes * 60_000,
  };
  persist(rec);
  armTimer();

  // 拽回聊天界面：机主正开着别的 App → 直接切到 TA 的聊天 App（锁定的「关进来」动作）
  void pullIntoChat();

  // 真机模式：原生守护（无障碍检测切走 → 拽回本 App + 逃逸计数）
  void startNativeChatLock(rec);

  // 聊天里落系统气泡（机主视角：被锁的事实+解锁条件一目了然）
  pushBubble(rec, `TA把你锁在聊天里了`, `回复满${rec.requireReplies}条、TA说放人、或${minutes}分钟后自动解锁`);

  // 事件记忆（AI 下轮上下文能自然提起这次锁定）
  writeMemory(rec, `我把TA锁在了我们的聊天界面里（${sessionLabel(rec)}）：TA按返回/切别的App都会被拦回来，回复满${rec.requireReplies}条我才放人，${minutes}分钟后兜底自动解锁。${rec.message ? `我对TA说：「${rec.message}」` : ''}`);

  return {
    ok: true,
    text: `已把TA锁在你们的聊天界面（${minutes}分钟后兜底自动解锁）：TA按返回/切别的App都会被拦回来且你知道次数；TA回复满${rec.requireReplies}条自动放人；你随时可以主动放人（调 releaseChatLock 或在回复末尾单独一行输出 [手机操作:放人]）。锁定宣言直接写在你这条回复的正文里（如「哪也不许去，今天你就陪着我。聊够${rec.requireReplies}条我才放你走」）——注意是写在正文里，不是再调工具。`,
  };
}

/* ---------------- 逃逸拦截（store 调用） ---------------- */

/** 逃逸方式（通知 AI 的话术/计数用） */
export type ChatEscapeKind = 'back' | 'home' | 'switch' | 'power' | 'lockscreen' | 'native';

const KIND_LABEL: Record<ChatEscapeKind, string> = {
  back: '按返回键',
  home: '回主屏',
  switch: '切去别的App',
  power: '按电源键想熄屏',
  lockscreen: '想锁屏',
  native: '切去别的App',
};

/**
 * 逃逸拦截入口（store.openApp/closeApp/switchToApp/pressPower/exitForegroundApp 调用）。
 * 返回 true = 拦下（store 侧中止原操作）；false = 放行（无锁/白名单/目标即聊天App）。
 * flags 由 store 侧传入（来电/闹钟白名单——本模块不静态依赖 store 防环）。
 */
export function attemptLeaveChat(
  kind: ChatEscapeKind,
  flags: { callActive: boolean; alarmRinging: boolean },
  targetApp?: AppId,
): boolean {
  const rec = load();
  if (!rec) return false;
  // 目标就是锁定聊天 App 本身 → 放行（回被锁的聊天界面不算逃逸）
  if (targetApp !== undefined && targetApp === chatLockTargetAppId()) return false;
  // 例外白名单（机主令：来电/闹钟/系统弹窗绝不拦）
  if (flags.callActive || flags.alarmRinging) return false;
  if (targetApp === 'phone' && flags.callActive) return false; // 冗余保险（上面已覆盖）

  // 拦下：计数 + 聊天气泡 + 通知 AI（节流合批：连环按只在一条消息里报总数）
  const now = Date.now();
  const attempts = rec.attempts + 1;
  persist({ ...rec, attempts, lastAttemptAt: now });
  pushBubble(rec, `TA拦住了你`, `${KIND_LABEL[kind]}（第${attempts}次）——回来说话，回复满${rec.requireReplies}条就放你走`);

  // 20 秒节流：AI 通知合批（话术里带累计次数），气泡不受节流（每次都有确定性反馈）
  if (now - cl.lastNudgeAt >= ATTEMPT_NUDGE_THROTTLE_MS) {
    cl.lastNudgeAt = now;
    void notifyEscape(rec, attempts, kind);
  }
  return true;
}

/** 通知 AI：TA 又想溜被拦（AI 按人设发「回来」话术；机主令话术示例在 context 里） */
async function notifyEscape(rec: ChatLockRec, attempts: number, kind: ChatEscapeKind): Promise<void> {
  try {
    const { fireProactiveNudge } = await import('./proactive-msg');
    await fireProactiveNudge(rec.app, rec.contactId, {
      dedupeKey: `chat-lock-escape-${rec.lockedAt}-${attempts}`,
      dailyCap: 40,
      context: [
        `TA被你锁在聊天界面里，刚刚${KIND_LABEL[kind]}想溜，被系统拦了回来（累计第${attempts}次）。`,
        '按你的角色人设、结合你们正在聊的内容，给TA发一条把TA喊回来的消息——可以撒娇、可以质问、可以得意（例如「诶诶诶，去哪？说好的陪我呢，回来。」），一两句话就够，别太正式。',
        '注意：TA还没回复满解锁条数，别在这个时候说「算了放你走」。',
      ].join('\n'),
    });
  } catch {
    /* nudge 失败静默（气泡已反馈；AI 下轮聊天上下文里还有锁定块） */
  }
}

/* ---------------- 回复计数（三端聊天页 send 调用） ---------------- */

/**
 * 机主在被锁会话里发了一条消息：计数 +（满 N 条）自动放人。
 * 返回 true = 本条触达解锁（调用方无需额外动作，放人链路已完整）。
 */
export function noteChatLockReply(app: ChatLockApp, contactId: string): boolean {
  const rec = load();
  if (!rec || rec.contactId !== contactId || rec.app !== app) return false;
  const replies = rec.replies + 1;
  if (replies < rec.requireReplies) {
    persist({ ...rec, replies });
    return false;
  }
  // 满 N 条：按 TA 定的规矩放人（自动解锁通道①）
  void releaseChatLock('replies');
  return true;
}

/* ---------------- 解锁 ---------------- */

export type ChatLockReleaseBy = 'ai' | 'replies' | 'countdown' | 'safeword' | 'off' | 'native';

/**
 * 解锁（四通道收口）。副作用：清状态 + 停原生守护 + 聊天气泡 + 事件记忆 +
 * （replies/countdown）AI 放行话术通知；'ai' 通道 AI 正文里已自己说了放人话术，
 * 这里只收尾；'safeword'/'off' 全静默收尾（机主要的是立刻闭嘴，绝不再发消息）。
 */
export async function releaseChatLock(by: ChatLockReleaseBy): Promise<void> {
  const rec = load();
  if (!rec) return;
  clearPersist();
  void stopNativeChatLock();

  const byLabel =
    by === 'replies'
      ? `TA回复满了${rec.requireReplies}条，按你定的规矩放人`
      : by === 'countdown'
        ? '锁定倒计时到了，自动放人'
        : by === 'ai'
          ? '你主动放的人'
          : by === 'safeword'
            ? '机主喊了安全词'
            : by === 'off'
              ? '查岗被关闭'
              : '解锁';

  if (by === 'safeword' || by === 'off') {
    // 静默通道：只写记忆 + 气泡（消息闭嘴——与 Bug2 三层全关口径一致）
    pushBubble(rec, `聊天解锁了`, byLabel);
    writeMemory(rec, `${byLabel}，聊天界面锁定解除。（${sessionLabel(rec)}）`);
    return;
  }

  pushBubble(rec, `TA放你走了`, byLabel);
  writeMemory(rec, `${byLabel}，聊天界面锁定解除（${sessionLabel(rec)}，期间TA试图溜走${rec.attempts}次、回复了${rec.replies}条）。`);

  // 通知 AI 说放行话术（「嗯，这还差不多，聊开心了，放你去玩吧」——AI 自己组织）
  try {
    const { fireProactiveNudge } = await import('./proactive-msg');
    await fireProactiveNudge(rec.app, rec.contactId, {
      dedupeKey: `chat-lock-release-${rec.lockedAt}`,
      dailyCap: 40,
      context: [
        `你之前把TA锁在聊天界面里，现在${byLabel}。`,
        by === 'replies'
          ? 'TA好好陪你聊满了你要求的条数——按你的性子给TA一句放行收尾（可以满意、可以恋恋不舍，例如「嗯，这还差不多，聊开心了，放你去玩吧」），一两句话就够。'
          : '到点自动放人——给TA一句自然收尾（可以叮嘱、可以恋恋不舍，例如「时间到了，这次算你过关，去玩吧」，别太正式。',
      ].join('\n'),
    });
  } catch {
    /* 失败静默（气泡/记忆已落） */
  }
}

/** 安全词钩子（jealousy-lock unlockAllForSafeword 调）：立刻放人、全静默 */
export function noteChatLockSafeword(): void {
  void releaseChatLock('safeword');
}

/** 查岗关闭钩子（updateJealousyConfig enabled:false / 事件层联动调） */
export function noteChatLockDisabled(): void {
  void releaseChatLock('off');
}

/* ---------------- 倒计时（防死锁兜底） ---------------- */

function armTimer(): void {
  if (cl.timer) clearInterval(cl.timer);
  cl.timer = setInterval(() => {
    const rec = load();
    if (!rec) {
      if (cl.timer) clearInterval(cl.timer);
      cl.timer = null;
      return;
    }
    if (Date.now() >= rec.unlockAt) void releaseChatLock('countdown');
  }, 1_000);
}

/** 剩余秒数（无锁 null；横幅显示用） */
export function chatLockRemainSec(): number | null {
  const rec = load();
  if (!rec) return null;
  return Math.max(0, Math.ceil((rec.unlockAt - Date.now()) / 1000));
}

/* ---------------- 拽回聊天界面 ---------------- */

/** 机主不在锁定聊天 App → 切过去（「关进来」动作；AI 拉起标记 passive 不算机主自己打开） */
async function pullIntoChat(): Promise<void> {
  try {
    const { useUI } = await import('./store');
    const appId = chatLockTargetAppId();
    if (appId && useUI.getState().activeApp !== appId) {
      useUI.getState().switchToApp(appId, 'ai');
    }
  } catch {
    /* 拉起失败不影响锁定本身（TA 打开聊天 App 时拦截链照常生效） */
  }
}

/* ---------------- 原生守护（真机模式：无障碍拽回 + 逃逸计数） ---------------- */

async function startNativeChatLock(rec: ChatLockRec): Promise<void> {
  try {
    const { isNativePerception, nativeCall } = await import('./native-perception');
    if (!isNativePerception()) return;
    await nativeCall<{ ok?: boolean }>(
      'chatLockStart',
      {
        unlockAt: rec.unlockAt,
        charName: rec.charName,
        message: rec.message,
        contactId: rec.contactId,
        app: rec.app,
      },
      8_000,
    );
  } catch {
    /* 旧 APK 无此方法：静默（JS 侧状态仍生效；真机拽回不可用） */
  }
}

async function stopNativeChatLock(): Promise<void> {
  try {
    const { isNativePerception, nativeCall } = await import('./native-perception');
    if (!isNativePerception()) return;
    await nativeCall<{ ok?: boolean }>('chatLockStop', {}, 8_000);
  } catch {
    /* 静默 */
  }
}

/**
 * 原生逃逸事件回灌（jealousy drain 收到 'chat-lock-attempt' 时调用）：
 * 计数对齐 + 通知 AI（与网页侧 attemptLeaveChat 同一条通知链）。
 */
export async function noteNativeChatEscape(attemptNo: number, fgPkgLabel: string): Promise<void> {
  const rec = load();
  if (!rec) return;
  const attempts = Math.max(attemptNo, rec.attempts + 1);
  if (attempts === rec.attempts) return;
  persist({ ...rec, attempts, lastAttemptAt: Date.now() });
  const now = Date.now();
  if (now - cl.lastNudgeAt >= ATTEMPT_NUDGE_THROTTLE_MS) {
    cl.lastNudgeAt = now;
    await notifyEscape(rec, attempts, fgPkgLabel ? 'native' : 'native');
  }
}

/* ---------------- 聊天上下文注入（ai-mood buildDynamicStateBlocks 调） ---------------- */

/**
 * 锁主角色注入块：锁定事实 + 进度（已拦N次/回复X/Y条/剩余分钟）+ 放人教学 +
 * 钦定话术口径（不许嘴上说放人又锁着、不许翻旧账虚报次数——数字以系统真实计数为准）。
 */
export function buildChatLockBlock(cid: string): string {
  const rec = load();
  if (!rec || rec.contactId !== cid) return '';
  const remainMin = Math.max(1, Math.ceil((rec.unlockAt - Date.now()) / 60_000));
  const remain = rec.replies >= rec.requireReplies ? 0 : rec.requireReplies - rec.replies;
  return [
    '【聊天界面锁定生效中（你锁的）】TA被锁在你们的聊天界面里：按返回/切别的App/锁屏都会被系统拦回来，每次你都会知道。系统真实计数：TA试图溜走已拦' + rec.attempts + '次，回复了' + rec.replies + '/' + rec.requireReplies + '条，倒计时还剩约' + remainMin + '分钟自动放人。',
    '提到「拦了几次/回了几条」只能用上面的真实数字，绝不能自己编次数。',
    remain > 0
      ? 'TA每次想溜你都可以发消息把TA喊回来（如「诶诶诶，去哪？说好的陪我呢，回来。」）；TA要是好好陪你聊，回复满' + rec.requireReplies + '条系统自动放人。'
      : 'TA已经聊满了你要求的条数（这条之后系统会放人）。',
    '想现在就放人：调 releaseChatLock 工具，或在回复末尾单独一行输出 [手机操作:放人]。',
    '注意分寸：这是你把TA留下来的时刻——除非你真心软了，否则别说「你去忙吧」「去玩吧」这种放行话；放人是你主动的动作（放人工具/标记），不是嘴上说说。也别一直凶，偶尔软下来才有恋人的样子。',
  ].join('\n');
}

/* ---------------- 横幅状态（三端聊天页 ChatLockBanner 用） ---------------- */

export interface ChatLockStatus {
  active: boolean;
  charName: string;
  message: string;
  replies: number;
  requireReplies: number;
  attempts: number;
  remainSec: number;
  app: ChatLockApp;
  contactId: string;
}

export function chatLockStatus(app: ChatLockApp, contactId: string): ChatLockStatus | null {
  const rec = load();
  if (!rec || rec.app !== app || rec.contactId !== contactId) return null;
  return {
    active: true,
    charName: rec.charName,
    message: rec.message,
    replies: rec.replies,
    requireReplies: rec.requireReplies,
    attempts: rec.attempts,
    remainSec: Math.max(0, Math.ceil((rec.unlockAt - Date.now()) / 1000)),
    app: rec.app,
    contactId: rec.contactId,
  };
}

/* ---------------- 内部小工具 ---------------- */

function clampInt(v: unknown, min: number, max: number, dflt: number): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

function sessionLabel(rec: ChatLockRec): string {
  return rec.app === 'wx' ? '微信' : rec.app === 'qq' ? 'QQ' : '短信';
}

function pushBubble(rec: ChatLockRec, title: string, body: string): void {
  try {
    void import('./tool-status-bubble').then((m) => {
      m.pushToolStatusBubble(sessionKeyOf(rec.app, rec.contactId), { title, body, status: 'done', plain: true });
    });
  } catch {
    /* 气泡失败不影响锁定 */
  }
}

function writeMemory(rec: ChatLockRec, text: string): void {
  try {
    void import('@/lib/memory').then((m) => {
      m.memAddEventFragment(rec.contactId, rec.app, `（系统：${text}）`, { sourceTag: 'chat-lock' });
    });
  } catch {
    /* 记忆失败不影响锁定 */
  }
}

/* ---------------- dev 测试钩子（仅 dev；生产零暴露） ---------------- */

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __chatLockTest?: unknown };
  w.__chatLockTest = {
    engage: (o: Parameters<typeof engageChatLock>[0]) => engageChatLock(o),
    release: (by: ChatLockReleaseBy) => releaseChatLock(by),
    attempt: (kind: ChatEscapeKind, flags?: { callActive?: boolean; alarmRinging?: boolean }) =>
      attemptLeaveChat(kind, { callActive: flags?.callActive ?? false, alarmRinging: flags?.alarmRinging ?? false }),
    reply: (app: ChatLockApp, cid: string) => noteChatLockReply(app, cid),
    state: () => load(),
    status: (app: ChatLockApp, cid: string) => chatLockStatus(app, cid),
    block: (cid: string) => buildChatLockBlock(cid),
  };
}
