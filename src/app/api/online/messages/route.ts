/**
 * 联机消息：
 * GET  /api/online/messages?convKey=&limit=(&before=) → 历史消息（旧→新，倒序翻页）
 * POST /api/online/messages {action}
 *   - send {convType, peerId?|groupId?|roomId?, kind, content?, payload?} → 落库 + SSE 即时推
 *       · direct：双方必须是好友；group：必须是群内 user 成员；listen：必须是房间双方
 *       · AI 消息（senderKind='ai'）：只有该 AI 归属人的浏览器可以代发（senderId=群成员行 id）
 *       · 用户发群消息后：群内有 AI → 自动给每个 AI 归属人创建回合任务并 SSE 推送
 *   - recall {messageId} → 撤回自己的消息（2 分钟内；群消息全员可见撤回提示）
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { pushToUsers } from '@/lib/server/online-bus';
import {
  areFriends, directConvKey, ensureProfile, fail, friendshipSrcApp, groupConvKey, groupUserIds, groupAiOwners,
  insertSystemMsg, isBlockedEither, isGroupUserMember, listenConvKey, msgToJson, ok, ONLINE_PAYLOAD_MAX,
  ONLINE_TEXT_MAX, rateAllow, safeParse, displayAvatarFor,
} from '@/lib/server/online-core';
// v141 息屏推送：接收方无 SSE（浏览器已关/息屏）→ Web Push 系统通知
import { isUserOnline } from '@/lib/server/online-bus';
import { pushToUser } from '@/lib/server/push-send';

const MSG_KINDS = new Set([
  'text', 'image', 'voice', 'sticker', 'redpacket', 'transfer', 'familycard', 'listeninvite', 'sharecard', 'giftcard',
  // v137 全功能对齐：论坛帖分享卡 / 歌曲分享卡 / 拍一拍
  'forumcard', 'song', 'pat',
  // v138：位置分享（静态 + 实时）
  'location',
]);
// callcard 通话卡只由服务端 finalizeCall 生成，客户端伪造一律拒绝
const SERVER_ONLY_KINDS = new Set(['callcard', 'system']);
const HISTORY_CAP = 80;

/** v136 批次四：listen 会话成员校验（host / 初代 peer / ListenMember 任一身份） */
async function canAccessListen(roomId: string, userId: string): Promise<boolean> {
  const room = await db.listenRoom.findUnique({ where: { id: roomId } });
  if (!room) return false;
  if (room.hostId === userId || (room.peerId && room.peerId === userId)) return true;
  const m = await db.listenMember.findUnique({ where: { roomId_userId: { roomId, userId } } });
  return !!m;
}

/** v4.9.44 游戏房间成员校验（真人成员 / AI 归属人任一身份） */
async function canAccessGame(roomId: string, userId: string): Promise<boolean> {
  const row = await db.gameMember.findFirst({
    where: { roomId, OR: [{ kind: 'user', userId }, { kind: 'ai', ownerUserId: userId }] },
  });
  return !!row;
}

/** v136 批次二：语音/贴纸载荷校验（语音 data URL + 60s 内；贴纸站内路径或图片 data URL） */
function validVoicePayload(p: Record<string, unknown>): boolean {
  const v = typeof p.voice === 'string' ? p.voice : '';
  const dur = Number(p.dur ?? 0);
  return v.startsWith('data:audio/') && dur >= 0.5 && dur <= 60;
}
function validStickerPayload(p: Record<string, unknown>): boolean {
  const s = typeof p.sticker === 'string' ? p.sticker : '';
  return s.startsWith('/') || s.startsWith('data:image/');
}

/** v137 论坛帖分享卡校验：pid 必填，快照字段全部裁剪长度（收方没有发方的论坛库，快照即全部信息） */
function sanitizeForumPayload(p: Record<string, unknown>): boolean {
  const pid = typeof p.pid === 'string' ? p.pid : '';
  if (!pid || pid.length > 64) return false;
  p.author = String(p.author ?? '').slice(0, 40);
  p.snippet = String(p.snippet ?? '').slice(0, 120);
  p.body = String(p.body ?? '').slice(0, 700);
  p.likes = Math.max(0, Math.floor(Number(p.likes ?? 0)) || 0);
  p.commentCount = Math.max(0, Math.floor(Number(p.commentCount ?? 0)) || 0);
  p.mediaCount = Math.max(0, Math.floor(Number(p.mediaCount ?? 0)) || 0);
  return true;
}

/** v137 歌曲分享卡校验：歌名必填（songId 可缺——收方按歌名+歌手搜索播放） */
function sanitizeSongPayload(p: Record<string, unknown>): boolean {
  const name = typeof p.songName === 'string' ? p.songName.trim() : '';
  if (!name || name.length > 80) return false;
  p.songName = name;
  p.artist = String(p.artist ?? '').slice(0, 80);
  const cover = typeof p.cover === 'string' ? p.cover : '';
  p.cover = cover.startsWith('http') || cover.startsWith('/') || cover.startsWith('data:image/') ? cover.slice(0, 500) : '';
  p.platform = String(p.platform ?? '').slice(0, 12);
  const sid = Number(p.songId ?? 0);
  p.songId = Number.isFinite(sid) && sid > 0 ? Math.floor(sid) : 0;
  return true;
}

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const convKey = req.nextUrl.searchParams.get('convKey') ?? '';
  if (!convKey) return fail('缺少会话');
  const limit = Math.min(Number(req.nextUrl.searchParams.get('limit') ?? HISTORY_CAP) || HISTORY_CAP, HISTORY_CAP);
  const before = req.nextUrl.searchParams.get('before');
  // 会话访问校验
  const [type, a, b] = convKey.split(':');
  if (type === 'd') {
    if (a !== user.id && b !== user.id) return fail('无权访问该会话', 403);
  } else if (type === 'g') {
    if (!(await isGroupUserMember(a, user.id))) return fail('无权访问该会话', 403);
  } else if (type === 'l') {
    if (!(await canAccessListen(a, user.id))) return fail('无权访问该会话', 403);
  } else if (type === 'k') {
    if (!(await canAccessGame(a, user.id))) return fail('无权访问该会话', 403);
  } else {
    return fail('会话类型无效');
  }
  const rows = await db.onlineMessage.findMany({
    where: { convKey, ...(before ? { id: { lt: before } } : {}) },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  const messages = rows.reverse().map(msgToJson);
  return ok({ messages, hasMore: rows.length === limit });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? 'send');
  // v134 限频分桶：typing/read 是高频轻量动作，不占消息发送配额（各自独立限频；typing 内部 30/min）
  if (action === 'typing' || action === 'read') {
    if (action === 'read' && !rateAllow(`read:${user.id}`, 60, 60_000)) return ok(); // 已读上报超频静默
    // 走各自的 action 分支（不再吃下面 60/min 的消息配额）
  } else if (!rateAllow(`msg:${user.id}`, 60, 60_000)) {
    return fail('发得太快了，休息一下', 429);
  }

  if (action === 'recall') {
    const messageId = String(body.messageId ?? '');
    const row = await db.onlineMessage.findUnique({ where: { id: messageId } });
    if (!row) return fail('消息不存在');
    if (row.senderKind === 'ai') {
      // AI 消息：归属人可撤
      if (row.convType !== 'group') return fail('只能撤回群内 AI 消息');
      const aiMember = await db.onlineGroupMember.findUnique({ where: { id: row.senderId } });
      if (!aiMember || aiMember.ownerUserId !== user.id) return fail('无权撤回该消息', 403);
    } else if (row.senderKind === 'user') {
      if (row.senderId !== user.id) return fail('只能撤回自己的消息', 403);
    } else {
      return fail('系统消息不可撤回');
    }
    if (Date.now() - row.createdAt.getTime() > 2 * 60 * 1000) return fail('超过 2 分钟，无法撤回');
    await db.onlineMessage.update({ where: { id: messageId }, data: { recalled: true } });
    let notify: string[] = [user.id];
    if (row.convType === 'direct') {
      const [a, b] = row.convKey.split(':').slice(1);
      notify = [a, b];
    } else if (row.convType === 'group') {
      notify = await groupUserIds(row.convKey.slice(2));
    } else {
      const room = await db.listenRoom.findUnique({ where: { id: row.convKey.slice(2) } });
      if (room) notify = [...new Set([room.hostId, room.peerId, ...(await db.listenMember.findMany({ where: { roomId: room.id }, select: { userId: true } })).map((m) => m.userId)].filter(Boolean))];
    }
    pushToUsers(notify, 'msg', msgToJson(await db.onlineMessage.findUniqueOrThrow({ where: { id: messageId } })));
    return ok();
  }

  // ---- v134 输入中（瞬时事件：不落库，SSE 直推对端；限频防刷） ----
  if (action === 'typing') {
    const convKey = String(body.convKey ?? '');
    if (!convKey) return fail('缺少会话');
    if (!rateAllow(`typing:${user.id}`, 30, 60_000)) return ok(); // 超频静默（不报错，客户端自己也在节流）
    // 会话访问校验（同 GET 历史的口径）：非成员不许探探输入状态
    const [t, a, b] = convKey.split(':');
    let notify: string[] = [];
    if (t === 'd') {
      if (a !== user.id && b !== user.id) return fail('无权访问该会话', 403);
      notify = [a, b].filter((x) => x !== user.id);
    } else if (t === 'g') {
      if (!(await isGroupUserMember(a, user.id))) return fail('无权访问该会话', 403);
      notify = (await groupUserIds(a)).filter((x) => x !== user.id);
    } else if (t === 'l') {
      if (!(await canAccessListen(a, user.id))) return fail('无权访问该会话', 403);
      // v136：通知房间全员（不只是双人）
      const room = await db.listenRoom.findUnique({ where: { id: a } });
      if (room) {
        const memberRows = await db.listenMember.findMany({ where: { roomId: a }, select: { userId: true } });
        const allIds = [...new Set([room.hostId, room.peerId, ...memberRows.map((m) => m.userId)].filter(Boolean))];
        notify = allIds.filter((x) => x !== user.id);
      }
    } else if (t === 'k') {
      if (!(await canAccessGame(a, user.id))) return fail('无权访问该会话', 403);
      const gMembers = await db.gameMember.findMany({ where: { roomId: a }, select: { kind: true, userId: true, ownerUserId: true } });
      notify = [...new Set(gMembers.flatMap((m) => (m.kind === 'user' ? [m.userId] : m.ownerUserId ? [m.ownerUserId] : []) as string[]))].filter((x) => x !== user.id);
    } else {
      return fail('会话类型无效');
    }
    const me = await ensureProfile(user.id, user.name);
    pushToUsers(notify, 'typing', { convKey, userId: user.id, name: me.nickname });
    return ok();
  }

  // ---- v134 已读回执（upsert 自己的已读位 + SSE 通知对端；direct 单聊才推，群聊先不吆喝） ----
  if (action === 'read') {
    const convKey = String(body.convKey ?? '');
    if (!convKey) return fail('缺少会话');
    const [t, a, b] = convKey.split(':');
    let notify: string[] = [];
    if (t === 'd') {
      if (a !== user.id && b !== user.id) return fail('无权访问该会话', 403);
      notify = [a, b].filter((x) => x !== user.id);
    } else if (t === 'g') {
      if (!(await isGroupUserMember(a, user.id))) return fail('无权访问该会话', 403);
      // 群聊已读先不推送（避免每次全员广播）；落库已读位，后续群回执要启用时再推
    } else if (t === 'l') {
      if (!(await canAccessListen(a, user.id))) return fail('无权访问该会话', 403);
      notify = [];
    } else if (t === 'k') {
      if (!(await canAccessGame(a, user.id))) return fail('无权访问该会话', 403);
      notify = [];
    } else {
      return fail('会话类型无效');
    }
    const now = new Date();
    await db.onlineConvRead.upsert({
      where: { userId_convKey: { userId: user.id, convKey } },
      create: { userId: user.id, convKey, lastReadAt: now },
      update: { lastReadAt: now },
    });
    if (notify.length > 0) {
      pushToUsers(notify, 'read', { convKey, userId: user.id, at: now.getTime() });
    }
    return ok();
  }

  if (action !== 'send') return fail('未知操作');

  const convType = String(body.convType ?? '');
  const kind = String(body.kind ?? 'text');
  if (!MSG_KINDS.has(kind)) return fail('不支持的消息类型');
  const content = typeof body.content === 'string' ? body.content.slice(0, ONLINE_TEXT_MAX) : '';
  if (kind === 'text' && !content.trim()) return fail('消息不能为空');
  const payloadRaw = (body.payload && typeof body.payload === 'object' ? body.payload : {}) as Record<string, unknown>;
  if (JSON.stringify(payloadRaw).length > ONLINE_PAYLOAD_MAX) return fail('内容太大（图片请压缩）');
  // v136 批次二：语音/贴纸载荷门牌（贴纸站内路径不带内容文本；语音时长合法）
  if (kind === 'voice' && !validVoicePayload(payloadRaw)) return fail('语音无效（最长 60 秒）');
  if (kind === 'sticker') {
    if (!validStickerPayload(payloadRaw)) return fail('贴纸无效');
    payloadRaw.meaning = String(payloadRaw.meaning ?? '').slice(0, 20);
  }
  // v137 全功能对齐：论坛帖卡 / 歌曲卡 / 拍一拍载荷门牌
  if (kind === 'forumcard' && !sanitizeForumPayload(payloadRaw)) return fail('帖子无效');
  if (kind === 'song' && !sanitizeSongPayload(payloadRaw)) return fail('歌曲无效');
  if (kind === 'pat') {
    payloadRaw.patText = String(payloadRaw.patText ?? '').slice(0, 24);
    payloadRaw.patTarget = String(payloadRaw.patTarget ?? '').slice(0, 40);
  }
  // v138 服务端专属消息类型（通话卡）客户端不可伪造
  if (SERVER_ONLY_KINDS.has(kind)) return fail('不支持的消息类型');
  // v138 位置分享：坐标合法 + 文案裁剪；live=实时位置上报（每条带最新坐标）
  if (kind === 'location') {
    const lat = Number(payloadRaw.lat);
    const lng = Number(payloadRaw.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return fail('位置无效');
    }
    payloadRaw.lat = Math.round(lat * 1e6) / 1e6;
    payloadRaw.lng = Math.round(lng * 1e6) / 1e6;
    payloadRaw.name = String(payloadRaw.name ?? '我的位置').slice(0, 60);
    payloadRaw.addr = String(payloadRaw.addr ?? '').slice(0, 90);
    payloadRaw.live = payloadRaw.live === true;
    if (payloadRaw.live) {
      // 实时位置走高频小包：限流更紧（12s 一条足够）
      if (!rateAllow(`liveloc:${user.id}`, 8, 60_000)) return fail('位置更新太快了', 429);
    }
  }
  // v138 语音消息附带实时转写文本（Web Speech 录音期间并行识别，零额外请求）
  if (kind === 'voice') {
    payloadRaw.transcript = String(payloadRaw.transcript ?? '').slice(0, 300);
    payloadRaw.walkie = payloadRaw.walkie === true;
  }
  if (kind === 'text' && payloadRaw && typeof payloadRaw.quote === 'object' && payloadRaw.quote !== null) {
    const q = payloadRaw.quote as Record<string, unknown>;
    payloadRaw.quote = {
      name: String(q.name ?? '').slice(0, 30),
      content: String(q.content ?? '').slice(0, 120),
      ...(typeof q.id === 'string' && q.id ? { id: q.id.slice(0, 40) } : {}),
    };
  }

  let convKey = '';
  let notify: string[] = [];
  let senderName = '';
  let senderAvatar = '';
  const myProfile = await ensureProfile(user.id, user.name);
  const senderKind = body.senderKind === 'ai' ? 'ai' : 'user';
  let senderId = user.id;
  let groupId = '';

  if (convType === 'direct') {
    if (senderKind === 'ai') return fail('单聊暂不支持 AI 代发');
    const peerId = String(body.peerId ?? '');
    if (!peerId || peerId === user.id) return fail('参数无效');
    if (!(await areFriends(user.id, peerId))) return fail('你们不是好友');
    // v138 拉黑：任一方向拉黑 → 消息被拒收（微信「消息已发出，但被对方拒收了」同款口径）
    if (await isBlockedEither(user.id, peerId)) {
      return fail('消息已发出，但被对方拒收了', 403);
    }
    convKey = directConvKey(user.id, peerId);
    senderName = myProfile.nickname;
    // v4.9.37 头像跟好友关系来源 App：QQ 里加的好友，消息头像用 QQ 槽位链（对方在 QQ 里看到你的 QQ 头像）
    senderAvatar = displayAvatarFor(myProfile, await friendshipSrcApp(user.id, peerId));
    notify = [user.id, peerId];
  } else if (convType === 'group') {
    groupId = String(body.groupId ?? '');
    if (!(await isGroupUserMember(groupId, user.id))) return fail('你不是群成员', 403);
    convKey = groupConvKey(groupId);
    // v149 群禁言拦截（机主令）：被禁言期间普通成员不能发言（群主/管理员不受影响；
    // 系统消息/卡片不受影响——禁言只拦人说话，不拦群管理动作）
    const meRow = await db.onlineGroupMember.findFirst({ where: { groupId, kind: 'user', userId: user.id } });
    if (meRow && meRow.role === 'member' && meRow.mutedUntil && meRow.mutedUntil.getTime() > Date.now()) {
      return fail('你已被群主或管理员禁言，暂不能发言', 403);
    }
    if (senderKind === 'ai') {
      const aiRowId = String(body.aiMemberId ?? '');
      const aiMember = await db.onlineGroupMember.findUnique({ where: { id: aiRowId } });
      if (!aiMember || aiMember.groupId !== groupId || aiMember.kind !== 'ai') return fail('AI 成员不存在');
      if (aiMember.ownerUserId !== user.id) return fail('只有角色主人可以代这个 AI 发言', 403);
      senderId = aiRowId;
      senderName = aiMember.name;
      senderAvatar = aiMember.avatar;
    } else {
      senderName = myProfile.nickname;
      senderAvatar = displayAvatarFor(myProfile, 'wx');
    }
    notify = await groupUserIds(groupId);
  } else if (convType === 'listen') {
    if (senderKind === 'ai') return fail('一起听房间不支持 AI');
    const roomId = String(body.roomId ?? '');
    const room = await db.listenRoom.findUnique({ where: { id: roomId } });
    if (!room || room.status !== 'active') return fail('房间已结束');
    if (!(room.hostId === user.id || (room.peerId && room.peerId === user.id))) {
      const m = await db.listenMember.findUnique({ where: { roomId_userId: { roomId, userId: user.id } } });
      if (!m) return fail('无权访问该房间', 403);
    }
    convKey = listenConvKey(roomId);
    senderName = myProfile.nickname;
    // v4.9.37 一起听房间消息头像跟音乐 App 槽位（聊天在音乐 App 播放器里进行）
    senderAvatar = displayAvatarFor(myProfile, 'music');
    const memberRows = await db.listenMember.findMany({ where: { roomId }, select: { userId: true } });
    notify = [...new Set([room.hostId, room.peerId, ...memberRows.map((m) => m.userId)].filter(Boolean))];
  } else if (convType === 'game') {
    // v4.9.44 游戏房间聊天（跳一跳/斗地主房内聊天面板）：成员校验 + AI 成员代发
    const roomId = String(body.roomId ?? '');
    if (!(await canAccessGame(roomId, user.id))) return fail('无权访问该房间', 403);
    const gameRoomRow = await db.gameRoom.findUnique({ where: { id: roomId } });
    if (!gameRoomRow) return fail('房间不存在');
    convKey = `k:${roomId}`;
    if (senderKind === 'ai') {
      const aiMemberId = String(body.aiMemberId ?? '');
      const aiMember = await db.gameMember.findUnique({ where: { id: aiMemberId } });
      if (!aiMember || aiMember.roomId !== roomId || aiMember.kind !== 'ai') return fail('AI 成员不存在');
      if (aiMember.ownerUserId !== user.id) return fail('只有角色主人可以代这个 AI 发言', 403);
      senderId = aiMemberId;
      senderName = aiMember.name;
      senderAvatar = aiMember.avatar;
    } else {
      senderName = myProfile.nickname;
      senderAvatar = displayAvatarFor(myProfile, 'wx');
    }
    // v4.9.67 机主令「画的那个人可以给出相关的提示词，但是不能聊天，画完以后可以聊天」：
    // 你画我猜 drawing 阶段，画者（真人本人或画者 AI 的归属人）发普通消息一律拒——
    // 提示词走 game 路由的 dgHint 通道（kind='hint'，AI 猜者也会当线索用）
    if (gameRoomRow.kind === 'drawguess' && gameRoomRow.status === 'playing') {
      const dgSt = safeParse<{ phase?: string; drawerRowId?: string } | null>(gameRoomRow.stateJson, null);
      if (dgSt?.phase === 'drawing' && dgSt.drawerRowId) {
        const drawerRow = await db.gameMember.findUnique({ where: { id: dgSt.drawerRowId } }).catch(() => null);
        const senderRowId = senderKind === 'ai'
          ? senderId
          : (await db.gameMember.findFirst({ where: { roomId, kind: 'user', userId: user.id } }).catch(() => null))?.id;
        if (drawerRow && senderRowId && senderRowId === drawerRow.id) {
          return fail('画画的时候不能聊天哦，画完就能聊了（想提示就用提示框）', 403);
        }
      }
    }
    // v4.9.71 谁是卧底机主令「我出局了……他们继续，我不能发言」：出局者（真人本人或
    // 归属我的已出局 AI）在游戏进行中一律禁言——观战可以，说话不行（终局后恢复自由）
    if (gameRoomRow.kind === 'undercover' && gameRoomRow.status === 'playing') {
      const ucSt = safeParse<{ outRowIds?: string[] } | null>(gameRoomRow.stateJson, null);
      const outs = Array.isArray(ucSt?.outRowIds) ? ucSt!.outRowIds! : [];
      const senderRowId = senderKind === 'ai'
        ? senderId
        : (await db.gameMember.findFirst({ where: { roomId, kind: 'user', userId: user.id } }).catch(() => null))?.id;
      if (senderRowId && outs.includes(senderRowId)) {
        return fail('你已经出局啦，安心观战（本局结束后可以再来一局）', 403);
      }
    }
    const gMembers = await db.gameMember.findMany({ where: { roomId }, select: { kind: true, userId: true, ownerUserId: true } });
    notify = [...new Set(
      gMembers.flatMap((m) => (m.kind === 'user' ? [m.userId] : m.ownerUserId ? [m.ownerUserId] : []) as string[]),
    )];
  } else {
    return fail('会话类型无效');
  }

  const row = await db.onlineMessage.create({
    data: {
      convType, convKey, senderId, senderKind, senderName, senderAvatar,
      kind, content, payload: JSON.stringify(payloadRaw),
    },
  });
  const json = msgToJson(row);
  pushToUsers(notify, 'msg', json);

  // v141 息屏推送：接收方不在线（无 SSE 连接 = 浏览器已关/息屏）→ 定向 Web Push；
  // 预览文案与客户端横幅同口径；发送方自己不推；对讲语音帧不推（通话页在场才有意义）
  if (senderKind === 'user' && !payloadRaw.walkie) {
    const preview = kind === 'text' ? content.slice(0, 60)
      : kind === 'voice' ? '[语音]'
      : kind === 'image' ? '[图片]'
      : kind === 'sticker' ? '[贴纸]'
      : kind === 'redpacket' ? '[红包]'
      : kind === 'song' ? `[音乐] ${String(payloadRaw.songName ?? '')}`
      : kind === 'location' ? '[位置]'
      : '[消息]';
    let pushTitle = senderName;
    if (convType === 'group') {
      const g = await db.onlineGroup.findUnique({ where: { id: groupId } }).catch(() => null);
      pushTitle = `${senderName}（${g?.name ?? '群聊'}）`;
    }
    for (const uid of new Set(notify)) {
      if (uid === user.id) continue;
      if (!isUserOnline(uid)) {
        void pushToUser(uid, {
          title: pushTitle,
          icon: senderAvatar.startsWith('data:image/') ? senderAvatar : undefined,
          url: '/',
        }, [preview]);
      }
    }
  }

  // v138 群 @ 提醒：文本消息里出现「@昵称」（群内真人成员名）→ 被提及者收到强提醒事件
  // （免打扰也照常提醒，微信同款；AI 名字也解析但 AI 无浏览器落点，只有归属人自己能看见高亮）。
  // v147：客户端 @ 的是展示名（可能是备注），服务端按昵称匹配会漏 → payload.mentionIds 显式
  // 携带被 @ 的 userId 列表（客户端按展示名匹配生成），有它优先用它（仍校验群成员身份）。
  if (convType === 'group' && senderKind === 'user' && kind === 'text' && content.includes('@')) {
    const members = await db.onlineGroupMember.findMany({ where: { groupId } });
    const byName = members.filter((mm) => mm.userId && mm.userId !== user.id && content.includes(`@${mm.name}`));
    const explicitIds = Array.isArray(payloadRaw.mentionIds)
      ? (payloadRaw.mentionIds as unknown[]).filter((x): x is string => typeof x === 'string' && x !== user.id)
      : [];
    const mentioned = explicitIds.length > 0
      ? members.filter((mm) => mm.userId && explicitIds.includes(mm.userId))
      : byName;
    const mentionUserIds = [...new Set(mentioned.map((mm) => mm.userId as string))];
    if (mentionUserIds.length > 0) {
      pushToUsers(mentionUserIds, 'mention', {
        convKey, groupId, fromId: user.id, from: senderName, fromAvatar: senderAvatar,
        text: content.slice(0, 80),
      });
    }
  }

  // v134：单聊真人消息 → 亲密度计数 + 自己的已读位（我发即我读）
  if (convType === 'direct' && senderKind === 'user') {
    const now = new Date();
    await db.onlineConvRead.upsert({
      where: { userId_convKey: { userId: user.id, convKey } },
      create: { userId: user.id, convKey, lastReadAt: now },
      update: { lastReadAt: now },
    }).catch(() => undefined);
    const [uA, uB] = [user.id, String(body.peerId ?? '')].sort();
    const today = now.toISOString().slice(0, 10);
    const ship = await db.friendship.findUnique({ where: { userA_userB: { userA: uA, userB: uB } } });
    if (ship) {
      // 连续天数：跨天首条消息时累加（昨天→+1；断捔>1天→重置1；今天→不动）
      let streak = ship.streakDays;
      if (ship.lastChatDay !== today) {
        const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
        streak = ship.lastChatDay === yesterday ? ship.streakDays + 1 : 1;
      }
      await db.friendship.update({
        where: { id: ship.id },
        data: {
          msgCount: { increment: 1 },
          firstMsgAt: ship.firstMsgAt ?? now,
          lastMsgAt: now,
          streakDays: streak,
          lastChatDay: today,
        },
      });
    }
  }

  // 群消息 + 用户所发 + 群内有 AI → 给每个 AI 归属人派发回合任务（归属人浏览器跑角色回合）
  if (convType === 'group' && senderKind === 'user') {
    const owners = await groupAiOwners(groupId);
    if (owners.length > 0) {
      const group = await db.onlineGroup.findUnique({ where: { id: groupId } });
      const lastTurn = group?.lastAiTurnAt?.getTime() ?? 0;
      if (Date.now() - lastTurn > 3000) {
        await db.onlineGroup.update({ where: { id: groupId }, data: { lastAiTurnAt: new Date() } });
        for (const owner of owners) {
          const task = await db.aiTurnTask.create({
            data: { groupId, triggerMsgId: row.id, ownerUserId: owner },
          });
          pushToUsers([owner], 'ai', { kind: 'ai-turn', taskId: task.id, groupId, triggerMessageId: row.id });
        }
      }
    }
  }
  return ok({ message: json });
}
