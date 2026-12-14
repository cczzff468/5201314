/**
 * 斗地主游戏引擎（纯 TS，客户端/服务端共用；无 DOM/无网络依赖）。
 * 牌表示：id 0..53 —— 3..15(=2) 各 4 张按 (rank-3)*4+suit；52=小王(rank16) 53=大王(rank17)。
 * 核心能力：发牌（种子洗牌）、牌型识别 classify、比牌 beats、合法出牌枚举 genMoves、
 * 出牌/过牌推进、AI 策略 decideBid/decideMove（启发式）、结算（含春天/倍数/积分）。
 */

export type CardId = number;

export const SMALL_JOKER = 52;
export const BIG_JOKER = 53;

/** id → 点数（3..15，15=2；16 小王 17 大王） */
export function cardRank(id: CardId): number {
  if (id >= SMALL_JOKER) return id === SMALL_JOKER ? 16 : 17;
  return Math.floor(id / 4) + 3;
}

/** id → 显示牌名（3..10 J Q K A 2 小王 大王） */
export function cardName(id: CardId): string {
  const r = cardRank(id);
  if (r === 16) return '小王';
  if (r === 17) return '大王';
  if (r === 15) return '2';
  if (r === 14) return 'A';
  if (r === 13) return 'K';
  if (r === 12) return 'Q';
  if (r === 11) return 'J';
  return String(r);
}

/** id → 花色符号（王返回空） */
export function cardSuit(id: CardId): string {
  if (id >= SMALL_JOKER) return '';
  const suits = ['♠', '♥', '♣', '♦'];
  return suits[id % 4];
}

/** 是否红色花色（渲染用） */
export function isRedSuit(id: CardId): boolean {
  if (id >= SMALL_JOKER) return false;
  return id % 4 === 1 || id % 4 === 3;
}

export const FULL_DECK: CardId[] = Array.from({ length: 54 }, (_, i) => i);

/** 牌名串（日志/提示用） */
export function cardsText(cards: CardId[]): string {
  return cards.map(cardName).join(' ');
}

// ---------------- 种子随机 ----------------

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 种子洗牌发牌：返回 [手牌0, 手牌1, 手牌2, 底牌3张] */
export function dealDeck(seed: string): { hands: CardId[][]; bottom: CardId[] } {
  const rnd = mulberry32(hashSeed(seed));
  const deck = [...FULL_DECK];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return { hands: [deck.slice(0, 17), deck.slice(17, 34), deck.slice(34, 51)], bottom: deck.slice(51) };
}

/** 排序（降序：大王在前） */
export function sortDesc(cards: CardId[]): CardId[] {
  return [...cards].sort((a, b) => cardRank(b) - cardRank(a) || b - a);
}

// ---------------- 牌型识别 ----------------

export type MoveType =
  | 'single' | 'pair' | 'triple' | 'triple1' | 'triple2'
  | 'straight' | 'pairstraight' | 'plane' | 'plane1' | 'plane2'
  | 'four2' | 'four2pair' | 'bomb' | 'rocket';

export interface MoveShape {
  type: MoveType;
  /** 主牌点数（顺子=最高牌点；炸弹=四张点；飞机=最高三张点） */
  rank: number;
  /** 主体长度（顺子张数/连对组数/飞机组数） */
  len: number;
  /** 完整牌 id 列表 */
  cards: CardId[];
}

interface RankGroup {
  rank: number;
  ids: CardId[];
}

function groupByRank(cards: CardId[]): RankGroup[] {
  const map = new Map<number, CardId[]>();
  for (const c of cards) {
    const r = cardRank(c);
    const arr = map.get(r);
    if (arr) arr.push(c);
    else map.set(r, [c]);
  }
  return [...map.entries()].map(([rank, ids]) => ({ rank, ids })).sort((a, b) => b.rank - a.rank);
}

function consecutive(asc: number[]): boolean {
  for (let i = 1; i < asc.length; i++) {
    if (asc[i] !== asc[i - 1] + 1) return false;
  }
  return true;
}

/** 识别牌型；不合法返回 null。规则：顺子≥5 且 ≤A；连对≥3；飞机≥2 组三张；四带二（2 单或 1/2 对） */
export function classify(cards: CardId[]): MoveShape | null {
  const n = cards.length;
  if (n === 0 || n > 20) return null;
  const groups = groupByRank(cards);
  const ranks = groups.map((g) => g.rank);
  const counts = groups.map((g) => g.ids.length);

  // 王炸
  if (n === 2 && ranks[0] === 17 && ranks[1] === 16) return { type: 'rocket', rank: 100, len: 1, cards: sortDesc(cards) };
  // 炸弹
  if (n === 4 && groups.length === 1) return { type: 'bomb', rank: ranks[0], len: 1, cards: sortDesc(cards) };
  // 单 / 对 / 三 / 三带
  if (groups.length === 1) {
    const c = counts[0];
    if (n === 1) return { type: 'single', rank: ranks[0], len: 1, cards };
    if (n === 2 && c === 2) return { type: 'pair', rank: ranks[0], len: 1, cards };
    if (n === 3 && c === 3) return { type: 'triple', rank: ranks[0], len: 1, cards };
  }
  if (n === 4 && groups.length === 2) {
    const trip = groups.find((g) => g.ids.length === 3);
    const kick = groups.find((g) => g.ids.length === 1);
    if (trip && kick) return { type: 'triple1', rank: trip.rank, len: 1, cards: sortDesc(cards) };
  }
  if (n === 5 && groups.length === 2) {
    const trip = groups.find((g) => g.ids.length === 3);
    const pair = groups.find((g) => g.ids.length === 2);
    if (trip && pair) return { type: 'triple2', rank: trip.rank, len: 1, cards: sortDesc(cards) };
  }
  // 顺子（纯单张连续 3..A）
  if (n >= 5 && groups.length === n && counts.every((c) => c === 1)) {
    const asc = [...ranks].sort((a, b) => a - b);
    if (asc[asc.length - 1] <= 14 && consecutive(asc)) {
      return { type: 'straight', rank: asc[asc.length - 1], len: n, cards: sortDesc(cards) };
    }
  }
  // 连对
  if (n >= 6 && n % 2 === 0 && counts.every((c) => c === 2)) {
    const asc = [...ranks].sort((a, b) => a - b);
    if (asc[asc.length - 1] <= 14 && consecutive(asc)) {
      return { type: 'pairstraight', rank: asc[asc.length - 1], len: n / 2, cards: sortDesc(cards) };
    }
  }
  // 飞机（纯三张连续 / 带单 / 带对）
  const triGroups = groups.filter((g) => g.ids.length >= 3).sort((a, b) => a.rank - b.rank);
  if (triGroups.length >= 2) {
    let best: RankGroup[] = [];
    let run: RankGroup[] = [];
    for (const g of triGroups) {
      if (g.rank >= 15) break;
      if (run.length === 0 || g.rank === run[run.length - 1].rank + 1) run.push(g);
      else {
        if (run.length > best.length) best = run;
        run = [g];
      }
    }
    if (run.length > best.length) best = run;
    if (best.length >= 2 && best[best.length - 1].rank <= 14) {
      const bodyLen = best.length;
      const usedBody: CardId[] = [];
      for (const g of best) usedBody.push(...g.ids.slice(0, 3));
      const rest = cards.filter((c) => !usedBody.includes(c));
      const restGroups = groupByRank(rest);
      // 纯飞机
      if (rest.length === 0) {
        return { type: 'plane', rank: best[best.length - 1].rank, len: bodyLen, cards: sortDesc(cards) };
      }
      // 带单翅膀：翅膀数=组数
      if (rest.length === bodyLen && restGroups.every((g) => g.ids.length === 1)) {
        return { type: 'plane1', rank: best[best.length - 1].rank, len: bodyLen, cards: sortDesc(cards) };
      }
      // 带对翅膀
      if (rest.length === bodyLen * 2 && restGroups.every((g) => g.ids.length === 2)) {
        return { type: 'plane2', rank: best[best.length - 1].rank, len: bodyLen, cards: sortDesc(cards) };
      }
      // 余牌又是连续三张（444555666 这类）：并入主体
      if (rest.length === bodyLen * 3 && restGroups.every((g) => g.ids.length === 3)) {
        return { type: 'plane', rank: best[best.length - 1].rank, len: bodyLen + restGroups.length, cards: sortDesc(cards) };
      }
    }
  }
  // 四带二（6 张：四 + 2 单 或 四 + 1 对）
  if (n === 6) {
    const four = groups.find((g) => g.ids.length === 4);
    const rest = groups.filter((g) => g.ids.length !== 4);
    if (four && rest.length === 2 && rest.every((g) => g.ids.length === 1)) {
      return { type: 'four2', rank: four.rank, len: 1, cards: sortDesc(cards) };
    }
    if (four && rest.length === 1 && rest[0].ids.length === 2) {
      return { type: 'four2pair', rank: four.rank, len: 1, cards: sortDesc(cards) };
    }
  }
  // 四带两对（8 张）
  if (n === 8) {
    const four = groups.find((g) => g.ids.length === 4);
    const rest = groups.filter((g) => g.ids.length !== 4);
    if (four && rest.length === 2 && rest.every((g) => g.ids.length === 2)) {
      return { type: 'four2pair', rank: four.rank, len: 1, cards: sortDesc(cards) };
    }
  }
  return null;
}

/** a 是否压过 b（b=null 时任何合法牌型都能出） */
export function beats(a: MoveShape, b: MoveShape | null): boolean {
  if (!b) return true;
  if (a.type === 'rocket') return b.type !== 'rocket';
  if (b.type === 'rocket') return false;
  if (a.type === 'bomb' && b.type !== 'bomb') return true;
  if (b.type === 'bomb' && a.type !== 'bomb') return false;
  if (a.type !== b.type) return false;
  if (a.len !== b.len) return false;
  return a.rank > b.rank;
}

// ---------------- 合法出牌枚举（提示 / AI） ----------------

/** 枚举一手牌里所有能压过 last 的出牌（last=null → 全部首发牌型；按弱→强排序）。
 *  v4.9.70 机主反馈「AI 三带一带错」根修（带牌纪律）：旧版翅膀/踢牌无差别从每个点数组
 *  取首张——会拿炸弹的第四张当踢牌（333+5 拆 5555）、拆对子当单踢；现在带牌优先
 *  「真单牌」→「拆对/拆三」，炸弹（四张组）一律不当踢牌，同牌型同点数时拆得少的解
 *  先枚举（排序稳定）→ AI 最小解首选与「提示」循环都会先拿到不拆牌的变体。 */
export function genMoves(hand: CardId[], last: MoveShape | null, cap = 240): MoveShape[] {
  const groups = groupByRank(hand);
  const out: MoveShape[] = [];
  const push = (cards: CardId[]): void => {
    if (cards.length === 0) return;
    const shape = classify(cards);
    if (shape && beats(shape, last)) out.push(shape);
  };

  const singles: CardId[] = groups.map((g) => g.ids[0]);
  const pairs: CardId[][] = groups.filter((g) => g.ids.length >= 2).map((g) => g.ids.slice(0, 2));
  const triples: RankGroup[] = groups.filter((g) => g.ids.length >= 3);
  const bombs: RankGroup[] = groups.filter((g) => g.ids.length === 4);
  const hasRocket = hand.includes(SMALL_JOKER) && hand.includes(BIG_JOKER);
  // v4.9.70 带牌纪律踢牌池：真单牌（不拆任何组合）优先，拆对/拆三其次，炸弹永不作踢牌
  const kickSingles: CardId[] = [
    ...groups.filter((g) => g.ids.length === 1).map((g) => g.ids[0]),
    ...groups.filter((g) => g.ids.length === 2 || g.ids.length === 3).map((g) => g.ids[0]),
  ];
  const kickPairs: CardId[][] = groups
    .filter((g) => g.ids.length === 2 || g.ids.length === 3)
    .map((g) => g.ids.slice(0, 2));

  // 单张
  for (const s of singles) push([s]);
  // 对子
  for (const p of pairs) push(p);
  // 三张 / 三带
  for (const t of triples) {
    push(t.ids.slice(0, 3));
    for (const s of kickSingles) {
      if (cardRank(s) !== t.rank) push([...t.ids.slice(0, 3), s]);
    }
    for (const p of kickPairs) {
      if (cardRank(p[0]) !== t.rank) push([...t.ids.slice(0, 3), ...p]);
    }
  }
  // 顺子
  const rankSet = new Set(groups.map((g) => g.rank));
  for (let start = 3; start <= 10; start++) {
    for (let len = 5; len <= 12; len++) {
      const end = start + len - 1;
      if (end > 14) break;
      let ok = true;
      for (let r = start; r <= end; r++) if (!rankSet.has(r)) { ok = false; break; }
      if (!ok) break;
      const cards: CardId[] = [];
      for (let r = start; r <= end; r++) cards.push(groups.find((g) => g.rank === r)!.ids[0]);
      push(cards);
    }
  }
  // 连对
  const pairRanks = groups.filter((g) => g.ids.length >= 2).map((g) => g.rank).sort((a, b) => a - b);
  for (let i = 0; i < pairRanks.length; i++) {
    let run = 1;
    const startRank = pairRanks[i];
    while (i + run < pairRanks.length && pairRanks[i + run] === startRank + run) run++;
    if (run >= 3 && startRank + run - 1 <= 14) {
      for (let len = 3; len <= run; len++) {
        if (startRank + len - 1 > 14) break;
        const cards: CardId[] = [];
        for (let r = startRank; r < startRank + len; r++) {
          cards.push(...groups.find((g) => g.rank === r)!.ids.slice(0, 2));
        }
        push(cards);
      }
    }
    if (run > 1) i += run - 1;
  }
  // 飞机（纯 / 带单 / 带对）
  const tripleRanks = triples.map((g) => g.rank).sort((a, b) => a - b);
  for (let i = 0; i < tripleRanks.length; i++) {
    let run = 1;
    const startRank = tripleRanks[i];
    while (i + run < tripleRanks.length && tripleRanks[i + run] === startRank + run) run++;
    if (run >= 2 && startRank + run - 1 <= 14) {
      for (let len = 2; len <= run; len++) {
        if (startRank + len - 1 > 14) break;
        const body: CardId[] = [];
        for (let r = startRank; r < startRank + len; r++) {
          body.push(...groups.find((g) => g.rank === r)!.ids.slice(0, 3));
        }
        push(body);
        // v4.9.70 带牌纪律：飞机翅膀同样只从「不拆炸弹」的踢牌池里挑
        const kickPool = kickSingles.filter((s) => !body.includes(s)).sort((a, b) => cardRank(a) - cardRank(b));
        if (kickPool.length >= len) push([...body, ...kickPool.slice(0, len)]);
        const pairKickPool = kickPairs.filter((p) => !body.includes(p[0])).sort((a, b) => cardRank(a[0]) - cardRank(b[0]));
        if (pairKickPool.length >= len) push([...body, ...pairKickPool.slice(0, len).flat()]);
      }
    }
    if (run > 1) i += run - 1;
  }
  // 四带二
  for (const b of bombs) {
    // v4.9.70 带牌纪律：四带二的踢牌不拆另一个炸弹
    const rest = kickSingles.filter((s) => cardRank(s) !== b.rank).sort((a, c) => cardRank(a) - cardRank(c));
    if (rest.length >= 2) push([...b.ids, rest[0], rest[1]]);
    const restPairs = kickPairs.filter((p) => cardRank(p[0]) !== b.rank);
    if (restPairs.length >= 1) push([...b.ids, ...restPairs[0]]);
    if (restPairs.length >= 2) push([...b.ids, ...restPairs[0], ...restPairs[1]]);
  }
  // 炸弹 / 火箭
  for (const b of bombs) push(b.ids);
  if (hasRocket) push([SMALL_JOKER, BIG_JOKER]);

  // 去重（同牌型同点数同张数只留一个代表；键里含 cards 排序后序列更稳）
  const seen = new Set<string>();
  const dedup: MoveShape[] = [];
  for (const m of out) {
    const key = `${m.type}:${m.len}:${m.rank}:${m.cards.length}:${[...m.cards].sort((a, b) => a - b).join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(m);
  }
  dedup.sort((a, b) => a.rank - b.rank || a.cards.length - b.cards.length);
  return dedup.slice(0, cap);
}

// ---------------- 游戏状态（服务端权威 / 本地单机共用） ----------------

export interface DdzPlayerState {
  /** 成员行 id（联机）或本地座位标签 */
  key: string;
  name: string;
  hand: CardId[];
  /** 已出的牌数（春天判定/显示剩余） */
  playedCount: number;
  /** 叫/抢表态（v4.9.49 叫抢制）：-1=未表态 0=不叫/不抢 1=叫地主 2=抢地主 */
  bid: number;
  isOut: boolean;
}

export interface DdzState {
  phase: 'bidding' | 'playing' | 'ended';
  seed: string;
  players: DdzPlayerState[];
  bottom: CardId[];
  /** 地主 index（players 下标） */
  landlord: number;
  /** 当前行动 index */
  turn: number;
  /** 当前一轮有效牌（null=新一轮自由出） */
  lastPlay: { by: number; shape: MoveShape } | null;
  /** 本轮连续 pass 数（2 次 → 新一轮归赢家自由出） */
  passes: number;
  /** 倍数（2^炸弹数；春天再 ×2） */
  multiplier: number;
  /** 底分（叫分×10） */
  baseUnit: number;
  /** 炸弹/火箭出牌次数 */
  bombCount: number;
  /** 出牌/叫分事件流（UI 回放 + AI 语境） */
  history: Array<{ by: number; shape: MoveShape; at: number }>;
  /** 结算 */
  result: { winner: number; landlordWon: boolean; scores: number[]; spring: boolean; antiSpring: boolean } | null;
  /** v4.9.49 叫抢制：call=轮流叫地主（不叫/叫地主）；rob=已有人叫、其余两家轮流抢（不抢/抢地主）；
   *  v4.9.51 double=定地主后两个农民依次加倍（不加倍/加倍） */
  bidStage: 'call' | 'rob' | 'double';
  /** v4.9.49 叫抢制：首个叫地主的座位（-1=还没人叫） */
  caller: number;
  /** v4.9.49 叫/抢/加倍表态流水（UI 气泡用） */
  bidLog: Array<{ by: number; act: number; stage: 'call' | 'rob' | 'double' }>;
  /** v4.9.51 加倍表态：-1=未表态 0=不加倍 1=加倍（只有农民） */
  doubles: number[];
  /** 叫分已表态人数 */
  bidTurn: number;
  /** 流局重发次数 */
  redeal: number;
  /** v4.9.57 底牌已并入地主手牌（幂等位：prepareDouble 提前并入后 finalizeBidding 不再重复并入） */
  bottomTaken?: boolean;
}

/** 初始化（发牌 → 叫地主，随机首家表态） */
export function initDdz(seed: string, playerKeys: string[], playerNames: string[]): DdzState {
  const { hands, bottom } = dealDeck(seed);
  const first = Math.floor(mulberry32(hashSeed(`${seed}:first`))() * 3);
  return {
    phase: 'bidding',
    seed,
    players: playerKeys.map((key, i) => ({
      key, name: playerNames[i] ?? `玩家${i + 1}`,
      hand: sortDesc(hands[i]), playedCount: 0, bid: -1, isOut: false,
    })),
    bottom,
    landlord: -1,
    turn: first,
    lastPlay: null,
    passes: 0,
    multiplier: 1,
    baseUnit: 0,
    bombCount: 0,
    history: [],
    result: null,
    bidStage: 'call',
    caller: -1,
    bidLog: [],
    doubles: [-1, -1, -1],
    bidTurn: 0,
    redeal: 0,
    bottomTaken: false,
  };
}

/** 叫/抢/加倍表态（v4.9.51 完整流程：发牌→叫地主→抢地主→加倍→出牌）：
 *  流程：随机首家起轮流「不叫/叫地主」→ 有人叫后其余两家「不抢/抢地主」→ 定地主 →
 *  两个农民依次「不加倍/加倍」（加倍 = 倍数 ×2）→ 进出牌；
 *  三家都不叫 → 流局重发。返回 {done, redeal}（done=true 时由 finalizeBidding 定局）。 */
export function applyBid(s: DdzState, seat: number, act: number): { done: boolean; redeal: boolean } {
  if (s.phase !== 'bidding' || seat !== s.turn) return { done: false, redeal: false };
  const a = act >= 1 ? 1 : 0;
  s.bidTurn += 1;
  if (s.bidStage === 'call') {
    s.bidLog.push({ by: seat, act: a, stage: 'call' });
    if (a === 1) {
      s.players[seat].bid = 1;
      s.caller = seat;
      s.bidStage = 'rob';
      s.turn = (seat + 1) % 3;
      return { done: false, redeal: false };
    }
    s.players[seat].bid = 0;
    if (s.bidTurn >= 3) {
      // 三家都不叫 → 流局重发
      s.redeal += 1;
      if (s.redeal >= 3) {
        // 极端连庄不叫：随机定一家硬当地主（底分不翻倍）
        const forced = Math.floor(mulberry32(hashSeed(`${s.seed}:forced`))() * 3);
        s.players[forced].bid = 1;
        s.caller = forced;
        prepareDouble(s);
        return { done: false, redeal: false };
      }
      return { done: false, redeal: true };
    }
    s.turn = (s.turn + 1) % 3;
    return { done: false, redeal: false };
  }
  if (s.bidStage === 'rob') {
    s.bidLog.push({ by: seat, act: a, stage: 'rob' });
    if (a === 1) s.players[seat].bid = 2;
    else s.players[seat].bid = 0;
    const robActs = s.bidLog.filter((b) => b.stage === 'rob').length;
    if (robActs >= 2) {
      prepareDouble(s);
      return { done: false, redeal: false };
    }
    s.turn = (s.turn + 1) % 3;
    return { done: false, redeal: false };
  }
  // double：两个农民依次「不加倍/加倍」；加倍 → 倍数 ×2
  if (seat === s.landlord) return { done: false, redeal: false }; // 地主不加倍
  s.bidLog.push({ by: seat, act: a, stage: 'double' });
  if (s.doubles.length !== 3) s.doubles = [-1, -1, -1];
  s.doubles[seat] = a;
  if (a === 1) s.multiplier *= 2;
  const asked = s.bidLog.filter((b) => b.stage === 'double').length;
  if (asked >= 2) return { done: true, redeal: false };
  s.turn = (s.turn + 1) % 3; // 下一个 = 另一个农民（3 人环里 (seat+1)%3 恰为另一农民）
  return { done: false, redeal: false };
}

/** 定地主 + 进入加倍阶段：地主 = 最后抢的人 > 首叫人；倍数 = 2^抢次数；双倍阶段由两个农民依次表态。
 *  v4.9.57 机主令「谁当上了地主那底牌就立马给他」：定地主的这一刻就把底牌 3 张并入
 *  地主手牌（牌数立刻 20，不再等加倍结束）——旧版要到 finalizeBidding 才并入，加倍阶段
 *  全桌牌数都是 17，机主看着像「底牌没给地主」；提前并入 + bottomTaken 幂等位，
 *  finalizeBidding 不再重复并入（旧存档无 bottomTaken 字段 → 照旧在 finalize 并入，兼容）。 */
function prepareDouble(s: DdzState): void {
  let top = s.caller;
  for (let i = s.bidLog.length - 1; i >= 0; i--) {
    const b = s.bidLog[i];
    if (b.stage === 'rob' && b.act === 1) { top = b.by; break; } // 最后抢的人当地主
  }
  s.landlord = top;
  const robs = s.bidLog.filter((b) => b.stage === 'rob' && b.act === 1).length;
  s.multiplier = Math.pow(2, robs);
  s.bidStage = 'double';
  s.doubles = [-1, -1, -1];
  s.turn = (top + 1) % 3; // 第一个表态的农民
  // 底牌立即归地主（v4.9.57）：定地主那一刻手牌 17 → 20
  if (!s.bottomTaken) {
    s.players[top].hand = sortDesc([...s.players[top].hand, ...s.bottom]);
    s.bottomTaken = true;
  }
}

/** 叫/抢/加倍结束：进入出牌（地主先手）。地主与倍数已在 prepareDouble 定好，
 *  底牌已在 prepareDouble 并入（bottomTaken 幂等位；旧存档无该位 → 此处兑底并入）。
 *  兼容旧存档（landlord 未定时按流水重算）。底分固定 10。 */
export function finalizeBidding(s: DdzState): void {
  if (s.landlord < 0) {
    let top = s.caller;
    for (let i = s.bidLog.length - 1; i >= 0; i--) {
      const b = s.bidLog[i];
      if (b.stage === 'rob' && b.act === 1) { top = b.by; break; }
    }
    s.landlord = top;
  }
  s.baseUnit = 10;
  const robs = s.bidLog.filter((b) => b.stage === 'rob' && b.act === 1).length;
  if (s.bidStage !== 'double') s.multiplier = Math.pow(2, robs); // double 阶段的倍数已含加倍，不重算
  if (!s.bottomTaken) {
    s.players[s.landlord].hand = sortDesc([...s.players[s.landlord].hand, ...s.bottom]);
    s.bottomTaken = true;
  }
  s.phase = 'playing';
  s.turn = s.landlord;
  s.lastPlay = null;
  s.passes = 0;
}

/** 出牌（校验后推进）。返回 {ok, err?} */
export function applyPlay(s: DdzState, seat: number, cards: CardId[]): { ok: boolean; err?: string } {
  if (s.phase !== 'playing') return { ok: false, err: '对局未开始或已结束' };
  if (seat !== s.turn) return { ok: false, err: '还没轮到你' };
  const shape = classify(cards);
  if (!shape) return { ok: false, err: '不是合法牌型' };
  if (s.lastPlay && s.lastPlay.by === seat) return { ok: false, err: '上一轮就是你出的' };
  if (s.lastPlay && !beats(shape, s.lastPlay.shape)) return { ok: false, err: '压不过上家' };
  const clone = [...s.players[seat].hand];
  for (const c of cards) {
    const i = clone.indexOf(c);
    if (i < 0) return { ok: false, err: '你没有这些牌' };
    clone.splice(i, 1);
  }
  s.players[seat].hand = clone;
  s.players[seat].playedCount += cards.length;
  s.lastPlay = { by: seat, shape };
  s.passes = 0;
  s.history.push({ by: seat, shape, at: Date.now() });
  if (shape.type === 'bomb' || shape.type === 'rocket') {
    s.bombCount += 1;
    s.multiplier *= 2; // 含抢地主基础倍数，炸弹再翻倍
  }
  if (s.players[seat].hand.length === 0) {
    s.players[seat].isOut = true;
    settle(s, seat);
    return { ok: true };
  }
  s.turn = (s.turn + 1) % 3;
  return { ok: true };
}

/** 过牌（轮到且非自由出）。 */
export function applyPass(s: DdzState, seat: number): boolean {
  if (s.phase !== 'playing' || seat !== s.turn) return false;
  if (!s.lastPlay) return false;
  s.passes += 1;
  if (s.passes >= 2) {
    s.turn = s.lastPlay.by;
    s.lastPlay = null;
    s.passes = 0;
  } else {
    s.turn = (s.turn + 1) % 3;
  }
  return true;
}

/** 结算：春天 = 地主赢且农民零出牌；反春 = 地主只出过一手就输 */
function settle(s: DdzState, winnerIdx: number): void {
  const landlordWon = winnerIdx === s.landlord;
  const peasantsPlayed = s.players.some((p, i) => i !== s.landlord && p.playedCount > 0);
  const spring = landlordWon && !peasantsPlayed;
  const landlordPlays = s.history.filter((h) => h.by === s.landlord && h.shape.cards.length > 0).length;
  const antiSpring = !landlordWon && landlordPlays <= 1;
  let mult = s.multiplier;
  if (spring || antiSpring) mult *= 2;
  const unit = s.baseUnit * mult;
  const scores = [0, 0, 0];
  if (landlordWon) {
    scores[s.landlord] = unit * 2;
    for (let i = 0; i < 3; i++) if (i !== s.landlord) scores[i] = -unit;
  } else {
    scores[s.landlord] = -unit * 2;
    for (let i = 0; i < 3; i++) if (i !== s.landlord) scores[i] = unit;
  }
  s.result = { winner: winnerIdx, landlordWon, scores, spring, antiSpring };
  s.phase = 'ended';
}

// ---------------- AI 策略（启发式） ----------------

function handStrength(hand: CardId[]): number {
  const groups = groupByRank(hand);
  const jokers = hand.filter((c) => c >= SMALL_JOKER).length;
  const twos = groups.filter((g) => g.rank === 15).length;
  const bombs = groups.filter((g) => g.ids.length === 4).length;
  const aces = groups.filter((g) => g.rank === 14).length;
  let score = 0;
  if (jokers === 2) score += 6;
  else if (jokers === 1) score += 2.5;
  score += twos * 1.8;
  score += bombs * 4;
  score += aces * 1.2;
  const rankSet = new Set(groups.map((g) => g.rank));
  let run = 0;
  let bestRun = 0;
  for (let r = 3; r <= 14; r++) {
    if (rankSet.has(r)) { run++; bestRun = Math.max(bestRun, run); } else run = 0;
  }
  if (bestRun >= 5) score += 1;
  return score;
}

/** 评估手牌强度 → 叫/抢表态（1=叫/抢 0=不叫/不抢） */
export function decideBid(hand: CardId[]): number {
  return handStrength(hand) >= 5 ? 1 : 0;
}

/** v4.9.51 加倍决策：手牌足够强才加倍（阈值比叫地主更高——赢面大才梭） */
export function decideDouble(hand: CardId[]): number {
  return handStrength(hand) >= 6.5 ? 1 : 0;
}

export interface AiContext {
  seat: number;
  landlord: number;
  /** 各家剩余牌数 */
  handLens: number[];
}

/** 决策入口（推荐）：按完整状态决策（领出或接牌） */
export function decideMoveState(s: DdzState, seat: number): MoveShape | null {
  const hand = s.players[seat].hand;
  const ctx: AiContext = { seat, landlord: s.landlord, handLens: s.players.map((p) => p.hand.length) };
  if (!s.lastPlay) return decideLead(hand, ctx);
  return decideFollow(hand, ctx, s.lastPlay.shape, s.lastPlay.by);
}

/** 领出策略 */
function decideLead(hand: CardId[], ctx: AiContext): MoveShape | null {
  const myIsLandlord = ctx.seat === ctx.landlord;
  const others = [0, 1, 2].filter((i) => i !== ctx.seat);
  const opponents = myIsLandlord ? others : [ctx.landlord];
  const candidates = genMoves(hand, null);
  if (candidates.length === 0) return null;
  const nonBomb = candidates.filter((m) => m.type !== 'bomb' && m.type !== 'rocket' && m.type !== 'four2' && m.type !== 'four2pair');
  const oppDanger = opponents.some((i) => ctx.handLens[i] <= 2);
  // 剩 2 张：直接甩最大
  if (hand.length <= 2) {
    const all = genMoves(hand, null);
    return all[all.length - 1] ?? all[0] ?? null;
  }
  if (oppDanger) {
    const strong = nonBomb.filter((m) => m.cards.length >= 2 || m.rank >= 13);
    if (strong.length) return strong[strong.length - 1];
  }
  // 先长组合（清牌快）
  const longCombos = nonBomb.filter((m) => (m.type === 'straight' || m.type === 'pairstraight' || m.type === 'plane' || m.type === 'plane1' || m.type === 'plane2') && m.cards.length >= 5);
  if (longCombos.length) return longCombos[0];
  // 再最小组合
  const smallish = nonBomb.filter((m) => m.cards.length <= 5);
  if (smallish.length) return smallish[0];
  const anyNb = candidates.filter((m) => m.type !== 'bomb' && m.type !== 'rocket');
  if (anyNb.length) return anyNb[0];
  return candidates[0];
}

/** 接牌策略。
 *  v4.9.70 机主反馈「AI 忘记地主/农民身份乱压队友、炸弹时机离谱」根修：
 *  - 农民不压农民：队友出的牌一律让行（除非这手能直接出完抢先赢，或地主只剩 1~2 张
 *    需要截胡夺先手）。旧版只在「队友剩牌≤4 且牌点≥10」才让，其余情况用最小牌
 *    压队友——看起来像不知道谁是队友。
 *  - 炸弹只在真正值的时候丢：对手快跑完（≤2 张）/ 自己残局收尾（≤6 张）/ 中局
 *    拆对手 5 张以上的大组合。旧版「上家牌点≥14 就炸」会把炸弹白白丢在一张 A/
 *    一对 2 上——时机离谱。 */
function decideFollow(hand: CardId[], ctx: AiContext, lastShape: MoveShape, lastBy: number): MoveShape | null {
  const myIsLandlord = ctx.seat === ctx.landlord;
  const others = [0, 1, 2].filter((i) => i !== ctx.seat);
  const teammates = myIsLandlord ? [] : others.filter((i) => i !== ctx.landlord);
  const opponents = myIsLandlord ? others : [ctx.landlord];
  const beatsList = genMoves(hand, lastShape);
  if (beatsList.length === 0) return null;

  // v4.9.70 农民不压农民：队友的牌一律让行，只有两种例外——
  // ① 这手能把我直接打空（农民任一人先出完 = 整队赢，压队友赢牌天经地义）；
  // ② 地主只剩 1~2 张：再让牌地主就逃了，用最小解截胡夺回先手
  if (teammates.includes(lastBy)) {
    const winNow = beatsList.find((m) => m.cards.length === hand.length);
    if (winNow) return winNow;
    if (!myIsLandlord && ctx.handLens[ctx.landlord] <= 2) return beatsList[0];
    return null;
  }

  const nonBomb = beatsList.filter((m) => m.type !== 'bomb' && m.type !== 'rocket');
  if (nonBomb.length > 0) {
    const oppLow = opponents.some((i) => ctx.handLens[i] === 1);
    if (oppLow && lastShape.type === 'single') {
      // 对手报单：出最大的单张顶住（防逃单）
      const big = [...nonBomb].filter((m) => m.type === 'single');
      if (big.length) return big[big.length - 1];
      return nonBomb[0];
    }
    if (hand.length - nonBomb[0].cards.length <= 2) return nonBomb[0];
    return nonBomb[0];
  }
  // 只剩炸弹/王炸能压：掂量时机（v4.9.70 口径）——对手快跑完（≤2 张）必炸；
  // 自己 ≤6 张残局收尾可炸；中局拆对手 5 张以上大组合可炸；否则忍住不炸
  const threat = opponents.some((i) => ctx.handLens[i] <= 2);
  const endgame = hand.length <= 6;
  const bigCombo = lastShape.cards.length >= 5 && hand.length <= 10;
  if (threat || endgame || bigCombo) return beatsList[0];
  return null;
}

// ---------------- 序列化（联机传输） ----------------

/** 传输用公开状态（不含各家手牌） */
export function publicState(s: DdzState): Record<string, unknown> {
  return {
    phase: s.phase,
    seed: s.seed,
    landlord: s.landlord,
    turn: s.turn,
    lastPlay: s.lastPlay
      ? { by: s.lastPlay.by, type: s.lastPlay.shape.type, rank: s.lastPlay.shape.rank, len: s.lastPlay.shape.len, cards: s.lastPlay.shape.cards }
      : null,
    passes: s.passes,
    multiplier: s.multiplier,
    baseUnit: s.baseUnit,
    bombCount: s.bombCount,
    handLens: s.players.map((p) => p.hand.length),
    bids: s.players.map((p) => p.bid),
    doubles: s.doubles ?? [],
    bidStage: s.bidStage,
    caller: s.caller,
    bidLog: s.bidLog.slice(-12),
    playedCounts: s.players.map((p) => p.playedCount),
    result: s.result,
    history: s.history.slice(-40).map((h) => ({ by: h.by, type: h.shape.type, rank: h.shape.rank, len: h.shape.len, cards: h.shape.cards, at: h.at })),
    players: s.players.map((p) => ({ key: p.key, name: p.name, isOut: p.isOut })),
  };
}
