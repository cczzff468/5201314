'use client';

/**
 * 游戏横屏舞台（v4.9.54 横竖屏根修 · 机主令三连反馈）：
 * 旧版进对局时尝试 requestFullscreen + screen.orientation.lock('landscape')——
 * 正是网页「界面反复横向竖向」（锁向请求与系统自动旋转互相打架、resize 风暴）、
 * 「匹配弹窗消失后还要黑屏几秒才进对局」（全屏/锁向过渡动画）、「竖持退出重进
 * 牌桌被挤成一条竖带」的元凶。v4.9.54 整件删除，横屏只靠 CSS 旋转，零系统交互：
 * - 舞台容器（手机壳内容区）恒为竖屏（v4.9.54 PhoneShell 手机横持时竖屏机身
 *   反向旋转铺满视口，不再跟设备变横屏布局）→ 舞台恒旋转 90° 铺满，几何永不抖动；
 * - 桌面宽窗口（细指针、无手机画框）：容器天然横屏 → 直排不旋转；
 * - 指针事件由浏览器按 transform 自动映射（点击/拖选天然跟手）。
 * 舞台内容按「横屏坐标」写，左侧 ~44px 让位手机状态栏。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Smartphone } from 'lucide-react';

/**
 * 横屏舞台：children 按横屏（宽 > 高）排版；竖屏容器时整体旋转 90° 铺满。
 * 右上角短暂显示「已切换横屏」提示后淡出。
 * v4.9.55 根修「手机转横牌桌变黑/跳变」：测量改用 offsetWidth/offsetHeight（本地布局尺寸，
 * 不受祖先 transform 影响）——旧版 getBoundingClientRect 会把 PhoneRotBox 给机身施加的
 * ±90° 旋转算进来（宽高互换），手机一转横舞台误判「容器横屏」撤掉旋转，牌桌被挤坏。
 */
export function LandscapeStage({ children, hint = '已切换横屏对局' }: { children: ReactNode; hint?: string }) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [showHint, setShowHint] = useState(true);

  // 测量容器（只看容器自身宽高比：容器竖屏 → 旋转；容器横屏（桌面宽窗）→ 直排）
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = (): void => {
      // 本地布局尺寸：不受 PhoneRotBox 机身旋转 transform 影响（见文件头注释）
      setSize({ w: el.offsetWidth, h: el.offsetHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // 横屏提示 3s 后消失
  useEffect(() => {
    const t = window.setTimeout(() => setShowHint(false), 3000);
    return () => window.clearTimeout(t);
  }, []);

  // 旋转几何：舞台尺寸 = 容器宽高互换；绕中心顺时针转 90° 后恰好铺满容器（内容永远横屏）
  const rotate = !!size && size.h > size.w;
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
