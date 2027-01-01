/**
 * 飞行棋 App（v4.9.123 机主令「再添加一个飞行棋游戏，界面要按我发给你的来」；v4.9.124 美化 + 右侧聊天抽屉 + 好友邀请 + AI 人设记忆）
 *
 * 界面照参考图：夜空深蓝背景 + 云 / 月亮 / 星星；四角停机坪（2×2 机位）配玩家卡片；
 * 十字形彩色航路（宽车道 + 航道 + 深色飞行航线带箭头）；中央四色风车终点；底部黄色骰盘。
 * 规则在 src/lib/games/aeroplane-core.ts（服务端权威；单机本地跑同一套）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, FastForward, Plane, RotateCcw, Send, Users, Volume2, VolumeX } from 'lucide-react';
import { useSettings, useUI } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { gameSoundAllOn } from '@/lib/games/records';
import { sndCombo, sndConfetti, sndExplosion, sndThud, sndWhoosh, sndWcFlip, sndWcScore, hapticCard, hapticWin } from '@/lib/games/game-audio';
import { avatarFor, displayNameOf, type ContactRecord } from '@/lib/contacts';
import { listContacts } from '@/lib/ios/contacts-store';
import { matchSizeMax } from '@/lib/games/game-kinds';
import { pickStrangersFor, strangerAvatarFor, type StrangerProfile } from '@/lib/games/stranger-pool';
import { gameAiChatReply, gameMemoryWrite, readGameAiFast, writeGameAiFast, type GameAiMemberLite } from '@/lib/games/game-ai';
import { soupAiReady } from '@/lib/games/turtlesoup';
import { ConfettiBurst } from './confetti-burst';
import { GameMatchOverlay } from './game-match-overlay';
import { MatchSizePicker, useMatchSize } from './match-size-picker';
import { GameSideChat, SIDE_CHAT_CSS, type SideChatLine } from './game-side-chat';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import type { GameRoomView } from '@/lib/online/types';
import {
  AP_COLOR_NAMES, AP_ENTRANCE, AP_GOAL, AP_PHASE_SECONDS, AP_TRACK, apAbs, apFinished, apInit, apMove, apNameResolver,
  apPickMove, apRanking, apRoll, apTrackColor, apWinner, type ApMoveRec, type ApState,
} from '@/lib/games/aeroplane-core';

const sleep = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));

/** 四色（参考图配色） */
const AP_COLORS = [
  { name: '绿方', hex: '#4ECB8D', deep: '#2E9E66', ink: '#FFFFFF' },
  { name: '红方', hex: '#F65E5E', deep: '#C73E3E', ink: '#FFFFFF' },
  { name: '黄方', hex: '#F9CB3B', deep: '#D1A21A', ink: '#5b4212' },
  { name: '蓝方', hex: '#4FB3F0', deep: '#2A86C8', ink: '#FFFFFF' },
];

// ===================== 棋盘几何（17×17 单位；四象限按 90° 旋转生成） =====================
type Shape = { t: 'r'; x: number; y: number; w: number; h: number } | { t: 'p'; pts: Array<[number, number]> };
const rotPt = (x: number, y: number): [number, number] => [17 - y, x];
function rotShape(s: Shape, k: number): Shape {
  let cur = s;
  for (let i = 0; i < k; i++) {
    cur = cur.t === 'p'
      ? { t: 'p', pts: cur.pts.map(([x, y]) => rotPt(x, y)) }
      : (() => { const ps = [[cur.x, cur.y], [cur.x + cur.w, cur.y], [cur.x, cur.y + cur.h], [cur.x + cur.w, cur.y + cur.h]].map(([x, y]) => rotPt(x, y)); const xs = ps.map((p) => p[0]); const ys = ps.map((p) => p[1]); return { t: 'r' as const, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; })();
  }
  return cur;
}
/** 第一象限（从绿方起飞点起顺时针 13 格） */
const Q0: Shape[] = [
  { t: 'r', x: 2, y: 4, w: 1, h: 2 }, { t: 'r', x: 3, y: 4, w: 1, h: 2 },
  { t: 'p', pts: [[4, 6], [6, 6], [6, 4]] }, { t: 'p', pts: [[4, 4], [6, 4], [4, 6]] },
  { t: 'r', x: 4, y: 3, w: 2, h: 1 }, { t: 'r', x: 4, y: 2, w: 2, h: 1 },
  { t: 'p', pts: [[4, 0], [6, 0], [4, 2]] },
  { t: 'r', x: 6, y: 0, w: 1, h: 2 }, { t: 'r', x: 7, y: 0, w: 1, h: 2 }, { t: 'r', x: 8, y: 0, w: 1, h: 2 }, { t: 'r', x: 9, y: 0, w: 1, h: 2 }, { t: 'r', x: 10, y: 0, w: 1, h: 2 },
  { t: 'p', pts: [[11, 0], [13, 0], [13, 2]] },
];
const TRACK_SHAPES: Shape[] = Array.from({ length: AP_TRACK }, (_, i) => rotShape(Q0[i % 13], Math.floor(i / 13)));
function shapeCenter(s: Shape): [number, number] {
  if (s.t === 'r') return [s.x + s.w / 2, s.y + s.h / 2];
  const n = s.pts.length; return [s.pts.reduce((a, p) => a + p[0], 0) / n, s.pts.reduce((a, p) => a + p[1], 0) / n];
}
/** 航道 6 格（颜色 c 的终点跑道），从航道口往中心数 */
function runwayCell(c: number, j: number): Shape {
  const w = 5 / 6;
  if (c === 0) return { t: 'r', x: 2 + j * w, y: 8, w, h: 1 };            // 左臂：向右
  if (c === 1) return { t: 'r', x: 8, y: 2 + j * w, w: 1, h: w };            // 上臂：向下
  if (c === 2) return { t: 'r', x: 15 - (j + 1) * w, y: 8, w, h: 1 };       // 右臂：向左
  return { t: 'r', x: 8, y: 15 - (j + 1) * w, w: 1, h: w };                 // 下臂：向上
}
const BASE_ORIGIN: Array<[number, number]> = [[0, 0], [13, 0], [13, 13], [0, 13]];
const SLOT_OFF: Array<[number, number]> = [[1, 1], [3, 1], [1, 3], [3, 3]];
/** 相对位置 → 棋盘坐标（基地按飞机编号占机位） */
function planeXY(color: number, plane: number, pos: number): [number, number] {
  if (pos < 0) { const o = BASE_ORIGIN[color]; const s = SLOT_OFF[plane % 4]; return [o[0] + s[0], o[1] + s[1]]; }
  if (pos <= AP_ENTRANCE) return shapeCenter(TRACK_SHAPES[apAbs(color, pos)]);
  if (pos < AP_GOAL) return shapeCenter(runwayCell(color, pos - AP_ENTRANCE - 1));
  return [8.5, 8.5];
}
/** 飞行航线带（深色 + 彩色箭头）：上=蓝(→) 右=绿(↓) 下=红(←) 左=黄(↑) */
const STRIPS: Array<{ x: number; y: number; w: number; h: number; dir: 'r' | 'l' | 'u' | 'd'; color: number }> = [
  { x: 6.1, y: 4.5, w: 1.8, h: 1, dir: 'r', color: 3 }, { x: 9.1, y: 4.5, w: 1.8, h: 1, dir: 'r', color: 3 },
  { x: 11.5, y: 6.1, w: 1, h: 1.8, dir: 'd', color: 0 }, { x: 11.5, y: 9.1, w: 1, h: 1.8, dir: 'd', color: 0 },
  { x: 6.1, y: 11.5, w: 1.8, h: 1, dir: 'l', color: 1 }, { x: 9.1, y: 11.5, w: 1.8, h: 1, dir: 'l', color: 1 },
  { x: 4.5, y: 6.1, w: 1, h: 1.8, dir: 'u', color: 2 }, { x: 4.5, y: 9.1, w: 1, h: 1.8, dir: 'u', color: 2 },
];

// ===================== 夜空背景 =====================
function SkyBg() {
  const stars = useMemo(() => Array.from({ length: 72 }, (_, i) => ({ x: (i * 37) % 100, y: (i * 53) % 74, r: 0.5 + ((i * 7) % 4) * 0.45, o: 0.3 + ((i * 3) % 5) * 0.13, d: (i % 9) * 0.35 })), []);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {/* 黄昏到夜晚的天空：上深下亮，右上一轮月亮带暖光 */}
      <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, #172A66 0%, #2346A8 40%, #2F5CCF 80%, #4A7BE6 100%)' }} />
      <div className="absolute -right-10 top-10 h-72 w-72 rounded-full" style={{ background: 'radial-gradient(circle, rgba(255,226,150,0.32) 0%, rgba(255,226,150,0) 68%)' }} />
      <div className="absolute -left-24 -top-16 h-80 w-80 rounded-full" style={{ background: 'radial-gradient(circle, rgba(130,200,255,0.35) 0%, rgba(130,200,255,0) 70%)' }} />
      <div className="absolute left-1/3 top-[38%] h-64 w-96 -translate-x-1/2 rounded-full" style={{ background: 'radial-gradient(ellipse, rgba(180,140,255,0.16) 0%, rgba(180,140,255,0) 70%)' }} />
      {stars.map((s, i) => <span key={i} className="ap-twinkle absolute rounded-full bg-white" style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.r * 2, height: s.r * 2, opacity: s.o, animationDelay: `${s.d}s` }} />)}
      {/* 偶尔划过的流星 */}
      <span className="ap-shooting absolute left-[14%] top-[5%] h-[2px] w-14 rounded-full bg-white/85" />
      <span className="ap-shooting2 absolute left-[58%] top-[3%] h-[2px] w-10 rounded-full bg-white/70" />
      {/* 月亮 */}
      <svg className="absolute -right-3 top-[86px] h-[74px] w-[74px]" viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="47" fill="#FFF3C4" opacity="0.16" />
        <path d="M66 10 A42 42 0 1 0 90 58 A34 34 0 0 1 66 10Z" fill="#FFE98F" />
        <circle cx="30" cy="24" r="2.6" fill="#FFE98F" opacity="0.9" />
      </svg>
      {/* 高空淡淡的云 */}
      <svg className="absolute left-0 top-0 w-full" viewBox="0 0 402 140" preserveAspectRatio="none">
        <g fill="#FFFFFF" opacity="0.09"><ellipse cx="60" cy="52" rx="80" ry="22" /><ellipse cx="150" cy="40" rx="60" ry="18" /><ellipse cx="390" cy="96" rx="100" ry="26" /><ellipse cx="300" cy="70" rx="56" ry="16" /></g>
      </svg>
      {/* 底部云海：三层由深到浅 */}
      <svg className="absolute bottom-0 left-0 w-full" viewBox="0 0 402 150" preserveAspectRatio="none">
        <g fill="#5B7FE0" opacity="0.45"><ellipse cx="40" cy="128" rx="120" ry="42" /><ellipse cx="170" cy="142" rx="100" ry="36" /><ellipse cx="310" cy="126" rx="130" ry="44" /><ellipse cx="410" cy="144" rx="90" ry="36" /></g>
        <g fill="#8FB0F2" opacity="0.5"><ellipse cx="110" cy="138" rx="70" ry="26" /><ellipse cx="260" cy="134" rx="64" ry="24" /></g>
        <g fill="#FFFFFF" opacity="0.35"><ellipse cx="60" cy="150" rx="90" ry="24" /><ellipse cx="330" cy="152" rx="100" ry="26" /></g>
      </svg>
    </div>
  );
}

// ===================== 骰子（v4.9.125 机主令「骰子再美化一下，简约一点」：纯白圆角方块 + 实心点子） =====================
const PIP: Record<number, Array<[number, number]>> = {
  1: [[50, 50]], 2: [[27, 27], [73, 73]], 3: [[27, 27], [50, 50], [73, 73]], 4: [[27, 27], [73, 27], [27, 73], [73, 73]],
  5: [[27, 27], [73, 27], [50, 50], [27, 73], [73, 73]], 6: [[27, 27], [73, 27], [27, 50], [73, 50], [27, 73], [73, 73]],
};
function DieFace({ n, size, rolling }: { n: number | null; size: number; rolling?: boolean }) {
  const v = n ?? 1;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={rolling ? 'ap-rolling' : ''} data-testid="ap-die">
      {/* 简约风：纯白圆角方块 + 一层淡投影 + 实心点子，不要渐变和高光 */}
      <rect x="10" y="16" width="80" height="78" rx="22" fill="#0B1B45" opacity="0.16" />
      <rect x="10" y="8" width="80" height="80" rx="22" fill="#FFFFFF" />
      {PIP[v].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="8.5" fill="#2A6FD6" />)}
    </svg>
  );
}

// ===================== 棋盘 =====================
interface ApSeat { key: string; name: string; avatar: string | null; color: number; isMe: boolean; isAi: boolean; out: boolean }

/** 小飞机剪影（朝上），以 (0,0) 为中心、高约 0.7 */
const PLANE_PATH = 'M0,-0.36 C0.05,-0.36 0.09,-0.3 0.1,-0.2 L0.12,-0.04 L0.42,0.16 L0.42,0.27 L0.12,0.18 L0.1,0.3 L0.2,0.38 L0.2,0.45 L0,0.4 L-0.2,0.45 L-0.2,0.38 L-0.1,0.3 L-0.12,0.18 L-0.42,0.27 L-0.42,0.16 L-0.12,-0.04 L-0.1,-0.2 C-0.09,-0.3 -0.05,-0.36 0,-0.36 Z';

/**
 * 飞机棋子（v4.9.125 机主令「棋子再美化一下，可爱一点」）：投影 + 两侧小翅膀 + 座位色外环 + 白色细环 +
 * 头顶会转的小螺旋桨；有头像时头像居中，没头像时是一张圆脸（眼睛 + 腮红 + 笑）。轮到的一方轻轻上下浮动。
 */
function PlaneToken({ x, y, seat, size = 0.66, dim, bob }: { x: number; y: number; seat: ApSeat; size?: number; dim?: boolean; bob?: boolean }) {
  const c = AP_COLORS[seat.color] ?? AP_COLORS[0];
  const id = useMemo(() => `apc${Math.random().toString(36).slice(2, 8)}`, []);
  const s = size;
  return (
    <g transform={`translate(${x} ${y})`} opacity={dim ? 0.45 : 1}>
      <ellipse cx="0.06" cy={s * 0.98} rx={s * 0.72} ry={s * 0.24} fill="rgba(0,0,0,0.22)" />
      <g className={bob ? 'ap-bob' : undefined}>
        {/* 小翅膀 */}
        <ellipse cx={-s * 0.98} cy={0.06} rx={s * 0.4} ry={s * 0.2} fill={c.hex} transform={`rotate(-18 ${-s * 0.98} 0.06)`} />
        <ellipse cx={s * 0.98} cy={0.06} rx={s * 0.4} ry={s * 0.2} fill={c.hex} transform={`rotate(18 ${s * 0.98} 0.06)`} />
        {/* 螺旋桨 */}
        <rect x={-s * 0.05} y={-s * 1.14} width={s * 0.1} height={s * 0.22} rx={s * 0.04} fill={c.deep} />
        <ellipse className="ap-prop" cx="0" cy={-s * 1.2} rx={s * 0.46} ry={s * 0.1} fill={c.deep} />
        {/* 外环 */}
        <circle r={s + 0.16} fill={c.hex} />
        <circle r={s + 0.16} fill="url(#ap-token-shine)" />
        <circle r={s + 0.05} fill="#FFFFFF" />
        {seat.avatar ? (
          <>
            <clipPath id={id}><circle r={s - 0.02} /></clipPath>
            <circle r={s - 0.02} fill="#E8EEF9" />
            <image href={seat.avatar} x={-s} y={-s} width={s * 2} height={s * 2} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${id})`} />
          </>
        ) : (
          <>
            <circle r={s} fill="#FFF9EC" />
            <circle cx={-s * 0.34} cy={-s * 0.12} r={s * 0.14} fill="#1E3E92" />
            <circle cx={s * 0.34} cy={-s * 0.12} r={s * 0.14} fill="#1E3E92" />
            <circle cx={-s * 0.29} cy={-s * 0.19} r={s * 0.05} fill="#fff" />
            <circle cx={s * 0.39} cy={-s * 0.19} r={s * 0.05} fill="#fff" />
            <ellipse cx={-s * 0.6} cy={s * 0.18} rx={s * 0.15} ry={s * 0.09} fill="#FF8FA3" opacity="0.8" />
            <ellipse cx={s * 0.6} cy={s * 0.18} rx={s * 0.15} ry={s * 0.09} fill="#FF8FA3" opacity="0.8" />
            <path d={`M${-s * 0.16},${s * 0.2} Q0,${s * 0.4} ${s * 0.16},${s * 0.2}`} stroke="#1E3E92" strokeWidth={s * 0.08} fill="none" strokeLinecap="round" />
          </>
        )}
      </g>
    </g>
  );
}

function ApBoard({ st, seats, myKey, myTurnMovable, onPick, walk, highlight, arc, fx }: {
  st: ApStateLike; seats: ApSeat[]; myKey: string | null; myTurnMovable: boolean; onPick: (plane: number) => void; walk: Record<string, number>; highlight: number; arc?: ApArc | null; fx?: ApFx | null;
}) {
  const seatOf = (key: string): ApSeat => seats.find((s) => s.key === key) ?? { key, name: '', avatar: null, color: 0, isMe: false, isAi: false, out: false };
  // 按格分组渲染（迭子错位叠放）
  const groups = useMemo(() => {
    const m = new Map<string, { x: number; y: number; planes: Array<{ seat: ApSeat; i: number; pos: number }>; key: string }>();
    for (const id of st.order) {
      const p = st.players[id];
      if (!p || p.out) continue;
      p.planes.forEach((pl, i) => {
        if (pl.done) return;
        const pos = walk[`${id}:${i}`] ?? pl.pos;
        const flying = arc && arc.key === `${id}:${i}`;
        const [x, y] = flying ? [arc.x, arc.y] : planeXY(p.color, i, pos);
        const k = pos < 0 ? `${id}:base:${i}` : `${id}:${pos}`;
        const g = m.get(k) ?? { x, y, planes: [], key: k };
        g.planes.push({ seat: seatOf(id), i, pos });
        m.set(k, g);
      });
    }
    return [...m.values()];
  }, [st, walk, seats, arc]);
  const legalSet = useMemo(() => new Set(myTurnMovable && myKey ? (st.legal ?? []).map((i) => `${myKey}:${i}`) : []), [myTurnMovable, myKey, st.legal]);
  const hl = st.lastMove && highlight === st.lastMove.seq ? st.lastMove : null;
  const hlXY = hl && hl.to >= 0 ? planeXY(st.players[hl.player]?.color ?? 0, hl.planes[0], hl.to) : null;
  const turnColor = st.players[st.turnRowId]?.color ?? 0;
  const cellRect = (s: Shape, inset: number): Extract<Shape, { t: 'r' }> => { const r = s as Extract<Shape, { t: 'r' }>; return { t: 'r', x: r.x + inset, y: r.y + inset, w: r.w - inset * 2, h: r.h - inset * 2 }; };

  return (
    <svg viewBox="-0.4 -0.4 17.8 17.8" className="block" style={{ height: '100%', width: 'auto', maxWidth: '100%' }} data-testid="ap-board" role="img" aria-label="飞行棋棋盘">
      <defs>
        <filter id="ap-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="0.25" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        <filter id="ap-shadow" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="0.12" stdDeviation="0.12" floodColor="#0B1B45" floodOpacity="0.45" /></filter>
        <filter id="ap-soft" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="0.08" stdDeviation="0.1" floodColor="#0B1B45" floodOpacity="0.5" /></filter>
        <radialGradient id="ap-token-shine" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stopColor="#fff" stopOpacity="0.45" /><stop offset="0.6" stopColor="#fff" stopOpacity="0" /></radialGradient>
        <linearGradient id="ap-pin" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.25" /><stop offset="1" stopColor="#000" stopOpacity="0.12" /></linearGradient>
      </defs>
      {/* 棋盘底板：一圈淡淡的深蓝圆角板，让彩色格子浮起来 */}
      <rect x="0.05" y="0.05" width="16.9" height="16.9" rx="1.1" fill="#10254F" opacity="0.35" />
      {/* 四角停机坪 */}
      {BASE_ORIGIN.map(([bx, by], c) => (
        <g key={c} filter="url(#ap-soft)">
          <rect x={bx + 0.15} y={by + 0.15} width="3.7" height="3.7" rx="0.8" fill={AP_COLORS[c].hex} stroke="#fff" strokeWidth="0.16" opacity={seats.some((s) => s.color === c) ? 1 : 0.35} />
          <rect x={bx + 0.45} y={by + 0.45} width="3.1" height="3.1" rx="0.6" fill="#fff" opacity="0.14" />
          {SLOT_OFF.map(([sx, sy], i) => (
            <g key={i}>
              <circle cx={bx + sx} cy={by + sy + 0.06} r="0.82" fill="rgba(0,0,0,0.18)" />
              <circle cx={bx + sx} cy={by + sy} r="0.78" fill="#FFFFFF" />
              <circle cx={bx + sx} cy={by + sy} r="0.5" fill="#F1F5FD" />
            </g>
          ))}
        </g>
      ))}
      {/* 航路 52 格（投影 + 顶部高光） */}
      <g filter="url(#ap-shadow)">
        {TRACK_SHAPES.map((s, i) => {
          const col = AP_COLORS[apTrackColor(i)].hex;
          const isStart = i % 13 === 0;
          const isFly = i % 13 === 3;
          const [cx, cy] = shapeCenter(s);
          return (
            <g key={i} data-testid="ap-cell">
              {s.t === 'r'
                ? (<>
                    <rect x={s.x + 0.07} y={s.y + 0.07} width={s.w - 0.14} height={s.h - 0.14} rx="0.28" fill={col} />
                    {(() => { const h = shapeCenter(s)[1] > 8.5 ? [s.y + 0.1, 0.22] : [s.y + 0.1, 0.22]; void h; return null; })()}
                    <rect x={s.x + 0.1} y={s.y + 0.1} width={s.w - 0.2} height={(s.h - 0.2) * 0.38} rx="0.2" fill="#fff" opacity="0.22" />
                  </>)
                : <polygon points={s.pts.map((p) => p.join(',')).join(' ')} fill={col} stroke={col} strokeWidth="0.14" strokeLinejoin="round" />}
              {isStart && <g transform={`translate(${cx} ${cy})`}><circle r="0.34" fill="#fff" opacity="0.9" /><path d={PLANE_PATH} fill={AP_COLORS[apTrackColor(i)].deep} transform="scale(0.62)" /></g>}
              {isFly && <circle cx={cx} cy={cy} r="0.13" fill="#fff" opacity="0.9" />}
            </g>
          );
        })}
      </g>
      {/* 终点航道 ×4（带白色虚线中线，像跑道） */}
      {[0, 1, 2, 3].map((c) => (
        <g key={c} filter="url(#ap-soft)">
          {Array.from({ length: 6 }, (_, j) => {
            const s = runwayCell(c, j) as Extract<Shape, { t: 'r' }>;
            return <rect key={j} x={s.x + 0.06} y={s.y + 0.06} width={s.w - 0.12} height={s.h - 0.12} rx="0.2" fill={AP_COLORS[c].hex} />;
          })}
          {(() => { const a = runwayCell(c, 0) as Extract<Shape, { t: 'r' }>; const b = runwayCell(c, 5) as Extract<Shape, { t: 'r' }>; const [x1, y1] = shapeCenter(a); const [x2, y2] = shapeCenter(b); return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#fff" strokeWidth="0.08" strokeDasharray="0.18 0.2" strokeLinecap="round" opacity="0.85" />; })()}
        </g>
      ))}
      {/* 飞行航线带（深色圆角 + 彩色箭头） */}
      {STRIPS.map((s, i) => {
        const chev = (cx: number, cy: number) => {
          const p = s.dir === 'r' ? `M${cx - 0.14},${cy - 0.2} L${cx + 0.1},${cy} L${cx - 0.14},${cy + 0.2}` : s.dir === 'l' ? `M${cx + 0.14},${cy - 0.2} L${cx - 0.1},${cy} L${cx + 0.14},${cy + 0.2}` : s.dir === 'd' ? `M${cx - 0.2},${cy - 0.14} L${cx},${cy + 0.1} L${cx + 0.2},${cy - 0.14}` : `M${cx - 0.2},${cy + 0.14} L${cx},${cy - 0.1} L${cx + 0.2},${cy + 0.14}`;
          return <path key={`${i}-${cx}-${cy}`} d={p} fill="none" stroke={AP_COLORS[s.color].hex} strokeWidth="0.15" strokeLinecap="round" strokeLinejoin="round" />;
        };
        const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
        return (
          <g key={i} filter="url(#ap-soft)">
            <rect x={s.x} y={s.y} width={s.w} height={s.h} rx="0.34" fill="#0E2350" stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="0.08" />
            {[0, 1, 2].map((k) => { const off = (k - 1) * 0.55; return chev(s.dir === 'r' || s.dir === 'l' ? cx + off : cx, s.dir === 'r' || s.dir === 'l' ? cy : cy + off); })}
          </g>
        );
      })}
      {/* 中央风车终点（四色三角 + 高光 + 白色飞机） */}
      <g filter="url(#ap-soft)">
        <rect x="6.92" y="6.92" width="3.16" height="3.16" rx="0.4" fill="#10254F" stroke="#fff" strokeOpacity="0.25" strokeWidth="0.1" />
        <polygon points="7,7 10,7 8.5,8.5" fill={AP_COLORS[1].hex} />
        <polygon points="10,7 10,10 8.5,8.5" fill={AP_COLORS[2].hex} />
        <polygon points="10,10 7,10 8.5,8.5" fill={AP_COLORS[3].hex} />
        <polygon points="7,10 7,7 8.5,8.5" fill={AP_COLORS[0].hex} />
        <rect x="7" y="7" width="3" height="3" fill="url(#ap-pin)" />
        <circle cx="8.5" cy="8.5" r="0.5" fill="#fff" />
        <path d={PLANE_PATH} fill="#2A6FD6" transform="translate(8.5 8.5) scale(0.9)" />
      </g>
      {/* 落点高亮 */}
      {hlXY && <circle cx={hlXY[0]} cy={hlXY[1]} r="1" fill="none" stroke="#fff" strokeWidth="0.18" opacity="0.9" filter="url(#ap-glow)" className="ap-pulse" />}
      {/* 到达终点的飞机：中央按颜色标数量 */}
      {[0, 1, 2, 3].map((c) => {
        const seat = seats.find((s) => s.color === c);
        const n = seat ? apFinished(st as ApState, seat.key) : 0;
        if (!n) return null;
        const pos = [[7.42, 7.42], [9.58, 7.42], [9.58, 9.58], [7.42, 9.58]][c];
        return <g key={c}><circle cx={pos[0]} cy={pos[1]} r="0.36" fill={AP_COLORS[c].hex} stroke="#fff" strokeWidth="0.1" /><text x={pos[0]} y={pos[1] + 0.15} fontSize="0.46" fontWeight="900" textAnchor="middle" fill="#fff">{n}</text></g>;
      })}
      {/* 跳 / 飞的弧线航线（虚线 progressively 划过）+ 小星星 */}
      {arc && (arc.kind === 'fly' || arc.kind === 'jump') && (
        <g pointerEvents="none">
          <path d={`M${arc.x1},${arc.y1} Q${(arc.x1 + arc.x2) / 2},${(arc.y1 + arc.y2) / 2 - (arc.kind === 'fly' ? 2.4 : 1.2)} ${arc.x2},${arc.y2}`} fill="none" stroke="#FFFFFF" strokeWidth="0.12" strokeDasharray="0.22 0.18" strokeLinecap="round" opacity="0.9" />
          <path d={`M${arc.x1},${arc.y1} Q${(arc.x1 + arc.x2) / 2},${(arc.y1 + arc.y2) / 2 - (arc.kind === 'fly' ? 2.4 : 1.2)} ${arc.x},${arc.y}`} fill="none" stroke="#FFE98F" strokeWidth="0.2" strokeLinecap="round" opacity="0.85" />
          {arc.kind === 'fly' && [0, 1, 2].map((k) => { const a = performance.now() / 300 + k * 2.1; return <circle key={k} cx={arc.x + Math.cos(a) * 0.55} cy={arc.y + Math.sin(a) * 0.4} r="0.09" fill="#FFF3C4" />; })}
        </g>
      )}
      {/* 飞机 */}
      {groups.map((g) => {
        const n = g.planes.length;
        return (
          <g key={g.key}>
            {g.planes.map((p, k) => {
              const off = n > 1 ? (k - (n - 1) / 2) * 0.3 : 0;
              const can = legalSet.has(`${p.seat.key}:${p.i}`);
              return (
                <g key={`${p.seat.key}-${p.i}`}>
                  {can && <circle cx={g.x} cy={g.y} r="1.02" fill={AP_COLORS[p.seat.color].hex} opacity="0.35" className="ap-pulse" />}
                  {can && <circle cx={g.x} cy={g.y} r="1.02" fill="none" stroke="#fff" strokeWidth="0.14" className="ap-pulse" />}
                  <PlaneToken x={g.x + off} y={g.y - Math.abs(off) * 0.4} seat={p.seat} size={n > 2 ? 0.5 : n > 1 ? 0.56 : 0.68} dim={p.seat.out} bob={st.turnRowId === p.seat.key && !p.seat.out && st.phase !== 'over' && !arc} />
                  {can && <circle cx={g.x} cy={g.y} r="1.1" fill="transparent" className="cursor-pointer" onClick={() => onPick(p.i)} data-testid={`ap-pick-${p.i}`}><title>移动这架飞机</title></circle>}
                </g>
              );
            })}
            {n > 1 && g.planes[0].pos >= 0 && <g transform={`translate(${g.x + 0.62} ${g.y - 0.68})`}><circle r="0.32" fill="#fff" stroke={AP_COLORS[g.planes[0].seat.color].deep} strokeWidth="0.1" /><text y="0.15" fontSize="0.44" fontWeight="900" textAnchor="middle" fill={AP_COLORS[g.planes[0].seat.color].deep}>×{n}</text></g>}
          </g>
        );
      })}
      {/* 落点特效：一圈扩散光环 + 提示字（跳 +4 / 飞 +12 / 撞！/ 到达！） */}
      {fx && (
        <g pointerEvents="none" className="ap-fx-pop" key={fx.key}>
          <circle cx={fx.x} cy={fx.y} r="0.6" fill="none" stroke={fx.kind === 'capture' ? '#FF6B6B' : '#FFFFFF'} strokeWidth="0.16" className="ap-ring" />
          {fx.kind === 'capture' && [0, 1, 2, 3, 4, 5].map((k) => { const a = (k / 6) * Math.PI * 2; return <circle key={k} className="ap-spark" cx={fx.x + Math.cos(a) * 0.5} cy={fx.y + Math.sin(a) * 0.5} r="0.1" fill="#FFD166" style={{ animationDelay: `${k * 0.03}s`, ['--sx' as string]: `${(Math.cos(a) * 1.1).toFixed(2)}px`, ['--sy' as string]: `${(Math.sin(a) * 1.1).toFixed(2)}px` }} />; })}
          {fx.kind === 'finish' && [0, 1, 2, 3, 4, 5, 6, 7].map((k) => { const a = (k / 8) * Math.PI * 2; return <circle key={k} className="ap-spark" cx={fx.x + Math.cos(a) * 0.4} cy={fx.y + Math.sin(a) * 0.4} r="0.11" fill={k % 2 ? '#FFE98F' : '#FF8FA3'} style={{ animationDelay: `${k * 0.04}s`, ['--sx' as string]: `${(Math.cos(a) * 1.2).toFixed(2)}px`, ['--sy' as string]: `${(Math.sin(a) * 1.2).toFixed(2)}px` }} />; })}
          {fx.label && (
            <g transform={`translate(${fx.x} ${fx.y - 1.25})`}>
              <rect x="-1.05" y="-0.42" width="2.1" height="0.84" rx="0.42" fill={fx.kind === 'capture' ? '#FF6B6B' : fx.kind === 'finish' ? '#F9CB3B' : '#FFFFFF'} stroke="#0B1B45" strokeOpacity="0.25" strokeWidth="0.06" />
              <text y="0.2" fontSize="0.56" fontWeight="900" textAnchor="middle" fill={fx.kind === 'capture' || fx.kind === 'finish' ? '#FFFFFF' : '#1E3E92'}>{fx.label}</text>
            </g>
          )}
        </g>
      )}
      {/* 当前行动方：停机坪角标呼吸 */}
      <circle cx={BASE_ORIGIN[turnColor][0] + 2} cy={BASE_ORIGIN[turnColor][1] + 2} r="0.18" fill="#fff" className="ap-pulse" opacity="0.9" />
    </svg>
  );
}
type ApStateLike = Pick<ApState, 'order' | 'players' | 'turnRowId' | 'legal' | 'lastMove' | 'phase'>;

/** 走子特效：落子 / 跳 / 飞 / 撞 / 到达 时在落点冒出的提示（ApBoard 渲染） */
interface ApFx { key: string; kind: 'land' | 'jump' | 'fly' | 'takeoff' | 'capture' | 'finish' | 'senthome'; x: number; y: number; label: string }
/** 弧线飞行中的棋子（覆盖它在棋盘上的位置） */
interface ApArc { key: string; x: number; y: number; x1: number; y1: number; x2: number; y2: number; kind: 'fly' | 'jump' | 'takeoff' | 'senthome' }

/**
 * 走子动画（v4.9.125 机主令「节奏偏快，加落子音效和跳 / 飞特效」）：
 * 逐格走每步 220ms（快进 90ms）；最后一跳是「跳 +4 / 虚线飞行 / 起飞」时改走一条弧线并留下航线；
 * 落地时落子音 + 落点冒提示（跳 +4 / 飞 +12 / 撞！/ 到达！），撞子、到达各有音效。
 */
function useApWalk(st: ApStateLike | null, fast: boolean, gate: () => boolean): { walk: Record<string, number>; arc: ApArc | null; highlight: number; fx: ApFx | null } {
  const [walk, setWalk] = useState<Record<string, number>>({});
  const [arc, setArc] = useState<ApArc | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [fx, setFx] = useState<ApFx | null>(null);
  const seen = useRef(0);
  const timers = useRef<number[]>([]);
  useEffect(() => {
    const mv = st?.lastMove;
    if (!mv || mv.seq === seen.current) return;
    seen.current = mv.seq;
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
    const path = (mv.path ?? []).filter((p) => p >= 0 || mv.to < 0);
    const color = st?.players[mv.player]?.color ?? 0;
    const key = `${mv.player}:${mv.planes[0]}`;
    const xy = (pos: number): [number, number] => planeXY(color, mv.planes[0], pos);
    setHighlight(mv.seq);
    setFx(null);
    const after = (ms: number, fn: () => void): void => { timers.current.push(window.setTimeout(fn, ms)); };
    const place = (pos: number): void => { const w: Record<string, number> = {}; for (const pl of mv.planes) w[`${mv.player}:${pl}`] = pos; setWalk(w); };
    const pop = (kind: ApFx['kind'], label: string, x: number, y: number): void => {
      setFx({ key: `${mv.seq}-${kind}`, kind, label, x, y });
      after(fast ? 700 : 1200, () => setFx((f) => (f && f.key === `${mv.seq}-${kind}` ? null : f)));
    };
    const land = (): void => {
      setWalk({}); setArc(null);
      if (fast) return;
      const [lx, ly] = xy(mv.to);
      if (mv.captured && mv.captured.length > 0) { sndExplosion(gate); pop('capture', '撞！', lx, ly); }
      else if (mv.kind === 'finish') { sndConfetti(gate); pop('finish', '到达！', lx, ly); }
      else if (mv.kind === 'senthome') { sndThud(gate); pop('senthome', '回基地', lx, ly); }
      else { sndThud(gate); if (mv.kind === 'jump') pop('jump', '跳 +4', lx, ly); else if (mv.kind === 'fly') pop('fly', '飞 +12', lx, ly); else pop('land', '', lx, ly); }
    };
    // 从 fromPos 到 toPos 走一条弧线（跳 / 飞 / 起飞）
    const flyArc = (fromPos: number, toPos: number, kind: ApArc['kind'], done: () => void): void => {
      const [x1, y1] = xy(fromPos);
      const [x2, y2] = xy(toPos);
      if (kind === 'fly') sndWhoosh(gate); else if (kind === 'jump') sndCombo(gate, 3); else if (kind === 'takeoff') sndWhoosh(gate);
      const dur = kind === 'fly' ? (fast ? 260 : 680) : fast ? 200 : 460;
      const t0 = performance.now();
      const lift = kind === 'fly' ? 1.7 : kind === 'takeoff' ? 1.1 : 0.9;
      const tick = (): void => {
        const t = Math.min(1, (performance.now() - t0) / dur);
        const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const x = x1 + (x2 - x1) * e, y = y1 + (y2 - y1) * e - Math.sin(Math.PI * e) * lift;
        setArc({ key, x, y, x1, y1, x2, y2, kind });
        if (t < 1) after(16, tick); else done();
      };
      tick();
    };
    const n = path.length;
    const special = mv.kind === 'jump' || mv.kind === 'fly' || mv.kind === 'takeoff';
    const stepMs = fast ? 90 : 220;
    if (n === 0) { land(); return; }
    let i = 0;
    const step = (): void => {
      i += 1;
      if (special && i === n) {
        // 最后一跳：从上一格沿弧线到终点格
        const fromPos = i >= 2 ? path[i - 2] : mv.from;
        flyArc(fromPos, path[i - 1], mv.kind === 'takeoff' ? 'takeoff' : (mv.kind as 'jump' | 'fly'), land);
        return;
      }
      place(path[i - 1]);
      if (i < n) after(stepMs, step);
      else if (mv.to < 0) flyArc(path[i - 1], mv.from < 0 ? mv.from : -1, 'senthome', land);
      else land();
    };
    step();
    after(1600, () => setHighlight(0));
  }, [st?.lastMove, fast, gate]);
  useEffect(() => () => { for (const t of timers.current) window.clearTimeout(t); }, []);
  return { walk, arc, highlight, fx };
}

// ===================== 玩家卡片（v4.9.124 机主令：头像 + 名字在左，停 / 飞 / 到 三行在右；v4.9.125 毛玻璃胶囊） =====================
interface ApTalk { text: string; at: number }
function PlayerCard({ seat, st, talk, now, align }: { seat: ApSeat; st: ApStateLike; talk?: ApTalk; now: number; align: 'l' | 'r' }) {
  const p = st.players[seat.key];
  const c = AP_COLORS[seat.color];
  const base = p ? p.planes.filter((x) => !x.done && x.pos < 0).length : 0;
  const out = p ? p.planes.filter((x) => !x.done && x.pos >= 0).length : 0;
  const done = p ? p.planes.filter((x) => x.done).length : 0;
  const isTurn = st.turnRowId === seat.key && !seat.out;
  const showTalk = !!talk && now - talk.at < 6500;
  return (
    <div className={`ap-card relative flex items-center gap-2 rounded-[20px] px-1.5 py-1.5 ${isTurn ? 'ap-glass-strong' : 'ap-glass'}`} data-testid="ap-card" style={{ width: 122 }}>
      {showTalk && (
        <div className={`ap-bubble absolute top-[-30px] z-30 max-w-[150px] whitespace-nowrap rounded-xl px-2 py-[3px] text-[10px] font-black text-[#1E3E92] shadow-[0_2px_6px_rgba(0,0,0,0.3)] ${align === 'l' ? 'left-1 rounded-bl-[3px]' : 'right-1 rounded-br-[3px]'}`} style={{ background: '#fff' }}>{talk!.text.slice(0, 16)}</div>
      )}
      <div className="flex w-[42px] shrink-0 flex-col items-center">
        <span className="relative grid h-9 w-9 place-items-center overflow-hidden rounded-full" style={{ background: seat.out ? '#6B7280' : c.hex, boxShadow: isTurn ? `0 0 0 2px #fff, 0 0 0 4px ${c.hex}` : 'none' }}>
          {seat.avatar ? <img src={seat.avatar} alt="" className="h-full w-full object-cover" /> : <Plane className="h-4 w-4 text-white" strokeWidth={2.4} />}
          {isTurn && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-[#F9CB3B] ring-2 ring-white" />}
        </span>
        <span className={`mt-[3px] w-full truncate text-center text-[9.5px] font-black leading-tight ${isTurn ? 'text-[#1E3E92]' : 'text-white'}`}>{seat.name}{seat.isMe ? '·我' : ''}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-[2px] text-[10.5px] font-black leading-none">
        <span style={{ color: isTurn ? '#1E3E92' : 'rgba(255,255,255,0.9)' }}>停{base}</span>
        <span style={{ color: isTurn ? c.deep : c.hex }}>飞{out}</span>
        <span className="text-[#F9CB3B]">到{done}</span>
      </div>
    </div>
  );
}

/**
 * 分场景说话（v4.9.125 机主令「被撞后报复宣言」「快到终点时炫耀」等）：
 * 从走子记录里挑出「该谁、说什么场景」，按戏剧性给权重（撞子 / 被撞 > 快赢了 > 连三 6 > 起飞 / 跳 / 飞 > 弹回）。
 */
function apTalkScenes(st: ApState, mv: ApMoveRec | null, nameOf: (k: string) => string): Array<{ seat: string; hint: string; weight: number }> {
  if (!mv) return [];
  const out: Array<{ seat: string; hint: string; weight: number }> = [];
  const mover = nameOf(mv.player);
  for (const c of mv.captured ?? []) out.push({ seat: c.player, hint: `你的飞机刚被 ${mover} 撞回基地——放句狠话报复 TA（符合人设，一句话）`, weight: 5 });
  if ((mv.captured ?? []).length > 0) out.push({ seat: mv.player, hint: '你刚把对手的飞机撞回了基地——得意一下（符合人设，一句话）', weight: 4 });
  if (mv.kind === 'finish') {
    const done = apFinished(st, mv.player);
    out.push({ seat: mv.player, hint: done >= 3 ? `你已经有 ${done}/4 架到达终点，马上就赢了——炫耀一下（符合人设，一句话）` : `你有一架飞机到达终点（${done}/4）——开心一下（符合人设，一句话）`, weight: done >= 3 ? 5 : 3 });
  }
  if (st.die === 6 && st.sixStreak >= 3) out.push({ seat: mv.player, hint: '你连续掷出三个 6，在外的飞机全部被送回基地——崩溃一下（符合人设，一句话）', weight: 5 });
  if (mv.kind === 'fly') out.push({ seat: mv.player, hint: '你踩到虚线格，沿虚线飞到了对面（+12）——惊叹一下（符合人设，一句话）', weight: 2 });
  else if (mv.kind === 'jump') out.push({ seat: mv.player, hint: '你落在同色格上跳到了下一格（+4）——开心一下（符合人设，一句话）', weight: 2 });
  else if (mv.kind === 'takeoff') out.push({ seat: mv.player, hint: '你掷出 6，一架飞机起飞了（符合人设，一句话）', weight: 2 });
  else if (mv.kind === 'bounce') out.push({ seat: mv.player, hint: '点数多了被弹回来了——懊恼一下（符合人设，一句话）', weight: 2 });
  else if (mv.kind === 'senthome') out.push({ seat: mv.player, hint: '你的飞机撞上迭子路障被送回基地——懊恼一下（符合人设，一句话）', weight: 3 });
  // 轮到某人（别人刚走完）：快到终点炫耀 / 四架全在基地着急
  const turn = st.turnRowId;
  const tp = st.players[turn];
  if (tp && st.phase !== 'over' && mv.player !== turn) {
    const done = apFinished(st, turn), base = tp.planes.filter((x) => !x.done && x.pos < 0).length;
    if (done >= 3) out.push({ seat: turn, hint: `你已 ${done}/4 架到达终点，这回合再送一架就赢——放句狠话（符合人设，一句话）`, weight: 3 });
    else if (base === 4 && mv.seq > 6) out.push({ seat: turn, hint: '你的四架飞机都还停在基地，一架都没起飞——着急一下（符合人设，一句话）', weight: 1 });
  }
  return out.sort((a, b) => b.weight - a.weight);
}
/** 按权重随机挑一个场景 */
function pickScene<T extends { weight: number }>(scenes: T[]): T {
  const total = scenes.reduce((a, s) => a + s.weight, 0);
  let r = Math.random() * total;
  for (const sc of scenes) { r -= sc.weight; if (r <= 0) return sc; }
  return scenes[0];
}

// ===================== 对局界面（单机 / 联机共用） =====================
interface ApPlayProps {
  st: ApStateLike & Pick<ApState, 'phase' | 'die' | 'log' | 'lastEvent' | 'winner'>;
  seats: ApSeat[];
  me: ApSeat | null;
  myTurn: boolean;
  busy: boolean;
  deadlineMs: number;
  sound: boolean;
  fast: boolean;
  onToggleSound: () => void;
  onToggleFast: () => void;
  onBack: () => void;
  onRoll: () => void;
  onPick: (plane: number) => void;
  round: number;
  toast?: string;
  talks?: Record<string, ApTalk>;
  /** 右下角信息按钮 + 右侧聊天抽屉 */
  chat?: ReactNode;
}

function ApPlay(p: ApPlayProps) {
  const { st, seats, me, myTurn } = p;
  const gate = useCallback(() => gameSoundAllOn() && p.sound, [p.sound]);
  const [now, setNow] = useState(Date.now());
  const [rolling, setRolling] = useState(false);
  useEffect(() => { const iv = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(iv); }, []);
  const leftSec = p.deadlineMs > 0 ? Math.max(0, Math.ceil((p.deadlineMs - now) / 1000)) : 0;
  const { walk, arc, highlight, fx } = useApWalk(st, p.fast, gate);
  const turnSeat = seats.find((s) => s.key === st.turnRowId) ?? null;
  const turnColor = turnSeat ? AP_COLORS[turnSeat.color] : AP_COLORS[0];
  const canRoll = myTurn && st.phase === 'roll' && !p.busy && !rolling;
  const canMove = myTurn && st.phase === 'move';
  const lastDie = useRef<number | null>(null);
  useEffect(() => { if (st.die && st.die !== lastDie.current) { lastDie.current = st.die; setRolling(false); sndWcFlip(gate); } }, [st.die, gate]);
  const roll = (): void => {
    if (!canRoll) return;
    hapticCard(); sndThud(gate);
    setRolling(true);
    p.onRoll();
    window.setTimeout(() => setRolling(false), 1200);
  };
  const pick = (plane: number): void => { if (!canMove || p.busy) return; hapticCard(); sndWcScore(gate); p.onPick(plane); };
  // 四角卡片：按颜色定位（绿左上 / 红右上 / 黄右下 / 蓝左下）
  const byColor = (c: number): ApSeat | null => seats.find((s) => s.color === c) ?? null;
  const card = (c: number, align: 'l' | 'r') => { const s = byColor(c); return s ? <PlayerCard seat={s} st={st} talk={p.talks?.[s.key]} now={now} align={align} /> : <span style={{ width: 118 }} />; };
  const myPlane = me ? st.players[me.key] : null;
  const hint = st.phase === 'over' ? '对局结束' : !myTurn ? `等 ${turnSeat?.name ?? ''} 行动…` : st.phase === 'move' ? '点棋盘上闪烁的飞机（或下面的按钮）移动' : myPlane && myPlane.planes.every((x) => x.done || x.pos < 0) ? '全部在基地——掷出 6 才能起飞' : '点骰盘掷骰';

  return (
    <div className="ap-root relative flex h-full w-full flex-col overflow-hidden text-white">
      <style>{apCss}</style>
      <SkyBg />
      <div className="relative flex shrink-0 items-center gap-2 px-2 pb-1 pt-[54px]">
        <button type="button" data-testid="ap-back" onClick={p.onBack} aria-label="返回" className="ap-glass grid h-9 w-9 shrink-0 place-items-center rounded-full text-white transition active:scale-95"><ChevronLeft className="h-5 w-5" strokeWidth={2.6} /></button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-[14px] font-black leading-[1.1]">飞行棋 · 第 {p.round} 轮</p>
          <p className="text-[9px] font-bold leading-[1.1] text-white/60" data-testid="ap-alive">{seats.filter((s) => !s.out).length} 人在桌</p>
        </div>
        <button type="button" aria-label={p.sound ? '关闭音效' : '开启音效'} data-testid="ap-sound" onClick={p.onToggleSound} className="ap-glass grid h-9 w-9 shrink-0 place-items-center rounded-full text-white transition active:scale-95">{p.sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}</button>
        <button type="button" aria-label={p.fast ? '关闭快进' : '开启快进'} aria-pressed={p.fast} data-testid="ap-fast" onClick={p.onToggleFast} className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-95 ${p.fast ? 'ap-glass-gold text-[#5b4212]' : 'ap-glass text-white'}`}><FastForward className="h-4 w-4" strokeWidth={2.4} /></button>
        {p.deadlineMs > 0 && st.phase !== 'over' ? (
          <span className={`ap-glass rounded-full px-2.5 py-1 text-[12px] font-black tabular-nums ${leftSec <= 10 ? 'ap-glass-red text-white' : 'text-white'}`} data-testid="ap-timer">{leftSec}s</span>
        ) : <span className="ap-glass rounded-full px-2.5 py-1 text-[11px] font-black text-white/70">等待</span>}
      </div>

      {/* 回合横幅 */}
      <div className="relative flex shrink-0 flex-col items-center pb-0.5">
        <span className="ap-glass rounded-full px-4 py-[3px] text-[13px] font-black" style={{ background: `${turnColor.hex}CC`, color: turnColor.ink }} data-testid="ap-turn-banner">{AP_COLOR_NAMES[turnSeat?.color ?? 0]}回合</span>
        <span className="mt-[2px] text-[9.5px] font-bold text-white/70">{st.phase === 'over' ? `${seats.find((s) => s.key === st.winner)?.name ?? ''} 获胜` : st.die ? `掷出 ${st.die}${st.die === 6 ? ' · 再掷一次' : ''} · 目标 ×4` : '掷 6 起飞 · 同色跳跃 · 虚线飞行 · 目标 ×4'}</span>
      </div>

      {/* 棋盘组：上排卡片 + 棋盘 + 下排（卡片 + 骰盘），整体居中，卡片贴着棋盘四角 */}
      <div className="relative mx-auto flex min-h-0 w-full max-w-[520px] flex-1 flex-col justify-center px-1.5">
        <div className="relative flex shrink-0 items-end justify-between pb-0.5">{card(0, 'l')}<span style={{ width: 132 }} />{card(1, 'r')}</div>
        <div className="relative mx-auto" style={{ height: 'min(100%, calc(100vw - 16px))', aspectRatio: '1 / 1' }}>
          <ApBoard st={st} seats={seats} myKey={me?.key ?? null} myTurnMovable={canMove} onPick={pick} walk={walk} highlight={highlight} arc={arc} fx={fx} />
        </div>
        <div className="relative flex shrink-0 items-start justify-between pt-0.5">
          {card(3, 'l')}
          {/* 骰盘（v4.9.125 机主令「毛玻璃胶囊」：淡黄毛玻璃胶囊 + 简约白骰） */}
          <button
            type="button"
            data-testid="ap-roll"
            aria-label="掷骰"
            disabled={!canRoll}
            onClick={roll}
            className={`ap-tray relative mx-1 grid h-[70px] w-[136px] shrink-0 place-items-center rounded-[24px] transition active:translate-y-[2px] disabled:active:translate-y-0 ${canRoll ? 'ap-tray-pulse' : 'opacity-80'}`}
          >
            <span className="absolute inset-x-[10px] top-[8px] h-[48px] rounded-full bg-white/30" />
            <span className="relative ap-die-pop" key={`d${st.die ?? 'x'}`}><DieFace n={rolling ? null : st.die} size={52} rolling={rolling} /></span>
          </button>
          {card(2, 'r')}
        </div>
      </div>

      {/* 日志条 */}
      <div className="ap-glass relative mx-1.5 mt-1 shrink-0 rounded-full px-3 py-1" data-testid="ap-log">
        {st.log.slice(-2).map((l, i, arr) => <p key={l.seq} className="truncate text-[10px] font-bold leading-[1.35] text-white/85" data-testid={i === arr.length - 1 ? 'ap-last-event' : 'ap-log-line'}>{l.text}</p>)}
      </div>
      {/* 操作区 */}
      <div className="relative shrink-0 px-2 pb-[max(10px,env(safe-area-inset-bottom))] pt-1.5">
        {canMove && (
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto" data-testid="ap-move-row">
            {st.legal.map((i) => {
              const pl = myPlane?.planes[i];
              return (
                <button key={i} type="button" disabled={p.busy} onClick={() => pick(i)} data-testid={`ap-move-${i}`} className="ap-glass-strong flex shrink-0 items-center gap-1 rounded-full px-3 py-2 text-[12.5px] font-black text-[#1E3E92] transition active:scale-95 disabled:opacity-50">
                  <Plane className="h-3.5 w-3.5" strokeWidth={2.4} />{pl && pl.pos < 0 ? '起飞' : `前进 ${st.die} 步`}（{i + 1} 号）
                </button>
              );
            })}
          </div>
        )}
        {!canMove && <p className="py-1 text-center text-[11px] font-bold text-white/65" data-testid="ap-hint">{hint}</p>}
        {p.toast && <Toast text={p.toast} />}
      </div>
      {p.chat}
    </div>
  );
}

function Toast({ text }: { text: string }) {
  return <span className="ap-pop pointer-events-none absolute left-1/2 top-[-30px] -translate-x-1/2 whitespace-nowrap rounded-full bg-white/95 px-3 py-1 text-[11.5px] font-black text-[#1E3E92] shadow-lg">{text}</span>;
}

// ===================== 主 App =====================
const STRANGER_POOL: StrangerProfile[] = [
  { name: '机长阿飞', persona: '退役飞行员，爱讲飞行术语，输了爱找天气借口', expressStyle: '爽朗', occupation: '飞行员' },
  { name: '空姐小云', persona: '温柔但好胜，喜欢说「祝您旅途愉快」然后把你撞回基地', expressStyle: '温柔带刀', occupation: '空乘' },
  { name: '地勤老李', persona: '碎碎念的老地勤，记性极好，谁撞过他都记着', expressStyle: '唠叨', occupation: '地勤' },
  { name: '旅行家小米', persona: '走南闯北的旅行博主，什么都见过，输赢都笑', expressStyle: '轻松', occupation: '旅行博主' },
  { name: '塔台管制员', persona: '一板一眼，说话像发布指令', expressStyle: '简洁', occupation: '管制员' },
];

/** 联系人 → AI 成员摘要（gameAiChatReply / gameMemoryWrite 用） */
function contactMember(id: string, name: string, c: ContactRecord): GameAiMemberLite {
  return { id, name, localCharId: c.id, snapshot: { persona: c.persona, background: c.background, expressStyle: c.expressStyle, occupation: c.occupation, gender: c.gender, age: c.age, region: c.region, relation: c.relation, nickname: c.nickname } };
}
function strangerMember(id: string, name: string, s: StrangerProfile): GameAiMemberLite {
  return { id, name, localCharId: null, snapshot: { persona: s.persona, expressStyle: s.expressStyle, occupation: s.occupation } };
}

export default function AeroplaneApp() {
  const closeApp = useUI((s) => s.closeApp);
  const profile = useSettings((s) => s.profile);
  const [phase, setPhase] = useState<'setup' | 'play'>('setup');
  const [candidates, setCandidates] = useState<ContactRecord[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState('');
  const [matchSize, setMatchSize] = useMatchSize('aeroplane');
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number; size: number; before: string | null } | null>(null);
  const [fast, setFast] = useState(false);
  useEffect(() => { setFast(readGameAiFast()); }, []);
  const toggleFast = useCallback(() => { setFast((v) => { const n = !v; writeGameAiFast(n); return n; }); }, []);
  const gate = useCallback(() => gameSoundAllOn() && sound, [sound]);
  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(''), 1900); }, []);
  useEffect(() => { setSound(localStorage.getItem('ap-sound') !== '0'); }, []);
  useEffect(() => {
    if (phase !== 'setup') return;
    void (async () => { try { const all = await listContacts(); setCandidates(all.filter((c) => c.kind === 'char').slice(0, 12)); } catch { /* 空 */ } })();
  }, [phase]);
  const toggleSound = useCallback(() => { setSound((v) => { const n = !v; try { localStorage.setItem('ap-sound', n ? '1' : '0'); } catch { /* 忽略 */ } return n; }); }, []);
  const myName = profile.name?.trim() || '你';

  // ================= 联机 =================
  const gameRoom = useOnline((s) => s.gameRoom);
  const [roomBusy, setRoomBusy] = useState(false);
  const [inviteSheet, setInviteSheet] = useState(false);
  const apRoom = gameRoom?.kind === 'aeroplane' ? gameRoom : null;
  const apView = (apRoom?.aeroplane ?? null) as ApState | null;
  const apChatRaw = useOnline((s) => (apRoom ? s.msgs[`k:${apRoom.id}`] ?? null : null));
  const apChat = apChatRaw ?? [];
  const [talks, setTalks] = useState<Record<string, ApTalk>>({});
  const [onlineChatInput, setOnlineChatInput] = useState('');
  useEffect(() => { if (matchState && gameRoom?.id && gameRoom.id !== matchState.before) setMatchState(null); }, [gameRoom?.id, matchState]);
  const roomAction = useCallback(async (act: string, payload: Record<string, unknown> = {}) => {
    if (!apRoom || roomBusy) return;
    setRoomBusy(true);
    try {
      const r = (await onlineApi.gameCall(act, { roomId: apRoom.id, ...payload })) as { room?: GameRoomView };
      if (r?.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '操作失败');
    } finally { setRoomBusy(false); }
  }, [apRoom, roomBusy, showToast]);
  const createRoom = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try { const r = await onlineApi.gameCreate('aeroplane'); if (r.room) useOnline.getState().setGameRoom(r.room); }
    catch (e) { showToast((e as Error).message || '建房失败'); }
    finally { setRoomBusy(false); }
  }, [roomBusy, showToast]);
  const match = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try {
      const r = await onlineApi.gameMatch('aeroplane', matchSize);
      if (r.room) { useOnline.getState().setGameRoom(r.room); showToast('匹配成功，开桌！'); }
      else setMatchState({ open: true, players: r.players ?? 1, at: Date.now(), size: r.size ?? matchSize, before: useOnline.getState().gameRoom?.id ?? null });
    } catch (e) { showToast((e as Error).message || '匹配失败'); }
    finally { setRoomBusy(false); }
  }, [roomBusy, showToast, matchSize]);
  const cancelMatch = useCallback(async () => { await onlineApi.gameCancelMatch('aeroplane').catch(() => undefined); setMatchState(null); }, []);

  // 断线自愈
  const resyncRef = useRef(false);
  useEffect(() => {
    if (!apRoom || apRoom.status !== 'playing') return;
    const resync = (): void => {
      if (resyncRef.current) return;
      resyncRef.current = true;
      void onlineApi.game().then((r) => { if (r.room?.id === apRoom.id) useOnline.getState().setGameRoom(r.room); }).catch(() => undefined).finally(() => { resyncRef.current = false; });
    };
    const iv = window.setInterval(resync, 15_000);
    const onVis = (): void => { if (document.visibilityState === 'visible') resync(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', onVis); };
  }, [apRoom?.id, apRoom?.status]);

  // AI 归属代跑（掷骰 / 选机）+ 看门狗
  const aiRanRef = useRef('');
  const watchRef = useRef('');
  useEffect(() => {
    if (!apRoom || apRoom.status !== 'playing' || !apView) return;
    const myAi = apRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    const ai = myAi.find((a) => a.id === apView.turnRowId);
    if (ai) {
      const key = `${apRoom.id}:${apView.turnSeq}:${apView.phase}:${apView.seq}`;
      if (aiRanRef.current !== key) {
        aiRanRef.current = key;
        void (async () => {
          await sleep(fast ? 160 : 900 + Math.random() * 800);
          if (apView.phase === 'roll') await onlineApi.gameCall('apRoll', { roomId: apRoom.id, memberRowId: ai.id }).catch(() => undefined);
          else if (apView.phase === 'move') {
            const pick = apPickMove(apView, ai.id);
            if (pick >= 0) await onlineApi.gameCall('apMove', { roomId: apRoom.id, memberRowId: ai.id, plane: pick }).catch(() => undefined);
          }
        })();
      }
    }
    const limit = AP_PHASE_SECONDS[apView.phase] ?? 30;
    const leftMs = apView.phaseAt + limit * 1000 - Date.now();
    const wKey = `${apRoom.id}:${apView.turnSeq}:${apView.phase}:${apView.seq}`;
    if (leftMs <= 0 && watchRef.current !== wKey) {
      watchRef.current = wKey;
      void onlineApi.gameCall('apTimeup', { roomId: apRoom.id }).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apRoom, apView, fast]);

  // 聊天消息 → 卡片气泡
  useEffect(() => {
    if (!apRoom) return;
    for (const m of apChat.slice(-8)) {
      if (m.senderKind === 'ai' && m.senderId) setTalks((t) => (t[m.senderId]?.text === m.content ? t : { ...t, [m.senderId]: { text: m.content, at: Date.now() } }));
    }
  }, [apRoom, apChat]);

  // AI 按人设 / 记忆 / 牌局冒话（v4.9.125 分场景：被撞报复、撞子得意、快到终点炫耀、起飞 / 跳 / 飞、弹回、连三 6；快进时少说）
  const aiTalkRef = useRef(0);
  useEffect(() => {
    if (!apRoom || apRoom.status !== 'playing' || !apView) return;
    const mv = apView.lastMove;
    if (!mv || mv.seq === aiTalkRef.current) return;
    aiTalkRef.current = mv.seq;
    const myAi = apRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    if (myAi.length === 0) return;
    const nameOf = (k: string): string => apRoom.members.find((m) => m.id === k)?.name ?? '对手';
    const scenes = apTalkScenes(apView, mv, nameOf).filter((sc) => myAi.some((m) => m.id === sc.seat));
    if (scenes.length === 0) return;
    if (Math.random() > (fast ? 0.2 : 0.6)) return;
    const scene = pickScene(scenes);
    const ai = myAi.find((m) => m.id === scene.seat);
    if (!ai) return;
    const member: GameAiMemberLite = { id: ai.id, name: ai.name, localCharId: ai.localCharId, snapshot: ai.snapshot };
    void (async () => {
      await sleep(fast ? 150 : 900 + Math.random() * 900);
      const p = apView.players[ai.id];
      const segs = await gameAiChatReply(member, {
        gameName: '飞行棋',
        gameContext: `飞行棋牌局最新事件：${apView.lastEvent}（我在基地 ${p?.planes.filter((x) => !x.done && x.pos < 0).length ?? 0} 架、在外 ${p?.planes.filter((x) => !x.done && x.pos >= 0).length ?? 0} 架、已到达 ${p ? apFinished(apView, ai.id) : 0} 架）。【此刻】${scene.hint}`,
        history: apChat.filter((m) => m.kind !== 'system' && m.senderKind !== 'system').slice(-16).map((m) => ({ name: m.senderName || '牌友', text: m.content, from: (m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system') as 'ai' | 'user' | 'system' })),
        trigger: { name: '系统', text: apView.lastEvent, from: 'system' as const },
        roster: apRoom.members.map((m) => `${m.name}（${m.kind === 'ai' ? 'AI机友' : '真人'}）`).join('、'),
      }, { replyCount: 1 }).catch(() => [] as string[]);
      if (segs.length > 0) {
        const res = await onlineApi.gameChatSendAi(apRoom.id, ai.id, 'text', segs[0].slice(0, 40)).catch(() => null);
        if (res) useOnline.getState().appendMsg(res.message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apRoom, apView, fast]);

  // 联机记档 + 记入记忆（一次性）
  const onlineRecordedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!apRoom || apRoom.status !== 'ended') return;
    if (onlineRecordedRef.current === apRoom.id) return;
    onlineRecordedRef.current = apRoom.id;
    try {
      const result = (apRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number; finished?: number }>; winnerName?: string; interrupted?: boolean };
      const membersNow = apRoom.members;
      const myMember = membersNow.find((m) => m.isMe);
      const mine = result.ranking?.find((x) => myMember && x.memberId === myMember.id);
      recordGameResult({
        kind: 'aeroplane', rank: mine?.rank ?? 2, total: membersNow.length,
        delta: (mine?.rank ?? 2) === 1 ? 10 + membersNow.length * 3 : 2, outcome: mine?.rank === 1 ? 'win' : 'loss',
        players: membersNow.filter((m) => !m.isMe).map((m) => ({ name: m.name, avatar: m.avatar || undefined })),
        note: `联机 · 第 ${mine?.rank ?? '?'} 名 · 到达 ${mine?.finished ?? 0} 架`,
      });
      // v4.9.124 机主令「也要记入记忆」：有联系人的 AI 机友把这局记进记忆库
      for (const m of membersNow) {
        if (m.kind !== 'ai' || !m.localCharId) continue;
        const r = result.ranking?.find((x) => x.memberId === m.id);
        gameMemoryWrite({ id: m.id, name: m.name, localCharId: m.localCharId, snapshot: m.snapshot }, {
          gameName: '飞行棋', ownerName: profile.name ?? undefined, roomId: apRoom.id,
          summary: `这局飞行棋我第 ${r?.rank ?? '?'} 名，送达 ${r?.finished ?? 0} 架飞机，赢家是 ${result.winnerName ?? '?'}`,
        });
      }
    } catch { /* 记档不影响结算 */ }
  }, [apRoom, profile.name]);

  const seatsOf = useCallback((members: Array<{ id: string; name: string; avatar: string; isMe: boolean; kind: string }>, st: ApState | null): ApSeat[] => {
    if (!st) return [];
    return members.filter((m) => st.players[m.id]).map((m) => ({ key: m.id, name: m.isMe ? myName : m.name, avatar: m.isMe && profile.avatar ? profile.avatar : (m.avatar || strangerAvatarFor(m.name)), color: st.players[m.id]?.color ?? 0, isMe: m.isMe, isAi: m.kind === 'ai', out: st.players[m.id]?.out ?? false }));
  }, [myName, profile.avatar]);

  const addAi = useCallback((roomId: string, names: string[]) => {
    const pool = pickStrangersFor('aeroplane', 1, names)[0] ?? STRANGER_POOL[Math.floor(Math.random() * STRANGER_POOL.length)];
    void onlineApi.gameAddAi(roomId, { name: pool.name, avatar: strangerAvatarFor(pool.name), persona: pool.persona, expressStyle: pool.expressStyle, occupation: pool.occupation }).then(() => showToast('AI 机友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
  }, [showToast]);

  // ================= 联机房·等待大厅 =================
  if (apRoom && apRoom.status === 'waiting') {
    const seats = [...apRoom.members].sort((a, b) => a.seat - b.seat);
    const iAmHost = apRoom.hostUserId === (useOnline.getState().me?.userId ?? '');
    const canAdd = seats.length < matchSizeMax('aeroplane');
    const friends = useOnline.getState().friends ?? [];
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden text-white">
        <style>{apCss}</style>
        <SkyBg />
        <div className="relative flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: apRoom.id }).catch(() => undefined); }} aria-label="退出联机房" className="grid h-9 w-9 place-items-center rounded-full bg-white text-[#2A6FD6] shadow-[0_2px_6px_rgba(0,0,0,0.25)] transition active:scale-95"><ChevronLeft className="h-5 w-5" strokeWidth={2.4} /></button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">飞行棋 · 联机房</p>
            <p className="text-[10.5px] font-bold text-white/60">2-{matchSizeMax('aeroplane')} 人桌 · 人不够自动补 AI 机友</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/20"><Plane className="h-4.5 w-4.5 text-white" strokeWidth={2.2} /></span>
        </div>
        <div className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          <div className="mt-2 flex flex-col gap-2">
            {seats.map((m) => (
              <div key={m.id} className="flex items-center gap-3 rounded-2xl bg-white/10 px-4 py-3 ring-1 ring-white/15">
                {m.avatar ? <img src={m.avatar} alt="" className="h-10 w-10 rounded-full object-cover ring-2 ring-white/70" /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-[#4FB3F0] text-[14px] font-black ring-2 ring-white/70">{(m.name || '友').slice(0, 1)}</span>}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-black">{m.name}{m.isMe ? '（我）' : ''}</p>
                  <p className="text-[10px] font-bold text-white/55">{m.kind === 'ai' ? 'AI 机友' : '同桌'}</p>
                </div>
                {m.userId === apRoom.hostUserId && <span className="rounded-full bg-[#F9CB3B] px-2 py-0.5 text-[10px] font-black text-[#5b4212]">房主</span>}
                {m.kind === 'ai' && iAmHost && <button type="button" onClick={() => { void roomAction('removeMember', { memberRowId: m.id }); }} className="rounded-full border border-white/30 px-2 py-0.5 text-[10px] font-black text-white/70 active:scale-95">请离桌</button>}
              </div>
            ))}
          </div>
          <div className="relative mt-4 rounded-2xl bg-white/10 p-4 ring-1 ring-white/15">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F9CB3B] px-3 py-[2px] text-[11px] font-black text-[#5b4212]">玩法 · 五步看懂</span>
            <ol className="mt-1 flex flex-col gap-1 text-[12px] font-bold leading-relaxed text-white/85">
              <li>[一] 起飞：掷出 6 才能从停机坪起飞；掷出 6 可以再掷一次</li>
              <li>[二] 跳跃：落在自己颜色的格子，跳到下一个同色格（+4）</li>
              <li>[三] 飞行：踩到带虚线的同色格，沿虚线飞到对面同色格（+12）</li>
              <li>[四] 撞子：停在敌机所在格，敌机回基地；两架叠成「迭子」一起走、不怕撞</li>
              <li>[五] 终点：绕场一周进航道，必须恰好走到中心；多了往回退</li>
              <li className="text-[#F9CB3B]">连掷三个 6：在外面的飞机全部回基地；先把 4 架送到终点者胜</li>
            </ol>
          </div>
          <div className="mt-4 flex gap-2.5">
            <button type="button" data-testid="ap-invite-open" disabled={!iAmHost || !canAdd} onClick={() => setInviteSheet(true)} className="flex-1 rounded-full bg-white py-2.5 text-[13px] font-black text-[#1E3E92] shadow-[2px_2px_0_rgba(0,0,0,0.3)] transition active:scale-[0.97] disabled:opacity-40"><Send className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />邀请好友</button>
            <button type="button" data-testid="ap-add-ai" disabled={!iAmHost || !canAdd || roomBusy} onClick={() => addAi(apRoom.id, seats.map((s) => s.name))} className="flex-1 rounded-full bg-white py-2.5 text-[13px] font-black text-[#1E3E92] shadow-[2px_2px_0_rgba(0,0,0,0.3)] transition active:scale-[0.97] disabled:opacity-40"><Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />拉 AI 机友</button>
          </div>
          {iAmHost ? (
            <button type="button" data-testid="ap-online-start" disabled={roomBusy} onClick={() => { hapticCard(); void onlineApi.gameStart(apRoom.id, matchSize).then((r) => { if (r.room) useOnline.getState().setGameRoom(r.room); }).catch((e: Error) => showToast(e.message || '开局失败')); }} className="mt-2.5 w-full rounded-full bg-[#F9CB3B] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(0,0,0,0.35)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">开始对局（{seats.length} 人在桌{seats.length < matchSize ? ` · 补到 ${matchSize} 人桌` : ''}）</button>
          ) : <p className="mt-3 text-center text-[12px] font-bold text-white/60">等房主开局…</p>}
          {toast && <Toast text={toast} />}
        </div>
        {inviteSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setInviteSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4 text-[#2b2620]" onClick={(e) => e.stopPropagation()} data-testid="ap-invite-sheet">
              <p className="text-center text-[14px] font-black">邀请好友进飞行棋房间</p>
              <div className="mt-3 flex flex-col gap-2">
                {friends.map((f) => (
                  <button key={f.userId} type="button" onClick={() => { void onlineApi.gameInvite(apRoom.id, f.userId).then(() => showToast(`已邀请 ${f.nickname || '好友'}`)).catch(() => showToast('邀请失败')); setInviteSheet(false); }} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/85 px-4 py-2.5 text-left transition active:scale-[0.98]" data-testid="ap-invite-friend">
                    {f.avatar ? <img src={f.avatar} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black ring-2 ring-[#2b2620]">{(f.nickname || '友').slice(0, 1)}</span>}
                    <span className="flex-1 truncate text-[13.5px] font-black">{f.nickname || f.userId.slice(-6)}</span>
                    <Send className="h-4 w-4 text-[#C88A18]" strokeWidth={2.3} />
                  </button>
                ))}
                {friends.length === 0 && <p className="py-6 text-center text-[12px] font-bold text-[#2b2620]/45">还没有联机好友——去联机大厅加好友后再来</p>}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ================= 联机房·对局 =================
  if (apRoom && apRoom.status === 'playing' && apView) {
    const members = [...apRoom.members].sort((a, b) => a.seat - b.seat);
    const seats = seatsOf(members, apView);
    const me = seats.find((s) => s.isMe) ?? null;
    const myTurn = !!me && apView.turnRowId === me.key && !me.out;
    const avatarById = new Map(members.map((m) => [m.id, m.avatar || strangerAvatarFor(m.name)]));
    const chatLines: SideChatLine[] = apChat.map((m) => ({
      id: m.id, name: m.senderName || '牌友', text: m.content,
      system: m.kind === 'system' || m.senderKind === 'system',
      me: m.senderId === me?.key,
      avatar: m.senderId ? avatarById.get(m.senderId) ?? null : null,
    }));
    return (
      <ApPlay
        st={apView}
        seats={seats}
        me={me}
        myTurn={myTurn}
        busy={roomBusy}
        deadlineMs={apView.phaseAt + (AP_PHASE_SECONDS[apView.phase] ?? 30) * 1000}
        sound={sound}
        fast={fast}
        onToggleSound={toggleSound}
        onToggleFast={toggleFast}
        round={Math.max(1, Math.floor((apView.turnSeq - 1) / Math.max(1, seats.filter((s) => !s.out).length)) + 1)}
        onBack={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: apRoom.id }).catch(() => undefined); }}
        onRoll={() => { void roomAction('apRoll', { memberRowId: me?.key }); }}
        onPick={(plane) => { void roomAction('apMove', { memberRowId: me?.key, plane }); }}
        toast={toast}
        talks={talks}
        chat={<GameSideChat lines={chatLines} input={onlineChatInput} onInput={setOnlineChatInput} theme="night" testidPrefix="ap" placeholder="牌桌聊天…" onSend={() => {
          if (!onlineChatInput.trim() || !me) return;
          const text = onlineChatInput.trim().slice(0, 60);
          void onlineApi.gameChatSend(apRoom.id, 'text', text).then((r) => { useOnline.getState().appendMsg(r.message); setTalks((t) => ({ ...t, [me.key]: { text: text.slice(0, 20), at: Date.now() } })); setOnlineChatInput(''); }).catch(() => undefined);
        }} />}
      />
    );
  }

  // ================= 联机房·结算 =================
  if (apRoom && apRoom.status === 'ended') {
    const result = (apRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number; finished?: number }>; winnerName?: string; interrupted?: boolean };
    const myMember = apRoom.members.find((m) => m.isMe);
    const myRank = result.ranking?.find((x) => myMember && x.memberId === myMember.id)?.rank ?? 0;
    return (
      <div className="relative fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6">
        <style>{apCss}</style>
        <SkyBg />
        <ConfettiBurst burst={myRank === 1 ? 1 : 0} />
        <div className="wc-in relative w-full max-w-[360px]">
          <div className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-[3px_3px_0_rgba(0,0,0,0.3)]">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#F9CB3B]"><Plane className="h-5 w-5 text-[#1E3E92]" strokeWidth={2.3} /></span>
            <div>
              <p className="text-[16px] font-black text-[#1E3E92]">{result.interrupted ? '对局中断' : myRank === 1 ? '4 架飞机全部送达，你赢了！' : '对局结束'}</p>
              <p className="mt-0.5 text-[11.5px] font-bold text-[#1E3E92]/60">赢家：{result.winnerName || '—'}</p>
            </div>
          </div>
          {!!result.ranking?.length && (
            <div className="mt-3 rounded-2xl bg-white/15 p-3.5 ring-1 ring-white/20">
              <p className="text-[12px] font-black text-white/80">名次（先到达 4 架者胜；其余按到达数 / 进度）</p>
              <div className="mt-2 flex flex-col gap-1.5">
                {result.ranking.map((r) => (
                  <div key={r.memberId} className="flex items-center justify-between rounded-xl bg-white/90 px-3 py-2" data-testid="ap-online-rank-row">
                    <span className="text-[13.5px] font-black text-[#1E3E92]">{r.rank}. {r.name}{myMember && r.memberId === myMember.id ? '（我）' : ''}</span>
                    <span className="text-[10.5px] font-black text-[#C73E3E]">到达 {r.finished ?? 0} 架</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => { hapticCard(); void roomAction('restart'); }} className="flex-1 rounded-full bg-white py-3 text-[14px] font-black text-[#1E3E92] shadow-[2px_2px_0_rgba(0,0,0,0.3)] transition active:scale-95"><RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局</button>
            <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: apRoom.id }).catch(() => undefined); }} className="flex-1 rounded-full bg-[#F9CB3B] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(0,0,0,0.3)] transition active:scale-95">退出</button>
          </div>
        </div>
      </div>
    );
  }

  // ================= 单机 / 开局页 =================
  return (
    <LocalGame
      phase={phase}
      setPhase={setPhase}
      candidates={candidates}
      picked={picked}
      setPicked={setPicked}
      profile={profile}
      gate={gate}
      showToast={showToast}
      toast={toast}
      sound={sound}
      setSound={setSound}
      closeApp={closeApp}
      onCreateRoom={() => { hapticCard(); void createRoom(); }}
      onMatch={() => { hapticCard(); void match(); }}
      roomBusy={roomBusy}
      matchSize={matchSize}
      onMatchSize={setMatchSize}
      fast={fast}
      onToggleFast={toggleFast}
      overlay={matchState?.open ? (
        <GameMatchOverlay gameName="飞行棋" players={matchState.players} startedAt={matchState.at} target={matchState.size} kind="aeroplane" myAvatar={profile.avatar || undefined} myName={profile.name || undefined} onCancel={() => void cancelMatch()} />
      ) : undefined}
    />
  );
}

// ===================== 单机对局 =====================
interface LocalGameProps {
  phase: 'setup' | 'play';
  setPhase: (p: 'setup' | 'play') => void;
  candidates: ContactRecord[];
  picked: string[];
  setPicked: (v: string[]) => void;
  profile: { name?: string | null; avatar?: string | null };
  gate: () => boolean;
  showToast: (m: string) => void;
  toast: string;
  sound: boolean;
  setSound: (v: boolean) => void;
  closeApp: () => void;
  onCreateRoom: () => void;
  onMatch: () => void;
  roomBusy: boolean;
  matchSize: number;
  onMatchSize: (n: number) => void;
  fast: boolean;
  onToggleFast: () => void;
  overlay?: ReactNode;
}
interface LocalPlayer { id: string; name: string; avatar: string | null; member: GameAiMemberLite }

function LocalGame(p: LocalGameProps) {
  const { phase, setPhase, candidates, picked, setPicked, profile, gate, showToast, toast, sound, setSound, closeApp, onCreateRoom, onMatch, roomBusy, matchSize, onMatchSize, fast, onToggleFast, overlay } = p;
  const myName = profile.name?.trim() || '你';
  const aiReady = useMemo(() => soupAiReady(), [phase]);
  const [players, setPlayers] = useState<LocalPlayer[]>([]);
  const [st, setSt] = useState<ApState | null>(null);
  const [burst, setBurst] = useState(0);
  const [end, setEnd] = useState<{ win: boolean } | null>(null);
  const [talks, setTalks] = useState<Record<string, ApTalk>>({});
  const [chat, setChat] = useState<SideChatLine[]>([]);
  const [chatInput, setChatInput] = useState('');
  const stRef = useRef<ApState | null>(null);
  stRef.current = st;
  const chatRef = useRef<SideChatLine[]>([]);
  chatRef.current = chat;
  const playersRef = useRef<LocalPlayer[]>([]);
  playersRef.current = players;
  const nameMap = useCallback((): Record<string, string> => { const m: Record<string, string> = { me: myName }; for (const pl of players) m[pl.id] = pl.name; return m; }, [players, myName]);
  const apply = useCallback((fn: (s: ApState) => void): void => {
    const cur = stRef.current;
    if (!cur) return;
    const s = JSON.parse(JSON.stringify(cur)) as ApState;
    apNameResolver((id) => nameMap()[id] ?? id);
    fn(s);
    stRef.current = s;
    setSt(s);
  }, [nameMap]);
  const recordedRef = useRef(false);
  const settleIfOver = useCallback((): boolean => {
    const s = stRef.current;
    if (!s) return false;
    const winner = apWinner(s);
    if (!winner) return false;
    setEnd({ win: winner === 'me' });
    setBurst((b) => b + 1);
    if (winner === 'me') { sndConfetti(gate); hapticWin(); } else { sndThud(gate); }
    if (recordedRef.current) return true;
    recordedRef.current = true;
    try {
      const ranking = apRanking(s, (id) => nameMap()[id] ?? id);
      const mine = ranking.find((r) => r.rowId === 'me');
      recordGameResult({
        kind: 'aeroplane', rank: mine?.rank ?? 2, total: players.length,
        delta: mine?.rank === 1 ? 10 + players.length * 3 : 2, outcome: mine?.rank === 1 ? 'win' : 'loss',
        players: players.filter((x) => x.id !== 'me').map((x) => ({ name: x.name, avatar: x.avatar || undefined })),
        note: `单机 · 第 ${mine?.rank ?? '?'} 名 · 到达 ${mine?.finished ?? 0} 架`,
      });
      // v4.9.124 记入记忆：联系人扮演的 AI 机友记住这局
      for (const pl of players) {
        if (pl.id === 'me' || !pl.member.localCharId) continue;
        const r = ranking.find((x) => x.rowId === pl.id);
        gameMemoryWrite(pl.member, { gameName: '飞行棋', ownerName: profile.name ?? undefined, roomId: null, summary: `这局飞行棋我第 ${r?.rank ?? '?'} 名，送达 ${r?.finished ?? 0} 架飞机，赢家是 ${nameMap()[winner] ?? '?'}` });
      }
    } catch { /* 记档不影响游戏 */ }
    return true;
  }, [players, nameMap, gate, profile.name]);

  /** 开局：先上挑好的联系人，再按人数补陌生人 AI；头像 / 名字跟随全局（联系人按 App 头像，路人纯色圆） */
  const startGame = useCallback((size = matchSize) => {
    const want = Math.max(1, Math.min(matchSizeMax('aeroplane'), size) - 1);
    const aiPlayers: LocalPlayer[] = picked
      .map((cid) => candidates.find((c) => c.id === cid))
      .filter((c): c is ContactRecord => !!c)
      .slice(0, want)
      .map((c) => { const name = displayNameOf(c, 'wx') || c.name; return { id: `ai-${c.id}`, name, avatar: avatarFor(c, 'wx'), member: contactMember(`ai-${c.id}`, name, c) }; });
    const used = aiPlayers.map((x) => x.name);
    while (aiPlayers.length < want) {
      const s = pickStrangersFor('aeroplane', 1, [...used, ...STRANGER_POOL.map((x) => x.name).filter((n) => used.includes(n))])[0] ?? STRANGER_POOL[aiPlayers.length % STRANGER_POOL.length];
      const id = `ai-s-${aiPlayers.length}-${s.name}`;
      aiPlayers.push({ id, name: s.name, avatar: strangerAvatarFor(s.name), member: strangerMember(id, s.name, s) });
      used.push(s.name);
    }
    const me: LocalPlayer = { id: 'me', name: myName, avatar: profile.avatar ?? null, member: { id: 'me', name: myName, localCharId: null, snapshot: null } };
    const ps = [me, ...aiPlayers];
    setPlayers(ps);
    const map: Record<string, string> = {};
    for (const pl of ps) map[pl.id] = pl.name;
    apNameResolver((id) => map[id] ?? id);
    const init = apInit(ps.map((x) => x.id));
    stRef.current = init;
    setSt(init);
    setEnd(null);
    setTalks({});
    setChat([]);
    recordedRef.current = false;
    setPhase('play');
  }, [picked, candidates, profile.name, profile.avatar, setPhase, matchSize, myName]);
  const toggleSound = useCallback(() => { const n = !sound; setSound(n); try { localStorage.setItem('ap-sound', n ? '1' : '0'); } catch { /* 忽略 */ } }, [sound, setSound]);

  // 牌局上下文（给 AI 说话用）
  const gameContextOf = useCallback((event: string, pl: LocalPlayer, hint?: string): string => {
    const s = stRef.current;
    const p = s?.players[pl.id];
    const base = p?.planes.filter((x) => !x.done && x.pos < 0).length ?? 0;
    const out = p?.planes.filter((x) => !x.done && x.pos >= 0).length ?? 0;
    return `飞行棋牌局最新事件：${event}（我在基地 ${base} 架、在外 ${out} 架、已到达 ${p ? apFinished(s as ApState, pl.id) : 0} 架）${hint ? `。【此刻】${hint}` : ''}`;
  }, []);
  /** AI 按人设 + 记忆 + 牌局说一句（写进牌桌聊天 + 卡片气泡） */
  const aiSay = useCallback(async (pl: LocalPlayer, event: string, hint?: string): Promise<string> => {
    if (!aiReady) return '';
    try {
      const segs = await gameAiChatReply(pl.member, {
        gameName: '飞行棋',
        gameContext: gameContextOf(event, pl, hint),
        history: chatRef.current.filter((m) => !m.system).slice(-16).map((m) => ({ name: m.name, text: m.text, from: (m.me ? 'user' : 'ai') as 'ai' | 'user' | 'system' })),
        trigger: { name: '系统', text: event, from: 'system' as const },
        roster: playersRef.current.map((x) => `${x.name}（${x.id === 'me' ? '机主' : 'AI机友'}）`).join('、'),
      }, { replyCount: 1 });
      const line = segs[0] ? segs[0].slice(0, 40) : '';
      if (!line) return '';
      setChat((c) => [...c, { id: `ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: pl.name, text: line, avatar: pl.avatar }]);
      setTalks((t) => ({ ...t, [pl.id]: { text: line.slice(0, 16), at: Date.now() } }));
      return line;
    } catch { return ''; }
  }, [aiReady, gameContextOf]);

  // AI 回合
  const aiKey = useRef('');
  useEffect(() => {
    if (phase !== 'play' || !st || st.phase === 'over') return;
    const cur = st.players[st.turnRowId];
    if (!cur || st.turnRowId === 'me') return;
    const key = `${st.turnSeq}:${st.phase}:${st.seq}`;
    if (aiKey.current === key) return;
    aiKey.current = key;
    void (async () => {
      await sleep(fast ? 160 : 800 + Math.random() * 700);
      if (st.phase === 'roll') apply((x) => { void apRoll(x, x.turnRowId); });
      else { const pk = apPickMove(st, st.turnRowId); if (pk >= 0) apply((x) => { void apMove(x, x.turnRowId, pk); }); }
      settleIfOver();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, st, fast]);

  // 事件 → AI 冒话（v4.9.125 分场景：被撞报复 / 撞子得意 / 快到终点炫耀 / 起飞 / 跳 / 飞 / 弹回 / 连三 6）
  const talkKey = useRef(0);
  useEffect(() => {
    if (phase !== 'play' || !st || !st.lastEvent || st.phase === 'over') return;
    const mv = st.lastMove;
    if (!mv || mv.seq === talkKey.current) return;
    talkKey.current = mv.seq;
    const ai = players.filter((x) => x.id !== 'me');
    if (ai.length === 0) return;
    const names = nameMap();
    const scenes = apTalkScenes(st, mv, (k) => names[k] ?? '对手').filter((sc) => ai.some((x) => x.id === sc.seat));
    if (scenes.length === 0) return;
    if (Math.random() > (fast ? 0.25 : 0.65)) return;
    const scene = pickScene(scenes);
    const who = ai.find((x) => x.id === scene.seat);
    if (!who) return;
    void aiSay(who, st.lastEvent, scene.hint);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, st, fast, players]);

  // 开局页
  if (phase === 'setup' || !st) {
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden text-white">
        <style>{apCss}</style>
        <SkyBg />
        <div className="relative flex shrink-0 items-center gap-2 px-2 pb-1 pt-[54px]">
          <button type="button" data-testid="ap-setup-back" onClick={closeApp} aria-label="返回" className="grid h-9 w-9 place-items-center rounded-full bg-white text-[#2A6FD6] shadow-[0_2px_6px_rgba(0,0,0,0.25)] transition active:scale-95"><ChevronLeft className="h-5 w-5" strokeWidth={2.6} /></button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[17px] font-black leading-[1.1]">飞行棋</p>
            <p className="text-[10px] font-bold text-white/60">掷 6 起飞 · 同色跳跃 · 虚线飞行 · 先送 4 架到中心</p>
          </div>
          <button type="button" aria-label={sound ? '关闭音效' : '开启音效'} onClick={toggleSound} className="grid h-9 w-9 place-items-center rounded-full bg-white text-[#2A6FD6] shadow-[0_2px_6px_rgba(0,0,0,0.25)] transition active:scale-95">{sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}</button>
        </div>
        <div className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          <div className="mx-auto mt-1 w-[78%] rounded-[22px] bg-white/10 p-2 ring-1 ring-white/15"><ApBoard st={PREVIEW_STATE} seats={PREVIEW_SEATS} myKey={null} myTurnMovable={false} onPick={() => undefined} walk={{}} highlight={0} /></div>
          <div className="mt-3 rounded-2xl bg-white p-4 text-[#1E3E92] shadow-[0_4px_14px_rgba(0,0,0,0.25)]">
            <p className="text-[14px] font-black">开一桌飞行棋</p>
            <p className="mt-1 text-[11px] font-bold leading-relaxed text-[#1E3E92]/70">2-4 人（含我），人不够补 AI 机友。每人 4 架飞机，掷 6 起飞；落在同色格跳跃、虚线格飞行；撞子回基地、迭子可抵御；必须恰好走到中心，多了往回退。</p>
            {candidates.length > 0 && (
              <div className="mt-2">
                <p className="text-[11px] font-black text-[#1E3E92]/70">叫上联系人（有记忆的 AI 机友，优先上桌）</p>
                <div className="no-scrollbar mt-1 flex gap-1.5 overflow-x-auto" data-testid="ap-contact-picker">
                  {candidates.map((c) => {
                    const name = displayNameOf(c, 'wx') || c.name;
                    const on = picked.includes(c.id);
                    return (
                      <button key={c.id} type="button" data-testid={`ap-contact-${c.id}`} aria-pressed={on} onClick={() => setPicked(on ? picked.filter((x) => x !== c.id) : [...picked, c.id].slice(0, 3))} className={`flex shrink-0 items-center gap-1 rounded-full py-[3px] pl-[3px] pr-2 text-[11px] font-black transition active:scale-95 ${on ? 'bg-[#2A6FD6] text-white' : 'bg-[#EEF3FC] text-[#1E3E92]'}`}>
                        {avatarFor(c, 'wx') ? <img src={avatarFor(c, 'wx') ?? ''} alt="" className="h-5 w-5 rounded-full object-cover" /> : <span className="grid h-5 w-5 place-items-center rounded-full bg-[#4FB3F0] text-[9px] text-white">{name.slice(0, 1)}</span>}
                        <span className="max-w-[64px] truncate">{name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <MatchSizePicker kind="aeroplane" tone="cartoon" value={matchSize} onChange={onMatchSize} className="mt-2.5" />
            <div className="mt-2.5 flex gap-2">
              <button type="button" data-testid="ap-local-start" onClick={() => { hapticCard(); startGame(); }} className="flex-[1.4] rounded-full bg-[#F9CB3B] py-2.5 text-[13px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(0,0,0,0.25)] transition active:scale-[0.97] active:shadow-none"><Plane className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.4} />和 AI 机友开桌</button>
              <button type="button" data-testid="ap-setup-match" disabled={roomBusy} onClick={onMatch} className="flex-1 rounded-full bg-white py-2.5 text-[12.5px] font-black text-[#1E3E92] ring-2 ring-[#1E3E92]/15 shadow-[2px_2px_0_rgba(0,0,0,0.25)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40"><Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />匹配陌生人</button>
            </div>
            <button type="button" data-testid="ap-setup-create" disabled={roomBusy} onClick={onCreateRoom} className="mt-2 w-full rounded-full bg-white py-2.5 text-[12.5px] font-black text-[#1E3E92] ring-2 ring-[#1E3E92]/15 shadow-[2px_2px_0_rgba(0,0,0,0.25)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40"><Send className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />创建联机房（邀请好友 / 拉 AI 机友）</button>
          </div>
          <div className="mt-3 rounded-2xl bg-white/10 p-4 ring-1 ring-white/15">
            <p className="text-[12px] font-black text-white/85">玩法 · 五步看懂</p>
            <ol className="mt-1 flex flex-col gap-1 text-[11.5px] font-bold leading-relaxed text-white/80">
              <li>[一] 起飞：掷出 6 才能从停机坪起飞；掷出 6 可以再掷一次</li>
              <li>[二] 跳跃：落在自己颜色的格子，跳到下一个同色格（+4）</li>
              <li>[三] 飞行：踩到带虚线的同色格，沿虚线飞到对面同色格（+12）</li>
              <li>[四] 撞子：停在敌机所在格，敌机回基地；两架叠成「迭子」一起走、不怕撞，还能当路障</li>
              <li>[五] 终点：绕场一周进航道，必须恰好走到中心；多了往回退</li>
              <li className="text-[#F9CB3B]">连掷三个 6：在外面的飞机全部回基地；先把 4 架送到终点者胜</li>
            </ol>
          </div>
          <div className="mt-3 flex items-center justify-between rounded-2xl bg-white/10 px-4 py-2.5 ring-1 ring-white/15">
            <span className="flex items-center gap-1.5 text-[12px] font-black text-white/85"><FastForward className="h-4 w-4" strokeWidth={2.3} />快进（AI 回合更快）</span>
            <button type="button" aria-pressed={fast} data-testid="ap-setup-fast" onClick={onToggleFast} className={`rounded-full px-3 py-1 text-[11px] font-black ${fast ? 'bg-[#F9CB3B] text-[#5b4212]' : 'bg-white/20 text-white'}`}>{fast ? '开' : '关'}</button>
          </div>
        </div>
        {overlay}
        {toast && <div className="relative"><Toast text={toast} /></div>}
      </div>
    );
  }

  // 对局结束覆盖层
  if (end) {
    const ranking = apRanking(st, (id) => nameMap()[id] ?? id);
    return (
      <div className="relative fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6">
        <style>{apCss}</style>
        <SkyBg />
        <ConfettiBurst burst={burst} />
        <div className="wc-in relative w-full max-w-[360px]">
          <div className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-[3px_3px_0_rgba(0,0,0,0.3)]">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#F9CB3B]"><Plane className="h-5 w-5 text-[#1E3E92]" strokeWidth={2.3} /></span>
            <div><p className="text-[16px] font-black text-[#1E3E92]">{end.win ? '4 架飞机全部送达，你赢了！' : '对局结束'}</p><p className="mt-0.5 text-[11.5px] font-bold text-[#1E3E92]/60">赢家：{nameMap()[st.winner ?? ''] ?? '—'}</p></div>
          </div>
          <div className="mt-3 rounded-2xl bg-white/15 p-3.5 ring-1 ring-white/20">
            <p className="text-[12px] font-black text-white/80">名次</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {ranking.map((r) => <div key={r.rowId} className="flex items-center justify-between rounded-xl bg-white/90 px-3 py-2" data-testid="ap-rank-row"><span className="text-[13.5px] font-black text-[#1E3E92]">{r.rank}. {r.name}{r.rowId === 'me' ? '（我）' : ''}</span><span className="text-[10.5px] font-black text-[#C73E3E]">到达 {r.finished} 架</span></div>)}
            </div>
          </div>
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => startGame()} className="flex-1 rounded-full bg-white py-3 text-[14px] font-black text-[#1E3E92] shadow-[2px_2px_0_rgba(0,0,0,0.3)] transition active:scale-95"><RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局</button>
            <button type="button" onClick={() => setPhase('setup')} className="flex-1 rounded-full bg-[#F9CB3B] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(0,0,0,0.3)] transition active:scale-95">返回</button>
          </div>
        </div>
      </div>
    );
  }

  const seats: ApSeat[] = st.order.map((id) => {
    const pl = players.find((x) => x.id === id) ?? { id, name: id === 'me' ? myName : id, avatar: null };
    return { key: id, name: id === 'me' ? myName : pl.name, avatar: id === 'me' ? (profile.avatar ?? pl.avatar) : pl.avatar, color: st.players[id]?.color ?? 0, isMe: id === 'me', isAi: id !== 'me', out: st.players[id]?.out ?? false };
  });
  const me = seats.find((s) => s.isMe) ?? null;
  return (
    <ApPlay
      st={st}
      seats={seats}
      me={me}
      myTurn={st.turnRowId === 'me'}
      busy={false}
      deadlineMs={0}
      sound={sound}
      fast={fast}
      onToggleSound={toggleSound}
      onToggleFast={onToggleFast}
      round={Math.max(1, Math.floor((st.turnSeq - 1) / Math.max(1, seats.filter((s) => !s.out).length)) + 1)}
      onBack={() => setPhase('setup')}
      onRoll={() => { apply((x) => { void apRoll(x, 'me'); }); settleIfOver(); }}
      onPick={(plane) => { apply((x) => { void apMove(x, 'me', plane); }); settleIfOver(); }}
      toast={toast}
      talks={talks}
      chat={<GameSideChat lines={chat} input={chatInput} onInput={setChatInput} theme="night" testidPrefix="ap" placeholder="牌桌聊天…" onSend={() => {
        const text = chatInput.trim().slice(0, 60);
        if (!text) return;
        setChat((c) => [...c, { id: `me-${Date.now()}`, name: myName, text, me: true, avatar: profile.avatar ?? null }]);
        setTalks((t) => ({ ...t, me: { text: text.slice(0, 16), at: Date.now() } }));
        setChatInput('');
        // 机主说话 → 随机一位 AI 按人设 / 记忆接话
        const ai = players.filter((x) => x.id !== 'me');
        if (ai.length) void aiSay(ai[Math.floor(Math.random() * ai.length)], `牌桌上机主对大家说：「${text}」`);
      }} />}
    />
  );
}

/** 开局页展示用的静态棋盘（四色各一架在停机坪） */
const PREVIEW_STATE: ApState = apInit(['p0', 'p1', 'p2', 'p3']);
const PREVIEW_SEATS: ApSeat[] = ['p0', 'p1', 'p2', 'p3'].map((id, i) => ({ key: id, name: AP_COLOR_NAMES[i], avatar: null, color: i, isMe: false, isAi: false, out: false }));

const apCss = `
${SIDE_CHAT_CSS}
.ap-root .ap-pulse { animation: ap-pulse-kf 1.1s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
@keyframes ap-pulse-kf { 0%,100% { opacity: .55; transform: scale(1); } 50% { opacity: 1; transform: scale(1.12); } }
.ap-twinkle { animation: ap-twinkle-kf 2.8s ease-in-out infinite; }
@keyframes ap-twinkle-kf { 0%,100% { opacity: .25; } 50% { opacity: .9; } }
.ap-rolling { animation: ap-roll-kf .5s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
@keyframes ap-roll-kf { 0% { transform: rotate(0) scale(1); } 50% { transform: rotate(180deg) scale(1.15); } 100% { transform: rotate(360deg) scale(1); } }
.ap-pop { animation: ap-pop-kf .25s ease-out both; }
.ap-die-pop { animation: ap-die-pop-kf .3s cubic-bezier(.2,.9,.3,1.3) both; }
@keyframes ap-die-pop-kf { 0% { transform: scale(.6) rotate(-12deg); opacity: 0; } 100% { transform: scale(1) rotate(0); opacity: 1; } }
@keyframes ap-pop-kf { 0% { transform: translate(-50%, 6px) scale(.9); opacity: 0; } 100% { transform: translate(-50%, 0) scale(1); opacity: 1; } }
.ap-tray-pulse { animation: ap-tray-kf 1.2s ease-in-out infinite; }
@keyframes ap-tray-kf { 0%,100% { filter: drop-shadow(0 0 0 rgba(249,203,59,0)); } 50% { filter: drop-shadow(0 0 10px rgba(249,203,59,.75)); } }
.ap-bubble { animation: ap-bubble-kf .22s ease-out both; }
/* v4.9.125 毛玻璃胶囊 */
.ap-glass { background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.34); box-shadow: inset 0 1px 0 rgba(255,255,255,0.38), 0 6px 16px rgba(8,20,60,0.22); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); }
.ap-glass-strong { background: rgba(255,255,255,0.78); border: 1px solid rgba(255,255,255,0.9); box-shadow: inset 0 1px 0 rgba(255,255,255,0.9), 0 6px 16px rgba(8,20,60,0.26); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); }
.ap-glass-gold { background: rgba(249,203,59,0.88); border: 1px solid rgba(255,255,255,0.7); box-shadow: inset 0 1px 0 rgba(255,255,255,0.6), 0 6px 16px rgba(8,20,60,0.22); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); }
.ap-glass-red { background: rgba(246,94,94,0.9); border: 1px solid rgba(255,255,255,0.7); }
.ap-tray { background: linear-gradient(180deg, rgba(255,238,160,0.94) 0%, rgba(255,214,96,0.9) 100%); border: 1.5px solid rgba(255,255,255,0.85); box-shadow: inset 0 1px 0 rgba(255,255,255,0.8), 0 6px 16px rgba(8,20,60,0.28); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); }
.ap-card { transition: background .25s, box-shadow .25s; }
/* 棋子：轮到的一方轻轻浮动；螺旋桨旋转 */
.ap-bob { animation: ap-bob-kf 1.4s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
@keyframes ap-bob-kf { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-0.08px); } }
.ap-prop { animation: ap-prop-kf .35s linear infinite; transform-box: fill-box; transform-origin: center; }
@keyframes ap-prop-kf { 0% { transform: scaleX(1); } 50% { transform: scaleX(0.25); } 100% { transform: scaleX(1); } }
/* 落点特效：光环扩散、火花四溅、提示字弹出 */
.ap-ring { animation: ap-ring-kf .7s ease-out both; transform-box: fill-box; transform-origin: center; }
@keyframes ap-ring-kf { 0% { transform: scale(.4); opacity: 1; } 100% { transform: scale(2.6); opacity: 0; } }
.ap-spark { animation: ap-spark-kf .6s ease-out both; transform-box: fill-box; transform-origin: center; }
@keyframes ap-spark-kf { 0% { transform: scale(1); opacity: 1; } 100% { transform: scale(0.1) translate(var(--sx, 0), var(--sy, -0.6)); opacity: 0; } }
.ap-fx-pop { animation: ap-fx-pop-kf .3s cubic-bezier(.2,.9,.3,1.3) both; transform-box: fill-box; transform-origin: center; }
@keyframes ap-fx-pop-kf { 0% { transform: scale(.6); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
/* 背景流星 */
.ap-shooting { animation: ap-shoot-kf 7s ease-in 2s infinite; opacity: 0; }
.ap-shooting2 { animation: ap-shoot-kf 9s ease-in 5.5s infinite; opacity: 0; }
@keyframes ap-shoot-kf { 0% { transform: translate(0, 0) rotate(-28deg); opacity: 0; } 3% { opacity: .9; } 9% { transform: translate(160px, 85px) rotate(-28deg); opacity: 0; } 100% { opacity: 0; } }
@keyframes ap-bubble-kf { from { transform: translateY(6px) scale(.9); opacity: 0; } to { transform: translateY(0) scale(1); opacity: 1; } }
`;
