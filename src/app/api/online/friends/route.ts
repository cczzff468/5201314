/**
 * 好友系统：
 * GET  /api/online/friends              → 好友列表（含在线状态）+ 待处理申请（收/发）
 * POST /api/online/friends {action}
 *   - request  {toUserId, message?}     → 发好友申请（对方在线即时弹通知）
 *   - respond  {requestId, accept}      → 通过/拒绝（通过则互加好友 + 双方系统消息开场）
 *   - delete   {userId}                 → 删除好友
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { pushToUsers } from '@/lib/server/online-bus';
// v141 息屏推送：对方不在线 → Web Push 好友申请通知
import { isUserOnline } from '@/lib/server/online-bus';
import { pushToUser } from '@/lib/server/push-send';
import {
  areFriends, directConvKey, ensureProfile, fail, friendOnlineState, insertSystemMsg, isBlockedEither, ok, rateAllow, accountsOf, wxDisplayAvatar,
} from '@/lib/server/online-core';

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  await ensureProfile(user.id, user.name);
  const ships = await db.friendship.findMany({
    where: { OR: [{ userA: user.id }, { userB: user.id }] },
    orderBy: { createdAt: 'desc' },
  });
  const friendIds = ships.map((s) => (s.userA === user.id ? s.userB : s.userA));
  // v144 联机 ID = 账号：一次批量取登录账号
  const accountById = await accountsOf(friendIds);
  const friends: Array<Record<string, unknown>> = [];
  for (const fid of friendIds) {
    const p = await db.onlineProfile.findUnique({ where: { userId: fid } });
    if (!p) continue;
    const state = await friendOnlineState(fid);
    friends.push({
      userId: fid,
      nickname: p.nickname,
      avatar: p.avatar,
      wxAvatar: p.wxAvatar,
      qqAvatar: p.qqAvatar,
      infoAvatar: p.infoAvatar,
      musicAvatar: p.musicAvatar,
      signature: p.signature,
      searchCode: p.searchCode,
      account: accountById.get(fid) ?? '',
      online: state.online,
      lastSeenAt: state.lastSeenAt,
    });
  }
  const reqRows = await db.friendRequest.findMany({
    where: { OR: [{ fromUserId: user.id }, { toUserId: user.id }], status: 'pending' },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  const requests: Array<Record<string, unknown>> = [];
  for (const r of reqRows) {
    const otherId = r.fromUserId === user.id ? r.toUserId : r.fromUserId;
    const p = await db.onlineProfile.findUnique({ where: { userId: otherId } });
    requests.push({
      id: r.id,
      direction: r.fromUserId === user.id ? 'out' : 'in',
      message: r.message,
      createdAt: r.createdAt.toISOString(),
      user: p
        ? { userId: otherId, nickname: p.nickname, avatar: p.avatar, searchCode: p.searchCode, account: (await accountsOf([otherId])).get(otherId) ?? '' }
        : { userId: otherId, nickname: '已注销用户', avatar: '', searchCode: '', account: '' },
    });
  }
  return ok({ friends, requests });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');

  if (action === 'request') {
    const toUserId = String(body.toUserId ?? '');
    const message = String(body.message ?? '').slice(0, 60);
    // v146 好友来源 App（wx|qq）：申请从哪个 App 发出，通过后好友会话只出现在该 App
    const srcApp = String(body.srcApp ?? 'wx') === 'qq' ? 'qq' : 'wx';
    if (!toUserId || toUserId === user.id) return fail('参数无效');
    if (!rateAllow(`freq:${user.id}`, 30, 60_000)) return fail('操作太频繁，稍后再试', 429);
    if (await areFriends(user.id, toUserId)) return fail('你们已经是好友了');
    // v138 拉黑：被对方拉黑时申请直接拒收（不暴露拉黑事实，微信同款口径）
    if (await isBlockedEither(user.id, toUserId)) return fail('对方暂时无法接收你的申请');
    const target = await db.authUser.findUnique({ where: { id: toUserId } });
    if (!target || target.status !== 'approved') return fail('对方不存在或未通过审核');
    const dup = await db.friendRequest.findUnique({
      where: { fromUserId_toUserId: { fromUserId: user.id, toUserId } },
    });
    if (dup && dup.status === 'pending') return fail('申请已发出，等对方处理');
    if (dup) {
      await db.friendRequest.update({ where: { id: dup.id }, data: { status: 'pending', message, srcApp, createdAt: new Date() } });
    } else {
      await db.friendRequest.create({ data: { fromUserId: user.id, toUserId, message, srcApp } });
    }
    const myProfile = await ensureProfile(user.id, user.name);
    pushToUsers([toUserId], 'req', {
      kind: 'friend-request',
      // v146 灵动岛头像跟随平台槽位（旧版全局 avatar 常为空 → 灰底首字占位）
      from: { userId: user.id, nickname: myProfile.nickname, avatar: wxDisplayAvatar(myProfile), message },
    });
    // v141 息屏推送：对方不在线 → Web Push 好友申请通知
    if (!isUserOnline(toUserId)) {
      void pushToUser(toUserId, {
        title: `${myProfile.nickname} 请求加你为好友`,
        icon: myProfile.avatar.startsWith('data:image/') ? myProfile.avatar : undefined,
        url: '/',
      }, [message || '点击打开查看申请']);
    }
    return ok();
  }

  if (action === 'respond') {
    const requestId = String(body.requestId ?? '');
    const accept = body.accept === true;
    const row = await db.friendRequest.findUnique({ where: { id: requestId } });
    if (!row || row.toUserId !== user.id) return fail('申请不存在');
    if (row.status !== 'pending') return fail('该申请已处理过');
    await db.friendRequest.update({ where: { id: requestId }, data: { status: accept ? 'accepted' : 'rejected' } });
    if (accept) {
      const [a, b] = [row.fromUserId, user.id].sort();
      const existing = await db.friendship.findUnique({ where: { userA_userB: { userA: a, userB: b } } });
      if (!existing) {
        // v146 来源 App 随申请落进好友关系（老数据/无值默认 wx）；单聊会话只出现在该 App
        await db.friendship.create({ data: { userA: a, userB: b, srcApp: row.srcApp === 'qq' ? 'qq' : 'wx' } });
        const p1 = await ensureProfile(row.fromUserId, null);
        const p2 = await ensureProfile(user.id, user.name);
        const key = directConvKey(a, b);
        await insertSystemMsg('direct', key, `你和 ${p1.nickname}、${p2.nickname} 已成为好友，现在可以开始聊天了`, [row.fromUserId, user.id]);
        pushToUsers([row.fromUserId, user.id], 'frnd', { kind: 'friend-added' });
      }
    } else {
      pushToUsers([row.fromUserId], 'frnd', { kind: 'friend-rejected' });
    }
    return ok();
  }

  if (action === 'delete') {
    const other = String(body.userId ?? '');
    if (!other) return fail('参数无效');
    const [a, b] = [user.id, other].sort();
    await db.friendship.deleteMany({ where: { userA: a, userB: b } });
    pushToUsers([user.id, other], 'frnd', { kind: 'friend-removed', userId: other });
    return ok();
  }

  return fail('未知操作');
}
