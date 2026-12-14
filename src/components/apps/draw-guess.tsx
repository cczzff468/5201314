'use client';

/**
 * 你画我猜 App（v4.9.66 新建 · 多人联机 · AI 和好友同房 · 画板青绿调）。
 *
 * 机主令全清单：
 * - 「可以多个人一起玩，ai和联机好友」：房间最多 4 人（联机好友 + AI 角色同房；匹配
 *   15s 凑不满自动补 AI 路人开局）；服务端权威状态机 roles → wordPick → drawing → reveal。
 * - 「可以选择谁画谁猜，如果两个都先猜，那就用骰子来决定」：开局全员选「想画/想猜」
 *   （AI 按人设 LLM 选边）——唯一想画的直接画；都选猜（或多人想画）→ 骰子摇点动画定画者。
 * - 「多人一起玩，一个一个猜」：drawing 阶段猜者按座位序轮流——猜错换下家、接近提示
 *   「就差一点点」继续猜；猜中 +3、画者 +2；reveal 后任何人（或 12s 看门狗）开下一轮，
 *   画者按座位轮换，人人都能画到。
 * - 「根据人设记忆上下文来聊天」：AI 全程按人设 + 记忆 + 局面插话（挑词吐槽/猜不出的
 *   碎碎念/猜中嘚瑟），gameAiChatReply 同一条管线。
 * - 「用户自定义词语」：房主等待房可设本房词库（逗号/换行分隔 ≤200 词），开局后自定义词优先。
 * - AI 也会画也会猜：AI 画者配置了生图模型就真画一张蜡笔涂鸦（dgImage 上交，全场可见）；
 *   没配置就「嘴画」——按人设写两段不泄题的描述发到房间聊天；AI 猜者用识图模型（或聊天
 *   模型直接看图）读画 + 词面提示出词。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Brush, ChevronLeft, Users, Play, Plus, LogOut, Loader2, RefreshCw, Crown, Dices,
  Trash2, Undo2, X, Send, Settings as SettingsIcon, Sparkles, Search, SkipForward, KeyRound,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor, ownerRealName } from '@/lib/ios/contacts-store';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import { platformAvatar, platformName, type GameRoomView, type GameMemberView } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import { useSettings } from '@/lib/ios/store';
import { appendLocalGameCard } from '@/lib/games/game-invite';
import { DG_PHASE_SECONDS } from '@/lib/games/drawguess';
import {
  gameAiChatReply, gameDgDescribe, gameDgGuessWord, gameDgRolePick, gameDgWordPick,
  gameMemoryWrite, pickTableTalk, type GameChatMsg,
} from '@/lib/games/game-ai';
import { bindBgm, dgBgmFlag, hapticSpin, hapticStone, hapticWin } from '@/lib/games/game-audio';
import { generateFreePhoto, imgGenConfigReady } from '@/lib/imggen';
import { describeImagesAuto } from '@/lib/vision-client';

// ---------------- 视觉令牌（画板青绿调） ----------------
const GLASS = 'border border-white/70 bg-white/65 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/45 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
const GREEN_BTN = 'bg-gradient-to-b from-[#3ecf9a] to-[#12a277] text-white shadow-[0_3px_10px_rgba(16,150,110,0.35)] active:scale-95';
const GREEN_SOFT = 'bg-[#12a277]/10 text-[#0b7a5c] dark:bg-[#12a277]/25 dark:text-[#7fe0c3]';
const INK = 'text-[#17322a] dark:text-[#e6f4ee]';
const INK_SOFT = 'text-[#4d6b60] dark:text-[#a9c4ba]';

/** 画笔颜色（下标 0..5 对服务端 stroke.c）/ 线宽（下标 0..2） */
const DG_COLORS = ['#1f2937', '#e5484d', '#f0b429', '#2f6bdf', '#0d9488', '#a855f7'];
const DG_WIDTHS = [3, 6, 11];

// ---------------- 音效（本文件极简 WebAudio；BGM 走共享引擎 dg） ----------------
let ac: AudioContext | null = null;
let sndOn = (): boolean => true;
function ensureDgAudio(): void {
  try { sndOn = () => window.localStorage.getItem('dg-sound') !== '0'; } catch { /* 忽略 */ }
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
const SND_PICK = (): void => tone([523, 784], 0.12, 0.08);
const SND_RIGHT = (): void => tone([659, 880, 1047], 0.14, 0.1);
const SND_WRONG = (): void => tone([330, 247], 0.16, 0.07, 'sawtooth');
const SND_DICE = (): void => tone([392, 494, 587, 494], 0.09, 0.07, 'square', 0.06);
const SND_NEXT = (): void => tone([440, 554, 659], 0.13, 0.08);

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

function useResolveMember(): (m: GameMemberView) => { name: string; avatar?: string; noText?: boolean } {
  const meProfile = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  return useCallback((m: GameMemberView) => {
    if (m.isMe) return { name: platformName(meProfile, 'wx') || meProfile?.nickname || m.name || '我', avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined };
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      return { name: c ? displayNameOf(c) : m.name, avatar: (c?.avatar ?? '') || undefined, noText: !c };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    return { name: m.name, avatar: undefined };
  }, [chars, friends, meProfile]);
}

// ---------------- App 壳 ----------------
type Screen = 'home' | 'lobby' | 'room';
type Panel = 'none' | 'settings' | 'words';

export default function DrawGuessApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const [panel, setPanel] = useState<Panel>('none');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number } | null>(null);
  const [exitRoomId, setExitRoomId] = useState<string | null>(null);
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);

  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(''), 2000); }, []);

  // BGM（共享引擎 'dg' 涂鸦俏皮小曲）
  useEffect(() => bindBgm('dg'), []);

  // 匹配成局 → 关浮层（store 已写 gameRoom）
  useEffect(() => {
    if (matchState && gameRoom?.kind === 'drawguess') setMatchState(null);
  }, [gameRoom?.id, gameRoom?.kind, matchState]);

  // 重进自愈：有进行中的你画我猜房间 → 直接回房（waiting→大厅 / playing→对局）
  useEffect(() => {
    if (gameRoom?.kind === 'drawguess' && screen === 'home' && gameRoom.id !== exitRoomId) {
      if (gameRoom.status === 'ended') return;
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'room');
    }
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind, exitRoomId, screen]);

  // 收到邀请（灵动岛点卡进 App）→ 自动接受
  useEffect(() => {
    if (gameInvite?.gameKind === 'drawguess' && gameInvite.roomId) {
      void (async () => {
        try {
          const r = await onlineApi.gameAccept(gameInvite.roomId);
          if (r.room) useOnline.getState().setGameRoom(r.room);
          setScreen(r.room?.status === 'playing' ? 'room' : 'lobby');
        } catch (e) {
          showToast((e as Error).message);
        } finally {
          useOnline.getState().clearGameInvite();
        }
      })();
    }
  }, [gameInvite, showToast]);

  const kindRoom = gameRoom?.kind === 'drawguess' ? gameRoom : null;
  const exitedRoom = exitRoomId != null && kindRoom?.id === exitRoomId;
  const inRoomLobby = (screen === 'lobby' || screen === 'home') && kindRoom && kindRoom.status === 'waiting' && !exitedRoom;
  const inRoomPlaying = screen !== 'home' && kindRoom && (kindRoom.status === 'playing' || kindRoom.status === 'ended') && !exitedRoom;

  const createRoom = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onlineApi.gameCreate('drawguess');
      if (r.room) useOnline.getState().setGameRoom(r.room);
      setScreen('lobby');
    } catch (e) { showToast((e as Error).message); } finally { setBusy(false); }
  };

  const matchStranger = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onlineApi.gameMatch('drawguess');
      if (r.room) {
        useOnline.getState().setGameRoom(r.room);
        setScreen('room');
      } else {
        setMatchState({ open: true, players: r.players ?? 1, at: Date.now() });
      }
    } catch (e) { showToast((e as Error).message); } finally { setBusy(false); }
  };

  const cancelMatch = async (): Promise<void> => {
    await onlineApi.gameCancelMatch('drawguess').catch(() => undefined);
    setMatchState(null);
  };

  useEffect(() => { if (exitRoomId && (!gameRoom || gameRoom.id !== exitRoomId)) setExitRoomId(null); }, [gameRoom?.id, exitRoomId]);

  return (
    <IOSScreen className="bg-gradient-to-b from-[#dff3ea] via-[#c9ecd9] to-[#a9dfc6] dark:from-[#10231c] dark:via-[#0e1f1a] dark:to-[#0a1712]">
      {/* 主界面（没进房时） */}
      {screen === 'home' && (!kindRoom || kindRoom.status === 'ended' || exitedRoom) && (
        <DgHome busy={busy} onCreate={() => void createRoom()} onMatch={() => void matchStranger()} onPanel={setPanel} />
      )}
      {/* 覆盖面板：设置（含玩法说明）/ 自定义词库 */}
      {panel === 'settings' && <DgSettingsPanel onClose={() => setPanel('none')} />}
      {panel === 'words' && kindRoom && <DgWordsSheet room={kindRoom} onClose={() => setPanel('none')} onToast={showToast} />}
      {/* 房间大厅 */}
      {inRoomLobby && kindRoom && (
        <RoomLobby room={kindRoom} onToast={showToast} onLeave={() => setScreen('home')} setPanel={setPanel} markExited={(id: string) => setExitRoomId(id)} />
      )}
      {/* 对局 */}
      {inRoomPlaying && kindRoom && <RoomGame room={kindRoom} onToast={showToast} onExit={() => setScreen('home')} />}
      {/* 匹配浮层 */}
      {matchState?.open && (
        <GameMatchOverlay
          gameName="你画我猜"
          players={matchState.players}
          startedAt={matchState.at}
          myAvatar={me ? platformAvatar(me, 'wx') || me.avatar || undefined : undefined}
          myName={me ? platformName(me, 'wx') || me.nickname || undefined : undefined}
          onCancel={() => void cancelMatch()}
        />
      )}
      {/* 吐司 */}
      {toast && (
        <div className="pointer-events-none absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-[#17322a]/90 px-4 py-2 text-[12.5px] font-semibold text-white shadow-lg backdrop-blur" style={{ animation: 'dgPopIn .18s ease-out both' }}>
          {toast}
        </div>
      )}
      <style>{`
        @keyframes dgPopIn { from { opacity: 0; transform: scale(.9); } to { opacity: 1; transform: scale(1); } }
        @keyframes dgDiceRoll { 0% { transform: rotate(0deg) scale(1); } 25% { transform: rotate(-20deg) scale(1.15); } 50% { transform: rotate(18deg) scale(.95); } 75% { transform: rotate(-12deg) scale(1.1); } 100% { transform: rotate(0deg) scale(1); } }
        @keyframes dgPulse { 0%,100% { opacity: 1; } 50% { opacity: .45; } }
      `}</style>
    </IOSScreen>
  );
}

// ---------------- 主界面 ----------------
function DgHome({ busy, onCreate, onMatch, onPanel }: { busy: boolean; onCreate: () => void; onMatch: () => void; onPanel: (p: Panel) => void }) {
  return (
    <div className="flex h-full flex-col pt-[54px]">
      <IOSNavBar title="你画我猜" large transparent={false} />
      <div className="relative flex flex-1 flex-col items-center justify-center gap-3 px-6">
        {/* 画板形象 */}
        <div className="relative mb-2 grid h-[104px] w-[104px] place-items-center rounded-[26px] bg-white shadow-[0_10px_30px_rgba(20,80,60,0.18)]">
          <div className="absolute inset-0 overflow-hidden rounded-[26px]">
            <span className="absolute left-[14px] top-[18px] h-3 w-3 rounded-full bg-[#e5484d]" />
            <span className="absolute right-[18px] top-[30px] h-2.5 w-2.5 rounded-full bg-[#f0b429]" />
            <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden>
              <path d="M22 62 Q40 30 55 48 T82 44" fill="none" stroke="#0d9488" strokeWidth="6" strokeLinecap="round" />
              <path d="M28 76 Q52 66 74 74" fill="none" stroke="#2f6bdf" strokeWidth="5" strokeLinecap="round" opacity=".75" />
            </svg>
          </div>
          <span className="absolute -bottom-3 rounded-full bg-[#0d9488] px-2.5 py-[3px] text-[10px] font-bold text-white shadow">画一画 · 猜一猜</span>
        </div>
        <button type="button" disabled={busy} onClick={onCreate} className={`flex w-full max-w-[300px] items-center justify-center gap-2 rounded-2xl py-3 text-[15px] font-bold disabled:opacity-50 ${GREEN_BTN}`}>
          {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Users className="h-4.5 w-4.5" />} 多人房间 · 邀好友和 AI
        </button>
        <button type="button" disabled={busy} onClick={onMatch} className={`flex w-full max-w-[300px] items-center justify-center gap-2 rounded-2xl py-3 text-[15px] font-bold text-[#0b7a5c] disabled:opacity-50 ${GLASS}`}>
          <RefreshCw className="h-4.5 w-4.5" /> 匹配陌生人（AI 自动补位）
        </button>
        <p className={`mt-1 max-w-[300px] text-center text-[11.5px] leading-relaxed ${INK_SOFT}`}>
          选「想画」还是「想猜」——都选猜就摇骰子定画者；猜的人一个一个轮着猜；画者每轮轮换，人人都能画到
        </p>
      </div>
      {/* 底栏 */}
      <div className="flex items-center justify-center gap-2 pb-4">
        <button type="button" onClick={() => onPanel('settings')} className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-semibold ${INK} ${GLASS_SOFT}`}>
          <SettingsIcon className="h-3.5 w-3.5" /> 设置 · 玩法
        </button>
      </div>
    </div>
  );
}

// ---------------- 设置/玩法面板 ----------------
function DgSettingsPanel({ onClose }: { onClose: () => void }) {
  const [bgm, setBgm] = useState(dgBgmFlag.on());
  const [sound, setSound] = useState(() => (typeof window === 'undefined' ? true : window.localStorage.getItem('dg-sound') !== '0'));
  useEffect(() => { ensureDgAudio(); }, []);
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-white/70 backdrop-blur-2xl dark:bg-[#0b1512]/80" style={{ animation: 'dgPopIn .18s ease-out both' }}>
      <IOSNavBar title="设置 · 玩法" left={<button type="button" onClick={onClose} className="flex items-center gap-0.5 text-[13px] font-semibold text-[#0b7a5c]"><ChevronLeft className="h-4 w-4" />返回</button>} large={false} transparent />
      <div className="thin-scrollbar flex-1 overflow-y-auto px-5 pb-8 pt-1">
        <div className={`rounded-2xl p-4 ${GLASS}`}>
          <ToggleRow label="背景音乐" desc="涂鸦俏皮小曲" on={bgm} onChange={(v) => { setBgm(v); dgBgmFlag.set(v); }} />
          <ToggleRow label="音效" desc="猜中/摇骰子/挑词提示音" on={sound} onChange={(v) => { setSound(v); try { window.localStorage.setItem('dg-sound', v ? '1' : '0'); } catch { /* 忽略 */ } }} />
        </div>
        <div className={`mt-4 rounded-2xl p-4 text-[12.5px] leading-relaxed ${INK} ${GLASS}`}>
          <div className="mb-2 flex items-center gap-1.5 text-[14px] font-bold"><KeyRound className="h-4 w-4 text-[#0d9488]" />玩法</div>
          <p className={INK_SOFT}>① 开局每人选「想画 / 想猜」（AI 按人设选）。只有一个想画的就 TA 画；都选猜（或多人想画）→ 骰子摇点决定画者。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>② 画者从 3 个候选词挑 1 个开画（房主可提前自定义词库，自定义词优先）。AI 画者配了生图模型会真画一张涂鸦，没配就用嘴描述，大家看描述猜。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>③ 猜的人按座位一个一个轮——猜错换下家，接近会提示「就差一点点」，猜中 +3 分、画者 +2 分；90 秒没人猜中亮词。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>④ 亮词后开下一轮，画者按座位轮换——人人都能画到。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>⑤ 全程房间聊天，AI 按人设插话吐槽；词只对画者可见，别偷看 TA 的屏幕～</p>
        </div>
      </div>
    </div>
  );
}

function ToggleRow({ label, desc, on, onChange }: { label: string; desc?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className="flex w-full items-center justify-between py-2.5">
      <span className="flex flex-col items-start">
        <span className={`text-[14px] font-semibold ${INK}`}>{label}</span>
        {desc && <span className="text-[11px] text-[#4d6b60]/80 dark:text-[#a9c4ba]/80">{desc}</span>}
      </span>
      <span className={`relative rounded-full transition-colors ${on ? 'bg-[#12a277]' : 'bg-gray-300 dark:bg-white/20'}`} style={{ height: 26, width: 44 }}>
        <span className={`absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[21px]' : 'left-[3px]'}`} />
      </span>
    </button>
  );
}

// ---------------- 自定义词库（房主 · 等待房） ----------------
function DgWordsSheet({ room, onClose, onToast }: { room: GameRoomView; onClose: () => void; onToast: (m: string) => void }) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const count = room.dg?.customCount ?? 0;
  const save = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    try {
      const r = await onlineApi.gameDgBank(room.id, text);
      const n = (r as { count?: number }).count ?? 0;
      onToast(`词库已保存：${n} 个词`);
      onClose();
    } catch (e) { onToast((e as Error).message); } finally { setSaving(false); }
  };
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-white/80 backdrop-blur-2xl dark:bg-[#0b1512]/85" style={{ animation: 'dgPopIn .18s ease-out both' }}>
      <IOSNavBar title="本房自定义词库" left={<button type="button" onClick={onClose} className="flex items-center gap-0.5 text-[13px] font-semibold text-[#0b7a5c]"><ChevronLeft className="h-4 w-4" />返回</button>} large={false} transparent />
      <div className="flex flex-1 flex-col px-5 pb-8 pt-1">
        <p className={`text-[12px] leading-relaxed ${INK_SOFT}`}>
          逗号、顿号或换行分隔，每词 ≤12 字，最多 200 个。保存后本房从你的词库出题（不够时官方词库补齐）；
          开局后就不能改了。{count > 0 ? `当前已存 ${count} 个词。` : ''}
        </p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'例如：\n奶茶, 长城, 小熊, 拥抱, 生日蛋糕\n玫瑰, 初雪, 打篮球'}
          className="mt-3 min-h-[180px] flex-1 resize-none rounded-2xl border border-[#0d9488]/15 bg-white p-3.5 text-[13.5px] leading-relaxed text-[#17322a] outline-none focus:border-[#12a277]/60 dark:bg-[#16211d] dark:text-[#e6f4ee]"
          maxLength={4000}
        />
        <button type="button" disabled={saving || !text.trim()} onClick={() => void save()} className={`mt-3 flex items-center justify-center gap-2 rounded-2xl py-3 text-[15px] font-bold disabled:opacity-50 ${GREEN_BTN}`}>
          {saving ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Brush className="h-4.5 w-4.5" />} 保存词库
        </button>
      </div>
    </div>
  );
}

// ---------------- 房间大厅 ----------------
function RoomLobby({ room, onToast, onLeave, setPanel, markExited }: {
  room: GameRoomView; onToast: (m: string) => void; onLeave: () => void;
  setPanel: (p: Panel) => void; markExited: (roomId: string) => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const friends = useOnline((s) => s.friends);
  const resolveMember = useResolveMember();
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'none' | 'invite'>('none');
  const iAmHost = room.hostUserId === myUserId;
  const seatMembers = [...room.members].sort((a, b) => a.seat - b.seat);
  const cap = 4;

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
        gameKind: 'drawguess', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
        contactId: c.id, fromName: myName, mine: true, cardType: 'invite', toName: displayNameOf(c),
        note: '一起玩你画我猜？我房间开好了，点卡片直接进~',
      });
      const r = await onlineApi.gameAddAi(room.id, {
        name: displayNameOf(c), avatar: c.avatar ?? '', localCharId: c.id,
        persona: c.persona, background: c.background, expressStyle: c.expressStyle,
        customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
        occupation: c.occupation, region: c.region, nickname: c.nickname,
      });
      if (r.room) useOnline.getState().setGameRoom(r.room);
      appendLocalGameCard('wx', c.id, {
        gameKind: 'drawguess', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
        contactId: c.id, fromName: displayNameOf(c), fromAvatar: c.avatar ?? '',
        cardType: 'agree', toName: myName, note: '收到！画笔已就位，快点开局吧~',
      });
      onToast(`${displayNameOf(c)} 进房间了`);
    } catch (e) { onToast((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="flex h-full flex-col pt-[54px]">
      <IOSNavBar
        title="你画我猜房间"
        large={false}
        transparent
        left={<button type="button" onClick={() => void leave()} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-semibold text-[#0b5c46] dark:text-[#7fe0c3]"><LogOut className="h-3.5 w-3.5" />退出</button>}
      />
      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-5 pb-6">
        {/* 房间号 */}
        <div className={`mx-auto mb-4 flex w-max items-center gap-2 rounded-full px-4 py-1.5 text-[12px] font-semibold ${INK} ${GLASS}`}>
          房间 {room.id.slice(-6).toUpperCase()} · {seatMembers.length}/{cap}
          {(room.dg?.customCount ?? 0) > 0 && <span className="rounded-full bg-[#0d9488]/15 px-2 py-[1px] text-[10px] text-[#0b7a5c]">词库 {room.dg!.customCount} 词</span>}
        </div>
        {/* 座位（2×2 圆形） */}
        <div className="grid grid-cols-2 gap-4">
          {seatMembers.map((m) => {
            const r = resolveMember(m);
            return (
              <div key={m.id} className={`flex flex-col items-center gap-1.5 rounded-2xl py-3.5 ${GLASS}`}>
                <AvatarImg src={r.avatar} name={r.name} size={60} shape="circle" noText={r.noText} />
                <span className={`flex max-w-[86px] items-center gap-1 truncate text-[12.5px] font-bold ${INK}`}>
                  {room.hostUserId === m.userId && m.kind === 'user' && <Crown className="h-3 w-3 shrink-0 text-[#d9a53d]" />}
                  {r.name}
                </span>
                <span className="text-[10px] font-medium text-[#4d6b60]/90 dark:text-[#a9c4ba]/90">{m.kind === 'ai' ? 'AI · 会画会猜' : '真人'}</span>
              </div>
            );
          })}
          {Array.from({ length: Math.max(0, cap - seatMembers.length) }).map((_, i) => (
            <div key={`slot-${i}`} className="flex flex-col items-center gap-1.5 rounded-2xl py-3.5" style={{ border: '1.5px dashed rgba(13,148,136,0.4)' }}>
              <span className="grid h-[60px] w-[60px] place-items-center rounded-full bg-[#0d9488]/8">
                <Plus className="h-6 w-6 text-[#0d9488]/60" />
              </span>
              <span className="text-[11px] font-medium text-[#4d6b60]/80 dark:text-[#a9c4ba]/80">等待加入</span>
            </div>
          ))}
        </div>
        {/* 房主操作区 */}
        <div className="mt-5 flex flex-col gap-2.5">
          {iAmHost && seatMembers.length < cap && (
            <button type="button" onClick={() => setSheet('invite')} className={`flex items-center justify-center gap-2 rounded-2xl py-3 text-[14.5px] font-bold ${GREEN_BTN}`}>
              <Users className="h-4.5 w-4.5" /> 邀请好友 / AI
            </button>
          )}
          {iAmHost && (
            <button type="button" onClick={() => setPanel('words')} className={`flex items-center justify-center gap-2 rounded-2xl py-2.5 text-[13.5px] font-semibold text-[#0b7a5c] ${GLASS}`}>
              <Sparkles className="h-4 w-4" /> 自定义词库（可选）
            </button>
          )}
          {iAmHost ? (
            <button type="button" disabled={busy || seatMembers.length < 2} onClick={() => void start()} className={`flex items-center justify-center gap-2 rounded-2xl py-3 text-[15px] font-bold disabled:opacity-50 ${GREEN_BTN}`}>
              {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Play className="h-4.5 w-4.5" />}
              开局{seatMembers.length < 2 ? '（至少 2 人）' : ''}
            </button>
          ) : (
            <div className={`flex items-center justify-center gap-2 rounded-2xl py-3 text-[13.5px] font-semibold ${INK} ${GLASS}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-[#12a277]" style={{ animation: 'dgPulse 1s ease-in-out infinite' }} /> 等房主开局…
            </div>
          )}
          <p className={`text-center text-[11px] ${INK_SOFT}`}>最多 4 人 · AI 也会画也会猜 · 词只对画者可见</p>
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
  friends: Array<{ userId: string }>; busy: boolean;
}) {
  const chars = useRosterChars();
  return (
    <div className="absolute inset-0 z-50 flex items-end bg-[#0e2019]/35" onClick={onClose}>
      <div
        className="max-h-[75%] w-full overflow-hidden rounded-t-3xl bg-white/95 backdrop-blur-2xl dark:bg-[#101a16]/95"
        onClick={(e) => e.stopPropagation()}
        style={{ animation: 'dgPopIn .18s ease-out both' }}
      >
        <div className="flex items-center justify-between px-5 pb-1 pt-3.5">
          <span className={`text-[15px] font-bold ${INK}`}>邀请好友</span>
          <button type="button" aria-label="关闭" onClick={onClose} className="rounded-full bg-black/5 p-1.5 dark:bg-white/10"><X className="h-4 w-4 text-[#4d6b60]" /></button>
        </div>
        <div className="thin-scrollbar max-h-[calc(75vh-64px)] overflow-y-auto px-4 pb-6 pt-1">
          {friends.length === 0 && <p className="py-3 text-center text-[12px] text-[#4d6b60]">还没有联机好友——加个好友再来邀请</p>}
          {friends.map((f) => {
            const profile = f as { userId: string; nickname?: string; avatar?: string; online?: boolean };
            return (
              <button
                key={f.userId}
                type="button"
                disabled={busy}
                onClick={() => { void onlineApi.gameInvite(room.id, f.userId).then(() => onToast('邀请已送达')).catch((e: Error) => onToast(e.message)); }}
                className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 active:bg-black/5 disabled:opacity-50 dark:active:bg-white/5"
              >
                <AvatarImg src={profile.avatar} name={profile.nickname ?? '好友'} size={42} shape="circle" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold text-[#17322a] dark:text-[#e6f4ee]">{profile.nickname ?? '好友'}</div>
                  <div className="text-[11px] text-[#4d6b60]">{profile.online ? '在线' : '离线（会收到推送）'}</div>
                </div>
                <span className={`rounded-full px-3.5 py-1 text-[12px] font-bold ${GREEN_BTN}`}>邀请</span>
              </button>
            );
          })}
          <div className={`mt-3 px-2 pb-1 text-[12px] font-bold ${INK}`}>AI 好友</div>
          {chars.length === 0 && <p className="py-2 text-center text-[12px] text-[#4d6b60]">微信里还没有 AI 角色——去联系人里创建一个吧</p>}
          {chars.map((c) => (
            <button key={c.id} type="button" disabled={busy} onClick={() => onAddAi(c)} className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 active:bg-black/5 disabled:opacity-50 dark:active:bg-white/5">
              <AvatarImg src={c.avatar} name={displayNameOf(c)} size={42} shape="circle" noText={!c.avatar} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-[#17322a] dark:text-[#e6f4ee]">{displayNameOf(c)}</div>
                <div className="truncate text-[11px] text-[#4d6b60]">{c.persona?.slice(0, 30) ?? ''}</div>
              </div>
              <span className={`rounded-full px-3.5 py-1 text-[12px] font-bold ${GREEN_BTN}`}>邀请</span>
            </button>
          ))}
          <div className="h-2" />
        </div>
      </div>
    </div>
  );
}

// ---------------- 对局 ----------------
function RoomGame({ room, onToast, onExit }: { room: GameRoomView; onToast: (m: string) => void; onExit: () => void }) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const resolveMember = useResolveMember();
  const dg = room.dg;
  const members = useMemo(() => [...room.members].sort((a, b) => a.seat - b.seat), [room.members]);
  const myMember = members.find((m) => m.isMe) ?? null;
  const myAi = members.filter((m) => m.kind === 'ai' && m.mine);
  const convKey = `k:${room.id}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];

  const drawer = dg?.drawerRowId ? members.find((m) => m.id === dg.drawerRowId) ?? null : null;
  const iAmDrawer = !!drawer && !!myMember && drawer.id === myMember.id;
  const drawerIsMyAi = !!drawer && drawer.kind === 'ai' && drawer.mine;
  const guesser = dg?.guesserRowId ? members.find((m) => m.id === dg.guesserRowId) ?? null : null;
  const iAmGuesser = !!guesser && !!myMember && guesser.id === myMember.id;
  const guesserIsMyAi = !!guesser && guesser.kind === 'ai' && guesser.mine;

  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState('');
  /** 画者本地乐观笔（pointerup 已上报、SSE 还没回声的那几笔） */
  const [pendingStrokes, setPendingStrokes] = useState<Array<{ c: number; w: number; p: number[] }>>([]);
  const [color, setColor] = useState(0);
  const [width, setWidth] = useState(1);
  const [diceShow, setDiceShow] = useState<{ seq: number; name: string } | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());

  // 当前阶段剩余秒（500ms 心跳）
  const phase = dg?.phase ?? 'roles';
  const limit = DG_PHASE_SECONDS[phase] ?? 60;
  const leftSec = dg ? Math.max(0, limit - Math.floor((nowTick - dg.phaseAt) / 1000)) : 0;
  useEffect(() => {
    const iv = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => window.clearInterval(iv);
  }, []);

  useEffect(() => { ensureDgAudio(); }, []);

  // 离开（先把对局记忆写进 AI 的记忆库，再退房）
  const leave = useCallback(async (): Promise<void> => {
    const logs = room.dg?.roundLog ?? [];
    const others = members.filter((m) => !m.isMe).map((m) => resolveMember(m).name).join('、');
    const summary = logs.length > 0
      ? `和${others}一起玩了你画我猜，打了${logs.length}轮：${logs.slice(-3).map((l) => `第${l.round}轮「${l.word}」${l.winnerName ? `被${l.winnerName}猜中` : '没人猜中'}`).join('、')}`
      : `和${others}一起开了你画我猜房间`;
    const owner = await ownerRealName().catch(() => '');
    for (const a of myAi) {
      if (!a.localCharId && !a.snapshot) continue;
      gameMemoryWrite({ id: a.id, name: a.name, localCharId: a.localCharId, snapshot: a.snapshot }, { gameName: '你画我猜', ownerName: owner, summary, roomId: room.id });
    }
    try { await onlineApi.gameLeave(room.id); } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
    onExit();
  }, [room, members, myAi, resolveMember, onExit]);

  /** 阶段翻转的音效/触感 */
  const lastPhaseSeqRef = useRef('');
  useEffect(() => {
    if (!dg) return;
    const key = `${room.seed}:${dg.turnSeq}`;
    if (lastPhaseSeqRef.current === key) return;
    lastPhaseSeqRef.current = key;
    if (phase === 'wordPick') { SND_PICK(); if (iAmDrawer || drawerIsMyAi) hapticStone(); }
    if (phase === 'reveal') { hapticSpin(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dg?.turnSeq, phase]);

  // 骰子动画（diceSeq 变化触发；摇 2.2s 落定）
  const lastDiceSeqRef = useRef(0);
  useEffect(() => {
    if (!dg || dg.diceSeq <= 0 || dg.diceSeq === lastDiceSeqRef.current) return;
    lastDiceSeqRef.current = dg.diceSeq;
    const target = dg.diceRowId ? members.find((m) => m.id === dg.diceRowId) : null;
    if (!target) return;
    SND_DICE();
    setDiceShow({ seq: dg.diceSeq, name: resolveMember(target).name });
    const t = window.setTimeout(() => { setDiceShow(null); hapticSpin(); }, 2200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dg?.diceSeq]);

  /** 行动统一出口：响应带回最新房态直接覆盖 store（不等 SSE） */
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

  // ---------- 真人交互 ----------
  const pickRole = (pref: 'draw' | 'guess'): void => {
    if (!myMember || busy) return;
    void act(() => onlineApi.gameDgRole(room.id, myMember.id, pref));
  };

  const pickWord = (index: number): void => {
    if (!myMember || busy) return;
    void act(() => onlineApi.gameDgPickWord(room.id, myMember.id, index));
  };

  const sendGuessOrChat = (): void => {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    if (iAmGuesser && myMember && phase === 'drawing') {
      setBusy(true);
      void act(() => onlineApi.gameDgGuess(room.id, myMember.id, text)).then((r) => {
        setBusy(false);
        const res = r as { close?: boolean; wrong?: boolean; exact?: boolean } | null;
        if (res?.close) { onToast('就差一点点！接着猜'); SND_WRONG(); }
        else if (res?.wrong) { onToast('没猜对，换下一位猜'); SND_WRONG(); }
        else if (res?.exact) { SND_RIGHT(); hapticWin(); }
      });
    } else {
      void onlineApi.gameChatSend(room.id, 'text', text)
        .then((r) => { useOnline.getState().appendMsg(r.message); })
        .catch(() => onToast('发送失败'));
    }
  };

  const passGuess = (): void => {
    if (!iAmGuesser || !myMember || busy) return;
    void act(() => onlineApi.gameDgPass(room.id, myMember.id));
  };

  const nextRound = (): void => {
    if (busy) return;
    void act(() => onlineApi.gameDgNext(room.id)).then(() => SND_NEXT());
  };

  // ---------- 画板（真人画者）：方画布等比，全员观感一致 ----------
  const boardBoxRef = useRef<HTMLDivElement | null>(null);
  const [boardSize, setBoardSize] = useState(300);
  useEffect(() => {
    const el = boardBoxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setBoardSize(Math.max(160, Math.floor(Math.min(r.width, r.height))));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef<number[] | null>(null);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  /** 服务端笔迹 + 本地乐观笔迹 → 全量重绘（透明底；纸张/AI 图由下层元素显示） */
  const allStrokes = useMemo(() => [...(dg?.strokes ?? []), ...pendingStrokes], [dg?.strokes, pendingStrokes]);

  // 状态回声赶上来 → 清本地乐观笔
  useEffect(() => { setPendingStrokes([]); }, [dg?.turnSeq, phase]);

  const redraw = useCallback((): void => {
    const cv = canvasRef.current;
    if (!cv) return;
    const g = cv.getContext('2d');
    if (!g) return;
    const W = cv.width;
    const H = cv.height;
    g.clearRect(0, 0, W, H);
    for (const s of allStrokes) {
      g.strokeStyle = DG_COLORS[s.c] ?? DG_COLORS[0];
      g.lineWidth = (DG_WIDTHS[s.w] ?? 6) * (W / 640);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      for (let i = 0; i + 1 < s.p.length; i += 2) {
        const x = (s.p[i] / 1000) * W;
        const y = (s.p[i + 1] / 1000) * H;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
  }, [allStrokes]);

  useEffect(() => { redraw(); }, [redraw, dg?.drawerImg, room.seed]);

  const canvasPos = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const cv = canvasRef.current;
    if (!cv) return { x: 0, y: 0 };
    const r = cv.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1000, Math.round(((e.clientX - r.left) / r.width) * 1000))),
      y: Math.max(0, Math.min(1000, Math.round(((e.clientY - r.top) / r.height) * 1000))),
    };
  };

  const onCanvasDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!iAmDrawer || phase !== 'drawing') return;
    ensureDgAudio();
    const p = canvasPos(e);
    drawingRef.current = [p.x, p.y];
    lastPtRef.current = p;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
  };
  const onCanvasMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const pts = drawingRef.current;
    if (!pts || !iAmDrawer || phase !== 'drawing') return;
    const p = canvasPos(e);
    const last = lastPtRef.current ?? p;
    if (Math.abs(p.x - last.x) + Math.abs(p.y - last.y) < 6) return;
    pts.push(p.x, p.y);
    lastPtRef.current = p;
    redraw();
    if (pts.length > 400) onCanvasUp(e);
  };
  const onCanvasUp = (e?: React.PointerEvent<HTMLCanvasElement>): void => {
    const pts = drawingRef.current;
    drawingRef.current = null;
    lastPtRef.current = null;
    if (!pts || !iAmDrawer || phase !== 'drawing') return;
    if (pts.length < 4) return;
    const stroke = { c: color, w: width, p: pts };
    setPendingStrokes((s) => [...s, stroke]);
    redraw();
    void onlineApi.gameDgStroke(room.id, stroke)
      .then((r) => { const fresh = (r as { room?: GameRoomView }).room; if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh); })
      .catch(() => onToast('这一笔没送出去（网络）'));
    hapticStone();
  };
  useEffect(() => () => onCanvasUp(), []); // 卸载兜底收笔

  const undoStroke = (): void => {
    if (!iAmDrawer) return;
    void onlineApi.gameDgDrawOps(room.id, 'undo').catch(() => undefined);
  };
  const clearCanvas = (): void => {
    if (!iAmDrawer) return;
    void onlineApi.gameDgDrawOps(room.id, 'clear').catch(() => undefined);
  };

  // ---------- AI 代跑看门狗（归属我的 AI：选边 / 挑词 / 作画 / 猜词） ----------
  const aiPendingRef = useRef<Map<string, { key: string; timer: number }>>(new Map());
  const describedRef = useRef<Set<string>>(new Set());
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

  // ① AI 选边（roles，归属我的 AI 还没选）
  useEffect(() => {
    if (phase !== 'roles') return;
    const pool = myAi.filter((a) => !dg?.prefs?.[a.id]);
    for (const a of pool) {
      scheduleAi(a.id, `role-${room.seed}`, 1200 + Math.random() * 1600, () => {
        const z = useOnline.getState().gameRoom;
        if (!z || z.id !== room.id || z.dg?.phase !== 'roles' || z.dg.prefs?.[a.id]) return;
        void (async () => {
          const owner = await ownerRealName().catch(() => '');
          const pick = await gameDgRolePick({ id: a.id, name: a.name, localCharId: a.localCharId, snapshot: a.snapshot }, { ownerName: owner });
          const pref = pick === 'draw' || pick === 'guess' ? pick : (Math.random() < 0.5 ? 'draw' : 'guess');
          await onlineApi.gameDgRole(room.id, a.id, pref).catch(() => undefined);
        })();
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, dg?.turnSeq, room.seed]);

  // ② AI 挑词（wordPick，画者是我拥有的 AI）
  useEffect(() => {
    if (phase !== 'wordPick' || !drawerIsMyAi || !drawer) return;
    scheduleAi(drawer.id, `word-${room.seed}-${dg?.round}`, 1500 + Math.random() * 1500, () => {
      const z = useOnline.getState().gameRoom;
      const cands = z?.dg?.candidates ?? [];
      if (!z || z.id !== room.id || z.dg?.phase !== 'wordPick' || cands.length === 0) return;
      void (async () => {
        const owner = await ownerRealName().catch(() => '');
        const idx = await gameDgWordPick(
          { id: drawer.id, name: drawer.name, localCharId: drawer.localCharId, snapshot: drawer.snapshot },
          cands.map((c) => c.w),
          { ownerName: owner },
        );
        const finalIdx = idx >= 0 && idx < cands.length ? idx : Math.floor(cands.length / 2);
        await onlineApi.gameDgPickWord(room.id, drawer.id, finalIdx).catch(() => undefined);
      })();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, drawerIsMyAi, drawer?.id, dg?.turnSeq]);

  // ③ AI 作画（drawing，画者是我拥有的 AI）：生图模型 → 真涂鸦；没配/失败 → 嘴画（按人设写描述）
  useEffect(() => {
    if (phase !== 'drawing' || !drawerIsMyAi || !drawer || !dg?.word) return;
    const roundKey = `${room.seed}:${dg.round}`;
    scheduleAi(drawer.id, `draw-${roundKey}`, 1800 + Math.random() * 1500, () => {
      const z = useOnline.getState().gameRoom;
      if (!z || z.id !== room.id || z.dg?.phase !== 'drawing' || z.dg.drawerRowId !== drawer.id) return;
      const word = z.dg?.word ?? dg.word;
      void (async () => {
        const owner = await ownerRealName().catch(() => '');
        const cfg = useSettings.getState().imgGenConfig;
        if (imgGenConfigReady(cfg)) {
          try {
            const raw = await Promise.race([
              generateFreePhoto(cfg, `儿童蜡笔简笔画涂鸦：${word}。简单干净的白色背景，粗黑线条，一笔画风格，元素单一容易辨认，不要出现文字`),
              new Promise<null>((r) => window.setTimeout(() => r(null), 50_000)),
            ]);
            if (raw) {
              const small = await downsizeImage(raw, 512, 0.72);
              const ok = await onlineApi.gameDgImage(room.id, small).then(() => true).catch(() => false);
              if (ok) {
                describedRef.current.add(roundKey);
                // 画完还嘚瑟一句（60%）
                if (Math.random() < 0.6) {
                  const seg = pickTableTalk('dgStart');
                  if (seg) await onlineApi.gameChatSendAi(room.id, drawer.id, 'text', seg).then((r) => useOnline.getState().appendMsg(r.message)).catch(() => undefined);
                }
                return;
              }
            }
          } catch { /* 生图失败 → 嘴画 */ }
        }
        // 嘴画模式：按人设写 1~2 段不泄题的描述发到房间聊天
        if (describedRef.current.has(roundKey)) return;
        describedRef.current.add(roundKey);
        const segs = await gameDgDescribe({ id: drawer.id, name: drawer.name, localCharId: drawer.localCharId, snapshot: drawer.snapshot }, word, { ownerName: owner });
        for (const s of segs) {
          await onlineApi.gameChatSendAi(room.id, drawer.id, 'text', s).then((r) => useOnline.getState().appendMsg(r.message)).catch(() => undefined);
          await new Promise((r) => setTimeout(r, 2600));
        }
      })();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, drawerIsMyAi, drawer?.id, dg?.round, dg?.turnSeq]);

  // ④ AI 猜词（drawing，当前猜者是我拥有的 AI）：识图（或聊天模型直看）→ 按人设出词
  useEffect(() => {
    if (phase !== 'drawing' || !guesserIsMyAi || !guesser) return;
    scheduleAi(guesser.id, `guess-${room.seed}-${dg?.guessSeq}`, 2600 + Math.random() * 2400, () => {
      const z = useOnline.getState().gameRoom;
      if (!z || z.id !== room.id || z.dg?.phase !== 'drawing' || z.dg.guesserRowId !== guesser.id) return;
      void (async () => {
        const owner = await ownerRealName().catch(() => '');
        const hint = z.dg?.wordHint ?? '';
        const wrongWords = (z.dg?.wrongs ?? []).map((w) => w.text);
        let desc = '';
        try {
          const canvasContent = (z.dg?.strokes?.length ?? 0) > 0 || !!z.dg?.drawerImg;
          if (canvasContent) {
            const snap = await snapshotCanvas(z.dg?.strokes ?? [], z.dg?.drawerImg ?? null);
            if (snap) {
              desc = await Promise.race([
                describeImagesAuto(useSettings.getState().visionConfig, { images: [snap], text: '这是你画我猜游戏里的一幅画（可能有简笔线条或涂鸦图），简要描述画了什么。' }),
                new Promise<string>((r) => window.setTimeout(() => r(''), 15_000)),
              ]);
            }
          }
        } catch { desc = ''; }
        const w = await gameDgGuessWord(
          { id: guesser.id, name: guesser.name, localCharId: guesser.localCharId, snapshot: guesser.snapshot },
          { desc, hint, wrongWords, ownerName: owner },
        );
        if (!w) return;
        const r = await onlineApi.gameDgGuess(room.id, guesser.id, w).catch(() => null);
        if (r) {
          const fresh = (r as { room?: GameRoomView }).room;
          if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
        }
        const res = r as { close?: boolean; wrong?: boolean } | null;
        if (res?.close) {
          await onlineApi.gameChatSendAi(room.id, guesser.id, 'text', pickTableTalk('dgClose')).then((m) => useOnline.getState().appendMsg(m.message)).catch(() => undefined);
        } else if (res?.wrong && Math.random() < 0.5) {
          await onlineApi.gameChatSendAi(room.id, guesser.id, 'text', pickTableTalk('dgWrong')).then((m) => useOnline.getState().appendMsg(m.message)).catch(() => undefined);
        }
      })();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, guesserIsMyAi, guesser?.id, dg?.guessSeq, dg?.turnSeq]);

  // ⑤ 阶段看门狗（谁都能兜底：roles 60s 补位 / wordPick 45s 代挑 / drawing 90s 收流 / reveal 12s 下一轮）
  // 时序对齐：服务端认 ≥ limit-1.5s，客户端在 ≥ limit-1.2s 才开火（余量 300ms 防时钟微差）；
  // 被拒（还没到点/已被别人推进但状态没跟上）→ 清守卫键，500ms 心跳下一轮重试——绝不卡死。
  const timeupGuardRef = useRef('');
  useEffect(() => {
    if (!dg || room.status !== 'playing') return;
    const elapsed = nowTick - dg.phaseAt;
    if (elapsed < (DG_PHASE_SECONDS[phase] - 1.2) * 1000) return;
    const key = `${room.seed}:${dg.turnSeq}`;
    if (timeupGuardRef.current === key) return;
    timeupGuardRef.current = key;
    const call = phase === 'reveal' ? onlineApi.gameDgNext(room.id) : onlineApi.gameDgTimeup(room.id);
    void call.then((r) => {
      const rr = r as { error?: string; room?: GameRoomView };
      if (rr.error && !rr.room) {
        timeupGuardRef.current = ''; // 被服务端拒绝（还没到点）→ 下一跳重试
        return;
      }
      const fresh = rr.room;
      if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
    }).catch(() => { timeupGuardRef.current = ''; });
  }, [nowTick, dg, phase, room.id, room.seed, room.status]);

  // ⑥ AI 房内聊天（最后一条是真人 → 按人设回）
  const chatLast = msgs[msgs.length - 1];
  const buildAiCtx = useCallback((sp: GameMemberView): { roster: string; history: GameChatMsg[]; gameContext: string } => {
    const roster = members.map((m) => resolveMember(m).name).join('、');
    const history: GameChatMsg[] = msgs.slice(-20).map((m) => ({
      name: m.senderName, text: m.content,
      from: m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system',
    }));
    const parts: string[] = [];
    if (dg) {
      parts.push(`第${dg.round}轮，当前阶段：${phase === 'roles' ? '选边中（想画/想猜）' : phase === 'wordPick' ? '画者挑词中' : phase === 'drawing' ? '画者在画，猜者轮流猜' : '亮词回顾'}`);
      if (drawer) parts.push(`画者是${resolveMember(drawer).name}${drawer.id === sp.id ? '（就是你自己）' : ''}`);
      if (guesser) parts.push(`当前该${resolveMember(guesser).name}猜`);
      if (dg.wordHint && drawer?.id !== sp.id) parts.push(`词面提示：${dg.wordHint}`);
      if (sp.id === drawer?.id && dg.word) parts.push(`你拿到的词是「${dg.word}」，千万别说出来`);
    }
    return { roster, history, gameContext: parts.join('；') };
  }, [members, msgs, dg, phase, drawer, guesser, resolveMember]);

  const sendAiSegments = useCallback(async (sp: GameMemberView, segs: string[]): Promise<void> => {
    for (let i = 0; i < segs.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 500 + Math.random() * 500));
      try {
        const r = await onlineApi.gameChatSendAi(room.id, sp.id, 'text', segs[i]);
        useOnline.getState().appendMsg(r.message);
      } catch { /* 发送失败静默 */ }
    }
  }, [room.id]);

  useEffect(() => {
    if (!chatLast || chatLast.senderKind !== 'user') return;
    const pool = myAi.filter((a) => a.localCharId || a.snapshot);
    if (pool.length === 0) return;
    const mentioned = pool.filter((a) => chatLast.content.includes(`@${resolveMember(a).name}`));
    const speakers = mentioned.length > 0 ? mentioned.slice(0, 1) : (Math.random() < 0.7 ? [pool[Math.floor(Math.random() * pool.length)]] : []);
    for (const sp of speakers) {
      void (async () => {
        await new Promise((r) => setTimeout(r, 1000 + Math.random() * 1500));
        const { roster, history, gameContext } = buildAiCtx(sp);
        const segs = await gameAiChatReply(
          { id: sp.id, name: sp.name, localCharId: sp.localCharId, snapshot: sp.snapshot },
          { gameName: '你画我猜', gameContext, history, trigger: { name: chatLast.senderName, text: chatLast.content, from: 'user' }, roster },
        );
        await sendAiSegments(sp, segs);
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatLast?.id]);

  // ⑦ 阶段插话（轮到 AI 猜/当画者 / 亮词）——低概率快语
  const talkGuardRef = useRef('');
  useEffect(() => {
    if (!dg) return;
    const key = `${room.seed}:${dg.turnSeq}`;
    if (talkGuardRef.current === key) return;
    const pool = myAi.filter((a) => a.localCharId || a.snapshot);
    if (pool.length === 0) return;
    const kindPool: Array<'dgDrawTurn' | 'dgGuessTurn' | 'dgReveal'> = [];
    if (phase === 'drawing' && drawerIsMyAi) kindPool.push('dgDrawTurn');
    if (phase === 'drawing' && guesserIsMyAi) kindPool.push('dgGuessTurn');
    if (phase === 'reveal') kindPool.push('dgReveal');
    if (kindPool.length === 0 || Math.random() > 0.45) { talkGuardRef.current = key; return; }
    talkGuardRef.current = key;
    const kind = kindPool[Math.floor(Math.random() * kindPool.length)];
    const sp = pool[Math.floor(Math.random() * pool.length)];
    const line = pickTableTalk(kind);
    if (line) void sendAiSegments(sp, [line]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dg?.turnSeq, phase]);

  // ---------- 渲染 ----------
  const seatRows = members.map((m) => ({ m, r: resolveMember(m) }));
  const phaseTitle = phase === 'roles' ? '选边' : phase === 'wordPick' ? '挑词' : phase === 'drawing' ? '作画 · 轮流猜' : '亮词';
  const wrongs = (dg?.wrongs ?? []).slice(-3);
  const myPick = myMember ? dg?.prefs?.[myMember.id] : undefined;
  const lastLog = dg?.roundLog?.[dg.roundLog.length - 1] ?? null;

  return (
    <div className="flex h-full flex-col pt-[54px]">
      {/* 顶栏 */}
      <IOSNavBar
        title={`你画我猜 · 第${dg?.round ?? 1}轮`}
        large={false}
        transparent
        left={<button type="button" onClick={() => void leave()} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-semibold text-[#0b5c46] dark:text-[#7fe0c3]"><LogOut className="h-3.5 w-3.5" />退出房间</button>}
        right={<span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${GREEN_SOFT}`}>{phaseTitle}</span>}
      />
      {/* 成员条 */}
      <div className="thin-scrollbar flex shrink-0 items-center gap-2 overflow-x-auto px-4 pb-1.5">
        {seatRows.map(({ m, r }) => {
          const isDrawer = drawer?.id === m.id;
          const isGuesser = guesser?.id === m.id && phase === 'drawing';
          return (
            <div key={m.id} className={`flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1.5 ${isGuesser ? 'bg-[#f0b429]/25 ring-1 ring-[#d9a53d]' : GLASS_SOFT}`}>
              <span className="relative">
                <AvatarImg src={r.avatar} name={r.name} size={30} shape="circle" noText={r.noText} />
                {isDrawer && <span className="absolute -bottom-0.5 -right-1 grid h-4 w-4 place-items-center rounded-full bg-[#0d9488] text-[8px] text-white shadow"><Brush className="h-2.5 w-2.5" /></span>}
              </span>
              <span className="flex max-w-[64px] flex-col leading-tight">
                <span className={`truncate text-[11px] font-bold ${INK}`}>{r.name}</span>
                <span className="text-[9.5px] font-semibold text-[#0d9488]">{m.score} 分</span>
              </span>
              {isGuesser && <span className="h-1.5 w-1.5 rounded-full bg-[#d9a53d]" style={{ animation: 'dgPulse 1s ease-in-out infinite' }} />}
            </div>
          );
        })}
      </div>
      {/* 画板卡（方画布等比：取容器短边，全员观感一致） */}
      <div ref={boardBoxRef} className="relative mx-3 mb-1 flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-3xl shadow-[0_10px_30px_rgba(20,80,60,0.16)]" style={{ background: '#fdfcf7' }}>
        <div className="relative shrink-0 overflow-hidden rounded-2xl" style={{ width: boardSize, height: boardSize }}>
          {/* AI 涂鸦图（画者=AI 时它就是「画」） */}
          {dg?.drawerImg && <img id="dg-drawer-img" src={dg.drawerImg} alt="AI 画者的涂鸦" className="absolute inset-0 h-full w-full object-contain" />}
          {/* 画布（透明底，笔迹叠在涂鸦图上） */}
          <canvas
            ref={canvasRef}
            width={640}
            height={640}
            className={`absolute inset-0 ${iAmDrawer && phase === 'drawing' ? 'touch-none' : 'pointer-events-none'}`}
            style={{ width: boardSize, height: boardSize }}
            onPointerDown={onCanvasDown}
            onPointerMove={onCanvasMove}
            onPointerUp={onCanvasUp}
            onPointerCancel={onCanvasUp}
          />
          {/* roles 选边 */}
          {phase === 'roles' && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 px-4" style={{ background: '#fdfcf7' }}>
              <p className={`text-center text-[13.5px] font-bold ${INK}`}>{myPick ? '你选好了，等其他成员…' : '这一轮你想画还是想猜？'}</p>
              {!myPick && myMember && (
                <div className="flex gap-3">
                  <button type="button" onClick={() => pickRole('draw')} className={`flex w-[96px] flex-col items-center gap-1.5 rounded-2xl py-3.5 text-[14px] font-bold ${GREEN_BTN}`}>
                    <Brush className="h-6 w-6" /> 我想画
                  </button>
                  <button type="button" onClick={() => pickRole('guess')} className={`flex w-[96px] flex-col items-center gap-1.5 rounded-2xl py-3.5 text-[14px] font-bold text-[#0b7a5c] ${GLASS}`}>
                    <Search className="h-6 w-6" /> 我想猜
                  </button>
                </div>
              )}
              {/* 大家的选择 */}
              <div className="flex max-w-[300px] flex-wrap items-center justify-center gap-1.5">
                {seatRows.map(({ m, r }) => {
                  const p = dg?.prefs?.[m.id];
                  return (
                    <span key={m.id} className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold ${p ? 'bg-[#0d9488]/12 text-[#0b7a5c]' : 'bg-black/5 text-[#4d6b60] dark:bg-white/10 dark:text-[#a9c4ba]'}`}>
                      <span className="truncate">{r.name}</span>
                      {p === 'draw' ? '· 画' : p === 'guess' ? '· 猜' : '· 选ing'}
                    </span>
                  );
                })}
              </div>
              <p className={`text-center text-[10.5px] ${INK_SOFT}`}>都选猜（或多人想画）就摇骰子定画者</p>
            </div>
          )}
          {/* wordPick 挑词 */}
          {phase === 'wordPick' && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 px-4" style={{ background: 'rgba(253,252,247,0.96)' }}>
              {iAmDrawer && (dg?.candidates?.length ?? 0) > 0 ? (
                <>
                  <p className={`text-[13px] font-bold ${INK}`}>挑一个词开画（只你看得到，别念出来）</p>
                  <div className="flex w-full max-w-[280px] flex-col gap-1.5">
                    {dg!.candidates.map((c, i) => (
                      <button key={c.w} type="button" onClick={() => pickWord(i)} className={`flex items-center justify-between rounded-2xl px-4 py-2.5 text-[14.5px] font-bold ${GREEN_BTN}`}>
                        <span>{c.w}</span>
                        <span className="text-[11px] font-semibold opacity-80">{c.c}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="grid h-12 w-12 place-items-center rounded-full bg-[#0d9488]/10"><Brush className="h-6 w-6 animate-pulse text-[#0d9488]" /></div>
                  <p className={`text-[13px] font-semibold ${INK}`}>{drawer ? `${resolveMember(drawer).name} 正在挑词…` : '画者正在挑词…'}</p>
                  <p className={`text-[10.5px] ${INK_SOFT}`}>{leftSec}s 没挑系统替 TA 挑</p>
                </>
              )}
            </div>
          )}
          {/* reveal 亮词卡 */}
          {phase === 'reveal' && (
            <div className="absolute inset-0 z-20 flex items-center justify-center px-5" style={{ background: 'rgba(14,32,25,0.45)' }}>
              <div className="w-full max-w-[280px] rounded-3xl bg-[#fdfcf7] p-5 text-center shadow-2xl" style={{ animation: 'dgPopIn .22s ease-out both' }}>
                <p className={`text-[12px] font-semibold ${INK_SOFT}`}>第{dg?.round}轮 · 答案</p>
                <p className="mt-1 text-[25px] font-black tracking-wide text-[#0d9488]">{lastLog?.word ?? dg?.word ?? '—'}</p>
                <p className={`mt-1.5 text-[13px] font-semibold ${INK}`}>
                  {lastLog?.winnerName ? `${lastLog.winnerName} 猜中 +3 · 画者 +2` : '没人猜中，白画了'}
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                  {seatRows.map(({ m, r }) => (
                    <span key={m.id} className="rounded-full bg-[#0d9488]/10 px-2 py-1 text-[11px] font-semibold text-[#0b7a5c]">{r.name} {m.score}分</span>
                  ))}
                </div>
                <button type="button" onClick={nextRound} className={`mt-4 flex w-full items-center justify-center gap-2 rounded-2xl py-2.5 text-[14.5px] font-bold ${GREEN_BTN}`}>
                  <Play className="h-4 w-4" /> 下一轮（{Math.max(0, leftSec)}s 自动）
                </button>
              </div>
            </div>
          )}
          {/* 骰子动画 */}
          {diceShow && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5" style={{ background: 'rgba(14,32,25,0.6)' }}>
              <Dices className="h-14 w-14 text-white" style={{ animation: 'dgDiceRoll .5s linear infinite' }} />
              <p className="text-[14px] font-bold text-white">都想猜？骰子定画者——</p>
              <p className="text-[19px] font-black text-[#7fe0c3]">{diceShow.name} 来画！</p>
            </div>
          )}
          {/* 猜次提示 */}
          {phase === 'drawing' && guesser && !diceShow && (
            <span className="absolute bottom-2.5 left-2.5 z-10 rounded-full bg-[#17322a]/85 px-2.5 py-1 text-[11px] font-semibold text-white">
              {iAmGuesser ? '轮到你猜！输入框直接答' : `轮到 ${resolveMember(guesser).name} 猜`}
            </span>
          )}
        </div>
        {/* 词面/计时条（横贯画板卡） */}
        {phase !== 'roles' && (
          <div className="absolute left-2.5 right-2.5 top-2.5 z-10 flex items-center justify-between gap-2">
            <span className={`flex max-w-[58%] items-center gap-1.5 truncate rounded-full px-3 py-1 text-[12px] font-bold shadow ${iAmDrawer && dg?.word ? 'bg-[#17322a] text-white' : 'bg-white/88 text-[#17322a]'}`}>
              {drawer && <span className="shrink-0 text-[#0d9488]">{resolveMember(drawer).name}</span>}
              <span className="truncate">{iAmDrawer && dg?.word ? `画「${dg.word}」` : drawerIsMyAi && dg?.word ? 'TA 正在画' : (dg?.wordHint ?? '等画者拿词…')}</span>
            </span>
            <span className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-black tabular-nums shadow ${leftSec <= 10 ? 'bg-[#e5484d] text-white' : 'bg-white/88 text-[#17322a]'}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-[#0d9488]" style={{ animation: 'dgPulse 1s ease-in-out infinite' }} />{leftSec}s
            </span>
          </div>
        )}
      </div>
      {/* 画者工具条（只有我是画者 + drawing 阶段） */}
      {iAmDrawer && phase === 'drawing' && (
        <div className="mx-3 mt-1.5 flex shrink-0 items-center gap-1.5 overflow-x-auto">
          {DG_COLORS.map((c, i) => (
            <button key={c} type="button" aria-label={`颜色${i + 1}`} onClick={() => setColor(i)} className={`h-7 w-7 shrink-0 rounded-full shadow transition-transform ${color === i ? 'scale-110 ring-2 ring-[#0d9488] ring-offset-1' : ''}`} style={{ background: c }} />
          ))}
          <span className="mx-0.5 h-5 w-px shrink-0 bg-black/10 dark:bg-white/15" />
          {DG_WIDTHS.map((w, i) => (
            <button key={w} type="button" aria-label={`线宽${i + 1}`} onClick={() => setWidth(i)} className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${width === i ? 'bg-[#0d9488]/15 ring-1 ring-[#0d9488]' : 'bg-black/5 dark:bg-white/10'}`}>
              <span className="rounded-full bg-[#1f2937] dark:bg-white/85" style={{ width: w + 1.5, height: w + 1.5 }} />
            </button>
          ))}
          <span className="mx-0.5 h-5 w-px shrink-0 bg-black/10 dark:bg-white/15" />
          <button type="button" aria-label="撤销一笔" onClick={undoStroke} className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-black/5 dark:bg-white/10"><Undo2 className="h-4 w-4 text-[#17322a] dark:text-[#e6f4ee]" /></button>
          <button type="button" aria-label="清空画布" onClick={clearCanvas} className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-black/5 dark:bg-white/10"><Trash2 className="h-4 w-4 text-[#17322a] dark:text-[#e6f4ee]" /></button>
        </div>
      )}
      {/* 猜错记录 */}
      {wrongs.length > 0 && (
        <div className="mx-3 mt-1.5 flex shrink-0 items-center gap-1.5 overflow-x-auto">
          {wrongs.map((w, i) => {
            const owner = members.find((m) => m.id === w.rowId);
            return (
              <span key={`${w.text}-${i}`} className="shrink-0 rounded-full bg-[#e5484d]/10 px-2 py-1 text-[10.5px] font-semibold text-[#b3363a] dark:bg-[#e5484d]/20 dark:text-[#f3a2a4]">
                {owner ? resolveMember(owner).name : '？'}猜「{w.text}」
              </span>
            );
          })}
        </div>
      )}
      {/* 聊天历史（左右相对：我右/别人左） */}
      <div className="mx-3 mt-1.5 flex min-h-[54px] shrink-0 flex-col justify-end gap-[3px] overflow-hidden">
        {msgs.filter((m) => m.kind !== 'system').slice(-4).map((m) => {
          const isMine = m.senderKind === 'user' && m.senderId === myUserId;
          const member = m.senderKind === 'user' ? members.find((x) => x.kind === 'user' && x.userId === m.senderId) : members.find((x) => x.id === m.senderId);
          const name = member ? resolveMember(member).name : m.senderName;
          return (
            <div key={m.id} className={`flex w-full ${isMine ? 'justify-end' : 'justify-start'}`}>
              <span className={`max-w-[86%] truncate text-[11.5px] font-medium ${isMine ? 'font-semibold text-[#0b5c46] dark:text-[#7fe0c3]' : 'text-[#406054] dark:text-[#c4d9d0]'}`}>
                {isMine ? m.content : <><b className="font-bold text-[#0d9488]">{name}</b>：{m.content}</>}
              </span>
            </div>
          );
        })}
      </div>
      {/* 输入行（我的猜次 = 猜词；否则闲聊） */}
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-3 pt-1.5">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') sendGuessOrChat(); }}
          placeholder={iAmGuesser && phase === 'drawing' ? '轮到你猜！输入答案…' : '房间聊天…'}
          maxLength={40}
          className={`min-w-0 flex-1 rounded-full border border-[#0d9488]/15 bg-white px-4 py-2 text-[13px] text-[#17322a] outline-none focus:border-[#12a277]/50 dark:bg-[#1a241f] dark:text-[#e6f4ee] ${iAmGuesser && phase === 'drawing' ? 'ring-2 ring-[#f0b429]/70' : ''}`}
        />
        {iAmGuesser && phase === 'drawing' && (
          <button type="button" aria-label="猜不出，过" onClick={passGuess} className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-black/5 px-3 text-[12px] font-semibold text-[#406054] dark:bg-white/10 dark:text-[#c4d9d0]">
            <SkipForward className="h-3.5 w-3.5" /> 过
          </button>
        )}
        <button type="button" aria-label="发送" onClick={sendGuessOrChat} className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${GREEN_BTN}`}>
          <Send className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

// ---------------- 小工具 ----------------
/** 画布快照（AI 猜者识图用）：离屏 480×480，白底 + 涂鸦图 + 笔迹 */
async function snapshotCanvas(strokes: Array<{ c: number; w: number; p: number[] }>, img: string | null): Promise<string | null> {
  try {
    const cv = document.createElement('canvas');
    cv.width = 480;
    cv.height = 480;
    const g = cv.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#fdfcf7';
    g.fillRect(0, 0, 480, 480);
    if (img) {
      const el = await new Promise<HTMLImageElement | null>((resolve) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = img;
      });
      if (el) {
        const scale = Math.max(480 / el.naturalWidth, 480 / el.naturalHeight);
        const w = el.naturalWidth * scale;
        const h = el.naturalHeight * scale;
        g.drawImage(el, (480 - w) / 2, (480 - h) / 2, w, h);
      }
    }
    for (const s of strokes) {
      g.strokeStyle = DG_COLORS[s.c] ?? DG_COLORS[0];
      g.lineWidth = (DG_WIDTHS[s.w] ?? 6) * (480 / 640);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      for (let i = 0; i + 1 < s.p.length; i += 2) {
        const x = (s.p[i] / 1000) * 480;
        const y = (s.p[i + 1] / 1000) * 480;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    return cv.toDataURL('image/jpeg', 0.82);
  } catch {
    return null;
  }
}

/** 生图结果压缩（AI 画者上交前：最长边 ≤max，JPEG q）——控制房态广播体积 */
async function downsizeImage(dataUrl: string, max: number, q: number): Promise<string> {
  try {
    const el = await new Promise<HTMLImageElement | null>((resolve) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = dataUrl;
    });
    if (!el) return dataUrl;
    const scale = Math.min(1, max / Math.max(el.naturalWidth, el.naturalHeight));
    if (scale >= 1 && dataUrl.startsWith('data:image/jpeg')) return dataUrl;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(el.naturalWidth * scale));
    cv.height = Math.max(1, Math.round(el.naturalHeight * scale));
    const g = cv.getContext('2d');
    if (!g) return dataUrl;
    g.drawImage(el, 0, 0, cv.width, cv.height);
    const out = cv.toDataURL('image/jpeg', q);
    return out.length < dataUrl.length ? out : dataUrl;
  } catch {
    return dataUrl;
  }
}
