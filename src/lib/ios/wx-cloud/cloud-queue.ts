'use client';

/**
 * 云端写通道 502 优化三件套（v2.4.43 机主令）：
 *
 * 1. 指数退避重试：云端写请求遇 5xx（502/503…）或网络错误时，按 2s → 4s → 8s 间隔重试
 *    3 次（Supabase 免费项目休眠/冷启动的瞬时 502 大多在一次重试内自愈），不再「一撞
 *    墙就熔断 15 分钟」；401/402/403/429 等鉴权/付费态不重试（重试无意义）。
 * 2. 心跳唤醒：正式写入前先发一个极小的 ping（函数 ping 动作，15s 超时）唤醒可能休眠
 *    的 Supabase 免费项目（免费层闲置暂停后首次写冷启动 502 的根因之一）；失败不阻断
 *    正式写入，60 秒内至多唤醒一次。
 * 3. 本地待上传队列：重试 3 次仍失败的自动同步任务存进 localStorage，等网络恢复
 *    （window online）或 App 下次启动时静默重传，保证数据最终一致性；运行包是幂等
 *    配置快照，同 reason 只留最新一条，队列上限 20 条、处理时逐条串行、一条失败即停
 *    （剩余任务等下一轮，不刷屏）。
 *
 * 提示文案降噪见 supabase.ts（autoSyncRunPackageIfDeployed）：熔断/重试统一展示为
 * 「正在后台重试同步中…」一行小字，不再出现「熔断」「网关直推」等术语。
 *
 * 循环依赖规避：本模块静态依赖 store（wxCloudSnapshot，仅函数期使用）；对
 * supabase.ts（syncRunPackage）用动态 import——supabase.ts 静态依赖本模块，反向动态。
 */

import { wxCloudSnapshot } from './store';

/** 队列条目：一次待重传的运行包同步任务（reason/channel 与 autoSyncRunPackageIfDeployed 同口径） */
interface CloudSyncTask {
  reason: string;
  channel: 'qq' | 'wx' | 'api';
  at: number;
}

const LS_KEY = 'wx-cloud-sync-queue-v1';
const QUEUE_MAX = 20;

function readQueue(): CloudSyncTask[] {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(LS_KEY) : null;
    if (!raw) return [];
    const j = JSON.parse(raw) as CloudSyncTask[];
    return Array.isArray(j) ? j.filter((t) => t && typeof t.reason === 'string') : [];
  } catch {
    return [];
  }
}

function writeQueue(q: CloudSyncTask[]): void {
  try {
    if (typeof window !== 'undefined') localStorage.setItem(LS_KEY, JSON.stringify(q.slice(-QUEUE_MAX)));
  } catch {
    /* 隐私模式等忽略 */
  }
}

/** 失败的自动同步任务入队（同 reason 覆盖旧的——运行包幂等，只需最新一次重传） */
export function enqueueCloudSync(reason: string, channel: 'qq' | 'wx' | 'api'): void {
  const q = readQueue().filter((t) => t.reason !== reason);
  q.push({ reason, channel, at: Date.now() });
  writeQueue(q);
}

/** 队列长度（展示/调试用） */
export function cloudSyncQueueSize(): number {
  return readQueue().length;
}

/** 是否可重试的云端写失败：5xx（网关/平台瞬时态）或网络错误（fetch 抛异常） */
export function isRetryableCloudStatus(status: number): boolean {
  return status >= 500 || status === 0;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * 指数退避请求：首次 + 2s/4s/8s 重试 3 次（共 4 次尝试）。仅 5xx/网络错误重试；
 * 其它状态码（含 402 平台付费限制）原样返回——重试没有意义。
 * fn 返回 { status }（网络错误以 status=0 表示，由调用方包装）。
 */
export async function supaProxyWithRetry<T extends { status: number }>(
  fn: () => Promise<T>,
  opts: { retries?: number; baseMs?: number } = {},
): Promise<T> {
  const retries = opts.retries ?? 3;
  const baseMs = opts.baseMs ?? 2_000;
  let last: T | null = null;
  for (let i = 0; i <= retries; i++) {
    try {
      const r = await fn();
      if (!isRetryableCloudStatus(r.status)) return r;
      last = r;
    } catch (e) {
      // 网络错误（超时/断网）：也按指数退避重试（status=0 语义）
      last = { status: 0 } as T;
      void e;
    }
    if (i < retries) await sleep(baseMs * Math.pow(2, i));
  }
  return last as T;
}

/** 最近一次心跳唤醒时刻（60s 节流） */
let lastAwakeAt = 0;

/**
 * 心跳唤醒：正式写入前打一个极小的 ping（函数 ping 动作）叫醒可能休眠的 Supabase 免费
 * 项目。15s 超时、失败静默（不阻断后续正式写入）、60 秒内至多一次（一次会话里多次同步
 * 不重复打）。
 */
export async function ensureCloudAwake(): Promise<void> {
  const supa = wxCloudSnapshot().supabase;
  if (!supa?.ref || !supa.secret) return;
  if (Date.now() - lastAwakeAt < 60_000) return;
  lastAwakeAt = Date.now();
  try {
    await fetch('/api/cloud-deploy/supabase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'func-call', ref: supa.ref, secret: supa.secret, action: 'ping', body: {} }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => undefined);
  } catch {
    /* 唤醒失败不阻断：正式写入照发 */
  }
}

/** 队列处理中标记（防 online 事件 + 启动 flush 并发重入） */
let flushing = false;

/** 处理待上传队列：逐条静默重传（动态 import 防循环依赖）；一条失败即停（等下一轮） */
export async function flushCloudSyncQueue(): Promise<void> {
  if (flushing) return;
  const q = readQueue();
  if (!q.length) return;
  flushing = true;
  try {
    const { syncRunPackage } = await import('./supabase');
    for (const t of q) {
      const r = await syncRunPackage().catch(() => null);
      if (r?.ok) {
        writeQueue(readQueue().filter((x) => x.reason !== t.reason));
        console.log('[cloud-queue] 待上传同步已静默重传成功：' + t.reason);
      } else {
        break; // 仍失败：剩余任务等下一轮（网络恢复/下次启动），不刷屏
      }
    }
  } finally {
    flushing = false;
  }
}

/** 模块自初始化（幂等）：online 恢复 + 挂载后 8s 首轮静默 flush */
let initialized = false;
function initCloudQueue(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.addEventListener('online', () => {
    void flushCloudSyncQueue().catch(() => undefined);
  });
  setTimeout(() => {
    void flushCloudSyncQueue().catch(() => undefined);
  }, 8_000);
}
initCloudQueue();
