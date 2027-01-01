/**
 * 联机功能共享类型（客户端与服务端 JSON 口径；不含运行时逻辑）。
 */
import type { UcView } from '@/lib/games/undercover';
import type { MonoFlow, MonoTradeOffer } from '@/lib/games/monopoly-core';
import type { ApState } from '@/lib/games/aeroplane-core';

export interface OnlineProfileInfo {
  userId: string;
  nickname: string;
  avatar: string;
  /** v140 头像跟随平台：本机各 App 账号头像（对方设备自动同步；App 内展示对应槽位，没设置回退 avatar） */
  wxAvatar?: string;
  qqAvatar?: string;
  infoAvatar?: string;
  musicAvatar?: string;
  /** v146 名字跟随平台：本机微信/QQ 里的显示名（对方设备自动同步；App 内展示对应槽位，改名后跟随） */
  wxNickname?: string;
  qqNickname?: string;
  signature: string;
  searchCode: string;
  /** v144 联机 ID = 账号：登录账号（用户名/邮箱前缀）——「玩家ID」退役，展示与搜索统一走它 */
  account?: string;
  /** v4.9.38 真实距离（联机一起听）：我的位置授权态 + 粗坐标（~1km 精度，只用于算相距公里数） */
  lat?: number | null;
  lng?: number | null;
  locShared?: boolean;
  locSharedAt?: string | null;
  lastSeenAt: string;
}

/** v140 头像跟随平台：按 App 槽位取头像（微信→wxAvatar、QQ→qqAvatar、信息→infoAvatar、一起听→musicAvatar）。
 *  v149 兜底链（机主令「头像跟随」）：目标槽位没设置 → 依次兑底其它槽位（先微信、再QQ、再信息/音乐）→
 *  最后全局档案头像——对方只要在任何 App 里设置过头像，所有界面（发起群聊/一起听/分享/通话）
 *  都显示那颗头像，不再出现灰剪影「没跟随」。 */
export function platformAvatar(
  p: Pick<OnlineProfileInfo, 'avatar' | 'wxAvatar' | 'qqAvatar' | 'infoAvatar' | 'musicAvatar'> | null | undefined,
  app: 'wx' | 'qq' | 'info' | 'music'
): string {
  if (!p) return '';
  const order = app === 'wx'
    ? ['wxAvatar', 'qqAvatar', 'infoAvatar', 'musicAvatar']
    : app === 'qq'
    ? ['qqAvatar', 'wxAvatar', 'infoAvatar', 'musicAvatar']
    : app === 'info'
    ? ['infoAvatar', 'wxAvatar', 'qqAvatar', 'musicAvatar']
    : ['musicAvatar', 'wxAvatar', 'qqAvatar', 'infoAvatar'];
  for (const k of order) {
    const v = p[k as keyof typeof p];
    if (v) return v;
  }
  return p.avatar || '';
}

/** v146 名字跟随平台：按 App 槽位取昵称（微信→wxNickname、QQ→qqNickname；未设置回退全局昵称）。
 *  与 platformAvatar 同款口径：对方设备把自己的微信/QQ 显示名同步到档案槽位，改名后跟随 */
export function platformName(
  p: Pick<OnlineProfileInfo, 'nickname' | 'wxNickname' | 'qqNickname'> | null | undefined,
  app: 'wx' | 'qq'
): string {
  if (!p) return '';
  const slot = (app === 'qq' ? p.qqNickname : p.wxNickname)?.trim();
  return slot || (p.nickname ?? '').trim();
}

export interface OnlineFriendInfo extends OnlineProfileInfo {
  online: boolean;
  /** v146 好友来源 App：这对好友在哪个 App 里加的（wx|qq）——单聊会话只出现在该 App，
 *   名字/头像也优先用该 App 的槽位（在微信里加的 → 显示 TA 的微信名/微信头像） */
  srcApp?: 'wx' | 'qq';
  /** v134 亲密度：累计互发消息数（等级用）；连续聊天天数；相识起点 */
  msgCount?: number;
  streakDays?: number;
  firstMsgAt?: string | null;
  /** v136 批次四：正在听的歌（"歌名|歌手"，30s 内有效；空=没在听） */
  nowPlaying?: string;
}

/** v134 亲密度等级（按累计互发消息数分档）：
 *  0 一面之缘 / 30 点头之交 / 100 渐入佳境 / 300 心照不宣 / 800 默契挚友 / 2000 灵魂共鸣 */
export const INTIMACY_TIERS: Array<{ min: number; level: number; name: string }> = [
  { min: 0, level: 1, name: '一面之缘' },
  { min: 30, level: 2, name: '点头之交' },
  { min: 100, level: 3, name: '渐入佳境' },
  { min: 300, level: 4, name: '心照不宣' },
  { min: 800, level: 5, name: '默契挚友' },
  { min: 2000, level: 6, name: '灵魂共鸣' },
];

/** 亲密度档位计算（返回等级/名称/到下一档进度 0~1；满级时 progress=1） */
export function intimacyOf(msgCount: number | null | undefined): { level: number; name: string; next: number; progress: number } {
  const n = Math.max(0, Math.floor(msgCount ?? 0));
  let idx = 0;
  for (let i = INTIMACY_TIERS.length - 1; i >= 0; i--) {
    if (n >= INTIMACY_TIERS[i].min) { idx = i; break; }
  }
  const cur = INTIMACY_TIERS[idx];
  const nextTier = INTIMACY_TIERS[idx + 1] ?? null;
  const progress = nextTier ? Math.min(1, (n - cur.min) / (nextTier.min - cur.min)) : 1;
  return { level: cur.level, name: cur.name, next: nextTier ? nextTier.min : cur.min, progress };
}

export interface OnlineFriendRequest {
  id: string;
  direction: 'in' | 'out';
  message: string;
  createdAt: string;
  /** v4.9.35 申请状态（含已处理行 = 添加历史）：pending 待处理 / accepted 已添加 / rejected 已拒绝 */
  status?: 'pending' | 'accepted' | 'rejected';
  /** 申请来源 App（头像/昵称跟随平台） */
  srcApp?: 'wx' | 'qq';
  user: {
    userId: string;
    nickname: string;
    avatar: string;
    searchCode: string;
    account?: string;
    wxAvatar?: string;
    qqAvatar?: string;
    wxNickname?: string;
    qqNickname?: string;
    /** 服务端按 srcApp 兑底好的展示头像（槽位链回退） */
    displayAvatar?: string;
  };
}

export interface OnlineCharSnapshot {
  gender?: string | null;
  age?: string | null;
  height?: string | null;
  weight?: string | null;
  occupation?: string | null;
  company?: string | null;
  region?: string | null;
  persona?: string | null;
  background?: string | null;
  expressStyle?: string | null;
  customRules?: string | null;
  relation?: string | null;
  birthday?: string | null;
  nickname?: string | null;
}

export interface OnlineMemberInfo {
  id: string;
  kind: 'user' | 'ai';
  userId: string | null;
  name: string;
  avatar: string;
  ownerUserId: string | null;
  localCharId: string | null;
  role: 'owner' | 'admin' | 'member';
  /** v149 群禁言到期时间（null/过去 = 未禁言；群管理对普通成员设置） */
  mutedUntil?: string | null;
  snapshot?: OnlineCharSnapshot;
}

export interface OnlineGroupInfo {
  id: string;
  name: string;
  avatar: string;
  ownerId: string;
  announcement: string;
  createdAt: string;
  members: OnlineMemberInfo[];
}

export type OnlineMsgKind =
  | 'text' | 'image' | 'voice' | 'sticker' | 'redpacket' | 'transfer' | 'familycard'
  | 'listeninvite' | 'sharecard' | 'giftcard' | 'system'
  /** v137 全功能对齐：X论坛帖子分享卡（快照落 payload，收方点开看全文/发方跳论坛） */
  | 'forumcard'
  /** v137 全功能对齐：歌曲分享卡（网易云/QQ/酷狗公共曲库，双方都可点播） */
  | 'song'
  /** v137 全功能对齐：拍一拍（居中胶囊行，双方各自渲染视角文案） */
  | 'pat'
  /** v138：位置分享（静态位置卡 + 实时位置上报；收发双方点开看地图） */
  | 'location'
  /** v138：通话记录卡（服务端 finalizeCall 生成；点按重拨） */
  | 'callcard'
  /** v4.9.57：游戏邀请卡（斗地主/跳一跳；点卡片 → 接受并直接进房间界面） */
  | 'gamecard'
  /** v4.9.67：你画我猜画者提示词（画中专属通道，AI 猜者当线索用） */
  | 'hint';

export interface OnlineMsg {
  id: string;
  convType: 'direct' | 'group' | 'listen' | 'game';
  convKey: string;
  senderId: string;
  senderKind: 'user' | 'ai' | 'system';
  senderName: string;
  senderAvatar: string;
  kind: OnlineMsgKind;
  content: string;
  payload: Record<string, unknown> & {
    /** v4.9.57 游戏邀请卡：gameKind/roomNo（roomId 已在下方 listeninvite 段定义；点卡片 → 接受邀请并进房间）；
     *  v4.9.66 四款：跳一跳/斗地主/五子棋/你画我猜；v4.9.70 五款：+谁是卧底（见 lib/games/game-kinds） */
    gameKind?: 'ddz' | 'jumpjump' | 'gomoku' | 'drawguess' | 'undercover';
    roomNo?: string;
    /** image */
    img?: string;
    /** voice（v136 批次二）：语音 data URL（audio/webm|mp4|mpeg）+ 时长秒 */
    voice?: string;
    dur?: number;
    /** sticker（v136 批次二）：站内贴纸静态资源路径（/wechat-emojis/...）+ 中文名 */
    sticker?: string;
    meaning?: string;
    /** redpacket / transfer */
    cardId?: string;
    amount?: number;
    status?: string;
    fromName?: string;
    note?: string;
    targetLabel?: string;
    openedBy?: string;
    /** familycard */
    monthlyLimit?: number;
    relation?: string;
    message?: string;
    /** listeninvite */
    roomId?: string;
    songName?: string;
    artist?: string;
    /** sharecard / giftcard */
    tag?: string;
    title?: string;
    subtitle?: string;
    image?: string;
    countLabel?: string;
    /** giftcard（v135）*/
    source?: string;
    detail?: string;
    value?: number;
    claimedBy?: string;
    orderId?: string;
    inTransit?: boolean;
    /** v137 文本引用回复（长按消息「引用」后发送时带上）：name=被引用人，content=摘录，id=源消息 */
    quote?: { name: string; content: string; id?: string };
    /** v137 forumcard：X论坛帖子快照（收方没有发方的本地论坛库，卡片直接渲染快照） */
    pid?: string;
    author?: string;
    snippet?: string;
    /** 帖子正文（发送时截到 600 字，收方详情弹层全文展示） */
    body?: string;
    likes?: number;
    commentCount?: number;
    mediaCount?: number;
    /** v137 song：歌曲分享（songId+platform 为公共曲库 id，收方设备可直接点播；
     *  歌名/歌手复用 listeninvite 的 songName/artist 字段） */
    songId?: number;
    cover?: string;
    platform?: string;
    /** v137 pat：拍一拍后缀文案（"的肩膀""的小脑袋"等；缺省裸拍） */
    patText?: string;
    /** 拍一拍目标名（发送方视角写死，收方按 senderName 渲染） */
    patTarget?: string;
    /** v138 位置分享：WGS84 坐标 + 地点名/地址；live=实时位置（每条带最新坐标） */
    lat?: number;
    lng?: number;
    name?: string;
    addr?: string;
    live?: boolean;
    /** v138 语音：实时转写文本（录音期间 Web Speech 并行识别）+ 对讲模式标记 */
    transcript?: string;
    walkie?: boolean;
    /** v138 callcard：通话卡（media/duration/callerName + callId；status 复用上方红包/转账的同名字段） */
    media?: string;
    duration?: number;
    callerName?: string;
    callId?: string;
    channel?: string;
  };
  recalled?: boolean;
  createdAt: string;
}

export interface OnlineWalletBill {
  id: string;
  kind: string;
  amount: number;
  peerName: string;
  createdAt: string;
}

/** v135 收到的礼物（实物心意：好友在自己美团/淘宝买了送我的） */
export interface OnlineReceivedGift {
  id: string;
  cardId: string;
  fromUserId: string;
  fromNickname: string;
  source: string;
  title: string;
  image: string;
  countLabel: string;
  value: number;
  note: string;
  createdAt: string;
}

export interface OnlineFamilyCardInfo {
  id: string;
  cardId: string;
  fromUserId: string;
  monthlyLimit: number;
  used: number;
  relation: string;
}

/** v148 我送出的联机亲属卡（微信钱包「我赠送的」合并展示） */
export interface OnlineSentFamilyCardInfo {
  id: string;
  cardId: string;
  toUserId: string;
  toNickname: string;
  toAvatar: string | null;
  monthlyLimit: number;
  used: number;
  relation: string;
  status: string;
  createdAt: string;
}

export interface OnlineWalletInfo {
  balance: number;
  lastClaimAt: string | null;
  claimedToday?: boolean;
  dailyAmount?: number;
  familyCards?: OnlineFamilyCardInfo[];
  sentFamilyCards?: OnlineSentFamilyCardInfo[];
  receivedGifts?: OnlineReceivedGift[];
  bills?: OnlineWalletBill[];
}

export interface OnlineListenRoom {
  id: string;
  hostId: string;
  peerId: string;
  /** v136 批次四：3 人以上时新增成员（不含 host 与初代 peer；老双人房为空数组） */
  members?: Array<{ userId: string; nickname: string; avatar: string; accepted: boolean }>;
  songId: string;
  songName: string;
  artist: string;
  cover: string;
  platform: string;
  positionSec: number;
  isPlaying: boolean;
  anchorAt: string;
  status: 'active' | 'ended';
  peerAccepted: boolean;
  createdAt: string;
}

export interface OnlineAiTask {
  id: string;
  groupId: string;
  triggerMessageId: string;
}

/** v136 批次五：联机朋友圈动态（我+好友的流） */
export interface OnlineMomentComment {
  id: string;
  authorKind: 'user' | 'ai';
  /** v147 评论者 id（真人=userId、AI=ai- 前缀）：客户端按备注解析展示名 */
  authorId?: string;
  authorName: string;
  authorAvatar: string;
  text: string;
  createdAt: string;
}

export interface OnlineMomentItem {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  text: string;
  images: string[];
  createdAt: string;
  mine: boolean;
  likedByMe: boolean;
  /** v147 点赞者带 userId（真人=userId、AI=ai- 前缀）：客户端按备注解析展示名 */
  likes: Array<{ name: string; isAi: boolean; userId?: string }>;
  comments: OnlineMomentComment[];
}

export function directKey(me: string, peer: string): string {
  return `d:${me < peer ? me : peer}:${me < peer ? peer : me}`;
}

export function groupKey(groupId: string): string {
  return `g:${groupId}`;
}

export function listenKey(roomId: string): string {
  return `l:${roomId}`;
}

// ---------------- v138 真人通话 / 会话设置 / 收藏 ----------------

/** 通话记录（通话记录页 + 通话卡渲染共用口径） */
export interface OnlineCallInfo {
  id: string;
  convKey: string;
  callerId: string;
  calleeId: string;
  media: 'voice' | 'video';
  status: 'ringing' | 'active' | 'ended' | 'rejected' | 'cancelled' | 'missed' | 'busy';
  channel: string;
  durationSec: number;
  createdAt: string;
  acceptedAt: string | null;
  endedAt: string | null;
  /** 通话记录页附加：是否呼出 + 对端信息 */
  outgoing?: boolean;
  peer?: { userId: string; nickname: string; avatar: string };
}

/** 会话设置（置顶/免打扰/不显示该聊天） */
export interface OnlineConvSettings {
  pinned: boolean;
  muted: boolean;
  /** v146 不显示该聊天/删除该聊天（新消息到达自动取消） */
  hidden?: boolean;
}

/** 收藏项（快照） */
export interface OnlineFavoriteItem {
  id: string;
  createdAt: string;
  msgId?: string;
  convType?: string;
  convKey?: string;
  kind?: string;
  content?: string;
  senderName?: string;
  senderAvatar?: string;
  payload?: Record<string, unknown>;
  msgCreatedAt?: string;
}

/** v4.9.44 游戏房间视图（个性化：斗地主手牌只带本人/我代跑的 AI） */
export interface GameMemberView {
  id: string;
  seat: number;
  kind: 'user' | 'ai';
  /** v4.9.50 联机好友头像/名字跟随全局：真人成员的 userId（前端据此在好友列表解析
   *  platformAvatar 槽位链头像 + 备注名，资料变化实时跟随，不用入房时的快照） */
  userId: string | null;
  name: string;
  avatar: string;
  score: number;
  finished: boolean;
  isMe: boolean;
  /** AI 归属我（我浏览器代跑回合） */
  mine: boolean;
  localCharId: string | null;
  snapshot: Record<string, unknown> | null;
}

export interface GameDdzView {
  phase: 'bidding' | 'playing' | 'ended';
  landlordMemberRowId: string;
  turnMemberRowId: string;
  lastPlay: { memberRowId: string; name: string; type: string; rank: number; len: number; cards: number[] } | null;
  passes: number;
  multiplier: number;
  baseUnit: number;
  bombCount: number;
  handLens: number[];
  /** v4.9.49 叫抢制：-1=未表态 0=不叫/不抢 1=叫地主 2=抢地主 */
  bids: number[];
  /** v4.9.51 加倍表态：-1=未表态 0=不加倍 1=加倍（只有农民） */
  doubles: number[];
  /** v4.9.49/51 叫抢加倍阶段：call=轮流叫地主；rob=其余两家轮流抢；double=定地主后两个农民依次加倍 */
  bidStage: 'call' | 'rob' | 'double';
  /** v4.9.49/51 叫/抢/加倍表态流水（座位气泡用） */
  bidLog: Array<{ memberRowId: string; act: number; stage: 'call' | 'rob' | 'double' }>;
  playedCounts: number[];
  /** v4.9.51 原始历史序号（未截断）：回合守卫键唯一性数据源（视图 history 截断后长度会饱和） */
  histSeq: number;
  result: { winner: number; landlordWon: boolean; scores: number[]; spring: boolean; antiSpring: boolean } | null;
  bottom: number[];
  history: Array<{ memberRowId: string; type: string; rank: number; len: number; cards: number[]; at: number }>;
  seatKeys: string[];
  redeal: number;
  seed: string;
}

/** v4.9.60 跳一跳回合制房态（服务端 stateJson 下发） */
export interface GameJumpView {
  /** 当前行动座位（memberRowId） */
  turnRowId: string;
  /** v4.9.114 回合看门狗计时起点（jjTimeup 权威校验用） */
  phaseAt: number;
  /** 各玩家棋子位：块号 / 累计分 / 出局与否（按座位序） */
  players: Array<{ rowId: string; blockIdx: number; score: number; dead: boolean }>;
}

/** v4.9.65 五子棋房态（棋盘公开信息） */
export interface GameGomokuView {
  phase: 'playing' | 'ended';
  /** 225 字符棋盘（'0'空/'1'黑/'2'白） */
  board: string;
  /** 当前行动座位（0/1） */
  turnSeat: number;
  /** 总手数 */
  moves: number;
  /** 最后一手扁平下标（null=空盘） */
  lastMove: number | null;
  /** -1=平局/无 0/1=胜方座位 */
  winner: number;
  /** 连五线 5+ 扁平下标 */
  winLine: number[] | null;
}

/** v4.9.66 你画我猜轮次态（服务端 stateJson 下发；word/candidates 只定向发给画者） */
export interface GameDgView {
  phase: 'roles' | 'wordPick' | 'drawing' | 'reveal';
  round: number;
  drawerRowId: string | null;
  prefs: Record<string, 'draw' | 'guess'>;
  diceSeq: number;
  diceRowId: string | null;
  /** 词面提示（猜的人看）；word 只在画者视图里非空 */
  wordHint: string | null;
  word: string | null;
  candidates: Array<{ w: string; c: string }>;
  /** v4.9.67：c 为调色板下标（number）或 #rrggbb 自定义色（string） */
  strokes: Array<{ c: number | string; w: number; p: number[] }>;
  drawerImg: string | null;
  guesserRowId: string | null;
  guessSeq: number;
  /** v4.9.68 抢答制：本轮已点「过」的成员 rowId（画者除外；全员过提前亮词） */
  passes: string[];
  wrongs: Array<{ rowId: string; text: string }>;
  roundLog: Array<{ round: number; word: string; drawerName: string; winnerName: string | null; at: number }>;
  turnSeq: number;
  phaseAt: number;
  customCount: number;
}

export interface GameRoomView {
  id: string;
  kind: 'jumpjump' | 'ddz' | 'gomoku' | 'drawguess' | 'undercover' | 'wordcards' | 'liarbar' | 'monopoly' | 'aeroplane';
  status: 'waiting' | 'playing' | 'ended';
  hostUserId: string;
  isMatch: boolean;
  seed: string;
  resultJson: Record<string, unknown>;
  members: GameMemberView[];
  ddz: GameDdzView | null;
  jj: GameJumpView | null;
  gm: GameGomokuView | null;
  dg: GameDgView | null;
  /** v4.9.70 谁是卧底轮次态（wordForMe/myRole 只定向发给本人 + 归属我的 AI；
  *  词对全貌/全员身份只在终局下发） */
  uc: UcView | null;
  /** v4.9.107 词卡组句联机轮次态（共享手牌无隐藏信息，全量下发；
   *  v4.9.114 加 phaseAt/turnSeq——回合看门狗计时起点与广播守卫键） */
  wc: {
    round: number;
    totalTurns: number;
    builderRowId: string;
    builderName: string;
    turnOrder: string[];
    hand: Array<{ id: string; ch: string; type: 'word' | 'punct' }>;
    targetIds: string[];
    stage: 'building' | 'voting';
    sentence: string;
    votes: Record<string, boolean>;
    scores: Record<string, number>;
    made: Array<{ text: string; byName: string; gain: number }>;
    phaseAt: number;
    turnSeq: number;
  } | null;
  /** v4.9.113 骗子酒馆 v3 轮次态（牌背/弹位服务端保密；lbMyHand/lbMyAiHands 定向手牌） */
  lb: {
    round: number;
    /** 本轮指定牌 J/Q/K */
    claim: 'J' | 'Q' | 'K';
    phase: 'playing' | 'roulette' | 'over';
    turnRowId: string;
    turnName: string;
    lastRowId: string;
    lastName: string;
    /** 上一位扣了几张牌（1-3；0=本轮还没人出牌） */
    lastPlayCount: number;
    pileCount: number;
    out: string[];
    order: string[];
    reveal: { cards: Array<'J' | 'Q' | 'K' | 'R'>; claim: 'J' | 'Q' | 'K'; byRowId: string; challengerRowId: string; lied: boolean; loserRowId: string; at: number } | null;
    rouletteLoserRowId: string;
    phaseAt: number;
    turnSeq: number;
    startedAt: number;
    handLens: Record<string, number>;
    /** 每人一把左轮：该枪距上次中弹已扣几膛 / 累计中弹几次 */
    guns: Record<string, { pulls: number; firedTotal: number }>;
  } | null;
  myHand: number[] | null;
  myAiHands: Record<string, number[]>;
  /** v4.9.113 骗子酒馆：我的手牌 / 我代跑 AI 的手牌（定向下发） */
  lbMyHand: Array<'J' | 'Q' | 'K' | 'R'> | null;
  lbMyAiHands: Record<string, Array<'J' | 'Q' | 'K' | 'R'>>;
  /** v4.9.117 大富翁轮次态（全信息公开游戏，整包下发；含每人净资产/地皮数） */
  mono: {
    round: number;
    phase: 'turn' | 'buy' | 'over';
    turnRowId: string;
    order: string[];
    players: Record<string, {
      cash: number;
      pos: number;
      out: boolean;
      jailTurns: number;
      jailCards: number;
      rentPaid: number;
      rentGot: number;
      netWorth: number;
      propCount: number;
    }>;
    props: Record<string, { owner: string; houses: number; mortgaged: boolean }>;
    dice: [number, number] | null;
    doubles: number;
    lastCard: { id: string; text: string } | null;
    lastEvent: string;
    buyTile: number | null;
    log: Array<{ seq: number; text: string; at: number }>;
    phaseAt: number;
    turnSeq: number;
    startedAt: number;
    /** v4.9.121 钱数流水（最近 12 条）/ 最近走子 / 挂着的交易提议 */
    flows: MonoFlow[];
    lastMove: { seq: number; rowId: string; from: number; to: number; walk: boolean } | null;
    trade: MonoTradeOffer | null;
  } | null;
  /** v4.9.123 飞行棋：全公开对局态整包下发（无暗牌） */
  aeroplane?: ApState | null;
}
