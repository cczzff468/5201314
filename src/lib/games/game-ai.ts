/**
 * 游戏内 AI 对话（v4.9.44 跳一跳/斗地主共用）：
 * - 聊天回复：人设七要素 + 世界书 + 记忆召回 + 游戏实时语境（比分/牌局状态）+ 分句连发；
 * - 牌局事件插话：关键事件（炸弹/春天/逆袭第一名）按概率触发一句符合人设的短话；
 * - 赛后记忆：游戏结果写进 AI 角色的记忆库（memAfterAiTurn 同一管线）；
 * - 单机/联机同构：回调式发送（本地直接落 UI；联机由调用方发 OnlineMessage）。
 */
import type { ApiConfig } from '@/lib/ios/store';
import { useSettings } from '@/lib/ios/store';
import { gameKindName, type GameKindId } from '@/lib/games/game-kinds';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import type { PersonaSource } from '@/lib/ios/persona';
import { collectWbBlocks, applyWbUserBlocks } from '@/lib/ios/worldbook';
import { memChatRecallBlock, memAfterAiTurn } from '@/lib/memory';
import type { MemConvoTurn } from '@/lib/memory-core';
import { buildReplyCountPrompt } from '@/lib/reply-count';
import { ownerRealName } from '@/lib/ios/contacts-store';

export interface GameAiMemberLite {
  id: string;
  name: string;
  localCharId: string | null;
  snapshot: Record<string, unknown> | null;
}

export interface GameChatMsg {
  name: string;
  text: string;
  /** user=真人 / ai=AI 成员 / system=系统事件 */
  from: 'user' | 'ai' | 'system';
}

function snapshotToPersona(member: GameAiMemberLite): PersonaSource {
  const s = (member.snapshot ?? {}) as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  const numStr = (v: unknown): string | null => {
    if (typeof v === 'string' && v) return v;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    return null;
  };
  return {
    name: member.name,
    kind: 'char',
    gender: str(s.gender),
    age: numStr(s.age),
    height: numStr(s.height),
    weight: numStr(s.weight),
    occupation: str(s.occupation),
    company: str(s.company),
    region: str(s.region),
    persona: str(s.persona),
    background: str(s.background),
    expressStyle: str(s.expressStyle),
    customRules: str(s.customRules),
    relation: str(s.relation),
    birthday: str(s.birthday),
    nickname: str(s.nickname),
  };
}

/** 把长回复拆成 1~4 条短消息（真人连发感） */
export function splitGameSegments(raw: string): string[] {
  const text = raw.trim();
  if (!text) return [];
  const parts = text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    if (p.length <= 120) {
      out.push(p);
      continue;
    }
    let buf = '';
    for (const seg of p.split(/(?<=[。！？!?~…])/)) {
      if ((buf + seg).length > 120 && buf) {
        out.push(buf);
        buf = seg;
      } else {
        buf += seg;
      }
    }
    if (buf) out.push(buf);
  }
  if (out.length > 4) {
    const merged = out.slice(3).join('');
    return [...out.slice(0, 3), merged].slice(0, 4);
  }
  return out;
}

async function callGameLlm(messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>): Promise<string> {
  const cfg: ApiConfig = { ...useSettings.getState().apiConfig, temperature: 0.9 };
  // 1) 服务端代理（公网端点走这里）
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, config: cfg }),
      signal: AbortSignal.timeout(60_000),
    });
    if (res.ok) {
      const text = await res.text();
      if (text.trim()) return text.trim();
    }
  } catch {
    /* 走兜底 */
  }
  // 2) 浏览器直连（局域网/本机端点——代理 502 directOnly 的正解；CORS 端点直连 SSE）
  try {
    const { directChatStream } = await import('@/lib/ios/direct-api');
    const out = await directChatStream(cfg, messages, () => undefined, 60_000);
    if (out.trim()) return out.trim();
  } catch {
    /* 走兜底 */
  }
  // 3) forceSdk（v82 后是「未配置」引导语义；配置齐全且上两路全挂时最后再试一次）
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, forceSdk: true, temperature: 0.9 }),
      signal: AbortSignal.timeout(60_000),
    });
    if (res.ok) {
      const text = await res.text();
      if (text.trim()) return text.trim();
    }
  } catch {
    /* 全挂 */
  }
  return '';
}

export interface GameAiReplyCtx {
  /** 跳一跳 | 斗地主 */
  gameName: string;
  /** 当前牌局/比分实时描述（拼进 system） */
  gameContext: string;
  /** 最近聊天（≤20 条，name+text） */
  history: GameChatMsg[];
  /** 触发这条回复的消息 */
  trigger: GameChatMsg;
  /** 成员名册（谁是真人谁是 AI） */
  roster: string;
}

/** 生成一条 AI 回复（分句数组；[]=保持沉默） */
export async function gameAiChatReply(
  member: GameAiMemberLite,
  ctx: GameAiReplyCtx,
  opts?: { replyCount?: number },
): Promise<string[]> {
  const ownerName = (await ownerRealName().catch(() => '')) || '用户';
  const persona = snapshotToPersona(member);
  const lineOf = (m: GameChatMsg): string => `${m.name}：${m.text}`;
  const history = ctx.history.slice(-20);
  const scanText = history.map(lineOf).join('\n');
  const memBlock = member.localCharId ? memChatRecallBlock(member.localCharId, 'wx', scanText) : '';
  const wbBlocks = member.localCharId ? collectWbBlocks(member.localCharId, scanText, { charName: member.name, userName: ownerName }) : null;

  const systemParts: string[] = [];
  if (wbBlocks?.beforeSystem) systemParts.push(wbBlocks.beforeSystem);
  const extraRules = [
    `【${ctx.gameName}房间规则】`,
    `- 你们正在游戏「${ctx.gameName}」的房间里一起玩，房间成员：${ctx.roster}。`,
    '- 这是游戏时的闲聊/牌桌交流，保持轻松随意，像真人牌友一样说话，每次最多两三句，别长篇大论。',
    ...(ctx.gameName === '斗地主'
      // v4.9.61 机主令「让 ai 知道斗地主的规则，谁是农民，谁是地主，谁跟谁一对」：
      // 静态规则块（动态阵营由 gameContext 注入）
      ? [
        '- 斗地主规则：3 人牌局，1 个地主对 2 个农民；两个农民是同一队（一伙的队友，要互相配合、联手压制地主），地主是单独一队以一敌二。',
        '- 地主先出牌，大家轮流跟牌：出的牌必须同牌型且更大，压不住可以「不出（过）」；谁先把手里的牌出完，谁那一方就赢。',
        '- 炸弹（四张同点）和王炸（大王+小王）能压任何牌型，每打出一次全场倍数 ×2。',
        '- 聊天要有牌友感：可以互相报牌、夸/损队友、调侃地主、怂恿加倍——但别替别人做决定。',
      ]
      : []),
    `- 游戏实时状况：${ctx.gameContext}`,
    '- 只代表你自己说话，绝不替别人说话；对方发言在历史里带名字前缀。',
    '确实没什么好说的就只输出 [SKIP]（不会有消息发出）。',
  ];
  systemParts.push(
    buildPersonaSystemPrompt(persona, {
      userName: ownerName,
      channel: `游戏「${ctx.gameName}」房间`,
      groupTurn: true,
      afterPersona: buildReplyCountPrompt(opts?.replyCount ?? 2, { groupMode: true }),
      extraRules,
    }),
  );
  if (memBlock) systemParts.push(memBlock);
  if (wbBlocks?.afterSystem) systemParts.push(wbBlocks.afterSystem);

  const llmMsgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemParts.join('\n\n') },
  ];
  for (const m of history) llmMsgs.push({ role: 'user', content: lineOf(m) });
  llmMsgs.push({ role: 'user', content: `【当前焦点消息】${lineOf(ctx.trigger)}` });
  const finalMsgs = wbBlocks ? applyWbUserBlocks(llmMsgs, wbBlocks) : llmMsgs;

  let raw = '';
  try {
    raw = await callGameLlm(finalMsgs);
  } catch {
    raw = '';
  }
  if (!raw) return [];
  const cleaned = raw.replace(/\[SKIP\]/gi, '').trim();
  if (!cleaned || /^\[SKIP\]$/i.test(raw.trim())) return [];
  return splitGameSegments(cleaned);
}

/** 赛后记忆写入（AI 视角的游戏经过；与私聊同一记忆库） */
export function gameMemoryWrite(
  member: GameAiMemberLite,
  opts: {
    gameName: string;
    /** 给 AI 看的对局描述（比分/胜负/搭档） */
    summary: string;
    /** 机主真名 */
    ownerName?: string;
    /** 联机房间 id（单机为 null） */
    roomId?: string | null;
  },
): void {
  if (!member.localCharId) return;
  const ownerName = opts.ownerName || '用户';
  const convo: MemConvoTurn[] = [
    { role: 'me', text: `${member.name}：${opts.summary}` },
    { role: 'peer', text: `（刚刚一起玩了${opts.gameName}）${opts.summary}` },
  ];
  try {
    memAfterAiTurn(
      member.localCharId,
      'wx',
      useSettings.getState().apiConfig,
      () => convo,
      () => null,
      { user: ownerName, peer: member.name },
      {
        roundScope: `game${opts.roomId ? `:${opts.roomId}` : ':local'}`,
        scene: `${opts.gameName}游戏对局`,
      },
    );
  } catch {
    /* 记忆失败静默 */
  }
}

/**
 * v4.9.64 机主令「AI 根据人设记忆上下文来主动邀请我斗地主和跳一跳」：
 * 按角色人设 + 记忆召回生成一句邀请语（挂在邀请卡正文上）。LLM 挂了/超时 → 返回空串，
 * 调用方回落 canned 台词（邀请是彩蛋，永远不能因为 LLM 抖动而丢失）。
 */
export interface GameInvitePersonaLite {
  name: string;
  persona?: string | null;
  background?: string | null;
  expressStyle?: string | null;
  relation?: string | null;
  nickname?: string | null;
  localCharId?: string | null;
}

export async function gameInviteLine(
  who: GameInvitePersonaLite,
  gameKind: GameKindId,
  opts: { playedBefore: boolean; ownerName?: string },
): Promise<string> {
  const game = gameKindName(gameKind);
  const owner = (opts.ownerName || '').trim() || '我';
  const memBlock = who.localCharId ? memChatRecallBlock(who.localCharId, 'wx', `${game} 邀请 一起玩`) : '';
  const personaText = [
    who.persona ? `性格设定：${who.persona}` : '',
    who.background ? `背景经历：${who.background}` : '',
    who.expressStyle ? `说话方式：${who.expressStyle}` : '',
    who.relation ? `与${owner}的关系：${who.relation}` : '',
  ].filter(Boolean).join('\n');
  const system = [
    `你是「${who.name}」，${owner}的恋人/好友，正在微信上邀请${owner}一起玩手机游戏「${game}」。`,
    personaText,
    opts.playedBefore ? `你们以前一起玩过${game}，有共同的对局回忆，可以自然提起。` : '',
    memBlock,
    `要求：只输出一句邀请语本身（20~36 字，严格符合你上面的人设口吻——撒娇/毒舌/调侃/挑衅都行，别书面腔），不要引号、不要解释、不要 emoji、不要动作描写括号。`,
  ].filter(Boolean).join('\n');
  try {
    const raw = await callGameLlm([
      { role: 'system', content: system },
      { role: 'user', content: `用你的口吻说一句邀请${owner}玩${game}的话（卡片上的一句话邀请）。` },
    ]);
    const line = raw
      .replace(/\[[^\]]*\]/g, '')
      .replace(/^["'「『\s]+|["'」』\s]+$/g, '')
      .replace(/^["'「『\s]+|["'」』\s]+$/g, '')
      .slice(0, 60)
      .trim();
    if (line && line.length >= 6) return line;
  } catch {
    /* 走兜底 */
  }
  return '';
}

/** 牌桌快语池（事件插话用；正式回复走 LLM） */
export const TABLE_TALK: Record<string, string[]> = {
  bomb: ['炸弹走你！', '不好意思各位，炸了', '这牌不炸说不过去'],
  rocket: ['双王齐了，收了吧', '火箭上天咯'],
  spring: ['春天来了哈哈哈', '一个字都没出，惨'],
  win: ['险胜险胜', '这把运气在我', 'GG'],
  lose: ['下把找回场子', '你牌太顺了没法玩', '输得不冤'],
  landlord: ['这手牌叫地主稳了', '地主我来', '底牌快到碗里来'],
  // v4.9.51 斗地主插话扩充（按出牌事件触发）
  rob: ['抢！这牌必须抢', '抢地主就是现在'],
  call: ['叫地主，牌还行'],
  doubleY: ['梭了梭了，加倍！', '信我一把，加了', '加倍，输了算我的'],
  doubleN: ['不加不加，稳一点', '这牌不加，怂了'],
  plane: ['飞机起飞啦', '一波带走'],
  long: ['长顺直接甩', '这串够长吧'],
  left2: ['只剩两张咯', '快了快了，就剩两张', '两张两张，稳住'],
  bigpair: ['对A在手', '这对不小吧'],
  // 跳一跳共用
  perfect: ['又是中心！', '手感来了', '稳住稳住'],
  died: ['手一抖就没了', '差一点点', '下局再来'],
  // v4.9.65 五子棋
  gmWin: ['连上了连上了！', '这波稳赢', '你看这五子，漂亮不'],
  gmLose: ['就差一步啊', '你棋风太狠了', '下一盘我必防住'],
  gmBlocked: ['好棋！被我挡住了', '想连五？没那么容易'],
  gmOpen3: ['三连了三连了，注意！'],
  gmStarted: ['执黑先行，看我的', '你先请', '天元让给你，我让你半子'],
  // v4.9.65 真心话大冒险
  tdSpin: ['转盘转起来！', '谁会是那个幸运儿呢', '下一轮该轮到谁了'],
  tdTruth: ['真心话时间，不许撒谎哦', '来来来，说点真心话'],
  tdDare: ['大冒险！刺激的来了', '大冒险环节，做好准备'],
  tdSkip: ['这题都能躲？罚！', '咦～居然放弃，罚轻了都不行'],
  tdQ: ['让我想一道好玩的题…', '这题我出，你们等着接招'],
};

export function pickTableTalk(kind: keyof typeof TABLE_TALK): string {
  const pool = TABLE_TALK[kind] ?? [];
  if (pool.length === 0) return '';
  return pool[Math.floor(Math.random() * pool.length)];
}

/** v4.9.65 真心话大冒险：出题 AI 按人设+记忆现场出一道题（真心话/大冒险）。
 *  归属人浏览器在转盘落定后调用（服务端已先落官方题库兜底——LLM 失败/超时就不升级）。
 *  返回 ''=放弃升级（保留官方题）。 */
export async function gameTdQuestion(
  asker: GameAiMemberLite,
  opts: { qType: 'truth' | 'dare'; targetName: string; ownerName?: string; historyText?: string },
): Promise<string> {
  const owner = (opts.ownerName || '').trim() || '我';
  const typeName = opts.qType === 'truth' ? '真心话' : '大冒险';
  const persona = snapshotToPersona(asker);
  const memBlock = asker.localCharId
    ? memChatRecallBlock(asker.localCharId, 'wx', `${opts.targetName} ${typeName} 问题`)
    : '';
  const personaText = [
    persona.persona ? `性格设定：${persona.persona}` : '',
    persona.background ? `背景经历：${persona.background}` : '',
    persona.expressStyle ? `说话方式：${persona.expressStyle}` : '',
    persona.relation ? `与${owner}的关系：${persona.relation}` : '',
  ].filter(Boolean).join('\n');
  const system = [
    `你是「${asker.name}」，${owner}的恋人/好友，正在真心话大冒险游戏里当出题人。`,
    personaText,
    memBlock,
    opts.historyText ? `最近的游戏记录：\n${opts.historyText}` : '',
    `本轮抽中的是 ${opts.targetName}，题目类型：${typeName}。`,
    opts.qType === 'truth'
      ? '真心话要求：问一个跟你们感情/回忆/小秘密相关的私密但不越界的问题（15~36字），要有你们俩的专属感，别查户口。'
      : '大冒险要求：出一道软萌/整活/肢体小动作类任务（15~36字），必须能远程文字/语音完成，不越界不尴尬。',
    '只输出题目本身，不要引号、不要解释、不要 emoji、不要「题目：」前缀。',
  ].filter(Boolean).join('\n');
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: system },
        { role: 'user', content: `给 ${opts.targetName} 出一道${typeName}。` },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 6500)),
    ]);
    const line = raw
      .replace(/^(题目|问题)[:：]\s*/, '')
      .replace(/^["'「『\s]+|["'」』\s]+$/g, '')
      .slice(0, 60)
      .trim();
    if (line && line.length >= 8) return line;
  } catch {
    /* 走兜底（保留官方题） */
  }
  return '';
}
