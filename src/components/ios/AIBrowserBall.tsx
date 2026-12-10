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
import { useUI } from '@/lib/ios/store';
import { useAIBrowser, loadBallPos, saveBallPos, type BallPos } from '@/lib/ios/ai-browser-store';
// v4.9.7 悬浮球唯一形象：DeepSeek娘·小鲸鲸全身皮肤；v4.9.8 桌宠化
// （本球长按仍是「关闭浏览器」，不接摸头；点按/双击/甩动照常）
import { useBallPet, BallSkinLayer } from './FloatBallSkin';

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

  // v4.9.8 小鲸鲸桌宠：长按保留「关闭浏览器」语义不接摸头；点按随机动作/双击翻滚/甩动检测
  const { face: ballFace, action: ballAction, onPointerDown: petDown, onPointerUp: petUp, onDragMove: petDragMove, onDragEnd: petDragEnd } =
    useBallPet({ longPress: false });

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
    petDown(e);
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
  }, [pos.y, petDown]);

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
    petDragMove({ offset: { x: 0, y: dy } });
  }, [petDragMove]);

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    window.clearTimeout(lpTimer.current);
    setDragging(false);
    const wasDrag = moved.current;
    const wasLongPress = lpFired.current;
    dragStart.current = null;
    moved.current = false;
    if (wasDrag) {
      petDragEnd();
      petUp(false, e);
      saveBallPos(pos);
      return;
    }
    if (wasLongPress) {
      petUp(false, e);
      return; // 长按已退出：本次手势不再有其它动作
    }
    // 点击：窗口开着 = 收起（最小化、球保留）；窗口收着 = 恢复上次看的页面
    // v4.9.8 小鲸鲸：点按/双击先做动作，演完再开/收窗
    const toggleBrowser = () => {
      const st = useAIBrowser.getState();
      if (st.open) st.minimizePanel();
      else st.openPanel({ origin: 'ball' });
    };
    if (petUp(true, e)) window.setTimeout(toggleBrowser, 540);
  }, [pos, petUp, petDragEnd]);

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
      className={`pointer-events-auto absolute z-[57] grid select-none place-items-center rounded-full transition-[opacity,transform] duration-200 active:scale-90 ${
        dragging ? 'scale-110' : ''
      }`}
      style={{
        right: EDGE_RIGHT,
        top: `calc(${pos.y * 100}% - ${BALL_SIZE / 2}px)`,
        width: BALL_SIZE,
        height: BALL_SIZE,
        opacity: open ? 0.85 : 1,
        /* v4.9.7 小鲸鲸全身皮肤常驻：玻璃视觉整颗透明（全身小人接管，皮肤层自带加载兜底） */
        background: 'transparent',
        backdropFilter: 'none',
        WebkitBackdropFilter: 'none',
        boxShadow: 'none',
      }}
    >
      {/* v4.9.8 小鲸鲸桌宠：全局状态 + 本球点按动作（长按仍是关闭浏览器） */}
      <BallSkinLayer face={ballFace} action={ballAction} ballSize={BALL_SIZE} />
    </button>
  );
}
