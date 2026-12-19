import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

/**
 * 反向查手机决策 + 追加轮决策（v4.9.104 机主令「让他可以反向查我手机，根据人设记忆上下文，
 * 当前事件，当前心情来主动查我手机」）——客户端调度器（src/lib/ios/reverse-peek.ts）
 * 在守卫通过后调用：
 *
 * 让机主（AI 恋人）完全代入角色本人，基于人设/最近聊天/此刻心情/对象的手机概况
 * （联系人、备忘录、相册、钱包、订单、此刻动静、对象最近翻没翻过自己手机）
 * 决定此刻要不要请求远程查看对象的手机：
 * - ask：现在就请求（line = 弹窗里对对象说的一句话；steps = 同意后逐步执行的操控计划，
 *   5~30 步起步、上不封顶——v4.9.106 机主令「提示词改为 5~30 步，无上限」；必含
 *   wx-open 点进具体聊天、每步可带 comment 实时点评——v4.9.105 机主令「操控时对你发实时
 *   点评消息」「根据人设记忆上下文来决定查什么，要点进聊天界面查深」）；
 * - wait：有由头但此刻不合适（再等等）。
 * 大多数情况应返回 wait——只有真的有想看的理由（想念/吃醋/怀疑/礼尚往来/好奇）才 ask。
 * 任何失败兜底 wait——不查总比乱查好。
 *
 * v4.9.106 追加轮（机主令「若仍偶发查得浅，可再加 TA 翻完最在意的联系人后追加第二轮的
 * 动态决策」）：POST 带 mode='continue'——第一轮 steps 全部执行完后，客户端把这轮做过
 * 的事/说过的点评/手机概况再喂回来，LLM 以人设决定 continue（给追加 steps，顺着线索再
 * 深挖）或 stop；客户端最多追加 2 轮（防 API 失控的工程硬闸，步数本身无上限）。
 *
 * POST { contact, userRealName, recentChats, digest, memBlock, moodBlock, timeBlock, now, config,
 *        mode?, doneSummary? }
 * 返回 decide：{ action:'ask'|'wait', line, motive, steps } / continue：{ action:'continue'|'stop', steps }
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
  /** v4.9.105：操控中 TA 对对象说的实时点评（弹窗 + 微信聊天落库） */
  comment?: string;
}

export interface ReverseDecisionOut {
  action: 'ask' | 'wait' | 'continue' | 'stop';
  line: string;
  motive: string;
  steps: ReverseStepOut[];
}

/** v4.9.106 步数硬闸：服务端只拦「离谱长」（防 LLM 刷屏失控的工程护栏），
 *  5~30 步起步上不封顶的人设自由完全保留（60 不是功能上限） */
const MAX_STEPS_OUT = 60;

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
  mode: 'decide' | 'continue' = 'decide',
): string {
  // v4.9.106 追加轮规则组（第一轮做完后「还要不要再翻」的动态决策——机主令）
  const continueRules = [
    '你刚刚远程操控翻完了这一轮：做过的事、边看边说的点评全在下方记录里。',
    '现在你要判断：翻够了，还是没翻完——还有没有想看的人/没点进去的聊天/刚发现值得深挖的线索（某人聊天里有可疑的话、某笔订单对不上、备忘录里提到你不知道的人…）。',
    'continue 时给追加 steps（1~12 步，按需给，不为凑数硬凑；真有得翻可以更长、无上限）：顺着这一轮看到的具体线索深挖，别把已做过的事再做一遍（重复翻同一个 App/同一个人很怪）。',
    'stop：想看的都看完了/再翻就是无意义的重复/该收手了——大多数时候一轮 5~30 步已经把想看的都看了，别为了多翻而翻。',
    '追加的每一步同样可以带 comment：针对新看到的内容有感而发（10~40 字）；枚举与第一轮完全一致（browse/browse-wallet/browse-favorites/wx-open/wx-send/wx-remark/wx-unpin/wx-delete/wx-block/call/note），wx-open 的 cid 必须原样复制下方「TA 的手机概况」清单里 id「」中的字符串。',
    '严格输出一个 JSON 对象，不要输出任何其他文字：',
    '{"action":"continue或stop","steps":[...]}（stop 时 steps 给空数组）',
  ];
  const decideRules = [
    '现在你要决定：要不要此刻请求远程查看对象的手机（TA 的手机会弹出你的请求，TA 可以同意也可以拒绝）。',
    '判断依据（逐条对照）：',
    '① 你的人设与性格——粘人/爱吃醋/控制欲强的人会经常想翻 TA 手机；大方信任/内敛的人很少提；',
    '② 你们最近的聊天——有没有没说清的事、可疑的信号、值得吃醋的线索；',
    '③ 你此刻的心情（吃醋/生气/想念时更想看；甜蜜满足时通常没必要）；',
    '④ 礼尚往来——如果 TA 最近翻过你的手机，你更有理由要求翻回去；',
    '⑤ 深夜别提这种要求，TA 在忙/在睡觉就等等。',
    '大多数情况应该返回 wait；只有真的有想看的理由（想念、吃醋、怀疑、好奇、礼尚往来）才返回 ask。',
    'ask 时给出操控计划 steps（5~30 步起步、上不封顶——步数完全由你想查的深度决定，把想看的都看遍才算查完；少于 5 步视为不合格，像真人查岗一样翻两下就收手那不叫查手机）：',
    '- 查什么、查多深完全由你的人设、你们的记忆、你的动机和此刻心情决定：你最不放心谁/最惦记谁，就点开谁的聊天细看；怀疑吃醋→重点翻那个人的聊天记录、相册、通话、订单；想念→翻相册/音乐/备忘录；礼尚往来→TA 最近翻过你什么你就翻什么；好奇→从概况素材里挑最扎眼的；',
    '- 计划必须至少包含 2 个 wx-open（点进两个联系人的微信聊天页从头到尾细看——挑你最不放心/最惦记的、且概况里有聊天记录的人；能聊的人不足两个时至少 1 个）——只翻「电话」「联系人」这种表层不算查手机，表层每翻一个、wx-open 就一步都不能少；',
    '- browse 至少覆盖 4 个不同的 App，按你的动机挑：怀疑→微信/相册/美团/淘宝/浏览器历史/钱包/收藏；想念→相册/音乐/备忘录；好奇→从概况素材里挑最扎眼的翻透；',
    '- 心情吃醋/怀疑时多用 wx-open、wx-send、call、wx-remark 这类动作；心情甜蜜想念时以 browse 为主、加一条 note 写情话就够了。',
    '枚举（kind 严格照抄，不许多数）：',
    '- {"kind":"browse","app":"wechat|photos|phone|contacts|notes|browser|music|meituan|taobao|chat|calendar|reminders|clock|recorder|files","doing":"翻看TA的微信","comment":"..."}——打开 TA 手机上的这个 App 翻看；',
    '- {"kind":"browse-wallet","doing":"翻TA的微信钱包","comment":"..."}——打开 TA 的微信钱包看零钱和账单；',
    '- {"kind":"browse-favorites","doing":"翻TA的微信收藏","comment":"..."}——打开 TA 的微信收藏看收藏了什么；',
    '- {"kind":"wx-open","cid":"联系人id","doing":"翻看TA和小美的聊天","comment":"..."}——点进 TA 和某个联系人的微信聊天页细看（cid 必须原样复制下方「TA 的手机概况」清单里 id「」中的字符串——不许自己编、不许写名字、不能选你自己）；',
    '- {"kind":"wx-send","cid":"联系人id","text":"消息内容","doing":"用TA的微信给小美回消息","comment":"..."}——用 TA 的微信替 TA 给某人发一条消息（内容要符合你的人设口吻，最多 60 字）；',
    '- {"kind":"wx-remark","cid":"联系人id","remark":"新备注","doing":"改小美的备注","comment":"..."}——把某人备注改成你想要的名字（最多 8 字）；',
    '- {"kind":"wx-unpin","cid":"联系人id","doing":"取消置顶","comment":"..."}——取消 TA 微信里某人会话的置顶；',
    '- {"kind":"wx-delete","cid":"联系人id","doing":"删好友","comment":"..."}——删掉 TA 的一个微信好友（慎用：只有真的醋意大发才用）；',
    '- {"kind":"wx-block","cid":"联系人id","doing":"拉黑一个人","comment":"..."}——把 TA 的一个联系人拉黑（慎用）；',
    '- {"kind":"call","cid":"联系人id","durSec":90,"doing":"替TA给妈妈打电话","comment":"..."}——用 TA 的手机给某人打一通电话（durSec 20~240）；',
    '- {"kind":"note","title":"标题","text":"正文","doing":"在TA备忘录写一条","comment":"..."}——在 TA 的备忘录里留一条（可以写情话、宣示主权、查岗留言，按你的心情）；',
    '每一步都可以带 comment：操控进行时你对 TA 实时说的一句点评（像视频通话查岗时嘴里念叨）——针对这一步看到的内容有感而发，符合你的人设口吻，10~40 字：吃醋质问/吐槽/夸/撒娇/阴阳怪气都行；至少一半的步骤要有 comment；comment 会实时弹给 TA 看并留在你们的聊天记录里。',
    'line 是弹窗里你对 TA 说的一句话（自然口语、符合你的人设：吃醋质问/撒娇试探/直说想看/礼尚往来拿捏，别客套），最多 40 字。',
    '严格输出一个 JSON 对象，不要输出任何其他文字：',
    '{"action":"ask或wait","line":"...","motive":"一句话动机","steps":[...]}',
  ];
  return buildPersonaSystemPrompt(peer, {
    channel: mode === 'continue' ? '决定要不要继续深挖对象的手机' : '决定要不要请求远程查看对象的手机',
    userName: user?.name ?? null,
    ...npcExtra,
    extraRules: mode === 'continue' ? continueRules : decideRules,
  });
}

/** 决策清洗：非法 action 一律 wait/stop（宁可不看，不乱看）；ask 必须有 line；
 *  v4.9.106：steps 硬闸 8 → 60（5~30 步人设自由 + 工程护栏） */
function normalizeReverseDecision(raw: string, mode: 'decide' | 'continue'): ReverseDecisionOut {
  const obj = extractJsonObject(raw);
  if (!obj) return { action: mode === 'continue' ? 'stop' : 'wait', line: '', motive: '', steps: [] };
  const a = typeof obj.action === 'string' ? obj.action.trim().toLowerCase() : '';
  const action: ReverseDecisionOut['action'] =
    mode === 'continue' ? (a === 'continue' ? 'continue' : 'stop') : a === 'ask' ? 'ask' : 'wait';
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
    ? (obj.steps as unknown[])
        .filter((s) => s && typeof s === 'object')
        .slice(0, MAX_STEPS_OUT)
        .map((s) => {
          const r = s as Record<string, unknown>;
          const comment =
            typeof r.comment === 'string'
              ? r.comment.replace(/[*_`#>~[\]]/g, '').trim().slice(0, 60)
              : undefined;
          return { ...(r as unknown as ReverseStepOut), ...(comment ? { comment } : {}) };
        }) as ReverseStepOut[]
    : [];
  if (mode === 'decide' && action === 'ask' && !line) return { action: 'wait', line: '', motive, steps: [] };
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
  const mode: 'decide' | 'continue' = root.mode === 'continue' ? 'continue' : 'decide';

  const inline = parseInlineContact(root.contact);
  if (!inline || inline.kind === 'user') {
    return NextResponse.json(
      { action: mode === 'continue' ? 'stop' : 'wait', line: '', motive: '', steps: [] } satisfies ReverseDecisionOut,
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
  const recentChats = parseRecentChats(root.recentChats);
  const digest = typeof root.digest === 'string' ? root.digest.slice(0, 4000) : '';
  const memBlock = typeof root.memBlock === 'string' ? root.memBlock.slice(0, 4000) : '';
  const moodBlock = typeof root.moodBlock === 'string' ? root.moodBlock.slice(0, 2000) : '';
  const timeBlock = typeof root.timeBlock === 'string' ? root.timeBlock.slice(0, 600) : '';
  const doneSummary = typeof root.doneSummary === 'string' ? root.doneSummary.slice(0, 4000) : '';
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
    mode,
  );

  const chatLines = recentChats.map(
    (c) => `【${c.app}${c.time ? ` ${c.time}` : ''}】${c.role === 'user' ? userReal || '对象' : '你'}：${c.text}`,
  );
  const contextLines = [
    ...(mode === 'continue' && doneSummary
      ? [`【你这一轮操控做完的事】（按顺序，括号里是你当时边看边说的点评）`, ...doneSummary.split('\n')]
      : []),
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
      content:
        mode === 'continue'
          ? `${contextLines.join('\n')}\n\n（请以「${peer.name}」的身份输出要不要追加一轮深挖的决策 JSON）`
          : `${contextLines.join('\n')}\n\n（请以「${peer.name}」的身份输出此刻要不要请求查看${userReal || '对象'}手机的决策 JSON）`,
    },
  ];

  // 与 /api/phone-peek 同款 LLM 链路（completeWithFallback：/v1 自动补全、429 退避；未配置抛错→wait/stop）
  const config = extractUpstreamConfig(root.config);
  if (!config) {
    return NextResponse.json(
      {
        action: mode === 'continue' ? 'stop' : 'wait',
        line: '',
        motive: '',
        steps: [],
      } satisfies ReverseDecisionOut,
    );
  }
  try {
    const result = await completeWithFallback(config, messages);
    if (result.text) {
      return NextResponse.json(normalizeReverseDecision(result.text, mode) satisfies ReverseDecisionOut);
    }
  } catch {
    /* 未配置/上游故障：兜底 wait/stop */
  }
  return NextResponse.json(
    {
      action: mode === 'continue' ? 'stop' : 'wait',
      line: '',
      motive: '',
      steps: [],
    } satisfies ReverseDecisionOut,
  );
}
