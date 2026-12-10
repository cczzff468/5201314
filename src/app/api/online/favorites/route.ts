/**
 * 消息收藏（v138）：长按收藏 → 快照落库（原消息被撤回/删除不影响收藏内容）。
 * GET    /api/online/favorites           → {favorites: [{id, snapshot, createdAt}]}
 * POST   /api/online/favorites {msgId}   → 校验会话访问权 → 快照收藏（去重：同消息同用户只收一次）
 * DELETE /api/online/favorites?id=       → 删除收藏
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { fail, msgToJson, ok, safeParse } from '@/lib/server/online-core';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const rows = await db.onlineFavorite.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return ok({
    favorites: rows.map((r) => ({ id: r.id, createdAt: r.createdAt.toISOString(), ...safeParse<Record<string, unknown>>(r.snapshot, {}) })),
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const msgId = String(body.msgId ?? '');
  const msg = msgId ? await db.onlineMessage.findUnique({ where: { id: msgId } }) : null;
  if (!msg) return fail('消息不存在');

  // 会话访问校验（同 messages GET 口径）：只有会话成员能收藏会话里的消息
  const [t, a, b] = msg.convKey.split(':');
  if (t === 'd') {
    if (a !== user.id && b !== user.id) return fail('无权收藏该消息', 403);
  } else if (t === 'g') {
    const member = await db.onlineGroupMember.findFirst({ where: { groupId: a, kind: 'user', userId: user.id } });
    if (!member) return fail('无权收藏该消息', 403);
  } else if (t === 'l') {
    const room = await db.listenRoom.findUnique({ where: { id: a } });
    const inRoom = room && (room.hostId === user.id || room.peerId === user.id
      || !!(await db.listenMember.findUnique({ where: { roomId_userId: { roomId: a, userId: user.id } } })));
    if (!inRoom) return fail('无权收藏该消息', 403);
  } else {
    return fail('会话类型无效');
  }
  if (msg.kind === 'system' || msg.senderKind === 'system') return fail('系统消息不能收藏');

  // 去重：同一消息同一用户只收藏一次（收藏上限 200，全量扫一眼够用）
  const all = await db.onlineFavorite.findMany({ where: { userId: user.id }, select: { snapshot: true } });
  for (const f of all) {
    const snap = safeParse<{ msgId?: string }>(f.snapshot, {});
    if (snap.msgId === msg.id) return fail('已经收藏过了');
  }

  const json = msgToJson(msg);
  const payload = safeParse<Record<string, unknown>>(msg.payload, {});
  // 快照裁剪：语音/图片 data URL 保留（≤600KB 上限本来就过了），文本截断
  const snapshot = JSON.stringify({
    msgId: msg.id,
    convType: msg.convType,
    convKey: msg.convKey,
    kind: msg.kind,
    content: msg.content.slice(0, 500),
    senderName: msg.senderName,
    senderAvatar: msg.senderAvatar,
    payload,
    createdAt: json.createdAt as string,
  });
  if (snapshot.length > 650_000) return fail('内容太大，无法收藏');
  const row = await db.onlineFavorite.create({ data: { userId: user.id, snapshot } });
  return ok({ id: row.id });
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const id = req.nextUrl.searchParams.get('id') ?? '';
  if (!id) return fail('缺少 id');
  const row = await db.onlineFavorite.findUnique({ where: { id } });
  if (!row || row.userId !== user.id) return fail('收藏不存在', 404);
  await db.onlineFavorite.delete({ where: { id } });
  return ok();
}
