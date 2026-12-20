import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

/**
 * 反向查手机决策（v4.9.104 机主令「让他可以反向查我手机，根据人设记忆上下文，
 * 当前事件，当前心情来主动查我手机」）——客户端调度器（src/lib/ios/reverse-peek.ts）
 * 在守卫通过后调用：
 *
 * 让机主（AI 恋人）完全代入角色本人，基于人设/最近聊天/此刻心情/对象的手机概况
 * （联系人、备忘录、相册、钱包、订单、此刻动静、对象最近翻没翻过自己手机）
 * 决定此刻要不要请求远程查看对象的手机：
 * - ask：现在就请求（line = 弹窗里对对象说的一句话；steps = 同意后逐步执行的操控计划）；
 * - wait：有由头但此刻不合适（再等等）。
 * 大多数情况应返回 wait——只有真的有想看的理由（想念/吃醋/怀疑/礼尚往来/好奇）才 ask。
 * 任何失败兜底 wait——不查总比乱查好。
 *
 * POST { contact, userRealName, recentChats, digest, memBlock, moodBlock, timeBlock, now, config }
 * 返回 { action:'ask'|'wait', line, motive, steps:[ReverseStep] }
 */

import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { completeWithFallback, extractUpstreamConfig, type LLMMessage } from '@/lib/server-llm';
import { extractJsonObject, parseInlineContact } from '@/lib/ios/call-upstream';

interface ReverseStepOut {
  kind: string;
  app?: string;
  cid?: string;
  text?: string;
  remark?: string;
  title?: string;
  durSec?: number;
  doing?: string;
}

export interface ReverseDecisionOut {
  action: 'ask' | 'wait';
  line: string;
  motive: string;
  steps: ReverseStepOut[];
}

/** 最近聊天摘要宽松解析（与 proactive 路由同口径） */
function parseRecentChats(raw: unknown): { app: string; text: string; time: string; role: 'user' | 'assistant' }[] {
  if (!Array.isArray(raw)) return [];
  const out: { app: string; text: string; time: string; role: 'user' | 'assistant' }[] = [];
  for (const item of raw.slice(0, 10)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const text = typeof r.text === 'string' ? r.text.trim().slice(0, 80) : '';
    if (!text) continue;
    out.push({
      app: typeof r.app === 'string' ? r.app.trim().slice(0, 8) : '微信',
      text,
      time: typeof r.time === 'string' ? r.time.trim().slice(0, 20) : '',
      role: r.role === 'user' ? 'user' : 'assistant',
    });
  }
  return out;
}

function buildReverseSystemPrompt(
  peer: Parameters<typeof buildPersonaSystemPrompt>[0],
  user?: { name: string | null },
  npcExtra?: {
    ownerLabel?: string;
    npcCircle?: Parameters<typeof buildPersonaSystemPrompt>[1]['npcCircle'];
    ownerCard?: string[];
    backgroundNotes?: string[];
  },
): string {
  return buildPersonaSystemPrompt(peer, {
    channel: '决定要不要请求远程查看对象的手机',
    userName: user?.name ?? null,
    ...npcExtra,
    extraRules: [
      '现在你要决定：要不要此刻请求远程查看对象的手机（TA 的手机会弹出你的请求，TA 可以同意也可以拒绝）。',
      '判断依据（逐条对照）：',
      '① 你的人设与性格——粘人/爱吃醋/控制欲强的人会经常想翻 TA 手机；大方信任/内敛的人很少提；',
      '② 你们最近的聊天——有没有没说清的事、可疑的信号、值得吃醋的线索；',
      '③ 你此刻的心情（吃醋/生气/想念时更想看；甜蜜满足时通常没必要）；',
      '④ 礼尚往来——如果 TA 最近翻过你的手机，你更有理由要求翻回去；',
      '⑤ 深夜别提这种要求，TA 在忙/在睡觉就等等。',
      '大多数情况应该返回 wait；只有真的有想看的理由（想念、吃醋、怀疑、好奇、礼尚往来）才返回 ask。',
      'ask 时同时给出你同意后会做的事（操控计划 steps，4~6 步为宜，最多 8 步）：',
      '- {"kind":"browse","app":"wechat|photos|phone|contacts|notes|browser|music|meituan|taobao|chat|calendar|reminders|clock|recorder|files|wechatwallet","doing":"翻看TA的微信"}——打开 TA 手机上的这个 App 翻看；',
      '- {"kind":"wx-open","cid":"联系人id","doing":"翻看TA和小美的聊天"}——翻 TA 和某个联系人的微信聊天记录（cid 从下方联系人清单里选）；',
      '- {"kind":"wx-send","cid":"联系人id","text":"消息内容","doing":"用TA的微信给小美回消息"}——用 TA 的微信替 TA 给某人发一条消息（内容要符合你的人设口吻，最多 60 字）；',
      '- {"kind":"wx-remark","cid":"联系人id","remark":"新备注","doing":"改小美的备注"}——把某人备注改成你想要的名字（最多 8 字）；',
      '- {"kind":"wx-unpin","cid":"联系人id","doing":"取消置顶"}——取消 TA 微信里某人会话的置顶；',
      '- {"kind":"wx-delete","cid":"联系人id","doing":"删好友"}——删掉 TA 的一个微信好友（慎用：只有真的醋意大发才用）；',
      '- {"kind":"wx-block","cid":"联系人id","doing":"拉黑一个人"}——把 TA 的一个联系人拉黑（慎用）；',
      '- {"kind":"call","cid":"联系人id","durSec":90,"doing":"替TA给妈妈打电话"}——用 TA 的手机给某人打一通电话（durSec 20~240）；',
      '- {"kind":"note","title":"标题","text":"正文","doing":"在TA备忘录写一条"}——在 TA 的备忘录里留一条（可以写情话、宣示主权、查岗留言，按你的心情）；',
      'steps 的 cid 只能从下方「TA 的手机概况」联系人清单里选（不能选你自己）；心情吃醋/怀疑时多用 wx-open、wx-send、call、wx-remark 这类动作；心情甜蜜想念时以 browse 为主、加一条 note 写情话就够了。',
      'line 是弹窗里你对 TA 说的一句话（自然口语、符合你的人设：吃醋质问/撒娇试探/直说想看/礼尚往来拿捏，别客套），最多 40 字。',
      '严格输出一个 JSON 对象，不要输出任何其他文字：',
      '{"action":"ask或wait","line":"...","motive":"一句话动机","steps":[...]}',
    ],
  });
}

/** 决策清洗：非法 action 一律 wait（宁可不看，不乱看）；ask 必须有 line */
function normalizeReverseDecision(raw: string): ReverseDecisionOut {
  const obj = extractJsonObject(raw);
  if (!obj) return { action: 'wait', line: '', motive: '', steps: [] };
  const a = typeof obj.action === 'string' ? obj.action.trim().toLowerCase() : '';
  const action: ReverseDecisionOut['action'] = a === 'ask' ? 'ask' : 'wait';
  const line = (typeof obj.line === 'string' ? obj.line : '')
    .replace(/[*_`#>~[\]]/g, '')
    .replace(/^["'「『]+|["'」』]+$/g, '')
    .trim()
    .slice(0, 64);
  const motive = (typeof obj.motive === 'string' ? obj.motive : '')
    .replace(/[*_`#>~[\]]/g, '')
    .trim()
    .slice(0, 40);
  const steps: ReverseStepOut[] = Array.isArray(obj.steps)
    ? (obj.steps as unknown[]).filter((s) => s && typeof s === 'object').slice(0, 8) as ReverseStepOut[]
    : [];
  if (action === 'ask' && !line) return { action: 'wait', line: '', motive, steps: [] };
  return { action, line, motive, steps };
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ action: 'wait', line: '', motive: '', steps: [] } satisfies ReverseDecisionOut, { status: 400 });
  }
  const root = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};

  const inline = parseInlineContact(root.contact);
  if (!inline || inline.kind === 'user') {
    return NextResponse.json({ action: 'wait', line: '', motive: '', steps: [] } satisfies ReverseDecisionOut, { status: 400 });
  }
  const peer = {
    name: inline.name,
    kind: inline.kind,
    gender: inline.gender,
    age: inline.age,
    height: inline.height,
    weight: inline.weight,
    occupation: inline.occupation,
    company: inline.company,
    region: inline.region,
    persona: inline.persona,
    background: inline.background,
    expressStyle: inline.expressStyle,
    customRules: inline.customRules,
    relation: inline.relation,
    relationByAcc: inline.relationByAcc ?? null,
    relationToUser: inline.relationToUser,
    birthday: inline.birthday,
    nickname: inline.nickname ?? null,
    realName: inline.realName ?? null,
  };

  const userReal = typeof root.userRealName === 'string' ? root.userRealName.trim() : '';
  const recentChats = parseRecentChats(root.recentChats);
  const digest = typeof root.digest === 'string' ? root.digest.slice(0, 4000) : '';
  const memBlock = typeof root.memBlock === 'string' ? root.memBlock.slice(0, 4000) : '';
  const moodBlock = typeof root.moodBlock === 'string' ? root.moodBlock.slice(0, 2000) : '';
  const timeBlock = typeof root.timeBlock === 'string' ? root.timeBlock.slice(0, 600) : '';
  const now = typeof root.now === 'string' ? root.now.trim().slice(0, 60) : '';

  const system = buildReverseSystemPrompt(
    peer,
    userReal ? { name: userReal } : undefined,
    {
      ownerLabel: inline?.ownerLabel,
      npcCircle: inline?.npcCircle,
      ownerCard: inline?.ownerCard,
      backgroundNotes: inline?.backgroundNotes,
    },
  );

  const chatLines = recentChats.map(
    (c) => `【${c.app}${c.time ? ` ${c.time}` : ''}】${c.role === 'user' ? userReal || '对象' : '你'}：${c.text}`,
  );
  const contextLines = [
    ...(chatLines.length > 0
      ? ['你们最近的聊天摘要：', '（对象=用户本人，「你」=你自己，别把对象说的话当成自己说的）', ...chatLines]
      : []),
    ...(memBlock ? [memBlock] : []),
    ...(moodBlock ? [moodBlock] : []),
    ...(digest ? [digest] : []),
    ...(timeBlock ? [timeBlock] : []),
    ...(now ? [`当前时间：${now}。`] : []),
  ];
  const messages: LLMMessage[] = [
    { role: 'system', content: system },
    {
      role: 'user',
      content: `${contextLines.join('\n')}\n\n（请以「${peer.name}」的身份输出此刻要不要请求查看${userReal || '对象'}手机的决策 JSON）`,
    },
  ];

  // 与 /api/phone-peek 同款 LLM 链路（completeWithFallback：/v1 自动补全、429 退避；未配置抛错→wait）
  const config = extractUpstreamConfig(root.config);
  if (!config) {
    return NextResponse.json({ action: 'wait', line: '', motive: '', steps: [] } satisfies ReverseDecisionOut);
  }
  try {
    const result = await completeWithFallback(config, messages);
    if (result.text) {
      return NextResponse.json(normalizeReverseDecision(result.text) satisfies ReverseDecisionOut);
    }
  } catch {
    /* 未配置/上游故障：兜底 wait */
  }
  return NextResponse.json({ action: 'wait', line: '', motive: '', steps: [] } satisfies ReverseDecisionOut);
}
