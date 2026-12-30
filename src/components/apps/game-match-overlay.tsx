'use client';

/**
 * 游戏匹配等待浮层（v4.9.45；v4.9.54 我的头像跟随全局）：
 * 「匹配没反应」根治——点匹配立刻给全屏反馈：
 * - 标题「正在匹配对手…」+ 呼吸动画 + 已等待秒数；
 * - 当前队列人数 / 目标人数；
 * - 倒计时「Xs 后自动补 AI 路人开局」（15s 兜底）；
 * - 取消匹配按钮（server removeFromQueue）；
 * - SSE 'matched' → gameRoom 落地 → 调用方自动关浮层进对局
 *   （v4.9.54 根修后无 fullscreen/orientation 过渡，浮层消失即进牌桌）；
 * - 我的座位头像/名字跟随全局档案（机主令「匹配头像跟随全局」）。
 * v4.9.118 机主令「匹配陌生人可以选择人数」：新增 target=目标人数（含我）——座位示意按
 * 目标人数画空位，文案「凑满 N 人立刻开局」；缺省（跳一跳/斗地主/五子棋等老调用方）= 3。
 * v4.9.119 机主令「只在入队时取一次，后面有人进来不更新」：传 kind 时每 3s 轮询队列人数，
 * 「匹配池已有 N 人」实时跟着涨（取入队时人数与轮询值的较大者，不会回跳）。
 * 跳一跳 / 斗地主 / 五子棋 / 大富翁 / 骗子酒馆 / 你画我猜 / 谁是卧底共用。
 */
import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { onlineApi } from '@/lib/online/api';
import type { MatchSizeKind } from '@/lib/games/game-kinds';

const QUEUE_POLL_MS = 3000;

export function GameMatchOverlay({ gameName, players, startedAt, myAvatar, myName, onCancel, target, kind }: {
  gameName: string;
  /** 当前匹配队列人数（含我）——入队那一刻的值；传 kind 后由轮询实时刷新 */
  players: number;
  /** 进入匹配的时刻（ms） */
  startedAt: number;
  /** 我的头像（跟随全局档案——机主令 v4.9.54） */
  myAvatar?: string;
  /** 我的名字（跟随全局档案——机主令 v4.9.54） */
  myName?: string;
  onCancel: () => void;
  /** v4.9.118 目标人数（含我）：座位示意 + 「凑满 N 人立刻开局」；缺省 3 */
  target?: number;
  /** v4.9.119 游戏种类：传了就每 3s 轮询该档人数的排队人数（实时「匹配池已有 N 人」） */
  kind?: MatchSizeKind;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000 / 4);
    return () => window.clearInterval(id);
  }, []);

  const goal = Math.max(2, Math.round(target ?? 3));
  const [polled, setPolled] = useState(0);
  useEffect(() => {
    if (!kind) return;
    let alive = true;
    const tick = (): void => {
      onlineApi.gameMatchQueues(kind)
        .then((r) => { if (alive) setPolled(Math.max(0, Math.round(Number(r?.queues?.[String(goal)]) || 0))); })
        .catch(() => undefined);
    };
    tick();
    const id = window.setInterval(tick, QUEUE_POLL_MS);
    return () => { alive = false; window.clearInterval(id); };
  }, [kind, goal]);
  const waited = Math.max(0, Math.floor((now - startedAt) / 1000));
  const autoIn = Math.max(0, 15 - waited); // 15s 兜底补 AI
  const dots = '.'.repeat(1 + (waited % 3));
  const queuePlayers = Math.min(goal, Math.max(1, players, polled));
  // 空位示意：最多画 4 个问号（6 人以上收尾用「+N」），小屏不挤
  const slots = goal - 1;
  const shownSlots = Math.min(4, slots);
  const moreSlots = slots - shownSlots;

  return (
    <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/45 backdrop-blur-[2px]">
      <div className="w-[84%] max-w-xs rounded-3xl bg-white p-6 text-center shadow-2xl dark:bg-[#1C1C1E]">
        {/* 呼吸圈（灰白蓝） */}
        <div className="relative mx-auto flex h-20 w-20 items-center justify-center">
          <span className="absolute inset-0 animate-ping rounded-full bg-[#2f6bdf]/20" style={{ animationDuration: '1.6s' }} />
          <span className="absolute inset-2 rounded-full border-[3px] border-[#2f6bdf]/30" />
          <Loader2 className="h-9 w-9 animate-spin text-[#2f6bdf]" />
        </div>

        <div className="mt-4 text-[17px] font-semibold">正在匹配{gameName}对手{dots}</div>
        <div className="mt-1.5 text-[12px] text-neutral-500 dark:text-neutral-400">
          已等待 <span className="tabular-nums font-semibold text-[#2f6bdf]">{waited}</span> 秒
          {queuePlayers > 1 ? ` · 匹配池已有 ${queuePlayers} 人` : ' · 正在全网寻找牌友'}
          {queuePlayers < goal ? `（还差 ${goal - queuePlayers} 人）` : ' · 人齐了！'}
          <span className="ml-1 rounded-full bg-[#2f6bdf]/10 px-2 py-[1px] text-[11px] font-semibold text-[#2f6bdf]">{goal} 人桌</span>
        </div>

        {/* 座位示意（我的头像跟随全局——机主令 v4.9.54；v4.9.118 按目标人数画空位） */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <span className="flex flex-col items-center gap-1">
            <AvatarImg src={myAvatar} name={myName || '我'} size={44} shape="circle" />
            <span className="max-w-[48px] truncate text-[9.5px] font-medium text-neutral-500 dark:text-neutral-400">{myName || '我'}</span>
          </span>
          {Array.from({ length: shownSlots }, (_, i) => (
            <span key={i} className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neutral-300" style={{ animationDelay: `${0.15 * (i + 1)}s` }} />
              <span className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-dashed border-neutral-300 text-[16px] text-neutral-300 dark:border-[#3A3A3C] dark:text-[#3A3A3C]">?</span>
            </span>
          ))}
          {moreSlots > 0 && (
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neutral-300" />
              <span className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-dashed border-neutral-300 text-[12px] font-semibold text-neutral-300 dark:border-[#3A3A3C] dark:text-[#3A3A3C]">+{moreSlots}</span>
            </span>
          )}
        </div>

        <div className="mt-4 rounded-xl bg-neutral-100 px-3 py-2.5 text-left text-[11.5px] leading-relaxed text-neutral-500 dark:bg-[#2C2C2E] dark:text-neutral-400">
          凑满 <span className="font-semibold text-[#2f6bdf]">{goal}</span> 人立刻开局（选同样人数的玩家才会坐到一桌）；{autoIn > 0 ? (
            <>还差人时 <span className="font-semibold text-[#2f6bdf]">{autoIn}s</span> 后自动补 AI 路人开局，不用等。</>
          ) : (
            <>马上自动补 AI 路人开局…</>
          )}
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-full border border-neutral-200 bg-white py-2.5 text-[14px] font-medium text-neutral-600 active:opacity-60 dark:border-[#3A3A3C] dark:bg-transparent dark:text-neutral-300"
        >
          <X className="h-4 w-4" /> 取消匹配
        </button>
        <div className="mt-2 text-[10px] text-neutral-400">匹配成功后立刻进入对局，不用手动操作</div>
      </div>
    </div>
  );
}
