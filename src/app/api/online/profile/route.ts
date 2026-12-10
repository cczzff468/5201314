/**
 * 联机档案：GET /api/online/profile（自动建档，附带钱包与在线统计）
 * PATCH /api/online/profile {nickname?, avatar?, signature?}
 * POST  /api/online/profile {action:'nowPlaying', songName?, artist?} → v136 批次四：上报正在听的歌
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { ensureProfile, ensureWallet, fail, ok, ONLINE_AVATAR_MAX, rateAllow, accountOfAuthUser } from '@/lib/server/online-core';

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const profile = await ensureProfile(user.id, user.name);
  const wallet = await ensureWallet(user.id);
  // v144 联机 ID = 账号：档案附带登录账号（用户名/邮箱前缀），界面不再展示 6 位玩家ID
  const auth = await db.authUser.findUnique({ where: { id: user.id }, select: { name: true, email: true } });
  const [friends, groups, msgCount] = await Promise.all([
    db.friendship.count({ where: { OR: [{ userA: user.id }, { userB: user.id }] } }),
    db.onlineGroupMember.count({ where: { kind: 'user', userId: user.id } }),
    db.onlineMessage.count({ where: { senderId: user.id, senderKind: 'user' } }),
  ]);
  return ok({ profile: { ...profile, account: accountOfAuthUser(auth) || profile.userId.slice(0, 8) }, wallet: { balance: wallet.balance, lastClaimAt: wallet.lastClaimAt?.toISOString() ?? null }, stats: { friends, groups, messages: msgCount } });
}

/** v136 批次四：正在听的歌上报（好友列表/聊天页显示；songName 空=停止上报） */
export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  if (!rateAllow(`nowplaying:${user.id}`, 20, 60_000)) return ok(); // 高频上报静默限频
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (String(body.action ?? '') !== 'nowPlaying') return fail('未知操作');
  const songName = typeof body.songName === 'string' ? body.songName.slice(0, 80) : '';
  const artist = typeof body.artist === 'string' ? body.artist.slice(0, 80) : '';
  if (!songName) {
    await db.onlineProfile.update({ where: { userId: user.id }, data: { nowPlaying: '', nowPlayingAt: new Date() } }).catch(() => undefined);
    return ok();
  }
  await ensureProfile(user.id, user.name);
  await db.onlineProfile.update({
    where: { userId: user.id },
    data: { nowPlaying: `${songName}|${artist}`, nowPlayingAt: new Date() },
  }).catch(() => undefined);
  return ok();
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  if (!rateAllow(`profile:${user.id}`, 12, 60_000)) return fail('改得太频繁了，稍后再试', 429);
  const body = (await req.json().catch(() => ({}))) as { nickname?: unknown; avatar?: unknown; signature?: unknown; wxAvatar?: unknown; qqAvatar?: unknown; infoAvatar?: unknown; musicAvatar?: unknown; wxNickname?: unknown; qqNickname?: unknown };
  const patch: { nickname?: string; avatar?: string; signature?: string; wxAvatar?: string; qqAvatar?: string; infoAvatar?: string; musicAvatar?: string; wxNickname?: string; qqNickname?: string } = {};
  if (typeof body.nickname === 'string') {
    const name = body.nickname.trim().slice(0, 20);
    if (!name) return fail('昵称不能为空');
    patch.nickname = name;
  }
  if (typeof body.avatar === 'string') {
    if (body.avatar && body.avatar.length > ONLINE_AVATAR_MAX) return fail('头像太大（请压缩到 400KB 内）');
    patch.avatar = body.avatar;
  }
  // v140 头像跟随平台：各 App 槽位头像（客户端自动同步本机账号头像；空串 = 清除回退默认）
  for (const [key, val] of [['wxAvatar', body.wxAvatar], ['qqAvatar', body.qqAvatar], ['infoAvatar', body.infoAvatar], ['musicAvatar', body.musicAvatar]] as const) {
    if (typeof val === 'string') {
      if (val && val.length > ONLINE_AVATAR_MAX) return fail('头像太大（请压缩到 400KB 内）');
      patch[key] = val;
    }
  }
  if (typeof body.signature === 'string') patch.signature = body.signature.trim().slice(0, 60);
  // v146 名字跟随平台：微信/QQ 槽位昵称（客户端自动同步本机账号名；空串 = 清除回退 nickname）
  for (const [key, val] of [['wxNickname', body.wxNickname], ['qqNickname', body.qqNickname]] as const) {
    if (typeof val === 'string') patch[key] = val.trim().slice(0, 24);
  }
  if (Object.keys(patch).length === 0) return fail('没有要改的内容');
  await ensureProfile(user.id, user.name);
  const profile = await db.onlineProfile.update({ where: { userId: user.id }, data: patch });
  const auth = await db.authUser.findUnique({ where: { id: user.id }, select: { name: true, email: true } });
  return ok({ profile: { ...profile, account: accountOfAuthUser(auth) || profile.userId.slice(0, 8) } });
}
