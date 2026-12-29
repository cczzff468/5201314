'use client';

/**
 * 大富翁 App（v4.9.117 机主令「再添加一个大富翁游戏，风格跟骗子酒馆风格一样」）。
 *
 * 机主令布局（手绘稿口径）：
 * - 四角各一个对手面板（头像/名字/钱/地）：三人局只用上两个角（左下右下没人），
 *   四人局四角各一人（=我+最多 4 位对手），我永远居中（棋盘下方：头像/名字/钱/我的地）；
 * - 中央棋盘 40 格；底部抽屉=聊天（我的消息靠右、其他人靠左，带头像和名字——微信式）；
 * - AI 按人设记忆上下文说话：头像上方气泡 + 聊天抽屉双呈现（同骗子酒馆）。
 *
 * 规则（机主 24 篇笔记口径）：掷两骰顺时针走，双骰再掷、三连双骰坐牢；无主地可买（本桌不
 * 拍卖）；踩别人地付租（房/旅馆大涨）；机会/命运卡；经过起点领 200；付不起自动卖房→抵押→
 * 破产出局（资产给债主/银行）；集齐全套同色地才能均匀建房、4 房换旅馆；监狱期间不收租；
 * 最后没破产的赢。
 *
 * 单机与联机共用同一棋盘视图（MonoBoard）：联机服务端权威状态机（monopoly-core.ts，
 * 全信息公开整包下发）；单机本地跑同一套 core 函数。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Building2, ChevronDown, ChevronLeft, ChevronUp, Coins, Dices, Landmark, RotateCcw, Send, Skull, Swords, Timer, Users, Volume2, VolumeX } from 'lucide-react';
import { useSettings, useUI } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { gameSoundAllOn } from '@/lib/games/records';
import { sndConfetti, sndThud, sndWcFlip, sndWcScore, hapticCard, hapticWin } from '@/lib/games/game-audio';
import { callSoupLlm, soupAiReady } from '@/lib/games/turtlesoup';
import { avatarFor, displayNameOf, type ContactRecord } from '@/lib/contacts';
import { listContacts } from '@/lib/ios/contacts-store';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { ConfettiBurst } from './confetti-burst';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import type { GameRoomView } from '@/lib/online/types';
import {
  gameAiChatReply, gameMonoBuyDecision, gameMonoJailPlan, gameMonoProfile, gameMonoWantsBuild,
  type GameAiMemberLite, type MonoProfile,
} from '@/lib/games/game-ai';
import {
  MONO_GROUP_TILES, MONO_PHASE_SECONDS, MONO_TILES, monoAutoAdvance, monoAutoMove, monoBuild,
  monoCanBuild, monoBuy, monoEndTurn, monoInit, monoLeave, monoLeaveJail, monoNameResolver,
  monoRanking, monoRoll, monoTile, monoWinner, type MonoCard, type MonoState,
} from '@/lib/games/monopoly-core';

const sleep = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));

/** 座位配色（棋子/地契描边）：按座位序固定 */
const SEAT_COLORS = ['#e74c3c', '#2980b9', '#27ae60', '#f39c12', '#8e44ad'];
const GROUP_COLORS: Record<string, string> = {
  brown: '#8B5E3C', lightblue: '#7FD4F0', pink: '#E86FB1', orange: '#F39C3D',
  red: '#E74C3C', yellow: '#F1C40F', green: '#27AE60', darkblue: '#1F3A93',
};

/** 40 格 → 11×11 网格坐标（起点在右下角，顺时针：下排向左 → 左列向上 → 上排向右 → 右列向下） */
const TILE_POS: Array<{ r: number; c: number }> = (() => {
  const pos: Array<{ r: number; c: number }> = [];
  for (let i = 0; i < 40; i++) {
    if (i === 0) pos.push({ r: 11, c: 11 });
    else if (i < 10) pos.push({ r: 11, c: 11 - i });
    else if (i === 10) pos.push({ r: 11, c: 1 });
    else if (i < 20) pos.push({ r: 11 - (i - 10), c: 1 });
    else if (i === 20) pos.push({ r: 1, c: 1 });
    else if (i < 30) pos.push({ r: 1, c: 1 + (i - 20) });
    else if (i === 30) pos.push({ r: 1, c: 11 });
    else pos.push({ r: 1 + (i - 30), c: 11 });
  }
  return pos;
})();

interface MonoSeatInfo {
  key: string;
  name: string;
  avatar: string | null;
  color: string;
  cash: number;
  pos: number;
  out: boolean;
  jailTurns: number;
  jailCards: number;
  propCount: number;
  netWorth: number;
  isTurn: boolean;
  isMe: boolean;
  isAi: boolean;
}

interface MonoTalk { name: string; text: string; at: number }
interface MonoChatLine { id: string; name: string; text: string; system?: boolean; me?: boolean; avatar?: string | null }

// ===================== 棋盘格 =====================

function TileCell({
  idx, props, players, onTap, seatColorOf,
}: {
  idx: number;
  props: Record<string, { owner: string; houses: number; mortgaged: boolean }>;
  players: Array<{ key: string; pos: number; out: boolean }>;
  onTap: (idx: number) => void;
  seatColorOf: (key: string) => string;
}) {
  const def = monoTile(idx);
  const p = props[String(idx)];
  const here = players.filter((x) => x.pos === idx && !x.out);
  const pos = TILE_POS[idx];
  const groupColor = def.group ? GROUP_COLORS[def.group] : null;
  const ownerColor = p?.owner ? seatColorOf(p.owner) : null;
  return (
    <button
      type="button"
      onClick={() => onTap(idx)}
      data-testid={`mono-tile-${idx}`}
      className="relative flex flex-col items-center justify-center overflow-hidden rounded-[3px] border border-[#2b2620]/25 bg-white/90 px-[1px] text-center transition active:scale-95"
      style={{ gridRow: pos.r, gridColumn: pos.c }}
    >
      {groupColor && <span className="absolute inset-x-0 top-0 h-[3.5px]" style={{ background: groupColor }} />}
      {ownerColor && <span className="absolute inset-0 rounded-[3px] border-[1.5px]" style={{ borderColor: ownerColor }} />}
      {p?.mortgaged && <span className="absolute inset-0 bg-black/25" />}
      <span className={`mt-[3px] w-full truncate px-[1px] text-[5.8px] font-black leading-tight ${def.kind === 'chance' || def.kind === 'fortune' || def.kind === 'tax' ? 'text-[#A0522D]' : 'text-[#2b2620]'}`}>
        {def.name}
      </span>
      {def.price != null && <span className="text-[5px] font-bold leading-tight text-[#2b2620]/50">¥{def.price}</span>}
      {p && p.houses > 0 && (
        <span className="text-[5.5px] font-black leading-none text-[#c0392b]">{p.houses === 5 ? '🏨' : '🏠'.repeat(Math.min(4, p.houses))}</span>
      )}
      {here.length > 0 && (
        <span className="absolute bottom-[1px] left-1/2 flex -translate-x-1/2 gap-[1px]">
          {here.map((h) => (
            <span key={h.key} className="h-[4.5px] w-[4.5px] rounded-full border border-white" style={{ background: seatColorOf(h.key) }} />
          ))}
        </span>
      )}
    </button>
  );
}

// ===================== 座位面板（四角 + 我的居中面板） =====================

function CornerSeat({ seat, talk, now, corner }: { seat: MonoSeatInfo; talk?: MonoTalk; now: number; corner: 'tl' | 'tr' | 'bl' | 'br' }) {
  const showTalk = !!talk && now - talk.at < 6500;
  return (
    <div
      className={`relative flex w-[66px] flex-col items-center gap-[1px] rounded-xl border-2 px-1 py-[3px] ${seat.out ? 'border-[#2b2620]/15 bg-white/30 opacity-40' : seat.isTurn ? 'mono-turn border-[#2b2620] bg-[#F5E6C4] shadow-[0_0_8px_rgba(245,198,110,0.9)]' : 'border-[#C9A96A]/50 bg-white/85'} ${corner === 'tl' ? 'self-start' : corner === 'tr' ? 'self-end' : corner === 'bl' ? 'self-start' : 'self-end'}`}
    >
      {showTalk && (
        <div className="mono-bubble absolute -top-[26px] left-1/2 z-30 max-w-[130px] -translate-x-1/2 whitespace-nowrap rounded-xl rounded-bl-[3px] border-2 border-[#2b2620] bg-white px-2 py-[3px] text-[9.5px] font-black text-[#2b2620] shadow-[2px_2px_0_rgba(43,38,32,0.35)]">
          {talk!.text.slice(0, 20)}
        </div>
      )}
      <span className="relative">
        {seat.avatar ? <img src={seat.avatar} alt="" className="h-8 w-8 rounded-full object-cover" style={{ boxShadow: `0 0 0 2px ${seat.color}` }} /> : <span className="grid h-8 w-8 place-items-center rounded-full bg-[#C6D97E] text-[11px] font-black" style={{ boxShadow: `0 0 0 2px ${seat.color}` }}>{(seat.name || '友').slice(0, 1)}</span>}
        {seat.out && <span className="absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded-full bg-[#c0392b] text-white ring-1 ring-white"><Skull className="h-2.5 w-2.5" strokeWidth={2.4} /></span>}
        {seat.isTurn && !seat.out && <span className="absolute -right-[3px] -top-[3px] h-2 w-2 animate-pulse rounded-full bg-[#2f6bdf] ring-1 ring-white" />}
      </span>
      <span className="w-full truncate text-center text-[8.5px] font-black">{seat.name}</span>
      <span className="flex items-center gap-[1px] text-[8px] font-black text-[#A0522D]"><Coins className="h-2.5 w-2.5" strokeWidth={2.6} />{seat.cash}</span>
      <span className="flex items-center gap-1 text-[7.5px] font-black text-[#2b2620]/60"><Landmark className="h-2.5 w-2.5" strokeWidth={2.6} />地×{seat.propCount}{seat.jailTurns > 0 ? ' · 蹲牢' : ''}</span>
    </div>
  );
}

// ===================== 聊天抽屉（底部抽屉=聊天；我的靠右、其他人靠左，带头像和名字） =====================

function ChatDrawer({ chat, input, onInput, onSend }: { chat: MonoChatLine[]; input: string; onInput: (v: string) => void; onSend: () => void }) {
  return (
    <div className="mx-auto mt-1 w-full max-w-[430px] shrink-0 px-3">
      <div className="no-scrollbar max-h-[92px] overflow-y-auto rounded-xl border-2 border-[#C9A96A]/70 bg-[#FAF7EE]/95 px-2 py-1" data-testid="mono-drawer-log">
        {chat.length === 0 && <p className="py-1 text-center text-[9.5px] font-bold text-[#2b2620]/25">牌桌聊天——说两句激将一下</p>}
        {chat.slice(-24).map((m) => m.system ? (
          <p key={m.id} className="my-[2px] text-center text-[9.5px] font-bold text-[#A0522D]/60">{m.text}</p>
        ) : m.me ? (
          <div key={m.id} className="my-[3px] flex items-end justify-end gap-1.5">
            <span className="max-w-[70%] rounded-xl rounded-br-[3px] border-2 border-[#2b2620] bg-[#95EC69] px-2 py-[3px] text-[10.5px] font-bold leading-snug">{m.text}</span>
            {m.avatar ? <img src={m.avatar} alt="" className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-[#2b2620]" /> : <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#C6D97E] text-[9px] font-black ring-1 ring-[#2b2620]">我</span>}
          </div>
        ) : (
          <div key={m.id} className="my-[3px] flex items-end gap-1.5">
            {m.avatar ? <img src={m.avatar} alt="" className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-[#2b2620]" /> : <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#C6D97E] text-[9px] font-black ring-1 ring-[#2b2620]">{(m.name || '友').slice(0, 1)}</span>}
            <span className="flex max-w-[70%] flex-col items-start">
              <span className="text-[8px] font-bold leading-none text-[#2b2620]/40">{m.name}</span>
              <span className="mt-[2px] rounded-xl rounded-bl-[3px] border-2 border-[#2b2620] bg-white px-2 py-[3px] text-[10.5px] font-bold leading-snug">{m.text}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1.5">
        <input value={input} onChange={(e) => onInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && input.trim()) onSend(); }} placeholder="牌桌聊天…" className="min-w-0 flex-1 rounded-full border-2 border-[#2b2620]/15 bg-white px-3 py-1 text-[11.5px] font-bold outline-none placeholder:text-[#2b2620]/30" />
        <button type="button" onClick={onSend} disabled={!input.trim()} className="grid h-7 w-8 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E] transition active:scale-90 disabled:opacity-40"><Send className="h-3 w-3" strokeWidth={2.4} /></button>
      </div>
    </div>
  );
}

// ===================== 共用棋盘视图（单机/联机） =====================

interface MonoBoardProps {
  st: {
    round: number;
    phase: 'turn' | 'buy' | 'over';
    turnRowId: string;
    order: string[];
    players: Record<string, { cash: number; pos: number; out: boolean; jailTurns: number; jailCards: number; netWorth?: number; propCount?: number }>;
    props: Record<string, { owner: string; houses: number; mortgaged: boolean }>;
    dice: [number, number] | null;
    lastCard: { id: string; text: string } | null;
    lastEvent: string;
    buyTile: number | null;
    log: Array<{ seq: number; text: string; at: number }>;
  };
  seats: MonoSeatInfo[];          // 全员（按座位序）
  me: MonoSeatInfo;
  deadlineMs: number;
  myTurn: boolean;
  busy?: boolean;
  talks: Record<string, MonoTalk>;
  /** 聊天抽屉（机主令布局：底部抽屉=聊天；单机/联机各自喂消息与输入） */
  drawer?: React.ReactNode;
  onBack: () => void;
  onRoll: () => void;
  onBuy: (want: boolean) => void;
  onBuild: (tile: number) => void;
  onJail: (how: 'pay' | 'card') => void;
  onTileInfo: (idx: number) => void;
}

function MonoBoard(p: MonoBoardProps) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const iv = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, []);
  const leftSec = p.deadlineMs > 0 ? Math.max(0, Math.ceil((p.deadlineMs - now) / 1000)) : 0;
  const turnName = p.seats.find((s) => s.key === p.st.turnRowId)?.name ?? '';
  const buyDef = p.st.buyTile != null ? monoTile(p.st.buyTile) : null;
  const meJailed = p.me.jailTurns > 0 && p.st.phase === 'turn' && p.myTurn;
  const opponents = p.seats.filter((s) => !s.isMe);
  // 座位分配（机主令）：对手依次填 上左→上右→左下→右下；三人局左下右下空
  const [tl, tr, bl, br] = [opponents[0], opponents[1], opponents[2], opponents[3]];
  const myProps = Object.entries(p.st.props).filter(([, v]) => v.owner === p.me.key && !v.mortgaged);
  const seatColorOf = useCallback((key: string): string => (p.seats.find((s) => s.key === key)?.color ?? '#666'), [p.seats]);

  return (
    <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1 pt-[54px]">
        <button type="button" data-testid="mono-back" onClick={p.onBack} aria-label="返回" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-[14px] font-black">大富翁 · 第 {p.st.round} 轮</p>
        </div>
        <span className={`flex items-center gap-1 rounded-full border-2 px-2.5 py-1 text-[13px] font-black tabular-nums ${leftSec <= 10 ? 'border-[#c0392b] bg-[#F55B5B] text-white' : 'border-[#C9A96A]/70 bg-white/85'}`}>
          <Timer className={`h-3.5 w-3.5 ${leftSec <= 10 ? 'text-white' : 'text-[#A0522D]'}`} strokeWidth={2.4} />{leftSec}s
        </span>
      </div>

      {/* 棋盘 + 四角对手（机主令布局：三人局左下右下没人；四人局四角各一人） */}
      <div className="relative mx-auto mt-1.5 w-full max-w-[430px] shrink-0 px-1.5">
        <div className="relative flex items-start justify-between gap-1">
          {tl ? <CornerSeat seat={tl} talk={p.talks[tl.key]} now={now} corner="tl" /> : <span className="w-[66px]" />}
          <div
            className="relative grid aspect-square w-full rounded-lg border-2 border-[#2b2620] bg-[#F5E6C4] p-[2px] shadow-[3px_3px_0_rgba(43,38,32,0.3)]"
            style={{ gridTemplateColumns: 'repeat(11,1fr)', gridTemplateRows: 'repeat(11,1fr)', gap: '1px' }}
          >
            {MONO_TILES.map((t) => (
              <TileCell key={t.idx} idx={t.idx} props={p.st.props} players={p.seats.map((s) => ({ key: s.key, pos: s.pos, out: s.out }))} onTap={p.onTileInfo} seatColorOf={seatColorOf} />
            ))}
            {/* 中央：当前玩家 + 骰子 + 事件 */}
            <div className="flex flex-col items-center justify-center gap-[3px] rounded-md border border-[#C9A96A]/60 bg-[#FAF7EE] px-2 text-center" style={{ gridRow: '2 / 11', gridColumn: '2 / 11' }}>
              <span className="flex items-center gap-1 text-[10px] font-black text-[#2b2620]/70">
                {p.st.dice ? (
                  <>
                    <span className="grid h-7 w-7 place-items-center rounded-lg border-2 border-[#2b2620] bg-white text-[14px] font-black">{p.st.dice[0]}</span>
                    <span className="text-[10px]">+</span>
                    <span className="grid h-7 w-7 place-items-center rounded-lg border-2 border-[#2b2620] bg-white text-[14px] font-black">{p.st.dice[1]}</span>
                  </>
                ) : (
                  <Dices className="h-6 w-6 text-[#A0522D]" strokeWidth={2.2} />
                )}
              </span>
              <p className="text-[10px] font-black">{p.st.phase === 'buy' ? '买不买这块地？' : `轮到 ${turnName}`}</p>
              <p className="line-clamp-3 w-full text-[8.5px] font-bold leading-tight text-[#2b2620]/60" data-testid="mono-last-event">{p.st.lastEvent}</p>
              {p.st.lastCard && <p className="rounded-md bg-[#F5C86E] px-2 py-[2px] text-[8px] font-black text-[#5b4212]">🎴 {p.st.lastCard.text}</p>}
            </div>
          </div>
          {tr ? <CornerSeat seat={tr} talk={p.talks[tr.key]} now={now} corner="tr" /> : <span className="w-[66px]" />}
        </div>
        {/* 我（居中面板：头像/名字/钱/我的地） */}
        <div className={`relative mt-1 flex items-center gap-2 rounded-xl border-2 px-2.5 py-1.5 ${p.me.isTurn ? 'border-[#2b2620] bg-[#F5E6C4] shadow-[2px_2px_0_rgba(43,38,32,0.4)]' : 'border-[#C9A96A]/55 bg-white/85'}`}>
          {(() => {
            const t = p.talks[p.me.key];
            if (t && now - t.at < 6500) {
              return (
                <div className="mono-bubble absolute -top-[26px] left-6 z-30 max-w-[140px] whitespace-nowrap rounded-xl rounded-bl-[3px] border-2 border-[#2b2620] bg-[#95EC69] px-2 py-[3px] text-[9.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.35)]">
                  {t.text.slice(0, 20)}
                </div>
              );
            }
            return null;
          })()}
          {p.me.avatar ? <img src={p.me.avatar} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" style={{ boxShadow: `0 0 0 2px ${p.me.color}` }} /> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#C6D97E] text-[12px] font-black" style={{ boxShadow: `0 0 0 2px ${p.me.color}` }}>我</span>}
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[11.5px] font-black">
              你{p.me.jailTurns > 0 ? ' · 蹲牢中' : ''}
              <span className="flex items-center gap-0.5 text-[#A0522D]"><Coins className="h-3 w-3" strokeWidth={2.6} />{p.me.cash}</span>
              {p.me.jailCards > 0 && <span className="rounded-full bg-[#8A6BB8]/15 px-1.5 py-[1px] text-[8.5px] font-black text-[#6C4EA0]">出狱卡×{p.me.jailCards}</span>}
            </p>
            <div className="no-scrollbar mt-[2px] flex gap-1 overflow-x-auto">
              {myProps.length === 0 && <span className="text-[9px] font-bold text-[#2b2620]/35">还没有地——买了地在这里盖房收租</span>}
              {myProps.map(([k, v]) => {
                const idx = Number(k);
                const def = monoTile(idx);
                const can = p.st.phase === 'turn' && p.myTurn && monoCanBuildPublic(p.st, p.me.key, idx).ok;
                return (
                  <span key={k} className={`flex shrink-0 items-center gap-[2px] rounded-md border px-1 py-[1px] text-[8.5px] font-black ${can ? 'border-[#2b2620] bg-white' : 'border-[#2b2620]/15 bg-white/70 text-[#2b2620]/70'}`} style={{ boxShadow: def.group ? `inset 0 -2px 0 ${GROUP_COLORS[def.group]}` : undefined }}>
                    {def.name}{v.houses === 5 ? '🏨' : v.houses > 0 ? `🏠${v.houses}` : ''}
                    {can && <button type="button" onClick={() => p.onBuild(idx)} className="ml-[1px] grid h-3.5 w-3.5 place-items-center rounded bg-[#F5C86E] text-[10px] font-black leading-none active:scale-90" data-testid={`mono-build-${idx}`}>+</button>}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
        {/* 底部两角 + 聊天抽屉 */}
        <div className="mt-1 flex items-start justify-between gap-1">
          {bl ? <CornerSeat seat={bl} talk={p.talks[bl.key]} now={now} corner="bl" /> : <span className="w-[66px]" />}
          <div className="no-scrollbar min-w-0 flex-1 overflow-y-auto rounded-xl border-2 border-[#C9A96A]/55 bg-white/75 px-1.5 py-1" data-testid="mono-chat-log" style={{ maxHeight: 108 }}>
            {p.st.log.slice(-4).map((l) => (
              <p key={l.seq} className="truncate text-[8.5px] font-bold leading-relaxed text-[#A0522D]/75" data-testid="mono-log-line">{l.text}</p>
            ))}
            {p.st.log.length === 0 && <p className="text-[8.5px] font-bold text-[#2b2620]/25">&nbsp;</p>}
          </div>
          {br ? <CornerSeat seat={br} talk={p.talks[br.key]} now={now} corner="br" /> : <span className="w-[66px]" />}
        </div>
      </div>

      {/* 聊天抽屉（机主令布局：底部抽屉=聊天） */}
      {p.drawer}
      {/* 操作区 */}
      <div className="shrink-0 px-3 pb-[max(10px,env(safe-area-inset-bottom))] pt-1.5">
        {p.st.phase === 'buy' && p.myTurn && buyDef && (
          <div className="flex gap-2" data-testid="mono-buy-row">
            <button
              type="button"
              data-testid="mono-buy-yes"
              disabled={p.me.cash < (buyDef.price ?? 0) || p.busy}
              onClick={() => { hapticCard(); p.onBuy(true); }}
              className="flex-[1.3] rounded-full border-[2.5px] border-[#2b2620] bg-[#F5C86E] py-2.5 text-[13.5px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-40"
            >
              买下「{buyDef.name}」¥{buyDef.price}
            </button>
            <button
              type="button"
              data-testid="mono-buy-no"
              disabled={p.busy}
              onClick={() => p.onBuy(false)}
              className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-white py-2.5 text-[13.5px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none disabled:opacity-40"
            >
              不买
            </button>
          </div>
        )}
        {p.st.phase === 'turn' && p.myTurn && !meJailed && (
          <button
            type="button"
            data-testid="mono-roll"
            disabled={p.busy}
            onClick={() => { hapticCard(); p.onRoll(); }}
            className="mono-pulse w-full rounded-full border-[2.5px] border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-40"
          >
            <Dices className="mr-1.5 inline h-4.5 w-4.5" strokeWidth={2.3} />掷骰子出发
          </button>
        )}
        {meJailed && (
          <div className="flex gap-2">
            {p.me.jailCards > 0 && (
              <button type="button" data-testid="mono-jail-card" disabled={p.busy} onClick={() => p.onJail('card')} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#EFE7F8] py-2.5 text-[12.5px] font-black text-[#6C4EA0] shadow-[3px_3px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none">
                用出狱卡
              </button>
            )}
            <button type="button" data-testid="mono-jail-pay" disabled={p.busy} onClick={() => p.onJail('pay')} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-white py-2.5 text-[12.5px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none">
              交 50 出狱
            </button>
            <button
              type="button"
              data-testid="mono-roll"
              disabled={p.busy}
              onClick={() => { hapticCard(); p.onRoll(); }}
              className="flex-[1.3] rounded-full border-[2.5px] border-[#2b2620] bg-[#F5C86E] py-2.5 text-[12.5px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none"
            >
              掷双骰出狱（第 {Math.min(3, p.me.jailTurns)}/3 轮）
            </button>
          </div>
        )}
        {!p.myTurn && p.st.phase !== 'over' && (
          <p className="py-2 text-center text-[12px] font-bold text-[#2b2620]/50">等 {turnName} 行动…</p>
        )}
      </div>
    </div>
  );
}

/** monoCanBuild 的视图侧同口径判断（联机本地预检用；服务端才是权威） */
function monoCanBuildPublic(
  st: { props: Record<string, { owner: string; houses: number; mortgaged: boolean }> },
  rowId: string,
  tile: number,
): { ok: boolean } {
  const def = monoTile(tile);
  if (def.kind !== 'prop' || !def.group || !def.houseCost) return { ok: false };
  const p = st.props[String(tile)];
  if (!p || p.owner !== rowId || p.mortgaged || p.houses >= 5) return { ok: false };
  const group = MONO_GROUP_TILES[def.group] ?? [tile];
  if (!group.every((x) => st.props[String(x)]?.owner === rowId)) return { ok: false };
  const minH = Math.min(...group.map((x) => st.props[String(x)]?.houses ?? 0));
  if (p.houses > minH) return { ok: false };
  return { ok: true };
}

// ===================== 主 App =====================

const STRANGER_POOL: Array<{ name: string; persona: string }> = [
  { name: '银行家老周', persona: '精明的地产商，见地就买，口头禅「地段地段还是地段」' },
  { name: '拆迁户丽姐', persona: '暴发户气质，出手阔绰爱盖楼，输了也哈哈大笑' },
  { name: '算账阿宝', persona: '会计出身，每一分钱都要算清，特别抠门' },
  { name: '赌狗小马', persona: '梭哈性格，双骰狂魔，进监狱比谁都勤快' },
];

export default function MonopolyApp() {
  const closeApp = useUI((s) => s.closeApp);
  const profile = useSettings((s) => s.profile);
  const [phase, setPhase] = useState<'setup' | 'play'>('setup');
  const [candidates, setCandidates] = useState<ContactRecord[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState('');
  const aiReady = useMemo(() => soupAiReady(), [phase]);
  const gate = useCallback(() => gameSoundAllOn() && sound, [sound]);
  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(''), 1900); }, []);

  useEffect(() => { setSound(localStorage.getItem('mono-sound') !== '0'); }, []);
  useEffect(() => {
    if (phase !== 'setup') return;
    void (async () => {
      try {
        const all = await listContacts();
        setCandidates(all.filter((c) => c.kind === 'char').slice(0, 12));
      } catch { /* 空 */ }
    })();
  }, [phase]);

  // ================= 联机 =================
  const gameRoom = useOnline((s) => s.gameRoom);
  const [roomBusy, setRoomBusy] = useState(false);
  const [inviteSheet, setInviteSheet] = useState(false);
  const [aiSheet, setAiSheet] = useState(false);
  const monoRoom = gameRoom?.kind === 'monopoly' ? gameRoom : null;
  const mono = (monoRoom?.mono ?? null) as NonNullable<GameRoomView['mono']> | null;
  const monoChatRaw = useOnline((s) => (monoRoom ? s.msgs[`k:${monoRoom.id}`] ?? null : null));
  const monoChat = monoChatRaw ?? [];
  const [talks, setTalks] = useState<Record<string, MonoTalk>>({});
  const [onlineChatInput, setOnlineChatInput] = useState('');

  const monoRoomAction = useCallback(async (act: string, payload: Record<string, unknown> = {}) => {
    if (!monoRoom || roomBusy) return;
    setRoomBusy(true);
    try {
      const r = (await onlineApi.gameCall(act, { roomId: monoRoom.id, ...payload })) as { room?: GameRoomView };
      if (r?.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '操作失败');
    } finally {
      setRoomBusy(false);
    }
  }, [monoRoom, roomBusy, showToast]);

  const monoCreateRoom = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try {
      const r = await onlineApi.gameCreate('monopoly');
      if (r.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '建房失败');
    } finally {
      setRoomBusy(false);
    }
  }, [roomBusy, showToast]);

  const monoMatch = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try {
      const r = await onlineApi.gameMatch('monopoly');
      if (r.room) { useOnline.getState().setGameRoom(r.room); showToast('匹配成功，开桌！'); }
      else showToast('已进入匹配队列（15 秒内凑不满自动补 AI 开局）');
    } catch (e) {
      showToast((e as Error).message || '匹配失败');
    } finally {
      setRoomBusy(false);
    }
  }, [roomBusy, showToast]);

  // 断线自愈：15s 轮询 + 回到页面立刻拉权威房态
  const resyncRef = useRef(false);
  useEffect(() => {
    if (!monoRoom || monoRoom.status !== 'playing') return;
    const resync = (): void => {
      if (resyncRef.current) return;
      resyncRef.current = true;
      void onlineApi.game()
        .then((r) => { if (r.room?.id === monoRoom.id) useOnline.getState().setGameRoom(r.room); })
        .catch(() => undefined)
        .finally(() => { resyncRef.current = false; });
    };
    const iv = window.setInterval(resync, 15_000);
    const onVis = (): void => { if (document.visibilityState === 'visible') resync(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', onVis); };
  }, [monoRoom?.id, monoRoom?.status]);

  // 聊天消息 → 头像气泡
  const chatSeenRef = useRef(new Set<string>());
  useEffect(() => {
    if (!monoRoom) return;
    for (const m of monoChat.slice(-8)) {
      if (chatSeenRef.current.has(m.id)) continue;
      chatSeenRef.current.add(m.id);
      if (m.senderKind === 'ai' && m.senderId) {
        setTalks((t) => ({ ...t, [m.senderId]: { name: m.senderName, text: m.content, at: Date.now() } }));
      }
    }
  }, [monoRoom, monoChat]);

  // AI 归属代跑（出狱/建房/买地/掷骰）+ 看门狗
  const aiRanRef = useRef('');
  const watchRef = useRef('');
  const profileCache = useRef<Record<string, MonoProfile>>({});
  useEffect(() => {
    if (!monoRoom || monoRoom.status !== 'playing' || !mono) return;
    const myAi = monoRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    const ai = myAi.find((a) => a.id === mono.turnRowId);
    if (ai) {
      const key = `${monoRoom.id}:${mono.turnSeq}:${mono.phase}`;
      if (aiRanRef.current !== key) {
        aiRanRef.current = key;
        const member: GameAiMemberLite = { id: ai.id, name: ai.name, localCharId: ai.localCharId, snapshot: ai.snapshot };
        const profOf = async (): Promise<MonoProfile> => {
          if (profileCache.current[ai.id]) return profileCache.current[ai.id];
          const p = await gameMonoProfile(member).catch(() => ({ style: 'normal' as const, label: '常规' }));
          profileCache.current[ai.id] = p;
          return p;
        };
        void (async () => {
          await sleep(1000 + Math.random() * 900);
          const ps = mono.players[ai.id];
          if (!ps || ps.out) return;
          // 1) 出狱决策
          if (mono.phase === 'turn' && ps.jailTurns > 0) {
            const prof = await profOf();
            const plan = gameMonoJailPlan(prof, ps.jailTurns, ps.jailCards);
            if (plan !== 'roll') {
              await onlineApi.gameMonoJail(monoRoom.id, ai.id, plan).catch(() => undefined);
              await sleep(600);
            }
          }
          // 2) 建房（挑一组里房最少的一块，只建一栋——服务端校验均匀）
          if (mono.phase === 'turn') {
            const prof = await profOf();
            if (gameMonoWantsBuild(prof, ps.cash, 200)) {
              for (const [k, pr] of Object.entries(mono.props)) {
                if (pr.owner !== ai.id || pr.houses >= 5 || pr.mortgaged) continue;
                const t = monoTile(Number(k));
                if (t.kind !== 'prop' || !t.group || !t.houseCost) continue;
                const group = MONO_GROUP_TILES[t.group] ?? [];
                const full = group.every((x) => mono.props[String(x)]?.owner === ai.id);
                const minH = Math.min(...group.map((x) => mono.props[String(x)]?.houses ?? 0));
                if (full && pr.houses <= minH && ps.cash >= t.houseCost) {
                  await onlineApi.gameMonoBuild(monoRoom.id, ai.id, Number(k)).catch(() => undefined);
                  await sleep(700);
                  break;
                }
              }
            }
          }
          // 3) 买地 / 掷骰
          if (mono.phase === 'buy') {
            const t = monoTile(mono.buyTile ?? 0);
            const group = t.group ? MONO_GROUP_TILES[t.group] ?? [] : [];
            const groupOwned = group.filter((x) => mono.props[String(x)]?.owner === ai.id).length;
            const groupBlocked = group.some((x) => { const o = mono.props[String(x)]?.owner; return !!o && o !== ai.id; });
            const prof = await profOf();
            const want = gameMonoBuyDecision(prof, { price: t.price ?? 0, cash: ps.cash, groupOwned, groupTotal: group.length, groupBlocked });
            await onlineApi.gameMonoBuy(monoRoom.id, ai.id, want).catch(() => undefined);
          } else if (mono.phase === 'turn') {
            await onlineApi.gameMonoRoll(monoRoom.id, ai.id).catch(() => undefined);
          }
        })();
      }
    }
    // 看门狗（谁的浏览器先到点谁点；服务端权威 phaseAt 校验）
    const limit = MONO_PHASE_SECONDS[mono.phase] ?? 45;
    const leftMs = mono.phaseAt + limit * 1000 - Date.now();
    const wKey = `${monoRoom.id}:${mono.turnSeq}:${mono.phase}`;
    if (leftMs <= 0 && watchRef.current !== wKey) {
      watchRef.current = wKey;
      void onlineApi.gameMonoTimeup(monoRoom.id).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monoRoom, mono]);

  // 事件 → 我的 AI 按人设冒话（气泡 + 聊天）
  const aiTalkRef = useRef('');
  useEffect(() => {
    if (!monoRoom || monoRoom.status !== 'playing' || !mono) return;
    const myAi = monoRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    if (myAi.length === 0 || !mono.lastEvent) return;
    const evKey = `${monoRoom.id}:${mono.turnSeq}:${mono.lastEvent.slice(0, 12)}`;
    if (aiTalkRef.current === evKey) return;
    aiTalkRef.current = evKey;
    if (Math.random() > 0.45) return;
    const ai = myAi[Math.floor(Math.random() * myAi.length)];
    const member: GameAiMemberLite = { id: ai.id, name: ai.name, localCharId: ai.localCharId, snapshot: ai.snapshot };
    void (async () => {
      const segs = await gameAiChatReply(member, {
        gameName: '大富翁',
        gameContext: `大富翁牌局最新事件：${mono.lastEvent}（我现金 ${mono.players[ai.id]?.cash ?? '?'}）`,
        history: monoChat.slice(-16).map((m) => ({ name: m.senderName || '牌友', text: m.content, from: (m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system') as 'ai' | 'user' | 'system' })),
        trigger: { name: '系统', text: mono.lastEvent, from: 'system' },
        roster: monoRoom.members.map((m) => `${m.name}（${m.kind === 'ai' ? 'AI牌友' : '真人'}）`).join('、'),
      }, { replyCount: 1 }).catch(() => [] as string[]);
      if (segs.length > 0) {
        const res = await onlineApi.gameChatSendAi(monoRoom.id, ai.id, 'text', segs[0].slice(0, 40)).catch(() => null);
        if (res) useOnline.getState().appendMsg(res.message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monoRoom, mono]);

  // 联机记档（一次性）
  const onlineRecordedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!monoRoom || monoRoom.status !== 'ended') return;
    if (onlineRecordedRef.current === monoRoom.id) return;
    onlineRecordedRef.current = monoRoom.id;
    try {
      const result = (monoRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number; netWorth?: number; props?: number; cash?: number }> };
      const myMember = monoRoom.members.find((m) => m.isMe);
      const mine = result.ranking?.find((x) => myMember && x.memberId === myMember.id);
      recordGameResult({
        kind: 'monopoly',
        rank: mine?.rank ?? 2,
        total: monoRoom.members.length,
        delta: (mine?.rank ?? 2) === 1 ? 10 + monoRoom.members.length * 3 : 2,
        outcome: mine?.rank === 1 ? 'win' : 'loss',
        players: monoRoom.members.filter((m) => !m.isMe).map((m) => ({ name: m.name, avatar: m.avatar || undefined })),
        note: `联机 · 第 ${mine?.rank ?? '?'} 名 · 资产 ${mine?.netWorth ?? 0} · 地皮 ${mine?.props ?? 0} 块`,
      });
    } catch { /* 记档不影响结算 */ }
  }, [monoRoom]);

  // ================= 联机房·等待大厅 =================
  if (monoRoom && monoRoom.status === 'waiting') {
    const seats = [...monoRoom.members].sort((a, b) => a.seat - b.seat);
    const iAmHost = monoRoom.hostUserId === (useOnline.getState().me?.userId ?? '');
    const canAdd = seats.length < 5;
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: monoRoom.id }).catch(() => undefined); }} aria-label="退出联机房" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">大富翁 · 联机房</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55">2-5 人桌 · 孤家寡人自动补 AI</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70"><Landmark className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} /></span>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          <div className="mt-2 flex flex-col gap-2">
            {seats.map((m) => (
              <div key={m.id} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/70 bg-white/85 px-4 py-3">
                {m.avatar ? <img src={m.avatar} alt="" className="h-10 w-10 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-[#C6D97E] text-[14px] font-black ring-2 ring-[#2b2620]">{(m.name || '友').slice(0, 1)}</span>}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-black">{m.name}{m.isMe ? '（我）' : ''}</p>
                  <p className="text-[10px] font-bold text-[#2b2620]/45">{m.kind === 'ai' ? 'AI 牌友 · 按人设玩钱' : '同桌'}</p>
                </div>
                {m.userId === monoRoom.hostUserId && <span className="rounded-full bg-[#F5C86E] px-2 py-0.5 text-[10px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">房主</span>}
                {m.kind === 'ai' && iAmHost && (
                  <button type="button" onClick={() => { void monoRoomAction('removeMember', { memberRowId: m.id }); }} className="rounded-full border-2 border-[#2b2620]/20 px-2 py-0.5 text-[10px] font-black text-[#2b2620]/50 active:scale-95">请离桌</button>
                )}
              </div>
            ))}
          </div>
          <div className="relative mt-4 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 pb-3 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">玩法 · 五步看懂</span>
            <ol className="mt-1 flex flex-col gap-1 text-[12px] font-bold leading-relaxed text-[#4A4234]">
              <li>[一] 起步：每人 1500，掷两颗骰子顺时针走，经过起点领 200</li>
              <li>[二] 买地：停在无主地皮可以按标价买下（不买不拍卖）</li>
              <li>[三] 收租：踩别人地要付租金；房子/旅馆越多租越贵</li>
              <li>[四] 建房：集齐全套同色地才能盖房，要盖得均匀；4 栋换 1 旅馆</li>
              <li>[五] 破产：付不起自动卖房→抵押，还不行就出局；撑到最后就是赢家</li>
              <li className="text-[#A0522D]">双骰再掷一次；三连双骰直接坐牢（蹲牢不收租）</li>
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
            <button type="button" data-testid="mono-online-start" disabled={roomBusy} onClick={() => { hapticCard(); void onlineApi.gameCall('start', { roomId: monoRoom.id }).then((r) => { const rr = r as { room?: GameRoomView }; if (rr?.room) useOnline.getState().setGameRoom(rr.room); }).catch((e: Error) => showToast(e.message || '开局失败')); }} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
              <Swords className="mr-1.5 inline h-4 w-4" strokeWidth={2.3} />开始对局（{seats.length} 人在桌{seats.length < 2 ? ' · 自动补 AI' : ''}）
            </button>
          ) : (
            <p className="mt-3 text-center text-[12px] font-bold text-[#2b2620]/50">等房主开局…</p>
          )}
          {toast && <Toast text={toast} />}
        </div>
        {inviteSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setInviteSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4" onClick={(e) => e.stopPropagation()}>
              <p className="text-center text-[14px] font-black">邀请好友进房</p>
              <div className="mt-3 flex flex-col gap-2">
                {(useOnline.getState().friends ?? []).map((f) => (
                  <button key={f.userId} type="button" onClick={() => { void onlineApi.gameInvite(monoRoom.id, f.userId).then(() => showToast(`已邀请 ${f.nickname || '好友'}`)).catch(() => showToast('邀请失败')); setInviteSheet(false); }} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/85 px-4 py-2.5 text-left transition active:scale-[0.98]">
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
        {aiSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setAiSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4" onClick={(e) => e.stopPropagation()}>
              <p className="text-center text-[14px] font-black">拉 AI 牌友上桌（按人设玩钱）</p>
              <div className="mt-3 flex flex-col gap-2">
                {candidates.map((c) => (
                  <button key={c.id} type="button" disabled={roomBusy} onClick={() => {
                    hapticCard();
                    void onlineApi.gameAddAi(monoRoom.id, {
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
                    void onlineApi.gameAddAi(monoRoom.id, { name: STRANGER_POOL[Math.floor(Math.random() * STRANGER_POOL.length)].name, persona: STRANGER_POOL[0].persona }).then(() => showToast('陌生人牌友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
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

  // ================= 联机房·对局 =================
  if (monoRoom && monoRoom.status === 'playing' && mono) {
    const members = [...monoRoom.members].sort((a, b) => a.seat - b.seat);
    const myMember = members.find((m) => m.isMe) ?? null;
    const seatColorOfKey = (key: string): string => {
      const idx = members.findIndex((m) => m.id === key);
      return SEAT_COLORS[Math.max(0, idx) % SEAT_COLORS.length];
    };
    const seatOf = (m: { id: string; name: string; avatar: string; isMe: boolean; kind: string }): MonoSeatInfo => ({
      key: m.id, name: m.isMe ? '你' : m.name, avatar: m.avatar || null, color: seatColorOfKey(m.id), isMe: m.isMe, isAi: m.kind === 'ai',
      cash: mono.players[m.id]?.cash ?? 0, pos: mono.players[m.id]?.pos ?? 0, out: mono.players[m.id]?.out ?? false,
      jailTurns: mono.players[m.id]?.jailTurns ?? 0, jailCards: mono.players[m.id]?.jailCards ?? 0,
      propCount: mono.players[m.id]?.propCount ?? 0, netWorth: mono.players[m.id]?.netWorth ?? 0,
      isTurn: mono.turnRowId === m.id && !mono.players[m.id]?.out,
    });
    const seats = members.map(seatOf);
    const meSeat = myMember ? seatOf(myMember) : { key: 'me', name: '你', avatar: profile.avatar, isMe: true, isAi: false, color: SEAT_COLORS[0], cash: 0, pos: 0, out: false, jailTurns: 0, jailCards: 0, propCount: 0, netWorth: 0, isTurn: false } as MonoSeatInfo;
    const myTurnNow = !!myMember && mono.turnRowId === myMember.id && !mono.players[myMember.id]?.out;
    const avatarById = new Map(members.map((m) => [m.id, m.avatar]));
    const chatLines: MonoChatLine[] = monoChat.map((m) => ({
      id: m.id, name: m.senderName || '牌友', text: m.content,
      system: m.kind === 'system' || m.senderKind === 'system',
      me: m.senderId === myMember?.id,
      avatar: m.senderId ? avatarById.get(m.senderId) ?? null : null,
    }));
    return (
      <MonoBoard
        st={mono}
        seats={seats}
        me={meSeat}
        deadlineMs={mono.phaseAt + (MONO_PHASE_SECONDS[mono.phase] ?? 45) * 1000}
        myTurn={myTurnNow}
        busy={roomBusy}
        talks={talks}
        drawer={(
          <ChatDrawer
            chat={chatLines}
            input={onlineChatInput}
            onInput={setOnlineChatInput}
            onSend={() => {
              if (!onlineChatInput.trim() || !myMember) return;
              const text = onlineChatInput.trim().slice(0, 60);
              void onlineApi.gameChatSend(monoRoom.id, 'text', text).then((r) => {
                useOnline.getState().appendMsg(r.message);
                setTalks((t) => ({ ...t, [myMember.id]: { name: '你', text: text.slice(0, 20), at: Date.now() } }));
                setOnlineChatInput('');
              }).catch(() => undefined);
            }}
          />
        )}
        onBack={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: monoRoom.id }).catch(() => undefined); }}
        onRoll={() => { sndThud(gate); void monoRoomAction('monoRoll', { memberRowId: myMember?.id }); }}
        onBuy={(want) => { if (want) sndWcScore(gate); void monoRoomAction('monoBuy', { memberRowId: myMember?.id, want }); }}
        onBuild={(tile) => { sndWcFlip(gate); void monoRoomAction('monoBuild', { memberRowId: myMember?.id, tile }); }}
        onJail={(how) => void monoRoomAction('monoJail', { memberRowId: myMember?.id, how })}
        onTileInfo={(idx) => showToast(tileBrief(idx, mono.props))}
      />
    );
  }

  // ================= 联机房·结算 =================
  if (monoRoom && monoRoom.status === 'ended') {
    const result = (monoRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number; netWorth?: number; props?: number; cash?: number }>; winnerName?: string };
    const myMember = monoRoom.members.find((m) => m.isMe);
    const myRank = result.ranking?.find((x) => myMember && x.memberId === myMember.id)?.rank ?? 0;
    return (
      <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
        <ConfettiBurst burst={myRank === 1 ? 1 : 0} />
        <div className="wc-in w-full max-w-[360px]">
          <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E]"><Landmark className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} /></span>
            <div>
              <p className="text-[16px] font-black">{myRank === 1 ? '你没破产，笑到最后！' : '你破产离场…'}</p>
              <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50">最后的赢家：{result.winnerName || '?'}</p>
            </div>
          </div>
          <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-[#F5E6C4] p-3.5 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
            <p className="text-[12px] font-black text-[#5b4212]">名次（按破产先后）</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {(result.ranking ?? []).map((r) => (
                <div key={r.memberId} className="flex items-center justify-between rounded-xl bg-white/85 px-3 py-2" data-testid="mono-online-rank-row">
                  <span className="text-[13.5px] font-black">{r.rank}. {r.name}{myMember && r.memberId === myMember.id ? '（我）' : ''}</span>
                  <span className="text-[10.5px] font-black text-[#A0522D]">资产 {r.netWorth ?? 0} · 地皮 {r.props ?? 0}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => { hapticCard(); void monoRoomAction('restart'); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
              <RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局
            </button>
            <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: monoRoom.id }).catch(() => undefined); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">退出</button>
          </div>
        </div>
        {toast && <Toast text={toast} />}
      </div>
    );
  }

  // ================= 单机（局内） =================
  return (
    <LocalGame
      phase={phase}
      setPhase={setPhase}
      candidates={candidates}
      picked={picked}
      setPicked={setPicked}
      profile={profile}
      aiReady={aiReady}
      gate={gate}
      showToast={showToast}
      toast={toast}
      sound={sound}
      setSound={setSound}
      closeApp={closeApp}
      onCreateRoom={() => { hapticCard(); void monoCreateRoom(); }}
      onMatch={() => { hapticCard(); void monoMatch(); }}
      roomBusy={roomBusy}
    />
  );
}

/** 地皮简介（点击格子弹 toast） */
function tileBrief(idx: number, props: Record<string, { owner: string; houses: number; mortgaged: boolean }>): string {
  const def = monoTile(idx);
  const p = props[String(idx)];
  if (def.kind === 'prop' || def.kind === 'station' || def.kind === 'utility') {
    const rent = def.kind === 'prop' && def.rent
      ? `租 [${def.rent.slice(0, 3).join('/')}…]`
      : def.kind === 'station' ? '租 25/50/100/200（按站数）' : '租 = 骰点 ×4/×10';
    return `${def.name} ¥${def.price} · ${rent}${p?.owner ? ` · 已有主${p.mortgaged ? '（抵押中）' : p.houses === 5 ? ' 🏨' : p.houses > 0 ? ` 🏠×${p.houses}` : ''}` : ' · 无主'}`;
  }
  return def.name;
}

// ===================== 单机对局 =====================

interface LocalGameProps {
  phase: 'setup' | 'play';
  setPhase: (p: 'setup' | 'play') => void;
  candidates: ContactRecord[];
  picked: string[];
  setPicked: (v: string[]) => void;
  profile: { name?: string | null; avatar?: string | null };
  aiReady: boolean;
  gate: () => boolean;
  showToast: (m: string) => void;
  toast: string;
  sound: boolean;
  setSound: (v: boolean) => void;
  closeApp: () => void;
  onCreateRoom: () => void;
  onMatch: () => void;
  roomBusy: boolean;
}

interface LocalPlayer { id: string; name: string; avatar: string | null; contact?: ContactRecord }

function LocalGame(p: LocalGameProps) {
  const { phase, setPhase, candidates, picked, setPicked, profile, aiReady, gate, showToast, toast, setSound, closeApp, onCreateRoom, onMatch, roomBusy } = p;
  const [players, setPlayers] = useState<LocalPlayer[]>([]);
  const [st, setSt] = useState<MonoState | null>(null);
  const [burst, setBurst] = useState(0);
  const [talks, setTalks] = useState<Record<string, MonoTalk>>({});
  const [chat, setChat] = useState<MonoChatLine[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [end, setEnd] = useState<{ win: boolean } | null>(null);
  const [deadline, setDeadline] = useState(0);
  const busyRef = useRef(false);
  const stRef = useRef<MonoState | null>(null);
  stRef.current = st;
  const profileCache = useRef<Record<string, MonoProfile>>({});

  const nameMap = useCallback((): Record<string, string> => {
    const m: Record<string, string> = { me: profile.name?.trim() || '你' };
    for (const pl of players) m[pl.id] = pl.name;
    return m;
  }, [players, profile.name]);

  /** 拷贝一份状态跑 core 函数（core 原地改） */
  const apply = useCallback((fn: (s: MonoState) => void): void => {
    const cur = stRef.current;
    if (!cur) return;
    const s = JSON.parse(JSON.stringify(cur)) as MonoState;
    monoNameResolver((id) => nameMap()[id] ?? id);
    fn(s);
    stRef.current = s;
    setSt(s);
  }, [nameMap]);

  const settleIfOver = useCallback((): boolean => {
    const s = stRef.current;
    if (!s) return false;
    const winner = monoWinner(s);
    if (!winner) return false;
    setEnd({ win: winner === 'me' });
    setBurst((b) => b + 1);
    if (winner === 'me') { sndConfetti(gate); hapticWin(); } else { sndThud(gate); }
    try {
      const ranking = monoRanking(s, (id) => nameMap()[id] ?? id);
      const mine = ranking.find((r) => r.rowId === 'me');
      recordGameResult({
        kind: 'monopoly',
        rank: mine?.rank ?? 2,
        total: players.length,
        delta: mine?.rank === 1 ? 10 + players.length * 3 : 2,
        outcome: mine?.rank === 1 ? 'win' : 'loss',
        players: players.filter((x) => x.id !== 'me').map((x) => ({ name: x.name, avatar: x.avatar || undefined })),
        note: `单机 · 第 ${mine?.rank ?? '?'} 名 · 资产 ${mine?.netWorth ?? 0} · 地皮 ${mine?.props ?? 0} 块`,
      });
    } catch { /* 记档不影响游戏 */ }
    return true;
  }, [players, nameMap, gate]);

  const startGame = useCallback((matchStrangers: boolean) => {
    const aiPlayers: LocalPlayer[] = picked
      .map((cid) => candidates.find((c) => c.id === cid))
      .filter((c): c is ContactRecord => !!c)
      .map((c) => ({ id: `ai-${c.id}`, name: displayNameOf(c, 'wx') || c.name, avatar: avatarFor(c, 'wx'), contact: c }));
    if (matchStrangers && aiPlayers.length < 3) {
      const pool = [...STRANGER_POOL];
      while (aiPlayers.length < 3) {
        const st0 = pool.splice(Math.floor(Math.random() * pool.length), 1)[0] ?? STRANGER_POOL[aiPlayers.length % STRANGER_POOL.length];
        aiPlayers.push({ id: `ai-x${aiPlayers.length}`, name: st0.name, avatar: null, contact: { id: `stranger-${st0.name}`, kind: 'char', name: st0.name, persona: st0.persona } as unknown as ContactRecord });
      }
    }
    const me: LocalPlayer = { id: 'me', name: profile.name?.trim() || '你', avatar: profile.avatar ?? null };
    const ps = [me, ...aiPlayers];
    if (ps.length < 2) { showToast('至少要一位对手（AI 牌友或一键 4 人桌）'); return; }
    setPlayers(ps);
    const map: Record<string, string> = {};
    for (const pl of ps) map[pl.id] = pl.name;
    monoNameResolver((id) => map[id] ?? id);
    const init = monoInit(ps.map((x) => x.id));
    stRef.current = init;
    setSt(init);
    setTalks({});
    setChat([]);
    setEnd(null);
    setDeadline(0);
    busyRef.current = false;
    profileCache.current = {};
    setPhase('play');
  }, [picked, candidates, profile.name, profile.avatar, setPhase, showToast]);

  /** AI 按人设冒话（单机走 callSoupLlm 人设提示词；LLM 挂了=沉默） */
  const aiSay = useCallback(async (pl: LocalPlayer, event: string): Promise<string> => {
    if (!aiReady || !pl.contact) return '';
    try {
      let sys = '';
      try {
        sys = buildPersonaSystemPrompt(pl.contact, { userName: profile.name || null, ownerName: null, channel: '大富翁', extraRules: ['正在玩大富翁（掷骰买地收租建房破产），发言贴合牌局'] });
      } catch { sys = `你是「${pl.name}」，性格：${pl.contact.persona ?? ''}`; }
      const out = await callSoupLlm([
        { role: 'system', content: `${sys}\n\n你们在玩大富翁。牌局事件：${event}。以你的口吻说一句 16 字内的短话（得瑟/心疼/吐槽都行），只输出这句话。` },
        { role: 'user', content: '说话' },
      ]);
      if (out && out.trim()) return out.trim().slice(0, 24);
    } catch { /* 沉默 */ }
    return '';
  }, [aiReady, profile.name]);

  const say = useCallback((pl: LocalPlayer, text: string): void => {
    setTalks((t) => ({ ...t, [pl.id]: { name: pl.name, text, at: Date.now() } }));
    setChat((c) => [...c, { id: `l${Date.now()}`, name: pl.name, text, avatar: pl.avatar }]);
  }, []);

  // ---- AI 回合驱动 ----
  useEffect(() => {
    if (phase !== 'play' || !st || end || st.phase === 'over') return;
    const cur = players.find((x) => x.id === st.turnRowId);
    if (!cur || cur.id === 'me' || st.players[cur.id]?.out) return;
    if (busyRef.current) return;
    busyRef.current = true;
    void (async () => {
      await sleep(900 + Math.random() * 900);
      const s = stRef.current;
      if (!s || s.turnRowId !== cur.id) { busyRef.current = false; return; }
      const member: GameAiMemberLite = { id: cur.id, name: cur.name, localCharId: cur.contact?.id ?? null, snapshot: (cur.contact ?? {}) as Record<string, unknown> };
      if (!profileCache.current[cur.id]) {
        profileCache.current[cur.id] = await gameMonoProfile(member).catch(() => ({ style: 'normal' as const, label: '常规' }));
      }
      const prof = profileCache.current[cur.id];
      const ps = s.players[cur.id];
      if (ps.jailTurns > 0 && s.phase === 'turn') {
        const plan = gameMonoJailPlan(prof, ps.jailTurns, ps.jailCards);
        if (plan !== 'roll') { apply((x) => { void monoLeaveJail(x, cur.id, plan); }); await sleep(500); }
      }
      const s2 = stRef.current;
      if (!s2) { busyRef.current = false; return; }
      if (s2.phase === 'turn' && gameMonoWantsBuild(prof, s2.players[cur.id].cash, 200)) {
        for (const [k, pr] of Object.entries(s2.props)) {
          if (pr.owner !== cur.id || pr.houses >= 5 || pr.mortgaged) continue;
          const t = monoTile(Number(k));
          if (t.kind !== 'prop' || !t.group || !t.houseCost) continue;
          const group = MONO_GROUP_TILES[t.group] ?? [];
          const full = group.every((x) => s2.props[String(x)]?.owner === cur.id);
          const minH = Math.min(...group.map((x) => s2.props[String(x)]?.houses ?? 0));
          if (full && pr.houses <= minH && s2.players[cur.id].cash >= t.houseCost) {
            apply((x) => { void monoBuild(x, cur.id, Number(k)); });
            const line = await aiSay(cur, `我在「${t.name}」盖了第 ${pr.houses + 1} 栋房（花 ${t.houseCost}）`);
            if (line) say(cur, line);
            await sleep(700);
            break;
          }
        }
      }
      const s3 = stRef.current;
      if (!s3) { busyRef.current = false; return; }
      if (s3.phase === 'buy' && s3.turnRowId === cur.id) {
        const t = monoTile(s3.buyTile ?? 0);
        const group = t.group ? MONO_GROUP_TILES[t.group] ?? [] : [];
        const groupOwned = group.filter((x) => s3.props[String(x)]?.owner === cur.id).length;
        const groupBlocked = group.some((x) => { const o = s3.props[String(x)]?.owner; return !!o && o !== cur.id; });
        const want = gameMonoBuyDecision(prof, { price: t.price ?? 0, cash: s3.players[cur.id].cash, groupOwned, groupTotal: group.length, groupBlocked });
        apply((x) => { void monoBuy(x, cur.id, want); });
        if (want) {
          const line = await aiSay(cur, `我花 ${t.price} 买下了「${t.name}」`);
          if (line) say(cur, line);
        }
      } else if (s3.phase === 'turn' && s3.turnRowId === cur.id) {
        apply((x) => { void monoRoll(x, cur.id); });
        sndThud(gate);
        const ev = stRef.current?.lastEvent ?? '';
        if (Math.random() < 0.4) {
          const line = await aiSay(cur, ev || '我掷了骰子');
          if (line) say(cur, line);
        }
      }
      const s4 = stRef.current;
      if (s4 && s4.phase !== 'buy' && s4.turnRowId === cur.id) {
        apply((x) => { void monoAutoAdvance(x); });
      }
      busyRef.current = false;
      if (settleIfOver()) return;
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, st, end, players]);

  // ---- 我的环节计时（turn 45s / buy 20s；超时系统代掷/代不买） ----
  useEffect(() => {
    if (phase !== 'play' || !st || end || st.phase === 'over') { setDeadline(0); return; }
    const myTurn = st.turnRowId === 'me' && !st.players.me?.out;
    if (myTurn) setDeadline(st.phaseAt + (MONO_PHASE_SECONDS[st.phase] ?? 45) * 1000);
    else setDeadline(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, st?.turnSeq, st?.phase, st?.turnRowId, end]);

  useEffect(() => {
    if (!deadline) return;
    const iv = window.setInterval(() => {
      if (Date.now() < deadline - 250) return;
      window.clearInterval(iv);
      const s = stRef.current;
      if (s && s.turnRowId === 'me' && !s.players.me?.out) {
        apply((x) => {
          const moved = monoAutoMove(x);
          void monoAutoAdvance(x);
          void moved;
        });
        setChat((c) => [...c, { id: `t${Date.now()}`, name: '系统', text: '时间到——系统替你走了这步', system: true }]);
      }
      setDeadline(0);
    }, 500);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline]);

  /** 我发牌桌聊天 → 随机一位活着的 AI 按人设回一句 */
  const sendChat = useCallback(() => {
    if (!chatInput.trim()) return;
    const text = chatInput.trim().slice(0, 60);
    setChat((c) => [...c, { id: `m${Date.now()}`, name: '你', text, me: true, avatar: profile.avatar ?? null }]);
    setTalks((t) => ({ ...t, me: { name: '你', text: text.slice(0, 20), at: Date.now() } }));
    setChatInput('');
    const alive = players.filter((x) => x.id !== 'me' && !stRef.current?.players[x.id]?.out);
    if (alive.length === 0) return;
    const ai = alive[Math.floor(Math.random() * alive.length)];
    void (async () => {
      await sleep(700 + Math.random() * 700);
      const line = await aiSay(ai, `牌桌上机主对大家说：「${text}」`);
      if (line) say(ai, line);
    })();
  }, [chatInput, players, profile.avatar, aiSay, say]);

  // ================= 开局页 =================
  if (phase === 'setup') {
    const toggle = (cid: string): void => {
      setPicked(picked.includes(cid) ? picked.filter((x) => x !== cid) : picked.length >= 4 ? picked : [...picked, cid]);
    };
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={closeApp} aria-label="大富翁，点按返回主界面" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">大富翁</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55">掷骰 · 买地 · 收租 · 谁先破产？</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70"><Landmark className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} /></span>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 联机入口 */}
          <div className="relative mt-2 rounded-2xl border-2 border-[#e67e22]/70 bg-[#FDF0E3] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#e67e22] px-3 py-[2px] text-[11px] font-black text-white ring-1 ring-[#2b2620]">联机对战</span>
            <p className="mt-1 text-[11.5px] font-bold leading-relaxed text-[#4A4234]">拉好友同桌 / 拉自己的 AI 角色按人设玩钱 / 匹配陌生人（15 秒凑不满自动补 AI 开局）。只有你一个人也直接开局。</p>
            <div className="mt-2.5 flex gap-2">
              <button type="button" data-testid="mono-online-create" disabled={roomBusy} onClick={onCreateRoom} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[12.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
                <Swords className="mr-1 inline h-3.5 w-3.5 text-[#e67e22]" strokeWidth={2.3} />创建联机房
              </button>
              <button type="button" data-testid="mono-online-match" disabled={roomBusy} onClick={onMatch} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-2.5 text-[12.5px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
                <Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />匹配陌生人
              </button>
            </div>
          </div>

          {/* 玩法卡 */}
          <div className="relative mt-3.5 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">🎲 五步看懂</span>
            <ol className="mt-1 flex flex-col gap-1.5 text-[12.5px] font-bold leading-relaxed text-[#4A4234]">
              <li>[一] 起步：每人 1500，掷两颗骰子顺时针走，经过起点领 200</li>
              <li>[二] 买地：停在无主地皮可按标价买下（本桌不买不拍卖）</li>
              <li>[三] 收租：踩别人的地付租金，房子/旅馆越多越贵</li>
              <li>[四] 建房：集齐全套同色地才能盖房，要盖得均匀；4 栋换 1 旅馆</li>
              <li>[五] 破产：付不起自动卖房→抵押，仍不够就出局；撑到最后赢</li>
              <li>🎲 双骰再掷一次；三连双骰直接坐牢（蹲牢不收租）</li>
            </ol>
          </div>

          {/* AI 牌友 */}
          <p className="mb-1.5 mt-4 px-1 text-[12px] font-black text-[#2b2620]/60">邀请 AI 牌友（1-4 位 · 按人设玩钱）</p>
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
          {candidates.length === 0 && <p className="py-4 text-center text-[11.5px] font-bold text-[#2b2620]/45">没有 AI 角色联系人也没关系——直接点下方「一键 4 人桌」开局</p>}

          <button type="button" data-testid="mono-match" onClick={() => startGame(true)} className="mt-4 w-full rounded-full border-2 border-[#2b2620] bg-white py-3 text-[15px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none">
            <Users className="mr-1.5 inline h-4 w-4 text-[#A0522D]" strokeWidth={2.3} />一键 4 人桌（补陌生人 AI）
          </button>
          <button type="button" data-testid="mono-start" onClick={() => startGame(false)} disabled={picked.length === 0} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
            <Swords className="mr-1.5 inline h-4 w-4" strokeWidth={2.3} />和挑好的牌友开局（{picked.length + 1} 人桌）
          </button>
        </div>
        {toast && <Toast text={toast} />}
      </div>
    );
  }

  // ================= 单机牌局 =================
  if (!st || players.length === 0) return null;
  const nameOfLocal = (id: string): string => nameMap()[id] ?? id;
  const seatOfLocal = (pl: LocalPlayer, i: number): MonoSeatInfo => ({
    key: pl.id, name: pl.id === 'me' ? '你' : pl.name, avatar: pl.avatar, color: SEAT_COLORS[i % SEAT_COLORS.length], isMe: pl.id === 'me', isAi: pl.id !== 'me',
    cash: st.players[pl.id]?.cash ?? 0, pos: st.players[pl.id]?.pos ?? 0, out: st.players[pl.id]?.out ?? false,
    jailTurns: st.players[pl.id]?.jailTurns ?? 0, jailCards: st.players[pl.id]?.jailCards ?? 0,
    propCount: Object.values(st.props).filter((x) => x.owner === pl.id && !x.mortgaged).length,
    netWorth: 0,
    isTurn: st.turnRowId === pl.id && !st.players[pl.id]?.out,
  });
  const seats = players.map(seatOfLocal);
  const meSeat = seatOfLocal(players[0], 0);

  return (
    <>
      <MonoBoard
        st={st}
        seats={seats}
        me={meSeat}
        deadlineMs={deadline}
        myTurn={st.turnRowId === 'me' && !st.players.me?.out}
        talks={talks}
        drawer={(
          <ChatDrawer
            chat={chat}
            input={chatInput}
            onInput={setChatInput}
            onSend={sendChat}
          />
        )}
        onBack={() => { setPhase('setup'); setEnd(null); stRef.current = null; setSt(null); }}
        onRoll={() => { sndThud(gate); apply((x) => { void monoRoll(x, 'me'); void monoAutoAdvance(x); }); if (!settleIfOver()) { const ev = stRef.current?.lastEvent ?? ''; void ev; } }}
        onBuy={(want) => { if (want) sndWcScore(gate); apply((x) => { void monoBuy(x, 'me', want); void monoAutoAdvance(x); }); }}
        onBuild={(tile) => { sndWcFlip(gate); apply((x) => { const r = monoBuild(x, 'me', tile); if (!r.ok) showToast(r.err); }); }}
        onJail={(how) => apply((x) => { const r = monoLeaveJail(x, 'me', how); if (!r.ok) showToast(r.err); })}
        onTileInfo={(idx) => showToast(tileBrief(idx, st.props))}
      />
      {/* 结算 */}
      {end && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
          <ConfettiBurst burst={burst} />
          <div className="wc-in w-full max-w-[360px]">
            <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E]"><Landmark className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} /></span>
              <div>
                <p className="text-[16px] font-black">{end.win ? '你没破产，笑到最后！' : '你破产离场…'}</p>
                <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50">共 {st.round} 轮</p>
              </div>
            </div>
            <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-[#F5E6C4] p-3.5 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
              <p className="text-[12px] font-black text-[#5b4212]">名次（按破产先后）</p>
              <div className="mt-2 flex flex-col gap-1.5">
                {monoRanking(st, nameOfLocal).map((r) => (
                  <div key={r.rowId} className="flex items-center justify-between rounded-xl bg-white/85 px-3 py-2" data-testid="mono-local-rank-row">
                    <span className="text-[13.5px] font-black">{r.rank}. {r.name}{r.rowId === 'me' ? '（我）' : ''}</span>
                    <span className="text-[10.5px] font-black text-[#A0522D]">资产 {r.netWorth} · 地皮 {r.props}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-4 flex gap-2.5">
              <button type="button" onClick={() => startGame(picked.length > 0 ? false : true)} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
                <RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局
              </button>
              <button type="button" onClick={() => { setPhase('setup'); setEnd(null); stRef.current = null; setSt(null); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">回开局页</button>
            </div>
          </div>
        </div>
      )}
      {toast && <Toast text={toast} />}
      <style>{monoCss}</style>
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

const monoCss = `
@keyframes mono-bubble-kf { 0% { transform: translateY(4px) scale(0.85); opacity: 0; } 12% { transform: translateY(0) scale(1); opacity: 1; } 88% { opacity: 1; } 100% { opacity: 0; } }
@keyframes mono-turn-kf { 0%, 100% { box-shadow: 0 0 0 0 rgba(245,198,110,0.75); } 50% { box-shadow: 0 0 0 7px rgba(245,198,110,0); } }
@keyframes mono-pulse-kf { 0%, 100% { box-shadow: 3px 3px 0 rgba(43,38,32,0.85), 0 0 0 0 rgba(245,198,110,0.7); } 50% { box-shadow: 3px 3px 0 rgba(43,38,32,0.85), 0 0 0 10px rgba(245,198,110,0); } }
@keyframes mono-in-kf { from { transform: translateY(10px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
.wc-in { animation: mono-in-kf 0.35s ease-out both; }
.mono-bubble { animation: mono-bubble-kf 6.5s ease-out both; }
.mono-turn { animation: mono-turn-kf 1.2s ease-in-out infinite; }
.mono-pulse { animation: mono-pulse-kf 1.15s ease-in-out infinite; }
`;
