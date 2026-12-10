'use client';

/**
 * 星空背景画布（记忆面板 · 浪漫星空版 v2.5.10）
 * ---------------------------------------------------------------------------
 * - 深邃夜空渐变（深蓝 #0B1026 → 纯黑 #02030A）由宿主容器携带（本组件透明叠加）；
 * - Canvas 星星：随机分布 + 随机相位闪烁（近大远小、亮暗呼吸），少量流星缓慢掠过；
 * - 星云：2~3 团径向渐变光晕，极慢漂移（CSS 动画质感，Canvas 每帧低频重绘）；
 * - prefers-reduced-motion：静止星空（只画一帧，不跑动画循环）；
 * - 自适应容器尺寸（ResizeObserver）+ devicePixelRatio 高清渲染；
 * - 纯装饰：aria-hidden + pointer-events-none。
 */
import { useEffect, useRef } from 'react';

interface Star {
  x: number; // 0-1 相对坐标
  y: number;
  r: number; // 半径 px（0.4-1.6）
  base: number; // 基础亮度 0-1
  amp: number; // 闪烁幅度
  speed: number; // 闪烁相位速度
  phase: number; // 初始相位
  warm: boolean; // 暖白 / 冷蓝色调
}

interface Nebula {
  x: number;
  y: number;
  r: number; // 相对半径（0.2-0.5）
  hue: number; // 色相（220 蓝 / 265 紫 / 200 青）
  drift: number; // 漂移相位
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number; // 0-1 剩余寿命
  tail: number; // 尾长 px
}

export default function MemStarfield({ density = 1 }: { density?: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let raf = 0;
    let running = true;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    // 随机生成星星（数量按面积 & density 系数）
    const makeStars = (): Star[] => {
      const n = Math.round(Math.min(180, Math.max(60, (w * h) / 5200)) * density);
      const out: Star[] = [];
      for (let i = 0; i < n; i++) {
        out.push({
          x: Math.random(),
          y: Math.random(),
          r: 0.4 + Math.random() * 1.3,
          base: 0.25 + Math.random() * 0.5,
          amp: 0.15 + Math.random() * 0.45,
          speed: 0.35 + Math.random() * 1.1,
          phase: Math.random() * Math.PI * 2,
          warm: Math.random() < 0.22,
        });
      }
      return out;
    };

    const makeNebulas = (): Nebula[] => [
      { x: 0.24, y: 0.3, r: 0.34, hue: 228, drift: Math.random() * Math.PI * 2 },
      { x: 0.72, y: 0.62, r: 0.42, hue: 262, drift: Math.random() * Math.PI * 2 },
      { x: 0.5, y: 0.12, r: 0.26, hue: 205, drift: Math.random() * Math.PI * 2 },
    ];

    let stars: Star[] = [];
    let nebulas = makeNebulas();
    let shoots: ShootingStar[] = [];
    let lastShoot = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, rect.width);
      h = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      stars = makeStars();
    };

    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);

      // 星云：径向渐变光晕极慢漂移（呼吸式位移）
      for (const nb of nebulas) {
        const dx = Math.sin(t / 24000 + nb.drift) * w * 0.05;
        const dy = Math.cos(t / 30000 + nb.drift) * h * 0.04;
        const cx = nb.x * w + dx;
        const cy = nb.y * h + dy;
        const rr = nb.r * Math.min(w, h) * 1.4;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
        g.addColorStop(0, `hsla(${nb.hue}, 70%, 60%, 0.10)`);
        g.addColorStop(0.5, `hsla(${nb.hue}, 65%, 45%, 0.045)`);
        g.addColorStop(1, 'hsla(230, 60%, 20%, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - rr, cy - rr, rr * 2, rr * 2);
      }

      // 星星：正弦相位闪烁
      for (const s of stars) {
        const tw = s.base + Math.sin(t / 1000 * s.speed + s.phase) * s.amp;
        if (tw <= 0.03) continue;
        const a = Math.min(1, tw);
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
        ctx.fillStyle = s.warm
          ? `rgba(255, 236, 200, ${a})`
          : `rgba(214, 228, 255, ${a})`;
        ctx.fill();
        // 亮星带十字微光（大星更明显）
        if (s.r > 1.15 && a > 0.6) {
          ctx.strokeStyle = `rgba(220, 232, 255, ${(a - 0.6) * 0.35})`;
          ctx.lineWidth = 0.5;
          const L = s.r * 3.2;
          ctx.beginPath();
          ctx.moveTo(s.x * w - L, s.y * h);
          ctx.lineTo(s.x * w + L, s.y * h);
          ctx.moveTo(s.x * w, s.y * h - L);
          ctx.lineTo(s.x * w, s.y * h + L);
          ctx.stroke();
        }
      }

      // 流星：低频随机（平均 ~9s 一颗），斜掠带尾迹
      if (!reduced) {
        if (t - lastShoot > 6500 + Math.random() * 6000 && shoots.length < 2) {
          lastShoot = t;
          const fromTop = Math.random() < 0.6;
          shoots.push({
            x: (0.15 + Math.random() * 0.7) * w,
            y: fromTop ? -10 : Math.random() * h * 0.25,
            vx: (Math.random() < 0.5 ? -1 : 1) * (2.2 + Math.random() * 1.6),
            vy: 2.6 + Math.random() * 1.8,
            life: 1,
            tail: 60 + Math.random() * 70,
          });
        }
        shoots = shoots.filter((ss) => ss.life > 0);
        for (const ss of shoots) {
          ss.x += ss.vx;
          ss.y += ss.vy;
          ss.life -= 0.012;
          const a = Math.max(0, ss.life) * 0.85;
          const grad = ctx.createLinearGradient(
            ss.x,
            ss.y,
            ss.x - ss.vx * (ss.tail / 4),
            ss.y - ss.vy * (ss.tail / 4)
          );
          grad.addColorStop(0, `rgba(235, 242, 255, ${a})`);
          grad.addColorStop(1, 'rgba(235, 242, 255, 0)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(ss.x, ss.y);
          ctx.lineTo(ss.x - ss.vx * (ss.tail / 4), ss.y - ss.vy * (ss.tail / 4));
          ctx.stroke();
        }
      }
    };

    const loop = (t: number) => {
      if (!running) return;
      draw(t);
      raf = requestAnimationFrame(loop);
    };

    resize();
    if (reduced) {
      draw(0); // 减少动态：静止一帧
    } else {
      raf = requestAnimationFrame(loop);
    }

    const ro = new ResizeObserver(() => {
      resize();
      if (reduced) draw(0);
    });
    ro.observe(canvas);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [density]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 h-full w-full"
    />
  );
}
