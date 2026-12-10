'use client';

/**
 * 联机并入微信/QQ（v134 机主令「联机跟普通 AI 联系人一样，不再是单独 App」）：
 * - useOnlineEmbed()：把联机会话（好友单聊 / 联机群 / 一起听房间）投影成 IM 可嵌入的
 *   会话行（OnlineEmbedRow），微信/QQ 的会话列表按时间混排，点行进联机聊天页；
 * - OnlineChatEmbed：联机聊天页嵌入壳（OnlineChatPage 自包含，红包/转账/@/图片全功能可用）；
 * - v140：OnlineCenterPage 联机中心与独立联机 App 已退役（管理入口并入微信原生 UI，微信/QQ 单聊走同一 ChatPage）；
 *   本文件只保留会话行投影 useOnlineEmbed 与群/一起听嵌入壳 OnlineChatEmbed（群统一为 v141 预留）。
 * - 未读计数并入微信/QQ 的 tab 与主屏图标角标（useOnline.unread 单一事实源，任一 App 进
 *   聊天即 markRead，两边角标同清）。
 */
import { useMemo } from 'react';
import { useAuth } from '@/lib/auth/store';
import { useOnline } from '@/lib/online/store';
import type { OnlineMsg } from '@/lib/online/types';
import { directKey, groupKey, intimacyOf, platformAvatar } from '@/lib/online/types';
import { onlineDisplayName, useRemarksTick } from '@/lib/online/remarks';
import { onlineUserName } from '@/lib/online/im-bridge';
import { AvatarImg, msgPreview } from './bubbles';
import { OnlineChatPage } from './chat-page';

/** 可嵌入会话行（微信/QQ 会话列表共用；key=convKey 与本地联系人 id / 群行键天然不冲突） */
export interface OnlineEmbedRow {
  key: string;
  convType: 'direct' | 'group' | 'listen';
  /** direct：对方 userId；group：群 id；listen：房间 id */
  targetId: string;
  name: string;
  avatar: string;
  /** direct：好友在线（绿点） */
  online?: boolean;
  preview: string;
  time: number;
  unread: number;
}

/** 会话预览文案（对齐联机 App 会话列表口径：群/一起听带发送者前缀，单聊不带；
 *  v147 群预览发送者按备注解析——列表里不再显示账号ID） */
function previewOf(
  m: OnlineMsg | undefined,
  myUserId: string,
  kind: 'direct' | 'group' | 'listen',
  nameOf?: (m: OnlineMsg) => string,
): string {
  if (!m) return '';
  if (kind === 'direct') return msgPreview(m);
  const mine = m.senderKind === 'user' && m.senderId === myUserId;
  if (m.senderKind === 'system') return msgPreview(m);
  return `${mine ? '我' : (nameOf?.(m) ?? m.senderName)}：${msgPreview(m)}`;
}

/**
 * 联机数据 → IM 嵌入行投影。未登录 / 未就绪时返回空行（不渲染任何联机内容，
 * 与原独立 App 需登录的门槛一致）。订阅 useOnline 单一数据源，SSE/轮询实时反映。
 * v140 头像跟随平台：app 槽位优先（微信里看微信头像、QQ 里看 QQ 头像）。
 */
export function useOnlineEmbed(app: 'wx' | 'qq' = 'wx') {
  const phase = useAuth((s) => s.phase);
  const me = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const groups = useOnline((s) => s.groups);
  const msgs = useOnline((s) => s.msgs);
  const unread = useOnline((s) => s.unread);
  const listenRoom = useOnline((s) => s.listenRoom);
  const requests = useOnline((s) => s.requests);
  /** v146 会话设置（不显示该聊天过滤用） */
  const convSettings = useOnline((s) => s.convSettings);

  const authed = phase === 'authed';
  /** v134 输入中（瞬时）：对端正在输入的会话键（预览行临时替换为「正在输入…」） */
  const typingMap = useOnline((s) => s.typing);
  /** v147 备注版本号：改备注后单聊行名字立即重算 */
  const remarksTick = useRemarksTick();
  const rows = useMemo<OnlineEmbedRow[]>(() => {
    if (!authed || !me) return [];
    const now = Date.now();
    const typingOf = (key: string): string | null => {
      const t = typingMap[key];
      return t && now - t.at < 4500 ? (t.name || '对方') : null;
    };
    const out: OnlineEmbedRow[] = [];
    /** v147 群消息发送者展示名：好友备注 > 平台昵称 > 服务端快照名（与聊天气泡同口径） */
    const groupSenderName = (m: OnlineMsg): string =>
      m.senderKind === 'user' ? onlineUserName(m.senderId, m.senderName, app) : m.senderName;
    for (const f of friends) {
      // v146 聊天记录按渠道隔离：微信里加的好友会话只出现在微信、QQ 加的只出现在 QQ
      // （一对好友一个会话流；来源 App 记在 Friendship.srcApp，老数据默认 wx）
      const fApp = f.srcApp === 'qq' ? 'qq' : 'wx';
      if (fApp !== app) continue;
      const key = directKey(me.userId, f.userId);
      // v146 不显示该聊天/删除该聊天：列表隐藏（新消息到达自动取消，微信同款语义）
      if (convSettings[key]?.hidden) continue;
      const last = (msgs[key] ?? []).filter((m) => !m.payload?.walkie).at(-1);
      const typing = typingOf(key);
      out.push({
        key,
        convType: 'direct',
        targetId: f.userId,
        name: onlineDisplayName(f, app),
        avatar: platformAvatar(f, app),
        online: f.online,
        preview: typing ? `${typing}正在输入…` : (previewOf(last, me.userId, 'direct') || '成为好友，打个招呼吧'),
        time: last ? Date.parse(last.createdAt) : 0,
        unread: unread[key] ?? 0,
      });
    }
    for (const g of groups) {
      const key = groupKey(g.id);
      if (convSettings[key]?.hidden) continue;
      const last = (msgs[key] ?? []).filter((m) => !m.payload?.walkie).at(-1);
      const typing = typingOf(key);
      out.push({
        key,
        convType: 'group',
        targetId: g.id,
        name: g.name,
        avatar: g.avatar,
        preview: typing ? `${typing}正在输入…` : (previewOf(last, me.userId, 'group', groupSenderName) || '新的群聊'),
        time: last ? Date.parse(last.createdAt) : 0,
        unread: unread[key] ?? 0,
      });
    }
    if (listenRoom && listenRoom.status === 'active') {
      const key = `l:${listenRoom.id}`;
      if (!convSettings[key]?.hidden) {
        const last = (msgs[key] ?? []).at(-1);
        out.push({
          key,
          convType: 'listen',
          targetId: listenRoom.id,
          name: '一起听',
          avatar: listenRoom.cover,
          preview: previewOf(last, me.userId, 'listen', groupSenderName) || '一起听进行中',
          time: last ? Date.parse(last.createdAt) : Date.now(),
          unread: unread[key] ?? 0,
        });
      }
    }
    return out;
  }, [authed, me, friends, groups, msgs, unread, listenRoom, typingMap, app, convSettings, remarksTick]);

  /** 联机总未读（微信/QQ 图标角标与底部 tab 角标并入项；任一聊天页打开即清零） */
  const unreadTotal = useMemo(() => {
    if (!authed) return 0;
    let sum = 0;
    for (const n of Object.values(unread)) if (n > 0) sum += n;
    return sum;
  }, [unread, authed]);

  /** 收到的好友申请数（联机朋友入口角标） */
  const inRequests = useMemo(() => requests.filter((r) => r.direction === 'in').length, [requests]);

  return { authed, rows, unreadTotal, inRequests };
}

/** 联机聊天页嵌入壳：微信/QQ 会话行点入时全屏渲染（OnlineChatPage 自包含） */
export function OnlineChatEmbed({
  convType,
  convKey,
  targetId,
  onBack,
  onOpenGroupInfo,
  onEnterListen,
}: {
  convType: 'direct' | 'group' | 'listen';
  convKey: string;
  targetId: string;
  onBack: () => void;
  onOpenGroupInfo?: (groupId: string) => void;
  onEnterListen?: (roomId: string) => void;
}) {
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#F5F5F7] dark:bg-[#111114]">
      <OnlineChatPage
        target={{ convType, convKey, targetId }}
        onBack={onBack}
        onOpenGroupInfo={onOpenGroupInfo}
        onEnterListen={onEnterListen}
      />
    </div>
  );
}

