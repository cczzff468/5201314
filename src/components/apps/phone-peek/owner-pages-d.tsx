'use client';

/**
 * 「查手机」TA 的音乐 App（第五轮机主令原话：
 * 「查手机音乐APP也与机主手机共用一套UI」「音乐也是（根据人设记忆上下文来生成他平时刷的内容）」）。
 *
 * 与机主音乐 App（music.tsx 登录后结构）同一套 UI——关键 class 逐条抄自机主源码，数据全换 TA 的
 * （ctx.pack.songs = TA 最近在听、ctx.pack.playlists = TA 的歌单，本地 state，无真播放）：
 * - 四 tab 框架：首页 / 心动 / 搜索 / 我的，底部毛玻璃胶囊 TabBar（MusicTabBar 同款纯文字四胶囊）；
 * - 首页：MusicHome 头部同款（返回 + 居中标题 + 右上角入口）+「最近播放」SongRow 同款行
 *   （渐变封面块 + 15px 歌名 + 13px 灰歌手 + 序号 + VIP 黑胶角标）+「TA 的歌单」横滑大卡
 *   （toplist 横滑卡同款 150px 圆角封面 + when 角标），点卡进歌单详情页（MusicPlaylist 版式同款）；
 * - 心动：MusicHeart 同款深色沉浸渐变（#3C3C41→#101012）+「心动模式」红徽章 +「TA 的心动电台」
 *   大卡（TA 头像 +「根据 TA 最近的心情挑了几首」）+ hash 挑 3 首心动歌单行；
 * - 搜索：MusicSearch 同款玻璃胶囊搜索条（放大镜 + 清除线 + 分隔线 + 搜索钮）实时过滤 TA 最近播放；
 * - 我的：MusicMine 头部同款深色渐变大卡（大圆头像 + 21px 名字 + 白色统计行 + 胶囊入口栅）+
 *   白面板「听歌排行」（hash 播放次数「N次」，前三名红字）+「TA 的歌单」三列宫格；
 * - 播放页：MusicPlayer 黑胶 vinyl 版式同款全屏覆盖（顶部下箭头 / 黑胶盘 + 细密纹路 + TA 头像盘标 /
 *   animate-spin 10s 暂停停转 / 假进度条 ~40% + hash 时长 / 上一首-大圆钮-下一首 / 随机循环角标 /
 *   红心（本地可点亮）+ 评论气泡），切歌在 pack.songs 内循环；
 * - 迷你播放条：MiniBar 同款白胶囊（圆环暂停钮 + 列表钮），贴 TabBar 上方，点回播放页。
 *
 * 页组约定（同 owner-pages-a/c）：页面根 flex h-full w-full flex-col overflow-hidden、底色
 * #F8F8F8 / dark:bg-black 从物理屏顶 y=0 铺满、首个头部行 pt-[54px]（全局状态栏浮在页面底色上，
 * 不渲染自己的状态栏）；songs / playlists 为空且内容包已生成（createdAt>0）时各自懒生成一次
 * （attempted ref 防重，生成中显示骨架）；不连 useMusic store、不播真音频——首次点播放只提示
 * 「只能看TA的播放器，放不了歌」。TA 的音乐内容由 AI 按 TA 人设与你们的记忆生成。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft, BarChart2, Check, ChevronDown, ChevronLeft, Clock3, Disc3, Heart, ListMusic,
  ListPlus, Loader2, MessageCircleMore, MoreVertical, Music2, Pause, Play, Plus, RefreshCw,
  Search, Settings2, Shuffle, SkipBack, SkipForward, Users, X,
} from 'lucide-react';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { VipSongBadge } from '@/components/apps/music-vip-badge';
import { avatarFor, type ContactRecord } from '@/lib/contacts';
import type { PeekPlaylist, PeekSong } from '@/lib/phone-peek';
import type { PeekPageCtx } from './pages';

// ---------------- 页内共用小件（同 pages.tsx / owner-pages-a 的写法，不导出） ----------------

/** 轻量吐司（样式同 pages.tsx 的 PeekToast；z 提到 70 盖住全屏播放页） */
function PeekToast({ msg }: { msg: string }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute left-1/2 top-[92px] z-[70] -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-4 py-1.5 text-[13px] text-white ring-1 ring-white/[0.14] backdrop-blur-xl"
    >
      {msg}
    </div>
  );
}

/** 3 秒吐司状态机（页面内自用） */
function usePeekToast(): [string, (msg: string) => void] {
  const [msg, setMsg] = useState('');
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  const show = useCallback((m: string) => {
    setMsg(m);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(''), 2600);
  }, []);
  return [msg, show];
}

/** TA 头像（同 pages.tsx 的 useTaAvatar：微信头像 → 短信头像 → 全局头像） */
function useTaAvatar(contact: ContactRecord): string | null {
  return useMemo(() => avatarFor(contact, 'wx') ?? avatarFor(contact, 'sms') ?? contact.avatar, [contact]);
}

/** 稳定伪随机（同 owner-pages-c 的 hashOf：同一 seed 永远同值） */
function hashOf(id: string, salt: number): number {
  let h = salt;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

/** 时钟格式化（同 music-shared 的 fmtClock） */
function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 假进度（无真音频：进度 ~40%、时长按歌名 hash 稳定生成 3:15~4:44） */
function fakeProgress(seed: string): { pct: number; dur: number } {
  const h = hashOf(seed, 3);
  return { pct: 34 + (h % 15), dur: 195 + (h % 90) };
}

/** 这首是不是 VIP（hash 决定哪些歌带黑胶 VIP 角标） */
function isVip(songName: string): boolean {
  return hashOf(songName, 97) % 4 === 0;
}

/** 暖色系渐变池（无真封面：SongRow/歌单封面块用；全暖色，不用蓝紫） */
const WARM_GRADS = [
  'from-[#C20C0C] to-[#F0715F]',
  'from-[#E8619C] to-[#F6A85B]',
  'from-[#D4614E] to-[#8C3B2F]',
  'from-[#B77900] to-[#E8B84B]',
  'from-[#A63A5B] to-[#5C2440]',
  'from-[#C97B4A] to-[#7A4A2E]',
  'from-[#E0455C] to-[#8F2440]',
  'from-[#F08A5D] to-[#B75C3B]',
];

function gradOf(seed: string): string {
  return WARM_GRADS[hashOf(seed, 5) % WARM_GRADS.length];
}

/** 「我的」页头部渐变（取色同机主音乐 MINE_THEMES 的暖色款：绯红夜 / 暖棕调 / 曜石黑） */
const MINE_HEADS = [
  { from: '#9a5a60', via: '#5e2f35', to: '#2a161b' },
  { from: '#96795c', via: '#5c4530', to: '#2b2014' },
  { from: '#85858c', via: '#414147', to: '#1f1f24' },
];

/** 心动推荐理由（跟歌名 hash 走） */
const HEART_REASONS = ['因为 TA 最近单曲循环过', 'TA 深夜循环过的一首', 'TA 心情起伏时在听的', 'TA 和你提过一句的'];

function reasonOf(songName: string): string {
  return HEART_REASONS[hashOf(songName, 29) % HEART_REASONS.length];
}

type PeekTab = 'home' | 'heart' | 'search' | 'mine';

const TABS: { key: PeekTab; label: string }[] = [
  { key: 'home', label: '首页' },
  { key: 'heart', label: '心动' },
  { key: 'search', label: '搜索' },
  { key: 'mine', label: '我的' },
];

/** 当前播放页数据：{ song, artist, index }（index 为 pack.songs 内下标，切歌用） */
interface NowSong {
  song: string;
  artist: string;
  index: number;
}

/** 圆头像（TA 头像 / 兜底剪影） */
function RoundAvatar({ src, name, size }: { src: string | null; name: string; size: number }) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt={name} draggable={false} className="shrink-0 object-cover" style={{ width: size, height: size }} />
    );
  }
  return <DefaultAvatar size={size} />;
}

/**
 * 渐变封面块（无真封面的 SongRow/CoverImg 替身）：暖色渐变 + Music2（歌曲）/ ListMusic（歌单）图标，
 * 尺寸/圆角由调用方传（同款 h-11 w-11 rounded-lg / aspect-square rounded-xl）。
 */
function TaCover({
  seed,
  kind = 'song',
  className,
  rounded,
  iconCls = 'h-5 w-5',
}: {
  seed: string;
  kind?: 'song' | 'list';
  className: string;
  rounded: string;
  iconCls?: string;
}) {
  const Icon = kind === 'list' ? ListMusic : Music2;
  return (
    <div
      aria-hidden="true"
      className={`flex items-center justify-center overflow-hidden bg-gradient-to-br ${gradOf(seed)} ${rounded} ${className}`}
    >
      <Icon className={`${iconCls} text-white/85`} strokeWidth={2.2} />
    </div>
  );
}

/** 空态块（同 music-shared 的 EmptyBlock） */
function TaEmpty({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-zinc-400">
      <Disc3 className="h-8 w-8 opacity-40" />
      <p className="text-[13px]">{text}</p>
    </div>
  );
}

/** 区块标题（同 music-shared 的 SectionTitle） */
function TaSectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-4 pb-2 pt-5">
      <h2 className="text-[17px] font-bold text-zinc-900 dark:text-zinc-100">{children}</h2>
      {right}
    </div>
  );
}

/** 生成中骨架行（最近播放占位） */
function SkelRow() {
  return (
    <div className="flex items-center gap-3 px-4 py-2">
      <div className="h-11 w-11 shrink-0 animate-pulse rounded-lg bg-black/10 dark:bg-white/10" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="h-3.5 w-2/3 animate-pulse rounded-full bg-black/10 dark:bg-white/10" />
        <div className="h-3 w-1/3 animate-pulse rounded-full bg-black/[0.07] dark:bg-white/[0.07]" />
      </div>
    </div>
  );
}

/** 生成中歌单横滑卡骨架（TA 的歌单占位） */
function SkelPlCards() {
  return (
    <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-1">
      {[0, 1, 2].map((k) => (
        <div key={k} className="w-[150px] shrink-0">
          <div className="h-[150px] w-[150px] animate-pulse rounded-xl bg-black/10 dark:bg-white/10" />
          <div className="mt-1.5 h-3.5 w-24 animate-pulse rounded-full bg-black/10 dark:bg-white/10" />
          <div className="mt-1 h-2.5 w-16 animate-pulse rounded-full bg-black/[0.07] dark:bg-white/[0.07]" />
        </div>
      ))}
    </div>
  );
}

/** 内容包未生成成功时的重试卡 */
function BootRetryCard({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="mx-4 mt-2 rounded-2xl border border-white/60 bg-white/70 p-5 text-center backdrop-blur-xl dark:border-white/10 dark:bg-white/10">
      <p className="text-[13px] text-zinc-500 dark:text-zinc-400">TA 的手机内容还没有生成成功</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 rounded-full px-5 py-1.5 text-[13px] font-medium text-[#C20C0C] ring-1 ring-[#C20C0C]/40 transition active:scale-95"
      >
        重试
      </button>
    </div>
  );
}

/** 歌曲行（SongRow 同款版式：序号 15px 灰 + 44px 渐变封面 + 15px 歌名 / 13px 灰歌手 + VIP 角标 + ⋯加号；
 *  行为换 TA 的：点行开 TA 的播放页，当前在看的歌名/序号转品牌红、封面叠暂停/播放浮层） */
function TaSongRow({
  song,
  index,
  active = false,
  playing = false,
  onOpen,
  onDeny,
}: {
  song: PeekSong;
  index?: number;
  active?: boolean;
  playing?: boolean;
  onOpen: () => void;
  onDeny: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid={`peek-music-song-${song.song}`}
      className="flex w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-black/5 dark:active:bg-white/10"
    >
      {typeof index === 'number' && (
        <span
          className={`w-6 shrink-0 text-center text-[15px] tabular-nums ${active ? 'text-[#C20C0C]' : 'text-zinc-400'}`}
        >
          {index + 1}
        </span>
      )}
      <div className="relative shrink-0">
        <TaCover seed={`${song.song}-${song.artist}`} className="h-11 w-11 shrink-0" rounded="rounded-lg" />
        {active && (
          <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/35">
            {playing ? (
              <Pause className="h-4 w-4 text-white" fill="currentColor" />
            ) : (
              <Play className="h-4 w-4 text-white" fill="currentColor" />
            )}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div
          className={`truncate text-[15px] leading-tight ${active ? 'text-[#C20C0C]' : 'text-zinc-900 dark:text-zinc-100'}`}
        >
          {song.song}
        </div>
        <div className="mt-0.5 truncate text-[13px] leading-tight text-zinc-500">{song.artist}</div>
      </div>
      {isVip(song.song) && <VipSongBadge />}
      <span
        role="button"
        tabIndex={0}
        aria-label="收藏到歌单"
        onClick={(e) => {
          e.stopPropagation();
          onDeny();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.stopPropagation();
            onDeny();
          }
        }}
        className="shrink-0 px-2 py-1 text-zinc-400"
      >
        <ListPlus className="h-4 w-4" />
      </span>
    </button>
  );
}

/** 底部 TabBar（MusicTabBar 同款：毛玻璃悬浮胶囊壳 + 纯文字四 tab，激活浅红胶囊底 + 品牌红字） */
function TaTabBar({ tab, onTab }: { tab: PeekTab; onTab: (t: PeekTab) => void }) {
  return (
    <nav
      className="pointer-events-auto flex h-[46px] shrink-0 items-stretch rounded-[24px] border border-white/60 bg-white/80 shadow-[0_10px_36px_rgba(0,0,0,0.16)] backdrop-blur-2xl backdrop-saturate-150 dark:border-white/10 dark:bg-zinc-900/75"
      data-testid="peek-music-tabbar"
    >
      {TABS.map((t) => {
        const active = tab === t.key;
        return (
          <button
            key={t.key}
            type="button"
            onClick={() => onTab(t.key)}
            data-testid={`peek-music-tab-${t.key}`}
            className={`mx-1 my-1.5 flex flex-1 items-center justify-center rounded-full transition-all active:opacity-70 ${
              active
                ? 'bg-[#C20C0C]/10 font-bold text-[#C20C0C] dark:bg-[#FF5A5A]/15 dark:text-[#FF6B6B]'
                : 'font-medium text-zinc-400 dark:text-zinc-500'
            }`}
          >
            <span className="text-[16px] leading-none">{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** 迷你播放条（MiniBar 同款：白胶囊 + 34px 圆封面 + 单行歌名/歌手 + 圆环暂停钮 + 列表钮；
 *  数据换 TA 的：圆环进度 = 该歌的假进度） */
function TaMiniBar({
  now,
  playing,
  onOpen,
  onToggle,
  onQueue,
}: {
  now: NowSong;
  playing: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onQueue: () => void;
}) {
  const progress = fakeProgress(now.song).pct / 100;
  const CIRC = 2 * Math.PI * 12.5;
  return (
    <div
      className="pointer-events-auto mx-3 mb-1.5 flex h-[42px] shrink-0 items-center rounded-full border border-white/60 bg-white/80 pl-1 pr-1.5 shadow-[0_8px_28px_rgba(0,0,0,0.14)] backdrop-blur-2xl backdrop-saturate-150 dark:border-white/10 dark:bg-zinc-800/80 dark:shadow-[0_8px_28px_rgba(0,0,0,0.5)]"
      data-testid="peek-music-minibar"
    >
      <button
        type="button"
        onClick={onOpen}
        data-testid="peek-music-minibar-open"
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
      >
        <TaCover seed={now.song} className="h-[34px] w-[34px] shrink-0" rounded="rounded-full" iconCls="h-4 w-4" />
        <span className="min-w-0 flex-1 truncate text-[12px] leading-none">
          <span className="font-bold text-zinc-900 dark:text-zinc-100">{now.song}</span>
          <span className="text-zinc-400 dark:text-zinc-500"> - {now.artist}</span>
        </span>
      </button>
      <button
        type="button"
        onClick={onToggle}
        data-testid="peek-music-minibar-toggle"
        className="relative mr-0.5 flex h-7 w-7 shrink-0 items-center justify-center text-zinc-800 active:scale-95 dark:text-zinc-100"
        aria-label={playing ? '暂停' : '播放'}
      >
        <svg viewBox="0 0 28 28" aria-hidden="true" className="absolute inset-0 h-full w-full -rotate-90">
          <circle cx="14" cy="14" r="12.5" fill="none" strokeWidth="2.5" className="stroke-zinc-300 dark:stroke-zinc-600" />
          <circle
            cx="14"
            cy="14"
            r="12.5"
            fill="none"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={CIRC}
            strokeDashoffset={CIRC * (1 - progress)}
            className="stroke-zinc-800 transition-[stroke-dashoffset] duration-300 dark:stroke-zinc-100"
          />
        </svg>
        {playing ? (
          <Pause className="h-3 w-3" fill="currentColor" />
        ) : (
          <Play className="ml-0.5 h-3 w-3" fill="currentColor" />
        )}
      </button>
      <button
        type="button"
        onClick={onQueue}
        aria-label="播放列表"
        data-testid="peek-music-minibar-queue"
        className="flex h-7 w-6 shrink-0 items-center justify-center text-zinc-800 active:scale-95 dark:text-zinc-100"
      >
        <ListMusic className="h-[17px] w-[17px]" />
      </button>
    </div>
  );
}

// ---------------- 播放页自绘图标（第三十五轮机主播放页同款：圆环箭头 / 圆角双条 / 大圆角三角 / 队列） ----------------

/** 循环圆环箭头（机主播放页同款 SVG） */
function LoopArrowIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
      <path
        d="M16.93 6 A8 8 0 1 1 13.11 4.38"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <polygon points="16.9,4.75 12.55,6.55 13.2,1.85" fill="currentColor" />
    </svg>
  );
}

/** 暂停：两条圆角竖条（机主播放页同款 SVG） */
function PauseBarsIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <rect x="5.4" y="3.4" width="5.4" height="17.2" rx="2.7" />
      <rect x="13.2" y="3.4" width="5.4" height="17.2" rx="2.7" />
    </svg>
  );
}

/** 播放：大圆角三角（机主播放页同款 SVG） */
function PlayTriIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M8.9 6.6 L17.2 12 L8.9 17.4 Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 播放列表：三角 + 三横线（机主播放页同款 SVG） */
function QueueListIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4.6 5.2 L10.6 8 L4.6 10.8 Z" fill="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <path d="M13.9 8 H20.4" />
      <path d="M4.6 14 H20.4" />
      <path d="M4.6 18.6 H16.4" />
    </svg>
  );
}

// ---------------- 歌单详情页（MusicPlaylist 版式同款，数据换 TA 的） ----------------

function PeekPlaylistView({
  playlist,
  list,
  charName,
  onBack,
  onOpenAt,
  onDeny,
  onToast,
}: {
  playlist: PeekPlaylist;
  list: { s: PeekSong; i: number }[];
  charName: string;
  onBack: () => void;
  onOpenAt: (i: number) => void;
  onDeny: () => void;
  onToast: (m: string) => void;
}) {
  const [subbed, setSubbed] = useState(false);
  return (
    <div className="flex h-full flex-col" data-testid="peek-music-playlist">
      {/* 头部（同款：返回 + 歌单名 + 收藏胶囊） */}
      <div className="relative z-10 flex items-center gap-2 px-4 pb-2 pt-[54px]">
        <button
          type="button"
          onClick={onBack}
          data-testid="peek-music-pl-back"
          aria-label="返回"
          className="text-zinc-700 dark:text-zinc-200"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
        <span className="truncate text-[15px] font-semibold text-zinc-800 dark:text-zinc-100">{playlist.name}</span>
        <div className="ml-auto flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              setSubbed((v) => !v);
              onToast(subbed ? '已取消收藏（TA 应该不会发现吧）' : 'TA 的歌单就看看，收藏不了');
            }}
            data-testid="peek-music-pl-sub"
            className={`flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-[11px] ${
              subbed ? 'border-zinc-300 text-zinc-500' : 'border-[#C20C0C] text-[#C20C0C]'
            }`}
          >
            {subbed ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
            {subbed ? '已收藏' : '收藏'}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-[76px]">
        {/* 信息区（同款：110px 大封面 + 歌单名 + desc + 创建人 + 共 N 首） */}
        <div className="flex items-start gap-4 px-4 pb-3">
          <TaCover
            seed={playlist.name}
            kind="list"
            className="h-[110px] w-[110px] shrink-0 shadow-sm"
            rounded="rounded-xl"
            iconCls="h-9 w-9"
          />
          <div className="min-w-0 flex-1 pt-1">
            <p className="text-[16px] font-bold leading-snug text-zinc-900 dark:text-zinc-100">{playlist.name}</p>
            <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-zinc-400">{playlist.desc}</p>
            <p className="mt-1.5 flex items-center gap-1 text-[11px] text-zinc-400">
              <Users className="h-3 w-3" />
              {charName}
            </p>
            <p className="mt-1 text-[11px] text-zinc-400">
              {playlist.when} · 共 {list.length} 首
            </p>
          </div>
        </div>

        {/* 播放全部（同款品牌红胶囊） */}
        <div className="mx-4 mb-1 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              if (list.length === 0) {
                onToast('这个歌单里还没有歌');
                return;
              }
              onOpenAt(list[0].i);
            }}
            data-testid="peek-music-pl-playall"
            className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#C20C0C] py-2.5 text-[14px] font-medium text-white active:scale-[0.98]"
          >
            <Play className="h-4 w-4" fill="currentColor" />
            播放全部
          </button>
          <button
            type="button"
            onClick={onDeny}
            aria-label="下载当前歌曲"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-white/60 bg-white/75 text-zinc-600 shadow-[0_4px_16px_rgba(0,0,0,0.06)] backdrop-blur-xl dark:border-white/10 dark:bg-zinc-800/70 dark:text-zinc-300"
          >
            <ListPlus className="h-4 w-4" />
          </button>
        </div>

        {/* 歌曲行（SongRow 同款：点行开 TA 的播放页） */}
        {list.length === 0 ? (
          <TaEmpty text="这个歌单是空的" />
        ) : (
          <div className="pt-1" data-testid="peek-music-pl-songs">
            {list.map(({ s, i }) => (
              <TaSongRow key={`${s.song}-${i}`} song={s} index={i} onOpen={() => onOpenAt(i)} onDeny={onDeny} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- 全屏播放页（MusicPlayer 黑胶 vinyl 版式同款，数据/交互全换 TA 的） ----------------

function PeekPlayer({
  now,
  playing,
  liked,
  avatar,
  mode,
  onToggle,
  onClose,
  onPrev,
  onNext,
  onLike,
  onMode,
  onQueue,
  onComment,
}: {
  now: NowSong;
  playing: boolean;
  liked: boolean;
  avatar: string | null;
  mode: 'shuffle' | 'repeat';
  onToggle: () => void;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
  onLike: () => void;
  onMode: () => void;
  onQueue: () => void;
  onComment: () => void;
}) {
  const prog = fakeProgress(now.song);
  const pos = Math.round((prog.dur * prog.pct) / 100);
  return (
    <div className="absolute inset-0 z-50 flex flex-col overflow-hidden" data-testid="peek-music-player">
      {/* 背景（TA 无真封面：机主心动页同款深色沉浸渐变 + 轻压暗） */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#3C3C41] via-[#26262A] to-[#101012]" />
      <div className="absolute inset-0 bg-black/35" />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 顶栏（PlayerTopBar 同款：下箭头收起 + 空标题 + 右占位） */}
        <div className="flex items-center gap-3 px-5 pb-1 pt-[54px]">
          <button type="button" onClick={onClose} aria-label="收起" data-testid="peek-music-player-close">
            <ChevronDown className="h-7 w-7 text-white/85" />
          </button>
          <div className="flex min-w-0 flex-1 items-center justify-center" />
          <span className="w-6" />
        </div>

        {/* 黑胶盘（VinylView 经典黑胶同款：氛围光晕 + 悬浮光环 + 深黑盘缘 + 细密纹路 +
            大占比盘标（TA 头像 / 暖色渐变兜底）；animate-spin 10s，暂停停转，点盘切播放/暂停） */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center px-8 pt-4">
          <button
            type="button"
            onClick={onToggle}
            data-testid="peek-music-vinyl"
            aria-label={playing ? '暂停' : '播放'}
            className="relative aspect-square h-full max-h-[256px] max-w-full shrink-0"
          >
            <div className="absolute inset-[-7%] rounded-full bg-black/30 blur-2xl" aria-hidden="true" />
            <div
              className="absolute inset-[-2.5%] rounded-full"
              style={{
                background:
                  'radial-gradient(circle, transparent 0%, transparent 88%, rgba(255,255,255,0.07) 94%, rgba(255,255,255,0.02) 100%)',
                boxShadow: '0 18px 50px rgba(0,0,0,0.55)',
              }}
              aria-hidden="true"
            />
            <div className="absolute inset-0 rounded-full bg-[#060606] shadow-[0_24px_64px_rgba(0,0,0,0.6),0_4px_14px_rgba(0,0,0,0.5)] ring-1 ring-white/10" />
            <div
              className="absolute inset-[1.8%] animate-spin overflow-hidden rounded-full [animation-duration:10s]"
              style={{
                background:
                  'repeating-radial-gradient(circle at 50% 50%, #101010 0px, #1f1f1f 0.8px, #0a0a0a 1.6px, #161616 2.4px), radial-gradient(circle, transparent 0%, transparent 38.5%, rgba(255,255,255,0.045) 39.3%, transparent 40.2%, transparent 53.5%, rgba(255,255,255,0.035) 54.3%, transparent 55.2%, transparent 69.5%, rgba(255,255,255,0.03) 70.3%, transparent 71.2%, transparent 83.5%, rgba(255,255,255,0.028) 84.3%, transparent 85.2%), radial-gradient(circle, #191919 0%, #131313 36%, #171717 60%, #0e0e0e 82%, #181818 100%)',
                boxShadow:
                  'inset 0 1px 3px rgba(255,255,255,0.09), inset 0 -3px 8px rgba(0,0,0,0.85), inset 0 0 30px rgba(0,0,0,0.5)',
                animationPlayState: playing ? 'running' : 'paused',
              }}
            >
              {/* 盘标：TA 头像（无头像时暖色渐变兜底），黑细圈分隔纹路 */}
              <div className="absolute inset-[20.5%] overflow-hidden rounded-full ring-[3px] ring-black/80">
                {avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatar} alt={now.song} draggable={false} className="h-full w-full object-cover" />
                ) : (
                  <div className={`h-full w-full bg-gradient-to-br ${gradOf(now.song)}`} aria-hidden="true" />
                )}
              </div>
            </div>
          </button>
        </div>

        {/* 歌名行 + 点赞/评论（同款排版：左 20px 歌名 + VIP 角标 + 12px 灰歌手，右红心/评论） */}
        <div className="flex items-end justify-between gap-2 pl-5 pr-8 pb-1">
          <div className="min-w-0 flex-1 pb-0.5">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[20px] font-bold text-white" data-testid="peek-music-player-name">
                {now.song}
              </h2>
              {isVip(now.song) && (
                <span className="shrink-0 rounded-[4px] border border-white/60 px-[5px] text-[10px] leading-[15px] text-white/85">
                  VIP
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[12px] text-white/60" data-testid="peek-music-player-artist">
              {now.artist}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-7 pt-4">
            <button
              type="button"
              onClick={onLike}
              aria-label="红心"
              data-testid="peek-music-player-like"
              className="relative shrink-0 p-0.5 active:scale-90"
            >
              <Heart
                className={`h-[25px] w-[25px] ${liked ? 'text-[#EC4141]' : 'text-white/75'}`}
                fill={liked ? 'currentColor' : 'none'}
              />
            </button>
            <button
              type="button"
              onClick={onComment}
              aria-label="评论"
              data-testid="peek-music-player-comment"
              className="relative shrink-0 p-0.5 active:scale-90"
            >
              <MessageCircleMore className="h-[25px] w-[25px] text-white/75" />
            </button>
          </div>
        </div>

        {/* 进度条（SeekBar 同款：3px 白轨 + 红填充 + 白点游标 + 双端时间；假进度按歌名 hash） */}
        <div className="px-6 pt-2">
          <div className="relative h-5 w-full">
            <div className="absolute left-0 right-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-white/20" />
            <div
              className="absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[#EC4141]"
              style={{ width: `${prog.pct}%` }}
            />
            <div
              className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
              style={{ left: `${prog.pct}%` }}
            />
          </div>
          <div className="mt-1 flex justify-between text-[10px] tabular-nums text-white/50">
            <span>{fmtClock(pos)}</span>
            <span>{fmtClock(prog.dur)}</span>
          </div>
        </div>

        {/* 控制区（同款：随机循环角标 / 上一首 / 大圆播放暂停钮 / 下一首 / 播放列表） */}
        <div className="flex items-center justify-between px-8 pb-2 pt-3">
          <button
            type="button"
            onClick={onMode}
            data-testid="peek-music-player-mode"
            aria-label="播放模式"
            className="block p-1 text-white/80 active:scale-90"
          >
            {mode === 'shuffle' ? (
              <Shuffle className="h-[23px] w-[23px] text-[#EC4141]" />
            ) : (
              <LoopArrowIcon className="h-[23px] w-[23px] text-[#EC4141]" />
            )}
          </button>
          <button type="button" onClick={onPrev} aria-label="上一首" className="p-1 text-white/90 active:scale-90">
            <SkipBack className="h-8 w-8" fill="currentColor" strokeLinejoin="round" />
          </button>
          <button
            type="button"
            onClick={onToggle}
            aria-label={playing ? '暂停' : '播放'}
            data-testid="peek-music-player-toggle"
            className="flex h-[62px] w-[62px] items-center justify-center text-white active:scale-95"
          >
            {playing ? <PauseBarsIcon className="h-[38px] w-[38px]" /> : <PlayTriIcon className="h-[38px] w-[38px]" />}
          </button>
          <button type="button" onClick={onNext} aria-label="下一首" className="p-1 text-white/90 active:scale-90">
            <SkipForward className="h-8 w-8" fill="currentColor" strokeLinejoin="round" />
          </button>
          <button
            type="button"
            onClick={onQueue}
            aria-label="播放列表"
            className="p-1 text-white/80 active:scale-90"
          >
            <QueueListIcon className="h-[23px] w-[23px]" />
          </button>
        </div>

        {/* 底部小字（TA 的播放器说明） */}
        <p className="pb-7 pt-2 text-center text-[10px] text-white/30">来自 TA 的最近播放 · 只能看看</p>
      </div>
    </div>
  );
}

// ============================================================================
// TA 的音乐 App 主页（四 tab + 播放页 + 歌单页 + 迷你条）
// ============================================================================

export function PeekMusicPage({ ctx }: { ctx: PeekPageCtx }) {
  const songs = ctx.pack.songs;
  const playlists = ctx.pack.playlists;
  const bootOk = ctx.pack.createdAt > 0;
  const charName = ctx.charName || 'TA';

  const [tab, setTab] = useState<PeekTab>('home');
  const [openPlaylist, setOpenPlaylist] = useState<PeekPlaylist | null>(null);
  const [openPlayer, setOpenPlayer] = useState<NowSong | null>(null);
  /** 迷你条数据 = 最近一次在播放页看过的歌 */
  const [miniSong, setMiniSong] = useState<NowSong | null>(null);
  const [playing, setPlaying] = useState(false);
  const [mode, setMode] = useState<'shuffle' | 'repeat'>('shuffle');
  const [liked, setLiked] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');
  const [toastMsg, showToast] = usePeekToast();
  const taAvatar = useTaAvatar(ctx.contact);

  /** 「只能看」提示只弹一次 */
  const toldRef = useRef(false);
  /** 懒生成防重（songs / playlists 各一次，写法同 PeekWeatherPage） */
  const songsTriedRef = useRef(false);
  const plsTriedRef = useRef(false);

  const busySongs = ctx.busySection === 'songs';
  const busyPls = ctx.busySection === 'playlists';

  // 首次打开内容为空（旧缓存缺省 / 生成失败）→ 各自动补生成一次
  useEffect(() => {
    if (!bootOk) return;
    if (songs.length === 0 && !busySongs && !songsTriedRef.current) {
      songsTriedRef.current = true;
      ctx.onRefresh('songs');
    }
    if (playlists.length === 0 && !busyPls && !plsTriedRef.current) {
      plsTriedRef.current = true;
      ctx.onRefresh('playlists');
    }
  }, [bootOk, songs.length, playlists.length, busySongs, busyPls, ctx]);

  // ---------------- 派生数据（全部本地 hash 稳定生成） ----------------

  const today = new Date();
  const dateLine = `${today.getMonth() + 1}月${today.getDate()}日}`;

  /** 每个歌单分到的歌（把 pack.songs 按歌单名 hash 分配 2~4 首，循环取不重复下标） */
  const plSongs = useMemo(() => {
    const map = new Map<string, { s: PeekSong; i: number }[]>();
    const n = songs.length;
    playlists.forEach((pl, pi) => {
      if (n === 0) {
        map.set(pl.name, []);
        return;
      }
      const count = 2 + (hashOf(pl.name, 7) % 3);
      const start = hashOf(pl.name, pi + 11) % n;
      map.set(
        pl.name,
        Array.from({ length: count }, (_, k) => {
          const i = (start + k) % n;
          return { s: songs[i], i };
        }),
      );
    });
    return map;
  }, [playlists, songs]);

  /** 心动模式挑 3 首（hash 排序取前三，稳定不变） */
  const heartPicks = useMemo(() => {
    const order = songs
      .map((s, i) => ({ s, i }))
      .sort((a, b) => hashOf(a.s.song, 13) - hashOf(b.s.song, 13));
    return order.slice(0, 3);
  }, [songs]);

  /** 听歌排行（hash 播放次数倒序，前三名红字） */
  const ranked = useMemo(
    () =>
      songs
        .map((s, i) => ({ s, i, n: 18 + (hashOf(s.song, 41) % 90) }))
        .sort((a, b) => b.n - a.n),
    [songs],
  );

  /** 「我的」页头部渐变（按联系人 hash 稳定挑一款） */
  const mineHead = useMemo(
    () => MINE_HEADS[hashOf(ctx.contact.id, 19) % MINE_HEADS.length],
    [ctx.contact.id],
  );

  /** 搜索实时过滤 */
  const q = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!q) return songs;
    return songs.filter((s) => s.song.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q));
  }, [songs, q]);

  // ---------------- 交互（本地 state，无真播放） ----------------

  const openSongAt = (index: number) => {
    const s = songs[index];
    if (!s) {
      showToast('TA 最近没在听歌');
      return;
    }
    const now: NowSong = { song: s.song, artist: s.artist, index };
    setOpenPlayer(now);
    setMiniSong(now);
    setPlaying(true);
  };

  /** 迷你条回播放页：换一批后下标可能失效 → 先按歌名找回 */
  const reopenPlayer = () => {
    if (!miniSong) return;
    const i = songs.findIndex((s) => s.song === miniSong.song && s.artist === miniSong.artist);
    openSongAt(i >= 0 ? i : 0);
  };

  /** 切歌：在 pack.songs 内循环（上一首/下一首） */
  const step = (dir: 1 | -1) => {
    if (!openPlayer || songs.length === 0) return;
    const index = (openPlayer.index + dir + songs.length) % songs.length;
    const s = songs[index];
    if (!s) return;
    const now: NowSong = { song: s.song, artist: s.artist, index };
    setOpenPlayer(now);
    setMiniSong(now);
  };

  /** 播放/暂停：本地 state 切换（黑胶停转），首次提示「只能看」 */
  const togglePlay = () => {
    if (!toldRef.current) {
      toldRef.current = true;
      showToast('只能看TA的播放器，放不了歌');
    }
    setPlaying((p) => !p);
  };

  const cycleMode = () => setMode((m) => (m === 'shuffle' ? 'repeat' : 'shuffle'));

  const toggleLike = (name: string) => {
    setLiked((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const denyAdd = () => showToast('加不进 TA 的歌单，看看就好');

  // ---------------- 渲染 ----------------

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#F8F8F8] dark:bg-black">
      {/* ===== 主内容区（四 tab / 歌单详情页） ===== */}
      <div className="relative min-h-0 flex-1">
        {openPlaylist ? (
          <PeekPlaylistView
            playlist={openPlaylist}
            list={plSongs.get(openPlaylist.name) ?? []}
            charName={charName}
            onBack={() => setOpenPlaylist(null)}
            onOpenAt={openSongAt}
            onDeny={denyAdd}
            onToast={showToast}
          />
        ) : (
          <>
            {/* ============ 首页（MusicHome 头部 + 最近播放 + TA 的歌单横滑） ============ */}
            {tab === 'home' && (
              <div className="h-full overflow-y-auto overscroll-contain pb-[126px]" data-testid="peek-music-home">
                {/* 顶栏（MusicHome 同款三列栅格：返回 + 居中日期问候/标题 + 右上角齿轮） */}
                <div className="sticky top-0 z-20 grid grid-cols-[44px_1fr_44px] items-center bg-[#F8F8F8]/90 px-4 pb-2 pt-[54px] backdrop-blur-xl dark:bg-black/90">
                  <button
                    type="button"
                    onClick={ctx.onBack}
                    aria-label="返回 TA 的主屏"
                    data-testid="peek-music-home-back"
                    className="-ml-2 justify-self-start text-zinc-600 active:scale-95 dark:text-zinc-300"
                  >
                    <ArrowLeft className="h-[22px] w-[22px]" />
                  </button>
                  <div className="text-center">
                    <p className="text-[10px] leading-none text-zinc-400">{dateLine} · 看看 TA 最近在听什么</p>
                    <span className="mt-1 block text-[19px] font-bold leading-tight text-zinc-900 dark:text-zinc-100">
                      TA 的音乐
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => showToast('TA 的音乐设置就不看了')}
                    aria-label="TA 的音乐设置"
                    data-testid="peek-music-home-settings"
                    className="justify-self-end text-zinc-600 active:scale-95 dark:text-zinc-300"
                  >
                    <Settings2 className="h-[21px] w-[21px]" />
                  </button>
                </div>

                {/* 最近播放（SectionTitle + SongRow 同款行） */}
                <TaSectionTitle
                  right={
                    <button
                      type="button"
                      onClick={() => ctx.onRefresh('songs')}
                      disabled={busySongs}
                      aria-label="换一批 TA 的最近播放"
                      className="text-zinc-400 transition active:scale-90 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-4 w-4 ${busySongs ? 'animate-spin' : ''}`} />
                    </button>
                  }
                >
                  最近播放
                </TaSectionTitle>
                {songs.length === 0 ? (
                  busySongs ? (
                    <>
                      <SkelRow />
                      <SkelRow />
                      <SkelRow />
                    </>
                  ) : !bootOk ? (
                    <BootRetryCard onRetry={() => ctx.onRefresh('songs')} />
                  ) : (
                    <TaEmpty text="TA 最近没在听歌" />
                  )
                ) : (
                  songs.map((s, i) => (
                    <TaSongRow
                      key={`${s.song}-${i}`}
                      song={s}
                      index={i}
                      active={miniSong?.song === s.song && miniSong?.artist === s.artist}
                      playing={playing}
                      onOpen={() => openSongAt(i)}
                      onDeny={denyAdd}
                    />
                  ))
                )}

                {/* TA 的歌单（toplist 横滑卡同款：150px 渐变封面 + when 角标 + 歌单名 + desc） */}
                <TaSectionTitle
                  right={
                    <button
                      type="button"
                      onClick={() => ctx.onRefresh('playlists')}
                      disabled={busyPls}
                      aria-label="换一批 TA 的歌单"
                      className="text-zinc-400 transition active:scale-90 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-4 w-4 ${busyPls ? 'animate-spin' : ''}`} />
                    </button>
                  }
                >
                  TA 的歌单
                </TaSectionTitle>
                {playlists.length === 0 ? (
                  busyPls ? (
                    <SkelPlCards />
                  ) : (
                    <TaEmpty text="TA 还没建歌单" />
                  )
                ) : (
                  <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-1" data-testid="peek-music-playlists">
                    {playlists.map((pl) => (
                      <button
                        key={pl.name}
                        type="button"
                        onClick={() => setOpenPlaylist(pl)}
                        data-testid={`peek-music-pl-${pl.name}`}
                        className="w-[150px] shrink-0 text-left active:scale-[0.98]"
                      >
                        <div className="relative">
                          <TaCover
                            seed={pl.name}
                            kind="list"
                            className="h-[150px] w-[150px]"
                            rounded="rounded-xl"
                            iconCls="h-10 w-10"
                          />
                          <span className="absolute bottom-1.5 left-2 rounded-full bg-black/45 px-2 py-0.5 text-[9px] text-white">
                            {pl.when}
                          </span>
                        </div>
                        <p className="mt-1.5 truncate text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                          {pl.name}
                        </p>
                        <p className="mt-0.5 truncate text-[10px] text-zinc-400">{pl.desc}</p>
                      </button>
                    ))}
                  </div>
                )}

                <p className="px-4 pb-2 pt-4 text-center text-[11px] text-zinc-400/70">
                  TA 的音乐内容由 AI 按人设与你们的记忆生成
                </p>
              </div>
            )}

            {/* ============ 心动（MusicHeart 同款深色沉浸） ============ */}
            {tab === 'heart' && (
              <div
                className="h-full overflow-y-auto overscroll-contain bg-gradient-to-b from-[#3C3C41] via-[#26262A] to-[#101012] pb-[126px]"
                data-testid="peek-music-heart"
              >
                {/* 顶栏（深色版：白字居中标题） */}
                <div className="sticky top-0 z-20 flex items-center justify-center px-4 pb-2 pt-[54px]">
                  <span className="text-[19px] font-bold text-white">心动</span>
                </div>

                {/* TA 的心动电台大卡（「心动模式」红徽章 + TA 头像 + 大圆播放钮） */}
                <div className="mx-4 mt-1 rounded-2xl bg-white/10 p-4 ring-1 ring-white/15 backdrop-blur-2xl">
                  <span
                    className="mb-1 flex w-fit items-center gap-1 rounded-full bg-[#C20C0C] px-2.5 py-[3px] text-[10px] font-medium text-white shadow-[0_2px_10px_rgba(194,12,12,0.45)]"
                    data-testid="peek-music-heart-badge"
                  >
                    <Heart className="h-2.5 w-2.5" fill="currentColor" />
                    心动模式
                  </span>
                  <div className="mt-2.5 flex items-center gap-3.5">
                    <span className="h-14 w-14 shrink-0 overflow-hidden rounded-full ring-1 ring-white/20">
                      <RoundAvatar src={taAvatar} name={charName} size={56} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[16px] font-bold text-white">{charName} 的心动电台</p>
                      <p className="mt-1 text-[12px] leading-snug text-white/60">根据 TA 最近的心情挑了几首</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => (heartPicks.length > 0 ? openSongAt(heartPicks[0].i) : showToast('TA 最近没听歌，电台先歇会儿'))}
                      aria-label="播放心动歌单"
                      data-testid="peek-music-heart-play"
                      className="flex h-[62px] w-[62px] shrink-0 items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/15 backdrop-blur-xl transition active:scale-95 active:bg-white/20"
                    >
                      <Play className="ml-1 h-7 w-7" fill="currentColor" strokeWidth={0} />
                    </button>
                  </div>
                </div>

                {/* 心动歌单行（MusicHeart 推荐列表同款深色行 + hash 挑 3 首） */}
                {heartPicks.length === 0 ? (
                  busySongs ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-white/45">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      正在根据 TA 的口味挑歌…
                    </div>
                  ) : (
                    <TaEmpty text="TA 最近没听歌，心动电台先歇会儿" />
                  )
                ) : (
                  <>
                    <div className="flex items-center justify-between px-4 pb-1 pt-5">
                      <h2 className="text-[16px] font-bold text-white">
                        心动歌单 <span className="text-[12px] font-normal text-white/40">{heartPicks.length} 首</span>
                      </h2>
                    </div>
                    <div className="space-y-0.5 px-1 pb-2" data-testid="peek-music-heart-list">
                      {heartPicks.map(({ s, i }, k) => (
                        <button
                          key={`${s.song}-${i}`}
                          type="button"
                          onClick={() => openSongAt(i)}
                          data-testid={`peek-music-heart-song-${s.song}`}
                          className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left active:bg-white/10"
                        >
                          <TaCover seed={`${s.song}-${s.artist}`} className="h-11 w-11 shrink-0" rounded="rounded-lg" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[14px] leading-tight text-white/92">{s.song}</p>
                            <p className="mt-0.5 truncate text-[11px] leading-tight text-white/45">
                              {s.artist} · {reasonOf(s.song)}
                            </p>
                          </div>
                          {isVip(s.song) && <VipSongBadge />}
                          <span className="w-6 shrink-0 text-center text-[13px] tabular-nums text-white/25">{k + 1}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* ============ 搜索（MusicSearch 同款玻璃搜索条 + 实时过滤） ============ */}
            {tab === 'search' && (
              <div className="flex h-full flex-col" data-testid="peek-music-search">
                {/* 搜索栏（同款胶囊框：放大镜 + 输入 + 清除 + 分隔线 + 搜索钮） */}
                <div className="sticky top-0 z-20 bg-[#F8F8F8]/95 px-4 pb-2 pt-[54px] backdrop-blur-xl dark:bg-black/95">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-[38px] min-w-0 flex-1 items-center rounded-full border border-white/60 bg-white/75 px-3 ring-1 ring-black/[0.06] backdrop-blur-xl backdrop-saturate-150 dark:border-white/10 dark:bg-zinc-900/75 dark:ring-white/10">
                      <Search className="h-[17px] w-[17px] shrink-0 text-zinc-500 dark:text-zinc-400" />
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="搜索 TA 听过的歌"
                        data-testid="peek-music-search-input"
                        className="ml-2 min-w-0 flex-1 bg-transparent text-[14px] text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
                      />
                      {query && (
                        <button type="button" onClick={() => setQuery('')} aria-label="清空" className="shrink-0">
                          <X className="h-4 w-4 text-zinc-400" />
                        </button>
                      )}
                      <span className="mx-2 h-[14px] w-px shrink-0 bg-black/10 dark:bg-white/15" />
                      <button
                        type="button"
                        onClick={() => showToast(q ? `在 TA 最近播放里找「${query.trim()}」` : '搜搜 TA 最近听了什么')}
                        data-testid="peek-music-search-go"
                        className="shrink-0 text-[14px] font-semibold text-zinc-900 active:scale-95 dark:text-zinc-100"
                      >
                        搜索
                      </button>
                    </div>
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto pb-[126px]">
                  {!q ? (
                    <>
                      <div className="mx-4 mt-3 rounded-xl bg-white/70 px-3.5 py-2.5 text-[12px] text-zinc-500 ring-1 ring-black/[0.06] backdrop-blur-xl dark:bg-white/10 dark:text-zinc-400 dark:ring-white/10">
                        输入歌名或歌手，在 TA 最近播放的 {songs.length} 首里翻一翻
                      </div>
                      <div className="pt-1">
                        {songs.map((s, i) => (
                          <TaSongRow
                            key={`${s.song}-${i}`}
                            song={s}
                            index={i}
                            active={miniSong?.song === s.song && miniSong?.artist === s.artist}
                            playing={playing}
                            onOpen={() => openSongAt(i)}
                            onDeny={denyAdd}
                          />
                        ))}
                      </div>
                    </>
                  ) : results.length === 0 ? (
                    <TaEmpty text="没找到 TA 听过这首歌" />
                  ) : (
                    <div className="pt-1" data-testid="peek-music-search-songs">
                      {results.map((s, ri) => {
                        const i = songs.indexOf(s);
                        return (
                          <TaSongRow
                            key={`${s.song}-${i}`}
                            song={s}
                            index={ri}
                            active={miniSong?.song === s.song && miniSong?.artist === s.artist}
                            playing={playing}
                            onOpen={() => openSongAt(i)}
                            onDeny={denyAdd}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ============ 我的（MusicMine 头部同款深色渐变大卡 + 白面板排行/歌单宫格） ============ */}
            {tab === 'mine' && (
              <div className="relative flex h-full flex-col bg-[#F8F8F8] dark:bg-zinc-900" data-testid="peek-music-mine">
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {/* 深色渐变头部（同款：顶栏 + 大圆头像 + 21px 名字 + 签名行 + 统计行 + 胶囊入口） */}
                  <div
                    className="relative text-white"
                    style={{
                      background: `linear-gradient(180deg, ${mineHead.from} 0%, ${mineHead.via} 52%, ${mineHead.to} 100%)`,
                    }}
                  >
                    <div className="flex items-center justify-between px-4 pt-[54px]">
                      <button
                        type="button"
                        onClick={ctx.onBack}
                        aria-label="返回 TA 的主屏"
                        className="p-1 text-white active:scale-90"
                      >
                        <ChevronLeft className="h-6 w-6" />
                      </button>
                      <div className="flex items-center gap-4">
                        <button
                          type="button"
                          onClick={() => showToast('TA 的歌单就看看，别乱动')}
                          aria-label="新建歌单"
                          className="p-1 text-white active:scale-90"
                        >
                          <Plus className="h-[26px] w-[26px]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => showToast('TA 的音乐设置就不看了')}
                          aria-label="更多"
                          className="p-1 text-white active:scale-90"
                        >
                          <MoreVertical className="h-[24px] w-[24px]" />
                        </button>
                      </div>
                    </div>

                    {/* 大头像 */}
                    <div className="mt-1.5 flex justify-center">
                      <div className="relative active:scale-95">
                        <span className="block h-[82px] w-[82px] overflow-hidden rounded-full">
                          <RoundAvatar src={taAvatar} name={charName} size={82} />
                        </span>
                        <span className="absolute inset-0 rounded-full ring-[3px] ring-white/90" />
                      </div>
                    </div>

                    {/* 昵称 + 档案签名 */}
                    <div className="mt-2 flex items-center justify-center gap-2 px-6">
                      <h2 className="max-w-[62%] truncate bg-clip-text text-[21px] font-bold text-white">
                        {charName}
                      </h2>
                    </div>
                    <p className="mt-1 w-full truncate px-10 text-center text-[12px] text-white/60">TA 的音乐档案</p>

                    {/* 统计行（真实计数：最近播放 N / 歌单 N / 等级 hash） */}
                    <div className="mt-2 flex items-center justify-center gap-7">
                      <div className="flex items-baseline gap-1">
                        <span className="text-[15px] font-bold">{songs.length}</span>
                        <span className="text-[12px] text-white/60">最近播放</span>
                      </div>
                      <div className="flex items-baseline gap-1">
                        <span className="text-[15px] font-bold">{playlists.length}</span>
                        <span className="text-[12px] text-white/60">歌单</span>
                      </div>
                      <div className="flex items-baseline gap-1">
                        <span className="text-[15px] font-bold">Lv.{1 + (hashOf(ctx.contact.id, 23) % 9)}</span>
                        <span className="text-[12px] text-white/60">等级</span>
                      </div>
                    </div>

                    {/* 胶囊入口（同款一行五格） */}
                    <div className="mt-3 grid grid-cols-5 items-center gap-2 px-4">
                      <button
                        type="button"
                        onClick={() => setTab('home')}
                        className="flex h-11 w-full min-w-0 items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/10 px-1 text-[13px] text-white/90 backdrop-blur-xl active:bg-white/20"
                      >
                        <Clock3 className="h-[18px] w-[18px]" />
                        最近
                      </button>
                      <button
                        type="button"
                        onClick={() => showToast('TA 的红心歌单藏得可深了')}
                        className="flex h-11 w-full min-w-0 items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/10 px-1 text-[13px] text-white/90 backdrop-blur-xl active:bg-white/20"
                      >
                        <Heart className="h-[18px] w-[18px]" />
                        红心
                      </button>
                      <button
                        type="button"
                        onClick={() => showToast('TA 的听歌排行就在下面')}
                        className="flex h-11 w-full min-w-0 items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/10 px-1 text-[13px] text-white/90 backdrop-blur-xl active:bg-white/20"
                      >
                        <BarChart2 className="h-[18px] w-[18px]" />
                        排行
                      </button>
                      <button
                        type="button"
                        onClick={() => showToast('歌单在下面的宫格里')}
                        className="flex h-11 w-full min-w-0 items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/10 px-1 text-[13px] text-white/90 backdrop-blur-xl active:bg-white/20"
                      >
                        <ListMusic className="h-[18px] w-[18px]" />
                        歌单
                      </button>
                      <button
                        type="button"
                        onClick={() => showToast('TA 的音乐设置就不看了')}
                        aria-label="更多"
                        className="flex h-11 w-full min-w-0 items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/10 px-1 text-[13px] text-white/90 backdrop-blur-xl active:bg-white/20"
                      >
                        <Settings2 className="h-[18px] w-[18px]" />
                      </button>
                    </div>

                    {/* 白色面板圆角帽（同款衔接） */}
                    <div className="mt-3 h-[16px] rounded-t-[16px] bg-[#F8F8F8] dark:bg-zinc-900" />
                  </div>

                  {/* ================= 白色面板 ================= */}
                  <div className="bg-[#F8F8F8] dark:bg-zinc-900">
                    {/* 听歌排行（hash 播放次数「N次」，前三名红字） */}
                    <div className="flex items-center justify-between px-5 pb-1 pt-4">
                      <h2 className="text-[16px] font-bold text-zinc-900 dark:text-zinc-100">
                        听歌排行 <span className="text-[12px] font-normal text-zinc-400">最近一周</span>
                      </h2>
                      <button
                        type="button"
                        onClick={() => ctx.onRefresh('songs')}
                        disabled={busySongs}
                        aria-label="换一批 TA 的听歌排行"
                        className="text-zinc-400 transition active:scale-90 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-[16px] w-[16px] ${busySongs ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                    {songs.length === 0 ? (
                      busySongs ? (
                        <>
                          <SkelRow />
                          <SkelRow />
                        </>
                      ) : (
                        <p className="px-5 py-3 text-[12px] text-zinc-400">TA 最近一周没听歌</p>
                      )
                    ) : (
                      <div data-testid="peek-music-rank">
                        {ranked.map((r, i) => (
                          <button
                            key={`${r.s.song}-${r.i}`}
                            type="button"
                            onClick={() => openSongAt(r.i)}
                            className="flex w-full items-center gap-3 px-5 py-2 text-left active:bg-black/5 dark:active:bg-white/10"
                          >
                            <span
                              className={`w-[18px] shrink-0 text-center text-[15px] tabular-nums ${
                                i < 3 ? 'font-bold text-[#EC4141]' : 'text-zinc-400 dark:text-zinc-500'
                              }`}
                            >
                              {i + 1}
                            </span>
                            <TaCover seed={`${r.s.song}-${r.s.artist}`} className="h-10 w-10 shrink-0" rounded="rounded-lg" iconCls="h-4 w-4" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[14px] text-zinc-900 dark:text-zinc-100">{r.s.song}</p>
                              <p className="truncate text-[11px] text-zinc-400">{r.s.artist}</p>
                            </div>
                            <span className="shrink-0 text-[12px] tabular-nums text-zinc-400">{r.n}次</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* TA 的歌单宫格（推荐歌单网格同款三列） */}
                    <div className="flex items-center justify-between px-5 pb-1 pt-5">
                      <h2 className="text-[16px] font-bold text-zinc-900 dark:text-zinc-100">
                        TA 的歌单 <span className="text-[12px] font-normal text-zinc-400">{playlists.length} 个</span>
                      </h2>
                    </div>
                    {playlists.length === 0 ? (
                      busyPls ? (
                        <div className="grid grid-cols-3 gap-x-3 gap-y-3 px-4">
                          {[0, 1, 2].map((k) => (
                            <div
                              key={k}
                              className="aspect-square w-full animate-pulse rounded-xl bg-black/10 dark:bg-white/10"
                            />
                          ))}
                        </div>
                      ) : (
                        <TaEmpty text="TA 还没建歌单" />
                      )
                    ) : (
                      <div className="grid grid-cols-3 gap-x-3 gap-y-3 px-4">
                        {playlists.map((pl) => (
                          <button
                            key={pl.name}
                            type="button"
                            onClick={() => setOpenPlaylist(pl)}
                            className="text-left active:scale-[0.98]"
                          >
                            <TaCover seed={pl.name} kind="list" className="aspect-square w-full" rounded="rounded-xl" iconCls="h-8 w-8" />
                            <p className="mt-1 line-clamp-2 text-[11px] leading-tight text-zinc-700 dark:text-zinc-300">
                              {pl.name}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}

                    <p className="px-4 pb-[126px] pt-4 text-center text-[11px] text-zinc-400/70">
                      TA 的音乐内容由 AI 按人设与你们的记忆生成
                    </p>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* ===== 底部毛玻璃胶囊 TabBar（MusicTabBar 同款；歌单页不显示，播放页盖在其上） ===== */}
      {!openPlaylist && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 px-4 pb-[max(10px,env(safe-area-inset-bottom))]">
          <TaTabBar tab={tab} onTab={setTab} />
        </div>
      )}

      {/* ===== 全屏播放页（z 最高，盖住一切） ===== */}
      {openPlayer && (
        <PeekPlayer
          now={openPlayer}
          playing={playing}
          liked={liked.has(openPlayer.song)}
          avatar={taAvatar}
          mode={mode}
          onToggle={togglePlay}
          onClose={() => setOpenPlayer(null)}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          onLike={() => toggleLike(openPlayer.song)}
          onMode={cycleMode}
          onQueue={() => showToast('TA 的播放列表就这些歌')}
          onComment={() => showToast('TA 的评论区就先不翻了')}
        />
      )}

      {/* ===== 迷你播放条（MiniBar 同款：贴 TabBar 上方 62px；歌单页贴底；播放页打开时隐藏） ===== */}
      {miniSong && !openPlayer && (
        <div
          className="pointer-events-none absolute inset-x-0 z-[40]"
          style={{ bottom: openPlaylist ? 0 : 62 }}
          data-testid="peek-music-minibar-wrap"
        >
          <TaMiniBar
            now={miniSong}
            playing={playing}
            onOpen={reopenPlayer}
            onToggle={togglePlay}
            onQueue={() => showToast('TA 的播放列表就这些歌')}
          />
        </div>
      )}

      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}
