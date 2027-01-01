/**
 * 飞行棋（v4.9.123 机主令「再添加一个飞行棋游戏」）——服务端权威规则层（联机 / 单机共用）。
 *
 * 规则口径（机主给的规则 + 经典飞行棋）：
 * - 2-4 人，每人 4 架飞机，开局全在基地（停机坪）；
 * - 掷 6 才能起飞（基地 → 起飞点），掷 6 可以再掷一次；
 * - 顺时针沿 52 格航路走；落在自己颜色格 → 跳到下一个同色格（+4）；
 *   落在带虚线的同色格（相对位置 16）→ 沿虚线飞到对面同色格（+12，落 28）；
 * - 撞子：停在有敌机的格子上，敌机全部回基地；
 *   迭子：己方 ≥2 架叠在同一格，一起走、能撞散任何敌机；单个敌机撞上迭子 → 撞的一方回基地；
 *   路障：单个敌机不能飞过迭子，必须停在迭子上（于是被弹回基地）；
 * - 终点航道：绕场一周（48 步）到航道口，再 6 格航道到中心终点；必须恰好走到，多出的点数往回退；
 * - 连续三次掷出 6 → 该玩家所有在外的飞机返回基地；
 * - 最先把 4 架飞机全部送到终点者胜。
 *
 * 位置用「相对位置」记录（相对自己的起飞点）：-1 基地；0..47 航路；48 航道口（公共航路格）；
 * 49..54 航道；55 终点。航路上的格子换算成全局格号 = (13·color + pos) mod 52。
 */

export const AP_KIND = 'aeroplane';
export const AP_TRACK = 52;
export const AP_START_STEP = 13;
export const AP_ENTRANCE = 48;
export const AP_RUNWAY = 6;
export const AP_GOAL = AP_ENTRANCE + AP_RUNWAY + 1; // 55
export const AP_JUMP = 4;
export const AP_FLY_FROM = 16;
export const AP_FLY_TO = 28;
export const AP_PLANES = 4;
export const AP_PHASE_SECONDS: Record<string, number> = { roll: 30, move: 30 };

export type ApPhase = 'roll' | 'move' | 'over';
export type ApMoveKind = 'takeoff' | 'move' | 'jump' | 'fly' | 'bounce' | 'finish' | 'blocked' | 'senthome';

export interface ApPlane { pos: number; done: boolean }
export interface ApPlayer { color: number; out: boolean; planes: ApPlane[] }
export interface ApLogLine { seq: number; text: string }
export interface ApMoveRec {
  player: string;
  planes: number[];
  from: number;
  to: number;
  kind: ApMoveKind;
  /** 逐步经过的相对位置（动画用；不含起点） */
  path?: number[];
  /** 被撞回基地的敌机 */
  captured?: Array<{ player: string; planes: number[] }>;
  seq: number;
}
export interface ApState {
  order: string[];
  players: Record<string, ApPlayer>;
  turnRowId: string;
  phase: ApPhase;
  die: number | null;
  sixStreak: number;
  /** phase=move 时可动的飞机编号 */
  legal: number[];
  log: ApLogLine[];
  lastEvent: string;
  lastMove: ApMoveRec | null;
  winner: string | null;
  phaseAt: number;
  turnSeq: number;
  startedAt: number;
  seq: number;
}
export type ApResult = { ok: true; sys: string } | { ok: false; err: string };

/** 四色名字（绿 / 红 / 黄 / 蓝），颜色号 = 座位角标 */
export const AP_COLOR_NAMES = ['绿方', '红方', '黄方', '蓝方'];

let nameResolver: (rowId: string) => string = (id) => id;
export function apNameResolver(fn: (rowId: string) => string): void { nameResolver = fn; }
const nameOf = (id: string): string => { try { return nameResolver(id) || id; } catch { return id; } };

/** 相对位置 → 全局航路格号（只对航路上的格子有意义） */
export const apAbs = (color: number, rel: number): number => ((color * AP_START_STEP + rel) % AP_TRACK + AP_TRACK) % AP_TRACK;
/** 航路格颜色（0 绿 1 红 2 黄 3 蓝）：沿航路严格循环 绿→红→黄→蓝，起飞点正好是自己颜色 */
export const apTrackColor = (idx: number): number => ((idx % 4) + 4) % 4;

/** 座位 → 颜色：两人桌对角（绿 / 黄），三人 绿 / 黄 / 红，四人全色 */
const SEAT_COLORS = [0, 2, 1, 3];

export function apInit(order: string[]): ApState {
  const players: Record<string, ApPlayer> = {};
  order.forEach((id, i) => {
    players[id] = { color: SEAT_COLORS[i % SEAT_COLORS.length], out: false, planes: Array.from({ length: AP_PLANES }, () => ({ pos: -1, done: false })) };
  });
  const now = Date.now();
  return {
    order: [...order],
    players,
    turnRowId: order[0] ?? '',
    phase: 'roll',
    die: null,
    sixStreak: 0,
    legal: [],
    log: [{ seq: 1, text: '掷出 6 点才能起飞；落在同色格跳跃、虚线格飞行；先把 4 架飞机送到中心获胜' }],
    lastEvent: '',
    lastMove: null,
    winner: null,
    phaseAt: now,
    turnSeq: 1,
    startedAt: now,
    seq: 1,
  };
}

const pushLog = (st: ApState, text: string): void => {
  st.seq += 1;
  st.log.push({ seq: st.seq, text });
  if (st.log.length > 40) st.log.splice(0, st.log.length - 40);
  st.lastEvent = text;
};
const now = (): number => Date.now();

export function apAlive(st: ApState): string[] {
  return st.order.filter((id) => !st.players[id]?.out);
}
export function apNextTurn(st: ApState, from: string): string {
  const alive = apAlive(st);
  const i = alive.indexOf(from);
  return alive[(i + 1) % alive.length] ?? alive[0] ?? '';
}

function endTurn(st: ApState): void {
  st.turnRowId = apNextTurn(st, st.turnRowId);
  st.phase = 'roll';
  st.die = null;
  st.legal = [];
  st.sixStreak = 0;
  st.phaseAt = now();
  st.turnSeq += 1;
}

/** 终局：有人 4 架全到，或只剩一家没离场 */
export function apWinner(st: ApState): string | null {
  if (st.winner) return st.winner;
  const alive = apAlive(st);
  if (alive.length === 0) return null;
  if (alive.length === 1) return alive[0];
  for (const id of alive) {
    const p = st.players[id];
    if (p && p.planes.every((x) => x.done)) return id;
  }
  return null;
}

export function apFinished(st: ApState, rowId: string): number {
  return st.players[rowId]?.planes.filter((x) => x.done).length ?? 0;
}
/** 进度分（排名用）：到终点一架 100，航道上按位置，基地 0 */
export function apProgress(st: ApState, rowId: string): number {
  const p = st.players[rowId];
  if (!p) return 0;
  return p.planes.reduce((s, x) => s + (x.done ? 100 : x.pos < 0 ? 0 : x.pos + 1), 0);
}
export function apRanking(st: ApState, nameOf: (rowId: string) => string): Array<{ rowId: string; name: string; rank: number; finished: number; progress: number }> {
  return [...st.order]
    .sort((a, b) => {
      const pa = st.players[a], pb = st.players[b];
      if (!!pa?.out !== !!pb?.out) return pa?.out ? 1 : -1;
      const fa = apFinished(st, a), fb = apFinished(st, b);
      if (fa !== fb) return fb - fa;
      return apProgress(st, b) - apProgress(st, a);
    })
    .map((id, i) => ({ rowId: id, name: nameOf(id), rank: i + 1, finished: apFinished(st, id), progress: apProgress(st, id) }));
}

/** 现在能动的飞机编号：基地里的要 6 点才能起飞；航道 / 航路上的随时能走（多了会反弹） */
export function apLegalMoves(st: ApState, rowId: string): number[] {
  const p = st.players[rowId];
  if (!p || p.out) return [];
  const die = st.die ?? 0;
  const out: number[] = [];
  p.planes.forEach((pl, i) => {
    if (pl.done) return;
    if (pl.pos < 0) { if (die === 6) out.push(i); return; }
    out.push(i);
  });
  return out;
}

export function apRoll(st: ApState, rowId: string): ApResult {
  if (st.phase !== 'roll') return { ok: false, err: '现在不能掷骰' };
  if (st.turnRowId !== rowId) return { ok: false, err: '还没轮到你' };
  const p = st.players[rowId];
  if (!p || p.out) return { ok: false, err: '你已离场' };
  const die = 1 + Math.floor(Math.random() * 6);
  st.die = die;
  st.sixStreak = die === 6 ? st.sixStreak + 1 : 0;
  st.phaseAt = now();
  const legal = apLegalMoves(st, rowId);
  if (legal.length === 0) {
    pushLog(st, `${nameOf(rowId)} 掷出 ${die}，没有能动的飞机`);
    endTurn(st);
    return { ok: true, sys: st.lastEvent };
  }
  st.legal = legal;
  st.phase = 'move';
  pushLog(st, `${nameOf(rowId)} 掷出 ${die}${die === 6 ? '，可以起飞' : ''}，选一架飞机`);
  return { ok: true, sys: st.lastEvent };
}

/** 某全局航路格上每个玩家的飞机编号 */
function occupancy(st: ApState, abs: number, except: string): Array<{ player: string; planes: number[] }> {
  const out: Array<{ player: string; planes: number[] }> = [];
  for (const id of st.order) {
    if (id === except) continue;
    const p = st.players[id];
    if (!p || p.out) continue;
    const planes = p.planes.map((pl, i) => (pl.done || pl.pos < 0 || pl.pos > AP_ENTRANCE ? -1 : apAbs(p.color, pl.pos) === abs ? i : -1)).filter((i) => i >= 0);
    if (planes.length) out.push({ player: id, planes });
  }
  return out;
}

/**
 * 移动一架飞机（phase=move）。同一格上的己方飞机（迭子）一起走。
 * 返回 sys = 给牌桌的系统消息。
 */
export function apMove(st: ApState, rowId: string, plane: number): ApResult {
  if (st.phase !== 'move') return { ok: false, err: '现在不能移动飞机' };
  if (st.turnRowId !== rowId) return { ok: false, err: '还没轮到你' };
  if (!st.legal.includes(plane)) return { ok: false, err: '这架飞机现在不能动' };
  const p = st.players[rowId];
  const me = p.planes[plane];
  const die = st.die ?? 0;
  const name = nameOf(rowId);
  const rec: ApMoveRec = { player: rowId, planes: [plane], from: me.pos, to: me.pos, kind: 'move', path: [], captured: [], seq: 0 };
  const capturedAll: ApMoveRec['captured'] = [];

  // 起飞：基地 → 起飞点（相对 0）
  if (me.pos < 0) {
    me.pos = 0;
    rec.kind = 'takeoff';
    rec.to = 0;
    rec.path = [0];
    pushLog(st, `${name} 掷出 6，一架飞机起飞！`);
  } else {
    // 迭子：同一格上的己方飞机一起走
    const group = p.planes.map((pl, i) => (i !== plane && !pl.done && pl.pos === me.pos ? i : -1)).filter((i) => i >= 0);
    rec.planes = [plane, ...group];
    let target = me.pos + die;
    if (target > AP_GOAL) {
      // 必须恰好到达终点：多出的点数往回退
      target = 2 * AP_GOAL - target;
      rec.kind = 'bounce';
    }
    rec.path = [];
    // 路障：单个敌机不能飞过迭子（航路上；航道是自己的，没别人）
    if (rec.planes.length === 1 && me.pos < AP_ENTRANCE) {
      for (let r = me.pos + 1; r <= Math.min(target, AP_ENTRANCE); r++) {
        const occ = occupancy(st, apAbs(p.color, r), rowId);
        if (occ.some((o) => o.planes.length >= 2)) { target = r; rec.kind = 'blocked'; break; }
      }
    }
    for (let r = me.pos + 1; r <= Math.max(target, me.pos); r++) rec.path.push(r);
    if (rec.kind === 'bounce') {
      for (let r = AP_GOAL - 1; r >= target; r--) rec.path.push(r);
    }
    for (const i of rec.planes) p.planes[i].pos = target;
    rec.to = target;
    if (rec.kind === 'bounce') pushLog(st, `${name} 掷出 ${die}，多了 ${(me.pos + die) - AP_GOAL} 步，反弹到第 ${target - AP_ENTRANCE} 格`);
    else if (rec.planes.length >= 2) pushLog(st, `${name} 的 ${rec.planes.length} 架迭子一起前进 ${die} 步`);
    else pushLog(st, `${name} 的飞机前进 ${die} 步`);
  }

  // 落点结算（航路上的格子才有别人）
  let landed = rec.planes.map((i) => p.planes[i].pos);
  const resolveLanding = (kind: ApMoveKind): boolean => {
    const pos = p.planes[rec.planes[0]].pos;
    if (pos > AP_ENTRANCE) return false;
    const occ = occupancy(st, apAbs(p.color, pos), rowId);
    if (occ.length === 0) return false;
    // 单机撞迭子：撞的一方回基地
    if (rec.planes.length === 1 && occ.some((o) => o.planes.length >= 2)) {
      me.pos = -1;
      rec.kind = 'senthome';
      rec.to = -1;
      pushLog(st, `${nameOf(occ[0].player)} 的迭子形成了路障，${name} 的飞机被撞回基地`);
      return true;
    }
    const cap: Array<{ player: string; planes: number[] }> = [];
    for (const o of occ) {
      const ep = st.players[o.player];
      if (!ep) continue;
      for (const i of o.planes) ep.planes[i].pos = -1;
      cap.push({ player: o.player, planes: [...o.planes] });
    }
    rec.captured = [...(rec.captured ?? []), ...cap];
    capturedAll.push(...cap);
    const who = cap.map((c) => `${nameOf(c.player)}${c.planes.length >= 2 ? ' 的迭子' : ' 的飞机'}`).join('、');
    pushLog(st, `${name} 撞子！${who} 被撞回基地`);
    if (kind === 'blocked') rec.kind = 'senthome';
    return false;
  };
  const sentHome = resolveLanding(rec.kind);
  if (!sentHome && rec.planes.length > 0) {
    const pos = p.planes[rec.planes[0]].pos;
    if (pos === AP_GOAL) {
      for (const i of rec.planes) p.planes[i].done = true;
      rec.kind = 'finish';
      pushLog(st, `${name} 的 ${rec.planes.length} 架飞机到达终点！（已到 ${apFinished(st, rowId)}/4）`);
    } else if (rec.kind === 'move' && pos <= AP_ENTRANCE - 1 && pos % AP_JUMP === 0) {
      // 走完落在自己颜色的格子（起飞落在起飞点不算）：虚线格飞行，否则跳到下一个同色格
      if (pos === AP_FLY_FROM) {
        for (const i of rec.planes) p.planes[i].pos = AP_FLY_TO;
        rec.path = [...(rec.path ?? []), AP_FLY_TO];
        rec.to = AP_FLY_TO;
        rec.kind = 'fly';
        pushLog(st, `${name} 踩到虚线格，沿虚线飞到对面同色格（+12）`);
        resolveLanding('fly');
      } else {
        for (const i of rec.planes) p.planes[i].pos = pos + AP_JUMP;
        rec.path = [...(rec.path ?? []), pos + AP_JUMP];
        rec.to = pos + AP_JUMP;
        rec.kind = 'jump';
        pushLog(st, `${name} 踩到同色格，跳跃到下一个同色格（+4）`);
        resolveLanding('jump');
      }
    }
    landed = rec.planes.map((i) => p.planes[i].pos);
  }
  void landed;
  st.seq += 1;
  rec.seq = st.seq;
  st.lastMove = rec;

  // 终局判定
  const win = apWinner(st);
  if (win) {
    st.winner = win;
    st.phase = 'over';
    st.legal = [];
    pushLog(st, `对局结束，${nameOf(win)} 率先把 4 架飞机全部送达终点！`);
    return { ok: true, sys: st.lastEvent };
  }
  // 掷 6 再掷一次；连续三个 6 → 在外的飞机全部回基地
  if (die === 6) {
    if (st.sixStreak >= 3) {
      let n = 0;
      for (const pl of p.planes) { if (!pl.done && pl.pos >= 0) { pl.pos = -1; n += 1; } }
      pushLog(st, `${name} 连续三次掷出 6，${n} 架在外的飞机全部返回基地`);
      endTurn(st);
      return { ok: true, sys: st.lastEvent };
    }
    st.phase = 'roll';
    st.legal = [];
    st.phaseAt = now();
    st.turnSeq += 1;
    pushLog(st, `${name} 掷出 6，再掷一次`);
    return { ok: true, sys: st.lastEvent };
  }
  endTurn(st);
  return { ok: true, sys: st.lastEvent };
}

/**
 * 评估某个选择（AI / 超时兜底用）：拷贝状态跑一步，分数越高越好。
 * 进度 + 撞子 − 被撞回 + 到达终点；落点离敌机 1-6 步内扣分（可能被撞），迭子加分。
 */
export function apScoreMove(st: ApState, rowId: string, plane: number): number {
  const copy: ApState = JSON.parse(JSON.stringify(st));
  const before = apProgress(copy, rowId);
  const r = apMove(copy, rowId, plane);
  if (!r.ok) return -1e9;
  const p = copy.players[rowId];
  let score = apProgress(copy, rowId) - before;
  score += p.planes.filter((x) => x.done).length * 40;
  const captured = copy.lastMove?.captured ?? [];
  score += captured.reduce((s, c) => s + c.planes.length, 0) * 28;
  if (copy.lastMove?.kind === 'senthome') score -= 50;
  // 第三个 6 会在走完后把在外的飞机全送回基地——这步白走
  if (st.die === 6 && st.sixStreak >= 3) score -= 40;
  // 风险：航路上（相对 ≤ 48）的每架飞机，若某敌机在它后方 1-6 步内（全局）则可能被撞
  for (const pl of p.planes) {
    if (pl.done || pl.pos < 0 || pl.pos > AP_ENTRANCE) continue;
    const abs = apAbs(p.color, pl.pos);
    const stack = p.planes.filter((q) => q.pos === pl.pos && !q.done).length;
    for (const oid of copy.order) {
      if (oid === rowId) continue;
      const op = copy.players[oid];
      if (!op || op.out) continue;
      for (const q of op.planes) {
        if (q.done || q.pos < 0 || q.pos > AP_ENTRANCE) continue;
        const qabs = apAbs(op.color, q.pos);
        const gap = (abs - qabs + AP_TRACK) % AP_TRACK;
        if (gap >= 1 && gap <= 6) score -= stack >= 2 ? 1 : 4;
      }
    }
    if (stack >= 2) score += 3;
  }
  return score + Math.random() * 0.5;
}

/** 挑一步：能到终点 / 能撞子优先，其次进度大、风险小 */
export function apPickMove(st: ApState, rowId: string): number {
  const legal = apLegalMoves(st, rowId);
  if (legal.length === 0) return -1;
  let best = legal[0];
  let bestScore = -Infinity;
  for (const pl of legal) {
    const s = apScoreMove(st, rowId, pl);
    if (s > bestScore) { bestScore = s; best = pl; }
  }
  return best;
}

/** 看门狗兜底：roll 阶段代掷，move 阶段代走（掷完若只剩一种走法也一并代走） */
export function apAutoMove(st: ApState): { acted: string; sys: string } | null {
  if (st.phase === 'over') return null;
  const cur = st.turnRowId;
  if (st.phase === 'roll') {
    const r = apRoll(st, cur);
    if (!r.ok) return null;
    const after = st.phase as ApPhase;
    if (after === 'move') {
      const pick = apPickMove(st, cur);
      const r2 = apMove(st, cur, pick);
      return { acted: cur, sys: r2.ok ? r2.sys : r.sys };
    }
    return { acted: cur, sys: r.sys };
  }
  const pick = apPickMove(st, cur);
  const r = apMove(st, cur, pick);
  if (!r.ok) return null;
  return { acted: cur, sys: r.sys };
}

/** 中途离场：该玩家飞机全部撤下，轮到 TA 的环节顺延；只剩一人 → 收局 */
export function apLeave(st: ApState, rowId: string): { ended: boolean; sys: string } {
  const p = st.players[rowId];
  if (!p || p.out) return { ended: apAlive(st).length <= 1, sys: '' };
  p.out = true;
  for (const pl of p.planes) { pl.pos = -1; pl.done = false; }
  pushLog(st, `${nameOf(rowId)} 离开，飞机全部撤出航路`);
  if (apAlive(st).length <= 1) {
    const w = apWinner(st);
    st.winner = w ?? null;
    st.phase = 'over';
    st.legal = [];
    return { ended: true, sys: st.lastEvent };
  }
  if (st.turnRowId === rowId) {
    st.turnRowId = apNextTurn(st, rowId);
    st.phase = 'roll';
    st.die = null;
    st.legal = [];
    st.sixStreak = 0;
    st.phaseAt = now();
    st.turnSeq += 1;
  }
  return { ended: false, sys: st.lastEvent };
}
