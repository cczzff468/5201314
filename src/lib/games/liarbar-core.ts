/**
 * 骗子酒馆联机核心（v4.9.113 机主令「按新规则全面重做」——服务端权威状态机）。
 *
 * 新规则（机主令原文口径）：
 * - 每人 5 张牌；本轮指定牌为 J / Q / K 随机一张；Joker（王）是万能牌，能当指定牌用；
 * - 轮到你：扣着打出 1-3 张牌，声称它们都是本轮指定牌（真假只有自己知道）；
 *   也可以质疑上一个人的牌（不信就喊质疑翻牌）；手牌空了只能质疑或过；
 * - 验牌：有假牌（既不是指定牌也不是 Joker）→ 出牌者朝自己开一枪；
 *   全真牌 → 质疑者朝自己开一枪；
 * - 每人一把左轮：6 个枪膛仅 1 发子弹；没中弹就继续，中弹才出局；
 *   中弹后该玩家的枪重新装弹（随机弹位从第 1 格重数）；
 * - 最后活下来的赢。一轮牌全部打完没人质疑 → 重新发牌换指定牌开新一轮。
 *
 * 机密字段（lastCards / 各枪 bullet）只存服务端 stateJson，gameRoomView 绝不下发。
 */

export type LbCard = 'J' | 'Q' | 'K' | 'R'; // R = Joker（王）
export const LB_HAND_SIZE = 5;
export const LB_KIND = 'liarbar';
/** 指定牌只从 J/Q/K 里随机 */
const CLAIMS: LbCard[] = ['J', 'Q', 'K'];
/** 整副牌池：J/Q/K 各 3 张 + Joker 2 张（发牌从中抽） */
const DECK: LbCard[] = ['J', 'J', 'J', 'Q', 'Q', 'Q', 'K', 'K', 'K', 'R', 'R'];

/** 各阶段秒预算（服务端看门狗 lbTimeup 权威校验用）——
 *  v4.9.117 机主令「时间变成倒数 60 秒，时间到了不出系统替你打出一张牌」：75 → 60 */
export const LB_PHASE_SECONDS: Record<string, number> = {
  playing: 60,
  roulette: 16,
};

export const lbCardName = (c: LbCard): string => (c === 'R' ? '王' : c);

export interface LbReveal {
  cards: LbCard[];
  claim: LbCard;
  byRowId: string;
  challengerRowId: string;
  lied: boolean;
  loserRowId: string;
  at: number;
}

export interface LbState {
  round: number;
  claim: LbCard;
  phase: 'playing' | 'roulette' | 'over';
  /** 座位序（开局全员 rowId，永远不变；出局看 out） */
  order: string[];
  /** 本轮起始位（轮换用） */
  startRowId: string;
  /** 当前该行动的人（playing=出牌/质疑/过；roulette=待开枪者） */
  turnRowId: string;
  /** 本轮上一位出牌者（可被质疑；空=本轮还没人出牌） */
  lastRowId: string;
  /** 机密：上一位打出的那几张牌（服务端专属，view 不下发） */
  lastCards: LbCard[] | null;
  pileCount: number;
  hands: Record<string, LbCard[]>;
  out: string[];
  /** 每人一把左轮（机密：bullet 只在服务端）——跨轮次持续存在 */
  guns: Record<string, { bullet: number; chamber: number; pulls: number; firedTotal: number }>;
  /** roulette 阶段待开枪的人 */
  roulette: { loserRowId: string } | null;
  reveal: LbReveal | null;
  /** 连续「过」的次数（活人各过一轮 → 重发） */
  passes: number;
  /** 验牌统计（v4.9.114 战绩中心：made=质疑次数 caught=抓到假牌次数） */
  stats: Record<string, { made: number; caught: number }>;
  phaseAt: number;
  turnSeq: number;
  startedAt: number;
}

export type LbMoveResult = { ok: true; sys?: string } | { ok: false; err: string };

const randCard = (): LbCard => DECK[Math.floor(Math.random() * DECK.length)];
const randClaim = (): LbCard => CLAIMS[Math.floor(Math.random() * CLAIMS.length)];

export function lbAlive(st: LbState): string[] {
  const outSet = new Set(st.out);
  return st.order.filter((id) => !outSet.has(id));
}

/** 从 from 之后找下一个活人（循环） */
export function lbNextAlive(st: LbState, from: string): string {
  const alive = lbAlive(st);
  if (alive.length === 0) return '';
  const idx = st.order.indexOf(from);
  for (let i = 1; i <= st.order.length; i++) {
    const cand = st.order[(idx + i + st.order.length) % st.order.length];
    if (cand && alive.includes(cand)) return cand;
  }
  return alive[0];
}

/** 重新发牌：活人各 5 张 + 新指定牌 + 起始位 */
function lbDeal(st: LbState, startRowId: string | null): void {
  const alive = lbAlive(st);
  st.hands = {};
  for (const id of alive) {
    st.hands[id] = Array.from({ length: LB_HAND_SIZE }, randCard);
  }
  st.claim = randClaim();
  st.pileCount = 0;
  st.lastCards = null;
  st.lastRowId = '';
  st.passes = 0;
  st.reveal = null;
  const start = startRowId && alive.includes(startRowId) ? startRowId : lbNextAlive(st, startRowId ?? alive[0]);
  st.startRowId = start || alive[0] || '';
  st.turnRowId = st.startRowId;
  st.phase = 'playing';
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  st.roulette = null;
}

export function lbInit(order: string[]): LbState {
  const st: LbState = {
    round: 1,
    claim: randClaim(),
    phase: 'playing',
    order: [...order],
    startRowId: order[0] ?? '',
    turnRowId: order[0] ?? '',
    lastRowId: '',
    lastCards: null,
    pileCount: 0,
    hands: {},
    out: [],
    guns: {},
    stats: {},
    roulette: null,
    reveal: null,
    passes: 0,
    phaseAt: Date.now(),
    turnSeq: 1,
    startedAt: Date.now(),
  };
  for (const id of order) {
    st.guns[id] = { bullet: Math.floor(Math.random() * 6), chamber: 0, pulls: 0, firedTotal: 0 };
    st.hands[id] = Array.from({ length: LB_HAND_SIZE }, randCard);
    st.stats[id] = { made: 0, caught: 0 };
  }
  return st;
}

/** 只剩一人 → 胜者 rowId；否则 null */
export function lbWinner(st: LbState): string | null {
  const alive = lbAlive(st);
  return alive.length <= 1 ? (alive[0] ?? null) : null;
}

/** 牌是否为真（指定牌或 Joker 万能） */
export const lbIsTruth = (c: LbCard, claim: LbCard): boolean => c === claim || c === 'R';

/**
 * AI 的决策文本 → 行动（v4.9.126 机主令「提示词有没有问题」体检）：
 * 提示词要求「只输出：出牌 / 质疑 / 过」，但模型常多说两句（「我选择质疑」「不过，先出牌」「我不质疑，出牌」）——
 * 旧版用 /质疑|不信/ 整串搜，会把「不质疑」也当成质疑、把「不过」当成过。
 * 现在按出现先后取第一个没被「不」否定的关键词（「我不质疑，出牌」= 出牌）；手牌不空时的「过」不算数；看不懂返回 null（调用方走兜底）。
 */
export function lbParseDecision(raw: string, handLen: number): 'challenge' | 'pass' | 'play' | null {
  const first = (raw ?? '').trim();
  const re = /(不?)(质疑|不信|出牌|扣|过)/g;
  let m: RegExpExecArray | null;
  while (first && (m = re.exec(first))) {
    const negated = m[1] === '不' && m[2] !== '不信';
    if (negated) continue;
    if (m[2] === '质疑' || m[2] === '不信') return 'challenge';
    if (m[2] === '过') return handLen === 0 ? 'pass' : null;
    return 'play';
  }
  return null;
}

/** 出牌（扣着打 1-3 张，声称都是指定牌）——手上必须真有这些牌 */
export function lbPlay(st: LbState, rowId: string, cards: LbCard[]): LbMoveResult {
  if (st.phase !== 'playing') return { ok: false, err: '现在不是出牌阶段' };
  if (st.turnRowId !== rowId) return { ok: false, err: '还没轮到你' };
  if (!Array.isArray(cards) || cards.length < 1 || cards.length > 3) return { ok: false, err: '一次扣 1-3 张牌' };
  const hand = [...(st.hands[rowId] ?? [])];
  // 逐张从手上扣（防重复出同一张）
  for (const c of cards) {
    const i = hand.indexOf(c);
    if (i < 0) return { ok: false, err: '这张牌不在你手里' };
    hand.splice(i, 1);
  }
  st.hands[rowId] = hand;
  st.lastCards = [...cards];
  st.lastRowId = rowId;
  st.pileCount += cards.length;
  st.passes = 0;
  st.reveal = null;
  st.turnRowId = lbNextAlive(st, rowId);
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  return { ok: true };
}

/** 过（只能手牌空了才许过；活人各过一轮 → 重新发牌开新一轮） */
export function lbPass(st: LbState, rowId: string): LbMoveResult {
  if (st.phase !== 'playing') return { ok: false, err: '现在不是出牌阶段' };
  if (st.turnRowId !== rowId) return { ok: false, err: '还没轮到你' };
  if ((st.hands[rowId] ?? []).length > 0) return { ok: false, err: '还有手牌，出牌或质疑' };
  st.passes += 1;
  st.turnSeq += 1;
  st.phaseAt = Date.now();
  if (st.passes >= lbAlive(st).length) {
    st.round += 1;
    lbDeal(st, lbNextAlive(st, st.startRowId));
    return { ok: true, sys: '大家都过——重新发牌，换指定牌开新一轮' };
  }
  st.turnRowId = lbNextAlive(st, rowId);
  return { ok: true };
}

/** 质疑上一位的牌：翻牌验牌——有假牌=出牌者自射一枪；全真=质疑者自射一枪 */
export function lbChallenge(st: LbState, rowId: string): LbMoveResult {
  if (st.phase !== 'playing') return { ok: false, err: '现在不能质疑' };
  if (st.turnRowId !== rowId) return { ok: false, err: '还没轮到你' };
  if (!st.lastRowId || !st.lastCards) return { ok: false, err: '本轮还没有人出牌，先出牌' };
  if (st.lastRowId === rowId) return { ok: false, err: '不能质疑自己' };
  const lied = st.lastCards.some((c) => !lbIsTruth(c, st.claim));
  const loserRowId = lied ? st.lastRowId : rowId;
  // v4.9.114 验牌统计：质疑者 made+1；抓到假牌 caught+1
  const ch = st.stats[rowId] ?? (st.stats[rowId] = { made: 0, caught: 0 });
  ch.made += 1;
  if (lied) ch.caught += 1;
  st.reveal = { cards: [...st.lastCards], claim: st.claim, byRowId: st.lastRowId, challengerRowId: rowId, lied, loserRowId, at: Date.now() };
  st.phase = 'roulette';
  st.roulette = { loserRowId };
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  return { ok: true, sys: lied ? '有假牌！出牌者朝自己开一枪——' : '全是真牌！质疑者朝自己开一枪——' };
}

/** 朝自己开一枪（判错者本人按；AI 归属人代按；超时看门狗代按） */
export function lbPull(st: LbState, rowId: string): { ok: true; fired: boolean; chamberNo: number; sys: string } | { ok: false; err: string } {
  if (st.phase !== 'roulette' || !st.roulette) return { ok: false, err: '现在不在开枪' };
  if (st.roulette.loserRowId !== rowId) return { ok: false, err: '不是你开枪' };
  const gun = st.guns[rowId] ?? (st.guns[rowId] = { bullet: Math.floor(Math.random() * 6), chamber: 0, pulls: 0, firedTotal: 0 });
  const chamberNo = gun.pulls + 1;
  const fired = gun.chamber === gun.bullet;
  gun.pulls += 1;
  gun.chamber = (gun.chamber + 1) % 6;
  let sys: string;
  if (fired) {
    gun.firedTotal += 1;
    gun.bullet = Math.floor(Math.random() * 6);
    gun.chamber = 0;
    gun.pulls = 0;
    st.out.push(rowId);
    sys = '砰——中弹出局！枪重新装弹';
  } else {
    sys = `咔哒——空仓，第 ${chamberNo}/6 膛，继续`;
  }
  st.roulette = null;
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  const winner = lbWinner(st);
  if (winner) {
    st.phase = 'over';
    return { ok: true, fired, chamberNo, sys };
  }
  // 新一轮从对决赢家说起（有假牌=质疑者赢；全真=出牌者赢）
  const reveal = st.reveal;
  const nextStart = reveal ? (reveal.lied ? reveal.challengerRowId : reveal.byRowId) : rowId;
  st.round += 1;
  lbDeal(st, nextStart);
  return { ok: true, fired, chamberNo, sys };
}

/** 看门狗代行动（服务端 phaseAt 权威校验在 route 层）：
 *  playing → 手空=代过 / 手不空=代出 1 张（真牌优先，没真牌扣 1 张硬撒谎——
 *  v4.9.117 机主令「时间到了不出，系统则为你打出一张牌」）；roulette → 代开枪 */
export function lbAutoMove(st: LbState): { acted: string; sys: string } | null {
  if (st.phase === 'playing') {
    const rowId = st.turnRowId;
    const hand = st.hands[rowId] ?? [];
    if (hand.length === 0) {
      const r = lbPass(st, rowId);
      return r.ok ? { acted: 'pass', sys: r.sys ?? '超时，系统替 TA 过了' } : null;
    }
    const truth = hand.filter((c) => lbIsTruth(c, st.claim));
    const cards = truth.length > 0 ? [truth[0]] : [hand[Math.floor(Math.random() * hand.length)]];
    const r = lbPlay(st, rowId, cards);
    if (!r.ok) return null;
    return { acted: 'play', sys: '超时，系统替 TA 打出了 1 张牌（背面朝上）' };
  }
  if (st.phase === 'roulette' && st.roulette) {
    const r = lbPull(st, st.roulette.loserRowId);
    return r.ok ? { acted: 'pull', sys: `迟迟没敢扣扳机——系统替 TA 开了枪：${r.sys}` } : null;
  }
  return null;
}

/** 终局排名（winner 第 1；其余活人按膛数存活倒序，出局者按出局时间倒序） */
export function lbRanking(st: LbState, nameOf: (rowId: string) => string): Array<{ rowId: string; name: string; rank: number; pulls: number; firedTotal: number; made: number; caught: number }> {
  const winner = lbWinner(st);
  const aliveRest = lbAlive(st).filter((id) => id !== winner);
  const outRest = [...st.out].reverse();
  const ordered = [...(winner ? [winner] : []), ...aliveRest, ...outRest];
  return ordered.map((id, i) => ({
    rowId: id,
    name: nameOf(id),
    rank: i + 1,
    pulls: st.guns[id]?.pulls ?? 0,
    firedTotal: st.guns[id]?.firedTotal ?? 0,
    made: st.stats[id]?.made ?? 0,
    caught: st.stats[id]?.caught ?? 0,
  }));
}

/** 中途离开：记出局不复活；轮到 TA 的环节顺延/重发一轮；只剩一人 → 收局 */
export function lbLeave(st: LbState, rowId: string): { ended: boolean; sys: string } {
  if (st.phase === 'over') return { ended: true, sys: '' };
  if (!st.out.includes(rowId)) st.out.push(rowId);
  const winner = lbWinner(st);
  if (winner) {
    st.phase = 'over';
    st.roulette = null;
    return { ended: true, sys: '人走光了，本局收场' };
  }
  if (st.phase === 'roulette' && st.roulette?.loserRowId === rowId) {
    const r = lbPull(st, rowId);
    return { ended: (st.phase as string) === 'over', sys: r.ok ? `TA 逃跑时碰倒了枪：${r.sys}` : '有成员离开' };
  }
  if (st.phase === 'playing' && st.turnRowId === rowId) {
    st.round += 1;
    lbDeal(st, lbNextAlive(st, rowId));
    return { ended: false, sys: `有成员离开——第 ${st.round} 轮重新发牌` };
  }
  if (st.phase === 'playing' && (st.lastRowId === rowId)) {
    st.lastRowId = '';
    st.lastCards = null;
  }
  if (st.turnRowId && !lbAlive(st).includes(st.turnRowId)) {
    st.turnRowId = lbNextAlive(st, rowId);
  }
  return { ended: false, sys: '有成员离开' };
}
