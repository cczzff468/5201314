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
import { togetherTotalMs, accumulateTogetherMs } from './music-ai';
import { kvGet, kvSet } from './idb-kv';
import { musicUid } from './music-api';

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

/** v4.9.38 真实距离（机主令「距离如果是联机好友那就按照真实的距离」）：haversine 公里数 */
function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (d: number): number => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

/** 位置授权态：both=双方已授权（可算真实距离）；me=我已授权对端没有；peer=对端已授权我没有；none=都没 */
function locStateOf(me: OnlineProfileInfoLike, peer: OnlineFriendInfo | null): 'both' | 'me' | 'peer' | 'none' {
  const meOk = !!(me && (me.locShared === true || me.locSharedAt != null) && typeof me.lat === 'number' && typeof me.lng === 'number');
  const peerOk = !!(peer && peer.locShared === true && typeof peer.lat === 'number' && typeof peer.lng === 'number');
  if (meOk && peerOk) return 'both';
  if (meOk) return 'me';
  if (peerOk) return 'peer';
  return 'none';
}

type OnlineProfileInfoLike = { locShared?: boolean; locSharedAt?: string | null; lat?: number | null; lng?: number | null } | null | undefined;

/** 从联机房间派生播放器一起听会话（对端资料实时取好友列表）。
 *  v4.9.38 距离改真实：双方都授权位置 → haversine 真实公里数；任一方未授权 → distanceKm=null，
 *  UI 显示「点击授权真实距离」（授权弹窗双方各自弹，都授权才显示；AI 会话照旧虚构距离）。
 *  v4.9.39 时长跨会话累计（机主令「跟 AI 好友一样，这次听几分钟，下次再邀请还接着算」）：
 *  since 锚点 = 房间开播时间 - 历史累计毫秒——播放器显示 now-since = 本房间已听时长 + 历史累计，
 *  退出/房间结束时把本段写入 kv（music-tg-dur:{musicUid}:on:{peerId}），下次邀请接着算。 */
export function deriveOnlineSession(room: OnlineListenRoom, myUserId: string, friends: OnlineFriendInfo[]): TogetherSessionLike | null {
  const others = othersOf(room, myUserId, friends);
  const primary = others[0];
  if (!primary) return null;
  const pf = friends.find((f) => f.userId === primary.userId) ?? null;
  const myMe = useOnline.getState().me ?? null;
  const loc = locStateOf(myMe, pf);
  const distanceKm =
    loc === 'both' && pf && myMe && pf.lat != null && pf.lng != null && myMe.lat != null && myMe.lng != null
      ? Math.max(1, Math.round(haversineKm(myMe.lat, myMe.lng, pf.lat, pf.lng)))
      : null;
  const pending = !others.some((o) => o.accepted);
  const roomStart = Date.parse(room.createdAt) || Date.now();
  const carriedMs = togetherTotalMs(`on:${primary.userId}`);
  return {
    contactId: `on:${primary.userId}`,
    name: primary.nickname,
    avatar: primary.avatar,
    distanceKm,
    since: roomStart - carriedMs,
    online: { roomId: room.id, peerUserId: primary.userId, hostId: room.hostId, joined: joinedIn(room, myUserId), pending, loc },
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

/** 退出联机一起听房间（host 退出=房间结束并通知全员）。
 *  v4.9.39：退出即结算本段时长 → 写入 kv 累计（下次邀请接着算）。 */
export async function leaveOnlineTogether(): Promise<boolean> {
  const tg = useMusic.getState().together;
  if (!tg?.online) return false;
  settleOnlineSegment();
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

/** v4.9.39 联机一起听时长结算（跨会话累计）：
 *  - 每个房间按 kv `music-tg-seg:{musicUid}:{roomId}` 记「已结算到的时间」，结算只补 now-已结算点 的差量；
 *  - 结算时机：退出房间（leaveOnlineTogether）/房间结束（applySession 见房间没了）/房间更换/60s 周期兑底（浏览器意外关闭至多丢 1 分钟）；
 *  - 写入 music-tg-dur:{musicUid}:on:{peerId}（与 AI 版同 key 体系），重进同房间不会重复计。 */
const SEG_KEY_PREFIX = 'music-tg-seg:';
function segKey(roomId: string): string {
  return `${SEG_KEY_PREFIX}${musicUid()}:${roomId}`;
}

/** 当前活跃的联机一起听段落（模块级；applySession 建会话时登记，结束/换房时结算） */
let activeSeg: { roomId: string; roomStart: number; cid: string } | null = null;

/** 结算当前活跃段落的增量时长到 kv 累计（clear=true 时同时弃置活跃段） */
function settleOnlineSegment(clear = true): void {
  const seg = activeSeg;
  if (!seg) return;
  if (clear) activeSeg = null;
  const now = Date.now();
  if (now <= seg.roomStart) return; // 时钟回退/房间刚建：无可结算增量
  const countedUntil = kvGet<number>(segKey(seg.roomId)) ?? seg.roomStart;
  const delta = now - Math.max(seg.roomStart, countedUntil);
  if (delta > 0) {
    accumulateTogetherMs(seg.cid, delta);
    kvSet(segKey(seg.roomId), now);
  } else if (countedUntil < now) {
    kvSet(segKey(seg.roomId), now); // 只推进结算点不累计（已结算过的时间窗口）
  }
}

/** 应用房间到播放器会话（新房间=建立；同房间=资料/接受态变化时更新——头像昵称实时跟随）。
 *  v4.9.39：新建联机会话时登记时长结算段；会话结束/换房间时先结算上一段。 */
function applySession(room: OnlineListenRoom | null): void {
  const st = useOnline.getState();
  const meId = st.me?.userId ?? '';
  const cur = useMusic.getState().together;
  if (!room || room.status !== 'active' || !meId) {
    if (cur?.online) {
      settleOnlineSegment();
      useMusic.setState({ together: null });
      if (useOnline.getState().openConvKey === `l:${cur.online.roomId}`) useOnline.getState().setOpenConv(null);
    }
    return;
  }
  if (!joinedIn(room, meId)) {
    // 被邀未接受：不建会话（对方卡片接受后 SSE 'accepted' 再进来）
    if (cur?.online && cur.online.roomId === room.id) {
      settleOnlineSegment();
      useMusic.setState({ together: null });
    }
    return;
  }
  const session = deriveOnlineSession(room, meId, st.friends);
  if (!session || !session.online) {
    if (cur?.online) {
      settleOnlineSegment();
      useMusic.setState({ together: null });
    }
    return;
  }
  const meta = session.online;
  if (cur?.online?.roomId === meta.roomId) {
    // 同房间：资料（头像/昵称）/接受态/真实距离/授权态变化时更新会话（换头像、双方授权后即时跟随）
    if (
      cur.name !== session.name ||
      cur.avatar !== session.avatar ||
      cur.online.pending !== meta.pending ||
      cur.online.joined !== meta.joined ||
      cur.online.loc !== meta.loc ||
      cur.distanceKm !== session.distanceKm
    ) {
      useMusic.setState({ together: session });
    }
    return;
  }
  if (cur?.online) settleOnlineSegment(); // 换房间：先把上一段结算进累计
  useMusic.setState({ together: session });
  // v4.9.39 登记本房间时长结算段（roomStart 为基准；退出/结束时结算差量）
  activeSeg = { roomId: room.id, roomStart: Date.parse(room.createdAt) || Date.now(), cid: session.contactId };
  // 房间会话标记为打开（聊天在播放器内进行，不入未读/不弹横幅）+ 拉取历史消息
  useOnline.getState().setOpenConv(`l:${room.id}`);
  void useOnline.getState().loadHistory(`l:${room.id}`);
}

/**
 * 联机一起听桥接（OnlineGlobalLayer 登录后常驻安装）：
 * - listenRoom 变化 → 应用会话；【就绪后】新出现的房间（主叫认领/被邀接受/实时邀请）才自动切音乐 App；
 *   v4.9.39 修「一刷新网页就进入一起听界面」：刷新后首轮 sync 带回的房间属于【恢复】——只重建会话
 *   （时长/距离/聊天照旧接上），不再强制跳音乐 App（与 AI loadActiveTogether 恢复语义一致）；
 * - friends 变化（对方换头像/昵称）→ 重派生会话，播放器双头像与聊天视图即时跟随；
 * - 60s 周期结算时长增量（浏览器意外关闭至多丢 1 分钟累计）。
 */
export function installOnlineTogetherBridge(): () => void {
  const initial = useOnline.getState().listenRoom;
  let lastRoomId: string | null = initial && initial.status === 'active' ? initial.id : null;
  // booted：store 是否已完成首轮 sync（完成前到达的房间=刷新恢复，不跳转）
  let booted = useOnline.getState().ready;
  applySession(initial);
  const unsub = useOnline.subscribe((s, prev) => {
    if (s.ready !== prev.ready && s.ready) {
      // 首轮 sync 完成：此后新出现的房间才是「实时邀请/接受」（才跳音乐 App）
      booted = true;
      return;
    }
    if (s.listenRoom !== prev.listenRoom) {
      const room = s.listenRoom;
      applySession(room);
      const rid = room && room.status === 'active' ? room.id : null;
      if (rid && rid !== lastRoomId && booted) jumpToMusicPlayer();
      lastRoomId = rid;
    } else if (s.listenRoom && (s.friends !== prev.friends || s.me !== prev.me)) {
      // 对端换头像/授权位置（friends 变）或我自己授权位置（me 变）→ 重派生会话，双头像/真实距离即时跟随
      applySession(s.listenRoom);
    }
  });
  // 周期结算：房间进行中每 60s 把增量写入 kv（防意外关闭丢整段）
  const segTimer = window.setInterval(() => {
    if (activeSeg) settleOnlineSegment(false);
  }, 60_000);
  return () => {
    unsub();
    window.clearInterval(segTimer);
    // 卸载前结算尾段（登出/换账号时不丢时长）
    settleOnlineSegment();
  };
}
