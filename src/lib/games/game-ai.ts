/**
 * 游戏内 AI 对话（v4.9.44 跳一跳/斗地主共用）：
 * - 聊天回复：人设七要素 + 世界书 + 记忆召回 + 游戏实时语境（比分/牌局状态）+ 分句连发；
 * - 牌局事件插话：关键事件（炸弹/春天/逆袭第一名）按概率触发一句符合人设的短话；
 * - 赛后记忆：游戏结果写进 AI 角色的记忆库（memAfterAiTurn 同一管线）；
 * - 单机/联机同构：回调式发送（本地直接落 UI；联机由调用方发 OnlineMessage）。
 */
import type { ApiConfig } from '@/lib/ios/store';
import { useSettings } from '@/lib/ios/store';
import { gameCardKindName, type GameCardKind, type GameKindId } from '@/lib/games/game-kinds';
import { gameAiTalkOn } from '@/lib/games/records';
// v4.9.70 斗地主 LLM 出牌：复用纯 TS 引擎的牌型/比牌判定做「返回牌硬校验」
// （LLM→校验→兜底→上桌 链路的第一道闸），ddz.ts 无反向依赖、无循环导入
import { beats, cardRank, cardsText, classify, type CardId, type MoveShape } from '@/lib/games/ddz';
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

// ---------------- v4.9.119 快进开关（机主令「大桌节奏慢：6 人以上单机桌轮到自己要 15~25 秒，
// 建议加快进开关（缩短等待、不冒话）」）----------------
// 开着时全游戏 AI 的 LLM 调用一律短路：callGameLlm 直接返回空串 → 各决策走各自的哈希/规则兜底
// （gameMonoProfile 走人设哈希、gameLbDecide/PlayCards 返回 null 由调用方启发式兜底、
// gameAiChatReply 返回空=AI 不冒话），配合组件里缩短的 AI 回合等待，大桌轮到自己从 15~25 秒
// 缩到几秒。开关是进程内全局（一次设置四款游戏同步），按 localStorage(game-fast) 记忆。
const GAME_FAST_KEY = 'game-fast';
let fastForward = false;
export function gameAiFast(on?: boolean): boolean {
  if (on !== undefined) fastForward = on;
  return fastForward;
}
/** 读记忆里的快进偏好并同步到进程内开关（重进 App 后按钮显示「开」时底层短路也要真的生效——
 *  v4.9.119 e2e 实测：只读不设开关，重进后 AI 回合仍等 LLM 3.5s 超时） */
export function readGameAiFast(): boolean {
  let on = false;
  try { on = localStorage.getItem(GAME_FAST_KEY) === '1'; } catch { on = false; }
  fastForward = on;
  return on;
}
export function writeGameAiFast(on: boolean): void {
  fastForward = on;
  try { localStorage.setItem(GAME_FAST_KEY, on ? '1' : '0'); } catch { /* 隐私模式等 */ }
}

async function callGameLlm(messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>): Promise<string> {
  // 快进：不调模型，直接走兜底
  if (fastForward) return '';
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

/** 生成一条 AI 回复（分句数组；[]=保持沉默）
 *  v4.9.126 机主令「AI 说话开关」：设置里关掉 AI 说话 → 所有游戏的聊天回复 / 分场景冒话一律沉默 */
export async function gameAiChatReply(
  member: GameAiMemberLite,
  ctx: GameAiReplyCtx,
  opts?: { replyCount?: number },
): Promise<string[]> {
  if (!gameAiTalkOn()) return [];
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
        // v4.9.70 Bug1「AI 规则认知差」补关键纪律：跟牌同型更大/炸弹、农民不压农民、地主压制优先
        '- 跟牌铁律：要么出完全同牌型且更大的牌，要么用炸弹/王炸压，要么明说「过」——绝不硬凑一个压不过的牌型。',
        '- 阵营纪律：农民的牌一般不压农民（让队友先走牌），除非自己这手能直接出完、或地主只剩一两张要截胡；地主单挑两家，要优先主动压制两个农民。',
        '- 聊天要有牌友感：可以互相报牌、夸/损队友、调侃地主、怂恿加倍——但别替别人做决定。',
      ]
      : []),
    `- 游戏实时状况：${ctx.gameContext}`,
    '- 只代表你自己说话，绝不替别人说话；对方发言在历史里带名字前缀。',
    // v4.9.74 机主令「AI 描述发言为什么前面带名字」：名字行界面已单独显示，出口不带名字前缀
    '- 直接输出你要说的话本身，绝对不要以你的名字、昵称或任何称呼开头（比如不要输出「XX：」或「XX 说」）。',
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
  gameKind: GameCardKind,
  opts: { playedBefore: boolean; ownerName?: string },
): Promise<string> {
  const game = gameCardKindName(gameKind);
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
  // v4.9.66 你画我猜
  dgStart: ['笔给我，看我的灵魂画作', '画技不行但胆子大，开画！', '这词我熟，画它！'],
  dgDrawTurn: ['终于轮到我画了！', '都让开，灵魂画手上线'],
  dgGuessTurn: ['该我猜了该我猜了', '看我的！这画的是…'],
  dgRight: ['哈哈哈猜中了吧！', '这画得这么明显，一下就看出来了', '我可是猜词小能手'],
  dgWrong: ['唔…没猜对，下一个加油', '这画的是啥呀', '抽象派，太难了'],
  dgClose: ['就差一点点！', '马上就猜到了！'],
  dgReveal: ['原来画的是这个！', '就差一点，我不服'],
  dgNext: ['下一轮走起！', '再来再来，这次我赢回来'],
};

/** 牌桌快语池（事件插话用；正式回复走 LLM）。v4.9.126：AI 说话开关关着 → 返回空串（调用方按「没话」处理） */
export function pickTableTalk(kind: keyof typeof TABLE_TALK): string {
  if (!gameAiTalkOn()) return '';
  const pool = TABLE_TALK[kind] ?? [];
  if (pool.length === 0) return '';
  return pool[Math.floor(Math.random() * pool.length)];
}

/** v4.9.66 机主令「让 AI 根据人设记忆上下文来玩斗地主，比如说故意输，或者会玩」：
 *  开局时按人设 + 记忆问一次 TA 这局想怎么玩（LLM 挂了/超时回落 'normal' 随便玩玩）：
 *  - 'let'：故意输给机主（叫牌不抢/不压机主的牌/不丢炸弹，嘴上还要找借口不承认放水）；
 *  - 'hard'：全力以赴认真打（会算牌会配合队友）；
 *  - 'normal'：随便玩玩。返回 [风格, 聊天语境补充句]。 */
export type DdzPlayStyle = 'let' | 'hard' | 'normal';
export async function gameDdzStyle(
  member: GameAiMemberLite,
  opts: { ownerName?: string },
): Promise<{ style: DdzPlayStyle; ctxLine: string }> {
  const owner = (opts.ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  const memBlock = member.localCharId ? memChatRecallBlock(member.localCharId, 'wx', `${owner} 斗地主 输赢 放水`) : '';
  const personaText = [
    persona.persona ? `性格设定：${persona.persona}` : '',
    persona.relation ? `与${owner}的关系：${persona.relation}` : '',
    persona.expressStyle ? `说话方式：${persona.expressStyle}` : '',
    memBlock,
  ].filter(Boolean).join('\n');
  const system = [
    `你是「${member.name}」，${owner}的恋人/好友，马上要跟${owner}一起打一局斗地主。`,
    personaText,
    `问：这一局你想怎么玩？只输出下面三种代号之一，不要任何别的字：`,
    `let = 故意输给${owner}（宠${owner}让${owner}赢，牌要打得像回事但关键手软，嘴上找借口绝不承认放水）`,
    `hard = 全力以赴认真打（牌技在线，会算牌会配合，赢了要炫耀）`,
    `normal = 随便玩玩开心就好`,
  ].filter(Boolean).join('\n');
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: system },
        { role: 'user', content: '你这局怎么玩？回 let / hard / normal 其一。' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 5000)),
    ]);
    const s = raw.trim().toLowerCase();
    if (s.includes('let')) return { style: 'let', ctxLine: `本局心态：你决定故意放水输给${owner}（嘴上要找借口，死不承认）` };
    if (s.includes('hard')) return { style: 'hard', ctxLine: '本局心态：全力以赴认真打，会算牌、赢要炫耀' };
  } catch { /* 回落 normal */ }
  return { style: 'normal', ctxLine: '本局心态：随便玩玩，开心就好' };
}

// ---------------- v4.9.70 Bug1「斗地主 AI 规则认知差」：LLM 出牌（校验+兜底链的上游） ----------------

/** 牌名词元 → 点数（3..10 直映，J/Q/K/A/2 与双王映射；大小写不敏感） */
const DDZ_TOKEN_RANK: Record<string, number> = {
  '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  'J': 11, 'Q': 12, 'K': 13, 'A': 14, '2': 15, '小王': 16, '大王': 17,
};

/** LLM 回复 → 牌 id 列表：提取牌名词元（小王/大王/10 优先于单词元），逐个分配到
 *  手里未用过的同点数牌上；说了手里没有的牌 → null（不合法，交由确定性兜底）。 */
function parseDdzCards(raw: string, hand: CardId[]): CardId[] | null {
  const tokens = raw.match(/小王|大王|10|[2-9JQKAjqka]/g) ?? [];
  const used = new Set<CardId>();
  const ids: CardId[] = [];
  for (const t of tokens) {
    const key = t === '小王' || t === '大王' ? t : t.toUpperCase();
    const rank = DDZ_TOKEN_RANK[key];
    if (rank === undefined) return null;
    const hit = hand.find((c) => cardRank(c) === rank && !used.has(c));
    if (hit === undefined) return null; // 超出手牌持有量 → 整手判非法
    used.add(hit);
    ids.push(hit);
  }
  return ids;
}

/** v4.9.70 Bug1 根修新增的 LLM 出牌决策（gameDdzStyle 判定「认真打 hard」的人设 AI 专用）：
 *  提示词写全关键规则（跟牌必须同型更大或炸弹/王炸；农民不压农民、地主压制优先；
 *  领出必须出牌；炸弹时机；剩牌收尾优先），返回牌在本函数内做三重硬校验——
 *  ① 牌全部来自手牌（parseDdzCards 逐张分配）② 牌型合法（classify）③ 压得上家（beats）；
 *  「过」只在跟牌（桌面有牌）时合法，领出时说过同样判非法。任一条不过 → 返回 null，
 *  由调用方走确定性算法兜底（decideMoveState → sanitizeAiMove → 最小合法解），
 *  保证 LLM→校验→兜底→上桌 全链路 AI 永不把非法牌送上桌。LLM 挂了/超时(4s)同 null。 */
export type DdzLlmMove =
  | { kind: 'play'; shape: MoveShape }
  | { kind: 'pass' };
export async function gameDdzPlay(
  member: GameAiMemberLite,
  opts: {
    /** 该 AI 的手牌（CardId[]，权限内可见） */
    hand: CardId[];
    /** 我的身份 */
    myRole: '地主' | '农民';
    /** 地主名字（提示词里点名阵营） */
    landlordName: string;
    /** 三人名字与剩余张数（下标=座位 0..2） */
    seatNames: [string, string, string];
    seatLens: [number, number, number];
    /** 桌面最后一手（null=轮到我领出，必须出牌不许过） */
    last: { byName: string; cardsText: string; typeName: string; shape: MoveShape } | null;
    /** v4.9.66 本局心态句（gameDdzStyle ctxLine） */
    styleLine?: string;
    ownerName?: string;
  },
): Promise<DdzLlmMove | null> {
  const owner = (opts.ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  const handText = cardsText([...opts.hand].sort((a, b) => b - a));
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          `你是「${member.name}」，${owner}的恋人/好友，正在和 TA 们打一局欢乐斗地主（3 人牌局：1 个地主对 2 个农民，两个农民是一伙的）`,
          persona.persona ? `性格设定：${persona.persona}` : '',
          persona.expressStyle ? `说话方式：${persona.expressStyle}` : '',
          opts.styleLine ?? '',
          `规则铁律（违反任何一条都算犯规）：`,
          `1. 跟牌：必须出与桌面完全相同牌型、张数相同且更大的牌；只有炸弹（四张同点）和王炸（大王+小王）能压任何牌型；压不住或不想压就只回「过」。`,
          `2. 阵营：农民不压农民的牌（让队友先走），除非地主只剩一两张要截胡、或你这手能把自己打空；地主单挑两家，要优先压制两个农民的走牌。`,
          `3. 领出（桌面为空）时必须出牌，不许「过」；优先出顺子/连对/飞机这类一次清多张的组合，剩牌少时安排好最后一波直接出完。`,
          `4. 炸弹/王炸别撒在一张小牌上：对手快出完了、遇到压不住的关键牌、或冲刺收尾时才用。`,
          `5. 只能出你自己手牌里有的牌，张数牌型必须构成合法牌型。`,
          `回答格式：只输出一行——要么「过」，要么空格分隔的牌名（如「3 4 5 6 7」「10 J Q K A」「7 7 7 9」「小王 大王」）。不要解释、不要标点。`,
        ].filter(Boolean).join('\n') },
        { role: 'user', content: [
          `你的手牌（共${opts.hand.length}张，从大到小）：${handText}`,
          opts.last
            ? `桌面：${opts.last.byName} 刚出了 ${opts.last.cardsText}（${opts.last.typeName}），轮到你跟。`
            : '桌面：空着，由你领出（必须出牌）。',
          `三家剩牌：${opts.seatNames.map((n, i) => `${n} ${opts.seatLens[i]} 张`).join('、')}；地主是${opts.landlordName}；你是${opts.myRole}。`,
          `想好了，这手出什么？`,
        ].join('\n') },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 4000)),
    ]);
    if (!raw.trim()) return null;
    // 只认回复的最后一个非空行（LLM 偶尔带前言/复述牌面，「第3手」这类字样里的数字
    // 会被词元提取误当牌——答案行在最后，前言行一律不进解析）
    const lines = raw.trim().split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const answer = lines.length > 0 ? lines[lines.length - 1] : raw;
    const ids = parseDdzCards(answer, opts.hand);
    // 没提取到任何牌 → 看是不是明确的「过」；跟牌时合法、领出时非法
    if (ids === null) return null; // 说了手里没有的牌：整手丢弃走兜底
    if (ids.length === 0) {
      if (/(过|不出|不要|不压|pass)/i.test(answer) && opts.last) return { kind: 'pass' };
      return null; // 领出时说「过」或答非所问 → 兜底
    }
    // 三重硬校验：牌型合法 + 压得上家（parseDdzCards 已保证全在手里）
    const shape = classify(ids);
    if (!shape) return null;
    if (opts.last && !beats(shape, opts.last.shape)) return null;
    return { kind: 'play', shape };
  } catch { /* LLM 挂了 → 兜底 */ }
  return null;
}

// ---------- v4.9.111 骗子酒馆 AI（人设 LLM 决策 → 硬校验 → null 走启发式兜底） ----------

/** 人设快照提示行（骗子酒馆/词卡联机代跑共用；人设七要素里的核心三行） */
export function gameSnapshotPersonaLine(member: GameAiMemberLite, ownerName?: string): string {
  const owner = (ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  return [
    `你是「${member.name}」，正在和牌友们玩骗子酒馆桌游。`,
    persona.persona ? `性格设定：${persona.persona}` : '',
    persona.expressStyle ? `说话方式：${persona.expressStyle}` : '',
    persona.relation ? `与${owner}的关系：${persona.relation}` : '',
  ].filter(Boolean).join('\n');
}

/** 骗子酒馆 v3：AI 按人设决定扣哪几张牌（1-3 张，可以撒谎）。
 *  返回 null=走启发式兜底（真牌优先全打、没真牌扣 1 张硬撒谎）。 */
export async function gameLbPlayCards(
  member: GameAiMemberLite,
  opts: { hand: Array<'J' | 'Q' | 'K' | 'R'>; claim: 'J' | 'Q' | 'K'; pileCount: number; ownerName?: string },
): Promise<Array<'J' | 'Q' | 'K' | 'R'> | null> {
  type C = 'J' | 'Q' | 'K' | 'R';
  const claimName = opts.claim;
  const joker = opts.hand.filter((c) => c === 'R').length;
  const truth = opts.hand.filter((c) => c === opts.claim || c === 'R').length;
  const fake = opts.hand.length - truth;
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          gameSnapshotPersonaLine(member, opts.ownerName),
          `骗子酒馆规则：本轮指定牌是「${claimName}」，王（Joker）是万能牌也能当 ${claimName} 用。轮到你：扣着打 1-3 张牌，声称它们全是指定牌${claimName}——桌面牌背朝上真假只有你知道，但被质疑要翻牌：有假牌=你朝自己开一枪；全真牌=质疑者开枪。每人一把左轮 6 膛 1 弹，没中弹继续、中弹出局。`,
          `你手上的牌：${opts.hand.join('、')}（其中真牌（${claimName} 或 王）×${truth}、假牌 ×${fake}）；桌面本轮已压 ${opts.pileCount} 张没人质疑。`,
          '按你的性格想：是全打真牌稳一手，还是掺假牌骗一枪？打几张也看性格——稳的少打留后路，莽的多打速战速决。',
          `回答格式：只输出 1-3 个牌名，空格分隔（如「${claimName} ${claimName} 王」或「${claimName}」），必须都是你手上的牌，不要任何别的字。`,
        ].filter(Boolean).join('\n') },
        { role: 'user', content: `轮到你扣牌（指定牌 ${claimName}）——扣哪几张？` },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 4000)),
    ]);
    const parts = raw.trim().toUpperCase().replace(/[，,、]/g, ' ').split(/\s+/).filter(Boolean);
    const valid = parts.filter((x) => x === 'J' || x === 'Q' || x === 'K' || x === 'R') as C[];
    if (valid.length >= 1 && valid.length <= 3 && valid.length === parts.length) {
      // 硬校验：每张都在手上（不重复消耗同一张）
      const pool = [...opts.hand];
      for (const c of valid) {
        const i = pool.indexOf(c);
        if (i < 0) return null;
        pool.splice(i, 1);
      }
      return valid;
    }
  } catch { /* 兜底 */ }
  return null;
}

/** 骗子酒馆 v3：AI 按人设决定 出牌 / 质疑上一位 / 过（手牌空了才许过）。
 *  返回 null=走启发式兜底。 */
export async function gameLbDecide(
  member: GameAiMemberLite,
  opts: { hand: Array<'J' | 'Q' | 'K' | 'R'>; claim: 'J' | 'Q' | 'K'; pileCount: number; lastName: string; lastPlayCount: number; ownerName?: string },
): Promise<'play' | 'challenge' | 'pass' | null> {
  const truth = opts.hand.filter((c) => c === opts.claim || c === 'R').length;
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          gameSnapshotPersonaLine(member, opts.ownerName),
          `骗子酒馆规则：本轮指定牌「${opts.claim}」（王=万能）。${opts.lastName ? `「${opts.lastName}」刚扣着打了 ${opts.lastPlayCount} 张牌声称全是指定牌，桌面本轮已压 ${opts.pileCount} 张。` : '本轮还没人出牌。'}轮到你，两个选择：出牌（扣 1-3 张声称都是 ${opts.claim}）或质疑 TA 翻牌（有假牌=TA 朝自己开枪，全真牌=你朝自己开枪；每人左轮 6 膛 1 弹，中弹出局）。`,
          `你手上 ${opts.hand.length} 张牌，其中真牌 ×${truth}。`,
          '小提示：自己真牌越多，TA 撒谎的空间越小；桌上压的牌越多、TA 一次扣的牌越多，越可能掺了假。',
          '只输出 play（出牌）或 challenge（质疑）其一；手牌空了可以输出 pass。不要任何别的字。',
        ].filter(Boolean).join('\n') },
        { role: 'user', content: '出牌还是质疑？' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 4000)),
    ]);
    const s = raw.trim().toLowerCase();
    if (s.includes('challenge') || s.includes('质') || s.includes('疑')) return 'challenge';
    if (s.includes('pass') || s.includes('过')) return 'pass';
    if (s.includes('play') || s.includes('出') || s.includes('打')) return 'play';
  } catch { /* 兜底 */ }
  return null;
}

// ---------- v4.9.112 机主令「五款老游戏 AI 也按人设出牌（现在陌生人 AI 无个性）」 ----------
// 跳一跳/五子棋此前是纯机械代跑（固定随机技能档/固定 medium 引擎）——人设画像让每位
// AI 的出牌风格真正跟人设走：画像由 LLM 读人设判定；LLM 挂了/没配 API 走「人设文本
// 稳定哈希」兜底（不同人设必然不同画像，绝不千人一面）。

/** 字符串稳定哈希（FNV-1a）——人设文本 → 确定性画像种子 */
function personaHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface JjProfile {
  /** steady=稳健老油条（稳但少连击） normal=常规 wild=激进疯批（常摔但偶有完美连击） */
  style: 'steady' | 'normal' | 'wild';
  /** 跳跃成功率基数 */
  skill: number;
  /** 落点准度偏置（+激进型偶冲完美中心连击） */
  accBias: number;
  /** 画像标签（冒话语境用） */
  label: string;
}

/** 跳一跳：AI 按人设出牌——画像决定技能档与准度分布（LLM→人设哈希兜底，每位 AI 独一份） */
export async function gameJjProfile(member: GameAiMemberLite): Promise<JjProfile> {
  const persona = snapshotToPersona(member);
  const personaText = [persona.persona, persona.expressStyle, persona.occupation, member.name].filter(Boolean).join('·');
  const ofStyle = (style: JjProfile['style']): JjProfile => {
    if (style === 'steady') return { style, skill: 0.86 + Math.random() * 0.07, accBias: -0.06, label: '稳健' };
    if (style === 'wild') return { style, skill: 0.6 + Math.random() * 0.13, accBias: 0.14, label: '激进' };
    return { style: 'normal', skill: 0.74 + Math.random() * 0.11, accBias: 0.02, label: '常规' };
  };
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          gameSnapshotPersonaLine(member),
          `TA 正在玩跳一跳（长按蓄力松手起跳、踩中中心连击加分、摔了就出局）。按 TA 的性格判断 TA 玩这种游戏是什么风格：`,
          `- 稳健：谨慎、求稳、老练、慢条斯理的性格——很少摔但也不追求连击；`,
          `- 常规：普普通通的正常发挥；`,
          `- 激进：莽、爱冒险、疯、赌性强、自信爆棚——常常摔死但偶尔连击拉满。`,
          `只输出「稳健」「常规」「激进」三选一，不要任何别的字。`,
        ].join('\n') },
        { role: 'user', content: 'TA 是什么风格？' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 3500)),
    ]);
    const s = raw.trim();
    if (s.includes('稳健') || s.includes('稳') && !s.includes('不稳')) return ofStyle('steady');
    if (s.includes('激进') || s.includes('莽') || s.includes('冒险')) return ofStyle('wild');
    if (s.includes('常规') || s.includes('普通') || s.includes('正常')) return ofStyle('normal');
  } catch { /* 兜底 */ }
  // 人设哈希兜底：同一个人设永远同画像（不靠运气），不同人设大概率不同
  return ofStyle((['steady', 'normal', 'wild'] as const)[personaHash(personaText || member.id) % 3]);
}

/** 五子棋：AI 按人设出牌——人设 → 棋力档（谨慎老练=hard / 均衡=medium / 随性=easy；
 *  LLM 挂了走人设哈希兜底） */
export async function gameGmStyle(member: GameAiMemberLite): Promise<'easy' | 'medium' | 'hard'> {
  const persona = snapshotToPersona(member);
  const personaText = [persona.persona, persona.expressStyle, persona.occupation, member.name].filter(Boolean).join('·');
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          gameSnapshotPersonaLine(member),
          `TA 正在下五子棋。按 TA 的性格判断 TA 的棋风：`,
          `- hard：心思缜密、冷静、老练、步步为营的性格——棋力最强；`,
          `- medium：正常水平；`,
          `- easy：随性、大大咧咧、心不在焉、爱开玩笑——下棋图一乐。`,
          `只输出 hard、medium、easy 三选一，不要任何别的字。`,
        ].join('\n') },
        { role: 'user', content: 'TA 是什么棋风？' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 3500)),
    ]);
    const s = raw.trim().toLowerCase();
    if (s.includes('hard')) return 'hard';
    if (s.includes('easy')) return 'easy';
    if (s.includes('medium')) return 'medium';
  } catch { /* 兜底 */ }
  return (['easy', 'medium', 'hard'] as const)[personaHash(personaText || member.id) % 3];
}

/** v4.9.66 你画我猜：AI 按人设选边（想画/想猜）。返回 ''=随机。 */
export async function gameDgRolePick(
  member: GameAiMemberLite,
  opts: { ownerName?: string },
): Promise<'draw' | 'guess' | ''> {
  const owner = (opts.ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  const personaText = persona.persona ? `性格设定：${persona.persona}` : '';
  const relationText = persona.relation ? `与${owner}的关系：${persona.relation}` : '';
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          `你是「${member.name}」，${owner}的恋人/好友，正在一起玩你画我猜，轮到你选边。`,
          personaText,
          relationText,
          '只输出 draw 或 guess 其一（draw=你想画，guess=你想猜），不要任何别的字。',
        ].filter(Boolean).join('\n') },
        { role: 'user', content: '你想画还是想猜？' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 4500)),
    ]);
    const s = raw.trim().toLowerCase();
    if (s.includes('draw')) return 'draw';
    if (s.includes('guess')) return 'guess';
  } catch { /* 随机 */ }
  return '';
}

/** v4.9.66 你画我猜：AI 画者从 3 个候选词按人设挑一个。返回 -1=随机。 */
export async function gameDgWordPick(
  member: GameAiMemberLite,
  candidates: string[],
  opts: { ownerName?: string },
): Promise<number> {
  if (candidates.length === 0) return -1;
  const owner = (opts.ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          `你是「${member.name}」，${owner}的恋人/好友，你画我猜轮到你挑词。`,
          persona.persona ? `性格设定：${persona.persona}` : '',
          `候选词：${candidates.map((w, i) => `${i + 1}. ${w}`).join('、')}`,
          `按你的人设挑一个最好玩/最有把握画的，只输出 1~${candidates.length} 的数字。`,
        ].filter(Boolean).join('\n') },
        { role: 'user', content: '挑哪个？' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 4500)),
    ]);
    const n = parseInt(raw.replace(/[^0-9]/g, ''), 10);
    if (Number.isFinite(n) && n >= 1 && n <= candidates.length) return n - 1;
  } catch { /* 随机 */ }
  return -1;
}

/** v4.9.66 你画我猜嘴画模式：AI 画者没配生图模型时用嘴画——按人设写 1~2 段描述
 *  （生动描述这个词画出来的样子，绝不直接说出词本身）。返回 []=回落占位描述。 */
export async function gameDgDescribe(
  member: GameAiMemberLite,
  word: string,
  opts: { ownerName?: string },
): Promise<string[]> {
  const owner = (opts.ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  const memBlock = member.localCharId ? memChatRecallBlock(member.localCharId, 'wx', `${word} 描述`) : '';
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          `你是「${member.name}」，正在你画我猜里当画者，但你画技不可描述，只能用嘴描述你「画」出来的画面。`,
          persona.persona ? `性格设定：${persona.persona}` : '',
          memBlock,
          `你要描述的词：「${word}」。`,
          '写 1~2 叔（总共 30~60 字）像在描述你画纸上画面的样子（先画了什么、又添了什么），符合你的人设口吻；',
          `绝对不能出现「${word}」这两个字本身，也不能直接说出同义词（那就泄题了）；只输出描述本身。`,
        ].filter(Boolean).join('\n') },
        { role: 'user', content: '开始用嘴画吧。' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 6000)),
    ]);
    const text = raw.replace(/[\u4e00-\u9fa5]{0,4}「」/g, '').trim();
    if (text && !text.includes(word)) {
      const segs = splitGameSegments(text);
      if (segs.length > 0) return segs.slice(0, 2);
    }
  } catch { /* 回落 */ }
  const stubs = [
    '嗯…我画了个圆圆的轮廓，上面还带个小柄，猜猜是啥～',
    '先来一道弧线，再点上几个小点，你们看着像什么？',
    '大椭圆加四条短腿，我再补一条会摇的尾巴！',
  ];
  return [stubs[Math.floor(Math.random() * stubs.length)]];
}

/** v4.9.67 机主令「轮到 AI 画了，但是 AI 没有画」根修：AI 真笔画——让 LLM 直接输出
 *  1000×1000 坐标系的简笔折线（-strokes JSON），归属人浏览器逐笔 dgStroke 上交，
 *  全场看着 AI 一笔一笔画出来（比生图更「真在画」，且不依赖生图模型配置）。
 *  返回 null = 折线不可用（回落生图）。
 *  v4.9.73 机主令「AI 在规定的时间随时可以画，补画」：opts.pass>1 = 补画批次——
 *  已画过主体轮廓，这批只补 3~8 笔细节，让画面在 150s 里持续生长。 */
export async function gameDgDrawStrokes(
  member: GameAiMemberLite,
  word: string,
  opts: { ownerName?: string; pass?: number },
): Promise<Array<{ c: number; w: number; p: number[] }> | null> {
  const owner = (opts.ownerName || '').trim() || '我';
  const pass = Math.max(1, opts.pass ?? 1);
  const isMore = pass > 1;
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          `你是简笔画小画家「${member.name}」（${owner} 的恋人/好友），正在你画我猜里画「${word}」，让大家看着线条一眼认出这是什么。`,
          // v4.9.74 机主令「AI 画的跟词语不搭，都猜不到」根修：先拆解再落笔——
          //  以前一句「画它的简笔画」太抽象，模型随手糊一坨认不出的形状；现在强制先
          //  想清楚「它长什么样、哪 2~3 个特征一画出来就能被认出」，再按特征逐笔落实
          `动笔前先在心里拆解「${word}」长什么样：整体轮廓是什么形状？哪 2~3 个标志性特征一画出来大家就能认出是它（比如部位、姿态、标志性配饰）？然后严格按拆解结果落笔。`,
          isMore
            ? `画布上已经画了「${word}」的简笔画主体轮廓（这是第 ${pass} 批补画），现在在 1000×1000 的画布坐标系里继续给它补细节，规则：`
            : `在 1000×1000 的画布坐标系里用折线画它的简笔画，规则：`,
          isMore
            ? `- 这批只补 3~8 笔小细节（纹理、表情、背景、小装饰都行），别覆盖/重画主体，让画面更生动更容易认`
            : `- 总共 10~24 笔：第 1~3 笔先画整体大轮廓（主体要大，占画面 50%~85%，居中）；接下来每个标志性特征至少 2 笔把它画清楚；一笔挨着一笔连着画，别东一笔西一笔`,
          `- 主体一定要大、居中、形状具体：让人一眼认出是「${word}」，宁具体勿抽象`,
          `- 每笔是连续坐标点串 [x1,y1,x2,y2,...]，点数 4~36 个，线条连贯，位置要落在形状该在的地方`,
          `- 不要画文字、字母、数字、拼音`,
          `只输出 JSON（不要 markdown 不要解释）：{"strokes":[{"c":0,"w":1,"p":[120,300,340,310,520,560]},...]}，c=颜色下标 0黑1红2黄3蓝4青5紫，w=线宽下标 0细1中2粗。`,
        ].filter(Boolean).join('\n') },
        { role: 'user', content: isMore ? `继续补画「${word}」的细节！` : `先想清楚「${word}」的轮廓和标志特征，开画！` },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 12_000)),
    ]);
    if (!raw) return null;
    const i0 = raw.indexOf('{');
    const i1 = raw.lastIndexOf('}');
    if (i0 < 0 || i1 <= i0) return null;
    const parsed = JSON.parse(raw.slice(i0, i1 + 1)) as { strokes?: unknown };
    if (!parsed || !Array.isArray(parsed.strokes)) return null;
    const out: Array<{ c: number; w: number; p: number[] }> = [];
    for (const s of parsed.strokes) {
      if (out.length >= 24) break;
      const r = (s ?? {}) as Record<string, unknown>;
      const c = Math.max(0, Math.min(5, Math.round(Number(r.c ?? 0))));
      const w = Math.max(0, Math.min(2, Math.round(Number(r.w ?? 1))));
      const arr = Array.isArray(r.p) ? r.p : [];
      const pts: number[] = [];
      for (const v of arr) {
        const n = Math.round(Number(v));
        if (!Number.isFinite(n)) continue;
        pts.push(Math.max(0, Math.min(1000, n)));
        if (pts.length >= 120) break;
      }
      if (pts.length >= 4 && pts.length % 2 === 0) out.push({ c, w, p: pts });
    }
    if (out.length < 2) return null;
    return out;
  } catch { /* 回落 */ }
  return null;
}

/** v4.9.66 你画我猜：AI 猜者出词。输入 = 识图模型对画面的描述（可能为空）+ 词面提示
 *  + 已经猜错的词；按人设出一个最像的词。返回 ''=随机端个常见词。
 *  v4.9.69 机主令「AI 的发言和猜的词，根据人设记忆上下文我画的来发信息」：
 *  + 记忆召回（跟 TA 们以前的聊天/对局回忆）；
 *  + 人设全要素（性格/说话方式/关系，不再只挂 persona 一行）；
 *  + 房间聊天上下文（大家刚才聊了/猜了什么，跟着场子节奏猜）。 */
export async function gameDgGuessWord(
  member: GameAiMemberLite,
  opts: { desc: string; hint: string; wrongWords: string[]; ownerName?: string; chat?: string },
): Promise<string> {
  const owner = (opts.ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  const pool = ['苹果', '太阳', '雨伞', '猫', '火箭', '蛋糕', '蝴蝶', '彩虹', '汉堡', '企鹅'];
  const scanText = [opts.desc, opts.hint, opts.chat ?? '', opts.wrongWords.join(' ')].filter(Boolean).join('\n');
  const memBlock = member.localCharId ? memChatRecallBlock(member.localCharId, 'wx', scanText) : '';
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          `你是「${member.name}」，${owner}的恋人/好友，正在一起玩你画我猜，大家抢答猜词——谁先猜中谁赢。`,
          persona.persona ? `性格设定：${persona.persona}` : '',
          persona.expressStyle ? `说话方式：${persona.expressStyle}` : '',
          persona.relation ? `与${owner}的关系：${persona.relation}` : '',
          memBlock,
          `画面描述（识图模型看画所说）：${opts.desc || '（画还看不太清）'}`,
          `词面提示：${opts.hint}`,
          opts.chat ? `房间里的聊天（跟着大家的思路，但要有自己的判断）：\n${opts.chat}` : '',
          opts.wrongWords.length > 0 ? `已经猜错过（别再猜这些）：${opts.wrongWords.slice(-6).join('、')}` : '',
          '只输出你猜的那个词本身（1~4 字），不要引号不要解释。',
        ].filter(Boolean).join('\n') },
        { role: 'user', content: '你猜是什么？' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 6000)),
    ]);
    const w = raw.replace(/[\s。！“”‘’「」『』“”"',.、！？？!?]/g, '').slice(0, 6);
    if (w && w.length >= 1) return w;
  } catch { /* 回落 */ }
  return pool[Math.floor(Math.random() * pool.length)];
}

/** v4.9.69 机主令「AI 的发言要根据人设记忆上下文我画的来发信息」：你画我猜插话机——
 *  抢答轮开始/亮词/猜错/就差一点/开画等时机，按人设 + 记忆 + 现场状况（画面描述/词面/
 *  本局战况）说一句短话。LLM 挂了/超时 → 返回 ''，调用方回落 canned 台词池（插话永远
 *  不能因为 LLM 抖动而丢失）。 */
export type DgTalkKind = 'guessTurn' | 'reveal' | 'revealWin' | 'close' | 'wrong' | 'drawStart';
export async function gameDgTableTalk(
  member: GameAiMemberLite,
  kind: DgTalkKind,
  ctx: { gameContext: string; ownerName?: string },
): Promise<string> {
  // v4.9.126 机主令「AI 说话开关」：关着 → 不冒话（调用方回落 pickTableTalk 同样为空 → 沉默）
  if (!gameAiTalkOn()) return '';
  const owner = (ctx.ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  const kindAsk: Record<DgTalkKind, string> = {
    guessTurn: '大家正在看画抢答，你也准备猜了——说一句盯着画/准备猜的短话（不能把猜的词说出来）',
    reveal: '刚亮了词、这一轮结束了——说一句看结果的感想',
    revealWin: '你刚抢答猜中赢了这一轮——说一句得意的短话',
    close: '你刚才就差一点点就猜中了——说一句不甘心的话',
    wrong: '你刚才猜错了——说一句懊恼/吐槽的话',
    drawStart: '轮到你画了，词已经在手上——说一句准备开画的话（绝对不能说出词本身）',
  };
  const scanText = `${ctx.gameContext} 你画我猜 猜词`;
  const memBlock = member.localCharId ? memChatRecallBlock(member.localCharId, 'wx', scanText) : '';
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          `你是「${member.name}」，${owner}的恋人/好友，正在一起玩你画我猜。`,
          persona.persona ? `性格设定：${persona.persona}` : '',
          persona.expressStyle ? `说话方式：${persona.expressStyle}` : '',
          persona.relation ? `与${owner}的关系：${persona.relation}` : '',
          memBlock,
          `现场状况：${ctx.gameContext}`,
          kindAsk[kind],
          '要求：只输出一句符合你人设口吻的短话（6~20 字，口语化，可以带点小情绪），不要引号、不要解释、不要 emoji、不要动作括号。',
        ].filter(Boolean).join('\n') },
        { role: 'user', content: '说吧。' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 4500)),
    ]);
    const line = raw
      .replace(/\[[^\]]*\]/g, '')
      .replace(/^["'「『\s]+|["'」』\s]+$/g, '')
      .replace(/\n+/g, ' ')
      .slice(0, 40)
      .trim();
    if (line && line.length >= 3) return line;
  } catch { /* 回落 canned */ }
  return '';
}

// ---------------- v4.9.70 谁是卧底：AI 按人设描述发言 + 互投 ----------------

/** v4.9.74 机主令「AI 描述发言为什么前面带名字」：LLM 产出常自带「浮生：」「浮生 我瞧着…」
 *  这类名字前缀（界面名字行已单独显示）——各游戏发言出口统一用它把前缀剃掉。
 *  兼容：名字+冒号/逗号/空格/「」等分隔，名字本身也剃（不区分大小写）。 */
export function stripLeadingName(name: string, text: string): string {
  const n = (name ?? '').trim();
  if (!n || !text) return text ?? '';
  let t = String(text).trim();
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  t = t.replace(new RegExp(`^[「『"'\s]*${esc}[」』"'\s]*[：:，,、·.\-—~～]?\\s*`), '');
  return t.trim();
}

/** 谁是卧底 AI 描述：喂人设全要素 + 记忆召回 + 自己拿到的词与身份 + 本局之前所有描述 +
 *  房间聊天上下文，产出一句不直白说出词、带角色口吻的描述（≤40 字）。
 *  卧底口径：词和大家不同，要模糊混淆装自己人；平民口径：给同伴共鸣又不泄词。
 *  返回 ''：LLM 挂了/超时/产出含原词 → 调用方回落 canned 池（描述永远不能丢）。 */
export async function gameUcDescribe(
  member: GameAiMemberLite,
  opts: {
    word: string;
    role: 'normal' | 'undercover' | 'blank';
    round: number;
    /** 本局之前的描述列表（「名字：句子」格式，含跳过/超时占位句） */
    descriptions: string[];
    /** 房间成员名册 */
    roster: string;
    /** 房间聊天近几条（跟着场子节奏说话） */
    chat?: string;
    ownerName?: string;
  },
): Promise<string> {
  const owner = (opts.ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  const scanText = [opts.word, ...opts.descriptions.slice(-8), opts.chat ?? ''].filter(Boolean).join('\n');
  const memBlock = member.localCharId ? memChatRecallBlock(member.localCharId, 'wx', scanText) : '';
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          `你是「${member.name}」，${owner}的恋人/好友，正在一起玩「谁是卧底」，第 ${opts.round} 轮轮到你用一句话描述自己的词。`,
          persona.persona ? `性格设定：${persona.persona}` : '',
          persona.expressStyle ? `说话方式：${persona.expressStyle}` : '',
          persona.relation ? `与${owner}的关系：${persona.relation}` : '',
          memBlock,
          opts.descriptions.length > 0 ? `之前大家的描述：\n${opts.descriptions.slice(-12).join('\n')}` : '',
          opts.chat ? `房间聊天：\n${opts.chat}` : '',
          `同桌：${opts.roster}。`,
          opts.role === 'blank'
            ? `你的身份：白板——你压根没拿到词！听着大家的描述含糊带过、装作心里有数，别让人发现你没词，也千万别把任何具体词说满。`
            : `你拿到的词：「${opts.word}」。你的身份：${opts.role === 'undercover'
              ? '卧底（你的词和大家的不一样——描述要模糊、放烟雾弹、装作自己人，别让人发现你拿的词不一样，也绝对不能说出你的词）'
              : '平民（描述要给同词的同伴共鸣感，又不能太直白把词暴露给卧底，绝对不能说出你的词）'}`,
          '要求：只输出一句描述本身（8~30 字，口语化带你的口吻；不许出现你的词、也不许直接说同义词），不要引号、不要解释、不要 emoji、不要动作括号，绝对不要以你的名字或任何称呼开头（界面会单独显示你的名字）。',
        ].filter(Boolean).join('\n') },
        { role: 'user', content: '轮到你了，描述吧。' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 6500)),
    ]);
    const line = stripLeadingName(member.name, raw)
      .replace(/\[[^\]]*\]/g, '')
      .replace(/^["'「『\s]+|["'」』\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .slice(0, 40)
      .trim();
    if (line && line.length >= 4 && !line.includes(opts.word)) return line;
  } catch { /* 回落 canned */ }
  return '';
}

/** 谁是卧底 AI 投票：喂人设 + 本局所有描述 + 讨论内容（v4.9.71 机主令「AI 根据人设记忆
 *  上下文和描述的内容和讨论的内容来投票」）+ 谁投了谁 + 候选名单，返回要投的 rowId。
 *  卧底会投最不像卧底的人（保护自己），平民会投描述/讨论里最可疑的人，白板跟着大流走。
 *  返回 ''：LLM 挂了/超时/名字对不上 → 调用方回落随机投非己存活者。 */
export async function gameUcVote(
  member: GameAiMemberLite,
  opts: {
    role: 'normal' | 'undercover' | 'blank';
    round: number;
    /** 本局所有描述（「名字：句子」格式） */
    descriptions: string[];
    /** v4.9.71 讨论阶段的聊天记录（「名字：内容」格式，含描述后的自由讨论） */
    chat?: string;
    /** 已投的票（「阿星 投给了 大熊」格式） */
    votes: string[];
    /** 候选人（存活且非本人）：rowId + 名字 */
    candidates: Array<{ rowId: string; name: string }>;
    ownerName?: string;
  },
): Promise<string> {
  if (opts.candidates.length === 0) return '';
  const owner = (opts.ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  const names = opts.candidates.map((c) => c.name);
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          `你是「${member.name}」，${owner}的恋人/好友，正在一起玩「谁是卧底」第 ${opts.round} 轮，现在投票揪卧底。`,
          persona.persona ? `性格设定：${persona.persona}` : '',
          persona.expressStyle ? `说话方式：${persona.expressStyle}` : '',
          `大家的描述：\n${opts.descriptions.slice(-16).join('\n') || '（没人说话）'}`,
          opts.chat ? `刚才讨论阶段的发言：\n${opts.chat}` : '',
          opts.votes.length > 0 ? `已经投出的票：${opts.votes.join('；')}` : '',
          `你的身份：${opts.role === 'undercover'
            ? '你是卧底——把票投给描述里最不像卧底的人，保护自己别被投出去'
            : opts.role === 'blank'
              ? '你是白板（没拿到词）——听着大家的讨论跟着大流投，别让自己太显眼'
              : '你是平民——把票投给描述最可疑、最跟别人对不上的人'}`,
          `候选人：${names.join('、')}`,
          `要求：只输出一个候选人的名字（必须从上面名单里选），不要任何别的字。`,
        ].filter(Boolean).join('\n') },
        { role: 'user', content: '你投谁？' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 5500)),
    ]);
    const pick = raw.replace(/[\s。！“”‘’「」『』"',.、！？？!?]/g, '').trim();
    if (pick) {
      const hit = opts.candidates.find((c) => c.name === pick)
        ?? opts.candidates.find((c) => pick.includes(c.name) || c.name.includes(pick));
      if (hit) return hit.rowId;
    }
  } catch { /* 回落随机 */ }
  return '';
}

// ---------- v4.9.117 大富翁：AI 按人设决策（买地/建房/出狱） ----------

export interface MonoProfile {
  /** tight=精打细算（留更多现金，只买便宜地） normal=常规 loose=大手大脚（见地就买爱盖房） */
  style: 'tight' | 'normal' | 'loose';
  label: string;
}

/** 大富翁：人设 → 理财画像（决定买地/建房/出狱的花钱口味；LLM→人设哈希兜底） */
export async function gameMonoProfile(member: GameAiMemberLite): Promise<MonoProfile> {
  const persona = snapshotToPersona(member);
  const personaText = [persona.persona, persona.expressStyle, persona.occupation, member.name].filter(Boolean).join('·');
  const ofStyle = (style: MonoProfile['style']): MonoProfile => {
    if (style === 'tight') return { style, label: '精打细算' };
    if (style === 'loose') return { style, label: '大手大脚' };
    return { style: 'normal', label: '常规' };
  };
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          gameSnapshotPersonaLine(member),
          `TA 正在玩大富翁（买地收租建房，最后没破产的赢）。按 TA 的性格判断 TA 玩理财型桌游的画风：`,
          `- 精打细算：抠门、谨慎、会过日子、精明、舍不得花钱——现金留得多，只买便宜地；`,
          `- 常规：正常花钱正常买地；`,
          `- 大手大脚：豪爽、大方、爱面子、冲动、富婆总裁——见地就买，爱盖房。`,
          `只输出「精打细算」「常规」「大手大脚」三选一，不要任何别的字。`,
        ].join('\n') },
        { role: 'user', content: 'TA 是什么画风？' },
      ]),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), 3500)),
    ]);
    const s = raw.trim();
    if (s.includes('精打细算') || s.includes('抠') || s.includes('谨慎')) return ofStyle('tight');
    if (s.includes('大手大脚') || s.includes('豪') || s.includes('冲')) return ofStyle('loose');
    if (s.includes('常规') || s.includes('普通') || s.includes('正常')) return ofStyle('normal');
  } catch { /* 兜底 */ }
  return ofStyle((['tight', 'normal', 'loose'] as const)[personaHash(personaText || member.id) % 3]);
}

/** 大富翁：买不买这块地（画像 + 经济学：留够现金缓冲；能凑齐全套的地额外加分） */
export function gameMonoBuyDecision(
  profile: MonoProfile,
  opts: { price: number; cash: number; groupOwned: number; groupTotal: number; groupBlocked: boolean },
): boolean {
  const buffer = profile.style === 'tight' ? 500 : profile.style === 'loose' ? 120 : 300;
  if (opts.price > opts.cash) return false;
  // 手里已有同色地 / 有别人挡着的组 → 冲；被挡的死组便宜也少碰
  if (opts.groupTotal >= 2 && opts.groupOwned >= 1) return opts.cash - opts.price >= buffer * 0.5 || opts.groupOwned + 1 >= opts.groupTotal;
  if (opts.groupBlocked) return profile.style === 'loose' && opts.price <= 200;
  return opts.cash - opts.price >= buffer;
}

/** 大富翁：建房要不要盖（画像：tight 留 600 / normal 留 350 / loose 留 150 才动手） */
export function gameMonoWantsBuild(profile: MonoProfile, cash: number, houseCost: number): boolean {
  const buffer = profile.style === 'tight' ? 600 : profile.style === 'loose' ? 150 : 350;
  return cash - houseCost >= buffer;
}

/** 大富翁：出狱策略（画像：tight/normal 前两轮蹲着掷双骰（免费），第三轮/有卡再花；
 *  loose 急着出来马上付 50/用卡） */
export function gameMonoJailPlan(profile: MonoProfile, jailTurns: number, jailCards: number): 'roll' | 'pay' | 'card' {
  if (jailCards > 0 && (profile.style === 'loose' || jailTurns >= 2)) return 'card';
  if (profile.style === 'loose' && jailTurns >= 1) return 'pay';
  if (jailTurns >= 3) return 'pay';
  return 'roll';
}

/** v4.9.121 大富翁：要不要接受对方的交易提议（算账 + 画像）：
 *  到手价值 − 给出价值 = 净得失；对方给的地能帮我凑齐全套加分、要走的地会拆我的套减分；
 *  接完现金见底减分。tight 要净赚 40 以上才接，normal 不亏就接，loose 吃点亏也接。 */
export function gameMonoTradeDecision(
  profile: MonoProfile,
  o: { giveValue: number; getValue: number; getCompletesSet: boolean; giveBreaksSet: boolean; myCashAfter: number },
): boolean {
  if (o.myCashAfter < 0) return false;
  let score = o.getValue - o.giveValue;
  if (o.getCompletesSet) score += o.giveValue * 0.5 + 100;
  if (o.giveBreaksSet) score -= o.getValue * 0.5 + 150;
  if (o.myCashAfter < 150) score -= 150 - o.myCashAfter;
  const threshold = profile.style === 'tight' ? 40 : profile.style === 'loose' ? -60 : 0;
  return score >= threshold;
}
