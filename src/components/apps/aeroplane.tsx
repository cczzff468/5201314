/**
 * 飞行棋 App（v4.9.123 机主令「再添加一个飞行棋游戏，界面要按我发给你的来」）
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
import { sndConfetti, sndThud, sndWcFlip, sndWcScore, hapticCard, hapticWin } from '@/lib/games/game-audio';
import type { ContactRecord } from '@/lib/contacts';
import { listContacts } from '@/lib/ios/contacts-store';
import { matchSizeMax } from '@/lib/games/game-kinds';
import { pickStrangersFor, type StrangerProfile } from '@/lib/games/stranger-pool';
import { readGameAiFast, writeGameAiFast } from '@/lib/games/game-ai';
import { ConfettiBurst } from './confetti-burst';
import { GameMatchOverlay } from './game-match-overlay';
import { MatchSizePicker, useMatchSize } from './match-size-picker';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import type { GameRoomView } from '@/lib/online/types';
import {
  AP_COLOR_NAMES, AP_ENTRANCE, AP_GOAL, AP_PHASE_SECONDS, AP_TRACK, apAbs, apFinished, apInit, apLeave, apMove, apNameResolver,
  apPickMove, apRanking, apRoll, apTrackColor, apWinner, type ApState,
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
  const stars = useMemo(() => Array.from({ length: 46 }, (_, i) => ({ x: (i * 37) % 100, y: (i * 53) % 70, r: 0.6 + ((i * 7) % 3) * 0.5, o: 0.35 + ((i * 3) % 5) * 0.12 })), []);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, #2A4DA6 0%, #1E3E92 42%, #17307E 100%)' }} />
      {stars.map((s, i) => <span key={i} className="ap-twinkle absolute rounded-full bg-white" style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.r * 2, height: s.r * 2, opacity: s.o, animationDelay: `${(i % 7) * 0.4}s` }} />)}
      <svg className="absolute -right-4 top-[92px] h-16 w-16" viewBox="0 0 100 100"><path d="M68 8 A46 46 0 1 0 92 60 A36 36 0 0 1 68 8Z" fill="#F7E7A0" /><circle cx="30" cy="22" r="3" fill="#F7E7A0" opacity="0.8" /></svg>
      <svg className="absolute left-0 top-0 w-full" viewBox="0 0 402 120" preserveAspectRatio="none">
        <g fill="#4B6BC8" opacity="0.55"><ellipse cx="60" cy="40" rx="70" ry="26" /><ellipse cx="130" cy="28" rx="50" ry="20" /><ellipse cx="380" cy="70" rx="90" ry="30" /><ellipse cx="320" cy="52" rx="50" ry="18" /></g>
      </svg>
      <svg className="absolute bottom-0 left-0 w-full" viewBox="0 0 402 140" preserveAspectRatio="none">
        <g fill="#3F5DBE" opacity="0.75"><ellipse cx="40" cy="120" rx="110" ry="40" /><ellipse cx="160" cy="135" rx="90" ry="34" /><ellipse cx="300" cy="118" rx="120" ry="42" /><ellipse cx="400" cy="138" rx="90" ry="36" /></g>
        <g fill="#5A78D6" opacity="0.5"><ellipse cx="110" cy="108" rx="50" ry="18" /><ellipse cx="260" cy="104" rx="46" ry="16" /></g>
      </svg>
    </div>
  );
}

// ===================== 骰子 =====================
const PIP: Record<number, Array<[number, number]>> = {
  1: [[50, 50]], 2: [[26, 26], [74, 74]], 3: [[26, 26], [50, 50], [74, 74]], 4: [[26, 26], [74, 26], [26, 74], [74, 74]],
  5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]], 6: [[26, 26], [74, 26], [26, 50], [74, 50], [26, 74], [74, 74]],
};
function DieFace({ n, size, rolling }: { n: number | null; size: number; rolling?: boolean }) {
  const v = n ?? 1;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={rolling ? 'ap-rolling' : ''} data-testid="ap-die">
      <rect x="6" y="10" width="88" height="84" rx="22" fill="rgba(0,0,0,0.18)" />
      <rect x="4" y="4" width="92" height="88" rx="22" fill="#FFFFFF" />
      <rect x="4" y="4" width="92" height="44" rx="22" fill="#F4F7FF" />
      {PIP[v].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="9" fill={v === 6 || v === 1 ? '#2A6FD6' : '#33405C'} />)}
    </svg>
  );
}

// ===================== 棋盘 =====================
interface ApSeat { key: string; name: string; avatar: string | null; color: number; isMe: boolean; isAi: boolean; out: boolean }

function PlaneToken({ x, y, seat, size = 0.62, dim }: { x: number; y: number; seat: ApSeat; size?: number; dim?: boolean }) {
  const c = AP_COLORS[seat.color] ?? AP_COLORS[0];
  const id = useMemo(() => `apc${Math.random().toString(36).slice(2, 8)}`, []);
  return (
    <g transform={`translate(${x} ${y})`} opacity={dim ? 0.45 : 1}>
      <circle r={size + 0.1} fill={c.hex} stroke="#fff" strokeWidth="0.12" />
      {seat.avatar ? (
        <>
          <clipPath id={id}><circle r={size - 0.02} /></clipPath>
          <image href={seat.avatar} x={-size} y={-size} width={size * 2} height={size * 2} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${id})`} />
        </>
      ) : (
        <circle r={size - 0.02} fill="#fff" />
      )}
      {!seat.avatar && <path d="M0,-0.36 L0.34,0.3 L0,0.16 L-0.34,0.3 Z" fill={c.deep} />}
    </g>
  );
}

function ApBoard({ st, seats, myKey, myTurnMovable, onPick, walk, highlight }: {
  st: ApStateLike; seats: ApSeat[]; myKey: string | null; myTurnMovable: boolean; onPick: (plane: number) => void; walk: Record<string, number>; highlight: number;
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
        const [x, y] = planeXY(p.color, i, pos);
        const k = pos < 0 ? `${id}:base:${i}` : `${id}:${pos}`;
        const g = m.get(k) ?? { x, y, planes: [], key: k };
        g.planes.push({ seat: seatOf(id), i, pos });
        m.set(k, g);
      });
    }
    return [...m.values()];
  }, [st, walk, seats]);
  const legalSet = useMemo(() => new Set(myTurnMovable && myKey ? (st.legal ?? []).map((i) => `${myKey}:${i}`) : []), [myTurnMovable, myKey, st.legal]);
  const hl = st.lastMove && highlight === st.lastMove.seq ? st.lastMove : null;
  const hlXY = hl && hl.to >= 0 ? planeXY(st.players[hl.player]?.color ?? 0, hl.planes[0], hl.to) : null;
  const turnColor = st.players[st.turnRowId]?.color ?? 0;

  return (
    <svg viewBox="-0.3 -0.3 17.6 17.6" className="block" style={{ height: '100%', width: 'auto', maxWidth: '100%' }} data-testid="ap-board" role="img" aria-label="飞行棋棋盘">
      <defs>
        <filter id="ap-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="0.25" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
      </defs>
      {/* 四角停机坪 */}
      {BASE_ORIGIN.map(([bx, by], c) => (
        <g key={c}>
          <rect x={bx + 0.15} y={by + 0.15} width="3.7" height="3.7" rx="0.75" fill={AP_COLORS[c].hex} stroke="#fff" strokeWidth="0.14" opacity={seats.some((s) => s.color === c) ? 1 : 0.35} />
          {SLOT_OFF.map(([sx, sy], i) => <circle key={i} cx={bx + sx} cy={by + sy} r="0.78" fill="#FFFFFF" opacity="0.92" />)}
        </g>
      ))}
      {/* 航路 52 格 */}
      {TRACK_SHAPES.map((s, i) => {
        const col = AP_COLORS[apTrackColor(i)].hex;
        const isStart = i % 13 === 0;
        const isFly = i % 13 === 3;
        const el = s.t === 'r'
          ? <rect x={s.x + 0.07} y={s.y + 0.07} width={s.w - 0.14} height={s.h - 0.14} rx="0.26" fill={col} />
          : <polygon points={s.pts.map((p) => p.join(',')).join(' ')} fill={col} stroke={col} strokeWidth="0.12" strokeLinejoin="round" />;
        const [cx, cy] = shapeCenter(s);
        return (
          <g key={i} data-testid="ap-cell">
            {el}
            {isStart && <path d={`M${cx - 0.22},${cy + 0.2} L${cx},${cy - 0.28} L${cx + 0.22},${cy + 0.2} L${cx},${cy + 0.08} Z`} fill="#fff" opacity="0.9" />}
            {isFly && <circle cx={cx} cy={cy} r="0.13" fill="#fff" opacity="0.85" />}
          </g>
        );
      })}
      {/* 终点航道 ×4 */}
      {[0, 1, 2, 3].map((c) => Array.from({ length: 6 }, (_, j) => {
        const s = runwayCell(c, j) as Extract<Shape, { t: 'r' }>;
        return <rect key={`${c}-${j}`} x={s.x + 0.06} y={s.y + 0.06} width={s.w - 0.12} height={s.h - 0.12} rx="0.18" fill={AP_COLORS[c].hex} opacity={0.95} />;
      }))}
      {/* 飞行航线带（深色 + 箭头） */}
      {STRIPS.map((s, i) => {
        const chev = (cx: number, cy: number) => {
          const p = s.dir === 'r' ? `M${cx - 0.14},${cy - 0.2} L${cx + 0.1},${cy} L${cx - 0.14},${cy + 0.2}` : s.dir === 'l' ? `M${cx + 0.14},${cy - 0.2} L${cx - 0.1},${cy} L${cx + 0.14},${cy + 0.2}` : s.dir === 'd' ? `M${cx - 0.2},${cy - 0.14} L${cx},${cy + 0.1} L${cx + 0.2},${cy - 0.14}` : `M${cx - 0.2},${cy + 0.14} L${cx},${cy - 0.1} L${cx + 0.2},${cy + 0.14}`;
          return <path key={`${i}-${cx}-${cy}`} d={p} fill="none" stroke={AP_COLORS[s.color].hex} strokeWidth="0.14" strokeLinecap="round" strokeLinejoin="round" />;
        };
        const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
        return (
          <g key={i}>
            <rect x={s.x} y={s.y} width={s.w} height={s.h} rx="0.3" fill="#10254F" />
            {[0, 1, 2].map((k) => { const off = (k - 1) * (s.dir === 'r' || s.dir === 'l' ? 0.55 : 0.55); return chev(s.dir === 'r' || s.dir === 'l' ? cx + off : cx, s.dir === 'r' || s.dir === 'l' ? cy : cy + off); })}
          </g>
        );
      })}
      {/* 中央风车终点 */}
      <g>
        <rect x="7" y="7" width="3" height="3" rx="0.35" fill="#10254F" />
        <polygon points="7,7 10,7 8.5,8.5" fill={AP_COLORS[1].hex} />
        <polygon points="10,7 10,10 8.5,8.5" fill={AP_COLORS[2].hex} />
        <polygon points="10,10 7,10 8.5,8.5" fill={AP_COLORS[3].hex} />
        <polygon points="7,10 7,7 8.5,8.5" fill={AP_COLORS[0].hex} />
        <circle cx="8.5" cy="8.5" r="0.42" fill="#fff" opacity="0.92" />
        <path d="M8.5,8.1 L8.95,8.9 L8.5,8.72 L8.05,8.9 Z" fill="#2A6FD6" />
      </g>
      {/* 落点高亮 */}
      {hlXY && <circle cx={hlXY[0]} cy={hlXY[1]} r="0.95" fill="none" stroke="#fff" strokeWidth="0.16" opacity="0.85" filter="url(#ap-glow)" className="ap-pulse" />}
      {/* 到达终点的飞机：中央按颜色标数量 */}
      {[0, 1, 2, 3].map((c) => {
        const seat = seats.find((s) => s.color === c);
        const n = seat ? apFinished(st as ApState, seat.key) : 0;
        if (!n) return null;
        const pos = [[7.55, 7.55], [9.45, 7.55], [9.45, 9.45], [7.55, 9.45]][c];
        return <g key={c}><circle cx={pos[0]} cy={pos[1]} r="0.36" fill={AP_COLORS[c].hex} stroke="#fff" strokeWidth="0.1" /><text x={pos[0]} y={pos[1] + 0.14} fontSize="0.46" fontWeight="900" textAnchor="middle" fill="#fff">{n}</text></g>;
      })}
      {/* 飞机 */}
      {groups.map((g) => {
        const n = g.planes.length;
        const mine = g.planes.some((p) => p.seat.key === myKey);
        return (
          <g key={g.key}>
            {g.planes.map((p, k) => {
              const off = n > 1 ? (k - (n - 1) / 2) * 0.28 : 0;
              const can = legalSet.has(`${p.seat.key}:${p.i}`);
              return (
                <g key={`${p.seat.key}-${p.i}`}>
                  {can && <circle cx={g.x} cy={g.y} r="0.95" fill={AP_COLORS[p.seat.color].hex} opacity="0.35" className="ap-pulse" />}
                  <PlaneToken x={g.x + off} y={g.y - Math.abs(off) * 0.4} seat={p.seat} size={n > 2 ? 0.5 : n > 1 ? 0.56 : 0.66} dim={p.seat.out} />
                  {can && <circle cx={g.x} cy={g.y} r="1.05" fill="transparent" className="cursor-pointer" onClick={() => onPick(p.i)} data-testid={`ap-pick-${p.i}`}><title>移动这架飞机</title></circle>}
                </g>
              );
            })}
            {n > 1 && g.planes[0].pos >= 0 && <g transform={`translate(${g.x + 0.55} ${g.y - 0.6})`}><circle r="0.3" fill="#fff" stroke={AP_COLORS[g.planes[0].seat.color].deep} strokeWidth="0.08" /><text y="0.14" fontSize="0.42" fontWeight="900" textAnchor="middle" fill={AP_COLORS[g.planes[0].seat.color].deep}>×{n}</text></g>}
          </g>
        );
      })}
      {/* 当前行动方：起飞点旁的风车角标呼吸 */}
      <circle cx={BASE_ORIGIN[turnColor][0] + 2} cy={BASE_ORIGIN[turnColor][1] + 2} r="0.3" fill="#fff" className="ap-pulse" opacity="0.9" />
    </svg>
  );
}
type ApStateLike = Pick<ApState, 'order' | 'players' | 'turnRowId' | 'legal' | 'lastMove'>;

/** 走子动画：lastMove 变化时沿 path 逐格走 */
function useApWalk(st: ApStateLike | null, fast: boolean): { walk: Record<string, number>; highlight: number } {
  const [walk, setWalk] = useState<Record<string, number>>({});
  const [highlight, setHighlight] = useState(0);
  const seen = useRef(0);
  // 定时器放 ref：同一步走子的中途若来了一次房态刷新（lastMove 换了对象引用但 seq 不变），
  // 不能把动画掐断——否则棋子会永远停在半路
  const timers = useRef<number[]>([]);
  useEffect(() => {
    const mv = st?.lastMove;
    if (!mv || mv.seq === seen.current) return;
    seen.current = mv.seq;
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
    const path = (mv.path ?? []).filter((p) => p >= 0);
    setHighlight(mv.seq);
    if (path.length) {
      let i = 0;
      const step = (): void => {
        i += 1;
        if (i <= path.length) {
          const w: Record<string, number> = {};
          for (const pl of mv.planes) w[`${mv.player}:${pl}`] = path[i - 1];
          setWalk(w);
          timers.current.push(window.setTimeout(step, fast ? 70 : 140));
        } else setWalk({});
      };
      step();
    }
    timers.current.push(window.setTimeout(() => setHighlight(0), 1600));
  }, [st?.lastMove, fast]);
  useEffect(() => () => { for (const t of timers.current) window.clearTimeout(t); }, []);
  return { walk, highlight };
}

// ===================== 玩家卡片（四角，参考图：头像 + 名字 + 三个数字） =====================
function PlayerCard({ seat, st, side }: { seat: ApSeat; st: ApStateLike; side: 'tl' | 'tr' | 'bl' | 'br' }) {
  const p = st.players[seat.key];
  const c = AP_COLORS[seat.color];
  const base = p ? p.planes.filter((x) => !x.done && x.pos < 0).length : 0;
  const out = p ? p.planes.filter((x) => !x.done && x.pos >= 0).length : 0;
  const done = p ? p.planes.filter((x) => x.done).length : 0;
  const isTurn = st.turnRowId === seat.key && !seat.out;
  return (
    <div className={`flex items-center gap-1.5 rounded-2xl px-1.5 py-1 ${isTurn ? 'bg-white ring-2 ring-[#F9CB3B]' : 'bg-[#0F2452]/60'} ${side.startsWith('t') ? 'self-start' : 'self-end'}`} data-testid="ap-card" style={{ minWidth: 0 }}>
      <span className="relative grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-xl" style={{ background: seat.out ? '#6B7280' : c.hex }}>
        {isTurn && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-[#F9CB3B] ring-2 ring-white" />}
        {seat.avatar ? <img src={seat.avatar} alt="" className="h-full w-full object-cover" /> : <Plane className="h-4 w-4 text-white" strokeWidth={2.4} />}
      </span>
      <span className="min-w-0">
        <span className={`block max-w-[72px] truncate text-[10.5px] font-black leading-tight ${isTurn ? 'text-[#1E3E92]' : 'text-white'}`}>{seat.name}{seat.isMe ? '（你）' : ''}</span>
        <span className="mt-[2px] flex items-center gap-1 text-[9.5px] font-black leading-none">
          <span className={isTurn ? 'text-[#1E3E92]' : 'text-white/90'} title="基地里">停{base}</span>
          <span style={{ color: isTurn ? c.deep : c.hex }} title="在外面">飞{out}</span>
          <span className="text-[#D1A21A]" title="已到达">到{done}</span>
        </span>
      </span>
    </div>
  );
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
}

function ApPlay(p: ApPlayProps) {
  const { st, seats, me, myTurn } = p;
  const gate = useCallback(() => gameSoundAllOn() && p.sound, [p.sound]);
  const [now, setNow] = useState(Date.now());
  const [rolling, setRolling] = useState(false);
  useEffect(() => { const iv = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(iv); }, []);
  const leftSec = p.deadlineMs > 0 ? Math.max(0, Math.ceil((p.deadlineMs - now) / 1000)) : 0;
  const { walk, highlight } = useApWalk(st, p.fast);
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
  const card = (c: number, side: 'tl' | 'tr' | 'bl' | 'br') => { const s = byColor(c); return s ? <PlayerCard seat={s} st={st} side={side} /> : <span className="w-[92px]" />; };
  const myPlane = me ? st.players[me.key] : null;
  const hint = st.phase === 'over' ? '对局结束' : !myTurn ? `等 ${turnSeat?.name ?? ''} 行动…` : st.phase === 'move' ? '点棋盘上闪烁的飞机（或下面的按钮）移动' : myPlane && myPlane.planes.every((x) => x.done || x.pos < 0) ? '全部在基地——掷出 6 才能起飞' : '点骰盘掷骰';

  return (
    <div className="ap-root relative flex h-full w-full flex-col overflow-hidden text-white">
      <style>{apCss}</style>
      <SkyBg />
      <div className="relative flex shrink-0 items-center gap-2 px-2 pb-1 pt-[54px]">
        <button type="button" data-testid="ap-back" onClick={p.onBack} aria-label="返回" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-[#2A6FD6] shadow-[0_2px_6px_rgba(0,0,0,0.25)] transition active:scale-95"><ChevronLeft className="h-5 w-5" strokeWidth={2.6} /></button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-[14px] font-black leading-[1.1]">飞行棋 · 第 {p.round} 轮</p>
          <p className="text-[9px] font-bold leading-[1.1] text-white/60" data-testid="ap-alive">{seats.filter((s) => !s.out).length} 人在桌</p>
        </div>
        <button type="button" aria-label={p.sound ? '关闭音效' : '开启音效'} data-testid="ap-sound" onClick={p.onToggleSound} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-[#2A6FD6] shadow-[0_2px_6px_rgba(0,0,0,0.25)] transition active:scale-95">{p.sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}</button>
        <button type="button" aria-label={p.fast ? '关闭快进' : '开启快进'} aria-pressed={p.fast} data-testid="ap-fast" onClick={p.onToggleFast} className={`grid h-9 w-9 shrink-0 place-items-center rounded-full shadow-[0_2px_6px_rgba(0,0,0,0.25)] transition active:scale-95 ${p.fast ? 'bg-[#F9CB3B] text-[#5b4212]' : 'bg-white text-[#2A6FD6]'}`}><FastForward className="h-4 w-4" strokeWidth={2.4} /></button>
        {p.deadlineMs > 0 && st.phase !== 'over' ? (
          <span className={`rounded-full border-2 px-2.5 py-1 text-[12px] font-black tabular-nums ${leftSec <= 10 ? 'border-[#F65E5E] bg-[#F65E5E] text-white' : 'border-white/40 bg-white/15 text-white'}`} data-testid="ap-timer">{leftSec}s</span>
        ) : <span className="rounded-full border-2 border-white/25 bg-white/10 px-2.5 py-1 text-[11px] font-black text-white/60">等待</span>}
      </div>

      {/* 回合横幅（参考图顶部「X方回合」） */}
      <div className="relative flex shrink-0 flex-col items-center pb-0.5">
        <span className="rounded-full px-4 py-[3px] text-[13px] font-black shadow-[0_2px_6px_rgba(0,0,0,0.25)]" style={{ background: turnColor.hex, color: turnColor.ink }} data-testid="ap-turn-banner">{AP_COLOR_NAMES[turnSeat?.color ?? 0]}回合</span>
        <span className="mt-[2px] text-[9.5px] font-bold text-white/70">{st.phase === 'over' ? `${seats.find((s) => s.key === st.winner)?.name ?? ''} 获胜` : st.die ? `掷出 ${st.die}${st.die === 6 ? ' · 再掷一次' : ''} · 目标 ×4` : '掷 6 起飞 · 同色跳跃 · 虚线飞行 · 目标 ×4'}</span>
      </div>

      {/* 棋盘组：上排卡片 + 棋盘 + 下排（卡片 + 骰盘），整体居中，卡片贴着棋盘四角 */}
      <div className="relative mx-auto flex min-h-0 w-full max-w-[520px] flex-1 flex-col justify-center px-1.5">
      <div className="relative flex shrink-0 items-end justify-between pb-0.5">{card(0, 'tl')}<span className="w-[132px]" />{card(1, 'tr')}</div>
      {/* 棋盘 */}
      <div className="relative mx-auto" style={{ height: 'min(100%, calc(100vw - 16px))', aspectRatio: '1 / 1' }}>
        <ApBoard st={st} seats={seats} myKey={me?.key ?? null} myTurnMovable={canMove} onPick={pick} walk={walk} highlight={highlight} />
      </div>
      {/* 下排：卡片 + 骰盘 */}
      <div className="relative flex shrink-0 items-start justify-between pt-0.5">
        {card(3, 'bl')}
        <button
          type="button"
          data-testid="ap-roll"
          aria-label="掷骰"
          disabled={!canRoll}
          onClick={roll}
          className={`relative mx-1 grid h-[68px] w-[132px] shrink-0 place-items-center rounded-[22px] shadow-[0_6px_0_#C99A1E,0_10px_18px_rgba(0,0,0,0.35)] transition active:translate-y-[3px] active:shadow-[0_3px_0_#C99A1E] disabled:active:translate-y-0 disabled:active:shadow-[0_6px_0_#C99A1E] ${canRoll ? '' : 'opacity-80'} ${st.phase === 'roll' && myTurn ? 'ap-tray-pulse' : ''}`}
          style={{ background: 'linear-gradient(180deg, #FFE27A 0%, #F7C33B 100%)', boxShadow: 'inset 0 -6px 0 rgba(0,0,0,0.08), 0 6px 0 #C99A1E, 0 10px 18px rgba(0,0,0,0.35)' }}
        >
          <DieFace n={rolling ? null : st.die} size={50} rolling={rolling} />
        </button>
        {card(2, 'br')}
      </div>
      </div>

      {/* 日志条 */}
      <div className="relative mx-1.5 mt-1 shrink-0 rounded-xl bg-[#0F2452]/70 px-2.5 py-1" data-testid="ap-log">
        {st.log.slice(-2).map((l, i, arr) => <p key={l.seq} className="truncate text-[10px] font-bold leading-[1.35] text-white/85" data-testid={i === arr.length - 1 ? 'ap-last-event' : 'ap-log-line'}>{l.text}</p>)}
      </div>
      {/* 操作区 */}
      <div className="relative shrink-0 px-2 pb-[max(10px,env(safe-area-inset-bottom))] pt-1.5">
        {canMove && (
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto" data-testid="ap-move-row">
            {st.legal.map((i) => {
              const pl = myPlane?.planes[i];
              return (
                <button key={i} type="button" disabled={p.busy} onClick={() => pick(i)} data-testid={`ap-move-${i}`} className="flex shrink-0 items-center gap-1 rounded-full border-2 border-white/70 bg-white px-3 py-2 text-[12.5px] font-black text-[#1E3E92] shadow-[0_3px_0_rgba(0,0,0,0.25)] transition active:scale-95 active:shadow-none disabled:opacity-50">
                  <Plane className="h-3.5 w-3.5" strokeWidth={2.4} />{pl && pl.pos < 0 ? '起飞' : `前进 ${st.die} 步`}（{i + 1} 号）
                </button>
              );
            })}
          </div>
        )}
        {!canMove && <p className="py-1 text-center text-[11px] font-bold text-white/65" data-testid="ap-hint">{hint}</p>}
        {p.toast && <Toast text={p.toast} />}
      </div>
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

export default function AeroplaneApp() {
  const closeApp = useUI((s) => s.closeApp);
  const profile = useSettings((s) => s.profile);
  const [phase, setPhase] = useState<'setup' | 'play'>('setup');
  const [candidates, setCandidates] = useState<ContactRecord[]>([]);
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

  // ================= 联机 =================
  const gameRoom = useOnline((s) => s.gameRoom);
  const [roomBusy, setRoomBusy] = useState(false);
  const apRoom = gameRoom?.kind === 'aeroplane' ? gameRoom : null;
  const apView = (apRoom?.aeroplane ?? null) as ApState | null;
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

  // 联机记档（一次性）
  const onlineRecordedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!apRoom || apRoom.status !== 'ended') return;
    if (onlineRecordedRef.current === apRoom.id) return;
    onlineRecordedRef.current = apRoom.id;
    const membersNow = apRoom.members;
    try {
      const result = (apRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number; finished?: number }> };
      const myMember = apRoom.members.find((m) => m.isMe);
      const mine = result.ranking?.find((x) => myMember && x.memberId === myMember.id);
      recordGameResult({
        kind: 'aeroplane', rank: mine?.rank ?? 2, total: apRoom.members.length,
        delta: (mine?.rank ?? 2) === 1 ? 10 + apRoom.members.length * 3 : 2, outcome: mine?.rank === 1 ? 'win' : 'loss',
        players: membersNow.filter((m) => !m.isMe).map((m) => ({ name: m.name, avatar: m.avatar || undefined })),
        note: `联机 · 第 ${mine?.rank ?? '?'} 名 · 到达 ${mine?.finished ?? 0} 架`,
      });
    } catch { /* 记档不影响结算 */ }
  }, [apRoom]);

  const seatsOf = useCallback((members: Array<{ id: string; name: string; avatar: string; isMe: boolean; kind: string }>, st: ApState | null): ApSeat[] => {
    if (!st) return [];
    return members.filter((m) => st.players[m.id]).map((m) => ({ key: m.id, name: m.isMe ? '你' : m.name, avatar: m.avatar || null, color: st.players[m.id]?.color ?? 0, isMe: m.isMe, isAi: m.kind === 'ai', out: st.players[m.id]?.out ?? false }));
  }, []);

  // ================= 联机房·等待大厅 =================
  if (apRoom && apRoom.status === 'waiting') {
    const seats = [...apRoom.members].sort((a, b) => a.seat - b.seat);
    const iAmHost = apRoom.hostUserId === (useOnline.getState().me?.userId ?? '');
    const canAdd = seats.length < matchSizeMax('aeroplane');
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
            <button type="button" onClick={() => showToast('飞行棋暂只支持拉 AI 机友（好友邀请下个版本）')} className="flex-1 rounded-full bg-white py-2.5 text-[13px] font-black text-[#1E3E92] shadow-[2px_2px_0_rgba(0,0,0,0.3)] transition active:scale-[0.97]"><Send className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />邀请好友</button>
            <button type="button" disabled={!iAmHost || !canAdd || roomBusy} onClick={() => {
              const pool = pickStrangersFor('aeroplane', 1, seats.map((s) => s.name))[0] ?? STRANGER_POOL[0];
              void onlineApi.gameAddAi(apRoom.id, { name: pool.name, persona: pool.persona }).then(() => showToast('AI 机友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
            }} className="flex-1 rounded-full bg-white py-2.5 text-[13px] font-black text-[#1E3E92] shadow-[2px_2px_0_rgba(0,0,0,0.3)] transition active:scale-[0.97] disabled:opacity-40"><Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />拉 AI 机友</button>
          </div>
          {iAmHost ? (
            <button type="button" data-testid="ap-online-start" disabled={roomBusy} onClick={() => { hapticCard(); void onlineApi.gameStart(apRoom.id, matchSize).then((r) => { if (r.room) useOnline.getState().setGameRoom(r.room); }).catch((e: Error) => showToast(e.message || '开局失败')); }} className="mt-2.5 w-full rounded-full bg-[#F9CB3B] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(0,0,0,0.35)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">开始对局（{seats.length} 人在桌{seats.length < matchSize ? ` · 补到 ${matchSize} 人桌` : ''}）</button>
          ) : <p className="mt-3 text-center text-[12px] font-bold text-white/60">等房主开局…</p>}
          {toast && <Toast text={toast} />}
        </div>
      </div>
    );
  }

  // ================= 联机房·对局 =================
  if (apRoom && apRoom.status === 'playing' && apView) {
    const members = [...apRoom.members].sort((a, b) => a.seat - b.seat);
    const seats = seatsOf(members, apView);
    const me = seats.find((s) => s.isMe) ?? null;
    const myTurn = !!me && apView.turnRowId === me.key && !me.out;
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
interface LocalPlayer { id: string; name: string; avatar: string | null }

function LocalGame(p: LocalGameProps) {
  const { phase, setPhase, profile, gate, showToast, toast, sound, setSound, closeApp, onCreateRoom, onMatch, roomBusy, matchSize, onMatchSize, fast, onToggleFast, overlay } = p;
  const [players, setPlayers] = useState<LocalPlayer[]>([]);
  const [st, setSt] = useState<ApState | null>(null);
  const [burst, setBurst] = useState(0);
  const [end, setEnd] = useState<{ win: boolean } | null>(null);
  const stRef = useRef<ApState | null>(null);
  stRef.current = st;
  const nameMap = useCallback((): Record<string, string> => { const m: Record<string, string> = { me: profile.name?.trim() || '你' }; for (const pl of players) m[pl.id] = pl.name; return m; }, [players, profile.name]);
  const apply = useCallback((fn: (s: ApState) => void): void => {
    const cur = stRef.current;
    if (!cur) return;
    const s = JSON.parse(JSON.stringify(cur)) as ApState;
    apNameResolver((id) => nameMap()[id] ?? id);
    fn(s);
    stRef.current = s;
    setSt(s);
  }, [nameMap]);
  const settleIfOver = useCallback((): boolean => {
    const s = stRef.current;
    if (!s) return false;
    const winner = apWinner(s);
    if (!winner) return false;
    setEnd({ win: winner === 'me' });
    setBurst((b) => b + 1);
    if (winner === 'me') { sndConfetti(gate); hapticWin(); } else { sndThud(gate); }
    try {
      const ranking = apRanking(s, (id) => nameMap()[id] ?? id);
      const mine = ranking.find((r) => r.rowId === 'me');
      recordGameResult({
        kind: 'aeroplane', rank: mine?.rank ?? 2, total: players.length,
        delta: mine?.rank === 1 ? 10 + players.length * 3 : 2, outcome: mine?.rank === 1 ? 'win' : 'loss',
        players: players.filter((x) => x.id !== 'me').map((x) => ({ name: x.name, avatar: x.avatar || undefined })),
        note: `单机 · 第 ${mine?.rank ?? '?'} 名 · 到达 ${mine?.finished ?? 0} 架`,
      });
    } catch { /* 记档不影响游戏 */ }
    return true;
  }, [players, nameMap, gate]);
  const startGame = useCallback((withStrangers: boolean, size = matchSize) => {
    const want = Math.max(1, Math.min(matchSizeMax('aeroplane'), size) - 1);
    const pickedNames: string[] = [];
    const aiPlayers: LocalPlayer[] = withStrangers
      ? Array.from({ length: want }, (_, i) => {
        // 先抽通用路人池（主题池没配则回落），不够再用机友池
        const s = pickStrangersFor('aeroplane', 1, pickedNames)[0] ?? STRANGER_POOL[i % STRANGER_POOL.length];
        pickedNames.push(s.name);
        return { id: `ai-s-${i}-${s.name}`, name: s.name, avatar: null };
      })
      : [];
    const me: LocalPlayer = { id: 'me', name: profile.name?.trim() || '你', avatar: profile.avatar ?? null };
    const ps = [me, ...aiPlayers];
    if (ps.length < 2) { showToast('至少要一位对手（点「匹配陌生人 AI」开桌）'); return; }
    setPlayers(ps);
    const map: Record<string, string> = {};
    for (const pl of ps) map[pl.id] = pl.name;
    apNameResolver((id) => map[id] ?? id);
    const init = apInit(ps.map((x) => x.id));
    stRef.current = init;
    setSt(init);
    setEnd(null);
    setPhase('play');
  }, [profile.name, profile.avatar, setPhase, showToast, matchSize]);
  const toggleSound = useCallback(() => { const n = !sound; setSound(n); try { localStorage.setItem('ap-sound', n ? '1' : '0'); } catch { /* 忽略 */ } }, [sound, setSound]);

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
      else { const pick = apPickMove(st, st.turnRowId); if (pick >= 0) apply((x) => { void apMove(x, x.turnRowId, pick); }); }
      settleIfOver();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, st, fast]);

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
            <MatchSizePicker kind="aeroplane" tone="cartoon" value={matchSize} onChange={onMatchSize} className="mt-2.5" />
            <div className="mt-2.5 flex gap-2">
              <button type="button" data-testid="ap-local-start" onClick={() => { hapticCard(); startGame(true); }} className="flex-[1.4] rounded-full bg-[#F9CB3B] py-2.5 text-[13px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(0,0,0,0.25)] transition active:scale-[0.97] active:shadow-none"><Plane className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.4} />和 AI 机友开桌</button>
              <button type="button" data-testid="ap-setup-match" disabled={roomBusy} onClick={onMatch} className="flex-1 rounded-full bg-white py-2.5 text-[12.5px] font-black text-[#1E3E92] ring-2 ring-[#1E3E92]/15 shadow-[2px_2px_0_rgba(0,0,0,0.25)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40"><Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />匹配陌生人</button>
            </div>
            <button type="button" data-testid="ap-setup-create" disabled={roomBusy} onClick={onCreateRoom} className="mt-2 w-full rounded-full bg-white py-2.5 text-[12.5px] font-black text-[#1E3E92] ring-2 ring-[#1E3E92]/15 shadow-[2px_2px_0_rgba(0,0,0,0.25)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40"><Send className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />创建联机房（拉 AI 机友）</button>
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
            <button type="button" onClick={() => startGame(true)} className="flex-1 rounded-full bg-white py-3 text-[14px] font-black text-[#1E3E92] shadow-[2px_2px_0_rgba(0,0,0,0.3)] transition active:scale-95"><RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局</button>
            <button type="button" onClick={() => setPhase('setup')} className="flex-1 rounded-full bg-[#F9CB3B] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(0,0,0,0.3)] transition active:scale-95">返回</button>
          </div>
        </div>
      </div>
    );
  }

  const seats: ApSeat[] = st.order.map((id) => {
    const pl = players.find((x) => x.id === id) ?? { id, name: id === 'me' ? '你' : id, avatar: null };
    return { key: id, name: id === 'me' ? '你' : pl.name, avatar: pl.avatar, color: st.players[id]?.color ?? 0, isMe: id === 'me', isAi: id !== 'me', out: st.players[id]?.out ?? false };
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
    />
  );
}

/** 开局页展示用的静态棋盘（四色各一架在停机坪） */
const PREVIEW_STATE: ApState = (() => { const s = apInit(['p0', 'p1', 'p2', 'p3']); return s; })();
const PREVIEW_SEATS: ApSeat[] = ['p0', 'p1', 'p2', 'p3'].map((id, i) => ({ key: id, name: AP_COLOR_NAMES[i], avatar: null, color: i, isMe: false, isAi: false, out: false }));

const apCss = `
.ap-root .ap-pulse { animation: ap-pulse-kf 1.1s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
@keyframes ap-pulse-kf { 0%,100% { opacity: .55; transform: scale(1); } 50% { opacity: 1; transform: scale(1.12); } }
.ap-twinkle { animation: ap-twinkle-kf 2.8s ease-in-out infinite; }
@keyframes ap-twinkle-kf { 0%,100% { opacity: .25; } 50% { opacity: .9; } }
.ap-rolling { animation: ap-roll-kf .5s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
@keyframes ap-roll-kf { 0% { transform: rotate(0) scale(1); } 50% { transform: rotate(180deg) scale(1.15); } 100% { transform: rotate(360deg) scale(1); } }
.ap-pop { animation: ap-pop-kf .25s ease-out both; }
@keyframes ap-pop-kf { 0% { transform: translate(-50%, 6px) scale(.9); opacity: 0; } 100% { transform: translate(-50%, 0) scale(1); opacity: 1; } }
.ap-tray-pulse { animation: ap-tray-kf 1.2s ease-in-out infinite; }
@keyframes ap-tray-kf { 0%,100% { box-shadow: 0 6px 0 #C99A1E, 0 10px 18px rgba(0,0,0,.35); } 50% { box-shadow: 0 6px 0 #C99A1E, 0 0 0 8px rgba(249,203,59,.25), 0 10px 18px rgba(0,0,0,.35); } }
`;
