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
 *   #2f3336 分隔线 + 品牌蓝 #1d9bf0）：顶栏（TA 头像 | X wordmark=返回 | 刷新描边胶囊）+
 *   「为你推荐|关注」tab 行（蓝色圆头下划线 + ＋号）+ feed 帖子流（48px 头像 + 名行 + 回帖
 *   小字 + 加粗标题首行 + 17px 正文 + 回复/转推/点赞/浏览互动行）+ 右下发布 FAB（点了提示
 *   发不了）+ 底部五键黑底图标 tab（主页/搜索/社区/通知/私信，其余 tab 空态）。
 *
 * 数据与行为（三页一致）：内容来自内容包 pack.apps（LLM 按 TA 人设生成）；cards 为空且
 * 内容包已生成过时自动 onRefreshApp(appId) 懒生成一次（useRef 防重）；生成中显示各 App
 * 同款骨架屏；空态给「点刷新再试一次」卡；每条记录都能点开 SheetShell 底部抽屉看全文
 * （title + when/tag + text + 完成钮）。页面根自带 pt-[54px] 顶垫（全局状态栏高 54px
 * 悬浮最上层，根背景从 y=0 铺满）。无 emoji，图标一律 lucide-react；页底小字注明内容
 * 由 AI 按 TA 人设生成。
 */

import {
  useCallback, useEffect, useMemo, useRef, useState,
  type CSSProperties, type ReactNode,
} from 'react';
import { motion } from 'framer-motion';
import {
  ArrowUpRight, BarChart3, Bell, BookMarked, BookOpen, ChevronLeft, ChevronRight, CircleUserRound,
  Compass, FolderPlus, FolderUp, Globe, Heart, History as HistoryIcon, House, Lock, Mail, MessageCircle,
  MoreHorizontal, PawPrint, PenLine, Plus, RefreshCw, Repeat2, Search, Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { BackToHome } from '@/components/ios/BackToHome';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { SheetShell } from '@/components/apps/notes/notes-ui';
import { avatarFor, type ContactRecord } from '@/lib/contacts';
import type { PeekAppCard } from '@/lib/phone-peek';
import type { PeekPageCtx } from './pages';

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
// 浏览器（机主浏览器同款：玻璃顶栏 + 起始页罗盘/快速访问 + 底部六键工具栏）
// ============================================================================

/** 快捷网站瓦片（同机主 QUICK_LINKS 四件） */
const PEEK_QUICK_LINKS: { name: string; icon: LucideIcon }[] = [
  { name: '维基百科', icon: BookOpen },
  { name: '必应', icon: Globe },
  { name: '百度', icon: PawPrint },
  { name: '搜狗', icon: Search },
];

/** 搜索引擎分段（视觉齐全即可；TA 的默认引擎按联系人哈希取一个，是 TA 自己的设置） */
const PEEK_ENGINES = ['百度', '搜狗', '必应'] as const;

/** 记录行图标启发式：带搜索口吻的标题（怎么/为什么/推荐…）用放大镜，其余用地球 */
function isSearchTitle(t: string): boolean {
  return /怎么|为什么|如何|是什么|值得|推荐|排行|攻略|教程|区别|可以吗|是不是/.test(t);
}

/** 底部工具栏按钮（照机主 ToolButton：44px 圆钮，禁用态灰） */
function BrowserToolBtn({
  label, onClick, disabled = false, children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-11 w-11 items-center justify-center rounded-full transition-[opacity,transform] duration-150 active:scale-90 active:opacity-50 ${
        disabled ? 'text-foreground/35' : 'text-foreground'
      }`}
    >
      {children}
    </button>
  );
}

export function PeekBrowserPage({ ctx }: { ctx: PeekPageCtx }) {
  const { cards, busy, bootOk } = useAppCards(ctx, 'browser');
  const [toastMsg, showToast] = usePeekToast();
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const engine = PEEK_ENGINES[hashOf(ctx.contact.id, 11) % PEEK_ENGINES.length];
  const openCard = openIdx !== null ? (cards[openIdx] ?? null) : null;

  const refresh = useCallback(() => {
    setOpenIdx(null);
    ctx.onRefreshApp('browser');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.onRefreshApp]);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-background pt-[54px] text-foreground">
      {/* 顶部地址栏区（机主同款玻璃顶栏：返回键 + 圆角地址胶囊 + 引擎分段） */}
      <header className="shrink-0 border-b border-white/60 bg-white/60 shadow-[0_8px_28px_rgba(17,24,39,0.07)] backdrop-blur-2xl dark:border-white/[0.09] dark:bg-white/[0.06]">
        <div className="flex items-center gap-2 px-4 pt-0.5">
          <BackToHome className="static! shrink-0" onClick={ctx.onBack} />
          {/* 地址胶囊：TA 的浏览器只能看不能逛（机主同款胶囊视觉，点了给提示） */}
          <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-white/60 px-3.5 shadow-sm ring-1 ring-white/70 backdrop-blur-xl dark:bg-white/[0.08] dark:ring-white/[0.1]">
            <button
              type="button"
              aria-label="地址栏（只能看 TA 的浏览记录）"
              onClick={() => showToast('TA 的浏览记录只能看，不能逛')}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
              <Lock className="h-3 w-3 shrink-0 text-muted-foreground" strokeWidth={2.5} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-[15px] text-muted-foreground">搜索或输入网站名称</span>
            </button>
            {/* Safari 风：胶囊内右侧内嵌刷新钮（=换一批 TA 的足迹） */}
            <button
              type="button"
              aria-label="换一批 TA 的浏览记录"
              disabled={busy}
              onClick={refresh}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground active:opacity-60 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 搜索引擎分段控件（机主同款胶囊；TA 的默认引擎高亮，改不了） */}
        <div className="flex justify-center pb-2.5 pt-1.5">
          <div
            aria-label={`TA 的默认搜索引擎：${engine}`}
            className="flex rounded-full bg-white/60 p-[3px] shadow-sm ring-1 ring-white/70 backdrop-blur-xl dark:bg-white/[0.08] dark:ring-white/[0.1]"
          >
            {PEEK_ENGINES.map((name) => (
              <span
                key={name}
                aria-hidden="true"
                className={`rounded-full px-4 py-[5px] text-[12px] font-medium leading-none ${
                  name === engine ? 'bg-foreground text-background shadow-sm' : 'text-muted-foreground'
                }`}
              >
                {name}
              </span>
            ))}
          </div>
        </div>
      </header>

      {/* 内容区（机主起始页 + TA 的足迹） */}
      <main className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="flex flex-col items-center px-6 pb-8 pt-8">
          {/* 罗盘 + 标题（机主起始页同款，入场阶梯动画） */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.32, 0.72, 0, 1] }}
            className="flex flex-col items-center gap-3.5"
          >
            <div className="flex h-[64px] w-[64px] items-center justify-center rounded-[22%] bg-white/60 shadow-[0_10px_24px_-14px_rgba(17,24,39,0.25)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
              <Compass className="h-8 w-8 text-foreground/75" strokeWidth={1.4} aria-hidden="true" />
            </div>
            <div className="text-[28px] font-bold tracking-tight">浏览器</div>
            <div className="text-[13px] text-muted-foreground">TA 搜过什么、看过什么，都在下面的足迹里</div>
          </motion.div>

          {/* 快速访问（机主同款瓦片宫格；点了提示只能看） */}
          <motion.nav
            aria-label="快速访问"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08, duration: 0.45, ease: [0.32, 0.72, 0, 1] }}
            className="mt-9 w-full max-w-[320px]"
          >
            <p className="mb-3 px-1 text-[13px] font-semibold tracking-wide text-muted-foreground">快速访问</p>
            <div className="grid grid-cols-4 gap-3">
              {PEEK_QUICK_LINKS.map((link) => (
                <button
                  key={link.name}
                  type="button"
                  onClick={() => showToast('TA 的浏览记录只能看，不能逛')}
                  className="flex min-h-[44px] flex-col items-center gap-1.5 rounded-[12px] transition-transform active:scale-95"
                >
                  <span
                    aria-hidden="true"
                    className="flex h-[54px] w-[54px] items-center justify-center rounded-[16px] bg-white/60 shadow-[0_6px_14px_-8px_rgba(17,24,39,0.18)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]"
                  >
                    <link.icon className="h-[22px] w-[22px] text-foreground/70" strokeWidth={1.6} />
                  </span>
                  <span className="max-w-full truncate text-[11px] text-foreground">{link.name}</span>
                </button>
              ))}
            </div>
          </motion.nav>

          {/* TA 的足迹（主体记录列表，行样式对齐机主书签/历史记录列表） */}
          <section aria-label="TA 的足迹" className="mt-8 w-full max-w-[400px]">
            <div className="mb-3 flex items-center justify-between gap-2 px-1">
              <p className="text-[13px] font-semibold tracking-wide text-muted-foreground">
                TA 的足迹{cards.length > 0 ? ` · ${cards.length} 条` : ''}
              </p>
              <button
                type="button"
                aria-label="换一批 TA 的浏览记录"
                disabled={busy}
                onClick={refresh}
                className="flex shrink-0 items-center gap-1 rounded-full bg-white/60 px-3 py-1.5 text-[12px] font-medium text-[#a17207] shadow-sm ring-1 ring-white/70 backdrop-blur-xl transition active:scale-95 disabled:opacity-50 dark:bg-white/[0.08] dark:text-[#ffd35c] dark:ring-white/[0.1]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} aria-hidden="true" />
                换一批
              </button>
            </div>

            {busy && cards.length === 0 ? (
              <div aria-label="正在生成内容">
                <ul className="flex flex-col gap-1.5">
                  {[0, 1, 2, 3].map((i) => (
                    <li
                      key={i}
                      className="flex items-center gap-3 rounded-[14px] bg-white/60 px-3 py-2.5 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]"
                    >
                      <span aria-hidden="true" className="h-8 w-8 shrink-0 animate-pulse rounded-[8px] bg-black/10 dark:bg-white/15" />
                      <span className="min-w-0 flex-1">
                        <span aria-hidden="true" className="block h-3.5 w-2/3 animate-pulse rounded-full bg-black/10 dark:bg-white/15" />
                        <span aria-hidden="true" className="mt-1.5 block h-3 w-full animate-pulse rounded-full bg-black/[0.07] dark:bg-white/10" />
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
                  <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                  AI 正在翻 TA 的浏览记录…
                </p>
              </div>
            ) : cards.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-[14px] bg-white/60 px-6 py-8 text-center shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
                <Globe className="h-9 w-9 text-muted-foreground/60" strokeWidth={1.6} aria-hidden="true" />
                <p className="text-[15px] font-medium text-foreground/70">
                  {bootOk ? '还没翻到 TA 的足迹' : 'TA 的手机内容还没有生成成功'}
                </p>
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  {bootOk ? '上次生成可能失败了，点下面的按钮再试一次' : '回 TA 的主屏重新生成后再来看'}
                </p>
                {bootOk ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={refresh}
                    className="rounded-full bg-white/80 px-4 py-2 text-[13px] font-medium text-[#a17207] shadow-sm ring-1 ring-white/70 backdrop-blur-xl transition active:scale-95 disabled:opacity-50 dark:bg-white/10 dark:text-[#ffd35c] dark:ring-white/[0.1]"
                  >
                    点刷新再试一次
                  </button>
                ) : null}
              </div>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {cards.map((c, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => setOpenIdx(i)}
                      aria-label={`查看 ${c.title} 的浏览记录`}
                      className="flex w-full items-center gap-3 rounded-[14px] bg-white/60 px-3 py-2.5 text-left shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl transition active:scale-[0.98] dark:bg-white/[0.06] dark:ring-white/[0.09]"
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-white/70 ring-1 ring-white/70 dark:bg-white/[0.1] dark:ring-white/[0.1]"
                      >
                        {isSearchTitle(c.title) ? (
                          <Search className="h-4 w-4 text-muted-foreground" strokeWidth={1.8} />
                        ) : (
                          <Globe className="h-4 w-4 text-muted-foreground" strokeWidth={1.8} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate text-[15px] font-medium leading-snug text-[#a17207] dark:text-[#ffd35c]">
                            {c.title}
                          </span>
                          {c.when ? <span className="shrink-0 text-[11px] text-muted-foreground">{c.when}</span> : null}
                        </span>
                        <span className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted-foreground">{c.text}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <p className="mt-4 text-center text-[11px] leading-relaxed text-muted-foreground/70">
              TA 的浏览与搜索记录由 AI 按 TA 的人设与你们的记忆生成
            </p>
          </section>
        </div>
      </main>

      {/* 底部工具栏（机主同款六键：后退/前进/刷新=换一批/主页/书签/重载） */}
      <footer className="shrink-0 border-t border-white/60 bg-white/60 pb-[12px] shadow-[0_-12px_32px_-22px_rgba(17,24,39,0.22)] backdrop-blur-2xl dark:border-white/[0.09] dark:bg-white/[0.06]">
        <div className="flex h-[62px] items-center justify-between px-9">
          <BrowserToolBtn label="后退" onClick={() => showToast('TA 的历史翻不了')}>
            <ChevronLeft className="h-6 w-6" strokeWidth={2.2} />
          </BrowserToolBtn>
          <BrowserToolBtn label="前进" onClick={() => showToast('TA 的历史翻不了')}>
            <ChevronRight className="h-6 w-6" strokeWidth={2.2} />
          </BrowserToolBtn>
          <BrowserToolBtn label="换一批 TA 的浏览记录" onClick={refresh} disabled={busy}>
            <RefreshCw className={`h-6 w-6 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} />
          </BrowserToolBtn>
          <BrowserToolBtn label="主页" onClick={() => showToast('TA 的起始页就在这儿')}>
            <House className="h-6 w-6" strokeWidth={2.2} />
          </BrowserToolBtn>
          <BrowserToolBtn label="书签" onClick={() => showToast('TA 的书签都收在上面的足迹里')}>
            <BookOpen className="h-6 w-6" strokeWidth={2.2} />
          </BrowserToolBtn>
          <BrowserToolBtn label="重载" onClick={() => showToast('TA 的浏览记录只能看，不能逛')}>
            <ArrowUpRight className="h-6 w-6" strokeWidth={2.2} />
          </BrowserToolBtn>
        </div>
      </footer>

      {/* 单条足迹详情抽屉 */}
      <PeekSheet
        open={openIdx !== null}
        onClose={() => setOpenIdx(null)}
        ariaLabel="浏览记录详情"
        cardClassName="bg-white shadow-[0_10px_36px_rgba(17,24,39,0.14)] dark:bg-[#2a2a2c]"
      >
        {openCard && (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="min-w-0 flex-1 text-[18px] font-semibold leading-snug text-foreground">{openCard.title}</h3>
              <span className="shrink-0 text-[12px] text-muted-foreground">{openCard.when || '最近'}</span>
            </div>
            <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">{openCard.text}</p>
            {openCard.tag ? (
              <span className="mt-2.5 inline-block rounded-full bg-black/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground dark:bg-white/10">
                {openCard.tag}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => setOpenIdx(null)}
              className="mt-4 w-full rounded-[14px] bg-black/[0.03] py-2.5 text-[16px] font-medium text-foreground ring-1 ring-black/[0.04] transition active:bg-black/[0.06] dark:bg-white/[0.06] dark:ring-white/[0.08] dark:active:bg-white/[0.1]"
            >
              完成
            </button>
          </>
        )}
      </PeekSheet>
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

/** 书封底色：暖色系纯色渐变池（按书名 hash 稳定取一个；书名文字叠在白底面板上显字） */
const WARM_COVERS = [
  'linear-gradient(160deg,#f6d76b 0%,#e8a34c 100%)',
  'linear-gradient(160deg,#f2c7a5 0%,#d98c66 100%)',
  'linear-gradient(160deg,#f7ddb0 0%,#c9a227 100%)',
  'linear-gradient(160deg,#efc3a5 0%,#d76a5f 100%)',
  'linear-gradient(160deg,#e8c9a8 0%,#b98a5e 100%)',
  'linear-gradient(160deg,#f4cf9e 0%,#cf8f5f 100%)',
  'linear-gradient(160deg,#eccfa8 0%,#b06f4f 100%)',
  'linear-gradient(160deg,#f9e0a2 0%,#d9a238 100%)',
] as const;

type RdTab = 'home' | 'shelf' | 'history' | 'me';

/** 其余 Tab（首页/历史/我）的空态卡文案（机主阅读 App 空态观感） */
const RD_TAB_EMPTY: Record<Exclude<RdTab, 'shelf'>, { icon: LucideIcon; title: string; sub: string }> = {
  home: { icon: House, title: 'TA 的阅读首页', sub: '书城和榜单要连网，先看看 TA 的书架吧' },
  history: { icon: HistoryIcon, title: 'TA 的阅读历史', sub: 'TA 读到哪了，都写在书架的感想里' },
  me: { icon: CircleUserRound, title: 'TA 的阅读档案', sub: '这里只开放书架，别的就别翻啦' },
};

/** 其余 Tab 的空态卡（accentSoft 圆底图标 + 灰字 + 渐变行动钮，机主空态同款） */
function RdEmptyTab({ tab, onBack }: { tab: Exclude<RdTab, 'shelf'>; onBack: () => void }) {
  const cfg = RD_TAB_EMPTY[tab];
  const Ico = cfg.icon;
  return (
    <div className="mt-24 flex flex-col items-center gap-4">
      <div className="flex h-20 w-20 items-center justify-center rounded-full" style={{ background: RD_THEME.accentSoft, color: RD_THEME.accent }}>
        <Ico className="h-9 w-9" strokeWidth={2} aria-hidden="true" />
      </div>
      <p className="text-[15px] font-semibold" style={{ color: RD_THEME.textMain }}>{cfg.title}</p>
      <p className="px-6 text-center text-[13px] leading-relaxed" style={{ color: RD_THEME.textSub }}>{cfg.sub}</p>
      <button
        type="button"
        onClick={onBack}
        className="rounded-full px-6 py-2.5 text-[14px] font-semibold text-white transition active:scale-95"
        style={{ background: `linear-gradient(135deg, ${RD_THEME.gradFrom}, ${RD_THEME.gradTo})`, boxShadow: `0 6px 20px ${RD_THEME.accent}55` }}
      >
        回 TA 的书架
      </button>
    </div>
  );
}

export function PeekReadingPage({ ctx }: { ctx: PeekPageCtx }) {
  const { cards, busy, bootOk } = useAppCards(ctx, 'reading');
  const [toastMsg, showToast] = usePeekToast();
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [tab, setTab] = useState<RdTab>('shelf');
  const t = RD_THEME;
  const glass = { background: t.cardBg, boxShadow: 'inset 0 0 0 1px ' + t.cardRing } as const;
  const openCard = openIdx !== null ? (cards[openIdx] ?? null) : null;

  const refresh = useCallback(() => {
    setOpenIdx(null);
    ctx.onRefreshApp('reading');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.onRefreshApp]);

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

      {/* 内容：书架 Tab 或其余 Tab 空态卡 */}
      <main className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[130px]">
        {tab === 'shelf' ? (
          <>
            {/* 顶栏（30px 大标题 + 玻璃圆钮：返回 / 搜索提示 / 换一批） */}
            <div className="flex items-end justify-between">
              <h1 className="text-[30px] font-bold leading-tight">TA 的书架</h1>
              <div className="flex gap-2.5">
                <BackToHome
                  className="static! rounded-full bg-white/60 shadow-[inset_0_0_0_1px_rgba(34,116,240,0.10)] backdrop-blur-xl"
                  onClick={ctx.onBack}
                />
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
                  AI 正在翻 TA 的书架…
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
                  const pct = 6 + ((h >> 3) % 88);
                  const cur = Math.max(1, Math.round((total * pct) / 100));
                  return (
                    <button key={i} type="button" onClick={() => setOpenIdx(i)} aria-label={`查看《${c.title}》`} className="w-full text-left transition active:scale-95">
                      {/* 封面块：暖色渐变底 + 白底书名面板 + 阅读进度玻璃角标（机主同款规格） */}
                      <div
                        className="relative aspect-[3/4.2] w-full overflow-hidden rounded-xl shadow-[0_6px_18px_rgba(0,0,0,0.12)] ring-1 ring-black/5"
                        style={{ background: WARM_COVERS[h % WARM_COVERS.length] }}
                      >
                        <div className="absolute inset-[9px] flex flex-col items-center justify-center gap-1.5 rounded-lg bg-white/95 p-2 text-center shadow-sm">
                          <BookOpen className="h-3.5 w-3.5 shrink-0" style={{ color: t.accent }} strokeWidth={2.2} aria-hidden="true" />
                          <span className="line-clamp-3 w-full text-[11px] font-bold leading-snug" style={{ color: t.textMain }}>
                            {c.title}
                          </span>
                          {c.tag ? (
                            <span className="max-w-full truncate rounded-full px-1.5 py-0.5 text-[9px] font-medium text-white" style={{ background: t.accent }}>
                              {c.tag}
                            </span>
                          ) : null}
                        </div>
                        <span
                          className="absolute left-1 top-1 z-10 rounded-full px-1.5 py-0.5 text-[9px] font-semibold text-white backdrop-blur-md"
                          style={{ background: 'rgba(0,0,0,0.38)' }}
                        >
                          {cur}/{total}
                        </span>
                      </div>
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

            <p className="mt-5 text-center text-[11px] leading-relaxed" style={{ color: t.textSub }}>
              TA 的书架由 AI 按 TA 的人设与你们的记忆生成
            </p>
          </>
        ) : (
          <RdEmptyTab tab={tab} onBack={() => setTab('shelf')} />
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

      {/* 单本书详情抽屉（书名 + when/tag + 完整感想 + 渐变完成钮） */}
      <PeekSheet
        open={openIdx !== null}
        onClose={() => setOpenIdx(null)}
        ariaLabel="书籍详情"
        cardClassName="bg-white shadow-[0_10px_36px_rgba(17,24,39,0.14)]"
      >
        {openCard && (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="min-w-0 flex-1 text-[18px] font-semibold leading-snug" style={{ color: t.textMain }}>
                {openCard.title}
              </h3>
              <span className="shrink-0 text-[12px]" style={{ color: t.textSub }}>{openCard.when || '最近在读'}</span>
            </div>
            {openCard.tag ? (
              <span className="mt-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium text-white" style={{ background: t.accent }}>
                {openCard.tag}
              </span>
            ) : null}
            <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-relaxed" style={{ color: t.textMain }}>
              {openCard.text}
            </p>
            <button
              type="button"
              onClick={() => setOpenIdx(null)}
              className="mt-4 w-full rounded-[14px] py-2.5 text-[16px] font-semibold text-white transition active:scale-[0.98]"
              style={{ background: `linear-gradient(135deg, ${t.gradFrom}, ${t.gradTo})`, boxShadow: `0 6px 20px ${t.accent}44` }}
            >
              完成
            </button>
          </>
        )}
      </PeekSheet>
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
  if (n < 1000) return String(n);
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
    reposts: (h >> 2) % 60,
    likes: 2 + ((h >> 4) % 180),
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

export function PeekForumPage({ ctx }: { ctx: PeekPageCtx }) {
  const { cards, busy, bootOk } = useAppCards(ctx, 'forum');
  const [toastMsg, showToast] = usePeekToast();
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [topTab, setTopTab] = useState<'foryou' | 'following'>('foryou');
  const [navTab, setNavTab] = useState<XTab>('home');
  const taAvatar = useTaAvatar(ctx.contact);
  const handle = `ta_x_${ctx.contact.id.slice(0, 8)}`;
  const openCard = openIdx !== null ? (cards[openIdx] ?? null) : null;
  const openStats = openCard ? xStats(openCard.title, openIdx as number) : null;

  const refresh = useCallback(() => {
    setOpenIdx(null);
    ctx.onRefreshApp('forum');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.onRefreshApp]);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-black pt-[54px]" style={{ color: X.text }}>
      {/* 顶栏（机主 X 官方规格：左 TA 头像 | 中 X wordmark=返回 TA 主屏 | 右「刷新」描边胶囊） */}
      <header className="flex h-[46px] shrink-0 items-center justify-between px-4">
        <button
          type="button"
          aria-label="TA 的头像"
          onClick={() => showToast('TA 的个人资料就不看了')}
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
          className="flex h-[32px] shrink-0 items-center gap-1.5 rounded-full border px-4 text-[13px] font-semibold transition-opacity active:opacity-60 disabled:opacity-50"
          style={{ borderColor: '#536471', color: X.text }}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden="true" />
          刷新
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

      {/* 帖子流 / 空态 / 其余 tab 空态 */}
      <div className="relative min-h-0 flex-1">
        <div className="no-scrollbar h-full overflow-y-auto overscroll-contain">
          {navTab !== 'home' ? (
            <XEmpty text={X_TAB_EMPTY[navTab]} actionLabel="回主页" onAction={() => setNavTab('home')} />
          ) : topTab === 'foryou' ? (
            busy && cards.length === 0 ? (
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
                  AI 正在翻 TA 在 X 论坛的帖子…
                </p>
              </div>
            ) : cards.length === 0 ? (
              <XEmpty
                text={bootOk ? '还没刷到 TA 的帖子（上次生成可能失败了）' : 'TA 的手机内容还没有生成成功，回 TA 的主屏重新生成再来看'}
                actionLabel={bootOk ? '点刷新再试一次' : undefined}
                onAction={bootOk ? refresh : undefined}
              />
            ) : (
              <div>
                {cards.map((c, i) => (
                  <PeekXPost
                    key={i}
                    card={c}
                    index={i}
                    charName={ctx.charName}
                    handle={handle}
                    avatar={taAvatar}
                    onOpen={() => setOpenIdx(i)}
                    onNudge={showToast}
                  />
                ))}
                <p className="py-6 text-center text-[13px]" style={{ color: X.secondary }}>
                  已经到底啦 · TA 的发帖与回帖由 AI 按 TA 的人设与你们的记忆生成
                </p>
              </div>
            )
          ) : (
            <XEmpty
              text="TA 关注的博主动态这里看不到，只能看 TA 自己的帖子"
              actionLabel="回「为你推荐」"
              onAction={() => setTopTab('foryou')}
            />
          )}
        </div>

        {/* 发布 FAB（机主同款右下蓝圆 + 白编辑笔；点了提示 TA 的账号发不了） */}
        {navTab === 'home' && topTab === 'foryou' ? (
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

      {/* 底部五键（机主同款：纯图标无标签，选中白实心/未选灰） */}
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
                if (o.key === 'home') setTopTab('foryou');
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

      {/* 单条帖子详情抽屉（机主 thread 观感：头像 + 名行 + 元数据行 + 正文 + 互动行） */}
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
                <p className="mt-0.5 truncate text-[14px]" style={{ color: X.secondary }}>@{handle}</p>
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
              {openCard.when || '刚刚'} · {xCount(openStats.views)} 次浏览 · 帖子由 AI 按 TA 人设生成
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
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}
