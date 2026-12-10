/**
 * 联机群：
 * GET  /api/online/groups → 我参加的全部群（含成员快照）
 * POST /api/online/groups {action}
 *   - create   {name, members:[{kind:'user',userId} | {kind:'ai',name,avatar,snapshot,localCharId}]}
 *              → 建群（建者恒为群主；AI 成员必须是自己的角色；全员系统消息）
 *   - addMember {groupId, member:{kind:'user',userId} | {kind:'ai',...}}（群主/管理员）
 *   - removeMember {groupId, memberRowId}（群主/管理员；移除 AI 需为其归属人）
 *   - update   {groupId, name?, announcement?, avatar?}（群主/管理员；v149 avatar = 群头像 dataURL）
 *   - setRole  {groupId, memberRowId, role:'admin'|'member'}（仅群主：设/撤管理员）
 *   - mute     {groupId, memberRowId, ms}（群主/管理员禁言普通成员；ms=0 解除）
 *   - transfer {groupId, memberRowId}（仅群主：转让群主身份）
 *   - leave    {groupId}（群主退出=解散并全员通知）
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { pushToUsers } from '@/lib/server/online-bus';
import {
  areFriends, ensureProfile, fail, groupConvKey, groupUserIds, GROUP_MEMBER_CAP, insertSystemMsg,
  msgToJson, ok, ONLINE_AVATAR_MAX, rateAllow, safeParse,
} from '@/lib/server/online-core';

interface MemberInput {
  kind?: unknown;
  userId?: unknown;
  name?: unknown;
  avatar?: unknown;
  snapshot?: unknown;
  localCharId?: unknown;
}

/** v149 禁言时长文案（分钟/小时/天） */
function muteLabel(ms: number): string {
  const min = Math.ceil(ms / 60000);
  if (min < 60) return `${min} 分钟`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} 小时`;
  return `${Math.round(h / 24)} 天`;
}

function normalizeAiSnapshot(raw: unknown): Record<string, string | null> {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pick = (k: string): string | null => (typeof src[k] === 'string' ? (src[k] as string).slice(0, 5000) : null);
  return {
    gender: pick('gender'),
    age: pick('age'),
    height: pick('height'),
    weight: pick('weight'),
    occupation: pick('occupation'),
    company: pick('company'),
    region: pick('region'),
    persona: pick('persona'),
    background: pick('background'),
    expressStyle: pick('expressStyle'),
    customRules: pick('customRules'),
    relation: pick('relation'),
    birthday: pick('birthday'),
    nickname: pick('nickname'),
  };
}

async function groupPayload(groupId: string): Promise<Record<string, unknown> | null> {
  const group = await db.onlineGroup.findUnique({ where: { id: groupId } });
  if (!group) return null;
  const members = await db.onlineGroupMember.findMany({ where: { groupId }, orderBy: { joinedAt: 'asc' } });
  return {
    id: group.id,
    name: group.name,
    avatar: group.avatar,
    ownerId: group.ownerId,
    announcement: group.announcement,
    createdAt: group.createdAt.toISOString(),
    members: members.map((m) => ({
      id: m.id,
      kind: m.kind,
      userId: m.userId,
      name: m.name,
      avatar: m.avatar,
      ownerUserId: m.ownerUserId,
      localCharId: m.localCharId,
      role: m.role,
      // v149 禁言到期（null/过去 = 未禁言；客户端显示「被禁言」标识与拦截提示）
      mutedUntil: m.mutedUntil ? m.mutedUntil.toISOString() : null,
      snapshot: m.kind === 'ai' ? safeParse<Record<string, string | null>>(m.charSnapshot, {}) : undefined,
    })),
  };
}

async function myGroupIds(userId: string): Promise<string[]> {
  const rows = await db.onlineGroupMember.findMany({ where: { kind: 'user', userId }, select: { groupId: true } });
  return rows.map((r) => r.groupId);
}

/** 批量组装群载荷（群+成员各一次查询，避免逐群 N+1） */
async function groupPayloads(ids: string[]): Promise<Array<Record<string, unknown>>> {
  if (ids.length === 0) return [];
  const grpRows = await db.onlineGroup.findMany({ where: { id: { in: ids } } });
  const memberRows = await db.onlineGroupMember.findMany({ where: { groupId: { in: ids } }, orderBy: { joinedAt: 'asc' } });
  const byId = new Map(grpRows.map((g) => [g.id, g]));
  const membersByGroup = new Map<string, typeof memberRows>();
  for (const m of memberRows) {
    const list = membersByGroup.get(m.groupId) ?? [];
    list.push(m);
    membersByGroup.set(m.groupId, list);
  }
  const out: Array<Record<string, unknown>> = [];
  for (const id of ids) {
    const group = byId.get(id);
    if (!group) continue;
    const members = membersByGroup.get(id) ?? [];
    out.push({
      id: group.id,
      name: group.name,
      avatar: group.avatar,
      ownerId: group.ownerId,
      announcement: group.announcement,
      createdAt: group.createdAt.toISOString(),
      members: members.map((m) => ({
        id: m.id,
        kind: m.kind,
        userId: m.userId,
        name: m.name,
        avatar: m.avatar,
        ownerUserId: m.ownerUserId,
        localCharId: m.localCharId,
        role: m.role,
        mutedUntil: m.mutedUntil ? m.mutedUntil.toISOString() : null,
        snapshot: m.kind === 'ai' ? safeParse<Record<string, string | null>>(m.charSnapshot, {}) : undefined,
      })),
    });
  }
  return out;
}

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  await ensureProfile(user.id, user.name);
  const groups = await groupPayloads(await myGroupIds(user.id));
  groups.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return ok({ groups });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  if (!rateAllow(`groups:${user.id}`, 20, 60_000)) return fail('操作太频繁，稍后再试', 429);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');
  const myProfile = await ensureProfile(user.id, user.name);

  if (action === 'create') {
    const name = String(body.name ?? '').trim().slice(0, 24);
    if (!name) return fail('群名不能为空');
    const members = Array.isArray(body.members) ? (body.members as MemberInput[]).slice(0, GROUP_MEMBER_CAP) : [];
    const group = await db.onlineGroup.create({ data: { name, ownerId: user.id } });
    const gkey = groupConvKey(group.id);
    await db.onlineGroupMember.create({
      data: { groupId: group.id, kind: 'user', userId: user.id, name: myProfile.nickname, avatar: myProfile.avatar, role: 'owner' },
    });
    const addedNames: string[] = [];
    for (const m of members) {
      if (m.kind === 'user' && typeof m.userId === 'string' && m.userId !== user.id) {
        if (!(await areFriends(user.id, m.userId))) continue;
        const p = await db.onlineProfile.findUnique({ where: { userId: m.userId } });
        if (!p) continue;
        const count = await db.onlineGroupMember.count({ where: { groupId: group.id } });
        if (count >= GROUP_MEMBER_CAP) break;
        await db.onlineGroupMember.create({
          data: { groupId: group.id, kind: 'user', userId: m.userId, name: p.nickname, avatar: p.avatar },
        });
        addedNames.push(p.nickname);
      } else if (m.kind === 'ai' && typeof m.name === 'string' && m.name.trim()) {
        const avatar = typeof m.avatar === 'string' ? m.avatar.slice(0, ONLINE_AVATAR_MAX) : '';
        const count = await db.onlineGroupMember.count({ where: { groupId: group.id } });
        if (count >= GROUP_MEMBER_CAP) break;
        await db.onlineGroupMember.create({
          data: {
            groupId: group.id,
            kind: 'ai',
            name: m.name.trim().slice(0, 20),
            avatar,
            charSnapshot: JSON.stringify(normalizeAiSnapshot(m.snapshot)),
            ownerUserId: user.id,
            localCharId: typeof m.localCharId === 'string' ? m.localCharId : null,
          },
        });
        addedNames.push(`${m.name.trim()}（AI）`);
      }
    }
    const userIds = await groupUserIds(group.id);
    await insertSystemMsg('group', gkey, `${myProfile.nickname} 创建了群聊「${name}」${addedNames.length ? `，并邀请 ${addedNames.join('、')} 加入` : ''}`, userIds);
    pushToUsers(userIds, 'grp', { kind: 'group-updated', groupId: group.id });
    return ok({ group: await groupPayload(group.id) });
  }

  const groupId = String(body.groupId ?? '');
  const group = await db.onlineGroup.findUnique({ where: { id: groupId } });
  if (!group) return fail('群不存在');
  const me = await db.onlineGroupMember.findFirst({ where: { groupId, kind: 'user', userId: user.id } });
  if (!me) return fail('你不是群成员', 403);
  const gkey = groupConvKey(groupId);

  if (action === 'addMember') {
    if (me.role !== 'owner' && me.role !== 'admin') return fail('只有群主或管理员可以邀请', 403);
    const m = (body.member ?? {}) as MemberInput;
    const userIds = await groupUserIds(groupId);
    if (m.kind === 'user' && typeof m.userId === 'string') {
      if (!(await areFriends(user.id, m.userId))) return fail('只能邀请自己的好友');
      const p = await db.onlineProfile.findUnique({ where: { userId: m.userId } });
      if (!p) return fail('对方不存在');
      const count = await db.onlineGroupMember.count({ where: { groupId } });
      if (count >= GROUP_MEMBER_CAP) return fail('群成员已满');
      const dup = await db.onlineGroupMember.findFirst({ where: { groupId, kind: 'user', userId: m.userId } });
      if (dup) return fail('对方已在群里');
      await db.onlineGroupMember.create({ data: { groupId, kind: 'user', userId: m.userId, name: p.nickname, avatar: p.avatar } });
      await insertSystemMsg('group', gkey, `${p.nickname} 加入了群聊`, [...userIds, m.userId]);
      pushToUsers([...userIds, m.userId], 'grp', { kind: 'group-updated', groupId });
      return ok();
    }
    if (m.kind === 'ai' && typeof m.name === 'string' && m.name.trim()) {
      const count = await db.onlineGroupMember.count({ where: { groupId } });
      if (count >= GROUP_MEMBER_CAP) return fail('群成员已满');
      const avatar = typeof m.avatar === 'string' ? m.avatar.slice(0, ONLINE_AVATAR_MAX) : '';
      await db.onlineGroupMember.create({
        data: {
          groupId, kind: 'ai', name: m.name.trim().slice(0, 20), avatar,
          charSnapshot: JSON.stringify(normalizeAiSnapshot(m.snapshot)),
          ownerUserId: user.id,
          localCharId: typeof m.localCharId === 'string' ? m.localCharId : null,
        },
      });
      await insertSystemMsg('group', gkey, `${myProfile.nickname} 邀请 AI「${m.name.trim()}」加入了群聊`, userIds);
      pushToUsers(userIds, 'grp', { kind: 'group-updated', groupId });
      return ok();
    }
    return fail('参数无效');
  }

  if (action === 'removeMember') {
    const memberRowId = String(body.memberRowId ?? '');
    const target = await db.onlineGroupMember.findUnique({ where: { id: memberRowId } });
    if (!target || target.groupId !== groupId) return fail('成员不存在');
    const isOwner = me.role === 'owner';
    const isAdmin = me.role === 'admin';
    const isAiOwner = target.kind === 'ai' && target.ownerUserId === user.id;
    if (target.id === me.id && isOwner) return fail('群主请使用解散群聊');
    if (!isOwner && !isAdmin && !isAiOwner && target.id !== me.id) return fail('没有权限移除该成员', 403);
    await db.onlineGroupMember.delete({ where: { id: memberRowId } });
    const userIds = await groupUserIds(groupId);
    if (target.kind === 'user' && target.userId) {
      await insertSystemMsg('group', gkey, target.id === me.id ? `${target.name} 退出了群聊` : `${target.name} 被移出了群聊`, [...userIds, target.userId]);
      pushToUsers([...userIds, target.userId], 'grp', { kind: 'group-updated', groupId });
    } else {
      await insertSystemMsg('group', gkey, `AI「${target.name}」被移出了群聊`, userIds);
      pushToUsers(userIds, 'grp', { kind: 'group-updated', groupId });
    }
    return ok();
  }

  if (action === 'update') {
    if (me.role !== 'owner' && me.role !== 'admin') return fail('只有群主或管理员可以修改', 403);
    const patch: { name?: string; announcement?: string; avatar?: string } = {};
    if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim().slice(0, 24);
    if (typeof body.announcement === 'string') patch.announcement = body.announcement.trim().slice(0, 200);
    // v149 群头像（机主令「联机群换头像」）：群主/管理员可改，dataURL 走 ONLINE_AVATAR_MAX 门牌
    if (typeof body.avatar === 'string') {
      const av = body.avatar.startsWith('data:image/') ? body.avatar.slice(0, ONLINE_AVATAR_MAX) : body.avatar.slice(0, 500);
      patch.avatar = av;
    }
    if (Object.keys(patch).length === 0) return fail('没有要改的内容');
    await db.onlineGroup.update({ where: { id: groupId }, data: patch });
    const userIds = await groupUserIds(groupId);
    if (patch.name) await insertSystemMsg('group', gkey, `群名修改为「${patch.name}」`, userIds);
    if (patch.avatar) await insertSystemMsg('group', gkey, `${myProfile.nickname} 修改了群头像`, userIds);
    if (patch.announcement !== undefined && patch.announcement) {
      await insertSystemMsg('group', gkey, `群公告：${patch.announcement}`, userIds);
    }
    pushToUsers(userIds, 'grp', { kind: 'group-updated', groupId });
    return ok();
  }

  if (action === 'setRole') {
    if (me.role !== 'owner') return fail('只有群主可以设置管理员', 403);
    const memberRowId = String(body.memberRowId ?? '');
    const target = await db.onlineGroupMember.findUnique({ where: { id: memberRowId } });
    if (!target || target.groupId !== groupId) return fail('成员不存在');
    if (target.kind !== 'user') return fail('只能给真人成员设置管理员');
    if (target.role === 'owner') return fail('群主身份不能变更');
    const role = body.role === 'admin' ? 'admin' : 'member';
    if (target.role === role) return fail(role === 'admin' ? '对方已是管理员' : '对方不是管理员');
    await db.onlineGroupMember.update({ where: { id: memberRowId }, data: { role } });
    const userIds = await groupUserIds(groupId);
    await insertSystemMsg('group', gkey, role === 'admin' ? `${target.name} 被设为管理员` : `${target.name} 的管理员身份已被撤销`, userIds);
    pushToUsers(userIds, 'grp', { kind: 'group-updated', groupId });
    return ok({ role });
  }

  // v149 禁言/解禁（机主令「管理员添加取消管理员禁言转让群主」）：群主/管理员可禁言普通成员，
  //  ms=0 解除；服务端在消息发送侧强制拦截（messages route）；系统消息全员可见
  if (action === 'mute') {
    if (me.role !== 'owner' && me.role !== 'admin') return fail('只有群主或管理员可以禁言', 403);
    const memberRowId = String(body.memberRowId ?? '');
    const target = await db.onlineGroupMember.findUnique({ where: { id: memberRowId } });
    if (!target || target.groupId !== groupId) return fail('成员不存在');
    if (target.kind !== 'user') return fail('只能禁言真人成员');
    if (target.role === 'owner') return fail('群主不能被禁言');
    if (me.role === 'admin' && target.role === 'admin') return fail('管理员只能禁言普通成员');
    if (target.id === me.id) return fail('不能禁言自己');
    const ms = Math.max(0, Math.min(Number(body.ms ?? 0) || 0, 30 * 24 * 3600 * 1000));
    await db.onlineGroupMember.update({
      where: { id: memberRowId },
      data: { mutedUntil: ms > 0 ? new Date(Date.now() + ms) : null },
    });
    const userIds = await groupUserIds(groupId);
    if (ms > 0) {
      await insertSystemMsg('group', gkey, `${target.name} 被禁言（${muteLabel(ms)}）`, userIds);
    } else {
      await insertSystemMsg('group', gkey, `${target.name} 被解除禁言`, userIds);
    }
    pushToUsers(userIds, 'grp', { kind: 'group-updated', groupId });
    return ok();
  }

  // v149 转让群主（仅群主）：目标必须是真人成员；身份互换 + 群主移交 + 系统消息
  if (action === 'transfer') {
    if (me.role !== 'owner') return fail('只有群主可以转让群主', 403);
    const memberRowId = String(body.memberRowId ?? '');
    const target = await db.onlineGroupMember.findUnique({ where: { id: memberRowId } });
    if (!target || target.groupId !== groupId) return fail('成员不存在');
    if (target.kind !== 'user') return fail('只能转让给真人成员');
    if (target.role === 'owner') return fail('目标不能是群主自己');
    await db.onlineGroupMember.update({ where: { id: me.id }, data: { role: 'member' } });
    await db.onlineGroupMember.update({ where: { id: memberRowId }, data: { role: 'owner' } });
    await db.onlineGroup.update({ where: { id: groupId }, data: { ownerId: target.userId ?? '' } }).catch(() => undefined);
    const userIds = await groupUserIds(groupId);
    await insertSystemMsg('group', gkey, `群主已转让给 ${target.name}`, userIds);
    pushToUsers(userIds, 'grp', { kind: 'group-updated', groupId });
    return ok();
  }

  if (action === 'leave') {
    if (me.role === 'owner') {
      const userIds = await groupUserIds(groupId);
      await db.onlineGroupMember.deleteMany({ where: { groupId } });
      await db.onlineGroup.delete({ where: { id: groupId } });
      await db.onlineMessage.updateMany({ where: { convKey: gkey }, data: { recalled: true } });
      await db.aiTurnTask.updateMany({ where: { groupId, done: false }, data: { done: true } });
      await insertSystemMsg('group', gkey, `群主 ${myProfile.nickname} 解散了群聊「${group.name}」`, userIds);
      pushToUsers(userIds, 'grp', { kind: 'group-dissolved', groupId });
      return ok({ dissolved: true });
    }
    await db.onlineGroupMember.delete({ where: { id: me.id } });
    const userIds = await groupUserIds(groupId);
    await insertSystemMsg('group', gkey, `${myProfile.nickname} 退出了群聊`, [...userIds, user.id]);
    pushToUsers([...userIds, user.id], 'grp', { kind: 'group-updated', groupId });
    return ok();
  }

  return fail('未知操作');
}
