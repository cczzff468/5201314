/**
 * 骗子酒馆联机核心（v4.9.111 机主令「骗子酒馆 联机版」——服务端权威状态机）。
 *
 * 规则（与单机版同源，机主令口径）：
 * - 2-4 名玩家围坐，轮流出牌背面朝上（牌面只有 A / 王，只能自己看）；
 * - 本轮声称牌型固定（A / 王逐轮轮换），出牌可以撒谎；
 * - 下家「相信」则轮到 TA 出牌；「质疑」则翻牌——诚实质疑者扣罚，撒谎出牌者扣罚；
 * - 经典模式：每人 3 点血，血量归零淘汰，活到最后赢；
 * - 左轮轮盘模式（机主令「被抓包按左轮，6发1弹」）：没有血量——挑战输家当众按下左轮
 *   扣一次扳机；弹巢 6 发 1 弹、扣动之间不重新旋转（经典俄罗斯轮盘），空仓咔哒存活、
 *   中弹当场出局；中弹后重新装弹（随机弹位、从第 1 格重新数）。
 *
 * 机密字段（lastCard / cyl.bullet）只存服务端 stateJson，gameRoomView 绝不下发——
 * 牌背信息只有出牌人视角（myHand / myAiHands）定向可见。
 */

export type LbCard = 'A' | 'K';
export type LbMode = 'classic' | 'roulette';

export const LB_START_HP = 3;
export const LB_HAND_SIZE = 3;
export const LB_KIND = 'liarbar';

/** 各阶段秒预算（服务端看门狗 lbTimeup 权威校验用） */
export const LB_PHASE_SECONDS: Record<string, number> = {
  playing: 90,
  challenge: 30,
  roulette: 16,
};

export interface LbReveal {
  card: LbCard;
  claim: LbCard;
  byRowId: string;
  challengerRowId: string;
  lied: boolean;
  loserRowId: string;
  at: number;
}

export interface LbPull {
  rowId: string;
  fired: boolean;
  chamberNo: number;
  at: number;
}

export interface LbState {
  mode: LbMode;
  round: number;
  claim: LbCard;
  phase: 'playing' | 'challenge' | 'roulette' | 'over';
  /** 座位序（开局时的全员 rowId 顺序，永远不变；出局看 out） */
  order: string[];
  /** 本轮起始位（轮换用） */
  startRowId: string;
  /** 当前该行动的人（playing=出牌者 / challenge=下家裁决者 / roulette=待扣扳机者） */
  turnRowId: string;
  /** challenge 阶段刚出牌的人 */
  lastRowId: string;
  /** 机密：刚打出的那张牌（服务端专属，view 不下发） */
  lastCard: LbCard | null;
  pileCount: number;
  hp: Record<string, number>;
  hands: Record<string, LbCard[]>;
  out: string[];
  reveal: LbReveal | null;
  /** 左轮弹巢（机密：bullet 只在服务端；log 全公开）——跨轮次持续存在的一把枪 */
  cyl: { bullet: number; chamber: number; log: LbPull[] };
  /** roulette 阶段待扣扳机的人 */
  roulette: { loserRowId: string } | null;
  phaseAt: number;
  turnSeq: number;
}

export type LbMoveResult = { ok: true; sys?: string } | { ok: false; err: string };

const randCard = (): LbCard => (Math.random() < 0.5 ? 'A' : 'K');
const otherCard = (c: LbCard): LbCard => (c === 'A' ? 'K' : 'A');

export function lbAlive(st: LbState): string[] {
  const outSet = new Set(st.out);
  return st.order.filter((id) => !outSet.has(id));
}

/** 从 from 之后找下一个活人（循环；from 不存在从 0 起） */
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

/** 重新发牌（每个活人 3 张）+ 声称牌型轮换 + 起始位轮转 */
function lbDeal(st: LbState, startRowId: string | null): void {
  const alive = lbAlive(st);
  st.hands = {};
  for (const id of alive) {
    st.hands[id] = Array.from({ length: LB_HAND_SIZE }, randCard);
  }
  st.claim = otherCard(st.claim);
  st.pileCount = 0;
  st.lastCard = null;
  st.lastRowId = '';
  const start = startRowId && alive.includes(startRowId) ? startRowId : lbNextAlive(st, startRowId ?? alive[0]);
  st.startRowId = start || alive[0] || '';
  st.turnRowId = st.startRowId;
  st.phase = 'playing';
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  st.roulette = null;
}

export function lbInit(order: string[], mode: LbMode): LbState {
  const st: LbState = {
    mode,
    round: 1,
    claim: Math.random() < 0.5 ? 'A' : 'K',
    phase: 'playing',
    order: [...order],
    startRowId: order[0] ?? '',
    turnRowId: order[0] ?? '',
    lastRowId: '',
    lastCard: null,
    pileCount: 0,
    hp: {},
    hands: {},
    out: [],
    reveal: null,
    cyl: { bullet: Math.floor(Math.random() * 6), chamber: 0, log: [] },
    roulette: null,
    phaseAt: Date.now(),
    turnSeq: 1,
  };
  for (const id of order) st.hp[id] = LB_START_HP;
  for (const id of order) st.hands[id] = Array.from({ length: LB_HAND_SIZE }, randCard);
  return st;
}

/** 只剩一人（或开局就一个人）→ 胜者 rowId；否则 null */
export function lbWinner(st: LbState): string | null {
  const alive = lbAlive(st);
  return alive.length <= 1 ? (alive[0] ?? null) : null;
}

/** 出牌（背面朝上，必须声称本轮牌型——打别的就是撒谎，但牌面保密） */
export function lbPlay(st: LbState, rowId: string, card: LbCard): LbMoveResult {
  if (st.phase !== 'playing') return { ok: false, err: '现在不是出牌阶段' };
  if (st.turnRowId !== rowId) return { ok: false, err: '还没轮到你出牌' };
  const hand = st.hands[rowId] ?? [];
  const i = hand.indexOf(card);
  if (i < 0) return { ok: false, err: '这张牌不在你手里' };
  hand.splice(i, 1);
  st.hands[rowId] = hand;
  st.lastCard = card;
  st.lastRowId = rowId;
  st.pileCount += 1;
  st.reveal = null;
  st.turnRowId = lbNextAlive(st, rowId);
  st.phase = 'challenge';
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  return { ok: true };
}

/** 下家选择相信 → 轮到 TA 出牌；TA 手牌空了 → 本轮收尾重发 */
export function lbBelieve(st: LbState, rowId: string): LbMoveResult {
  if (st.phase !== 'challenge') return { ok: false, err: '现在不是裁决阶段' };
  if (st.turnRowId !== rowId) return { ok: false, err: '还没轮到你决定' };
  st.phase = 'playing';
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  if ((st.hands[rowId] ?? []).length === 0) {
    // 手牌打空：本轮无人被抓包，重新发牌（起始位轮转）
    st.round += 1;
    lbDeal(st, lbNextAlive(st, st.startRowId));
    return { ok: true, sys: '手牌打空——本轮和平收场，重新发牌' };
  }
  return { ok: true };
}

/** 下家选择质疑 → 翻牌对决：撒谎=出牌者受罚，诚实=质疑者受罚。
 *  classic=扣 1 血（血尽出局）；roulette=输家按下左轮扣扳机（中弹出局）。 */
export function lbChallenge(st: LbState, rowId: string): LbMoveResult {
  if (st.phase !== 'challenge') return { ok: false, err: '现在不是裁决阶段' };
  if (st.turnRowId !== rowId) return { ok: false, err: '还没轮到你决定' };
  const byRowId = st.lastRowId;
  const card = st.lastCard ?? 'A';
  const lied = card !== st.claim;
  const loserRowId = lied ? byRowId : rowId;
  st.reveal = { card, claim: st.claim, byRowId, challengerRowId: rowId, lied, loserRowId, at: Date.now() };
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  if (st.mode === 'roulette') {
    // 左轮轮盘：输家当众扣扳机（phase=roulette，等 TA 或看门狗按下）
    st.phase = 'roulette';
    st.roulette = { loserRowId };
    return { ok: true, sys: lied ? '撒谎被抓！按下左轮——' : '质疑失败！按下左轮——' };
  }
  // classic：扣血结算
  st.hp[loserRowId] = (st.hp[loserRowId] ?? LB_START_HP) - 1;
  let sys = lied ? '撒谎被抓' : '质疑失败（人家是诚实的）';
  if (st.hp[loserRowId] <= 0) {
    st.out.push(loserRowId);
    sys += '，血量归零出局！';
  } else {
    sys += `，扣 1 血`;
  }
  const winner = lbWinner(st);
  if (winner) {
    st.phase = 'over';
    st.roulette = null;
    st.turnSeq += 1;
    return { ok: true, sys };
  }
  // 下一轮从对决赢家（活下来的一方）说起；赢家也出局（不可能，输家才出局）——兜底顺延
  const nextStart = lied ? rowId : byRowId;
  st.round += 1;
  lbDeal(st, nextStart);
  return { ok: true, sys };
}

/** 左轮扣扳机（被抓包者本人按；AI 由归属人代按；超时看门狗代按） */
export function lbPull(st: LbState, rowId: string): { ok: true; fired: boolean; sys: string } | { ok: false; err: string } {
  if (st.phase !== 'roulette' || !st.roulette) return { ok: false, err: '现在不在按左轮' };
  if (st.roulette.loserRowId !== rowId) return { ok: false, err: '不是你按左轮' };
  const cyl = st.cyl;
  // 本膛第几格：距上次中弹（或装弹）已扣了几次 + 1
  let since = 0;
  for (let i = cyl.log.length - 1; i >= 0; i--) {
    if (cyl.log[i].fired) break;
    since += 1;
  }
  const chamberNo = since + 1;
  const fired = cyl.chamber === cyl.bullet;
  const pull: LbPull = { rowId, fired, chamberNo: Math.max(1, chamberNo), at: Date.now() };
  cyl.log.push(pull);
  if (cyl.log.length > 60) cyl.log = cyl.log.slice(-60);
  cyl.chamber = (cyl.chamber + 1) % 6;
  let sys: string;
  if (fired) {
    // 中弹：当场出局 + 重新装弹（随机弹位，从第 1 格重数）
    st.out.push(rowId);
    cyl.bullet = Math.floor(Math.random() * 6);
    cyl.chamber = 0;
    sys = '砰——中弹出局！左轮重新装弹';
  } else {
    sys = `咔哒——空仓，第 ${pull.chamberNo}/6 格，逃过一劫`;
  }
  st.roulette = null;
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  const winner = lbWinner(st);
  if (winner) {
    st.phase = 'over';
    return { ok: true, fired, sys };
  }
  // 对决赢家开下一轮（被抓包者是输家；赢家=另一位）
  const reveal = st.reveal;
  const nextStart = reveal ? (reveal.lied ? reveal.challengerRowId : reveal.byRowId) : rowId;
  st.round += 1;
  lbDeal(st, nextStart);
  return { ok: true, fired, sys };
}

/** 看门狗：超时后的代行动（服务端权威 phaseAt 校验在 route 层做） */
export function lbAutoMove(st: LbState): { acted: string; sys: string } | null {
  if (st.phase === 'playing') {
    const rowId = st.turnRowId;
    const hand = st.hands[rowId] ?? [];
    if (hand.length === 0) {
      st.round += 1;
      lbDeal(st, lbNextAlive(st, st.startRowId));
      return { acted: 'deal', sys: '有人手牌打空——重新发牌' };
    }
    const card = hand[Math.floor(Math.random() * hand.length)];
    lbPlay(st, rowId, card);
    return { acted: 'play', sys: '出牌超时，系统代打了一张（背面朝上）' };
  }
  if (st.phase === 'challenge') {
    const r = lbBelieve(st, st.turnRowId);
    if (r.ok) return { acted: 'believe', sys: `裁决超时，系统替 TA 选择相信${r.sys ? `；${r.sys}` : ''}` };
    return null;
  }
  if (st.phase === 'roulette' && st.roulette) {
    const r = lbPull(st, st.roulette.loserRowId);
    if (r.ok) return { acted: 'pull', sys: `迟迟没敢按——系统替 TA 扣下扳机：${r.sys}` };
    return null;
  }
  return null;
}

/** 终局排名（winner 第 1；其余活人按血量降序，出局者按出局时间倒序——越晚出局名次越靠前） */
export function lbRanking(st: LbState, nameOf: (rowId: string) => string): Array<{ rowId: string; name: string; rank: number; hp: number }> {
  const winner = lbWinner(st);
  const aliveRest = lbAlive(st).filter((id) => id !== winner).sort((a, b) => (st.hp[b] ?? 0) - (st.hp[a] ?? 0));
  const outRest = [...st.out].reverse();
  const ordered = [...(winner ? [winner] : []), ...aliveRest, ...outRest];
  return ordered.map((id, i) => ({ rowId: id, name: nameOf(id), rank: i + 1, hp: Math.max(0, st.hp[id] ?? 0) }));
}

/** 某人中途离开（联机走人）：记出局 + 回合顺延；返回系统播报 */
export function lbLeave(st: LbState, rowId: string): { ended: boolean; sys: string } {
  if (st.phase === 'over') return { ended: true, sys: '' };
  if (!st.out.includes(rowId)) st.out.push(rowId);
  const winner = lbWinner(st);
  if (winner) {
    st.phase = 'over';
    st.roulette = null;
    return { ended: true, sys: '人走光了，本局收场' };
  }
  const alive = lbAlive(st);
  if (st.phase === 'playing' && st.turnRowId === rowId) {
    st.round += 1;
    lbDeal(st, lbNextAlive(st, rowId));
    return { ended: false, sys: `有成员离开——第 ${st.round} 轮重新发牌` };
  }
  if (st.phase === 'challenge' && (st.turnRowId === rowId || st.lastRowId === rowId)) {
    // 裁决双方有人走：直接重开一轮（从起始位顺延）
    st.round += 1;
    lbDeal(st, lbNextAlive(st, st.startRowId));
    return { ended: false, sys: '有成员离开——本轮作废，重新发牌' };
  }
  if (st.phase === 'roulette' && st.roulette?.loserRowId === rowId) {
    const r = lbPull(st, rowId);
    const overNow = (st.phase as string) === 'over';
    return { ended: overNow, sys: r.ok ? `TA 逃跑时碰倒了左轮：${r.sys}` : '有成员离开' };
  }
  if (alive.length > 0 && st.turnRowId && !alive.includes(st.turnRowId)) {
    st.turnRowId = lbNextAlive(st, rowId);
  }
  return { ended: false, sys: '有成员离开' };
}
