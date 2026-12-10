/**
 * 联机黑名单（v138）：单向拉黑。
 * GET  /api/online/blacklist → {list: [{userId, nickname, avatar, blockedAt}]}
 * POST /api/online/blacklist {action:'block'|'unblock', userId}
 *   - block：拉黑好友（保留好友关系，微信同款）；被拉黑方发单聊消息被拒收、
 *     无法呼叫/一起听/发好友申请（拦截点在 messages / call / listen / friends 路由）
 *   - unblock：解除拉黑
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { fail, ok } from '@/lib/server/online-core';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const rows = await db.onlineBlock.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
  const profiles = rows.length
    ? await db.onlineProfile.findMany({ where: { userId: { in: rows.map((r) => r.blockedId) } } })
    : [];
  const map = new Map(profiles.map((p) => [p.userId, p]));
  const list = rows.map((r) => {
    const p = map.get(r.blockedId);
    return {
      userId: r.blockedId,
      nickname: p?.nickname ?? '已注销用户',
      avatar: p?.avatar ?? '',
      blockedAt: r.createdAt.toISOString(),
    };
  });
  return ok({ list });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');
  const targetId = String(body.userId ?? '');
  if (!targetId || targetId === user.id) return fail('参数无效');

  if (action === 'block') {
    await db.onlineBlock.upsert({
      where: { userId_blockedId: { userId: user.id, blockedId: targetId } },
      create: { userId: user.id, blockedId: targetId },
      update: {},
    });
    return ok();
  }
  if (action === 'unblock') {
    await db.onlineBlock.deleteMany({ where: { userId: user.id, blockedId: targetId } });
    return ok();
  }
  return fail('未知操作');
}
