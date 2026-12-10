'use client';

/**
 * 微信照片堆叠卡片 + 多图大图查看器（微信单聊 / 群聊共用）：
 *
 * 一、照片堆叠卡 WxPhotoStack（连续照片 >3 张时的折叠形态，对照原生微信）：
 *   - 「展开 N」胶囊在左侧垂直居中，点击后由调用方取消折叠（恢复逐条平铺，展开后不收回，同原生）；
 *   - 右侧扇形露出后面 2 张照片的边缘（后一张依次右移/下移，做出卡片堆叠层次）；
 *   - 在堆叠上水平左滑 → 主图切到下一张（到末张停住）；右滑 → 上一张；点击主图 → 大图查看器（onOpenAt）；
 *   - 拖动时主图跟手位移（0.35 倍），松开吸附回位；切图带轻微滑入动画。
 *
 * 二、多图大图查看器 WxPhotoViewer（v3.0 生图体验重构·机主令四）：
 *   - 全屏毛玻璃遮罩（bg-black/70 + backdrop-blur）+ 从屏幕底部平滑滑入的入场动画；
 *   - 双指捏合缩放（1~4 倍，跟手）+ 放大后单指拖拽平移 + 双击在 1x/2.5x 间切换；
 *   - 缩放回 1x 时恢复左右滑动翻页（跟手拖动、松开按位移阈值翻页或回弹，首末张有阻尼）；
 *   - 点击任意处关闭；支持键盘 ←/→ 翻页、Esc 关闭（无障碍/桌面端）；
 *   - 底部「i / N」索引指示 + 右上角关闭按钮；
 *   - v3.0 大图操作栏（机主令）：传入 onSave / onRegen 即渲染两个毛玻璃胶囊按钮
 *     【下载】/【重新生成】——下载走原生桥接存真实相册（saveImageToAlbumSmart），
 *     重新生成弹提示词编辑弹层（各聊天页复用既有 ImageRegenSheet）；
 *   - 单图（N=1）时无指示器、滑动即关闭，兼容表情包大图等单图入口。
 *
 * 三、ImagePendingBubble 生图占位卡（v3.0·机主令「拒绝空白」）：
 *   - AI 决定生图/等待 API 返回期间聊天气泡位置的占位形态：方形占位 + 旋转 Loading；
 *   - 生图完成后原地替换为真实图片气泡（调用方按 img.pending 状态切换渲染）。
 *
 * 四、分组 findPhotoStackSpans：在消息列表里找「连续可堆叠照片」区段——相邻且 joined(a,a+1)
 *   成立才延续（调用方用「同一发送者 + 间隔 ≤5 分钟」实现 joined，与时间分隔行同口径），
 *   区段长度 >3（即至少 4 张）才成堆；返回 [起,止] 闭区间下标数组。
 */

import { useRef, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export interface PhotoStackItem {
  /** 消息 id（React key / 展开状态标记用） */
  id: string;
  /** 图片 dataURL */
  src: string;
}

/** 在 count 条消息里找「连续照片」区段：isPhoto(i) 判断第 i 条是否照片；joined(a,b) 判断相邻两条是否同堆 */
export function findPhotoStackSpans(
  count: number,
  isPhoto: (i: number) => boolean,
  joined: (a: number, b: number) => boolean,
): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let i = 0;
  while (i < count) {
    if (!isPhoto(i)) {
      i += 1;
      continue;
    }
    let j = i;
    while (j + 1 < count && isPhoto(j + 1) && joined(j, j + 1)) j += 1;
    // 超过 3 张才折叠（4 张起）；≤3 张保持逐条平铺
    if (j - i + 1 > 3) spans.push([i, j]);
    i = j + 1;
  }
  return spans;
}

/** 照片堆叠卡（折叠态渲染；items 顺序 = 消息时间顺序，主图初始为第 1 张） */
export function WxPhotoStack({
  items,
  onOpenAt,
  onExpand,
}: {
  items: PhotoStackItem[];
  /** 点击主图 → 打开大图查看器（从当前主图下标开始） */
  onOpenAt: (index: number) => void;
  /** 点「展开 N」→ 调用方取消该组折叠（恢复逐条平铺） */
  onExpand: () => void;
}) {
  const [idx, setIdx] = useState(0);
  const [drag, setDrag] = useState<{ dx: number; active: boolean } | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const last = items.length - 1;

  const goNext = () => setIdx((v) => Math.min(last, v + 1));
  const goPrev = () => setIdx((v) => Math.max(0, v - 1));

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    startRef.current = { x: e.clientX, y: e.clientY };
    setDrag({ dx: 0, active: true });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 指针捕获失败不影响后续手势判定
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!startRef.current) return;
    setDrag({ dx: e.clientX - startRef.current.x, active: true });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = startRef.current;
    startRef.current = null;
    setDrag(null);
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      // 视为点击 → 大图查看器（从当前主图开始，大图内同样可左滑切换）
      onOpenAt(idx);
      return;
    }
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 36) {
      if (dx < 0) goNext();
      else goPrev();
    }
  };

  /** 主图后面的卡片：当前主图的下一张、下两张（有则露出边缘） */
  const behind = [items[idx + 1], items[idx + 2]].filter((x): x is PhotoStackItem => Boolean(x));
  /** 拖动跟手位移（0.35 倍，±34px 封顶），松开回 0 */
  const dragDx = drag?.active ? Math.max(-34, Math.min(34, drag.dx * 0.35)) : 0;

  return (
    <div
      className="flex items-center gap-2.5"
      data-testid="wx-photo-stack"
      data-stack-index={idx}
      data-stack-count={items.length}
    >
      {/* 展开 N（左侧垂直居中，微信同款半透明胶囊；点击取消折叠恢复平铺） */}
      <button
        type="button"
        data-testid="wx-photo-stack-expand"
        aria-label={`展开全部 ${items.length} 张照片`}
        onClick={onExpand}
        className="shrink-0 rounded-full bg-black/[0.055] px-3 py-[7px] text-[13.5px] leading-none text-black/55 backdrop-blur-sm transition-opacity active:opacity-60 dark:bg-white/[0.12] dark:text-white/65"
      >
        展开 {items.length}
      </button>
      {/* 堆叠容器：右侧预留露边空间（后两张各右移 9/18px） */}
      <div className="relative my-[6px] mr-[22px]">
        <div
          role="button"
          tabIndex={0}
          aria-label={`照片堆叠，共 ${items.length} 张，当前第 ${idx + 1} 张，左右滑动切换，点击查看大图`}
          data-testid="wx-photo-stack-card"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            startRef.current = null;
            setDrag(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              goNext();
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              goPrev();
            } else if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenAt(idx);
            }
          }}
          className="relative touch-pan-y select-none outline-none"
          style={{
            transform: dragDx ? `translateX(${dragDx}px)` : undefined,
            transition: drag?.active ? 'none' : 'transform 0.22s ease',
          }}
        >
          {/* 后面露边的卡片（次序靠后的 z 更低、偏移更大） */}
          {behind.map((p, k) => (
            <img
              key={p.id}
              src={p.src}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="absolute inset-0 h-full w-full rounded-[12px] object-cover shadow-[0_2px_10px_rgba(0,0,0,0.16)]"
              style={{ zIndex: 2 - k, transform: `translate(${(k + 1) * 9}px, ${(k + 1) * 6}px)` }}
            />
          ))}
          {/* 主图（key 随切换变化 → 重放轻微滑入动画） */}
          <style>{`@keyframes wxstack-in{from{opacity:.35;transform:translateX(14px)}to{opacity:1;transform:none}}`}</style>
          <img
            key={items[idx].id}
            src={items[idx].src}
            alt={`照片 ${idx + 1}/${items.length}`}
            draggable={false}
            className="relative z-[3] block max-h-[240px] w-auto min-w-[130px] max-w-[186px] rounded-[12px] object-cover shadow-[0_2px_10px_rgba(0,0,0,0.16)]"
            style={{ animation: idx > 0 ? 'wxstack-in 0.18s ease-out' : undefined }}
          />
        </div>
      </div>
    </div>
  );
}

/** v3.0 生图占位卡（机主令「拒绝空白」）：方形占位 + 旋转 Loading，完成后原地替换为真实图片气泡 */
/** v4.0 重新生成占位遮罩（机主令「AI 重新生成图片的时候，让他有个占位，正在重新生成」）：
 *  旧图上叠半透明毛玻璃 + 菊花转 + 「正在重新生成」——生成期间不空白、不闪烁 */
export function ImageRegenOverlay({ children }: { children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      <div
        aria-label="正在重新生成图片"
        className="absolute inset-0 grid place-items-center overflow-hidden rounded-[6px] bg-white/60 backdrop-blur-[2px] dark:bg-black/50"
      >
        <span className="relative flex flex-col items-center gap-1.5">
          <Loader2 className="h-6 w-6 animate-spin text-black/40 dark:text-white/50" strokeWidth={2} />
          <span className="text-[11px] font-medium text-black/45 dark:text-white/50">正在重新生成</span>
        </span>
      </div>
    </div>
  );
}

export function ImagePendingBubble({ desc }: { desc?: string }) {
  return (
    <div
      data-testid="wx-img-pending"
      aria-label={desc ? `正在生成图片：${desc}` : '正在生成图片'}
      className="relative grid h-[168px] w-[168px] select-none place-items-center overflow-hidden rounded-[6px] bg-black/[0.06] dark:bg-white/[0.08]"
    >
      {/* 斜纹占位底纹（示意「这里将出现一张图」） */}
      <span
        aria-hidden="true"
        className="absolute inset-0 opacity-[0.5] dark:opacity-40"
        style={{
          backgroundImage:
            'repeating-linear-gradient(45deg, rgba(120,120,128,0.10) 0 10px, transparent 10px 20px)',
        }}
      />
      <span className="relative flex flex-col items-center gap-2.5 px-3">
        <Loader2 className="h-7 w-7 animate-spin text-black/35 dark:text-white/45" strokeWidth={2} />
        <span className="line-clamp-2 break-all text-center text-[11px] leading-[1.4] text-black/35 dark:text-white/45">
          {desc ? desc.slice(0, 60) : '图片生成中…'}
        </span>
      </span>
    </div>
  );
}

/** 多图大图查看器（全屏毛玻璃遮罩；urls 全部图片、index 当前下标；翻页/关闭经回调同步给调用方） */
export function WxPhotoViewer({
  urls,
  index,
  onClose,
  onIndexChange,
  testId = 'wx-img-view',
  onSave,
  onRegen,
  canRegen,
}: {
  urls: string[];
  index: number;
  onClose: () => void;
  onIndexChange: (index: number) => void;
  /** 遮罩 data-testid（群聊用 wx-group-img-view 区分） */
  testId?: string;
  /** v3.0 大图操作栏·下载（传入即显示胶囊按钮；点击回调拿当前 src 自行走原生相册保存） */
  onSave?: (src: string) => void;
  /** v3.0 大图操作栏·重新生成（传入即显示胶囊按钮；点击回调拿当前 src 弹提示词编辑弹层） */
  onRegen?: (src: string) => void;
  /** 当前图是否可重新生成（AI 图片 true / 用户自发图 false；不传默认可） */
  canRegen?: (src: string) => boolean;
}) {
  const [dx, setDx] = useState(0);
  const [anim, setAnim] = useState(false);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const last = urls.length - 1;

  // ---- v3.0 双指缩放 + 平移（机主令「大图弹窗内支持双指缩放」） ----
  const [scale, setScale] = useState(1);
  const [tx, setTx] = useState(0);
  const [ty, setTy] = useState(0);
  /** 捏合基准（两指落下瞬间的距离/比例/中点） */
  const pinchRef = useRef<{ dist: number; scale: number; mx: number; my: number; tx: number; ty: number } | null>(null);
  /** 活跃指针表（PointerEvent 多指跟踪） */
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const pinchZoomedRef = useRef(false);

  const resetZoom = () => {
    setScale(1);
    setTx(0);
    setTy(0);
    pinchRef.current = null;
  };

  /** 翻页（带吸附过渡）：越界钳制；翻页同时复位缩放 */
  const goTo = (i: number) => {
    const next = Math.max(0, Math.min(last, i));
    setAnim(true);
    setDx(0);
    resetZoom();
    if (next !== index) onIndexChange(next);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 指针捕获失败不影响后续手势判定
    }
    if (pointersRef.current.size >= 2) {
      // 双指落下：进入捏合模式（记基准），退出翻页拖动
      const pts = [...pointersRef.current.values()].slice(0, 2);
      pinchRef.current = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
        scale,
        mx: (pts[0].x + pts[1].x) / 2,
        my: (pts[0].y + pts[1].y) / 2,
        tx,
        ty,
      };
      setAnim(false);
      setDx(0);
      startRef.current = null;
      pinchZoomedRef.current = true;
      return;
    }
    startRef.current = { x: e.clientX, y: e.clientY };
    setAnim(false);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    // 捏合中：跟手缩放（1~4 钳制）+ 中点位移平移
    if (pinchRef.current && pointersRef.current.size >= 2) {
      const pts = [...pointersRef.current.values()].slice(0, 2);
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const mx = (pts[0].x + pts[1].x) / 2;
      const my = (pts[0].y + pts[1].y) / 2;
      const next = Math.max(1, Math.min(4, (pinchRef.current.scale * dist) / pinchRef.current.dist));
      setScale(next);
      setTx(pinchRef.current.tx + (mx - pinchRef.current.mx));
      setTy(pinchRef.current.ty + (my - pinchRef.current.my));
      return;
    }
    const s = startRef.current;
    if (!s) return;
    // 放大态单指拖动 = 平移（不翻页）
    if (scale > 1.05) {
      setTx((v) => v + (e.clientX - s.x));
      setTy((v) => v + (e.clientY - s.y));
      startRef.current = { x: e.clientX, y: e.clientY };
      return;
    }
    setDx(e.clientX - s.x);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pinchRef.current) {
      // 手指还剩一只：结束捏合；缩放回落 ≤1.02 直接复位
      //（函数式更新读最新 scale——up 事件的闭包里 scale 还是捏合前的旧值，直接读会把
      //  刚放大到 2x 的图瞬间误判成 ≤1.02 复位掉，双指缩放开合即回弹的根因）
      if (pointersRef.current.size < 2) {
        pinchRef.current = null;
        setAnim(true);
        setScale((v) => {
          if (v <= 1.02) {
            setTx(0);
            setTy(0);
            return 1;
          }
          return v;
        });
      }
      return;
    }
    const s = startRef.current;
    startRef.current = null;
    setAnim(true);
    if (!s) {
      setDx(0);
      return;
    }
    const ddx = e.clientX - s.x;
    const ddy = e.clientY - s.y;
    if (Math.abs(ddx) < 10 && Math.abs(ddy) < 10) {
      setDx(0);
      // 双击：1x ↔ 2.5x 切换（v3.0 机主令「沉浸式交互」）；单击关闭
      const now = Date.now();
      const lastTap = lastTapRef.current;
      if (
        lastTap &&
        now - lastTap.t < 300 &&
        Math.abs(e.clientX - lastTap.x) < 24 &&
        Math.abs(e.clientY - lastTap.y) < 24 &&
        !pinchZoomedRef.current
      ) {
        lastTapRef.current = null;
        setScale((v) => (v > 1.05 ? 1 : 2.5));
        if (scale <= 1.05) {
          setTx(0);
          setTy(0);
        }
        return;
      }
      pinchZoomedRef.current = false;
      lastTapRef.current = { t: now, x: e.clientX, y: e.clientY };
      onClose();
      return;
    }
    if (scale > 1.05) return; // 平移结束不判翻页
    if (ddx < -60) goTo(index + 1);
    else if (ddx > 60) goTo(index - 1);
    else setDx(0); // 位移不够 → 回弹
  };

  /** 拖动跟手位移；首张右滑/末张左滑给 0.3 倍阻尼（提示到头了） */
  const rawDx = dx;
  const damped =
    (index === 0 && rawDx > 0) || (index === last && rawDx < 0) ? rawDx * 0.3 : rawDx;

  const showRegen = !!onRegen && (canRegen ? canRegen(urls[index] ?? '') : true);
  const imgTransform = scale > 1 || tx || ty ? `translate(${tx}px, ${ty}px) scale(${scale})` : undefined;
  const imgTransition = anim ? 'transform 0.22s ease' : 'none';

  return (
    <div
      className="absolute inset-0 z-50 select-none overflow-hidden bg-black/70 outline-none backdrop-blur-2xl"
      data-testid={testId}
      data-view-index={index}
      data-view-count={urls.length}
      tabIndex={0}
      role="dialog"
      aria-label={`图片预览 ${index + 1}/${urls.length}`}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          goTo(index + 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goTo(index - 1);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      {/* v3.0 底部滑入入场动画（机主令「从屏幕底部平滑弹出」） */}
      <style>{`@keyframes wxview-in{from{transform:translateY(64px);opacity:.2}to{transform:none;opacity:1}}`}</style>
      {/* 图片层（水平跟手拖动 + 双指缩放/平移） */}
      <div
        className="flex h-full w-full touch-none items-center"
        style={{ animation: 'wxview-in 0.28s cubic-bezier(0.32,0.72,0.28,1)' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => {
          pointersRef.current.delete(e.pointerId);
          if (pointersRef.current.size < 2) pinchRef.current = null;
          startRef.current = null;
          setAnim(true);
          setDx(0);
          if (scale <= 1.02) resetZoom();
        }}
      >
        <div
          className="flex h-full w-full items-center"
          style={{
            transform: damped ? `translateX(${damped}px)` : undefined,
            transition: anim && scale <= 1.02 ? 'transform 0.22s ease' : 'none',
          }}
        >
          <img
            src={urls[index]}
            alt={`图片预览 ${index + 1}/${urls.length}`}
            draggable={false}
            className="mx-auto max-h-full max-w-full object-contain will-change-transform"
            style={{ transform: imgTransform, transition: imgTransition }}
          />
        </div>
      </div>
      {/* 底部索引指示（单图不显示） */}
      {urls.length > 1 && (
        <div
          data-testid="wx-img-view-indicator"
          className="pointer-events-none absolute bottom-24 left-1/2 -translate-x-1/2 rounded-full bg-black/45 px-3 py-1 text-[13px] leading-none tabular-nums text-white/90 backdrop-blur-md"
        >
          {index + 1} / {urls.length}
        </div>
      )}
      {/* v3.0 大图操作栏（机主令：底部悬浮毛玻璃胶囊【下载】/【重新生成】） */}
      {(onSave || showRegen) && (
        <div className="absolute bottom-[calc(env(safe-area-inset-bottom,0px)+26px)] left-1/2 flex -translate-x-1/2 items-center gap-3.5">
          {onSave && (
            <button
              type="button"
              data-testid="wx-img-view-save"
              aria-label="下载图片到相册"
              onClick={(e) => {
                e.stopPropagation();
                onSave(urls[index] ?? '');
              }}
              className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-white/[0.14] px-5 py-2.5 text-[13px] font-medium text-white shadow-[0_4px_18px_rgba(0,0,0,0.25)] backdrop-blur-xl transition-transform active:scale-95"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-[15px] w-[15px]">
                <path d="M12 3v12m0 0l-4.5-4.5M12 15l4.5-4.5" />
                <path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
              </svg>
              下载
            </button>
          )}
          {showRegen && onRegen && (
            <button
              type="button"
              data-testid="wx-img-view-regen"
              aria-label="重新生成图片"
              onClick={(e) => {
                e.stopPropagation();
                onRegen(urls[index] ?? '');
              }}
              className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-white/[0.14] px-5 py-2.5 text-[13px] font-medium text-white shadow-[0_4px_18px_rgba(0,0,0,0.25)] backdrop-blur-xl transition-transform active:scale-95"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-[15px] w-[15px]">
                <path d="M21 12a9 9 0 11-2.64-6.36" />
                <path d="M21 3v6h-6" />
              </svg>
              重新生成
            </button>
          )}
        </div>
      )}
      {/* 右上角关闭（保留旧版 Lightbox 的位置与样式） */}
      <button
        type="button"
        aria-label="关闭预览"
        onClick={onClose}
        className="absolute right-4 top-[64px] z-[1] text-white/85 active:opacity-60"
      >
        <XGlyph />
      </button>
    </div>
  );
}

/** 关闭图标（内联 SVG，避免各聊天文件重复 import lucide） */
function XGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" className="h-7 w-7">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
