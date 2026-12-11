'use client';

/**
 * 斗地主 App（v4.9.45 欢乐斗地主风格牌桌）：
 * - 牌桌仿腾讯欢乐斗地主：绿毡桌面、座位头像+昵称+剩牌徽章、地主金冠标记、
 *   底牌区（叫分时背面、定地主后翻开）、底分/倍数窗、金色出牌按钮、结果结算面板；
 * - 单机：本机 + 2 个 AI 角色联系人（人设+记忆驱动发言）；
 * - 联机房间：房主邀联机好友 + 拉自己的 AI（3 人桌；AI 归属人浏览器代跑回合）；
 * - 匹配陌生人：点匹配立刻进入等待浮层（人数/倒计时/自动补 AI 说明/可取消），
 *   15s 凑不满自动补 AI 路人开局；
 * - 局内聊天：文字 + 语音（AI 按人设/记忆/牌局语境分句回复）；牌局事件插话（炸弹/春天/胜负）；
 * - 提示按钮循环给可出的牌；单机战绩统计；赛后记忆写入 + 钱包结算（联机）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChevronLeft, Loader2, LogOut, MessageCircle, Mic, Plus, RefreshCw, Bot, Send,
  Sparkles, Swords, Users, Crown, Volume2, Trophy, X,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { useVoiceRecorder } from '@/components/apps/voice-input';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor } from '@/lib/ios/contacts-store';
import type { ContactRecord } from '@/lib/contacts';
import type { GameRoomView, OnlineMsg } from '@/lib/online/types';
import {
  applyBid, applyPass, applyPlay, beats, cardName, cardSuit, classify, decideBid, decideMoveState,
  finalizeBidding, genMoves, initDdz, isRedSuit, type CardId, type DdzState, type MoveShape,
} from '@/lib/games/ddz';
import { gameAiChatReply, gameMemoryWrite, pickTableTalk, type GameChatMsg } from '@/lib/games/game-ai';

type Screen = 'home' | 'lobby' | 'local' | 'online';

/** 叫分步进（含成局定地主/流局重发）——单机本地用 */
function applyBidStep(st: DdzState, seat: number, bid: number): void {
  const r = applyBid(st, seat, bid);
  if (r.redeal) {
    const ns = initDdz(`${st.seed}:r${st.redeal}`, st.players.map((p) => p.key), st.players.map((p) => p.name));
    Object.assign(st, ns);
  } else if (r.done) {
    finalizeBidding(st);
  }
}

// ---------------- 扑克牌面（欢乐斗地主同款观感） ----------------
const SUIT_RED = 'text-[#e04343]';
const SUIT_BLACK = 'text-[#222]';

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
  const dim2 = size === 'hand' ? 'text-[15px]' : size === 'mid' ? 'text-[13px]' : 'text-[11px]';
  const sz = size === 'hand' ? 'h-[64px] w-[45px] rounded-[7px]' : size === 'mid' ? 'h-[56px] w-[40px] rounded-[6px]' : 'h-[46px] w-[33px] rounded-[5px]';
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={isJoker ? label : `${label}${suit}`}
      className={`relative shrink-0 border border-black/15 bg-white shadow-[0_2px_4px_rgba(0,0,0,0.35)] transition-transform duration-100 ${sz} ${selected ? 'border-[#f5a623] shadow-[0_6px_10px_rgba(0,0,0,0.4)]' : ''} ${dim ? 'opacity-55' : ''} ${onClick ? 'active:scale-95' : ''}`}
    >
      {/* 左上角：点数+花色 */}
      <span className={`absolute left-[3px] top-[1px] font-bold leading-none ${dim2} ${red ? SUIT_RED : SUIT_BLACK}`}>
        {isJoker ? (bigJoker ? '大\n王' : '小\n王').split('\n')[0] : label}
      </span>
      {isJoker ? (
        <span className={`absolute left-[3px] top-[11px] ${dim2} font-semibold ${bigJoker ? SUIT_RED : SUIT_BLACK}`}>
          王
        </span>
      ) : (
        <span className={`absolute left-[4px] top-[12px] leading-none ${size === 'small' ? 'text-[10px]' : 'text-[12px]'} ${red ? SUIT_RED : SUIT_BLACK}`}>
          {suit}
        </span>
      )}
      {/* 中央花色水印 */}
      {!isJoker && (
        <span className={`absolute inset-0 flex items-center justify-center opacity-25 ${size === 'small' ? 'text-[16px]' : 'text-[20px]'} ${red ? SUIT_RED : SUIT_BLACK}`}>
          {suit}
        </span>
      )}
      {/* 王：中央星标 */}
      {isJoker && (
        <span className={`absolute inset-0 flex items-center justify-center text-[10px] font-bold tracking-wide ${bigJoker ? SUIT_RED : SUIT_BLACK}`}>
          JOKER
        </span>
      )}
      {/* 右下角倒置 */}
      <span className={`absolute bottom-[1px] right-[3px] rotate-180 font-bold leading-none ${dim2} ${red ? SUIT_RED : SUIT_BLACK}`}>
        {isJoker ? '王' : label}
      </span>
    </button>
  );
}

/** 牌背（底牌未翻开发牌花） */
function CardBack({ size = 'small' }: { size?: 'mid' | 'small' }) {
  const sz = size === 'mid' ? 'h-[56px] w-[40px] rounded-[6px]' : 'h-[46px] w-[33px] rounded-[5px]';
  return (
    <div className={`relative shrink-0 border border-white/20 shadow-[0_2px_4px_rgba(0,0,0,0.35)] ${sz}`} style={{ background: 'repeating-linear-gradient(45deg, #b0362f 0 6px, #9c2f29 6px 12px)' }}>
      <div className="absolute inset-[3px] rounded-[3px] border border-white/40" />
      <div className="absolute inset-0 flex items-center justify-center text-[10px] text-white/70">斗</div>
    </div>
  );
}

/** 出牌展示行（重叠扇形） */
function CardsRow({ cards, size = 'mid' }: { cards: CardId[]; size?: 'mid' | 'small' }) {
  const overlap = size === 'mid' ? 22 : 18;
  return (
    <div className="flex flex-wrap items-end">
      {cards.map((c, i) => (
        <div key={`${c}-${i}`} className={i > 0 ? 'relative' : 'relative'} style={{ marginLeft: i > 0 ? -overlap : 0, zIndex: 20 - i }}>
          <CardFace id={c} size={size} />
        </div>
      ))}
    </div>
  );
}

// ---------------- 座位信息（欢乐斗地主风） ----------------
export interface TableSeat {
  id: string;
  name: string;
  avatar?: string;
  isAi: boolean;
  isMe: boolean;
  isLandlord: boolean;
  isTurn: boolean;
  handCount: number;
  bid: number | null;
  /** 该座位最近的出牌（当前轮最后有效牌属于 TA 时才显示） */
  lastCards: CardId[] | null;
  /** 气泡（牌局插话/聊天预览） */
  bubble: string | null;
}

function SeatBadge({ seat, align }: { seat: TableSeat; align: 'left' | 'right' }) {
  return (
    <div className={`flex max-w-[46%] flex-col items-center ${align === 'left' ? 'items-start' : 'items-end'}`}>
      <div className="flex items-start gap-2">
        {/* 头像 + 地主金环 + 回合金呼吸 */}
        <div className="relative">
          <div className={`rounded-full ${seat.isLandlord ? 'ring-[2.5px] ring-[#f5c443]' : 'ring-[2px] ring-white/40'} ${seat.isTurn ? 'animate-pulse ring-[#ffd66b]' : ''}`}>
            <AvatarImg src={seat.avatar || undefined} name={seat.name} size={46} shape="circle" />
          </div>
          {seat.isLandlord && (
            <span className="absolute -top-2.5 left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-full bg-[#f5c443] px-1.5 py-[1px] text-[9px] font-bold text-[#5b3a06] shadow">
              <Crown className="h-2.5 w-2.5" /> 地主
            </span>
          )}
          {seat.isAi && (
            <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-1.5 py-[1px] text-[8px] font-semibold text-emerald-300">AI</span>
          )}
        </div>
        {/* 剩牌徽章 */}
        <div className={`flex flex-col gap-1 ${align === 'left' ? 'items-start' : 'items-end'}`}>
          <span className="max-w-[76px] truncate text-[12px] font-semibold text-white drop-shadow">{seat.name}</span>
          <span className="flex items-center gap-1 rounded-full bg-black/45 px-2 py-[2px] text-[11px] font-bold text-white tabular-nums backdrop-blur">
            <span className="inline-block h-2 w-2 rounded-[2px] bg-white/90" />×{seat.handCount}
          </span>
          {seat.isTurn && (
            <span className="flex items-center gap-1 text-[10px] text-[#ffd66b]">
              <Loader2 className="h-3 w-3 animate-spin" /> 行动中
            </span>
          )}
        </div>
      </div>
      {seat.bid !== null && seat.bid > 0 && (
        <span className="mt-1 rounded-full bg-[#f5a623]/90 px-2 py-[1px] text-[10px] font-bold text-[#4a2f06]">叫{seat.bid}分</span>
      )}
      {/* 该座位当前轮出牌 */}
      {seat.lastCards && seat.lastCards.length > 0 && (
        <div className="mt-1.5 origin-top scale-[0.82]">
          <CardsRow cards={seat.lastCards} size="small" />
        </div>
      )}
      {/* 气泡 */}
      {seat.bubble && (
        <div className="absolute -bottom-6 left-1/2 z-20 max-w-[130px] -translate-x-1/2 truncate rounded-full bg-white px-2.5 py-1 text-[11px] text-neutral-800 shadow-lg">
          {seat.bubble}
        </div>
      )}
    </div>
  );
}

// ---------------- 牌桌（腾讯欢乐斗地主布局） ----------------
function TableView({ seats, phase, bottom, multiplier, baseUnit, myHand, selected, onCard,
  myTurn, busy, canPass, onBid, onPlay, onPass, onHint, chatOpen, onChatToggle, chatPanel,
  resultPanel, onExit, myPlayCards, centerHint,
}: {
  seats: TableSeat[]; // [0]=我 [1]=上家(左上) [2]=下家(右上)
  phase: 'bidding' | 'playing' | 'ended';
  bottom: { cards: CardId[]; revealed: boolean };
  multiplier: number;
  baseUnit: number;
  myHand: CardId[];
  selected: number[];
  onCard: (i: number) => void;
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
}) {
  const [left, right] = [seats[1], seats[2]];
  const me = seats[0];
  const n = myHand.length;
  return (
    <div className="relative flex h-full w-full flex-col" style={{
      background: 'radial-gradient(ellipse 120% 90% at 50% 30%, #3f9a67 0%, #2a744e 45%, #174f33 80%, #0e3a24 100%)',
    }}>
      {/* 毛毡纹理 + 暗角 + 木质包边 + 桌心灯光 */}
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'radial-gradient(ellipse 90% 60% at 50% 30%, rgba(255,255,255,0.09) 0%, rgba(255,255,255,0.0) 55%), repeating-linear-gradient(45deg, rgba(255,255,255,0.02) 0 3px, transparent 3px 6px)',
        boxShadow: 'inset 0 0 90px rgba(0,0,0,0.45), inset 0 0 18px rgba(0,0,0,0.3)',
      }} />
      <div className="pointer-events-none absolute inset-[4px] z-0 rounded-[14px] border-[8px] border-[#6b4a2f]/80" style={{ boxShadow: 'inset 0 0 0 2px rgba(245,197,75,0.28), inset 0 2px 10px rgba(0,0,0,0.35)' }} />

      {/* 顶栏 */}
      <div className="relative z-10 flex items-center justify-between px-3 pb-1 pt-[56px]">
        <button type="button" aria-label="退出房间" onClick={onExit} className="flex items-center rounded-full bg-black/35 px-3 py-1.5 text-[13px] font-medium text-white backdrop-blur active:opacity-60">
          <ChevronLeft className="h-4 w-4" /> 退出
        </button>
        <div className="flex items-center gap-2">
          {/* 底牌区 */}
          <div className="flex items-center gap-1 rounded-lg bg-black/35 px-2 py-1 backdrop-blur">
            <span className="text-[10px] text-white/70">底牌</span>
            {bottom.cards.map((c, i) => (
              bottom.revealed ? <CardFace key={i} id={c} size="small" /> : <CardBack key={i} size="small" />
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="rounded-full bg-black/45 px-2.5 py-[3px] text-[11px] font-semibold text-white tabular-nums backdrop-blur">底分{baseUnit || 1}</span>
            <span className="rounded-full bg-[#f5a623] px-2.5 py-[3px] text-[11px] font-bold text-[#4a2f06] tabular-nums shadow">×{multiplier || 1}</span>
          </div>
        </div>
        <button type="button" aria-label="房间聊天" onClick={onChatToggle} className={`flex h-8 w-8 items-center justify-center rounded-full backdrop-blur ${chatOpen ? 'bg-[#f5a623] text-white' : 'bg-black/35 text-white'}`}>
          <MessageCircle className="h-4 w-4" />
        </button>
      </div>

      {/* 桌面主体 */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        {/* 对手两座位 */}
        <div className="flex justify-between px-4 pt-1">
          {left && (
            <div className="relative">
              <SeatBadge seat={left} align="left" />
            </div>
          )}
          {right && (
            <div className="relative">
              <SeatBadge seat={right} align="right" />
            </div>
          )}
        </div>

        {/* 中央区 */}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4">
          {phase === 'bidding' && (
            <div className="flex flex-col items-center gap-2">
              <div className="rounded-2xl bg-black/30 px-4 py-2 text-center backdrop-blur">
                <div className="text-[14px] font-semibold text-white">
                  {myTurn ? '轮到你叫分' : centerHint}
                </div>
                <div className="mt-0.5 text-[11px] text-white/70">叫最高分者当地主 · 底牌归地主</div>
              </div>
            </div>
          )}
          {phase === 'playing' && centerHint}
          {phase === 'ended' && resultPanel}
        </div>

        {/* 我上一手牌（中央偏下） */}
        {myPlayCards && myPlayCards.length > 0 && (
          <div className="relative z-10 mb-1 flex justify-center">
            <div className="scale-90">
              <CardsRow cards={myPlayCards} size="mid" />
            </div>
          </div>
        )}
      </div>

      {/* 聊天抽屉（牌桌上、手牌上方） */}
      {chatOpen && (
        <div className="relative z-10 mx-2 mb-1 max-h-[44%] overflow-hidden rounded-2xl bg-black/40 backdrop-blur">
          {chatPanel}
        </div>
      )}

      {/* 我的区域：按钮 + 手牌 */}
      <div className="relative z-10 shrink-0 border-t border-white/10 bg-gradient-to-b from-black/25 to-black/45 px-3 pb-4 pt-2 backdrop-blur-[2px]">
        {/* 我的信息条 */}
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="relative">
              <div className={`rounded-full ${me?.isLandlord ? 'ring-[2.5px] ring-[#f5c443]' : 'ring-[2px] ring-white/40'} ${myTurn ? 'animate-pulse ring-[#ffd66b]' : ''}`}>
                <AvatarImg src={me?.avatar || undefined} name={me?.name ?? '我'} size={34} shape="circle" />
              </div>
              {me?.isLandlord && (
                <span className="absolute -top-2 left-1/2 flex -translate-x-1/2 items-center rounded-full bg-[#f5c443] px-1 py-0 text-[8px] font-bold text-[#5b3a06] shadow">
                  <Crown className="h-2 w-2" />地主
                </span>
              )}
            </div>
            <span className="text-[12px] font-semibold text-white drop-shadow">{me?.name ?? '我'}</span>
            <span className="rounded-full bg-black/45 px-2 py-[2px] text-[11px] font-bold text-white tabular-nums">×{me?.handCount ?? myHand.length}</span>
          </div>
          {myTurn && phase === 'playing' && (
            <span className="flex items-center gap-1 rounded-full bg-[#ffd66b]/20 px-2.5 py-[3px] text-[11px] font-semibold text-[#ffd66b]">
              <Loader2 className="h-3 w-3 animate-spin" /> 轮到你了
            </span>
          )}
        </div>

        {/* 行动按钮 */}
        <div className="mb-2 flex items-center justify-center gap-2.5">
          {phase === 'bidding' && myTurn && (
            <>
              {[0, 1, 2, 3].map((b) => (
                <button
                  key={b}
                  type="button"
                  disabled={busy}
                  onClick={() => onBid(b)}
                  className={b === 0
                    ? 'rounded-full bg-white/12 px-4 py-2 text-[14px] font-semibold text-white/90 shadow active:scale-95 disabled:opacity-50'
                    : 'rounded-full bg-gradient-to-b from-[#ffcf6b] to-[#f5a623] px-4 py-2 text-[14px] font-bold text-[#4a2f06] shadow active:scale-95 disabled:opacity-50'}
                >
                  {b === 0 ? '不叫' : `${b}分`}
                </button>
              ))}
            </>
          )}
          {phase === 'playing' && myTurn && (
            <>
              <button type="button" disabled={!canPass || busy} onClick={onPass} className="rounded-full bg-white/12 px-4 py-2 text-[14px] font-semibold text-white/90 shadow active:scale-95 disabled:opacity-40">
                不出
              </button>
              <button type="button" onClick={onHint} className="flex items-center gap-1 rounded-full bg-white/85 px-4 py-2 text-[14px] font-semibold text-neutral-700 shadow active:scale-95">
                <Sparkles className="h-3.5 w-3.5 text-[#f5a623]" /> 提示
              </button>
              <button type="button" disabled={selected.length === 0 || busy} onClick={onPlay} className="rounded-full bg-gradient-to-b from-[#ffcf6b] to-[#f09a1f] px-7 py-2 text-[15px] font-bold text-[#4a2f06] shadow-lg active:scale-95 disabled:opacity-40">
                出牌
              </button>
            </>
          )}
          {phase === 'playing' && !myTurn && (
            <span className="text-[12px] text-white/75">等待 {centerHint ? '' : '对手'}出牌…</span>
          )}
          {phase === 'bidding' && !myTurn && (
            <span className="text-[12px] text-white/75">等其他玩家叫分…</span>
          )}
        </div>

        {/* 手牌扇形（欢乐斗地主风：中心高两侧低 + 向外微旋） */}
        <div className="flex items-end justify-center overflow-x-auto pb-3">
          <div className="flex items-end">
            {myHand.map((c, i) => {
              const t = n > 1 ? (i - (n - 1) / 2) / ((n - 1) / 2) : 0; // -1..1
              const dip = (1 - t * t) * 16; // 边缘下沉 → 弧形
              const rot = t * 4.5;
              const selUp = selected.includes(i) ? 18 : 0;
              return (
                <div key={`${c}-${i}`} className="relative" style={{
                  marginLeft: i > 0 ? -27 : 0,
                  zIndex: 20 - i,
                  transform: `translateY(${dip - selUp}px) rotate(${rot}deg)`,
                }}>
                  <CardFace
                    id={c}
                    size="hand"
                    selected={selected.includes(i)}
                    onClick={() => onCard(i)}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------- 中央提示（出牌区） ----------------
function CenterLastPlay({ name, cards, typeName }: { name: string; cards: CardId[]; typeName?: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <span className="rounded-full bg-black/30 px-3 py-[3px] text-[11px] text-white/90 backdrop-blur">
        {name} 出了{typeName ? `（${typeName}）` : ''}
      </span>
      <CardsRow cards={cards} size="mid" />
    </div>
  );
}

// ---------------- 结算面板 ----------------
function ResultPanel({ title, sub, rows, onRestart, myWin }: {
  title: string; sub?: string; rows: ReactNode; onRestart: () => void; myWin: boolean;
}) {
  return (
    <div className="w-full max-w-[300px] rounded-3xl bg-black/45 p-5 text-center backdrop-blur-md">
      <div className={`flex items-center justify-center gap-2 text-[22px] font-black ${myWin ? 'text-[#ffd66b]' : 'text-white/85'}`}>
        {myWin ? <Trophy className="h-7 w-7 text-[#ffd66b]" /> : <X className="h-6 w-6 text-white/60" />}
        {title}
      </div>
      {sub && <div className="mt-1 text-[12px] text-[#ffd66b]/90">{sub}</div>}
      <div className="mt-3 space-y-1.5">{rows}</div>
      <button type="button" onClick={onRestart} className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ffcf6b] to-[#f09a1f] py-2.5 text-[15px] font-bold text-[#4a2f06] shadow-lg active:scale-95">
        <RefreshCw className="h-4 w-4" /> 再来一局
      </button>
    </div>
  );
}

export default function DouDizhuApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);
  const [sheet, setSheet] = useState<'none' | 'friends' | 'ai' | 'localPick'>('none');
  const [busy, setBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number } | null>(null);
  // 单机对局（本机状态 + 两个 AI）
  const [localPlayers, setLocalPlayers] = useState<Array<{ member: { id: string; name: string; avatar?: string; localCharId: string | null; snapshot: Record<string, unknown> | null } }>>([]);
  const [stats, setStats] = useState({ w: 0, l: 0 });

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.setTimeout(() => setToastMsg(''), 2000);
  }, []);

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem('ddz-stats') ?? '{}') as { w?: number; l?: number };
      setStats({ w: s.w ?? 0, l: s.l ?? 0 });
    } catch { /* 空 */ }
  }, []);

  // 匹配成功（SSE 'matched' → gameRoom 落地）→ 关等待浮层自动进对局
  useEffect(() => {
    if (matchState && gameRoom?.kind === 'ddz') setMatchState(null);
  }, [gameRoom?.id, gameRoom?.kind, matchState]);

  // 已有进行中的斗地主房间 → 直接进房
  useEffect(() => {
    if (gameRoom?.kind === 'ddz' && screen === 'home') {
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'online');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind]);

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
    <IOSScreen className="bg-[#f2f0ec] dark:bg-[#141416]">
      {toastMsg && (
        <div className="absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-[13px] text-white">{toastMsg}</div>
      )}
      {screen === 'home' && !kindRoom && (
        <DdzHome busy={busy} authed={!!me} stats={stats} onCreate={createRoom} onMatch={matchStranger} onLocal={() => setSheet('localPick')} />
      )}
      {inLobby && <DdzLobby room={kindRoom} onToast={toast} onExit={() => setScreen('home')} setSheet={setSheet} />}
      {inOnline && <OnlineGame room={kindRoom} onToast={toast} onExit={() => setScreen('home')} />}
      {screen === 'local' && localPlayers.length === 2 && (
        <LocalGame
          players={localPlayers}
          onExit={() => { setLocalPlayers([]); setScreen('home'); }}
          onStat={(win) => {
            setStats((s) => {
              const ns = { w: s.w + (win ? 1 : 0), l: s.l + (win ? 0 : 1) };
              try { localStorage.setItem('ddz-stats', JSON.stringify(ns)); } catch { /* 忽略 */ }
              return ns;
            });
          }}
        />
      )}
      {sheet === 'localPick' && (
        <LocalPickSheet
          onClose={() => setSheet('none')}
          onStart={(players) => { setLocalPlayers(players); setScreen('local'); setSheet('none'); }}
        />
      )}
      {sheet !== 'none' && sheet !== 'localPick' && kindRoom && (
        <InviteSheet room={kindRoom} mode={sheet} onClose={() => setSheet('none')} onToast={toast} />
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

// ---------------- 首页 ----------------
function DdzHome({ busy, authed, stats, onCreate, onMatch, onLocal }: {
  busy: boolean; authed: boolean; stats: { w: number; l: number };
  onCreate: () => void; onMatch: () => void; onLocal: () => void;
}) {
  return (
    <div className="flex h-full w-full flex-col">
      <IOSNavBar title="斗地主" large />
      <div className="flex-1 overflow-y-auto px-6 pb-10">
        <div className="mt-2 flex items-center justify-center gap-1">
          {[8, 24, 12].map((c) => <CardFace key={c} id={c} size="mid" />)}
        </div>
        <p className="mt-4 text-center text-[13px] text-neutral-500 dark:text-neutral-400">
          三人斗地主：叫分 / 炸弹 / 春天，AI 牌友按人设陪你聊天。
        </p>
        {(stats.w > 0 || stats.l > 0) && (
          <div className="mt-4 flex items-center justify-center gap-4 rounded-2xl bg-white px-4 py-3 shadow-sm dark:bg-[#1C1C1E]">
            <span className="flex items-center gap-1.5 text-[13px] text-neutral-600 dark:text-neutral-300"><Trophy className="h-4 w-4 text-[#f5a623]" /> 胜 <b className="tabular-nums">{stats.w}</b> 局</span>
            <span className="h-4 w-px bg-neutral-200 dark:bg-[#3A3A3C]" />
            <span className="text-[13px] text-neutral-600 dark:text-neutral-300">负 <b className="tabular-nums">{stats.l}</b> 局</span>
            <span className="text-[11px] text-neutral-400">单机战绩</span>
          </div>
        )}
        <div className="mt-6 space-y-3">
          <button
            type="button"
            onClick={onLocal}
            className="flex w-full items-center justify-between rounded-2xl bg-white p-4 text-left shadow-sm active:opacity-70 dark:bg-[#1C1C1E]"
          >
            <div>
              <div className="flex items-center gap-2 text-[16px] font-semibold"><Bot className="h-5 w-5 text-[#e05a3a]" /> 单机 · 和 AI 牌友</div>
              <div className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">选 2 个 AI 角色联系人开局，边打边聊</div>
            </div>
            <ChevronLeft className="h-5 w-5 rotate-180 text-neutral-300" />
          </button>
          <button
            type="button"
            disabled={busy || !authed}
            onClick={onCreate}
            className="flex w-full items-center justify-between rounded-2xl bg-white p-4 text-left shadow-sm active:opacity-70 disabled:opacity-50 dark:bg-[#1C1C1E]"
          >
            <div>
              <div className="flex items-center gap-2 text-[16px] font-semibold"><Users className="h-5 w-5 text-[#3ec46d]" /> 多人房间</div>
              <div className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">邀联机好友 + AI 凑 3 人桌（AI 也能聊天）</div>
            </div>
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ChevronLeft className="h-5 w-5 rotate-180 text-neutral-300" />}
          </button>
          <button
            type="button"
            disabled={busy || !authed}
            onClick={onMatch}
            className="flex w-full items-center justify-between rounded-2xl bg-white p-4 text-left shadow-sm active:opacity-70 disabled:opacity-50 dark:bg-[#1C1C1E]"
          >
            <div>
              <div className="flex items-center gap-2 text-[16px] font-semibold"><Swords className="h-5 w-5 text-[#f5a623]" /> 匹配陌生人</div>
              <div className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">匹配全网玩家，人不够自动补 AI 路人</div>
            </div>
            <ChevronLeft className="h-5 w-5 rotate-180 text-neutral-300" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 单机开局选人 ----------------
function LocalPickSheet({ onClose, onStart }: {
  onClose: () => void;
  onStart: (players: Array<{ member: { id: string; name: string; avatar?: string; localCharId: string | null; snapshot: Record<string, unknown> | null } }>) => void;
}) {
  const [chars, setChars] = useState<ContactRecord[]>([]);
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    void listContactsFor('wx')
      .then((list) => setChars(list.filter((c) => c.kind === 'char')))
      .catch(() => setChars([]));
  }, []);

  const toggle = (id: string): void => {
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < 2 ? [...p, id] : p));
  };

  const start = (): void => {
    const sel = chars.filter((c) => picked.includes(c.id));
    if (sel.length !== 2) return;
    onStart(sel.map((c) => ({
      member: {
        id: c.id,
        name: c.nickname || c.name,
        avatar: c.avatar ?? undefined,
        localCharId: c.id,
        snapshot: {
          persona: c.persona, background: c.background, expressStyle: c.expressStyle,
          customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
          occupation: c.occupation, region: c.region, nickname: c.nickname,
        },
      },
    })));
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end bg-black/40" onClick={onClose}>
      <div className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 dark:bg-[#1C1C1E]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-1 pb-3">
          <div className="text-[17px] font-semibold">选 2 位 AI 牌友</div>
          <button type="button" aria-label="关闭" onClick={onClose} className="text-[13px] text-neutral-400">关闭</button>
        </div>
        {chars.length === 0
          ? <div className="py-8 text-center text-[13px] text-neutral-400">还没有 AI 角色联系人</div>
          : chars.map((c) => {
            const on = picked.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => toggle(c.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left ${on ? 'bg-[#e05a3a]/10' : 'active:bg-neutral-100 dark:active:bg-[#2C2C2E]'}`}
              >
                <AvatarImg src={c.avatar ?? undefined} name={c.nickname || c.name} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium">{c.nickname || c.name}</div>
                  <div className="truncate text-[11px] text-neutral-400">{c.persona?.slice(0, 30) ?? 'AI 角色'}</div>
                </div>
                <div className={`h-5 w-5 rounded-full border ${on ? 'border-[#e05a3a] bg-[#e05a3a]' : 'border-neutral-300'}`} />
              </button>
            );
          })}
        <button
          type="button"
          disabled={picked.length !== 2}
          onClick={start}
          className="mt-4 w-full rounded-full bg-[#e05a3a] py-3 text-[16px] font-medium text-white disabled:opacity-40"
        >
          开局（{picked.length}/2）
        </button>
        <div className="h-3" />
      </div>
    </div>
  );
}

// ---------------- 房间大厅 ----------------
function DdzLobby({ room, onToast, onExit, setSheet }: {
  room: GameRoomView; onToast: (m: string) => void; onExit: () => void; setSheet: (s: 'none' | 'friends' | 'ai') => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const iAmHost = room.hostUserId === myUserId;
  const [busy, setBusy] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const convKey = `k:${room.id}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];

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

  return (
    <div className="relative flex h-full w-full flex-col">
      <IOSNavBar
        title="斗地主房间"
        large={false}
        left={
          <button type="button" aria-label="退出房间" onClick={() => void leave()} className="-ml-1 flex items-center text-[17px] text-foreground active:opacity-50">
            <LogOut className="h-5 w-5" /> 退出
          </button>
        }
        right={
          iAmHost && room.members.length === 3 ? (
            <button type="button" disabled={busy} onClick={() => void start()} className="rounded-full bg-[#e05a3a] px-3.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
              {busy ? '发牌中…' : '开局'}
            </button>
          ) : null
        }
      />
      <div className="flex-1 overflow-y-auto px-4 pb-6">
        <div className="mt-2 text-[13px] text-neutral-500 dark:text-neutral-400">
          成员 {room.members.length}/3 · {room.members.length < 3 ? '还差 ' + (3 - room.members.length) + ' 人（邀好友或添加 AI）' : '人已齐，等房主开局'}
        </div>
        <div className="mt-3 space-y-1 rounded-2xl bg-white p-2 dark:bg-[#1C1C1E]">
          {room.members.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-2 py-2.5">
              <AvatarImg src={m.avatar || undefined} name={m.name} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-medium">
                  {m.name}
                  {m.isMe && <span className="ml-2 rounded bg-[#e05a3a]/15 px-1.5 py-0.5 text-[10px] text-[#e05a3a]">我</span>}
                  {m.kind === 'ai' && <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-600">AI</span>}
                </div>
                <div className="text-[11px] text-neutral-400">{m.kind === 'ai' ? '智能牌友' : '联机玩家'} · 座位 {m.seat + 1}</div>
              </div>
              {iAmHost && room.status === 'waiting' && (
                <button type="button" aria-label={`移除 ${m.name}`} onClick={() => void onlineApi.gameRemoveMember(room.id, m.id).catch(() => undefined)} className="rounded-full bg-neutral-100 px-2.5 py-1 text-[11px] text-neutral-500 dark:bg-[#2C2C2E]">
                  移除
                </button>
              )}
            </div>
          ))}
        </div>
        {iAmHost && (
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setSheet('friends')} className="flex items-center justify-center gap-2 rounded-2xl bg-[#3ec46d] py-3 text-[15px] font-medium text-white active:opacity-70">
              <Plus className="h-4 w-4" /> 邀请好友
            </button>
            <button type="button" onClick={() => setSheet('ai')} className="flex items-center justify-center gap-2 rounded-2xl bg-[#e05a3a] py-3 text-[15px] font-medium text-white active:opacity-70">
              <Bot className="h-4 w-4" /> 添加 AI
            </button>
          </div>
        )}
        {/* 大厅聊天 */}
        <button type="button" onClick={() => setChatOpen((v) => !v)} className="mt-4 flex w-full items-center justify-between rounded-2xl bg-white px-4 py-3 text-left shadow-sm dark:bg-[#1C1C1E]">
          <div className="flex items-center gap-2 text-[15px] font-medium"><MessageCircle className="h-4 w-4 text-[#e05a3a]" /> 房间闲聊</div>
          <div className="text-[12px] text-neutral-400">{msgs.length > 0 ? `${msgs.length} 条` : '开聊'} {chatOpen ? '收起' : ''}</div>
        </button>
        {chatOpen && (
          <GameChatPanel roomId={room.id} members={room.members} compact />
        )}
      </div>
    </div>
  );
}

// ---------------- 邀请浮层 ----------------
function InviteSheet({ room, mode, onClose, onToast }: {
  room: GameRoomView; mode: 'friends' | 'ai'; onClose: () => void; onToast: (m: string) => void;
}) {
  const friends = useOnline((s) => s.friends);
  const [chars, setChars] = useState<ContactRecord[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode === 'ai') {
      void listContactsFor('wx')
        .then((list) => setChars(list.filter((c) => c.kind === 'char')))
        .catch(() => setChars([]));
    }
  }, [mode]);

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
        name: c.nickname || c.name,
        avatar: c.avatar ?? '',
        localCharId: c.id,
        persona: c.persona, background: c.background, expressStyle: c.expressStyle,
        customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
        occupation: c.occupation, region: c.region, nickname: c.nickname,
      });
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      onToast(`${c.nickname || c.name} 上桌了`);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end bg-black/40" onClick={onClose}>
      <div className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 dark:bg-[#1C1C1E]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-1 pb-3">
          <div className="text-[17px] font-semibold">{mode === 'friends' ? '邀请联机好友' : '添加 AI 牌友'}</div>
          <button type="button" aria-label="关闭" onClick={onClose} className="text-[13px] text-neutral-400">关闭</button>
        </div>
        {mode === 'friends' && (
          friends.length === 0
            ? <div className="py-8 text-center text-[13px] text-neutral-400">还没有联机好友</div>
            : friends.map((f) => (
              <button key={f.userId} type="button" onClick={() => void inviteFriend(f.userId)} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-neutral-100 dark:active:bg-[#2C2C2E]">
                <AvatarImg src={f.avatar || undefined} name={f.nickname} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium">{f.nickname}</div>
                  <div className="text-[11px] text-neutral-400">{f.online ? '在线' : '离线'}</div>
                </div>
                <Plus className="h-4 w-4 text-[#3ec46d]" />
              </button>
            ))
        )}
        {mode === 'ai' && (
          chars.length === 0
            ? <div className="py-8 text-center text-[13px] text-neutral-400">还没有 AI 角色联系人</div>
            : chars.map((c) => (
              <button key={c.id} type="button" disabled={busy} onClick={() => void addAi(c)} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-neutral-100 disabled:opacity-50 dark:active:bg-[#2C2C2E]">
                <AvatarImg src={c.avatar ?? undefined} name={c.nickname || c.name} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium">{c.nickname || c.name}</div>
                  <div className="truncate text-[11px] text-neutral-400">{c.persona?.slice(0, 30) ?? 'AI 角色'}</div>
                </div>
                <Plus className="h-4 w-4 text-[#e05a3a]" />
              </button>
            ))
        )}
        <div className="h-4" />
      </div>
    </div>
  );
}

// ---------------- 公用：聊天面板（联机房间） ----------------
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
    <div className="flex flex-col rounded-2xl bg-white/95 p-2 shadow-lg dark:bg-[#1C1C1E]/95">
      <div ref={listRef} className={`overflow-y-auto px-1 ${compact ? 'max-h-56' : 'flex-1'} `} style={{ maxHeight: compact ? 224 : undefined }}>
        {msgs.length === 0 && <div className="py-6 text-center text-[12px] text-neutral-400">还没人说话，发条消息开聊吧</div>}
        {msgs.map((m) => {
          const mine = m.senderKind === 'user' && m.senderId === myUserId;
          const p = m.payload as { voice?: string; dur?: number; transcript?: string };
          return (
            <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'} mb-2`}>
              <div className="mb-0.5 text-[10px] text-neutral-400">{m.senderName}{m.senderKind === 'ai' ? '（AI）' : ''}</div>
              {m.kind === 'system'
                ? <div className="rounded-lg bg-neutral-100 px-2.5 py-1 text-[12px] text-neutral-500 dark:bg-[#2C2C2E]">{m.content}</div>
                : m.kind === 'voice' && p?.voice
                  ? (
                    <button
                      type="button"
                      aria-label={`播放 ${Math.round(Number(p.dur ?? 0))} 秒语音`}
                      onClick={() => { void new Audio(p.voice as string).play().catch(() => undefined); }}
                      className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-[13px] ${mine ? 'bg-[#95ec69] text-neutral-900' : 'bg-neutral-100 dark:bg-[#2C2C2E]'}`}
                    >
                      <Volume2 className="h-4 w-4" /> {Math.round(Number(p.dur ?? 0))}&quot;
                    </button>
                  )
                  : (
                    <div className={`max-w-[80%] rounded-xl px-3 py-2 text-[14px] leading-snug ${mine ? 'bg-[#95ec69] text-neutral-900' : 'bg-neutral-100 text-neutral-800 dark:bg-[#2C2C2E] dark:text-neutral-100'}`}>
                      {m.content}
                    </div>
                  )}
            </div>
          );
        })}
      </div>
      <ChatInputRow text={text} setText={setText} onSend={() => void send()} onVoice={onVoice} />
      <div className="mt-1 text-[10px] text-neutral-400">
        {members.filter((m) => m.kind === 'ai').length > 0 ? 'AI 牌友会按人设接话（分句连发）' : ''}
      </div>
    </div>
  );
}

function ChatInputRow({ text, setText, onSend, onVoice, dark }: {
  text: string; setText: (t: string) => void; onSend: () => void;
  onVoice: (voiceDataUrl: string, dur: number, wave: number[], transcript: string) => void;
  dark?: boolean;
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
        className={`min-w-0 flex-1 rounded-full px-4 py-2 text-[14px] outline-none ${dark ? 'bg-white/15 text-white placeholder:text-white/50' : 'bg-neutral-100 dark:bg-[#2C2C2E] dark:text-neutral-100'}`}
      />
      <button type="button" aria-label="发送" onClick={onSend} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e05a3a] text-white">
        <Send className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label={rec.phase === 'recording' ? '松开结束录音' : '按住说话'}
        onPointerDown={(e) => { e.preventDefault(); rec.start(); }}
        onPointerUp={(e) => { e.preventDefault(); rec.finish(); }}
        onPointerLeave={() => { if (rec.phase === 'recording') rec.finish(); }}
        className={`flex h-9 shrink-0 touch-none select-none items-center gap-1 rounded-full px-3 text-[12px] font-medium ${rec.phase === 'recording' ? 'bg-red-500 text-white' : 'bg-neutral-200 text-neutral-600 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
      >
        <Mic className="h-4 w-4" />
        {rec.phase === 'recording' ? `${Math.floor(rec.seconds)}s` : '语音'}
      </button>
      {holdErr && <span className="absolute -top-5 left-1 text-[10px] text-red-400">{holdErr}</span>}
    </div>
  );
}

// ---------------- 联机对局 ----------------
function OnlineGame({ room, onToast, onExit }: { room: GameRoomView; onToast: (m: string) => void; onExit: () => void }) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const ddz = room.ddz;
  const convKey = `k:${room.id}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];
  const [chatOpen, setChatOpen] = useState(false);
  const [sel, setSel] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [tableTalk, setTableTalk] = useState<{ id: string; name: string; text: string; at: number }[]>([]);
  const aiRunRef = useRef<string>('');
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

  // 清空选择：手牌变化时
  useEffect(() => {
    setSel([]);
  }, [room.id, room.seed, phase]);

  // 我的回合是 AI 归属座位 → 代跑
  useEffect(() => {
    if (!ddz || !turnMember || !turnMember.mine || turnMember.kind !== 'ai') return;
    const lp = ddz.lastPlay ? ddz.lastPlay.cards.length : 0;
    const key = `${ddz.phase}:${ddz.seed}:${turnMember.id}:${ddz.history?.length ?? 0}:${ddz.passes}:${lp}`;
    if (aiRunRef.current === key) return;
    aiRunRef.current = key;
    const aiHand = room.myAiHands[turnMember.id] ?? [];
    const seatIdx = members.findIndex((m) => m.id === turnMember.id);
    const landlordIdx = ddz.landlordMemberRowId ? members.findIndex((m) => m.id === ddz.landlordMemberRowId) : -1;
    const timer = window.setTimeout(() => {
      if (ddz.phase === 'bidding') {
        const bid = decideBid(aiHand);
        void onlineApi.gameDdzBid(room.id, turnMember.id, bid).catch(() => undefined);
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
        const roster = members.map((m) => `${m.name}（${m.kind === 'ai' ? 'AI牌友' : m.isMe ? '你的主人' : '真人玩家'}）`).join('、');
        const history: GameChatMsg[] = msgs.slice(-20).map((m) => {
          const p = m.payload as { voice?: string; dur?: number; transcript?: string };
          const text = m.kind === 'voice' ? `[语音 ${Math.round(Number(p?.dur ?? 0))}秒]${p?.transcript ? ' ' + String(p.transcript) : ''}` : m.content;
          return { name: m.senderName, text, from: m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system' };
        });
        const gameContext = ddz
          ? `当前阶段：${phase === 'bidding' ? '叫分中' : phase === 'playing' ? '出牌中' : '已结束'}；${landlord ? `地主是${landlord.name}` : '地主未定'}；各人剩余牌数：${members.map((m, i) => `${m.name} ${ddz.handLens[i] ?? '?'}张`).join('、')}${lastPlay ? `；刚刚${lastPlay.name}出了${lastPlay.cards.map(cardName).join(' ')}` : ''}${ddz.result ? `；对局结束：${ddz.result.winner}号位赢了` : ''}。`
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

  // 出牌/过牌/叫分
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

  const doBid = async (bid: number): Promise<void> => {
    if (!turnMember || !isMyTurn || busy || phase !== 'bidding') return;
    setBusy(true);
    try {
      await onlineApi.gameDdzBid(room.id, turnMember.id, bid);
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
  const bidsView = ddz?.bids ?? [];

  // 组装座位视图（[我, 上家(左上), 下家(右上)]）
  const others = members.filter((m) => !m.isMe);
  const seatList: TableSeat[] = [
    {
      id: myMember?.id ?? 'me', name: myMember?.name ?? '我', avatar: myMember?.avatar || undefined,
      isAi: false, isMe: true, isLandlord: landlord?.id === myMember?.id, isTurn: turnMember?.id === myMember?.id,
      handCount: myHand.length, bid: bidsView[members.indexOf(myMember ?? members[0])] ?? null,
      lastCards: lastPlay?.memberRowId === myMember?.id ? lastPlay.cards : null,
      bubble: null,
    },
    ...others.map((m): TableSeat => {
      const idx = members.indexOf(m);
      const talk = tableTalk.filter((t) => t.name === m.name).slice(-1)[0];
      return {
        id: m.id, name: m.name, avatar: m.avatar || undefined,
        isAi: m.kind === 'ai', isMe: false, isLandlord: landlord?.id === m.id, isTurn: turnMember?.id === m.id,
        handCount: ddz?.handLens[idx] ?? 17, bid: bidsView[idx] ?? null,
        lastCards: lastPlay?.memberRowId === m.id ? lastPlay.cards : null,
        bubble: talk?.text ?? null,
      };
    }),
  ];

  const myPlayCards = lastPlay?.memberRowId === myMember?.id ? lastPlay.cards : null;
  const centerHint = phase === 'bidding'
    ? (turnMember ? `${turnMember.name} 正在叫分…` : '发牌完毕')
    : lastPlay && lastPlay.cards.length > 0
      ? <CenterLastPlay name={lastPlay.name} cards={lastPlay.cards} typeName={lastPlay.type} />
      : <div className="rounded-2xl bg-black/25 px-4 py-2 text-[13px] text-white/90 backdrop-blur">{turnMember ? `${turnMember.name} 思考中…` : ''} 新一轮自由出牌</div>;

  const resultRows = ended && ddz?.result ? (
    <div className="space-y-1.5">
      {members.map((m, i) => {
        const sc = ddz?.result?.scores[i] ?? 0;
        return (
          <div key={m.id} className="flex items-center justify-between rounded-xl bg-white/10 px-3 py-2 text-[13px] text-white">
            <span className="flex items-center gap-1.5 truncate">
              <AvatarImg src={m.avatar || undefined} name={m.name} size={22} shape="circle" />
              {m.name}
              {m.id === landlord?.id && <Crown className="h-3 w-3 text-[#f5c443]" />}
              {m.kind === 'ai' && <span className="text-[9px] text-emerald-400">AI</span>}
            </span>
            <span className={`font-bold tabular-nums ${sc > 0 ? 'text-[#7ce896]' : sc < 0 ? 'text-[#ff8f8f]' : 'text-white/70'}`}>
              {sc > 0 ? '+' : ''}{sc}
            </span>
          </div>
        );
      })}
    </div>
  ) : null;

  const myWin = ended && ddz?.result ? (ddz.result.scores[members.indexOf(myMember ?? members[0])] ?? 0) > 0 : false;

  return (
    <TableView
      seats={seatList}
      phase={phase}
      bottom={{ cards: ddz?.bottom ?? [], revealed: phase !== 'bidding' && !!landlord }}
      multiplier={ddz?.multiplier ?? 1}
      baseUnit={ddz?.baseUnit ?? 1}
      myHand={myHand}
      selected={sel}
      onCard={(i) => setSel((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]))}
      myTurn={isMyTurn && !!turnMember?.isMe}
      busy={busy}
      canPass={!!lastPlay && lastPlay.cards.length > 0}
      onBid={(b) => void doBid(b)}
      onPlay={() => void doPlay()}
      onPass={() => void doPass()}
      onHint={applyHint}
      chatOpen={chatOpen}
      onChatToggle={() => setChatOpen((v) => !v)}
      chatPanel={<GameChatPanel roomId={room.id} members={members} compact />}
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
    />
  );
}

// ---------------- 单机对局 ----------------
function LocalGame({ players, onExit, onStat }: {
  players: Array<{ member: { id: string; name: string; avatar?: string; localCharId: string | null; snapshot: Record<string, unknown> | null } }>;
  onExit: () => void;
  onStat: (win: boolean) => void;
}) {
  const myName = '我';
  const [gameKey, setGameKey] = useState(0);
  const [state, setState] = useState<DdzState | null>(null);
  const [sel, setSel] = useState<number[]>([]);
  const [chat, setChat] = useState<GameChatMsg[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatText, setChatText] = useState('');
  const [tableTalk, setTableTalk] = useState<{ id: string; name: string; text: string }[]>([]);
  const [tableVoiceUrl, setTableVoiceUrl] = useState<string | null>(null);
  const aiBusyRef = useRef('');
  const hintIdx = useRef(0);
  const statDone = useRef(false);

  // 局名（座位：0 我 / 1 AI A / 2 AI B）
  const names = useMemo(() => [myName, ...players.map((p) => p.member.name)], [players]);

  useEffect(() => {
    const st = initDdz(`local-${gameKey}-${Date.now().toString(36)}`, ['me', players[0].member.id, players[1].member.id], names);
    setState(st);
    setSel([]);
    setChat([]);
    setTableTalk([]);
    statDone.current = false;
    hintIdx.current = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameKey]);

  // AI 回合驱动（叫分 + 出牌）
  useEffect(() => {
    if (!state) return;
    if (state.phase === 'bidding' || state.phase === 'playing') {
      const turnSeat = state.turn;
      if (turnSeat === 0) return;
      const lp = state.lastPlay ? state.lastPlay.shape.cards.length : 0;
      const key = `${state.phase}:${state.seed}:${turnSeat}:${state.bidTurn}:${state.history.length}:${state.passes}:${lp}`;
      if (aiBusyRef.current === key) return;
      aiBusyRef.current = key;
      const timer = window.setTimeout(() => {
        setState((cur) => {
          if (!cur || cur.turn !== turnSeat || cur.phase !== (state.phase)) return cur;
          const clone = structuredClone(cur);
          if (clone.phase === 'bidding') {
            const bid = decideBid(clone.players[turnSeat].hand);
            applyBidStep(clone, turnSeat, bid);
            return clone;
          }
          const move = decideMoveState(clone, turnSeat);
          if (move) applyPlay(clone, turnSeat, move.cards);
          else applyPass(clone, turnSeat);
          return clone;
        });
      }, 1000 + Math.random() * 1200);
      return () => window.clearTimeout(timer);
    }
    // 结束
    if (state.phase === 'ended' && state.result) {
      const winner = state.players[state.result.winner].name;
      if (!statDone.current) {
        statDone.current = true;
        onStat((state.result.scores[0] ?? 0) > 0);
      }
      for (const p of players) {
        const seat = players.indexOf(p) + 1;
        const sc = state.result.scores[seat] ?? 0;
        const summary = `和${myName}、${players.filter((x) => x !== p).map((x) => x.member.name).join('、')}打了一局斗地主，${state.result.landlordWon ? '地主赢了' : '农民赢了'}，${sc > 0 ? '我赢了' : '我输了'}（${sc > 0 ? '+' : ''}${sc}分，${state.multiplier}倍）。`;
        gameMemoryWrite(
          { id: p.member.id, name: p.member.name, localCharId: p.member.localCharId, snapshot: p.member.snapshot },
          { gameName: '斗地主', summary, roomId: null },
        );
      }
      setTableTalk((t) => [...t.slice(-2), { id: `w-${gameKey}`, name: winner, text: pickTableTalk(state.result?.landlordWon ? 'win' : 'win') }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => {
    if (tableTalk.length === 0) return;
    const timer = window.setTimeout(() => setTableTalk((t) => t.slice(1)), 3200);
    return () => window.clearTimeout(timer);
  }, [tableTalk]);

  if (!state) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[#e05a3a]" />
      </div>
    );
  }

  const myHand = state.players[0].hand;
  const lastPlay = state.lastPlay;
  const landlord = state.landlord;
  const turnSeat = state.turn;
  const phase = state.phase;

  const doPlay = (): void => {
    if (turnSeat !== 0 || phase !== 'playing') return;
    const cards = sel.map((i) => myHand[i]);
    const shape = classify(cards);
    if (!shape) return;
    setState((cur) => {
      if (!cur) return cur;
      const clone = structuredClone(cur);
      const r = applyPlay(clone, 0, cards);
      if (r.ok) setSel([]);
      return clone;
    });
  };

  const doPass = (): void => {
    if (turnSeat !== 0 || phase !== 'playing') return;
    setState((cur) => {
      if (!cur) return cur;
      const clone = structuredClone(cur);
      applyPass(clone, 0);
      return clone;
    });
    setSel([]);
  };

  const doBid = (bid: number): void => {
    if (turnSeat !== 0 || phase !== 'bidding') return;
    setState((cur) => {
      if (!cur) return cur;
      const clone = structuredClone(cur);
      applyBidStep(clone, 0, bid);
      return clone;
    });
  };

  /** 提示：循环给出所有可出牌组 */
  const applyHint = (): void => {
    if (turnSeat !== 0 || phase !== 'playing') return;
    const shape = lastPlay ? lastPlay.shape : null;
    const moves = genMoves(myHand, shape);
    if (moves.length === 0) return;
    const pick = moves[hintIdx.current % moves.length];
    hintIdx.current = (hintIdx.current + 1) % moves.length;
    setSel(pick.cards.map((c) => myHand.indexOf(c)).filter((i) => i >= 0));
  };

  // ---- 聊天 ----
  const sendChat = async (): Promise<void> => {
    const t = chatText.trim();
    if (!t) return;
    setChatText('');
    setChat((c) => [...c, { name: myName, text: t, from: 'user' }]);
    // AI 回复
    const speakers = players.filter((p) => t.includes(`@${p.member.name}`));
    const targets = speakers.length > 0 ? speakers : Math.random() < 0.85 ? [players[Math.floor(Math.random() * 2)]] : [];
    for (const p of targets) {
      void (async () => {
        await new Promise((r) => setTimeout(r, 1000 + Math.random() * 1400));
        const roster = `${names.join('、')}（座位0是你的主人本人，其余是AI牌友）`;
        const gameContext = `当前阶段：${phase === 'bidding' ? '叫分中' : phase === 'playing' ? '出牌中' : '已结束'}；${landlord >= 0 ? `地主是${state.players[landlord].name}` : '地主未定'}；剩余牌数：${state.players.map((x) => x.hand.length).join('/')}张${lastPlay ? `；刚刚${state.players[lastPlay.by].name}出了${lastPlay.shape.cards.map(cardName).join(' ')}` : ''}${state.result ? `；对局结束` : ''}。`;
        const segs = await gameAiChatReply(
          { id: p.member.id, name: p.member.name, localCharId: p.member.localCharId, snapshot: p.member.snapshot },
          { gameName: '斗地主', gameContext, history: chat.slice(-20), trigger: { name: myName, text: t, from: 'user' }, roster },
        );
        for (const seg of segs) {
          await new Promise((r) => setTimeout(r, 500 + Math.random() * 700));
          setChat((c) => [...c, { name: p.member.name, text: seg, from: 'ai' }]);
          setTableTalk((tt) => [...tt.slice(-3), { id: `${p.member.id}-${Date.now()}`, name: p.member.name, text: seg.slice(0, 14) }]);
        }
      })();
    }
  };

  const onVoice = async (voiceDataUrl: string, dur: number, wave: number[], transcript: string): Promise<void> => {
    setChat((c) => [...c, { name: myName, text: `[语音 ${Math.round(dur)}秒]${transcript ? ' ' + transcript : ''}`, from: 'user' }]);
    setTableVoiceUrl(voiceDataUrl);
    // 语音也触发 AI 接话（把转写当文本）
    const text = transcript || `[发来一段${Math.round(dur)}秒语音]`;
    const targets = Math.random() < 0.85 ? [players[Math.floor(Math.random() * 2)]] : [];
    for (const p of targets) {
      void (async () => {
        await new Promise((r) => setTimeout(r, 1000 + Math.random() * 1400));
        const roster = `${names.join('、')}（座位0是你的主人本人，其余是AI牌友）`;
        const gameContext = `当前阶段：${phase === 'bidding' ? '叫分中' : phase === 'playing' ? '出牌中' : '已结束'}；${landlord >= 0 ? `地主是${state.players[landlord].name}` : '地主未定'}。`;
        const segs = await gameAiChatReply(
          { id: p.member.id, name: p.member.name, localCharId: p.member.localCharId, snapshot: p.member.snapshot },
          { gameName: '斗地主', gameContext, history: chat.slice(-20), trigger: { name: myName, text, from: 'user' }, roster },
        );
        for (const seg of segs) {
          await new Promise((r) => setTimeout(r, 500 + Math.random() * 700));
          setChat((c) => [...c, { name: p.member.name, text: seg, from: 'ai' }]);
        }
      })();
    }
  };

  const restart = (): void => {
    aiBusyRef.current = '';
    setGameKey((k) => k + 1);
  };

  // 座位视图
  const seatList: TableSeat[] = [
    {
      id: 'me', name: myName, isAi: false, isMe: true,
      isLandlord: landlord === 0, isTurn: turnSeat === 0 && phase !== 'ended',
      handCount: myHand.length, bid: state.players[0]?.bid ?? null,
      lastCards: lastPlay?.by === 0 ? lastPlay.shape.cards : null,
      bubble: null,
    },
    ...[1, 2].map((seat): TableSeat => {
      const p = players[seat - 1].member;
      const talk = tableTalk.filter((t) => t.name === p.name).slice(-1)[0];
      return {
        id: p.id, name: p.name, avatar: p.avatar || undefined,
        isAi: true, isMe: false, isLandlord: landlord === seat, isTurn: turnSeat === seat && phase !== 'ended',
        handCount: state.players[seat].hand.length, bid: state.players[seat].bid,
        lastCards: lastPlay?.by === seat ? lastPlay.shape.cards : null,
        bubble: talk?.text ?? null,
      };
    }),
  ];

  const myPlayCards = lastPlay?.by === 0 ? lastPlay.shape.cards : null;
  const centerHint = phase === 'bidding'
    ? (turnSeat === 0 ? '轮到你叫分' : `${names[turnSeat]} 正在叫分…`)
    : lastPlay
      ? <CenterLastPlay name={names[lastPlay.by]} cards={lastPlay.shape.cards} />
      : <div className="rounded-2xl bg-black/25 px-4 py-2 text-[13px] text-white/90 backdrop-blur">{turnSeat === 0 ? '你先出，新一轮自由出牌' : `${names[turnSeat]} 思考中…`}</div>;

  const resultRows = phase === 'ended' && state.result ? (
    <div className="space-y-1.5">
      {names.map((n, i) => {
        const sc = state.result?.scores[i] ?? 0;
        return (
          <div key={i} className="flex items-center justify-between rounded-xl bg-white/10 px-3 py-2 text-[13px] text-white">
            <span className="truncate">
              {n}
              {i === landlord && <Crown className="ml-1 inline h-3 w-3 text-[#f5c443]" />}
              {i > 0 && <span className="ml-1 text-[9px] text-emerald-400">AI</span>}
            </span>
            <span className={`font-bold tabular-nums ${sc > 0 ? 'text-[#7ce896]' : sc < 0 ? 'text-[#ff8f8f]' : 'text-white/70'}`}>
              {sc > 0 ? '+' : ''}{sc}
            </span>
          </div>
        );
      })}
    </div>
  ) : null;

  return (
    <div className="relative h-full w-full">
      <TableView
        seats={seatList}
        phase={phase}
        bottom={{ cards: state.bottom, revealed: phase !== 'bidding' && landlord >= 0 }}
        multiplier={state.multiplier}
        baseUnit={state.baseUnit}
        myHand={myHand}
        selected={sel}
        onCard={(i) => setSel((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]))}
        myTurn={turnSeat === 0 && phase !== 'ended'}
        canPass={!!lastPlay}
        onBid={doBid}
        onPlay={doPlay}
        onPass={doPass}
        onHint={applyHint}
        chatOpen={chatOpen}
        onChatToggle={() => setChatOpen((v) => !v)}
        chatPanel={(
          <div className="flex flex-col rounded-2xl bg-white/95 p-2 dark:bg-[#1C1C1E]/95">
            <div className="max-h-40 overflow-y-auto px-1">
              {chat.length === 0 && <div className="py-4 text-center text-[12px] text-neutral-400">和牌友聊聊？支持语音（AI 会听转写内容接话）</div>}
              {chat.map((m, i) => (
                <div key={i} className={`mb-1.5 flex flex-col ${m.from === 'user' ? 'items-end' : 'items-start'}`}>
                  <div className="mb-0.5 text-[10px] text-neutral-400">{m.name}{m.from === 'ai' ? '（AI）' : ''}</div>
                  <div className={`max-w-[80%] rounded-xl px-3 py-1.5 text-[13px] ${m.from === 'user' ? 'bg-[#95ec69] text-neutral-900' : 'bg-neutral-100 text-neutral-800 dark:bg-[#2C2C2E] dark:text-neutral-100'}`}>
                    {m.text}
                  </div>
                </div>
              ))}
            </div>
            <ChatInputRow text={chatText} setText={setChatText} onSend={() => void sendChat()} onVoice={(u, d, w, tr) => void onVoice(u, d, w, tr)} />
            {tableVoiceUrl && (
              <button
                type="button"
                className="mt-1 text-[11px] text-[#e05a3a]"
                onClick={() => { void new Audio(tableVoiceUrl).play().catch(() => undefined); }}
              >
                重播我刚才的语音
              </button>
            )}
          </div>
        )}
        resultPanel={phase === 'ended' && state.result ? (
          <ResultPanel
            title={(state.result.scores[0] ?? 0) > 0 ? '胜利！' : '惜败'}
            sub={state.result.landlordWon ? '地主赢了' : '农民赢了'}
            myWin={(state.result.scores[0] ?? 0) > 0}
            rows={resultRows}
            onRestart={restart}
          />
        ) : undefined}
        onExit={onExit}
        myPlayCards={myPlayCards}
        centerHint={centerHint}
      />
    </div>
  );
}
