'use client';

/**
 * v140 联机 IM 统一桥（机主令「联机好友与 AI 联系人共用同一套 UI，删掉联机专属界面」）：
 * - 会话 id 方案：单聊 `on:<userId>`；群 `ong:<groupId>`（群统一为 v141 预留，本版先行单聊）。
 *   联机好友以「按需伪造的 ContactRecord」进入 AI 聊天页（微信/QQ 同一 ChatPage 组件），
 *   主题/气泡装扮/聊天背景/自定义 CSS 全部按该 id 天然隔离生效——换主题自动跟随。
 * - 消息镜像：useOnline.msgs[convKey]（服务端真相，SSE/轮询单一来源）→ App 本地会话存储
 *   （wxSessionMsgs / QQ loadMsgs）。OnlineMsg → WxMsg/QQMsg 逐条映射，按 oid（服务端消息 id）
 *   去重/替换/重排；本地专有行（领取通知行等无 oid 条目）原样保留。
 * - 收发分叉只在服务端：发送走 onlineApi（真人对端由服务端投递），回包 appendMsg 进联机 store，
 *   镜像层自动回写本地会话存储——聊天页对「消息怎么来的」零感知，AI 渲染组件原样复用。
 * - 卡片（红包/转账/亲属卡/礼物）同一套卡片 UI：发卡走 cardSend、领取走 cardOpen/accept/claim，
 *   服务端记账双方联机零钱；SSE 'card' 事件补状态 → 镜像替换卡片消息，气泡灰化/已领取即时同步。
 */
import { useEffect, useMemo } from 'react';
import { isSnapshotSeededConv, useOnline } from '@/lib/online/store';
import { applyMsgOverrides } from '@/lib/online/msg-overrides';
import { onlineApi } from '@/lib/online/api';
import type { OnlineMsg, OnlineFriendInfo } from '@/lib/online/types';
import { directKey, groupKey, platformAvatar, platformName } from '@/lib/online/types';
import { useOnlineCall } from '@/lib/online/call';
import { onlineRemarkMapOf, onlineDisplayName } from '@/lib/online/remarks';
import type { ContactRecord } from '@/lib/contacts';
import type { WxMsg } from '@/components/apps/wx-app/core';
import { wxSessionMsgs } from '@/components/apps/wx-app/core';
import type { QQMsg } from '@/components/apps/qq-app/core';
import { loadMsgs as qqLoadMsgs, saveMsgs as qqSaveMsgs } from '@/components/apps/qq-app/core';

/** 单聊会话 id 前缀（联机好友在微信/QQ 里以普通联系人形态出现，id 不与本地联系人冲突） */
export const ON_DIRECT = 'on:';
/** 群会话 id 前缀（v141 群统一预留） */
export const ON_GROUP = 'ong:';

export interface OnlineSessionRef {
  convType: 'direct' | 'group';
  targetId: string;
  convKey: string;
}

/** on:<userId> / ong:<groupId> → 会话引用；非联机会话返回 null（AI 原路径零改动） */
export function parseOnlineSession(id: string): OnlineSessionRef | null {
  if (!id.startsWith(ON_DIRECT)) return null;
  const userId = id.slice(ON_DIRECT.length);
  if (!userId) return null;
  const me = useOnline.getState().me;
  if (!me) return null;
  return onlineDirectSession(me.userId, userId);
}

/** 单聊会话引用（convKey 需双方 userId，由 store 内 me 决定——见 convKeyOf） */
export function onlineDirectSession(meUserId: string, peerUserId: string): OnlineSessionRef {
  return { convType: 'direct', targetId: peerUserId, convKey: directKey(meUserId, peerUserId) };
}

/** 群会话引用（v141） */
export function onlineGroupSession(groupId: string): OnlineSessionRef {
  return { convType: 'group', targetId: groupId, convKey: groupKey(groupId) };
}

// ---------------- OnlineMsg → WxMsg / QQMsg 映射 ----------------

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
const ts = (m: OnlineMsg): number => Date.parse(m.createdAt) || 0;
const mine = (m: OnlineMsg, myUserId: string): boolean => m.senderKind === 'user' && m.senderId === myUserId;

/** 服务端红包/转账状态 → WxRpData/WxTrData 口径 */
function rpOf(m: OnlineMsg): WxMsg['rp'] | undefined {
  if (m.kind !== 'redpacket') return undefined;
  const p = m.payload;
  const opened = p.status === 'opened' || p.status === 'received';
  return {
    amount: num(p.amount) ?? 0,
    blessing: str(p.note) ?? str(p.targetLabel) ?? '恭喜发财，大吉大利',
    opened,
    openedAt: opened ? ts(m) + 1 : undefined,
    openedBy: str(p.openedBy),
    status: p.status === 'returned' || p.status === 'rejected' ? (p.status as 'returned' | 'rejected') : undefined,
  };
}

function trOf(m: OnlineMsg): WxMsg['tr'] | undefined {
  if (m.kind !== 'transfer') return undefined;
  const p = m.payload;
  const received = p.status === 'opened' || p.status === 'received';
  return {
    amount: num(p.amount) ?? 0,
    note: str(p.note) ?? '',
    received,
    receivedAt: received ? ts(m) + 1 : undefined,
    status: p.status === 'returned' || p.status === 'rejected' ? (p.status as 'returned' | 'rejected') : undefined,
    refundedAt: p.status === 'returned' ? ts(m) + 1 : undefined,
    originTime: ts(m),
    refundedBy: p.status === 'returned' ? (mine(m, useOnline.getState().me?.userId ?? '') ? 'me' : 'peer') : undefined,
  };
}

function famOf(m: OnlineMsg): WxMsg['fam'] | undefined {
  if (m.kind !== 'familycard') return undefined;
  const p = m.payload;
  // v144：服务端亲属卡 accept 幂等收下后 extra.claimedName 经 notifyCardUpdate 同步进 payload.claimedBy
  const claimed = p.status === 'opened' || p.status === 'received' || p.status === 'claimed' || p.status === 'accepted' || !!p.claimedBy;
  return {
    monthlyLimit: num(p.monthlyLimit) ?? 0,
    relation: str(p.relation) ?? '亲属',
    message: str(p.message) ?? '',
    claimed,
    claimedAt: claimed ? ts(m) + 1 : undefined,
    used: 0,
    rejected: p.status === 'rejected' || p.status === 'returned',
  };
}

function giftOf(m: OnlineMsg): WxMsg['gift'] | undefined {
  if (m.kind !== 'giftcard') return undefined;
  const p = m.payload;
  return {
    id: str(p.cardId) ?? m.id,
    name: str(p.title) ?? '礼物',
    countLabel: str(p.countLabel) ?? '共 1 件',
    image: str(p.image) ?? '',
    shop: str(p.source),
    accepted: p.status === 'received' || p.status === 'claimed' || !!p.claimedBy,
  };
}

function voiceOf(m: OnlineMsg): WxMsg['voice'] | undefined {
  if (m.kind !== 'voice') return undefined;
  const p = m.payload;
  const url = str(p.voice) ?? '';
  const transcript = str(p.transcript);
  return {
    url,
    duration: num(p.dur) ?? Math.max(1, Math.round((url.length / 4800) | 0) || 1),
    wave: [],
    transcript,
    stt: transcript ? 'done' : undefined,
  } as WxMsg['voice'];
}

function callOf(m: OnlineMsg): WxMsg['call'] | undefined {
  if (m.kind !== 'callcard') return undefined;
  const p = m.payload;
  const st = String(p.status ?? 'ended');
  const state: NonNullable<WxMsg['call']>['state'] =
    st === 'cancelled' ? 'cancelled' : st === 'no-answer' || st === 'noanswer' ? 'no-answer' : st === 'rejected' ? 'rejected' : st === 'missed-in' || st === 'missed' ? 'missed-in' : 'ended';
  return {
    state,
    duration: num(p.duration) ?? 0,
    direction: mine(m, useOnline.getState().me?.userId ?? '') ? 'out' : 'in',
    media: p.media === 'video' ? 'video' : 'voice',
  };
}

/** OnlineMsg → WxMsg（微信聊天页直接渲染；id 采用 onm:<服务端id> 稳定前缀，oid 存服务端 id）
 *  v144：卡片类消息（红包/转账/亲属卡/礼物）额外带 ocid = payload.cardId（服务端卡片 id）——
 *  领取/收下/退还按 ocid 路由（旧版误用 oid=消息 id，服务端查不到卡 → 「卡片不存在」） */
export function mapOnlineToWx(m: OnlineMsg, myUserId: string): WxMsg {
  const fromMe = mine(m, myUserId);
  const base = {
    id: `onm:${m.id}`,
    oid: m.id,
    ...(str(m.payload.cardId) ? { ocid: str(m.payload.cardId) } : {}),
    role: (fromMe ? 'me' : 'peer') as 'me' | 'peer',
    time: ts(m),
    recalled: m.recalled ? true : undefined,
  } as WxMsg;
  const quoteOf = m.payload.quote
    ? { name: m.payload.quote.name, content: m.payload.quote.content, id: m.payload.quote.id ? `onm:${m.payload.quote.id}` : undefined }
    : undefined;
  switch (m.kind) {
    case 'image':
      return { ...base, content: '', kind: 'image', img: { src: str(m.payload.img) ?? '' }, quote: quoteOf };
    case 'voice':
      return { ...base, content: '', kind: 'voice', voice: voiceOf(m), quote: quoteOf };
    case 'sticker':
      return { ...base, content: '', kind: 'sticker', stk: { url: str(m.payload.sticker) ?? '', meaning: str(m.payload.meaning) ?? '' } };
    case 'redpacket':
      return { ...base, content: '', kind: 'redpacket', rp: rpOf(m) };
    case 'transfer':
      return { ...base, content: '', kind: 'transfer', tr: trOf(m) };
    case 'familycard':
      return { ...base, content: '', kind: 'family', fam: famOf(m) };
    case 'giftcard':
      return { ...base, content: '', kind: 'giftcard', gift: giftOf(m) };
    case 'location':
      return {
        ...base,
        content: '',
        kind: 'location',
        loc: {
          name: str(m.payload.name) ?? '位置',
          address: str(m.payload.addr) ?? '',
          lat: num(m.payload.lat),
          lng: num(m.payload.lng),
          live: m.payload.live ? true : undefined,
        } as WxMsg['loc'],
      };
    case 'pat':
      return {
        ...base,
        content: '',
        kind: 'sys',
        sys: {
          text: `${fromMe ? '你' : m.senderName} 拍了拍 ${str(m.payload.patTarget) ?? (fromMe ? '对方' : '你')}${str(m.payload.patText) ?? ''}`,
          pat: { by: fromMe ? 'me' : 'peer', text: str(m.payload.patText) ?? '' },
        },
      };
    case 'callcard':
      return { ...base, content: '', kind: 'call', call: callOf(m) };
    case 'song':
      return {
        ...base,
        content: `[歌曲]《${str(m.payload.songName) ?? '歌曲'}》${str(m.payload.artist) ?? ''}`.trim(),
        kind: 'song',
        song: {
          name: str(m.payload.songName) ?? '歌曲',
          artist: str(m.payload.artist) ?? '',
          cover: str(m.payload.cover),
          songId: num(m.payload.songId),
        },
      };
    case 'listeninvite': {
      // v4.9.37 联机一起听卡片：待接受 → 点击卡片=接受并进音乐 App；已接受/回执卡 → 点击进一起听界面。
      // 回执卡（receiptOf=peer）按 AI 同意卡渲染（agree=「已同意一起听」）；邀请卡带待接受标记。
      const p = m.payload as { status?: string; roomId?: string; receiptOf?: string };
      const receipt = p.receiptOf === 'peer';
      return {
        ...base,
        content: receipt
          ? `[已同意一起听]《${str(m.payload.songName) ?? '歌'}》`.trim()
          : `[邀请一起听]《${str(m.payload.songName) ?? '歌'}》${str(m.payload.artist) ?? ''}`.trim(),
        kind: 'song',
        song: {
          name: str(m.payload.songName) ?? '一起听',
          artist: str(m.payload.artist) ?? '',
          cover: str(m.payload.cover),
          inviteDone: !receipt,
          agree: receipt || p.status === 'accepted' ? true : undefined,
          listenRoomId: str(p.roomId) || undefined,
          listenPending: !receipt && p.status === 'pending',
        },
      };
    }
    case 'system':
      return { ...base, content: '', kind: 'sys', sys: { text: m.content, op: true } };
    case 'forumcard':
      return {
        ...base,
        content: `【X论坛】${str(m.payload.author) ?? ''}：${str(m.payload.snippet) ?? m.content.slice(0, 48)}`,
        kind: 'textcard',
        card: { text: `【X论坛·帖子分享】\n${str(m.payload.author) ?? ''}\n${str(m.payload.snippet) ?? m.content.slice(0, 48)}` },
      } as WxMsg;
    case 'sharecard':
      return {
        ...base,
        content: str(m.payload.title) ?? '分享',
        kind: 'textcard',
        card: { text: `${str(m.payload.title) ?? '分享'}\n${str(m.payload.subtitle) ?? ''}`.trim() },
      } as WxMsg;
    default:
      return { ...base, content: m.content, quote: quoteOf };
  }
}

/** OnlineMsg → QQMsg（QQ 聊天页：packet 口径 + loc 字段名差异） */
export function mapOnlineToQq(m: OnlineMsg, myUserId: string): QQMsg {
  const w = mapOnlineToWx(m, myUserId);
  const fromMe = mine(m, myUserId);
  const qq: QQMsg = {
    id: w.id,
    oid: m.id,
    ...(str(m.payload.cardId) ? { ocid: str(m.payload.cardId) } : {}),
    role: w.role,
    content: w.content,
    time: w.time,
    kind: w.kind === 'family' ? 'family' : (w.kind ?? 'text'),
    quote: m.payload.quote ? { name: m.payload.quote.name, content: m.payload.quote.content, id: m.payload.quote.id ? `onm:${m.payload.quote.id}` : undefined } : undefined,
    recalled: m.recalled ? true : undefined,
  } as QQMsg;
  if (w.kind === 'redpacket' && w.rp) {
    qq.packet = { type: 'redpacket', amount: w.rp.amount, note: w.rp.blessing, received: w.rp.opened, claims: w.rp.openedBy ? [{ name: w.rp.openedBy, avatar: null, amount: w.rp.amount, ts: ts(m) }] : [] } as QQMsg['packet'];
  }
  if (w.kind === 'transfer' && w.tr) {
    qq.packet = { type: 'transfer', amount: w.tr.amount, note: w.tr.note, received: w.tr.received, receiptOf: w.tr.receiptOf } as QQMsg['packet'];
  }
  if (w.kind === 'family' && w.fam) {
    (qq as QQMsg & { fam?: unknown }).fam = w.fam;
  }
  if (w.kind === 'image') (qq as QQMsg & { img?: unknown }).img = w.img;
  if (w.kind === 'sticker' && w.stk) (qq as QQMsg & { stk?: unknown }).stk = w.stk;
  if (w.kind === 'voice' && w.voice) (qq as QQMsg & { voice?: unknown }).voice = w.voice;
  if (w.kind === 'location' && w.loc) {
    (qq as QQMsg & { loc?: unknown }).loc = { name: w.loc.name, addr: w.loc.address, lat: w.loc.lat, lng: w.loc.lng } as QQMsg['loc'];
  }
  if (w.kind === 'song' && w.song) (qq as QQMsg & { song?: unknown }).song = w.song;
  if (w.kind === 'sys' && w.sys) (qq as QQMsg & { sys?: unknown }).sys = w.sys;
  if (w.kind === 'call' && w.call) (qq as QQMsg & { call?: unknown }).call = w.call;
  if (w.kind === 'giftcard' && w.gift) {
    (qq as QQMsg & { kind?: unknown }).kind = 'forward';
    qq.content = `[礼物] ${w.gift.name}`;
  }
  if (w.kind === 'textcard' && w.card) {
    qq.content = w.card.text;
  }
  return qq;
}

// ---------------- 镜像引擎 ----------------

/** v146 终态保护：镜像行是否已处于不可回退的卡片终态（已收款/已领取/已收下/已接受） */
function mirrorTerminalOf(x: { oid?: string; time: number }): boolean {
  const m = x as {
    tr?: { received?: boolean };
    rp?: { opened?: boolean };
    fam?: { claimed?: boolean };
    gift?: { accepted?: boolean };
    song?: { inviteDone?: boolean };
    packet?: { received?: boolean };
  };
  return Boolean(m.tr?.received || m.rp?.opened || m.fam?.claimed || m.gift?.accepted || m.song?.inviteDone || m.packet?.received);
}

function mergeByOid<T extends { oid?: string; time: number }>(prev: T[], incoming: T[]): T[] {
  const localOnly = prev.filter((x) => !x.oid);
  // v146 终态不回退：同 oid 时本地已是「已收款/已领取」而 store 带回旧 pending 包 → 保留本地终态。
  // 这是「收款后变灰、几分钟后镜像整表覆盖又变回待收款」的镜像层根治点。
  const byOid = new Map<string, T>();
  for (const m of incoming) if (m.oid) byOid.set(m.oid, m);
  for (const x of prev) {
    if (!x.oid) continue;
    const cur = byOid.get(x.oid);
    if (!cur) {
      byOid.set(x.oid, x);
      continue;
    }
    if (mirrorTerminalOf(x) && !mirrorTerminalOf(cur)) byOid.set(x.oid, x);
  }
  const merged = [...localOnly, ...byOid.values()];
  merged.sort((a, b) => a.time - b.time);
  return merged;
}

export interface OnlineMirrorOpts {
  app: 'wx' | 'qq';
  sessionId: string;
  convKey: string;
}

/** 把联机 store 的会话消息镜像进 App 本地会话存储；返回清理函数 */
export function installOnlineMirror({ app, sessionId, convKey }: OnlineMirrorOpts): () => void {
  const myUserId = useOnline.getState().me?.userId ?? '';
  type MappedMsg = WxMsg & { oid?: string };
  const map = (m: OnlineMsg): MappedMsg => (app === 'wx' ? mapOnlineToWx(m, myUserId) : (mapOnlineToQq(m, myUserId) as unknown as MappedMsg));

  const apply = () => {
    const raw = useOnline.getState().msgs[convKey];
    if (!raw || raw.length === 0) return;
    /* v148 本机覆盖层：编辑/删除对方消息后，镜像 merge 前过滤 tombstone + 应用编辑，
     *  服务端镜像不再把本机改动打回原样 */
    const list = applyMsgOverrides(convKey, raw).filter((m) => !m.payload?.walkie);
    if (list.length === 0) {
      // 全部被删除：本地会话也清空（防旧镜像残留）
      if (app === 'wx') wxSessionMsgs.commit(sessionId, []);
      else {
        qqSaveMsgs(sessionId, []);
        window.dispatchEvent(new CustomEvent('online-mirror-qq', { detail: { sessionId, msgs: [] } }));
      }
      return;
    }
    const incoming = list.map(map);
    if (app === 'wx') {
      const prev = (wxSessionMsgs.get(sessionId) ?? []) as WxMsg[];
      const next = mergeByOid(prev as Array<WxMsg & { oid?: string; time: number }>, incoming as Array<WxMsg & { oid?: string; time: number }>) as unknown as WxMsg[];
      wxSessionMsgs.commit(sessionId, next);
    } else {
      const prev = qqLoadMsgs(sessionId) as QQMsg[];
      const next = mergeByOid(prev as Array<QQMsg & { oid?: string; time: number }>, incoming as Array<QQMsg & { oid?: string; time: number }>) as unknown as QQMsg[];
      qqSaveMsgs(sessionId, next);
      // QQ ChatPage 无会话订阅机制：广播镜像结果，在线聊天页监听后 setMsgs
      window.dispatchEvent(new CustomEvent('online-mirror-qq', { detail: { sessionId, msgs: next } }));
    }
  };

  const st = useOnline.getState();
  /* v148：快照水合的会话只有最后一条预览消息 → 同样强制拉全量历史再镜像 */
  if (!st.msgs[convKey] || st.msgs[convKey]!.length === 0 || isSnapshotSeededConv(convKey)) {
    void st.loadHistory(convKey, true)
      .then(() => apply())
      .catch(() => {});
  } else {
    apply();
  }

  const unsub = useOnline.subscribe((s, prev) => {
    if (s.msgs[convKey] !== prev.msgs[convKey]) apply();
  });
  return () => {
    unsub();
  };
}

/**
 * 聊天页联机会话钩子：peer.id 为 on:/ong: 前缀时启用（否则返回 null，AI 原路径零改动）。
 * - 打开会话：openConvKey 置位（未读停增/横幅停弹）+ 服务端已读 + 安装镜像；
 * - 卸载：镜像卸载 + openConvKey 清空。
 */
export function useOnlineChatSession(peerId: string): OnlineSessionRef | null {
  const ref = useMemo<OnlineSessionRef | null>(() => {
    const me = useOnline.getState().me;
    if (!me) return null;
    if (peerId.startsWith(ON_DIRECT)) {
      const userId = peerId.slice(ON_DIRECT.length);
      return userId ? onlineDirectSession(me.userId, userId) : null;
    }
    return null;
  }, [peerId]);

  useEffect(() => {
    if (!ref) return undefined;
    useOnline.getState().setOpenConv(ref.convKey);
    void onlineApi.markRead(ref.convKey).catch(() => {});
    const off = installOnlineMirror({ app: 'wx', sessionId: peerId, convKey: ref.convKey });
    return () => {
      off();
      if (useOnline.getState().openConvKey === ref.convKey) useOnline.getState().setOpenConv(null);
    };
  }, [ref, peerId]);

  return ref;
}

/** QQ 版（qq-app/chat-page 用；镜像写 QQ 自己的消息存储） */
export function useOnlineChatSessionQq(peerId: string): OnlineSessionRef | null {
  const ref = useOnlineChatSessionRef(peerId);
  useEffect(() => {
    if (!ref) return undefined;
    useOnline.getState().setOpenConv(ref.convKey);
    void onlineApi.markRead(ref.convKey).catch(() => {});
    const off = installOnlineMirror({ app: 'qq', sessionId: peerId, convKey: ref.convKey });
    return () => {
      off();
      if (useOnline.getState().openConvKey === ref.convKey) useOnline.getState().setOpenConv(null);
    };
  }, [ref, peerId]);
  return ref;
}

function useOnlineChatSessionRef(peerId: string): OnlineSessionRef | null {
  return useMemo(() => {
    const me = useOnline.getState().me;
    if (!me || !peerId.startsWith(ON_DIRECT)) return null;
    const userId = peerId.slice(ON_DIRECT.length);
    return userId ? onlineDirectSession(me.userId, userId) : null;
  }, [peerId]);
}

// ---------------- 发送/领取/撤回（全部走服务端，回包 appendMsg → 镜像回写） ----------------

async function obSendRaw(ref: OnlineSessionRef, payload: { kind?: string; content?: string; payload?: Record<string, unknown> }): Promise<OnlineMsg> {
  const res = await onlineApi.send({
    convType: ref.convType,
    ...(ref.convType === 'direct' ? { peerId: ref.targetId } : { groupId: ref.targetId }),
    ...payload,
  });
  useOnline.getState().appendMsg(res.message);
  return res.message;
}

export async function obSendText(ref: OnlineSessionRef, text: string, quote?: { name: string; content: string; id?: string }): Promise<OnlineMsg> {
  return obSendRaw(ref, { kind: 'text', content: text, ...(quote ? { payload: { quote } } : {}) });
}

export async function obSendImage(ref: OnlineSessionRef, dataUrl: string): Promise<OnlineMsg> {
  return obSendRaw(ref, { kind: 'image', payload: { img: dataUrl } });
}

export async function obSendVoice(ref: OnlineSessionRef, dataUrl: string, durationSec: number, transcript?: string): Promise<OnlineMsg> {
  return obSendRaw(ref, { kind: 'voice', payload: { voice: dataUrl, dur: Math.max(1, Math.round(durationSec)), ...(transcript ? { transcript } : {}) } });
}

export async function obSendSticker(ref: OnlineSessionRef, url: string, meaning: string): Promise<OnlineMsg> {
  return obSendRaw(ref, { kind: 'sticker', payload: { sticker: url, meaning } });
}

export async function obSendLocation(ref: OnlineSessionRef, loc: { name: string; address: string; lat?: number; lng?: number }): Promise<OnlineMsg> {
  return obSendRaw(ref, { kind: 'location', payload: { name: loc.name, addr: loc.address, ...(loc.lat != null ? { lat: loc.lat } : {}), ...(loc.lng != null ? { lng: loc.lng } : {}) } });
}

export async function obSendPat(ref: OnlineSessionRef, targetName: string, text: string): Promise<OnlineMsg> {
  return obSendRaw(ref, { kind: 'pat', payload: { patTarget: targetName, patText: text } });
}

export async function obSendCard(
  ref: OnlineSessionRef,
  card:
    | { type: 'redpacket'; amount: number; note?: string }
    | { type: 'transfer'; amount: number; note?: string }
    | { type: 'familycard'; monthlyLimit: number; relation?: string; message?: string },
): Promise<OnlineMsg> {
  if (!('convType' in ref)) throw new Error('bad ref');
  const res = await onlineApi.cardSend({
    type: card.type,
    convType: ref.convType === 'group' ? 'group' : 'direct',
    ...(ref.convType === 'direct' ? { peerId: ref.targetId } : { groupId: ref.targetId }),
    ...(card.type === 'redpacket' ? { amount: card.amount, note: card.note ?? '恭喜发财，大吉大利' } : {}),
    ...(card.type === 'transfer' ? { amount: card.amount, note: card.note ?? '' } : {}),
    ...(card.type === 'familycard' ? { monthlyLimit: card.monthlyLimit, relation: card.relation ?? '亲属', message: card.message ?? '' } : {}),
  } as Parameters<typeof onlineApi.cardSend>[0]);
  useOnline.getState().appendMsg(res.message);
  /* v148：红包/转账/亲属卡发出后即时刷新钱包（余额+账单；服务端也会推 wallet 事件，这里兜底） */
  void useOnline.getState().refreshWallet().catch(() => undefined);
  return res.message;
}

export async function obRecall(ref: OnlineSessionRef, serverId: string): Promise<void> {
  await onlineApi.recall(serverId);
}

/** 领取/收下/退还（红包 open、转账/亲属卡 accept、礼物 claim、退还 return）；按 ocid（服务端卡片 id）路由
 *  v144 修复：旧版误把 oid（服务端消息 id）当卡片 id 传给后端 → 后端查不到卡 → 「卡片不存在」。
 *  映射层现把真正的 payload.cardId 写进 ocid；旧镜像数据无 ocid 时回退 oid（对不上的照旧报错，重进会话重新镜像即可修复）
 *  v146 响应即并入：open/accept 的回包携带最新卡片消息 + 凭据卡，直接 appendMsg（mergeMessages 按 id 替换）——
 *  不再单靠 SSE 'card' 帧（丢帧时旧 pending 会把已收款打回待收款） */
export async function obClaimCard(m: { oid?: string; ocid?: string }, action: 'open' | 'accept' | 'claim' | 'return'): Promise<{ amount?: number }> {
  const cardId = m.ocid || m.oid;
  if (!cardId) throw new Error('非联机消息');
  let res: { amount?: number; message?: OnlineMsg | null; receipt?: OnlineMsg | null };
  if (action === 'open') res = await onlineApi.cardOpen(cardId);
  else if (action === 'accept') res = await onlineApi.cardAccept(cardId);
  else if (action === 'claim') res = (await onlineApi.cardClaim(cardId)) as unknown as { amount?: number; message?: OnlineMsg | null; receipt?: OnlineMsg | null };
  else res = (await onlineApi.cardReturn(cardId)) as unknown as { amount?: number; message?: OnlineMsg | null; receipt?: OnlineMsg | null };
  if (res?.message) useOnline.getState().appendMsg(res.message);
  if (res?.receipt) useOnline.getState().appendMsg(res.receipt);
  return res ?? {};
}

/** 一起听邀请（音乐 App / 聊天页同一入口；房间与邀请卡由服务端生成） */
export async function obListenInvite(peerUserId: string, song?: { songId?: string; songName?: string; artist?: string; cover?: string }): Promise<void> {
  await onlineApi.listenInvite(peerUserId, song);
}

/** 真人音视频通话（WebRTC；与 AI 通话同一按钮入口） */
export async function obStartCall(ref: OnlineSessionRef, media: 'voice' | 'video'): Promise<void> {
  const f = useOnline.getState().friendById(ref.targetId);
  if (!f) throw new Error('对方不是联机好友');
  await useOnlineCall.getState().startCall(f, media);
}

// ---------------- 联机好友 → 联系人档案（进入 AI 聊天页/资料页用） ----------------

/** 联机好友伪造 ContactRecord（不落库、仅会话期使用；id = on:<userId> 稳定复用）。
 *  v140 头像跟随平台：app 槽位优先（微信里看 TA 的微信头像、QQ 里看 QQ 头像），没设置回退档案默认头像。
 *  v146 名字跟随平台 + 本地备注：name = 备注 > 平台昵称（在微信里加的 → 显示 TA 的微信名/改名后跟随）；
 *  remarks 槽位随 App 隔离 → 聊天页标题/资料页/搜索全部备注优先（与 AI 联系人同款口径） */
export function onlineFriendAsContact(f: OnlineFriendInfo, app: 'wx' | 'qq' = 'wx'): ContactRecord {
  const pname = platformName(f, app);
  const remarkMap = onlineRemarkMapOf(f.userId);
  const rk = (remarkMap[app] ?? '').trim();
  const shown = rk || pname || f.nickname;
  return {
    id: `${ON_DIRECT}${f.userId}`,
    kind: 'char',
    ownerId: null,
    name: shown,
    nickname: pname || null,
    realName: f.nickname,
    gender: null,
    age: null,
    height: null,
    weight: null,
    persona: null,
    background: null,
    occupation: null,
    company: null,
    region: null,
    relation: null,
    phone: null,
    wechatId: null,
    wechatPassword: null,
    qqId: null,
    qqPassword: null,
    avatar: platformAvatar(f, app) || null,
    remarks: remarkMap as ContactRecord['remarks'],
    isFriend: true,
    friendWx: true,
    friendQq: true,
    createdAt: new Date().toISOString(),
  } as ContactRecord;
}

/** 按会话 id 取联机好友信息（页头/通话/资料用；找不到返回 null） */
export function onlineFriendOf(peerId: string): OnlineFriendInfo | null {
  if (!peerId.startsWith(ON_DIRECT)) return null;
  return useOnline.getState().friendById(peerId.slice(ON_DIRECT.length)) ?? null;
}

/**
 * v147 联机侧真人展示名（群成员/朋友圈作者/点赞评论/通话对端通用口径）：
 * 好友本地备注 > 平台槽位昵称（微信里看 TA 的微信名）> 服务端快照名（profile 昵称，
 * 没设置过就是账号名——「只显示账号ID」的老口径，仅作最后兜底）。
 * 非好友（群里的陌生人等）直接回退快照名。
 */
export function onlineUserName(userId: string, fallbackName: string, app: 'wx' | 'qq' = 'wx'): string {
  if (!userId) return fallbackName;
  const f = useOnline.getState().friendById(userId);
  return f ? onlineDisplayName(f, app) : fallbackName;
}
