'use client';

/**
 * 联机并入微信/信息（v4.9.45：QQ App 删除后 'qq' 渠道由信息 App 承接）：
 * - useOnlineEmbed(app)：把联机会话投影成 IM 可嵌入的会话行（OnlineEmbedRow），
 *   app='wx'：微信端行（wx 渠道好友单聊 + 联机群聊）；app='sms'：信息端行（qq 渠道好友
 *   单聊——原 QQ 渠道承接，展示槽位沿用 QQ 口径）；群聊行只在微信输出；
 * - OnlineChatEmbed：联机聊天页嵌入壳（OnlineChatPage 自包含，红包/转账/@/图片全功能可用），
 *   微信与信息两端共用；
 * - v140：OnlineCenterPage 联机中心与独立联机 App 已退役；本文件只保留会话行投影
 *   useOnlineEmbed 与聊天嵌入壳 OnlineChatEmbed；
 * - 未读计数按渠道拆分（unreadTotal）：微信端 = 全部非 l: 未读 - qq 渠道部分；信息端 = qq 渠道
 *   好友单聊未读（useOnline.unread 单一事实源，任一端进聊天即 markRead，两边角标同清）。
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

/** 可嵌入会话行（微信/信息会话列表共用；key=convKey 与本地联系人 id / 群行键天然不冲突） */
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
 * v140 头像跟随平台：app 槽位优先（微信里看微信头像）；v4.9.45 qq 渠道由信息 App 承接，
 * 信息端行沿用 QQ 槽位（TA 的 QQ 头像/QQ 名）。
 */
export function useOnlineEmbed(app: 'wx' | 'sms' = 'wx') {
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
    // v4.9.45 渠道承接：qq 渠道好友由信息 App 承接——展示槽位沿用 QQ 口径（TA 的 QQ 名/QQ 头像），
    // 微信端继续用 wx 槽位
    const slot = app === 'sms' ? 'qq' : 'wx';
    for (const f of friends) {
      // v4.9.45 渠道隔离恢复：qq 渠道好友的会话行只投给信息 App（sms），
      // 微信只显示 wx 渠道好友（原 QQ 宿主已删除，渠道语义不变）
      const fApp = f.srcApp === 'qq' ? 'sms' : 'wx';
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
        name: onlineDisplayName(f, slot),
        avatar: platformAvatar(f, slot),
        online: f.online,
        preview: typing ? `${typing}正在输入…` : (previewOf(last, me.userId, 'direct') || '成为好友，打个招呼吧'),
        time: last ? Date.parse(last.createdAt) : 0,
        unread: unread[key] ?? 0,
      });
    }
    // v4.9.45 群聊行只在微信端输出（信息 App 不承载群聊/一起听会话行）
    if (app === 'wx') {
      /** v147 群消息发送者展示名：好友备注 > 平台昵称 > 服务端快照名（与聊天气泡同口径） */
      const groupSenderName = (m: OnlineMsg): string =>
        m.senderKind === 'user' ? onlineUserName(m.senderId, m.senderName, 'wx') : m.senderName;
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
    }
    // v4.9.38 机主令「和联机好友一起听的时候，微信/信息列表不要多出来一个一起听」：
    // 一起听会话行退役——一起听进行中不再在 IM 列表多出一行「一起听」
    // （聊天在音乐 App 播放器里进行；邀请卡/接受回执仍落在好友单聊会话里可点入）。
    return out;
  }, [authed, me, friends, groups, msgs, unread, listenRoom, typingMap, app, convSettings, remarksTick]);

  /** 联机未读按渠道拆分（v4.9.45）：app='wx' = 全部非 l: 未读 − qq 渠道好友单聊未读
   *  （群聊行只在微信，进微信聊天即清）；app='sms' = qq 渠道好友单聊未读（信息 App 承接）。
   *  任一端进聊天页即 markRead，单一事实源 useOnline.unread 同源同清。
   *  一起听会话（l: 前缀）不计入：行已退役（聊天在音乐 App 内），未读无处可点 →
   *  不再出现「角标点掉了过一会儿又出现」的幽灵角标 */
  const unreadTotal = useMemo(() => {
    if (!authed || !me) return 0;
    let sms = 0;
    for (const f of friends) {
      if (f.srcApp !== 'qq') continue;
      const n = unread[directKey(me.userId, f.userId)] ?? 0;
      if (n > 0) sms += n;
    }
    if (app === 'sms') return sms;
    let total = 0;
    for (const [k, n] of Object.entries(unread)) {
      if (n > 0 && !k.startsWith('l:')) total += n;
    }
    return Math.max(0, total - sms);
  }, [authed, me, friends, unread, app]);

  /** 收到的好友申请数（联机朋友入口角标） */
  const inRequests = useMemo(() => requests.filter((r) => r.direction === 'in').length, [requests]);

  return { authed, rows, unreadTotal, inRequests };
}

/** 联机聊天页嵌入壳：微信/信息会话行点入时全屏渲染（OnlineChatPage 自包含） */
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

