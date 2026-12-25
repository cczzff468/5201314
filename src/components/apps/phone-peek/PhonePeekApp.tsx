'use client';

/**
 * 查手机 App（v4.9.78 机主令全链重制；v4.9.81 第5轮机主令「小组件与机主共用一套UI」落地）。
 *
 * 机主令（v4.9.78 原话）：「查手机界面再美化一下，要单独的界面，要我们的UI 不要单独创作UI，
 * 主界面有的APP，ai手机里面都要有，整体风格变成毛玻璃胶囊毛玻璃风格，iOS风格，
 * 查手机里面的顶部状态栏删除，用整体的就可以了」——
 *
 * - 入口页（pick）：列出全部 AI 联系人（角色 char + 配角 npc），毛玻璃胶囊卡片，点谁看谁的手机；
 * - 连接页（boot）：首次进入没有缓存时，把「TA 人设 + 双方记忆 + 最近真实聊天」交给
 *   /api/phone-peek 生成 TA 的整部手机内容包（进度文案轮换的毛玻璃等待页）；
 * - TA 的手机（phone）：与机主手机【同款 UI】的一整部手机（不再是自创界面）——
 *   · 自绘状态栏整件删除：全局状态栏（机主手机的系统状态栏）浮在 TA 的壁纸上，用整体的；
 *   · 主屏 = 机主 HomeScreen 同款：ClockGridWidget 大时钟小组件 + 与机主主屏【像素级同款】的
 *     克隆小组件（第5轮机主令「查手机界面那些小组件与机主手机共用一套UI」——逐类名复刻机主真组件
 *     的 JSX/圆角/内边距/字号/配色，只把数据源换成 TA 的：TA 的天气 / TA 置顶的机主 / TA 的信息卡 /
 *     对话气泡 / 日历 / 音乐 / 黑胶）+
 *     4 列 App 图标网格（AppIconById——跟机主手机同一套图标与名称，跟随全局图标样式）+
 *     页点 / 搜索胶囊（点开 Spotlight 搜 TA 的应用）/ 底部毛玻璃 Dock；
 *   · 机主主界面有的 App TA 手机里全都有（分页排布与机主默认桌面同构：第 1~3 页同款
 *     应用聚落 + 小组件镜像，第 4 页收纳其余 App，Dock 同款四件）；
 *   · 每个图标都点得开：微信（我们=真实聊天 / TA 的好友 / TA 的朋友圈 三胶囊 Tab）、
 *     照片/相机（生图管线带锁脸）、备忘录、日历、音乐、电话、信息、设置（心里话彩蛋）、
 *     联系人（TA 置顶的机主 + TA 的亲友）；其余 App 打开即按 AppId 懒生成通用卡片
 *     （首次自动生成，右上角「换一批」随时换）；
 * - 内容包按联系人缓存 IndexedDB（二次秒进）。
 * - v4.9.88 第 12 轮机主令「查手机添加锁屏」：进 TA 的手机先过锁屏（与机主锁屏同款 UI——
 *   大时钟/磨砂小组件胶囊/上滑解锁/真组件 PasscodePad）；密码是 TA 按人设与双方记忆设的
 *   4 位数（问 TA 本人可能问得到，TA 按人设决定告不告诉；输错 2 次有「面容 ID」兜底）；
 *   选择页可一键关掉锁屏；主题 App 里主屏/锁屏壁纸可分别从机主手机上传。
 *
 * 视角约定：TA 的手机里 TA 自己的消息永远靠右（绿泡）——包括「我们」里的真实聊天
 * （那份数据虽然存在机主手机里，但展示按「在 TA 手机里看到的样子」）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Airplay, BellRing, Camera, CheckCircle2, ChevronLeft, ChevronRight, CloudOff, FastForward, Flashlight, Footprints, Heart, Loader2, Lock, LogOut,
  MapPin, MessageCircle, Music2, PhoneMissed, Play, RefreshCw, Rewind, ScanFace, Search, SkipBack,
  SkipForward, Smartphone, X, Zap,
} from 'lucide-react';
import { IOSScreen } from '@/components/ios/IOSNavBar';
import { ClockGridWidget } from '@/components/ios/WidgetGallery';
import PasscodePad from '@/components/ios/PasscodePad';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { APPS, APP_MAP, DOCK_APPS, AppIconById } from '@/components/apps/registry';
import {
  type RealChatLine,
  PeekAlbumPage, PeekCallsPage, PeekCameraPage, PeekContactsPage, PeekFilesPage, PeekGenericAppPage, PeekGameRecordPage,
  PeekNotesPage, PeekSecretPage, PeekSmsPage, PeekThemesPage, PeekWeatherPage,
  PeekWxPage, weatherIsPlaceholder, type PeekPageCtx,
} from './pages';
import {
  PeekCalculatorPage, PeekCalendarPage, PeekClockPage, PeekRecorderPage, PeekRemindersPage,
} from './owner-pages-a';
import { PeekBrowserPage, PeekForumPage, PeekReadingPage } from './owner-pages-b';
import { PeekCouplePage, PeekMeituanPage, PeekTaobaoPage } from './owner-pages-c';
// v4.9.97 实时状态（轨迹/生理/当前事件/手机状态/活动记录五板块）；
// v4.9.98 更名「健康」App：主屏 2x2 轨迹/事件小组件（computeStatusMetrics/mapPointsOf 同口径造数）、
// 时段切换绿胶囊（peekStatusSlotNow/Label）、小组件点击直达子页（openPeekStatusAt）都从这里拿
import {
  PeekStatusPage, computeStatusMetrics, mapPointsOf, openPeekStatusAt, peekStatusSlotLabel, peekStatusSlotNow,
} from './status';
// v4.9.81 音乐页换成与机主音乐 App 同款的 PeekMusicPage（owner-pages-d，替换旧 PeekSongsPage）
import { PeekMusicPage } from './owner-pages-d';
// 天气小组件克隆沿用机主天气同一套渐变/图标映射（纯函数、无 store 依赖——同 PeekWeatherPage 口径）
import { weatherGradient, weatherCodeInfo } from '@/components/apps/weather';
import {
  emptyPeekPack, mergePeekPack, normalizePeekPack, peekPackKey, peekWallKey,
  PEEK_APP_NAMES, PEEK_SECTION_LABELS, PEEK_SECTIONS, sectionsOfPartial, type PeekPack, type PeekSection,
} from '@/lib/phone-peek';
import { generateCharacterPhoto, imgGenConfigReady } from '@/lib/imggen';
import { kvDelByPrefix, kvGet, kvSet } from '@/lib/ios/idb-kv';
import { formatLunarDate, formatSolarShort } from '@/lib/ios/lunar';
import { formatIOSTime, useNow } from '@/lib/ios/clock';
import { listContactsFor } from '@/lib/ios/contacts-store';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { recallRelevantMemories } from '@/lib/ios/memory-recall-engine';
import { useMyGlobalIdentity } from '@/lib/games/identity';
import { selectResolvedTheme, useSettings, useSystemDark, useUI, type AppId, type IconStyle } from '@/lib/ios/store';
import { avatarFor, displayNameOf, type ContactRecord } from '@/lib/contacts';
// v4.9.88 第 12 轮机主令「查手机添加锁屏」：TA 按人设+记忆设 4 位锁屏密码（懒生成+缓存 kv）；
// 锁屏键盘校验 + 真实聊天感知块（问 TA 密码，TA 按人设决定告不告诉）
import { loadPeekLock, loadPeekLook, loadPeekWxStyle, peekActionCount, peekActionLines, pushPeekAction, type PeekTaLook } from './peek-store';
import { ensurePeekLockInfo } from './live';
// v4.9.89 微信自定义 CSS：scope 进 TA 的手机（[data-peek-scope] 前缀），机主 App 不受影响
import { scopePeekCss } from './wx-pay';

// ---------------- 视觉令牌 ----------------

const GLASS = 'border border-white/70 bg-white/70 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/50 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
const INK = 'text-[#22262b] dark:text-[#e8eaec]';
const INK_SOFT = 'text-[#5b6167] dark:text-[#a8adb2]';
const INK_BTN = 'bg-gradient-to-b from-[#4a5057] to-[#23272c] text-white shadow-[0_3px_10px_rgba(35,39,44,0.35)] active:scale-95 transition';
/** 壁纸上的毛玻璃胶囊（TA 主屏顶栏/小组件底座） */
const WALL_PILL = 'border border-white/35 bg-white/20 shadow-sm backdrop-blur-xl';
/** 壁纸上的白字 */
const WALL_TEXT = 'text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.6)]';

/** v4.9.88 TA 的壁纸状态：主屏与锁屏可各传各的——lockSrc 未传时锁屏跟主屏同一张（kv 同键扩展字段） */
export interface PeekWallState {
  desc: string;
  src: string | null;
  /** 锁屏壁纸的来源标记（「机主上传」/ 空=跟主屏） */
  lockDesc?: string;
  /** 锁屏壁纸图（null = 未单独设置，跟主屏同图） */
  lockSrc?: string | null;
}

/** 无生图时的壁纸暖色渐变（按联系人 id 哈希稳定取一档；无蓝靛） */
const WALL_GRADS = [
  'linear-gradient(160deg,#f3c9a5 0%,#e8977c 45%,#c96f66 100%)',
  'linear-gradient(160deg,#f8d3cf 0%,#eba3b4 45%,#c97a95 100%)',
  'linear-gradient(160deg,#f7dfae 0%,#eab668 45%,#c98d4a 100%)',
  'linear-gradient(160deg,#d9e4c4 0%,#a3bf8f 45%,#7d9a6a 100%)',
  'linear-gradient(160deg,#e9ddca 0%,#c4ab8d 45%,#9a7f60 100%)',
  'linear-gradient(160deg,#f4c6c6 0%,#e08f7c 45%,#a86a5c 100%)',
];

function gradOf(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return WALL_GRADS[h % WALL_GRADS.length];
}

// ---------------- TA 主屏小组件克隆常量（第5轮机主令：与机主主屏像素级同款） ----------------

/** 机主 HomeScreen 的 WIDGET_SPAN 未导出——把 TA 主屏各小组件的跨度类逐字抄进本地
 *  （含 weather/contact/bubble/calendar 的 self-center 垂直居中）。跨度与行高换算跟机主一致：
 *  图标行 76px + 行距 16px → 跨 2 行 = 168px / 跨 3 行 = 260px，与各克隆组件固有高度严丝合缝。 */
const TA_WIDGET_SPAN = {
  clock: 'col-span-4 row-span-2',
  weather: 'col-span-2 row-span-2 self-center',
  contact: 'col-span-2 row-span-2 self-center',
  profile: 'col-span-4 row-span-3',
  bubble: 'col-span-2 row-span-2 self-center',
  calendar: 'col-span-2 row-span-2 self-center',
  music: 'col-span-4 row-span-2',
  netease: 'col-span-2 row-span-3',
  // v4.9.98 机主令「TA 主屏加 2x2 轨迹/事件桌面卡片，不用进App 就能瞟一眼」
  track: 'col-span-2 row-span-2 self-center',
  event: 'col-span-2 row-span-2 self-center',
} as const;

/** MusicWidget 同款声波条高度序列（TA 版播放态画死为暂停静止样式） */
const MUSIC_WAVE_BARS = [10, 16, 24, 18, 11];

/** 天气文案 → WMO 码（与 pages.tsx 的 PeekWeatherPage 同口径：套 weatherGradient/weatherCodeInfo
 *  拿机主天气小组件同一套渐变与图标——蓝渐变是天气组件本体的设计，非查手机界面主色） */
function wcodeOf(cond: string): number {
  if (cond.includes('雷')) return 95;
  if (cond.includes('大雨') || cond.includes('暴雨')) return 65;
  if (cond.includes('小雨')) return 51;
  if (cond.includes('雨')) return 61;
  if (cond.includes('雪')) return 71;
  if (cond.includes('雾')) return 45;
  if (cond.includes('阴')) return 3;
  if (cond.includes('多云')) return 2;
  if (cond.includes('晴')) return 0;
  return 3;
}

/** 简化昼夜判定（TA 的天气没有日出日落数据：19:00~06:00 视为夜晚，渐变切同款夜色系） */
function wIsNight(): boolean {
  const h = new Date().getHours();
  return h >= 19 || h < 6;
}

/** BubbleCard.tsx 的 BubbleAvatarColumn 逐类名克隆：一列「头顶白气泡（尾巴朝下指向头像）+
 *  圆头像」直接浮在壁纸上；头像缺省走 DefaultAvatar（TA↔机主任一方没头像都不露破绽） */
function peekBubbleColumn(text: string, avatar: string | null, alt: string) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center">
      <div className="relative z-[1] w-fit max-w-full">
        {/* 白色气泡 + 轻描边（深色壁纸下描边几乎不可见、白泡自然浮起） */}
        <div className="rounded-[13px] bg-white px-[9px] py-[6px] text-center ring-1 ring-black/[0.07]">
          <p className="line-clamp-2 break-all text-[11px] leading-[14px] text-[#161618]">{text}</p>
        </div>
        <span
          aria-hidden="true"
          className="absolute -bottom-[3px] left-1/2 h-[8px] w-[8px] -translate-x-1/2 rotate-45 rounded-[2px] bg-white"
        />
      </div>
      {avatar ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatar}
          alt={alt}
          draggable={false}
          className="mt-[7px] h-[44px] w-[44px] select-none rounded-full object-cover ring-2 ring-white/90"
        />
      ) : (
        <DefaultAvatar size={44} className="mt-[7px] ring-2 ring-white/90" />
      )}
    </div>
  );
}

type Stage = 'pick' | 'boot' | 'phone';

const BOOT_STEPS = [
  '正在连接 TA 的手机…',
  '翻阅 TA 的生活碎片…',
  '看一看 TA 最近在想什么…',
  '快好了，别急…',
];

// ---------------- TA 主屏分页（与机主默认桌面同构；分页应用 = 机主桌面的同款聚落） ----------------

/** v4.9.79 机主令：这些 App 不出现在 TA 的手机里（管理类/审查类工具对 TA 不存在，查手机本身也不套娃）。
 *  v4.9.91 机主令「查手机里面的拾光小屋删除、愿望清单删除、战绩删除」：
 *  cottage/wishlist/gamerecord 三件从 TA 的手机下线（wishlist/gamerecord 同时从机主
 *  主屏退役——registry 删条目；cottage 机主主屏保留） */
const TA_HIDDEN_APPS = new Set<AppId>([
  'gamerecord',
  'worldbook', // 世界书
  'memory', // 记忆库
  'appstore', // App Store
  'review', // 审核
  'mcp', // MCP
  'phonepeek', // 查手机
  'cottage', // 拾光小屋（v4.9.91 机主令；愿望清单/战绩已从 App 注册表整个退役，无需在此隐藏）
]);

/** Dock 与机主同款四件（信息 / 联系人 / 电话 / 设置） */
const DOCK_IDS: AppId[] = DOCK_APPS.map((a) => a.id);
/** 第 1~3 页应用（机主默认桌面的同款顺序；v4.9.79 移除 App Store/记忆库/世界书；
 *  v4.9.97 第4页加查 TA 手机专属的「健康」（原「实时状态」，v4.9.98 更名）——机主自己主屏不装这个；
 *  v4.9.98 第4页同屏挂 2x2 轨迹/事件桌面卡片（小组件 + 图标一页瞟一眼）。
 *  v4.9.100 机主令「主屏幕的APP、小组件位置整理一下」：各页按网格补齐整行不再吊半行——
 *  第 2 页补进淘宝/跳跳（Music 4x2 + Vinyl 2x3 后恰剩 8 格：r1-2c7-8 + r3c1-4），
 *  第 3 页补齐 5 图标（轨迹/事件卡 r1c1-4 右侧 r1c5-8 + r2 起排），尾页只剩整行 4 个小游戏 */
const FRONT_APP_IDS: AppId[][] = [
  ['weather', 'themes', 'browser', 'notes', 'camera', 'photos', 'files', 'calculator'],
  ['reminders', 'recorder', 'calendar', 'clock'],
  ['music', 'wechat', 'meituan', 'couple', 'forum', 'reading', 'taobao', 'jumpjump'],
  ['tastatus', 'ddz', 'gomoku', 'drawguess', 'undercover', 'turtlesoup', 'idiom'],
];
/** 第 4 页 = 机主主界面其余 App 全部补位（机主有的 TA 手机里都有；隐藏清单除外） */
const TAIL_APP_IDS: AppId[] = APPS
  .map((a) => a.id)
  .filter((id) => !TA_HIDDEN_APPS.has(id) && !DOCK_IDS.includes(id) && !FRONT_APP_IDS.some((p) => p.includes(id)));
const HOME_APP_PAGES: AppId[][] = [...FRONT_APP_IDS, TAIL_APP_IDS].filter((p) => p.length > 0);
/** TA 手机的完整 App 清单（Spotlight 搜索数据源；隐藏清单除外） */
const TA_APPS = APPS.filter((a) => !TA_HIDDEN_APPS.has(a.id));

/** v4.9.100 生成完成弹窗「去看看」直达路由：内容段 → 对应 App 图标（点了就打开那个 App） */
const PEEK_SECTION_APP: Partial<Record<PeekSection, AppId>> = {
  wxChats: 'wechat', moments: 'wechat', wallet: 'wechat', remark: 'wechat',
  calls: 'phone', notes: 'notes', album: 'photos', sms: 'chat', weather: 'weather',
  events: 'calendar', songs: 'music', playlists: 'music', forum: 'forum',
  meituan: 'meituan', taobao: 'taobao', browser: 'browser', status: 'tastatus',
  device: 'settings',
};

/** v4.9.101 「他知道」内容级感知：敏感 App 打开时行动日志记下具体翻了什么——
 *  TA 在真实聊天里「知道的细节」更立体（保留「打开了你的」前缀，既有断言与
 *  fireTaPeekNudge 的行动清单口径都不动；未列出的 App 落回「翻看了一番」） */
const APP_PEEK_DETAIL: Partial<Record<AppId, string>> = {
  wechat: '，把聊天记录一条条翻了个遍',
  photos: '，把相册照片一张张看完了',
  tastatus: '，查了你在哪、在做什么、睡得怎么样',
  browser: '，翻了历史记录、收藏和视频',
  phone: '，看了通话记录和语音留言',
  chat: '，看了短信',
  notes: '，把备忘录一条条读了',
  calendar: '，看了日历安排',
  clock: '，看了闹钟',
  reminders: '，看了提醒事项',
  recorder: '，听了语音备忘录',
  music: '，看了歌单和最近在听什么',
  forum: '，翻了帖子和私信',
  taobao: '，看了订单',
  meituan: '，看了订单',
  reading: '，看了书架和在读的书',
  files: '，把文件翻了个遍',
  camera: '，摆弄了相机',
  couple: '，看了情侣空间',
  jumpjump: '，看了跳一跳战绩',
  ddz: '，看了斗地主战绩',
  gomoku: '，看了五子棋战绩',
  drawguess: '，看了你画我猜战绩',
  undercover: '，看了谁是卧底战绩',
  turtlesoup: '，看了海龟汤战绩',
  idiom: '，看了成语接龙战绩',
};

// ---------------- 真实聊天读取（宽容解析三端消息） ----------------

interface StoredMsgLike {
  role?: unknown;
  content?: unknown;
  text?: unknown;
  time?: unknown;
  kind?: unknown;
  error?: unknown;
  stk?: { meaning?: unknown } | null;
  voice?: { transcript?: unknown; localText?: unknown; url?: unknown; duration?: unknown } | null;
  img?: { desc?: unknown; url?: unknown } | null;
}

function toRealLines(raw: unknown): RealChatLine[] {
  if (!Array.isArray(raw)) return [];
  const out: RealChatLine[] = [];
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue;
    const o = m as StoredMsgLike;
    if (o.error === true) continue;
    const kind = typeof o.kind === 'string' ? o.kind : 'text';
    /* v4.9.100 机主令「微信语音没有显示真正的气泡」：真实聊天里的语音消息不再
     * 折叠成「[语音]」文字——带上转写文本与时长进 TA 手机里的会话，气泡层渲染
     * 成真语音胶囊（点按可用系统语音念转写、有真音频时直接回放） */
    if (kind === 'voice') {
      const v = o.voice ?? null;
      const transcript =
        (typeof v?.transcript === 'string' && v.transcript.trim()) ||
        (typeof v?.localText === 'string' && v.localText.trim()) ||
        '';
      const dur = typeof v?.duration === 'number' && v.duration > 0 ? Math.round(v.duration) : Math.max(1, Math.min(60, Math.round((transcript.length || 6) / 3)));
      const src = typeof v?.url === 'string' && v.url ? v.url : undefined;
      out.push({ me: o.role === 'user', text: (transcript || '……').slice(0, 220), time: typeof o.time === 'number' ? o.time : 0, kind: 'voice', dur, ...(src ? { src } : {}) });
      continue;
    }
    if (kind === 'image') {
      const d = typeof o.img?.desc === 'string' && o.img.desc.trim() ? o.img.desc.trim() : '';
      const iu = typeof o.img?.url === 'string' && o.img.url ? o.img.url : undefined;
      out.push({ me: o.role === 'user', text: (d || '一张照片').slice(0, 220), time: typeof o.time === 'number' ? o.time : 0, kind: 'image', ...(iu ? { src: iu } : {}) });
      continue;
    }
    let text = '';
    if (kind === 'sticker') text = typeof o.stk?.meaning === 'string' ? `[表情包] ${o.stk.meaning}` : '[表情包]';
    else if (kind === 'redpacket') text = '[红包]';
    else if (kind === 'text') text = typeof o.content === 'string' ? o.content : '';
    else if (kind === undefined || kind === '' || kind === 'text') text = typeof o.content === 'string' ? o.content : (typeof o.text === 'string' ? o.text : '');
    else continue; // 其余卡片/工具类消息不进展示
    const t = text.trim();
    if (!t) continue;
    out.push({ me: o.role === 'user' || o.role === 'me', text: t.slice(0, 220), time: typeof o.time === 'number' ? o.time : 0 });
  }
  return out;
}

/** 读取 TA 与机主的真实聊天（微信 > 信息 > QQ 三端顺位），TA 手机视角转行 */
function readRealChats(contactId: string): { msgs: RealChatLine[]; source: string } {
  const tries: [string, string][] = [
    [`wx-chat-msgs:${contactId}`, '微信'],
    // v4.9.87 修复：信息端现行写入键是 ios-chat-msgs:c:<id>（旧版才有 sms:c: 前缀）——两个都试
    [`ios-chat-msgs:c:${contactId}`, '信息'],
    [`ios-chat-msgs:sms:c:${contactId}`, '信息'],
    [`qq-chat-msgs:${contactId}`, 'QQ'],
  ];
  for (const [key, label] of tries) {
    try {
      const raw = kvGet<unknown>(key);
      const msgs = toRealLines(raw);
      if (msgs.length > 0) return { msgs: msgs.slice(-30), source: label };
    } catch { /* 坏档静默，试下一端 */ }
  }
  return { msgs: [], source: '微信' };
}

// ---------------- TA 手机锁屏（v4.9.88 第 12 轮机主令「查手机添加锁屏」） ----------------

/** 锁屏通知行（TA 视角收到的）：机主发来的最新微信 / TA 手机里的未接来电 */
interface PeekLockNotif {
  kind: 'wx' | 'miss';
  title: string;
  text: string;
  time: string;
}

/** 锁屏通知时间（HH:MM / 昨天 / M/D） */
function lockTimeOf(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const yest = new Date(now.getTime() - 86_400_000);
  if (d.toDateString() === yest.toDateString()) return '昨天';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

// ---------------- v4.9.101 TA 通知中心 + 主屏未读角标（同一数据源） ----------------

/** 通知中心条目（TA 视角收到的）：机主/好友微信 · 未接来电 · 短信，点开直达对应 App */
interface TaNotice {
  key: string;
  appId: AppId;
  appName: string;
  title: string;
  text: string;
  when: string;
}

/** 会话最后一条是不是对方发来的（TA 还没回 → 未读） */
function lastFromPeer(lines: { me?: boolean }[] | undefined): boolean {
  if (!lines || lines.length === 0) return false;
  return !lines[lines.length - 1]?.me;
}

/** TA 手机的通知聚合：机主最新微信 > 好友微信未读(≤2) > 未接来电(≤2) > 短信(≤2)，最多 6 条 */
function taNoticesOf(pack: PeekPack | null, realMsgs: RealChatLine[], ownerName: string): TaNotice[] {
  const out: TaNotice[] = [];
  const lastFromMe = [...realMsgs].reverse().find((m) => m.me);
  if (lastFromMe) {
    out.push({ key: 'owner-wx', appId: 'wechat', appName: '微信', title: ownerName, text: lastFromMe.text, when: lockTimeOf(lastFromMe.time) });
  }
  for (const c of pack?.wxChats ?? []) {
    if (out.filter((n) => n.key.startsWith('wx-')).length >= 2) break;
    if (!lastFromPeer(c.lines)) continue;
    const last = c.lines[c.lines.length - 1];
    out.push({
      key: `wx-${c.peer}`, appId: 'wechat', appName: '微信',
      title: c.remark || c.peer,
      text: last?.kind === 'voice' ? `[语音] ${last.text}` : last?.kind === 'image' ? `[照片] ${last.text}` : (last?.text ?? ''),
      when: '微信',
    });
  }
  let missN = 0;
  for (const c of pack?.calls ?? []) {
    if (missN >= 2) break;
    if (c.kind !== 'miss') continue;
    missN++;
    out.push({
      key: `miss-${c.name}-${missN}`, appId: 'phone', appName: '电话',
      title: c.name, text: c.note ? '未接来电，还给你留了语音留言' : '未接来电', when: c.when,
    });
  }
  let smsN = 0;
  for (const s of pack?.sms ?? []) {
    if (smsN >= 2) break;
    if (s.lines && !lastFromPeer(s.lines)) continue;
    smsN++;
    out.push({ key: `sms-${s.from}-${smsN}`, appId: 'chat', appName: '信息', title: s.from, text: s.text, when: s.when });
  }
  return out.slice(0, 6);
}

/** 主屏未读角标：微信（机主未读 + 好友未回）/ 电话（未接来电）/ 信息（未回短信） */
function taBadgesOf(pack: PeekPack | null, realMsgs: RealChatLine[]): Partial<Record<AppId, number>> {
  const badges: Partial<Record<AppId, number>> = {};
  const wx = ([...realMsgs].reverse().find((m) => m.me) ? 1 : 0) + (pack?.wxChats ?? []).filter((c) => lastFromPeer(c.lines)).length;
  if (wx > 0) badges.wechat = wx;
  const miss = (pack?.calls ?? []).filter((c) => c.kind === 'miss').length;
  if (miss > 0) badges.phone = miss;
  const sms = (pack?.sms ?? []).filter((s) => !s.lines || lastFromPeer(s.lines)).length;
  if (sms > 0) badges.chat = sms;
  return badges;
}

/* v4.9.103 机主令「查手机角标为什么点进去不消失」：角标从“算出来”变成“算出来 - 已读”——
 * 打开对应 App（微信/电话/信息）时把当前角标数记进“已读水位”（kv 按联系人持久化），
 * 同样的消息不再亮灯；之后又来新消息（数量涨过水位）才重新亮，与 iOS 真实语义一致。
 * 换一批重造对应段 → 水位清零（新内容重新亮灯）。 */
const BADGE_APPS: readonly AppId[] = ['wechat', 'phone', 'chat'] as const;
/** 换一批某段后要重置已读水位的 App（wxChats/moments→微信；calls→电话；sms→信息） */
const SECTION_BADGE_APP: Partial<Record<PeekSection, AppId>> = {
  wxChats: 'wechat', moments: 'wechat', wallet: 'wechat', remark: 'wechat',
  calls: 'phone', sms: 'chat',
};
function peekBadgeReadKey(cid: string): string {
  return `phone-peek-badge-read-v1:${cid}`;
}

/** 主屏图标右上角 iOS 红点角标（白描边压住壁纸底色） */
function HomeBadge({ n, testId }: { n: number; testId: string }) {
  return (
    <span
      data-testid={testId}
      aria-label={`${n} 条未读`}
      className="absolute -right-[5px] -top-[5px] z-10 flex h-[19px] min-w-[19px] items-center justify-center rounded-full bg-[#FF3B30] px-[5px] text-[10.5px] font-bold leading-none text-white shadow-[0_2px_6px_rgba(0,0,0,0.25)] ring-2 ring-white/50"
    >
      {n > 99 ? '99+' : n}
    </span>
  );
}

/**
 * TA 的手机锁屏（与机主锁屏同款 UI：日期+农历+超大时钟、磨砂小组件胶囊、上滑解锁、
 * 机主真组件 PasscodePad 密码键盘、错误抖动+5 次锁 1 分钟）。差异点（都是「TA 的手机」的戏）：
 * - 密码是 TA 按人设+记忆设的 4 位数（问 TA 本人可能问得到——TA 按人设决定告不告诉）；
 * - 通知卡显示机主发来的最新微信与 TA 的未接来电（TA 视角收到的）；
 * - 输错 2 次出现「面容 ID」兜底（TA 不肯说密码也进得去 TA 的手机）；
 * - 「问问 TA 本人？」展开 TA 设密的原因 hint（与支付密码键盘同款求助条）。
 * pwd=null 表示密码还在按人设生成中：键盘可先输，生成到位自动校验。
 * pwd=''（v4.9.90）表示 TA 按人设压根没设锁屏密码：上滑直接解锁，不进键盘。
 */
function TaLockScreen({
  charName, wallSrc, grad, battery, weatherCond, weatherTemp, notifs,
  pwd, hint, onUnlock, onExit, onWrongPwd,
}: {
  charName: string;
  /** 锁屏壁纸（lockSrc ?? 主屏 src；都无图回退暖色渐变） */
  wallSrc: string | null;
  /** 无图回退渐变（gradOf(contact.id)） */
  grad: string;
  /** TA 的手机电量（pack.device） */
  battery: number;
  weatherCond: string;
  weatherTemp: number;
  notifs: PeekLockNotif[];
  /** TA 的 4 位锁屏密码（null = 还在生成；'' = TA 按人设没设密码——上滑直开） */
  pwd: string | null;
  hint: string;
  onUnlock: () => void;
  onExit: () => void;
  /** v4.9.100 机主令「我输错密码也让他知道」：每输错一次回调（次数由外部记录/决定要不要发消息） */
  onWrongPwd?: (fails: number) => void;
}) {
  const now = useNow();
  const [mode, setMode] = useState<'lock' | 'passcode'>('lock');
  const [errText, setErrText] = useState('');
  const [errSignal, setErrSignal] = useState(0);
  const [fails, setFails] = useState(0);
  const [lockUntil, setLockUntil] = useState(0);
  const [hintOpen, setHintOpen] = useState(false);
  /** pwd 未生成到位时暂存的输入（到位后自动校验） */
  const [pendingCode, setPendingCode] = useState('');
  /** 面容 ID 兜底：idle / scanning（扫 0.9s 直接解锁） */
  const [faceId, setFaceId] = useState<'idle' | 'scanning'>('idle');

  const lockedOut = lockUntil > Date.now();
  const lockRemaining = lockedOut ? Math.ceil((lockUntil - Date.now()) / 1000) : 0;

  // 上滑手势（与机主锁屏同款：拖起内容层，松手超过阈值进密码键盘）
  const [dy, setDy] = useState(0);
  const dyRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const draggingRef = useRef(false);
  const startY = useRef(0);

  const dateLine = now ? `${formatSolarShort(now)} · ${formatLunarDate(now)}` : '';
  const wCode = wcodeOf(weatherCond || '多云');
  const WIcon = weatherCodeInfo(wCode).Icon;

  // 锁定到期自动清理（now 每秒驱动重渲染）
  useEffect(() => {
    if (lockUntil > 0 && Date.now() >= lockUntil) {
      setLockUntil(0);
      setErrText('');
      setFails(0);
    }
  }, [lockUntil, now]);

  const setDyBoth = (v: number) => {
    dyRef.current = v;
    setDy(v);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'lock') return;
    if ((e.target as HTMLElement).closest('button')) return;
    draggingRef.current = true;
    setIsDragging(true);
    startY.current = e.clientY;
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const d = e.clientY - startY.current;
    setDyBoth(d < 0 ? d : d * 0.28);
  };
  const endDrag = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);
    if (dyRef.current < -110) {
      setDyBoth(0);
      /* v4.9.90 机主令「让他根据人设记忆上下文来决定要不要设密码」：
       * pwd='' = TA 按人设压根没设锁屏密码——上滑直接解锁，不进密码键盘 */
      if (pwd === '') {
        onUnlock();
        return;
      }
      setMode('passcode');
    } else {
      setDyBoth(0);
    }
  };

  // 校验 4 位密码（pwd 未生成到位先暂存）
  const verify = (code: string) => {
    if (lockedOut) return;
    if (!pwd) {
      setPendingCode(code);
      return;
    }
    if (code === pwd) {
      setErrText('');
      setFails(0);
      try {
        navigator.vibrate?.(10);
      } catch {
        /* 震动不可用 */
      }
      onUnlock();
    } else {
      const next = fails + 1;
      setFails(next);
      setErrSignal((s) => s + 1);
      /* v4.9.100 机主令「我输错密码也让他知道」：每输错一次上报（行动日志 + TA 是否发消息由外部拿贼） */
      try {
        onWrongPwd?.(next);
      } catch { /* 日志失败不阻塞 */ }
      try {
        navigator.vibrate?.([60, 40, 60]);
      } catch {
        /* 震动不可用 */
      }
      if (next >= 5) {
        setLockUntil(Date.now() + 60_000);
        setErrText('密码错误次数过多，请 1 分钟后再试（或试试面容 ID）');
      } else {
        setErrText('密码错误，请重试');
      }
    }
  };

  // v4.9.90：生成结果出来是「TA 没设密码」（pwd=''）——若已停在键盘页则直接解锁
  useEffect(() => {
    if (pwd === '' && mode === 'passcode') onUnlock();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pwd, mode]);

  // pwd 生成到位后补校验暂存的输入
  useEffect(() => {
    if (pwd && pendingCode) {
      const code = pendingCode;
      setPendingCode('');
      verify(code);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pwd, pendingCode]);

  // 面容 ID：扫 0.9s 解锁（兜底通道——TA 不肯说密码也能进 TA 的手机）
  const runFaceId = () => {
    if (faceId !== 'idle') return;
    setFaceId('scanning');
    window.setTimeout(() => {
      setFaceId('idle');
      onUnlock();
    }, 900);
  };

  return (
    <motion.div
      className="absolute inset-0 z-40 select-none overflow-hidden"
      style={{ touchAction: 'none' }}
      // 解锁退场：整层继续上滑并淡出（与机主锁屏同款动画语言）
      exit={{ y: -420, opacity: 0 }}
      transition={{ duration: 0.3, ease: [0.32, 0.72, 0, 1] }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={endDrag}
      role="dialog"
      aria-label={`${charName} 的手机锁屏`}
    >
      {/* 壁纸层：锁屏壁纸（未单独设置时跟主屏同一张）+ 深色渐变护读 */}
      {wallSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={wallSrc} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0" style={{ background: grad }} />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-black/10 to-black/35" />

      {/* 右上角退出胶囊（不想解锁也能回到联系人选择；同主屏顶栏胶囊语言） */}
      <div className="absolute inset-x-0 top-0 z-10 mx-auto flex w-full max-w-[520px] items-center justify-end px-4 pt-[60px]">
        <button
          type="button"
          aria-label="退出 TA 的手机，返回联系人选择"
          onClick={onExit}
          className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-white transition active:scale-95 ${WALL_PILL}`}
        >
          <LogOut className="h-3.5 w-3.5" strokeWidth={2.4} />
          退出
        </button>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {mode === 'lock' ? (
          <motion.div
            key="lock"
            className="absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, y: -30 }}
            transition={{ duration: 0.2 }}
          >
            <div
              className={`absolute inset-0 flex flex-col text-white ${WALL_TEXT}`}
              style={{
                transform: `translateY(${dy}px)`,
                opacity: Math.max(0.3, 1 + Math.min(0, dy) / 420),
                transition: isDragging
                  ? 'none'
                  : 'transform 0.32s cubic-bezier(0.32,0.72,0,1), opacity 0.32s ease',
              }}
            >
              {/* 日期 + 农历 + 大时钟（与机主锁屏同款版式） */}
              <div className="flex flex-col items-center px-6 pt-[82px]">
                {dateLine && <p className="text-center text-[15px] font-medium tracking-[0.02em] opacity-90">{dateLine}</p>}
                <p
                  className="mt-1.5 text-center text-[86px] font-semibold leading-[1.04] tracking-[-0.02em] tabular-nums"
                  style={{ textShadow: '0 2px 20px rgba(0,0,0,0.28)' }}
                >
                  {now ? formatIOSTime(now) : ''}
                </p>
              </div>

              {/* 磨砂小组件胶囊：TA 的设备名/电量 · 天气 · 日期（与机主锁屏同款结构） */}
              <div className="mt-7 flex justify-center px-6">
                <div
                  className="flex h-[58px] items-center gap-4 rounded-[29px] bg-white/12 px-5 ring-1 ring-white/15 backdrop-blur-xl"
                  role="status"
                  aria-label="TA 的锁屏小组件"
                >
                  <div className="flex flex-col gap-[6px]">
                    <span className="max-w-[110px] truncate text-[11px] font-semibold leading-none opacity-95">{charName}的iPhone</span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-semibold leading-none tabular-nums">{Math.round(battery)}%</span>
                      <div className="h-[3px] w-[32px] overflow-hidden rounded-full bg-white/20">
                        <div
                          className="h-full rounded-full bg-white/85"
                          style={{ width: `${Math.min(100, Math.max(2, battery))}%` }}
                        />
                      </div>
                    </div>
                  </div>
                  <span className="h-7 w-px bg-white/20" aria-hidden="true" />
                  <div className="flex items-center gap-1.5" aria-label="TA 那边的天气">
                    <WIcon className="h-[17px] w-[17px]" strokeWidth={1.8} />
                    <span className="text-[12px] font-semibold leading-none tabular-nums">{Math.round(weatherTemp)}°</span>
                  </div>
                  <span className="h-7 w-px bg-white/20" aria-hidden="true" />
                  <div className="flex items-baseline gap-[3px]" aria-label="日期">
                    <span className="text-[15px] font-semibold leading-none tabular-nums">{now ? now.getDate() : '--'}</span>
                    <span className="text-[10px] font-medium leading-none opacity-70">{now ? `周${'日一二三四五六'[now.getDay()]}` : ''}</span>
                  </div>
                </div>
              </div>

              {/* 通知卡（TA 视角收到的）：机主发来的最新微信 + TA 的未接来电 */}
              {notifs.length > 0 && (
                <div className="mt-4 flex w-full flex-col gap-2 self-center px-5 sm:max-w-[420px]">
                  {notifs.map((n, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-3 rounded-[18px] bg-white/12 px-3.5 py-2.5 ring-1 ring-white/15 backdrop-blur-xl"
                    >
                      <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] bg-white/15">
                        {n.kind === 'wx' ? (
                          <MessageCircle className="h-[19px] w-[19px] text-white" strokeWidth={2} />
                        ) : (
                          <PhoneMissed className="h-[19px] w-[19px] text-white" strokeWidth={2} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[13px] font-semibold leading-none">
                            {n.kind === 'wx' ? `微信 · ${n.title}` : n.title}
                          </span>
                          <span className="shrink-0 text-[11px] leading-none opacity-70">{n.time}</span>
                        </div>
                        <p className="mt-1 truncate text-[12px] leading-[15px] opacity-85">{n.text}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex-1" />

              {/* 底部：上滑提示 + 手电筒/相机（视觉克隆，不可点）+ Home 横杠 */}
              <p className="pb-4 text-center text-[12px] font-normal tracking-[0.18em] opacity-55">向上轻扫以解锁</p>
              <div className="relative flex items-center justify-between px-12 pb-[58px]">
                <span
                  aria-hidden="true"
                  className="flex h-[50px] w-[50px] items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/18 backdrop-blur-xl"
                >
                  <Flashlight className="h-[22px] w-[22px]" strokeWidth={1.9} />
                </span>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-1/2 h-[5px] w-[134px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/80"
                />
                <span
                  aria-hidden="true"
                  className="flex h-[50px] w-[50px] items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/18 backdrop-blur-xl"
                >
                  <Camera className="h-[22px] w-[22px]" strokeWidth={1.9} />
                </span>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="pass"
            className="absolute inset-0 flex flex-col items-center bg-black/45 pb-[40px] backdrop-blur-2xl"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            {/* v1.9.46 顶部占位（与机主锁屏密码页同款；毛玻璃罩仍铺满全屏） */}
            <div className="ph-lock-pad-top h-[120px]" />
            <p className="text-[17px] font-medium text-white">输入密码</p>
            <p className="mt-1 text-[13px] text-white/55">{charName} 的手机</p>
            <PasscodePad
              length={4}
              light
              onComplete={verify}
              errorSignal={errSignal}
              disabled={lockedOut}
              className="mt-4"
            />
            <p className="mt-3 min-h-[20px] text-center text-[13px] font-medium text-[#FF453A]" role="alert">
              {pwd === null && !pendingCode
                ? 'TA 正在想 TA 的锁屏密码…'
                : lockedOut
                  ? `请 ${lockRemaining} 秒后再试（或试试面容 ID）`
                  : errText}
            </p>

            {/* 面容 ID 兜底（输错 2 次后出现）：扫 0.9s 直接解锁——TA 不肯说密码也进得去 */}
            {fails >= 2 && !lockedOut && (
              <button
                type="button"
                onClick={runFaceId}
                disabled={faceId === 'scanning'}
                className="mt-2 flex items-center gap-2 rounded-full bg-white/15 px-5 py-2.5 text-[14px] font-medium text-white ring-1 ring-white/18 backdrop-blur-xl transition active:scale-95 disabled:opacity-70"
              >
                {faceId === 'scanning' ? (
                  <>
                    <Loader2 className="h-[18px] w-[18px] animate-spin" strokeWidth={2} aria-hidden="true" />
                    正在识别…
                  </>
                ) : (
                  <>
                    <ScanFace className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
                    面容 ID
                  </>
                )}
              </button>
            )}

            {/* 问问 TA 本人（与支付密码键盘同款求助条）：展开 TA 设密的原因 */}
            <button
              type="button"
              onClick={() => setHintOpen((v) => !v)}
              className="mt-3 rounded-full px-6 py-1.5 text-[14px] text-white/60 transition active:opacity-60"
            >
              {hintOpen ? '收起提示' : '问问 TA 本人？'}
            </button>
            {hintOpen && (
              <p className="mx-6 mt-1 max-w-[300px] rounded-[10px] bg-white/[0.08] px-3 py-2 text-center text-[12.5px] leading-relaxed text-white/75">
                {hint
                  ? `TA 设密码时说过：「${hint}」——回微信里问 TA，说不定就告诉你了。`
                  : '这串数字对 TA 有特别的意义——回微信里问问 TA 本人吧。'}
              </p>
            )}

            <button
              type="button"
              className="mt-auto rounded-full px-6 py-2 text-[17px] text-white/90 transition active:opacity-60"
              onClick={() => {
                setMode('lock');
                setErrText('');
                setHintOpen(false);
              }}
            >
              取消
            </button>
            <div className="h-[30px]" aria-hidden="true" />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

// ---------------- 组件 ----------------

export default function PhonePeekApp() {
  const me = useMyGlobalIdentity();
  const imgCfg = useSettings((s) => s.imgGenConfig);
  /* v4.9.96 机主令「为什么生成一直生成我的昵称天使，不生成宝宝或者真实名字，把昵称提示词删除」：
   * me.name 的优先链是「微信平台名(昵称) > 设置名字 > 情侣空间名」——昵称「天使」会一路
   * 漏进生成提示词（ownerName/history 标签），TA 手机里的备注/备忘录/朋友圈就全喊昵称。
   * 这里把优先级倒过来：设置里的真名（如「凡凡」）优先，真名没填才退回 me.name；
   * 提示词红线继续要求爱称/真名称呼，昵称不再进提示词。 */
  const profileName = useSettings((s) => (s.profile?.name ?? '').trim());
  const ownerNameReal = profileName || me.name;
  const [stage, setStage] = useState<Stage>('pick');
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [contact, setContact] = useState<ContactRecord | null>(null);
  /** v4.9.86 机主令「如果是我，就显示我的手机号」：机主 user 档案里的手机号（详情页机主行显示用） */
  const [ownerPhone, setOwnerPhone] = useState('');
  const [pack, setPack] = useState<PeekPack | null>(null);
  /** 当前打开的 App（TA 手机里的，AppId 与机主手机同套） */
  const [subPage, setSubPage] = useState<AppId | null>(null);
  const [busySection, setBusySection] = useState<PeekSection | null>(null);
  const [busyApp, setBusyApp] = useState<string | null>(null);
  /** v4.9.91 机主令「换一批生成不了」：生成/换一批失败的提示（3.2s 自落；空串=无） */
  const [genError, setGenError] = useState('');
  useEffect(() => {
    if (!genError) return;
    const t = window.setTimeout(() => setGenError(''), 3200);
    return () => window.clearTimeout(t);
  }, [genError]);
  /* v4.9.96 机主令「重新生成以后让他可以返回，我去玩别的，他继续生成，生成完给我一个提示」：
   * v4.9.100 机主令「生成完以后给我弹出一个弹窗，取消或去看看」：绿胶囊提醒升级弹窗卡
   *  （居中毛玻璃卡：标题 + 取消/去看看双钮；TA 手机屏内与联系人选择页都收得到） */
  const [donePopup, setDonePopup] = useState<{ label: string; go?: AppId } | null>(null);
  /* v4.9.100 机主令「那个提示让他不要一直显示」：换一批顶部的「正在生成」胶囊只亮 4.5s
   *  即淡出（生成继续后台跑，不受影响；完成时弹窗提醒） */
  const [veilVisible, setVeilVisible] = useState(false);
  useEffect(() => {
    if (!busySection && !busyApp) return;
    setVeilVisible(true);
    const t = window.setTimeout(() => setVeilVisible(false), 4500);
    return () => window.clearTimeout(t);
  }, [busySection, busyApp]);
  /** boot 生成期点了「先去逛逛」→ true：生成继续后台跑，完成/失败都改发胶囊提示，不再接回 boot 页 */
  const bootBgRef = useRef(false);
  const [bootStep, setBootStep] = useState(0);
  const [bootError, setBootError] = useState('');
  /* v4.9.94 异步任务轮询：boot 期显示真实进度（第 n/总 批 · 当前在翻什么） */
  const [bootProgress, setBootProgress] = useState('');
  const [wall, setWall] = useState<PeekWallState | null>(null);

  /** v4.9.89 机主令「主题里让用户可以选择图标还有外观」：TA 的外观/图标选择
   *  （主题页改 → onLookChange 回调这里重设 → 深色 = TA 屏内 dark 类真生效，图标按 TA 的样式渲染） */
  const peekLookHash = (salt: number) => {
    const id = contact?.id ?? '';
    let h = salt;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    return h;
  };
  const [look, setLook] = useState<PeekTaLook>(() => ({
    appearance: (['light', 'dark', 'auto'] as const)[peekLookHash(7) % 3],
    iconStyle: (['real', 'glass', 'liquid'] as const)[peekLookHash(13) % 3] as IconStyle,
  }));
  /** TA 手机已应用的自定义 CSS（微信主题页「自定义CSS」Tab；scope 进 TA 屏，不影响机主） */
  const [taCss, setTaCss] = useState('');
  useEffect(() => {
    if (contact) {
      setLook(loadPeekLook(contact.id, peekLookHash(7) % 3));
      try {
        setTaCss(loadPeekWxStyle(contact.id).css ?? '');
      } catch {
        setTaCss('');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contact?.id]);
  const [realMsgs, setRealMsgs] = useState<RealChatLine[]>([]);
  const [realSource, setRealSource] = useState('微信');
  /* v4.9.103 已读水位（角标点进 App 清零）：按联系人 kv 持久化——进 TA 手机时读入 */
  const [badgeRead, setBadgeRead] = useState<Partial<Record<AppId, number>>>({});
  const [clock, setClock] = useState(() => new Date());
  /** TA 主屏当前页 + 页点显隐（翻页/滑动后短暂显示页点，平时显示搜索胶囊——同机主主屏） */
  const [homePage, setHomePage] = useState(0);
  const [dotsVisible, setDotsVisible] = useState(false);
  const [spotOpen, setSpotOpen] = useState(false);
  const [spotQuery, setSpotQuery] = useState('');
  /* v4.9.101 TA 通知中心：主屏顶部下拉 / 顶栏铃铛入口；「清空通知」只记 key，
   *  本次会话内不再出现（换一批/重进 TA 手机后通知自然刷新） */
  const [ncOpen, setNcOpen] = useState(false);
  const [ncDismissed, setNcDismissed] = useState<string[]>([]);
  // v4.9.88 第 12 轮机主令「查手机添加锁屏」：进 TA 的手机先过 TA 按人设+记忆设的锁屏密码
  /** 当前 TA 的手机是否处于锁屏态（每次重开查手机都会重新上锁；App 会话内解锁过不再锁） */
  const [locked, setLocked] = useState(false);
  /** TA 的 4 位锁屏密码（null = 还在按人设+记忆生成中；生成后缓存 kv 秒回） */
  const [lockPwd, setLockPwd] = useState<string | null>(null);
  /** TA 设锁屏密码的原因（锁屏键盘「问问 TA 本人？」展开用） */
  const [lockHint, setLockHint] = useState('');
  /** 本次 App 会话内解锁过的联系人（切出去再进来不重复输密码；重开查手机重新上锁） */
  const unlockedRef = useRef<Set<string>>(new Set());
  // 深浅主题（ProfileCard/NeteaseCard 克隆按机主真组件同款 ternary 运行时换色，与各自的 dark: 变体配合）
  // v4.9.89：跟 TA 的外观走（dark = TA 屏 dark；auto = 跟机主/系统；light = 浅）
  const themeMode = useSettings((s) => s.theme);
  const systemDark = useSystemDark();
  const dark =
    look.appearance === 'dark' ||
    (look.appearance !== 'light' && selectResolvedTheme(themeMode, systemDark) === 'dark');

  /* v4.9.98 机主令「TA 每换一个时段（午→下午），绿胶囊提醒 TA 换成在做什么了」：
   * 进 TA 手机后每 30s 对表一次时段（与 status 段 events 的 slot 同口径）——会话内时段
   * 切换立即弹绿胶囊（点击直达健康 App「当前事件」页）；机主上次看 TA 的时段记 kv，
   * 隔一顿饭再进来（中午看的、下午再进）同样提醒一次。锁屏态不打扰（解锁后才弹）。 */
  const [slotPush, setSlotPush] = useState<string | null>(null);
  const slotSeenRef = useRef('');
  useEffect(() => {
    if (stage !== 'phone' || locked || !contact) return;
    const seenKey = `peek-slot-seen:${contact.id}`;
    const check = (first: boolean) => {
      const now = peekStatusSlotNow();
      if (!first && now === slotSeenRef.current) return;
      const prev = first ? (kvGet<string>(seenKey) ?? '') : slotSeenRef.current;
      if (prev && prev !== now) {
        setSlotPush(`${peekStatusSlotLabel(now)}了，看看 TA 换成在做什么了`);
      }
      slotSeenRef.current = now;
      kvSet(seenKey, now);
    };
    check(true);
    const t = setInterval(() => check(false), 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, locked, contact?.id]);
  useEffect(() => {
    if (!slotPush) return;
    const t = window.setTimeout(() => setSlotPush(null), 6500);
    return () => window.clearTimeout(t);
  }, [slotPush]);

  // 联系人列表（char + npc；机主本人除外）+ 机主档案手机号
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const all = await listContactsFor('wx');
        if (alive) {
          setContacts(all.filter((c) => c.kind !== 'user'));
          const meRec = all.find((c) => c.kind === 'user' && !c.altOf);
          setOwnerPhone(meRec?.phone?.trim() ?? '');
        }
      } catch {
        if (alive) setContacts([]);
      }
    })();
    return () => { alive = false; };
  }, []);

  // 时钟（30s 一跳：日历小组件用；主屏大钟由 ClockGridWidget 自跳）
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // boot 等待动画文案轮换
  useEffect(() => {
    if (stage !== 'boot') return;
    const t = setInterval(() => setBootStep((s) => (s + 1) % BOOT_STEPS.length), 2600);
    return () => clearInterval(t);
  }, [stage]);

  const charName = useMemo(() => (contact ? displayNameOf(contact, 'wx') || contact.name : ''), [contact]);
  const taAvatar = useMemo(
    () => (contact ? avatarFor(contact, 'wx') ?? avatarFor(contact, 'sms') ?? contact.avatar : null),
    [contact],
  );

  // ---------- 上下文组装 + 生成 ----------

  /** v4.9.94 机主令「浏览器还是生成超时了」根修·第三刀（异步任务轮询）：
   * 前端不再握着一次长请求等 LLM——POST 秒回 { jobId }，然后每 1.6s 轮询
   * GET /api/phone-peek?jobId=…。前置网关只看得到毫秒级的 POST/轮询，永远不会再回
   * HTML 504（前两轮「Unexpected token '<'」/「生成超时了」的病根彻底拆除）。
   * 兼容：服务端旧响应直接带 pack 也认；任务丢了（服务重启）给可重试的中文提示。 */
  const generate = useCallback(async (c: ContactRecord, sections: PeekSection[], appTargets?: string[], onProgress?: (done: number, total: number, step: string) => void) => {
    const name = displayNameOf(c, 'wx') || c.name;
    const real = readRealChats(c.id);
    const historyLines = real.msgs.slice(-16).map((m) => `${m.me ? `${ownerNameReal || '机主'}：` : `${name}：`}${m.text}`);
    let memories = '';
    try {
      memories = recallRelevantMemories(c.id, `${ownerNameReal} 我们 约会 见面 纪念日 生日 最近聊天 心情`, { maxRows: 8, minScore: 0 })
        .map((h) => `- ${h.content}`)
        .join('\n')
        .slice(0, 2400);
    } catch { /* 记忆库异常不阻塞生成 */ }
    let persona = '';
    try {
      persona = buildPersonaSystemPrompt(c, { channel: '查手机', userName: ownerNameReal || null });
    } catch { /* 人设组装异常退化为仅名字 */ }
    const res = await fetch('/api/phone-peek', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        charName: name,
        persona,
        ownerName: ownerNameReal,
        history: historyLines,
        memories,
        sections,
        ...(appTargets && appTargets.length > 0 ? { appTargets } : {}),
        // 与 game-ai 同口径：把设置里的聊天 API 配置带给服务端（未配置时后端报中文错误）。
        // v4.9.94 异步任务化后 maxTokens 由服务端按批分级（大段 3400 / 轻段 2600，恒≤4096），
        // 客户端不再自行拔高（旧整包拔 5000 的时代结束——分批后没有一次输出 5000 的场景）。
        config: useSettings.getState().apiConfig,
      }),
    });
    const rawText = await res.text();
    let data: { jobId?: string; total?: number; pack?: Partial<PeekPack>; error?: string };
    try {
      data = rawText ? (JSON.parse(rawText) as { jobId?: string; total?: number; pack?: Partial<PeekPack>; error?: string }) : {};
    } catch {
      const head = rawText.trim().slice(0, 200).toLowerCase();
      if (head.startsWith('<')) throw new Error('生成超时了，稍等半分钟再点一次');
      throw new Error('返回格式异常，再试一次');
    }
    if (data.error) throw new Error(data.error);
    if (!data.jobId) return data.pack ?? {}; // 旧服务端兼容：直出 pack

    // ---- 轮询任务（服务端后台逐批生成；这里每次请求都是毫秒级，网关稳过） ----
    /* v4.9.95：上游单批超时抬到 150s + 失败重试一次后，慢上游单批最坏 ~5 分钟——
     * 总时限 6 分钟兜不住了，抬到 11 分钟（< 服务端任务 TTL 12 分钟；boot 页有实时进度
     * 「正在翻TA的微信聊天…(2/9)」，等待有反馈不是黑屏干等） */
    const deadline = Date.now() + 11 * 60_000;
    let lastJson = '';
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1600));
      let pollText = '';
      let pollOk = true;
      try {
        const poll = await fetch(`/api/phone-peek?jobId=${encodeURIComponent(data.jobId)}`, {
          signal: AbortSignal.timeout(15_000),
        });
        pollText = await poll.text();
      } catch { continue; /* 网络抖动：接着轮 */ }
      let j: {
        status?: string; done?: number; total?: number; step?: string;
        pack?: Partial<PeekPack>; failed?: string[]; error?: string;
      };
      try {
        j = pollText ? (JSON.parse(pollText) as typeof j) : {};
      } catch {
        const head = pollText.trim().slice(0, 200).toLowerCase();
        if (head.startsWith('<')) throw new Error('生成超时了，稍等半分钟再点一次');
        pollOk = false; j = {};
      }
      if (!pollOk) continue;
      lastJson = pollText.slice(0, 300);
      if (j.status === 'running') {
        if (typeof j.done === 'number' && typeof j.total === 'number' && j.total > 0) onProgress?.(j.done, j.total, j.step ?? '');
        continue;
      }
      if (j.status === 'missing') throw new Error('生成任务不在了（服务可能重启过），再点一次就好');
      if (j.status === 'done') {
        const pack = j.pack ?? {};
        const got = new Set(sectionsOfPartial(pack));
        // 本次点名要的段（apps 按 AppId 记）一个都没归出来 → 按失败抛（换一批保旧内容）
        const wanted = sections.filter((s) => s !== 'apps');
        const gotAny = wanted.length === 0 ? Object.keys(pack.apps ?? {}).length > 0 : wanted.some((s) => got.has(s));
        if (!gotAny && (appTargets ?? []).length === 0) throw new Error(j.error || '生成失败，再点一次');
        if (!gotAny && (appTargets ?? []).length > 0 && Object.keys(pack.apps ?? {}).length === 0) {
          throw new Error(j.error || '生成失败，再点一次');
        }
        return pack;
      }
      throw new Error(j.error || '生成失败，再点一次');
    }
    throw new Error(lastJson ? '生成太慢了，网络或接口不稳定，稍等半分钟再点一次' : '生成超时了，稍等半分钟再点一次');
  }, [ownerNameReal]);

  /** 首次进入 TA 的手机（有缓存秒进，否则走 boot 生成） */
  const openPhone = useCallback(async (c: ContactRecord) => {
    setContact(c);
    setSubPage(null);
    setHomePage(0);
    setBootError('');
    setBootStep(0);
    /* v4.9.100 行动日志基线 + 本会话已翻过的 App 清零（退出时拿增量判断要不要让 TA 主动发消息） */
    try {
      sessionActBaseRef.current = peekActionCount(c.id);
    } catch {
      sessionActBaseRef.current = 0;
    }
    sessionOpenedRef.current = new Set();
    /* v4.9.103 已读水位读入（上次会话看过的消息不重新亮灯） */
    try {
      setBadgeRead(kvGet<Partial<Record<AppId, number>>>(peekBadgeReadKey(c.id)) ?? {});
    } catch {
      setBadgeRead({});
    }
    /* 记住这次看的是谁（生成完成弹窗「去看看」退出后也能重新进 TA 手机） */
    lastContactRef.current = c;
    const real = readRealChats(c.id);
    setRealMsgs(real.msgs);
    setRealSource(real.source);
    const name = displayNameOf(c, 'wx') || c.name;
    const cached = normalizePeekPack(kvGet<unknown>(peekPackKey(c.id)), name);
    const cachedWall = kvGet<PeekWallState | null>(peekWallKey(c.id));
    setWall(cachedWall ?? { desc: '', src: null });
    /* v4.9.88 锁屏 + v4.9.90 机主令「开关删除，让他根据人设记忆上下文来决定要不要设密码」：
     * 进 TA 的手机恒过锁屏（本 App 会话内解锁过不再锁）；pwd='' = TA 按人设没设密码，
     * 锁屏上滑直开不过键盘，hasPwd 由 ensurePeekLockInfo 按人设+记忆生成。 */
    setLocked(!unlockedRef.current.has(c.id));
    const cl = loadPeekLock(c.id);
    setLockPwd(cl ? cl.pwd : null);
    setLockHint(cl?.hint ?? '');
    if (!cl) {
      // 密码懒生成（缓存优先；LLM 失败哈希兜底——手机永远解得开，TA 也永远「知道」）
      void ensurePeekLockInfo({ contact: c, charName: name, ownerName: ownerNameReal })
        .then((info) => {
          setLockPwd(info.pwd);
          setLockHint(info.hint);
        })
        .catch(() => { /* 兜底已在 ensurePeekLockInfo 内落 kv */ });
    }
    if (cached && cached.createdAt > 0) {
      setPack(cached);
      setStage('phone');
      return;
    }
    setPack(null);
    setStage('boot');
    setBootProgress('');
    bootBgRef.current = false;
    try {
      const partial = await generate(
        c,
        PEEK_SECTIONS.filter((s) => s !== 'apps'),
        undefined,
        (done, total, step) => setBootProgress(`正在翻${step}…（${done + 1}/${total}）`),
      );
      const merged = mergePeekPack(null, partial, name);
      kvSet(peekPackKey(c.id), merged);
      setPack(merged);
      /* v4.9.96 机主令「让他可以返回，我去玩别的，他继续生成，生成完给我一个提示」：
       * boot 期点过「先去逛逛」→ 人已经在 TA 手机里玩了，不接回 boot——内容落盘 + 弹窗提醒 */
      if (bootBgRef.current) setDonePopup({ label: `${charName || name}的手机内容生成好了，随便逛` });
      else setStage('phone');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '生成失败';
      if (bootBgRef.current) setGenError(`TA的手机内容生成没成功：${msg}`);
      else setBootError(msg);
    }
  }, [generate, ownerNameReal]);

  /** 换一批某段（内容页右上角；其余段保留）——v4.9.91：只生成这一段（机主令
   *  「每个界面右上角的生成按钮只生成那一个APP就好了，不用全部生成」——本就是分段刷新，
   *  失败不再静默：吐司告诉机主为什么没换成，旧内容保留） */
  const refreshSection = useCallback(async (section: PeekSection) => {
    if (!contact || busySection || busyApp) return;
    const name = displayNameOf(contact, 'wx') || contact.name;
    setBusySection(section);
    try {
      const partial = await generate(contact, [section]);
      const merged = mergePeekPack(pack ?? emptyPeekPack(name), partial, name);
      /* v4.9.96 机主令「我用他的微信给许多人每一个人发的信息，重新生成以后不要显示了」：
       * 换一批把聊天段整段重造 → 机主替 TA 代发过的消息（kv 落盘的 live 消息）一并清掉
       * ——重新生成之前照常显示，重新生成之后不再显示。微信App会话场景 'wxApp'、
       * 通讯录/论坛私信场景 'wx'、信息App场景 'sms'。 */
      try {
        if (section === 'wxChats') {
          kvDelByPrefix(`phone-peek-peerchat-v1:${contact.id}:wxApp:`);
          kvDelByPrefix(`phone-peek-peerchat-v1:${contact.id}:wx:`);
        } else if (section === 'sms') {
          kvDelByPrefix(`phone-peek-peerchat-v1:${contact.id}:sms:`);
        }
      } catch { /* 清理失败不阻塞换批 */ }
      /* v4.9.103 换一批重造了这段 → 对应 App 的已读水位清零（新内容重新亮灯） */
      const badgeApp = SECTION_BADGE_APP[section];
      if (badgeApp) {
        const cid = contact.id;
        setBadgeRead((prev) => {
          if (!(badgeApp in prev)) return prev;
          const next = { ...prev };
          delete next[badgeApp];
          try {
            kvSet(peekBadgeReadKey(cid), next);
          } catch { /* kv 失败不阻塞 */ }
          return next;
        });
      }
      kvSet(peekPackKey(contact.id), merged);
      setPack(merged);
      setGenError('');
      setDonePopup({ label: `TA的${PEEK_SECTION_LABELS[section] ?? '手机'}已换好一批`, go: PEEK_SECTION_APP[section] });
    } catch (err) {
      setGenError(`换一批没成功：${err instanceof Error ? err.message : '生成失败，再试一次'}`);
    }
    finally { setBusySection(null); }
  }, [busyApp, busySection, contact, generate, pack]);

  /** 生成/换一批某个通用 App（apps 段按 AppId 懒生成——只生成这一个 App，不碰其它）。
   *  v4.9.91：失败不再静默——吐司提示原因（机主令「换一批生成不了」要看得见为什么） */
  const refreshApp = useCallback(async (appId: string) => {
    if (!contact || busySection || busyApp) return;
    const name = displayNameOf(contact, 'wx') || contact.name;
    setBusyApp(appId);
    try {
      const partial = await generate(contact, ['apps'], [appId]);
      const merged = mergePeekPack(pack ?? emptyPeekPack(name), partial, name);
      kvSet(peekPackKey(contact.id), merged);
      setPack(merged);
      setGenError('');
      setDonePopup({ label: `TA的${PEEK_APP_NAMES[appId] ?? '这个App'}已换好一批`, go: APP_MAP[appId] ? (appId as AppId) : undefined });
    } catch (err) {
      setGenError(`换一批没成功：${err instanceof Error ? err.message : '生成失败，再试一次'}`);
    }
    finally { setBusyApp(null); }
  }, [busyApp, busySection, contact, generate, pack]);

  /** 空包兜底重生成（生成彻底失败进来的「重新生成 TA 的手机内容」） */
  const regenerateAll = useCallback(async () => {
    if (!contact || busySection) return;
    const name = displayNameOf(contact, 'wx') || contact.name;
    setBusySection('device');
    try {
      const partial = await generate(contact, PEEK_SECTIONS.filter((s) => s !== 'apps'));
      const merged = mergePeekPack(pack ?? emptyPeekPack(name), partial, name);
      /* 重新生成整包 → 代发消息三个场景一并清空（同 wxChats 换批口径） */
      try {
        kvDelByPrefix(`phone-peek-peerchat-v1:${contact.id}:wxApp:`);
        kvDelByPrefix(`phone-peek-peerchat-v1:${contact.id}:wx:`);
        kvDelByPrefix(`phone-peek-peerchat-v1:${contact.id}:sms:`);
      } catch { /* 清理失败不阻塞 */ }
      /* v4.9.103 整包重造 → 已读水位全部清零 */
      try {
        kvSet(peekBadgeReadKey(contact.id), {});
      } catch { /* kv 失败不阻塞 */ }
      setBadgeRead({});
      kvSet(peekPackKey(contact.id), merged);
      setPack(merged);
      setDonePopup({ label: 'TA的手机内容重新生成好了' });
    } catch (err) {
      setGenError(`重新生成没成功：${err instanceof Error ? err.message : '生成失败，再试一次'}`);
    }
    finally { setBusySection(null); }
  }, [busySection, contact, generate, pack]);

  // ---------- 壁纸生成（配了生图 & 无缓存时异步补） ----------

  useEffect(() => {
    if (stage !== 'phone' || !contact || !pack?.device?.wallpaper) return;
    const desc = pack.device.wallpaper;
    // v4.9.80：机主上传的壁纸优先（desc='机主上传'），AI 生成管线不得覆写它；
    // v4.9.88：写入时从 kv 读当前值合并——锁屏壁纸（lockSrc）槽位不被主屏生成覆写
    if (wall && wall.desc === '机主上传' && wall.src) return;
    if (wall && wall.src && wall.desc === desc) return;
    const canGen = imgCfg.enabled && imgGenConfigReady(imgCfg);
    if (!canGen) {
      if (!wall || wall.desc !== desc) {
        const cur = kvGet<PeekWallState | null>(peekWallKey(contact.id)) ?? { desc: '', src: null };
        const next = { ...cur, desc, src: null };
        setWall(next);
        kvSet(peekWallKey(contact.id), next);
      }
      return;
    }
    let alive = true;
    (async () => {
      try {
        const r = await generateCharacterPhoto({
          cfg: imgCfg,
          contactId: contact.id,
          desc: `${desc}，竖版手机壁纸，唯美光影，无文字`,
          charName: displayNameOf(contact, 'wx') || contact.name,
          useRef: false,
        });
        if (!alive) return;
        const cur = kvGet<PeekWallState | null>(peekWallKey(contact.id)) ?? { desc: '', src: null };
        const next = { ...cur, desc, src: r.src };
        setWall(next);
        kvSet(peekWallKey(contact.id), next);
      } catch {
        if (alive && (!wall || wall.desc !== desc)) {
          const cur = kvGet<PeekWallState | null>(peekWallKey(contact.id)) ?? { desc: '', src: null };
          const next = { ...cur, desc, src: null };
          setWall(next);
          kvSet(peekWallKey(contact.id), next);
        }
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, contact, pack?.device?.wallpaper]);

  // ---------- 渲染辅助 ----------

  /* v4.9.100 机主令「我查他手机让他知道，他可以主动来发消息」：进 TA 手机时记下行动日志
   * 基线，退出时对比——这次翻手机干过事（发消息/翻App/输错密码…）就让 TA 主动发一条
   * 微信过来（fireProactiveNudge 幂等：同一天只主动一次，按人设决定语气） */
  const sessionActBaseRef = useRef(0);
  const sessionOpenedRef = useRef<Set<AppId>>(new Set());
  const fireTaPeekNudge = useCallback((cid: string, why: string) => {
    void (async () => {
      try {
        const { fireProactiveNudge } = await import('@/lib/ios/proactive-msg');
        await fireProactiveNudge('wx', cid, {
          dedupeKey: `peek-notice-${cid}-${new Date().toISOString().slice(0, 10)}`,
          context: why,
          dailyCap: 2,
        });
      } catch { /* 主动消息失败不阻塞退出 */ }
    })();
  }, []);

  const backToPick = useCallback(() => {
    /* 退出前看这次干了什么没：行动日志有增量 → TA 按人设主动发一条消息过来（微信里能看到） */
    if (contact) {
      try {
        const nowCount = peekActionCount(contact.id);
        if (nowCount > sessionActBaseRef.current) {
          const acts = peekActionLines(contact.id, 3);
          fireTaPeekNudge(
            contact.id,
            `你刚才发现你的手机被对象（你的恋人）翻过了，TA做了这些：${acts.join('；')}。你其实都知道（TA是你最亲近的人，你手机里也没啥见不得人的），按你的人设与你们此刻的相处状态，主动在微信里发一条消息给对象——可以打趣/假装刚发现/吃醋要哄/毫不在意继续聊别的，一两句话就够，别罗列清单别太正式`,
          );
        }
      } catch { /* 日志读失败不阻塞退出 */ }
    }
    setStage('pick');
    setSubPage(null);
    setSpotOpen(false);
    setLocked(false);
    setPack(null);
    setContact(null);
  }, [contact, fireTaPeekNudge]);

  /** 打开 TA 手机里的一个 App（从主屏图标 / Dock / 小组件 / Spotlight；相机胶卷跳相册等页内也用它）。
   *  v4.9.100 机主令「我查了什么让他知道」：每个 App 首次打开记一条行动日志
   *  （同一会话重复进同一个 App 不重复记，防日志被刷满）；TA 在真实聊天里都知道。
   *  v4.9.103 机主令「角标点进去不消失」：打开微信/电话/信息 = 把当次角标记成已读——
   *  红点当场清零；之后真来了新消息（数量超过已读水位）才重新亮。 */
  const openTaApp = useCallback((id: AppId) => {
    setSpotOpen(false);
    setSubPage(id);
    try {
      if (contact && BADGE_APPS.includes(id)) {
        const cur = taBadgesOf(pack, realMsgs)[id] ?? 0;
        if (cur > (badgeRead[id] ?? 0)) {
          const cid = contact.id;
          setBadgeRead((prev) => {
            const next = { ...prev, [id]: Math.max(prev[id] ?? 0, cur) };
            try {
              kvSet(peekBadgeReadKey(cid), next);
            } catch { /* kv 失败不阻塞 */ }
            return next;
          });
        }
      }
      if (contact && !sessionOpenedRef.current.has(id)) {
        sessionOpenedRef.current.add(id);
        const appName = APP_MAP[id]?.name;
        /* v4.9.101 内容级感知：敏感 App 记具体翻了什么（TA 在真实聊天里知道的细节更立体） */
        if (appName) pushPeekAction(contact.id, `打开了你的「${appName}」${APP_PEEK_DETAIL[id] ?? '翻看了一番'}`);
      }
    } catch { /* 日志失败不阻塞 */ }
  }, [badgeRead, contact, pack, realMsgs]);

  /** v4.9.88 壁纸 kv 读改写（保住另一槽位的图）：patch 合并进当前存储值再落 kv + state */
  const patchWall = useCallback((patch: Partial<PeekWallState>) => {
    if (!contact) return;
    const cur = kvGet<PeekWallState | null>(peekWallKey(contact.id)) ?? { desc: '', src: null };
    const next = { ...cur, ...patch };
    setWall(next);
    kvSet(peekWallKey(contact.id), next);
  }, [contact]);

  /** v4.9.80 机主令「TA 的壁纸可以从手机上传」：机主选图上传 → 全局生效并缓存 IndexedDB */
  const uploadWall = useCallback((src: string) => {
    patchWall({ desc: '机主上传', src });
  }, [patchWall]);

  /** 换回 AI 生成的壁纸（清掉机主上传的那张；描述回接 AI 壁纸生成管线） */
  const resetWall = useCallback(() => {
    patchWall({ desc: pack?.device?.wallpaper ?? '', src: null });
  }, [pack?.device?.wallpaper, patchWall]);

  /** v4.9.88 机主令「主题里可以设置锁屏壁纸」：主屏与锁屏各传各的（锁屏没传时跟主屏同一张） */
  const uploadLockWall = useCallback((src: string) => {
    patchWall({ lockDesc: '机主上传', lockSrc: src });
  }, [patchWall]);

  /** 换回跟主屏同款锁屏壁纸（清掉机主单独传的锁屏图） */
  const resetLockWall = useCallback(() => {
    patchWall({ lockDesc: '', lockSrc: null });
  }, [patchWall]);

  /** 解锁 TA 的手机（本 App 会话内记住——切出再进不重复输密码，重开查手机重新上锁） */
  const onTaUnlock = useCallback(() => {
    if (contact) unlockedRef.current.add(contact.id);
    setLocked(false);
  }, [contact]);

  /** 锁屏通知（TA 视角收到的）：机主发来的最新微信 + TA 手机里的未接来电 */
  const lockNotifs = useMemo<PeekLockNotif[]>(() => {
    const out: PeekLockNotif[] = [];
    const lastFromMe = [...realMsgs].reverse().find((m) => m.me);
    if (lastFromMe) {
      out.push({ kind: 'wx', title: me.name || '机主', text: lastFromMe.text, time: lockTimeOf(lastFromMe.time) });
    }
    const miss = pack?.calls?.find((c) => c.kind === 'miss');
    if (miss) {
      out.push({ kind: 'miss', title: miss.name, text: '未接来电', time: miss.when });
    }
    return out.slice(0, 2);
  }, [me.name, pack?.calls, realMsgs]);

  /* v4.9.101 TA 通知中心 + 主屏未读角标：与锁屏通知同一数据源的聚合视图——
   * 机主最新微信 > 好友微信未读 > 未接来电 > 短信；角标数即对应未读条数
   * （机主名走真名链 ownerNameReal，与聊天标签/人设 userName 同口径） */
  const ncAll = useMemo(() => taNoticesOf(pack, realMsgs, ownerNameReal || '机主'), [ownerNameReal, pack, realMsgs]);
  const ncActive = useMemo(() => ncAll.filter((n) => !ncDismissed.includes(n.key)), [ncAll, ncDismissed]);
  /* v4.9.103 角标 = 当前未读 - 已读水位（点进 App 消息的水位后不再亮） */
  const taBadges = useMemo(() => {
    const raw = taBadgesOf(pack, realMsgs);
    const out: Partial<Record<AppId, number>> = {};
    for (const id of BADGE_APPS) {
      const shown = (raw[id] ?? 0) - (badgeRead[id] ?? 0);
      if (shown > 0) out[id] = shown;
    }
    return out;
  }, [badgeRead, pack, realMsgs]);

  const ctx: PeekPageCtx | null = useMemo(() => {
    if (!contact || !pack || !charName) return null;
    return {
      pack, contact, charName,
      ownerName: ownerNameReal,
      ownerAvatar: me.avatar,
      ownerPhone,
      busySection,
      busyApp,
      onRefresh: refreshSection,
      onRefreshApp: refreshApp,
      onBack: () => setSubPage(null),
      onOpenApp: openTaApp,
      wall,
      onWallUpload: uploadWall,
      onWallReset: resetWall,
      onLockWallUpload: uploadLockWall,
      onLockWallReset: resetLockWall,
      look,
      onLookChange: setLook,
      taCss,
      onTaCssChange: setTaCss,
    };
  }, [busyApp, busySection, charName, contact, look, me.avatar, ownerNameReal, onTaUnlock, openTaApp, ownerPhone, pack, refreshApp, refreshSection, resetLockWall, resetWall, taCss, uploadLockWall, uploadWall, wall]);

  // ---------- 翻页手势与页点（滑动 + 页点/搜索胶囊互换，同机主主屏交互） ----------

  const trackRef = useRef<HTMLDivElement | null>(null);
  const swipe = useRef<{ x0: number; y0: number; topZone: boolean; active: boolean } | null>(null);
  const suppressClick = useRef(false);
  const dotsTimer = useRef<number | null>(null);
  const showDots = useCallback(() => {
    setDotsVisible(true);
    if (dotsTimer.current) window.clearTimeout(dotsTimer.current);
    dotsTimer.current = window.setTimeout(() => setDotsVisible(false), 1400);
  }, []);
  useEffect(() => () => { if (dotsTimer.current) window.clearTimeout(dotsTimer.current); }, []);
  const flipTo = useCallback((p: number) => {
    setHomePage(Math.max(0, Math.min(HOME_APP_PAGES.length - 1, p)));
    showDots();
  }, [showDots]);

  const spotFiltered = useMemo(() => {
    const q = spotQuery.trim();
    return q ? TA_APPS.filter((a) => a.name.includes(q)) : TA_APPS;
  }, [spotQuery]);

  // ---------------- 入口页 ----------------

  /* v4.9.100 生成完成弹窗（取消 / 去看看）：两阶段共用一个节点——
   *  · 在 TA 手机屏内：去看看直接打开刚换好的那个 App；
   *  · 已退出到联系人选择页：还记得刚才看的是谁（lastContactRef），去看看重新进 TA 的手机再开 App */
  const lastContactRef = useRef<ContactRecord | null>(null);
  const donePopupNode = donePopup ? (
    <div
      role="dialog"
      aria-label="生成完成"
      data-testid="peek-done-popup"
      className="absolute inset-0 z-[95] flex items-center justify-center bg-black/45 px-8 backdrop-blur-sm"
      onClick={() => setDonePopup(null)}
    >
      <div
        className="w-full max-w-[340px] overflow-hidden rounded-[22px] bg-white/95 shadow-2xl ring-1 ring-black/[0.06] backdrop-blur-2xl dark:bg-[#1C1C1E]/95 dark:ring-white/[0.08]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pb-1 pt-5 text-center">
          <span className="mx-auto mb-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-[#07C160]/10 text-[#07C160]">
            <CheckCircle2 className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
          </span>
          <p className="text-[15.5px] font-semibold leading-snug text-foreground" data-testid="peek-done-popup-label">{donePopup.label}</p>
          <p className="mt-1 pb-2 text-[12px] text-muted-foreground">不着急，想看的时候再去</p>
        </div>
        <div className="flex border-t border-black/[0.06] dark:border-white/[0.08]">
          <button
            type="button"
            aria-label="取消"
            data-testid="peek-done-popup-cancel"
            onClick={() => setDonePopup(null)}
            className="flex-1 py-3.5 text-[14.5px] font-medium text-muted-foreground transition active:bg-black/[0.04] dark:active:bg-white/[0.06]"
          >
            取消
          </button>
          <button
            type="button"
            aria-label="去看看"
            data-testid="peek-done-popup-go"
            onClick={() => {
              const go = donePopup.go;
              const target = contact ?? lastContactRef.current;
              setDonePopup(null);
              if (stage === 'phone') {
                if (go) openTaApp(go);
                return;
            }
            if (target) {
              void openPhone(target).then(() => {
                if (go) openTaApp(go);
              });
            }
            }}
            className="flex-1 border-l border-black/[0.06] py-3.5 text-[14.5px] font-semibold text-[#0A84FF] transition active:bg-[#0A84FF]/[0.07] dark:border-white/[0.08] dark:text-[#0A84FF]"
          >
            去看看
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (stage === 'pick') {
    return (
      <IOSScreen>
        <div className={`flex items-end justify-between px-5 pb-2 pt-[54px] ${INK}`}>
          <div className="mx-auto flex w-full max-w-[520px] items-end justify-between">
          {/* v4.9.110 机主令「点击左上角查手机标签返回，右上角的 x 号删除」：
              标题本体成为返回控件（点按回主屏），右上角 X 退役 */}
          <button
            type="button"
            aria-label="查手机，点按返回主界面"
            onClick={() => useUI.getState().closeApp()}
            className="flex items-center gap-1.5 rounded-2xl px-1 py-0.5 text-left transition active:scale-95"
          >
            <ChevronLeft className="h-5 w-5 opacity-70" strokeWidth={2.4} />
            <h1 className="text-[26px] font-bold tracking-tight">查手机</h1>
          </button>
          </div>
        </div>
        <div className="mx-auto min-h-0 w-full max-w-[520px] flex-1 overflow-y-auto overscroll-contain px-4 pb-8 pt-3">
          {contacts.length === 0 ? (
            <div className={`mt-12 rounded-[22px] px-6 py-10 text-center ${GLASS_SOFT}`}>
              <div className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${GLASS}`}>
                <PhoneMissed className={`h-6 w-6 ${INK_SOFT}`} />
              </div>
              <p className={`mt-3 text-[14px] font-medium ${INK}`}>还没有可以查看的 AI 联系人</p>
              <p className={`mt-1 text-[12px] ${INK_SOFT}`}>先去「联系人」App 创建一个 AI 角色吧</p>
            </div>
          ) : (
            /* v4.9.102 机主令「一行让他两个人，简约美观」：横向胶囊列表退役——
             * 改两列纵向人物卡（头像居中放大 + 名字 + 身份一行小字），一行两人 */
            <div className="grid grid-cols-2 gap-3" data-testid="peek-pick-grid">
              {contacts.map((c) => {
                const av = avatarFor(c, 'wx') ?? avatarFor(c, 'sms') ?? c.avatar;
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-label={`查看${displayNameOf(c, 'wx') || c.name}的手机`}
                    onClick={() => void openPhone(c)}
                    className={`flex flex-col items-center gap-3 rounded-[22px] px-3 pb-5 pt-6 text-center transition active:scale-[0.97] ${GLASS}`}
                  >
                    {av ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={av} alt="" className="h-14 w-14 shrink-0 rounded-full object-cover ring-1 ring-black/5" />
                    ) : (
                      <DefaultAvatar size={56} className="shrink-0" />
                    )}
                    <div className="w-full min-w-0">
                      <p className={`truncate text-[15px] font-semibold ${INK}`}>{displayNameOf(c, 'wx') || c.name}</p>
                      <p className={`mt-1 truncate text-[11.5px] ${INK_SOFT}`}>
                        {c.kind === 'npc' ? '配角' : c.relation || 'AI 角色'}
                        {c.occupation ? ` · ${c.occupation}` : ''}
                      </p>
                    </div>
                  </button>
                );
              })}
              {/* v4.9.90 机主令：锁屏总开关删除——TA 的手机有没有锁屏密码由人设决定，进手机恒过锁屏 */}
            </div>
          )}
        </div>
        {/* v4.9.100 生成完成弹窗也覆盖联系人选择页（退出 TA 手机后生成完也收得到——去看看重新进 TA 手机） */}
        {genError && (
          <div
            role="alert"
            data-testid="peek-gen-error"
            className="absolute left-1/2 top-[64px] z-[90] w-[86%] max-w-[420px] -translate-x-1/2 rounded-[16px] border border-white/25 bg-black/70 px-4 py-2.5 text-center text-[12.5px] leading-relaxed text-white shadow-xl backdrop-blur-xl"
          >
            {genError}
          </div>
        )}
        {donePopupNode}
      </IOSScreen>
    );
  }

  // ---------------- 连接/生成中 ----------------

  if (stage === 'boot') {
    return (
      <IOSScreen className="bg-gradient-to-b from-[#f6f5f2] to-[#eceae5] dark:from-[#1c1e22] dark:to-[#14161a]">
        <div className={`flex flex-1 flex-col items-center justify-center px-8 pt-[54px] ${INK}`}>
          <div className="relative flex h-40 w-24 items-center justify-center rounded-[28px] border-[5px] border-[#3a3f45] bg-gradient-to-b from-[#f3efe7]/90 to-[#e3ded3]/90 shadow-xl backdrop-blur-xl dark:border-[#565c63] dark:from-[#2a2d33]/90 dark:to-[#1f2226]/90">
            {taAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={taAvatar} alt="" className="h-14 w-14 rounded-full object-cover" />
            ) : (
              <DefaultAvatar size={56} />
            )}
            <span className="absolute inset-x-0 top-2 mx-auto h-1.5 w-10 rounded-full bg-[#3a3f45]/40" />
          </div>
          <p className="mt-5 text-[16px] font-semibold">{charName || 'TA'} 的手机</p>
          {bootError ? (
            <>
              <p className="mt-2 text-center text-[13px] leading-relaxed text-[#c96a5c]">{bootError}</p>
              <div className="mt-4 flex gap-2.5">
                <button
                  type="button"
                  onClick={() => contact && void openPhone(contact)}
                  className={`rounded-full px-4 py-2 text-[13px] font-semibold ${INK_BTN}`}
                >
                  重试
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPack(emptyPeekPack(charName || 'TA'));
                    setStage('phone');
                  }}
                  className={`rounded-full px-4 py-2 text-[13px] font-semibold ${GLASS_SOFT} ${INK}`}
                >
                  先进 TA 的手机
                </button>
              </div>
            </>
          ) : (
            <>
              <div className={`mt-3 flex items-center gap-2 rounded-full px-4 py-2 text-[13px] ${GLASS_SOFT}`}>
                <Loader2 className="h-4 w-4 animate-spin" />
                {BOOT_STEPS[bootStep]}
              </div>
              <p className={`mt-2 text-[11px] ${INK_SOFT}`}>
                {bootProgress || '正在编排 TA 的手机内容…首次生成约需 1~3 分钟'}
              </p>
              {/* v4.9.96 机主令「重新生成以后让他可以返回，我去玩别的，他继续生成，生成完给我提示」：
                  首次生成也可以不等——先进 TA 的手机逛着，后台继续生成，好了绿胶囊提醒 */}
              <button
                type="button"
                data-testid="peek-boot-bg"
                onClick={() => {
                  bootBgRef.current = true;
                  setPack(emptyPeekPack(charName || 'TA'));
                  setStage('phone');
                }}
                className={`mt-3.5 rounded-full px-4 py-2 text-[12.5px] font-semibold ${GLASS_SOFT} ${INK}`}
              >
                先去逛逛，后台继续生成，好了叫我
              </button>
            </>
          )}
        </div>
      </IOSScreen>
    );
  }

  // ---------------- TA 的手机（与机主手机同款 UI） ----------------

  if (!pack || !contact) return null;
  const d = pack.device;

  /** TA 手机里的某个 App 打开哪个内容页（v4.9.80：微信/信息/电话/照片/相机/备忘录/天气/主题
   *  + 日历/提醒事项/时钟/语音备忘录/计算器/浏览器/阅读/X论坛/情侣空间/美团/淘宝 与机主 App 同款 UI；
   *  v4.9.81：音乐页换成与机主音乐 App 同款的 PeekMusicPage（owner-pages-d，替换旧 PeekSongsPage）） */
  const renderSub = (id: AppId) => {
    if (!ctx) return null;
    switch (id) {
      case 'wechat': return <PeekWxPage ctx={ctx} realMsgs={realMsgs} realSource={realSource} />;
      case 'photos': return <PeekAlbumPage ctx={ctx} />;
      case 'camera': return <PeekCameraPage ctx={ctx} />;
      case 'notes': return <PeekNotesPage ctx={ctx} />;
      case 'calendar': return <PeekCalendarPage ctx={ctx} />;
      case 'reminders': return <PeekRemindersPage ctx={ctx} />;
      case 'clock': return <PeekClockPage ctx={ctx} />;
      case 'recorder': return <PeekRecorderPage ctx={ctx} />;
      case 'calculator': return <PeekCalculatorPage ctx={ctx} />;
      case 'browser': return <PeekBrowserPage ctx={ctx} />;
      case 'reading': return <PeekReadingPage ctx={ctx} />;
      case 'forum': return <PeekForumPage ctx={ctx} />;
      case 'couple': return <PeekCouplePage ctx={ctx} />;
      case 'meituan': return <PeekMeituanPage ctx={ctx} />;
      case 'taobao': return <PeekTaobaoPage ctx={ctx} />;
      case 'music': return <PeekMusicPage ctx={ctx} />;
      case 'phone': return <PeekCallsPage ctx={ctx} />;
      case 'chat': return <PeekSmsPage ctx={ctx} />;
      case 'weather': return <PeekWeatherPage ctx={ctx} />;
      // v4.9.97 新增「实时状态」App（轨迹/生理/当前事件/手机状态/活动记录五板块）：
      // 独立专属页，status 段缺了页面内自动懒生成（换一批同右上角图标）
      case 'tastatus': return <PeekStatusPage ctx={ctx} />;
      case 'themes': return <PeekThemesPage ctx={ctx} />;
      case 'files': return <PeekFilesPage ctx={ctx} />;
      case 'contacts': return <PeekContactsPage ctx={ctx} />;
      case 'settings': return <PeekSecretPage ctx={ctx} />;
      // v4.9.92 机主令「查手机APP里面的跳一跳/斗地主/五子棋/你画我猜/谁是卧底美化一下」：
      // 五个游戏走专属战绩页（各自主视觉 hero + 战绩卡精修），其余照旧通用卡页
      case 'jumpjump':
      case 'ddz':
      case 'gomoku':
      case 'drawguess':
      case 'undercover':
      // v4.9.104 两款新游戏同走专属战绩页（机主令「查手机接入——TA 的战绩页」）
      case 'turtlesoup':
      case 'idiom':
        return <PeekGameRecordPage ctx={ctx} appId={id} title={APP_MAP[id]?.name ?? id} />;
      default: return <PeekGenericAppPage ctx={ctx} appId={id} title={APP_MAP[id]?.name ?? id} />;
    }
  };

  // ---------- TA 主屏小组件（第5轮机主令「小组件与机主手机共用一套UI」：逐类名克隆机主真组件，数据喂 TA 的） ----------

  /** TA 的天气：克隆机主 WeatherWidget（weather.tsx）——152×152 同款渐变方卡 + 大温度/天气图标 +
   *  天气名 + 温度范围/城市；渐变与图标走机主天气同一套映射（去掉 useWeatherSnapshot，点击开 TA 的天气）。
   *  天气段还是空壳占位时用 pack.apps.weather 卡片文案兜底（结构 = 机主组件的「加载失败」态）。 */
  const w = pack.weather;
  const wCode = wcodeOf(w.cond || '多云');
  const WIcon = weatherCodeInfo(wCode).Icon;
  const wPlaceholder = weatherIsPlaceholder(w);
  const WeatherTile = (
    <button
      type="button"
      aria-label="打开 TA 的天气"
      onClick={() => openTaApp('weather')}
      className={`relative ${TA_WIDGET_SPAN.weather} select-none transition active:scale-[0.97]`}
    >
      <div
        className="mx-auto flex h-[152px] w-[152px] flex-col justify-between overflow-hidden rounded-[24px] p-3.5 text-white"
        style={{ backgroundImage: weatherGradient(wCode, wIsNight()) }}
      >
        {wPlaceholder ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
            <CloudOff className="h-7 w-7 text-white/70" strokeWidth={1.8} aria-hidden="true" />
            <span className="text-[12px] font-medium leading-tight text-white/85">
              {pack.apps?.weather?.[0]?.title || 'TA 的城市'}
            </span>
            <span className="text-[10px] leading-tight text-white/55">
              {pack.apps?.weather?.[0]?.text || '点开看看 TA 那边的天气'}
            </span>
          </div>
        ) : (
          <>
            {/* 上行：大温度数字 + °C；右天气图标（晴/局部多云显黄色——机主同款规则 code≤2） */}
            <div className="flex items-start justify-between">
              <span className="flex items-start gap-[2px]">
                <span className="text-[42px] font-semibold leading-[40px] tabular-nums">{Math.round(w.temp)}</span>
                <span className="text-[13px] font-medium leading-[14px]">°C</span>
              </span>
              <WIcon
                className={`h-[32px] w-[32px] shrink-0 ${wCode <= 2 ? 'text-[#F7D24B]' : ''}`}
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </div>
            {/* 中行：天气名（单行省略） */}
            <span className="truncate text-[13px] font-medium leading-none text-white/90">{w.cond}</span>
            {/* 下行：今日温度范围 + 城市（半透明） */}
            <div className="flex items-end justify-between gap-1">
              <span className="text-[12px] leading-none tabular-nums">{`${Math.round(w.low)}~${Math.round(w.high)}°`}</span>
              <span className="shrink-0 truncate text-[12px] leading-none text-white/55">{w.city}</span>
            </div>
          </>
        )}
      </div>
    </button>
  );

  /** 「TA 置顶的机主」：克隆机主 ContactWidget（ContactWidget.tsx）——白卡居中圆头像 + 名字/副行 +
   *  绿色「发消息」胶囊（#34C759 同款），数据换成机主的头像/名字；点击开 TA 手机里的微信 */
  const ContactTile = (
    <button
      type="button"
      aria-label={`查看 TA 和${me.name || '机主'}的聊天`}
      onClick={() => openTaApp('wechat')}
      className={`relative ${TA_WIDGET_SPAN.contact} select-none transition active:scale-[0.97]`}
    >
      <div className="flex h-[168px] w-full select-none flex-col items-center overflow-hidden rounded-[24px] bg-white/95 px-3 pb-[14px] pt-[16px] ring-1 ring-black/10 dark:bg-[#1c1c1e]/95 dark:ring-white/10">
        {me.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={me.avatar}
            alt=""
            draggable={false}
            className="h-[58px] w-[58px] shrink-0 select-none rounded-full object-cover ring-1 ring-black/10 dark:ring-white/15"
          />
        ) : (
          <DefaultAvatar size={58} className="ring-1 ring-black/10 dark:ring-white/15" />
        )}
        <p className="mt-[9px] max-w-full truncate text-[14px] font-bold leading-[16px] text-[#161618] dark:text-white">
          {me.name || '机主'}
        </p>
        <p className="mt-[3px] max-w-full truncate text-[11px] font-medium leading-[12px] text-black/40 dark:text-white/45">
          TA 置顶的那个人
        </p>
        {/* 底部绿色引导胶囊（机主同款；整卡即触控目标——点击开 TA 的微信看他们的聊天） */}
        <span
          aria-hidden="true"
          className="mt-auto flex h-[32px] shrink-0 items-center gap-[6px] rounded-full bg-[#34C759] px-[14px] text-[13px] font-semibold text-white shadow-[0_2px_10px_rgba(52,199,89,0.4)]"
        >
          <MessageCircle className="h-[15px] w-[15px]" strokeWidth={2.2} aria-hidden="true" />
          发消息
        </span>
      </div>
    </button>
  );

  /** TA 的信息卡：克隆机主 ProfileCardWidget（ProfileCard.tsx）——上部背景图（TA 的壁纸/暖渐变）+
   *  骑缝大圆头像 + 名字/身份行/机型小字的面板；点击开 TA 的设置（心里话彩蛋在那） */
  const ProfileTile = (
    <button
      type="button"
      aria-label={`查看${charName}的手机`}
      onClick={() => openTaApp('settings')}
      className={`relative ${TA_WIDGET_SPAN.profile} select-none transition active:scale-[0.97]`}
    >
      <div
        className={`relative h-[260px] w-full select-none overflow-hidden rounded-[24px] ring-1 ${
          dark ? 'text-white ring-white/10' : 'text-[#161618] ring-black/10'
        }`}
      >
        {/* 背景图（上部）：TA 的壁纸（无图回退按联系人哈希的暖色渐变——下缘藏进面板后面） */}
        <div className="absolute inset-x-0 top-0 h-[164px] overflow-hidden">
          {wall?.src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={wall.src} alt="" draggable={false} className="h-full w-full select-none object-cover" />
          ) : (
            <div className="h-full w-full select-none" style={{ backgroundImage: gradOf(contact.id) }} />
          )}
        </div>
        {/* 卡片主体面板：顶部两角圆角，叠在背景图上 */}
        <div
          className={`absolute inset-x-0 bottom-0 top-[126px] rounded-t-[24px] ${dark ? 'bg-[#151517]' : 'bg-white/95'}`}
        />
        {/* 圆头像（骑在背景图与面板交界；描边颜色随卡片底色） */}
        {taAvatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={taAvatar}
            alt={`${charName}的头像`}
            draggable={false}
            className={`absolute left-1/2 top-[108px] h-[64px] w-[64px] -translate-x-1/2 select-none rounded-full border-[3px] object-cover ${
              dark ? 'border-[#151517]' : 'border-white'
            }`}
          />
        ) : (
          <div
            className={`absolute left-1/2 top-[108px] flex h-[64px] w-[64px] -translate-x-1/2 items-center justify-center rounded-full border-[3px] ${
              dark ? 'border-[#151517]' : 'border-white'
            }`}
          >
            <DefaultAvatar size={58} />
          </div>
        )}
        {/* 文字区：名字 + 身份行 + 底部小字（TA 的手机机型） */}
        <div className="absolute inset-x-0 top-[182px] flex flex-col items-center gap-[3px] px-4 text-center">
          <p className="max-w-full truncate text-[16px] font-bold leading-[18px]">{charName}</p>
          <p className={`max-w-full truncate text-[12px] leading-[14px] ${dark ? 'text-white/85' : 'text-black/75'}`}>
            {[
              contact.kind === 'npc' ? '配角' : contact.relation || '',
              contact.occupation || '',
            ].filter(Boolean).join(' · ') || 'TA 的手机'}
          </p>
          <p className={`flex max-w-full items-center gap-[4px] text-[11px] leading-[12px] ${dark ? 'text-white/55' : 'text-black/50'}`}>
            <Smartphone className="h-[11px] w-[11px] shrink-0" aria-hidden="true" />
            <span className="truncate">{`TA 的手机 · ${d.model}`}</span>
          </p>
        </div>
      </div>
    </button>
  );

  /** TA↔机主的最新对话：克隆机主 BubbleCardWidget（BubbleCard.tsx）——左右两组「头顶白气泡 +
   *  圆头像」直接浮在壁纸上（无边框无卡片底），数据换成真实聊天里 TA/机主各自说的最后一句 */
  const taLastLine = [...realMsgs].reverse().find((m) => !m.me);
  const meLastLine = [...realMsgs].reverse().find((m) => m.me);
  const BubbleTile = (
    <button
      type="button"
      aria-label="查看 TA 和你的最新对话"
      onClick={() => openTaApp('wechat')}
      className={`relative ${TA_WIDGET_SPAN.bubble} select-none transition active:scale-[0.97]`}
    >
      <div className="flex h-[168px] w-full select-none items-center justify-center overflow-hidden px-[8px]">
        <div className="flex w-full items-center justify-center gap-[10px]">
          {peekBubbleColumn(taLastLine?.text ?? '（还没说话）', taAvatar, `${charName}的头像`)}
          {peekBubbleColumn(meLastLine?.text ?? '（还没有对话）', me.avatar, '机主的头像')}
        </div>
      </div>
    </button>
  );

  /** TA 的日历：克隆机主 CalendarCardWidget（CalendarCard.tsx）——珊瑚红周几 + 大字「X月X日」+
   *  分隔细线 + 最近一条日程（彩色竖条用日历 App 主色 #E5493C 同源暖红）；点击开 TA 的日历 */
  const CalendarTile = (
    <button
      type="button"
      aria-label="打开 TA 的日历"
      onClick={() => openTaApp('calendar')}
      className={`relative ${TA_WIDGET_SPAN.calendar} select-none transition active:scale-[0.97]`}
    >
      <div className="flex h-[168px] w-full select-none flex-col overflow-hidden rounded-[24px] bg-white/95 px-[13px] pb-[12px] pt-[13px] ring-1 ring-black/10 dark:bg-[#1c1c1e]/95 dark:ring-white/10">
        {/* 周几（珊瑚红，与日历 App 主色同源） */}
        <p className="text-[15px] font-bold leading-[15px] text-[#E5493C] dark:text-[#FF6B5E]">
          {`星期${'日一二三四五六'[clock.getDay()]}`}
        </p>
        {/* X月X日大字（数字大、月/日小字骑基线） */}
        <p className="mt-[5px] flex items-baseline gap-[2px] leading-none text-[#161618] dark:text-white">
          <span className="text-[30px] font-bold leading-[1.05] tracking-tight tabular-nums">{clock.getMonth() + 1}</span>
          <span className="text-[13px] font-medium leading-none text-black/45 dark:text-white/50">月</span>
          <span className="text-[30px] font-bold leading-[1.05] tracking-tight tabular-nums">{clock.getDate()}</span>
          <span className="text-[13px] font-medium leading-none text-black/45 dark:text-white/50">日</span>
        </p>
        {/* 分隔细线 */}
        <span aria-hidden="true" className="mt-[10px] block h-px w-full bg-black/[0.08] dark:bg-white/[0.10]" />
        {/* 最近的一条日程（无日程 = 优雅空态） */}
        {pack.events[0] ? (
          <div className="mt-auto flex min-w-0 items-start gap-[7px]">
            <span
              aria-hidden="true"
              className="mt-[2px] h-[34px] w-[3.5px] shrink-0 rounded-full"
              style={{ backgroundColor: '#E5493C' }}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold leading-[15px] text-[#161618] dark:text-white">
                {pack.events[0].what}
              </p>
              <p className="mt-[2px] truncate text-[11.5px] font-medium leading-[13px] text-black/40 dark:text-white/45">
                {pack.events[0].when}
              </p>
            </div>
          </div>
        ) : (
          <p className="mt-auto truncate text-[12px] font-medium leading-[13px] text-black/30 dark:text-white/35">
            今天没有安排
          </p>
        )}
      </div>
    </button>
  );

  /** TA 的音乐：克隆机主 MusicWidget（MusicWidget.tsx）的静态版——同款白卡 + 圆形唱片底座（TA 没有
   *  真实封面，慢转唱片代替；animate-spin 8s）+ 歌名/歌手 + 「TA 最近在听」；播放态画死为暂停样式
   *  （静止声波 + 播放三角 + 装饰进度），控制键为非交互克隆（整卡点击开 TA 的音乐） */
  const firstSong = pack.songs[0];
  const MusicTile = (
    <button
      type="button"
      aria-label="打开 TA 的音乐"
      onClick={() => openTaApp('music')}
      className={`relative ${TA_WIDGET_SPAN.music} select-none transition active:scale-[0.97]`}
    >
      <div className="flex h-[168px] w-full select-none flex-col rounded-[24px] bg-white px-[15px] py-[12px] ring-1 ring-black/[0.05] dark:bg-[#232327] dark:ring-white/[0.08]">
        {/* 唱片底座 + 歌名/歌手 + 声波装饰（暂停静止样式） */}
        <div className="flex items-center gap-[12px]">
          <span
            aria-hidden="true"
            className="relative flex h-[64px] w-[64px] shrink-0 animate-spin items-center justify-center rounded-full bg-[#17171a] [animation-duration:8s]"
          >
            <span className="absolute inset-[5px] rounded-full border border-white/[0.07]" />
            <span className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-white/90">
              <Music2 className="h-[14px] w-[14px] text-[#c96f66]" strokeWidth={2.2} />
            </span>
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[10.5px] font-medium leading-[12px] text-black/40 dark:text-white/45">TA 最近在听</p>
            <p className="mt-[2px] truncate text-[15px] font-bold leading-[20px] tracking-tight text-[#0c0c0e] dark:text-[#f2f2f4]">
              {firstSong?.song ?? '音乐'}
            </p>
            {firstSong && (
              <p className="mt-[3px] truncate text-[12.5px] leading-[16px] text-black/40 dark:text-white/45">
                {firstSong.artist}
              </p>
            )}
          </div>
          <span aria-hidden="true" className="flex shrink-0 items-center gap-[2.5px]">
            {MUSIC_WAVE_BARS.map((h, i) => (
              <span
                key={i}
                className="w-[3px] rounded-full bg-black/[0.16] dark:bg-white/20"
                style={{ height: `${h}px` }}
              />
            ))}
          </span>
        </div>
        {/* 进度条：已播 / 进度 / 剩余（装饰画死，同 TA 黑胶卡的想象播放位） */}
        <div className="mt-auto flex items-center gap-[10px]">
          <span className="w-[34px] shrink-0 text-right text-[12px] font-medium leading-none tabular-nums text-black/70 dark:text-white/70">
            1:15
          </span>
          <span className="relative h-[4px] flex-1 rounded-full bg-black/[0.12] dark:bg-white/[0.18]">
            <span
              className="absolute inset-y-0 left-0 rounded-full bg-black/45 dark:bg-white/70"
              style={{ width: '55%' }}
            />
          </span>
          <span className="w-[42px] shrink-0 text-[12px] font-medium leading-none tabular-nums text-black/70 dark:text-white/70">
            -2:38
          </span>
        </div>
        {/* 控制键画死为暂停样式（爱心未收藏 + 上一首/播放三角/下一首，非交互克隆） */}
        <div className="mt-auto grid grid-cols-3 items-center">
          <span
            aria-hidden="true"
            className="-ml-[5px] flex h-[34px] w-[34px] shrink-0 items-center justify-center justify-self-start rounded-full text-black/25 dark:text-white/30"
          >
            <Heart className="h-[23px] w-[23px]" fill="currentColor" strokeWidth={0} />
          </span>
          <div className="flex items-center justify-center gap-[22px]">
            <span aria-hidden="true" className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full text-[#0c0c0e] dark:text-white">
              <SkipBack className="h-[23px] w-[23px]" fill="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            </span>
            <span aria-hidden="true" className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full text-[#0c0c0e] dark:text-white">
              <Play className="ml-[1px] h-[26px] w-[26px]" fill="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            </span>
            <span aria-hidden="true" className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full text-[#0c0c0e] dark:text-white">
              <SkipForward className="h-[23px] w-[23px]" fill="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            </span>
          </div>
          <span aria-hidden="true" />
        </div>
      </div>
    </button>
  );

  /** TA 的黑胶：克隆机主 NeteaseCardWidget（NeteaseCard.tsx）——旋转黑胶（盘标 = TA 的头像）+
   *  唱臂 + 同款卡片（投播徽标 + 装饰进度 55%/1:15/-2:38 + 暂停样式控制键）；机主卡的底部
   *  「一起听」胶囊位置换成歌名/歌手小字（取 VinylCard 的底部双行视觉）；点击开 TA 的音乐 */
  const VinylTile = (
    <button
      type="button"
      aria-label="打开 TA 的音乐"
      onClick={() => openTaApp('music')}
      className={`relative ${TA_WIDGET_SPAN.netease} select-none transition active:scale-[0.97]`}
    >
      <div className="relative h-[260px] w-full select-none">
        {/* 黑胶唱片：黑色盘体 + 细密纹路 + 盘标（TA 的头像）+ 中心孔，恒旋转表示 TA 正在听 */}
        <div className="absolute left-1/2 top-[10px] z-[1] h-[104px] w-[104px] -translate-x-1/2">
          <div aria-hidden={!taAvatar} className="h-full w-full animate-[netease-spin_16s_linear_infinite] rounded-full bg-[#17171a]">
            {/* 纹路（同心细圈） */}
            <span className="absolute inset-[5px] rounded-full border border-white/[0.07]" />
            <span className="absolute inset-[13px] rounded-full border border-white/[0.06]" />
            <span className="absolute inset-[21px] rounded-full border border-white/[0.05]" />
            {/* 盘标（TA 的头像；无头像 = 浅盘标占位）+ 中心孔 */}
            <div
              className={`absolute left-1/2 top-1/2 h-[44px] w-[44px] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full ${
                dark ? 'bg-[#34343a]' : 'bg-[#ececef]'
              }`}
            >
              {taAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={taAvatar} alt="" draggable={false} className="h-full w-full object-cover" />
              ) : (
                <DefaultAvatar size={44} />
              )}
            </div>
            <span className="absolute left-1/2 top-1/2 h-[10px] w-[10px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#17171a]" />
          </div>
        </div>
        {/* 唱臂：右上角枢轴 → 弯臂探向盘面（唱头落在唱片纹路上；白臂深浅两态均可见） */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute right-[6px] top-[2px] z-[2] h-[48px] w-[64px]"
          viewBox="0 0 64 48"
          fill="none"
        >
          <path d="M56 10 L28 40" stroke="#f2f2f4" strokeWidth="3.4" strokeLinecap="round" />
          <path d="M28 40 L21 47" stroke="#f2f2f4" strokeWidth="6" strokeLinecap="round" />
          <circle cx="56" cy="10" r="7" fill="#f2f2f4" />
          <circle cx="56" cy="10" r="2.6" fill="#9a9aa0" />
        </svg>
        {/* 卡片主体（上缘被唱片压住；深浅主题自适应） */}
        <div className={`absolute inset-x-0 bottom-0 top-[84px] rounded-[24px] ring-1 ${dark ? 'bg-[#232327] ring-white/[0.08]' : 'bg-[#e9e9ec] ring-black/[0.06]'}`}>
          {/* 投播徽标（右上） */}
          <span
            aria-hidden="true"
            className={`absolute right-[10px] top-[12px] flex h-[24px] w-[24px] items-center justify-center rounded-full ${
              dark ? 'bg-[#3a3a41]' : 'bg-[#d6d6da]'
            }`}
          >
            <Airplay className={`h-[12px] w-[12px] ${dark ? 'text-[#eaeaec]' : 'text-[#2c2c30]'}`} strokeWidth={2.2} />
          </span>
          {/* 进度条（装饰画死 55%）+ 时间 */}
          <div className="absolute inset-x-[18px] top-[64px]">
            <span className={`relative block h-[2.5px] rounded-full ${dark ? 'bg-[#48484e]' : 'bg-[#c6c6cb]'}`}>
              <span
                className={`absolute inset-y-0 left-0 rounded-full ${dark ? 'bg-[#f0f0f2]' : 'bg-[#232327]'}`}
                style={{ width: '55%' }}
              />
              <span
                className={`absolute -top-[3px] h-[9px] w-[9px] rounded-full ${dark ? 'bg-[#f0f0f2]' : 'bg-[#232327]'}`}
                style={{ right: 'calc(55% - 4px)' }}
              />
            </span>
            <div className={`mt-[5px] flex items-center justify-between text-[11px] leading-none tabular-nums ${dark ? 'text-[#a0a0a6]' : 'text-[#77777d]'}`}>
              <span>1:15</span>
              <span>-2:38</span>
            </div>
          </div>
          {/* 控制键（退带 / 播放三角 / 快进——画死为暂停样式，非交互克隆） */}
          <div className={`absolute inset-x-0 top-[104px] flex items-center justify-center gap-[24px] ${dark ? 'text-[#ececef]' : 'text-[#1d1d21]'}`}>
            <span aria-hidden="true" className="transition-transform active:scale-90">
              <Rewind className="h-[19px] w-[19px]" fill="currentColor" strokeWidth={1} />
            </span>
            <span aria-hidden="true" className="transition-transform active:scale-90">
              <Play className="ml-[1px] h-[22px] w-[22px]" fill="currentColor" strokeWidth={1} />
            </span>
            <span aria-hidden="true" className="transition-transform active:scale-90">
              <FastForward className="h-[19px] w-[19px]" fill="currentColor" strokeWidth={1} />
            </span>
          </div>
          {/* 歌名/歌手小字（TA 最近在听的那首；取 VinylCard 底部双行的视觉口径） */}
          <div className="absolute bottom-[10px] left-1/2 w-[126px] -translate-x-1/2 text-center">
            <p className={`truncate text-[12px] font-semibold leading-[16px] ${dark ? 'text-[#ececef]' : 'text-[#1d1d21]'}`}>
              {firstSong?.song ?? '还没有播放记录'}
            </p>
            <p className={`mt-[1px] truncate text-[10px] leading-[13px] ${dark ? 'text-[#a0a0a6]' : 'text-[#77777d]'}`}>
              {firstSong?.artist ?? '点开看看 TA 的歌单'}
            </p>
          </div>
        </div>
      </div>
    </button>
  );

  /** v4.9.98 机主令「TA 主屏加 2x2 轨迹/事件桌面卡片，不用进 App 就能瞟一眼」：
   *  健康小部件两张 2x2——轨迹卡（迷你路径图 + 步数/距离/外出）与事件卡（当前时段 TA 在
   *  做什么 + 位置）；造数与 status.tsx 同一套哈希口径（当天稳定不跳），点击直达对应子页。 */
  const stMetrics = computeStatusMetrics(contact.id, pack.device.battery);
  const stStatus = pack.status;
  const stEmpty = stStatus.events.length === 0 && stStatus.activities.length === 0 && stStatus.spots.length === 0;
  const stPts = mapPointsOf(stStatus, contact.id);
  const stNowEvent =
    stStatus.events.find((e) => e.slot === peekStatusSlotNow()) ?? stStatus.events[0] ?? null;

  const TrackTile = (
    <button
      type="button"
      aria-label={`瞟一眼 ${charName} 的今日轨迹，点开看大图`}
      data-testid="peek-widget-track"
      onClick={() => { openPeekStatusAt('track'); openTaApp('tastatus'); }}
      className={`relative ${TA_WIDGET_SPAN.track} select-none transition active:scale-[0.97]`}
    >
      <div className="flex h-[168px] w-full select-none flex-col overflow-hidden rounded-[24px] bg-white/95 px-[12px] pb-[11px] pt-[11px] ring-1 ring-black/10 dark:bg-[#1c1c1e]/95 dark:ring-white/10">
        {/* 头行：橙色轨迹图标 + 标题 */}
        <p className="flex items-center gap-[7px] text-[10.5px] font-bold leading-none text-black/85 dark:text-white">
          <span
            aria-hidden="true"
            className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[7px]"
            style={{ background: 'linear-gradient(135deg,#FFEDD4,#FF9500)' }}
          >
            <Footprints className="h-[12px] w-[12px] text-white" strokeWidth={2.2} />
          </span>
          TA 的今日轨迹
        </p>
        {/* 迷你路径图（与大地图同一套锚点坐标，缩在小卡里） */}
        <div className="relative mt-[8px] min-h-0 flex-1 overflow-hidden rounded-[12px]">
          <svg viewBox="0 0 340 246" className="block h-full w-full" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <rect x="0" y="0" width="340" height="246" fill="#E9EFE7" />
            <rect x="252" y="40" width="66" height="52" rx="12" fill="#CDE6C8" />
            <rect x="30" y="168" width="52" height="44" rx="12" fill="#BEDCF2" />
            {stPts.length > 1 ? (
              <polyline
                points={stPts.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke="#FF9500"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray="1 9"
              />
            ) : null}
            {stPts.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r={i === stPts.length - 1 ? 8 : 5} fill={i === stPts.length - 1 ? '#FF2D55' : '#FF9500'} stroke="#fff" strokeWidth="2" />
            ))}
            {stPts.length > 0 ? (
              <circle cx={stPts[stPts.length - 1].x} cy={stPts[stPts.length - 1].y} r="13" fill="#FF2D55" opacity="0.22">
                <animate attributeName="r" values="10;16;10" dur="1.6s" repeatCount="indefinite" />
                <animate attributeName="opacity" values="0.3;0.05;0.3" dur="1.6s" repeatCount="indefinite" />
              </circle>
            ) : null}
          </svg>
          {stEmpty ? (
            <span className="absolute inset-0 grid place-items-center bg-[#E9EFE7]/85 px-3 text-center text-[10px] leading-snug text-black/45 dark:bg-[#232b33]/85 dark:text-white/50">
              还没有 TA 的轨迹数据
              <br />
              点开健康 App 生成
            </span>
          ) : null}
        </div>
        {/* 尾行：步数 · 距离 · 外出（各单元 nowrap，窄卡不拆行） */}
        <p className="mt-[7px] flex items-center justify-center gap-[3px] whitespace-nowrap text-[9px] font-medium leading-none tabular-nums text-black/45 dark:text-white/50">
          <span className="whitespace-nowrap"><span className="text-[#FF9500] dark:text-[#FFB340]">{stMetrics.steps.toLocaleString()}</span> 步</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap"><span className="text-[#FF9500] dark:text-[#FFB340]">{stMetrics.distKm}</span> 公里</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap">外出{stMetrics.outMin >= 60 ? `${Math.floor(stMetrics.outMin / 60)}小时${stMetrics.outMin % 60}分` : `${stMetrics.outMin}分钟`}</span>
        </p>
      </div>
    </button>
  );

  const EventTile = (
    <button
      type="button"
      aria-label={`瞟一眼 ${charName} 现在在做什么，点开看详情`}
      data-testid="peek-widget-event"
      onClick={() => { openPeekStatusAt('event'); openTaApp('tastatus'); }}
      className={`relative ${TA_WIDGET_SPAN.event} select-none transition active:scale-[0.97]`}
    >
      <div className="flex h-[168px] w-full select-none flex-col overflow-hidden rounded-[24px] bg-white/95 px-[12px] pb-[11px] pt-[11px] ring-1 ring-black/10 dark:bg-[#1c1c1e]/95 dark:ring-white/10">
        {/* 头行：靛紫事件图标 + 标题 */}
        <p className="flex items-center gap-[7px] text-[10.5px] font-bold leading-none text-black/85 dark:text-white">
          <span
            aria-hidden="true"
            className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[7px]"
            style={{ background: 'linear-gradient(135deg,#E4E4FB,#5E5CE6)' }}
          >
            <Zap className="h-[12px] w-[12px] text-white" strokeWidth={2.2} />
          </span>
          TA 在做什么
          <span className="ml-auto flex items-center gap-[3px] text-[9px] font-medium leading-none text-[#34C759]">
            <span className="relative flex h-[6px] w-[6px]">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#34C759] opacity-75" />
              <span className="relative inline-flex h-[6px] w-[6px] rounded-full bg-[#34C759]" />
            </span>
            {peekStatusSlotLabel(peekStatusSlotNow())}
          </span>
        </p>
        {/* 正文：当前时段的事 */}
        {stNowEvent && !stEmpty ? (
          <>
            <p className="mt-[9px] line-clamp-3 min-h-0 flex-1 text-[12px] font-semibold leading-[17px] text-black/85 dark:text-white" data-testid="peek-widget-event-what">
              {stNowEvent.what}
            </p>
            <p className="mt-[6px] flex items-center gap-[3px] text-[9.5px] font-medium leading-none text-black/45 dark:text-white/50">
              <MapPin className="h-[11px] w-[11px] shrink-0 text-[#5E5CE6]" strokeWidth={2.2} aria-hidden="true" />
              <span className="truncate">{stNowEvent.place}</span>
            </p>
          </>
        ) : (
          <p className="mt-[9px] line-clamp-3 min-h-0 flex-1 text-[11px] leading-[16px] text-black/40 dark:text-white/45" data-testid="peek-widget-event-what">
            {stEmpty ? '还没有 TA 的动态，点开健康 App 生成一下' : '还没翻到这个时段的记录，点开看看'}
          </p>
        )}
      </div>
    </button>
  );

  // ---------- 主屏图标格子（与机主主屏同款：60px 图标 + 11px 白标签） ----------

  const renderHomeAppIcon = (id: AppId) => {
    const app = APP_MAP[id];
    if (!app) return null;
    const badge = taBadges[id];
    return (
      <button
        key={id}
        type="button"
        aria-label={`打开${app.name}`}
        onClick={() => openTaApp(id)}
        className="flex w-[68px] flex-col items-center gap-[5px] transition-transform duration-150 active:scale-90"
      >
        <span className="relative block h-[60px] w-[60px]">
          <span className="block h-full w-full overflow-hidden rounded-[15px]">
            <AppIconById id={id} style={look.iconStyle} />
          </span>
          {badge ? <HomeBadge n={badge} testId={`peek-badge-${id}`} /> : null}
        </span>
        <span className={`max-w-[74px] truncate text-center text-[11px] font-medium leading-none ${WALL_TEXT}`}>
          {app.name}
        </span>
      </button>
    );
  };

  const onViewportDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    suppressClick.current = false; // 新手势清场：上一轮翻页残留不再误吃本次点击
    /* v4.9.101：记下起点 y 与「顶部区」标记——主屏顶部竖向下拉呼出通知中心 */
    const rect = e.currentTarget.getBoundingClientRect();
    swipe.current = { x0: e.clientX, y0: e.clientY, topZone: e.clientY - rect.top < 116, active: true };
  };
  const onViewportUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || !s.active) return;
    const dx = e.clientX - s.x0;
    const dy = e.clientY - s.y0;
    if (Math.abs(dx) > 12) suppressClick.current = true; // 翻页手势不吃图标点击
    /* v4.9.101 TA 通知中心：顶部下拉 >64px 且竖向占优 → 呼出（横滑翻页只在水平占优时生效，两个手势互不抢） */
    if (s.topZone && dy > 64 && dy > Math.abs(dx) * 1.4) {
      setNcOpen(true);
      return;
    }
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy)) flipTo(homePage + (dx < 0 ? 1 : -1));
  };
  const onViewportClickCapture = (e: React.SyntheticEvent) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      e.stopPropagation();
      e.preventDefault();
    }
  };

  // ---------- 渲染 ----------

  return (
    <div
      data-peek-scope=""
      className={`relative h-full w-full overflow-hidden ${look.appearance === 'dark' ? 'dark' : ''}`}
      style={{ background: wall?.src ? undefined : gradOf(contact.id) }}
    >
      {/* v4.9.89 TA 手机自定义 CSS（微信主题页应用；[data-peek-scope] 前缀只影响 TA 屏内） */}
      {taCss.trim() ? <style data-peek-ta-css dangerouslySetInnerHTML={{ __html: scopePeekCss(taCss) }} /> : null}
      {/* v4.9.91 机主令「换一批生成不了」：生成失败不再静默——顶部吐司告诉机主原因（3.2s 自落） */}
      {genError && (
        <div
          role="alert"
          data-testid="peek-gen-error"
          className="absolute left-1/2 top-[64px] z-[90] w-[86%] max-w-[420px] -translate-x-1/2 rounded-[16px] border border-white/25 bg-black/70 px-4 py-2.5 text-center text-[12.5px] leading-relaxed text-white shadow-xl backdrop-blur-xl"
        >
          {genError}
        </div>
      )}
      {/* v4.9.100 生成完成弹窗（取消/去看看）盖在 TA 手机屏上 */}
      {donePopupNode}
      {/* v4.9.98 时段切换推送（机主令「TA 每换一个时段，绿胶囊提醒 TA 换成在做什么了」）——
          点击直达健康 App「当前事件」页；只在 TA 手机屏内出现（锁屏时不弹） */}
      {stage === 'phone' && slotPush && !donePopup && (
        <button
          type="button"
          role="status"
          data-testid="peek-slot-push"
          onClick={() => {
            setSlotPush(null);
            openPeekStatusAt('event');
            openTaApp('tastatus');
          }}
          className="absolute left-1/2 top-[64px] z-[85] flex max-w-[86%] -translate-x-1/2 items-center gap-2 rounded-full bg-[#07C160]/95 px-4 py-2.5 text-[12.5px] font-medium text-white shadow-[0_10px_30px_rgba(7,193,96,0.40)] ring-1 ring-white/25 backdrop-blur-xl transition active:scale-95"
        >
          <BellRing className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
          <span className="truncate">{slotPush}</span>
        </button>
      )}
      {/* v4.9.101 TA 通知中心：主屏顶部下拉 / 顶栏铃铛呼出——iOS 同款大时钟头部 +
          通知卡列表（与锁屏通知同一数据源：机主微信/好友未读/未接来电/短信），
          点卡直达对应 App，「清空通知」本次会话内收起；点空白处收起 */}
      {stage === 'phone' && ncOpen && !locked && (
        <div
          role="dialog"
          aria-label="通知中心"
          data-testid="peek-nc-panel"
          className="absolute inset-0 z-[94] flex flex-col bg-black/35 backdrop-blur-2xl"
          onClick={() => setNcOpen(false)}
        >
          <button
            type="button"
            aria-label="收起通知中心"
            data-testid="peek-nc-close"
            onClick={() => setNcOpen(false)}
            className="absolute right-4 top-[64px] z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-white ring-1 ring-white/25 backdrop-blur-xl transition active:scale-90"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="mx-auto w-full max-w-[520px] shrink-0 px-6 pt-[76px] text-center" onClick={(e) => e.stopPropagation()}>
            <p className="text-[15px] font-medium tracking-[0.02em] text-white/90">
              {clock ? `${formatSolarShort(clock)} · ${formatLunarDate(clock)}` : ''}
            </p>
            <p className="mt-1 text-[64px] font-semibold leading-[1.05] tracking-[-0.02em] tabular-nums text-white" style={{ textShadow: '0 2px 20px rgba(0,0,0,0.28)' }}>
              {clock ? formatIOSTime(clock) : ''}
            </p>
            <p className="mt-1.5 text-[12.5px] font-medium text-white/75" data-testid="peek-nc-header">
              TA 的通知中心 · 点通知直达
            </p>
          </div>
          <div className="mx-auto flex min-h-0 w-full max-w-[520px] flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-4 pb-4 pt-2.5" onClick={(e) => e.stopPropagation()}>
            {ncActive.length === 0 ? (
              <p className="mt-14 shrink-0 text-center text-[14px] text-white/60" data-testid="peek-nc-empty">没有通知</p>
            ) : ncActive.map((n, i) => (
              <button
                key={n.key}
                type="button"
                data-testid={`peek-nc-card-${i}`}
                aria-label={`打开${n.appName}：${n.title}`}
                onClick={() => { setNcOpen(false); openTaApp(n.appId); }}
                className="flex w-full shrink-0 items-start gap-3 rounded-[18px] bg-white/95 p-3.5 text-left shadow-lg ring-1 ring-black/[0.04] backdrop-blur-xl transition active:scale-[0.98] dark:bg-[#1C1C1E]/95 dark:ring-white/[0.08]"
              >
                <span className="mt-[2px] block h-[38px] w-[38px] shrink-0 overflow-hidden rounded-[10px]">
                  <AppIconById id={n.appId} style={look.iconStyle} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[12px] font-semibold text-[#8a8f95]">{n.appName}</span>
                    <span className="shrink-0 text-[11px] text-[#b0b5bb]">{n.when}</span>
                  </span>
                  <span className="mt-[3px] block truncate text-[14px] font-semibold text-[#22262b] dark:text-white">{n.title}</span>
                  <span className="mt-[2px] block line-clamp-2 text-[13px] leading-[18px] text-[#5b6167] dark:text-[#a8adb2]">{n.text}</span>
                </span>
              </button>
            ))}
            {ncActive.length > 0 && (
              <button
                type="button"
                aria-label="清空通知"
                data-testid="peek-nc-clear"
                onClick={() => setNcDismissed(ncAll.map((n) => n.key))}
                className="mx-auto mt-1 flex shrink-0 items-center gap-1.5 rounded-full bg-white/20 px-4 py-2 text-[12.5px] font-medium text-white ring-1 ring-white/25 backdrop-blur-xl transition active:scale-95"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                清空通知
              </button>
            )}
          </div>
        </div>
      )}
      {wall?.src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={wall.src} alt="" className="absolute inset-0 h-full w-full object-cover" />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-black/5 to-black/30" />

      {/* v4.9.95 换一批转圈提示 + v4.9.96 机主令「重新生成以后让他可以返回，我去玩别的，
          他继续生成，生成完给我一个提示就好」：不再整屏虚化拦截点击——改顶部悬浮小胶囊
          （pointer-events-none 不挡任何操作，返回/切App/退出随便点），后台继续生成，
          完成时弹窗提醒。
          v4.9.100 机主令「那个提示让他不要一直显示」：胶囊只亮 4.5s 即淡出（生成照跑不误）；
          z-[70] 盖过子页与状态栏但不压 SpotLight 手势 */}
      {stage === 'phone' && (busySection || busyApp) && veilVisible && (
        <div data-testid="peek-refresh-veil" className="pointer-events-none absolute inset-x-0 top-[58px] z-[70] flex justify-center">
          <div className="flex items-center gap-2 rounded-full border border-white/25 bg-black/70 px-3.5 py-2 shadow-xl backdrop-blur-xl">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-white/90" strokeWidth={2.2} aria-hidden="true" />
            <span className="text-[12px] font-medium text-white" data-testid="peek-refresh-veil-label">
              TA的{(busySection && (PEEK_SECTION_LABELS[busySection] ?? '手机')) || (busyApp ? PEEK_APP_NAMES[busyApp] ?? '这个App' : '手机')}正在换一批，好了会提醒你，先去逛别的吧
            </span>
          </div>
        </div>
      )}
      <div className={`relative z-10 flex h-full flex-col ${subPage ? '' : 'pt-[54px]'}`}>
        {/* v4.9.80 机主令「顶部状态栏没有全屏显示」根修：内容页打开时容器不再叠 54px 顶垫，
            页面自带 pt-[54px] 且页面底色从物理屏顶 y=0 铺满——天气蓝渐变/相机黑机身/品牌色
            头部真正全屏，全局状态栏浮在页面底色上（同机主 App 的 data-bleed 口径） */}
        {subPage ? (
          /* 打开的 App 内容页（v4.9.80：铺满整屏、页面自管状态栏顶垫） */
          <div key={subPage} className="peek-page-in min-h-0 flex-1">{renderSub(subPage)}</div>
        ) : (
          <>
            {/* 分页视口（横向滑动翻页；页内容超出按机主主屏口径裁切不滚动） */}
            <div
              className="relative min-h-0 flex-1 overflow-hidden [touch-action:pan-y]"
              onPointerDown={onViewportDown}
              onPointerUp={onViewportUp}
              onPointerCancel={() => { swipe.current = null; }}
              onClickCapture={onViewportClickCapture}
            >
              {/* 顶部悬浮胶囊行（全局状态栏正下方）。v4.9.102 机主令「主界面右上角的6条通知删除，
                  退出按钮删除，点击左上角的xx的手机退出」：通知入口胶囊与退出胶囊整体退役——
                  左上角「TA 的手机」身份胶囊本身变按钮（点按 = backToPick 退出回联系人选择，
                  退出前的行动增量感知照旧走）；通知中心只保留主屏顶部下拉手势呼出（iOS 同款）。
                  绝对定位悬浮在 grid 的机主同款 pt-[72px] 顶垫带内不占额外行；胶囊可点、
                  空白处 pointer-events 穿透可滑翻页 */}
              <div className="pointer-events-none absolute inset-x-0 top-0 z-20 mx-auto flex w-full max-w-[520px] items-center justify-start px-4 pt-1.5">
                <button
                  type="button"
                  aria-label={`${charName} 的手机，点按退出回到联系人选择`}
                  data-testid="peek-exit-pill"
                  title="点按退出 TA 的手机"
                  onClick={backToPick}
                  className={`pointer-events-auto flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3.5 transition active:scale-95 ${WALL_PILL}`}
                >
                  {taAvatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={taAvatar} alt="" className="h-[22px] w-[22px] rounded-full object-cover" />
                  ) : (
                    <DefaultAvatar size={22} />
                  )}
                  <span className={`flex items-center gap-1 text-[12px] font-semibold ${WALL_TEXT}`}>
                    <Heart className="h-3 w-3 fill-white/80 text-white/80" />
                    {charName} 的手机
                  </span>
                </button>
              </div>
              <div
                ref={trackRef}
                data-testid="peek-pages-track"
                className="flex h-full w-full transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
                style={{ transform: `translateX(-${homePage * 100}%)` }}
              >
                {HOME_APP_PAGES.map((ids, p) => (
                  <div key={p} className="h-full w-full shrink-0 overflow-hidden" aria-hidden={p !== homePage} inert={p !== homePage}>
                    {/* 每页 grid 容器对齐机主 HomeScreen 口径：gap-x-2 gap-y-[16px] px-5 pt-[72px]
                        （pt-[72px] = 机主主屏状态栏下的小组件带顶垫，第5轮机主令「状态栏位置与机主一致」；
                        图标行 76px + 行距 16px，与克隆小组件跨 2 行 168px / 3 行 260px 的跨度严丝合缝） */}
                    <div className="mx-auto grid h-fit w-full max-w-[520px] grid-cols-4 items-start gap-x-2 gap-y-[16px] px-5 pt-[72px]">
                      {p === 0 && (
                        <>
                          <div className={TA_WIDGET_SPAN.clock}>
                            <ClockGridWidget />
                          </div>
                          {WeatherTile}
                          {ContactTile}
                        </>
                      )}
                      {p === 1 && (
                        <>
                          {ProfileTile}
                          {BubbleTile}
                          {CalendarTile}
                        </>
                      )}
                      {p === 2 && (
                        <>
                          {MusicTile}
                          {VinylTile}
                        </>
                      )}
                      {/* v4.9.98 第4页：健康 2x2 轨迹/事件桌面卡片（下面紧跟健康 App 图标） */}
                      {p === 3 && (
                        <>
                          {TrackTile}
                          {EventTile}
                        </>
                      )}
                      {ids.map((id) => renderHomeAppIcon(id))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Spotlight 搜索覆盖层（同机主主屏搜索胶囊入口，搜 TA 手机里的应用） */}
              {spotOpen && (
                <div
                  role="dialog"
                  aria-label="搜索 TA 的应用"
                  className="absolute inset-0 z-30 bg-black/45 backdrop-blur-2xl"
                  onClick={() => setSpotOpen(false)}
                >
                  <div className="mx-auto w-full max-w-[520px] px-5 pt-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-2.5 rounded-full border border-white/60 bg-white/90 px-4 py-2.5 shadow-lg dark:border-white/20 dark:bg-white/15">
                      <Search className="h-4 w-4 shrink-0 text-[#8a8f95]" />
                      <input
                        autoFocus
                        value={spotQuery}
                        onChange={(e) => setSpotQuery(e.target.value)}
                        placeholder="搜索 TA 的应用"
                        aria-label="搜索 TA 的应用"
                        className="w-full bg-transparent text-[14px] text-[#22262b] outline-none placeholder:text-[#b0b5bb] dark:text-white"
                      />
                      {spotQuery && (
                        <button
                          type="button"
                          aria-label="清空搜索"
                          onClick={() => setSpotQuery('')}
                          className="shrink-0 rounded-full p-0.5 text-[#8a8f95] transition active:scale-90"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mx-auto mt-5 grid max-h-[62%] w-full max-w-[520px] grid-cols-4 items-start gap-y-4 overflow-y-auto px-6" onClick={(e) => e.stopPropagation()}>
                    {spotFiltered.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        aria-label={`打开${a.name}`}
                        onClick={() => openTaApp(a.id)}
                        className="flex w-[68px] flex-col items-center gap-[5px] transition active:scale-90"
                      >
                        <span className="block h-[60px] w-[60px] overflow-hidden rounded-[15px]">
                          <AppIconById id={a.id} style={look.iconStyle} />
                        </span>
                        <span className={`max-w-[74px] truncate text-center text-[11px] font-medium leading-none ${WALL_TEXT}`}>{a.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* 页点/搜索互换区（翻页后页点短暂显示，平时显示搜索胶囊——同机主主屏交互） */}
            <div className="relative h-[34px] w-full shrink-0">
              <div
                aria-hidden={!dotsVisible}
                className={`absolute inset-0 flex items-center justify-center gap-[7px] pb-[10px] transition-all duration-200 ${
                  dotsVisible ? 'scale-100 opacity-100' : 'pointer-events-none scale-90 opacity-0'
                }`}
              >
                {HOME_APP_PAGES.map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`第 ${i + 1} 页`}
                    aria-current={i === homePage}
                    onClick={() => flipTo(i)}
                    className={`h-[7px] rounded-full transition-all duration-200 ${
                      i === homePage ? 'w-[20px] bg-white' : 'w-[7px] bg-white/40'
                    }`}
                  />
                ))}
              </div>
              <div
                aria-hidden={dotsVisible}
                className={`absolute inset-0 flex items-center justify-center pb-[10px] transition-all duration-200 ${
                  dotsVisible ? 'pointer-events-none scale-90 opacity-0' : 'scale-100 opacity-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() => { setSpotQuery(''); setSpotOpen(true); }}
                  className="flex items-center gap-[6px] rounded-full bg-black/45 px-[16px] py-[7px] text-[13px] font-medium text-white backdrop-blur-xl transition-transform duration-150 active:scale-95"
                  aria-label="搜索 TA 的应用"
                >
                  <Search className="h-[13px] w-[13px]" aria-hidden="true" />
                  搜索
                </button>
              </div>
            </div>

            {/* Dock（与机主主屏同款毛玻璃底座与四件 App；容器 pointer-events-none 穿透——
                矮视口下网格底行图标会伸进 Dock 背板，不穿透的话底行 App 按压全被 Dock 截胡） */}
            <div className="pointer-events-none shrink-0 px-5 pb-4 pt-1">
              <div className="pointer-events-none mx-auto flex w-fit min-w-[120px] items-center gap-[18px] rounded-[32px] bg-white/[0.16] px-[14px] py-[13px] shadow-[0_4px_18px_rgba(0,0,0,0.18)] ring-1 ring-white/[0.12] backdrop-blur-2xl">
                {DOCK_IDS.map((id) => {
                  const app = APP_MAP[id];
                  if (!app) return null;
                  const badge = taBadges[id];
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-label={`打开${app.name}`}
                      onClick={() => openTaApp(id)}
                      className="pointer-events-auto relative block h-[58px] w-[58px] transition active:scale-90"
                    >
                      <span className="block h-full w-full overflow-hidden rounded-[15px]">
                        <AppIconById id={id} style={look.iconStyle} />
                      </span>
                      {badge ? <HomeBadge n={badge} testId={`peek-badge-${id}`} /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>

      {/* 空包提示（生成彻底失败时进来的兜底态） */}
      {pack.createdAt === 0 && !busySection && !subPage && (
        <button
          type="button"
          onClick={() => void regenerateAll()}
          className="absolute bottom-[132px] left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/40 bg-black/45 px-4 py-2 text-[12px] font-medium text-white backdrop-blur-xl transition active:scale-95"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          重新生成 TA 的手机内容
        </button>
      )}

      {/* v4.9.88 TA 手机锁屏：打开 TA 的手机先过 TA 按人设+记忆设的 4 位锁屏密码
          （与机主锁屏同款 UI：大时钟/磨砂小组件胶囊/上滑解锁/真组件 PasscodePad；
            解锁退场动画整层上滑淡出，露出下面的主屏） */}
      <AnimatePresence>
        {locked && (
          <TaLockScreen
            key="ta-lockscreen"
            charName={charName}
            wallSrc={wall?.lockSrc ?? wall?.src ?? null}
            grad={gradOf(contact.id)}
            battery={pack.device.battery}
            weatherCond={pack.weather.cond}
            weatherTemp={pack.weather.temp}
            notifs={lockNotifs}
            pwd={lockPwd}
            hint={lockHint}
            onUnlock={onTaUnlock}
            onExit={backToPick}
            /* v4.9.100 机主令「我输错密码也让他知道」：输错记行动日志（首次记一条不刷屏），
                连错 2 次当场让 TA 发一条微信过来（按人设打趣/质问；同日只主动一次） */
            onWrongPwd={(fails) => {
              try {
                if (fails === 1) pushPeekAction(contact.id, '试图解锁你的手机，把锁屏密码输错了');
                if (fails === 2) {
                  fireTaPeekNudge(
                    contact.id,
                    '你对象刚才想看你的手机，在锁屏上把你的密码输错了两次。按你的人设与你们此刻的相处状态，主动在微信里发一条消息给对象——可以打趣「猜不中我密码吧」/吃醋/大方把密码告诉TA/就是卖关子不说，一两句话就够，别太正式',
                  );
                }
              } catch { /* 日志失败不阻塞 */ }
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
