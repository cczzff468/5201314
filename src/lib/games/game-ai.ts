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

export function pickTableTalk(kind: keyof typeof TABLE_TALK): string {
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
 *  返回 null = 折线不可用（回落生图/嘴画）。 */
export async function gameDgDrawStrokes(
  member: GameAiMemberLite,
  word: string,
  opts: { ownerName?: string },
): Promise<Array<{ c: number; w: number; p: number[] }> | null> {
  const owner = (opts.ownerName || '').trim() || '我';
  const persona = snapshotToPersona(member);
  try {
    const raw = await Promise.race([
      callGameLlm([
        { role: 'system', content: [
          `你是简笔画小画家「${member.name}」（${owner} 的恋人/好友），正在你画我猜里画「${word}」，让大家看着线条猜出来。`,
          persona.persona ? `你的性格：${persona.persona}（画得随性一点也可以）` : '',
          `在 1000×1000 的画布坐标系里用折线画它的简笔画，规则：`,
          `- 总共 6~18 笔，先画主体轮廓，再补关键细节，让人一眼能认出来`,
          `- 每笔是连续坐标点串 [x1,y1,x2,y2,...]，点数 2~30 个，坐标 0~1000 整数，线条连贯别太抽象`,
          `- 不要画文字、字母、数字、拼音`,
          `只输出 JSON（不要 markdown 不要解释）：{"strokes":[{"c":0,"w":1,"p":[120,300,340,310,520,560]},...]}，c=颜色下标 0黑1红2黄3蓝4青5紫，w=线宽下标 0细1中2粗。`,
        ].filter(Boolean).join('\n') },
        { role: 'user', content: `开画「${word}」！` },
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
