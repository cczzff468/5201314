'use client';

/**
 * 应用感知播报（v6.5 contact-sense）：机主打开一个 App，聊天界面显示「我打开了xx」。
 *
 * 机主令原文：「我打开一个应用，让他在聊天界面显示，我打开了xx」。
 *
 * 设计要点：
 * - 播报 ≠ AI 话术：落一条 kind:'sys' 系统行（居中灰字胶囊），三端聊天页已监听
 *   'tool-status-msgs' 事件自动上屏；sys 消息被上下文提取过滤（extractMsgText 过滤
 *   m.sys）——它只给机主看（透明性：机主知道 TA 看到了什么），绝不污染 AI 上下文
 *   （AI 那边由事件总线 + 注入块走正规通道）；
 * - 播报目标：最近聊天会话（jealousy runtime lastChat——机主切走时聊天页已不在前台，
 *   播报落进 TA 的会话流，机主回来一眼看到）；无最近会话 → 不播；
 * - 联系人隔离：该会话联系人的感知档位（contact-sense）——full/report 播、off 不播
 *   （TA 对你的动向一无所知，播报会穿帮）；通讯 App（QQ/微信）事件的播报只在
 *   「该联系人通道 == 事件 App 通道」时进行（A 不该知道你切去和B聊）；
 * - 查岗开关无关：查岗关闭时普通前台感知播报保留（机主令：开关粒度设计——播报
 *   与查岗是两个独立能力）；
 * - 防刷屏：同 App 3 分钟内不重复播（次数照旧在感知统计里）；切换风暴 30 秒收口
 *   （连开几个 App 只播最后一个）。
 *
 * 依赖方向（无环）：app-awareness → sense-report（动态 import fire-and-forget）；
 * sense-report → jealousy-lock（读 lastChat，动态）/ idb-kv（直写会话）。
 */

import { genId } from './db';
import { kvGet, kvSet } from './idb-kv';
import { isSenseVisibleForContact, reportPolicyOf } from './contact-sense';

/** 同 App 播报去重窗口（merged 档用） */
const SAME_PKG_DEDUP_MS = 3 * 60_000;
/**
 * v12 风暴收口窗（merged 档用）：首条【立即播】，窗口内的后续打开不逐条播，
 * 窗口结束时只补播最后一条不同的 App（旧版把首条也压着等满 30 秒才播——
 * 「网站模式显示很慢」的直接根因；气泡本地渲染零延迟，AI 接话本来就异步）。
 */
const BURST_COLLAPSE_MS = 30_000;

/** 播报节流态（内存即可——刷页重播一次无害且自然） */
const lastReport: Map<string, number> = new Map();
let burstTimer: ReturnType<typeof setTimeout> | null = null;
let burstPending: { app: 'wx' | 'qq' | 'sms'; contactId: string; label: string; pkg: string } | null = null;

/** sessionKey → kv 键（与 tool-status-bubble.kvKeyForSession 同款三端映射） */
function kvKeyOf(sessionKey: string): string {
  if (sessionKey === 'assistant') return 'ios-chat-assistant-msgs';
  if (sessionKey.startsWith('wx:')) return `wx-chat-msgs:${sessionKey.slice(3)}`;
  if (sessionKey.startsWith('qq:')) return `qq-chat-msgs:${sessionKey.slice(3)}`;
  const inner = sessionKey.startsWith('sms:') ? sessionKey.slice(4) : sessionKey;
  if (inner === 'assistant') return 'ios-chat-assistant-msgs';
  return `ios-chat-msgs:${inner}`;
}

/** 直写一条 sys 播报行进会话（+广播，三端聊天页监听 'tool-status-msgs' 自动上屏） */
function pushSysRow(sessionKey: string, text: string): void {
  try {
    const key = kvKeyOf(sessionKey);
    const existing = kvGet<unknown[]>(key);
    const list = Array.isArray(existing) ? existing : [];
    const role: 'assistant' | 'peer' = sessionKey.startsWith('wx:') || sessionKey.startsWith('qq:') ? 'peer' : 'assistant';
    const msg = { id: genId(), role, content: '', time: Date.now(), kind: 'sys', sys: { text } };
    kvSet(key, [...list, msg]);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tool-status-msgs', { detail: { sessionKey } }));
    }
  } catch {
    /* 直写失败静默（播报是透明性提示，不阻塞任何链路） */
  }
}

/**
 * 播报入口（app-awareness.reportAppOpen 过隐私闸后 fire-and-forget 调用）。
 * pkg/label：刚打开的应用；pkg 的通道匹配判定在内部做（通讯 App 隔离）。
 */
export function noteAppOpenedForReport(pkg: string, label: string): void {
  if (typeof window === 'undefined') return;
  try {
    const p = (pkg ?? '').trim();
    if (!p) return;
    // 读最近聊天对象（动态 import 防环：app-awareness ← jealousy-lock 静态依赖链）
    void import('./jealousy-lock')
      .then(({ readJealousyRuntime }) => {
        const chat = readJealousyRuntime().lastChat;
        if (!chat) return; // 无最近会话 → 没有播报对象
        // 联系人隔离：off 档位不播（TA 什么都不知道）
        if (!isSenseVisibleForContact(chat.contactId)) return;
        // v4.7.0 通讯 App 隔离根修（机主令「真机打开 QQ 聊天里不显示我打开了QQ，其他都
        // 可以显示」）：旧版「QQ/微信事件只播给通道匹配的联系人」把 QQ/微信打开事件在
        // 非同通道会话里全部吞掉（默认信息会话/微信会话里永远看不到「我打开了QQ」）。
        // 播报行本就是机主自己看的透明性提示——任何会话都照播，QQ/微信与其他 App 同口径。
        // v7 播报策略（按联系人独立）：off=不播 / all=每次都播 / merged=去重+风暴收口
        const policy = reportPolicyOf(chat.contactId);
        if (policy === 'off') return;
        const lb = (label ?? '').trim() || p;
        const now = Date.now();
        const sessionKey = chat.app === 'wx' ? `wx:${chat.contactId}` : chat.app === 'qq' ? `qq:${chat.contactId}` : `sms:c:${chat.contactId}`;
        if (policy === 'merged') {
          // v12 根修（机主令「网站模式感知显示很慢」）：旧版 merged 档把【每一条】播报都
          // 压进 30 秒风暴收口计时器（连开几个 App 只播最后一个、首条也要等满 30 秒无后续
          // 才上屏）——感知气泡延迟 30 秒起步。新口径：
          // - 风暴窗外首条：立即播（零延迟），播完才开 30 秒风暴窗；
          // - 窗内后续：不逐条播，只记最后一条，窗口结束时补播（跨 App 才播，同 App 3 分钟
          //   去重照旧防刷屏）。「气泡本地渲染永远即时」。
          const last = lastReport.get(p) ?? 0;
          const dedupHit = now - last < SAME_PKG_DEDUP_MS;
          if (!burstTimer) {
            if (dedupHit) return; // 同 App 3 分钟去重（防刷屏保留）
            lastReport.set(p, now);
            pushSysRow(sessionKey, `我打开了${lb}`);
            burstTimer = setTimeout(() => {
              burstTimer = null;
              const b = burstPending;
              burstPending = null;
              if (!b) return;
              // 尾部补播同样过同 App 去重（首条/更早已播过的不重复）
              const lastTail = lastReport.get(b.pkg) ?? 0;
              if (Date.now() - lastTail < SAME_PKG_DEDUP_MS) return;
              lastReport.set(b.pkg, Date.now());
              const sk = b.app === 'wx' ? `wx:${b.contactId}` : b.app === 'qq' ? `qq:${b.contactId}` : `sms:c:${b.contactId}`;
              pushSysRow(sk, `我打开了${b.label}`);
            }, BURST_COLLAPSE_MS);
            return;
          }
          if (dedupHit) return; // 风暴窗内同 App 重复：不播也不排队
          // 风暴窗内的新 App：只记最后一条（窗口结束统一补播）
          burstPending = { app: chat.app, contactId: chat.contactId, label: lb, pkg: p };
          return;
        }
        // all：每次打开都立刻播（同 pkg 2 秒内同一次打开已在事件入口去重）
        lastReport.set(p, now);
        pushSysRow(sessionKey, `我打开了${lb}`);
      })
      .catch(() => null);
  } catch {
    /* 静默 */
  }
}

// ---------------- dev 测试钩子 ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __senseReportTest?: unknown };
  w.__senseReportTest = { noteAppOpenedForReport, pushSysRow, kvKeyOf };
}
