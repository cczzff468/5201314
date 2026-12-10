'use client';

/**
 * D2 长期记忆压缩·客户端（机主令：聊太久后 AI 记性变差的治理）。
 *
 * 会话聊太久 → 早期消息被裁出上下文窗口 → AI 记性变差。治理 = 滚动摘要：
 * - 每个会话独立一份 digest（IndexedDB kv `chat-digest:<sessionKey>`）；
 * - 触发：会话消息总数 > RECENT_KEEP + DIGEST_BATCH_MIN（即早期未压缩消息
 *   积累到一定量）时，把「上次已压缩边界 ~ 总数-RECENT_KEEP」这一批早期消息
 *   连同旧摘要交给 /api/chat/digest 压缩合并，持久化新摘要 + 推进边界；
 * - 注入：发送消息组装 system 时，摘要块随记忆召回块一起进 system——早期
 *   历史永远在场（摘要形态），最近 RECENT_KEEP 条原文照进；
 * - 失败静默：压缩失败下轮重试（边界不推进），绝不影响聊天主链路。
 *
 * 与记忆库三层（碎片→核心→长期）的分工：三层沉淀「事实」，本模块保留
 * 「对话来龙去脉」——互补不替代。
 */

import { kvGet, kvSet } from './idb-kv';

/** 最近窗口：始终保持原文进上下文的消息条数（早期消息才会被压缩） */
export const DIGEST_RECENT_KEEP = 40;
/** 未压缩早期消息达到这个量才触发一轮压缩（避免频繁小批次调用 LLM） */
export const DIGEST_BATCH_MIN = 20;
/** 单会话 inflight 防重入（同一会话同时只压缩一批） */
const inflight = new Set<string>();

/** 摘要持久化结构 */
export interface ChatDigestState {
  /** 当前早期对话摘要（空串 = 尚未生成） */
  digest: string;
  /** 已压缩到的边界：最后一条已压缩消息的 id（之后的都还没压缩） */
  uptoId: string;
  /** 边界消息在会话里的序号（推进判断用；消息删除导致回退时以 id 兜底重算） */
  uptoIndex: number;
  /** 摘要最后更新时间 */
  updatedAt: number;
}

/** 会话键 → kv 键（入参 = ChatView 的 storageKey：'assistant' / 'c:<联系人id>'，
 *  与聊天消息键 ios-chat-msgs:<storageKey> 同一身份命名空间） */
function kvKeyOf(storageKey: string): string {
  return `chat-digest:${storageKey}`;
}

/** 读某会话的摘要状态（无 → 未开始态） */
export function readChatDigest(sessionKey: string): ChatDigestState | null {
  try {
    const s = kvGet<ChatDigestState>(kvKeyOf(sessionKey));
    if (s && typeof s === 'object' && typeof s.digest === 'string') {
      return {
        digest: s.digest,
        uptoId: typeof s.uptoId === 'string' ? s.uptoId : '',
        uptoIndex: typeof s.uptoIndex === 'number' ? s.uptoIndex : 0,
        updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : 0,
      };
    }
  } catch {
    /* 坏数据视为未开始 */
  }
  return null;
}

function writeChatDigest(sessionKey: string, s: ChatDigestState): void {
  try {
    kvSet(kvKeyOf(sessionKey), s);
  } catch {
    /* 写失败静默：下轮重试 */
  }
}

/** 删除会话时清理摘要（联系人删除级联用；重复调用无害） */
export function purgeChatDigest(sessionKey: string): void {
  try {
    kvSet(kvKeyOf(sessionKey), null);
  } catch {
    /* 静默 */
  }
}

/**
 * 摘要注入块（发送消息组装 system 时调用；无摘要返回 '' 零成本）。
 * msgs 传当前会话消息数组：摘要是「早期历史」，只在会话已较长时注入
 * （消息还没超过 RECENT_KEEP 时没有「早期」可言，注入反而混乱）。
 */
export function chatDigestBlock(sessionKey: string, msgs?: unknown[]): string {
  try {
    const st = readChatDigest(sessionKey);
    if (!st || !st.digest.trim()) return '';
    // 会话被清空/大量删除后消息数回落到窗口内：早期摘要与在场原文重叠 → 不注入
    if (Array.isArray(msgs) && msgs.length <= DIGEST_RECENT_KEEP) return '';
    return `【早期对话摘要（长期记忆压缩）】以下是你们较早之前聊过的事的压缩摘要——不是原文，是脉络。可以用它回忆早期聊过什么、约定过什么，但细节以最近的消息为准，不要把摘要当成 TA 刚说过的话复述：\n${st.digest.trim()}`;
  } catch {
    return '';
  }
}

/** 消息里可读文本（语音转写/卡片文字都算；kind 过滤与聊天上下文口径一致） */
function msgTextOf(m: { kind?: string; role?: string; content?: string; voice?: { transcript?: string } | null; card?: { text?: string } | null }): string {
  if (m.kind === 'voice') return m.voice?.transcript || '';
  if (m.kind === 'textcard') return m.card?.text || '';
  return (m.content ?? '').trim();
}

/** 参与摘要的消息（与聊天上下文同口径：文本/语音/卡片；错误/撤回/工具行剔除） */
function digestableMsgs(msgs: { id?: string; kind?: string; role?: string; error?: boolean; recalled?: boolean; time?: number }[]): { id: string; role: 'me' | 'peer'; text: string }[] {
  return msgs
    .filter(
      (m) =>
        !m.error &&
        !m.recalled &&
        m.kind !== 'tool_status' &&
        (m.role === 'user' || m.role === 'assistant' || m.role === 'peer') &&
        m.id,
    )
    .map((m) => ({ id: m.id as string, role: m.role === 'user' ? ('me' as const) : ('peer' as const), text: msgTextOf(m as never) }))
    .filter((m) => m.text.length > 0);
}

/**
 * 每轮 AI 回复结束后调用（fire-and-forget）：检查未压缩早期消息量，够了就压一批。
 * 失败静默（下轮重试），绝不抛错影响聊天。
 */
export function maybeCompressChatDigest(
  sessionKey: string,
  msgs: { id?: string; kind?: string; role?: string; error?: boolean; recalled?: boolean; time?: number }[],
  opts?: { userName?: string; peerName?: string; apiConfig?: unknown },
): void {
  try {
    if (typeof window === 'undefined' || !sessionKey || !Array.isArray(msgs)) return;
    if (inflight.has(sessionKey)) return;
    const usable = digestableMsgs(msgs);
    if (usable.length <= DIGEST_RECENT_KEEP + DIGEST_BATCH_MIN) return; // 早期消息不够一批

    const st = readChatDigest(sessionKey);
    // 压缩起点：上次边界（id 在当前数组里找到为止；找不到=消息被删过，从 0 重算）
    let startIdx = 0;
    if (st?.uptoId) {
      const i = usable.findIndex((m) => m.id === st.uptoId);
      if (i >= 0) startIdx = i + 1;
    }
    const endIdx = usable.length - DIGEST_RECENT_KEEP; // 终点：留足最近窗口原文
    if (endIdx - startIdx < DIGEST_BATCH_MIN) return; // 新积累的一批不够最小批量

    const batch = usable.slice(startIdx, endIdx);
    if (batch.length < 4) return;
    inflight.add(sessionKey);
    void (async () => {
      try {
        const { safeLlmFetch } = await import('./api-circuit-breaker');
        const res = await safeLlmFetch(
          '/api/chat/digest',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              digest: st?.digest ?? '',
              conversation: batch.map((m) => ({ role: m.role, text: m.text })),
              ...(opts?.userName ? { userName: opts.userName } : {}),
              ...(opts?.peerName ? { peerName: opts.peerName } : {}),
              ...(opts?.apiConfig ? { config: opts.apiConfig } : {}),
            }),
            signal: AbortSignal.timeout(75_000),
          },
          { kind: 'jealousy' },
        );
        if (!res.ok) return; // 失败：边界不推进，下轮重试
        const j = (await res.json()) as { digest?: unknown };
        if (typeof j.digest !== 'string' || !j.digest.trim()) return;
        writeChatDigest(sessionKey, {
          digest: j.digest.trim().slice(0, 4000),
          uptoId: batch[batch.length - 1].id,
          uptoIndex: endIdx,
          updatedAt: Date.now(),
        });
      } catch {
        /* 静默重试 */
      } finally {
        inflight.delete(sessionKey);
      }
    })();
  } catch {
    /* 静默 */
  }
}

// ---------------- dev 测试钩子 ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __chatDigestTest?: unknown };
  w.__chatDigestTest = {
    readChatDigest,
    writeChatDigest,
    purgeChatDigest,
    chatDigestBlock,
    maybeCompressChatDigest,
    DIGEST_RECENT_KEEP,
    DIGEST_BATCH_MIN,
  };
}
