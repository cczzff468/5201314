'use client';

/**
 * 信息 App · 找人页 + 联机会话行（v4.9.45）：
 * QQ App 下线后联机系统 'qq' 渠道由信息 App 承接（渠道语义不变：好友关系 srcApp='qq'，
 * 单聊会话/未读只出现在信息端）——本文件承载原 QQ「找人」的全部社交入口：
 * - SmsFindPeoplePage：搜索真人玩家（全渠道，350ms 防抖）/ 发好友申请（srcApp='qq' → 信息渠道）/
 *   处理收到的申请 / 拉黑（黑名单入口 + 拉黑确认层）；
 * - SmsOnlineRow：信息会话列表里的联机会话行（chat.tsx 主视图在本地会话后追加渲染）。
 * 视觉对齐信息 App 的 iMessage 语言：主色蓝 #007AFF、白底行式列表、灰分组背景 #F5F5F7。
 */
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, Loader2, Search, ShieldX, UserRoundSearch } from 'lucide-react';
import { useAuth } from '@/lib/auth/store';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import type { OnlineFriendRequest, OnlineProfileInfo } from '@/lib/online/types';
import type { OnlineEmbedRow } from './online/online-embed';
import { AvatarImg, fmtTime } from './online/bubbles';

/** 搜索结果行（全渠道搜索：不传 srcApp，任一渠道的好友关系都算 isFriend） */
type FoundUser = OnlineProfileInfo & { isFriend: boolean };

/** 联机会话行时间（毫秒时间戳 → 信息列表口径：今天 HH:MM / 昨天 HH:MM / M/D HH:MM） */
function fmtRowTime(ms: number): string {
  if (!ms) return '';
  return fmtTime(new Date(ms).toISOString());
}

/**
 * 信息会话列表的联机会话行（qq 渠道好友，v4.9.45 信息 App 承接）：
 * 排版对齐 chat.tsx 的 ContactSessionRow（52 圆形头像 + 名字/预览 + 时间 + 发丝分隔线），
 * 差异点：头像右下角在线绿点（online 时）、未读为蓝色圆点数字（iMessage 主色 #007AFF）。
 */
export function SmsOnlineRow({ row, onOpen }: { row: OnlineEmbedRow; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="sms-online-row"
      aria-label={`和${row.name}聊天`}
      className="sms-session-row relative flex w-full select-none items-center gap-3 px-4 py-2.5 text-left transition-colors active:bg-black/[0.06] dark:active:bg-white/[0.08]"
    >
      <span className="relative shrink-0">
        <AvatarImg src={row.avatar || undefined} name={row.name} size={52} shape="circle" />
        {row.online && (
          <span
            aria-hidden="true"
            className="absolute bottom-0 -right-[3px] h-[13px] w-[13px] rounded-full bg-[#34C759] ring-[2.5px] ring-white dark:ring-[#1C1C1E]"
          />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[15px] font-semibold">{row.name}</span>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{fmtRowTime(row.time)}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p className="truncate text-[13px] leading-snug text-muted-foreground">{row.preview}</p>
          {row.unread > 0 && (
            <span
              data-testid="sms-online-unread"
              aria-label={`${row.unread} 条未读`}
              className="shrink-0 rounded-full bg-[#007AFF] px-2 py-[2px] text-[11px] font-semibold leading-[15px] text-white dark:bg-[#0A84FF]"
            >
              {Math.min(row.unread, 99)}
            </span>
          )}
        </div>
      </div>
      {/* iOS 内缩式发丝分隔线（与 ContactSessionRow 同款） */}
      <span aria-hidden="true" className="absolute bottom-0 left-[76px] right-0 h-px bg-border/50" />
    </button>
  );
}

/**
 * 找人页（qq 渠道 = 信息 App 承接）：搜索真人玩家 / 发好友申请 / 处理申请 / 拉黑入口。
 * 登录门：phase !== 'authed' 时搜索禁用 + 中央提示卡；toast 为本地 useState 顶部滑入条（2s 消失）。
 */
export function SmsFindPeoplePage({
  onBack,
  onOpenOnlineChat,
  onOpenBlacklist,
}: {
  onBack: () => void;
  onOpenOnlineChat: (userId: string) => void;
  onOpenBlacklist: () => void;
}) {
  const phase = useAuth((s) => s.phase);
  const authed = phase === 'authed';
  const requests = useOnline((s) => s.requests);
  const refreshAll = useOnline((s) => s.refreshAll);

  const [q, setQ] = useState('');
  const [users, setUsers] = useState<FoundUser[]>([]);
  const [searching, setSearching] = useState(false);
  /** 已完成过一次搜索（区分初始态与空结果） */
  const [searched, setSearched] = useState(false);
  /** 已发送申请的 userId 集合（按钮变「已申请」防重复发送） */
  const [sent, setSent] = useState<Set<string>>(new Set());
  /** 加好友进行中的 userId（防双击） */
  const [busyId, setBusyId] = useState<string | null>(null);
  /** 拉黑确认层目标（自制 iOS 确认弹层：沙箱 iframe 会吞 window.confirm） */
  const [blockTarget, setBlockTarget] = useState<FoundUser | null>(null);
  /** 申请处理进行中的 requestId（防双击） */
  const [responding, setResponding] = useState<string | null>(null);
  /** 本地提示条文案（顶部滑入 2s 消失） */
  const [toastText, setToastText] = useState('');
  const toastTimer = useRef<number | null>(null);
  const showToast = (text: string) => {
    setToastText(text);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastText(''), 2000);
  };
  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    []
  );

  // 挂载即刷新联机数据（好友/申请一次拉齐；失败静默——SSE/轮询引擎兜底）
  useEffect(() => {
    void useOnline
      .getState()
      .refreshAll()
      .catch(() => {});
  }, []);

  // 搜索：350ms 防抖 → 全渠道搜索（不带 srcApp，wx/qq 渠道好友都算 isFriend）
  useEffect(() => {
    const kw = q.trim();
    if (!kw || !authed) {
      setUsers([]);
      setSearching(false);
      setSearched(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const r = await onlineApi.search(kw);
        setUsers(r.users);
      } catch {
        setUsers([]);
      } finally {
        setSearching(false);
        setSearched(true);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [q, authed]);

  /** 收到的好友申请（只展示待处理项；已处理的留添加历史在申请来源端查看） */
  const incoming = authed ? requests.filter((r) => r.direction === 'in' && (r.status ?? 'pending') === 'pending') : [];

  /** 发好友申请：第 3 参 'qq' —— qq 渠道 = 信息 App 承接（好友单聊会话只出现在信息端） */
  const requestFriend = async (u: FoundUser) => {
    if (busyId) return;
    setBusyId(u.userId);
    try {
      await onlineApi.friendRequest(u.userId, '想和你交个朋友', 'qq');
      setSent((s) => new Set([...s, u.userId]));
      showToast('申请已发送');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '发送失败，请重试');
    } finally {
      setBusyId(null);
    }
  };

  /** 拉黑（确认层确认后执行；解除在黑名单页） */
  const doBlock = async () => {
    const u = blockTarget;
    if (!u) return;
    setBlockTarget(null);
    try {
      await onlineApi.blacklistSet(u.userId, true);
      showToast('已拉黑，可在黑名单中解除');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '操作失败');
    }
  };

  /** 接受/拒绝好友申请（成功后刷新联机数据：好友列表/会话行即时出现） */
  const respond = async (r: OnlineFriendRequest, accept: boolean) => {
    if (responding) return;
    setResponding(r.id);
    try {
      await onlineApi.friendRespond(r.id, accept);
      showToast(accept ? `已同意 ${r.user.nickname} 的好友申请` : '已拒绝');
      await refreshAll();
    } catch (e) {
      showToast(e instanceof Error ? e.message : '操作失败');
    } finally {
      setResponding(null);
    }
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#F5F5F7] dark:bg-[#111114]">
      {/* 本地提示条（顶部滑入 2s 消失） */}
      <AnimatePresence>
        {toastText && (
          <motion.div
            key={toastText}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -14 }}
            transition={{ duration: 0.22 }}
            className="pointer-events-none absolute inset-x-0 top-[62px] z-40 mx-auto w-fit max-w-[78vw] rounded-full bg-black/75 px-4 py-2 text-center text-[13px] font-medium text-white shadow-lg backdrop-blur-md dark:bg-white/80 dark:text-neutral-900"
          >
            {toastText}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 顶部导航：返回 + 居中标题 + 右侧黑名单入口 */}
      <div className="relative z-20 shrink-0 bg-[#F5F5F7]/95 pt-[54px] backdrop-blur-xl dark:bg-[#111114]/95">
        <div className="flex h-11 items-center justify-between px-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="返回"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#007AFF] active:bg-black/5 dark:text-[#0A84FF] dark:active:bg-white/10"
          >
            <ChevronLeft className="h-6 w-6" strokeWidth={2.5} aria-hidden="true" />
          </button>
          <span className="pointer-events-none absolute inset-x-0 text-center text-[17px] font-semibold text-neutral-900 dark:text-neutral-50">
            找人
          </span>
          <button
            type="button"
            onClick={onOpenBlacklist}
            aria-label="黑名单"
            data-testid="sms-find-blacklist-entry"
            className="flex h-9 items-center justify-end gap-1 rounded-full px-2 text-[15px] font-medium text-[#007AFF] active:opacity-50 dark:text-[#0A84FF]"
          >
            <ShieldX className="h-[17px] w-[17px]" strokeWidth={2} aria-hidden="true" />
            黑名单
          </button>
        </div>
        <div className="h-px bg-black/[0.07] dark:bg-white/10" />
      </div>

      {/* 搜索框（未登录禁用） */}
      <div className="shrink-0 px-3 pb-2 pt-2">
        <div className="flex h-[36px] items-center gap-1.5 rounded-[11px] bg-white/70 px-3 ring-1 ring-black/[0.06] dark:bg-white/[0.08] dark:ring-white/[0.1]">
          <Search className="h-4 w-4 shrink-0 text-neutral-400" strokeWidth={2} aria-hidden="true" />
          <input
            data-testid="sms-find-people-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            disabled={!authed}
            placeholder="玩家ID / 昵称"
            aria-label="搜索玩家"
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-neutral-900 outline-none placeholder:text-neutral-400 dark:text-neutral-50 disabled:opacity-50"
          />
          {searching && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-neutral-400" aria-hidden="true" />}
        </div>
      </div>

      {/* 内容区：登录门 / 好友申请 / 搜索结果 */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6">
        {!authed ? (
          /* 登录门：未登录不搜人、无申请 */
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-[18px] bg-black/[0.04] dark:bg-white/[0.08]">
              <UserRoundSearch className="h-8 w-8 text-neutral-400" strokeWidth={1.6} aria-hidden="true" />
            </div>
            <p className="text-[15px] font-medium text-neutral-700 dark:text-neutral-200">登录后可以搜索真人玩家、发送好友申请</p>
            <p className="text-[12px] leading-snug text-neutral-400">好友申请与消息也会在登录后同步</p>
          </div>
        ) : (
          <>
            {/* 好友申请（有待处理项才显示） */}
            {incoming.length > 0 && (
              <div>
                <p className="px-4 pb-1 pt-1 text-[12px] font-medium text-neutral-400">好友申请</p>
                <div className="mx-3 overflow-hidden rounded-[14px] ring-1 ring-black/[0.05] dark:ring-white/[0.07]">
                  {incoming.map((r) => (
                    <div key={r.id} className="flex items-center gap-3 bg-white px-3.5 py-2.5 dark:bg-[#1C1C1E]">
                      <AvatarImg
                        src={r.user.displayAvatar || r.user.avatar || undefined}
                        name={r.user.nickname}
                        size={42}
                        shape="circle"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-50">{r.user.nickname}</div>
                        <div className="truncate text-[11px] text-neutral-400">{r.message || '请求加你为好友'}</div>
                      </div>
                      <button
                        type="button"
                        disabled={responding === r.id}
                        onClick={() => void respond(r, true)}
                        className="shrink-0 rounded-full bg-[#007AFF] px-3 py-1.5 text-[12px] font-medium text-white active:opacity-70 disabled:opacity-50 dark:bg-[#0A84FF]"
                      >
                        接受
                      </button>
                      <button
                        type="button"
                        disabled={responding === r.id}
                        onClick={() => void respond(r, false)}
                        className="shrink-0 rounded-full bg-neutral-100 px-3 py-1.5 text-[12px] text-neutral-500 active:opacity-70 disabled:opacity-50 dark:bg-[#3A3A3C] dark:text-neutral-300"
                      >
                        拒绝
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 搜索进行中 */}
            {searching && (
              <div className="flex items-center justify-center gap-2 py-8 text-[13px] text-neutral-400">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                搜索中…
              </div>
            )}

            {/* 空结果 */}
            {!searching && searched && users.length === 0 && (
              <div className="px-8 py-10 text-center text-[13px] leading-relaxed text-neutral-400">
                没有找到该玩家
                <div className="mt-1 text-[11px]">可试试玩家ID、昵称或登录账号</div>
              </div>
            )}

            {/* 初始态提示（未搜索过且无申请时） */}
            {!searching && !searched && incoming.length === 0 && (
              <div className="px-8 py-10 text-center text-[13px] leading-relaxed text-neutral-400">输入玩家ID或昵称搜索真人玩家</div>
            )}

            {/* 搜索结果 */}
            {users.length > 0 && (
              <div className="mx-3 mt-2 overflow-hidden rounded-[14px] ring-1 ring-black/[0.05] dark:ring-white/[0.07]">
                {users.map((u) => (
                  <div key={u.userId} className="flex w-full items-center gap-3 bg-white px-3.5 py-2.5 dark:bg-[#1C1C1E]">
                    <AvatarImg src={u.avatar || undefined} name={u.nickname} size={46} shape="circle" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-50">{u.nickname}</div>
                      <div className="truncate text-[11px] text-neutral-400">
                        ID {u.searchCode || u.userId.slice(0, 6)}
                        {u.signature ? ` · ${u.signature}` : ''}
                      </div>
                    </div>
                    {u.isFriend ? (
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenOnlineChat(u.userId)}
                          className="rounded-full bg-[#007AFF] px-3 py-1.5 text-[12px] font-medium text-white active:opacity-70 dark:bg-[#0A84FF]"
                        >
                          发消息
                        </button>
                        <button
                          type="button"
                          onClick={() => setBlockTarget(u)}
                          aria-label={`拉黑${u.nickname}`}
                          className="text-[11px] text-[#FF3B30] active:opacity-60 dark:text-[#FF453A]"
                        >
                          拉黑
                        </button>
                      </div>
                    ) : sent.has(u.userId) ? (
                      <span className="shrink-0 text-[12px] text-neutral-400">已申请</span>
                    ) : (
                      <button
                        type="button"
                        disabled={busyId === u.userId}
                        onClick={() => void requestFriend(u)}
                        className="shrink-0 rounded-full bg-[#007AFF] px-3.5 py-1.5 text-[12px] font-medium text-white active:opacity-70 disabled:opacity-50 dark:bg-[#0A84FF]"
                      >
                        加好友
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* 拉黑确认层（自制 iOS 确认弹窗） */}
      {blockTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="拉黑确认"
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div className="w-[272px] overflow-hidden rounded-[14px] bg-white/95 text-center shadow-xl dark:bg-[#2C2C2E]/95">
            <div className="px-4 py-5">
              <p className="text-[15px] font-semibold text-neutral-900 dark:text-neutral-50">拉黑「{blockTarget.nickname}」？</p>
              <p className="mt-1.5 text-[12px] leading-snug text-neutral-500 dark:text-neutral-400">
                拉黑后对方无法给你发消息、发申请，可在黑名单中解除
              </p>
            </div>
            <div className="h-px bg-black/10 dark:bg-white/10" />
            <button
              type="button"
              onClick={() => void doBlock()}
              className="w-full py-3 text-[16px] text-[#FF3B30] active:bg-black/5 dark:text-[#FF453A] dark:active:bg-white/10"
            >
              拉黑
            </button>
            <div className="h-px bg-black/10 dark:bg-white/10" />
            <button
              type="button"
              onClick={() => setBlockTarget(null)}
              className="w-full py-3 text-[16px] font-medium text-[#007AFF] active:bg-black/5 dark:text-[#0A84FF] dark:active:bg-white/10"
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
