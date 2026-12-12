'use client';

/**
 * 斗地主 App（v4.9.51 删除重建 · 机主令清单）：
 * 1) 整体风格：灰白蓝（机主令「灰白蓝色，按钮都改一下」）——浅灰桌面 + 白瓷玻璃 +
 *    蓝主按钮/蓝强调（#2f6bdf），全链路（首页/大厅/邀请浮层/横屏牌桌/结算/聊天）统一；
 * 2) 界面重建（机主令「删除重建，简约美观」）：横屏牌桌重排——
 *    顶栏左「退出」/中央「斗地主 · 房间号」/右「底分·倍数」；底牌小尺寸放牌桌正中；
 *    手牌整整齐齐一行（不斜不歪、无扇形），仅新局发牌动画、出牌不闪（按牌 id 稳定 key）；
 * 3) 流程（机主令）：发牌 → 叫地主 → 抢地主 → 加倍/不加倍 → 出牌（引擎/服务端全链路支持）；
 * 4) 真时钟（机主令「时钟变成真的时钟」）：模拟表盘指针扫秒 + 数字秒，放在头像旁边；
 *    我的回合倒计时走完 → AI 自动帮你叫/抢/加倍/出牌；
 * 5) 托管（机主令）：一键让 AI 帮你打，你在旁边看着，随时点掉/退出；
 * 6) 座位（机主令）：头像/名字外面无边框；陌生人=纯色头像；
 *    地主/农民身份标签显示在头像旁边（不在头顶）；牌数 = 一张小牌显示数字，
 *    放在头像名字的下角；AI 气泡（叫抢加倍表态/炸弹/飞机/报牌/聊天预览）出现在头像上面；
 * 7) 联机好友头像/名字跟随全局（延续 v4.9.50）；聊天/语音按钮放在右下角；
 * 8) 斗地主房间隐藏状态栏（setImmersive）+ 进桌自动横屏、退出恢复竖屏（延续）；
 * 9) 根修「点叫地主/不叫没反应」（服务端陈旧房态广播）、「打出的牌显示两份」（去重）。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bot, ChevronLeft, Loader2, LogOut, MessageCircle, Mic, Plus, Send,
  Sparkles, Swords, Users, Crown, Volume2, Trophy, X,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { LandscapeStage, releaseLandscapeLock, tryLandscapeLock } from '@/components/apps/game-landscape';
import { useVoiceRecorder } from '@/components/apps/voice-input';
import { setImmersive } from '@/lib/ios/immersive-store';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor } from '@/lib/ios/contacts-store';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import { platformAvatar, type GameRoomView, type GameMemberView } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import {
  beats, cardName, cardSuit, classify, decideBid, decideDouble, decideMoveState,
  genMoves, isRedSuit, type CardId, type DdzState,
} from '@/lib/games/ddz';
import { gameAiChatReply, gameMemoryWrite, pickTableTalk, type GameChatMsg } from '@/lib/games/game-ai';

type Screen = 'home' | 'lobby' | 'online';

// ---------------- 灰白蓝设计令牌 ----------------
/** 桌面底色（纯色浅灰，无渐变） */
const TABLE_BG = '#eef0f5';
/** 玻璃面板 */
const GLASS = 'border border-white/80 bg-white/70 backdrop-blur-xl';
const GLASS_SOFT = 'border border-white/70 bg-white/50 backdrop-blur-lg';
const GLASS_SHADOW = 'shadow-[0_2px_12px_rgba(24,36,54,0.08)]';
/** 蓝主按钮（机主令「灰白蓝」） */
const BLUE_BTN = 'bg-[#2f6bdf] text-white shadow-[0_3px_12px_rgba(47,107,223,0.35)]';
/** 蓝文字强调 */
const BLUE_TEXT = 'text-[#2f6bdf]';

// ---------------- 轻音效（WebAudio） ----------------
let ddzAudio: AudioContext | null = null;
function ddzEnsureAudio(): AudioContext | null {
  try {
    if (!ddzAudio) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ddzAudio = new AudioContext();
    }
    if (ddzAudio.state === 'suspended') void ddzAudio.resume();
    return ddzAudio;
  } catch {
    return null;
  }
}
function ddzTone(freqs: number[], dur = 0.14, gain = 0.045, type: OscillatorType = 'sine', gap = 0.06): void {
  const ctx = ddzEnsureAudio();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  freqs.forEach((f, i) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = f;
    const st = t0 + i * gap;
    g.gain.setValueAtTime(0.0001, st);
    g.gain.exponentialRampToValueAtTime(gain, st + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, st + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(st);
    osc.stop(st + dur + 0.05);
  });
}
const SND = {
  play: (): void => ddzTone([523, 660], 0.1, 0.04, 'triangle', 0.045),
  pass: (): void => ddzTone([300], 0.08, 0.03, 'triangle'),
  bid: (): void => ddzTone([440, 554], 0.09, 0.04, 'sine', 0.05),
  rob: (): void => ddzTone([523, 660, 784], 0.16, 0.05, 'triangle', 0.055),
  bomb: (): void => ddzTone([130, 87, 55], 0.42, 0.09, 'sawtooth', 0.09),
  deal: (): void => ddzTone([700, 880, 1046], 0.2, 0.028, 'sine', 0.05),
  win: (): void => ddzTone([523, 659, 784, 1046], 0.5, 0.05, 'sine', 0.11),
  lose: (): void => ddzTone([392, 330, 262], 0.5, 0.05, 'sine', 0.13),
};

/** 牌桌动画关键帧（单点注入） */
const DDZ_KEYFRAMES = `
@keyframes ddzDeal { 0% { opacity: 0; transform: translateY(80px) scale(.4); } 100% { opacity: 1; } }
@keyframes ddzFlash { 0% { opacity: .7; } 100% { opacity: 0; } }
@keyframes ddzShake { 0%,100% { transform: translate(0,0); } 20% { transform: translate(-7px,4px); } 40% { transform: translate(6px,-5px); } 60% { transform: translate(-5px,3px); } 80% { transform: translate(4px,-2px); } }
@keyframes ddzRays { to { transform: rotate(360deg); } }
@keyframes ddzSlideR { from { transform: translateX(40px); opacity: 0; } }
@keyframes ddzPopIn { from { transform: scale(.72); opacity: 0; } }
@keyframes ddzFloat { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }
`;

// ---------------- 扑克牌面（白瓷面 + 左上角标 + 中央花色水印；尺寸整体收小——机主令「变小一点」） ----------------
const SUIT_RED = 'text-[#d6362b]';
const SUIT_BLACK = 'text-[#1d2330]';

function CardFace({ id, size = 'hand', selected, dim, onClick }: {
  id: CardId;
  size?: 'hand' | 'mid' | 'small' | 'bottom';
  selected?: boolean;
  dim?: boolean;
  onClick?: () => void;
}) {
  const isJoker = id >= 52;
  const bigJoker = id === 53;
  const red = bigJoker || (!isJoker && isRedSuit(id));
  const label = cardName(id);
  const suit = cardSuit(id);
  const rankCls = size === 'hand' ? 'text-[21px]' : size === 'mid' ? 'text-[17px]' : size === 'small' ? 'text-[14px]' : 'text-[13px]';
  const suitCls = size === 'hand' ? 'text-[14px]' : size === 'mid' ? 'text-[12px]' : size === 'small' ? 'text-[10px]' : 'text-[9px]';
  const waterCls = size === 'hand' ? 'text-[42px]' : size === 'mid' ? 'text-[34px]' : size === 'small' ? 'text-[26px]' : 'text-[22px]';
  const sz = size === 'hand'
    ? 'h-[86px] w-[60px] rounded-[9px]'
    : size === 'mid'
      ? 'h-[74px] w-[52px] rounded-[8px]'
      : size === 'small'
        ? 'h-[60px] w-[42px] rounded-[7px]'
        : 'h-[52px] w-[36px] rounded-[6px]';
  return (
    <div
      role={onClick ? 'button' : undefined}
      onClick={onClick}
      aria-label={isJoker ? label : `${label}${suit}`}
      className={`relative shrink-0 select-none bg-white ${sz} ${selected
        ? 'border-[1.5px] border-[#2f6bdf] shadow-[0_0_0_2px_rgba(47,107,223,0.28),0_8px_18px_rgba(24,36,54,0.2)]'
        : 'border border-[#1a2233]/10 shadow-[0_3px_9px_rgba(24,36,54,0.15),0_1px_2px_rgba(24,36,54,0.1)]'} ${dim ? 'opacity-55' : ''} ${onClick ? 'cursor-pointer' : ''}`}
    >
      <div className={`absolute left-[5px] top-[4px] flex flex-col items-center leading-none ${red ? SUIT_RED : SUIT_BLACK}`}>
        <span className={`font-extrabold tracking-tight ${rankCls}`}>{isJoker ? '王' : label}</span>
        {!isJoker && <span className={`mt-[1px] font-bold ${suitCls}`}>{suit}</span>}
        {isJoker && <span className="mt-[1px] text-[8px] font-bold">{bigJoker ? '大' : '小'}</span>}
      </div>
      {!isJoker && (
        <span className={`absolute inset-0 flex items-center justify-center font-black opacity-[0.12] ${waterCls} ${red ? SUIT_RED : SUIT_BLACK}`}>
          {suit}
        </span>
      )}
      {isJoker && (
        <span className={`absolute inset-0 flex items-center justify-center ${red ? SUIT_RED : SUIT_BLACK}`}>
          <span className="font-black leading-none" style={{ writingMode: 'vertical-rl', fontSize: size === 'hand' ? 14 : size === 'mid' ? 12 : 10 }}>JOKER</span>
        </span>
      )}
    </div>
  );
}

/** 牌背（蓝灰织纹 + 斗徽记——灰白蓝体系） */
function CardBack({ size = 'small' }: { size?: 'mid' | 'small' | 'bottom' }) {
  const sz = size === 'mid' ? 'h-[74px] w-[52px] rounded-[8px]' : size === 'small' ? 'h-[60px] w-[42px] rounded-[7px]' : 'h-[52px] w-[36px] rounded-[6px]';
  return (
    <div className={`relative shrink-0 overflow-hidden border border-[#39465e]/30 shadow-[0_3px_9px_rgba(24,36,54,0.15)] ${sz}`} style={{ background: '#4a5a78' }}>
      <div className="absolute inset-0" style={{ background: 'repeating-linear-gradient(45deg, rgba(255,255,255,0.09) 0 4px, transparent 4px 9px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.09) 0 4px, transparent 4px 9px)' }} />
      <div className="absolute inset-[3px] rounded-[4px] border border-white/45" />
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="rounded-full bg-white/18 px-1 py-px text-[9px] font-black text-white/90">斗</span>
      </div>
    </div>
  );
}

/** 出牌展示行（整整齐齐一行、无旋转；zIndex 递增——后牌在上，前牌右缘被压、后牌角标可见） */
function CardsRow({ cards, size = 'mid' }: { cards: CardId[]; size?: 'mid' | 'small' }) {
  const overlap = size === 'mid' ? (cards.length > 10 ? 18 : 22) : cards.length > 10 ? 13 : 16;
  return (
    <div className="flex items-end">
      {cards.map((c, i) => (
        <div key={`${c}-${i}`} className="relative" style={{ marginLeft: i > 0 ? -overlap : 0, zIndex: 30 + i }}>
          <CardFace id={c} size={size} />
        </div>
      ))}
    </div>
  );
}

// ---------------- 座位信息 ----------------
interface TableSeat {
  id: string;
  name: string;
  avatar?: string;
  isAi: boolean;
  isMe: boolean;
  isLandlord: boolean;
  isTurn: boolean;
  handCount: number;
  /** 最新表态气泡（叫/抢/加倍） */
  actPill: string | null;
  /** 该座位当前轮出牌（伸向中央） */
  lastCards: CardId[] | null;
  /** 气泡（牌桌插话/聊天预览——头像上面） */
  bubble: string | null;
  /** 本局累计得分（结算时） */
  score?: number | null;
  /** 真人座位（显示倒计时时钟；AI 行动极快不需要） */
  isHuman: boolean;
}

/** 牌数小牌（机主令：牌数做一张牌，上面是牌数，放在头像名字下角） */
function CardCount({ n, side }: { n: number; side: 'left' | 'right' }) {
  return (
    <span
      className={`absolute -bottom-1 ${side === 'left' ? '-left-2' : '-right-2'} flex h-[30px] w-[22px] items-center justify-center rounded-[4px] border border-[#1a2233]/12 bg-white shadow-[0_2px_6px_rgba(24,36,54,0.18)]`}
      aria-label={`剩 ${n} 张牌`}
    >
      <span className={`text-[12px] font-extrabold tabular-nums ${n <= 2 ? 'text-[#d6362b]' : 'text-[#2f6bdf]'}`}>{n}</span>
    </span>
  );
}

/** 真时钟（机主令：时钟变成真的时钟，放在头像旁边）——模拟表盘指针扫秒 + 数字秒。
 *  externalLeft = 权威剩余秒（我的回合，与超时 AI 代打同步）；缺省时内部 20s 倒计时（对手座位近似）。 */
function TurnClock({ externalLeft, size = 34 }: { externalLeft?: number | null; size?: number }) {
  const [frac, setFrac] = useState(20);
  useEffect(() => {
    if (externalLeft != null) return;
    const t0 = Date.now();
    setFrac(20);
    const iv = window.setInterval(() => setFrac(Math.max(0, 20 - (Date.now() - t0) / 1000)), 100);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalLeft == null]);
  const left = externalLeft ?? frac;
  const urgent = left <= 5;
  const r = size / 2;
  const angle = ((20 - left) / 20) * 360; // 20s 扫一整圈
  const ticks = Array.from({ length: 12 }, (_, i) => (i * 30 * Math.PI) / 180);
  return (
    <span className="flex items-center gap-1" role="timer" aria-label={`剩余 ${Math.ceil(left)} 秒`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <circle cx={r} cy={r} r={r - 1.5} fill="white" stroke={urgent ? '#e5484d' : '#c7d2e4'} strokeWidth="1.5" />
        {ticks.map((a, i) => {
          const inner = r - 3.5;
          const outer = r - 1.5;
          const x1 = r + inner * Math.cos(a);
          const y1 = r + inner * Math.sin(a);
          const x2 = r + outer * Math.cos(a);
          const y2 = r + outer * Math.sin(a);
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={i % 3 === 0 ? '#7183a0' : '#c7d2e4'} strokeWidth={i % 3 === 0 ? 1.4 : 1} />;
        })}
        {/* 指针（真时钟：扫秒针平滑扫动） */}
        <g transform={`rotate(${angle} ${r} ${r})`}>
          <line x1={r} y1={r} x2={r} y2={r - 8} stroke={urgent ? '#e5484d' : '#2f6bdf'} strokeWidth="2" strokeLinecap="round" />
        </g>
        <circle cx={r} cy={r} r="1.6" fill={urgent ? '#e5484d' : '#2f6bdf'} />
      </svg>
      <span className={`text-[11px] font-bold tabular-nums ${urgent ? 'text-[#e5484d]' : 'text-[#4b5159]'}`}>{Math.ceil(left)}s</span>
    </span>
  );
}

/** 侧座（横屏左右）：头像/名字无边框（机主令）；气泡在头像上面；牌数小牌在下角；时钟在旁边 */
function SeatBadge({ seat, side, clockLeft }: { seat: TableSeat; side: 'left' | 'right'; clockLeft?: number | null }) {
  return (
    <div className="relative flex w-[96px] flex-col items-center gap-[4px]">
      {/* 气泡：头像上面（表态 / 牌桌插话 / 聊天预览） */}
      {(seat.actPill || seat.bubble) && (
        <div className={`absolute -top-[22px] z-30 max-w-[130px] truncate rounded-[14px] px-2.5 py-[3px] text-[11px] font-bold shadow-md ${side === 'left' ? 'left-0.5 rounded-bl-[4px]' : 'right-0.5 rounded-br-[4px]'} ${seat.actPill
          ? (seat.actPill === '不叫' || seat.actPill === '不抢' || seat.actPill === '不加倍' ? `bg-white/90 text-[#6b7280] backdrop-blur` : 'bg-[#2f6bdf] text-white')
          : 'bg-white/90 text-[#2d3a4e] backdrop-blur'}`}>
          {seat.actPill ?? seat.bubble}
        </div>
      )}
      {/* 头像：无边框无外圈（机主令「头像名字外面不要边框」）；轮到 = 蓝描边 */}
      <div className="relative">
        <div className={seat.isTurn ? 'rounded-full ring-[2.5px] ring-[#2f6bdf]/80' : ''}>
          <AvatarImg src={seat.avatar || undefined} name={seat.name} size={44} shape="circle" />
        </div>
        <CardCount n={seat.handCount} side={side} />
      </div>
      {/* 名字 + 地主/农民标签（头像旁边，不在头顶——机主令） */}
      <span className="flex max-w-full items-center gap-1">
        <span className="max-w-[56px] truncate text-[11.5px] font-semibold text-[#23262e]">{seat.name}</span>
        {seat.isLandlord && (
          <span className="flex items-center rounded-full bg-[#f0b429] px-1 py-[1px] text-[8.5px] font-bold text-[#5b3a06]">
            <Crown className="h-2 w-2" />地主
          </span>
        )}
        {!seat.isLandlord && (
          <span className="rounded-full bg-[#7183a0]/18 px-1 py-[1px] text-[8.5px] font-bold text-[#5a6473]">农民</span>
        )}
      </span>
      {/* 真时钟（头像旁边；externalLeft 缺省 = 内部 20s 倒计时） */}
      {seat.isTurn && seat.isHuman && <TurnClock externalLeft={clockLeft ?? undefined} size={32} />}
      {/* 本局得分（结算时） */}
      {typeof seat.score === 'number' && seat.score !== 0 && (
        <span className={`text-[10.5px] font-bold tabular-nums ${seat.score > 0 ? 'text-[#0f8a3d]' : 'text-[#d6362b]'}`}>
          {seat.score > 0 ? '+' : ''}{seat.score}
        </span>
      )}
      {/* 该座位当前轮出牌：伸向中央 */}
      {seat.lastCards && seat.lastCards.length > 0 && (
        <div className={`absolute top-[16px] ${side === 'left' ? 'left-full ml-1.5' : 'right-full mr-1.5'} z-20`}>
          <div className="scale-[0.78] origin-top-left">
            <CardsRow cards={seat.lastCards} size="small" />
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- 牌桌（横屏：顶栏斗地主房间号 · 底牌居中 · 整齐手牌 · 灰白蓝） ----------------
function TableView({ seats, phase, bidStage, bottom, multiplier, baseUnit, myHand, selected, onSelect,
  myTurn, busy, canPass, onBid, onPlay, onPass, onHint, chatOpen, onChatToggle, chatPanel,
  resultPanel, onExit, centerHint, roomNo, dealKey, endSound, hosting, onHostToggle, myClockLeft,
}: {
  seats: TableSeat[];
  phase: 'bidding' | 'playing' | 'ended';
  bidStage: 'call' | 'rob' | 'double';
  bottom: { cards: CardId[]; revealed: boolean };
  multiplier: number;
  baseUnit: number;
  myHand: CardId[];
  selected: number[];
  onSelect: (i: number, mode: 'add' | 'remove' | 'toggle') => void;
  myTurn: boolean;
  busy?: boolean;
  canPass: boolean;
  onBid: (v: number) => void;
  onPlay: () => void;
  onPass: () => void;
  onHint: () => void;
  chatOpen: boolean;
  onChatToggle: () => void;
  chatPanel?: ReactNode;
  resultPanel?: ReactNode;
  onExit: () => void;
  centerHint?: ReactNode;
  /** 房间号短码（顶栏「斗地主 · 房间号」——机主令） */
  roomNo: string;
  /** 新一局标识（变化时手牌区重挂 → 重播发牌动画） */
  dealKey?: string;
  endSound?: 'win' | 'lose';
  /** 托管开关（机主令：让 AI 帮你打，你看着，随时退出） */
  hosting: boolean;
  onHostToggle: () => void;
  /** 我的回合剩余秒（权威倒计时；null=不显示） */
  myClockLeft: number | null;
}) {
  const [left, right] = [seats[1], seats[2]];
  const me = seats[0];
  const n = myHand.length;
  // 滑动多选（划过即选/取消）
  const dragMode = useRef<'add' | 'remove' | null>(null);
  const idxFromPoint = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y);
    const card = el instanceof HTMLElement ? el.closest('[data-hi]') : null;
    if (!card) return null;
    const v = Number(card.getAttribute('data-hi'));
    return Number.isFinite(v) ? v : null;
  };
  const onHandDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    const idx = idxFromPoint(e.clientX, e.clientY);
    if (idx == null) return;
    ddzEnsureAudio();
    const has = selected.includes(idx);
    const mode = has ? 'remove' : 'add';
    dragMode.current = mode;
    onSelect(idx, mode);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
  };
  const onHandMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!dragMode.current) return;
    const idx = idxFromPoint(e.clientX, e.clientY);
    if (idx != null) onSelect(idx, dragMode.current);
  };
  const onHandUp = (): void => { dragMode.current = null; };

  // 出牌音效 + 炸弹冲击（白闪 + 震屏）
  const [boom, setBoom] = useState(0);
  const [shaking, setShaking] = useState(false);
  const lastSigRef = useRef('');
  const lastSig = `${phase}|${seats.map((s) => (s.lastCards ? s.lastCards.join(',') : '')).join(';')}`;
  useEffect(() => {
    if (lastSigRef.current === lastSig) return;
    const prev = lastSigRef.current;
    lastSigRef.current = lastSig;
    if (prev === '') { SND.deal(); return; }
    if (phase === 'ended') return;
    const bombPlayed = seats.some((s) => s.lastCards && (s.lastCards.length === 4 || (s.lastCards.length === 2 && s.lastCards[0] >= 52)));
    if (bombPlayed) {
      SND.bomb();
      setBoom((k) => k + 1);
      setShaking(true);
      window.setTimeout(() => setShaking(false), 480);
    } else {
      SND.play();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSig]);
  useEffect(() => {
    if (phase === 'ended') {
      if (endSound === 'win') SND.win();
      else if (endSound === 'lose') SND.lose();
    }
  }, [phase, endSound]);

  // 手牌重叠密度自适应（牌越多叠越密；露出条 ≥ 角标宽度）
  const overlap = n >= 17 ? 36 : n >= 13 ? 38 : n >= 10 ? 42 : n >= 7 ? 46 : 52;

  const bidLabel = phase === 'bidding' && myTurn
    ? bidStage === 'call' ? '轮到你叫地主' : bidStage === 'rob' ? '轮到你抢地主' : '轮到你选择加倍'
    : null;

  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: TABLE_BG }}>
      <style>{DDZ_KEYFRAMES}</style>
      {/* 桌面：细织纹 + 中央淡蓝柔光池（灰白蓝，无彩色渐变） */}
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'repeating-linear-gradient(45deg, rgba(30,44,70,0.02) 0 3px, transparent 3px 8px), repeating-linear-gradient(-45deg, rgba(30,44,70,0.02) 0 3px, transparent 3px 8px), radial-gradient(ellipse at 50% 40%, rgba(47,107,223,0.055), transparent 62%)',
        boxShadow: 'inset 0 0 90px rgba(30,44,70,0.07), inset 0 0 22px rgba(30,44,70,0.05)',
      }} />
      {boom > 0 && (
        <div key={`flash-${boom}`} className="pointer-events-none absolute inset-0 z-40 bg-white" style={{ animation: 'ddzFlash .55s ease-out both' }} />
      )}
      <div className="relative flex h-full w-full flex-col" style={shaking ? { animation: 'ddzShake .45s ease-out both' } : undefined}>
        {/* 顶栏（状态栏已隐藏——机主令「房间不要显示状态栏」）：退出 | 斗地主·房间号 | 底分·倍数 */}
        <div className="relative z-20 flex h-[38px] shrink-0 items-center gap-2 px-3">
          <button type="button" aria-label="退出房间" onClick={onExit} className={`flex shrink-0 items-center gap-0.5 rounded-full px-2.5 py-1.5 text-[12px] font-semibold text-[#23262e] active:opacity-60 ${GLASS} ${GLASS_SHADOW}`}>
            <ChevronLeft className="h-3.5 w-3.5" /> 退出
          </button>
          {/* 中央：斗地主 + 房间号（机主令「上面显示斗地主 房间号」） */}
          <div className="flex flex-1 flex-col items-center leading-none">
            <span className="text-[13px] font-black tracking-[0.18em] text-[#22304a]">斗地主</span>
            <span className="mt-[2px] text-[9.5px] font-medium tracking-wide text-[#7a8496]">房间 {roomNo}</span>
          </div>
          <span className={`shrink-0 rounded-full px-2.5 py-[3px] text-[10.5px] font-semibold text-[#23262e] tabular-nums ${GLASS}`}>底分{baseUnit || 10}</span>
          <span className={`shrink-0 rounded-full px-2.5 py-[3px] text-[10.5px] font-bold text-white tabular-nums ${BLUE_BTN}`}>×{multiplier || 1}</span>
        </div>

        {/* 中段：左对手 | 中央（底牌居中 + 出牌/叫抢/结算） | 右对手 */}
        <div className="relative z-10 flex min-h-0 flex-1">
          <div className="flex w-[128px] shrink-0 justify-center pl-3 pt-1">
            {left && <SeatBadge seat={left} side="left" />}
          </div>
          <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center gap-2 px-3">
            {/* 底牌：牌桌正中（机主令「底牌看不见，放在中间」），小尺寸；叫抢阶段盖牌 */}
            {bottom.cards.length > 0 && (
              <div className={`flex shrink-0 flex-col items-center gap-1 rounded-2xl px-3 py-1.5 ${GLASS} ${GLASS_SHADOW}`}>
                <span className="text-[9.5px] font-semibold tracking-wide text-[#7a8496]">底牌</span>
                <div className="flex">
                  {bottom.cards.map((c, i) => (
                    <div key={i} style={{ marginLeft: i > 0 ? -14 : 0, zIndex: 40 + i }}>
                      {bottom.revealed ? <CardFace id={c} size="bottom" /> : <CardBack size="bottom" />}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {phase === 'bidding' && (
              <div className={`rounded-2xl px-5 py-2 text-center ${GLASS} ${GLASS_SHADOW}`} style={{ animation: 'ddzPopIn .25s ease-out both' }}>
                <div className="text-[13.5px] font-semibold text-[#23262e]">{bidLabel ?? centerHint}</div>
                <div className="mt-0.5 text-[10px] text-[#7a8496]">叫地主 → 抢地主 → 加倍 · 每抢/加倍倍数 ×2</div>
              </div>
            )}
            {phase === 'playing' && centerHint}
            {phase === 'ended' && resultPanel}
          </div>
          <div className="flex w-[128px] shrink-0 justify-center pr-3 pt-1">
            {right && <SeatBadge seat={right} side="right" />}
          </div>
        </div>

        {/* 我的信息行 + 行动按钮 + 右下角（时钟/托管/聊天语音——机主令） */}
        <div className="relative z-20 flex h-[46px] shrink-0 items-center justify-center gap-3 px-3">
          {/* 我的信息（无边框）：头像 + 名字 + 身份 + 牌数小牌 */}
          <div className="flex shrink-0 items-center gap-2">
            <div className="relative">
              <div className={myTurn ? 'rounded-full ring-[2.5px] ring-[#2f6bdf]/80' : ''}>
                <AvatarImg src={me?.avatar || undefined} name={me?.name ?? '我'} size={32} shape="circle" />
              </div>
              <span className="absolute -bottom-1 -right-1.5 flex h-[26px] w-[19px] items-center justify-center rounded-[3px] border border-[#1a2233]/12 bg-white shadow-[0_2px_5px_rgba(24,36,54,0.18)]" aria-label={`剩 ${me?.handCount ?? myHand.length} 张牌`}>
                <span className={`text-[10px] font-extrabold tabular-nums ${(me?.handCount ?? myHand.length) <= 2 ? 'text-[#d6362b]' : 'text-[#2f6bdf]'}`}>{me?.handCount ?? myHand.length}</span>
              </span>
            </div>
            <span className="flex flex-col gap-[2px]">
              <span className="flex items-center gap-1">
                <span className="max-w-[72px] truncate text-[11.5px] font-semibold leading-none text-[#23262e]">{me?.name ?? '我'}</span>
                {me?.isLandlord && (
                  <span className="flex items-center rounded-full bg-[#f0b429] px-1 py-[1px] text-[8.5px] font-bold text-[#5b3a06]"><Crown className="h-2 w-2" />地主</span>
                )}
                {!me?.isLandlord && (
                  <span className="rounded-full bg-[#7183a0]/18 px-1 py-[1px] text-[8.5px] font-bold text-[#5a6473]">农民</span>
                )}
              </span>
              {typeof me?.score === 'number' && me.score !== 0 && (
                <span className={`text-[10px] font-bold tabular-nums leading-none ${me.score > 0 ? 'text-[#0f8a3d]' : 'text-[#d6362b]'}`}>
                  {me.score > 0 ? '+' : ''}{me.score}
                </span>
              )}
            </span>
          </div>
          {/* 行动按钮（托管中由 AI 代打） */}
          <div className="flex items-center justify-center gap-2.5">
            {hosting && (
              <span className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-semibold text-white ${BLUE_BTN}`}>
                <Bot className="h-3.5 w-3.5" /> AI 托管中 · 你看着就行
              </span>
            )}
            {!hosting && phase === 'bidding' && myTurn && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => { SND.pass(); onBid(0); }}
                  className={`rounded-full px-5 py-2 text-[13.5px] font-semibold text-[#2a2f3a] active:scale-95 disabled:opacity-50 ${GLASS} ${GLASS_SHADOW}`}
                >
                  {bidStage === 'call' ? '不叫' : bidStage === 'rob' ? '不抢' : '不加倍'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => { if (bidStage === 'call') SND.bid(); else SND.rob(); onBid(1); }}
                  className={`rounded-full px-7 py-2 text-[13.5px] font-bold active:scale-95 disabled:opacity-50 ${BLUE_BTN}`}
                >
                  {bidStage === 'call' ? '叫地主' : bidStage === 'rob' ? '抢地主' : '加倍'}
                </button>
              </>
            )}
            {!hosting && phase === 'playing' && myTurn && (
              <>
                <button type="button" disabled={!canPass || busy} onClick={() => { SND.pass(); onPass(); }} className={`rounded-full px-5 py-2 text-[13.5px] font-semibold text-[#2a2f3a] active:scale-95 disabled:opacity-40 ${GLASS} ${GLASS_SHADOW}`}>
                  不出
                </button>
                <button type="button" onClick={onHint} className={`flex items-center gap-1 rounded-full px-4.5 py-2 text-[13.5px] font-semibold text-[#2a2f3a] active:scale-95 ${GLASS} ${GLASS_SHADOW}`}>
                  <Sparkles className={`h-3.5 w-3.5 ${BLUE_TEXT}`} /> 提示
                </button>
                <button type="button" disabled={selected.length === 0 || busy} onClick={onPlay} className={`rounded-full px-8 py-2 text-[14px] font-bold active:scale-95 disabled:opacity-40 ${BLUE_BTN}`}>
                  出牌
                </button>
              </>
            )}
            {!hosting && phase === 'playing' && !myTurn && (
              <span className="flex items-center gap-1.5 text-[12px] font-medium text-[#6b7179]">
                <span className={`h-1.5 w-1.5 animate-pulse rounded-full bg-[#2f6bdf]`} /> 等待对手出牌…
              </span>
            )}
            {!hosting && phase === 'bidding' && !myTurn && (
              <span className="flex items-center gap-1.5 text-[12px] font-medium text-[#6b7179]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#2f6bdf]" /> 等其他玩家{bidStage === 'call' ? '叫地主' : bidStage === 'rob' ? '抢地主' : '加倍'}…
              </span>
            )}
            {phase === 'ended' && <span className="text-[12px] font-medium text-[#6b7179]">本局结束</span>}
          </div>
          {/* 右下角：我的时钟 + 托管 + 聊天语音（机主令） */}
          <div className="flex shrink-0 items-center gap-2">
            {myTurn && !hosting && phase !== 'ended' && <TurnClock externalLeft={myClockLeft} size={34} />}
            <button
              type="button"
              aria-label={hosting ? '取消托管' : '托管：让AI帮你打'}
              onClick={onHostToggle}
              className={`flex h-9 w-9 items-center justify-center rounded-full text-[12px] font-bold active:scale-95 ${hosting ? BLUE_BTN : `text-[#23262e] ${GLASS} ${GLASS_SHADOW}`}`}
            >
              <Bot className="h-4 w-4" />
            </button>
            <button type="button" aria-label="房间聊天与语音" onClick={onChatToggle} className={`flex h-9 w-9 items-center justify-center rounded-full text-white active:scale-95 ${BLUE_BTN} ${chatOpen ? 'ring-2 ring-white/70' : ''}`}>
              <MessageCircle className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 手牌：整整齐齐一行（不斜不歪——机主令），选中上浮；仅新局重播发牌动画、出牌不闪 */}
        <div
          key={dealKey}
          className="relative z-20 flex h-[108px] shrink-0 touch-none items-end justify-center overflow-hidden px-3 pb-2"
          onPointerDown={onHandDown}
          onPointerMove={onHandMove}
          onPointerUp={onHandUp}
          onPointerCancel={onHandUp}
        >
          <div className="flex items-end">
            {myHand.map((c, i) => {
              const selUp = selected.includes(i) ? 18 : 0;
              return (
                <div
                  key={c}
                  data-hi={i}
                  className="relative cursor-pointer"
                  style={{
                    marginLeft: i > 0 ? -overlap : 0,
                    zIndex: i, // 递增：后牌在上——前牌右缘被压、后牌角标可见
                    transform: `translateY(${-selUp}px)`,
                    animation: 'ddzDeal .42s cubic-bezier(.2,.85,.3,1) both',
                    animationDelay: `${i * 26}ms`,
                  }}
                >
                  <CardFace id={c} size="hand" selected={selected.includes(i)} />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 聊天抽屉（右侧毛玻璃；语音输入在内——右下角入口） */}
      {chatOpen && (
        <>
          <div className="absolute inset-0 z-30 bg-[#22304a]/20" onClick={onChatToggle} />
          <div className="absolute right-0 top-0 z-40 flex h-full w-[292px] flex-col border-l border-white/70 bg-white/85 p-2 backdrop-blur-2xl" style={{ animation: 'ddzSlideR .22s ease-out both' }}>
            {chatPanel}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------- 中央提示（出牌区） ----------------
function CenterLastPlay({ name, cards, typeName }: { name: string; cards: CardId[]; typeName?: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5" style={{ animation: 'ddzPopIn .22s ease-out both' }}>
      <span className={`rounded-full px-3 py-[3px] text-[11px] font-medium text-[#23262e] ${GLASS}`}>
        {name} 出了{typeName ? `（${typeName}）` : ''}
      </span>
      <CardsRow cards={cards} size="mid" />
    </div>
  );
}

// ---------------- 结算面板（白瓷 + 蓝） ----------------
function ResultPanel({ title, sub, rows, onRestart, myWin }: {
  title: string; sub?: string; rows: ReactNode; onRestart: () => void; myWin: boolean;
}) {
  return (
    <div className={`relative w-full max-w-[380px] overflow-hidden rounded-3xl border border-white/80 bg-white/88 p-5 text-center shadow-[0_14px_44px_rgba(24,36,54,0.16)] backdrop-blur-2xl`} style={{ animation: 'ddzPopIn .3s cubic-bezier(.2,.9,.3,1.2) both' }}>
      {myWin && (
        <div
          className="pointer-events-none absolute -inset-16"
          style={{
            animation: 'ddzRays 10s linear infinite',
            background: 'repeating-conic-gradient(from 0deg, rgba(47,107,223,0.12) 0deg 10deg, transparent 10deg 22deg)',
            maskImage: 'radial-gradient(circle at 50% 35%, black 20%, transparent 68%)',
            WebkitMaskImage: 'radial-gradient(circle at 50% 35%, black 20%, transparent 68%)',
          }}
        />
      )}
      <div className={`relative flex items-center justify-center gap-2 text-[24px] font-black tracking-wide ${myWin ? 'text-[#2f6bdf]' : 'text-[#23262e]'}`}>
        {myWin ? <Trophy className="h-7 w-7 text-[#2f6bdf] drop-shadow" /> : <X className="h-6 w-6 text-[#6b7179]" />}
        {title}
      </div>
      {sub && <div className="relative mt-1 text-[12px] font-medium text-[#6b7179]">{sub}</div>}
      <div className="relative mt-3 space-y-1.5">{rows}</div>
      <button type="button" onClick={onRestart} className={`relative mt-4 flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-[15px] font-bold active:scale-95 ${BLUE_BTN}`}>
        <Sparkles className="h-4 w-4" /> 再来一局
      </button>
    </div>
  );
}

// ---------------- 联系人解析（头像/名字跟随全局 + 备注优先） ----------------
function useRosterChars() {
  const [chars, setChars] = useState<ContactRecord[]>([]);
  useEffect(() => {
    let alive = true;
    void listContactsFor('wx')
      .then((list) => { if (alive) setChars(list.filter((c) => c.kind === 'char')); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return chars;
}

export default function DouDizhuApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);
  const [sheet, setSheet] = useState<'none' | 'invite'>('none');
  const [busy, setBusy] = useState(false);
  const [matchBusy, setMatchBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number } | null>(null);

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.setTimeout(() => setToastMsg(''), 2000);
  }, []);

  // 匹配成功（SSE 'matched' → gameRoom 落地）→ 关等待浮层自动进对局
  useEffect(() => {
    if (matchState && gameRoom?.kind === 'ddz') setMatchState(null);
  }, [gameRoom?.id, gameRoom?.kind, matchState]);

  // 已有进行中的斗地主房间 → 直接进房
  useEffect(() => {
    if (gameRoom?.kind === 'ddz' && gameRoom.status !== 'ended' && screen === 'home') {
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'online');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind]);

  // 房间脱落（离开/散场/超时清理）→ 兜底回首页
  useEffect(() => {
    if (!gameRoom && (screen === 'online' || screen === 'lobby')) setScreen('home');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom, screen]);

  // 收到斗地主邀请 → 自动接受
  useEffect(() => {
    if (gameInvite?.gameKind === 'ddz' && gameInvite.roomId) {
      void (async () => {
        try {
          const r = await onlineApi.gameAccept(gameInvite.roomId);
          if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
          setScreen('lobby');
        } catch (e) {
          toast((e as Error).message);
        } finally {
          useOnline.getState().clearGameInvite();
        }
      })();
    }
  }, [gameInvite, toast]);

  const createRoom = async (): Promise<void> => {
    if (!me) { toast('先登录联机账号，就能建房邀请好友'); return; }
    setBusy(true);
    try {
      const r = await onlineApi.gameCreate('ddz');
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      setScreen('lobby');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // 匹配陌生人（机主令「点了要有反应有提示」：点击即反馈 + 等待浮层 + 失败提示）
  const matchStranger = async (): Promise<void> => {
    if (!me) { toast('先登录联机账号，再匹配陌生人'); return; }
    if (matchBusy) return;
    setMatchBusy(true);
    toast('正在为你匹配牌友…');
    try {
      const r = await onlineApi.gameMatch('ddz');
      if (r.room) {
        useOnline.getState().setGameRoom(r.room as GameRoomView);
        setScreen('online');
      } else {
        setMatchState({ open: true, players: r.players ?? 1, at: Date.now() });
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setMatchBusy(false);
    }
  };

  const cancelMatch = async (): Promise<void> => {
    await onlineApi.gameCancelMatch('ddz').catch(() => undefined);
    setMatchState(null);
    toast('已取消匹配');
  };

  const kindRoom = gameRoom?.kind === 'ddz' ? gameRoom : null;
  const inLobby = (screen === 'lobby' || screen === 'home') && kindRoom && kindRoom.status === 'waiting';
  const inOnline = (screen === 'online' || screen === 'lobby') && kindRoom && kindRoom.status !== 'waiting';

  return (
    <IOSScreen className="bg-[#eef0f5] dark:bg-[#141416]">
      {toastMsg && (
        <div className="absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-[#22304a]/88 px-4 py-2 text-[13px] text-white">{toastMsg}</div>
      )}
      {screen === 'home' && (!kindRoom || kindRoom.status === 'ended') && (
        <DdzHome busy={busy} matchBusy={matchBusy} onToast={toast} onCreate={createRoom} onMatch={matchStranger} />
      )}
      {inLobby && <DdzLobby room={kindRoom} onToast={toast} onExit={() => setScreen('home')} setSheet={setSheet} />}
      {inOnline && <OnlineGame room={kindRoom} onToast={toast} onExit={() => setScreen('home')} />}
      {sheet === 'invite' && kindRoom && kindRoom.status === 'waiting' && (
        <InviteSheet room={kindRoom} onClose={() => setSheet('none')} onToast={toast} />
      )}
      {matchState?.open && (
        <GameMatchOverlay
          gameName="斗地主"
          players={matchState.players}
          startedAt={matchState.at}
          onCancel={() => void cancelMatch()}
        />
      )}
    </IOSScreen>
  );
}

// ---------------- 首页（灰白蓝 · 简约 · 无渐变） ----------------
function DdzHome({ busy, matchBusy, authed: _authed, onToast, onCreate, onMatch }: {
  busy: boolean; matchBusy: boolean; authed?: boolean; onToast: (m: string) => void; onCreate: () => void; onMatch: () => void;
}) {
  void onToast;
  return (
    <div className="relative flex h-full w-full flex-col bg-[#eef0f5]">
      <style>{DDZ_KEYFRAMES}</style>
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'repeating-linear-gradient(45deg, rgba(30,44,70,0.02) 0 3px, transparent 3px 9px), repeating-linear-gradient(-45deg, rgba(30,44,70,0.02) 0 3px, transparent 3px 9px)',
      }} />
      {/* 标题 + 卡扇装饰 */}
      <div className="relative flex shrink-0 items-end justify-between px-6 pb-3 pt-[64px]">
        <div>
          <div className="text-[26px] font-black tracking-wide text-[#23262e]">斗地主</div>
          <div className="mt-1.5 text-[11.5px] font-medium text-[#6b7179]">
            发牌 · 叫地主 · 抢地主 · 加倍 · 出牌
          </div>
        </div>
        <div className="flex items-center" style={{ animation: 'ddzFloat 4s ease-in-out infinite' }}>
          <div className="rotate-[10deg]"><CardFace id={48} size="small" /></div>
          <div className="-ml-4 -rotate-[7deg]"><CardFace id={38} size="small" /></div>
          <div className="-ml-4 rotate-[16deg]"><CardFace id={53} size="small" /></div>
        </div>
      </div>

      <div className="relative flex-1 overflow-y-auto px-5 pb-10 pt-2">
        {/* 主入口：邀请好友一起 */}
        <button
          type="button"
          disabled={busy}
          onClick={onCreate}
          className={`relative flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-45 ${BLUE_BTN}`}
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/22">
            <Users className="h-6 w-6 text-white" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[17.5px] font-black">邀请好友一起</span>
            <span className="mt-0.5 block text-[12px] font-medium opacity-80">建房间邀好友 3 人开局 · 人不够自动补位</span>
          </span>
          {busy ? <Loader2 className="h-5 w-5 animate-spin opacity-80" /> : <ChevronLeft className="h-5 w-5 rotate-180 opacity-70" />}
        </button>

        {/* 次入口：匹配陌生人（点击即反馈） */}
        <button
          type="button"
          disabled={matchBusy}
          onClick={onMatch}
          className={`mt-3.5 flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-60 ${GLASS} ${GLASS_SHADOW}`}
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/75">
            <Swords className="h-6 w-6 text-[#2f6bdf]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16.5px] font-bold text-[#23262e]">匹配陌生人</span>
            <span className="mt-0.5 block text-[12px] font-medium text-[#6b7179]">快速匹配牌友 · 人不够秒补开局</span>
          </span>
          {matchBusy ? <Loader2 className="h-5 w-5 animate-spin text-[#2f6bdf]" /> : <ChevronLeft className="h-5 w-5 rotate-180 text-[#23262e]/40" />}
        </button>

        {/* 玩法说明 */}
        <p className="mt-6 text-center text-[11px] leading-relaxed text-[#8a8f96]">
          三人斗地主 · 发牌 → 叫地主 → 抢地主 → 加倍 → 出牌 · 炸弹翻倍 · 春天<br />进牌桌自动转横屏 · 倒计时走完 AI 帮你出 · 随时托管
        </p>
      </div>
    </div>
  );
}

// ---------------- 房间大厅（座位图 + 房主开局自动补位 · 灰白蓝） ----------------
function DdzLobby({ room, onToast, onExit, setSheet }: {
  room: GameRoomView; onToast: (m: string) => void; onExit: () => void; setSheet: (s: 'none' | 'invite') => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const meProfile = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  const [busy, setBusy] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const convKey = `k:${room.id}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];
  const iAmHost = room.hostUserId === myUserId;

  /** 头像/名字跟随全局：我 = 全局档案；联机好友 = 好友列表槽位链头像 + 备注名；陌生人 = 纯色头像（机主令） */
  const resolveMember = useCallback((m: GameMemberView | undefined): { name: string; avatar?: string } => {
    if (!m) return { name: '', avatar: undefined };
    if (m.isMe) {
      return {
        name: (meProfile?.nickname ?? m.name) || '我',
        avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined,
      };
    }
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      return { name: c ? displayNameOf(c) : m.name, avatar: (c?.avatar ?? '') || undefined };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    // 陌生人（匹配认识/非好友）：纯色头像（机主令「陌生人头像变成纯色」）
    return { name: m.name, avatar: undefined };
  }, [chars, friends, meProfile]);

  const start = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await onlineApi.gameStart(room.id);
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const leave = async (): Promise<void> => {
    try {
      await onlineApi.gameLeave(room.id);
      useOnline.getState().setGameRoom(null);
    } catch { /* 已散 */ }
    onExit();
  };

  const others = room.members.filter((m) => !m.isMe);
  const [oA, oB] = [others[0], others[1]];

  return (
    <div className="relative flex h-full w-full flex-col bg-[#eef0f5]">
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'repeating-linear-gradient(45deg, rgba(30,44,70,0.02) 0 3px, transparent 3px 9px), repeating-linear-gradient(-45deg, rgba(30,44,70,0.02) 0 3px, transparent 3px 9px)',
      }} />
      <IOSNavBar
        title="斗地主房间"
        large={false}
        left={
          <button type="button" aria-label="退出房间" onClick={() => void leave()} className="-ml-1 flex items-center text-[17px] text-[#23262e] active:opacity-50">
            <LogOut className="h-5 w-5" /> 退出
          </button>
        }
        right={
          iAmHost ? (
            <button type="button" disabled={busy} onClick={() => void start()} className={`rounded-full px-3.5 py-1.5 text-[13px] font-bold disabled:opacity-50 ${BLUE_BTN}`}>
              {busy ? '开局中…' : '开局'}
            </button>
          ) : null
        }
      />
      <div className="relative flex-1 overflow-y-auto px-4 pb-6">
        {/* 座位图：左右对手在上，我居下（头像/名字无边框） */}
        <div className="mx-auto mt-2 flex max-w-[320px] flex-col items-center">
          <div className="flex w-full justify-between px-3">
            {[oA, oB].map((m, i) => {
              const r = resolveMember(m);
              return (
                <div key={m?.id ?? `slot-${i}`} className="flex w-[110px] flex-col items-center gap-1.5">
                  {m ? (
                    <div className="relative">
                      <AvatarImg src={r.avatar} name={r.name} size={54} shape="circle" />
                      {room.hostUserId && m.userId === room.hostUserId && (
                        <span className="absolute -top-1.5 left-1/2 -translate-x-1/2 rounded-full bg-[#f0b429] px-1.5 py-[1px] text-[9px] font-bold text-[#5b3a06] shadow">房主</span>
                      )}
                    </div>
                  ) : (
                    <div className="grid h-[62px] w-[62px] place-items-center rounded-full border-[2.5px] border-dashed border-[#9aa1aa]">
                      <Plus className="h-6 w-6 text-[#9aa1aa]" />
                    </div>
                  )}
                  <span className={`max-w-full truncate text-[12.5px] font-semibold ${m ? 'text-[#23262e]' : 'text-[#8a8f96]'}`}>{m ? r.name : '等待加入'}</span>
                </div>
              );
            })}
          </div>
          {/* 桌心：玻璃桌面 + 三张牌背 */}
          <div className="relative my-3 flex h-[86px] w-full items-center justify-center">
            <div className={`absolute inset-x-6 top-1/2 h-[52px] -translate-y-1/2 rounded-[999px] ${GLASS} ${GLASS_SHADOW}`}>
              <div className="absolute inset-0 flex items-center justify-center gap-1.5">
                <CardBack size="small" />
                <CardBack size="small" />
                <CardBack size="small" />
              </div>
            </div>
          </div>
          {/* 我的座位 */}
          <div className="flex w-[110px] flex-col items-center gap-1.5">
            {(() => {
              const m = room.members.find((x) => x.isMe);
              const r = resolveMember(m);
              return m ? (
                <>
                  <AvatarImg src={r.avatar} name={r.name} size={54} shape="circle" />
                  <span className="max-w-full truncate text-[12.5px] font-semibold text-[#23262e]">{r.name}</span>
                </>
              ) : null;
            })()}
          </div>
        </div>

        {/* 成员数 */}
        <div className={`mx-auto mt-3 flex max-w-[320px] items-center justify-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium text-[#4b5159] ${GLASS}`}>
          <span className="font-semibold tabular-nums">{room.members.length}/3</span>
          <span className="h-3 w-px bg-[#23262e]/10" />
          <span>{iAmHost ? '人不够开局会自动补位' : '等房主开局'}</span>
        </div>

        {/* 统一邀请入口（好友 + AI 角色混排，无标签） */}
        {iAmHost && (
          <button type="button" onClick={() => setSheet('invite')} className={`mx-auto mt-4 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl py-3 text-[15px] font-bold active:opacity-70 ${BLUE_BTN}`}>
            <Users className="h-4 w-4" /> 邀请好友
          </button>
        )}

        {/* 大厅聊天 */}
        <button type="button" onClick={() => setChatOpen((v) => !v)} className={`mx-auto mt-4 flex w-full max-w-[320px] items-center justify-between rounded-2xl px-4 py-3 text-left ${GLASS} ${GLASS_SHADOW}`}>
          <div className="flex items-center gap-2 text-[15px] font-medium text-[#23262e]"><MessageCircle className="h-4 w-4 text-[#2f6bdf]" /> 房间闲聊</div>
          <div className="text-[12px] text-[#8a8f96]">{msgs.length > 0 ? `${msgs.length} 条` : '开聊'} {chatOpen ? '收起' : ''}</div>
        </button>
        {chatOpen && (
          <div className="mx-auto mt-2 max-w-[320px]">
            <GameChatPanel roomId={room.id} members={room.members} compact />
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- 邀请浮层（好友 + AI 角色混排 · 无标签 · 灰白蓝底片） ----------------
function InviteSheet({ room, onClose, onToast }: {
  room: GameRoomView; onClose: () => void; onToast: (m: string) => void;
}) {
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  const [busy, setBusy] = useState(false);

  const inviteFriend = async (peerId: string): Promise<void> => {
    try {
      await onlineApi.gameInvite(room.id, peerId);
      onToast('邀请已发出');
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const addAi = async (c: ContactRecord): Promise<void> => {
    setBusy(true);
    try {
      const r = await onlineApi.gameAddAi(room.id, {
        name: displayNameOf(c), avatar: c.avatar ?? '', localCharId: c.id,
        persona: c.persona, background: c.background, expressStyle: c.expressStyle,
        customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
        occupation: c.occupation, region: c.region, nickname: c.nickname,
      });
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      onToast(`${displayNameOf(c)} 进房间了`);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end bg-[#22304a]/35" onClick={onClose}>
      <div
        className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl border-t border-white/70 bg-white/92 p-4 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#23262e]/15" />
        <div className="flex items-center justify-between px-1 pb-3">
          <div className="text-[17px] font-bold text-[#23262e]">邀请好友</div>
          <button type="button" aria-label="关闭" onClick={onClose} className={`rounded-full px-2.5 py-1 text-[12.5px] font-medium text-[#4b5159] ${GLASS}`}>关闭</button>
        </div>

        {friends.length === 0 && chars.length === 0 && (
          <div className="rounded-xl bg-[#eef0f5] px-3 py-8 text-center text-[13px] font-medium text-[#8a8f96]">
            还没有好友 · 先去微信「找人」加好友，或在联系人里添加 AI 角色
          </div>
        )}
        {friends.map((f) => (
          <button key={`f-${f.userId}`} type="button" onClick={() => void inviteFriend(f.userId)} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#eef0f5]">
            <AvatarImg src={platformAvatar(f, 'wx') || f.avatar || undefined} name={onlineDisplayName(f, 'wx')} size={42} shape="circle" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium text-[#23262e]">{onlineDisplayName(f, 'wx')}</div>
              <div className="text-[11px] text-[#8a8f96]">{f.online ? '在线' : '离线'}</div>
            </div>
            <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${BLUE_BTN}`}>邀请</span>
          </button>
        ))}
        {chars.map((c) => (
          <button
            key={`c-${c.id}`}
            type="button"
            disabled={busy}
            onClick={() => void addAi(c)}
            className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#eef0f5] disabled:opacity-50"
          >
            <AvatarImg src={c.avatar ?? undefined} name={displayNameOf(c)} size={42} shape="circle" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium text-[#23262e]">{displayNameOf(c)}</div>
              <div className="truncate text-[11px] text-[#8a8f96]">{c.persona?.slice(0, 30) ?? ''}</div>
            </div>
            <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${BLUE_BTN}`}>邀请</span>
          </button>
        ))}
        <div className="h-4" />
      </div>
    </div>
  );
}

// ---------------- 公用：聊天面板（联机房间；浅色毛玻璃；无 AI 标签） ----------------
function GameChatPanel({ roomId, members, compact }: { roomId: string; members: GameRoomView['members']; compact?: boolean }) {
  const convKey = `k:${roomId}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const myUserId = useOnline((s) => s.me?.userId ?? '');

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length]);

  void members;

  const send = async (): Promise<void> => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    setText('');
    try {
      const r = await onlineApi.gameChatSend(roomId, 'text', t);
      useOnline.getState().appendMsg(r.message);
    } catch { /* 失败静默 */ } finally {
      setSending(false);
    }
  };

  const onVoice = async (voiceDataUrl: string, dur: number, wave: number[], transcript: string): Promise<void> => {
    try {
      const r = await onlineApi.gameChatSend(roomId, 'voice', '', { voice: voiceDataUrl, dur, wave, transcript });
      useOnline.getState().appendMsg(r.message);
    } catch { /* 失败静默 */ }
  };

  return (
    <div className={`flex min-h-0 flex-col rounded-2xl border border-white/70 bg-white/65 p-2 shadow-lg backdrop-blur-xl ${compact ? '' : 'flex-1'}`}>
      <div ref={listRef} className={`min-h-0 flex-1 overflow-y-auto px-1 ${compact ? 'max-h-56' : ''} [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}>
        {msgs.length === 0 && <div className="py-6 text-center text-[12px] font-medium text-[#8a8f96]">还没人说话，发条消息开聊吧</div>}
        {msgs.map((m) => {
          const mine = m.senderKind === 'user' && m.senderId === myUserId;
          const p = m.payload as { voice?: string; dur?: number; transcript?: string };
          return (
            <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'} mb-2`}>
              <div className="mb-0.5 text-[10px] font-medium text-[#8a8f96]">{m.senderName}</div>
              {m.kind === 'system'
                ? <div className="rounded-lg bg-[#eef0f5] px-2.5 py-1 text-[12px] font-medium text-[#6b7179]">{m.content}</div>
                : m.kind === 'voice' && p?.voice
                  ? (
                    <button
                      type="button"
                      aria-label={`播放 ${Math.round(Number(p.dur ?? 0))} 秒语音`}
                      onClick={() => { void new Audio(p.voice as string).play().catch(() => undefined); }}
                      className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-[13px] font-medium ${GLASS} text-[#23262e]`}
                    >
                      <Volume2 className="h-4 w-4" /> {Math.round(Number(p.dur ?? 0))}&quot;
                    </button>
                  )
                  : (
                    <div className={`max-w-[80%] rounded-xl px-3 py-2 text-[14px] leading-snug ${mine ? `text-white ${BLUE_BTN}` : 'bg-white text-[#23262e] shadow-[0_1px_6px_rgba(24,36,54,0.1)]'}`}>
                      {m.content}
                    </div>
                  )}
            </div>
          );
        })}
      </div>
      <ChatInputRow text={text} setText={setText} onSend={() => void send()} onVoice={onVoice} />
    </div>
  );
}

function ChatInputRow({ text, setText, onSend, onVoice }: {
  text: string; setText: (t: string) => void; onSend: () => void;
  onVoice: (voiceDataUrl: string, dur: number, wave: number[], transcript: string) => void;
}) {
  const [holdErr, setHoldErr] = useState('');
  const rec = useVoiceRecorder({
    onResult: (result) => {
      if (!result) return;
      const fr = new FileReader();
      fr.onload = (): void => {
        onVoice(String(fr.result), result.duration, result.wave, result.transcript ?? '');
      };
      fr.readAsDataURL(result.blob);
    },
    onStartError: (msg) => setHoldErr(msg),
  });

  return (
    <div className="relative mt-2 flex items-center gap-2 px-1">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') onSend(); }}
        placeholder="说点什么…"
        maxLength={400}
        className="min-w-0 flex-1 rounded-full border border-[#23262e]/10 bg-white px-4 py-2 text-[14px] text-[#23262e] outline-none placeholder:text-[#9aa1aa]"
      />
      <button type="button" aria-label="发送" onClick={onSend} className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full shadow ${BLUE_BTN}`}>
        <Send className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label={rec.phase === 'recording' ? '松开结束录音' : '按住说话'}
        onPointerDown={(e) => { e.preventDefault(); rec.start(); }}
        onPointerUp={(e) => { e.preventDefault(); rec.finish(); }}
        onPointerLeave={() => { if (rec.phase === 'recording') rec.finish(); }}
        className={`flex h-9 shrink-0 touch-none select-none items-center gap-1 rounded-full px-3 text-[12px] font-medium ${rec.phase === 'recording' ? 'bg-[#e5484d] text-white' : 'border border-[#23262e]/10 bg-white text-[#4b5159]'}`}
      >
        <Mic className="h-4 w-4" />
        {rec.phase === 'recording' ? `${Math.floor(rec.seconds)}s` : '语音'}
      </button>
      {holdErr && <span className="absolute -top-5 left-1 text-[10px] text-[#e5484d]">{holdErr}</span>}
    </div>
  );
}

// ---------------- 联机对局（横屏牌桌 + AI 归属代跑 + 倒计时 AI 代打 + 托管 + 聊天/语音 + 记忆写入） ----------------
function OnlineGame({ room, onToast, onExit }: { room: GameRoomView; onToast: (m: string) => void; onExit: () => void }) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const meProfile = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  const ddz = room.ddz;
  const convKey = `k:${room.id}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];
  const [chatOpen, setChatOpen] = useState(false);
  const [sel, setSel] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [tableTalk, setTableTalk] = useState<{ id: string; memberRowId: string; text: string; at: number }[]>([]);
  const [hosting, setHosting] = useState(false);
  const [turnLeft, setTurnLeft] = useState<number | null>(null);
  const landlordSeenRef = useRef('');
  const hintIdx = useRef(0);

  const members = room.members;
  const myMember = members.find((m) => m.isMe) ?? null;
  const myAi = members.filter((m) => m.kind === 'ai' && m.mine);
  const turnMember = ddz?.turnMemberRowId ? members.find((m) => m.id === ddz.turnMemberRowId) ?? null : null;
  const isMyTurn = !!turnMember && (turnMember.isMe || turnMember.mine);
  const landlord = ddz?.landlordMemberRowId ? members.find((m) => m.id === ddz.landlordMemberRowId) ?? null : null;
  const lastPlay = ddz?.lastPlay ?? null;
  const myHand = room.myHand ?? [];
  const phase = ddz?.phase ?? 'bidding';
  const bidStage: 'call' | 'rob' | 'double' = ddz?.bidStage ?? 'call';
  const bidLog = ddz?.bidLog ?? [];
  const ended = phase === 'ended';

  // 进牌桌：锁横屏 + 隐藏状态栏（机主令「房间不要显示状态栏」）；退出恢复
  useEffect(() => {
    void tryLandscapeLock();
    setImmersive(true);
    return () => {
      void releaseLandscapeLock();
      setImmersive(false);
    };
  }, []);

  /** 头像/名字跟随全局：我 = 全局档案；联机好友 = 槽位链头像 + 备注名；陌生人 = 纯色头像（机主令） */
  const resolveMember = useCallback((m: GameMemberView): { name: string; avatar?: string } => {
    if (m.isMe) {
      return {
        name: (meProfile?.nickname ?? m.name) || '我',
        avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined,
      };
    }
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      return { name: c ? displayNameOf(c) : m.name, avatar: (c?.avatar ?? '') || undefined };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    return { name: m.name, avatar: undefined }; // 陌生人：纯色头像
  }, [chars, friends, meProfile]);

  // 清空选择：手牌变化时
  useEffect(() => {
    setSel([]);
  }, [room.id, room.seed, phase]);

  /** AI 视角状态重建（纯函数——参数传入最新房间视图，看门狗代打用） */
  const buildFakeState = useCallback((z: GameRoomView, memberRowId: string, hand: CardId[]): DdzState | null => {
    const d = z.ddz;
    if (!d) return null;
    const seatIdx = z.members.findIndex((m) => m.id === memberRowId);
    if (seatIdx < 0) return null;
    const landlordIdx = d.landlordMemberRowId ? z.members.findIndex((m) => m.id === d.landlordMemberRowId) : -1;
    const lp = d.lastPlay;
    const fake: DdzState = {
      phase: 'playing', seed: d.seed,
      players: z.members.map((m, i) => ({
        key: m.id, name: m.name,
        hand: i === seatIdx ? hand : new Array(d.handLens[i] ?? 0).fill(0) as CardId[],
        playedCount: d.playedCounts[i] ?? 0, bid: d.bids[i] ?? 0, isOut: false,
      })),
      bottom: d.bottom, landlord: landlordIdx, turn: seatIdx,
      lastPlay: lp && lp.cards.length > 0
        ? { by: z.members.findIndex((m) => m.id === lp.memberRowId), shape: classify(lp.cards) ?? null }
        : null,
      passes: d.passes, multiplier: d.multiplier, baseUnit: d.baseUnit, bombCount: d.bombCount,
      history: [], result: null, bidTurn: 0, redeal: d.redeal,
      bidStage: 'call', caller: -1, bidLog: [], doubles: [-1, -1, -1],
    };
    if (fake.lastPlay && fake.lastPlay.by < 0) fake.lastPlay = null;
    if (fake.lastPlay && !fake.lastPlay.shape) fake.lastPlay = null;
    return fake;
  }, []);

  /** 代行动作（最新视图上决策）：AI 座位代跑 / 我的托管 / 我的倒计时到期代打共用 */
  const actFor = useCallback((z: GameRoomView, actorId: string): void => {
    const d = z.ddz;
    if (!d) return;
    const actor = z.members.find((m) => m.id === actorId);
    if (!actor) return;
    const hand = actor.isMe ? (z.myHand ?? []) : (z.myAiHands[actor.id] ?? []);
    if (d.phase === 'bidding') {
      const act = d.bidStage === 'double' ? decideDouble(hand) : decideBid(hand);
      void onlineApi.gameDdzBid(z.id, actorId, act).catch(() => undefined);
    } else if (d.phase === 'playing') {
      const fake = buildFakeState(z, actorId, hand);
      const seatIdx = z.members.findIndex((m) => m.id === actorId);
      const move = fake ? decideMoveState(fake, seatIdx) : null;
      if (move) void onlineApi.gameDdzPlay(z.id, actorId, move.cards).catch(() => undefined);
      else void onlineApi.gameDdzPass(z.id, actorId).catch(() => undefined);
    }
  }, [buildFakeState]);

  // 看门狗自愈代打（v4.9.51 根修卡局）：每 ~0.9s 检查最新房态，轮到「我的 AI 座位 / 托管中的我」
  // 就按各自时机代打；同一决策点若请求被拒/丢失 → 周期重试直到局面推进（不再一次性武装后卡死）。
  // 我的非托管回合：20.5s 后兑现代打（时间完了让 AI 帮你出——机主令），不干扰手动操作窗口。
  const watchdogRef = useRef(new Map<string, { start: number; acted: number }>());
  useEffect(() => {
    const iv = window.setInterval(() => {
      const z = useOnline.getState().gameRoom;
      if (!z || z.kind !== 'ddz' || z.status !== 'playing' || !z.ddz) return;
      const d = z.ddz;
      if (d.phase !== 'bidding' && d.phase !== 'playing') return;
      const actor = z.members.find((m) => m.id === d.turnMemberRowId);
      if (!actor || !(actor.isMe || actor.mine)) return;
      const now = Date.now();
      const key = `w:${d.seed}:${d.phase}:${d.turnMemberRowId}:${d.histSeq ?? 0}:${d.passes}:${d.bidStage}`;
      let rec = watchdogRef.current.get(key);
      if (!rec) {
        rec = { start: now, acted: 0 };
        watchdogRef.current.set(key, rec);
        if (watchdogRef.current.size > 80) watchdogRef.current.clear();
      }
      const isAi = actor.kind === 'ai';
      const delay = isAi ? 1000 : hosting ? 1200 : 20_500;
      const retry = isAi ? 2600 : hosting ? 2400 : 20_000;
      if (now - rec.start < delay) return;
      if (rec.acted && now - rec.acted < retry) return;
      rec.acted = now;
      actFor(z, actor.id);
    }, 900);
    return () => window.clearInterval(iv);
  }, [hosting, actFor]);

  // 我的回合倒计时（真时钟数据源，纯展示；到期代打由看门狗 20.5s 兑现）
  useEffect(() => {
    const myRowId = myMember?.id;
    const active = !!ddz && !!myRowId && ddz.turnMemberRowId === myRowId && (ddz.phase === 'bidding' || ddz.phase === 'playing');
    if (!active || hosting) { setTurnLeft(null); return; }
    const total = 20_000;
    const t0 = Date.now();
    setTurnLeft(20);
    const iv = window.setInterval(() => {
      setTurnLeft(Math.max(0, (total - (Date.now() - t0)) / 1000));
    }, 250);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.phase, ddz?.turnMemberRowId, ddz?.seed, ddz?.histSeq, hosting, ended]);

  // 牌局事件插话（炸弹/火箭/飞机/长顺/大牌对/报牌——气泡在头像上面）
  useEffect(() => {
    if (!ddz) return;
    const last = ddz.history[ddz.history.length - 1];
    if (!last) return;
    const talker = members.find((m) => m.id === last.memberRowId);
    if (!talker || talker.kind !== 'ai') return;
    const idx = members.indexOf(talker);
    const left = ddz.handLens[idx] ?? 0;
    let kind = '';
    if (last.type === 'rocket') kind = 'rocket';
    else if (last.type === 'bomb') kind = 'bomb';
    else if (last.type === 'plane' || last.type === 'plane1' || last.type === 'plane2') kind = 'plane';
    else if (last.type === 'straight' && last.len >= 7) kind = 'long';
    else if (last.type === 'pair' && last.rank >= 14) kind = 'bigpair';
    let talk = kind ? pickTableTalk(kind) : '';
    if (!talk && left > 0 && left <= 2) talk = pickTableTalk('left2');
    if (talk) {
      setTableTalk((t) => [...t.slice(-4), { id: `${last.memberRowId}-${ddz!.histSeq}`, memberRowId: last.memberRowId, text: talk, at: Date.now() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.histSeq]);

  // 叫/抢/加倍表态插话（AI 座位）
  useEffect(() => {
    if (!ddz) return;
    const last = ddz.bidLog[ddz.bidLog.length - 1];
    if (!last) return;
    const talker = members.find((m) => m.id === last.memberRowId);
    if (!talker || talker.kind !== 'ai') return;
    let kind = '';
    if (last.stage === 'call' && last.act === 1) kind = 'call';
    else if (last.stage === 'rob' && last.act === 1) kind = 'rob';
    else if (last.stage === 'double') kind = last.act === 1 ? 'doubleY' : 'doubleN';
    const talk = kind ? pickTableTalk(kind) : '';
    if (talk) {
      setTableTalk((t) => [...t.slice(-4), { id: `bid-${ddz!.bidLog!.length}`, memberRowId: last.memberRowId, text: talk, at: Date.now() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.bidLog?.length]);

  // 地主诞生插话（AI 当地主）
  useEffect(() => {
    if (!ddz || phase !== 'bidding' || bidStage !== 'double') return;
    const lord = members.find((m) => m.id === ddz.landlordMemberRowId);
    if (!lord || lord.kind !== 'ai') return;
    const key = `${ddz.seed}:${ddz.landlordMemberRowId}`;
    if (landlordSeenRef.current === key) return;
    landlordSeenRef.current = key;
    const talk = pickTableTalk('landlord');
    if (talk) {
      setTableTalk((t) => [...t.slice(-4), { id: `lord-${key}`, memberRowId: lord.id, text: talk, at: Date.now() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.landlordMemberRowId, ddz?.bidStage, phase]);

  useEffect(() => {
    if (tableTalk.length === 0) return;
    const timer = window.setTimeout(() => setTableTalk((t) => t.slice(1)), 3200);
    return () => window.clearTimeout(timer);
  }, [tableTalk]);

  // AI 聊天回复（归属我的 AI 成员；聊天最后一条是真人时触发）
  const chatLast = msgs[msgs.length - 1];
  useEffect(() => {
    if (!chatLast || chatLast.senderKind !== 'user') return;
    const myAiMembers = myAi.filter((a) => a.localCharId || a.snapshot);
    if (myAiMembers.length === 0) return;
    const mentioned = myAiMembers.filter((a) => chatLast.content.includes(`@${a.name}`));
    const speakers = mentioned.length > 0 ? mentioned.slice(0, 1) : (Math.random() < 0.75 ? [myAiMembers[Math.floor(Math.random() * myAiMembers.length)]] : []);
    for (const sp of speakers) {
      void (async () => {
        await new Promise((r) => setTimeout(r, 900 + Math.random() * 1400));
        const roster = members.map((m) => `${m.name}`).join('、');
        const history: GameChatMsg[] = msgs.slice(-20).map((m) => {
          const p = m.payload as { voice?: string; dur?: number; transcript?: string };
          const text = m.kind === 'voice' ? `[语音 ${Math.round(Number(p?.dur ?? 0))}秒]${p?.transcript ? ' ' + String(p.transcript) : ''}` : m.content;
          return { name: m.senderName, text, from: m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system' };
        });
        const gameContext = ddz
          ? `当前阶段：${phase === 'bidding' ? (bidStage === 'call' ? '叫地主中' : bidStage === 'rob' ? '抢地主中' : '加倍中') : phase === 'playing' ? '出牌中' : '已结束'}；${landlord ? `地主是${landlord.name}` : '地主未定'}；各人剩余牌数：${members.map((m, i) => `${m.name} ${ddz.handLens[i] ?? '?'}张`).join('、')}${lastPlay ? `；刚刚${lastPlay.name}出了${lastPlay.cards.map(cardName).join(' ')}` : ''}${ddz.result ? `；对局结束：${ddz.result.winner}号位赢了` : ''}。`
          : '牌局未开始';
        const segs = await gameAiChatReply(
          { id: sp.id, name: sp.name, localCharId: sp.localCharId, snapshot: sp.snapshot },
          { gameName: '斗地主', gameContext, history, trigger: { name: chatLast.senderName, text: chatLast.content, from: 'user' }, roster },
        );
        for (let i = 0; i < segs.length; i++) {
          if (i > 0) await new Promise((r) => setTimeout(r, 480 + Math.random() * 620));
          try {
            const r = await onlineApi.gameChatSendAi(room.id, sp.id, 'text', segs[i]);
            useOnline.getState().appendMsg(r.message);
          } catch { /* 发送失败静默 */ }
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatLast?.id]);

  // 出牌/过牌/叫抢加倍
  const doPlay = async (): Promise<void> => {
    if (!turnMember || !isMyTurn || busy) return;
    const cards = sel.map((i) => myHand[i]);
    const shape = classify(cards);
    if (!shape) return onToast('牌型不合法');
    if (lastPlay && !beats(shape, classify(lastPlay.cards))) return onToast('压不过上家');
    setBusy(true);
    try {
      await onlineApi.gameDdzPlay(room.id, turnMember.id, cards);
      setSel([]);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doPass = async (): Promise<void> => {
    if (!turnMember || !isMyTurn || busy) return;
    if (!lastPlay) return onToast('自由出牌，必须出');
    setBusy(true);
    try {
      await onlineApi.gameDdzPass(room.id, turnMember.id);
      setSel([]);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doBid = async (act: number): Promise<void> => {
    if (!turnMember || !isMyTurn || busy || phase !== 'bidding') return;
    setBusy(true);
    try {
      await onlineApi.gameDdzBid(room.id, turnMember.id, act);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** 提示：循环给出所有能压过的牌组（每次点换一组） */
  const applyHint = (): void => {
    const shape = lastPlay && lastPlay.cards.length > 0 ? classify(lastPlay.cards) : null;
    const moves = genMoves(myHand, shape);
    if (moves.length === 0) return;
    const pick = moves[hintIdx.current % moves.length];
    hintIdx.current = (hintIdx.current + 1) % moves.length;
    setSel(pick.cards.map((c) => myHand.indexOf(c)).filter((i) => i >= 0));
  };

  const leave = async (): Promise<void> => {
    setHosting(false);
    try {
      await onlineApi.gameLeave(room.id);
    } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
    onExit();
  };

  const restart = async (): Promise<void> => {
    try {
      const r = await onlineApi.gameRestart(room.id);
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      watchdogRef.current.clear();
      hintIdx.current = 0;
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  // 赛后记忆 + 事件插话
  const memDone = useRef(false);
  useEffect(() => {
    if (phase !== 'ended' || !ddz?.result || memDone.current) return;
    memDone.current = true;
    const myName = myMember?.name ?? '我';
    for (const m of members) {
      if (m.kind !== 'ai' || !m.mine || !m.localCharId) continue;
      const isWinner = m.id === members[ddz.result.winner]?.id;
      const summary = `和${members.filter((x) => x.id !== m.id).map((x) => x.name).join('、')}打了一局斗地主，${ddz.result.landlordWon ? '地主赢了' : '农民赢了'}，${isWinner ? '我是赢家' : '我输了'}，本局${ddz.multiplier}倍，${myName}是${members[ddz.result.winner]?.id === myMember?.id ? '赢家' : '输家'}。`;
      gameMemoryWrite({ id: m.id, name: m.name, localCharId: m.localCharId, snapshot: m.snapshot }, { gameName: '斗地主', summary, roomId: room.id });
      setTableTalk((t) => [...t.slice(-3), { id: `${m.id}-end`, memberRowId: m.id, text: pickTableTalk(isWinner ? 'win' : 'lose'), at: Date.now() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, ddz?.result]);

  /** AI 聊天消息预览（8s 内的最新一条 → 头顶气泡） */
  const chatBubbleFor = (m: GameMemberView): string | null => {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const x = msgs[i];
      if (x.senderKind === 'ai' && x.senderId === m.id) {
        if (Date.now() - new Date(x.createdAt).getTime() > 8000) return null;
        const p = x.payload as { transcript?: string };
        const text = x.kind === 'voice' && p?.transcript ? String(p.transcript) : x.content;
        return text || null;
      }
    }
    return null;
  };

  /** 最新表态（叫/抢/加倍 → 气泡文案） */
  const actPillFor = (m: GameMemberView): string | null => {
    if (phase !== 'bidding') return null;
    const last = [...bidLog].reverse().find((b) => b.memberRowId === m.id);
    if (!last) return null;
    if (last.act === 1) {
      if (last.stage === 'call') return '叫地主';
      if (last.stage === 'rob') return '抢地主';
      return '加倍';
    }
    if (last.stage === 'call') return '不叫';
    if (last.stage === 'rob') return '不抢';
    return '不加倍';
  };

  // 组装座位视图（[我, 上家(左), 下家(右)]）
  const others = members.filter((m) => !m.isMe);
  const seatList: TableSeat[] = [
    (() => {
      const r = resolveMember(myMember ?? members[0]);
      return {
        id: myMember?.id ?? 'me', name: r.name, avatar: r.avatar,
        isAi: false, isMe: true, isLandlord: landlord?.id === myMember?.id, isTurn: turnMember?.id === myMember?.id,
        handCount: myHand.length,
        actPill: actPillFor(myMember ?? members[0]),
        lastCards: lastPlay && lastPlay.memberRowId === myMember?.id ? lastPlay.cards : null,
        bubble: null,
        score: ended && ddz?.result ? (ddz.result.scores[members.indexOf(myMember ?? members[0])] ?? 0) : null,
        isHuman: true,
      };
    })(),
    ...others.map((m): TableSeat => {
      const idx = members.indexOf(m);
      const talk = tableTalk.filter((t) => t.memberRowId === m.id).slice(-1)[0];
      const r = resolveMember(m);
      return {
        id: m.id, name: r.name, avatar: r.avatar,
        isAi: m.kind === 'ai', isMe: false, isLandlord: landlord?.id === m.id, isTurn: turnMember?.id === m.id,
        handCount: ddz?.handLens[idx] ?? 17,
        actPill: actPillFor(m),
        lastCards: lastPlay && lastPlay.memberRowId === m.id ? lastPlay.cards : null,
        bubble: talk?.text ?? chatBubbleFor(m),
        score: ended && ddz?.result ? (ddz.result.scores[idx] ?? 0) : null,
        isHuman: m.kind === 'user',
      };
    }),
  ];

  const centerHint = phase === 'bidding'
    ? (turnMember ? `${turnMember.name} 正在${bidStage === 'call' ? '叫地主' : bidStage === 'rob' ? '抢地主' : '选择加倍'}…` : '发牌完毕')
    : lastPlay && lastPlay.cards.length > 0
      ? <CenterLastPlay name={lastPlay.name} cards={lastPlay.cards} typeName={lastPlay.type} />
      : <div className={`rounded-2xl px-4 py-2 text-[13px] font-medium text-[#23262e] ${GLASS}`}>{turnMember ? `${turnMember.name} 思考中…` : ''} 新一轮自由出牌</div>;

  const resultRows = ended && ddz?.result ? (
    <div className="space-y-1.5">
      {members.map((m, i) => {
        const sc = ddz?.result?.scores[i] ?? 0;
        const r = resolveMember(m);
        return (
          <div key={m.id} className="flex items-center justify-between rounded-xl bg-white/75 px-3 py-2 text-[13px] font-medium text-[#23262e]">
            <span className="flex items-center gap-1.5 truncate">
              <AvatarImg src={r.avatar} name={r.name} size={22} shape="circle" />
              {r.name}
              {m.id === landlord?.id && <Crown className="h-3 w-3 text-[#f0b429]" />}
            </span>
            <span className={`font-bold tabular-nums ${sc > 0 ? 'text-[#0f8a3d]' : sc < 0 ? 'text-[#d6362b]' : 'text-[#6b7179]'}`}>
              {sc > 0 ? '+' : ''}{sc}
            </span>
          </div>
        );
      })}
    </div>
  ) : null;

  const myWin = ended && ddz?.result ? (ddz.result.scores[members.indexOf(myMember ?? members[0])] ?? 0) > 0 : false;

  return (
    <LandscapeStage hint="已切换横屏牌桌">
      <TableView
        seats={seatList}
        phase={phase}
        bidStage={bidStage}
        bottom={{ cards: ddz?.bottom ?? [], revealed: phase !== 'bidding' && !!landlord || bidStage === 'double' }}
        multiplier={ddz?.multiplier ?? 1}
        baseUnit={ddz?.baseUnit ?? 10}
        myHand={myHand}
        selected={sel}
        onSelect={(i, mode) => setSel((s) => {
          if (mode === 'toggle') return s.includes(i) ? s.filter((x) => x !== i) : [...s, i];
          if (mode === 'add') return s.includes(i) ? s : [...s, i].sort((a, b) => a - b);
          return s.filter((x) => x !== i);
        })}
        myTurn={isMyTurn && !!turnMember?.isMe}
        busy={busy}
        canPass={!!lastPlay && lastPlay.cards.length > 0}
        onBid={(a) => void doBid(a)}
        onPlay={() => void doPlay()}
        onPass={() => void doPass()}
        onHint={applyHint}
        chatOpen={chatOpen}
        onChatToggle={() => setChatOpen((v) => !v)}
        chatPanel={<GameChatPanel roomId={room.id} members={members} />}
        resultPanel={ended && ddz?.result ? (
          <ResultPanel
            title={myWin ? '胜利！' : '惜败'}
            sub={ddz.result.landlordWon ? '地主赢了' : '农民赢了'}
            myWin={myWin}
            rows={resultRows}
            onRestart={() => void restart()}
          />
        ) : undefined}
        onExit={() => void leave()}
        centerHint={centerHint}
        roomNo={room.id.slice(-6).toUpperCase()}
        dealKey={`online-${room.id}-${room.seed ?? ''}-${ddz?.redeal ?? 0}`}
        endSound={myWin ? 'win' : 'lose'}
        hosting={hosting}
        onHostToggle={() => setHosting((v) => !v)}
        myClockLeft={turnLeft}
      />
    </LandscapeStage>
  );
}
