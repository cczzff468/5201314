/**
 * 联机增量同步（SSE 掉线兜底轮询，客户端每 ~12s 一次；顺带刷 lastSeenAt 与过期清算）：
 * GET /api/online/sync?since=ISO时间戳
 * → {cursor, messages（我的全部会话 since 之后新消息，≤200 条）, requests, friends, groups,
 *    wallet, listenRoom, aiTasks（90s 内未完成的我的 AI 回合任务）}
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { isUserOnline, callSignalsFor } from '@/lib/server/online-bus';
import {
  CALL_RING_TIMEOUT_MS, callToJson, directConvKey, ensureProfile, ensureWallet, groupConvKey,
  listenConvKey, listenRoomJson, msgToJson, ok, sweepExpiredCards, sweepStaleListenRooms, sweepStaleCalls, accountsOf, displayAvatarFor,
} from '@/lib/server/online-core';
import { gameRoomView } from '@/lib/server/game-core';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return Response.json({ ok: false, error: '未登录' }, { status: 401 });
  const me = await ensureProfile(user.id, user.name);
  // v4.9.35 名片账号用注册账号（机主令「账号不要单独弄一个」）：sync 的 me 附带登录账号
  // （auth.name / 邮箱前缀；旧版漏了 account → 名片回退 6 位搜索码 = 「单独弄一个账号」观感）
  const myAccount = (await accountsOf([user.id])).get(user.id) ?? '';
  await db.onlineProfile.update({ where: { userId: user.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);

  // 我的全部会话键：好友单聊 + 我在的群 + 我的一起听房间（v136：含 ListenMember 身份的房间）
  const ships = await db.friendship.findMany({ where: { OR: [{ userA: user.id }, { userB: user.id }] } });
  const convKeys = ships.map((s) => directConvKey(s.userA, s.userB));
  const myGroups = await db.onlineGroupMember.findMany({ where: { kind: 'user', userId: user.id }, select: { groupId: true } });
  for (const g of myGroups) convKeys.push(groupConvKey(g.groupId));
  const myRooms = await db.listenRoom.findMany({
    where: { status: 'active', OR: [{ hostId: user.id }, { peerId: user.id }] },
  });
  const myMemberRooms = await db.listenMember.findMany({ where: { userId: user.id }, select: { roomId: true } });
  const memberRoomIds = myMemberRooms.map((m) => m.roomId).filter((rid) => !myRooms.some((r) => r.id === rid));
  if (memberRoomIds.length > 0) {
    const extra = await db.listenRoom.findMany({ where: { id: { in: memberRoomIds }, status: 'active' } });
    myRooms.push(...extra);
  }
  for (const r of myRooms) convKeys.push(listenConvKey(r.id));

  // v4.9.44 游戏房间：我进行中的房间 → 聊天会话键（SSE 丢帧兑底）
  const myGameRoomIds = await db.gameMember.findMany({
    where: { OR: [{ kind: 'user', userId: user.id }, { kind: 'ai', ownerUserId: user.id }] },
    select: { roomId: true },
  });
  if (myGameRoomIds.length > 0) {
    const activeGameRooms = await db.gameRoom.findMany({
      where: { id: { in: myGameRoomIds.map((m) => m.roomId) }, status: { in: ['waiting', 'playing'] } },
    });
    for (const gr of activeGameRooms) convKeys.push(`k:${gr.id}`);
  }

  const sinceParam = req.nextUrl.searchParams.get('since');
  let since = sinceParam ? new Date(sinceParam) : new Date(0);
  if (Number.isNaN(since.getTime())) since = new Date(0);

  let messages: Record<string, unknown>[] = [];
  if (convKeys.length > 0) {
    const rows = await db.onlineMessage.findMany({
      where: { convKey: { in: convKeys }, createdAt: { gt: since } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    messages = rows.map(msgToJson);
  }

  // 好友列表（在线状态；档案一次批量查，避免逐好友 N+1）
  // v134 亲密度：msgCount/streakDays/firstMsgAt 随 Friendship 行带上（客户端算等级）
  const friendIds = ships.map((s) => (s.userA === user.id ? s.userB : s.userA));
  const shipById = new Map(ships.map((s) => [s.userA === user.id ? s.userB : s.userA, s]));
  const profileRows = await db.onlineProfile.findMany({ where: { userId: { in: friendIds } } });
  const profileById = new Map(profileRows.map((p) => [p.userId, p]));
  // v144 联机 ID = 账号：好友列表附带登录账号（界面不再展示 6 位玩家ID）
  const accountById = await accountsOf(friendIds);
  const friends: Array<Record<string, unknown>> = [];
  for (const fid of friendIds) {
    const p = profileById.get(fid);
    if (!p) continue;
    const ship = shipById.get(fid);
    const online = isUserOnline(fid) || Date.now() - p.lastSeenAt.getTime() < 45_000;
    // v136 批次四：正在听的歌（60s 内有效：nowPlayingAt 窗口）
    const npAlive = p.nowPlayingAt && Date.now() - p.nowPlayingAt.getTime() < 60_000 ? p.nowPlaying : '';
    friends.push({
      userId: fid, nickname: p.nickname, avatar: p.avatar, wxAvatar: p.wxAvatar, qqAvatar: p.qqAvatar, infoAvatar: p.infoAvatar, musicAvatar: p.musicAvatar,
      // v146 名字跟随平台：微信/QQ 槽位昵称（对方设备同步；App 内展示对应槽位名，改名后跟随）
      wxNickname: p.wxNickname, qqNickname: p.qqNickname,
      // v4.9.38 真实距离：位置授权态 + 粗坐标（一起听算相距公里数用）
      lat: p.lat, lng: p.lng, locShared: p.locSharedAt != null,
      // v146 好友来源 App（wx|qq）：客户端据此把单聊会话只放进对应 App（聊天记录按渠道隔离）
      srcApp: ship?.srcApp === 'qq' ? 'qq' : 'wx',
      signature: p.signature, searchCode: p.searchCode, account: accountById.get(fid) ?? '', online, lastSeenAt: p.lastSeenAt.toISOString(),
      msgCount: ship?.msgCount ?? 0,
      streakDays: ship?.streakDays ?? 0,
      firstMsgAt: ship?.firstMsgAt?.toISOString() ?? null,
      nowPlaying: npAlive || '',
    });
  }

  // v134 已读回执：我的单聊会话里「对端」的已读时间（渲染我末条消息的已读/未读用）
  const directKeys = ships.map((s) => directConvKey(s.userA, s.userB));
  const peerReadAt: Record<string, number> = {};
  if (directKeys.length > 0) {
    const readRows = await db.onlineConvRead.findMany({
      where: { convKey: { in: directKeys }, userId: { not: user.id } },
    });
    for (const r of readRows) peerReadAt[r.convKey] = r.lastReadAt.getTime();
  }

  // v146 我的已读位：刷新后按 lastReadAt 重算未读（旧版首轮 sync 把历史消息全部计为未读
  // → 角标「点进去清了、一刷新又回来」的根因）；随 convKey 全量下发
  const myReads: Record<string, number> = {};
  if (convKeys.length > 0) {
    const myReadRows = await db.onlineConvRead.findMany({
      where: { convKey: { in: convKeys }, userId: user.id },
    });
    for (const r of myReadRows) myReads[r.convKey] = r.lastReadAt.getTime();
  }

  // v146 卡片状态兑底：近期有状态变更的资金卡 → 带回其消息（SSE 'card' 丢帧/镜像整表覆盖把
  // 「已收款」打回「待收款」的根因补丁；客户端按 id 替换，不动未读/横幅）
  let cardUpdates: Array<Record<string, unknown>> = [];
  if (convKeys.length > 0) {
    const updatedCards = await db.onlineCard.findMany({
      where: { updatedAt: { gt: since }, messageId: { not: null } },
      take: 120,
      select: { messageId: true },
    });
    const msgIds = updatedCards.map((c) => c.messageId).filter((x): x is string => !!x);
    if (msgIds.length > 0) {
      const rows = await db.onlineMessage.findMany({
        where: { id: { in: msgIds }, convKey: { in: convKeys } },
      });
      cardUpdates = rows.map(msgToJson);
    }
  }

  // 待处理申请 + 近 90 天已处理（v4.9.35 添加历史与头像跟随平台：与 friends GET 同口径）
  const reqRows = await db.friendRequest.findMany({
    where: { OR: [{ fromUserId: user.id }, { toUserId: user.id }], createdAt: { gt: new Date(Date.now() - 90 * 24 * 3600 * 1000) } },
    orderBy: { createdAt: 'desc' }, take: 80,
  });
  const requests: Array<Record<string, unknown>> = [];
  for (const r of reqRows) {
    const otherId = r.fromUserId === user.id ? r.toUserId : r.fromUserId;
    const p = await db.onlineProfile.findUnique({ where: { userId: otherId } });
    const srcApp = r.srcApp === 'qq' ? 'qq' : 'wx';
    requests.push({
      id: r.id, direction: r.fromUserId === user.id ? 'out' : 'in', message: r.message,
      createdAt: r.createdAt.toISOString(), status: r.status, srcApp,
      user: p ? { userId: otherId, nickname: p.nickname, avatar: p.avatar, searchCode: p.searchCode, account: (await accountsOf([otherId])).get(otherId) ?? '', wxAvatar: p.wxAvatar, qqAvatar: p.qqAvatar, wxNickname: p.wxNickname, qqNickname: p.qqNickname, displayAvatar: displayAvatarFor(p, srcApp) } : { userId: otherId, nickname: '已注销用户', avatar: '', searchCode: '', account: '', displayAvatar: '' },
    });
  }

  // 群（含成员；群+成员各一次批量查，避免逐群 N+1）
  const groupIds = myGroups.map((g) => g.groupId);
  const groups: Array<Record<string, unknown>> = [];
  if (groupIds.length > 0) {
    const grpRows = await db.onlineGroup.findMany({ where: { id: { in: groupIds } } });
    const memberRows = await db.onlineGroupMember.findMany({ where: { groupId: { in: groupIds } }, orderBy: { joinedAt: 'asc' } });
    const grpById = new Map(grpRows.map((g) => [g.id, g]));
    const membersByGroup = new Map<string, typeof memberRows>();
    for (const m of memberRows) {
      const list = membersByGroup.get(m.groupId) ?? [];
      list.push(m);
      membersByGroup.set(m.groupId, list);
    }
    for (const gid of groupIds) {
      const grp = grpById.get(gid);
      if (!grp) continue;
      const members = membersByGroup.get(gid) ?? [];
      groups.push({
        id: grp.id, name: grp.name, avatar: grp.avatar, ownerId: grp.ownerId, announcement: grp.announcement,
        createdAt: grp.createdAt.toISOString(),
        members: members.map((m) => ({
          id: m.id, kind: m.kind, userId: m.userId, name: m.name, avatar: m.avatar,
          ownerUserId: m.ownerUserId, localCharId: m.localCharId, role: m.role,
          // v149 禁言到期（null/过去 = 未禁言）
          mutedUntil: m.mutedUntil ? m.mutedUntil.toISOString() : null,
          snapshot: m.kind === 'ai' ? JSON.parse(m.charSnapshot || '{}') : undefined,
        })),
      });
    }
  }

  // 钱包
  const wallet = await ensureWallet(user.id);

  // 一起听房间（v136：含 members，多房间时取最新一间）
  const activeRoom = myRooms.find((r) => r.status === 'active');
  const room = activeRoom
    ? await (async () => {
        const members = await db.listenMember.findMany({ where: { roomId: activeRoom.id }, orderBy: { joinedAt: 'asc' } });
        return listenRoomJson(activeRoom, members);
      })()
    : null;

  // v4.9.44 我进行中的游戏房间（个性化视图：斗地主手牌只下发本人/我代跑的 AI）
  // v4.9.49 已结束房间保留 10 分钟窗口（结算面板「再来一局」期间 sync 不脱落；成员 leave 即刻脱落）
  let gameRoom: Record<string, unknown> | null = null;
  const endedKeepFrom = new Date(Date.now() - 10 * 60_000);
  const activeGameRoomRows = await db.gameRoom.findMany({
    where: {
      OR: [
        { status: { in: ['waiting', 'playing'] } },
        { status: 'ended', updatedAt: { gt: endedKeepFrom } },
      ],
    },
    orderBy: { updatedAt: 'desc' },
    take: 60,
  });
  for (const gr of activeGameRoomRows) {
    const gm = await db.gameMember.findFirst({
      where: { roomId: gr.id, OR: [{ kind: 'user', userId: user.id }, { kind: 'ai', ownerUserId: user.id }] },
    });
    if (!gm) continue;
    const gMembers = await db.gameMember.findMany({ where: { roomId: gr.id }, orderBy: { seat: 'asc' } });
    gameRoom = gameRoomView(gr, gMembers, user.id);
    break;
  }

  // 我的 AI 回合任务（90s 内未完成）
  const taskDeadline = new Date(Date.now() - 90_000);
  const aiTasks = await db.aiTurnTask.findMany({
    where: { ownerUserId: user.id, done: false, createdAt: { gt: taskDeadline } },
    orderBy: { createdAt: 'asc' }, take: 10,
  });

  // v136 批次五：朋友圈 AI 互动任务（5 分钟内未完成，推给发布者浏览器执行）
  const momentTaskDeadline = new Date(Date.now() - 300_000);
  const momentTasks = await db.onlineMomentAiTask.findMany({
    where: { ownerUserId: user.id, done: false, createdAt: { gt: momentTaskDeadline } },
    orderBy: { createdAt: 'asc' }, take: 10,
  });

  // 顺手清算过期红包/转账 + 一起听邀请超时 + v138 通话响铃超时
  await sweepExpiredCards().catch(() => undefined);
  await sweepStaleListenRooms().catch(() => undefined);
  await sweepStaleCalls().catch(() => undefined);

  // v140 来电轮询兑底：SSE 'call' 事件只对在线连接即时送达——SSE 断线/重连窗口中被叫会错过 invite
  // （机主实测「打过去对方没反应」）。每轮 sync 带回「呼叫我且响铃中」与「我呼出且已被接听」的通话，
  // 客户端补派给通话状态机（重复派发在状态机内去重），无论 SSE 健康与否来电都能到达。
  // v143：查询扩到「我参与的全部响铃中/通话中」（含我是被叫且已接听——被叫需要 offer/answer/ICE）；
  // 另带回信令缓冲 callSignals（SSE 断线时 WebRTC 握手改由轮询送达，客户端按 seq 去重）。
  const callRows = await db.onlineCall.findMany({
    where: {
      OR: [
        { calleeId: user.id, status: { in: ['ringing', 'active'] } },
        { callerId: user.id, status: { in: ['ringing', 'active'] } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 4,
  });
  const calls: Array<Record<string, unknown>> = [];
  const myCallIds: string[] = [];
  for (const row of callRows) {
    if (Date.now() - row.createdAt.getTime() > CALL_RING_TIMEOUT_MS + 120_000) continue;
    const otherId = row.callerId === user.id ? row.calleeId : row.callerId;
    const other = await ensureProfile(otherId, null);
    myCallIds.push(row.id);
    calls.push({
      call: callToJson(row),
      from: { userId: otherId, nickname: other.nickname, avatar: displayAvatarFor(other, 'wx') },
    });
  }
  // v143 信令缓冲：我参与的通话近 30s 内的信令（offer/answer/ICE；seq 去重交给客户端）
  const callSignals = callSignalsFor(myCallIds).map((s) => ({ seq: s.seq, callId: s.callId, data: s.data }));
  // v143 挂断兑底：我参与的通话近 20s 内刚结束 → 客户端派发 end（SSE 断线时对端挂断，
  // 我的全屏通话页也能在 ~2s 内收起并看到通话卡，不再卡到对方以为没挂）
  const endedRow = await db.onlineCall.findFirst({
    where: {
      OR: [{ callerId: user.id }, { calleeId: user.id }],
      status: { in: ['ended', 'rejected', 'cancelled', 'missed'] },
      endedAt: { gt: new Date(Date.now() - 20_000) },
    },
    orderBy: { endedAt: 'desc' },
  });
  const endedCall = endedRow ? { callId: endedRow.id, durationSec: endedRow.durationSec, channel: endedRow.channel } : null;

  // v138 会话设置（置顶/免打扰；全量返回，客户端 merge）
  const settingRows = await db.onlineConvSetting.findMany({ where: { userId: user.id } });
  const convSettings: Record<string, { pinned: boolean; muted: boolean; hidden?: boolean }> = {};
  for (const r of settingRows) {
    convSettings[r.convKey] = { pinned: r.pinned, muted: r.muted, hidden: r.hidden };
  }

  const cursor = messages.length > 0 ? String(messages[messages.length - 1].createdAt) : since.toISOString();
  return ok({
    cursor,
    messages,
    cardUpdates,
    friends,
    requests,
    groups,
    wallet: { balance: wallet.balance, lastClaimAt: wallet.lastClaimAt?.toISOString() ?? null },
    listenRoom: room,
    gameRoom,
    aiTasks: aiTasks.map((t) => ({ id: t.id, groupId: t.groupId, triggerMessageId: t.triggerMsgId })),
    momentTasks: momentTasks.map((t) => ({ id: t.id, momentId: t.momentId })),
    profile: { ...me, account: myAccount },
    peerReadAt,
    myReads,
    convSettings,
    calls,
    callSignals,
    endedCall,
  });
}
