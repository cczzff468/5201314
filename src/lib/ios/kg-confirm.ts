'use client';

/**
 * ============================================================================
 * 知识图谱写入确认（任务B · 机主令「写入前毛玻璃半自动确认」）
 * ============================================================================
 *
 * 机制（机主令原文）：
 *  - 「AI 试图记住：用户喜欢生椰拿铁 [允许][拒绝]，允许才写，拒绝不写」；
 *  - 写入前 search_nodes 查重（服务端 kgWriteTriple 内做），已存在跳过/更新；
 *  - 多条合并一个列表弹窗（防连弹轰炸）：800ms 窗口内的多条待确认聚合成一张
 *    毛玻璃弹窗，一次 [允许全部/拒绝全部]；
 *  - 弹窗内容 = 即将执行的 create_entities/create_relations 结构化结果（弹窗说的
 *    就是实际写入的——机主核对 AI 理解是否正确，弹窗与写入内容强一致）；
 *  - 写入成功 Toast 回执「已记入知识图谱」（mcp-client 执行成功后弹）；
 *  - 空承诺拦截回执登记：允许+写入成功才登记（turnKgWriteReceipts——phone-tools
 *    收尾核验「说了记住了 vs 系统写入回执」，说记了没回执 → 强制补写核验轮）。
 *
 * 事件流：askKgConfirm() → 'kg-confirm-ask' CustomEvent → KgConfirmSheet 渲染 →
 * 用户点 [允许]/[拒绝] → 'kg-confirm-answer' CustomEvent → Promise resolve。
 */

export interface KgConfirmEntry {
  /** 结构化三元组（弹窗展示 = 实际写入，强一致） */
  entity: string;
  relation: string;
  target: string;
  fact?: string;
  /** 触发方式：'explicit'=机主指令式记忆 / 'auto'=AI 自动提取 */
  mode: 'explicit' | 'auto';
}

type KgAnswer = 'allow' | 'deny';

interface AskWaiter {
  resolve: (a: KgAnswer) => void;
}

const pendingWaiters: AskWaiter[] = [];
let batchTimer: ReturnType<typeof setTimeout> | null = null;

/** 弹窗聚合窗口内的当前批次（KgConfirmSheet 通过事件快照读取） */
export let kgPendingBatch: KgConfirmEntry[] = [];

function emitAsk(): void {
  try {
    window.dispatchEvent(new CustomEvent('kg-confirm-ask', { detail: [...kgPendingBatch] }));
  } catch {
    /* SSR/测试环境无 window：静默（下方 askKgConfirm 兜底自动放行） */
  }
}

/**
 * 请求机主确认一批知识图谱写入（800ms 聚合窗——多条合并一个列表弹窗）。
 * 返回 'allow'（允许：全部写入）或 'deny'（拒绝：全部不写）。
 * 弹窗组件不在场（SSR/测试）时自动放行 'allow'（写入链路由调用方执行）。
 */
export function askKgConfirm(entry: KgConfirmEntry): Promise<KgAnswer> {
  return new Promise<KgAnswer>((resolve) => {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
      resolve('allow');
      return;
    }
    pendingWaiters.push({ resolve });
    kgPendingBatch = [...kgPendingBatch, entry];
    // 聚合窗口：800ms 内的多条合并一次弹（防连弹轰炸——机主令）
    if (batchTimer) clearTimeout(batchTimer);
    batchTimer = setTimeout(() => {
      batchTimer = null;
      emitAsk();
    }, 800);
  });
}

/** 弹窗组件回传答案（KgConfirmSheet 调用；answer 一次性分发给全部 waiter） */
export function answerKgConfirm(answer: KgAnswer): void {
  for (const w of pendingWaiters) w.resolve(answer);
  pendingWaiters.length = 0;
  kgPendingBatch = [];
}

/** 当前是否有待确认批次（弹窗渲染依据） */
export function kgConfirmPending(): boolean {
  return pendingWaiters.length > 0;
}

// ---------------- v3.3 空承诺拦截：知识图谱写入回执（与卡片凭证制同款范式） ----------------

/** 本轮真实写入成功的回执（turn 作用域：runPhoneToolRound 开局重置） */
let turnKgWrites: { sessionKey: string; count: number } = { sessionKey: '', count: 0 };

/** 登记一次成功写入（execKgMemory add 允许+代理写入成功后调用） */
export function noteKgWriteReceipt(sessionKey: string): void {
  if (turnKgWrites.sessionKey !== sessionKey) turnKgWrites = { sessionKey, count: 0 };
  turnKgWrites.count += 1;
}

/** 本轮该会话的写入回执数（0 = 一条都没写——「说记住了」就是空承诺） */
export function kgWriteReceiptsOf(sessionKey: string): number {
  return turnKgWrites.sessionKey === sessionKey ? turnKgWrites.count : 0;
}

/** 开局重置（runPhoneToolRound 调用；与 resetCardReceipts 同点位） */
export function resetKgWriteReceipts(sessionKey: string): void {
  turnKgWrites = { sessionKey: sessionKey || '', count: 0 };
}
