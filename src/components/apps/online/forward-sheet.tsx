'use client';

/**
 * 联机消息转发面板（v141 机主令「收藏/聊天记录转给其他好友或群」）：
 * - 数据源：useOnline 的好友 + 群（与微信转发面板同构：搜索过滤 + 头像列表）；
 * - 点选即转发（微信同款交互，不二次确认）：复用 messages send API，
 *   payload 附 fwd:{name} 标记原始作者（气泡上方渲染「转发自 xx」小字）；
 * - 可转发类型：text / image / voice / sticker / song / forumcard / sharecard / location
 *   （红包/转账/亲属卡等资金卡与通话卡不可转发——服务端专属语义）；
 * - 转发成功 toast「已转发给 xx」并收起面板；失败提示错误。
 */
import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import { directKey, groupKey, platformAvatar } from '@/lib/online/types';
// v147 名字备注优先（转发面板不再显示账号ID）
import { onlineDisplayName } from '@/lib/online/remarks';
import { AvatarImg } from './bubbles';

/** 可转发的消息类型（资金卡/通话卡/拍一拍等交互语义消息排除） */
export const FORWARDABLE_KINDS = new Set(['text', 'image', 'voice', 'sticker', 'song', 'forumcard', 'sharecard', 'location']);

export function isForwardable(kind: string): boolean {
  return FORWARDABLE_KINDS.has(kind);
}

/** 待转发消息快照（聊天长按 / 收藏条目都能给全这三样） */
export interface ForwardMsg {
  kind: string;
  content: string;
  payload: Record<string, unknown>;
  /** 原作者昵称（「转发自 xx」标注） */
  fromName: string;
}

interface Row {
  key: string;
  convType: 'direct' | 'group';
  targetId: string;
  name: string;
  avatar: string;
  time: number;
}

export default function ForwardSheet({ msg, onClose, onToast }: { msg: ForwardMsg; onClose: () => void; onToast?: (m: string) => void }) {
  const friends = useOnline((s) => s.friends);
  const groups = useOnline((s) => s.groups);
  const msgs = useOnline((s) => s.msgs);
  const me = useOnline((s) => s.me);
  const [q, setQ] = useState('');
  const [sending, setSending] = useState(false);

  // 好友 + 群混排（按最近消息时间倒序，微信转发面板同款观感）
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const f of friends) {
      const key = me ? directKey(me.userId, f.userId) : '';
      const last = key && msgs[key] ? (msgs[key] ?? []).at(-1) : undefined;
      out.push({
        key: `d-${f.userId}`,
        convType: 'direct',
        targetId: f.userId,
        name: onlineDisplayName(f, 'wx'),
        avatar: platformAvatar(f, 'wx'),
        time: last ? new Date(last.createdAt).getTime() : 0,
      });
    }
    for (const g of groups) {
      const last = (msgs[groupKey(g.id)] ?? []).at(-1);
      out.push({
        key: `g-${g.id}`,
        convType: 'group',
        targetId: g.id,
        name: g.name,
        avatar: g.avatar,
        time: last ? new Date(last.createdAt).getTime() : 0,
      });
    }
    const kw = q.trim().toLowerCase();
    return out
      .filter((r) => !kw || r.name.toLowerCase().includes(kw))
      .sort((a, b) => b.time - a.time);
  }, [friends, groups, msgs, me, q]);

  const forwardTo = (row: Row): void => {
    if (sending) return;
    setSending(true);
    // 转发 = 重新发送（payload 原样带过 + fwd 标记原作者；图片/语音 data URL 原样可达）
    const payload: Record<string, unknown> = { ...msg.payload, fwd: { name: (msg.fromName || 'TA').slice(0, 30) } };
    delete payload.walkie; // 对讲语音标记不跟随（转发后按普通语音播放）
    void onlineApi
      .send({
        convType: row.convType,
        ...(row.convType === 'direct' ? { peerId: row.targetId } : { groupId: row.targetId }),
        kind: msg.kind,
        content: msg.content,
        payload,
      })
      .then(() => {
        onToast?.(`已转发给 ${row.name}`);
        onClose();
      })
      .catch((e: Error) => {
        setSending(false);
        onToast?.(String((e as Error).message || '转发失败'));
      });
  };

  return (
    <div className="absolute inset-0 z-50 flex items-end bg-black/30" onClick={onClose}>
      <div
        className="flex h-[68%] w-full flex-col rounded-t-2xl bg-white shadow-2xl dark:bg-[#1C1C1E]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 标题栏 */}
        <div className="flex shrink-0 items-center justify-between border-b border-black/[0.06] px-4 py-3 dark:border-white/10">
          <span className="text-[15px] font-semibold text-neutral-800 dark:text-neutral-100">转发给…</span>
          <button type="button" aria-label="关闭" onClick={onClose} className="active:opacity-50">
            <X size={20} className="text-neutral-400" />
          </button>
        </div>
        {/* 搜索框 */}
        <div className="shrink-0 px-3 py-2">
          <div className="flex h-9 items-center gap-2 rounded-lg bg-neutral-100 px-3 dark:bg-white/10">
            <Search size={15} className="shrink-0 text-neutral-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索好友和群"
              className="h-full w-full bg-transparent text-[14px] text-neutral-800 outline-none placeholder:text-neutral-400 dark:text-neutral-100"
            />
          </div>
        </div>
        {/* 好友/群列表 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 pt-16 text-neutral-400">
              <Search size={26} strokeWidth={1.4} />
              <p className="text-[13px]">{q ? '没有匹配的好友或群' : '暂无好友和群'}</p>
            </div>
          ) : (
            rows.map((r) => (
              <button
                key={r.key}
                type="button"
                disabled={sending}
                onClick={() => forwardTo(r)}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left active:bg-neutral-100 disabled:opacity-50 dark:active:bg-white/10"
              >
                {r.convType === 'group' ? (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-neutral-200 text-[15px] text-neutral-500 dark:bg-white/10 dark:text-neutral-300">
                    {r.avatar || r.name.slice(0, 1)}
                  </div>
                ) : (
                  <AvatarImg src={r.avatar || undefined} name={r.name} size={40} />
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] text-neutral-800 dark:text-neutral-100">{r.name}</div>
                  <div className="text-[11px] text-neutral-400">{r.convType === 'group' ? '群聊' : '好友'}</div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
