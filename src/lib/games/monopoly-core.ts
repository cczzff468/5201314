/**
 * 大富翁联机核心（v4.9.117 机主令「再添加一个大富翁游戏」）——服务端权威状态机。
 *
 * 机主笔记口径（24 篇笔记摘要）：
 * - 目标：买地、收租、建房，让所有对手破产——最后没破产的玩家赢。2-8 人（本桌 2-12 人，
 *   v4.9.118 匹配可选人数后座位改横排，不再受四角限制）。
 * - 准备：每人初始资金 1500，棋子放起点。
 * - 回合：掷两颗骰子按点数顺时针移动；掷出相同点数可再掷一次；连续三次双骰直接进监狱。
 * - 事件：无主地皮可按标价购买（本桌简化：不买不拍卖，跳过）；别人的地付租金（有房/旅馆租金大涨）；
 *   机会/命运格抽卡立即执行（拿钱/罚款/移动/进监狱/出狱卡）；经过或停在起点领 200 工资；
 *   监狱三种进法（踩格/卡片/三连双骰）；监狱期间不收租（机主笔记口径）；免费停车只是休息。
 * - 地产：集齐同色一整套才能建房；建房必须均匀（不能在一块上盖满再盖下一块）；
 *   每块最多 4 栋房，4 栋可换 1 旅馆（租金最高档）。
 * - 付不起钱：自动按最优顺序变现（卖房半价 → 抵押半价；赎回 +10%），仍不足 → 破产出局，
 *   资产（未抵押地契）划给债主，欠银行则地契回银行重新无主。
 * - 简化项（写进玩法卡）：不买不拍卖、无玩家间交易（后续可加）、监狱不收租。
 *
 * 大富翁是全信息公开游戏（无手牌/无暗牌）：stateJson 全量即可，gameRoomView 整包下发。
 */

/**
 * 棋子所在格：0 起点 … 47（顺时针）。
 * v4.9.126 机主令「加格子的大地图」：40 格 → 48 格（13×13 外环，每边 11 格 + 四角）——
 * 新增「西北」青色组（西安 / 兰州）、旅游税、命运 ×1、机会 ×1、公用「电信局」、第 5 座车站「机场」、公园；
 * 四角改到 0 / 12 / 24 / 36（起点 / 监狱 / 免费停车 / 进监狱）。进行中的老房间按新坐标继续走（全公开状态，无需迁移）。
 */
export const MONO_KIND = 'monopoly';
export const MONO_START_CASH = 1500;
export const MONO_BOARD_SIZE = 48;
export const MONO_JAIL_POS = 12;
export const MONO_GO_JAIL_POS = 36;
export const MONO_PARK_POS = 24;
/** 每边的格数（不含角）= 四角间距 */
export const MONO_SIDE = MONO_JAIL_POS;
/** 各阶段秒预算（服务端看门狗 monoTimeup 权威校验用） */
export const MONO_PHASE_SECONDS: Record<string, number> = {
  turn: 45,   // 掷骰前（可建房/出狱操作）
  buy: 20,    // 停无主地的买不买
  move: 8,    // 事件已结算，等待收尾/双骰再掷（客户端自动，仅兜底）
};

export type MonoTileKind = 'go' | 'prop' | 'station' | 'utility' | 'chance' | 'fortune' | 'tax' | 'jail' | 'gojail' | 'park';

export interface MonoTileDef {
  idx: number;
  kind: MonoTileKind;
  /** 显示名 */
  name: string;
  /** 颜色组（prop：brown/lightblue/teal/pink/orange/red/yellow/green/darkblue） */
  group?: string;
  /** 买价（prop/station/utility） */
  price?: number;
  /** prop 租金表：[无房, 1房, 2房, 3房, 4房, 旅馆]；station/utility 用 ownRent */
  rent?: number[];
  /** 每栋房成本（prop） */
  houseCost?: number;
}

/** 48 格棋盘（v4.9.122 地名用城市、同色组=一片区域；v4.9.126 扩到 48 格：价格与租金表沿用经典平衡，青色组补在宁波之后、监狱之前） */
export const MONO_TILES: MonoTileDef[] = [
  { idx: 0, kind: 'go', name: '起点' },
  { idx: 1, kind: 'prop', name: '南京', group: 'brown', price: 60, rent: [2, 10, 30, 90, 160, 250], houseCost: 50 },
  { idx: 2, kind: 'fortune', name: '命运' },
  { idx: 3, kind: 'prop', name: '苏州', group: 'brown', price: 60, rent: [4, 20, 60, 180, 320, 450], houseCost: 50 },
  { idx: 4, kind: 'tax', name: '所得税', price: 200 },
  { idx: 5, kind: 'station', name: '东站', price: 200 },
  { idx: 6, kind: 'prop', name: '杭州', group: 'lightblue', price: 100, rent: [6, 30, 90, 270, 400, 550], houseCost: 50 },
  { idx: 7, kind: 'chance', name: '机会' },
  { idx: 8, kind: 'prop', name: '无锡', group: 'lightblue', price: 100, rent: [6, 30, 90, 270, 400, 550], houseCost: 50 },
  { idx: 9, kind: 'prop', name: '宁波', group: 'lightblue', price: 120, rent: [8, 40, 100, 300, 450, 600], houseCost: 50 },
  // v4.9.126 新增：西北组（青）
  { idx: 10, kind: 'prop', name: '西安', group: 'teal', price: 130, rent: [10, 60, 180, 540, 720, 900], houseCost: 100 },
  { idx: 11, kind: 'prop', name: '兰州', group: 'teal', price: 130, rent: [12, 70, 200, 550, 730, 910], houseCost: 100 },
  { idx: 12, kind: 'jail', name: '监狱 / 探访' },
  { idx: 13, kind: 'prop', name: '成都', group: 'pink', price: 140, rent: [10, 50, 150, 450, 625, 750], houseCost: 100 },
  { idx: 14, kind: 'utility', name: '发电厂', price: 150 },
  { idx: 15, kind: 'prop', name: '重庆', group: 'pink', price: 140, rent: [10, 50, 150, 450, 625, 750], houseCost: 100 },
  { idx: 16, kind: 'prop', name: '昆明', group: 'pink', price: 160, rent: [12, 60, 180, 500, 700, 900], houseCost: 100 },
  { idx: 17, kind: 'station', name: '西站', price: 200 },
  { idx: 18, kind: 'prop', name: '武汉', group: 'orange', price: 180, rent: [14, 70, 200, 550, 750, 950], houseCost: 100 },
  { idx: 19, kind: 'fortune', name: '命运' },
  { idx: 20, kind: 'prop', name: '郑州', group: 'orange', price: 180, rent: [14, 70, 200, 550, 750, 950], houseCost: 100 },
  { idx: 21, kind: 'prop', name: '长沙', group: 'orange', price: 200, rent: [16, 80, 220, 600, 800, 1000], houseCost: 100 },
  // v4.9.126 新增
  { idx: 22, kind: 'fortune', name: '命运' },
  { idx: 23, kind: 'tax', name: '旅游税', price: 75 },
  { idx: 24, kind: 'park', name: '免费停车' },
  { idx: 25, kind: 'prop', name: '北京', group: 'red', price: 220, rent: [18, 90, 250, 700, 875, 1050], houseCost: 150 },
  { idx: 26, kind: 'chance', name: '机会' },
  { idx: 27, kind: 'prop', name: '天津', group: 'red', price: 220, rent: [18, 90, 250, 700, 875, 1050], houseCost: 150 },
  { idx: 28, kind: 'prop', name: '青岛', group: 'red', price: 240, rent: [20, 100, 300, 750, 925, 1100], houseCost: 150 },
  { idx: 29, kind: 'station', name: '南站', price: 200 },
  { idx: 30, kind: 'prop', name: '沈阳', group: 'yellow', price: 260, rent: [22, 110, 330, 800, 975, 1150], houseCost: 150 },
  { idx: 31, kind: 'prop', name: '大连', group: 'yellow', price: 260, rent: [22, 110, 330, 800, 975, 1150], houseCost: 150 },
  { idx: 32, kind: 'utility', name: '自来水厂', price: 150 },
  { idx: 33, kind: 'prop', name: '哈尔滨', group: 'yellow', price: 280, rent: [24, 120, 360, 850, 1025, 1200], houseCost: 150 },
  // v4.9.126 新增
  { idx: 34, kind: 'chance', name: '机会' },
  { idx: 35, kind: 'utility', name: '电信局', price: 150 },
  { idx: 36, kind: 'gojail', name: '进监狱' },
  { idx: 37, kind: 'prop', name: '上海', group: 'green', price: 300, rent: [26, 130, 390, 900, 1100, 1275], houseCost: 200 },
  { idx: 38, kind: 'prop', name: '深圳', group: 'green', price: 300, rent: [26, 130, 390, 900, 1100, 1275], houseCost: 200 },
  { idx: 39, kind: 'fortune', name: '命运' },
  { idx: 40, kind: 'prop', name: '广州', group: 'green', price: 320, rent: [28, 150, 450, 1000, 1200, 1400], houseCost: 200 },
  { idx: 41, kind: 'station', name: '北站', price: 200 },
  { idx: 42, kind: 'chance', name: '机会' },
  { idx: 43, kind: 'tax', name: '奢侈税', price: 100 },
  { idx: 44, kind: 'prop', name: '香港', group: 'darkblue', price: 350, rent: [35, 175, 500, 1100, 1300, 1500], houseCost: 200 },
  { idx: 45, kind: 'prop', name: '澳门', group: 'darkblue', price: 400, rent: [50, 200, 600, 1400, 1700, 2000], houseCost: 200 },
  // v4.9.126 新增：机场（第 5 座车站）+ 公园，正好在起点前「落地回家」
  { idx: 46, kind: 'park', name: '公园' },
  { idx: 47, kind: 'station', name: '机场', price: 200 },
];

/** 按名字找格号（卡牌目标格用它引用，改名/挪位不漂移） */
export const monoTileIdx = (name: string): number => MONO_TILES.find((t) => t.name === name)?.idx ?? 0;

export const MONO_GROUP_TILES: Record<string, number[]> = {};
for (const t of MONO_TILES) {
  if (t.kind === 'prop' && t.group) (MONO_GROUP_TILES[t.group] ??= []).push(t.idx);
}

export type MonoCard =
  | { id: string; text: string; kind: 'money'; amount: number }
  | { id: string; text: string; kind: 'jail' }
  | { id: string; text: string; kind: 'jailcard' }
  | { id: string; text: string; kind: 'move'; to: number; passGo: boolean }
  | { id: string; text: string; kind: 'repair'; perHouse: number; perHotel: number };

/** 机会卡（简化经典 8 张） */
export const MONO_CHANCE_CARDS: MonoCard[] = [
  { id: 'c1', text: '前进到起点，领 200 工资', kind: 'move', to: 0, passGo: true },
  { id: 'c2', text: `前进到青岛（${monoTileIdx('青岛')} 号格）`, kind: 'move', to: monoTileIdx('青岛'), passGo: true },
  { id: 'c3', text: '银行分红，收 50', kind: 'money', amount: 50 },
  { id: 'c4', text: '股票获利，收 50', kind: 'money', amount: 50 },
  { id: 'c5', text: '超速罚款，交 15', kind: 'money', amount: -15 },
  { id: 'c6', text: '进监狱，直接坐牢', kind: 'jail' },
  { id: 'c7', text: '出狱卡——留着或卖给别的玩家（本桌自动使用）', kind: 'jailcard' },
  { id: 'c8', text: '房屋检修：每栋房 25、每旅馆 100', kind: 'repair', perHouse: 25, perHotel: 100 },
];

/** 命运卡（简化经典 8 张） */
export const MONO_FORTUNE_CARDS: MonoCard[] = [
  { id: 'f1', text: '银行记账失误，退你 200', kind: 'money', amount: 200 },
  { id: 'f2', text: '医生的诊疗费，交 50', kind: 'money', amount: -50 },
  { id: 'f3', text: '医院账单，交 100', kind: 'money', amount: -100 },
  { id: 'f4', text: '遗产继承，收 100', kind: 'money', amount: 100 },
  { id: 'f5', text: '学费，交 50', kind: 'money', amount: -50 },
  { id: 'f6', text: '税务退款，收 20', kind: 'money', amount: 20 },
  { id: 'f7', text: '进监狱，直接坐牢', kind: 'jail' },
  { id: 'f8', text: '出狱卡——本桌自动使用', kind: 'jailcard' },
];

export interface MonoPlayerState {
  rowId: string;
  cash: number;
  pos: number;
  /** 距上次中弹出局（结算排名用） */
  out: boolean;
  outAt: number;
  /** 在监狱：已蹲几轮（0=不在） */
  jailTurns: number;
  jailCards: number;
  /** 统计 */
  rentPaid: number;
  rentGot: number;
}

export interface MonoPropState {
  /** 拥有者 rowId；''=无主 */
  owner: string;
  /** 0-4 房；5=旅馆 */
  houses: number;
  mortgaged: boolean;
}

export interface MonoLogLine {
  seq: number;
  text: string;
  at: number;
}

/** v4.9.121 钱数流水（棋盘上冒「+200」「-14 租金」用；只留最近 24 条） */
export interface MonoFlow {
  seq: number;
  rowId: string;
  /** 正=收钱 负=付钱 */
  delta: number;
  kind: 'go' | 'rent' | 'tax' | 'card' | 'repair' | 'buy' | 'build' | 'jail' | 'sellhouse' | 'mortgage' | 'unmortgage' | 'trade' | 'bankrupt';
  /** 相关的格（租金/买地/建房/抵押）；没有就冒在玩家棋子处 */
  tile?: number;
  at: number;
}

/** v4.9.121 最近一次走子（客户端据此逐格走动画：walk=一步一步走，false=直达/坐牢） */
export interface MonoMoveRec {
  seq: number;
  rowId: string;
  from: number;
  to: number;
  walk: boolean;
}

/** v4.9.121 玩家间交易提议（发起人 give ⇄ 对方 get；对方答复前一直挂着） */
export interface MonoTradeOffer {
  id: string;
  from: string;
  to: string;
  /** 发起人给出的 */
  give: { cash: number; tiles: number[] };
  /** 发起人想要的（对方的） */
  get: { cash: number; tiles: number[] };
  at: number;
}

export interface MonoState {
  phase: 'turn' | 'buy' | 'over';
  /** 本轮行动者（rowId） */
  turnRowId: string;
  /** 座位序（开局全员，永远不变） */
  order: string[];
  startRowId: string;
  round: number;
  players: Record<string, MonoPlayerState>;
  props: Record<string, MonoPropState>;
  /** 最近一次掷骰 */
  dice: [number, number] | null;
  /** 本回合已连掷的双骰次数（3 连直接坐牢） */
  doubles: number;
  /** 最近抽的卡（展示用） */
  lastCard: MonoCard | null;
  lastEvent: string;
  /** 买地待决：当前玩家停的无主地（phase='buy'） */
  buyTile: number | null;
  log: MonoLogLine[];
  logSeq: number;
  phaseAt: number;
  turnSeq: number;
  startedAt: number;
  /** v4.9.121 新增（老房间反序列化可能缺 → 用到时兜底） */
  flows?: MonoFlow[];
  flowSeq?: number;
  lastMove?: MonoMoveRec | null;
  moveSeq?: number;
  trade?: MonoTradeOffer | null;
  tradeSeq?: number;
}

export type MonoMoveResult = { ok: true } | { ok: false; err: string };

const rnd = (n: number): number => Math.floor(Math.random() * n);
const rollDie = (): number => 1 + rnd(6);
export const monoTile = (idx: number): MonoTileDef => MONO_TILES[((idx % MONO_BOARD_SIZE) + MONO_BOARD_SIZE) % MONO_BOARD_SIZE];

export function monoInit(order: string[]): MonoState {
  const players: Record<string, MonoPlayerState> = {};
  for (const id of order) {
    players[id] = { rowId: id, cash: MONO_START_CASH, pos: 0, out: false, outAt: 0, jailTurns: 0, jailCards: 0, rentPaid: 0, rentGot: 0 };
  }
  return {
    phase: 'turn',
    turnRowId: order[0] ?? '',
    order: [...order],
    startRowId: order[0] ?? '',
    round: 1,
    players,
    props: {},
    dice: null,
    doubles: 0,
    lastCard: null,
    lastEvent: '开局：每人 1500 起步资金，掷两颗骰子出发',
    buyTile: null,
    log: [],
    logSeq: 0,
    phaseAt: Date.now(),
    turnSeq: 1,
    startedAt: Date.now(),
    flows: [],
    flowSeq: 0,
    lastMove: null,
    moveSeq: 0,
    trade: null,
    tradeSeq: 0,
  };
}

export function monoAlive(st: MonoState): string[] {
  return st.order.filter((id) => !st.players[id]?.out);
}

export function monoNextAlive(st: MonoState, from: string): string {
  const alive = monoAlive(st);
  if (alive.length === 0) return '';
  const idx = st.order.indexOf(from);
  for (let i = 1; i <= st.order.length; i++) {
    const cand = st.order[(idx + i + st.order.length) % st.order.length];
    if (cand && alive.includes(cand)) return cand;
  }
  return alive[0];
}

/** 唯一没破产的 → rowId；否则 null */
export function monoWinner(st: MonoState): string | null {
  const alive = monoAlive(st);
  return alive.length <= 1 ? (alive[0] ?? null) : null;
}

function log(st: MonoState, text: string): void {
  st.logSeq += 1;
  st.log.push({ seq: st.logSeq, text, at: Date.now() });
  if (st.log.length > 40) st.log.splice(0, st.log.length - 40);
  st.lastEvent = text;
}

/** v4.9.121 记一笔钱数流水（棋盘冒数字用）；老状态缺字段时补上 */
function flow(st: MonoState, rowId: string, delta: number, kind: MonoFlow['kind'], tile?: number): void {
  if (!delta) return;
  if (!Array.isArray(st.flows)) st.flows = [];
  st.flowSeq = (st.flowSeq ?? 0) + 1;
  st.flows.push({ seq: st.flowSeq, rowId, delta, kind, tile, at: Date.now() });
  if (st.flows.length > 24) st.flows.splice(0, st.flows.length - 24);
}

/** v4.9.121 记一笔走子（客户端据此播逐格动画；walk=false 直达/坐牢） */
function moveRec(st: MonoState, rowId: string, from: number, to: number, walk: boolean): void {
  st.moveSeq = (st.moveSeq ?? 0) + 1;
  st.lastMove = { seq: st.moveSeq, rowId, from, to, walk };
}

function propOf(st: MonoState, tile: number): MonoPropState {
  const key = String(tile);
  return st.props[key] ?? (st.props[key] = { owner: '', houses: 0, mortgaged: false });
}

/** 地租：prop 按房数查表（无房时看是否凑齐全套 → 基础租 ×2）；station 按拥有数；utility 按点数 ×4/×10 */
export function monoRentOf(st: MonoState, tile: number, diceSum: number): number {
  const def = monoTile(tile);
  const p = st.props[String(tile)];
  if (!p || !p.owner || p.mortgaged) return 0;
  if (def.kind === 'prop') {
    if (!def.rent) return 0;
    const rent = def.rent[Math.min(5, p.houses)];
    if (p.houses === 0 && monoOwnsFullGroup(st, p.owner, def.group!)) return rent * 2;
    return rent;
  }
  if (def.kind === 'station') {
    const own = MONO_TILES.filter((t) => t.kind === 'station' && st.props[String(t.idx)]?.owner === p.owner && !st.props[String(t.idx)]?.mortgaged).length;
    // v4.9.126 五座车站（东站/西站/南站/北站/机场）：25 / 50 / 100 / 200 / 300
    return [25, 50, 100, 200, 300][Math.min(4, Math.max(0, own - 1))];
  }
  if (def.kind === 'utility') {
    const own = MONO_TILES.filter((t) => t.kind === 'utility' && st.props[String(t.idx)]?.owner === p.owner && !st.props[String(t.idx)]?.mortgaged).length;
    return diceSum * (own >= 2 ? 10 : 4); // 三家公用（发电厂/自来水厂/电信局）：≥2 家 ×10
  }
  return 0;
}

/** 玩家是否集齐某颜色组（只算未抵押？——经典规则抵押也算拥有，建房只看地契） */
export function monoOwnsFullGroup(st: MonoState, rowId: string, group: string): boolean {
  const tiles = MONO_GROUP_TILES[group] ?? [];
  return tiles.length > 0 && tiles.every((t) => st.props[String(t)]?.owner === rowId);
}

/** 我的总资产（地契原价 + 房成本 + 现金；破产判定/面板显示用） */
export function monoNetWorth(st: MonoState, rowId: string): number {
  let worth = st.players[rowId]?.cash ?? 0;
  for (const [k, p] of Object.entries(st.props)) {
    if (p.owner !== rowId) continue;
    const def = monoTile(Number(k));
    worth += p.mortgaged ? Math.floor((def.price ?? 0) / 2) : def.price ?? 0;
    if (def.houseCost) worth += p.houses * def.houseCost;
  }
  return worth;
}

/** 我的未抵押地皮数 */
export function monoPropCount(st: MonoState, rowId: string): number {
  return Object.entries(st.props).filter(([k, p]) => p.owner === rowId && !p.mortgaged).length;
}

/** 付不起时的自动变现：均匀卖房（半价）→ 抵押地皮（半价）；返回是否凑齐 */
export function monoRaiseCash(st: MonoState, rowId: string, need: number): boolean {
  const pl = st.players[rowId];
  if (!pl) return false;
  // 1) 卖房：从房最多的地开始卖（保持均匀）
  for (let guard = 0; guard < 200 && pl.cash < need; guard++) {
    let best = -1;
    let bestH = 0;
    for (const [k, p] of Object.entries(st.props)) {
      if (p.owner !== rowId || p.houses <= 0) continue;
      if (p.houses > bestH) { bestH = p.houses; best = Number(k); }
    }
    if (best < 0) break;
    const p = st.props[String(best)];
    p.houses -= 1;
    const back = Math.floor((monoTile(best).houseCost ?? 0) / 2);
    pl.cash += back;
    flow(st, rowId, back, 'sellhouse', best);
  }
  // 2) 抵押：优先抵押没房的散地（先贵的？经典无要求——按原价从低到高抵押，保留核心资产）
  const keys = Object.entries(st.props)
    .filter(([, p]) => p.owner === rowId && !p.mortgaged && p.houses === 0)
    .map(([k]) => Number(k))
    .sort((a, b) => (monoTile(a).price ?? 0) - (monoTile(b).price ?? 0));
  for (const k of keys) {
    if (pl.cash >= need) break;
    const p = st.props[String(k)];
    p.mortgaged = true;
    const got = monoMortgageValue(k);
    pl.cash += got;
    flow(st, rowId, got, 'mortgage', k);
    log(st, `${nameOf(st, rowId)} 把「${monoTile(k).name}」抵押给了银行`);
  }
  return pl.cash >= need;
}

/** 名字解析由 route/UI 注入（stateJson 不存名字快照，展示走成员表） */
let nameResolver: (rowId: string) => string = (id) => String(id);
export function monoNameResolver(fn: (rowId: string) => string): void { nameResolver = fn; }
function nameOf(st: MonoState, rowId: string): string { void st; return nameResolver(rowId); }

/**
 * 付款（付给另一位玩家或银行）：付不起 → 自动变现 → 仍不足 → 破产：
 * 资产（未抵押地契）划给债主（现金余量也归债主），欠银行则地契回银行重新无主。返回是否存活。
 */
export function monoPay(st: MonoState, rowId: string, amount: number, toRowId: string): { paid: boolean; sys: string } {
  const pl = st.players[rowId];
  if (!pl || amount <= 0) return { paid: true, sys: '' };
  const creditor = toRowId ? st.players[toRowId] : null;
  if (pl.cash < amount && !monoRaiseCash(st, rowId, amount)) {
    // 破产：现金+地契全部划给债主；欠银行则地契回无主
    const give = pl.cash;
    if (creditor) {
      creditor.cash += give;
      creditor.rentGot += amount;
      for (const [, p] of Object.entries(st.props)) {
        if (p.owner === rowId) {
          p.owner = toRowId;
          p.houses = 0; // 房子回银行（经典口径：破产方房子被银行折价收回）
        }
      }
      pl.rentPaid += give;
      pl.out = true;
      pl.outAt = Date.now();
      pl.cash = 0;
      // v4.9.121 出狱卡随资产归债主（欠银行则作废）——破产者身上不再留着卡
      if (pl.jailCards > 0) { creditor.jailCards += pl.jailCards; log(st, `${nameOf(st, rowId)} 的 ${pl.jailCards} 张出狱卡归 ${nameOf(st, toRowId)}`); }
      pl.jailCards = 0;
      pl.jailTurns = 0;
      flow(st, toRowId, give, 'bankrupt');
      dropTrade(st, `${nameOf(st, rowId)} 破产`);
      log(st, `${nameOf(st, rowId)} 破产离场，全部资产移交 ${nameOf(st, toRowId)}`);
      return { paid: false, sys: `${nameOf(st, rowId)} 破产出局` };
    }
    for (const [, p] of Object.entries(st.props)) {
      if (p.owner === rowId) { p.owner = ''; p.houses = 0; p.mortgaged = false; }
    }
    pl.out = true;
    pl.outAt = Date.now();
    pl.cash = 0;
    pl.jailCards = 0;
    pl.jailTurns = 0;
    dropTrade(st, `${nameOf(st, rowId)} 破产`);
    log(st, `${nameOf(st, rowId)} 破产离场，地契归还银行重新无主`);
    return { paid: false, sys: `${nameOf(st, rowId)} 破产出局` };
  }
  pl.cash -= amount;
  pl.rentPaid += amount;
  if (creditor) { creditor.cash += amount; creditor.rentGot += amount; }
  return { paid: true, sys: '' };
}

/** 挪到指定格（含经过起点领工资；goDirect=true=坐牢式直达不发工资） */
function moveTo(st: MonoState, rowId: string, to: number, passGo: boolean): void {
  const pl = st.players[rowId];
  if (!pl) return;
  moveRec(st, rowId, pl.pos, to, true);
  if (passGo && to < pl.pos && !(to === 0 && pl.pos === 0)) {
    pl.cash += 200;
    flow(st, rowId, 200, 'go', 0);
    log(st, `${nameOf(st, rowId)} 经过起点，领 200 工资`);
  }
  pl.pos = to;
}

function sendToJail(st: MonoState, rowId: string): void {
  const pl = st.players[rowId];
  if (!pl) return;
  moveRec(st, rowId, pl.pos, MONO_JAIL_POS, false);
  pl.pos = MONO_JAIL_POS;
  pl.jailTurns = 1;
  st.doubles = 0;
  log(st, `${nameOf(st, rowId)} 被押进监狱（3 轮内掷出双骰可出狱，或付 50 / 用出狱卡）`);
}

function drawCard(st: MonoState, deck: MonoCard[]): void {
  const card = deck[rnd(deck.length)];
  st.lastCard = card;
  const pl = st.players[st.turnRowId];
  if (!pl || !card) return;
  log(st, `${nameOf(st, st.turnRowId)} 抽到「${card.text}」`);
  if (card.kind === 'money') {
    if (card.amount >= 0) { pl.cash += card.amount; flow(st, st.turnRowId, card.amount, 'card'); }
    else monoPay(st, st.turnRowId, -card.amount, '');
    if (card.amount < 0) flow(st, st.turnRowId, card.amount, 'card');
  } else if (card.kind === 'jail') {
    sendToJail(st, st.turnRowId);
  } else if (card.kind === 'jailcard') {
    pl.jailCards += 1;
  } else if (card.kind === 'move') {
    moveTo(st, st.turnRowId, card.to, card.passGo);
    resolveTile(st, st.turnRowId, false);
  } else if (card.kind === 'repair') {
    let houses = 0;
    let hotels = 0;
    for (const [, p] of Object.entries(st.props)) {
      if (p.owner !== st.turnRowId) continue;
      if (p.houses === 5) hotels += 1;
      else houses += p.houses;
    }
    const fee = houses * card.perHouse + hotels * card.perHotel;
    if (fee > 0) flow(st, st.turnRowId, -fee, 'repair');
    monoPay(st, st.turnRowId, fee, '');
  }
}

/** 停格结算（roll 后或卡牌移动后调用）——返回是否进入买地待决 */
function resolveTile(st: MonoState, rowId: string, isRoll: boolean): void {
  const pl = st.players[rowId];
  if (!pl || pl.out) return;
  const def = monoTile(pl.pos);
  const diceSum = (st.dice?.[0] ?? 0) + (st.dice?.[1] ?? 0);
  if (def.kind === 'prop' || def.kind === 'station' || def.kind === 'utility') {
    const p = propOf(st, pl.pos);
    if (!p.owner) {
      if ((def.price ?? 0) <= pl.cash) {
        st.buyTile = pl.pos;
        st.phase = 'buy';
        st.phaseAt = Date.now();
        log(st, `${nameOf(st, rowId)} 停在无主的「${def.name}」（标价 ${def.price}）——买不买？`);
        return;
      }
      log(st, `${nameOf(st, rowId)} 停在无主的「${def.name}」，现金不够标价，先不买`);
      return;
    }
    if (p.owner === rowId) {
      log(st, `${nameOf(st, rowId)} 回到自己家「${def.name}」歇脚`);
      return;
    }
    if (p.mortgaged) {
      log(st, `${nameOf(st, rowId)} 停在 ${nameOf(st, p.owner)} 的「${def.name}」——已抵押，免租`);
      return;
    }
    // 监狱期间不收租（机主笔记口径）——蹲牢的人踩到别人的地也不付
    if (pl.jailTurns > 0) {
      log(st, `${nameOf(st, rowId)} 在蹲监狱，免付「${def.name}」的租`);
      return;
    }
    const rent = monoRentOf(st, pl.pos, isRoll ? diceSum : 7);
    flow(st, rowId, -rent, 'rent', pl.pos);
    flow(st, p.owner, rent, 'rent', pl.pos);
    const r = monoPay(st, rowId, rent, p.owner);
    if (r.paid) log(st, `${nameOf(st, rowId)} 付给 ${nameOf(st, p.owner)} 「${def.name}」租金 ${rent}`);
    return;
  }
  if (def.kind === 'tax') {
    flow(st, rowId, -(def.price ?? 0), 'tax', pl.pos);
    const r = monoPay(st, rowId, def.price ?? 0, '');
    if (r.paid) log(st, `${nameOf(st, rowId)} 交「${def.name}」${def.price}`);
    return;
  }
  if (def.kind === 'chance') { drawCard(st, MONO_CHANCE_CARDS); return; }
  if (def.kind === 'fortune') { drawCard(st, MONO_FORTUNE_CARDS); return; }
  if (def.kind === 'gojail') { sendToJail(st, rowId); return; }
  if (def.kind === 'go') { log(st, `${nameOf(st, rowId)} 正停在起点`); return; }
  if (def.kind === 'jail') { log(st, `${nameOf(st, rowId)} 只是来监狱探监，虚惊一场`); return; }
  if (def.kind === 'park') { log(st, `${nameOf(st, rowId)} 在免费停车歇了歇`); return; }
}

/** 我的地皮能不能建房（集齐全套 + 均匀建房 + 现金够） */
export function monoCanBuild(st: MonoState, rowId: string, tile: number): { ok: boolean; err: string } {
  const def = monoTile(tile);
  if (def.kind !== 'prop' || !def.group || !def.houseCost) return { ok: false, err: '这块地不能建房' };
  const p = st.props[String(tile)];
  if (!p || p.owner !== rowId) return { ok: false, err: '不是你的地' };
  if (p.mortgaged) return { ok: false, err: '已抵押的地不能建房' };
  if (!monoOwnsFullGroup(st, rowId, def.group)) return { ok: false, err: '要集齐全套同色地才能建房' };
  const group = MONO_GROUP_TILES[def.group] ?? [tile];
  // v4.9.121 经典口径：同组有抵押地就不能建房（先赎回）
  if (group.some((t) => st.props[String(t)]?.mortgaged)) return { ok: false, err: '同组有抵押地，先赎回才能建房' };
  if (p.houses >= 5) return { ok: false, err: '已经是旅馆了' };
  const minH = Math.min(...group.map((t) => st.props[String(t)]?.houses ?? 0));
  if (p.houses > minH) return { ok: false, err: '建房要均匀：先给房少的那块盖' };
  if ((st.players[rowId]?.cash ?? 0) < def.houseCost) return { ok: false, err: '现金不够' };
  return { ok: true, err: '' };
}

/** 建房（在 phase='turn' 且轮到你时，掷骰前后都行）——5=旅馆 */
export function monoBuild(st: MonoState, rowId: string, tile: number): MonoMoveResult {
  if (st.phase !== 'turn' || st.turnRowId !== rowId) return { ok: false, err: '只有轮到你时能建房' };
  const c = monoCanBuild(st, rowId, tile);
  if (!c.ok) return { ok: false, err: c.err };
  st.phaseAt = Date.now();
  const def = monoTile(tile);
  const p = propOf(st, tile);
  p.houses += 1;
  st.players[rowId].cash -= def.houseCost ?? 0;
  flow(st, rowId, -(def.houseCost ?? 0), 'build', tile);
  log(st, `${nameOf(st, rowId)} 在「${def.name}」${p.houses === 5 ? '盖起了旅馆' : `盖了第 ${p.houses} 栋房`}（花 ${def.houseCost}）`);
  return { ok: true };
}

/** 出狱：付 50 / 用出狱卡（然后正常掷骰走人） */
export function monoLeaveJail(st: MonoState, rowId: string, how: 'pay' | 'card'): MonoMoveResult {
  if (st.phase !== 'turn' || st.turnRowId !== rowId) return { ok: false, err: '还没轮到你' };
  const pl = st.players[rowId];
  if (!pl || pl.jailTurns <= 0) return { ok: false, err: '你没在蹲监狱' };
  st.phaseAt = Date.now();
  if (how === 'pay') {
    flow(st, rowId, -50, 'jail');
    const r = monoPay(st, rowId, 50, '');
    if (!r.paid) return { ok: false, err: '付不起 50 保释金' };
    pl.jailTurns = 0;
    log(st, `${nameOf(st, rowId)} 交了 50 保释金，出狱`);
    return { ok: true };
  }
  if (pl.jailCards <= 0) return { ok: false, err: '没有出狱卡' };
  pl.jailCards -= 1;
  pl.jailTurns = 0;
  log(st, `${nameOf(st, rowId)} 用出狱卡出狱`);
  return { ok: true };
}

/** 买地（phase='buy' 时） */
export function monoBuy(st: MonoState, rowId: string, want: boolean): MonoMoveResult {
  if (st.phase !== 'buy' || st.turnRowId !== rowId) return { ok: false, err: '现在不是你在买地' };
  const tile = st.buyTile;
  if (tile == null) return { ok: false, err: '没有待买的地' };
  const def = monoTile(tile);
  if (want) {
    const pl = st.players[rowId];
    if (!pl || pl.cash < (def.price ?? 0)) return { ok: false, err: '现金不够' };
    pl.cash -= def.price ?? 0;
    propOf(st, tile).owner = rowId;
    flow(st, rowId, -(def.price ?? 0), 'buy', tile);
    log(st, `${nameOf(st, rowId)} 花 ${def.price} 买下了「${def.name}」`);
  } else {
    log(st, `${nameOf(st, rowId)} 没买「${def.name}」（本桌不拍卖，先跳过）`);
  }
  st.buyTile = null;
  st.phase = 'turn';
  st.phaseAt = Date.now();
  return { ok: true };
}

/**
 * 掷骰：监狱内=尝试掷双骰出狱（第 3 轮失败强制付 50 出走）；
 * 监狱外=移动 + 停格结算；双骰（非三连）再来一次，三连双骰直接坐牢。
 * 返回 { sys } 供聊天流播报。
 */
export function monoRoll(st: MonoState, rowId: string): { ok: true; sys: string } | { ok: false; err: string } {
  if (st.phase !== 'turn' || st.turnRowId !== rowId) return { ok: false, err: '还没轮到你' };
  const pl = st.players[rowId];
  if (!pl || pl.out) return { ok: false, err: '你已出局' };
  st.phaseAt = Date.now();
  // v4.9.121 交易要在掷骰前谈妥：谁一掷骰，挂着的交易提议就作废
  dropTrade(st, '有人掷了骰子');
  const d1 = rollDie();
  const d2 = rollDie();
  st.dice = [d1, d2];
  const isDouble = d1 === d2;
  log(st, `${nameOf(st, rowId)} 掷出 ${d1} + ${d2} = ${d1 + d2}${isDouble ? '（双骰）' : ''}`);

  if (pl.jailTurns > 0) {
    if (isDouble) {
      pl.jailTurns = 0;
      log(st, `${nameOf(st, rowId)} 掷出双骰，出狱移动 ${d1 + d2} 格`);
      moveTo(st, rowId, (pl.pos + d1 + d2) % MONO_BOARD_SIZE, true);
      resolveTile(st, rowId, true);
      return { ok: true, sys: `双骰出狱！前进 ${d1 + d2} 格` };
    }
    pl.jailTurns += 1;
    if (pl.jailTurns > 3) {
      flow(st, rowId, -50, 'jail');
      const r = monoPay(st, rowId, 50, '');
      if (!r.paid) return { ok: true, sys: '第三次没掷出双骰，破产在监狱里' };
      pl.jailTurns = 0;
      log(st, `${nameOf(st, rowId)} 三轮没掷出双骰，强制交 50 出狱`);
      moveTo(st, rowId, (pl.pos + d1 + d2) % MONO_BOARD_SIZE, true);
      resolveTile(st, rowId, true);
      return { ok: true, sys: `强制出狱，前进 ${d1 + d2} 格` };
    }
    log(st, `${nameOf(st, rowId)} 没掷出双骰，继续蹲（第 ${pl.jailTurns - 1}/3 轮）`);
    return { ok: true, sys: `没掷出双骰，继续蹲监狱（${pl.jailTurns - 1}/3）` };
  }

  if (isDouble) {
    st.doubles += 1;
    if (st.doubles >= 3) {
      sendToJail(st, rowId);
      return { ok: true, sys: '三连双骰——被押进监狱！' };
    }
  } else {
    st.doubles = 0;
  }
  moveTo(st, rowId, (pl.pos + d1 + d2) % MONO_BOARD_SIZE, true);
  resolveTile(st, rowId, true);
  // 停进了买地待决 → phase 已转 'buy'（买/不买后回 turn，双骰再掷）
  if ((st.phase as string) === 'buy') {
    return { ok: true, sys: `掷出 ${d1}+${d2}，停在${monoTile(st.buyTile ?? 0).name}` };
  }
  if (isDouble && !pl.out) {
    return { ok: true, sys: `双骰！掷完这格还能再掷一次` };
  }
  return { ok: true, sys: `掷出 ${d1}+${d2}，前进 ${d1 + d2} 格` };
}

/** 结束回合（没双骰时手动/超时自动）→ 下一位；顺手重算轮次 */
export function monoEndTurn(st: MonoState): { ok: true; sys: string } | { ok: false; err: string } {
  if (st.phase === 'buy') return { ok: false, err: '先决定买不买这块地' };
  if (st.phase !== 'turn') return { ok: false, err: '现在不能结束回合' };
  const cur = st.turnRowId;
  if (st.players[cur] && !st.players[cur].out) st.doubles = 0;
  dropTrade(st, '回合结束');
  const next = monoNextAlive(st, cur);
  if (!next) return { ok: false, err: '没有下家' };
  // 绕圈（下家座位序 ≤ 当前座位序）→ 轮次 +1
  const curIdx = st.order.indexOf(cur);
  const nextIdx = st.order.indexOf(next);
  if (nextIdx <= curIdx) st.round += 1;
  st.turnRowId = next;
  st.phase = 'turn';
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  st.lastCard = null;
  return { ok: true, sys: '' };
}

/** 看门狗代行动：buy→不买；turn→掷骰；掷完无双骰自动收尾下家 */
export function monoAutoMove(st: MonoState): { acted: string; sys: string } | null {
  if (st.phase === 'buy') {
    const t = st.buyTile ?? -1;
    const r = monoBuy(st, st.turnRowId, false);
    void t;
    return r.ok ? { acted: 'skip', sys: '时间到——系统替 TA 没买这块地' } : null;
  }
  if (st.phase === 'turn') {
    const r = monoRoll(st, st.turnRowId);
    if (!r.ok) return null;
    if ((st.phase as string) === 'buy') return { acted: 'roll', sys: `时间到——系统替 TA 掷了骰子：${r.sys}` };
    const e = monoEndTurn(st);
    return e.ok ? { acted: 'roll', sys: `时间到——系统替 TA 掷了骰子：${r.sys}` } : { acted: 'roll', sys: r.sys };
  }
  return null;
}

/** 终局排名：最后没破产的第 1；其余按破产先后倒序 */
export function monoRanking(st: MonoState, nameOf: (rowId: string) => string): Array<{ rowId: string; name: string; rank: number; cash: number; props: number; netWorth: number }> {
  const winner = monoWinner(st);
  const aliveRest = monoAlive(st).filter((id) => id !== winner);
  const outRest = [...st.order].filter((id) => st.players[id]?.out).sort((a, b) => (st.players[b]?.outAt ?? 0) - (st.players[a]?.outAt ?? 0));
  const ordered = [...(winner ? [winner] : []), ...aliveRest, ...outRest];
  return ordered.map((id, i) => ({
    rowId: id,
    name: nameOf(id),
    rank: i + 1,
    cash: st.players[id]?.cash ?? 0,
    props: monoPropCount(st, id),
    netWorth: monoNetWorth(st, id),
  }));
}

/** 中途离开：记破产离场（不复活）；轮到 TA 的环节顺延；只剩一人 → 收局 */
export function monoLeave(st: MonoState, rowId: string): { ended: boolean; sys: string } {
  if (st.phase === 'over') return { ended: true, sys: '' };
  const pl = st.players[rowId];
  if (pl && !pl.out) {
    pl.out = true;
    pl.outAt = Date.now();
    pl.cash = 0;
    pl.jailCards = 0;
    pl.jailTurns = 0;
    for (const [, p] of Object.entries(st.props)) {
      if (p.owner === rowId) { p.owner = ''; p.houses = 0; p.mortgaged = false; }
    }
  }
  dropTrade(st, `${nameOf(st, rowId)} 离场`);
  const winner = monoWinner(st);
  if (winner) {
    st.phase = 'over';
    return { ended: true, sys: '人走光了，本局收场' };
  }
  if (st.phase !== 'turn') {
    st.phase = 'turn';
    st.buyTile = null;
  }
  if (st.turnRowId === rowId || st.players[st.turnRowId]?.out) {
    st.turnRowId = monoNextAlive(st, rowId);
    st.phaseAt = Date.now();
    st.turnSeq += 1;
  }
  return { ended: false, sys: '有成员离开' };
}

/** 掷完骰没有双骰 → 自动收尾下家（route 在 monoRoll 后调，UI 免去手动「结束回合」） */
export function monoAutoAdvance(st: MonoState): void {
  if (st.phase !== 'turn') return;
  const pl = st.players[st.turnRowId];
  if (!pl) return;
  const isDouble = st.dice ? st.dice[0] === st.dice[1] : false;
  if (pl.out || !isDouble) {
    const e = monoEndTurn(st);
    if (!e.ok) st.phase = 'turn';
  }
  // 双骰且没出局：留在原位再掷（玩家自己点掷骰子按钮）
}

// ===================== v4.9.121 手动抵押 / 赎回 =====================

/** 抵押价 = 标价一半 */
export function monoMortgageValue(tile: number): number {
  return Math.floor((monoTile(tile).price ?? 0) / 2);
}

/** 赎回价 = 抵押价 + 10%（经典口径） */
export function monoUnmortgageCost(tile: number): number {
  const m = monoMortgageValue(tile);
  return m + Math.ceil(m * 0.1);
}

const buyable = (tile: number): boolean => ['prop', 'station', 'utility'].includes(monoTile(tile).kind);

/** 能不能抵押：轮到你（掷骰前后）、是你的可买地、没抵押、这块地和同组都没房（经典：有房的组不能抵押） */
export function monoCanMortgage(st: MonoState, rowId: string, tile: number): { ok: boolean; err: string } {
  const def = monoTile(tile);
  if (!buyable(tile)) return { ok: false, err: '这块地不能抵押' };
  if (st.phase !== 'turn' || st.turnRowId !== rowId) return { ok: false, err: '只有轮到你时能抵押' };
  const p = st.props[String(tile)];
  if (!p || p.owner !== rowId) return { ok: false, err: '不是你的地' };
  if (p.mortgaged) return { ok: false, err: '已经抵押了' };
  if (p.houses > 0) return { ok: false, err: '有房的地不能抵押' };
  if (def.group) {
    const group = MONO_GROUP_TILES[def.group] ?? [];
    if (group.some((t) => (st.props[String(t)]?.houses ?? 0) > 0)) return { ok: false, err: '同组还有房子，不能抵押' };
  }
  return { ok: true, err: '' };
}

/** 抵押：拿回标价一半；地契还在你名下，但停收租、同组不能建房 */
export function monoMortgage(st: MonoState, rowId: string, tile: number): MonoMoveResult {
  const c = monoCanMortgage(st, rowId, tile);
  if (!c.ok) return { ok: false, err: c.err };
  st.phaseAt = Date.now();
  const p = propOf(st, tile);
  p.mortgaged = true;
  const got = monoMortgageValue(tile);
  st.players[rowId].cash += got;
  flow(st, rowId, got, 'mortgage', tile);
  log(st, `${nameOf(st, rowId)} 把「${monoTile(tile).name}」抵押给银行，拿到 ${got}`);
  return { ok: true };
}

/** 能不能赎回：轮到你、是你的、已抵押、现金够（抵押价 + 10%） */
export function monoCanUnmortgage(st: MonoState, rowId: string, tile: number): { ok: boolean; err: string } {
  if (!buyable(tile)) return { ok: false, err: '这块地不能赎回' };
  if (st.phase !== 'turn' || st.turnRowId !== rowId) return { ok: false, err: '只有轮到你时能赎回' };
  const p = st.props[String(tile)];
  if (!p || p.owner !== rowId) return { ok: false, err: '不是你的地' };
  if (!p.mortgaged) return { ok: false, err: '这块地没有抵押' };
  const cost = monoUnmortgageCost(tile);
  if ((st.players[rowId]?.cash ?? 0) < cost) return { ok: false, err: `现金不够（赎回要 ${cost}）` };
  return { ok: true, err: '' };
}

/** 赎回：付抵押价 + 10%，恢复收租 / 建房资格 */
export function monoUnmortgage(st: MonoState, rowId: string, tile: number): MonoMoveResult {
  const c = monoCanUnmortgage(st, rowId, tile);
  if (!c.ok) return { ok: false, err: c.err };
  st.phaseAt = Date.now();
  const p = propOf(st, tile);
  p.mortgaged = false;
  const cost = monoUnmortgageCost(tile);
  st.players[rowId].cash -= cost;
  flow(st, rowId, -cost, 'unmortgage', tile);
  log(st, `${nameOf(st, rowId)} 花 ${cost} 赎回了「${monoTile(tile).name}」`);
  return { ok: true };
}

// ===================== v4.9.121 玩家间交易 =====================

/** 一块地在交易里的账面价值：抵押的按抵押价，其余按标价 */
export function monoTileValue(st: MonoState, tile: number): number {
  return st.props[String(tile)]?.mortgaged ? monoMortgageValue(tile) : monoTile(tile).price ?? 0;
}

/** 交易里的一侧价值（现金 + 地） */
export function monoTradeSideValue(st: MonoState, side: { cash: number; tiles: number[] }): number {
  return (side?.cash ?? 0) + (side?.tiles ?? []).reduce((s, t) => s + monoTileValue(st, t), 0);
}

/** 挂着的交易提议作废（掷骰 / 回合结束 / 破产 / 离场） */
function dropTrade(st: MonoState, reason: string): void {
  if (!st.trade) return;
  st.trade = null;
  log(st, `交易提议作废（${reason}）`);
}

const cleanTiles = (arr: unknown): number[] =>
  Array.isArray(arr) ? [...new Set(arr.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < MONO_BOARD_SIZE))] : [];

/** 这几块地是否都在 who 名下且都没房（有房的地不能交易） */
const tilesOwnedBy = (st: MonoState, who: string, tiles: number[]): boolean =>
  tiles.every((t) => { const p = st.props[String(t)]; return buyable(t) && !!p && p.owner === who && p.houses === 0; });

/** 交易内容的一句话（日志 / 面板用）：A 给出 X ⇄ B 给出 Y */
export function monoDescribeTrade(st: MonoState, t: MonoTradeOffer): string {
  const side = (who: string, part: { cash: number; tiles: number[] }): string => {
    const items: string[] = [];
    if (part.cash > 0) items.push(`¥${part.cash}`);
    for (const x of part.tiles) items.push(`「${monoTile(x).name}」`);
    return `${nameOf(st, who)} 给出 ${items.length ? items.join(' + ') : '什么都不给'}`;
  };
  return `${side(t.from, t.give)}，换 ${side(t.to, t.get)}`;
}

/** 发起交易：只能在自己回合、掷骰前；give=我给对方，get=我要对方的。对方答复前挂在 st.trade */
export function monoTradePropose(st: MonoState, rowId: string, to: string, give: { cash: number; tiles: number[] }, get: { cash: number; tiles: number[] }): MonoMoveResult {
  if (st.phase !== 'turn' || st.turnRowId !== rowId) return { ok: false, err: '只有轮到你、掷骰前才能发起交易' };
  if (st.trade) return { ok: false, err: '已经有一个交易在等答复' };
  const me = st.players[rowId];
  const other = st.players[to];
  if (to === rowId) return { ok: false, err: '不能和自己交易' };
  if (!me || me.out || !other || other.out) return { ok: false, err: '对方已不在桌上' };
  const giveCash = Math.max(0, Math.floor(Number(give?.cash) || 0));
  const getCash = Math.max(0, Math.floor(Number(get?.cash) || 0));
  const giveTiles = cleanTiles(give?.tiles);
  const getTiles = cleanTiles(get?.tiles);
  if (giveCash === 0 && getCash === 0 && giveTiles.length === 0 && getTiles.length === 0) return { ok: false, err: '交易里得有点东西' };
  if (giveCash > me.cash) return { ok: false, err: '你给的现金超过了你的现金' };
  if (getCash > other.cash) return { ok: false, err: `对方现金不够 ${getCash}` };
  if (!tilesOwnedBy(st, rowId, giveTiles)) return { ok: false, err: '你给出的地里有不是你的，或上面有房' };
  if (!tilesOwnedBy(st, to, getTiles)) return { ok: false, err: '你要的地里有不是对方的，或上面有房' };
  st.tradeSeq = (st.tradeSeq ?? 0) + 1;
  st.trade = { id: `t${st.tradeSeq}`, from: rowId, to, give: { cash: giveCash, tiles: giveTiles }, get: { cash: getCash, tiles: getTiles }, at: Date.now() };
  log(st, `${nameOf(st, rowId)} 向 ${nameOf(st, to)} 发起交易：${monoDescribeTrade(st, st.trade)}`);
  return { ok: true };
}

/** 对方答复：接受=当场过户（现金 + 地契；抵押的地连抵押一起过户）；拒绝=作废 */
export function monoTradeAnswer(st: MonoState, rowId: string, accept: boolean): MonoMoveResult {
  const t = st.trade;
  if (!t) return { ok: false, err: '没有待答复的交易' };
  if (t.to !== rowId) return { ok: false, err: '这笔交易不是找你的' };
  st.trade = null;
  if (!accept) {
    log(st, `${nameOf(st, rowId)} 拒绝了 ${nameOf(st, t.from)} 的交易`);
    return { ok: true };
  }
  const a = st.players[t.from];
  const b = st.players[rowId];
  if (!a || a.out || !b || b.out) return { ok: false, err: '有一方已不在桌上，交易作废' };
  if (t.give.cash > a.cash || t.get.cash > b.cash) return { ok: false, err: '现金不够，交易作废' };
  if (!tilesOwnedBy(st, t.from, t.give.tiles) || !tilesOwnedBy(st, t.to, t.get.tiles)) return { ok: false, err: '地契已变动，交易作废' };
  for (const x of t.give.tiles) st.props[String(x)].owner = t.to;
  for (const x of t.get.tiles) st.props[String(x)].owner = t.from;
  if (t.give.cash > 0) { a.cash -= t.give.cash; b.cash += t.give.cash; flow(st, t.from, -t.give.cash, 'trade'); flow(st, t.to, t.give.cash, 'trade'); }
  if (t.get.cash > 0) { b.cash -= t.get.cash; a.cash += t.get.cash; flow(st, t.to, -t.get.cash, 'trade'); flow(st, t.from, t.get.cash, 'trade'); }
  log(st, `${nameOf(st, rowId)} 接受了交易：${monoDescribeTrade(st, t)}`);
  return { ok: true };
}

/** 发起人收回提议 */
export function monoTradeCancel(st: MonoState, rowId: string): MonoMoveResult {
  const t = st.trade;
  if (!t) return { ok: false, err: '没有待答复的交易' };
  if (t.from !== rowId) return { ok: false, err: '这不是你发起的交易' };
  st.trade = null;
  log(st, `${nameOf(st, rowId)} 收回了对 ${nameOf(st, t.to)} 的交易提议`);
  return { ok: true };
}
