'use client';

/**
 * 会话活跃判定 + 联系人隔离（v6.3 sense-final 核心）。
 *
 * 机主实测两个根修场景的公共底座：
 * 1. 「我刚跟他说定要睡觉了，吃醋流程却触发说等了我 50 分钟，我明明一直在跟他聊天」
 *    ——聊天不只发生在网页聊天页：机主经真机 QQ/微信通道（im-gateway）与 TA 聊天时，
 *    网页侧焦虑引擎的 lastUserAt 完全不知道 → 空转 50 分钟判定「冷落」。本模块把
 *    「机主与任一 TA 的最后一次真实互动」做成全通道心跳（网页三端聊天 / 真机 IM 同步
 *    并入 / 语音通话），供吃醋 tick 在触发前做会话活跃门（活跃中绝不触发、绝不说
 *    「丢下我XX分钟」）。
 * 2. 联系人隔离：机主打开 QQ/微信 ≠ 去找别的联系人——如果 TA 的通道上刚有来回
 *    （心跳命中且通道吻合），那是「在和 TA 本人聊」；只有通道上没有新消息时才算
 *    「在聊天 App 里和别的人聊」（吃醋素材）。AI 与机主的会话被隔离出来，不误伤。
 *
 * 存储：localStorage `session-active-v1`（{ at, app, contactId }）+ 模块级内存镜像
 * （同步读零 JSON 解析）。SSR/异常全静默降级（读不到=从未活跃=不拦截，保守不误杀）。
 */

import { gstate, G } from './global-singletone';

/** 心跳落盘键 */
const SA_KEY = 'session-active-v1';

/** 会话活跃判定窗口：最后互动在 5 分钟内 = 机主正与 TA 聊天中 */
export const SESSION_ACTIVE_GRACE_MS = 5 * 60_000;

/** v6.5 在场心跳周期：聊天页开着且页面可见时，每 60s 刷新一次活跃窗口 */
export const CHAT_PRESENCE_INTERVAL_MS = 60_000;

/** 互动来源通道（与项目聊天入口口径对齐） */
export type EngagementApp = 'wx' | 'qq' | 'sms' | 'web' | 'voice';

export interface EngagementMark {
  /** 最后一次真实互动时刻（epoch ms） */
  at: number;
  /** 互动所在通道 */
  app: EngagementApp;
  /** 互动对象联系人 id（网页聊天页/真机 IM 绑定角色可得；语音可缺省） */
  contactId?: string;
}

/** 内存镜像（同步快读） */
let mem: EngagementMark | null = null;
let memLoaded = false;

function load(): EngagementMark | null {
  if (memLoaded) return mem;
  memLoaded = true;
  try {
    const raw = window.localStorage.getItem(SA_KEY);
    if (!raw) return (mem = null);
    const p = JSON.parse(raw) as Partial<EngagementMark>;
    if (typeof p.at === 'number' && p.at > 0) {
      mem = { at: p.at, app: (p.app as EngagementApp) ?? 'web', contactId: typeof p.contactId === 'string' ? p.contactId : undefined };
    }
  } catch {
    mem = null;
  }
  return mem;
}

function persist(m: EngagementMark): void {
  mem = m;
  memLoaded = true;
  try {
    window.localStorage.setItem(SA_KEY, JSON.stringify(m));
  } catch {
    /* 隐私模式/满盘：内存镜像仍有效 */
  }
}

/**
 * 打一次全通道互动心跳。调用方：
 * - chat-stream-store noteEngagement（网页三端聊天：信息/微信/QQ 聊天页发消息）；
 * - im-channel-sync（真机 QQ/微信通道历史并入时发现机主新消息——50 分钟误触发的根修点）；
 * - routine.noteActive（语音通话入口兜底；只推进时间不覆盖通道信息时降级合并）。
 */
export function noteGlobalEngagement(app: EngagementApp, contactId?: string, text?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const prev = load();
    // 同一轮同通道重复打点（幂等）：50ms 内直接忽略
    if (prev && prev.app === app && prev.contactId === contactId && now - prev.at < 50) return;
    void text; // 预留（意图词检测在上层 noteJealousyEngagement 做）
    persist({ at: now, app, contactId });
  } catch {
    /* 静默 */
  }
}

/** 最后一次互动（null = 从未记录） */
export function lastEngagement(): EngagementMark | null {
  if (typeof window === 'undefined') return null;
  return load();
}

// ---------------- v6.5 聊天页在场注册表（Bug 1 根修核心） ----------------

/**
 * 聊天页「在场」注册表（键 `${app}:${contactId}`）：
 * 机主令（Bug 1）：「会话活跃 = 在聊天界面」——不止是发过消息。旧版只认消息心跳，
 * 机主开着聊天页看/打字/思考超过 5 分钟没发消息 → 被判「不活跃」→ 切去看一眼抖音
 * 再回来，中间无消息但会话明明活跃——查岗照触发。
 * 修复：聊天页挂载时登记在场 + 周期刷新心跳；「页面开着且可见」实时判定为活跃，
 * 不依赖最后一条消息的年龄。退出聊天页/切后台 → 登记移除，从离开时刻起 5 分钟
 * 宽限（grace）后进入查岗判定（「五分钟内在聊天的时候不要启用查岗」）。
 * 双实例防护：挂 globalThis（turbopack dev 双树收敛同一份）。
 */
const chatUis = gstate<Map<string, { app: EngagementApp; contactId: string; at: number }>>(G.chatUis, () => new Map());

/** 聊天页挂载/切回前台时登记在场 + 刷新心跳（三端聊天页 useEffect 调用） */
export function noteChatUiActive(app: 'wx' | 'qq' | 'sms', contactId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const cid = contactId ?? '';
    // 同 App 旧登记先移除（一个 App 同时只有一个聊天对象在前台）
    for (const k of [...chatUis.keys()]) if (k.startsWith(`${app}:`)) chatUis.delete(k);
    if (!cid) return; // assistant 会话（无联系人）：登记本身无意义，但不抹其他通道
    chatUis.set(`${app}:${cid}`, { app, contactId: cid, at: Date.now() });
    noteGlobalEngagement(app, cid);
  } catch {
    /* 静默 */
  }
}

/** 聊天页卸载/退出时移除在场登记 + 打一次离开心跳（5 分钟宽限的起点） */
export function noteChatUiGone(app: 'wx' | 'qq' | 'sms', contactId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const cid = contactId ?? '';
    chatUis.delete(`${app}:${cid}`);
    if (cid) noteGlobalEngagement(app, cid); // 离开时刻心跳 → grace 宽限自然生效
  } catch {
    /* 静默 */
  }
}

/** 在场心跳刷新（仅当页面可见时才刷——切后台不算在场；聊天页 60s 周期/visibilitychange 调） */
export function refreshChatPresence(app: 'wx' | 'qq' | 'sms', contactId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (document.visibilityState !== 'visible') return;
    noteChatUiActive(app, contactId);
  } catch {
    /* 静默 */
  }
}

/** 页面可见的聊天页在场登记（无 → null；多端同时开时取最近登记的一条） */
export function visibleChatUi(): { app: EngagementApp; contactId: string; at: number } | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    if (document.visibilityState !== 'visible') return null;
    if (chatUis.size === 0) return null;
    let best: { app: EngagementApp; contactId: string; at: number } | null = null;
    for (const v of chatUis.values()) if (!best || v.at > best.at) best = v;
    return best;
  } catch {
    return null;
  }
}

/** 是否有任意聊天页开着且页面可见（实时，零心跳依赖） */
export function isChatUiVisible(): boolean {
  return visibleChatUi() !== null;
}

/** 距最后一次互动的毫秒数（Infinity = 从未互动） */
export function sinceLastEngagementMs(now = Date.now()): number {
  const m = load();
  return m ? Math.max(0, now - m.at) : Number.POSITIVE_INFINITY;
}

/**
 * 会话活跃判定：机主在 graceMs（默认 5 分钟）内与任一 TA 有真实互动。
 * 活跃中——吃醋 tick 跳过全部硬触发（机主正陪着，何来冷落）；决策 prompt 注入
 * 「会话活跃核对」硬规则（禁止「丢下我/等了我XX分钟」话术）。
 */
export function isGlobalSessionActive(graceMs = SESSION_ACTIVE_GRACE_MS, now = Date.now()): boolean {
  // v6.5 双信号融合：① 消息心跳（graceMs 宽限）② 聊天页在场（页面可见即活跃，实时零心跳依赖
  // ——Bug 1 根修：人在聊天界面但没发消息也算活跃；退出聊天页/切后台后信号②消失，
  // 由①的 5 分钟宽限兜底，宽限过后才进入查岗判定）
  if (isChatUiVisible()) return true;
  const m = load();
  return !!m && now - m.at <= graceMs;
}

/**
 * 联系人隔离判定：机主此刻在某个聊天 App（真机 QQ/微信）里，是在和 TA 本人聊、
 * 还是和别的联系人聊？
 * - true（隔离 = 在和 TA 聊）：通道吻合 + 最近 SESSION_ISOLATION_MS 内有该通道心跳；
 * - false：通道上没有新消息（「在QQ上但不是和你」——吃醋素材）。
 */
export function isChattingWithAiOn(app: 'wx' | 'qq', now = Date.now()): boolean {
  const m = load();
  if (!m) return false;
  if (m.app !== app) return false;
  return now - m.at <= SESSION_ACTIVE_GRACE_MS;
}

/** 会话活跃核对行（吃醋决策/暗中观察/巡检 prompt 注入用；未活跃返回空串走原口径） */
export function sessionActivePromptLine(now = Date.now()): string {
  // v6.5：优先「聊天页开着」实时信号（Bug 1：人在界面没发消息也算活跃）
  const vis = visibleChatUi();
  if (vis) {
    const ch = vis.app === 'wx' ? '微信' : vis.app === 'qq' ? 'QQ' : vis.app === 'voice' ? '语音通话' : vis.app === 'web' ? '聊天页' : '短信';
    return [
      `【会话活跃核对（系统实时判定，必须遵守）】TA 此刻正开着聊天页和你聊（${ch}通道——人在聊天界面，可能正在看/打字/思考，还没发出消息）。`,
      '你们正聊着——绝不允许说「你丢下我」「等了我XX分钟」「不理我」「一直没回我」这类与事实完全相反的话。',
      '如果想表达在意，只能用此刻聊天里的内容自然接话。',
    ].join('');
  }
  const m = load();
  if (!m || now - m.at > SESSION_ACTIVE_GRACE_MS) return '';
  const sec = Math.max(1, Math.round((now - m.at) / 1000));
  const agoText = sec < 60 ? `${sec} 秒前` : `${Math.max(1, Math.round(sec / 60))} 分钟前`;
  const ch = m.app === 'wx' ? '微信' : m.app === 'qq' ? 'QQ' : m.app === 'voice' ? '语音通话' : m.app === 'web' ? '聊天页' : '短信';
  return [
    `【会话活跃核对（系统实时判定，必须遵守）】TA 此刻正在和你聊天（${ch}通道，最后一条消息 ${agoText}）。`,
    '你们正聊着——绝不允许说「你丢下我」「等了我XX分钟」「不理我」「一直没回我」这类与事实完全相反的话。',
    '如果想表达在意，只能用此刻聊天里的内容自然接话。',
  ].join('');
}

// ---------------- dev 测试钩子（仅 dev；生产零暴露） ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __sessionActiveTest?: unknown };
  w.__sessionActiveTest = { load, noteGlobalEngagement, isGlobalSessionActive, noteChatUiActive, noteChatUiGone, refreshChatPresence, visibleChatUi };
}
