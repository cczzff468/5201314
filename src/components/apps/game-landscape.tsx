'use client';

/**
 * 游戏横屏舞台（v4.9.47 斗地主/跳一跳 横屏化）：
 * 「主动横向屏」三层实现：
 * 1) 真机优先——进入游戏时尝试 requestFullscreen + screen.orientation.lock('landscape')
 *    （Android WebView/Chrome 支持；成功后窗口本身变横屏，舞台按普通横屏布局渲染）；
 * 2) 兜底必达——窗口仍是竖屏时，舞台用 CSS rotate(90deg) 旋转 90° 铺满整个手机屏
 *    （等价「内容主动横过来」，任何浏览器都生效，iOS Safari 也不例外）；
 * 3) 自适应——监听 resize/orientationchange，真横屏时自动切回普通布局（不会双重旋转）。
 * 退出游戏时解锁方向 + 退出全屏，恢复竖屏。
 * 舞台内容按「横屏坐标」写（左侧 ~44px 让位手机状态栏），指针事件由浏览器自动映射。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Smartphone } from 'lucide-react';

/** 是否处于带手机壳的桌面展示模式（sm: 断点以上是 390px 画框） */
function isFramedDesktop(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 640px)').matches;
}

/** 真机方向锁定（尽力而为；失败静默走 CSS 旋转兜底） */
export async function tryLandscapeLock(): Promise<void> {
  if (typeof window === 'undefined' || isFramedDesktop()) return;
  try {
    const el = document.documentElement as HTMLElement & {
      requestFullscreen?: () => Promise<void>;
      webkitRequestFullscreen?: () => Promise<void>;
    };
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) await el.requestFullscreen().catch(() => undefined);
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen().catch(() => undefined);
    }
    const so = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void };
    if (so?.lock) await so.lock('landscape').catch(() => undefined);
  } catch {
    /* WebView 拒绝全屏/锁方向都正常，走 CSS 旋转 */
  }
}

/** 解锁方向 + 退出全屏（恢复竖屏） */
export async function releaseLandscapeLock(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const so = screen.orientation as ScreenOrientation & { unlock?: () => void };
    so?.unlock?.();
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
  } catch {
    /* 忽略 */
  }
}

/**
 * 横屏舞台：children 按横屏（宽 > 高）排版；竖屏窗口时整体旋转 90° 铺满。
 * 右上角短暂显示「已切换横屏」提示后淡出。
 */
export function LandscapeStage({ children, hint = '已切换横屏对局' }: { children: ReactNode; hint?: string }) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [realLandscape, setRealLandscape] = useState(false);
  const [showHint, setShowHint] = useState(true);

  // 测量容器 + 监听窗口方向（真横屏 → 不旋转）
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = (): void => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.round(r.width), h: Math.round(r.height) });
      setRealLandscape(window.innerWidth > window.innerHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, []);

  // 横屏提示 3s 后消失
  useEffect(() => {
    const t = window.setTimeout(() => setShowHint(false), 3000);
    return () => window.clearTimeout(t);
  }, []);

  const rotate = !!size && !realLandscape && size.h > size.w;
  // 旋转几何：舞台尺寸 = 容器宽高互换；绕中心顺时针转 90° 后恰好铺满容器
  const stageStyle: React.CSSProperties = rotate && size
    ? {
        position: 'absolute',
        width: size.h,
        height: size.w,
        left: (size.w - size.h) / 2,
        top: (size.h - size.w) / 2,
        transform: 'rotate(90deg)',
        transformOrigin: 'center center',
      }
    : { position: 'absolute', inset: 0 };

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden bg-black">
      {size && (
        <div style={stageStyle} className="overflow-hidden">
          {children}
          {/* 横屏提示（沿舞台顶部居中，自动淡出） */}
          <div
            className={`pointer-events-none absolute left-1/2 top-3 z-[60] -translate-x-1/2 transition-opacity duration-700 ${showHint ? 'opacity-100' : 'opacity-0'}`}
          >
            <span className="flex items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-3 py-1.5 text-[11px] font-medium text-white backdrop-blur">
              <Smartphone className="h-3.5 w-3.5 -rotate-90" /> {hint}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
