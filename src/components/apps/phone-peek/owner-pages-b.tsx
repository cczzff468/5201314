'use client';

/**
 * 「查手机」内容页 · 页组B（v4.9.80 批次）：TA 手机里与机主【共用同一套 UI】的三个 App。
 *
 * 机主令口径：TA 手机里的 App 界面与机主手机的同名 App 同一套 UI（结构/颜色/字号逐像素
 * 对齐真 App 源码），数据换成 TA 的 LLM 生成内容。本文件只导出三个组件：
 * - PeekBrowserPage  浏览器：机主浏览器同款玻璃顶栏（BackToHome + 圆角地址胶囊 + 引擎分段）+
 *   起始页罗盘/快捷网站瓦片宫格 + 主体「TA 的足迹」记录列表（琥珀主色链接标题，行样式对齐
 *   机主书签/历史记录列表）+ 底部六键工具栏（后退/前进/刷新=换一批/主页/书签/重载）。
 * - PeekReadingPage  阅读：机主阅读 App 书架 Tab 同款（海洋蓝主题渐变底 + 装饰光斑 + 30px
 *   大标题 + 玻璃圆钮 + 分组胶囊行 + 3 列书卡网格：暖色渐变封面叠白底书名面板 + 阅读进度
 *   玻璃角标）+ 底部毛玻璃胶囊 TabBar（首页/书架/历史/我，其余 Tab 空态卡）。
 * - PeekForumPage    X 论坛：X 官方黑底恒色（#000 底 + #e7e9ea 正文 + #71767b 次要 +
 *   #2f3336 分隔线 + 品牌蓝 #1d9bf0）：v4.9.81 数据换 pack.forum 专门段（PeekForumPost：
 *   TA 平时刷的帖子）：顶栏（TA 头像 | X wordmark=返回 | 刷新描边胶囊）+「为你推荐|关注」
 *   tab 行 + feed 帖子流（48px 头像：TA 的用 TA 头像、别人的用首字母灰底头像；
 *   @handle 由 author 哈希变换、TA 沿用 ta_x_*；when；话题胶囊；17px 正文；互动行 hash 假数字
 *   且 liked 心形粉红高亮+「TA赞过」小标；taReply 非空时帖卡下方引用块标注 TA 名字）+
 *   帖子点开整页 thread 详情（完整正文 + 互动数字行 + 「回复」区 TA 普通回复行 + 底部回复框假 UI）+
 *   底部五 tab 全部可点：主页=feed（关注=TA 点过赞/回过/发过的）/搜索=输入框+客户端过滤/
 *   社区=话题看板（点话题进过滤后的 feed）/通知=mine 帖被赞被回 + taReply 作者互动合成列表
 *   （点击跳对应 thread）/私信=有 taReply 的帖子作者会话列表，点开机主 dms.tsx DmThread 同款
 *   聊天页（可真回复：peekLiveChat('x') + aware 察觉徽章）+ 右下发布 FAB（点了提示发不了）+
 *   换一批 ctx.onRefresh('forum')。
 *   旧缓存兼容：pack.forum 空时回落 apps.forum 通用卡渲染（现状代码保留），两空时懒生成 forum 段。
 *
 * 数据与行为（三页一致）：内容来自内容包（LLM 按 TA 人设生成）；cards 为空且
 * 内容包已生成过时自动懒生成一次（useRef 防重）；生成中显示各 App 同款骨架屏；
 * 空态给「点刷新再试一次」卡。v4.9.81 机主令「抽屉改独立页」：浏览器足迹 / 阅读书卡 /
 * X 帖子点开都是【单独整页详情界面】（peek-page-in 进场，返回列表用页内 state，
 * 返回 TA 主屏才用 ctx.onBack()）；仅 X 论坛旧缓存回落（apps.forum 通用卡）保留
 * SheetShell 详情抽屉（现状代码）。页面根自带 pt-[54px] 顶垫（全局状态栏高 54px
 * 悬浮最上层，根背景从 y=0 铺满）。无 emoji，图标一律 lucide-react；X 论坛各页页脚的
 * 「由 AI 生成」注明已按机主令移除（阅读/浏览器页底小字注明仍保留）。
 */

import {
  useCallback, useEffect, useMemo, useRef, useState,
  type CSSProperties, type ReactNode,
} from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle, ArrowUpRight, AtSign, BadgeCheck, BarChart3, Bell, BookMarked, BookOpen, BookText, CalendarDays,
  ChevronLeft, ChevronRight, CircleUserRound, Clock3, Compass, Database, Film, Flame, FolderPlus,
  FolderUp, Globe, Hash, Heart, History as HistoryIcon, House, Layers, ListChecks, Lock, Mail,
  AlertTriangle, Map as MapIcon, MessageCircle, MessageSquare, MoreHorizontal, Music2, Palette, PawPrint, Pause, PenLine, Play, Plus, RefreshCw, Repeat2, Search,
  SendHorizontal, Settings, ShieldCheck, ShoppingBag, Sparkles, Trash2, Trophy, Tv, Type, Upload, UserPlus, XCircle,
  type LucideIcon,
} from 'lucide-react';
import { BackToHome } from '@/components/ios/BackToHome';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { SheetShell } from '@/components/apps/notes/notes-ui';
import { avatarFor, type ContactRecord } from '@/lib/contacts';
import type { PeekAppCard, PeekBrowserSite, PeekBrowserVideo, PeekForumPost, PeekMomentComment } from '@/lib/phone-peek';
import { peekAvatarFor } from '@/lib/phone-peek';
import type { PeekPageCtx } from './pages';
// v4.9.84 机主令「阅读APP里面的书可以阅读」：书籍详情页「翻开读读」进阅读器（live.tsx）
import { PeekBookReader, peekLiveBrowserVideo, peekLiveChat, type PeekChatTurn } from './live';

// ---------------- 通用小工具（本文件内自用，一律不导出） ----------------

/** 稳定哈希（同 pages.tsx 的 hashOf：按字符串 + 盐取非负整数） */
function hashOf(id: string, salt: number): number {
  let h = salt;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

/** 轻量吐司（同 pages.tsx 的 PeekToast 样式：顶部悬浮黑底胶囊） */
function PeekToast({ msg }: { msg: string }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute left-1/2 top-[92px] z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-4 py-1.5 text-[13px] text-white ring-1 ring-white/[0.14] backdrop-blur-xl"
    >
      {msg}
    </div>
  );
}

/** 3 秒吐司状态机（页面内自用） */
function usePeekToast(): [string, (msg: string) => void] {
  const [msg, setMsg] = useState('');
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  const show = useCallback((m: string) => {
    setMsg(m);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(''), 2600);
  }, []);
  return [msg, show];
}

/** TA 头像（微信槽位优先，回退信息槽位与全局默认；X 论坛帖子/顶栏用） */
function useTaAvatar(contact: ContactRecord): string | null {
  return useMemo(() => avatarFor(contact, 'wx') ?? avatarFor(contact, 'sms') ?? contact.avatar, [contact]);
}

/** 整页详情的行内返回钮（详情页头一行：「← 列表名」；颜色可由 style 覆盖——阅读/X 各自主题色） */
function PeekNavBack({ label, onClick, style }: { label: string; onClick: () => void; style?: CSSProperties }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`返回${label}`}
      className="-ml-1 flex shrink-0 items-center text-[16px] text-foreground transition-opacity active:opacity-50"
      style={style}
    >
      <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
      <span className="max-w-[120px] truncate">{label}</span>
    </button>
  );
}

/** 通用 App 卡片三态：cards / busy（生成中）/ bootOk（内容包生成成功过）。
 *  cards 为空且 bootOk 时自动懒生成一次（照 PeekThemesPage 的 useRef 防重写法）。 */
function useAppCards(ctx: PeekPageCtx, appId: string) {
  const cards = ctx.pack.apps?.[appId] ?? [];
  const busy = ctx.busyApp === appId;
  const bootOk = ctx.pack.createdAt > 0;
  const attempted = useRef(false);

  useEffect(() => {
    if (cards.length === 0 && bootOk && !busy && !attempted.current) {
      attempted.current = true;
      ctx.onRefreshApp(appId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards.length, bootOk, busy]);

  return { cards, busy, bootOk };
}

/** 详情抽屉外壳（SheetShell 底部抽屉 + 一张圆角卡；卡片样式按各 App 自传） */
function PeekSheet({
  open, onClose, ariaLabel, cardClassName = '', cardStyle, children,
}: {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  cardClassName?: string;
  cardStyle?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <SheetShell open={open} onClose={onClose} ariaLabel={ariaLabel}>
      <div className="mx-2 pb-[calc(14px+env(safe-area-inset-bottom))]">
        <div className={`max-h-[70vh] overflow-y-auto rounded-[16px] px-4 py-4 ${cardClassName}`} style={cardStyle}>
          {children}
        </div>
      </div>
    </SheetShell>
  );
}

// ============================================================================
// 浏览器（v4.9.83 机主令重制：TA的足迹删除 + 底部悬浮三 tab 首页/历史记录/收藏
// + 历史与收藏页网站与视频混合（人设生成；视频点开用文字表达视频内容））
// ============================================================================

/** 快捷网站瓦片（旧「快速访问」四件；v4.9.97 首页重做 Safari 起始页后仅作兜底保留） */
const PEEK_QUICK_LINKS: { name: string; icon: LucideIcon }[] = [
  { name: '维基百科', icon: BookOpen },
  { name: '必应', icon: Globe },
  { name: '百度', icon: PawPrint },
  { name: '搜狗', icon: Search },
];

/** v4.9.97 Safari 起始页「个人收藏」图标池（品牌色 + Lucide 图标；按 TA 的 id 稳定洗牌取 8 个） */
const PEEK_FAV_POOL: { name: string; icon: LucideIcon; bg: string; fg: string }[] = [
  { name: '知乎', icon: BookMarked, bg: '#FFFFFF', fg: '#0084FF' },
  { name: '哔哩哔哩', icon: Tv, bg: '#FFFFFF', fg: '#FB7299' },
  { name: '微博', icon: AtSign, bg: '#FFFFFF', fg: '#E6162D' },
  { name: '小红书', icon: Heart, bg: '#FFFFFF', fg: '#FF2442' },
  { name: '豆瓣', icon: BookOpen, bg: '#FFFFFF', fg: '#00B51D' },
  { name: '高德地图', icon: MapIcon, bg: '#FFFFFF', fg: '#00C1C1' },
  { name: 'GitHub', icon: BookText, bg: '#FFFFFF', fg: '#24292E' },
  { name: '百度贴吧', icon: MessageSquare, bg: '#FFFFFF', fg: '#4E6EF2' },
  { name: '淘宝', icon: ShoppingBag, bg: '#FFFFFF', fg: '#FF5000' },
  { name: '网易云', icon: Music2, bg: '#FFFFFF', fg: '#C20C0C' },
  { name: '简书', icon: PenLine, bg: '#FFFFFF', fg: '#EA6F5A' },
  { name: '豆瓣阅读', icon: BookText, bg: '#FFFFFF', fg: '#42C02E' },
];

/** 搜索引擎分段（视觉齐全即可；TA 的默认引擎按联系人哈希取一个，是 TA 自己的设置） */
const PEEK_ENGINES = ['百度', '搜狗', '必应'] as const;

/** 记录行图标启发式：带搜索口吻的标题（怎么/为什么/推荐…）用放大镜，其余用地球 */
function isSearchTitle(t: string): boolean {
  return /怎么|为什么|如何|是什么|值得|推荐|排行|攻略|教程|区别|可以吗|是不是/.test(t);
}

/** 网站详情的假域名池（旧缓存通用卡没有 domain 时按标题 hash 补一个） */
const BROWSER_DOMAINS = [
  'www.zhihu.com', 'www.douban.com', 'www.bilibili.com', 'baike.baidu.com',
  'www.xiaohongshu.com', 'www.dianping.com', 'movie.douban.com', 'zhuanlan.zhihu.com',
] as const;

/** 网站详情的访问次数（标题 hash 造数：1~24 次） */
function browserVisitsOf(title: string): number {
  return 1 + (hashOf(title, 41) % 24);
}

/** 视频平台色（平台胶囊底色） */
const VIDEO_PLATFORMS: { re: RegExp; chip: string }[] = [
  { re: /b站|bilibili|哔哩/, chip: 'bg-[#E8F3FF] text-[#00A1D6]' },
  { re: /抖音|tiktok/, chip: 'bg-[#FFEDEF] text-[#FE2C55]' },
  { re: /微博/, chip: 'bg-[#FFE8DA] text-[#FF5000]' },
  { re: /小红书/, chip: 'bg-[#FFE8F1] text-[#FF2D7E]' },
];

/** v4.9.97 机主令「浏览器视频那里可以点击观看」：v.dur（如 12:36）解析成秒（给伪播放器走进度用） */
function durSecOf(dur?: string): number {
  if (!dur) return 96;
  const m = /^(\d+):(\d{1,2})$/.exec(dur.trim());
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = Number(dur);
  return Number.isFinite(n) && n > 0 ? n : 96;
}

/** 视频播放器的走表时间（67 → 01:07） */
function fmtVidClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** 伪播放器均衡器 + 字幕淡入动画（本文件内联注入，不污染全局样式） */
function PeekVideoAnimStyle() {
  return (
    <style
      dangerouslySetInnerHTML={{
        __html: `
@keyframes peq { from { height: 5px; } to { height: 14px; } }
@keyframes peekFadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
`,
      }}
    />
  );
}

function videoChipOf(platform: string): string {
  const hit = VIDEO_PLATFORMS.find((v) => v.re.test(platform));
  return hit ? hit.chip : 'bg-black/[0.05] text-foreground/70 dark:bg-white/10 dark:text-zinc-300';
}

/** 底部三分区（v4.9.83 三 tab 时代的类型；v4.9.103 重建后仅作详情页“从哪来”的回程标记） */
type BrTab = 'home' | 'history' | 'favorites';

export function PeekBrowserPage({ ctx }: { ctx: PeekPageCtx }) {
  const [toastMsg, showToast] = usePeekToast();
  /* v4.9.103 机主令「浏览器删除重建」：顶部三 tab（首页/历史记录/收藏）与顶部地址栏整体退役
   * ——重建为 iOS Safari 同构：起始页直接铺满（无顶栏）+ 底部浮动工具栏（换一批/地址胶囊/
   * 书签面板/标签页）+ 书签·历史·阅读列表底部 Sheet（Safari 书签按钮面板同款三分段）。 */
  /** 底部 Sheet 开合 + 当前分段（书签 / 历史记录 / 阅读列表——Safari 书签面板三分段） */
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<'bookmarks' | 'history' | 'reading'>('history');
  /** v4.9.90 机主令「历史记录上面有两个tab，一个是网站，一个是视频，收藏页面也是这样」：
   *  历史/收藏内层双分段——网站 / 视频（Sheet 内沿用） */
  const [subTab, setSubTab] = useState<'sites' | 'videos'>('sites');
  /** 打开的网站详情（含来源：history / favorites） */
  const [openSite, setOpenSite] = useState<{ site: PeekBrowserSite; from: BrTab } | null>(null);
  /** 打开的视频详情（点开用文字显示内容，下面带评论区） */
  const [openVideo, setOpenVideo] = useState<{ video: PeekBrowserVideo; from: BrTab } | null>(null);
  /** v4.9.90 18禁年龄确认弹窗（nsfw 视频点开先过这一关，机主令「打开要一个弹窗提示提醒」） */
  const [ageGate, setAgeGate] = useState<{ video: PeekBrowserVideo; from: BrTab } | null>(null);
  /** 视频详情的完整文字内容 + 评论区（懒生成；普通视频优先用 pack 里的 text） */
  const [vContent, setVContent] = useState('');
  const [vComments, setVComments] = useState<PeekMomentComment[]>([]);
  const [vLoading, setVLoading] = useState(false);
  const [vFailed, setVFailed] = useState(false);
  /** v4.9.97 机主令「浏览器视频那里可以点击观看」：伪播放器状态——点播放钮进度条真走、
   *  视频内容文字像字幕一样随进度逐句展开（播放中看不完的句子被“压住”，看完自动停） */
  const [vPlaying, setVPlaying] = useState(false);
  const [vPos, setVPos] = useState(0);

  const engine = PEEK_ENGINES[hashOf(ctx.contact.id, 11) % PEEK_ENGINES.length];
  const busy = ctx.busySection === 'browser';
  const bootOk = ctx.pack.createdAt > 0;
  const browser = ctx.pack.browser;
  /** 旧缓存回落：apps.browser 通用卡 → 历史记录的网站行 */
  const legacyCards = ctx.pack.apps?.browser ?? [];
  const histSites: PeekBrowserSite[] = useMemo(() => {
    if (browser.history.sites.length > 0) return browser.history.sites;
    return legacyCards.map((c) => ({
      title: c.title,
      domain: BROWSER_DOMAINS[hashOf(c.title, 17) % BROWSER_DOMAINS.length],
      when: c.when,
      text: c.text,
    }));
  }, [browser.history.sites, legacyCards]);
  const histVideos = browser.history.videos;
  const favSites = browser.favorites.sites;
  const favVideos = browser.favorites.videos;
  /** v4.9.97 Safari 起始页三件：个人收藏图标（按 TA id 稳定洗牌 8 个）/ 隐私报告跟踪器数 / 阅读列表（最近 3 站） */
  const favTiles = useMemo(() => {
    const pool2 = [...PEEK_FAV_POOL];
    const out: typeof pool2 = [];
    let seed = hashOf(ctx.contact.id, 71);
    while (out.length < 8 && pool2.length > 0) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      out.push(pool2.splice(seed % pool2.length, 1)[0]);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.contact.id]);
  const privacyCount = 15 + (hashOf(ctx.contact.id, 77) % 26);
  const readingList = useMemo(() => histSites.slice(0, 3), [histSites]);
  const allEmpty =
    histSites.length === 0 && histVideos.length === 0 && favSites.length === 0 && favVideos.length === 0;

  /** 懒生成防重（两空且包就绪时自动 onRefresh('browser') 一次） */
  const attempted = useRef(false);
  useEffect(() => {
    if (allEmpty && bootOk && !busy && !attempted.current) {
      attempted.current = true;
      ctx.onRefresh('browser');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allEmpty, bootOk, busy]);

  const refresh = useCallback(() => {
    setOpenSite(null);
    setOpenVideo(null);
    setAgeGate(null);
    ctx.onRefresh('browser');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.onRefresh]);

  /** v4.9.90 进视频详情：普通视频直接展示 pack 里的文字内容；18禁或内容缺空时懒生成
   *  （18禁内容在年龄确认弹窗通过后才走到这里，按机主提供的写作协议把视频内容写出来） */
  const startVideo = useCallback(
    (v: PeekBrowserVideo, from: BrTab) => {
      setOpenVideo({ video: v, from });
      setVFailed(false);
      setVPlaying(false);
      setVPos(0);
      setVComments(v.comments ?? []);
      const packText = (v.text ?? '').trim();
      if (!v.nsfw && packText.length >= 20) {
        setVContent(packText);
        setVLoading(false);
        return;
      }
      setVContent('');
      setVLoading(true);
      void (async () => {
        try {
          const data = await peekLiveBrowserVideo(
            { contact: ctx.contact, charName: ctx.charName, ownerName: ctx.ownerName || '机主' },
            { title: v.title, caption: v.caption, platform: v.platform, nsfw: v.nsfw === true },
          );
          setVContent(data.content);
          setVComments([...(v.comments ?? []), ...data.comments]);
        } catch {
          setVFailed(true);
        } finally {
          setVLoading(false);
        }
      })();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ctx.contact, ctx.charName, ctx.ownerName],
  );

  /** 视频行点击：nsfw 先过年龄确认弹窗 */
  const clickVideo = (v: PeekBrowserVideo, from: BrTab) => {
    if (v.nsfw) {
      setAgeGate({ video: v, from });
      return;
    }
    startVideo(v, from);
  };

  /** 网站类型徽标（search=搜索 / qa=问答 / post=TA 发的帖） */
  const siteKindMeta = (s: PeekBrowserSite): { label: string; cls: string; icon: LucideIcon } => {
    const kind = s.kind ?? (isSearchTitle(s.title) ? 'search' : 'qa');
    if (kind === 'post') return { label: 'TA 的帖子', cls: 'bg-[#007AFF]/10 text-[#007AFF]', icon: PenLine };
    if (kind === 'search') return { label: '搜索', cls: 'bg-black/[0.05] text-foreground/70 dark:bg-white/10 dark:text-zinc-300', icon: Search };
    return { label: '问答', cls: 'bg-[#FFF4E0] text-[#B25000]', icon: MessageCircle };
  };

  /** v4.9.97 机主令「浏览器视频那里可以点击观看」：伪播放器走表与字幕切句——
   *  hooks 全部顶层固定调用（下方 openSite/openVideo 详情分支提前 return 不影响顺序） */
  const vDurS = openVideo ? durSecOf(openVideo.video.dur) : 0;
  useEffect(() => {
    if (!vPlaying || !openVideo) return;
    const t = setInterval(() => {
      setVPos((p) => {
        const np = p + 0.2 / Math.max(12, vDurS);
        if (np >= 1) {
          setVPlaying(false);
          return 1;
        }
        return np;
      });
    }, 200);
    return () => clearInterval(t);
  }, [vPlaying, openVideo, vDurS]);
  /** 视频内容按句切（字幕逐句展开用） */
  const vSentences = useMemo(
    () =>
      vContent
        .split(/(?<=[。！？!?…；])|\n/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    [vContent],
  );

  /** 评论区（网站问答/TA帖 与 视频共用：网名首字母圆头像 + 短评） */
  const renderComments = (comments: PeekMomentComment[], keyPrefix: string) =>
    comments.length > 0 ? (
      <section className="mt-4" aria-label="评论区">
        <p className="mb-2 px-1 text-[13px] font-semibold tracking-wide text-muted-foreground">评论 {comments.length}</p>
        <ul className="flex flex-col gap-2">
          {comments.map((c, i) => (
            <li
              key={`${keyPrefix}-${i}`}
              className="flex gap-2.5 rounded-[12px] bg-white p-3 dark:bg-[#1C1C1E]"
            >
              <span
                aria-hidden="true"
                className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-black/[0.06] text-[13px] font-bold text-foreground/75 dark:bg-white/10 dark:text-zinc-300"
              >
                {(c.name || '网').slice(0, 1)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-medium text-muted-foreground">{c.name}</span>
                <span className="mt-0.5 block whitespace-pre-wrap break-words text-[14px] leading-relaxed text-foreground">{c.text}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    ) : null;

  // ---------------- 详情整页：网站（上=TA搜到的内容/帖子正文，下=别人的评论） ----------------
  if (openSite) {
    const s = openSite.site;
    const kindMeta = siteKindMeta(s);
    const KindIcon = kindMeta.icon;
    const visits = browserVisitsOf(s.title);
    const content = (s.content && s.content.trim()) || s.text;
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F2F2F7] text-foreground dark:bg-[#0D0D0F]">
        <header className="shrink-0 border-b border-black/[0.06] bg-white/85 pt-[54px] backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#1C1C1E]/90">
          <div className="flex items-center gap-2 px-4 py-2">
            <PeekNavBack
              label={openSite.from === 'favorites' ? '收藏' : '历史记录'}
              onClick={() => setOpenSite(null)}
            />
            <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-[#E9E9EB] px-3.5 dark:bg-[#2C2C2E]">
              <Lock className="h-3 w-3 shrink-0 text-muted-foreground" strokeWidth={2.5} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-[14px] text-muted-foreground">https://{s.domain}/…</span>
            </div>
          </div>
        </header>
        <main className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto w-full max-w-[520px] px-5 pb-8 pt-5">
            {/* v4.9.100 机主令「浏览器详细界面再美化」：大标题 + 类型/域名/时间胶囊行
                + 阅读卡（首段标签加色）+ 打开次数统计条 */}
            <h1 className="break-words text-[22px] font-bold leading-snug text-[#007AFF] dark:text-[#6FB1FF]">
              {s.title}
            </h1>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${kindMeta.cls}`}>
                <KindIcon className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                {kindMeta.label}
              </span>
              <span className="flex items-center gap-1 rounded-full bg-black/[0.045] px-2 py-0.5 text-[11px] font-medium text-muted-foreground dark:bg-white/10">
                <Globe className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                {s.domain}
              </span>
              <span className="flex items-center gap-1 rounded-full bg-black/[0.045] px-2 py-0.5 text-[11px] font-medium text-muted-foreground dark:bg-white/10">
                <HistoryIcon className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                {s.when || '最近'}看过
              </span>
            </div>
            {/* 上：TA 搜到的内容 / 问答的高赞回答 / TA 发的帖子正文 */}
            <div className="mt-3.5 rounded-[12px] bg-white p-4 dark:bg-[#1C1C1E]">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground/70">
                <span className="h-3.5 w-1 rounded-full bg-[#FF9F0A]" aria-hidden="true" />
                {s.kind === 'post' ? 'TA 发布的内容' : 'TA 在这页看到的内容'}
              </p>
              <p className="mt-2 whitespace-pre-wrap break-words text-[15.5px] leading-[1.85] text-foreground">
                {content || '这页的内容没有加载出来，点右上换一批再试试'}
              </p>
            </div>
            <div className="mt-3 flex items-center gap-2.5 rounded-[12px] bg-white px-4 py-3 dark:bg-[#1C1C1E]">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#FF9F0A]/12 text-[#FF9F0A]">
                <KindIcon className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 text-[13px] leading-snug text-muted-foreground">
                TA 一共打开过 {visits} 次{visits > 6 ? ' · 是 TA 收藏夹里的老页面' : ''}
              </span>
              <span className="shrink-0 rounded-full bg-black/[0.045] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground dark:bg-white/10">
                {visits} 次
              </span>
            </div>
            {/* 下：别人的评论（问答/TA 的帖子下面都有） */}
            {renderComments(s.comments ?? [], `sc-${openSite.from}`)}
          </div>
        </main>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  // ---------------- 详情整页：视频（v4.9.100 机主令「浏览器/视频详细界面再美化 +
  //     点击播放按钮后按钮消失、视频上面显示细描述文字」：封面升级（平台胶囊/时长角标/
  //     播放中字幕悬浮在画面上），点播放后中钮整体消失（点画面任意处暂停/继续）；
  //     描述文字像字幕一样随进度逐句浮在视频上方） ----------------
  if (openVideo) {
    const v = openVideo.video;
    const curIdx = vSentences.length > 0 ? Math.min(vSentences.length - 1, Math.floor(vPos * vSentences.length)) : -1;
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F2F2F7] text-foreground dark:bg-[#0D0D0F]">
        <PeekVideoAnimStyle />
        <header className="shrink-0 border-b border-black/[0.06] bg-white/85 pt-[54px] backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#1C1C1E]/90">
          <div className="flex items-center gap-2 px-4 py-2">
            <PeekNavBack
              label={openVideo.from === 'favorites' ? '收藏' : '历史记录'}
              onClick={() => setOpenVideo(null)}
            />
            <span className="min-w-0 flex-1 truncate text-[16px] font-semibold">TA 看过的视频</span>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${videoChipOf(v.platform)}`}>
              {v.platform}
            </span>
          </div>
        </header>
        <main className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto w-full max-w-[520px] px-5 pb-8 pt-4">
            {/* 视频画面（v4.9.100：封面升级——画面中部标题浮层 + 时长角标；
                播放中：字幕逐句浮在画面上方（描述要细：在干什么/情景/环境/表情/动作），
                中央播放钮整体消失，点画面任意处暂停/继续） */}
            <button
              type="button"
              aria-label={vPlaying ? '暂停' : vContent ? '播放，字幕随进度展开' : '内容还没出来'}
              data-testid="peek-br-video-stage"
              onClick={() => {
                if (!vContent) {
                  showToast('内容还在赶来的路上，稍等一下再播放');
                  return;
                }
                if (!vPlaying && vPos >= 1) setVPos(0);
                setVPlaying(!vPlaying);
              }}
              className="relative block aspect-video w-full overflow-hidden rounded-[12px] bg-black shadow-[0_10px_28px_rgba(0,0,0,0.20)]"
            >
              <div
                aria-hidden="true"
                className="absolute inset-0"
                style={{
                  background:
                    'radial-gradient(130% 95% at 18% 12%, rgba(132,146,168,0.38), transparent 55%), radial-gradient(110% 90% at 88% 88%, rgba(88,102,124,0.34), transparent 60%), #0E1116',
                }}
              />
              {/* 暗角：字幕可读性 */}
              <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[46%] bg-gradient-to-t from-black/65 via-black/25 to-transparent" />
              {v.nsfw ? (
                <span className="absolute left-2.5 top-2.5 z-10 rounded-md bg-[#FF3B30] px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-white">
                  18+
                </span>
              ) : null}
              {/* 时长角标（右下，播放中被进度条盖住前也常驻） */}
              <span className="absolute right-2.5 top-2.5 z-10 rounded-md bg-black/55 px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-white/90 backdrop-blur-sm">
                {v.dur || fmtVidClock(vDurS)}
              </span>
              {/* 画面中部标题浮层（未播放时显示；播放后让位给字幕） */}
              {!vPlaying && vPos === 0 ? (
                <span className="absolute inset-x-6 top-1/2 z-[5] -translate-y-[86px] text-center">
                  <span className="line-clamp-2 text-[15px] font-semibold leading-snug text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)]">
                    {v.title}
                  </span>
                  {v.caption ? (
                    <span className="mt-1 block truncate text-[11px] text-white/55">{v.caption}</span>
                  ) : null}
                </span>
              ) : null}
              {/* 播放中：均衡器竖条动画（左上角跳动——像真的在放） */}
              {vPlaying ? (
                <span className="absolute left-3 top-3 z-10 flex items-end gap-[3px]" aria-hidden="true" data-testid="peek-br-video-eq">
                  {[0, 1, 2, 3].map((k) => (
                    <span
                      key={k}
                      className="w-[3px] rounded-full bg-white/85"
                      style={{ height: 10, animation: `peq 0.9s ${k * 0.15}s ease-in-out infinite alternate` }}
                    />
                  ))}
                </span>
              ) : null}
              {/* v4.9.100 机主令「点击视频播放按钮应该消失」：只在没在播时显示中央大播放钮；
                  播放中整钮消失，画面任意处点一下即暂停 */}
              {!vPlaying ? (
                <span
                  className="absolute left-1/2 top-1/2 z-[6] flex h-[62px] w-[62px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/30 backdrop-blur-md transition active:scale-90"
                  data-testid="peek-br-video-play"
                >
                  <Play className="h-7 w-7 translate-x-[2px] fill-white text-white" aria-hidden="true" />
                </span>
              ) : (
                <span
                  className="absolute left-1/2 top-1/2 z-[6] flex h-[62px] w-[62px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 opacity-0 transition"
                  aria-hidden="true"
                />
              )}
              {/* v4.9.100 机主令「视频上面显示文字，描述要细」：当前句字幕悬浮在画面上方——
                  播放中随进度换句（在干什么/什么情景/周围环境/人物表情动作都写在句子里） */}
              {vPlaying && curIdx >= 0 && vSentences[curIdx] ? (
                <span
                  className="absolute inset-x-4 bottom-[52px] z-[7] block rounded-[10px] bg-black/40 px-3 py-2 text-center backdrop-blur-[3px]"
                  data-testid="peek-br-video-overlay-text"
                >
                  <span className="line-clamp-2 text-[13.5px] font-medium leading-snug text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
                    {vSentences[curIdx]}
                  </span>
                </span>
              ) : null}
              {/* 播放进度条（点播放后从 0 走到满；时长按 v.dur 缩放） */}
              <span className="absolute inset-x-3 bottom-2.5 z-10 block">
                <span className="block h-[3px] w-full overflow-hidden rounded-full bg-white/25">
                  <span className="block h-full rounded-full bg-[#0A84FF] transition-[width] duration-200" style={{ width: `${vPos * 100}%` }} data-testid="peek-br-video-progress" />
                </span>
                <span className="mt-1 flex justify-between text-[10px] font-medium tabular-nums text-white/90">
                  <span>{fmtVidClock(vPos * vDurS)}</span>
                  <span>{v.dur || fmtVidClock(vDurS)}</span>
                </span>
              </span>
            </button>
            {/* 标题 + 文案（视频下面那句话） + 平台/时长行（v4.9.100 美化：白卡包裹 + 胶囊行） */}
            <div className="mt-4 rounded-[12px] bg-white p-4 dark:bg-[#1C1C1E]">
              <h1 className="break-words text-[18px] font-bold leading-snug text-foreground">{v.title}</h1>
              {v.caption ? (
                <p className="mt-1.5 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-muted-foreground">
                  {v.caption}
                </p>
              ) : null}
              <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px] text-muted-foreground">
                <span className={`rounded-full px-2 py-0.5 font-medium ${videoChipOf(v.platform)}`}>{v.platform}</span>
                {v.dur ? <span className="rounded-full bg-black/[0.04] px-2 py-0.5 tabular-nums dark:bg-white/10">时长 {v.dur}</span> : null}
                <span className="flex items-center gap-1 rounded-full bg-black/[0.04] px-2 py-0.5 dark:bg-white/10">
                  <HistoryIcon className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                  {v.when || '最近'}看过
                </span>
              </div>
            </div>
            {/* 文字版内容（v4.9.97：点播放后像字幕一样逐句展开；v4.9.100 播放时
                当前句同步高亮——画面上悬浮的是同一句） */}
            <div className="mt-3 rounded-[12px] bg-white p-4 dark:bg-[#1C1C1E]">
              <p className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-muted-foreground/70">
                <Film className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                视频内容 · {vPlaying ? '正在播放' : vPos >= 1 ? '看完了' : '点上面 ▶ 边看边展开'}
              </p>
              {vLoading ? (
                <div className="mt-2 flex flex-col gap-2" aria-label="内容加载中">
                  {[0, 1, 2, 3].map((k) => (
                    <span key={k} className="block h-3.5 animate-pulse rounded-full bg-black/10 dark:bg-white/15" style={{ width: `${88 - k * 12}%` }} />
                  ))}
                  <p className="mt-1 text-[12px] text-muted-foreground">正在展开这个视频的内容…</p>
                </div>
              ) : vContent ? (
                <div className="mt-1.5">
                  <div className="space-y-1.5" data-testid="peek-br-video-lines">
                    {vSentences.slice(0, Math.max(2, Math.ceil(vPos * vSentences.length))).map((s, k) => (
                      <p
                        key={k}
                        className={`whitespace-pre-wrap break-words text-[15px] leading-[1.85] transition-colors ${
                          vPlaying && k === curIdx
                            ? 'rounded-[8px] bg-[#0A84FF]/[0.08] px-1.5 font-medium text-foreground dark:text-white'
                            : 'text-foreground/90'
                        }`}
                        style={{ animation: 'peekFadeIn 0.5s ease both' }}
                      >
                        {s}
                      </p>
                    ))}
                  </div>
                  {vPos < 1 && vSentences.length > 2 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setVPlaying(false);
                        setVPos(1);
                      }}
                      className="mt-2.5 rounded-full bg-black/[0.05] px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/80 transition active:scale-95 dark:bg-white/10 dark:text-zinc-200"
                    >
                      不播了，直接看全文
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="mt-2">
                  <p className="text-[14px] text-muted-foreground">这个视频的内容没加载出来。</p>
                  <button
                    type="button"
                    onClick={() => startVideo(v, openVideo.from)}
                    className="mt-2 rounded-full bg-foreground px-3.5 py-1.5 text-[12.5px] font-medium text-background transition active:scale-95"
                  >
                    再试一次
                  </button>
                </div>
              )}
            </div>
            {/* 评论区 */}
            {renderComments(vComments, `vc-${openVideo.from}`)}
          </div>
        </main>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  /** 网站行（历史/收藏共用：类型徽标 + 琥珀链接标题 + 域名 + 摘要；TA 的帖子带「TA 发表」标） */
  const renderSiteRow = (s: PeekBrowserSite, from: BrTab, key: string) => {
    const kindMeta = siteKindMeta(s);
    const KindIcon = kindMeta.icon;
    return (
      <li key={key} className="[&:not(:first-child)]:border-t [&:not(:first-child)]:border-black/[0.05] dark:[&:not(:first-child)]:border-white/[0.08]">
        <button
          type="button"
          onClick={() => {
            setSheetOpen(false);
            setOpenSite({ site: s, from });
          }}
          aria-label={`查看 ${s.title} 的浏览记录`}
          className="flex w-full items-center gap-3 px-4 py-3 text-left transition active:opacity-60 dark:bg-transparent"
        >
          <span
            aria-hidden="true"
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] ${kindMeta.cls}`}
          >
            <KindIcon className="h-4 w-4" strokeWidth={1.9} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 flex-1 truncate text-[15px] font-medium leading-snug text-[#007AFF] dark:text-[#6FB1FF]">
                {s.title}
              </span>
              {s.when ? <span className="shrink-0 text-[11px] text-muted-foreground">{s.when}</span> : null}
            </span>
            <span className="mt-0.5 flex items-center gap-1.5">
              <Globe className="h-3 w-3 shrink-0 text-muted-foreground/70" strokeWidth={2} aria-hidden="true" />
              <span className="min-w-0 truncate text-[11.5px] text-muted-foreground/80">{s.domain}</span>
              {(s.comments ?? []).length > 0 ? (
                <span className="shrink-0 rounded-full bg-black/[0.05] px-1.5 py-px text-[10px] text-muted-foreground dark:bg-white/10">
                  {(s.comments ?? []).length} 条评论
                </span>
              ) : null}
            </span>
            {s.text ? (
              <span className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted-foreground">{s.text}</span>
            ) : null}
          </span>
        </button>
      </li>
    );
  };

  /** 视频行（历史/收藏共用：播放色块缩略 + 标题 + 文案 + 平台胶囊 + 时长/when；18禁带红标） */
  const renderVideoRow = (v: PeekBrowserVideo, from: BrTab, key: string) => (
    <li key={key} className="[&:not(:first-child)]:border-t [&:not(:first-child)]:border-black/[0.05] dark:[&:not(:first-child)]:border-white/[0.08]">
      <button
        type="button"
        onClick={() => {
          setSheetOpen(false);
          clickVideo(v, from);
        }}
        aria-label={`用文字看 ${v.title} 的内容`}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition active:opacity-60 dark:bg-transparent"
      >
        <span
          aria-hidden="true"
          className="relative grid h-[46px] w-[72px] shrink-0 place-items-center overflow-hidden rounded-[10px] bg-[#101216] shadow-inner"
        >
          <span
            aria-hidden="true"
            className="absolute inset-0 opacity-70"
            style={{
              background:
                'radial-gradient(120% 100% at 25% 20%, rgba(130,142,160,0.4), transparent 60%), radial-gradient(90% 90% at 80% 90%, rgba(96,110,130,0.35), transparent 65%)',
            }}
          />
          <Play className="relative h-5 w-5 translate-x-[1px] fill-white/90 text-white/90" aria-hidden="true" />
          {v.nsfw ? (
            <span className="absolute left-1 top-1 rounded bg-[#FF3B30] px-1 py-px text-[8.5px] font-bold text-white">18+</span>
          ) : null}
          {v.dur ? (
            <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 py-px text-[9px] font-medium tabular-nums text-white">
              {v.dur}
            </span>
          ) : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium leading-snug text-foreground">
              {v.title}
            </span>
            {v.when ? <span className="shrink-0 text-[11px] text-muted-foreground">{v.when}</span> : null}
          </span>
          {v.caption ? (
            <span className="mt-0.5 line-clamp-1 text-[12px] leading-snug text-muted-foreground">{v.caption}</span>
          ) : null}
          <span className="mt-1 flex items-center gap-1.5">
            <span className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium ${videoChipOf(v.platform)}`}>
              {v.platform}
            </span>
            {(v.comments ?? []).length > 0 ? (
              <span className="shrink-0 rounded-full bg-black/[0.05] px-1.5 py-px text-[10px] text-muted-foreground dark:bg-white/10">
                {(v.comments ?? []).length} 条评论
              </span>
            ) : null}
          </span>
        </span>
      </button>
    </li>
  );

  /** 历史 / 收藏 tab 的列表主体：顶部「网站 / 视频」双分段 + 对应列表 + 骨架 / 空态 */
  const renderList = (which: 'history' | 'favorites') => {
    const sites = which === 'history' ? histSites : favSites;
    const videos = which === 'history' ? histVideos : favVideos;
    const label = which === 'history' ? '浏览历史' : '收藏夹';
    const listLoading = busy && sites.length === 0 && videos.length === 0;
    return (
      <div className="pb-2">
        {/* v4.9.90 机主令：历史/收藏顶部两个 tab——网站 / 视频（iOS 分段胶囊滑动小白丸） */}
        <div className="sticky top-0 z-10 flex justify-center bg-background/85 px-5 py-2 backdrop-blur-2xl">
          <div
            role="tablist"
            aria-label={`${label}分类`}
            className="flex w-full max-w-[300px] rounded-full bg-black/[0.055] p-[3px] dark:bg-white/[0.08]"
          >
            {([['sites', '网站'], ['videos', '视频']] as const).map(([key, tLabel]) => {
              const active = subTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSubTab(key)}
                  className="relative flex-1 rounded-full py-[6px] text-[13px] font-semibold leading-none"
                >
                  {active ? (
                    <motion.span
                      layoutId={`peek-browser-subtab-${which}`}
                      className="absolute inset-0 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.12)] dark:bg-white/20 dark:ring-1 dark:ring-white/15"
                      transition={{ type: 'spring', stiffness: 480, damping: 38 }}
                    />
                  ) : null}
                  <span className={`relative ${active ? 'text-black/85 dark:text-white' : 'text-black/40 dark:text-white/45'}`}>
                    {tLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        {subTab === 'sites' ? (
          listLoading ? (
            <div aria-label="正在生成内容" className="pt-3">
              <ul className="mx-5 mt-3 flex flex-col overflow-hidden rounded-[12px] bg-white dark:bg-[#1C1C1E]">
                {[0, 1, 2, 3].map((i) => (
                  <li
                    key={i}
                    className="[&:not(:first-child)]:border-t [&:not(:first-child)]:border-black/[0.05] dark:[&:not(:first-child)]:border-white/[0.08] flex items-center gap-3 px-4 py-3 dark:bg-transparent"
                  >
                    <span aria-hidden="true" className="h-8 w-8 shrink-0 animate-pulse rounded-[8px] bg-black/10 dark:bg-white/15" />
                    <span className="min-w-0 flex-1">
                      <span aria-hidden="true" className="block h-3.5 w-2/3 animate-pulse rounded-full bg-black/10 dark:bg-white/15" />
                      <span aria-hidden="true" className="mt-1.5 block h-3 w-full animate-pulse rounded-full bg-black/[0.07] dark:bg-white/10" />
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mx-5 mt-2 flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                正在翻 TA 的{label}…
              </p>
            </div>
          ) : sites.length === 0 ? (
            <div className="px-5 pt-4">
              <div className="flex flex-col items-center gap-3 rounded-[12px] bg-white px-6 py-8 text-center dark:bg-[#1C1C1E]">
                <Globe className="h-9 w-9 text-muted-foreground/60" strokeWidth={1.6} aria-hidden="true" />
                <p className="text-[15px] font-medium text-foreground/70">
                  {bootOk ? `还没翻到 TA 的${label}里的网站` : 'TA 的手机内容还没有生成成功'}
                </p>
                {bootOk ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={refresh}
                    className="rounded-full bg-[#007AFF]/10 px-4 py-2 text-[13px] font-medium text-[#007AFF] transition active:scale-95 disabled:opacity-50 dark:bg-[#0A84FF]/15 dark:text-[#6FB1FF]"
                  >
                    点刷新再试一次
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <ul className="mx-5 mt-3 flex flex-col overflow-hidden rounded-[12px] bg-white dark:bg-[#1C1C1E]">{sites.map((s, i) => renderSiteRow(s, which, `s-${i}`))}</ul>
          )
        ) : listLoading ? (
          <div aria-label="正在生成内容" className="pt-3">
            <ul className="mx-5 mt-3 flex flex-col overflow-hidden rounded-[12px] bg-white dark:bg-[#1C1C1E]">
              {[0, 1, 2].map((i) => (
                <li
                  key={i}
                  className="[&:not(:first-child)]:border-t [&:not(:first-child)]:border-black/[0.05] dark:[&:not(:first-child)]:border-white/[0.08] flex items-center gap-3 px-4 py-3 dark:bg-transparent"
                >
                  <span aria-hidden="true" className="h-[46px] w-[72px] shrink-0 animate-pulse rounded-[10px] bg-black/10 dark:bg-white/15" />
                  <span className="min-w-0 flex-1">
                    <span aria-hidden="true" className="block h-3.5 w-2/3 animate-pulse rounded-full bg-black/10 dark:bg-white/15" />
                    <span aria-hidden="true" className="mt-1.5 block h-3 w-1/2 animate-pulse rounded-full bg-black/[0.07] dark:bg-white/10" />
                  </span>
                </li>
              ))}
            </ul>
            <p className="mx-5 mt-2 flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
              正在翻 TA 的{label}…
            </p>
          </div>
        ) : videos.length === 0 ? (
          <div className="px-5 pt-4">
            <div className="flex flex-col items-center gap-3 rounded-[12px] bg-white px-6 py-8 text-center dark:bg-[#1C1C1E]">
              <Play className="h-9 w-9 text-muted-foreground/60" strokeWidth={1.6} aria-hidden="true" />
              <p className="text-[15px] font-medium text-foreground/70">
                {bootOk ? `还没翻到 TA 的${label}里的视频` : 'TA 的手机内容还没有生成成功'}
              </p>
              {bootOk ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={refresh}
                  className="rounded-full bg-[#007AFF]/10 px-4 py-2 text-[13px] font-medium text-[#007AFF] transition active:scale-95 disabled:opacity-50 dark:bg-[#0A84FF]/15 dark:text-[#6FB1FF]"
                >
                  点刷新再试一次
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <ul className="mx-5 mt-3 flex flex-col overflow-hidden rounded-[12px] bg-white dark:bg-[#1C1C1E]">{videos.map((v, i) => renderVideoRow(v, which, `v-${i}`))}</ul>
        )}
      </div>
    );
  };

  return (
    /* v4.9.86 机主令「浏览器和闹钟顶部和状态栏那里颜色不统一」根修：根不再叠 54px 顶垫；
     * v4.9.103 机主令「浏览器删除重建」：顶部地址栏/引擎分段整体退役——iOS Safari 同构：
     * 无顶栏，起始页直接铺满，返回键透明浮行，地址胶囊沉到底部工具栏（Safari 15+ 同款） */
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#F2F2F7] text-foreground dark:bg-[#0D0D0F]">
      {/* 透明顶行（只承载返回键，无白色顶栏带） */}
      <div className="flex shrink-0 items-center px-4 pb-0.5 pt-[54px]">
        <BackToHome className="static! shrink-0" onClick={ctx.onBack} />
      </div>

      {/* 内容区（起始页直接铺满） */}
      <main className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[132px]">
        <div className="flex flex-col items-center px-5 pb-8 pt-3">
            {/* v4.9.97 机主令「网站生成再美化一下」：首页重做成真 Safari 起始页（机主参考图）——
                个人收藏九宫格 + 隐私报告 + 阅读列表 + 历史收藏入口，罗盘大标题退役 */}
            {/* ===== 个人收藏（图标宫格：品牌色图标 + 名字；按 TA 的联系人 id 稳定洗牌——每个 TA 收藏夹不同） ===== */}
            <motion.section
              aria-label="个人收藏"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: [0.32, 0.72, 0, 1] }}
              className="w-full max-w-[420px]"
            >
              <div className="mb-2.5 flex items-end justify-between px-1">
                <p className="text-[13px] font-semibold tracking-wide text-foreground/85 dark:text-zinc-200">个人收藏</p>
                <button
                  type="button"
                  onClick={() => showToast('TA 收藏的都在收藏夹里')}
                  className="text-[11.5px] font-medium text-[#007AFF] transition active:opacity-60 dark:text-[#6FB1FF]"
                >
                  查看全部
                </button>
              </div>
              <div className="grid grid-cols-4 gap-x-3 gap-y-4 rounded-[12px] bg-white px-4 py-4 dark:bg-[#1C1C1E]" data-testid="peek-br-favorites-grid">
                {favTiles.map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.name}
                      type="button"
                      onClick={() => showToast('TA 的浏览记录只能看，不能逛')}
                      className="flex flex-col items-center gap-1.5 transition-transform active:scale-95"
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-[52px] w-[52px] items-center justify-center rounded-[12px] shadow-[0_4px_12px_-6px_rgba(0,0,0,0.22)] ring-1 ring-black/[0.06] dark:ring-white/[0.1]"
                        style={{ backgroundColor: t.bg }}
                      >
                        <Icon className="h-[23px] w-[23px]" style={{ color: t.fg }} strokeWidth={1.9} aria-hidden="true" />
                      </span>
                      <span className="max-w-full truncate text-[10.5px] font-medium text-foreground/85 dark:text-zinc-300">{t.name}</span>
                    </button>
                  );
                })}
              </div>
            </motion.section>

            {/* ===== 隐私报告（机主参考图同款：盾牌 + 拦截跟踪器条数） ===== */}
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.06, duration: 0.4, ease: [0.32, 0.72, 0, 1] }}
              onClick={() => showToast('TA 的 Safari 自动拦截跟踪器，不用你操心')}
              className="mt-3.5 flex w-full max-w-[420px] items-center gap-3 rounded-[12px] bg-white px-4 py-3 text-left transition active:scale-[0.98] dark:bg-[#1C1C1E]"
              data-testid="peek-br-privacy"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#007AFF]/[0.10] text-[#007AFF] dark:bg-[#6FB1FF]/15 dark:text-[#6FB1FF]">
                <ShieldCheck className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-semibold leading-tight text-foreground">隐私报告</span>
                <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">
                  过去 7 天里，Safari 阻止了 {privacyCount} 个跟踪器读取你的数据
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" strokeWidth={2.2} aria-hidden="true" />
            </motion.button>

            {/* ===== 阅读列表（TA 最近浏览过的页面，点开直接看详情） ===== */}
            <motion.section
              aria-label="阅读列表"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1, duration: 0.4, ease: [0.32, 0.72, 0, 1] }}
              className="mt-3.5 w-full max-w-[420px]"
            >
              <p className="mb-2.5 px-1 text-[13px] font-semibold tracking-wide text-foreground/85 dark:text-zinc-200">阅读列表</p>
              <div className="flex flex-col gap-1.5">
                {readingList.length > 0 ? (
                  readingList.map((s, i) => (
                    <button
                      key={`rd-${i}`}
                      type="button"
                      onClick={() => {
                        setSheetOpen(false);
                        setOpenSite({ site: s, from: 'history' });
                      }}
                      aria-label={`查看 ${s.title} 的浏览记录`}
                      className="flex items-center gap-3 rounded-[12px] bg-white px-4 py-3 text-left transition active:scale-[0.98] dark:bg-[#1C1C1E]"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-[#007AFF]/[0.10] text-[#007AFF] dark:bg-[#6FB1FF]/15 dark:text-[#6FB1FF]">
                        <BookText className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-medium leading-snug text-foreground">{s.title}</span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{s.domain} · {s.when || '最近'}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  ))
                ) : (
                  <p className="rounded-[12px] bg-white px-4 py-3 text-[12px] text-muted-foreground shadow-[0_1px_3px_rgba(0,0,0,0.06)] dark:bg-[#1C1C1E]">
                    {bootOk ? 'TA 最近还没存下想读的页面——去历史记录翻翻' : 'TA 的手机内容还没有生成成功'}
                  </p>
                )}
              </div>
            </motion.section>

            {/* v4.9.103 机主令「浏览器删除重建」：历史/收藏入口投进底部书签面板（Safari 同构）
                ——起始页尾部只留引擎脚注（原顶部引擎分段的记忆点收进一行小字） */}
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.16, duration: 0.4, ease: [0.32, 0.72, 0, 1] }}
              onClick={() => showToast('TA 的默认搜索引擎改不了')}
              className="mt-3 flex items-center gap-1.5 rounded-full bg-black/[0.04] px-3 py-1.5 text-[11px] font-medium text-muted-foreground transition active:scale-95 dark:bg-white/10"
              data-testid="peek-br-engine"
            >
              <Search className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
              TA 的默认搜索引擎 · {engine}
            </motion.button>
          </div>
      </main>

      {/* 18禁年龄确认弹窗（v4.9.90 机主令「打开要一个弹窗提示提醒」；每次打开都过这一关） */}
      {ageGate ? (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/55 px-8 backdrop-blur-sm"
          role="alertdialog"
          aria-modal="true"
          aria-label="成人内容提示"
        >
          <motion.div
            initial={{ scale: 0.92, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className="w-full max-w-[320px] rounded-[20px] bg-white p-5 text-center shadow-2xl dark:bg-[#1C1C1E]"
          >
            <span
              aria-hidden="true"
              className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#FF3B30]/10 text-[#FF3B30]"
            >
              <AlertTriangle className="h-6 w-6" strokeWidth={2.1} />
            </span>
            <h3 className="mt-3 text-[17px] font-bold text-foreground">成人内容（18+）</h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
              要打开的视频为成人向虚构创作内容，仅限年满 18 周岁的成年人查看；内容纯属虚构，登场角色均为成年人。
            </p>
            <div className="mt-4 flex gap-2.5">
              <button
                type="button"
                onClick={() => setAgeGate(null)}
                className="flex-1 rounded-[12px] bg-black/[0.05] py-2.5 text-[14.5px] font-medium text-foreground transition active:scale-95 dark:bg-white/[0.08]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const g = ageGate;
                  setAgeGate(null);
                  if (g) startVideo(g.video, g.from);
                }}
                className="flex-1 rounded-[12px] bg-[#FF3B30] py-2.5 text-[14.5px] font-medium text-white shadow-sm transition active:scale-95"
              >
                我已满 18 岁，继续
              </button>
            </div>
          </motion.div>
        </div>
      ) : null}

      {/* Safari 底部工具栏（v4.9.103 机主令「浏览器删除重建」：iOS Safari 15+ 同构——
          左换一批 / 中地址胶囊 / 右书签面板 + 标签页；地址胶囊沉底，起始页铺满无顶栏） */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center pb-[max(10px,env(safe-area-inset-bottom))]">
        <div
          data-testid="peek-br-bar"
          className="pointer-events-auto mx-3 flex h-[54px] w-[calc(100%-24px)] max-w-[508px] items-center gap-2 rounded-[24px] border border-black/[0.06] bg-white/92 px-2.5 shadow-[0_10px_34px_rgba(0,0,0,0.14)] backdrop-blur-2xl dark:border-white/10 dark:bg-[#1C1C1E]/92"
        >
          {/* 左：换一批（Safari 刷新钮位） */}
          <button
            type="button"
            aria-label="换一批 TA 的浏览内容"
            disabled={busy}
            onClick={refresh}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-foreground/80 transition active:scale-90 disabled:opacity-40"
          >
            <RefreshCw className={`h-[18px] w-[18px] ${busy ? 'animate-spin' : ''}`} strokeWidth={2.3} aria-hidden="true" />
          </button>
          {/* 中：地址胶囊（Safari 底栏同款；只能看不能逛） */}
          <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-[#E9E9EB] px-3.5 dark:bg-[#2C2C2E]">
            <button
              type="button"
              aria-label="地址栏（只能看 TA 的浏览记录）"
              onClick={() => showToast('TA 的浏览记录只能看，不能逛')}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
              <Lock className="h-3 w-3 shrink-0 text-muted-foreground" strokeWidth={2.5} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-[14px] text-muted-foreground" data-testid="peek-br-url">起始页</span>
            </button>
          </div>
          {/* 右：书签面板（历史/收藏/阅读列表底部 Sheet） */}
          <button
            type="button"
            aria-label="书签与历史"
            data-testid="peek-br-book"
            onClick={() => setSheetOpen(true)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-foreground/85 transition active:scale-90"
          >
            <BookOpen className="h-[19px] w-[19px]" strokeWidth={2} aria-hidden="true" />
          </button>
          {/* 右：标签页（Safari 双层方块角标） */}
          <button
            type="button"
            aria-label="标签页"
            onClick={() => showToast('TA 的 Safari 就开着这一个标签页')}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-90"
          >
            <span className="relative flex h-[19px] w-[21px] items-center justify-center rounded-[5px] border-[1.7px] border-foreground/80 text-[10px] font-semibold tabular-nums text-foreground/80" aria-hidden="true">
              1
            </span>
          </button>
        </div>
      </div>

      {/* 书签 / 历史 / 阅读列表底部 Sheet（iOS Safari 书签面板同款三分段；
          点外部收起；行点击 = 打开详情并合上面板） */}
      {sheetOpen ? (
        <div
          className="absolute inset-0 z-40"
          data-testid="peek-br-sheet-scrim"
          onClick={() => setSheetOpen(false)}
        >
          <div className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" />
          <div
            role="dialog"
            aria-label="书签与历史"
            data-testid="peek-br-sheet"
            className="absolute inset-x-0 bottom-0 z-50 flex max-h-[78%] flex-col overflow-hidden rounded-t-[20px] bg-[#F2F2F7] shadow-[0_-14px_44px_rgba(0,0,0,0.20)] dark:bg-[#1C1C1E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mt-2 h-[5px] w-9 shrink-0 rounded-full bg-black/15 dark:bg-white/20" aria-hidden="true" />
            <div className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-1.5">
              <div role="tablist" aria-label="书签与历史" className="flex min-w-0 flex-1 justify-center">
                <div className="flex rounded-full bg-black/[0.055] p-[3px] dark:bg-white/[0.08]">
                  {([
                    ['bookmarks', '书签'],
                    ['history', '历史记录'],
                    ['reading', '阅读列表'],
                  ] as const).map(([key, segLabel]) => {
                    const active = sheetTab === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSheetTab(key)}
                        data-testid={`peek-br-sheet-tab-${key}`}
                        className="relative rounded-full px-3.5 py-[6px] text-[13px] font-semibold leading-none"
                      >
                        {active ? (
                          <motion.span
                            layoutId="peek-br-sheet-seg"
                            className="absolute inset-0 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.12)] dark:bg-white/20 dark:ring-1 dark:ring-white/15"
                            transition={{ type: 'spring', stiffness: 480, damping: 38 }}
                          />
                        ) : null}
                        <span className={`relative ${active ? 'text-black/85 dark:text-white' : 'text-black/40 dark:text-white/45'}`}>{segLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <button
                type="button"
                aria-label="完成"
                data-testid="peek-br-sheet-done"
                onClick={() => setSheetOpen(false)}
                className="shrink-0 rounded-full px-2 py-1 text-[14.5px] font-semibold text-[#007AFF] transition active:opacity-60 dark:text-[#6FB1FF]"
              >
                完成
              </button>
            </div>
            <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6">
              {sheetTab === 'bookmarks' ? (
                renderList('favorites')
              ) : sheetTab === 'history' ? (
                renderList('history')
              ) : (
                <div className="flex flex-col gap-1.5 px-5 pt-1">
                  {readingList.length > 0 ? (
                    readingList.map((s, i) => (
                      <button
                        key={`srd-${i}`}
                        type="button"
                        onClick={() => {
                          setSheetOpen(false);
                          setOpenSite({ site: s, from: 'history' });
                        }}
                        aria-label={`查看 ${s.title} 的浏览记录`}
                        className="flex items-center gap-3 rounded-[12px] bg-white px-4 py-3 text-left transition active:scale-[0.98] dark:bg-[#1C1C1E]"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-[#007AFF]/[0.10] text-[#007AFF] dark:bg-[#6FB1FF]/15 dark:text-[#6FB1FF]">
                          <BookText className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] font-medium leading-snug text-foreground">{s.title}</span>
                          <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{s.domain} · {s.when || '最近'}</span>
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    ))
                  ) : (
                    <p className="rounded-[12px] bg-white px-4 py-3 text-[12px] text-muted-foreground dark:bg-[#1C1C1E]">
                      {bootOk ? 'TA 的阅读列表还是空的——去历史记录翻翻' : 'TA 的手机内容还没有生成成功'}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}


// ============================================================================
// 阅读（机主阅读 App 书架 Tab 同款：海洋蓝主题 + 光斑 + 书卡网格 + 胶囊 TabBar）
// ============================================================================

/** 机主阅读 App 的默认主题（逐字段照抄 reading/shared.tsx 的 APP_THEMES.ocean） */
const RD_THEME = {
  accent: '#2274F0',
  accentSoft: 'rgba(34,116,240,0.12)',
  gradFrom: '#7EC3FF',
  gradTo: '#2274F0',
  pageBg: '#F2F5FA',
  cardBg: 'rgba(255,255,255,0.58)',
  cardRing: 'rgba(34,116,240,0.10)',
  barBg: 'rgba(255,255,255,0.62)',
  textMain: '#1A1D26',
  textSub: '#8A909C',
} as const;

/** v4.9.86 机主令「阅读APP书的封面变成灰白色简约，显示名字」：
 *  灰白渐变书封池（按书名 hash 稳定取一）——去暖色渐变、去内嵌白底面板，
 *  封面直接灰白渐变 + 居中深灰书名 + 顶部小书脊线，简约素净 */
const GRAY_COVERS = [
  'linear-gradient(160deg,#ececef 0%,#d4d4db 100%)',
  'linear-gradient(160deg,#e6e6eb 0%,#ccccd4 100%)',
  'linear-gradient(160deg,#f0f0f3 0%,#dadad1 100%)',
  'linear-gradient(160deg,#e3e3e9 0%,#c6c6cf 100%)',
  'linear-gradient(160deg,#eeeef1 0%,#d9d9e0 100%)',
] as const;

/** 灰白简约书封（全阅读 App 统一）：灰白渐变底 + 居中深灰书名 + 顶部书脊细线；
 *  children 可叠进度角标等浮层 */
function GrayBookCover({
  title, className = '', coverClass = '', children, big = false,
}: { title: string; className?: string; coverClass?: string; children?: ReactNode; big?: boolean }) {
  return (
    <div
      className={`relative overflow-hidden rounded-xl shadow-[0_6px_18px_rgba(0,0,0,0.12)] ring-1 ring-black/5 dark:ring-white/10 ${className}`}
      style={{ background: GRAY_COVERS[hashOf(title, 23) % GRAY_COVERS.length] }}
    >
      {/* 顶部书脊细线 */}
      <span aria-hidden="true" className="absolute inset-x-4 top-[9px] h-px bg-black/15" />
      <span aria-hidden="true" className="absolute inset-y-4 left-[9px] w-px bg-black/10" />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-2.5 text-center">
        <span
          className={`${big ? 'line-clamp-3 text-[13px]' : 'line-clamp-4 text-[10.5px]'} w-full break-words font-bold leading-snug text-[#4b4f58] dark:text-[#c9cdd6] ${coverClass}`}
        >
          {title}
        </span>
      </div>
      {children}
    </div>
  );
}

/** 书籍进度造数（书名 hash → 总页数/百分比/当前页/读到第几章；书架角标与详情页共用同一口径） */
function bookProgressOf(title: string): { total: number; pct: number; cur: number; chapter: number } {
  const h = hashOf(title, 23);
  const total = 96 + (h % 860);
  const pct = 6 + ((h >>> 3) % 88);
  return {
    total,
    pct,
    cur: Math.max(1, Math.round((total * pct) / 100)),
    chapter: 1 + ((h >>> 6) % 14),
  };
}

type RdTab = 'home' | 'shelf' | 'history' | 'me';

// ---------------- v4.9.83 机主令「阅读APP为什么进入其他界面没有反应」根修 ----------------
// 首页/历史/我 三个 tab 全部接上机主同款内容（数据 = TA 的书架卡片 + 书名 hash 造数）。

/** 紧凑书封（首页横滑 / 历史行 / 搜索结果行共用：灰色简约书封 + 书名（v4.9.85 机主令）） */
function RdCoverImg({ title, w, h, fontSize }: { title: string; w: number; h: number; fontSize?: number }) {
  return (
    <div
      className="relative flex shrink-0 flex-col items-center justify-center gap-1.5 overflow-hidden rounded-lg p-1.5 text-center shadow-[0_6px_16px_rgba(0,0,0,0.14)] ring-1 ring-black/5"
      style={{ width: w, height: h, background: 'linear-gradient(165deg,#e8e8ec 0%,#c9c9d1 100%)' }}
    >
      <BookOpen className="h-4 w-4 shrink-0" style={{ color: '#6b6b76' }} strokeWidth={2.2} aria-hidden="true" />
      <span
        className="line-clamp-3 w-full break-words font-bold leading-tight"
        style={{ color: '#3c3c43', fontSize: fontSize ?? 9.5 }}
      >
        {title}
      </span>
    </div>
  );
}

/** 首页（机主 HomeTab 同款：搜索胶囊 + 分类胶囊行 + 继续阅读卡 + 横滑推荐 + 分类精选宫格） */
function PeekRdHomeTab({
  cards, onOpen, onToast, onBackHome, onGoShelf,
}: {
  cards: PeekAppCard[];
  onOpen: (i: number) => void;
  onToast: (m: string) => void;
  onBackHome: () => void;
  onGoShelf: () => void;
}) {
  const t = RD_THEME;
  const glass = { background: t.cardBg, boxShadow: 'inset 0 0 0 1px ' + t.cardRing } as const;
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('热门');

  /** 继续阅读：进度最高那本（hash 稳定） */
  const reading = useMemo(() => {
    if (cards.length === 0) return null;
    let best = 0;
    let bestPct = -1;
    cards.forEach((c, i) => {
      const p = bookProgressOf(c.title).pct;
      if (p > bestPct) {
        bestPct = p;
        best = i;
      }
    });
    return { c: cards[best], i: best, p: bookProgressOf(cards[best].title) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards]);

  /** 分类：tag 去重（没有 tag 就只有热门） */
  const cats = useMemo(() => {
    const set = new Set<string>(['热门']);
    cards.forEach((c) => {
      if (c.tag) set.add(c.tag);
    });
    return [...set].slice(0, 6);
  }, [cards]);

  const q = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!q) return [];
    return cards
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.title.toLowerCase().includes(q) || (c.tag || '').toLowerCase().includes(q));
  }, [cards, q]);

  const catFiltered = useMemo(() => {
    if (cat === '热门') return cards.map((c, i) => ({ c, i }));
    const hit = cards.map((c, i) => ({ c, i })).filter(({ c }) => (c.tag || '') === cat);
    return hit.length > 0 ? hit : cards.map((c, i) => ({ c, i }));
  }, [cards, cat]);

  if (cards.length === 0) {
    return (
      <div className="mt-24 flex flex-col items-center gap-4">
        <div className="flex h-20 w-20 items-center justify-center rounded-full" style={{ background: t.accentSoft, color: t.accent }}>
          <House className="h-9 w-9" strokeWidth={2} aria-hidden="true" />
        </div>
        <p className="text-[15px]" style={{ color: t.textSub }}>AI 还没翻到 TA 的书</p>
        <button
          type="button"
          onClick={onGoShelf}
          className="rounded-full px-6 py-2.5 text-[14px] font-semibold text-white transition active:scale-95"
          style={{ background: `linear-gradient(135deg, ${t.gradFrom}, ${t.gradTo})`, boxShadow: `0 6px 20px ${t.accent}55` }}
        >
          去书架点刷新试试
        </button>
      </div>
    );
  }

  return (
    <>
      {/* 顶行：返回 + 搜索胶囊（实时过滤 TA 的书） */}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          aria-label="返回 TA 的主屏"
          onClick={onBackHome}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full backdrop-blur-xl transition active:scale-90"
          style={{ ...glass, color: t.textMain }}
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
        </button>
        <div
          className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full px-4 backdrop-blur-xl"
          style={{ ...glass }}
        >
          <Search className="h-[17px] w-[17px] shrink-0" style={{ color: t.textSub }} strokeWidth={2.2} aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜 TA 读过的书名、分类…"
            aria-label="搜索 TA 的书"
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[#b3b8c4]"
            style={{ color: t.textMain }}
          />
          {query ? (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setQuery('')}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition active:scale-90"
              style={{ color: t.textSub }}
            >
              <XCircle className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {q ? (
        /* 搜索结果（行样式：封面 + 书名 + tag + when） */
        results.length === 0 ? (
          <div className="mt-16 text-center text-[14px]" style={{ color: t.textSub }}>
            TA 的书架里没搜到「{query.trim()}」
          </div>
        ) : (
          <div className="mt-3 flex flex-col gap-2">
            {results.map(({ c, i }) => (
              <button
                key={`${i}-${c.title}`}
                type="button"
                onClick={() => onOpen(i)}
                aria-label={`查看 ${c.title}`}
                className="flex items-center gap-3 rounded-2xl p-2.5 text-left transition active:scale-[0.98]"
                style={{ ...glass }}
              >
                <RdCoverImg title={c.title} w={52} h={70} fontSize={10} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold" style={{ color: t.textMain }}>{c.title}</span>
                  <span className="mt-0.5 block truncate text-[12px]" style={{ color: t.textSub }}>
                    {c.tag || 'TA 的书'} · {c.when || '最近在读'}
                  </span>
                  {c.text ? (
                    <span className="mt-1 line-clamp-2 block text-[11.5px] leading-snug" style={{ color: t.textSub }}>{c.text}</span>
                  ) : null}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0" style={{ color: t.textSub }} strokeWidth={2.2} aria-hidden="true" />
              </button>
            ))}
          </div>
        )
      ) : (
        <>
          {/* 分类胶囊行：排行榜金胶囊 + 分类（选中渐变实心） */}
          <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 no-scrollbar">
            <button
              type="button"
              onClick={() => onToast('TA 翻的榜单就是 TA 书架里这几本')}
              className="flex h-8 shrink-0 items-center gap-1 rounded-full px-4 text-[13px] font-semibold backdrop-blur-xl transition active:scale-95"
              style={{ background: 'rgba(224,161,58,0.14)', color: '#E0A13A', boxShadow: 'inset 0 0 0 1px rgba(224,161,58,0.35)' }}
            >
              <Trophy className="h-3.5 w-3.5" aria-hidden="true" /> 排行榜
            </button>
            {cats.map((name) => {
              const active = cat === name;
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => setCat(name)}
                  aria-pressed={active}
                  className={`h-8 shrink-0 whitespace-nowrap rounded-full px-4 text-[13px] transition active:scale-95 ${
                    name === '热门' ? 'font-semibold' : 'font-medium'
                  }`}
                  style={
                    active
                      ? { background: `linear-gradient(135deg, ${t.gradFrom}, ${t.gradTo})`, color: '#fff', boxShadow: `0 4px 14px ${t.accent}44` }
                      : { ...glass, color: t.accent }
                  }
                >
                  {name === '热门' ? (
                    <span className="flex items-center gap-1">
                      <Flame className="h-3.5 w-3.5" aria-hidden="true" /> 热门
                    </span>
                  ) : (
                    name
                  )}
                </button>
              );
            })}
          </div>

          {/* 继续阅读卡（机主同款：Clock3 圆标 + 书名 + 进度 + ChevronRight） */}
          {reading ? (
            <button
              type="button"
              onClick={() => onOpen(reading.i)}
              aria-label={`继续阅读 ${reading.c.title}`}
              className="mt-3 flex w-full items-center gap-3 rounded-3xl p-3.5 text-left transition active:scale-[0.98]"
              style={{ ...glass }}
            >
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                style={{ background: t.accentSoft, color: t.accent }}
              >
                <Clock3 className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-medium" style={{ color: t.textSub }}>继续阅读</span>
                <span className="block truncate text-[15px] font-semibold" style={{ color: t.textMain }}>{reading.c.title}</span>
                <span className="mt-1 block text-[11px]" style={{ color: t.textSub }}>
                  已读 {reading.p.cur}/{reading.p.total} 页 · 读到第 {reading.p.chapter} 章
                </span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0" style={{ color: t.textSub }} strokeWidth={2.2} aria-hidden="true" />
            </button>
          ) : null}

          {/* 根据书架推荐（横滑封面；点开详情） */}
          <p className="px-1 pb-2 pt-5 text-[15px] font-bold" style={{ color: t.textMain }}>根据书架推荐</p>
          <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 no-scrollbar">
            {cards.map((c, i) => (
              <button
                key={`rec-${i}-${c.title}`}
                type="button"
                onClick={() => onOpen(i)}
                aria-label={`查看 ${c.title}`}
                className="w-[86px] shrink-0 text-left transition active:scale-95"
              >
                <GrayBookCover title={c.title} className="aspect-[3/4.2] w-full" />
                <p className="mt-1.5 truncate text-[12px] font-semibold" style={{ color: t.textMain }}>{c.title}</p>
                <p className="truncate text-[10.5px]" style={{ color: t.textSub }}>{c.tag || c.when || 'TA 的书'}</p>
              </button>
            ))}
          </div>

          {/* {cat}精选（3 列宫格 = 全部书按分类过滤） */}
          <p className="px-1 pb-2 pt-5 text-[15px] font-bold" style={{ color: t.textMain }}>{cat}精选</p>
          <div className="grid grid-cols-3 gap-x-3 gap-y-4">
            {catFiltered.map(({ c, i }) => {
              const h = hashOf(c.title, 23);
              const total = 96 + (h % 860);
              const pct = 6 + ((h >>> 3) % 88);
              return (
                <button
                  key={`grid-${i}-${c.title}`}
                  type="button"
                  onClick={() => onOpen(i)}
                  aria-label={`查看 ${c.title}`}
                  className="w-full text-left transition active:scale-95"
                >
                  <GrayBookCover title={c.title} className="aspect-[3/4.2] w-full">
                    <span
                      className="absolute left-1 top-1 z-10 rounded-full px-1.5 py-0.5 text-[9px] font-semibold text-white backdrop-blur-md"
                      style={{ background: 'rgba(0,0,0,0.38)' }}
                    >
                      {Math.max(1, Math.round((total * pct) / 100))}/{total}
                    </span>
                  </GrayBookCover>
                  <p className="mt-1.5 truncate text-[13px] font-semibold" style={{ color: t.textMain }}>{c.title}</p>
                  <p className="truncate text-[11px]" style={{ color: t.textSub }}>{c.when || c.tag || 'TA 的书'}</p>
                </button>
              );
            })}
          </div>
          {/* v4.9.89 机主令：AI 生成提示删除 */}
        </>
      )}
    </>
  );
}

/** 历史（机主 HistoryTab 同款：30px 大标题 + 玻璃行卡：封面 + 在架徽 + 进度条 + 读到第几章） */
function PeekRdHistoryTab({
  cards, onOpen, onToast, onGoShelf,
}: {
  cards: PeekAppCard[];
  onOpen: (i: number) => void;
  onToast: (m: string) => void;
  onGoShelf: () => void;
}) {
  const t = RD_THEME;
  const glass = { background: t.cardBg, boxShadow: 'inset 0 0 0 1px ' + t.cardRing } as const;
  const rows = useMemo(
    () =>
      cards
        .map((c, i) => ({ c, i, p: bookProgressOf(c.title) }))
        .sort((a, b) => b.p.pct - a.p.pct),
    [cards],
  );

  if (cards.length === 0) {
    return (
      <div className="mt-24 flex flex-col items-center gap-4">
        <div className="flex h-20 w-20 items-center justify-center rounded-full" style={{ background: t.accentSoft, color: t.accent }}>
          <HistoryIcon className="h-9 w-9" strokeWidth={2} aria-hidden="true" />
        </div>
        <p className="text-[15px]" style={{ color: t.textSub }}>TA 还没有阅读记录</p>
        <button
          type="button"
          onClick={onGoShelf}
          className="rounded-full px-6 py-2.5 text-[14px] font-semibold text-white transition active:scale-95"
          style={{ background: `linear-gradient(135deg, ${t.gradFrom}, ${t.gradTo})`, boxShadow: `0 6px 20px ${t.accent}55` }}
        >
          去书架生成 TA 的书
        </button>
      </div>
    );
  }

  return (
    <>
      {/* 标题行（30px 大标题 + 右侧多选玻璃圆钮） */}
      <div className="flex items-end justify-between">
        <h1 className="text-[30px] font-bold leading-tight">历史</h1>
        <div className="flex gap-2.5">
          <button
            type="button"
            aria-label="多选"
            onClick={() => onToast('TA 的阅读记录就这些，不挑了')}
            className="flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-xl transition active:scale-90"
            style={{ ...glass, color: t.textMain }}
          >
            <ListChecks className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="清空历史"
            onClick={() => onToast('TA 的阅读记录可删不了')}
            className="flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-xl transition active:scale-90"
            style={{ ...glass, color: t.textMain }}
          >
            <Trash2 className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 行卡列表 */}
      <div className="mt-3 flex flex-col gap-2.5">
        {rows.map(({ c, i, p }) => (
          <button
            key={`his-${i}-${c.title}`}
            type="button"
            onClick={() => onOpen(i)}
            aria-label={`查看 ${c.title}`}
            className="flex w-full items-center gap-3 rounded-3xl p-3 text-left backdrop-blur-xl transition active:scale-[0.98]"
            style={{ ...glass }}
          >
            <RdCoverImg title={c.title} w={56} h={76} fontSize={10} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[15px] font-bold" style={{ color: t.textMain }}>{c.title}</span>
                <span
                  className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold"
                  style={{ background: t.accentSoft, color: t.accent }}
                >
                  在架
                </span>
              </span>
              <span className="mt-0.5 block truncate text-[12px]" style={{ color: t.textSub }}>
                {c.tag || 'TA 的书'} · {c.when || '最近在读'}
              </span>
              {/* 进度条 */}
              <span className="mt-2 block h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'rgba(24,42,72,0.10)' }}>
                <span
                  className="block h-full rounded-full"
                  style={{ width: `${p.pct}%`, background: `linear-gradient(135deg, ${t.gradFrom}, ${t.gradTo})` }}
                />
              </span>
              <span className="mt-1.5 block truncate text-[11px]" style={{ color: t.textSub }}>
                读到第 {p.chapter} 章 · 已读 {p.cur}/{p.total} 页 · {c.text ? c.text.slice(0, 18) : 'TA 还没写感想'}
              </span>
            </span>
          </button>
        ))}
      </div>
      {/* v4.9.89 机主令：AI 生成提示删除 */}
    </>
  );
}

/** 我（机主 MeTab 同款：资料头卡 + 三格统计 + 分组设置卡，每行可点） */
function PeekRdMeTab({
  ctx, cards, onToast, onGoHistory,
}: {
  ctx: PeekPageCtx;
  cards: PeekAppCard[];
  onToast: (m: string) => void;
  onGoHistory: () => void;
}) {
  const t = RD_THEME;
  const glass = { background: t.cardBg, boxShadow: 'inset 0 0 0 1px ' + t.cardRing } as const;
  const taAvatar = useTaAvatar(ctx.contact);
  const totalChapters = useMemo(() => cards.reduce((s, c) => s + bookProgressOf(c.title).chapter, 0), [cards]);
  const readHours = 8 + (hashOf(`${ctx.contact.id}-read`, 31) % 220);

  /** 设置行（机主 Item 同款：46px 彩底图标 + 标题 + 描述 + ChevronRight + 分隔线） */
  const Item = ({
    icon, bg, title, desc, onClick,
  }: {
    icon: LucideIcon;
    bg: string;
    title: string;
    desc: string;
    onClick: () => void;
  }) => {
    const Ico = icon;
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={title}
        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition active:opacity-70"
      >
        <span className={`grid h-[46px] w-[46px] shrink-0 place-items-center rounded-2xl ${bg}`}>
          <Ico className="h-5 w-5 text-white" strokeWidth={2} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold" style={{ color: t.textMain }}>{title}</span>
          <span className="mt-0.5 block truncate text-[12px]" style={{ color: t.textSub }}>{desc}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0" style={{ color: t.textSub }} strokeWidth={2.2} aria-hidden="true" />
      </button>
    );
  };
  const Sep = () => <span aria-hidden="true" className="mx-[86px] h-px" style={{ background: 'rgba(34,116,240,0.10)' }} />;

  return (
    <>
      {/* 资料头卡（机主同款：68px 圆头像 + 名字 + ID + 阅读时间） */}
      <div className="mt-1 flex items-center gap-3.5 px-1">
        {taAvatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={taAvatar} alt={ctx.charName} className="h-[68px] w-[68px] shrink-0 rounded-full object-cover shadow-md ring-2 ring-white/70" />
        ) : (
          <span className="grid h-[68px] w-[68px] shrink-0 place-items-center rounded-full" style={{ background: t.accentSoft }}>
            <DefaultAvatar size={60} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[19px] font-bold" style={{ color: t.textMain }}>{ctx.charName || 'TA'}</span>
          <span className="mt-0.5 block truncate text-[12px]" style={{ color: t.textSub }}>
            ID：rd_{hashOf(ctx.contact.id, 13).toString(36).slice(0, 8)} · 阅读时间 {readHours} 小时
          </span>
          <span className="mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold text-white" style={{ background: t.accent }}>
            海洋蓝主题
          </span>
        </span>
      </div>

      {/* 三格统计胶囊（机主同款：在读书籍 / 已读章节 / 阅读时间） */}
      <div className="mt-3.5 grid grid-cols-3 gap-2.5 rounded-2xl p-3" style={{ ...glass }}>
        {([
          { n: String(cards.length), label: '在读书籍' },
          { n: String(totalChapters), label: '已读章节' },
          { n: `${readHours}h`, label: '阅读时间' },
        ]).map((s) => (
          <span key={s.label} className="flex flex-col items-center gap-0.5 rounded-xl py-1.5">
            <span className="text-[18px] font-bold leading-none" style={{ color: t.accent }}>{s.n}</span>
            <span className="text-[11px]" style={{ color: t.textSub }}>{s.label}</span>
          </span>
        ))}
      </div>

      {/* 分组设置卡：书源与内容 */}
      <p className="px-1 pb-1.5 pt-4 text-[13px] font-semibold" style={{ color: t.textSub }}>书源与内容</p>
      <div className="rounded-3xl backdrop-blur-xl" style={{ ...glass }}>
        <Item icon={Database} bg="bg-[#2274F0]" title="书源管理" desc="TA 的书源都是挑过的" onClick={() => onToast('TA 的书源配置就不动啦')} />
        <Sep />
        <Item icon={Upload} bg="bg-[#E0A13A]" title="导入上传" desc="从相册导入的书都在书架" onClick={() => onToast('TA 的书架只能看，导入不了')} />
        <Sep />
        <Item icon={FolderUp} bg="bg-[#34A853]" title="从本地导入" desc="TA 也存了几个 txt 在手机里" onClick={() => onToast('TA 的本地文件就别翻啦')} />
      </div>

      {/* 分组设置卡：阅读与数据 */}
      <p className="px-1 pb-1.5 pt-4 text-[13px] font-semibold" style={{ color: t.textSub }}>阅读与数据</p>
      <div className="rounded-3xl backdrop-blur-xl" style={{ ...glass }}>
        <Item icon={Sparkles} bg="bg-[#8E5CF0]" title="AI 推荐书单" desc="按 TA 的口味推荐的都在书架" onClick={() => onToast('AI 给 TA 推的书都在书架和首页')} />
        <Sep />
        <Item icon={HistoryIcon} bg="bg-[#E0455C]" title="阅读记录" desc="TA 读到哪了，点开看" onClick={onGoHistory} />
      </div>

      {/* 分组设置卡：外观与通用 */}
      <p className="px-1 pb-1.5 pt-4 text-[13px] font-semibold" style={{ color: t.textSub }}>外观与通用</p>
      <div className="rounded-3xl backdrop-blur-xl" style={{ ...glass }}>
        <Item icon={Palette} bg="bg-[#12B8A6]" title="主题风格" desc="TA 用的是海洋蓝" onClick={() => onToast('TA 一直用海洋蓝主题，没换过')} />
        <Sep />
        <Item icon={Type} bg="bg-[#4759D8]" title="排版设置" desc="TA 喜欢大字号" onClick={() => onToast('TA 把字号调大了一档，看着不费眼')} />
        <Sep />
        <Item icon={Layers} bg="bg-[#6B7686]" title="阅读背景" desc="护眼米黄" onClick={() => onToast('TA 夜里看书用米黄背景')} />
      </div>

      {/* v4.9.89 机主令：AI 生成提示删除 */}
    </>
  );
}

export function PeekReadingPage({ ctx }: { ctx: PeekPageCtx }) {
  const { cards, busy, bootOk } = useAppCards(ctx, 'reading');
  const [toastMsg, showToast] = usePeekToast();
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [tab, setTab] = useState<RdTab>('shelf');
  /** v4.9.84：翻开这本书进阅读器 */
  const [readerOpen, setReaderOpen] = useState(false);
  const t = RD_THEME;
  const glass = { background: t.cardBg, boxShadow: 'inset 0 0 0 1px ' + t.cardRing } as const;
  const openCard = openIdx !== null ? (cards[openIdx] ?? null) : null;
  /** 详情页进度（书名 hash 造数，与书架角标同口径） */
  const openProg = openCard ? bookProgressOf(openCard.title) : null;

  const refresh = useCallback(() => {
    setOpenIdx(null);
    ctx.onRefreshApp('reading');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.onRefreshApp]);

  // ---------------- v4.9.84 阅读器（真翻书：AI 生成可读正文，按联系人缓存） ----------------
  if (openCard && readerOpen) {
    return (
      <PeekBookReader
        ctx={ctx}
        book={{ title: openCard.title, author: openCard.tag || undefined, note: openCard.text }}
        progressLine={openProg ? `TA 已读 ${openProg.cur}/${openProg.total} 页 · 读到第 ${openProg.chapter} 章` : undefined}
        onBack={() => setReaderOpen(false)}
      />
    );
  }

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden pt-[54px]"
      style={{
        background: `linear-gradient(165deg, ${t.gradFrom}30 0%, ${t.pageBg} 42%, ${t.pageBg} 70%, ${t.gradTo}26 100%), ${t.pageBg}`,
        color: t.textMain,
      }}
    >
      {/* 底层装饰光斑（毛玻璃透出感的来源；同机主阅读 App，随主题换色） */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <span className="absolute -top-24 -right-20 h-80 w-80 rounded-full opacity-80 blur-3xl" style={{ background: `radial-gradient(circle, ${t.gradFrom}88, transparent 68%)` }} />
        <span className="absolute top-1/4 -left-28 h-72 w-72 rounded-full opacity-70 blur-3xl" style={{ background: `radial-gradient(circle, ${t.gradTo}77, transparent 68%)` }} />
        <span className="absolute -bottom-28 right-1/4 h-80 w-80 rounded-full opacity-65 blur-3xl" style={{ background: `radial-gradient(circle, ${t.gradFrom}55, transparent 70%)` }} />
      </div>

      {openCard && openProg ? (
        /* 整页书籍详情（v4.9.81 机主令「抽屉改独立页」：书封渐变大图 + 书名 + 进度 + TA 读到第N章 + 感想全文） */
        <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden">
          {/* 顶栏（同书架玻璃观感：返回书架 + 标题 + when） */}
          <div className="relative flex shrink-0 items-center justify-between px-4 pt-1">
            <PeekNavBack label="书架" onClick={() => setOpenIdx(null)} style={{ color: t.textMain }} />
            <span className="min-w-0 truncate px-2 text-[17px] font-semibold" style={{ color: t.textMain }}>书籍详情</span>
            <span className="w-[88px] shrink-0 truncate text-right text-[12px]" style={{ color: t.textSub }}>
              {openCard.when || '最近在读'}
            </span>
          </div>
          <div className="thin-scrollbar relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8 pt-3">
            {/* 书封渐变大图 + 书名 / 进度 / 第N章 */}
            <div className="flex gap-4">
              <GrayBookCover
                title={openCard.title}
                big
                className="aspect-[3/4.2] w-[124px] shrink-0 shadow-[0_10px_28px_rgba(0,0,0,0.18)]"
              >
                <span
                  className="absolute left-1 top-1 z-10 rounded-full px-1.5 py-0.5 text-[9px] font-semibold text-white backdrop-blur-md"
                  style={{ background: 'rgba(0,0,0,0.38)' }}
                >
                  {openProg.cur}/{openProg.total}
                </span>
              </GrayBookCover>
              <div className="min-w-0 flex-1 pt-1">
                <h2 className="break-words text-[22px] font-bold leading-tight" style={{ color: t.textMain }}>
                  {openCard.title}
                </h2>
                {openCard.tag ? (
                  <span className="mt-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium text-white" style={{ background: t.accent }}>
                    {openCard.tag}
                  </span>
                ) : null}
                <p className="mt-2.5 text-[13px]" style={{ color: t.textSub }}>
                  已读 {openProg.cur}/{openProg.total} 页 · TA 读到第 {openProg.chapter} 章
                </p>
                {/* 进度条 */}
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'rgba(24,42,72,0.10)' }}>
                  <span
                    className="block h-full rounded-full"
                    style={{ width: `${openProg.pct}%`, background: `linear-gradient(135deg, ${t.gradFrom}, ${t.gradTo})` }}
                  />
                </div>
              </div>
            </div>
            {/* TA 的一句话感想全文 */}
            <div className="mt-5 rounded-[16px] p-4" style={{ background: t.cardBg, boxShadow: 'inset 0 0 0 1px ' + t.cardRing }}>
              <p className="text-[11px] font-medium tracking-wide" style={{ color: t.textSub }}>一句话感想</p>
              <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed" style={{ color: t.textMain }}>
                {openCard.text}
              </p>
            </div>
            {/* v4.9.84 机主令「阅读APP里面的书可以阅读」：翻开读读（AI 生成正文，阅读器翻章） */}
            <button
              type="button"
              onClick={() => setReaderOpen(true)}
              data-testid="peek-book-open-read"
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-full py-3.5 text-[15px] font-semibold text-white transition active:scale-[0.98]"
              style={{ background: `linear-gradient(135deg, ${t.gradFrom}, ${t.gradTo})`, boxShadow: `0 8px 24px ${t.accent}55` }}
            >
              <BookOpen className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden="true" />
              翻开读读
            </button>
            <p className="mt-2.5 text-center text-[11.5px]" style={{ color: t.textSub }}>
              替你翻开这本书的开篇 · 第一次要现排版，稍等一会儿
            </p>
            {/* v4.9.89 机主令：AI 生成提示删除 */}
          </div>
        </div>
      ) : (
        <>

      {/* 内容：书架 Tab 或其余 Tab 空态卡 */}
      <main className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[130px]">
        {tab === 'shelf' ? (
          <>
            {/* 顶栏（30px 大标题 + 玻璃圆钮：搜索提示 / 换一批）。
                v4.9.96 机主令「把书架界面右上角的返回键删除」：BackToHome 退役——
                顶栏只留搜索与换一批，与机主书架同款；回主屏 = 切「首页」Tab 用其返回键 */}
            <div className="flex items-end justify-between">
              <h1 className="text-[30px] font-bold leading-tight">书架</h1>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  aria-label="搜索书架"
                  onClick={() => showToast('TA 的书架就这么几本，不用搜')}
                  className="flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-xl transition active:scale-90"
                  style={{ ...glass, color: t.textMain }}
                >
                  <Search className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="换一批 TA 的书架"
                  disabled={busy}
                  onClick={refresh}
                  className="flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-xl transition active:scale-90 disabled:opacity-50"
                  style={{ ...glass, color: t.accent }}
                >
                  <RefreshCw className={`h-5 w-5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* 分组胶囊行（机主同款横滑胶囊；分组/本地导入点了给提示） */}
            <div className="-mx-4 mt-3 flex items-center gap-2 overflow-x-auto px-4 pb-1 no-scrollbar">
              <span
                className="h-8 shrink-0 whitespace-nowrap rounded-full px-4 text-[13px] font-semibold leading-8 text-white"
                style={{ background: `linear-gradient(135deg, ${t.gradFrom}, ${t.gradTo})`, boxShadow: `0 4px 14px ${t.accent}44` }}
              >
                全部
              </span>
              <button
                type="button"
                onClick={() => showToast('TA 的分组就不动了吧')}
                className="flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[13px] font-medium backdrop-blur-xl transition active:scale-95"
                style={{ ...glass, color: t.accent }}
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" /> 分组
              </button>
              <button
                type="button"
                onClick={() => showToast('TA 的书架只能看，导入不了')}
                className="flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[13px] font-medium backdrop-blur-xl transition active:scale-95"
                style={{ ...glass, color: t.accent }}
              >
                <FolderUp className="h-3.5 w-3.5" aria-hidden="true" /> 本地导入
              </button>
            </div>

            {/* 计数行 */}
            {cards.length > 0 ? (
              <p className="mt-2 px-1 text-[11px]" style={{ color: t.textSub }}>
                {cards.length} 本书 · TA 最近在读的都在这儿
              </p>
            ) : null}

            {/* 书籍网格 / 骨架 / 空态 */}
            {busy && cards.length === 0 ? (
              <div aria-label="正在生成内容">
                <div className="mt-2 grid grid-cols-3 gap-x-3 gap-y-5">
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <div key={i}>
                      <div aria-hidden="true" className="aspect-[3/4.2] w-full animate-pulse rounded-xl" style={{ background: 'rgba(24,42,72,0.10)' }} />
                      <span aria-hidden="true" className="mt-1.5 block h-3 w-4/5 animate-pulse rounded-full" style={{ background: 'rgba(24,42,72,0.10)' }} />
                      <span aria-hidden="true" className="mt-1 block h-2.5 w-3/5 animate-pulse rounded-full" style={{ background: 'rgba(24,42,72,0.08)' }} />
                    </div>
                  ))}
                </div>
                <p className="mt-3 flex items-center justify-center gap-1.5 text-[12px]" style={{ color: t.textSub }}>
                  <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                  正在翻 TA 的书架…
                </p>
              </div>
            ) : cards.length === 0 ? (
              <div className="mt-24 flex flex-col items-center gap-4">
                <div className="flex h-20 w-20 items-center justify-center rounded-full" style={{ background: t.accentSoft, color: t.accent }}>
                  <BookOpen className="h-9 w-9" strokeWidth={2} aria-hidden="true" />
                </div>
                <p className="text-[15px]" style={{ color: t.textSub }}>
                  {bootOk ? '还没翻到 TA 的书（上次生成可能失败了）' : 'TA 的手机内容还没有生成成功'}
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={refresh}
                  className="rounded-full px-6 py-2.5 text-[14px] font-semibold text-white transition active:scale-95 disabled:opacity-50"
                  style={{ background: `linear-gradient(135deg, ${t.gradFrom}, ${t.gradTo})`, boxShadow: `0 6px 20px ${t.accent}55` }}
                >
                  点刷新再试一次
                </button>
              </div>
            ) : (
              <div className="mt-2 grid grid-cols-3 gap-x-3 gap-y-5">
                {cards.map((c, i) => {
                  const h = hashOf(c.title, 23);
                  const total = 96 + (h % 860);
                  const pct = 6 + ((h >>> 3) % 88);
                  const cur = Math.max(1, Math.round((total * pct) / 100));
                  return (
                    <button key={i} type="button" onClick={() => setOpenIdx(i)} aria-label={`查看《${c.title}》`} className="w-full text-left transition active:scale-95">
                      {/* 封面块（v4.9.86 灰白简约）：灰白渐变 + 居中书名 + 阅读进度角标 */}
                      <GrayBookCover title={c.title} className="aspect-[3/4.2] w-full">
                        <span
                          className="absolute left-1 top-1 z-10 rounded-full px-1.5 py-0.5 text-[9px] font-semibold text-white backdrop-blur-md"
                          style={{ background: 'rgba(0,0,0,0.38)' }}
                        >
                          {cur}/{total}
                        </span>
                      </GrayBookCover>
                      <p className="mt-1.5 truncate text-[13px] font-semibold" style={{ color: t.textMain }}>{c.title}</p>
                      <p className="flex items-center gap-0.5 truncate text-[11px]" style={{ color: t.textSub }}>
                        <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                        {c.when || c.tag || 'TA 的书'}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}

            {/* v4.9.89 机主令：AI 生成提示删除 */}
          </>
        ) : tab === 'home' ? (
          <PeekRdHomeTab
            cards={cards}
            onOpen={setOpenIdx}
            onToast={showToast}
            onBackHome={ctx.onBack}
            onGoShelf={() => setTab('shelf')}
          />
        ) : tab === 'history' ? (
          <PeekRdHistoryTab
            cards={cards}
            onOpen={setOpenIdx}
            onToast={showToast}
            onGoShelf={() => setTab('shelf')}
          />
        ) : (
          <PeekRdMeTab ctx={ctx} cards={cards} onToast={showToast} onGoHistory={() => setTab('history')} />
        )}
      </main>

      {/* 底部毛玻璃悬浮胶囊 TabBar（机主同款：四 Tab，选中渐变胶囊包图标+文字） */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center pb-[max(12px,env(safe-area-inset-bottom))]">
        <div
          className="pointer-events-auto flex items-center gap-1 rounded-full p-1 backdrop-blur-2xl"
          style={{ background: t.barBg, boxShadow: `inset 0 0 0 1px ${t.cardRing}, 0 8px 30px rgba(0,0,0,0.10)` }}
        >
          {([
            { key: 'home', label: '首页', icon: House },
            { key: 'shelf', label: '书架', icon: BookMarked },
            { key: 'history', label: '历史', icon: HistoryIcon },
            { key: 'me', label: '我', icon: CircleUserRound },
          ] as { key: RdTab; label: string; icon: LucideIcon }[]).map((o) => {
            const active = tab === o.key;
            const Ico = o.icon;
            return (
              <button
                key={o.key}
                type="button"
                aria-label={o.label}
                aria-pressed={active}
                onClick={() => setTab(o.key)}
                className="flex h-[46px] min-w-[72px] items-center justify-center gap-1 rounded-full transition-all active:scale-95"
                style={
                  active
                    ? { background: `linear-gradient(135deg, ${t.gradFrom}, ${t.gradTo})`, color: '#fff', boxShadow: `0 4px 16px ${t.accent}55` }
                    : { color: t.textSub }
                }
              >
                <Ico className="h-[20px] w-[20px]" strokeWidth={2} aria-hidden="true" />
                {active && <span className="text-[12px] font-semibold">{o.label}</span>}
              </button>
            );
          })}
        </div>
      </div>
        </>
      )}

      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// X 论坛（机主 X 论坛 App 同款：X 官方黑底恒色 + wordmark 顶栏 + feed 帖子流 + 五键底栏）
// ============================================================================

/** X 官方深色色板（照抄 forum/shared.tsx useXTheme 的 dark 值；X 深色即纯黑，恒色） */
const X = {
  bg: '#000000',
  text: '#e7e9ea',
  secondary: '#71767b',
  border: '#2f3336',
  blue: '#1d9bf0',
  pink: '#f91880',
  green: '#00ba7c',
} as const;

/** X wordmark（机主 forum/shared.tsx 的 XLogo 同一路径，内联使用免引入论坛数据层） */
function XLogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="currentColor">
      <path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" />
    </svg>
  );
}

/** X 空间图标（机主底栏第 3 键：圆环 + 闪电，选中实心圆 + 底色闪电镂空） */
function XSpacesIcon({ filled, size = 25 }: { filled: boolean; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.9} />
      <path d="M13.2 6.4 8.9 12.9h2.9l-1 4.7 4.4-6.9h-2.9l.9-4.3z" fill={filled ? X.bg : 'currentColor'} stroke="none" />
    </svg>
  );
}

/** 数字缩写（同 forum/core.ts countShort 口径：千→k、万→w） */
function xCount(n: number): string {
  if (n < 1000) return String(Math.max(0, n));
  if (n < 10_000) {
    const k = n / 1000;
    return `${k >= 10 ? Math.round(k) : Math.round(k * 10) / 10}k`;
  }
  const w = n / 10_000;
  return `${w >= 100 ? Math.round(w) : Math.round(w * 10) / 10}w`;
}

type XTab = 'home' | 'search' | 'communities' | 'notifications' | 'dms';

/** 底栏五键（机主 TABS 同序：主页/搜索/社区/通知/私信，纯图标无文字） */
const X_TABS: { key: XTab; label: string }[] = [
  { key: 'home', label: '主页' },
  { key: 'search', label: '搜索' },
  { key: 'communities', label: '社区' },
  { key: 'notifications', label: '通知' },
  { key: 'dms', label: '私信' },
];

/** 其余底栏 tab 的空态文案（X 官方空态：居中灰字 + 蓝色行动钮） */
const X_TAB_EMPTY: Record<Exclude<XTab, 'home'>, string> = {
  search: 'TA 搜过什么，这里看不到',
  communities: 'TA 混迹的社区版块，就不带你逛了',
  notifications: 'TA 的通知只能 TA 自己看',
  dms: 'TA 的私信就别偷看了，会吃醋的',
};

/** TA 帖子的互动数（按标题 + 序号 hash 造分级热度小数字） */
function xStats(title: string, i: number) {
  const h = hashOf(`${title}#${i}`, 61);
  return {
    replies: 1 + (h % 23),
    reposts: (h >>> 2) % 60,
    likes: 2 + ((h >>> 4) % 180),
    views: 320 + ((h * 7) % 86_400),
  };
}

/** X 官方空态（机主 EmptyState 同款：居中灰字 + 蓝色行动钮） */
function XEmpty({ text, actionLabel, onAction }: { text: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4 px-10 pt-20 text-center">
      <p className="text-[15px] leading-relaxed" style={{ color: X.secondary }}>{text}</p>
      {actionLabel && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="h-[34px] rounded-full px-5 text-[14px] font-bold text-white transition active:opacity-70"
          style={{ background: X.blue }}
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

/** 单条帖子（机主 PostCard 同规格：48px 头像 + 名行 + 回帖小字 + 加粗标题首行 + 17px 正文 + 互动行） */
function PeekXPost({
  card, index, charName, handle, avatar, onOpen, onNudge,
}: {
  card: PeekAppCard;
  index: number;
  charName: string;
  handle: string;
  avatar: string | null;
  onOpen: () => void;
  onNudge: (msg: string) => void;
}) {
  const isReply = (card.tag || '').includes('回帖');
  const s = xStats(card.title, index);
  return (
    <article
      className="cursor-pointer border-b px-4 py-3"
      style={{ borderColor: X.border, background: 'transparent' }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      tabIndex={0}
      aria-label={`查看 ${charName} 的帖子：${card.title}`}
    >
      <div className="flex gap-3">
        <span aria-hidden="true" className="inline-block h-12 w-12 shrink-0 select-none overflow-hidden rounded-full bg-white/[0.06]">
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatar} alt="" draggable={false} className="h-full w-full object-cover" />
          ) : (
            <DefaultAvatar size={48} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          {/* 名行：显示名 + @handle · 时间 + 更多 */}
          <div className="flex items-center gap-1">
            <span className="max-w-[120px] shrink truncate text-[15px] font-bold" style={{ color: X.text }}>
              {charName}
            </span>
            <span className="truncate text-[15px]" style={{ color: X.secondary }}>
              @{handle} · {card.when || '刚刚'}
            </span>
            <button
              type="button"
              aria-label="更多"
              onClick={() => onNudge('TA 的帖子做不了操作，只能看')}
              className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
              style={{ color: X.secondary }}
            >
              <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden="true" />
            </button>
          </div>
          {/* 回帖小字（tag=回帖：标题前显示） */}
          {isReply ? (
            <p className="mb-[2px] text-[14px]" style={{ color: X.secondary }}>回复了一条帖子</p>
          ) : null}
          {/* 标题作帖子首行加粗 + 正文 17px（X 官方正文规格） */}
          {card.title ? (
            <p className="mb-[2px] whitespace-pre-wrap break-words text-[17px] font-bold leading-[1.35]" style={{ color: X.text }}>
              {card.title}
            </p>
          ) : null}
          <p className="whitespace-pre-wrap break-words text-[17px] leading-[1.42]" style={{ color: X.text }}>
            {card.text}
          </p>
          {/* 互动行：回复/转推/点赞/浏览（数字按 hash 造分级热度值） */}
          <div className="mt-2 mb-1 flex w-full items-center justify-between" aria-hidden="true">
            <span className="flex items-center gap-[3px] rounded-full p-[5px]" style={{ color: X.secondary }}>
              <MessageCircle className="h-[19px] w-[19px]" strokeWidth={1.9} />
              <span className="pr-[3px] text-[13px] leading-none">{xCount(s.replies)}</span>
            </span>
            <span className="flex items-center gap-[3px] rounded-full p-[5px]" style={{ color: X.green }}>
              <Repeat2 className="h-[19px] w-[19px]" strokeWidth={1.9} />
              <span className="pr-[3px] text-[13px] leading-none">{xCount(s.reposts)}</span>
            </span>
            <span className="flex items-center gap-[3px] rounded-full p-[5px]" style={{ color: X.pink }}>
              <Heart className="h-[19px] w-[19px]" strokeWidth={1.9} />
              <span className="pr-[3px] text-[13px] leading-none">{xCount(s.likes)}</span>
            </span>
            <span className="flex items-center gap-[3px] rounded-full p-[5px]" style={{ color: X.secondary }}>
              <BarChart3 className="h-[19px] w-[19px]" strokeWidth={1.9} />
              <span className="pr-[3px] text-[13px] leading-none">{xCount(s.views)}</span>
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

// ---------------- v4.9.81：pack.forum 专门段（PeekForumPost）的渲染体系 ----------------

/** 懒生成 + 回落：优先 pack.forum 专门段；空段回落 apps.forum 通用卡；两空且包已就绪时
 *  自动 onRefresh('forum') 一次（attempted 防重，写法同 useAppCards）。 */
function useForumFeed(ctx: PeekPageCtx) {
  const posts = ctx.pack.forum ?? [];
  const cards = ctx.pack.apps?.forum ?? [];
  const busy = ctx.busySection === 'forum';
  const bootOk = ctx.pack.createdAt > 0;
  const attempted = useRef(false);

  useEffect(() => {
    if (posts.length === 0 && cards.length === 0 && bootOk && !busy && !attempted.current) {
      attempted.current = true;
      ctx.onRefresh('forum');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posts.length, cards.length, bootOk, busy]);

  return { posts, cards, busy, bootOk };
}

/** @handle：TA 自己沿用既有 ta_x_*；别人按 author 哈希变换出 X 风格 handle */
function xHandleOf(seed: string): string {
  return `user_${hashOf(seed, 29).toString(36)}`;
}

/** 新数据帖子的互动数（按 作者|正文 hash 造分级热度小数字；口径同 xStats） */
function xPostStats(seed: string) {
  const h = hashOf(seed, 61);
  return {
    replies: 1 + (h % 23),
    reposts: (h >>> 2) % 60,
    likes: 2 + ((h >>> 4) % 180),
    views: 320 + ((h * 7) % 86_400),
  };
}

/** 发帖人/通知/私信对端头像（v4.9.94 机主令「像 X 论坛那些发帖子的人头像那样」）：
 *  按名字稳定哈希分头像池真照片（真人随手拍风为主，掺猫/狗/动漫/风景——论坛发帖人的真实构成）；
 *  官方/服务号名字回落原首字母灰底（发通知的不长人样）。 */
function XInitialAvatar({ name, size = 48 }: { name: string; size?: number }) {
  const photo = peekAvatarFor(name);
  if (photo) {
    return (
      <span
        aria-hidden="true"
        className="inline-block shrink-0 select-none overflow-hidden rounded-full"
        style={{ width: size, height: size }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo} alt="" draggable={false} loading="lazy" className="h-full w-full object-cover" />
      </span>
    );
  }
  const ch = (name.trim().charAt(0) || 'X').toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 select-none place-items-center rounded-full font-bold"
      style={{ width: size, height: size, background: '#323539', color: X.text, fontSize: size * 0.42 }}
    >
      {ch}
    </span>
  );
}

/** 话题胶囊（X 官方浅蓝底；传 onClick 时可点，否则纯展示） */
function XTopicPill({ topic, onClick }: { topic: string; onClick?: () => void }) {
  const style = { background: 'rgba(29,155,240,0.12)', color: X.blue } as const;
  if (!onClick) {
    return (
      <span className="shrink-0 rounded-full px-2.5 py-[3px] text-[12px] font-semibold leading-none" style={style}>
        #{topic}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`搜索话题 ${topic}`}
      className="shrink-0 rounded-full px-2.5 py-[3px] text-[12px] font-semibold leading-none transition active:opacity-60"
      style={style}
    >
      #{topic}
    </button>
  );
}

/** TA 的回复引用块（信息流内 2 行截断版；name 传人名时标签行显示人名，否则「TA 的回复」） */
function XReplyQuote({ reply, full = false, name }: { reply: string; full?: boolean; name?: string }) {
  return (
    <div className="mt-2 ml-1 rounded-[10px] px-3 py-2" style={{ background: '#16181c', boxShadow: 'inset 0 0 0 1px #2f3336' }}>
      {name ? (
        <p className="text-[12px] font-bold leading-none" style={{ color: X.text }}>{name}</p>
      ) : (
        <p className="text-[12px] font-medium leading-none" style={{ color: X.secondary }}>TA 的回复</p>
      )}
      <p
        className={`mt-1 break-words text-[14px] leading-snug ${full ? 'whitespace-pre-wrap' : 'line-clamp-2'}`}
        style={{ color: X.text }}
      >
        {reply}
      </p>
    </div>
  );
}

/** 信息流帖子卡（PeekForumPost：作者名/@handle/when/话题胶囊/17px 正文/互动行/TA 的回复引用块） */
function PeekXFeedPost({
  post, charName, taHandle, taAvatar, onOpen, onNudge,
}: {
  post: PeekForumPost;
  charName: string;
  taHandle: string;
  taAvatar: string | null;
  onOpen: () => void;
  onNudge: (msg: string) => void;
}) {
  const name = post.mine ? charName : post.author;
  const handle = post.mine ? taHandle : xHandleOf(post.author);
  const s = xPostStats(`${post.author}|${post.text}`);
  return (
    <article
      className="cursor-pointer border-b px-4 py-3"
      style={{ borderColor: X.border }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      tabIndex={0}
      aria-label={`查看 ${name} 的帖子`}
    >
      <div className="flex gap-3">
        {post.mine ? (
          <span aria-hidden="true" className="inline-block h-12 w-12 shrink-0 select-none overflow-hidden rounded-full bg-white/[0.06]">
            {taAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={taAvatar} alt="" draggable={false} className="h-full w-full object-cover" />
            ) : (
              <DefaultAvatar size={48} />
            )}
          </span>
        ) : (
          <XInitialAvatar name={post.author} size={48} />
        )}
        <div className="min-w-0 flex-1">
          {/* 名行：显示名（mine=TA名，否则 author）+ @handle · 时间 + 更多 */}
          <div className="flex items-center gap-1">
            <span className="max-w-[120px] shrink truncate text-[15px] font-bold" style={{ color: X.text }}>
              {name}
            </span>
            <span className="min-w-0 truncate text-[15px]" style={{ color: X.secondary }}>
              @{handle} · {post.when || '刚刚'}
            </span>
            <button
              type="button"
              aria-label="更多"
              onClick={() => onNudge(post.mine ? 'TA 的帖子做不了操作，只能看' : '别人的帖子，TA 的手机里也操作不了')}
              className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
              style={{ color: X.secondary }}
            >
              <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden="true" />
            </button>
          </div>
          {/* 正文 17px（X 官方正文规格） */}
          <p className="mt-[2px] whitespace-pre-wrap break-words text-[17px] leading-[1.42]" style={{ color: X.text }}>
            {post.text}
          </p>
          {/* 话题胶囊（正文下） */}
          {post.topic ? (
            <div className="mt-1.5">
              <XTopicPill topic={post.topic} />
            </div>
          ) : null}
          {/* TA 的回复引用块（taReply 非空时） */}
          {post.taReply ? <XReplyQuote reply={post.taReply} name={charName} /> : null}
          {/* 互动行：回复/转推/点赞/浏览（hash 假数字；liked 心形实心粉红高亮 + 「TA赞过」小标） */}
          <div className="mt-2 mb-1 flex w-full items-center justify-between" aria-hidden="true">
            <span className="flex items-center gap-[3px] rounded-full p-[5px]" style={{ color: X.secondary }}>
              <MessageCircle className="h-[19px] w-[19px]" strokeWidth={1.9} />
              <span className="pr-[3px] text-[13px] leading-none">{xCount(s.replies)}</span>
            </span>
            <span className="flex items-center gap-[3px] rounded-full p-[5px]" style={{ color: X.green }}>
              <Repeat2 className="h-[19px] w-[19px]" strokeWidth={1.9} />
              <span className="pr-[3px] text-[13px] leading-none">{xCount(s.reposts)}</span>
            </span>
            <span className="flex items-center gap-[3px] rounded-full p-[5px]" style={{ color: X.pink }}>
              <Heart className="h-[19px] w-[19px]" strokeWidth={1.9} fill={post.liked ? X.pink : 'none'} />
              <span className="pr-[3px] text-[13px] leading-none">{xCount(s.likes)}</span>
              {post.liked ? (
                <span
                  className="rounded-full px-1.5 py-[1px] text-[10px] font-medium leading-none"
                  style={{ color: X.pink, boxShadow: 'inset 0 0 0 1px rgba(249,24,128,0.55)' }}
                >
                  TA赞过
                </span>
              ) : null}
            </span>
            <span className="flex items-center gap-[3px] rounded-full p-[5px]" style={{ color: X.secondary }}>
              <BarChart3 className="h-[19px] w-[19px]" strokeWidth={1.9} />
              <span className="pr-[3px] text-[13px] leading-none">{xCount(s.views)}</span>
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

/** 整页帖子详情（thread 页，黑底同款：完整正文 + 互动数字行 + 「回复」区 + 底部回复框假 UI） */
function PeekXThreadPage({
  post, charName, taHandle, taAvatar, onBack, onNudge,
}: {
  post: PeekForumPost;
  charName: string;
  taHandle: string;
  taAvatar: string | null;
  onBack: () => void;
  onNudge: (msg: string) => void;
}) {
  const name = post.mine ? charName : post.author;
  const handle = post.mine ? taHandle : xHandleOf(post.author);
  const s = xPostStats(`${post.author}|${post.text}`);
  /** TA 回复行的小互动数（机主 thread-view 回复卡同款：16px 小图标 + hash 小数字） */
  const rs = xPostStats(`${taHandle}${post.taReply}`);
  return (
    <div className="peek-page-in flex h-full w-full flex-col overflow-hidden bg-black" style={{ color: X.text }}>
      <header className="flex h-[46px] shrink-0 items-center gap-3 border-b px-4" style={{ borderColor: X.border }}>
        <button
          type="button"
          aria-label="返回帖子列表"
          onClick={onBack}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
        </button>
        <span className="text-[17px] font-bold">帖子</span>
      </header>
      <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="px-4 pt-3">
          {/* 主帖名行：头像 + 名字 + @handle */}
          <div className="flex items-start gap-3">
            {post.mine ? (
              <span aria-hidden="true" className="inline-block h-10 w-10 shrink-0 select-none overflow-hidden rounded-full bg-white/[0.06]">
                {taAvatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={taAvatar} alt="" draggable={false} className="h-full w-full object-cover" />
                ) : (
                  <DefaultAvatar size={40} />
                )}
              </span>
            ) : (
              <XInitialAvatar name={post.author} size={40} />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="min-w-0 truncate text-[15px] font-bold" style={{ color: X.text }}>{name}</span>
              </div>
              <p className="mt-0.5 truncate text-[14px]" style={{ color: X.secondary }}>@{handle}</p>
            </div>
          </div>
          {/* 完整正文 + 话题胶囊 */}
          <p className="mt-2.5 whitespace-pre-wrap break-words text-[19px] leading-[1.4]" style={{ color: X.text }}>
            {post.text}
          </p>
          {post.topic ? (
            <div className="mt-2">
              <XTopicPill topic={post.topic} />
            </div>
          ) : null}
          {/* 官方元数据行：时间 · 浏览量 */}
          <p className="mt-3 text-[13px]" style={{ color: X.secondary }}>
            {post.when || '刚刚'} · {xCount(s.views)} 次浏览
          </p>
          {/* 互动数字行（thread 详情同款：回复/转推/点赞/浏览） */}
          <div className="mt-3 flex items-center justify-between border-y py-2" style={{ borderColor: X.border }} aria-hidden="true">
            <span className="flex items-center gap-[3px] p-[6px]" style={{ color: X.secondary }}>
              <MessageCircle className="h-4 w-4" strokeWidth={1.9} />
              <span className="text-[14px] leading-none">{xCount(s.replies)}</span>
            </span>
            <span className="flex items-center gap-[3px] p-[6px]" style={{ color: X.green }}>
              <Repeat2 className="h-4 w-4" strokeWidth={1.9} />
              <span className="text-[14px] leading-none">{xCount(s.reposts)}</span>
            </span>
            <span className="flex items-center gap-[3px] p-[6px]" style={{ color: X.pink }}>
              <Heart className="h-4 w-4" strokeWidth={1.9} fill={post.liked ? X.pink : 'none'} />
              <span className="text-[14px] leading-none">{xCount(s.likes)}</span>
              {post.liked ? (
                <span className="rounded-full px-1.5 py-[1px] text-[10px] font-medium leading-none" style={{ color: X.pink, boxShadow: 'inset 0 0 0 1px rgba(249,24,128,0.55)' }}>
                  TA赞过
                </span>
              ) : null}
            </span>
            <span className="flex items-center gap-[3px] p-[6px]" style={{ color: X.secondary }}>
              <BarChart3 className="h-4 w-4" strokeWidth={1.9} />
              <span className="text-[14px] leading-none">{xCount(s.views)}</span>
            </span>
          </div>
        </div>
        {/* 回复区（X 官方 thread 的 Replies 标题 + TA 的回复行，机主 thread-view 同款回复卡） */}
        <p className="mt-3 border-t px-4 pt-3 text-[15px] font-bold" style={{ borderColor: X.border, color: X.text }}>回复</p>
        {post.taReply ? (
          <div className="flex gap-3 px-4 py-3">
            <span aria-hidden="true" className="inline-block h-[34px] w-[34px] shrink-0 select-none overflow-hidden rounded-full bg-white/[0.06]">
              {taAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={taAvatar} alt="" draggable={false} className="h-full w-full object-cover" />
              ) : (
                <DefaultAvatar size={34} />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                <span className="max-w-[120px] shrink truncate text-[15px] font-bold" style={{ color: X.text }}>{charName}</span>
                <span className="min-w-0 truncate text-[13px]" style={{ color: X.secondary }}>@{taHandle}</span>
              </div>
              <p className="mt-[2px] whitespace-pre-wrap break-words text-[15px] leading-[1.4]" style={{ color: X.text }}>
                {post.taReply}
              </p>
              {/* 小互动行（16px 小图标 + hash 小数字） */}
              <div className="mt-1.5 flex items-center gap-[2px]" aria-hidden="true">
                <span className="flex items-center gap-[3px] rounded-full p-[4px]" style={{ color: X.secondary }}>
                  <MessageCircle className="h-4 w-4" strokeWidth={1.9} />
                  <span className="pr-[3px] text-[13px] leading-none">{xCount(rs.replies)}</span>
                </span>
                <span className="flex items-center gap-[3px] rounded-full p-[4px]" style={{ color: X.green }}>
                  <Repeat2 className="h-4 w-4" strokeWidth={1.9} />
                  <span className="pr-[3px] text-[13px] leading-none">{xCount(rs.reposts)}</span>
                </span>
                <span className="flex items-center gap-[3px] rounded-full p-[4px]" style={{ color: X.pink }}>
                  <Heart className="h-4 w-4" strokeWidth={1.9} />
                  <span className="pr-[3px] text-[13px] leading-none">{xCount(rs.likes)}</span>
                </span>
              </div>
            </div>
          </div>
        ) : (
          <p className="px-4 pb-6 pt-2 text-[14px]" style={{ color: X.secondary }}>还没有回复</p>
        )}
      </div>
      {/* 底部回复框假 UI（点输入框/回复都只给提示） */}
      <div className="shrink-0 border-t px-3 py-2.5" style={{ borderColor: X.border, background: X.bg }}>
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="inline-block h-7 w-7 shrink-0 select-none overflow-hidden rounded-full bg-white/[0.06]">
            {taAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={taAvatar} alt="" draggable={false} className="h-full w-full object-cover" />
            ) : (
              <DefaultAvatar size={28} />
            )}
          </span>
          <button
            type="button"
            aria-label="回复框（TA 的手机，发不了）"
            onClick={() => onNudge('TA 的账号只能看，回不了帖')}
            className="h-9 min-w-0 flex-1 rounded-full bg-white/[0.06] px-3.5 text-left text-[14px]"
            style={{ color: X.secondary }}
          >
            发布你的回复
          </button>
          <button
            type="button"
            aria-label="回复（发不了）"
            onClick={() => onNudge('别替 TA 回帖啦')}
            className="h-9 shrink-0 rounded-full px-4 text-[14px] font-bold text-white transition active:opacity-60"
            style={{ background: X.blue }}
          >
            回复
          </button>
        </div>
      </div>
    </div>
  );
}

/** 通知合成：TA 自己的帖（mine）被网友赞/回（网友名按 hash 从昵称池取）；TA 回过的帖（taReply）
 *  由原帖作者赞/回 TA。点击任一条跳对应 thread 页。 */
const X_NICKS = ['晚风', '栗子', '半糖', '柚子', '山雨', '芝士', '小满', '雾岛', '橙子', '乔伊', '青山', '气泡水'] as const;

interface XNotif {
  key: string;
  nick: string;
  text: string;
  preview: string;
  when: string;
  idx: number;
}

function xNotifsOf(posts: PeekForumPost[]): XNotif[] {
  const out: XNotif[] = [];
  posts.forEach((p, idx) => {
    if (p.mine) {
      const h = hashOf(`${p.text}#${idx}`, 71);
      out.push({
        key: `m${idx}`,
        nick: X_NICKS[h % X_NICKS.length],
        text: h % 3 === 0 ? '回复了 TA 的帖子' : '赞了 TA 的帖子',
        preview: p.text,
        when: p.when,
        idx,
      });
    } else if (p.taReply) {
      const h = hashOf(`${p.author}${p.taReply}`, 73);
      out.push({
        key: `r${idx}`,
        nick: p.author,
        text: h % 2 === 0 ? '赞了 TA 的回复' : '回复了 TA',
        preview: p.taReply,
        when: p.when,
        idx,
      });
    }
  });
  return out;
}

/** 私信聊天页（机主 dms.tsx DmThread 同款：黑底 + 顶栏名字/@handle + 灰/蓝气泡无头像 +
 *  底部输入条可真回复——peekLiveChat('x') LLM 驱动，对面可能察觉 aware 琥珀徽章） */
function PeekXChatPage({
  ctx, post, charName, taAvatar, taHandle, onBack, onNudge,
}: {
  ctx: PeekPageCtx;
  post: PeekForumPost;
  charName: string;
  taAvatar: string | null;
  taHandle: string;
  onBack: () => void;
  onNudge: (msg: string) => void;
}) {
  const [toastMsg, showToast] = usePeekToast();
  /** 作者原帖一句（首个标点或前 50 字） */
  const firstLine = (() => {
    const t = post.text;
    const i = t.search(/[。！？!?，,\n]/);
    return i > 0 ? t.slice(0, i + 1) : t.slice(0, 50);
  })();
  /** 会话记录起手两条：作者原帖一句（左灰泡）+ TA 的回复（右蓝泡，me=true） */
  const [lines, setLines] = useState<PeekChatTurn[]>([
    { me: false, text: firstLine },
    { me: true, text: post.taReply },
  ]);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const busyRef = useRef(false);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [lines, typing]);

  /** 发送：追加我方气泡 → typing 三点 → peekLiveChat('x') 拿对方回复；busyRef 防连发 */
  const send = () => {
    const text = input.trim();
    if (!text || busyRef.current) return;
    const next = [...linesRef.current, { me: true, text }];
    setLines(next);
    setInput('');
    setTyping(true);
    busyRef.current = true;
    void (async () => {
      try {
        const reply = await peekLiveChat(
          { contact: ctx.contact, charName, ownerName: ctx.ownerName || '机主' },
          {
            name: post.author,
            relation: 'X 上认识的网友',
            lines: [`${post.author}：「${firstLine}」`, `${charName}：「${post.taReply}」`],
          },
          next,
          'x',
        );
        /* v4.9.90 机主令「多条回复，3-20」：对面一次连发多条短消息，逐条上屏 */
        if (reply.msgs.length > 0) {
          const turns: { me: boolean; text: string }[] = reply.msgs.map((m0) => ({ me: false, text: m0 }));
          setLines((cur) => [...cur, ...turns]);
        }
        /* v4.9.90：aware 徽章删除——起疑只体现在回复内容里 */
      } catch (err) {
        showToast(err instanceof Error ? err.message : '消息好像没发出去');
      } finally {
        busyRef.current = false;
        setTyping(false);
      }
    })();
  };

  return (
    <div className="peek-page-in flex h-full w-full flex-col overflow-hidden bg-black" style={{ color: X.text }}>
      {/* 顶栏（机主 DmThread 同款：返回圆钮 + 左对齐两行名字/@handle + 右 ···） */}
      <header
        className="flex h-[52px] shrink-0 items-center gap-2 border-b px-3"
        style={{ borderColor: X.border, background: 'rgba(0,0,0,0.78)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' }}
      >
        <button
          type="button"
          aria-label="返回私信列表"
          onClick={onBack}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-bold leading-tight">{post.author}</p>
          <p className="truncate text-[12px] leading-tight" style={{ color: X.secondary }}>@{xHandleOf(post.author)}</p>
        </div>
        <button
          type="button"
          aria-label="更多"
          onClick={() => onNudge('TA 的私信只能看')}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
          style={{ color: X.secondary }}
        >
          <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden="true" />
        </button>
      </header>
      {/* v4.9.90 机主令「察觉到提示删除」：横幅退役——对面的起疑只体现在回复内容里 */}
      {/* 消息流（机主同款：无头像，左灰 #202327 / 右蓝，rounded-[20px] + 单角 6px） */}
      <div
        ref={listRef}
        aria-label={`${charName}（@${taHandle}）与 ${post.author} 的私信`}
        className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
        aria-live="polite"
      >
        {lines.map((ln, i) => (
          <div key={i} className={`mb-3 flex ${ln.me ? 'justify-end' : 'justify-start'}`}>
            <span
              className={`max-w-[76%] whitespace-pre-wrap break-words rounded-[20px] px-[14px] py-[10px] text-[15px] leading-[1.4] ${ln.me ? 'rounded-br-[6px]' : 'rounded-bl-[6px]'}`}
              style={ln.me ? { background: X.blue, color: '#fff' } : { background: '#202327', color: X.text }}
            >
              {ln.text}
            </span>
          </div>
        ))}
        {/* 对方正在打字（左侧灰泡三点） */}
        {typing ? (
          <div className="mb-3 flex justify-start" aria-label="对方正在输入">
            <span
              className="flex items-center gap-[5px] rounded-[20px] rounded-bl-[6px] px-[16px] py-[12px]"
              style={{ background: '#202327' }}
            >
              {[0, 1, 2].map((k) => (
                <span
                  key={k}
                  aria-hidden="true"
                  className="inline-block h-[7px] w-[7px] animate-bounce rounded-full"
                  style={{ background: X.secondary, animationDelay: `${k * 0.18}s`, animationDuration: '0.9s' }}
                />
              ))}
            </span>
          </div>
        ) : null}
      </div>
      {/* 输入条（机主同款：左圆胶囊输入框 + 右蓝色圆形发送钮；Enter 也能发） */}
      <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2" style={{ borderColor: X.border, background: X.bg }}>
        <div className="flex h-[42px] min-w-0 flex-1 items-center rounded-full px-4" style={{ background: '#202327' }}>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value.slice(0, 200))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                send();
              }
            }}
            placeholder={`发消息给 ${post.author}…`}
            aria-label="私信输入"
            data-testid="peek-x-dm-input"
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[#536471]"
            style={{ color: X.text, caretColor: X.blue }}
          />
        </div>
        <button
          type="button"
          aria-label="发送私信"
          data-testid="peek-x-dm-send"
          disabled={!input.trim()}
          onClick={send}
          className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-white transition-opacity disabled:opacity-40 active:opacity-70"
          style={{ background: X.blue }}
        >
          <SendHorizontal className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ---------------- v4.9.83 机主令「搜索/板块/通知/私信/个人资料界面都与机主手机共用一套UI」 ----------------
// 以下组件全部按机主 forum/extras.tsx·dms.tsx·profile-view.tsx 的版式逐像素复刻（查手机根已带
// pt-[54px] 顶垫，故 PageHead 不再重复 54 垫——只保留机主的 21px 加粗大标题与毛玻璃吸顶观感）。

/** 机主 PageHead 同款：sticky 毛玻璃页头（大标题 + 右侧插槽） */
function XPageHead({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <div
      className="sticky top-0 z-20 border-b px-4 pb-1.5 pt-2"
      style={{
        borderColor: X.border,
        background: 'rgba(0,0,0,0.78)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
      }}
    >
      <div className="flex h-10 items-center justify-between">
        <h1 className="text-[21px] font-extrabold leading-none" style={{ color: X.text }}>{title}</h1>
        {right ?? <span className="w-8" aria-hidden="true" />}
      </div>
    </div>
  );
}

/** 社区图标底色池（X 社区方块的多彩色系，按社区名 hash 稳定取一个） */
const X_COMM_COLORS = ['#00BA7C', '#F91880', '#1D9BF0', '#F4A61F', '#FF6E16', '#8D5A3B'] as const;

/** 机主 CommunityRow 同款：48px 圆角方块 + 社区名 + 成员数 + desc + 加入胶囊 */
function XCommunityRow({
  name, members, desc, onClick,
}: {
  name: string;
  members: number;
  desc: string;
  onClick: () => void;
}) {
  const joined = members > 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`查看 ${name} 社区`}
      className="flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors active:bg-white/5"
      style={{ borderColor: X.border }}
    >
      <span
        aria-hidden="true"
        className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] text-[19px] font-bold text-white"
        style={{ background: X_COMM_COLORS[hashOf(name, 43) % X_COMM_COLORS.length] }}
      >
        {name.trim().charAt(0)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-bold" style={{ color: X.text }}>{name}</span>
        <span className="block truncate text-[13px]" style={{ color: X.secondary }}>
          {xCount(members)} 成员 · {desc}
        </span>
      </span>
      <span
        className="flex h-[32px] shrink-0 items-center rounded-full px-4 text-[14px] font-bold"
        style={joined ? { border: '1px solid #536471', color: X.secondary } : { background: X.text, color: X.bg }}
      >
        已加入
      </span>
    </button>
  );
}

/** 机主 NotificationsView 行同款：22px 类型图标 + 主文案 + 帖子预览 + 相对时间；未读蓝底 */
function XNotifRow({
  nick, text, preview, when, unread, onClick,
}: {
  nick: string;
  text: string;
  preview: string;
  when: string;
  unread: boolean;
  onClick: () => void;
}) {
  /** 互动类型从文案推断：赞=粉实心心 / 回复=蓝实心气泡 / 转推=绿循环 / 关注=蓝加人 */
  const isLike = text.includes('赞了');
  const isReply = !isLike && text.includes('回复');
  const isFollow = text.includes('关注');
  const iconColor = isLike ? X.pink : isFollow ? X.blue : isReply ? X.blue : X.green;
  const Icon = isLike ? Heart : isFollow ? UserPlus : isReply ? MessageCircle : Repeat2;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`查看 ${nick} 互动的帖子`}
      className="flex w-full items-start gap-3 border-b px-4 py-3 text-left transition-colors active:bg-white/5"
      style={{ borderColor: X.border, background: unread ? 'rgba(29,155,240,0.08)' : 'transparent' }}
    >
      <Icon
        className="mt-[3px] h-[22px] w-[22px] shrink-0"
        strokeWidth={1.9}
        fill={isLike || isReply ? 'currentColor' : 'none'}
        style={{ color: iconColor }}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] leading-snug" style={{ color: X.text }}>
          <span className="font-bold">{nick}</span> {text}
        </span>
        {preview ? (
          <span className="mt-1 line-clamp-2 block break-words text-[14px] leading-snug" style={{ color: X.secondary }}>
            {preview}
          </span>
        ) : null}
      </span>
      <span className="shrink-0 pt-0.5 text-[12px]" style={{ color: X.secondary }}>{when || '最近'}</span>
    </button>
  );
}

/** 机主 ProfileView 同款：横幅 150px + 骑缝头像 80px + 资料 + 统计 + 帖子/回复/转推/媒体四 tab */
function PeekXProfilePage({
  ctx, posts, taAvatar, taHandle, onBack, onOpenPost, onToast,
}: {
  ctx: PeekPageCtx;
  posts: PeekForumPost[];
  taAvatar: string | null;
  taHandle: string;
  onBack: () => void;
  onOpenPost: (i: number) => void;
  onToast: (m: string) => void;
}) {
  const [ptab, setPtab] = useState<'posts' | 'replies' | 'reposts' | 'media'>('posts');
  const mine = useMemo(() => posts.map((p, i) => ({ p, i })).filter(({ p }) => p.mine), [posts]);
  const replies = useMemo(() => posts.map((p, i) => ({ p, i })).filter(({ p }) => p.taReply), [posts]);
  const reposts = useMemo(() => posts.map((p, i) => ({ p, i })).filter(({ p }) => p.liked), [posts]);
  const h = hashOf(ctx.contact.id, 97);
  const followingN = 87 + (h % 120);
  const followersN = 34 + ((h >>> 3) % 300);
  const joined = `${2021 + (h % 3)} 年 ${(h >>> 5) % 12 + 1} 月加入`;
  const bio =
    [ctx.contact.occupation, ctx.contact.relation, ctx.contact.region].filter(Boolean).join(' · ') ||
    `${ctx.charName} 的小号，偶尔发发疯`;

  /** feed 行（帖子/回复/转推共用） */
  const feed = (list: { p: PeekForumPost; i: number }[]) =>
    list.length === 0 ? (
      <XEmpty text="这个栏目下还没有 TA 的内容" />
    ) : (
      <div>
        {list.map(({ p, i }) => (
          <PeekXFeedPost
            key={`${i}-${p.author}`}
            post={p}
            charName={ctx.charName}
            taHandle={taHandle}
            taAvatar={taAvatar}
            onOpen={() => onOpenPost(i)}
            onNudge={onToast}
          />
        ))}
      </div>
    );

  return (
    <div className="peek-page-in flex h-full w-full flex-col overflow-hidden bg-black" style={{ color: X.text }}>
      {/* 顶栏（机主同款 sticky 毛玻璃：返回 + 名字 + N 帖子 + 搜索圆钮） */}
      <header
        className="flex h-[52px] shrink-0 items-center gap-3 border-b px-4"
        style={{ borderColor: X.border, background: 'rgba(0,0,0,0.78)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' }}
      >
        <button
          type="button"
          aria-label="返回 X 论坛"
          onClick={onBack}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-bold leading-tight">{ctx.charName}</p>
          <p className="text-[13px] leading-tight" style={{ color: X.secondary }}>{mine.length} 帖子</p>
        </div>
        <button
          type="button"
          aria-label="搜索 TA 的主页"
          onClick={() => onToast('TA 的主页搜不了，帖子就在下面')}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
        >
          <Search className="h-[19px] w-[19px]" strokeWidth={1.9} aria-hidden="true" />
        </button>
      </header>

      <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
        {/* 横幅（TA 的壁纸做横幅；没有就深色渐变兜底） */}
        <div className="relative h-[150px] w-full overflow-hidden" style={{ background: 'linear-gradient(135deg,#17303f 0%,#0b0f14 100%)' }}>
          {ctx.wall?.src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ctx.wall.src} alt="" className="h-full w-full object-cover" draggable={false} />
          ) : null}
        </div>

        {/* 头像骑缝 + 右侧操作排（机主同款：··· / 信封 / 已关注胶囊） */}
        <div className="relative z-10 flex items-end justify-between px-4">
          <span
            aria-hidden="true"
            className="-mt-[40px] block h-[80px] w-[80px] overflow-hidden rounded-full bg-white/[0.06] ring-[3px] ring-black"
          >
            {taAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={taAvatar} alt="" className="h-full w-full object-cover" draggable={false} />
            ) : (
              <DefaultAvatar size={80} />
            )}
          </span>
          <div className="flex items-center gap-2 pb-2">
            <button
              type="button"
              aria-label="更多"
              onClick={() => onToast('TA 的主页操作就免了')}
              className="flex h-[34px] w-[34px] items-center justify-center rounded-full transition-colors active:bg-white/10"
              style={{ color: X.text }}
            >
              <MoreHorizontal className="h-[19px] w-[19px]" strokeWidth={1.9} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="私信 TA"
              onClick={() => onToast('TA 的私信在底栏那个信封里')}
              className="flex h-[34px] w-[34px] items-center justify-center rounded-full transition-colors active:bg-white/10"
              style={{ color: X.text }}
            >
              <Mail className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden="true" />
            </button>
            <span
              className="flex h-[34px] shrink-0 items-center rounded-full border px-4 text-[14px] font-bold"
              style={{ borderColor: '#536471', color: X.text }}
            >
              已关注
            </span>
          </div>
        </div>

        {/* 资料区（机主同款：名字 + 徽标 + @handle + bio + 加入时间 + 统计行） */}
        <div className="px-4 pt-2">
          <div className="flex items-center gap-1.5">
            <h1 className="text-[20px] font-extrabold leading-tight">{ctx.charName}</h1>
            <BadgeCheck className="h-4 w-4 shrink-0" style={{ color: X.blue }} aria-hidden="true" />
          </div>
          <p className="mt-0.5 text-[14px]" style={{ color: X.secondary }}>@{taHandle}</p>
          <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-snug">{bio}</p>
          <p className="mt-2 flex items-center gap-1.5 text-[14px]" style={{ color: X.secondary }}>
            <CalendarDays className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
            {joined}
          </p>
          <p className="mt-2 text-[15px]">
            <span className="font-bold">{followingN}</span>
            <span style={{ color: X.secondary }}> 正在关注 · </span>
            <span className="font-bold">{followersN}</span>
            <span style={{ color: X.secondary }}> 关注者</span>
          </p>
        </div>

        {/* 四 tab（机主同款：帖子/回复/转推/媒体，蓝下划线 w-14） */}
        <div className="mt-3 flex items-stretch border-b" style={{ borderColor: X.border }}>
          {([
            { key: 'posts', label: '帖子' },
            { key: 'replies', label: '回复' },
            { key: 'reposts', label: '转推' },
            { key: 'media', label: '媒体' },
          ] as const).map((o) => {
            const active = ptab === o.key;
            return (
              <button
                key={o.key}
                type="button"
                aria-label={o.label}
                aria-pressed={active}
                onClick={() => setPtab(o.key)}
                className="relative flex h-[44px] flex-1 items-center justify-center text-[15px]"
                style={{ color: active ? X.text : X.secondary, fontWeight: active ? 800 : 500 }}
              >
                {o.label}
                {active ? (
                  <span aria-hidden="true" className="absolute bottom-0 left-1/2 h-[4px] w-14 -translate-x-1/2 rounded-full" style={{ background: X.blue }} />
                ) : null}
              </button>
            );
          })}
        </div>

        {/* 内容区 */}
        {ptab === 'posts' ? feed(mine) : ptab === 'replies' ? feed(replies) : ptab === 'reposts' ? feed(reposts) : (
          <div className="px-4 pb-6 pt-8 text-center">
            <div className="grid grid-cols-3 gap-[3px]">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  aria-hidden="true"
                  className="aspect-square rounded-[4px] opacity-40"
                  style={{ background: ['#1a2a33', '#26202a', '#20261f'][i % 3] }}
                />
              ))}
            </div>
            <p className="mt-4 text-[14px]" style={{ color: X.secondary }}>TA 的帖子都没带图，媒体墙空着</p>
          </div>
        )}
      </div>
    </div>
  );
}

export function PeekForumPage({ ctx }: { ctx: PeekPageCtx }) {
  const { posts, cards, busy, bootOk } = useForumFeed(ctx);
  const [toastMsg, showToast] = usePeekToast();
  const [topTab, setTopTab] = useState<'foryou' | 'following'>('foryou');
  const [navTab, setNavTab] = useState<XTab>('home');
  const taAvatar = useTaAvatar(ctx.contact);
  const taHandle = `ta_x_${ctx.contact.id.slice(0, 8)}`;
  /** 整页 thread 详情：正在看的帖子下标（null = 停在列表层） */
  const [threadIdx, setThreadIdx] = useState<number | null>(null);
  /** 搜索词（搜索 tab 客户端过滤：正文/作者/话题） */
  const [query, setQuery] = useState('');
  /** 搜索 tab 的分类页签（机主同款：为你推荐/热门/新闻/体育/娱乐） */
  const [searchTab, setSearchTab] = useState<'foryou' | 'hot' | 'news' | 'sports' | 'ent'>('foryou');
  /** 个人资料整页（顶栏 TA 头像点开；v4.9.83 机主令「个人资料界面与机主共用一套UI」） */
  const [profileOpen, setProfileOpen] = useState(false);
  /** 社区 tab：点开的话题（null = 话题看板；非 null = 该话题的帖子流） */
  const [communityTopic, setCommunityTopic] = useState<string | null>(null);
  /** 私信 tab：点开的会话（null = 会话列表；非 null = 有 taReply 的帖子下标） */
  const [dmIdx, setDmIdx] = useState<number | null>(null);
  /** 旧缓存回落：apps.forum 通用卡的详情抽屉（现状代码保留） */
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  const usingPosts = posts.length > 0;
  const openPost = threadIdx !== null ? posts[threadIdx] : undefined;
  const openDm = dmIdx !== null ? posts[dmIdx] : undefined;
  const openCard = openIdx !== null ? (cards[openIdx] ?? null) : null;
  const openStats = openCard ? xStats(openCard.title, openIdx as number) : null;

  /** 搜索分类过滤（新闻/体育/娱乐按话题词匹配，没匹配就整流展示——保持页面活着） */
  const searchCatFeed = useMemo(() => {
    const all = posts.map((p, i) => ({ p, i }));
    if (searchTab === 'foryou') return all;
    if (searchTab === 'hot') {
      return [...all].sort(
        (a, b) => xPostStats(`${b.p.author}|${b.p.text}`).likes - xPostStats(`${a.p.author}|${a.p.text}`).likes,
      );
    }
    const re = searchTab === 'news' ? /新闻|时政|社会|热点/ : searchTab === 'sports' ? /体育|运动|球|健身/ : /娱乐|追星|明星|剧|电影/;
    const hit = all.filter(({ p }) => re.test(p.topic || '') || re.test(p.text));
    return hit.length > 0 ? hit : all;
  }, [posts, searchTab]);

  const refresh = useCallback(() => {
    setThreadIdx(null);
    setCommunityTopic(null);
    setDmIdx(null);
    setOpenIdx(null);
    setProfileOpen(false);
    ctx.onRefresh('forum');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.onRefresh]);

  /** 关注圈：TA 点过赞 / 回过 / 自己发的（「关注」tab 只看这些） */
  const following = useMemo(
    () => posts.map((p, i) => ({ p, i })).filter(({ p }) => p.mine || p.liked || p.taReply),
    [posts]
  );

  /** 话题分组统计（社区 tab 看板：话题 → 条数 + 样帖） */
  const topics = useMemo(() => {
    const m = new Map<string, { topic: string; count: number; sample: string }>();
    for (const p of posts) {
      const key = p.topic || '其他';
      const cur = m.get(key);
      if (cur) cur.count += 1;
      else m.set(key, { topic: key, count: 1, sample: p.text });
    }
    return [...m.values()];
  }, [posts]);

  /** 社区话题过滤后的帖子流 */
  const topicFeed = useMemo(
    () =>
      communityTopic === null
        ? []
        : posts.map((p, i) => ({ p, i })).filter(({ p }) => (p.topic || '其他') === communityTopic),
    [posts, communityTopic]
  );

  /** 搜索结果（客户端过滤：正文 / 作者 / 话题，大小写不敏感） */
  const results = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^#/, '');
    if (!q) return [];
    return posts
      .map((p, i) => ({ p, i }))
      .filter(
        ({ p }) =>
          p.text.toLowerCase().includes(q) ||
          p.author.toLowerCase().includes(q) ||
          (p.topic || '').toLowerCase().includes(q)
      );
  }, [posts, query]);

  /** 通知列表（mine 帖被赞/被回 + taReply 帖作者互动；点击跳对应 thread） */
  const notifs = useMemo(() => (usingPosts ? xNotifsOf(posts) : []), [posts, usingPosts]);

  /** 私信列表（有 taReply 的帖子 → 与作者的会话） */
  const dms = useMemo(() => posts.map((p, i) => ({ p, i })).filter(({ p }) => p.taReply), [posts]);

  /** 通用 feed 渲染（为你推荐 / 关注 / 话题过滤 / 搜索结果共用） */
  const renderFeed = (list: { p: PeekForumPost; i: number }[]) =>
    list.length === 0 ? (
      <XEmpty text="这里没刷到 TA 的帖子" />
    ) : (
      <div>
        {list.map(({ p, i }) => (
          <PeekXFeedPost
            key={`${i}-${p.author}`}
            post={p}
            charName={ctx.charName}
            taHandle={taHandle}
            taAvatar={taAvatar}
            onOpen={() => setThreadIdx(i)}
            onNudge={showToast}
          />
        ))}
        <p className="py-6 text-center text-[13px]" style={{ color: X.secondary }}>已经到底啦</p>
      </div>
    );

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-black pt-[54px]" style={{ color: X.text }}>
      {openPost ? (
        /* 整页帖子详情（v4.9.81 机主令「抽屉改独立页」：黑底同款 thread 页） */
        <PeekXThreadPage
          post={openPost}
          charName={ctx.charName}
          taHandle={taHandle}
          taAvatar={taAvatar}
          onBack={() => setThreadIdx(null)}
          onNudge={showToast}
        />
      ) : openDm ? (
        /* 私信聊天页（机主 dms.tsx DmThread 同款：可以真的回复私信，LLM 驱动 + aware 察觉徽章） */
        <PeekXChatPage
          ctx={ctx}
          post={openDm}
          charName={ctx.charName}
          taAvatar={taAvatar}
          taHandle={taHandle}
          onBack={() => setDmIdx(null)}
          onNudge={showToast}
        />
      ) : profileOpen ? (
        /* 个人资料整页（v4.9.83 机主令：机主 ProfileView 同款） */
        <PeekXProfilePage
          ctx={ctx}
          posts={posts}
          taAvatar={taAvatar}
          taHandle={taHandle}
          onBack={() => setProfileOpen(false)}
          onOpenPost={(i) => {
            setProfileOpen(false);
            setThreadIdx(i);
          }}
          onToast={showToast}
        />
      ) : (
        <>
      {/* 顶栏（机主 X 官方规格：左 TA 头像=点开个人资料 | 中 X wordmark=返回 TA 主屏 | 右「刷新」描边胶囊） */}
      <header className="flex h-[46px] shrink-0 items-center justify-between px-4">
        <button
          type="button"
          aria-label={`查看${ctx.charName}的个人资料`}
          onClick={() => setProfileOpen(true)}
          className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full"
        >
          {taAvatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={taAvatar} alt="" className="h-full w-full object-cover" />
          ) : (
            <DefaultAvatar size={36} />
          )}
        </button>
        <button
          type="button"
          aria-label="返回 TA 的主屏"
          title="返回"
          onClick={ctx.onBack}
          className="flex h-[46px] w-[46px] items-center justify-center rounded-full transition-colors active:bg-white/5"
        >
          <XLogoMark size={26} />
        </button>
        <button
          type="button"
          aria-label="换一批 TA 的帖子"
          disabled={busy}
          onClick={refresh}
          className="flex h-[32px] shrink-0 items-center justify-center rounded-full border px-3 transition-opacity active:opacity-60 disabled:opacity-50"
          style={{ borderColor: '#536471', color: X.text }}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </header>

      {/* tab 行（机主同款：「为你推荐|关注」左对齐 + 蓝色圆头下划线 + 右侧＋号） */}
      {navTab === 'home' ? (
        <div
          className="flex shrink-0 items-center border-b"
          style={{
            borderColor: X.border,
            minHeight: 46,
            background: 'rgba(0,0,0,0.78)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
          }}
        >
          {(['foryou', 'following'] as const).map((k) => {
            const active = topTab === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setTopTab(k)}
                aria-pressed={active}
                className="relative flex h-[46px] shrink-0 items-center px-5 text-[15px]"
                style={{ color: active ? X.text : X.secondary, fontWeight: active ? 700 : 500 }}
              >
                {k === 'foryou' ? '为你推荐' : '关注'}
                {active ? (
                  <span aria-hidden="true" className="absolute bottom-0 left-1/2 h-[4px] w-12 -translate-x-1/2 rounded-full" style={{ background: X.blue }} />
                ) : null}
              </button>
            );
          })}
          <button
            type="button"
            aria-label="添加分类标签"
            onClick={() => showToast('只能看 TA 的帖子，加不了话题')}
            className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
            style={{ color: X.secondary }}
          >
            <Plus className="h-[22px] w-[22px]" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* 帖子流 / 搜索 / 社区 / 通知 / 私信（v4.9.81 五 tab 全部可点） */}
      <div className="relative min-h-0 flex-1">
        <div className="no-scrollbar h-full overflow-y-auto overscroll-contain">
          {navTab === 'home' ? (
            usingPosts ? (
              topTab === 'foryou' ? (
                renderFeed(posts.map((p, i) => ({ p, i })))
              ) : following.length > 0 ? (
                renderFeed(following)
              ) : (
                <XEmpty
                  text="TA 关注的圈子还没刷到动态，TA 点过赞/回过的都在「为你推荐」里"
                  actionLabel="回「为你推荐」"
                  onAction={() => setTopTab('foryou')}
                />
              )
            ) : busy && cards.length === 0 ? (
              <div aria-label="加载中">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="flex gap-3 border-b px-4 pb-4 pt-3" style={{ borderColor: X.border }}>
                    <div aria-hidden="true" className="h-10 w-10 shrink-0 animate-pulse rounded-full" style={{ background: X.border }} />
                    <div className="flex-1 space-y-2 pt-1">
                      <div aria-hidden="true" className="h-3 w-32 animate-pulse rounded-full" style={{ background: X.border }} />
                      <div aria-hidden="true" className="h-3 w-full animate-pulse rounded-full" style={{ background: X.border }} />
                      <div aria-hidden="true" className="h-3 w-2/3 animate-pulse rounded-full" style={{ background: X.border }} />
                    </div>
                  </div>
                ))}
                <p className="py-4 text-center text-[13px]" style={{ color: X.secondary }}>
                  正在翻 TA 在 X 论坛的帖子…
                </p>
              </div>
            ) : cards.length === 0 ? (
              <XEmpty
                text={bootOk ? '还没刷到 TA 的帖子（上次生成可能失败了）' : 'TA 的手机内容还没有生成成功，回 TA 的主屏重新生成再来看'}
                actionLabel={bootOk ? '点刷新再试一次' : undefined}
                onAction={bootOk ? refresh : undefined}
              />
            ) : (
              /* 旧缓存回落：apps.forum 通用卡渲染（现状代码） */
              <div>
                {cards.map((c, i) => (
                  <PeekXPost
                    key={i}
                    card={c}
                    index={i}
                    charName={ctx.charName}
                    handle={taHandle}
                    avatar={taAvatar}
                    onOpen={() => setOpenIdx(i)}
                    onNudge={showToast}
                  />
                ))}
                <p className="py-6 text-center text-[13px]" style={{ color: X.secondary }}>已经到底啦</p>
              </div>
            )
          ) : navTab === 'search' ? (
            usingPosts ? (
              /* 搜索界面（v4.9.83 机主令：机主 SearchView 同款——TA 头像 + 搜索胶囊 + 齿轮 + 分类页签 + 趋势榜） */
              <div>
                {/* 吸顶区：TA 头像 32 + 搜索胶囊 + 设置齿轮（blur 12px 毛玻璃） */}
                <div
                  className="sticky top-0 z-20 border-b px-3 pb-1 pt-2"
                  style={{ borderColor: X.border, background: 'rgba(0,0,0,0.78)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' }}
                >
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={`查看${ctx.charName}的个人资料`}
                      onClick={() => setProfileOpen(true)}
                      className="h-8 w-8 shrink-0 overflow-hidden rounded-full"
                    >
                      {taAvatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={taAvatar} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <DefaultAvatar size={32} />
                      )}
                    </button>
                    <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full px-3" style={{ background: '#202327' }}>
                      <Search className="h-[18px] w-[18px] shrink-0" style={{ color: X.secondary }} strokeWidth={2.2} aria-hidden="true" />
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="搜索X论坛"
                        aria-label="搜索 TA 刷过的帖子"
                        className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[#536471]"
                        style={{ color: X.text }}
                      />
                      {query ? (
                        <button
                          type="button"
                          aria-label="清空搜索"
                          onClick={() => setQuery('')}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
                          style={{ color: X.secondary }}
                        >
                          <XCircle className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      aria-label="搜索设置"
                      onClick={() => showToast('TA 的搜索设置改不了')}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
                      style={{ color: X.secondary }}
                    >
                      <Settings className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
                    </button>
                  </div>
                  {/* 分类页签（机主同款：为你推荐/热门/新闻/体育/娱乐，蓝下划线 w-12） */}
                  <div className="mt-1 flex items-stretch border-b pb-0" style={{ borderColor: X.border }}>
                    {([
                      { key: 'foryou', label: '为你推荐' },
                      { key: 'hot', label: '热门' },
                      { key: 'news', label: '新闻' },
                      { key: 'sports', label: '体育' },
                      { key: 'ent', label: '娱乐' },
                    ] as const).map((o) => {
                      const active = searchTab === o.key;
                      return (
                        <button
                          key={o.key}
                          type="button"
                          aria-label={o.label}
                          aria-pressed={active}
                          onClick={() => setSearchTab(o.key)}
                          className="relative flex h-[44px] shrink-0 items-center justify-center px-4 text-[15px]"
                          style={{ color: active ? X.text : X.secondary, fontWeight: active ? 700 : 500 }}
                        >
                          {o.label}
                          {active ? (
                            <span aria-hidden="true" className="absolute bottom-0 left-1/2 h-[4px] w-12 -translate-x-1/2 rounded-full" style={{ background: X.blue }} />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {query.trim() === '' ? (
                  searchTab === 'foryou' ? (
                    /* 趋势榜（机主同款趋势行：排名 + 论坛热议 + #话题 + N 条帖子） */
                    <div>
                      {topics.map((t, idx) => (
                        <button
                          key={t.topic}
                          type="button"
                          onClick={() => {
                            setCommunityTopic(t.topic);
                            setNavTab('communities');
                          }}
                          aria-label={`查看话题 ${t.topic}`}
                          className="flex w-full items-start gap-3 border-b px-4 py-3 text-left transition-colors active:bg-white/5"
                          style={{ borderColor: X.border }}
                        >
                          <span className="w-6 shrink-0 text-[15px] font-extrabold leading-6" style={{ color: X.text }}>
                            {idx + 1}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[13px] leading-4" style={{ color: X.secondary }}>论坛热议</span>
                            <span className="mt-1 block truncate text-[15px] font-bold" style={{ color: X.text }}>#{t.topic}#</span>
                            <span className="mt-0.5 block text-[13px]" style={{ color: X.secondary }}>{t.count} 条帖子 · TA 刷到过</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    /* 分类页签的帖子流（热门=按点赞排序 / 新闻体育娱乐=话题过滤） */
                    renderFeed(searchCatFeed)
                  )
                ) : results.length === 0 ? (
                  <XEmpty text={`没搜到和「${query.trim()}」相关的帖子`} />
                ) : (
                  <div>
                    <p className="border-b px-4 py-2.5 text-[13px] font-bold" style={{ borderColor: X.border, color: X.text }}>
                      帖子与作者 · {results.length} 条
                    </p>
                    {renderFeed(results)}
                  </div>
                )}
              </div>
            ) : (
              <XEmpty text={X_TAB_EMPTY.search} actionLabel="回主页" onAction={() => setNavTab('home')} />
            )
          ) : navTab === 'communities' ? (
            usingPosts ? (
              communityTopic === null ? (
                /* 板块界面（v4.9.83 机主令：机主 CommunitiesView 同款——PageHead「社区」+ 我的社区/发现社区 + CommunityRow） */
                <div>
                  <XPageHead
                    title="社区"
                    right={
                      <button
                        type="button"
                        aria-label="社区设置"
                        onClick={() => showToast('TA 的社区设置改不了')}
                        className="flex h-9 w-9 items-center justify-center rounded-full transition-colors active:bg-white/10"
                        style={{ color: X.secondary }}
                      >
                        <Settings className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
                      </button>
                    }
                  />
                  <p className="px-4 pb-1 pt-4 text-[17px] font-extrabold" style={{ color: X.text }}>我的社区</p>
                  {topics.slice(0, 3).map((t) => (
                    <XCommunityRow
                      key={`mine-${t.topic}`}
                      name={`${t.topic}圈`}
                      members={1200 + hashOf(t.topic, 51) % 86000}
                      desc={`TA 刷到过 ${t.count} 条`}
                      onClick={() => setCommunityTopic(t.topic)}
                    />
                  ))}
                  <p className="px-4 pb-1 pt-4 text-[17px] font-extrabold" style={{ color: X.text }}>发现社区</p>
                  {topics.slice(3).map((t) => (
                    <XCommunityRow
                      key={`find-${t.topic}`}
                      name={`${t.topic}圈`}
                      members={300 + hashOf(t.topic, 53) % 4200}
                      desc={`${t.sample.slice(0, 12)}…`}
                      onClick={() => setCommunityTopic(t.topic)}
                    />
                  ))}
                  {topics.length <= 3 ? (
                    <XCommunityRow
                      name="恋爱日常"
                      members={86400 + hashOf('恋爱日常', 57) % 120000}
                      desc="晒 TA 和机主同款幸福的都聚集在这"
                      onClick={() => setCommunityTopic('恋爱')}
                    />
                  ) : null}
                </div>
              ) : (
                /* 版块页（机主 CommunityPage 同款：吸顶 back + 版名 + 成员·帖数 + 加入胶囊 + 帖子流） */
                <div>
                  <div
                    className="sticky top-0 z-20 flex items-center gap-2 border-b px-3 py-2.5"
                    style={{
                      borderColor: X.border,
                      background: 'rgba(0,0,0,0.6)',
                      backdropFilter: 'blur(8px)',
                      WebkitBackdropFilter: 'blur(8px)',
                    }}
                  >
                    <button
                      type="button"
                      aria-label="返回社区看板"
                      onClick={() => setCommunityTopic(null)}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10"
                      style={{ color: X.text }}
                    >
                      <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
                    </button>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[18px] font-bold leading-tight" style={{ color: X.text }}>
                        {communityTopic}圈
                      </span>
                      <span className="block text-[12px] leading-tight" style={{ color: X.secondary }}>
                        {xCount(1200 + hashOf(communityTopic, 51) % 86000)} 成员 · {topicFeed.length} 帖
                      </span>
                    </span>
                    <span
                      className="flex h-[32px] shrink-0 items-center rounded-full px-4 text-[14px] font-bold"
                      style={{ border: '1px solid #536471', color: X.secondary }}
                    >
                      已加入
                    </span>
                  </div>
                  {renderFeed(topicFeed)}
                </div>
              )
            ) : (
              <XEmpty text={X_TAB_EMPTY.communities} actionLabel="回主页" onAction={() => setNavTab('home')} />
            )
          ) : navTab === 'notifications' ? (
            usingPosts ? (
              /* 通知界面（v4.9.83 机主令：机主 NotificationsView 同款——PageHead「通知」+ 类型图标行 + 未读蓝底） */
              notifs.length === 0 ? (
                <div>
                  <XPageHead title="通知" />
                  <XEmpty text="TA 没什么新通知" />
                </div>
              ) : (
                <div>
                  <XPageHead title="通知" />
                  {notifs.map((n, idx) => (
                    <XNotifRow
                      key={n.key}
                      nick={n.nick}
                      text={n.text}
                      preview={n.preview}
                      when={n.when}
                      unread={idx < 2}
                      onClick={() => setThreadIdx(n.idx)}
                    />
                  ))}
                </div>
              )
            ) : (
              <XEmpty text={X_TAB_EMPTY.notifications} actionLabel="回主页" onAction={() => setNavTab('home')} />
            )
          ) : usingPosts ? (
            /* 私信界面（v4.9.83 机主令：机主 DmsView 同款——PageHead「私信」+ 齿轮 + 会话行 48px 头像） */
            dms.length === 0 ? (
              <div>
                <XPageHead
                  title="私信"
                  right={
                    <button
                      type="button"
                      aria-label="私信设置"
                      onClick={() => showToast('TA 的私信设置就不动啦')}
                      className="flex h-9 w-9 items-center justify-center rounded-full transition-colors active:bg-white/10"
                      style={{ color: X.secondary }}
                    >
                      <Settings className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
                    </button>
                  }
                />
                <XEmpty text="TA 没在谁的帖子下聊起来，私信箱空空的" />
              </div>
            ) : (
              <div>
                <XPageHead
                  title="私信"
                  right={
                    <button
                      type="button"
                      aria-label="私信设置"
                      onClick={() => showToast('TA 的私信设置就不动啦')}
                      className="flex h-9 w-9 items-center justify-center rounded-full transition-colors active:bg-white/10"
                      style={{ color: X.secondary }}
                    >
                      <Settings className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
                    </button>
                  }
                />
                {dms.map(({ p, i }) => (
                  <button
                    key={`dm-${i}`}
                    type="button"
                    onClick={() => setDmIdx(i)}
                    aria-label={`查看与 ${p.author} 的私信`}
                    className="flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors active:bg-white/5"
                    style={{ borderColor: X.border }}
                  >
                    <XInitialAvatar name={p.author} size={48} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate text-[15px] font-bold" style={{ color: X.text }}>{p.author}</span>
                        <span className="shrink-0 text-[12px]" style={{ color: X.secondary }}>{p.when || '最近'}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[14px]" style={{ color: X.secondary }}>TA：{p.taReply}</span>
                    </span>
                  </button>
                ))}
              </div>
            )
          ) : (
            <XEmpty text={X_TAB_EMPTY.dms} actionLabel="回主页" onAction={() => setNavTab('home')} />
          )}
        </div>

        {/* 发布 FAB（机主同款右下蓝圆 + 白编辑笔；点了提示 TA 的账号发不了） */}
        {navTab === 'home' && topTab === 'foryou' && !busy ? (
          <button
            type="button"
            aria-label="发布帖子"
            onClick={() => showToast('TA 的账号只能看，发不了帖')}
            className="absolute bottom-4 right-4 z-40 flex h-[56px] w-[56px] items-center justify-center rounded-full text-white shadow-[0_4px_16px_rgba(0,0,0,0.25)] transition-transform active:scale-90"
            style={{ background: X.blue }}
          >
            <PenLine className="h-[26px] w-[26px]" strokeWidth={2.1} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* 底部五键（机主同款：纯图标无标签，选中白实心/未选灰；五 tab 全部可点） */}
      <nav
        aria-label="TA 的 X 论坛导航"
        className="flex shrink-0 items-stretch justify-around border-t pb-[16px]"
        style={{ borderColor: X.border, background: X.bg }}
      >
        {X_TABS.map((o) => {
          const active = navTab === o.key;
          return (
            <button
              key={o.key}
              type="button"
              aria-label={o.label}
              aria-pressed={active}
              onClick={() => {
                setNavTab(o.key);
                setThreadIdx(null);
                if (o.key === 'home') {
                  setTopTab('foryou');
                  setCommunityTopic(null);
                }
              }}
              className="relative flex w-full items-center justify-center"
              style={{ color: active ? X.text : X.secondary, height: 46 }}
            >
              {o.key === 'home' ? (
                <House className="h-[25px] w-[25px]" strokeWidth={1.9} fill={active ? 'currentColor' : 'none'} />
              ) : o.key === 'search' ? (
                <Search className="h-[25px] w-[25px]" strokeWidth={1.9} />
              ) : o.key === 'communities' ? (
                <XSpacesIcon filled={active} />
              ) : o.key === 'notifications' ? (
                <Bell className="h-[25px] w-[25px]" strokeWidth={1.9} fill={active ? 'currentColor' : 'none'} />
              ) : (
                <Mail className="h-[25px] w-[25px]" strokeWidth={1.9} fill={active ? 'currentColor' : 'none'} />
              )}
            </button>
          );
        })}
      </nav>

      {/* 旧缓存回落的帖子详情抽屉（apps.forum 通用卡；现状代码保留） */}
      <PeekSheet
        open={openIdx !== null}
        onClose={() => setOpenIdx(null)}
        ariaLabel="帖子详情"
        cardClassName="bg-black ring-1 ring-[#2f3336]"
        cardStyle={{ boxShadow: '0 10px 36px rgba(0,0,0,0.65)' }}
      >
        {openCard && openStats && (
          <>
            {/* 主帖名行：头像 + 名字 + 关注黑胶囊 */}
            <div className="flex items-start gap-3">
              <span aria-hidden="true" className="inline-block h-12 w-12 shrink-0 overflow-hidden rounded-full bg-white/[0.06]">
                {taAvatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={taAvatar} alt="" className="h-full w-full object-cover" />
                ) : (
                  <DefaultAvatar size={48} />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[15px] font-bold" style={{ color: X.text }}>
                    {ctx.charName}
                  </span>
                  <button
                    type="button"
                    onClick={() => showToast('别替 TA 关注别人')}
                    className="shrink-0 rounded-full px-3.5 py-1 text-[12px] font-bold transition active:opacity-60"
                    style={{ background: X.text, color: X.bg }}
                  >
                    关注
                  </button>
                </div>
                <p className="mt-0.5 truncate text-[14px]" style={{ color: X.secondary }}>@{taHandle}</p>
              </div>
            </div>
            {(openCard.tag || '').includes('回帖') ? (
              <p className="mt-2 text-[14px]" style={{ color: X.secondary }}>回复了一条帖子</p>
            ) : null}
            {openCard.title ? (
              <p className="mt-2 text-[17px] font-bold leading-[1.35]" style={{ color: X.text }}>{openCard.title}</p>
            ) : null}
            <p className="mt-1 whitespace-pre-wrap break-words text-[17px] leading-[1.42]" style={{ color: X.text }}>
              {openCard.text}
            </p>
            {/* 官方元数据行：时间 · 浏览量 */}
            <p className="mt-3 text-[13px]" style={{ color: X.secondary }}>
              {openCard.when || '刚刚'} · {xCount(openStats.views)} 次浏览
            </p>
            {/* 互动行（thread 详情同款：回复/转推/点赞/浏览） */}
            <div className="mt-3 flex items-center justify-between border-t pt-1" style={{ borderColor: X.border }} aria-hidden="true">
              <span className="flex items-center gap-[3px] p-[6px]" style={{ color: X.secondary }}>
                <MessageCircle className="h-4 w-4" strokeWidth={1.9} />
                <span className="text-[14px] leading-none">{xCount(openStats.replies)}</span>
              </span>
              <span className="flex items-center gap-[3px] p-[6px]" style={{ color: X.green }}>
                <Repeat2 className="h-4 w-4" strokeWidth={1.9} />
                <span className="text-[14px] leading-none">{xCount(openStats.reposts)}</span>
              </span>
              <span className="flex items-center gap-[3px] p-[6px]" style={{ color: X.pink }}>
                <Heart className="h-4 w-4" strokeWidth={1.9} />
                <span className="text-[14px] leading-none">{xCount(openStats.likes)}</span>
              </span>
              <span className="flex items-center gap-[3px] p-[6px]" style={{ color: X.secondary }}>
                <BarChart3 className="h-4 w-4" strokeWidth={1.9} />
                <span className="text-[14px] leading-none">{xCount(openStats.views)}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpenIdx(null)}
              className="mt-4 w-full rounded-full py-2.5 text-[16px] font-bold transition active:scale-[0.98]"
              style={{ background: X.text, color: X.bg }}
            >
              完成
            </button>
          </>
        )}
      </PeekSheet>
        </>
      )}

      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}
