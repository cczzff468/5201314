'use client';

/**
 * v8 聊天记录云端镜像（客户端侧，机主反馈「昨天和 AI 聊天的记录没了，搜索也没有」根修）。
 *
 * 根因：聊天 kv 只存浏览器 IndexedDB，而 APK/预览都挂在远程 origin 上——平台预览
 * 域名随会话更换（新 origin = 空库）、清存储、坏记录判废回写都会让记录整体失联。
 *
 * 机制（登录账号 cove_session 归档，未登录静默跳过）：
 * - 开机恢复 restoreChatMirrorFromServer()：kv 注水完成后拉清单，本地缺失/条数
 *   变少的会话 → 拉取服务端镜像回填（raw 键直写，多账号后缀键原样对位）；
 * - 周期上行 sweepChatMirror()：45s 间隔 + pagehide/visibilitychange 即时冲刷；
 *   扫描本地全部聊天 kv 键（localDB.getAll('kv')），与上次已镜像条数比对，
 *   只上行有变化的会话（单会话超 1.5MB 从头裁掉最旧消息）；
 * - 防回滚：服务端只接受 count ≥ 已存的覆盖；本地永远不因镜像变少。
 *
 * 依赖方向（无环）：PhoneShell → chat-cloud-mirror（动态 import）→
 * localDB（IndexedDB 直读）/ idb-kv（kvGetRaw/kvSetRaw 原始键读写）。
 */

import { localDB } from './db';
import { kvGetRaw, kvSetRaw } from './idb-kv';

/** 聊天消息 kv 键前缀（与 /api/chat/mirror validStoreKey 同口径） */
const CHAT_KEY_PREFIXES = ['ios-chat-msgs:', 'wx-chat-msgs:', 'qq-chat-msgs:', 'sms-chat-msgs:'];
const CHAT_KEY_EXACT = 'ios-chat-assistant-msgs';

/** 单会话镜像体积软上限（超出从头裁最旧消息） */
const PER_SESSION_JSON_MAX = 1.5 * 1024 * 1024;
/** 上行间隔（毫秒） */
const SWEEP_INTERVAL_MS = 45_000;
/** 上行防抖（消息连续写入时收口） */
const SWEEP_DEBOUNCE_MS = 8_000;
/** 401/网络失败后的退避（未登录设备不空转） */
const BACKOFF_MS = 30 * 60_000;

/** 上次已镜像条数（storeKey → count；localStorage 持久，跨会话只上行增量） */
const LOCAL_COUNTS_KEY = 'chat-mirror-counts-v1';
/** 退避截止时间（0=无退避） */
let backoffUntil = 0;
let sweepTimer: ReturnType<typeof setTimeout> | null = null;
let intervalStarted = false;
let sweeping = false;

function readLocalCounts(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_COUNTS_KEY);
    if (raw) return JSON.parse(raw) as Record<string, number>;
  } catch {
    /* 坏数据静默 */
  }
  return {};
}

function writeLocalCounts(map: Record<string, number>): void {
  try {
    window.localStorage.setItem(LOCAL_COUNTS_KEY, JSON.stringify(map));
  } catch {
    /* 隐私模式写失败：下次全量比对（行为正确，只是多传） */
  }
}

function isChatKey(key: string): boolean {
  if (key === CHAT_KEY_EXACT) return true;
  return CHAT_KEY_PREFIXES.some((p) => key.startsWith(p));
}

interface KvRow {
  key: string;
  value: unknown;
}

/** 扫本地 kv 聊天键（raw 键原样返回，含多账号后缀键） */
async function scanLocalChatRows(): Promise<KvRow[]> {
  try {
    const all = await localDB.getAll('kv');
    return (all as { key?: unknown; value?: unknown }[])
      .filter((r): r is { key: string; value: unknown } => typeof r?.key === 'string' && isChatKey(r.key))
      .map((r) => ({ key: r.key, value: r.value }));
  } catch {
    return [];
  }
}

/** 会话消息裁剪：JSON 超软上限时从头丢最旧（保留最新部分） */
function fitMsgs(msgs: unknown[]): { msgs: unknown[]; trimmed: boolean } {
  try {
    let list = msgs;
    while (JSON.stringify(list).length > PER_SESSION_JSON_MAX && list.length > 1) {
      list = list.slice(Math.max(1, Math.floor(list.length / 8)));
    }
    return { msgs: list, trimmed: list.length !== msgs.length };
  } catch {
    return { msgs: [], trimmed: true };
  }
}

/**
 * 上行一轮：扫本地 → 与已镜像条数比对 → 批量 POST（≤80 条会话/次）。
 * fire-and-forget：任何失败静默（下轮再试/退避）。
 */
async function sweepOnce(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (Date.now() < backoffUntil) return;
  if (sweeping) return;
  sweeping = true;
  try {
    const rows = await scanLocalChatRows();
    const known = readLocalCounts();
    const entries: { storeKey: string; count: number; msgs: unknown[] }[] = [];
    for (const r of rows) {
      const list = Array.isArray(r.value) ? r.value : null;
      if (!list) continue;
      if ((known[r.key] ?? -1) === list.length) continue; // 无变化
      const fitted = fitMsgs(list);
      entries.push({ storeKey: r.key, count: list.length, msgs: fitted.msgs });
      if (entries.length >= 80) break;
    }
    if (entries.length === 0) return;
    const res = await fetch('/api/chat/mirror', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401 || res.status === 403) {
      backoffUntil = Date.now() + BACKOFF_MS; // 未登录：半小时内不再试
      return;
    }
    if (!res.ok) return;
    // 记账（含本轮没传的键：防止删会话后计数残留反复触发——全量对齐）
    const next = { ...known };
    for (const r of rows) {
      const list = Array.isArray(r.value) ? r.value : null;
      if (list) next[r.key] = list.length;
    }
    for (const e of entries) next[e.storeKey] = e.count;
    writeLocalCounts(next);
  } catch {
    /* 网络失败静默（下轮重试） */
  } finally {
    sweeping = false;
  }
}

/** 调度一轮上行（防抖收口；pagehide/周期都走这里） */
export function scheduleChatMirrorSweep(): void {
  if (typeof window === 'undefined') return;
  if (sweepTimer) clearTimeout(sweepTimer);
  sweepTimer = setTimeout(() => {
    sweepTimer = null;
    void sweepOnce();
  }, SWEEP_DEBOUNCE_MS);
}

/** 启动周期上行（PhoneShell 开机注水后调一次；幂等） */
export function startChatMirrorLoop(): void {
  if (typeof window === 'undefined' || intervalStarted) return;
  intervalStarted = true;
  window.setInterval(() => void sweepOnce(), SWEEP_INTERVAL_MS);
  window.addEventListener('pagehide', () => void sweepOnce());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void sweepOnce();
  });
}

/**
 * 开机恢复：拉服务端清单 → 本地缺失/条数更少的会话回填（raw 键直写）。
 * 幂等、防抖语义：只填不删（本地永远不因镜像变少）。
 * 返回恢复的会话数（观测/日志用）。
 */
export async function restoreChatMirrorFromServer(): Promise<number> {
  if (typeof window === 'undefined') return 0;
  if (Date.now() < backoffUntil) return 0;
  let restored = 0;
  try {
    const res = await fetch('/api/chat/mirror', { signal: AbortSignal.timeout(15_000) });
    if (res.status === 401 || res.status === 403) {
      backoffUntil = Date.now() + BACKOFF_MS;
      return 0;
    }
    if (!res.ok) return 0;
    const data = (await res.json().catch(() => null)) as { entries?: { storeKey?: unknown; count?: unknown }[] } | null;
    const entries = Array.isArray(data?.entries) ? data!.entries! : [];
    for (const e of entries) {
      if (typeof e?.storeKey !== 'string' || !isChatKey(e.storeKey)) continue;
      const serverCount = typeof e.count === 'number' ? e.count : 0;
      if (serverCount <= 0) continue;
      const local = kvGetRaw<unknown[]>(e.storeKey);
      const localCount = Array.isArray(local) ? local.length : 0;
      if (localCount >= serverCount) continue; // 本地不缺
      // 拉取并回填
      try {
        const r2 = await fetch(`/api/chat/mirror?pull=1&key=${encodeURIComponent(e.storeKey)}`, {
          signal: AbortSignal.timeout(15_000),
        });
        if (!r2.ok) continue;
        const d2 = (await r2.json().catch(() => null)) as { entry?: { msgs?: unknown; count?: number } | null } | null;
        const msgs = d2?.entry?.msgs;
        if (!Array.isArray(msgs) || msgs.length === 0) continue;
        if (msgs.length <= localCount) continue; // 服务端没比本地多
        kvSetRaw(e.storeKey, msgs);
        restored += 1;
      } catch {
        /* 单条失败继续 */
      }
    }
    if (restored > 0) {
      console.info(`[chat-mirror] 恢复 ${restored} 个会话的云端镜像`);
      // 恢复后广播刷新（三端聊天页监听 kv 变更自行重载；这里给一个全局事件兜底）
      try {
        window.dispatchEvent(new CustomEvent('chat-mirror-restored', { detail: { count: restored } }));
      } catch {
        /* 静默 */
      }
    }
  } catch {
    /* 网络失败：本次开机不恢复（数据仍在服务端，下次开机/登录后再试） */
  }
  return restored;
}

// ---------------- dev 测试钩子 ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __chatMirrorTest?: unknown };
  w.__chatMirrorTest = { sweepOnce, scanLocalChatRows, restoreChatMirrorFromServer, scheduleChatMirrorSweep };
}
