'use client';

/**
 * 胜利撒花（彩纸爆开）——纯 CSS 动画实现（60 片彩纸随机色/随机轨迹/随机旋转，
 * 3.2s 后自动消失；`burst` 每变化一次重放）。供海龟汤/成语接龙/战绩等胜利时刻共用。
 * pointer-events-none：装饰层绝不挡交互。
 */
import { useEffect, useState } from 'react';

const COLORS = ['#ff6b81', '#ffd76b', '#7bd88f', '#6bb5ff', '#c39bff', '#ffb86b', '#9ff0e6', '#fff'];

interface Piece {
  left: number;
  delay: number;
  dur: number;
  x: number; // 水平漂移终点（px，正负）
  rot: number; // 旋转圈数
  size: number;
  color: string;
  round: boolean;
  fall: number; // 下落终点（px）
}

function makePieces(n: number): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < n; i++) {
    const side = Math.random() < 0.5 ? -1 : 1;
    out.push({
      left: 8 + Math.random() * 84,
      delay: Math.random() * 0.5,
      dur: 1.9 + Math.random() * 1.2,
      x: side * (40 + Math.random() * 130),
      rot: (Math.random() * 4 + 1) * (Math.random() < 0.5 ? -1 : 1) * 360,
      size: 6 + Math.random() * 7,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      round: Math.random() < 0.35,
      fall: 260 + Math.random() * 320,
    });
  }
  return out;
}

export function ConfettiBurst({ burst, count = 60 }: { burst: number; count?: number }) {
  const [pieces, setPieces] = useState<Piece[]>([]);

  useEffect(() => {
    if (burst <= 0) return;
    setPieces(makePieces(count));
    const t = window.setTimeout(() => setPieces([]), 3400);
    return () => window.clearTimeout(t);
  }, [burst, count]);

  if (pieces.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[80] overflow-hidden" aria-hidden="true">
      {pieces.map((p, i) => (
        <span
          key={i}
          style={{
            position: 'absolute',
            top: '30%',
            left: `${p.left}%`,
            width: p.size,
            height: p.round ? p.size : p.size * 0.55,
            background: p.color,
            borderRadius: p.round ? '50%' : 1.5,
            opacity: 0.95,
            boxShadow: `0 0 4px ${p.color}55`,
            animation: `confetti-fly-${i % 2 === 0 ? 'a' : 'b'} ${p.dur}s cubic-bezier(0.18, 0.6, 0.4, 1) ${p.delay}s both`,
            // 每片自己的轨迹/旋转写在 CSS 变量里（keyframes 里引用）
            ['--cx' as string]: `${p.x}px`,
            ['--cf' as string]: `${p.fall}px`,
            ['--cr' as string]: `${p.rot}deg`,
          }}
        />
      ))}
      <style>{`
        @keyframes confetti-fly-a {
          0% { transform: translate(0, 0) rotate(0deg); opacity: 1; }
          100% { transform: translate(var(--cx), var(--cf)) rotate(var(--cr)); opacity: 0; }
        }
        @keyframes confetti-fly-b {
          0% { transform: translate(0, 0) rotate(0deg) scale(1); opacity: 1; }
          70% { opacity: 1; }
          100% { transform: translate(calc(var(--cx) * 0.6), calc(var(--cf) * 1.15)) rotate(var(--cr)); opacity: 0; }
        }
      `}</style>
    </div>
  );
}
