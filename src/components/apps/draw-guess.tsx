'use client';

/**
 * 你画我猜 App（v4.9.66 新建 · v4.9.67 毛玻璃胶囊风大改 · 多人联机 · AI 和好友同房）。
 *
 * v4.9.67 机主令全清单：
 * - 「界面美化，毛玻璃胶囊毛玻璃风格」：全量重绘——玩家横排大头像（分数徽章/画笔徽/
 *   猜词徽），画板玻璃卡包白纸，词面/计时胶囊浮在纸上，聊天弹幕玻璃卡，输入全胶囊。
 * - 「房间最多6个人」：cap 4 → 6（game-kinds 注册表），大厅 3×2 座位，玩家条横滑。
 * - 「可以提示，要有两个输入框，一个填写答案，一个发送提示还可以聊天」：双输入行——
 *   上行=答案（轮到谁谁填），下行=聊天/提示（画者画中=提示词通道 dgHint）。
 * - 「画的那个人可以给出相关的提示词，但是不能聊天，画完以后可以聊天」：drawing 阶段
 *   画者普通聊天被 messages 路由拦截，只留提示词通道；reveal 后全员恢复聊天。
 * - 「不要用户和AI来选择词，随机选择词」：wordPick 阶段退役——roles 收口服务端直接
 *   随机发词进 drawing，画者本地弹「你的词」亮词卡（别念出来），猜者看「＿＿＿ · N个字 · 分类」。
 * - 「轮到AI画了，但是AI没有画」根修：AI 画者改「真笔画」——LLM 直接输出 1000×1000
 *   简笔折线，归属人浏览器逐笔 dgStroke 上交，全场看着 AI 一笔一笔画；折线不可用 →
 *   生图模型兜底 → 嘴画（描述按人设写好、当提示词发 dgHint）。守卫改在成功后才落，
 *   失败自动重试 ≤3 次（原版守卫在调用前置位、LLM 一挂永不重试——卡死根因）。
 * - 「根据人设记忆上下文来聊天」：AI 全程按人设+记忆+局面插话（画者画完发人设提示词、
 *   猜者把「词面+画者提示+已猜错」喂给 LLM 出词）；画者 AI 画中不进闲聊池（聊天会被拒）。
 * - 「头像名字跟随全局」「联机好友头像名字跟随全局」：resolveMember 全走全局档案
 *   （我的=在线档案微信槽位、AI=联系人档案、好友=好友关系档案），查不到回落座位快照。
 * - 「不要显示AI和真人标签」：座位卡标签行删除。
 * - 「要显示几个字」：词面提示固定「＿＿＿＿ · N个字 · 分类」。
 * - 「画笔可以自定义颜色也可以变粗变细」：6 预设色 + 取色器自定义 hex + 橡皮 +
 *   线宽滑杆 2~20px（服务端 c 支持 #rrggbb、w 支持 0..24 像素宽）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Brush, ChevronLeft, Users, Play, Plus, LogOut, Loader2, RefreshCw, Crown, Dices,
  Trash2, Undo2, X, Send, Settings as SettingsIcon, Sparkles, Search, SkipForward, KeyRound,
  Lightbulb, Pipette, Eraser,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor, ownerRealName } from '@/lib/ios/contacts-store';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import { platformAvatar, platformName, type GameRoomView, type GameMemberView, type OnlineMsg } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import { useSettings } from '@/lib/ios/store';
import { appendLocalGameCard } from '@/lib/games/game-invite';
import { GAME_KIND_META } from '@/lib/games/game-kinds';
import { DG_PHASE_SECONDS } from '@/lib/games/drawguess';
import {
  gameAiChatReply, gameDgDescribe, gameDgDrawStrokes, gameDgGuessWord, gameDgRolePick,
  gameMemoryWrite, pickTableTalk, type GameChatMsg,
} from '@/lib/games/game-ai';
import { bindBgm, dgBgmFlag, hapticSpin, hapticStone, hapticWin } from '@/lib/games/game-audio';
import { generateFreePhoto, imgGenConfigReady } from '@/lib/imggen';
import { describeImagesAuto } from '@/lib/vision-client';

// ---------------- 视觉令牌（毛玻璃胶囊 · 画板青绿调） ----------------
const GLASS = 'border border-white/70 bg-white/65 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/45 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
const GREEN_BTN = 'bg-gradient-to-b from-[#3ecf9a] to-[#12a277] text-white shadow-[0_3px_10px_rgba(16,150,110,0.35)] active:scale-95';
const GREEN_SOFT = 'bg-[#12a277]/10 text-[#0b7a5c] dark:bg-[#12a277]/25 dark:text-[#7fe0c3]';
const AMBER_BTN = 'bg-gradient-to-b from-[#ffd35c] to-[#f0b429] text-[#3a2b00] shadow-[0_3px_10px_rgba(217,165,61,0.35)] active:scale-95';
const INK = 'text-[#17322a] dark:text-[#e6f4ee]';
const INK_SOFT = 'text-[#4d6b60] dark:text-[#a9c4ba]';

/** 画笔预设色（下标 0..5 对服务端 stroke.c）/ 纸底色（橡皮）/ 线宽 2..20px（滑杆） */
const DG_COLORS = ['#1f2937', '#e5484d', '#f0b429', '#2f6bdf', '#0d9488', '#a855f7'];
const DG_PAPER = '#fdfcf7';

/** 笔迹颜色：预设下标 → 调色板；#rrggbb 字符串 → 自定义色 */
function strokeColorOf(c: number | string): string {
  return typeof c === 'number' ? DG_COLORS[c] ?? DG_COLORS[0] : c;
}
/** 笔迹线宽：0..2 = 预设档 [3,6,11]；3..24 = 直接像素宽 */
function strokeWidthOf(w: number, canvasW: number): number {
  const px = w <= 2 ? [3, 6, 11][w] ?? 6 : Math.min(24, Math.max(1, w));
  return px * (canvasW / 640);
}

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

/** v4.9.67 机主令「头像名字跟随全局（含联机好友）」：全走全局档案，查不到回落座位快照 */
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
        {/* 画板形象（毛玻璃卡 + 涂鸦） */}
        <div className={`relative mb-2 grid h-[104px] w-[104px] place-items-center rounded-[30px] shadow-[0_10px_30px_rgba(20,80,60,0.18)] ${GLASS}`}>
          <div className="absolute inset-0 overflow-hidden rounded-[30px]">
            <span className="absolute left-[14px] top-[18px] h-3 w-3 rounded-full bg-[#e5484d]" />
            <span className="absolute right-[18px] top-[30px] h-2.5 w-2.5 rounded-full bg-[#f0b429]" />
            <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden>
              <path d="M22 62 Q40 30 55 48 T82 44" fill="none" stroke="#0d9488" strokeWidth="6" strokeLinecap="round" />
              <path d="M28 76 Q52 66 74 74" fill="none" stroke="#2f6bdf" strokeWidth="5" strokeLinecap="round" opacity=".75" />
            </svg>
          </div>
          <span className="absolute -bottom-3 rounded-full bg-[#0d9488] px-2.5 py-[3px] text-[10px] font-bold text-white shadow">画一画 · 猜一猜</span>
        </div>
        <button type="button" disabled={busy} onClick={onCreate} className={`flex w-full max-w-[300px] items-center justify-center gap-2 rounded-full py-3 text-[15px] font-bold disabled:opacity-50 ${GREEN_BTN}`}>
          {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Users className="h-4.5 w-4.5" />} 多人房间 · 邀好友和 AI
        </button>
        <button type="button" disabled={busy} onClick={onMatch} className={`flex w-full max-w-[300px] items-center justify-center gap-2 rounded-full py-3 text-[15px] font-bold text-[#0b7a5c] disabled:opacity-50 ${GLASS}`}>
          <RefreshCw className="h-4.5 w-4.5" /> 匹配陌生人（AI 自动补位）
        </button>
        <p className={`mt-1 max-w-[300px] rounded-2xl px-3 py-2 text-center text-[11.5px] leading-relaxed ${INK_SOFT} ${GLASS_SOFT}`}>
          词由系统随机发 · 选「想画」还是「想猜」——都选猜就摇骰子定画者 ·
          猜的人一个一个轮 · 画者只能发提示词，画完才能聊天 · 最多 6 人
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
        <div className={`rounded-3xl p-4 ${GLASS}`}>
          <ToggleRow label="背景音乐" desc="涂鸦俏皮小曲" on={bgm} onChange={(v) => { setBgm(v); dgBgmFlag.set(v); }} />
          <ToggleRow label="音效" desc="猜中/摇骰子/落笔提示音" on={sound} onChange={(v) => { setSound(v); try { window.localStorage.setItem('dg-sound', v ? '1' : '0'); } catch { /* 忽略 */ } }} />
        </div>
        <div className={`mt-4 rounded-3xl p-4 text-[12.5px] leading-relaxed ${INK} ${GLASS}`}>
          <div className="mb-2 flex items-center gap-1.5 text-[14px] font-bold"><KeyRound className="h-4 w-4 text-[#0d9488]" />玩法</div>
          <p className={INK_SOFT}>① 开局每人选「想画 / 想猜」（AI 按人设选）。只有一个想画的就 TA 画；都选猜（或多人想画）→ 骰子摇点决定画者。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>② 词由系统随机发到画者手上（房主可提前自定义词库，自定义词优先），猜的人只看到「＿ ＿ ＿ · 几个字 · 分类」。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>③ 画的人画完可以用下面的提示框给线索（画的时候不能聊天）；AI 画者会真的一笔一笔画在画板上，配了生图模型还会画蜡笔画。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>④ 猜的人按座位一个一个轮——猜错换下家，接近会提示「就差一点点」，猜中 +3 分、画者 +2 分；90 秒没人猜中亮词。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>⑤ 亮词后画者也能聊天啦；12s 自动下一轮，画者按座位轮换——人人都能画到。画笔支持自定义颜色和粗细。</p>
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
          逗号、顿号或换行分隔，每词 ≤12 字，最多 200 个。开局后系统从你的词库随机发词（不够时官方词库补齐）；
          开局后就不能改了。{count > 0 ? `当前已存 ${count} 个词。` : ''}
        </p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'例如：\n奶茶, 长城, 小熊, 拥抱, 生日蛋糕\n玫瑰, 初雪, 打篮球'}
          className="mt-3 min-h-[180px] flex-1 resize-none rounded-2xl border border-[#0d9488]/15 bg-white p-3.5 text-[13.5px] leading-relaxed text-[#17322a] outline-none focus:border-[#12a277]/60 dark:bg-[#16211d] dark:text-[#e6f4ee]"
          maxLength={4000}
        />
        <button type="button" disabled={saving || !text.trim()} onClick={() => void save()} className={`mt-3 flex items-center justify-center gap-2 rounded-full py-3 text-[15px] font-bold disabled:opacity-50 ${GREEN_BTN}`}>
          {saving ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Brush className="h-4.5 w-4.5" />} 保存词库
        </button>
      </div>
    </div>
  );
}

// ---------------- 房间大厅（v4.9.67 最多 6 人 · 3×2 座位 · 无 AI/真人标签） ----------------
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
  const cap = GAME_KIND_META.drawguess.cap;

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
        note: '一起玩你画我猜？词系统随机发，看谁猜得快~',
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
        {/* 房间号胶囊 */}
        <div className={`mx-auto mb-4 flex w-max items-center gap-2 rounded-full px-4 py-1.5 text-[12px] font-semibold ${INK} ${GLASS}`}>
          房间 {room.id.slice(-6).toUpperCase()} · {seatMembers.length}/{cap}
          {(room.dg?.customCount ?? 0) > 0 && <span className="rounded-full bg-[#0d9488]/15 px-2 py-[1px] text-[10px] text-[#0b7a5c]">词库 {room.dg!.customCount} 词</span>}
        </div>
        {/* 座位（3×2 毛玻璃圆卡） */}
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
          {Array.from({ length: Math.max(0, cap - seatMembers.length) }).map((_, i) => (
            <div key={`slot-${i}`} className="flex flex-col items-center gap-1.5 rounded-3xl py-3.5" style={{ border: '1.5px dashed rgba(13,148,136,0.4)' }}>
              <span className="grid h-[50px] w-[50px] place-items-center rounded-full bg-[#0d9488]/8">
                <Plus className="h-5 w-5 text-[#0d9488]/60" />
              </span>
              <span className="text-[10.5px] font-medium text-[#4d6b60]/80 dark:text-[#a9c4ba]/80">等待加入</span>
            </div>
          ))}
        </div>
        {/* 房主操作区 */}
        <div className="mt-5 flex flex-col gap-2.5">
          {iAmHost && seatMembers.length < cap && (
            <button type="button" onClick={() => setSheet('invite')} className={`flex items-center justify-center gap-2 rounded-full py-3 text-[14.5px] font-bold ${GREEN_BTN}`}>
              <Users className="h-4.5 w-4.5" /> 邀请好友 / AI
            </button>
          )}
          {iAmHost && (
            <button type="button" onClick={() => setPanel('words')} className={`flex items-center justify-center gap-2 rounded-full py-2.5 text-[13.5px] font-semibold text-[#0b7a5c] ${GLASS}`}>
              <Sparkles className="h-4 w-4" /> 自定义词库（可选）
            </button>
          )}
          {iAmHost ? (
            <button type="button" disabled={busy || seatMembers.length < 2} onClick={() => void start()} className={`flex items-center justify-center gap-2 rounded-full py-3 text-[15px] font-bold disabled:opacity-50 ${GREEN_BTN}`}>
              {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Play className="h-4.5 w-4.5" />}
              开局{seatMembers.length < 2 ? '（至少 2 人）' : ''}
            </button>
          ) : (
            <div className={`flex items-center justify-center gap-2 rounded-full py-3 text-[13.5px] font-semibold ${INK} ${GLASS}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-[#12a277]" style={{ animation: 'dgPulse 1s ease-in-out infinite' }} /> 等房主开局…
            </div>
          )}
          <p className={`text-center text-[11px] ${INK_SOFT}`}>最多 {cap} 人 · 词系统随机发 · 画者只能发提示，画完才能聊天</p>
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

// ---------------- 对局（v4.9.67 毛玻璃胶囊风全量重绘） ----------------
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
  /** 答案输入框（上行）与 聊天/提示输入框（下行）——机主令「要有两个输入框」 */
  const [answerInput, setAnswerInput] = useState('');
  const [chatInput, setChatInput] = useState('');
  /** 画者本地乐观笔（pointerup 已上报、SSE 还没回声的那几笔） */
  const [pendingStrokes, setPendingStrokes] = useState<Array<{ c: number | string; w: number; p: number[] }>>([]);
  /** v4.9.67 画笔自定义：penColor = 预设下标 | #rrggbb；penWidth = 像素 2..20 */
  const [penColor, setPenColor] = useState<number | string>(0);
  const [penWidth, setPenWidth] = useState(6);
  const [diceShow, setDiceShow] = useState<{ seq: number; name: string } | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  /** 画者亮词卡（v4.9.67 随机发词：drawing 开始给画者看词，3.2s 自动收） */
  const [wordShow, setWordShow] = useState<string | null>(null);
  const wordShownRef = useRef('');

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
    if (phase === 'drawing') { SND_PICK(); if (iAmDrawer || drawerIsMyAi) hapticStone(); }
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

  /** 画者亮词卡（drawing 开始时一次性弹出；轮次翻转/换画者立即收——否则会盖住下一轮画板） */
  useEffect(() => {
    if (phase !== 'drawing' || !iAmDrawer || !dg?.word) { setWordShow(null); return; }
    const key = `${room.seed}:${dg.round}`;
    if (wordShownRef.current === key) return;
    wordShownRef.current = key;
    setWordShow(dg.word);
    const t = window.setTimeout(() => setWordShow(null), 3200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, iAmDrawer, dg?.word, dg?.round, room.seed]);

  /** 上行「答案」输入框提交（只有轮到我猜才走猜词通道） */
  const submitAnswer = (): void => {
    const text = answerInput.trim();
    if (!text || !iAmGuesser || !myMember || phase !== 'drawing' || busy) return;
    setAnswerInput('');
    setBusy(true);
    void act(() => onlineApi.gameDgGuess(room.id, myMember.id, text)).then((r) => {
      setBusy(false);
      const res = r as { close?: boolean; wrong?: boolean; exact?: boolean } | null;
      if (res?.close) { onToast('就差一点点！接着猜'); SND_WRONG(); }
      else if (res?.wrong) { onToast('没猜对，换下一位猜'); SND_WRONG(); }
      else if (res?.exact) { SND_RIGHT(); hapticWin(); }
    });
  };

  /** 下行「聊天/提示」输入框提交：画者画中 = 提示词通道（机主令）；其余 = 房间聊天 */
  const submitChatOrHint = (): void => {
    const text = chatInput.trim();
    if (!text) return;
    setChatInput('');
    if (iAmDrawer && phase === 'drawing') {
      void onlineApi.gameDgHint(room.id, text)
        .then((r) => { const msg = (r as { message?: OnlineMsg }).message; if (msg) useOnline.getState().appendMsg(msg); })
        .catch((e: Error) => onToast(e.message));
      return;
    }
    void onlineApi.gameChatSend(room.id, 'text', text)
      .then((r) => { useOnline.getState().appendMsg(r.message); })
      .catch((e: Error) => onToast(e.message));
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
      g.strokeStyle = strokeColorOf(s.c);
      g.lineWidth = strokeWidthOf(s.w, W);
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
    const stroke = { c: penColor, w: penWidth, p: pts };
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

  // ---------- AI 代跑看门狗（归属我的 AI：选边 / 作画 / 猜词） ----------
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

  /** 画者发提示词统一出口（真人/AI 画者共用；成功返回 true） */
  const postHint = useCallback(async (text: string): Promise<boolean> => {
    try {
      const r = await onlineApi.gameDgHint(room.id, text);
      const msg = (r as { message?: OnlineMsg }).message;
      if (msg) useOnline.getState().appendMsg(msg);
      return true;
    } catch { return false; }
  }, [room.id]);

  /**
   * ② AI 作画（drawing，画者是我拥有的 AI）——v4.9.67「轮到 AI 画了，但是 AI 没有画」根修：
   *    真笔画（LLM 出折线逐笔上屏，全场看 AI 一笔一笔画）→ 生图兜底 → 嘴画（描述当提示词）。
   *    守卫键在「开跑时」置位防并发、成功后保留、失败自动重试 ≤3 次（原版守卫在成功前置位、
   *    LLM 一挂永不重试是卡死根因）。
   */
  const aiDrawTriedRef = useRef<Map<string, number>>(new Map());
  const runAiDraw = useCallback(async (roundKey: string, attempt: number): Promise<void> => {
    const z = useOnline.getState().gameRoom;
    if (!z || z.id !== room.id) return;
    const word = z.dg?.word ?? '';
    const drawerRow = z.members.find((m) => m.id === z.dg?.drawerRowId) ?? null;
    if (z.dg?.phase !== 'drawing' || !drawerRow || drawerRow.kind !== 'ai' || !drawerRow.mine || !word) return;
    const owner = await ownerRealName().catch(() => '');
    const sp = { id: drawerRow.id, name: drawerRow.name, localCharId: drawerRow.localCharId, snapshot: drawerRow.snapshot };
    let okAny = false;
    try {
      // ① 真笔画：LLM 出简笔折线，逐笔上交（每笔 0.4~0.7s，全场看着画）
      const strokes = await gameDgDrawStrokes(sp, word, { ownerName: owner });
      if (strokes && strokes.length >= 2) {
        for (const s of strokes) {
          const zz = useOnline.getState().gameRoom;
          if (!zz || zz.id !== room.id || zz.dg?.phase !== 'drawing' || zz.dg?.drawerRowId !== drawerRow.id) break;
          try {
            const r = await onlineApi.gameDgStroke(room.id, s);
            okAny = true;
            const fresh = (r as { room?: GameRoomView }).room;
            if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
          } catch { /* 单笔失败继续下一笔 */ }
          await new Promise((rr) => setTimeout(rr, 420 + Math.random() * 280));
        }
      }
      // ② 没画上 → 生图模型兜底（配了才走，38s 放弃）
      if (!okAny) {
        const cfg = useSettings.getState().imgGenConfig;
        if (imgGenConfigReady(cfg)) {
          try {
            const raw = await Promise.race([
              generateFreePhoto(cfg, `儿童蜡笔简笔画涂鸦：${word}。简单干净的白色背景，粗黑线条，一笔画风格，元素单一容易辨认，不要出现文字`),
              new Promise<null>((r) => window.setTimeout(() => r(null), 38_000)),
            ]);
            if (raw) {
              const small = await downsizeImage(raw, 512, 0.72);
              await onlineApi.gameDgImage(room.id, small);
              okAny = true;
            }
          } catch { /* 落嘴画 */ }
        }
      }
      // ③ 嘴画兜底：按人设写不泄题的描述，当「提示词」发到提示通道
      if (!okAny) {
        const segs = await gameDgDescribe(sp, word, { ownerName: owner });
        for (const s of segs) {
          if (await postHint(s)) okAny = true;
          await new Promise((rr) => setTimeout(rr, 2400));
        }
      }
      // ④ 画完补一条人设小彩蛋（60%，当第二条提示词）
      if (okAny && Math.random() < 0.6) {
        const seg = pickTableTalk('dgStart');
        if (seg) await postHint(seg);
      }
    } catch { /* 全链路失败 → 下面重试 */ }
    if (!okAny && attempt < 3) {
      window.setTimeout(() => { void runAiDraw(roundKey, attempt + 1); }, 5000);
    }
  }, [room.id, postHint]);

  useEffect(() => {
    if (phase !== 'drawing' || !drawerIsMyAi || !drawer || !dg?.word) return;
    const roundKey = `${room.seed}:${dg.round}`;
    if (aiDrawTriedRef.current.has(roundKey)) return;
    scheduleAi(drawer.id, `draw-${roundKey}`, 1500 + Math.random() * 1200, () => {
      if (aiDrawTriedRef.current.has(roundKey)) return;
      aiDrawTriedRef.current.set(roundKey, 1);
      void runAiDraw(roundKey, 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, drawerIsMyAi, drawer?.id, dg?.round, dg?.turnSeq, dg?.word, room.seed]);

  // ③ AI 猜词（drawing，当前猜者是我拥有的 AI）：识图（或聊天模型直看）+ 词面 + 画者提示词 → 按人设出词
  useEffect(() => {
    if (phase !== 'drawing' || !guesserIsMyAi || !guesser) return;
    scheduleAi(guesser.id, `guess-${room.seed}-${dg?.guessSeq}`, 2600 + Math.random() * 2400, () => {
      const z = useOnline.getState().gameRoom;
      if (!z || z.id !== room.id || z.dg?.phase !== 'drawing' || z.dg.guesserRowId !== guesser.id) return;
      void (async () => {
        const owner = await ownerRealName().catch(() => '');
        const hintMsgs = useOnline.getState().msgs[convKey] ?? [];
        const drawerHints = hintMsgs
          .filter((mm) => mm.kind === 'hint' && mm.senderId !== guesser.id)
          .slice(-3)
          .map((mm) => mm.content);
        const hintStr = [
          z.dg?.wordHint ?? '',
          drawerHints.length > 0 ? `画者提示：${drawerHints.join('；')}` : '',
        ].filter(Boolean).join(' · ');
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
          { desc, hint: hintStr, wrongWords, ownerName: owner },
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

  // ④ 阶段看门狗（谁都能兜底：roles 60s 补位 / drawing 90s 收流 / reveal 12s 下一轮）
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

  // ⑤ AI 房内聊天（最后一条是真人 → 按人设回；画者 AI 画中被服务端禁聊 → 不进池）
  const chatLast = msgs[msgs.length - 1];
  const buildAiCtx = useCallback((sp: GameMemberView): { roster: string; history: GameChatMsg[]; gameContext: string } => {
    const roster = members.map((m) => resolveMember(m).name).join('、');
    const history: GameChatMsg[] = msgs.slice(-20).map((m) => ({
      name: m.senderName, text: m.content,
      from: m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system',
    }));
    const parts: string[] = [];
    if (dg) {
      parts.push(`第${dg.round}轮，当前阶段：${phase === 'roles' ? '选边中（想画/想猜）' : phase === 'drawing' ? '画者在画，猜者轮流猜' : '亮词回顾'}`);
      if (drawer) parts.push(`画者是${resolveMember(drawer).name}${drawer.id === sp.id ? '（就是你自己）' : ''}`);
      if (guesser) parts.push(`当前该${resolveMember(guesser).name}猜`);
      if (dg.wordHint && drawer?.id !== sp.id) parts.push(`词面提示：${dg.wordHint}`);
      if (sp.id === drawer?.id && dg.word) parts.push(`你拿到的词是「${dg.word}」，千万别说出来（可以用提示框给线索）`);
    }
    return { roster, history, gameContext: parts.join('；') };
  }, [members, msgs, dg, phase, drawer, guesser, resolveMember]);

  const sendAiSegments = useCallback(async (sp: GameMemberView, segs: string[]): Promise<void> => {
    for (let i = 0; i < segs.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 500 + Math.random() * 500));
      // LLM 偶尔自带「名字：」前缀——翻到聊天里会重复显示，剥掉
      const seg = segs[i].replace(new RegExp(`^${sp.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\s*[:：]\s*`), '').trim();
      if (!seg) continue;
      try {
        const r = await onlineApi.gameChatSendAi(room.id, sp.id, 'text', seg);
        useOnline.getState().appendMsg(r.message);
      } catch { /* 发送失败静默 */ }
    }
  }, [room.id]);

  useEffect(() => {
    if (!chatLast || chatLast.senderKind !== 'user') return;
    const pool = myAi.filter((a) => (a.localCharId || a.snapshot) && !(phase === 'drawing' && a.id === drawer?.id));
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

  // ⑥ 阶段插话（轮到 AI 猜/亮词）——低概率快语（画者 AI 画中不进池，聊天会被拒）
  const talkGuardRef = useRef('');
  useEffect(() => {
    if (!dg) return;
    const key = `${room.seed}:${dg.turnSeq}`;
    if (talkGuardRef.current === key) return;
    const pool = myAi.filter((a) => (a.localCharId || a.snapshot) && !(phase === 'drawing' && a.id === drawer?.id));
    if (pool.length === 0) return;
    const kindPool: Array<'dgGuessTurn' | 'dgReveal'> = [];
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
  const phaseTitle = phase === 'roles' ? '选边' : phase === 'drawing' ? '画 · 猜' : '亮词';
  const wrongs = (dg?.wrongs ?? []).slice(-3);
  const myPick = myMember ? dg?.prefs?.[myMember.id] : undefined;
  const lastLog = dg?.roundLog?.[dg.roundLog.length - 1] ?? null;
  const myGuessTurn = iAmGuesser && phase === 'drawing';
  const hintMode = iAmDrawer && phase === 'drawing';
  const chatMsgs = msgs.filter((m) => m.kind !== 'system').slice(-5);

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
      {/* 玩家条（毛玻璃 · 大头像横排 + 分数徽章 + 画/猜徽） */}
      <div className="thin-scrollbar flex shrink-0 items-start gap-2.5 overflow-x-auto px-3.5 pb-1 pt-0.5">
        {seatRows.map(({ m, r }) => {
          const isDrawer = drawer?.id === m.id;
          const isGuesser = guesser?.id === m.id && phase === 'drawing';
          return (
            <div key={m.id} className="flex w-[54px] shrink-0 flex-col items-center gap-[3px]">
              <span className={`relative rounded-full ${isGuesser ? 'ring-2 ring-[#f0b429] ring-offset-1 ring-offset-transparent' : ''}`}>
                <AvatarImg src={r.avatar} name={r.name} size={42} shape="circle" noText={r.noText} />
                {isDrawer && (
                  <span className="absolute -bottom-1 -right-1 grid h-[18px] w-[18px] place-items-center rounded-full bg-[#0d9488] text-white shadow ring-2 ring-white">
                    <Brush className="h-2.5 w-2.5" />
                  </span>
                )}
                {isGuesser && (
                  <span className="absolute -bottom-1 -right-1 grid h-[18px] w-[18px] place-items-center rounded-full bg-[#f0b429] text-white shadow ring-2 ring-white" style={{ animation: 'dgPulse 1s ease-in-out infinite' }}>
                    <Search className="h-2.5 w-2.5" />
                  </span>
                )}
              </span>
              <span className={`w-full truncate text-center text-[10.5px] font-bold ${INK}`}>{r.name}</span>
              <span className="rounded-full bg-[#17322a]/85 px-1.5 py-[1px] text-[9.5px] font-bold tabular-nums text-white">{m.score}分</span>
            </div>
          );
        })}
      </div>
      {/* 画板（毛玻璃卡包白纸：方画布等比，全员观感一致） */}
      <div ref={boardBoxRef} className={`relative mx-3 mb-1 flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[26px] p-2 shadow-[0_12px_32px_rgba(20,80,60,0.16)] ${GLASS}`}>
        <div className="relative shrink-0 overflow-hidden rounded-[20px] ring-1 ring-black/5 dark:ring-white/10" style={{ width: boardSize, height: boardSize, background: DG_PAPER }}>
          {/* AI 涂鸦图（画者=AI 且走生图兜底时它就是「画」） */}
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
          {/* roles 选边（毛玻璃卡） */}
          {phase === 'roles' && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 px-4" style={{ background: 'rgba(253,252,247,0.86)', backdropFilter: 'blur(10px)' }}>
              <p className={`text-center text-[13.5px] font-bold ${INK}`}>{myPick ? '你选好了，等其他成员…' : '这一轮你想画还是想猜？'}</p>
              {!myPick && myMember && (
                <div className="flex gap-3">
                  <button type="button" onClick={() => pickRole('draw')} className={`flex w-[100px] flex-col items-center gap-1.5 rounded-full py-3.5 text-[14px] font-bold ${GREEN_BTN}`}>
                    <Brush className="h-6 w-6" /> 我想画
                  </button>
                  <button type="button" onClick={() => pickRole('guess')} className={`flex w-[100px] flex-col items-center gap-1.5 rounded-full py-3.5 text-[14px] font-bold text-[#0b7a5c] ${GLASS}`}>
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
              <p className={`text-center text-[10.5px] ${INK_SOFT}`}>都选猜（或多人想画）就摇骰子定画者 · 词系统随机发</p>
            </div>
          )}
          {/* wordPick 存量自愈视图（新对局不再进这个阶段） */}
          {phase === 'wordPick' && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 px-4" style={{ background: 'rgba(253,252,247,0.94)' }}>
              <div className="grid h-12 w-12 place-items-center rounded-full bg-[#0d9488]/10"><Brush className="h-6 w-6 animate-pulse text-[#0d9488]" /></div>
              <p className={`text-[13px] font-semibold ${INK}`}>词马上就来…（{Math.max(0, leftSec)}s 自动发好）</p>
            </div>
          )}
          {/* 画者亮词卡（v4.9.67 随机发词：drawing 开始 3.2s，只给画者看） */}
          {phase === 'drawing' && wordShow && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5 px-6" style={{ background: 'rgba(23,50,42,0.55)', backdropFilter: 'blur(10px)' }}>
              <p className="text-[12px] font-bold text-white/80">第{dg?.round}轮 · 你来画这个词</p>
              <p className="text-[30px] font-black tracking-[0.18em] text-white">{wordShow}</p>
              <p className="text-[12px] font-semibold text-[#7fe0c3]">{wordShow.length}个字 · 别念出来，开画！</p>
              <button type="button" onClick={() => setWordShow(null)} className={`mt-1 rounded-full px-6 py-2 text-[14px] font-bold ${AMBER_BTN}`}>开画</button>
            </div>
          )}
          {/* reveal 亮词卡 */}
          {phase === 'reveal' && (
            <div className="absolute inset-0 z-20 flex items-center justify-center px-5" style={{ background: 'rgba(14,32,25,0.45)', backdropFilter: 'blur(6px)' }}>
              <div className="w-full max-w-[280px] rounded-3xl bg-[#fdfcf7] p-5 text-center shadow-2xl" style={{ animation: 'dgPopIn .22s ease-out both' }}>
                <p className={`text-[12px] font-semibold ${INK_SOFT}`}>第{dg?.round}轮 · 答案</p>
                <p className="mt-1 text-[25px] font-black tracking-wide text-[#0d9488]">{lastLog?.word ?? dg?.word ?? '—'}</p>
                <p className="mt-0.5 text-[11px] font-semibold text-[#4d6b60]">{(lastLog?.word ?? dg?.word ?? '').length}个字</p>
                <p className={`mt-1.5 text-[13px] font-semibold ${INK}`}>
                  {lastLog?.winnerName ? `${lastLog.winnerName} 猜中 +3 · 画者 +2` : '没人猜中，白画了'}
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                  {seatRows.map(({ m, r }) => (
                    <span key={m.id} className="rounded-full bg-[#0d9488]/10 px-2 py-1 text-[11px] font-semibold text-[#0b7a5c]">{r.name} {m.score}分</span>
                  ))}
                </div>
                <button type="button" onClick={nextRound} className={`mt-4 flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-[14.5px] font-bold ${GREEN_BTN}`}>
                  <Play className="h-4 w-4" /> 下一轮（{Math.max(0, leftSec)}s 自动）
                </button>
              </div>
            </div>
          )}
          {/* 骰子动画 */}
          {diceShow && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5" style={{ background: 'rgba(14,32,25,0.6)', backdropFilter: 'blur(6px)' }}>
              <Dices className="h-14 w-14 text-white" style={{ animation: 'dgDiceRoll .5s linear infinite' }} />
              <p className="text-[14px] font-bold text-white">都想猜？骰子定画者——</p>
              <p className="text-[19px] font-black text-[#7fe0c3]">{diceShow.name} 来画！</p>
            </div>
          )}
          {/* 猜次提示 */}
          {phase === 'drawing' && guesser && !diceShow && !wordShow && (
            <span className="absolute bottom-2.5 left-2.5 z-10 rounded-full bg-[#17322a]/85 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
              {iAmGuesser ? '轮到你猜！用上面的答案框' : `轮到 ${resolveMember(guesser).name} 猜`}
            </span>
          )}
        </div>
        {/* 词面/计时胶囊（浮在画板玻璃卡上） */}
        {phase !== 'roles' && (
          <div className="absolute left-4.5 right-4.5 top-4.5 z-10 flex items-center justify-between gap-2">
            <span className={`flex max-w-[58%] items-center gap-1.5 truncate rounded-full px-3 py-1 text-[12px] font-bold shadow ${iAmDrawer && dg?.word ? 'bg-[#17322a]/90 text-white' : 'bg-white/88 text-[#17322a] backdrop-blur'}`}>
              {drawer && <span className="shrink-0 text-[#0d9488]">{resolveMember(drawer).name}</span>}
              <span className="truncate">{iAmDrawer && dg?.word ? `画「${dg.word}」` : (dg?.wordHint ?? '词已随机发好…')}</span>
            </span>
            <span className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-black tabular-nums shadow ${leftSec <= 10 ? 'bg-[#e5484d] text-white' : 'bg-[#f0b429]/95 text-[#3a2b00]'}`}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ animation: 'dgPulse 1s ease-in-out infinite', background: leftSec <= 10 ? '#fff' : '#3a2b00' }} />{leftSec}s
            </span>
          </div>
        )}
      </div>
      {/* 画者工具条（毛玻璃胶囊：预设色 + 自定义取色 + 橡皮 + 粗细滑杆 + 撤销/清空） */}
      {iAmDrawer && phase === 'drawing' && (
        <div className={`mx-3 mt-1.5 flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1.5 ${GLASS}`}>
          {DG_COLORS.map((c, i) => (
            <button key={c} type="button" aria-label={`颜色${i + 1}`} onClick={() => setPenColor(i)} className={`h-6.5 w-6.5 shrink-0 rounded-full shadow transition-transform ${penColor === i ? 'scale-110 ring-2 ring-[#0d9488] ring-offset-1' : ''}`} style={{ background: c, width: 26, height: 26 }} />
          ))}
          {/* 自定义颜色（取色器） */}
          <label className="relative shrink-0 cursor-pointer" aria-label="自定义颜色">
            <span
              className={`grid shrink-0 place-items-center rounded-full shadow transition-transform ${typeof penColor === 'string' && penColor !== DG_PAPER ? 'scale-110 ring-2 ring-[#0d9488] ring-offset-1' : ''}`}
              style={{ width: 26, height: 26, background: 'conic-gradient(#e5484d,#f0b429,#2ecc71,#2f6bdf,#a855f7,#e5484d)' }}
            >
              <span className="grid h-full w-full place-items-center rounded-full bg-black/10"><Pipette className="h-3 w-3 text-white drop-shadow" /></span>
            </span>
            <input
              type="color"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              value={typeof penColor === 'string' ? penColor : '#e5484d'}
              onChange={(e) => setPenColor(e.target.value)}
            />
          </label>
          {/* 橡皮（纸底色） */}
          <button type="button" aria-label="橡皮" onClick={() => setPenColor(DG_PAPER)} className={`grid h-6.5 w-6.5 shrink-0 place-items-center rounded-full shadow ${penColor === DG_PAPER ? 'ring-2 ring-[#0d9488] ring-offset-1' : ''}`} style={{ width: 26, height: 26, background: DG_PAPER, border: '1px solid rgba(0,0,0,0.08)' }}>
            <Eraser className="h-3.5 w-3.5 text-[#4d6b60]" />
          </button>
          <span className="mx-0.5 h-5 w-px shrink-0 bg-black/10 dark:bg-white/15" />
          {/* 线宽滑杆（2~20px） */}
          <span className="flex shrink-0 items-center gap-1.5">
            <span className="rounded-full bg-black/5 dark:bg-white/10" style={{ width: Math.max(10, Math.min(22, penWidth + 8)), height: Math.max(10, Math.min(22, penWidth + 8)) }} />
            <input
              type="range"
              min={2}
              max={20}
              value={penWidth}
              onChange={(e) => setPenWidth(Number(e.target.value))}
              aria-label="画笔粗细"
              className="w-[72px] accent-[#0d9488]"
            />
          </span>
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
      {/* 聊天弹幕（毛玻璃卡：提示词 💡 高亮；我发靠右） */}
      <div className={`thin-scrollbar mx-3 mt-1.5 flex max-h-[92px] min-h-[56px] shrink-0 flex-col justify-end gap-[3px] overflow-y-auto rounded-2xl px-2.5 py-1.5 ${GLASS_SOFT}`}>
        {chatMsgs.length === 0 && <span className={`text-[11px] ${INK_SOFT}`}>房间聊天 · 画者画中只能发提示词，画完就能聊</span>}
        {chatMsgs.map((m) => {
          // 我的判定：普通消息 senderId=userId；提示词消息 senderId=座位行 id（两条路都认）
          const isMine = (m.senderKind === 'user' && m.senderId === myUserId) || (!!myMember && m.senderId === myMember.id);
          const isHint = m.kind === 'hint';
          const member = m.senderKind === 'user'
            ? members.find((x) => x.kind === 'user' && (x.userId === m.senderId || x.id === m.senderId))
            : members.find((x) => x.id === m.senderId);
          const name = member ? resolveMember(member).name : m.senderName;
          return (
            <div key={m.id} className={`flex w-full items-center gap-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
              {!isMine && <AvatarImg src={member ? resolveMember(member).avatar : undefined} name={name} size={18} shape="circle" noText={member ? !resolveMember(member).avatar : true} />}
              <span className={`max-w-[86%] truncate rounded-full px-2 py-[2px] text-[11.5px] ${isHint ? 'bg-[#f0b429]/20 font-semibold text-[#8a6200] dark:bg-[#f0b429]/25 dark:text-[#ffd35c]' : isMine ? 'font-semibold text-[#0b5c46] dark:text-[#7fe0c3]' : 'text-[#406054] dark:text-[#c4d9d0]'}`}>
                {isHint && <Lightbulb className="mr-0.5 inline h-3 w-3 align-[-2px]" />}
                {isMine ? (isHint ? `我提示：${m.content}` : m.content) : <><b className="font-bold text-[#0d9488]">{name}</b>：{m.content}</>}
              </span>
            </div>
          );
        })}
      </div>
      {/* 双输入框（机主令）：上行=答案，下行=聊天/提示 */}
      <div className="flex shrink-0 flex-col gap-1.5 px-3 pb-3 pt-1.5">
        {/* 答案行 */}
        <div className="flex items-center gap-1.5">
          <div className={`flex h-9 min-w-0 flex-1 items-center rounded-full border px-3.5 backdrop-blur-xl transition-all ${myGuessTurn ? 'border-[#f0b429]/70 bg-white/80 ring-2 ring-[#f0b429]/50 dark:bg-white/15' : 'border-white/70 bg-white/50 dark:bg-white/8'}`}>
            <KeyRound className={`mr-1.5 h-3.5 w-3.5 shrink-0 ${myGuessTurn ? 'text-[#d9a53d]' : 'text-[#4d6b60]/60'}`} />
            <input
              value={answerInput}
              onChange={(e) => setAnswerInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') submitAnswer(); }}
              disabled={!myGuessTurn}
              placeholder={phase === 'drawing'
                ? (iAmDrawer ? '你来画，他们猜～' : iAmGuesser ? '填写答案…' : `轮到 ${guesser ? resolveMember(guesser).name : '？'} 猜…`)
                : phase === 'roles' ? '先选想画还是想猜' : phase === 'reveal' ? '本回合结束，看看答案吧' : '词马上就来…'}
              maxLength={40}
              className={`min-w-0 flex-1 bg-transparent text-[13px] text-[#17322a] outline-none placeholder:text-[#4d6b60]/70 disabled:opacity-60 dark:text-[#e6f4ee] dark:placeholder:text-[#a9c4ba]/70`}
            />
          </div>
          {myGuessTurn && (
            <button type="button" aria-label="猜不出，过" onClick={passGuess} className={`flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-semibold text-[#406054] dark:text-[#c4d9d0] ${GLASS_SOFT}`}>
              <SkipForward className="h-3.5 w-3.5" /> 过
            </button>
          )}
          <button
            type="button"
            aria-label="发送答案"
            onClick={submitAnswer}
            disabled={!myGuessTurn}
            className={`grid h-9 w-10 shrink-0 place-items-center rounded-full disabled:opacity-50 ${GREEN_BTN}`}
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
        {/* 聊天 / 提示行 */}
        <div className="flex items-center gap-1.5">
          <div className={`flex h-9 min-w-0 flex-1 items-center rounded-full border px-3.5 backdrop-blur-xl transition-all ${hintMode ? 'border-[#f0b429]/70 bg-white/80 ring-2 ring-[#f0b429]/50 dark:bg-white/15' : 'border-white/70 bg-white/55 dark:bg-white/8'}`}>
            {hintMode && <Lightbulb className="mr-1.5 h-3.5 w-3.5 shrink-0 text-[#d9a53d]" />}
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') submitChatOrHint(); }}
              placeholder={hintMode
                ? '给猜的人一点提示…（画中不能聊天）'
                : phase === 'drawing' ? '房间聊天…（画者画完才能聊）' : '房间聊天…'}
              maxLength={40}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[#17322a] outline-none placeholder:text-[#4d6b60]/70 dark:text-[#e6f4ee] dark:placeholder:text-[#a9c4ba]/70"
            />
          </div>
          <button
            type="button"
            aria-label={hintMode ? '发送提示' : '发送聊天'}
            onClick={submitChatOrHint}
            disabled={!chatInput.trim()}
            className={`grid h-9 w-10 shrink-0 place-items-center rounded-full disabled:opacity-50 ${hintMode ? AMBER_BTN : GREEN_BTN}`}
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 小工具 ----------------
/** 画布快照（AI 猜者识图用）：离屏 480×480，白底 + 涂鸦图 + 笔迹（支持自定义颜色/线宽） */
async function snapshotCanvas(strokes: Array<{ c: number | string; w: number; p: number[] }>, img: string | null): Promise<string | null> {
  try {
    const cv = document.createElement('canvas');
    cv.width = 480;
    cv.height = 480;
    const g = cv.getContext('2d');
    if (!g) return null;
    g.fillStyle = DG_PAPER;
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
      g.strokeStyle = strokeColorOf(s.c);
      g.lineWidth = strokeWidthOf(s.w, 480);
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
