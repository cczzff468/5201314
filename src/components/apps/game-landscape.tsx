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
 *
 * v4.9.57 机主令「能不能锁定，反转横向手机的时候画面不反转」：
 * - 旋转方向自适应：旧版固定 rotate(90deg)——只适配「顶朝左」一种握持；手机 180°
 *   翻到「顶朝右」（angle 270）时整个牌桌跟着倒过来。现在按 screen.orientation.angle
 *   实时定方向：顶朝左（90）→ +90，顶朝右（270/-90）→ -90，翻转手机牌桌永远正立。
 * - 手动翻转锁定：系统关了自动旋转（angle 恒 0）/侧躺玩等传感器报不出的场景，
 *   点舞台角落「转向」小按钮手动转 180°（manualFlip 叠加在自适应方向上）。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RotateCw, Smartphone } from 'lucide-react';

/** 读物理屏幕方向角（screen.orientation 优先，window.orientation 兜底，均无 → 0） */
function readOrientationAngle(): number {
  try {
    if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
      return screen.orientation.angle;
    }
  } catch {
    /* 忽略 */
  }
  const wo = typeof window !== 'undefined' ? (window as unknown as { orientation?: number }).orientation : undefined;
  return typeof wo === 'number' ? wo : 0;
}

/**
 * 横屏舞台：children 按横屏（宽 > 高）排版；竖屏容器时整体旋转 ±90° 铺满。
 * 右上角短暂显示「已切换横屏」提示后淡出；旋转方向跟物理握持（见文件头 v4.9.57）。
 * v4.9.55 根修「手机转横牌桌变黑/跳变」：测量改用 offsetWidth/offsetHeight（本地布局尺寸，
 * 不受祖先 transform 影响）——旧版 getBoundingClientRect 会把 PhoneRotBox 给机身施加的
 * ±90° 旋转算进来（宽高互换），手机一转横舞台误判「容器横屏」撤掉旋转，牌桌被挤坏。
 */
export function LandscapeStage({ children, hint = '已切换横屏对局', flipButton = true }: {
  children: ReactNode; hint?: string; flipButton?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [showHint, setShowHint] = useState(true);
  // v4.9.57 物理方向 + 手动翻转（180°）
  const [angle, setAngle] = useState<number>(0);
  const [manualFlip, setManualFlip] = useState(false);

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

  // v4.9.57 物理方向实时跟随（screen.orientation 'change' 为主，window orientationchange 兜底；
  // 90↔270 翻转时 viewport 尺寸不变、resize 不触发，只有方向事件可靠）
  useEffect(() => {
    setAngle(readOrientationAngle());
    const onChange = (): void => setAngle(readOrientationAngle());
    let so: ScreenOrientation | null = null;
    try {
      so = typeof screen !== 'undefined' && screen.orientation ? screen.orientation : null;
    } catch {
      so = null;
    }
    so?.addEventListener?.('change', onChange);
    window.addEventListener('orientationchange', onChange);
    return () => {
      so?.removeEventListener?.('change', onChange);
      window.removeEventListener('orientationchange', onChange);
    };
  }, []);

  // 横屏提示 3s 后消失
  useEffect(() => {
    const t = window.setTimeout(() => setShowHint(false), 3000);
    return () => window.clearTimeout(t);
  }, []);

  // 旋转几何：舞台尺寸 = 容器宽高互换；绕中心旋转 ±90° 后恰好铺满容器（内容永远横屏）。
  // 方向：顶朝左（angle 90）→ +90；顶朝右（angle 270 / -90）→ -90；手动翻转叠加取反。
  const rotate = !!size && size.h > size.w;
  const baseDir = angle === 270 || angle === -90 ? -90 : 90;
  const dir = manualFlip ? -baseDir : baseDir;
  const stageStyle: React.CSSProperties = rotate && size
    ? {
        position: 'absolute',
        width: size.h,
        height: size.w,
        left: (size.w - size.h) / 2,
        top: (size.h - size.w) / 2,
        transform: `rotate(${dir}deg)`,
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
          {/* v4.9.57 手动翻转锁定（顶栏下方右侧）：自动旋转关着/侧躺玩时点一下转 180° */}
          {flipButton && rotate && (
            <button
              type="button"
              aria-label={manualFlip ? '已手动锁定方向，点击转回' : '翻转横屏方向（手动锁定）'}
              title="翻转横屏方向"
              onClick={() => setManualFlip((v) => !v)}
              className={`absolute right-2 top-[48px] z-[62] flex h-[30px] w-[30px] items-center justify-center rounded-full border border-white/50 bg-black/35 text-white backdrop-blur transition-transform active:scale-90 ${manualFlip ? 'ring-2 ring-white/70' : ''}`}
            >
              <RotateCw className="h-[15px] w-[15px]" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
