'use client';

/**
 * 跳一跳 App（v4.9.58 重建；v4.9.59 竖屏化；v4.9.60 回合制多人 + 蓝灰白换装）。
 *
 * v4.9.60 机主令全清单：
 * - 「跳一跳游戏风格变成蓝灰白风格，毛玻璃胶囊」：首页/大厅/邀请/结算全部
 *   蓝灰白玻璃卡片口径（与斗地主大海蓝首页同语言），画布天空雾蓝渐变；
 * - 「邀请好友让他和斗地主一样」：邀请浮层合并好友 + AI 角色单表（白玻璃行 +
 *   蓝邀请按钮），AI 接受入座回执卡（微信单聊里点卡片直接回房）；
 * - 「我的头像 AI 头像联机头像还有名字都跟随全局」：resolveMember 全局档案解析
 *   （我=微信槽位名/头像；好友=槽位链头像+备注名；AI=联系人角色头像名）；
 * - 「多人一起玩跳一跳就是格子上面显示两个人物…他跳完一格我跳，他死了我继续跳，
 *   两个人都死了就结束，三人四人同理」：服务端回合制（jj.turnRowId）+ 引擎
 *   多棋子同屏（每人一枚彩棋 + 名牌 + 行动光环），跳完一格换下家，出局观战，
 *   全员出局结算（jjJump 上报 → 服务端顺延回合/结算）；
 * - 判定容差放宽（jumpjump3d.ts JUMPER_HALF 0.4 + EDGE_GRACE）：「明明感觉
 *   能不失败却失败」根修——棋子视觉底座半径 0.5，旧判定半径 0.25，视觉上
 *   身体还压在方块上却判死；现在视觉安全区内一律踩中。
 *
 * 玩法口径：+1 / 完美中心连击 +2/4/6/8… / 特殊方块加分（音乐盒 +30、便利店 +15、
 * 魔方 +10、井盖 +5）；单人挑战 / 多人回合房间 / 匹配陌生人；赛后记忆照旧。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChevronLeft, Crown, Plus, Trophy, Users, Play, LogOut, RefreshCw, Loader2, Swords, Sparkles,
  History, BarChart3, Settings as SettingsIcon, X,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor } from '@/lib/ios/contacts-store';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import { platformAvatar, platformName, type GameRoomView, type GameMemberView } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import { useUI } from '@/lib/ios/store';
import { genSequence, scoreFor, type JjSequence } from '@/lib/games/jumpjump';
import { JumpJump3D, type JjPlayerRender, type Jump3dScoreInfo } from '@/lib/games/jumpjump3d';
import { gameAiChatReply, gameJjProfile, gameMemoryWrite, type JjProfile } from '@/lib/games/game-ai';
import { recordGameResult, gameSoundAllOn } from '@/lib/games/records';
import { useMyGlobalIdentity } from '@/lib/games/identity';
import { appendLocalGameCard } from '@/lib/games/game-invite';
// v4.9.63 机主令「真实采样音效 + 轻快背景音乐（带开关）」：共享游戏音频引擎
import { sndWhoosh, sndThud, bindBgm, jjBgmFlag, hapticJump, hapticWin } from '@/lib/games/game-audio';

type Screen = 'home' | 'lobby' | 'solo' | 'room';

// ---------------- 蓝灰白设计令牌（v4.9.60 机主令「跳一跳变成蓝灰白风格」） ----------------
const SKY_BG = 'linear-gradient(180deg, #e9f1f8 0%, #d9e7f2 36%, #c4d8e8 100%)';
const GLASS = 'border border-white/80 bg-white/70 backdrop-blur-xl';
const GLASS_SOFT = 'border border-white/70 bg-white/55 backdrop-blur-lg';
const GLASS_SHADOW = 'shadow-[0_2px_12px_rgba(24,36,54,0.08)]';
const BLUE_BTN = 'bg-[#2f6bdf] text-white shadow-[0_3px_12px_rgba(47,107,223,0.35)]';
const INK = 'text-[#1c3a5c]';
const INK_SOFT = 'text-[#3f5a74]';
const INK_FAINT = 'text-[#5b7188]';
/** 四人棋子色（与引擎 PIECE_COLORS 一致，计分板色点用） */
const PIECE_TINTS = ['#27405e', '#c9564f', '#3f9e7a', '#d9a13b'];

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
  if (!jjSoundEnabled()) return; // v4.9.62 设置 › 音效关闭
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
const jjSfxOn = (): boolean => jjSoundEnabled();
// v4.9.63 机主令「真实采样音效」换装：起跳嗖声（噪声上扫）/落地闷响（低频叩+噪声垫）
// 走共享 game-audio 噪声层；完美连击/特殊方块/出局保留轻快音程
const SND_PERFECT = (): void => tone([1318, 1568], 0.15, 0.05);
const SND_SPECIAL = (): void => tone([784, 1046, 1318], 0.22, 0.05);
const SND_JUMP = (): void => sndWhoosh(jjSfxOn);
const SND_DEAD = (): void => tone([196, 131, 87], 0.36, 0.07, 'triangle', 0.1);
const SND_LAND = (): void => sndThud(jjSfxOn);

// ---------------- v4.9.62 音效开关（localStorage 'jj-sound' 默认开；模块级缓存） ----------------
// v4.9.76 再叠全局游戏音效总开关（game-sound-all）：设置里关了全游戏音效全静
let jjSoundCache: boolean | null = null;
function jjSoundEnabled(): boolean {
  if (!gameSoundAllOn()) return false;
  if (jjSoundCache == null) {
    try { jjSoundCache = window.localStorage.getItem('jj-sound') !== '0'; } catch { jjSoundCache = true; }
  }
  return jjSoundCache;
}
function setJjSound(on: boolean): void {
  try { window.localStorage.setItem('jj-sound', on ? '1' : '0'); } catch { /* 忽略 */ }
  jjSoundCache = on;
}

// ---------------- v4.9.62 战绩/排行榜数据形状（服务端 jjHistoryFor / jjLeaderboardFor） ----------------
interface JjHistoryLite {
  roomId: string;
  roomNo: string;
  at: string;
  myScore: number;
  myRank: number;
  playerCount: number;
  interrupted: boolean;
  members: Array<{ name: string; avatar: string; score: number; isMe: boolean; kind: string }>;
}
interface JjLeaderLite {
  userId: string;
  name: string;
  avatar: string;
  games: number;
  wins: number;
  best: number;
  score: number;
  isMe: boolean;
}

// ---------------- 联系人解析（头像/名字跟随全局 + 备注优先——v4.9.60 机主令） ----------------
function useRosterChars(): ContactRecord[] {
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

export default function JumpJumpApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const [best, setBest] = useState(0);
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);
  const [sheet, setSheet] = useState<'none' | 'invite'>('none');
  const [busy, setBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number } | null>(null);
  const myIdentity = useMyGlobalIdentity();
  // v4.9.62 机主令「跳一跳添加战绩和排行榜」：首页悬浮胶囊底栏入口面板
  const [panel, setPanel] = useState<'none' | 'stats' | 'rank' | 'settings'>('none');
  // v4.9.60 根修（对齐斗地主 v4.9.57 同款）：退出已结束房间后，服务端 ended 房的
  // SSE 回声会把 gameRoom 塞回来，screen 还在 home 时旧逻辑会自动跳回对局界面。
  // 退出瞬间给房间打「退出中」标：同房间一律不渲染/不自动进房；换新房间自动解标。
  const [exitRoomId, setExitRoomId] = useState<string | null>(null);

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.setTimeout(() => setToastMsg(''), 2000);
  }, []);

  useEffect(() => {
    const v = Number(localStorage.getItem('jj-best') ?? '0');
    if (Number.isFinite(v)) setBest(v);
  }, []);

  // v4.9.63 机主令「加轻快背景音乐（带开关）」：App 打开即按开关起 BGM，设置可关；离开停止
  useEffect(() => bindBgm('jj'), []);

  // 匹配成功（SSE 'matched' → gameRoom 落地）→ 关等待浮层自动进对局
  useEffect(() => {
    if (matchState && gameRoom?.kind === 'jumpjump') setMatchState(null);
  }, [gameRoom?.id, gameRoom?.kind, matchState]);

  // 进入时已有进行中的跳一跳房间 → 直接进房（v4.9.60：刚退出的房间除外——SSE 回声不再拉回去）
  // v4.9.61 机主令「本局结果弹窗偶尔莫名其妙冒出来」根修：已结束的旧房（服务端保留 10 分钟供再来一局）
  // 旧逻辑也会拉回对局界面 → 结算弹窗凭空弹出；现在 ended 房一律不自动进，留在首页。
  useEffect(() => {
    if (gameRoom?.kind === 'jumpjump' && screen === 'home' && gameRoom.id !== exitRoomId) {
      if (gameRoom.status === 'ended') return;
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'room');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind, exitRoomId]);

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
  useEffect(() => {
    if (exitRoomId && (!gameRoom || gameRoom.id !== exitRoomId)) setExitRoomId(null);
  }, [gameRoom?.id, exitRoomId]);
  const exitedRoom = exitRoomId != null && kindRoom?.id === exitRoomId;
  const inRoomLobby = (screen === 'lobby' || screen === 'home') && kindRoom && kindRoom.status === 'waiting' && !exitedRoom;
  const inRoomPlaying = (screen === 'room' || screen === 'lobby') && kindRoom && (kindRoom.status === 'playing' || kindRoom.status === 'ended') && !exitedRoom;

  return (
    <IOSScreen className="bg-[#d9e7f2] dark:bg-[#0c1622]">
      {toastMsg && (
        <div className="absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-[#22304a]/88 px-4 py-2 text-[13px] text-white">{toastMsg}</div>
      )}
      {screen === 'home' && (!kindRoom || kindRoom.status === 'ended' || exitedRoom) && (
        <HomeScreen
          best={best}
          busy={busy}
          authed={!!me}
          onCreate={createRoom}
          onSolo={() => setScreen('solo')}
          onMatch={matchStranger}
          onPanel={(p) => setPanel(p)}
        />
      )}
      {screen === 'home' && panel === 'stats' && <JjStatsPanel onClose={() => setPanel('none')} onToast={toast} />}
      {screen === 'home' && panel === 'rank' && <JjRankPanel onClose={() => setPanel('none')} onToast={toast} />}
      {screen === 'home' && panel === 'settings' && <JjSettingsPanel onClose={() => setPanel('none')} />}
      {screen === 'solo' && <SoloGame onExit={() => setScreen('home')} onBest={setBest} />}
      {inRoomLobby && <RoomLobby room={kindRoom} onToast={toast} onLeave={() => setScreen('home')} setSheet={setSheet} markExited={(id) => setExitRoomId(id)} />}
      {inRoomPlaying && <RoomGame room={kindRoom} onExit={() => setScreen('home')} onToast={toast} markExited={(id) => setExitRoomId(id)} />}
      {sheet !== 'none' && kindRoom && kindRoom.status === 'waiting' && (
        <InviteSheet room={kindRoom} onClose={() => setSheet('none')} onToast={toast} />
      )}
      {matchState?.open && (
        <GameMatchOverlay
          gameName="跳一跳"
          players={matchState.players}
          startedAt={matchState.at}
          myAvatar={myIdentity.avatar || undefined}
          myName={myIdentity.name}
          onCancel={() => void cancelMatch()}
        />
      )}
    </IOSScreen>
  );
}

// ---------------- 首页（v4.9.60 蓝灰白玻璃 + 胶囊小徽） ----------------
function HomeScreen({ best, busy, authed, onCreate, onSolo, onMatch, onPanel }: {
  best: number; busy: boolean; authed: boolean;
  onCreate: () => void; onSolo: () => void; onMatch: () => void;
  onPanel: (p: 'stats' | 'rank' | 'settings') => void;
}) {
  const backHome = useCallback((): void => { useUI.getState().closeApp(); }, []);
  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: SKY_BG }}>
      {/* 顶部日光 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[280px]" style={{
        background: 'radial-gradient(ellipse 85% 55% at 50% -14%, rgba(255,255,255,0.6) 0%, rgba(255,255,255,0.2) 40%, transparent 72%)',
      }} />
      {/* 标题（可点回主屏）+ 最高分胶囊。v4.9.71 安全区口径统一：旧值 pt-[64px] 是
          v4.9.59 竖屏化时的遗留——比 54px 状态栏带多让 10px，首页标题比同构的
          五子棋/你画我猜/谁是卧底首页（均 pt-[54px]）整体低一截；统一到 54 全游戏口径 */}
      <div className="relative flex shrink-0 items-end justify-between px-6 pb-3 pt-[54px]">
        <button
          type="button"
          onClick={backHome}
          aria-label="跳一跳，点按返回主界面"
          className="flex items-center gap-1 text-left active:opacity-60"
        >
          <ChevronLeft className="h-6 w-6 shrink-0 text-[#1c3a5c]/70" strokeWidth={2.5} />
          <span className="text-[27px] font-black tracking-wide text-[#16283c]">跳一跳</span>
        </button>
        <div className={`flex flex-col items-end rounded-full px-3.5 py-1.5 ${GLASS} ${GLASS_SHADOW}`}>
          <div className={`flex items-center gap-1 text-[10.5px] font-bold ${INK_FAINT}`}><Trophy className="h-3 w-3 text-[#d9a13b]" /> 最高分</div>
          <div className={`text-[20px] font-black leading-none tabular-nums ${INK}`}>{best}</div>
        </div>
      </div>

      {/* 等轴测小景（纯 SVG 装饰 · 蓝灰白口径） */}
      <div className={`relative mx-5 mt-2 overflow-hidden rounded-3xl px-4 py-4 ${GLASS} ${GLASS_SHADOW}`}>
        <svg viewBox="0 0 320 132" className="h-[118px] w-full" aria-hidden="true">
          <defs>
            <linearGradient id="jjSky" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#dfeaf4" />
              <stop offset="1" stopColor="#b7cfe2" />
            </linearGradient>
          </defs>
          <rect width="320" height="132" fill="url(#jjSky)" />
          {[[30, 18, 1.4], [70, 34, 1], [120, 14, 1.1], [200, 26, 1.3], [260, 16, 1], [292, 40, 1.2]].map(([x, y, r], i) => (
            <circle key={i} cx={x} cy={y} r={r} fill="#fff" opacity={0.8} />
          ))}
          <polygon points="0,86 46,58 96,86" fill="#93b3cf" opacity="0.7" />
          <polygon points="210,90 262,52 320,90" fill="#93b3cf" opacity="0.7" />
          {/* 方块 1（雾蓝） */}
          <g transform="translate(58,62)">
            <polygon points="0,-18 26,-32 52,-18 26,-4" fill="#e8f0f7" />
            <polygon points="0,-18 26,-4 26,26 0,12" fill="#b9cde0" />
            <polygon points="52,-18 26,-4 26,26 52,12" fill="#9db7cd" />
          </g>
          {/* 方块 2（灰蓝 · 音乐盒） */}
          <g transform="translate(146,84)">
            <polygon points="0,-16 23,-29 46,-16 23,-3" fill="#dde8f2" />
            <polygon points="0,-16 23,-3 23,26 0,13" fill="#a9c1d6" />
            <polygon points="46,-16 23,-3 23,26 46,13" fill="#8fa9c2" />
            <text x="11" y="-4" fontSize="11" fill="#2f6bdf" fontWeight="bold">♪</text>
          </g>
          {/* 方块 3（云白） */}
          <g transform="translate(226,58)">
            <polygon points="0,-14 20,-25 40,-14 20,-3" fill="#f5f8fb" />
            <polygon points="0,-14 20,-3 20,22 0,11" fill="#c2d4e4" />
            <polygon points="40,-14 20,-3 20,22 40,11" fill="#a6bdcf" />
          </g>
          {/* 棋子（海军蓝 + 白高光） */}
          <g transform="translate(78,52)">
            <ellipse cx="2" cy="2" rx="9" ry="4" fill="#1c3a5c" opacity="0.18" />
            <path d="M -8,0 Q -6,-16 -4,-22 L 4,-22 Q 6,-16 8,0 Z" fill="#27405e" stroke="#9fc3e8" strokeWidth="1" strokeOpacity="0.6" />
            <circle cx="0" cy="-27" r="5.5" fill="#2e4d70" stroke="#9fc3e8" strokeWidth="1" strokeOpacity="0.6" />
            <circle cx="-2" cy="-29" r="1.6" fill="#fff" opacity={0.8} />
          </g>
        </svg>
        <div className={`mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] font-medium ${INK_FAINT}`}>
          <span>井盖 +5</span><span className="opacity-40">·</span><span>魔方 +10</span><span className="opacity-40">·</span><span>便利店 +15</span><span className="opacity-40">·</span><span>音乐盒 +30</span>
        </div>
      </div>

      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-5 pb-24 pt-4">
        {/* 主入口：单人（蓝渐变大按钮） */}
        <button
          type="button"
          onClick={onSolo}
          className="relative flex w-full items-center gap-3.5 overflow-hidden rounded-3xl p-4 text-left text-white active:scale-[0.98]"
          style={{ background: 'linear-gradient(135deg, #3d7bf5 0%, #2f6bdf 58%, #2558bd 100%)', boxShadow: '0 8px 22px rgba(47,107,223,0.40)' }}
        >
          <span className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse 52% 80% at 18% -6%, rgba(255,255,255,0.30) 0%, transparent 55%)' }} />
          <span className="relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/25">
            <Play className="h-6 w-6 text-white" />
          </span>
          <span className="relative min-w-0 flex-1">
            <span className="block text-[17.5px] font-black">单人挑战</span>
            <span className="mt-0.5 block text-[12px] font-medium text-white/85">竖屏画布 · 长按蓄力起跳，刷新最高分</span>
          </span>
          <ChevronLeft className="relative h-5 w-5 rotate-180 opacity-80" />
        </button>

        {/* 次入口：多人房间 / 匹配陌生人（白玻璃卡） */}
        <button
          type="button"
          disabled={busy || !authed}
          onClick={onCreate}
          className={`mt-3.5 flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-45 ${GLASS} ${GLASS_SHADOW}`}
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/75">
            <Users className="h-6 w-6 text-[#1d5f9e]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[16.5px] font-bold ${INK}`}>多人房间</span>
            <span className={`mt-0.5 block text-[12px] font-medium ${INK_FAINT}`}>邀好友和 AI · 轮流跳跃的棋局（2~4 人）</span>
          </span>
          {busy ? <Loader2 className="h-5 w-5 animate-spin text-[#1d5f9e]" /> : <ChevronLeft className={`h-5 w-5 rotate-180 ${INK_SOFT}`} />}
        </button>
        <button
          type="button"
          disabled={busy || !authed}
          onClick={onMatch}
          className={`mt-3.5 flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-45 ${GLASS} ${GLASS_SHADOW}`}
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/75">
            <Swords className="h-6 w-6 text-[#1d5f9e]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[16.5px] font-bold ${INK}`}>匹配陌生人</span>
            <span className={`mt-0.5 block text-[12px] font-medium ${INK_FAINT}`}>匹配全网玩家，人不够自动补 AI</span>
          </span>
          {busy ? <Loader2 className="h-5 w-5 animate-spin text-[#1d5f9e]" /> : <ChevronLeft className={`h-5 w-5 rotate-180 ${INK_SOFT}`} />}
        </button>
      </div>

      {/* v4.9.62 机主令「跳一跳添加战绩和排行榜」：悬浮胶囊底栏（对齐斗地主首页口径） */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-5 pb-[max(14px,env(safe-area-inset-bottom))]">
        <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/70 bg-white/60 p-1.5 shadow-[0_10px_30px_rgba(28,58,92,0.28)] backdrop-blur-xl">
          <button type="button" onClick={() => onPanel('stats')} aria-label="我的战绩" className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold text-[#1c3a5c] transition-colors active:bg-[#1c3a5c]/8">
            <History className="h-[17px] w-[17px]" /> 战绩
          </button>
          <span className="mx-0.5 h-4 w-px bg-[#1c3a5c]/12" />
          <button type="button" onClick={() => onPanel('rank')} aria-label="排行榜" className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold text-[#1c3a5c] transition-colors active:bg-[#1c3a5c]/8">
            <BarChart3 className="h-[17px] w-[17px]" /> 排行榜
          </button>
          <span className="mx-0.5 h-4 w-px bg-[#1c3a5c]/12" />
          <button type="button" onClick={() => onPanel('settings')} aria-label="设置" className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold text-[#1c3a5c] transition-colors active:bg-[#1c3a5c]/8">
            <SettingsIcon className="h-[17px] w-[17px]" /> 设置
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 房间大厅（v4.9.60 蓝灰白玻璃 + 全局头像） ----------------
function RoomLobby({ room, onToast, onLeave, setSheet, markExited }: {
  room: GameRoomView; onToast: (m: string) => void; onLeave: () => void; setSheet: (s: 'none' | 'invite') => void; markExited: (roomId: string) => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const meProfile = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  const iAmHost = room.hostUserId === myUserId;
  const [busy, setBusy] = useState(false);
  const roomNo = room.id.slice(-6).toUpperCase();

  /** v4.9.60 机主令「头像 AI 头像联机头像还有名字都跟随全局」；v4.9.62 AI 路人纯色头像 */
  const resolveMember = useCallback((m: GameMemberView): { name: string; avatar?: string; noText?: boolean } => {
    if (m.isMe) {
      return {
        name: platformName(meProfile, 'wx') || meProfile?.nickname || m.name || '我',
        avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined,
      };
    }
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      // v4.9.62 机主令「匹配 AI 的头像改纯色、不显示文字」：无联系人档案的 AI（匹配补位的路人）纯色块无字母
      return { name: c ? displayNameOf(c) : m.name, avatar: (c?.avatar ?? '') || undefined, noText: !c };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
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
    markExited(room.id); // v4.9.60：退出标记先行（SSE 回声不再拉回房间界面）
    try {
      await onlineApi.gameLeave(room.id);
      useOnline.getState().setGameRoom(null);
    } catch { /* 房间已散 */ }
    onLeave();
  };

  const others = room.members.filter((m) => !m.isMe);

  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: SKY_BG }}>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[280px]" style={{
        background: 'radial-gradient(ellipse 85% 55% at 50% -14%, rgba(255,255,255,0.6) 0%, rgba(255,255,255,0.2) 40%, transparent 72%)',
      }} />
      <IOSNavBar
        title="跳一跳房间"
        large={false}
        transparent
        left={
          <button type="button" aria-label="退出房间" onClick={() => void leave()} className="-ml-1 flex items-center text-[17px] text-[#1c3a5c] active:opacity-50">
            <LogOut className="h-5 w-5" /> 退出
          </button>
        }
        right={null}
      />
      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-4 pb-6">
        {/* 房间号 + 人数 */}
        <div className={`mx-auto mt-1 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium ${INK_SOFT} ${GLASS}`}>
          <span className={INK_FAINT}>房间 {roomNo}</span>
          <span className="h-3 w-px bg-[#1c3a5c]/12" />
          <span className="font-bold tabular-nums text-[#2f6bdf]">{room.members.length}/4</span>
        </div>

        {/* 座位：圆形（对齐斗地主大厅观感）——空位虚线圆 + 等待加入 */}
        <div className="mx-auto mt-3.5 flex w-full max-w-[340px] flex-col gap-2.5">
          <div className="flex justify-center gap-8">
            {others.slice(0, 3).map((m) => {
              const r = resolveMember(m);
              return (
                <div key={m.id} className="flex w-[92px] flex-col items-center gap-1.5">
                  <span className="rounded-full shadow-[0_3px_12px_rgba(24,36,54,0.18)]">
                    <AvatarImg src={r.avatar} name={r.name} size={62} shape="circle" noText={r.noText} />
                  </span>
                  <span className="flex max-w-full items-center gap-1">
                    <span className="max-w-[76px] truncate text-[12px] font-bold text-[#1c3a5c]">{r.name}</span>
                    {/* v4.9.63 机主令「跳一跳房间界面不用显示ai和联机标签」：AI 徽章删除 */}
                    {room.hostUserId === m.userId && m.kind === 'user' && (
                      <span className="flex shrink-0 items-center rounded-full bg-[#f0b429] px-1 py-[1px] text-[8.5px] font-bold text-[#5b3a06] shadow"><Crown className="h-2 w-2" />房主</span>
                    )}
                  </span>
                  <span className={`text-[10px] ${INK_FAINT}`}>已就座</span>
                </div>
              );
            })}
            {Array.from({ length: Math.max(0, 3 - others.length) }).map((_, i) => (
              <div key={`slot-${i}`} className="flex w-[92px] flex-col items-center gap-1.5">
                <span className="flex h-[62px] w-[62px] items-center justify-center rounded-full border-[1.5px] border-dashed border-[#8ba4bd]/70 bg-white/50">
                  <Plus className="h-5 w-5 text-[#8ba4bd]" />
                </span>
                <span className={`text-[11px] font-medium ${INK_FAINT}`}>等待加入</span>
              </div>
            ))}
          </div>
          {/* 桌心：玻璃桌面 + 三格装饰 */}
          <div className="relative my-1 flex h-[80px] w-full items-center justify-center">
            <div className={`absolute inset-x-5 top-1/2 h-[54px] -translate-y-1/2 rounded-[999px] ${GLASS} ${GLASS_SHADOW}`}>
              <div className="absolute inset-0 flex items-center justify-center gap-1.5">
                {[0, 1, 2].map((i) => (
                  <svg key={i} viewBox="0 0 44 44" className="h-[34px] w-[34px]" aria-hidden="true">
                    <polygon points="4,16 22,6 40,16 22,26" fill="#e8f0f7" stroke="#a9c4da" strokeWidth="1" />
                    <polygon points="4,16 22,26 22,42 4,32" fill="#b9cde0" stroke="#a9c4da" strokeWidth="1" />
                    <polygon points="40,16 22,26 22,42 40,32" fill="#9db7cd" stroke="#a9c4da" strokeWidth="1" />
                  </svg>
                ))}
              </div>
            </div>
          </div>
          {/* 我的座位 */}
          {(() => {
            const m = room.members.find((x) => x.isMe);
            if (!m) return null;
            const r = resolveMember(m);
            return (
              <div className="flex w-[92px] flex-col items-center gap-1.5">
                <span className="rounded-full shadow-[0_3px_12px_rgba(24,36,54,0.18)]">
                  <AvatarImg src={r.avatar} name={r.name} size={62} shape="circle" />
                </span>
                <span className="flex max-w-full items-center gap-1">
                  <span className="max-w-[62px] truncate text-[12px] font-bold text-[#1c3a5c]">{r.name}</span>
                  {iAmHost && (
                    <span className="flex shrink-0 items-center rounded-full bg-[#f0b429] px-1 py-[1px] text-[8.5px] font-bold text-[#5b3a06] shadow"><Crown className="h-2 w-2" />房主</span>
                  )}
                </span>
                <span className={`text-[10px] ${INK_FAINT}`}>{iAmHost ? '房间由你做主' : '已就座'}</span>
              </div>
            );
          })()}
        </div>

        {/* 邀请好友（机主令「和斗地主一样」：好友 + AI 单表混排浮层） */}
        {iAmHost && (
          <button type="button" onClick={() => setSheet('invite')} className={`mx-auto mt-5 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl py-3 text-[15px] font-bold text-[#2f6bdf] active:opacity-70 ${GLASS} ${GLASS_SHADOW}`}>
            <Users className="h-4 w-4" /> 邀请好友
          </button>
        )}
        {iAmHost && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void start()}
            className={`mx-auto mt-3 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl py-3.5 text-[16px] font-bold active:scale-[0.98] disabled:opacity-50 ${BLUE_BTN}`}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {busy ? '开局中…' : '开局'}
          </button>
        )}
        {!iAmHost && (
          <div className={`mx-auto mt-5 flex w-full max-w-[320px] items-center justify-center rounded-2xl py-3 text-[13px] font-medium ${INK_SOFT} ${GLASS_SOFT}`}>
            等房主开局
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- 邀请浮层（v4.9.60 机主令「和斗地主一样」：好友 + AI 角色单表白玻璃） ----------------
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
      // v4.9.63 机主令「我邀请他玩游戏，应该是我发给他卡片，然后他再给我发送一张同意卡片」：
      // 先以我的口吻落一张由我发出的邀请卡（右侧气泡，点卡片回房间）
      const meProfile = useOnline.getState().me;
      const myName = meProfile ? (platformName(meProfile, 'wx') || meProfile.nickname || '我') : '我';
      const inviteNotes = [
        `一起玩跳一跳？轮流跳的那种！点下面的卡片进房间~`,
        `跳一跳房间开好了，就等你入座，点卡片直接进~`,
        `来比比谁跳得远！点卡片进房间，我先开个头~`,
      ];
      appendLocalGameCard('wx', c.id, {
        gameKind: 'jumpjump', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
        contactId: c.id, fromName: myName, mine: true, cardType: 'invite',
        toName: displayNameOf(c), note: inviteNotes[Math.floor(Math.random() * inviteNotes.length)],
      });
      const r = await onlineApi.gameAddAi(room.id, {
        name: displayNameOf(c), avatar: c.avatar ?? '', localCharId: c.id,
        persona: c.persona, background: c.background, expressStyle: c.expressStyle,
        customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
        occupation: c.occupation, region: c.region, nickname: c.nickname,
      });
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      // v4.9.63 对齐机主令：AI 接受邀请入座 → 由 AI 发一张「同意卡」给我（点卡片回房间大厅）
      const acceptNotes = [
        '来啦来啦！房间我进来了，就等你开局了，点这张卡回房间~',
        '收到！我已经站在起跳格上了，快点开局吧，脚都痒了！',
        '进房间啦！就等你这个房主发车，点卡片回房间~',
      ];
      appendLocalGameCard('wx', c.id, {
        gameKind: 'jumpjump', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
        contactId: c.id, fromName: displayNameOf(c), fromAvatar: c.avatar ?? '',
        cardType: 'agree', toName: myName,
        note: acceptNotes[Math.floor(Math.random() * acceptNotes.length)],
      });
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
        className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl border-t border-white/80 bg-white/92 p-4 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#1c3a5c]/15" />
        <div className="flex items-center justify-between px-1 pb-3">
          <div className={`text-[17px] font-bold ${INK}`}>邀请好友</div>
          <button type="button" aria-label="关闭" onClick={onClose} className={`rounded-full px-2.5 py-1 text-[12.5px] font-medium ${INK_SOFT} ${GLASS}`}>关闭</button>
        </div>

        {friends.length === 0 && chars.length === 0 && (
          <div className="rounded-xl bg-[#eef3f8] px-3 py-8 text-center text-[13px] font-medium text-[#5b7188]">
            还没有好友 · 先去微信「找人」加好友，或在联系人里添加 AI 角色
          </div>
        )}
        {friends.map((f) => (
          <button key={`f-${f.userId}`} type="button" onClick={() => void inviteFriend(f.userId)} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#eef3f8]">
            <AvatarImg src={platformAvatar(f, 'wx') || f.avatar || undefined} name={onlineDisplayName(f, 'wx')} size={42} shape="circle" />
            <div className="min-w-0 flex-1">
              <div className={`truncate text-[15px] font-medium ${INK}`}>{onlineDisplayName(f, 'wx')}</div>
              <div className={`text-[11px] ${INK_FAINT}`}>{f.online ? '在线' : '离线'}</div>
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
            className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#eef3f8] disabled:opacity-50"
          >
            <AvatarImg src={c.avatar ?? undefined} name={displayNameOf(c)} size={42} shape="circle" noText={!c.avatar} />
            <div className="min-w-0 flex-1">
              <div className={`truncate text-[15px] font-medium ${INK}`}>{displayNameOf(c)}</div>
              <div className={`truncate text-[11px] ${INK_FAINT}`}>{c.persona?.slice(0, 30) ?? ''}</div>
            </div>
            <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${BLUE_BTN}`}>邀请</span>
          </button>
        ))}
        <div className="h-4" />
      </div>
    </div>
  );
}

// ---------------- 游戏画布（v4.9.60：引擎多棋子 + 外部回合同步驱动） ----------------
/** v4.9.115 牌桌动态冒话节流（每位 AI 20s 冷却——摔死必说、大连击五成概率）。
 *  机主令「删罐头：AI 根据人设记忆上下文和内容来说话」——只走 LLM（人设+记忆+牌局语境），
 *  LLM 挂了/没配 API 宁可沉默，不再播罐头台词。 */
const jjTalkAtRef = new Map<string, number>();
async function jjAiSay(room: GameRoomView, actor: GameMemberView, event: string, kind: '摔死' | '连击'): Promise<void> {
  const now = Date.now();
  if (now - (jjTalkAtRef.get(actor.id) ?? 0) < 20_000) return;
  if (kind === '连击' && Math.random() > 0.5) return;
  jjTalkAtRef.set(actor.id, now);
  try {
    const history = (useOnline.getState().msgs[`k:${room.id}`] ?? []).slice(-12)
      .map((m) => ({ name: m.senderName || '牌友', text: m.content, from: (m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system') as 'ai' | 'user' | 'system' }));
    const segs = await gameAiChatReply(
      { id: actor.id, name: actor.name, localCharId: actor.localCharId, snapshot: actor.snapshot },
      {
        gameName: '跳一跳',
        gameContext: event,
        history,
        trigger: { name: '系统', text: event, from: 'system' },
        roster: room.members.map((m) => `${m.name}（${m.kind === 'ai' ? 'AI牌友' : '真人'}）`).join('、'),
      },
      { replyCount: 1 },
    );
    const line = segs.length > 0 ? segs[0].slice(0, 40) : '';
    if (line) {
      const res = await onlineApi.gameChatSendAi(room.id, actor.id, 'text', line);
      useOnline.getState().appendMsg(res.message);
    }
  } catch { /* 冒话失败静默 */ }
}

function GameCanvas({
  seq, players, activeId, localId, mountKey, hud, onDeath, onScore, serverTurn,
}: {
  seq: JjSequence;
  players: JjPlayerRender[];
  activeId: string;
  localId: string;
  /** 重挂载键（重开新局） */
  mountKey: string | number;
  /** 叠加在画布上的 HUD（计分板/横幅由父级管理，画布只管 3D） */
  hud?: ReactNode;
  /** v4.9.61 true=联机回合制（跳完一格锁到服务端确认）；false=单人（不锁） */
  serverTurn?: boolean;
  onDeath: (finalScore: number) => void;
  onScore: (score: number, info: Jump3dScoreInfo, blockIdx: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const gameRef = useRef<JumpJump3D | null>(null);
  const cbRef = useRef({ onDeath, onScore });
  cbRef.current = { onDeath, onScore };
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    let game: JumpJump3D | null = null;
    try {
      game = new JumpJump3D(wrap, seq, {
        onScore: (s, info, idx) => cbRef.current.onScore(s, info, idx),
        onDeath: (final) => cbRef.current.onDeath(final),
        sfx: (name) => {
          if (name === 'jump') { SND_JUMP(); hapticJump(); setStarted(true); }
          else if (name === 'perfect') SND_PERFECT();
          else if (name === 'special') SND_SPECIAL();
          else if (name === 'land') SND_LAND();
          else SND_DEAD();
        },
      }, { players, activeId, localId, serverTurn: serverTurn === true });
      gameRef.current = game;
    } catch {
      /* WebGL 不可用的极端环境兜底：保持空白面板 */
    }
    return () => {
      gameRef.current = null;
      game?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq, mountKey]);

  // 服务端回合广播 → 引擎同步（他人跳格补间 / 出局跌倒 / 回合切换与光环）
  const syncKey = useMemo(() => `${JSON.stringify(players)}|${activeId}`, [players, activeId]);
  useEffect(() => {
    gameRef.current?.syncPlayers(players, activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

  return (
    <div
      ref={wrapRef}
      className="relative h-full w-full select-none overflow-hidden"
      style={{
        background: 'linear-gradient(180deg, #dfeaf3 0%, #eaf1f8 48%, #f2f6fa 100%)',
        // v4.9.71 长按失灵根修配套：画布层 touch-action 的祖先链保险——个别 iOS 版本
        // 对 canvas 这类替换元素自身的 touch-action:none 计算有缺陷（命中的触摸仍被
        // 页面手势接管 → pointercancel 被系统吞掉后偶发卡「已按下」态），容器层一并
        // none 双保险；WebkitTouchCallout 同理在容器级再禁长按呼出（不依赖继承链）。
        touchAction: 'none',
        WebkitTouchCallout: 'none',
      }}
    >
      {hud}
      {!started && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[13%] z-10 flex flex-col items-center gap-1.5">
          <div className={`rounded-full px-4 py-1.5 text-[13px] font-semibold ${INK} ${GLASS}`}>长按蓄力 · 松手起跳</div>
          <div className={`text-[11px] ${INK_FAINT}`}>踩中中心可连击加分 · 特殊方块有惊喜</div>
        </div>
      )}
    </div>
  );
}

// ---------------- 单人模式（竖屏画布 + 顶栏避状态栏） ----------------
function SoloGame({ onExit, onBest }: { onExit: () => void; onBest: (n: number) => void }) {
  const [gameKey, setGameKey] = useState(0);
  const seq = useMemo(() => genSequence(`solo-${gameKey}-${Date.now().toString(36)}`, 400), [gameKey]);
  const [over, setOver] = useState(false);
  const [finalScore, setFinalScore] = useState(0);
  const [score, setScore] = useState(0);
  const [bestNow, setBestNow] = useState(0);
  /** v4.9.92 美化：本局破纪录标记（结束面板金胶囊「新纪录」） */
  const [newRecord, setNewRecord] = useState(false);
  const [pop, setPop] = useState<{ id: number; main: string; sub?: string; tone: 'perfect' | 'special' } | null>(null);
  const popTimer = useRef(0);

  useEffect(() => {
    setBestNow(Number(localStorage.getItem('jj-best') ?? '0'));
    setScore(0);
    setOver(false);
    setNewRecord(false);
  }, [gameKey]);

  const handleScore = useCallback((s: number, info: Jump3dScoreInfo) => {
    setScore(s);
    if (info.perfect || info.specialName) {
      const sub = info.specialName
        ? `${info.specialName}${info.bonus > 0 ? ` +${info.bonus}` : ''}`
        : (info.perfect && info.combo > 1 ? `${info.combo} 连击` : undefined);
      setPop({ id: Date.now(), main: `+${info.gained}`, sub, tone: info.perfect ? 'perfect' : 'special' });
      window.clearTimeout(popTimer.current);
      popTimer.current = window.setTimeout(() => setPop(null), 1400);
    }
  }, []);

  const handleDeath = useCallback((sc: number) => {
    setFinalScore(sc);
    setOver(true);
    const prev = Number(localStorage.getItem('jj-best') ?? '0');
    const isNew = sc > prev;
    setNewRecord(isNew);
    if (isNew) {
      localStorage.setItem('jj-best', String(sc));
      onBest(sc);
      setBestNow(sc);
    }
  }, [onBest]);

  /** v4.9.61 机主令「自己玩的时候不用显示『我』标签」：名字传空 → 引擎不画名牌 */
  const players = useMemo<JjPlayerRender[]>(() => [{ id: 'me', name: '', blockIdx: 0, dead: false }], []);

  return (
    <div className="relative h-full w-full">
      {!over && (
        <GameCanvas
          seq={seq}
          players={players}
          activeId="me"
          localId="me"
          mountKey={gameKey}
          onScore={(s, info) => handleScore(s, info)}
          onDeath={handleDeath}
          hud={(
            <>
              {/* HUD：顶部居中当前分（避开状态栏）。v4.9.70 安全区口径统一：旧值 top-[52px]
                  比 54px 状态栏带矮 2px——分数顶进状态栏带内、与房间模式计分板（top-[54px]）
                  和顶栏胶囊（pt-[54px]）不同基线；统一到 54 全游戏口径（gomoku/drawguess 同款） */}
              <div data-testid="jj-score" className="pointer-events-none absolute inset-x-0 top-[54px] z-10 text-center text-[46px] font-black leading-none tabular-nums text-[#27405e] drop-shadow-[0_1px_0_rgba(255,255,255,0.9)]">
                {score}
              </div>
              {pop && (
                <div key={pop.id} className="pointer-events-none absolute inset-x-0 top-[30%] z-10 flex justify-center">
                  <div className="flex flex-col items-center" style={{ color: pop.tone === 'perfect' ? '#2f6bdf' : '#c98a2d', animation: 'jjPopFloat 1.4s ease-out forwards' }}>
                    <div className="text-[30px] font-black tabular-nums drop-shadow-[0_1px_0_rgba(255,255,255,0.9)]">{pop.main}</div>
                    {pop.sub && <div className="text-[13px] font-bold">{pop.sub}</div>}
                  </div>
                </div>
              )}
              <style>{'@keyframes jjPopFloat { 0% { opacity: 0; transform: translateY(14px) scale(.7); } 18% { opacity: 1; transform: translateY(0) scale(1.06); } 70% { opacity: 1; } 100% { opacity: 0; transform: translateY(-26px) scale(.92); } }'}</style>
            </>
          )}
        />
      )}
      {/* 竖屏顶栏：返回（左）+ 最高分（右），避开状态栏 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between px-3 pt-[54px]">
        <button
          type="button"
          aria-label="返回首页"
          onClick={onExit}
          className="pointer-events-auto -ml-1 flex items-center rounded-full border border-white/70 bg-white/70 px-3 py-1.5 text-[14px] font-semibold text-[#27405e] shadow-sm backdrop-blur active:opacity-60"
        >
          <ChevronLeft className="h-4.5 w-4.5" /> 返回
        </button>
        <div className="rounded-full border border-white/70 bg-white/70 px-3 py-1 text-[12px] font-bold text-[#3f5a74] shadow-sm backdrop-blur">
          最高 <b className="tabular-nums text-[#2f6bdf]">{Math.max(bestNow, finalScore)}</b>
        </div>
      </div>
      {over && (
        /* v4.9.92 美化：雾蓝遮罩更通透（blur 2→6px）+ 结束卡去双层背景——纯白卡顶加
         * 蓝渐变饰条 + Trophy 圆徽 + 破纪录金胶囊 + 主按钮渐变深投影 */
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#22304a]/25 backdrop-blur-[6px]">
          <div className="relative w-[320px] overflow-hidden rounded-3xl bg-white text-center shadow-[0_22px_50px_rgba(20,40,66,0.28)]" style={{ animation: 'jjPop .3s cubic-bezier(.2,.9,.3,1.2) both' }}>
            <style>{'@keyframes jjPop { from { transform: scale(.7); opacity: 0; } }'}</style>
            <div aria-hidden="true" className="h-[6px] w-full bg-gradient-to-r from-[#3d7bf5] via-[#2f6bdf] to-[#1d54c4]" />
            <div className="p-6 pt-4">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#2f6bdf]/10">
                <Trophy className="h-6 w-6 text-[#f0b429]" strokeWidth={1.9} />
              </span>
              <div className={`mt-2 text-[13px] ${INK_FAINT}`}>本局得分</div>
              <div className="mt-1 bg-gradient-to-b from-[#27405e] to-[#2f6bdf] bg-clip-text text-[56px] font-black leading-none tabular-nums text-transparent">{finalScore}</div>
              {newRecord ? (
                <div className="mx-auto mt-2 w-fit rounded-full bg-gradient-to-r from-[#f0b429] to-[#d99a1f] px-3 py-1 text-[11.5px] font-bold text-[#5b3a06] shadow-[0_2px_10px_rgba(240,180,41,0.45)]">
                  新纪录！超越了历史最高
                </div>
              ) : null}
              <div className={`mt-2 text-[12px] ${INK_FAINT}`}>历史最高 {Math.max(bestNow, finalScore)}</div>
              <button
                type="button"
                onClick={() => { setOver(false); setGameKey((k) => k + 1); }}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#3d7bf5] to-[#2f6bdf] py-3 text-[16px] font-bold text-white shadow-[0_6px_18px_rgba(47,107,223,0.45)] transition active:scale-95"
              >
                <RefreshCw className="h-4 w-4" /> 再来一局
              </button>
              {/* v4.9.61 机主令「本局结果弹窗再来一局下面添加一个返回」 */}
              <button
                type="button"
                onClick={onExit}
                className={`mt-3 flex w-full items-center justify-center gap-2 rounded-full border border-white/70 bg-white/70 py-2.5 text-[15px] font-bold backdrop-blur-xl ${INK}`}
              >
                <ChevronLeft className="h-4 w-4" /> 返回
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- 联机回合制对局（v4.9.60：多棋子同屏轮流跳 · 出局观战 · 全员出局结算） ----------------
function RoomGame({ room, onExit, onToast, markExited }: { room: GameRoomView; onExit: () => void; onToast: (m: string) => void; markExited: (roomId: string) => void; }) {
  const meProfile = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  const jj = room.jj;
  const seq = useMemo(() => genSequence(room.seed || `r${room.id}`, 400), [room.seed, room.id]);
  const myMember = room.members.find((m) => m.isMe) ?? null;
  const myPlayer = jj?.players.find((p) => p.rowId === myMember?.id) ?? null;
  const iDied = myPlayer?.dead ?? false;
  const ended = room.status === 'ended';

  /** 头像/名字跟随全局（v4.9.60 机主令）；v4.9.64 类型补全：noText=匹配路人 AI 纯色块无字母 */
  const resolveMember = useCallback((m: GameMemberView): { name: string; avatar?: string; noText?: boolean } => {
    if (m.isMe) {
      return {
        name: platformName(meProfile, 'wx') || meProfile?.nickname || m.name || '我',
        avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined,
      };
    }
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      // v4.9.62 机主令「匹配 AI 的头像改纯色、不显示文字」：无联系人档案的 AI（匹配补位的路人）纯色块无字母
      return { name: c ? displayNameOf(c) : m.name, avatar: (c?.avatar ?? '') || undefined, noText: !c };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    return { name: m.name, avatar: undefined };
  }, [chars, friends, meProfile]);

  /** 引擎渲染玩家表（座位序 + 全局名解析 → 棋子名牌/计分板同源） */
  const players = useMemo<JjPlayerRender[]>(() => {
    if (!jj) {
      // 旧版无回合态的 playing 房（理论上已被清扫）——全员站 0 号格静态展示
      return room.members.map((m) => ({ id: m.id, name: resolveMember(m).name, blockIdx: 0, dead: false }));
    }
    return jj.players.map((p, i) => {
      const m = room.members.find((x) => x.id === p.rowId);
      const r = m ? resolveMember(m) : { name: `座位${i + 1}` };
      return { id: p.rowId, name: r.name, blockIdx: p.blockIdx, dead: p.dead, score: p.score };
    });
  }, [jj, room.members, resolveMember]);

  const turnMember = jj ? room.members.find((m) => m.id === jj.turnRowId) ?? null : null;
  const myTurn = !!jj && !!myMember && jj.turnRowId === myMember.id && !iDied;
  const turnLabel = turnMember ? resolveMember(turnMember).name : '';
  const aiMembers = room.members.filter((m) => m.kind === 'ai' && m.mine);
  // v4.9.112 牌桌动态（AI 按人设冒话 + 系统播报）——响应式订阅最近几条
  const jjChatRaw = useOnline((s) => (room ? s.msgs[`k:${room.id}`] ?? null : null));
  const jjTalks = (jjChatRaw ?? []).slice(-2);

  /** 我的跳格 / 出局上报（被拒 = 陈旧回合 → 拉权威房态自愈）
   *  v4.9.63 机主令「我跳过了但是提示还是显示轮到你了」根修：响应体直接带回最新房态
   *  （服务端已顺手顺延回合）——立即 setGameRoom，回合横幅/计分板不依赖 SSE 回声即时更新 */
  const reportJump = useCallback((hit: boolean, blockIdx: number, score: number) => {
    if (!myMember || !room.id) return;
    void onlineApi.gameJjJump(room.id, myMember.id, hit, blockIdx, score)
      .then((r) => {
        const fresh = (r as { room?: GameRoomView } | null)?.room ?? null;
        if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
      })
      .catch(() => {
        void onlineApi.game()
          .then((r) => { if (r.room?.id === room.id) useOnline.getState().setGameRoom(r.room); })
          .catch(() => undefined);
      });
  }, [myMember, room.id]);

  // 15s 轻量轮询兜底：SSE 丢帧/断线时自动拉权威回合态（引擎收到 sync 自愈）
  useEffect(() => {
    if (room.status !== 'playing') return;
    const iv = window.setInterval(() => {
      void onlineApi.game()
        .then((r) => { if (r.room?.id === room.id) useOnline.getState().setGameRoom(r.room); })
        .catch(() => undefined);
    }, 15_000);
    return () => window.clearInterval(iv);
  }, [room.id, room.status]);

  // v4.9.114 回合看门狗（谁的浏览器先到点谁点；服务端 phaseAt 权威校验）：
  // 45s 不跳 → 系统代跳一跳——真人挂机/闪退不再卡死全桌
  const jjWatchdogRef = useRef('');
  useEffect(() => {
    if (room.status !== 'playing' || !jj) return;
    const baseAt = jj.phaseAt || 0;
    if (!baseAt) return;
    const leftMs = baseAt + 45_000 - Date.now();
    const key = `${room.id}:${jj.turnRowId}:${jj.phaseAt}`;
    if (leftMs <= 0 && jjWatchdogRef.current !== key) {
      jjWatchdogRef.current = key;
      void onlineApi.gameJjTimeup(room.id).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, jj]);

  /** 我的 AI 座位回合代跳（机主令「如果 AI 是我拉进来的，我浏览器替它跳」）。
   *  v4.9.112 机主令「五款老游戏 AI 也按人设出牌」：不再固定随机技能档——
   *  gameJjProfile 按人设出画像（LLM 读人设判定 稳健/常规/激进；LLM 挂了走人设哈希兜底），
   *  画像决定成功率与准度分布（激进疯批常摔但偶有完美连击、稳健老油条很少摔），
   *  摔死/大连击时按人设冒话进牌桌动态。 */
  const aiPendingRef = useRef(new Map<string, { key: string; timer: number }>());
  const aiProfileRef = useRef(new Map<string, Promise<JjProfile>>());
  const aiComboRef = useRef(new Map<string, number>());
  useEffect(() => {
    if (room.status !== 'playing' || !jj) return;
    const actor = room.members.find((m) => m.id === jj.turnRowId);
    if (!actor || actor.kind !== 'ai' || !actor.mine) return;
    const player = jj.players.find((p) => p.rowId === actor.id);
    if (!player || player.dead) return;
    const guardKey = `${room.seed}:${actor.id}:${player.blockIdx}`;
    const pending = aiPendingRef.current.get(actor.id);
    if (pending && pending.key === guardKey) return; // 同一决策点等待中
    if (pending) window.clearTimeout(pending.timer);
    // 人设画像（每位 AI 一份，首次现算后缓存）
    if (!aiProfileRef.current.has(actor.id)) {
      aiProfileRef.current.set(actor.id, gameJjProfile({ id: actor.id, name: actor.name, localCharId: actor.localCharId, snapshot: actor.snapshot }));
    }
    const timer = window.setTimeout(() => {
      aiPendingRef.current.delete(actor.id);
      // 落点前再核一遍权威态（防定时器悬挂回合已变）
      const z = useOnline.getState().gameRoom;
      if (!z || z.id !== room.id || z.status !== 'playing' || !z.jj) return;
      if (z.jj.turnRowId !== actor.id) return;
      const zp = z.jj.players.find((p) => p.rowId === actor.id);
      if (!zp || zp.dead || zp.blockIdx !== player.blockIdx) return;
      void aiProfileRef.current.get(actor.id)?.then((profile) => {
        const success = Math.random() < profile.skill;
        if (success) {
          const acc = Math.min(1, Math.max(0, 0.45 + Math.random() * 0.5 + profile.accBias)); // 画像准度分布
          const nextBlock = seq.blocks[player.blockIdx + 1];
          const combo = aiComboRef.current.get(actor.id) ?? 0;
          const r = scoreFor(acc, combo, nextBlock?.sp);
          aiComboRef.current.set(actor.id, r.combo);
          void onlineApi.gameJjJump(room.id, actor.id, true, player.blockIdx + 1, player.score + r.score)
            .catch(() => undefined);
          // 连击拉满时按人设吹一句
          if (r.combo >= 3) void jjAiSay(room, actor, `TA 连续踩中中心 ${r.combo} 连击，得分 ${player.score + r.score}`, '连击');
        } else {
          aiComboRef.current.set(actor.id, 0);
          void onlineApi.gameJjJump(room.id, actor.id, false, player.blockIdx, player.score)
            .catch(() => undefined);
          void jjAiSay(room, actor, `TA 在第 ${player.blockIdx + 1} 块摔了出去，定格 ${player.score} 分`, '摔死');
        }
      });
    }, 1000 + Math.random() * 1600);
    aiPendingRef.current.set(actor.id, { key: guardKey, timer });
  }, [room, jj, seq]);

  // 卸载清干净悬挂定时器
  useEffect(() => () => {
    for (const v of aiPendingRef.current.values()) window.clearTimeout(v.timer);
    aiPendingRef.current.clear();
  }, []);

  // 赛后记忆写入（AI 视角）
  const memDone = useRef(false);
  useEffect(() => {
    if (!ended || memDone.current) return;
    memDone.current = true;
    const myName = myMember ? resolveMember(myMember).name : '我';
    for (const m of aiMembers) {
      if (!m.localCharId) continue;
      const sc = room.members.find((x) => x.id === m.id)?.score ?? 0;
      const others = room.members.filter((x) => x.id !== m.id).map((x) => x.name).join('、');
      gameMemoryWrite(
        { id: m.id, name: m.name, localCharId: m.localCharId, snapshot: m.snapshot },
        { gameName: '跳一跳', summary: `和${others}轮流玩跳一跳，我跳到 ${sc} 分，${myName}得了 ${room.members.find((x) => x.isMe)?.score ?? 0} 分。`, roomId: room.id },
      );
    }
    // v4.9.76 战绩中心喂点：跳一跳一局一档（按总分排名；同分并列取最好名次）
    if (myMember) {
      const myScore = myMember.score ?? 0;
      const better = room.members.filter((x) => (x.score ?? 0) > myScore).length;
      const myRank = better + 1;
      recordGameResult({
        kind: 'jumpjump',
        rank: myRank,
        total: room.members.length,
        delta: 0,
        outcome: myRank === 1 ? 'win' : 'loss',
        note: `总分 ${myScore}`,
        players: room.members.filter((x) => x.id !== myMember.id).map((x) => ({ name: resolveMember(x).name, avatar: resolveMember(x).avatar })),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);

  const restart = async (): Promise<void> => {
    try {
      const r = await onlineApi.gameRestart(room.id);
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      aiPendingRef.current.clear();
      aiComboRef.current.clear();
      memDone.current = false;
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const leave = async (): Promise<void> => {
    // v4.9.60：先打退出标记（SSE ended 回声不再拉回房间界面），再走网络拆座位
    markExited(room.id);
    try {
      await onlineApi.gameLeave(room.id);
    } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
    onExit();
  };

  /** 计分板行（座位序；当前回合高亮、出局灰） */
  const rankRows = [...room.members].sort((a, b) => a.seat - b.seat).map((m, i) => {
    const p = jj?.players.find((x) => x.rowId === m.id);
    const r = resolveMember(m);
    return { m, r, p, i };
  });
  const ranking = [...room.members].sort((a, b) => b.score - a.score);

  // 我是冠军 → 欢庆震动（只震一次，ended 翻真触发）
  const winBuzzRef = useRef(false);
  useEffect(() => {
    if (!ended || winBuzzRef.current) return;
    winBuzzRef.current = true;
    if (ranking[0]?.isMe) hapticWin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);

  return (
    <div className="relative h-full w-full">
      {!ended && (
        <GameCanvas
          seq={seq}
          players={players}
          activeId={jj?.turnRowId ?? myMember?.id ?? 'me'}
          localId={myMember?.id ?? 'me'}
          mountKey={`${room.id}:${room.seed}`}
          serverTurn
          onScore={(score, info, blockIdx) => reportJump(true, blockIdx, score)}
          onDeath={(final) => reportJump(false, 0, final)}
          hud={null}
        />
      )}

      {/* 顶栏：退出（左）+ 计分板（v4.9.61 机主令「计时器放中间，显示每个人的名字后面跟着分数，
          不要边框」：右上玻璃卡改居中无边框名单行——名字紧跟分数，当前回合蓝色高亮 + 出局划线灰） */}
      <div className="absolute left-3 top-[54px] z-10">
        <button
          type="button"
          aria-label="退出房间"
          onClick={() => void leave()}
          className="flex items-center rounded-full border border-white/70 bg-white/70 px-3 py-1.5 text-[14px] font-semibold text-[#27405e] shadow-sm backdrop-blur active:opacity-60"
        >
          <ChevronLeft className="h-4.5 w-4.5" /> 退出
        </button>
      </div>
      {!ended && (
        <div data-testid="jj-score" className="pointer-events-none absolute inset-x-0 top-[54px] z-10 flex justify-center gap-x-5 px-14">
          {rankRows.map(({ m, r, p, i }) => {
            const isTurn = jj?.turnRowId === m.id;
            return (
              <span key={m.id} className={`flex max-w-[128px] items-baseline gap-1.5 ${p?.dead ? 'opacity-45' : ''}`}>
                <span
                  className={`h-1.5 w-1.5 shrink-0 self-center rounded-full ${isTurn ? 'animate-pulse' : ''}`}
                  style={{ background: p?.dead ? '#9aa7b5' : PIECE_TINTS[i % 4] }}
                />
                <span className={`max-w-[86px] truncate text-[12.5px] font-semibold ${p?.dead ? 'text-[#9aa7b5] line-through' : m.isMe ? 'text-[#2f6bdf]' : 'text-[#27405e]'}`}>{r.name}</span>
                <span className={`text-[15px] font-black tabular-nums leading-none ${p?.dead ? 'text-[#9aa7b5]' : isTurn ? 'text-[#2f6bdf]' : 'text-[#27405e]'}`}>{p?.score ?? 0}</span>
              </span>
            );
          })}
        </div>
      )}

      {/* v4.9.112 牌桌动态（顶栏计分板下方：AI 冒话/系统播报，按人设个性可见） */}
      {!ended && jjTalks.length > 0 && (
        <div data-testid="jj-talks" className="pointer-events-none absolute inset-x-0 top-[86px] z-10 flex flex-col items-center gap-1 px-6">
          {jjTalks.map((m) => (
            // v4.9.126 机主令「全部游戏信息历史记录我的信息在左面，别人的在右面」：我的冒话靠左、别人靠右、系统播报居中
            <span
              key={m.id}
              className={`max-w-[86%] truncate rounded-full px-3 py-1 text-[11px] font-semibold shadow-sm backdrop-blur ${m.kind === 'system' ? 'bg-[#27405e]/72 text-white' : `bg-white/88 text-[#27405e] ${m.senderId === myMember?.id ? 'self-start' : 'self-end'}`}`}
              data-testid={m.kind !== 'system' ? (m.senderId === myMember?.id ? 'jj-chat-mine-row' : 'jj-chat-other-row') : undefined}
            >
              {m.kind === 'system' ? m.content : `${m.senderName || '牌友'}：${m.content}`}
            </span>
          ))}
        </div>
      )}

      {/* 回合横幅（底部居中）：轮到你 → 蓝胶囊脉动；他人 → 玻璃提示；出局 → 观战 */}
      {!ended && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[max(14px,env(safe-area-inset-bottom))] z-10 flex justify-center px-6">
          {myTurn ? (
            <div className={`flex items-center gap-2 rounded-full px-4 py-2 text-[14px] font-bold text-white ${BLUE_BTN}`} style={{ animation: 'jjPulse 1.6s ease-in-out infinite' }}>
              <Sparkles className="h-4 w-4" /> 轮到你了 · 长按蓄力
            </div>
          ) : iDied ? (
            <div className={`flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold ${INK_SOFT} ${GLASS}`}>
              <Trophy className="h-4 w-4 text-[#d9a13b]" /> 你已出局 · 观战中
            </div>
          ) : (
            <div className={`flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold ${INK_SOFT} ${GLASS}`}>
              <span className={`h-2 w-2 rounded-full bg-[#2f6bdf]`} style={{ animation: 'jjPulse 1.6s ease-in-out infinite' }} />
              {turnLabel} 跳跃中…
            </div>
          )}
        </div>
      )}
      {/* v4.9.61：大分数字号不再需要——计分板已含每人分数（上面居中名单行） */}
      <style>{'@keyframes jjPulse { 0%,100% { opacity: 1; } 50% { opacity: 0.55; } }'}</style>

      {/* 结算浮层：全员出局 → 排名 + 再来一局 */}
      {ended && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#22304a]/25 px-5 backdrop-blur-[6px]">
          <div className="relative w-[330px] overflow-hidden rounded-3xl bg-white p-6 shadow-[0_22px_50px_rgba(20,40,66,0.28)]" style={{ animation: 'jjPop .3s cubic-bezier(.2,.9,.3,1.2) both' }}>
            <style>{'@keyframes jjPop { from { transform: scale(.7); opacity: 0; } }'}</style>
            <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[6px] bg-gradient-to-r from-[#3d7bf5] via-[#2f6bdf] to-[#1d54c4]" />
            <div className={`text-center text-[17px] font-bold ${INK}`}>本局结束 · 最终排名</div>
            <div className="mt-4 space-y-2">
              {ranking.map((m, i) => {
                const r = resolveMember(m);
                return (
                  <div key={m.id} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${
                    i === 0
                      ? 'bg-gradient-to-r from-[#f0b429]/18 to-[#f0b429]/5 ring-1 ring-[#f0b429]/40'
                      : m.isMe
                        ? 'bg-[#2f6bdf]/10 ring-1 ring-[#2f6bdf]/30'
                        : 'bg-[#1c3a5c]/5'
                  }`}>
                    <div className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${i === 0 ? 'bg-gradient-to-b from-[#ffd88f] to-[#f2a65a] text-[#5b2e14]' : 'bg-[#1c3a5c]/10 text-[#3f5a74]'}`}>{i + 1}</div>
                    <AvatarImg src={r.avatar} name={r.name} size={32} shape="circle" noText={r.noText} />
                    <div className={`min-w-0 flex-1 truncate text-[14px] font-medium ${INK}`}>
                      {r.name}
                    </div>
                    <div className={`text-[17px] font-bold tabular-nums ${INK}`}>{m.score}</div>
                    {i === 0 && <Crown className="h-4 w-4 text-[#d9a13b]" />}
                  </div>
                );
              })}
            </div>
            {/* v4.9.61 机主令：再来一局全员可用（服务端 restart 已放开）+ 下面加返回按钮 */}
            <button type="button" onClick={() => void restart()} className={`mt-5 flex w-full items-center justify-center gap-2 rounded-full py-3 text-[16px] font-bold active:scale-95 ${BLUE_BTN}`}>
              <RefreshCw className="h-4 w-4" /> 再来一局
            </button>
            <button
              type="button"
              onClick={() => void leave()}
              className={`mt-3 flex w-full items-center justify-center gap-2 rounded-full border border-white/70 bg-white/70 py-2.5 text-[15px] font-bold backdrop-blur-xl ${INK}`}
            >
              <ChevronLeft className="h-4 w-4" /> 返回
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- v4.9.62 机主令「跳一跳添加战绩和排行榜」：面板三件套 ----------------
/** 面板通用壳：蓝灰白渐变底 + pt-[54px] 避状态栏 + 标题/关闭（对齐斗地主 DdzPanelShell） */
function JjPanelShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-40 flex flex-col pt-[54px]" style={{ animation: 'jjPanelIn .18s ease-out both', background: SKY_BG }}>
      <style>{'@keyframes jjPanelIn { from { opacity: 0; transform: translateY(10px); } }'}</style>
      <div className="relative flex h-[52px] shrink-0 items-center justify-between px-4">
        <span className={`text-[17px] font-black ${INK}`}>{title}</span>
        <button
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className={`flex h-8 w-8 items-center justify-center rounded-full text-[#3f5a74] active:scale-95 ${GLASS}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-[max(20px,env(safe-area-inset-bottom))]">{children}</div>
    </div>
  );
}

/** 我的战绩：最近 20 局联机对局（名次 / 得分 / 同局玩家） */
function JjStatsPanel({ onClose, onToast }: { onClose: () => void; onToast: (m: string) => void }) {
  const me = useOnline((s) => s.me);
  const [items, setItems] = useState<JjHistoryLite[] | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!me) { setLoading(false); setItems([]); return; }
    let alive = true;
    setLoading(true);
    onlineApi.gameJjHistory()
      .then((r) => { if (alive) setItems((r.history ?? []) as unknown as JjHistoryLite[]); })
      .catch((e) => { if (alive) { onToast((e as Error).message); setItems([]); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <JjPanelShell title="我的战绩" onClose={onClose}>
      {loading && (
        <div className={`flex items-center justify-center gap-2 py-16 text-[13px] font-medium ${INK_FAINT}`}>
          <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
        </div>
      )}
      {!loading && !me && (
        <div className={`mx-auto mt-6 rounded-2xl px-4 py-8 text-center text-[13px] font-medium ${INK_SOFT} ${GLASS}`}>
          先登录联机账号，就能记录战绩啦
        </div>
      )}
      {!loading && me && items && items.length === 0 && (
        <div className={`mx-auto mt-6 rounded-2xl px-4 py-8 text-center text-[13px] font-medium ${INK_SOFT} ${GLASS}`}>
          还没有打完的联机对局 · 单人模式刷新最高分也可以哦
        </div>
      )}
      {!loading && items && items.map((h) => {
        const d = new Date(h.at);
        const time = `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const wonFirst = h.myRank === 1;
        return (
          <div key={h.roomId} className={`mb-2.5 rounded-2xl p-3 ${GLASS} ${GLASS_SHADOW}`}>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <span className={`rounded-full px-2 py-[2px] text-[10.5px] font-black ${h.interrupted ? 'bg-[#1c3a5c]/10 text-[#3f5a74]' : wonFirst ? 'bg-gradient-to-b from-[#ffd88f] to-[#f2a65a] text-[#5b2e14]' : 'bg-[#e8f0f8] text-[#2f6bdf]'}`}>
                  {h.interrupted ? '中断' : wonFirst ? '冠军' : `第${h.myRank}名`}
                </span>
                <span className={`text-[11px] font-medium ${INK_FAINT}`}>{h.playerCount} 人局 · {time}</span>
              </span>
              <span className={`text-[16px] font-black tabular-nums ${INK}`}>{h.myScore}<span className="ml-0.5 text-[10px] font-bold">分</span></span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {h.members.map((m, i) => (
                <span key={`${h.roomId}-${i}`} className={`flex items-center gap-1 rounded-full px-1.5 py-[2px] text-[11px] font-semibold ${m.isMe ? 'bg-[#2f6bdf]/10 text-[#2f6bdf]' : INK_SOFT}`}>
                  <AvatarImg src={m.avatar || undefined} name={m.name} size={16} shape="circle" noText={m.kind === 'ai'} />
                  {m.name}{m.kind === 'ai' ? '·AI' : ''}
                  <span className="tabular-nums">{m.score}</span>
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </JjPanelShell>
  );
}

/** 排行榜：联机好友（冠军次数 / 单局最高 / 总分排名） */
function JjRankPanel({ onClose, onToast }: { onClose: () => void; onToast: (m: string) => void }) {
  const me = useOnline((s) => s.me);
  const [rows, setRows] = useState<JjLeaderLite[] | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!me) { setLoading(false); setRows([]); return; }
    let alive = true;
    setLoading(true);
    onlineApi.gameJjLeaderboard()
      .then((r) => { if (alive) setRows((r.leaderboard ?? []) as unknown as JjLeaderLite[]); })
      .catch((e) => { if (alive) { onToast((e as Error).message); setRows([]); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const medal = (i: number): string => i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : '';
  return (
    <JjPanelShell title="好友排行榜" onClose={onClose}>
      <div className={`mb-2.5 text-center text-[11px] font-medium ${INK_FAINT}`}>联机好友 · 按冠军次数与单局最高排名</div>
      {loading && (
        <div className={`flex items-center justify-center gap-2 py-16 text-[13px] font-medium ${INK_FAINT}`}>
          <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
        </div>
      )}
      {!loading && !me && (
        <div className={`mx-auto mt-6 rounded-2xl px-4 py-8 text-center text-[13px] font-medium ${INK_SOFT} ${GLASS}`}>
          先登录联机账号，就能和好友比拼啦
        </div>
      )}
      {!loading && me && rows && rows.length === 0 && (
        <div className={`mx-auto mt-6 rounded-2xl px-4 py-8 text-center text-[13px] font-medium ${INK_SOFT} ${GLASS}`}>
          还没有好友一起玩过 · 去邀请好友开一局
        </div>
      )}
      {!loading && rows && rows.map((r, i) => (
        <div
          key={r.userId}
          className={`mb-2 flex items-center gap-2.5 rounded-2xl p-2.5 ${r.isMe ? `ring-1 ring-[#2f6bdf]/40 ${GLASS}` : GLASS}`}
        >
          <span className="w-7 shrink-0 text-center text-[15px] font-black tabular-nums text-[#3f5a74]">{medal(i) || i + 1}</span>
          <AvatarImg src={r.avatar || undefined} name={r.name} size={36} shape="circle" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1">
              <span className={`max-w-[110px] truncate text-[14px] font-bold ${INK}`}>{r.name}</span>
              {r.isMe && <span className="rounded-full bg-[#2f6bdf] px-1.5 py-[1px] text-[9px] font-black text-white">我</span>}
            </span>
            <span className={`mt-0.5 block text-[10.5px] font-medium ${INK_FAINT}`}>{r.games} 局 · 冠军 {r.wins} · 最高 {r.best}</span>
          </span>
          <span className={`shrink-0 text-[14px] font-black tabular-nums ${INK}`}>{r.score}<span className="ml-0.5 text-[9px] font-bold">总分</span></span>
        </div>
      ))}
    </JjPanelShell>
  );
}

/** 设置：音效 / BGM 开关 + 玩法说明（音效 localStorage 'jj-sound' / BGM 'jj-bgm' 持久） */
function JjSettingsPanel({ onClose }: { onClose: () => void }) {
  const [sound, setSound] = useState(true);
  const [bgm, setBgm] = useState(true);
  useEffect(() => {
    setSound(jjSoundEnabled());
    setBgm(jjBgmFlag.on());
  }, []);
  return (
    <JjPanelShell title="跳一跳设置" onClose={onClose}>
      <button
        type="button"
        role="switch"
        aria-checked={sound}
        aria-label="游戏音效"
        onClick={() => { const v = !sound; setSound(v); setJjSound(v); if (v) SND_PERFECT(); }}
        className={`flex w-full items-center gap-3 rounded-2xl p-3.5 text-left active:scale-[0.98] ${GLASS} ${GLASS_SHADOW}`}
      >
        <span className="min-w-0 flex-1">
          <span className={`block text-[15px] font-bold ${INK}`}>游戏音效</span>
          <span className={`mt-0.5 block text-[11.5px] font-medium ${INK_FAINT}`}>起跳嗖声 / 落地闷响 / 完美连击等</span>
        </span>
        <span className={`flex h-[26px] w-[44px] shrink-0 items-center rounded-full p-[3px] transition-colors ${sound ? 'bg-[#2f6bdf]' : 'bg-[#1c3a5c]/20'}`}>
          <span className={`h-[20px] w-[20px] rounded-full bg-white shadow transition-transform ${sound ? 'translate-x-[18px]' : ''}`} />
        </span>
      </button>
      {/* v4.9.63 机主令「加轻快背景音乐（带开关）」 */}
      <button
        type="button"
        role="switch"
        aria-checked={bgm}
        aria-label="背景音乐"
        onClick={() => { const v = !bgm; setBgm(v); jjBgmFlag.set(v); }}
        className={`mt-2.5 flex w-full items-center gap-3 rounded-2xl p-3.5 text-left active:scale-[0.98] ${GLASS} ${GLASS_SHADOW}`}
      >
        <span className="min-w-0 flex-1">
          <span className={`block text-[15px] font-bold ${INK}`}>背景音乐</span>
          <span className={`mt-0.5 block text-[11.5px] font-medium ${INK_FAINT}`}>轻快小曲循环播放，不压游戏音效</span>
        </span>
        <span className={`flex h-[26px] w-[44px] shrink-0 items-center rounded-full p-[3px] transition-colors ${bgm ? 'bg-[#2f6bdf]' : 'bg-[#1c3a5c]/20'}`}>
          <span className={`h-[20px] w-[20px] rounded-full bg-white shadow transition-transform ${bgm ? 'translate-x-[18px]' : ''}`} />
        </span>
      </button>
      <div className={`mt-4 rounded-2xl p-4 ${GLASS} ${GLASS_SHADOW}`}>
        <div className={`text-[13.5px] font-bold ${INK}`}>玩法说明</div>
        <p className={`mt-1.5 text-[12px] leading-relaxed ${INK_SOFT}`}>
          长按蓄力、松手起跳；蓄得越满跳得越远。落点越接近方块中心越容易触发完美连击（+2/4/6/8…）；
          踩中特殊方块额外加分（井盖 +5 · 魔方 +10 · 便利店 +15 · 音乐盒 +30）。多人房间轮流跳，
          一人跳完一格换下家，全员出局按分数排名。
        </p>
      </div>
    </JjPanelShell>
  );
}
