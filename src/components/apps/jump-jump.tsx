'use client';

/**
 * 跳一跳 App（v4.9.47 全界面删除重制 · 横屏游戏画布）：
 * 机主令「跳一跳也一样删除重建 + 主动横向屏 + 美观好看」：
 * - 主动横屏：进游戏先试真机 orientation lock，失败 CSS 旋转 90° 兜底（必横），退出恢复竖屏；
 * - 全新渲染（告别素白原版）：黄昏渐变天空 + 视差星空/云/远山 + 糖果色发光方块 + 黑亮棋子
 *   青色描边高光 + 起跳拖尾 + 完美落点金色冲击环 + 连击弹字 + 死亡震屏红晕；
 * - 特殊方块重绘：井盖霓虹圆盘 / 三阶魔方 / 便利店遮阳篷 / 音乐盒金饰；
 * - 玩法不变：长按蓄力/松手起跳、中心连击 +2/4/6/8…、特殊方块 +5/10/15/30（引擎不动）；
 * - 单人挑战 / 多人房间（好友 + AI 同序列竞速）/ 匹配陌生人（人不够自动补 AI 路人）；
 * - 多人房间「添加 AI」支持路人补位（AI 联系人不够也能凑人，机主令同款）；
 * - 赛后记忆写入 AI 记忆库照旧。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft, Crown, Plus, Dices, Bot, Trophy, Users, Play, LogOut, RefreshCw, Loader2, Swords, Sparkles,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { LandscapeStage, releaseLandscapeLock, tryLandscapeLock } from '@/components/apps/game-landscape';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor } from '@/lib/ios/contacts-store';
import type { ContactRecord } from '@/lib/contacts';
import type { GameRoomView } from '@/lib/online/types';
import { pickStrangers, type StrangerProfile } from '@/lib/games/stranger-pool';
import {
  genSequence, landingOf, powerOf, scoreFor, aiTargetScore, SPECIAL_NAME,
  type JjSequence, type JjSpecial,
} from '@/lib/games/jumpjump';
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

// ---------------- 游戏画布（黄昏糖果世界渲染；单人与联机共用） ----------------
const ISO_X = 0.866; // 30°
const ISO_Y = 0.5;
const BLOCK_SCALE = 1.0; // 世界单位 → 像素缩放（横屏画布更大）

/** 糖果色盘：[顶面, 左脸, 右脸] */
const CANDY: Array<[string, string, string]> = [
  ['#ffb3c1', '#e86a8a', '#c94f70'], // 莓粉
  ['#8fe3c8', '#4db99a', '#35907a'], // 薄荷
  ['#ffd88f', '#f2a65a', '#d4813f'], // 琥珀
  ['#a8c8ff', '#6f96e8', '#5273c4'], // 云蓝
  ['#d8b6ff', '#a97fe8', '#8759c4'], // 葡萄紫
  ['#b8f0a0', '#7ccc63', '#5aa63f'], // 青柠
];
const PIECE_MAIN = '#232329';
const PIECE_LIGHT = '#3d3d47';
const PIECE_RIM = 'rgba(127,233,255,0.65)';

function GameCanvas({ seq, onDeath, onScoreChange }: {
  seq: JjSequence;
  onDeath: (finalScore: number) => void;
  onScoreChange: (score: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cbRef = useRef({ onDeath, onScoreChange });
  cbRef.current = { onDeath, onScoreChange };

  const st = useRef({
    blockIdx: 0,
    score: 0,
    combo: 0,
    state: 'idle' as 'idle' | 'charging' | 'jumping' | 'dead' | 'over',
    chargeStart: 0,
    power: 0,
    jumpFrom: { u: 0, v: 0 },
    jumpTo: { u: 0, v: 0 },
    jumpDur: 500,
    jumpT: 0,
    camU: 0,
    camV: 0,
    camTU: 0,
    camTV: 0,
    squash: 1,
    blockSquash: 1,
    particles: [] as Array<{ x: number; y: number; vx: number; vy: number; life: number; gold: boolean }>,
    rings: [] as Array<{ u: number; v: number; r: number; life: number }>,
    trail: [] as Array<{ u: number; v: number; z: number; life: number }>,
    floatText: [] as Array<{ x: number; y: number; text: string; life: number; color: string; size: number }>,
    deadT: 0,
    landingT: 0,
    shakeT: 0,
    started: false, // 是否已起跳过（开场提示用）
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = (): void => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const r = wrap.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(r.width * dpr));
      canvas.height = Math.max(1, Math.floor(r.height * dpr));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    /** 世界 → 屏幕（等轴测，摄像机偏移） */
    const proj = (u: number, v: number, camU: number, camV: number): [number, number] => {
      const du = (u - camU) * BLOCK_SCALE;
      const dv = (v - camV) * BLOCK_SCALE;
      return [(du - dv) * ISO_X, (du + dv) * ISO_Y];
    };

    /** 魔方贴面色（糖果） */
    const CUBE_COLORS = ['#e35d5d', '#f2a04c', '#f5d25e', '#67b25c', '#6f96e8', '#f7f7f9'];

    /** 画一块方块（糖果配色 + 顶面高光 + 柔影） */
    const drawBlock = (
      b: { u: number; v: number; w: number; h: number; ci: number; sp?: JjSpecial },
      camU: number, camV: number, cx: number, cy: number, squash: number,
    ): void => {
      const half = b.w / 2;
      const hPix = b.h * BLOCK_SCALE * 1.15 * squash;
      const sp = b.sp;
      // 井盖：深色圆柱 + 霓虹青环
      if (sp === 'manhole') {
        const [x0, y0] = proj(b.u, b.v, camU, camV);
        const x = cx + x0;
        const y = cy + y0;
        const rx = b.w * BLOCK_SCALE * ISO_X;
        const ry = b.w * BLOCK_SCALE * ISO_Y;
        ctx.fillStyle = '#2b2f3d';
        ctx.beginPath();
        ctx.moveTo(x - rx, y);
        ctx.lineTo(x - rx, y + hPix);
        ctx.ellipse(x, y + hPix, rx, ry, 0, Math.PI, 0, true);
        ctx.lineTo(x + rx, y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#3a3f52';
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(126,231,255,0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(x, y, rx * 0.72, ry * 0.72, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(126,231,255,0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(x, y, rx * 0.4, ry * 0.4, 0, 0, Math.PI * 2);
        ctx.stroke();
        return;
      }
      // ---- 柱体（普通/魔方/便利店/音乐盒共用几何） ----
      const pal = CANDY[b.ci % CANDY.length];
      const top = sp === 'cube' ? '#f4f4f6' : sp === 'music' ? '#fff3d6' : pal[0];
      const left = sp === 'store' ? '#e8e4e0' : sp === 'music' ? '#e8c98a' : pal[1];
      const right = sp === 'store' ? '#d9d4ce' : sp === 'music' ? '#c9a05e' : pal[2];
      const pN = proj(b.u - half, b.v - half, camU, camV);
      const pE = proj(b.u + half, b.v - half, camU, camV);
      const pS = proj(b.u + half, b.v + half, camU, camV);
      const pW = proj(b.u - half, b.v + half, camU, camV);
      const xN = cx + pN[0]; const yN = cy + pN[1];
      const xE = cx + pE[0]; const yE = cy + pE[1];
      const xS = cx + pS[0]; const yS = cy + pS[1];
      const xW = cx + pW[0]; const yW = cy + pW[1];
      // 左脸（渐变）
      const lg = ctx.createLinearGradient(xW, yW, xW, yW + hPix);
      lg.addColorStop(0, left);
      lg.addColorStop(1, 'rgba(0,0,0,0.28)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.moveTo(xW, yW);
      ctx.lineTo(xS, yS);
      ctx.lineTo(xS, yS + hPix);
      ctx.lineTo(xW, yW + hPix);
      ctx.closePath();
      ctx.fill();
      // 右脸（渐变更暗）
      const rg = ctx.createLinearGradient(xE, yE, xE, yE + hPix);
      rg.addColorStop(0, right);
      rg.addColorStop(1, 'rgba(0,0,0,0.38)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.moveTo(xS, yS);
      ctx.lineTo(xE, yE);
      ctx.lineTo(xE, yE + hPix);
      ctx.lineTo(xS, yS + hPix);
      ctx.closePath();
      ctx.fill();
      // 顶面 + 高光
      const tg = ctx.createLinearGradient(xN, yN, xS, yS);
      tg.addColorStop(0, top);
      tg.addColorStop(1, sp === 'cube' || sp === 'music' ? top : pal[0]);
      ctx.fillStyle = tg;
      ctx.beginPath();
      ctx.moveTo(xN, yN);
      ctx.lineTo(xE, yE);
      ctx.lineTo(xS, yS);
      ctx.lineTo(xW, yW);
      ctx.closePath();
      ctx.fill();
      // 顶面中央柔高光
      const [hx, hy] = proj(b.u, b.v - half * 0.45, camU, camV);
      const hg = ctx.createRadialGradient(cx + hx, cy + hy, 0, cx + hx, cy + hy, b.w * BLOCK_SCALE * 0.55);
      hg.addColorStop(0, 'rgba(255,255,255,0.30)');
      hg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.moveTo(xN, yN);
      ctx.lineTo(xE, yE);
      ctx.lineTo(xS, yS);
      ctx.lineTo(xW, yW);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (sp === 'cube') {
        // 魔方：顶面 3×3 糖果贴 + 侧面黑格线
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 3; j++) {
            const lerp2 = (ax: number, ay: number, bx: number, by: number, t: number): [number, number] => [ax + (bx - ax) * t, ay + (by - ay) * t];
            const c00 = lerp2(xW, yW, xS, yS, i / 3);
            const c01 = lerp2(xW, yW, xS, yS, (i + 1) / 3);
            const c10 = lerp2(xN, yN, xE, yE, i / 3);
            const c11 = lerp2(xN, yN, xE, yE, (i + 1) / 3);
            const a = lerp2(c00[0], c00[1], c10[0], c10[1], j / 3);
            const bP = lerp2(c10[0], c10[1], c11[0], c11[1], j / 3);
            const c = lerp2(c01[0], c01[1], c11[0], c11[1], j / 3);
            const dP = lerp2(c00[0], c00[1], c01[0], c01[1], j / 3);
            ctx.fillStyle = CUBE_COLORS[(i * 3 + j + b.ci) % CUBE_COLORS.length];
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]);
            ctx.lineTo(bP[0], bP[1]);
            ctx.lineTo(c[0], c[1]);
            ctx.lineTo(dP[0], dP[1]);
            ctx.closePath();
            ctx.fill();
          }
        }
        ctx.strokeStyle = 'rgba(30,30,34,0.5)';
        ctx.lineWidth = 1;
        for (const face of [[[xW, yW, xS, yS]], [[xS, yS, xE, yE]]]) {
          const [x1, y1, x2, y2] = face[0];
          for (let i = 1; i < 3; i++) {
            const t = i / 3;
            ctx.beginPath();
            ctx.moveTo(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
            ctx.lineTo(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t + hPix);
            ctx.stroke();
          }
        }
      } else if (sp === 'store') {
        // 便利店：红白遮阳篷 + 暖窗
        const bandH = Math.max(7, hPix * 0.17);
        for (let s = 0; s < 4; s++) {
          ctx.fillStyle = s % 2 === 0 ? '#e35d5d' : '#f7f7f9';
          const t0 = s / 4;
          const t1 = (s + 1) / 4;
          ctx.beginPath();
          ctx.moveTo(xW + (xS - xW) * t0, yW + (yS - yW) * t0 + hPix * 0.3);
          ctx.lineTo(xW + (xS - xW) * t1, yW + (yS - yW) * t1 + hPix * 0.3);
          ctx.lineTo(xW + (xS - xW) * t1, yW + (yS - yW) * t1 + hPix * 0.3 + bandH);
          ctx.lineTo(xW + (xS - xW) * t0, yW + (yS - yW) * t0 + hPix * 0.3 + bandH);
          ctx.closePath();
          ctx.fill();
        }
        // 暖窗光（右脸）
        ctx.fillStyle = 'rgba(255,214,138,0.92)';
        const wx = xS + (xE - xS) * 0.28;
        const wy = yS + (yE - yS) * 0.28 + hPix * 0.5;
        ctx.fillRect(wx, wy, Math.max(9, b.w * BLOCK_SCALE * 0.15), Math.max(13, hPix * 0.3));
        // 小门
        ctx.fillStyle = '#4b4b55';
        const dx = xS + (xE - xS) * 0.55;
        const dy = yS + (yE - yS) * 0.55 + hPix * 0.45;
        ctx.fillRect(dx, dy, Math.max(8, b.w * BLOCK_SCALE * 0.13), Math.max(12, hPix * 0.28));
      } else if (sp === 'music') {
        // 音乐盒：金边 + 音符 + 星光
        ctx.save();
        const [tx, ty] = proj(b.u, b.v, camU, camV);
        ctx.fillStyle = '#7a4a1a';
        ctx.font = `bold ${Math.max(20, b.w * BLOCK_SCALE * 0.34)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('♪', cx + tx, cy + ty);
        ctx.restore();
        ctx.strokeStyle = 'rgba(212,175,55,0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(xN, yN);
        ctx.lineTo(xE, yE);
        ctx.lineTo(xS, yS);
        ctx.lineTo(xW, yW);
        ctx.closePath();
        ctx.stroke();
      }
    };

    /** 黑亮棋子（青色描边 + 高光） */
    const drawPiece = (u: number, v: number, z: number, squash: number, camU: number, camV: number, cx: number, cy: number, alpha: number, tilt: number): void => {
      const [x0, y0] = proj(u, v, camU, camV);
      const x = cx + x0;
      const y = cy + y0;
      // 影子
      ctx.save();
      ctx.globalAlpha = alpha * 0.22 * (1 - Math.min(1, z / 150));
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.ellipse(x, y + 1, 13, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      ctx.rotate(tilt);
      const bodyH = 38 * squash;
      const headR = 10;
      const waist = 8.5 * (2 - Math.min(1.9, squash)) * 0.9;
      const base = 12;
      const grad = ctx.createLinearGradient(-base, 0, base, 0);
      grad.addColorStop(0, PIECE_MAIN);
      grad.addColorStop(0.32, PIECE_LIGHT);
      grad.addColorStop(0.5, PIECE_MAIN);
      grad.addColorStop(1, '#141418');
      ctx.fillStyle = grad;
      ctx.strokeStyle = PIECE_RIM;
      ctx.lineWidth = 1.2;
      // 坐姿棋子剪影
      ctx.beginPath();
      ctx.moveTo(-base, 0);
      ctx.quadraticCurveTo(-waist * 0.8, -bodyH * 0.38, -waist, -bodyH * 0.66);
      ctx.quadraticCurveTo(-waist * 1.05, -bodyH * 0.9, -7, -bodyH);
      ctx.lineTo(7, -bodyH);
      ctx.quadraticCurveTo(waist * 1.05, -bodyH * 0.9, waist, -bodyH * 0.66);
      ctx.quadraticCurveTo(waist * 0.8, -bodyH * 0.38, base, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 底座
      ctx.fillStyle = '#191920';
      ctx.beginPath();
      ctx.ellipse(0, 0, base, base * ISO_Y * 1.05, 0, 0, Math.PI * 2);
      ctx.fill();
      // 圆头
      const hg = ctx.createLinearGradient(-headR, -bodyH - headR, headR, -bodyH + headR);
      hg.addColorStop(0, PIECE_LIGHT);
      hg.addColorStop(0.5, PIECE_MAIN);
      hg.addColorStop(1, '#141418');
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(0, -bodyH - headR + 1, headR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // 高光
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.arc(-3.4, -bodyH - headR - 2.6, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    /** 方块贴地柔影 */
    const drawBlockShadow = (b: { u: number; v: number; w: number }, camU: number, camV: number, cx: number, cy: number): void => {
      const [x0, y0] = proj(b.u, b.v, camU, camV);
      const x = cx + x0;
      const y = cy + y0 + 6;
      const rx = b.w * BLOCK_SCALE * ISO_X * 1.12;
      const ry = b.w * BLOCK_SCALE * ISO_Y * 1.12;
      const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
      g.addColorStop(0, 'rgba(20,16,40,0.22)');
      g.addColorStop(1, 'rgba(20,16,40,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    };

    /** 背景：黄昏渐变 + 星空 + 云 + 远山（视差随摄像机） */
    const drawSky = (W: number, H: number, camU: number, camV: number, t: number): void => {
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#232a4d');
      bg.addColorStop(0.45, '#4c4f86');
      bg.addColorStop(0.78, '#8f6a96');
      bg.addColorStop(1, '#e8927c');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      // 星星（确定性；微微闪烁）
      const pu = camU * 0.02;
      const pv = camV * 0.02;
      for (let i = 0; i < 42; i++) {
        const sx = (((i * 197 + 53) % 260) / 260) * W - pu % 40;
        const sy = (((i * 89 + 17) % 100) / 100) * H * 0.55;
        const tw = 0.45 + 0.4 * Math.sin(t * 0.0012 + i * 1.7);
        ctx.globalAlpha = Math.max(0.08, tw * 0.7);
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc((sx - pu + W * 4) % W, sy, (i % 3 === 0 ? 1.6 : 1.05), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      // 云（两层视差）
      const cloud = (cxp: number, cyp: number, s: number, a: number): void => {
        ctx.globalAlpha = a;
        ctx.fillStyle = '#f5e9ff';
        ctx.beginPath();
        ctx.ellipse(cxp, cyp, 46 * s, 13 * s, 0, 0, Math.PI * 2);
        ctx.ellipse(cxp + 30 * s, cyp + 4 * s, 30 * s, 10 * s, 0, 0, Math.PI * 2);
        ctx.ellipse(cxp - 32 * s, cyp + 5 * s, 26 * s, 9 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      };
      const c1x = ((-camU * 0.05 + camV * 0.05) % (W + 260) + W + 260) % (W + 260) - 130;
      cloud(c1x, H * 0.24, 1.1, 0.16);
      cloud(c1x + W * 0.55, H * 0.13, 0.8, 0.12);
      const c2x = ((-camU * 0.08 + camV * 0.08) % (W + 300) + W + 300) % (W + 300) - 150;
      cloud(c2x, H * 0.4, 0.7, 0.10);
      // 远山（两层剪影视差）
      const mtn = (par: number, yBase: number, amp: number, color: string): void => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(-10, H);
        const off = (-camU * par + camV * par) * ISO_X;
        for (let x = -10; x <= W + 10; x += 26) {
          const k = (x - off) * 0.012;
          const y = yBase - (Math.sin(k) * 0.5 + Math.sin(k * 2.3 + 1.7) * 0.35 + Math.sin(k * 0.6 + 4) * 0.4) * amp - amp * 0.5;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(W + 10, H);
        ctx.closePath();
        ctx.fill();
      };
      mtn(0.05, H * 0.66, 26, 'rgba(62,63,110,0.55)');
      mtn(0.09, H * 0.74, 20, 'rgba(46,49,88,0.7)');
    };

    const settleLanding = (): void => {
      const s = st.current;
      if (s.state !== 'idle') return;
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      const cx = W * 0.34;
      const cy = H * 0.58;
      const { hitIdx, accuracy } = landingOf(seq, s.blockIdx, s.power);
      if (hitIdx > s.blockIdx) {
        const target = seq.blocks[hitIdx];
        const r = scoreFor(accuracy, s.combo, target.sp);
        s.blockIdx = hitIdx;
        s.score += Math.max(1, r.score);
        s.landingT = 1;
        s.trail = [];
        if (r.perfect) {
          s.combo = r.combo;
          s.rings.push({ u: target.u, v: target.v, r: 10, life: 1 });
          s.floatText.push({
            x: cx, y: cy - 84, text: r.combo > 1 ? `完美 +${Math.min(r.combo * 2, 32)}（${r.combo}连）` : `完美 +${Math.min(r.combo * 2, 32)}`,
            life: 1.2, color: '#ffe08a', size: 18,
          });
          for (let i = 0; i < 14; i++) {
            s.particles.push({ x: cx + (Math.random() - 0.5) * 34, y: cy + (Math.random() - 0.5) * 14, vx: (Math.random() - 0.5) * 2.6, vy: -Math.random() * 2.6, life: 1, gold: true });
          }
          SND_PERFECT();
        } else {
          s.combo = 0;
        }
        if (target.sp) {
          s.floatText.push({
            x: cx, y: cy - 108, text: `+${r.bonus} ${SPECIAL_NAME[target.sp]}`, life: 1.3, color: '#ffd88f', size: 15,
          });
          for (let i = 0; i < 16; i++) {
            s.particles.push({ x: cx + (Math.random() - 0.5) * 38, y: cy + (Math.random() - 0.5) * 16, vx: (Math.random() - 0.5) * 2.8, vy: -Math.random() * 3, life: 1, gold: true });
          }
          SND_SPECIAL();
        }
        cbRef.current.onScoreChange(s.score);
        s.camTU = target.u;
        s.camTV = target.v;
      } else {
        s.state = 'dead';
        s.deadT = 0;
        s.shakeT = 1;
        SND_DEAD();
        window.setTimeout(() => {
          if (st.current.state === 'dead') {
            st.current.state = 'over';
            cbRef.current.onDeath(st.current.score);
          }
        }, 950);
      }
    };

    const loop = (t: number): void => {
      const s = st.current;
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // 死亡震屏
      let shakeX = 0;
      let shakeY = 0;
      if (s.shakeT > 0) {
        s.shakeT = Math.max(0, s.shakeT - 0.035);
        shakeX = (Math.random() - 0.5) * 14 * s.shakeT;
        shakeY = (Math.random() - 0.5) * 10 * s.shakeT;
      }
      ctx.translate(shakeX, shakeY);

      drawSky(W, H, s.camU, s.camV, t);
      const cx = W * 0.34;
      const cy = H * 0.58;

      // 摄像机平滑跟随
      s.camU += (s.camTU - s.camU) * 0.10;
      s.camV += (s.camTV - s.camV) * 0.10;

      if (s.state === 'jumping') {
        s.jumpT += 16.7 / s.jumpDur;
        if (s.jumpT >= 1) {
          s.jumpT = 1;
          s.state = 'idle';
          s.squash = 0.74;
          s.landingT = 1;
        }
      } else if (s.state === 'charging') {
        s.power = powerOf(t - s.chargeStart);
        s.squash = 1 - 0.42 * s.power;
        s.blockSquash = 1 - 0.16 * s.power;
      } else if (s.state === 'dead') {
        s.deadT += 0.028;
      }
      s.squash += (1 - s.squash) * 0.16;
      s.blockSquash += (1 - s.blockSquash) * 0.2;
      if (s.landingT > 0) s.landingT -= 0.06;
      const landingBounce = Math.max(0, s.landingT) * 3.2;

      // 可见块（先影子层再块体）
      const from = Math.max(0, s.blockIdx - 3);
      const to = Math.min(seq.blocks.length - 1, s.blockIdx + 8);
      for (let i = from; i <= to; i++) drawBlockShadow(seq.blocks[i], s.camU, s.camV, cx, cy);
      const curSquash = s.blockSquash;
      for (let i = from; i <= to; i++) {
        const sq = i === s.blockIdx ? curSquash - Math.min(0.1, landingBounce * 0.06) : 1;
        drawBlock(seq.blocks[i], s.camU, s.camV, cx, cy, sq);
      }

      // 棋子位置/姿态
      const cur = seq.blocks[Math.min(s.blockIdx, seq.blocks.length - 1)];
      let pieceU: number;
      let pieceV: number;
      let z = 0;
      let tilt = 0;
      if (s.state === 'jumping') {
        const k = s.jumpT;
        pieceU = s.jumpFrom.u + (s.jumpTo.u - s.jumpFrom.u) * k;
        pieceV = s.jumpFrom.v + (s.jumpTo.v - s.jumpFrom.v) * k;
        z = Math.sin(Math.PI * k) * (70 + s.power * 90);
        tilt = Math.sin(Math.PI * k) * 0.3;
        // 拖尾
        s.trail.push({ u: pieceU, v: pieceV, z, life: 1 });
        if (s.trail.length > 14) s.trail.shift();
      } else if (s.state === 'dead') {
        pieceU = s.jumpTo.u;
        pieceV = s.jumpTo.v;
        z = Math.max(0, Math.sin(Math.min(1, s.deadT) * Math.PI) * 26);
        tilt = Math.min(1.6, s.deadT * 3);
        s.trail = [];
      } else {
        pieceU = cur.u;
        pieceV = cur.v;
        if (s.state === 'idle') s.trail = [];
      }
      for (const tr of s.trail) tr.life -= 0.045;

      // 拖尾（青色渐隐圆点）
      for (let i = 0; i < s.trail.length; i++) {
        const tr = s.trail[i];
        if (tr.life <= 0) continue;
        const [tx, ty] = proj(tr.u, tr.v, s.camU, s.camV);
        ctx.globalAlpha = tr.life * 0.35 * (i / s.trail.length);
        ctx.fillStyle = '#7fe9ff';
        ctx.beginPath();
        ctx.arc(cx + tx, cy + ty - tr.z * 0.55, 2.5 + i * 0.16, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      const pieceSquash = Math.max(0.5, s.squash - Math.min(0.16, landingBounce * 0.1));
      const alpha = s.state === 'dead' ? Math.max(0, 1 - s.deadT * 0.75) : 1;
      if (alpha > 0.02) drawPiece(pieceU, pieceV, z, pieceSquash, s.camU, s.camV, cx, cy, alpha, tilt);

      // 完美冲击环（金色扩散）
      s.rings = s.rings.filter((r) => r.life > 0);
      for (const r of s.rings) {
        const [rx0, ry0] = proj(r.u, r.v, s.camU, s.camV);
        ctx.globalAlpha = Math.max(0, r.life) * 0.8;
        ctx.strokeStyle = '#ffe08a';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(cx + rx0, cy + ry0, r.r, r.r * ISO_Y, 0, 0, Math.PI * 2);
        ctx.stroke();
        r.r += 2.6;
        r.life -= 0.045;
      }
      ctx.globalAlpha = 1;

      // 粒子（金色火花）
      s.particles = s.particles.filter((p) => p.life > 0);
      for (const p of s.particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.16;
        p.life -= 0.028;
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.gold ? '#ffd257' : '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.gold ? 2.6 : 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 浮字
      ctx.textAlign = 'center';
      s.floatText = s.floatText.filter((f) => f.life > 0);
      for (const f of s.floatText) {
        ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
        ctx.font = `bold ${f.size}px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, f.x, f.y);
        f.y -= 0.8;
        f.life -= 0.014;
      }
      ctx.globalAlpha = 1;

      // HUD：大号发光分数
      ctx.save();
      ctx.textAlign = 'center';
      ctx.shadowColor = 'rgba(255,220,150,0.65)';
      ctx.shadowBlur = 18;
      ctx.font = '600 46px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.fillText(String(s.score), W / 2, H * 0.17);
      ctx.restore();
      if (s.combo >= 2 && s.state !== 'dead' && s.state !== 'over') {
        ctx.font = '500 13px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(255,224,138,0.95)';
        ctx.fillText(`连击 ${s.combo} · 中心再跳 +${Math.min((s.combo + 1) * 2, 32)}`, W / 2, H * 0.17 + 24);
      }
      // 开场提示（首跳前）
      if (!s.started && s.state === 'idle') {
        const pulse = 0.55 + 0.35 * Math.sin(t * 0.004);
        ctx.globalAlpha = pulse;
        ctx.font = '500 15px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#fff';
        ctx.fillText('按住蓄力 · 松手起跳', W / 2, H * 0.72);
        ctx.globalAlpha = 1;
      }
      // 蓄力条（棋子头顶；roundRect 旧内核兜底 fillRect）
      if (s.state === 'charging') {
        const pw = 120;
        const px = cx - pw / 2;
        const py = cy - 92;
        const canRound = typeof ctx.roundRect === 'function';
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        if (canRound) ctx.roundRect(px, py, pw, 8, 4); else ctx.rect(px, py, pw, 8);
        ctx.fill();
        const g = ctx.createLinearGradient(px, 0, px + pw, 0);
        g.addColorStop(0, '#7fe9ff');
        g.addColorStop(1, '#ffd257');
        ctx.fillStyle = g;
        ctx.beginPath();
        if (canRound) ctx.roundRect(px, py, Math.max(4, pw * s.power), 8, 4); else ctx.rect(px, py, Math.max(4, pw * s.power), 8);
        ctx.fill();
      }

      // 死亡红晕
      if (s.state === 'dead' || s.state === 'over') {
        const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.max(W, H) * 0.7);
        vg.addColorStop(0, 'rgba(120,20,30,0)');
        vg.addColorStop(1, `rgba(120,20,30,${Math.min(0.5, s.deadT * 0.5)})`);
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, W, H);
      }

      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const onDown = (e: PointerEvent): void => {
      e.preventDefault();
      ensureAudio();
      const s = st.current;
      if (s.state !== 'idle') return;
      s.state = 'charging';
      s.chargeStart = performance.now();
      s.power = 0;
    };
    const onUp = (e: PointerEvent): void => {
      e.preventDefault();
      const s = st.current;
      if (s.state !== 'charging') return;
      s.started = true;
      const power = powerOf(performance.now() - s.chargeStart);
      const from = seq.blocks[Math.min(s.blockIdx, seq.blocks.length - 1)];
      const target = seq.blocks[Math.min(s.blockIdx + 1, seq.blocks.length - 1)];
      let du = target.u - from.u;
      let dv = target.v - from.v;
      const dist = Math.hypot(du, dv);
      if (dist > 0.001) { du /= dist; dv /= dist; }
      const L = power * 300;
      s.jumpFrom = { u: from.u, v: from.v };
      s.jumpTo = { u: from.u + du * L, v: from.v + dv * L };
      s.power = power;
      s.jumpT = 0;
      s.jumpDur = 430 + power * 250;
      s.state = 'jumping';
      SND_JUMP();
      window.setTimeout(() => settleLanding(), s.jumpDur + 30);
    };
    const onCtx = (e: Event): void => e.preventDefault();
    wrap.addEventListener('pointerdown', onDown);
    wrap.addEventListener('pointerup', onUp);
    wrap.addEventListener('pointercancel', onUp);
    wrap.addEventListener('contextmenu', onCtx);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      wrap.removeEventListener('pointerdown', onDown);
      wrap.removeEventListener('pointerup', onUp);
      wrap.removeEventListener('pointercancel', onUp);
      wrap.removeEventListener('contextmenu', onCtx);
    };
  }, [seq]);

  return (
    <div ref={wrapRef} className="relative h-full w-full touch-none select-none overflow-hidden">
      <canvas ref={canvasRef} className="block h-full w-full" aria-label="跳一跳游戏画面" />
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

  // 主动横屏
  useEffect(() => {
    void tryLandscapeLock();
    return () => { void releaseLandscapeLock(); };
  }, []);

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
      <div className="relative h-full w-full bg-[#2b2f55]">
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

  // 主动横屏
  useEffect(() => {
    void tryLandscapeLock();
    return () => { void releaseLandscapeLock(); };
  }, []);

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
      <div className="relative h-full w-full bg-[#2b2f55]">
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
