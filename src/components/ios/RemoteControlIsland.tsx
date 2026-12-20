'use client';

/**
 * 反向查手机·远程操控灵动岛（v4.9.104 机主令「让他查手机的时候灵动岛要有一个弹窗，
 * 显示xx正在远程操控…，显示头像，点击灵动岛弹窗显示灵动岛大窗，可以夺回手机，
 * 我可以随时夺回手机使用权」）：
 *
 * 机主（TA）远程操控凡凡手机期间灵动岛原位常驻（参考机主提供的真机截图）：
 * - 小窗：黑色胶囊（TA 头像 + 「{TA} 正在远程操控…」+ 绿点），z-[82]，操控全程常驻；
 * - 点击小窗 → 弹簧展开大窗（348px，同美团/音乐岛 EXPANDED 口径）：
 *   大头像 + 「{TA}正在远程操控你的手机」+ 实时「正在做什么」（绿点 + 动作文案）+
 *   已操控 mm:ss + 最近动作清单 + 「夺回手机」红色大按钮（#FF3B30，随时夺回）；
 * - 大窗 8s 无操作自动收回小窗；点捕获层收起（不结束操控）；
 * - 操控期间凡凡的手指被「夺走」：App 之上有一层透明拦截（z-[42]，仅低于锁屏/岛）——
 *   点屏幕任意处 = 展开岛大窗（想抢回手机，先看 TA 翻到哪了）；
 * - 来电响铃/通知卡展示期间岛让位隐身（z-94/z-93 在上；操控不打断，岛稍后回来）。
 */

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, type Transition } from 'framer-motion';
import { HandMetal, Volume2, Type } from 'lucide-react';
import { useReversePeek, useReverseCommentVoice } from '@/lib/ios/reverse-peek';
import { useRemoteIslandFlag } from '@/lib/ios/remote-island-flag';
import { useUI } from '@/lib/ios/store';
import { useIncomingCall } from '@/lib/ios/incoming-call';
import { useIslandNotify } from '@/lib/ios/island-notify';
import { ISLAND_TOP } from '@/lib/ios/island-stack';

const SPRING: Transition = { type: 'spring', stiffness: 380, damping: 32, mass: 0.9 };
/** 小窗胶囊几何（比静态岛 118px 宽：要装下头像+文案+绿点） */
const PILL = { width: 216, height: 33, borderRadius: 16.5 };
/** 大窗几何（美团/音乐岛同口径 348px） */
const EXPANDED = { width: 348, borderRadius: 26 };
/** 大窗无操作自动收回（防长时间挡内容；夺回按钮一直在小窗正下方大窗里） */
const AUTO_COLLAPSE_MS = 8_000;

/** mm:ss */
function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const ss = s % 60;
  return `${m}:${String(ss).padStart(2, '0')}`;
}

/** 绿点（连接中呼吸；截同款） */
function GreenDot({ size = 8 }: { size?: number }) {
  return (
    <motion.span
      className="rounded-full bg-[#34C759] shadow-[0_0_6px_rgba(52,199,89,0.8)]"
      style={{ width: size, height: size }}
      initial={false}
      animate={{ scale: [1, 1.35, 1], opacity: [1, 0.75, 1] }}
      transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
      aria-hidden="true"
    />
  );
}

export default function RemoteControlIsland() {
  const phase = useReversePeek((s) => s.phase);
  const session = useReversePeek((s) => s.session);
  const takeBack = useReversePeek((s) => s.takeBack);
  const screenOff = useUI((s) => s.screenOff);
  const incoming = useIncomingCall((s) => s.call);
  const notifyShowing = useIslandNotify((s) => s.current !== null);

  const controlling = phase === 'controlling' && !!session;
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(Date.now());
  const autoTimer = useRef<number | null>(null);
  // v4.9.106 点评朗读档（机主令「用户可以选择朗读或者文字」）：朗读=TA 边操控边出声，文字=只弹气泡
  const voiceOn = useReverseCommentVoice((s) => s.voice);
  const setVoice = useReverseCommentVoice((s) => s.set);

  // 岛可见性上报（StatusBar 让位：信号+WiFi 图标隐藏，同美团岛口径）
  const visible = controlling && !screenOff && !incoming && !notifyShowing;
  useEffect(() => {
    useRemoteIslandFlag.getState().setVisible(visible);
    return () => useRemoteIslandFlag.getState().setVisible(false);
  }, [visible]);
  useEffect(() => {
    if (useRemoteIslandFlag.getState().visible !== visible) useRemoteIslandFlag.getState().setVisible(visible);
  }, [visible]);

  // 操控结束/夺回后收起大窗
  useEffect(() => {
    if (!controlling) setExpanded(false);
  }, [controlling]);

  // 秒级刷新（操控时长）
  useEffect(() => {
    if (!visible) return undefined;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [visible]);

  // 大窗 8s 无操作自动收回
  useEffect(() => {
    if (!expanded) {
      if (autoTimer.current !== null) window.clearTimeout(autoTimer.current);
      autoTimer.current = null;
      return undefined;
    }
    autoTimer.current = window.setTimeout(() => setExpanded(false), AUTO_COLLAPSE_MS);
    return () => {
      if (autoTimer.current !== null) window.clearTimeout(autoTimer.current);
      autoTimer.current = null;
    };
  }, [expanded, session?.doing]);

  if (!session) return null;

  const name = session.name;
  const durSec = (now - session.startedAt) / 1000;
  const logs = session.logs.slice(-3);
  const expandNow = (): void => setExpanded(true);

  return (
    <>
      {/* 操控拦截层：凡凡的手被「借走」——点屏幕任意处 = 展开岛大窗（引导夺回入口）。
          z-[42]：高于 App 窗口 z-40；低于锁屏 z-65 / 岛 z-82（岛与锁屏照常可点） */}
      {visible && (
        <div
          className="absolute inset-0 z-[42]"
          aria-hidden="true"
          data-testid="rp-block-layer"
          onClick={expandNow}
        />
      )}

      {/* 大窗捕获层：点别处收大窗（不结束操控）。必须放 transform 父之外——
          CSS transform 会让后代的 fixed 退化为相对父定位（父=岛胶囊尺寸，点不到屏幕其余区域） */}
      {visible && expanded && (
        <div
          className="fixed inset-0 z-[81]"
          aria-hidden="true"
          onClick={() => setExpanded(false)}
        />
      )}

      <AnimatePresence>
        {visible ? (
          <motion.div
            key="remote-island"
            className="pointer-events-none absolute left-1/2 z-[82]"
            style={{ top: ISLAND_TOP, x: '-50%' }}
            initial={false}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.72, opacity: 0, transition: { duration: 0.18 } }}
            transition={SPRING}
          >
            {/* ---------------- 岛胶囊本体（小窗/大窗形态切换；展开态的捕获层在本组件顶层） ---------------- */}
            <motion.div
              role="button"
              tabIndex={0}
              aria-label={`${name}正在远程操控你的手机${session.doing ? `，正在${session.doing}` : ''}，点按查看详情，可随时夺回手机`}
              data-testid="remote-island"
              onClick={() => (expanded ? setExpanded(false) : expandNow())}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setExpanded((v) => !v);
                }
              }}
              initial={false}
              animate={{
                width: expanded ? EXPANDED.width : PILL.width,
                height: expanded ? 'auto' : PILL.height,
                borderRadius: expanded ? EXPANDED.borderRadius : PILL.borderRadius,
              }}
              transition={SPRING}
              className="pointer-events-auto relative cursor-pointer overflow-hidden bg-black text-white shadow-[0_10px_30px_-8px_rgba(0,0,0,0.5)]"
              style={{ height: expanded ? undefined : PILL.height }}
            >
                {/* ---------------- 小窗（胶囊） ---------------- */}
              <motion.div
                initial={false}
                animate={{ opacity: expanded ? 0 : 1 }}
                transition={{ duration: 0.14 }}
                className="absolute inset-0 flex items-center gap-2 px-2.5"
                style={{ pointerEvents: expanded ? 'none' : undefined }}
              >
                {/* TA 头像（25px 圆；无头像回落首字符） */}
                <span className="h-[25px] w-[25px] shrink-0 overflow-hidden rounded-full ring-1 ring-white/20">
                  {session.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element -- 本地联系人头像，无 next/image 优化收益
                    <img src={session.avatar} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#FF9F0A] to-[#FF6B22] text-[11px] font-semibold">
                      {name.slice(0, 1)}
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-[12px] font-medium tracking-wide text-white/95">
                  {name} 正在远程操控…
                </span>
                <span className="flex w-3 shrink-0 justify-center">
                  <GreenDot />
                </span>
              </motion.div>

              {/* ---------------- 大窗 ---------------- */}
              <motion.div
                initial={false}
                animate={{ opacity: expanded ? 1 : 0 }}
                transition={{ duration: 0.16 }}
                className={expanded ? 'block px-4 pb-4 pt-3.5' : 'hidden'}
                style={{ pointerEvents: expanded ? undefined : 'none' }}
              >
                <div className="flex items-center gap-3">
                  <span className="h-11 w-11 shrink-0 overflow-hidden rounded-full ring-2 ring-white/15">
                    {session.avatar ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 本地联系人头像
                      <img src={session.avatar} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#FF9F0A] to-[#FF6B22] text-[18px] font-semibold">
                        {name.slice(0, 1)}
                      </span>
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold leading-5">{name}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[12px] text-white/60">
                      <GreenDot />
                      正在远程操控你的手机 · {fmtDur(durSec)}
                    </p>
                  </div>
                </div>

                {/* 实时「正在做什么」 */}
                {session.doing ? (
                  <div
                    className="mt-3 rounded-[12px] bg-white/[0.08] px-3 py-2.5"
                    data-testid="remote-island-doing"
                  >
                    <p className="text-[10.5px] font-medium uppercase tracking-wider text-white/45">正在</p>
                    <p className="mt-0.5 text-[13.5px] font-medium leading-5 text-white/95">{session.doing}</p>
                  </div>
                ) : null}

                {/* 最近动作清单 */}
                {logs.length > 0 ? (
                  <div className="mt-2.5 space-y-1" data-testid="remote-island-logs">
                    {logs.map((l, i) => (
                      <p key={i} className="flex items-center gap-1.5 text-[11.5px] leading-4.5 text-white/55">
                        <span className="h-[3px] w-[3px] shrink-0 rounded-full bg-white/40" aria-hidden="true" />
                        <span className="min-w-0 truncate">{l}</span>
                      </p>
                    ))}
                  </div>
                ) : null}

                {/* v4.9.106 点评方式切换（朗读/文字）：点击不冒泡（不收大窗不夺回） */}
                <div className="mt-2.5 flex items-center justify-between px-0.5" data-testid="remote-island-voice-row">
                  <span className="flex items-center gap-1.5 text-[11.5px] text-white/55">
                    <Volume2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    TA 的点评
                  </span>
                  <div className="flex overflow-hidden rounded-full bg-white/[0.12] p-0.5">
                    <button
                      type="button"
                      aria-pressed={voiceOn}
                      aria-label="点评用语音朗读"
                      data-testid="remote-island-voice-on"
                      onClick={(e) => {
                        e.stopPropagation();
                        setVoice(true);
                      }}
                      className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                        voiceOn ? 'bg-white text-black' : 'text-white/60'
                      }`}
                    >
                      <Volume2 className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                      朗读
                    </button>
                    <button
                      type="button"
                      aria-pressed={!voiceOn}
                      aria-label="点评只弹文字"
                      data-testid="remote-island-voice-off"
                      onClick={(e) => {
                        e.stopPropagation();
                        setVoice(false);
                      }}
                      className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                        !voiceOn ? 'bg-white text-black' : 'text-white/60'
                      }`}
                    >
                      <Type className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                      文字
                    </button>
                  </div>
                </div>

                {/* 夺回手机（随时；红色挂断同款 #FF3B30） */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    takeBack();
                  }}
                  aria-label="夺回手机"
                  data-testid="remote-island-takeback"
                  className="mt-3.5 flex h-10 w-full items-center justify-center gap-2 rounded-full bg-[#FF3B30] text-[14px] font-semibold text-white shadow-[0_6px_18px_rgba(255,59,48,0.4)] transition-transform active:scale-[0.97]"
                >
                  <HandMetal className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                  夺回手机
                </button>
              </motion.div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
