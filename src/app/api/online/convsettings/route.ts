/**
 * 会话设置（v138）：置顶 / 消息免打扰（每用户每会话一行，跨设备同步）。
 * GET  /api/online/convsettings → {settings: {convKey: {pinned, muted}}}
 * POST /api/online/convsettings {convKey, pinned?, muted?, hidden?} → upsert（只改传入字段）
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { fail, ok } from '@/lib/server/online-core';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const convKey = String(body.convKey ?? '');
  if (!convKey || convKey.length > 80) return fail('缺少会话');
  const patch: { pinned?: boolean; muted?: boolean; hidden?: boolean } = {};
  if (typeof body.pinned === 'boolean') patch.pinned = body.pinned;
  if (typeof body.muted === 'boolean') patch.muted = body.muted;
  // v146 不显示该聊天/删除该聊天（新消息到达自动取消，微信同款语义）
  if (typeof body.hidden === 'boolean') patch.hidden = body.hidden;
  const existing = await db.onlineConvSetting.findUnique({
    where: { userId_convKey: { userId: user.id, convKey } },
  });
  const next = {
    pinned: patch.pinned ?? existing?.pinned ?? false,
    muted: patch.muted ?? existing?.muted ?? false,
    hidden: patch.hidden ?? existing?.hidden ?? false,
  };
  await db.onlineConvSetting.upsert({
    where: { userId_convKey: { userId: user.id, convKey } },
    create: { userId: user.id, convKey, ...next },
    update: next,
  });
  return ok({ settings: { [convKey]: next } });
}
