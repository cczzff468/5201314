'use client';

/**
 * 你画我猜 App（v4.9.66 新建 · v4.9.67 毛玻璃胶囊风大改 · v4.9.68 灰白重排+抢答制
 * · v4.9.69 顶部留白根修+人设记忆语境化 AI+全局好友档案邀请）。
 *
 * v4.9.71 机主令全清单（黄蓝白卡通大改版，照机主发来的截图还原）：
 * - 「整体变成黄蓝白色」：浅蓝天蓝渐变底 + 白卡黑描边硬阴影 + 黄色主按钮黑描边糖果卡通风；
 *   「完成按钮我发给你的来」——所有主 CTA（开画/下一轮/发送/开局）全换黄色卡通按钮。
 * - 「画画的地方后面全部铺满，变成白色纸张」：画板白纸铺满整张卡（画布 absolute 铺满，
 *   坐标仍归一 0..1000，全员笔迹一致）；纸色改纯白。
 * - 「把时间放在词语那里」：词面+倒计时合成一条黄色卡通胶囊（⏱秒数 | 题目：XX）。
 * - 「时间再长一点，150 秒」：drawing 阶段 90s → 150s（DG_PHASE_SECONDS 共享常量）。
 * - 「把『想到就猜，谁先猜中谁赢+3』输入框删除，在聊天那里说出答案就算赢，也可以聊天」：
 *   双输入框退役 → 单聊天输入——非画者画中先当抢答猜（猜中赢、猜错落聊天流照样能聊），
 *   画者画中=提示词通道，其余阶段=普通聊天；AI 抢答词也落聊天流。
 * - 「下面的画笔颜色有的都出屏幕了，整理一下」：工具条 flex-wrap 自动换行永不溢出。
 * - 「人多的话要排序，一人画一次」：玩家条头像左上角标画序号（座位序=画序）、画者黄画笔徽、
 *   下一个画的人预提示「下个画」小签；词面行 reveal 阶段显示「下轮 XX」接棒提示。
 * - 系统播报进聊天流（猜中亮词/谁过了）：v4.9.126 起我发靠左黄泡、别人靠右白泡、系统居中胶囊。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Brush, ChevronLeft, Users, Play, Plus, LogOut, Loader2, RefreshCw, Crown, Dices,
  Trash2, Undo2, X, Send, Settings as SettingsIcon, Sparkles, Search, SkipForward, KeyRound,
  Lightbulb, Pipette, Eraser, Timer, Images,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { MatchSizePicker, useMatchSize } from '@/components/apps/match-size-picker';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor, ownerRealName } from '@/lib/ios/contacts-store';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import { platformAvatar, platformName, type GameRoomView, type GameMemberView, type OnlineMsg, type OnlineFriendInfo } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import { useSettings, useUI } from '@/lib/ios/store';
import { appendLocalGameCard } from '@/lib/games/game-invite';
import { DG_PHASE_SECONDS } from '@/lib/games/drawguess';
import {
  gameAiChatReply, gameDgDrawStrokes, gameDgGuessWord, gameDgRolePick, gameDgTableTalk,
  gameMemoryWrite, pickTableTalk, type GameChatMsg,
} from '@/lib/games/game-ai';
import { bindBgm, dgBgmFlag, hapticSpin, hapticStone, hapticWin } from '@/lib/games/game-audio';
import { useMyGlobalIdentity } from '@/lib/games/identity';
import { recordGameResult, loadDgArtworks, pushDgArtwork, clearDgArtworks, gameSoundAllOn, type DgArtwork } from '@/lib/games/records';
import { generateFreePhoto, imgGenConfigReady } from '@/lib/imggen';
import { describeImagesAuto } from '@/lib/vision-client';

// ---------------- 视觉令牌（v4.9.71 机主令「整体变成黄蓝白色」——照机主发来的卡通截图：
// 浅蓝天蓝底 + 白卡黑描边 + 黄色主按钮黑描边糖果卡通风） ----------------
const GLASS = 'border border-white/70 bg-white/60 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/40 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
/** v4.9.71 黄色卡通主按钮（黑描边 + 硬阴影）：完成/开局/发送等主 CTA 全用它（机主令「完成按钮
 *  按我发给你的图来」）；白色软按钮给次级动作 */
const INK_BTN = 'border-2 border-[#1d2b38] bg-gradient-to-b from-[#ffdf66] to-[#ffcf33] text-[#22303c] shadow-[0_3px_0_rgba(29,43,56,0.95)] active:translate-y-[2px] active:shadow-none';
const AMBER_BTN = INK_BTN;
const CARTOON_SOFT = 'border-2 border-[#1d2b38]/70 bg-white/95 text-[#22303c] shadow-[0_3px_0_rgba(29,43,56,0.6)] active:translate-y-[2px] active:shadow-none dark:bg-[#eef4f7]';
/** 卡通描边胶囊（白底黑细描边——图 1 的卡片/胶囊语言） */
const CARTOON_PILL = 'border-2 border-[#1d2b38]/85 bg-white/95 text-[#22303c] dark:bg-[#f4f8fa]';
const INK = 'text-[#22303c] dark:text-[#e8eaec]';
const INK_SOFT = 'text-[#54707f] dark:text-[#a8adb2]';

/** 画笔预设色（下标 0..5 对服务端 stroke.c）/ 纸底色（橡皮）/ 线宽 2..20px（滑杆）
 *  v4.9.71 机主令「画画的地方后面全部铺满，变成白色纸张」：纸改纯白 */
const DG_COLORS = ['#1f2937', '#e5484d', '#f0b429', '#2f6bdf', '#0d9488', '#a855f7'];
const DG_PAPER = '#ffffff';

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
  // v4.9.76 叠全局游戏音效总开关（game-sound-all）：设置里关了全游戏音效全静
  try { sndOn = () => window.localStorage.getItem('dg-sound') !== '0' && gameSoundAllOn(); } catch { /* 忽略 */ }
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
/** 头像名字跟随全局档案（v4.9.74 机主令「我的头像名字跟随全局，只要一换头像就换头像」：
 *  我=联机wx槽位>设置资料>情侣空间>账号（useMyGlobalIdentity 统一链）；其余照旧） */
function useResolveMember(): (m: GameMemberView) => { name: string; avatar?: string; noText?: boolean } {
  const meId = useMyGlobalIdentity();
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  return useCallback((m: GameMemberView) => {
    if (m.isMe) return { name: meId.name || m.name || '我', avatar: meId.avatar || m.avatar || undefined };
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      return { name: c ? displayNameOf(c) : m.name, avatar: (c?.avatar ?? '') || m.avatar || undefined, noText: !c && !m.avatar };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    return { name: m.name, avatar: m.avatar || undefined };
  }, [chars, friends, meId]);
}

// ---------------- App 壳 ----------------
type Screen = 'home' | 'lobby' | 'room';
type Panel = 'none' | 'settings' | 'words' | 'arts';

export default function DrawGuessApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const [panel, setPanel] = useState<Panel>('none');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number; size: number } | null>(null);
  // v4.9.118 匹配陌生人人数（含我；按游戏记在本地）
  const [matchSize, setMatchSize] = useMatchSize('drawguess');
  const [exitRoomId, setExitRoomId] = useState<string | null>(null);
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const myIdentity = useMyGlobalIdentity();

  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(''), 2000); }, []);

  // BGM（共享引擎 'dg' 涂鸦俏皮小曲）
  useEffect(() => { bindBgm('dg'); }, []);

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

  /** v4.9.118 匹配陌生人：按所选人数 matchSize 入队（同人数的玩家才成一桌；15s 凑不满按人数补 AI） */
  const matchStranger = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onlineApi.gameMatch('drawguess', matchSize);
      if (r.room) {
        useOnline.getState().setGameRoom(r.room);
        setScreen('room');
      } else {
        setMatchState({ open: true, players: r.players ?? 1, at: Date.now(), size: r.size ?? matchSize });
      }
    } catch (e) { showToast((e as Error).message); } finally { setBusy(false); }
  };

  const cancelMatch = async (): Promise<void> => {
    await onlineApi.gameCancelMatch('drawguess').catch(() => undefined);
    setMatchState(null);
  };

  useEffect(() => { if (exitRoomId && (!gameRoom || gameRoom.id !== exitRoomId)) setExitRoomId(null); }, [gameRoom?.id, exitRoomId]);

  return (
    // v4.9.71 机主令「整体变成黄蓝白色」：浅蓝天蓝渐变底（暗色同调蓝黑）
    <IOSScreen className="bg-gradient-to-b from-[#b9e2f3] via-[#cdeaf7] to-[#e6f5fc] dark:from-[#16303f] dark:via-[#112736] dark:to-[#0c1b25]">
      {/* 主界面（没进房时） */}
      {screen === 'home' && (!kindRoom || kindRoom.status === 'ended' || exitedRoom) && (
        <DgHome busy={busy} onCreate={() => void createRoom()} onMatch={() => void matchStranger()} onPanel={setPanel} matchSize={matchSize} onMatchSize={setMatchSize} />
      )}
      {/* 覆盖面板：设置（含玩法说明）/ 自定义词库 / v4.9.76 作品集 */}
      {panel === 'settings' && <DgSettingsPanel onClose={() => setPanel('none')} />}
      {panel === 'words' && kindRoom && <DgWordsSheet room={kindRoom} onClose={() => setPanel('none')} onToast={showToast} />}
      {panel === 'arts' && <DgGallerySheet onClose={() => setPanel('none')} />}
      {/* 房间大厅 */}
      {inRoomLobby && kindRoom && (
        <RoomLobby room={kindRoom} onToast={showToast} onLeave={() => setScreen('home')} onOpenWords={() => setPanel('words')} markExited={(id: string) => setExitRoomId(id)} />
      )}
      {/* 对局 */}
      {inRoomPlaying && kindRoom && <RoomGame room={kindRoom} onToast={showToast} onExit={() => setScreen('home')} onOpenWords={() => setPanel('words')} onOpenArts={() => setPanel('arts')} />}
      {/* 匹配浮层 */}
      {matchState?.open && (
        <GameMatchOverlay
          gameName="你画我猜"
          players={matchState.players}
          startedAt={matchState.at}
          target={matchState.size}
          kind="drawguess"
          myAvatar={myIdentity.avatar || undefined}
          myName={myIdentity.name}
          onCancel={() => void cancelMatch()}
        />
      )}
      {/* 吐司 */}
      {toast && (
        <div className="pointer-events-none absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-[#22262b]/90 px-4 py-2 text-[12.5px] font-semibold text-white shadow-lg backdrop-blur" style={{ animation: 'dgPopIn .18s ease-out both' }}>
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
function DgHome({ busy, onCreate, onMatch, onPanel, matchSize, onMatchSize }: {
  busy: boolean; onCreate: () => void; onMatch: () => void; onPanel: (p: Panel) => void;
  /** v4.9.118 匹配陌生人人数（含我） */
  matchSize: number; onMatchSize: (n: number) => void;
}) {
  const backHome = useCallback((): void => { useUI.getState().closeApp(); }, []);
  /** v4.9.69 机主令「顶部还有那么大的空间」根修（两步）：
   *  ① 大标题 IOSNavBar（自带 ~150px 高区）退役 → 照五子棋口径改紧凑自绘头
   *    （状态栏避让 pt-[54px] + 标题/副标一行，内容紧跟其下）；
   *  ② 内容滚动容器 + my-auto 包裹——空间富余时垂直居中，超高时自动边距塌 0 自然滚动
   *    （justify-evenly 超高会把卡片顶出可视区裁切——预览短窗实测，根修）。 */
  return (
    <div className="flex h-full flex-col">
      {/* 紧凑头：标题（点按回主屏）+ 副标 | 右上角「设置 · 玩法」胶囊 */}
      <div className="relative flex shrink-0 items-end justify-between px-6 pb-2.5 pt-[54px]">
        <button type="button" onClick={backHome} aria-label="你画我猜，点按返回主界面" className="flex items-center gap-1 text-left active:opacity-60">
          <ChevronLeft className="h-6 w-6 shrink-0 text-[#3a3f45]/70" strokeWidth={2.5} />
          <span className="flex flex-col">
            <span className="text-[27px] font-black tracking-wide text-[#22262b] dark:text-[#e8eaec]">你画我猜</span>
            <span className="mt-0.5 text-[11.5px] font-medium text-[#5b6167] dark:text-[#a8adb2]">画一画 · 抢着猜 · 谁先猜中谁赢</span>
          </span>
        </button>
        <button type="button" onClick={() => onPanel('settings')} className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-[11.5px] font-semibold ${INK} ${GLASS}`}>
          <SettingsIcon className="h-3.5 w-3.5 text-[#3a3f45]" /> 设置 · 玩法
        </button>
      </div>
      <div className="thin-scrollbar relative flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-3">
        <div className="my-auto flex w-full flex-col items-center gap-3.5">
          {/* ① hero：整幅画纸卡（v4.9.91 美化——小画板方块升级为全宽「画中」横幅：
              图纸格纹画纸 + 太阳/山丘/小屋彩色涂鸦 + 悬浮铅笔徽 + 调色点，
              中部不再空洞；深色同语言） */}
          <div className={`relative w-full overflow-hidden rounded-[24px] shadow-[0_12px_32px_rgba(60,66,74,0.17)] ${GLASS}`}>
            {/* 画纸本体：白底 + 淡蓝方格纹（速写本质感） */}
            <div className="relative h-[136px] w-full bg-white dark:bg-[#23262b]">
              <span
                aria-hidden="true"
                className="absolute inset-0 opacity-[0.55] dark:opacity-[0.30]"
                style={{
                  backgroundImage:
                    'linear-gradient(rgba(120,150,200,0.16) 1px, transparent 1px), linear-gradient(90deg, rgba(120,150,200,0.16) 1px, transparent 1px)',
                  backgroundSize: '18px 18px',
                }}
              />
              {/* 彩色涂鸦：太阳 / 山丘 / 小屋 / 波浪（蜡笔笔触圆头） */}
              <svg viewBox="0 0 320 136" className="absolute inset-0 h-full w-full" aria-hidden="true">
                <circle cx="272" cy="34" r="16" fill="#ffd166" />
                {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
                  <line
                    key={a}
                    x1={272 + 21 * Math.cos((a * Math.PI) / 180)}
                    y1={34 + 21 * Math.sin((a * Math.PI) / 180)}
                    x2={272 + 28 * Math.cos((a * Math.PI) / 180)}
                    y2={34 + 28 * Math.sin((a * Math.PI) / 180)}
                    stroke="#ff9f43"
                    strokeWidth="4"
                    strokeLinecap="round"
                  />
                ))}
                <path d="M18 104 Q60 56 104 92 T192 88" fill="none" stroke="#57a773" strokeWidth="7" strokeLinecap="round" />
                <path d="M30 116 Q80 96 150 108 T266 104" fill="none" stroke="#6a8fd8" strokeWidth="5" strokeLinecap="round" opacity="0.8" />
                <rect x="56" y="70" width="38" height="32" rx="3" fill="#ef8354" />
                <path d="M50 72 L75 50 L100 72 Z" fill="#d64550" />
                <rect x="70" y="84" width="10" height="18" rx="2" fill="#fff3e2" stroke="#c77b4a" strokeWidth="2.5" />
                <circle cx="60" cy="38" r="5" fill="#e05263" />
                <circle cx="74" cy="30" r="4" fill="#4d96ff" />
                <circle cx="86" cy="40" r="4.5" fill="#59cd90" />
              </svg>
              {/* 悬浮铅笔徽（右下角探出，画到一半的进行时） */}
              <span className="absolute -bottom-[7px] right-[12px] grid h-[46px] w-[46px] place-items-center rounded-full border-[3px] border-white bg-gradient-to-b from-[#ffe066] to-[#ffd23f] shadow-[0_5px_16px_rgba(60,66,74,0.30)] dark:border-[#2b2f35]">
                <Brush className="h-5 w-5 text-[#22303c]" strokeWidth={2.1} />
              </span>
            </div>
            {/* 卡内底部提示行（贴边留白） */}
            <div className={`flex items-center justify-center gap-1.5 border-t border-black/5 bg-white/70 py-2 dark:border-white/10 dark:bg-white/[0.04]`}>
              <span className={`text-[11px] font-semibold ${INK_SOFT}`}>AI 画手随时上桌 · 3~8 人最热闹</span>
            </div>
          </div>
          {/* ①.5 匹配人数（v4.9.118 机主令「匹配陌生人也可以选择人数 2/3/4/5/6 或自定义」） */}
          <MatchSizePicker kind="drawguess" tone="cartoon" value={matchSize} onChange={onMatchSize} className="w-full rounded-3xl border-2 border-[#1d2b38]/70 bg-white/90 p-3.5 shadow-[0_3px_0_rgba(29,43,56,0.35)] dark:border-white/15 dark:bg-white/10" />
          {/* ② 双入口 */}
          <div className="flex w-full flex-col items-center gap-2">
            <button type="button" disabled={busy} onClick={onCreate} className={`flex w-full max-w-[310px] items-center justify-center gap-2 rounded-full py-3 text-[14.5px] font-bold disabled:opacity-50 ${INK_BTN}`}>
              {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Users className="h-4.5 w-4.5" />} 多人房间 · 邀好友和 AI
            </button>
            <button type="button" disabled={busy} onClick={onMatch} className={`flex w-full max-w-[310px] items-center justify-center gap-2 rounded-full py-2.5 text-[14px] font-bold text-[#3b4046] disabled:opacity-50 dark:text-[#d7dbdf] ${GLASS}`}>
              <RefreshCw className="h-4.5 w-4.5" /> 匹配陌生人 · {matchSize} 人桌（AI 自动补位）
            </button>
          </div>
          {/* ③ 特性三胶囊（玩法细则在「设置 · 玩法」面板，主页不堆字——短窗实测四步卡
              装不下会被裁切；三胶囊一眼看懂玩法精髓） */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="flex items-center gap-1 rounded-full border border-white/80 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#22262b] shadow-sm dark:border-white/10 dark:bg-white/12 dark:text-[#e8eaec]"><Search className="h-3 w-3 text-[#3a3f45] dark:text-[#a8adb2]" />抢答制</span>
            <span className="flex items-center gap-1 rounded-full border border-white/80 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#22262b] shadow-sm dark:border-white/10 dark:bg-white/12 dark:text-[#e8eaec]"><Users className="h-3 w-3 text-[#3a3f45] dark:text-[#a8adb2]" />人数不限</span>
            <span className="flex items-center gap-1 rounded-full border border-white/80 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#22262b] shadow-sm dark:border-white/10 dark:bg-white/12 dark:text-[#e8eaec]"><Sparkles className="h-3 w-3 text-[#3a3f45] dark:text-[#a8adb2]" />词库随时加</span>
          </div>
        </div>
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
    <div className="absolute inset-0 z-40 flex flex-col bg-white/70 backdrop-blur-2xl dark:bg-[#101214]/80" style={{ animation: 'dgPopIn .18s ease-out both' }}>
      <IOSNavBar title="设置 · 玩法" left={<button type="button" onClick={onClose} className="flex items-center gap-0.5 text-[13px] font-semibold text-[#3b4046] dark:text-[#d7dbdf]"><ChevronLeft className="h-4 w-4" />返回</button>} large={false} transparent />
      <div className="thin-scrollbar flex-1 overflow-y-auto px-5 pb-8 pt-1">
        <div className={`rounded-3xl p-4 ${GLASS}`}>
          <ToggleRow label="背景音乐" desc="涂鸦俏皮小曲" on={bgm} onChange={(v) => { setBgm(v); dgBgmFlag.set(v); }} />
          <ToggleRow label="音效" desc="猜中/摇骰子/落笔提示音" on={sound} onChange={(v) => { setSound(v); try { window.localStorage.setItem('dg-sound', v ? '1' : '0'); } catch { /* 忽略 */ } }} />
        </div>
        <div className={`mt-4 rounded-3xl p-4 text-[12.5px] leading-relaxed ${INK} ${GLASS}`}>
          <div className="mb-2 flex items-center gap-1.5 text-[14px] font-bold"><KeyRound className="h-4 w-4 text-[#3a3f45]" />玩法</div>
          <p className={INK_SOFT}>① 开局每人选「想画 / 想猜」（AI 按人设选）。只有一个想画的就 TA 画；都选猜（或多人想画）→ 骰子摇点决定画者。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>② 词由系统随机发到画者手上；猜的人只看到「＿ ＿ ＿ · 几个字」。右上角「词库」随时可以加词（游戏里也能加），加进去的词下一轮就混进词池。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>③ 画的人画中可以用提示框给线索（画的时候不能聊天，画完就能聊）；AI 画者会真的一笔一笔画在画板上。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>④ 抢答制——不用排队，想到就猜：谁先猜中谁赢 +3 分（画的人不计分）；猜不出来点「过」，大家都过就提前亮词，150 秒没人猜中也亮词。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>⑤ 亮词后画者也能聊天；12s 自动下一轮，画者按座位轮换——人人都能画到。画笔支持自定义颜色和粗细，房间人数不限。</p>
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
        {desc && <span className="text-[11px] text-[#5b6167]/80 dark:text-[#a8adb2]/80">{desc}</span>}
      </span>
      <span className={`relative rounded-full transition-colors ${on ? 'bg-[#3a3f45]' : 'bg-gray-300 dark:bg-white/20'}`} style={{ height: 26, width: 44 }}>
        <span className={`absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[21px]' : 'left-[3px]'}`} />
      </span>
    </button>
  );
}

// ---------------- 自定义词库（v4.9.68 右上角随时进 · 任何成员 · 游戏中也能加） ----------------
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
      onToast(`加词成功，词库现有 ${n} 个词`);
      setText('');
      onClose();
    } catch (e) { onToast((e as Error).message); } finally { setSaving(false); }
  };
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-white/80 backdrop-blur-2xl dark:bg-[#101214]/85" style={{ animation: 'dgPopIn .18s ease-out both' }}>
      <IOSNavBar title="自定义词库" left={<button type="button" onClick={onClose} className="flex items-center gap-0.5 text-[13px] font-semibold text-[#3b4046] dark:text-[#d7dbdf]"><ChevronLeft className="h-4 w-4" />返回</button>} large={false} transparent />
      <div className="flex flex-1 flex-col px-5 pb-8 pt-1">
        <p className={`text-[12px] leading-relaxed ${INK_SOFT}`}>
          随时可以加词（游戏进行中也行）：逗号、顿号或换行分隔，每词 ≤12 字。已经加过的不会重复，
          新加的词从下一轮起混进随机词池。当前词库共 {count} 个词。
        </p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'例如：\n奶茶, 长城, 小熊, 拥抱, 生日蛋糕\n玫瑰, 初雪, 打篮球'}
          className="mt-3 min-h-[180px] flex-1 resize-none rounded-2xl border border-[#3a3f45]/15 bg-white p-3.5 text-[13.5px] leading-relaxed text-[#22262b] outline-none focus:border-[#3a3f45]/60 dark:bg-[#181b1e] dark:text-[#e8eaec]"
          maxLength={4000}
        />
        <button type="button" disabled={saving || !text.trim()} onClick={() => void save()} className={`mt-3 flex items-center justify-center gap-2 rounded-full py-3 text-[15px] font-bold disabled:opacity-50 ${INK_BTN}`}>
          {saving ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Sparkles className="h-4.5 w-4.5" />} 加进词库
        </button>
      </div>
    </div>
  );
}

// ---------------- v4.9.76 作品集（每轮亮词自动存画 · 最近 12 张随时回看） ----------------
function DgGallerySheet({ onClose }: { onClose: () => void }) {
  const [arts, setArts] = useState<DgArtwork[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  useEffect(() => {
    const refresh = (): void => setArts(loadDgArtworks());
    refresh();
    window.addEventListener('dg-gallery-changed', refresh);
    return () => window.removeEventListener('dg-gallery-changed', refresh);
  }, []);
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-white/85 backdrop-blur-2xl dark:bg-[#101214]/90" style={{ animation: 'dgPopIn .18s ease-out both' }}>
      <IOSNavBar
        title="作品集"
        large={false}
        transparent
        left={<button type="button" onClick={onClose} className="flex items-center gap-0.5 text-[13px] font-semibold text-[#3b4046] dark:text-[#d7dbdf]"><ChevronLeft className="h-4 w-4" />返回</button>}
        right={arts.length > 0 ? (
          <button type="button" onClick={() => { if (confirmClear) { clearDgArtworks(); setConfirmClear(false); } else setConfirmClear(true); }} className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${INK} ${GLASS}`}>
            <Trash2 className="h-3 w-3 text-[#3a3f45]" />{confirmClear ? '确认清空？' : '清空'}
          </button>
        ) : undefined}
      />
      <div className="thin-scrollbar flex-1 overflow-y-auto px-4 pb-8 pt-1">
        <p className={`text-[11.5px] font-medium ${INK_SOFT}`}>每轮亮词时自动把画存进来 · 最近 12 张（只在本机保存）</p>
        {arts.length === 0 ? (
          <div className={`mt-8 rounded-3xl px-5 py-10 text-center ${GLASS}`}>
            <Images className="mx-auto h-10 w-10 text-[#9aa0a6]" />
            <p className={`mt-2.5 text-[13.5px] font-bold ${INK}`}>还没有作品</p>
            <p className={`mt-1 text-[12px] font-medium ${INK_SOFT}`}>打一局你画我猜——亮词的画会自动存到这里</p>
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-3">
            {arts.map((a) => {
              const d = new Date(a.at);
              const pad = (n: number): string => String(n).padStart(2, '0');
              return (
                <div key={a.id} className={`overflow-hidden rounded-2xl border-2 border-[#1d2b38]/80 bg-white shadow-[0_3px_0_rgba(29,43,56,0.6)]`}>
                  <img src={a.shot} alt={`画的「${a.word}」`} className="aspect-square w-full object-cover" loading="lazy" />
                  <div className="px-2.5 py-2">
                    <p className="truncate text-[13px] font-black text-[#22303c]">{a.word}</p>
                    <p className="mt-0.5 truncate text-[10.5px] font-bold text-[#5b6b78]">
                      {a.drawerName} 画{a.winnerName ? ` · ${a.winnerName} 猜中` : ' · 没人猜中'}
                    </p>
                    <p className="mt-0.5 text-[9.5px] font-medium text-[#9aa0a6] tabular-nums">{d.getMonth() + 1}月{d.getDate()}日 {pad(d.getHours())}:{pad(d.getMinutes())}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- 房间大厅（v4.9.68 人数不限 · 座位网格自动换行 · 词库右上角） ----------------
function RoomLobby({ room, onToast, onLeave, onOpenWords, markExited }: {
  room: GameRoomView; onToast: (m: string) => void; onLeave: () => void;
  onOpenWords: () => void; markExited: (roomId: string) => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const friends = useOnline((s) => s.friends);
  const resolveMember = useResolveMember();
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'none' | 'invite'>('none');
  const iAmHost = room.hostUserId === myUserId;
  const seatMembers = [...room.members].sort((a, b) => a.seat - b.seat);
  const wordsCount = room.dg?.customCount ?? 0;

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
        note: '一起玩你画我猜？抢答制看谁猜得快，词库随时能加~',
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
    // v4.9.71 双重避让根除：外层 pt-[54px] 与 IOSNavBar 自带 pt-[54px] 叠加 → 标题行
    // 被推到 108px（同款房间页跳一跳/五子棋/斗地主均无外层 pt，标题行在 54px）——
    // 「大厅顶部留白过大」的直接元凶。去掉外层 pt，避让全部交给 IOSNavBar 自带口径。
    <div className="flex h-full flex-col">
      <IOSNavBar
        title="你画我猜房间"
        large={false}
        transparent
        left={<button type="button" onClick={() => void leave()} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-semibold text-[#3b4046] dark:text-[#d7dbdf]"><LogOut className="h-3.5 w-3.5" />退出</button>}
        right={(
          <button type="button" onClick={onOpenWords} className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${INK} ${GLASS}`}>
            <Sparkles className="h-3 w-3 text-[#3a3f45]" />词库{wordsCount > 0 ? ` ${wordsCount}` : ''}
          </button>
        )}
      />
      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-5 pb-6">
        {/* 房间号胶囊（人数不限，不展示上限） */}
        <div className={`mx-auto mb-4 flex w-max items-center gap-2 rounded-full px-4 py-1.5 text-[12px] font-semibold ${INK} ${GLASS}`}>
          房间 {room.id.slice(-6).toUpperCase()} · {seatMembers.length} 人
          {wordsCount > 0 && <span className="rounded-full bg-[#3a3f45]/10 px-2 py-[1px] text-[10px] text-[#3b4046] dark:bg-white/15 dark:text-[#d7dbdf]">词库 {wordsCount} 词</span>}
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
            <button type="button" disabled={busy || seatMembers.length < 2} onClick={() => void start()} className={`flex items-center justify-center gap-2 rounded-full py-3 text-[15px] font-bold disabled:opacity-50 ${INK_BTN}`}>
              {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Play className="h-4.5 w-4.5" />}
              开局{seatMembers.length < 2 ? '（至少 2 人）' : ''}
            </button>
          ) : (
            <div className={`flex items-center justify-center gap-2 rounded-full py-3 text-[13.5px] font-semibold ${INK} ${GLASS}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-[#3a3f45]" style={{ animation: 'dgPulse 1s ease-in-out infinite' }} /> 等房主开局…
            </div>
          )}
          <p className={`text-center text-[11px] ${INK_SOFT}`}>人数不限 · 词随机发 · 抢答猜词 · 词库右上角随时加</p>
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
        style={{ animation: 'dgPopIn .18s ease-out both' }}
      >
        <div className="flex items-center justify-between px-5 pb-1 pt-3.5">
          <span className={`text-[15px] font-bold ${INK}`}>邀请好友</span>
          <button type="button" aria-label="关闭" onClick={onClose} className="rounded-full bg-black/5 p-1.5 dark:bg-white/10"><X className="h-4 w-4 text-[#5b6167]" /></button>
        </div>
        <div className="thin-scrollbar max-h-[calc(75vh-64px)] overflow-y-auto px-4 pb-6 pt-1">
          {friends.length === 0 && <p className="py-3 text-center text-[12px] text-[#5b6167]">还没有联机好友——加个好友再来邀请</p>}
          {friends.map((f) => {
            // v4.9.69 机主令「邀请联机好友头像名字跟随全局，不要跟随账号 ID」：
            // 全走全局档案（微信槽位头像 + 备注名/微信名），查不到才回落账号昵称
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

// ---------------- 对局（v4.9.68 灰白毛玻璃 + 抢答制 + 布局重排） ----------------
function RoomGame({ room, onToast, onExit, onOpenWords, onOpenArts }: { room: GameRoomView; onToast: (m: string) => void; onExit: () => void; onOpenWords: () => void; onOpenArts: () => void }) {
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

  /** v4.9.68 抢答制：所有人随时猜（不再轮转）；「过」= 本人本轮弃猜 */
  const passes = dg?.passes ?? [];
  const iPassed = !!myMember && passes.includes(myMember.id);
  const canGuess = room.status === 'playing' && !!(dg?.phase === 'drawing') && !!myMember && !iAmDrawer && !iPassed;

  const [busy, setBusy] = useState(false);
  /** v4.9.71 机主令「把『想到就猜』输入框删除，在聊天里说出答案就算赢，也可以聊天」：
 *  双输入框退役，只留一条聊天输入——画者画中=提示词通道，非画者画中=先当抢答猜
 *  （猜中赢、猜错落聊天流），其余阶段=普通聊天。 */
  const [chatInput, setChatInput] = useState('');
  /** 画者本地乐观笔（pointerup 已上报、SSE 还没回声的那几笔） */
  const [pendingStrokes, setPendingStrokes] = useState<Array<{ c: number | string; w: number; p: number[] }>>([]);
  /** 画笔自定义：penColor = 预设下标 | #rrggbb；penWidth = 像素 2..20 */
  const [penColor, setPenColor] = useState<number | string>(0);
  const [penWidth, setPenWidth] = useState(6);
  const [diceShow, setDiceShow] = useState<{ seq: number; name: string } | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  /** 画者亮词卡（drawing 开始给画者看词，3.2s 自动收） */
  const [wordShow, setWordShow] = useState<string | null>(null);
  const wordShownRef = useRef('');
  /** v4.9.73 谁赢弹窗的画快照：reveal 一到就把当前画（服务端笔迹+AI涂鸦图）拍下来，
   *  弹窗里展示「画家的画」（机主令「谁赢出现一个弹窗，上面显示赢那个人的头像名字，
   *  答案，画家的画」） */
  const [revealShot, setRevealShot] = useState<string | null>(null);
  /** v4.9.76 作品集/战绩喂点的本轮去重键（seed:round，一轮只存一次） */
  const artSavedRef = useRef('');
  /** v4.9.76 作品集弹窗开关 */
  const [artOpen, setArtOpen] = useState(false);

  // 当前阶段剩余秒（500ms 心跳）
  const phase = dg?.phase ?? 'roles';
  const limit = DG_PHASE_SECONDS[phase] ?? 60;
  const leftSec = dg ? Math.max(0, limit - Math.floor((nowTick - dg.phaseAt) / 1000)) : 0;
  /** 画者画中 = 输入框切提示词通道（聊天被服务端拦，走 dgHint）——声明在 phase 之后 */
  const hintMode = iAmDrawer && phase === 'drawing';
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
      ? `和${others}一起玩了你画我猜，打了${logs.length}轮：${logs.slice(-3).map((l) => `第${l.round}轮「${l.word}」${l.winnerName ? `被${l.winnerName}抢答猜中` : '没人猜中'}`).join('、')}`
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

  // v4.9.73 reveal 快照：阶段一翻到亮词就把画拍下来（dgReveal 不清笔迹，快照来得及；
  //  空画板也拍——弹窗里显示白纸而不是永远「加载中」）。
  // v4.9.76 追加：同一张快照顺手存进作品集（最近 12 张随时回看）+ 战绩中心喂点
  //  （我猜中→胜+3；我画完→平局档记词与猜中者）——seed:round 去重只存一次
  useEffect(() => {
    if (phase !== 'reveal') { setRevealShot(null); return; }
    const z = useOnline.getState().gameRoom;
    const strokes = z?.dg?.strokes ?? [];
    const img = z?.dg?.drawerImg ?? null;
    const artKey = `${room.seed}:${z?.dg?.round ?? 0}`;
    let alive = true;
    void snapshotCanvas(strokes, img).then((snap) => {
      if (!alive || !snap) return;
      setRevealShot(snap);
      if (artSavedRef.current === artKey) return;
      artSavedRef.current = artKey;
      const log = z?.dg?.roundLog?.[(z.dg.roundLog?.length ?? 0) - 1] ?? null;
      if (!log) return;
      const drawerM = members.find((m) => m.id === z?.dg?.drawerRowId) ?? null;
      const dr = drawerM ? resolveMember(drawerM) : null;
      pushDgArtwork({
        at: Date.now(),
        word: log.word,
        drawerName: dr?.name ?? '画者',
        drawerAvatar: dr?.avatar,
        winnerName: log.winnerName ?? null,
        shot: snap,
      });
      // 战绩：我猜中 → 胜 +3；我是画者 → 平档（画者不计分，note 里记词与猜中者）
      const myNames = myMember ? [resolveMember(myMember).name, myMember.name] : [];
      const iWon = !!log.winnerName && myNames.includes(log.winnerName);
      const others = members.filter((m) => !m.isMe).map((m) => ({ name: resolveMember(m).name, avatar: resolveMember(m).avatar }));
      if (iWon) {
        recordGameResult({ kind: 'drawguess', rank: 1, total: members.length, delta: 3, outcome: 'win', note: `猜中「${log.word}」`, players: others });
      } else if (drawer?.isMe) {
        recordGameResult({ kind: 'drawguess', rank: log.winnerName ? 1 : 2, total: members.length, delta: 0, outcome: 'draw', note: `我画的「${log.word}」${log.winnerName ? `，${log.winnerName} 猜中` : '，没人猜中'}`, players: others });
      }
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, dg?.turnSeq]);

  /** 上行「聊天/猜词」输入框提交（v4.9.71 单输入框口径）：
 *  ① 画者画中 = 提示词通道；
 *  ② 非画者画中 = 先当抢答猜（谁先猜中谁赢 +3），猜中即赢、猜错/接近落聊天流照样能聊；
 *  ③ 其余阶段/人群 = 普通房间聊天。 */
  /** v4.9.74 机主令「发出去以后过了几秒才显示」乐观回显：发送前先本地顶一条 opt-
   *  消息立即上屏；服务端真实消息回来时 store.mergeMessages 按同发送人+同内容把
   *  opt- 顶掉（绝不双条）；发送失败/被拒 → dropMsg 撤回（猜中也是服务端播报，
   *  猜词文本不落聊天——同样撤回）。
   *  senderId 两条口径（实测踩坑）：提示词走 dgHint（senderId=座位行 id），
   *  聊天/猜词走 /api/online/messages（senderId=账号 userId）——分开顶 */
  const pushOptimistic = (content: string, senderId: string): string => {
    const convKey = `k:${room.id}`;
    const id = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    useOnline.getState().appendMsg({
      id, convType: 'game', convKey, senderId, senderKind: 'user',
      senderName: myMember ? resolveMember(myMember).name : '我', senderAvatar: '', kind: 'text',
      content, payload: {}, recalled: false, createdAt: new Date().toISOString(),
    } as OnlineMsg);
    return id;
  };
  const dropOptimistic = (id: string | null): void => {
    if (!id) return;
    useOnline.getState().dropMsg(`k:${room.id}`, id);
  };

  const submitGuessOrChat = (): void => {
    const text = chatInput.trim();
    if (!text || busy) return;
    setChatInput('');
    if (hintMode) {
      const optId = pushOptimistic(text, myMember?.id ?? myUserId);
      void onlineApi.gameDgHint(room.id, text)
        .then((r) => { const msg = (r as { message?: OnlineMsg }).message; if (msg) useOnline.getState().appendMsg(msg); })
        .catch((e: Error) => { dropOptimistic(optId); onToast(e.message); });
      return;
    }
    if (phase === 'drawing' && !iAmDrawer && !iPassed && myMember && canGuess) {
      // 抢答：先乐观上屏（猜中会被撤回——服务端播报亮词，猜词文本不落聊天）
      const optId = pushOptimistic(text, myUserId);
      setBusy(true);
      void onlineApi.gameDgGuess(room.id, myMember.id, text)
        .then((r) => {
          setBusy(false);
          const res = r as { close?: boolean; wrong?: boolean; exact?: boolean; error?: string };
          if (res.exact) { SND_RIGHT(); hapticWin(); dropOptimistic(optId); return; } // 猜中：服务端广播亮词+聊天播报，不重复落聊天
          if (res.close) { SND_WRONG(); onToast('就差一点点！接着猜'); }
          // 猜错/接近/撞上限：照常落聊天流（机主令「也可以聊天」——猜词即聊天；
          //  真实消息回来时 mergeMessages 会把 opt- 顶掉）
          void onlineApi.gameChatSend(room.id, 'text', text)
            .then((rr) => { useOnline.getState().appendMsg(rr.message); })
            .catch(() => { dropOptimistic(optId); });
        })
        .catch((e: Error) => {
          setBusy(false);
          onToast(e.message);
          void onlineApi.gameChatSend(room.id, 'text', text)
            .then((rr) => { useOnline.getState().appendMsg(rr.message); })
            .catch(() => { dropOptimistic(optId); });
        });
      return;
    }
    const optId = pushOptimistic(text, myUserId);
    void onlineApi.gameChatSend(room.id, 'text', text)
      .then((r) => { useOnline.getState().appendMsg(r.message); })
      .catch((e: Error) => { dropOptimistic(optId); onToast(e.message); });
  };

  /** 「过」：本人本轮弃猜（服务端记 passes；非画者全员过 → 提前亮词） */
  const passGuess = (): void => {
    if (!canGuess || !myMember || busy) return;
    void act(() => onlineApi.gameDgPass(room.id, myMember.id));
  };

  const nextRound = (): void => {
    if (busy) return;
    void act(() => onlineApi.gameDgNext(room.id)).then(() => SND_NEXT());
  };

  // ---------- 画板（真人画者）：v4.9.71 白纸铺满整卡（画布 absolute 铺满，坐标归一不受影响） ----------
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

  // ---------- 画面共述（v4.9.69 机主令「AI 的发言和猜的词，根据人设记忆上下文我画的来发信息」） ----------
  // 本机识图模型只看一次画（落笔间歇 3.5s 防抖），描述同时喂给：所有归属 AI 的抢答猜词、
  // 聊天 gameContext、插话语境——省掉每个 AI 各自识图的 N 倍流量与等待。（纯 ref，消费方
  // 全在回调/效应里直接读，不需要触发重渲）
  const boardDescRef = useRef('');
  const boardDescBusyRef = useRef(false);
  const refreshBoardDesc = useCallback(async (): Promise<string> => {
    if (boardDescBusyRef.current) return boardDescRef.current;
    const z = useOnline.getState().gameRoom;
    if (!z || z.id !== room.id) return boardDescRef.current;
    const strokes = z.dg?.strokes ?? [];
    const img = z.dg?.drawerImg ?? null;
    if (strokes.length === 0 && !img) return boardDescRef.current;
    boardDescBusyRef.current = true;
    try {
      const snap = await snapshotCanvas(strokes, img);
      if (!snap) return boardDescRef.current;
      const desc = await Promise.race([
        describeImagesAuto(useSettings.getState().visionConfig, { images: [snap], text: '这是你画我猜游戏里的一幅画（可能有简笔线条或涂鸦图），简要描述画了什么。' }),
        new Promise<string>((r) => window.setTimeout(() => r(''), 15_000)),
      ]);
      if (desc) boardDescRef.current = desc;
      return desc || boardDescRef.current;
    } catch {
      return boardDescRef.current;
    } finally {
      boardDescBusyRef.current = false;
    }
  }, [room.id]);
  // 新一轮 drawing → 清共述（上一轮的画不算数）
  useEffect(() => {
    boardDescRef.current = '';
  }, [phase, dg?.round]);
  // 落笔间歇 3.5s 看一次画（有内容才看；画中持续更新，抢答/聊天都能拿到最新画面）
  useEffect(() => {
    if (phase !== 'drawing') return;
    if ((dg?.strokes?.length ?? 0) === 0 && !dg?.drawerImg) return;
    const t = window.setTimeout(() => { void refreshBoardDesc(); }, 3500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, dg?.strokes?.length, dg?.drawerImg, dg?.round, room.seed]);

  // ---------- AI 代跑看门狗（归属我的 AI：选边 / 作画 / 抢答） ----------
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

  /**
   * ② AI 作画（drawing，画者是我拥有的 AI）——v4.9.67「轮到 AI 画了，但是 AI 没有画」根修：
   *    真笔画（LLM 出折线逐笔上屏，全场看 AI 一笔一笔画）→ 生图兜底。
   *    v4.9.73 机主令「AI 在规定的时间随时可以画，补画」：画完主体后 150s 内分批继续
   *    补细节（第 2~4 批，每批间隔 9~15s，画面持续生长直到阶段翻走）；
   *    机主令「不要让他可以提示了」——嘴画兜底/画完彩蛋提示词全退役，AI 画者整局不发提示。
   */
  const aiDrawTriedRef = useRef<Map<string, number>>(new Map());
  /** 逐笔上交一批笔画（每笔 0.4~0.7s，全场看着画；阶段翻走/换画者立即停） */
  const feedAiStrokes = useCallback(async (drawerRowId: string, strokes: Array<{ c: number; w: number; p: number[] }>): Promise<boolean> => {
    let any = false;
    for (const s of strokes) {
      const zz = useOnline.getState().gameRoom;
      if (!zz || zz.id !== room.id || zz.dg?.phase !== 'drawing' || zz.dg?.drawerRowId !== drawerRowId) break;
      try {
        const r = await onlineApi.gameDgStroke(room.id, s);
        any = true;
        const fresh = (r as { room?: GameRoomView }).room;
        if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
      } catch { /* 单笔失败继续下一笔 */ }
      await new Promise((rr) => setTimeout(rr, 420 + Math.random() * 280));
    }
    return any;
  }, [room.id]);
  const runAiDraw = useCallback(async (roundKey: string, attempt: number): Promise<void> => {
    const z = useOnline.getState().gameRoom;
    if (!z || z.id !== room.id) return;
    const word = z.dg?.word ?? '';
    const drawerRow = z.members.find((m) => m.id === z.dg?.drawerRowId) ?? null;
    if (z.dg?.phase !== 'drawing' || !drawerRow || drawerRow.kind !== 'ai' || !drawerRow.mine || !word) return;
    const owner = await ownerRealName().catch(() => '');
    const sp = { id: drawerRow.id, name: drawerRow.name, localCharId: drawerRow.localCharId, snapshot: drawerRow.snapshot };
    const rowId = drawerRow.id;
    const phaseOk = (): boolean => {
      const zz = useOnline.getState().gameRoom;
      return !!zz && zz.id === room.id && zz.dg?.phase === 'drawing' && zz.dg?.drawerRowId === rowId;
    };
    // ① v4.9.74 机主令「AI 画的跟词语不搭，都猜不到」根修第一层——生图主层：
    //    生图模型画的物体一眼能认出，配了图床就立刻并行发起（不抢笔迹层的时间），
    //    落地即作画板底图（drawerImg），笔迹叠在上面加人味；只第一次尝试发起，重试不重画
    const imgCfg = useSettings.getState().imgGenConfig;
    const imgReady = imgGenConfigReady(imgCfg);
    if (attempt === 1 && imgReady) {
      void (async () => {
        try {
          const raw = await Promise.race([
            generateFreePhoto(imgCfg, `超简单的儿童蜡笔简笔画：${word}。纯白色背景，粗黑线条勾出单一主体，主体居中占画面约七成、形状具体、标志性特征明显、一眼就能认出，不要出现任何文字字母数字，不要抽象`),
            new Promise<null>((r) => window.setTimeout(() => r(null), 38_000)),
          ]);
          if (raw && phaseOk()) {
            const small = await downsizeImage(raw, 512, 0.72);
            await onlineApi.gameDgImage(room.id, small);
          }
        } catch { /* 生图失败：笔迹层照画，别让画板空着 */ }
      })();
    }
    // ② 笔迹层：LLM 出简笔折线逐笔上屏（v4.9.74 提示词大改：先拆解轮廓+标志特征再落笔）
    let okAny = false;
    try {
      const strokes = await gameDgDrawStrokes(sp, word, { ownerName: owner });
      if (strokes && strokes.length >= 2) {
        okAny = await feedAiStrokes(drawerRow.id, strokes);
      }
    } catch { /* 全链路失败 → 下面重试 */ }
    if (!okAny && attempt < 3) {
      window.setTimeout(() => { void runAiDraw(roundKey, attempt + 1); }, 5000);
      return;
    }
    // ③ v4.9.73 补画循环：主体画完后 150s 内随时继续补细节（机主令「AI 在规定的
    //    时间随时可以画，补画」）；每批 LLM 只出 3~8 笔小细节，画面持续生长
    if (okAny) {
      for (let pass = 2; pass <= 4; pass++) {
        await new Promise((rr) => setTimeout(rr, 9000 + Math.random() * 6000));
        if (!phaseOk()) break;
        const more = await gameDgDrawStrokes(sp, word, { ownerName: owner, pass }).catch(() => null);
        if (more && more.length >= 1) await feedAiStrokes(drawerRow.id, more);
      }
    }
  }, [room.id, feedAiStrokes]);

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

  // ③ AI 抢答（v4.9.68 机主令「不要一个一个猜了」）：归属我的每个非画者 AI 独立猜——
  //    错词/提示喂给 LLM 再猜一轮；两次没中就替 TA 点「过」（缓几秒，说不定别人正要猜中）。
  const aiGuessTriesRef = useRef<Map<string, number>>(new Map()); // `${aiId}@${roundKey}` → 本轮已猜次数
  const aiGuessBusyRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (phase !== 'drawing' || !dg?.word) return;
    const roundKey = `${room.seed}:${dg.round}`;
    const roundPasses = dg.passes ?? [];
    for (const a of myAi) {
      if (a.id === drawer?.id || roundPasses.includes(a.id) || !(a.localCharId || a.snapshot)) continue;
      const tries = aiGuessTriesRef.current.get(`${a.id}@${roundKey}`) ?? 0;
      if (tries >= 2) {
        scheduleAi(a.id, `aipass-${roundKey}`, 6000 + Math.random() * 5000, () => {
          const z = useOnline.getState().gameRoom;
          if (!z || z.id !== room.id || z.dg?.phase !== 'drawing' || z.dg.round !== dg.round) return;
          if (z.dg.drawerRowId === a.id || (z.dg.passes ?? []).includes(a.id) || aiGuessBusyRef.current.has(a.id)) return;
          void onlineApi.gameDgPass(room.id, a.id)
            .then((r) => { const fresh = (r as { room?: GameRoomView }).room; if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh); })
            .catch(() => undefined);
        });
        continue;
      }
      scheduleAi(a.id, `guess-${roundKey}-${tries}`, 2600 + tries * 9000 + Math.random() * 4200, () => {
        if (aiGuessBusyRef.current.has(a.id)) return;
        aiGuessBusyRef.current.add(a.id);
        void (async () => {
          try {
            const z = useOnline.getState().gameRoom;
            if (!z || z.id !== room.id || z.dg?.phase !== 'drawing' || z.dg.round !== dg.round) return;
            if (z.dg.drawerRowId === a.id || (z.dg.passes ?? []).includes(a.id)) return;
            const owner = await ownerRealName().catch(() => '');
            const hintMsgs = useOnline.getState().msgs[convKey] ?? [];
            const drawerHints = hintMsgs
              .filter((mm) => mm.kind === 'hint' && mm.senderId !== a.id)
              .slice(-3)
              .map((mm) => mm.content);
            const hintStr = [
              z.dg?.wordHint ?? '',
              drawerHints.length > 0 ? `画者提示：${drawerHints.join('；')}` : '',
            ].filter(Boolean).join(' · ');
            const wrongWords = (z.dg?.wrongs ?? []).slice(-12).map((w) => w.text);
            // v4.9.69 画面共述：本机只识一次图，所有归属 AI 共用；没出来时现看一次补上
            let desc = '';
            try {
              const canvasContent = (z.dg?.strokes?.length ?? 0) > 0 || !!z.dg?.drawerImg;
              if (canvasContent) desc = boardDescRef.current || (await refreshBoardDesc());
            } catch { desc = ''; }
            // v4.9.69 房间聊天上下文（大家刚才聊了/猜了什么，跟着场子节奏猜）
            const chatLines = (useOnline.getState().msgs[convKey] ?? [])
              .filter((mm) => mm.kind !== 'system')
              .slice(-8)
              .map((mm) => `${mm.senderName}：${mm.content}`)
              .join('\n');
            const w = await gameDgGuessWord(
              { id: a.id, name: a.name, localCharId: a.localCharId, snapshot: a.snapshot },
              { desc, hint: hintStr, wrongWords, ownerName: owner, chat: chatLines },
            );
            if (!w) return;
            const zz = useOnline.getState().gameRoom;
            if (!zz || zz.id !== room.id || zz.dg?.phase !== 'drawing' || zz.dg.round !== dg.round) return;
            const r = await onlineApi.gameDgGuess(room.id, a.id, w).catch(() => null);
            aiGuessTriesRef.current.set(`${a.id}@${roundKey}`, (aiGuessTriesRef.current.get(`${a.id}@${roundKey}`) ?? 0) + 1);
            if (r) {
              const fresh = (r as { room?: GameRoomView }).room;
              if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
            }
            // v4.9.71 机主令「在聊天那里说出答案就算赢」：AI 的抢答词也落聊天流（全员看得见 TA 猜了啥）
            const res0 = r as { close?: boolean; wrong?: boolean; exact?: boolean } | null;
            if (res0 && (res0.wrong || res0.close) && !res0.exact) {
              await onlineApi.gameChatSendAi(room.id, a.id, 'text', w).then((m) => useOnline.getState().appendMsg(m.message)).catch(() => undefined);
            }
            // v4.9.69 机主令「AI 发言按人设记忆上下文」：猜中/就差一点/猜错的反应短句全走
            // 人设插话机（LLM 挂了回落 canned 池）；画面共述一并喂进语境
            const res = r as { close?: boolean; wrong?: boolean; exact?: boolean } | null;
            const sp = { id: a.id, name: a.name, localCharId: a.localCharId, snapshot: a.snapshot };
            const talkCtx = {
              gameContext: `第${z.dg.round}轮抢答，词面提示：${z.dg?.wordHint ?? ''}${boardDescRef.current ? `；画板画面：${boardDescRef.current}` : ''}`,
              ownerName: owner,
            };
            if (res?.exact) {
              const line = (await gameDgTableTalk(sp, 'revealWin', talkCtx).catch(() => '')) || pickTableTalk('dgRight');
              if (line) await onlineApi.gameChatSendAi(room.id, a.id, 'text', line).then((m) => useOnline.getState().appendMsg(m.message)).catch(() => undefined);
            } else if (res?.close) {
              const line = (await gameDgTableTalk(sp, 'close', talkCtx).catch(() => '')) || pickTableTalk('dgClose');
              await onlineApi.gameChatSendAi(room.id, a.id, 'text', line).then((m) => useOnline.getState().appendMsg(m.message)).catch(() => undefined);
            } else if (res?.wrong && Math.random() < 0.5) {
              const line = (await gameDgTableTalk(sp, 'wrong', talkCtx).catch(() => '')) || pickTableTalk('dgWrong');
              await onlineApi.gameChatSendAi(room.id, a.id, 'text', line).then((m) => useOnline.getState().appendMsg(m.message)).catch(() => undefined);
            }
          } finally {
            aiGuessBusyRef.current.delete(a.id);
          }
        })();
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, dg?.round, dg?.turnSeq, drawer?.id, room.seed]);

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
      parts.push(`第${dg.round}轮，当前阶段：${phase === 'roles' ? '选边中（想画/想猜）' : phase === 'drawing' ? '画者在画，大家抢答——谁先猜中谁赢（画者不计分）' : '亮词回顾'}`);
      if (drawer) parts.push(`画者是${resolveMember(drawer).name}${drawer.id === sp.id ? '（就是你自己）' : ''}`);
      if (dg.wordHint && drawer?.id !== sp.id) parts.push(`词面提示：${dg.wordHint}`);
      if (sp.id === drawer?.id && dg.word) parts.push(`你拿到的词是「${dg.word}」，千万别说出来（可以用提示框给线索）`);
      // v4.9.69 机主令「AI 发言根据人设记忆上下文我画的来发信息」：画面共述喂进聊天语境
      //（非画者才看得到画面描述；画者自己手里有词不需要）+ 本局轮次记忆（之前画了什么谁猜中）
      if (phase === 'drawing' && boardDescRef.current && drawer?.id !== sp.id) {
        parts.push(`画板上现在画着（识图描述）：${boardDescRef.current}`);
      }
      const log = dg.roundLog ?? [];
      if (log.length > 0) {
        parts.push(`本局已打过的轮次：${log.slice(-4).map((l) => `第${l.round}轮画「${l.word}」${l.winnerName ? `${l.winnerName}抢答猜中` : '没人猜中'}`).join('、')}`);
      }
    }
    return { roster, history, gameContext: parts.join('；') };
  }, [members, msgs, dg, phase, drawer, resolveMember]);

  const sendAiSegments = useCallback(async (sp: GameMemberView, segs: string[]): Promise<void> => {
    for (let i = 0; i < segs.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 500 + Math.random() * 500));
      // LLM 偶尔自带「名字：」前缀——翻到聊天里会重复显示，剥掉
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

  // ⑥ 阶段插话（轮到我的 AI 抢答/亮词）——低概率快语（画者 AI 画中不进池，聊天会被拒）。
  //  v4.9.69 机主令「AI 发言按人设记忆上下文我画的」：插话改人设短句机（gameDgTableTalk，
  //  LLM 挂了/超时回落 canned 池——插话永远不能因为 LLM 抖动而丢失）。
  const talkGuardRef = useRef('');
  useEffect(() => {
    if (!dg) return;
    const key = `${room.seed}:${dg.turnSeq}`;
    if (talkGuardRef.current === key) return;
    const pool = myAi.filter((a) => (a.localCharId || a.snapshot) && !(phase === 'drawing' && a.id === drawer?.id));
    if (pool.length === 0) return;
    const kindPool: Array<'guessTurn' | 'reveal'> = [];
    if (phase === 'drawing' && myAi.some((a) => a.id !== drawer?.id && !(dg.passes ?? []).includes(a.id))) kindPool.push('guessTurn');
    if (phase === 'reveal') kindPool.push('reveal');
    if (kindPool.length === 0 || Math.random() > 0.45) { talkGuardRef.current = key; return; }
    talkGuardRef.current = key;
    const kind = kindPool[Math.floor(Math.random() * kindPool.length)];
    const sp = pool[Math.floor(Math.random() * pool.length)];
    void (async () => {
      const { gameContext } = buildAiCtx(sp);
      const owner = await ownerRealName().catch(() => '');
      const line = (await gameDgTableTalk(
        { id: sp.id, name: sp.name, localCharId: sp.localCharId, snapshot: sp.snapshot },
        kind,
        { gameContext, ownerName: owner },
      ).catch(() => '')) || pickTableTalk(kind === 'guessTurn' ? 'dgGuessTurn' : 'dgReveal');
      if (line) void sendAiSegments(sp, [line]);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dg?.turnSeq, phase]);

  // ---------- 渲染 ----------
  // v4.9.68 取 3 条已退役：v4.9.71 聊天区加系统播报（猜中亮词/谁过了都在聊天里），取 5 条不截半
  // v4.9.74 机主令「右上角画中，亮词删除」：阶段胶囊（画中/亮词/选边）退役——
  //  阶段看词面胶囊和倒计时就够，右上角只留词库
  const chatMsgs = msgs.slice(-5);
  const wordsCount = dg?.customCount ?? 0;
  const myPick = myMember ? dg?.prefs?.[myMember.id] : undefined;
  const lastLog = dg?.roundLog?.[dg.roundLog.length - 1] ?? null;
  // v4.9.71 画序（机主令「人多的话要排序，一人画一次」）：座位序即画序；
  //  下一轮画者预提示（reveal/roles 阶段也能看到接棒顺序）
  const seatRows = members.map((m) => ({ m, r: resolveMember(m) }));
  const drawerIdx = drawer ? seatRows.findIndex((s) => s.m.id === drawer.id) : -1;
  const nextDrawer = seatRows.length > 0 ? seatRows[(drawerIdx + 1 + seatRows.length) % seatRows.length] : null;
  // v4.9.73 谁赢弹窗（机主令「上面显示赢那个人的头像名字，答案，画家的画」）：
  //  roundLog 只存名字——按全局档案名回查头像
  const revealWord = lastLog?.word ?? dg?.word ?? '—';
  const winnerR = lastLog?.winnerName ? seatRows.find((s) => s.r.name === lastLog.winnerName)?.r ?? null : null;

  return (
    // v4.9.71 双重避让根除（同 RoomLobby）：外层 pt-[54px] 与 IOSNavBar 自带 pt-[54px]
    // 叠加 → 顶栏被推到 108px、画板矮一截；去掉外层 pt，避让交给 IOSNavBar 自带口径
    // （ResizeObserver 会自动把多出来的 54px 还给画板）。
    <div className="flex h-full flex-col">
      {/* 顶栏（v4.9.68：右上角词库胶囊——随时加词，游戏中也可以。
          v4.9.73 机主令「标签不要显示第一轮第二轮」「抢猜删除」：标题只留「你画我猜」、
          阶段标签只留「画中」） */}
      <IOSNavBar
        title="你画我猜"
        large={false}
        transparent
        left={<button type="button" onClick={() => void leave()} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-semibold text-[#3b4046] dark:text-[#d7dbdf]"><LogOut className="h-3.5 w-3.5" />退出房间</button>}
        right={(
          <span className="flex items-center gap-1.5">
            {/* v4.9.76 作品集：每轮亮词自动存画，随时回看 */}
            <button type="button" aria-label="作品集" onClick={onOpenArts} className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${INK} ${GLASS}`}>
              <Images className="h-3 w-3 text-[#3a3f45]" />作品
            </button>
            <button type="button" onClick={onOpenWords} className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${INK} ${GLASS}`}>
              <Sparkles className="h-3 w-3 text-[#3a3f45]" />词库{wordsCount > 0 ? ` ${wordsCount}` : ''}
            </button>
          </span>
        )}
      />
      {/* 词面 / 计时（v4.9.71 机主令「把时间放在词语那里」：合成一条黄色卡通胶囊——⏱秒数 | 题目） */}
      {phase !== 'roles' && (
        <div className="mx-3 flex shrink-0 items-center gap-1.5 pt-1">
          <span
            className={`relative flex min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-full px-3 py-1.5 shadow-[0_3px_0_rgba(29,43,56,0.9)] ${INK_BTN}`}
            style={leftSec <= 10 ? { animation: 'dgPulse 0.9s ease-in-out infinite' } : undefined}
          >
            <Timer className="h-4 w-4 shrink-0" strokeWidth={2.5} />
            <span className={`shrink-0 text-[15px] font-black tabular-nums ${leftSec <= 10 ? 'text-[#d92b2b]' : ''}`}>{leftSec}s</span>
            {/* v4.9.92 美化：底边细进度条——剩量一目了然 */}
            <span aria-hidden="true" className="absolute inset-x-2 bottom-[3px] h-[3px] rounded-full bg-[#22303c]/20">
              <span className="block h-full rounded-full bg-[#2f6bdf]" style={{ width: `${Math.max(0, Math.min(100, (leftSec / Math.max(1, limit)) * 100))}%` }} />
            </span>
            <span className="h-4 w-[2px] shrink-0 rounded bg-[#22303c]/25" />
            <span className="min-w-0 truncate text-[13px] font-bold">
              {drawer && !iAmDrawer && <span className="text-[#22303c]/55">{resolveMember(drawer).name}·</span>}
              {iAmDrawer && dg?.word ? `题目：${dg.word}` : (dg?.wordHint ?? '词已随机发好…')}
            </span>
          </span>
          {nextDrawer && phase !== 'drawing' && (
            <span className={`flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[10.5px] font-bold ${CARTOON_PILL} shadow-sm`}>
              <RefreshCw className="h-3 w-3" />下轮 {nextDrawer.r.name}
            </span>
          )}
        </div>
      )}
      {/* 画板（v4.9.71 白纸铺满整卡；v4.9.74 机主令「画画画板上下小一点，聊天面板上下
          大一点」：画板从独占 flex-1 改成按比例分配 flex-[11]，聊天面板 flex-[7]+加大上限） */}
      <div className={`relative mx-3 mb-1 mt-1 flex min-h-0 max-h-[430px] flex-[11] overflow-hidden rounded-[22px] border-2 border-[#1d2b38] bg-white shadow-[0_4px_0_rgba(29,43,56,0.85)]`}>
        {/* v4.9.92 美化：画纸格纹（与首页画纸卡同语言）+ 两枚米黄胶带贴角 */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage: 'linear-gradient(rgba(120,150,200,0.14) 1px, transparent 1px), linear-gradient(90deg, rgba(120,150,200,0.14) 1px, transparent 1px)',
            backgroundSize: '18px 18px',
          }}
        />
        <span aria-hidden="true" className="pointer-events-none absolute -top-2 left-6 h-5 w-9 rotate-[-5deg] rounded-[2px] bg-[#ffe9a8]/85 shadow-sm" />
        <span aria-hidden="true" className="pointer-events-none absolute -top-2 right-6 h-5 w-9 rotate-[4deg] rounded-[2px] bg-[#ffe9a8]/85 shadow-sm" />
        {/* AI 涂鸦图（画者=AI 且走生图兜底时它就是「画」） */}
        {dg?.drawerImg && <img id="dg-drawer-img" src={dg.drawerImg} alt="AI 画者的涂鸦" className="absolute inset-0 h-full w-full object-contain" />}
        {/* 画布（透明底铺满白纸，笔迹叠在涂鸦图上；归一坐标随框拉伸） */}
        <canvas
          ref={canvasRef}
          width={640}
          height={640}
          className={`absolute inset-0 h-full w-full ${iAmDrawer && phase === 'drawing' ? 'touch-none' : 'pointer-events-none'}`}
          onPointerDown={onCanvasDown}
          onPointerMove={onCanvasMove}
          onPointerUp={onCanvasUp}
          onPointerCancel={onCanvasUp}
        />
          {/* roles 选边（毛玻璃卡） */}
          {phase === 'roles' && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 px-4" style={{ background: 'rgba(247,248,250,0.88)', backdropFilter: 'blur(10px)' }}>
              <p className={`text-center text-[13.5px] font-bold ${INK}`}>{myPick ? '你选好了，等其他成员…' : '这一轮你想画还是想猜？'}</p>
              {!myPick && myMember && (
                <div className="flex gap-3">
                  <button type="button" onClick={() => pickRole('draw')} className={`flex w-[100px] flex-col items-center gap-1.5 rounded-full py-3.5 text-[14px] font-bold ${INK_BTN}`}>
                    <Brush className="h-6 w-6" /> 我想画
                  </button>
                  <button type="button" onClick={() => pickRole('guess')} className={`flex w-[100px] flex-col items-center gap-1.5 rounded-full py-3.5 text-[14px] font-bold ${CARTOON_SOFT}`}>
                    <Search className="h-6 w-6" /> 我想猜
                  </button>
                </div>
              )}
              {/* 大家的选择 */}
              <div className="flex max-w-[300px] flex-wrap items-center justify-center gap-1.5">
                {seatRows.map(({ m, r }) => {
                  const p = dg?.prefs?.[m.id];
                  return (
                    <span key={m.id} className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold ${p ? 'bg-[#3a3f45]/12 text-[#3b4046] dark:bg-white/15 dark:text-[#d7dbdf]' : 'bg-black/5 text-[#5b6167] dark:bg-white/10 dark:text-[#a8adb2]'}`}>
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
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 px-4" style={{ background: 'rgba(247,248,250,0.94)' }}>
              <div className="grid h-12 w-12 place-items-center rounded-full bg-[#3a3f45]/10"><Brush className="h-6 w-6 animate-pulse text-[#3a3f45]" /></div>
              <p className={`text-[13px] font-semibold ${INK}`}>词马上就来…（{Math.max(0, leftSec)}s 自动发好）</p>
            </div>
          )}
          {/* 画者亮词卡（drawing 开始 3.2s，只给画者看） */}
          {phase === 'drawing' && wordShow && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5 px-6" style={{ background: 'rgba(34,38,43,0.55)', backdropFilter: 'blur(10px)' }}>
              <p className="text-[12px] font-bold text-white/80">你来画这个词</p>
              <p className="text-[30px] font-black tracking-[0.18em] text-white">{wordShow}</p>
              <p className="text-[12px] font-semibold text-[#d7dbdf]">{wordShow.length}个字 · 别念出来，开画！</p>
              <button type="button" onClick={() => setWordShow(null)} className={`mt-1 rounded-full px-6 py-2 text-[14px] font-bold ${AMBER_BTN}`}>开画</button>
            </div>
          )}
          {/* v4.9.73 谁赢弹窗（机主令「谁赢出现一个弹窗，上面显示赢那个人的头像名字，
              答案，画家的画」）：赢者头像名字置顶 + 答案大字 + 画家的画快照 + 下一轮 */}
          {phase === 'reveal' && (
            <div className="absolute inset-0 z-20 flex items-center justify-center px-4" style={{ background: 'rgba(28,31,35,0.52)', backdropFilter: 'blur(7px)' }}>
              <div className="thin-scrollbar max-h-full w-full max-w-[300px] overflow-y-auto rounded-3xl border-2 border-[#1d2b38] bg-white p-4 text-center shadow-[0_4px_0_rgba(29,43,56,0.85)]" style={{ animation: 'dgPopIn .22s ease-out both' }}>
                {winnerR ? (
                  <div className="flex items-center justify-center gap-2.5">
                    <span className="grid shrink-0 place-items-center rounded-full ring-[3px] ring-[#ffd23f]">
                      <AvatarImg src={winnerR.avatar} name={lastLog?.winnerName ?? ''} size={48} shape="circle" noText={winnerR.noText} />
                    </span>
                    <span className="flex flex-col items-start">
                      <span className="text-[16px] font-black leading-tight text-[#3a3f45]">{lastLog?.winnerName}</span>
                      <span className="rounded-full bg-[#e2f5e9] px-2 py-px text-[10.5px] font-bold text-[#0d9488]">猜中啦 · +3</span>
                    </span>
                  </div>
                ) : (
                  <p className="text-[14px] font-black text-[#3a3f45]">没人猜中，白画了~</p>
                )}
                <p className={`mt-1.5 text-[11px] font-semibold ${INK_SOFT}`}>答案</p>
                <p className="text-[24px] font-black tracking-wide text-[#3a3f45]">{revealWord}</p>
                {/* 画家的画（reveal 一到就拍的快照——笔迹+AI 涂鸦图合成） */}
                {revealShot ? (
                  <img src={revealShot} alt="画家的画" className="mx-auto mt-2 max-h-[180px] w-full -rotate-1 rounded-2xl border border-black/10 bg-white p-1.5 object-contain shadow-[0_4px_10px_rgba(60,66,74,0.18)]" />
                ) : (
                  <div className="mx-auto mt-2 grid h-[90px] w-full place-items-center rounded-2xl border-2 border-dashed border-[#1d2b38]/20 bg-white/70 text-[11px] font-semibold text-[#8a97a3]">画家的画加载中…</div>
                )}
                <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                  {seatRows.map(({ m, r }) => (
                    <span key={m.id} className={`rounded-full px-2 py-1 text-[11px] font-semibold ${winnerR && r.name === lastLog?.winnerName ? 'bg-[#ffd23f] text-[#22303c]' : 'bg-[#3a3f45]/10 text-[#3b4046] dark:bg-white/15 dark:text-[#d7dbdf]'}`}>{r.name} {m.score}分</span>
                  ))}
                </div>
                <button type="button" onClick={nextRound} className={`mt-3 flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-[14.5px] font-bold ${INK_BTN}`}>
                  <Play className="h-4 w-4" /> 下一轮（{Math.max(0, leftSec)}s 自动）
                </button>
              </div>
            </div>
          )}
          {/* 骰子动画 */}
          {diceShow && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5" style={{ background: 'rgba(28,31,35,0.6)', backdropFilter: 'blur(6px)' }}>
              <Dices className="h-14 w-14 text-white" style={{ animation: 'dgDiceRoll .5s linear infinite' }} />
              <p className="text-[14px] font-bold text-white">都想猜？骰子定画者——</p>
              <p className="text-[19px] font-black text-[#d7dbdf]">{diceShow.name} 来画！</p>
            </div>
          )}
          {/* 抢答模式提示 */}
          {phase === 'drawing' && !diceShow && !wordShow && (
            <span className={`absolute bottom-2.5 left-2.5 z-10 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow-sm ${CARTOON_PILL}`}>
              {iAmDrawer ? '你在画 · 大家在猜' : iPassed ? '你已过 · 等亮词' : '谁先猜中谁赢 · 猜不出来点「过」'}
            </span>
          )}
        </div>
      {/* 画者工具条（v4.9.71 机主令「下面的画笔颜色有的都出屏幕了，整理一下」：
          白色卡通胶囊卡 + flex-wrap 自动换行永不溢出——色板一行、工具一行，短屏自动折行） */}
      {iAmDrawer && phase === 'drawing' && (
        <div className={`mx-3 mt-1 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-2xl px-2.5 py-2 shadow-[0_3px_0_rgba(29,43,56,0.55)] ${CARTOON_PILL}`}>
          {DG_COLORS.map((c, i) => (
            <button key={c} type="button" aria-label={`${['黑笔', '红笔', '黄笔', '蓝笔', '绿笔', '紫笔'][i] ?? `颜色${i + 1}`}`} onClick={() => setPenColor(i)} className={`shrink-0 rounded-full border border-black/15 shadow transition-transform ${penColor === i ? 'scale-115 ring-2 ring-[#1d2b38] ring-offset-1' : ''}`} style={{ background: c, width: 26, height: 26 }} />
          ))}
          {/* 自定义颜色（取色器） */}
          <label className="relative shrink-0 cursor-pointer" aria-label="自定义颜色">
            <span
              className={`grid shrink-0 place-items-center rounded-full border border-black/15 shadow transition-transform ${typeof penColor === 'string' && penColor !== DG_PAPER ? 'scale-115 ring-2 ring-[#1d2b38] ring-offset-1' : ''}`}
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
          <button type="button" aria-label="橡皮" onClick={() => setPenColor(DG_PAPER)} className={`grid shrink-0 place-items-center rounded-full border border-black/15 shadow ${penColor === DG_PAPER ? 'ring-2 ring-[#1d2b38] ring-offset-1' : ''}`} style={{ width: 26, height: 26, background: DG_PAPER }}>
            <Eraser className="h-3.5 w-3.5 text-[#54707f]" />
          </button>
          {/* 线宽滑杆（2~20px）+ 撤销/清空（同一行放得下；放不下 flex-wrap 自动折到第二行） */}
          <span className="flex shrink-0 items-center gap-1.5">
            <span className="rounded-full bg-black/8" style={{ width: Math.max(10, Math.min(20, penWidth + 7)), height: Math.max(10, Math.min(20, penWidth + 7)) }} />
            <input
              type="range"
              min={2}
              max={20}
              value={penWidth}
              onChange={(e) => setPenWidth(Number(e.target.value))}
              aria-label="画笔粗细"
              className="w-[58px] accent-[#1d2b38]"
            />
          </span>
          <button type="button" aria-label="撤销一笔" onClick={undoStroke} className="grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-[#1d2b38]/70 bg-white/90 shadow-sm active:translate-y-[1px]"><Undo2 className="h-4 w-4 text-[#22303c]" /></button>
          <button type="button" aria-label="清空画布" onClick={clearCanvas} className="grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-[#1d2b38]/70 bg-white/90 shadow-sm active:translate-y-[1px]"><Trash2 className="h-4 w-4 text-[#22303c]" /></button>
        </div>
      )}
      {/* v4.9.73 机主令「不用显示『天使猜「画啊」』」：猜错记录胶囊退役
          （错词仍由服务端记着喂给 AI 抢答 LLM，只是不再铺在界面上） */}
      {/* 玩家条（v4.9.71 机主令「人多的话要排序，一人画一次」）——v4.9.73 机主令
          「画板下面不要显示头像和名字了」整条退役：谁在画看词面胶囊、接棒看「下轮 XX」、
          分数看亮词弹窗，画板独享下方全部空间 */}
      {/* 聊天弹幕（v4.9.71：猜词/聊天/系统播报三合一——v4.9.126 起我发靠左黄泡、别人靠右白泡、系统居中胶囊。
          v4.9.74 机主令「聊天面板上下大一点」：从 max-h-[96px] 提到 flex-[7]+max-h-[240px]，
          与画板按 11:7 分剩余空间，画板缩聊天涨） */}
      <div className={`thin-scrollbar mx-3 mt-1.5 flex min-h-[76px] max-h-[240px] flex-[7] flex-col justify-end gap-[3px] overflow-y-auto rounded-2xl border-2 border-[#1d2b38]/60 bg-white/70 px-2.5 py-1.5`}>
        {chatMsgs.length === 0 && <span className={`text-[11px] ${INK_SOFT}`}>房间聊天 · 在这里说出答案就算猜中 · 画完就能聊</span>}
        {chatMsgs.map((m) => {
          // 我的判定：普通消息 senderId=userId；提示词/描述消息 senderId=座位行 id（两条路都认）
          const isMine = (m.senderKind === 'user' && m.senderId === myUserId) || (!!myMember && m.senderId === myMember.id);
          if (m.kind === 'system') {
            return <span key={m.id} className="mx-auto max-w-[94%] truncate rounded-full bg-[#22303c]/8 px-2.5 py-[3px] text-center text-[10.5px] font-medium text-[#3f5563]">{m.content}</span>;
          }
          const isHint = m.kind === 'hint';
          const member = m.senderKind === 'user'
            ? members.find((x) => x.kind === 'user' && (x.userId === m.senderId || x.id === m.senderId))
            : members.find((x) => x.id === m.senderId);
          const name = member ? resolveMember(member).name : m.senderName;
          // v4.9.126 机主令「全部游戏信息历史记录我的信息在左面，别人的在右面」：我的靠左（带头像），别人靠右
          return (
            <div key={m.id} className={`flex w-full items-center gap-1 ${isMine ? 'justify-start' : 'justify-end'}`} data-testid={isMine ? 'dg-chat-mine-row' : 'dg-chat-other-row'}>
              {isMine && <AvatarImg src={member ? resolveMember(member).avatar : undefined} name={name} size={18} shape="circle" noText={member ? !resolveMember(member).avatar : true} />}
              <span className={`max-w-[86%] whitespace-pre-wrap break-words rounded-2xl border px-2.5 py-1 text-[11.5px] leading-snug ${isHint ? 'border-[#1d2b38]/50 bg-[#ffd23f]/70 font-semibold text-[#22303c]' : isMine ? 'border-[#1d2b38]/50 bg-[#ffe27a]/80 font-semibold text-[#22303c]' : 'border-[#1d2b38]/25 bg-white/90 text-[#3f5563]'}`}>
                {isHint && <Lightbulb className="mr-0.5 inline h-3 w-3 align-[-2px]" />}
                {isMine ? (isHint ? `我提示：${m.content}` : m.content) : <><b className="font-bold text-[#22303c]">{name}</b>：{m.content}</>}
              </span>
              {!isMine && <AvatarImg src={member ? resolveMember(member).avatar : undefined} name={name} size={18} shape="circle" noText={member ? !resolveMember(member).avatar : true} />}
            </div>
          );
        })}
      </div>
      {/* 单输入框（v4.9.71 机主令「把『想到就猜』输入框删除，在聊天那里说出答案就算赢，也可以聊天」） */}
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-3 pt-1.5">
        <div className={`flex h-10 min-w-0 flex-1 items-center rounded-full border-2 px-3.5 ${hintMode ? 'border-[#1d2b38] bg-[#ffd23f]/60' : 'border-[#1d2b38]/75 bg-white/90 dark:bg-white/15'}`}>
          {hintMode
            ? <Lightbulb className="mr-1.5 h-3.5 w-3.5 shrink-0 text-[#8a6200]" />
            : <Send className="mr-1.5 h-3.5 w-3.5 shrink-0 rotate-12 text-[#1d2b38]/45" />}
          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submitGuessOrChat(); }}
            placeholder={hintMode
              ? '给猜的人一点提示…（画中不能聊天）'
              : phase === 'drawing'
                ? (iAmDrawer ? '你在画 · 大家在猜（可以发提示词）' : iPassed ? '本轮你已过（可以聊天）等亮词' : '说出答案就算猜中 +3！也可以聊天')
                : phase === 'roles' ? '先选想画还是想猜（可以聊天）' : '房间聊天…'}
            maxLength={40}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[#22303c] outline-none placeholder:text-[#54707f]/70 dark:text-[#e8eaec] dark:placeholder:text-[#a8adb2]/70"
          />
        </div>
        {phase === 'drawing' && !iAmDrawer && myMember && (iPassed ? (
          <span className={`flex h-10 shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-semibold text-[#54707f] ${CARTOON_SOFT}`}>
            <SkipForward className="h-3.5 w-3.5" />已过
          </span>
        ) : (
          <button type="button" aria-label="猜不出，过" onClick={passGuess} className={`flex h-10 shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-bold ${CARTOON_SOFT}`}>
            <SkipForward className="h-3.5 w-3.5" />过
          </button>
        ))}
        <button
          type="button"
          aria-label={hintMode ? '发送提示' : '发送'}
          onClick={submitGuessOrChat}
          disabled={!chatInput.trim()}
          className={`grid h-10 w-11 shrink-0 place-items-center rounded-full disabled:opacity-50 ${INK_BTN}`}
        >
          <Send className="h-4 w-4" />
        </button>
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
