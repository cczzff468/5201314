/**
 * 联机状态中心（zustand）+ 实时同步引擎：
 * - start()：SSE 定向长连接（消息/申请/AI 任务/一起听即时推）+ 自适应轮询兜底
 *   （SSE 在线 12s / 断线 3.5s 快轮询，掉线自动追平 + 重连立即补拉——v142）；
 * - 消息缓存按 convKey 分区（打开会话页时再补拉历史）；
 * - 未读计数 + 全局弹层事件（好友申请 / 一起听邀请，挂在 PhoneShell 的 OnlineGlobalLayer 消费）；
 * - AI 回合与一起听同步处理器由各自模块注册（避免循环依赖），store 只派发；
 * - v138：会话设置（置顶/免打扰）+ 发送失败重试队列（SSE 重连自动补发）。
 */
import { create } from 'zustand';
import { onlineApi, setListenInviteSink } from './api';
import type {
  OnlineFriendInfo, OnlineFriendRequest, OnlineGroupInfo, OnlineListenRoom,
  OnlineMsg, OnlineProfileInfo, OnlineWalletInfo, OnlineConvSettings, OnlineCallInfo,
} from './types';
import { directKey, groupKey, platformAvatar, platformName } from './types';
// v146 联机好友本地备注（微信/QQ 各一槽位）：convTitle/会话列表/资料页展示用
import { onlineDisplayName } from './remarks';
import { GAME_KIND_META } from '@/lib/games/game-kinds';
import { dispatchOnlineCallEvent, useOnlineCall, setCallFriendNameResolver } from './call';
// v141 群语音通话：SSE 'gcall' 事件 → mesh 引擎（invite/state/ended/signal）
import { dispatchGCallEvent } from './gcall';
import { playNotifySound } from '@/lib/ios/notify-sound';
// v144 联机弹窗统一灵动岛（机主令「联机灵动岛弹窗使用 AI 联系人弹窗 UI」）：
// 好友申请/一起听/群邀请/新消息/被@ 从灵动岛原位形变弹出，不再用自制白卡横幅
import { pushOnlineIslandCard } from '@/lib/ios/island-notify';
import { useUI } from '@/lib/ios/store';
// v4.9.37 一起听房间消息通知点击 → 跳音乐 App 播放器（一起听聊天界面）
import { useMusic } from '@/lib/ios/music-store';
import { navigateToOnlineConv } from '@/lib/online/nav';
// v4.9.44 联机游戏房间（跳一跳/斗地主）类型
import type { GameRoomView } from '@/lib/online/types';
import { gameKindName, isGameKindId } from '@/lib/games/game-kinds';
// v141 息屏/后台通知：页面不可见时新消息弹真系统通知（SW/原生壳/Notification 三通道自适应）
import { notifyIfHidden } from '@/lib/ios/local-notify';

export interface OnlinePopup {
  id: number;
  kind: 'friend-request' | 'listen-invite' | 'friend-accepted' | 'listen-ended' | 'group-invite'
    /** v138：新消息横幅（点击直达会话）；mention=群@强提醒 */
    | 'new-msg' | 'mention'
    /** v4.9.44：游戏邀请/匹配成局（点击进游戏 App） */
    | 'game-invite' | 'game-matched';
  title: string;
  body: string;
  avatar?: string;
  data?: Record<string, unknown>;
}

/** v138 发送失败队列项（弱网先落本地，SSE 重连/手动点击自动补发） */
export interface FailedSend {
  localId: string;
  convKey: string;
  convType: 'direct' | 'group' | 'listen';
  /** direct=对方id / group=群id / listen=房间id */
  targetId: string;
  kind: string;
  content: string;
  payload: Record<string, unknown>;
  at: number;
  /** 上次报错文案（气泡重试行展示） */
  error: string;
}

interface OnlineState {
  ready: boolean;
  started: boolean;
  me: OnlineProfileInfo | null;
  friends: OnlineFriendInfo[];
  requests: OnlineFriendRequest[];
  groups: OnlineGroupInfo[];
  msgs: Record<string, OnlineMsg[]>;
  unread: Record<string, number>;
  listenRoom: OnlineListenRoom | null;
  /** v4.9.44 游戏房间（跳一跳/斗地主；个性化视图） */
  gameRoom: GameRoomView | null;
  /** v4.9.44 收到的游戏邀请（点击接受）；v4.9.66 扩四款（game-kinds） */
  gameInvite: { roomId: string; gameKind: 'jumpjump' | 'ddz' | 'gomoku' | 'drawguess'; from: { userId: string; nickname: string; avatar: string } } | null;
  wallet: OnlineWalletInfo | null;
  cursor: string;
  popups: OnlinePopup[];
  /** 会话展示名/头像缓存（convKey → {name, avatar, kind}），列表页用 */
  /** SSE 在线态（连接健康） */
  connected: boolean;
  /** v142 断线提示：SSE 首次掉线毫秒时间戳（重连成功清 null；黄条 4s 宽限防闪现） */
  offlineAt: number | null;
  /** v134 输入中（瞬时）：convKey → 对端最近一次输入事件毫秒时间戳（4s 内视为在输入） */
  typing: Record<string, { name: string; at: number }>;
  /** v134 已读回执（持久）：我的单聊 convKey → 对端已读毫秒时间戳 */
  peerReadAt: Record<string, number>;
  /** v146 我的已读位（sync 下发）：convKey → 我已读到的时间戳——刷新后据此重算未读 */
  myReads: Record<string, number>;
  /** v138 会话设置（置顶/免打扰；sync 返回 + 本地修改即时合并） */
  convSettings: Record<string, OnlineConvSettings>;
  /** v138 发送失败队列（convKey → 待补发消息） */
  failedSends: Record<string, FailedSend[]>;
  /** v140 联机朋友圈版本号：SSE 'moment' 事件（好友发动态/点赞/评论）与本地联机动态操作时自增，
   *  朋友圈统一流（useOnlineMoments）订阅它重新拉流——微信朋友圈/QQ空间同一 UI 混排实时刷新 */
  momentsTick: number;

  start: () => void;
  stop: () => void;
  refreshAll: () => Promise<void>;
  refreshWallet: () => Promise<void>;
  loadHistory: (convKey: string, force?: boolean) => Promise<void>;
  loadMoreHistory: (convKey: string) => Promise<boolean>;
  appendMsg: (m: OnlineMsg) => void;
  mergeMessages: (list: OnlineMsg[], fromSync?: boolean, wasReady?: boolean) => void;
  /** v4.9.74 游戏乐观回显退役：发送失败时把刚顶上去的 opt- 消息撤下来 */
  dropMsg: (convKey: string, id: string) => void;
  markRead: (convKey: string) => void;
  clearPopup: (id: number) => void;
  /** v4.9.44 游戏房间状态注入（SSE/轮询/App 本地直更） */
  setGameRoom: (room: GameRoomView | null) => void;
  clearGameInvite: () => void;
  pushPopup: (p: Omit<OnlinePopup, 'id'>) => void;
  convTitle: (convKey: string) => { name: string; avatar: string; kind: 'direct' | 'group' | 'listen'; online?: boolean };
  friendById: (userId: string) => OnlineFriendInfo | undefined;
  openConvKey: string | null;
  setOpenConv: (key: string | null) => void;
  /** v138 置顶/免打扰（本地即时生效 + 服务端持久） */
  setConvSetting: (convKey: string, patch: Partial<OnlineConvSettings>) => Promise<void>;
  /** v138 失败队列：压入 / 重发 / 丢弃 */
  pushFailed: (item: Omit<FailedSend, 'localId' | 'at' | 'error'> & { error?: string }) => void;
  retryFailed: (convKey: string, localId?: string) => Promise<void>;
  dropFailed: (convKey: string, localId: string) => void;
}

// ---- 引擎单例（模块级，挂 globalThis 防 HMR 重复连接） ----
interface Engine {
  es: EventSource | null;
  pollTimer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  handledTasks: Set<string>;
  /** SSE 重连定时器（断线 CLOSED 后退避拉起） */
  retryTimer: ReturnType<typeof setTimeout> | null;
  /** 连续重连次数（退避上限 15s） */
  retries: number;
  /** v143 通话信令 seq 去重（轮询兑底重复帧不重放；上限 400 条防膨胀） */
  handledSignals: Set<number>;
}
const g = globalThis as unknown as { __onlineEngine?: Engine };
const engine: Engine = (g.__onlineEngine ??= { es: null, pollTimer: null, running: false, handledTasks: new Set(), retryTimer: null, retries: 0, handledSignals: new Set() });

type AiHandler = (task: { id: string; groupId: string }) => void;
type ListenStateHandler = (room: OnlineListenRoom) => void;
/** v136 批次五：朋友圈 AI 互动任务（发布者浏览器执行） */
type MomentTaskHandler = (task: { id: string; momentId: string }) => void;
const handlers = globalThis as unknown as {
  __onlineAiHandler?: AiHandler;
  __onlineListenHandler?: ListenStateHandler;
  __onlineMomentHandler?: MomentTaskHandler;
};
/** ai-runner 注册：收到 AI 回合任务时回调 */
export function setAiTaskHandler(fn: AiHandler | null): void {
  handlers.__onlineAiHandler = fn ?? undefined;
}
/** listen-sync 注册：一起听房间状态变化时回调 */
export function setListenStateHandler(fn: ListenStateHandler | null): void {
  handlers.__onlineListenHandler = fn ?? undefined;
}
/** v136 批次五：moment-ai 注册：收到朋友圈 AI 互动任务时回调 */
export function setMomentTaskHandler(fn: MomentTaskHandler | null): void {
  handlers.__onlineMomentHandler = fn ?? undefined;
}

let popupSeq = 1;

// v4.9.36 一起听邀请通知去重（SSE 'listen' invite 事件与消息合并兑底两条路都会触发；
// 同一房间 120s 内只弹一次灵动岛，不重复打扰）
const engineG = globalThis as unknown as { __listenInviteNotifiedAt?: Map<string, number> };
const listenInviteNotifiedAt: Map<string, number> = (engineG.__listenInviteNotifiedAt ??= new Map());

/** v4.9.36 一起听邀请通知（去重后推灵动岛）：SSE 直推与消息合并兜底共用。
 *  v4.9.40 邀请头像跟随（机主令「被邀请一起听歌的弹窗没有跟随头像」）：服务端快照为空时
 *  兜底用本地好友槽位链（platformAvatar 'music'：音乐槽→微信→QQ→信息→全局），快照滞后/
 *  对端槽位尚未同步到也能弹对头像；同时页面后台时补一条系统级邀请提醒（灵动岛在后台看不见）。 */
function notifyListenInviteOnce(
  roomId: string,
  from: { userId?: string; nickname: string; avatar?: string },
  songName?: string,
): void {
  if (!roomId) return;
  const last = listenInviteNotifiedAt.get(roomId) ?? 0;
  if (Date.now() - last < 120_000) return;
  listenInviteNotifiedAt.set(roomId, Date.now());
  if (listenInviteNotifiedAt.size > 60) {
    for (const [k, t] of [...listenInviteNotifiedAt]) {
      if (Date.now() - t > 300_000) listenInviteNotifiedAt.delete(k);
    }
  }
  // v4.9.40 头像兜底：邀请人快照没头像（对端槽位同步滞后/未同步）→ 本地好友槽位链实时取
  let avatar = from.avatar || '';
  if (!avatar && from.userId) {
    const f = useOnline.getState().friendById(from.userId);
    if (f) avatar = platformAvatar(f, 'music') || f.avatar || '';
  }
  const st = useOnline.getState();
  st.pushPopup({
    kind: 'listen-invite',
    title: '一起听邀请',
    body: `${from.nickname} 邀请你一起听${songName ? `《${songName}》` : '歌'}`,
    avatar: avatar || undefined,
    data: { roomId, from: { ...from, avatar, userId: from.userId ?? '' }, songName },
  });
  // v4.9.40 系统级提醒：页面后台（切窗口/最小化）时灵动岛卡看不见——补一条系统通知
  try {
    void notifyIfHidden('一起听邀请', `${from.nickname} 邀请你一起听${songName ? `《${songName}》` : '歌'}`, {
      tag: `listen-invite-${roomId}`,
      url: '/',
      ...(avatar ? { avatar } : {}),
    });
  } catch {
    /* 通知失败不影响邀请本体 */
  }
}

// ---------------- v146 未读重算 + 卡片状态补丁 ----------------

// v147 来电人展示名注册器（备注优先）：store 初始化时把好友查询器注入 call 模块
// （store→call 已有依赖边，反向查询走注册器避免循环依赖）
setCallFriendNameResolver((userId) => {
  const f = useOnline.getState().friendById(userId);
  return f ? onlineDisplayName(f, 'wx') : null;
});

// v4.9.36 一起听主叫立即认领房间（api.listenInvite 成功即写入 listenRoom——
// 会话列表立即出现「一起听中」、音乐 App 同步引擎即刻接管，不再等 12s sync/接受后回声）
setListenInviteSink((room) => {
  useOnline.setState({ listenRoom: room });
});

/** 卡片终态（不可回退到 pending/active）：接收方已收钱的证据 */
const CARD_TERMINAL = new Set(['opened', 'received', 'accepted', 'claimed', 'returned', 'rejected', 'refunded']);

/** 卡片消息状态是否已终局（claimedBy 亲属卡收下也算：status 恒 active，靠 payload 标记） */
function cardTerminalOf(p: Record<string, unknown> | undefined): boolean {
  if (!p) return false;
  if (CARD_TERMINAL.has(String(p.status ?? ''))) return true;
  return Boolean(p.claimedBy);
}

/** v146 未读重算：按我的已读位把「读过的历史消息」清出未读（刷新后角标复活的根因修复）。
 *  调用时机：sync 带回 myReads 之后；只重算有已读位的会话，其余保持现值。
 *  v4.9.39 角标点掉又复活（机主令「点进去点没了，一会儿又出现」）：本地已读位（markRead 实时写）
 *  与服务端已读位逐键取【最大值】合并——服务端限频丢报/滞后时不再把刚清零的角标算回来 */
function recountUnreadFromReads(): void {
  const s = useOnline.getState();
  if (Object.keys(s.myReads).length === 0) return;
  const me = s.me?.userId ?? '';
  const unread: Record<string, number> = { ...s.unread };
  for (const [key, list] of Object.entries(s.msgs)) {
    if (key.startsWith('l:')) {
      unread[key] = 0; // 一起听会话行已退役：未读无处可点，不计角标（幽灵未读根治）
      continue;
    }
    if (key.startsWith('k:')) {
      unread[key] = 0; // v4.9.44 游戏房间聊天不进会话列表：不计幽灵未读
      continue;
    }
    const readAt = s.myReads[key] ?? 0;
    if (!readAt) continue;
    if (s.openConvKey === key) {
      unread[key] = 0;
      continue;
    }
    let n = 0;
    for (const m of list) {
      if (m.senderKind === 'system') continue;
      if (me && m.senderKind === 'user' && m.senderId === me) continue;
      if ((Date.parse(m.createdAt) || 0) <= readAt) continue;
      n += 1;
    }
    unread[key] = n;
  }
  useOnline.setState({ unread });
}

/** 逐键取最大值合并两份已读位（本地实时已读 vs 服务端 sync 已读；丢报/滞后不倒退） */
function mergeReadsMax(local: Record<string, number>, remote: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = { ...remote };
  for (const [k, v] of Object.entries(local)) {
    if (v > (out[k] ?? 0)) out[k] = v;
  }
  return out;
}

/** v4.9.39 打开中实时读上报（限频 10s/会话）：聊天页在场收到的消息即时推进服务端已读位——
 *  离开聊天/刷新后 sync 带回的 myReads 不落后于真实阅读进度，角标不复活 */
const readReportAt: Map<string, number> = (globalThis as unknown as { __onlineReadReportAt?: Map<string, number> }).__onlineReadReportAt ?? new Map();
(globalThis as unknown as { __onlineReadReportAt?: Map<string, number> }).__onlineReadReportAt = readReportAt;
function reportReadThrottled(convKey: string): void {
  const now = Date.now();
  if (now - (readReportAt.get(convKey) ?? 0) < 10_000) return;
  readReportAt.set(convKey, now);
  void onlineApi.markRead(convKey).catch(() => {});
}

/** v146 卡片状态补丁（sync.cardUpdates）：只按 id 替换已缓存的消息——不动未读、不弹横幅。
 *  终态不回退：缓存已是已收款而补丁包是旧 pending 时保留缓存 */
function patchCardUpdates(list: OnlineMsg[]): void {
  if (list.length === 0) return;
  useOnline.setState((s) => {
    const msgs = { ...s.msgs };
    for (const m of list) {
      const cur = (msgs[m.convKey] ?? []).find((x) => x.id === m.id);
      if (!cur) continue;
      if (cardTerminalOf(cur.payload) && !cardTerminalOf(m.payload)) continue;
      const arr = [...(msgs[m.convKey] ?? [])];
      const idx = arr.findIndex((x) => x.id === m.id);
      arr[idx] = m;
      msgs[m.convKey] = arr;
    }
    return { msgs };
  });
}

/** sync 载荷（applySync/onlineApiSync 共用） */
interface SyncPayload {
  cursor?: string;
  messages?: OnlineMsg[];
  friends?: OnlineFriendInfo[];
  requests?: OnlineFriendRequest[];
  groups?: OnlineGroupInfo[];
  wallet?: { balance: number; lastClaimAt: string | null };
  listenRoom?: OnlineListenRoom | null;
  /** v4.9.44 游戏房间（SSE 丢帧兑底） */
  gameRoom?: GameRoomView | null;
  aiTasks?: Array<{ id: string; groupId: string }>;
  profile?: OnlineProfileInfo;
  /** v134 已读回执：我的单聊 convKey → 对端已读毫秒时间戳 */
  peerReadAt?: Record<string, number>;
  /** v146 我的已读位：convKey → 我已读到的毫秒时间戳（未读重算用） */
  myReads?: Record<string, number>;
  /** v146 卡片状态兑底：近期状态变更的资金卡消息（按 id 替换，SSE 'card' 丢帧兜底） */
  cardUpdates?: OnlineMsg[];
  /** v136 批次五：朋友圈 AI 互动任务 */
  momentTasks?: Array<{ id: string; momentId: string }>;
  /** v138 会话设置（置顶/免打扰） */
  convSettings?: Record<string, OnlineConvSettings>;
  /** v140 来电轮询兑底：呼叫我且响铃中 / 我呼出且已被接听的通话（SSE 断线窗口补派） */
  calls?: Array<{ call: OnlineCallInfo; from: { userId: string; nickname: string; avatar: string } }>;
  /** v143 通话信令兑底：我参与的通话近 30s 的 offer/answer/ICE（seq 去重后派给通话状态机） */
  callSignals?: Array<{ seq: number; callId: string; data: { t?: string; sdp?: string; candidate?: unknown } }>;
  /** v143 挂断兑底：我参与的通话近 20s 内刚结束（SSE 断线时对端挂断我也能 ~2s 收到） */
  endedCall?: { callId: string; durationSec: number; channel: string } | null;
}

// ---------------- v148 本地快照（stale-while-revalidate：联机列表秒开） ----------------
/** 最近一次 sync 的轻量快照：好友/群/档案/会话设置/钱包 + 每会话最后一条消息（列表预览用）。
 *  store 创建时立即水合 → 打开微信/QQ 联机联系人和群聊立刻出现（不用等解锁 2.5s + 引擎
 *  chunk + 首次 /sync 往返）；网络 sync 到达后整表覆盖为服务端真相。换账号/登出即清。 */
const SNAPSHOT_KEY = 'online-snapshot-v1';
/** 快照最多保留的会话数（每会话只存最后一条，控制 localStorage 体积） */
const SNAPSHOT_MAX_CONVS = 60;

interface OnlineSnapshot {
  userId: string;
  savedAt: number;
  friends: OnlineFriendInfo[];
  groups: OnlineGroupInfo[];
  me: OnlineProfileInfo | null;
  convSettings: Record<string, OnlineConvSettings>;
  wallet: OnlineWalletInfo | null;
  msgs: Record<string, OnlineMsg[]>;
  myReads: Record<string, number>;
  unread: Record<string, number>;
}

/** 仅由快照水合、还没拉过真实历史的会话（loadHistory/镜像安装时须强制拉全量） */
const snapshotSeeded = new Set<string>();

function readSnapshot(): OnlineSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const snap = JSON.parse(raw) as OnlineSnapshot;
    if (!snap || typeof snap.userId !== 'string' || !Array.isArray(snap.friends) || !Array.isArray(snap.groups)) return null;
    return snap;
  } catch {
    return null;
  }
}

function writeSnapshot(): void {
  if (typeof window === 'undefined') return;
  try {
    const s = useOnline.getState();
    if (!s.me) return;
    const msgs: Record<string, OnlineMsg[]> = {};
    let kept = 0;
    for (const [k, arr] of Object.entries(s.msgs)) {
      if (!arr || arr.length === 0) continue;
      if (kept >= SNAPSHOT_MAX_CONVS) break;
      msgs[k] = [arr[arr.length - 1]];
      kept++;
    }
    const snap: OnlineSnapshot = {
      userId: s.me.userId,
      savedAt: Date.now(),
      friends: s.friends,
      groups: s.groups,
      me: s.me,
      convSettings: s.convSettings,
      wallet: s.wallet,
      msgs,
      myReads: s.myReads,
      unread: s.unread,
    };
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snap));
  } catch {
    /* 配额满/序列化失败：忽略（下次再写） */
  }
}

function clearSnapshot(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    /* 忽略 */
  }
}

/** 快照水合出的 store 初始片段（SSR 返回空）；水合的会话记入 snapshotSeeded */
function snapshotInit(): Partial<OnlineState> {
  const snap = readSnapshot();
  if (!snap) return {};
  for (const k of Object.keys(snap.msgs ?? {})) snapshotSeeded.add(k);
  return {
    me: snap.me ?? null,
    friends: snap.friends,
    groups: snap.groups,
    convSettings: snap.convSettings ?? {},
    wallet: snap.wallet ?? null,
    msgs: snap.msgs ?? {},
    myReads: snap.myReads ?? {},
    unread: snap.unread ?? {},
  };
}

/** 换账号/登出清理：丢弃快照与水合数据（OnlineGlobalLayer 在 auth phase 变化时调用） */
export function reconcileOnlineSnapshot(authUserId: string | null): void {
  if (!authUserId) {
    // 登出：清快照 + 清水合数据
    clearSnapshot();
    snapshotSeeded.clear();
    useOnline.setState({ me: null, friends: [], groups: [], msgs: {}, unread: {}, convSettings: {}, wallet: null, myReads: {}, peerReadAt: {}, cursor: new Date(0).toISOString() });
    return;
  }
  const snap = readSnapshot();
  if (snap && snap.userId !== authUserId) {
    clearSnapshot();
    snapshotSeeded.clear();
    useOnline.setState({ me: null, friends: [], groups: [], msgs: {}, unread: {}, convSettings: {}, wallet: null, myReads: {}, peerReadAt: {}, cursor: new Date(0).toISOString() });
  }
}

/** 该会话当前消息是否只来自快照（镜像安装/loadHistory 需强制拉真实历史） */
export function isSnapshotSeededConv(convKey: string): boolean {
  return snapshotSeeded.has(convKey);
}

export const useOnline = create<OnlineState>((set, get) => ({
  ...(snapshotInit() as OnlineState),
  ready: false,
  started: false,
  me: null,
  friends: [],
  requests: [],
  groups: [],
  msgs: {},
  unread: {},
  listenRoom: null,
  gameRoom: null,
  gameInvite: null,
  wallet: null,
  cursor: new Date(0).toISOString(),
  popups: [],
  connected: false,
  offlineAt: null,
  openConvKey: null,
  typing: {},
  peerReadAt: {},
  myReads: {},
  convSettings: {},
  failedSends: {},
  momentsTick: 0,

  start: () => {
    if (engine.running) return;
    engine.running = true;
    set({ started: true });

    const applySync = (data: SyncPayload): void => {
      const state = get();
      // v138：ready 之前的首轮全量同步不弹横幅（历史消息）；之后轮询追平的新消息照常弹
      const wasReady = state.ready;
      if (data.messages && data.messages.length > 0) state.mergeMessages(data.messages, true, wasReady);
      if (data.cardUpdates && data.cardUpdates.length > 0) patchCardUpdates(data.cardUpdates);
      if (data.profile) set({ me: data.profile });
      if (data.friends) set({ friends: data.friends });
      if (data.requests) set({ requests: data.requests });
      if (data.groups) set({ groups: data.groups });
      if (data.wallet) set({ wallet: { ...(state.wallet ?? { balance: 0, lastClaimAt: null, bills: [] }), balance: data.wallet.balance, lastClaimAt: data.wallet.lastClaimAt } });
      if (data.peerReadAt) set({ peerReadAt: { ...state.peerReadAt, ...data.peerReadAt } });
      // v146 我的已读位：合并 + 未读重算（刷新后角标不再复活）
      // v4.9.39 取最大值合并：服务端限频丢报/滞后不倒退本地已读位（角标点掉又复活的根因）
      if (data.myReads) {
        set({ myReads: mergeReadsMax(get().myReads, data.myReads) });
        recountUnreadFromReads();
      }
      if (data.convSettings) set({ convSettings: { ...state.convSettings, ...data.convSettings } });
      if (data.listenRoom !== undefined) {
        set({ listenRoom: data.listenRoom });
        if (data.listenRoom && handlers.__onlineListenHandler) handlers.__onlineListenHandler(data.listenRoom);
      }
      // v4.9.44 游戏房间轮询兑底（SSE 'game' 丢帧补拉）
      if (data.gameRoom !== undefined) set({ gameRoom: data.gameRoom });
      if (data.cursor) set({ cursor: data.cursor });
      for (const task of data.aiTasks ?? []) {
        if (engine.handledTasks.has(task.id)) continue;
        engine.handledTasks.add(task.id);
        if (handlers.__onlineAiHandler) handlers.__onlineAiHandler(task);
      }
      for (const task of data.momentTasks ?? []) {
        if (engine.handledTasks.has(task.id)) continue;
        engine.handledTasks.add(task.id);
        if (handlers.__onlineMomentHandler) handlers.__onlineMomentHandler(task);
      }
      // v140 来电轮询兑底：SSE 断线/重连窗口错过的 invite/accept 在这里补派（状态机内同 id 去重）——
      // 被叫必见来电页，主叫不再卡在「等待对方接受」
      const myUserId = get().me?.userId ?? '';
      for (const c of data.calls ?? []) {
        if (!c?.call?.id || !myUserId) continue;
        if (c.call.calleeId === myUserId && c.call.status === 'ringing') {
          dispatchOnlineCallEvent({ kind: 'invite', call: c.call, from: c.from });
        } else if (c.call.callerId === myUserId && c.call.status === 'active') {
          dispatchOnlineCallEvent({ kind: 'accept', callId: c.call.id });
        }
      }
      // v143 通话信令兑底：SSE 断线时 offer/answer/ICE 改由轮询送达（seq 去重防重放）——
      // WebRTC 握手不再卡死降对讲，「接通中」最长 ~2s 轮询窗口内续上
      for (const sig of data.callSignals ?? []) {
        if (typeof sig?.seq !== 'number' || engine.handledSignals.has(sig.seq)) continue;
        engine.handledSignals.add(sig.seq);
        if (engine.handledSignals.size > 400) {
          for (const s of [...engine.handledSignals].slice(0, 200)) engine.handledSignals.delete(s);
        }
        dispatchOnlineCallEvent({ kind: 'signal', callId: sig.callId, data: sig.data });
      }
      // v143 挂断兑底：当前通话在服务端已结束（SSE 断线没收到 end 帧）→ 补派 end 收起通话页
      const ended = data.endedCall;
      if (ended?.callId) {
        const cur = useOnlineCall.getState().call;
        if (cur && cur.id === ended.callId && cur.phase !== 'ended') {
          dispatchOnlineCallEvent({ kind: 'end', callId: ended.callId, durationSec: ended.durationSec, channel: ended.channel });
        }
      }
      set({ ready: true });
    };

    const doSync = async (): Promise<void> => {
      try {
        const data = await onlineApiSync(get().cursor);
        applySync(data);
      } catch {
        /* 未登录/网络抖动静默 */
      }
    };

    // SSE 即时通道（断线 CLOSED 后退避重连；浏览器原生自动重连失败/登录态丢失时兜底）
    const connectSse = (): void => {
      try {
        engine.es?.close();
      } catch {
        /* 旧连接已死 */
      }
      if (engine.retryTimer) {
        clearTimeout(engine.retryTimer);
        engine.retryTimer = null;
      }
      const es = new EventSource('/api/online/stream');
      engine.es = es;
      es.onopen = () => {
        engine.retries = 0;
        const wasOffline = Boolean(get().offlineAt);
        set({ connected: true, offlineAt: null });
        // v142 重连成功 → 立刻补拉一次（断线窗口的消息/来电不等人轮询；失败队列照旧延迟补发）
        if (wasOffline) void get().refreshAll();
        // v138：重连成功 → 补发失败队列（延迟 1.5s 等连接稳定）
        setTimeout(() => {
          if (get().connected) {
            const keys = Object.keys(get().failedSends);
            for (const key of keys) void get().retryFailed(key);
          }
        }, 1500);
      };
      es.onerror = () => {
        // v142 offlineAt：首次掉线记时（黄条 4s 宽限用）；重连成功清空
        set((s) => ({ connected: false, offlineAt: s.offlineAt ?? Date.now() }));
        // readyState 2 = CLOSED：浏览器已放弃自动重连（网络中断/登录过期），退避拉起（v142 提频 2s 起步）
        if (es.readyState === 2 && engine.running) {
          const wait = Math.min(2000 + engine.retries * 3000, 15_000);
          engine.retries += 1;
          engine.retryTimer = setTimeout(() => {
            engine.retryTimer = null;
            if (engine.running) connectSse();
          }, wait);
        }
      };
      const onMsg = (ev: MessageEvent): void => {
        try {
          const m = JSON.parse(ev.data) as OnlineMsg;
          get().mergeMessages([m]);
        } catch {
          /* 忽略坏帧 */
        }
      };
      es.addEventListener('msg', onMsg as EventListener);
      // v134 输入中（瞬时）：记时间戳 + 4.5s 后自动过期（重复事件刷新计时；过期删除触发重渲染）
      es.addEventListener('typing', ((ev: MessageEvent) => {
        try {
          const d = JSON.parse(ev.data) as { convKey: string; name: string };
          const at = Date.now();
          set((s) => ({ typing: { ...s.typing, [d.convKey]: { name: d.name, at } } }));
          setTimeout(() => {
            set((s) => {
              const cur = s.typing[d.convKey];
              if (!cur || cur.at !== at) return s;
              const next = { ...s.typing };
              delete next[d.convKey];
              return { typing: next };
            });
          }, 4500);
        } catch {
          /* 忽略 */
        }
      }) as EventListener);
      // v134 已读回执：对端读了 → 更新 peerReadAt（末条消息的已读/未读标记重算）
      es.addEventListener('read', ((ev: MessageEvent) => {
        try {
          const d = JSON.parse(ev.data) as { convKey: string; at: number };
          set((s) => ({ peerReadAt: { ...s.peerReadAt, [d.convKey]: d.at } }));
        } catch {
          /* 忽略 */
        }
      }) as EventListener);
      es.addEventListener('req', ((ev: MessageEvent) => {
        try {
          const d = JSON.parse(ev.data) as { from: { nickname: string; avatar: string; message?: string } };
          get().pushPopup({
            kind: 'friend-request',
            title: '新的好友申请',
            body: `${d.from.nickname} 请求加你为好友${d.from.message ? `：${d.from.message}` : ''}`,
            avatar: d.from.avatar,
            data: { ...d },
          });
        } catch {
          /* 忽略 */
        }
        void get().refreshAll();
      }) as EventListener);
      es.addEventListener('frnd', (() => {
        void get().refreshAll();
      }) as EventListener);
      es.addEventListener('grp', (() => {
        void get().refreshAll();
      }) as EventListener);
      es.addEventListener('ai', ((ev: MessageEvent) => {
        try {
          const d = JSON.parse(ev.data) as { taskId: string; groupId: string };
          if (engine.handledTasks.has(d.taskId)) return;
          engine.handledTasks.add(d.taskId);
          if (handlers.__onlineAiHandler) handlers.__onlineAiHandler({ id: d.taskId, groupId: d.groupId });
        } catch {
          /* 忽略 */
        }
      }) as EventListener);
      es.addEventListener('listen', ((ev: MessageEvent) => {
        try {
          const d = JSON.parse(ev.data) as {
            kind: string;
            roomId?: string;
            room?: OnlineListenRoom;
            from?: { nickname: string; avatar: string; userId: string };
            songName?: string;
            artist?: string;
          };
          if (d.kind === 'invite' && d.from) {
            // v4.9.36 去重后的灵动岛邀请（SSE 直推路径；轮询兑底在 mergeMessages 里走同一去重器）
            notifyListenInviteOnce(String(d.roomId ?? ''), d.from, d.songName);
          } else if (d.kind === 'state' && d.room && handlers.__onlineListenHandler) {
            set({ listenRoom: d.room });
            handlers.__onlineListenHandler(d.room);
          } else if (d.kind === 'accepted' && d.room) {
            set({ listenRoom: d.room });
            // v4.9.37 接受后立即驱动同步引擎（被邀方马上跟随房主当前歌曲/进度，不再等 host 下一次心跳推送）
            if (handlers.__onlineListenHandler) handlers.__onlineListenHandler(d.room);
          } else if (d.kind === 'ended' || d.kind === 'declined' || d.kind === 'expired') {
            set({ listenRoom: null });
            if (handlers.__onlineListenHandler) handlers.__onlineListenHandler(null as unknown as OnlineListenRoom);
            if (d.kind === 'ended') {
              get().pushPopup({ kind: 'listen-ended', title: '一起听已结束', body: '对方结束了这次一起听' });
            } else if (d.kind === 'expired') {
              get().pushPopup({ kind: 'listen-ended', title: '一起听邀请超时', body: '对方没有接受邀请，房间已自动关闭' });
            } else {
              get().pushPopup({ kind: 'listen-ended', title: '邀请被婉拒', body: '对方暂时不想一起听' });
            }
          }
          void get().refreshAll();
        } catch {
          /* 忽略 */
        }
      }) as EventListener);
      // v4.9.44 联机游戏事件（跳一跳/斗地主）：邀请/状态/开局/匹配/结束
      es.addEventListener('game', ((ev: MessageEvent) => {
        try {
          const d = JSON.parse(ev.data) as {
            kind: string;
            room?: GameRoomView;
            roomId?: string;
            gameKind?: 'jumpjump' | 'ddz' | 'gomoku' | 'drawguess';
            from?: { userId: string; nickname: string; avatar: string };
          };
          // v4.9.117 根修「点联机房再返回却显示酒馆落幕」：退出联机房（setGameRoom(null)）后，
          // 服务端对房主离开广播 ended，SSE 无条件 set 会把已清空的 gameRoom 填回一张
          // 「已结束」房 → 酒馆 App 还开着就渲染出结算页。改为：
          // matched 永远采纳（人齐点我进房）；state/started/ended 只更新「当前正在这间房」的视图。
          if ((d.kind === 'state' || d.kind === 'started') && d.room) {
            if (get().gameRoom?.id === d.room.id) set({ gameRoom: d.room });
          } else if (d.kind === 'ended' && d.room) {
            // ended 只对「我此刻正看着的这间房」生效（正常结算要弹）；已退出的旧房不再复活
            if (get().gameRoom?.id === d.room.id) set({ gameRoom: d.room });
          } else if (d.kind === 'matched' && d.room) {
            set({ gameRoom: d.room });
            const gameName = gameKindName(d.room.kind);
            get().pushPopup({
              kind: 'game-matched',
              title: `${gameName}匹配成功`,
              body: '人齐了，点击进入游戏',
              data: { gameKind: d.room.kind },
            });
          } else if (d.kind === 'invite' && d.from && d.roomId) {
            const gameName = gameKindName(d.gameKind ?? 'ddz');
            set({ gameInvite: { roomId: d.roomId, gameKind: d.gameKind ?? 'jumpjump', from: d.from } });
            get().pushPopup({
              kind: 'game-invite',
              title: `${gameName}邀请`,
              body: `${d.from.nickname} 邀你一起玩${gameName}，点击接受`,
              avatar: d.from.avatar || undefined,
              data: { roomId: d.roomId, gameKind: d.gameKind, from: d.from },
            });
            try {
              void notifyIfHidden(`${gameName}邀请`, `${d.from.nickname} 邀你一起玩${gameName}`, {
                tag: `game-invite-${d.roomId}`,
                url: '/',
              });
            } catch {
              /* 通知失败不影响邀请本体 */
            }
          }
        } catch {
          /* 忽略坏帧 */
        }
      }) as EventListener);
      es.addEventListener('card', ((ev: MessageEvent) => {
        try {
          const d = JSON.parse(ev.data) as { messageId?: string; status?: string; payload?: Record<string, unknown> };
          if (!d.messageId) return;
          const msgs = get().msgs;
          for (const key of Object.keys(msgs)) {
            const idx = msgs[key].findIndex((m) => m.id === d.messageId);
            if (idx >= 0) {
              const next = [...msgs[key]];
              next[idx] = { ...next[idx], payload: { ...next[idx].payload, ...(d.payload ?? {}) } };
              set({ msgs: { ...msgs, [key]: next } });
              break;
            }
          }
          void get().refreshWallet();
        } catch {
          /* 忽略 */
        }
      }) as EventListener);
      es.addEventListener('wallet', (() => {
        void get().refreshWallet();
      }) as EventListener);
      // v138 真人通话信令（invite/accept/reject/cancel/end/signal 全部交给 call 模块状态机）
      es.addEventListener('call', ((ev: MessageEvent) => {
        try {
          dispatchOnlineCallEvent(JSON.parse(ev.data));
        } catch {
          /* 忽略坏帧 */
        }
      }) as EventListener);
      // v141 群语音通话（invite/state/ended/signal → mesh 引擎）
      es.addEventListener('gcall', ((ev: MessageEvent) => {
        try {
          void dispatchGCallEvent(JSON.parse(ev.data));
        } catch {
          /* 忽略坏帧 */
        }
      }) as EventListener);
      // v138 群 @ 提醒：被提及者强提醒（免打扰也提醒，微信同款）
      es.addEventListener('mention', ((ev: MessageEvent) => {
        try {
          const d = JSON.parse(ev.data) as { convKey: string; groupId: string; from: string; fromId?: string; fromAvatar: string; text: string };
          const title = useOnline.getState().convTitle(d.convKey);
          // v147 提醒人按备注解析（「XX @了你」不再显示账号ID；非好友回退快照名）
          const friend = d.fromId ? useOnline.getState().friends.find((x) => x.userId === d.fromId) : undefined;
          const fromName = friend ? onlineDisplayName(friend, 'wx') : d.from;
          const mentionTitle = `${fromName} @了你`;
          const mentionBody = `在「${title.name}」里提到你：${d.text.slice(0, 40)}`;
          get().pushPopup({
            kind: 'mention',
            title: mentionTitle,
            body: mentionBody,
            avatar: d.fromAvatar,
            data: { convKey: d.convKey },
          });
          // v141 息屏/后台通知：被 @ 强提醒在后台也弹系统通知
          void notifyIfHidden(mentionTitle, mentionBody, {
            tag: `online-mention-${d.convKey}`,
            url: '/',
            icon: d.fromAvatar || undefined,
            target: { type: 'online-conv', convKey: d.convKey },
          });
          playNotifySound('receive');
          try {
            void navigator.vibrate?.([100, 60, 100]);
          } catch { /* 无震动 */ }
        } catch {
          /* 忽略 */
        }
      }) as EventListener);
      // v136 批次五：朋友圈动态通知（好友发动态/点赞/评论）→ v140 朋友圈统一流实时重拉（momentsTick 自增）
      es.addEventListener('moment', (() => {
        set((s) => ({ momentsTick: s.momentsTick + 1 }));
      }) as EventListener);
      es.addEventListener('moment-task', ((ev: MessageEvent) => {
        try {
          const d = JSON.parse(ev.data) as { taskId: string; momentId: string };
          if (engine.handledTasks.has(d.taskId)) return;
          engine.handledTasks.add(d.taskId);
          if (handlers.__onlineMomentHandler) handlers.__onlineMomentHandler({ id: d.taskId, momentId: d.momentId });
        } catch {
          /* 忽略 */
        }
      }) as EventListener);
    };

    // v142 自适应轮询（链式 setTimeout，跑完再排下一个避免弱网请求堆积）：
    // SSE 在线 → 12s 慢轮询兑底；SSE 断线 → 3.5s 快轮询（消息/来电延迟从「重连窗口不可控」
    // 收敛到 ≤4s，来电响铃不再几分钟才到）
    // v143 通话期间 → 2s 急轮询：信令/挂断/对讲语音帧全部兑底到达（SSE 健康时几乎不走这条）
    const schedulePoll = (): void => {
      if (!engine.running) return;
      const live = useOnlineCall.getState().call;
      const inCall = !!live && live.phase !== 'ended';
      const interval = inCall ? 2_000 : get().connected ? 12_000 : 3_500;
      engine.pollTimer = setTimeout(() => {
        void doSync().finally(() => schedulePoll());
      }, interval);
    };

    // v143 回到前台立即补拉：手机浏览器后台定时器被限流到 ~1 次/分钟（「息屏几分钟才响铃」
    // 的另一半根因）——点亮屏幕回到页面的瞬间把断线窗口的消息/来电一次追平
    const onVisible = (): void => {
      if (document.visibilityState !== 'visible' || !engine.running) return;
      void doSync();
      if (!get().connected && engine.es && engine.es.readyState === 2) {
        if (engine.retryTimer) clearTimeout(engine.retryTimer);
        engine.retryTimer = null;
        connectSse();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    // stop() 在本闭包外，经 globalThis 记录清理函数
    const gvis = globalThis as unknown as { __onlineVisibleCleanup?: (() => void) | null };
    gvis.__onlineVisibleCleanup?.();
    gvis.__onlineVisibleCleanup = () => document.removeEventListener('visibilitychange', onVisible);

    connectSse();
    void get().refreshAll().then(() => doSync());
    schedulePoll();
  },

  stop: () => {
    engine.running = false;
    try {
      engine.es?.close();
    } catch {
      /* 已关闭 */
    }
    engine.es = null;
    if (engine.retryTimer) clearTimeout(engine.retryTimer);
    engine.retryTimer = null;
    engine.retries = 0;
    if (engine.pollTimer) clearTimeout(engine.pollTimer);
    engine.pollTimer = null;
    // v143 移除前台补拉监听（stop 在 start 闭包外拿不到引用——挂 globalThis 统一清理）
    const g2 = globalThis as unknown as { __onlineVisibleCleanup?: (() => void) | null };
    if (g2.__onlineVisibleCleanup) {
      g2.__onlineVisibleCleanup();
      g2.__onlineVisibleCleanup = null;
    }
    set({ started: false, connected: false, offlineAt: null });
  },

  refreshAll: async () => {
    try {
      const data = await onlineApiSync(get().cursor);
      const state = get();
      const wasReady = state.ready;
      if (data.messages && data.messages.length > 0) state.mergeMessages(data.messages, true, wasReady);
      if (data.cardUpdates && data.cardUpdates.length > 0) patchCardUpdates(data.cardUpdates);
      if (data.profile) set({ me: data.profile });
      if (data.friends) set({ friends: data.friends });
      if (data.requests) set({ requests: data.requests });
      if (data.groups) set({ groups: data.groups });
      if (data.wallet) {
        set({ wallet: { ...(state.wallet ?? { balance: 0, lastClaimAt: null, bills: [] }), balance: data.wallet.balance, lastClaimAt: data.wallet.lastClaimAt } });
      }
      if (data.peerReadAt) set({ peerReadAt: { ...state.peerReadAt, ...data.peerReadAt } });
      if (data.myReads) {
        set({ myReads: mergeReadsMax(get().myReads, data.myReads) });
        recountUnreadFromReads();
      }
      if (data.convSettings) set({ convSettings: { ...state.convSettings, ...data.convSettings } });
      if (data.listenRoom !== undefined) set({ listenRoom: data.listenRoom });
      if (data.cursor) set({ cursor: data.cursor });
      set({ ready: true });
      // v148 快照：sync 成功后落盘（下次打开秒开）
      writeSnapshot();
    } catch {
      set({ ready: true });
    }
  },

  refreshWallet: async () => {
    try {
      const w = await onlineApi.wallet();
      set({ wallet: w });
    } catch {
      /* 静默 */
    }
  },

  loadHistory: async (convKey, force = false) => {
    /* v148：快照水合的会话只有最后一条预览消息，必须强制拉全量历史 */
    if (!force && !snapshotSeeded.has(convKey) && get().msgs[convKey] && get().msgs[convKey]!.length > 0) return;
    try {
      const data = await onlineApi.history(convKey);
      set((s) => ({ msgs: { ...s.msgs, [convKey]: data.messages } }));
      snapshotSeeded.delete(convKey);
    } catch {
      /* 会话无权/不存在：留空 */
    }
  },

  loadMoreHistory: async (convKey) => {
    const cur = get().msgs[convKey] ?? [];
    if (cur.length === 0) return false;
    try {
      const data = await onlineApi.history(convKey, cur[0].id);
      if (data.messages.length === 0) return false;
      set((s) => ({ msgs: { ...s.msgs, [convKey]: [...data.messages, ...(s.msgs[convKey] ?? [])] } }));
      return data.hasMore !== false;
    } catch {
      return false;
    }
  },

  appendMsg: (m) => {
    get().mergeMessages([m]);
  },

  /** v4.9.74 机主令「我发的消息发出去以后过了几秒才显示」：组件发送前先本地顶一条
   *  id 带 opt- 前缀的乐观消息（立即上屏）；服务端真实消息回来后按「同发送人+同内容」
   *  把最旧的一条 opt- 替换掉（在 mergeMessages 里做）；发送失败走 dropMsg 撤回。 */
  dropMsg: (convKey, id) => {
    set((s) => {
      const arr = s.msgs[convKey];
      if (!arr || !arr.some((m) => m.id === id)) return s;
      return { msgs: { ...s.msgs, [convKey]: arr.filter((m) => m.id !== id) } };
    });
  },

  mergeMessages: (list, fromSync = false, wasReady = true) => {
    if (list.length === 0) return;
    // v4.9.39 在场已读：聊天页打开着收到的消息即时推进本地已读位（离开后 recount 不把它们算回未读）
    const seenLive = new Set<string>();
    set((s) => {
      const msgs = { ...s.msgs };
      const unread = { ...s.unread };
      const myReads = { ...s.myReads };
      const banners: Array<{ key: number; m: OnlineMsg }> = [];
      // v4.9.36 一起听邀请兑底弹通知（去重器共用；SSE/轮询双路径不重复）
      const listenInvites: OnlineMsg[] = [];
      // v146 隐藏会话来了新消息 → 自动取消隐藏（微信「不显示该聊天」语义：来消息重新出现）
      const unhideKeys = new Set<string>();
      for (const m of list) {
        const arr = msgs[m.convKey] ? [...msgs[m.convKey]!] : [];
        const idx = arr.findIndex((x) => x.id === m.id);
        if (idx >= 0) arr[idx] = m;
        else arr.push(m);
        // v4.9.74 游戏乐观回显收口：真实消息（非 opt-）回来时，把同发送人+同内容的
        // 最旧一条 opt- 乐观消息顶掉——组件「发出去立即显示」的同时绝不双条
        if (!m.id.startsWith('opt-')) {
          const oi = arr.findIndex((x) => x.id.startsWith('opt-') && x.senderId === m.senderId && x.senderKind === m.senderKind && x.content === m.content);
          if (oi >= 0) arr.splice(oi, 1);
        }
        // v146 凭据卡（receiptOf='peer'）到达 → 同步修补同 cardId 的原卡片消息：
        // 凭据卡是可靠新消息（SSE 丢帧时由轮询带回），原卡状态不再单靠 'card' 事件。
        // 这是「收款后变灰、几分钟后又变回未收款」的根治点（镜像整表覆盖拿到的会是修补后的 payload）
        const rc = m.payload as { receiptOf?: string; cardId?: string; status?: string; claimedBy?: string; taken?: unknown; takenDetail?: unknown };
        if (rc?.receiptOf === 'peer' && rc.cardId && typeof rc.status === 'string') {
          for (let i = 0; i < arr.length; i++) {
            const x = arr[i];
            if (x.id === m.id) continue;
            if (x.payload?.cardId !== rc.cardId) continue;
            // 终态保护：已收款/已领的消息不再被任何补丁覆盖（防镜像旧包打回待收款）
            if (cardTerminalOf(x.payload)) continue;
            arr[i] = {
              ...x,
              payload: {
                ...x.payload,
                status: rc.status,
                ...(rc.claimedBy ? { claimedBy: rc.claimedBy } : {}),
                ...(rc.taken ? { taken: rc.taken } : {}),
                ...(rc.takenDetail ? { takenDetail: rc.takenDetail } : {}),
              },
            };
          }
        }
        arr.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
        msgs[m.convKey] = arr;
        const fromMe = m.senderKind === 'user' && m.senderId === s.me?.userId;
        const readAt = s.myReads[m.convKey] ?? 0;
        const alreadyRead = readAt > 0 && (Date.parse(m.createdAt) || 0) <= readAt;
        if (!fromMe && !alreadyRead && s.openConvKey === m.convKey) {
          // 在场看到 = 已读：推进本地已读位（收尾统一上报服务端）
          myReads[m.convKey] = Date.now();
          seenLive.add(m.convKey);
        }
        // v149 对讲语音帧不进聊天界面 → 也不计未读（通话页实时消费，挂断后无痕）；
        // v4.9.39 已读位覆盖的历史消息（快照水合/追平 sync 旧消息）不再计未读——角标点掉不复活
        if (!fromMe && !alreadyRead && m.senderKind !== 'system' && s.openConvKey !== m.convKey && !m.payload?.walkie && !m.convKey.startsWith('k:')) {
          unread[m.convKey] = (unread[m.convKey] ?? 0) + (idx >= 0 ? 0 : 1);
        }
        // v138 新消息横幅：对方发的新消息（非当前会话）→ 顶部横幅 + 提示音 + 震动
        // · SSE 即时帧（fromSync=false）恒弹；
        // · 轮询追平（fromSync=true）：仅限「store 已就绪之后的增量」（首轮全量历史不弹）
        //   且消息是 2 分钟内的新消息（离线几小时后回来不刷屏）；
        // · 免打扰会话不弹不响；对讲语音由通话页自动播不弹
        const freshEnough = !fromSync || (wasReady && Date.now() - Date.parse(m.createdAt) < 120_000);
        if (
          idx < 0 && freshEnough && !fromMe && m.senderKind === 'user' && s.openConvKey !== m.convKey
          && !m.convKey.startsWith('k:') && !m.payload?.walkie && !s.convSettings[m.convKey]?.muted
        ) {
          banners.push({ key: banners.length, m });
        }
        if (m.senderKind !== 'system' && s.convSettings[m.convKey]?.hidden) unhideKeys.add(m.convKey);
        // v4.9.36 一起听邀请兑底：SSE 'listen' 事件断线时，邀请卡消息（消息通道有轮询兑底）
        // 合并时也弹灵动岛通知——被邀请方不再因 SSE 掉线完全无感「点击没反应」
        if (
          m.kind === 'listeninvite' && !fromMe && m.senderKind === 'user'
          && (m.payload?.status ?? 'pending') === 'pending'
        ) {
          listenInvites.push(m);
        }
      }
      if (listenInvites.length > 0) {
        const invites = listenInvites;
        setTimeout(() => {
          for (const m of invites) {
            notifyListenInviteOnce(String(m.payload?.roomId ?? ''), {
              userId: m.senderId,
              nickname: m.senderName,
              avatar: m.senderAvatar,
            }, String(m.payload?.songName ?? ''));
          }
        }, 0);
      }
      if (unhideKeys.size > 0) {
        setTimeout(() => {
          const st = useOnline.getState();
          for (const key of unhideKeys) void st.setConvSetting(key, { hidden: false });
        }, 0);
      }
      // v4.9.39 在场已读上报（10s 限频）：聊天页开着收到的消息即时推服务端已读位
      if (seenLive.size > 0) {
        setTimeout(() => {
          for (const key of seenLive) reportReadThrottled(key);
        }, 0);
      }
      if (banners.length > 0) {
        // 横幅推入延迟到 set 外（避免 zustand set 内再 set 的递归告警）
        setTimeout(() => {
          const st = useOnline.getState();
          for (const { m } of banners) {
            const title = st.convTitle(m.convKey);
            const preview = m.kind === 'text' ? m.content.slice(0, 40)
              : m.kind === 'voice' ? '[语音]'
              : m.kind === 'image' ? '[图片]'
              : m.kind === 'callcard' ? '[通话]'
              : m.kind === 'location' ? '[位置]'
              : m.kind === 'redpacket' ? '[红包]'
              : m.kind === 'sticker' ? '[贴纸]'
              : m.kind === 'song' ? `[音乐] ${(m.payload.songName as string) ?? ''}`
              : '[消息]';
            // v147 群横幅发送者按备注解析（灵动岛/系统通知不再显示账号ID；非好友回退快照名）
            const bannerTitle = m.convType === 'group'
              ? (() => {
                  const friend = m.senderKind === 'user' ? st.friends.find((x) => x.userId === m.senderId) : undefined;
                  const senderLabel = friend ? onlineDisplayName(friend, 'wx') : m.senderName;
                  return `${senderLabel}（${title.name}）`;
                })()
              : title.name;
            st.pushPopup({
              kind: 'new-msg',
              title: bannerTitle,
              body: preview,
              avatar: m.senderAvatar || title.avatar,
              data: { convKey: m.convKey },
            });
            // v141 息屏/后台通知：浏览器后台时弹系统通知（微信后台收消息同款）；
            // 前台时 notifyIfHidden 自静默（灵动岛横幅足够），互不干扰
            void notifyIfHidden(bannerTitle, preview, {
              tag: `online-${m.id}`,
              url: '/',
              icon: m.senderAvatar || title.avatar || undefined,
              target: { type: 'online-conv', convKey: m.convKey },
            });
          }
        }, 0);
        playNotifySound('receive');
        try {
          void navigator.vibrate?.([60]);
        } catch { /* 无震动 */ }
      }
      return { msgs, unread, myReads };
    });
  },

  markRead: (convKey) => {
    // v4.9.39 同步写本地已读位：服务端已读位（限频丢报/滞后）带回后 recount 不会把刚清零的角标算回来
    const now = Date.now();
    set((s) => ({ unread: { ...s.unread, [convKey]: 0 }, myReads: { ...s.myReads, [convKey]: now } }));
    reportReadThrottled(convKey);
    writeSnapshot();
  },

  clearPopup: (id) => set((s) => ({ popups: s.popups.filter((p) => p.id !== id) })),
  setGameRoom: (room) => set({ gameRoom: room }),
  clearGameInvite: () => set({ gameInvite: null }),
  pushPopup: (p) => {
    // v144 灵动岛弹出（与 AI 联系人通知同一张形变卡）：
    // - new-msg/mention → 点击跳微信对应联机会话（navigateToOnlineConv 总线）
    // - listen-invite → 点击跳微信会话（聊天里的邀请卡可接受）
    // - listen-ended → 点击跳音乐 App；好友申请/群邀请 → 点击跳微信
    try {
      const d = (p.data ?? {}) as Record<string, unknown>;
      const convKey = typeof d.convKey === 'string' ? d.convKey : '';
      let app: 'wechat' | 'music' = 'wechat';
      let onActivate: () => void;
      if (convKey) {
        const me = get().me;
        const [t, a, b] = convKey.split(':');
        if (t === 'l') {
          // v4.9.37 一起听房间消息：点击跳音乐 App 播放器的一起听界面（聊天在那里进行——
          // 「一起听·聊天」独立聊天界面退役，会话列表也不再出现「一起听中」条目）
          app = 'music';
          onActivate = () => {
            const ui = useUI.getState();
            if (ui.activeApp !== 'music') ui.switchToApp('music');
            window.setTimeout(() => useMusic.getState().openPlayer(), 450);
          };
        } else {
          const nav =
            t === 'd' && me
              ? { convType: 'direct' as const, targetId: a === me.userId ? b : a }
              : t === 'g'
                ? { convType: 'group' as const, targetId: a }
                : null;
          onActivate = () => {
            useUI.getState().switchToApp('wechat');
            if (nav) navigateToOnlineConv(nav);
          };
        }
      } else if (p.kind === 'listen-invite') {
        const from = d.from as { userId?: string } | undefined;
        const peerId = from?.userId ?? '';
        onActivate = () => {
          useUI.getState().switchToApp('wechat');
          if (peerId) navigateToOnlineConv({ convType: 'direct', targetId: peerId });
        };
      } else if (p.kind === 'listen-ended') {
        app = 'music';
        onActivate = () => useUI.getState().switchToApp('music');
      } else if (p.kind === 'game-invite' || p.kind === 'game-matched') {
        // v4.9.44 游戏邀请/匹配成功：点击进对应游戏 App（v4.9.65 四款经 game-kinds 注册表）
        const gk = isGameKindId(d.gameKind) ? d.gameKind : 'jumpjump';
        onActivate = () => useUI.getState().switchToApp(GAME_KIND_META[gk].appId);
      } else {
        onActivate = () => useUI.getState().switchToApp('wechat');
      }
      pushOnlineIslandCard({ app, title: p.title, body: p.body, avatar: p.avatar ?? null, onActivate });
    } catch {
      /* 灵动岛失败静默 */
    }
    // popups 数据保留（调试/兼容），OnlineGlobalLayer 不再渲染白卡
    const item = { ...p, id: popupSeq++ };
    set((s) => ({ popups: [...s.popups, item].slice(-3) }));
    setTimeout(() => get().clearPopup(item.id), 12_000);
  },

  convTitle: (convKey) => {
    const s = get();
    const [type, a, b] = convKey.split(':');
    if (type === 'g') {
      const grp = s.groups.find((x) => x.id === a);
      return { name: grp?.name ?? '群聊', avatar: grp?.avatar ?? '', kind: 'group' as const };
    }
    if (type === 'l') {
      return { name: '一起听', avatar: '', kind: 'listen' as const };
    }
    const peerId = a === s.me?.userId ? b : a;
    const f = s.friends.find((x) => x.userId === peerId);
    if (f) {
      // v146 名字/头像跟随平台槽位 + 本地备注优先（在微信加的 → 看 TA 的微信名/微信头像）
      const app = 'wx' as const;
      return { name: onlineDisplayName(f, app), avatar: platformAvatar(f, app), kind: 'direct' as const, online: f.online, srcApp: app };
    }
    return { name: '好友', avatar: '', kind: 'direct' as const };
  },

  friendById: (userId) => get().friends.find((f) => f.userId === userId),

  setOpenConv: (key) => {
    set({ openConvKey: key });
    if (key) get().markRead(key);
  },

  // ---- v138 会话设置（置顶/免打扰） ----
  setConvSetting: async (convKey, patch) => {
    // 乐观更新（服务端失败也不阻塞交互；下次 sync 以服务端为准）
    const prev = get().convSettings[convKey] ?? { pinned: false, muted: false };
    set({ convSettings: { ...get().convSettings, [convKey]: { ...prev, ...patch } } });
    // v148：置顶/免打扰即时落快照（下次打开秒开且状态一致）
    writeSnapshot();
    try {
      await onlineApi.convSettingsSet(convKey, patch);
    } catch {
      /* 静默 */
    }
  },

  // ---- v138 发送失败重试队列 ----
  pushFailed: (item) => {
    const full: FailedSend = {
      ...item,
      localId: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      at: Date.now(),
      error: item.error ?? '发送失败',
    };
    set((s) => ({ failedSends: { ...s.failedSends, [item.convKey]: [...(s.failedSends[item.convKey] ?? []), full] } }));
  },

  retryFailed: async (convKey, localId) => {
    const items = get().failedSends[convKey] ?? [];
    const targets = localId ? items.filter((x) => x.localId === localId) : items;
    if (targets.length === 0) return;
    // 先从队列移除（重发中不重复；再失败会重新入队）
    const targetIds = new Set(targets.map((t) => t.localId));
    set((s) => ({ failedSends: { ...s.failedSends, [convKey]: (s.failedSends[convKey] ?? []).filter((x) => !targetIds.has(x.localId)) } }));
    for (const t of targets) {
      try {
        const res = await onlineApi.send({
          convType: t.convType,
          ...(t.convType === 'direct' ? { peerId: t.targetId } : t.convType === 'group' ? { groupId: t.targetId } : { roomId: t.targetId }),
          kind: t.kind,
          content: t.content,
          payload: t.payload,
        });
        get().appendMsg(res.message);
      } catch (e) {
        const err = String((e as Error).message || '发送失败');
        set((s) => ({ failedSends: { ...s.failedSends, [convKey]: [...(s.failedSends[convKey] ?? []), { ...t, error: err }] } }));
      }
    }
  },

  dropFailed: (convKey, localId) => {
    set((s) => ({ failedSends: { ...s.failedSends, [convKey]: (s.failedSends[convKey] ?? []).filter((x) => x.localId !== localId) } }));
  },
}));

/** sync 的独立实现（返回原始 JSON；SyncPayload 见文件前部） */
async function onlineApiSync(since: string): Promise<SyncPayload> {
  const res = await fetch(`/api/online/sync?since=${encodeURIComponent(since)}`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`sync ${res.status}`);
  return (await res.json()) as SyncPayload;
}

/** 会话列表构建（消息 tab 用）：好友单聊 + 群，按最后消息时间排序。
 *  v4.9.37 联机一起听会话不再出现在会话列表（「一起听中」条目退役）——
 *  聊天在音乐 App 播放器的一起听界面里进行（机主令：不要多出来的一起听·聊天界面）。 */
export function conversationList(s: {
  friends: OnlineFriendInfo[];
  groups: OnlineGroupInfo[];
  msgs: Record<string, OnlineMsg[]>;
  me: OnlineProfileInfo | null;
}): Array<{ convKey: string; kind: 'direct' | 'group' | 'listen'; name: string; avatar: string; online?: boolean; last?: OnlineMsg; unread: number; meta?: unknown }> {
  const items: Array<{ convKey: string; kind: 'direct' | 'group' | 'listen'; name: string; avatar: string; online?: boolean; last?: OnlineMsg; unread: number; meta?: unknown }> = [];
  for (const f of s.friends) {
    const key = s.me ? directKey(s.me.userId, f.userId) : '';
    const list = s.msgs[key] ?? [];
    items.push({ convKey: key, kind: 'direct', name: f.nickname, avatar: f.avatar, online: f.online, last: list[list.length - 1], unread: 0 });
  }
  for (const g of s.groups) {
    const key = groupKey(g.id);
    const list = s.msgs[key] ?? [];
    items.push({ convKey: key, kind: 'group', name: g.name, avatar: g.avatar, last: list[list.length - 1], unread: 0, meta: g });
  }
  return items;
}
