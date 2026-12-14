'use client';

/**
 * 谁是卧底 App（v4.9.70 新建）：联机隐藏身份词游戏——每人一个近似词、按座位轮流一句话
 * 描述、全员投票揪卧底（服务端权威状态机见 /api/online/game 的 uc* handlers）。
 *
 * 架构全盘照抄你画我猜（draw-guess.tsx 母本）：
 * - 房间大厅（建房/邀AI/邀好友/GameMatchOverlay 匹配）+ InviteSheet 全局档案口径
 *   （onlineDisplayName + platformAvatar，v4.9.69 机主令）；
 * - AI 代跑看门狗：轮到我的 AI 描述 → gameUcDescribe（人设全要素 + 自己的词与身份 +
 *   本局之前所有描述 + 房间聊天，挂了回落 canned 池 ×10）；轮到我的 AI 投票 → gameUcVote
 *   （人设 + 所有描述 + 谁投了谁，挂了回落随机投非己存活者）——归属判定同 dg「mine」口径；
 * - 阶段看门狗（ucTimeup 幂等推进）：deal 5s → describe；单人 25s 超时替 TA 记
 *   「（想了一会儿没说出口）」；vote 20s 弃票；reveal 10s 开下一轮/收局；
 * - 退出房闪退抑制（markExited）：先记已退，SSE 回声不再把人拉回房间界面；
 * - 词只下发本人（服务端 redact：uc.wordForMe 只填自己 + 归属我的 AI 那几份），
 *   终局才公开词对全貌 + 全员身份；
 * - 灰白毛玻璃胶囊风（v4.9.68 机主令视觉 token 照抄 dg）；顶栏照 dg 的
 *   fullBleedTop 口径（容器 pt-[54px] + IOSNavBar 自带 pt-[54px]）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  VenetianMask, ChevronLeft, Users, Play, Plus, LogOut, Loader2, RefreshCw, Crown,
  X, Send, SkipForward, KeyRound, Mic, Vote, Bot, Check, RotateCcw,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor, ownerRealName } from '@/lib/ios/contacts-store';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import { platformAvatar, platformName, type GameRoomView, type GameMemberView, type OnlineFriendInfo } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import { useUI } from '@/lib/ios/store';
import { appendLocalGameCard } from '@/lib/games/game-invite';
import { UC_PHASE_SECONDS, ucContainsWord } from '@/lib/games/undercover';
import { gameAiChatReply, gameMemoryWrite, gameUcDescribe, gameUcVote, type GameChatMsg } from '@/lib/games/game-ai';
import { hapticSpin, hapticStone, hapticWin } from '@/lib/games/game-audio';

// ---------------- 视觉令牌（v4.9.68 机主令「灰白色风格，毛玻璃胶囊毛玻璃风格」照抄 dg） ----------------
const GLASS = 'border border-white/70 bg-white/60 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/40 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
const INK_BTN = 'bg-gradient-to-b from-[#4a5057] to-[#23272c] text-white shadow-[0_3px_10px_rgba(35,39,44,0.35)] active:scale-95';
const INK = 'text-[#22262b] dark:text-[#e8eaec]';
const INK_SOFT = 'text-[#5b6167] dark:text-[#a8adb2]';

// ---------------- 音效（本文件极简 WebAudio；照 dg 的 tone 写法） ----------------
let ac: AudioContext | null = null;
let sndOn = (): boolean => true;
function ensureUcAudio(): void {
  try { sndOn = () => window.localStorage.getItem('uc-sound') !== '0'; } catch { /* 忽略 */ }
  if (ac) return;
  try { ac = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)(); } catch { /* 忽略 */ }
}
function tone(freqs: number[], dur: number, gain = 0.08, type: OscillatorType = 'triangle', gap = 0): void {
  if (!ac || !sndOn()) return;
  try {
    const t0 = ac.currentTime;
    freqs.forEach((f, i) => {
      const osc = ac!.createOscillator();
      const g = ac!.createGain();
      osc.type = type;
      osc.frequency.value = f;
      const at = t0 + i * (dur + gap);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(gain, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur * 0.9);
      osc.connect(g); g.connect(ac!.destination);
      osc.start(at); osc.stop(at + dur + 0.05);
    });
  } catch { /* 忽略 */ }
}
const SND_TURN = (): void => tone([523, 784], 0.12, 0.08); // 轮到我描述：叮
const SND_START = (): void => tone([440, 554, 659], 0.13, 0.08); // 开描述/进投票
const SND_OUT = (): void => tone([330, 247], 0.18, 0.07, 'sawtooth'); // 出局：咚
const SND_WIN = (): void => tone([659, 784, 988, 1175], 0.16, 0.1); // 胜利短旋律
const SND_LOSE = (): void => tone([392, 311, 262], 0.2, 0.07); // 惜败

/** AI 描述回落 canned 池（LLM 挂了/超时/产出含词 → 挑一句顶上，描述永远不能丢） */
const UC_CANNED_DESCRIBE = [
  '这个词嘛……跟我很有缘',
  '嗯，让我想想，反正大家都见过的',
  '我天天都能碰到它，都习惯了',
  '这东西一出现，气氛就不一样了',
  '挺常见的，说多了怕你们全猜出来',
  '看到它我就开心，别的先不透露',
  '跟生活息息相关，家家都有它的影子',
  '让我想想……它有时候挺让人头疼的',
  '反正我是离不开它就对了',
  '嘿嘿，这个我说不好，你们自己品',
];

// ---------------- 本地 AI 角色名册（微信联系人里的 char） ----------------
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

/** 头像名字跟随全局档案（v4.9.69 机主令口径，照抄 dg）：查不到回落座位快照 */
function useResolveMember(): (m: GameMemberView) => { name: string; avatar?: string; noText?: boolean } {
  const meProfile = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  return useCallback((m: GameMemberView) => {
    if (m.isMe) return { name: platformName(meProfile, 'wx') || meProfile?.nickname || m.name || '我', avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined };
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      return { name: c ? displayNameOf(c) : m.name, avatar: (c?.avatar ?? '') || m.avatar || undefined, noText: !c && !m.avatar };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    return { name: m.name, avatar: m.avatar || undefined };
  }, [chars, friends, meProfile]);
}

// ---------------- App 壳 ----------------
type Screen = 'home' | 'lobby' | 'room';

export default function UndercoverApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const [panel, setPanel] = useState<'none' | 'rules'>('none');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number } | null>(null);
  const [exitRoomId, setExitRoomId] = useState<string | null>(null);
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);

  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(''), 2000); }, []);

  // 匹配成局 → 关浮层（store 已写 gameRoom）
  useEffect(() => {
    if (matchState && gameRoom?.kind === 'undercover') setMatchState(null);
  }, [gameRoom?.id, gameRoom?.kind, matchState]);

  // 重进自愈：有进行中的谁是卧底房间 → 直接回房（waiting→大厅 / playing→对局）
  // v4.9.70 根修「退出房间后 sync 回声把已散的房拉回终局卡」：ended 房间不自动进——
  // 对齐你画我猜口径（sync 会下发 10 分钟内结束的旧房，这里进 = 退出后界面死灰复燃）
  useEffect(() => {
    if (gameRoom?.kind === 'undercover' && screen === 'home' && gameRoom.id !== exitRoomId) {
      if (gameRoom.status === 'ended') return;
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'room');
    }
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind, exitRoomId, screen]);

  // 收到邀请（灵动岛点卡进 App）→ 自动接受
  useEffect(() => {
    // store 的 gameInvite.gameKind 联合类型是四款旧游戏（store.ts 不动）——运行时
    // 'undercover' 照样流进来，字符串比较放宽收口
    const inv = gameInvite;
    if (inv && (inv.gameKind as string) === 'undercover' && inv.roomId) {
      const roomId = inv.roomId;
      void (async () => {
        try {
          const r = await onlineApi.gameAccept(roomId);
          if (r.room) useOnline.getState().setGameRoom(r.room);
          setScreen(r.room?.status === 'playing' || r.room?.status === 'ended' ? 'room' : 'lobby');
        } catch (e) {
          showToast((e as Error).message);
        } finally {
          useOnline.getState().clearGameInvite();
        }
      })();
    }
  }, [gameInvite, showToast]);

  const kindRoom = gameRoom?.kind === 'undercover' ? gameRoom : null;
  const exitedRoom = exitRoomId != null && kindRoom?.id === exitRoomId;
  const inRoomLobby = (screen === 'lobby' || screen === 'home') && kindRoom && kindRoom.status === 'waiting' && !exitedRoom;
  const inRoomPlaying = screen !== 'home' && kindRoom && (kindRoom.status === 'playing' || kindRoom.status === 'ended') && !exitedRoom;

  const createRoom = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onlineApi.gameCreate('undercover');
      if (r.room) useOnline.getState().setGameRoom(r.room);
      setScreen('lobby');
    } catch (e) { showToast((e as Error).message); } finally { setBusy(false); }
  };

  const matchStranger = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onlineApi.gameMatch('undercover');
      if (r.room) {
        useOnline.getState().setGameRoom(r.room);
        setScreen('room');
      } else {
        setMatchState({ open: true, players: r.players ?? 1, at: Date.now() });
      }
    } catch (e) { showToast((e as Error).message); } finally { setBusy(false); }
  };

  const cancelMatch = async (): Promise<void> => {
    await onlineApi.gameCancelMatch('undercover').catch(() => undefined);
    setMatchState(null);
  };

  useEffect(() => { if (exitRoomId && (!gameRoom || gameRoom.id !== exitRoomId)) setExitRoomId(null); }, [gameRoom?.id, exitRoomId]);

  return (
    <IOSScreen className="bg-gradient-to-b from-[#f7f8fa] via-[#eff1f4] to-[#e3e6ea] dark:from-[#191c1f] dark:via-[#131619] dark:to-[#0d0f12]">
      {/* 主界面（没进房时） */}
      {screen === 'home' && (!kindRoom || kindRoom.status === 'ended' || exitedRoom) && (
        <UcHome busy={busy} onCreate={() => void createRoom()} onMatch={() => void matchStranger()} onRules={() => setPanel('rules')} />
      )}
      {/* 覆盖面板：玩法说明 */}
      {panel === 'rules' && <RulesPanel onClose={() => setPanel('none')} />}
      {/* 房间大厅 */}
      {inRoomLobby && kindRoom && (
        <RoomLobby room={kindRoom} onToast={showToast} onLeave={() => setScreen('home')} markExited={(id: string) => setExitRoomId(id)} onRules={() => setPanel('rules')} />
      )}
      {/* 对局（ended 也留在这屏：终局卡在 RoomGame 里） */}
      {inRoomPlaying && kindRoom && <RoomGame room={kindRoom} onToast={showToast} onExit={() => setScreen('home')} onRules={() => setPanel('rules')} />}
      {/* 匹配浮层 */}
      {matchState?.open && (
        <GameMatchOverlay
          gameName="谁是卧底"
          players={matchState.players}
          startedAt={matchState.at}
          myAvatar={me ? platformAvatar(me, 'wx') || me.avatar || undefined : undefined}
          myName={me ? platformName(me, 'wx') || me.nickname || undefined : undefined}
          onCancel={() => void cancelMatch()}
        />
      )}
      {/* 吐司 */}
      {toast && (
        <div className="pointer-events-none absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-[#22262b]/90 px-4 py-2 text-[12.5px] font-semibold text-white shadow-lg backdrop-blur" style={{ animation: 'ucPopIn .18s ease-out both' }}>
          {toast}
        </div>
      )}
      <style>{`
        @keyframes ucPopIn { from { opacity: 0; transform: scale(.9); } to { opacity: 1; transform: scale(1); } }
        @keyframes ucPulse { 0%,100% { opacity: 1; } 50% { opacity: .45; } }
        @keyframes ucFloat { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }
      `}</style>
    </IOSScreen>
  );
}

// ---------------- 主界面（v4.9.69 紧凑自绘头口径：pt-[54px] + 标题副标一行，内容 my-auto 居中） ----------------
function UcHome({ busy, onCreate, onMatch, onRules }: { busy: boolean; onCreate: () => void; onMatch: () => void; onRules: () => void }) {
  const backHome = useCallback((): void => { useUI.getState().closeApp(); }, []);
  return (
    <div className="flex h-full flex-col">
      {/* 紧凑头：标题（点按回主屏）+ 副标 | 右上角「玩法」胶囊 */}
      <div className="relative flex shrink-0 items-end justify-between px-6 pb-2.5 pt-[54px]">
        <button type="button" onClick={backHome} aria-label="谁是卧底，点按返回主界面" className="flex items-center gap-1 text-left active:opacity-60">
          <ChevronLeft className="h-6 w-6 shrink-0 text-[#3a3f45]/70" strokeWidth={2.5} />
          <span className="flex flex-col">
            <span className="text-[27px] font-black tracking-wide text-[#22262b] dark:text-[#e8eaec]">谁是卧底</span>
            <span className="mt-0.5 text-[11.5px] font-medium text-[#5b6167] dark:text-[#a8adb2]">每人一词 · 卧底不同 · 描述互猜</span>
          </span>
        </button>
        <button type="button" onClick={onRules} className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-[11.5px] font-semibold ${INK} ${GLASS}`}>
          <KeyRound className="h-3.5 w-3.5 text-[#3a3f45]" /> 玩法
        </button>
      </div>
      <div className="thin-scrollbar relative flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-3">
        <div className="my-auto flex w-full flex-col items-center gap-3.5">
          {/* ① hero：面具 + 问号（毛玻璃卡） */}
          <div className={`relative grid h-[110px] w-[110px] place-items-center rounded-[32px] shadow-[0_12px_32px_rgba(60,66,74,0.17)] ${GLASS}`}>
            <VenetianMask className="h-12 w-12 text-[#3a3f45]" strokeWidth={1.8} style={{ animation: 'ucFloat 2.6s ease-in-out infinite' }} />
            <span className="absolute left-[16px] top-[14px] text-[15px] font-black text-[#8a9097]" style={{ animation: 'ucFloat 2.2s ease-in-out infinite' }}>？</span>
            <span className="absolute right-[15px] bottom-[16px] text-[13px] font-black text-[#b3b8bd]" style={{ animation: 'ucFloat 2.9s ease-in-out infinite' }}>?</span>
          </div>
          {/* ② 双入口 */}
          <div className="flex w-full flex-col items-center gap-2">
            <button type="button" disabled={busy} onClick={onCreate} className={`flex w-full max-w-[310px] items-center justify-center gap-2 rounded-full py-3 text-[14.5px] font-bold disabled:opacity-50 ${INK_BTN}`}>
              {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Users className="h-4.5 w-4.5" />} 多人房间 · 邀好友和 AI
            </button>
            <button type="button" disabled={busy} onClick={onMatch} className={`flex w-full max-w-[310px] items-center justify-center gap-2 rounded-full py-2.5 text-[14px] font-bold text-[#3b4046] disabled:opacity-50 dark:text-[#d7dbdf] ${GLASS}`}>
              <RefreshCw className="h-4.5 w-4.5" /> 快速匹配（AI 自动补位）
            </button>
          </div>
          {/* ③ 特性三胶囊 */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${INK} ${GLASS}`}><Mic className="h-3 w-3 text-[#3a3f45]" />按座位轮流描述</span>
            <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${INK} ${GLASS}`}><Bot className="h-3 w-3 text-[#3a3f45]" />AI 人设互投</span>
            <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${INK} ${GLASS}`}><Vote className="h-3 w-3 text-[#3a3f45]" />3 轮内揪出卧底</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------- 玩法面板（四步折叠进右上角「玩法」胶囊） ----------------
function RulesPanel({ onClose }: { onClose: () => void }) {
  const [sound, setSound] = useState(() => (typeof window === 'undefined' ? true : window.localStorage.getItem('uc-sound') !== '0'));
  useEffect(() => { ensureUcAudio(); }, []);
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-white/70 backdrop-blur-2xl dark:bg-[#101214]/80" style={{ animation: 'ucPopIn .18s ease-out both' }}>
      <IOSNavBar title="玩法 · 谁是卧底" left={<button type="button" onClick={onClose} className="flex items-center gap-0.5 text-[13px] font-semibold text-[#3b4046] dark:text-[#d7dbdf]"><ChevronLeft className="h-4 w-4" />返回</button>} large={false} transparent />
      <div className="thin-scrollbar flex-1 overflow-y-auto px-5 pb-8 pt-1">
        <div className={`rounded-3xl p-4 ${GLASS}`}>
          <button type="button" onClick={() => { setSound(!sound); try { window.localStorage.setItem('uc-sound', sound ? '0' : '1'); } catch { /* 忽略 */ } }} className="flex w-full items-center justify-between py-2.5">
            <span className="flex flex-col items-start">
              <span className={`text-[14px] font-semibold ${INK}`}>音效</span>
              <span className="text-[11px] text-[#5b6167]/80 dark:text-[#a8adb2]/80">轮到你描述 / 出局 / 胜负提示音</span>
            </span>
            <span className={`relative rounded-full transition-colors ${sound ? 'bg-[#3a3f45]' : 'bg-gray-300 dark:bg-white/20'}`} style={{ height: 26, width: 44 }}>
              <span className={`absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-all ${sound ? 'left-[21px]' : 'left-[3px]'}`} />
            </span>
          </button>
        </div>
        <div className={`mt-4 rounded-3xl p-4 text-[12.5px] leading-relaxed ${INK} ${GLASS}`}>
          <div className="mb-2 flex items-center gap-1.5 text-[14px] font-bold"><KeyRound className="h-4 w-4 text-[#3a3f45]" />玩法四步</div>
          <p className={INK_SOFT}>① 开局每人拿到一个词——其中有 1 个人的词和大家不一样，TA 就是卧底（7 人以上会有 2 个卧底）。词只有你自己看得到。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>② 按座位顺序轮流用一句话描述自己的词（每人 25 秒，不能说出词本身，可以说「过」）。仔细听：谁的描述最不对劲？</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>③ 全员投票（每人 1 票，不能投自己）：得票最多的出局——平票或都弃票则没人出局。谁投了谁全员可见。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>④ 出局者揭晓身份：是卧底 → 平民阵营赢（存活平民各 +3）；不是 → 继续下一轮。3 轮没揪出来 → 卧底赢（每个卧底 +5）。</p>
          <p className={`mt-2 text-[11px] ${INK_SOFT}`}>AI 同桌会按各自人设发言描述、互相投票；房主退出 = 房间解散，中途退出按出局处理。</p>
        </div>
      </div>
    </div>
  );
}

// ---------------- 房间大厅（人数不限 · 座位网格自动换行 · 房主 Crown 徽） ----------------
function RoomLobby({ room, onToast, onLeave, markExited, onRules }: {
  room: GameRoomView; onToast: (m: string) => void; onLeave: () => void;
  markExited: (roomId: string) => void; onRules: () => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const friends = useOnline((s) => s.friends);
  const resolveMember = useResolveMember();
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'none' | 'invite'>('none');
  const iAmHost = room.hostUserId === myUserId;
  const seatMembers = [...room.members].sort((a, b) => a.seat - b.seat);

  const leave = async (): Promise<void> => {
    markExited(room.id);
    try { await onlineApi.gameLeave(room.id); } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
    onLeave();
  };

  const start = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onlineApi.gameStart(room.id);
      if (r.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) { onToast((e as Error).message); } finally { setBusy(false); }
  };

  /** 邀 AI 上桌：我发邀请卡 → 服务端入座 → AI 回「同意卡」（微信聊天三步流） */
  const addAi = async (c: ContactRecord): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const meProfile = useOnline.getState().me;
      const myName = meProfile ? (platformName(meProfile, 'wx') || meProfile.nickname || '我') : '我';
      appendLocalGameCard('wx', c.id, {
        gameKind: 'undercover', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
        contactId: c.id, fromName: myName, mine: true, cardType: 'invite', toName: displayNameOf(c),
        note: '一起玩谁是卧底？每人一个词描述互猜，看看谁先露馅~',
      });
      const r = await onlineApi.gameAddAi(room.id, {
        name: displayNameOf(c), avatar: c.avatar ?? '', localCharId: c.id,
        persona: c.persona, background: c.background, expressStyle: c.expressStyle,
        customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
        occupation: c.occupation, region: c.region, nickname: c.nickname,
      });
      if (r.room) useOnline.getState().setGameRoom(r.room);
      appendLocalGameCard('wx', c.id, {
        gameKind: 'undercover', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
        contactId: c.id, fromName: displayNameOf(c), fromAvatar: c.avatar ?? '',
        cardType: 'agree', toName: myName, note: '收到！词都发好了就等你，快点开局吧~',
      });
      onToast(`${displayNameOf(c)} 进房间了`);
    } catch (e) { onToast((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="flex h-full flex-col pt-[54px]">
      <IOSNavBar
        title="谁是卧底房间"
        large={false}
        transparent
        left={<button type="button" onClick={() => void leave()} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-semibold text-[#3b4046] dark:text-[#d7dbdf]"><LogOut className="h-3.5 w-3.5" />退出</button>}
        right={(
          <button type="button" onClick={onRules} className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${INK} ${GLASS}`}>
            <KeyRound className="h-3 w-3 text-[#3a3f45]" />玩法
          </button>
        )}
      />
      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-5 pb-6">
        {/* 房间号胶囊（人数不限，不展示上限） */}
        <div className={`mx-auto mb-4 flex w-max items-center gap-2 rounded-full px-4 py-1.5 text-[12px] font-semibold ${INK} ${GLASS}`}>
          房间 {room.id.slice(-6).toUpperCase()} · {seatMembers.length} 人
        </div>
        {/* 座位（毛玻璃圆卡 · 自动换行 · 人数不限）+ 房主邀请位 */}
        <div className="grid grid-cols-3 gap-2.5">
          {seatMembers.map((m) => {
            const r = resolveMember(m);
            return (
              <div key={m.id} className={`flex flex-col items-center gap-1.5 rounded-3xl py-3.5 ${GLASS}`}>
                <span className="relative">
                  <AvatarImg src={r.avatar} name={r.name} size={50} shape="circle" noText={r.noText} />
                  {room.hostUserId === m.userId && m.kind === 'user' && (
                    <span className="absolute -right-1 -top-1 grid h-[18px] w-[18px] place-items-center rounded-full bg-[#f0b429] text-white shadow ring-2 ring-white"><Crown className="h-2.5 w-2.5" /></span>
                  )}
                </span>
                <span className={`flex max-w-[76px] items-center gap-1 truncate text-[12px] font-bold ${INK}`}>{r.name}</span>
              </div>
            );
          })}
          {iAmHost && (
            <button type="button" onClick={() => setSheet('invite')} className="flex flex-col items-center gap-1.5 rounded-3xl py-3.5 transition-transform active:scale-95" style={{ border: '1.5px dashed rgba(58,63,69,0.4)' }}>
              <span className="grid h-[50px] w-[50px] place-items-center rounded-full bg-[#3a3f45]/8">
                <Plus className="h-5 w-5 text-[#3a3f45]/70" />
              </span>
              <span className="text-[10.5px] font-medium text-[#5b6167]">邀好友 / AI</span>
            </button>
          )}
        </div>
        {/* 房主操作区 */}
        <div className="mt-5 flex flex-col gap-2.5">
          {iAmHost ? (
            <button type="button" disabled={busy || seatMembers.length < 3} onClick={() => void start()} className={`flex items-center justify-center gap-2 rounded-full py-3 text-[15px] font-bold disabled:opacity-50 ${INK_BTN}`}>
              {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Play className="h-4.5 w-4.5" />}
              开局{seatMembers.length < 3 ? '（至少 3 人）' : ''}
            </button>
          ) : (
            <div className={`flex items-center justify-center gap-2 rounded-full py-3 text-[13.5px] font-semibold ${INK} ${GLASS}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-[#3a3f45]" style={{ animation: 'ucPulse 1s ease-in-out infinite' }} /> 等房主开局…
            </div>
          )}
          <p className={`text-center text-[11px] ${INK_SOFT}`}>3 人开局 · 词随机发 · 按座位描述 · 3 轮内揪出卧底</p>
        </div>
      </div>
      {/* 邀请底部弹层 */}
      {sheet === 'invite' && (
        <InviteSheet room={room} onClose={() => setSheet('none')} onToast={onToast} onAddAi={(c) => void addAi(c)} friends={friends} busy={busy} />
      )}
    </div>
  );
}

function InviteSheet({ room, onClose, onToast, onAddAi, friends, busy }: {
  room: GameRoomView; onClose: () => void; onToast: (m: string) => void; onAddAi: (c: ContactRecord) => void;
  friends: OnlineFriendInfo[]; busy: boolean;
}) {
  const chars = useRosterChars();
  return (
    <div className="absolute inset-0 z-50 flex items-end bg-[#1a1d20]/35" onClick={onClose}>
      <div
        className="max-h-[75%] w-full overflow-hidden rounded-t-3xl bg-white/95 backdrop-blur-2xl dark:bg-[#14171a]/95"
        onClick={(e) => e.stopPropagation()}
        style={{ animation: 'ucPopIn .18s ease-out both' }}
      >
        <div className="flex items-center justify-between px-5 pb-1 pt-3.5">
          <span className={`text-[15px] font-bold ${INK}`}>邀请好友</span>
          <button type="button" aria-label="关闭" onClick={onClose} className="rounded-full bg-black/5 p-1.5 dark:bg-white/10"><X className="h-4 w-4 text-[#5b6167]" /></button>
        </div>
        <div className="thin-scrollbar max-h-[calc(75vh-64px)] overflow-y-auto px-4 pb-6 pt-1">
          {friends.length === 0 && <p className="py-3 text-center text-[12px] text-[#5b6167]">还没有联机好友——加个好友再来邀请</p>}
          {friends.map((f) => {
            // v4.9.69 机主令「邀请联机好友头像名字跟随全局」：全走全局档案（微信槽位 + 备注名）
            const gName = onlineDisplayName(f, 'wx');
            const gAvatar = platformAvatar(f, 'wx') || f.avatar || undefined;
            return (
              <button
                key={f.userId}
                type="button"
                disabled={busy}
                onClick={() => { void onlineApi.gameInvite(room.id, f.userId).then(() => onToast('邀请已送达')).catch((e: Error) => onToast(e.message)); }}
                className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 active:bg-black/5 disabled:opacity-50 dark:active:bg-white/5"
              >
                <AvatarImg src={gAvatar} name={gName} size={42} shape="circle" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold text-[#22262b] dark:text-[#e8eaec]">{gName}</div>
                  <div className="text-[11px] text-[#5b6167]">{f.online ? '在线' : '离线（会收到推送）'}</div>
                </div>
                <span className={`rounded-full px-3.5 py-1 text-[12px] font-bold ${INK_BTN}`}>邀请</span>
              </button>
            );
          })}
          <div className={`mt-3 px-2 pb-1 text-[12px] font-bold ${INK}`}>AI 好友</div>
          {chars.length === 0 && <p className="py-2 text-center text-[12px] text-[#5b6167]">微信里还没有 AI 角色——去联系人里创建一个吧</p>}
          {chars.map((c) => (
            <button key={c.id} type="button" disabled={busy} onClick={() => onAddAi(c)} className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 active:bg-black/5 disabled:opacity-50 dark:active:bg-white/5">
              <AvatarImg src={c.avatar ?? undefined} name={displayNameOf(c)} size={42} shape="circle" noText={!c.avatar} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-[#22262b] dark:text-[#e8eaec]">{displayNameOf(c)}</div>
                <div className="truncate text-[11px] text-[#5b6167]">{c.persona?.slice(0, 30) ?? ''}</div>
              </div>
              <span className={`rounded-full px-3.5 py-1 text-[12px] font-bold ${INK_BTN}`}>邀请</span>
            </button>
          ))}
          <div className="h-2" />
        </div>
      </div>
    </div>
  );
}

// ---------------- 对局（词胶囊 + 阶段胶囊 + 描述流 + 投票/揭晓/终局 + 玩家条 + 聊天） ----------------
function RoomGame({ room, onToast, onExit, onRules }: { room: GameRoomView; onToast: (m: string) => void; onExit: () => void; onRules: () => void }) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const resolveMember = useResolveMember();
  const uc = room.uc;
  const members = useMemo(() => [...room.members].sort((a, b) => a.seat - b.seat), [room.members]);
  const myMember = members.find((m) => m.isMe) ?? null;
  const myAi = members.filter((m) => m.kind === 'ai' && m.mine);
  const convKey = `k:${room.id}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];

  const phase = uc?.phase ?? 'deal';
  const round = uc?.round ?? 1;
  const outRowIds = uc?.outRowIds ?? [];
  const isOut = (id: string): boolean => outRowIds.includes(id);
  const alive = members.filter((m) => !isOut(m.id));
  const speaker = uc?.speakerRowId ? members.find((m) => m.id === uc.speakerRowId) ?? null : null;
  const myTurn = !!speaker && !!myMember && speaker.id === myMember.id && phase === 'describe';
  const myVote = myMember ? uc?.votes?.[myMember.id] : undefined;
  const canVote = room.status === 'playing' && phase === 'vote' && !!myMember && !isOut(myMember.id) && !myVote;
  const deltas = (room.resultJson as { deltas?: Record<string, number> }).deltas ?? {};
  const over = phase === 'over' || room.status === 'ended';

  const [busy, setBusy] = useState(false);
  const [descInput, setDescInput] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [nowTick, setNowTick] = useState(Date.now());

  // 当前阶段剩余秒（500ms 心跳，照 dg）
  const limit = UC_PHASE_SECONDS[phase] ?? 60;
  const leftSec = uc ? Math.max(0, limit - Math.floor((nowTick - uc.phaseAt) / 1000)) : 0;
  useEffect(() => {
    const iv = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => window.clearInterval(iv);
  }, []);

  useEffect(() => { ensureUcAudio(); }, []);

  // 离开（先把对局记忆写进 AI 的记忆库，再退房——照 dg 口径）
  const leave = useCallback(async (): Promise<void> => {
    const others = members.filter((m) => !m.isMe).map((m) => resolveMember(m).name).join('、');
    const summary = uc?.winner
      ? `和${others}一起玩了谁是卧底，打完${round}轮，${uc.winner === 'civilians' ? '卧底被揪了出来，平民阵营赢' : '卧底撑到了最后，卧底赢'}`
      : `和${others}一起开了谁是卧底房间`;
    const owner = await ownerRealName().catch(() => '');
    for (const a of myAi) {
      if (!a.localCharId && !a.snapshot) continue;
      gameMemoryWrite({ id: a.id, name: a.name, localCharId: a.localCharId, snapshot: a.snapshot }, { gameName: '谁是卧底', ownerName: owner, summary, roomId: room.id });
    }
    try { await onlineApi.gameLeave(room.id); } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
    onExit();
  }, [room.id, members, myAi, resolveMember, onExit, uc?.winner, round]);

  /** 行动统一出口：响应带回最新房态直接覆盖 store（不等 SSE）——照 dg */
  const act = useCallback(async (fn: () => Promise<Record<string, unknown>>): Promise<Record<string, unknown> | null> => {
    try {
      const r = await fn();
      const fresh = (r as { room?: GameRoomView }).room;
      if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
      return r;
    } catch (e) {
      onToast((e as Error).message);
      return null;
    }
  }, [room.id, onToast]);

  /** 名字速查（描述流水/投票行渲染用） */
  const nameOf = useCallback((rowId: string): string => {
    const m = members.find((x) => x.id === rowId);
    return m ? resolveMember(m).name : '？';
  }, [members, resolveMember]);

  // 阶段翻转音效/触感（照 dg 的 lastPhaseSeqRef 模式）
  const lastSeqRef = useRef('');
  useEffect(() => {
    if (!uc) return;
    const key = `${room.seed}:${uc.turnSeq}`;
    if (lastSeqRef.current === key) return;
    lastSeqRef.current = key;
    if (phase === 'describe') { SND_START(); if (myTurn) { SND_TURN(); hapticSpin(); } }
    if (phase === 'vote') { SND_START(); }
    if (phase === 'reveal') { if (uc.revealOutRowId) { SND_OUT(); hapticStone(); } }
    if (phase === 'over') { if (uc.winner === 'civilians') SND_WIN(); else SND_LOSE(); hapticWin(); }
  }, [uc, phase, myTurn, room.seed]);

  // ---------- AI 代跑调度器（照 dg 的 scheduleAi：同 key 去重、新 key 顶换旧 timer） ----------
  const aiPendingRef = useRef<Map<string, { key: string; timer: number }>>(new Map());
  const scheduleAi = (id: string, key: string, delay: number, fn: () => void): void => {
    const pend = aiPendingRef.current.get(id);
    if (pend) { if (pend.key === key) return; window.clearTimeout(pend.timer); }
    const timer = window.setTimeout(() => {
      aiPendingRef.current.delete(id);
      fn();
    }, delay);
    aiPendingRef.current.set(id, { key, timer });
  };
  useEffect(() => () => { for (const v of aiPendingRef.current.values()) window.clearTimeout(v.timer); }, []);

  /** AI 描述上交（LLM 首选 → canned 兜底 → 服务端再拒就换 canned 重试一次 → 实在不行「过」） */
  const postAiDescribe = useCallback(async (ai: GameMemberView, line: string): Promise<boolean> => {
    try {
      const r = await onlineApi.gameUcDescribe(room.id, ai.id, line);
      const fresh = (r as { room?: GameRoomView }).room;
      if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
      return true;
    } catch { return false; }
  }, [room.id]);

  // ① AI 描述看门狗：describe 阶段当前行动者是我的 AI → 人设 LLM 出一句（含词自查+回落 canned）
  const aiDescBusyRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (phase !== 'describe' || room.status !== 'playing' || !uc) return;
    const sp = speaker;
    if (!sp || sp.kind !== 'ai' || !sp.mine || !(sp.localCharId || sp.snapshot)) return;
    const key = `${room.seed}:${uc.turnSeq}`;
    scheduleAi(sp.id, `ucdesc-${key}`, 1400 + Math.random() * 1800, () => {
      if (aiDescBusyRef.current.has(sp.id)) return;
      aiDescBusyRef.current.add(sp.id);
      void (async () => {
        try {
          const z = useOnline.getState().gameRoom;
          if (!z || z.id !== room.id || z.uc?.phase !== 'describe' || z.uc.speakerRowId !== sp.id) return;
          const word = z.uc.myAiWords[sp.id] ?? '';
          const role = z.uc.myAiRoles[sp.id] ?? 'normal';
          const owner = await ownerRealName().catch(() => '');
          const roster = members.map((m) => resolveMember(m).name).join('、');
          const descLines = (z.uc.descriptions ?? []).map((d) => `${nameOf(d.rowId)}：${d.text}`);
          const chatLines = (useOnline.getState().msgs[convKey] ?? [])
            .filter((mm) => mm.kind !== 'system')
            .slice(-6)
            .map((mm) => `${mm.senderName}：${mm.content}`)
            .join('\n');
          let line = await gameUcDescribe(
            { id: sp.id, name: sp.name, localCharId: sp.localCharId, snapshot: sp.snapshot },
            { word, role, round: z.uc.round, descriptions: descLines, roster, chat: chatLines, ownerName: owner },
          );
          if (!line || (word && ucContainsWord(line, word))) {
            line = UC_CANNED_DESCRIBE[Math.floor(Math.random() * UC_CANNED_DESCRIBE.length)];
          }
          let ok = await postAiDescribe(sp, line);
          if (!ok) {
            // 服务端拒了（极小概率 LLM 产出撞词）→ 换 canned 再试一次，再不行替 TA 过
            const fallback = UC_CANNED_DESCRIBE[Math.floor(Math.random() * UC_CANNED_DESCRIBE.length)];
            ok = await postAiDescribe(sp, fallback);
            if (!ok) await onlineApi.gameUcDescribe(room.id, sp.id, '', true).catch(() => undefined);
          }
        } finally {
          aiDescBusyRef.current.delete(sp.id);
        }
      })();
    });
  }, [phase, uc?.turnSeq, speaker?.id, room.status, room.seed, room.id, members, resolveMember, nameOf, postAiDescribe, convKey]);

  // ② AI 投票看门狗：vote 阶段我的 AI 还没投 → 人设 LLM 选目标（挂了随机投非己存活者）
  useEffect(() => {
    if (phase !== 'vote' || room.status !== 'playing' || !uc) return;
    for (const a of myAi) {
      if (isOut(a.id) || uc.votes[a.id] || !(a.localCharId || a.snapshot)) continue;
      const key = `${room.seed}:${uc.round}:${a.id}`;
      scheduleAi(a.id, `ucvote-${key}`, 2200 + Math.random() * 5200, () => {
        void (async () => {
          const z = useOnline.getState().gameRoom;
          if (!z || z.id !== room.id || z.uc?.phase !== 'vote' || z.uc.votes[a.id]) return;
          const zOut = new Set(z.uc.outRowIds);
          const zAlive = z.members.filter((m) => !zOut.has(m.id));
          const candidates = zAlive
            .filter((m) => m.id !== a.id)
            .map((m) => ({ rowId: m.id, name: resolveMember(m).name }));
          if (candidates.length === 0) return;
          const role = z.uc.myAiRoles[a.id] ?? 'normal';
          const owner = await ownerRealName().catch(() => '');
          const descLines = (z.uc.descriptions ?? []).map((d) => `${nameOf(d.rowId)}：${d.text}`);
          const voteLines = Object.entries(z.uc.votes).map(([from, to]) => `${nameOf(from)} 投给了 ${nameOf(to)}`);
          const target = await gameUcVote(
            { id: a.id, name: a.name, localCharId: a.localCharId, snapshot: a.snapshot },
            { role, round: z.uc.round, descriptions: descLines, votes: voteLines, candidates, ownerName: owner },
          );
          const finalTarget = target || candidates[Math.floor(Math.random() * candidates.length)].rowId;
          const r = await onlineApi.gameUcVote(room.id, a.id, finalTarget).catch(() => null);
          if (r) {
            const fresh = (r as { room?: GameRoomView }).room;
            if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
          }
        })();
      });
    }
  }, [phase, uc?.turnSeq, room.status, room.seed, room.id, myAi, myUserId, resolveMember, nameOf]);

  // ③ 阶段看门狗（谁都能兜底，照 dg 的时序对齐：服务端认 ≥ limit-1.5s，客户端 limit-1.2s 开火；
  //    被拒 → 清守卫键下一跳重试，绝不卡死）
  const timeupGuardRef = useRef('');
  useEffect(() => {
    if (!uc || room.status !== 'playing' || phase === 'over') return;
    const elapsed = nowTick - uc.phaseAt;
    if (elapsed < (UC_PHASE_SECONDS[phase] - 1.2) * 1000) return;
    const key = `${room.seed}:${uc.turnSeq}`;
    if (timeupGuardRef.current === key) return;
    timeupGuardRef.current = key;
    void onlineApi.gameUcTimeup(room.id).then((r) => {
      const rr = r as { error?: string; room?: GameRoomView };
      if (rr.error && !rr.room) {
        timeupGuardRef.current = ''; // 被服务端拒绝（还没到点）→ 下一跳重试
        return;
      }
      const fresh = rr.room;
      if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
    }).catch(() => { timeupGuardRef.current = ''; });
  }, [nowTick, uc, phase, room.id, room.seed, room.status]);

  // ④ AI 房内聊天（最后一条是真人 → 按人设回；喂阶段/出局/描述近况，绝不喂词——说漏嘴会坏局）
  const chatLast = msgs[msgs.length - 1];
  const buildAiCtx = useCallback((sp: GameMemberView): { roster: string; history: GameChatMsg[]; gameContext: string } => {
    const roster = members.map((m) => resolveMember(m).name).join('、');
    const history: GameChatMsg[] = msgs.slice(-20).map((m) => ({
      name: m.senderName, text: m.content,
      from: m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system',
    }));
    const parts: string[] = [];
    if (uc) {
      const phaseText = phase === 'deal' ? '词刚发到手上'
        : phase === 'describe' ? '按座位轮流一句话描述中（描述不能说出词本身）'
        : phase === 'vote' ? '全员投票揪卧底中'
        : phase === 'reveal' ? '出局揭晓'
        : '本局已结束';
      parts.push(`第${round}轮，当前阶段：${phaseText}`);
      if (outRowIds.length > 0) parts.push(`已出局：${outRowIds.map((id) => nameOf(id)).join('、')}`);
      const recent = (uc.descriptions ?? []).slice(-4).map((d) => `${nameOf(d.rowId)}：${d.text}`);
      if (recent.length > 0) parts.push(`最近的描述：${recent.join('；')}`);
      parts.push('你在聊天里可以互相试探，但绝不能说出或暗示自己拿到的词');
      if (sp.kind === 'ai') parts.push('只代表你自己说话');
    }
    return { roster, history, gameContext: parts.join('；') };
  }, [members, msgs, uc, phase, round, outRowIds, nameOf, resolveMember]);

  const sendAiSegments = useCallback(async (sp: GameMemberView, segs: string[]): Promise<void> => {
    for (let i = 0; i < segs.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 500 + Math.random() * 500));
      const seg = segs[i].replace(new RegExp(`^${sp.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:：]\\s*`), '').trim();
      if (!seg) continue;
      try {
        const r = await onlineApi.gameChatSendAi(room.id, sp.id, 'text', seg);
        useOnline.getState().appendMsg(r.message);
      } catch { /* 发送失败静默 */ }
    }
  }, [room.id]);

  useEffect(() => {
    if (!chatLast || chatLast.senderKind !== 'user') return;
    const pool = myAi.filter((a) => (a.localCharId || a.snapshot) && !isOut(a.id));
    if (pool.length === 0) return;
    const mentioned = pool.filter((a) => chatLast.content.includes(`@${resolveMember(a).name}`));
    const speakers = mentioned.length > 0 ? mentioned.slice(0, 1) : (Math.random() < 0.6 ? [pool[Math.floor(Math.random() * pool.length)]] : []);
    for (const sp of speakers) {
      void (async () => {
        await new Promise((r) => setTimeout(r, 1000 + Math.random() * 1500));
        const { roster, history, gameContext } = buildAiCtx(sp);
        const segs = await gameAiChatReply(
          { id: sp.id, name: sp.name, localCharId: sp.localCharId, snapshot: sp.snapshot },
          { gameName: '谁是卧底', gameContext, history, trigger: { name: chatLast.senderName, text: chatLast.content, from: 'user' }, roster },
        );
        await sendAiSegments(sp, segs);
      })();
    }
  }, [chatLast?.id]);

  // ---------- 真人交互 ----------
  const submitDescribe = (passed = false): void => {
    const text = descInput.trim();
    if (!myTurn || busy || (!passed && !text) || !myMember) return;
    setDescInput('');
    setBusy(true);
    void act(() => onlineApi.gameUcDescribe(room.id, myMember.id, text, passed)).then(() => setBusy(false));
  };

  const castVote = (targetId: string): void => {
    if (!canVote || busy || !myMember) return;
    setBusy(true);
    void act(() => onlineApi.gameUcVote(room.id, myMember.id, targetId)).then(() => setBusy(false));
  };

  const nextRound = (): void => {
    if (busy) return;
    setBusy(true);
    void act(() => onlineApi.gameUcNext(room.id)).then(() => setBusy(false));
  };

  const restart = (): void => {
    if (busy) return;
    setBusy(true);
    void act(() => onlineApi.gameRestart(room.id)).then(() => setBusy(false));
  };

  const submitChat = (): void => {
    const text = chatInput.trim();
    if (!text || !myMember) return;
    setChatInput('');
    void onlineApi.gameChatSend(room.id, 'text', text)
      .then((r) => { useOnline.getState().appendMsg(r.message); })
      .catch((e: Error) => onToast(e.message));
  };

  // ---------- 渲染 ----------
  const phaseTitle = phase === 'deal' ? '发词' : phase === 'describe' ? '描述' : phase === 'vote' ? '投票' : phase === 'reveal' ? '揭晓' : '终局';
  const descList = (uc?.descriptions ?? []).slice(-40);
  const voteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const to of Object.values(uc?.votes ?? {})) {
      if (!to) continue;
      counts.set(to, (counts.get(to) ?? 0) + 1);
    }
    return counts;
  }, [uc?.votes]);
  // 聊天锁 3 条高度内（系统消息也进聊天流：出局/平票/谁投谁都在这里播报）
  const chatMsgs = msgs.slice(-3);

  return (
    <div className="flex h-full flex-col pt-[54px]">
      {/* 顶栏：退出 + 房间号在标题里 | 右上角 玩法 胶囊 */}
      <IOSNavBar
        title={`谁是卧底 · 第${round}轮`}
        large={false}
        transparent
        left={<button type="button" onClick={() => void leave()} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-semibold text-[#3b4046] dark:text-[#d7dbdf]"><LogOut className="h-3.5 w-3.5" />退出房间</button>}
        right={(
          <div className="flex items-center gap-1.5">
            <span className="rounded-full bg-[#23272c]/8 px-2 py-1 text-[10.5px] font-bold text-[#3b4046] dark:bg-white/15 dark:text-[#d7dbdf]">{phaseTitle}</span>
            <button type="button" onClick={onRules} className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${INK} ${GLASS}`}>
              <KeyRound className="h-3 w-3 text-[#3a3f45]" />玩法
            </button>
          </div>
        )}
      />
      {/* 我的词胶囊行：灰白胶囊大字 + 身份暗线（对局中只给我看） */}
      {!over && uc?.wordForMe && (
        <div className="mx-3 flex shrink-0 items-center justify-between gap-2 pt-1">
          <span className={`flex min-w-0 items-center gap-1.5 truncate rounded-full px-3.5 py-1.5 text-[14.5px] font-black shadow ${GLASS} ${INK}`}>
            <VenetianMask className="h-4 w-4 shrink-0 text-[#3a3f45]" />
            <span className="truncate">你的词：{uc.wordForMe}</span>
            <span className={`shrink-0 rounded-full px-2 py-[1px] text-[10px] font-bold ${uc.myRole === 'undercover' ? 'bg-[#e5484d]/12 text-[#b3363a] dark:bg-[#e5484d]/20 dark:text-[#f3a2a4]' : 'bg-[#3a3f45]/10 text-[#3b4046] dark:bg-white/15 dark:text-[#d7dbdf]'}`}>
              {uc.myRole === 'undercover' ? '你是卧底' : '你是平民'}
            </span>
          </span>
          <span className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-black tabular-nums shadow ${leftSec <= 5 ? 'bg-[#e5484d] text-white' : 'bg-[#f0b429]/95 text-[#3a2b00]'}`}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ animation: 'ucPulse 1s ease-in-out infinite', background: leftSec <= 5 ? '#fff' : '#3a2b00' }} />{leftSec}s
          </span>
        </div>
      )}
      {/* 阶段提示胶囊 */}
      {!over && (
        <div className="mx-3 mt-1 flex shrink-0 items-center gap-1.5">
          <span className={`flex min-w-0 flex-1 items-center gap-1.5 truncate rounded-full px-3 py-1 text-[11.5px] font-semibold ${GLASS_SOFT} ${INK}`}>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#3a3f45]" style={{ animation: 'ucPulse 1s ease-in-out infinite' }} />
            {phase === 'deal' && '词已发到手上，马上开始轮流描述…'}
            {phase === 'describe' && (myTurn ? '轮到你描述了——别说出词本身' : speaker ? `轮到 ${resolveMember(speaker).name} 描述…` : '描述中…')}
            {phase === 'vote' && (myVote ? `你已投给 ${nameOf(myVote)} · 等大家投完` : '投票中——点一个人投出去（不能投自己）')}
            {phase === 'reveal' && '出局揭晓，马上开下一轮…'}
          </span>
        </div>
      )}
      {/* 主区（毛玻璃卡：描述流 + 阶段操作 / 揭晓 / 终局） */}
      <div className={`thin-scrollbar relative mx-3 mb-1 mt-1 flex min-h-0 flex-1 flex-col overflow-y-auto rounded-[26px] p-2.5 shadow-[0_12px_32px_rgba(60,66,74,0.12)] ${GLASS}`}>
        {/* deal 过渡 */}
        {phase === 'deal' && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2.5 py-6">
            <VenetianMask className="h-11 w-11 text-[#3a3f45]" style={{ animation: 'ucFloat 2.4s ease-in-out infinite' }} />
            <p className={`text-[13.5px] font-bold ${INK}`}>{uc?.wordForMe ? `你的词：「${uc.wordForMe}」` : '词马上就到…'}</p>
            <p className={`text-[11.5px] ${INK_SOFT}`}>{leftSec}s 后开始第 1 轮描述 · 别把词说出去</p>
          </div>
        )}
        {/* 描述流（describe / vote 阶段滚动区；跳过/超时占位句置灰） */}
        {(phase === 'describe' || phase === 'vote') && (
          <>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
              {descList.length === 0 && <p className={`py-2 text-center text-[11.5px] ${INK_SOFT}`}>还没人描述——第一句很关键</p>}
              {descList.map((d, i) => {
                const prevRound = i > 0 ? descList[i - 1].round : 0;
                const member = members.find((m) => m.id === d.rowId) ?? null;
                const r = member ? resolveMember(member) : { name: nameOf(d.rowId), avatar: undefined, noText: true };
                const muted = d.text.startsWith('（');
                return (
                  <div key={`${d.rowId}-${i}`}>
                    {d.round !== prevRound && (
                      <div className="mb-1 mt-0.5 flex items-center gap-1.5">
                        <span className="h-px flex-1 bg-[#3a3f45]/10 dark:bg-white/10" />
                        <span className={`rounded-full px-2 py-[1px] text-[10px] font-bold ${INK_SOFT}`}>第 {d.round} 轮</span>
                        <span className="h-px flex-1 bg-[#3a3f45]/10 dark:bg-white/10" />
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <AvatarImg src={r.avatar} name={r.name} size={30} shape="circle" noText={r.noText} />
                      <span className={`shrink-0 text-[11.5px] font-bold ${isOut(d.rowId) ? 'text-[#8a9097] line-through dark:text-[#7c838a]' : INK}`}>{r.name}</span>
                      <span className={`min-w-0 flex-1 truncate rounded-full px-2.5 py-1 text-[12px] ${muted ? 'text-[#8a9097] dark:text-[#7c838a]' : `font-medium ${INK}`} ${isOut(d.rowId) ? 'bg-black/5 opacity-60 dark:bg-white/10' : 'bg-white/70 dark:bg-white/10'}`}>
                        {d.text}
                      </span>
                      {isOut(d.rowId) && <span className="shrink-0 rounded-full bg-[#8a9097]/20 px-1.5 py-[1px] text-[9.5px] font-bold text-[#6d7379] dark:text-[#9aa0a6]">出局</span>}
                    </div>
                  </div>
                );
              })}
            </div>
            {/* 当前描述者卡（轮到我 = 输入框 + 「过」按钮） */}
            {phase === 'describe' && speaker && (
              <div className={`mt-2 flex shrink-0 items-center gap-2.5 rounded-2xl p-2.5 ${myTurn ? 'border border-[#23272c]/35 bg-white/70 dark:bg-white/12' : GLASS_SOFT}`}>
                <AvatarImg src={resolveMember(speaker).avatar} name={resolveMember(speaker).name} size={44} shape="circle" noText={resolveMember(speaker).noText} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className={`truncate text-[12px] font-bold ${INK}`}>
                    {myTurn ? '轮到你了——用一句话描述你的词' : `${resolveMember(speaker).name} ${speaker.kind === 'ai' && speaker.mine ? '正在组织语言…' : '描述中…'}`}
                  </span>
                  {myTurn && (
                    <div className="flex items-center gap-1.5">
                      <input
                        value={descInput}
                        onChange={(e) => setDescInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') submitDescribe(); }}
                        maxLength={40}
                        placeholder="别把词说出去（40 字内）"
                        className="h-9 min-w-0 flex-1 rounded-full border border-[#23272c]/45 bg-white/90 px-3.5 text-[13px] text-[#22262b] outline-none ring-2 ring-[#23272c]/15 placeholder:text-[#5b6167]/70 dark:bg-white/15 dark:text-[#e8eaec] dark:placeholder:text-[#a8adb2]/70"
                      />
                      <button type="button" aria-label="发送描述" onClick={() => submitDescribe()} disabled={busy || !descInput.trim()} className={`grid h-9 w-10 shrink-0 place-items-center rounded-full disabled:opacity-50 ${INK_BTN}`}>
                        <Send className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => submitDescribe(true)} disabled={busy} className={`flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-semibold text-[#4b5257] disabled:opacity-50 dark:text-[#c2c7cc] ${GLASS_SOFT}`}>
                        <SkipForward className="h-3.5 w-3.5" />过
                      </button>
                    </div>
                  )}
                </div>
                {!myTurn && <span className="shrink-0 rounded-full bg-[#f0b429]/20 px-2 py-[2px] text-[10px] font-bold text-[#8a6200] dark:text-[#ffd35c]">{leftSec}s</span>}
              </div>
            )}
            {/* 投票网格：全员头像点选（不能投自己/已出局）；已投者「已投」徽；票数公开 */}
            {phase === 'vote' && (
              <div className="mt-2 shrink-0">
                <div className="grid grid-cols-4 gap-2">
                  {alive.filter((m) => !(myMember && m.id === myMember.id)).map((m) => {
                    const r = resolveMember(m);
                    const targetId = m.id;
                    const votes = voteCounts.get(targetId) ?? 0;
                    const iVotedThis = myVote === targetId;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={!canVote || busy}
                        onClick={() => castVote(targetId)}
                        className={`relative flex flex-col items-center gap-1 rounded-2xl py-2 transition-transform active:scale-95 disabled:opacity-60 ${iVotedThis ? 'border border-[#23272c]/45 bg-white/80 dark:bg-white/15' : GLASS_SOFT}`}
                      >
                        <AvatarImg src={r.avatar} name={r.name} size={40} shape="circle" noText={r.noText} />
                        <span className={`w-full truncate text-center text-[10.5px] font-bold ${INK}`}>{r.name}</span>
                        <span className={`rounded-full px-1.5 py-[1px] text-[9.5px] font-bold tabular-nums ${votes > 0 ? 'bg-[#e5484d]/12 text-[#b3363a] dark:bg-[#e5484d]/20 dark:text-[#f3a2a4]' : 'bg-black/5 text-[#8a9097] dark:bg-white/10 dark:text-[#9aa0a6]'}`}>{votes} 票</span>
                        {iVotedThis && (
                          <span className="absolute -right-1 -top-1 grid h-[18px] w-[18px] place-items-center rounded-full bg-[#3a3f45] text-white shadow ring-2 ring-white"><Check className="h-2.5 w-2.5" /></span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {/* 谁投了谁（全员公开，经典玩法） */}
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  {Object.entries(uc?.votes ?? {}).length === 0 && <span className={`text-[10.5px] ${INK_SOFT}`}>还没有人投票</span>}
                  {Object.entries(uc?.votes ?? {}).map(([from, to]) => (
                    <span key={from} className="rounded-full bg-black/5 px-2 py-[2px] text-[10px] font-semibold text-[#4b5257] dark:bg-white/10 dark:text-[#c2c7cc]">
                      {nameOf(from)} → {nameOf(to)}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
        {/* reveal 出局揭晓大卡 */}
        {phase === 'reveal' && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-3">
            <div className="w-full max-w-[300px] rounded-3xl bg-white/92 p-4 text-center shadow-xl dark:bg-[#1a1d20]/92" style={{ animation: 'ucPopIn .2s ease-out both' }}>
              {uc?.revealOutRowId ? (
                <>
                  <p className={`text-[11.5px] font-semibold ${INK_SOFT}`}>第 {round} 轮投票结果</p>
                  <div className="mt-1.5 flex items-center justify-center gap-2">
                    <AvatarImg src={(() => { const mm = members.find((m) => m.id === uc.revealOutRowId); return mm ? resolveMember(mm).avatar : undefined; })()} name={nameOf(uc.revealOutRowId)} size={44} shape="circle" />
                    <span className={`text-[16px] font-black ${INK}`}>{nameOf(uc.revealOutRowId)} 出局</span>
                  </div>
                  <p className={`mt-1.5 text-[14px] font-black ${uc.revealIsUndercover ? 'text-[#b3363a] dark:text-[#f3a2a4]' : INK}`}>
                    —— TA {uc.revealIsUndercover ? '是 卧底！' : '不是卧底'}
                  </p>
                </>
              ) : (
                <>
                  <Vote className="mx-auto h-9 w-9 text-[#8a9097]" />
                  <p className={`mt-1.5 text-[14px] font-black ${INK}`}>平票（或都弃票）</p>
                  <p className={`text-[12px] font-semibold ${INK_SOFT}`}>本轮无人出局，直接进下一轮</p>
                </>
              )}
              <div className="mt-2 flex flex-wrap justify-center gap-1">
                {[...voteCounts.entries()].map(([id, n]) => (
                  <span key={id} className="rounded-full bg-black/5 px-2 py-[2px] text-[10px] font-semibold text-[#4b5257] dark:bg-white/10 dark:text-[#c2c7cc]">{nameOf(id)} {n} 票</span>
                ))}
              </div>
              <button type="button" onClick={nextRound} disabled={busy} className={`mt-3 flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-[14.5px] font-bold disabled:opacity-50 ${INK_BTN}`}>
                <Play className="h-4 w-4" /> {uc?.revealIsUndercover ? '看结算' : '下一轮'}（{leftSec}s 自动）
              </button>
            </div>
          </div>
        )}
        {/* over 终局卡：胜负 + 词对全貌 + 全员身份 + 得分变化 + 再来一局 */}
        {over && (
          <div className="flex flex-1 flex-col items-center gap-3 px-3 py-4">
            <div className={`flex items-center gap-2 rounded-full px-4 py-1.5 text-[14px] font-black shadow ${uc?.winner === 'undercover' ? 'bg-gradient-to-b from-[#e5484d] to-[#b3363a] text-white' : INK_BTN} `}>
              <VenetianMask className="h-4.5 w-4.5" /> {uc?.winner === 'undercover' ? '卧底阵营获胜！' : '平民阵营获胜！'}
            </div>
            {uc?.pairWords && (
              <div className={`flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12.5px] font-bold ${GLASS_SOFT} ${INK}`}>
                平民词「{uc.pairWords.a}」· 卧底词「{uc.pairWords.b}」
              </div>
            )}
            {/* 全员身份 + 得分变化 */}
            <div className="grid w-full max-w-[320px] grid-cols-2 gap-2">
              {members.map((m) => {
                const r = resolveMember(m);
                const role = uc?.allRoles?.[m.id];
                const delta = deltas[m.id] ?? 0;
                return (
                  <div key={m.id} className={`flex items-center gap-2 rounded-2xl px-2.5 py-2 ${GLASS_SOFT}`}>
                    <AvatarImg src={r.avatar} name={r.name} size={34} shape="circle" noText={r.noText} />
                    <div className="min-w-0 flex-1">
                      <div className={`flex items-center gap-1 truncate text-[11.5px] font-bold ${INK}`}>
                        <span className="truncate">{r.name}</span>
                        {isOut(m.id) && <span className="shrink-0 rounded-full bg-[#8a9097]/20 px-1 py-[1px] text-[8.5px] font-bold text-[#6d7379] dark:text-[#9aa0a6]">出局</span>}
                      </div>
                      <div className="flex items-center gap-1">
                        <span className={`rounded-full px-1.5 py-[1px] text-[9px] font-bold ${role === 'undercover' ? 'bg-[#e5484d]/12 text-[#b3363a] dark:bg-[#e5484d]/20 dark:text-[#f3a2a4]' : 'bg-[#3a3f45]/10 text-[#3b4046] dark:bg-white/15 dark:text-[#d7dbdf]'}`}>
                          {role === 'undercover' ? '卧底' : role === 'normal' ? '平民' : '—'}
                        </span>
                        <span className="text-[10px] font-bold tabular-nums text-[#5b6167] dark:text-[#a8adb2]">{m.score}分</span>
                        {delta > 0 && <span className="text-[10px] font-black text-[#0d9488]">+{delta}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-1 flex w-full max-w-[320px] flex-col gap-2">
              <button type="button" onClick={restart} disabled={busy || members.length < 3} className={`flex items-center justify-center gap-2 rounded-full py-3 text-[15px] font-bold disabled:opacity-50 ${INK_BTN}`}>
                {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <RotateCcw className="h-4.5 w-4.5" />} 再来一局
              </button>
              <button type="button" onClick={() => void leave()} className={`flex items-center justify-center gap-2 rounded-full py-2.5 text-[13.5px] font-bold text-[#3b4046] disabled:opacity-50 dark:text-[#d7dbdf] ${GLASS}`}>
                <LogOut className="h-4 w-4" /> 退出房间
              </button>
            </div>
          </div>
        )}
      </div>
      {/* 玩家条（底部大头像横排 + 分数徽 + 出局置灰 + 当前描述者 Mic 徽） */}
      <div className="thin-scrollbar flex shrink-0 items-start gap-2.5 overflow-x-auto px-3.5 pt-1.5">
        {members.map((m) => {
          const r = resolveMember(m);
          const out = isOut(m.id);
          const speaking = phase === 'describe' && speaker?.id === m.id;
          return (
            <div key={m.id} className={`flex w-[56px] shrink-0 flex-col items-center gap-[3px] ${out ? 'opacity-50' : ''}`}>
              <span className="relative">
                <AvatarImg src={r.avatar} name={r.name} size={46} shape="circle" noText={r.noText} />
                {speaking && (
                  <span className="absolute -bottom-1 -right-1 grid h-[19px] w-[19px] place-items-center rounded-full bg-[#3a3f45] text-white shadow ring-2 ring-white">
                    <Mic className="h-2.5 w-2.5" />
                  </span>
                )}
                {out && (
                  <span className="absolute -bottom-1 -right-1 grid h-[19px] w-[19px] place-items-center rounded-full bg-[#8a9097] text-white shadow ring-2 ring-white">
                    <VenetianMask className="h-2.5 w-2.5" />
                  </span>
                )}
              </span>
              <span className={`w-full truncate text-center text-[10.5px] font-bold ${INK}`}>{r.name}</span>
              <span className="rounded-full bg-[#22262b]/85 px-1.5 py-[1px] text-[9.5px] font-bold tabular-nums text-white">{m.score}分</span>
            </div>
          );
        })}
      </div>
      {/* 聊天弹幕（锁 3 条高度内；系统消息居中灰字——出局/平票/谁投谁都在这里播报） */}
      <div className={`thin-scrollbar mx-3 mt-1.5 flex max-h-[92px] min-h-[48px] shrink-0 flex-col justify-end gap-[3px] overflow-y-auto rounded-2xl px-2.5 py-1.5 ${GLASS_SOFT}`}>
        {chatMsgs.length === 0 && <span className={`text-[11px] ${INK_SOFT}`}>房间聊天 · 系统播报也在这里（谁投了谁、谁出局）</span>}
        {chatMsgs.map((m) => {
          const isMine = (m.senderKind === 'user' && m.senderId === myUserId) || (!!myMember && m.senderId === myMember.id);
          if (m.kind === 'system') {
            return <span key={m.id} className="mx-auto max-w-[92%] truncate rounded-full bg-black/5 px-2.5 py-[3px] text-center text-[10.5px] font-medium text-[#5b6167] dark:bg-white/10 dark:text-[#a8adb2]">{m.content}</span>;
          }
          const member = m.senderKind === 'user'
            ? members.find((x) => x.kind === 'user' && (x.userId === m.senderId || x.id === m.senderId))
            : members.find((x) => x.id === m.senderId);
          const name = member ? resolveMember(member).name : m.senderName;
          return (
            <div key={m.id} className={`flex w-full items-center gap-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
              {!isMine && <AvatarImg src={member ? resolveMember(member).avatar : undefined} name={name} size={18} shape="circle" noText={member ? !resolveMember(member).avatar : true} />}
              <span className={`max-w-[86%] truncate rounded-full px-2 py-[2px] text-[11.5px] ${isMine ? 'font-semibold text-[#3b4046] dark:text-[#d7dbdf]' : 'text-[#4b5257] dark:text-[#c2c7cc]'}`}>
                {isMine ? m.content : <><b className="font-bold text-[#3a3f45] dark:text-[#d7dbdf]">{name}</b>：{m.content}</>}
              </span>
            </div>
          );
        })}
      </div>
      {/* 聊天输入框（游戏发言走「描述」输入框，聊天走这里——分开） */}
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-3 pt-1.5">
        <div className={`flex h-9 min-w-0 flex-1 items-center rounded-full border border-white/70 bg-white/55 px-3.5 backdrop-blur-xl dark:border-white/10 dark:bg-white/8`}>
          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submitChat(); }}
            maxLength={40}
            placeholder="房间聊天…（试探/演戏/吐槽都行，别暴露词）"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[#22262b] outline-none placeholder:text-[#5b6167]/70 dark:text-[#e8eaec] dark:placeholder:text-[#a8adb2]/70"
          />
        </div>
        <button
          type="button"
          aria-label="发送聊天"
          onClick={submitChat}
          disabled={!chatInput.trim()}
          className={`grid h-9 w-10 shrink-0 place-items-center rounded-full disabled:opacity-50 ${INK_BTN}`}
        >
          <Send className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
