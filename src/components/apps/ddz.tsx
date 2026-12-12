'use client';

/**
 * 斗地主 App（v4.9.50 灰白毛玻璃重制 · 机主令「删除重建」）：
 * 1) 整体风格（机主令「斗地主再美化，变成灰白毛玻璃风格，所有的再美化」）：全链路
 *    （首页 / 房间大厅 / 邀请浮层 / 横屏牌桌 / 结算面板 / 聊天抽屉）统一浅灰毛玻璃——
 *    纯色浅灰桌面（无渐变）+ 白色半透明玻璃面板 backdrop-blur + 墨色文字 + 琥珀主按钮；
 * 2) 牌面重制（机主令「牌都看不见，看看别人的」）：欢乐斗地主页式白瓷卡——更大尺寸、
 *    左上大号点数+花色角标、中央大花色水印、双层柔和投影+细描边，浅灰桌上张张清晰；
 *    牌背灰蓝织纹 + 斗徽记；
 * 3) 联机好友头像/名字跟随全局（机主令）：房间成员视图带 userId → 前端按好友列表解析
 *    platformAvatar 槽位链头像 + 备注名（onlineDisplayName：备注 > 平台昵称 > 全局昵称），
 *    资料改了实时跟随；我 = 全局档案头像昵称；AI = 本地联系人（备注 > 昵称 > 真名）；
 *    联机好友和 AI 依旧混排，无任何标签（v4.9.49 机主令延续）；
 * 4) 叫抢制保留（v4.9.49）：发牌 → 随机首家「不叫/叫地主」→ 有人叫后其余两家「不抢/抢地主」
 *    → 最后抢的当地主（没人抢则首叫者当地主），每抢一次倍数 ×2，三家不叫流局重发；
 *    底分固定 10；座位气泡显示 叫地主/不叫/抢地主/不抢；
 * 5) 联机对局链路保留：SSE 房态、AI 归属代跑、局内人设聊天分句、语音、钱包结算、记忆写入、横屏舞台。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronLeft, Loader2, LogOut, MessageCircle, Mic, Plus, Send,
  Sparkles, Swords, Users, Crown, Volume2, Trophy, X, Zap,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { LandscapeStage, releaseLandscapeLock, tryLandscapeLock } from '@/components/apps/game-landscape';
import { useVoiceRecorder } from '@/components/apps/voice-input';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor } from '@/lib/ios/contacts-store';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import { platformAvatar, type GameRoomView, type GameMemberView } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import {
  beats, cardName, cardSuit, classify, decideBid, decideMoveState,
  genMoves, isRedSuit, type CardId, type DdzState, type MoveShape,
} from '@/lib/games/ddz';
import { gameAiChatReply, gameMemoryWrite, pickTableTalk, type GameChatMsg } from '@/lib/games/game-ai';

type Screen = 'home' | 'lobby' | 'online';

// ---------------- 灰白毛玻璃设计令牌 ----------------
/** 桌面底色（纯色浅灰，无渐变——机主令） */
const TABLE_BG = '#eceef2';
/** 玻璃面板 */
const GLASS = 'border border-white/80 bg-white/72 backdrop-blur-xl';
const GLASS_SOFT = 'border border-white/70 bg-white/55 backdrop-blur-lg';
/** 玻璃投影（白卡在浅灰桌上的分离度来源） */
const GLASS_SHADOW = 'shadow-[0_2px_12px_rgba(24,32,48,0.08)]';
/** 主按钮（琥珀） */
const AMBER_BTN = 'bg-[#f5a524] text-[#3d2800] shadow-[0_3px_10px_rgba(245,165,36,0.35)]';

// ---------------- 轻音效（WebAudio；出牌/炸弹/胜负反馈） ----------------
let ddzAudio: AudioContext | null = null;
function ddzEnsureAudio(): AudioContext | null {
  try {
    if (!ddzAudio) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ddzAudio = new Ctor();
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
@keyframes ddzDeal { 0% { opacity: 0; transform: translateY(110px) scale(.35) rotate(0deg); } 100% { opacity: 1; } }
@keyframes ddzFlash { 0% { opacity: .8; } 100% { opacity: 0; } }
@keyframes ddzShake { 0%,100% { transform: translate(0,0); } 20% { transform: translate(-7px,4px); } 40% { transform: translate(6px,-5px); } 60% { transform: translate(-5px,3px); } 80% { transform: translate(4px,-2px); } }
@keyframes ddzRays { to { transform: rotate(360deg); } }
@keyframes ddzSlideR { from { transform: translateX(40px); opacity: 0; } }
@keyframes ddzPopIn { from { transform: scale(.6); opacity: 0; } }
@keyframes ddzFloat { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }
`;

// ---------------- 扑克牌面（欢乐斗地主页式：白瓷面 + 左上大角标 + 中央大花色水印） ----------------
const SUIT_RED = 'text-[#d6362b]';
const SUIT_BLACK = 'text-[#21242c]';

function CardFace({ id, size = 'hand', selected, dim, onClick }: {
  id: CardId;
  size?: 'hand' | 'mid' | 'small';
  selected?: boolean;
  dim?: boolean;
  onClick?: () => void;
}) {
  const isJoker = id >= 52;
  const bigJoker = id === 53;
  const red = bigJoker || (!isJoker && isRedSuit(id));
  const label = cardName(id);
  const suit = cardSuit(id);
  const rankCls = size === 'hand' ? 'text-[25px]' : size === 'mid' ? 'text-[20px]' : 'text-[16px]';
  const suitCls = size === 'hand' ? 'text-[17px]' : size === 'mid' ? 'text-[14px]' : 'text-[12px]';
  const waterCls = size === 'hand' ? 'text-[54px]' : size === 'mid' ? 'text-[42px]' : 'text-[30px]';
  const sz = size === 'hand'
    ? 'h-[108px] w-[76px] rounded-[11px]'
    : size === 'mid'
      ? 'h-[92px] w-[64px] rounded-[9px]'
      : 'h-[72px] w-[50px] rounded-[7px]';
  return (
    <div
      role={onClick ? 'button' : undefined}
      onClick={onClick}
      aria-label={isJoker ? label : `${label}${suit}`}
      className={`relative shrink-0 select-none bg-white ${sz} ${selected
        ? 'border-[1.5px] border-[#f5a524] shadow-[0_0_0_2px_rgba(245,165,36,0.35),0_8px_20px_rgba(24,32,48,0.22)]'
        : 'border border-[#1a2233]/10 shadow-[0_4px_12px_rgba(24,32,48,0.16),0_1px_3px_rgba(24,32,48,0.10)]'} ${dim ? 'opacity-55' : ''} ${onClick ? 'cursor-pointer' : ''}`}
    >
      {/* 左上角：大号点数 + 花色（单角标） */}
      <div className={`absolute left-[6px] top-[5px] flex flex-col items-center leading-none ${red ? SUIT_RED : SUIT_BLACK}`}>
        <span className={`font-extrabold tracking-tight ${rankCls}`}>{isJoker ? '王' : label}</span>
        {!isJoker && <span className={`mt-[1px] font-bold ${suitCls}`}>{suit}</span>}
        {isJoker && <span className="mt-[1px] text-[10px] font-bold">{bigJoker ? '大' : '小'}</span>}
      </div>
      {/* 中央花色水印 / 王牌徽记 */}
      {!isJoker && (
        <span className={`absolute inset-0 flex items-center justify-center font-black opacity-[0.13] ${waterCls} ${red ? SUIT_RED : SUIT_BLACK}`}>
          {suit}
        </span>
      )}
      {isJoker && (
        <span className={`absolute inset-0 flex flex-col items-center justify-center gap-[2px] ${red ? SUIT_RED : SUIT_BLACK}`}>
          <span className={`font-black leading-none ${size === 'small' ? 'text-[13px]' : size === 'mid' ? 'text-[16px]' : 'text-[19px]'}`} style={{ writingMode: 'vertical-rl' }}>JOKER</span>
        </span>
      )}
    </div>
  );
}

/** 牌背（灰蓝织纹 + 斗徽记，灰白体系） */
function CardBack({ size = 'small' }: { size?: 'mid' | 'small' }) {
  const sz = size === 'mid' ? 'h-[92px] w-[64px] rounded-[9px]' : 'h-[72px] w-[50px] rounded-[7px]';
  return (
    <div className={`relative shrink-0 overflow-hidden border border-[#39414e]/30 shadow-[0_4px_12px_rgba(24,32,48,0.16)] ${sz}`} style={{ background: '#59626e' }}>
      <div className="absolute inset-0" style={{ background: 'repeating-linear-gradient(45deg, rgba(255,255,255,0.09) 0 4px, transparent 4px 9px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.09) 0 4px, transparent 4px 9px)' }} />
      <div className="absolute inset-[3px] rounded-[5px] border border-white/45" />
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="rounded-full bg-white/18 px-1.5 py-px text-[11px] font-black text-white/90">斗</span>
      </div>
    </div>
  );
}

/** 出牌展示行（重叠扇形；zIndex 递增——后牌在上，前牌右缘被压、后牌角标可见） */
function CardsRow({ cards, size = 'mid' }: { cards: CardId[]; size?: 'mid' | 'small' }) {
  const overlap = size === 'mid' ? (cards.length > 10 ? 22 : 26) : cards.length > 10 ? 16 : 20;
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

// ---------------- 座位信息（横屏：左右侧竖排紧凑座位） ----------------
export interface TableSeat {
  id: string;
  name: string;
  avatar?: string;
  isAi: boolean;
  isMe: boolean;
  isLandlord: boolean;
  isTurn: boolean;
  handCount: number;
  /** v4.9.49 叫抢制：-1=未表态 0=不叫/不抢 1=叫地主 2=抢地主 */
  bid: number;
  /** 该座位最近的出牌（当前轮最后有效牌属于 TA 时才显示） */
  lastCards: CardId[] | null;
  /** 气泡（牌局插话/聊天预览） */
  bubble: string | null;
  /** 当前局累计分数（正=赢分，负=输分） */
  score?: number | null;
}

/** 叫/抢表态 → 气泡文案 */
function bidPillText(bid: number, stage: 'call' | 'rob'): string | null {
  if (bid < 0) return null;
  if (bid === 1) return '叫地主';
  if (bid === 2) return '抢地主！';
  return stage === 'call' ? '不叫' : '不抢';
}

/** 回合倒计时（20S 循环；≤5S 变红） */
function TurnTimer({ active }: { active: boolean }) {
  const [sec, setSec] = useState(20);
  useEffect(() => {
    if (!active) {
      setSec(20);
      return;
    }
    setSec(20);
    const iv = window.setInterval(() => setSec((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => window.clearInterval(iv);
  }, [active]);
  if (!active) return null;
  return (
    <span className={`flex items-center gap-1 rounded-full px-2 py-[2px] text-[11px] font-bold tabular-nums ${sec <= 5 ? 'bg-[#e5484d] text-white' : `${GLASS} text-[#3d2800]`}`}>
      <span className="inline-block h-[7px] w-[7px] rounded-full border-[1.5px] border-current border-t-transparent motion-safe:animate-spin" style={{ animationDuration: '1s' }} />
      {sec}s
    </span>
  );
}

/** 侧座（横屏左右）：头像竖排信息 + 出牌伸向中央 + 叫抢气泡/聊天气泡（毛玻璃） */
function SeatBadge({ seat, side, bidStage, bidding }: { seat: TableSeat; side: 'left' | 'right'; bidStage: 'call' | 'rob'; bidding: boolean }) {
  const bidText = bidding && seat.bid >= 0 ? bidPillText(seat.bid, bidStage) : null;
  return (
    <div className="relative flex w-[88px] flex-col items-center gap-[3px]">
      <div className={`rounded-[18px] px-2 py-2 ${GLASS} ${GLASS_SHADOW} ${seat.isTurn ? 'ring-[2px] ring-[#f5a524]' : ''}`}>
        <div className="relative flex flex-col items-center gap-[3px]">
          <div className="relative">
            <div className={`rounded-full p-[2px] ${seat.isLandlord ? 'bg-[#f0b429]' : 'bg-white/85'} ${seat.isTurn ? 'shadow-[0_0_0_2px_rgba(245,165,36,0.45),0_0_18px_rgba(245,165,36,0.35)]' : ''}`}>
              <AvatarImg src={seat.avatar || undefined} name={seat.name} size={46} shape="circle" />
            </div>
            {seat.isLandlord && (
              <span className="absolute -top-2 left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-full bg-[#f0b429] px-1.5 py-[1px] text-[9px] font-bold text-[#5b3a06] shadow-md">
                <Crown className="h-2.5 w-2.5" /> 地主
              </span>
            )}
          </div>
          <span className="max-w-full truncate text-[12px] font-semibold text-[#23262e]">{seat.name}</span>
          <span className={`flex items-center gap-1 rounded-full px-[7px] py-[1.5px] text-[11.5px] font-bold text-[#23262e] tabular-nums ${GLASS_SOFT}`}>
            <span className="inline-block h-[9px] w-[6.5px] rounded-[1.5px] border border-[#23262e]/30 bg-white" />×{seat.handCount}
          </span>
          {typeof seat.score === 'number' && seat.score !== 0 && (
            <span className={`text-[11px] font-bold tabular-nums ${seat.score > 0 ? 'text-[#0f8a3d]' : 'text-[#d6362b]'}`}>
              {seat.score > 0 ? '+' : ''}{seat.score}
            </span>
          )}
          <TurnTimer active={seat.isTurn} />
        </div>
      </div>
      {/* 该座位当前轮出牌：伸向中央 */}
      {seat.lastCards && seat.lastCards.length > 0 && (
        <div className={`absolute top-2 ${side === 'left' ? 'left-full ml-1.5 origin-top-left' : 'right-full mr-1.5 origin-top-right'} z-20`}>
          <div className="scale-[0.82]">
            <CardsRow cards={seat.lastCards} size="small" />
          </div>
        </div>
      )}
      {/* 叫/抢气泡（叫抢阶段优先）/ 聊天气泡 */}
      {bidText && (
        <div className={`absolute -bottom-6 z-30 rounded-2xl px-2.5 py-1 text-[11px] font-bold shadow-lg ${seat.bid >= 1 ? 'bg-[#f5a524] text-[#3d2800]' : `${GLASS} text-[#23262e]`} ${side === 'left' ? 'left-1 rounded-bl-sm' : 'right-1 rounded-br-sm'}`}>
          {bidText}
        </div>
      )}
      {!bidText && seat.bubble && (
        <div className={`absolute -bottom-6 z-30 max-w-[150px] truncate rounded-2xl px-2.5 py-1 text-[11px] font-medium text-[#23262e] shadow-lg ${GLASS} ${side === 'left' ? 'left-1 rounded-bl-sm' : 'right-1 rounded-br-sm'}`}>
          {seat.bubble}
        </div>
      )}
    </div>
  );
}

// ---------------- 牌桌（横屏：左右对手 + 中央出牌区 + 底部大扇形手牌 · 灰白毛玻璃） ----------------
function TableView({ seats, phase, bidStage, bottom, multiplier, baseUnit, myHand, selected, onSelect,
  myTurn, busy, canPass, onBid, onPlay, onPass, onHint, chatOpen, onChatToggle, chatPanel,
  resultPanel, onExit, myPlayCards, centerHint, roomLabel, dealKey, endSound,
}: {
  seats: TableSeat[]; // [0]=我 [1]=上家(左) [2]=下家(右)
  phase: 'bidding' | 'playing' | 'ended';
  bidStage: 'call' | 'rob';
  bottom: { cards: CardId[]; revealed: boolean };
  multiplier: number;
  baseUnit: number;
  myHand: CardId[];
  selected: number[];
  /** 手牌选择：mode=toggle 单击 / add·remove 滑动连选 */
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
  myPlayCards: CardId[] | null;
  centerHint?: ReactNode;
  /** 房间标签（联机=房间号） */
  roomLabel?: string;
  /** 新一局标识（变化时手牌区重挂 → 重播发牌动画） */
  dealKey?: string;
  /** 结束音效（胜利/惜败） */
  endSound?: 'win' | 'lose';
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

  // 出牌音效 + 炸弹冲击（白闪 + 震屏；震屏用 class 切换避免整树重挂导致手牌重播发牌动画）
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

  // 手牌重叠密度自适应（牌越多叠越密；露出条 ≥ 角标宽度，保证每张牌的点数可读）
  const overlap = n >= 19 ? 38 : n >= 16 ? 40 : n >= 13 ? 44 : n >= 10 ? 48 : 54;

  const myBidText = phase === 'bidding' && me && me.bid >= 0 ? bidPillText(me.bid, bidStage) : null;

  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: TABLE_BG }}>
      <style>{DDZ_KEYFRAMES}</style>
      {/* 毛玻璃桌面：细织纹 + 中央柔光池（纯灰白，无彩色渐变） */}
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'repeating-linear-gradient(45deg, rgba(35,42,56,0.022) 0 3px, transparent 3px 8px), repeating-linear-gradient(-45deg, rgba(35,42,56,0.022) 0 3px, transparent 3px 8px)',
        boxShadow: 'inset 0 0 90px rgba(35,42,56,0.07), inset 0 0 24px rgba(35,42,56,0.05)',
      }} />
      {/* 炸弹冲击：白闪 + 震屏 */}
      {boom > 0 && (
        <div key={`flash-${boom}`} className="pointer-events-none absolute inset-0 z-40 bg-white" style={{ animation: 'ddzFlash .55s ease-out both' }} />
      )}
      <div className="relative flex h-full w-full flex-col" style={shaking ? { animation: 'ddzShake .45s ease-out both' } : undefined}>
        {/* 顶栏：退出 | 房间号 底牌 底分 倍数 | 聊天（左端让位手机状态栏） */}
        <div className="relative z-20 flex h-[42px] shrink-0 items-center gap-2 pl-[54px] pr-3">
          <button type="button" aria-label="退出房间" onClick={onExit} className={`flex shrink-0 items-center gap-0.5 rounded-full px-2.5 py-1.5 text-[12.5px] font-semibold text-[#23262e] active:opacity-60 ${GLASS} ${GLASS_SHADOW}`}>
            <ChevronLeft className="h-4 w-4" /> 退出
          </button>
          {roomLabel && <span className={`max-w-[130px] shrink-0 truncate rounded-full px-2.5 py-[2px] text-[10px] font-medium text-[#4b5159] ${GLASS}`}>{roomLabel}</span>}
          <div className="flex-1" />
          {/* 底牌区（叫地主时背面；定地主后翻开带金描边） */}
          <div className={`flex shrink-0 items-center gap-1 rounded-xl px-2 py-1 ${GLASS} ${GLASS_SHADOW} ${bottom.revealed ? 'ring-[1.5px] ring-[#f0b429]/70' : ''}`}>
            <span className="text-[10px] font-semibold text-[#4b5159]">底牌</span>
            {bottom.cards.map((c, i) => (
              bottom.revealed ? <CardFace key={i} id={c} size="small" /> : <CardBack key={i} size="small" />
            ))}
          </div>
          <span className={`shrink-0 rounded-full px-2.5 py-[3px] text-[11px] font-semibold text-[#23262e] tabular-nums ${GLASS}`}>底分{baseUnit || 10}</span>
          <span className="shrink-0 rounded-full bg-[#f5a524] px-2.5 py-[3px] text-[11px] font-bold text-[#3d2800] tabular-nums shadow-[0_2px_8px_rgba(245,165,36,0.4)]">×{multiplier || 1}</span>
          <button type="button" aria-label="房间聊天" onClick={onChatToggle} className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#23262e] active:opacity-60 ${GLASS} ${GLASS_SHADOW} ${chatOpen ? 'ring-[1.5px] ring-[#f5a524]' : ''}`}>
            <MessageCircle className="h-4 w-4" />
          </button>
        </div>

        {/* 中段：左对手 | 中央出牌/叫抢/结算 | 右对手 */}
        <div className="relative z-10 flex min-h-0 flex-1">
          <div className="flex w-[140px] shrink-0 justify-center pl-[50px] pt-1">
            {left && <SeatBadge seat={left} side="left" bidStage={bidStage} bidding={phase === 'bidding'} />}
          </div>
          <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center gap-2 px-3">
            {phase === 'bidding' && (
              <div className={`rounded-2xl px-5 py-2 text-center ${GLASS} ${GLASS_SHADOW}`} style={{ animation: 'ddzPopIn .25s ease-out both' }}>
                <div className="text-[14px] font-semibold text-[#23262e]">{myTurn ? (bidStage === 'call' ? '轮到你叫地主' : '轮到你抢地主') : centerHint}</div>
                <div className="mt-0.5 text-[10.5px] text-[#6b7179]">抢地主每次倍数 ×2 · 底牌归地主</div>
              </div>
            )}
            {phase === 'playing' && centerHint}
            {phase === 'ended' && resultPanel}
            {myPlayCards && myPlayCards.length > 0 && phase !== 'ended' && (
              <div className="relative z-10 flex justify-center">
                <div className="scale-95">
                  <CardsRow cards={myPlayCards} size="mid" />
                </div>
              </div>
            )}
          </div>
          <div className="flex w-[136px] shrink-0 justify-center pr-3 pt-1">
            {right && <SeatBadge seat={right} side="right" bidStage={bidStage} bidding={phase === 'bidding'} />}
          </div>
        </div>

        {/* 底部：我的信息 + 行动按钮行（左端让位手机状态栏） */}
        <div className="relative z-20 flex h-[44px] shrink-0 items-center justify-center gap-3 pl-[54px] pr-3">
          {/* 我的信息条 */}
          <div className="flex shrink-0 items-center gap-2">
            <div className="relative">
              <div className={`rounded-full p-[2px] ${me?.isLandlord ? 'bg-[#f0b429]' : 'bg-white/85'} ${myTurn ? 'shadow-[0_0_0_2px_rgba(245,165,36,0.45),0_0_16px_rgba(245,165,36,0.3)]' : ''}`}>
                <AvatarImg src={me?.avatar || undefined} name={me?.name ?? '我'} size={30} shape="circle" />
              </div>
              {me?.isLandlord && (
                <span className="absolute -top-1.5 left-1/2 flex -translate-x-1/2 items-center rounded-full bg-[#f0b429] px-1 py-0 text-[8px] font-bold text-[#5b3a06] shadow">
                  <Crown className="h-2 w-2" />地主
                </span>
              )}
            </div>
            <div className="flex flex-col gap-[1px]">
              <span className="max-w-[80px] truncate text-[11.5px] font-semibold leading-none text-[#23262e]">{me?.name ?? '我'}</span>
              <span className="flex items-center gap-1">
                <span className={`flex items-center gap-0.5 rounded-[7px] px-[5px] py-[1px] text-[10.5px] font-bold text-[#23262e] tabular-nums ${GLASS_SOFT}`}>
                  <span className="inline-block h-[7px] w-[5px] rounded-[1px] border border-[#23262e]/30 bg-white" />×{me?.handCount ?? myHand.length}
                </span>
                {myBidText && (
                  <span className={`rounded-full px-1.5 py-[1px] text-[9px] font-bold ${me && me.bid >= 1 ? 'bg-[#f5a524] text-[#3d2800]' : `${GLASS} text-[#4b5159]`}`}>{myBidText}</span>
                )}
                {typeof me?.score === 'number' && me.score !== 0 && (
                  <span className={`text-[10px] font-bold tabular-nums ${me.score > 0 ? 'text-[#0f8a3d]' : 'text-[#d6362b]'}`}>
                    {me.score > 0 ? '+' : ''}{me.score}
                  </span>
                )}
              </span>
            </div>
          </div>
          {/* 行动按钮 */}
          <div className="flex items-center justify-center gap-2.5">
            {phase === 'bidding' && myTurn && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => { SND.pass(); onBid(0); }}
                  className={`rounded-full px-5 py-2 text-[14px] font-semibold text-[#2a2f3a] active:scale-95 disabled:opacity-50 ${GLASS} ${GLASS_SHADOW}`}
                >
                  {bidStage === 'call' ? '不叫' : '不抢'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => { if (bidStage === 'call') SND.bid(); else SND.rob(); onBid(1); }}
                  className={`rounded-full px-7 py-2 text-[14px] font-bold active:scale-95 disabled:opacity-50 ${AMBER_BTN}`}
                >
                  {bidStage === 'call' ? '叫地主' : '抢地主'}
                </button>
              </>
            )}
            {phase === 'playing' && myTurn && (
              <>
                <button type="button" disabled={!canPass || busy} onClick={() => { SND.pass(); onPass(); }} className={`rounded-full px-5 py-2 text-[14px] font-semibold text-[#2a2f3a] active:scale-95 disabled:opacity-40 ${GLASS} ${GLASS_SHADOW}`}>
                  不出
                </button>
                <button type="button" onClick={onHint} className={`flex items-center gap-1 rounded-full px-5 py-2 text-[14px] font-semibold text-[#2a2f3a] active:scale-95 ${GLASS} ${GLASS_SHADOW}`}>
                  <Sparkles className="h-3.5 w-3.5 text-[#f5a524]" /> 提示
                </button>
                <button type="button" disabled={selected.length === 0 || busy} onClick={onPlay} className={`rounded-full px-8 py-2 text-[15px] font-bold active:scale-95 disabled:opacity-40 ${AMBER_BTN}`}>
                  出牌
                </button>
              </>
            )}
            {phase === 'playing' && !myTurn && (
              <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#6b7179]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#f5a524]" /> 等待对手出牌…
              </span>
            )}
            {phase === 'bidding' && !myTurn && (
              <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#6b7179]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#f5a524]" /> 等其他玩家{bidStage === 'call' ? '叫地主' : '抢地主'}…
              </span>
            )}
            {phase === 'ended' && <span className="text-[12.5px] font-medium text-[#6b7179]">本局结束</span>}
          </div>
          <TurnTimer active={myTurn && phase !== 'ended'} />
        </div>

        {/* 手牌大扇形（滑动多选 + 选中上浮 + 密度自适应） */}
        <div
          key={dealKey}
          className="relative z-20 flex h-[142px] shrink-0 touch-none items-end justify-center overflow-hidden px-3 pb-2.5"
          onPointerDown={onHandDown}
          onPointerMove={onHandMove}
          onPointerUp={onHandUp}
          onPointerCancel={onHandUp}
        >
          <div className="flex items-end">
            {myHand.map((c, i) => {
              const t = n > 1 ? (i - (n - 1) / 2) / ((n - 1) / 2) : 0; // -1..1
              const dip = (1 - t * t) * 10; // 边缘下沉 → 弧形
              const rot = t * 3;
              const selUp = selected.includes(i) ? 20 : 0;
              return (
                <div
                  key={`${c}-${i}`}
                  data-hi={i}
                  className="relative cursor-pointer"
                  style={{
                    marginLeft: i > 0 ? -overlap : 0,
                    zIndex: i, // 递增：后牌在上——前牌右缘被压、后牌角标可见（机主令「牌都看不见」根因修复）
                    transform: `translateY(${dip - selUp}px) rotate(${rot}deg)`,
                    animation: 'ddzDeal .5s cubic-bezier(.2,.85,.3,1) both',
                    animationDelay: `${i * 32}ms`,
                  }}
                >
                  <CardFace id={c} size="hand" selected={selected.includes(i)} />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 聊天抽屉（横屏：右侧毛玻璃抽屉） */}
      {chatOpen && (
        <>
          <div className="absolute inset-0 z-30 bg-[#23262e]/20" onClick={onChatToggle} />
          <div className={`absolute right-0 top-0 z-40 flex h-full w-[302px] flex-col border-l border-white/70 bg-white/80 p-2 backdrop-blur-2xl`} style={{ animation: 'ddzSlideR .22s ease-out both' }}>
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

// ---------------- 结算面板（毛玻璃卡片） ----------------
function ResultPanel({ title, sub, rows, onRestart, myWin }: {
  title: string; sub?: string; rows: ReactNode; onRestart: () => void; myWin: boolean;
}) {
  return (
    <div className={`relative w-full max-w-[400px] overflow-hidden rounded-3xl border border-white/80 bg-white/85 p-5 text-center shadow-[0_14px_44px_rgba(24,32,48,0.16)] backdrop-blur-2xl`} style={{ animation: 'ddzPopIn .3s cubic-bezier(.2,.9,.3,1.2) both' }}>
      {myWin && (
        <div
          className="pointer-events-none absolute -inset-16"
          style={{
            animation: 'ddzRays 10s linear infinite',
            background: 'repeating-conic-gradient(from 0deg, rgba(245,165,36,0.12) 0deg 10deg, transparent 10deg 22deg)',
            maskImage: 'radial-gradient(circle at 50% 35%, black 20%, transparent 68%)',
            WebkitMaskImage: 'radial-gradient(circle at 50% 35%, black 20%, transparent 68%)',
          }}
        />
      )}
      <div className={`relative flex items-center justify-center gap-2 text-[25px] font-black tracking-wide ${myWin ? 'text-[#e08c00]' : 'text-[#23262e]'}`}>
        {myWin ? <Trophy className="h-7 w-7 text-[#f5a524] drop-shadow" /> : <X className="h-6 w-6 text-[#6b7179]" />}
        {title}
      </div>
      {sub && <div className="relative mt-1 text-[12px] font-medium text-[#6b7179]">{sub}</div>}
      <div className="relative mt-3 space-y-1.5">{rows}</div>
      <button type="button" onClick={onRestart} className={`relative mt-4 flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-[15px] font-bold active:scale-95 ${AMBER_BTN}`}>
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

  // 已有进行中的斗地主房间 → 直接进房（已结束房间不自动重接：结算面板只在局内看）
  useEffect(() => {
    if (gameRoom?.kind === 'ddz' && gameRoom.status !== 'ended' && screen === 'home') {
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'online');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind]);

  // 房间脱落（离开/散场/超时清理）→ 兜底回首页，不再白屏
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

  const matchStranger = async (): Promise<void> => {
    setBusy(true);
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
      setBusy(false);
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
    <IOSScreen className="bg-[#eceef2] dark:bg-[#141416]">
      {toastMsg && (
        <div className="absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-[#23262e]/85 px-4 py-2 text-[13px] text-white">{toastMsg}</div>
      )}
      {screen === 'home' && (!kindRoom || kindRoom.status === 'ended') && (
        <DdzHome busy={busy} authed={!!me} onCreate={createRoom} onMatch={matchStranger} />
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

// ---------------- 首页（灰白毛玻璃 · 简约扁平 · 无渐变） ----------------
function DdzHome({ busy, authed, onCreate, onMatch }: {
  busy: boolean; authed: boolean; onCreate: () => void; onMatch: () => void;
}) {
  return (
    <div className="relative flex h-full w-full flex-col bg-[#eceef2]">
      <style>{DDZ_KEYFRAMES}</style>
      {/* 桌面细织纹（纯灰白纹理，无彩色渐变） */}
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'repeating-linear-gradient(45deg, rgba(35,42,56,0.02) 0 3px, transparent 3px 9px), repeating-linear-gradient(-45deg, rgba(35,42,56,0.02) 0 3px, transparent 3px 9px)',
      }} />
      {/* 标题 + 卡扇装饰 */}
      <div className="relative flex shrink-0 items-end justify-between px-6 pb-3 pt-[64px]">
        <div>
          <div className="text-[26px] font-black tracking-wide text-[#23262e]">欢乐斗地主</div>
          <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] font-medium text-[#6b7179]">
            <Zap className="h-3 w-3 text-[#f5a524]" /> 经典玩法 · 叫地主 · 抢地主 · 炸弹翻倍
          </div>
        </div>
        <div className="flex items-center" style={{ animation: 'ddzFloat 4s ease-in-out infinite' }}>
          <div className="rotate-[10deg]"><CardFace id={48} size="small" /></div>
          <div className="-ml-5 -rotate-[7deg]"><CardFace id={38} size="small" /></div>
          <div className="-ml-5 rotate-[16deg]"><CardFace id={53} size="small" /></div>
        </div>
      </div>

      <div className="relative flex-1 overflow-y-auto px-5 pb-10 pt-2">
        {/* 主入口：邀请好友一起 */}
        <button
          type="button"
          disabled={busy || !authed}
          onClick={onCreate}
          className={`relative flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-45 ${AMBER_BTN}`}
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/45">
            <Users className="h-6 w-6 text-[#3d2800]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[17.5px] font-black">邀请好友一起</span>
            <span className="mt-0.5 block text-[12px] font-medium opacity-75">建房间邀好友 3 人开局 · 人不够自动补位</span>
          </span>
          {busy ? <Loader2 className="h-5 w-5 animate-spin opacity-70" /> : <ChevronLeft className="h-5 w-5 rotate-180 opacity-50" />}
        </button>

        {/* 次入口：匹配陌生人 */}
        <button
          type="button"
          disabled={busy || !authed}
          onClick={onMatch}
          className={`mt-3.5 flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-45 ${GLASS} ${GLASS_SHADOW}`}
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/70">
            <Swords className="h-6 w-6 text-[#23262e]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16.5px] font-bold text-[#23262e]">匹配陌生人</span>
            <span className="mt-0.5 block text-[12px] font-medium text-[#6b7179]">快速匹配牌友 · 秒开局</span>
          </span>
          {busy ? <Loader2 className="h-5 w-5 animate-spin text-[#23262e]/60" /> : <ChevronLeft className="h-5 w-5 rotate-180 text-[#23262e]/40" />}
        </button>

        {!authed && (
          <div className={`mt-4 rounded-2xl px-4 py-3 text-center text-[12px] font-medium text-[#6b7179] ${GLASS_SOFT}`}>
            先登录联机账号，就能建房邀请好友一起玩
          </div>
        )}

        {/* 玩法说明 */}
        <p className="mt-6 text-center text-[11px] leading-relaxed text-[#8a8f96]">
          三人斗地主 · 叫地主 / 抢地主 / 炸弹翻倍 / 春天 · 底牌归地主<br />进牌桌自动转横屏 · 手牌可滑动连选
        </p>
      </div>
    </div>
  );
}

// ---------------- 房间大厅（座位图 + 房主开局自动补位 + 统一邀请入口 · 毛玻璃） ----------------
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

  /** 头像/名字跟随全局：我 = 全局档案；联机好友 = 好友列表槽位链头像 + 备注名；AI = 本地联系人（备注优先） */
  const resolveMember = useCallback((m: GameMemberView | undefined): { name: string; avatar?: string } => {
    if (!m) return { name: '', avatar: '' };
    if (m.isMe) {
      return {
        name: (meProfile?.nickname ?? m.name) || '我',
        avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined,
      };
    }
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      return { name: c ? displayNameOf(c) : m.name, avatar: c?.avatar ?? m.avatar ?? undefined };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    return { name: m.name, avatar: m.avatar ?? undefined };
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
    <div className="relative flex h-full w-full flex-col bg-[#eceef2]">
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'repeating-linear-gradient(45deg, rgba(35,42,56,0.02) 0 3px, transparent 3px 9px), repeating-linear-gradient(-45deg, rgba(35,42,56,0.02) 0 3px, transparent 3px 9px)',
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
            <button type="button" disabled={busy} onClick={() => void start()} className={`rounded-full px-3.5 py-1.5 text-[13px] font-bold disabled:opacity-50 ${AMBER_BTN}`}>
              {busy ? '开局中…' : '开局'}
            </button>
          ) : null
        }
      />
      <div className="relative flex-1 overflow-y-auto px-4 pb-6">
        {/* 座位图：左右对手在上，我居下 */}
        <div className="mx-auto mt-2 flex max-w-[320px] flex-col items-center">
          <div className="flex w-full justify-between px-3">
            {[oA, oB].map((m, i) => {
              const r = resolveMember(m);
              return (
                <div key={m?.id ?? `slot-${i}`} className="flex w-[110px] flex-col items-center gap-1.5">
                  {m ? (
                    <div className="relative">
                      <div className="rounded-full bg-white/85 p-[2.5px] shadow-[0_3px_10px_rgba(24,32,48,0.12)]">
                        <AvatarImg src={r.avatar} name={r.name} size={54} shape="circle" />
                      </div>
                      {room.hostUserId && m.userId === room.hostUserId && (
                        <span className="absolute -top-2 left-1/2 -translate-x-1/2 rounded-full bg-[#f0b429] px-1.5 py-[1px] text-[9px] font-bold text-[#5b3a06] shadow">房主</span>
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
                  <div className="rounded-full bg-[#f0b429] p-[2.5px] shadow-[0_3px_10px_rgba(240,180,41,0.4)]">
                    <AvatarImg src={r.avatar} name={r.name} size={54} shape="circle" />
                  </div>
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
          <button type="button" onClick={() => setSheet('invite')} className={`mx-auto mt-4 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl py-3 text-[15px] font-bold active:opacity-70 ${AMBER_BTN}`}>
            <Users className="h-4 w-4" /> 邀请好友
          </button>
        )}

        {/* 大厅聊天 */}
        <button type="button" onClick={() => setChatOpen((v) => !v)} className={`mx-auto mt-4 flex w-full max-w-[320px] items-center justify-between rounded-2xl px-4 py-3 text-left ${GLASS} ${GLASS_SHADOW}`}>
          <div className="flex items-center gap-2 text-[15px] font-medium text-[#23262e]"><MessageCircle className="h-4 w-4 text-[#f5a524]" /> 房间闲聊</div>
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

// ---------------- 邀请浮层（联机好友 + AI 角色混排一个列表 · 无任何标签 · 毛玻璃底片） ----------------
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
    <div className="absolute inset-0 z-40 flex items-end bg-[#23262e]/35" onClick={onClose}>
      <div
        className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl border-t border-white/70 bg-white/92 p-4 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#23262e]/15" />
        <div className="flex items-center justify-between px-1 pb-3">
          <div className="text-[17px] font-bold text-[#23262e]">邀请好友</div>
          <button type="button" aria-label="关闭" onClick={onClose} className={`rounded-full px-2.5 py-1 text-[12.5px] font-medium text-[#4b5159] ${GLASS}`}>关闭</button>
        </div>

        {/* 联机好友 + AI 角色混排（无标签） */}
        {friends.length === 0 && chars.length === 0 && (
          <div className="rounded-xl bg-[#eceef2] px-3 py-8 text-center text-[13px] font-medium text-[#8a8f96]">
            还没有好友 · 先去微信「找人」加好友，或在联系人里添加 AI 角色
          </div>
        )}
        {friends.map((f) => (
          <button key={`f-${f.userId}`} type="button" onClick={() => void inviteFriend(f.userId)} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#eceef2]">
            <AvatarImg src={platformAvatar(f, 'wx') || f.avatar || undefined} name={onlineDisplayName(f, 'wx')} size={42} shape="circle" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium text-[#23262e]">{onlineDisplayName(f, 'wx')}</div>
              <div className="text-[11px] text-[#8a8f96]">{f.online ? '在线' : '离线'}</div>
            </div>
            <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${AMBER_BTN}`}>邀请</span>
          </button>
        ))}
        {chars.map((c) => (
          <button
            key={`c-${c.id}`}
            type="button"
            disabled={busy}
            onClick={() => void addAi(c)}
            className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#eceef2] disabled:opacity-50"
          >
            <AvatarImg src={c.avatar ?? undefined} name={displayNameOf(c)} size={42} shape="circle" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium text-[#23262e]">{displayNameOf(c)}</div>
              <div className="truncate text-[11px] text-[#8a8f96]">{c.persona?.slice(0, 30) ?? ''}</div>
            </div>
            <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${AMBER_BTN}`}>邀请</span>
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
                ? <div className="rounded-lg bg-[#eceef2] px-2.5 py-1 text-[12px] font-medium text-[#6b7179]">{m.content}</div>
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
                    <div className={`max-w-[80%] rounded-xl px-3 py-2 text-[14px] leading-snug ${mine ? 'bg-[#f5a524]/85 text-[#3d2800]' : 'bg-white text-[#23262e] shadow-[0_1px_6px_rgba(24,32,48,0.1)]'}`}>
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
      <button type="button" aria-label="发送" onClick={onSend} className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full shadow ${AMBER_BTN}`}>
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

// ---------------- 联机对局（横屏牌桌 + AI 归属代跑 + 聊天/语音 + 记忆写入 + 头像名字跟随全局） ----------------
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
  const [tableTalk, setTableTalk] = useState<{ id: string; name: string; text: string; at: number }[]>([]);
  const aiRunRef = useRef<string>('');
  const hintIdx = useRef(0);

  // 主动横屏：进牌桌锁横屏，退出恢复竖屏
  useEffect(() => {
    void tryLandscapeLock();
    return () => { void releaseLandscapeLock(); };
  }, []);

  const members = room.members;
  const myMember = members.find((m) => m.isMe) ?? null;
  const myAi = members.filter((m) => m.kind === 'ai' && m.mine);
  const turnMember = ddz?.turnMemberRowId ? members.find((m) => m.id === ddz.turnMemberRowId) ?? null : null;
  const isMyTurn = !!turnMember && (turnMember.isMe || turnMember.mine);
  const landlord = ddz?.landlordMemberRowId ? members.find((m) => m.id === ddz.landlordMemberRowId) ?? null : null;
  const lastPlay = ddz?.lastPlay ?? null;
  const myHand = room.myHand ?? [];
  const phase = ddz?.phase ?? 'bidding';
  const bidStage: 'call' | 'rob' = ddz?.bidStage ?? 'call';
  const bidsView = ddz?.bids ?? [];
  const bidLog = ddz?.bidLog ?? [];

  /** 头像/名字跟随全局（机主令）：我 = 全局档案；联机好友 = 好友槽位链头像 + 备注名；AI = 本地联系人（备注优先） */
  const resolveMember = useCallback((m: GameMemberView): { name: string; avatar?: string } => {
    if (m.isMe) {
      return {
        name: (meProfile?.nickname ?? m.name) || '我',
        avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined,
      };
    }
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      return { name: c ? displayNameOf(c) : m.name, avatar: c?.avatar ?? m.avatar ?? undefined };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    return { name: m.name, avatar: m.avatar ?? undefined };
  }, [chars, friends, meProfile]);

  // 清空选择：手牌变化时
  useEffect(() => {
    setSel([]);
  }, [room.id, room.seed, phase]);

  // 我的回合是 AI 归属座位 → 代跑（叫/抢 + 出牌）
  useEffect(() => {
    if (!ddz || !turnMember || !turnMember.mine || turnMember.kind !== 'ai') return;
    const lp = ddz.lastPlay ? ddz.lastPlay.cards.length : 0;
    const key = `${ddz.phase}:${ddz.seed}:${turnMember.id}:${ddz.history?.length ?? 0}:${ddz.passes}:${lp}:${bidStage}:${bidsView.join('')}`;
    if (aiRunRef.current === key) return;
    aiRunRef.current = key;
    const aiHand = room.myAiHands[turnMember.id] ?? [];
    const seatIdx = members.findIndex((m) => m.id === turnMember.id);
    const landlordIdx = ddz.landlordMemberRowId ? members.findIndex((m) => m.id === ddz.landlordMemberRowId) : -1;
    const timer = window.setTimeout(() => {
      if (ddz.phase === 'bidding') {
        const act = decideBid(aiHand);
        void onlineApi.gameDdzBid(room.id, turnMember.id, act).catch(() => undefined);
        return;
      }
      if (ddz.phase !== 'playing') return;
      // 重建 AI 视角状态跑策略
      const fake: DdzState = {
        phase: 'playing', seed: ddz.seed,
        players: members.map((m, i) => ({
          key: m.id, name: m.name,
          hand: m.id === turnMember.id ? aiHand : new Array(ddz.handLens[i] ?? 0).fill(0) as CardId[],
          playedCount: ddz.playedCounts[i] ?? 0, bid: ddz.bids[i] ?? 0, isOut: false,
        })),
        bottom: ddz.bottom, landlord: landlordIdx, turn: seatIdx,
        lastPlay: lastPlay && lastPlay.cards.length > 0
          ? { by: members.findIndex((m) => m.id === lastPlay.memberRowId), shape: (classify(lastPlay.cards) as MoveShape) }
          : null,
        passes: ddz.passes, multiplier: ddz.multiplier, baseUnit: ddz.baseUnit, bombCount: ddz.bombCount,
        history: [], result: null, bidTurn: 0, redeal: ddz.redeal,
        bidStage: 'call', caller: -1, bidLog: [],
      };
      if (fake.lastPlay && fake.lastPlay.by < 0) fake.lastPlay = null;
      const move = decideMoveState(fake, seatIdx);
      if (move) void onlineApi.gameDdzPlay(room.id, turnMember.id, move.cards).catch(() => undefined);
      else void onlineApi.gameDdzPass(room.id, turnMember.id).catch(() => undefined);
    }, 900 + Math.random() * 1100);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.phase, ddz?.turnMemberRowId, ddz?.seed, room.id]);

  // 牌局事件插话（炸弹/胜负）
  useEffect(() => {
    if (!ddz) return;
    const last = ddz.history[ddz.history.length - 1];
    if (!last) return;
    const talker = members.find((m) => m.id === last.memberRowId);
    if (!talker || talker.kind !== 'ai') return;
    let talk = '';
    if (last.type === 'rocket') talk = pickTableTalk('rocket');
    else if (last.type === 'bomb') talk = pickTableTalk('bomb');
    if (talk) {
      setTableTalk((t) => [...t.slice(-4), { id: `${last.memberRowId}-${ddz.history.length}`, name: talker.name, text: talk, at: Date.now() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.history?.length]);

  useEffect(() => {
    if (tableTalk.length === 0) return;
    const timer = window.setTimeout(() => setTableTalk((t) => t.slice(1)), 3200);
    return () => window.clearTimeout(timer);
  }, [tableTalk]);

  // AI 聊天回复（归属我的 AI 成员；聊天最后一条是真人时触发）
  const chatLast = msgs[msgs.length - 1];
  useEffect(() => {
    // 真人消息（含我自己的）→ 我归属的 AI 接话；AI 消息不再触发（防自嗨循环）
    if (!chatLast || chatLast.senderKind !== 'user') return;
    const myAiMembers = myAi.filter((a) => a.localCharId || a.snapshot);
    if (myAiMembers.length === 0) return;
    // 选 1 个（被 @ 优先，否则 75% 概率随机挑一个接话）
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
          ? `当前阶段：${phase === 'bidding' ? (bidStage === 'call' ? '叫地主中' : '抢地主中') : phase === 'playing' ? '出牌中' : '已结束'}；${landlord ? `地主是${landlord.name}` : '地主未定'}；各人剩余牌数：${members.map((m, i) => `${m.name} ${ddz.handLens[i] ?? '?'}张`).join('、')}${lastPlay ? `；刚刚${lastPlay.name}出了${lastPlay.cards.map(cardName).join(' ')}` : ''}${ddz.result ? `；对局结束：${ddz.result.winner}号位赢了` : ''}。`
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

  // 出牌/过牌/叫抢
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
      aiRunRef.current = '';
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
      setTableTalk((t) => [...t.slice(-3), { id: `${m.id}-end`, name: m.name, text: pickTableTalk(isWinner ? 'win' : 'lose'), at: Date.now() }]);
    }
  }, [phase, ddz?.result, members, myMember, room.id]);

  const ended = phase === 'ended';

  // 组装座位视图（[我, 上家(左), 下家(右)]；ended 时带上本局得分）
  const others = members.filter((m) => !m.isMe);
  const seatList: TableSeat[] = [
    (() => {
      const r = resolveMember(myMember ?? members[0]);
      const idx = members.indexOf(myMember ?? members[0]);
      return {
        id: myMember?.id ?? 'me', name: r.name, avatar: r.avatar,
        isAi: false, isMe: true, isLandlord: landlord?.id === myMember?.id, isTurn: turnMember?.id === myMember?.id,
        handCount: myHand.length, bid: bidsView[idx] ?? -1,
        lastCards: lastPlay && lastPlay.memberRowId === myMember?.id ? lastPlay.cards : null,
        bubble: null,
        score: ended && ddz?.result ? (ddz.result.scores[idx] ?? 0) : null,
      };
    })(),
    ...others.map((m): TableSeat => {
      const idx = members.indexOf(m);
      const talk = tableTalk.filter((t) => t.name === m.name).slice(-1)[0];
      const r = resolveMember(m);
      return {
        id: m.id, name: r.name, avatar: r.avatar,
        isAi: m.kind === 'ai', isMe: false, isLandlord: landlord?.id === m.id, isTurn: turnMember?.id === m.id,
        handCount: ddz?.handLens[idx] ?? 17, bid: bidsView[idx] ?? -1,
        lastCards: lastPlay && lastPlay.memberRowId === m.id ? lastPlay.cards : null,
        bubble: talk?.text ?? null,
        score: ended && ddz?.result ? (ddz.result.scores[idx] ?? 0) : null,
      };
    }),
  ];

  const myPlayCards = lastPlay && lastPlay.memberRowId === myMember?.id ? lastPlay.cards : null;
  const centerHint = phase === 'bidding'
    ? (turnMember ? `${turnMember.name} 正在${bidStage === 'call' ? '叫地主' : '抢地主'}…` : '发牌完毕')
    : lastPlay && lastPlay.cards.length > 0
      ? <CenterLastPlay name={lastPlay.name} cards={lastPlay.cards} typeName={lastPlay.type} />
      : <div className={`rounded-2xl px-4 py-2 text-[13px] font-medium text-[#23262e] ${GLASS}`}>{turnMember ? `${turnMember.name} 思考中…` : ''} 新一轮自由出牌</div>;

  void bidLog;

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
        bottom={{ cards: ddz?.bottom ?? [], revealed: phase !== 'bidding' && !!landlord }}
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
        myPlayCards={myPlayCards}
        centerHint={centerHint}
        roomLabel={`房间 ${room.id.slice(-6).toUpperCase()}`}
        dealKey={`online-${room.id}-${room.seed ?? ''}-${ddz?.redeal ?? 0}`}
        endSound={myWin ? 'win' : 'lose'}
      />
    </LandscapeStage>
  );
}
