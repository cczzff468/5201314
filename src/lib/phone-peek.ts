/**
 * 「查手机」共享逻辑层（纯函数，前后端通用——同 contacts.ts 口径）。
 *
 * 产品形态（机主令）：
 * - 主屏新 App「查手机」：点开 → 选择要看谁的手机（AI 联系人列表）→
 *   进入「TA 的手机」——一套与机主手机同款风格的 iOS 界面（状态栏/主屏图标网格/各 App 内容页）；
 * - TA 手机里的内容（微信与亲友的聊天 / 朋友圈 / 相册 / 备忘录 / 日历 / 最近播放 / 短信 /
 *   通话记录 / 设置里藏着的小心思）由后端 LLM 按「TA 的人设 + 双方记忆 + 最近真实聊天」生成；
 * - TA 与机主在微信/信息里的聊天记录展示「机主手机里存的那份真实记录」（前端直读本地，
 *   不经 LLM），TA 侧其余内容由 LLM 生成；
 * - 生成的内容包按联系人缓存在 IndexedDB kv；每个 App 内容页支持「换一批」（按 section 重新生成，
 *   其余 section 保留）。
 *
 * 本文件只放：类型 / section 常量 / LLM JSON 提取与逐段归一化 / 内容包合并与空包兜底 /
 * 缓存键。不依赖 React，后端 route 与前端组件共用，保证两端字段口径永远一致。
 */

// ---------------- 类型 ----------------

export interface PeekDevice {
  /** 手机型号（按人设消费水平，如 iPhone 15 Pro / Redmi K70） */
  model: string;
  /** 壁纸画面描述（一句话） */
  wallpaper: string;
  /** 电量 0~100 */
  battery: number;
  /** 运营商 */
  carrier: string;
  /** 存储用量文案（如「128G 还剩 23G」） */
  storage: string;
}

export interface PeekChatLine {
  /** true = TA 自己发的（TA 手机里靠右） */
  me: boolean;
  text: string;
  /** v4.9.89 机主令「语音和表情还有图片显示真实的」：媒体消息类型
   *  （sticker=表情包，text=表情的意思；voice=语音，text=语音内容；image=照片，text=标题（描述）） */
  kind?: 'text' | 'voice' | 'sticker' | 'image';
  /** 语音时长（秒；kind=voice 用，缺省按内容估算） */
  dur?: number;
}

export interface PeekChat {
  /** 聊天对象名字（TA 现实中的亲友，按人设背景虚构：妈妈/闺蜜/同事…） */
  peer: string;
  /** 该对象与 TA 的关系（如 妈 / 大学室友 / 同事） */
  relation: string;
  /** v4.9.85：TA 给这位好友设置的微信备注名（微信里备注会代替昵称显示；没备注则缺省） */
  remark?: string;
  lines: PeekChatLine[];
}

export interface PeekMomentComment {
  name: string;
  text: string;
}

export interface PeekMoment {
  /** 发这条动态的人（v4.9.96 机主令「朋友圈生成5-10个陌生动态」：空/缺省 = TA 自己发的；
   *  有名字 = TA 刷到的好友动态（陌生网友/同学/同事），头像按名字分池、UI 蓝名显示） */
  author?: string;
  text: string;
  when: string;
  likes: string[];
  comments: PeekMomentComment[];
}

export interface PeekPhoto {
  /** 照片名（相册标题） */
  title: string;
  /** 画面描述：TA 第一人称拍的照片（拍了什么/在哪/光线）——也用作生图提示词基底 */
  desc: string;
}

export interface PeekNote {
  title: string;
  text: string;
  when: string;
}

export interface PeekEvent {
  when: string;
  what: string;
  tag: string;
}

export interface PeekSong {
  song: string;
  artist: string;
}

export interface PeekSms {
  from: string;
  /** 列表预览（= 最后一条短信内容） */
  text: string;
  when: string;
  /** v4.9.94 机主令「聊天记录如果是官方的生成一到三个，普通联系人10-20」：
   *  完整来回（官方/服务号 1~3 条；真人联系人 10~20 条；验证码类可缺省）。
   *  旧缓存没有 lines——只显示单条预览（兼容不炸）。 */
  lines?: PeekChatLine[];
}

export interface PeekCall {
  name: string;
  /** miss 未接 / in 打入 / out 打出 */
  kind: 'miss' | 'in' | 'out';
  when: string;
  /** v4.9.100 机主令「语音留言要统一」：kind=miss 的未接来电附带的语音留言内容
   *  （电话 App「语音留言」tab 与未接详情共用；LLM 按人设生成，与 calls 段同批同换） */
  note?: string;
  /** v4.9.100 机主令「我的通话记录不要生成，要根据真实的来」：真实通话标记——
   *  机主与 TA 在真电话里打过的（IndexedDB call-logs 镜像进 TA 的手机，绝不生成） */
  real?: boolean;
  /** 真实通话的秒数（机主手机里那通的真实时长；详情页展示用） */
  durSec?: number;
}

/** TA 天气的逐小时条目（when 如「现在/14时/15时」；temp 摄氏度；cond 与主天气同一套文案） */
export interface PeekWeatherHour {
  when: string;
  temp: number;
  cond: string;
}

/** TA 天气的逐日条目（day 如「今天/明天/周X」；high/low 摄氏度） */
export interface PeekWeatherDay {
  day: string;
  cond: string;
  high: number;
  low: number;
}

/**
 * TA 的天气（v4.9.79 机主令「天气变成我们 APP 的样子」）：结构化数据，
 * 前端用与机主天气 App 同款的天气页 UI（渐变底/大温度/逐小时/逐日/详情格）渲染。
 */
export interface PeekWeather {
  /** TA 所在的城市 */
  city: string;
  /** 当前气温（摄氏度） */
  temp: number;
  /** 天气文案（晴/多云/阴/小雨/雨/大雨/雪/雷雨/雾）——同时用作渐变与图标映射 */
  cond: string;
  /** 今日最高/最低 */
  high: number;
  low: number;
  /** 体感温度 */
  apparent: number;
  /** 湿度 0~100 */
  humidity: number;
  /** 风力文案（如「东北风 3 级」） */
  wind: string;
  /** 逐小时 5~6 条（含「现在」） */
  hours: PeekWeatherHour[];
  /** 逐日 5 条（含今天） */
  days: PeekWeatherDay[];
}

/**
 * TA 平时刷的 X 论坛帖子（v4.9.81 机主令「x论坛帖子根据人设记忆上下文来生成他平时刷的帖子」）：
 * 信息流视角——大部分是 TA 刷到的别人的帖子（贴 TA 的兴趣圈子与最近心事），
 * 其中有的 TA 点过赞、有的 TA 回复过，也可以有 TA 自己发的帖。
 */
export interface PeekForumPost {
  /** 帖子作者名（TA 关注的人 / 同好网友） */
  author: string;
  /** 帖子正文 */
  text: string;
  /** 时间（如 2小时前 / 昨天） */
  when: string;
  /** 话题或板块（如 恋爱/美食/职场/游戏） */
  topic: string;
  /** TA 点过赞 */
  liked: boolean;
  /** TA 在这条下面回复的话（空 = 没回） */
  taReply: string;
  /** TA 自己发的帖 */
  mine: boolean;
}

/** TA 的美团订单（v4.9.81：专门结构，替代 apps.meituan 通用卡片） */
export interface PeekMtOrder {
  /** 店名（外卖店 / 影院 / 酒店） */
  shop: string;
  /** 订单细节（v4.9.85 机主令「换成普通样式」：商品清单行，如「牛杂萝卜煲 x1、珍珠奶茶(热) x1」） */
  what: string;
  /** v4.9.85：商品清单（每行一项，如 "牛杂萝卜煲 x1"；旧缓存缺省时由 what 拆分兜底） */
  items?: string[];
  /** 时间 */
  when: string;
  /** 分类（外卖/到店/电影/酒店/门票） */
  tag: string;
  /** 价格文案（如 45.5） */
  price: string;
  /** 这单是和机主一起的 */
  withOwner: boolean;
  /** v4.9.82：true = 还加在 TA 的购物车里没下单（外卖单尤甚，想吃还没舍得点） */
  cart: boolean;
}

/** TA 的淘宝商品（订单 + 购物车；v4.9.81：专门结构） */
export interface PeekTbItem {
  /** 商品名 */
  title: string;
  /** 想买的理由 / 订单状态 */
  reason: string;
  /** 时间 */
  when: string;
  /** 分类（服饰/数码/礼物/家居/美妆） */
  tag: string;
  /** 价格文案（如 199） */
  price: string;
  /** v4.9.85：购买数量（订单普通样式展示用；缺省兜底 1） */
  count?: number;
  /** v4.9.85：规格（如 白色/L码/官方旗舰 128G） */
  spec?: string;
  /** 给机主买的 */
  forOwner: boolean;
  /** true = 还躺在购物车；false = 已下单 */
  cart: boolean;
}

/** TA 的微信钱包账单条目 */
export interface PeekWalletBill {
  /** 条目名（奶茶/给机主的礼物/水电费/红包/工资） */
  title: string;
  /** 金额（正数；方向看 kind） */
  amount: number;
  /** 时间 */
  when: string;
  /** out 支出 / in 收入 */
  kind: 'in' | 'out';
}

/** TA 钱包里绑的银行卡（v4.9.87 机主令「钱包界面银行卡，零钱通，亲属卡，都要生成，根据人设记忆上下文来」） */
export interface PeekBankCard {
  /** 银行名（招商银行/工商银行…） */
  bank: string;
  /** 卡号后四位 */
  tail: string;
  /** 卡内余额 */
  balance: number;
}

/** TA 的零钱通 */
export interface PeekLcq {
  /** 零钱通余额 */
  balance: number;
  /** 昨日收益 */
  yesterday: number;
  /** 累计收益 */
  total: number;
  /** 7日年化收益率（如 0.9130%） */
  rate: string;
}

/** TA 的亲属卡（out=TA送出去的；in=别人送给TA的） */
export interface PeekFamilyCard {
  /** 对方名字（送/收的对象；机主用真名） */
  who: string;
  /** 关系（妈妈/妹妹/女朋友…） */
  relation: string;
  /** out=TA送的；in=TA收到的 */
  dir: 'out' | 'in';
  /** 每月消费上限 */
  monthlyLimit: number;
  /** 本月已用 */
  used: number;
}

/** TA 的微信钱包（v4.9.81 机主令「微信……钱包……主机手机有的查手机里面都要有」） */
export interface PeekWallet {
  /** 零钱余额 */
  balance: number;
  /** 零钱明细 */
  bills: PeekWalletBill[];
  /** 绑定的银行卡（v4.9.87 起按人设生成） */
  bankCards: PeekBankCard[];
  /** 零钱通（null=未开通） */
  lcq: PeekLcq | null;
  /** 亲属卡 */
  familyCards: PeekFamilyCard[];
}

/** TA 的音乐歌单（v4.9.81：音乐页与机主同款 UI 用；歌单内的歌由 songs 段按哈希分配） */
export interface PeekPlaylist {
  /** 歌单名（贴 TA 心情与场景） */
  name: string;
  /** 一句话氛围 */
  desc: string;
  /** 创建时间 */
  when: string;
}

/**
 * 通用 App 内容卡片（v4.9.78 机主令「主界面有的 APP，AI 手机里面都要有」）：
 * TA 手机里每一个与机主同款的 App，点开都是这样一组由 LLM 按人设生成的卡片。
 */
export interface PeekAppCard {
  /** 卡片标题（短句，如商品名/闹钟时间/帖子标题） */
  title: string;
  /** 卡片正文 */
  text: string;
  /** 时间（可选） */
  when: string;
  /** 短标签（可选，如 分类/状态） */
  tag: string;
}

/** TA 的浏览器历史/收藏里的网站（v4.9.83 机主令「历史记录和收藏页面添加网站和视频，用人设记忆上下文来生成」；
 *  v4.9.90 机主令「上面是他搜索的内容，下面有评论；他可以发帖，下面有评论」：
 *  加 kind（search=搜索/qa=问答/post=TA发的帖）+ content（页面正文）+ comments（别人的评论）） */
export interface PeekBrowserSite {
  /** 页面标题或搜索词 */
  title: string;
  /** 来源域名（如 www.zhihu.com） */
  domain: string;
  /** 时间（如 2小时前/昨天） */
  when: string;
  /** TA 在这页看了什么/搜它的原因（旧字段；详情页优先展示 content） */
  text: string;
  /** v4.9.90 页面类型：search=TA搜的搜索结果页 / qa=问答帖 / post=TA发表的帖子（缺省按 title 猜） */
  kind?: 'search' | 'qa' | 'post';
  /** v4.9.90 页面正文（TA搜到的内容/问答的高赞回答/TA发帖的全文） */
  content?: string;
  /** v4.9.90 别人的评论（问答的回答评论/TA的帖子下面的评论） */
  comments?: PeekMomentComment[];
}

/** TA 的浏览器历史/收藏里的视频（v4.9.90：加 caption 文案 + nsfw 18禁标记 + comments 评论区） */
export interface PeekBrowserVideo {
  /** 视频标题 */
  title: string;
  /** 平台（如 bilibili/抖音/微博） */
  platform: string;
  /** 时长（如 12:36） */
  dur: string;
  /** 时间 */
  when: string;
  /** 视频里讲了什么（点开用文字表达视频内容；nsfw 视频此字段只是简短引导，完整内容点开懒生成） */
  text: string;
  /** v4.9.90 视频文案（列表里跟在标题下面的那句） */
  caption?: string;
  /** v4.9.90 18+ 成人向虚构视频（点开先过年龄确认弹窗，内容懒生成） */
  nsfw?: boolean;
  /** v4.9.90 评论区（nsfw 视频的评论也保持网友短评的尺度） */
  comments?: PeekMomentComment[];
}

/** TA 的浏览器（历史记录 + 收藏：网站与视频混合） */
export interface PeekBrowser {
  history: { sites: PeekBrowserSite[]; videos: PeekBrowserVideo[] };
  favorites: { sites: PeekBrowserSite[]; videos: PeekBrowserVideo[] };
}

// ---------------- v4.9.97 新增「实时状态」段（机主令：轨迹/生理/当前事件/手机状态/活动记录五板块） ----------------

/** TA 的一天按时段的事件池（morning=早上/noon=中午/afternoon=下午/evening=晚上/night=深夜；
 *  UI 按当前真实时间取对应时段的那条展示——「TA 现在在做什么」） */
export interface PeekStatusEvent {
  /** 时段标签（morning|noon|afternoon|evening|night） */
  slot: string;
  /** TA 这会儿在做的事（12~25字） */
  what: string;
  /** TA 现在的位置（如 公司工位/教室/通勤地铁上/出租屋） */
  place: string;
  /** 这件事的详情记录（40~90字，贴人设与当天时间线） */
  detail: string;
  /** TA 当下的心声（TA 第一人称口吻，15~40字，可以想到机主） */
  mind: string;
  /** 这件事对TA的影响或带来的心情变化（15~30字） */
  impact: string;
  /** 这会儿TA用手机的频率（如 每10分钟摸一下手机/专心干活没碰手机，10~18字） */
  phone: string;
}

/** TA 的常去地点（轨迹页停留点；至少一处与机主有关） */
export interface PeekStatusSpot {
  /** 地点名（具体，如 望京SOHO/万达影城/外婆家） */
  name: string;
  /** 类型（公司/学校/家/餐厅/健身房/商圈/公园/咖啡馆/约会地） */
  kind: string;
  /** TA 一般什么时候去（如 工作日全天/周末下午/每晚睡前） */
  when: string;
  /** TA 在这儿常干啥（15~30字，跟谁/干什么） */
  note: string;
}

/** TA 的近三天活动记录（day=0今天/1昨天/2前天；活动记录页时间轴） */
export interface PeekStatusActivity {
  /** 天偏移（0/1/2） */
  day: number;
  /** 时间段（如 08:30/午休/21:40/深夜） */
  when: string;
  /** 干了什么（15~40字） */
  what: string;
  /** 在哪 */
  place: string;
}

/** 「实时状态」整段：人味内容走 LLM（事件/梦境/心声/常去点/活动）；
 *  数值类（步数/心率/睡眠结构/HRV/血氧/电量…）由 UI 层按联系人 id+日期本地哈希稳定生成——
 *  零生成失败面（与屏幕使用时间同口径） */
export interface PeekStatus {
  /** 一天五时段事件池 */
  events: PeekStatusEvent[];
  /** TA 今早记下的昨夜梦境（TA 第一人称口吻，35~80字） */
  dream: string;
  /** TA 最近的生活规律总结（25~60字：作息/通勤/周末习惯） */
  routine: string;
  /** 常去地点（4~6个） */
  spots: PeekStatusSpot[];
  /** 近三天活动记录（10~14条） */
  activities: PeekStatusActivity[];
  /** 今日三餐与加餐（LLM 生成贴人设；3~4条） */
  meals: string[];
}

export interface PeekPack {
  v: number;
  createdAt: number;
  charName: string;
  device: PeekDevice;
  /** TA 给机主设的微信备注名（体现亲昵度） */
  remark: string;
  wxChats: PeekChat[];
  moments: PeekMoment[];
  album: PeekPhoto[];
  notes: PeekNote[];
  events: PeekEvent[];
  songs: PeekSong[];
  sms: PeekSms[];
  calls: PeekCall[];
  /** TA 的天气（与机主天气 App 同款 UI 渲染；旧缓存可能缺省——打开天气页时懒生成） */
  weather: PeekWeather;
  /** X 论坛信息流（TA 平时刷的帖子；旧缓存缺省时懒生成，或回落 apps.forum 通用卡片） */
  forum: PeekForumPost[];
  /** 美团订单（专门结构；旧缓存缺省时懒生成，或回落 apps.meituan） */
  meituan: PeekMtOrder[];
  /** 淘宝订单与购物车（专门结构；旧缓存缺省时懒生成，或回落 apps.taobao） */
  taobao: PeekTbItem[];
  /** TA 的微信钱包（零钱 + 明细；旧缓存缺省时懒生成） */
  wallet: PeekWallet;
  /** TA 的音乐歌单（旧缓存缺省时懒生成） */
  playlists: PeekPlaylist[];
  /** TA 的浏览器历史/收藏（网站与视频；v4.9.83：旧缓存缺省时懒生成，或回落 apps.browser 通用卡） */
  browser: PeekBrowser;
  /** v4.9.97 实时状态（事件池/梦境/常去点/活动记录；旧缓存缺省时懒生成） */
  status: PeekStatus;
  /** 通用 App 内容（按需懒生成，key = AppId；只存生成过的 App） */
  apps: Record<string, PeekAppCard[]>;
}

/** 可单独「换一批」重新生成的内容段 */
export type PeekSection = keyof Omit<PeekPack, 'v' | 'createdAt' | 'charName'>;

export const PEEK_SECTIONS: PeekSection[] = [
  'device', 'remark', 'wxChats', 'moments', 'album', 'notes', 'events', 'songs', 'sms', 'calls', 'weather', 'apps',
  // v4.9.81 新增的专门段（放在末尾：整包生成被 maxTokens 截断时优先截这些，缺了懒生成兜底）
  'forum', 'meituan', 'taobao', 'wallet', 'playlists',
  // v4.9.83 新增：浏览器历史/收藏（末位同理，缺了懒生成兜底）
  'browser',
  // v4.9.97 新增：实时状态（事件池/梦境/常去点/活动记录；缺了懒生成兜底）
  'status',
];

/**
 * 通用 App 内容提示词（route 组 apps 段的 system prompt 用）：
 * 主屏有专属内容页的 App（微信/照片/备忘录/日历/音乐/电话/信息/设置/联系人/相机→相册）
 * 之外，其余 App 点开时按这里的说明生成 4~6 张卡片。
 * 文案基调与主内容包一致：贴 TA 人设、引用与机主的真实记忆、温暖不出戏。
 * v4.9.79：世界书/记忆库/App Store/MCP/查手机已从 TA 手机下线，对应 hints 移除。
 */
export const PEEK_APP_HINTS: Record<string, string> = {
  taobao: '淘宝订单与购物车：title=商品名，text=订单状态/想买的理由（可带价格），tag=分类（服饰/数码/礼物）。至少一条是给机主买的东西',
  browser: 'TA 的浏览与搜索记录：title=网页标题或搜索词，text=TA 搜它的原因/看点（与机主相关的优先），when=时间',
  clock: 'TA 的闹钟列表：title=闹钟时间（如 07:30），text=闹钟标签与原因（叫醒自己给机主发早安/纪念日早起），tag=已开/已关',
  themes: 'TA 的主题与壁纸设置：title=主题或壁纸名，text=TA 选它的氛围与理由（比如配机主同款的情侣主题）',
  files: 'TA 的文件：title=文件名，text=文件内容（存着机主的照片/扫描的合照票根/录音），when=时间',
  reminders: 'TA 的提醒事项：title=事项，text=细节（给机主准备生日惊喜/纪念日订餐厅/取快递），when=时间，tag=已完成/进行中',
  calculator: 'TA 的计算器记录：title=算式，text=TA 在算什么（一起旅行的预算/给机主买礼物的钱/AA 账）',
  recorder: 'TA 的语音备忘录：title=录音名（带时长），text=录了什么（偷偷给机主练的生日歌/会议要点），when=时间',
  meituan: 'TA 的美团订单：title=外卖/电影/酒店名，text=订单细节（和机主吃的那顿火锅/看的电影），when=时间，tag=分类',
  couple: 'TA 的情侣空间板块：title=板块名（从这些里选：恋爱天数/小事记/待办/留言板/情书/情侣轨迹/心情日记/爱情塔罗/100件小事/恋爱协议/恋爱水平考试/星座缘分/恋爱编年史/三生石/恋爱状态/情侣印象），text=内容（TA 和机主的点滴记录，第一人称口吻贴人设），when=时间',
  forum: 'TA 在 X 论坛的发帖与回帖：title=帖子标题，text=TA 的发言（按人设口吻，可以是求助/晒幸福/吐槽），when=时间，tag=发帖/回帖',
  reading: 'TA 的书架：title=书名，text=读到哪了/一句话感想（想推荐给机主的书优先），when=时间',
  jumpjump: 'TA 的跳一跳战绩：title=最高分或对局，text=战况（和机主比谁跳得远），when=时间',
  ddz: 'TA 的斗地主战绩：title=对局，text=胜负与欢乐豆变化（被机主的炸弹炸哭），when=时间',
  gomoku: 'TA 的五子棋战绩：title=对局，text=和谁下/胜负（和机主下故意让了三子还是输了），when=时间',
  drawguess: 'TA 的你画我猜战绩：title=画过的词，text=名场面（机主把西瓜画成地雷/TA 一笔就猜中），when=时间',
  undercover: 'TA 的谁是卧底战绩：title=对局与身份，text=战况（TA 当卧底藏到最后一轮/被机主一眼看穿），when=时间',
  turtlesoup: 'TA 的海龟汤战绩：title=汤名（如雨夜的出租车），text=对局（问了多少个问题猜中/被机主抢先揭底），when=时间',
  idiom: 'TA 的成语接龙战绩：title=对局模式与连击，text=战况（最高连击/被机主的「一」字头难住/错题本又厚了），when=时间',
  wishlist: 'TA 的愿望清单：title=愿望，text=想和机主一起做的事（想去看海/想养一只猫），tag=期待中/已实现',
};

export const PEEK_V = 1;

// ---------------- v4.9.95 陌生人头像池（机主令「查手机里面的所有头像都要让它在
//  https://github.com/cczzff468/avatar-library 这里拿」） ----------------

/** 头像库来源：github.com/cczzff468/avatar-library（社交头像库 6 类 × 100 张，
 *  经 jsdelivr 下载居中裁 256×256 落到 public/peek-avatars/{类}/{类}_NNN.jpg——本地服务，
 *  不依赖外网图床、加载稳定；下列编号为每类实际入库的精确清单，个别 CDN 缺失的编号用
 *  同类后段编号补齐，共 195 张）。
 *  池子构成贴 X 论坛发帖人头像的真实构成：真人随手拍为主（female/male/real），
 *  掺动漫/猫狗/抽象——同名恒同图，刷新/重进/换批不乱跳。 */
const AV_FILES: Record<string, string[]> = {
  female: ['001', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '017', '018', '019', '020', '021', '022', '023', '024', '025', '026', '027', '028', '029', '030', '031', '032', '033', '034', '035', '036', '037', '038', '039', '040', '043', '045'],
  male: ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '016', '017', '018', '019', '020', '021', '022', '023', '024', '025', '026', '027', '028', '029', '031', '032', '033', '034', '035', '036', '037', '038', '039', '040', '052'],
  real: ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '016', '017', '018', '019', '020', '021', '022', '023', '024', '025', '026', '027', '028', '029', '030', '031', '032', '033', '034', '035', '036', '037', '038', '039', '052'],
  anime: ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '016', '017', '018', '019', '020', '021', '022', '023', '024', '025'],
  catdog: ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '016', '017', '018', '019', '020', '021', '022', '023', '024', '025'],
  abstract: ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '016', '017', '018', '019', '020'],
};

export const PEEK_AVATAR_POOL: string[] = Object.entries(AV_FILES).flatMap(([cat, ids]) =>
  ids.map((n) => `/peek-avatars/${cat}/${cat}_${n}.jpg`),
);

/** v4.9.96 机主令「是男的就用男的头像，是女的就用女的头像（室友大伟明显是男的却用女头像）」：
 *  按名字里的性别信号把人分进男/女专属池——男名 → male/ 真男照片，女名 → female/ 真女照片；
 *  信号冲突或都识别不出（网名/momo/阿茶这类）才落全池（掺动漫猫狗抽象，X 论坛发帖人真实构成）。 */
const PEEK_AVATAR_FEMALE_POOL: string[] = AV_FILES.female.map((n) => `/peek-avatars/female/female_${n}.jpg`);
const PEEK_AVATAR_MALE_POOL: string[] = AV_FILES.male.map((n) => `/peek-avatars/male/male_${n}.jpg`);

/** 女名信号：常见女名用字 + 女性亲属称谓（妈妈/姐姐/小姨/婶…）；
 *  「婆」单列奶奶/外婆/老婆口径，「女」单列女士/女孩/女儿口径 */
const PEEK_FEMALE_HINT =
  /芳|娜|婷|丽|敏|静|艳|燕|娟|玲|洁|梅|琳|雪|月|花|红|欣|怡|佳|颖|薇|蓉|莹|妮|雅|兰|凤|霞|香|馨|玉|萍|慧|淑|惠|悦|璐|汐|甜|糖|美|梦|彤|雯|倩|璇|瑶|妍|蝶|莉|芸|蕊|妈|母|奶|婆|婶|姨|姑|嫂|姐|妹|娘|妻|夫人|女士|女孩|女神|女友|女儿/;
/** 男名信号：常见男名用字 + 男性亲属称谓（爸爸/表哥/叔叔/舅…） */
const PEEK_MALE_HINT =
  /伟|强|军|磊|涛|勇|杰|鹏|飞|刚|辉|健|龙|志|斌|浩|旭|鑫|彬|波|凯|铭|昊|坤|岩|川|锋|汉|雷|超|伯|仲|爸|父|爷|叔|舅|哥|弟|兄|郎|先生|男孩|男友|老公|丈夫|儿子/;

/** 官方/服务号类名字不出真人脸（银行/快递/验证码/纯号码——发帖人不会是它们） */
const PEEK_AVATAR_SERVICE_RE =
  /^(10\d{4}|9\d{3,5}|1[3-9]\d{9})$|快递|物流|邮政|银行|信用|储蓄|移动|联通|电信|运营|服务号|官方|通知|验证码|平台|驿站|10086|10010|12306|美团|饿了么|外卖|购票/;

/** 陌生人头像：按名字稳定哈希分池内一张（同名恒同头、刷新不乱跳）；
 *  官方/服务号名字返回空串（调用方回落灰剪影——发通知的不该长人样）。
 *  v4.9.96：先按名字性别信号分池（男名→男池/女名→女池），同名恒同图不乱跳。 */
export function peekAvatarFor(name: string): string {
  const n = (name || '').trim();
  if (!n || PEEK_AVATAR_SERVICE_RE.test(n)) return '';
  let h = 2166136261;
  for (let i = 0; i < n.length; i++) {
    h ^= n.charCodeAt(i);
    h = (h * 16777619) >>> 0;
  }
  const fem = PEEK_FEMALE_HINT.test(n);
  const male = PEEK_MALE_HINT.test(n);
  const pool = fem && !male ? PEEK_AVATAR_FEMALE_POOL : male && !fem ? PEEK_AVATAR_MALE_POOL : PEEK_AVATAR_POOL;
  return pool[h % pool.length];
}

/** v4.9.95 换一批转圈提示文案（机主令「TA的浏览器正在换一批」）：
 *  section → 页面显示名（全屏虚化遮罩文案「TA的{name}正在换一批…」用） */
export const PEEK_SECTION_LABELS: Partial<Record<PeekSection, string>> = {
  device: '手机',
  remark: '备注',
  moments: '朋友圈',
  events: '日历',
  songs: '最近播放',
  wxChats: '微信',
  sms: '短信',
  calls: '通话',
  album: '相册',
  notes: '备忘录',
  weather: '天气',
  forum: 'X论坛',
  browser: '浏览器',
  status: '健康',
  meituan: '美团',
  taobao: '淘宝',
  wallet: '钱包',
  playlists: '歌单',
  apps: '其他App',
};

/** apps 段 AppId → 显示名（转圈文案「TA的{App}正在换一批…」用） */
export const PEEK_APP_NAMES: Record<string, string> = {
  browser: '浏览器',
  clock: '时钟',
  themes: '主题',
  files: '文件',
  reminders: '提醒事项',
  calculator: '计算器',
  recorder: '录音机',
  couple: '情侣空间',
  forum: 'X论坛',
  reading: '书架',
  taobao: '淘宝',
  meituan: '美团',
  jumpjump: '跳一跳',
  ddz: '斗地主',
  gomoku: '五子棋',
  drawguess: '你画我猜',
  undercover: '谁是卧底',
};

// ---------------- 基础归一化小工具 ----------------

function str(v: unknown, max = 500, fallback = ''): string {
  if (typeof v !== 'string') return fallback;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : fallback;
}

/** 正文类字段：保留换行，压空行 */
function body(v: unknown, max = 600): string {
  if (typeof v !== 'string') return '';
  return v
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, max);
}

function arr<T>(v: unknown, max: number, map: (x: unknown, i: number) => T | null): T[] {
  if (!Array.isArray(v)) return [];
  const out: T[] = [];
  for (let i = 0; i < v.length && out.length < max; i++) {
    const r = map(v[i], i);
    if (r) out.push(r);
  }
  return out;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** 价格归一（v4.9.82）：LLM 常把 price 输出成数字 45.5 或带符号的 "¥45.5"——
 *  统一收成纯数字字符串（"45.5"）；数字直接转，字符串先剔除 ¥/￥/元/空格再验校。 */
function priceStrOf(v: unknown): string {
  if (typeof v === 'number' && Number.isFinite(v)) return String(Math.round(v * 100) / 100);
  if (typeof v !== 'string') return '';
  const s = v.replace(/[¥￥$元\s,，]/g, '');
  return /^\d+(?:\.\d{1,2})?$/.test(s) ? s : '';
}

// ---------------- 逐段归一化 ----------------

function normDevice(v: unknown): PeekDevice {
  const o = obj(v);
  const battery = Number(o.battery);
  return {
    model: str(o.model, 40, 'iPhone'),
    wallpaper: str(o.wallpaper, 80, '一张随手拍的晚霞'),
    battery: Number.isFinite(battery) ? Math.min(100, Math.max(3, Math.round(battery))) : 68,
    carrier: str(o.carrier, 20, '中国移动'),
    storage: str(o.storage, 30, '还剩不少空间'),
  };
}

/** 聊天行归一化（微信/短信两处共用；媒体行 kind 限量词表 + 语音时长） */
function normChatLines(v: unknown, max: number): PeekChatLine[] {
  return arr<PeekChatLine>(v, max, (ln) => {
    const l = obj(ln);
    const text = str(l.text, 160);
    if (!text) return null;
    /* v4.9.89：媒体行（新提示词）——kind 限量词表 + 语音时长 */
    const kind =
      l.kind === 'voice' || l.kind === 'sticker' || l.kind === 'image'
        ? (l.kind as 'voice' | 'sticker' | 'image')
        : 'text';
    const durNum = Number(l.dur);
    return {
      me: l.me === true,
      text,
      ...(kind !== 'text' ? { kind } : {}),
      ...(kind === 'voice' && Number.isFinite(durNum) && durNum > 0 && durNum <= 60 ? { dur: Math.round(durNum) } : {}),
    };
  });
}

function normWxChats(v: unknown): PeekChat[] {
  /* v4.9.94 机主令「微信联系人5-10个，普通联系人聊天记录10-20条」：上限 8 组 × 20 条 */
  return arr<PeekChat>(v, 8, (item) => {
    const o = obj(item);
    const lines = normChatLines(o.lines, 20);
    if (!lines.length) return null;
    const remark = str(o.remark, 16, '');
    return {
      peer: str(o.peer, 24, '好友'),
      relation: str(o.relation, 24, '朋友'),
      ...(remark && remark !== str(o.peer, 24, '') ? { remark } : {}),
      lines,
    };
  });
}

function normMoments(v: unknown): PeekMoment[] {
  /* v4.9.96 机主令「朋友圈生成5-10个陌生动态，还有评论和点赞」：上限 5→10、
   *  点赞 8→10、评论 3→4，新增 author（好友动态记名字；空 = TA 自己发的） */
  return arr<PeekMoment>(v, 10, (item) => {
    const o = obj(item);
    const text = body(o.text, 300);
    if (!text) return null;
    const likes = Array.isArray(o.likes) ? o.likes.map((x) => str(x, 16)).filter(Boolean).slice(0, 10) : [];
    const comments = arr<PeekMomentComment>(o.comments, 4, (c) => {
      const oc = obj(c);
      const t = str(oc.text, 80);
      if (!t) return null;
      return { name: str(oc.name, 16, '朋友'), text: t };
    });
    const author = str(o.author, 16).trim();
    return { ...(author ? { author } : {}), text, when: str(o.when, 16, '最近'), likes, comments };
  });
}

function normAlbum(v: unknown): PeekPhoto[] {
  return arr<PeekPhoto>(v, 6, (item) => {
    const o = obj(item);
    const desc = body(o.desc, 200);
    if (!desc) return null;
    return { title: str(o.title, 24, '随手拍'), desc };
  });
}

function normNotes(v: unknown): PeekNote[] {
  return arr<PeekNote>(v, 6, (item) => {
    const o = obj(item);
    const text = body(o.text, 260);
    if (!text) return null;
    return { title: str(o.title, 24, '备忘'), text, when: str(o.when, 16, '') };
  });
}

function normEvents(v: unknown): PeekEvent[] {
  return arr<PeekEvent>(v, 5, (item) => {
    const o = obj(item);
    const what = str(o.what, 60);
    if (!what) return null;
    return { when: str(o.when, 24, '近期'), what, tag: str(o.tag, 12, '生活') };
  });
}

function normSongs(v: unknown): PeekSong[] {
  return arr<PeekSong>(v, 10, (item) => {
    const o = obj(item);
    const song = str(o.song, 40);
    if (!song) return null;
    return { song, artist: str(o.artist, 30, '未知歌手') };
  });
}

function normSms(v: unknown): PeekSms[] {
  /* v4.9.94 机主令「信息APP至少5-10，官方1-3条，普通联系人10-20条」：上限 8 会话 × 20 条 */
  return arr<PeekSms>(v, 8, (item) => {
    const o = obj(item);
    const lines = normChatLines(o.lines, 20);
    const text = str(o.text, 140) || (lines.length > 0 ? lines[lines.length - 1].text : '');
    if (!text) return null;
    return {
      from: str(o.from, 24, '通知'),
      text,
      when: str(o.when, 16, ''),
      ...(lines.length > 0 ? { lines } : {}),
    };
  });
}

function normCalls(v: unknown): PeekCall[] {
  return arr<PeekCall>(v, 8, (item) => {
    const o = obj(item);
    const name = str(o.name, 24);
    if (!name) return null;
    const k = o.kind === 'miss' || o.kind === 'in' || o.kind === 'out' ? o.kind : 'in';
    const out: PeekCall = { name, kind: k, when: str(o.when, 20, '最近') };
    /* v4.9.100：未接来电的语音留言内容（电话 App「语音留言」tab 用；与通话同批生成保持统一） */
    const note = str(o.note, 120);
    if (k === 'miss' && note) out.note = note;
    return out;
  });
}

const CONDS = ['晴', '多云', '阴', '小雨', '雨', '大雨', '雪', '雷雨', '雾'];

function tempOf(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(55, Math.max(-45, Math.round(n))) : fallback;
}

/** cond 宽容归一：命中预设词取预设词，否则截断保留 */
function condOf(v: unknown): string {
  const s = str(v, 10);
  if (!s) return '多云';
  const hit = CONDS.find((c) => s.includes(c));
  if (hit) return hit;
  if (s.includes('雷')) return '雷雨';
  if (s.includes('暴雨')) return '大雨';
  if (s.includes('阵雨')) return '雨';
  if (s.includes('小雪') || s.includes('雨夹雪')) return '雪';
  return s.slice(0, 4);
}

function normWeather(v: unknown): PeekWeather {
  const o = obj(v);
  const hours = arr<PeekWeatherHour>(o.hours, 8, (item) => {
    const oh = obj(item);
    const t = tempOf(oh.temp, 20);
    const when = str(oh.when, 8, '');
    if (!when) return null;
    return { when, temp: t, cond: condOf(oh.cond) };
  });
  const days = arr<PeekWeatherDay>(o.days, 7, (item) => {
    const od = obj(item);
    const day = str(od.day, 6, '');
    if (!day) return null;
    return { day, cond: condOf(od.cond), high: tempOf(od.high, 25), low: tempOf(od.low, 15) };
  });
  const temp = tempOf(o.temp, 24);
  const humidity = Number(o.humidity);
  return {
    city: str(o.city, 16, 'TA 的城市'),
    temp,
    cond: condOf(o.cond),
    high: tempOf(o.high, Math.max(temp, 26)),
    low: tempOf(o.low, Math.min(temp, 18)),
    apparent: tempOf(o.apparent, temp),
    humidity: Number.isFinite(humidity) ? Math.min(100, Math.max(1, Math.round(humidity))) : 60,
    wind: str(o.wind, 16, '微风'),
    hours: hours.length > 0 ? hours : [{ when: '现在', temp, cond: condOf(o.cond) }],
    days: days.length > 0 ? days : [{ day: '今天', cond: condOf(o.cond), high: tempOf(o.high, 26), low: tempOf(o.low, 18) }],
  };
}

function normForum(v: unknown): PeekForumPost[] {
  return arr<PeekForumPost>(v, 8, (item) => {
    const o = obj(item);
    const author = str(o.author, 20, '');
    const text = body(o.text, 200);
    if (!author || !text) return null;
    return {
      author,
      text,
      when: str(o.when, 16, '最近'),
      topic: str(o.topic, 12, ''),
      liked: o.liked === true,
      taReply: str(o.taReply, 90, ''),
      mine: o.mine === true,
    };
  });
}

/** v4.9.85：美团订单商品清单兑底 —— LLM 给了 items 就用；旧缓存（what 是一句话）
 * 按 、/，/； 拆出短片段当商品行；拆不出来就给「每单一行」的兑底 */
function mtItemsOf(o: Record<string, unknown>, what: string, tag: string): string[] {
  if (Array.isArray(o.items)) {
    const items = (o.items as unknown[])
      .map((x) => str(x, 24, ''))
      .filter(Boolean)
      .slice(0, 5);
    if (items.length) return items;
  }
  const parts = what
    .split(/[、，,；;]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= 14)
    .slice(0, 3);
  if (parts.length) {
    return parts.map((p) => (/[x×]\s*\d+$/.test(p) ? p : `${p} x1`));
  }
  return [`${(tag || '商品').slice(0, 6)} x1`];
}

function normMeituan(v: unknown): PeekMtOrder[] {
  return arr<PeekMtOrder>(v, 7, (item) => {
    const o = obj(item);
    const shop = str(o.shop, 24, '');
    const what = body(o.what, 120);
    if (!shop || !what) return null;
    const tag = str(o.tag, 10, '外卖');
    return {
      shop,
      what,
      items: mtItemsOf(o, what, tag),
      when: str(o.when, 16, '最近'),
      tag,
      price: priceStrOf(o.price),
      withOwner: o.withOwner === true,
      cart: o.cart === true,
    };
  });
}

function normTaobao(v: unknown): PeekTbItem[] {
  return arr<PeekTbItem>(v, 6, (item) => {
    const o = obj(item);
    const title = str(o.title, 28, '');
    const reason = body(o.reason, 120);
    if (!title || !reason) return null;
    const count = Number(o.count);
    return {
      title,
      reason,
      when: str(o.when, 16, '最近'),
      tag: str(o.tag, 10, ''),
      price: priceStrOf(o.price),
      ...(Number.isFinite(count) && count >= 1 && count <= 9 ? { count: Math.round(count) } : {}),
      ...(str(o.spec, 16, '') ? { spec: str(o.spec, 16, '') } : {}),
      forOwner: o.forOwner === true,
      cart: o.cart === true,
    };
  });
}

function normWallet(v: unknown): PeekWallet {
  const o = obj(v);
  const balance = Number(o.balance);
  const bills = arr<PeekWalletBill>(o.bills, 8, (item) => {
    const ob = obj(item);
    const title = str(ob.title, 24, '');
    const amount = Number(ob.amount);
    if (!title || !Number.isFinite(amount) || amount <= 0) return null;
    return {
      title,
      amount: Math.round(amount * 100) / 100,
      when: str(ob.when, 16, '最近'),
      kind: ob.kind === 'in' ? 'in' : 'out',
    };
  });
  // v4.9.87 机主令「钱包界面银行卡，零钱通，亲属卡，都要生成，根据人设记忆上下文来」
  const bankCards = arr<PeekBankCard>(o.bankCards, 3, (item) => {
    const ob = obj(item);
    const bank = str(ob.bank, 12, '');
    const bal = Number(ob.balance);
    if (!bank || !Number.isFinite(bal)) return null;
    return {
      bank,
      tail: (str(ob.tail, 6, '') || String(1000 + (bank.length * 731) % 9000)).slice(0, 4),
      balance: Math.max(0, Math.round(bal * 100) / 100),
    };
  });
  const lcqRaw = obj(o.lcq);
  const lcqBalance = Number(lcqRaw.balance);
  const lcq: PeekLcq | null =
    Number.isFinite(lcqBalance) && lcqBalance > 0
      ? {
          balance: Math.round(lcqBalance * 100) / 100,
          yesterday: Math.max(0, Math.round((Number(lcqRaw.yesterday) || 0.12) * 100) / 100),
          total: Math.max(0, Math.round((Number(lcqRaw.total) || 1.5) * 100) / 100),
          rate: str(lcqRaw.rate, 12, '') || '0.9130%',
        }
      : null;
  const familyCards = arr<PeekFamilyCard>(o.familyCards, 3, (item) => {
    const ob = obj(item);
    const who = str(ob.who, 16, '');
    const limit = Number(ob.monthlyLimit);
    if (!who || !Number.isFinite(limit) || limit <= 0) return null;
    return {
      who,
      relation: str(ob.relation, 12, '家人'),
      dir: ob.dir === 'in' ? 'in' : 'out',
      monthlyLimit: Math.min(50000, Math.round(limit)),
      used: Math.max(0, Math.min(limit, Math.round((Number(ob.used) || 0) * 100) / 100)),
    };
  });
  return {
    balance: Number.isFinite(balance) && balance >= 0 ? Math.min(99999, Math.round(balance * 100) / 100) : 0,
    bills,
    bankCards,
    lcq,
    familyCards,
  };
}

function normPlaylists(v: unknown): PeekPlaylist[] {
  return arr<PeekPlaylist>(v, 4, (item) => {
    const o = obj(item);
    const name = str(o.name, 24, '');
    if (!name) return null;
    return { name, desc: str(o.desc, 60, ''), when: str(o.when, 16, '最近') };
  });
}

/** v4.9.83：浏览器网站行归一（v4.9.90 加 kind/content/comments；旧缓存缺新字段时宽容回落） */
function normBrowserSites(v: unknown): PeekBrowserSite[] {
  return arr<PeekBrowserSite>(v, 8, (item) => {
    const o = obj(item);
    const title = str(o.title, 40, '');
    if (!title) return null;
    const kind = o.kind === 'qa' || o.kind === 'post' || o.kind === 'search' ? o.kind : undefined;
    const comments = Array.isArray(o.comments)
      ? (o.comments as unknown[])
          .map((c) => {
            const oc = c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
            const text = str(oc.text, 120, '');
            if (!text) return null;
            return { name: str(oc.name, 16, '网友'), text };
          })
          .filter((c): c is PeekMomentComment => Boolean(c))
          .slice(0, 6)
      : [];
    return {
      title,
      domain: str(o.domain, 40, 'www.baidu.com'),
      when: str(o.when, 16, '最近'),
      text: body(o.text, 200),
      ...(kind ? { kind } : {}),
      ...(typeof o.content === 'string' && o.content.trim() ? { content: body(o.content, 900) } : {}),
      ...(comments.length > 0 ? { comments } : {}),
    };
  });
}

/** v4.9.83：浏览器视频行归一（v4.9.90 加 caption/nsfw/comments） */
function normBrowserVideos(v: unknown): PeekBrowserVideo[] {
  return arr<PeekBrowserVideo>(v, 6, (item) => {
    const o = obj(item);
    const title = str(o.title, 48, '');
    if (!title) return null;
    const comments = Array.isArray(o.comments)
      ? (o.comments as unknown[])
          .map((c) => {
            const oc = c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
            const text = str(oc.text, 120, '');
            if (!text) return null;
            return { name: str(oc.name, 16, '网友'), text };
          })
          .filter((c): c is PeekMomentComment => Boolean(c))
          .slice(0, 6)
      : [];
    return {
      title,
      platform: str(o.platform, 16, 'bilibili'),
      dur: str(o.dur, 10, ''),
      when: str(o.when, 16, '最近'),
      text: body(o.text, 400),
      ...(typeof o.caption === 'string' && o.caption.trim() ? { caption: str(o.caption, 80, '') } : {}),
      ...(o.nsfw === true ? { nsfw: true } : {}),
      ...(comments.length > 0 ? { comments } : {}),
    };
  });
}

/** v4.9.83：浏览器整段归一（history/favorites 各含 sites+videos；缺省宽容为空） */
function normBrowser(v: unknown): PeekBrowser {
  const o = obj(v);
  const h = obj(o.history);
  const f = obj(o.favorites);
  return {
    history: { sites: normBrowserSites(h.sites), videos: normBrowserVideos(h.videos) },
    favorites: { sites: normBrowserSites(f.sites), videos: normBrowserVideos(f.videos) },
  };
}

/** v4.9.97 实时状态段归一化：events 五时段 / dream / routine / spots / activities / meals；
 *  逐字段宽容截断，任何字段缺省都不拖垮整段 */
const STATUS_SLOTS = ['morning', 'noon', 'afternoon', 'evening', 'night'] as const;

function normStatus(v: unknown): PeekStatus {
  const o = obj(v);
  const events = arr<PeekStatusEvent>(o.events, 6, (item) => {
    const e = obj(item);
    const slot = str(e.slot, 12, '').toLowerCase();
    const what = str(e.what, 40, '');
    if (!what) return null;
    return {
      slot: (STATUS_SLOTS as readonly string[]).includes(slot) ? slot : 'afternoon',
      what,
      place: str(e.place, 24, '不知在哪'),
      detail: body(e.detail, 300),
      mind: body(e.mind, 160),
      impact: body(e.impact, 120),
      phone: body(e.phone, 80),
    };
  });
  const spots = arr<PeekStatusSpot>(o.spots, 6, (item) => {
    const s = obj(item);
    const name = str(s.name, 24, '');
    if (!name) return null;
    return {
      name,
      kind: str(s.kind, 12, '常去地'),
      when: str(s.when, 20, ''),
      note: body(s.note, 120),
    };
  });
  const activities = arr<PeekStatusActivity>(o.activities, 14, (item) => {
    const a = obj(item);
    const what = str(a.what, 80, '');
    if (!what) return null;
    const d = typeof a.day === 'number' ? a.day : parseInt(String(a.day ?? '0'), 10);
    return {
      day: Number.isFinite(d) ? Math.min(2, Math.max(0, d)) : 0,
      when: str(a.when, 16, ''),
      what,
      place: str(a.place, 24, ''),
    };
  });
  const meals = Array.isArray(o.meals)
    ? (o.meals as unknown[])
        .map((m) => (typeof m === 'string' ? m : obj(m)?.text ?? ''))
        .map((t) => str(t, 40, ''))
        .filter((t) => t.length > 0)
        .slice(0, 4)
    : [];
  return {
    events,
    dream: body(o.dream, 240),
    routine: body(o.routine, 200),
    spots,
    activities,
    meals,
  };
}

/** 通用 App 卡片归一化（最多 6 张，title/text 至少有一样） */
function normAppCards(v: unknown): PeekAppCard[] {
  return arr<PeekAppCard>(v, 6, (item) => {
    const o = obj(item);
    const title = str(o.title, 24, '');
    const text = body(o.text, 150);
    if (!title && !text) return null;
    return { title, text, when: str(o.when, 16, ''), tag: str(o.tag, 10, '') };
  });
}

/**
 * apps 段归一化：targets 传本次要生成的 AppId 列表（只保留这些 key，LLM 幻觉的其余 key 丢弃）；
 * targets 缺省 = 全量读取（缓存整包回读用），仅保留已知 App 的 key。
 */
function normApps(v: unknown, targets?: string[]): Record<string, PeekAppCard[]> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const src = v as Record<string, unknown>;
  const keys = targets ?? Object.keys(src).filter((k) => typeof PEEK_APP_HINTS[k] === 'string');
  const out: Record<string, PeekAppCard[]> = {};
  for (const k of keys) {
    const cards = normAppCards(src[k]);
    if (cards.length > 0) out[k] = cards;
  }
  return out;
}

// ---------------- LLM JSON 提取 ----------------

/** 智能闭合被截断的 JSON（maxTokens 截断场景）：丢掉最后一个不完整元素，按嵌套栈补闭合括号 */
function closeTruncatedJson(s: string): string | null {
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  let lastSafe = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (esc) { esc = false; continue; }
    if (inStr && c === '\\') { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === '{' || c === '[') stack.push(c);
    else if (c === '}' || c === ']') stack.pop();
    // 值分隔逗号处 = 前一个元素已完整结束，可安全作为截断点
    if (c === ',' && stack.length > 0) lastSafe = i;
  }
  if (stack.length === 0) return null; // 不缺闭合：不是截断问题，别硬修
  const base = lastSafe >= 0 ? s.slice(0, lastSafe) : s;
  // 重扫 base 的嵌套栈（lastSafe 之后的残骸已丢弃）
  const st2: string[] = [];
  let in2 = false;
  let e2 = false;
  for (let i = 0; i < base.length; i++) {
    const c = base[i];
    if (e2) { e2 = false; continue; }
    if (in2 && c === '\\') { e2 = true; continue; }
    if (c === '"') { in2 = !in2; continue; }
    if (in2) continue;
    if (c === '{' || c === '[') st2.push(c);
    else if (c === '}' || c === ']') st2.pop();
  }
  if (in2 || st2.length === 0) return null;
  return base + st2.reverse().map((c) => (c === '{' ? '}' : ']')).join('');
}

/** 从 LLM 回复里提取 JSON 对象：去代码围栏 → 取首个「{」到末个「}」→ 解析；失败返回 null */
export function extractPeekJson(text: string): Record<string, unknown> | null {
  if (!text) return null;
  let t = text.trim();
  t = t.replace(/^```[a-zA-Z]*\s*\n?/, '').replace(/\n?```\s*$/, '');
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first < 0) return null;
  // 正常完整输出：first { 到 last }
  if (last > first) {
    const slice = t.slice(first, last + 1);
    try {
      return obj(JSON.parse(slice));
    } catch {
      try {
        return obj(JSON.parse(slice.replace(/,\s*([}\]])/g, '$1')));
      } catch { /* 落到截断修复 */ }
    }
  }
  // 截断（maxTokens）/ 尾逗号都救不回：智能闭合兜底（丢残段保完整段）
  const candidates = [t.slice(first), last > first ? t.slice(first, last + 1).replace(/,\s*([}\]])/g, '$1') : ''];
  for (const cand of candidates) {
    if (!cand) continue;
    const closed = closeTruncatedJson(cand);
    if (!closed) continue;
    try {
      return obj(JSON.parse(closed));
    } catch { /* 下一候选 */ }
  }
  return null;
}

/**
 * 把 LLM 输出归一化成「只含请求 sections 的部分包」。
 * 每段独立归一化，LLM 漏输出/输出形态不对的段直接缺省（调用方保留旧值兜底），绝不整包失败。
 * appTargets：apps 段本次要生成的 AppId 列表（只在这些 key 上归一化，幻觉的其余 key 丢弃）。
 */
export function normalizePeekPartial(
  raw: Record<string, unknown>,
  sections: PeekSection[],
  appTargets?: string[],
): Partial<PeekPack> {
  const want = new Set<PeekSection>(sections);
  const out: Partial<PeekPack> = {};
  if (want.has('device')) out.device = normDevice(raw.device);
  if (want.has('remark')) out.remark = str(raw.remark, 30, '');
  if (want.has('wxChats')) out.wxChats = normWxChats(raw.wxChats);
  if (want.has('moments')) out.moments = normMoments(raw.moments);
  if (want.has('album')) out.album = normAlbum(raw.album);
  if (want.has('notes')) out.notes = normNotes(raw.notes);
  if (want.has('events')) out.events = normEvents(raw.events);
  if (want.has('songs')) out.songs = normSongs(raw.songs);
  if (want.has('sms')) out.sms = normSms(raw.sms);
  if (want.has('calls')) out.calls = normCalls(raw.calls);
  if (want.has('weather')) out.weather = normWeather(raw.weather);
  if (want.has('forum')) out.forum = normForum(raw.forum);
  if (want.has('meituan')) out.meituan = normMeituan(raw.meituan);
  if (want.has('taobao')) out.taobao = normTaobao(raw.taobao);
  if (want.has('wallet')) out.wallet = normWallet(raw.wallet);
  if (want.has('playlists')) out.playlists = normPlaylists(raw.playlists);
  if (want.has('browser')) out.browser = normBrowser(raw.browser);
  if (want.has('status')) out.status = normStatus(raw.status);
  if (want.has('apps')) out.apps = normApps(raw.apps, appTargets);
  return out;
}

/** 归一化后的部分包里实际有内容的 sections（空段不覆盖旧内容） */
export function sectionsOfPartial(p: Partial<PeekPack>): PeekSection[] {
  const out: PeekSection[] = [];
  if (p.device) out.push('device');
  if (p.remark !== undefined && p.remark) out.push('remark');
  if (p.wxChats?.length) out.push('wxChats');
  if (p.moments?.length) out.push('moments');
  if (p.album?.length) out.push('album');
  if (p.notes?.length) out.push('notes');
  if (p.events?.length) out.push('events');
  if (p.songs?.length) out.push('songs');
  if (p.sms?.length) out.push('sms');
  if (p.calls?.length) out.push('calls');
  if (p.weather) out.push('weather');
  if (p.forum?.length) out.push('forum');
  if (p.meituan?.length) out.push('meituan');
  if (p.taobao?.length) out.push('taobao');
  if (p.wallet && (p.wallet.balance > 0 || p.wallet.bills.length > 0)) out.push('wallet');
  if (p.playlists?.length) out.push('playlists');
  if (p.browser && (p.browser.history.sites.length + p.browser.history.videos.length + p.browser.favorites.sites.length + p.browser.favorites.videos.length > 0)) out.push('browser');
  if (p.status && (p.status.events.length > 0 || p.status.activities.length > 0 || p.status.spots.length > 0 || p.status.dream || p.status.routine)) out.push('status');
  if (p.apps && Object.keys(p.apps).length > 0) out.push('apps');
  return out;
}

/** 部分包并入整包（新段覆盖旧段，缺省保留；apps 按 key 合并——只覆盖本次生成过的 App） */
export function mergePeekPack(
  base: PeekPack | null,
  partial: Partial<PeekPack>,
  charName: string,
): PeekPack {
  const b: PeekPack = base ?? emptyPeekPack(charName);
  return {
    v: PEEK_V,
    createdAt: Date.now(),
    charName,
    device: partial.device ?? b.device,
    remark: partial.remark !== undefined ? partial.remark : b.remark,
    wxChats: partial.wxChats ?? b.wxChats,
    moments: partial.moments ?? b.moments,
    album: partial.album ?? b.album,
    notes: partial.notes ?? b.notes,
    events: partial.events ?? b.events,
    songs: partial.songs ?? b.songs,
    sms: partial.sms ?? b.sms,
    calls: partial.calls ?? b.calls,
    weather: partial.weather ?? b.weather,
    forum: partial.forum ?? b.forum,
    meituan: partial.meituan ?? b.meituan,
    taobao: partial.taobao ?? b.taobao,
    wallet: partial.wallet ?? b.wallet,
    playlists: partial.playlists ?? b.playlists,
    browser: partial.browser ?? b.browser,
    status: partial.status ?? b.status,
    apps: { ...(b.apps ?? {}), ...(partial.apps ?? {}) },
  };
}

/** 空内容包兜底（LLM 全链失败时前端仍能进 TA 的手机——只读真实聊天那一页） */
export function emptyPeekPack(charName: string): PeekPack {
  return {
    v: PEEK_V,
    createdAt: 0,
    charName,
    device: { model: 'iPhone', wallpaper: '一张安静的晚霞', battery: 68, carrier: '中国移动', storage: '' },
    remark: '',
    wxChats: [],
    moments: [],
    album: [],
    notes: [],
    events: [],
    songs: [],
    sms: [],
    calls: [],
    weather: {
      city: 'TA 的城市',
      temp: 24,
      cond: '多云',
      high: 27,
      low: 18,
      apparent: 25,
      humidity: 60,
      wind: '微风',
      hours: [{ when: '现在', temp: 24, cond: '多云' }],
      days: [{ day: '今天', cond: '多云', high: 27, low: 18 }],
    },
    forum: [],
    meituan: [],
    taobao: [],
    wallet: { balance: 0, bills: [], bankCards: [], lcq: null, familyCards: [] },
    playlists: [],
    browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } },
    status: { events: [], dream: '', routine: '', spots: [], activities: [], meals: [] },
    apps: {},
  };
}

/** 缓存读取的整包归一化（坏档兜底空包，字段缺失容错） */
export function normalizePeekPack(raw: unknown, charName: string): PeekPack | null {
  const o = obj(raw);
  if (!o || typeof o.createdAt !== 'number') return null;
  const pack = mergePeekPack(
    null,
    {
      device: o.device ? normDevice(o.device) : undefined,
      remark: typeof o.remark === 'string' ? o.remark.slice(0, 30) : undefined,
      wxChats: Array.isArray(o.wxChats) ? normWxChats(o.wxChats) : undefined,
      moments: Array.isArray(o.moments) ? normMoments(o.moments) : undefined,
      album: Array.isArray(o.album) ? normAlbum(o.album) : undefined,
      notes: Array.isArray(o.notes) ? normNotes(o.notes) : undefined,
      events: Array.isArray(o.events) ? normEvents(o.events) : undefined,
      songs: Array.isArray(o.songs) ? normSongs(o.songs) : undefined,
      sms: Array.isArray(o.sms) ? normSms(o.sms) : undefined,
      calls: Array.isArray(o.calls) ? normCalls(o.calls) : undefined,
      weather: o.weather ? normWeather(o.weather) : undefined,
      forum: Array.isArray(o.forum) ? normForum(o.forum) : undefined,
      meituan: Array.isArray(o.meituan) ? normMeituan(o.meituan) : undefined,
      taobao: Array.isArray(o.taobao) ? normTaobao(o.taobao) : undefined,
      wallet: o.wallet ? normWallet(o.wallet) : undefined,
      playlists: Array.isArray(o.playlists) ? normPlaylists(o.playlists) : undefined,
      browser: o.browser ? normBrowser(o.browser) : undefined,
      status: o.status ? normStatus(o.status) : undefined,
      apps: o.apps ? normApps(o.apps) : undefined,
    },
    charName,
  );
  pack.createdAt = o.createdAt;
  return pack;
}

// ---------------- 缓存键（IndexedDB kv） ----------------

/** 内容包缓存键（按联系人隔离） */
export const peekPackKey = (contactId: string) => `phone-peek-pack-v${PEEK_V}:${contactId}`;
/** 相册已生成照片（dataURL 数组，与 album 项一一对应；null = 该张还没生成/生成失败） */
export const peekAlbumKey = (contactId: string) => `phone-peek-album-v${PEEK_V}:${contactId}`;
/** TA 的手机壁纸（dataURL） */
export const peekWallKey = (contactId: string) => `phone-peek-wall-v${PEEK_V}:${contactId}`;
