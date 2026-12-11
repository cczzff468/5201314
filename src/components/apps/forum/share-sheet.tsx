'use client';

/**
 * X论坛 · 帖子分享弹层（机主令「不需要选择QQ微信了，只显示联系人」）。
 *
 * - 一步式联系人列表：AI 好友（微信/QQ 合并，渠道标签区分）+ 联机真人好友混排；
 * - 联机行 id 带 on: 前缀（发送走 onlineApi 快照卡）；AI 好友行按好友标记定渠道（wx 优先）；
 * - 复制链接兜底保留（旧分享能力）；
 * - 发送调 shareForumPostToChat：帖子卡进聊天 + 写记忆 + 调度 AI 按人设回应；
 * - X 论坛主题配色（useXTheme），底部弹层动画与 ComposeSheet 同款 forum-sheet。
 */

import { useEffect, useState } from 'react';
import { Check, Link2, Send } from 'lucide-react';
import { listContacts } from '@/lib/ios/contacts-store';
import { avatarFor, displayNameOf, isFriendIn, type ContactRecord } from '@/lib/contacts';
import { shareForumPostToChat, postSnippet } from '@/lib/ios/forum-share';
import { forumData, likesOf } from '@/lib/forum/core';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { useAuth } from '@/lib/auth/store';
import { resolveAuthor, type ForumPost } from '@/lib/forum/core';
import { XAvatar, useXTheme } from './shared';

export function ForumShareSheet({
  post,
  toast,
  onClose,
}: {
  post: ForumPost;
  toast: (text: string) => void;
  onClose: () => void;
}) {
  const t = useXTheme();
  /** 选中项：id 带 on: 前缀 = 联机真人；否则 AI 好友（plat = 发送渠道） */
  const [pick, setPick] = useState<{ id: string; plat: 'wx' | 'qq' | null } | null>(null);
  const [sending, setSending] = useState(false);
  /** AI 好友列表（打开即加载：kind!=='user' 且微信/QQ 任一好友标记为真） */
  const [friends, setFriends] = useState<ContactRecord[] | null>(null);
  const onlineFriends = useOnline((s) => s.friends);
  const authPhase = useAuth((s) => s.phase);
  const onlineAuthed = authPhase === 'authed';

  useEffect(() => {
    let alive = true;
    listContacts()
      .then((all) => {
        if (alive) setFriends(all.filter((c) => c.kind !== 'user' && (isFriendIn(c, 'wx') || isFriendIn(c, 'qq'))));
      })
      .catch(() => {
        if (alive) setFriends([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const author = resolveAuthor(post.authorKey);

  /** 发送：帖子卡进所选聊天（AI 好友 = 卡片 + 记忆 + AI 回复；联机 = 快照卡发真人好友）；成功后关面板 */
  const send = async () => {
    if (!pick || sending) return;
    setSending(true);
    let res: { ok: boolean; error?: string } = { ok: false, error: '发送失败' };
    if (pick.id.startsWith('on:')) {
      try {
        await onlineApi.send({
          convType: 'direct',
          peerId: pick.id.slice(3),
          kind: 'forumcard',
          payload: {
            pid: post.id,
            author: author.name,
            snippet: postSnippet(post, 100),
            body: post.content.split(/\s+/).join(' ').slice(0, 600),
            likes: likesOf(post),
            commentCount: forumData().posts.filter((x) => x.replyTo === post.id).length,
            mediaCount: post.media?.length ?? 0,
          },
        });
        res = { ok: true };
      } catch (e) {
        res = { ok: false, error: (e as Error).message || '发送失败' };
      }
    } else {
      if (!pick.plat) {
        setSending(false);
        return;
      }
      res = await shareForumPostToChat({ postId: post.id, idp: pick.plat, contactId: pick.id });
    }
    setSending(false);
    if (!res.ok) {
      toast(res.error ?? '发送失败');
      return;
    }
    if (pick.id.startsWith('on:')) {
      const f = onlineFriends.find((x) => `on:${x.userId}` === pick.id);
      toast(`已分享给 ${f ? f.nickname : '好友'}，TA 点开就能看`);
    } else {
      const c = friends?.find((x) => x.id === pick.id);
      toast(`已分享给 ${c ? displayNameOf(c) : '好友'}，TA 稍后会回应你`);
    }
    onClose();
  };

  return (
    <div className="absolute inset-0 z-50" role="dialog" aria-modal="true" aria-label="分享帖子">
      {/* 遮罩 */}
      <button
        type="button"
        aria-label="关闭分享面板"
        className="absolute inset-0 animate-[forum-fade_.18s_ease-out]"
        style={{ background: 'rgba(0,0,0,0.45)' }}
        onClick={onClose}
      />
      <div
        className="absolute inset-x-0 bottom-0 animate-[forum-sheet_.24s_ease-out] rounded-t-2xl pb-[max(20px,env(safe-area-inset-bottom))]"
        style={{ background: t.bg, color: t.text }}
      >
        {/* grabber */}
        <div className="flex justify-center pt-2" aria-hidden="true">
          <span className="h-[5px] w-9 rounded-full" style={{ background: t.dark ? '#2f3336' : '#eff3f4' }} />
        </div>

        {/* 标题 + 帖子摘要（分享什么一目了然） */}
        <div className="flex items-center gap-3 border-b px-5 pb-3 pt-3" style={{ borderColor: t.border }}>
          <XAvatar authorKey={post.authorKey} size={40} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-bold" style={{ color: t.text }}>
              分享帖子
            </p>
            <p className="mt-[2px] truncate text-[13px] leading-snug" style={{ color: t.secondary }}>
              {`${author.name}：${postSnippet(post, 36)}`}
            </p>
          </div>
        </div>

        <div className="px-5 pb-2 pt-3">
          {/* 联系人列表：联机真人 + AI 好友一步混排（长列表限高滚动） */}
          <div className="forum-hide-scrollbar max-h-[44vh] overflow-y-auto">
            {friends === null ? (
              <p className="py-8 text-center text-[13px]" style={{ color: t.secondary }}>
                正在获取好友列表…
              </p>
            ) : (() => {
              const rows: Array<{ id: string; name: string; avatar: string | null; sub: string; plat: 'wx' | 'qq' | null; tag: string; online: boolean }> = [
                ...(onlineAuthed
                  ? onlineFriends.map((f) => ({
                      id: `on:${f.userId}`,
                      name: f.nickname,
                      avatar: f.avatar || null,
                      sub: `${f.online ? '在线' : '离线'}${f.signature ? ` · ${f.signature}` : ''}`,
                      plat: null,
                      tag: '',
                      online: true,
                    }))
                  : []),
                ...friends.map((c) => {
                  const wx = isFriendIn(c, 'wx');
                  const plat: 'wx' | 'qq' = wx ? 'wx' : 'qq';
                  return {
                    id: c.id,
                    name: displayNameOf(c),
                    avatar: avatarFor(c, plat) ?? null,
                    sub: c.relation || '',
                    plat,
                    tag: wx && isFriendIn(c, 'qq') ? '微信 · QQ' : wx ? '微信' : 'QQ',
                    online: false,
                  };
                }),
              ];
              rows.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN-u-co-pinyin'));
              if (rows.length === 0) {
                return (
                  <div className="py-8 text-center">
                    <p className="text-[14px]" style={{ color: t.text }}>
                      还没有能分享的好友
                    </p>
                    <p className="mt-1 text-[12px]" style={{ color: t.secondary }}>
                      先去微信或QQ添加好友，再回来分享
                    </p>
                  </div>
                );
              }
              return rows.map((r) => {
                const selected = pick?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setPick({ id: r.id, plat: r.plat })}
                    aria-pressed={selected}
                    className="flex w-full items-center gap-3 rounded-xl px-2 py-[10px] text-left transition-colors"
                    style={{ background: selected ? (t.dark ? 'rgba(29,155,240,0.16)' : 'rgba(29,155,240,0.10)') : 'transparent' }}
                  >
                    {r.avatar ? (
                      <img src={r.avatar} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
                    ) : (
                      <span
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[15px] font-semibold"
                        style={{ background: t.hover, color: t.text }}
                      >
                        {r.name.slice(0, 1)}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium" style={{ color: t.text }}>
                        {r.name}
                        {r.online ? (
                          <span className="ml-1.5 text-[11px]" style={{ color: t.secondary }}>
                            真人
                          </span>
                        ) : (
                          r.tag && (
                            <span
                              className="ml-1.5 rounded-full px-1.5 py-px text-[10px]"
                              style={{ background: t.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)', color: t.secondary }}
                            >
                              {r.tag}
                            </span>
                          )
                        )}
                      </span>
                      {r.sub && (
                        <span className="block truncate text-[12px]" style={{ color: t.secondary }}>
                          {r.sub}
                        </span>
                      )}
                    </span>
                    <span
                      className="grid h-[21px] w-[21px] shrink-0 place-items-center rounded-full border-2"
                      style={
                        selected
                          ? { borderColor: t.blue, background: t.blue, color: '#fff' }
                          : { borderColor: t.dark ? '#536471' : '#cfd9de' }
                      }
                      aria-hidden="true"
                    >
                      {selected && <Check size={13} strokeWidth={3.4} />}
                    </span>
                  </button>
                );
              });
            })()}
          </div>
          {/* 发送按钮（X 蓝主按钮；未选好友置灰） */}
          <button
            type="button"
            disabled={!pick || sending}
            onClick={() => void send()}
            className="mt-3 flex h-[46px] w-full items-center justify-center gap-2 rounded-full text-[16px] font-bold text-white transition-opacity active:opacity-80 disabled:opacity-40"
            style={{ background: t.blue }}
            aria-label="发送分享"
          >
            {sending ? (
              <>
                <span
                  className="h-[16px] w-[16px] animate-spin rounded-full border-2"
                  style={{ borderColor: '#fff', borderTopColor: 'transparent' }}
                  aria-hidden="true"
                />
                正在发送…
              </>
            ) : (
              <>
                <Send size={17} strokeWidth={2.2} />
                发送给好友
              </>
            )}
          </button>
          {/* 复制链接（保留旧分享能力兜底） */}
          <button
            type="button"
            onClick={() => {
              try {
                void navigator.clipboard?.writeText(`https://x.com/${author.handle}/status/${post.id}`);
              } catch {
                /* 剪贴板不可用无妨 */
              }
              toast('链接已复制');
              onClose();
            }}
            className="mt-2 flex w-full items-center gap-3 rounded-xl px-3 py-[10px] text-left transition-colors active:opacity-60"
            aria-label="复制帖子链接"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full" style={{ background: t.hover, color: t.secondary }}>
              <Link2 size={17} strokeWidth={2} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium">复制链接</span>
              <span className="block text-[11.5px]" style={{ color: t.secondary }}>
                复制后粘贴发给好友，TA 能看懂帖子与评论
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
