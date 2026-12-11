/**
 * 用户搜索：GET /api/online/search?q=账号/搜索码/玩家ID(userId)/昵称
 * v143 修复「有时找不到」：①全角数字/空格/连字符归一（中文键盘输入「１２３４５６」带全角、
 * 复制 ID 带空格都算纯数字搜索码）；②支持用完整 userId（cmx… 长 ID）精确找人；
 * ③结果头像带平台槽位兑底（只设微信头像的玩家不再显示灰剪影）。
 * v144 联机 ID = 账号：新增按登录账号（用户名/邮箱）搜索——报账号就能搜到人。
 * 只返回已建档用户的公共字段；不暴露完整邮箱（展示邮箱前缀）。
 * v138 聊天搜索：GET /api/online/search?q=&scope=chat → 好友/群/聊天记录三段结果
 *   （联机中心「搜索」页用；聊天记录按我的全部会话模糊匹配，前 40 条带会话名）。
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { ensureProfile, fail, ok, areFriends, directConvKey, groupConvKey, displayAvatarFor, accountOfAuthUser } from '@/lib/server/online-core';

/** v149 渠道隔离：好友关系是否来自指定 App（srcApp=wx/qq）。
 *  QQ 搜人时只认 QQ 里加的好友（微信里加的显示「加好友」而不是「已是好友」——
 *  机主令「QQ 和微信加的联机好友数据隔离」）；未指定 srcApp 时退化为旧口径（任一好友关系都算）。 */
async function areFriendsInApp(a: string, b: string, srcApp: string): Promise<boolean> {
  if (!srcApp) return areFriends(a, b);
  const [x, y] = a < b ? [a, b] : [b, a];
  const row = await db.friendship.findUnique({ where: { userA_userB: { userA: x, userB: y } } });
  return !!row && row.srcApp === srcApp;
}

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  await ensureProfile(user.id, user.name);
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim();
  if (!q) return ok({ users: [] });
  const scope = req.nextUrl.searchParams.get('scope') ?? '';

  // ---- v138 聊天全局搜：好友 + 群 + 聊天记录 ----
  if (scope === 'chat') {
    if (q.length < 1) return ok({ friends: [], groups: [], messages: [] });
    const like = { contains: q };
    // 我的好友（昵称匹配）
    const ships = await db.friendship.findMany({ where: { OR: [{ userA: user.id }, { userB: user.id }] } });
    const friendIds = ships.map((s) => (s.userA === user.id ? s.userB : s.userA));
    const friendProfiles = friendIds.length
      ? await db.onlineProfile.findMany({ where: { userId: { in: friendIds }, nickname: like } })
      : [];
    // 我的群（群名匹配）
    const myGroups = await db.onlineGroupMember.findMany({ where: { kind: 'user', userId: user.id }, select: { groupId: true } });
    const groupIds = myGroups.map((g) => g.groupId);
    const groupRows = groupIds.length
      ? await db.onlineGroup.findMany({ where: { id: { in: groupIds }, name: like } })
      : [];
    // 我的会话键（单聊 + 群）里的消息内容模糊匹配（文本内容 + 语音转写文本）
    const convKeys = friendIds.map((fid) => directConvKey(user.id, fid));
    for (const gid of groupIds) convKeys.push(groupConvKey(gid));
    const msgRows = convKeys.length
      ? await db.onlineMessage.findMany({
          where: {
            convKey: { in: convKeys },
            recalled: false,
            OR: [
              { kind: 'text', content: like },
              // 语音转写存 payload JSON（transcript 字段，中文不转义，contains 可命中）
              { kind: 'voice', payload: like },
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: 40,
        })
      : [];
    // 会话名解析（单聊=对端昵称；群=群名）
    const peerIds = [...new Set(friendIds)];
    const peerProfiles = peerIds.length
      ? await db.onlineProfile.findMany({ where: { userId: { in: peerIds } } })
      : [];
    const nameById = new Map<string, string>();
    for (const p of peerProfiles) nameById.set(p.userId, p.nickname);
    const groupNameById = new Map<string, string>();
    for (const g of groupRows) groupNameById.set(g.id, g.name);
    if (groupIds.length) {
      const allMyGroups = await db.onlineGroup.findMany({ where: { id: { in: groupIds } } });
      for (const g of allMyGroups) groupNameById.set(g.id, g.name);
    }
    const convName = (key: string): string => {
      const [t, a, b] = key.split(':');
      if (t === 'g') return groupNameById.get(a) ?? '群聊';
      const peerId = a === user.id ? b : a;
      return nameById.get(peerId) ?? '好友';
    };
    return ok({
      friends: friendProfiles.slice(0, 10).map((p) => ({
        userId: p.userId, nickname: p.nickname, avatar: p.avatar, online: false,
      })),
      groups: groupRows.slice(0, 10).map((g) => ({ groupId: g.id, name: g.name, avatar: g.avatar })),
      messages: msgRows.map((m) => {
        // 语音消息展示转写文本（从 payload 提取；无转写回退占位）
        let text = m.content;
        if (m.kind === 'voice') {
          try {
            const payload = JSON.parse(m.payload || '{}') as { transcript?: string };
            text = payload.transcript ?? '[语音]';
          } catch {
            text = '[语音]';
          }
        }
        return {
          id: m.id, convKey: m.convKey, convType: m.convType, convName: convName(m.convKey),
          senderName: m.senderName, content: text.slice(0, 120), createdAt: m.createdAt.toISOString(),
        };
      }),
    });
  }

  // v143 归一：全角数字→半角（NFKC）、去空格/连字符——中文键盘输全角数字也能搜到
  const norm = q.normalize('NFKC').replace(/[\s\-—–]/g, '');
  const code = /^\d{4,10}$/.test(norm) ? norm : null;
  // v144 按登录账号搜（用户名 contains / 邮箱前缀 contains）→ 命中的 userId 并入候选
  const accountRows = await db.authUser.findMany({
    where: { OR: [{ name: { contains: q } }, { email: { contains: q } }] },
    select: { id: true, name: true, email: true },
    take: 40,
  });
  const accountHitIds = accountRows.map((a) => a.id).filter((id) => id !== user.id);
  const accountById = new Map(accountRows.map((a) => [a.id, accountOfAuthUser(a)]));
  const rows = await db.onlineProfile.findMany({
    where: code
      ? { OR: [{ searchCode: code }, { userId: q }, ...(accountHitIds.length ? [{ userId: { in: accountHitIds } }] : [])] }
      : { OR: [{ nickname: { contains: q } }, { userId: q }, ...(accountHitIds.length ? [{ userId: { in: accountHitIds } }] : [])] },
    take: 20,
    orderBy: { lastSeenAt: 'desc' },
  });
  // v149 渠道隔离：搜索请求带 srcApp（wx|qq）→ isFriend 按该 App 的好友关系判定
  const srcAppParam = req.nextUrl.searchParams.get('srcApp') ?? '';
  const srcApp = srcAppParam === 'qq' ? 'qq' : srcAppParam === 'wx' ? 'wx' : '';
  const users: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.userId === user.id || seen.has(r.userId)) continue;
    seen.add(r.userId);
    // 账号：搜索命中的直接用；没命中的批量查一次
    let account = accountById.get(r.userId) ?? '';
    if (!account) {
      const auth = await db.authUser.findUnique({ where: { id: r.userId }, select: { name: true, email: true } });
      account = accountOfAuthUser(auth);
    }
    users.push({
      userId: r.userId,
      nickname: r.nickname,
      // v4.9.39 槽位昵称下发：微信/QQ 加好友后显示对方在该 App 里的显示名（无槽位回退全局昵称）
      wxNickname: r.wxNickname || undefined,
      qqNickname: r.qqNickname || undefined,
      // v143 展示头像：微信槽位优先（与其它界面同口径）
      // v4.9.36 头像全槽位兑底（微信/QQ 搜索结果一致；只设任一 App 头像的玩家不再灰剪影）
      avatar: displayAvatarFor(r, srcApp === 'qq' ? 'qq' : 'wx'),
      signature: r.signature,
      searchCode: r.searchCode,
      account,
      isFriend: await areFriendsInApp(user.id, r.userId, srcApp),
    });
  }
  return ok({ users });
}
