/**
 * v141 群语音通话（mesh WebRTC 多人语音）：
 *
 * GET  /api/online/gcall?groupId= → 群当前进行中的通话（无 = null；群聊页顶栏角标/晚加入者入口）
 *
 * POST /api/online/gcall {action}
 *   - start {groupId}            → 建房（发起人即首位成员，status=active）+ SSE 'gcall' invite
 *                                  推给群内其他真人成员（离线者 Web Push）；已在通话中的群不可重复开
 *   - join {callId}              → 加入（成员行 upsert，leftAt 清空）+ SSE state 全员广播
 *                                  （新人拿成员表建 mesh 对等连接）
 *   - leave {callId}             → 退出（leftAt 落位）；全员退完 → 通话结束 + 群系统消息
 *   - mute {callId, muted}       → 麦克风状态广播（成员表持久 + SSE state）
 *   - signal {callId, toUserId, data} → WebRTC 信令定向转发（offer/answer/ice；
 *                                  高频小包独立限频桶，SSE 直推目标用户不落库）
 *
 * 通话状态机极简：房 active 期间任意进出；最后一人 leave（或 3 小时超时清扫）→ ended。
 * 历史不落聊天记录（多人无统一通话卡口径），群系统消息只发「开始/结束」两条提示。
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { pushToUsers, isUserOnline } from '@/lib/server/online-bus';
import { pushToUser } from '@/lib/server/push-send';
import {
  ensureProfile, fail, groupConvKey, groupUserIds, insertSystemMsg, ok, rateAllow,
} from '@/lib/server/online-core';

export const dynamic = 'force-dynamic';

/** 成员表 JSON（按加入序） */
function membersJson(ms: Array<{ userId: string; nickname: string; avatar: string; micMuted: boolean; joinedAt: Date }>): Array<Record<string, unknown>> {
  return ms.map((m) => ({
    userId: m.userId,
    nickname: m.nickname,
    avatar: m.avatar,
    micMuted: m.micMuted,
    joinedAt: m.joinedAt.toISOString(),
  }));
}

/** 通话 JSON（含成员） */
async function callJson(callId: string): Promise<Record<string, unknown> | null> {
  const call = await db.onlineGroupCall.findUnique({ where: { id: callId }, include: { members: true } });
  if (!call) return null;
  const live = call.members.filter((m) => !m.leftAt).sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime());
  const group = await db.onlineGroup.findUnique({ where: { id: call.groupId } });
  return {
    id: call.id,
    groupId: call.groupId,
    groupName: group?.name ?? '群聊',
    status: call.status,
    createdAt: call.createdAt.toISOString(),
    startedAt: call.startedAt?.toISOString() ?? null,
    members: membersJson(live),
  };
}

/** SSE 'gcall' 事件广播给在场成员（可选追加额外接收人，如 invite 目标） */
async function broadcastState(callId: string, extraUserIds: string[] = []): Promise<Record<string, unknown> | null> {
  const json = await callJson(callId);
  if (!json) return null;
  const memberIds = (json.members as Array<{ userId: string }>).map((m) => m.userId);
  const targets = [...new Set([...memberIds, ...extraUserIds])];
  pushToUsers(targets, 'gcall', { kind: 'state', call: json });
  return json;
}

/** 结束清算：最后一人离开 / 超时 → ended + 群系统消息 */
async function finalizeIfEmpty(callId: string): Promise<void> {
  const call = await db.onlineGroupCall.findUnique({ where: { id: callId }, include: { members: true } });
  if (!call || call.status === 'ended') return;
  const live = call.members.filter((m) => !m.leftAt);
  if (live.length > 0) return;
  await db.onlineGroupCall.update({
    where: { id: callId },
    data: { status: 'ended', endedAt: new Date() },
  });
  const secs = call.startedAt ? Math.floor((Date.now() - call.startedAt.getTime()) / 1000) : 0;
  const mins = Math.floor(secs / 60);
  await insertSystemMsg(
    'group', groupConvKey(call.groupId),
    `群语音通话已结束（${mins > 0 ? `${mins} 分 ${secs % 60} 秒` : `${secs} 秒`}）`,
    await groupUserIds(call.groupId),
  ).catch(() => undefined);
  pushToUsers(await groupUserIds(call.groupId), 'gcall', { kind: 'ended', callId, groupId: call.groupId });
}

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const groupId = req.nextUrl.searchParams.get('groupId') ?? '';
  if (!groupId) return fail('缺少群');
  const call = await db.onlineGroupCall.findFirst({
    where: { groupId, status: 'active' },
    orderBy: { createdAt: 'desc' },
  });
  if (!call) return ok({ call: null });
  return ok({ call: await callJson(call.id) });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');

  // 信令高频小包独立限频（ICE 候选逐个发）；其余动作低频
  if (action === 'signal') {
    if (!rateAllow(`gcsig:${user.id}`, 200, 60_000)) return fail('信令发送过于频繁', 429);
  } else if (!rateAllow(`gc:${user.id}`, 40, 60_000)) {
    return fail('操作太频繁，稍后再试', 429);
  }

  // ---- 发起群语音 ----
  if (action === 'start') {
    const groupId = String(body.groupId ?? '');
    if (!groupId) return fail('缺少群');
    const memberIds = await groupUserIds(groupId);
    if (!memberIds.includes(user.id)) return fail('你不是群成员', 403);
    const existing = await db.onlineGroupCall.findFirst({ where: { groupId, status: 'active' } });
    if (existing) return ok({ call: await callJson(existing.id) });
    const me = await ensureProfile(user.id, user.name);
    const call = await db.onlineGroupCall.create({
      data: { groupId, status: 'active', startedAt: new Date() },
    });
    await db.onlineGroupCallMember.create({
      data: { callId: call.id, userId: user.id, nickname: me.nickname, avatar: me.avatar },
    });
    const group = await db.onlineGroup.findUnique({ where: { id: groupId } });
    const json = await callJson(call.id);
    // invite：群内其他真人（SSE + 离线 Web Push）
    const others = memberIds.filter((u) => u !== user.id);
    pushToUsers(others, 'gcall', {
      kind: 'invite',
      call: json,
      from: { userId: user.id, nickname: me.nickname, avatar: me.avatar },
    });
    for (const uid of others) {
      if (!isUserOnline(uid)) {
        void pushToUser(uid, {
          title: `${group?.name ?? '群聊'} · 群语音通话`,
          icon: me.avatar.startsWith('data:image/') ? me.avatar : undefined,
          url: '/',
        }, [`${me.nickname} 发起了群语音通话`]);
      }
    }
    await insertSystemMsg('group', groupConvKey(groupId), `${me.nickname} 发起了群语音通话`, memberIds).catch(() => undefined);
    return ok({ call: json });
  }

  const callId = String(body.callId ?? '');
  const call = callId ? await db.onlineGroupCall.findUnique({ where: { id: callId } }) : null;
  if (!call) return fail('通话不存在或已结束');
  if (call.status !== 'active') return fail('通话已结束');

  // ---- 加入 ----
  if (action === 'join') {
    const me = await ensureProfile(user.id, user.name);
    await db.onlineGroupCallMember.upsert({
      where: { callId_userId: { callId: call.id, userId: user.id } },
      create: { callId: call.id, userId: user.id, nickname: me.nickname, avatar: me.avatar },
      update: { leftAt: null, nickname: me.nickname, avatar: me.avatar, joinedAt: new Date() },
    });
    const json = await broadcastState(call.id);
    return ok({ call: json });
  }

  // ---- 退出 ----
  if (action === 'leave') {
    await db.onlineGroupCallMember.updateMany({
      where: { callId: call.id, userId: user.id, leftAt: null },
      data: { leftAt: new Date() },
    });
    await broadcastState(call.id);
    await finalizeIfEmpty(call.id);
    return ok();
  }

  // ---- 麦克风状态 ----
  if (action === 'mute') {
    const muted = body.muted === true;
    await db.onlineGroupCallMember.updateMany({
      where: { callId: call.id, userId: user.id },
      data: { micMuted: muted },
    });
    await broadcastState(call.id);
    return ok();
  }

  // ---- WebRTC 信令定向转发 ----
  if (action === 'signal') {
    const toUserId = String(body.toUserId ?? '');
    const data = body.data;
    if (!toUserId || !data || typeof data !== 'object') return fail('信令无效');
    const me = await ensureProfile(user.id, user.name);
    pushToUsers([toUserId], 'gcall', {
      kind: 'signal', callId: call.id, from: user.id, fromName: me.nickname, data,
    });
    return ok();
  }

  return fail('未知操作');
}
