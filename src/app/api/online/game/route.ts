/**
 * 联机游戏（v4.9.44 跳一跳/斗地主 → v4.9.65 五子棋 → v4.9.66 你画我猜）：
 * GET  /api/online/game → 我进行中的房间（个性化：斗地主手牌只下发本人/我代跑的 AI；
 *                            你画我猜的词只下发画者/画者 AI 归属人）
 * POST /api/online/game {action}
 *  - create {kind}              建房（host 座位 0）
 *  - invite {roomId, peerId}    邀联机好友（SSE 'game' invite + 息屏 Web Push）
 *  - addAi {roomId, member}      host 拉自己的 AI 角色（快照 + ownerUserId=我）
 *  - removeMember {roomId, memberRowId}
 *  - accept {roomId}             受邀加入（waiting 房）
 *  - start   {roomId}           host 开局：跳一跳发种子全员竞速；斗地主服务端发牌（权威态）；
 *                                 五子棋初始化棋盘；你画我猜进 roles 选边阶段
 *  - restart {roomId}           再来一局（ended 房）
 *  - jumpScore {roomId, score}  跳一跳本人比分上报（全员广播）
 *  - aiScore  {roomId, memberRowId, score, finished} AI 比分（归属人代报）
 *  - finishRun {roomId}          本人死亡定格；全员跑完 → 结算排名 + ended
 *  - ddzBid / ddzPass / ddzPlay {roomId, memberRowId, ...}  斗地主行动（本人或 AI 归属人）
 *  - gmMove {roomId, memberRowId, x, y}  五子棋落子（回合+空位校验 → 连五/平局结算）
 *  - dgBank {roomId, words}       你画我猜：房内成员随时追加自定义词库（等待房/对局中都可，合并去重）
 *  - dgRole {roomId, rowId, pref} 选边想画/想猜（全员表态 → 唯一想画的画；都不想画/多人想画 → 骰子定）
 *  - dgPickWord {roomId, rowId, index}  画者从 3 候选词挑 1（进入 drawing，猜者按座位序一个一个猜）
 *  - dgStroke {roomId, stroke}    画者落一笔（笔迹广播）；dgDrawOps {op:'undo'|'clear'}
 *  - dgImage {roomId, img}        AI 画者归属人上交生成的涂鸦图（data URL）
 *  - dgGuess {roomId, rowId, text} 抢答猜词（v4.9.68：非画者随时猜，首个猜中者赢 +3，画者不计分）
 *  - dgPass {roomId, rowId}      本人本轮过（非画者全员过 → 提前亮词）
 *  - dgTimeup {roomId}           阶段超时（服务端验 phaseAt：roles 补位/wordPick 代挑/drawing 收流）
 *  - dgNext {roomId}             reveal → 下一轮（画者按座位轮换，人人都能画到）
 *  - ucDescribe {roomId, rowId, text, passed} 谁是卧底：轮到的人描述一句话（≤40 字，
 *                                 不能包含自己的词；passed=true 跳过）→ 自动轮下一位/全员进 vote
 *  - ucVote {roomId, rowId, targetRowId}  投票（不能投自己/已出局；谁投谁全员公开）
 *  - ucTimeup {roomId}           看门狗统一入口（deal→describe / describe 超时替跳 / vote 弃票 / reveal 开下一轮）
 *  - ucNext {roomId}             reveal 10s 后开下一轮/收局（任何存活成员可点）
 *  - leave   {roomId}
 *  - match   {kind, size?}     匹配陌生人（15s 凑不满 → 自动补 AI 路人开局；v4.9.118 size=目标人数
 *                                 2~12 可选（谁是卧底 3~12）——缺省回落注册表 matchSize；同人数的才互相成局）
 *  - cancelMatch {kind, size?}
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { isUserOnline, pushToUsers, rateAllow } from '@/lib/server/online-bus';
import { pushToUser } from '@/lib/server/push-send';
import { areFriends, directConvKey, ensureProfile, fail, ok, safeParse, walletGain, walletSpend, wxDisplayAvatar } from '@/lib/server/online-core';
import {
  gameConvKey, gameRoomUserIds, gameRoomView, matchQueue, queueSweep, removeFromQueue, removeFromAllQueues, matchQueueKey, matchQueueCounts,
  wcServerDeal, wcServerScore, type WcStateLite,
  strangerAiMember, sweepStaleGameRooms, myActiveGameRoom, ddzHistoryFor, ddzLeaderboardFor,
  jjHistoryFor, jjLeaderboardFor, gmHistoryFor, gmLeaderboardFor, gameKindCap, gameKindMatchSize,
  type GameMemberRow, type GameRoomRow, type GameKind,
} from '@/lib/server/game-core';
import { gameKindName, isGameKindId, normalizeMatchSize, matchSizeMax } from '@/lib/games/game-kinds';
import { applyBid, applyPass, applyPlay, finalizeBidding, initDdz, type CardId, type DdzState } from '@/lib/games/ddz';
import { gmApplyMove, initGomoku, type GomokuState } from '@/lib/games/gomoku';
import {
  dgCleanCustomWords, dgDealWord, dgGuessCheck, dgMergeWords, dgNormalize, dgPickCandidates, dgValidateStroke, initDgState,
  DG_PHASE_SECONDS, type DgState,
} from '@/lib/games/drawguess';
import {
  initUcState, UC_DESC_TOTAL_SECONDS, UC_PHASE_SECONDS, ucContainsWord, ucDeal, ucNextSpeaker, parseUcWordPool, ucPairFromPool,
  ucTally, ucWordFor, type UcState,
} from '@/lib/games/undercover';
import {
  lbAutoMove, lbChallenge, lbInit, lbLeave, lbPass, lbPlay, lbPull, lbRanking, lbWinner,
  LB_PHASE_SECONDS, type LbState,
} from '@/lib/games/liarbar-core';
import {
  monoAutoAdvance, monoAutoMove, monoBuild, monoBuy, monoCanBuild, monoEndTurn, monoInit, monoLeave,
  monoNameResolver, monoRanking, monoRoll, monoLeaveJail, monoWinner, MONO_PHASE_SECONDS, type MonoState,
  monoMortgage, monoUnmortgage, monoTradePropose, monoTradeAnswer, monoTradeCancel,
} from '@/lib/games/monopoly-core';
import { AP_PHASE_SECONDS, apAutoMove, apInit, apLeave, apMove, apNameResolver, apRanking, apRoll, apWinner, type ApState } from '@/lib/games/aeroplane-core';

export const dynamic = 'force-dynamic';

const GAME_TEXT_MAX = 200;

/** v4.9.60 跳一跳回合制房态（stateJson 形状）：turnRowId = 当前行动座位；
 *  v4.9.114 加 phaseAt——回合看门狗 jjTimeup 的权威计时起点 */
interface JjTurnState {
  turnRowId: string;
  phaseAt?: number;
  players: Array<{ rowId: string; blockIdx: number; score: number; dead: boolean }>;  }

/** 回合顺延：从指定座位往后找下一个活人；全员出局 → null（结算） */
async function jjNextTurn(room: GameRoomRow, st: JjTurnState): Promise<GameRoomRow | null> {
  const sorted = [...(await membersOf(room.id))].sort((a, b) => a.seat - b.seat);
  const alive = sorted.filter((m) => !(st.players.find((p) => p.rowId === m.id)?.dead ?? true));
  if (alive.length === 0) {
    const ranking = [...sorted].sort((a, b) => b.score - a.score).map((m, i) => ({ memberId: m.id, name: m.name, score: m.score, rank: i + 1 }));
    const ended = (await db.gameRoom.update({
      where: { id: room.id },
      data: { status: 'ended', stateJson: JSON.stringify(st), resultJson: JSON.stringify({ ranking, at: Date.now() }) },
    })) as GameRoomRow;
    await gameSysMsg(room.id, `本局结束，第一名 ${ranking[0]?.name ?? ''}（${ranking[0]?.score ?? 0} 分）`, gameRoomUserIds(sorted));
    await broadcastRoom(ended, sorted, 'ended');
    return null;
  }
  const prevSeat = sorted.find((m) => m.id === st.turnRowId)?.seat ?? -1;
  st.turnRowId = (alive.find((m) => m.seat > prevSeat) ?? alive[0]).id;
  st.phaseAt = Date.now();
  const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
  return fresh;
}

function roomCap(kind: string): number {
  return gameKindCap(kind);
}

async function membersOf(roomId: string): Promise<GameMemberRow[]> {
  return (await db.gameMember.findMany({ where: { roomId }, orderBy: { seat: 'asc' } })) as GameMemberRow[];
}

/** 全员个性化广播（每个 userId 单独视图：斗地主手牌定向） */
async function broadcastRoom(room: GameRoomRow, members?: GameMemberRow[], event = ''): Promise<void> {
  const list = members ?? (await membersOf(room.id));
  const ids = gameRoomUserIds(list);
  const kind = event || (room.status === 'ended' ? 'ended' : 'state');
  for (const uid of ids) {
    pushToUsers([uid], 'game', { kind, room: gameRoomView(room, list, uid) });
  }
}

async function persistDdz(room: GameRoomRow, st: DdzState): Promise<GameRoomRow> {
  const stateJson = JSON.stringify(st);
  return (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson, updatedAt: new Date() } })) as GameRoomRow;
}

// ---------- v4.9.66 你画我猜服务端状态机（roles → wordPick → drawing → reveal → 循环） ----------
async function persistDg(room: GameRoomRow, st: DgState): Promise<GameRoomRow> {
  const stateJson = JSON.stringify(st);
  return (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson, updatedAt: new Date() } })) as GameRoomRow;
}

/** roles 收口：全员都选了边 → 定画者——只有一个想画的就 TA 画；都不想画/多人想画 → 骰子摇点
 *  （机主令原话「两个都先猜，那就用骰子来决定」）。
 *  v4.9.67 机主令「不要用户和 AI 来选择词，随机选择词」：收口后系统直接随机发词，
 *  跳过 wordPick 直接进 drawing（老房间存量 wordPick 态仍由 dgTimeup 自愈）。 */
function dgResolveRoles(st: DgState, sorted: GameMemberRow[]): { done: boolean; diceName: string | null; word: string | null } {
  const wants = sorted.filter((m) => st.prefs[m.id] === 'draw');
  let drawer: GameMemberRow;
  let diceName: string | null = null;
  if (wants.length === 1) {
    drawer = wants[0];
  } else {
    const pool = wants.length > 1 ? wants : sorted; // 多人想画摇想画的；没人想画全员摇
    drawer = pool[Math.floor(Math.random() * pool.length)];
    st.diceSeq += 1;
    st.diceRowId = drawer.id;
    diceName = drawer.name;
  }
  st.drawerRowId = drawer.id;
  const dealt = dgDealWord(st);
  st.phase = 'drawing';
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  st.strokes = [];
  st.drawerImg = null;
  st.wrongs = [];
  st.guessSeq = 0;
  st.guesserRowId = null;
  st.passes = [];
  st.guessCounts = {};
  return { done: true, diceName, word: dealt?.w ?? null };
}

/** drawing 阶段首位/下一位猜者：按座位序从画者之后一个一个轮（跳过画者；全员猜过回到首位） */
function dgNextGuesser(sorted: GameMemberRow[], drawerRowId: string, fromSeat: number): GameMemberRow | null {
  const guessers = sorted.filter((m) => m.id !== drawerRowId);
  if (guessers.length === 0) return null;
  const after = guessers.find((m) => m.seat > fromSeat) ?? guessers[0];
  return after;
}

/** reveal 落幕：计分（v4.9.68 机主令「画那个不得分」：猜中者 +3，画者不计分；没人猜中不计）+ roundLog 追加 + 阶段翻转 */
async function dgReveal(room: GameRoomRow, st: DgState, sorted: GameMemberRow[], winnerRowId: string | null): Promise<GameRoomRow> {
  const drawer = sorted.find((m) => m.id === st.drawerRowId) ?? null;
  const winner = winnerRowId ? sorted.find((m) => m.id === winnerRowId) ?? null : null;
  if (winner) {
    await db.gameMember.update({ where: { id: winner.id }, data: { score: { increment: 3 } } }).catch(() => undefined);
    // 响应视图用的还是预加分的内存行——同步一份，亮词卡分数徽不至于闪回旧值
    const wRow = sorted.find((m) => m.id === winner.id);
    if (wRow) wRow.score += 3;
  }
  if (st.word) {
    st.usedWords.push(st.word);
    if (st.usedWords.length > 24) st.usedWords = st.usedWords.slice(-24);
  }
  st.roundLog.push({ round: st.round, word: st.word ?? '（没收词）', drawerName: drawer?.name ?? '', winnerName: winner?.name ?? null, at: Date.now() });
  if (st.roundLog.length > 40) st.roundLog = st.roundLog.slice(-40);
  st.phase = 'reveal';
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  return persistDg(room, st);
}

/** 下一轮：round+1，画者按座位轮换（人人都能画到），随机发词直接开画
 *  （v4.9.67 机主令「随机选择词」；自定义词库/usedWords 保留） */
function dgStartNextRound(st: DgState, sorted: GameMemberRow[]): void {
  const curIdx = Math.max(0, sorted.findIndex((m) => m.id === st.drawerRowId));
  const next = sorted[(curIdx + 1) % sorted.length];
  st.round += 1;
  st.drawerRowId = next.id;
  dgDealWord(st);
  st.phase = 'drawing';
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  st.strokes = [];
  st.drawerImg = null;
  st.wrongs = [];
  st.guesserRowId = null;
  st.guessSeq = 0;
  st.passes = [];
  st.guessCounts = {};
}

// ---------- v4.9.70 谁是卧底服务端状态机（deal → describe → vote → reveal → over） ----------

async function persistUc(room: GameRoomRow, st: UcState): Promise<GameRoomRow> {
  const stateJson = JSON.stringify(st);
  return (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson, updatedAt: new Date() } })) as GameRoomRow;
}

/** 存活成员（没出局、还在座位上；按座位序） */
function ucAliveOf(sorted: GameMemberRow[], st: UcState): GameMemberRow[] {
  const out = new Set(st.outRowIds);
  return sorted.filter((m) => !out.has(m.id));
}

/** 进 describe：清本轮票 + 揭晓残留、回到 0 号描述位（deal 收口 / reveal 开下一轮 / 走人重开本轮共用）；
 *  v4.9.71 加 descAt：整段描述阶段 150s 总预算的起算点 */
function ucEnterDescribe(st: UcState): void {
  st.phase = 'describe';
  st.votes = {};
  st.speakerIdx = 0;
  st.revealOutRowId = null;
  st.revealIsUndercover = null;
  st.phaseAt = Date.now();
  st.descAt = Date.now();
  st.turnSeq += 1;
}

/** 终局收口：计分（平民赢存活平民 +3 / 卧底赢存活卧底 +5，累加 member.score）→
 *  房间 ended + 聊天播报。返回 ended 房间行（分数已同步进内存行，视图徽章不闪回旧值）。 */
async function ucEndGame(
  room: GameRoomRow, st: UcState, sorted: GameMemberRow[], winner: 'civilians' | 'undercover',
): Promise<GameRoomRow> {
  st.winner = winner;
  st.phase = 'over';
  st.revealOutRowId = null;
  st.revealIsUndercover = null;
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  const out = new Set(st.outRowIds);
  const deltas: Record<string, number> = {};
  for (const m of sorted) {
    const role = st.assignments[m.id];
    if (!role) continue;
    // v4.9.76 白板胜利规则：白板没拿到词、全靠装——只要活到终局（无论哪边阵营赢）
    // 就算个人独赢 +6（出局的白板没有）；阵营分照旧：平民赢存活平民 +3 / 卧底赢存活卧底 +5
    const d = out.has(m.id) ? 0
      : role === 'blank' ? 6
        : winner === 'civilians' ? (role === 'normal' ? 3 : 0) : (role === 'undercover' ? 5 : 0);
    if (d > 0) {
      deltas[m.id] = d;
      await db.gameMember.update({ where: { id: m.id }, data: { score: { increment: d } } }).catch(() => undefined);
      m.score += d;
    }
  }
  // v4.9.76 有活白板 → 单独补一条播报（TA 全程没被看穿）
  const aliveBlanks = sorted.filter((m) => !out.has(m.id) && st.assignments[m.id] === 'blank');
  if (aliveBlanks.length > 0) {
    await gameSysMsg(room.id, `${aliveBlanks.map((m) => m.name).join('、')} 是白板——没拿到词装到终局，个人独赢 +6！`, gameRoomUserIds(sorted));
  }
  const ended = (await db.gameRoom.update({
    where: { id: room.id },
    data: {
      status: 'ended', stateJson: JSON.stringify(st),
      resultJson: JSON.stringify({ kind: 'undercover', winner, deltas, at: Date.now() }),
    },
  })) as GameRoomRow;
  await gameSysMsg(room.id, winner === 'civilians'
    ? '卧底被揪出来了——平民阵营胜利！（存活平民各 +3）'
    : '卧底撑到了最后——卧底胜利！（每个卧底 +5）', gameRoomUserIds(sorted));
  await broadcastRoom(ended, sorted, 'ended');
  return ended;
}

/** vote 收口 → 进 reveal：计票（平票/全员弃票 → 本轮无人出局），播报出局者身份 */
async function ucFinishVote(room: GameRoomRow, st: UcState, sorted: GameMemberRow[]): Promise<GameRoomRow> {
  const t = ucTally(st.votes);
  const outRow = t.outRowId ? sorted.find((m) => m.id === t.outRowId) ?? null : null;
  if (outRow) {
    st.outRowIds.push(outRow.id);
    st.revealOutRowId = outRow.id;
    st.revealIsUndercover = st.assignments[outRow.id] === 'undercover';
  } else {
    st.revealOutRowId = null;
    st.revealIsUndercover = null;
  }
  st.phase = 'reveal';
  st.phaseAt = Date.now();
  st.turnSeq += 1;
  const fresh = await persistUc(room, st);
  if (outRow) {
    await gameSysMsg(room.id, st.revealIsUndercover
      ? `${outRow.name} 出局——TA 是卧底！`
      : `${outRow.name} 出局——TA 不是卧底`, gameRoomUserIds(sorted));
  } else {
    await gameSysMsg(room.id, '平票（或都弃票），本轮无人出局', gameRoomUserIds(sorted));
  }
  return fresh;
}

/** 描述位推进（ucDescribe/ucTimeup 共用）：全员说完 → discuss（v4.9.71 新阶段：150s 自由
 *  讨论，描述/讨论全在聊天流里）；否则下一位。广播 state；返回新房间行 + 是否进 discuss。 */
async function ucAdvanceDescribe(room: GameRoomRow, st: UcState, sorted: GameMemberRow[]): Promise<{ fresh: GameRoomRow; toDiscuss: boolean }> {
  const alive = ucAliveOf(sorted, st);
  let toDiscuss = false;
  if (ucNextSpeaker(st, alive.map((m) => m.id))) {
    st.phase = 'discuss';
    st.votes = {};
    st.phaseAt = Date.now();
    st.turnSeq += 1;
    toDiscuss = true;
  } else {
    st.phaseAt = Date.now();
    st.turnSeq += 1;
  }
  const fresh = await persistUc(room, st);
  await broadcastRoom(fresh, undefined, 'state');
  return { fresh, toDiscuss };
}

/** v4.9.71 成员发言落游戏聊天流（描述/讨论统一进聊天——机主令「下面显示聊天记录」）：
 *  真人描述 senderId=座位行 id、AI 描述 senderId=AI 座位行 id（客户端两口径都认 isMine）。 */
async function ucPostMemberChat(room: GameRoomRow, actor: GameMemberRow, text: string, memberIds: string[]): Promise<void> {
  const convKey = gameConvKey(room.id);
  const row = await db.onlineMessage.create({
    data: {
      convType: 'game', convKey, senderId: actor.id, senderKind: actor.kind === 'ai' ? 'ai' : 'user',
      senderName: actor.name, senderAvatar: actor.avatar, kind: 'text', content: text.slice(0, GAME_TEXT_MAX),
    },
  }).catch(() => null);
  if (row) {
    pushToUsers(memberIds, 'msg', {
      id: row.id, convKey, convType: 'game', senderId: row.senderId, senderKind: row.senderKind,
      senderName: row.senderName, senderAvatar: row.senderAvatar, kind: 'text',
      content: row.content, payload: {}, recalled: false, createdAt: row.createdAt,
    });
  }
}

/** reveal 收口 → over 或下一轮 describe（ucNext 与 ucTimeup(reveal) 共用）：
 *  卧底被投出局且场上无剩余卧底 → 平民赢；存活 <3 → 按在场卧底判胜负；
 *  3 轮没揪出 → 卧底赢；否则 round+1 回 describe。内部已广播（ended 或 state）。 */
async function ucAfterReveal(room: GameRoomRow, st: UcState, sorted: GameMemberRow[]): Promise<GameRoomRow> {
  const alive = ucAliveOf(sorted, st);
  const aliveUc = alive.filter((m) => st.assignments[m.id] === 'undercover');
  if (st.revealIsUndercover === true && aliveUc.length === 0) {
    return ucEndGame(room, st, sorted, 'civilians');
  }
  if (alive.length < 3) {
    // 人太少开不了下一轮：场上还有卧底 → 卧底赢；没有 → 平民赢
    return ucEndGame(room, st, sorted, aliveUc.length > 0 ? 'undercover' : 'civilians');
  }
  if (st.round >= 3) {
    return ucEndGame(room, st, sorted, 'undercover');
  }
  const outedName = st.revealOutRowId ? sorted.find((m) => m.id === st.revealOutRowId)?.name ?? null : null;
  st.round += 1;
  ucEnterDescribe(st);
  const fresh = await persistUc(room, st);
  const first = ucAliveOf(sorted, st)[0] ?? null;
  await gameSysMsg(room.id, `第 ${st.round} 轮描述开始${outedName ? `（${outedName} 已出局）` : ''}，从 ${first?.name ?? ''} 说起`, gameRoomUserIds(sorted));
  await broadcastRoom(fresh, sorted, 'state');
  return fresh;
}

// ---------- v4.9.111 骗子酒馆服务端状态机（playing → challenge → roulette → 循环 → over） ----------

async function persistLb(room: GameRoomRow, st: LbState): Promise<GameRoomRow> {
  const stateJson = JSON.stringify(st);
  return (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson, updatedAt: new Date() } })) as GameRoomRow;
}

// ---------- v4.9.117 大富翁持久化 / 终局结算 ----------
async function persistMono(room: GameRoomRow, st: MonoState): Promise<GameRoomRow> {
  const stateJson = JSON.stringify(st);
  return (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson, updatedAt: new Date() } })) as GameRoomRow;
}

async function monoSettleIfOver(room: GameRoomRow, st: MonoState, members: GameMemberRow[]): Promise<GameRoomRow | null> {
  const winner = monoWinner(st);
  if (!winner) return null;
  const sorted = [...members].sort((a, b) => a.seat - b.seat);
  const nameOf = (id: string): string => sorted.find((m) => m.id === id)?.name ?? '';
  monoNameResolver(nameOf);
  const ranking = monoRanking(st, nameOf);
  const ended = (await db.gameRoom.update({
    where: { id: room.id },
    data: {
      status: 'ended',
      resultJson: JSON.stringify({ kind: 'monopoly', winnerRowId: winner, winnerName: nameOf(winner), ranking }),
    },
  })) as GameRoomRow;
  await broadcastRoom(ended, sorted, 'ended');
  return ended;
}

// ---------- v4.9.123 飞行棋持久化 / 终局结算 ----------
async function persistAp(room: GameRoomRow, st: ApState): Promise<GameRoomRow> {
  const stateJson = JSON.stringify(st);
  return (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson, updatedAt: new Date() } })) as GameRoomRow;
}

async function apSettleIfOver(room: GameRoomRow, st: ApState, members: GameMemberRow[]): Promise<GameRoomRow | null> {
  const winner = apWinner(st);
  if (!winner) return null;
  const sorted = [...members].sort((a, b) => a.seat - b.seat);
  const nameOf = (id: string): string => sorted.find((m) => m.id === id)?.name ?? '';
  apNameResolver(nameOf);
  const ranking = apRanking(st, nameOf);
  const ended = (await db.gameRoom.update({
    where: { id: room.id },
    data: {
      status: 'ended',
      resultJson: JSON.stringify({ kind: 'aeroplane', winnerRowId: winner, winnerName: nameOf(winner), ranking }),
    },
  })) as GameRoomRow;
  await broadcastRoom(ended, sorted, 'ended');
  return ended;
}

/** 终局收口（只剩一人）：计分（胜者 10+n·3、其余 +2）→
 *  房间 ended + 排名 + 播报 + 广播。返回 ended 房间行；没结束返回 null。 */
async function lbSettleIfOver(room: GameRoomRow, st: LbState, members: GameMemberRow[]): Promise<GameRoomRow | null> {
  if (st.phase !== 'over') return null;
  const winner = lbWinner(st);
  const sorted = [...members].sort((a, b) => a.seat - b.seat);
  const nameOf = new Map(sorted.map((m) => [m.id, m.name]));
  const ranking = lbRanking(st, (id) => nameOf.get(id) ?? '').map((r) => ({
    memberId: r.rowId, name: r.name, rank: r.rank, pulls: r.pulls, firedTotal: r.firedTotal,
    made: r.made, caught: r.caught,
  }));
  for (const m of sorted) {
    const d = m.id === winner ? 10 + sorted.length * 3 : 2;
    await db.gameMember.update({ where: { id: m.id }, data: { score: { increment: d } } }).catch(() => undefined);
    m.score += d;
  }
  const ended = (await db.gameRoom.update({
    where: { id: room.id },
    data: {
      status: 'ended', stateJson: JSON.stringify(st),
      resultJson: JSON.stringify({
        kind: 'liarbar', winnerRowId: winner,
        winnerName: winner ? nameOf.get(winner) ?? '' : '', ranking, at: Date.now(),
      }),
    },
  })) as GameRoomRow;
  await gameSysMsg(room.id, `本局结束——${winner ? `${nameOf.get(winner) ?? ''} 活到了最后！` : ''}`, gameRoomUserIds(sorted));
  await broadcastRoom(ended, sorted, 'ended');
  return ended;
}

async function gameSysMsg(roomId: string, text: string, memberIds: string[]): Promise<void> {
  const convKey = gameConvKey(roomId);
  const row = await db.onlineMessage.create({
    data: { convType: 'game', convKey, senderId: '', senderKind: 'system', senderName: '', kind: 'system', content: text.slice(0, GAME_TEXT_MAX) },
  }).catch(() => null);
  if (row) {
    pushToUsers(memberIds, 'msg', {
      id: row.id, convKey, convType: 'game', senderId: '', senderKind: 'system', senderName: '', senderAvatar: '',
      kind: 'system', content: row.content, payload: {}, recalled: false, createdAt: row.createdAt,
    });
  }
}

/** v4.9.57 机主令「邀请好友需要发送一张卡片」：往单聊会话里落一张游戏邀请卡
 *  （kind='gamecard'，点卡片 → 接受并直接进房间界面）；双方都推 SSE 即时可见。
 *  v4.9.62 机主令「我邀请的由我发出来，同意后发同意卡片」：payload 加 cardType
 *  （invite=邀请卡 / agree=同意卡）+ toName（被邀请人名，我发出的卡标题用）。 */
async function directGameCard(args: {
  fromUserId: string; fromName: string; fromAvatar: string;
  toUserId: string; toName: string; roomId: string; gameKind: string; note: string;
  cardType: 'invite' | 'agree';
}): Promise<void> {
  const gameName = gameKindName(args.gameKind);
  const convKey = directConvKey(args.fromUserId, args.toUserId);
  const row = await db.onlineMessage.create({
    data: {
      convType: 'direct', convKey,
      senderId: args.fromUserId, senderKind: 'user', senderName: args.fromName, senderAvatar: args.fromAvatar,
      kind: 'gamecard', content: (args.cardType === 'agree' ? `[${gameName}] 同意邀请，已入座` : `[${gameName}邀请] ${args.note}`).slice(0, GAME_TEXT_MAX),
      payload: JSON.stringify({
        gameKind: args.gameKind, roomId: args.roomId, roomNo: args.roomId.slice(-6).toUpperCase(),
        fromName: args.fromName, fromAvatar: args.fromAvatar, toName: args.toName,
        note: args.note, status: args.cardType === 'agree' ? 'accepted' : 'pending', cardType: args.cardType,
      }),
    },
  }).catch(() => null);
  if (row) {
    pushToUsers([args.fromUserId, args.toUserId], 'msg', {
      id: row.id, convKey, convType: 'direct', senderId: row.senderId, senderKind: 'user',
      senderName: row.senderName, senderAvatar: row.senderAvatar, kind: 'gamecard',
      content: row.content, payload: JSON.parse(row.payload), recalled: false, createdAt: row.createdAt.toISOString(),
    });
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  await sweepStaleGameRooms().catch(() => undefined);
  // v4.9.57 首页底栏入口：?scope=history 我的斗地主战绩 / ?scope=leaderboard 联机好友排行榜
  // v4.9.62 跳一跳同款：?scope=jj-history / ?scope=jj-leaderboard
  const scope = req.nextUrl.searchParams.get('scope');
  // v4.9.119 匹配陌生人「各档人数排队实时人数」：?scope=match-queues&kind=liarbar → { queues: { "3": 2, "6": 1 } }
  // （轻量：不扫僵死房，人数选择器每 5s 轮询 / 匹配浮层每 3s 轮询）
  if (scope === 'match-queues') {
    const kind = String(req.nextUrl.searchParams.get('kind') ?? '');
    if (!isGameKindId(kind)) return ok({ queues: {} });
    return ok({ queues: matchQueueCounts(kind) });
  }
  if (scope === 'history') return ok({ history: await ddzHistoryFor(user.id) });
  if (scope === 'leaderboard') return ok({ leaderboard: await ddzLeaderboardFor(user.id) });
  if (scope === 'jj-history') return ok({ history: await jjHistoryFor(user.id) });
  if (scope === 'jj-leaderboard') return ok({ leaderboard: await jjLeaderboardFor(user.id) });
  if (scope === 'gomoku-history') return ok({ history: await gmHistoryFor(user.id) });
  if (scope === 'gomoku-leaderboard') return ok({ leaderboard: await gmLeaderboardFor(user.id) });
  const room = await myActiveGameRoom(user.id);
  if (!room) return ok({ room: null });
  const members = await membersOf(room.id);
  return ok({ room: gameRoomView(room, members, user.id) });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  if (!rateAllow(`game:${user.id}`, 120, 60_000)) return fail('操作太频繁', 429);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');
  const myProfile = await ensureProfile(user.id, user.name);

  // ---------- 匹配（不需要房间） ----------
  // v4.9.118 机主令「匹配陌生人也可以选择人数，2.3.4.5.6，或者自定义人数」：body.size=目标人数
  // （大富翁/骗子酒馆/你画我猜/谁是卧底四款；缺省回落注册表 matchSize，老客户端不受影响）。
  // 队列按「游戏:人数」分组——选同样人数的才互相成局；15s 凑不满按所选人数补 AI 路人。
  if (action === 'match' || action === 'cancelMatch') {
    const kind = String(body.kind ?? '') as GameKind;
    if (!isGameKindId(kind)) return fail('游戏类型无效');
    const size = normalizeMatchSize(kind, body.size);
    const qKey = matchQueueKey(kind, size);
    if (action === 'cancelMatch') {
      // 客户端可能没带人数（或换了人数再取消）→ 我在所有队列里的条目全摘掉
      removeFromAllQueues(user.id);
      return ok();
    }
    if (await myActiveGameRoom(user.id)) return fail('你已经在游戏房间里了，先退出再来匹配');
    const q = queueSweep(qKey);
    const others = q.filter((e) => e.userId !== user.id);
    const need = Math.max(1, size - 1); // 凑满所选人数（差 1 人即成局）
    if (others.length >= need) {
      const picked = others.slice(0, need).map((e) => e.userId);
      removeFromQueue(qKey, user.id);
      for (const uid of picked) removeFromQueue(qKey, uid);
      return createMatchedRoom(kind, [user.id, ...picked], size);
    }
    // 入队 + 15s 兜底定时器（到点凑不满 → 补 AI 路人开局）
    // 换了人数重新匹配：先把我在别的队列（其它人数档）里的旧条目摘掉，避免两处同时成局
    removeFromAllQueues(user.id);
    const entry = { userId: user.id, at: Date.now(), timer: null as ReturnType<typeof setTimeout> | null };
    entry.timer = setTimeout(() => {
      try {
        void (async () => {
          const list = queueSweep(qKey).filter((e) => e.userId !== user.id);
          const present = [user.id, ...list.map((e) => e.userId)].slice(0, size);
          for (const uid of present) removeFromQueue(qKey, uid);
          if (present.length <= 1 && (await myActiveGameRoom(user.id))) return;
          await createMatchedRoom(kind, present, size);
        })();
      } catch {
        /* 定时兜底失败静默 */
      }
    }, 15_000);
    const arr = matchQueue.get(qKey) ?? [];
    arr.push(entry);
    matchQueue.set(qKey, arr);
    return ok({ queued: true, players: others.length + 1, size, max: matchSizeMax(kind) });
  }

  const roomId = String(body.roomId ?? '');
  if (action === 'create') {
    const kind = String(body.kind ?? '') as GameKind;
    if (!isGameKindId(kind)) return fail('游戏类型无效');
    if (await myActiveGameRoom(user.id)) return fail('你已经在另一个游戏房间里了');
    const room = (await db.gameRoom.create({ data: { kind, hostUserId: user.id, status: 'waiting' } })) as GameRoomRow;
    await db.gameMember.create({
      data: { roomId: room.id, userId: user.id, kind: 'user', seat: 0, name: myProfile.nickname, avatar: wxDisplayAvatar(myProfile) },
    });
    const members = await membersOf(room.id);
    return ok({ room: gameRoomView(room, members, user.id) });
  }

  // 以下动作需要房间
  const room = roomId ? ((await db.gameRoom.findUnique({ where: { id: roomId } })) as GameRoomRow | null) : null;
  if (!room) return fail('房间不存在');
  const members = await membersOf(room.id);
  const myMember = members.find((m) => m.kind === 'user' && m.userId === user.id) ?? null;
  const iAmHost = room.hostUserId === user.id;
  const memberById = (id: string): GameMemberRow | undefined => members.find((m) => m.id === id);

  // ---------- 大厅动作 ----------
  if (action === 'invite') {
    const peerId = String(body.peerId ?? '');
    if (!peerId || peerId === user.id) return fail('参数无效');
    if (!iAmHost) return fail('只有房主可以邀请');
    if (room.status !== 'waiting') return fail('游戏已开始，无法加人');
    if (members.length >= roomCap(room.kind)) return fail('房间已满');
    if (!(await areFriends(user.id, peerId))) return fail('只能邀请好友');
    if (await myActiveGameRoom(peerId)) return fail('对方已经在别的游戏房间里了');
    const peerProfile = await ensureProfile(peerId, null);
    pushToUsers([peerId], 'game', {
      kind: 'invite', roomId: room.id, gameKind: room.kind,
      from: { userId: user.id, nickname: myProfile.nickname, avatar: myProfile.avatar },
    });
    // v4.9.57 机主令「邀请好友需要发送一张卡片」：除弹窗外，在单聊里落一张可点击的游戏卡
    // （点卡片 → 自动进房间界面）；双方会话即时可见这张卡。
    // v4.9.62 机主令「我邀请的由我发出来」：邀请卡由我发出（fromMe=true 视角）。
    await directGameCard({
      fromUserId: user.id, fromName: myProfile.nickname, fromAvatar: wxDisplayAvatar(myProfile),
      toUserId: peerId, toName: peerProfile.nickname || '好友',
      roomId: room.id, gameKind: room.kind, cardType: 'invite',
      note: `来一局${gameKindName(room.kind)}吧，房间 ${room.id.slice(-6).toUpperCase()}，点这张卡直接进房间`,
    }).catch(() => undefined);
    if (!isUserOnline(peerId)) {
      const gameName = gameKindName(room.kind);
      void pushToUser(peerId, {
        title: `${myProfile.nickname} 邀你玩${gameName}`,
        icon: myProfile.avatar.startsWith('data:image/') ? myProfile.avatar : undefined,
        url: '/',
      }, ['点击进入游戏一起玩']);
    }
    void peerProfile;
    return ok();
  }

  if (action === 'addAi') {
    if (!iAmHost) return fail('只有房主可以添加 AI');
    if (room.status !== 'waiting') return fail('游戏已开始');
    if (members.length >= roomCap(room.kind)) return fail('房间已满');
    const member = (body.member ?? {}) as Record<string, unknown>;
    const name = String(member.name ?? 'AI').slice(0, 20);
    const snapshot = JSON.stringify({
      gender: member.gender ?? null, age: member.age ?? null, region: member.region ?? null,
      occupation: member.occupation ?? null, persona: member.persona ?? null,
      background: member.background ?? null, expressStyle: member.expressStyle ?? null,
      customRules: member.customRules ?? null, relation: member.relation ?? null,
      nickname: member.nickname ?? null,
    }).slice(0, 4000);
    const row = await db.gameMember.create({
      data: {
        roomId: room.id, userId: user.id, kind: 'ai',
        seat: Math.max(0, ...members.map((m) => m.seat)) + 1,
        name, avatar: String(member.avatar ?? '').slice(0, 400_000),
        charSnapshot: snapshot, ownerUserId: user.id,
        localCharId: String(member.localCharId ?? '') || null,
      },
    });
    const fresh = (await db.gameRoom.findUniqueOrThrow({ where: { id: room.id } })) as GameRoomRow;
    const list = await membersOf(room.id);
    await broadcastRoom(fresh, list, 'state');
    return ok({ room: gameRoomView(fresh, list, user.id), memberRowId: row.id });
  }

  if (action === 'removeMember') {
    const memberRowId = String(body.memberRowId ?? '');
    const target = memberById(memberRowId);
    if (!target) return fail('成员不存在');
    if (!iAmHost && !(target.kind === 'user' && target.userId === user.id)) return fail('无权移除');
    await db.gameMember.delete({ where: { id: memberRowId } });
    const fresh = (await db.gameRoom.findUniqueOrThrow({ where: { id: room.id } })) as GameRoomRow;
    await broadcastRoom(fresh, undefined, 'state');
    return ok();
  }

  if (action === 'accept') {
    if (room.status !== 'waiting') return fail('游戏已开始，无法加入');
    if (myMember) return ok({ room: gameRoomView(room, members, user.id) });
    if (members.length >= roomCap(room.kind)) return fail('房间已满');
    await db.gameMember.create({
      data: { roomId: room.id, userId: user.id, kind: 'user', seat: Math.max(0, ...members.map((m) => m.seat)) + 1, name: myProfile.nickname, avatar: wxDisplayAvatar(myProfile) },
    });
    const list = await membersOf(room.id);
    await gameSysMsg(room.id, `${myProfile.nickname} 加入了房间`, gameRoomUserIds(list));
    // v4.9.57 机主令「AI 接受也需要发送一张卡片」（联机侧）：好友接受邀请 → 给房主单聊里
    // 回一张卡（点卡片 → 直接进房间界面继续开局）；v4.9.62 定型为「同意卡」
    // （cardType='agree'，由接受方发出 = 机主令「同意以后发一个同意卡片」）。
    if (room.hostUserId && room.hostUserId !== user.id) {
      const hostProfile = await ensureProfile(room.hostUserId, null);
      await directGameCard({
        fromUserId: user.id, fromName: myProfile.nickname, fromAvatar: wxDisplayAvatar(myProfile),
        toUserId: room.hostUserId, toName: hostProfile.nickname || '房主',
        roomId: room.id, gameKind: room.kind, cardType: 'agree',
        note: `${myProfile.nickname} 接受了你的邀请已就座，点这张卡回房间开局`,
      }).catch(() => undefined);
    }
    await broadcastRoom(room, list, 'state');
    return ok({ room: gameRoomView(room, list, user.id) });
  }

  if (action === 'decline') return ok();

  // ---------- v4.9.71 谁是卧底大厅配置（机主令「可以设置平民卧底白板多少个」+「选词配置可以随机也可以自定义」） ----------
  if (action === 'ucConfig') {
    if (room.kind !== 'undercover') return fail('状态不对');
    if (!iAmHost) return fail('只有房主可以配置');
    if (room.status !== 'waiting') return fail('开局后不能改配置啦');
    const civilians = Math.max(1, Math.min(12, Math.round(Number(body.civilians ?? 3))));
    const undercover = Math.max(1, Math.min(4, Math.round(Number(body.undercover ?? 1))));
    const blanks = Math.max(0, Math.min(2, Math.round(Number(body.blanks ?? 0))));
    if (civilians + undercover + blanks < 3) return fail('至少要凑够 3 个人');
    if (civilians < 2) return fail('平民至少要 2 个');
    const wordA = String(body.wordA ?? '').trim().slice(0, 12);
    const wordB = String(body.wordB ?? '').trim().slice(0, 12);
    // v4.9.74 机主令「选词配置是你写几个词语，然后随机词语」：自定义改成写词池，
    //  每局从池里随机抽两个不同的当词对（老的自定义词对 wordA/wordB 兼容旧房态）
    const wordPool = String(body.wordPool ?? '').slice(0, 600);
    const custom = body.custom === true;
    if (custom && parseUcWordPool(wordPool).length < 2) return fail('词池至少要写 2 个不同的词（空格或逗号隔开）');
    const fresh = (await db.gameRoom.update({
      where: { id: room.id },
      data: {
        stateJson: JSON.stringify({ ucCfg: { civilians, undercover, blanks }, wordA: '', wordB: '', wordPool: custom ? wordPool : '' }),
        updatedAt: new Date(),
      },
    })) as GameRoomRow;
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, members, user.id) });
  }

  /** v4.9.71 匹配补位（机主令「邀请好友可以邀请一个人，然后匹配陌生人」）：
   *  按大厅配置的总人数拉 AI 路人上桌（没配置时默认 4 人）。邀 1 位好友 + 匹配补满即成局。 */
  if (action === 'ucFill') {
    if (room.kind !== 'undercover') return fail('状态不对');
    if (!iAmHost) return fail('只有房主可以匹配补位');
    if (room.status !== 'waiting') return fail('开局后不能补位啦');
    const prev = safeParse<{ ucCfg?: { civilians: number; undercover: number; blanks: number } } | null>(room.stateJson, null);
    const cfg = prev?.ucCfg ?? null;
    const total = cfg ? Math.max(3, cfg.civilians + cfg.undercover + cfg.blanks) : gameKindMatchSize('undercover');
    let list = members;
    const usedNames = new Set(list.map((m) => m.name));
    while (list.length < total && list.length < roomCap(room.kind)) {
      const ai = strangerAiMember([user.id], usedNames, room.kind);
      await db.gameMember.create({
        data: {
          roomId: room.id, userId: user.id, kind: 'ai', seat: Math.max(0, ...list.map((m) => m.seat)) + 1,
          name: String(ai.name), avatar: '', charSnapshot: String(ai.snapshot),
          ownerUserId: user.id, localCharId: null,
        },
      }).catch(() => undefined);
      list = await membersOf(room.id);
    }
    const fresh = (await db.gameRoom.findUniqueOrThrow({ where: { id: room.id } })) as GameRoomRow;
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, list, user.id), filled: Math.max(0, list.length - members.length) });
  }

  // ---------- 开局 ----------
  if (action === 'start' || action === 'restart') {
    // v4.9.61 机主令「本局结果弹窗再来一局」：restart（已结束的房再来一局）放开给任意在座成员——
    // 以前只有房主能点，非房主点了只会弹错误；start（首次开局）仍限房主。
    if (action === 'start' && !iAmHost) return fail('只有房主可以开局');
    if (action === 'start' && room.status !== 'waiting') return fail('已经开局了');
    if (action === 'restart' && room.status !== 'ended') return fail('本局还没结束');
    if (action === 'restart' && !myMember) return fail('你不在房间里');
    let list = await membersOf(room.id);
    if (list.length === 0) return fail('房间里没人');
    const seed = `g${room.id}-${Date.now().toString(36)}`;
    const patch: Record<string, unknown> = { seed, status: 'playing', updatedAt: new Date(), resultJson: '{}' };
    if (room.kind === 'ddz') {
      // v4.9.49 邀请人不够自动补位：不满 3 人时静默拉 AI 路人上桌再开局（机主令「不用什么提示」）
      const usedNames = new Set(list.map((m) => m.name));
      while (list.length < 3) {
        const ai = strangerAiMember([user.id], usedNames, room.kind);
        await db.gameMember.create({
          data: {
            roomId: room.id, userId: user.id, kind: 'ai', seat: Math.max(0, ...list.map((m) => m.seat)) + 1,
            name: String(ai.name), avatar: '', charSnapshot: String(ai.snapshot),
            ownerUserId: user.id, localCharId: null,
          },
        }).catch(() => undefined);
        list = await membersOf(room.id);
      }
      const sorted = [...list].sort((a, b) => a.seat - b.seat);
      const st = initDdz(seed, sorted.map((m) => m.id), sorted.map((m) => m.name));
      patch.stateJson = JSON.stringify(st);
    } else if (room.kind === 'gomoku') {
      // v4.9.65 五子棋：不满 2 人静默补 AI 路人；座位 0 执黑先行
      const usedNames = new Set(list.map((m) => m.name));
      while (list.length < 2) {
        const ai = strangerAiMember([user.id], usedNames, room.kind);
        await db.gameMember.create({
          data: {
            roomId: room.id, userId: user.id, kind: 'ai', seat: Math.max(0, ...list.map((m) => m.seat)) + 1,
            name: String(ai.name), avatar: '', charSnapshot: String(ai.snapshot),
            ownerUserId: user.id, localCharId: null,
          },
        }).catch(() => undefined);
        list = await membersOf(room.id);
      }
      patch.stateJson = JSON.stringify(initGomoku());
    } else if (room.kind === 'drawguess') {
      // v4.9.66 你画我猜：≥2 人即可开（情侣双人局/带 AI 都行，不强制补位）；
      // 等待房预先存的自定义词库一并带进对局
      if (list.length < 2) return fail('至少要 2 个人才能开始（可以邀好友或添加 AI）');
      const preBank = safeParse<{ customWords?: string[] } | null>(room.stateJson, null);
      patch.stateJson = JSON.stringify(initDgState(Array.isArray(preBank?.customWords) ? preBank!.customWords! : []));
    } else if (room.kind === 'undercover') {
      // v4.9.70 谁是卧底：≥3 人开局；v4.9.71 大厅配置（平民/卧底/白板人数 + 随机/自定义
      // 词对）——等待房 stateJson 存 {ucCfg,wordA,wordB}；再来一局从上一局 UcState.ucCfg 续用
      // v4.9.73 机主令「点击开局自动匹配陌生人」：不满配置总人数（至少 3 人）静默拉 AI
      // 路人补满再开局——大厅「匹配陌生人 · AI 补满」按钮退役，开局一步到位
      const prev = safeParse<Record<string, unknown> | null>(room.stateJson, null);
      const cfgRaw = (prev?.ucCfg ?? null) as { civilians: number; undercover: number; blanks: number } | null;
      // 没存过配置（房主没动过步进）→ 按大厅默认 3 平民+1 卧底=4 人补满（与界面显示一致）
      // （匹配成局写进 ucCfg 的配置照它补满——v4.9.119 起匹配最低 3 人，口径与大厅 ucConfig 一致）
      const ucTotal = cfgRaw ? Math.max(3, cfgRaw.civilians + cfgRaw.undercover + cfgRaw.blanks) : 4;
      const usedNames = new Set(list.map((m) => m.name));
      while (list.length < Math.min(ucTotal, roomCap(room.kind))) {
        const ai = strangerAiMember([user.id], usedNames, room.kind);
        await db.gameMember.create({
          data: {
            roomId: room.id, userId: user.id, kind: 'ai', seat: Math.max(0, ...list.map((m) => m.seat)) + 1,
            name: String(ai.name), avatar: '', charSnapshot: String(ai.snapshot),
            ownerUserId: user.id, localCharId: null,
          },
        }).catch(() => undefined);
        list = await membersOf(room.id);
      }
      if (list.length < 3) return fail('至少要 3 个人才能开始（可以邀好友）');
      const sorted = [...list].sort((a, b) => a.seat - b.seat);
      const st = initUcState();
      // v4.9.74 机主令「写几个词，每局随机抽两个」：优先词池随机抽对；老词对兼容；都沒有走随机词库
      const poolRaw = String(prev?.wordPool ?? '');
      const poolPair = poolRaw ? ucPairFromPool(poolRaw) : null;
      const cp = prev?.customPair as { a?: string; b?: string } | null | undefined;
      const customPair = poolPair
        ? poolPair
        : cp && cp.a && cp.b
          ? { a: String(cp.a).slice(0, 12), b: String(cp.b).slice(0, 12) }
          : prev?.wordA && prev?.wordB
            ? { a: String(prev.wordA).slice(0, 12), b: String(prev.wordB).slice(0, 12) }
            : null;
      ucDeal(st, sorted.map((m) => m.id), { undercover: cfgRaw?.undercover, blanks: cfgRaw?.blanks, customPair });
      st.ucCfg = cfgRaw;
      st.wordPool = poolRaw;
      patch.stateJson = JSON.stringify(st);
    } else if (room.kind === 'wordcards') {
      // v4.9.107 词卡组句联机：≥2 人开局；座位顺序轮流拼句，全员实时投票；
      // 总轮数 = 人数 × 2（每人拼两次）轮满结算
      // v4.9.111 机主令「词卡联机 AI补位」：房主孤家寡人时静默拉陌生人 AI 补到 3 位
      // （投票才有对手和票数）；已有 2 位真人同桌就不掺 AI。
      if (list.length < 2) {
        const usedNames = new Set(list.map((m) => m.name));
        while (list.length < 3) {
          const ai = strangerAiMember([user.id], usedNames, room.kind);
          await db.gameMember.create({
            data: {
              roomId: room.id, userId: user.id, kind: 'ai', seat: Math.max(0, ...list.map((m) => m.seat)) + 1,
              name: String(ai.name), avatar: '', charSnapshot: String(ai.snapshot),
              ownerUserId: user.id, localCharId: null,
            },
          }).catch(() => undefined);
          list = await membersOf(room.id);
        }
      }
      if (list.length < 2) return fail('至少要 2 个人才能开始（可以邀好友）');
      const sorted = [...list].sort((a, b) => a.seat - b.seat);
      const deal = wcServerDeal();
      const turnOrder = sorted.map((m) => m.id);
      patch.stateJson = JSON.stringify({
        round: 1,
        totalTurns: turnOrder.length * 2,
        builderRowId: turnOrder[0],
        turnOrder,
        hand: deal.hand,
        targetIds: deal.hand.filter((c) => c.type === 'word').length >= 4 && Math.random() < 0.5
          ? deal.hand.filter((c) => c.type === 'word').slice(0, 1 + Math.round(Math.random())).map((c) => c.id)
          : [],
        targets: deal.targets,
        stage: 'building',
        sentence: '',
        votes: {},
        scores: Object.fromEntries(turnOrder.map((id) => [id, 0])),
        made: [],
        phaseAt: Date.now(),
        turnSeq: 1,
      } as WcStateLite);
      } else if (room.kind === 'liarbar' || room.kind === 'monopoly' || room.kind === 'aeroplane') {
        // v4.9.119 机主令「联机房开始对局没按所选人数补 AI：人数选 6 一个人建房点开局仍只补到 3 人，
        // 应改成按 N 人桌补满」：房主带 size（人数选择器的值）开局 → 不满 N 人就补陌生人 AI（真人多少都补）；
        // 没带 size（老客户端 / 好友房）照旧只在一人时补到 3 位（两位真人好友同桌不掺 AI）。
        // - 骗子酒馆 v3（机主令「按新规则全面重做」）：每人 5 张牌，指定牌 J/Q/K 随机 + Joker 万能，
        //   扣 1-3 张出，质疑翻牌判错开枪（每人一把左轮 6 膛 1 弹），中弹出局活到最后赢。
        // - 大富翁：每人 1500 起步，掷双骰买地收租建房，付不起自动卖房抵押、仍不足破产离场。
        const pickedSize = body.size == null ? null : normalizeMatchSize(room.kind, body.size);
        const fillTo = pickedSize ?? 3;
        const needFill = pickedSize != null ? list.length < pickedSize : list.length < 2;
        if (needFill) {
          const usedNames = new Set(list.map((m) => m.name));
          while (list.length < fillTo && list.length < roomCap(room.kind)) {
            const ai = strangerAiMember([user.id], usedNames, room.kind);
            await db.gameMember.create({
              data: {
                roomId: room.id, userId: user.id, kind: 'ai', seat: Math.max(0, ...list.map((m) => m.seat)) + 1,
                name: String(ai.name), avatar: '', charSnapshot: String(ai.snapshot),
                ownerUserId: user.id, localCharId: null,
              },
            }).catch(() => undefined);
            list = await membersOf(room.id);
          }
        }
        if (list.length < 2) return fail('至少要 2 个人才能开局（可拉 AI 牌友或匹配补位）');
        const sorted = [...list].sort((a, b) => a.seat - b.seat);
        if (room.kind === 'liarbar') {
          patch.stateJson = JSON.stringify(lbInit(sorted.map((m) => m.id)));
        } else if (room.kind === 'aeroplane') {
          apNameResolver((id) => sorted.find((m) => m.id === id)?.name ?? id);
          patch.stateJson = JSON.stringify(apInit(sorted.map((m) => m.id)));
        } else {
          monoNameResolver((id) => sorted.find((m) => m.id === id)?.name ?? id);
          patch.stateJson = JSON.stringify(monoInit(sorted.map((m) => m.id)));
        }
      } else {
      // v4.9.60 跳一跳改回合制（机主令全清单）：开局初始化回合态——全员站 0 号格，
      // 座位 0 先跳；每人跳一格换下家，出局者观战，全员出局结算
      const sorted = [...list].sort((a, b) => a.seat - b.seat);
      patch.stateJson = JSON.stringify({
        turnRowId: sorted[0]?.id ?? '',
        phaseAt: Date.now(),
        players: sorted.map((m) => ({ rowId: m.id, blockIdx: 0, score: 0, dead: false })),
      });
      for (const m of list) await db.gameMember.update({ where: { id: m.id }, data: { score: 0, finished: false } }).catch(() => undefined);
    }
    const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: patch })) as GameRoomRow;
    const finalMembers = await membersOf(room.id);
    const startMsg = room.kind === 'ddz'
      ? '游戏开始：发牌 → 叫地主 → 抢地主 → 加倍 → 出牌'
      : room.kind === 'gomoku'
        ? '五子棋开始：座位在前者执黑先行，任意方向连五获胜'
        : room.kind === 'drawguess'
          ? '你画我猜开始：先选「想画」还是「想猜」，都选猜就摇骰子定画者'
          : room.kind === 'undercover'
            ? '谁是卧底开始：每人一个词 → 轮流描述（150 秒）→ 自由讨论（150 秒）→ 投票揪出卧底'
          : room.kind === 'wordcards'
            ? '词卡组句开始：轮流用字牌拼一句话，同桌实时投票，过半得分'
          : room.kind === 'liarbar'
            ? '骗子酒馆开始：每人 5 张牌，扣 1-3 张声称都是指定牌——不信就质疑翻牌，判错的朝自己开一枪！'
          : room.kind === 'monopoly'
            ? '大富翁开始：每人 1500 起步——掷双骰买地收租建房，付不起自动卖房抵押，撑到让对手全部破产！'
            : room.kind === 'aeroplane'
              ? '飞行棋开始：每人 4 架飞机，掷 6 起飞——落在同色格跳跃、虚线格飞行、撞子回基地，先把 4 架送到中心获胜！'
            : '跳一跳开始：轮流跳跃，跳完一格换下家';
    await gameSysMsg(room.id, startMsg, gameRoomUserIds(finalMembers));
    await broadcastRoom(fresh, finalMembers, 'started');
    return ok({ room: gameRoomView(fresh, finalMembers, user.id) });
  }

  // ---------- v4.9.107 词卡组句联机行动（出牌 / 投票 → 自动计票轮转） ----------
  // v4.9.111 机主令「词卡联机 AI 补位」：两动作都带 memberRowId 代跑口径（本人座位
  // 或我拥有的 AI 座位——AI 归属人浏览器按人设拼句/投票后代交）
  if (action === 'wcSubmit' || action === 'wcVote' || action === 'wcTimeup') {
    if (room.kind !== 'wordcards' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<WcStateLite>(room.stateJson, null as unknown as WcStateLite);
    if (!st) return fail('房间状态异常');

    // ---------- v4.9.114 词卡回合看门狗（谁都能点，服务端验 phaseAt 权威判定）：
    //  building 60s 没拼 → 系统代拼一句（目标字优先+补齐，保底可提交）；
    //  voting 30s 没投完 → 没投的算弃权（按既定口径算赞成）→ 直接计票轮转。 ----------
    if (action === 'wcTimeup') {
      const limit = st.stage === 'voting' ? 30 : 60;
      const baseAt = (st as { phaseAt?: number }).phaseAt ?? room.updatedAt.getTime();
      if (Date.now() - baseAt < limit * 1000 - 1500) return fail('还没到时间');
      const listNow = await membersOf(room.id);
      if (st.stage === 'building') {
        // 系统代拼：目标字必含 + 补到 3 张（服务端按 id 重组）
        const wordIds = st.hand.filter((c) => c.type === 'word').map((c) => c.id);
        const ids: string[] = [...st.targetIds];
        for (const id of wordIds) {
          if (ids.length >= 3) break;
          if (!ids.includes(id)) ids.push(id);
        }
        if (ids.filter((id) => st.hand.find((c) => c.id === id)?.type === 'word').length < 2) return fail('牌不够');
        const pool = [...st.hand];
        const picked: typeof st.hand = [];
        for (const id of ids) {
          const i = pool.findIndex((c) => c.id === id);
          if (i >= 0) picked.push(pool.splice(i, 1)[0]);
        }
        const han = picked.map((c) => c.ch).join('').replace(/[^一-龥]/g, '');
        if (han.length < 2) return fail('牌不够');
        st.sentence = picked.map((c) => c.ch).join('');
        st.stage = 'voting';
        st.votes = {};
        (st as { phaseAt?: number }).phaseAt = Date.now();
        (st as { turnSeq?: number }).turnSeq = ((st as { turnSeq?: number }).turnSeq ?? 0) + 1;
        const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
        await gameSysMsg(room.id, `${memberNameOf(listNow, st.builderRowId)} 拼句超时，系统替 TA 扣了牌——开始投票`, gameRoomUserIds(listNow));
        await broadcastRoom(fresh, listNow, 'state');
        return ok({ timeout: true, room: gameRoomView(fresh, listNow, user.id) });
      }
      // voting 超时：没投的算弃权（赞成）
      for (const m of listNow) {
        if (m.id !== st.builderRowId && typeof st.votes[m.id] !== 'boolean') st.votes[m.id] = true;
      }
      const fresh = await persistWcAndAdvance(room, st, listNow, user.id);
      if (fresh.ended) {
        await gameSysMsg(room.id, '投票超时——没投的算赞成，本局收场', gameRoomUserIds(listNow));
        return ok({ timeout: true, ended: true, room: gameRoomView(fresh.room, listNow, user.id) });
      }
      await gameSysMsg(room.id, '投票超时——没投的算赞成，计票轮转', gameRoomUserIds(listNow));
      return ok({ timeout: true, room: gameRoomView(fresh.room, listNow, user.id) });
    }
    const memberRowId = String(body.memberRowId ?? myMember?.id ?? '');
    const actor = memberById(memberRowId);
    if (!actor) return fail('成员不存在');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的座位', 403);
    if (action === 'wcSubmit') {
      if (st.stage !== 'building') return fail('不在拼句阶段');
      if (st.builderRowId !== actor.id) return fail('还没轮到你');
      const ids = Array.isArray(body.cards) ? (body.cards as string[]).map(String).slice(0, 12) : [];
      if (ids.filter((x) => st.hand.some((c) => c.id === x && c.type === 'word')).length < 2) return fail('至少用两个汉字');
      // 服务器按 id 重组句子（不信任客户端文本）
      const pool = [...st.hand];
      const picked: typeof st.hand = [];
      for (const id of ids) {
        const i = pool.findIndex((c) => c.id === id);
        if (i >= 0) picked.push(pool.splice(i, 1)[0]);
      }
      if (picked.filter((c) => c.type === 'word').length < 2) return fail('至少用两个汉字');
      // 目标字必须全部用上
      const han = picked.map((c) => c.ch).join('').replace(/[^一-龥]/g, '');
      for (const tid of st.targetIds) {
        const c = st.hand.find((x) => x.id === tid);
        if (c && !han.includes(c.ch)) return fail('本回合目标字还没用上');
      }
      st.sentence = picked.map((c) => c.ch).join('');
      st.stage = 'voting';
      st.votes = {};
      (st as { phaseAt?: number }).phaseAt = Date.now();
      (st as { turnSeq?: number }).turnSeq = ((st as { turnSeq?: number }).turnSeq ?? 0) + 1;
      const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
      const listNow = await membersOf(room.id);
      await broadcastRoom(fresh, listNow, 'state');
      return ok({ room: gameRoomView(fresh, listNow, user.id) });
    }
    // wcVote：非 builder 的在座成员投票；全员投完自动计票轮转（memberRowId=AI 归属人代投）
    if (st.stage !== 'voting') return fail('不在投票阶段');
    if (st.builderRowId === actor.id) return fail('拼句的人不能投票');
    const agree = body.agree === true;
    st.votes[actor.id] = agree;
    const listNow = await membersOf(room.id);
    const voters = listNow.filter((m) => m.id !== st.builderRowId);
    const allVoted = voters.every((m) => typeof st.votes[m.id] === 'boolean');
    if (!allVoted) {
      const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
      await broadcastRoom(fresh, listNow, 'state');
      return ok({ room: gameRoomView(fresh, listNow, user.id) });
    }
    // 计票轮转（wcVote 收口 / wcTimeup 弃权收口共用）
    const r = await persistWcAndAdvance(room, st, listNow, user.id);
    return ok({ room: gameRoomView(r.room, listNow, user.id) });
  }

  /** 成员行 id → 名字（小工具） */
function memberNameOf(list: GameMemberRow[], id: string): string {
  return list.find((m) => m.id === id)?.name ?? '牌友';
}

/** v4.9.114 词卡计票轮转（wcVote 收口 / wcTimeup 弃权收口共用）：
 *  赞成>反对=通过得分 → 轮满结算 / 否则发下一轮（builder 按 turnOrder 轮转）。 */
async function persistWcAndAdvance(
  room: GameRoomRow, st: WcStateLite, listNow: GameMemberRow[], forUserId: string,
): Promise<{ room: GameRoomRow; ended: boolean }> {
  let approve = 0;
  let reject = 0;
  for (const v of Object.values(st.votes)) { if (v) approve += 1; else reject += 1; }
  const nameMap = new Map(listNow.map((m) => [m.id, m.name]));
  if (approve > reject) {
    const gain = wcServerScore(st.sentence, st.hand, st.targetIds);
    st.scores[st.builderRowId] = (st.scores[st.builderRowId] ?? 0) + gain;
    st.made.push({ text: st.sentence, byName: nameMap.get(st.builderRowId) ?? '牌友', gain });
  }
  if (st.round >= st.totalTurns) {
    const sortedEnd = [...listNow].sort((a, b) => a.seat - b.seat);
    const ranking = sortedEnd
      .map((m) => ({ memberId: m.id, name: m.name, score: st.scores[m.id] ?? 0 }))
      .sort((a, b) => b.score - a.score)
      .map((x, i) => ({ ...x, rank: i + 1 }));
    st.stage = 'building';
    st.sentence = '';
    const ended = (await db.gameRoom.update({
      where: { id: room.id },
      data: { status: 'ended', stateJson: JSON.stringify(st), resultJson: JSON.stringify({ ranking, made: st.made, at: Date.now() }) },
    })) as GameRoomRow;
    await gameSysMsg(room.id, `词卡组句结束，第一名 ${ranking[0]?.name ?? ''}（${ranking[0]?.score ?? 0} 分）`, gameRoomUserIds(sortedEnd));
    await broadcastRoom(ended, sortedEnd, 'ended');
    return { room: ended, ended: true };
  }
  const nextIdx = st.round % st.turnOrder.length;
  const deal = wcServerDeal();
  st.round += 1;
  st.builderRowId = st.turnOrder[nextIdx];
  const wordIds = deal.hand.filter((c) => c.type === 'word').map((c) => c.id);
  st.hand = deal.hand;
  st.targets = deal.targets;
  st.targetIds = wordIds.length >= 4 && Math.random() < 0.5 ? wordIds.slice(0, 1 + Math.round(Math.random())) : [];
  st.stage = 'building';
  st.sentence = '';
  st.votes = {};
  (st as { phaseAt?: number }).phaseAt = Date.now();
  (st as { turnSeq?: number }).turnSeq = ((st as { turnSeq?: number }).turnSeq ?? 0) + 1;
  const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
  await broadcastRoom(fresh, listNow, 'state');
  return { room: fresh, ended: false };
}

// ---------- v4.9.113 骗子酒馆行动（扣牌 / 质疑 / 过 / 开枪 / 看门狗） ----------
  if (action === 'lbPlay' || action === 'lbChallenge' || action === 'lbPass' || action === 'lbPull' || action === 'lbTimeup') {
    if (room.kind !== 'liarbar' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<LbState>(room.stateJson, null as unknown as LbState);
    if (!st || !Array.isArray(st.order)) return fail('对局状态损坏');
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    const nameOf = new Map(sorted.map((m) => [m.id, m.name]));
    const memberIds = gameRoomUserIds(sorted);

    // 看门狗：谁都能点，服务端验 phaseAt（超时代出/代过/代开枪）
    if (action === 'lbTimeup') {
      const limit = LB_PHASE_SECONDS[st.phase] ?? 60;
      if (Date.now() - st.phaseAt < limit * 1000 - 1500) return fail('还没到时间');
      const moved = lbAutoMove(st);
      if (!moved) return fail('这个阶段不用计时');
      const fresh = await persistLb(room, st);
      const ended = await lbSettleIfOver(room, st, sorted);
      if (!ended) await gameSysMsg(room.id, moved.sys, memberIds);
      await broadcastRoom(ended ?? fresh, sorted, ended ? 'ended' : 'state');
      return ok({ timeout: true, room: gameRoomView(ended ?? fresh, sorted, user.id) });
    }

    const memberRowId = String(body.memberRowId ?? myMember?.id ?? '');
    const actor = memberById(memberRowId);
    if (!actor) return fail('成员不存在');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的座位', 403);

    if (action === 'lbPlay') {
      const raw = Array.isArray(body.cards) ? body.cards : [];
      const cards = raw.map((c) => (c === 'J' || c === 'Q' || c === 'K' || c === 'R' ? c : null)).filter((c): c is 'J' | 'Q' | 'K' | 'R' => !!c);
      if (cards.length !== raw.length || cards.length < 1 || cards.length > 3) return fail('一次扣 1-3 张牌（J/Q/K/王）');
      const r = lbPlay(st, actor.id, cards);
      if (!r.ok) return fail(r.err);
      const fresh = await persistLb(room, st);
      const next = nameOf.get(st.turnRowId) ?? '';
      await gameSysMsg(room.id, `${actor.name} 扣着打了 ${cards.length} 张牌（声称都是 ${st.claim === 'R' ? '王' : st.claim}）——${next} 可以质疑或出牌`, memberIds);
      await broadcastRoom(fresh, sorted, 'state');
      return ok({ room: gameRoomView(fresh, sorted, user.id) });
    }

    if (action === 'lbPass') {
      const r = lbPass(st, actor.id);
      if (!r.ok) return fail(r.err);
      const fresh = await persistLb(room, st);
      await gameSysMsg(room.id, r.sys ?? `${actor.name} 过了`, memberIds);
      await broadcastRoom(fresh, sorted, 'state');
      return ok({ room: gameRoomView(fresh, sorted, user.id) });
    }

    if (action === 'lbChallenge') {
      const r = lbChallenge(st, actor.id);
      if (!r.ok) return fail(r.err);
      const reveal = st.reveal;
      const revealText = reveal
        ? `翻牌：${reveal.cards.map((c) => (c === 'R' ? '王' : c)).join(' ')}（指定牌 ${reveal.claim}）——${reveal.lied ? '有假牌！' : '全是真牌！'}${nameOf.get(reveal.loserRowId) ?? ''} 朝自己开一枪`
        : '';
      const fresh = await persistLb(room, st);
      await gameSysMsg(room.id, [r.sys, revealText].filter(Boolean).join('；'), memberIds);
      await broadcastRoom(fresh, sorted, 'state');
      return ok({ room: gameRoomView(fresh, sorted, user.id) });
    }

    // lbPull：判错者朝自己开一枪（本人或 AI 归属人代按）
    const r = lbPull(st, actor.id);
    if (!r.ok) return fail(r.err);
    const fresh = await persistLb(room, st);
    const ended = await lbSettleIfOver(room, st, sorted);
    await gameSysMsg(room.id, `${actor.name}：${r.sys}`, memberIds);
    await broadcastRoom(ended ?? fresh, sorted, ended ? 'ended' : 'state');
    return ok({ fired: r.fired, room: gameRoomView(ended ?? fresh, sorted, user.id) });
  }

  // ---------- v4.9.117 大富翁行动（掷骰 / 买地 / 建房 / 出狱 / 看门狗） ----------
  // v4.9.121 加：抵押 / 赎回 / 发起交易 / 答复交易 / 收回交易
  if (action === 'monoRoll' || action === 'monoBuy' || action === 'monoBuild' || action === 'monoJail' || action === 'monoTimeup'
    || action === 'monoMortgage' || action === 'monoUnmortgage' || action === 'monoTrade' || action === 'monoTradeAnswer' || action === 'monoTradeCancel') {
    if (room.kind !== 'monopoly' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<MonoState>(room.stateJson, null as unknown as MonoState);
    if (!st || !Array.isArray(st.order)) return fail('对局状态损坏');
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    monoNameResolver((id) => sorted.find((m) => m.id === id)?.name ?? id);
    const memberIds = gameRoomUserIds(sorted);

    // 看门狗：谁都能点，服务端验 phaseAt（超时代掷 / 代不买地）
    if (action === 'monoTimeup') {
      const limit = MONO_PHASE_SECONDS[st.phase] ?? 45;
      if (Date.now() - st.phaseAt < limit * 1000 - 1500) return fail('还没到时间');
      const moved = monoAutoMove(st);
      if (!moved) return fail('这个阶段不用计时');
      monoAutoAdvance(st);
      const fresh = await persistMono(room, st);
      const ended = await monoSettleIfOver(room, st, sorted);
      if (!ended) await gameSysMsg(room.id, moved.sys, memberIds);
      await broadcastRoom(ended ?? fresh, sorted, ended ? 'ended' : 'state');
      return ok({ timeout: true, room: gameRoomView(ended ?? fresh, sorted, user.id) });
    }

    const memberRowId = String(body.memberRowId ?? myMember?.id ?? '');
    const actor = memberById(memberRowId);
    if (!actor) return fail('成员不存在');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的座位', 403);

    let sysMsg = '';
    if (action === 'monoRoll') {
      const r = monoRoll(st, actor.id);
      if (!r.ok) return fail(r.err);
      sysMsg = `${actor.name}：${r.sys}`;
      monoAutoAdvance(st); // 掷完无双骰/出局 → 自动收尾下家；双骰/买地待决由本人继续
    } else if (action === 'monoBuy') {
      const want = body.want !== false && body.want !== 'no';
      const r = monoBuy(st, actor.id, want);
      if (!r.ok) return fail(r.err);
      sysMsg = st.lastEvent;
      monoAutoAdvance(st);
    } else if (action === 'monoBuild') {
      const tile = Number(body.tile ?? -1);
      const r = monoBuild(st, actor.id, tile);
      if (!r.ok) return fail(r.err);
      sysMsg = st.lastEvent;
    } else if (action === 'monoJail') {
      const how = body.how === 'card' ? 'card' : 'pay';
      const r = monoLeaveJail(st, actor.id, how);
      if (!r.ok) return fail(r.err);
      sysMsg = st.lastEvent;
    } else if (action === 'monoMortgage' || action === 'monoUnmortgage') {
      const tile = Number(body.tile ?? -1);
      const r = action === 'monoMortgage' ? monoMortgage(st, actor.id, tile) : monoUnmortgage(st, actor.id, tile);
      if (!r.ok) return fail(r.err);
      sysMsg = st.lastEvent;
    } else if (action === 'monoTrade') {
      // to=对方成员行 id；give=发起人给出（cash/tiles），get=要对方的
      const to = String(body.to ?? '');
      if (!memberById(to)) return fail('对方不在桌上');
      const r = monoTradePropose(st, actor.id, to,
        { cash: Number(body.giveCash ?? 0), tiles: Array.isArray(body.giveTiles) ? body.giveTiles.map(Number) : [] },
        { cash: Number(body.getCash ?? 0), tiles: Array.isArray(body.getTiles) ? body.getTiles.map(Number) : [] });
      if (!r.ok) return fail(r.err);
      sysMsg = st.lastEvent;
    } else if (action === 'monoTradeAnswer') {
      const r = monoTradeAnswer(st, actor.id, body.accept !== false && body.accept !== 'no');
      if (!r.ok) return fail(r.err);
      sysMsg = st.lastEvent;
    } else if (action === 'monoTradeCancel') {
      const r = monoTradeCancel(st, actor.id);
      if (!r.ok) return fail(r.err);
      sysMsg = st.lastEvent;
    }
    const fresh = await persistMono(room, st);
    const ended = await monoSettleIfOver(room, st, sorted);
    if (!ended && sysMsg) await gameSysMsg(room.id, sysMsg, memberIds);
    await broadcastRoom(ended ?? fresh, sorted, ended ? 'ended' : 'state');
    return ok({ room: gameRoomView(ended ?? fresh, sorted, user.id) });
  }

  // ---------- v4.9.123 飞行棋行动（掷骰 / 选机移动 / 看门狗） ----------
  if (action === 'apRoll' || action === 'apMove' || action === 'apTimeup') {
    if (room.kind !== 'aeroplane' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<ApState>(room.stateJson, null as unknown as ApState);
    if (!st || !Array.isArray(st.order) || !st.players) return fail('对局状态损坏');
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    apNameResolver((id) => sorted.find((m) => m.id === id)?.name ?? id);
    const memberIds = gameRoomUserIds(sorted);

    // 看门狗：谁都能点，服务端验 phaseAt（超时代掷 / 代走）
    if (action === 'apTimeup') {
      const limit = AP_PHASE_SECONDS[st.phase] ?? 30;
      if (Date.now() - st.phaseAt < limit * 1000 - 1500) return fail('还没到时间');
      const moved = apAutoMove(st);
      if (!moved) return fail('这个阶段不用计时');
      const fresh = await persistAp(room, st);
      const ended = await apSettleIfOver(room, st, sorted);
      if (!ended) await gameSysMsg(room.id, moved.sys, memberIds);
      await broadcastRoom(ended ?? fresh, sorted, ended ? 'ended' : 'state');
      return ok({ timeout: true, room: gameRoomView(ended ?? fresh, sorted, user.id) });
    }

    const memberRowId = String(body.memberRowId ?? myMember?.id ?? '');
    const actor = memberById(memberRowId);
    if (!actor) return fail('成员不存在');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的座位', 403);
    const r = action === 'apRoll' ? apRoll(st, actor.id) : apMove(st, actor.id, Number(body.plane ?? -1));
    if (!r.ok) return fail(r.err);
    const fresh = await persistAp(room, st);
    const ended = await apSettleIfOver(room, st, sorted);
    if (!ended && r.sys) await gameSysMsg(room.id, r.sys, memberIds);
    await broadcastRoom(ended ?? fresh, sorted, ended ? 'ended' : 'state');
    return ok({ room: gameRoomView(ended ?? fresh, sorted, user.id) });
  }

  // ---------- v4.9.60 跳一跳回合制行动（跳格 / 出局上报 → 回合顺延） ----------
  // v4.9.114 回合看门狗：45s 不跳 → 系统代跳一跳（约七成跳中；全员出局照常结算）
  if (action === 'jjTimeup') {
    if (room.kind !== 'jumpjump' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<JjTurnState>(room.stateJson, null as unknown as JjTurnState);
    if (!st || !Array.isArray(st.players)) return fail('回合态不存在');
    const baseAt = st.phaseAt ?? room.updatedAt.getTime();
    if (Date.now() - baseAt < 45_000 - 1500) return fail('还没到时间');
    const actor = members.find((m) => m.id === st.turnRowId);
    if (!actor) return fail('当前回合座位不在了');
    const player = st.players.find((q) => q.rowId === actor.id);
    if (!player || player.dead) return fail('已出局');
    const hit = Math.random() < 0.72;
    if (hit) {
      player.blockIdx = Math.min(player.blockIdx + 1, player.blockIdx + 1);
      player.score = player.score + 2 + Math.floor(Math.random() * 4);
    } else {
      player.dead = true;
    }
    await db.gameMember.update({ where: { id: actor.id }, data: { score: player.score, finished: !hit } }).catch(() => undefined);
    const sortedNow = [...(await membersOf(room.id))].sort((a, b) => a.seat - b.seat);
    const alive = sortedNow.filter((m) => !(st.players.find((q) => q.rowId === m.id)?.dead ?? true));
    if (alive.length === 0) {
      const ranking = [...sortedNow].sort((a, b) => b.score - a.score).map((m, i) => ({ memberId: m.id, name: m.name, score: m.score, rank: i + 1 }));
      const ended = (await db.gameRoom.update({
        where: { id: room.id },
        data: { status: 'ended', stateJson: JSON.stringify(st), resultJson: JSON.stringify({ ranking, at: Date.now() }) },
      })) as GameRoomRow;
      await gameSysMsg(room.id, `本局结束，第一名 ${ranking[0]?.name ?? ''}（${ranking[0]?.score ?? 0} 分）`, gameRoomUserIds(sortedNow));
      await broadcastRoom(ended, sortedNow, 'ended');
      return ok({ timeout: true, ended: true, room: gameRoomView(ended, sortedNow, user.id) });
    }
    const afterMe = alive.find((m) => m.seat > actor.seat) ?? alive[0];
    st.turnRowId = afterMe.id;
    st.phaseAt = Date.now();
    const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
    await gameSysMsg(room.id, `${actor.name} 超时，系统替 TA 跳了一跳（${hit ? '跳中一格' : '摔了出去'}）`, gameRoomUserIds(sortedNow));
    await broadcastRoom(fresh, sortedNow, 'state');
    return ok({ timeout: true, room: gameRoomView(fresh, sortedNow, user.id) });
  }

  if (action === 'jjJump') {
    if (room.kind !== 'jumpjump' || room.status !== 'playing') return fail('状态不对');
    const memberRowId = String(body.memberRowId ?? myMember?.id ?? '');
    const actor = memberById(memberRowId);
    if (!actor) return fail('成员不存在');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的座位', 403);
    const st = safeParse<JjTurnState>(room.stateJson, null as unknown as JjTurnState);
    if (!st || !Array.isArray(st.players)) return fail('回合态不存在');
    if (st.turnRowId !== actor.id) return fail('还没轮到这个座位');
    const player = st.players.find((p) => p.rowId === actor.id);
    if (!player || player.dead) return fail('已出局');
    const hit = body.hit === true;
    const reportScore = Math.max(0, Math.min(99999, Math.round(Number(body.score ?? player.score))));
    if (hit) {
      // 踩中下一格：块号只允许 +1/+2（过跳防御），分数只开不开倒（防倒退作弊）
      const nb = Math.max(player.blockIdx + 1, Math.min(player.blockIdx + 2, Math.round(Number(body.blockIdx ?? player.blockIdx + 1))));
      player.blockIdx = nb;
      player.score = Math.max(player.score, reportScore);
    } else {
      player.dead = true;
      player.score = reportScore;
    }
    await db.gameMember.update({ where: { id: actor.id }, data: { score: player.score, finished: !hit } }).catch(() => undefined);
    // 回合顺延：从行动座位往后找下一个活人；全员出局 → 结算
    const sortedNow = [...(await membersOf(room.id))].sort((a, b) => a.seat - b.seat);
    const alive = sortedNow.filter((m) => !(st.players.find((p) => p.rowId === m.id)?.dead ?? true));
    if (alive.length === 0) {
      const ranking = [...sortedNow].sort((a, b) => b.score - a.score).map((m, i) => ({ memberId: m.id, name: m.name, score: m.score, rank: i + 1 }));
      const ended = (await db.gameRoom.update({
        where: { id: room.id },
        data: { status: 'ended', stateJson: JSON.stringify(st), resultJson: JSON.stringify({ ranking, at: Date.now() }) },
      })) as GameRoomRow;
      await gameSysMsg(room.id, `本局结束，第一名 ${ranking[0]?.name ?? ''}（${ranking[0]?.score ?? 0} 分）`, gameRoomUserIds(sortedNow));
      await broadcastRoom(ended, sortedNow, 'ended');
      // v4.9.63 机主令「我跳过了但提示还是轮到你」根修：响应体直接带回最新房态——
      // 发起方不依赖 SSE 回声，回合横幅/计分板立即推进
      return ok({ ended: true, room: gameRoomView(ended, sortedNow, user.id) });
    }
    const afterMe = alive.find((m) => m.seat > actor.seat) ?? alive[0];
    st.turnRowId = afterMe.id;
    st.phaseAt = Date.now();
    const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
    await broadcastRoom(fresh, undefined, 'state');
    // v4.9.63 同上：响应带回最新房态（跳的人立刻看到回合切走，不等 SSE）
    return ok({ room: gameRoomView(fresh, sortedNow, user.id) });
  }

  // ---------- 跳一跳比分 ----------
  if (action === 'jumpScore') {
    if (!myMember || room.kind !== 'jumpjump' || room.status !== 'playing') return fail('状态不对');
    const score = Math.max(0, Math.min(9999, Math.round(Number(body.score ?? 0))));
    await db.gameMember.update({ where: { id: myMember.id }, data: { score } });
    await db.gameRoom.update({ where: { id: room.id }, data: { updatedAt: new Date() } });
    const fresh = (await db.gameRoom.findUniqueOrThrow({ where: { id: room.id } })) as GameRoomRow;
    await broadcastRoom(fresh, undefined, 'state');
    return ok();
  }

  if (action === 'aiScore') {
    const memberRowId = String(body.memberRowId ?? '');
    const target = memberById(memberRowId);
    if (!target || target.kind !== 'ai') return fail('AI 成员不存在');
    if (target.ownerUserId !== user.id && !iAmHost) return fail('只有 AI 归属人或房主可以代报');
    if (room.status !== 'playing') return fail('游戏未在进行中');
    const score = Math.max(0, Math.min(9999, Math.round(Number(body.score ?? 0))));
    await db.gameMember.update({ where: { id: memberRowId }, data: { score, finished: body.finished === true } });
    await db.gameRoom.update({ where: { id: room.id }, data: { updatedAt: new Date() } });
    // 全员跑完 → 结算
    const list = await membersOf(room.id);
    if (list.every((m) => m.finished)) {
      const ranking = [...list].sort((a, b) => b.score - a.score).map((m, i) => ({ memberId: m.id, name: m.name, score: m.score, rank: i + 1 }));
      const ended = (await db.gameRoom.update({
        where: { id: room.id },
        data: { status: 'ended', resultJson: JSON.stringify({ ranking, at: Date.now() }) },
      })) as GameRoomRow;
      await gameSysMsg(room.id, `本局结束，第一名 ${ranking[0]?.name ?? ''}（${ranking[0]?.score ?? 0} 分）`, gameRoomUserIds(list));
      await broadcastRoom(ended, list, 'ended');
      return ok({ ended: true });
    }
    const fresh = (await db.gameRoom.findUniqueOrThrow({ where: { id: room.id } })) as GameRoomRow;
    await broadcastRoom(fresh, list, 'state');
    return ok();
  }

  if (action === 'finishRun') {
    if (!myMember || room.kind !== 'jumpjump' || room.status !== 'playing') return fail('状态不对');
    await db.gameMember.update({ where: { id: myMember.id }, data: { finished: true } });
    const list = await membersOf(room.id);
    if (list.every((m) => m.finished)) {
      const ranking = [...list].sort((a, b) => b.score - a.score).map((m, i) => ({ memberId: m.id, name: m.name, score: m.score, rank: i + 1 }));
      const ended = (await db.gameRoom.update({
        where: { id: room.id },
        data: { status: 'ended', resultJson: JSON.stringify({ ranking, at: Date.now() }) },
      })) as GameRoomRow;
      await gameSysMsg(room.id, `本局结束，第一名 ${ranking[0]?.name ?? ''}（${ranking[0]?.score ?? 0} 分）`, gameRoomUserIds(list));
      await broadcastRoom(ended, list, 'ended');
      return ok({ ended: true });
    }
    const fresh = (await db.gameRoom.findUniqueOrThrow({ where: { id: room.id } })) as GameRoomRow;
    await broadcastRoom(fresh, list, 'state');
    return ok();
  }

  // ---------- 斗地主行动 ----------
  if (action === 'ddzBid' || action === 'ddzPass' || action === 'ddzPlay') {
    if (room.kind !== 'ddz' || room.status !== 'playing') return fail('状态不对');
    const memberRowId = String(body.memberRowId ?? myMember?.id ?? '');
    const actor = memberById(memberRowId);
    if (!actor) return fail('成员不存在');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的回合位', 403);
    const st = safeParse<DdzState>(room.stateJson, null as unknown as DdzState);
    if (!st || !st.players) return fail('对局状态损坏');
    const seatIdx = st.players.findIndex((p) => p.key === memberRowId);
    if (seatIdx < 0) return fail('座位不存在');

    if (action === 'ddzBid') {
      if (st.phase !== 'bidding') return fail('不在叫地主阶段');
      if (st.turn !== seatIdx) return fail('还没轮到这个座位');
      const bid = Math.max(0, Math.min(1, Math.round(Number(body.bid ?? 0)))); // v4.9.49/51 叫抢/加倍制：0=不叫/不抢/不加倍 1=叫/抢/加倍
      const prevLandlord = st.landlord;
      const r = applyBid(st, seatIdx, bid);
      // v4.9.57 机主令「谁当上了地主那底牌就立马给他」：定地主那一刻（prepareDouble 已把底牌
      // 并入地主手牌 17→20）立即播报——不再等到加倍结束才说「底牌已亮出」
      if (st.landlord >= 0 && prevLandlord < 0) {
        const lordName = st.players[st.landlord]?.name ?? '';
        await gameSysMsg(room.id, `${lordName} 成为地主，底牌 3 张已归入手牌`, gameRoomUserIds(members));
      }
      if (r.redeal) {
        const sorted = [...members].sort((a, b) => a.seat - b.seat);
        const ns = initDdz(`${room.seed}:r${st.redeal}`, sorted.map((m) => m.id), sorted.map((m) => m.name));
        Object.assign(st, ns);
        const fresh = await persistDdz(room, st);
        await gameSysMsg(room.id, '都不叫，重新发牌', gameRoomUserIds(members));
        await broadcastRoom(fresh, members, 'state');
        return ok({ redeal: true });
      }
      if (r.done) {
        finalizeBidding(st);
        const fresh = await persistDdz(room, st);
        const landMember = memberById(st.players[st.landlord].key);
        const dbl = st.bidLog.filter((b) => b.stage === 'double' && b.act === 1).length;
        await gameSysMsg(room.id, `加倍完成，开始出牌！地主 ${landMember?.name ?? ''} 先出${dbl > 0 ? `，${dbl} 位农民加倍` : ''}`, gameRoomUserIds(members));
        await broadcastRoom(fresh, members, 'state');
        return ok({ landlord: true });
      }
      // v4.9.51 根修「点叫地主/不叫没反应」：广播必须用 persistDdz 返回的新鲜房间行——
      // 旧代码把内存里的旧 room（旧 stateJson）广播出去，客户端拿到陈旧回合，按钮看起来毫无反应。
      const fresh = await persistDdz(room, st);
      await broadcastRoom(fresh, undefined, 'state');
      return ok();
    }

    if (st.phase !== 'playing') return fail('不在出牌阶段');
    if (action === 'ddzPass') {
      if (st.turn !== seatIdx) return fail('还没轮到你');
      if (!applyPass(st, seatIdx)) return fail('不能过牌');
      const fresh = await persistDdz(room, st);
      await broadcastRoom(fresh, undefined, 'state');
      return ok();
    }
    // ddzPlay
    const cards = Array.isArray(body.cards) ? (body.cards as CardId[]).map((c) => Math.round(c)).filter((c) => c >= 0 && c < 54) : [];
    if (cards.length === 0 || cards.length > 20) return fail('出牌无效');
    const r = applyPlay(st, seatIdx, cards);
    if (!r.ok) return fail(r.err ?? '出牌无效');
    const fresh = await persistDdz(room, st);
    if ((st.phase as string) === 'ended' && st.result) {
      // 结算：真人累计分 + 钱包
      const sorted = [...members].sort((a, b) => a.seat - b.seat);
      for (let i = 0; i < sorted.length; i++) {
        const sc = st.result.scores[i] ?? 0;
        if (sc !== 0) {
          await db.gameMember.update({ where: { id: sorted[i].id }, data: { score: { increment: sc } } }).catch(() => undefined);
          if (sorted[i].kind === 'user') {
            if (sc > 0) await walletGain(sorted[i].userId, sc, 'game', '斗地主').catch(() => undefined);
            else await walletSpend(sorted[i].userId, -sc, 'game').catch(() => undefined);
          }
        }
      }
      const finalMembers = await membersOf(room.id);
      const winnerName = st.players[st.result.winner]?.name ?? '';
      const text = st.result.landlordWon
        ? `地主 ${winnerName} 赢了${st.result.spring ? '（春天）' : ''}`
        : `农民 ${winnerName} 赢了${st.result.antiSpring ? '（反春）' : ''}`;
      const ended = (await db.gameRoom.update({
        where: { id: room.id },
        data: { status: 'ended', resultJson: JSON.stringify({ ...st.result, at: Date.now(), winnerName }) },
      })) as GameRoomRow;
      await gameSysMsg(room.id, text, gameRoomUserIds(finalMembers));
      await broadcastRoom(ended, finalMembers, 'ended');
      return ok({ ended: true, result: st.result });
    }
    await broadcastRoom(fresh, undefined, 'state');
    return ok();
  }

  // ---------- v4.9.65 五子棋落子 ----------
  if (action === 'gmMove') {
    if (room.kind !== 'gomoku' || room.status !== 'playing') return fail('状态不对');
    const memberRowId = String(body.memberRowId ?? myMember?.id ?? '');
    const actor = memberById(memberRowId);
    if (!actor) return fail('成员不存在');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的座位', 403);
    const st = safeParse<GomokuState>(room.stateJson, null as unknown as GomokuState);
    if (!st || typeof st.board !== 'string') return fail('对局状态损坏');
    if (actor.seat !== 0 && actor.seat !== 1) return fail('座位无效');
    const x = Math.round(Number(body.x ?? -1));
    const y = Math.round(Number(body.y ?? -1));
    const r = gmApplyMove(st, actor.seat as 0 | 1, x, y);
    if (!r.ok) return fail(r.err ?? '落子无效');
    const stateJson = JSON.stringify(st);
    if (r.ended) {
      // 结算：胜 +3 / 平各 +1（member.score 累计；resultJson 供战绩页）
      const sorted = [...members].sort((a, b) => a.seat - b.seat);
      const deltas: Record<string, number> = {};
      for (const m of sorted) {
        const d = st.winner === -1 ? 1 : st.winner === m.seat ? 3 : 0;
        deltas[m.id] = d;
        if (d > 0) await db.gameMember.update({ where: { id: m.id }, data: { score: { increment: d } } }).catch(() => undefined);
      }
      const winnerRow = st.winner >= 0 ? sorted.find((m) => m.seat === st.winner) : null;
      const ended = (await db.gameRoom.update({
        where: { id: room.id },
        data: {
          status: 'ended', stateJson,
          resultJson: JSON.stringify({
            kind: 'gomoku', winnerRowId: winnerRow?.id ?? null, winnerName: winnerRow?.name ?? '',
            draw: st.winner === -1, deltas, moves: st.moves.length, at: Date.now(),
          }),
        },
      })) as GameRoomRow;
      const finalMembers = await membersOf(room.id);
      await gameSysMsg(room.id, st.winner === -1 ? '棋盘满了，平局！' : `${winnerRow?.name ?? ''} 五子连线获胜！`, gameRoomUserIds(finalMembers));
      await broadcastRoom(ended, finalMembers, 'ended');
      return ok({ ended: true, room: gameRoomView(ended, finalMembers, user.id) });
    }
    const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson, updatedAt: new Date() } })) as GameRoomRow;
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, members, user.id) });
  }

  // ---------- v4.9.66 你画我猜（词库 / 选边 / 挑词 / 画 / 猜 / 轮转） ----------
  /** v4.9.68 机主令「自定义词库（可选）放在右上角，随时可以添加，游戏期间也可以添加」：
   *  房内任何成员、等待/对局中随时追加（合并去重、总量 200）——等待房存 {customWords}，
   *  对局中合进 DgState.customWords（下一轮 dgDealWord 就会混进随机词池）。 */
  if (action === 'dgBank') {
    if (room.kind !== 'drawguess') return fail('状态不对');
    if (!myMember) return fail('先加入房间才能加词');
    if (room.status === 'ended') return fail('房间已经结束了');
    const words = dgCleanCustomWords(String(body.words ?? ''));
    if (words.length === 0) return fail('没解析出有效词语');
    const sortedMembers = [...members].sort((a, b) => a.seat - b.seat);
    let fresh: GameRoomRow;
    let count = words.length;
    if (room.status === 'waiting') {
      const prev = safeParse<{ customWords?: string[] }>(room.stateJson, {});
      const merged = dgMergeWords(Array.isArray(prev.customWords) ? prev.customWords : [], words);
      count = merged.length;
      fresh = (await db.gameRoom.update({
        where: { id: room.id },
        data: { stateJson: JSON.stringify({ customWords: merged }), updatedAt: new Date() },
      })) as GameRoomRow;
    } else {
      const st = safeParse<DgState>(room.stateJson, null as unknown as DgState);
      if (!st) return fail('状态损坏');
      st.customWords = dgMergeWords(Array.isArray(st.customWords) ? st.customWords : [], words);
      count = st.customWords.length;
      fresh = await persistDg(room, st);
    }
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ count, room: gameRoomView(fresh, sortedMembers, user.id) });
  }

  /** 选边（想画/想猜）：全员表态后收口定画者——唯一想画的直接画；否则骰子摇点 */
  if (action === 'dgRole') {
    if (room.kind !== 'drawguess' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<DgState>(room.stateJson, null as unknown as DgState);
    if (!st || st.phase !== 'roles') return fail('现在不在选边环节');
    const rowId = String(body.rowId ?? myMember?.id ?? '');
    const actor = memberById(rowId);
    if (!actor) return fail('成员不存在');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的座位', 403);
    const pref = body.pref === 'draw' ? 'draw' : body.pref === 'guess' ? 'guess' : null;
    if (!pref) return fail('选边只能是想画/想猜');
    st.prefs[actor.id] = pref;
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    let diceName: string | null = null;
    let drawerName = '';
    if (sorted.every((m) => st.prefs[m.id])) {
      const r = dgResolveRoles(st, sorted);
      diceName = r.diceName;
      drawerName = sorted.find((m) => m.id === st.drawerRowId)?.name ?? '';
    }
    const fresh = await persistDg(room, st);
    // dgResolveRoles 会把 st.phase 翻到 'drawing'——TS 收窄看不见函数内突变，宽化后再比（预存 tsc 报错根修）
    const phaseAfter: string = st.phase;
    if (phaseAfter === 'drawing') {
      // v4.9.67 随机发词：词已直接发到画者手上（不公布）
      await gameSysMsg(room.id, diceName
        ? `骰子摇到了 ${diceName} —— 这轮 TA 画！词已随机发到手上，开画！`
        : `${drawerName} 想画 —— 词已随机发到 TA 手上，开画！`, gameRoomUserIds(sorted));
    }
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, sorted, user.id) });
  }

  /** 画者挑词（v4.9.67 随机发词后退役，保留兼容老客户端/存量 wordPick 房）→ 进 drawing */
  if (action === 'dgPickWord') {
    if (room.kind !== 'drawguess' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<DgState>(room.stateJson, null as unknown as DgState);
    if (!st || st.phase !== 'wordPick' || !st.drawerRowId) return fail('现在不在挑词环节');
    const rowId = String(body.rowId ?? '');
    if (rowId !== st.drawerRowId) return fail('只有画者可以挑词');
    const actor = memberById(rowId);
    if (!actor) return fail('画者不在了');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是画者的归属人', 403);
    const idx = Math.round(Number(body.index ?? -1));
    const cand = st.candidates[idx];
    if (!cand) return fail('候选词不对');
    st.word = cand.w;
    st.wordCat = cand.c;
    st.phase = 'drawing';
    st.phaseAt = Date.now();
    st.turnSeq += 1;
    st.strokes = [];
    st.drawerImg = null;
    st.wrongs = [];
    st.guessSeq = 0;
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    const first = dgNextGuesser(sorted, st.drawerRowId, actor.seat);
    st.guesserRowId = first?.id ?? null;
    const fresh = await persistDg(room, st);
    await gameSysMsg(room.id, `${actor.name} 拿到词开始画了！${first ? `先由 ${first.name} 猜` : ''}`, gameRoomUserIds(sorted));
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, sorted, user.id) });
  }

  /** 画者落一笔 / 撤销 / 清空（笔迹随房态全员广播） */
  if (action === 'dgStroke' || action === 'dgDrawOps' || action === 'dgImage') {
    if (room.kind !== 'drawguess' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<DgState>(room.stateJson, null as unknown as DgState);
    if (!st || st.phase !== 'drawing' || !st.drawerRowId) return fail('现在不在作画环节');
    const actor = memberById(st.drawerRowId);
    if (!actor) return fail('画者不在了');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('只有画者（或 TA 的归属人）能动画布', 403);
    if (action === 'dgStroke') {
      const stroke = dgValidateStroke(body.stroke);
      if (!stroke) return fail('这一笔不合法');
      if (st.strokes.length >= 300) return fail('画面太满了，先清一下再画');
      st.strokes.push(stroke);
    } else if (action === 'dgDrawOps') {
      if (body.op === 'undo') st.strokes.pop();
      else st.strokes = [];
    } else {
      const img = String(body.img ?? '');
      if (!img.startsWith('data:image/') || img.length > 500_000) return fail('画作图格式不对');
      st.drawerImg = img;
    }
    st.turnSeq += 1;
    const fresh = await persistDg(room, st);
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, members, user.id) });
  }

  /** v4.9.68 机主令「不要一个一个猜了，谁想到就猜，谁猜出来谁赢，猜不出来就过」——抢答制：
   *  drawing 阶段所有非画者随时猜（不轮转），首个猜中者赢 +3（画者不计分）；
   *  「过」= 本人本轮弃猜（记进 passes，全员过 → 提前亮词）；猜错记 wrongs，接近不占次数不换人。 */
  if (action === 'dgGuess' || action === 'dgPass') {
    if (room.kind !== 'drawguess' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<DgState>(room.stateJson, null as unknown as DgState);
    if (!st || st.phase !== 'drawing' || !st.word || !st.drawerRowId) return fail('现在不在猜词环节');
    const rowId = String(body.rowId ?? myMember?.id ?? '');
    const actor = memberById(rowId);
    if (!actor) return fail('成员不存在');
    if (actor.id === st.drawerRowId) return fail('画的人不能猜自己画的词');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的座位', 403);
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    const passes = Array.isArray(st.passes) ? st.passes : [];
    if (action === 'dgPass') {
      if (passes.includes(actor.id)) return ok({ passed: true, room: gameRoomView(room, sorted, user.id) });
      passes.push(actor.id);
      st.passes = passes;
      st.turnSeq += 1;
      const guessers = sorted.filter((m) => m.id !== st.drawerRowId);
      if (guessers.length > 0 && guessers.every((m) => st.passes.includes(m.id))) {
        const fresh = await dgReveal(room, st, sorted, null);
        await gameSysMsg(room.id, `大家都过了——直接亮词：${st.word ?? ''}`, gameRoomUserIds(sorted));
        await broadcastRoom(fresh, undefined, 'state');
        return ok({ passed: true, allPassed: true, room: gameRoomView(fresh, sorted, user.id) });
      }
      const fresh = await persistDg(room, st);
      await gameSysMsg(room.id, `${actor.name} 过了这一轮`, gameRoomUserIds(sorted));
      await broadcastRoom(fresh, undefined, 'state');
      return ok({ passed: true, room: gameRoomView(fresh, sorted, user.id) });
    }
    if (passes.includes(actor.id)) return fail('你已经过啦，本轮坐等亮词');
    const counts = { ...(st.guessCounts ?? {}) };
    if ((counts[actor.id] ?? 0) >= 12) return fail('本轮猜的次数用完了，点「过」或等亮词');
    const text = String(body.text ?? '').trim().slice(0, 24);
    if (!text) return fail('猜的内容不能为空');
    const res = dgGuessCheck(text, st.word);
    if (res === 'exact') {
      const fresh = await dgReveal(room, st, sorted, actor.id);
      await gameSysMsg(room.id, `${actor.name} 抢答成功！答案是「${st.word}」（${actor.name} +3）`, gameRoomUserIds(sorted));
      await broadcastRoom(fresh, undefined, 'state');
      return ok({ exact: true, room: gameRoomView(fresh, sorted, user.id) });
    }
    // 接近/猜错都计次（上限 12 防刷屏）；接近前端会提示「就差一点点」，全员都能接着抢答
    counts[actor.id] = (counts[actor.id] ?? 0) + 1;
    st.guessCounts = counts;
    st.wrongs.push({ rowId: actor.id, text });
    if (st.wrongs.length > 24) st.wrongs = st.wrongs.slice(-24);
    st.turnSeq += 1;
    const fresh = await persistDg(room, st);
    await broadcastRoom(fresh, undefined, 'state');
    return ok(res === 'close'
      ? { close: true, room: gameRoomView(fresh, sorted, user.id) }
      : { wrong: true, room: gameRoomView(fresh, sorted, user.id) });
  }

  /** v4.9.67 机主令「画的那个人可以给出相关的提示词，但是不能聊天」：画者发提示词
   *  （drawing 阶段专属；猜者/AI 猜者把它当线索，普通聊天被 messages 路由拦下）。 */
  if (action === 'dgHint') {
    if (room.kind !== 'drawguess' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<DgState>(room.stateJson, null as unknown as DgState);
    if (!st || st.phase !== 'drawing' || !st.drawerRowId) return fail('现在不在作画环节');
    const drawer = memberById(st.drawerRowId);
    if (!drawer) return fail('画者不在了');
    const isDrawerUser = drawer.kind === 'user' && drawer.userId === user.id;
    const isDrawerOwner = drawer.kind === 'ai' && drawer.ownerUserId === user.id;
    if (!isDrawerUser && !isDrawerOwner) return fail('只有画者能发提示词', 403);
    const text = String(body.text ?? '').trim().slice(0, 40);
    if (!text) return fail('提示词不能为空');
    // 防泄题：提示里不能直接带答案（去空白后包含即拒）
    if (st.word && dgNormalize(text).includes(dgNormalize(st.word))) return fail('提示里不能直接带答案哦');
    if ((st.hintSeq ?? 0) >= 12) return fail('提示够多啦，留点悬念~');
    st.hintSeq = (st.hintSeq ?? 0) + 1;
    const fresh = await persistDg(room, st);
    const convKey = gameConvKey(room.id);
    const row = await db.onlineMessage.create({
      data: {
        convType: 'game', convKey, senderId: drawer.id, senderKind: drawer.kind === 'ai' ? 'ai' : 'user',
        senderName: drawer.name, senderAvatar: drawer.avatar, kind: 'hint', content: text.slice(0, GAME_TEXT_MAX),
      },
    }).catch(() => null);
    if (row) {
      pushToUsers(gameRoomUserIds(members), 'msg', {
        id: row.id, convKey, convType: 'game', senderId: drawer.id, senderKind: drawer.kind === 'ai' ? 'ai' : 'user',
        senderName: row.senderName, senderAvatar: row.senderAvatar, kind: 'hint',
        content: row.content, payload: {}, recalled: false, createdAt: row.createdAt,
      });
      await broadcastRoom(fresh, undefined, 'state').catch(() => undefined);
      return ok({ message: {
        id: row.id, convKey, convType: 'game', senderId: drawer.id, senderKind: drawer.kind === 'ai' ? 'ai' : 'user',
        senderName: row.senderName, senderAvatar: row.senderAvatar, kind: 'hint',
        content: row.content, payload: {}, recalled: false, createdAt: row.createdAt,
      }, room: gameRoomView(fresh, members, user.id) });
    }
    return fail('提示没发出去，再试一次');
  }

  /** 阶段超时（服务端验 phaseAt 权威判定，谁都能点）：
   *  roles 60s 没选完 → 没选的当「想猜」收口；wordPick 45s 没挑 → 服务端代挑中间那个；
   *  drawing 90s 没人猜中 → 亮词进 reveal */
  if (action === 'dgTimeup') {
    if (room.kind !== 'drawguess' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<DgState>(room.stateJson, null as unknown as DgState);
    if (!st) return fail('状态损坏');
    const limit = DG_PHASE_SECONDS[st.phase] ?? 60;
    if (Date.now() - st.phaseAt < limit * 1000 - 1500) return fail('还没到时间');
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    if (st.phase === 'roles') {
      for (const m of sorted) if (!st.prefs[m.id]) st.prefs[m.id] = 'guess';
      const r = dgResolveRoles(st, sorted);
      const fresh = await persistDg(room, st);
      await gameSysMsg(room.id, r.diceName ? `有人没选边，骰子替你们摇了：${r.diceName} 来画！词已随机发好` : '选边收口，词已随机发到画者手上！', gameRoomUserIds(sorted));
      await broadcastRoom(fresh, undefined, 'state');
      return ok({ room: gameRoomView(fresh, sorted, user.id) });
    }
    if (st.phase === 'wordPick') {
      const idx = st.candidates.length > 0 ? Math.floor(st.candidates.length / 2) : -1;
      const cand = st.candidates[idx];
      if (!cand) return fail('没有候选词');
      st.word = cand.w;
      st.wordCat = cand.c;
      st.phase = 'drawing';
      st.phaseAt = Date.now();
      st.turnSeq += 1;
      st.guessSeq = 0;
      st.wrongs = [];
      const drawer = sorted.find((m) => m.id === st.drawerRowId) ?? sorted[0];
      const first = dgNextGuesser(sorted, st.drawerRowId ?? '', drawer?.seat ?? 0);
      st.guesserRowId = first?.id ?? null;
      const fresh = await persistDg(room, st);
      await gameSysMsg(room.id, `画者迟迟不挑，系统替 TA 挑了「${cand.c}」类——开始画！`, gameRoomUserIds(sorted));
      await broadcastRoom(fresh, undefined, 'state');
      return ok({ room: gameRoomView(fresh, sorted, user.id) });
    }
    if (st.phase === 'drawing') {
      const fresh = await dgReveal(room, st, sorted, null);
      await gameSysMsg(room.id, `时间到，没人猜中！答案是「${st.word ?? ''}」`, gameRoomUserIds(sorted));
      await broadcastRoom(fresh, undefined, 'state');
      return ok({ timeout: true, room: gameRoomView(fresh, sorted, user.id) });
    }
    return fail('这个阶段不用计时');
  }

  /** reveal → 下一轮（任何人都能点；12s 看门狗也会自动点）：画者按座位轮换 */
  if (action === 'dgNext') {
    if (room.kind !== 'drawguess' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<DgState>(room.stateJson, null as unknown as DgState);
    if (!st || st.phase !== 'reveal') return fail('现在还不能开下一轮');
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    if (sorted.length < 2) return fail('人太少，开不了下一轮');
    dgStartNextRound(st, sorted);
    const fresh = await persistDg(room, st);
    await gameSysMsg(room.id, `第 ${st.round} 轮：由 ${sorted.find((m) => m.id === st.drawerRowId)?.name ?? ''} 来画！词已随机发到 TA 手上`, gameRoomUserIds(sorted));
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, sorted, user.id) });
  }

  // ---------- v4.9.70 谁是卧底（描述 / 投票 / 看门狗 / 下一轮） ----------
  /** 轮到的人描述一句话（≤40 字）：不能包含自己的词（去空格标点后包含即拒）；
   *  passed=true = 「过」。说完自动轮下一位，全员说完收口进 vote。 */
  if (action === 'ucDescribe') {
    if (room.kind !== 'undercover' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<UcState>(room.stateJson, null as unknown as UcState);
    if (!st || !st.assignments || st.phase !== 'describe') return fail('现在不在描述环节');
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    const rowId = String(body.rowId ?? myMember?.id ?? '');
    const actor = memberById(rowId);
    if (!actor) return fail('成员不存在');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的座位', 403);
    if (st.outRowIds.includes(actor.id)) return fail('你已出局，安心观战');
    const alive = ucAliveOf(sorted, st);
    const speaker = alive.length > 0 ? alive[Math.max(0, Math.min(st.speakerIdx, alive.length - 1))] : null;
    if (!speaker || speaker.id !== actor.id) return fail('还没轮到你描述');
    const passed = body.passed === true;
    let text = String(body.text ?? '').trim().slice(0, 40);
    if (passed) {
      text = '（这一轮过）';
    } else {
      if (!text) return fail('说一句话描述一下你的词吧（或点「过」）');
      const myWord = ucWordFor(st.pairIdx, st.assignments[actor.id], st.customPair);
      if (myWord && ucContainsWord(text, myWord)) return fail('描述里不能直接带这个词，换一句试试');
    }
    st.descriptions.push({ rowId: actor.id, text, round: st.round });
    if (st.descriptions.length > 200) st.descriptions = st.descriptions.slice(-200);
    // v4.9.71 机主令「上面显示头像，下面显示聊天记录」：描述直接落聊天流（真人/AI 都发）；
    // 「过」用系统播报留痕，不占聊天位
    if (passed) {
      await gameSysMsg(room.id, `${actor.name} 过了这一轮`, gameRoomUserIds(sorted));
    } else {
      await ucPostMemberChat(room, actor, text, gameRoomUserIds(sorted));
    }
    const r = await ucAdvanceDescribe(room, st, sorted);
    if (r.toDiscuss) await gameSysMsg(room.id, '大家都说完了——开始 150 秒自由讨论（互相试探、指控、辩解都行）', gameRoomUserIds(sorted));
    return ok({ toDiscuss: r.toDiscuss, room: gameRoomView(r.fresh, sorted, user.id) });
  }

  /** 投票：每人 1 票（不能投自己/已出局者）；谁投了谁全员公开进聊天流；
   *  全员投完立即收口进 reveal（不等 20s）。 */
  if (action === 'ucVote') {
    if (room.kind !== 'undercover' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<UcState>(room.stateJson, null as unknown as UcState);
    if (!st || !st.assignments || st.phase !== 'vote') return fail('现在不在投票环节');
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    const rowId = String(body.rowId ?? myMember?.id ?? '');
    const actor = memberById(rowId);
    if (!actor) return fail('成员不存在');
    const iOwn = (actor.kind === 'user' && actor.userId === user.id) || (actor.kind === 'ai' && actor.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的座位', 403);
    if (st.outRowIds.includes(actor.id)) return fail('你已出局，不能投票');
    if (st.votes[actor.id]) return fail('这一轮你已经投过票了');
    const targetRowId = String(body.targetRowId ?? '');
    const target = memberById(targetRowId);
    if (!target) return fail('要投的人不在房间里');
    if (target.id === actor.id) return fail('不能投自己');
    if (st.outRowIds.includes(target.id)) return fail('TA 已经出局了');
    const alive = ucAliveOf(sorted, st);
    if (!alive.some((m) => m.id === target.id)) return fail('只能投还在局里的人');
    st.votes[actor.id] = { to: target.id };
    st.turnSeq += 1;
    await gameSysMsg(room.id, `${actor.name} 投给了 ${target.name}`, gameRoomUserIds(sorted));
    if (alive.every((m) => st.votes[m.id])) {
      const fresh = await ucFinishVote(room, st, sorted);
      return ok({ revealed: true, room: gameRoomView(fresh, sorted, user.id) });
    }
    const fresh = await persistUc(room, st);
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, sorted, user.id) });
  }

  /** 看门狗统一入口（服务端验 phaseAt 权威判定，谁都能点；幂等靠 turnSeq + 阶段现势）：
   *  deal 5s → 开描述；describe 单人 25s → 替 TA 记「（想了一会儿没说出口）」轮下一位，
   *  整段 150s 预算到点 → 没说的这轮不说了直接进讨论；discuss 150s → 进投票；
   *  vote 20s → 没投的算弃票、计票进 reveal；reveal 10s → 开下一轮/收局。 */
  if (action === 'ucTimeup') {
    if (room.kind !== 'undercover' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<UcState>(room.stateJson, null as unknown as UcState);
    if (!st || !st.assignments) return fail('状态损坏');
    // v4.9.73 机主令「讨论可以跳过直接投票」：discuss 阶段 force=1 免计时直接收口进 vote
    //   （谁都能点；其他阶段仍走权威 phaseAt 计时）
    const forceSkip = st.phase === 'discuss' && Number(body.force ?? 0) === 1;
    const limit = UC_PHASE_SECONDS[st.phase] ?? 60;
    if (!forceSkip && Date.now() - st.phaseAt < limit * 1000 - 1500) return fail('还没到时间');
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    if (st.phase === 'deal') {
      ucEnterDescribe(st);
      const fresh = await persistUc(room, st);
      const first = ucAliveOf(sorted, st)[0] ?? null;
      await gameSysMsg(room.id, `词已发到手上——第 1 轮描述开始，从 ${first?.name ?? ''} 说起（整段 150 秒，不能说出词本身）`, gameRoomUserIds(sorted));
      await broadcastRoom(fresh, undefined, 'state');
      return ok({ room: gameRoomView(fresh, sorted, user.id) });
    }
    if (st.phase === 'describe') {
      // v4.9.71 整段 150s 总预算到点：没说的这轮不说了，直接进讨论（快桌全员说完提前进）
      if (st.descAt && Date.now() - st.descAt >= UC_DESC_TOTAL_SECONDS * 1000 - 1500) {
        st.phase = 'discuss';
        st.votes = {};
        st.phaseAt = Date.now();
        st.turnSeq += 1;
        const freshBudget = await persistUc(room, st);
        await gameSysMsg(room.id, '描述时间到——没说的这轮不说了，开始 150 秒自由讨论', gameRoomUserIds(sorted));
        await broadcastRoom(freshBudget, undefined, 'state');
        return ok({ timeout: true, toDiscuss: true, room: gameRoomView(freshBudget, sorted, user.id) });
      }
      const alive = ucAliveOf(sorted, st);
      const speaker = alive.length > 0 ? alive[Math.max(0, Math.min(st.speakerIdx, alive.length - 1))] : null;
      if (speaker) {
        st.descriptions.push({ rowId: speaker.id, text: '（想了一会儿没说出口）', round: st.round });
        if (st.descriptions.length > 200) st.descriptions = st.descriptions.slice(-200);
      }
      const r = await ucAdvanceDescribe(room, st, sorted);
      if (r.toDiscuss) await gameSysMsg(room.id, '时间到——没说的这轮就不说了，开始 150 秒自由讨论', gameRoomUserIds(sorted));
      return ok({ timeout: true, toDiscuss: r.toDiscuss, room: gameRoomView(r.fresh, sorted, user.id) });
    }
    if (st.phase === 'discuss') {
      // v4.9.71 讨论收口 → 进投票（清票，AI 按人设+描述+讨论内容投票——客户端代跑喂上下文）
      st.phase = 'vote';
      st.votes = {};
      st.phaseAt = Date.now();
      st.turnSeq += 1;
      const fresh = await persistUc(room, st);
      await gameSysMsg(room.id, forceSkip
        ? '有人不想聊了——跳过讨论，直接开始投票（每人 1 票，不能投自己；点上面的头像投出去）'
        : '讨论结束——开始投票（每人 1 票，不能投自己；点上面的头像投出去）', gameRoomUserIds(sorted));
      await broadcastRoom(fresh, undefined, 'state');
      return ok({ timeout: !forceSkip, skipped: forceSkip, toVote: true, room: gameRoomView(fresh, sorted, user.id) });
    }
    if (st.phase === 'vote') {
      const fresh = await ucFinishVote(room, st, sorted);
      await gameSysMsg(room.id, '投票时间到——没投的算弃票', gameRoomUserIds(sorted));
      return ok({ timeout: true, revealed: true, room: gameRoomView(fresh, sorted, user.id) });
    }
    if (st.phase === 'reveal') {
      const fresh = await ucAfterReveal(room, st, sorted);
      return ok({ room: gameRoomView(fresh, sorted, user.id) });
    }
    return fail('这个阶段不用计时');
  }

  /** reveal → 开下一轮/收局（任何存活成员都能点；10s 看门狗也会自动点） */
  if (action === 'ucNext') {
    if (room.kind !== 'undercover' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<UcState>(room.stateJson, null as unknown as UcState);
    if (!st || !st.assignments || st.phase !== 'reveal') return fail('揭晓完才能开下一轮');
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    const fresh = await ucAfterReveal(room, st, sorted);
    return ok({ room: gameRoomView(fresh, sorted, user.id) });
  }

  // ---------- 离开 ----------
  if (action === 'leave') {
    const list = await membersOf(room.id);
    // v4.9.49 已结束房间：结算面板退出 → 删成员行即刻脱落（sync 不再下发这间房）
    if (room.status === 'ended') {
      if (myMember) {
        await db.gameMember.delete({ where: { id: myMember.id } }).catch(() => undefined);
        const rest = await membersOf(room.id);
        await broadcastRoom(room, rest, 'state').catch(() => undefined);
        // 全员走光 → 房间行也清掉（残留无主数据）
        if (rest.length === 0) await db.gameRoom.delete({ where: { id: room.id } }).catch(() => undefined);
      }
      return ok({ ended: true });
    }
    if (iAmHost) {
      const ended = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } })) as GameRoomRow;
      // v4.9.117 根修「点联机房再返回却显示酒馆落幕」第二层：房主已主动退出，把 TA 的成员行
      // 也删掉——否则 sync（myActiveGameRoom 只看 waiting/playing 不会复活，但已结束房的
      // 成员行残留）与历史战绩查询还会把这张房算成 TA 的对局。广播仍按原成员名单发。
      if (myMember) await db.gameMember.delete({ where: { id: myMember.id } }).catch(() => undefined);
      await gameSysMsg(room.id, '房主解散了房间', gameRoomUserIds(list));
      await broadcastRoom(ended, list, 'ended');
      return ok({ ended: true });
    }
    if (myMember) {
      if (room.status === 'waiting') {
        await db.gameMember.delete({ where: { id: myMember.id } });
        const fresh = (await db.gameRoom.findUniqueOrThrow({ where: { id: room.id } })) as GameRoomRow;
        await broadcastRoom(fresh, undefined, 'state');
        return ok();
      }
      // 进行中离开：跳一跳标记出局 + 回合顺延；斗地主/五子棋直接判房间中断；
      // 真心话大冒险删掉我和我的 AI，人还够就继续转，被抽中的走了就重置回转盘
      if (room.kind === 'jumpjump') {
        const st = safeParse<JjTurnState>(room.stateJson, null as unknown as JjTurnState);
        if (st && Array.isArray(st.players)) {
          const player = st.players.find((p) => p.rowId === myMember.id);
          if (player) player.dead = true;
          if (st.turnRowId === myMember.id) {
            const fresh = await jjNextTurn(room, st);
            await db.gameMember.update({ where: { id: myMember.id }, data: { finished: true } }).catch(() => undefined);
            if (!fresh) return ok({ ended: true });
            const list3 = await membersOf(room.id);
            await broadcastRoom(fresh, list3, 'state');
            return ok();
          }
          const fresh2 = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st) } })) as GameRoomRow;
          await db.gameMember.update({ where: { id: myMember.id }, data: { finished: true } }).catch(() => undefined);
          const list4 = await membersOf(room.id);
          await broadcastRoom(fresh2, list4, 'state');
          return ok();
        }
        await db.gameMember.update({ where: { id: myMember.id }, data: { finished: true } });
        const list2 = await membersOf(room.id);
        if (list2.every((m) => m.finished)) {
          const ended = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended' } })) as GameRoomRow;
          await broadcastRoom(ended, list2, 'ended');
          return ok({ ended: true });
        }
        const fresh = (await db.gameRoom.findUniqueOrThrow({ where: { id: room.id } })) as GameRoomRow;
        await broadcastRoom(fresh, list2, 'state');
        return ok();
      }
      // 你画我猜中途走：删掉我和我的 AI（没人代跑不会卡局）；人还够 ≥2 继续——
      // 画者走了 → 跳下一轮（座位轮换顶上）；该猜的走了 → 顺延下家；选边阶段走了 → 剩下的人表态够了照常收口
      if (room.kind === 'drawguess') {
        const myAiIds = list.filter((m) => m.kind === 'ai' && m.ownerUserId === user.id).map((m) => m.id);
        const goneIds = new Set([myMember.id, ...myAiIds]);
        for (const id of goneIds) await db.gameMember.delete({ where: { id } }).catch(() => undefined);
        const rest = await membersOf(room.id);
        if (rest.length < 2) {
          const ended = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } })) as GameRoomRow;
          await gameSysMsg(room.id, '人太少，房间散了', gameRoomUserIds(rest));
          await broadcastRoom(ended, rest, 'ended');
          return ok({ ended: true });
        }
        const st = safeParse<DgState>(room.stateJson, null as unknown as DgState);
        if (st) {
          const sorted = [...rest].sort((a, b) => a.seat - b.seat);
          const drawerGone = !!st.drawerRowId && goneIds.has(st.drawerRowId);
          if (st.phase === 'roles') {
            for (const id of goneIds) delete st.prefs[id];
            if (sorted.every((m) => st.prefs[m.id])) dgResolveRoles(st, sorted);
          } else if (drawerGone && (st.phase === 'wordPick' || st.phase === 'drawing' || st.phase === 'reveal')) {
            // 画者走了：reveal/wordPick/drawing 一律跳下一轮（座位轮换顶上）
            dgStartNextRound(st, sorted);
          } else if (st.phase === 'drawing') {
            // v4.9.68 抢答制：走的人的「过」与猜次清掉；剩下的人全过了 → 提前亮词
            st.passes = (Array.isArray(st.passes) ? st.passes : []).filter((id) => !goneIds.has(id));
            const counts: Record<string, number> = {};
            for (const [k, v] of Object.entries(st.guessCounts ?? {})) if (!goneIds.has(k)) counts[k] = v;
            st.guessCounts = counts;
            const guessers = sorted.filter((m) => m.id !== st.drawerRowId);
            if (guessers.length > 0 && guessers.every((m) => st.passes.includes(m.id))) {
              const fresh = await dgReveal(room, st, sorted, null);
              await gameSysMsg(room.id, `大家都过了——直接亮词：${st.word ?? ''}`, gameRoomUserIds(sorted));
              await broadcastRoom(fresh, rest, 'state');
              return ok();
            }
          }
          const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
          await broadcastRoom(fresh, rest, 'state');
          return ok();
        }
        const fresh = (await db.gameRoom.findUniqueOrThrow({ where: { id: room.id } })) as GameRoomRow;
        await broadcastRoom(fresh, rest, 'state');
        return ok();
      }
      // 谁是卧底中途走：删掉我和我的 AI（没人代跑不会卡局）；走的人记作出局、不复活。
      // 卧底全走 → 平民赢；存活 <3 → 按现有点票判定/判平民赢收局；人还够 → 本轮重新描述
      // （reveal 期走人照常揭晓收口，deal 期走人直接开描述）。房主离开照旧 = 房散（上方分支）。
      if (room.kind === 'undercover') {
        const myAiIds = list.filter((m) => m.kind === 'ai' && m.ownerUserId === user.id).map((m) => m.id);
        const goneIds = new Set([myMember.id, ...myAiIds]);
        for (const id of goneIds) await db.gameMember.delete({ where: { id } }).catch(() => undefined);
        const rest = await membersOf(room.id);
        const sortedRest = [...rest].sort((a, b) => a.seat - b.seat);
        const st = safeParse<UcState>(room.stateJson, null as unknown as UcState);
        if (!st || !st.assignments || st.phase === 'over') {
          // 没开过局/已终局：人 <3 房间直接散，否则照常坐等（等房主重开/收尾）
          if (rest.length < 3) {
            const ended0 = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } })) as GameRoomRow;
            await gameSysMsg(room.id, '人太少，房间散了', gameRoomUserIds(rest));
            await broadcastRoom(ended0, rest, 'ended');
            return ok({ ended: true });
          }
          const fresh0 = (await db.gameRoom.findUniqueOrThrow({ where: { id: room.id } })) as GameRoomRow;
          await broadcastRoom(fresh0, rest, 'state');
          return ok();
        }
        for (const id of goneIds) if (!st.outRowIds.includes(id)) st.outRowIds.push(id);
        const votes: Record<string, { to: string }> = {};
        for (const [k, v] of Object.entries(st.votes ?? {})) {
          if (k && !goneIds.has(k) && v?.to && !goneIds.has(v.to)) votes[k] = v;
        }
        st.votes = votes;
        const alive = ucAliveOf(sortedRest, st);
        const aliveUc = alive.filter((m) => st.assignments[m.id] === 'undercover');
        if (aliveUc.length === 0) {
          const ended = await ucEndGame(room, st, sortedRest, 'civilians');
          return ok({ ended: true, room: gameRoomView(ended, sortedRest, user.id) });
        }
        if (alive.length < 3) {
          // 人太少开不了下一轮：按现有点票判定（能投出卧底也判平民赢）或直接判平民赢——
          // 弃局不奖励卧底（机主口径「按现有点票判定或判平民赢」）
          const ended = await ucEndGame(room, st, sortedRest, 'civilians');
          return ok({ ended: true, room: gameRoomView(ended, sortedRest, user.id) });
        }
        if (st.phase === 'deal') {
          ucEnterDescribe(st);
          const fresh = await persistUc(room, st);
          const first = ucAliveOf(sortedRest, st)[0] ?? null;
          await gameSysMsg(room.id, `有成员离开——第 ${st.round} 轮描述开始，从 ${first?.name ?? ''} 说起`, gameRoomUserIds(sortedRest));
          await broadcastRoom(fresh, rest, 'state');
          return ok();
        }
        if (st.phase === 'reveal') {
          await ucAfterReveal(room, st, sortedRest);
          return ok();
        }
        // describe / vote 期走人：本轮重新描述（这轮已说的清掉、票清掉，轮次不烧）
        st.descriptions = st.descriptions.filter((d) => d.round !== st.round);
        ucEnterDescribe(st);
        const fresh = await persistUc(room, st);
        const first = ucAliveOf(sortedRest, st)[0] ?? null;
        await gameSysMsg(room.id, `有成员离开——第 ${st.round} 轮重新描述，从 ${first?.name ?? ''} 说起`, gameRoomUserIds(sortedRest));
        await broadcastRoom(fresh, rest, 'state');
        return ok();
      }
      // 骗子酒馆中途走：记出局不复活；轮到 TA 的环节顺延/重发一轮；
      // 只剩一人 → 收局结算。房主离开照旧 = 房散（上方分支）。
      if (room.kind === 'liarbar') {
        const st = safeParse<LbState>(room.stateJson, null as unknown as LbState);
        if (!st || !Array.isArray(st.order) || st.phase === 'over') {
          const ended0 = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } })) as GameRoomRow;
          await broadcastRoom(ended0, list, 'ended');
          return ok({ ended: true });
        }
        const r = lbLeave(st, myMember.id);
        if (r.ended) {
          const fresh = await persistLb(room, st);
          const ended = await lbSettleIfOver(room, st, members) ?? fresh;
          if (ended.status !== 'ended') {
            const endedForce = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } })) as GameRoomRow;
            await broadcastRoom(endedForce, list, 'ended');
            return ok({ ended: true });
          }
          return ok({ ended: true });
        }
        const fresh = await persistLb(room, st);
        const rest = await membersOf(room.id);
        if (r.sys) await gameSysMsg(room.id, `${myProfile.nickname} 离开，${r.sys}`, gameRoomUserIds(rest));
        await broadcastRoom(fresh, rest, 'state');
        return ok();
      }
      // 大富翁中途走：记破产离场（地契归还银行），轮到 TA 的环节顺延；
      // 只剩一人 → 收局结算。房主离开照旧 = 房散（上方分支）。
      if (room.kind === 'monopoly') {
        const st = safeParse<MonoState>(room.stateJson, null as unknown as MonoState);
        if (!st || !Array.isArray(st.order) || st.phase === 'over') {
          const ended0 = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } })) as GameRoomRow;
          await broadcastRoom(ended0, list, 'ended');
          return ok({ ended: true });
        }
        monoNameResolver((id) => list.find((m) => m.id === id)?.name ?? id);
        const r = monoLeave(st, myMember.id);
        const fresh = await persistMono(room, st);
        if (r.ended) {
          const ended = await monoSettleIfOver(room, st, members) ?? fresh;
          if (ended.status !== 'ended') {
            const endedForce = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } })) as GameRoomRow;
            await broadcastRoom(endedForce, list, 'ended');
            return ok({ ended: true });
          }
          return ok({ ended: true });
        }
        const rest = await membersOf(room.id);
        if (r.sys) await gameSysMsg(room.id, `${myProfile.nickname} 离开，${r.sys}`, gameRoomUserIds(rest));
        await broadcastRoom(fresh, rest, 'state');
        return ok();
      }
      // 飞行棋中途走：飞机全部撤出航路，轮到 TA 的环节顺延；只剩一人 → 收局结算
      if (room.kind === 'aeroplane') {
        const st = safeParse<ApState>(room.stateJson, null as unknown as ApState);
        if (!st || !Array.isArray(st.order) || st.phase === 'over') {
          const ended0 = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } })) as GameRoomRow;
          await broadcastRoom(ended0, list, 'ended');
          return ok({ ended: true });
        }
        apNameResolver((id) => list.find((m) => m.id === id)?.name ?? id);
        const r = apLeave(st, myMember.id);
        const fresh = await persistAp(room, st);
        if (r.ended) {
          const ended = await apSettleIfOver(room, st, members) ?? fresh;
          if (ended.status !== 'ended') {
            const endedForce = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } })) as GameRoomRow;
            await broadcastRoom(endedForce, list, 'ended');
            return ok({ ended: true });
          }
          return ok({ ended: true });
        }
        const rest = await membersOf(room.id);
        if (r.sys) await gameSysMsg(room.id, `${myProfile.nickname} 离开，${r.sys}`, gameRoomUserIds(rest));
        await broadcastRoom(fresh, rest, 'state');
        return ok();
      }
      // 斗地主/五子棋中途走 = 桌散（双人棋局少一人无法继续）
      const ended = (await db.gameRoom.update({ where: { id: room.id }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } })) as GameRoomRow;
      await gameSysMsg(room.id, `${myProfile.nickname} 离开，对局中断`, gameRoomUserIds(list));
      await broadcastRoom(ended, list, 'ended');
      return ok({ ended: true });
    }
    return ok();
  }

  if (action === 'state') {
    return ok({ room: gameRoomView(room, members, user.id) });
  }

  return fail('未知操作');
}

/** 匹配成局：真人入座 → 缺口补 AI 路人 → 直接开局（v4.9.65 四款游戏按注册表人数成局；
 *  v4.9.118 按玩家所选人数 size 成局——缺省回落注册表 matchSize） */
async function createMatchedRoom(kind: GameKind, userIds: string[], size: number = gameKindMatchSize(kind)): Promise<Response> {
  const target = normalizeMatchSize(kind, size);
  const present = [...new Set(userIds)].slice(0, target);
  if (present.length === 0) return fail('匹配失败');
  const hostProfile = await ensureProfile(present[0], null);
  const room = (await db.gameRoom.create({ data: { kind, hostUserId: present[0], status: 'waiting', isMatch: true } })) as GameRoomRow;
  const usedNames = new Set<string>();
  let seat = 0;
  for (const uid of present) {
    const p = await ensureProfile(uid, null);
    await db.gameMember.create({
      data: { roomId: room.id, userId: uid, kind: 'user', seat: seat++, name: p.nickname, avatar: wxDisplayAvatar(p) },
    });
  }
  // 缺口补 AI 路人（归属人轮转给在场真人；人数按玩家所选人数 / 注册表 matchSize）
  let members = (await db.gameMember.findMany({ where: { roomId: room.id } })) as GameMemberRow[];
  while (members.length < target) {
    const ai = strangerAiMember(present, usedNames, kind);
    await db.gameMember.create({
      data: {
        roomId: room.id, userId: present[0], kind: 'ai', seat: members.length,
        name: String(ai.name), avatar: '', charSnapshot: String(ai.snapshot),
        ownerUserId: present[members.length % present.length], localCharId: null,
      },
    });
    members = (await db.gameMember.findMany({ where: { roomId: room.id } })) as GameMemberRow[];
  }
  // 直接开局
  const seed = `g${room.id}-${Date.now().toString(36)}`;
  const patch: Record<string, unknown> = { seed, status: 'playing' };
  if (kind === 'ddz') {
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    const st = initDdz(seed, sorted.map((m) => m.id), sorted.map((m) => m.name));
    patch.stateJson = JSON.stringify(st);
  } else if (kind === 'gomoku') {
    patch.stateJson = JSON.stringify(initGomoku());
  } else if (kind === 'drawguess') {
    patch.stateJson = JSON.stringify(initDgState());
  } else if (kind === 'undercover') {
    // v4.9.70 谁是卧底：匹配成局直接发词进 deal（5s 看门狗自动开描述）。
    // v4.9.118：按所选人数定卧底数（≥7 人 2 个卧底，其余 1 个），并写进 ucCfg——「再来一局」照同一
    // 人数/配置重开。v4.9.119 机主令「匹配成局的卧底桌没有白板，可在 5 人以上随机加 1 个」：
    // ≥5 人五成概率带 1 个白板；匹配人数下限 3（2 人桌互投必平票，已禁）
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    const n = sorted.length;
    const ucN = n >= 7 ? 2 : 1;
    const bkN = n >= 5 && Math.random() < 0.5 ? 1 : 0;
    const st = initUcState();
    ucDeal(st, sorted.map((m) => m.id), { undercover: ucN, blanks: bkN });
    st.ucCfg = { civilians: Math.max(2, n - ucN - bkN), undercover: ucN, blanks: bkN };
    patch.stateJson = JSON.stringify(st);
  } else if (kind === 'liarbar') {
    // v4.9.113 骗子酒馆匹配成局：直接开桌（座位 0 先出牌）
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    patch.stateJson = JSON.stringify(lbInit(sorted.map((m) => m.id)));
  } else if (kind === 'monopoly') {
    // v4.9.117 大富翁匹配成局：直接开桌（座位 0 先掷骰）
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    monoNameResolver((id) => sorted.find((m) => m.id === id)?.name ?? id);
    patch.stateJson = JSON.stringify(monoInit(sorted.map((m) => m.id)));
  } else if (kind === 'aeroplane') {
    // v4.9.123 飞行棋匹配成局：直接开桌（座位 0 先掷骰）
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    apNameResolver((id) => sorted.find((m) => m.id === id)?.name ?? id);
    patch.stateJson = JSON.stringify(apInit(sorted.map((m) => m.id)));
  } else if (kind === 'wordcards') {
    // v4.9.114 根修：词卡匹配成局此前落进跳一跳房态（createMatchedRoom 漏 wordcards 分支）——
    // 匹配的词卡房拿到的是 jj 回合态，客户端 wc 视图渲染不出来。补上正经 wc 初始态。
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    const deal = wcServerDeal();
    const turnOrder = sorted.map((m) => m.id);
    patch.stateJson = JSON.stringify({
      round: 1,
      totalTurns: turnOrder.length * 2,
      builderRowId: turnOrder[0],
      turnOrder,
      hand: deal.hand,
      targetIds: [],
      targets: deal.targets,
      stage: 'building',
      sentence: '',
      votes: {},
      scores: Object.fromEntries(turnOrder.map((id) => [id, 0])),
      made: [],
      phaseAt: Date.now(),
      turnSeq: 1,
    } as WcStateLite);
  } else {
    // v4.9.60 跳一跳匹配成局也用回合制：座位 0 先跳
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    patch.stateJson = JSON.stringify({
      turnRowId: sorted[0]?.id ?? '',
      phaseAt: Date.now(),
      players: sorted.map((m) => ({ rowId: m.id, blockIdx: 0, score: 0, dead: false })),
    });
  }
  const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: patch })) as GameRoomRow;
  const finalMembers = (await db.gameMember.findMany({ where: { roomId: room.id } })) as GameMemberRow[];
  const matchMsg = kind === 'ddz'
    ? '匹配成功！先叫地主'
    : kind === 'gomoku'
      ? '匹配成功！座位在前者执黑先行，连五获胜'
      : kind === 'drawguess'
        ? '匹配成功！先选想画还是想猜，开画！'
        : kind === 'undercover'
          ? '匹配成功！词已发到手上，开描述！'
        : kind === 'liarbar'
          ? '匹配成功！骗子酒馆开桌——每人一把左轮，谁先中弹谁出局！'
        : kind === 'monopoly'
          ? '匹配成功！大富翁开桌——掷骰买地收租，撑到最后不破产就是赢家！'
          : kind === 'aeroplane'
            ? '匹配成功！飞行棋开桌——掷 6 起飞，先把 4 架飞机送到中心！'
            : '匹配成功！轮流跳跃，跳完一格换下家';
  await gameSysMsg(room.id, matchMsg, gameRoomUserIds(finalMembers));
  await broadcastRoom(fresh, finalMembers, 'matched');
  return ok({ room: gameRoomView(fresh, finalMembers, hostProfile.userId) });
}
