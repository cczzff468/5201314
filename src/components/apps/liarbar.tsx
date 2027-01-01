'use client';

/**
 * 骗子酒馆 App v3（机主令 v4.9.113「按新规则全面重做」）。
 *
 * 新规则（机主令原文）：
 * - 每人 5 张牌；本轮指定牌为 J/Q/K 随机一张；Joker（王）万能牌能当指定牌用；
 * - 轮到你：扣着打 1-3 张牌，声称都是本轮指定牌（真假只有自己知道）；
 *   也可以质疑上一个人的牌（不信就喊质疑翻牌）；手牌空了只能质疑或过；
 * - 验牌：有假牌 → 出牌者朝自己开一枪；全真牌 → 质疑者朝自己开一枪；
 * - 每人一把左轮：6 个枪膛仅 1 发子弹；没中弹就继续，中弹才出局；中弹后该枪重新装弹；
 * - 最后活下来的赢。一轮牌全部打完没人质疑 → 重新发牌换指定牌开新一轮。
 *
 * 布局（机主令手绘稿）：顶部 第几局 + 指定牌 + 时间；对手头像左右分列（第三位居中上），
 * 头像上方气泡显示 TA 发的消息；中央打出的牌堆 + 翻牌揭晓；底部我的头像 + 聊天记录 +
 * 输入框 + 我的手牌 + 出牌/质疑/过/开枪。
 *
 * 单机与联机共用同一桌面视图（LbTable）：联机服务端权威状态机（liarbar-core.ts，
 * 手牌/牌背/弹位保密定向下发）；AI 按人设记忆上下文发消息（联机 gameAiChatReply 走
 * 记忆库；单机走联系人人设 LLM），消息在头像上方气泡 + 聊天记录双呈现。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, Crosshair, FastForward, MessageSquare, RotateCcw, Send, Skull, Swords, Timer, Users, Volume2, VolumeX } from 'lucide-react';
import { useSettings, useUI } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { sndConfetti, sndExplosion, sndThud, sndWcFlip, sndWcScore } from '@/lib/games/game-audio';
import { hapticCard, hapticHit, hapticWin, startHeartbeat } from '@/lib/games/game-audio';
import { gameAiTalkOn, gameSoundAllOn } from '@/lib/games/records';
import { callSoupLlm, soupAiReady } from '@/lib/games/turtlesoup';
import { avatarFor, displayNameOf, type ContactRecord } from '@/lib/contacts';
import { listContacts } from '@/lib/ios/contacts-store';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { ConfettiBurst } from './confetti-burst';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import type { GameRoomView } from '@/lib/online/types';
import { gameAiChatReply, gameAiFast, gameLbDecide, gameLbPlayCards, readGameAiFast, writeGameAiFast, type GameAiMemberLite } from '@/lib/games/game-ai';
import { LB_PHASE_SECONDS, lbParseDecision } from '@/lib/games/liarbar-core';
import { matchSizeMax } from '@/lib/games/game-kinds';
import { pickStrangersFor, THEMED_STRANGER_POOLS, type StrangerProfile } from '@/lib/games/stranger-pool';
import { GameMatchOverlay } from './game-match-overlay';
// v4.9.119 快进：AI 回合等待按 gameAiFast() 现读（闭包不陈旧）——快进时 AI 节奏 1/5 且不低于 ~100ms
const aiWait = (normal: number): Promise<void> => sleep(gameAiFast() ? Math.max(100, Math.round(normal * 0.2)) : normal);
import { MatchSizePicker, useMatchSize } from './match-size-picker';

type LbCard = 'J' | 'Q' | 'K' | 'R';
const HAND_SIZE = 5;
const cardName = (c: LbCard): string => (c === 'R' ? '王' : c);

const sleep = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));
const randInt = (n: number): number => Math.floor(Math.random() * n);
const randCard = (): LbCard => (['J', 'J', 'J', 'Q', 'Q', 'Q', 'K', 'K', 'K', 'R', 'R'] as LbCard[])[randInt(11)];
const randClaim = (): LbCard => (['J', 'Q', 'K'] as LbCard[])[randInt(3)];
const isTruth = (c: LbCard, claim: LbCard): boolean => c === claim || c === 'R';

/** 陌生人 AI 池（免联系人即开即玩） */
/** 单机补陌生人 AI 的专属池：酒馆客 8 位（v4.9.119 与服务端共用 lib/games/stranger-pool 主题池） */
const STRANGER_POOL: StrangerProfile[] = THEMED_STRANGER_POOLS.liarbar ?? [];

// ===================== 桌面视图（单机/联机共用） =====================

interface LbSeat {
  key: string;
  name: string;
  avatar: string | null;
  isMe: boolean;
  isAi: boolean;
  handLen: number;
  out: boolean;
  gunPulls: number;
  firedTotal: number;
  isTurn: boolean;
  isShooter: boolean;
}

interface LbTalk {
  name: string;
  text: string;
  at: number;
}

interface LbChatLine {
  id: string;
  name: string;
  text: string;
  system?: boolean;
  me?: boolean;
  avatar?: string | null;
}

interface LbTableProps {
  round: number;
  claim: LbCard;
  /** v4.9.117 机主令「时间变成倒数」：本环节截止时刻（epoch ms；0=不计时）——playing 60s / roulette 16s */
  deadlineMs: number;
  phase: 'playing' | 'roulette' | 'over';
  seats: LbSeat[];             // 不含我（对手，按座位序；≤3 左/上/右分列，4 位以上横排滑动）
  me: LbSeat;
  pileCount: number;
  lastPlayCount: number;
  lastName: string;
  reveal: { cards: LbCard[]; claim: LbCard; lied: boolean; byName: string; challengerName: string; loserName: string } | null;
  myHand: LbCard[];
  selectedIdx: number[];
  myTurn: boolean;
  canChallenge: boolean;
  canPass: boolean;
  onToggleCard: (i: number) => void;
  onPlay: () => void;
  onChallenge: () => void;
  onPass: () => void;
  onPull: () => void;
  talks: Record<string, LbTalk>;
  chat: LbChatLine[];
  chatInput: string;
  onChatInput: (v: string) => void;
  onSendChat: () => void;
  sound: boolean;
  onToggleSound: () => void;
  /** v4.9.119 快进开关（顶栏）：AI 回合等待缩短、AI 不冒话 */
  fast: boolean;
  onToggleFast: () => void;
  onBack: () => void;
  busy?: boolean;
  /** 蓄势倒计时重启键（同一对决只蓄一次：reveal 时间戳 / turnSeq） */
  tensionKey?: string | number;
}

/** 头像 + 名字 + 剩牌 + 左轮膛数 + 待开枪呼吸（含气泡） */
function SeatView({ seat, talk, now, side }: { seat: LbSeat; talk?: LbTalk; now: number; side: 'left' | 'right' | 'top' | 'rail' }) {
  const showTalk = !!talk && now - talk.at < 6500;
  const rail = side === 'rail';
  const card = (
    <div className={`flex flex-col items-center gap-1 rounded-2xl border-2 ${rail ? 'w-[84px] px-1 py-1.5' : 'w-[96px] px-1.5 py-2'} ${seat.out ? 'border-[#2b2620]/15 bg-white/30 opacity-45' : seat.isShooter ? 'border-[#8A6BB8] bg-[#EFE7F8] shadow-[0_0_10px_rgba(138,107,184,0.45)]' : seat.isTurn ? 'border-[#2b2620] bg-[#F5E6C4] shadow-[2px_2px_0_rgba(43,38,32,0.4)]' : 'border-[#C9A96A]/60 bg-white/85'} ${side === 'left' ? 'self-start' : side === 'right' ? 'self-end' : 'self-center'}`}>
      <span className="relative">
        {seat.avatar ? <img src={seat.avatar} alt="" className="h-11 w-11 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-11 w-11 place-items-center rounded-full bg-[#C6D97E] text-[15px] font-black ring-2 ring-[#2b2620]">{(seat.name || '友').slice(0, 1)}</span>}
        {seat.out && <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-[#c0392b] text-white ring-2 ring-white"><Skull className="h-3 w-3" strokeWidth={2.4} /></span>}
        {seat.isTurn && !seat.out && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 animate-pulse rounded-full bg-[#2f6bdf] ring-2 ring-white" />}
      </span>
      <span className="w-full truncate text-center text-[10.5px] font-black">{seat.name}</span>
      {/* 剩牌（牌背小卡） */}
      <span className="flex h-[18px] items-center gap-[2px]">
        {Array.from({ length: Math.min(5, seat.handLen) }, (_, i) => (
          <span key={i} className="h-[16px] w-[10px] rounded-[2px] border border-[#2b2620] bg-[#A0522D]" />
        ))}
        <span className="ml-0.5 text-[9px] font-black text-[#2b2620]/55">×{seat.handLen}</span>
      </span>
      {/* 左轮膛数（每人一把：距上次中弹已扣 X/6） */}
      <span className={`flex items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[9px] font-black ${seat.out ? 'bg-[#2b2620]/8 text-[#2b2620]/40' : 'bg-[#8A6BB8]/15 text-[#6C4EA0]'}`}>
        <Crosshair className="h-2.5 w-2.5" strokeWidth={2.5} />{seat.out ? '出局' : `第 ${Math.min(6, seat.gunPulls + 1)}/6 膛`}
      </span>
    </div>
  );
  // v4.9.118 人数放开：≥4 位对手时横排滑动，气泡区收进滚动容器里（顶部留 30px）
  if (rail) {
    return (
      <div className="relative flex w-[84px] shrink-0 flex-col items-center pt-[30px]" data-seat-key={seat.key}>
        {showTalk && (
          <div className="lb-bubble absolute left-1/2 top-0 z-20 -translate-x-1/2 whitespace-nowrap rounded-xl rounded-bl-[3px] border-2 border-[#2b2620] bg-white px-2 py-1 text-[10px] font-black text-[#2b2620] shadow-[2px_2px_0_rgba(43,38,32,0.35)]">
            {talk!.text.slice(0, 14)}
          </div>
        )}
        {card}
      </div>
    );
  }
  return (
    // v4.9.126 补 data-seat-key（横排版早就有）：自动化测试数对手 / 再来一局对比同一桌
    <div className="relative" data-seat-key={seat.key}>
      {/* 气泡（机主令：头像上面有一个气泡会显示发的消息） */}
      {showTalk && (
        <div className="lb-bubble absolute -top-[30px] left-1/2 z-20 max-w-[150px] -translate-x-1/2 whitespace-nowrap rounded-xl rounded-bl-[3px] border-2 border-[#2b2620] bg-white px-2 py-1 text-[10.5px] font-black text-[#2b2620] shadow-[2px_2px_0_rgba(43,38,32,0.35)]">
          {talk!.text.slice(0, 24)}
        </div>
      )}
      {card}
    </div>
  );
}

function LbTable(p: LbTableProps) {
  const [now, setNow] = useState(Date.now());
  // v4.9.114 左轮蓄势：进 roulette 起 3 秒倒计时（按钮锁死）+ 心跳音渐强——同一对决只蓄一次
  const [tension, setTension] = useState(0);
  useEffect(() => {
    if (p.phase !== 'roulette') { setTension(0); return; }
    setTension(3);
    const stopBeat = startHeartbeat(() => gameSoundAllOn() && p.sound);
    const iv = window.setInterval(() => setTension((t) => Math.max(0, t - 1)), 1000);
    return () => { window.clearInterval(iv); stopBeat(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.phase, p.tensionKey]);
  const hasBubble = Object.values(p.talks).some((t) => now - t.at < 6500);
  useEffect(() => {
    if (!hasBubble) return;
    const iv = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, [hasBubble]);
  // v4.9.117 倒计时：每秒跳（有截止时刻就跳，供顶栏倒数显示）
  useEffect(() => {
    if (!p.deadlineMs || p.phase === 'over') return;
    const iv = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, [p.deadlineMs, p.phase]);
  const leftSec = p.deadlineMs > 0 ? Math.max(0, Math.ceil((p.deadlineMs - now) / 1000)) : 0;
  const [s1, s2, s3] = p.seats;
  const mySel = p.selectedIdx.map((i) => p.myHand[i]).filter(Boolean);
  // v4.9.119 座位栏跟随（机主令「7 位以上对手时座位栏不跟随」）：横排的座位栏自动滚到当前行动/待开枪的人
  const railRef = useRef<HTMLDivElement | null>(null);
  const focusKey = p.seats.find((x) => x.isShooter)?.key ?? p.seats.find((x) => x.isTurn)?.key ?? null;
  useEffect(() => {
    if (p.seats.length <= 3 || !focusKey) return;
    const box = railRef.current;
    if (!box) return;
    const el = box.querySelector<HTMLElement>(`[data-seat-key="${focusKey}"]`);
    if (!el) return;
    const left = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
    box.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
  }, [focusKey, p.seats.length]);
  useEffect(() => { if (focusKey) setNow(Date.now()); }, [focusKey]);

  return (
    <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
      {/* ===== 顶栏：返回 | 第几局 | 音效 ===== */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1 pt-[54px]">
        <button type="button" onClick={p.onBack} aria-label="返回" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-[14px] font-black">骗子酒馆 · 第 {p.round} 局</p>
        </div>
        <button type="button" aria-label={p.sound ? '关闭音效' : '开启音效'} onClick={p.onToggleSound} className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
          {p.sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}
        </button>
        {/* v4.9.119 快进：大桌 AI 回合不再干等（缩短等待 + AI 不冒话），全游戏共用一个开关 */}
        <button
          type="button"
          aria-label={p.fast ? '关闭快进' : '开启快进'}
          aria-pressed={p.fast}
          data-testid="lb-fast"
          onClick={p.onToggleFast}
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] transition active:scale-95 ${p.fast ? 'bg-[#F5C86E] shadow-[0_0_8px_rgba(245,200,110,0.9)]' : 'bg-white'}`}
        >
          <FastForward className="h-4 w-4" strokeWidth={2.4} />
        </button>
      </div>

      {/* ===== 指定牌 + 时间 ===== */}
      <div className="flex shrink-0 items-center justify-center gap-4 px-3 pt-1">
        <span className="grid h-16 w-12 rotate-[-4deg] place-items-center rounded-lg border-[2.5px] border-[#2b2620] bg-white font-serif text-[26px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.4)]">{p.claim}</span>
        <div className="flex flex-col">
          <span className="text-[10.5px] font-black text-[#2b2620]/55">本轮指定牌</span>
          <span className="text-[10.5px] font-bold text-[#A0522D]">王=万能牌</span>
        </div>
        <span className={`flex items-center gap-1 rounded-full border-2 px-3 py-1.5 text-[14px] font-black tabular-nums ${leftSec <= 10 ? 'border-[#c0392b] bg-[#F55B5B] text-white' : 'border-[#C9A96A]/70 bg-white/85'}`}>
          <Timer className={`h-3.5 w-3.5 ${leftSec <= 10 ? 'text-white' : 'text-[#A0522D]'}`} strokeWidth={2.4} />{leftSec}s
        </span>
      </div>

      {/* ===== 对手区：≤3 位 左 / 上 / 右 分列；v4.9.118 人数放开后 ≥4 位横排（可滑动） ===== */}
      {p.seats.length > 3 ? (
        <div ref={railRef} className="no-scrollbar relative mt-2.5 flex shrink-0 items-start gap-1.5 overflow-x-auto px-3 pb-1" data-testid="lb-rail">
          {p.seats.map((s) => <SeatView key={s.key} seat={s} talk={p.talks[s.key]} now={now} side="rail" />)}
        </div>
      ) : (
        <div className="relative mt-2.5 flex min-h-[120px] shrink-0 items-start justify-between px-3">
          {s1 && <SeatView seat={s1} talk={p.talks[s1.key]} now={now} side="left" />}
          {s3 && (
            <div className="absolute left-1/2 top-0 -translate-x-1/2">
              <SeatView seat={s3} talk={p.talks[s3.key]} now={now} side="top" />
            </div>
          )}
          {s2 && <SeatView seat={s2} talk={p.talks[s2.key]} now={now} side="right" />}
          {!s1 && !s2 && !s3 && <p className="w-full text-center text-[11px] font-bold text-[#2b2620]/35">（没有对手？）</p>}
        </div>
      )}

      {/* ===== 中央：打出的牌堆 + 翻牌揭晓 ===== */}
      <div className="relative mt-1 flex shrink-0 flex-col items-center">
        <div className="relative flex min-h-[104px] w-[210px] flex-col items-center justify-center rounded-[18px] border-[2.5px] border-[#2b2620] bg-[#F5E6C4]/90 px-2 py-2 shadow-[3px_3px_0_rgba(43,38,32,0.25)]">
          <span className="absolute -top-[9px] left-3 rounded-[6px] bg-[#A0522D] px-2 py-[1px] text-[9.5px] font-black text-[#F5E6C4] ring-1 ring-[#2b2620]">{p.lastName ? `${p.lastName} 打出的牌` : '打出的牌'}</span>
          {p.pileCount === 0 && <span className="text-[11px] font-bold text-[#2b2620]/40">桌面上还没有牌</span>}
          {/* 最近打出的牌（背面扇形）——v4.9.117 机主令：删掉「XX 扣的/桌面共 N 张」提示，牌堆左上角直接标「XX 打出的牌」 */}
          {p.lastPlayCount > 0 && !p.reveal && (
            <span className="flex items-center">
              {Array.from({ length: p.lastPlayCount }, (_, i) => (
                <span key={i} className="grid h-[52px] w-[36px] place-items-center rounded-lg border-2 border-[#2b2620] bg-[#A0522D] text-[13px] font-black text-[#F5C86E] shadow-[2px_2px_0_rgba(43,38,32,0.45)]" style={{ marginLeft: i === 0 ? 0 : -10, transform: `rotate(${(i - (p.lastPlayCount - 1) / 2) * 6}deg)` }}>骗</span>
              ))}
            </span>
          )}
          {/* 翻牌揭晓 */}
          {p.reveal && (
            <span className="flex flex-col items-center gap-1">
              <span className="flex items-center gap-1">
                {p.reveal.cards.map((c, i) => (
                  <span key={i} className={`grid h-[46px] w-[32px] place-items-center rounded-lg border-2 border-dashed bg-white font-serif text-[19px] font-black ${isTruth(c, p.reveal!.claim) ? 'border-[#2e7d4f] text-[#2e7d4f]' : 'border-[#c0392b] text-[#c0392b]'}`}>{cardName(c)}</span>
                ))}
              </span>
              <span className={`text-[11px] font-black ${p.reveal.lied ? 'text-[#c0392b]' : 'text-[#2e7d4f]'}`}>
                {p.reveal.lied ? '有假牌！' : '全是真牌！'}{p.reveal.loserName} 朝自己开一枪
              </span>
              <span className="text-[9.5px] font-bold text-[#2b2620]/50">{p.reveal.byName} 出的 · {p.reveal.challengerName} 质疑</span>
            </span>
          )}
        </div>
        {/* 阶段提示 */}
        {p.phase === 'playing' && (
          <p className="mt-1.5 text-center text-[11.5px] font-bold text-[#2b2620]/60">
            {p.me.isTurn ? (p.myHand.length === 0 ? '手牌空了——质疑或过' : `轮到你：扣 1-3 张牌声称都是 ${p.claim}，或质疑上一位`) : `等 ${p.seats.find((s) => s.isTurn)?.name ?? p.me.name} 行动…`}
          </p>
        )}
        {p.phase === 'roulette' && (
          <p className="mt-1.5 text-center text-[12px] font-black text-[#6C4EA0]">
            {p.me.isShooter ? (tension > 0 ? `蓄势 ${tension}……稳住呼吸` : '判错了——朝自己开一枪！') : `${p.seats.find((s) => s.isShooter)?.name ?? p.me.name} 正在朝自己开枪…`}
          </p>
        )}
      </div>

      {/* ===== 我 + 手牌 + 聊天记录（v4.9.117 机主令：聊天记录挪到我的头像下面，微信式左右分栏） ===== */}
      <div className="mt-1.5 flex min-h-0 flex-1 flex-col px-3">
        <div className="flex items-start gap-2">
          {/* 我的头像+名字+枪 */}
          <div className="relative flex w-[64px] shrink-0 flex-col items-center gap-0.5">
            {(() => {
              const t = p.talks[p.me.key];
              if (t && now - t.at < 6500) {
                return (
                  <div className="lb-bubble absolute -top-[24px] left-1/2 z-20 max-w-[140px] -translate-x-1/2 whitespace-nowrap rounded-xl rounded-bl-[3px] border-2 border-[#2b2620] bg-[#95EC69] px-2 py-1 text-[10.5px] font-black text-[#2b2620] shadow-[2px_2px_0_rgba(43,38,32,0.35)]">
                    {t.text.slice(0, 24)}
                  </div>
                );
              }
              return null;
            })()}
            {p.me.avatar ? <img src={p.me.avatar} alt="" className="h-12 w-12 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-12 w-12 place-items-center rounded-full bg-[#C6D97E] text-[16px] font-black ring-2 ring-[#2b2620]">我</span>}
            <span className="text-[10.5px] font-black">你</span>
            <span className="flex items-center gap-0.5 rounded-full bg-[#8A6BB8]/15 px-1.5 py-[1px] text-[9px] font-black text-[#6C4EA0]">
              <Crosshair className="h-2.5 w-2.5" strokeWidth={2.5} />第 {Math.min(6, p.me.gunPulls + 1)}/6 膛
            </span>
          </div>
          {/* 手牌（v4.9.117 机主令：删掉「我的牌（点选 1-3 张…）」提示） */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-1.5">
              {p.myHand.map((c, i) => {
                const sel = p.selectedIdx.includes(i);
                const truth = isTruth(c, p.claim);
                return (
                  <button
                    key={i}
                    type="button"
                    data-testid={`lb-card-${i}`}
                    disabled={!p.myTurn || p.phase !== 'playing' || p.busy}
                    onClick={() => p.onToggleCard(i)}
                    className={`grid h-[54px] w-[40px] place-items-center rounded-xl border-2 font-serif text-[20px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.4)] transition active:scale-90 disabled:opacity-50 ${sel ? 'border-[#2f6bdf] bg-[#CFE8F5] text-[#1c4d91] ring-2 ring-[#2f6bdf]/50' : truth ? 'border-[#2b2620] bg-white' : 'border-dashed border-[#c0392b]/70 bg-white text-[#c0392b]'}`}
                  >
                    {cardName(c)}
                  </button>
                );
              })}
              {p.myHand.length === 0 && <span className="py-3 text-[11px] font-bold text-[#2b2620]/45">手牌空了——质疑或过</span>}
            </div>
          </div>
        </div>
        {/* 聊天记录（我的头像下面）：v4.9.126 机主令「全部游戏信息历史记录我的信息在左面，别人的在右面」——我的靠左、其他人靠右，都带头像和名字 */}
        <div className="no-scrollbar mt-1.5 min-h-0 flex-1 overflow-y-auto rounded-xl border-2 border-[#C9A96A]/55 bg-white/75 px-2 py-1" data-testid="lb-chat-log">
          {p.chat.slice(-24).map((m) => {
            if (m.system) {
              return <p key={m.id} className="my-[3px] truncate text-center text-[10px] font-bold text-[#A0522D]/70">{m.text}</p>;
            }
            return m.me ? (
              <div key={m.id} className="my-[4px] flex items-start gap-1.5" data-testid="lb-chat-mine-row">
                {m.avatar ? <img src={m.avatar} alt="" className="h-6 w-6 shrink-0 rounded-full object-cover ring-1 ring-[#2b2620]" /> : <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#C6D97E] text-[10px] font-black ring-1 ring-[#2b2620]">我</span>}
                <span className="flex max-w-[70%] flex-col items-start">
                  <span className="text-[9px] font-bold leading-none text-[#2b2620]/40">你</span>
                  <span className="mt-[3px] rounded-xl rounded-bl-[3px] border-2 border-[#2b2620] bg-[#95EC69] px-2 py-1 text-[11px] font-bold leading-snug break-words" data-testid="lb-chat-mine">{m.text}</span>
                </span>
              </div>
            ) : (
              <div key={m.id} className="my-[4px] flex items-start justify-end gap-1.5" data-testid="lb-chat-other-row">
                <span className="flex max-w-[70%] flex-col items-end">
                  <span className="text-[9px] font-bold leading-none text-[#2b2620]/40">{m.name}</span>
                  <span className="mt-[3px] rounded-xl rounded-br-[3px] border-2 border-[#2b2620] bg-white px-2 py-1 text-[11px] font-bold leading-snug break-words" data-testid="lb-chat-other">{m.text}</span>
                </span>
                {m.avatar ? <img src={m.avatar} alt="" className="h-6 w-6 shrink-0 rounded-full object-cover ring-1 ring-[#2b2620]" /> : <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#C6D97E] text-[10px] font-black ring-1 ring-[#2b2620]">{(m.name || '友').slice(0, 1)}</span>}
              </div>
            );
          })}
          {p.chat.length === 0 && <span className="grid h-full min-h-[24px] place-items-center text-[10.5px] font-bold text-[#2b2620]/25">&nbsp;</span>}
        </div>
      </div>

      {/* ===== 操作区 ===== */}
      <div className="shrink-0 px-3 pb-[max(10px,env(safe-area-inset-bottom))] pt-1">
        {p.phase === 'roulette' && p.me.isShooter && (
          <button
            type="button"
            data-testid="lb-pull"
            disabled={tension > 0}
            onClick={() => { hapticHit(); p.onPull(); }}
            className={`w-full rounded-full border-[2.5px] border-[#2b2620] py-3 text-[15px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none ${tension > 0 ? 'bg-[#B8A6D8]/70' : 'lb-pulse bg-[#8A6BB8]'}`}
          >
            <Crosshair className="mr-1.5 inline h-4.5 w-4.5" strokeWidth={2.4} />{tension > 0 ? `蓄势 ${tension}……（第 ${Math.min(6, p.me.gunPulls + 1)}/6 膛）` : `朝自己开一枪（第 ${Math.min(6, p.me.gunPulls + 1)}/6 膛）`}
          </button>
        )}
        {p.phase === 'playing' && p.me.isTurn && (
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="lb-play"
              disabled={p.myHand.length === 0 || p.selectedIdx.length < 1 || p.busy}
              onClick={() => { hapticCard(); p.onPlay(); }}
              className="flex-[1.4] rounded-full border-[2.5px] border-[#2b2620] bg-[#F5C86E] py-2.5 text-[13.5px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-40"
            >
              出牌{p.selectedIdx.length > 0 ? ` ×${p.selectedIdx.length}` : ''}（声称都是 {p.claim}）
            </button>
            <button
              type="button"
              data-testid="lb-challenge"
              disabled={!p.canChallenge || p.busy}
              onClick={() => { hapticCard(); p.onChallenge(); }}
              className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#F55B5B] py-2.5 text-[13.5px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-40"
            >
              质疑{p.lastName ? ` ${p.lastName}` : ''}
            </button>
            {p.canPass && (
              <button type="button" data-testid="lb-pass" onClick={() => p.onPass()} className="rounded-full border-2 border-[#2b2620] bg-white px-4 py-2.5 text-[13px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-95">过</button>
            )}
          </div>
        )}
        {/* 聊天输入 */}
        <div className="mt-1.5 flex gap-1.5">
          <input value={p.chatInput} onChange={(e) => p.onChatInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && p.chatInput.trim()) p.onSendChat(); }} placeholder="牌桌聊天…" className="min-w-0 flex-1 rounded-full border-2 border-[#2b2620]/15 bg-white px-3 py-1.5 text-[12px] font-bold outline-none placeholder:text-[#2b2620]/30" />
          <button type="button" onClick={p.onSendChat} disabled={!p.chatInput.trim()} className="grid h-8 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E] transition active:scale-90 disabled:opacity-40"><Send className="h-3.5 w-3.5" strokeWidth={2.4} /></button>
        </div>
      </div>
    </div>
  );
}

// ===================== 主 App =====================

export default function LiarBarApp() {
  const closeApp = useUI((s) => s.closeApp);
  const profile = useSettings((s) => s.profile);
  const [phase, setPhase] = useState<'setup' | 'play'>('setup');
  const [candidates, setCandidates] = useState<ContactRecord[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState('');
  // v4.9.118 匹配陌生人人数（含我；联机匹配 + 单机补陌生人 AI 共用，按游戏记在本地）
  const [matchSize, setMatchSize] = useMatchSize('liarbar');
  // before=点匹配时 store 里的房间 id：浮层只在「房间 id 变了」（匹配成局落地）时才关
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number; size: number; before: string | null } | null>(null);
  // v4.9.119 快进（全游戏共用，localStorage game-fast）
  const [fast, setFast] = useState(false);
  useEffect(() => { setFast(readGameAiFast()); }, []);
  const lbToggleFast = useCallback(() => {
    setFast((v) => { const n = !v; writeGameAiFast(n); return n; });
  }, []);
  const aiReady = useMemo(() => soupAiReady(), [phase]);
  const gate = useCallback(() => gameSoundAllOn() && sound, [sound]);

  useEffect(() => { setSound(localStorage.getItem('lb-sound') !== '0'); }, []);
  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(''), 1900); }, []);

  useEffect(() => {
    if (phase !== 'setup') return;
    void (async () => {
      try {
        const all = await listContacts();
        setCandidates(all.filter((c) => c.kind === 'char').slice(0, 12));
      } catch { /* 空 */ }
    })();
  }, [phase]);

  const personaPromptOf = useCallback((p: { contact?: ContactRecord }): string => {
    if (!p.contact) return '';
    try {
      return buildPersonaSystemPrompt(p.contact, { userName: profile.name || null, ownerName: null, channel: '骗子酒馆', extraRules: ['正在玩骗子酒馆（指定牌/扣牌/质疑/左轮），发言贴合牌局'] });
    } catch { return ''; }
  }, [profile.name]);

  /** AI 按人设冒一句话（机主令 v4.9.115「删罐头：根据人设记忆上下文和内容来说话」）——
   *  只走 LLM 人设提示词；LLM 挂了/没配 API 返回空串＝沉默，不再播罐头台词 */
  const aiSay = useCallback(async (p: { me?: boolean; name: string; avatar?: string | null; contact?: ContactRecord }, event: string): Promise<string> => {
    // v4.9.126 机主令「AI 说话开关」：设置里关掉 → 酒馆 AI 不冒话（开局/质疑/出局/回应机主全静）
    if (!gameAiTalkOn()) return '';
    if (aiReady && p.contact) {
      try {
        const out = await callSoupLlm([
          { role: 'system', content: personaPromptOf(p) + `\n\n你们在玩骗子酒馆（每人5张牌/指定牌JQK/王万能/扣1-3张/质疑翻牌开左轮）。牌局事件：${event}。以你的口吻说一句 16 字内的短话（吹牛/嘴硬/嘲讽/感慨都行），只输出这句话。` },
          { role: 'user', content: '说话' },
        ]);
        if (out && out.trim()) return out.trim().slice(0, 24);
      } catch { /* 沉默 */ }
    }
    return '';
  }, [aiReady, personaPromptOf]);

  // ================= 联机对战 =================
  const gameRoom = useOnline((s) => s.gameRoom);
  const [roomBusy, setRoomBusy] = useState(false);
  const [inviteSheet, setInviteSheet] = useState(false);
  const [aiSheet, setAiSheet] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [selectedIdx, setSelectedIdx] = useState<number[]>([]);
  const [talks, setTalks] = useState<Record<string, LbTalk>>({});
  const lbRoom = gameRoom?.kind === 'liarbar' ? gameRoom : null;
  // 匹配成局（SSE 'matched' 落地 store）→ 关浮层
  useEffect(() => { if (matchState && gameRoom?.id && gameRoom.id !== matchState.before) setMatchState(null); }, [gameRoom?.id, matchState]);
  const lb = (lbRoom?.lb ?? null) as NonNullable<GameRoomView['lb']> | null;
  const lbChatRaw = useOnline((s) => (lbRoom ? s.msgs[`k:${lbRoom.id}`] ?? null : null));
  const lbChat = lbChatRaw ?? [];
  // v4.9.117 机主令「时间变成倒数」：60 秒出牌 / 16 秒开枪（服务端 LB_PHASE_SECONDS 权威口径）
  const lbDeadline = lbRoom?.status === 'playing' && lb
    ? lb.phaseAt + (LB_PHASE_SECONDS[lb.phase] ?? 60) * 1000
    : 0;

  // 聊天消息 → 气泡 + 聊天记录
  const lbChatSeenRef = useRef(new Set<string>());
  useEffect(() => {
    if (!lbRoom) return;
    for (const m of lbChat.slice(-8)) {
      if (lbChatSeenRef.current.has(m.id)) continue;
      lbChatSeenRef.current.add(m.id);
      if (m.senderKind === 'ai' && m.senderId) {
        setTalks((t) => ({ ...t, [m.senderId]: { name: m.senderName, text: m.content, at: Date.now() } }));
      }
    }
  }, [lbRoom, lbChat]);

  // v4.9.115 断线自愈：15s 轻量轮询兜底 + 回到页面（切后台回来/断网恢复）立刻拉权威房态
  // ——原来全靠 SSE，断线重连后要等下一次动作才刷新
  const lbResyncRef = useRef(false);
  useEffect(() => {
    if (!lbRoom || lbRoom.status !== 'playing') return;
    const resync = (): void => {
      if (lbResyncRef.current) return;
      lbResyncRef.current = true;
      void onlineApi.game()
        .then((r) => { if (r.room?.id === lbRoom.id) useOnline.getState().setGameRoom(r.room); })
        .catch(() => undefined)
        .finally(() => { lbResyncRef.current = false; });
    };
    const iv = window.setInterval(resync, 15_000);
    const onVis = (): void => { if (document.visibilityState === 'visible') resync(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', onVis); };
  }, [lbRoom?.id, lbRoom?.status]);

  // 房间回合切换时清空我的选牌
  const roomRoundKey = lbRoom ? `${lbRoom.id}-${lb?.round ?? 0}-${lb?.turnSeq ?? 0}` : '';
  useEffect(() => { setSelectedIdx([]); }, [roomRoundKey]);

  const lbRoomAction = useCallback(async (act: string, payload: Record<string, unknown> = {}) => {
    if (!lbRoom || roomBusy) return;
    setRoomBusy(true);
    try {
      const r = (await onlineApi.gameCall(act, { roomId: lbRoom.id, ...payload })) as { room?: GameRoomView };
      if (r?.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '操作失败');
    } finally {
      setRoomBusy(false);
    }
  }, [lbRoom, roomBusy, showToast]);

  const lbCreateRoom = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try {
      const r = await onlineApi.gameCreate('liarbar');
      if (r.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '建房失败');
    } finally {
      setRoomBusy(false);
    }
  }, [roomBusy, showToast]);

  /** v4.9.118 匹配陌生人：按所选人数 matchSize 入队（同人数的玩家才成一桌；15s 凑不满按人数补 AI） */
  const lbMatch = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try {
      const r = await onlineApi.gameMatch('liarbar', matchSize);
      if (r.room) { useOnline.getState().setGameRoom(r.room); showToast('匹配成功，开桌！'); }
      else setMatchState({ open: true, players: r.players ?? 1, at: Date.now(), size: r.size ?? matchSize, before: useOnline.getState().gameRoom?.id ?? null });
    } catch (e) {
      showToast((e as Error).message || '匹配失败');
    } finally {
      setRoomBusy(false);
    }
  }, [roomBusy, showToast, matchSize]);
  const lbCancelMatch = useCallback(async () => {
    await onlineApi.gameCancelMatch('liarbar').catch(() => undefined);
    setMatchState(null);
  }, []);

  // AI 归属代跑（出牌/质疑/过/开枪）+ 看门狗
  const lbAiRanRef = useRef('');
  const lbWatchdogRef = useRef('');
  useEffect(() => {
    if (!lbRoom || lbRoom.status !== 'playing' || !lb) return;
    const myAi = lbRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    const myMember = lbRoom.members.find((m) => m.isMe);

    if (myAi.length > 0) {
      const actorId = lb.phase === 'roulette' ? lb.rouletteLoserRowId : lb.turnRowId;
      const ai = myAi.find((a) => a.id === actorId);
      const key = `${lbRoom.id}:${lb.turnSeq}`;
      if (ai && lbAiRanRef.current !== key) {
        lbAiRanRef.current = key;
        const member: GameAiMemberLite = { id: ai.id, name: ai.name, localCharId: ai.localCharId, snapshot: ai.snapshot };
        const hand = (): Array<'J' | 'Q' | 'K' | 'R'> => (lbRoom.lbMyAiHands?.[ai.id] ?? []) as Array<'J' | 'Q' | 'K' | 'R'>;
        void (async () => {
          await aiWait(1000 + Math.random() * 900);
          if (lb.phase === 'playing' && lb.turnRowId === ai.id) {
            const h = hand();
            let decision = h.length === 0 ? 'pass' : await gameLbDecide(member, { hand: h, claim: lb.claim, pileCount: lb.pileCount, lastName: lb.lastName, lastPlayCount: lb.lastPlayCount }).catch(() => null);
            if (!decision) {
              // 启发式兜底：手空五五开质疑/过；手不空按桌面压力质疑、否则出牌
              if (h.length === 0) decision = Math.random() < 0.5 ? 'challenge' : 'pass';
              else {
                const p = Math.min(0.55, 0.2 + lb.pileCount * 0.03 + lb.lastPlayCount * 0.06);
                decision = (lb.lastRowId && Math.random() < p) ? 'challenge' : 'play';
              }
            }
            if (decision === 'challenge' && lb.lastRowId) {
              void onlineApi.gameLbChallenge(lbRoom.id, ai.id).catch(() => undefined);
            } else if (decision === 'pass' && h.length === 0) {
              void onlineApi.gameLbPass(lbRoom.id, ai.id).catch(() => undefined);
            } else {
              let cards = await gameLbPlayCards(member, { hand: h, claim: lb.claim, pileCount: lb.pileCount }).catch(() => null);
              if (!cards) {
                const truth = h.filter((c) => isTruth(c, lb.claim));
                cards = truth.length > 0 ? truth.slice(0, 1 + randInt(Math.min(3, truth.length))) : [h[randInt(h.length)]];
              }
              void onlineApi.gameLbPlay(lbRoom.id, ai.id, cards).catch(() => undefined);
            }
          } else if (lb.phase === 'roulette' && lb.rouletteLoserRowId === ai.id) {
            // v4.9.114 蓄势演完再扣（3 秒心跳 + 停顿）——戏剧感
            await sleep(gameAiFast() ? 600 : 3300 + Math.random() * 1000);
            void onlineApi.gameLbPull(lbRoom.id, ai.id).catch(() => undefined);
          }
        })();
      }
    }

    // 看门狗（谁的浏览器先到点谁点；服务端权威 phaseAt 校验）
    const limit = LB_PHASE_SECONDS[lb.phase] ?? 60;
    const leftMs = lb.phaseAt + limit * 1000 - Date.now();
    const wKey = `${lbRoom.id}:${lb.turnSeq}`;
    if (leftMs <= 0 && lbWatchdogRef.current !== wKey) {
      lbWatchdogRef.current = wKey;
      void onlineApi.gameLbTimeup(lbRoom.id).catch(() => undefined);
    }
    void myMember;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lbRoom, lb]);

  // 翻牌/中弹事件 → 我的 AI 按人设冒话（气泡 + 聊天记录）
  const lbAiTalkRef = useRef('');
  useEffect(() => {
    if (!lbRoom || lbRoom.status !== 'playing' || !lb) return;
    const myAi = lbRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    if (myAi.length === 0) return;
    const evKey = lb.reveal ? `r:${lb.reveal.at}` : lb.rouletteLoserRowId ? `s:${lb.rouletteLoserRowId}:${lb.turnSeq}` : '';
    if (!evKey || lbAiTalkRef.current === evKey) return;
    lbAiTalkRef.current = evKey;
    const nameOf = new Map(lbRoom.members.map((m) => [m.id, m.name]));
    const involved = lb.reveal
      ? myAi.find((a) => a.id === lb.reveal?.byRowId || a.id === lb.reveal?.challengerRowId || a.id === lb.reveal?.loserRowId)
      : myAi.find((a) => a.id === lb.rouletteLoserRowId);
    if (!involved || Math.random() > 0.75) return;
    const member: GameAiMemberLite = { id: involved.id, name: involved.name, localCharId: involved.localCharId, snapshot: involved.snapshot };
    const ctx = lb.reveal
      ? `${nameOf.get(lb.reveal.byRowId) ?? ''} 扣的牌被 ${nameOf.get(lb.reveal.challengerRowId) ?? ''} 质疑翻开：${lb.reveal.cards.map(cardName).join(' ')}（指定牌 ${lb.reveal.claim}）——${lb.reveal.lied ? '有假牌' : '全是真牌'}，${nameOf.get(lb.reveal.loserRowId) ?? ''} 要朝自己开一枪`
      : `${nameOf.get(lb.rouletteLoserRowId) ?? ''} 正要朝自己开枪`;
    void (async () => {
      const segs = await gameAiChatReply(member, {
        gameName: '骗子酒馆',
        gameContext: ctx,
        history: lbChat.slice(-16).map((m) => ({ name: m.senderName || '牌友', text: m.content, from: (m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system') as 'ai' | 'user' | 'system' })),
        trigger: { name: '系统', text: ctx, from: 'system' },
        roster: lbRoom.members.map((m) => `${m.name}（${m.kind === 'ai' ? 'AI牌友' : '真人'}）`).join('、'),
      }, { replyCount: 1 }).catch(() => [] as string[]);
      if (segs.length > 0) {
        const res = await onlineApi.gameChatSendAi(lbRoom.id, involved.id, 'text', segs[0].slice(0, 40)).catch(() => null);
        if (res) useOnline.getState().appendMsg(res.message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lbRoom, lb]);

  // 联机结束记档（一次性）
  const lbOnlineRecordedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!lbRoom || lbRoom.status !== 'ended') return;
    if (lbOnlineRecordedRef.current === lbRoom.id) return;
    lbOnlineRecordedRef.current = lbRoom.id;
    try {
      const result = (lbRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number; made?: number; caught?: number; firedTotal?: number }> };
      const myMember = lbRoom.members.find((m) => m.isMe);
      const mine = result.ranking?.find((x) => myMember && x.memberId === myMember.id);
      recordGameResult({
        kind: 'liarbar',
        rank: mine?.rank ?? 2,
        total: lbRoom.members.length,
        delta: (mine?.rank ?? 2) === 1 ? 10 + lbRoom.members.length * 3 : 2,
        outcome: mine?.rank === 1 ? 'win' : 'loss',
        players: lbRoom.members.filter((m) => !m.isMe).map((m) => ({ name: m.name, avatar: m.avatar || undefined })),
        note: `联机 · 第 ${mine?.rank ?? '?'} 名 · 中弹 ${mine?.firedTotal ?? 0} · 验牌 ${mine?.caught ?? 0}/${mine?.made ?? 0}`,
      });
    } catch { /* 记档不影响结算 */ }
  }, [lbRoom]);

  // ================= 联机房·等待大厅 =================
  if (lbRoom && lbRoom.status === 'waiting') {
    const seats = [...lbRoom.members].sort((a, b) => a.seat - b.seat);
    const iAmHost = lbRoom.hostUserId === (useOnline.getState().me?.userId ?? '');
    const canAdd = seats.length < matchSizeMax('liarbar');
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: lbRoom.id }).catch(() => undefined); }} aria-label="退出联机房" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">骗子酒馆 · 联机房</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55">2-{matchSizeMax('liarbar')} 人桌 · 孤家寡人自动补 AI</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70"><Skull className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} /></span>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          <div className="mt-2 flex flex-col gap-2">
            {seats.map((m) => (
              <div key={m.id} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/70 bg-white/85 px-4 py-3">
                {m.avatar ? <img src={m.avatar} alt="" className="h-10 w-10 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-[#C6D97E] text-[14px] font-black ring-2 ring-[#2b2620]">{(m.name || '友').slice(0, 1)}</span>}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-black">{m.name}{m.isMe ? '（我）' : ''}</p>
                  <p className="text-[10px] font-bold text-[#2b2620]/45">{m.kind === 'ai' ? 'AI 牌友 · 按人设耍诈' : '同桌'}</p>
                </div>
                {m.userId === lbRoom.hostUserId && <span className="rounded-full bg-[#F5C86E] px-2 py-0.5 text-[10px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">房主</span>}
                {m.kind === 'ai' && iAmHost && (
                  <button type="button" onClick={() => { void lbRoomAction('removeMember', { memberRowId: m.id }); }} className="rounded-full border-2 border-[#2b2620]/20 px-2 py-0.5 text-[10px] font-black text-[#2b2620]/50 active:scale-95">请离桌</button>
                )}
              </div>
            ))}
          </div>
          <div className="relative mt-4 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 pb-3 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">玩法 · 四步看懂</span>
            <ol className="mt-1 flex flex-col gap-1 text-[12px] font-bold leading-relaxed text-[#4A4234]">
              <li>[一] 拿牌：每人 5 张，看清本轮指定牌（J/Q/K 随机；王=万能）</li>
              <li>[二] 扣牌：轮到你，扣着打 1-3 张，声称都是指定牌</li>
              <li>[三] 质疑：不信你的人可以喊质疑翻牌</li>
              <li>[四] 验牌：有假牌→出牌者自射一枪；全真牌→质疑者自射一枪</li>
              <li>左轮 6 膛 1 弹，没中弹继续、中弹才出局，活到最后赢</li>
            </ol>
          </div>
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => setInviteSheet(true)} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[13px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-[0.97]">
              <Send className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />邀请好友
            </button>
            <button type="button" disabled={!iAmHost || !canAdd || roomBusy} onClick={() => setAiSheet(true)} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[13px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-[0.97] disabled:opacity-40">
              <Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />拉 AI 牌友
            </button>
          </div>
          {iAmHost ? (
            <button type="button" data-testid="lb-online-start" disabled={roomBusy} onClick={() => { hapticCard(); void onlineApi.gameStart(lbRoom.id, matchSize).then((r) => { if (r.room) useOnline.getState().setGameRoom(r.room); }).catch((e: Error) => showToast(e.message || '开局失败')); }} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
              <Swords className="mr-1.5 inline h-4 w-4" strokeWidth={2.3} />开始对局（{seats.length} 人在桌{seats.length < matchSize ? ` · 补到 ${matchSize} 人桌` : ''}）
            </button>
          ) : (
            <p className="mt-3 text-center text-[12px] font-bold text-[#2b2620]/50">等房主开局…</p>
          )}
          {toast && <Toast text={toast} />}
        </div>
        {/* 好友邀请列表 */}
        {inviteSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setInviteSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4" onClick={(e) => e.stopPropagation()}>
              <p className="text-center text-[14px] font-black">邀请好友进房</p>
              <div className="mt-3 flex flex-col gap-2">
                {(useOnline.getState().friends ?? []).map((f) => (
                  <button key={f.userId} type="button" onClick={() => { void onlineApi.gameInvite(lbRoom.id, f.userId).then(() => showToast(`已邀请 ${f.nickname || '好友'}`)).catch(() => showToast('邀请失败')); setInviteSheet(false); }} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/85 px-4 py-2.5 text-left transition active:scale-[0.98]">
                    {f.avatar ? <img src={f.avatar} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black ring-2 ring-[#2b2620]">{(f.nickname || '友').slice(0, 1)}</span>}
                    <span className="flex-1 truncate text-[13.5px] font-black">{f.nickname || f.userId.slice(-6)}</span>
                    <Send className="h-4 w-4 text-[#C88A18]" strokeWidth={2.3} />
                  </button>
                ))}
                {(useOnline.getState().friends ?? []).length === 0 && <p className="py-6 text-center text-[12px] font-bold text-[#2b2620]/45">还没有联机好友——去联机大厅加好友后再来</p>}
              </div>
            </div>
          </div>
        )}
        {/* AI 牌友 */}
        {aiSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setAiSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4" onClick={(e) => e.stopPropagation()}>
              <p className="text-center text-[14px] font-black">拉 AI 牌友上桌（按人设耍诈）</p>
              <div className="mt-3 flex flex-col gap-2">
                {candidates.map((c) => (
                  <button key={c.id} type="button" disabled={roomBusy} onClick={() => {
                    hapticCard();
                    void onlineApi.gameAddAi(lbRoom.id, {
                      name: displayNameOf(c, 'wx') || c.name,
                      avatar: avatarFor(c, 'wx'),
                      persona: c.persona, background: c.background, expressStyle: c.expressStyle,
                      customRules: c.customRules, relation: c.relation, occupation: c.occupation,
                      gender: c.gender, age: c.age, region: c.region, nickname: c.nickname,
                      localCharId: c.id,
                    }).then(() => showToast('AI 牌友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
                    setAiSheet(false);
                  }} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/85 px-4 py-2.5 text-left transition active:scale-[0.98]">
                    {avatarFor(c, 'wx') ? <img src={avatarFor(c, 'wx') ?? ''} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black ring-2 ring-[#2b2620]">{(c.name || '友').slice(0, 1)}</span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-black">{displayNameOf(c, 'wx') || c.name}</span>
                      <span className="block truncate text-[10.5px] font-bold text-[#2b2620]/45">{c.persona?.slice(0, 26) ?? ''}</span>
                    </span>
                    <span className="rounded-full bg-[#F5C86E] px-2.5 py-1 text-[11px] font-black text-[#5b4212]">上桌</span>
                  </button>
                ))}
                {candidates.length === 0 && (
                  <button type="button" onClick={() => {
                    void onlineApi.gameAddAi(lbRoom.id, { name: STRANGER_POOL[randInt(STRANGER_POOL.length)].name, persona: STRANGER_POOL[0].persona }).then(() => showToast('陌生人牌友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
                    setAiSheet(false);
                  }} className="mt-1 w-full rounded-2xl border-2 border-dashed border-[#C9A96A] bg-white/70 py-3 text-[13px] font-black">
                    没有联系人角色——拉一位陌生人牌友上桌
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ================= 联机房·对局（新布局） =================
  if (lbRoom && lbRoom.status === 'playing' && lb) {
    const members = [...lbRoom.members].sort((a, b) => a.seat - b.seat);
    const myMember = members.find((m) => m.isMe) ?? null;
    const outIds = new Set(lb.out);
    const seatOf = (m: { id: string; name: string; avatar: string; isMe: boolean; kind: string }): LbSeat => ({
      key: m.id, name: m.isMe ? '你' : m.name, avatar: m.avatar || null, isMe: m.isMe, isAi: m.kind === 'ai',
      handLen: lb.handLens[m.id] ?? 0, out: outIds.has(m.id),
      gunPulls: lb.guns[m.id]?.pulls ?? 0, firedTotal: lb.guns[m.id]?.firedTotal ?? 0,
      isTurn: lb.phase === 'playing' && lb.turnRowId === m.id,
      isShooter: lb.phase === 'roulette' && lb.rouletteLoserRowId === m.id,
    });
    const oppSeats = members.filter((m) => !m.isMe).map(seatOf);
    const meSeat = myMember ? seatOf(myMember) : { key: 'me', name: '你', avatar: profile.avatar, isMe: true, isAi: false, handLen: 0, out: false, gunPulls: 0, firedTotal: 0, isTurn: false, isShooter: false } as LbSeat;
    const myHand = (lbRoom.lbMyHand ?? []) as LbCard[];
    const avatarById = new Map(members.map((m) => [m.id, m.avatar]));
    const chatLines: LbChatLine[] = lbChat.map((m) => ({
      id: m.id, name: m.senderName || '牌友', text: m.content,
      system: m.kind === 'system' || m.senderKind === 'system',
      me: m.senderId === myMember?.id,
      avatar: m.senderId ? avatarById.get(m.senderId) ?? null : null,
    }));
    return (
      <LbTable
        round={lb.round}
        claim={lb.claim}
        deadlineMs={lbDeadline}
        phase={lb.phase}
        seats={oppSeats}
        me={meSeat}
        pileCount={lb.pileCount}
        lastPlayCount={lb.lastPlayCount}
        lastName={lb.lastName}
        reveal={lb.reveal ? { cards: lb.reveal.cards as LbCard[], claim: lb.reveal.claim, lied: lb.reveal.lied, byName: members.find((m) => m.id === lb.reveal!.byRowId)?.name ?? '', challengerName: members.find((m) => m.id === lb.reveal!.challengerRowId)?.name ?? '', loserName: members.find((m) => m.id === lb.reveal!.loserRowId)?.name ?? '' } : null}
        myHand={myHand}
        selectedIdx={selectedIdx}
        myTurn={!!myMember && lb.phase === 'playing' && lb.turnRowId === myMember.id && !outIds.has(myMember.id)}
        canChallenge={!!myMember && lb.lastRowId !== '' && lb.lastRowId !== myMember.id}
        canPass={myHand.length === 0}
        onToggleCard={(i) => setSelectedIdx((v) => (v.includes(i) ? v.filter((x) => x !== i) : v.length >= 3 ? v : [...v, i]))}
        onPlay={() => { const cards = selectedIdx.map((i) => myHand[i]).filter(Boolean); if (cards.length >= 1) { setSelectedIdx([]); void lbRoomAction('lbPlay', { cards, memberRowId: myMember?.id }); } }}
        onChallenge={() => { setSelectedIdx([]); void lbRoomAction('lbChallenge', { memberRowId: myMember?.id }); }}
        onPass={() => void lbRoomAction('lbPass', { memberRowId: myMember?.id })}
        onPull={() => void lbRoomAction('lbPull', { memberRowId: myMember?.id })}
        talks={talks}
        chat={chatLines}
        chatInput={chatInput}
        onChatInput={setChatInput}
        onSendChat={() => { if (!chatInput.trim() || !myMember) return; void onlineApi.gameChatSend(lbRoom.id, 'text', chatInput.trim().slice(0, 60)).then((r) => { useOnline.getState().appendMsg(r.message); setTalks((t) => ({ ...t, [myMember.id]: { name: '你', text: chatInput.trim().slice(0, 24), at: Date.now() } })); setChatInput(''); }).catch(() => undefined); }}
        sound={sound}
        onToggleSound={() => { const v = !sound; setSound(v); try { localStorage.setItem('lb-sound', v ? '1' : '0'); } catch { /* 忽略 */ } }}
        fast={fast}
        onToggleFast={lbToggleFast}
        onBack={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: lbRoom.id }).catch(() => undefined); }}
        busy={roomBusy}
        tensionKey={lb.reveal?.at ?? lb.turnSeq}
      />
    );
  }

  // ================= 联机房·结算 =================
  if (lbRoom && lbRoom.status === 'ended') {
    const result = (lbRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number; made?: number; caught?: number; firedTotal?: number }>; winnerName?: string };
    const myMember = lbRoom.members.find((m) => m.isMe);
    const myRank = result.ranking?.find((x) => myMember && x.memberId === myMember.id)?.rank ?? 0;
    return (
      <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
        <ConfettiBurst burst={myRank === 1 ? 1 : 0} />
        <div className="wc-in w-full max-w-[360px]">
          <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E]"><BookOpen className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} /></span>
            <div>
              <p className="text-[16px] font-black">{myRank === 1 ? '你活到了最后！' : '酒馆落幕'}</p>
              <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50">最后活着：{result.winnerName || '?'}</p>
            </div>
          </div>
          <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-[#F5E6C4] p-3.5 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
            <p className="text-[12px] font-black text-[#5b4212]">名次</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {(result.ranking ?? []).map((r) => (
                <div key={r.memberId} className="flex items-center justify-between rounded-xl bg-white/85 px-3 py-2" data-testid="lb-online-rank-row">
                  <span className="text-[13.5px] font-black">{r.rank}. {r.name}{myMember && r.memberId === myMember.id ? '（我）' : ''}</span>
                  <span className="text-[10.5px] font-black text-[#A0522D]">中弹 {r.firedTotal ?? 0} · 验牌 {r.caught ?? 0}/{r.made ?? 0}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => { hapticCard(); void lbRoomAction('restart'); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
              <RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局
            </button>
            <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: lbRoom.id }).catch(() => undefined); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">退出</button>
          </div>
        </div>
        {toast && <Toast text={toast} />}
      </div>
    );
  }

  // ================= 单机 =================
  interface Player {
    idx: number;
    me: boolean;
    name: string;
    avatar: string | null;
    contact?: ContactRecord;
  }
  void (0 as unknown as Player);

  // ---- 单机状态（局部组件 LocalGame 内部管理） ----
  return <LocalGame
    phase={phase}
    setPhase={setPhase}
    candidates={candidates}
    picked={picked}
    setPicked={setPicked}
    profile={profile}
    aiReady={aiReady}
    aiSay={aiSay}
    personaPromptOf={personaPromptOf}
    gate={gate}
    showToast={showToast}
    toast={toast}
    sound={sound}
    setSound={setSound}
    closeApp={closeApp}
    onCreateRoom={() => { hapticCard(); void lbCreateRoom(); }}
    onMatch={() => { hapticCard(); void lbMatch(); }}
    roomBusy={roomBusy}
    matchSize={matchSize}
    onMatchSize={setMatchSize}
    fast={fast}
    onToggleFast={lbToggleFast}
    overlay={matchState?.open ? (
      <GameMatchOverlay
        gameName="骗子酒馆"
        players={matchState.players}
        startedAt={matchState.at}
        target={matchState.size}
        kind="liarbar"
        myAvatar={profile.avatar || undefined}
        myName={profile.name || undefined}
        onCancel={() => void lbCancelMatch()}
      />
    ) : null}
  />;
}

// ===================== 单机对局（新规则） =====================

interface LocalGameProps {
  phase: 'setup' | 'play';
  setPhase: (p: 'setup' | 'play') => void;
  candidates: ContactRecord[];
  picked: string[];
  setPicked: (v: string[]) => void;
  profile: { name?: string | null; avatar?: string | null };
  aiReady: boolean;
  aiSay: (p: { me?: boolean; name: string; avatar?: string | null; contact?: ContactRecord }, event: string) => Promise<string>;
  personaPromptOf: (p: { contact?: ContactRecord }) => string;
  gate: () => boolean;
  showToast: (m: string) => void;
  toast: string;
  sound: boolean;
  setSound: (v: boolean) => void;
  closeApp: () => void;
  onCreateRoom: () => void;
  onMatch: () => void;
  roomBusy: boolean;
  /** v4.9.118 匹配陌生人人数（含我）：联机匹配 + 单机补陌生人 AI 共用 */
  matchSize: number;
  onMatchSize: (n: number) => void;
  /** v4.9.119 快进（全游戏共用开关）：AI 回合等待缩短 + AI 不冒话 */
  fast: boolean;
  onToggleFast: () => void;
  /** 覆盖层（匹配等待浮层），渲染在开局页根节点里 */
  overlay?: React.ReactNode;
}

function LocalGame(p: LocalGameProps) {
  const { phase, setPhase, candidates, picked, setPicked, profile, aiReady, aiSay, personaPromptOf, gate, showToast, toast, sound, setSound, closeApp, onCreateRoom, onMatch, roomBusy, matchSize, onMatchSize, fast, onToggleFast, overlay } = p;
  const maxOpponents = matchSizeMax('liarbar') - 1;
  const [players, setPlayers] = useState<Array<{ idx: number; me: boolean; name: string; avatar: string | null; contact?: ContactRecord }>>([]);
  const [claim, setClaim] = useState<LbCard>('J');
  const [round, setRound] = useState(1);
  const [hands, setHands] = useState<LbCard[][]>([]);
  const [guns, setGuns] = useState<Array<{ bullet: number; chamber: number; pulls: number; firedTotal: number }>>([]);
  const [outSet, setOutSet] = useState<number[]>([]);
  const [turn, setTurn] = useState(0);
  const [lastIdx, setLastIdx] = useState<number | null>(null);
  const [lastCards, setLastCards] = useState<LbCard[] | null>(null);
  const [lastPlayCount, setLastPlayCount] = useState(0);
  const [pileCount, setPileCount] = useState(0);
  const [passes, setPasses] = useState(0);
  const [stage, setStage] = useState<'playing' | 'roulette'>('playing');
  const [shooterIdx, setShooterIdx] = useState<number | null>(null);
  const [reveal, setReveal] = useState<{ cards: LbCard[]; claim: LbCard; lied: boolean; byIdx: number; challengerIdx: number; loserIdx: number } | null>(null);
  const [end, setEnd] = useState<{ winner: string; win: boolean } | null>(null);
  const [burst, setBurst] = useState(0);
  const [talks, setTalks] = useState<Record<number, LbTalk>>({});
  const [chat, setChat] = useState<LbChatLine[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [selectedIdx, setSelectedIdx] = useState<number[]>([]);
  // v4.9.117 机主令「时间变成倒数，60 秒，时间到了不出系统替你打一张牌」：
  // 我的环节截止时刻（playing 60s / roulette 16s）；0=不在我的环节
  const [turnDeadline, setTurnDeadline] = useState(0);
  const busyRef = useRef(false);
  const gameRef = useRef({ hands, guns, outSet, turn, lastIdx, lastCards, pileCount, passes, stage, shooterIdx, claim, round });
  gameRef.current = { hands, guns, outSet, turn, lastIdx, lastCards, pileCount, passes, stage, shooterIdx, claim, round };

  // 我的环节计时：出牌 60 秒 / 开枪 16 秒（轮到我/开枪人是我时武装，其余清零）
  useEffect(() => {
    if (phase !== 'play' || end) { setTurnDeadline(0); return; }
    const g = gameRef.current;
    const myPlaying = stage === 'playing' && players[turn]?.me === true && !g.outSet.includes(0);
    const myRoulette = stage === 'roulette' && shooterIdx === 0;
    if (myPlaying || myRoulette) setTurnDeadline(Date.now() + (myPlaying ? 60 : 16) * 1000);
    else setTurnDeadline(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, stage, turn, shooterIdx, end, players, round, reveal]);

  // 超时看门狗：时间到不出 → 系统替你打一张牌（真牌优先）；手空 → 替你过；开枪拖满 → 替你扣扳机
  useEffect(() => {
    if (phase !== 'play' || !turnDeadline || end) return;
    const iv = window.setInterval(() => {
      if (Date.now() < turnDeadline - 250) return;
      window.clearInterval(iv);
      const g = gameRef.current;
      if (stage === 'playing' && players[turn]?.me === true && !g.outSet.includes(0)) {
        const hand = g.hands[0] ?? [];
        if (hand.length > 0) {
          const truth = hand.filter((c) => isTruth(c, g.claim));
          const card = truth[0] ?? hand[0];
          const nh = [...hand];
          nh.splice(nh.indexOf(card), 1);
          setHands((hs) => hs.map((h, x) => (x === 0 ? nh : h)));
          setLastIdx(0);
          setLastCards([card]);
          setLastPlayCount(1);
          setPileCount((v) => v + 1);
          setPasses(0);
          setReveal(null);
          setSelectedIdx([]);
          sndWcFlip(gate);
          hapticCard();
          setChat((c) => [...c, { id: `t${Date.now()}`, name: '系统', text: '时间到——系统替你打出了一张牌', system: true }]);
          setTurn(nextAlive(0));
        } else {
          setChat((c) => [...c, { id: `t${Date.now()}`, name: '系统', text: '时间到——系统替你过了', system: true }]);
          myPass();
        }
      } else if (stage === 'roulette' && shooterIdx === 0) {
        setChat((c) => [...c, { id: `t${Date.now()}`, name: '系统', text: '时间到——系统替你扣了扳机', system: true }]);
        void pressTrigger(0);
      }
      setTurnDeadline(0);
    }, 500);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnDeadline, phase, stage, turn, shooterIdx, end]);

  const aliveArr = useCallback((): number[] => {
    const g = gameRef.current;
    return players.map((_, i) => i).filter((i) => !g.outSet.includes(i));
  }, [players]);
  const nextAlive = useCallback((from: number): number => {
    const alive = aliveArr();
    if (alive.length === 0) return from;
    const idx = alive.indexOf(from);
    return alive[(idx + 1) % alive.length];
  }, [aliveArr]);

  /** 开局：matchStrangers=按所选人数 size 补陌生人 AI 到 size 人桌（含我；挑好的 AI 牌友优先上桌，
   *  先用酒馆专属 3 位路人，不够再从通用路人池补——v4.9.118 人数放开后 12 人桌也补得齐）。
   * v4.9.126 机主令「单机『再来一局』会缩桌」：记住这一桌是怎么凑的（人数 + 补进来的路人），再来一局原桌重开 */
  const lastTableRef = useRef<{ size: number; names: string[]; strangers: StrangerProfile[] } | null>(null);
  const startGame = useCallback((matchStrangers: boolean, size = matchSize, reuse = false) => {
    const aiPlayers = picked
      .map((cid) => candidates.find((c) => c.id === cid))
      .filter((c): c is ContactRecord => !!c)
      .map((c, i) => ({ idx: i + 1, me: false, name: displayNameOf(c, 'wx') || c.name, avatar: avatarFor(c, 'wx'), contact: c }));
    if (matchStrangers) {
      // v4.9.119：先抽酒馆主题池（酒馆客 8 位）再回落通用池（16 位）——12 人桌也不出编号名
      const want = Math.max(1, Math.min(matchSizeMax('liarbar'), Math.round(size) || matchSize) - 1);
      const names = aiPlayers.map((x) => x.name);
      const prev = reuse ? lastTableRef.current : null;
      const strangers = prev && prev.size === size && prev.names.every((n) => names.includes(n)) ? prev.strangers : pickStrangersFor('liarbar', want - aiPlayers.length, names);
      lastTableRef.current = { size, names, strangers };
      for (const st of strangers) {
        aiPlayers.push({ idx: aiPlayers.length + 1, me: false, name: st.name, avatar: null, contact: { id: `stranger-${st.name}`, kind: 'char', name: st.name, persona: st.persona, expressStyle: st.expressStyle, occupation: st.occupation } as unknown as ContactRecord });
      }
    } else {
      lastTableRef.current = null;
    }
    const me = { idx: 0, me: true, name: profile.name?.trim() || '你', avatar: profile.avatar ?? null };
    const ps = [me, ...aiPlayers];
    if (ps.length < 2) { showToast(`至少要一位对手（AI 牌友或匹配陌生人 AI 开 ${size} 人桌）`); return; }
    setPlayers(ps);
    setClaim(randClaim());
    setRound(1);
    setHands(ps.map(() => Array.from({ length: HAND_SIZE }, randCard)));
    setGuns(ps.map(() => ({ bullet: randInt(6), chamber: 0, pulls: 0, firedTotal: 0 })));
    setOutSet([]);
    setTurn(0);
    setLastIdx(null);
    setLastCards(null);
    setLastPlayCount(0);
    setPileCount(0);
    setPasses(0);
    setStage('playing');
    setShooterIdx(null);
    setReveal(null);
    setEnd(null);
    setTalks({});
    setChat([]);
    setSelectedIdx([]);
    setTurnDeadline(0);
    myStatsRef.current = { made: 0, caught: 0, fired: 0 };
    busyRef.current = false;
    setPhase('play');
  }, [picked, candidates, profile.name, profile.avatar, setPhase, showToast, matchSize]);

  const newRound = useCallback((startIdx: number) => {
    const g = gameRef.current;
    const alive = players.map((_, i) => i).filter((i) => !g.outSet.includes(i));
    const start = alive.includes(startIdx) ? startIdx : nextAlive(startIdx);
    setClaim(randClaim());
    setRound((r) => r + 1);
    setHands(players.map((_, i) => (alive.includes(i) ? Array.from({ length: HAND_SIZE }, randCard) : [])));
    setTurn(start);
    setLastIdx(null);
    setLastCards(null);
    setLastPlayCount(0);
    setPileCount(0);
    setPasses(0);
    setStage('playing');
    setShooterIdx(null);
    setReveal(null);
    setSelectedIdx([]);
  }, [players, nextAlive]);

  const settleIfOver = useCallback((): boolean => {
    const alive = aliveArr();
    if (alive.length > 1) return false;
    const winner = players[alive[0] ?? 0];
    setEnd({ winner: winner.me ? '你' : winner.name, win: winner.me });
    setBurst((b) => b + 1);
    if (winner.me) { sndConfetti(gate); hapticWin(); } else { hapticHit(); }
    try {
      recordGameResult({
        kind: 'liarbar',
        rank: winner.me ? 1 : 2,
        total: players.length,
        delta: winner.me ? 10 + players.length * 3 : 2,
        outcome: winner.me ? 'win' : 'loss',
        players: players.filter((x) => !x.me).map((x) => ({ name: x.name, avatar: x.avatar || undefined })),
        note: `v3 · 存活 ${winner.me ? '我' : winner.name} · 中弹 ${myStatsRef.current.fired} · 验牌 ${myStatsRef.current.caught}/${myStatsRef.current.made}`,
      });
    } catch { /* 记档不影响游戏 */ }
    return true;
  }, [aliveArr, players, gate]);

  /** 朝自己开一枪（单机） */
  const pressTrigger = useCallback(async (idx: number) => {
    const g = gameRef.current;
    const gs = [...g.guns];
    const gun = { ...gs[idx] };
    const chamberNo = gun.pulls + 1;
    const fired = gun.chamber === gun.bullet;
    if (fired && idx === 0) myStatsRef.current.fired += 1;
    gun.pulls = fired ? 0 : gun.pulls + 1;
    gun.chamber = (gun.chamber + 1) % 6;
    if (fired) { gun.firedTotal += 1; gun.bullet = randInt(6); gun.chamber = 0; }
    gs[idx] = gun;
    setGuns(gs);
    const pl = players[idx];
    const out = [...g.outSet];
    if (fired) {
      out.push(idx);
      setOutSet(out);
      sndExplosion(gate);
      hapticHit();
      showToast(`砰——${pl.me ? '你' : pl.name} 中弹出局！（第 ${chamberNo}/6 膛）`);
    } else {
      sndThud(gate);
      hapticCard();
      showToast(`咔哒——空仓！第 ${chamberNo}/6 膛，${pl.me ? '你' : pl.name} 继续`);
    }
    // v4.9.126 根修：快进以前在这里直接 return —— 空仓后永远不发下一轮，单机快进局第一次质疑后就卡死在开枪界面；
    // 现在快进只是不冒话、不停顿，结算 / 新一轮照走（outSet 刚 setState，留一帧让 gameRef 同步再判终局）
    if (!gameAiFast()) {
      const line = await aiSay(pl, fired ? 'TA 判错朝自己开枪，砰的一声中弹出局' : 'TA 判错朝自己开枪，咔哒一声空仓逃过一劫');
      if (line) {
        setTalks((t) => ({ ...t, [idx]: { name: pl.name, text: line, at: Date.now() } }));
        setChat((c) => [...c, { id: `l${Date.now()}`, name: pl.name, text: line, avatar: pl.avatar }]);
      }
      await sleep(1500);
    } else {
      await sleep(80);
    }
    if (settleIfOver()) return;
    // 新一轮从对决赢家说起
    const rv = revealRef.current;
    const winnerIdx = rv ? (rv.lied ? rv.challengerIdx : rv.byIdx) : idx;
    const alive = players.map((_, i) => i).filter((i) => !out.includes(i));
    newRound(alive.includes(winnerIdx) ? winnerIdx : nextAlive(idx));
  }, [players, aiSay, gate, showToast, settleIfOver, newRound, nextAlive]);

  const revealRef = useRef<{ lied: boolean; byIdx: number; challengerIdx: number } | null>(null);
  /** v4.9.114 我的局内统计（战绩中心：中弹次数/验牌成功率） */
  const myStatsRef = useRef({ made: 0, caught: 0, fired: 0 });

  /** 质疑翻牌（单机） */
  const resolveChallenge = useCallback(async (challengerIdx: number) => {
    const g = gameRef.current;
    const byIdx = g.lastIdx ?? 0;
    const cards = g.lastCards ?? [];
    const lied = cards.some((c) => !isTruth(c, g.claim));
    if (challengerIdx === 0) {
      myStatsRef.current.made += 1;
      if (lied) myStatsRef.current.caught += 1;
    }
    const loserIdx = lied ? byIdx : challengerIdx;
    setReveal({ cards, claim: g.claim, lied, byIdx, challengerIdx, loserIdx });
    sndWcFlip(gate);
    setStage('roulette');
    setShooterIdx(loserIdx);
    revealRef.current = { lied, byIdx, challengerIdx };
    hapticHit();
    showToast(lied ? `有假牌！${players[byIdx].name} 朝自己开一枪` : `全是真牌！${players[challengerIdx].me ? '你' : players[challengerIdx].name} 朝自己开一枪`);
    // 出牌者按人设冒话（被抓包/被冤枉）；快进只省掉冒话，翻牌落牌音照放
    const speaker = players[byIdx];
    if (!gameAiFast()) {
      const line = await aiSay(speaker, lied ? `TA 扣的牌（${cards.map(cardName).join(' ')}）被质疑翻牌，有假牌，TA 要朝自己开枪` : `TA 的牌（${cards.map(cardName).join(' ')}）被冤枉质疑，全是真牌，质疑者要朝自己开一枪`);
      if (line) {
        setTalks((t) => ({ ...t, [byIdx]: { name: speaker.name, text: line, at: Date.now() } }));
        setChat((c) => [...c, { id: `l${Date.now()}`, name: speaker.name, text: line, avatar: speaker.avatar }]);
      }
    }
    sndWcScore(gate);
  }, [players, aiSay, gate, showToast]);

  // AI 待开枪 → 自动扣（戏剧停顿）
  useEffect(() => {
    if (phase !== 'play' || end) return;
    if (stage !== 'roulette' || shooterIdx === null) return;
    const pl = players[shooterIdx];
    if (!pl || pl.me) return;
    let stop = false;
    void (async () => {
      // v4.9.114 蓄势演完再扣（3 秒心跳 + 停顿）
      await sleep(gameAiFast() ? 600 : 3400 + Math.random() * 1000);
      if (stop) return;
      await pressTrigger(shooterIdx);
    })();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, shooterIdx, phase, end]);

  /** AI 回合（单机）：决定 质疑/出牌/过 */
  const aiTurn = useCallback(async (idx: number) => {
    const g = gameRef.current;
    const hand = g.hands[idx] ?? [];
    // 决策：LLM 人设优先（联系人角色）
    const pl = players[idx];
    let decision: 'play' | 'challenge' | 'pass' | null = null;
    if (aiReady && pl.contact && !gameAiFast()) {
      try {
        // 单机走 callSoupLlm（人设提示词），联机才走 gameLbDecide；快进时不调模型直接走启发式兜底
        const raw = await callSoupLlm([
          { role: 'system', content: personaPromptOf(pl) + `\n\n骗子酒馆：指定牌 ${g.claim}（王万能）。${g.lastIdx !== null ? `「${players[g.lastIdx].name}」刚扣了 ${g.lastCards?.length ?? 0} 张牌声称都是 ${g.claim}，桌面已压 ${g.pileCount} 张。` : '本轮还没人出牌。'}你手上 ${hand.length} 张（真牌 ×${hand.filter((c) => isTruth(c, g.claim)).length}）。轮到你：出牌（扣1-3张声称都是${g.claim}）/ 质疑上一位的牌 / 手牌空了才许过。只输出：出牌 / 质疑 / 过` },
          { role: 'user', content: '你的决定？' },
        ]);
        // v4.9.126：按关键词先后 + 否定识别解析（旧版整串 /质疑|不信/ 会把「不质疑」当成质疑）
        decision = lbParseDecision(raw ?? '', hand.length);
      } catch { decision = null; }
    }
    if (!decision) {
      if (hand.length === 0) decision = Math.random() < 0.5 ? 'challenge' : 'pass';
      else {
        const pc = Math.min(0.55, 0.2 + g.pileCount * 0.03 + (g.lastCards?.length ?? 0) * 0.06);
        decision = (g.lastIdx !== null && Math.random() < pc) ? 'challenge' : 'play';
      }
    }
    if (decision === 'challenge' && g.lastIdx !== null) {
      await aiWait(500 + Math.random() * 500);
      await resolveChallenge(idx);
      return;
    }
    if (decision === 'pass' && hand.length === 0) {
      const ps = g.passes + 1;
      setPasses(ps);
      if (ps >= aliveArr().length) {
        showToast('大家都过——重新发牌，换指定牌');
        await aiWait(900);
        newRound(nextAlive(g.turn));
      } else {
        setTurn(nextAlive(idx));
      }
      return;
    }
    // 出牌：LLM 决定扣哪几张（人设），兜底真牌优先
    await aiWait(600 + Math.random() * 800);
    let cards: LbCard[] | null = null;
    if (aiReady && pl.contact && !gameAiFast()) {
      try {
        const raw = await callSoupLlm([
          { role: 'system', content: personaPromptOf(pl) + `\n\n骗子酒馆：指定牌 ${g.claim}（王万能，能当 ${g.claim} 用）。你的手牌：${hand.join('、')}。扣 1-3 张声称都是 ${g.claim}——按你的性格决定打几张、真打还是掺假。只输出 1-3 个牌名，空格分隔，必须都是手上的牌。` },
          { role: 'user', content: '扣哪几张？' },
        ]);
        const parts = (raw ?? '').trim().toUpperCase().replace(/[，,、]/g, ' ').split(/\s+/).filter(Boolean);
        const valid = parts.filter((x) => x === 'J' || x === 'Q' || x === 'K' || x === 'R') as LbCard[];
        const pool = [...hand];
        let ok = valid.length >= 1 && valid.length <= 3 && valid.length === parts.length;
        if (ok) for (const c of valid) { const i = pool.indexOf(c); if (i < 0) { ok = false; break; } pool.splice(i, 1); }
        if (ok) cards = valid;
      } catch { cards = null; }
    }
    if (!cards) {
      const truth = hand.filter((c) => isTruth(c, g.claim));
      cards = truth.length > 0 ? truth.slice(0, 1 + randInt(Math.min(3, truth.length))) : [hand[randInt(hand.length)]];
    }
    const nh = [...hand];
    for (const c of cards) { const i = nh.indexOf(c); if (i >= 0) nh.splice(i, 1); }
    setHands((hs) => hs.map((h, x) => (x === idx ? nh : h)));
    setLastIdx(idx);
    setLastCards(cards);
    setLastPlayCount(cards.length);
    setPileCount((v) => v + cards!.length);
    setPasses(0);
    setReveal(null);
    sndWcFlip(gate);
    hapticCard();
    setTurn(nextAlive(idx));
  }, [players, aiReady, personaPromptOf, gate, resolveChallenge, aliveArr, newRound, nextAlive, showToast]);

  // AI 回合驱动
  useEffect(() => {
    if (phase !== 'play' || end || stage !== 'playing' || busyRef.current) return;
    const cur = players[turn];
    if (!cur || cur.me || gameRef.current.outSet.includes(turn)) return;
    busyRef.current = true;
    void (async () => {
      await aiWait(600 + Math.random() * 500);
      await aiTurn(turn);
      busyRef.current = false;
    })();
    return () => { busyRef.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, stage, turn, end, players]);

  /** 我出牌 */
  const myPlay = useCallback(() => {
    const g = gameRef.current;
    if (stage !== 'playing' || players[turn]?.me !== true || g.outSet.includes(0)) return;
    const hand = g.hands[0] ?? [];
    const cards = selectedIdx.map((i) => hand[i]).filter(Boolean);
    if (cards.length < 1 || cards.length > 3) return;
    const nh = [...hand];
    for (const c of cards) { const i = nh.indexOf(c); if (i >= 0) nh.splice(i, 1); }
    setHands((hs) => hs.map((h, x) => (x === 0 ? nh : h)));
    setLastIdx(0);
    setLastCards(cards);
    setLastPlayCount(cards.length);
    setPileCount((v) => v + cards.length);
    setPasses(0);
    setReveal(null);
    setSelectedIdx([]);
    sndWcFlip(gate);
    hapticCard();
    setTurn(nextAlive(0));
  }, [stage, players, turn, selectedIdx, gate, nextAlive]);

  /** 我过（手牌空了才许过） */
  const myPass = useCallback(() => {
    const g = gameRef.current;
    if (stage !== 'playing' || players[turn]?.me !== true) return;
    if ((g.hands[0] ?? []).length > 0) { showToast('还有手牌——出牌或质疑'); return; }
    const ps = g.passes + 1;
    setPasses(ps);
    if (ps >= aliveArr().length) {
      showToast('大家都过——重新发牌，换指定牌');
      window.setTimeout(() => newRound(nextAlive(0)), 900);
    } else {
      setTurn(nextAlive(0));
    }
  }, [stage, players, turn, showToast, aliveArr, newRound, nextAlive]);

  /** 我发牌桌聊天 → 随机一位活着的 AI 按人设回一句 */
  const sendChat = useCallback(() => {
    if (!chatInput.trim()) return;
    const text = chatInput.trim().slice(0, 60);
    setChat((c) => [...c, { id: `m${Date.now()}`, name: '你', text, me: true, avatar: profile.avatar ?? null }]);
    setTalks((t) => ({ ...t, 0: { name: '你', text: text.slice(0, 24), at: Date.now() } }));
    setChatInput('');
    const alive = aliveArr().filter((i) => !players[i]?.me);
    if (alive.length === 0) return;
    const aiIdx = alive[randInt(alive.length)];
    void (async () => {
      await sleep(700 + Math.random() * 700);
      const line = await aiSay(players[aiIdx], `牌桌上机主对大家说：「${text}」`);
      if (line) {
        setTalks((t) => ({ ...t, [aiIdx]: { name: players[aiIdx].name, text: line, at: Date.now() } }));
        setChat((c) => [...c, { id: `l${Date.now()}`, name: players[aiIdx].name, text: line, avatar: players[aiIdx].avatar }]);
      }
    })();
  }, [chatInput, players, aiSay, aliveArr, profile.avatar]);

  // ================= 开局页 =================
  if (phase === 'setup') {
    const toggle = (cid: string): void => {
      setPicked(picked.includes(cid) ? picked.filter((x) => x !== cid) : picked.length >= maxOpponents ? picked : [...picked, cid]);
    };
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={closeApp} aria-label="骗子酒馆，点按返回主界面" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">骗子酒馆</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55">扣牌 · 质疑 · 左轮 · 谁在撒谎？</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70"><Skull className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} /></span>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 联机入口 */}
          <div className="relative mt-2 rounded-2xl border-2 border-[#8A6BB8]/70 bg-[#EFE7F8] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#8A6BB8] px-3 py-[2px] text-[11px] font-black text-white ring-1 ring-[#2b2620]">联机对战</span>
            <p className="mt-1 text-[11.5px] font-bold leading-relaxed text-[#4A4234]">拉好友同桌 / 拉自己的 AI 角色按人设耍诈 / 匹配陌生人（按所选人数成桌，15 秒凑不满自动补 AI 开局）。只有你一个人也直接开局。</p>
            {/* v4.9.118 人数选择（联机匹配 + 下方单机「匹配陌生人 AI」共用） */}
            <MatchSizePicker kind="liarbar" tone="paper" value={matchSize} onChange={onMatchSize} className="mt-2.5 rounded-xl border border-dashed border-[#8A6BB8]/60 bg-white/60 px-2.5 py-2" />
            <div className="mt-2.5 flex gap-2">
              <button type="button" data-testid="lb-online-create" disabled={roomBusy} onClick={onCreateRoom} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[12.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
                <Swords className="mr-1 inline h-3.5 w-3.5 text-[#8A6BB8]" strokeWidth={2.3} />创建联机房
              </button>
              <button type="button" data-testid="lb-online-match" disabled={roomBusy} onClick={onMatch} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-2.5 text-[12.5px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
                <Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />匹配陌生人
              </button>
            </div>
          </div>

          {/* 玩法卡（四步看懂） */}
          <div className="relative mt-3.5 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">🎮 四步看懂</span>
            <ol className="mt-1 flex flex-col gap-1.5 text-[12.5px] font-bold leading-relaxed text-[#4A4234]">
              <li>[一] 拿牌：每人 5 张，看清本轮指定牌</li>
              <li>[二] 扣牌：轮到你，扣着打 1-3 张，说它们都是指定牌</li>
              <li>[三] 质疑：不信你的人，可以喊质疑翻牌</li>
              <li>[四] 验牌：有假牌 → 出牌者自射一枪；全真牌 → 质疑者自射一枪</li>
              <li>🃏 指定牌：J·Q·K 每轮随机指定一张；王（Joker）万能牌能当指定牌用</li>
              <li>🔫 左轮：每人一把 6 膛 1 弹；没中弹继续，中弹才出局，活到最后赢</li>
            </ol>
          </div>

          {/* AI 牌友 */}
          <p className="mb-1.5 mt-4 px-1 text-[12px] font-black text-[#2b2620]/60">邀请 AI 牌友（1-{maxOpponents} 位 · 按人设耍诈）</p>
          <div className="grid grid-cols-2 gap-2">
            {candidates.map((c) => {
              const on = picked.includes(c.id);
              const av = avatarFor(c, 'wx');
              return (
                <button key={c.id} type="button" onClick={() => toggle(c.id)} className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2.5 text-left transition active:scale-[0.98] ${on ? 'border-[#2b2620] bg-white shadow-[2px_2px_0_rgba(43,38,32,0.5)]' : 'border-[#C9A96A]/60 bg-white/80'}`}>
                  {av ? <img src={av} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black ring-2 ring-[#2b2620]">{(c.name || '友').slice(0, 1)}</span>}
                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-black">{displayNameOf(c, 'wx') || c.name}</span>
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border-2 text-[11px] font-black ${on ? 'border-[#2b2620] bg-[#F5C86E] text-[#2b2620]' : 'border-[#2b2620]/25 text-transparent'}`}>{on ? '✓' : '+'}</span>
                </button>
              );
            })}
          </div>
          {candidates.length === 0 && <p className="py-4 text-center text-[11.5px] font-bold text-[#2b2620]/45">没有 AI 角色联系人也没关系——上方选好人数，直接点下方「匹配陌生人 AI」开局</p>}

          <button type="button" data-testid="lb-match" onClick={() => startGame(true)} className="mt-4 w-full rounded-full border-2 border-[#2b2620] bg-white py-3 text-[15px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none">
            <Users className="mr-1.5 inline h-4 w-4 text-[#A0522D]" strokeWidth={2.3} />匹配陌生人 AI（{Math.max(matchSize, picked.length + 1)} 人桌）
          </button>
          <button type="button" data-testid="lb-start" onClick={() => startGame(false)} disabled={picked.length === 0} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
            <Swords className="mr-1.5 inline h-4 w-4" strokeWidth={2.3} />和挑好的牌友开局（{picked.length + 1} 人桌）
          </button>
        </div>
        {toast && <Toast text={toast} />}
        {overlay}
      </div>
    );
  }

  // ================= 单机牌局（新布局） =================
  const g = gameRef.current;
  const seatOf = (idx: number): LbSeat => ({
    key: String(idx), name: players[idx].me ? '你' : players[idx].name, avatar: players[idx].avatar, isMe: players[idx].me, isAi: !players[idx].me,
    handLen: (g.hands[idx] ?? []).length, out: g.outSet.includes(idx),
    gunPulls: g.guns[idx]?.pulls ?? 0, firedTotal: g.guns[idx]?.firedTotal ?? 0,
    isTurn: stage === 'playing' && turn === idx && !g.outSet.includes(idx),
    isShooter: stage === 'roulette' && shooterIdx === idx,
  });
  // v4.9.118：出局者照常显示（戴骷髅），人数不限（≥4 位对手时桌面横排滑动）
  const oppIdx = players.map((_, i) => i).filter((i) => !players[i].me);
  const oppSeats = oppIdx.map(seatOf);
  const meSeat = seatOf(0);
  const talksByKey: Record<string, LbTalk> = Object.fromEntries(Object.entries(talks).map(([k, v]) => [k, v]));

  return (
    <>
      <LbTable
        round={g.round}
        claim={g.claim}
        deadlineMs={turnDeadline}
        phase={stage}
        seats={oppSeats}
        me={meSeat}
        pileCount={g.pileCount}
        lastPlayCount={g.lastCards?.length ?? 0}
        lastName={g.lastIdx !== null ? (players[g.lastIdx].me ? '你' : players[g.lastIdx].name) : ''}
        reveal={reveal ? { cards: reveal.cards, claim: reveal.claim, lied: reveal.lied, byName: players[reveal.byIdx].me ? '你' : players[reveal.byIdx].name, challengerName: players[reveal.challengerIdx].me ? '你' : players[reveal.challengerIdx].name, loserName: players[reveal.loserIdx].me ? '你' : players[reveal.loserIdx].name } : null}
        myHand={g.hands[0] ?? []}
        selectedIdx={selectedIdx}
        myTurn={stage === 'playing' && players[turn]?.me === true && !g.outSet.includes(0)}
        canChallenge={g.lastIdx !== null && g.lastIdx !== 0}
        canPass={(g.hands[0] ?? []).length === 0}
        onToggleCard={(i) => setSelectedIdx((v) => (v.includes(i) ? v.filter((x) => x !== i) : v.length >= 3 ? v : [...v, i]))}
        onPlay={myPlay}
        onChallenge={() => { if (g.lastIdx !== null) void resolveChallenge(0); }}
        onPass={myPass}
        onPull={() => { if (shooterIdx !== null) void pressTrigger(shooterIdx); }}
        talks={talksByKey}
        chat={chat}
        chatInput={chatInput}
        onChatInput={setChatInput}
        onSendChat={sendChat}
        sound={sound}
        onToggleSound={() => { const v = !sound; setSound(v); try { localStorage.setItem('lb-sound', v ? '1' : '0'); } catch { /* 忽略 */ } }}
        fast={fast}
        onToggleFast={onToggleFast}
        onBack={() => { setPhase('setup'); setEnd(null); }}
        tensionKey={reveal ? `${reveal.byIdx}-${reveal.challengerIdx}-${reveal.loserIdx}` : `${gameRef.current.round}-${turn}`}
      />
      {/* 结算 */}
      {end && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
          <ConfettiBurst burst={burst} />
          <div className="wc-in w-full max-w-[360px]">
            <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E]"><BookOpen className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} /></span>
              <div>
                <p className="text-[16px] font-black">{end.win ? '你活到了最后！' : '酒馆落幕'}</p>
                <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50">最后活着：{end.winner} · 共 {g.round} 局</p>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between rounded-2xl border-[2.5px] border-[#2b2620] bg-white px-4 py-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
              <span className="text-[12.5px] font-black">得分入战绩</span>
              <span className="text-[16px] font-black text-[#C88A18]">{end.win ? `+${10 + players.length * 3}` : '+2'}</span>
            </div>
            <div className="mt-2.5 flex items-center justify-between rounded-2xl border-2 border-[#C9A96A]/70 bg-white/85 px-4 py-2.5" data-testid="lb-local-stats">
              <span className="text-[11.5px] font-black text-[#2b2620]/70">我的局内统计</span>
              <span className="text-[12px] font-black text-[#A0522D]">中弹 {myStatsRef.current.fired} 次 · 验牌 {myStatsRef.current.caught}/{myStatsRef.current.made}（{myStatsRef.current.made > 0 ? Math.round((myStatsRef.current.caught / myStatsRef.current.made) * 100) : 0}%）</span>
            </div>
            <div className="mt-4 flex gap-2.5">
              <button type="button" data-testid="lb-replay" onClick={() => { const lt = lastTableRef.current; startGame(!!lt, lt?.size ?? matchSize, true); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
                <RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局{lastTableRef.current ? `（${picked.length + 1 + lastTableRef.current.strangers.length} 人原桌）` : ''}
              </button>
              <button type="button" onClick={() => { setPhase('setup'); setEnd(null); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">回开局页</button>
            </div>
          </div>
        </div>
      )}
      {toast && <Toast text={toast} />}
      <style>{lbCss}</style>
    </>
  );
}

function Toast({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute bottom-24 left-1/2 z-[90] -translate-x-1/2 rounded-full border-2 border-[#2b2620] bg-white px-4 py-2 text-[12.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)]">
      {text}
    </div>
  );
}

const lbCss = `
@keyframes lb-pop { from { transform: scale(0.6); opacity: 0; } to { transform: scale(1); opacity: 1; } }
@keyframes lb-pulse-kf { 0%, 100% { box-shadow: 3px 3px 0 rgba(43,38,32,0.85), 0 0 0 0 rgba(138,107,184,0.6); } 50% { box-shadow: 3px 3px 0 rgba(43,38,32,0.85), 0 0 0 9px rgba(138,107,184,0); } }
.lb-pulse { animation: lb-pulse-kf 1.1s ease-in-out infinite; }
@keyframes lb-bubble-kf { 0% { transform: translateY(4px) scale(0.85); opacity: 0; } 12% { transform: translateY(0) scale(1); opacity: 1; } 88% { opacity: 1; } 100% { opacity: 0; } }
.lb-bubble { animation: lb-bubble-kf 6.5s ease-out both; }
`;
