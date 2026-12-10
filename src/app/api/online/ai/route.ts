/**
 * AI 回合任务：
 * GET  /api/online/ai?groupId= → 任务详情（触发消息 + 群成员 + 最近历史，归属人浏览器组装回合用）
 * POST /api/online/ai {action:'done', taskId} → 标记完成（AI 发言落库时自动带上）
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { fail, groupConvKey, msgToJson, ok } from '@/lib/server/online-core';

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const groupId = req.nextUrl.searchParams.get('groupId') ?? '';
  const taskId = req.nextUrl.searchParams.get('taskId') ?? '';
  const task = await db.aiTurnTask.findUnique({ where: { id: taskId } });
  if (!task || task.groupId !== groupId || task.ownerUserId !== user.id) return fail('任务不存在', 404);
  const group = await db.onlineGroup.findUnique({ where: { id: groupId } });
  if (!group) return fail('群不存在');
  const members = await db.onlineGroupMember.findMany({ where: { groupId }, orderBy: { joinedAt: 'asc' } });
  const history = await db.onlineMessage.findMany({
    where: { convKey: groupConvKey(groupId) },
    orderBy: { createdAt: 'desc' },
    take: 40,
  });
  return ok({
    task: { id: task.id, groupId: task.groupId, triggerMessageId: task.triggerMsgId },
    group: { id: group.id, name: group.name, announcement: group.announcement },
    members: members.map((m) => ({
      id: m.id, kind: m.kind, userId: m.userId, name: m.name, avatar: m.avatar,
      ownerUserId: m.ownerUserId, localCharId: m.localCharId, role: m.role,
      snapshot: m.kind === 'ai' ? JSON.parse(m.charSnapshot || '{}') : undefined,
    })),
    messages: history.reverse().map(msgToJson),
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (String(body.action ?? '') !== 'done') return fail('未知操作');
  const taskId = String(body.taskId ?? '');
  const task = await db.aiTurnTask.findUnique({ where: { id: taskId } });
  if (!task || task.ownerUserId !== user.id) return fail('任务不存在', 404);
  await db.aiTurnTask.update({ where: { id: taskId }, data: { done: true } });
  return ok();
}
