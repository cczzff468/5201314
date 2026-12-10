import { NextResponse, NextRequest } from 'next/server';

export const runtime = 'nodejs';

/**
 * D2 长期记忆压缩（机主令：聊太久后 AI 记性变差的治理）。
 *
 * 问题：聊天历史窗口有限（极简 10 条 / 全量服务端按字符预算动态裁剪）——会话
 * 聊得太久后，最早期的对话会被裁出上下文，AI 对「我们早期聊过什么」的记性
 * 越来越差（记忆库三层管的是「事实沉淀」，不含对话本身的来龙去脉）。
 *
 * 治理：滚动摘要（rolling digest）——每当未压缩的早期消息积累到一定量，把这批
 * 早期消息连同上一次的摘要一起交给 LLM 压缩成一段新的「早期对话摘要」，客户端
 * 持久化（IndexedDB）并注入 system——早年的历史以摘要形式永远在场，最近的对话
 * 原文照进。摘要只记来龙去脉，不替代记忆库的事实层。
 *
 * POST { digest?: string（上一次的摘要，可为空）, conversation: {role:'me'|'peer',
 *        text:string}[]（本批要压缩的早期消息）, userName?, peerName?, config? }
 * 返回 { digest: string }（新的合并摘要；解析失败返回 502 由客户端下轮重试）。
 */

import { completeWithFallback, extractUpstreamConfig, readJsonBody } from '@/lib/server-llm';

interface DigestTurn {
  role: 'me' | 'peer';
  text: string;
}

function isTurn(v: unknown): v is DigestTurn {
  if (!v || typeof v !== 'object') return false;
  const r = v as { role?: unknown; text?: unknown };
  return (r.role === 'me' || r.role === 'peer') && typeof r.text === 'string' && r.text.trim().length > 0;
}

function cleanName(v: unknown, fallback: string): string {
  const t = typeof v === 'string' ? v.trim().slice(0, 20) : '';
  return t || fallback;
}

export async function POST(req: NextRequest) {
  const body = await readJsonBody(req);
  if (!body) return NextResponse.json({ error: '请求体必须是合法的 JSON' }, { status: 400 });
  const convo = Array.isArray(body.conversation) ? (body.conversation as unknown[]).filter(isTurn) : [];
  if (convo.length < 4) return NextResponse.json({ error: '本批消息太少，无需压缩' }, { status: 400 });
  const prevDigest = typeof body.digest === 'string' ? body.digest.trim().slice(0, 4000) : '';
  const userName = cleanName(body.userName, '用户');
  const peerName = cleanName(body.peerName, '对方');

  // 压缩素材：每条截 300 字（摘要看脉络不看全文）；批内最多 200 条（客户端已按窗口切好）
  const convoText = convo
    .slice(-200)
    .map((t) => `${t.role === 'me' ? userName : peerName}：${t.text.slice(0, 300)}`)
    .join('\n');

  const system = [
    '你是聊天记录压缩助手。把一段较早期的聊天记录压缩成一段「早期对话摘要」，供 AI 之后回忆这段历史时使用。',
    '【视角规则】用真实名字指代两人：「' + userName + '」（用户本人）和「' + peerName + '」（AI角色）；摘要里可以用「两人/双方」这类整体指代，但具体言行必须归到具体名字。',
    '要求：',
    '- 按时间顺序保留这段对话的来龙去脉：聊了哪些话题、怎么开始怎么结束、有没有约定/承诺/矛盾/和好、情绪走向',
    '- 保留具体细节（人名/数字/时间/地点），不要泛泛而谈',
    '- 语气客观简洁，像给未来的自己写的备忘；禁止对话式口吻',
    '- 不要评论、不要总结感想，只写「发生过什么」',
    '- 长度：300~600 字',
    '只输出摘要正文（纯文本，不要 JSON、不要标题、不要 markdown 包裹）。',
  ].join('\n');

  const user = [
    prevDigest ? `【上一次的早期对话摘要（把新内容合并进来，重写成一段更完整但不更长的摘要）】\n${prevDigest}` : '',
    `【本批要压缩的聊天记录（较早的消息）】\n${convoText}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const { text } = await completeWithFallback(extractUpstreamConfig(body.config), [
      { role: 'system' as const, content: system },
      { role: 'user' as const, content: user },
    ]);
    const digest = (text ?? '').trim().slice(0, 4000);
    if (!digest) return NextResponse.json({ error: '压缩失败：模型返回为空' }, { status: 502 });
    return NextResponse.json({ digest });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : '压缩失败' }, { status: 502 });
  }
}
