'use client';

/**
 * 跳一跳 App（v4.9.58 画布删除重建：GitHub 经典 Three.js 实现移植）。
 * 机主令「跳一跳删除重建一下，你去看看 github 有没有写好的，搬过来」：
 * - 画布引擎整体删除重建（旧自绘 2D 等轴测舍弃）→ 移植 GitHub 经典开源实现
 *   xmoyKing/jump《低配版“跳一跳”，基于 Three.js》（原作者 Jesse Luo / xmoyKing）：
 *   正交等距 3D + 棋子小人（锥台身+圆头）+ 长按蓄力压缩/松手抛物线 + 轴向踩边判定
 *   + 四向跌倒动画 + 相机缓动跟随（详见 src/lib/games/jumpjump3d.ts）；
 * - 关卡序列同步重制：严格左右交替的 L 形路线（微信原版观感，距离 1.6..2.45 倍边长）；
 * - 玩法口径不变：+1 / 完美中心连击 +2/4/6/8… / 特殊方块加分（音乐盒 +30、便利店
 *   +15、魔方 +10、井盖 +5）；单人挑战 / 多人房间（好友 + AI 同序列竞速）/ 匹配陌生人照旧；
 * - 赛后记忆写入 AI 记忆库照旧。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft, Crown, Plus, Dices, Bot, Trophy, Users, Play, LogOut, RefreshCw, Loader2, Swords, Sparkles,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { LandscapeStage } from '@/components/apps/game-landscape';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor } from '@/lib/ios/contacts-store';
import type { ContactRecord } from '@/lib/contacts';
import type { GameRoomView } from '@/lib/online/types';
import { pickStrangers, type StrangerProfile } from '@/lib/games/stranger-pool';
import {
  genSequence, aiTargetScore, type JjSequence,
} from '@/lib/games/jumpjump';
import { JumpJump3D } from '@/lib/games/jumpjump3d';
import { gameMemoryWrite } from '@/lib/games/game-ai';

type Screen = 'home' | 'lobby' | 'solo' | 'room';

// ---------------- 轻音效（WebAudio，首次交互后启用） ----------------
let audioCtx: AudioContext | null = null;
function ensureAudio(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}
function tone(freqs: number[], dur = 0.16, gain = 0.05, type: OscillatorType = 'sine', gap = 0.085): void {
  const ctx = ensureAudio();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  freqs.forEach((f, i) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = f;
    const st = t0 + i * gap;
    g.gain.setValueAtTime(0.0001, st);
    g.gain.exponentialRampToValueAtTime(gain, st + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, st + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(st);
    osc.stop(st + dur + 0.05);
  });
}
const SND_PERFECT = (): void => tone([1318, 1568], 0.15, 0.05);
const SND_SPECIAL = (): void => tone([784, 1046, 1318], 0.22, 0.05);
const SND_JUMP = (): void => tone([320, 420], 0.06, 0.02, 'triangle', 0.03);
const SND_DEAD = (): void => tone([196, 131, 87], 0.36, 0.07, 'triangle', 0.1);

export default function JumpJumpApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const [best, setBest] = useState(0);
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);
  const [sheet, setSheet] = useState<'none' | 'friends' | 'ai'>('none');
  const [busy, setBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number } | null>(null);

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.setTimeout(() => setToastMsg(''), 2000);
  }, []);

  useEffect(() => {
    const v = Number(localStorage.getItem('jj-best') ?? '0');
    if (Number.isFinite(v)) setBest(v);
  }, []);

  // 匹配成功（SSE 'matched' → gameRoom 落地）→ 关等待浮层自动进对局
  useEffect(() => {
    if (matchState && gameRoom?.kind === 'jumpjump') setMatchState(null);
  }, [gameRoom?.id, gameRoom?.kind, matchState]);

  // 进入时已有进行中的跳一跳房间 → 直接进房
  useEffect(() => {
    if (gameRoom?.kind === 'jumpjump' && screen === 'home') {
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'room');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind]);

  // 收到跳一跳邀请（灵动岛点击进 App）→ 自动接受
  useEffect(() => {
    if (gameInvite?.gameKind === 'jumpjump' && gameInvite.roomId) {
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
      const r = await onlineApi.gameCreate('jumpjump');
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
      const r = await onlineApi.gameMatch('jumpjump');
      if (r.room) {
        useOnline.getState().setGameRoom(r.room as GameRoomView);
        setScreen('room');
      } else {
        // 已入队：展示等待浮层（人数 + 倒计时 + 自动补 AI 说明）
        setMatchState({ open: true, players: r.players ?? 1, at: Date.now() });
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const cancelMatch = async (): Promise<void> => {
    await onlineApi.gameCancelMatch('jumpjump').catch(() => undefined);
    setMatchState(null);
    toast('已取消匹配');
  };

  const kindRoom = gameRoom?.kind === 'jumpjump' ? gameRoom : null;
  const inRoomLobby = (screen === 'lobby' || screen === 'home') && kindRoom && kindRoom.status === 'waiting';
  const inRoomPlaying = (screen === 'room' || screen === 'lobby') && kindRoom && (kindRoom.status === 'playing' || kindRoom.status === 'ended');

  return (
    <IOSScreen className="bg-[#eceff1] dark:bg-[#101013]">
      {toastMsg && (
        <div className="absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-[13px] text-white">{toastMsg}</div>
      )}
      {screen === 'home' && !kindRoom && (
        <HomeScreen
          best={best}
          busy={busy}
          authed={!!me}
          onCreate={createRoom}
          onSolo={() => setScreen('solo')}
          onMatch={matchStranger}
        />
      )}
      {screen === 'solo' && <SoloGame onExit={() => setScreen('home')} onBest={setBest} />}
      {inRoomLobby && <RoomLobby room={kindRoom} onToast={toast} onLeave={() => setScreen('home')} setSheet={setSheet} />}
      {inRoomPlaying && <RoomGame room={kindRoom} onExit={() => setScreen('home')} onToast={toast} />}
      {sheet !== 'none' && kindRoom && (
        <InviteSheet room={kindRoom} mode={sheet} onClose={() => setSheet('none')} onToast={toast} />
      )}
      {matchState?.open && (
        <GameMatchOverlay
          gameName="跳一跳"
          players={matchState.players}
          startedAt={matchState.at}
          onCancel={() => void cancelMatch()}
        />
      )}
    </IOSScreen>
  );
}

// ---------------- 首页（黄昏渐变 + 等轴测小景 + 三入口） ----------------
function HomeScreen({ best, busy, authed, onCreate, onSolo, onMatch }: {
  best: number; busy: boolean; authed: boolean;
  onCreate: () => void; onSolo: () => void; onMatch: () => void;
}) {
  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: 'linear-gradient(180deg, #2b2f55 0%, #4c4f86 46%, #8f6a96 78%, #e8927c 100%)' }}>
      {/* 星空 + 光晕装饰 */}
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'radial-gradient(ellipse 80% 30% at 50% 0%, rgba(255,255,255,0.10) 0%, transparent 60%), radial-gradient(ellipse 60% 26% at 82% 88%, rgba(255,214,150,0.22) 0%, transparent 70%)',
      }} />
      <div className="relative flex shrink-0 items-end justify-between px-5 pb-1 pt-[58px]">
        <div>
          <div className="text-[27px] font-black tracking-wide">
            <span className="bg-gradient-to-b from-[#ffffff] via-[#ffe9c9] to-[#ffb98a] bg-clip-text text-transparent drop-shadow-[0_2px_10px_rgba(255,180,130,0.35)]">跳一跳</span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-white/60">
            <Sparkles className="h-3 w-3 text-[#ffd88f]" /> 横屏画布 · 长按蓄力 · 完美连击
          </div>
        </div>
        <div className="rounded-2xl border border-white/15 bg-black/25 px-3.5 py-2 text-right backdrop-blur">
          <div className="flex items-center justify-end gap-1 text-[11px] text-white/60"><Trophy className="h-3.5 w-3.5 text-[#ffd88f]" /> 最高分</div>
          <div className="text-[22px] font-black tabular-nums text-white">{best}</div>
        </div>
      </div>

      {/* 等轴测小景（纯 SVG 装饰） */}
      <div className="relative mx-5 mt-3 overflow-hidden rounded-3xl border border-white/10 bg-black/20 px-4 py-4 backdrop-blur">
        <svg viewBox="0 0 320 132" className="h-[118px] w-full" aria-hidden="true">
          <defs>
            <linearGradient id="jjSky" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#3c3f6e" />
              <stop offset="1" stopColor="#8f6a96" />
            </linearGradient>
          </defs>
          <rect width="320" height="132" fill="url(#jjSky)" />
          {[[30, 18, 1.4], [70, 34, 1], [120, 14, 1.1], [200, 26, 1.3], [260, 16, 1], [292, 40, 1.2]].map(([x, y, r], i) => (
            <circle key={i} cx={x} cy={y} r={r} fill="#fff" opacity={0.7} />
          ))}
          <polygon points="0,86 46,58 96,86" fill="#2e3158" opacity="0.85" />
          <polygon points="210,90 262,52 320,90" fill="#2e3158" opacity="0.85" />
          {/* 方块 1（薄荷） */}
          <g transform="translate(58,62)">
            <polygon points="0,-18 26,-32 52,-18 26,-4" fill="#8fe3c8" />
            <polygon points="0,-18 26,-4 26,26 0,12" fill="#4db99a" />
            <polygon points="52,-18 26,-4 26,26 52,12" fill="#35907a" />
          </g>
          {/* 方块 2（琥珀·音乐盒） */}
          <g transform="translate(146,84)">
            <polygon points="0,-16 23,-29 46,-16 23,-3" fill="#ffd88f" />
            <polygon points="0,-16 23,-3 23,26 0,13" fill="#f2a65a" />
            <polygon points="46,-16 23,-3 23,26 46,13" fill="#d4813f" />
            <text x="11" y="-4" fontSize="11" fill="#7a4a1a" fontWeight="bold">♪</text>
          </g>
          {/* 方块 3（粉） */}
          <g transform="translate(226,58)">
            <polygon points="0,-14 20,-25 40,-14 20,-3" fill="#ffb3c1" />
            <polygon points="0,-14 20,-3 20,22 0,11" fill="#e86a8a" />
            <polygon points="40,-14 20,-3 20,22 40,11" fill="#c94f70" />
          </g>
          {/* 棋子（黑亮 + 高光） */}
          <g transform="translate(78,52)">
            <ellipse cx="2" cy="2" rx="9" ry="4" fill="#000" opacity="0.25" />
            <path d="M -8,0 Q -6,-16 -4,-22 L 4,-22 Q 6,-16 8,0 Z" fill="#232329" stroke="#7fe9ff" strokeWidth="1" strokeOpacity="0.55" />
            <circle cx="0" cy="-27" r="5.5" fill="#2f2f38" stroke="#7fe9ff" strokeWidth="1" strokeOpacity="0.55" />
            <circle cx="-2" cy="-29" r="1.6" fill="#fff" opacity="0.75" />
          </g>
        </svg>
        <div className="mt-1 flex items-center justify-center gap-3 text-[11px] text-white/55">
          <span>井盖 +5</span><span className="text-white/25">·</span><span>魔方 +10</span><span className="text-white/25">·</span><span>便利店 +15</span><span className="text-white/25">·</span><span>音乐盒 +30</span>
        </div>
      </div>

      <div className="relative flex-1 overflow-y-auto px-5 pb-10 pt-4">
        {/* 主入口：单人（日落金渐变大按钮） */}
        <button
          type="button"
          onClick={onSolo}
          className="relative flex w-full items-center gap-3.5 overflow-hidden rounded-3xl bg-gradient-to-b from-[#ffd88f] via-[#f2a65a] to-[#e07b4f] p-4 text-left shadow-[0_8px_24px_rgba(224,123,79,0.4)] active:scale-[0.98]"
        >
          <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse 60% 90% at 15% 0%, rgba(255,255,255,0.45), transparent 55%)' }} />
          <span className="relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#ff9a3d] to-[#e05a3a] shadow-inner">
            <Play className="h-6 w-6 text-white" />
          </span>
          <span className="relative min-w-0 flex-1">
            <span className="block text-[17.5px] font-black text-[#5b2e14]">单人挑战</span>
            <span className="mt-0.5 block text-[12px] font-medium text-[#7a4626]">横屏画布 · 长按蓄力起跳，刷新最高分</span>
          </span>
          <ChevronLeft className="relative h-5 w-5 rotate-180 text-[#8a5228]" />
        </button>

        <div className="mt-3.5 space-y-3">
          <button
            type="button"
            disabled={busy || !authed}
            onClick={onCreate}
            className="flex w-full items-center gap-3.5 rounded-3xl border border-white/12 bg-gradient-to-b from-[#5f63b8] to-[#464a92] p-4 text-left shadow-lg active:scale-[0.98] disabled:opacity-45"
          >
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/15">
              <Users className="h-6 w-6 text-white" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16.5px] font-bold text-white">多人房间</span>
              <span className="mt-0.5 block text-[12px] text-white/70">邀联机好友 + 自己的 AI 一起跳，实时比分</span>
            </span>
            {busy ? <Loader2 className="h-5 w-5 animate-spin text-white/80" /> : <ChevronLeft className="h-5 w-5 rotate-180 text-white/45" />}
          </button>
          <button
            type="button"
            disabled={busy || !authed}
            onClick={onMatch}
            className="flex w-full items-center gap-3.5 rounded-3xl border border-white/12 bg-gradient-to-b from-[#3fb98f] to-[#2b8f6f] p-4 text-left shadow-lg active:scale-[0.98] disabled:opacity-45"
          >
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/15">
              <Swords className="h-6 w-6 text-white" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16.5px] font-bold text-white">匹配陌生人</span>
              <span className="mt-0.5 block text-[12px] text-white/70">匹配全网玩家，人不够自动补 AI</span>
            </span>
            {busy ? <Loader2 className="h-5 w-5 animate-spin text-white/80" /> : <ChevronLeft className="h-5 w-5 rotate-180 text-white/45" />}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 房间大厅（深色玻璃 + 一键补 AI） ----------------
function RoomLobby({ room, onToast, onLeave, setSheet }: {
  room: GameRoomView; onToast: (m: string) => void; onLeave: () => void; setSheet: (s: 'none' | 'friends' | 'ai') => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const iAmHost = room.hostUserId === myUserId;
  const [busy, setBusy] = useState(false);
  const [filling, setFilling] = useState(false);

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
    } catch { /* 房间已散 */ }
    onLeave();
  };

  /** 一键补位：AI 联系人不够 → 拉 AI 路人凑到 3 人开局（机主令「AI 联系人不够也能匹配 AI」） */
  const quickFill = async (): Promise<void> => {
    const need = 3 - room.members.length;
    if (need <= 0) return;
    setFilling(true);
    try {
      const strangers = pickStrangers(need, room.members.map((m) => m.name));
      for (const s of strangers) {
        const r = await onlineApi.gameAddAi(room.id, {
          name: s.name, avatar: '', localCharId: null,
          persona: s.persona, expressStyle: s.expressStyle, occupation: s.occupation,
        });
        if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      }
      onToast('AI 路人已进房');
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setFilling(false);
    }
  };

  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: 'linear-gradient(180deg, #2b2f55 0%, #4c4f86 52%, #6d5590 100%)' }}>
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'radial-gradient(ellipse 90% 38% at 50% 8%, rgba(255,255,255,0.10) 0%, transparent 62%)',
      }} />
      <IOSNavBar
        title="跳一跳房间"
        large={false}
        left={
          <button type="button" aria-label="退出房间" onClick={() => void leave()} className="-ml-1 flex items-center text-[17px] text-white active:opacity-50">
            <LogOut className="h-5 w-5" /> 退出
          </button>
        }
        right={
          iAmHost && room.members.length >= 2 ? (
            <button type="button" disabled={busy} onClick={() => void start()} className="rounded-full bg-gradient-to-b from-[#ffd88f] to-[#f2a65a] px-3.5 py-1.5 text-[13px] font-bold text-[#5b2e14] shadow-md disabled:opacity-50">
              {busy ? '开局中…' : '开局'}
            </button>
          ) : null
        }
      />
      <div className="relative flex-1 overflow-y-auto px-4 pb-6">
        <div className="mt-2 rounded-2xl border border-white/10 bg-black/25 px-4 py-2.5 text-center text-[12.5px] text-white/80 backdrop-blur">
          成员 {room.members.length} 人（2~4 可玩）· 同一关卡序列竞速
        </div>
        <div className="mt-3 space-y-1 rounded-2xl border border-white/10 bg-black/25 p-2 backdrop-blur">
          {room.members.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-2 py-2.5">
              <AvatarImg src={m.avatar || undefined} name={m.name} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-medium text-white">
                  {m.name}
                  {m.isMe && <span className="ml-2 rounded bg-[#ffd88f]/20 px-1.5 py-0.5 text-[10px] text-[#ffd88f]">我</span>}
                  {m.kind === 'ai' && <span className="ml-2 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">AI</span>}
                </div>
                <div className="text-[11px] text-white/45">{m.kind === 'ai' ? '智能角色' : '联机玩家'} · 座位 {m.seat + 1}</div>
              </div>
              {iAmHost && room.status === 'waiting' && (
                <button type="button" aria-label={`移除 ${m.name}`} onClick={() => void onlineApi.gameRemoveMember(room.id, m.id).catch(() => undefined)} className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] text-white/70 active:opacity-60">
                  移除
                </button>
              )}
            </div>
          ))}
        </div>
        {iAmHost && (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <button type="button" onClick={() => setSheet('friends')} className="flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#5f63b8] to-[#464a92] py-3 text-[15px] font-bold text-white shadow-lg active:opacity-70">
                <Plus className="h-4 w-4" /> 邀请好友
              </button>
              <button type="button" onClick={() => setSheet('ai')} className="flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#3fb98f] to-[#2b8f6f] py-3 text-[15px] font-bold text-white shadow-lg active:opacity-70">
                <Bot className="h-4 w-4" /> 添加 AI
              </button>
            </div>
            {room.members.length < 3 && (
              <button
                type="button"
                disabled={filling}
                onClick={() => void quickFill()}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-[#ffd88f]/40 bg-[#ffd88f]/10 py-2.5 text-[14px] font-semibold text-[#ffd88f] active:opacity-70 disabled:opacity-50"
              >
                {filling ? <Loader2 className="h-4 w-4 animate-spin" /> : <Dices className="h-4 w-4" />}
                一键补位 · AI 路人凑到 3 人
              </button>
            )}
          </>
        )}
        {!iAmHost && (
          <div className="mt-4 text-center text-[13px] text-white/50">等待房主开局…</div>
        )}
      </div>
    </div>
  );
}

// ---------------- 邀请/添加 AI 浮层（好友 / 我的 AI + 路人补位） ----------------
function InviteSheet({ room, mode, onClose, onToast }: {
  room: GameRoomView; mode: 'friends' | 'ai'; onClose: () => void; onToast: (m: string) => void;
}) {
  const friends = useOnline((s) => s.friends);
  const [chars, setChars] = useState<ContactRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [strangers, setStrangers] = useState<StrangerProfile[]>(() => pickStrangers(8));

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

  const addAi = async (member: Record<string, unknown>, label: string): Promise<void> => {
    setBusy(true);
    try {
      const r = await onlineApi.gameAddAi(room.id, member);
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      onToast(`${label} 加入房间`);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end bg-black/50" onClick={onClose}>
      <div className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl border-t border-white/10 p-4 pb-[max(16px,env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()} style={{ background: 'linear-gradient(180deg, #34385f 0%, #26294a 100%)' }}>
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/20" />
        <div className="flex items-center justify-between px-1 pb-3">
          <div className="text-[17px] font-bold text-white">{mode === 'friends' ? '邀请联机好友' : '选择 AI 角色'}</div>
          <button type="button" aria-label="关闭" onClick={onClose} className="rounded-full bg-white/10 px-2.5 py-1 text-[12.5px] text-white/70">关闭</button>
        </div>
        {mode === 'friends' && (
          friends.length === 0
            ? <div className="py-8 text-center text-[13px] text-white/40">还没有联机好友，先去联机添加</div>
            : friends.map((f) => (
              <button
                key={f.userId}
                type="button"
                onClick={() => void inviteFriend(f.userId)}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-white/[0.06]"
              >
                <AvatarImg src={f.avatar || undefined} name={f.nickname} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium text-white">{f.nickname}</div>
                  <div className="text-[11px] text-white/45">{f.online ? '在线' : '离线'}</div>
                </div>
                <Plus className="h-4 w-4 text-[#7ce896]" />
              </button>
            ))
        )}
        {mode === 'ai' && (
          <>
            {chars.length === 0
              ? <div className="rounded-xl bg-black/20 px-3 py-3 text-center text-[13px] text-white/40">还没有 AI 角色联系人 · 下面的路人一样能凑局</div>
              : chars.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void addAi({
                    name: c.nickname || c.name, avatar: c.avatar ?? '', localCharId: c.id,
                    persona: c.persona, background: c.background, expressStyle: c.expressStyle,
                    customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
                    occupation: c.occupation, region: c.region, nickname: c.nickname,
                  }, c.nickname || c.name)}
                  className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-white/[0.06] disabled:opacity-50"
                >
                  <AvatarImg src={c.avatar ?? undefined} name={c.nickname || c.name} size={40} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-medium text-white">{c.nickname || c.name}</div>
                    <div className="truncate text-[11px] text-white/45">{c.persona?.slice(0, 30) ?? 'AI 角色'}</div>
                  </div>
                  <Plus className="h-4 w-4 text-[#ffd88f]" />
                </button>
              ))}
            <div className="mt-3 flex items-center gap-1.5 px-1 pb-1 text-[11px] font-semibold uppercase tracking-wider text-white/40">
              <Dices className="h-3.5 w-3.5" /> 路人玩家（没有 AI 联系人也能凑）
            </div>
            <div className="grid grid-cols-2 gap-2">
              {strangers.map((s) => (
                <button
                  key={s.name}
                  type="button"
                  disabled={busy}
                  onClick={() => void addAi({ name: s.name, avatar: '', localCharId: null, persona: s.persona, expressStyle: s.expressStyle, occupation: s.occupation }, s.name)}
                  className="rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-left active:bg-white/[0.06] disabled:opacity-50"
                >
                  <div className="flex items-center gap-1.5 text-[14px] font-bold text-[#ffd88f]">
                    <Bot className="h-3.5 w-3.5" /> {s.name}
                  </div>
                  <div className="mt-1 line-clamp-2 text-[10.5px] leading-relaxed text-white/45">{s.persona}</div>
                </button>
              ))}
            </div>
          </>
        )}
        <div className="h-4" />
      </div>
    </div>
  );
}

// ---------------- 游戏画布（v4.9.58 删除重建：移植 GitHub 经典 Three.js 实现 xmoyKing/jump） ----------------
function GameCanvas({ seq, onDeath, onScoreChange }: {
  seq: JjSequence;
  onDeath: (finalScore: number) => void;
  onScoreChange: (score: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const cbRef = useRef({ onDeath, onScoreChange });
  cbRef.current = { onDeath, onScoreChange };
  const [score, setScore] = useState(0);
  const [pop, setPop] = useState<{ id: number; main: string; sub?: string; tone: 'perfect' | 'special' } | null>(null);
  const [started, setStarted] = useState(false);
  const popTimer = useRef(0);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    let game: JumpJump3D | null = null;
    try {
      game = new JumpJump3D(wrap, seq, {
        onScore: (s, info) => {
          setScore(s);
          cbRef.current.onScoreChange(s);
          if (info.perfect || info.specialName) {
            const sub = info.specialName
              ? `${info.specialName}${info.bonus > 0 ? ` +${info.bonus}` : ''}`
              : (info.perfect && info.combo > 1 ? `${info.combo} 连击` : undefined);
            setPop({ id: Date.now(), main: info.perfect ? `+${info.gained}` : `+${info.gained}`, sub, tone: info.perfect ? 'perfect' : 'special' });
            window.clearTimeout(popTimer.current);
            popTimer.current = window.setTimeout(() => setPop(null), 1400);
          }
        },
        onDeath: (final) => cbRef.current.onDeath(final),
        sfx: (name) => {
          if (name === 'jump') { SND_JUMP(); setStarted(true); }
          else if (name === 'perfect') SND_PERFECT();
          else if (name === 'special') SND_SPECIAL();
          else SND_DEAD();
        },
      });
    } catch {
      /* WebGL 不可用的极端环境兜底：保持空白面板 */
    }
    return () => {
      window.clearTimeout(popTimer.current);
      game?.dispose();
    };
  }, [seq]);

  return (
    <div ref={wrapRef} className="relative h-full w-full select-none overflow-hidden">
      {/* HUD：左上角当前分（原版口径） */}
      <div data-testid="jj-score" className="pointer-events-none absolute left-[150px] top-2 z-10 text-[40px] font-black leading-none tabular-nums text-[#3c4048] drop-shadow-[0_1px_0_rgba(255,255,255,0.85)]">
        {score}
      </div>
      {!started && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[16%] z-10 flex flex-col items-center gap-1.5">
          <div className="rounded-full bg-white/75 px-4 py-1.5 text-[13px] font-semibold text-[#4a4e57] shadow-sm backdrop-blur">长按蓄力 · 松手起跳</div>
          <div className="text-[11px] text-[#4a4e57]/70">踩中中心可连击加分 · 特殊方块有惊喜</div>
        </div>
      )}
      {pop && (
        <div key={pop.id} className="pointer-events-none absolute inset-x-0 top-[30%] z-10 flex justify-center">
          <div
            className={`flex flex-col items-center ${pop.tone === 'perfect' ? 'text-[#e2536b]' : 'text-[#c98a2d]'}`}
            style={{ animation: 'jjPopFloat 1.4s ease-out forwards' }}
          >
            <div className="text-[30px] font-black tabular-nums drop-shadow-[0_1px_0_rgba(255,255,255,0.9)]">{pop.main}</div>
            {pop.sub && <div className="text-[13px] font-bold">{pop.sub}</div>}
          </div>
        </div>
      )}
      <style>{'@keyframes jjPopFloat { 0% { opacity: 0; transform: translateY(14px) scale(.7); } 18% { opacity: 1; transform: translateY(0) scale(1.06); } 70% { opacity: 1; } 100% { opacity: 0; transform: translateY(-26px) scale(.92); } }'}</style>
    </div>
  );
}

// ---------------- 单人模式（横屏画布） ----------------
function SoloGame({ onExit, onBest }: { onExit: () => void; onBest: (n: number) => void }) {
  const [gameKey, setGameKey] = useState(0);
  const seq = useMemo(() => genSequence(`solo-${gameKey}-${Date.now().toString(36)}`, 400), [gameKey]);
  const [over, setOver] = useState(false);
  const [finalScore, setFinalScore] = useState(0);
  const [bestNow, setBestNow] = useState(0);

  // v4.9.54：横屏只靠 LandscapeStage 的 CSS 旋转（fullscreen/orientation.lock 已根修删除）

  useEffect(() => {
    setBestNow(Number(localStorage.getItem('jj-best') ?? '0'));
  }, [gameKey]);

  const handleDeath = useCallback((score: number) => {
    setFinalScore(score);
    setOver(true);
    const prev = Number(localStorage.getItem('jj-best') ?? '0');
    if (score > prev) {
      localStorage.setItem('jj-best', String(score));
      onBest(score);
      setBestNow(score);
    }
  }, [onBest]);

  return (
    <LandscapeStage hint="已切换横屏 · 长按蓄力">
      <div className="relative h-full w-full bg-[#f4f4f7]">
        {!over && <GameCanvas key={gameKey} seq={seq} onDeath={handleDeath} onScoreChange={() => undefined} />}
        <div className="pointer-events-none absolute left-[54px] top-2.5 flex items-center">
          <button
            type="button"
            aria-label="返回首页"
            onClick={onExit}
            className="pointer-events-auto -ml-1 flex items-center rounded-full border border-white/20 bg-black/35 px-3 py-1.5 text-[14px] text-white backdrop-blur active:opacity-60"
          >
            <ChevronLeft className="h-4.5 w-4.5" /> 返回
          </button>
        </div>
        <div className="pointer-events-none absolute right-3 top-2.5 rounded-full border border-white/15 bg-black/30 px-3 py-1 text-[12px] text-white/75 backdrop-blur">
          最高 <b className="tabular-nums text-[#ffd88f]">{Math.max(bestNow, finalScore)}</b>
        </div>
        {over && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/45 backdrop-blur-[2px]">
            <div className="w-[320px] rounded-3xl border border-white/15 bg-[#26294a]/90 p-6 text-center shadow-2xl backdrop-blur-md" style={{ animation: 'jjPop .3s cubic-bezier(.2,.9,.3,1.2) both' }}>
              <style>{'@keyframes jjPop { from { transform: scale(.7); opacity: 0; } }'}</style>
              <div className="text-[13px] text-white/55">本局得分</div>
              <div className="mt-1 bg-gradient-to-b from-white to-[#ffd88f] bg-clip-text text-[52px] font-black tabular-nums text-transparent">{finalScore}</div>
              <div className="mt-2 text-[12px] text-white/45">历史最高 {Math.max(bestNow, finalScore)}</div>
              <button
                type="button"
                onClick={() => { setOver(false); setGameKey((k) => k + 1); }}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ffd88f] via-[#f2a65a] to-[#e07b4f] py-3 text-[16px] font-bold text-[#5b2e14] shadow-[0_4px_16px_rgba(224,123,79,0.4)] active:scale-95"
              >
                <RefreshCw className="h-4 w-4" /> 再来一局
              </button>
              <button type="button" onClick={onExit} className="mt-3 text-[14px] text-white/45">退出</button>
            </div>
          </div>
        )}
      </div>
    </LandscapeStage>
  );
}

// ---------------- 联机房间模式（横屏画布 + 实时比分） ----------------
function RoomGame({ room, onExit, onToast }: { room: GameRoomView; onExit: () => void; onToast: (m: string) => void }) {
  const seq = useMemo(() => genSequence(room.seed || `r${room.id}`, 400), [room.seed, room.id]);
  const myMember = room.members.find((m) => m.isMe) ?? null;
  const iDied = myMember?.finished ?? false;
  const aiSimStarted = useRef(false);
  const memDone = useRef(false);

  // v4.9.54：横屏只靠 LandscapeStage 的 CSS 旋转（fullscreen/orientation.lock 已根修删除）

  const reportScore = useCallback((score: number) => {
    void onlineApi.gameJumpScore(room.id, score).catch(() => undefined);
  }, [room.id]);

  const handleDeath = useCallback((score: number) => {
    void onlineApi.gameJumpScore(room.id, score).catch(() => undefined);
    void onlineApi.gameFinishRun(room.id).catch(() => onToast('结算上报失败'));
  }, [room.id, onToast]);

  // AI 模拟（只跑我归属的 AI；单房一次）
  useEffect(() => {
    if (aiSimStarted.current || room.status !== 'playing') return;
    const myAi = room.members.filter((m) => m.kind === 'ai' && m.mine);
    if (myAi.length === 0) return;
    aiSimStarted.current = true;
    for (const ai of myAi) {
      const target = aiTargetScore(0.25 + Math.random() * 0.55);
      let cur = 0;
      const tick = (): void => {
        if (useOnline.getState().gameRoom?.id !== room.id || useOnline.getState().gameRoom?.status !== 'playing') return;
        if (cur >= target) {
          void onlineApi.gameAiScore(room.id, ai.id, target, true).catch(() => undefined);
          return;
        }
        cur += Math.random() < 0.34 ? 2 : 1;
        void onlineApi.gameAiScore(room.id, ai.id, Math.min(cur, target), false).catch(() => undefined);
        window.setTimeout(tick, 900 + Math.random() * 1600);
      };
      window.setTimeout(tick, 1400 + Math.random() * 2400);
    }
  }, [room.id, room.status, room.members]);

  const ended = room.status === 'ended';
  const ranking = useMemo(() => [...room.members].sort((a, b) => b.score - a.score), [room.members]);

  // 赛后记忆写入（AI 视角的比分经过）
  useEffect(() => {
    if (!ended || memDone.current) return;
    memDone.current = true;
    const myName = myMember?.name ?? '我';
    for (const m of room.members) {
      if (m.kind !== 'ai' || !m.mine || !m.localCharId) continue;
      const others = room.members.filter((x) => x.id !== m.id).map((x) => x.name).join('、');
      const summary = `和${others}一起玩跳一跳，我得了 ${m.score} 分${m.id === ranking[0]?.id ? '拿了第一' : ''}，${myName}得了 ${myMember?.score ?? 0} 分。`;
      gameMemoryWrite(
        { id: m.id, name: m.name, localCharId: m.localCharId, snapshot: m.snapshot },
        { gameName: '跳一跳', summary, roomId: room.id },
      );
    }
  }, [ended, room, myMember, ranking]);

  const restart = async (): Promise<void> => {
    try {
      const r = await onlineApi.gameRestart(room.id);
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      aiSimStarted.current = false;
      memDone.current = false;
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const leave = async (): Promise<void> => {
    try {
      await onlineApi.gameLeave(room.id);
    } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
    onExit();
  };

  return (
    <LandscapeStage hint="已切换横屏 · 同序列竞速">
      <div className="relative h-full w-full bg-[#f4f4f7]">
        {!iDied && !ended && (
          <GameCanvas seq={seq} onDeath={handleDeath} onScoreChange={reportScore} />
        )}
        {(iDied || ended) && (
          <div className="flex h-full w-full items-center justify-center px-6" style={{ background: 'linear-gradient(180deg, #2b2f55 0%, #4c4f86 60%, #8f6a96 100%)' }}>
            <div className="w-[340px] rounded-3xl border border-white/15 bg-[#26294a]/90 p-5 shadow-2xl backdrop-blur-md" style={{ animation: 'jjPop .3s cubic-bezier(.2,.9,.3,1.2) both' }}>
              <style>{'@keyframes jjPop { from { transform: scale(.7); opacity: 0; } }'}</style>
              <div className="text-center text-[17px] font-bold text-white">{ended ? '本局结果' : '你已跳完'}</div>
              <div className="mt-4 space-y-2">
                {ranking.map((m, i) => (
                  <div key={m.id} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${m.isMe ? 'bg-[#ffd88f]/15 ring-1 ring-[#ffd88f]/40' : 'bg-white/8'}`}>
                    <div className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${i === 0 ? 'bg-gradient-to-b from-[#ffd88f] to-[#f2a65a] text-[#5b2e14]' : 'bg-white/15 text-white/75'}`}>{i + 1}</div>
                    <AvatarImg src={m.avatar || undefined} name={m.name} size={32} />
                    <div className="min-w-0 flex-1 truncate text-[14px] font-medium text-white">
                      {m.name}{m.kind === 'ai' && <span className="ml-1 text-[10px] text-emerald-300">AI</span>}
                    </div>
                    <div className="text-[17px] font-bold tabular-nums text-white">{m.score}</div>
                    {i === 0 && <Crown className="h-4 w-4 text-[#ffd88f]" />}
                  </div>
                ))}
              </div>
              {!ended && <div className="mt-3 text-center text-[12px] text-white/45">等待其他人跳完…</div>}
              {ended && (
                <button type="button" onClick={() => void restart()} className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ffd88f] via-[#f2a65a] to-[#e07b4f] py-3 text-[16px] font-bold text-[#5b2e14] shadow-[0_4px_16px_rgba(224,123,79,0.4)] active:scale-95">
                  <RefreshCw className="h-4 w-4" /> 再来一局
                </button>
              )}
              <button type="button" onClick={() => void leave()} className="mt-3 w-full text-center text-[14px] text-white/45">退出房间</button>
            </div>
          </div>
        )}
        {!ended && !iDied && (
          <>
            {/* 实时比分板（右上，玻璃拟态） */}
            <div className="pointer-events-none absolute right-3 top-2.5 z-10 space-y-1 rounded-2xl border border-white/12 bg-black/30 p-2 backdrop-blur">
              <div className="px-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-white/45">实时比分</div>
              {room.members.map((m) => (
                <div key={m.id} className="flex items-center gap-1.5 rounded-full bg-white/8 px-2.5 py-1">
                  <span className={`max-w-[86px] truncate text-[11.5px] font-medium ${m.isMe ? 'text-[#ffd88f]' : 'text-white/85'}`}>{m.name}</span>
                  {m.kind === 'ai' && <span className="text-[9px] text-emerald-300">AI</span>}
                  <span className="min-w-[22px] text-right text-[13px] font-bold tabular-nums text-white">{m.score}</span>
                  {m.finished && <span className="text-[9px] text-white/40">完</span>}
                </div>
              ))}
            </div>
            <div className="absolute left-[54px] top-2.5">
              <button
                type="button"
                aria-label="退出房间"
                onClick={() => void leave()}
                className="flex items-center rounded-full border border-white/20 bg-black/35 px-3 py-1.5 text-[14px] text-white backdrop-blur active:opacity-60"
              >
                <ChevronLeft className="h-4.5 w-4.5" /> 退出
              </button>
            </div>
          </>
        )}
      </div>
    </LandscapeStage>
  );
}
