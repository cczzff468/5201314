'use client';

/**
 * 跳一跳 App（v4.9.44）：
 * - 单人挑战（canvas 等轴测渲染：蓄力起跳/完美连击/经典计分）；
 * - 多人房间：房主邀联机好友 + 拉自己的 AI 角色同局竞速（全员同一种子序列，
 *   实时比分排行；AI 归属人浏览器模拟 AI 跳跃节奏代报比分）；
 * - 匹配陌生人（15s 凑不满自动补 AI 路人开局）；
 * - 赛后记忆写入（AI 视角的比分经过写进角色记忆库）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft, Crown, Plus, Bot, Trophy, Users, Play, LogOut, RefreshCw, Loader2, Swords,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor } from '@/lib/ios/contacts-store';
import type { ContactRecord } from '@/lib/contacts';
import type { GameRoomView } from '@/lib/online/types';
import { genSequence, landingOf, powerOf, scoreFor, aiTargetScore, type JjSequence } from '@/lib/games/jumpjump';
import { gameMemoryWrite } from '@/lib/games/game-ai';

type Screen = 'home' | 'lobby' | 'solo' | 'room';

// ---------------- 等轴测渲染 ----------------
const ISO_X = 0.866; // 30°
const ISO_Y = 0.5;
const BLOCK_SCALE = 0.9; // 世界单位 → 像素缩放
const PALETTE: Array<[string, string, string]> = [
  ['#f2f0f5', '#d8d4de', '#c2bdc9'],
  ['#e8e4ee', '#cfc8db', '#b8b0c6'],
  ['#dff0ea', '#c2dcd2', '#a8c6b6'],
  ['#fdeee6', '#f2d8c8', '#e2bfae'],
  ['#e6eef6', '#cdd9e8', '#b2c2d4'],
  ['#f5e9f0', '#e2cdd9', '#cdb4c2'],
];
const PIECE_MAIN = '#8f7ae6';
const PIECE_DARK = '#6d5bc7';

export default function JumpJumpApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const [best, setBest] = useState(0);
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);
  const [sheet, setSheet] = useState<'none' | 'friends' | 'ai'>('none');
  const [busy, setBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState('');

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.setTimeout(() => setToastMsg(''), 2000);
  }, []);

  useEffect(() => {
    const v = Number(localStorage.getItem('jj-best') ?? '0');
    if (Number.isFinite(v)) setBest(v);
  }, []);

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
        toast('匹配中…人不够会自动补 AI 路人开局');
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const kindRoom = gameRoom?.kind === 'jumpjump' ? gameRoom : null;
  const inRoomLobby = (screen === 'lobby' || screen === 'home') && kindRoom && kindRoom.status === 'waiting';
  const inRoomPlaying = (screen === 'room' || screen === 'lobby') && kindRoom && (kindRoom.status === 'playing' || kindRoom.status === 'ended');

  return (
    <IOSScreen className="bg-[#eef0f4] dark:bg-[#101013]">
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
    </IOSScreen>
  );
}

// ---------------- 首页 ----------------
function HomeScreen({ best, busy, authed, onCreate, onSolo, onMatch }: {
  best: number; busy: boolean; authed: boolean;
  onCreate: () => void; onSolo: () => void; onMatch: () => void;
}) {
  return (
    <div className="flex h-full w-full flex-col">
      <IOSNavBar title="跳一跳" large />
      <div className="flex-1 overflow-y-auto px-6 pb-10">
        <div className="mt-2 flex items-center justify-center">
          <div className="relative">
            <div className="h-16 w-16 rounded-full bg-gradient-to-b from-[#a794ec] to-[#6d5bc7] shadow-lg" />
            <div className="absolute -top-3 left-1/2 h-8 w-8 -translate-x-1/2 rounded-full bg-[#b7a5f2] shadow" />
          </div>
        </div>
        <p className="mt-4 text-center text-[13px] text-neutral-500 dark:text-neutral-400">
          长按蓄力，松手起跳。跳得准，连击加分。
        </p>
        <div className="mt-6 rounded-2xl bg-white p-4 shadow-sm dark:bg-[#1C1C1E]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[15px] font-semibold">
              <Trophy className="h-5 w-5 text-amber-500" /> 最高分
            </div>
            <div className="text-[24px] font-bold tabular-nums">{best}</div>
          </div>
        </div>

        <div className="mt-6 space-y-3">
          <button
            type="button"
            onClick={onSolo}
            className="flex w-full items-center justify-between rounded-2xl bg-white p-4 text-left shadow-sm active:opacity-70 dark:bg-[#1C1C1E]"
          >
            <div>
              <div className="flex items-center gap-2 text-[16px] font-semibold"><Play className="h-5 w-5 text-[#8f7ae6]" /> 单人挑战</div>
              <div className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">自己一个人玩，刷新最高分</div>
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
              <div className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">邀联机好友 + 自己的 AI 一起跳，实时比分</div>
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
              <div className="flex items-center gap-2 text-[16px] font-semibold"><Swords className="h-5 w-5 text-[#f59e0b]" /> 匹配陌生人</div>
              <div className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">匹配全网玩家，人不够自动补 AI</div>
            </div>
            <ChevronLeft className="h-5 w-5 rotate-180 text-neutral-300" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 房间大厅 ----------------
function RoomLobby({ room, onToast, onLeave, setSheet }: {
  room: GameRoomView; onToast: (m: string) => void; onLeave: () => void; setSheet: (s: 'none' | 'friends' | 'ai') => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const iAmHost = room.hostUserId === myUserId;
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="relative flex h-full w-full flex-col">
      <IOSNavBar
        title="跳一跳房间"
        large={false}
        left={
          <button type="button" aria-label="退出房间" onClick={() => void leave()} className="-ml-1 flex items-center text-[17px] text-foreground active:opacity-50">
            <LogOut className="h-5 w-5" /> 退出
          </button>
        }
        right={
          iAmHost ? (
            <button type="button" disabled={busy} onClick={() => void start()} className="rounded-full bg-[#8f7ae6] px-3.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
              {busy ? '开局中…' : '开局'}
            </button>
          ) : null
        }
      />
      <div className="flex-1 overflow-y-auto px-4 pb-6">
        <div className="mt-2 text-[13px] text-neutral-500 dark:text-neutral-400">
          成员 {room.members.length} 人（上限 4）· 同一关卡序列竞速
        </div>
        <div className="mt-3 space-y-1 rounded-2xl bg-white p-2 dark:bg-[#1C1C1E]">
          {room.members.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-2 py-2.5">
              <AvatarImg src={m.avatar || undefined} name={m.name} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-medium">
                  {m.name}
                  {m.isMe && <span className="ml-2 rounded bg-[#8f7ae6]/15 px-1.5 py-0.5 text-[10px] text-[#8f7ae6]">我</span>}
                  {m.kind === 'ai' && <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-600">AI</span>}
                </div>
                <div className="text-[11px] text-neutral-400">{m.kind === 'ai' ? '智能角色' : '联机玩家'} · 座位 {m.seat + 1}</div>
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
            <button type="button" onClick={() => setSheet('ai')} className="flex items-center justify-center gap-2 rounded-2xl bg-[#8f7ae6] py-3 text-[15px] font-medium text-white active:opacity-70">
              <Bot className="h-4 w-4" /> 添加 AI
            </button>
          </div>
        )}
        {!iAmHost && (
          <div className="mt-4 text-center text-[13px] text-neutral-400">等待房主开局…</div>
        )}
      </div>
    </div>
  );
}

// ---------------- 邀请/添加 AI 浮层 ----------------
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
      onToast(`${c.nickname || c.name} 加入房间`);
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
          <div className="text-[17px] font-semibold">{mode === 'friends' ? '邀请联机好友' : '选择 AI 角色'}</div>
          <button type="button" aria-label="关闭" onClick={onClose} className="text-[13px] text-neutral-400">关闭</button>
        </div>
        {mode === 'friends' && (
          friends.length === 0
            ? <div className="py-8 text-center text-[13px] text-neutral-400">还没有联机好友，先去联机添加</div>
            : friends.map((f) => (
              <button
                key={f.userId}
                type="button"
                onClick={() => void inviteFriend(f.userId)}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-neutral-100 dark:active:bg-[#2C2C2E]"
              >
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
              <button
                key={c.id}
                type="button"
                disabled={busy}
                onClick={() => void addAi(c)}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-neutral-100 disabled:opacity-50 dark:active:bg-[#2C2C2E]"
              >
                <AvatarImg src={c.avatar ?? undefined} name={c.nickname || c.name} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium">{c.nickname || c.name}</div>
                  <div className="truncate text-[11px] text-neutral-400">{c.persona?.slice(0, 30) ?? 'AI 角色'}</div>
                </div>
                <Plus className="h-4 w-4 text-[#8f7ae6]" />
              </button>
            ))
        )}
        <div className="h-4" />
      </div>
    </div>
  );
}

// ---------------- 游戏画布（单人与联机共用） ----------------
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
    particles: [] as Array<{ x: number; y: number; vx: number; vy: number; life: number; hue: number }>,
    floatText: [] as Array<{ x: number; y: number; text: string; life: number }>,
    deadT: 0,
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

    const drawBlock = (b: { u: number; v: number; w: number; h: number; ci: number }, camU: number, camV: number, cx: number, cy: number): void => {
      const half = b.w / 2;
      // 顶面四角（世界）
      const pN = proj(b.u - half, b.v - half, camU, camV);
      const pE = proj(b.u + half, b.v - half, camU, camV);
      const pS = proj(b.u + half, b.v + half, camU, camV);
      const pW = proj(b.u - half, b.v + half, camU, camV);
      const xN = cx + pN[0]; const yN = cy + pN[1];
      const xE = cx + pE[0]; const yE = cy + pE[1];
      const xS = cx + pS[0]; const yS = cy + pS[1];
      const xW = cx + pW[0]; const yW = cy + pW[1];
      const hPix = b.h * BLOCK_SCALE * 1.15;
      const pal = PALETTE[b.ci % PALETTE.length];
      // 左侧脸（W→S 边下垂）
      ctx.fillStyle = pal[2];
      ctx.beginPath();
      ctx.moveTo(xW, yW);
      ctx.lineTo(xS, yS);
      ctx.lineTo(xS, yS + hPix);
      ctx.lineTo(xW, yW + hPix);
      ctx.closePath();
      ctx.fill();
      // 右侧脸（S→E 边下垂）
      ctx.fillStyle = pal[1];
      ctx.beginPath();
      ctx.moveTo(xS, yS);
      ctx.lineTo(xE, yE);
      ctx.lineTo(xE, yE + hPix);
      ctx.lineTo(xS, yS + hPix);
      ctx.closePath();
      ctx.fill();
      // 顶面
      ctx.fillStyle = pal[0];
      ctx.beginPath();
      ctx.moveTo(xN, yN);
      ctx.lineTo(xE, yE);
      ctx.lineTo(xS, yS);
      ctx.lineTo(xW, yW);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.05)';
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    const drawPiece = (u: number, v: number, z: number, squash: number, camU: number, camV: number, cx: number, cy: number, alpha: number, tilt: number): void => {
      const [x0, y0] = proj(u, v, camU, camV);
      const x = cx + x0;
      const y = cy + y0;
      // 影子
      ctx.save();
      ctx.globalAlpha = alpha * 0.22 * (1 - Math.min(1, z / 140));
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.ellipse(x, y + 1, 13, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      ctx.rotate(tilt);
      const bodyH = 34 * squash;
      const bodyW = 13 / Math.max(0.55, squash) ** 0.5;
      const headR = 9;
      const grad = ctx.createLinearGradient(-bodyW, 0, bodyW, 0);
      grad.addColorStop(0, PIECE_DARK);
      grad.addColorStop(0.5, PIECE_MAIN);
      grad.addColorStop(1, PIECE_DARK);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-bodyW, 0);
      ctx.lineTo(-4, -bodyH);
      ctx.lineTo(4, -bodyH);
      ctx.lineTo(bodyW, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = PIECE_MAIN;
      ctx.beginPath();
      ctx.arc(0, -bodyH - headR + 1, headR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.arc(-3, -bodyH - headR - 2, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const settleLanding = (): void => {
      const s = st.current;
      if (s.state !== 'idle') return;
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      const cx = W * 0.38;
      const cy = H * 0.62;
      const { hitIdx, accuracy } = landingOf(seq, s.blockIdx, s.power);
      if (hitIdx > s.blockIdx) {
        const r = scoreFor(accuracy, s.combo);
        s.blockIdx = hitIdx;
        s.score += Math.max(1, r.score);
        if (r.perfect) {
          s.combo = r.combo;
          s.floatText.push({ x: cx, y: cy - 70, text: `完美 +${r.score}`, life: 1 });
          for (let i = 0; i < 12; i++) {
            s.particles.push({ x: cx + (Math.random() - 0.5) * 34, y: cy + (Math.random() - 0.5) * 16, vx: (Math.random() - 0.5) * 2.4, vy: -Math.random() * 2.4, life: 1, hue: 1 });
          }
        } else {
          s.combo = 0;
          for (let i = 0; i < 6; i++) {
            s.particles.push({ x: cx + (Math.random() - 0.5) * 26, y: cy + 8, vx: (Math.random() - 0.5) * 1.8, vy: -Math.random() * 1.3, life: 1, hue: 0 });
          }
        }
        cbRef.current.onScoreChange(s.score);
        const cur = seq.blocks[hitIdx];
        s.camTU = cur.u;
        s.camTV = cur.v;
      } else {
        s.state = 'dead';
        s.deadT = 0;
        window.setTimeout(() => {
          if (st.current.state === 'dead') {
            st.current.state = 'over';
            cbRef.current.onDeath(st.current.score);
          }
        }, 900);
      }
    };

    const loop = (t: number): void => {
      const s = st.current;
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
      bgGrad.addColorStop(0, '#edeff4');
      bgGrad.addColorStop(1, '#e1e2ea');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // 摄像机平滑跟随当前块
      s.camU += (s.camTU - s.camU) * 0.10;
      s.camV += (s.camTV - s.camV) * 0.10;

      if (s.state === 'jumping') {
        s.jumpT += 16.7 / s.jumpDur;
        if (s.jumpT >= 1) {
          s.jumpT = 1;
          s.state = 'idle';
          s.squash = 0.78;
        }
      } else if (s.state === 'charging') {
        s.power = powerOf(t - s.chargeStart);
        s.squash = 1 - 0.42 * s.power;
      } else if (s.state === 'dead') {
        s.deadT += 0.028;
      }
      s.squash += (1 - s.squash) * 0.16;

      // 可见块
      for (let i = Math.max(0, s.blockIdx - 3); i <= Math.min(seq.blocks.length - 1, s.blockIdx + 6); i++) {
        drawBlock(seq.blocks[i], s.camU, s.camV, W * 0.38, H * 0.62);
      }

      // 棋子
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
      } else if (s.state === 'dead') {
        pieceU = s.jumpTo.u;
        pieceV = s.jumpTo.v;
        z = Math.max(0, Math.sin(Math.min(1, s.deadT) * Math.PI) * 26);
        tilt = Math.min(1.6, s.deadT * 3);
      } else {
        pieceU = cur.u;
        pieceV = cur.v;
      }
      const alpha = s.state === 'dead' ? Math.max(0, 1 - s.deadT * 0.75) : 1;
      if (alpha > 0.02) drawPiece(pieceU, pieceV, z, s.squash, s.camU, s.camV, W * 0.38, H * 0.62, alpha, tilt);

      // 粒子
      s.particles = s.particles.filter((p) => p.life > 0);
      for (const p of s.particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.16;
        p.life -= 0.028;
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.hue === 0 ? '#c9bfae' : '#b9a8f2';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 浮字
      ctx.textAlign = 'center';
      ctx.font = 'bold 15px system-ui, -apple-system, sans-serif';
      s.floatText = s.floatText.filter((f) => f.life > 0);
      for (const f of s.floatText) {
        ctx.globalAlpha = Math.max(0, f.life);
        ctx.fillStyle = '#7d64d8';
        ctx.fillText(f.text, f.x, f.y);
        f.y -= 0.7;
        f.life -= 0.014;
      }
      ctx.globalAlpha = 1;

      // 蓄力环
      if (s.state === 'charging') {
        const [px, py] = proj(cur.u, cur.v, s.camU, s.camV);
        ctx.beginPath();
        ctx.arc(W * 0.38 + px, H * 0.62 + py, 24, -Math.PI / 2, -Math.PI / 2 + s.power * Math.PI * 2);
        ctx.strokeStyle = 'rgba(143,122,230,0.6)';
        ctx.lineWidth = 4;
        ctx.stroke();
      }

      // 分数
      ctx.textAlign = 'left';
      ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = 'rgba(58,48,78,0.9)';
      ctx.fillText(String(s.score), 18, H * 0.20);
      if (s.combo >= 2 && s.state !== 'dead' && s.state !== 'over') {
        ctx.font = 'bold 13px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(125,100,216,0.95)';
        ctx.fillText(`连击 ${s.combo}`, 20, H * 0.20 + 24);
      }

      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const onDown = (e: PointerEvent): void => {
      e.preventDefault();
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
      window.setTimeout(() => settleLanding(), s.jumpDur + 30);
    };
    wrap.addEventListener('pointerdown', onDown);
    wrap.addEventListener('pointerup', onUp);
    wrap.addEventListener('pointercancel', onUp);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      wrap.removeEventListener('pointerdown', onDown);
      wrap.removeEventListener('pointerup', onUp);
      wrap.removeEventListener('pointercancel', onUp);
    };
  }, [seq]);

  return (
    <div ref={wrapRef} className="relative h-full w-full touch-none select-none overflow-hidden">
      <canvas ref={canvasRef} className="block h-full w-full" aria-label="跳一跳游戏画面" />
    </div>
  );
}

// ---------------- 单人模式 ----------------
function SoloGame({ onExit, onBest }: { onExit: () => void; onBest: (n: number) => void }) {
  const [gameKey, setGameKey] = useState(0);
  const seq = useMemo(() => genSequence(`solo-${gameKey}-${Date.now().toString(36)}`, 400), [gameKey]);
  const [over, setOver] = useState(false);
  const [finalScore, setFinalScore] = useState(0);
  const [bestNow, setBestNow] = useState(0);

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
    <div className="relative h-full w-full">
      <GameCanvas key={gameKey} seq={seq} onDeath={handleDeath} onScoreChange={() => undefined} />
      <div className="pointer-events-none absolute left-3 top-[58px] flex items-center">
        <button
          type="button"
          aria-label="返回首页"
          onClick={onExit}
          className="pointer-events-auto -ml-1 flex items-center rounded-full bg-white/70 px-3 py-1.5 text-[15px] text-neutral-700 backdrop-blur dark:bg-black/40 dark:text-neutral-200"
        >
          <ChevronLeft className="h-5 w-5" /> 返回
        </button>
      </div>
      {over && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/30">
          <div className="w-[78%] max-w-xs rounded-3xl bg-white p-6 text-center shadow-xl dark:bg-[#1C1C1E]">
            <div className="text-[13px] text-neutral-500 dark:text-neutral-400">本局得分</div>
            <div className="mt-1 text-[46px] font-bold tabular-nums">{finalScore}</div>
            <div className="mt-2 text-[12px] text-neutral-400">历史最高 {Math.max(bestNow, finalScore)}</div>
            <button
              type="button"
              onClick={() => { setOver(false); setGameKey((k) => k + 1); }}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-[#8f7ae6] py-3 text-[16px] font-medium text-white active:opacity-70"
            >
              <RefreshCw className="h-4 w-4" /> 再来一局
            </button>
            <button type="button" onClick={onExit} className="mt-3 text-[14px] text-neutral-400">退出</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- 联机房间模式 ----------------
function RoomGame({ room, onExit, onToast }: { room: GameRoomView; onExit: () => void; onToast: (m: string) => void }) {
  const seq = useMemo(() => genSequence(room.seed || `r${room.id}`, 400), [room.seed, room.id]);
  const myMember = room.members.find((m) => m.isMe) ?? null;
  const iDied = myMember?.finished ?? false;
  const aiSimStarted = useRef(false);
  const memDone = useRef(false);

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
    <div className="relative h-full w-full">
      {!iDied && !ended && (
        <GameCanvas seq={seq} onDeath={handleDeath} onScoreChange={reportScore} />
      )}
      {(iDied || ended) && (
        <div className="flex h-full w-full items-center justify-center bg-[#eef0f4] px-6 dark:bg-[#101013]">
          <div className="w-full max-w-xs rounded-3xl bg-white p-6 shadow-xl dark:bg-[#1C1C1E]">
            <div className="text-center text-[17px] font-semibold">{ended ? '本局结果' : '你已跳完'}</div>
            <div className="mt-4 space-y-2">
              {ranking.map((m, i) => (
                <div key={m.id} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${m.isMe ? 'bg-[#8f7ae6]/10' : 'bg-neutral-50 dark:bg-[#2C2C2E]/60'}`}>
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-[12px] font-bold dark:bg-[#3A3A3C]">{i + 1}</div>
                  <AvatarImg src={m.avatar || undefined} name={m.name} size={32} />
                  <div className="min-w-0 flex-1 truncate text-[14px] font-medium">
                    {m.name}{m.kind === 'ai' && <span className="ml-1 text-[10px] text-emerald-500">AI</span>}
                  </div>
                  <div className="text-[16px] font-bold tabular-nums">{m.score}</div>
                  {i === 0 && <Crown className="h-4 w-4 text-amber-500" />}
                </div>
              ))}
            </div>
            {!ended && <div className="mt-3 text-center text-[12px] text-neutral-400">等待其他人跳完…</div>}
            {ended && (
              <button type="button" onClick={() => void restart()} className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-[#8f7ae6] py-3 text-[16px] font-medium text-white active:opacity-70">
                <RefreshCw className="h-4 w-4" /> 再来一局
              </button>
            )}
            <button type="button" onClick={() => void leave()} className="mt-3 w-full text-center text-[14px] text-neutral-400">退出房间</button>
          </div>
        </div>
      )}
      {!ended && !iDied && (
        <>
          <div className="pointer-events-none absolute right-3 top-[58px] z-10 space-y-1">
            {room.members.map((m) => (
              <div key={m.id} className="flex items-center gap-1.5 rounded-full bg-white/75 px-2.5 py-1 backdrop-blur dark:bg-black/40">
                <span className="max-w-[70px] truncate text-[11px] font-medium text-neutral-700 dark:text-neutral-200">{m.name}</span>
                {m.kind === 'ai' && <span className="text-[9px] text-emerald-500">AI</span>}
                <span className="text-[13px] font-bold tabular-nums text-neutral-800 dark:text-white">{m.score}</span>
                {m.finished && <span className="text-[9px] text-neutral-400">完</span>}
              </div>
            ))}
          </div>
          <div className="absolute left-3 top-[58px]">
            <button
              type="button"
              aria-label="退出房间"
              onClick={() => void leave()}
              className="flex items-center rounded-full bg-white/70 px-3 py-1.5 text-[15px] text-neutral-700 backdrop-blur dark:bg-black/40 dark:text-neutral-200"
            >
              <ChevronLeft className="h-5 w-5" /> 退出
            </button>
          </div>
        </>
      )}
    </div>
  );
}
