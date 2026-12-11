/**
 * 联机功能服务端共享核心：档案/钱包自动建档、会话键、成员校验、系统消息、红包过期清算。
 * 全部路由（profile/friends/groups/messages/cards/wallet/listen/sync/ai）共用。
 */
import { db } from '@/lib/db';
import { pushToUsers, isUserOnline, rateAllow } from './online-bus';

export { rateAllow };

export const ONLINE_TEXT_MAX = 4000;
export const ONLINE_PAYLOAD_MAX = 600_000;
export const ONLINE_AVATAR_MAX = 400_000;
export const GROUP_MEMBER_CAP = 100;
export const CARD_EXPIRE_MS = 24 * 60 * 60 * 1000;
export const ONLINE_SEED_BALANCE = 888;
export const ONLINE_DAILY_CLAIM = 100;

export function ok(data: Record<string, unknown> = {}): Response {
  return Response.json({ ok: true, ...data });
}

export function fail(error: string, status = 400): Response {
  return Response.json({ ok: false, error }, { status });
}

export function directConvKey(a: string, b: string): string {
  return `d:${a < b ? a : b}:${a < b ? b : a}`;
}

export function groupConvKey(groupId: string): string {
  return `g:${groupId}`;
}

export function listenConvKey(roomId: string): string {
  return `l:${roomId}`;
}

export function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** 6 位数字搜索码（唯一约束冲突自动重试） */
async function genSearchCode(): Promise<string> {
  for (let i = 0; i < 12; i++) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const dup = await db.onlineProfile.findUnique({ where: { searchCode: code } });
    if (!dup) return code;
  }
  return String(Date.now()).slice(-6);
}

/** 取联机档案（不存在则自动建档：昵称回退账号名/编号，头像空=首字母占位）。
 *  v143：返回整行（含平台头像槽位——wxDisplayAvatar 用）。 */
export async function ensureProfile(userId: string, fallbackName: string | null): Promise<{
  userId: string; nickname: string; avatar: string; wxAvatar: string; qqAvatar: string; wxNickname: string; qqNickname: string; signature: string; searchCode: string; lastSeenAt: Date;
}> {
  const existing = await db.onlineProfile.findUnique({ where: { userId } });
  if (existing) return existing;
  const auth = await db.authUser.findUnique({ where: { id: userId } });
  const nickname = (auth?.name || auth?.email?.split('@')[0] || fallbackName || `玩家${String(Date.now()).slice(-4)}`).slice(0, 20);
  try {
    return await db.onlineProfile.create({
      data: { userId, nickname, searchCode: await genSearchCode() },
    });
  } catch {
    // 并发建档撞唯一键：读回既有行
    const again = await db.onlineProfile.findUnique({ where: { userId } });
    if (again) return again;
    throw new Error('profile create failed');
  }
}

/** v144 联机 ID 退役（机主令「联机ID 变成账号ID，不再单独发号」）：
 *  展示与搜索统一走登录账号（用户名优先，无用户名取邮箱前缀）。
 *  searchCode 仅为老数据兼容保留在库里，界面不再展示。 */
export function accountOfAuthUser(auth: { name: string | null; email: string | null } | null | undefined): string {
  if (!auth) return '';
  return (auth.name || auth.email?.split('@')[0] || '').trim();
}

/** 批量取账号（好友列表/搜索结果一次查，避免逐个 N+1） */
export async function accountsOf(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await db.authUser.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } });
  const m = new Map<string, string>();
  for (const r of rows) m.set(r.id, accountOfAuthUser(r) || r.id.slice(0, 8));
  return m;
}

/**
 * v143 展示头像（微信语境）：微信槽位优先、全局头像兜底。联机通话/搜索/消息里的头像
 * 只取全局 avatar 时，只设置了平台头像（v140 头像跟随平台）的玩家会显示灰剪影
 * （「通话界面头像不显示」「搜索结果没头像」根因）——统一走这里取。
 */
export function wxDisplayAvatar(
  p: { avatar?: string | null; wxAvatar?: string | null } | null | undefined,
): string {
  if (!p) return '';
  return p.wxAvatar || p.avatar || '';
}

/** 取钱包（不存在自动建档并发放种子金） */
export async function ensureWallet(userId: string): Promise<{ userId: string; balance: number; lastClaimAt: Date | null }> {
  const existing = await db.onlineWallet.findUnique({ where: { userId } });
  if (existing) return existing;
  try {
    return await db.onlineWallet.create({ data: { userId, balance: ONLINE_SEED_BALANCE } });
  } catch {
    const again = await db.onlineWallet.findUnique({ where: { userId } });
    if (again) return again;
    throw new Error('wallet create failed');
  }
}

/** 钱包扣款 + 记账（余额不足返回 null） */
export async function walletSpend(
  userId: string,
  amount: number,
  kind: string,
  peerName = '',
): Promise<boolean> {
  const w = await ensureWallet(userId);
  if (w.balance < amount) return false;
  await db.onlineWallet.update({ where: { userId }, data: { balance: { decrement: amount } } });
  await db.onlineBill.create({ data: { userId, kind, amount: -amount, peerName } });
  return true;
}

/** 钱包入账 + 记账 */
export async function walletGain(userId: string, amount: number, kind: string, peerName = ''): Promise<void> {
  await ensureWallet(userId);
  await db.onlineWallet.update({ where: { userId }, data: { balance: { increment: amount } } });
  await db.onlineBill.create({ data: { userId, kind, amount, peerName } });
}

/** 双方是否好友 */
export async function areFriends(a: string, b: string): Promise<boolean> {
  const [x, y] = a < b ? [a, b] : [b, a];
  const row = await db.friendship.findUnique({ where: { userA_userB: { userA: x, userB: y } } });
  return !!row;
}

/** v4.9.38 我的好友 id 全集（档案变更广播收件人） */
export async function friendIdsOf(userId: string): Promise<string[]> {
  const rows = await db.friendship.findMany({ where: { OR: [{ userA: userId }, { userB: userId }] }, select: { userA: true, userB: true } });
  return rows.map((r) => (r.userA === userId ? r.userB : r.userA)).filter((x): x is string => !!x);
}

/** v4.9.38 档案变更实时广播：任一字段（头像/槽位头像/昵称/位置授权…）变更后推给全部好友——
 *  对端 store 的 'frnd' 监听会拉一次全量同步，好友列表/一起听双头像即时跟随（机主令「对方换头像我们这边立马显示」） */
export async function broadcastProfileUpdated(userId: string): Promise<void> {
  const ids = await friendIdsOf(userId);
  if (ids.length > 0) pushToUsers(ids, 'frnd', { kind: 'profile-updated' });
}

/** v4.9.37 好友关系的来源 App（wx|qq）：这对好友在哪个 App 里加的——发消息时头像/名字按该 App 槽位链兑底 */
export async function friendshipSrcApp(a: string, b: string): Promise<'wx' | 'qq'> {
  const [x, y] = a < b ? [a, b] : [b, a];
  const row = await db.friendship.findUnique({ where: { userA_userB: { userA: x, userB: y } } });
  return row?.srcApp === 'qq' ? 'qq' : 'wx';
}

/** 群成员（user 身份）是否在群 */
export async function isGroupUserMember(groupId: string, userId: string): Promise<boolean> {
  const row = await db.onlineGroupMember.findFirst({ where: { groupId, kind: 'user', userId } });
  return !!row;
}

/** 群内全部 user 成员 id（通知用） */
export async function groupUserIds(groupId: string): Promise<string[]> {
  const rows = await db.onlineGroupMember.findMany({ where: { groupId, kind: 'user' }, select: { userId: true } });
  return rows.map((r) => r.userId).filter((x): x is string => !!x);
}

/** 群内全部 AI 归属用户 id（去重） */
export async function groupAiOwners(groupId: string): Promise<string[]> {
  const rows = await db.onlineGroupMember.findMany({ where: { groupId, kind: 'ai' }, select: { ownerUserId: true } });
  return [...new Set(rows.map((r) => r.ownerUserId).filter((x): x is string => !!x))];
}

export interface MsgRow {
  id: string; convType: string; convKey: string; senderId: string; senderKind: string;
  senderName: string; senderAvatar: string; kind: string; content: string; payload: string;
  recalled: boolean; createdAt: Date;
}

export function msgToJson(m: MsgRow): Record<string, unknown> {
  return {
    id: m.id,
    convType: m.convType,
    convKey: m.convKey,
    senderId: m.senderId,
    senderKind: m.senderKind,
    senderName: m.senderName,
    senderAvatar: m.senderAvatar,
    kind: m.kind,
    content: m.content,
    payload: safeParse<Record<string, unknown>>(m.payload, {}),
    recalled: m.recalled,
    createdAt: m.createdAt.toISOString(),
  };
}

/** v4.9.35 按来源 App 取展示头像（与前端 platformAvatar 同款兑底链：槽位→其它槽位→全局）——
 *  服务端所有「带人的列表/推送」统一走这，头像跟随平台不再漏。 */
export function displayAvatarFor(
  p: { avatar?: string | null; wxAvatar?: string | null; qqAvatar?: string | null; infoAvatar?: string | null; musicAvatar?: string | null } | null | undefined,
  app: 'wx' | 'qq' | 'music',
): string {
  if (!p) return '';
  // v4.9.37 'music'：音乐 App 槽位优先（一起听链路——邀请/回执/房间消息头像），兑底链与前端 platformAvatar 同口径
  const order: Array<keyof typeof p> = app === 'wx'
    ? ['wxAvatar', 'qqAvatar', 'infoAvatar', 'musicAvatar']
    : app === 'qq'
      ? ['qqAvatar', 'wxAvatar', 'infoAvatar', 'musicAvatar']
      : ['musicAvatar', 'wxAvatar', 'qqAvatar', 'infoAvatar'];
  for (const k of order) {
    const v = p[k];
    if (v) return v;
  }
  return p.avatar || '';
}

/** v4.9.35 按来源 App 取展示昵称（槽位昵称→全局昵称；与前端 platformName 同口径） */
export function displayNameFor(
  p: { nickname?: string | null; wxNickname?: string | null; qqNickname?: string | null } | null | undefined,
  app: 'wx' | 'qq',
): string {
  if (!p) return '';
  const slot = (app === 'qq' ? p.qqNickname : p.wxNickname)?.trim();
  return slot || (p.nickname ?? '').trim();
}

/** 写入一条系统消息并推送给会话相关用户 */
export async function insertSystemMsg(
  convType: 'direct' | 'group' | 'listen',
  convKey: string,
  text: string,
  notifyUserIds: string[],
): Promise<void> {
  const row = await db.onlineMessage.create({
    data: { convType, convKey, senderKind: 'system', senderName: '', kind: 'system', content: text },
  });
  pushToUsers(notifyUserIds, 'msg', msgToJson(row));
}

/** 写入一条「用户消息」（服务端代插入；v4.9.35 加好友开场白用：申请人的「我是xx」
 *  以真人消息落库，接受方看到对方主动打招呼，申请人看到自己发的开场白） */
export async function insertUserMsg(
  convType: 'direct' | 'group' | 'listen',
  convKey: string,
  senderUserId: string,
  senderName: string,
  senderAvatar: string,
  content: string,
  notifyUserIds: string[],
): Promise<void> {
  const row = await db.onlineMessage.create({
    data: { convType, convKey, senderId: senderUserId, senderKind: 'user', senderName, senderAvatar, kind: 'text', content },
  });
  pushToUsers(notifyUserIds, 'msg', msgToJson(row));
}

/** 拼手气红包拆分：金额随机分为 count 份（每份至少 0.01，总额守恒，分为单位避免浮点误差） */
export function splitLuckyParts(amount: number, count: number): number[] {
  const cents = Math.round(amount * 100);
  const parts = new Array(count).fill(1);
  let rest = cents - count;
  if (rest > 0) {
    const weights = Array.from({ length: count }, () => Math.random() + 0.25);
    const wSum = weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < count - 1 && rest > 0; i++) {
      const take = Math.min(rest, Math.max(1, Math.floor((rest * weights[i]) / wSum)));
      parts[i] += take;
      rest -= take;
    }
    parts[count - 1] += rest;
  }
  return parts.map((c) => c / 100);
}

/** 拼手气红包卡片 extra */
export interface LuckyExtra {
  mode: 'lucky';
  /** 每份金额（领取顺序即数组顺序） */
  parts: number[];
  /** 已领明细：{userId, name, amount, at} */
  taken: Array<{ userId: string; name: string; amount: number; at: number }>;
}

/** 惰性清算：过期未领红包/未收转账原路退回；拼手气红包只退无人领取的剩余份额（sync 与 cards 路由顺带调用） */
export async function sweepExpiredCards(): Promise<void> {
  const expired = await db.onlineCard.findMany({
    where: { status: 'pending', type: { in: ['redpacket', 'transfer'] }, expiresAt: { lt: new Date() } },
    take: 50,
  });
  for (const card of expired) {
    try {
      const updated = await db.onlineCard.updateMany({
        where: { id: card.id, status: 'pending' },
        data: { status: 'returned' },
      });
      if (updated.count === 0) continue;
      const extra = safeParse<Partial<LuckyExtra>>(card.extra, {});
      let refund = card.amount;
      if (extra.mode === 'lucky' && Array.isArray(extra.taken)) {
        const takenSum = extra.taken.reduce((a, b) => a + b.amount, 0);
        refund = Math.round((card.amount - takenSum) * 100) / 100;
      }
      if (refund > 0) await walletGain(card.fromUserId, refund, 'refund', '过期退回');
      if (card.messageId) {
        const msg = await db.onlineMessage.findUnique({ where: { id: card.messageId } });
        if (msg) {
          const payload = safeParse<Record<string, unknown>>(msg.payload, {});
          payload.status = 'returned';
          await db.onlineMessage.update({ where: { id: msg.id }, data: { payload: JSON.stringify(payload) } });
          const notify: string[] = [card.fromUserId];
          if (card.toUserId) notify.push(card.toUserId);
          if (card.groupId) notify.push(...(await groupUserIds(card.groupId)));
          pushToUsers(notify, 'card', { messageId: msg.id, cardId: card.id, status: 'returned', payload });
        }
      }
    } catch {
      // 并发下已被处理：跳过
    }
  }
}

/** 房间 JSON（含 members；listen / sync / SSE 共用口径；v136 批次四多人房间） */
export interface ListenRoomRow {
  id: string; hostId: string; peerId: string; songId: string; songName: string; artist: string;
  cover: string; platform: string; positionSec: number; isPlaying: boolean; anchorAt: Date;
  status: string; peerAccepted: boolean; createdAt: Date;
}
export interface ListenMemberRow {
  id: string; roomId: string; userId: string; nickname: string; avatar: string; accepted: boolean; joinedAt: Date;
}

export function listenRoomJson(room: ListenRoomRow, members: ListenMemberRow[]): Record<string, unknown> {
  return {
    id: room.id, hostId: room.hostId, peerId: room.peerId,
    members: members.map((m) => ({ userId: m.userId, nickname: m.nickname, avatar: m.avatar, accepted: m.accepted })),
    songId: room.songId, songName: room.songName, artist: room.artist, cover: room.cover,
    platform: room.platform, positionSec: room.positionSec, isPlaying: room.isPlaying,
    anchorAt: room.anchorAt.toISOString(), status: room.status, peerAccepted: room.peerAccepted,
    createdAt: room.createdAt.toISOString(),
  };
}

/** 房间全员（去重：host + 初代 peer + ListenMember） */
export async function listenRoomUserIds(room: { id: string; hostId: string; peerId: string }): Promise<string[]> {
  const rows = await db.listenMember.findMany({ where: { roomId: room.id }, select: { userId: true } });
  return [...new Set([room.hostId, room.peerId, ...rows.map((r) => r.userId)].filter(Boolean))];
}

/** 惰性清算：一起听邀请发出后一直没人接受（2 分钟）→ 房间过期；v136 多人房：未接受的追加成员 2 分钟踢出（不散场） */
export async function sweepStaleListenRooms(): Promise<void> {
  const stale = await db.listenRoom.findMany({
    where: { status: 'active', peerAccepted: false, createdAt: { lt: new Date(Date.now() - 120_000) } },
    take: 20,
  });
  for (const room of stale) {
    const members = await db.listenMember.findMany({ where: { roomId: room.id } });
    const anyMemberAccepted = members.some((m) => m.accepted);
    if (anyMemberAccepted) {
      // 双人初代 peer 没接受但有别人接受了（3 人房）→ 不散场；只踢未接受的旧邀请
      for (const m of members.filter((x) => !x.accepted && x.joinedAt.getTime() < Date.now() - 120_000)) {
        await db.listenMember.delete({ where: { id: m.id } }).catch(() => undefined);
        pushToUsers([m.userId], 'listen', { kind: 'declined', roomId: room.id });
      }
      continue;
    }
    const updated = await db.listenRoom.updateMany({
      where: { id: room.id, status: 'active', peerAccepted: false },
      data: { status: 'expired' },
    }).catch(() => ({ count: 0 }));
    if (updated.count > 0) {
      const notify = await listenRoomUserIds(room);
      pushToUsers(notify, 'listen', { kind: 'expired', roomId: room.id });
    }
  }
  // 追加成员未接受（房间仍活跃）→ 2 分钟自动踢
  const staleMembers = await db.listenMember.findMany({
    where: { accepted: false, joinedAt: { lt: new Date(Date.now() - 120_000) } },
    take: 30,
  });
  for (const m of staleMembers) {
    const room = await db.listenRoom.findUnique({ where: { id: m.roomId } });
    if (!room || room.status !== 'active') continue;
    await db.listenMember.delete({ where: { id: m.id } }).catch(() => undefined);
    pushToUsers([m.userId], 'listen', { kind: 'declined', roomId: m.roomId });
  }
}

/** 在线状态聚合（内存 SSE 在场 OR lastSeenAt 45s 内活跃） */
export async function friendOnlineState(userId: string): Promise<{ online: boolean; lastSeenAt: string }> {
  const p = await db.onlineProfile.findUnique({ where: { userId } });
  const lastSeenAt = p?.lastSeenAt ?? new Date(0);
  const online = isUserOnline(userId) || Date.now() - lastSeenAt.getTime() < 45_000;
  return { online, lastSeenAt: lastSeenAt.toISOString() };
}

// ---------------- v138 真人通话 ----------------

/** 响铃超时（60s 无人接听 → 未接听） */
export const CALL_RING_TIMEOUT_MS = 60_000;

export interface CallRow {
  id: string; convKey: string; callerId: string; calleeId: string; media: string;
  status: string; channel: string; durationSec: number; messageId: string | null;
  createdAt: Date; acceptedAt: Date | null; endedAt: Date | null;
}

export function callToJson(c: CallRow): Record<string, unknown> {
  return {
    id: c.id, convKey: c.convKey, callerId: c.callerId, calleeId: c.calleeId,
    media: c.media, status: c.status, channel: c.channel, durationSec: c.durationSec,
    createdAt: c.createdAt.toISOString(),
    acceptedAt: c.acceptedAt ? c.acceptedAt.toISOString() : null,
    endedAt: c.endedAt ? c.endedAt.toISOString() : null,
  };
}

/** v138 拉黑判定：任一方向存在拉黑即视为不可互通（单向拉黑双向生效，防骚扰） */
export async function isBlockedEither(a: string, b: string): Promise<boolean> {
  const rows = await db.onlineBlock.findMany({
    where: { OR: [{ userId: a, blockedId: b }, { userId: b, blockedId: a }] },
    select: { userId: true },
  });
  return rows.length > 0;
}

export async function isBlockedBy(blocker: string, target: string): Promise<boolean> {
  const row = await db.onlineBlock.findUnique({ where: { userId_blockedId: { userId: blocker, blockedId: target } } });
  return !!row;
}

/** 通话状态 → 通话卡文案（双方各自视角在客户端渲染；服务端只落事实字段） */
export function callCardPayload(call: CallRow, callerName: string): Record<string, unknown> {
  return {
    callId: call.id,
    media: call.media,
    status: call.status,
    channel: call.channel,
    duration: call.durationSec,
    callerName,
  };
}

/**
 * 通话结束统一收尾：落 callcard 消息进会话（双方聊天记录可见）+ 更新 OnlineCall +
 * SSE 推送消息给双方。幂等：仅 ringing/active 状态可收尾。
 */
export async function finalizeCall(
  call: CallRow,
  status: 'ended' | 'rejected' | 'cancelled' | 'missed' | 'busy',
  durationSec: number,
  channel: string,
): Promise<void> {
  const updated = await db.onlineCall.updateMany({
    where: { id: call.id, status: { in: ['ringing', 'active'] } },
    data: { status, endedAt: new Date(), durationSec: Math.max(0, Math.floor(durationSec)), channel },
  }).catch(() => ({ count: 0 }));
  if (updated.count === 0) return;
  const caller = await db.onlineProfile.findUnique({ where: { userId: call.callerId } });
  const callerName = caller?.nickname ?? '好友';
  const row = await db.onlineMessage.create({
    data: {
      convType: 'direct', convKey: call.convKey, senderId: call.callerId, senderKind: 'user',
      senderName: callerName, senderAvatar: caller?.avatar ?? '', kind: 'callcard',
      content: '', payload: JSON.stringify(callCardPayload({ ...call, status, durationSec, channel }, callerName)),
    },
  });
  await db.onlineCall.update({ where: { id: call.id }, data: { messageId: row.id } }).catch(() => undefined);
  pushToUsers([call.callerId, call.calleeId], 'msg', msgToJson(row));
}

/** 惰性清算：响铃超时未接（60s）→ missed（双方都收到通话卡；呼出方显示未接听） */
export async function sweepStaleCalls(): Promise<void> {
  const stale = await db.onlineCall.findMany({
    where: { status: 'ringing', createdAt: { lt: new Date(Date.now() - CALL_RING_TIMEOUT_MS) } },
    take: 20,
  });
  for (const c of stale) {
    await finalizeCall(c, 'missed', 0, '').catch(() => undefined);
  }
}
