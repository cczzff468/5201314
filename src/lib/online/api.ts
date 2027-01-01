/**
 * 联机 API 封装：统一 fetch（同源 cookie 会话）+ 错误规整。
 * 全部返回 {ok, ...} 或抛 Error(message)。
 */
import type {
  OnlineCallInfo, OnlineFavoriteItem, OnlineFriendInfo, OnlineFriendRequest, OnlineGroupInfo,
  OnlineListenRoom, OnlineMomentComment, OnlineMomentItem, OnlineMsg, OnlineProfileInfo,
  OnlineWalletInfo, OnlineConvSettings, GameRoomView,
} from './types';

// v4.9.36 一起听邀请回执槽（store 初始化时注入：主叫立即认领房间；
// api 不静态依赖 store，避免循环依赖——与 call.ts 的注册器同款模式）
let onListenInvited: ((room: OnlineListenRoom) => void) | null = null;
export function setListenInviteSink(fn: ((room: OnlineListenRoom) => void) | null): void {
  onListenInvited = fn;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/online/${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    credentials: 'same-origin',
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    /* 非JSON兜底 */
  }
  if (!res.ok || data.ok === false) {
    throw new Error(typeof data.error === 'string' ? data.error : `请求失败（${res.status}）`);
  }
  return data as T;
}

export const onlineApi = {
  // ---- 档案 ----
  profile: () => call<{ profile: OnlineProfileInfo; wallet: { balance: number; lastClaimAt: string | null }; stats: { friends: number; groups: number; messages: number } }>('profile'),
  updateProfile: (patch: { nickname?: string; avatar?: string; signature?: string; wxAvatar?: string; qqAvatar?: string; infoAvatar?: string; musicAvatar?: string; wxNickname?: string; qqNickname?: string; lat?: number; lng?: number; locShared?: boolean }) =>
    call<{ profile: OnlineProfileInfo }>('profile', { method: 'PATCH', body: JSON.stringify(patch) }),
  // ---- 搜索 ----
  /** v149 srcApp（wx|qq）：QQ 搜人时 isFriend 只认 QQ 加的好友（渠道隔离） */
  search: (q: string, srcApp?: 'wx' | 'qq') =>
    call<{ users: Array<OnlineProfileInfo & { isFriend: boolean }> }>(`search?q=${encodeURIComponent(q)}${srcApp ? `&srcApp=${srcApp}` : ''}`),

  // ---- 好友 ----
  friends: () => call<{ friends: OnlineFriendInfo[]; requests: OnlineFriendRequest[] }>('friends'),
  friendRequest: (toUserId: string, message: string, srcApp?: 'wx' | 'qq') =>
    call<Record<string, never>>('friends', { method: 'POST', body: JSON.stringify({ action: 'request', toUserId, message, srcApp: srcApp ?? 'wx' }) }),
  friendRespond: (requestId: string, accept: boolean) =>
    call<Record<string, never>>('friends', { method: 'POST', body: JSON.stringify({ action: 'respond', requestId, accept }) }),
  friendDelete: (userId: string) =>
    call<Record<string, never>>('friends', { method: 'POST', body: JSON.stringify({ action: 'delete', userId }) }),

  // ---- 群 ----
  groups: () => call<{ groups: OnlineGroupInfo[] }>('groups'),
  groupCreate: (name: string, members: Array<Record<string, unknown>>) =>
    call<{ group: OnlineGroupInfo }>('groups', { method: 'POST', body: JSON.stringify({ action: 'create', name, members }) }),
  groupAddMember: (groupId: string, member: Record<string, unknown>) =>
    call<Record<string, never>>('groups', { method: 'POST', body: JSON.stringify({ action: 'addMember', groupId, member }) }),
  groupRemoveMember: (groupId: string, memberRowId: string) =>
    call<Record<string, never>>('groups', { method: 'POST', body: JSON.stringify({ action: 'removeMember', groupId, memberRowId }) }),
  groupUpdate: (groupId: string, patch: { name?: string; announcement?: string; avatar?: string }) =>
    call<Record<string, never>>('groups', { method: 'POST', body: JSON.stringify({ action: 'update', groupId, ...patch }) }),
  groupSetRole: (groupId: string, memberRowId: string, role: 'admin' | 'member') =>
    call<{ role: string }>('groups', { method: 'POST', body: JSON.stringify({ action: 'setRole', groupId, memberRowId, role }) }),
  /** v149 禁言/解禁（ms=0 解除） */
  groupMute: (groupId: string, memberRowId: string, ms: number) =>
    call<Record<string, never>>('groups', { method: 'POST', body: JSON.stringify({ action: 'mute', groupId, memberRowId, ms }) }),
  /** v149 转让群主（仅群主） */
  groupTransfer: (groupId: string, memberRowId: string) =>
    call<Record<string, never>>('groups', { method: 'POST', body: JSON.stringify({ action: 'transfer', groupId, memberRowId }) }),
  groupLeave: (groupId: string) =>
    call<{ dissolved?: boolean }>('groups', { method: 'POST', body: JSON.stringify({ action: 'leave', groupId }) }),

  // ---- 消息 ----
  history: (convKey: string, before?: string) =>
    call<{ messages: OnlineMsg[]; hasMore: boolean }>(
      `messages?convKey=${encodeURIComponent(convKey)}${before ? `&before=${before}` : ''}`,
    ),
  send: (payload: {
    convType: 'direct' | 'group' | 'listen';
    peerId?: string;
    groupId?: string;
    roomId?: string;
    kind?: string;
    content?: string;
    payload?: Record<string, unknown>;
  }) =>
    call<{ message: OnlineMsg }>('messages', { method: 'POST', body: JSON.stringify({ action: 'send', ...payload }) }),
  sendAi: (groupId: string, aiMemberId: string, kind: string, content: string, payload?: Record<string, unknown>) =>
    call<{ message: OnlineMsg }>('messages', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', convType: 'group', groupId, senderKind: 'ai', aiMemberId, kind, content, payload }),
    }),
  recall: (messageId: string) =>
    call<Record<string, never>>('messages', { method: 'POST', body: JSON.stringify({ action: 'recall', messageId }) }),
  /** v134 输入中（瞬时事件；服务端 SSE 直推对端，不落库） */
  typing: (convKey: string) =>
    call<Record<string, never>>('messages', { method: 'POST', body: JSON.stringify({ action: 'typing', convKey }) }),
  /** v134 已读回执（upsert 我的已读位 + SSE 通知对端） */
  markRead: (convKey: string) =>
    call<Record<string, never>>('messages', { method: 'POST', body: JSON.stringify({ action: 'read', convKey }) }),

  // ---- 资金卡 ----
  cardSend: (payload: {
    type: 'redpacket' | 'transfer' | 'familycard' | 'gift';
    convType: 'direct' | 'group';
    peerId?: string;
    groupId?: string;
    amount?: number;
    monthlyLimit?: number;
    relation?: string;
    note?: string;
    message?: string;
    targetMemberRowId?: string;
    payFrom?: string;
    /** 拼手气红包（群聊）：随机拆 count 份，每人限领一份 */
    mode?: 'lucky';
    count?: number;
    /** v135 实物礼物（type='gift'）：美团/淘宝买了送好友 */
    gift?: { source: 'meituan' | 'taobao'; title: string; image?: string; detail?: string; countLabel?: string; value?: number; note?: string };
  }) => call<{ message: OnlineMsg }>('cards', { method: 'POST', body: JSON.stringify({ action: 'send', ...payload }) }),
  cardOpen: (cardId: string) => call<{ amount: number; message?: OnlineMsg | null; receipt?: OnlineMsg | null }>('cards', { method: 'POST', body: JSON.stringify({ action: 'open', cardId }) }),
  cardAccept: (cardId: string) => call<{ amount?: number; message?: OnlineMsg | null; receipt?: OnlineMsg | null }>('cards', { method: 'POST', body: JSON.stringify({ action: 'accept', cardId }) }),
  /** v135 收下礼物（gift：pending → received，双方气泡同步「已收下」） */
  cardClaim: (cardId: string) => call<{ title: string; source: string }>('cards', { method: 'POST', body: JSON.stringify({ action: 'claim', cardId }) }),
  /** v135 卡片详情（亲属卡用量/礼物内容/红包进度） */
  cardDetail: (cardId: string) =>
    call<{ detail: {
      cardId: string; type: string; status: string; fromUserId: string; fromName: string; toName: string;
      amount: number; note: string; createdAt: string; openedAt: string | null;
      monthlyLimit?: number; relation?: string; usedThisMonth?: number; month?: string;
      source?: string; title?: string; image?: string; giftDetail?: string; countLabel?: string; claimedBy?: string;
      mode?: string; count?: number; takenDetail?: Array<{ name: string; amount: number }>;
    } }>('cards', { method: 'POST', body: JSON.stringify({ action: 'detail', cardId }) }),
  cardReject: (cardId: string) => call<Record<string, never>>('cards', { method: 'POST', body: JSON.stringify({ action: 'reject', cardId }) }),
  cardReturn: (cardId: string) => call<Record<string, never>>('cards', { method: 'POST', body: JSON.stringify({ action: 'return', cardId }) }),

  // ---- 钱包 ----
  wallet: () => call<OnlineWalletInfo & { ok: true }>('wallet'),
  /** v142 统一钱包：微信零钱变动同步（联机零钱/微信零钱同一账户；wxPatchBalance 桥接） */
  walletAdjust: (delta: number, kind: string, peer?: string) => call<{ balance: number }>('wallet', { method: 'POST', body: JSON.stringify({ action: 'adjust', delta, kind, peer }) }),

  // ---- 一起听 ----
  listen: () => call<{ room: OnlineListenRoom | null }>('listen'),
  listenInvite: async (peerId: string, song?: { songId?: string; songName?: string; artist?: string; cover?: string }) => {
    const r = await call<{ room: OnlineListenRoom }>('listen', { method: 'POST', body: JSON.stringify({ action: 'invite', peerId, ...song }) });
    // v4.9.36 主叫立即认领房间：不用等 12s sync / 对端接受后的 SSE 回声——
    // 邀请发出就会话列表即出现「一起听中」、音乐 App 同步引擎即刻接管（「点击没反应」根因）
    try {
      onListenInvited?.(r.room);
    } catch {
      /* 回调失败不影响主流程 */
    }
    return r;
  },
  listenAccept: (roomId: string) => call<{ room: OnlineListenRoom; receipt?: OnlineMsg }>('listen', { method: 'POST', body: JSON.stringify({ action: 'accept', roomId }) }),
  listenDecline: (roomId: string) => call<Record<string, never>>('listen', { method: 'POST', body: JSON.stringify({ action: 'decline', roomId }) }),
  listenState: (roomId: string, state: { songId?: string; songName?: string; artist?: string; cover?: string; positionSec?: number; isPlaying?: boolean }) =>
    call<Record<string, never>>('listen', { method: 'POST', body: JSON.stringify({ action: 'state', roomId, ...state }) }),
  listenLeave: (roomId: string) => call<{ ended?: boolean }>('listen', { method: 'POST', body: JSON.stringify({ action: 'leave', roomId }) }),

  // ---- v136 批次四：正在听的歌上报（好友列表/聊天页显示「正在听《xx》」） ----
  reportNowPlaying: (songName: string, artist?: string) =>
    call<Record<string, never>>('profile', { method: 'POST', body: JSON.stringify({ action: 'nowPlaying', songName, artist: artist ?? '' }) }),

  // ---- v136 批次五：联机朋友圈 ----
  moments: (before?: string) =>
    call<{ moments: OnlineMomentItem[]; hasMore: boolean }>(`moments${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  momentPublish: (payload: { text: string; images?: string[]; inviteAis?: Array<Record<string, unknown>> }) =>
    call<{ moment: OnlineMomentItem }>('moments', { method: 'POST', body: JSON.stringify({ action: 'publish', ...payload }) }),
  momentLike: (momentId: string) =>
    call<{ liked: boolean }>('moments', { method: 'POST', body: JSON.stringify({ action: 'like', momentId }) }),
  momentComment: (momentId: string, text: string) =>
    call<{ comment: OnlineMomentComment }>('moments', { method: 'POST', body: JSON.stringify({ action: 'comment', momentId, text }) }),
  momentDelete: (momentId: string) =>
    call<Record<string, never>>('moments', { method: 'POST', body: JSON.stringify({ action: 'delete', momentId }) }),
  /** AI 互动任务详情（发布者浏览器执行） */
  momentTask: (taskId: string) =>
    call<{
      task: { id: string; momentId: string };
      ai: { name: string; avatar: string; localCharId: string; snapshot: Record<string, unknown> };
      moment: { authorName: string; authorAvatar: string; text: string; images: string[]; createdAt: string };
      authorNickname: string;
    }>(`moments?taskId=${encodeURIComponent(taskId)}`),
  /** AI 互动结果回填（点赞 + 1~2 条评论） */
  momentAiInteract: (taskId: string, momentId: string, like: boolean, comments: string[]) =>
    call<Record<string, never>>('moments', { method: 'POST', body: JSON.stringify({ action: 'aiInteract', taskId, momentId, like, comments }) }),

  // ---- AI 任务 ----
  aiTask: (groupId: string, taskId: string) =>
    call<{
      task: { id: string; groupId: string; triggerMessageId: string };
      group: { id: string; name: string; announcement: string };
      members: OnlineGroupInfo['members'];
      messages: OnlineMsg[];
    }>(`ai?groupId=${encodeURIComponent(groupId)}&taskId=${encodeURIComponent(taskId)}`),
  aiDone: (taskId: string) => call<Record<string, never>>('ai', { method: 'POST', body: JSON.stringify({ action: 'done', taskId }) }),

  // ---- v138 真人通话 ----
  callInvite: (peerId: string, media: 'voice' | 'video') =>
    call<{ call: OnlineCallInfo; peer: { userId: string; nickname: string; avatar: string } }>('call', { method: 'POST', body: JSON.stringify({ action: 'invite', peerId, media }) }),
  callAccept: (callId: string) => call<Record<string, never>>('call', { method: 'POST', body: JSON.stringify({ action: 'accept', callId }) }),
  callReject: (callId: string) => call<Record<string, never>>('call', { method: 'POST', body: JSON.stringify({ action: 'reject', callId }) }),
  callCancel: (callId: string) => call<Record<string, never>>('call', { method: 'POST', body: JSON.stringify({ action: 'cancel', callId }) }),
  callEnd: (callId: string, durationSec: number, channel: 'relay' | 'p2p' | 'walkie') =>
    call<Record<string, never>>('call', { method: 'POST', body: JSON.stringify({ action: 'end', callId, durationSec, channel }) }),
  /** WebRTC 信令转发（v4.9.36 中继模式下已不再使用；保留兼容） */
  callSignal: (callId: string, data: Record<string, unknown>) =>
    call<Record<string, never>>('call', { method: 'POST', body: JSON.stringify({ action: 'signal', callId, data }) }),
  // ---- v4.9.36 中继实时语音/视频帧（SSE 直推对端，不落库） ----
  callVoiceChunk: (callId: string, chunk: string, seq: number) =>
    call<Record<string, never>>('call', { method: 'POST', body: JSON.stringify({ action: 'voice', callId, chunk, seq }) }),
  callVideoFrame: (callId: string, frame: string) =>
    call<Record<string, never>>('call', { method: 'POST', body: JSON.stringify({ action: 'vframe', callId, frame }) }),
  callList: (limit?: number) => call<{ calls: Array<OnlineCallInfo & { outgoing: boolean; peer: { userId: string; nickname: string; avatar: string } }> }>(`call${limit ? `?limit=${limit}` : ''}`),

  // ---- v138 会话设置（置顶/免打扰） ----
  convSettingsSet: (convKey: string, patch: Partial<OnlineConvSettings>) =>
    call<{ settings: Record<string, OnlineConvSettings> }>('convsettings', { method: 'POST', body: JSON.stringify({ convKey, ...patch }) }),

  // ---- v138 黑名单 ----
  blacklist: () => call<{ list: Array<{ userId: string; nickname: string; avatar: string; blockedAt: string }> }>('blacklist'),
  blacklistSet: (userId: string, block: boolean) =>
    call<Record<string, never>>('blacklist', { method: 'POST', body: JSON.stringify({ action: block ? 'block' : 'unblock', userId }) }),

  // ---- v138 收藏 ----
  favorites: () => call<{ favorites: OnlineFavoriteItem[] }>('favorites'),
  favoriteAdd: (msgId: string) => call<{ id: string }>('favorites', { method: 'POST', body: JSON.stringify({ msgId }) }),
  favoriteRemove: (id: string) => call<Record<string, never>>(`favorites?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // ---- v138 聊天全局搜（好友/群/聊天记录） ----
  chatSearch: (q: string) =>
    call<{
      friends: Array<{ userId: string; nickname: string; avatar: string }>;
      groups: Array<{ groupId: string; name: string; avatar: string }>;
      messages: Array<{ id: string; convKey: string; convType: string; convName: string; senderName: string; content: string; createdAt: string }>;
    }>(`search?q=${encodeURIComponent(q)}&scope=chat`),

  // ---- v4.9.44 联机游戏（跳一跳/斗地主） ----
  game: () => call<{ room: GameRoomView | null }>('game'),
  /** v4.9.57 斗地主首页底栏：我的战绩（最近已结束房间） */
  gameHistory: () => call<{ history: Array<Record<string, unknown>> }>('game?scope=history'),
  /** v4.9.57 斗地主首页底栏：联机好友排行榜（胜场/总积分） */
  gameLeaderboard: () => call<{ leaderboard: Array<Record<string, unknown>> }>('game?scope=leaderboard'),
  /** v4.9.62 跳一跳首页底栏：我的战绩（名次/得分/同桌） */
  gameJjHistory: () => call<{ history: Array<Record<string, unknown>> }>('game?scope=jj-history'),
  /** v4.9.62 跳一跳首页底栏：联机好友排行榜（胜场/单局最高/总分） */
  gameJjLeaderboard: () => call<{ leaderboard: Array<Record<string, unknown>> }>('game?scope=jj-leaderboard'),
  gameCall: (action: string, payload: Record<string, unknown> = {}) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action, ...payload }) }),
  gameCreate: (kind: 'jumpjump' | 'ddz' | 'gomoku' | 'drawguess' | 'undercover' | 'wordcards' | 'liarbar' | 'monopoly' | 'aeroplane') => call<{ room: GameRoomView }>('game', { method: 'POST', body: JSON.stringify({ action: 'create', kind }) }),
  gameInvite: (roomId: string, peerId: string) => call<Record<string, never>>('game', { method: 'POST', body: JSON.stringify({ action: 'invite', roomId, peerId }) }),
  gameAddAi: (roomId: string, member: Record<string, unknown>) =>
    call<{ room: GameRoomView; memberRowId: string }>('game', { method: 'POST', body: JSON.stringify({ action: 'addAi', roomId, member }) }),
  gameRemoveMember: (roomId: string, memberRowId: string) =>
    call<Record<string, never>>('game', { method: 'POST', body: JSON.stringify({ action: 'removeMember', roomId, memberRowId }) }),
  gameAccept: (roomId: string) => call<{ room: GameRoomView }>('game', { method: 'POST', body: JSON.stringify({ action: 'accept', roomId }) }),
  gameDecline: (roomId: string) => call<Record<string, never>>('game', { method: 'POST', body: JSON.stringify({ action: 'decline', roomId }) }),
  /** 开局；v4.9.119 size=房主所选人数（大富翁/骗子酒馆大厅：不满 N 人补陌生人 AI 到 N 人桌；不传照旧） */
  gameStart: (roomId: string, size?: number) => call<{ room: GameRoomView }>('game', { method: 'POST', body: JSON.stringify({ action: 'start', roomId, ...(size ? { size } : {}) }) }),
  gameRestart: (roomId: string) => call<{ room: GameRoomView }>('game', { method: 'POST', body: JSON.stringify({ action: 'restart', roomId }) }),
  gameJumpScore: (roomId: string, score: number) =>
    call<Record<string, never>>('game', { method: 'POST', body: JSON.stringify({ action: 'jumpScore', roomId, score }) }),
  /** v4.9.60 跳一跳回合制行动上报：跳中(hit=true, blockIdx=落点, score=累计) / 出局(hit=false) */
  gameJjJump: (roomId: string, memberRowId: string, hit: boolean, blockIdx: number, score: number) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'jjJump', roomId, memberRowId, hit, blockIdx, score }) }),
  gameAiScore: (roomId: string, memberRowId: string, score: number, finished: boolean) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'aiScore', roomId, memberRowId, score, finished }) }),
  gameFinishRun: (roomId: string) => call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'finishRun', roomId }) }),
  gameDdzBid: (roomId: string, memberRowId: string, bid: number) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'ddzBid', roomId, memberRowId, bid }) }),
  gameDdzPass: (roomId: string, memberRowId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'ddzPass', roomId, memberRowId }) }),
  gameDdzPlay: (roomId: string, memberRowId: string, cards: number[]) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'ddzPlay', roomId, memberRowId, cards }) }),
  /** v4.9.65 五子棋：我的战绩（胜/负/平/手数） */
  gameGmHistory: () => call<{ history: Array<Record<string, unknown>> }>('game?scope=gomoku-history'),
  /** v4.9.65 五子棋：联机好友排行榜（胜场/积分/平局） */
  gameGmLeaderboard: () => call<{ leaderboard: Array<Record<string, unknown>> }>('game?scope=gomoku-leaderboard'),
  /** v4.9.65 五子棋落子（本人或 AI 归属人代报） */
  gameGmMove: (roomId: string, memberRowId: string, x: number, y: number) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'gmMove', roomId, memberRowId, x, y }) }),
  // ---------- v4.9.66 你画我猜（选边/挑词/笔迹/猜词/轮转） ----------
  /** 选边：想画还是想猜（AI 归属人可代选） */
  gameDgRole: (roomId: string, rowId: string, pref: 'draw' | 'guess') =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgRole', roomId, rowId, pref }) }),
  /** 画者从 3 个候选词挑一个（AI 归属人可代挑） */
  gameDgPickWord: (roomId: string, rowId: string, index: number) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgPickWord', roomId, rowId, index }) }),
  /** 画者落一笔（笔迹广播；v4.9.67 c 支持自定义 hex 色、w 支持像素级线宽） */
  gameDgStroke: (roomId: string, stroke: { c: number | string; w: number; p: number[] }) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgStroke', roomId, stroke }) }),
  /** 画者撤销/清空 */
  gameDgDrawOps: (roomId: string, op: 'undo' | 'clear') =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgDrawOps', roomId, op }) }),
  /** AI 画者上交生成的涂鸦图（data URL） */
  gameDgImage: (roomId: string, img: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgImage', roomId, img }) }),
  /** v4.9.67 画者发提示词（drawing 阶段专属；画完后正常聊天） */
  gameDgHint: (roomId: string, text: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgHint', roomId, text }) }),
  /** 轮到谁猜谁猜（错/过服务端顺延；接近不换人） */
  gameDgGuess: (roomId: string, rowId: string, text: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgGuess', roomId, rowId, text }) }),
  /** 当前猜者说过（换下家） */
  gameDgPass: (roomId: string, rowId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgPass', roomId, rowId }) }),
  /** 阶段超时（服务端验 phaseAt：roles 补位/wordPick 代挑/drawing 收流） */
  gameDgTimeup: (roomId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgTimeup', roomId }) }),
  /** reveal → 开下一轮（画者按座位轮换） */
  gameDgNext: (roomId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgNext', roomId }) }),
  /** 房主等待房设置自定义词库（逗号/换行分隔） */
  gameDgBank: (roomId: string, words: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'dgBank', roomId, words }) }),
  // ---------- v4.9.70 谁是卧底（描述/投票/看门狗/下一轮） ----------
  /** 大厅配置（v4.9.74 机主令：平民/卧底/白板人数 + 随机/自定义词池；仅房主等待房可改。
   *  wordA/wordB 旧口径已退役成可选（词池 wordPool 接棒，服务端缺省按空串兼容旧房态） */
  gameUcConfig: (roomId: string, cfg: { civilians: number; undercover: number; blanks: number; custom: boolean; wordA?: string; wordB?: string; wordPool?: string }) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'ucConfig', roomId, ...cfg }) }),
  /** 匹配补位（v4.9.71 机主令「邀请好友可以邀请一个人，然后匹配陌生人」：按配置总人数拉 AI 上桌） */
  gameUcFill: (roomId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'ucFill', roomId }) }),
  /** 轮到的人描述一句话（≤40 字，不能含自己的词；AI 归属人可代说） */
  gameUcDescribe: (roomId: string, rowId: string, text: string, passed = false) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'ucDescribe', roomId, rowId, text, passed }) }),
  /** 投票（targetRowId=投谁；AI 归属人可代投） */
  gameUcVote: (roomId: string, rowId: string, targetRowId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'ucVote', roomId, rowId, targetRowId }) }),
  /** 阶段超时看门狗（deal→describe / describe 替跳 / vote 弃票 / reveal 开下一轮）；
   *  v4.9.73 机主令「讨论可以跳过直接投票」：force=true 时 discuss 阶段免计时直接收口进 vote */
  gameUcTimeup: (roomId: string, force = false) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'ucTimeup', roomId, force: force ? 1 : 0 }) }),
  /** reveal → 开下一轮/收局（任何存活成员可点） */
  gameUcNext: (roomId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'ucNext', roomId }) }),
  gameLeave: (roomId: string) => call<{ ended?: boolean }>('game', { method: 'POST', body: JSON.stringify({ action: 'leave', roomId }) }),
  /** 匹配陌生人；v4.9.118 size=目标人数（2/3/4/5/6 或自定义 2~12；缺省回落注册表 matchSize）——
   *  返回 size=生效人数 / max=该游戏可自选上限（2 人档不足 3 人成局等提示用） */
  gameMatch: (kind: 'jumpjump' | 'ddz' | 'gomoku' | 'drawguess' | 'undercover' | 'wordcards' | 'liarbar' | 'monopoly' | 'aeroplane', size?: number) =>
    call<{ queued?: boolean; players?: number; room?: GameRoomView; size?: number; max?: number }>('game', { method: 'POST', body: JSON.stringify({ action: 'match', kind, ...(size ? { size } : {}) }) }),
  /** 某游戏各档人数的排队人数（v4.9.119 人数选择器 / 匹配浮层轮询）：{ "3": 2, "6": 1 } */
  gameMatchQueues: (kind: 'jumpjump' | 'ddz' | 'gomoku' | 'drawguess' | 'undercover' | 'wordcards' | 'liarbar' | 'monopoly' | 'aeroplane') =>
    call<{ queues: Record<string, number> }>(`game?scope=match-queues&kind=${encodeURIComponent(kind)}`),
  /** 取消匹配（服务端把我在所有队列里的条目全摘掉，不必带人数） */
  gameCancelMatch: (kind: 'jumpjump' | 'ddz' | 'gomoku' | 'drawguess' | 'undercover' | 'wordcards' | 'liarbar' | 'monopoly' | 'aeroplane', size?: number) =>
    call<Record<string, never>>('game', { method: 'POST', body: JSON.stringify({ action: 'cancelMatch', kind, ...(size ? { size } : {}) }) }),
  // ---------- v4.9.113 骗子酒馆 v3（扣牌/质疑/过/开枪/看门狗） ----------
  /** 扣着打 1-3 张牌（cards 里的每张必须在自己手里；AI 归属人可代打） */
  gameLbPlay: (roomId: string, memberRowId: string, cards: Array<'J' | 'Q' | 'K' | 'R'>) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'lbPlay', roomId, memberRowId, cards }) }),
  /** 质疑上一位的牌（翻牌验牌：有假牌=出牌者自射一枪；全真=质疑者自射一枪） */
  gameLbChallenge: (roomId: string, memberRowId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'lbChallenge', roomId, memberRowId }) }),
  /** 过（只能手牌空了才许过；活人各过一轮 → 重新发牌） */
  gameLbPass: (roomId: string, memberRowId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'lbPass', roomId, memberRowId }) }),
  /** 朝自己开一枪（判错者本人按；AI 归属人代按） */
  gameLbPull: (roomId: string, memberRowId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'lbPull', roomId, memberRowId }) }),
  /** 阶段超时看门狗（playing 75s 代出/代过；roulette 16s 代开枪） */
  gameLbTimeup: (roomId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'lbTimeup', roomId }) }),
  /** v4.9.114 词卡回合看门狗（building 60s 系统代拼 / voting 30s 没投的算赞成计票轮转） */
  gameWcTimeup: (roomId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'wcTimeup', roomId }) }),
  /** v4.9.114 跳一跳回合看门狗（45s 不跳系统代跳一跳） */
  gameJjTimeup: (roomId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'jjTimeup', roomId }) }),
  // ---------- v4.9.117 大富翁（掷骰/买地/建房/出狱/看门狗） ----------
  /** 掷两颗骰子（双骰再掷一次；三连双骰进监狱；监狱内掷双骰出狱） */
  gameMonoRoll: (roomId: string, memberRowId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'monoRoll', roomId, memberRowId }) }),
  /** 停在无主地：买 / 不买（want=false 不买；本桌不拍卖） */
  gameMonoBuy: (roomId: string, memberRowId: string, want: boolean) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'monoBuy', roomId, memberRowId, want }) }),
  /** 建房（集齐全套同色地才可；均匀建房；tile=格号；5=旅馆） */
  gameMonoBuild: (roomId: string, memberRowId: string, tile: number) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'monoBuild', roomId, memberRowId, tile }) }),
  /** 出狱（how='pay' 交 50 / 'card' 用出狱卡） */
  gameMonoJail: (roomId: string, memberRowId: string, how: 'pay' | 'card') =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'monoJail', roomId, memberRowId, how }) }),
  /** 大富翁回合看门狗（turn 45s 代掷 / buy 20s 代不买） */
  gameMonoTimeup: (roomId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'monoTimeup', roomId }) }),
  /** 游戏房内聊天（真人发送） */
  gameChatSend: (roomId: string, kind: string, content: string, payload?: Record<string, unknown>) =>
    call<{ message: OnlineMsg }>('messages', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', convType: 'game', roomId, kind, content, payload }),
    }),
  /** 游戏房内 AI 代发（归属人浏览器执行完 LLM 后代发） */
  gameChatSendAi: (roomId: string, aiMemberId: string, kind: string, content: string, payload?: Record<string, unknown>) =>
    call<{ message: OnlineMsg }>('messages', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', convType: 'game', roomId, senderKind: 'ai', aiMemberId, kind, content, payload }),
    }),
};
