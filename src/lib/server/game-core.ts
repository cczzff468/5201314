/**
 * 联机游戏房间服务端核心（v4.9.44 跳一跳/斗地主 → v4.9.65 五子棋 → v4.9.66 你画我猜）：
 * - 房间/成员读写与个性化视图（斗地主手牌只发给本人/AI 归属人——服务端权威；
 *   你画我猜的词只发给画者本人/画者 AI 归属人）；
 * - 匹配队列（内存 globalThis；人不够自动补 AI 路人）；
 * - 僵死房间清扫（全员离线超时自动散场）；
 * - 聊天会话键 k:{roomId}（消息走既有 /api/online/messages）。
 */
import { db } from '@/lib/db';
import { isUserOnline } from './online-bus';
import { GAME_KIND_META, isGameKindId, type GameKindId } from '@/lib/games/game-kinds';
import { pickStrangersFor, STRANGER_PROFILES, type StrangerProfile } from '@/lib/games/stranger-pool';
import { dgHint } from '@/lib/games/drawguess';
import { UC_PAIRS, ucWordFor, type UcRole } from '@/lib/games/undercover';
import type { LbState } from '@/lib/games/liarbar-core';
import { monoNetWorth, monoPropCount, type MonoState } from '@/lib/games/monopoly-core';
import type { ApState } from '@/lib/games/aeroplane-core';

export type GameKind = GameKindId;

/** 游戏容量/匹配成局人数（v4.9.65 收敛到 game-kinds 注册表；旧口径：ddz=3 其它=4） */
export function gameKindCap(kind: string): number {
  return isGameKindId(kind) ? GAME_KIND_META[kind].cap : 4;
}
export function gameKindMatchSize(kind: string): number {
  return isGameKindId(kind) ? GAME_KIND_META[kind].matchSize : 3;
}

export function gameConvKey(roomId: string): string {
  return `k:${roomId}`;
}

export interface GameMemberRow {
  id: string; roomId: string; userId: string; kind: string; seat: number; name: string; avatar: string;
  charSnapshot: string; ownerUserId: string | null; localCharId: string | null;
  score: number; finished: boolean; joinedAt: Date;
}

export interface GameRoomRow {
  id: string; kind: string; status: string; hostUserId: string; seed: string;
  stateJson: string; resultJson: string; isMatch: boolean; createdAt: Date; updatedAt: Date;
}

/** 房间相关推送目标：真人成员 userId + AI 成员归属人（去重） */
export function gameRoomUserIds(members: GameMemberRow[]): string[] {
  const set = new Set<string>();
  for (const m of members) {
    if (m.kind === 'user') set.add(m.userId);
    else if (m.ownerUserId) set.add(m.ownerUserId);
  }
  return [...set];
}

/** 我的成员行：真人成员本人 或 我拥有的 AI（用于「该我行动」判定与手牌下发） */
export function myMemberRows(members: GameMemberRow[], userId: string): GameMemberRow[] {
  return members.filter((m) => (m.kind === 'user' && m.userId === userId) || (m.kind === 'ai' && m.ownerUserId === userId));
}

interface JjTurnStateLite {
  turnRowId?: string;
  phaseAt?: number;
  players?: Array<{ rowId: string; blockIdx: number; score: number; dead: boolean }> | null;
}

/** v4.9.65 五子棋房态（只读镜像：棋盘是公开信息，整包透传） */
interface GomokuStateLite {
  phase?: 'playing' | 'ended';
  board?: string;
  turnSeat?: number;
  moves?: Array<{ s: number; x: number; y: number }>;
  winner?: number;
  winLine?: number[] | null;
}

/** v4.9.66 你画我猜房态（只读镜像；wrongs/roundLog 截尾下发，word/candidates 只定向发给画者） */
interface DgStateLite {
  phase?: 'roles' | 'wordPick' | 'drawing' | 'reveal';
  round?: number;
  drawerRowId?: string | null;
  prefs?: Record<string, 'draw' | 'guess'>;
  diceSeq?: number;
  diceRowId?: string | null;
  candidates?: Array<{ w: string; c: string }>;
  word?: string | null;
  wordCat?: string;
  /** v4.9.67：c 支持调色板下标（number）或 #rrggbb 自定义色（string） */
  strokes?: Array<{ c: number | string; w: number; p: number[] }>;
  drawerImg?: string | null;
  guesserRowId?: string | null;
  guessSeq?: number;
  /** v4.9.68 抢答制：本轮已「过」的成员 rowId / 每人猜词次数（视图下发用） */
  passes?: string[];
  guessCounts?: Record<string, number>;
  wrongs?: Array<{ rowId: string; text: string }>;
  roundLog?: Array<{ round: number; word: string; drawerName: string; winnerName: string | null; at: number }>;
  turnSeq?: number;
  phaseAt?: number;
  customWords?: string[];
}

/** v4.9.70 谁是卧底房态（只读镜像；wordForMe/myRole 只定向发给本人 + 归属我的 AI ——
 *  与 dg 的「candidates 只下发画者」同款 redact 机制） */
interface UcStateLite {
  phase?: 'deal' | 'describe' | 'discuss' | 'vote' | 'reveal' | 'over';
  round?: number;
  pairIdx?: number;
  customPair?: { a: string; b: string } | null;
  /** v4.9.74 自定义词池原文（再来一局续抽随机词对用） */
  wordPool?: string;
  assignments?: Record<string, UcRole>;
  speakerIdx?: number;
  descAt?: number;
  descriptions?: Array<{ rowId: string; text: string; round: number }>;
  votes?: Record<string, { to: string }>;
  outRowIds?: string[];
  revealOutRowId?: string | null;
  revealIsUndercover?: boolean | null;
  winner?: 'civilians' | 'undercover' | null;
  turnSeq?: number;
  phaseAt?: number;
}

/** 个性化视图：斗地主只把「我的手牌 + 我代跑的 AI 手牌」下发；跳一跳下发回合制 jj 态 */
export function gameRoomView(room: GameRoomRow, members: GameMemberRow[], forUserId: string): Record<string, unknown> {
  const sorted = [...members].sort((a, b) => a.seat - b.seat);
  let ddz: Record<string, unknown> | null = null;
  let jj: Record<string, unknown> | null = null;
  let gm: Record<string, unknown> | null = null;
  let dg: Record<string, unknown> | null = null;
  let uc: Record<string, unknown> | null = null;
  let wc: Record<string, unknown> | null = null;
  let lb: Record<string, unknown> | null = null;
  let mono: Record<string, unknown> | null = null;
  let aeroplane: ApState | null = null;
  let myHand: number[] | null = null;
  const myAiHands: Record<string, number[]> = {};
  // v4.9.113 骗子酒馆：手牌只发本人/我代跑的 AI；牌背与各枪弹位绝不下发
  let lbMyHandArr: Array<'J' | 'Q' | 'K' | 'R'> | null = null;
  const lbMyAiHands: Record<string, Array<'J' | 'Q' | 'K' | 'R'>> = {};
  if (room.kind === 'ddz') {
    const st = safeParse<DdzStateLite>(room.stateJson, null as unknown as DdzStateLite);
    if (st && st.players) {
      const seatMember = new Map<string, GameMemberRow>();
      for (const m of sorted) seatMember.set(m.id, m);
      const lastPlay = st.lastPlay
        ? {
            memberRowId: seatMember.get(st.players[st.lastPlay.by]?.key)?.id ?? '',
            name: seatMember.get(st.players[st.lastPlay.by]?.key)?.name ?? '',
            type: st.lastPlay.shape.type,
            rank: st.lastPlay.shape.rank,
            len: st.lastPlay.shape.len,
            cards: st.lastPlay.shape.cards,
          }
        : null;
      ddz = {
        phase: st.phase,
        landlordMemberRowId: st.landlord >= 0 ? (st.players[st.landlord]?.key ?? '') : '',
        turnMemberRowId: st.turn >= 0 ? (st.players[st.turn]?.key ?? '') : '',
        lastPlay,
        passes: st.passes,
        multiplier: st.multiplier,
        baseUnit: st.baseUnit,
        bombCount: st.bombCount,
        handLens: st.handLens ?? st.players.map((p) => p.hand?.length ?? 0),
        bids: st.bids ?? st.players.map((p) => p.bid ?? 0),
        doubles: st.doubles ?? [-1, -1, -1],
        bidStage: st.bidStage ?? 'call',
        bidLog: (st.bidLog ?? []).slice(-8).map((b: { by: number; act: number; stage: string }) => ({
          memberRowId: st.players[b.by]?.key ?? '', act: b.act, stage: b.stage,
        })),
        playedCounts: st.playedCounts ?? st.players.map((p) => p.playedCount ?? 0),
        result: st.result ?? null,
        // v4.9.51 原始历史序号（未 slice 截断）：前端回合守卫键唯一性数据源——
        // 视图 history 只下发末 30 条，其长度会在 30 后饱和，用它当键会让不同回合碰撞，
        // 倒计时/托管/AI 代跑拒绝重新武装而卡局（实测卡死根因）
        histSeq: (st.history ?? []).length,
        // v4.9.51 底牌：叫/抢阶段盖住；定地主进入加倍阶段即翻开（地主已定，底牌归地主）
        bottom: st.phase === 'playing' || st.phase === 'ended' || (st.bidStage ?? 'call') === 'double' ? (st.bottom ?? []) : [],
        history: (st.history ?? []).slice(-30).map((h: { by: number; shape: { type: string; rank: number; len: number; cards: number[] }; at: number }) => ({
          memberRowId: st.players[h.by]?.key ?? '',
          type: h.shape.type, rank: h.shape.rank, len: h.shape.len, cards: h.shape.cards, at: h.at,
        })),
        seatKeys: st.players.map((p: { key: string }) => p.key),
        redeal: st.redeal ?? 0,
        seed: st.seed,
      };
      // 我的真人座位手牌（叫分阶段也发——AI 归属人要替 AI 叫分）
      for (const m of sorted) {
        if (m.kind === 'user' && m.userId === forUserId) {
          const idx = st.players.findIndex((p: { key: string }) => p.key === m.id);
          if (idx >= 0) myHand = st.players[idx]?.hand ?? null;
        } else if (m.kind === 'ai' && m.ownerUserId === forUserId) {
          const idx = st.players.findIndex((p: { key: string }) => p.key === m.id);
          if (idx >= 0) myAiHands[m.id] = st.players[idx]?.hand ?? [];
        }
      }
    }
  }
  // v4.9.60 跳一跳回合制房态透传（stateJson 按座位序写入，棋子渲染直接消费）
  if (room.kind === 'jumpjump') {
    const jst = safeParse<JjTurnStateLite | null>(room.stateJson, null);
    if (jst && Array.isArray(jst.players)) {
      jj = { turnRowId: jst.turnRowId ?? '', phaseAt: jst.phaseAt ?? 0, players: jst.players };
    }
  }
  // v4.9.65 五子棋：棋盘公开信息，整包透传（moves 只下发计数+末手，减少流量）
  if (room.kind === 'gomoku') {
    const gst = safeParse<GomokuStateLite | null>(room.stateJson, null);
    if (gst && typeof gst.board === 'string') {
      const moves = Array.isArray(gst.moves) ? gst.moves : [];
      const last = moves.length > 0 ? moves[moves.length - 1] : null;
      gm = {
        phase: gst.phase ?? 'playing',
        board: gst.board,
        turnSeat: gst.turnSeat ?? 0,
        moves: moves.length,
        lastMove: last ? last.y * 15 + last.x : null,
        winner: gst.winner ?? -1,
        winLine: gst.winLine ?? null,
      };
    }
  }
  // v4.9.66 你画我猜：轮次态透传（词只发给画者/画者归属人；其余公开：提示/笔迹/涂鸦图/猜序）
  if (room.kind === 'drawguess') {
    const dst = safeParse<DgStateLite | null>(room.stateJson, null);
    if (dst) {
      const drawer = dst.drawerRowId ? sorted.find((m) => m.id === dst.drawerRowId) : null;
      // 词只给画者本人或画者 AI 的归属人（防猜的人偷看）
      const iAmDrawer = !!drawer && ((drawer.kind === 'user' && drawer.userId === forUserId) || (drawer.kind === 'ai' && drawer.ownerUserId === forUserId));
      const word = dst.word ?? null;
      const wordCat = dst.wordCat ?? '';
      dg = {
        phase: dst.phase ?? 'roles',
        round: dst.round ?? 1,
        drawerRowId: dst.drawerRowId ?? null,
        prefs: dst.prefs ?? {},
        diceSeq: dst.diceSeq ?? 0,
        diceRowId: dst.diceRowId ?? null,
        wordHint: word ? dgHint(word, wordCat) : null,
        word: iAmDrawer ? word : null,
        candidates: iAmDrawer && dst.phase === 'wordPick' ? (dst.candidates ?? []) : [],
        strokes: Array.isArray(dst.strokes) ? dst.strokes.slice(-240) : [],
        drawerImg: dst.drawerImg ?? null,
        guesserRowId: dst.guesserRowId ?? null,
        guessSeq: dst.guessSeq ?? 0,
        // v4.9.68 抢答制：本轮已「过」的成员（前端置灰 + 禁猜）
        passes: Array.isArray(dst.passes) ? dst.passes : [],
        wrongs: (Array.isArray(dst.wrongs) ? dst.wrongs : []).slice(-10),
        roundLog: (Array.isArray(dst.roundLog) ? dst.roundLog : []).slice(-12),
        turnSeq: dst.turnSeq ?? 0,
        phaseAt: dst.phaseAt ?? 0,
        customCount: Array.isArray(dst.customWords) ? dst.customWords.length : 0,
      };
    }
  }
  // v4.9.70 谁是卧底：词/身份只定向发给本人 + 归属我的 AI（redact 同 dg）；其余公开——
  //  描述流水/谁投谁（经典玩法）/出局者/揭晓身份；词对全貌与全员身份只在终局下发；
  //  v4.9.71 加：discuss 阶段、descAt（150s 描述总预算倒计时）、allWords（终局头像亮词）
  if (room.kind === 'undercover') {
    const ust = safeParse<UcStateLite | null>(room.stateJson, null);
    if (ust && ust.phase && ust.assignments) {
      const customPair = ust.customPair ?? null;
      const pair = customPair ?? UC_PAIRS[ust.pairIdx ?? -1] ?? null;
      const assignments = ust.assignments ?? {};
      const outIds = new Set(Array.isArray(ust.outRowIds) ? ust.outRowIds : []);
      const alive = sorted.filter((m) => !outIds.has(m.id) && assignments[m.id]);
      const speakerRowId = (ust.phase === 'describe' && alive.length > 0)
        ? (alive[Math.max(0, Math.min(ust.speakerIdx ?? 0, alive.length - 1))]?.id ?? null)
        : null;
      const wordForMe = (m: { id: string }): string => ucWordFor(ust.pairIdx ?? -1, assignments[m.id], customPair);
      let myWord: string | null = null;
      let myRole: UcRole | null = null;
      const myAiWords: Record<string, string> = {};
      const myAiRoles: Record<string, UcRole> = {};
      for (const m of sorted) {
        if (!assignments[m.id]) continue;
        if (m.kind === 'user' && m.userId === forUserId) {
          myWord = wordForMe(m);
          myRole = assignments[m.id];
        } else if (m.kind === 'ai' && m.ownerUserId === forUserId) {
          myAiWords[m.id] = wordForMe(m);
          myAiRoles[m.id] = assignments[m.id];
        }
      }
      const votes: Record<string, string> = {};
      for (const [k, v] of Object.entries(ust.votes ?? {})) {
        if (v?.to) votes[k] = v.to;
      }
      const over = ust.phase === 'over';
      // v4.9.71 终局全员词（白板发空串）——「赢了输了以后头像上面会显示每个人的词」
      const allWords: Record<string, string> | null = over ? (() => {
        const w: Record<string, string> = {};
        for (const m of sorted) {
          if (assignments[m.id]) w[m.id] = wordForMe(m);
        }
        return w;
      })() : null;
      uc = {
        phase: ust.phase,
        round: ust.round ?? 1,
        wordForMe: myWord,
        myRole,
        myAiWords,
        myAiRoles,
        speakerRowId,
        descriptions: (Array.isArray(ust.descriptions) ? ust.descriptions : []).slice(-60),
        descAt: ust.descAt ?? null,
        votes,
        outRowIds: Array.isArray(ust.outRowIds) ? ust.outRowIds : [],
        revealOutRowId: ust.revealOutRowId ?? null,
        revealIsUndercover: ust.revealIsUndercover ?? null,
        pairWords: over ? pair : null,
        allRoles: over ? assignments : null,
        allWords,
        winner: ust.winner ?? null,
        turnSeq: ust.turnSeq ?? 0,
        phaseAt: ust.phaseAt ?? 0,
        setup: null,
        setupWordA: '',
        setupWordB: '',
        setupWordPool: '',
      };
    } else {
      // v4.9.71 等待房：下发大厅配置（平民/卧底/白板 + 自定义词对）供大厅 UI 回显
      // v4.9.74 加下发自定义词池原文（机主令「写几个词每局随机抽两个」）
      const wcfg = safeParse<{ ucCfg?: { civilians: number; undercover: number; blanks: number }; wordA?: string; wordB?: string; wordPool?: string } | null>(room.stateJson, null);
      if (wcfg?.ucCfg) {
        uc = {
          phase: 'deal', round: 1, wordForMe: null, myRole: null, myAiWords: {}, myAiRoles: {},
          speakerRowId: null, descriptions: [], descAt: null, votes: {}, outRowIds: [],
          revealOutRowId: null, revealIsUndercover: null, pairWords: null, allRoles: null,
          allWords: null, winner: null, turnSeq: 0, phaseAt: 0,
          setup: wcfg.ucCfg, setupWordA: wcfg.wordA ?? '', setupWordB: wcfg.wordB ?? '', setupWordPool: wcfg.wordPool ?? '',
        };
      }
    }
  }
  if (room.kind === 'wordcards') {
    // v4.9.107 词卡组句联机：共享手牌无隐藏信息，状态原样下发（牌局全公开）
    const wst = safeParse<WcStateLite>(room.stateJson, null as unknown as WcStateLite);
    if (wst && Array.isArray(wst.hand)) {
      const nameOf = new Map(sorted.map((m) => [m.id, m.name]));
      wc = {
        round: wst.round ?? 1,
        totalTurns: wst.totalTurns ?? 0,
        builderRowId: wst.builderRowId ?? '',
        builderName: nameOf.get(wst.builderRowId ?? '') ?? '',
        turnOrder: Array.isArray(wst.turnOrder) ? wst.turnOrder : [],
        hand: wst.hand,
        targetIds: Array.isArray(wst.targetIds) ? wst.targetIds : [],
        stage: wst.stage ?? 'building',
        sentence: wst.sentence ?? '',
        votes: wst.votes ?? {},
        scores: wst.scores ?? {},
        made: Array.isArray(wst.made) ? wst.made : [],
        phaseAt: wst.phaseAt ?? 0,
        turnSeq: wst.turnSeq ?? 0,
      };
    }
  }
  // v4.9.113 骗子酒馆 v3：公开态（指定牌/回合/各枪膛数/翻牌揭晓）+ 定向手牌；
  // lastCards（牌背）与各枪 bullet（弹位）只留服务端，view 永不携带。
  if (room.kind === 'liarbar') {
    const lst = safeParse<LbState>(room.stateJson, null as unknown as LbState);
    if (lst && Array.isArray(lst.order)) {
      const nameOf = new Map(sorted.map((m) => [m.id, m.name]));
      for (const m of sorted) {
        const hand = lst.hands?.[m.id];
        if (m.kind === 'user' && m.userId === forUserId) {
          lbMyHandArr = Array.isArray(hand) ? [...hand] : [];
        } else if (m.kind === 'ai' && m.ownerUserId === forUserId) {
          lbMyAiHands[m.id] = Array.isArray(hand) ? [...hand] : [];
        }
      }
      const guns: Record<string, { pulls: number; firedTotal: number }> = {};
      for (const id of lst.order ?? []) {
        const g = lst.guns?.[id];
        guns[id] = { pulls: g?.pulls ?? 0, firedTotal: g?.firedTotal ?? 0 };
      }
      lb = {
        round: lst.round ?? 1,
        claim: lst.claim ?? 'J',
        phase: lst.phase ?? 'playing',
        turnRowId: lst.turnRowId ?? '',
        turnName: nameOf.get(lst.turnRowId ?? '') ?? '',
        lastRowId: lst.lastRowId ?? '',
        lastName: nameOf.get(lst.lastRowId ?? '') ?? '',
        lastPlayCount: Array.isArray(lst.lastCards) ? lst.lastCards.length : 0,
        pileCount: lst.pileCount ?? 0,
        out: Array.isArray(lst.out) ? lst.out : [],
        order: Array.isArray(lst.order) ? lst.order : [],
        reveal: lst.reveal ?? null,
        rouletteLoserRowId: lst.roulette?.loserRowId ?? '',
        phaseAt: lst.phaseAt ?? 0,
        turnSeq: lst.turnSeq ?? 0,
        startedAt: lst.startedAt ?? 0,
        handLens: Object.fromEntries((lst.order ?? []).map((id) => [id, (lst.hands?.[id] ?? []).length])),
        guns,
      };
    }
  }

  // v4.9.123 飞行棋：全公开对局态整包下发
  if (room.kind === 'aeroplane') {
    const ast = safeParse<ApState | null>(room.stateJson, null);
    if (ast && Array.isArray(ast.order) && ast.players) aeroplane = ast;
  }

  // v4.9.117 大富翁：全信息公开游戏（无手牌/暗牌），stateJson 整包下发 +
  //  每人净资产/地皮数（面板显示用）——无任何脱敏字段。
  if (room.kind === 'monopoly') {
    const mst = safeParse<MonoState | null>(room.stateJson, null);
    if (mst && Array.isArray(mst.order)) {
      const players: Record<string, unknown> = {};
      for (const id of mst.order) {
        const p = mst.players?.[id];
        players[id] = {
          cash: p?.cash ?? 0, pos: p?.pos ?? 0, out: p?.out ?? false, jailTurns: p?.jailTurns ?? 0,
          jailCards: p?.jailCards ?? 0, rentPaid: p?.rentPaid ?? 0, rentGot: p?.rentGot ?? 0,
          netWorth: monoNetWorth(mst, id), propCount: monoPropCount(mst, id),
        };
      }
      mono = {
        round: mst.round ?? 1,
        phase: mst.phase ?? 'turn',
        turnRowId: mst.turnRowId ?? '',
        order: mst.order,
        players,
        props: mst.props ?? {},
        dice: mst.dice ?? null,
        doubles: mst.doubles ?? 0,
        lastCard: mst.lastCard ?? null,
        lastEvent: mst.lastEvent ?? '',
        buyTile: mst.buyTile ?? null,
        log: (mst.log ?? []).slice(-16),
        phaseAt: mst.phaseAt ?? 0,
        turnSeq: mst.turnSeq ?? 0,
        startedAt: mst.startedAt ?? 0,
        // v4.9.121：钱数流水（棋盘冒数字）/ 最近走子（逐格动画）/ 挂着的交易提议
        flows: Array.isArray(mst.flows) ? mst.flows.slice(-12) : [],
        lastMove: mst.lastMove ?? null,
        trade: mst.trade ?? null,
      };
    }
  }

  return {
    id: room.id,
    kind: room.kind,
    status: room.status,
    hostUserId: room.hostUserId,
    isMatch: room.isMatch,
    seed: room.seed,
    resultJson: safeParse(room.resultJson, {}),
    members: sorted.map((m) => ({
      id: m.id, seat: m.seat, kind: m.kind, userId: m.userId, name: m.name, avatar: m.avatar,
      score: m.score, finished: m.finished,
      isMe: m.kind === 'user' && m.userId === forUserId,
      mine: m.kind === 'ai' && m.ownerUserId === forUserId,
      localCharId: m.localCharId ?? null,
      snapshot: m.kind === 'ai' ? safeParse(m.charSnapshot, {}) : null,
    })),
    ddz,
    jj,
    gm,
    dg,
    uc,
    wc,
    lb,
    mono,
    // v4.9.123 飞行棋：全公开对局态整包下发（无暗牌 / 无需脱敏）
    aeroplane,
    myHand,
    myAiHands,
    lbMyHand: lbMyHandArr,
    lbMyAiHands,
  };
}

/** v4.9.107 词卡组句联机房态（stateJson 形状） */
export interface WcStateLite {
  round: number;
  totalTurns: number;
  builderRowId: string;
  turnOrder: string[];
  hand: Array<{ id: string; ch: string; type: 'word' | 'punct' }>;
  targetIds: string[];
  targets: string[];
  stage: 'building' | 'voting';
  sentence: string;
  votes: Record<string, boolean>;
  scores: Record<string, number>;
  made: Array<{ text: string; byName: string; gain: number }>;
  /** v4.9.114 回合看门狗计时起点 / 广播守卫键 */
  phaseAt?: number;
  turnSeq?: number;
}

/** 服务器发牌词库（安全副本——模块只允许服务端可用代码；两句源句 ≤ 9 字保证可解） */
const WC_SERVER_BANK: string[] = [
  '你今天真好看', '我真是个天才', '他又在装睡了', '钱包空空如也', '老板真会画饼',
  '周一真的好累', '谁偷吃我的糖', '猫主子不理我', '减肥明天再说', '你是我的宝贝',
  '我饿死了', '真的好累', '想你想你', '我太难了', '睡个好觉', '快乐就好',
  '咸鱼也要翻身', '摸鱼才是艺术', '奶茶不能停', '天塌了先吃饭', '爱你三千遍',
  '小丑竟是我自己', '干饭人干饭魂', '打工人打工魂', '我实在太难了',
];

/** 服务器发一局牌（与客户端同规则：两短句拆字 + 1 标点，洗匀） */
export function wcServerDeal(): { hand: WcStateLite['hand']; targets: string[] } {
  const pool = [...WC_SERVER_BANK];
  const targets: string[] = [];
  let total = 0;
  const shortPool = pool.filter((x) => x.length <= 5);
  if (shortPool.length > 0) {
    const first = shortPool[Math.floor(Math.random() * shortPool.length)];
    targets.push(first);
    total = first.length;
    pool.splice(pool.indexOf(first), 1);
  }
  while (pool.length > 0 && targets.length < 2) {
    const i = Math.floor(Math.random() * pool.length);
    const x = pool[i];
    if (total + x.length <= 9) {
      targets.push(x);
      total += x.length;
      break;
    }
    pool.splice(i, 1);
  }
  const hand: WcStateLite['hand'] = [];
  let seq = 0;
  for (const t of targets) for (const ch of t) hand.push({ id: `w${seq++}`, ch, type: 'word' });
  const puncts = ['，', '。', '！', '？'];
  hand.push({ id: `w${seq++}`, ch: puncts[Math.floor(Math.random() * puncts.length)], type: 'punct' });
  for (let i = hand.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [hand[i], hand[j]] = [hand[j], hand[i]];
  }
  return { hand, targets };
}

/** 服务器组句得分（与客户端一致：基础 10 + 字数×2 + 目标字×3） */
export function wcServerScore(sentence: string, hand: WcStateLite['hand'], targetIds: string[]): number {
  const han = sentence.replace(/[^一-龥]/g, '');
  let hit = 0;
  for (const id of targetIds) {
    const c = hand.find((x) => x.id === id);
    if (c && han.includes(c.ch)) hit += 1;
  }
  return 10 + han.length * 2 + hit * 3;
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface DdzStateLite {
  phase: string;
  seed: string;
  players: Array<{ key: string; name: string; hand: number[]; playedCount: number; bid: number; isOut: boolean }>;
  bottom: number[];
  landlord: number;
  turn: number;
  lastPlay: { by: number; shape: { type: string; rank: number; len: number; cards: number[] } } | null;
  passes: number;
  multiplier: number;
  baseUnit: number;
  bombCount: number;
  history: Array<{ by: number; shape: { type: string; rank: number; len: number; cards: number[] }; at: number }>;
  result: Record<string, unknown> | null;
  bidTurn: number;
  redeal: number;
  handLens?: number[];
  bids?: number[];
  playedCounts?: number[];
  /** v4.9.49 叫抢制；v4.9.51 增加 double（两个农民依次加倍） */
  bidStage?: 'call' | 'rob' | 'double';
  caller?: number;
  bidLog?: Array<{ by: number; act: number; stage: string }>;
  /** v4.9.51 加倍表态 */
  doubles?: number[];
}

/** 我的进行中房间（任一身份：真人成员 / AI 归属人） */
export async function myActiveGameRoom(userId: string): Promise<GameRoomRow | null> {
  const mine = await db.gameMember.findMany({
    where: { OR: [{ kind: 'user', userId }, { kind: 'ai', ownerUserId: userId }] },
    orderBy: { joinedAt: 'desc' },
    select: { roomId: true },
  });
  if (mine.length === 0) return null;
  const rooms = await db.gameRoom.findMany({
    where: { id: { in: mine.map((m) => m.roomId) }, status: { in: ['waiting', 'playing'] } },
    orderBy: { createdAt: 'desc' },
  });
  return rooms[0] ?? null;
}

/** 僵死房间清扫：waiting >15 分钟全员离线 → ended；playing 全部游戏全员离线 >6 分钟 → ended（中断）
 *  （v4.9.66 四款：ddz/gomoku/drawguess/jumpjump；v4.9.70 五款：+undercover） */
export async function sweepStaleGameRooms(): Promise<void> {
  const staleWaiting = await db.gameRoom.findMany({
    where: { status: 'waiting', createdAt: { lt: new Date(Date.now() - 15 * 60_000) } },
    take: 20,
  });
  const stalePlaying = await db.gameRoom.findMany({
    where: { status: 'playing', kind: { in: ['ddz', 'gomoku', 'drawguess', 'jumpjump', 'undercover', 'wordcards', 'liarbar', 'monopoly', 'aeroplane'] }, updatedAt: { lt: new Date(Date.now() - 6 * 60_000) } },
    take: 20,
  });
  for (const room of [...staleWaiting, ...stalePlaying]) {
    const members = (await db.gameMember.findMany({ where: { roomId: room.id } })) as GameMemberRow[];
    const ids = gameRoomUserIds(members);
    const profiles = await db.onlineProfile.findMany({ where: { userId: { in: ids } }, select: { userId: true, lastSeenAt: true } });
    const lastSeenOf = new Map(profiles.map((p) => [p.userId, p.lastSeenAt.getTime()]));
    const anyAlive = ids.some((uid) => isUserOnline(uid) || Date.now() - (lastSeenOf.get(uid) ?? 0) < 120_000);
    if (anyAlive) continue;
    await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended' } }).catch(() => undefined);
    await db.onlineMessage.create({
      data: {
        convType: 'game', convKey: gameConvKey(room.id), senderId: '', senderKind: 'system', senderName: '',
        kind: 'system', content: '房间长时间无人在线，已自动解散',
      },
    }).catch(() => undefined);
  }
}

// ---------------- v4.9.57 斗地主战绩 / 好友排行榜（首页底栏入口数据源） ----------------

export interface DdzHistoryItem {
  roomId: string;
  roomNo: string;
  at: string;
  /** 我（或我代跑 AI）的本局得分 */
  myScore: number;
  landlordName: string;
  landlordWon: boolean;
  interrupted: boolean;
  spring: boolean;
  members: Array<{ name: string; avatar: string; score: number; isMe: boolean; kind: string }>;
}

/** 我的斗地主战绩（最近 limit 局已结束房间：含我本人或我代跑 AI 参与的） */
export async function ddzHistoryFor(userId: string, limit = 20): Promise<DdzHistoryItem[]> {
  const mine = await db.gameMember.findMany({
    where: { OR: [{ kind: 'user', userId }, { kind: 'ai', ownerUserId: userId }] },
    orderBy: { joinedAt: 'desc' },
    select: { roomId: true },
    take: 80,
  });
  const roomIds = [...new Set(mine.map((m) => m.roomId))];
  if (roomIds.length === 0) return [];
  const rooms = await db.gameRoom.findMany({
    where: { id: { in: roomIds }, kind: 'ddz', status: 'ended' },
    orderBy: { updatedAt: 'desc' },
    take: limit,
  });
  const out: DdzHistoryItem[] = [];
  for (const room of rooms) {
    const members = (await db.gameMember.findMany({ where: { roomId: room.id }, orderBy: { seat: 'asc' } })) as GameMemberRow[];
    if (members.length === 0) continue;
    const st = safeParse<{ players?: Array<{ key: string; name: string }>; landlord?: number } | null>(room.stateJson, null);
    const result = safeParse<{ interrupted?: boolean; landlordWon?: boolean; spring?: boolean } | null>(room.resultJson, null);
    const landlordKey = st?.landlord != null && st.players ? st.players[st.landlord]?.key : null;
    const landlordName = landlordKey ? members.find((m) => m.id === landlordKey)?.name ?? '' : '';
    const myRow = members.find((m) => (m.kind === 'user' && m.userId === userId) || (m.kind === 'ai' && m.ownerUserId === userId));
    out.push({
      roomId: room.id,
      roomNo: room.id.slice(-6).toUpperCase(),
      at: room.updatedAt.toISOString(),
      myScore: myRow?.score ?? 0,
      landlordName,
      landlordWon: result?.landlordWon === true,
      interrupted: result?.interrupted === true,
      spring: result?.spring === true,
      members: members.map((m) => ({
        name: m.name, avatar: m.avatar, score: m.score,
        isMe: (m.kind === 'user' && m.userId === userId) || (m.kind === 'ai' && m.ownerUserId === userId),
        kind: m.kind,
      })),
    });
  }
  return out;
}

export interface DdzLeaderRow {
  userId: string;
  name: string;
  avatar: string;
  games: number;
  wins: number;
  score: number;
  isMe: boolean;
}

/** 联机好友斗地主排行榜（我 + 好友按胜场/总积分排名） */
export async function ddzLeaderboardFor(userId: string): Promise<DdzLeaderRow[]> {
  const ships = await db.friendship.findMany({ where: { OR: [{ userA: userId }, { userB: userId }] }, select: { userA: true, userB: true } });
  const peers = [...new Set(ships.flatMap((s) => [s.userA, s.userB]).filter((x) => x !== userId))];
  const candidates = [userId, ...peers];
  const endedRooms = await db.gameRoom.findMany({
    where: { kind: 'ddz', status: 'ended' },
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
    take: 300,
  });
  const rows = endedRooms.length > 0
    ? await db.gameMember.findMany({ where: { roomId: { in: endedRooms.map((r) => r.id) }, kind: 'user', userId: { in: candidates } } }) as GameMemberRow[]
    : [];
  const agg = new Map<string, { games: number; wins: number; score: number }>();
  for (const r of rows) {
    const cur = agg.get(r.userId) ?? { games: 0, wins: 0, score: 0 };
    cur.games += 1;
    if (r.score > 0) cur.wins += 1;
    cur.score += r.score;
    agg.set(r.userId, cur);
  }
  const profiles = await db.onlineProfile.findMany({ where: { userId: { in: candidates } } });
  const profileOf = new Map(profiles.map((p) => [p.userId, p]));
  const out: DdzLeaderRow[] = candidates.map((uid) => {
    const p = profileOf.get(uid);
    const a = agg.get(uid) ?? { games: 0, wins: 0, score: 0 };
    return { userId: uid, name: p?.nickname || uid.slice(-6), avatar: p?.avatar ?? '', ...a, isMe: uid === userId };
  });
  // 没打过牌的好友也进榜（0 场），但排后面：胜场 → 总积分 → 参与局数
  out.sort((a, b) => b.wins - a.wins || b.score - a.score || b.games - a.games || (a.isMe ? -1 : 1));
  return out;
}

// ---------------- v4.9.62 跳一跳战绩 / 好友排行榜（镜像斗地接口径） ----------------

export interface JjHistoryItem {
  roomId: string;
  roomNo: string;
  at: string;
  /** 我的本局得分（我本人或我代跑 AI 的座位） */
  myScore: number;
  /** 我的名次（1 = 本局第一） */
  myRank: number;
  /** 同局人数 */
  playerCount: number;
  /** 有正规结算 = false；散场/清扫落 ended = true（不计入胜率统计） */
  interrupted: boolean;
  members: Array<{ name: string; avatar: string; score: number; isMe: boolean; kind: string }>;
}

/** 我的跳一跳战绩（最近 limit 局已结束房间） */
export async function jjHistoryFor(userId: string, limit = 20): Promise<JjHistoryItem[]> {
  const mine = await db.gameMember.findMany({
    where: { OR: [{ kind: 'user', userId }, { kind: 'ai', ownerUserId: userId }] },
    orderBy: { joinedAt: 'desc' },
    select: { roomId: true },
    take: 80,
  });
  const roomIds = [...new Set(mine.map((m) => m.roomId))];
  if (roomIds.length === 0) return [];
  const rooms = await db.gameRoom.findMany({
    where: { id: { in: roomIds }, kind: 'jumpjump', status: 'ended' },
    orderBy: { updatedAt: 'desc' },
    take: limit,
  });
  const out: JjHistoryItem[] = [];
  for (const room of rooms) {
    const members = (await db.gameMember.findMany({ where: { roomId: room.id }, orderBy: { seat: 'asc' } })) as GameMemberRow[];
    if (members.length === 0) continue;
    const result = safeParse<{ ranking?: Array<{ memberId: string; name: string; score: number; rank: number }> } | null>(room.resultJson, null);
    const interrupted = !result?.ranking || result.ranking.length === 0;
    const myRow = members.find((m) => (m.kind === 'user' && m.userId === userId) || (m.kind === 'ai' && m.ownerUserId === userId));
    const myScore = myRow?.score ?? 0;
    // 名次：结算排名表里找我的座位；没进榜（中断）按分数现场排
    const rankOf = (m: GameMemberRow): number => {
      const r = result?.ranking?.find((x) => x.memberId === m.id);
      if (r) return r.rank;
      return [...members].sort((a, b) => b.score - a.score).findIndex((x) => x.id === m.id) + 1;
    };
    out.push({
      roomId: room.id,
      roomNo: room.id.slice(-6).toUpperCase(),
      at: room.updatedAt.toISOString(),
      myScore,
      myRank: myRow ? rankOf(myRow) : members.length,
      playerCount: members.length,
      interrupted,
      members: members.map((m) => ({
        name: m.name, avatar: m.avatar, score: m.score,
        isMe: (m.kind === 'user' && m.userId === userId) || (m.kind === 'ai' && m.ownerUserId === userId),
        kind: m.kind,
      })),
    });
  }
  return out;
}

export interface JjLeaderRow {
  userId: string;
  name: string;
  avatar: string;
  games: number;
  wins: number;
  /** 单局最高分 */
  best: number;
  score: number;
  isMe: boolean;
}

/** 联机好友跳一跳排行榜（我 + 好友：胜场=拿第一名次数 → 单局最高 → 总分） */
export async function jjLeaderboardFor(userId: string): Promise<JjLeaderRow[]> {
  const ships = await db.friendship.findMany({ where: { OR: [{ userA: userId }, { userB: userId }] }, select: { userA: true, userB: true } });
  const peers = [...new Set(ships.flatMap((s) => [s.userA, s.userB]).filter((x) => x !== userId))];
  const candidates = [userId, ...peers];
  const endedRooms = await db.gameRoom.findMany({
    where: { kind: 'jumpjump', status: 'ended' },
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
    take: 300,
  });
  const rows = endedRooms.length > 0
    ? await db.gameMember.findMany({ where: { roomId: { in: endedRooms.map((r) => r.id) }, kind: 'user', userId: { in: candidates } } }) as GameMemberRow[]
    : [];
  // 每局第一名判定：房间成员里最高分本人（并列算赢）
  const byRoom = new Map<string, GameMemberRow[]>();
  for (const r of rows) {
    const list = byRoom.get(r.roomId) ?? [];
    list.push(r);
    byRoom.set(r.roomId, list);
  }
  const agg = new Map<string, { games: number; wins: number; best: number; score: number }>();
  for (const [roomId, list] of byRoom) {
    const top = Math.max(...list.map((m) => m.score));
    for (const m of list) {
      const cur = agg.get(m.userId) ?? { games: 0, wins: 0, best: 0, score: 0 };
      cur.games += 1;
      if (m.score === top && m.score > 0) cur.wins += 1;
      cur.best = Math.max(cur.best, m.score);
      cur.score += m.score;
      agg.set(m.userId, cur);
    }
    void roomId;
  }
  const profiles = await db.onlineProfile.findMany({ where: { userId: { in: candidates } } });
  const profileOf = new Map(profiles.map((p) => [p.userId, p]));
  const out: JjLeaderRow[] = candidates.map((uid) => {
    const p = profileOf.get(uid);
    const a = agg.get(uid) ?? { games: 0, wins: 0, best: 0, score: 0 };
    return { userId: uid, name: p?.nickname || uid.slice(-6), avatar: p?.avatar ?? '', ...a, isMe: uid === userId };
  });
  out.sort((a, b) => b.wins - a.wins || b.best - a.best || b.score - a.score || b.games - a.games || (a.isMe ? -1 : 1));
  return out;
}

// ---------------- v4.9.65 五子棋战绩 / 好友排行榜（镜像跳一跳接口径） ----------------

export interface GmHistoryItem {
  roomId: string;
  roomNo: string;
  at: string;
  /** 我的本局积分增量（胜 +3 / 平 +1） */
  myScore: number;
  /** win=胜 loss=负 draw=平 interrupted=散场未结算 */
  result: 'win' | 'loss' | 'draw' | 'interrupted';
  opponentName: string;
  opponentAvatar: string;
  moves: number;
  members: Array<{ name: string; avatar: string; score: number; isMe: boolean; kind: string }>;
}

/** 我的五子棋战绩（最近 limit 局已结束房间） */
export async function gmHistoryFor(userId: string, limit = 20): Promise<GmHistoryItem[]> {
  const mine = await db.gameMember.findMany({
    where: { OR: [{ kind: 'user', userId }, { kind: 'ai', ownerUserId: userId }] },
    orderBy: { joinedAt: 'desc' },
    select: { roomId: true },
    take: 80,
  });
  const roomIds = [...new Set(mine.map((m) => m.roomId))];
  if (roomIds.length === 0) return [];
  const rooms = await db.gameRoom.findMany({
    where: { id: { in: roomIds }, kind: 'gomoku', status: 'ended' },
    orderBy: { updatedAt: 'desc' },
    take: limit,
  });
  const out: GmHistoryItem[] = [];
  for (const room of rooms) {
    const members = (await db.gameMember.findMany({ where: { roomId: room.id }, orderBy: { seat: 'asc' } })) as GameMemberRow[];
    if (members.length === 0) continue;
    const result = safeParse<{ interrupted?: boolean; winnerRowId?: string | null; draw?: boolean; deltas?: Record<string, number>; moves?: number } | null>(room.resultJson, null);
    const myRow = members.find((m) => (m.kind === 'user' && m.userId === userId) || (m.kind === 'ai' && m.ownerUserId === userId));
    const oppRow = members.find((m) => m.id !== myRow?.id);
    let res: GmHistoryItem['result'] = 'interrupted';
    if (result && result.interrupted !== true) {
      if (result.draw === true) res = 'draw';
      else if (result.winnerRowId && myRow && result.winnerRowId === myRow.id) res = 'win';
      else res = 'loss';
    }
    out.push({
      roomId: room.id,
      roomNo: room.id.slice(-6).toUpperCase(),
      at: room.updatedAt.toISOString(),
      myScore: myRow ? result?.deltas?.[myRow.id] ?? 0 : 0,
      result: res,
      opponentName: oppRow?.name ?? '',
      opponentAvatar: oppRow?.avatar ?? '',
      moves: result?.moves ?? 0,
      members: members.map((m) => ({
        name: m.name, avatar: m.avatar, score: m.score,
        isMe: (m.kind === 'user' && m.userId === userId) || (m.kind === 'ai' && m.ownerUserId === userId),
        kind: m.kind,
      })),
    });
  }
  return out;
}

export interface GmLeaderRow {
  userId: string;
  name: string;
  avatar: string;
  games: number;
  wins: number;
  draws: number;
  score: number;
  isMe: boolean;
}

/** 联机好友五子棋排行榜（我 + 好友：胜场 → 总积分 → 平局 → 局数） */
export async function gmLeaderboardFor(userId: string): Promise<GmLeaderRow[]> {
  const ships = await db.friendship.findMany({ where: { OR: [{ userA: userId }, { userB: userId }] }, select: { userA: true, userB: true } });
  const peers = [...new Set(ships.flatMap((s) => [s.userA, s.userB]).filter((x) => x !== userId))];
  const candidates = [userId, ...peers];
  const endedRooms = await db.gameRoom.findMany({
    where: { kind: 'gomoku', status: 'ended' },
    orderBy: { updatedAt: 'desc' },
    take: 300,
  });
  const agg = new Map<string, { games: number; wins: number; draws: number; score: number }>();
  for (const room of endedRooms) {
    const result = safeParse<{ interrupted?: boolean; winnerRowId?: string | null; winnerUserId?: string | null; draw?: boolean; deltas?: Record<string, number> } | null>(room.resultJson, null);
    if (!result || result.interrupted === true) continue;
    const members = (await db.gameMember.findMany({ where: { roomId: room.id, kind: 'user', userId: { in: candidates } } })) as GameMemberRow[];
    for (const m of members) {
      const cur = agg.get(m.userId) ?? { games: 0, wins: 0, draws: 0, score: 0 };
      cur.games += 1;
      if (result.winnerRowId === m.id) cur.wins += 1;
      else if (result.draw === true) cur.draws += 1;
      cur.score += result.deltas?.[m.id] ?? 0;
      agg.set(m.userId, cur);
    }
  }
  const profiles = await db.onlineProfile.findMany({ where: { userId: { in: candidates } } });
  const profileOf = new Map(profiles.map((p) => [p.userId, p]));
  const out: GmLeaderRow[] = candidates.map((uid) => {
    const p = profileOf.get(uid);
    const a = agg.get(uid) ?? { games: 0, wins: 0, draws: 0, score: 0 };
    return { userId: uid, name: p?.nickname || uid.slice(-6), avatar: p?.avatar ?? '', ...a, isMe: uid === userId };
  });
  out.sort((a, b) => b.wins - a.wins || b.score - a.score || b.draws - a.draws || b.games - a.games || (a.isMe ? -1 : 1));
  return out;
}

// ---------------- 匹配队列（内存；人不够自动补 AI 路人） ----------------
// v4.9.118 机主令「匹配陌生人可以选择人数 2/3/4/5/6 或自定义」：队列按「游戏:人数」分组——
// 选同样人数的人才互相成局（要 6 人的不会把要 3 人的拽进小桌）；没传 size 的老客户端照旧
// 走注册表 matchSize（游戏:3 / 卧底 游戏:4），与旧口径完全兼容。

export const MATCH_TIMEOUT_MS = 15_000;

interface MatchEntry {
  userId: string;
  at: number;
  timer?: ReturnType<typeof setTimeout> | null;
}

const matchStore = globalThis as unknown as { __gameMatchQueue?: Map<string, MatchEntry[]> };
export const matchQueue: Map<string, MatchEntry[]> = (matchStore.__gameMatchQueue ??= new Map());

/** 队列键：游戏 + 目标人数（人数不同的两拨人不成局） */
export function matchQueueKey(kind: string, size: number): string {
  return `${kind}:${Math.max(1, Math.round(size) || 1)}`;
}

export function queueSweep(key: string): MatchEntry[] {
  const q = matchQueue.get(key) ?? [];
  const alive = q.filter((e) => Date.now() - e.at < 60_000 && isUserOnline(e.userId));
  matchQueue.set(key, alive);
  return alive;
}

/** 出队（取消匹配 / 成局被选中）：只清被移除条目自己的兜底定时器——
 *  v4.9.118 根修：以前把整个队列所有人的定时器都清了，A 取消匹配会让 B 的 15s 补 AI 兜底失效干等 */
export function removeFromQueue(key: string, userId: string): void {
  const q = matchQueue.get(key) ?? [];
  for (const e of q) {
    if (e.userId === userId && e.timer) clearTimeout(e.timer);
  }
  const rest = q.filter((e) => e.userId !== userId);
  if (rest.length > 0) matchQueue.set(key, rest);
  else matchQueue.delete(key);
}

/** 取消匹配兜底：客户端可能没带人数（或换了人数再取消）→ 把我在所有队列里的条目全摘掉 */
export function removeFromAllQueues(userId: string): void {
  for (const key of [...matchQueue.keys()]) removeFromQueue(key, userId);
}

/** AI 路人池（匹配陌生人不够时自动补位）：v4.9.119 起与客户端共用 lib/games/stranger-pool
 *  （通用池 16 位 + 酒馆客/地产商主题池；旧名 STRANGER_POOL 保留指向通用池） */
export const STRANGER_POOL: StrangerProfile[] = STRANGER_PROFILES;

/** 某游戏各档人数的匹配队列人数（v4.9.119 人数选择器实时显示「N 人在等」用）：{ "3": 2, "6": 1 } */
export function matchQueueCounts(kind: string): Record<string, number> {
  const out: Record<string, number> = {};
  const prefix = `${kind}:`;
  for (const key of [...matchQueue.keys()]) {
    if (!key.startsWith(prefix)) continue;
    const alive = queueSweep(key);
    if (alive.length > 0) out[key.slice(prefix.length)] = alive.length;
  }
  return out;
}

/** v4.9.62 机主令「匹配AI的头像变成纯色，上面不要显示字」：AI 路人给一枚纯色圆头像
 *  （SVG data URI，无任何文字）；颜色按名字哈希稳定固定，不闪烁。 */
const STRANGER_AVATAR_COLORS = ['#0e7490', '#c9564f', '#0f8a3d', '#b45309', '#7c3aed', '#be185d', '#0b6bcb', '#4d7c0f', '#9a3412', '#0f766e', '#a21caf', '#4338ca'];
export function strangerAvatarFor(name: string): string {
  let h = 0;
  for (const ch of name || '?') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const color = STRANGER_AVATAR_COLORS[h % STRANGER_AVATAR_COLORS.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="48" fill="${color}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function strangerAiMember(presentUsers: string[], usedNames: Set<string>, kind?: string): Record<string, unknown> {
  // v4.9.119 机主令「扩池并按游戏起名」：先抽该游戏的主题池（酒馆客/地产商），用光回落通用池（16 位），
  // 都用光才编号兜底（桌内不重名；12 人桌 11 位 AI 不出编号名）
  const pick = pickStrangersFor(kind, 1, [...usedNames])[0] ?? STRANGER_PROFILES[0];
  const name = pick.name;
  usedNames.add(name);
  return {
    kind: 'ai',
    name,
    avatar: strangerAvatarFor(name),
    localCharId: null,
    snapshot: JSON.stringify({
      persona: pick.persona,
      expressStyle: pick.expressStyle,
      occupation: pick.occupation || '匹配认识的路人玩家',
      region: null, gender: null, age: null,
    }),
    ownerUserId: presentUsers[Math.floor(Math.random() * presentUsers.length)] ?? null,
  };
}
