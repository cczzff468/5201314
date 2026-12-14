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
  gameCreate: (kind: 'jumpjump' | 'ddz' | 'gomoku' | 'truthdare') => call<{ room: GameRoomView }>('game', { method: 'POST', body: JSON.stringify({ action: 'create', kind }) }),
  gameInvite: (roomId: string, peerId: string) => call<Record<string, never>>('game', { method: 'POST', body: JSON.stringify({ action: 'invite', roomId, peerId }) }),
  gameAddAi: (roomId: string, member: Record<string, unknown>) =>
    call<{ room: GameRoomView; memberRowId: string }>('game', { method: 'POST', body: JSON.stringify({ action: 'addAi', roomId, member }) }),
  gameRemoveMember: (roomId: string, memberRowId: string) =>
    call<Record<string, never>>('game', { method: 'POST', body: JSON.stringify({ action: 'removeMember', roomId, memberRowId }) }),
  gameAccept: (roomId: string) => call<{ room: GameRoomView }>('game', { method: 'POST', body: JSON.stringify({ action: 'accept', roomId }) }),
  gameDecline: (roomId: string) => call<Record<string, never>>('game', { method: 'POST', body: JSON.stringify({ action: 'decline', roomId }) }),
  gameStart: (roomId: string) => call<{ room: GameRoomView }>('game', { method: 'POST', body: JSON.stringify({ action: 'start', roomId }) }),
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
  /** v4.9.65 真心话大冒险：转盘（服务端定「谁+真心话/大冒险」） */
  gameTdSpin: (roomId: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'tdSpin', roomId }) }),
  /** v4.9.65 真心话大冒险：出题 AI 归属人升级题目（每轮一次） */
  gameTdQuestion: (roomId: string, question: string) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: 'tdQuestion', roomId, question }) }),
  /** v4.9.65 真心话大冒险：被抽中者作答/放弃（skipped=true 服务端配惩罚） */
  gameTdAnswer: (roomId: string, rowId: string, answer: string, skipped?: boolean) =>
    call<Record<string, unknown>>('game', { method: 'POST', body: JSON.stringify({ action: skipped ? 'tdSkip' : 'tdAnswer', roomId, rowId, answer }) }),
  gameLeave: (roomId: string) => call<{ ended?: boolean }>('game', { method: 'POST', body: JSON.stringify({ action: 'leave', roomId }) }),
  gameMatch: (kind: 'jumpjump' | 'ddz' | 'gomoku' | 'truthdare') =>
    call<{ queued?: boolean; players?: number; room?: GameRoomView }>('game', { method: 'POST', body: JSON.stringify({ action: 'match', kind }) }),
  gameCancelMatch: (kind: 'jumpjump' | 'ddz' | 'gomoku' | 'truthdare') =>
    call<Record<string, never>>('game', { method: 'POST', body: JSON.stringify({ action: 'cancelMatch', kind }) }),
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
