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
 * （attempted ref 防重，生成中显示骨架）。
 * v4.9.84 机主令「音乐APP的歌可以听，可以搜索」：真播放升级——点 pack.songs 里的歌先在网易云
 * 搜同名曲（按歌名|歌手缓存匹配结果），songUrl 拿直链后经 /api/music/stream 同源代理用本地
 * audio 播放（独立于机主手机的全局 useMusic 播放状态，互不影响）；真封面进黑胶盘标、真进度可
 * 点击跳转、播完自动下一首；搜不到/放失败回落原假进度模式（黑胶仍能转）。搜索tab新增「全网曲库」：
 * 输入任意歌名点搜索，网易云结果点开直接真播。
 * v4.9.85 机主令「音乐APP歌封面，让它显示真实的歌封面」：打开 App 把 TA 最近播放逐首在网易云
 * 搜出真实专辑封面（kv 持久化：song|artist → pic url），所有封面位（最近播放/心动/听歌排行/歌单卡/
 * 歌单详情/黑胶盘标/迷你条）优先铺真图，搜不到回落原渐变；歌单卡借分到的第一首歌的封面。
 * v4.9.83 机主令「如果我和他在一起听，那查手机音乐APP也同样在一起听」：与 TA 的
 * 一起听会话活跃时订阅全局 useMusic store——首页横幅 + 一起听播放页实时镜像真实歌曲与播放态。
 * TA 的音乐内容由 AI 按 TA 人设与你们的记忆生成。
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  ArrowLeft, BarChart2, CalendarDays, Check, ChevronDown, ChevronLeft, Clock3, Disc3, Heart,
  ListMusic, ListPlus, Loader2, MessageCircle, MessageCircleMore, MoreVertical, Music2, Pause, Play, Plus,
  RefreshCw, Search, SendHorizonal, Settings2, Shuffle, SkipBack, SkipForward, Smile, Users, X,
} from 'lucide-react';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { VipSongBadge } from '@/components/apps/music-vip-badge';
import { avatarFor, type ContactRecord } from '@/lib/contacts';
import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import { useMusic, mediaProxyUrl } from '@/lib/ios/music-store';
import {
  search as ncmSearch, songArtistText, songCover, songDurationMs, songUrl, lyricOf, buildLyricLines, type NcmSong,
} from '@/lib/ios/music-api';
import type { PeekPlaylist, PeekSong } from '@/lib/phone-peek';
import type { PeekPageCtx } from './pages';
// v4.9.89 一起听里替 TA 发的消息也要记行动日志（TA 在真实聊天里知道是自己对象替发的）
import { pushPeekAction } from './peek-store';
// v4.9.92 机主令「查手机音乐APP界面一起听要跟机主的一样」：直接复用机主音乐 App 的 TogetherHead
import { PauseBarsIcon, PlayTriIcon, TogetherHead } from '@/components/apps/music-player';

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

/** ms → m:ss（搜索结果的时长展示） */
function fmtMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  return fmtClock(Math.round(ms / 1000));
}

/**
 * 本地真音频引擎（v4.9.84 机主令「音乐 APP 的歌可以听」）：独立于机主手机的全局
 * useMusic（那是机主自己的播放状态，不能被 TA 的手机改掉）；songUrl 拿直链后经
 * /api/music/stream 同源代理播放；搜不到/放失败由调用方回落假进度模式。
 * v4.9.100 机主令「播放音乐要全局播放」：音频元素升模块级单例 + 模块级状态广播
 * （useSyncExternalStore 订阅）——退出查手机/切到别的 App，歌继续在后台放，
 * 重新进 TA 的音乐 App 时播放位置/歌曲/封面从单例状态无缝接回。
 */
interface PeekAudioSnap {
  loading: boolean;
  playing: boolean;
  pos: number;
  dur: number;
  /** 当前在播的歌（跨挂载保留：重进 App 恢复播放页/迷你条） */
  now: NowSong | null;
  /** 真播网易云直链中（false = 假进度黑胶模式） */
  on: boolean;
  /** 假进度模式的「播放中」（跨挂载保留） */
  fake: boolean;
}
let peekSnap: PeekAudioSnap = { loading: false, playing: false, pos: 0, dur: 0, now: null, on: false, fake: false };
const peekSubs = new Set<() => void>();
let peekAudioEl: HTMLAudioElement | null = null;
let peekEnded: (() => void) | null = null;
let peekFail: (() => void) | null = null;
function peekSet(patch: Partial<PeekAudioSnap>) {
  peekSnap = { ...peekSnap, ...patch };
  for (const f of peekSubs) f();
}
function ensurePeekAudio(): HTMLAudioElement {
  if (peekAudioEl) return peekAudioEl;
  const a = new Audio();
  a.preload = 'auto';
  a.addEventListener('timeupdate', () => peekSet({ pos: a.currentTime }));
  a.addEventListener('durationchange', () => peekSet({ dur: Number.isFinite(a.duration) ? a.duration : 0 }));
  a.addEventListener('playing', () => peekSet({ playing: true, loading: false }));
  a.addEventListener('pause', () => peekSet({ playing: false }));
  a.addEventListener('ended', () => {
    peekSet({ playing: false });
    peekEnded?.();
  });
  a.addEventListener('error', () => {
    peekSet({ playing: false, loading: false });
    peekFail?.();
  });
  peekAudioEl = a;
  return a;
}
function usePeekAudio() {
  const snap = useSyncExternalStore(
    (cb) => {
      peekSubs.add(cb);
      return () => peekSubs.delete(cb);
    },
    () => peekSnap,
    () => peekSnap,
  );

  /** 按网易云歌曲 id 起播（失败 reject，调用方回落假模式） */
  const playId = useCallback(async (id: number) => {
    const a = ensurePeekAudio();
    peekSet({ loading: true });
    try {
      const u = await songUrl(id, 'standard');
      if (!u.url) throw new Error('no url');
      a.src = mediaProxyUrl(u.url);
      a.currentTime = 0;
      peekSet({ pos: 0, dur: 0 });
      await a.play();
    } catch {
      peekSet({ loading: false });
      peekFail?.();
      throw new Error('play failed');
    }
  }, []);

  const toggle = useCallback(() => {
    const a = peekAudioEl;
    if (!a) return;
    if (a.paused) void a.play();
    else a.pause();
  }, []);

  const seek = useCallback((pct: number) => {
    const a = peekAudioEl;
    if (!a || !Number.isFinite(a.duration) || a.duration <= 0) return;
    a.currentTime = Math.min(a.duration - 0.2, Math.max(0, a.duration * pct));
    peekSet({ pos: a.currentTime });
  }, []);

  const reset = useCallback(() => {
    const a = peekAudioEl;
    if (a) {
      a.pause();
      a.removeAttribute('src');
    }
    peekSet({ playing: false, pos: 0, dur: 0, loading: false, now: null, on: false, fake: false });
  }, []);

  return {
    ...snap,
    playId,
    toggle,
    seek,
    reset,
    setLoading: useCallback((v: boolean) => peekSet({ loading: v }), []),
    setNow: useCallback((s: NowSong | null) => peekSet({ now: s }), []),
    setOn: useCallback((v: boolean) => peekSet({ on: v }), []),
    setFake: useCallback((v: boolean | ((prev: boolean) => boolean)) => peekSet({ fake: typeof v === 'boolean' ? v : v(peekSnap.fake) }), []),
    setEnded: (fn: (() => void) | null) => {
      peekEnded = fn;
    },
    setFail: (fn: (() => void) | null) => {
      peekFail = fn;
    },
  };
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

/** 当前播放页数据（v4.9.84：真播放升级——ncmId/cover 有值 = 网易云直链正在放；
 *  index 为 pack.songs 内下标，-1 = 来自全网搜索结果不参与切歌） */
interface NowSong {
  song: string;
  artist: string;
  index: number;
  /** 网易云歌曲 id（点搜到的歌直接播） */
  ncmId?: number;
  /** 网易云封面（http 直链，渲染时走 stream 代理） */
  cover?: string;
  /** 时长 ms（搜索结果才有） */
  durMs?: number;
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
  cover,
}: {
  seed: string;
  kind?: 'song' | 'list';
  className: string;
  rounded: string;
  iconCls?: string;
  /** v4.9.85 机主令「歌封面显示真实的」：网易云真实专辑封面（http 直链；空 = 渐变+图标兜底） */
  cover?: string;
}) {
  if (cover) {
    return (
      <div className={`overflow-hidden ${rounded} ${className}`} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={mediaProxyUrl(cover)} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
      </div>
    );
  }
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
  cover,
  onOpen,
  onDeny,
}: {
  song: PeekSong;
  index?: number;
  active?: boolean;
  playing?: boolean;
  /** v4.9.85 网易云真实封面（无 = 渐变兜底） */
  cover?: string;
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
        <TaCover seed={`${song.song}-${song.artist}`} className="h-11 w-11 shrink-0" rounded="rounded-lg" cover={cover} />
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
  cover,
  onOpen,
  onToggle,
  onQueue,
}: {
  now: NowSong;
  playing: boolean;
  /** v4.9.85 真实封面（真播 = audioCover；假模式 = songCovers / 搜到的歌自带封面） */
  cover?: string;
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
        <TaCover seed={now.song} className="h-[34px] w-[34px] shrink-0" rounded="rounded-full" iconCls="h-4 w-4" cover={cover} />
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

/** 暂停/播放几何 v4.9.99 起从 music-player 导入（机主/查手机一套 SVG） */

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
  cover,
  covers,
  onBack,
  onOpenAt,
  onDeny,
  onToast,
}: {
  playlist: PeekPlaylist;
  list: { s: PeekSong; i: number }[];
  charName: string;
  /** v4.9.85 歌单封面 = 该歌单分到的第一首歌的网易云真实封面（无 = 渐变兜底） */
  cover?: string;
  /** v4.9.85 song|artist → 真实封面（歌单里的歌曲行用） */
  covers?: Record<string, string>;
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
            cover={cover}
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
              <TaSongRow key={`${s.song}-${i}`} song={s} index={i} cover={covers?.[`${s.song}|${s.artist}`]} onOpen={() => onOpenAt(i)} onDeny={onDeny} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- 听歌排行独立整页（v4.9.86 机主令「我的界面听歌排行要单独的界面」：
//     机主 RecordPage 同款——顶栏返回+标题 / TA 头部（大圆头像+名字）/ 最近一周·全部时间 tab /
//     排行列表（前三红字 + N次） ----------------

function PeekRankPage({
  charName,
  avatar,
  songs,
  covers,
  busy,
  onRefresh,
  onOpenAt,
  onBack,
}: {
  charName: string;
  avatar: string | null;
  songs: PeekSong[];
  covers: Record<string, string>;
  busy: boolean;
  onRefresh: () => void;
  onOpenAt: (i: number) => void;
  onBack: () => void;
}) {
  const [range, setRange] = useState<'week' | 'all'>('week');
  const ranked = useMemo(() => {
    const mult = range === 'week' ? 1 : 6;
    return songs
      .map((s, i) => ({
        s,
        i,
        n:
          (18 + (hashOf(s.song, 41) % 90)) * mult +
          (range === 'all' ? hashOf(s.artist, 43) % 40 : 0),
      }))
      .sort((a, b) => b.n - a.n);
  }, [songs, range]);
  const totalPlays = ranked.reduce((n, r) => n + r.n, 0);
  return (
    <div className="absolute inset-0 z-[60] flex flex-col bg-white dark:bg-zinc-900" data-testid="peek-music-rank-page">
      {/* 顶栏：返回 + 标题（机主同款） */}
      <div className="flex items-center gap-2 px-4 pb-2 pt-[54px]">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回"
          data-testid="peek-music-rank-back"
          className="-ml-1 p-1 text-zinc-700 active:scale-90 dark:text-zinc-200"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
        <h1 className="text-[17px] font-semibold text-zinc-900 dark:text-zinc-100">听歌排行</h1>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onRefresh}
          disabled={busy}
          aria-label="换一批 TA 的听歌排行"
          className="p-1.5 text-zinc-400 transition active:scale-90 disabled:opacity-50"
        >
          <RefreshCw className={`h-[17px] w-[17px] ${busy ? 'animate-spin' : ''}`} />
        </button>
      </div>
      {/* 头部：TA 大圆头像 + 名字 + 累计播放 */}
      <div className="flex flex-col items-center gap-1.5 px-4 pb-3">
        <span className="h-[62px] w-[62px] overflow-hidden rounded-full ring-1 ring-black/5 dark:ring-white/10">
          <RoundAvatar src={avatar} name={charName} size={62} />
        </span>
        <p className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">{charName}</p>
        <p className="text-[11px] text-zinc-400">累计播放 {totalPlays} 次</p>
      </div>
      {/* 周/总 tab（机主同款分段） */}
      <div className="flex justify-center px-4 pb-2">
        <div className="flex rounded-full bg-zinc-100 p-[3px] dark:bg-zinc-800" role="tablist" aria-label="排行范围">
          {([['week', '最近一周'], ['all', '全部时间']] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={range === key}
              onClick={() => setRange(key)}
              className={`rounded-full px-4 py-[6px] text-[13px] font-medium transition-all active:scale-95 ${
                range === key
                  ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white'
                  : 'text-zinc-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {/* 排行列表 */}
      <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto pb-[max(16px,env(safe-area-inset-bottom))]" data-testid="peek-music-rank-list">
        {ranked.length === 0 ? (
          <p className="px-5 py-6 text-[13px] text-zinc-400">TA 还没听歌，排行先空着</p>
        ) : (
          ranked.map((r, i) => (
            <button
              key={`${r.s.song}-${r.i}`}
              type="button"
              onClick={() => onOpenAt(r.i)}
              className="flex w-full items-center gap-3 px-5 py-2 text-left active:bg-black/5 dark:active:bg-white/10"
            >
              <span
                className={`w-[18px] shrink-0 text-center text-[15px] tabular-nums ${
                  i < 3 ? 'font-bold text-[#EC4141]' : 'text-zinc-400 dark:text-zinc-500'
                }`}
              >
                {i + 1}
              </span>
              <TaCover seed={`${r.s.song}-${r.s.artist}`} className="h-10 w-10 shrink-0" rounded="rounded-lg" iconCls="h-4 w-4" cover={covers[`${r.s.song}|${r.s.artist}`]} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] text-zinc-900 dark:text-zinc-100">{r.s.song}</span>
                <span className="mt-0.5 block truncate text-[11px] text-zinc-400">{r.s.artist}</span>
              </span>
              <span className="shrink-0 text-[12px] tabular-nums text-zinc-400">{r.n}次</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

// ---------------- 全屏播放页（MusicPlayer 黑胶 vinyl 版式同款，数据/交互全换 TA 的） ----------------

function PeekPlayer({
  now,
  playing,
  loading = false,
  liked,
  avatar,
  cover = '',
  mode,
  pos,
  dur,
  onSeek,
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
  /** 正在解析直链/缓冲中（大圆钮转圈） */
  loading?: boolean;
  liked: boolean;
  avatar: string | null;
  /** 网易云真封面（空 = TA 头像/渐变兜底） */
  cover?: string;
  mode: 'shuffle' | 'repeat';
  /** 真播放位置（秒；与 dur 配套为真进度模式） */
  pos?: number;
  /** 真时长（秒；0 = 假进度模式） */
  dur?: number;
  /** 点击进度条跳到那个位置（仅真进度模式） */
  onSeek?: (pct: number) => void;
  onToggle: () => void;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
  onLike: () => void;
  onMode: () => void;
  onQueue: () => void;
  onComment: () => void;
}) {
  const real = typeof dur === 'number' && dur > 0;
  const prog = fakeProgress(now.song);
  const pct = real ? Math.min(100, ((pos ?? 0) / dur!) * 100) : prog.pct;
  const curSec = real ? Math.floor(pos ?? 0) : Math.round((prog.dur * prog.pct) / 100);

  // ---------------- v4.9.86 机主令「音乐真播放时显示滚动歌词」：网易云歌词接口接入 ----------------
  /** 歌词视图开关（机主同款交互：点黑胶盘切换歌词；点歌词区任意处回黑胶） */
  const [lyricOpen, setLyricOpen] = useState(false);
  const [lyricLines, setLyricLines] = useState<{ t: number; text: string; tr: string }[]>([]);
  const [lyricLoading, setLyricLoading] = useState(false);
  const lyricBoxRef = useRef<HTMLDivElement | null>(null);
  const lyricLineRefs = useRef<(HTMLSpanElement | null)[]>([]);
  /** 已加载过歌词的 id（防重复拉取） */
  const lyricLoadedFor = useRef(0);
  useEffect(() => {
    const id = now.ncmId ?? 0;
    if (!real || !id || !lyricOpen || lyricLoadedFor.current === id) return;
    lyricLoadedFor.current = id;
    setLyricLoading(true);
    setLyricLines([]);
    void lyricOf(id)
      .then((ly) => setLyricLines(buildLyricLines(ly)))
      .catch(() => setLyricLines([]))
      .finally(() => setLyricLoading(false));
  }, [lyricOpen, now.ncmId, real]);
  /** 当前行下标（t <= 当前播放秒） */
  const activeLine = useMemo(() => {
    let idx = -1;
    const p = pos ?? 0;
    for (let k = 0; k < lyricLines.length; k++) {
      if (lyricLines[k].t <= p + 0.2) idx = k;
      else break;
    }
    return idx;
  }, [lyricLines, pos]);
  /** 自动滚到当前行居中（机主同款跟随） */
  useEffect(() => {
    if (!lyricOpen || activeLine < 0) return;
    const box = lyricBoxRef.current;
    const el = lyricLineRefs.current[activeLine];
    if (!box || !el) return;
    box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2, behavior: 'smooth' });
  }, [activeLine, lyricOpen]);
  useEffect(() => {
    lyricLineRefs.current = [];
  }, [now.ncmId]);

  const vinylFace = cover
    ? // eslint-disable-next-line @next/next/no-img-element
      (<img src={mediaProxyUrl(cover)} alt={now.song} draggable={false} className="h-full w-full object-cover" />)
    : avatar
      ? // eslint-disable-next-line @next/next/no-img-element
        (<img src={avatar} alt={now.song} draggable={false} className="h-full w-full object-cover" />)
      : (<div className={`h-full w-full bg-gradient-to-br ${gradOf(now.song)}`} aria-hidden="true" />);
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

        {/* v4.9.97 机主令「把正在和机主一起听删除，在一起听的话点播放器显示的就是
            一起听界面」：胶囊入口整体退役——一起听活跃时 PeekMusicPage 直接把播放页
            渲染成 PeekTogetherPlayer，不需要任何入口了（见下方 openPlayer 渲染分支） */}

        {/* 歌词视图（v4.9.86 机主令「音乐真播放时显示滚动歌词」：仿网易云歌词页——
            头部歌名/歌手即顶栏、当前行高亮放大自动居中、其余行淡出聚焦、点歌词区任意处回黑胶） */}
        {lyricOpen && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="peek-music-lyrics">
            <div className="flex shrink-0 items-center gap-2 px-5 pb-2 pt-1">
              <button
                type="button"
                onClick={() => setLyricOpen(false)}
                aria-label="回到黑胶"
                data-testid="peek-music-lyric-back"
                className="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/80 transition active:scale-90"
              >
                <ChevronLeft className="h-[22px] w-[22px]" strokeWidth={2.2} />
              </button>
              <div className="min-w-0 flex-1 text-center">
                <p className="truncate text-[16px] font-semibold text-white">{now.song}</p>
                <p className="mt-0.5 truncate text-[11px] text-white/50">{now.artist}</p>
              </div>
              <span className="w-9 shrink-0" />
            </div>
            <button
              type="button"
              onClick={() => setLyricOpen(false)}
              aria-label="收起歌词"
              className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-8 pb-6 text-center"
              ref={undefined}
            >
              <div ref={lyricBoxRef} className="min-h-0 flex-1 overflow-y-auto px-8 pb-8 pt-2 text-center" style={{ maxHeight: '100%' }}>
                {lyricLoading ? (
                  <p className="pt-16 text-[13px] text-white/50">歌词赶来的路上…</p>
                ) : lyricLines.length === 0 ? (
                  <p className="pt-16 text-[13px] text-white/50">这首歌没有歌词，听听旋律吧</p>
                ) : (
                  <div className="flex flex-col items-center gap-[18px]">
                    {lyricLines.map((l, k) => (
                      <span
                        key={k}
                        ref={(el) => {
                          lyricLineRefs.current[k] = el;
                        }}
                        className={`block max-w-[92%] whitespace-pre-wrap break-words transition-all duration-300 ${
                          k === activeLine
                            ? 'text-[16px] font-semibold leading-relaxed text-white'
                            : 'text-[14px] leading-relaxed text-white/35'
                        }`}
                      >
                        {l.text || '……'}
                        {l.tr ? (
                          <span
                            className={`mt-1 block text-[11px] leading-relaxed ${
                              k === activeLine ? 'text-white/60' : 'text-white/25'
                            }`}
                          >
                            {l.tr}
                          </span>
                        ) : null}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </button>
          </div>
        )}

        {/* 黑胶 + 歌名（lyricOpen 时让位给歌词视图） */}
        {!lyricOpen && (
        <>
        <div className="relative flex min-h-0 flex-1 items-center justify-center px-8 pt-4">
          <button
            type="button"
            onClick={() => {
              if (real && now.ncmId) setLyricOpen(true);
              else onToggle();
            }}
            data-testid="peek-music-vinyl"
            aria-label={real && now.ncmId ? '查看歌词' : playing ? '暂停' : '播放'}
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
              {/* 盘标：v4.9.84 网易云真封面 → TA 头像 → 暖色渐变兜底（黑细圈分隔纹路） */}
              <div className="absolute inset-[20.5%] overflow-hidden rounded-full ring-[3px] ring-black/80">
                {vinylFace}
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
        </>
        )}

        {/* 进度条（v4.9.84：真播放走真进度/可点击跳转；假模式仍按歌名 hash 假进度；歌词视图也共用） */}
        <div className="px-6 pt-2">
          <div
            role={real && onSeek ? 'slider' : undefined}
            aria-label={real ? '播放进度' : undefined}
            aria-valuenow={real ? Math.round(pct) : undefined}
            className="relative h-5 w-full"
            onClick={(e) => {
              if (!real || !onSeek) return;
              const r = e.currentTarget.getBoundingClientRect();
              onSeek(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
            }}
          >
            <div className="absolute left-0 right-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-white/20" />
            <div
              className="absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[#EC4141]"
              style={{ width: `${pct}%` }}
            />
            <div
              className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
              style={{ left: `${pct}%` }}
            />
          </div>
          <div className="mt-1 flex justify-between text-[10px] tabular-nums text-white/50">
            <span>{fmtClock(curSec)}</span>
            <span>{real ? fmtClock(dur!) : fmtClock(prog.dur)}</span>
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
            {loading ? (
              <Loader2 className="h-[36px] w-[36px] animate-spin text-white/90" />
            ) : playing ? (
              <PauseBarsIcon className="h-[38px] w-[38px]" />
            ) : (
              <PlayTriIcon className="h-[38px] w-[38px]" />
            )}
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

        {/* 底部小字（v4.9.84：真播放状态提示） */}
        <p className="pb-7 pt-2 text-center text-[10px] text-white/30">
          {loading ? '正在找这首歌的音频…' : real ? '网易云音乐直链 · 真的在放' : '来自 TA 的最近播放 · 没搜到音频，先转封面'}
        </p>
      </div>
    </div>
  );
}

// ============================================================================
// ---------------- v4.9.83 机主令「如果我和他在一起听，那查手机音乐APP也同样在一起听」 ----------------
// 机主音乐 App 的「一起听」状态存在全局 useMusic store（会话由 music-ai/联机管线驱动）——
// 查手机音乐页直接订阅同一 store：与 TA 的会话活跃时，首页顶部显示【正在和机主一起听】横幅
//（真实当前歌 + 累计时长 + 距离），点开进入一起听播放页（黑胶同步转/停、进度条跟真实播放位置；
// v4.9.99 起播控双端同步——TA 这边点上一首/暂停/下一首，同一个 useMusic store 让机主手机真实生效）。

/** 一起听活跃会话（contactId === 当前 TA 才算——联机 on: 前缀会话不算 TA 的） */
function useTogetherWith(ctx: PeekPageCtx) {
  const tg = useMusic((s) => s.together);
  const current = useMusic((s) => s.current);
  const playing = useMusic((s) => s.playing);
  const position = useMusic((s) => s.position);
  const duration = useMusic((s) => s.duration);
  const active = Boolean(tg && tg.contactId === ctx.contact.id);
  return { tg: active ? tg : null, current, playing, position, duration, active };
}

/** v4.9.89 机主令「一起听不要在首页显示」：首页横幅（TaTogetherBanner）整体退役——
 *  一起听入口移进播放页的「正在和机主一起听」胶囊（机主音乐 App 同款入口） */

/** 一起听界面（v4.9.89 机主令「音乐APP一起听让他和机主的UI一样」：克隆机主音乐 App 一起听聊天视图
 *  （网易云同款）——小黑胶（随真实播放转/停）+ 歌名/歌手行 + TogetherHead 双头像胶囊 +
 *  消息流（双方同款深灰半透明气泡）+ 底部输入条（说点什么… + 笑脸/红色发送 + 推荐入口）；
 *  在 TA 的手机里发消息 = 替 TA 说 → 真落进一起听会话（机主的音乐 App 同步看到），行动日志同记 */
/** v4.9.100 机主令「点击唱片进入歌词界面」：TA 的一起听歌词视图——与机主歌词页同源
 * （共享 useMusic 的 lyricLines，一起听在放哪句就滚到哪句），点顶栏箭头/顶部空白处回唱片。 */
function PeekTogetherLyric({ onBack }: { onBack: () => void }) {
  const current = useMusic((s) => s.current);
  const lyricLines = useMusic((s) => s.lyricLines);
  const lyricLoading = useMusic((s) => s.lyricLoading);
  const loadLyric = useMusic((s) => s.loadLyric);
  const position = useMusic((s) => s.position);
  const duration = useMusic((s) => s.duration);
  const playing = useMusic((s) => s.playing);
  const name = current?.name ?? '';
  const artist = current ? songArtistText(current) : '';
  /* v4.9.103 机主令「歌词界面显示进度条、暂停按钮等」：与唱片视图同口径的进度几何 */
  const durSec = duration > 0 ? duration : current ? Math.max(1, songDurationMs(current) / 1000) : 0;
  const pct = durSec > 0 ? Math.min(100, ((position ?? 0) / durSec) * 100) : 0;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const activeIdx = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < lyricLines.length; i++) {
      if (lyricLines[i].t <= position + 0.2) idx = i;
      else break;
    }
    return idx;
  }, [lyricLines, position]);
  useEffect(() => {
    if (current) void loadLyric(current.id);
  }, [current, loadLyric]);
  useEffect(() => {
    const box = boxRef.current;
    const el = activeIdx >= 0 ? lineRefs.current[activeIdx] : null;
    if (box && el) box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2, behavior: 'smooth' });
  }, [activeIdx]);
  return (
    <div className="absolute inset-0 z-[60] flex flex-col overflow-hidden" data-testid="peek-music-tg-lyric">
      <div className="absolute inset-0 bg-gradient-to-b from-[#2A2A2E] via-[#16161A] to-[#0C0C0E]" />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 顶栏：箭头回唱片 + 居中歌名/歌手（机主歌词态头部同款自担顶栏；
            右侧留位对齐机主头部几何——机主是 ⋮，TA 没有面板就留白） */}
        <div className="flex items-center gap-3 px-5 pb-2 pt-[54px]">
          <button type="button" onClick={onBack} aria-label="回到唱片" data-testid="peek-music-tg-lyric-back">
            <ChevronDown className="h-7 w-7 text-white/85" />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="truncate text-[15px] font-semibold text-white">{name || '正在选歌…'}</p>
            <p className="mt-0.5 truncate text-[11px] text-white/50">{artist}</p>
          </div>
          <span className="h-7 w-7 shrink-0" aria-hidden="true" />
        </div>
        {/* 歌词滚动区：当前行白色加粗，其余半透明；点歌词区以外（顶栏下空白）回唱片。
            v4.9.103 机主令「歌词界面不要显示头像」：头像块退役（机主歌词态同样无头像） */}
        <div
          className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-8"
          onClick={onBack}
        >
          {lyricLoading ? (
            <div className="flex flex-col items-center gap-2 py-14 text-white/40" onClick={(e) => e.stopPropagation()}>
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              <p className="text-[12px]">歌词正在赶来的路上…</p>
            </div>
          ) : lyricLines.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 py-14 text-center text-white/40" onClick={(e) => e.stopPropagation()}>
              <Disc3 className="h-6 w-6" aria-hidden="true" />
              <p className="text-[13px] leading-relaxed">这首歌还没找到歌词
                <br />
                {playing ? '先听着旋律吧' : '点下方播放键放一放再回来看看'}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-[22px] pb-[40%] pt-6" onClick={(e) => e.stopPropagation()}>
              {lyricLines.map((ln, i) => (
                <div
                  key={i}
                  ref={(el) => {
                    lineRefs.current[i] = el;
                  }}
                  className="text-center transition-all duration-300"
                  style={{
                    color: i === activeIdx ? '#FFFFFF' : 'rgba(255,255,255,0.38)',
                    fontWeight: i === activeIdx ? 700 : 400,
                    fontSize: i === activeIdx ? '17px' : '15px',
                    transform: `scale(${i === activeIdx ? 1.02 : 1})`,
                  }}
                >
                  <p className="leading-[1.55]">{ln.text || '♪'}</p>
                  {ln.tr ? (
                    <p className="mt-0.5 text-[12px] leading-[1.4]" style={{ color: i === activeIdx ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.22)' }}>
                      {ln.tr}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
        {/* v4.9.103 机主令「歌词界面显示进度条、暂停按钮等」：底部进度条 + 播控三键
            （与唱片视图/机主播放页同款几何——进度只读镜像，三键直连共享 store 双端同步） */}
        <p className="shrink-0 pt-1 text-center text-[10px] text-white/30">点歌词空白处或左上角箭头回到唱片</p>
        <div className="shrink-0 px-6 pt-1.5">
          <div className="relative h-5 w-full" aria-label="一起听播放进度" data-testid="peek-music-tg-lyric-progress">
            <div className="absolute left-0 right-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-white/20" />
            <div className="absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[#EC4141]" style={{ width: `${pct}%` }} />
            <div className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `${pct}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-[10px] tabular-nums text-white/50">
            <span>{fmtClock(Math.floor(position ?? 0))}</span>
            <span>{fmtClock(Math.round(durSec))}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-center gap-10 pb-4 pt-3" data-testid="peek-music-tg-lyric-controls">
          <button
            type="button"
            aria-label="上一首"
            data-testid="peek-music-tg-lyric-prev"
            onClick={() => {
              void useMusic.getState().prev();
            }}
            className="p-1 text-white/90 active:scale-90"
          >
            <SkipBack className="h-8 w-8" fill="currentColor" strokeLinejoin="round" />
          </button>
          <button
            type="button"
            aria-label={playing ? '暂停' : '播放'}
            data-testid="peek-music-tg-lyric-toggle"
            onClick={() => useMusic.getState().toggle()}
            className="flex h-[62px] w-[62px] items-center justify-center text-white active:scale-95"
          >
            {playing ? <PauseBarsIcon className="h-[38px] w-[38px]" /> : <PlayTriIcon className="h-[38px] w-[38px]" />}
          </button>
          <button
            type="button"
            aria-label="下一首"
            data-testid="peek-music-tg-lyric-next"
            onClick={() => {
              void useMusic.getState().next(false);
            }}
            className="p-1 text-white/90 active:scale-90"
          >
            <SkipForward className="h-8 w-8" fill="currentColor" strokeLinejoin="round" />
          </button>
        </div>
      </div>
    </div>
  );
}

function PeekTogetherPlayer({ ctx, onBack, onToast }: { ctx: PeekPageCtx; onBack: () => void; onToast: (m: string) => void }) {
  const { tg, current, playing, position, duration } = useTogetherWith(ctx);
  const taAvatar = useTaAvatar(ctx.contact);
  const msgs = useMusic((s) => s.togetherMsgs);
  /* v4.9.94 机主令「我想要那种和机主一样的，底部两个tab，一个一起听，一个聊天」：
   * 与机主音乐 App 同口径——进入默认显示一起听（音乐）视图，点右侧聊天图标切聊天视图；
   * 底部常驻「一起听 | 聊天」双 tab 胶囊（机主 modeCapsule 同款样式）。
   * v4.9.100 机主令「点击唱片进入歌词界面」：view 增加 lyric 档（点黑胶进入，机主同款）。 */
  const [view, setView] = useState<'together' | 'chat' | 'lyric'>('together');
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length, view]);
  if (!tg) return null;
  /* v4.9.100 歌词视图：黑胶点击进入，独立整页（tab 胶囊不重复展示——机主同款口径） */
  if (view === 'lyric') return <PeekTogetherLyric onBack={() => setView('together')} />;
  const name = current?.name ?? '';
  const artist = current ? songArtistText(current) : '';
  /** 真封面（网易云）→ TA 头像 → 暖色渐变（盘标三层兜底，与播放页同口径） */
  const cover = current ? songCover(current) : '';
  const durSec = duration > 0 ? duration : current ? Math.max(1, songDurationMs(current) / 1000) : 0;
  const pct = durSec > 0 ? Math.min(100, ((position ?? 0) / durSec) * 100) : 0;

  /** 替 TA 在一起听里说话：真落进会话（机主手机同步看到；联机房间以机主端为准） */
  const sendDraft = () => {
    const t = draft.trim();
    if (!t) return;
    if (tg.online) {
      onToast('联机房间以机主的手机为准');
      return;
    }
    try {
      useMusic.setState((s) => ({
        togetherMsgs: [...s.togetherMsgs, { id: `pk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, role: 'peer', text: t, time: Date.now() }],
      }));
      setDraft('');
      try {
        pushPeekAction(ctx.contact.id, `在你们的一起听里替TA发了一条消息：“${t}”`);
      } catch { /* 日志失败不阻塞 */ }
    } catch {
      onToast('没发出去，再试一次');
    }
  };

  const Av = ({ src }: { src: string | null }) =>
    src ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" draggable={false} className="h-9 w-9 shrink-0 rounded-full object-cover" />
    ) : (
      <DefaultAvatar size={36} />
    );

  /* 底部双 tab 胶囊（机主 modeCapsule 同款：白10%底 + 圆角10 + 白25%选中态；
   * 左右各留 8x8 占位对齐机主布局——机主右侧是歌曲面板三个点，TA 这边没有面板就留白） */
  const tabs = (
    <div className="flex shrink-0 items-center justify-between px-6 pb-4 pt-1">
      <span className="h-8 w-8 shrink-0" aria-hidden="true" />
      <div className="flex items-center gap-1 rounded-[10px] bg-white/10 p-1">
        <button
          type="button"
          onClick={() => setView('together')}
          data-testid="peek-music-tg-tab-together"
          aria-label="一起听视图"
          className={`flex h-8 w-11 items-center justify-center rounded-[6px] transition ${
            view === 'together' ? 'bg-white/25 text-white' : 'text-white/55'
          }`}
        >
          <Music2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setView('chat')}
          data-testid="peek-music-tg-tab-chat"
          aria-label="聊天视图"
          className={`flex h-8 w-11 items-center justify-center rounded-[6px] transition ${
            view === 'chat' ? 'bg-white/25 text-white' : 'text-white/55'
          }`}
        >
          <MessageCircle className="h-4 w-4" />
        </button>
      </div>
      <span className="h-8 w-8 shrink-0" aria-hidden="true" />
    </div>
  );

  return (
    <div className="absolute inset-0 z-[60] flex flex-col overflow-hidden" data-testid="peek-music-together-player">
      <div className="absolute inset-0 bg-gradient-to-b from-[#3C3C41] via-[#26262A] to-[#101012]" />
      <div className="absolute inset-0 bg-black/35" />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 顶栏：下箭头收起 + 居中标题 + 右占位（机主同款） */}
        <div className="flex items-center gap-3 px-5 pb-1 pt-[54px]">
          <button type="button" onClick={onBack} aria-label="收起一起听" data-testid="peek-music-together-back">
            <ChevronDown className="h-7 w-7 text-white/85" />
          </button>
          <div className="min-w-0 flex-1 text-center text-[13px] font-semibold text-white/90">一起听</div>
          <span className="w-6" aria-hidden="true" />
        </div>

        {view === 'together' ? (
          <>
            {/* v4.9.97 机主令「一起听页面应该是唱片在下面、头像在上面」：
             *  双头像 TogetherHead 提到顶栏下第一行（与聊天视图同位），黑胶唱片下移其后 */}
            {/* 双头像 + 相距/累计（机主同款 TogetherHead；TA 视角 readOnly） */}
            <div className="mt-2">
              <TogetherHead session={{ ...tg, avatar: ctx.ownerAvatar || '' }} myAvatar={taAvatar} readOnly />
            </div>

            {/* 黑胶（机主唱片视图同款大盘；真封面优先，随真实播放态转/停）。
             * v4.9.100 机主令「点击唱片进入歌词界面」：整盘可点 → 歌词视图（机主同款交互）。
             * v4.9.103 机主令「唱片和底部暂停按钮等往下移，和机主UI一样」：
             * 唱片区 max-h 与机主黑胶同欚 256px、顶垫 pt-4 对齐；下方不再有弹性垫条——
             * 歌名/进度/播控整体贴底（机主播放页同构，唱片在更高区域里自然下坠） */}
            <div className="flex min-h-0 flex-1 items-center justify-center px-8 pt-4">
              <button
                type="button"
                aria-label="切换到歌词"
                data-testid="peek-music-tg-disc"
                onClick={() => setView('lyric')}
                className="relative aspect-square h-full max-h-[256px] w-auto max-w-full shrink-0 active:scale-[0.98]"
              >
                <div className="absolute inset-[-7%] rounded-full bg-black/30 blur-2xl" aria-hidden="true" />
                <div className="absolute inset-0 rounded-full bg-[#060606] shadow-[0_18px_44px_rgba(0,0,0,0.6)] ring-1 ring-white/10" />
                <div
                  className="absolute inset-[1.8%] animate-spin overflow-hidden rounded-full [animation-duration:10s]"
                  style={{
                    background:
                      'repeating-radial-gradient(circle at 50% 50%, #101010 0px, #1f1f1f 0.8px, #0a0a0a 1.6px, #161616 2.4px), radial-gradient(circle, transparent 0%, transparent 38.5%, rgba(255,255,255,0.045) 39.3%, transparent 40.2%, transparent 53.5%, rgba(255,255,255,0.035) 54.3%, transparent 55.2%, transparent 69.5%, rgba(255,255,255,0.03) 70.3%, transparent 71.2%, transparent 83.5%, rgba(255,255,255,0.028) 84.3%, transparent 85.2%), radial-gradient(circle, #191919 0%, #131313 36%, #171717 60%, #0e0e0e 82%, #181818 100%)',
                    animationPlayState: playing ? 'running' : 'paused',
                  }}
                >
                  <div className="absolute inset-[20.5%] overflow-hidden rounded-full ring-[3px] ring-black/80">
                    {cover ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={mediaProxyUrl(cover)} alt="" draggable={false} className="h-full w-full object-cover" />
                    ) : taAvatar ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={taAvatar} alt="" draggable={false} className="h-full w-full object-cover" />
                    ) : (
                      <div className="h-full w-full bg-gradient-to-br from-[#f2a3a3] to-[#C20C0C]" aria-hidden="true" />
                    )}
                  </div>
                </div>
              </button>
            </div>

            {/* v4.9.103 机主令「『点唱盘看歌词』删除」：歌名行右侧胶囊退役——
             * 行几何对齐机主播放页（pl-5 pr-8 pb-1，无顶部垫） */}
            <div className="flex items-end justify-between gap-2 pl-5 pr-8 pb-1">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[19px] font-bold text-white" data-testid="peek-music-tg-song">{name || '正在选歌…'}</h2>
                <p className="mt-0.5 truncate text-[12px] text-white/60">{artist}</p>
              </div>
            </div>

            {/* 进度条（只读镜像机主真实播放；v4.9.103 顶垫 pt-2 对齐机主播放页） */}
            <div className="px-6 pt-2">
              <div className="relative h-5 w-full" aria-label="一起听播放进度">
                <div className="absolute left-0 right-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-white/20" />
                <div className="absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[#EC4141]" style={{ width: `${pct}%` }} />
                <div className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `${pct}%` }} />
              </div>
              <div className="mt-1 flex justify-between text-[10px] tabular-nums text-white/50">
                <span>{fmtClock(Math.floor(position ?? 0))}</span>
                <span>{fmtClock(Math.round(durSec))}</span>
              </div>
            </div>

            {/* v4.9.99 机主令「音乐一起听也要有前进后退暂停按钮，跟机主的一起听页面一样」：
                机主音乐 App 与查手机共用同一个 useMusic store——TA 这边点的上一首/暂停/下一首，
                机主手机里的播放真实生效（网易云一起听同款双端同步观感），几何与机主播放页同款。
                v4.9.103 机主令「『已暂停·双端同步，TA和机主都能点』删除」：说明行退役，
                播控行底距 pb-2 对齐机主播放页（紧贴底部胶囊） */}
            <div className="flex items-center justify-center gap-10 pb-2 pt-3" data-testid="peek-music-tg-controls">
              <button
                type="button"
                aria-label="上一首"
                data-testid="peek-music-tg-prev"
                onClick={() => {
                  void useMusic.getState().prev();
                }}
                className="p-1 text-white/90 active:scale-90"
              >
                <SkipBack className="h-8 w-8" fill="currentColor" strokeLinejoin="round" />
              </button>
              <button
                type="button"
                aria-label={playing ? '暂停' : '播放'}
                data-testid="peek-music-tg-toggle"
                onClick={() => useMusic.getState().toggle()}
                className="flex h-[62px] w-[62px] items-center justify-center text-white active:scale-95"
              >
                {playing ? <PauseBarsIcon className="h-[38px] w-[38px]" /> : <PlayTriIcon className="h-[38px] w-[38px]" />}
              </button>
              <button
                type="button"
                aria-label="下一首"
                data-testid="peek-music-tg-next"
                onClick={() => {
                  void useMusic.getState().next(false);
                }}
                className="p-1 text-white/90 active:scale-90"
              >
                <SkipForward className="h-8 w-8" fill="currentColor" strokeLinejoin="round" />
              </button>
            </div>

            {tabs}
          </>
        ) : (
          <>
            {/* 双头像 + 相距/累计（机主聊天视图同款：顶栏下第一行） */}
            <div className="mt-1">
              <TogetherHead session={{ ...tg, avatar: ctx.ownerAvatar || '' }} myAvatar={taAvatar} readOnly />
            </div>

            {/* 正在听的歌行（机主聊天视图同款：左歌名/歌手，右红心+播放列表） */}
            <div className="flex items-end justify-between gap-3 px-5 pb-2.5 pt-2">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[17px] font-bold text-white">{name || '正在选歌…'}</h2>
                <p className="mt-0.5 truncate text-[11px] text-white/55">{artist}</p>
              </div>
              <div className="flex shrink-0 items-center gap-5 pb-0.5">
                <button type="button" onClick={() => onToast('在机主的手机里点红心')} aria-label="红心" className="active:scale-90">
                  <Heart className="h-[22px] w-[22px] text-white/75" />
                </button>
                <button type="button" onClick={() => onToast('播放列表跟机主的手机走')} aria-label="播放列表" className="active:scale-90">
                  <ListMusic className="h-[22px] w-[22px] text-white/85" strokeWidth={1.9} />
                </button>
              </div>
            </div>
            <div className="mx-5 shrink-0 border-t border-white/10" />

            {/* 消息流（机主 TogetherChat 同款：双方同款深灰半透明气泡；TA 手机里 TA 自己靠右） */}
            <div ref={listRef} className="thin-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3" data-testid="peek-music-tg-msgs">
              {msgs.length === 0 ? (
                <p className="pt-2 text-center text-[12px] leading-relaxed text-white/40">
                  正在和机主一起听这首歌
                  <br />
                  聊聊这首歌的感受吧
                </p>
              ) : null}
              {msgs.map((m) => {
                if (m.role === 'recs') return null; /* 推荐卡在 TA 手机里不重复渲染 */
                const mine = m.role === 'peer';
                return (
                  <div key={m.id} className={`flex items-end gap-2.5 ${mine ? 'flex-row-reverse' : ''}`}>
                    {mine ? <Av src={taAvatar} /> : <Av src={ctx.ownerAvatar} />}
                    <p
                      className={`max-w-[72%] whitespace-pre-wrap break-words rounded-2xl bg-white/10 px-3.5 py-2.5 text-[14px] leading-relaxed text-white/95 backdrop-blur-xl ${
                        mine ? 'rounded-br-md' : 'rounded-bl-md'
                      }`}
                    >
                      {m.text}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* 输入条（机主 TogetherChatInput 同款：说点什么… + 推荐入口 + 红色发送） */}
            <div className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-2">
              <button
                type="button"
                aria-label="推荐歌曲"
                onClick={() => onToast('让TA推荐就回机主的手机里推')}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/60 transition active:scale-90"
              >
                <ListMusic className="h-5 w-5" strokeWidth={1.9} />
              </button>
              <div className="flex h-10 min-w-0 flex-1 items-center rounded-full bg-white/10 px-4 ring-1 ring-white/10">
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) sendDraft();
                  }}
                  placeholder="说点什么…"
                  aria-label="一起听聊天输入"
                  className="w-full bg-transparent text-[14px] text-white outline-none placeholder:text-white/35"
                />
              </div>
              {draft.trim() ? (
                <button
                  type="button"
                  aria-label="发送"
                  onClick={sendDraft}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#C20C0C] text-white transition active:scale-90"
                >
                  <SendHorizonal className="h-4 w-4" strokeWidth={2.2} />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="表情"
                  onClick={() => onToast('一起听里就先发表情啦')}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/60 transition active:scale-90"
                >
                  <Smile className="h-5 w-5" strokeWidth={1.9} />
                </button>
              )}
            </div>
            {tabs}
          </>
        )}
      </div>
    </div>
  );
}

// TA 的音乐 App 主页（四 tab + 播放页 + 歌单页 + 迷你条）
// ============================================================================

export function PeekMusicPage({ ctx }: { ctx: PeekPageCtx }) {
  const songs = ctx.pack.songs;
  const playlists = ctx.pack.playlists;
  const bootOk = ctx.pack.createdAt > 0;
  const charName = ctx.charName || 'TA';

  const [tab, setTab] = useState<PeekTab>('home');
  const [openPlaylist, setOpenPlaylist] = useState<PeekPlaylist | null>(null);
  /** v4.9.97 机主令「在一起听的话，点击播放器显示的就是一起听界面」：
   *  一起听会话活跃时点开任何歌 → 播放页直接就是一起听界面（听机主正在放的），
   *  旧的胶囊入口/togetherOpen 开关整体退役。 */
  const together = useTogetherWith(ctx);
  /** 迷你条数据 = 最近一次在播放页看过的歌 */
  const [miniSong, setMiniSong] = useState<NowSong | null>(null);
  const [mode, setMode] = useState<'shuffle' | 'repeat'>('shuffle');
  const [liked, setLiked] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');
  /** v4.9.86 机主令「我的界面听歌排行要单独的界面」：排行整页开关 */
  const [rankOpen, setRankOpen] = useState(false);
  const [toastMsg, showToast] = usePeekToast();
  const taAvatar = useTaAvatar(ctx.contact);
  /** 懒生成防重（songs / playlists 各一次，写法同 PeekWeatherPage） */
  const songsTriedRef = useRef(false);
  const plsTriedRef = useRef(false);

  // ---------- v4.9.84 真播放：本地音频引擎 + 全网搜歌 ----------
  const audio = usePeekAudio();
  /** v4.9.100 全局播放：当前歌/播放模式全在模块单例里——退出 App 再进来接着放；
   *  首次挂载把单例里还在放的那首歌接回播放页与迷你条（不弹播放页） */
  const [openPlayer, setOpenPlayer] = useState<NowSong | null>(() => audio.now);
  /* 重进 App：模块单例里还在播/暂停着的那首歌恢复到迷你条 */
  useEffect(() => {
    if (audio.now) setMiniSong(audio.now);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** 歌名|歌手 → 网易云匹配结果（null=搜过但没有；缓存避免反复搜） */
  const ncmCacheRef = useRef<Map<string, NcmSong | null>>(new Map());
  /** 防串台令牌（切歌后旧请求作废） */
  const playTokenRef = useRef(0);
  /** 真播放的封面（网易云真封面；空 = TA 头像/渐变兜底） */
  const [audioCover, setAudioCover] = useState('');
  /** 全网搜索结果（null = 还没搜过） */
  const [ncmResults, setNcmResults] = useState<NcmSong[] | null>(null);
  const [ncmSearching, setNcmSearching] = useState(false);
  const [ncmErr, setNcmErr] = useState('');

  /** v4.9.85 机主令「歌封面显示真实的」：网易云搜到的真实封面（key=song|artist → pic url），kv 持久化 */
  const coversKey = `phone-peek-song-covers-v1:${ctx.contact.id}`;
  const [songCovers, setSongCovers] = useState<Record<string, string>>(
    () => kvGet<Record<string, string>>(coversKey) ?? {},
  );
  /** 打开 App 只搜一轮封面（防重复轰炸） */
  const coversTriedRef = useRef(false);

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

  /** v4.9.86 机主令「首页要和机主的音乐APP一样」：每日推荐——按 TA 口味 hash 挑 5 首 */
  const dailyPicks = useMemo(() => {
    const order = songs
      .map((s, i) => ({ s, i }))
      .sort((a, b) => hashOf(`${a.s.song}日推`, 29) - hashOf(`${b.s.song}日推`, 29));
    return order.slice(0, Math.min(5, songs.length));
  }, [songs]);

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

  // ---------------- 交互（v4.9.84 真播放：先在网易云搜这首歌拿直链本地播；
  //     搜不到/放失败回落假进度；搜索 tab 支持全网搜歌直接播） ----------------

  /** 播放中（真播 = 音频状态；假模式 = 本地开关）——v4.9.100 起两者都存模块单例 */
  const audioMode = audio.on;
  const setAudioMode = audio.setOn;
  const fakePlaying = audio.fake;
  const setFakePlaying = audio.setFake;
  const playing = audioMode ? audio.playing : fakePlaying;

  /** 网易云匹配（带缓存；找不到返回 null） */
  const resolveNcm = async (title: string, artist: string): Promise<NcmSong | null> => {
    const key = `${title}|${artist}`;
    if (ncmCacheRef.current.has(key)) return ncmCacheRef.current.get(key) ?? null;
    try {
      let list = (await ncmSearch(`${title} ${artist}`, 1, 10)).songs;
      if (!list.length) list = (await ncmSearch(title, 1, 10)).songs;
      const pick = list.find((s) => s.name.includes(title) || title.includes(s.name)) ?? list[0] ?? null;
      ncmCacheRef.current.set(key, pick);
      return pick;
    } catch {
      ncmCacheRef.current.set(key, null);
      return null;
    }
  };

  /** 起播一首（pack 里的歌先解析；搜索结果带 ncmId 直插） */
  const startPlay = (now: NowSong) => {
    const token = ++playTokenRef.current;
    setOpenPlayer(now);
    setMiniSong(now);
    setFakePlaying(false);
    setAudioMode(false);
    setAudioCover('');
    audio.setNow(now);
    if (typeof now.ncmId === 'number' && now.ncmId > 0) {
      setAudioMode(true);
      setAudioCover(now.cover ?? '');
      void audio.playId(now.ncmId).catch(() => {
        if (token !== playTokenRef.current) return;
        setAudioMode(false);
        setFakePlaying(true);
        showToast('这首歌暂时放不出来，先转着黑胶看看');
      });
      return;
    }
    audio.setLoading(true);
    void (async () => {
      const s = await resolveNcm(now.song, now.artist);
      if (token !== playTokenRef.current) return;
      audio.setLoading(false);
      if (!s) {
        setFakePlaying(true);
        showToast('全网曲库里没搜到这首歌，先把封面转起来');
        return;
      }
      setAudioMode(true);
      setAudioCover(songCover(s));
      /* v4.9.86 歌词：把网易云 id 回填进当前播放页的歌（点黑胶能进歌词视图） */
      setOpenPlayer((p) => (p && p.song === now.song && p.artist === now.artist ? { ...p, ncmId: s.id, cover: songCover(s) } : p));
      setMiniSong((p) => (p && p.song === now.song && p.artist === now.artist ? { ...p, ncmId: s.id, cover: songCover(s) } : p));
      audio.setNow({ ...now, ncmId: s.id, cover: songCover(s) });
      void audio.playId(s.id).catch(() => {
        if (token !== playTokenRef.current) return;
        setAudioMode(false);
        setFakePlaying(true);
        showToast('这首歌暂时放不出来，先转着黑胶看看');
      });
    })();
  };

  /** 点一首 pack.songs 里的歌 */
  const openSongAt = (index: number) => {
    const s = songs[index];
    if (!s) {
      showToast('TA 最近没在听歌');
      return;
    }
    startPlay({ song: s.song, artist: s.artist, index });
  };

  /** 点一首全网搜索结果（不参与 pack 内切歌） */
  const openNcmSong = (s: NcmSong) => {
    startPlay({
      song: s.name,
      artist: songArtistText(s),
      index: -1,
      ncmId: s.id,
      cover: songCover(s),
      durMs: songDurationMs(s),
    });
  };

  /** 全网搜歌 */
  const runWebSearch = () => {
    const kw = query.trim();
    if (!kw) {
      showToast('想听什么歌，搜一搜');
      return;
    }
    setNcmSearching(true);
    setNcmErr('');
    ncmSearch(kw, 1, 20)
      .then((r) => setNcmResults(r.songs))
      .catch(() => setNcmErr('搜索没成功，稍后再试一次'))
      .finally(() => setNcmSearching(false));
  };

  /** 迷你条回播放页：换一批后下标可能失效 → 先按歌名找回 */
  const reopenPlayer = () => {
    if (!miniSong) return;
    const i = songs.findIndex((s) => s.song === miniSong.song && s.artist === miniSong.artist);
    if (i >= 0) openSongAt(i);
    else startPlay(miniSong);
  };

  /** 切歌：在 pack.songs 内循环（上一首/下一首；搜索结果的歌不参与） */
  const step = (dir: 1 | -1) => {
    if (!openPlayer || songs.length === 0) return;
    if (openPlayer.index < 0) {
      showToast('这是搜索来的歌，回搜索页换一首吧');
      return;
    }
    const index = (openPlayer.index + dir + songs.length) % songs.length;
    const s = songs[index];
    if (!s) return;
    startPlay({ song: s.song, artist: s.artist, index });
  };

  /** 播放/暂停：真播走音频引擎，假模式切黑胶转停 */
  const togglePlay = () => {
    if (!openPlayer || audio.loading) return;
    if (audioMode) audio.toggle();
    else setFakePlaying((p) => !p);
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

  // v4.9.85 机主令「歌封面显示真实的」：打开 App 把最近播放逐首在网易云搜真实专辑封面
  // （顺序搜避免并发轰炸；先吃 kv 旧缓存，搜到一首就铺一首并写回 kv，下次打开秒出）
  useEffect(() => {
    if (!bootOk || songs.length === 0 || coversTriedRef.current) return;
    coversTriedRef.current = true;
    void (async () => {
      let next = { ...(kvGet<Record<string, string>>(coversKey) ?? {}) };
      let dirty = false;
      for (const s of songs) {
        const key = `${s.song}|${s.artist}`;
        if (next[key]) continue;
        const hit = await resolveNcm(s.song, s.artist);
        if (hit) {
          next = { ...next, [key]: songCover(hit) };
          dirty = true;
          setSongCovers(next);
        }
      }
      if (dirty) kvSet(coversKey, next);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootOk, songs]);

  /** 歌单没有自己的封面 → 借该歌单分到的第一首歌的真实封面（搜不到回落渐变） */
  const plCover = (plName: string): string | undefined => {
    const first = plSongs.get(plName)?.[0]?.s;
    return first ? songCovers[`${first.song}|${first.artist}`] : undefined;
  };

  // 播完自动切下一首（pack 内）；音频中断回落假模式（仅组件在挂载时接管——
  // v4.9.100 全局播放：退出 App 后单例继续放，自动连播与降级提示等下次进来再接管）
  useEffect(() => {
    audio.setEnded(() => {
      if (openPlayer && openPlayer.index >= 0 && songs.length > 0) step(1);
      else setFakePlaying(false);
    });
    audio.setFail(() => {
      setAudioMode(false);
      setFakePlaying(true);
      showToast('音频断开了，先把黑胶转起来');
    });
    return () => {
      audio.setEnded(null);
      audio.setFail(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPlayer, songs]);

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
            cover={plCover(openPlaylist.name)}
            covers={songCovers}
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
                {/* 顶栏（MusicHome 同款三列栅格：返回 + 居中标题 + 右上角齿轮；
                    v4.9.86 机主令：删「看看 TA 最近在听什么」副标与「TA 的音乐」——只留「音乐」） */}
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
                    <span className="block text-[19px] font-bold leading-tight text-zinc-900 dark:text-zinc-100">
                      音乐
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

                {/* v4.9.89 机主令「一起听不要在首页显示」：首页横幅退役——入口移到播放页胶囊（机主同款） */}
                {/* v4.9.86 机主令「首页要和机主的音乐APP一样」：每日推荐方形圆角大卡（机主同款）——
                    背景=今日推荐第一首歌的真实封面，深色渐变压底，右侧白色播放圆钮点开直接播 */}
                {dailyPicks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openSongAt(dailyPicks[0].i)}
                    data-testid="peek-music-daily"
                    className="relative mx-4 mt-1 flex h-[108px] w-[calc(100%-32px)] items-center gap-3 overflow-hidden rounded-2xl pl-4 pr-3 text-left active:scale-[0.99]"
                  >
                    {songCovers[`${dailyPicks[0].s.song}|${dailyPicks[0].s.artist}`] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={mediaProxyUrl(songCovers[`${dailyPicks[0].s.song}|${dailyPicks[0].s.artist}`])}
                        alt=""
                        draggable={false}
                        className="absolute inset-0 h-full w-full object-cover"
                      />
                    ) : (
                      <span aria-hidden="true" className={`absolute inset-0 bg-gradient-to-br ${gradOf(dailyPicks[0].s.song)}`} />
                    )}
                    <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/45 to-black/15" />
                    <span className="relative flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-full bg-white/20 ring-1 ring-white/40 backdrop-blur-md">
                      <CalendarDays className="h-[18px] w-[18px] text-white" />
                      <span className="text-[9px] leading-none text-white/85">
                        {today.getMonth() + 1}.{today.getDate()}
                      </span>
                    </span>
                    <span className="relative min-w-0 flex-1">
                      <span className="block text-[15px] font-bold leading-tight text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.45)]">每日推荐</span>
                      <span className="mt-0.5 block truncate text-[11px] text-white/85">
                        根据 TA 的口味挑了 {dailyPicks.length} 首
                      </span>
                    </span>
                    <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/90 text-zinc-900">
                      <Play className="h-4 w-4" fill="currentColor" strokeWidth={0} />
                    </span>
                  </button>
                )}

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
                      cover={songCovers[`${s.song}|${s.artist}`]}
                      onOpen={() => openSongAt(i)}
                      onDeny={denyAdd}
                    />
                  ))
                )}

                {/* 推荐歌单（v4.9.86 机主令：首页和机主一样叫「推荐歌单」；人设记忆生成，toplist 横滑卡同款） */}
                <TaSectionTitle
                  right={
                    <button
                      type="button"
                      onClick={() => ctx.onRefresh('playlists')}
                      disabled={busyPls}
                      aria-label="换一批 TA 的推荐歌单"
                      className="text-zinc-400 transition active:scale-90 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-4 w-4 ${busyPls ? 'animate-spin' : ''}`} />
                    </button>
                  }
                >
                  推荐歌单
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
                            cover={plCover(pl.name)}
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
                          <TaCover seed={`${s.song}-${s.artist}`} className="h-11 w-11 shrink-0" rounded="rounded-lg" cover={songCovers[`${s.song}|${s.artist}`]} />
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

            {/* ============ 搜索（MusicSearch 同款玻璃搜索条 + 实时过滤 + v4.9.84 全网曲库搜歌真播） ============ */}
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
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') runWebSearch();
                        }}
                        placeholder="搜 TA 听过的歌，或搜全网想听的"
                        data-testid="peek-music-search-input"
                        className="ml-2 min-w-0 flex-1 bg-transparent text-[14px] text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
                      />
                      {query && (
                        <button type="button" onClick={() => { setQuery(''); setNcmResults(null); setNcmErr(''); }} aria-label="清空" className="shrink-0">
                          <X className="h-4 w-4 text-zinc-400" />
                        </button>
                      )}
                      <span className="mx-2 h-[14px] w-px shrink-0 bg-black/10 dark:bg-white/15" />
                      <button
                        type="button"
                        onClick={runWebSearch}
                        disabled={ncmSearching}
                        data-testid="peek-music-search-go"
                        className="shrink-0 text-[14px] font-semibold text-zinc-900 active:scale-95 disabled:opacity-50 dark:text-zinc-100"
                      >
                        {ncmSearching ? '搜索中…' : '搜索'}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto pb-[126px]">
                  {/* TA 最近播放里的匹配（实时过滤） */}
                  {(q ? results : songs).length > 0 && (
                    <>
                      <h2 className="px-4 pb-1 pt-3 text-[15px] font-bold text-zinc-900 dark:text-zinc-100">
                        {q ? `TA 最近播放里的「${query.trim()}」` : `TA 最近播放 · ${songs.length} 首`}
                      </h2>
                      <div className="pt-0.5" data-testid="peek-music-search-songs">
                        {(q ? results : songs).map((s, ri) => {
                          const i = q ? songs.indexOf(s) : ri;
                          return (
                            <TaSongRow
                              key={`${s.song}-${i}`}
                              song={s}
                              index={ri}
                              active={miniSong?.song === s.song && miniSong?.artist === s.artist}
                              playing={playing}
                              cover={songCovers[`${s.song}|${s.artist}`]}
                              onOpen={() => openSongAt(i)}
                              onDeny={denyAdd}
                            />
                          );
                        })}
                      </div>
                    </>
                  )}
                  {q && results.length === 0 && songs.length > 0 && (
                    <p className="px-4 pt-3 text-[12px] text-zinc-400">TA 最近播放里没有这首歌，看看全网曲库</p>
                  )}

                  {/* v4.9.84 全网曲库：搜到的歌点开真播（v4.9.86 删教学文案；没搜过且没输入时不摆标题） */}
                  {(q || ncmResults) && (
                    <h2 className="px-4 pb-1 pt-5 text-[15px] font-bold text-zinc-900 dark:text-zinc-100">
                      全网曲库
                      <span className="ml-1.5 text-[11px] font-normal text-zinc-400">搜到就能直接放</span>
                    </h2>
                  )}
                  {ncmSearching ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-[13px] text-zinc-400">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      正在全网找「{query.trim()}」…
                    </div>
                  ) : ncmErr ? (
                    <div className="flex flex-col items-center gap-2 py-6">
                      <p className="text-[12.5px] text-zinc-400">{ncmErr}</p>
                      <button
                        type="button"
                        onClick={runWebSearch}
                        className="rounded-full bg-black/[0.06] px-4 py-1.5 text-[12.5px] font-medium text-zinc-700 dark:bg-white/10 dark:text-zinc-200"
                      >
                        再试一次
                      </button>
                    </div>
                  ) : !ncmResults ? (
                    <TaEmpty text="输入任意歌名或歌手，网易云曲库里的歌都能真的放出来" />
                  ) : ncmResults.length === 0 ? (
                    <TaEmpty text="全网曲库里也没找到这首歌" />
                  ) : (
                    <div data-testid="peek-music-web-results">
                      {ncmResults.map((s, i) => {
                        const durTxt = fmtMs(songDurationMs(s));
                        return (
                          <button
                            key={`${s.id}-${i}`}
                            type="button"
                            onClick={() => openNcmSong(s)}
                            data-testid={`peek-music-web-song-${s.name}`}
                            className="flex w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-black/5 dark:active:bg-white/10"
                          >
                            <span className="w-6 shrink-0 text-center text-[14px] tabular-nums text-zinc-300 dark:text-zinc-600">{i + 1}</span>
                            <span className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-black/5 dark:bg-white/10">
                              {songCover(s) ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={mediaProxyUrl(songCover(s))} alt="" loading="lazy" className="h-full w-full object-cover" />
                              ) : (
                                <TaCover seed={s.name} className="h-11 w-11" rounded="rounded-lg" iconCls="h-4 w-4" />
                              )}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[15px] leading-tight text-zinc-900 dark:text-zinc-100">{s.name}</span>
                              <span className="mt-0.5 block truncate text-[12.5px] leading-tight text-zinc-400">
                                {songArtistText(s)}
                                {durTxt ? <span className="ml-1 tabular-nums">· {durTxt}</span> : null}
                              </span>
                            </span>
                            <Play className="h-4 w-4 shrink-0 text-[#C20C0C]" fill="currentColor" strokeWidth={0} aria-hidden="true" />
                          </button>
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
                    <p className="mt-1 w-full truncate px-10 text-center text-[12px] text-white/60">音乐档案</p>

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
                        onClick={() => setRankOpen(true)}
                        aria-label="打开听歌排行"
                        data-testid="peek-music-rank-open"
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
                    {/* v4.9.86 机主令「听歌排行要单独的界面」：排行不再内嵌，全部走头部「排行」胶囊进去看 */}

                    {/* TA 的歌单宫格（推荐歌单网格同款三列） */}
                    <div className="flex items-center justify-between px-5 pb-1 pt-5">
                      <h2 className="text-[16px] font-bold text-zinc-900 dark:text-zinc-100">
                        歌单 <span className="text-[12px] font-normal text-zinc-400">{playlists.length} 个</span>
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
                            <TaCover seed={pl.name} kind="list" className="aspect-square w-full" rounded="rounded-xl" iconCls="h-8 w-8" cover={plCover(pl.name)} />
                            <p className="mt-1 line-clamp-2 text-[11px] leading-tight text-zinc-700 dark:text-zinc-300">
                              {pl.name}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="pb-[126px] pt-4" aria-hidden="true" />
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* ===== 底部毛玻璃胶囊 TabBar（MusicTabBar 同款；歌单页不显示，播放页盖在其上） ===== */}
      {!openPlaylist && !rankOpen && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 px-4 pb-[max(10px,env(safe-area-inset-bottom))]">
          <TaTabBar tab={tab} onTab={setTab} />
        </div>
      )}

      {/* ===== v4.9.86 听歌排行独立整页（机主 RecordPage 同款：顶栏返回 + TA 头部 + 周/总 tab + 排行列表） ===== */}
      {rankOpen && (
        <PeekRankPage
          charName={charName}
          avatar={taAvatar}
          songs={songs}
          covers={songCovers}
          busy={busySongs}
          onRefresh={() => ctx.onRefresh('songs')}
          onOpenAt={(i) => {
            setRankOpen(false);
            openSongAt(i);
          }}
          onBack={() => setRankOpen(false)}
        />
      )}

      {/* ===== 全屏播放页 =====
          v4.9.97 机主令「在一起听的话，点击播放器显示的就是一起听界面」：
          一起听活跃时点开任何歌都不再进普通播放页——直接整页渲染一起听
          （听的就是机主手机正在放的，收起一起听 = 关掉播放页回首页）。
          v4.9.93 修复「点击正在和机主一起听需要返回才显示」：一起听页升 z-[60]
          且渲染在播放页之后（同层级后绘制者覆盖先绘制者）。 */}
      {openPlayer && !together.active && (
        <PeekPlayer
          now={openPlayer}
          playing={playing}
          loading={audio.loading}
          liked={liked.has(openPlayer.song)}
          avatar={taAvatar}
          cover={audioMode ? audioCover : (songCovers[`${openPlayer.song}|${openPlayer.artist}`] ?? '')}
          mode={mode}
          pos={audioMode ? audio.pos : undefined}
          dur={audioMode ? audio.dur : undefined}
          onSeek={audioMode ? audio.seek : undefined}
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

      {openPlayer && together.active && (
        <PeekTogetherPlayer ctx={ctx} onBack={() => setOpenPlayer(null)} onToast={showToast} />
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
            cover={audioMode ? audioCover : (songCovers[`${miniSong.song}|${miniSong.artist}`] ?? miniSong.cover)}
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
