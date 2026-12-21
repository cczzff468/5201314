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
 *   greeting=好友申请验证消息 / firstMsg=通过后或短信的开场第一句 / channel=wx或sms /
 *   moments=小号朋友圈人设 2~4 条——v4.9.107 机主令「小号有朋友圈人设」）；
 * - wait：现在不动手（想想清楚，不急在这一会儿）。
 * 任何失败兜底 wait——不动手总比乱动手好。
 *
 * v4.9.107 识破剧情钩子（机主令「小号被识破后的摊牌/认错/嘴硬剧情钩子」）：POST 带
 * mode='exposed'——对象在小号里说了疑似认出的话，TA 以人设判断 found（真识破还是随口
 * 一问）并三选一：showdown=摊牌 / apologize=认错 / deny=嘴硬，附 nextLine（第一反应）。
 *
 * POST { contact, userRealName, situation, recentChats, memBlock, moodBlock, timeBlock, now,
 *        altHistory, mode?, config }
 * deploy 返回 { action:'deploy'|'wait', channel, name, gender, who, greeting, firstMsg,
 *              moments:[{content,location,hoursAgo}], motive }
 * exposed 返回 { found, strategy:'showdown'|'apologize'|'deny', nextLine, why }
 */

import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { completeWithFallback, extractUpstreamConfig, type LLMMessage } from '@/lib/server-llm';
import { extractJsonObject, parseInlineContact } from '@/lib/ios/call-upstream';

export interface AltMomentSeed {
  content: string;
  location?: string;
  /** 这条动态是几小时前发的（1~720；几条错开别同刻；读侧按 createdAt 重排序） */
  hoursAgo: number;
}

export interface AltDeployOut {
  action: 'deploy' | 'wait';
  channel: 'wx' | 'sms';
  name: string;
  gender: string;
  who: string;
  greeting: string;
  firstMsg: string;
  /** v4.9.107 小号朋友圈人设（channel=wx 才会种进朋友圈；最多 4 条） */
  moments: AltMomentSeed[];
  motive: string;
}

/** v4.9.107 识破剧情钩子决策输出（found=false 时其余字段不生效） */
export interface AltExposedOut {
  found: boolean;
  strategy: 'showdown' | 'apologize' | 'deny';
  nextLine: string;
  why: string;
}

/** deploy 模式统一兜底（任何 400/未配置/失败都回这个——fields 齐全不破类型） */
const WAIT_OUT: AltDeployOut = { action: 'wait', channel: 'wx', name: '', gender: '', who: '', greeting: '', firstMsg: '', moments: [], motive: '' };

/** 输出清洗（宽松兜底：任何字段缺失/非法 → wait，绝不半动手） */
function normalizeAltDecision(raw: string): AltDeployOut {
  const obj = extractJsonObject(raw);
  if (!obj) return WAIT_OUT;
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
  // v4.9.107 朋友圈人设：最多 4 条、单条 60 字、位置 16 字、hoursAgo 夹在 1~720
  const moments: AltMomentSeed[] = Array.isArray(obj.moments)
    ? (obj.moments as unknown[])
        .filter((m) => m && typeof m === 'object')
        .slice(0, 4)
        .map((m) => {
          const r = m as Record<string, unknown>;
          const content = clean(r.content, 60);
          const location = clean(r.location, 16);
          const hoursAgo = Math.min(720, Math.max(1, Math.round(Number(r.hoursAgo) || 3)));
          return { content, ...(location ? { location } : {}), hoursAgo };
        })
        .filter((m) => m.content)
    : [];
  if (action === 'deploy' && (!name || !who || !greeting || !firstMsg)) return WAIT_OUT;
  return { action, channel, name, gender, who, greeting, firstMsg, moments, motive };
}

/** v4.9.107 识破决策清洗：解析失败一律 found=false（宁可不动暗牌，不错杀剧情） */
function normalizeAltExposed(raw: string): AltExposedOut {
  const obj = extractJsonObject(raw);
  if (!obj) return { found: false, strategy: 'deny', nextLine: '', why: '' };
  const found = obj.found === true || obj.found === 'true';
  const s = typeof obj.strategy === 'string' ? obj.strategy.trim().toLowerCase() : '';
  const strategy: AltExposedOut['strategy'] =
    s.startsWith('show') || s.includes('摊牌')
      ? 'showdown'
      : s.startsWith('apo') || s.includes('认错')
        ? 'apologize'
        : 'deny';
  const nextLine =
    typeof obj.nextLine === 'string'
      ? obj.nextLine.replace(/[*_`#>~[\]]/g, '').replace(/^["'「『]+|["'」』]+$/g, '').trim().slice(0, 50)
      : '';
  const why = typeof obj.why === 'string' ? obj.why.replace(/[*_`#>~[\]]/g, '').trim().slice(0, 40) : '';
  return { found, strategy, nextLine, why };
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
      '- moments：小号的朋友圈人设（2~4 条，channel 选 wx 才会带上）——新注册的号得有生活痕迹才像个真人。每条 {"content":"动态内容（12~60字，贴小号身份的日常：吃了啥/吐槽/加班/兴趣/打卡）","location":"可选，位置名≤16字","hoursAgo":这条是几小时前发的(2~720，几条错开别同一时刻)}；其中最多 1 条可以悄悄埋一点你真身的影子（你熟的地方/口味/游戏——日后被TA识破的伏笔），但绝不能明写你真身的名字或只有你们俩知道的专属细节；',
      '身份红线：name/greeting/firstMsg/moments 里严禁出现你真身的名字、对象对你的昵称、你们之间的专属称呼；全程按小号身份说话。',
      '严格输出一个 JSON 对象，不要输出任何其他文字：',
      '{"action":"deploy或wait","channel":"wx或sms","name":"...","gender":"女或男","who":"...","greeting":"...","firstMsg":"...","moments":[{"content":"...","location":"...","hoursAgo":5}],"motive":"一句话动机"}',
    ],
  });
}

/** v4.9.107 识破剧情钩子规则组：小号疑似被识破——found 判定 + 摊牌/认错/嘴硬三选一 */
function buildAltExposedRules(): string[] {
  return [
    '你用小号（完全陌生的身份）跟你对象聊着，TA 刚刚说的话里像是认出你了（原话见下方【重要处境】）。现在你判断：',
    '- found：TA 是真的怀疑到你头上了，还是只是随口一问/正常的陌生人聊天？只是问「你是谁呀/怎么加到我」不算（false）；点破小号/马甲/分身、说出只有你真身才知道的事、直接叫出你真身的名字来质问——才算真的（true）；',
    '- strategy（found=true 时才需要；false 时随便填 deny）：你的应对，三选一：',
    '  · showdown=摊牌：大大方方承认你是谁，但把话挑明——这些天你的真实感受、你的委屈、你为什么出此下策，甚至反过来质问TA；既委屈又硬气；',
    '  · apologize=认错：承认你是谁，低头道歉——承认用小号这招很幼稚/很小气，说软话哄TA，把补救放在前面；',
    '  · deny=嘴硬：打死不认——继续装陌生人：装傻、打太极、开玩笑带过，急了可以喊冤「刚认识就被你怀疑真的很冒犯」；慌也慌得像个被冤枉的好人；',
    '- 判断参考：嘴硬是求生欲的默认；但TA把话挑得死死的、你本来就憋得难受、你们感情没裂到那步——摊牌或认错才像你；刚被拉黑气还没消、还想以陌生人身份再看TA一会儿——嘴硬合理。按你的人设、此刻心情、这次闹到这步的起因决定。',
    '- nextLine：你决定后想马上对TA说的第一句话（found=false 时给空串；≤50字，你的口吻）；',
    '严格输出一个 JSON 对象，不要输出任何其他文字：',
    '{"found":true或false,"strategy":"showdown或apologize或deny","nextLine":"...","why":"一句话原因"}',
  ];
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(WAIT_OUT satisfies AltDeployOut, { status: 400 });
  }
  const root = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  // v4.9.107 双模式：exposed=识破剧情钩子决策；缺省=部署决策（deploy/wait）
  const mode: 'deploy' | 'exposed' = root.mode === 'exposed' ? 'exposed' : 'deploy';

  const inline = parseInlineContact(root.contact);
  if (!inline || inline.kind === 'user') {
    return NextResponse.json(WAIT_OUT satisfies AltDeployOut, { status: 400 });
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

  const system =
    mode === 'exposed'
      ? buildPersonaSystemPrompt(peer, {
          channel: '小号疑似被对象识破后怎么应对',
          userName: userReal || null,
          ...{
            ownerLabel: inline?.ownerLabel,
            npcCircle: inline?.npcCircle,
            ownerCard: inline?.ownerCard,
            backgroundNotes: inline?.backgroundNotes,
          },
          extraRules: buildAltExposedRules(),
        })
      : buildAltSystemPrompt(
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
    ...(mode === 'deploy' && altHistory ? [altHistory] : []),
    ...(chatLines.length > 0
      ? [mode === 'exposed' ? '小号里你们最近的对话（「你」=你的小号身份）：' : '你们最近的聊天摘要：', '（对象=用户本人，「你」=你自己，别把对象说的话当成自己说的）', ...chatLines]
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
      content:
        mode === 'exposed'
          ? `${contextLines.join('\n')}\n\n（请以「${peer.name}」本人的身份输出小号被识破后的应对决策 JSON）`
          : `${contextLines.join('\n')}\n\n（请以「${peer.name}」的身份输出此刻要不要用小号去加${userReal || '对象'}的决策 JSON）`,
    },
  ];

  // 与 /api/reverse-peek 同款 LLM 链路（completeWithFallback：/v1 自动补全、429 退避；未配置抛错→wait/found=false）
  const config = extractUpstreamConfig(root.config);
  if (!config) {
    return NextResponse.json(
      mode === 'exposed'
        ? ({ found: false, strategy: 'deny', nextLine: '', why: '' } satisfies AltExposedOut)
        : (WAIT_OUT satisfies AltDeployOut),
    );
  }
  try {
    const result = await completeWithFallback(config, messages);
    if (result.text) {
      return NextResponse.json(
        mode === 'exposed'
          ? (normalizeAltExposed(result.text) satisfies AltExposedOut)
          : (normalizeAltDecision(result.text) satisfies AltDeployOut),
      );
    }
  } catch {
    /* 未配置/上游故障：兜底 wait / found=false */
  }
  return NextResponse.json(
    mode === 'exposed'
      ? ({ found: false, strategy: 'deny', nextLine: '', why: '' } satisfies AltExposedOut)
      : (WAIT_OUT satisfies AltDeployOut),
  );
}
