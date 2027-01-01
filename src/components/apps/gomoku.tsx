'use client';

/**
 * 五子棋 App（v4.9.65 新增；壳组件/防回声/邀请/匹配/看门狗同构自跳一跳 v4.9.60）。
 *
 * v4.9.65 要点：
 * - 15×15 暖木棋盘、黑先白后、横竖斜任意方向连五获胜（自由式无禁手）；
 * - 单人挑战（简单/中等/困难——decideGomokuMove 纯函数，AI 执白延迟 650ms 左右落子拟思考）；
 * - 多人房间（双人：成员 seat 即棋色，座位 0 执黑先行）+ 匹配陌生人（不满 2 人 15s 兜底补 AI）；
 * - 邀请三步卡（我发邀请卡 → addAi → AI 回同意卡，appendLocalGameCard 落微信单聊）；
 * - AI 代跑看门狗：我拉的 AI 回合由我浏览器代下（medium 档，guard `${seed}:${moves}` 防重，
 *   落子前再核权威态）；
 * - 战绩/排行榜/设置三面板（音效 'gm-sound' / BGM 'gm-bgm' 独立开关）；落子 hapticStone +
 *   木鱼轻响、胜 hapticWin 一次（ref 防抖）、败轻震 hapticJump；房态全走服务端权威：
 *   gmMove 响应即 setGameRoom，被拒（非我回合/已占位）拉 onlineApi.game() 自愈。
 *
 * 设计口径（机主令「暖木色棋盘」）：浅木渐变 radial-gradient(ellipse at 50% 0%,
 * #f7e3c3 0%, #eed3a8 55%, #e3c291 100%)；墨色文字 #3d2b1a 系；棋盘 #f5dca8→#d8a95f
 * 多层渐变 + 3% 透明度黑线木纹；黑子/白子径向高光 + 下坠影 + 落子回弹 gm-pop。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChevronLeft, Crown, Plus, Trophy, Users, Play, LogOut, RefreshCw, Loader2, Swords, Sparkles,
  History, BarChart3, Settings as SettingsIcon, X, Undo2, RotateCcw,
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
import { GM_SIZE, gmCheckWin, initGomoku, decideGomokuMove } from '@/lib/games/gomoku';
import { useMyGlobalIdentity } from '@/lib/games/identity';
import { recordGameResult, gameSoundAllOn } from '@/lib/games/records';
import { GM_LEVEL_NAMES, type GmLevel } from '@/lib/games/gomoku-levels';
import { appendLocalGameCard } from '@/lib/games/game-invite';
import { gameAiChatReply, gameGmStyle } from '@/lib/games/game-ai';
// v4.9.65 共享游戏音频引擎：沉静木韵 BGM（'gm'）+ 落子/胜利/惜败触感
import { bindBgm, gmBgmFlag, hapticJump, hapticStone, hapticWin } from '@/lib/games/game-audio';

type Screen = 'home' | 'solo' | 'lobby' | 'room';

// ---------------- 暖木设计令牌（v4.9.65 机主令「暖木色棋盘」） ----------------
const WOOD_BG = 'radial-gradient(ellipse at 50% 0%, #f7e3c3 0%, #eed3a8 55%, #e3c291 100%)';
const GLASS = 'border border-white/70 bg-white/60 backdrop-blur-xl';
const GLASS_SOFT = 'border border-white/60 bg-white/45 backdrop-blur-lg';
const GLASS_SHADOW = 'shadow-[0_2px_12px_rgba(61,43,26,0.10)]';
/** 主行动按钮：金铜胶囊（单人挑战金边卡同色系） */
const GOLD_BTN = 'bg-[#c9973f] text-white shadow-[0_3px_12px_rgba(201,151,63,0.4)]';
/** 邀请胶囊（机主令照抄跳一跳 InviteSheet 口径：蓝「邀请」同款） */
const BLUE_BTN = 'bg-[#2f6bdf] text-white shadow-[0_3px_12px_rgba(47,107,223,0.35)]';
/** 「轮到你」回合横幅：墨色脉动胶囊 */
const INK_BTN = 'bg-[#3d2b1a] text-white shadow-[0_3px_12px_rgba(61,43,26,0.4)]';
const INK = 'text-[#3d2b1a]';
const INK_SOFT = 'text-[#6b4f35]';
const INK_FAINT = 'text-[#8a6b4a]';
/** 棋盘木底：暖木渐变 + 两向 3% 透明度黑线木纹（细纹织理） */
const BOARD_WOOD = [
  'linear-gradient(150deg, #f5dca8 0%, #e9c283 48%, #d8a95f 100%)',
  'repeating-linear-gradient(90deg, rgba(61,43,26,0.04) 0px, rgba(61,43,26,0.04) 1px, transparent 1px, transparent 7px)',
  'repeating-linear-gradient(0deg, rgba(61,43,26,0.03) 0px, rgba(61,43,26,0.03) 1px, transparent 1px, transparent 11px)',
].join(', ');
/** 黑子/白子：径向高光 + 深色收边（stone 渐变与结算金框同口径） */
const STONE_BLACK = 'radial-gradient(circle at 35% 30%, #5a5a5f, #101014 70%)';
const STONE_WHITE = 'radial-gradient(circle at 35% 30%, #ffffff, #d9d9de 75%)';
const STONE_SHADOW = '0 2px 3px rgba(61,43,26,0.35)';
/** 难度档顺序（首页三胶囊/单人顶栏共用） */
const GM_LEVELS: readonly GmLevel[] = ['easy', 'medium', 'hard'];

// ---------------- 轻音效（WebAudio，首次交互后启用；照抄跳一跳 tone 层） ----------------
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
  if (!gmSoundEnabled()) return; // v4.9.65 设置 › 音效关闭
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
/** 落子木鱼轻响（双音短叩）；胜利上扬三音；惜败下行；平局中性双音 */
const SND_STONE = (): void => tone([620, 340], 0.1, 0.06, 'triangle', 0.04);
const SND_WIN = (): void => tone([523.25, 659.25, 783.99], 0.3, 0.055);
const SND_LOSS = (): void => tone([392, 330, 262], 0.36, 0.06, 'triangle', 0.11);
const SND_DRAW = (): void => tone([440, 415], 0.28, 0.05, 'sine', 0.14);

// ---------------- v4.9.65 音效开关（localStorage 'gm-sound' 默认开；模块级缓存） ----------------
// v4.9.76 再叠全局游戏音效总开关（game-sound-all）：设置里关了全游戏音效全静
let gmSoundCache: boolean | null = null;
function gmSoundEnabled(): boolean {
  if (!gameSoundAllOn()) return false;
  if (gmSoundCache == null) {
    try { gmSoundCache = window.localStorage.getItem('gm-sound') !== '0'; } catch { gmSoundCache = true; }
  }
  return gmSoundCache;
}
function setGmSound(on: boolean): void {
  try { window.localStorage.setItem('gm-sound', on ? '1' : '0'); } catch { /* 忽略 */ }
  gmSoundCache = on;
}

// ---------------- v4.9.65 战绩/排行榜数据形状（服务端 gmHistoryFor / gmLeaderboardFor） ----------------
interface GmHistoryLite {
  roomId: string;
  roomNo: string;
  at: string;
  /** 我的本局积分增量（胜 +3 / 平 +1 / 负 0） */
  myScore: number;
  /** win=胜 loss=负 draw=平 interrupted=散场未结算 */
  result: 'win' | 'loss' | 'draw' | 'interrupted';
  opponentName: string;
  opponentAvatar: string;
  moves: number;
  members: Array<{ name: string; avatar: string; score: number; isMe: boolean; kind: string }>;
}
interface GmLeaderLite {
  userId: string;
  name: string;
  avatar: string;
  games: number;
  wins: number;
  draws: number;
  score: number;
  isMe: boolean;
}

// ---------------- 联系人解析（头像/名字跟随全局——照抄跳一跳 useRosterChars） ----------------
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

/** 头像/名字跟随全局档案（照抄跳一跳 resolveMember）：我=微信槽位名/头像；好友=槽位链+备注名；
 *  AI=联系人角色档案；无档案路人 AI（匹配补位）纯色块无字母（noText） */
function useResolveMember(): (m: GameMemberView) => { name: string; avatar?: string; noText?: boolean } {
  const meProfile = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  return useCallback((m: GameMemberView): { name: string; avatar?: string; noText?: boolean } => {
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
}

// ---------------- 棋盘组件（单人/联机共用；核心视觉：暖木 + 线格 + 棋子 + 落子交互层） ----------------
function GomokuBoard({
  board, canPlace, mySeat, lastMove, winLine, onPlace,
}: {
  /** 225 字符棋盘（'0'空/'1'黑/'2'白；idx = y*15+x） */
  board: string;
  /** 是否允许点击落子（轮到我且 phase==='playing'；ended 一律无效） */
  canPlace: boolean;
  /** 我的座位（预览棋子颜色）：0 黑 / 1 白 */
  mySeat: 0 | 1;
  /** 最后一手扁平下标（棋子上小红点） */
  lastMove: number | null;
  /** 连五胜利线（五子金色呼吸光环） */
  winLine: number[] | null;
  onPlace: (x: number, y: number) => void;
}) {
  const stones = useMemo(() => {
    const total = GM_SIZE * GM_SIZE;
    const list: Array<{ idx: number; x: number; y: number; cell: string }> = [];
    for (let i = 0; i < board.length && i < total; i++) {
      const cell = board[i];
      if (cell === '1' || cell === '2') list.push({ idx: i, x: i % GM_SIZE, y: (i / GM_SIZE) | 0, cell });
    }
    return list;
  }, [board]);
  const winSet = useMemo(() => (winLine ? new Set(winLine) : null), [winLine]);

  return (
    <div
      className="relative mx-auto aspect-square w-[min(86vw,340px)] select-none rounded-[22px]"
      style={{
        background: BOARD_WOOD,
        border: '3px solid rgba(160,106,44,0.45)',
        boxShadow: '0 18px 40px rgba(61,43,26,0.35), 0 4px 10px rgba(61,43,26,0.22), inset 0 1px 0 rgba(255,255,255,0.45), inset 0 -2px 6px rgba(122,74,30,0.28)',
      }}
      aria-label="五子棋棋盘"
    >
      {/* v4.9.92 美化：专业棋盘内衬线 + 四角铆钉 */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-[7px] rounded-[16px] border border-[#7a4a1e]/25" />
      <span aria-hidden="true" className="pointer-events-none absolute left-[10px] top-[10px] h-2 w-2 rounded-full bg-[#7a4a1e]/30" />
      <span aria-hidden="true" className="pointer-events-none absolute right-[10px] top-[10px] h-2 w-2 rounded-full bg-[#7a4a1e]/30" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-[10px] left-[10px] h-2 w-2 rounded-full bg-[#7a4a1e]/30" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-[10px] right-[10px] h-2 w-2 rounded-full bg-[#7a4a1e]/30" />
      {/* 落子回弹 + 连五金框呼吸（棋子层引用） */}
      <style>{`
        @keyframes gm-pop { 0% { transform: translate(-50%, -50%) scale(0.55); } 100% { transform: translate(-50%, -50%) scale(1); } }
        @keyframes gm-glow {
          0%, 100% { box-shadow: ${STONE_SHADOW}, 0 0 0 2.5px #f5b73d, 0 0 8px rgba(245,183,61,0.4); }
          50% { box-shadow: ${STONE_SHADOW}, 0 0 0 2.5px #f5b73d, 0 0 16px rgba(245,183,61,0.85); }
        }
      `}</style>

      {/* 15×15 线格 + 天元四星（SVG viewBox 0 0 15 15，线画在 0.5~14.5 交点上） */}
      <svg viewBox="0 0 15 15" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
        {Array.from({ length: GM_SIZE }).map((_, i) => (
          <g key={`g${i}`}>
            <line x1={i + 0.5} y1={0.5} x2={i + 0.5} y2={GM_SIZE - 0.5} stroke="#7a4a1e" strokeOpacity="0.22" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <line x1={0.5} y1={i + 0.5} x2={GM_SIZE - 0.5} y2={i + 0.5} stroke="#7a4a1e" strokeOpacity="0.22" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          </g>
        ))}
        {/* 天元 + 四星：(3,3)(3,11)(11,3)(11,11)(7,7) */}
        {[[3, 3], [3, 11], [11, 3], [11, 11], [7, 7]].map(([sx, sy]) => (
          <circle key={`s${sx}-${sy}`} cx={sx + 0.5} cy={sy + 0.5} r={0.13} fill="#7a4a1e" fillOpacity="0.5" />
        ))}
      </svg>

      {/* 棋子层：绝对定位按交点百分比居中；入场 gm-pop 弹一下；最后一手小红点；连五金框呼吸 */}
      <div className="absolute inset-0">
        {stones.map(({ idx, x, y, cell }) => {
          const inWin = winSet?.has(idx) === true;
          return (
            <span
              key={idx}
              className="absolute rounded-full"
              style={{
                left: `${((x + 0.5) / GM_SIZE) * 100}%`,
                top: `${((y + 0.5) / GM_SIZE) * 100}%`,
                width: `${(100 / GM_SIZE) * 0.84}%`,
                height: `${(100 / GM_SIZE) * 0.84}%`,
                transform: 'translate(-50%, -50%)',
                background: cell === '1' ? STONE_BLACK : STONE_WHITE,
                boxShadow: inWin ? undefined : STONE_SHADOW,
                animation: inWin
                  ? 'gm-glow 1.5s ease-in-out infinite'
                  : 'gm-pop 0.18s cubic-bezier(0.34,1.56,0.64,1) both',
              }}
            >
              {lastMove === idx && (
                <span className="absolute left-1/2 top-1/2 h-[20%] w-[20%] -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: cell === '1' ? '#ff5f56' : '#e03131' }} />
              )}
            </span>
          );
        })}
      </div>

      {/* 落子交互层：15×15 透明按钮铺满全盘；轮到我时空格 hover/按下显示半透明预览棋子 */}
      <div
        className="absolute inset-0 grid"
        style={{ gridTemplateColumns: `repeat(${GM_SIZE}, 1fr)`, gridTemplateRows: `repeat(${GM_SIZE}, 1fr)` }}
      >
        {Array.from({ length: GM_SIZE * GM_SIZE }).map((_, idx) => {
          const x = idx % GM_SIZE;
          const y = (idx / GM_SIZE) | 0;
          const occupied = board[idx] !== '0';
          return (
            <button key={idx} type="button" aria-label={`第 ${y + 1} 行第 ${x + 1} 列`} disabled={!canPlace || occupied} onClick={() => onPlace(x, y)} className="group relative">
              {canPlace && !occupied && (
                <span className="pointer-events-none absolute inset-[9%] rounded-full opacity-0 transition-opacity group-hover:opacity-55 group-active:opacity-80" style={{ background: mySeat === 0 ? STONE_BLACK : STONE_WHITE }} />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function GomokuApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);
  const [sheet, setSheet] = useState<'none' | 'invite'>('none');
  const [busy, setBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number } | null>(null);
  const myIdentity = useMyGlobalIdentity();
  // v4.9.65 机主令（对齐跳一跳）：首页悬浮胶囊底栏入口面板
  const [panel, setPanel] = useState<'none' | 'stats' | 'rank' | 'settings'>('none');
  // v4.9.60 同款防回声标：退出已结束房间后，服务端 ended 房的 SSE 回声会把 gameRoom 塞回来，
  // 退出瞬间给房间打「退出中」标：同房间一律不渲染/不自动进房；换新房间自动解标。
  const [exitRoomId, setExitRoomId] = useState<string | null>(null);

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.setTimeout(() => setToastMsg(''), 2000);
  }, []);

  // v4.9.65 机主令「加轻快背景音乐（带开关）」：App 打开即按开关起 BGM（'gm' 沉静木韵），设置可关
  useEffect(() => bindBgm('gm'), []);

  // 匹配成功（SSE 'matched' → gameRoom 落地）→ 关等待浮层自动进对局
  useEffect(() => {
    if (matchState && gameRoom?.kind === 'gomoku') setMatchState(null);
  }, [gameRoom?.id, gameRoom?.kind, matchState]);

  // 进入时已有进行中的五子棋房间 → 直接进房（waiting→大厅 / playing→对局）；
  // ended 旧房一律不自动进（防结算弹窗凭空弹出）——照抄跳一跳 v4.9.61 根修口径。
  useEffect(() => {
    if (gameRoom?.kind === 'gomoku' && screen === 'home' && gameRoom.id !== exitRoomId) {
      if (gameRoom.status === 'ended') return;
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'room');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind, exitRoomId]);

  // 收到五子棋邀请（聊天卡/灵动岛点击进 App）→ 自动接受进大厅
  useEffect(() => {
    if (gameInvite?.gameKind === 'gomoku' && gameInvite.roomId) {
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
      const r = await onlineApi.gameCreate('gomoku');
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
      const r = await onlineApi.gameMatch('gomoku');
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
    await onlineApi.gameCancelMatch('gomoku').catch(() => undefined);
    setMatchState(null);
    toast('已取消匹配');
  };

  const kindRoom = gameRoom?.kind === 'gomoku' ? gameRoom : null;
  useEffect(() => {
    if (exitRoomId && (!gameRoom || gameRoom.id !== exitRoomId)) setExitRoomId(null);
  }, [gameRoom?.id, exitRoomId]);
  const exitedRoom = exitRoomId != null && kindRoom?.id === exitRoomId;
  const inRoomLobby = (screen === 'lobby' || screen === 'home') && kindRoom && kindRoom.status === 'waiting' && !exitedRoom;
  const inRoomPlaying = (screen === 'room' || screen === 'lobby') && kindRoom && (kindRoom.status === 'playing' || kindRoom.status === 'ended') && !exitedRoom;

  return (
    <IOSScreen className="bg-[#eed3a8] dark:bg-[#2a1e12]">
      {toastMsg && (
        <div className="absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-[#3d2b1a]/88 px-4 py-2 text-[13px] text-white">{toastMsg}</div>
      )}
      {screen === 'home' && (!kindRoom || kindRoom.status === 'ended' || exitedRoom) && (
        <HomeScreen
          busy={busy}
          authed={!!me}
          onCreate={createRoom}
          onSolo={() => setScreen('solo')}
          onMatch={matchStranger}
          onPanel={(p) => setPanel(p)}
        />
      )}
      {screen === 'home' && panel === 'stats' && <GmStatsPanel onClose={() => setPanel('none')} onToast={toast} />}
      {screen === 'home' && panel === 'rank' && <GmRankPanel onClose={() => setPanel('none')} onToast={toast} />}
      {screen === 'home' && panel === 'settings' && <GmSettingsPanel onClose={() => setPanel('none')} />}
      {screen === 'solo' && <SoloGame onExit={() => setScreen('home')} />}
      {inRoomLobby && <RoomLobby room={kindRoom} onToast={toast} onLeave={() => setScreen('home')} setSheet={setSheet} markExited={(id) => setExitRoomId(id)} />}
      {inRoomPlaying && <RoomGame room={kindRoom} onExit={() => setScreen('home')} onToast={toast} markExited={(id) => setExitRoomId(id)} />}
      {sheet !== 'none' && kindRoom && kindRoom.status === 'waiting' && (
        <InviteSheet room={kindRoom} onClose={() => setSheet('none')} onToast={toast} />
      )}
      {matchState?.open && (
        <GameMatchOverlay
          gameName="五子棋"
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

// ---------------- 首页（v4.9.65 暖木玻璃 + 金边单人入口 + 胶囊小徽） ----------------
function HomeScreen({ busy, authed, onCreate, onSolo, onMatch, onPanel }: {
  busy: boolean; authed: boolean;
  onCreate: () => void; onSolo: () => void; onMatch: () => void;
  onPanel: (p: 'stats' | 'rank' | 'settings') => void;
}) {
  const backHome = useCallback((): void => { useUI.getState().closeApp(); }, []);
  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: WOOD_BG }}>
      {/* 顶部柔光 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[280px]" style={{
        background: 'radial-gradient(ellipse 85% 55% at 50% -14%, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.18) 40%, transparent 72%)',
      }} />
      {/* 标题（可点回主屏）+ 副标 + 黑白棋子徽（pt-[54px] 避让状态栏） */}
      <div className="relative flex shrink-0 items-end justify-between px-6 pb-3 pt-[54px]">
        <button type="button" onClick={backHome} aria-label="五子棋，点按返回主界面" className="flex items-center gap-1 text-left active:opacity-60">
          <ChevronLeft className="h-6 w-6 shrink-0 text-[#3d2b1a]/70" strokeWidth={2.5} />
          <span className="flex flex-col">
            <span className="text-[27px] font-black tracking-wide text-[#3d2b1a]">五子棋</span>
            <span className="mt-0.5 text-[11.5px] font-medium text-[#8a6b4a]">连五获胜 · 和好友来一局</span>
          </span>
        </button>
        <div className={`flex items-center gap-1.5 rounded-full px-3 py-2 ${GLASS} ${GLASS_SHADOW}`}>
          <span className="h-3.5 w-3.5 rounded-full" style={{ background: STONE_BLACK, boxShadow: STONE_SHADOW }} />
          <span className="h-3.5 w-3.5 rounded-full" style={{ background: STONE_WHITE, boxShadow: STONE_SHADOW }} />
          <span className="text-[11px] font-bold text-[#6b4f35]">黑先白后</span>
        </div>
      </div>

      {/* 暖木小景（纯 SVG 装饰：微透视棋盘 + 四连将胜的黑子） */}
      <div className={`relative mx-5 mt-2 overflow-hidden rounded-3xl px-4 py-4 ${GLASS} ${GLASS_SHADOW}`}>
        <svg viewBox="0 0 320 132" className="h-[118px] w-full" aria-hidden="true">
          <defs>
            <linearGradient id="gmWood" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#f2d59d" />
              <stop offset="1" stopColor="#d8a95f" />
            </linearGradient>
            <radialGradient id="gmBk" cx="0.35" cy="0.3" r="0.8">
              <stop offset="0" stopColor="#5a5a5f" />
              <stop offset="0.7" stopColor="#101014" />
            </radialGradient>
            <radialGradient id="gmWt" cx="0.35" cy="0.3" r="0.85">
              <stop offset="0" stopColor="#ffffff" />
              <stop offset="0.75" stopColor="#d9d9de" />
            </radialGradient>
          </defs>
          <ellipse cx="162" cy="120" rx="132" ry="9" fill="#3d2b1a" opacity="0.1" />
          <g transform="translate(24,10) skewX(-4)">
            <rect x="0" y="0" width="272" height="104" rx="10" fill="url(#gmWood)" stroke="#c9a36a" strokeWidth="1.5" />
            {[70, 100, 130, 160, 190, 220, 250].map((x) => (
              <line key={`v${x}`} x1={x} y1="14" x2={x} y2="90" stroke="#7a4a1e" strokeOpacity="0.4" strokeWidth="1" />
            ))}
            {[14, 33, 52, 71, 90].map((y) => (
              <line key={`h${y}`} x1="42" y1={y} x2="258" y2={y} stroke="#7a4a1e" strokeOpacity="0.4" strokeWidth="1" />
            ))}
            <circle cx="160" cy="52" r="2.2" fill="#7a4a1e" opacity="0.5" />
            {/* 黑子四连（只差一步连五）+ 白子拦路（投影椭圆合一防长行） */}
            {[[70, 52], [100, 52], [130, 52], [160, 52]].map(([x, y]) => (
              <g key={`b${x}`}>
                <ellipse cx={x + 1.5} cy={y + 3} rx="9" ry="3.4" fill="#3d2b1a" opacity="0.2" /><circle cx={x} cy={y} r="9" fill="url(#gmBk)" />
              </g>
            ))}
            {[[190, 52], [100, 71], [130, 33]].map(([x, y]) => (
              <g key={`w${x}`}>
                <ellipse cx={x + 1.5} cy={y + 3} rx="9" ry="3.4" fill="#3d2b1a" opacity="0.16" /><circle cx={x} cy={y} r="9" fill="url(#gmWt)" stroke="#c9c9cf" strokeWidth="0.6" />
              </g>
            ))}
            <circle cx="160" cy="52" r="2" fill="#ff5f56" />
          </g>
        </svg>
        <div className={`mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] font-medium ${INK_FAINT}`}>
          <span>横竖斜任意方向</span><span className="opacity-40">·</span><span>先连成五子者胜</span><span className="opacity-40">·</span><span>无禁手休闲局</span>
        </div>
      </div>

      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-5 pb-24 pt-4">
        {/* 主入口：单人挑战（金边卡——机主令「单人挑战金色边」） */}
        <button
          type="button"
          onClick={onSolo}
          className="relative flex w-full items-center gap-3.5 rounded-3xl border-[1.5px] border-[#c9973f] p-4 text-left active:scale-[0.98] shadow-[0_8px_24px_rgba(201,151,63,0.30)]"
          style={{ background: 'linear-gradient(135deg, rgba(255,248,233,0.95) 0%, rgba(249,230,193,0.95) 100%)' }}
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#c9973f]/15">
            <Play className="h-6 w-6 text-[#a5761f]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[17.5px] font-black ${INK}`}>单人挑战</span>
            <span className={`mt-0.5 block text-[12px] font-medium ${INK_FAINT}`}>选难度打 AI · 你执黑先行</span>
          </span>
          <ChevronLeft className="h-5 w-5 rotate-180 text-[#8a6b4a]" />
        </button>

        {/* 次入口：多人房间 / 匹配陌生人（暖木白玻璃卡） */}
        <button type="button" disabled={busy || !authed} onClick={onCreate} className={`mt-3.5 flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-45 ${GLASS} ${GLASS_SHADOW}`}>
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/75">
            <Users className="h-6 w-6 text-[#a5761f]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[16.5px] font-bold ${INK}`}>多人房间</span>
            <span className={`mt-0.5 block text-[12px] font-medium ${INK_FAINT}`}>邀好友和 AI · 双人对弈（2 人）</span>
          </span>
          {busy ? <Loader2 className="h-5 w-5 animate-spin text-[#a5761f]" /> : <ChevronLeft className={`h-5 w-5 rotate-180 ${INK_SOFT}`} />}
        </button>
        <button type="button" disabled={busy || !authed} onClick={onMatch} className={`mt-3.5 flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-45 ${GLASS} ${GLASS_SHADOW}`}>
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/75">
            <Swords className="h-6 w-6 text-[#a5761f]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[16.5px] font-bold ${INK}`}>匹配陌生人</span>
            <span className={`mt-0.5 block text-[12px] font-medium ${INK_FAINT}`}>匹配全网玩家，人不够自动补 AI</span>
          </span>
          {busy ? <Loader2 className="h-5 w-5 animate-spin text-[#a5761f]" /> : <ChevronLeft className={`h-5 w-5 rotate-180 ${INK_SOFT}`} />}
        </button>
      </div>

      {/* v4.9.65 机主令「战绩/排行榜/设置」：悬浮胶囊底栏（对齐跳一跳首页口径） */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-5 pb-[max(14px,env(safe-area-inset-bottom))]">
        <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/70 bg-white/60 p-1.5 shadow-[0_10px_30px_rgba(61,43,26,0.25)] backdrop-blur-xl">
          <button type="button" onClick={() => onPanel('stats')} aria-label="我的战绩" className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold text-[#3d2b1a] transition-colors active:bg-[#3d2b1a]/8">
            <History className="h-[17px] w-[17px]" /> 战绩
          </button>
          <span className="mx-0.5 h-4 w-px bg-[#3d2b1a]/12" />
          <button type="button" onClick={() => onPanel('rank')} aria-label="排行榜" className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold text-[#3d2b1a] transition-colors active:bg-[#3d2b1a]/8">
            <BarChart3 className="h-[17px] w-[17px]" /> 排行榜
          </button>
          <span className="mx-0.5 h-4 w-px bg-[#3d2b1a]/12" />
          <button type="button" onClick={() => onPanel('settings')} aria-label="设置" className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold text-[#3d2b1a] transition-colors active:bg-[#3d2b1a]/8">
            <SettingsIcon className="h-[17px] w-[17px]" /> 设置
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 单人挑战（难度三胶囊 → 本地对局；我执黑先行，AI 执白） ----------------
function SoloGame({ onExit }: { onExit: () => void }) {
  const [level, setLevel] = useState<GmLevel>('medium');
  const [board, setBoard] = useState<string>(initGomoku().board);
  const [myTurn, setMyTurn] = useState(true);
  const [moves, setMoves] = useState(0);
  /** -1 进行中 / 0 我胜 / 1 AI 胜 / 2 平局（棋盘落满） */
  const [winner, setWinner] = useState(-1);
  const [winLine, setWinLine] = useState<number[] | null>(null);
  const [lastMove, setLastMove] = useState<number | null>(null);
  const [gameSeq, setGameSeq] = useState(0);
  /** v4.9.92 功能完善：悔棋历史——每步落子前的完整快照（悔一步 = 回滚我+AI 各一手） */
  const histRef = useRef<Array<{ board: string; myTurn: boolean; moves: number; lastMove: number | null }>>([]);

  // 回合镜像（timeout 落子前再核最新态——照抄跳一跳 cbRef 模式）
  const stRef = useRef({ board, myTurn, winner, moves, level, lastMove });
  stRef.current = { board, myTurn, winner, moves, level, lastMove };

  const resetGame = useCallback((): void => {
    setGameSeq((n) => n + 1);
    setBoard(initGomoku().board);
    setMyTurn(true);
    setMoves(0);
    setWinner(-1);
    setWinLine(null);
    setLastMove(null);
    histRef.current = [];
  }, []);

  const pickLevel = useCallback((l: GmLevel): void => {
    setLevel(l);
    resetGame();
  }, [resetGame]);

  /** v4.9.92 功能完善「加个悔棋」：回到我上一次落子之前（回滚 AI + 我各一手）；
   *  AI 思考中/对局结束/还没走到我的回合（历史不足两步）时不可用 */
  const undoMove = useCallback((): void => {
    if (winner !== -1 || !myTurn) return;
    const h = histRef.current;
    if (h.length < 2) return;
    const target = h[h.length - 2];
    histRef.current = h.slice(0, -2);
    setBoard(target.board);
    setMyTurn(target.myTurn);
    setMoves(target.moves);
    setLastMove(target.lastMove);
    hapticStone();
    SND_STONE();
  }, [winner, myTurn]);

  /** 本地落子（我=0 黑 / AI=1 白）：回合与空位校验 → 落子 → 连五/满盘判定 → 切换回合 */
  const placeStone = useCallback((x: number, y: number, seat: 0 | 1): void => {
    const s = stRef.current;
    if (s.winner !== -1) return;
    if (seat === 0 ? !s.myTurn : s.myTurn) return;
    const idx = y * GM_SIZE + x;
    if (idx < 0 || idx >= s.board.length || s.board[idx] !== '0') return;
    histRef.current = [...histRef.current, { board: s.board, myTurn: s.myTurn, moves: s.moves, lastMove: s.lastMove }];
    const arr = s.board.split('');
    arr[idx] = String(seat + 1);
    const nb = arr.join('');
    const nextMoves = s.moves + 1;
    const line = gmCheckWin(nb, x, y, seat);
    hapticStone();
    SND_STONE();
    setBoard(nb);
    setMoves(nextMoves);
    setLastMove(idx);
    if (line) {
      setWinLine(line);
      setWinner(seat);
      if (seat === 0) { SND_WIN(); hapticWin(); } else { SND_LOSS(); hapticJump(); }
    } else if (nextMoves >= GM_SIZE * GM_SIZE) {
      setWinner(2); // 平局：棋盘落满无人连五
      SND_DRAW();
    } else {
      setMyTurn(!s.myTurn);
    }
  }, []);

  /** AI 回合看门狗（本地）：延迟 650+rand*700ms 落子拟思考；guard 防同一决策点重复排队 */
  const aiPendingRef = useRef<{ key: string; timer: number } | null>(null);
  useEffect(() => {
    if (winner !== -1 || myTurn) return;
    const guardKey = `${gameSeq}:${moves}`;
    const pending = aiPendingRef.current;
    if (pending) {
      if (pending.key === guardKey) return; // 同一决策点等待中
      window.clearTimeout(pending.timer);
    }
    const timer = window.setTimeout(() => {
      aiPendingRef.current = null;
      const s = stRef.current;
      if (s.winner !== -1 || s.myTurn) return; // 落子前再核（防中途重开/已结束）
      const mv = decideGomokuMove(s.board, 1, s.level); // AI 执白（seat 1）
      placeStone(mv.x, mv.y, 1);
    }, 650 + Math.random() * 700);
    aiPendingRef.current = { key: guardKey, timer };
  }, [myTurn, winner, moves, gameSeq, placeStone]);

  // 卸载清悬挂定时器
  useEffect(() => () => {
    if (aiPendingRef.current) window.clearTimeout(aiPendingRef.current.timer);
  }, []);

  const endTitle = winner === 0 ? '你赢了' : winner === 1 ? '你输了' : '平局';
  const endSub = winner === 0
    ? `你执黑连成五子 · 共 ${moves} 手 · ${GM_LEVEL_NAMES[level]} AI 甘拜下风`
    : winner === 1
      ? `白棋先你一步连成五子 · 共 ${moves} 手 · ${GM_LEVEL_NAMES[level]} AI`
      : `棋盘落满 ${moves} 手不分胜负 · 再战一局？`;

  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: WOOD_BG }}>
      {/* 顶部柔光 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[280px]" style={{
        background: 'radial-gradient(ellipse 85% 55% at 50% -14%, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.18) 40%, transparent 72%)',
      }} />
      {/* 顶栏：返回（左）+ 第 N 手（右） */}
      <div className="relative z-10 flex shrink-0 items-center justify-between px-4 pt-[54px]">
        <button type="button" aria-label="返回首页" onClick={onExit} className={`-ml-1 flex items-center rounded-full px-3 py-1.5 text-[14px] font-semibold text-[#3d2b1a] active:opacity-60 ${GLASS} ${GLASS_SHADOW}`}>
          <ChevronLeft className="h-4 w-4" /> 返回
        </button>
        <div className={`rounded-full px-3 py-1 text-[12px] font-bold ${INK_SOFT} ${GLASS}`}>
          第 <b className="tabular-nums text-[#a5761f]">{moves}</b> 手 · {GM_LEVEL_NAMES[level]} AI
        </div>
      </div>

      {/* 难度三胶囊（切档即开新局）——选中态金环金投影拉开层次 */}
      <div className="relative z-10 flex shrink-0 justify-center gap-2 px-4 pt-2.5">
        {GM_LEVELS.map((l) => (
          <button key={l} type="button" onClick={() => pickLevel(l)} className={`rounded-full px-4 py-1.5 text-[13px] font-bold transition-colors active:scale-95 ${
            level === l
              ? `${GOLD_BTN} ring-2 ring-white/70 shadow-[0_4px_14px_rgba(201,151,63,0.45)]`
              : `${GLASS} ${INK_SOFT}`
          }`}>
            {GM_LEVEL_NAMES[l]}
          </button>
        ))}
      </div>

      {/* v4.9.92 功能完善：悔棋 / 重新开局（对局中常驻入口；悔棋在 AI 思考中与历史不足时不可点） */}
      <div className="relative z-10 flex shrink-0 items-center justify-center gap-2 px-4 pt-2">
        <button
          type="button"
          aria-label="悔棋（撤销我和 AI 各一手）"
          disabled={winner !== -1 || !myTurn || histRef.current.length < 2}
          onClick={undoMove}
          className={`rounded-full border border-[#c9973f]/40 bg-white/55 px-3.5 py-1 text-[11.5px] font-bold text-[#8a6b4a] backdrop-blur-xl transition active:scale-95 disabled:opacity-35 ${GLASS_SHADOW}`}
        >
          <Undo2 className="mr-0.5 inline h-3 w-3" /> 悔棋
        </button>
        <button
          type="button"
          aria-label="重新开局"
          disabled={winner !== -1 && moves === 0}
          onClick={resetGame}
          className={`rounded-full border border-[#3d2b1a]/15 bg-white/55 px-3.5 py-1 text-[11.5px] font-bold text-[#6b4f35] backdrop-blur-xl transition active:scale-95 ${GLASS_SHADOW}`}
        >
          <RotateCcw className="mr-0.5 inline h-3 w-3" /> 重新开局
        </button>
      </div>

      {/* 计分板：我（执黑）vs AI（执白），当前行动方金环 */}
      <div className="relative z-10 mt-3 flex shrink-0 items-center justify-center gap-3">
        <div className={`flex items-center gap-2 rounded-2xl px-3 py-2 ${winner === -1 && myTurn ? 'bg-white/75 ring-1 ring-[#c9973f]/60' : GLASS_SOFT}`}>
          <span className="h-5 w-5 rounded-full" style={{ background: STONE_BLACK, boxShadow: STONE_SHADOW }} />
          <span className={`text-[13px] font-bold ${INK}`}>我 · 执黑</span>
        </div>
        <span className={`text-[11px] font-black tracking-widest ${INK_FAINT}`}>VS</span>
        <div className={`flex items-center gap-2 rounded-2xl px-3 py-2 ${winner === -1 && !myTurn ? 'bg-white/75 ring-1 ring-[#c9973f]/60' : GLASS_SOFT}`}>
          <span className="h-5 w-5 rounded-full" style={{ background: STONE_WHITE, boxShadow: STONE_SHADOW }} />
          <span className={`text-[13px] font-bold ${INK}`}>AI · 执白</span>
        </div>
      </div>

      {/* 棋盘（底部留出回合横幅空间） */}
      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-4 pb-[76px] pt-3.5">
        <GomokuBoard
          board={board}
          canPlace={winner === -1 && myTurn}
          mySeat={0}
          lastMove={lastMove}
          winLine={winLine}
          onPlace={(x, y) => placeStone(x, y, 0)}
        />
      </div>

      {/* 回合横幅：轮到你（墨色脉动）/ AI 思考中（浅胶囊）/ 对局结束 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-[max(14px,env(safe-area-inset-bottom))] z-10 flex justify-center px-6">
        {winner === -1 && myTurn && (
          <div className={`flex items-center gap-2 rounded-full px-4 py-2 text-[14px] font-bold ${INK_BTN}`} style={{ animation: 'gmPulse 1.6s ease-in-out infinite' }}>
            <Sparkles className="h-4 w-4" /> 轮到你了 · 执黑
          </div>
        )}
        {winner === -1 && !myTurn && (
          <div className={`flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold ${INK_SOFT} ${GLASS}`}>
            <span className="h-2 w-2 rounded-full bg-[#c9973f]" style={{ animation: 'gmPulse 1.6s ease-in-out infinite' }} />
            AI 思考中…
          </div>
        )}
        {winner !== -1 && (
          <div className={`flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold ${INK_SOFT} ${GLASS}`}>
            <Trophy className="h-4 w-4 text-[#c9973f]" /> 对局结束
          </div>
        )}
      </div>
      <style>{'@keyframes gmPulse { 0%,100% { opacity: 1; } 50% { opacity: 0.55; } }'}</style>

      {/* 结束浮层：胜/负/平 三种大字 + 再来一局 + 返回（棋盘金框在浮层后可见） */}
      {winner !== -1 && (
        <div className="absolute inset-0 z-30 flex items-center justify-center px-5 backdrop-blur-[2px]" style={{ background: 'rgba(61,43,26,0.28)' }}>
          <div
            className="relative w-[320px] overflow-hidden rounded-3xl p-6 pt-[26px] text-center shadow-[0_22px_50px_rgba(61,43,26,0.38)]"
            style={{
              animation: 'gmPopCard .3s cubic-bezier(.2,.9,.3,1.2) both',
              background: 'rgba(255,255,255,0.96)',
              border: winner === 0 ? '2px solid #f5b73d' : '1px solid rgba(61,43,26,0.12)',
            }}
          >
            <style>{'@keyframes gmPopCard { from { transform: scale(.7); opacity: 0; } }'}</style>
            {/* v4.9.92 美化：胜局金渐变顶饰条 / 负局墨条 */}
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-[6px]"
              style={{ background: winner === 0 ? 'linear-gradient(90deg,#f5b73d,#e7b45a,#a5761f)' : 'linear-gradient(90deg,#3d2b1a,#6b4f35,#3d2b1a)' }}
            />
            <div className={`mx-auto grid h-12 w-12 place-items-center rounded-full ${winner === 0 ? 'ring-4 ring-[#c9973f]/20' : ''}`} style={{ background: winner === 0 ? 'rgba(201,151,63,0.15)' : 'rgba(61,43,26,0.07)' }}>
              {winner === 0
                ? <Trophy className="h-6 w-6 text-[#a5761f]" />
                : winner === 1
                  ? <Swords className="h-6 w-6 text-[#6b4f35]" />
                  : <span className="flex items-center"><span className="h-3.5 w-3.5 rounded-full" style={{ background: STONE_BLACK }} /><span className="-ml-1 h-3.5 w-3.5 rounded-full" style={{ background: STONE_WHITE }} /></span>}
            </div>
            <div className={`mt-2 text-[34px] font-black leading-none ${winner === 0 ? 'bg-gradient-to-b from-[#e7b45a] to-[#a5761f] bg-clip-text text-transparent' : INK}`}>{endTitle}</div>
            <div className={`mt-2 text-[12.5px] font-medium ${INK_SOFT}`}>{endSub}</div>
            <button type="button" onClick={resetGame} className={`mt-5 flex w-full items-center justify-center gap-2 rounded-full py-3 text-[16px] font-bold shadow-[0_6px_16px_rgba(201,151,63,0.5)] transition active:scale-95 ${GOLD_BTN}`}>
              <RefreshCw className="h-4 w-4" /> 再来一局
            </button>
            <button type="button" onClick={onExit} className={`mt-3 flex w-full items-center justify-center gap-2 rounded-full border border-[#3d2b1a]/15 bg-white/70 py-2.5 text-[15px] font-bold backdrop-blur-xl ${INK}`}>
              <ChevronLeft className="h-4 w-4" /> 返回
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- 房间大厅（双人版：座位即棋色，0 执黑先行） ----------------
function RoomLobby({ room, onToast, onLeave, setSheet, markExited }: {
  room: GameRoomView; onToast: (m: string) => void; onLeave: () => void; setSheet: (s: 'none' | 'invite') => void; markExited: (roomId: string) => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const resolveMember = useResolveMember();
  const iAmHost = room.hostUserId === myUserId;
  const [busy, setBusy] = useState(false);
  const roomNo = room.id.slice(-6).toUpperCase();
  const full = room.members.length >= 2; // gomoku 房 2 人满（满员后邀请入口收起）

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
    markExited(room.id); // 退出标记先行（SSE 回声不再拉回房间界面）
    try {
      await onlineApi.gameLeave(room.id);
      useOnline.getState().setGameRoom(null);
    } catch { /* 房间已散 */ }
    onLeave();
  };

  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: WOOD_BG }}>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[280px]" style={{
        background: 'radial-gradient(ellipse 85% 55% at 50% -14%, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.18) 40%, transparent 72%)',
      }} />
      <IOSNavBar
        title="五子棋房间" large={false} transparent
        left={
          <button type="button" aria-label="退出房间" onClick={() => void leave()} className="-ml-1 flex items-center text-[17px] text-[#3d2b1a] active:opacity-50">
            <LogOut className="h-5 w-5" /> 退出
          </button>
        }
        right={null}
      />
      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-4 pb-6">
        {/* 房间号 + 人数（双人局） */}
        <div className={`mx-auto mt-1 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium ${INK_SOFT} ${GLASS}`}>
          <span className={INK_FAINT}>房间 {roomNo}</span>
          <span className="h-3 w-px bg-[#3d2b1a]/12" />
          <span className="font-bold tabular-nums text-[#a5761f]">{room.members.length}/2</span>
        </div>

        {/* 双座位（座位即棋色：0 执黑先行 / 1 执白） */}
        <div className="mx-auto mt-4 flex w-full max-w-[340px] items-start justify-center gap-8">
          {[0, 1].map((seat) => {
            const m = room.members.find((x) => x.seat === seat) ?? null;
            if (!m) {
              return (
                <div key={`slot-${seat}`} className="flex w-[92px] flex-col items-center gap-1.5">
                  <span className="flex h-[62px] w-[62px] items-center justify-center rounded-full border-[1.5px] border-dashed border-[#b98a4e]/70 bg-white/50">
                    <Plus className="h-5 w-5 text-[#b98a4e]" />
                  </span>
                  <span className={`text-[11px] font-medium ${INK_FAINT}`}>等待加入</span>
                  <span className={`flex items-center gap-1 text-[10px] ${INK_FAINT}`}>
                    <span className="h-2 w-2 rounded-full" style={{ background: seat === 0 ? STONE_BLACK : STONE_WHITE }} />
                    {seat === 0 ? '执黑 · 先行' : '执白 · 后行'}
                  </span>
                </div>
              );
            }
            const r = resolveMember(m);
            return (
              <div key={m.id} className="flex w-[92px] flex-col items-center gap-1.5">
                <span className="rounded-full shadow-[0_3px_12px_rgba(61,43,26,0.18)]">
                  <AvatarImg src={r.avatar} name={r.name} size={62} shape="circle" noText={r.noText} />
                </span>
                <span className="flex max-w-full items-center gap-1">
                  <span className="max-w-[76px] truncate text-[12px] font-bold text-[#3d2b1a]">{r.name}</span>
                  {room.hostUserId === m.userId && m.kind === 'user' && (
                    <span className="flex shrink-0 items-center rounded-full bg-[#f0b429] px-1 py-[1px] text-[8.5px] font-bold text-[#5b3a06] shadow"><Crown className="h-2 w-2" />房主</span>
                  )}
                </span>
                <span className={`flex items-center gap-1 text-[10px] font-medium ${INK_FAINT}`}>
                  <span className="h-2 w-2 rounded-full" style={{ background: seat === 0 ? STONE_BLACK : STONE_WHITE }} />
                  {seat === 0 ? '执黑 · 先行' : '执白 · 后行'}
                </span>
              </div>
            );
          })}
        </div>

        {/* 桌心：黑白双子对望（玻璃胶囊装饰） */}
        <div className="relative my-2.5 flex h-[64px] w-full items-center justify-center">
          <div className={`absolute inset-x-8 top-1/2 h-[46px] -translate-y-1/2 rounded-[999px] ${GLASS} ${GLASS_SHADOW}`}>
            <div className="absolute inset-0 flex items-center justify-center gap-2.5">
              <span className="h-6 w-6 rounded-full" style={{ background: STONE_BLACK, boxShadow: STONE_SHADOW }} />
              <span className="text-[11px] font-black tracking-widest text-[#8a6b4a]">VS</span>
              <span className="h-6 w-6 rounded-full" style={{ background: STONE_WHITE, boxShadow: STONE_SHADOW }} />
            </div>
          </div>
        </div>

        {/* 邀请好友（好友 + AI 角色单表混排浮层——照抄跳一跳机主令）；满员即收起入口 */}
        {iAmHost && !full && (
          <button type="button" onClick={() => setSheet('invite')} className={`mx-auto mt-4 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl py-3 text-[15px] font-bold text-[#a5761f] active:opacity-70 ${GLASS} ${GLASS_SHADOW}`}>
            <Users className="h-4 w-4" /> 邀请好友
          </button>
        )}
        {iAmHost && (
          <button type="button" disabled={busy} onClick={() => void start()} className={`mx-auto mt-3 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl py-3.5 text-[16px] font-bold active:scale-[0.98] disabled:opacity-50 ${GOLD_BTN}`}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {busy ? '开局中…' : '开局'}
          </button>
        )}
        {!iAmHost && (
          <div className={`mx-auto mt-5 flex w-full max-w-[320px] items-center justify-center rounded-2xl py-3 text-[13px] font-medium ${INK_SOFT} ${GLASS_SOFT}`}>
            等房主开局
          </div>
        )}
        <div className={`mx-auto mt-3 text-center text-[11px] font-medium ${INK_FAINT}`}>不满 2 人开局会自动补 AI 路人 · 座位在前者执黑先行</div>
      </div>
    </div>
  );
}

// ---------------- 邀请浮层（好友 + AI 角色单表白玻璃；五子棋房 2 人满） ----------------
function InviteSheet({ room, onClose, onToast }: {
  room: GameRoomView; onClose: () => void; onToast: (m: string) => void;
}) {
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  const [busy, setBusy] = useState(false);
  const full = room.members.length >= 2; // gomoku 房 2 人满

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
      // 三步流水（照抄跳一跳机主令）：先以我的口吻落一张由我发出的邀请卡（点卡片回房间）
      const meProfile = useOnline.getState().me;
      const myName = meProfile ? (platformName(meProfile, 'wx') || meProfile.nickname || '我') : '我';
      const inviteNotes = [
        `来一局五子棋？你执黑我执白，点下面的卡片进房间~`,
        `五子棋房间开好了，就等你入座，点卡片直接进~`,
        `敢不敢比比谁先连成五子？点卡片进房间，我先让你一手~`,
      ];
      appendLocalGameCard('wx', c.id, {
        gameKind: 'gomoku', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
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
      // 再由 AI 回一张「同意卡」给我（点卡片回房间大厅开局）
      const acceptNotes = [
        '来啦来啦！棋盘我都擦亮了，就等你开局落第一子~点这张卡回房间',
        '收到！我已经在白棋位坐好，快点开局吧，手都痒了~',
        '进房间啦！五子棋我可不手下留情，点卡片回房间开局吧~',
      ];
      appendLocalGameCard('wx', c.id, {
        gameKind: 'gomoku', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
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
    <div className="absolute inset-0 z-40 flex items-end bg-[#3d2b1a]/35" onClick={onClose}>
      <div
        className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl border-t border-white/80 bg-white/92 p-4 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#3d2b1a]/15" />
        <div className="flex items-center justify-between px-1 pb-3">
          <div className={`text-[17px] font-bold ${INK}`}>邀请好友</div>
          <button type="button" aria-label="关闭" onClick={onClose} className={`rounded-full px-2.5 py-1 text-[12.5px] font-medium ${INK_SOFT} ${GLASS}`}>关闭</button>
        </div>

        {full && (
          <div className="rounded-xl bg-[#f6ead2] px-3 py-8 text-center text-[13px] font-medium text-[#8a6b4a]">
            房间已满（五子棋双人局）· 等房主开局就能下啦
          </div>
        )}
        {!full && friends.length === 0 && chars.length === 0 && (
          <div className="rounded-xl bg-[#f6ead2] px-3 py-8 text-center text-[13px] font-medium text-[#8a6b4a]">
            还没有好友 · 先去微信「找人」加好友，或在联系人里添加 AI 角色
          </div>
        )}
        {!full && friends.map((f) => (
          <button key={`f-${f.userId}`} type="button" onClick={() => void inviteFriend(f.userId)} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#f6ead2]">
            <AvatarImg src={platformAvatar(f, 'wx') || f.avatar || undefined} name={onlineDisplayName(f, 'wx')} size={42} shape="circle" />
            <div className="min-w-0 flex-1">
              <div className={`truncate text-[15px] font-medium ${INK}`}>{onlineDisplayName(f, 'wx')}</div>
              <div className={`text-[11px] ${INK_FAINT}`}>{f.online ? '在线' : '离线'}</div>
            </div>
            <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${BLUE_BTN}`}>邀请</span>
          </button>
        ))}
        {!full && chars.map((c) => (
          <button
            key={`c-${c.id}`}
            type="button"
            disabled={busy}
            onClick={() => void addAi(c)}
            className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#f6ead2] disabled:opacity-50"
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

// ---------------- 联机对局（双人房态权威渲染 + AI 代跑看门狗） ----------------
/** v4.9.115 牌桌动态冒话节流（每位 AI 25s 冷却——三成概率说一句，终局必说）。
 *  机主令「删罐头：AI 根据人设记忆上下文和内容来说话」——只走 LLM（人设+记忆+棋局语境），
 *  LLM 挂了/没配 API 宁可沉默，不再播罐头台词。 */
const gmTalkAtRef = new Map<string, number>();
async function gmAiSay(room: GameRoomView, actor: GameMemberView, event: string, force = false): Promise<void> {
  const now = Date.now();
  if (!force) {
    if (now - (gmTalkAtRef.get(actor.id) ?? 0) < 25_000) return;
    if (Math.random() > 0.3) return;
  }
  gmTalkAtRef.set(actor.id, now);
  try {
    const history = (useOnline.getState().msgs[`k:${room.id}`] ?? []).slice(-12)
      .map((m) => ({ name: m.senderName || '牌友', text: m.content, from: (m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system') as 'ai' | 'user' | 'system' }));
    const segs = await gameAiChatReply(
      { id: actor.id, name: actor.name, localCharId: actor.localCharId, snapshot: actor.snapshot },
      {
        gameName: '五子棋',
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

function RoomGame({ room, onExit, onToast, markExited }: { room: GameRoomView; onExit: () => void; onToast: (m: string) => void; markExited: (roomId: string) => void; }) {
  const resolveMember = useResolveMember();
  const gm = room.gm;
  const myMember = room.members.find((m) => m.isMe) ?? null;
  const mySeat: 0 | 1 = myMember?.seat === 1 ? 1 : 0;
  const ended = room.status === 'ended';
  const roomNo = room.id.slice(-6).toUpperCase();
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 落子上报锁：一轮 POST 未回前忽略连点（服务端仍会权威拒绝，这里省一次噪音）
  const moveLockRef = useRef(false);

  const seatRows = useMemo(
    () => [...room.members].sort((a, b) => a.seat - b.seat).map((m) => ({ m, r: resolveMember(m) })),
    [room.members, resolveMember],
  );
  const myTurn = !!gm && gm.phase === 'playing' && room.status === 'playing' && !!myMember && gm.turnSeat === myMember.seat;
  const actorMember = gm ? room.members.find((m) => m.seat === gm.turnSeat) ?? null : null;
  const turnLabel = actorMember ? resolveMember(actorMember).name : '';
  // v4.9.112 牌桌动态（AI 按人设冒话 + 系统播报）——响应式订阅最近几条
  const gmChatRaw = useOnline((s) => (room ? s.msgs[`k:${room.id}`] ?? null : null));
  const gmTalks = (gmChatRaw ?? []).slice(-2);

  /** 我的落子上报：响应体带回最新房态即时 setGameRoom；被拒 → 拉 game() 权威态自愈 */
  const placeMove = useCallback((x: number, y: number): void => {
    if (!myMember || !gm || gm.phase !== 'playing' || gm.turnSeat !== myMember.seat || moveLockRef.current) return;
    moveLockRef.current = true;
    void onlineApi.gameGmMove(room.id, myMember.id, x, y)
      .then((r) => {
        const fresh = (r as { room?: GameRoomView }).room ?? null;
        if (fresh && fresh.id === room.id) {
          useOnline.getState().setGameRoom(fresh);
        } else {
          void onlineApi.game()
            .then((z) => { if (z.room?.id === room.id) useOnline.getState().setGameRoom(z.room); })
            .catch(() => undefined);
        }
      })
      .catch((e) => {
        // 被拒（非我回合/已占位/已结束）→ 拉权威态自愈 + 提示
        onToast((e as Error).message);
        void onlineApi.game()
          .then((z) => { if (z.room?.id === room.id) useOnline.getState().setGameRoom(z.room); })
          .catch(() => undefined);
      })
      .finally(() => { moveLockRef.current = false; });
  }, [gm, myMember, room.id, onToast]);

  /** 落子轻点：新手数落进房态（我或对方，恰好一记）→ 触感 + 木鱼轻响（重拉同手数不重复响） */
  const movesSeenRef = useRef<number | null>(null);
  useEffect(() => {
    if (!gm) return;
    if (movesSeenRef.current !== null && gm.moves > movesSeenRef.current) { hapticStone(); SND_STONE(); }
    movesSeenRef.current = gm.moves;
  }, [gm]);

  // 15s 轻量轮询兜底：SSE 丢帧/断线时自动拉权威房态（对端落子自愈显示）
  useEffect(() => {
    if (room.status !== 'playing') return;
    const iv = window.setInterval(() => {
      void onlineApi.game()
        .then((r) => { if (r.room?.id === room.id) useOnline.getState().setGameRoom(r.room); })
        .catch(() => undefined);
    }, 15_000);
    return () => window.clearInterval(iv);
  }, [room.id, room.status]);

  /** 我的 AI 座位代跑（机主令「AI 是我拉进来的，我浏览器替它下」）。
   *  v4.9.112 机主令「五款老游戏 AI 也按人设出牌」：不再统一 medium 档——
   *  gameGmStyle 按人设判棋力档（谨慎老练=hard / 均衡=medium / 随性=easy；
   *  LLM 挂了走人设哈希兜底），落子间隔也带节奏（easy 手起子落 / hard 装作在想），
   *  每 4 手有三成概率按人设冒话、终局必说。 */
  const aiPendingRef = useRef<{ key: string; timer: number } | null>(null);
  const aiStyleRef = useRef(new Map<string, Promise<'easy' | 'medium' | 'hard'>>());
  useEffect(() => {
    if (room.status !== 'playing' || !gm || gm.phase !== 'playing') return;
    const actor = room.members.find((m) => m.seat === gm.turnSeat);
    if (!actor || actor.kind !== 'ai' || !actor.mine) return;
    const guardKey = `${room.seed}:${gm.moves}`;
    const pending = aiPendingRef.current;
    if (pending) {
      if (pending.key === guardKey) return; // 同一决策点等待中
      window.clearTimeout(pending.timer);
    }
    if (!aiStyleRef.current.has(actor.id)) {
      aiStyleRef.current.set(actor.id, gameGmStyle({ id: actor.id, name: actor.name, localCharId: actor.localCharId, snapshot: actor.snapshot }));
    }
    void aiStyleRef.current.get(actor.id)?.then((style) => {
      // easy 手起子落（0.4s）；medium 常规；hard 装作在想（1.4s+）
      const [lo, hi] = style === 'easy' ? [280, 700] : style === 'hard' ? [1300, 2600] : [800, 1800];
      const timer = window.setTimeout(() => {
        aiPendingRef.current = null;
        // 落子前再核权威态（防定时器悬挂回合已变/已结算）
        const z = useOnline.getState().gameRoom;
        if (!z || z.id !== room.id || z.status !== 'playing' || !z.gm) return;
        if (z.gm.phase !== 'playing' || z.gm.turnSeat !== actor.seat) return;
        const mv = decideGomokuMove(z.gm.board, actor.seat === 1 ? 1 : 0, style);
        void onlineApi.gameGmMove(room.id, actor.id, mv.x, mv.y)
          .then((r) => {
            const fresh = (r as { room?: GameRoomView }).room ?? null;
            if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
            // 冒话：落子后三成概率按人设说一句（第 ${moves} 手落 (x,y)）
            void gmAiSay(room, actor, `TA 执${actor.seat === 0 ? '黑' : '白'}在第 ${(z.gm?.moves ?? 0) + 1} 手落在了 (${mv.x}, ${mv.y})`);
          })
          .catch(() => {
            // 被拒 → 拉权威态重试下一轮看门狗
            void onlineApi.game()
              .then((z2) => { if (z2.room?.id === room.id) useOnline.getState().setGameRoom(z2.room); })
              .catch(() => undefined);
          });
      }, lo + Math.random() * (hi - lo));
      aiPendingRef.current = { key: guardKey, timer };
    });
    // profile 加载期间先占位防重复决策
    if (!aiPendingRef.current) aiPendingRef.current = { key: guardKey, timer: 0 };
  }, [room, gm]);

  // 终局：我的 AI 按人设说一句（赢了得意/输了服气或嘴硬）
  const gmEndTalkRef = useRef('');
  useEffect(() => {
    if (room.status !== 'ended' || !gm || gm.phase !== 'ended') return;
    const key = `${room.id}:${room.seed}`;
    if (gmEndTalkRef.current === key) return;
    gmEndTalkRef.current = key;
    const myAi = room.members.find((m) => m.kind === 'ai' && m.mine);
    if (!myAi) return;
    const iWon = gm.winner === myAi.seat;
    const opp = room.members.find((m) => m.id !== myAi.id);
    void gmAiSay(room, myAi, `五子棋终局：TA 执${myAi.seat === 0 ? '黑' : '白'}${iWon ? '赢了' : '输了'}，共 ${gm.moves} 手，对手是${opp?.name ?? '对方'}`, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.status, gm?.phase]);

  // 卸载清干净悬挂定时器
  useEffect(() => () => {
    if (aiPendingRef.current) window.clearTimeout(aiPendingRef.current.timer);
  }, []);

  // 结算一次性音感：胜 hapticWin + 号角、负轻震 hapticJump、平/中断中性（ref 防抖）
  const winBuzzRef = useRef(false);
  useEffect(() => {
    if (!ended || winBuzzRef.current || !gm) return;
    winBuzzRef.current = true;
    if (gm.phase === 'ended' && myMember && gm.winner === myMember.seat) { SND_WIN(); hapticWin(); }
    else if (gm.phase === 'ended' && gm.winner >= 0) { SND_LOSS(); hapticJump(); }
    else if (gm.phase === 'ended' && gm.winner === -1) { SND_DRAW(); }
    // v4.9.76 战绩中心喂点：五子棋一局一档（胜 +3 / 平 +1，中断局不记）
    if (gm.phase === 'ended' && myMember) {
      const iW = gm.winner === myMember.seat;
      const dr = gm.winner === -1;
      const opp = room.members.find((m) => !m.isMe) ?? null;
      recordGameResult({
        kind: 'gomoku',
        rank: iW ? 1 : dr ? 1 : 2,
        total: Math.max(2, room.members.length),
        delta: iW ? 3 : dr ? 1 : 0,
        outcome: iW ? 'win' : dr ? 'draw' : 'loss',
        note: `对手 ${opp ? resolveMember(opp).name : '对方'} · ${gm.moves}手`,
        players: room.members.filter((m) => !m.isMe).map((m) => ({ name: resolveMember(m).name, avatar: resolveMember(m).avatar })),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);

  const restart = async (): Promise<void> => {
    try {
      const r = await onlineApi.gameRestart(room.id); // 任意在座成员可点（服务端 v4.9.61 放开）
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      if (aiPendingRef.current) { window.clearTimeout(aiPendingRef.current.timer); aiPendingRef.current = null; }
      winBuzzRef.current = false;
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const leave = async (): Promise<void> => {
    // 先打退出标记（SSE ended 回声不再拉回房间界面），再走网络拆座位
    markExited(room.id);
    try {
      await onlineApi.gameLeave(room.id);
    } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
    onExit();
  };

  // 结算文案（interrupted：中途散场——服务端 resultJson.interrupted 标记，或房间已散而棋局未终局）
  const interrupted = ended && (room.resultJson?.interrupted === true || (!!gm && gm.phase === 'playing'));
  const iWon = !!gm && gm.phase === 'ended' && !!myMember && gm.winner === myMember.seat;
  const draw = !!gm && gm.phase === 'ended' && gm.winner === -1;
  const oppMember = room.members.find((m) => !m.isMe) ?? null;
  const oppName = oppMember ? resolveMember(oppMember).name : '对方';
  const endTitle = interrupted ? '对局中断' : iWon ? '你赢了' : draw ? '平局' : '你输了';
  const endSub = interrupted
    ? '有人离开了房间，本局不计入战绩'
    : iWon
      ? `${oppName} 被你五子连线击败 · 共 ${gm?.moves ?? 0} 手`
      : draw
        ? `棋盘落满 · 共 ${gm?.moves ?? 0} 手 · 握手言和`
        : `${oppName} 先你一步连成五子 · 共 ${gm?.moves ?? 0} 手`;

  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: WOOD_BG }}>
      {/* 顶部柔光 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[280px]" style={{
        background: 'radial-gradient(ellipse 85% 55% at 50% -14%, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.18) 40%, transparent 72%)',
      }} />
      {/* 顶栏：退出（左）/ 房号（中）/ 设置（右） */}
      <div className="relative z-10 flex shrink-0 items-center justify-between px-4 pt-[54px]">
        <button type="button" aria-label="退出房间" onClick={() => void leave()} className={`-ml-1 flex items-center rounded-full px-3 py-1.5 text-[14px] font-semibold text-[#3d2b1a] active:opacity-60 ${GLASS} ${GLASS_SHADOW}`}>
          <ChevronLeft className="h-4 w-4" /> 退出
        </button>
        <div className={`rounded-full px-3 py-1 text-[11.5px] font-bold ${INK_FAINT} ${GLASS}`}>房间 {roomNo}</div>
        <button type="button" aria-label="设置" onClick={() => setSettingsOpen(true)} className={`flex h-8 w-8 items-center justify-center rounded-full text-[#6b4f35] active:scale-95 ${GLASS}`}>
          <SettingsIcon className="h-4 w-4" />
        </button>
      </div>

      {/* 计分板：双方头像 + 名字 + 执子标记（当前行动者金环 + 脉动点）+ 手数小徽 */}
      <div className="relative z-10 mt-2.5 flex shrink-0 items-center justify-center gap-2.5 px-3">
        {seatRows.map(({ m, r }) => {
          const isTurn = !ended && !!gm && gm.phase === 'playing' && gm.turnSeat === m.seat;
          return (
            <div key={m.id} className={`flex items-center gap-2.5 rounded-2xl px-3 py-2 ${isTurn ? 'border border-[#c9973f]/40 bg-white/75 ring-1 ring-[#c9973f]/60 backdrop-blur-lg' : GLASS_SOFT}`}>
              <span className="relative">
                <AvatarImg src={r.avatar} name={r.name} size={42} shape="circle" noText={r.noText} />
                {isTurn && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-pulse rounded-full bg-[#c9973f] ring-2 ring-white" />}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: m.seat === 0 ? STONE_BLACK : STONE_WHITE, boxShadow: '0 1px 1px rgba(61,43,26,0.3)' }} />
                  <span className={`max-w-[88px] truncate text-[12.5px] font-bold ${m.isMe ? 'text-[#a5761f]' : INK}`}>{r.name}</span>
                </span>
                <span className={`mt-0.5 block text-[10px] font-medium ${INK_FAINT}`}>
                  {m.seat === 0 ? '执黑 · 先行' : '执白 · 后行'}{m.isMe ? ' · 我' : ''}
                </span>
              </span>
            </div>
          );
        })}
        <div className={`flex flex-col items-center rounded-full px-2.5 py-1.5 ${GLASS} ${GLASS_SHADOW}`}>
          <span className="text-[9.5px] font-bold text-[#8a6b4a]">手数</span>
          <span className={`text-[15px] font-black leading-none tabular-nums ${INK}`}>{gm?.moves ?? 0}</span>
        </div>
      </div>

      {/* v4.9.112 牌桌动态（计分板下方：AI 冒话/系统播报，按人设个性可见） */}
      {gmTalks.length > 0 && (
        <div data-testid="gm-talks" className="pointer-events-none relative z-10 mt-1.5 flex shrink-0 flex-col items-center gap-1 px-6">
          {gmTalks.map((m) => (
            // v4.9.126 机主令「全部游戏信息历史记录我的信息在左面，别人的在右面」：我的冒话靠左、别人靠右、系统播报居中
            <span
              key={m.id}
              className={`max-w-[86%] truncate rounded-full px-3 py-1 text-[11px] font-semibold ${m.kind === 'system' ? 'bg-[#3d2b1a]/62 text-white' : `bg-white/90 ${INK} ${m.senderId === myMember?.id ? 'self-start' : 'self-end'}`}`}
              data-testid={m.kind !== 'system' ? (m.senderId === myMember?.id ? 'gm-chat-mine-row' : 'gm-chat-other-row') : undefined}
            >
              {m.kind === 'system' ? m.content : `${m.senderName || '牌友'}：${m.content}`}
            </span>
          ))}
        </div>
      )}

      {/* 棋盘（底部留出回合横幅空间） */}
      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-4 pb-[76px] pt-3.5">
        {gm ? (
          <GomokuBoard
            board={gm.board} canPlace={myTurn} mySeat={mySeat} lastMove={gm.lastMove} winLine={gm.winLine}
            onPlace={(x, y) => placeMove(x, y)}
          />
        ) : !ended ? (
          <div className={`mx-auto mt-16 flex w-fit items-center gap-2 rounded-full px-4 py-2 text-[13px] font-medium ${INK_SOFT} ${GLASS}`}>
            <Loader2 className="h-4 w-4 animate-spin" /> 对局状态同步中…
          </div>
        ) : null}
      </div>

      {/* 回合横幅三态：轮到你（墨色脉动胶囊）/ 对方思考中（浅胶囊）；ended 不显示（结算浮层接管） */}
      {!ended && gm && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[max(14px,env(safe-area-inset-bottom))] z-10 flex justify-center px-6">
          {myTurn ? (
            <div className={`flex items-center gap-2 rounded-full px-4 py-2 text-[14px] font-bold ${INK_BTN}`} style={{ animation: 'gmPulse 1.6s ease-in-out infinite' }}>
              <Sparkles className="h-4 w-4" /> 轮到你 · {mySeat === 0 ? '执黑' : '执白'}
            </div>
          ) : (
            <div className={`flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold ${INK_SOFT} ${GLASS}`}>
              <span className="h-2 w-2 rounded-full bg-[#c9973f]" style={{ animation: 'gmPulse 1.6s ease-in-out infinite' }} />
              {turnLabel} 思考中…
            </div>
          )}
        </div>
      )}
      <style>{'@keyframes gmPulse { 0%,100% { opacity: 1; } 50% { opacity: 0.55; } }'}</style>

      {/* 结算浮层：胜/负/平/中断 大字 + 对方名；连线金框在棋盘上（浮层压底不遮盘） */}
      {ended && (
        <div className="absolute inset-0 z-30 flex items-end justify-center px-5 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-[1px]" style={{ background: 'rgba(61,43,26,0.22)' }}>
          <div
            className="w-full max-w-[340px] rounded-3xl p-5 shadow-2xl"
            style={{
              animation: 'gmPopCard .3s cubic-bezier(.2,.9,.3,1.2) both',
              background: 'rgba(255,255,255,0.95)',
              border: iWon ? '2px solid #f5b73d' : '1px solid rgba(61,43,26,0.12)',
            }}
          >
            <style>{'@keyframes gmPopCard { from { transform: scale(.7); opacity: 0; } }'}</style>
            <div className="flex items-center gap-3.5">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full" style={{ background: iWon ? 'rgba(201,151,63,0.15)' : 'rgba(61,43,26,0.07)' }}>
                {iWon
                  ? <Trophy className="h-6 w-6 text-[#a5761f]" />
                  : interrupted
                    ? <X className="h-6 w-6 text-[#8a6b4a]" />
                    : draw
                      ? <span className="flex items-center"><span className="h-3.5 w-3.5 rounded-full" style={{ background: STONE_BLACK }} /><span className="-ml-1 h-3.5 w-3.5 rounded-full" style={{ background: STONE_WHITE }} /></span>
                      : <Swords className="h-6 w-6 text-[#6b4f35]" />}
              </div>
              <div className="min-w-0">
                <div className={`text-[28px] font-black leading-none ${iWon ? 'bg-gradient-to-b from-[#e7b45a] to-[#a5761f] bg-clip-text text-transparent' : INK}`}>{endTitle}</div>
                <div className={`mt-1.5 text-[12px] font-medium ${INK_SOFT}`}>{endSub}</div>
              </div>
            </div>
            <button type="button" onClick={() => void restart()} className={`mt-4 flex w-full items-center justify-center gap-2 rounded-full py-3 text-[16px] font-bold active:scale-95 ${GOLD_BTN}`}>
              <RefreshCw className="h-4 w-4" /> 再来一局
            </button>
            <button
              type="button" onClick={() => void leave()}
              className={`mt-2.5 flex w-full items-center justify-center gap-2 rounded-full border border-[#3d2b1a]/15 bg-white/70 py-2.5 text-[15px] font-bold ${INK}`}
            >
              <ChevronLeft className="h-4 w-4" /> 返回
            </button>
          </div>
        </div>
      )}

      {settingsOpen && <GmSettingsPanel onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

// ---------------- v4.9.65 机主令「战绩/排行榜/设置」：面板三件套 ----------------
/** 面板通用壳：暖木渐变底 + pt-[54px] 避状态栏 + 标题/关闭（对齐跳一跳 JjPanelShell） */
function GmPanelShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-40 flex flex-col pt-[54px]" style={{ animation: 'gmPanelIn .18s ease-out both', background: WOOD_BG }}>
      <style>{'@keyframes gmPanelIn { from { opacity: 0; transform: translateY(10px); } }'}</style>
      <div className="relative flex h-[52px] shrink-0 items-center justify-between px-4">
        <span className={`text-[17px] font-black ${INK}`}>{title}</span>
        <button
          type="button" aria-label="关闭" onClick={onClose}
          className={`flex h-8 w-8 items-center justify-center rounded-full text-[#6b4f35] active:scale-95 ${GLASS}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-[max(20px,env(safe-area-inset-bottom))]">{children}</div>
    </div>
  );
}

/** 我的战绩：最近 20 局双人联机对局（胜/负/平/中断徽标 + 对手名 + 手数 + 时间） */
function GmStatsPanel({ onClose, onToast }: { onClose: () => void; onToast: (m: string) => void }) {
  const me = useOnline((s) => s.me);
  const [items, setItems] = useState<GmHistoryLite[] | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!me) { setLoading(false); setItems([]); return; }
    let alive = true;
    setLoading(true);
    onlineApi.gameGmHistory()
      .then((r) => { if (alive) setItems((r.history ?? []) as unknown as GmHistoryLite[]); })
      .catch((e) => { if (alive) { onToast((e as Error).message); setItems([]); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <GmPanelShell title="我的战绩" onClose={onClose}>
      <div className={`mb-2.5 text-center text-[11px] font-medium ${INK_FAINT}`}>最近 20 局双人联机对局 · 胜 +3 / 平 +1 积分</div>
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
          还没有打完的联机对局 · 单人挑战也可以练棋哦
        </div>
      )}
      {!loading && items && items.map((h) => {
        const d = new Date(h.at);
        const time = `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const opp = h.members.find((x) => !x.isMe) ?? null;
        // v4.9.65 徽标口径（胜绿 · 负灰 · 平金 · 中断淡）
        const badgeCls = h.result === 'win'
          ? 'bg-[#3f9e7a] text-white'
          : h.result === 'loss'
            ? 'bg-[#3d2b1a]/10 text-[#6b4f35]'
            : h.result === 'draw'
              ? 'bg-gradient-to-b from-[#ffd88f] to-[#f2a65a] text-[#5b2e14]'
              : 'bg-[#3d2b1a]/8 text-[#8a6b4a]';
        const badgeText = h.result === 'win' ? '胜' : h.result === 'loss' ? '负' : h.result === 'draw' ? '平' : '中断';
        return (
          <div key={h.roomId} className={`mb-2.5 rounded-2xl p-3 ${GLASS} ${GLASS_SHADOW}`}>
            <div className="flex items-center gap-2.5">
              <AvatarImg src={(opp?.avatar || h.opponentAvatar) || undefined} name={h.opponentName || opp?.name || '对手'} size={36} shape="circle" noText={opp?.kind === 'ai'} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className={`shrink-0 rounded-full px-2 py-[2px] text-[10.5px] font-black ${badgeCls}`}>{badgeText}</span>
                  <span className={`truncate text-[13.5px] font-bold ${INK}`}>{h.opponentName || opp?.name || '对手'}</span>
                </div>
                <div className={`mt-0.5 text-[11px] font-medium ${INK_FAINT}`}>共 {h.moves} 手 · {time} · 房间 {h.roomNo}</div>
              </div>
              <span className={`shrink-0 text-[15px] font-black tabular-nums ${h.myScore > 0 ? 'text-[#a5761f]' : INK}`}>
                {h.result === 'interrupted' ? '—' : h.myScore > 0 ? `+${h.myScore}` : '0'}
              </span>
            </div>
          </div>
        );
      })}
    </GmPanelShell>
  );
}

/** 排行榜：联机好友（胜场 → 总积分 → 平局 → 局数；isMe 金环高亮） */
function GmRankPanel({ onClose, onToast }: { onClose: () => void; onToast: (m: string) => void }) {
  const me = useOnline((s) => s.me);
  const [rows, setRows] = useState<GmLeaderLite[] | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!me) { setLoading(false); setRows([]); return; }
    let alive = true;
    setLoading(true);
    onlineApi.gameGmLeaderboard()
      .then((r) => { if (alive) setRows((r.leaderboard ?? []) as unknown as GmLeaderLite[]); })
      .catch((e) => { if (alive) { onToast((e as Error).message); setRows([]); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <GmPanelShell title="好友排行榜" onClose={onClose}>
      <div className={`mb-2.5 text-center text-[11px] font-medium ${INK_FAINT}`}>联机好友 · 按胜场与总积分排名</div>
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
          className={`mb-2 flex items-center gap-2.5 rounded-2xl p-2.5 ${r.isMe ? `ring-1 ring-[#c9973f]/50 ${GLASS}` : GLASS}`}
        >
          <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-black tabular-nums ${i === 0 ? 'bg-gradient-to-b from-[#ffd88f] to-[#f2a65a] text-[#5b2e14]' : `text-[#6b4f35]`}`}>
            {i + 1}
          </span>
          <AvatarImg src={r.avatar || undefined} name={r.name} size={36} shape="circle" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1">
              <span className={`max-w-[110px] truncate text-[14px] font-bold ${INK}`}>{r.name}</span>
              {r.isMe && <span className="rounded-full bg-[#c9973f] px-1.5 py-[1px] text-[9px] font-black text-white">我</span>}
            </span>
            <span className={`mt-0.5 block text-[10.5px] font-medium ${INK_FAINT}`}>{r.games} 局 · 胜 {r.wins} · 平 {r.draws}</span>
          </span>
          <span className={`shrink-0 text-[14px] font-black tabular-nums ${INK}`}>{r.score}<span className="ml-0.5 text-[9px] font-bold">分</span></span>
        </div>
      ))}
    </GmPanelShell>
  );
}

/** 设置：音效 / BGM 开关 + 玩法说明（音效 localStorage 'gm-sound' / BGM 'gm-bgm' 持久） */
function GmSettingsPanel({ onClose }: { onClose: () => void }) {
  const [sound, setSound] = useState(true);
  const [bgm, setBgm] = useState(true);
  useEffect(() => {
    setSound(gmSoundEnabled());
    setBgm(gmBgmFlag.on());
  }, []);
  return (
    <GmPanelShell title="五子棋设置" onClose={onClose}>
      <button
        type="button" role="switch" aria-checked={sound} aria-label="游戏音效"
        onClick={() => { const v = !sound; setSound(v); setGmSound(v); if (v) SND_STONE(); }}
        className={`flex w-full items-center gap-3 rounded-2xl p-3.5 text-left active:scale-[0.98] ${GLASS} ${GLASS_SHADOW}`}
      >
        <span className="min-w-0 flex-1">
          <span className={`block text-[15px] font-bold ${INK}`}>游戏音效</span>
          <span className={`mt-0.5 block text-[11.5px] font-medium ${INK_FAINT}`}>落子木鱼轻响 / 胜负音程</span>
        </span>
        <span className={`flex h-[26px] w-[44px] shrink-0 items-center rounded-full p-[3px] transition-colors ${sound ? 'bg-[#c9973f]' : 'bg-[#3d2b1a]/20'}`}>
          <span className={`h-[20px] w-[20px] rounded-full bg-white shadow transition-transform ${sound ? 'translate-x-[18px]' : ''}`} />
        </span>
      </button>
      {/* v4.9.65 机主令「加轻快背景音乐（带开关）」：沉静木韵小曲，不压游戏音效 */}
      <button
        type="button" role="switch" aria-checked={bgm} aria-label="背景音乐"
        onClick={() => { const v = !bgm; setBgm(v); gmBgmFlag.set(v); }}
        className={`mt-2.5 flex w-full items-center gap-3 rounded-2xl p-3.5 text-left active:scale-[0.98] ${GLASS} ${GLASS_SHADOW}`}
      >
        <span className="min-w-0 flex-1">
          <span className={`block text-[15px] font-bold ${INK}`}>背景音乐</span>
          <span className={`mt-0.5 block text-[11.5px] font-medium ${INK_FAINT}`}>沉静木韵小曲循环播放，不压游戏音效</span>
        </span>
        <span className={`flex h-[26px] w-[44px] shrink-0 items-center rounded-full p-[3px] transition-colors ${bgm ? 'bg-[#c9973f]' : 'bg-[#3d2b1a]/20'}`}>
          <span className={`h-[20px] w-[20px] rounded-full bg-white shadow transition-transform ${bgm ? 'translate-x-[18px]' : ''}`} />
        </span>
      </button>
      <div className={`mt-4 rounded-2xl p-4 ${GLASS} ${GLASS_SHADOW}`}>
        <div className={`text-[13.5px] font-bold ${INK}`}>玩法说明</div>
        <p className={`mt-1.5 text-[12px] leading-relaxed ${INK_SOFT}`}>
          横、竖、斜任意方向先连成五子即获胜；棋盘落满无人连五为平局（自由式无禁手）。
          多人房间为双人对抗：座位在前者执黑先行；你拉进来的 AI 回合由你的浏览器代下；
          匹配陌生人不满 2 人时会自动补 AI 路人开局。落子只认服务端权威态，
          网络波动时对局会自动校准，放心下。
        </p>
      </div>
    </GmPanelShell>
  );
}
