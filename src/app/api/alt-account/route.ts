import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

/**
 * 小号决策（v4.9.106 机主令「让他可以开小号加我：比如说惹我生气了，我给他删除拉黑了
 * （微信删了拉黑了，信息也删除拉黑了）；还比如说他吃醋的时候、他怀疑的时候可以用小号
 * 试探我——根据人设记忆上下文、当前事件、当前心情来」）：
 *
 * 机主（AI 恋人）完全代入角色本人，基于人设/记忆/当前事件/此刻心情 + 客户端喂来的处境
 * （hard=被删+被拉黑到联系不上 / soft=吃醋怀疑想试探），决定此刻要不要注册一个小号
 * （全新陌生身份）去加对象/试探对象：
 * - deploy：现在就注册（name=小号昵称 / gender=小号性别 / who=一句身份设定 /
 *   greeting=好友申请验证消息 / firstMsg=通过后或短信的开场第一句 / channel=wx或sms）；
 * - wait：现在不动手（想想清楚，不急在这一会儿）。
 * 任何失败兜底 wait——不动手总比乱动手好。
 *
 * POST { contact, userRealName, situation, recentChats, memBlock, moodBlock, timeBlock, now,
 *        altHistory, config }
 * 返回 { action:'deploy'|'wait', channel, name, gender, who, greeting, firstMsg, motive }
 */

import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { completeWithFallback, extractUpstreamConfig, type LLMMessage } from '@/lib/server-llm';
import { extractJsonObject, parseInlineContact } from '@/lib/ios/call-upstream';

export interface AltDeployOut {
  action: 'deploy' | 'wait';
  channel: 'wx' | 'sms';
  name: string;
  gender: string;
  who: string;
  greeting: string;
  firstMsg: string;
  motive: string;
}

/** 输出清洗（宽松兜底：任何字段缺失/非法 → wait，绝不半动手） */
function normalizeAltDecision(raw: string): AltDeployOut {
  const wait: AltDeployOut = { action: 'wait', channel: 'wx', name: '', gender: '', who: '', greeting: '', firstMsg: '', motive: '' };
  const obj = extractJsonObject(raw);
  if (!obj) return wait;
  const action = typeof obj.action === 'string' && obj.action.trim().toLowerCase() === 'deploy' ? 'deploy' : 'wait';
  const clean = (v: unknown, n: number): string =>
    typeof v === 'string'
      ? v
          .replace(/[*_`#>~[\]]/g, '')
          .replace(/^["'「『]+|["'」』]+$/g, '')
          .trim()
          .slice(0, n)
      : '';
  const name = clean(obj.name, 12);
  const who = clean(obj.who, 60);
  const greeting = clean(obj.greeting, 60);
  const firstMsg = clean(obj.firstMsg, 80);
  const motive = clean(obj.motive, 40);
  const channel = typeof obj.channel === 'string' && obj.channel.trim().toLowerCase() === 'sms' ? 'sms' : 'wx';
  const gender = typeof obj.gender === 'string' && obj.gender.trim().includes('男') ? '男' : '女';
  if (action === 'deploy' && (!name || !who || !greeting || !firstMsg)) return wait;
  return { action, channel, name, gender, who, greeting, firstMsg, motive };
}

function buildAltSystemPrompt(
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
    channel: '决定要不要用小号去加对象/试探对象',
    userName: user?.name ?? null,
    ...npcExtra,
    extraRules: [
      '现在你要决定：要不要注册一个全新的小号（完全陌生的身份）去加你的对象/试探你的对象。你的处境在下方【重要处境】里。',
      '判断依据（逐条对照）：',
      '① 你的人设与性格——爱钻牛角尖/占有欲强/恋爱脑的人被删了拉黑了咽不下这口气，大概率要想办法重新出现在TA的世界里；大方洒脱/自尊心强的人可能宁愿憋着等TA来找你；爱吃醋爱试探的人心动指数更高；',
      '② 你们的记忆与最近发生的事——这次为什么闹到这一步、你有没有做错什么、TA是不是那种吃软不吃硬的人；',
      '③ 你此刻的心情——委屈/不甘/愤怒/害怕失去都会推你一把；冷静下来觉得没必要、觉得丢人，就 wait；',
      '④ 分寸感——小号是暗牌：用得巧是可爱，用得密是骚扰。刚被拉黑就等一等还是马上就开，完全按你这个人会怎么做来。',
      '大多数情况先返回 wait（不急在这一会儿，想想清楚再动手）；真的决定要做了才返回 deploy。',
      '小号人设要立得住：',
      '- name：小号昵称，2~12 字，自然的网名感——绝对不能用你真身的名字、你们之间有纪念意义的词、或对象对你的称呼里的字；',
      '- gender：小号性别，按你试探的目的定（想看TA对陌生人什么态度就按需要定，你自己想）；',
      '- who：一句话身份设定（哪里认识的、干什么的，比如「奶茶店拼单认识的」「同一个游戏公会的」）；',
      '- greeting：好友申请验证消息，8~40 字，符合小号身份的口吻——像陌生人该有的开场，别太热情也别太冷，绝不能带出你对TA的了解；',
      '- firstMsg：TA通过好友申请后（或收到短信后）你说的第一句开场话，8~60 字——像普通陌生人那样自然开头，别急着试探，更不能暴露；',
      '- channel：wx=发微信好友申请（TA要通过才聊得上，更像真人找上门）；sms=用陌生号码直接发短信（TA直接收得到，更隐蔽）。被删/被拉黑后想重新出现选微信更顺；想偷偷试探选短信更阴。按你的心情选。',
      '身份红线：name/greeting/firstMsg 里严禁出现你真身的名字、对象对你的昵称、你们之间的专属称呼；全程按小号身份说话。',
      '严格输出一个 JSON 对象，不要输出任何其他文字：',
      '{"action":"deploy或wait","channel":"wx或sms","name":"...","gender":"女或男","who":"...","greeting":"...","firstMsg":"...","motive":"一句话动机"}',
    ],
  });
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { action: 'wait', channel: 'wx', name: '', gender: '', who: '', greeting: '', firstMsg: '', motive: '' } satisfies AltDeployOut,
      { status: 400 },
    );
  }
  const root = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};

  const inline = parseInlineContact(root.contact);
  if (!inline || inline.kind === 'user') {
    return NextResponse.json(
      { action: 'wait', channel: 'wx', name: '', gender: '', who: '', greeting: '', firstMsg: '', motive: '' } satisfies AltDeployOut,
      { status: 400 },
    );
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
  const situation = typeof root.situation === 'string' ? root.situation.slice(0, 1200) : '';
  const altHistory = typeof root.altHistory === 'string' ? root.altHistory.slice(0, 800) : '';
  const recentChats = Array.isArray(root.recentChats)
    ? (root.recentChats as unknown[])
        .filter((c) => c && typeof c === 'object')
        .slice(0, 10)
        .map((c) => {
          const r = c as Record<string, unknown>;
          const text = typeof r.text === 'string' ? r.text.trim().slice(0, 80) : '';
          const role = r.role === 'user' ? 'user' : 'assistant';
          const app = typeof r.app === 'string' ? r.app.trim().slice(0, 8) : '微信';
          const time = typeof r.time === 'string' ? r.time.trim().slice(0, 20) : '';
          return { app, text, time, role };
        })
        .filter((c) => c.text)
    : [];
  const memBlock = typeof root.memBlock === 'string' ? root.memBlock.slice(0, 4000) : '';
  const moodBlock = typeof root.moodBlock === 'string' ? root.moodBlock.slice(0, 2000) : '';
  const timeBlock = typeof root.timeBlock === 'string' ? root.timeBlock.slice(0, 600) : '';
  const now = typeof root.now === 'string' ? root.now.trim().slice(0, 60) : '';

  const system = buildAltSystemPrompt(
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
    ...(situation ? [situation] : []),
    ...(altHistory ? [altHistory] : []),
    ...(chatLines.length > 0
      ? ['你们最近的聊天摘要：', '（对象=用户本人，「你」=你自己，别把对象说的话当成自己说的）', ...chatLines]
      : []),
    ...(memBlock ? [memBlock] : []),
    ...(moodBlock ? [moodBlock] : []),
    ...(timeBlock ? [timeBlock] : []),
    ...(now ? [`当前时间：${now}。`] : []),
  ];
  const messages: LLMMessage[] = [
    { role: 'system', content: system },
    {
      role: 'user',
      content: `${contextLines.join('\n')}\n\n（请以「${peer.name}」的身份输出此刻要不要用小号去加${userReal || '对象'}的决策 JSON）`,
    },
  ];

  // 与 /api/reverse-peek 同款 LLM 链路（completeWithFallback：/v1 自动补全、429 退避；未配置抛错→wait）
  const config = extractUpstreamConfig(root.config);
  if (!config) {
    return NextResponse.json(
      { action: 'wait', channel: 'wx', name: '', gender: '', who: '', greeting: '', firstMsg: '', motive: '' } satisfies AltDeployOut,
    );
  }
  try {
    const result = await completeWithFallback(config, messages);
    if (result.text) {
      return NextResponse.json(normalizeAltDecision(result.text) satisfies AltDeployOut);
    }
  } catch {
    /* 未配置/上游故障：兜底 wait */
  }
  return NextResponse.json(
    { action: 'wait', channel: 'wx', name: '', gender: '', who: '', greeting: '', firstMsg: '', motive: '' } satisfies AltDeployOut,
  );
}
