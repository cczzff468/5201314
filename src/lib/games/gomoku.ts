/**
 * 五子棋纯函数库（v4.9.65）：服务端权威校验（gmApplyMove）+ 客户端 AI 决策
 * （decideGomokuMove）共用，无 IO、无定时器——与 ddz.ts 同款口径。
 *
 * 棋盘：15×15，board 为 225 字符串（'0' 空 / '1' 黑 / '2' 白），座位 0 执黑先行。
 * 胜负：任意方向连五即胜（自由式五子棋，无禁手——情侣休闲局用）。
 */
import type { GmLevel } from './gomoku-levels';

export const GM_SIZE = 15;
export const GM_CELLS = GM_SIZE * GM_SIZE;

export interface GmMove {
  /** 0=黑(座位0) 1=白(座位1) */
  s: 0 | 1;
  x: number;
  y: number;
  at: number;
}

export interface GomokuState {
  phase: 'playing' | 'ended';
  /** 225 字符棋盘（'0'空/'1'黑/'2'白） */
  board: string;
  /** 当前行动座位（0/1） */
  turnSeat: 0 | 1;
  moves: GmMove[];
  /** -1=平局/无 0/1=胜方座位 */
  winner: number;
  /** 连五线的 5 个格子下标（扁平） */
  winLine: number[] | null;
}

export function initGomoku(): GomokuState {
  return {
    phase: 'playing',
    board: '0'.repeat(GM_CELLS),
    turnSeat: 0,
    moves: [],
    winner: -1,
    winLine: null,
  };
}

export function gmIdx(x: number, y: number): number {
  return y * GM_SIZE + x;
}

/** 四个方向（横/竖/两条斜线） */
const DIRS: Array<[number, number]> = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

/** 落子后从落点向四方向数连子；连五返回这条线（含落点共 ≥5 格），否则 null */
export function gmCheckWin(board: string, x: number, y: number, seat: 0 | 1): number[] | null {
  const me = String(seat + 1);
  const at = (px: number, py: number): string | null =>
    px >= 0 && px < GM_SIZE && py >= 0 && py < GM_SIZE ? board[gmIdx(px, py)] : null;
  for (const [dx, dy] of DIRS) {
    const line: number[] = [gmIdx(x, y)];
    for (const sign of [1, -1]) {
      let px = x + dx * sign;
      let py = y + dy * sign;
      while (at(px, py) === me) {
        line.push(gmIdx(px, py));
        px += dx * sign;
        py += dy * sign;
      }
    }
    if (line.length >= 5) return line.slice(0, Math.max(5, line.length));
  }
  return null;
}

/** 服务端权威落子：校验回合/边界/空位 → 落子 → 连五/满盘判定 */
export function gmApplyMove(s: GomokuState, seat: 0 | 1, x: number, y: number): { ok: boolean; err?: string; ended?: boolean } {
  if (s.phase !== 'playing') return { ok: false, err: '对局已结束' };
  if (s.turnSeat !== seat) return { ok: false, err: '还没轮到这个座位' };
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= GM_SIZE || y < 0 || y >= GM_SIZE) {
    return { ok: false, err: '落点无效' };
  }
  const idx = gmIdx(x, y);
  if (s.board[idx] !== '0') return { ok: false, err: '这里已经有棋子了' };
  const arr = s.board.split('');
  arr[idx] = String(seat + 1);
  s.board = arr.join('');
  s.moves.push({ s: seat, x, y, at: Date.now() });
  const line = gmCheckWin(s.board, x, y, seat);
  if (line) {
    s.phase = 'ended';
    s.winner = seat;
    s.winLine = line;
    return { ok: true, ended: true };
  }
  if (s.moves.length >= GM_CELLS) {
    s.phase = 'ended';
    s.winner = -1;
    return { ok: true, ended: true };
  }
  s.turnSeat = (seat === 0 ? 1 : 0) as 0 | 1;
  return { ok: true };
}

// ---------------- 客户端 AI（归属人浏览器代跑用；纯函数无 IO） ----------------

/** 棋型分值（越高级越优先） */
const SC_WIN = 10_000_000;
const SC_OPEN4 = 900_000;
const SC_FOUR = 120_000;
const SC_OPEN3 = 40_000;
const SC_BROKEN3 = 9_000;
const SC_THREE = 1_200;
const SC_OPEN2 = 500;
const SC_TWO = 60;
const SC_ONE = 15;

/** 在 (x,y) 假想落 seat 子后的方向连型打分（单方向） */
function dirScore(board: string, x: number, y: number, dx: number, dy: number, me: string): number {
  const at = (px: number, py: number): string | null =>
    px >= 0 && px < GM_SIZE && py >= 0 && py < GM_SIZE ? board[gmIdx(px, py)] : null;
  let count = 1;
  let openA = 0;
  let openB = 0;
  // 正方向
  let px = x + dx;
  let py = y + dy;
  while (at(px, py) === me) { count++; px += dx; py += dy; }
  if (at(px, py) === '0') openA = 1;
  // 反方向
  px = x - dx; py = y - dy;
  while (at(px, py) === me) { count++; px -= dx; py -= dy; }
  if (at(px, py) === '0') openB = 1;
  const open = openA + openB;
  if (count >= 5) return SC_WIN;
  if (count === 4) return open === 2 ? SC_OPEN4 : open === 1 ? SC_FOUR : 0;
  if (count === 3) return open === 2 ? SC_OPEN3 : open === 1 ? SC_THREE : 0;
  if (count === 2) return open === 2 ? SC_OPEN2 : open === 1 ? SC_TWO : 0;
  return open > 0 ? SC_ONE : 0;
}

/** 在 (x,y) 假想落 seat 子后的综合打分（四方向求和） */
function pointScore(board: string, x: number, y: number, seat: 0 | 1): number {
  const me = String(seat + 1);
  let sum = 0;
  for (const [dx, dy] of DIRS) sum += dirScore(board, x, y, dx, dy, me);
  // 微弱中心引力（开局往天元靠）
  const cx = Math.abs(x - 7);
  const cy = Math.abs(y - 7);
  sum += Math.max(0, 14 - cx - cy) * 2;
  return sum;
}

/** 有子的格子曼哈顿/切比雪夫 2 格内的空位 = 候选点（空盘返回天元） */
function candidates(board: string): number[] {
  const has = board.split('').some((c) => c !== '0');
  if (!has) return [gmIdx(7, 7)];
  const out: number[] = [];
  for (let y = 0; y < GM_SIZE; y++) {
    for (let x = 0; x < GM_SIZE; x++) {
      if (board[gmIdx(x, y)] !== '0') continue;
      let near = false;
      for (let oy = -2; oy <= 2 && !near; oy++) {
        for (let ox = -2; ox <= 2; ox++) {
          const px = x + ox;
          const py = y + oy;
          if (px >= 0 && px < GM_SIZE && py >= 0 && py < GM_SIZE && board[gmIdx(px, py)] !== '0') {
            near = true;
            break;
          }
        }
      }
      if (near) out.push(gmIdx(x, y));
    }
  }
  return out;
}

/** 假想落子后的棋盘（不改原串） */
function withStone(board: string, idx: number, seat: 0 | 1): string {
  const arr = board.split('');
  arr[idx] = String(seat + 1);
  return arr.join('');
}

/**
 * AI 选点：
 * - 必胜点（我连五）必拿；
 * - 必挡点（对方下一步连五）必挡（简单难度 30% 概率漏挡）；
 * - 综合攻防分（攻 1.0 / 防 0.82）排序——easy 加噪声取前几随机、hard 对 Top 候选
 *   再看对方最强回应（浅层换位思考）。
 */
export function decideGomokuMove(board: string, mySeat: 0 | 1, level: GmLevel): { x: number; y: number } {
  const opp = (mySeat === 0 ? 1 : 0) as 0 | 1;
  const cand = candidates(board);
  if (cand.length === 0) return { x: 7, y: 7 };

  const myBest = (seat: 0 | 1): { idx: number; score: number } => {
    let bi = cand[0];
    let bs = -1;
    for (const idx of cand) {
      const sc = pointScore(board, idx % GM_SIZE, (idx / GM_SIZE) | 0, seat);
      if (sc > bs) { bs = sc; bi = idx; }
    }
    return { idx: bi, score: bs };
  };

  // 1) 我一步连五 → 直接赢
  const winNow = myBest(mySeat);
  if (winNow.score >= SC_WIN) return { x: winNow.idx % GM_SIZE, y: (winNow.idx / GM_SIZE) | 0 };
  // 2) 对方一步连五 → 挡（简单难度小概率走神）
  const blockNow = myBest(opp);
  if (blockNow.score >= SC_WIN && !(level === 'easy' && Math.random() < 0.3)) {
    return { x: blockNow.idx % GM_SIZE, y: (blockNow.idx / GM_SIZE) | 0 };
  }

  // 3) 综合攻防分
  const scored = cand.map((idx) => {
    const x = idx % GM_SIZE;
    const y = (idx / GM_SIZE) | 0;
    const atk = pointScore(board, x, y, mySeat);
    const def = pointScore(board, x, y, opp);
    return { idx, x, y, total: atk + def * 0.82 };
  });
  scored.sort((a, b) => b.total - a.total);

  if (level === 'easy') {
    // 前 6 里挑一个（加权噪声），偶尔犯迷糊
    const top = scored.slice(0, 6);
    const pick = top[Math.min(top.length - 1, Math.floor(Math.random() * Math.random() * top.length))];
    return { x: pick.x, y: pick.y };
  }
  if (level === 'medium') {
    return { x: scored[0].x, y: scored[0].y };
  }
  // hard：Top10 逐个假想落子，看对方最强回应（换位防守），净收益最大化
  const deep = scored.slice(0, 10).map((c) => {
    const nb = withStone(board, c.idx, mySeat);
    let oppBest = 0;
    for (const idx of cand) {
      if (idx === c.idx) continue;
      const px = idx % GM_SIZE;
      const py = (idx / GM_SIZE) | 0;
      if (nb[gmIdx(px, py)] !== '0') continue;
      const sc = pointScore(nb, px, py, opp);
      if (sc > oppBest) oppBest = sc;
    }
    return { ...c, net: c.total - oppBest * 0.55 };
  });
  deep.sort((a, b) => b.net - a.net);
  return { x: deep[0].x, y: deep[0].y };
}

export type { GmLevel };
