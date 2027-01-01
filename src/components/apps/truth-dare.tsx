'use client';

/**
 * ⚠️ v4.9.75 状态注记：本文件是「孤儿」——没有任何页面/注册表 import 它，它引用的
 * 后端（GameTdView / gameTdSpin / gameTdAnswer / gameTdQuestion / 'truthdare' 房间种类）
 * 在后续批次的游戏重构里已不存在，编译不过，已在 tsconfig.exclude 里跳过类型检查。
 * 保留它的意义：一份完整的「真心话大冒险·情侣版」UI 原始素材——若机主将来想要这个
 * 游戏，可以此为起点把后端重新接回来。eslint 对它零报错，不影响构建与运行。
 *
 * 真心话大冒险 App（v4.9.65 新建 · 情侣版 · 玫瑰暖调）。
 *
 * v4.9.65 玩法口径：
 * - 多人房间（邀好友 / AI，2~4 人）+ 匹配陌生人（人不够自动补 AI 路人）；
 * - 点「转一转」→ 服务端随机定「谁 + 真心话/大冒险」（任何人 phase=idle 时都能点），
 *   房里有 AI 时随机一位 AI 是出题人——归属人浏览器按人设 LLM 升级题目
 *   （每轮一次，失败/超时静默保留官方情侣题库）；被抽中者在答题卡作答
 *   （AI 被抽中由归属人浏览器按人设 LLM 作答，挂了回落 TD_AI_ANSWER_FALLBACKS），
 *   放弃走服务端随机惩罚；答完回 idle，随时再转下一轮；
 * - 全程每一步都由服务端写房间聊天（system 流水：轮盘转向/升级题目/作答/惩罚），
 *   聊天里就能玩——右下角纯文本流水（ddz v4.9.64 口径）+ 底部细输入行；
 * - 无胜负：退房即散（房主解散/全员离开），退房时给每个我的 AI 写一句记忆。
 *
 * 结构照抄跳一跳官方模板（壳组件 / screen 状态机 / SSE 房态 / 邀请浮层 /
 * 匹配浮层 / 退出防回声 / AI 代跑看门狗），设计令牌换玫瑰暖调。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type TransitionEvent } from 'react';
import {
  ChevronLeft, Crown, HelpCircle, Loader2, LogOut, Plus, Send, Settings as SettingsIcon,
  Sparkles, Swords, Users, X,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor, ownerRealName } from '@/lib/ios/contacts-store';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import { platformAvatar, platformName, type GameRoomView, type GameMemberView, type GameTdView } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import { useUI } from '@/lib/ios/store';
import { gameAiChatReply, gameTdQuestion, gameMemoryWrite, pickTableTalk, type GameChatMsg } from '@/lib/games/game-ai';
import { gameSoundAllOn } from '@/lib/games/records';
import { TD_AI_ANSWER_FALLBACKS } from '@/lib/games/truthdare';
import { appendLocalGameCard } from '@/lib/games/game-invite';
// v4.9.65 共享游戏音频引擎：转盘停格触感 / 轻震 / BGM 开关（'td-bgm'）
import { bindBgm, tdBgmFlag, hapticJump, hapticSpin } from '@/lib/games/game-audio';

type Screen = 'home' | 'lobby' | 'room';

/** v4.9.65 单条游戏流水（td.log 行）——答题卡淡出快照/回顾小卡共用 */
type TdLogRow = GameTdView['log'][number];

// ---------------- 玫瑰暖调设计令牌（v4.9.65 情侣版口径） ----------------
/** 首页/大厅/对局同源的玫瑰暖底（radial 从上淡入） */
const ROSE_BG = 'radial-gradient(ellipse at 50% 0%, #ffe9f0 0%, #ffd6e3 55%, #fcbcd3 100%)';
const GLASS = 'border border-white/80 bg-white/70 backdrop-blur-xl';
const GLASS_SOFT = 'border border-white/70 bg-white/55 backdrop-blur-lg';
const GLASS_SHADOW = 'shadow-[0_2px_12px_rgba(150,36,80,0.10)]';
/** 主玫瑰实心按钮（提交答案/开局/发送） */
const ROSE_BTN = 'bg-[#e0557f] text-white shadow-[0_3px_12px_rgba(224,85,127,0.35)]';
/** 墨玫瑰文字三档（标题/正文/弱化） */
const INK = 'text-[#6d2242]';
const INK_SOFT = 'text-[#8a4a63]';
const INK_FAINT = 'text-[#a06b80]';

// ---------------- 轻音效（WebAudio，照抄 jump-jump 模板；localStorage 'td-sound'） ----------------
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
  if (!tdSoundEnabled()) return; // 设置 › 音效关闭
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
/** v4.9.65 音效开关（localStorage 'td-sound' 默认开；模块级缓存） */
let tdSoundCache: boolean | null = null;
function tdSoundEnabled(): boolean {
  if (!gameSoundAllOn()) return false;
  if (tdSoundCache == null) {
    try { tdSoundCache = window.localStorage.getItem('td-sound') !== '0'; } catch { tdSoundCache = true; }
  }
  return tdSoundCache;
}
function setTdSound(on: boolean): void {
  try { window.localStorage.setItem('td-sound', on ? '1' : '0'); } catch { /* 忽略 */ }
  tdSoundCache = on;
}
// v4.9.65 场景音：转盘起转上扬三连 / 停格轻叩 / 答题卡浮现 / 提交答案轻快双音
const SND_SPIN = (): void => tone([523, 659, 784], 0.14, 0.05);
const SND_TICK = (): void => tone([1318], 0.1, 0.05, 'triangle');
const SND_REVEAL = (): void => tone([784, 1046], 0.16, 0.05);
const SND_SEND = (): void => tone([880, 1175], 0.12, 0.05);

// ---------------- 联系人解析（AI 角色名单——照抄 jump-jump 模板） ----------------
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

export default function TruthDareApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);
  const [sheet, setSheet] = useState<'none' | 'invite'>('none');
  const [busy, setBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number } | null>(null);
  // v4.9.65 首页底栏 + 对局顶栏的入口面板：设置 / 玩法说明
  const [panel, setPanel] = useState<'none' | 'settings' | 'howto'>('none');
  // v4.9.65 退出防回声（对齐 jump-jump v4.9.60 根修）：退出已结束房间后，服务端 ended
  // 房的 SSE 回声会把 gameRoom 塞回来——退出瞬间打「退出中」标，同房间一律不渲染。
  const [exitRoomId, setExitRoomId] = useState<string | null>(null);

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.setTimeout(() => setToastMsg(''), 2000);
  }, []);

  // v4.9.65 App 打开即按开关起 BGM（设置可关），离开停止
  useEffect(() => bindBgm('td'), []);

  // 匹配成功（SSE 'matched' → gameRoom 落地）→ 关等待浮层自动进对局
  useEffect(() => {
    if (matchState && gameRoom?.kind === 'truthdare') setMatchState(null);
  }, [gameRoom?.id, gameRoom?.kind, matchState]);

  // 进入时已有进行中的真心话大冒险房间 → 直接进房（waiting→大厅 / playing→对局）；
  // 刚退出的房间除外（SSE 回声不再拉回去）；ended 旧房一律不自动进，留在首页。
  useEffect(() => {
    if (gameRoom?.kind === 'truthdare' && screen === 'home' && gameRoom.id !== exitRoomId) {
      if (gameRoom.status === 'ended') return;
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'room');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind, exitRoomId]);

  // 收到真心话大冒险邀请（灵动岛点卡进 App）→ 自动接受
  useEffect(() => {
    if (gameInvite?.gameKind === 'truthdare' && gameInvite.roomId) {
      void (async () => {
        try {
          const r = await onlineApi.gameAccept(gameInvite.roomId);
          if (r.room) useOnline.getState().setGameRoom(r.room);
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
      const r = await onlineApi.gameCreate('truthdare');
      if (r.room) useOnline.getState().setGameRoom(r.room);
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
      const r = await onlineApi.gameMatch('truthdare');
      if (r.room) {
        useOnline.getState().setGameRoom(r.room);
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
    await onlineApi.gameCancelMatch('truthdare').catch(() => undefined);
    setMatchState(null);
    toast('已取消匹配');
  };

  const kindRoom = gameRoom?.kind === 'truthdare' ? gameRoom : null;
  useEffect(() => {
    if (exitRoomId && (!gameRoom || gameRoom.id !== exitRoomId)) setExitRoomId(null);
  }, [gameRoom?.id, exitRoomId]);
  const exitedRoom = exitRoomId != null && kindRoom?.id === exitRoomId;
  const inRoomLobby = (screen === 'lobby' || screen === 'home') && kindRoom && kindRoom.status === 'waiting' && !exitedRoom;
  const inRoomPlaying = (screen === 'room' || screen === 'lobby') && kindRoom && (kindRoom.status === 'playing' || kindRoom.status === 'ended') && !exitedRoom;

  return (
    <IOSScreen className="bg-[#ffd6e3] dark:bg-[#1c0f16]">
      {/* v4.9.65 全局关键帧（转盘呼吸光 / 卡片进出 / 流水行浮现 / 微光扫带 / 首页慢转） */}
      <style>{`
        @keyframes tdPopIn { from { opacity: 0; transform: translateY(6px); } }
        @keyframes tdPulse { 0%,100% { opacity: 1; } 50% { opacity: 0.5; } }
        @keyframes tdGlow { 0%,100% { box-shadow: 0 2px 10px rgba(150,36,80,0.28), 0 0 0 6px rgba(255,224,236,0.55), inset 0 1px 2px rgba(255,255,255,0.75); } 50% { box-shadow: 0 2px 10px rgba(150,36,80,0.28), 0 0 0 13px rgba(255,224,236,0.12), inset 0 1px 2px rgba(255,255,255,0.75); } }
        @keyframes tdShimmer { 100% { transform: translateX(250%); } }
        @keyframes tdCardIn { from { opacity: 0; transform: translateY(14px) scale(0.94); } }
        @keyframes tdCardOut { to { opacity: 0; transform: translateY(-10px) scale(0.97); } }
        @keyframes tdWheel { to { transform: rotate(360deg); } }
      `}</style>
      {toastMsg && (
        <div className="absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-[#5c1533]/88 px-4 py-2 text-[13px] text-white">{toastMsg}</div>
      )}
      {screen === 'home' && (!kindRoom || kindRoom.status === 'ended' || exitedRoom) && (
        <HomeScreen
          busy={busy}
          authed={!!me}
          onCreate={createRoom}
          onMatch={matchStranger}
          onPanel={(p) => setPanel(p)}
        />
      )}
      {panel === 'settings' && <TdSettingsPanel onClose={() => setPanel('none')} />}
      {panel === 'howto' && <TdHowToPanel onClose={() => setPanel('none')} />}
      {inRoomLobby && (
        <RoomLobby
          room={kindRoom}
          onToast={toast}
          onLeave={() => setScreen('home')}
          setSheet={setSheet}
          markExited={(id) => setExitRoomId(id)}
        />
      )}
      {inRoomPlaying && (
        <RoomGame
          room={kindRoom}
          onExit={() => setScreen('home')}
          onToast={toast}
          markExited={(id) => setExitRoomId(id)}
          onPanel={(p) => setPanel(p)}
        />
      )}
      {sheet !== 'none' && kindRoom && kindRoom.status === 'waiting' && (
        <InviteSheet room={kindRoom} onClose={() => setSheet('none')} onToast={toast} />
      )}
      {matchState?.open && (
        <GameMatchOverlay
          gameName="真心话大冒险"
          players={matchState.players}
          startedAt={matchState.at}
          myAvatar={me ? platformAvatar(me, 'wx') || me.avatar || undefined : undefined}
          myName={me ? platformName(me, 'wx') || me.nickname || undefined : undefined}
          onCancel={() => void cancelMatch()}
        />
      )}
    </IOSScreen>
  );
}

// ---------------- 首页（v4.9.65 玫瑰暖调玻璃 + 转盘小景 + 底部胶囊） ----------------
function HomeScreen({ busy, authed, onCreate, onMatch, onPanel }: {
  busy: boolean; authed: boolean;
  onCreate: () => void; onMatch: () => void;
  onPanel: (p: 'settings' | 'howto') => void;
}) {
  const backHome = useCallback((): void => { useUI.getState().closeApp(); }, []);
  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: ROSE_BG }}>
      {/* 顶部柔光 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[260px]" style={{
        background: 'radial-gradient(ellipse 85% 55% at 50% -14%, rgba(255,255,255,0.6) 0%, rgba(255,255,255,0.2) 40%, transparent 72%)',
      }} />
      {/* 标题（可点回主屏）+ 副标「转一转，抽谁答」 */}
      <div className="relative flex shrink-0 items-end justify-between px-6 pb-3 pt-[54px]">
        <button type="button" onClick={backHome} aria-label="真心话大冒险，点按返回主界面" className="flex items-center gap-1 text-left active:opacity-60">
          <ChevronLeft className="h-6 w-6 shrink-0 text-[#6d2242]/70" strokeWidth={2.5} />
          <span className="flex flex-col">
            <span className="text-[27px] font-black tracking-wide text-[#6d2242]">真心话大冒险</span>
            <span className="mt-0.5 text-[12px] font-bold tracking-wide text-[#b3527c]">情侣版 · 转一转，抽谁答</span>
          </span>
        </button>
      </div>

      {/* 转盘小景（纯 CSS 慢转装饰 · 玻璃卡） */}
      <div className={`relative mx-5 mt-1 overflow-hidden rounded-3xl px-4 py-4 ${GLASS} ${GLASS_SHADOW}`}>
        <div className="flex items-center gap-4">
          <div className="relative h-[92px] w-[92px] shrink-0">
            {/* 顶部指针 */}
            <div className="absolute left-1/2 top-[-6px] z-10 -translate-x-1/2"
              style={{ width: 0, height: 0, borderLeft: '9px solid transparent', borderRight: '9px solid transparent', borderTop: '14px solid #c23a68' }} />
            {/* 八块玫瑰转盘（浅玫瑰真心话 + 深玫瑰大冒险间隔） */}
            <div className="h-full w-full rounded-full" style={{
              background: 'conic-gradient(#ffd9e4 0deg 45deg, #e0557f 45deg 90deg, #ffd9e4 90deg 135deg, #e0557f 135deg 180deg, #ffd9e4 180deg 225deg, #e0557f 225deg 270deg, #ffd9e4 270deg 315deg, #e0557f 315deg 360deg)',
              boxShadow: '0 4px 14px rgba(150,36,80,0.25), inset 0 0 0 4px rgba(255,255,255,0.85)',
              animation: 'tdWheel 26s linear infinite',
            }} />
            {/* 中心金帽 */}
            <div className="absolute left-1/2 top-1/2 z-10 flex h-[32px] w-[32px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-[15px] font-black text-[#8a4a0c]"
              style={{ background: 'radial-gradient(circle at 32% 28%, #ffe9a8 0%, #f7c85c 46%, #e8a63d 100%)' }}>
              转
            </div>
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 rounded-full bg-[#7d54b0] px-2 py-[2px] text-[9.5px] font-bold text-white">真心话</span>
              <span className={`truncate text-[11.5px] font-semibold ${INK_SOFT}`}>说出一个你没说过的小秘密</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 rounded-full bg-[#e0557f] px-2 py-[2px] text-[9.5px] font-bold text-white">大冒险</span>
              <span className={`truncate text-[11.5px] font-semibold ${INK_SOFT}`}>唱一句最适合你们俩的歌</span>
            </div>
            <div className={`text-[10.5px] font-medium ${INK_FAINT}`}>放弃可以，但要接受转盘的小惩罚</div>
          </div>
        </div>
      </div>

      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-5 pb-24 pt-4">
        {/* 主入口：多人房间（玫瑰渐变大按钮） */}
        <button type="button" disabled={busy || !authed} onClick={onCreate}
          className="relative flex w-full items-center gap-3.5 overflow-hidden rounded-3xl p-4 text-left text-white active:scale-[0.98] disabled:opacity-45"
          style={{ background: 'linear-gradient(135deg, #f06a92 0%, #e0557f 58%, #c84670 100%)', boxShadow: '0 6px 18px rgba(224,85,127,0.32)' }}>
          <span className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse 52% 80% at 18% -6%, rgba(255,255,255,0.30) 0%, transparent 55%)' }} />
          <span className="relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/25">
            <Users className="h-6 w-6 text-white" />
          </span>
          <span className="relative min-w-0 flex-1">
            <span className="block text-[17.5px] font-black">多人房间</span>
            <span className="mt-0.5 block text-[12px] font-medium text-white/85">邀好友和 AI · 转盘抽谁答（2~4 人）</span>
          </span>
          {busy ? <Loader2 className="relative h-5 w-5 animate-spin text-white" /> : <ChevronLeft className="relative h-5 w-5 rotate-180 opacity-80" />}
        </button>

        {/* 次入口：匹配陌生人（白玻璃卡） */}
        <button type="button" disabled={busy || !authed} onClick={onMatch}
          className={`mt-3.5 flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-45 ${GLASS} ${GLASS_SHADOW}`}>
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/75">
            <Swords className="h-6 w-6 text-[#d94570]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[16.5px] font-bold ${INK}`}>匹配陌生人</span>
            <span className={`mt-0.5 block text-[12px] font-medium ${INK_FAINT}`}>匹配全网玩家，人不够自动补 AI</span>
          </span>
          {busy ? <Loader2 className="h-5 w-5 animate-spin text-[#d94570]" /> : <ChevronLeft className={`h-5 w-5 rotate-180 ${INK_SOFT}`} />}
        </button>
      </div>

      {/* v4.9.65 底部悬浮胶囊：设置 + 玩法说明 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-5 pb-[max(14px,env(safe-area-inset-bottom))]">
        <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/70 bg-white/60 p-1.5 shadow-[0_10px_30px_rgba(150,36,80,0.25)] backdrop-blur-xl">
          <button type="button" onClick={() => onPanel('settings')} aria-label="设置" className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold transition-colors active:bg-[#6d2242]/8 ${INK}`}>
            <SettingsIcon className="h-[17px] w-[17px]" /> 设置
          </button>
          <span className="mx-0.5 h-4 w-px bg-[#6d2242]/12" />
          <button type="button" onClick={() => onPanel('howto')} aria-label="玩法说明" className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold transition-colors active:bg-[#6d2242]/8 ${INK}`}>
            <HelpCircle className="h-[17px] w-[17px]" /> 玩法说明
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 房间大厅（v4.9.65：2~4 座位横排圆位 + 邀请/开局） ----------------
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

  /** 头像/名字跟随全局（照抄 jump-jump：我=微信槽位；好友=槽位链+备注名；AI=联系人角色档案） */
  const resolveMember = useCallback((m: GameMemberView): { name: string; avatar?: string; noText?: boolean } => {
    if (m.isMe) {
      return {
        name: platformName(meProfile, 'wx') || meProfile?.nickname || m.name || '我',
        avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined,
      };
    }
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      // 无联系人档案的 AI（匹配补位的路人）：纯色块头像不显示文字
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
      if (r.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // v4.9.65 退房流程照抄：退出标记先行（SSE 回声不再拉回），再走网络拆座位
  const leave = async (): Promise<void> => {
    markExited(room.id);
    try {
      await onlineApi.gameLeave(room.id);
      useOnline.getState().setGameRoom(null);
    } catch { /* 房间已散 */ }
    onLeave();
  };

  const seatMembers = useMemo(() => [...room.members].sort((a, b) => a.seat - b.seat), [room.members]);

  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: ROSE_BG }}>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[260px]" style={{
        background: 'radial-gradient(ellipse 85% 55% at 50% -14%, rgba(255,255,255,0.6) 0%, rgba(255,255,255,0.2) 40%, transparent 72%)',
      }} />
      <IOSNavBar
        title="真心话大冒险房间"
        large={false}
        transparent
        left={
          <button type="button" aria-label="退出房间" onClick={() => void leave()} className={`-ml-1 flex items-center text-[17px] active:opacity-50 ${INK}`}>
            <LogOut className="h-5 w-5" /> 退出
          </button>
        }
        right={null}
      />
      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-4 pb-6">
        {/* 房间号 + 人数 */}
        <div className={`mx-auto mt-1 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium ${INK_SOFT} ${GLASS}`}>
          <span className={INK_FAINT}>房间 {roomNo}</span>
          <span className="h-3 w-px bg-[#6d2242]/12" />
          <span className="font-bold tabular-nums text-[#d94570]">{room.members.length}/4</span>
        </div>

        {/* 座位：2~4 人横排圆位（空位虚线圆 + 等待加入） */}
        <div className="mx-auto mt-6 flex w-full max-w-[360px] flex-wrap items-start justify-center gap-x-5 gap-y-4">
          {seatMembers.map((m) => {
            const r = resolveMember(m);
            const host = room.hostUserId === m.userId && m.kind === 'user';
            return (
              <div key={m.id} className="flex w-[74px] flex-col items-center gap-1.5">
                <span className="rounded-full shadow-[0_3px_12px_rgba(150,36,80,0.18)]">
                  <AvatarImg src={r.avatar} name={r.name} size={60} shape="circle" noText={r.noText} />
                </span>
                <span className="flex max-w-full items-center gap-1">
                  <span className={`max-w-[66px] truncate text-[12px] font-bold ${INK}`}>{r.name}</span>
                  {host && (
                    <span className="flex shrink-0 items-center rounded-full bg-[#f0b429] px-1 py-[1px] text-[8.5px] font-bold text-[#5b3a06] shadow"><Crown className="h-2 w-2" />房主</span>
                  )}
                </span>
                <span className={`text-[10px] ${INK_FAINT}`}>{m.isMe ? (iAmHost ? '房间由你做主' : '已就座') : '已就座'}</span>
              </div>
            );
          })}
          {Array.from({ length: Math.max(0, 4 - seatMembers.length) }).map((_, i) => (
            <div key={`slot-${i}`} className="flex w-[74px] flex-col items-center gap-1.5">
              <span className="flex h-[60px] w-[60px] items-center justify-center rounded-full border-[1.5px] border-dashed border-[#c98ba4]/70 bg-white/50">
                <Plus className="h-5 w-5 text-[#c98ba4]" />
              </span>
              <span className={`text-[11px] font-medium ${INK_FAINT}`}>等待加入</span>
            </div>
          ))}
        </div>

        {/* 桌心提示条 */}
        <div className={`mx-auto mt-5 flex w-full max-w-[320px] items-center justify-center rounded-full px-4 py-2.5 text-[12px] font-medium ${INK_SOFT} ${GLASS_SOFT}`}>
          转盘就位 · 人齐就开局，随时能邀 AI
        </div>

        {/* 房主操作区：邀请好友 + 开局 */}
        {iAmHost && (
          <>
            <button type="button" onClick={() => setSheet('invite')} className={`mx-auto mt-4 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl py-3 text-[15px] font-bold text-[#d94570] active:opacity-70 ${GLASS} ${GLASS_SHADOW}`}>
              <Users className="h-4 w-4" /> 邀请好友
            </button>
            <button
              type="button"
              disabled={busy || seatMembers.length < 2}
              onClick={() => void start()}
              className={`mx-auto mt-3 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl py-3.5 text-[16px] font-bold active:scale-[0.98] disabled:opacity-50 ${ROSE_BTN}`}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {busy ? '开局中…' : '开局'}
            </button>
            {seatMembers.length < 2 && (
              <div className={`mx-auto mt-2.5 w-full max-w-[320px] text-center text-[11.5px] font-medium ${INK_FAINT}`}>
                至少要有 2 人才能开局（可以邀好友或添加 AI）
              </div>
            )}
            {seatMembers.length >= 2 && seatMembers.length < 4 && (
              <div className={`mx-auto mt-2.5 w-full max-w-[320px] text-center text-[11.5px] font-medium ${INK_FAINT}`}>
                人还没满，可以再邀 AI 增加乐趣
              </div>
            )}
          </>
        )}
        {!iAmHost && (
          <div className={`mx-auto mt-4 flex w-full max-w-[320px] items-center justify-center rounded-2xl py-3 text-[13px] font-medium ${INK_SOFT} ${GLASS_SOFT}`}>
            等房主开局
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- 邀请浮层（v4.9.65：好友 + AI 角色单表白玻璃，照抄 jump-jump） ----------------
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

  // v4.9.65 AI 入座三步（照抄 jump-jump v4.9.63 口径）：我先发邀请卡 → AI 入座 → AI 回「同意卡」
  const addAi = async (c: ContactRecord): Promise<void> => {
    setBusy(true);
    try {
      const meProfile = useOnline.getState().me;
      const myName = meProfile ? (platformName(meProfile, 'wx') || meProfile.nickname || '我') : '我';
      const inviteNotes = [
        '一起玩真心话大冒险？转盘抽谁答！点下面的卡片进房间~',
        '真心话大冒险房间开好了，就等你入座，点卡片直接进~',
        '来试试谁先被转盘抽中！点卡片进房间，我先热热场~',
      ];
      appendLocalGameCard('wx', c.id, {
        gameKind: 'truthdare', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
        contactId: c.id, fromName: myName, mine: true, cardType: 'invite',
        toName: displayNameOf(c), note: inviteNotes[Math.floor(Math.random() * inviteNotes.length)],
      });
      const r = await onlineApi.gameAddAi(room.id, {
        name: displayNameOf(c), avatar: c.avatar ?? '', localCharId: c.id,
        persona: c.persona, background: c.background, expressStyle: c.expressStyle,
        customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
        occupation: c.occupation, region: c.region, nickname: c.nickname,
      });
      if (r.room) useOnline.getState().setGameRoom(r.room);
      // AI 接受邀请入座 → 由 AI 发一张「同意卡」给我（点卡片回房间大厅）
      const acceptNotes = [
        '来啦来啦！房间我进来了，就等你点开局，转盘都擦好了~',
        '收到！我已经坐好了，真心话还是大冒险都接招，快点开局吧~',
        '进房间啦！谁被抽中可别耍赖，点这张卡回房间~',
      ];
      appendLocalGameCard('wx', c.id, {
        gameKind: 'truthdare', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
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
    <div className="absolute inset-0 z-40 flex items-end bg-[#5c1533]/35" onClick={onClose}>
      <div
        className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl border-t border-white/80 bg-white/92 p-4 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#6d2242]/15" />
        <div className="flex items-center justify-between px-1 pb-3">
          <div className={`text-[17px] font-bold ${INK}`}>邀请好友</div>
          <button type="button" aria-label="关闭" onClick={onClose} className={`rounded-full px-2.5 py-1 text-[12.5px] font-medium ${INK_SOFT} ${GLASS}`}>关闭</button>
        </div>

        {friends.length === 0 && chars.length === 0 && (
          <div className="rounded-xl bg-[#fdf1f5] px-3 py-8 text-center text-[13px] font-medium text-[#a06b80]">
            还没有好友 · 先去微信「找人」加好友，或在联系人里添加 AI 角色
          </div>
        )}
        {friends.map((f) => (
          <button key={`f-${f.userId}`} type="button" onClick={() => void inviteFriend(f.userId)} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#fdf1f5]">
            <AvatarImg src={platformAvatar(f, 'wx') || f.avatar || undefined} name={onlineDisplayName(f, 'wx')} size={42} shape="circle" />
            <div className="min-w-0 flex-1">
              <div className={`truncate text-[15px] font-medium ${INK}`}>{onlineDisplayName(f, 'wx')}</div>
              <div className={`text-[11px] ${INK_FAINT}`}>{f.online ? '在线' : '离线'}</div>
            </div>
            <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${ROSE_BTN}`}>邀请</span>
          </button>
        ))}
        {chars.map((c) => (
          <button
            key={`c-${c.id}`}
            type="button"
            disabled={busy}
            onClick={() => void addAi(c)}
            className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#fdf1f5] disabled:opacity-50"
          >
            <AvatarImg src={c.avatar ?? undefined} name={displayNameOf(c)} size={42} shape="circle" noText={!c.avatar} />
            <div className="min-w-0 flex-1">
              <div className={`truncate text-[15px] font-medium ${INK}`}>{displayNameOf(c)}</div>
              <div className={`truncate text-[11px] ${INK_FAINT}`}>{c.persona?.slice(0, 30) ?? ''}</div>
            </div>
            <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${ROSE_BTN}`}>邀请</span>
          </button>
        ))}
        <div className="h-4" />
      </div>
    </div>
  );
}

// ---------------- 转盘（v4.9.65 核心视觉 · 纯 CSS：每人真心话/大冒险两块 + 指针停格动画） ----------------
function Wheel({ members, names, td, onSpin }: {
  /** 座位序成员（2~4 人） */
  members: GameMemberView[];
  /** 成员显示名（与 members 同序，用于块内首字） */
  names: string[];
  td: GameTdView | null;
  onSpin: () => void;
}) {
  const asking = td?.phase === 'asking';
  const canSpin = !asking;
  // 旋转：度数累加（ref 存权威值，state 只喂 transition）；turnSeq 相同不重复动画
  const rotRef = useRef(0);
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const lastSeqRef = useRef<number>(td?.turnSeq ?? 0);

  // 每人两块：真心话（浅玫瑰 #ffd9e4）+ 大冒险（深玫瑰 #e0557f）间隔，座位序展开
  const segCount = Math.max(2, members.length * 2);
  const seg = 360 / segCount;
  const gradient = useMemo(() => {
    const parts: string[] = [];
    for (let k = 0; k < segCount; k++) {
      const color = k % 2 === 0 ? '#ffd9e4' : '#e0557f';
      parts.push(`${color} ${(k * seg).toFixed(2)}deg ${((k + 1) * seg).toFixed(2)}deg`);
    }
    return `conic-gradient(${parts.join(', ')})`;
  }, [segCount, seg]);

  // v4.9.65 动画驱动：turnSeq 只在 idle→asking 变化时动画；初次渲染/历史 log 不触发（ref 存 lastSeq）
  useEffect(() => {
    const seq = td?.turnSeq ?? 0;
    if (lastSeqRef.current === seq) return;
    lastSeqRef.current = seq;
    if (seq <= 0 || (td?.phase ?? 'idle') !== 'asking' || members.length < 2) return;
    // 目标块：memberIndex*2 + (qType==='dare'?1:0)，块中心 = 序号*seg + seg/2
    const ti = td?.targetRowId ? members.findIndex((m) => m.id === td.targetRowId) : -1;
    const segIdx = ti >= 0 ? ti * 2 + (td?.qType === 'dare' ? 1 : 0) : -1;
    const centerA = segIdx >= 0 ? segIdx * seg + seg / 2 : Math.random() * 360;
    const jitter = (Math.random() - 0.5) * 24; // 停格 ±12° 抖动（小于半块，不会越过块界）
    const cur = rotRef.current;
    // 让目标块中心转到顶部指针处：最终 (cur+delta) mod 360 = 360 - centerA + jitter
    const landAt = (((360 - centerA + jitter) % 360) + 360) % 360;
    const delta = 360 * 5 + (((landAt - (cur % 360)) % 360) + 360) % 360;
    rotRef.current = cur + delta;
    setRotation(cur + delta);
    setSpinning(true);
    SND_SPIN();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [td?.turnSeq]);

  // 转盘停格：触感双短轻点 + 轻叩音（transition 结束即落定）
  const handleLanded = (e: TransitionEvent<HTMLDivElement>): void => {
    if (e.propertyName !== 'transform') return;
    setSpinning(false);
    hapticSpin();
    SND_TICK();
  };

  return (
    <div className="relative flex flex-col items-center">
      {/* 顶部指针（绝对定位三角，压在盘沿上） */}
      <div
        className="absolute left-1/2 top-[-8px] z-20 -translate-x-1/2 drop-shadow-[0_2px_3px_rgba(109,34,66,0.35)]"
        style={{ width: 0, height: 0, borderLeft: '11px solid transparent', borderRight: '11px solid transparent', borderTop: '17px solid #c23a68' }}
      />
      <button
        type="button"
        aria-label={canSpin ? '转一转，抽谁答' : '转盘旋转中'}
        disabled={!canSpin}
        onClick={() => { if (canSpin) onSpin(); }}
        className={`relative block rounded-full transition-transform duration-200 ${canSpin ? 'cursor-pointer active:scale-[0.97]' : 'cursor-default'}`}
        style={{ width: 'min(72vw, 300px)', height: 'min(72vw, 300px)' }}
      >
        {/* 盘体（旋转层）：asking 停格后整体轻微变暗去饱和，转时保持鲜亮 */}
        <div
          className={`h-full w-full rounded-full transition-[filter,opacity] duration-500 ${asking && !spinning ? 'opacity-80 saturate-[0.8]' : ''}`}
        >
          <div
            onTransitionEnd={handleLanded}
            className="relative h-full w-full rounded-full"
            style={{
              transform: `rotate(${rotation}deg)`,
              transition: 'transform 3.6s cubic-bezier(0.15, 0.9, 0.28, 1)',
              background: gradient,
              boxShadow: '0 8px 26px rgba(150,36,80,0.30), inset 0 0 0 5px rgba(255,255,255,0.88), inset 0 0 26px rgba(109,34,66,0.08)',
            }}
          >
            {/* 块间白细辐条（浅浅一层分界感） */}
            <div
              className="absolute inset-0 rounded-full"
              style={{ background: `repeating-conic-gradient(from 0deg, rgba(255,255,255,0.75) 0deg 1.2deg, transparent 1.2deg ${seg.toFixed(2)}deg)` }}
            />
            {/* 每块中间放成员名首字（大号白字带 textShadow） */}
            {members.map((m, i) => ([0, 1].map((d) => {
              const mid = (i * 2 + d) * seg + seg / 2;
              return (
                <div key={`${m.id}-${d}`} className="absolute inset-0" style={{ transform: `rotate(${mid}deg)` }} aria-hidden="true">
                  <span
                    className="absolute left-1/2 top-[11%] -translate-x-1/2 text-[19px] font-black text-white"
                    style={{ textShadow: '0 1px 3px rgba(109,34,66,0.5)' }}
                  >
                    {names[i]?.slice(0, 1) || '?'}
                  </span>
                </div>
              );
            })))}
          </div>
        </div>
        {/* 中心金帽：idle 显示「转」+ 呼吸光；asking 显示「？」 */}
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 z-10 flex h-[34%] w-[34%] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full"
          style={{
            background: 'radial-gradient(circle at 32% 28%, #ffe9a8 0%, #f7c85c 46%, #e8a63d 100%)',
            animation: canSpin && !spinning ? 'tdGlow 1.8s ease-in-out infinite' : undefined,
          }}
        >
          <span className="text-[34px] font-black text-[#8a4a0c]" style={{ textShadow: '0 1px 0 rgba(255,255,255,0.55)' }}>
            {asking ? '？' : '转'}
          </span>
        </div>
      </button>
      {/* idle 呼吸提示：转一转 */}
      {canSpin && (
        <div
          className={`mt-2.5 flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-bold text-white ${ROSE_BTN}`}
          style={{ animation: 'tdPulse 1.6s ease-in-out infinite' }}
        >
          转一转
        </div>
      )}
    </div>
  );
}

// ---------------- 聊天输入行（ddz v4.9.64 口径简化版：左输入胶囊 + 右圆发送钮，无语音） ----------------
function ChatInputRow({ text, setText, onSend }: { text: string; setText: (t: string) => void; onSend: () => void }) {
  return (
    <div className="flex items-center gap-2 px-1">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') onSend(); }}
        placeholder="说点什么…"
        maxLength={400}
        className="min-w-0 flex-1 rounded-full border border-[#6d2242]/12 bg-white/95 px-4 py-2 text-[14px] text-[#6d2242] outline-none placeholder:text-[#c394ab]"
      />
      <button type="button" aria-label="发送" onClick={onSend} className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full shadow ${ROSE_BTN}`}>
        <Send className="h-4 w-4" />
      </button>
    </div>
  );
}

// ---------------- 答题卡壳（v4.9.65：题型胶囊 + 出题人金徽 + 被抽中人 + 题目大字） ----------------
function TdQuestionCard({ qType, name, avatar, noText, question, upgradedBy, fading, children }: {
  qType: 'truth' | 'dare';
  name: string; avatar?: string; noText?: boolean;
  question: string; upgradedBy?: string;
  /** v4.9.65 asking→idle 切换时答题卡淡出（tdCardOut），不参与交互 */
  fading?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={`relative mx-auto w-full max-w-[410px] rounded-3xl p-4 ${GLASS} ${GLASS_SHADOW} ${fading ? 'pointer-events-none' : ''}`}
      style={{
        background: 'rgba(255,255,255,0.86)',
        animation: fading ? 'tdCardOut .4s ease-in forwards' : 'tdCardIn .26s cubic-bezier(.2,.9,.3,1.18) both',
      }}
    >
      <div className="flex items-center gap-2">
        <span className={`shrink-0 rounded-full px-2.5 py-[3px] text-[11px] font-bold text-white ${qType === 'truth' ? 'bg-[#7d54b0]' : 'bg-[#e0557f]'}`}>
          {qType === 'truth' ? '真心话' : '大冒险'}
        </span>
        {/* v4.9.65 出题 AI 升级过的题：金色小徽带出题人名字 */}
        {upgradedBy && (
          <span className="shrink-0 rounded-full bg-gradient-to-b from-[#ffd88f] to-[#f2a65a] px-2 py-[2px] text-[10px] font-bold text-[#5b3a06] shadow-sm">
            {upgradedBy} 出的题
          </span>
        )}
        <span className="ml-auto flex min-w-0 items-center gap-1.5">
          <AvatarImg src={avatar} name={name} size={26} shape="circle" noText={noText} />
          <span className={`max-w-[92px] truncate text-[12.5px] font-bold ${INK}`}>{name}</span>
        </span>
      </div>
      <div className={`mt-2.5 px-0.5 text-[16.5px] font-bold leading-snug ${INK}`}>{question || '……'}</div>
      {children}
    </div>
  );
}

// ---------------- 联机对局（转盘 + 成员条 + 答题卡三态 + 双 AI 看门狗 + 聊天流水） ----------------
function RoomGame({ room, onExit, onToast, markExited, onPanel }: {
  room: GameRoomView;
  onExit: () => void;
  onToast: (m: string) => void;
  markExited: (roomId: string) => void;
  onPanel: (p: 'settings' | 'howto') => void;
}) {
  const meProfile = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  const td = room.td ?? null;
  const convKey = `k:${room.id}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];
  const [busy, setBusy] = useState(false);
  const [spinBusy, setSpinBusy] = useState(false);
  const [answer, setAnswer] = useState('');
  const [chatText, setChatText] = useState('');
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const ended = room.status === 'ended';
  const roomNo = room.id.slice(-6).toUpperCase();

  /** 头像/名字跟随全局（照抄 jump-jump：我/好友/AI 三路解析 + 路人 AI 纯色块） */
  const resolveMember = useCallback((m: GameMemberView): { name: string; avatar?: string; noText?: boolean } => {
    if (m.isMe) {
      return {
        name: platformName(meProfile, 'wx') || meProfile?.nickname || m.name || '我',
        avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined,
      };
    }
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      return { name: c ? displayNameOf(c) : m.name, avatar: (c?.avatar ?? '') || undefined, noText: !c };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    return { name: m.name, avatar: undefined };
  }, [chars, friends, meProfile]);

  const seatMembers = useMemo(() => [...room.members].sort((a, b) => a.seat - b.seat), [room.members]);
  const seatNames = useMemo(() => seatMembers.map((m) => resolveMember(m).name), [seatMembers, resolveMember]);
  const myMember = room.members.find((m) => m.isMe) ?? null;
  const asking = td?.phase === 'asking';
  const targetMember = td?.targetRowId ? room.members.find((m) => m.id === td.targetRowId) ?? null : null;
  const askerMember = td?.askerRowId ? room.members.find((m) => m.id === td.askerRowId) ?? null : null;
  const targetIsMe = !!targetMember?.isMe;
  const targetIsMyAi = !!targetMember && targetMember.kind === 'ai' && targetMember.mine;
  const lastRow: TdLogRow | null = td && td.log.length > 0 ? td.log[td.log.length - 1] : null;
  // v4.9.65 asking→idle 切换：最近一条流水 400ms 内 → 答题卡先淡出再换回顾卡（无闪烁的渲染期推导）
  const justAnswered = !!(td && td.phase === 'idle' && lastRow && Date.now() - lastRow.at < 400);
  const [, setFadeTick] = useState(0);
  useEffect(() => {
    if (!justAnswered) return;
    const t = window.setTimeout(() => setFadeTick((x) => x + 1), 420);
    return () => window.clearTimeout(t);
  }, [justAnswered, lastRow?.at]);

  // 出题人金徽名（qUpgraded 才显示；无档案的路人 AI 用行内名字）
  const upgradedBy = td?.qUpgraded && askerMember ? resolveMember(askerMember).name : undefined;
  const targetName = targetMember ? resolveMember(targetMember).name : 'TA';

  // 15s 轻量轮询兜底（照抄 jump-jump）：SSE 丢帧/断线时拉权威房态自愈
  useEffect(() => {
    if (room.status !== 'playing') return;
    const iv = window.setInterval(() => {
      void onlineApi.game()
        .then((r) => { if (r.room?.id === room.id) useOnline.getState().setGameRoom(r.room); })
        .catch(() => undefined);
    }, 15_000);
    return () => window.clearInterval(iv);
  }, [room.id, room.status]);

  /** 转一转（任何人 phase=idle 都能点）：服务端定「谁 + 真心话/大冒险」 */
  const spin = async (): Promise<void> => {
    if (spinBusy || (td && td.phase !== 'idle')) return;
    setSpinBusy(true);
    hapticJump();
    try {
      const r = await onlineApi.gameTdSpin(room.id);
      const fresh = (r as { room?: GameRoomView }).room ?? null;
      if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setSpinBusy(false);
    }
  };

  /** 被抽中的我作答 / 放弃（skipped=true 服务端配惩罚） */
  const submitAnswer = async (skipped: boolean): Promise<void> => {
    if (!td || td.phase !== 'asking' || !targetMember || busy) return;
    const text = answer.trim();
    if (!skipped && !text) return;
    setBusy(true);
    try {
      const r = await onlineApi.gameTdAnswer(room.id, targetMember.id, skipped ? '' : text, skipped);
      const fresh = (r as { room?: GameRoomView }).room ?? null;
      if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
      setAnswer(''); // 提交后输入框清空
      SND_SEND();
      if (!skipped) hapticJump();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // 被抽中是我：答题 textarea 自动聚焦；换轮清空草稿
  useEffect(() => {
    if (targetIsMe && asking) taRef.current?.focus();
  }, [targetIsMe, asking, td?.turnSeq]);
  useEffect(() => {
    setAnswer('');
  }, [td?.turnSeq, td?.phase]);

  // 房内聊天：发送（gameChatSend → appendMsg 落地）
  const sendChat = useCallback(async (): Promise<void> => {
    const t = chatText.trim();
    if (!t) return;
    setChatText('');
    try {
      const r = await onlineApi.gameChatSend(room.id, 'text', t);
      useOnline.getState().appendMsg(r.message);
    } catch { /* 失败静默 */ }
  }, [chatText, room.id]);

  /** v4.9.65 AI 说话公共底座：房间名册 + 聊天最近 20 条 + 轮盘实时语境
   *  （读 store 权威态，定时器悬挂时不拿旧闭包数据） */
  const buildAiCtx = useCallback((sp: GameMemberView): { roster: string; history: GameChatMsg[]; gameContext: string } => {
    const z = useOnline.getState().gameRoom;
    const zr = z && z.id === room.id ? z : room;
    const mlist = useOnline.getState().msgs[`k:${room.id}`] ?? [];
    const roster = zr.members.map((m) => resolveMember(m).name).join('、');
    const history: GameChatMsg[] = mlist.slice(-20).map((m) => ({
      name: m.senderName,
      text: m.content,
      from: m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system',
    }));
    const ztd = zr.td;
    const zt = ztd && ztd.phase === 'asking' && ztd.targetRowId ? zr.members.find((m) => m.id === ztd.targetRowId) : null;
    const gameContext = ztd
      ? ztd.phase === 'asking'
        ? `当前轮盘抽中了 ${zt ? resolveMember(zt).name : '某人'} 回答${ztd.qType === 'dare' ? '大冒险' : '真心话'}：「${ztd.question}」${ztd.askerRowId ? '（这题是房间里一位 AI 出的）' : ''}`
        : `转盘待转：已玩 ${ztd.log.length} 轮，随时有人会点转盘抽下一轮`
      : '游戏刚开始，转盘还没转过';
    return { roster, history, gameContext };
  }, [room, resolveMember]);

  /** AI 分句连发（联机落 OnlineMessage；失败静默；间隔 480~1100ms） */
  const sendAiSegments = useCallback(async (sp: GameMemberView, segs: string[]): Promise<void> => {
    // v4.9.126：AI 说话开关关着时快语池给的是空串——空句不发（否则会往牌桌推一条空白消息）
    const lines = segs.map((s) => (s ?? '').trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 480 + Math.random() * 620));
      try {
        const r = await onlineApi.gameChatSendAi(room.id, sp.id, 'text', lines[i]);
        useOnline.getState().appendMsg(r.message);
      } catch { /* 发送失败静默 */ }
    }
  }, [room.id]);

  // -------- 看门狗 A：出题 AI 归属人升级题目（照抄 jump-jump 代跳模式，guard=房间:turnSeq） --------
  const qUpPendingRef = useRef<{ key: string; timer: number } | null>(null);
  useEffect(() => {
    if (room.status !== 'playing' || !td || td.phase !== 'asking' || td.qUpgraded || !td.askerRowId) return;
    const asker = room.members.find((m) => m.id === td.askerRowId);
    if (!asker || asker.kind !== 'ai' || !asker.mine) return;
    const guardKey = `${room.id}:${td.turnSeq}`;
    const pending = qUpPendingRef.current;
    if (pending && pending.key === guardKey) return; // 同一轮等待中
    if (pending) window.clearTimeout(pending.timer);
    // 注意：定时器触发后不清 pending——LLM in-flight 期间房态刷新重跑本 effect 时
    // guardKey 相同 → 上面直接 return，不会排第二个重复定时器；直到下一轮（新
    // guardKey）才重新排程（每轮只尝试一次，失败静默保留官方题）。
    const timer = window.setTimeout(() => {
      // 落地前再核权威态（防定时器悬挂时轮已翻页）
      const z = useOnline.getState().gameRoom;
      const ztd = z?.td;
      if (!z || z.id !== room.id || z.status !== 'playing' || !ztd || ztd.phase !== 'asking' || ztd.turnSeq !== td.turnSeq || ztd.qUpgraded) return;
      void (async () => {
        const zt = ztd.targetRowId ? z.members.find((m) => m.id === ztd.targetRowId) : null;
        const targetNameNow = zt ? resolveMember(zt).name : 'TA';
        const ownerName = await ownerRealName().catch(() => '');
        const historyText = ztd.log.slice(-3)
          .map((l) => `${l.qType === 'truth' ? '真心话' : '大冒险'}「${l.question}」→ ${l.answer}`)
          .join('\n');
        let q = '';
        try {
          q = await gameTdQuestion(asker, { qType: ztd.qType ?? 'truth', targetName: targetNameNow, ownerName, historyText });
        } catch { q = ''; }
        if (!q) return; // LLM 失败/超时：静默保留官方情侣题库
        try {
          const r = await onlineApi.gameTdQuestion(room.id, q); // 失败=已升级/无权限：静默
          const fresh = (r as { room?: GameRoomView }).room ?? null;
          if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
          // 出题人小小得瑟一句（快语池 canned，一半概率——别刷屏）
          if (Math.random() < 0.5) await sendAiSegments(asker, [pickTableTalk('tdQ')]);
        } catch { /* 静默 */ }
      })();
    }, 1200 + Math.random() * 1500);
    qUpPendingRef.current = { key: guardKey, timer };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, td, resolveMember, sendAiSegments]);

  // -------- 看门狗 B：AI 被抽中 → 归属人浏览器按人设作答（guard=房间:turnSeq 防重） --------
  const aiAnsPendingRef = useRef<{ key: string; timer: number } | null>(null);
  useEffect(() => {
    if (room.status !== 'playing' || !td || td.phase !== 'asking' || !td.targetRowId) return;
    const target = room.members.find((m) => m.id === td.targetRowId);
    if (!target || target.kind !== 'ai' || !target.mine) return;
    const guardKey = `${room.id}:${td.turnSeq}`;
    const pending = aiAnsPendingRef.current;
    if (pending && pending.key === guardKey) return; // 同一轮等待中
    if (pending) window.clearTimeout(pending.timer);
    // 同看门狗 A：触发后不清 pending——LLM in-flight（最长 60s）期间的重跑被
    // guardKey 挡住，不会重复作答；每轮只答一次。
    const timer = window.setTimeout(() => {
      // 落地前再核权威态（轮已翻页/已答过就不动手）
      const z = useOnline.getState().gameRoom;
      const ztd = z?.td;
      if (!z || z.id !== room.id || z.status !== 'playing' || !ztd || ztd.phase !== 'asking' || ztd.turnSeq !== td.turnSeq || ztd.targetRowId !== target.id) return;
      void (async () => {
        const tName = resolveMember(target).name;
        const { roster, history } = buildAiCtx(target);
        let segs: string[] = [];
        try {
          segs = await gameAiChatReply(
            target,
            {
              gameName: '真心话大冒险',
              gameContext: `轮到${tName}回答${ztd.qType === 'dare' ? '大冒险' : '真心话'}：「${ztd.question}」`,
              history,
              trigger: { name: '轮盘', text: `${ztd.question}（按人设正面回答，1~2 句）`, from: 'user' },
              roster,
            },
          );
        } catch { segs = []; }
        const joined = segs.join(' ').trim();
        // LLM 挂了/沉默：回落官方作答库随机一条，绝不能冷场
        const finalAnswer = joined || TD_AI_ANSWER_FALLBACKS[Math.floor(Math.random() * TD_AI_ANSWER_FALLBACKS.length)];
        try {
          const r = await onlineApi.gameTdAnswer(room.id, target.id, finalAnswer);
          const fresh = (r as { room?: GameRoomView }).room ?? null;
          if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
        } catch { /* 静默：可能已被答过/轮已翻页 */ }
      })();
    }, 1800 + Math.random() * 2200);
    aiAnsPendingRef.current = { key: guardKey, timer };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, td, buildAiCtx, resolveMember]);

  // 卸载清干净悬挂定时器（两个看门狗）
  useEffect(() => () => {
    if (qUpPendingRef.current) window.clearTimeout(qUpPendingRef.current.timer);
    if (aiAnsPendingRef.current) window.clearTimeout(aiAnsPendingRef.current.timer);
    qUpPendingRef.current = null;
    aiAnsPendingRef.current = null;
  }, []);

  // -------- AI 聊天插话（加分项 · ddz aiProSpeak 模式）：任何真人发文本 0.75 概率我的某位 AI 回一句 --------
  const chatLast = msgs[msgs.length - 1];
  useEffect(() => {
    if (!chatLast || chatLast.senderKind !== 'user' || ended) return;
    const myAiPool = room.members.filter((m) => m.kind === 'ai' && m.mine && (m.localCharId || m.snapshot));
    if (myAiPool.length === 0) return;
    if (Math.random() > 0.75) return;
    const sp = myAiPool[Math.floor(Math.random() * myAiPool.length)];
    void (async () => {
      await new Promise((r) => setTimeout(r, 900 + Math.random() * 1500));
      const z = useOnline.getState().gameRoom;
      if (!z || z.id !== room.id || z.status !== 'playing') return;
      const { roster, history, gameContext } = buildAiCtx(sp);
      let segs: string[] = [];
      try {
        segs = await gameAiChatReply(
          { id: sp.id, name: sp.name, localCharId: sp.localCharId, snapshot: sp.snapshot },
          { gameName: '真心话大冒险', gameContext, history, trigger: { name: chatLast.senderName, text: chatLast.content, from: 'user' }, roster },
        );
      } catch { segs = []; }
      if (segs.length === 0) {
        // 快语池 canned 兜底：asking 按题型、idle 用转盘语
        const ztd = z.td;
        const fbKind = ztd?.phase === 'asking' ? (ztd.qType === 'dare' ? 'tdDare' : 'tdTruth') : 'tdSpin';
        const fb = pickTableTalk(fbKind);
        if (fb) segs = [fb];
      }
      if (segs.length === 0) return;
      await sendAiSegments(sp, segs.slice(0, 2));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatLast?.id]);

  // -------- AI 对「放弃惩罚」看热闹（快语池 tdSkip，0.55 概率一句） --------
  const lastSkipRef = useRef<number>(0);
  useEffect(() => {
    const last = td?.log[td.log.length - 1];
    if (!last || !last.skipped || lastSkipRef.current === last.at) return;
    lastSkipRef.current = last.at;
    const myAiPool = room.members.filter((m) => m.kind === 'ai' && m.mine && (m.localCharId || m.snapshot));
    if (myAiPool.length === 0 || Math.random() > 0.55) return;
    const sp = myAiPool[Math.floor(Math.random() * myAiPool.length)];
    void (async () => {
      await new Promise((r) => setTimeout(r, 700 + Math.random() * 900));
      const z = useOnline.getState().gameRoom;
      if (!z || z.id !== room.id || z.status !== 'playing') return;
      await sendAiSegments(sp, [pickTableTalk('tdSkip')]);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [td?.log, sendAiSegments]);

  // asking 浮现时轻音（答题卡出现的小提示）
  useEffect(() => {
    if (asking) SND_REVEAL();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking]);

  // 退房：先打退出标记（SSE ended 回声不再拉回），给我的每个 AI 写一句记忆，再走网络拆座位
  const leave = async (): Promise<void> => {
    markExited(room.id);
    const rounds = room.td?.log.length ?? 0;
    const ownerName = await ownerRealName().catch(() => '');
    for (const m of room.members) {
      if (m.kind !== 'ai' || !m.mine || !m.localCharId) continue;
      const others = room.members.filter((x) => x.id !== m.id).map((x) => resolveMember(x).name).join('、');
      gameMemoryWrite(
        { id: m.id, name: m.name, localCharId: m.localCharId, snapshot: m.snapshot },
        { gameName: '真心话大冒险', ownerName, summary: `和${others}一起玩了真心话大冒险，共转了 ${rounds} 轮。`, roomId: room.id },
      );
    }
    try {
      await onlineApi.gameLeave(room.id);
    } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
    onExit();
  };

  /** 右下角纯文本聊天记录（ddz v4.9.64 口径：无气泡无边框，最多 4 条，system 流水灰斜体同显） */
  const chatLogNode = (() => {
    const shown = msgs.slice(-4);
    if (shown.length === 0) return null;
    return (
      <div className="flex max-w-[300px] flex-col items-end gap-[3px]">
        {shown.map((m) => {
          if (m.senderKind === 'system') {
            return (
              <div
                key={m.id}
                className={`max-w-full truncate text-[11px] font-medium italic text-[#96566f]`}
                style={{ textShadow: '0 1px 2px rgba(255,255,255,0.7)', animation: 'tdPopIn .18s ease-out both' }}
              >
                {m.content}
              </div>
            );
          }
          const member = m.senderKind === 'user'
            ? room.members.find((x) => x.kind === 'user' && x.userId === m.senderId)
            : room.members.find((x) => x.id === m.senderId);
          const name = member ? resolveMember(member).name : m.senderName || 'TA';
          // v4.9.126 机主令「全部游戏信息历史记录我的信息在左面，别人的在右面」：我的流水靠左、别人的靠右
          const isMine = !!member?.isMe;
          return (
            <div
              key={m.id}
              className={`max-w-full truncate text-[11.5px] font-medium text-white ${isMine ? 'self-start' : 'self-end'}`}
              data-testid={isMine ? 'td-chat-mine-row' : 'td-chat-other-row'}
              style={{ textShadow: '0 1px 4px rgba(109,34,66,0.75)', animation: 'tdPopIn .18s ease-out both' }}
            >
              <b className="font-bold text-[#ffe0ea]">{name}</b>：{m.content}
            </div>
          );
        })}
      </div>
    );
  })();

  /** 动态区：asking 答题卡（三态）/ 刚答完淡出快照 / idle 回顾小卡 */
  const dynamicNode = (() => {
    if (td && td.phase === 'asking' && targetMember) {
      const tr = resolveMember(targetMember);
      return (
        <TdQuestionCard
          key={`ask-${td.turnSeq}`}
          qType={td.qType === 'dare' ? 'dare' : 'truth'}
          name={tr.name}
          avatar={tr.avatar}
          noText={tr.noText}
          question={td.question}
          upgradedBy={upgradedBy}
        >
          {targetIsMe ? (
            <>
              <textarea
                ref={taRef}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                rows={2}
                maxLength={400}
                placeholder="认真作答…"
                className="mt-3 w-full resize-none rounded-2xl border border-[#6d2242]/15 bg-white/88 px-3.5 py-2.5 text-[15px] leading-relaxed text-[#6d2242] outline-none placeholder:text-[#c394ab]"
              />
              <div className="mt-3 flex items-stretch gap-2.5">
                <button
                  type="button"
                  disabled={busy || !answer.trim()}
                  onClick={() => void submitAnswer(false)}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-full py-2.5 text-[14.5px] font-bold active:scale-[0.98] disabled:opacity-45 ${ROSE_BTN}`}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  提交答案
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void submitAnswer(true)}
                  className={`flex items-center justify-center rounded-full border border-[#6d2242]/20 bg-white/70 px-4 py-2.5 text-[13.5px] font-bold active:scale-[0.98] disabled:opacity-45 ${INK_SOFT}`}
                >
                  太羞耻了，放弃
                </button>
              </div>
            </>
          ) : targetIsMyAi ? (
            /* 被抽中是我的 AI：微光 shimmer「TA 正在作答…」 */
            <div className="relative mt-3 h-[54px] overflow-hidden rounded-2xl bg-[#ffeef4]/85">
              <div
                className="absolute inset-y-0 left-0 w-2/3"
                style={{
                  transform: 'translateX(-100%)',
                  background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.9), transparent)',
                  animation: 'tdShimmer 1.5s ease-in-out infinite',
                }}
              />
              <div className={`absolute inset-0 flex items-center justify-center gap-2 text-[13px] font-semibold ${INK_SOFT}`}>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> TA 正在作答…
              </div>
            </div>
          ) : (
            /* 其他真人：等 TA 作答 */
            <div className={`mt-3 rounded-2xl bg-white/60 px-4 py-3 text-center text-[13px] font-medium ${INK_FAINT}`}>
              等 {targetName} 作答…
            </div>
          )}
        </TdQuestionCard>
      );
    }
    if (justAnswered && lastRow) {
      // v4.9.65 asking→idle：刚答完的题卡带答案淡出（tdCardOut），420ms 后换回顾卡
      const fr = lastRow.rowId ? room.members.find((m) => m.id === lastRow.rowId) : null;
      const frShow = fr ? resolveMember(fr) : null;
      return (
        <TdQuestionCard
          fading
          qType={lastRow.qType}
          name={frShow?.name ?? 'TA'}
          avatar={frShow?.avatar}
          noText={frShow?.noText}
          question={lastRow.question}
        >
          <div className={`mt-3 rounded-2xl bg-white/70 px-4 py-2.5 text-[13.5px] font-medium leading-relaxed ${INK_SOFT}`}>
            {lastRow.skipped ? <span className="font-bold text-[#e0762f]">{lastRow.answer}</span> : <>答：{lastRow.answer}</>}
          </div>
        </TdQuestionCard>
      );
    }
    if (lastRow) {
      // idle：最近一轮回顾小卡（谁 · 什么题 · 答了什么；放弃显示惩罚橙色）
      const lr = lastRow.rowId ? room.members.find((m) => m.id === lastRow.rowId) : null;
      const lrName = lr ? resolveMember(lr).name : 'TA';
      return (
        <div
          className={`mx-auto w-full max-w-[410px] rounded-2xl p-3.5 ${GLASS_SOFT} ${GLASS_SHADOW}`}
          style={{ background: 'rgba(255,255,255,0.68)', animation: 'tdCardIn .26s ease-out both' }}
        >
          <div className="flex items-center gap-2">
            <span className={`shrink-0 rounded-full px-2 py-[2px] text-[10px] font-bold text-white ${lastRow.qType === 'truth' ? 'bg-[#7d54b0]' : 'bg-[#e0557f]'}`}>
              {lastRow.qType === 'truth' ? '真心话' : '大冒险'}
            </span>
            <span className={`text-[11px] font-medium ${INK_FAINT}`}>上一轮 · {lrName}</span>
          </div>
          <div className={`mt-1.5 text-[13.5px] font-bold leading-snug ${INK}`}>{lastRow.question}</div>
          <div className={`mt-1 text-[12.5px] font-medium leading-relaxed ${lastRow.skipped ? 'text-[#e0762f]' : INK_SOFT}`}>
            {lastRow.skipped ? lastRow.answer : `答：${lastRow.answer}`}
          </div>
        </div>
      );
    }
    return (
      <div className={`mx-auto w-full max-w-[410px] rounded-2xl px-4 py-4 text-center text-[13px] font-medium ${INK_FAINT} ${GLASS_SOFT}`} style={{ background: 'rgba(255,255,255,0.6)' }}>
        点上面的转盘，抽第一个幸运儿
      </div>
    );
  })();

  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: ROSE_BG }}>
      {/* 顶栏：退出（左）/ 房号（中）/ 设置（右），pt-[54px] 避状态栏 */}
      <div className="relative z-20 flex shrink-0 items-center justify-between gap-2 px-3 pt-[54px]">
        <button
          type="button"
          aria-label="退出房间"
          onClick={() => void leave()}
          className="flex shrink-0 items-center rounded-full border border-white/70 bg-white/70 px-3 py-1.5 text-[13.5px] font-semibold text-[#6d2242] shadow-sm backdrop-blur active:opacity-60"
        >
          <LogOut className="h-4 w-4" /> 退出
        </button>
        <div className={`flex min-w-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-bold ${INK_SOFT} ${GLASS}`}>
          <span className={INK_FAINT}>房间</span>
          <span className="tabular-nums text-[#d94570]">{roomNo}</span>
          <span className="h-3 w-px bg-[#6d2242]/12" />
          <span className="tabular-nums">{room.members.length}人</span>
        </div>
        <button
          type="button"
          aria-label="设置"
          onClick={() => onPanel('settings')}
          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full border border-white/70 bg-white/70 text-[#6d2242] shadow-sm backdrop-blur active:opacity-60"
        >
          <SettingsIcon className="h-[17px] w-[17px]" />
        </button>
      </div>

      {/* 主滚动区：成员条 + 转盘 + 动态答题区（底部让位聊天输入行） */}
      <div className="thin-scrollbar relative min-h-0 flex-1 overflow-y-auto px-4 pb-[120px]">
        {/* 成员条：头像横排；asking 时目标金 ring + 名字高亮 + 「被抽中」小标 */}
        <div className="mt-1 flex flex-wrap items-start justify-center gap-x-5 gap-y-2">
          {seatMembers.map((m) => {
            const r = resolveMember(m);
            const isTarget = asking && targetMember?.id === m.id;
            return (
              <div key={m.id} className="flex w-[60px] flex-col items-center gap-1">
                <span
                  className={`rounded-full transition-shadow duration-300 ${isTarget ? 'shadow-[0_0_0_3px_#f0b429,0_3px_12px_rgba(150,36,80,0.2)]' : 'shadow-[0_3px_10px_rgba(150,36,80,0.16)]'}`}
                >
                  <AvatarImg src={r.avatar} name={r.name} size={42} shape="circle" noText={r.noText} />
                </span>
                <span className={`max-w-full truncate text-[11px] font-bold ${isTarget ? 'text-[#c84670]' : INK}`}>{r.name}</span>
                {isTarget ? (
                  <span className="rounded-full bg-[#f0b429] px-1.5 py-[1px] text-[8.5px] font-bold text-[#5b3a06] shadow">被抽中</span>
                ) : (
                  <span className="h-[15px]" />
                )}
              </div>
            );
          })}
        </div>

        {/* 中间转盘（spinBusy 时中心帽微暗） */}
        <div className="mt-4 flex justify-center" style={{ opacity: spinBusy ? 0.85 : 1 }}>
          <Wheel members={seatMembers} names={seatNames} td={td} onSpin={() => void spin()} />
        </div>

        {/* 动态区：答题卡 / 淡出快照 / 回顾小卡 */}
        <div className="mt-4">{dynamicNode}</div>
      </div>

      {/* 右下角纯文本聊天记录（绝对定位 · 无气泡无边框 · 最多 4 条含 system 流水） */}
      <div className="pointer-events-none absolute bottom-[66px] right-3 z-10 flex justify-end">
        {chatLogNode}
      </div>

      {/* 底部细输入行（横向铺满：左输入胶囊 + 右圆发送钮；Enter 发送） */}
      <div className="absolute inset-x-0 bottom-0 z-20 px-3 pb-[max(10px,env(safe-area-inset-bottom))]">
        <ChatInputRow text={chatText} setText={setChatText} onSend={() => void sendChat()} />
      </div>

      {/* 结算浮层：无胜负玩法——房散即结束（返回 → leave 回首页），本局统计=流水条数 */}
      {ended && (
        <div className="absolute inset-0 z-30 flex items-center justify-center px-5" style={{ background: 'rgba(109,34,66,0.22)' }}>
          <div className="w-[320px] rounded-3xl p-5 shadow-2xl backdrop-blur-md" style={{ animation: 'tdPopIn .3s cubic-bezier(.2,.9,.3,1.2) both', background: 'rgba(255,255,255,0.94)' }}>
            <div className={`text-center text-[17px] font-bold ${INK}`}>房间已解散</div>
            <div className={`mt-2 text-center text-[12.5px] font-medium ${INK_SOFT}`}>
              本局共转了 <b className="tabular-nums text-[#d94570]">{td?.log.length ?? 0}</b> 轮
              {skippedCountOf(td) > 0 ? <> · 放弃 <b className="tabular-nums text-[#e0762f]">{skippedCountOf(td)}</b> 次</> : null}
            </div>
            {/* 最近一轮回味（房散前最后一条流水） */}
            {lastRow && (
              <div className={`mt-3 rounded-2xl px-3.5 py-2.5 text-[12px] font-medium leading-relaxed ${INK_SOFT}`} style={{ background: 'rgba(255,214,227,0.5)' }}>
                最后一轮 · {lastRow.qType === 'truth' ? '真心话' : '大冒险'}「{lastRow.question}」
                <span className="block">{lastRow.skipped ? <span className="font-bold text-[#e0762f]">{lastRow.answer}</span> : `答：${lastRow.answer}`}</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => void leave()}
              className={`mt-5 flex w-full items-center justify-center gap-2 rounded-full py-3 text-[16px] font-bold active:scale-95 ${ROSE_BTN}`}
            >
              <ChevronLeft className="h-4 w-4" /> 返回
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** v4.9.65 结算统计：放弃次数 */
function skippedCountOf(td: GameTdView | null): number {
  if (!td) return 0;
  let n = 0;
  for (const row of td.log) if (row.skipped) n += 1;
  return n;
}

// ---------------- 面板壳（照抄 jump-jump JjPanelShell：玫瑰底 + pt-[54px] + 标题/关闭） ----------------
function TdPanelShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-40 flex flex-col pt-[54px]" style={{ animation: 'tdPopIn .18s ease-out both', background: ROSE_BG }}>
      <div className="relative flex h-[52px] shrink-0 items-center justify-between px-4">
        <span className={`text-[17px] font-black ${INK}`}>{title}</span>
        <button
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className={`flex h-8 w-8 items-center justify-center rounded-full text-[#8a4a63] active:scale-95 ${GLASS}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-[max(20px,env(safe-area-inset-bottom))]">{children}</div>
    </div>
  );
}

// ---------------- 设置面板（音效 'td-sound' / BGM 'td-bgm'，照抄 jump-jump 开关口径） ----------------
function TdSettingsPanel({ onClose }: { onClose: () => void }) {
  const [sound, setSound] = useState(true);
  const [bgm, setBgm] = useState(true);
  useEffect(() => {
    setSound(tdSoundEnabled());
    setBgm(tdBgmFlag.on());
  }, []);
  return (
    <TdPanelShell title="真心话大冒险设置" onClose={onClose}>
      <button
        type="button"
        role="switch"
        aria-checked={sound}
        aria-label="游戏音效"
        onClick={() => { const v = !sound; setSound(v); setTdSound(v); if (v) SND_REVEAL(); }}
        className={`flex w-full items-center gap-3 rounded-2xl p-3.5 text-left active:scale-[0.98] ${GLASS} ${GLASS_SHADOW}`}
      >
        <span className="min-w-0 flex-1">
          <span className={`block text-[15px] font-bold ${INK}`}>游戏音效</span>
          <span className={`mt-0.5 block text-[11.5px] font-medium ${INK_FAINT}`}>转盘起转 / 停格轻叩 / 答题卡浮现等</span>
        </span>
        <span className={`flex h-[26px] w-[44px] shrink-0 items-center rounded-full p-[3px] transition-colors ${sound ? 'bg-[#e0557f]' : 'bg-[#6d2242]/20'}`}>
          <span className={`h-[20px] w-[20px] rounded-full bg-white shadow transition-transform ${sound ? 'translate-x-[18px]' : ''}`} />
        </span>
      </button>
      <button
        type="button"
        role="switch"
        aria-checked={bgm}
        aria-label="背景音乐"
        onClick={() => { const v = !bgm; setBgm(v); tdBgmFlag.set(v); }}
        className={`mt-2.5 flex w-full items-center gap-3 rounded-2xl p-3.5 text-left active:scale-[0.98] ${GLASS} ${GLASS_SHADOW}`}
      >
        <span className="min-w-0 flex-1">
          <span className={`block text-[15px] font-bold ${INK}`}>背景音乐</span>
          <span className={`mt-0.5 block text-[11.5px] font-medium ${INK_FAINT}`}>俏皮圆舞循环播放，不压游戏音效</span>
        </span>
        <span className={`flex h-[26px] w-[44px] shrink-0 items-center rounded-full p-[3px] transition-colors ${bgm ? 'bg-[#e0557f]' : 'bg-[#6d2242]/20'}`}>
          <span className={`h-[20px] w-[20px] rounded-full bg-white shadow transition-transform ${bgm ? 'translate-x-[18px]' : ''}`} />
        </span>
      </button>
      {/* 玩法说明（设置面板里也放一份速览） */}
      <div className={`mt-4 rounded-2xl p-4 ${GLASS} ${GLASS_SHADOW}`}>
        <div className={`text-[13.5px] font-bold ${INK}`}>玩法速览</div>
        <p className={`mt-1.5 text-[12px] leading-relaxed ${INK_SOFT}`}>
          转盘抽谁答：每人两块（真心话 + 大冒险）间隔铺盘；房里有 AI 时随机请一位当出题人，
          TA 按人设现场升级题目；被抽中者作答或放弃（放弃有小惩罚）；全程流水写房间聊天。
        </p>
      </div>
    </TdPanelShell>
  );
}

// ---------------- 玩法说明面板（三行说清怎么玩） ----------------
function TdHowToPanel({ onClose }: { onClose: () => void }) {
  const rows: Array<{ head: string; body: string }> = [
    {
      head: '一转定两事',
      body: '点转盘「转一转」：转盘同时随机决定「谁被抽中」和「答真心话还是大冒险」——任何人都可以点，答完一轮随时再转下一轮。',
    },
    {
      head: 'AI 出题人',
      body: '房里有 AI 时，每轮随机请一位 AI 当出题人：TA 会按自己的人设现场想一道更走心的题（升级失败就用官方情侣题库）；被抽中的人在答题卡认真作答，AI 被抽中也会按人设作答。',
    },
    {
      head: '聊天里就能玩',
      body: '每一轮的题目、答案和惩罚都会写进房间聊天——右下角就是流水记录；觉得太羞耻可以放弃，但要接受转盘的小惩罚。边聊边玩，谁被抽中全看手气。',
    },
  ];
  return (
    <TdPanelShell title="玩法说明" onClose={onClose}>
      <div className="space-y-2.5">
        {rows.map((r, i) => (
          <div key={r.head} className={`rounded-2xl p-4 ${GLASS} ${GLASS_SHADOW}`}>
            <div className="flex items-center gap-2">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#e0557f] text-[12px] font-black text-white">{i + 1}</span>
              <span className={`text-[14px] font-bold ${INK}`}>{r.head}</span>
            </div>
            <p className={`mt-1.5 text-[12.5px] leading-relaxed ${INK_SOFT}`}>{r.body}</p>
          </div>
        ))}
      </div>
      <div className={`mt-3 rounded-2xl px-4 py-3 text-center text-[11.5px] font-medium ${INK_FAINT} ${GLASS_SOFT}`}>
        情侣双人局是主场景 · 也支持 3~4 人好友局 · 人不够可以邀 AI
      </div>
    </TdPanelShell>
  );
}
