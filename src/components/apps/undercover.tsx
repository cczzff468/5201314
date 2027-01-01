'use client';

/**
 * 谁是卧底 App（v4.9.70 新建 · v4.9.71 全流程大改版）。
 *
 * v4.9.71 机主令全清单（照机主发来的两张截图还原）：
 * - 「游戏是这样的：发词 → 一人一句描述（150 秒）→ 描述完 150 秒讨论（AI 按人设记忆
 *   上下文和描述的内容来讨论）→ 讨论完 AI 根据人设记忆上下文+描述+讨论的内容来投票」：
 *   新增 discuss 阶段（服务端状态机 ucAdvanceDescribe 收口进讨论、ucTimeup(discuss) 150s
 *   收口进投票）；AI 代跑新增讨论看门狗（每人设 1~2 条发言，喂描述+聊天上下文），
 *   gameUcVote 加 chat 参数把讨论内容喂给投票 LLM。
 * - 「上面显示头像，下面显示聊天记录」：对局重排——顶部头像条（出局戴面具灰、轮到描述戴
 *   麦克风、投票阶段点头像直接投票+亮票数、终局每个人头顶亮出 TA 的词），主区全量聊天流
 *   （v4.9.126 机主令后：我发的靠左黄泡、别人靠右白泡、系统播报居中灰胶囊绿点——谁投了谁/谁出局都在这）。
 * - 描述/讨论全进聊天流（服务端 ucPostMemberChat 描述落消息表），输入框随阶段切换：
 *   轮到我=描述框（+过），我出局=观战禁言（服务端也拦），其余=聊天框。
 * - 「可以设置平民卧底白板多少个」：大厅 01 人数配置卡（−/数字/+ 步进，平民/卧底/白板）；
 *   「选词配置可以随机也可以自定义」：02 选词配置卡（随机/自定义分段选择器，自定义填
 *   平民词+卧底词）。服务端 ucConfig/ucFill/ucDeal(st, ids, cfg) 全链支持。
 * - 「邀请好友可以邀请一个人，然后匹配陌生人」：大厅「匹配陌生人 · AI 补满」按钮
 *   （ucFill 按配置总人数拉 AI 路人上桌），好友邀请照旧全局档案头像名字。
 * - 「赢了输了以后头像上面会显示每个人的词」：终局 allWords 下发（白板=空），头像条头顶亮词。
 * - 白板身份：不发词（ucWordFor blank=''），AI 白板按「没拿到词装心里有数」人设描述/投票。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  VenetianMask, ChevronLeft, Users, Play, Plus, LogOut, Loader2, RefreshCw, Crown,
  X, Send, SkipForward, KeyRound, Mic, Vote, Check, RotateCcw, Timer, Minus, MessagesSquare,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { MatchSizePicker, useMatchSize } from '@/components/apps/match-size-picker';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor, ownerRealName } from '@/lib/ios/contacts-store';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import { platformAvatar, platformName, type GameRoomView, type GameMemberView, type OnlineFriendInfo, type OnlineMsg } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import { useUI } from '@/lib/ios/store';
import { appendLocalGameCard } from '@/lib/games/game-invite';
import { UC_DESC_TOTAL_SECONDS, UC_PHASE_SECONDS, ucContainsWord, parseUcWordPool } from '@/lib/games/undercover';
import { gameAiChatReply, gameMemoryWrite, gameUcDescribe, gameUcVote, stripLeadingName, type GameChatMsg } from '@/lib/games/game-ai';
import { recordGameResult, gameSoundAllOn } from '@/lib/games/records';
import { useMyGlobalIdentity } from '@/lib/games/identity';
import { hapticSpin, hapticStone, hapticWin } from '@/lib/games/game-audio';

// ---------------- 视觉令牌（v4.9.71 照机主截图：白底 + 黄色点缀 + 黑色分段选择器卡通风） ----------------
const GLASS = 'border border-white/70 bg-white/70 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/55 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
/** 黄色卡通主按钮（黑描边+硬阴影，图 2 的品牌黄 #ffd338 系） */
const INK_BTN = 'border-2 border-[#1d2b38] bg-gradient-to-b from-[#ffe066] to-[#ffd23f] text-[#22303c] shadow-[0_3px_0_rgba(29,43,56,0.95)] active:translate-y-[2px] active:shadow-none';
const CARTOON_SOFT = 'border-2 border-[#1d2b38]/70 bg-white/95 text-[#22303c] shadow-[0_3px_0_rgba(29,43,56,0.6)] active:translate-y-[2px] active:shadow-none dark:bg-[#eef4f7]';
const CARTOON_PILL = 'border-2 border-[#1d2b38]/85 bg-white/95 text-[#22303c] dark:bg-[#f4f8fa]';
/** 图 2 的身份卡容器：黄虚线描边白底 */
const DASH_CARD = 'rounded-[24px] border-[3px] border-dashed border-[#ffd23f] bg-white/95 shadow-sm dark:bg-white/90';
const INK = 'text-[#22303c] dark:text-[#e8eaec]';
const INK_SOFT = 'text-[#5b6b78] dark:text-[#a8adb2]';
/** 分段选择器：黑底白字选中块 + 黄色圆勾（图 3 语言） */
const SEG_ON = 'rounded-xl bg-[#1d2b38] text-white';
const SEG_OFF = 'rounded-xl text-[#6b7b88]';

// ---------------- 音效（照 dg 的 tone 写法） ----------------
let ac: AudioContext | null = null;
let sndOn = (): boolean => true;
function ensureUcAudio(): void {
  // v4.9.76 叠全局游戏音效总开关（game-sound-all）：设置里关了全游戏音效全静
  try { sndOn = () => window.localStorage.getItem('uc-sound') !== '0' && gameSoundAllOn(); } catch { /* 忽略 */ }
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
const SND_START = (): void => tone([440, 554, 659], 0.13, 0.08); // 开描述/进讨论/进投票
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

/** v4.9.71 讨论阶段 canned 兜底（LLM 挂了/超时 → 挑一句顶上，讨论永远不能因为 LLM 抖动而冷场） */
const UC_CANNED_DISCUSS = [
  '我怎么感觉有人的描述跟我的词对不上…',
  '大家都说得挺含糊的，有人心虚了吧？',
  '越想越觉得刚才有句话不对劲',
  '我不慌，我的词我心里有数',
  '要不咱们都说得再具体一点点？',
  '有人描述的时候语气飘了，我盯上你了',
  '这一轮我保留意见，投票见真章',
  '反正我的描述问心无愧，你们琢磨别人去',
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

/** 头像名字跟随全局档案（v4.9.74 机主令「我的头像名字跟随全局，只要一换头像就换头像」：
 *  我=联机wx槽位>设置资料>情侣空间>账号（useMyGlobalIdentity 统一链，改了即时跟随）；
 *  好友/AI 照旧查不到回落座位快照） */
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

export default function UndercoverApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const [panel, setPanel] = useState<'none' | 'rules'>('none');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number; size: number } | null>(null);
  // v4.9.118 匹配陌生人人数（含我；按游戏记在本地）
  const [matchSize, setMatchSize] = useMatchSize('undercover');
  const [exitRoomId, setExitRoomId] = useState<string | null>(null);
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const myIdentity = useMyGlobalIdentity();

  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(''), 2000); }, []);

  // 匹配成局 → 关浮层（store 已写 gameRoom）
  useEffect(() => {
    if (matchState && gameRoom?.kind === 'undercover') setMatchState(null);
  }, [gameRoom?.id, gameRoom?.kind, matchState]);

  // 重进自愈：有进行中的谁是卧底房间 → 直接回房（waiting→大厅 / playing→对局）
  // v4.9.70 根修「退出房间后 sync 回声把已散的房拉回终局卡」：ended 房间不自动进
  useEffect(() => {
    if (gameRoom?.kind === 'undercover' && screen === 'home' && gameRoom.id !== exitRoomId) {
      if (gameRoom.status === 'ended') return;
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'room');
    }
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind, exitRoomId, screen]);

  // 收到邀请（灵动岛点卡进 App）→ 自动接受
  useEffect(() => {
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

  /** v4.9.118 匹配陌生人：按所选人数 matchSize 入队（同人数的玩家才成一桌；15s 凑不满按人数补 AI；
   *  卧底数服务端按人数定——≥7 人 2 个卧底，其余 1 个） */
  const matchStranger = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onlineApi.gameMatch('undercover', matchSize);
      if (r.room) {
        useOnline.getState().setGameRoom(r.room);
        setScreen('room');
      } else {
        setMatchState({ open: true, players: r.players ?? 1, at: Date.now(), size: r.size ?? matchSize });
      }
    } catch (e) { showToast((e as Error).message); } finally { setBusy(false); }
  };

  const cancelMatch = async (): Promise<void> => {
    await onlineApi.gameCancelMatch('undercover').catch(() => undefined);
    setMatchState(null);
  };

  useEffect(() => { if (exitRoomId && (!gameRoom || gameRoom.id !== exitRoomId)) setExitRoomId(null); }, [gameRoom?.id, exitRoomId]);

  return (
    <IOSScreen className="bg-gradient-to-b from-[#f6f8f9] via-[#eef1f3] to-[#e4e8eb] dark:from-[#191c1f] dark:via-[#131619] dark:to-[#0d0f12]">
      {/* 主界面（没进房时） */}
      {screen === 'home' && (!kindRoom || kindRoom.status === 'ended' || exitedRoom) && (
        <UcHome busy={busy} onCreate={() => void createRoom()} onMatch={() => void matchStranger()} onRules={() => setPanel('rules')} matchSize={matchSize} onMatchSize={setMatchSize} />
      )}
      {/* 覆盖面板：玩法说明 */}
      {panel === 'rules' && <RulesPanel onClose={() => setPanel('none')} />}
      {/* 房间大厅 */}
      {inRoomLobby && kindRoom && (
        <RoomLobby room={kindRoom} onToast={showToast} onLeave={() => setScreen('home')} markExited={(id: string) => setExitRoomId(id)} onRules={() => setPanel('rules')} />
      )}
      {/* 对局（ended 也留在这屏：终局卡在 RoomGame 里） */}
      {inRoomPlaying && kindRoom && <RoomGame room={kindRoom} onToast={showToast} onExit={() => setScreen('home')} />}
      {/* 匹配浮层 */}
      {matchState?.open && (
        <GameMatchOverlay
          gameName="谁是卧底"
          players={matchState.players}
          startedAt={matchState.at}
          target={matchState.size}
          kind="undercover"
          myAvatar={myIdentity.avatar || undefined}
          myName={myIdentity.name}
          onCancel={() => void cancelMatch()}
        />
      )}
      {/* 吐司 */}
      {toast && (
        <div className="pointer-events-none absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-[#22303c]/90 px-4 py-2 text-[12.5px] font-semibold text-white shadow-lg backdrop-blur" style={{ animation: 'ucPopIn .18s ease-out both' }}>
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

// ---------------- 主界面（v4.9.71 换装：黄色卡通主按钮——机主令「『多人房间·邀好友和AI』按钮再变一下」） ----------------
function UcHome({ busy, onCreate, onMatch, onRules, matchSize, onMatchSize }: {
  busy: boolean; onCreate: () => void; onMatch: () => void; onRules: () => void;
  /** v4.9.118 匹配陌生人人数（含我） */
  matchSize: number; onMatchSize: (n: number) => void;
}) {
  const backHome = useCallback((): void => { useUI.getState().closeApp(); }, []);
  return (
    <div className="flex h-full flex-col">
      {/* 紧凑头：标题（点按回主屏）+ 副标 | 右上角「玩法」胶囊 */}
      <div className="relative flex shrink-0 items-end justify-between px-6 pb-2.5 pt-[54px]">
        <button type="button" onClick={backHome} aria-label="谁是卧底，点按返回主界面" className="flex items-center gap-1 text-left active:opacity-60">
          <ChevronLeft className="h-6 w-6 shrink-0 text-[#3a4a56]/70" strokeWidth={2.5} />
          <span className="flex flex-col">
            <span className="text-[27px] font-black tracking-wide text-[#22303c] dark:text-[#e8eaec]">谁是卧底</span>
            <span className="mt-0.5 text-[11.5px] font-medium text-[#5b6b78] dark:text-[#a8adb2]">发词 · 描述 · 讨论 · 互投</span>
          </span>
        </button>
        <button type="button" onClick={onRules} className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-[11.5px] font-semibold ${INK} ${GLASS}`}>
          <KeyRound className="h-3.5 w-3.5 text-[#3a4a56]" /> 玩法
        </button>
      </div>
      <div className="thin-scrollbar relative flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-3">
        <div className="my-auto flex w-full flex-col items-center gap-4">
          {/* ① hero：夜幕悬疑横幅（v4.9.91 美化——小虚线方格升级为整幅氛围卡：
             深蓝夜幕渐变 + 径向月光 + 放大金色面具居中浮动 + 疏密有致的问号群 +
             局型提示胶囊，告别「未完成页」观感；深色模式同语言加深） */}
          <div
            className={`relative w-full overflow-hidden rounded-[24px] ${INK}`}
            style={{ background: 'linear-gradient(140deg,#28324f 0%,#31305e 52%,#4a2f5e 100%)' }}
          >
            {/* 月光径向柔焦 + 细星点 */}
            <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse 62% 58% at 50% 8%, rgba(255,255,255,0.20) 0%, rgba(255,255,255,0.05) 46%, transparent 74%)' }} />
            <span aria-hidden="true" className="pointer-events-none absolute left-[14%] top-[22%] h-1 w-1 rounded-full bg-white/55" />
            <span aria-hidden="true" className="pointer-events-none absolute right-[18%] top-[14%] h-[5px] w-[5px] rounded-full bg-white/40" />
            <span aria-hidden="true" className="pointer-events-none absolute left-[30%] top-[10%] h-[3px] w-[3px] rounded-full bg-white/35" />
            <span aria-hidden="true" className="pointer-events-none absolute right-[9%] top-[38%] h-1 w-1 rounded-full bg-white/50" />
            {/* 问号群（疏密 + 深浅 + 快慢错落浮动） */}
            <span aria-hidden="true" className="absolute left-[9%] top-[24%] text-[19px] font-black text-white/22" style={{ animation: 'ucFloat 2.2s ease-in-out infinite' }}>？</span>
            <span aria-hidden="true" className="absolute right-[12%] top-[18%] text-[15px] font-black text-white/18" style={{ animation: 'ucFloat 2.9s ease-in-out infinite' }}>?</span>
            <span aria-hidden="true" className="absolute left-[17%] bottom-[30%] text-[12px] font-black text-white/15" style={{ animation: 'ucFloat 3.4s ease-in-out infinite' }}>?</span>
            <span aria-hidden="true" className="absolute right-[21%] bottom-[24%] text-[17px] font-black text-white/20" style={{ animation: 'ucFloat 2.5s ease-in-out infinite' }}>？</span>
            {/* 金色面具（光晕衬底 + 呼吸浮动） */}
            <div className="relative flex h-[168px] items-center justify-center">
              <span aria-hidden="true" className="absolute h-[104px] w-[104px] rounded-full" style={{ background: 'radial-gradient(circle, rgba(255,210,63,0.30) 0%, rgba(255,210,63,0.07) 58%, transparent 74%)' }} />
              <VenetianMask className="relative h-[62px] w-[62px] text-[#ffd23f] drop-shadow-[0_4px_14px_rgba(0,0,0,0.45)]" strokeWidth={1.7} style={{ animation: 'ucFloat 2.6s ease-in-out infinite' }} />
            </div>
            {/* 局型提示胶囊（卡内底部，贴边留白） */}
            <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 pb-3">
              <span className="rounded-full bg-white/12 px-2.5 py-1 text-[10.5px] font-semibold text-white/85 ring-1 ring-white/20 backdrop-blur-sm">平民 5 · 卧底 2 · 白板 1</span>
              <span className="rounded-full bg-white/12 px-2.5 py-1 text-[10.5px] font-semibold text-white/85 ring-1 ring-white/20 backdrop-blur-sm">3~12 人可选</span>
            </div>
          </div>
          {/* ①.5 匹配人数（v4.9.118 机主令「匹配陌生人也可以选择人数 2/3/4/5/6 或自定义」） */}
          <MatchSizePicker kind="undercover" tone="cartoon" value={matchSize} onChange={onMatchSize} className="w-full rounded-3xl border-2 border-[#1d2b38]/70 bg-white/90 p-3.5 shadow-[0_3px_0_rgba(29,43,56,0.35)] dark:border-white/15 dark:bg-white/10" />
          {/* ② 双入口（v4.9.71 换装：黄卡通主按钮 + 白卡通副按钮） */}
          <div className="flex w-full flex-col items-center gap-2.5">
            <button type="button" disabled={busy} onClick={onCreate} className={`flex w-full max-w-[310px] items-center justify-center gap-2 rounded-full py-3 text-[14.5px] font-bold disabled:opacity-50 ${INK_BTN}`}>
              {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Users className="h-4.5 w-4.5" />} 多人房间 · 邀好友
            </button>
            <button type="button" disabled={busy} onClick={onMatch} className={`flex w-full max-w-[310px] items-center justify-center gap-2 rounded-full py-2.5 text-[14px] font-bold disabled:opacity-50 ${CARTOON_SOFT}`}>
              <RefreshCw className="h-4.5 w-4.5" /> 匹配陌生人 · {matchSize} 人桌
            </button>
          </div>
          {/* ③ 特性三胶囊（v4.9.91：底色加实一档，浅色下可读性更好） */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="flex items-center gap-1 rounded-full border border-white/80 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#22303c] shadow-sm dark:border-white/10 dark:bg-white/12 dark:text-[#e8eaec]"><Mic className="h-3 w-3 text-[#3a4a56] dark:text-[#a8b4bd]" />描述 150 秒</span>
            <span className="flex items-center gap-1 rounded-full border border-white/80 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#22303c] shadow-sm dark:border-white/10 dark:bg-white/12 dark:text-[#e8eaec]"><MessagesSquare className="h-3 w-3 text-[#3a4a56] dark:text-[#a8b4bd]" />讨论 150 秒</span>
            <span className="flex items-center gap-1 rounded-full border border-white/80 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#22303c] shadow-sm dark:border-white/10 dark:bg-white/12 dark:text-[#e8eaec]"><Vote className="h-3 w-3 text-[#3a4a56] dark:text-[#a8b4bd]" />头像互投揪卧底</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------- 玩法面板（v4.9.71 全新流程文案） ----------------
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
              <span className="text-[11px] text-[#5b6b78]/80 dark:text-[#a8adb2]/80">轮到你描述 / 出局 / 胜负提示音</span>
            </span>
            <span className={`relative rounded-full transition-colors ${sound ? 'bg-[#3a4a56]' : 'bg-gray-300 dark:bg-white/20'}`} style={{ height: 26, width: 44 }}>
              <span className={`absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-all ${sound ? 'left-[21px]' : 'left-[3px]'}`} />
            </span>
          </button>
        </div>
        <div className={`mt-4 rounded-3xl p-4 text-[12.5px] leading-relaxed ${INK} ${GLASS}`}>
          <div className="mb-2 flex items-center gap-1.5 text-[14px] font-bold"><KeyRound className="h-4 w-4 text-[#3a4a56]" />玩法五步</div>
          <p className={INK_SOFT}>① 开局每人拿到一个词（词只有你自己看得到）：平民都是同一个词，卧底的词和大家近似但不同，白板压根没有词。房主可以设置平民/卧底/白板各多少个。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>② 按座位顺序每人一句话描述自己的词（整段 150 秒，轮到你 25 秒内说；不能说出词本身，可以说「过」）。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>③ 描述完进入 150 秒自由讨论——互相试探、指控、辩解都行；AI 同桌按各自人设记忆上下文参与讨论。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>④ 讨论结束投票（每人 1 票，不能投自己，点上面的头像投出去）：得票最多的出局——平票或都弃票则没人出局。谁投了谁全员可见；AI 根据人设+描述+讨论内容投票。</p>
          <p className={`mt-1.5 ${INK_SOFT}`}>⑤ 出局者揭晓身份：是卧底 → 平民阵营赢（存活平民各 +3）；不是 → 大家继续。3 轮没揪出来 → 卧底赢（每个卧底 +5）。终局每个人的头顶会亮出 TA 拿到的词。</p>
          <p className={`mt-2 text-[11px] ${INK_SOFT}`}>中途出局的人进入观战（不能发言）；词可以选随机词库或自定义（平民词+卧底词）。房主退出 = 房间解散，中途退出按出局处理。</p>
        </div>
      </div>
    </div>
  );
}

// ---------------- 步进行（图 3 的 −/数字/+ 白方块按钮） ----------------
function StepperRow({ label, dot, value, min, max, onChange, disabled }: {
  label: string; dot: 'solid' | 'hollow'; value: number; min: number; max: number;
  onChange: (v: number) => void; disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between rounded-2xl bg-[#f2f3f5] px-3.5 py-2 dark:bg-white/8">
      <span className={`flex items-center gap-1.5 text-[13px] font-semibold ${INK}`}>
        <span className={`h-2 w-2 rounded-full ${dot === 'solid' ? 'bg-[#1d2b38]' : 'border-2 border-[#1d2b38]/70'}`} />
        {label}
      </span>
      <span className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`${label}减少`}
          disabled={disabled || value <= min}
          onClick={() => onChange(value - 1)}
          className="grid h-7 w-7 place-items-center rounded-lg border border-[#d5dce1] bg-white text-[#22303c] shadow-sm disabled:opacity-30 dark:bg-[#e8eef2]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className={`w-6 text-center text-[14px] font-black tabular-nums ${INK}`}>{value}</span>
        <button
          type="button"
          aria-label={`${label}增加`}
          disabled={disabled || value >= max}
          onClick={() => onChange(value + 1)}
          className="grid h-7 w-7 place-items-center rounded-lg border border-[#d5dce1] bg-white text-[#22303c] shadow-sm disabled:opacity-30 dark:bg-[#e8eef2]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </span>
    </div>
  );
}

/** 图 3 的卡片头：黄圆数字徽章 + 标题 + 右上浅黄胶囊 */
function CfgCardHead({ no, title, pill }: { no: string; title: string; pill: string }) {
  return (
    <div className="mb-2.5 flex items-center justify-between">
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 place-items-center rounded-full bg-[#ffd23f] text-[13px] font-black text-[#22303c] ring-2 ring-[#1d2b38]/80">{no}</span>
        <span className={`text-[15px] font-black ${INK}`}>{title}</span>
      </div>
      <span className="rounded-full bg-[#fdf3d0] px-2.5 py-1 text-[11px] font-bold text-[#8a6200] dark:text-[#8a6200]">{pill}</span>
    </div>
  );
}

// ---------------- 房间大厅（v4.9.71 大改：01 人数配置 + 02 选词配置 + 匹配补满） ----------------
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

  // v4.9.71 大厅配置（服务端 setup 回显初始化；host 改动即时下发）
  const setup = room.uc?.setup;
  const [civ, setCiv] = useState(setup?.civilians ?? 3);
  const [ucN, setUcN] = useState(setup?.undercover ?? 1);
  const [bkN, setBkN] = useState(setup?.blanks ?? 0);
  // v4.9.74 机主令「选词配置是你写几个词语，然后随机词语」：自定义改成写词池——
  //  空格/逗号/顿号/换行隔开写几个词，每局随机抽两个不同的当词对
  const [custom, setCustom] = useState(!!(room.uc?.setupWordPool));
  const [wordPool, setWordPool] = useState(room.uc?.setupWordPool ?? '');
  const total = civ + ucN + bkN;

  useEffect(() => {
    if (setup) {
      setCiv(setup.civilians); setUcN(setup.undercover); setBkN(setup.blanks);
      if (room.uc?.setupWordPool) { setWordPool(room.uc.setupWordPool); setCustom(true); }
    }
  }, [setup?.civilians, setup?.undercover, setup?.blanks, room.uc?.setupWordPool]);

  // v4.9.76 实测发现根修：连续点步进（平民−/白板+连着点）时 pushCfg 的 busy 门禁会把第二次
  //  点击吞掉——服务端只收到第一个值（界面显示白板1但开局 blanks=0）。改「最新请求获胜」：
  //  去掉 busy 门禁，每次点击都发最新配置，加 seq 序号丢弃过期响应（旧响应晚到不再回写覆盖）
  const cfgSeqRef = useRef(0);
  const pushCfg = async (next: { civilians: number; undercover: number; blanks: number; custom: boolean; wordPool: string }): Promise<void> => {
    const seq = ++cfgSeqRef.current;
    try {
      const r = await onlineApi.gameUcConfig(room.id, next);
      if (seq !== cfgSeqRef.current) return; // 过期响应：丢弃（后面还有更新的）
      const fresh = (r as { room?: GameRoomView }).room;
      if (fresh && fresh.id === room.id) useOnline.getState().setGameRoom(fresh);
    } catch (e) { onToast((e as Error).message); }
  };

  const chg = (patch: Partial<{ civilians: number; undercover: number; blanks: number; custom: boolean; wordPool: string }>) => {
    if (!iAmHost) return;
    const next = { civilians: civ, undercover: ucN, blanks: bkN, custom, wordPool, ...patch };
    setCiv(next.civilians); setUcN(next.undercover); setBkN(next.blanks); setCustom(next.custom);
    setWordPool(next.wordPool);
    void pushCfg(next);
  };

  const leave = async (): Promise<void> => {
    markExited(room.id);
    try { await onlineApi.gameLeave(room.id); } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
    onLeave();
  };

  /** v4.9.73 机主令「邀请好友界面匹配陌生人·AI补满删除，点击开局自动匹配陌生人」：
   *  一步到位（服务端 start 不满配置总人数自动拉 AI 路人补满）——客户端只发一个 start，
   *  不再需要单独的匹配补满按钮。 */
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
        note: '一起玩谁是卧底？每人一个词，描述+讨论+互投，看看谁先露馅~',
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
    <div className="flex h-full flex-col">
      <IOSNavBar
        title="谁是卧底房间"
        large={false}
        transparent
        left={<button type="button" onClick={() => void leave()} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-semibold text-[#3b4046] dark:text-[#d7dbdf]"><LogOut className="h-3.5 w-3.5" />退出</button>}
        right={(
          <button type="button" onClick={onRules} className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${INK} ${GLASS}`}>
            <KeyRound className="h-3 w-3 text-[#3a4a56]" />玩法
          </button>
        )}
      />
      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-4 pb-6">
        {/* 房间号胶囊 */}
        <div className={`mx-auto mb-3 flex w-max items-center gap-2 rounded-full px-4 py-1.5 text-[12px] font-semibold ${INK} ${GLASS}`}>
          房间 {room.id.slice(-6).toUpperCase()} · 当前 {seatMembers.length} 人
          <span className="rounded-full bg-[#ffd23f] px-2 py-[1px] text-[10px] font-bold text-[#22303c]">配置 {total} 人</span>
        </div>

        {/* 01 人数配置（机主令「可以设置平民卧底白板多少个」——图 3 的步进卡） */}
        <div className="rounded-3xl border-2 border-[#1d2b38]/85 bg-white p-3.5 shadow-[0_3px_0_rgba(29,43,56,0.6)] dark:bg-[#171b1e] dark:border-[#1d2b38]">
          <CfgCardHead no="01" title="人数配置" pill={`共 ${total} 人`} />
          <div className="flex flex-col gap-1.5">
            <StepperRow label="平民" dot="solid" value={civ} min={2} max={12} disabled={!iAmHost} onChange={(v) => chg({ civilians: v })} />
            <StepperRow label="卧底" dot="solid" value={ucN} min={1} max={4} disabled={!iAmHost} onChange={(v) => chg({ undercover: v })} />
            <StepperRow label="白板" dot="hollow" value={bkN} min={0} max={2} disabled={!iAmHost} onChange={(v) => chg({ blanks: v })} />
          </div>
          {!iAmHost && <p className={`mt-2 text-center text-[10.5px] ${INK_SOFT}`}>房主正在配置，等 TA 开局</p>}
        </div>

        {/* 02 选词配置（v4.9.74 机主令「选词配置是你写几个词语，然后随机词语」：
            随机=词库39组；自定义=写几个词，每局随机抽两个不同的当词对） */}
        <div className="mt-3 rounded-3xl border-2 border-[#1d2b38]/85 bg-white p-3.5 shadow-[0_3px_0_rgba(29,43,56,0.6)] dark:bg-[#171b1e] dark:border-[#1d2b38]">
          <CfgCardHead no="02" title="选词配置" pill={custom ? '自定义词池' : '随机'} />
          <div className="flex gap-2 rounded-2xl bg-[#f2f3f5] p-1 dark:bg-white/8">
            <button
              type="button"
              disabled={!iAmHost}
              onClick={() => chg({ custom: false })}
              className={`relative flex flex-1 items-center justify-center gap-1.5 py-2 text-[13px] font-bold transition-colors ${!custom ? SEG_ON : SEG_OFF} disabled:opacity-50`}
            >
              随机
              {!custom && <span className="grid h-4.5 w-4.5 place-items-center rounded-full bg-[#ffd23f] text-[#22303c]"><Check className="h-3 w-3" strokeWidth={3.5} /></span>}
            </button>
            <button
              type="button"
              disabled={!iAmHost}
              onClick={() => {
                const next = parseUcWordPool(wordPool).length >= 2 ? wordPool : '奶茶 咖啡 猫 狗 火锅 烤肉';
                chg({ custom: true, wordPool: next });
              }}
              className={`relative flex flex-1 items-center justify-center gap-1.5 py-2 text-[13px] font-bold transition-colors ${custom ? SEG_ON : SEG_OFF} disabled:opacity-50`}
            >
              写词随机抽
              {custom && <span className="grid h-4.5 w-4.5 place-items-center rounded-full bg-[#ffd23f] text-[#22303c]"><Check className="h-3 w-3" strokeWidth={3.5} /></span>}
            </button>
          </div>
          {custom && (
            <div className="mt-2.5 flex flex-col gap-1.5">
              <textarea
                value={wordPool}
                disabled={!iAmHost}
                onChange={(e) => setWordPool(e.target.value)}
                onBlur={() => {
                  const pool = wordPool.trim();
                  setWordPool(pool);
                  chg({ wordPool: pool });
                }}
                rows={2}
                maxLength={600}
                placeholder="写几个词，空格或逗号隔开（比如：奶茶 咖啡 猫 狗 火锅）——每局随机抽两个不同的当词对"
                className="w-full resize-none rounded-xl border-2 border-[#1d2b38]/20 bg-[#f7f9fa] px-3 py-2 text-[13px] font-semibold text-[#22303c] outline-none focus:border-[#1d2b38]/60 disabled:opacity-60 dark:bg-white/10 dark:text-[#e8eaec]"
              />
              <p className="px-1 text-[10.5px] font-medium text-[#5b6b78] dark:text-[#a8adb2]">
                {parseUcWordPool(wordPool).length >= 2
                  ? `词池已写 ${parseUcWordPool(wordPool).length} 个词 · 开局随机抽两个（一个给平民、一个给卧底）`
                  : '词池至少要写 2 个不同的词才能开局生效（写不够会自动回落随机词库）'}
              </p>
            </div>
          )}
        </div>

        {/* 座位（黄虚线身份卡——图 2 语言）+ 房主邀请位 */}
        <div className="mt-3 grid grid-cols-4 gap-2">
          {seatMembers.map((m) => {
            const r = resolveMember(m);
            return (
              <div key={m.id} className={`flex flex-col items-center gap-1 rounded-2xl border-2 border-dashed border-[#ffd23f]/70 bg-white/80 px-1 py-2.5`}>
                <span className="relative">
                  <AvatarImg src={r.avatar} name={r.name} size={44} shape="circle" noText={r.noText} />
                  {room.hostUserId === m.userId && m.kind === 'user' && (
                    <span className="absolute -right-1 -top-1 grid h-[18px] w-[18px] place-items-center rounded-full bg-[#f0b429] text-white shadow ring-2 ring-white"><Crown className="h-2.5 w-2.5" /></span>
                  )}
                </span>
                <span className={`flex max-w-[72px] items-center gap-1 truncate text-[11px] font-bold ${INK}`}>{r.name}</span>
              </div>
            );
          })}
          {iAmHost && seatMembers.length < total && (
            <button type="button" onClick={() => setSheet('invite')} className="flex flex-col items-center justify-center gap-1 rounded-2xl bg-[#f7f9fa] py-2.5 transition-transform active:scale-95 dark:bg-white/8" style={{ border: '2px dashed rgba(255,210,63,0.9)' }}>
              <span className="grid h-[44px] w-[44px] place-items-center rounded-full bg-[#ffd23f]/30">
                <Plus className="h-5 w-5 text-[#22303c]/70" />
              </span>
              <span className="text-[10px] font-medium text-[#5b6b78]">邀好友 / AI</span>
            </button>
          )}
        </div>

        {/* 房主操作区（v4.9.73 机主令「点击开局自动匹配陌生人」：人数不满配置时服务端
            自动拉 AI 路人补满再开局，不再需要单独的「匹配补满」按钮） */}
        <div className="mt-4 flex flex-col gap-2">
          {iAmHost ? (
            <button type="button" disabled={busy} onClick={() => void start()} className={`flex items-center justify-center gap-2 rounded-full py-3 text-[15px] font-bold disabled:opacity-50 ${INK_BTN}`}>
              {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Play className="h-4.5 w-4.5" />}
              开局 · 人不够自动匹配陌生人
            </button>
          ) : (
            <div className={`flex items-center justify-center gap-2 rounded-full py-3 text-[13.5px] font-semibold ${INK} ${GLASS}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-[#3a4a56]" style={{ animation: 'ucPulse 1s ease-in-out infinite' }} /> 等房主开局…
            </div>
          )}
          <p className={`text-center text-[11px] ${INK_SOFT}`}>邀 1 位好友 · 点开局自动匹配陌生人补满 · 发词→描述→讨论→互投</p>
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
          <button type="button" aria-label="关闭" onClick={onClose} className="rounded-full bg-black/5 p-1.5 dark:bg-white/10"><X className="h-4 w-4 text-[#5b6b78]" /></button>
        </div>
        <div className="thin-scrollbar max-h-[calc(75vh-64px)] overflow-y-auto px-4 pb-6 pt-1">
          {friends.length === 0 && <p className="py-3 text-center text-[12px] text-[#5b6b78]">还没有联机好友——加个好友再来邀请</p>}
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
                  <div className="truncate text-[14px] font-semibold text-[#22303c] dark:text-[#e8eaec]">{gName}</div>
                  <div className="text-[11px] text-[#5b6b78]">{f.online ? '在线' : '离线（会收到推送）'}</div>
                </div>
                <span className={`rounded-full px-3.5 py-1 text-[12px] font-bold ${INK_BTN}`}>邀请</span>
              </button>
            );
          })}
          <div className={`mt-3 px-2 pb-1 text-[12px] font-bold ${INK}`}>AI 好友</div>
          {chars.length === 0 && <p className="py-2 text-center text-[12px] text-[#5b6b78]">微信里还没有 AI 角色——去联系人里创建一个吧</p>}
          {chars.map((c) => (
            <button key={c.id} type="button" disabled={busy} onClick={() => onAddAi(c)} className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 active:bg-black/5 disabled:opacity-50 dark:active:bg-white/5">
              <AvatarImg src={c.avatar ?? undefined} name={displayNameOf(c)} size={42} shape="circle" noText={!c.avatar} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-[#22303c] dark:text-[#e8eaec]">{displayNameOf(c)}</div>
                <div className="truncate text-[11px] text-[#5b6b78]">{c.persona?.slice(0, 30) ?? ''}</div>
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

// ---------------- 对局（v4.9.71 大改：上面头像条 · 下面聊天流 · 头像投票 · 终局亮词）
// v4.9.73 机主令：对局右上角「玩法」退役；聊天名字头像重排（头像左·名字：气泡上方）；
// 讨论阶段可「跳过直接投票」（ucTimeup force）；头像右下角不再有任何图标/提示（麦克风/
// 面具/我投的徽全退役——出局看名字划线灰、轮到谁看阶段提示行） ----------------
function RoomGame({ room, onToast, onExit }: { room: GameRoomView; onToast: (m: string) => void; onExit: () => void }) {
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
  const iAmOut = !!myMember && isOut(myMember.id);
  const alive = members.filter((m) => !isOut(m.id));
  const speaker = uc?.speakerRowId ? members.find((m) => m.id === uc.speakerRowId) ?? null : null;
  const myTurn = !!speaker && !!myMember && speaker.id === myMember.id && phase === 'describe';
  const myVote = myMember ? uc?.votes?.[myMember.id] : undefined;
  const canVote = room.status === 'playing' && phase === 'vote' && !!myMember && !isOut(myMember.id) && !myVote;
  const deltas = (room.resultJson as { deltas?: Record<string, number> }).deltas ?? {};
  const over = phase === 'over' || room.status === 'ended';

  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState('');
  const [nowTick, setNowTick] = useState(Date.now());
  // v4.9.74 机主令「投票要出现一个弹窗，上面显示名字头像」：进入 vote 阶段还没投票
  //  → 自动弹投票弹窗（点头像投出去；关了还能从「去投票」按钮重新打开）
  const [voteSheet, setVoteSheet] = useState(false);
  useEffect(() => {
    if (phase === 'vote' && room.status === 'playing' && !!myMember && !isOut(myMember.id) && !uc?.votes?.[myMember.id]) setVoteSheet(true);
    if (phase !== 'vote') setVoteSheet(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, uc?.turnSeq, myMember?.id]);

  // v4.9.76 终局「真相大白」弹窗：一进 over 自动弹出（卧底是谁/词对/我的身份），
  //  关掉还能从终局卡「真相大白」按钮重开；同一局只弹一次（phaseAt 键，再来一局换新）
  const [truthSheet, setTruthSheet] = useState(false);
  const truthShownRef = useRef('');
  useEffect(() => {
    if (!over || !uc?.allRoles || room.status !== 'ended') return;
    const key = `${room.id}:${uc?.phaseAt ?? 0}`;
    if (truthShownRef.current === key) return;
    truthShownRef.current = key;
    setTruthSheet(true);
    // v4.9.76 战绩中心喂点：卧底一局一档（我的身份/阵营胜负/得分变化/同局玩家）
    if (myMember) {
      const role = uc.allRoles[myMember.id];
      const myDelta = deltas[myMember.id] ?? 0;
      if (role) {
        const sideWon = role === 'blank'
          ? myDelta > 0
          : role === 'undercover' ? uc.winner === 'undercover' : uc.winner === 'civilians';
        recordGameResult({
          kind: 'undercover',
          rank: sideWon ? 1 : 2,
          total: members.length,
          delta: myDelta,
          outcome: sideWon ? 'win' : 'loss',
          note: `我是${role === 'undercover' ? `卧底（${uc.pairWords?.b ?? ''}）` : role === 'blank' ? '白板' : `平民（${uc.pairWords?.a ?? ''}）`}`,
          players: members.filter((m) => !m.isMe).map((m) => ({ name: resolveMember(m).name, avatar: resolveMember(m).avatar })),
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over, room.status, uc?.turnSeq]);

  // v4.9.71 计时口径：describe 看整段 150s 总预算（descAt），其余阶段看 phaseAt；
  //  老房态 descAt=0 兼容回落 phaseAt
  const limit = phase === 'describe' ? UC_DESC_TOTAL_SECONDS : UC_PHASE_SECONDS[phase] ?? 60;
  const descBase = uc?.descAt && uc.descAt > 0 ? uc.descAt : uc?.phaseAt ?? 0;
  const baseAt = phase === 'describe' ? descBase : (uc?.phaseAt ?? 0);
  const leftSec = uc ? Math.max(0, limit - Math.floor((nowTick - baseAt) / 1000)) : 0;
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

  /** 名字速查 */
  const nameOf = useCallback((rowId: string): string => {
    const m = members.find((x) => x.id === rowId);
    return m ? resolveMember(m).name : '？';
  }, [members, resolveMember]);

  // 阶段翻转音效/触感
  const lastSeqRef = useRef('');
  useEffect(() => {
    if (!uc) return;
    const key = `${room.seed}:${uc.turnSeq}`;
    if (lastSeqRef.current === key) return;
    lastSeqRef.current = key;
    if (phase === 'describe') { SND_START(); if (myTurn) { SND_TURN(); hapticSpin(); } }
    if (phase === 'discuss') { SND_START(); }
    if (phase === 'vote') { SND_START(); }
    if (phase === 'reveal') { if (uc.revealOutRowId) { SND_OUT(); hapticStone(); } }
    if (phase === 'over') { if (uc.winner === 'civilians') SND_WIN(); else SND_LOSE(); hapticWin(); }
  }, [uc, phase, myTurn, room.seed]);

  // ---------- AI 代跑调度器 ----------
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

  // ① AI 描述看门狗：describe 阶段当前行动者是我的 AI → 人设 LLM 出一句（含词自查+回落 canned；
  //    v4.9.71 白板身份：词空、人设口径「没拿到词装心里有数」）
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

  // ② AI 讨论看门狗（v4.9.71 新阶段）：discuss 150s——我的每个存活 AI 按人设记忆上下文+
  //    描述内容发 1~2 条讨论（互相试探/指控/辩解；LLM 挂了静默，聊天回复看门狗还会兜）
  const discussGuardRef = useRef('');
  useEffect(() => {
    if (phase !== 'discuss' || room.status !== 'playing' || !uc) return;
    const key = `${room.seed}:${uc.turnSeq}`;
    if (discussGuardRef.current === key) return;
    discussGuardRef.current = key;
    const pool = myAi.filter((a) => (a.localCharId || a.snapshot) && !isOut(a.id));
    pool.forEach((a, i) => {
      const descLines = (uc.descriptions ?? []).slice(-12).map((d) => `${nameOf(d.rowId)}：${d.text}`);
      const chatNow = (useOnline.getState().msgs[convKey] ?? [])
        .filter((mm) => mm.kind !== 'system')
        .slice(-10)
        .map((mm) => `${mm.senderName}：${mm.content}`);
      const speak = (why: string): void => {
        void (async () => {
          const z = useOnline.getState().gameRoom;
          if (!z || z.id !== room.id || z.uc?.phase !== 'discuss' || isOut(a.id)) return;
          const role = z.uc.myAiRoles[a.id] ?? 'normal';
          const word = z.uc.myAiWords[a.id] ?? '';
          const gameContext = [
            `第${z.uc.round}轮自由讨论阶段（150秒），大家刚描述完，现在互相试探/指控/辩解`,
            `所有人的描述：${descLines.join('；') || '（没人说话）'}`,
            chatNow.length > 0 ? `聊天里已说：${chatNow.join('\n')}` : '',
            `已出局：${(z.uc.outRowIds ?? []).map((id) => nameOf(id)).join('、') || '无'}`,
            word ? `你拿到的词是「${word}」（${role === 'undercover' ? '你是卧底，别暴露词、把水搅浑' : '你是平民，描述给同伴共鸣但别泄词'}），绝不能说出或直接暗示这个词` : '你是白板（没拿到词），含糊带过装心里有数',
            '要求：一两句话（≤40字），口语化带你的口吻，可以质问别人、也可以给自己辩解',
          ].filter(Boolean).join('\n');
          const segs = await Promise.race([
            gameAiChatReply(
              { id: a.id, name: a.name, localCharId: a.localCharId, snapshot: a.snapshot },
              {
                gameName: '谁是卧底', gameContext,
                history: chatNow.slice(-8).map((t, idx) => ({ name: t.split('：')[0] ?? '', text: t.split('：').slice(1).join('：') || t, from: idx % 2 === 0 ? ('user' as const) : ('ai' as const) })),
                trigger: { name: '讨论', text: why, from: 'user' as const }, roster: members.map((m) => resolveMember(m).name).join('、'),
              },
            ),
            // LLM 挂起 14s → 放弃等 LLM 走 canned 兜底（讨论不能因为 LLM 卡死而冷场）
            new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 14_000)),
          ]).catch(() => [] as string[]);
          const seg = (segs ?? []).join(' ').trim();
          if (seg) {
            // v4.9.74 stripLeadingName：LLM 产出常自带「浮生：/浮生 …」前缀，统一剃掉
            const line = stripLeadingName(a.name, seg).slice(0, 40);
            if (line && !(word && ucContainsWord(line, word))) {
              await onlineApi.gameChatSendAi(room.id, a.id, 'text', line).then((m) => useOnline.getState().appendMsg(m.message)).catch(() => undefined);
            }
          } else {
            // v4.9.71 LLM 挂了/空产出 → canned 讨论句兜底（机主令：讨论不能因为 LLM 抖动而冷场）
            let line = UC_CANNED_DISCUSS[Math.floor(Math.random() * UC_CANNED_DISCUSS.length)];
            if (word && ucContainsWord(line, word)) line = UC_CANNED_DISCUSS[Math.floor(Math.random() * UC_CANNED_DISCUSS.length)];
            if (line) await onlineApi.gameChatSendAi(room.id, a.id, 'text', line).then((m) => useOnline.getState().appendMsg(m.message)).catch(() => undefined);
          }
        })();
      };
      scheduleAi(a.id, `ucdisc1-${key}`, 2800 + i * 2600 + Math.random() * 7000, () => speak('说说你对刚才描述的看法'));
      if (Math.random() < 0.5) {
        scheduleAi(a.id, `ucdisc2-${key}`, 22000 + i * 4000 + Math.random() * 15000, () => speak('再试探或辩解一句'));
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, uc?.turnSeq]);

  // ③ AI 投票看门狗：vote 阶段我的 AI 还没投 → 人设 LLM 选目标（喂人设+描述+讨论内容+
  //    已投票况，挂了随机投非己存活者）——v4.9.71 机主令「AI 根据人设记忆上下文和描述的
  //    内容和讨论的内容来投票」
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
          // v4.9.71 讨论内容喂投票 LLM
          const chatLines = (useOnline.getState().msgs[convKey] ?? [])
            .filter((mm) => mm.kind !== 'system')
            .slice(-14)
            .map((mm) => `${mm.senderName}：${mm.content}`)
            .join('\n');
          const target = await gameUcVote(
            { id: a.id, name: a.name, localCharId: a.localCharId, snapshot: a.snapshot },
            { role, round: z.uc.round, descriptions: descLines, votes: voteLines, candidates, chat: chatLines, ownerName: owner },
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

  // ④ 阶段看门狗（谁都能兜底：deal 5s / describe 单人 25s 替跳（整段预算由服务端判）/
  //    discuss 150s 进投票 / vote 20s 弃票 / reveal 10s 下一轮）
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

  // ⑤ AI 房内聊天（最后一条是真人 → 按人设回；出局 AI 不进池——服务端禁言兜底；喂阶段/出局/描述近况）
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
        : phase === 'describe' ? '按座位轮流一句话描述中（不能说出词本身）'
        : phase === 'discuss' ? '150 秒自由讨论中（互相试探/指控/辩解，不能说出词）'
        : phase === 'vote' ? '全员投票揪卧底中（点头像投票）'
        : phase === 'reveal' ? '出局揭晓'
        : '本局已结束';
      parts.push(`第${round}轮，当前阶段：${phaseText}`);
      // v4.9.74 机主令「AI 发言结合人设记忆+当前的词+讨论上下文」：聊天回复也把
      //  自己拿到的词/身份/全场描述喂进去（以前只有描述/讨论看门狗有，聊天回复设词发言）
      const aiRole = uc.myAiRoles?.[sp.id] ?? null;
      const aiWord = uc.myAiWords?.[sp.id] ?? '';
      if (aiRole === 'blank') parts.push('你是白板（没拿到词），发言含糊带过装心里有数，别暴露自己没词');
      else if (aiWord) parts.push(`你拿到的词是「${aiWord}」（${aiRole === 'undercover' ? '你是卧底——发言要模糊混淆装自己人，别暴露词' : '你是平民——发言可以给同词的同伴共鸣但绝不能说出词'}）`);
      const allDesc = (uc.descriptions ?? []).map((d) => `${nameOf(d.rowId)}：${d.text}`).join('；');
      if (allDesc) parts.push(`大家的描述：${allDesc}`);
      if (outRowIds.length > 0) parts.push(`已出局：${outRowIds.map((id) => nameOf(id)).join('、')}`);
      parts.push('你在聊天里可以互相试探，但绝不能说出或暗示自己拿到的词');
      if (sp.kind === 'ai') parts.push('只代表你自己说话');
    }
    return { roster, history, gameContext: parts.join('；') };
  }, [members, msgs, uc, phase, round, outRowIds, nameOf, resolveMember]);

  const sendAiSegments = useCallback(async (sp: GameMemberView, segs: string[]): Promise<void> => {
    for (let i = 0; i < segs.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 500 + Math.random() * 500));
      const seg = stripLeadingName(sp.name, segs[i]).trim();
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
        // v4.9.71 LLM 挂起 15s → 放弃等（聊天回复本就可有可无，绝不卡死看门狗）
        const segs = await Promise.race([
          gameAiChatReply(
            { id: sp.id, name: sp.name, localCharId: sp.localCharId, snapshot: sp.snapshot },
            { gameName: '谁是卧底', gameContext, history, trigger: { name: chatLast.senderName, text: chatLast.content, from: 'user' }, roster },
          ),
          new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 15_000)),
        ]).catch(() => [] as string[]);
        await sendAiSegments(sp, segs);
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatLast?.id]);

  // ---------- 真人交互 ----------
  /** 单输入框随阶段切换（v4.9.71）：轮到我=描述（+过）· 出局=观战禁言 · 其余=聊天/讨论 */
  // v4.9.74 机主令「我描述的时候发出去以后过了几秒才显示」乐观回显：发送前先本地顶
  //  一条 opt- 消息立即上屏；服务端真实消息回来时 mergeMessages 按同发送人+同内容把
  //  opt- 顶掉（store 已加）；失败（含词被拒/掉线）→ dropMsg 撤回 + 吐司。
  //  senderId 两条口径（实测踩坑）：描述走 ucPostMemberChat（senderId=座位行 id），
  //  聊天走 /api/online/messages（senderId=账号 userId）——去重按 senderId 匹配，两条路分开顶
  const pushOptimistic = (content: string, senderId: string): string => {
    const id = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    useOnline.getState().appendMsg({
      id, convType: 'game', convKey, senderId, senderKind: 'user',
      senderName: myMember ? resolveMember(myMember).name : '我', senderAvatar: '', kind: 'text',
      content, payload: {}, recalled: false, createdAt: new Date().toISOString(),
    } as OnlineMsg);
    return id;
  };

  const submitInput = (passed = false): void => {
    const text = input.trim();
    if (busy) return;
    if (myTurn) {
      if (!myMember || !speaker) return;
      if (!passed && !text) return;
      setInput('');
      setBusy(true);
      // 过（passed）走系统播报不占聊天位；正常描述先乐观上屏（座位行 id 口径），
      // 被拒再撤
      const optId = passed ? null : pushOptimistic(text, myMember.id);
      void act(() => onlineApi.gameUcDescribe(room.id, myMember.id, text, passed))
        .then((r) => { if (!r && optId) useOnline.getState().dropMsg(convKey, optId); setBusy(false); });
      return;
    }
    if (!text || !myMember || iAmOut) return;
    setInput('');
    const optId = pushOptimistic(text, myUserId);
    void onlineApi.gameChatSend(room.id, 'text', text)
      .then((r) => { useOnline.getState().appendMsg(r.message); })
      .catch((e: Error) => { useOnline.getState().dropMsg(convKey, optId); onToast(e.message); });
  };

  const castVote = (targetId: string): void => {
    if (!canVote || busy || !myMember) return;
    setBusy(true);
    setVoteSheet(false);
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

  /** v4.9.73 机主令「讨论可以跳过直接投票」：discuss 阶段随时点（服务端 force 免计时
   *  收口进 vote；谁都能点） */
  const skipDiscuss = (): void => {
    if (busy) return;
    setBusy(true);
    void act(() => onlineApi.gameUcTimeup(room.id, true)).then(() => setBusy(false));
  };

  // ---------- 渲染 ----------
  const phaseTitle = phase === 'deal' ? '发词' : phase === 'describe' ? '描述' : phase === 'discuss' ? '讨论' : phase === 'vote' ? '投票' : phase === 'reveal' ? '揭晓' : '终局';
  const voteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const to of Object.values(uc?.votes ?? {})) {
      if (!to) continue;
      counts.set(to, (counts.get(to) ?? 0) + 1);
    }
    return counts;
  }, [uc?.votes]);
  const myRoleLabel = uc?.myRole === 'undercover' ? '卧底' : uc?.myRole === 'blank' ? '白板' : '平民';
  const myWord = uc?.wordForMe ?? '';
  // 聊天流（描述/讨论/系统播报全在这——v4.9.71 机主令「下面显示聊天记录」）
  const chatMsgs = msgs.slice(-80);

  return (
    <div className="flex h-full flex-col">
      {/* 顶栏：退出 + 阶段计时胶囊（v4.9.74 机主令「标签谁是卧底·第2轮把第一轮第二轮
          删除，只显示谁是卧底」） */}
      <IOSNavBar
        title="谁是卧底"
        large={false}
        transparent
        left={<button type="button" onClick={() => void leave()} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-semibold text-[#3b4046] dark:text-[#d7dbdf]"><LogOut className="h-3.5 w-3.5" />退出房间</button>}
        right={(
          <span className="rounded-full bg-[#ffd23f] px-2 py-1 text-[10.5px] font-bold text-[#22303c] ring-1 ring-[#1d2b38]/70">{phaseTitle}{!over ? ` ${leftSec}s` : ''}</span>
        )}
      />

      {/* 顶部头像条（v4.9.71 机主令「上面显示头像」）：终局每人头顶亮词 · 投票=点头像+票数。
          v4.9.73 机主令「头像右下角不要有任何图标提示」：麦克风/面具/我投的徽全退役
          ——轮到谁看阶段提示行、出局看头像灰度+名字划线、我投谁看黄底高亮 */}
      <div className="thin-scrollbar flex shrink-0 items-start gap-2 overflow-x-auto px-3 pt-1.5">
        {members.map((m) => {
          const r = resolveMember(m);
          const out = isOut(m.id);
          const myWordShown = over ? uc?.allWords?.[m.id] : undefined;
          const votable = canVote && m.id !== myMember?.id && !out;
          const votes = voteCounts.get(m.id) ?? 0;
          const role = uc?.allRoles?.[m.id];
          return (
            <button
              key={m.id}
              type="button"
              disabled={!votable || busy}
              onClick={() => votable && castVote(m.id)}
              className={`flex w-[58px] shrink-0 flex-col items-center gap-[3px] rounded-2xl py-1 transition-transform ${votable ? 'active:scale-95' : ''} ${myVote === m.id ? 'bg-[#ffd23f]/40 ring-2 ring-[#1d2b38]/80' : ''}`}
            >
              {/* 终局头顶亮词（白板=「白板」） */}
              <span className={`h-[18px] truncate rounded-full px-1.5 text-[9px] font-bold leading-[18px] ${over ? (role === 'undercover' ? 'bg-[#e5484d]/15 text-[#c23c3c]' : 'bg-[#f2f3f5] text-[#5b6b78]') : 'opacity-0'}`}>
                {over ? (myWordShown ? myWordShown : role === 'blank' ? '白板' : '—') : '.'}
              </span>
              <span
                className={`relative transition-all duration-300 ${out ? 'opacity-55 grayscale' : ''} ${phase === 'describe' && speaker && m.id === speaker.id ? 'rounded-full ring-[3px] ring-[#ffd23f] drop-shadow-[0_0_10px_rgba(255,210,63,0.65)]' : ''}`}
                style={phase === 'describe' && speaker && m.id === speaker.id ? { animation: 'ucPulse 1.1s ease-in-out infinite' } : undefined}
              >
                <AvatarImg src={r.avatar} name={r.name} size={44} shape="circle" noText={r.noText} />
                {phase === 'vote' && !out && votes > 0 && (
                  <span className="absolute -top-1 -right-1 grid h-[17px] min-w-[17px] place-items-center rounded-full bg-[#e5484d] px-1 text-[9.5px] font-black tabular-nums text-white ring-2 ring-white">{votes}</span>
                )}
              </span>
              <span className={`w-full truncate text-center text-[10px] font-bold ${out ? 'text-[#8a9097] line-through' : INK}`}>{r.name}</span>
            </button>
          );
        })}
      </div>

      {/* 我的词胶囊行（v4.9.71：黄虚线卡 + 身份徽 + 阶段计时挨着词——图 2 语言） */}
      {!over && uc?.wordForMe !== null && uc?.wordForMe !== undefined && (
        <div className="mx-3 flex shrink-0 items-center gap-1.5 pt-1.5">
          <span className={`flex min-w-0 flex-1 items-center gap-1.5 truncate px-3.5 py-1.5 text-[14px] font-black ${INK} ${DASH_CARD}`}>
            <VenetianMask className="h-4 w-4 shrink-0 text-[#22303c]/70" />
            <span className="truncate">{myRoleLabel === '白板' ? '你是白板——没发到词，糊弄过去' : `你的词：${myWord}`}</span>
            <span className={`shrink-0 rounded-full px-1.5 py-[1px] text-[10px] font-bold ${uc.myRole === 'undercover' ? 'bg-[#e5484d]/12 text-[#c23c3c]' : uc.myRole === 'blank' ? 'bg-[#3a4a56]/10 text-[#4b5b66]' : 'bg-[#ffd23f] text-[#22303c]'}`}>
              {myRoleLabel}
            </span>
          </span>
          <span className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[13px] font-black tabular-nums ${leftSec <= 10 ? 'border-2 border-[#1d2b38] bg-[#ff6b6b] text-white' : INK_BTN}`}>
            <Timer className="h-3.5 w-3.5" />{leftSec}s
          </span>
        </div>
      )}

      {/* 阶段提示胶囊（v4.9.73 机主令「讨论可以跳过直接投票」：discuss 阶段右侧挂
          「跳过·直接投票」白卡通按钮，点了服务端免计时收口进 vote） */}
      {!over && (
        <div className="mx-3 mt-1 flex shrink-0 items-center gap-1.5">
          <span className={`flex min-w-0 flex-1 items-center gap-1.5 truncate rounded-full px-3 py-1 text-[11.5px] font-semibold ${INK} ${GLASS}`}>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ffd23f]" style={{ animation: 'ucPulse 1s ease-in-out infinite' }} />
            {phase === 'deal' && '词已发到手上，马上开始轮流描述…'}
            {phase === 'describe' && (myTurn ? '轮到你了——一句话描述（别说出词本身）' : speaker ? `轮到 ${resolveMember(speaker).name} 描述…` : '描述中…')}
            {phase === 'discuss' && '自由讨论 150 秒——互相试探/指控/辩解（也可以聊天）'}
            {phase === 'vote' && (myVote ? `你已投给 ${nameOf(myVote)} · 等大家投完` : iAmOut ? '大家投票中…（你已出局，观战中）' : '投票揪卧底——点弹窗里的头像投出去（不能投自己）')}
            {phase === 'reveal' && '出局揭晓，马上开下一轮…'}
          </span>
          {phase === 'discuss' && !iAmOut && (
            <button type="button" onClick={skipDiscuss} disabled={busy} className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-bold disabled:opacity-50 ${CARTOON_SOFT}`}>
              <SkipForward className="h-3 w-3" />跳过 · 直接投票
            </button>
          )}
          {phase === 'vote' && canVote && !voteSheet && (
            <button type="button" onClick={() => setVoteSheet(true)} disabled={busy} className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-bold disabled:opacity-50 ${CARTOON_SOFT}`}>
              <Vote className="h-3 w-3" />去投票
            </button>
          )}
        </div>
      )}

      {/* 主区：全量聊天流（描述/讨论/系统播报全在这——机主令「下面显示聊天记录」） */}
      <div className="thin-scrollbar relative mx-3 mb-1 mt-1.5 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto rounded-[22px] border-2 border-[#1d2b38]/50 bg-white/85 px-2.5 py-2 dark:bg-[#16191c]/85">
        {chatMsgs.length === 0 && (
          <span className={`py-3 text-center text-[11.5px] ${INK_SOFT}`}>
            {phase === 'deal' ? '词已发到手上——描述、讨论、谁投了谁都会显示在这里' : '描述 · 讨论 · 播报都在这里'}
          </span>
        )}
        {chatMsgs.map((m) => {
          const isMine = (m.senderKind === 'user' && m.senderId === myUserId) || (!!myMember && m.senderId === myMember.id);
          if (m.kind === 'system') {
            // 图 2 的系统条：灰胶囊 + 绿点
            return (
              <span key={m.id} className="mx-auto flex max-w-[94%] items-center gap-1.5 rounded-full bg-[#eef1f3] px-3 py-[5px] text-center text-[11px] font-medium text-[#44535e] dark:bg-white/10 dark:text-[#c2c7cc]">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#2ed9b0]" />
                {m.content}
              </span>
            );
          }
          const member = m.senderKind === 'user'
            ? members.find((x) => x.kind === 'user' && (x.userId === m.senderId || x.id === m.senderId))
            : members.find((x) => x.id === m.senderId);
          const name = member ? resolveMember(member).name : m.senderName;
          // v4.9.73 机主令「聊天名字头像美化+位置调整+加上'：'」：名字行（名字：）在气泡上方，气泡只装内容；
          // v4.9.126 机主令「全部游戏信息历史记录我的信息在左面，别人的在右面」：我的黄泡靠左带头像，别人=头像靠右
          return (
            <div key={m.id} className={`flex w-full items-start gap-2 ${isMine ? 'justify-start' : 'justify-end'}`} data-testid={isMine ? 'uc-chat-mine-row' : 'uc-chat-other-row'}>
              {isMine && <AvatarImg src={member ? resolveMember(member).avatar : undefined} name={name} size={32} shape="circle" noText={member ? !resolveMember(member).avatar : true} />}
              <div className={`flex min-w-0 max-w-[78%] flex-col ${isMine ? 'items-start' : 'items-end'}`}>
                {!isMine && (
                  <span className="mb-[2px] max-w-full truncate pr-0.5 text-[10px] font-bold text-[#8a97a3] dark:text-[#a8adb2]">{name}</span>
                )}
                <span className={`rounded-2xl px-3 py-1.5 text-[12.5px] leading-snug ${isMine
                  ? 'rounded-bl-sm border-2 border-[#1d2b38]/60 bg-[#ffd23f] font-semibold text-[#22303c]'
                  : 'rounded-br-sm border-2 border-[#1d2b38]/15 bg-white text-[#33424d] shadow-sm dark:bg-white/10 dark:text-[#d7dde2]'}`}>
                  {m.content}
                </span>
              </div>
              {!isMine && <AvatarImg src={member ? resolveMember(member).avatar : undefined} name={name} size={32} shape="circle" noText={member ? !resolveMember(member).avatar : true} />}
            </div>
          );
        })}

        {/* reveal 出局揭晓小卡（浮在聊天流尾部） */}
        {phase === 'reveal' && (
          <div className="relative mx-auto mt-2 w-full max-w-[300px] shrink-0 overflow-hidden rounded-3xl border-2 border-[#1d2b38] bg-white p-4 pt-6 text-center shadow-[0_4px_0_rgba(29,43,56,0.85)] dark:bg-[#1a1d20]" style={{ animation: 'ucPopIn .2s ease-out both' }}>
            {uc?.revealOutRowId ? (
              <>
                {/* v4.9.92 美化：揭晓身份横幅——最戏剧的时刻给足仪式感 */}
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 top-0 flex h-[22px] items-center justify-center gap-1 rounded-t-[calc(1.5rem-2px)] text-[10.5px] font-black tracking-widest text-white ${uc.revealIsUndercover ? 'bg-gradient-to-r from-[#ff8f8f] to-[#ff5d5d]' : 'bg-gradient-to-r from-[#8fd8c8] to-[#4db6a2]'}`}
                >
                  {uc.revealIsUndercover ? '卧 底 现 行 ！' : '冤 案 · 继 续 找'}
                </span>
                <p className={`mt-4 text-[11.5px] font-semibold ${INK_SOFT}`}>第 {round} 轮投票结果</p>
                <div className="mt-1.5 flex items-center justify-center gap-2">
                  <AvatarImg src={(() => { const mm = members.find((x) => x.id === uc.revealOutRowId); return mm ? resolveMember(mm).avatar : undefined; })()} name={nameOf(uc.revealOutRowId)} size={40} shape="circle" />
                  <span className={`text-[15px] font-black ${INK}`}>{nameOf(uc.revealOutRowId)} 出局</span>
                </div>
                <p className={`mt-1.5 text-[14px] font-black ${uc.revealIsUndercover ? 'text-[#c23c3c]' : INK}`}>
                  —— TA {uc.revealIsUndercover ? '是 卧底！' : '不是卧底'}
                </p>
              </>
            ) : (
              <>
                <Vote className="mx-auto h-8 w-8 text-[#8a9097]" />
                <p className={`mt-1 text-[13.5px] font-black ${INK}`}>平票（或都弃票）</p>
                <p className={`text-[11.5px] font-semibold ${INK_SOFT}`}>本轮无人出局</p>
              </>
            )}
            <button type="button" onClick={nextRound} disabled={busy} className={`mt-3 flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-[14px] font-bold disabled:opacity-50 ${INK_BTN}`}>
              <Play className="h-4 w-4" /> {uc?.revealIsUndercover ? '看结算' : '下一轮'}（{leftSec}s 自动）
            </button>
          </div>
        )}

        {/* over 终局卡：胜负 + 词对全貌 + 全员身份/词/得分变化 + 再来一局 */}
        {over && (
          <div className="mt-2 flex w-full shrink-0 flex-col items-center gap-2.5 rounded-3xl border-2 border-[#1d2b38] bg-white p-4 shadow-[0_4px_0_rgba(29,43,56,0.85)] dark:bg-[#1a1d20]" style={{ animation: 'ucPopIn .2s ease-out both' }}>
            <div className={`flex items-center gap-2 rounded-full px-4 py-1.5 text-[14px] font-black shadow-[0_3px_0_rgba(29,43,56,0.9)] ${uc?.winner === 'undercover' ? 'border-2 border-[#1d2b38] bg-gradient-to-b from-[#ff8f8f] to-[#ff5d5d] text-white' : INK_BTN}`}>
              <VenetianMask className="h-4.5 w-4.5" /> {uc?.winner === 'undercover' ? '卧底阵营获胜！' : '平民阵营获胜！'}
            </div>
            {uc?.pairWords && (
              <div className={`flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12.5px] font-bold ${GLASS_SOFT} ${INK}`}>
                平民词「{uc.pairWords.a}」· 卧底词「{uc.pairWords.b}」
              </div>
            )}
            {/* v4.9.76 关掉真相大白弹窗后可从这里重开 */}
            <button type="button" onClick={() => setTruthSheet(true)} className={`flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold ${CARTOON_SOFT}`}>
              <VenetianMask className="h-3.5 w-3.5" />真相大白
            </button>
            <div className="flex w-full flex-col gap-1">
              {members.map((m) => {
                const r = resolveMember(m);
                const role = uc?.allRoles?.[m.id];
                const word = uc?.allWords?.[m.id] ?? '';
                const delta = deltas[m.id] ?? 0;
                return (
                  <div key={m.id} className={`flex items-center gap-2 rounded-2xl border-l-4 px-2.5 py-1.5 ${GLASS_SOFT} ${role === 'undercover' ? 'border-l-[#e5484d]' : role === 'blank' ? 'border-l-[#8a97a3]' : 'border-l-[#ffd23f]'}`}>
                    <AvatarImg src={r.avatar} name={r.name} size={32} shape="circle" noText={r.noText} />
                    <div className="min-w-0 flex-1">
                      <div className={`flex items-center gap-1 truncate text-[11.5px] font-bold ${INK}`}>
                        <span className="truncate">{r.name}</span>
                        {isOut(m.id) && <span className="shrink-0 rounded-full bg-[#8a9097]/20 px-1 py-[1px] text-[8.5px] font-bold text-[#6d7379] dark:text-[#9aa0a6]">出局</span>}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className={`rounded-full px-1.5 py-[1px] text-[9px] font-bold ${role === 'undercover' ? 'bg-[#e5484d]/12 text-[#c23c3c]' : role === 'blank' ? 'bg-[#3a4a56]/10 text-[#4b5b66] dark:text-[#a8b2ba]' : 'bg-[#ffd23f]/50 text-[#22303c]'}`}>
                          {role === 'undercover' ? '卧底' : role === 'blank' ? '白板' : '平民'}
                        </span>
                        <span className="truncate text-[10px] font-bold text-[#5b6b78] dark:text-[#a8adb2]">{role === 'blank' || !word ? '没发词' : `词「${word}」`}</span>
                        <span className="text-[10px] font-bold tabular-nums text-[#5b6b78] dark:text-[#a8adb2]">{m.score}分</span>
                        {delta > 0 && <span className="text-[10px] font-black text-[#0d9488]">+{delta}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex w-full flex-col gap-2">
              <button type="button" onClick={restart} disabled={busy || members.length < 3} className={`flex items-center justify-center gap-2 rounded-full py-2.5 text-[14.5px] font-bold disabled:opacity-50 ${INK_BTN}`}>
                {busy ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <RotateCcw className="h-4.5 w-4.5" />} 再来一局
              </button>
              <button type="button" onClick={() => void leave()} className={`flex items-center justify-center gap-2 rounded-full py-2 text-[13px] font-bold disabled:opacity-50 ${CARTOON_SOFT}`}>
                <LogOut className="h-4 w-4" /> 退出房间
              </button>
            </div>
          </div>
        )}
      </div>

      {/* v4.9.74 机主令「投票要出现一个弹窗，上面显示名字头像」：进入投票自动弹出，
          弹窗里点头像投出去；关掉后从「去投票」按钮重新打开 */}
      {voteSheet && canVote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a1d20]/45 px-5 backdrop-blur-[2px]" onClick={() => setVoteSheet(false)}>
          <div
            className="relative w-full max-w-[330px] overflow-hidden rounded-3xl border-2 border-[#1d2b38] bg-white p-4 pt-[18px] shadow-[0_4px_0_rgba(29,43,56,0.85)] dark:bg-[#1a1d20]"
            onClick={(e) => e.stopPropagation()}
            style={{ animation: 'ucPopIn .18s ease-out both' }}
          >
            {/* v4.9.92 美化：夜幕悬疑头条（呼应首页 hero 的夜幕横幅；投票/真相两弹窗共用） */}
            <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[6px]" style={{ background: 'linear-gradient(90deg,#28324f,#31305e,#4a2f5e)' }} />
            <div className="mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[15px] font-black">
                <Vote className="h-4 w-4 text-[#c23c3c]" />
                <span className={INK}>投出你的一票</span>
              </span>
              <button type="button" aria-label="关闭投票弹窗" onClick={() => setVoteSheet(false)} className="rounded-full bg-black/5 p-1.5 dark:bg-white/10"><X className="h-4 w-4 text-[#5b6b78]" /></button>
            </div>
            <p className={`mb-3 text-[11px] font-semibold ${INK_SOFT}`}>点 TA 的头像投出去（不能投自己）——得票最多的出局，平票无人出局</p>
            <div className="mb-3 flex items-center justify-center gap-2" aria-label="投票进度">
              <span className="h-1.5 w-1.5 rounded-full bg-[#e5484d]" style={{ animation: 'ucPulse 1s ease-in-out infinite' }} />
              <span className={`text-[11px] font-bold ${INK}`}>已投 {[...voteCounts.values()].reduce((a: number, b: number) => a + b, 0)} / {alive.filter((m) => m.id !== myMember?.id).length} 票</span>
            </div>
            <div className="flex flex-wrap justify-center gap-2.5">
              {alive.filter((m) => m.id !== myMember?.id).map((m) => {
                const r = resolveMember(m);
                const votes = voteCounts.get(m.id) ?? 0;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={busy}
                    onClick={() => castVote(m.id)}
                    className="flex w-[74px] flex-col items-center gap-1 rounded-2xl px-1 py-2 transition-transform active:scale-95 disabled:opacity-50"
                  >
                    <span className="relative">
                      <AvatarImg src={r.avatar} name={r.name} size={56} shape="circle" noText={r.noText} />
                      {votes > 0 && (
                        <span className="absolute -top-1 -right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#e5484d] px-1 text-[9.5px] font-black tabular-nums text-white ring-2 ring-white">{votes}</span>
                      )}
                    </span>
                    <span className={`w-full truncate text-center text-[11.5px] font-bold ${INK}`}>{r.name}</span>
                  </button>
                );
              })}
            </div>
            <p className={`mt-3 text-center text-[10.5px] font-semibold ${INK_SOFT}`}>
              {leftSec}s 后没投算弃票 · 你投谁全员都能看见
            </p>
          </div>
        </div>
      )}

      {/* v4.9.76 终局「真相大白」弹窗：一进 over 自动弹（关掉从终局卡「真相大白」按钮重开）——
          胜负大字 + 卧底是谁（头像+TA的词）+ 白板揭示 + 我的身份与得分 + 再来一局/退出 */}
      {truthSheet && over && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a1d20]/50 px-5 backdrop-blur-[2px]" onClick={() => setTruthSheet(false)}>
          <div
            className="relative w-full max-w-[330px] overflow-hidden rounded-3xl border-2 border-[#1d2b38] bg-white p-4 pt-[18px] shadow-[0_4px_0_rgba(29,43,56,0.85)] dark:bg-[#1a1d20]"
            onClick={(e) => e.stopPropagation()}
            style={{ animation: 'ucPopIn .18s ease-out both' }}
          >
            {/* v4.9.92 美化：夜幕悬疑头条（呼应首页 hero 的夜幕横幅；投票/真相两弹窗共用） */}
            <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[6px]" style={{ background: 'linear-gradient(90deg,#28324f,#31305e,#4a2f5e)' }} />
            <div className="mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[15px] font-black">
                <VenetianMask className="h-4 w-4 text-[#c23c3c]" />
                <span className={INK}>真相大白</span>
              </span>
              <button type="button" aria-label="关闭真相大白弹窗" onClick={() => setTruthSheet(false)} className="rounded-full bg-black/5 p-1.5 dark:bg-white/10"><X className="h-4 w-4 text-[#5b6b78]" /></button>
            </div>
            {/* 胜负大字 */}
            <div className={`flex w-full items-center justify-center gap-2 rounded-full py-2 text-[15px] font-black shadow-[0_3px_0_rgba(29,43,56,0.9)] ${uc?.winner === 'undercover' ? 'border-2 border-[#1d2b38] bg-gradient-to-b from-[#ff8f8f] to-[#ff5d5d] text-white' : INK_BTN}`}>
              <Crown className="h-4.5 w-4.5" />
              {uc?.winner === 'undercover' ? '卧底逃出生天！' : '卧底被揪出来啦！'}
            </div>
            {/* 卧底是谁（可能多个） */}
            <p className={`mt-3 text-[10.5px] font-bold ${INK_SOFT}`}>本局卧底</p>
            <div className="mt-1.5 flex flex-wrap justify-center gap-2.5">
              {members.filter((m) => uc?.allRoles?.[m.id] === 'undercover').map((m) => {
                const r = resolveMember(m);
                return (
                  <div key={m.id} className="flex w-[86px] flex-col items-center gap-1">
                    <span className="relative">
                      <AvatarImg src={r.avatar} name={r.name} size={54} shape="circle" noText={r.noText} />
                      <span className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#e5484d] px-1.5 py-[1px] text-[8.5px] font-black text-white ring-2 ring-white">卧底</span>
                    </span>
                    <span className={`w-full truncate text-center text-[11px] font-bold ${INK}`}>{r.name}</span>
                    <span className="text-[9.5px] font-bold text-[#c23c3c]">{uc?.pairWords?.b ? `「${uc.pairWords.b}」` : ''}</span>
                  </div>
                );
              })}
            </div>
            {/* 白板揭示（有白板才有） */}
            {members.some((m) => uc?.allRoles?.[m.id] === 'blank') && (
              <>
                <p className={`mt-2.5 text-[10.5px] font-bold ${INK_SOFT}`}>白板（没拿到词全靠装）</p>
                <div className="mt-1.5 flex flex-wrap justify-center gap-2.5">
                  {members.filter((m) => uc?.allRoles?.[m.id] === 'blank').map((m) => {
                    const r = resolveMember(m);
                    const survived = !isOut(m.id);
                    return (
                      <div key={m.id} className="flex w-[86px] flex-col items-center gap-1">
                        <span className="relative">
                          <AvatarImg src={r.avatar} name={r.name} size={44} shape="circle" noText={r.noText} />
                          <span className={`absolute -bottom-0.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-1.5 py-[1px] text-[8.5px] font-black ring-2 ring-white ${survived ? 'bg-[#3a4a56] text-white' : 'bg-[#8a9097] text-white'}`}>{survived ? '装到终局' : '出局'}</span>
                        </span>
                        <span className={`w-full truncate text-center text-[11px] font-bold ${INK}`}>{r.name}</span>
                        {survived && <span className="text-[9.5px] font-black text-[#0d9488]">+6</span>}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
            {/* 词对 + 我的身份 */}
            {uc?.pairWords && (
              <div className={`mt-3 flex items-center justify-center gap-2 rounded-full px-3 py-1.5 text-[11.5px] font-bold ${GLASS_SOFT} ${INK}`}>
                平民词「{uc.pairWords.a}」· 卧底词「{uc.pairWords.b}」
              </div>
            )}
            {myMember && uc?.allRoles?.[myMember.id] && (
              <div className={`mt-2 flex items-center justify-center gap-1.5 text-[12px] font-bold ${INK_SOFT}`}>
                我是
                <span className={`rounded-full px-1.5 py-[1px] text-[9.5px] font-black ${uc.allRoles[myMember.id] === 'undercover' ? 'bg-[#e5484d]/12 text-[#c23c3c]' : uc.allRoles[myMember.id] === 'blank' ? 'bg-[#3a4a56]/10 text-[#4b5b66] dark:text-[#a8b2ba]' : 'bg-[#ffd23f]/50 text-[#22303c]'}`}>
                  {uc.allRoles[myMember.id] === 'undercover' ? '卧底' : uc.allRoles[myMember.id] === 'blank' ? '白板' : '平民'}
                </span>
                <span className={`font-black tabular-nums ${deltas[myMember.id] ? 'text-[#0d9488]' : ''}`}>
                  {deltas[myMember.id] ? `本局 +${deltas[myMember.id]}` : '本局 +0'}
                </span>
              </div>
            )}
            {/* 按钮行 */}
            <div className="mt-3.5 flex w-full gap-2">
              <button type="button" onClick={restart} disabled={busy || members.length < 3} className={`flex flex-1 items-center justify-center gap-1.5 rounded-full py-2.5 text-[13.5px] font-bold disabled:opacity-50 ${INK_BTN}`}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} 再来一局
              </button>
              <button type="button" onClick={() => { setTruthSheet(false); }} className={`flex items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-[13.5px] font-bold ${CARTOON_SOFT}`}>
                看详情
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 底部输入框（随阶段切换）：轮到我=描述（+过） · 出局=观战禁言 · 其余=聊天/讨论 */}
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-3 pt-1.5">
        <div className={`flex h-10 min-w-0 flex-1 items-center rounded-full border-2 px-3.5 ${myTurn ? 'border-[#1d2b38] bg-[#ffd23f]/50' : iAmOut && !over ? 'border-[#1d2b38]/30 bg-[#e8ebee] dark:bg-white/8' : 'border-[#1d2b38]/75 bg-white/95 dark:bg-white/12'}`}>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submitInput(); }}
            disabled={(iAmOut && !over) || (room.status === 'ended' && !over)}
            maxLength={40}
            placeholder={myTurn
              ? '一句话描述你的词（别把词说出去）…'
              : iAmOut && !over
                ? '已出局 · 观战中（本局结束后可再来一局）'
                : phase === 'describe'
                  ? `等 ${speaker ? resolveMember(speaker).name : ''} 描述…可以先聊天`
                  : phase === 'discuss'
                    ? '讨论/聊天…（质问、辩解、演戏都行，别暴露词）'
                    : phase === 'vote'
                      ? (myVote ? '你已投票，等结果…（可以聊天）' : '点上面的头像投票 · 也可以聊天')
                      : '房间聊天…'}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[#22303c] outline-none placeholder:text-[#5b6b78]/70 disabled:opacity-60 dark:text-[#e8eaec] dark:placeholder:text-[#a8adb2]/70"
          />
        </div>
        {myTurn && (
          <button type="button" aria-label="这轮过" onClick={() => submitInput(true)} disabled={busy} className={`flex h-10 shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-bold disabled:opacity-50 ${CARTOON_SOFT}`}>
            <SkipForward className="h-3.5 w-3.5" />过
          </button>
        )}
        <button
          type="button"
          aria-label={myTurn ? '发送描述' : '发送聊天'}
          onClick={() => submitInput()}
          disabled={busy || !input.trim() || (iAmOut && !over)}
          className={`grid h-10 w-11 shrink-0 place-items-center rounded-full disabled:opacity-50 ${INK_BTN}`}
        >
          <Send className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
