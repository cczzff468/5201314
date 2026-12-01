'use client';

/**
 * AI 浏览器悬浮球（屏幕右侧入口，PhoneShell 壳层 z-57）。
 *
 * v2.5.14（机主令「悬浮球美化成液体玻璃风 + 生命周期根修」）：
 * - 生命周期根修（旧 Bug：关掉浏览器后悬浮球永远留在屏幕上点不掉）：
 *   · 球 = 浏览器的「折叠态」——仅 ballOpen 时渲染（窗口打开或最小化时）；
 *     点窗口 X 关闭浏览器 = 球同步退场（closePanel 内联清理，见 ai-browser-store）；
 *   · 球自身退出：长按球（~450ms 未拖动）= 关闭浏览器并隐藏球（dismissBall）；
 *   · 点击语义：窗口开着 → 点球 = 最小化（收起窗口、球保留）；窗口收着 → 点球 = 恢复
 *     （openPanel，恢复上次看的页面——store 持久化）；
 *   · 路由/App 切换强制清理：切到其它 App / 回桌面 / 锁屏 / 熄屏时球自动隐藏
 *     （不能在别的页面乱飘）——AI 再唤起（openPanel）时球随窗口重新出现。
 * - 视觉：液体玻璃风——半透玻璃体 + backdrop-blur + 饱和度提升 + 顶部镜面高光 +
 *   内侧发丝描边 + 底部折射光晕 + 轻微色散（蓝/暖双色 rim）；窗口开着时变暗色指示态。
 * - 拖动：沿右侧上下拖动换位置（localStorage 记忆）。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Compass, Minus } from 'lucide-react';
import { useUI } from '@/lib/ios/store';
import { useAIBrowser, loadBallPos, saveBallPos, type BallPos } from '@/lib/ios/ai-browser-store';

const BALL_SIZE = 46;
const EDGE_RIGHT = 3;
/** 长按退出阈值（ms）：按住不动超过此时长 = 关闭浏览器并隐藏球 */
const LONGPRESS_MS = 450;

export default function AIBrowserBall() {
  const open = useAIBrowser((s) => s.open);
  const ballOpen = useAIBrowser((s) => s.ballOpen);
  const openPanel = useAIBrowser((s) => s.openPanel);
  const minimizePanel = useAIBrowser((s) => s.minimizePanel);
  const dismissBall = useAIBrowser((s) => s.dismissBall);

  const [pos, setPos] = useState<BallPos>({ y: 0.42 }); // 归一化 y（0=顶 1=底），默认偏上便于够到
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef<{ y: number; ballY: number } | null>(null);
  const moved = useRef(false);
  /** 长按计时器（长按 = 退出浏览器 + 隐藏球） */
  const lpTimer = useRef<number>(0);
  /** 长按已触发标记（触发后松手不再当作点击/拖动收尾） */
  const lpFired = useRef(false);

  // 位置持久化恢复（localStorage；损坏/缺省回 0.42）
  useEffect(() => {
    const saved = loadBallPos();
    if (saved) setPos(saved);
  }, []);

  /** 路由/App 层级切换强制清理（机主令三：切出浏览器/回桌面/锁屏 → 球自动隐藏）：
   *  activeApp 变化（进任何 App / 回桌面）或锁屏/熄屏时，开着的小窗与球一并退场。
   *  用「上一值」对比而非订阅集合：AI 在聊天 App 内唤起浏览器（activeApp 不变）不受影响，
   *  用户切走（wx→qq / wx→桌面 / 桌面→任何 App）才触发。 */
  const activeApp = useUI((s) => s.activeApp);
  const locked = useUI((s) => s.locked);
  const screenOff = useUI((s) => s.screenOff);
  const navRef = useRef<{ app: unknown; locked: boolean; off: boolean } | null>(null);
  useEffect(() => {
    const prev = navRef.current;
    navRef.current = { app: activeApp, locked, off: screenOff };
    if (!prev) return; // 挂载首轮不触发
    if ((prev.app !== activeApp || prev.locked !== locked || prev.off !== screenOff) && useAIBrowser.getState().ballOpen) {
      useAIBrowser.getState().dismissBall();
    }
  }, [activeApp, locked, screenOff]);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragStart.current = { y: e.clientY, ballY: pos.y };
    moved.current = false;
    lpFired.current = false;
    setDragging(true);
    // 长按退出：按住不动 ~450ms → 关闭浏览器并隐藏球
    window.clearTimeout(lpTimer.current);
    lpTimer.current = window.setTimeout(() => {
      if (moved.current) return;
      lpFired.current = true;
      try {
        navigator.vibrate?.(10);
      } catch {
        /* 震动不可用 */
      }
      useAIBrowser.getState().dismissBall();
    }, LONGPRESS_MS);
  }, [pos.y]);

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragStart.current) return;
    const dy = e.clientY - dragStart.current.y;
    if (Math.abs(dy) > 4) {
      moved.current = true; // 超过 4px 视为拖动（点击/长按不误判）
      window.clearTimeout(lpTimer.current); // 拖动取消长按
    }
    if (!moved.current) return;
    const shell = (e.currentTarget.closest('[data-phone-shell]') as HTMLElement | null) ?? document.body;
    const maxY = shell.clientHeight - BALL_SIZE - 60; // 底部 Home 指示条上方
    const nextY = Math.min(Math.max(dragStart.current.ballY * shell.clientHeight + dy, 60), maxY) / shell.clientHeight;
    setPos({ y: nextY });
  }, []);

  const onPointerUp = useCallback(() => {
    window.clearTimeout(lpTimer.current);
    setDragging(false);
    const wasDrag = moved.current;
    const wasLongPress = lpFired.current;
    dragStart.current = null;
    moved.current = false;
    if (wasLongPress) return; // 长按已退出：本次手势不再有其它动作
    if (wasDrag) {
      saveBallPos(pos);
      return;
    }
    // 点击：窗口开着 = 收起（最小化、球保留）；窗口收着 = 恢复上次看的页面
    const st = useAIBrowser.getState();
    if (st.open) st.minimizePanel();
    else st.openPanel({ origin: 'ball' });
  }, [pos]);

  // 挂载组件即卸载长按计时器（防泄漏）
  useEffect(() => () => window.clearTimeout(lpTimer.current), []);

  // 出现时机：仅 ballOpen（窗口开着或最小化中）——关掉浏览器球随之从 DOM 移除
  if (!ballOpen) return null;

  return (
    <button
      type="button"
      data-testid="ai-browser-ball"
      aria-label={open ? '收起 AI 浏览器小窗（长按关闭）' : '打开 AI 浏览器（继续上次看的网页；长按关闭）'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        window.clearTimeout(lpTimer.current);
        setDragging(false);
        dragStart.current = null;
        moved.current = false;
      }}
      className={`pointer-events-auto absolute z-[57] grid select-none place-items-center rounded-full transition-[opacity,transform,box-shadow] duration-200 active:scale-90 ${
        dragging ? 'scale-110' : 'animate-[aiBallBreath_5s_ease-in-out_infinite]'
      }`}
      style={{
        right: EDGE_RIGHT,
        top: `calc(${pos.y * 100}% - ${BALL_SIZE / 2}px)`,
        width: BALL_SIZE,
        height: BALL_SIZE,
        opacity: open ? 0.85 : 1,
        /* 液体玻璃体（v2.5.14 机主令「悬浮球美化成液体玻璃风格」）：
           半透玻璃底 + backdrop-blur + 饱和度提升；窗口开着时变暗色指示态（点球即收起） */
        background: open
          ? 'linear-gradient(160deg, rgba(28,32,44,0.66), rgba(16,20,30,0.72))'
          : 'linear-gradient(160deg, rgba(255,255,255,0.34) 0%, rgba(214,232,255,0.20) 38%, rgba(120,170,255,0.16) 62%, rgba(255,255,255,0.26) 100%)',
        backdropFilter: 'blur(14px) saturate(180%)',
        WebkitBackdropFilter: 'blur(14px) saturate(180%)',
        /* 玻璃边缘三层：外圈发丝亮边 + 内侧上亮下暗（液体厚边）+ 外投影 */
        boxShadow: open
          ? 'inset 0 0 0 0.5px rgba(255,255,255,0.22), inset 0 1px 1px rgba(255,255,255,0.18), 0 6px 18px rgba(0,0,0,0.38)'
          : 'inset 0 0 0 0.8px rgba(255,255,255,0.45), inset 0 1.5px 1px rgba(255,255,255,0.75), inset 0 -2px 3px rgba(60,110,200,0.20), 0 6px 20px rgba(30,80,190,0.30)',
      }}
    >
      {/* 顶部镜面高光（液体玻璃的「湿润感」：左上弧形反光） */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-[3px] overflow-hidden rounded-full"
        style={{
          background:
            'radial-gradient(120% 90% at 28% 12%, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.10) 34%, rgba(255,255,255,0) 62%)',
        }}
      />
      {/* 底部折射光晕（透过玻璃体的环境光汇聚） */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-[3px] rounded-full"
        style={{
          background:
            'radial-gradient(90% 70% at 62% 96%, rgba(150,200,255,0.38) 0%, rgba(150,200,255,0) 55%)',
        }}
      />
      {/* 图标：窗口开着 = 收起指示（Minus，点球即收）；窗口收着 = Compass 罗盘 */}
      {open ? (
        <Minus className="relative h-[18px] w-[18px] text-white/90 drop-shadow-[0_1px_3px_rgba(0,0,0,0.35)]" strokeWidth={2.6} aria-hidden="true" />
      ) : (
        <Compass
          className="relative h-[22px] w-[22px] text-white drop-shadow-[0_1px_3px_rgba(20,60,140,0.45)]"
          strokeWidth={2}
          aria-hidden="true"
          style={{ color: 'rgba(255,255,255,0.95)', filter: 'drop-shadow(0 0 6px rgba(120,180,255,0.55))' }}
        />
      )}
      <style>{`@keyframes aiBallBreath { 0%,100% { box-shadow: inset 0 0 0 0.8px rgba(255,255,255,0.45), inset 0 1.5px 1px rgba(255,255,255,0.75), inset 0 -2px 3px rgba(60,110,200,0.20), 0 6px 20px rgba(30,80,190,0.30); } 50% { box-shadow: inset 0 0 0 0.8px rgba(255,255,255,0.55), inset 0 1.5px 1px rgba(255,255,255,0.85), inset 0 -2px 3px rgba(60,110,200,0.26), 0 6px 28px rgba(30,80,190,0.48); } }`}</style>
    </button>
  );
}
