/**
 * v136 批次五：联机朋友圈（真人好友动态 + AI 点赞评论）：
 * GET  /api/online/moments?before=ISO → 我+好友的动态流（30 条/页，含点赞评论）
 *      /api/online/moments?taskId=… → AI 互动任务详情（动态内容 + AI 快照）
 * POST /api/online/moments {action}
 *   - publish {text, images?≤3, inviteAis?} → 落库 + 为每个受邀 AI 建任务推给自己浏览器 + 好友侧刷新提示
 *   - like {momentId} → 点赞/取消切换
 *   - comment {momentId, text} → 真人评论
 *   - aiInteract {taskId, like?, comments?} → AI 互动执行结果提交（发布者浏览器跑完回填：点赞+1~2 条评论）
 *   - delete {momentId} → 删自己的动态（点赞评论级联删）
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { pushToUsers } from '@/lib/server/online-bus';
import { ensureProfile, fail, ok, rateAllow, safeParse } from '@/lib/server/online-core';

export const dynamic = 'force-dynamic';

const MOMENT_TEXT_MAX = 800;
const MOMENT_IMAGE_MAX = 220_000;
const MOMENT_IMAGES_CAP = 3;
const LIST_CAP = 30;

function momentJson(row: {
  id: string; authorId: string; authorName: string; authorAvatar: string; text: string; images: string; createdAt: Date;
}, likes: Array<{ userId: string; name: string; createdAt: Date }>, comments: Array<{
  id: string; authorKind: string; authorId: string; authorName: string; authorAvatar: string; text: string; createdAt: Date;
}>, myId: string): Record<string, unknown> {
  const images = safeParse<string[]>(row.images, []);
  return {
    id: row.id,
    authorId: row.authorId,
    authorName: row.authorName,
    authorAvatar: row.authorAvatar,
    text: row.text,
    images: Array.isArray(images) ? images.slice(0, MOMENT_IMAGES_CAP) : [],
    createdAt: row.createdAt.toISOString(),
    mine: row.authorId === myId,
    likedByMe: likes.some((l) => l.userId === myId),
    // v147 点赞/评论带 authorId：客户端按「备注 > 平台昵称 > 快照名」解析展示（朋友圈不再只显示账号ID）
    likes: likes.map((l) => ({ name: l.name, isAi: l.userId.startsWith('ai-'), userId: l.userId })),
    comments: comments.map((c) => ({
      id: c.id, authorKind: c.authorKind, authorId: c.authorId, authorName: c.authorName, authorAvatar: c.authorAvatar,
      text: c.text, createdAt: c.createdAt.toISOString(),
    })),
  };
}

async function myFriendIds(userId: string): Promise<string[]> {
  const ships = await db.friendship.findMany({ where: { OR: [{ userA: userId }, { userB: userId }] } });
  return ships.map((s) => (s.userA === userId ? s.userB : s.userA));
}

/** 动态 + 点赞 + 评论组装（列表/单条共用） */
async function assemble(rows: Array<{
  id: string; authorId: string; authorName: string; authorAvatar: string; text: string; images: string; createdAt: Date;
}>, myId: string): Promise<Array<Record<string, unknown>>> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [likes, comments] = await Promise.all([
    db.onlineMomentLike.findMany({ where: { momentId: { in: ids } }, orderBy: { createdAt: 'asc' } }),
    db.onlineMomentComment.findMany({ where: { momentId: { in: ids } }, orderBy: { createdAt: 'asc' } }),
  ]);
  const likeBy = new Map<string, typeof likes>();
  const cmtBy = new Map<string, typeof comments>();
  for (const l of likes) {
    const arr = likeBy.get(l.momentId) ?? [];
    arr.push(l);
    likeBy.set(l.momentId, arr);
  }
  for (const c of comments) {
    const arr = cmtBy.get(c.momentId) ?? [];
    arr.push(c);
    cmtBy.set(c.momentId, arr);
  }
  return rows.map((r) => momentJson(r, likeBy.get(r.id) ?? [], cmtBy.get(r.id) ?? [], myId));
}

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);

  // AI 互动任务详情（moment-ai 执行器拉取）
  const taskId = req.nextUrl.searchParams.get('taskId');
  if (taskId) {
    const task = await db.onlineMomentAiTask.findUnique({ where: { id: taskId } });
    if (!task || task.ownerUserId !== user.id) return fail('任务不存在', 404);
    const moment = await db.onlineMoment.findUnique({ where: { id: task.momentId } });
    if (!moment) return fail('动态不存在', 404);
    const author = await ensureProfile(moment.authorId, null);
    const ai = safeParse<{ name?: string; avatar?: string; localCharId?: string; snapshot?: Record<string, unknown> }>(task.aiSnapshot, {});
    return ok({
      task: { id: task.id, momentId: task.momentId },
      ai: { name: ai.name ?? 'AI', avatar: ai.avatar ?? '', localCharId: ai.localCharId ?? '', snapshot: ai.snapshot ?? {} },
      moment: {
        authorName: moment.authorName, authorAvatar: moment.authorAvatar,
        text: moment.text, images: safeParse<string[]>(moment.images, []), createdAt: moment.createdAt.toISOString(),
      },
      authorNickname: author.nickname,
    });
  }

  // 单条刷新
  const momentId = req.nextUrl.searchParams.get('momentId');
  if (momentId) {
    const row = await db.onlineMoment.findUnique({ where: { id: momentId } });
    if (!row) return fail('动态不存在', 404);
    const visible = row.authorId === user.id || (await myFriendIds(user.id)).includes(row.authorId);
    if (!visible) return fail('无权查看', 403);
    return ok({ moments: await assemble([row], user.id) });
  }

  // 动态流（我 + 好友）
  const authorIds = [user.id, ...(await myFriendIds(user.id))];
  const beforeParam = req.nextUrl.searchParams.get('before');
  const before = beforeParam ? new Date(beforeParam) : undefined;
  const rows = await db.onlineMoment.findMany({
    where: { authorId: { in: authorIds }, ...(before && !Number.isNaN(before.getTime()) ? { createdAt: { lt: before } } : {}) },
    orderBy: { createdAt: 'desc' },
    take: LIST_CAP + 1,
  });
  const hasMore = rows.length > LIST_CAP;
  const page = hasMore ? rows.slice(0, LIST_CAP) : rows;
  return ok({ moments: await assemble(page, user.id), hasMore });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');
  const myProfile = await ensureProfile(user.id, user.name);

  if (action === 'publish') {
    if (!rateAllow(`moment:${user.id}`, 10, 60_000)) return fail('发得太快了，休息一下', 429);
    const text = typeof body.text === 'string' ? body.text.slice(0, MOMENT_TEXT_MAX) : '';
    const imagesRaw = Array.isArray(body.images) ? body.images : [];
    const images = imagesRaw.filter((x): x is string => typeof x === 'string' && x.startsWith('data:image/') && x.length <= MOMENT_IMAGE_MAX).slice(0, MOMENT_IMAGES_CAP);
    if (!text.trim() && images.length === 0) return fail('内容不能为空');
    const row = await db.onlineMoment.create({
      data: {
        authorId: user.id, authorName: myProfile.nickname, authorAvatar: myProfile.avatar,
        text: text.trim(), images: JSON.stringify(images),
      },
    });
    // 受邀 AI 建互动任务（推给发布者自己的浏览器执行）
    const inviteAis = Array.isArray(body.inviteAis) ? body.inviteAis.slice(0, 5) : [];
    for (const item of inviteAis) {
      if (!item || typeof item !== 'object') continue;
      const ai = item as Record<string, unknown>;
      const name = typeof ai.name === 'string' ? ai.name.slice(0, 20) : '';
      if (!name) continue;
      const snapshot = typeof ai.snapshot === 'object' && ai.snapshot ? ai.snapshot : {};
      const task = await db.onlineMomentAiTask.create({
        data: {
          momentId: row.id,
          aiSnapshot: JSON.stringify({
            name,
            avatar: typeof ai.avatar === 'string' ? ai.avatar.slice(0, 100_000) : '',
            localCharId: typeof ai.localCharId === 'string' ? ai.localCharId.slice(0, 64) : '',
            snapshot,
          }),
          ownerUserId: user.id,
        },
      });
      pushToUsers([user.id], 'moment-task', { taskId: task.id, momentId: row.id });
    }
    // 好友侧轻提示（打开朋友圈页时拉新即可，客户端可不消费）
    const friendIds = await myFriendIds(user.id);
    if (friendIds.length > 0) pushToUsers(friendIds, 'moment', { kind: 'new', momentId: row.id, authorName: myProfile.nickname });
    return ok({ moment: (await assemble([row], user.id))[0] });
  }

  const momentId = String(body.momentId ?? '');
  const row = await db.onlineMoment.findUnique({ where: { id: momentId } });
  if (!row) return fail('动态不存在', 404);

  if (action === 'like') {
    if (!rateAllow(`like:${user.id}`, 60, 60_000)) return fail('操作太频繁', 429);
    const visible = row.authorId === user.id || (await myFriendIds(user.id)).includes(row.authorId);
    if (!visible) return fail('无权操作', 403);
    const existing = await db.onlineMomentLike.findUnique({ where: { momentId_userId: { momentId, userId: user.id } } });
    if (existing) {
      await db.onlineMomentLike.delete({ where: { momentId_userId: { momentId, userId: user.id } } });
      return ok({ liked: false });
    }
    await db.onlineMomentLike.create({ data: { momentId, userId: user.id, name: myProfile.nickname } });
    // 动态作者收到点赞提示
    if (row.authorId !== user.id) pushToUsers([row.authorId], 'moment', { kind: 'like', momentId, by: myProfile.nickname });
    return ok({ liked: true });
  }

  if (action === 'comment') {
    if (!rateAllow(`comment:${user.id}`, 30, 60_000)) return fail('评论得太快了', 429);
    const visible = row.authorId === user.id || (await myFriendIds(user.id)).includes(row.authorId);
    if (!visible) return fail('无权操作', 403);
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 300) : '';
    if (!text) return fail('评论不能为空');
    const cmt = await db.onlineMomentComment.create({
      data: {
        momentId, authorKind: 'user', authorId: user.id,
        authorName: myProfile.nickname, authorAvatar: myProfile.avatar, text,
      },
    });
    if (row.authorId !== user.id) pushToUsers([row.authorId], 'moment', { kind: 'comment', momentId, by: myProfile.nickname, text });
    return ok({ comment: { id: cmt.id, authorKind: 'user', authorName: myProfile.nickname, authorAvatar: myProfile.avatar, text, createdAt: cmt.createdAt.toISOString() } });
  }

  if (action === 'aiInteract') {
    // 发布者浏览器跑完 AI 互动后的回填：点赞 + 1~2 条评论
    const taskId = String(body.taskId ?? '');
    const task = await db.onlineMomentAiTask.findUnique({ where: { id: taskId } });
    if (!task || task.ownerUserId !== user.id) return fail('任务不存在', 404);
    if (task.momentId !== momentId) return fail('任务与动态不匹配', 400);
    const ai = safeParse<{ name?: string; avatar?: string }>(task.aiSnapshot, {});
    const aiKey = `ai-${(ai.name ?? 'ai').split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36)}`;
    if (body.like === true) {
      await db.onlineMomentLike
        .upsert({
          where: { momentId_userId: { momentId, userId: aiKey } },
          create: { momentId, userId: aiKey, name: ai.name ?? 'AI' },
          update: { name: ai.name ?? 'AI' },
        })
        .catch(() => undefined);
    }
    const comments = Array.isArray(body.comments) ? body.comments : [];
    for (const c of comments.slice(0, 2)) {
      if (typeof c !== 'string' || !c.trim()) continue;
      await db.onlineMomentComment.create({
        data: {
          momentId, authorKind: 'ai', authorId: aiKey,
          authorName: ai.name ?? 'AI', authorAvatar: ai.avatar ?? '', text: c.trim().slice(0, 300),
        },
      });
    }
    await db.onlineMomentAiTask.update({ where: { id: taskId }, data: { done: true } });
    if (row.authorId !== user.id) pushToUsers([row.authorId], 'moment', { kind: 'comment', momentId, by: ai.name ?? 'AI' });
    return ok();
  }

  if (action === 'delete') {
    if (row.authorId !== user.id) return fail('只能删除自己的动态', 403);
    await db.onlineMoment.delete({ where: { id: momentId } });
    await db.onlineMomentLike.deleteMany({ where: { momentId } }).catch(() => undefined);
    await db.onlineMomentComment.deleteMany({ where: { momentId } }).catch(() => undefined);
    await db.onlineMomentAiTask.updateMany({ where: { momentId }, data: { done: true } }).catch(() => undefined);
    return ok();
  }

  return fail('未知操作');
}
