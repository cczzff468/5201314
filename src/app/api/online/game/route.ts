/**
 * 联机游戏（v4.9.44 跳一跳/斗地主 → v4.9.65 五子棋/真心话大冒险）：
 * GET  /api/online/game → 我进行中的房间（个性化：斗地主手牌只下发本人/我代跑的 AI）
 * POST /api/online/game {action}
 *  - create {kind}              建房（host 座位 0）
 *  - invite {roomId, peerId}    邀联机好友（SSE 'game' invite + 息屏 Web Push）
 *  - addAi {roomId, member}      host 拉自己的 AI 角色（快照 + ownerUserId=我）
 *  - removeMember {roomId, memberRowId}
 *  - accept {roomId}             受邀加入（waiting 房）
 *  - start   {roomId}           host 开局：跳一跳发种子全员竞速；斗地主服务端发牌（权威态）；
 *                                 五子棋初始化棋盘（座位 0 执黑先行）；真心话大冒险初始化转盘态
 *  - restart {roomId}           再来一局（ended 房）
 *  - jumpScore {roomId, score}  跳一跳本人比分上报（全员广播）
 *  - aiScore  {roomId, memberRowId, score, finished} AI 比分（归属人代报）
 *  - finishRun {roomId}          本人死亡定格；全员跑完 → 结算排名 + ended
 *  - ddzBid / ddzPass / ddzPlay {roomId, memberRowId, ...}  斗地主行动（本人或 AI 归属人）
 *  - gmMove {roomId, memberRowId, x, y}  五子棋落子（回合+空位校验 → 连五/平局结算）
 *  - tdSpin {roomId}             真心话大冒险转盘（服务端随机「谁+真心话/大冒险」，官方题库先落，
 *                                 房里 AI 出题人可在前端 LLM 升级一次）
 *  - tdQuestion {roomId, question}  出题 AI 归属人升级题目（每轮限一次）
 *  - tdAnswer {roomId, rowId, answer, skipped}  被抽中者作答/放弃（skipped=true 服务端配惩罚）
 *  - leave   {roomId}
 *  - match   {kind}             匹配陌生人（15s 凑不满 → 自动补 AI 路人开局）
 *  - cancelMatch {kind}
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { isUserOnline, pushToUsers, rateAllow } from '@/lib/server/online-bus';
import { pushToUser } from '@/lib/server/push-send';
import { areFriends, directConvKey, ensureProfile, fail, ok, safeParse, walletGain, walletSpend, wxDisplayAvatar } from '@/lib/server/online-core';
import {
  gameConvKey, gameRoomUserIds, gameRoomView, matchQueue, queueSweep, removeFromQueue,
  strangerAiMember, sweepStaleGameRooms, myActiveGameRoom, ddzHistoryFor, ddzLeaderboardFor,
  jjHistoryFor, jjLeaderboardFor, gmHistoryFor, gmLeaderboardFor, gameKindCap, gameKindMatchSize,
  type GameMemberRow, type GameRoomRow, type GameKind,
} from '@/lib/server/game-core';
import { applyBid, applyPass, applyPlay, finalizeBidding, initDdz, type CardId, type DdzState } from '@/lib/games/ddz';
import { gmApplyMove, initGomoku, type GomokuState } from '@/lib/games/gomoku';
import {
  initTdState, pickFromBank, pickTdTarget,
  TD_DARE_BANK, TD_PENALTIES, TD_TRUTH_BANK, type TdState,
} from '@/lib/games/truthdare';
import { gameKindName, isGameKindId } from '@/lib/games/game-kinds';

export const dynamic = 'force-dynamic';

const GAME_TEXT_MAX = 200;

/** v4.9.60 跳一跳回合制房态（stateJson 形状）：turnRowId = 当前行动座位 */
interface JjTurnState {
  turnRowId: string;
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
  const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
  return fresh;
}

function roomCap(kind: string): number {
  return gameKindCap(kind);
}

/** 服务端随机真心话/大冒险题目（官方题库） */
function tdBankQuestion(qType: 'truth' | 'dare'): string {
  return pickFromBank(qType === 'truth' ? TD_TRUTH_BANK : TD_DARE_BANK);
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
  if (action === 'match' || action === 'cancelMatch') {
    const kind = String(body.kind ?? '') as GameKind;
    if (!isGameKindId(kind)) return fail('游戏类型无效');
    if (action === 'cancelMatch') {
      removeFromQueue(kind, user.id);
      return ok();
    }
    if (await myActiveGameRoom(user.id)) return fail('你已经在游戏房间里了，先退出再来匹配');
    const q = queueSweep(kind);
    const others = q.filter((e) => e.userId !== user.id);
    const need = Math.max(1, gameKindMatchSize(kind) - 1); // 凑满真人局基准（差 1 人即成局）
    if (others.length >= need) {
      const picked = others.slice(0, need).map((e) => e.userId);
      removeFromQueue(kind, user.id);
      for (const uid of picked) removeFromQueue(kind, uid);
      return createMatchedRoom(kind, [user.id, ...picked]);
    }
    // 入队 + 15s 兜底定时器（到点凑不满 → 补 AI 路人开局）
    removeFromQueue(kind, user.id);
    const entry = { userId: user.id, at: Date.now(), timer: null as ReturnType<typeof setTimeout> | null };
    entry.timer = setTimeout(() => {
      try {
        void (async () => {
          const list = queueSweep(kind).filter((e) => e.userId !== user.id);
          const present = [user.id, ...list.map((e) => e.userId)].slice(0, gameKindMatchSize(kind));
          for (const uid of present) removeFromQueue(kind, uid);
          if (present.length <= 1 && (await myActiveGameRoom(user.id))) return;
          await createMatchedRoom(kind, present);
        })();
      } catch {
        /* 定时兜底失败静默 */
      }
    }, 15_000);
    const arr = matchQueue.get(kind) ?? [];
    arr.push(entry);
    matchQueue.set(kind, arr);
    return ok({ queued: true, players: others.length + 1 });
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
        const ai = strangerAiMember([user.id], usedNames);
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
        const ai = strangerAiMember([user.id], usedNames);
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
    } else if (room.kind === 'truthdare') {
      // v4.9.65 真心话大冒险：≥2 人即可开（情侣双人局是主场景，不强制补位）
      if (list.length < 2) return fail('至少要 2 个人才能开始（可以邀好友或添加 AI）');
      patch.stateJson = JSON.stringify(initTdState());
    } else {
      // v4.9.60 跳一跳改回合制（机主令全清单）：开局初始化回合态——全员站 0 号格，
      // 座位 0 先跳；每人跳一格换下家，出局者观战，全员出局结算
      const sorted = [...list].sort((a, b) => a.seat - b.seat);
      patch.stateJson = JSON.stringify({
        turnRowId: sorted[0]?.id ?? '',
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
        : room.kind === 'truthdare'
          ? '真心话大冒险开始：点转盘抽人，真心话/大冒险随机定'
          : '跳一跳开始：轮流跳跃，跳完一格换下家';
    await gameSysMsg(room.id, startMsg, gameRoomUserIds(finalMembers));
    await broadcastRoom(fresh, finalMembers, 'started');
    return ok({ room: gameRoomView(fresh, finalMembers, user.id) });
  }

  // ---------- v4.9.60 跳一跳回合制行动（跳格 / 出局上报 → 回合顺延） ----------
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

  // ---------- v4.9.65 真心话大冒险（转盘 / 出题人升级 / 作答·放弃） ----------
  if (action === 'tdSpin') {
    if (room.kind !== 'truthdare' || room.status !== 'playing') return fail('状态不对');
    if (!myMember) return fail('你不在房间里', 403);
    const st = safeParse<TdState>(room.stateJson, null as unknown as TdState);
    if (!st) return fail('状态损坏');
    if (st.phase === 'asking') return fail('上一题还没答完呢');
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    if (sorted.length < 2) return fail('人太少，转不起来');
    const aiMembers = sorted.filter((m) => m.kind === 'ai');
    const asker = aiMembers.length > 0 ? aiMembers[Math.floor(Math.random() * aiMembers.length)] : null;
    const qType: 'truth' | 'dare' = Math.random() < 0.55 ? 'truth' : 'dare';
    const targetRowId = pickTdTarget(sorted, st.targetRowId);
    const target = sorted.find((m) => m.id === targetRowId) ?? sorted[0];
    st.phase = 'asking';
    st.turnSeq += 1;
    st.targetRowId = target.id;
    st.qType = qType;
    st.askerRowId = asker?.id ?? null;
    st.question = tdBankQuestion(qType);
    st.qUpgraded = false;
    const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
    await gameSysMsg(room.id, `轮盘转向了 ${target.name} —— ${qType === 'truth' ? '真心话' : '大冒险'}：${st.question}`, gameRoomUserIds(sorted));
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, sorted, user.id) });
  }

  if (action === 'tdQuestion') {
    if (room.kind !== 'truthdare' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<TdState>(room.stateJson, null as unknown as TdState);
    if (!st || st.phase !== 'asking') return fail('现在不在出题环节');
    if (st.qUpgraded) return fail('这题已经升级过了');
    const asker = st.askerRowId ? memberById(st.askerRowId) : null;
    if (!asker || asker.kind !== 'ai') return fail('本题没有 AI 出题人');
    if (asker.ownerUserId !== user.id) return fail('只有出题 AI 的归属人可以升级题目', 403);
    const question = String(body.question ?? '').trim().slice(0, 120);
    if (question.length < 6) return fail('题目太短了');
    st.question = question;
    st.qUpgraded = true;
    const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
    await gameSysMsg(room.id, `${asker.name} 想了一道更走心的题：${question}`, gameRoomUserIds(members));
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, members, user.id) });
  }

  if (action === 'tdAnswer' || action === 'tdSkip') {
    if (room.kind !== 'truthdare' || room.status !== 'playing') return fail('状态不对');
    const st = safeParse<TdState>(room.stateJson, null as unknown as TdState);
    if (!st || st.phase !== 'asking' || !st.targetRowId) return fail('现在没人被抽中');
    const target = memberById(st.targetRowId);
    if (!target) return fail('被抽中的成员不在了');
    const rowId = String(body.rowId ?? target.id);
    if (rowId !== target.id) return fail('只能替被抽中的人作答');
    const iOwn = (target.kind === 'user' && target.userId === user.id) || (target.kind === 'ai' && target.ownerUserId === user.id);
    if (!iOwn) return fail('不是你的答题位', 403);
    const skipped = action === 'tdSkip' || body.skipped === true;
    let answer = String(body.answer ?? '').trim().slice(0, 400);
    if (skipped) {
      if (answer) return fail('放弃了就别填答案啦');
      answer = `放弃了这题，接受惩罚：${pickFromBank(TD_PENALTIES)}`;
    } else if (answer.length === 0) {
      return fail('答案不能为空');
    }
    st.log.push({ rowId: target.id, qType: st.qType ?? 'truth', question: st.question, askerRowId: st.askerRowId, answer, skipped, at: Date.now() });
    if (st.log.length > 20) st.log = st.log.slice(-20);
    st.phase = 'idle';
    st.targetRowId = null;
    st.qType = null;
    st.askerRowId = null;
    st.question = '';
    st.qUpgraded = false;
    const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st), updatedAt: new Date() } })) as GameRoomRow;
    await gameSysMsg(room.id, skipped ? `${target.name} ${answer}` : `${target.name}：${answer}`, gameRoomUserIds(members));
    await broadcastRoom(fresh, undefined, 'state');
    return ok({ room: gameRoomView(fresh, members, user.id) });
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
      // 真心话大冒险中途走：删掉我和我的 AI（没人代答不会卡住）；人还够 ≥2 继续转，
      // 被抽中的恰是离开者 → 本轮作废重置回转盘；人不够 → 散场
      if (room.kind === 'truthdare') {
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
        const st = safeParse<TdState>(room.stateJson, null as unknown as TdState);
        if (st && st.phase === 'asking' && st.targetRowId && goneIds.has(st.targetRowId)) {
          st.log.push({ rowId: myMember.id, qType: st.qType ?? 'truth', question: st.question, askerRowId: st.askerRowId, answer: '（离开了本局）', skipped: true, at: Date.now() });
          st.phase = 'idle';
          st.targetRowId = null;
          st.qType = null;
          st.askerRowId = null;
          st.question = '';
          st.qUpgraded = false;
        } else if (st && st.phase === 'asking' && st.askerRowId && goneIds.has(st.askerRowId)) {
          st.askerRowId = null; // 出题人走了，官方题继续
        }
        const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: { stateJson: JSON.stringify(st ?? {}) , updatedAt: new Date() } })) as GameRoomRow;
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

/** 匹配成局：真人入座 → 缺口补 AI 路人 → 直接开局（v4.9.65 四款游戏按注册表人数成局） */
async function createMatchedRoom(kind: GameKind, userIds: string[]): Promise<Response> {
  const present = [...new Set(userIds)].slice(0, gameKindMatchSize(kind));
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
  // 缺口补 AI 路人（归属人轮转给在场真人；人数按游戏注册表 matchSize）
  const target = gameKindMatchSize(kind);
  let members = (await db.gameMember.findMany({ where: { roomId: room.id } })) as GameMemberRow[];
  while (members.length < target) {
    const ai = strangerAiMember(present, usedNames);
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
  } else if (kind === 'truthdare') {
    patch.stateJson = JSON.stringify(initTdState());
  } else {
    // v4.9.60 跳一跳匹配成局也用回合制：座位 0 先跳
    const sorted = [...members].sort((a, b) => a.seat - b.seat);
    patch.stateJson = JSON.stringify({
      turnRowId: sorted[0]?.id ?? '',
      players: sorted.map((m) => ({ rowId: m.id, blockIdx: 0, score: 0, dead: false })),
    });
  }
  const fresh = (await db.gameRoom.update({ where: { id: room.id }, data: patch })) as GameRoomRow;
  const finalMembers = (await db.gameMember.findMany({ where: { roomId: room.id } })) as GameMemberRow[];
  const matchMsg = kind === 'ddz'
    ? '匹配成功！先叫地主'
    : kind === 'gomoku'
      ? '匹配成功！座位在前者执黑先行，连五获胜'
      : kind === 'truthdare'
        ? '匹配成功！点转盘开始真心话大冒险'
        : '匹配成功！轮流跳跃，跳完一格换下家';
  await gameSysMsg(room.id, matchMsg, gameRoomUserIds(finalMembers));
  await broadcastRoom(fresh, finalMembers, 'matched');
  return ok({ room: gameRoomView(fresh, finalMembers, hostProfile.userId) });
}
