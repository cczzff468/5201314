/**
 * 一起听（v136 批次四升级：3 人以上房间）：
 * GET  /api/online/listen → 我当前进行中的房间（host / 初代 peer / ListenMember 任一身份）
 * POST /api/online/listen {action}
 *   - invite  {peerId, songId?, songName?, artist?, cover?} → 建房间或追加成员：
 *       · 我没有进行中房间 → 建房（host=我，peerId=对方，老双人房形态）；
 *       · 我是进行中房间的 host → 追加对方为 ListenMember（3 人以上路径）；
 *       · 我在别人的房间里（peer/成员）→ 先退出再来（提示）。
 *       · 对方在任何进行中房间里 → 拒绝邀请（等TA先退出）。
 *       · 房间 direct 卡片消息 + 对端弹邀请（与老双人房一致）。
 *   - accept  {roomId} → 初代 peer：peerAccepted=true；ListenMember：accepted=true（SSE 通知全员）
 *   - decline {roomId} → 结束房间 + 通知（初代 peer 拒绝即散场）
 *   - state   {roomId, songId, songName, artist, cover, positionSec, isPlaying} → host 权威播放态（推全员）
 *   - leave   {roomId} → host 离开=房间 ended；成员离开=移除该成员（房间继续）；
 *              初代 peer 离开：还有其他成员则仅腾出 peer 位，否则房间 ended
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { pushToUsers } from '@/lib/server/online-bus';
// v141 息屏推送：被邀人不在线 → Web Push 一起听邀请通知
import { isUserOnline } from '@/lib/server/online-bus';
import { pushToUser } from '@/lib/server/push-send';
import {
  areFriends, directConvKey, ensureProfile, fail, insertSystemMsg, isBlockedEither, listenConvKey, listenRoomJson,
  msgToJson, ok, rateAllow, safeParse, displayAvatarFor,
} from '@/lib/server/online-core';

type RoomRow = {
  id: string; hostId: string; peerId: string; songId: string; songName: string; artist: string;
  cover: string; platform: string; positionSec: number; isPlaying: boolean; anchorAt: Date;
  status: string; peerAccepted: boolean; createdAt: Date;
};
type MemberRow = { id: string; roomId: string; userId: string; nickname: string; avatar: string; accepted: boolean; joinedAt: Date };

/** 房间全员（去重：host + 初代 peer + ListenMember） */
async function roomUserIds(room: { id: string; hostId: string; peerId: string }): Promise<string[]> {
  const rows = await db.listenMember.findMany({ where: { roomId: room.id }, select: { userId: true } });
  return [...new Set([room.hostId, room.peerId, ...rows.map((r) => r.userId)].filter(Boolean))];
}

/** 用户是否房间成员（host / 初代 peer / ListenMember） */
async function isRoomMember(room: { id: string; hostId: string; peerId: string }, userId: string): Promise<boolean> {
  if (room.hostId === userId || (room.peerId && room.peerId === userId)) return true;
  const m = await db.listenMember.findUnique({ where: { roomId_userId: { roomId: room.id, userId } } });
  return !!m;
}

/** 用户的进行中房间（任一身份；host/peer 主查 + member 补查） */
async function myActiveRoom(userId: string): Promise<RoomRow | null> {
  const asHostPeer = await db.listenRoom.findFirst({
    where: { status: 'active', OR: [{ hostId: userId }, { peerId: userId }] },
    orderBy: { createdAt: 'desc' },
  });
  if (asHostPeer) return asHostPeer;
  const asMember = await db.listenMember.findFirst({ where: { userId }, orderBy: { joinedAt: 'desc' } });
  if (!asMember) return null;
  return db.listenRoom.findUnique({ where: { id: asMember.roomId } });
}

/** v149 僵死房间清理（机主令「邀请一起听点击没反应」根因）
 *  主动房/成员房双方全部离线（无 SSE 且 lastSeen 超过 90s）→ 房间自动结束。
 *  之前双方浏览器直接关掉 → 房间永远 active → 之后再邀任何人都会被
 *  「对方正在别的一起听里 / 你还在别人的一起听里」拦住且客户端静默 → 点什么都「没反应」。 */
async function sweepStaleListenRooms(): Promise<void> {
  const stale = await db.listenRoom.findMany({
    where: { status: 'active', createdAt: { lt: new Date(Date.now() - 120_000) } },
    take: 30,
  });
  for (const room of stale) {
    const userIds = await roomUserIds(room);
    const profiles = await db.onlineProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, lastSeenAt: true } });
    const lastSeenOf = new Map(profiles.map((p) => [p.userId, p.lastSeenAt.getTime()]));
    const anyAlive = userIds.some(
      (uid) => isUserOnline(uid) || Date.now() - (lastSeenOf.get(uid) ?? 0) < 90_000,
    );
    if (anyAlive) continue;
    await db.listenRoom.update({ where: { id: room.id }, data: { status: 'ended' } }).catch(() => undefined);
    pushToUsers(userIds, 'listen', { kind: 'ended', roomId: room.id });
  }
}

/** 房间成员查询（供 SSE 口径） */
async function roomWithMembersJson(room: RoomRow): Promise<Record<string, unknown>> {
  const members = await db.listenMember.findMany({ where: { roomId: room.id }, orderBy: { joinedAt: 'asc' } });
  return listenRoomJson(room, members);
}

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const room = await myActiveRoom(user.id);
  if (!room || room.status !== 'active') return ok({ room: null });
  return ok({ room: await roomWithMembersJson(room) });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  if (!rateAllow(`listen:${user.id}`, 60, 60_000)) return fail('操作太频繁', 429);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');
  const myProfile = await ensureProfile(user.id, user.name);

  if (action === 'invite') {
    const peerId = String(body.peerId ?? '');
    if (!peerId || peerId === user.id) return fail('参数无效');
    if (!(await areFriends(user.id, peerId))) return fail('只能邀请好友一起听');
    // v138 拉黑：任一方向拉黑 → 无法邀请
    if (await isBlockedEither(user.id, peerId)) return fail('无法邀请对方');
    // v149 僵死房间清理：双方都不在线的老房间先结束，再判双方是否在房间里
    await sweepStaleListenRooms().catch(() => undefined);
    // 对方在别的进行中房间里 → 不打扰
    const peerBusy = await myActiveRoom(peerId);
    if (peerBusy && peerBusy.status === 'active') return fail('对方正在别的一起听里，等TA退出后再邀');
    const peerProfile = await ensureProfile(peerId, null);
    // 我当前的进行中房间
    const myRoom = await myActiveRoom(user.id);
    if (myRoom && myRoom.status === 'active') {
      if (myRoom.hostId !== user.id) return fail('你还在别人的一起听里，先退出再邀人');
      // host 在房间里 → 追加成员（3 人以上路径）
      if (await isRoomMember(myRoom, peerId)) return fail('对方已经在房间里了');
      await db.listenMember.create({
        data: { roomId: myRoom.id, userId: peerId, nickname: peerProfile.nickname, avatar: peerProfile.avatar },
      }).catch(() => undefined);
      const convKey = directConvKey(user.id, peerId);
      const row = await db.onlineMessage.create({
        data: {
          convType: 'direct', convKey, senderId: user.id, senderKind: 'user',
          senderName: myProfile.nickname, senderAvatar: myProfile.avatar, kind: 'listeninvite',
          content: String(body.songName ?? myRoom.songName ?? ''),
          payload: JSON.stringify({ roomId: myRoom.id, songName: myRoom.songName ?? '', artist: myRoom.artist ?? '', status: 'pending' }),
        },
      });
      pushToUsers([user.id, peerId], 'msg', msgToJson(row));
      pushToUsers([peerId], 'listen', {
        kind: 'invite', roomId: myRoom.id,
        // v4.9.37 灵动岛头像跟音乐 App 槽位（一起听来自音乐 App——音乐头像优先，未设回退其它槽位）
        from: { userId: user.id, nickname: myProfile.nickname, avatar: displayAvatarFor(myProfile, 'music') },
        songName: myRoom.songName, artist: myRoom.artist,
      });
      return ok({ room: await roomWithMembersJson(myRoom) });
    }
    // 无房间 → 新建（老双人房形态：host + 初代 peer）
    const room = await db.listenRoom.create({
      data: {
        hostId: user.id,
        peerId,
        songId: String(body.songId ?? '').slice(0, 40),
        songName: String(body.songName ?? '').slice(0, 80),
        artist: String(body.artist ?? '').slice(0, 80),
        cover: String(body.cover ?? '').slice(0, 200000),
        isPlaying: true,
        anchorAt: new Date(),
      },
    });
    const convKey = directConvKey(user.id, peerId);
    const row = await db.onlineMessage.create({
      data: {
        convType: 'direct', convKey, senderId: user.id, senderKind: 'user',
        senderName: myProfile.nickname, senderAvatar: myProfile.avatar, kind: 'listeninvite',
        content: String(body.songName ?? ''),
        payload: JSON.stringify({ roomId: room.id, songName: body.songName ?? '', artist: body.artist ?? '', status: 'pending' }),
      },
    });
    pushToUsers([user.id, peerId], 'msg', msgToJson(row));
    pushToUsers([peerId], 'listen', {
      kind: 'invite', roomId: room.id,
      // v4.9.37 灵动岛头像跟音乐 App 槽位（一起听来自音乐 App）
      from: { userId: user.id, nickname: myProfile.nickname, avatar: displayAvatarFor(myProfile, 'music') },
      songName: room.songName, artist: room.artist,
    });
    // v141 息屏推送：被邀人不在线 → Web Push（点开进音乐 App 接受）
    if (!isUserOnline(peerId)) {
      void pushToUser(peerId, {
        title: `${myProfile.nickname} 邀你一起听`,
        icon: myProfile.avatar.startsWith('data:image/') ? myProfile.avatar : undefined,
        url: '/',
      }, [room.songName ? `《${room.songName}》` : '一起听歌']);
    }
    return ok({ room: await roomWithMembersJson(room) });
  }

  const roomId = String(body.roomId ?? '');
  const room = await db.listenRoom.findUnique({ where: { id: roomId } });
  if (!room) return fail('房间不存在');
  const isHost = room.hostId === user.id;
  const isPeer = !!room.peerId && room.peerId === user.id;
  const myMember = room.peerId === user.id
    ? null
    : await db.listenMember.findUnique({ where: { roomId_userId: { roomId, userId: user.id } } });
  if (!isHost && !isPeer && !myMember) return fail('无权访问该房间', 403);
  const allIds = await roomUserIds(room);

  if (action === 'accept') {
    if (room.status !== 'active') return fail('房间已结束');
    if (isHost) return fail('等待对方接受');
    if (isPeer) {
      await db.listenRoom.update({ where: { id: roomId }, data: { peerAccepted: true, status: 'active' } });
    } else if (myMember) {
      await db.listenMember.update({ where: { id: myMember.id }, data: { accepted: true } });
    } else {
      return fail('你不在这个房间里');
    }
    const fresh = await db.listenRoom.findUniqueOrThrow({ where: { id: roomId } });
    // 更新邀请卡状态（初代 peer 与追加成员共用最近一张 listeninvite 卡）
    const card = await db.onlineMessage.findFirst({
      where: { convKey: directConvKey(room.hostId, user.id), kind: 'listeninvite' },
      orderBy: { createdAt: 'desc' },
    });
    if (card) {
      const payload = safeParse<Record<string, unknown>>(card.payload, {});
      if (payload.roomId === roomId) {
        payload.status = 'accepted';
        await db.onlineMessage.update({ where: { id: card.id }, data: { payload: JSON.stringify(payload) } });
        pushToUsers([room.hostId, user.id], 'card', { messageId: card.id, cardId: card.id, status: 'accepted', payload });
      }
    }
    pushToUsers(allIds, 'listen', { kind: 'accepted', room: await roomWithMembersJson(fresh) });
    await insertSystemMsg('listen', listenConvKey(roomId), `${myProfile.nickname} 加入了房间`, allIds).catch(() => undefined);
    // v146 机主令：接受邀请后自动回一张「已加入」凭据卡（接受方气泡侧，双方可见；
    // 与转账接收凭据卡同款语义——不再只改邀请卡状态）
    const receiptRow = await db.onlineMessage.create({
      data: {
        convType: 'direct', convKey: directConvKey(room.hostId, user.id),
        senderId: user.id, senderKind: 'user',
        // v4.9.37 接受回执卡头像跟音乐 App 槽位（一起听链路统一）
        senderName: myProfile.nickname, senderAvatar: displayAvatarFor(myProfile, 'music'),
        kind: 'listeninvite', content: '',
        payload: JSON.stringify({
          roomId, songName: fresh.songName, artist: fresh.artist, cover: fresh.cover,
          status: 'accepted', receiptOf: 'peer', fromName: myProfile.nickname,
        }),
      },
    });
    pushToUsers([room.hostId, user.id], 'msg', msgToJson(receiptRow));
    return ok({ room: await roomWithMembersJson(fresh), receipt: msgToJson(receiptRow) });
  }

  if (action === 'decline') {
    if (room.status !== 'active') return ok({ ended: true });
    if (myMember && !isPeer) {
      // 追加成员婉拒：只移除自己（不散场）
      await db.listenMember.delete({ where: { id: myMember.id } });
      pushToUsers(allIds, 'listen', { kind: 'state', room: await roomWithMembersJson(room) });
      pushToUsers([user.id], 'listen', { kind: 'declined', roomId });
      return ok();
    }
    await db.listenRoom.update({ where: { id: roomId }, data: { status: 'ended' } });
    const card = await db.onlineMessage.findFirst({
      where: { convKey: directConvKey(room.hostId, room.peerId || user.id), kind: 'listeninvite' },
      orderBy: { createdAt: 'desc' },
    });
    if (card) {
      const payload = safeParse<Record<string, unknown>>(card.payload, {});
      if (payload.roomId === roomId) {
        payload.status = 'declined';
        await db.onlineMessage.update({ where: { id: card.id }, data: { payload: JSON.stringify(payload) } });
        pushToUsers([room.hostId, room.peerId], 'card', { messageId: card.id, cardId: card.id, status: 'declined', payload });
      }
    }
    pushToUsers(allIds, 'listen', { kind: 'declined', roomId });
    return ok();
  }

  if (action === 'state') {
    if (room.status !== 'active') return fail('房间已结束');
    // v4.9.35 机主令「双方可以换歌、前进后退」：状态同步放开为「任一已接受成员都可上报」——
    //  host/初代 peer/已接受成员的播放态都作为权威态推全员（对端跟随）。
    //  旧版 host-only：被邀方按播放/切歌/进度毫无反制，UI 有按钮也不生效。
    const iAmAccepted =
      isHost ||
      (isPeer && room.peerAccepted) ||
      (myMember?.accepted === true);
    if (!iAmAccepted) return fail('接受邀请后才能同步播放状态');
    const patch: Record<string, unknown> = { anchorAt: new Date() };
    if (typeof body.songId === 'string') patch.songId = body.songId.slice(0, 40);
    if (typeof body.songName === 'string') patch.songName = body.songName.slice(0, 80);
    if (typeof body.artist === 'string') patch.artist = body.artist.slice(0, 80);
    if (typeof body.cover === 'string') patch.cover = body.cover.slice(0, 200000);
    if (typeof body.positionSec === 'number' && Number.isFinite(body.positionSec)) {
      patch.positionSec = Math.max(0, Math.min(body.positionSec, 36000));
    }
    if (typeof body.isPlaying === 'boolean') patch.isPlaying = body.isPlaying;
    await db.listenRoom.update({ where: { id: roomId }, data: patch });
    const fresh = await db.listenRoom.findUniqueOrThrow({ where: { id: roomId } });
    pushToUsers(allIds, 'listen', { kind: 'state', room: await roomWithMembersJson(fresh) });
    return ok();
  }

  if (action === 'leave') {
    if (room.status !== 'active') return ok({ ended: true });
    if (isHost) {
      await db.listenRoom.update({ where: { id: roomId }, data: { status: 'ended' } });
      pushToUsers(allIds, 'listen', { kind: 'ended', roomId });
      return ok({ ended: true });
    }
    // 成员/初代 peer 离开：还有别人 → 只移除该成员；只剩 host → 房间也结束
    const members = await db.listenMember.findMany({ where: { roomId } });
    const others = members.filter((m) => m.userId !== user.id);
    const hasPeerStill = !!room.peerId && room.peerId !== user.id;
    if (others.length === 0 && !hasPeerStill) {
      await db.listenRoom.update({ where: { id: roomId }, data: { status: 'ended' } });
      pushToUsers(allIds, 'listen', { kind: 'ended', roomId });
      return ok({ ended: true });
    }
    if (myMember) await db.listenMember.delete({ where: { id: myMember.id } });
    if (isPeer) await db.listenRoom.update({ where: { id: roomId }, data: { peerId: '' } });
    const fresh = await db.listenRoom.findUniqueOrThrow({ where: { id: roomId } });
    pushToUsers(allIds, 'listen', { kind: 'state', room: await roomWithMembersJson(fresh) });
    await insertSystemMsg('listen', listenConvKey(roomId), `${myProfile.nickname} 退出了房间`, allIds).catch(() => undefined);
    return ok({ ended: false });
  }

  return fail('未知操作');
}
