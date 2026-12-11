'use client';

/**
 * v4.9.40 通话中灵动岛胶囊（机主令「把 APP 来电等连接到系统灵动岛」的接通后半程）：
 *
 * 真实 iOS 语义——接通后离开通话界面（回主屏/切别的 App），灵动岛原位显示绿色声纹 +
 * 通话时长胶囊，点胶囊回到通话界面。覆盖三类通话：
 * · 电话 App 通话（useUI.callActive）→ 点击切回电话 App；
 * · AI 微信/QQ 通话（useGlobalCall 引擎 active 且非全屏）→ expand() 回全屏通话页；
 * · 联机真人 1v1（useOnlineCall active 且在小窗态）→ setPip(false) 回全屏通话页。
 *
 * v4.9.41 胶囊内置「挂断」快捷钮（机主令「现在点击只回通话页，挂断要去通话页里点」）：
 * 胶囊尾部红色小圆钮直挂，无需先进通话页。三类通话各自接真实收尾路径：
 * · 联机 1v1 → hangup()（向对端发 end，双端同收尾）；
 * · AI 通话 → engine.finishByReplacement()（三态映射：接通中=hangup 正常结束，幂等）；
 * · 电话 App → setCallActive(false)（CallScreen 卸载守卫走与「通话页点挂断」完全相同的收尾：
 *   通话卡片 + AI 续聊 + 记忆总结 + 对话存档）。胶囊主体点击仍回通话页。
 *
 * 响铃阶段不显示（IncomingCallLayer 的来电横幅 z-94 已占岛）；群语音恒全屏无最小化态，不适用。
 * 层级 z-[81]（与音乐岛同层）：来电横幅 z-94/通知卡 z-93 都能盖住它；
 * 音乐岛可见时（边听歌边打电话）让位到堆叠下一槽位，互不遮挡。
 */

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, type Transition } from 'framer-motion';
import { PhoneOff } from 'lucide-react';
import { useUI } from '@/lib/ios/store';
import { useMusic } from '@/lib/ios/music-store';
import { useGlobalCall } from '@/lib/ios/global-call';
import { useOnlineCall } from '@/lib/online/call';
import { ISLAND_TOP, islandNextSlotTop, useIslandStack } from '@/lib/ios/island-stack';

const SPRING: Transition = { type: 'spring', stiffness: 380, damping: 30, mass: 0.9 };

/** mm:ss（超一小时显示 h:mm:ss） */
function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const two = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(ss)}` : `${two(m)}:${two(ss)}`;
}

/** 绿色声纹（三条律动竖条；接通呼吸感，通话暂停/静音时静止） */
function Waveform({ active }: { active: boolean }) {
  const bars = [
    { h: 10, dur: 1.1, delay: 0 },
    { h: 14, dur: 0.8, delay: 0.12 },
    { h: 8, dur: 1.3, delay: 0.24 },
  ];
  return (
    <span className="flex h-[18px] items-center gap-[2.5px]" aria-hidden="true">
      {bars.map((b, i) => (
        <motion.span
          key={i}
          className="w-[2.5px] rounded-full bg-[#30D158]"
          style={{ height: b.h }}
          initial={false}
          animate={
            active
              ? { scaleY: [0.35, 1, 0.55, 0.9, 0.35] }
              : { scaleY: 0.45 }
          }
          transition={
            active
              ? { duration: b.dur, repeat: Infinity, ease: 'easeInOut', delay: b.delay }
              : { duration: 0.25 }
          }
        />
      ))}
    </span>
  );
}

export default function InCallIsland() {
  const screenOff = useUI((s) => s.screenOff);
  const callActive = useUI((s) => s.callActive);
  // AI 微信/QQ 通话：引擎接通且通话页不在全屏（小窗/隐藏态）时岛内显示时长
  const gSession = useGlobalCall((s) => s.session);
  const gPhase = useGlobalCall((s) => s.enginePhase);
  const gView = useGlobalCall((s) => s.view);
  const gActive = !!gSession && gPhase === 'active' && gView !== 'full';
  // 联机真人 1v1：接通且收成小窗（pip）时岛内显示时长
  const oCall = useOnlineCall((s) => s.call);
  const oPip = useOnlineCall((s) => s.pip);
  const oActive = oCall?.phase === 'active' && !!oPip;

  // 各类通话的接通起点（电话/AI 通话无 startedAt，本地记跳变时刻；联机用快照 startedAt）
  const phoneStartRef = useRef(0);
  useEffect(() => {
    if (callActive && !phoneStartRef.current) phoneStartRef.current = Date.now();
    if (!callActive) phoneStartRef.current = 0;
  }, [callActive]);
  const gStartRef = useRef(0);
  useEffect(() => {
    if (gPhase === 'active' && !gStartRef.current) gStartRef.current = Date.now();
    if (gPhase !== 'active') gStartRef.current = 0;
  }, [gPhase]);
  useEffect(() => {
    if (!gSession) gStartRef.current = 0;
  }, [gSession]);

  const showing = callActive || gActive || oActive;
  // 秒级刷新时长（显示中才计时）
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!showing) return undefined;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [showing]);

  // 音乐岛可见时让位到堆叠下一槽位（边听歌边打电话）；否则占灵动岛原位
  const musicIslandVisible = useMusic((s) => s.islandVisible);
  const stackOrder = useIslandStack((s) => s.order);
  const stackHeights = useIslandStack((s) => s.heights);
  const top = musicIslandVisible ? islandNextSlotTop(stackOrder, stackHeights) : ISLAND_TOP;

  if (screenOff) return null;

  // 联机通话优先（时长用服务端 startedAt 精确）；其次 AI 通话；最后电话 App 通话
  const startedAt = oActive ? oCall?.startedAt ?? now : gActive ? gStartRef.current || now : phoneStartRef.current || now;
  const durSec = (now - startedAt) / 1000;

  const backToCall = (): void => {
    if (oActive) {
      useOnlineCall.getState().setPip(false);
      return;
    }
    if (gActive) {
      useGlobalCall.getState().expand();
      return;
    }
    useUI.getState().switchToApp('phone');
  };

  /** 胶囊内直挂（不动通话页）：三类通话各自接真实收尾路径，见文件头注释 */
  const hangupNow = (): void => {
    if (oActive) {
      useOnlineCall.getState().hangup();
      return;
    }
    if (gActive) {
      // finishByReplacement 按当前阶段三态映射（接通中=hangup），与通话页挂断钮同一收尾，幂等
      useGlobalCall.getState().engine?.finishByReplacement();
      return;
    }
    // 电话 App：关 callActive → CallScreen 卸载守卫自动走「用户点挂断」同款完整收尾
    useUI.getState().setCallActive(false);
  };

  return (
    <AnimatePresence>
      {showing ? (
        <motion.div
          key="incall-island"
          initial={{ scale: 0.72, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.72, opacity: 0, transition: { duration: 0.18 } }}
          transition={SPRING}
          onClick={backToCall}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              backToCall();
            }
          }}
          aria-label={`通话中 ${fmtDur(durSec)}，点击返回通话，右端按钮挂断`}
          data-testid="incall-island"
          className="pointer-events-auto absolute left-1/2 z-[81] flex cursor-pointer select-none items-center justify-center gap-2.5 overflow-hidden bg-black text-white outline-none"
          style={{ top, x: '-50%', width: 152, height: 33, borderRadius: 16.5 }}
        >
          <Waveform active />
          <span className="text-[12.5px] font-medium leading-none tabular-nums tracking-wide text-white/95">
            {fmtDur(durSec)}
          </span>
          {/* 挂断快捷钮：红色圆钮 + 白色挂断图（与通话页挂断钮同色 #FF3B30）；
              stopPropagation 避免触发胶囊主体的「返回通话」 */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              hangupNow();
            }}
            aria-label="挂断当前通话"
            data-testid="incall-island-hangup"
            className="flex h-[25px] w-[25px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#FF3B30] text-white transition-transform active:scale-90"
          >
            <PhoneOff className="h-3 w-3" strokeWidth={2.4} aria-hidden="true" />
          </button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
