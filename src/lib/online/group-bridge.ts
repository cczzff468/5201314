'use client';

/**
 * v147 联机群统一 UI 桥（机主令「群聊界面让联机功能和ai联系人用同一套UI，不需要多余的UI」）：
 * 联机群（真人成员 + AI 快照成员）以「伪造 ChatGroup + 伪造成员 ContactRecord」进入
 * WxGroupChatPage —— 与 im-bridge 单聊伪造 ContactRecord 进 ChatPage 完全同一模式：
 *
 * - 会话 id：ong:<groupId>（群消息存储/装扮/草稿/背景按该 id 天然隔离，与本地群同一套设施）；
 * - 成员投影：真人成员 → on:<userId> 伪造联系人（好友带备注/平台头像昵称，与单聊同一 id 复用）；
 *   AI 成员 → onai:<成员行id> 快照伪造联系人；机主隐式（本地群同款：memberIds 不含机主）；
 * - 消息镜像：useOnline.msgs[g:groupId]（服务端真相）→ 群消息存储 saveGroupMsgs + 广播
 *   'group-msgs:updated'（聊天页监听该事件刷新——与本地群后台落盘同一口径，零改动接入）；
 * - 发送路由：聊天页 appendMsg 在联机群改走 onlineApi（服务端落库 → SSE/轮询回推 → 镜像回写上屏）；
 *   AI 回合不本地跑（服务端派发 ai-turn 任务给各 AI 归属人浏览器，与原 OnlineChatPage 同款）；
 * - 卡片（红包/转账/亲属卡）：领取/收款/退还按 ocid 路由服务端，状态经 SSE 'card' 补丁同步；
 * - 撤回：按 oid 路由服务端 recall，镜像带回 recalled 状态。
 */
import { useEffect, useMemo } from 'react';
import { isSnapshotSeededConv, useOnline } from './store';
import { applyMsgOverrides } from './msg-overrides';
import { onlineApi } from './api';
import { groupKey } from './types';
import type { OnlineGroupInfo, OnlineMemberInfo, OnlineMsg } from './types';
import { onlineFriendAsContact, ON_DIRECT } from './im-bridge';
import { onlineUserName } from './im-bridge';
import type { ContactRecord } from '@/lib/contacts';
import type { ChatGroup, WxGroupMsg } from '@/lib/ios/groups';
import { loadGroupMsgs, saveGroupMsgs, upsertOnlineGroup, listGroups, dissolveGroup } from '@/lib/ios/groups';

/** 发送用消息形态：本地群消息可能带组件层扩展（textcard 文字图片卡）——路由时归一为文本 */
export type OnlineGroupSendMsg = Omit<WxGroupMsg, 'kind'> & {
  kind?: WxGroupMsg['kind'] | 'textcard';
  /** 组件层文字图片卡数据（kind='textcard'） */
  card?: { text: string };
};

/** 联机群在本地群体系里的 gid 前缀（与本地群 id 空间天然隔离） */
export const ON_GROUP_GID = 'ong:';
/** AI 成员伪造联系人 id 前缀（成员行 id） */
export const ON_AI_MEMBER = 'onai:';

export interface OnlineGroupRef {
  /** 服务端群 id */
  groupId: string;
  /** 服务端会话键 g:<groupId> */
  convKey: string;
}

/** ong:<gid> → 服务端群 id */
export function onlineGroupIdOf(gid: string): string {
  return gid.startsWith(ON_GROUP_GID) ? gid.slice(ON_GROUP_GID.length) : gid;
}

/** 联机群会话引用 */
export function onlineGroupRef(groupId: string): OnlineGroupRef {
  return { groupId, convKey: groupKey(groupId) };
}

// ---------------- 成员投影（联机群 → 伪造 ChatGroup + 成员联系人） ----------------

/** AI 成员快照 → 伪造联系人（展示层用：头像/名字/人设字段；不落库） */
function aiMemberAsContact(m: OnlineMemberInfo): ContactRecord {
  const s = m.snapshot ?? {};
  return {
    id: `${ON_AI_MEMBER}${m.id}`,
    kind: 'char',
    ownerId: null,
    name: m.name,
    nickname: s.nickname ?? null,
    realName: null,
    gender: s.gender ?? null,
    age: s.age ?? null,
    height: s.height ?? null,
    weight: s.weight ?? null,
    persona: s.persona ?? null,
    background: s.background ?? null,
    occupation: s.occupation ?? null,
    company: s.company ?? null,
    region: s.region ?? null,
    relation: s.relation ?? null,
    birthday: s.birthday ?? null,
    phone: null,
    wechatId: null,
    wechatPassword: null,
    qqId: null,
    qqPassword: null,
    avatar: m.avatar || null,
    remarks: null,
    isFriend: false,
    friendWx: false,
    friendQq: false,
    createdAt: new Date().toISOString(),
  } as ContactRecord;
}

/** 非好友真人成员 → 最小伪造联系人（群里的陌生人：服务端快照名/头像） */
function strangerMemberAsContact(m: OnlineMemberInfo): ContactRecord {
  return {
    id: `${ON_DIRECT}${m.userId}`,
    kind: 'char',
    ownerId: null,
    name: m.name,
    nickname: null,
    realName: null,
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
    birthday: null,
    phone: null,
    wechatId: null,
    wechatPassword: null,
    qqId: null,
    qqPassword: null,
    avatar: m.avatar || null,
    remarks: null,
    isFriend: false,
    friendWx: false,
    friendQq: false,
    createdAt: new Date().toISOString(),
  } as ContactRecord;
}

/** 联机群 → 伪造 ChatGroup（WxGroupChatPage/QqGroupChatPage 直接渲染；机主隐式、成员走 contacts 投影）。
 *  v147b：伪造群必须登记进宿主群池（upsertOnlineGroup）——群消息存储按 getGroup(gid).app 定键，
 *  不登记则 loadGroupMsgs/saveGroupMsgs 静默不读写（镜像落空的根修） */
export function onlineGroupAsChatGroup(g: OnlineGroupInfo, meContactId: string, app: 'wx' | 'qq' = 'wx'): ChatGroup {
  const myUserId = useOnline.getState().me?.userId ?? '';
  const memberIds = g.members
    .filter((m) => !(m.kind === 'user' && m.userId === myUserId))
    .map((m) => (m.kind === 'ai' ? `${ON_AI_MEMBER}${m.id}` : `${ON_DIRECT}${m.userId ?? ''}`));
  const group: ChatGroup = {
    id: `${ON_GROUP_GID}${g.id}`,
    app,
    name: g.name,
    avatar: g.avatar || null,
    ownerId: g.ownerId === myUserId ? meContactId : `${ON_DIRECT}${g.ownerId}`,
    memberIds,
    adminIds: g.members.filter((m) => m.role === 'admin' && m.kind === 'user').map((m) => `${ON_DIRECT}${m.userId ?? ''}`),
    // v149 联机群禁言：mutedUntil → 本地 mutes 表（null/过去 = 未禁言；与 AI 群同一展示口径）
    mutes: Object.fromEntries(
      g.members
        .filter((m) => m.kind === 'user' && m.mutedUntil && Date.parse(m.mutedUntil) > Date.now())
        .map((m) => [`${ON_DIRECT}${m.userId ?? ''}`, Date.parse(m.mutedUntil as string)]),
    ),
    announcement: g.announcement ?? '',
    memoryInterop: false,
    createdAt: Date.parse(g.createdAt) || Date.now(),
  };
  upsertOnlineGroup(group);
  return group;
}

/** 清理失效的联机群登记（服务端已退/已散的群：从宿主池与消息存储移除；wx main 挂载/同步时调用） */
export function pruneOnlineGroupRegistrations(app: 'wx' | 'qq'): void {
  const registered = listGroups(app).filter((g) => g.id.startsWith(ON_GROUP_GID));
  if (registered.length === 0) return;
  const live = new Set(useOnline.getState().groups.map((g) => `${ON_GROUP_GID}${g.id}`));
  for (const g of registered) {
    if (!live.has(g.id)) dissolveGroup(g.id);
  }
}

/** 联机群成员 → 伪造联系人列表（含好友备注/平台头像；机主不在此列） */
export function onlineGroupMemberContacts(g: OnlineGroupInfo): ContactRecord[] {
  const myUserId = useOnline.getState().me?.userId ?? '';
  const out: ContactRecord[] = [];
  for (const m of g.members) {
    if (m.kind === 'user') {
      if (!m.userId || m.userId === myUserId) continue;
      const f = useOnline.getState().friendById(m.userId);
      out.push(f ? onlineFriendAsContact(f, 'wx') : strangerMemberAsContact(m));
    } else {
      out.push(aiMemberAsContact(m));
    }
  }
  return out;
}

// ---------------- OnlineMsg → WxGroupMsg（群消息镜像映射） ----------------

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
const ts = (m: OnlineMsg): number => Date.parse(m.createdAt) || 0;

/** 卡片类/分享类消息 → 纯文本描述（本地群没有对应卡片类型时的展示兜底） */
function fallbackCardText(m: OnlineMsg): string {
  const p = m.payload;
  switch (m.kind) {
    case 'familycard':
      return `[亲属卡] 每月额度 ¥${num(p.monthlyLimit) ?? 0}${str(p.relation) ? ` · ${str(p.relation)}` : ''}${str(p.message) ? ` · ${str(p.message)}` : ''}`;
    case 'giftcard':
      return `[礼物] ${str(p.title) ?? '礼物'}${str(p.countLabel) ? ` ${str(p.countLabel)}` : ''}`;
    case 'song':
      return `[音乐] 《${str(p.songName) ?? '歌曲'}》${str(p.artist) ?? ''}`.trim();
    case 'listeninvite':
      return `[一起听] 《${str(p.songName) ?? '歌曲'}》${str(p.artist) ?? ''}`.trim();
    case 'sharecard':
      return `[分享] ${str(p.title) ?? ''}${str(p.subtitle) ? `\n${str(p.subtitle)}` : ''}`.trim();
    case 'forumcard':
      return `[X论坛] ${str(p.author) ?? ''}：${str(p.snippet) ?? m.content.slice(0, 48)}`;
    case 'callcard':
      return `${p.media === 'video' ? '[视频通话]' : '[语音通话]'} ${num(p.duration) ? `${Math.floor((num(p.duration) ?? 0) / 60)}′${String((num(p.duration) ?? 0) % 60).padStart(2, '0')}″` : '未接通'}`;
    default:
      return m.content;
  }
}

/**
 * 服务端 OnlineMsg → 本地群消息（镜像写入群消息存储）。
 * senderId 口径：我 = 'me'；真人 = on:<userId>；AI = onai:<成员行id> —— 与成员投影联系人 id 一致，
 * 聊天页 memberById 直接命中（头像/名字/备注全按投影解析）。
 */
export function mapOnlineToGroupMsg(m: OnlineMsg, myUserId: string): WxGroupMsg {
  const fromMe = m.senderKind === 'user' && m.senderId === myUserId;
  const senderId = fromMe ? 'me' : m.senderKind === 'ai' ? `${ON_AI_MEMBER}${m.senderId}` : `${ON_DIRECT}${m.senderId}`;
  const senderName = fromMe ? '' : onlineUserName(m.senderId, m.senderName, 'wx');
  const cardId = str(m.payload.cardId);
  const base = {
    id: `onm:${m.id}`,
    oid: m.id,
    ...(cardId ? { ocid: cardId } : {}),
    role: (fromMe ? 'me' : 'peer') as 'me' | 'peer',
    senderId,
    senderName,
    content: m.content,
    time: ts(m),
    recalled: m.recalled ? true : undefined,
  } as WxGroupMsg;
  const q = m.payload.quote as { name?: string; content?: string; id?: string } | undefined;
  const quote = q?.content ? { name: q.name ?? '', content: q.content, ...(q.id ? { id: `onm:${q.id}` } : {}) } : undefined;
  switch (m.kind) {
    case 'image':
      return { ...base, content: '', kind: 'image', img: { src: str(m.payload.img) ?? '' } };
    case 'voice':
      return {
        ...base,
        content: '',
        kind: 'voice',
        voice: {
          url: str(m.payload.voice) ?? '',
          duration: Math.max(1, num(m.payload.dur) ?? 1),
          wave: [],
          transcript: str(m.payload.transcript),
          stt: str(m.payload.transcript) ? ('done' as const) : undefined,
        },
      };
    case 'sticker':
      return { ...base, content: '', kind: 'sticker', stk: { url: str(m.payload.sticker) ?? '', meaning: str(m.payload.meaning) ?? '' } };
    case 'redpacket': {
      const lucky = m.payload.mode === 'lucky';
      const taken = Array.isArray(m.payload.taken) ? (m.payload.taken as Array<{ userId?: string; name?: string; amount?: number; at?: number }>) : [];
      return {
        ...base,
        content: '',
        kind: 'redpacket',
        rp: {
          amount: num(m.payload.amount) ?? 0,
          count: num(m.payload.count) ?? 1,
          mode: lucky ? 'lucky' : 'normal',
          blessing: str(m.payload.note) ?? '恭喜发财，大吉大利',
          claims: taken
            .filter((t) => typeof t.name === 'string')
            .map((t) => ({ contactId: t.userId ?? '', name: t.name ?? '', avatar: null, amount: t.amount ?? 0, ts: t.at ?? 0 })),
          sentAt: ts(m),
          expired: m.payload.status === 'returned' ? true : undefined,
        },
      };
    }
    case 'transfer': {
      const st = String(m.payload.status ?? '');
      // v147 群转账目标：payload.toUserId = 我 → toId 'me'（「待你收款」判定）；否则 on:<userId>
      const toUserId = str(m.payload.toUserId);
      const toId = toUserId === myUserId ? 'me' : toUserId ? `${ON_DIRECT}${toUserId}` : '';
      return {
        ...base,
        content: '',
        kind: 'transfer',
        tr: {
          amount: num(m.payload.amount) ?? 0,
          note: str(m.payload.note) ?? '',
          toId,
          toName: str(m.payload.targetLabel) ?? '',
          received: st === 'received' || st === 'opened',
          receivedAt: st === 'received' || st === 'opened' ? ts(m) + 1 : undefined,
          status: st === 'returned' || st === 'rejected' ? (st as 'returned' | 'rejected') : undefined,
        },
      };
    }
    case 'location':
      return {
        ...base,
        content: '',
        kind: 'location',
        loc: { name: str(m.payload.name) ?? '位置', address: str(m.payload.addr) ?? '', lat: num(m.payload.lat), lng: num(m.payload.lng) },
      };
    case 'pat':
      return {
        ...base,
        content: '',
        noticeText: `${fromMe ? '你' : senderName} 拍了拍 ${str(m.payload.patTarget) ?? 'TA'}${str(m.payload.patText) ?? ''}`,
      };
    case 'system':
      return { ...base, content: '', noticeText: m.content };
    case 'text':
      return { ...base, quote };
    default:
      return { ...base, content: fallbackCardText(m) || '[消息]', quote };
  }
}

// ---------------- 群消息镜像（useOnline.msgs → 群消息存储 + 广播） ----------------

/** 按 oid 合并镜像与本地（服务端为真相：同 oid 以服务端版本替换；本地专有行保留） */
function mergeGroupByOid(prev: WxGroupMsg[], incoming: WxGroupMsg[]): WxGroupMsg[] {
  const byOid = new Map<string, WxGroupMsg>();
  for (const m of incoming) byOid.set(m.oid ?? m.id, m);
  for (const m of prev) {
    if (!m.oid) continue; // 本地专有行（重试提示等）不覆盖
    const cur = byOid.get(m.oid);
    if (!cur) continue; // 服务端暂未带回：保留旧镜像（防闪删）
    // 终态不回退：本地已是已领取/已收款而服务端包是旧 pending 时保留本地（SSE 丢帧兜底）
    const terminal = (x: WxGroupMsg): boolean =>
      Boolean(x.rp?.claims?.length || x.tr?.received || x.tr?.status || (x as WxGroupMsg & { fam?: { claimed?: boolean } }).fam?.claimed);
    if (terminal(m) && !terminal(cur)) byOid.set(m.oid, m);
  }
  const merged = [...prev.filter((x) => !x.oid || !byOid.has(x.oid)), ...byOid.values()];
  merged.sort((a, b) => a.time - b.time);
  return merged;
}

/** 安装联机群镜像：订阅 useOnline.msgs[gid] → 群消息存储 + 'group-msgs:updated' 广播；返回清理函数 */
export function installOnlineGroupMirror(ref: OnlineGroupRef): () => void {
  const gid = `${ON_GROUP_GID}${ref.groupId}`;
  const apply = (): void => {
    const raw = useOnline.getState().msgs[ref.convKey];
    if (!raw || raw.length === 0) return;
    /* v148 本机覆盖层：编辑/删除群消息后，镜像 merge 前过滤 tombstone + 应用编辑；
     *  v149 对讲语音帧不落聊天界面（同 im-bridge 口径） */
    const list = applyMsgOverrides(ref.convKey, raw).filter((m) => !m.payload?.walkie);
    if (list.length === 0) {
      saveGroupMsgs(gid, []);
      window.dispatchEvent(new CustomEvent('group-msgs:updated', { detail: { gid, online: true } }));
      return;
    }
    const myUserId = useOnline.getState().me?.userId ?? '';
    const incoming = list.map((m) => mapOnlineToGroupMsg(m, myUserId));
    const next = mergeGroupByOid(loadGroupMsgs(gid), incoming);
    saveGroupMsgs(gid, next);
    window.dispatchEvent(new CustomEvent('group-msgs:updated', { detail: { gid, online: true } }));
  };
  const st = useOnline.getState();
  /* v148：快照水合的会话只有最后一条预览消息 → 同样强制拉全量历史再镜像 */
  if (!st.msgs[ref.convKey] || st.msgs[ref.convKey]!.length === 0 || isSnapshotSeededConv(ref.convKey)) {
    void st.loadHistory(ref.convKey, true)
      .then(() => apply())
      .catch(() => undefined);
  } else {
    // 关键时序：会话 hook 在页面事件监听（'group-msgs:updated'）注册之前执行——同步 apply 的
    // 广播会被监听缺席吃掉（页面停在空态）。延迟到任务队列再落盘+广播，页面监听已就位。
    setTimeout(apply, 0);
  }
  const unsub = useOnline.subscribe((s, prev) => {
    if (s.msgs[ref.convKey] !== prev.msgs[ref.convKey]) apply();
  });
  return unsub;
}

/**
 * 联机群聊天会话钩子（WxGroupChatPage 挂载时调用）：
 * 打开会话（未读停增）+ 服务端已读 + 安装镜像；卸载清理。
 */
export function useOnlineGroupChatSession(ref: OnlineGroupRef | null): void {
  useEffect(() => {
    if (!ref) return undefined;
    useOnline.getState().setOpenConv(ref.convKey);
    void onlineApi.markRead(ref.convKey).catch(() => undefined);
    const off = installOnlineGroupMirror(ref);
    return () => {
      off();
      if (useOnline.getState().openConvKey === ref.convKey) useOnline.getState().setOpenConv(null);
    };
  }, [ref]);
}

// ---------------- 发送路由（WxGroupChatPage appendMsg → onlineApi） ----------------

/** 文本里 @ 了哪些真人成员（按成员展示名匹配 → userId 列表；服务端据此推强提醒） */
function mentionIdsOf(text: string, groupId: string): string[] {
  if (!text.includes('@')) return [];
  const g = useOnline.getState().groups.find((x) => x.id === groupId);
  if (!g) return [];
  const myUserId = useOnline.getState().me?.userId ?? '';
  const ids: string[] = [];
  for (const m of g.members) {
    if (m.kind !== 'user' || !m.userId || m.userId === myUserId) continue;
    const name = onlineUserName(m.userId, m.name, 'wx');
    if (text.includes(`@${name}`) || text.includes(`@${m.name}`)) ids.push(m.userId);
  }
  return ids;
}

/**
 * 联机群发送统一入口（appendMsg 联机分支）：本地群消息形态 → onlineApi 群消息。
 * 服务端落库后经 SSE/轮询回推，镜像层回写群消息存储上屏（服务端为唯一真相，不本地插行）。
 */
export async function sendOnlineGroupMsg(
  ref: OnlineGroupRef,
  m: OnlineGroupSendMsg,
  opts?: { transferMemberRowId?: string },
): Promise<void> {
  const payload: Record<string, unknown> = {};
  /** 回包即入 store（SSE 丢帧时也能上屏；镜像幂等按 oid 去重） */
  const echo = async (p: { convType: 'group'; groupId: string; kind?: string; content?: string; payload?: Record<string, unknown> }): Promise<void> => {
    const res = await onlineApi.send(p);
    useOnline.getState().appendMsg(res.message);
  };
  switch (m.kind) {
    // 组件层文字图片卡（联机群暂无生图依赖）：按纯文本发出（卡片文字即内容）
    case 'textcard':
      await echo({ convType: 'group', groupId: ref.groupId, kind: 'text', content: m.card?.text ?? m.content });
      return;
    case 'image':
      await echo({ convType: 'group', groupId: ref.groupId, kind: 'image', payload: { img: m.img?.src ?? '' } });
      return;
    case 'voice':
      await echo({
        convType: 'group',
        groupId: ref.groupId,
        kind: 'voice',
        payload: {
          voice: m.voice?.url ?? '',
          dur: m.voice?.duration ?? 1,
          ...(m.voice?.transcript ? { transcript: m.voice.transcript } : {}),
        },
      });
      return;
    case 'sticker':
      await echo({ convType: 'group', groupId: ref.groupId, kind: 'sticker', payload: { sticker: m.stk?.url ?? '', meaning: m.stk?.meaning ?? '' } });
      return;
    case 'location':
      await echo({
        convType: 'group',
        groupId: ref.groupId,
        kind: 'location',
        payload: { name: m.loc?.name ?? '位置', addr: m.loc?.address ?? '', ...(m.loc?.lat != null ? { lat: m.loc.lat } : {}), ...(m.loc?.lng != null ? { lng: m.loc.lng } : {}) },
      });
      return;
    case 'redpacket': {
      const lucky = m.rp?.mode === 'lucky';
      const exclusive = m.rp?.mode === 'exclusive';
      // 服务端群红包两种：普通整包 / 拼手气拆份（amount 均为总金额）；专属红包以备注标注目标（服务端无专属语义）
      const note = exclusive
        ? `[给${m.rp?.targetName ?? 'TA'}的专属红包] ${m.rp?.blessing ?? ''}`.trim()
        : (m.rp?.blessing || '恭喜发财，大吉大利');
      const res = await onlineApi.cardSend({
        type: 'redpacket',
        convType: 'group',
        groupId: ref.groupId,
        amount: m.rp?.amount ?? 0,
        note,
        ...(lucky ? ({ mode: 'lucky', count: m.rp?.count ?? 1 } as Record<string, unknown>) : {}),
      } as Parameters<typeof onlineApi.cardSend>[0]);
      useOnline.getState().appendMsg(res.message);
      return;
    }
    case 'transfer': {
      const res = await onlineApi.cardSend({
        type: 'transfer',
        convType: 'group',
        groupId: ref.groupId,
        amount: m.tr?.amount ?? 0,
        note: m.tr?.note ?? '',
        ...(opts?.transferMemberRowId ? { targetMemberRowId: opts.transferMemberRowId } : {}),
      } as Parameters<typeof onlineApi.cardSend>[0]);
      useOnline.getState().appendMsg(res.message);
      return;
    }
    default: {
      // 文本（含引用）；@ 提及以 mentionIds 显式带给服务端（展示名可能是备注，服务端按 id 精确推送）
      const mentionIds = mentionIdsOf(m.content, ref.groupId);
      if (m.quote) payload.quote = { name: m.quote.name, content: m.quote.content, ...(m.quote.id?.startsWith('onm:') ? { id: m.quote.id.slice(4) } : {}) };
      if (mentionIds.length > 0) payload.mentionIds = mentionIds;
      await echo({ convType: 'group', groupId: ref.groupId, kind: 'text', content: m.content, ...(Object.keys(payload).length > 0 ? { payload } : {}) });
      return;
    }
  }
}

/** 任意成员（真人/AI）联系人 id → 服务端成员行 id（v148 群设置页移出成员用：AI 成员也可移出） */
export function groupMemberRowIdOf(groupId: string, contactId: string): string | null {
  if (contactId.startsWith(ON_AI_MEMBER)) return contactId.slice(ON_AI_MEMBER.length);
  if (!contactId.startsWith(ON_DIRECT)) return null;
  const userId = contactId.slice(ON_DIRECT.length);
  const g = useOnline.getState().groups.find((x) => x.id === groupId);
  const row = g?.members.find((m) => m.kind === 'user' && m.userId === userId);
  return row?.id ?? null;
}

/** 真人成员联系人 id → 服务端成员行 id（群转账指定收款人用；AI 成员返回 null——服务端拒绝给 AI 转账） */
export function memberRowIdOfContact(groupId: string, contactId: string): string | null {
  if (contactId.startsWith(ON_AI_MEMBER)) return null; // AI 成员不能收款
  if (!contactId.startsWith(ON_DIRECT)) return null;
  const userId = contactId.slice(ON_DIRECT.length);
  const g = useOnline.getState().groups.find((x) => x.id === groupId);
  const row = g?.members.find((m) => m.kind === 'user' && m.userId === userId);
  return row?.id ?? null;
}

/** 群成员里有没有真人收款人可选（转账选人页联机模式只列真人成员） */
export function useOnlineGroupHasRealMembers(ref: OnlineGroupRef | null): boolean {
  const groups = useOnline((s) => s.groups);
  const g = useMemo(() => (ref ? groups.find((x) => x.id === ref.groupId) : undefined), [groups, ref]);
  return useMemo(() => Boolean(g?.members.some((m) => m.kind === 'user')), [g]);
}
