'use client';

/**
 * 聊天界面锁定横幅（v6.6 chat-lock）——三端聊天页（信息/微信/QQ）共用。
 *
 * 机主被 TA 锁在聊天里时，聊天页顶部显示一条锁定状态条：
 * - 锁定者 + 锁定宣言（TA 的 message，兜底默认文案）；
 * - 解锁进度（已回复 X/N 条）+ 兜底倒计时（mm:ss）；
 * - 已被拦下的溜走次数（有才显示）。
 * useSyncExternalStore 订阅 chat-lock 版本（engage/回复/尝试/解锁即时刷新）；
 * 每秒 tick 驱动倒计时重渲染。无锁返回 null（零渲染成本）。
 */

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Lock, HeartHandshake } from 'lucide-react';
import { chatLockStatus, chatLockRemainSec, subscribeChatLock, getChatLockVersion, type ChatLockApp } from '@/lib/ios/chat-lock';

function fmt(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function ChatLockBanner({ app, contactId }: { app: ChatLockApp; contactId: string }) {
  const version = useSyncExternalStore(subscribeChatLock, getChatLockVersion);
  const [tick, setTick] = useState(0);
  const status = chatLockStatus(app, contactId);
  const remain = chatLockRemainSec();
  void version;

  useEffect(() => {
    if (!status) return;
    const t = setInterval(() => setTick((x) => x + 1), 1_000);
    return () => clearInterval(t);
  }, [status?.active]);
  void tick;

  if (!status || !remain) return null;
  const remainReply = Math.max(0, status.requireReplies - status.replies);
  return (
    <div
      className="flex items-center gap-2 border-b border-orange-200/60 bg-orange-50/90 px-3 py-1.5 text-[11px] text-orange-700 dark:border-orange-900/50 dark:bg-orange-950/40 dark:text-orange-300"
      role="status"
      aria-label="聊天界面被锁定"
    >
      <Lock className="h-3 w-3 shrink-0 animate-pulse" aria-hidden />
      <span className="truncate">
        {status.charName}把你锁在聊天里
        {status.message ? `：${status.message}` : ''}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5 font-medium">
        {remainReply > 0 ? (
          <span>
            再聊 {remainReply} 条放你走
          </span>
        ) : (
          <span className="inline-flex items-center gap-0.5">
            <HeartHandshake className="h-3 w-3" aria-hidden />
            聊够了
          </span>
        )}
        <span className="tabular-nums opacity-80">{fmt(remain)}</span>
        {status.attempts > 0 && <span className="opacity-80">（溜走被拦 {status.attempts} 次）</span>}
      </span>
    </div>
  );
}
