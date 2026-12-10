'use client';

/**
 * 联机一起听 × 音乐 App 播放器桥接（v4.9.37 机主令「在音乐APP里面和AI一起听那样的一起界面」）：
 * - 联机 listenRoom 直接驱动播放器的 together 会话：邀请发出（主叫认领房间）即进一起听界面
 *   （双头像/耳机线/相距距离/一起听时长与 AI 版同一套 UI）；对方接受（SSE accepted / 卡片点击）
 *   双方都自动切音乐 App 进播放页；
 * - 会话派生：对端 = 房间主对端（备注名 + 音乐 App 头像槽位，好友资料变化实时跟随），
 *   距离按对端 userId 稳定种子（与旧房间页同口径 50~1800km），时长锚点 = 房间创建时间；
 * - 播放器聊天视图读房间消息流（l:{roomId}），发送走 onlineApi.send（不经过 AI 回复管线）；
 * - 「一起听·聊天」独立聊天界面退役：会话列表不再出现「一起听中」条目，卡片/通知点击进音乐 App。
 */
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import { platformAvatar } from '@/lib/online/types';
import type { OnlineFriendInfo, OnlineListenRoom, OnlineMsg } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import { useMusic } from './music-store';
import type { TogetherMsgLike, TogetherSessionLike } from './music-store';
import { useUI } from './store';

/** 房间主对端（host / 初代 peer / 追加成员；去我、去重；头像走音乐 App 槽位链） */
function othersOf(room: OnlineListenRoom, myUserId: string, friends: OnlineFriendInfo[]): Array<{ userId: string; nickname: string; avatar: string; accepted: boolean }> {
  const list: Array<{ userId: string; nickname: string; avatar: string; accepted: boolean }> = [];
  const find = (uid: string): OnlineFriendInfo | undefined => friends.find((f) => f.userId === uid);
  if (room.hostId && room.hostId !== myUserId) {
    const h = find(room.hostId);
    list.push({ userId: room.hostId, nickname: h ? onlineDisplayName(h, 'wx') : '房主', avatar: h ? platformAvatar(h, 'music') || h.avatar : '', accepted: true });
  }
  if (room.peerId && room.peerId !== myUserId && room.peerId !== room.hostId) {
    const p = find(room.peerId);
    list.push({ userId: room.peerId, nickname: p ? onlineDisplayName(p, 'wx') : '好友', avatar: p ? platformAvatar(p, 'music') || p.avatar : '', accepted: room.peerAccepted });
  }
  for (const m of room.members ?? []) {
    if (m.userId === myUserId || m.userId === room.hostId || m.userId === room.peerId) continue;
    const f = find(m.userId);
    list.push({ userId: m.userId, nickname: f ? onlineDisplayName(f, 'wx') : m.nickname, avatar: f ? platformAvatar(f, 'music') || m.avatar : m.avatar, accepted: m.accepted });
  }
  return list;
}

/** 我是否「在听」：host 恒在；初代 peer/追加成员接受后在 */
function joinedIn(room: OnlineListenRoom, myUserId: string): boolean {
  if (room.hostId === myUserId) return true;
  if (room.peerId === myUserId) return room.peerAccepted;
  return (room.members ?? []).some((m) => m.userId === myUserId && m.accepted);
}

/** 从联机房间派生播放器一起听会话（对端资料实时取好友列表；距离与旧房间页同口径种子） */
export function deriveOnlineSession(room: OnlineListenRoom, myUserId: string, friends: OnlineFriendInfo[]): TogetherSessionLike | null {
  const others = othersOf(room, myUserId, friends);
  const primary = others[0];
  if (!primary) return null;
  let h = 0;
  for (let i = 0; i < primary.userId.length; i++) h = (h * 31 + primary.userId.charCodeAt(i)) >>> 0;
  const distanceKm = 50 + (h % 1750);
  const pending = !others.some((o) => o.accepted);
  return {
    contactId: `on:${primary.userId}`,
    name: primary.nickname,
    avatar: primary.avatar,
    distanceKm,
    since: Date.parse(room.createdAt) || Date.now(),
    online: { roomId: room.id, peerUserId: primary.userId, hostId: room.hostId, joined: joinedIn(room, myUserId), pending },
  };
}

/** 房间消息 → 播放器一起听消息视图（我=me、对端=peer；系统提示不入气泡） */
export function mapRoomMsgs(list: OnlineMsg[] | undefined, myUserId: string): TogetherMsgLike[] {
  if (!list || list.length === 0) return [];
  const out: TogetherMsgLike[] = [];
  for (const m of list) {
    if (m.senderKind === 'system') continue;
    const mine = m.senderKind === 'user' && m.senderId === myUserId;
    const text =
      m.kind === 'voice'
        ? (m.payload?.transcript || m.content || '[语音]')
        : m.kind === 'image'
          ? '[图片]'
          : m.kind === 'sticker'
            ? `[${m.payload?.meaning ?? '贴纸'}]`
            : m.content || '';
    out.push({ id: m.id, role: mine ? 'me' : 'peer', text, time: Date.parse(m.createdAt) || 0 });
  }
  return out;
}

/** 联机一起听发送（播放器聊天输入条/快聊共用）：文本进房间会话，不走 AI 回复管线 */
export async function sendOnlineTogetherText(text: string): Promise<void> {
  const tg = useMusic.getState().together;
  if (!tg?.online) throw new Error('一起听已结束');
  const res = await onlineApi.send({ convType: 'listen', roomId: tg.online.roomId, kind: 'text', content: text });
  useOnline.getState().appendMsg(res.message);
}

/** 退出联机一起听房间（host 退出=房间结束并通知全员） */
export async function leaveOnlineTogether(): Promise<boolean> {
  const tg = useMusic.getState().together;
  if (!tg?.online) return false;
  try {
    await onlineApi.listenLeave(tg.online.roomId);
  } catch {
    /* 网络失败也本地清场（SSE/轮询会兜底对齐） */
  }
  useOnline.setState({ listenRoom: null });
  useMusic.setState({ together: null });
  return true;
}

/** 接受进行中的邀请（房间页退役后的统一接受入口：卡片点击/房间按钮共用） */
export async function acceptOnlineTogether(roomId: string): Promise<void> {
  const r = await onlineApi.listenAccept(roomId);
  if (r?.receipt) useOnline.getState().appendMsg(r.receipt);
  if (r?.room) useOnline.setState({ listenRoom: r.room });
}

/** 切到音乐 App 进播放页（与 AI acceptTogetherInvite 同款时序：挂载动画后再开播放页）。
 *  v4.9.37 导出：聊天里的联机一起听卡片点击共用（微信/QQ 聊天页镜像卡不再只能播歌）。 */
export function jumpToMusicPlayer(): void {
  try {
    const ui = useUI.getState();
    if (ui.activeApp !== 'music') ui.switchToApp('music');
    else useMusic.getState().openPlayer();
    window.setTimeout(() => useMusic.getState().openPlayer(), 450);
  } catch {
    /* 静默 */
  }
}

/** 应用房间到播放器会话（新房间=建立；同房间=资料/接受态变化时更新——头像昵称实时跟随） */
function applySession(room: OnlineListenRoom | null): void {
  const st = useOnline.getState();
  const meId = st.me?.userId ?? '';
  const cur = useMusic.getState().together;
  if (!room || room.status !== 'active' || !meId) {
    if (cur?.online) {
      useMusic.setState({ together: null });
      if (useOnline.getState().openConvKey === `l:${cur.online.roomId}`) useOnline.getState().setOpenConv(null);
    }
    return;
  }
  if (!joinedIn(room, meId)) {
    // 被邀未接受：不建会话（对方卡片接受后 SSE 'accepted' 再进来）
    if (cur?.online && cur.online.roomId === room.id) {
      useMusic.setState({ together: null });
    }
    return;
  }
  const session = deriveOnlineSession(room, meId, st.friends);
  if (!session || !session.online) {
    if (cur?.online) useMusic.setState({ together: null });
    return;
  }
  const meta = session.online;
  if (cur?.online?.roomId === meta.roomId) {
    if (
      cur.name !== session.name ||
      cur.avatar !== session.avatar ||
      cur.online.pending !== meta.pending ||
      cur.online.joined !== meta.joined
    ) {
      useMusic.setState({ together: session });
    }
    return;
  }
  useMusic.setState({ together: session });
  // 房间会话标记为打开（聊天在播放器内进行，不入未读/不弹横幅）+ 拉取历史消息
  useOnline.getState().setOpenConv(`l:${room.id}`);
  void useOnline.getState().loadHistory(`l:${room.id}`);
}

/**
 * 联机一起听桥接（OnlineGlobalLayer 登录后常驻安装）：
 * - listenRoom 变化 → 应用会话；新房间从无到有（主叫认领/被邀接受）→ 自动切音乐 App 进播放页
 *   （刷新恢复时不跳转，与 AI loadActiveTogether 恢复语义一致）；
 * - friends 变化（对方换头像/昵称）→ 重派生会话，播放器双头像与聊天视图即时跟随。
 */
export function installOnlineTogetherBridge(): () => void {
  const initial = useOnline.getState().listenRoom;
  let lastRoomId: string | null = initial && initial.status === 'active' ? initial.id : null;
  applySession(initial);
  const unsub = useOnline.subscribe((s, prev) => {
    if (s.listenRoom !== prev.listenRoom) {
      const room = s.listenRoom;
      applySession(room);
      const rid = room && room.status === 'active' ? room.id : null;
      if (rid && rid !== lastRoomId) jumpToMusicPlayer();
      lastRoomId = rid;
    } else if (s.listenRoom && s.friends !== prev.friends) {
      applySession(s.listenRoom);
    }
  });
  return () => {
    unsub();
  };
}
