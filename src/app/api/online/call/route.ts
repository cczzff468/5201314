/**
 * 真人通话（v4.9.36 中继直连）：服务器中继实时语音（PCM 分段）+ 低帧率视频帧。
 *
 * GET  /api/online/call?limit=60 → 我的通话记录（呼出/呼入混排，含对方昵称头像）
 * POST /api/online/call {action}
 *   - invite {peerId, media:'voice'|'video'} → 校验好友/拉黑/忙线 → 建 OnlineCall(ringing)
 *       + SSE 'call' {kind:'invite'} 推给对方（对方全局来电页）
 *   - accept {callId}   → 被叫接听（ringing→active）+ SSE 通知主叫开始中继
 *   - reject {callId}   → 被叫拒绝 → 落 callcard（对方已拒绝）
 *   - cancel {callId}   → 主叫在响铃中取消 → 落 callcard（已取消）
 *   - end {callId, durationSec, channel} → 任一方挂断 → 落 callcard（通话时长）+ SSE 'end'
 *   - voice {callId, chunk, seq} → v4.9.36 中继语音帧：16kHz 单声道 int16 PCM base64，
 *       服务端不落库不缓冲，SSE 直推对端（约 600ms/帧 ~26KB；WebRTC P2P 在双端
 *       国内移动网络下打洞/TURN 不可达，「接通失败降对讲」永久复现，改为服务器
 *       中继后接通成为确定性事件——无握手无看门狗）
 *   - vframe {callId, frame}    → v4.9.36 中继视频帧：JPEG dataURL（约 2.5s/帧），
 *       SSE 直推对端（低帧率但真实可用的视频通话）
 *   - signal {callId, data} → 兼容旧客户端的 WebRTC 信令转发（新客户端不再发送）
 *
 * 超时清算（sweepStaleCalls）：响铃 60s 无人接听 → missed（sync 路由顺带调用）。
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { pushToUsers } from '@/lib/server/online-bus';
// v143 信令轮询兑底：SSE 直推的同时写内存缓冲（sync 带回，修 SSE 断线时握手卡死→对讲降级）
import { appendCallSignal, isUserOnline } from '@/lib/server/online-bus';
import { pushToUser } from '@/lib/server/push-send';
import {
  areFriends, callToJson, directConvKey, displayAvatarFor, ensureProfile, fail, finalizeCall,
  isBlockedEither, ok, rateAllow, sweepStaleCalls,
} from '@/lib/server/online-core';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  await sweepStaleCalls().catch(() => undefined);
  const limit = Math.min(Number(req.nextUrl.searchParams.get('limit') ?? 60) || 60, 100);
  const rows = await db.onlineCall.findMany({
    where: { OR: [{ callerId: user.id }, { calleeId: user.id }] },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  // 对端信息（昵称/头像）批量取档案
  const peerIds = [...new Set(rows.map((r) => (r.callerId === user.id ? r.calleeId : r.callerId)))];
  const profiles = await db.onlineProfile.findMany({ where: { userId: { in: peerIds } } });
  const profileMap = new Map(profiles.map((p) => [p.userId, p]));
  const calls = rows.map((r) => {
    const outgoing = r.callerId === user.id;
    const peer = profileMap.get(outgoing ? r.calleeId : r.callerId);
    return {
      ...callToJson(r),
      outgoing,
      // v4.9.36 展示头像：全槽位兑底（只设 QQ/音乐头像的玩家不再灰剪影）
      peer: { userId: outgoing ? r.calleeId : r.callerId, nickname: peer?.nickname ?? '好友', avatar: displayAvatarFor(peer, 'wx') },
    };
  });
  return ok({ calls });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');
  // v4.9.36 中继语音帧是高频小包（约 100 次/分钟），单独限频桶；视频帧约 24 次/分钟
  if (action === 'voice') {
    if (!rateAllow(`callvce:${user.id}`, 300, 60_000)) return fail('语音发送过于频繁', 429);
  } else if (action === 'vframe') {
    if (!rateAllow(`callframe:${user.id}`, 90, 60_000)) return fail('视频发送过于频繁', 429);
  } else if (action === 'signal') {
    // 信令是高频小包（ICE 候选逐个发），单独限频桶；其余动作低频
    if (!rateAllow(`callsig:${user.id}`, 150, 60_000)) return fail('信令发送过于频繁', 429);
  } else if (!rateAllow(`call:${user.id}`, 40, 60_000)) {
    return fail('操作太频繁，稍后再试', 429);
  }

  // ---- 邀请通话（主叫） ----
  if (action === 'invite') {
    const peerId = String(body.peerId ?? '');
    const media = body.media === 'video' ? 'video' : 'voice';
    if (!peerId || peerId === user.id) return fail('参数无效');
    if (!(await areFriends(user.id, peerId))) return fail('你们不是好友，无法通话');
    if (await isBlockedEither(user.id, peerId)) return fail('无法呼叫对方');
    // 忙线：对方已有进行中/响铃中的通话
    const busy = await db.onlineCall.findFirst({
      where: { OR: [{ callerId: peerId }, { calleeId: peerId }], status: { in: ['ringing', 'active'] } },
    });
    if (busy) return fail('对方忙线中，请稍后再拨');
    // 自己也在通话中（多端/异常残留）→ 提示先挂断
    const mine = await db.onlineCall.findFirst({
      where: { OR: [{ callerId: user.id }, { calleeId: user.id }], status: { in: ['ringing', 'active'] } },
    });
    if (mine) return fail('你正在通话中，先挂断当前通话');
    const me = await ensureProfile(user.id, user.name);
    const peer = await ensureProfile(peerId, null);
    const row = await db.onlineCall.create({
      data: { convKey: directConvKey(user.id, peerId), callerId: user.id, calleeId: peerId, media, status: 'ringing' },
    });
    pushToUsers([peerId], 'call', {
      kind: 'invite',
      call: callToJson(row),
      // v4.9.36 头像全槽位兑底（对方只设 QQ/音乐头像也不再灰剪影）
      from: { userId: user.id, nickname: me.nickname, avatar: displayAvatarFor(me, 'wx') },
    });
    // v141 息屏来电：被叫不在线 → Web Push（点开即见接听页；60s 响铃超时未接自动 missed）
    if (!isUserOnline(peerId)) {
      const dispAvatar = displayAvatarFor(me, 'wx');
      void pushToUser(peerId, {
        title: me.nickname,
        icon: dispAvatar.startsWith('data:image/') ? dispAvatar : undefined,
        url: '/',
      }, [`邀请你${media === 'video' ? '视频' : '语音'}通话`]);
    }
    return ok({ call: callToJson(row), peer: { userId: peerId, nickname: peer.nickname, avatar: displayAvatarFor(peer, 'wx') } });
  }

  const callId = String(body.callId ?? '');
  const call = callId ? await db.onlineCall.findUnique({ where: { id: callId } }) : null;
  if (!call) return fail('通话不存在或已结束');

  // ---- 接听（被叫） ----
  if (action === 'accept') {
    if (call.calleeId !== user.id) return fail('只有被叫可以接听', 403);
    const updated = await db.onlineCall.updateMany({
      where: { id: call.id, status: 'ringing' },
      data: { status: 'active', acceptedAt: new Date() },
    });
    if (updated.count === 0) return fail('通话已结束');
    pushToUsers([call.callerId], 'call', { kind: 'accept', callId: call.id });
    return ok();
  }

  // ---- 拒绝（被叫） ----
  if (action === 'reject') {
    if (call.calleeId !== user.id) return fail('无权操作', 403);
    pushToUsers([call.callerId], 'call', { kind: 'reject', callId: call.id });
    await finalizeCall(call, 'rejected', 0, '');
    return ok();
  }

  // ---- 主叫取消（响铃中挂断） ----
  if (action === 'cancel') {
    if (call.callerId !== user.id) return fail('无权操作', 403);
    pushToUsers([call.calleeId], 'call', { kind: 'cancel', callId: call.id });
    await finalizeCall(call, 'cancelled', 0, '');
    return ok();
  }

  // ---- 挂断（接通后任一方） ----
  if (action === 'end') {
    if (call.callerId !== user.id && call.calleeId !== user.id) return fail('无权操作', 403);
    const durationSec = Math.max(0, Math.floor(Number(body.durationSec ?? 0)) || 0);
    const channel = ['walkie', 'relay', 'p2p'].includes(String(body.channel)) ? String(body.channel) : 'relay';
    const peerId = call.callerId === user.id ? call.calleeId : call.callerId;
    pushToUsers([peerId], 'call', { kind: 'end', callId: call.id, durationSec, channel });
    // 接通前的挂断（没 accept 过）= 已取消/未接听口径
    if (!call.acceptedAt) {
      await finalizeCall(call, call.callerId === user.id ? 'cancelled' : 'missed', 0, '');
    } else {
      await finalizeCall(call, 'ended', durationSec, channel);
    }
    return ok();
  }

  // ---- v4.9.36 中继语音帧（不落库不缓冲：SSE 直推对端；丢帧=短促静音，可接受） ----
  if (action === 'voice') {
    if (call.callerId !== user.id && call.calleeId !== user.id) return fail('无权操作', 403);
    if (call.status !== 'active') return fail('通话已结束');
    const chunk = String(body.chunk ?? '');
    const seq = Math.max(0, Math.floor(Number(body.seq ?? 0)) || 0);
    if (!chunk || chunk.length > 60_000) return fail('语音帧无效');
    const peerId = call.callerId === user.id ? call.calleeId : call.callerId;
    pushToUsers([peerId], 'call', { kind: 'voice', callId: call.id, from: user.id, seq, chunk });
    return ok();
  }

  // ---- v4.9.36 中继视频帧（JPEG dataURL，SSE 直推对端） ----
  if (action === 'vframe') {
    if (call.callerId !== user.id && call.calleeId !== user.id) return fail('无权操作', 403);
    if (call.status !== 'active') return fail('通话已结束');
    const frame = String(body.frame ?? '');
    if (!frame.startsWith('data:image/') || frame.length > 120_000) return fail('视频帧无效');
    const peerId = call.callerId === user.id ? call.calleeId : call.callerId;
    pushToUsers([peerId], 'call', { kind: 'vframe', callId: call.id, from: user.id, frame });
    return ok();
  }

  // ---- WebRTC 信令转发（offer / answer / ice；兼容旧客户端） ----
  if (action === 'signal') {
    if (call.callerId !== user.id && call.calleeId !== user.id) return fail('无权操作', 403);
    if (call.status !== 'active' && call.status !== 'ringing') return fail('通话已结束');
    const data = body.data;
    if (!data || typeof data !== 'object') return fail('信令无效');
    const peerId = call.callerId === user.id ? call.calleeId : call.callerId;
    pushToUsers([peerId], 'call', { kind: 'signal', callId: call.id, data });
    // v143 信令兑底：写内存缓冲——对端 SSE 断线时由 sync 轮询带回（客户端按 seq 去重）
    appendCallSignal(call.id, data);
    return ok();
  }

  return fail('未知操作');
}
