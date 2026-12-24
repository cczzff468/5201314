'use client';

/**
 * 「查手机」内容页组件集（v4.9.79 同套 UI 重制 + v4.9.80 迭代）。
 *
 * v4.9.79 机主令（原话）：「查手机界面把世界书和记忆库，App Store，审核，mcp，查手机APP删除，
 * 还有其他的相册，相机，备忘录，天气，主题，信息，电话，微信变成我们APP的样子，和我们共用一套UI」——
 *
 * TA 手机里的 App 界面与机主手机的同名 App 【同一套 UI】（结构 / 颜色 / 字号逐像素对齐真 App）：
 * - 微信：wx-nav 顶栏 + 会话行（WxAvatar 44px 圆角方 + 16px 名字 + 12px 时间 + 13px 摘要）+
 *   通讯录 / 发现 / 我 四 tab + 底部 #07C160 选中 tab 栏；点会话进聊天页（TA 绿泡 #95EC69 靠右）；
 *   发现→朋友圈（封面 + #576B95 蓝名字 + 互动灰盒）；
 * - 信息：IOSNavBar「信息」+ 会话行（52px 头像 + 15px 名字 + 11px 时间 + 13px 摘要 + 发丝分隔线）+
 *   信息/联系人 双胶囊底栏（#007AFF 选中滑块）；点行进短信气泡页；
 * - 电话：五 tab 底栏（个人收藏/最近通话/通讯录/拨号键盘/语音留言，#0A84FF 选中）+
 *   最近通话「所有/未接来电」分段控件 + 搜索 + bg-card 圆角列表（未接红 #FF3B30）+ 可输入的拨号键盘；
 * - 照片：3 列 2px 间距宫格 + 底部照片/相册/收藏胶囊 tab + 全屏黑底查看器（四圆钮操作条）；
 * - 相机：纯黑机身 + 毛玻璃圆钮控制条 + 快门 + TA 相册胶卷缩略图（点开 TA 的相册）；
 * - 备忘录：直接复用真备忘录的组件（NoteCard/SearchBox/BottomToolbar/GroupHeader/GoldNavButton/
 *   GoldMoreButton/SheetShell）+ --notes-gold 金色体系；
 * - 天气：weatherGradient() 渐变底 + 96px 大温度 + 逐小时横滑卡 + 逐日温度区间条 + 详情格
 *   （数据走新增的 weather 内容段，首次打开懒生成）；
 * - 主题：IOSNavBar + 外观/壁纸/图标样式三小节（毛玻璃圆角20卡 + 前景色圆勾选中态），
 *   壁纸预览就是 TA 的壁纸。
 *
 * 日历 / 音乐 / 联系人 / 设置 / 其余通用 App 维持毛玻璃胶囊卡片风格（未被点名的页）。
 * 全部是展示组件，数据由 PhonePeekApp 从内容包（LLM 生成 + kv 缓存）传入。
 *
 * v4.9.80 机主令（原话）：「查手机他的壁纸可以从手机上上传，主题界面上面的 TA 的主题…删除，
 * 还有日历，浏览器，阅读，提醒事项，时钟，语音备忘录，情侣空间，美团，淘宝，微信，x论坛，
 * 计算机APP都要与机主手机共用一套UI，还有查手机相册APP里面的相册不要显示emoji图标了，
 * 变成白色面板，上面显示文字，还有备忘录，语音备忘录等等这一类的，点击能打开看里面的内容，
 * 还有顶部状态栏那里为什么没有全屏显示」——本文件落地：
 * - 顶部状态栏全屏根修：内容页不再靠外层容器统一叠 54px 顶垫（那会让天气蓝渐变/相机黑机身从
 *   状态栏下方才开始、状态栏区域透出 TA 壁纸），改为【每页自带 pt-[54px] 顶垫、页面底色从物理
 *   屏顶 y=0 铺满】——与机主 App 的 data-bleed 同口径，全局状态栏浮在页面底色上；
 * - 主题页：删「TA 的主题」卡；新增「从手机上传壁纸」（机主选图→最长边 1280 JPEG dataURL→
 *   ctx.onWallUpload 全局生效+kv 缓存）与「换回 AI 壁纸」；
 * - 照片：未生成真图的照片/相册封面/查看器占位去 emoji，全部改白面板+标题/描述文字；
 * - 通用 App 页：卡片可点，SheetShell 详情抽屉看全文（备忘录/语音备忘录等这一类都能点开）；
 * - 日历/提醒事项/时钟/语音备忘录/计算器/浏览器/阅读/X论坛/情侣空间/美团/淘宝 的同款 UI 页
 *   在 owner-pages-a/b/c.tsx。
 */

import {
  useCallback, useEffect, useMemo, useRef, useState,
  type ChangeEvent, type ComponentProps, type ComponentType, type CSSProperties, type ReactNode,
} from 'react';
import { motion } from 'framer-motion';
import {
  ArrowDownLeft, ArrowUpRight, BarChart2, Bell, Bluetooth, CalendarDays, Camera, CameraOff, Check, ChevronLeft, ChevronRight,
  Clock, Delete, Droplets, FileText, Folder, Gamepad2, Grid3X3, Heart, Hourglass, Image as ImageIcon, Images, Info, Landmark, Lock,
  MessageCircle, MoreHorizontal, Music2, Package, Phone, PhoneIncoming, PhoneMissed,
  Plane, PenLine, Play, Plus, RefreshCw, ScanLine, Search, SendHorizontal, Share2, ShieldCheck, Signal, SlidersHorizontal, Smile,
  type LucideIcon,
  Sparkles, Smartphone, Square, Star, Sun, Thermometer, Timer, Trash2, User, UserPlus, UserRound, Users, VenetianMask, Video,
  Voicemail, Volume2, Wifi, Wind, X, Zap,
} from 'lucide-react';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { InlineEmojiText } from '@/components/apps/inline-emoji';
import { BackToHome } from '@/components/ios/BackToHome';
import { GlassButton } from '@/components/ios/GlassButton';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { localDB, type CallLogRecord, type VoicemailRecord } from '@/lib/ios/db';
import { AppStylePreview } from '@/components/apps/registry';
import { weatherGradient, weatherCodeInfo } from '@/components/apps/weather';
import { WxAvatar, WxMenuRow, WxTileIcon } from '@/components/apps/wx-app/widgets';
// v4.9.100 机主令「语音气泡跟机主的一样」：机主微信语音气泡同款图标/时长/宽度公式直接复用
import { WxVoiceIcon, WxDuration, wxBubbleWidth } from '@/components/apps/voice-bubble';
import {
  WxIcChannels, WxIcFavorites, WxIcGames, WxIcListen, WxIcMoments, WxIcScan, WxIcSearch,
  WxIcServices, WxIcSettings, WxIcSticker, WxIcStories, WxIcTheme, WxIcWorks, WxTabCompassIcon,
} from '@/components/apps/wx-icons';
import {
  BottomToolbar, GoldMoreButton, GroupHeader, NoteCard, SearchBox, SheetShell,
} from '@/components/apps/notes/notes-ui';
import { BG_WARM, formatFull, GOLD_DARK, GOLD_LIGHT, MUTED_META_CLS } from '@/components/apps/notes/notes-shared';
import type { NoteRecord } from '@/lib/ios/db';
import {
  peekAlbumKey, peekAvatarFor, type PeekCall, type PeekPack, type PeekSection, type PeekSms, type PeekWeather,
} from '@/lib/phone-peek';
// v4.9.94 陌生人照片头像（X 论坛发帖人风）
import { PeekAvatar } from './peek-avatar';
import { generateCharacterPhoto, imgGenConfigReady } from '@/lib/imggen';
import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import { selectResolvedTheme, useSettings, useSystemDark, useUI, type AppId, type IconStyle } from '@/lib/ios/store';
import { pushOnlineIslandCard } from '@/lib/ios/island-notify';
import { avatarFor, type ContactRecord } from '@/lib/contacts';
import {
  GroupCard, MainRow, RowIcon, SectionLabel,
  TONE_BLUE, TONE_CYAN, TONE_GRAY, TONE_GREEN, TONE_ORANGE, TONE_PINK, TONE_PURPLE, TONE_RED,
} from '@/components/apps/settings/shared';
import {
  PeekWxChatSettingsPage, PeekWxEmptyPage, PeekWxFavoritesPage, PeekWxLookPage,
  PeekWxSettingsPage, PeekWxWalletPage,
} from './wx-extra';
// v4.9.87 第 11 轮机主令「微信支付 + 主题 + 卡片气泡」：发起页/主题页 + 五种聊天气泡卡片
import {
  PeekFamCard, PeekLocCard, PeekRpCard, PeekTextCard, PeekTrCard,
  PeekWxFamilyGive, PeekWxRedPacketCompose, PeekWxThemePage, PeekWxTransferCompose,
} from './wx-pay';
// 行动日志（机主替 TA 干的事，TA 在真实聊天里都知道）+ TA 手机微信的气泡装扮
import { loadPeekExtras, loadPeekPeerChat, loadPeekWxStyle, pushPeekAction, pushPeekExtra, savePeekLook, savePeekPeerChat, type PeekOwnerExtra, type PeekPersistTurn } from './peek-store';
// v4.9.84 第八轮：实时互动层——打电话（PeekCallScreen）/ 给亲友发消息（PeekPeerChatPage）/
// 通话内容展开（PeekCallLogCard）/ 真按钮行（PeekActionButtons）
import {
  PeekActionButtons, PeekCallLogCard, PeekCallScreen, PeekChatComposer, PeekPeerChatPage,
  peekLiveChat, peekLiveToOwner, peekTurnOfLine, peekTurnsFromText, taStickerFor,
  type PeekChatTurn, type PeekPeer,
} from './live';
// v4.9.86 机主令「可以给我打电话、发消息」：复用既有链路——
// triggerBlockCall = 全套真来电（守卫+通知+iOS全屏来电+接听进电话App+未接落记录留言）；
// deliverProactiveMsg = 把 TA 的话投递进真实聊天（落库+灵动岛/横幅+未读角标）；
// v4.9.87 第 11 轮：deliverCardMsg = 把红包/转账/亲属卡直接落进机主的真实微信（可领/可收款）
import { triggerBlockCall } from '@/lib/ios/proactive-call';
import { deliverCardMsg, deliverProactiveMsg } from '@/lib/ios/proactive-msg';
// v4.9.87 气泡装扮：WxChatBubble 与机主微信同套 bubbleVisual（主题/尾巴三态全支持）
import { bubbleVisual, TAIL_CLIP_LEFT, TAIL_CLIP_RIGHT, type BubbleStyleConfig } from '@/lib/ios/bubble-style';

// ---------------- v4.9.87 B2 并行接线 ----------------

/** PeekChatComposer 正被 live.tsx（B2）扩展：红包/转账/亲属卡入口、位置、文字图、通话
 *  四个可选 prop。为不受 B2 落地时序影响，按目标契约做本地全量类型别名——旧版组件忽略
 *  多余 prop（无副作用），B2 落地后 ComponentProps 自动并入同名可选 prop，两边都能编过。 */
const PeekComposer = PeekChatComposer as ComponentType<
  ComponentProps<typeof PeekChatComposer> & {
    onComposeOpen?: (kind: 'redpacket' | 'transfer' | 'family') => void;
    onSendLocation?: (name: string) => void;
    onSendTextCard?: (text: string) => void;
    onStartCall?: (media: 'voice' | 'video') => void;
  }
>;

// ---------------- 视觉令牌（灰白毛玻璃胶囊——仍给未点名改造的旧风格页用） ----------------

const GLASS = 'border border-white/70 bg-white/70 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/50 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
const INK = 'text-[#22262b] dark:text-[#e8eaec]';
const INK_SOFT = 'text-[#5b6167] dark:text-[#a8adb2]';
/** 琥珀功能色（换一批/强调点缀，非主按钮色） */
const AMBER_TXT = 'text-[#a17207] dark:text-[#ffd35c]';
const PILL = 'rounded-full border border-white/70 bg-white/80 shadow-sm backdrop-blur-xl transition active:scale-95 dark:bg-white/10 dark:border-white/10';

// ---------------- 共享上下文 ----------------

export interface PeekPageCtx {
  /** 当前内容包 */
  pack: PeekPack;
  /** TA（被查看的联系人） */
  contact: ContactRecord;
  /** TA 的显示名 */
  charName: string;
  /** 机主名 */
  ownerName: string;
  /** 机主头像（null = 兜底剪影） */
  ownerAvatar: string | null;
  /** v4.9.86 机主令「如果是我，就显示我的手机号」：机主联系人档案里的真实手机号（未填 = 空串，展示时兜底） */
  ownerPhone?: string;
  /** 「换一批」进行中的 section（转圈禁点） */
  busySection: PeekSection | null;
  /** 「换一批」进行中的通用 App（apps 段） */
  busyApp: string | null;
  /** 换一批某段 */
  onRefresh: (section: PeekSection) => void;
  /** 换一批某个通用 App（apps 段懒生成/刷新共用） */
  onRefreshApp: (appId: string) => void;
  /** 返回 TA 的主屏 */
  onBack: () => void;
  /** 在 TA 手机里打开另一个 App（相机胶卷→相册等跨界跳转） */
  onOpenApp?: (id: AppId) => void;
  /** TA 的壁纸（主题页/朋友圈封面预览用；v4.9.88 起主屏与锁屏可各传各的） */
  wall?: { desc: string; src: string | null; lockDesc?: string; lockSrc?: string | null } | null;
  /** 机主从自己手机上传 TA 的主屏壁纸（dataURL；主屏+朋友圈封面即时生效并缓存） */
  onWallUpload?: (src: string) => void;
  /** 换回 AI 生成的壁纸（清掉机主上传的那张，回到 AI 描述生成） */
  onWallReset?: () => void;
  /** v4.9.88 机主令「主题里可以设置锁屏壁纸」：单独上传 TA 的锁屏壁纸（不影响主屏） */
  onLockWallUpload?: (src: string) => void;
  /** 换回跟主屏同款的锁屏壁纸（清掉机主单独传的锁屏图） */
  onLockWallReset?: () => void;
  /** v4.9.89 机主令「主题里让用户可以选择图标还有外观」：TA 的外观/图标选择（真生效 + kv 持久化） */
  look?: { appearance: 'light' | 'dark' | 'auto'; iconStyle: IconStyle };
  /** 外观/图标变更（主题页选择后回调 PhonePeekApp 应用 + kv 持久化） */
  onLookChange?: (look: { appearance: 'light' | 'dark' | 'auto'; iconStyle: IconStyle }) => void;
  /** v4.9.89 微信「自定义CSS」：当前已应用的 TA 手机 scoped CSS（PhonePeekApp 注入 <style>） */
  taCss?: string;
  /** 应用/清除 TA 手机的自定义 CSS（落 kv + PhonePeekApp 重注 <style>） */
  onTaCssChange?: (css: string) => void;
}

/** 真实聊天行（机主手机里存的那份记录；me=true 为机主发的）。
 * v4.9.100 机主令「微信语音显示真正的气泡」：语音/图片消息带 kind 进 TA 手机里的会话——
 * kind=voice 时气泡层渲染真语音胶囊（text=转写，src=真音频可回放，dur=秒数） */
export interface RealChatLine {
  me: boolean;
  text: string;
  time: number;
  kind?: 'text' | 'voice' | 'image';
  dur?: number;
  src?: string;
}

/** PageShell 右上角刷新器：普通内容段 / 通用 App（apps 段）二选一 */
export type PeekRefresh =
  | { kind: 'section'; section: PeekSection }
  | { kind: 'app'; appId: string };

// ---------------- 通用小工具 ----------------

/** 「N分钟前/N小时前/N天前/昨天/刚刚」等相对时间文案 → 大致时间戳（备忘录/信息等行的日期展示用） */
function relTsOf(when: string): number {
  const s = (when || '').trim();
  const now = Date.now();
  if (!s) return now;
  let m = s.match(/(\d+)\s*秒前/);
  if (m) return now - Number(m[1]) * 1000;
  m = s.match(/(\d+)\s*分钟前/);
  if (m) return now - Number(m[1]) * 60_000;
  m = s.match(/(\d+)\s*小时前/);
  if (m) return now - Number(m[1]) * 3_600_000;
  m = s.match(/(\d+)\s*天前/);
  if (m) return now - Number(m[1]) * 86_400_000;
  m = s.match(/(\d+)\s*周前/);
  if (m) return now - Number(m[1]) * 7 * 86_400_000;
  if (s.startsWith('昨')) return now - 86_400_000;
  if (s.startsWith('前天')) return now - 2 * 86_400_000;
  if (s.includes('刚刚') || /^\d{1,2}:\d{2}/.test(s)) return now;
  if (s.includes('周') || s.includes('星期')) return now - 2 * 86_400_000;
  if (s.includes('月') || s.includes('日')) return now - 7 * 86_400_000;
  return now;
}

/** 会话列表时间（今天 HH:MM / 昨天 / 周X / M/D）——同真信息/微信 App 的列表时间口径 */
function listTimeOf(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const yest = new Date(now.getTime() - 86_400_000);
  if (d.toDateString() === yest.toDateString()) return '昨天';
  if (now.getTime() - ts < 6 * 86_400_000) return `周${'日一二三四五六'[d.getDay()]}`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** v4.9.100 真实通话行的时间串（今天 HH:MM / 昨天 HH:MM / M/D HH:MM）→ 大致时间戳
 *  （详情页拿它去 voicelines 里就近匹配真实通话转写；估不准返回 0 = 不匹配） */
function tsOfWhen(when: string): number {
  const now = new Date();
  const m = when.match(/^(?:(\d{1,2})\/)?(?:昨天\s*)?(\d{1,2}):(\d{2})$/);
  if (m) {
    const d = new Date(now);
    if (when.includes('昨天')) d.setDate(d.getDate() - 1);
    else if (m[1]) d.setDate(Number(m[1]));
    d.setHours(Number(m[2]), Number(m[3]), 0, 0);
    return d.getTime();
  }
  return 0;
}

/** 天气数据是否还是空壳占位（旧缓存/生成失败兜底） */
export function weatherIsPlaceholder(w: PeekWeather | undefined | null): boolean {
  return !w || (w.city === 'TA 的城市' && w.hours.length <= 1 && w.days.length <= 1);
}

/** 轻量吐司（相机/备忘录/拨号盘「看不了」提示；同真相机 App 的吐司样式） */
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

/** TA 头像（微信槽位优先） */
function useTaAvatar(contact: ContactRecord): string | null {
  return useMemo(() => avatarFor(contact, 'wx') ?? avatarFor(contact, 'sms') ?? contact.avatar, [contact]);
}

// ---------------- 旧风格页公共外壳（日历/音乐/联系人/设置/通用 App 仍用） ----------------

function PageShell({
  title, ctx, refresh, children, subline,
}: {
  title: string;
  ctx: PeekPageCtx;
  refresh?: PeekRefresh | null;
  children: ReactNode;
  subline?: string;
}) {
  const busy = refresh
    ? refresh.kind === 'section'
      ? ctx.busySection === refresh.section
      : ctx.busyApp === refresh.appId
    : false;
  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-[#f6f5f2] to-[#eceae5] dark:from-[#1c1e22] dark:to-[#14161a]">
      <div className="flex items-center gap-2 border-b border-black/5 bg-white/60 px-3 pb-2 pt-[54px] backdrop-blur-xl dark:border-white/5 dark:bg-white/[0.06]">
        <button
          type="button"
          onClick={ctx.onBack}
          aria-label="返回主屏幕"
          className={`flex shrink-0 items-center gap-1 px-3 py-1.5 text-[13px] font-medium text-[#b25c09] transition active:scale-95 dark:text-[#ffab40] ${PILL}`}
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={2.4} />
          主屏幕
        </button>
        <div className={`min-w-0 flex-1 truncate text-center text-[16px] font-semibold ${INK}`}>{title}</div>
        {refresh ? (
          <button
            type="button"
            aria-label={`换一批${title}`}
            disabled={busy}
            onClick={() => (refresh.kind === 'section' ? ctx.onRefresh(refresh.section) : ctx.onRefreshApp(refresh.appId))}
            className={`flex shrink-0 items-center px-3 py-1.5 transition active:scale-95 disabled:opacity-50 ${PILL} ${AMBER_TXT}`}
          >
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
          </button>
        ) : (
          <span className={`flex shrink-0 items-center gap-1 px-3 py-1.5 text-[12px] font-medium ${PILL} ${INK_SOFT}`}>
            <Heart className="h-3 w-3 fill-current opacity-70" />
            真实记录
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-6 pt-3">
        <div className="mx-auto w-full max-w-[520px]">
          {subline ? (
            <p className={`mx-auto mb-3 w-fit rounded-full px-3.5 py-1.5 text-center text-[11px] leading-relaxed ${GLASS_SOFT} ${INK_SOFT}`}>
              {subline}
            </p>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  );
}

/** 空段提示卡（旧风格页用） */
function EmptyHint({ text }: { text: string }) {
  return (
    <div className={`mt-10 rounded-[22px] px-6 py-8 text-center text-[13px] ${GLASS_SOFT} ${INK_SOFT}`}>
      {text}
      <div className="mt-1 text-[11px]">点右上角图标重新生成</div>
    </div>
  );
}

// ============================================================================
// 微信（与机主微信同款：wx-nav 顶栏 + 会话行 + 四 tab + 聊天页 + 朋友圈）
// ============================================================================

type WxTab = 'chats' | 'contacts' | 'discover' | 'me';
const WX_TITLES: Record<WxTab, string> = { chats: '微信', contacts: '通讯录', discover: '发现', me: '我' };

interface WxSession {
  key: string;
  name: string;
  sub: string;
  avatar: string | null;
  preview: string;
  time: number;
  pinned: boolean;
  /** me=true = TA 发的（TA 手机里靠右绿泡）；v4.9.89 起支持媒体消息（语音/表情包/图片） */
  lines: PeekChatTurn[];
  /** v4.9.85：TA 给这位好友设的备注名 */
  remark?: string;
  /** v4.9.90：持久化用名（'owner' 会话 = '__owner__'；亲友会话 = 好友本名——换一批重生成后 key 变、名字不变，消息照旧接上） */
  peerKey: string;
}

/** 微信聊天页气泡：TA 自己 = 右侧 #95EC69 绿泡；对方 = 左侧白泡。
 * v4.9.87 第 11 轮机主令「与机主微信共用一套 UI」：完全对齐机主 chat-page 几何——
 * inline-flex 气泡 14/10 内距 + 16px/1.5 字号行距 + max-w-76% + 8px 菱形小尾巴 ±3px 外凸；
 * 主题走 bubbleVisual（TA 手机微信的装扮）：native 菱形尾巴随色 / im·ios 底部弯钩剪影
 * 挂底角 + 尾巴侧底角收 4px / 毛玻璃·液态胶囊无尾巴，三种尾巴机制全支持；
 * 新消息类型：红包/转账/亲属卡/位置/文字图片卡片气泡（wx-pay.tsx 同款卡片，顶对齐）。 */
function WxChatBubble({
  me, text, kind = 'text', dur, src, amount, avatar, styleCfg, i, peerName,
}: {
  me: boolean;
  text: string;
  kind?: 'text' | 'voice' | 'image' | 'sticker' | 'redpacket' | 'transfer' | 'family' | 'location' | 'textcard';
  dur?: number;
  /** v4.9.86 语音可回放 blobURL / 表情包图 / 实拍照片 dataURL */
  src?: string;
  /** v4.9.86 真录音波形（22 根 0~1） */
  wave?: number[];
  /** v4.9.87 红包/转账/亲属卡金额（亲属卡 = 每月上限） */
  amount?: number;
  avatar: ReactNode;
  /** v4.9.87 TA 手机的气泡装扮（聊天页按 contact 构建传入；缺省 = 原生绿/白直通） */
  styleCfg?: BubbleStyleConfig;
  /** 消息序号（七彩循环取色用） */
  i?: number;
  /** 会话对端名（亲属卡卡面「给X的亲属卡」） */
  peerName?: string;
}) {
  /** 真语音回放（机主同款：点气泡播放/停）；v4.9.89：无音频文件的 TA 历史语音
   *  用系统语音实时念出内容（真出声），再点停 */
  const [playing, setPlaying] = useState(false);
  /* v4.9.103 机主令「查手机微信APP点击语音，下面显示文字」：点过语音后转写文字常驻展开在气泡下方 */
  const [showText, setShowText] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speakingRef = useRef(false);
  useEffect(
    () => () => {
      audioRef.current?.pause();
      audioRef.current = null;
      if (speakingRef.current) {
        try {
          window.speechSynthesis?.cancel();
        } catch { /* 无语音引擎 */ }
      }
    },
    [],
  );
  const togglePlay = () => {
    if (src) {
      if (playing) {
        audioRef.current?.pause();
        setPlaying(false);
        return;
      }
      const a = audioRef.current ?? new Audio(src);
      audioRef.current = a;
      a.onended = () => setPlaying(false);
      void a.play().then(() => setPlaying(true)).catch(() => undefined);
      return;
    }
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      if (playing) {
        synth.cancel();
        speakingRef.current = false;
        setPlaying(false);
        return;
      }
      synth.cancel();
      const u = new SpeechSynthesisUtterance((text || '').trim() || '……');
      u.lang = 'zh-CN';
      u.rate = 1;
      u.onend = () => {
        speakingRef.current = false;
        setPlaying(false);
      };
      u.onerror = () => {
        speakingRef.current = false;
        setPlaying(false);
      };
      speakingRef.current = true;
      synth.speak(u);
      setPlaying(true);
    } catch { /* 无语音引擎：气泡照旧，不出声 */ }
  };
  /** 装扮视觉（原生默认 = 零覆盖直通绿/白；尾巴三态由下方 tail 按 bvis.tail 渲染） */
  const bvis = bubbleVisual(me ? 'mine' : 'theirs', styleCfg, i ?? 0, 'wx');
  const retro = bvis.override && bvis.className.includes('bub-retro');
  /** 气泡本体（机主 chat-page 逐类同款几何） */
  const bubCls = `relative inline-flex w-fit max-w-[76%] select-none whitespace-pre-wrap break-words box-border rounded-[5px] px-[14px] py-[10px] text-[16px] leading-[1.5] ${
    bvis.override
      ? bvis.className
      : me
        ? 'bg-[#95EC69] text-black dark:bg-[#3EB575] dark:text-black'
        : 'bg-white text-black dark:bg-[#1E1E1E] dark:text-white'
  }`;
  /* v4.9.96 机主令「默认/液体玻璃/古早主题气泡：换行文字向下延伸，小尾巴往上一点，
   *  和机主的一样」：查手机气泡全面对齐机主 chat-page v3.6 几何——
   *  · 文字/语音行顶对齐 items-start（气泡顶=头像顶，多行文字向下生长）；
   *    仅 iOS 主题保持机主「往上延伸」档 items-end（机主令 iOS 不动）；
   *  · native 菱形尾巴挂 top-[11px]、古早 top-[10px]±4px（尾巴随气泡顶部，
   *    长气泡尾巴不再掉在头像下面）——与机主逐像素同款；
   *  · v4.9.92 的 12px 内距舒展/999px→18px 圆角两个补丁退役（机主没有这两个
   *    补丁，内距回归 px-[14px] py-[10px]，多行文字自然向下延伸）。 */
  const iosLike = bvis.tail === 'ios' || styleCfg?.wx?.theme === 'ios';
  const bubStyle: CSSProperties | undefined = bvis.override
    ? {
        ...bvis.style,
        /* im/ios 底部弯钩尾巴：尾巴侧底角收 4px（机主同款规格） */
        ...(bvis.tail === 'im' || bvis.tail === 'ios' ? { borderRadius: me ? '16px 16px 4px 16px' : '16px 16px 16px 4px' } : {}),
      }
    : undefined;
  /** 小尾巴（v4.9.96 与机主同款几何）：native 菱形挂气泡顶部 top-[11px]±3px、
   *  古早 top-[10px]±4px 外凸（行容器 items-start 气泡顶=头像顶，多行气泡尾巴
   *  恒在头像侧上方同一位置）；im/ios = 18×14 剪影挂底角随色（机主同款不动） */
  const tail: ReactNode = (
    <>
      {bvis.override && (bvis.tail === 'im' || bvis.tail === 'ios') ? (
        <span
          aria-hidden="true"
          className={`absolute bottom-0 ${me ? '-right-[6px]' : '-left-[6px]'} h-[18px] w-[14px]${bvis.tailClass ? ` ${bvis.tailClass}` : ''}`}
          style={{ clipPath: me ? TAIL_CLIP_RIGHT : TAIL_CLIP_LEFT, ...(bvis.tailColor ? { backgroundColor: bvis.tailColor } : {}) }}
        />
      ) : null}
      {bvis.tail === 'native' && !retro ? (
        <span
          aria-hidden="true"
          data-testid="peek-wx-tail"
          className={`absolute h-[8px] w-[8px] rotate-45 top-[11px] ${me ? '-right-[3px]' : '-left-[3px]'} ${
            bvis.tailColor
              ? ''
              : me
                ? 'bg-[#95EC69] dark:bg-[#3EB575]'
                : 'bg-white dark:bg-[#1E1E1E]'
          }`}
          style={bvis.tailColor && !bvis.tailClass ? { backgroundColor: bvis.tailColor } : undefined}
        />
      ) : null}
      {retro && bvis.tail === 'native' ? (
        <span
          aria-hidden="true"
          data-testid="peek-wx-tail"
          className={`absolute h-[8px] w-[8px] rotate-45 top-[10px] ${me ? '-right-[4px]' : '-left-[4px]'}${bvis.tailClass ? ` ${bvis.tailClass}` : ''}`}
          style={bvis.tailColor && !bvis.tailClass ? { backgroundColor: bvis.tailColor } : undefined}
        />
      ) : null}
    </>
  );
  /** 行容器（v4.9.96 与机主同款）：非 iOS 主题文字/语音顶对齐（多行文字向下延伸），
   *  iOS 主题保持 items-end 往上延伸；图片/表情/卡片恒顶对齐；我方 flex-row-reverse */
  const rowCls = (top: boolean) => `flex w-full gap-2 ${top || !iosLike ? 'items-start' : 'items-end'} ${me ? 'flex-row-reverse' : ''}`;

  // 表情包大图（机主 StickerMsgBubble 同款：无气泡底）。
  // v4.9.91 根修「表情包退出以后就不显示了」：持久化回种只存含义不存 src——
  // 渲染时按含义就地重找图；实在没图退化成文字气泡，绝不渲染空 <img>
  if (kind === 'sticker') {
    const stkSrc = src || taStickerFor(text || '');
    if (stkSrc) {
      return (
        <div className={rowCls(true)}>
          {avatar}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={stkSrc} alt={text || '表情包'} className="max-h-[110px] w-auto max-w-[118px] rounded-[10px] object-contain" draggable={false} />
        </div>
      );
    }
    /* 表情库里没这张图：落到下方文字气泡显示意思 */
  }

  // 卡片气泡：红包/转账/亲属卡/位置/文字图片（wx-pay 克隆机主卡片，顶对齐）
  if (kind === 'redpacket' || kind === 'transfer' || kind === 'family' || kind === 'location' || kind === 'textcard') {
    const amt = amount ?? 0;
    const card: ReactNode =
      kind === 'redpacket' ? (
        <PeekRpCard me={me} amount={amt} blessing={text} sub="待领取" />
      ) : kind === 'transfer' ? (
        <PeekTrCard me={me} amount={amt} note={text} sub="待收款" />
      ) : kind === 'family' ? (
        <PeekFamCard me={me} peerName={peerName || 'TA'} monthlyLimit={amt} message={text} />
      ) : kind === 'location' ? (
        <PeekLocCard name={text} me={me} />
      ) : (
        <PeekTextCard text={text} me={me} />
      );
    return (
      <div className={rowCls(true)}>
        {avatar}
        {card}
      </div>
    );
  }

  // 图片消息：实拍真图 = 机主 ImageMsgBubble 同款几何；TA 相册占位（无 src）=
  // v4.9.100 机主令「图片变成白灰色，上面显示文字内容，不要渐变」：暖色渐变占位退役——
  // 白灰实底卡 + 文字直接写在图上（标题居中 + 描述两行，与相册 PhotoTextTile 同风）
  if (kind === 'image') {
    const m = text.match(/^(.*?)[（(](.*?)[）)]$/);
    const body: ReactNode = src ? (
      <span className="block overflow-hidden rounded-[6px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={m ? m[1] : text} className="block max-h-[220px] w-auto min-w-[110px] max-w-[168px] object-cover" draggable={false} />
      </span>
    ) : (
      <span className="block w-[168px]">
        <span className="relative flex h-[130px] flex-col items-center justify-center gap-1 overflow-hidden rounded-[10px] bg-[#EFEFF2] px-2.5 text-center ring-1 ring-black/[0.04] dark:bg-white/[0.08] dark:ring-white/[0.08]">
          <ImageIcon className="h-4 w-4 shrink-0 text-foreground/30" strokeWidth={1.6} aria-hidden="true" />
          <span className="line-clamp-2 text-[12.5px] font-semibold leading-tight text-foreground/85">{m ? m[1] : text}</span>
          {m ? <span className="line-clamp-2 text-[10.5px] leading-tight text-foreground/50">{m[2]}</span> : null}
        </span>
      </span>
    );
    return (
      <div className={rowCls(true)}>
        {avatar}
        {body}
      </div>
    );
  }

  // v4.9.90 机主令「语音气泡根据说话的长短决定气泡大小」：语音单独一只 42px 胶囊
  // （机主 chat-page 同款 wx-voice-bubble：宽 65+2.25px/秒、封顶 200；装扮主题同渲染）。
  // v4.9.100 机主令「有的语音气泡有问题，没有跟机主的一样」：内部几何换成机主同款——
  // 微信端无波形条：菱形喇叭图标 + 两道弧线 + 时长数字，我方（绿）[时长→镜像图标] 菱形贴
  // 右缘、对方 [图标→时长]，数字与图标聚拢 8px，播放中弧线闪烁（wx-voice-playing），
  // 点气泡任意处播放/停（与机主 VoiceMsgBubble 逐像素同款）
  if (kind === 'voice') {
    const durV = Math.max(1, Math.round(dur ?? 3));
    const voiceLabel = `${durV}″`;
    /* v4.9.103 机主令「点击语音下面显示文字」：气泡与转写文字同列（头像侧对齐），
     * 点一下 = 播放/暂停 + 转写常驻展开在气泡正下方 */
    const voiceText = (text || '').trim();
    return (
      <div className={rowCls(false)}>
        {avatar}
        <div className={`flex min-w-0 max-w-[76%] flex-col gap-[3px] ${me ? 'items-end' : 'items-start'}`}>
          <button
            type="button"
            onClick={() => {
              if (voiceText) setShowText(true);
              togglePlay();
            }}
            aria-label={playing ? '暂停语音' : '播放语音'}
            className={`wx-voice-bubble relative flex h-[42px] shrink-0 select-none items-center gap-[8px] rounded-[4px] px-3 transition active:scale-[0.98] ${
              me ? 'justify-end' : 'justify-start'
            } ${
              bvis.override ? bvis.className : me ? 'bg-[#95EC69] text-black dark:bg-[#3EB575] dark:text-black' : 'bg-white text-black dark:bg-[#1E1E1E] dark:text-white'
            } ${bvis.override && bvis.tail === 'none' ? '' : me ? 'wx-voice-tail-right' : 'wx-voice-tail-left'}${playing ? ' wx-voice-playing' : ''}`}
            style={{ width: wxBubbleWidth(durV), ...(bvis.override ? bvis.style : undefined) }}
            data-testid="peek-chat-bubble-voice"
          >
            <span className="flex shrink-0 items-center gap-[8px]" data-testid="peek-wx-voice-inner">
              {me ? (
                <>
                  <WxDuration label={voiceLabel} testId="peek-wx-voice-dur" />
                  <WxVoiceIcon playing={playing} mirrored />
                </>
              ) : (
                <>
                  <WxVoiceIcon playing={playing} />
                  <WxDuration label={voiceLabel} testId="peek-wx-voice-dur" />
                </>
              )}
            </span>
          </button>
          {showText && voiceText ? (
            <p
              data-testid="peek-wx-voice-text"
              className={`w-fit max-w-full whitespace-pre-wrap break-words rounded-[10px] px-3 py-1.5 text-[13px] leading-[1.6] ${
                me
                  ? 'bg-[#95EC69]/70 text-black dark:bg-[#3EB575]/60'
                  : 'bg-white text-black dark:bg-[#1E1E1E] dark:text-white'
              }`}
            >
              {voiceText}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  // 文字：装扮气泡容器（语音已在上面单独渲染）
  const body: ReactNode = <InlineEmojiText app="wx" text={text} imgSize={22} className="inline" />;
  return (
    <div className={rowCls(false)}>
      {avatar}
      <div className={bubCls} style={bubStyle}>
        {tail}
        {body}
      </div>
    </div>
  );
}

/** PeekWxPage 内部子页路由（v4.9.81 第 5 轮机主令「主机手机有的，查手机里面都要有」）
 *  ——全部整页切换（不是抽屉），back 链：子页 → 会话/朋友圈 → 主四 tab → TA 主屏 */
type PeekWxSub =
  | { kind: 'wallet' }
  | { kind: 'favorites' }
  | { kind: 'wxSettings' }
  | { kind: 'look' }
  /** v4.9.87 第 11 轮：气泡主题页（发现→主题；wx-pay.tsx 承载） */
  | { kind: 'theme' }
  | { kind: 'empty'; title: string; desc: string; icon: ReactNode };

export function PeekWxPage({ ctx, realMsgs }: { ctx: PeekPageCtx; realMsgs: RealChatLine[]; realSource: string }) {
  const { pack, contact, charName, ownerName, ownerAvatar } = ctx;
  const taAvatar = useTaAvatar(contact);
  const [tab, setTab] = useState<WxTab>('chats');
  const [openChat, setOpenChat] = useState<WxSession | null>(null);
  const [momentsOpen, setMomentsOpen] = useState(false);
  const [chatSettings, setChatSettings] = useState(false);
  const [sub, setSub] = useState<PeekWxSub | null>(null);
  const [momentsScrolled, setMomentsScrolled] = useState(false);
  const [toastMsg, showToast] = usePeekToast();
  const busy = ctx.busySection === 'wxChats' || ctx.busySection === 'moments';

  /** v4.9.84 机主令「微信也可以给别人发消息」：发出去的新回合按会话叠加
 * v4.9.90 机主令「用TA的手机发消息退出再进消息没了」：liveLines 落 kv（键 = 联系人 id +
 * 会话对端名），退出微信再进、重开查手机都还在；blob 语音/实拍图不落盘（重进后语音用系统
 * 语音念转写、相册占位图按描述重建） */
  const [liveLines, setLiveLines] = useState<Record<string, PeekChatTurn[]>>({});
  /* v4.9.96 机主令「我用他的微信给许多人发的信息，重新生成以后不要显示了」：换一批
   *  重造 wxChats（数组引用变化）→ 本地已上屏的代发消息一并清空、退回会话列表
   *  （kv 侧已由 PhonePeekApp.refreshSection 按前缀清掉，这里清在屏内存态） */
  const wxChatsIdentRef = useRef(pack.wxChats);
  useEffect(() => {
    if (wxChatsIdentRef.current !== pack.wxChats) {
      wxChatsIdentRef.current = pack.wxChats;
      setLiveLines({});
      setOpenChat(null);
    }
  }, [pack.wxChats]);
  const [liveTyping, setLiveTyping] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  /** v4.9.87 红包/转账/亲属卡发起页（owner = 发给机主自己；peer = 发给这位亲友） */
  const [ownerCompose, setOwnerCompose] = useState<'redpacket' | 'transfer' | 'family' | null>(null);
  const [peerCompose, setPeerCompose] = useState<{ s: WxSession; kind: 'redpacket' | 'transfer' | 'family' } | null>(null);
  /** v4.9.87 亲友会话「通话」入口：PeekCallScreen 全屏覆盖层（替 TA 拨给对面） */
  const [callPeer, setCallPeer] = useState<PeekPeer | null>(null);
  /** v4.9.87 TA 手机微信的气泡装扮（发现→主题页换装，返回聊天时重读 kv 生效） */
  const styleCfg = useMemo<BubbleStyleConfig>(
    () => ({ wx: loadPeekWxStyle(ctx.contact.id), sms: { kind: 'default' as const } }),
    // sub 关闭时重算：主题页刚 savePeekWxStyle 过，回聊天页立即生效
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ctx.contact.id, sub],
  );
  /* v4.9.91 机主令「微信主题换了液体玻璃主题以后UI怎么没有反应」根修：主题不只接管
   * 聊天页——主界面四 tab、朋友圈、子页全部随 TA 的装扮换底（与机主微信同口径：
   * 液态/iOS = lg-root + lg-tabbar 悬浮底栏 + data-liquid-theme 全局接管白色卡与灰底；
   * 古早 = rt-chat-bg + rt-bar 银灰导航 + rt-tabbar 拟物底栏 + data-rt-theme；
   * 默认 = 微信灰，一切照旧） */
  /* v4.9.92 根修：主题接管读 theme 字段（机主 isIosTheme 同口径）——此前读 kind，
   *  iOS 主题（pickTheme 存 kind:'default'+theme:'ios'）的主界面从不换液态玻璃装 */
  const themeNow = styleCfg.wx.theme ?? styleCfg.wx.kind;
  const themeRetro = themeNow === 'retro';
  const themeLiquid = themeNow === 'liquid' || themeNow === 'ios';

  const wxListRef = useRef<HTMLDivElement | null>(null);

  const sessions = useMemo<WxSession[]>(() => {
    const ownerSession: WxSession = {
      key: 'owner',
      peerKey: '__owner__',
      name: pack.remark || ownerName || '机主',
      sub: ownerName || '机主',
      avatar: ownerAvatar,
      preview: realMsgs.length > 0 ? (realMsgs[realMsgs.length - 1].kind === 'voice' ? `[语音] ${realMsgs[realMsgs.length - 1].text}` : realMsgs[realMsgs.length - 1].text) : '',
      time: realMsgs.length > 0 ? realMsgs[realMsgs.length - 1].time : 0,
      pinned: true,
      // 真实聊天：me=true 是机主发的 → 在 TA 手机里 TA 的消息靠右，取反；
      // v4.9.100：语音/图片带 kind 渲染成真气泡（语音可点出声）
      lines: realMsgs.map((m) => ({ me: !m.me, text: m.text, kind: m.kind, dur: m.dur, src: m.src })),
    };
    const peerSessions: WxSession[] = pack.wxChats.map((chat, i) => ({
      key: `peer-${i}`,
      // v4.9.90：持久化键用好友本名（备注会随换一批变，本名稳定）
      peerKey: chat.peer,
      // v4.9.85 机主令「备注了把名字改成备注」：TA 备注过的好友，列表里显示备注名，原名挪到副行
      name: chat.remark || chat.peer,
      sub: chat.remark ? `${chat.peer} · ${chat.relation}` : chat.relation,
      /* v4.9.94 机主令「陌生人头像像 X 论坛发帖人那样」：好友按名字稳定哈希分真照片头像 */
      avatar: peekAvatarFor(chat.peer) || null,
      preview: chat.lines.length > 0 ? chat.lines[chat.lines.length - 1].text : '',
      time: 0,
      pinned: false,
      lines: chat.lines.map((ln) => peekTurnOfLine(ln)),
      remark: chat.remark,
    }));
    return [ownerSession, ...peerSessions];
  }, [ownerAvatar, ownerName, pack.remark, pack.wxChats, realMsgs]);

  /** v4.9.90 机主令「退出微信再进消息没了」：打开会话时先把 kv 里这个会话已存的
   * 新消息种回 liveLines（peerKey = 好友本名 / '__owner__'，换一批重生成后照旧接上） */
  const persistLive = useCallback(
    (peerKey: string, turns: PeekChatTurn[]) => {
      const serializable: PeekPersistTurn[] = turns.map((t) => ({
        me: t.me,
        text: t.text,
        kind: t.kind ?? 'text',
        ...(typeof t.dur === 'number' ? { dur: t.dur } : {}),
        ...(typeof t.amount === 'number' ? { amount: t.amount } : {}),
      }));
      savePeekPeerChat(contact.id, 'wxApp', peerKey, serializable);
    },
    [contact.id],
  );
  const openSession = useCallback(
    (s0: WxSession) => {
      setLiveLines((m) => {
        if (m[s0.key]) return m;
        const saved = loadPeekPeerChat(contact.id, 'wxApp', s0.peerKey);
        if (saved.length === 0) return m;
        /* v4.9.91：回种走 peekTurnOfLine——表情包按含义重找真图（退出再进表情不消失）、
         * 语音按字数补时长（无音频时点气泡用系统语音念转写） */
        return { ...m, [s0.key]: saved.map((t) => peekTurnOfLine({ me: t.me, text: t.text, kind: t.kind, dur: t.dur, amount: t.amount })) };
      });
      setOpenChat(s0);
    },
    [contact.id],
  );

  const backOut = useCallback(() => {
    if (openChat) setOpenChat(null);
    else if (momentsOpen) setMomentsOpen(false);
    else if (sub) setSub(null);
    else ctx.onBack();
  }, [ctx, momentsOpen, openChat, sub]);

  /** v4.9.85：替 TA 给这位亲友发消息（对面按人设回复；可自报身份；语音对面必察觉）
 * v4.9.87 第 11 轮：全面支持红包/转账/亲属卡/位置/文字图片新消息类型 +
 * 每次替 TA 发消息都记行动日志（pushPeekAction——TA 在真实聊天里分得清哪些是自己发的） */
  const sendLiveTurn = useCallback(
    (turn: PeekChatTurn) => {
      const s = openChatRef.current;
      if (!s || s.key === 'owner' || liveTyping === s.key) return;
      if (turn.kind === 'text' && !turn.text.trim()) return;
      if ((turn.kind === 'location' || turn.kind === 'textcard') && !turn.text.trim()) return;
      setChatInput('');
      const base = [...s.lines, ...(liveLines[s.key] ?? [])].map((ln) => ({ me: ln.me, text: ln.text, kind: ln.kind ?? 'text', dur: ln.dur ?? 0 }));
      const next = [...(liveLines[s.key] ?? []), turn];
      setLiveLines((m) => ({ ...m, [s.key]: next }));
      persistLive(s.peerKey, next);
      setLiveTyping(s.key);
      // 行动日志：替 TA 发的每条消息都记着（by='owner'，TA 知道是对象替TA发的）；
      // 红包/转账/亲属卡已在 wx-pay 的支付管线里记过一笔（含金额与祝福语），这里不重复记
      try {
        const kind = turn.kind ?? 'text';
        if (kind !== 'redpacket' && kind !== 'transfer' && kind !== 'family') {
          const act =
            kind === 'text' ? `发了一条消息：“${turn.text}”`
            : kind === 'voice' ? `发了一条${turn.dur ?? 3}秒语音`
            : kind === 'image' ? '发了一张照片'
            : kind === 'sticker' ? '发了一个表情包'
            : kind === 'location' ? `发了一个位置：${turn.text}`
            : kind === 'textcard' ? `发了一张文字图片：“${turn.text}”`
            : '';
          if (act) pushPeekAction(ctx.contact.id, `用TA的微信给「${s.name}」${act}`);
        }
      } catch { /* 日志失败不阻塞聊天 */ }
      const peer: PeekPeer = {
        name: s.remark ? `${s.remark}（${s.sub.split(' · ')[0]}）` : s.name,
        relation: s.sub.split(' · ').pop() || s.sub,
        lines: base.slice(-8).map((ln) => {
          const label =
            ln.kind === 'voice' ? `[发来一条语音消息${ln.dur ? `，约${ln.dur}秒` : ''}。语音内容：${ln.text}]`
            : ln.kind === 'sticker' ? `[发来一个表情包：${ln.text}]`
            : ln.kind === 'image' ? `[发来一张照片：${ln.text}]`
            : `「${ln.text}」`;
          return `${ln.me ? charName : s.name}：${label}`;
        }),
      };
      void (async () => {
        try {
          const reply = await peekLiveChat(
            { contact: ctx.contact, charName, ownerName: ctx.ownerName || '机主' },
            peer,
            [...base.map((ln) => ({ me: ln.me, text: ln.text, kind: ln.kind, dur: ln.dur })), turn],
            'wx',
          );
          /* v4.9.90 机主令「让他们多条回复，3-20」：对面一次连发多条短消息，逐条上屏并落盘 */
          if (reply.msgs.length > 0) {
            const turns = reply.msgs.flatMap((m0) => peekTurnsFromText(false, m0));
            setLiveLines((m) => {
              const merged = [...(m[s.key] ?? []), ...turns];
              persistLive(s.peerKey, merged);
              return { ...m, [s.key]: merged };
            });
            /* 机主令「查手机 AI 发消息要弹窗——跟普通消息的弹窗一样，灵动岛弹窗」：
             * AI 亲友回复到达即从灵动岛弹出同款通知卡（正在看查手机时不弹——iOS 前台语义，
             * 与机主微信一致）；点卡片直接打开查手机 App 追进那部手机 */
            try {
              const watchingPeek = useUI.getState().activeApp === 'phonepeek';
              const preview = reply.msgs.join('，').replace(/\s+/g, ' ').slice(0, 90);
              if (!watchingPeek && preview) {
                pushOnlineIslandCard({
                  app: 'wechat',
                  title: s.remark ? `${s.remark}（TA的微信）` : s.name,
                  body: preview,
                  avatar: s.avatar,
                  onActivate: () => {
                    try { useUI.getState().switchToApp('phonepeek'); } catch { /* 跳转失败静默 */ }
                  },
                });
              }
            } catch { /* 通知绝不影响聊天 */ }
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : '消息好像没发出去');
        } finally {
          setLiveTyping(null);
        }
      })();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [charName, ctx.contact, ctx.ownerName, liveLines, liveTyping, persistLive],
  );
  const openChatRef = useRef<WxSession | null>(null);
  openChatRef.current = openChat;

  // 新回合/输入中滚到底
  useEffect(() => {
    if (!openChat) return;
    wxListRef.current?.scrollTo({ top: wxListRef.current.scrollHeight });
  }, [openChat, liveLines, liveTyping]);

  const refreshSection: PeekSection = momentsOpen ? 'moments' : 'wxChats';
  const taAvatarEl = <WxAvatar src={taAvatar} alt={charName} size={38} />;

  // ---------------- 聊天信息页（v4.9.81 机主令「聊天设置界面」：聊天页右上 ⋯ 进入；克隆 ChatSettingsPage） ----------------
  if (openChat && chatSettings) {
    return (
      <div
        data-liquid-theme={themeLiquid ? 'true' : 'false'}
        data-rt-theme={themeRetro ? 'true' : 'false'}
        className="contents"
      >
        <PeekWxChatSettingsPage
          ctx={ctx}
          peerName={openChat.name}
          peerAvatar={openChat.avatar}
          remark={openChat.key === 'owner' ? pack.remark : openChat.remark || ''}
          lines={openChat.lines}
          onBack={() => setChatSettings(false)}
        />
      </div>
    );
  }

  // ---------------- 聊天详情页（同款绿泡聊天页 + 右上 ⋯ 聊天设置入口；
  //     v4.9.84：TA 的亲友会话可真发消息；v4.9.85 输入条 PeekChatComposer——表情/语音/图片全能发；
  //     v4.9.87 第 11 轮机主令：置顶「机主」会话从「只能看」升级「能发」——机主在 TA 的
  //     手机里以 TA 的身份给自己发微信/红包/转账/亲属卡 → 真实投递进机主自己的微信
  //     （deliverProactiveMsg / deliverCardMsg），不自动回复；亲友会话支持全部新消息类型 ----------------
  if (openChat) {
    const isOwnerChat = openChat.key === 'owner';
    const shownLines: PeekChatTurn[] = [
      ...openChat.lines,
      ...(liveLines[openChat.key] ?? []),
    ];
    const typingNow = liveTyping === openChat.key;
    /** 机主在 TA 手机里的「机主」本人（红包/转账/亲属卡的收款人） */
    const ownerPeerName = pack.remark || ownerName || '机主';
    const ownerAvatarEl = <WxAvatar src={ownerAvatar} alt={ownerPeerName} size={54} />;
    /** 机主会话：本地先上屏（TA 手机里看得到） */
    const pushOwnerTurn = (turn: PeekChatTurn) => {
      setLiveLines((m) => {
        const merged = { ...m, owner: [...(m.owner ?? []), turn] };
        persistLive('__owner__', merged.owner);
        return merged;
      });
    };
    /** 行动日志 + 以 TA 的身份真实投递进机主微信（fire-and-forget，失败吐司不阻塞 UI） */
    const deliverOwnerText = (
      texts: string[],
      note: string,
      action: string,
      image?: { src: string; desc: string },
    ) => {
      try {
        pushPeekAction(ctx.contact.id, action);
      } catch { /* 日志失败不阻塞 */ }
      void (async () => {
        try {
          await deliverProactiveMsg('wx', ctx.contact, texts, { kind: 'auto', note }, image);
          showToast('TA 给你发了一条微信，去自己的微信看看吧');
        } catch (err) {
          showToast(err instanceof Error ? err.message : '消息没发出去，再试一次');
        }
      })();
    };
    /** 红包/转账/亲属卡：先上屏再 deliverCardMsg 落进机主真实微信（可领取/可收款） */
    const deliverOwnerCard = (turn: PeekChatTurn) => {
      pushOwnerTurn(turn);
      const amt = Math.round((typeof turn.amount === 'number' ? turn.amount : 0) * 100) / 100;
      const id = `pk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const time = Date.now();
      try {
        if (turn.kind === 'redpacket') {
          deliverCardMsg(
            ctx.contact,
            { id, role: 'peer', content: '', time, kind: 'redpacket', rp: { amount: amt, blessing: turn.text, opened: false } },
            '[红包]',
          );
        } else if (turn.kind === 'transfer') {
          deliverCardMsg(
            ctx.contact,
            { id, role: 'peer', content: '', time, kind: 'transfer', tr: { amount: amt, note: turn.text, received: false } },
            '[转账]',
          );
        } else {
          deliverCardMsg(
            ctx.contact,
            { id, role: 'peer', content: '', time, kind: 'family', fam: { monthlyLimit: amt, relation: '对象', message: turn.text, claimed: false, used: 0, method: '零钱' } },
            '[亲属卡]',
          );
        }
        showToast('已用TA的微信发给你，去你的微信看看');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '卡片没发出去，再试一次');
      }
    };
    /** 亲友会话的通话对象（PeekCallScreen 用；最近 8 行喂给对面当上下文） */
    const chatPeer: PeekPeer = {
      name: openChat.name,
      relation: openChat.sub.split(' · ').pop() || openChat.sub,
      lines: shownLines.slice(-8).map((ln) => `${ln.me ? charName : openChat.name}：「${ln.text}」`),
    };
    /* v4.9.90 机主令「换了主题的UI也要一样」：TA 的微信聊天页随主题换底——古早 = 米黄纸底
     * rt-chat-bg + 深色安卓顶栏；液态/iOS = lg-root 液态底 + 透明悬浮顶栏；默认 = 微信灰。 */
    const bubbleKind = styleCfg.wx.kind;
    const chatRootCls = bubbleKind === 'retro'
      ? 'rt-chat-bg relative flex h-full w-full flex-col text-black dark:text-white'
      : bubbleKind === 'liquid' || bubbleKind === 'ios'
        ? 'lg-root relative flex h-full w-full flex-col text-black dark:text-white'
        : 'relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white';
    const chatBarCls = bubbleKind === 'retro'
      ? 'rt-dark flex min-h-11 shrink-0 items-center gap-1 px-2 pt-[54px] text-white [&_button]:text-white'
      : bubbleKind === 'liquid' || bubbleKind === 'ios'
        ? 'flex min-h-11 shrink-0 items-center gap-1 bg-transparent px-2 pt-[54px]'
        : 'flex min-h-11 shrink-0 items-center gap-1 border-b border-black/5 bg-[#EDEDED] px-2 pt-[54px] dark:border-white/10 dark:bg-[#111111]';
    return (
      <div
        data-liquid-theme={bubbleKind === 'liquid' || bubbleKind === 'ios' ? 'true' : 'false'}
        data-rt-theme={bubbleKind === 'retro' ? 'true' : 'false'}
        className={chatRootCls}
      >
        <div className={chatBarCls}>
          <button
            type="button"
            aria-label="返回会话列表"
            onClick={() => setOpenChat(null)}
            className="-ml-1 p-1 text-black/75 transition active:opacity-50 dark:text-white/75"
          >
            <ChevronLeft className="h-[23px] w-[23px]" strokeWidth={2.2} />
          </button>
          <span className="flex-1 truncate text-center text-[17px] font-medium">{openChat.name}</span>
          <button
            type="button"
            aria-label="聊天信息"
            data-testid="peek-wx-chat-settings-entry"
            onClick={() => setChatSettings(true)}
            className="flex h-8 w-8 items-center justify-center rounded-full text-black/80 transition active:opacity-50 dark:text-white/80"
          >
            <MoreHorizontal className="h-[22px] w-[22px]" strokeWidth={2.2} />
          </button>
        </div>
        {/* v4.9.90 机主令「察觉到提示删除」：横幅退役——对面的起疑只体现在回复内容里 */}
        <div ref={wxListRef} className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="flex flex-col gap-3.5">
            {shownLines.length === 0 ? (
              <p className="py-10 text-center text-[13px] text-black/35 dark:text-white/35">还没有聊天记录</p>
            ) : (
              shownLines.map((ln, i) => (
                <WxChatBubble
                  key={i}
                  me={ln.me}
                  text={ln.text}
                  kind={ln.kind}
                  dur={ln.dur}
                  src={ln.src}
                  wave={ln.wave}
                  amount={ln.amount}
                  avatar={ln.me ? taAvatarEl : <WxAvatar src={openChat.avatar} alt={openChat.name} size={38} />}
                  styleCfg={styleCfg}
                  i={i}
                  peerName={openChat.name}
                />
              ))
            )}
            {typingNow && (
              <div className="flex items-end gap-2">
                <WxAvatar src={openChat.avatar} alt={openChat.name} size={38} />
                <span className="flex items-center gap-1.5 rounded-[10px] bg-white px-3.5 py-2.5 ring-1 ring-black/[0.04] dark:bg-[#2C2C2E] dark:ring-white/[0.08]">
                  {[0, 1, 2].map((k) => (
                    <span
                      key={k}
                      aria-hidden="true"
                      className="h-1.5 w-1.5 animate-bounce rounded-full bg-black/40 dark:bg-white/50"
                      style={{ animationDelay: `${k * 0.15}s` }}
                    />
                  ))}
                </span>
              </div>
            )}
          </div>
        </div>
        {isOwnerChat ? (
          /* v4.9.87 机主置顶会话「能发」：以 TA 的身份给机主自己发微信 → 真实投递进机主微信（不自动回复） */
          <PeekComposer
            scene="wx"
            value={chatInput}
            onChange={setChatInput}
            onSend={(t) => {
              const text = t.trim();
              if (!text) return;
              setChatInput('');
              pushOwnerTurn({ me: true, text, kind: 'text' });
              deliverOwnerText(
                [text],
                '机主在查手机里用TA的微信给自己发了一条消息',
                `用TA的微信给你自己发了一条消息：“${text}”`,
              );
            }}
            onSendVoice={(v) => {
              pushOwnerTurn({ me: true, text: v.transcript || `（${v.sec}秒语音）`, kind: 'voice', dur: v.sec, wave: v.wave, src: v.audioUrl || undefined });
              deliverOwnerText(
                [v.transcript || `（${v.sec}秒语音）`],
                '机主在查手机里用TA的微信给自己发了一条语音（转文字）',
                `用TA的微信给你自己发了一条${v.sec}秒语音`,
              );
            }}
            onSendImage={(caption, src) => {
              pushOwnerTurn({ me: true, text: caption, kind: 'image', src });
              if (src && src.startsWith('data:image/')) {
                deliverOwnerText(
                  [caption || '发来一张照片'],
                  '机主在查手机里用TA的微信给自己发了一张照片',
                  '用TA的微信给你自己发了一张照片',
                  { src, desc: caption },
                );
              } else {
                /* TA 相册占位没有真图：只投递文字摘要 */
                deliverOwnerText(
                  [`[图片] ${caption}`.trim()],
                  '机主在查手机里用TA的微信给自己发了一张照片',
                  '用TA的微信给你自己发了一张照片',
                );
              }
            }}
            onSendSticker={(s) => {
              pushOwnerTurn({ me: true, text: s.meaning, kind: 'sticker', src: s.src });
              /* v4.9.91 机主令「发完表情以后，他又发了一个表情的意思」根修：
               * 投进机主真实微信的是真表情消息（stk.url 真图），不再是「[表情包] 意思」文字 */
              try {
                pushPeekAction(ctx.contact.id, '用TA的微信给你自己发了一个表情包');
              } catch { /* 日志失败不阻塞 */ }
              void (async () => {
                try {
                  await deliverProactiveMsg(
                    'wx',
                    ctx.contact,
                    [],
                    { kind: 'auto', note: '机主在查手机里用TA的微信给自己发了一个表情包' },
                    undefined,
                    { url: s.src, meaning: s.meaning },
                  );
                  showToast('TA 给你发了一个表情包，去自己的微信看看吧');
                } catch (err) {
                  showToast(err instanceof Error ? err.message : '表情包没发出去，再试一次');
                }
              })();
            }}
            onSendLocation={(name) => {
              pushOwnerTurn({ me: true, kind: 'location', text: name });
              deliverOwnerText(
                [`[位置] ${name}`],
                '机主在查手机里用TA的微信给自己发了一个位置',
                `用TA的微信给你自己发了一个位置：${name}`,
              );
            }}
            onSendTextCard={(t) => {
              pushOwnerTurn({ me: true, kind: 'textcard', text: t });
              deliverOwnerText(
                [t],
                '机主在查手机里用TA的微信给自己发了一张文字图片',
                `用TA的微信给你自己发了一张文字图片：“${t}”`,
              );
            }}
            onComposeOpen={(k) => setOwnerCompose(k)}
            onStartCall={() => {
              /* TA 的微信点了通话 = 机主自己的手机响起来（复用全套真来电链路；语音/视频同入口） */
              try {
                const ok = triggerBlockCall(ctx.contact, '机主在查手机里用TA的微信点了视频通话');
                showToast(ok ? '正在用 TA 的微信呼叫你自己…' : '现在不太方便拨，稍后再试');
              } catch {
                showToast('现在不太方便拨，稍后再试');
              }
            }}
            photos={pack.album.map((p) => ({ title: p.title, desc: p.desc }))}
            testId="peek-wx-chat-input"
          />
        ) : (
          /* 亲友会话：v4.9.87 新增红包/转账/亲属卡入口 + 位置/文字图 + 通话入口 */
          <PeekComposer
            scene="wx"
            value={chatInput}
            onChange={setChatInput}
            onSend={(t) => sendLiveTurn({ me: true, text: t, kind: 'text' })}
            onSendVoice={(v) =>
              sendLiveTurn({
                me: true,
                text: v.transcript || `（${v.sec}秒语音）`,
                kind: 'voice',
                dur: v.sec,
                wave: v.wave,
                src: v.audioUrl || undefined,
              })
            }
            onSendImage={(caption, src) => sendLiveTurn({ me: true, text: caption, kind: 'image', src })}
            onSendSticker={(s) => sendLiveTurn({ me: true, text: s.meaning, kind: 'sticker', src: s.src })}
            onComposeOpen={(k) => setPeerCompose({ s: openChat, kind: k })}
            onSendLocation={(name) => sendLiveTurn({ me: true, kind: 'location', text: name })}
            onSendTextCard={(t) => sendLiveTurn({ me: true, kind: 'textcard', text: t })}
            onStartCall={() => setCallPeer(chatPeer)}
            photos={pack.album.map((p) => ({ title: p.title, desc: p.desc }))}
            busy={typingNow}
            testId="peek-wx-chat-input"
          />
        )}
        {/* v4.9.87 发起页整屏覆盖层（发起页内部自带密码键盘 + 扣 TA 零钱 + 行动日志）：
            机主会话 = 发给机主自己（onSent 走 deliverOwnerCard 落机主真实微信） */}
        {ownerCompose === 'redpacket' ? (
          <PeekWxRedPacketCompose
            ctx={ctx}
            peerName={ownerPeerName}
            peerAvatar={ownerAvatarEl}
            onBack={() => setOwnerCompose(null)}
            onSent={deliverOwnerCard}
          />
        ) : null}
        {ownerCompose === 'transfer' ? (
          <PeekWxTransferCompose
            ctx={ctx}
            peerName={ownerPeerName}
            peerAvatar={ownerAvatarEl}
            onBack={() => setOwnerCompose(null)}
            onSent={deliverOwnerCard}
          />
        ) : null}
        {ownerCompose === 'family' ? (
          <PeekWxFamilyGive
            ctx={ctx}
            peerName={ownerPeerName}
            peerAvatar={ownerAvatarEl}
            relationChips={['对象']}
            onBack={() => setOwnerCompose(null)}
            onSent={deliverOwnerCard}
          />
        ) : null}
        {/* 亲友会话：发出去（sendLiveTurn 上屏 + 对面按人设回复 + 行动日志） */}
        {peerCompose?.kind === 'redpacket' ? (
          <PeekWxRedPacketCompose
            ctx={ctx}
            peerName={peerCompose.s.name}
            peerAvatar={<WxAvatar src={peerCompose.s.avatar} alt={peerCompose.s.name} size={54} />}
            onBack={() => setPeerCompose(null)}
            onSent={(turn) => {
              setPeerCompose(null);
              sendLiveTurn(turn);
            }}
          />
        ) : null}
        {peerCompose?.kind === 'transfer' ? (
          <PeekWxTransferCompose
            ctx={ctx}
            peerName={peerCompose.s.name}
            peerAvatar={<WxAvatar src={peerCompose.s.avatar} alt={peerCompose.s.name} size={54} />}
            onBack={() => setPeerCompose(null)}
            onSent={(turn) => {
              setPeerCompose(null);
              sendLiveTurn(turn);
            }}
          />
        ) : null}
        {peerCompose?.kind === 'family' ? (
          <PeekWxFamilyGive
            ctx={ctx}
            peerName={peerCompose.s.name}
            peerAvatar={<WxAvatar src={peerCompose.s.avatar} alt={peerCompose.s.name} size={54} />}
            onBack={() => setPeerCompose(null)}
            onSent={(turn) => {
              setPeerCompose(null);
              sendLiveTurn(turn);
            }}
          />
        ) : null}
        {/* v4.9.87 亲友会话「通话」：替 TA 拨给这位亲友（PeekCallScreen 全屏覆盖层） */}
        {callPeer && (
          <PeekCallScreen
            ctx={ctx}
            peer={callPeer}
            onEnd={() => showToast('这通电话不会留在 TA 的通话记录里，放心')}
            onClose={() => setCallPeer(null)}
          />
        )}
      </div>
    );
  }

  // ---------------- 子页路由（服务/收藏/看一看/微信设置/主题/空状态——wx-extra + wx-pay 承载，整页切换） ----------------
  if (sub) {
    const onSubBack = () => setSub(null);
    /* v4.9.91 主题作用域：contents 包装器只挂 data 属性，globals.css 的
     * [data-liquid-theme]/[data-rt-theme] 批量接管子页灰底与白色卡 */
    const ThemedSub = (node: ReactNode) => (
      <div
        data-liquid-theme={themeLiquid ? 'true' : 'false'}
        data-rt-theme={themeRetro ? 'true' : 'false'}
        className="contents"
      >
        {node}
      </div>
    );
    switch (sub.kind) {
      case 'wallet':
        return ThemedSub(<PeekWxWalletPage ctx={ctx} onBack={onSubBack} />);
      case 'favorites':
        return ThemedSub(<PeekWxFavoritesPage ctx={ctx} onBack={onSubBack} />);
      case 'wxSettings':
        return ThemedSub(<PeekWxSettingsPage ctx={ctx} onBack={onSubBack} />);
      case 'look':
        return ThemedSub(<PeekWxLookPage ctx={ctx} onBack={onSubBack} />);
      case 'theme':
        /* v4.9.87 气泡主题页：点选 → savePeekWxStyle（styleCfg 依赖 sub，返回聊天页立即生效） */
        return ThemedSub(<PeekWxThemePage ctx={ctx} onBack={onSubBack} />);
      case 'empty':
        return ThemedSub(<PeekWxEmptyPage title={sub.title} desc={sub.desc} icon={sub.icon} onBack={onSubBack} />);
    }
  }

  // ---------------- 朋友圈页（视觉对齐机主 moments.tsx：300px 封面 + 头像探出下沿 + 悬浮导航 + 右上相机） ----------------
  if (momentsOpen) {
    return (
      <div
        data-liquid-theme={themeLiquid ? 'true' : 'false'}
        data-rt-theme={themeRetro ? 'true' : 'false'}
        className="relative flex h-full w-full flex-col overflow-hidden bg-white text-black dark:bg-[#111111] dark:text-white"
      >
        {/* 滚动容器：封面随内容滚动（同机主朋友圈） */}
        <div
          className="no-scrollbar min-h-0 flex-1 overflow-y-auto"
          data-testid="peek-wx-moments-list"
          onScroll={(e) => setMomentsScrolled(e.currentTarget.scrollTop > 230)}
        >
          {/* 封面区：300px + 底部渐晕 + 昵称头像探出封面下沿 */}
          <div className="relative h-[300px]">
            {ctx.wall?.src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={ctx.wall.src} alt="TA 的朋友圈封面" className="absolute inset-0 h-full w-full object-cover" />
            ) : (
              <div
                className="absolute inset-0"
                style={{ background: 'linear-gradient(160deg,#f3c9a5 0%,#e8977c 50%,#c96f66 100%)' }}
              />
            )}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/30 to-transparent" aria-hidden="true" />
            <div className="absolute -bottom-[30px] right-4 flex items-end gap-3">
              <span className="pb-2 text-[17px] font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.5)]">{charName}</span>
              <span className="block rounded-[8px] shadow-lg ring-[2.5px] ring-white dark:ring-[#111111]">
                <WxAvatar src={taAvatar} alt={charName} size={68} />
              </span>
            </div>
          </div>
          {/* 动态列表（同款 #576B95 蓝名字 + 点赞评论灰盒）；
              v4.9.96 机主令「朋友圈也要生成5-10个陌生动态」：大部分是好友/陌生网友发的
              （头像按名字分池、蓝名显示），TA 自己发的（author 空）才用 TA 头像昵称 */}
          {pack.moments.length === 0 ? (
            <div className="flex flex-col items-center pt-[88px] text-black/35 dark:text-white/35">
              <Camera className="h-9 w-9" strokeWidth={1.2} aria-hidden="true" />
              <p className="mt-3 text-[14px]">TA 的朋友圈还是空的</p>
              <p className="mt-1 text-[12.5px]">点右上角图标让 TA 发几条</p>
            </div>
          ) : (
            <div className="pt-[40px]">
              {pack.moments.map((m, i) => {
                const isTaPost = !m.author || m.author === charName;
                return (
                <article key={i} data-testid="peek-moment-item" className="flex gap-3 border-b border-black/[0.06] px-4 py-3 dark:border-white/[0.08]">
                  {isTaPost ? (
                    <WxAvatar src={taAvatar} alt={charName} size={44} />
                  ) : (
                    <PeekAvatar name={m.author!} size={44} shape="square" rounded="rounded-[5px]" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-medium leading-snug text-[#576B95] dark:text-[#8FA5C9]">{isTaPost ? charName : m.author}</p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-[1.5]">{m.text}</p>
                    {(m.likes.length > 0 || m.comments.length > 0) && (
                      <div className="relative mt-2">
                        <span className="absolute -top-[4px] left-[12px] h-2 w-2 rotate-45 rounded-[1px] bg-[#F7F7F7] dark:bg-[#242424]" aria-hidden="true" />
                        <div className="relative rounded-[4px] bg-[#F7F7F7] px-2 py-1.5 text-[13px] dark:bg-[#242424]">
                          {m.likes.length > 0 && (
                            <div className="flex items-center gap-1.5 text-[#576B95] dark:text-[#8FA5C9]">
                              <Heart className="h-3.5 w-3.5 shrink-0 fill-[#576B95] dark:fill-[#8FA5C9]" strokeWidth={0} aria-hidden="true" />
                              <span className="min-w-0 truncate">{m.likes.join('、')}</span>
                            </div>
                          )}
                          {m.likes.length > 0 && m.comments.length > 0 && (
                            <span className="my-1.5 block h-px bg-black/[0.06] dark:bg-white/[0.08]" aria-hidden="true" />
                          )}
                          {m.comments.map((c, ci) => (
                            <div key={ci}>
                              <span className="text-[#576B95] dark:text-[#8FA5C9]">{c.name}</span>
                              <span className="text-black/85 dark:text-white/85">：{c.text}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="mt-1.5 flex items-center justify-between">
                      <span className="text-[12.5px] text-black/35 dark:text-white/35">{m.when}</span>
                      <button
                        type="button"
                        aria-label="赞与评论"
                        onClick={() => showToast('只能看 TA 的朋友圈，赞不了')}
                        className="flex items-center gap-[3px] rounded-[4px] bg-[#F2F2F2] px-2.5 py-1 active:bg-black/10 dark:bg-[#2A2A2A] dark:active:bg-white/10"
                      >
                        <span className="h-[4px] w-[4px] rounded-full bg-[#576B95] dark:bg-[#8FA5C9]" />
                        <span className="h-[4px] w-[4px] rounded-full bg-[#576B95] dark:bg-[#8FA5C9]" />
                      </button>
                    </div>
                  </div>
                </article>
                );
              })}
            </div>
          )}
        </div>
        {/* 悬浮导航（对齐机主：封面之上透明白字，滚过封面后白底黑字 + 标题；右上相机） */}
        <div
          className={`absolute inset-x-0 top-0 z-10 pt-[54px] transition-colors duration-200 ${
            momentsScrolled
              ? 'bg-white/95 shadow-[0_0.5px_0_rgba(0,0,0,0.1)] backdrop-blur dark:bg-[#111111]/95 dark:shadow-[0_0.5px_0_rgba(255,255,255,0.12)]'
              : ''
          }`}
        >
          <div className="relative flex h-11 items-center justify-between px-3">
            <button
              type="button"
              aria-label="返回发现页"
              onClick={() => setMomentsOpen(false)}
              className={`rounded-full p-1 transition-colors active:bg-black/10 dark:active:bg-white/10 ${
                momentsScrolled ? 'text-black/75 dark:text-white/75' : 'text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.5)]'
              }`}
            >
              <ChevronLeft className="h-7 w-7" strokeWidth={2} />
            </button>
            <span className={`text-[17px] font-medium ${momentsScrolled ? '' : 'hidden'}`}>朋友圈</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="拍照发朋友圈"
                data-testid="peek-wx-moments-camera"
                onClick={() => showToast('发不了TA的朋友圈')}
                className={`rounded-full p-1 transition-colors active:bg-black/10 dark:active:bg-white/10 ${
                  momentsScrolled ? 'text-black/75 dark:text-white/75' : 'text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.5)]'
                }`}
              >
                <Camera className="h-[22px] w-[22px]" strokeWidth={1.9} />
              </button>
              <button
                type="button"
                aria-label="换一批朋友圈"
                disabled={busy}
                onClick={() => ctx.onRefresh('moments')}
                className={`flex h-8 items-center justify-center rounded-full px-2.5 transition active:scale-95 disabled:opacity-40 ${
                  momentsScrolled
                    ? 'bg-black/[0.06] text-black/60 dark:bg-white/[0.08] dark:text-white/60'
                    : 'bg-black/35 text-white backdrop-blur'
                }`}
              >
                <RefreshCw className={`h-[15px] w-[15px] ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
              </button>
            </div>
          </div>
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  // ---------------- 主界面（四 tab） ----------------
  const renderSessionRow = (s: WxSession) => (
    <button
      key={s.key}
      type="button"
      data-testid={`peek-wx-chat-${s.key}`}
      onClick={() => openSession(s)}
      className={`wx-session-row flex w-full select-none items-center gap-3 border-b border-black/5 px-4 py-2.5 text-left transition active:bg-black/5 dark:border-white/10 dark:active:bg-white/5 ${
        s.pinned ? 'bg-[#ECECEC] dark:bg-white/[0.06]' : ''
      }`}
    >
      <WxAvatar src={s.avatar} alt={s.name} size={44} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[16px]">{s.name}</span>
          {s.time > 0 && (
            <span className="shrink-0 text-[12px] text-black/35 dark:text-white/35">{listTimeOf(s.time)}</span>
          )}
        </div>
        <p className="mt-0.5 truncate text-[13px] text-black/40 dark:text-white/40">{s.preview || '开始聊天吧'}</p>
      </div>
    </button>
  );

  return (
    <div
      data-liquid-theme={themeLiquid ? 'true' : 'false'}
      data-rt-theme={themeRetro ? 'true' : 'false'}
      className={`relative flex h-full w-full flex-col text-black dark:text-white ${
        themeRetro ? 'rt-chat-bg' : themeLiquid ? 'lg-root' : 'bg-[#EDEDED] dark:bg-[#111111]'
      }`}
    >
      {/* 顶栏（同款 wx-nav；pt-54 顶垫——页面底色铺到物理屏顶，全局状态栏浮在上方；
          古早 = rt-bar 银灰拟物导航，与机主同款） */}
      <div className={`wx-nav shrink-0 pt-[54px] ${themeRetro ? 'rt-bar' : ''}`}>
        <div className="flex h-11 items-center px-4">
          <button
            type="button"
            aria-label="返回主屏幕"
            onClick={backOut}
            className="-ml-1.5 p-1 text-black/75 transition active:opacity-50 dark:text-white/75"
          >
            <ChevronLeft className="h-[23px] w-[23px]" strokeWidth={2.2} />
          </button>
          <div className="text-[17px] font-medium">{WX_TITLES[tab]}</div>
          <div className="flex flex-1 items-center justify-end gap-4">
            <button
              type="button"
              aria-label="换一批内容"
              disabled={busy}
              onClick={() => ctx.onRefresh(refreshSection)}
              className="flex h-8 items-center justify-center rounded-full bg-black/[0.06] px-2.5 text-black/60 transition active:scale-95 disabled:opacity-40 dark:bg-white/[0.08] dark:text-white/60"
            >
              <RefreshCw className={`h-[15px] w-[15px] ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
            </button>
            {tab === 'chats' && <Search className="h-[21px] w-[21px] text-black/75 dark:text-white/75" strokeWidth={1.9} aria-hidden="true" />}
            {(tab === 'chats' || tab === 'contacts') && (
              <Plus className="h-[22px] w-[22px] text-black/75 dark:text-white/75" strokeWidth={1.9} aria-hidden="true" />
            )}
          </div>
        </div>
      </div>

      {/* 内容区 */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'chats' && (
          <div className="min-h-full bg-white dark:bg-[#1A1A1A]">
            {sessions.map(renderSessionRow)}
          </div>
        )}

        {tab === 'contacts' && (
          <div className="min-h-full bg-white pb-6 dark:bg-[#1A1A1A]">
            <div className="flex flex-col">
              {[
                { label: '新的朋友', icon: <UserPlus className="h-[19px] w-[19px] text-white" strokeWidth={2.2} />, bg: '#F5A623' },
                { label: '群聊', icon: <Users className="h-[19px] w-[19px] text-white" strokeWidth={2.2} />, bg: '#07C160' },
                { label: '标签', icon: <Heart className="h-[19px] w-[19px] fill-white text-white" />, bg: '#4D9CF8' },
              ].map((r) => (
                <div key={r.label} className="wx-menu-row relative flex w-full items-center gap-3 px-4 py-[11px] text-left">
                  <WxTileIcon bg={r.bg}>{r.icon}</WxTileIcon>
                  <span className="min-w-0 flex-1 truncate text-[16px]">{r.label}</span>
                  <ChevronRight className="h-[18px] text-black/25 dark:text-white/25" strokeWidth={2} aria-hidden="true" />
                </div>
              ))}
            </div>
            <div className="mt-2 bg-white dark:bg-[#1A1A1A]">
              {sessions.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => openSession(s)}
                  className="wx-menu-row relative flex w-full items-center gap-3 px-4 py-[11px] text-left transition active:bg-black/[0.04] dark:active:bg-white/[0.06]"
                >
                  <WxAvatar src={s.avatar} alt={s.name} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px]">{s.name}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {tab === 'discover' && (
          <div className="flex flex-col gap-2 pb-6">
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              <WxMenuRow
                first
                label="朋友圈"
                testId="peek-wx-moments-entry"
                badge={pack.moments.length}
                icon={<WxIcMoments small />}
                onClick={() => setMomentsOpen(true)}
              />
              <WxMenuRow
                label="视频号"
                icon={<WxIcChannels />}
                onClick={() =>
                  setSub({
                    kind: 'empty',
                    title: '视频号',
                    desc: 'TA 刷的视频号还藏着——等 TA 愿意给你看的那天',
                    icon: <Video className="h-9 w-9" strokeWidth={1.5} />,
                  })
                }
              />
            </div>
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              <WxMenuRow
                first
                label="扫一扫"
                icon={<WxIcScan />}
                onClick={() =>
                  setSub({
                    kind: 'empty',
                    title: '扫一扫',
                    desc: '扫不出来，TA 把二维码捂住了',
                    icon: <ScanLine className="h-9 w-9" strokeWidth={1.5} />,
                  })
                }
              />
              <WxMenuRow label="听一听" icon={<WxIcListen />} onClick={() => showToast('去音乐 App 看 TA 在听什么歌吧')} />
            </div>
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              <WxMenuRow first label="看一看" icon={<WxIcStories />} onClick={() => setSub({ kind: 'look' })} />
              <WxMenuRow
                label="搜一搜"
                icon={<WxIcSearch />}
                onClick={() =>
                  setSub({
                    kind: 'empty',
                    title: '搜一搜',
                    desc: 'TA 藏得太深，搜不到',
                    icon: <Search className="h-9 w-9" strokeWidth={1.5} />,
                  })
                }
              />
            </div>
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              {/* v4.9.91 机主令「战绩删除」：游戏入口（战绩 App）退役 */}
              {/* v4.9.87 微信气泡主题入口：TA 手机微信的装扮（六款主题，只在TA手机上生效） */}
              <WxMenuRow first label="主题" icon={<WxIcTheme />} onClick={() => setSub({ kind: 'theme' })} />
            </div>
          </div>
        )}

        {tab === 'me' && (
          <div className="flex flex-col gap-2 pb-6">
            {/* 名片 */}
            <div className="bg-white dark:bg-[#1A1A1A]">
              <div className="flex items-center gap-4 px-4 py-5">
                <WxAvatar src={taAvatar} alt={charName} size={60} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[20px] font-medium">{charName}</p>
                  <p className="mt-1 truncate text-[13px] text-black/40 dark:text-white/40">微信号：ta_wx_{contact.id.slice(0, 8)}</p>
                </div>
                <ChevronRight className="h-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} aria-hidden="true" />
              </div>
            </div>
            {/* 服务（机主微信同款：服务入口 → 钱包页栈） */}
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              <WxMenuRow
                first
                label="服务"
                testId="peek-wx-services-entry"
                icon={<WxIcServices />}
                onClick={() => setSub({ kind: 'wallet' })}
              />
            </div>
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              <WxMenuRow
                first
                label="收藏"
                testId="peek-wx-favorites-entry"
                icon={<WxIcFavorites />}
                onClick={() => setSub({ kind: 'favorites' })}
              />
              <WxMenuRow label="朋友圈" icon={<WxIcMoments small />} onClick={() => setMomentsOpen(true)} />
              <WxMenuRow label="相册" icon={<WxIcWorks />} onClick={() => ctx.onOpenApp?.('photos')} />
              <WxMenuRow
                label="表情"
                icon={<WxIcSticker />}
                onClick={() =>
                  setSub({
                    kind: 'empty',
                    title: '表情',
                    desc: 'TA 的表情包太多，就不给你看了',
                    icon: <Smile className="h-9 w-9" strokeWidth={1.5} />,
                  })
                }
              />
            </div>
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              <WxMenuRow
                first
                label="设置"
                testId="peek-wx-settings-entry"
                icon={<WxIcSettings />}
                onClick={() => setSub({ kind: 'wxSettings' })}
              />
            </div>
            {/* v4.9.89 机主令「'我'界面…提示删除」 */}
          </div>
        )}
      </div>

      {/* 底部 tab 栏（同款 wx-tabbar；v4.9.91 主题联动：液态 = lg-tabbar 悬浮胶囊（机主同款
          absolute inset-x-3 bottom-12px），古早 = rt-tabbar 银灰拟物，默认照旧） */}
      <div
        className={
          themeLiquid
            ? 'wx-tabbar lg-tabbar absolute inset-x-3 bottom-[12px] z-30'
            : themeRetro
              ? 'wx-tabbar rt-tabbar shrink-0 pb-[16px]'
              : 'wx-tabbar shrink-0 border-t border-black/10 bg-[#F7F7F7] pb-[16px] dark:border-white/10 dark:bg-[#1A1A1A]'
        }
      >
        <div className={`flex items-stretch ${themeLiquid ? 'h-[54px] px-1' : themeRetro ? 'h-[48px]' : 'h-[46px]'}`}>
          {([
            { id: 'chats', label: '微信', icon: <MessageCircle className="h-[22px] w-[22px]" strokeWidth={1.8} />, fill: true },
            { id: 'contacts', label: '通讯录', icon: <Users className="h-[22px] w-[22px]" strokeWidth={1.8} />, fill: false },
            { id: 'discover', label: '发现', icon: <WxTabCompassIcon className="h-[22px] w-[22px]" strokeWidth={1.8} />, fill: false },
            { id: 'me', label: '我', icon: <User className="h-[22px] w-[22px]" strokeWidth={1.8} />, fill: true },
          ] as const).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                data-testid={`peek-wx-tab-${t.id}`}
                aria-label={t.label}
                aria-current={active}
                onClick={() => setTab(t.id)}
                className={`flex flex-1 flex-col items-center justify-center gap-0.5 transition-colors ${
                  active ? 'text-[#07C160]' : 'text-black/55 dark:text-white/55'
                }`}
              >
                <span className={`relative [&>svg]:transition-colors ${active && t.fill ? '[&>svg]:fill-current' : ''}`}>{t.icon}</span>
                <span className="text-[10px]">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 信息（与机主信息 App 同款：会话行 + 信息/联系人双胶囊底栏 + 短信气泡页）
// ============================================================================

export function PeekSmsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, ownerName, ownerAvatar } = ctx;
  const [tab, setTab] = useState<'chats' | 'contacts'>('chats');
  const [openThread, setOpenThread] = useState<PeekSms | null>(null);
  /** v4.9.81 机主令「哪里都能点开」：联系人 tab 行点击 → 联系人详情独立页（与联系人 App 共用） */
  const [contactDetail, setContactDetail] = useState<PeekContactDetailData | null>(null);
  const busy = ctx.busySection === 'sms';

  // ---------------- 联系人详情独立页 ----------------
  if (contactDetail) {
    return <PeekContactDetailPage ctx={ctx} data={contactDetail} onBack={() => setContactDetail(null)} msgScene="sms" />;
  }

  if (openThread) {
    // v4.9.84 机主令「信息 APP 也可以给别人发消息」：真人发件人（非服务号）的短信可以回——
    // 替 TA 回、或自报身份，对面按人设回短信；服务号（银行/快递/验证码）保持只能看
    const isPerson = !PEEK_SERVICE_RE.test(openThread.from);
    /* v4.9.94 机主令「官方的生成一到三个，普通联系人10-20」：短信自带完整来回
     * （官方/服务号 1~3 条；真人 10~20 条）——真人会话把整段记录带进聊天页，
     * 服务号把每条短信按时间顺序气泡铺开。旧缓存没有 lines 时保持单条预览不炸。 */
    const threadLines = openThread.lines ?? [{ me: false, text: openThread.text }];
    if (isPerson) {
      const wx = pack.wxChats.find((c) => c.peer === openThread.from);
      return (
        <PeekPeerChatPage
          ctx={ctx}
          peer={{
            name: openThread.from,
            relation: wx ? `TA 的${wx.relation}` : 'TA 的联系人',
            lines: (wx?.lines ?? []).slice(-6).map((ln) => `${ln.me ? `${ctx.charName}：「${ln.text}」` : `${openThread.from}：「${ln.text}」`}`),
          }}
          initialLines={threadLines}
          initialTime={openThread.when || undefined}
          scene="sms"
          photos={pack.album.map((p) => ({ title: p.title, desc: p.desc }))}
          onBack={() => setOpenThread(null)}
        />
      );
    }
    return (
      <IOSScreen>
        <IOSNavBar
          inline
          title={openThread.from}
          left={<BackToHome className="static!" onClick={() => setOpenThread(null)} />}
        />
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-label="短信内容">
          <p className="mb-3 text-center text-[11px] text-muted-foreground">{openThread.when || '最近'}</p>
          {threadLines.map((ln, i) => (
            <div key={i} className={`mb-2 flex ${ln.me ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[78%] whitespace-pre-wrap break-words rounded-[18px] px-3.5 py-2 text-[15px] leading-relaxed ${
                  ln.me
                    ? 'rounded-br-[5px] bg-[#007AFF] text-white'
                    : 'rounded-bl-[5px] bg-muted text-foreground'
                }`}
              >
                {ln.text}
              </div>
            </div>
          ))}
        </div>
      </IOSScreen>
    );
  }

  return (
    <IOSScreen className="relative">
      <IOSNavBar
        inline
        className="shrink-0"
        title="信息"
        left={<BackToHome className="static!" onClick={ctx.onBack} />}
        right={
          <GlassButton
            aria-label="换一批短信"
            disabled={busy}
            onClick={() => ctx.onRefresh('sms')}
            className="flex h-9 w-9 items-center justify-center rounded-full"
          >
            <RefreshCw className={`h-5 w-5 ${busy ? 'animate-spin' : ''}`} strokeWidth={1.9} />
          </GlassButton>
        }
      />
      {tab === 'chats' ? (
        <div role="tabpanel" aria-label="信息" className="sms-session-list no-scrollbar min-h-0 flex-1 overflow-y-auto">
          {pack.sms.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-10 pt-24 text-center">
              <div className="flex h-20 w-20 items-center justify-center rounded-[22px] bg-black/5 dark:bg-white/10">
                <MessageCircle className="h-9 w-9 text-muted-foreground/60" aria-hidden="true" />
              </div>
              <p className="text-[15px] font-semibold text-foreground">暂无短信</p>
              <p className="text-[12px] text-muted-foreground">点右上角刷新按钮给 TA 生成一批</p>
            </div>
          ) : (
            pack.sms.map((s, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setOpenThread(s)}
                className="sms-session-row relative flex w-full select-none items-center gap-3 px-4 py-2.5 text-left transition-colors active:bg-black/[0.06] dark:active:bg-white/[0.08]"
              >
                <PeekAvatar name={s.from} size={52} className="shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[15px] font-semibold text-foreground">{s.from}</span>
                    <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{s.when || ''}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[13px] leading-snug text-muted-foreground">{s.text}</p>
                </div>
                {i < pack.sms.length - 1 && (
                  <span aria-hidden="true" className="absolute bottom-0 left-[76px] right-0 h-px bg-border/50" />
                )}
              </button>
            ))
          )}
        </div>
      ) : (
        <div role="tabpanel" aria-label="联系人" className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-3">
          <div className="flex h-[36px] items-center gap-1.5 rounded-[11px] bg-white/60 px-3 ring-1 ring-white/70 backdrop-blur-xl dark:bg-white/[0.08] dark:ring-white/[0.1]">
            <Search className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span className="text-[15px] text-muted-foreground">搜索</span>
          </div>
          <div className="mt-3 flex flex-col gap-2">
            {/* 机主——TA 最重要的联系人 */}
            <button
              type="button"
              aria-label={`查看${ownerName || '机主'}的资料`}
              onClick={() =>
                setContactDetail({
                  name: ownerName || '机主',
                  displayName: pack.remark || ownerName || '机主',
                  relation: 'TA 的对象',
                  remark: pack.remark || '（还没设置）',
                  peerRemark: pack.remark || '（还没设置）',
                  calls: [],
                  lines: [],
                  avatar: ownerAvatar,
                  isOwner: true,
                })
              }
              className={`relative flex w-full items-center gap-3 overflow-hidden rounded-[22px] p-3.5 text-left transition active:scale-[0.98] ${GLASS}`}
            >
              {ownerAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ownerAvatar} alt="" className="h-[52px] w-[52px] shrink-0 rounded-full object-cover" />
              ) : (
                <DefaultAvatar size={52} className="shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-foreground">{pack.remark || ownerName || '机主'}</p>
                <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{ownerName || '机主'}</p>
              </div>
            </button>
            {pack.wxChats.map((c, i) => (
              <button
                key={i}
                type="button"
                aria-label={`查看${c.peer}的资料`}
                onClick={() =>
                  setContactDetail({
                    name: c.peer,
                    displayName: c.remark || c.peer,
                    relation: c.relation,
                    peerRemark: c.remark,
                    calls: pack.calls.filter((x) => x.name === c.peer),
                    lines: c.lines.slice(0, 4),
                  })
                }
                className={`flex w-full items-center gap-3 rounded-[22px] p-3.5 text-left transition active:scale-[0.98] ${GLASS_SOFT}`}
              >
                <PeekAvatar name={c.peer} size={44} className="shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14.5px] font-medium text-foreground">{c.remark || c.peer}</p>
                </div>
                <MessageCircle className="h-4 w-4 shrink-0 text-muted-foreground/50" strokeWidth={2.2} aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}
      {/* 底部双胶囊 tab（同款 #007AFF 滑块） */}
      <nav className="sms-tabbar z-20 shrink-0 bg-white/60 pb-[30px] pt-2.5 backdrop-blur-2xl dark:bg-white/[0.06]">
        <div
          role="tablist"
          aria-label="信息分组"
          className="mx-auto flex w-[220px] rounded-full bg-white/60 p-[2px] shadow-sm ring-1 ring-white/70 backdrop-blur-xl dark:bg-white/[0.08] dark:ring-white/[0.1]"
        >
          {([['chats', '信息'], ['contacts', '联系人']] as const).map(([key, label]) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(key)}
                className="relative flex-1 rounded-full py-[7px] text-[13px] font-medium transition-colors"
              >
                {active && (
                  <motion.span
                    layoutId="peek-sms-tab-thumb"
                    className="absolute inset-0 rounded-full bg-[#007AFF] shadow-sm"
                    transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                  />
                )}
                <span className={`relative z-10 ${active ? 'text-white' : 'text-muted-foreground'}`}>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </IOSScreen>
  );
}

// ============================================================================
// 电话（与机主电话 App 同款：五 tab 底栏 + 最近通话列表 + 拨号键盘 + 语音留言）
// ============================================================================

type PeekPhoneTab = 'favorites' | 'recents' | 'contacts' | 'keypad' | 'voicemail';
const PHONE_TAB_META: { key: PeekPhoneTab; label: string }[] = [
  { key: 'favorites', label: '个人收藏' },
  { key: 'recents', label: '最近通话' },
  { key: 'contacts', label: '通讯录' },
  { key: 'keypad', label: '拨号键盘' },
  { key: 'voicemail', label: '语音留言' },
];
const DIAL_KEYS: [string, string][] = [
  ['1', ''], ['2', 'ABC'], ['3', 'DEF'],
  ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'],
  ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'],
  ['*', ''], ['0', '+'], ['#', ''],
];

/** v4.9.100 语音留言行（头像 + 名字/时间 + 留言文字 + 点喇叭念出来）
 *  机主令「语音留言都要统一」：数据与最近通话同批（calls 段 kind=miss 的 note 字段） */
function VoicemailRow({ call, ownerName, ownerAvatar }: { call: PeekCall; ownerName: string | null; ownerAvatar: string | null }) {
  const [playing, setPlaying] = useState(false);
  useEffect(
    () => () => {
      try {
        window.speechSynthesis?.cancel();
      } catch { /* 无语音引擎 */ }
    },
    [],
  );
  const toggle = () => {
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      if (playing) {
        synth.cancel();
        setPlaying(false);
        return;
      }
      synth.cancel();
      const u = new SpeechSynthesisUtterance((call.note ?? '').trim());
      u.lang = 'zh-CN';
      u.onend = () => setPlaying(false);
      u.onerror = () => setPlaying(false);
      synth.speak(u);
      setPlaying(true);
    } catch { /* 无语音引擎：不出声 */ }
  };
  return (
    <li className="border-b border-border/40 last:border-b-0">
      <div className="flex w-full items-start gap-3 px-3.5 py-3">
        {call.name === (ownerName || '机主') && ownerAvatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={ownerAvatar} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
        ) : (
          <PeekAvatar name={call.name} size={44} className="shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-[15.5px] font-semibold text-[#FF3B30] dark:text-[#FF453A]">{call.name}</span>
            <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">{call.when}</span>
          </div>
          <p className="mt-1 break-words text-[13.5px] leading-relaxed text-foreground/85">{call.note}</p>
        </div>
        <button
          type="button"
          aria-label={playing ? '停止播放留言' : '播放留言'}
          onClick={toggle}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0A84FF]/10 text-[#0A84FF] transition active:scale-90"
          data-testid="peek-voicemail-play"
        >
          {playing ? <Square className="h-4 w-4 fill-current" aria-hidden="true" /> : <Volume2 className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />}
        </button>
      </div>
    </li>
  );
}

export function PeekCallsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, ownerName, ownerAvatar } = ctx;
  const [tab, setTab] = useState<PeekPhoneTab>('recents');
  const [seg, setSeg] = useState<'all' | 'miss'>('all');
  const [query, setQuery] = useState('');
  const [dial, setDial] = useState('');
  /** v4.9.81 机主令「哪里都能点开」：最近通话行点击 → 该联系人通话独立页 */
  const [openCallName, setOpenCallName] = useState<string | null>(null);
  /** v4.9.84：通讯录/个人收藏行点击 → 与机主同款的联系人详情页 */
  const [contactDetail, setContactDetail] = useState<PeekContactDetailData | null>(null);
  /** v4.9.84：真拨出去（替 TA 打给对面） */
  const [callPeer, setCallPeer] = useState<PeekPeer | null>(null);
  /** 通话详情页里正在展开内容的那一通（同一名下可能多条通话） */
  const [activeCallIdx, setActiveCallIdx] = useState(0);
  const [toastMsg, showToast] = usePeekToast();
  const busy = ctx.busySection === 'calls';
  /* v4.9.100 机主令「我的通话记录不要生成，要根据真实的来」：把机主与 TA 在真电话里
   * 打过的真实通话（机主手机 call-logs）镜像进 TA 的手机——方向对调（机主的呼出 = TA 的呼入），
   * 真实时长与真实通话转写一并带入；生成出来的「与机主的通话」一律退役，只留真实这批。
   * 同时读机主的 voicemails（kind='call' = 整通电话的真实转写）：真实通话详情直接放真转写。 */
  const [realCalls, setRealCalls] = useState<PeekCall[]>([]);
  /** 真实通话挂的真转写（key = `${when-ts}`；详情页展示用） */
  const [realScripts, setRealScripts] = useState<Record<number, string>>({});
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const logs = (await localDB.getAll('call-logs')) as CallLogRecord[];
        const mine = logs
          .filter((l) => l.contactId === ctx.contact.id)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 10);
        let scripts: Record<number, string> = {};
        try {
          const vms = (await localDB.getAll('voicemails')) as VoicemailRecord[];
          scripts = Object.fromEntries(
            vms
              .filter((v) => v.contactId === ctx.contact.id && v.kind === 'call' && (v.text ?? '').trim())
              .map((v) => [v.createdAt, v.text]),
          );
        } catch { /* 转写读不到不影响列表 */ }
        if (!alive) return;
        setRealCalls(
          mine.map((l) => {
            const d = new Date(l.createdAt);
            const pad = (n: number) => String(n).padStart(2, '0');
            const now = new Date();
            const day =
              d.toDateString() === now.toDateString()
                ? `${pad(d.getHours())}:${pad(d.getMinutes())}`
                : d.toDateString() === new Date(now.getTime() - 86_400_000).toDateString()
                  ? `昨天 ${pad(d.getHours())}:${pad(d.getMinutes())}`
                  : `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
            /* 方向镜像：机主 out（打给TA）= TA 手机里的 呼入；in（TA打来被接）= 呼出；
             * missed（TA打来机主没接）= 呼出未接通（红色提示由 UI 按 durSec=0 呈现） */
            const kind: PeekCall['kind'] = l.direction === 'out' ? 'in' : 'out';
            return {
              name: ownerName || '机主',
              kind,
              when: day,
              real: true,
              durSec: Math.max(0, Math.round(l.duration || 0)),
            };
          }),
        );
        setRealScripts(scripts);
      } catch { /* IndexedDB 读不到不影响生成列表 */ }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.contact.id, ownerName]);

  /* 全量通话 = 真实通话（新在前） + 生成通话（剔除与机主的——机主的只信真实的） */
  const allCalls = useMemo(
    () => [...realCalls, ...pack.calls.filter((c) => c.name !== (ownerName || '机主'))],
    [realCalls, pack.calls, ownerName],
  );

  const logs = useMemo(() => {
    const q = query.trim();
    return allCalls
      .filter((c) => (seg === 'all' ? true : c.kind === 'miss' || (c.real === true && (c.durSec ?? 1) === 0)))
      .filter((c) => (q ? c.name.includes(q) : true));
  }, [allCalls, query, seg]);

  // ---------------- v4.9.84：联系人详情（与联系人 App 共用同款页） ----------------
  if (contactDetail) {
    return <PeekContactDetailPage ctx={ctx} data={contactDetail} onBack={() => setContactDetail(null)} />;
  }

  /** 某位亲友的详情数据（通讯录/收藏行点击用；v4.9.100 与最近通话同一口径——含真实通话） */
  const openPeerDetail = (name: string, relation: string, remark?: string) => {
    setContactDetail({
      name,
      relation,
      displayName: remark || name,
      peerRemark: remark,
      calls: allCalls.filter((c) => c.name === name),
      lines: (pack.wxChats.find((c) => c.peer === name)?.lines ?? []).slice(0, 4),
    });
  };

  const dirIcon = (kind: 'miss' | 'in' | 'out') => {
    if (kind === 'out') return <ArrowUpRight className="h-[13px] w-[13px] text-muted-foreground" strokeWidth={2.4} />;
    const color = kind === 'miss' ? 'text-[#FF3B30] dark:text-[#FF453A]' : 'text-[#34C759]';
    return <ArrowDownLeft className={`h-[13px] w-[13px] ${color}`} strokeWidth={2.4} />;
  };
  const dirLabel = (kind: 'miss' | 'in' | 'out') => (kind === 'miss' ? '未接来电' : kind === 'in' ? '呼入' : '呼出');
  /* v4.9.100 真实通话的行文案：真实呼出且时长 0 = TA 打给你没接通；接通过的带真实时长 */
  const realDirLabel = (c: PeekCall) =>
    c.real && c.kind === 'out' && (c.durSec ?? 1) === 0 ? '呼出 · 未接通' : dirLabel(c.kind);
  const realDirRed = (c: PeekCall) => c.kind === 'miss' || (c.real === true && c.kind === 'out' && (c.durSec ?? 1) === 0);
  const fmtDur = (s: number) => (s > 0 ? (s >= 60 ? `${Math.floor(s / 60)}分${s % 60}秒` : `${s}秒`) : '');

  // ---------------- 通话详情独立页（同一名下多条通话列表 + 头部头像关系行 +
  //     v4.9.84 通话内容（AI 按人设还原这通电话聊了什么）+ 真拨号入口） ----------------
  if (openCallName) {
    const isOwner = openCallName === (ownerName || '机主');
    const rel = pack.wxChats.find((c) => c.peer === openCallName)?.relation;
    const list = allCalls.filter((c) => c.name === openCallName);
    const activeCall = list[Math.min(activeCallIdx, Math.max(0, list.length - 1))] ?? list[0];
    const peerLines = (pack.wxChats.find((c) => c.peer === openCallName)?.lines ?? []).slice(-6)
      .map((ln) => `${ln.me ? `${ctx.charName}：「${ln.text}」` : `${openCallName}：「${ln.text}」`}`);
    const detailPeer: PeekPeer = {
      name: openCallName,
      relation: rel ? `TA 的${rel}` : '通话记录里的联系人',
      lines: peerLines,
    };
    /** v4.9.86 机主令：打给机主 = TA 打给我（机主的手机响起来，接听进电话 App 真和 TA 通话） */
    const dialOwnerAsTa = () => {
      const ok = triggerBlockCall(
        ctx.contact,
        `${ctx.charName}突然想${ownerName || '对象'}了，随手拨了个电话过去，想听听TA的声音、说说最近的事`,
      );
      if (!ok) showToast('现在不太方便拨，稍后再试');
    };
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
        {callPeer && (
          <PeekCallScreen
            ctx={ctx}
            peer={callPeer}
            onEnd={() => showToast('通话记录不会留在 TA 的手机里，放心')}
            onClose={() => setCallPeer(null)}
          />
        )}
        <IOSNavBar
          large={false}
          title={openCallName}
          left={<BackToHome className="static!" onClick={() => setOpenCallName(null)} />}
        />
        <div className="min-h-0 flex-1 overflow-y-auto pb-8">
          {/* 头部头像行 */}
          <div className="flex flex-col items-center gap-2 pb-2 pt-5">
            {isOwner && ownerAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={ownerAvatar} alt="" className="h-[88px] w-[88px] rounded-full object-cover" />
            ) : (
              <PeekAvatar name={openCallName} size={88} />
            )}
            <p className="text-[24px] font-bold leading-tight">{openCallName}</p>
          </div>
          {/* 该名下通话列表（点哪条展开哪条的通话内容） */}
          <div className="px-4 pt-4">
            <ul className="overflow-hidden rounded-[14px] bg-card">
              {list.map((c, i) => (
                <li key={i}>
                  <button
                    type="button"
                    aria-label={`展开${c.when}的通话内容`}
                    onClick={() => setActiveCallIdx(i)}
                    className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition active:bg-muted/60 ${
                      i === activeCallIdx ? 'bg-muted/50' : ''
                    } ${i > 0 ? 'border-t border-border/50' : ''}`}
                  >
                    {dirIcon(c.kind)}
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[15px] ${realDirRed(c) ? 'text-[#FF3B30] dark:text-[#FF453A]' : 'text-foreground'}`}>{c.real ? realDirLabel(c) : dirLabel(c.kind)}</span>
                      <span className="mt-0.5 block text-[12.5px] text-muted-foreground">
                        TA 的手机 · {c.when}
                        {c.real && (c.durSec ?? 0) > 0 ? ` · 通话 ${fmtDur(c.durSec ?? 0)}` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          {/* v4.9.100 真实通话：这通是真的——机主与 TA 真打过的电话，内容用机主手机里的
              真实通话转写（voicemails kind='call'）就近匹配，不再交给 AI 编；没转写就明说 */}
          {activeCall && activeCall.real ? (
            <div className="px-4 pt-3">
              <div className="overflow-hidden rounded-[16px] bg-card p-4" data-testid="peek-call-transcript-wrap">
                <p className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-[#0A84FF]">
                  <Phone className="h-3.5 w-3.5" strokeWidth={2.1} aria-hidden="true" />
                  你们真实打过的电话
                </p>
                {(() => {
                  const at = tsOfWhen(activeCall.when);
                  const ts = at
                    ? Object.keys(realScripts)
                        .map(Number)
                        .sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0]
                    : undefined;
                  const script = ts !== undefined && Math.abs(ts - at) < 5 * 60_000 ? realScripts[ts] : '';
                  return script ? (
                    <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">{script}</p>
                  ) : (
                    <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">
                      这通电话聊了 {fmtDur(activeCall.durSec ?? 0) || '一会儿'}，具体内容你自己亲耳听过啦。
                    </p>
                  );
                })()}
                <p className="mt-2 text-[12px] text-muted-foreground">记录来自你们真实的通话历史，不是编的。</p>
              </div>
            </div>
          ) : activeCall ? (
            <div className="px-4 pt-3" data-testid="peek-call-transcript-wrap">
              <PeekCallLogCard
                key={`${openCallName}-${activeCall.when}`}
                ctx={ctx}
                peer={detailPeer}
                call={{ kind: activeCall.kind, when: activeCall.when }}
              />
            </div>
          ) : null}
          {/* 真拨号（v4.9.86：机主行也真能打——TA 打给我；其余替 TA 拨给对面） */}
          <div className="px-4">
            <button
              type="button"
              onClick={() => (isOwner ? dialOwnerAsTa() : setCallPeer(detailPeer))}
              data-testid="peek-call-detail-dial"
              className="mx-auto mt-5 flex h-[52px] w-[220px] items-center justify-center gap-2 rounded-full bg-[#34C759] text-[16px] font-semibold text-white shadow-lg transition active:scale-95"
            >
              <Phone className="h-5 w-5 fill-white" aria-hidden="true" />
              {isOwner ? '打给 TA' : `打给 ${openCallName}`}
            </button>
          </div>
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  // v4.9.98 机主报「Each child in a list should have a unique "key" prop」根修：
  // renderCallRow 返回的 <li> 此前无 key（React 侧靠下标隐式定位，控制台告警）——补 rowKey 参数。
  // v4.9.100 机主令「凡凡是我，为什么他的头像不是我的头像」：机主行用机主真实头像；
  // 真实通话行用真实方向文案（呼出 · 未接通 / 呼入 · 通话时长）。
  const renderCallRow = (c: PeekCall, topBorder: boolean, rowKey: string) => (
    <li key={rowKey} className={topBorder ? 'border-t border-border/50' : ''}>
      <button
        type="button"
        aria-label={`查看与${c.name}的通话`}
        data-testid={`peek-call-row-${c.name}`}
        onClick={() => { setActiveCallIdx(0); setOpenCallName(c.name); }}
        className="flex w-full items-center gap-1.5 pl-3.5 pr-2 text-left transition-colors active:bg-muted/60"
      >
        <span className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left">
          {c.name === (ownerName || '机主') && ownerAvatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ownerAvatar} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
          ) : (
            <PeekAvatar name={c.name} size={44} className="shrink-0" />
          )}
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-[16px] font-semibold leading-snug ${realDirRed(c) ? 'text-[#FF3B30] dark:text-[#FF453A]' : 'text-foreground'}`}>
              {c.name}
            </span>
            <span className="mt-0.5 flex items-center gap-1 text-[12.5px] text-muted-foreground">
              {dirIcon(c.kind)}
              <span className="truncate">{c.real ? realDirLabel(c) : dirLabel(c.kind)}{c.real && (c.durSec ?? 0) > 0 ? ` · ${fmtDur(c.durSec ?? 0)}` : ''}</span>
            </span>
          </span>
          <span className="shrink-0 text-[13.5px] tabular-nums text-muted-foreground">{c.when}</span>
        </span>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" aria-hidden="true">
          <Info className="h-[19px] w-[19px] text-[#0A84FF]" strokeWidth={1.8} />
        </span>
      </button>
    </li>
  );

  return (
    <IOSScreen>
      <div className="relative flex h-full w-full flex-col overflow-hidden">
        {callPeer && (
          <PeekCallScreen
            ctx={ctx}
            peer={callPeer}
            onEnd={() => showToast('通话记录不会留在 TA 的手机里，放心')}
            onClose={() => setCallPeer(null)}
          />
        )}
        <IOSNavBar
          large={false}
          title={PHONE_TAB_META.find((t) => t.key === tab)?.label ?? '最近通话'}
          left={<BackToHome className="static!" onClick={ctx.onBack} />}
          right={
            tab === 'recents' ? (
              <button
                type="button"
                aria-label="换一批通话记录"
                disabled={busy}
                onClick={() => ctx.onRefresh('calls')}
                className="flex items-center justify-center rounded-full bg-foreground/[0.08] px-3 py-[7px] text-foreground transition-all active:scale-95 active:bg-foreground/[0.16] disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} />
              </button>
            ) : undefined
          }
        />

        {tab === 'recents' && (
          <div className="flex flex-1 flex-col overflow-hidden">
            {pack.calls.length > 0 && (
              <div className="shrink-0">
                <div className="px-4 pb-2">
                  <div className="flex h-[32px] w-full rounded-[9px] bg-muted p-[2px]">
                    {([['all', '所有'], ['miss', '未接来电']] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={seg === key}
                        onClick={() => setSeg(key)}
                        className={`flex-1 rounded-[7px] text-[13px] font-medium transition-colors ${
                          seg === key ? 'bg-background text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.12)]' : 'text-muted-foreground active:text-foreground'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="px-4 pb-2">
                  <div className="flex h-[36px] items-center gap-1.5 rounded-[10px] bg-muted px-2.5">
                    <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="搜索"
                      aria-label="搜索通话记录"
                      className="w-full bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
                    />
                  </div>
                </div>
              </div>
            )}
            <div className="flex-1 overflow-y-auto pb-2">
              {logs.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 px-10 pt-24 text-center">
                  <PhoneMissed className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
                  <p className="text-[15px] font-semibold text-foreground">
                    {pack.calls.length === 0 ? '没有通话记录' : '没有未接来电'}
                  </p>
                  <p className="text-[12px] text-muted-foreground">
                    {allCalls.length === 0 ? '点右上角图标给 TA 生成通话记录' : '切换回「所有」看看全部记录'}
                  </p>
                </div>
              ) : (
                <ul className="mx-4 overflow-hidden rounded-[14px] bg-card" data-testid="peek-recents-list">
                  {logs.map((c, i) => renderCallRow(c, i > 0, `call-${c.name}-${i}`))}
                </ul>
              )}
            </div>
          </div>
        )}

        {tab === 'favorites' && (
          <div className="flex-1 overflow-y-auto px-4 pb-2">
            {/* v4.9.86 机主令：个人收藏页不再摆「个人收藏」标题与星星图标（都在收藏夹里，再挂星多余） */}
            <ul className="mt-2 overflow-hidden rounded-[14px] bg-card">
              <li>
                <button
                  type="button"
                  aria-label={`查看${ownerName || '机主'}的资料`}
                  onClick={() =>
                    setContactDetail({
                      name: ownerName || '机主',
                      displayName: pack.remark || ownerName || '机主',
                      relation: 'TA 的对象',
                      remark: pack.remark || '（还没设置）',
                      peerRemark: pack.remark || '（还没设置）',
                      calls: pack.calls.filter((c) => c.name === (ownerName || '机主')),
                      lines: [],
                      avatar: ownerAvatar,
                      isOwner: true,
                    })
                  }
                  className="flex w-full items-center gap-1.5 pl-3.5 pr-2 text-left transition-colors active:bg-muted/60"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left">
                    {ownerAvatar ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={ownerAvatar} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
                    ) : (
                      <DefaultAvatar size={44} className="shrink-0" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold leading-snug text-foreground">{pack.remark || ownerName || '机主'}</span>
                    </span>
                    <PhoneIncoming className="h-4 w-4 shrink-0 text-[#34C759]" strokeWidth={2.2} aria-hidden="true" />
                  </span>
                </button>
              </li>
              {pack.wxChats.slice(0, 2).map((c, i) => (
                <li key={i} className="border-t border-border/50">
                  <button
                    type="button"
                    aria-label={`查看${c.peer}的资料`}
                    onClick={() => openPeerDetail(c.peer, c.relation, c.remark)}
                    className="flex w-full items-center gap-1.5 pl-3.5 pr-2 text-left transition-colors active:bg-muted/60"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left">
                      <PeekAvatar name={c.peer} size={44} className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[16px] font-semibold leading-snug text-foreground">{c.remark || c.peer}</span>
                        {c.remark ? (
                          <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">{c.peer}</span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-center text-[11px] text-muted-foreground/70">点行可看资料 · 也能替 TA 打过去</p>
          </div>
        )}

        {tab === 'contacts' && (
          <div className="flex-1 overflow-y-auto px-4 pb-2">
            <ul className="mt-1 overflow-hidden rounded-[14px] bg-card">
              <li>
                <button
                  type="button"
                  aria-label={`查看${ownerName || '机主'}的资料`}
                  onClick={() =>
                    setContactDetail({
                      name: ownerName || '机主',
                      displayName: pack.remark || ownerName || '机主',
                      relation: 'TA 的对象',
                      remark: pack.remark || '（还没设置）',
                      peerRemark: pack.remark || '（还没设置）',
                      calls: pack.calls.filter((c) => c.name === (ownerName || '机主')),
                      lines: [],
                      avatar: ownerAvatar,
                      isOwner: true,
                    })
                  }
                  className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors active:bg-muted/60"
                >
                  {ownerAvatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={ownerAvatar} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
                  ) : (
                    <DefaultAvatar size={44} className="shrink-0" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold leading-snug text-foreground">{pack.remark || ownerName || '机主'}</span>
                    <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">
                      {ownerName || '机主'}
                    </span>
                  </span>
                </button>
              </li>
              {pack.wxChats.map((c, i) => (
                <li key={i} className="border-t border-border/50">
                  <button
                    type="button"
                    aria-label={`查看${c.peer}的资料`}
                    onClick={() => openPeerDetail(c.peer, c.relation, c.remark)}
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors active:bg-muted/60"
                  >
                    <PeekAvatar name={c.peer} size={44} className="shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold leading-snug text-foreground">{c.remark || c.peer}</span>
                      {c.remark ? (
                        <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">{c.peer}</span>
                      ) : null}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {tab === 'keypad' && (
          <div className="flex flex-1 flex-col items-center justify-end px-8 pb-6">
            <p className="mb-6 flex min-h-[44px] items-center text-[34px] font-light tracking-wide text-foreground">
              {dial ? (
                <span className="tabular-nums">{dial}</span>
              ) : (
                <span className="text-muted-foreground/40">输入号码</span>
              )}
            </p>
            <div className="grid w-full max-w-[290px] grid-cols-3 gap-x-6 gap-y-3.5">
              {DIAL_KEYS.map(([k, sub]) => (
                <button
                  key={k}
                  type="button"
                  aria-label={`拨号键 ${k}`}
                  onClick={() => setDial((d) => (d.length >= 16 ? d : d + k))}
                  className="flex h-[68px] w-[68px] flex-col items-center justify-center justify-self-center rounded-full bg-muted text-foreground transition active:scale-95 dark:bg-white/10"
                >
                  <span className="text-[30px] font-medium leading-none">{k}</span>
                  {sub && <span className="mt-0.5 text-[10px] font-semibold tracking-[0.16em] text-muted-foreground">{sub}</span>}
                </button>
              ))}
            </div>
            <div className="mt-4 grid w-full max-w-[290px] grid-cols-3 items-center">
              <span aria-hidden="true" />
              <button
                type="button"
                aria-label="拨打电话"
                onClick={() => showToast('还是去「通讯录」找 TA 的人打吧')}
                className="mx-auto flex h-[68px] w-[68px] items-center justify-center rounded-full bg-[#34C759] text-white shadow-lg transition active:scale-95"
              >
                <Phone className="h-[26px] w-[26px] fill-white" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="删除一位号码"
                disabled={!dial}
                onClick={() => setDial((d) => d.slice(0, -1))}
                className="justify-self-center text-muted-foreground transition active:scale-90 disabled:opacity-30"
              >
                <Delete className="h-[26px] w-[26px]" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {tab === 'voicemail' && (
          /* v4.9.100 机主令「语音留言也要统一」：语音留言与最近通话同一批数据——calls 段里
              kind=miss 的未接来电各带一句语音信箱留言（note，与通话同批生成同批换）；
              点喇叭用系统语音把留言念出来；旧缓存没 note 的先空着（点右上换一批就有） */
          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-2 pt-2">
            {(() => {
              const rows = allCalls.filter((c) => c.kind === 'miss' && (c.note ?? '').trim());
              if (rows.length === 0) {
                return (
                  <div className="flex flex-col items-center justify-center gap-2 px-10 pt-24 text-center">
                    <Voicemail className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
                    <p className="text-[15px] font-semibold text-foreground">没有语音留言</p>
                    <p className="text-[12px] leading-relaxed text-muted-foreground">
                      没接到电话的人才会在这里留言；想听 TA 藏在手机里的心里话，去「设置」看看
                    </p>
                  </div>
                );
              }
              return (
                <ul className="overflow-hidden rounded-[14px] bg-card" data-testid="peek-voicemail-list">
                  {rows.map((c, i) => (
                    <VoicemailRow key={`${c.name}-${i}`} call={c} ownerName={ownerName} ownerAvatar={ownerAvatar} />
                  ))}
                </ul>
              );
            })()}
          </div>
        )}

        {/* 底部五段 tab（同款 #0A84FF 选中 + 毛玻璃底） */}
        <nav
          role="tablist"
          aria-label="电话分区"
          className="z-20 shrink-0 bg-background/85 px-3 pb-[calc(20px+env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-xl"
        >
          <div className="mx-auto flex items-stretch justify-between gap-[2px] rounded-full border border-border/50 bg-muted/70 p-1 shadow-[0_4px_16px_rgba(0,0,0,0.08)]">
            {PHONE_TAB_META.map((t) => {
              const active = tab === t.key;
              const icon =
                t.key === 'favorites' ? (
                  <Star className="h-[23px] w-[23px]" strokeWidth={active ? 1.5 : 2.2} fill={active ? 'currentColor' : 'none'} />
                ) : t.key === 'recents' ? (
                  <Clock className="h-[23px] w-[23px]" strokeWidth={active ? 2.5 : 1.9} />
                ) : t.key === 'contacts' ? (
                  <UserRound className="h-[23px] w-[23px]" strokeWidth={active ? 2.5 : 1.9} />
                ) : t.key === 'keypad' ? (
                  <Grid3X3 className="h-[22px] w-[22px]" strokeWidth={active ? 2.4 : 1.9} />
                ) : (
                  <Voicemail className="h-[23px] w-[23px]" strokeWidth={active ? 2.3 : 1.9} />
                );
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.key)}
                  className={`relative flex flex-1 flex-col items-center gap-[2px] rounded-full py-[7px] transition-colors ${
                    active ? 'bg-foreground/[0.08] text-[#0A84FF]' : 'text-muted-foreground/75 active:text-foreground'
                  }`}
                >
                  <span className="relative">{icon}</span>
                  <span className="text-[10px] font-medium leading-none">{t.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    </IOSScreen>
  );
}

// ============================================================================
// 照片（与机主相册 App 同款：3 列宫格 + 照片/相册/收藏胶囊底栏 + 全屏查看器）
// ============================================================================

/** v4.9.80 机主令「相册不要显示 emoji 图标了，变成白色面板，上面显示文字」：
 *  未生成出真图的照片一律白面板（浅色 bg-muted 近白 / 深色暗面板）+ 照片标题与描述文字 */
function PhotoTextTile({ title, desc, failed, small }: { title: string; desc: string; failed: boolean; small?: boolean }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-muted px-1.5 text-center dark:bg-white/[0.06]">
      <span className={`line-clamp-2 font-medium leading-tight text-foreground ${small ? 'text-[12px]' : 'text-[11px]'}`}>{title}</span>
      <span className="line-clamp-3 text-[10px] leading-tight text-muted-foreground">
        {failed ? '这张没生成出来' : desc}
      </span>
    </div>
  );
}

const ALBUM_TABS = [
  { key: 'photos', label: '照片', icon: ImageIcon },
  { key: 'albums', label: '相册', icon: Images },
  { key: 'favorites', label: '收藏', icon: Heart },
] as const;

export function PeekAlbumPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, contact, charName, ownerName } = ctx;
  const cfg = useSettings((s) => s.imgGenConfig);
  const canGen = cfg.enabled && imgGenConfigReady(cfg);
  const fingerprint = useMemo(() => pack.album.map((a) => a.desc).join('¦'), [pack.album]);
  const [imgs, setImgs] = useState<(string | null)[]>([]);
  const [trying, setTrying] = useState(false);
  const runRef = useRef('');
  const [tab, setTab] = useState<'photos' | 'albums' | 'favorites'>('photos');
  const [openAlbum, setOpenAlbum] = useState<string | null>(null);
  const [viewer, setViewer] = useState<number | null>(null);
  const [favs, setFavs] = useState<Set<number>>(new Set());
  const [toastMsg, showToast] = usePeekToast();
  const busy = ctx.busySection === 'album';

  const loadCache = useCallback(() => {
    const cached = kvGet<{ fp: string; imgs: (string | null)[] } | null>(peekAlbumKey(contact.id));
    if (cached && cached.fp === fingerprint && Array.isArray(cached.imgs)) {
      setImgs(cached.imgs);
      return cached.imgs;
    }
    setImgs(pack.album.map(() => null));
    return null;
  }, [contact.id, fingerprint, pack.album]);

  useEffect(() => {
    runRef.current = fingerprint;
    loadCache();
  }, [loadCache]);

  // 生图管线：逐张串行生成（不阻塞 UI）
  useEffect(() => {
    if (!canGen || trying) return;
    if (runRef.current !== fingerprint) return;
    const idx = imgs.findIndex((x) => x == null);
    if (idx < 0 || idx >= pack.album.length) return;
    let alive = true;
    setTrying(true);
    (async () => {
      const photo = pack.album[idx];
      try {
        const r = await generateCharacterPhoto({
          cfg,
          contactId: contact.id,
          desc: `${photo.desc}，手机随手拍的生活照片，真实自然`,
          charName,
        });
        if (!alive || runRef.current !== fingerprint) return;
        const next = [...imgs];
        next[idx] = r.src;
        setImgs(next);
        kvSet(peekAlbumKey(contact.id), { fp: fingerprint, imgs: next });
      } catch {
        if (!alive || runRef.current !== fingerprint) return;
        const next = [...imgs];
        next[idx] = '__failed__';
        setImgs(next);
        kvSet(peekAlbumKey(contact.id), { fp: fingerprint, imgs: next });
      } finally {
        if (alive) setTrying(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canGen, trying, imgs, fingerprint]);

  const withOwner = useMemo(() => {
    const kw = (ownerName || '机主').slice(0, 6);
    return pack.album
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => `${p.title}${p.desc}`.includes(kw) || /机主|合照|我们|纪念|一起/.test(`${p.title}${p.desc}`))
      .map(({ i }) => i);
  }, [ownerName, pack.album]);

  const albumGrid = openAlbum === '与机主有关' ? withOwner : pack.album.map((_, i) => i);
  const visible =
    tab === 'photos' ? pack.album.map((_, i) => i) : tab === 'favorites' ? [...favs].sort((a, b) => a - b) : albumGrid;

  const renderTile = (i: number) => {
    const p = pack.album[i];
    const src = imgs[i];
    const failed = src === '__failed__';
    const ok = typeof src === 'string' && src !== '__failed__';
    return (
      <button
        key={i}
        type="button"
        aria-label={p.title}
        onClick={() => setViewer(i)}
        className="relative block aspect-square w-full overflow-hidden bg-muted transition-opacity active:opacity-80"
      >
        {ok ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={p.title} loading="lazy" draggable={false} className="h-full w-full select-none object-cover" />
        ) : (
          <PhotoTextTile title={p.title} desc={p.desc} failed={failed} />
        )}
        {favs.has(i) && (
          <Heart
            aria-hidden="true"
            strokeWidth={2}
            className="absolute bottom-1 left-1 h-3.5 w-3.5 fill-[#FF453A] text-[#FF453A] drop-shadow-[0_1px_1px_rgba(0,0,0,0.45)]"
          />
        )}
      </button>
    );
  };

  const navTitle = openAlbum ?? ({ photos: '照片', albums: '相册', favorites: '个人收藏' }[tab]);
  const backOut = openAlbum
    ? () => { setOpenAlbum(null); setTab('albums'); }
    : () => ctx.onBack();

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      <div className="flex h-full w-full flex-col overflow-y-auto overscroll-contain pb-[120px]">
        <IOSNavBar
          inline
          className="static!"
          title={navTitle}
          left={<BackToHome className="static!" onClick={backOut} />}
          right={
            <GlassButton
              aria-label="换一批照片"
              disabled={busy}
              onClick={() => ctx.onRefresh('album')}
              className="flex h-9 w-9 items-center justify-center rounded-full"
            >
              <RefreshCw className={`h-5 w-5 ${busy ? 'animate-spin' : ''}`} strokeWidth={1.9} />
            </GlassButton>
          }
        />
        {/* v4.9.89 机主令：生图配置提示删除 */}

        {pack.album.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-10 pt-24 text-center">
            <ImageIcon className="h-12 w-12 text-muted-foreground/50" aria-hidden="true" />
            <p className="text-[17px] font-semibold">没有照片</p>
            <p className="text-[13px] text-muted-foreground">点右上角刷新按钮给 TA 生成一批照片</p>
          </div>
        ) : tab === 'albums' && !openAlbum ? (
          <div className="grid grid-cols-2 gap-3 px-5 pt-2">
            {[
              { name: '最近项目', idxs: pack.album.map((_, i) => i) },
              { name: '与机主有关', idxs: withOwner },
            ]
              .filter((a) => a.idxs.length > 0)
              .map((a) => {
                const first = a.idxs[0];
                const src = imgs[first];
                const ok = typeof src === 'string' && src !== '__failed__';
                return (
                  <div key={a.name} className="relative">
                    <button
                      type="button"
                      onClick={() => setOpenAlbum(a.name)}
                      aria-label={`打开${a.name}相册`}
                      className="block w-full text-left transition-opacity active:opacity-70"
                    >
                      {/* v4.9.80 机主令：相册封面不再用 emoji/图标，白面板+文字 */}
                      <div className="relative aspect-square w-full overflow-hidden rounded-[10px] bg-muted dark:bg-white/[0.06]">
                        {ok ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={src} alt={a.name} loading="lazy" className="h-full w-full select-none object-cover" />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-2 text-center">
                            <span className="text-[13px] font-medium leading-tight text-foreground">{a.name}</span>
                            <span className="text-[12px] tabular-nums text-muted-foreground">{a.idxs.length}张</span>
                          </div>
                        )}
                      </div>
                    </button>
                  </div>
                );
              })}
          </div>
        ) : (
          /* v4.9.81：点开相册 → 「相册内照片网格」独立页观感（key 换页时重播 peek-page-in 入场） */
          <div key={openAlbum ?? tab} className={`pb-4 ${openAlbum ? 'peek-page-in' : ''}`}>
            <div className="px-5 pb-1.5 pt-1 text-[13px] text-muted-foreground">
              {tab === 'favorites' ? 'TA 收藏的照片' : `TA 的随手拍 · ${visible.length} 张`}
            </div>
            {visible.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-10 pt-16 text-center">
                <Heart className="h-12 w-12 text-muted-foreground/50" aria-hidden="true" />
                <p className="text-[17px] font-semibold">没有收藏的照片</p>
                <p className="text-[13px] text-muted-foreground">点开一张照片，点右下角红心就能替 TA 收藏</p>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-[2px]">{visible.map(renderTile)}</div>
            )}
          </div>
        )}
      </div>

      {/* 底部胶囊三 tab（同款毛玻璃底座） */}
      <nav
        aria-label="相册分区"
        className="absolute bottom-[34px] left-1/2 z-30 -translate-x-1/2 rounded-full border border-black/10 bg-white/60 p-1 shadow-lg backdrop-blur-xl dark:border-white/10 dark:bg-[#2C2C2E]/60"
      >
        <div className="flex items-center">
          {ALBUM_TABS.map((t) => {
            const active = tab === t.key && !openAlbum;
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={active}
                onClick={() => { setTab(t.key); setOpenAlbum(null); }}
                className={`flex items-center gap-1 rounded-full px-4 py-1.5 text-[12px] font-medium transition-colors ${
                  active ? 'bg-black/10 text-foreground dark:bg-white/15' : 'text-muted-foreground'
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                <span className="whitespace-nowrap">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* 全屏查看器（同款黑底 + 渐变操作条） */}
      {viewer !== null && pack.album[viewer] && (
        <div className="absolute inset-0 z-40 flex flex-col bg-black" role="dialog" aria-label="照片查看器">
          <div className="absolute inset-0 touch-none select-none">
            {typeof imgs[viewer] === 'string' && imgs[viewer] !== '__failed__' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imgs[viewer]} alt={pack.album[viewer].title} draggable={false} className="h-full w-full object-contain" />
            ) : (
              /* v4.9.80 机主令：查看器占位同样去 emoji——黑底上白面板+标题/描述文字 */
              /* v4.9.89 机主令「详细界面显示正方形长方形，不要圆角」：占位面板去圆角改矩形 */
              <div className="flex h-full w-full items-center justify-center bg-black px-6">
                <div className="w-full max-w-[300px] bg-white px-5 py-6 text-center shadow-2xl dark:bg-[#2C2C2E]">
                  <p className="text-[17px] font-semibold leading-snug text-foreground">{pack.album[viewer].title}</p>
                  <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">{pack.album[viewer].desc}</p>
                  <p className="mt-3 text-[11px] text-muted-foreground/60">
                    {imgs[viewer] === '__failed__' ? '这张没生成出来' : '照片还在生成中…'}
                  </p>
                </div>
              </div>
            )}
          </div>
          <div className="absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/70 via-black/30 to-transparent pb-4">
            {/* v4.9.82 机主令「相册点进去详细界面顶部有点问题」根修：查看器顶栏从物理屏顶 y=0 铺起，
                全局状态栏浮在黑底渐变上——补 54px 状态栏垫（与机主 photos.tsx 查看器同款），
                标题行真正落在状态栏下方，不再和系统时间/电量叠字 */}
            <div className="h-[54px]" />
            <div className="relative flex h-11 items-center px-2">
              <button
                type="button"
                aria-label="关闭查看器"
                onClick={() => setViewer(null)}
                className="rounded-full p-1.5 text-white transition-opacity active:opacity-50"
              >
                <ChevronLeft className="h-7 w-7" strokeWidth={2.5} />
              </button>
              <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-[15px] font-medium text-white">
                {pack.album[viewer].title}
              </div>
              <div className="w-10" aria-hidden="true" />
            </div>
          </div>
          <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/70 via-black/30 to-transparent pb-[44px] pt-6">
            <div className="flex items-center justify-around px-6">
              <button
                type="button"
                aria-label="分享"
                onClick={() => showToast('TA 的照片可分享不了')}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-opacity active:opacity-60"
              >
                <Share2 className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={favs.has(viewer) ? '取消收藏' : '收藏'}
                onClick={() => setFavs((f) => {
                  const n = new Set(f);
                  if (n.has(viewer)) n.delete(viewer);
                  else n.add(viewer);
                  return n;
                })}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-opacity active:opacity-60"
              >
                <Heart
                  className={`h-[21px] w-[21px] ${favs.has(viewer) ? 'fill-[#FF453A] text-[#FF453A]' : ''}`}
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                aria-label="删除"
                onClick={() => showToast('不许删 TA 的照片')}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-opacity active:opacity-60"
              >
                <Trash2 className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="更多"
                onClick={() => showToast('只能看，不能动 TA 的照片')}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-opacity active:opacity-60"
              >
                <MoreHorizontal className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 相机（与机主相机 App 同款：纯黑机身 + 毛玻璃圆钮控制条 + 快门 + TA 的胶卷缩略图）
// ============================================================================

const CAM_FILTERS = [
  { name: '原图', css: 'none', swatch: 'linear-gradient(135deg, #e5e5e5, #8a8a8a)' },
  { name: '反差色', css: 'contrast(1.35) saturate(0.9)', swatch: 'linear-gradient(135deg, #fafafa, #1c1c1c)' },
  { name: '鲜暖色', css: 'saturate(1.45) sepia(0.18)', swatch: 'linear-gradient(135deg, #ffd8a8, #c2703d)' },
  { name: '鲜冷色', css: 'saturate(1.3) hue-rotate(-10deg) brightness(1.06)', swatch: 'linear-gradient(135deg, #cdd6dd, #5b6a75)' },
  { name: '单色', css: 'grayscale(1)', swatch: 'linear-gradient(135deg, #ffffff, #0a0a0a)' },
];

export function PeekCameraPage({ ctx }: { ctx: PeekPageCtx }) {
  const [flashOn, setFlashOn] = useState(false);
  const [gridOn, setGridOn] = useState(false);
  const [timerSec, setTimerSec] = useState<0 | 3 | 10>(0);
  const [aspect, setAspect] = useState<'4:3' | '1:1' | '16:9'>('4:3');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filter, setFilter] = useState(CAM_FILTERS[0]);
  const [toastMsg, showToast] = usePeekToast();
  const [thumb, setThumb] = useState<string | null>(null);

  // 胶卷缩略图：TA 相册里最新一张已生成的照片（缓存直读）
  useEffect(() => {
    try {
      const cached = kvGet<{ fp: string; imgs: (string | null)[] } | null>(peekAlbumKey(ctx.contact.id));
      const hit = cached?.imgs?.find((x) => typeof x === 'string' && x !== '__failed__') ?? null;
      setThumb(hit);
    } catch {
      setThumb(null);
    }
  }, [ctx.contact.id]);

  const ctrlBtn = (on: boolean): string =>
    `flex h-10 w-10 items-center justify-center rounded-full ring-1 backdrop-blur-2xl transition active:opacity-60 ${
      on ? 'bg-white/25 ring-white/[0.28]' : 'bg-white/[0.10] ring-white/[0.14]'
    }`;

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-black text-white">
      {/* 取景器（TA 的手机没有真摄像头——镜头被捂住的观感） */}
      <div className="relative flex-1">
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-10 text-center">
          <CameraOff className="h-11 w-11 text-white/25" aria-hidden="true" />
          <p className="text-[16px] font-semibold text-white/60">相机不可用</p>
          <p className="text-[13px] leading-relaxed text-white/40">TA 的镜头被捂住了——偷看手机就别想偷拍啦</p>
        </div>
        {gridOn && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[5]">
            <span className="absolute left-1/3 top-0 h-full w-px bg-white/30" />
            <span className="absolute left-2/3 top-0 h-full w-px bg-white/30" />
            <span className="absolute left-0 top-1/3 h-px w-full bg-white/30" />
            <span className="absolute left-0 top-2/3 h-px w-full bg-white/30" />
          </div>
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] h-28 bg-gradient-to-t from-black/60 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 top-0 z-[5] h-24 bg-gradient-to-b from-black/55 to-transparent" />
      </div>

      {/* 滤镜条（同款圆色块） */}
      {filtersOpen && (
        <div className="relative z-10 shrink-0 pb-3">
          <div className="no-scrollbar flex gap-4 overflow-x-auto px-5" role="listbox" aria-label="选择滤镜">
            {CAM_FILTERS.map((f) => (
              <button
                key={f.name}
                type="button"
                role="option"
                aria-selected={filter.name === f.name}
                onClick={() => setFilter(f)}
                className="flex shrink-0 flex-col items-center gap-1.5 transition active:opacity-70"
              >
                <span
                  className={`flex h-11 w-11 items-center justify-center rounded-full ${
                    filter.name === f.name ? 'ring-2 ring-white' : 'ring-1 ring-white/30'
                  }`}
                  style={{ backgroundImage: f.swatch }}
                />
                <span className={`text-[11px] ${filter.name === f.name ? 'text-white' : 'text-white/70'}`}>{f.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 底部控制区（同款：胶卷缩略图 + 快门 + 翻转） */}
      <div className="relative z-10 shrink-0 pb-[42px]">
        {filter.css !== 'none' && (
          <div className="mb-2.5 flex justify-center">
            <button
              type="button"
              onClick={() => setFilter(CAM_FILTERS[0])}
              className="flex h-7 items-center gap-1 rounded-full bg-white/[0.10] px-3 text-[12px] text-white ring-1 ring-white/[0.14] backdrop-blur-2xl transition active:opacity-60"
            >
              {filter.name}
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        )}
        <div className="flex h-[110px] items-center justify-between px-8">
          <button
            type="button"
            aria-label="打开 TA 的相册"
            onClick={() => ctx.onOpenApp?.('photos')}
            className="h-11 w-11 shrink-0 overflow-hidden rounded-[10px] bg-white/[0.10] ring-1 ring-white/[0.14] backdrop-blur-2xl transition active:opacity-70"
          >
            {thumb ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={thumb} alt="TA 最近的一张照片" draggable={false} className="h-full w-full select-none object-cover" />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-white/40">
                <ImageIcon className="h-5 w-5" aria-hidden="true" />
              </span>
            )}
          </button>
          <button
            type="button"
            aria-label="拍照"
            onClick={() => showToast('咔嚓不了，TA 捂着镜头呢')}
            className="group flex h-[68px] w-[68px] items-center justify-center rounded-full border-[3px] border-white transition active:border-neutral-400"
          >
            <span className="h-14 w-14 rounded-full bg-white shadow-[inset_0_-2px_6px_rgba(0,0,0,0.10)] transition-transform duration-100 group-active:scale-90" />
          </button>
          <button
            type="button"
            aria-label="翻转镜头"
            onClick={() => showToast('前置摄像头也被 TA 捂住了')}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/[0.14] backdrop-blur-2xl transition active:opacity-60"
          >
            <Video className="h-6 w-6 rotate-90" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 顶部控制条（同款毛玻璃圆钮；pt-54——纯黑机身铺到物理屏顶，状态栏白字浮在上方） */}
      <div className="absolute inset-x-0 top-0 z-30 shrink-0 pt-[54px]">
        <div className="flex h-11 items-center justify-between px-4">
          <BackToHome light onClick={ctx.onBack} className="static! shrink-0" />
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              aria-label="闪光灯"
              aria-pressed={flashOn}
              onClick={() => setFlashOn((v) => !v)}
              className={ctrlBtn(flashOn)}
            >
              <Zap className="h-[22px] w-[22px]" fill={flashOn ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="网格"
              aria-pressed={gridOn}
              onClick={() => setGridOn((v) => !v)}
              className={ctrlBtn(gridOn)}
            >
              <Grid3X3 className="h-[21px] w-[21px]" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="定时拍照"
              aria-pressed={timerSec > 0}
              onClick={() => setTimerSec((t) => (t === 0 ? 3 : t === 3 ? 10 : 0))}
              className={ctrlBtn(timerSec > 0)}
            >
              {timerSec > 0 ? (
                <span className="text-[13px] font-semibold tabular-nums">{timerSec}s</span>
              ) : (
                <Timer className="h-[21px] w-[21px]" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              aria-label="画幅"
              onClick={() => setAspect((a) => (a === '4:3' ? '1:1' : a === '1:1' ? '16:9' : '4:3'))}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.10] ring-1 ring-white/[0.14] backdrop-blur-2xl transition active:opacity-60"
            >
              <span className="text-[12px] font-semibold leading-none">{aspect}</span>
            </button>
            <button
              type="button"
              aria-label="滤镜"
              aria-pressed={filtersOpen}
              onClick={() => setFiltersOpen((v) => !v)}
              className={ctrlBtn(filtersOpen)}
            >
              <SlidersHorizontal className="h-[22px] w-[22px]" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 备忘录（直接复用真备忘录的组件与金色体系：NoteCard / SearchBox / BottomToolbar…）
// ============================================================================

export function PeekNotesPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, charName, contact, ownerName } = ctx;
  const theme = useSettings((s) => s.theme);
  const systemDark = useSystemDark();
  /* v4.9.89：深浅跟 TA 的外观（dark 类由 PhonePeekApp 按外观挂）——auto 跟机主/系统；
   * 旧版只看全局主题，TA 选深色时页面底还是暖白，笔记卡标题在浅卡上变白字看不清 */
  const dark =
    ctx.look?.appearance === 'dark' ||
    (ctx.look?.appearance !== 'light' && selectResolvedTheme(theme, systemDark) === 'dark');
  const gold = dark ? GOLD_DARK : GOLD_LIGHT;
  const [openNote, setOpenNote] = useState<number | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [toastMsg, showToast] = usePeekToast();
  const busy = ctx.busySection === 'notes';
  /* v4.9.100 机主令「我可以在他的备忘录里面添加备忘录，让他知道哪个是我添加的」：
   *  右下角写一条 → 新备忘录整页（标题+正文），保存进 kv（换一批不清）；列表里带
   *  「机主添加」金标，TA 在真实聊天里也知道是对象替写的（行动日志同步记一笔） */
  const [composeOpen, setComposeOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftText, setDraftText] = useState('');
  const [openExtra, setOpenExtra] = useState<PeekOwnerExtra | null>(null);
  const [extras, setExtras] = useState<PeekOwnerExtra[]>(() => {
    try {
      return loadPeekExtras(contact.id, 'notes');
    } catch {
      return [];
    }
  });

  const records = useMemo<NoteRecord[]>(
    () =>
      pack.notes.map((n, i) => ({
        id: `peek-note-${i}`,
        title: n.title,
        content: n.text,
        createdAt: relTsOf(n.when),
        updatedAt: relTsOf(n.when),
      })),
    [pack.notes],
  );

  const goldVar = { '--notes-gold': gold } as CSSProperties;

  /** v4.9.100 保存一条机主写的备忘录（落 kv + 行动日志 + 上屏） */
  const saveCompose = () => {
    const t = draftTitle.trim() || (draftText.trim() ? draftText.trim().split('\n')[0].slice(0, 18) : '');
    if (!t && !draftText.trim()) {
      showToast('写点什么再保存吧');
      return;
    }
    try {
      pushPeekExtra(contact.id, 'notes', { title: t, text: draftText.trim() });
      setExtras(loadPeekExtras(contact.id, 'notes'));
      pushPeekAction(contact.id, `在TA的备忘录里写了一条新备忘录：“${t.slice(0, 24)}”`);
    } catch { /* kv 异常不阻塞 */ }
    setComposeOpen(false);
    setDraftTitle('');
    setDraftText('');
    showToast('已写进 TA 的备忘录，TA 会知道这条是你写的');
  };

  // ---------------- 机主写的备忘录详情（同款版式 + 「机主添加」金标 + TA 的回应行） ----------------
  if (openExtra) {
    const goldBtnCls = 'transition-opacity active:opacity-50';
    return (
      <div
        key={`peek-note-extra-${openExtra.id}`}
        className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
        style={dark ? goldVar : { ...goldVar, backgroundColor: BG_WARM }}
      >
        <div className="shrink-0 bg-[#F3F2F8]/80 pt-[54px] backdrop-blur-xl dark:bg-background/80">
          <div className="flex h-11 items-center justify-between px-4">
            <button
              type="button"
              aria-label="返回备忘录列表"
              onClick={() => setOpenExtra(null)}
              className={`-ml-1 flex items-center text-[16px] font-medium ${goldBtnCls}`}
              style={{ color: gold }}
            >
              <ChevronLeft className="h-6 w-6" strokeWidth={2.5} aria-hidden="true" />
              <span>备忘录</span>
            </button>
            <button
              type="button"
              aria-label="完成"
              onClick={() => setOpenExtra(null)}
              className={`text-[16px] font-medium ${goldBtnCls}`}
              style={{ color: gold }}
            >
              完成
            </button>
          </div>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
          <div className="px-5 pb-[80px] pt-2">
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[11px] font-semibold"
              style={{ backgroundColor: `${gold}1F`, color: gold }}
            >
              <PenLine className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
              {ownerName || '机主'}写的
            </span>
            <h1 className="mt-1.5 break-words text-[24px] font-bold leading-snug text-foreground">{openExtra.title || '无标题'}</h1>
            <div className={`mt-1 text-[12px] ${MUTED_META_CLS}`}>刚刚 · 用 TA 的手机写的</div>
            <div className="mb-3 mt-3 border-t border-border/60" aria-hidden="true" />
            <p className="whitespace-pre-wrap break-words text-[17px] leading-[1.6] text-foreground">{openExtra.text || '（没写正文）'}</p>
          </div>
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  // ---------------- 机主写新备忘录整页（标题 + 正文 + 保存） ----------------
  if (composeOpen) {
    const goldBtnCls = 'transition-opacity active:opacity-50';
    return (
      <div
        className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
        style={dark ? goldVar : { ...goldVar, backgroundColor: BG_WARM }}
      >
        <div className="shrink-0 bg-[#F3F2F8]/80 pt-[54px] backdrop-blur-xl dark:bg-background/80">
          <div className="flex h-11 items-center justify-between px-4">
            <button
              type="button"
              aria-label="取消"
              data-testid="peek-notes-compose-cancel"
              onClick={() => setComposeOpen(false)}
              className={`-ml-1 flex items-center text-[16px] font-medium ${goldBtnCls}`}
              style={{ color: gold }}
            >
              <ChevronLeft className="h-6 w-6" strokeWidth={2.5} aria-hidden="true" />
              <span>备忘录</span>
            </button>
            <button
              type="button"
              aria-label="保存备忘录"
              data-testid="peek-notes-compose-save"
              onClick={saveCompose}
              className={`text-[16px] font-semibold ${goldBtnCls}`}
              style={{ color: gold }}
            >
              保存
            </button>
          </div>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
          <div className="px-5 pb-[60px] pt-3">
            <input
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="标题"
              aria-label="备忘录标题"
              className="w-full bg-transparent text-[24px] font-bold leading-snug text-foreground outline-none placeholder:text-muted-foreground/50"
            />
            <div className={`mt-1 text-[12px] ${MUTED_META_CLS}`}>正在用 {charName || 'TA'} 的手机写 · 保存后 TA 会知道这是你写的</div>
            <div className="mb-3 mt-3 border-t border-border/60" aria-hidden="true" />
            <textarea
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder="写点什么，给 TA 一个惊喜或一个提醒…"
              aria-label="备忘录正文"
              rows={12}
              className="w-full resize-none bg-transparent text-[17px] leading-[1.6] text-foreground outline-none placeholder:text-muted-foreground/50"
            />
          </div>
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  // ---------------- 单条备忘录详情（v4.9.81 机主令「点击能打开看内容，要单独界面不要抽屉」：
  //     整页切换，克隆机主 NoteEditor 打开笔记的观感：浅暖底 + 大标题 + 时间行 + 正文全文 + 金「完成」钮）
  if (openNote !== null && pack.notes[openNote]) {
    const n = pack.notes[openNote];
    const goldBtnCls = 'transition-opacity active:opacity-50';
    return (
      <div
        key={`peek-note-detail-${openNote}`}
        className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
        style={dark ? goldVar : { ...goldVar, backgroundColor: BG_WARM }}
      >
        {/* 顶部导航：< 备忘录 + 完成（同款金钮） */}
        <div className="shrink-0 bg-[#F3F2F8]/80 pt-[54px] backdrop-blur-xl dark:bg-background/80">
          <div className="flex h-11 items-center justify-between px-4">
            <button
              type="button"
              aria-label="返回备忘录列表"
              onClick={() => setOpenNote(null)}
              className={`-ml-1 flex items-center text-[16px] font-medium ${goldBtnCls}`}
              style={{ color: gold }}
            >
              <ChevronLeft className="h-6 w-6" strokeWidth={2.5} aria-hidden="true" />
              <span>备忘录</span>
            </button>
            <button
              type="button"
              aria-label="完成"
              onClick={() => setOpenNote(null)}
              className={`text-[16px] font-medium ${goldBtnCls}`}
              style={{ color: gold }}
            >
              完成
            </button>
          </div>
        </div>
        {/* 内容：大标题 + 时间行 + 正文全文（同款排版） */}
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
          <div className="px-5 pb-[80px] pt-2">
            <h1 className="break-words text-[24px] font-bold leading-snug text-foreground">{n.title || '无标题'}</h1>
            <div className={`mt-1 text-[12px] ${MUTED_META_CLS}`}>{formatFull(relTsOf(n.when))}</div>
            <div className="mb-3 mt-3 border-t border-border/60" aria-hidden="true" />
            <p className="whitespace-pre-wrap break-words text-[17px] leading-[1.6] text-foreground">{n.text}</p>
          </div>
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
      style={dark ? goldVar : { ...goldVar, backgroundColor: BG_WARM }}
    >
      {/* 页头（v4.9.89 机主令「左上角返回删除，点备忘录标签返回，标签上移」：
          大标题提到最上面直接点按返回，右上角保留备忘录操作（换一批）） */}
      <div className="shrink-0 bg-[#F3F2F8] px-4 pt-[54px] backdrop-blur-xl dark:bg-background">
        <div className="flex items-end justify-between">
          <button
            type="button"
            aria-label="返回主屏幕"
            data-testid="peek-notes-back"
            onClick={ctx.onBack}
            className="-ml-1 active:opacity-60"
          >
            <div className="text-[30px] font-bold leading-tight tracking-tight text-foreground">备忘录</div>
          </button>
          <div className="flex items-center">
            <GoldMoreButton onClick={() => setMoreOpen(true)} label="备忘录操作" />
          </div>
        </div>
        <div className={`pb-2 text-[13px] ${MUTED_META_CLS}`}>
          {charName} 的备忘录 · {records.length} 条
        </div>
      </div>

      {/* 内容（同款分组白卡 + NoteCard 行） */}
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
        <div className="px-4 pb-[130px]">
          <div className="mt-1">
            <SearchBox tappable onTap={() => showToast('TA 的备忘录就这几条，不用搜啦')} />
          </div>
          {records.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-10 pt-24 text-center">
              <MoreHorizontal className="h-10 w-10 opacity-30" style={{ color: gold }} aria-hidden="true" />
              <p className="text-[16px] font-medium text-foreground/70">没有备忘录</p>
              <p className="text-[13px] text-muted-foreground">点右下角按钮让 AI 给 TA 写几条</p>
            </div>
          ) : (
            <div className="mt-4">
              {/* v4.9.100 机主写的备忘录（永远在最上，带金标——TA 一眼知道哪条是对象写的） */}
              {extras.length > 0 && (
                <>
                  <GroupHeader label={`${ownerName || '机主'}写的`} />
                  <div className="overflow-hidden rounded-[14px] bg-white dark:bg-white/[0.06]">
                    {extras.map((e, i) => (
                      <div key={e.id} className="relative">
                        {i > 0 && (
                          <span aria-hidden="true" className="absolute inset-y-0 left-4 right-0 top-0 h-px bg-black/[0.05] dark:bg-white/[0.06]" />
                        )}
                        <button
                          type="button"
                          aria-label={`查看${e.title || '备忘录'}（你写的）`}
                          onClick={() => setOpenExtra(e)}
                          className="flex w-full items-center gap-2.5 px-4 py-3 text-left transition active:opacity-60"
                        >
                          <span
                            className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px]"
                            style={{ backgroundColor: `${gold}1F`, color: gold }}
                          >
                            <PenLine className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="min-w-0 flex-1 truncate text-[15.5px] font-semibold leading-tight text-foreground">{e.title || '无标题'}</span>
                              <span
                                className="shrink-0 rounded-full px-1.5 py-[2px] text-[10px] font-semibold"
                                style={{ backgroundColor: `${gold}1F`, color: gold }}
                              >
                                {ownerName || '机主'}写
                              </span>
                            </span>
                            <span className="mt-0.5 block truncate text-[12.5px] leading-snug text-muted-foreground">{e.text || '（没写正文）'}</span>
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
              <GroupHeader label="最近" />
              <div className="overflow-hidden rounded-[14px] bg-white dark:bg-white/[0.06]">
                {records.map((n, i) => (
                  <div key={n.id} className="relative">
                    {i > 0 && (
                      <span aria-hidden="true" className="absolute inset-y-0 left-4 right-0 top-0 h-px bg-black/[0.05] dark:bg-white/[0.06]" />
                    )}
                    <NoteCard note={n} folders={[]} variant="row" onOpen={() => setOpenNote(i)} />
                  </div>
                ))}
              </div>
              {/* v4.9.89 机主令：AI 生成提示删除 */}
            </div>
          )}
        </div>
      </div>

      {/* 底部悬浮工具栏（同款金钮；v4.9.100 机主令「我可以在他的备忘录里面添加备忘录」——
          右下角写一条真的能写：进新备忘录整页，保存后带「机主写」标记） */}
      <BottomToolbar
        onNewFolder={() => showToast('TA 的文件夹动不了')}
        onCompose={() => {
          setDraftTitle('');
          setDraftText('');
          setComposeOpen(true);
        }}
      />

      {/* 更多操作抽屉（换一批） */}
      <SheetShell open={moreOpen} onClose={() => setMoreOpen(false)} ariaLabel="备忘录操作">
        <div className="mx-2 pb-[calc(14px+env(safe-area-inset-bottom))]">
          <div className="overflow-hidden rounded-[16px] bg-white py-1 shadow-[0_10px_36px_rgba(17,24,39,0.14)] dark:bg-[#2a2a2c]">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMoreOpen(false);
                ctx.onRefresh('notes');
              }}
              className="flex w-full items-center justify-center gap-2 border-b border-black/[0.04] py-3.5 text-[17px] font-medium transition active:bg-black/[0.03] disabled:opacity-40 dark:border-white/[0.06] dark:active:bg-white/[0.05]"
              style={{ color: gold }}
            >
              <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden="true" />
              换一批 TA 的备忘录
            </button>
            <button
              type="button"
              onClick={() => setMoreOpen(false)}
              className="w-full py-3.5 text-[17px] text-foreground transition active:bg-black/[0.03] dark:active:bg-white/[0.05]"
            >
              取消
            </button>
          </div>
        </div>
      </SheetShell>
      {/* v4.9.81 机主令「点击能打开看里面的内容（要单独界面，不要抽屉）」：
          备忘录详情已从 SheetShell 抽屉改为上方整页（openNote 早退分支） */}
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 天气（与机主天气 App 同款：渐变底 + 96px 大温度 + 逐小时卡 + 逐日区间条 + 详情格）
// ============================================================================

/** 天气文案 → WMO 码（拿去套 weatherGradient / weatherCodeInfo 的同款渐变与图标） */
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

function wIsNight(): boolean {
  const h = new Date().getHours();
  return h >= 19 || h < 6;
}

function WxDetailed({ icon, label, value, sub }: { icon: ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[20px] bg-white/[0.10] p-3.5 ring-1 ring-white/[0.14] backdrop-blur-2xl">
      <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-white/60">
        {icon}
        <span>{label}</span>
      </div>
      <div className="mt-2 text-[22px] font-light leading-tight tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-[12px] leading-snug text-white/60">{sub}</div>}
    </div>
  );
}

export function PeekWeatherPage({ ctx }: { ctx: PeekPageCtx }) {
  const w = ctx.pack.weather;
  const busy = ctx.busySection === 'weather';
  const bootOk = ctx.pack.createdAt > 0;
  const attempted = useRef(false);
  const placeholder = weatherIsPlaceholder(w);

  // 首次打开（旧缓存没有天气段）→ 自动补生成一次
  useEffect(() => {
    if (placeholder && bootOk && !busy && !attempted.current) {
      attempted.current = true;
      ctx.onRefresh('weather');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeholder, bootOk, busy]);

  const code = wcodeOf(w?.cond ?? '多云');
  const night = wIsNight();
  const gradient = weatherGradient(code, night);
  const { label: condLabel, Icon: CondIcon } = weatherCodeInfo(code);
  // 逐日温度区间条归一化参数（同款 from-yellow-300 to-orange-400 轨道算法）
  const dayRange = useMemo(() => {
    if (!w || w.days.length === 0) return { dMin: 0, dMax: 1, range: 1 };
    const dMin = Math.min(...w.days.map((x) => x.low));
    const dMax = Math.max(...w.days.map((x) => x.high));
    return { dMin, dMax, range: Math.max(1, dMax - dMin) };
  }, [w]);

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden text-white [text-shadow:0_1px_12px_rgba(23,49,89,0.22)]"
      style={{ backgroundImage: gradient }}
    >
      <main className="no-scrollbar flex-1 overflow-y-auto" aria-label="TA 的天气">
        <div className="px-5 pb-8 pt-[calc(54px+8px)]">
          {/* 顶部栏（同款：返回 + 城市名 + 刷新） */}
          <header className="relative flex h-[48px] flex-col items-center justify-center">
            <h1 className="max-w-[190px] truncate text-[34px] font-normal leading-none">{w?.city ?? 'TA 的城市'}</h1>
            <div className="absolute inset-y-0 left-[-10px] flex items-center">
              <button
                type="button"
                aria-label="返回主屏幕"
                onClick={ctx.onBack}
                className="flex h-11 w-11 items-center justify-center transition-opacity active:opacity-50"
              >
                <ChevronLeft className="h-[21px] w-[21px]" strokeWidth={2.2} />
              </button>
            </div>
            <div className="absolute inset-y-0 right-[-10px] flex items-center">
              <button
                type="button"
                aria-label="换一批天气"
                disabled={busy}
                onClick={() => ctx.onRefresh('weather')}
                className="p-2.5 transition-opacity active:opacity-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-[21px] w-[21px] ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} />
              </button>
            </div>
          </header>

          {placeholder && busy ? (
            <div className="flex flex-col items-center pb-10 pt-12">
              <div className="h-14 w-14 animate-pulse rounded-full bg-white/15" />
              <p className="mt-5 text-[17px] text-white/75">正在看 TA 那边的天气…</p>
            </div>
          ) : placeholder && !bootOk ? (
            <div className="mt-8 rounded-[20px] bg-white/[0.10] p-8 text-center ring-1 ring-white/[0.14] backdrop-blur-2xl">
              <p className="text-[15px] text-white/85">TA 的手机内容还没有生成成功</p>
              <button
                type="button"
                onClick={() => ctx.onRefresh('weather')}
                className="mt-4 rounded-full bg-white/[0.10] px-5 py-2 text-[14px] shadow-sm ring-1 ring-white/[0.14] backdrop-blur-xl transition active:bg-white/20"
              >
                重试
              </button>
            </div>
          ) : w && (
            <>
              {/* hero（同款 96px 大温度） */}
              <section className="flex flex-col items-center pb-8 pt-7 text-center" aria-label="当前天气">
                <div className="text-[96px] font-thin leading-none tracking-[-0.02em] tabular-nums">{w.temp}°</div>
                <div className="mt-3 flex items-center gap-1.5 text-[19px] text-white/90">
                  <CondIcon className="h-6 w-6" strokeWidth={1.5} aria-hidden="true" />
                  {w.cond || condLabel}
                </div>
                <div className="mt-1 text-[17px] text-white/80 tabular-nums">
                  最高 {w.high}° 最低 {w.low}°
                </div>
              </section>

              {/* 逐小时卡（同款横向滚动） */}
              {w.hours.length > 0 && (
                <section aria-label="逐小时预报" className="rounded-[20px] bg-white/[0.10] p-4 ring-1 ring-white/[0.14] backdrop-blur-2xl">
                  <div className="no-scrollbar -mx-4 flex gap-[18px] overflow-x-auto px-4">
                    {w.hours.map((h, i) => {
                      const hi = weatherCodeInfo(wcodeOf(h.cond));
                      const HIcon = hi.Icon;
                      return (
                        <div key={i} className="flex w-[44px] shrink-0 flex-col items-center gap-2.5">
                          <span className="whitespace-nowrap text-[13px] font-medium leading-none text-white/85">{h.when}</span>
                          <HIcon className="h-[22px] w-[22px]" strokeWidth={1.5} aria-hidden="true" />
                          <span className="text-[17px] font-medium leading-none tabular-nums">{h.temp}°</span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* 逐日卡（同款温度区间条） */}
              {w.days.length > 0 && (
                <section aria-label="逐日预报" className="mt-3 rounded-[20px] bg-white/[0.10] px-4 ring-1 ring-white/[0.14] backdrop-blur-2xl">
                  <ul className="divide-y divide-white/10">
                    {w.days.map((d, i) => {
                      const di = weatherCodeInfo(wcodeOf(d.cond));
                      const DIcon = di.Icon;
                      const left = Math.max(0, Math.min(92, ((d.low - dayRange.dMin) / dayRange.range) * 100));
                      const width = Math.max(8, Math.min(100 - left, ((d.high - d.low) / dayRange.range) * 100));
                      return (
                        <li key={i} className="flex items-center gap-3 py-[11px]">
                          <span className={`w-[44px] shrink-0 text-[17px] ${i === 0 ? 'font-semibold' : 'font-normal'}`}>{d.day}</span>
                          <DIcon className="h-[22px] w-[22px] shrink-0 text-white/95" strokeWidth={1.6} aria-hidden="true" />
                          <span className="w-[36px] shrink-0 text-right text-[17px] text-white/60 tabular-nums">{d.low}°</span>
                          <span className="relative mx-1 h-[4px] min-w-[56px] flex-1 overflow-hidden rounded-full bg-white/20">
                            <span
                              className="absolute inset-y-0 rounded-full bg-gradient-to-r from-yellow-300 to-orange-400"
                              style={{ left: `${left}%`, width: `${width}%` }}
                            />
                          </span>
                          <span className="w-[36px] shrink-0 text-[17px] tabular-nums">{d.high}°</span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {/* 详情格（同款 2×2） */}
              <section aria-label="天气详情" className="mt-3 grid grid-cols-2 gap-3">
                <WxDetailed icon={<Thermometer className="h-3 w-3" strokeWidth={2.4} />} label="体感温度" value={`${w.apparent}°`} />
                <WxDetailed icon={<Droplets className="h-3 w-3" strokeWidth={2.4} />} label="湿度" value={`${w.humidity}%`} />
                <WxDetailed icon={<Wind className="h-3 w-3" strokeWidth={2.4} />} label="风力" value={w.wind} />
                <WxDetailed icon={<Sun className="h-3 w-3" strokeWidth={2.4} />} label="今日温差" value={`${Math.max(0, w.high - w.low)}°`} sub={`${w.low}° ~ ${w.high}°`} />
              </section>

              {/* v4.9.89 机主令：天气虚构提示删除 */}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

// ============================================================================
// 主题（与机主主题 App 同款：IOSNavBar + 外观/壁纸/图标样式毛玻璃小节卡）
// ============================================================================

const TA_APPEARANCES = [
  { value: 'light', name: '浅色', desc: '明亮界面' },
  { value: 'dark', name: '深色', desc: '夜间护眼' },
  { value: 'auto', name: '自适应', desc: '跟随系统自动切换' },
] as const;

const TA_ICON_STYLES: { value: IconStyle; name: string; desc: string }[] = [
  { value: 'real', name: '真实图标', desc: '原始彩色' },
  { value: 'glass', name: '毛玻璃图标', desc: '磨砂粗线条' },
  { value: 'liquid', name: '液态透明', desc: '透明玻璃' },
];

function hashOf(id: string, salt: number): number {
  let h = salt;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

/** 外观缩略手机（照抄真主题 App 的 AppearanceThumb） */
function TaAppearanceThumb({ variant }: { variant: 'light' | 'dark' | 'auto' }) {
  const bg =
    variant === 'auto'
      ? 'linear-gradient(135deg,#F2F2F7 49.5%,#1C1C1E 50.5%)'
      : variant === 'light'
        ? '#F2F2F7'
        : '#1C1C1E';
  const dot =
    variant === 'auto' ? '#8E8E93' : variant === 'light' ? '#C7C7CC' : 'rgba(255,255,255,0.55)';
  return (
    <span
      aria-hidden="true"
      className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-white/60 shadow-[0_2px_6px_rgba(0,0,0,0.25)] ring-1 ring-white/70 dark:bg-white/[0.08] dark:ring-white/[0.1]"
      style={{ background: variant === 'auto' ? bg : undefined, backgroundColor: variant === 'auto' ? undefined : bg }}
    >
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dot }} />
    </span>
  );
}

export function PeekThemesPage({ ctx }: { ctx: PeekPageCtx }) {
  /* v4.9.89 机主令「主题里让用户可以选择图标还有外观」：选择真生效（深色 = TA 屏内 dark 类 /
   * 图标 = 主屏图标按 TA 的样式渲染）+ kv 按联系人持久化，重进 TA 的手机还记得 */
  const [appearance, setAppearance] = useState<'light' | 'dark' | 'auto'>(
    ctx.look?.appearance ?? (['light', 'dark', 'auto'][hashOf(ctx.contact.id, 7) % 3] as 'light' | 'dark' | 'auto'),
  );
  const [iconStyle, setIconStyle] = useState<IconStyle>(ctx.look?.iconStyle ?? TA_ICON_STYLES[hashOf(ctx.contact.id, 13) % 3].value);
  const applyLook = (patch: { appearance?: 'light' | 'dark' | 'auto'; iconStyle?: IconStyle }) => {
    const next = { appearance: patch.appearance ?? appearance, iconStyle: patch.iconStyle ?? iconStyle };
    setAppearance(next.appearance);
    setIconStyle(next.iconStyle);
    try {
      savePeekLook(ctx.contact.id, next);
    } catch { /* kv 异常不阻塞 */ }
    ctx.onLookChange?.(next);
  };
  /** 机主上传壁纸的标记 desc（「恢复」按钮按它判断） */
  const UPLOADED_DESC = '机主上传';
  const uploaded = ctx.wall?.desc === UPLOADED_DESC && !!ctx.wall?.src;
  /** v4.9.88：锁屏单独传过图（与主屏互不影响） */
  const lockUploaded = ctx.wall?.lockDesc === UPLOADED_DESC && !!ctx.wall?.lockSrc;
  const fileRef = useRef<HTMLInputElement | null>(null);
  const lockFileRef = useRef<HTMLInputElement | null>(null);

  /** v4.9.80 机主令「TA 的壁纸可以从手机上传」：从机主手机选图，缩到最长边 1280 的
   *  JPEG dataURL（巨图防撑爆 IndexedDB）；v4.9.88 起主屏/锁屏各传各的（cb 决定落到哪个槽） */
  const pickImage = (e: ChangeEvent<HTMLInputElement>, cb?: (src: string) => void) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f || !f.type.startsWith('image/') || !cb) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || '');
      if (!url) return;
      const img = new window.Image();
      img.onload = () => {
        const max = 1280;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        if (scale >= 1) { cb(url); return; }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const g = canvas.getContext('2d');
        if (!g) { cb(url); return; }
        g.drawImage(img, 0, 0, canvas.width, canvas.height);
        try { cb(canvas.toDataURL('image/jpeg', 0.86)); }
        catch { cb(url); }
      };
      img.onerror = () => cb(url);
      img.src = url;
    };
    reader.readAsDataURL(f);
  };
  const onPickHomeWall = (e: ChangeEvent<HTMLInputElement>) => pickImage(e, (src) => ctx.onWallUpload?.(src));
  const onPickLockWall = (e: ChangeEvent<HTMLInputElement>) => pickImage(e, (src) => ctx.onLockWallUpload?.(src));

  const groupCard = 'mx-4 overflow-hidden rounded-[20px] bg-white/60 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]';
  const sectionTitle = 'mb-2 mt-6 px-8 text-[13px] text-muted-foreground';

  return (
    <IOSScreen className="relative">
      <IOSNavBar
        inline
        title="主题"
        left={<BackToHome className="static!" onClick={ctx.onBack} />}
      />
      <div className="no-scrollbar flex-1 overflow-y-auto pb-10 pt-1">
        {/* 外观 */}
        <div className={sectionTitle}>外观</div>
        <div className={`${groupCard} divide-y divide-border/60`}>
          {TA_APPEARANCES.map((o) => {
            const selected = appearance === o.value;
            return (
              <button
                key={o.value}
                type="button"
                aria-pressed={selected}
                onClick={() => applyLook({ appearance: o.value })}
                className="flex w-full items-center gap-3.5 px-4 py-2.5 text-left transition-colors active:bg-muted/50"
              >
                <TaAppearanceThumb variant={o.value} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] leading-tight text-foreground">{o.name}</span>
                  <span className="mt-1 block text-[13px] leading-tight text-muted-foreground">{o.desc}</span>
                </span>
                {selected && <Check className="h-6 w-6 shrink-0 text-foreground" strokeWidth={2.4} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        {/* v4.9.89 机主令「TA 的手机当前用的是深色外观」提示删除 */}

        {/* 壁纸（v4.9.88 机主令：主屏/锁屏可分别从机主手机上传不同的图） */}
        <div className={sectionTitle}>壁纸</div>
        <div className="grid grid-cols-2 items-stretch gap-3 px-0">
          <div className="flex flex-col overflow-hidden rounded-[20px] bg-white/60 p-3 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
            <div className="flex min-h-[20px] items-center gap-1.5">
              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={2.2} aria-hidden="true" />
              <span className="text-[13px] font-semibold leading-tight text-foreground">主屏壁纸</span>
            </div>
            <div className="relative mt-2 h-[118px] w-[62px] self-center overflow-hidden rounded-[12px] border border-border/70 shadow-[0_2px_8px_rgba(0,0,0,0.18)]">
              {ctx.wall?.src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ctx.wall.src} alt="TA 的主屏壁纸" className="absolute inset-0 h-full w-full object-cover" />
              ) : (
                <div
                  className="absolute inset-0"
                  style={{ background: 'linear-gradient(160deg,#f3c9a5 0%,#e8977c 50%,#c96f66 100%)' }}
                />
              )}
              <div className="absolute inset-x-[6px] top-[6px] grid grid-cols-4 gap-[3px]" aria-hidden="true">
                {Array.from({ length: 8 }).map((_, i) => (
                  <span key={i} className="h-[9px] w-[9px] rounded-[2.5px] border border-white/40 bg-white/70" />
                ))}
              </div>
            </div>
            <p className="mt-2 line-clamp-2 text-center text-[11px] leading-none text-muted-foreground">
              {uploaded ? '机主给 TA 传的主屏壁纸' : (ctx.pack.device.wallpaper || 'TA 的主屏壁纸')}
            </p>
            <div className="mt-2 flex items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-1.5 text-[11px] font-medium text-foreground shadow-sm ring-1 ring-black/[0.06] backdrop-blur-xl transition active:scale-95 dark:bg-white/10 dark:ring-white/10"
              >
                <ImageIcon className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                从手机上传
              </button>
              {/* v4.9.89 机主令「主屏那里的恢复按钮删除」：主屏壁纸不再提供恢复按钮 */}
            </div>
          </div>
          <div className="flex flex-col overflow-hidden rounded-[20px] bg-white/60 p-3 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
            <div className="flex min-h-[20px] items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={2.2} aria-hidden="true" />
              <span className="text-[13px] font-semibold leading-tight text-foreground">锁屏壁纸</span>
            </div>
            <div className="relative mt-2 h-[118px] w-[62px] self-center overflow-hidden rounded-[12px] border border-border/70 shadow-[0_2px_8px_rgba(0,0,0,0.18)]">
              {(ctx.wall?.lockSrc ?? ctx.wall?.src) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ctx.wall?.lockSrc ?? ctx.wall?.src ?? ''} alt="TA 的锁屏壁纸" className="absolute inset-0 h-full w-full object-cover" />
              ) : (
                <div
                  className="absolute inset-0"
                  style={{ background: 'linear-gradient(160deg,#d9e4c4 0%,#a3bf8f 50%,#7d9a6a 100%)' }}
                />
              )}
              <div className="absolute inset-x-0 top-[10px] flex flex-col items-center" aria-hidden="true">
                <Lock className="h-2.5 w-2.5 text-white/80" strokeWidth={2.5} />
                <span className="mt-0.5 text-[13px] font-semibold tabular-nums text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.5)]">
                  9:41
                </span>
              </div>
            </div>
            <p className="mt-2 text-center text-[11px] leading-none text-muted-foreground">
              {lockUploaded ? '机主给 TA 传的锁屏壁纸' : '没单独传图时跟主屏同一张'}
            </p>
            <div className="mt-2 flex items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => lockFileRef.current?.click()}
                className="flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-1.5 text-[11px] font-medium text-foreground shadow-sm ring-1 ring-black/[0.06] backdrop-blur-xl transition active:scale-95 dark:bg-white/10 dark:ring-white/10"
              >
                <ImageIcon className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                从手机上传
              </button>
              {lockUploaded && (
                <button
                  type="button"
                  onClick={() => ctx.onLockWallReset?.()}
                  className="flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-1.5 text-[11px] font-medium text-[#a17207] shadow-sm ring-1 ring-black/[0.06] backdrop-blur-xl transition active:scale-95 dark:bg-white/10 dark:ring-white/10 dark:text-[#ffd35c]"
                >
                  <Sparkles className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                  恢复
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 主屏/锁屏各自的选图入口（v4.9.80 起可上传；v4.9.88 起两槽分开） */}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          aria-label="从手机上传 TA 的主屏壁纸"
          className="hidden"
          onChange={onPickHomeWall}
        />
        <input
          ref={lockFileRef}
          type="file"
          accept="image/*"
          aria-label="从手机上传 TA 的锁屏壁纸"
          className="hidden"
          onChange={onPickLockWall}
        />
        {/* v4.9.89 机主令「主屏与锁屏可以分别上传不同的图…」提示删除 */}

        {/* 图标样式 */}
        <div className={sectionTitle}>图标样式</div>
        <div className={`${groupCard} px-4 pb-4 pt-4`}>
          <div className="grid grid-cols-3 gap-2">
            {TA_ICON_STYLES.map((opt) => {
              const selected = iconStyle === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => applyLook({ iconStyle: opt.value })}
                  className="flex flex-col items-center gap-1.5 transition active:opacity-70"
                >
                  <span
                    className={`relative block h-[56px] w-[56px] overflow-hidden rounded-[14px] bg-muted shadow-[0_2px_6px_rgba(0,0,0,0.25)] transition ${
                      selected ? 'ring-[1.5px] ring-inset ring-foreground' : 'ring-1 ring-inset ring-border/60'
                    }`}
                  >
                    <AppStylePreview id="wechat" style={opt.value} />
                    {selected && (
                      <span className="absolute right-1 top-1 flex h-[14px] w-[14px] items-center justify-center rounded-full bg-foreground text-background shadow-sm">
                        <Check className="h-2 w-2" strokeWidth={4} aria-hidden="true" />
                      </span>
                    )}
                  </span>
                  <span className={`text-[11px] leading-none ${selected ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>
                    {opt.name}
                  </span>
                  <span className="text-[10px] leading-none text-muted-foreground/70">{opt.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* v4.9.89 机主令「图标与外观只在这页里看看就好…」提示删除（选择已真生效） */}
      </div>
    </IOSScreen>
  );
}

// ============================================================================
// 未点名改造的其余页（日历 / 音乐 / 联系人 / 设置 / 通用 App——维持毛玻璃胶囊卡风格）
// ============================================================================

const TAG_TONE: Record<string, string> = {
  约会: 'bg-[#f7c8c8] text-[#a24545]',
  纪念日: 'bg-[#f5dcb8] text-[#a17207]',
  工作: 'bg-[#d8e0e6] text-[#4a6470]',
  生活: 'bg-[#d8e6c8] text-[#4a7048]',
};

export function PeekEventsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack } = ctx;
  return (
    <PageShell title="日历" ctx={ctx} refresh={{ kind: 'section', section: 'events' }} subline="TA 最近的日程">
      {pack.events.length === 0 ? (
        <EmptyHint text="日程是空的" />
      ) : (
        <div className="flex flex-col gap-2.5">
          {pack.events.map((e, i) => (
            <div key={i} className={`flex items-center gap-3 rounded-[22px] p-3.5 ${GLASS_SOFT}`}>
              <div className={`flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-full ${GLASS}`}>
                <CalendarDays className="h-4 w-4 text-[#d24545]" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <p className={`truncate text-[14px] font-medium ${INK}`}>{e.what}</p>
                <p className="mt-0.5 text-[12px] text-[#7b828a] dark:text-[#a8adb2]">{e.when}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${TAG_TONE[e.tag] ?? TAG_TONE['生活']}`}>
                {e.tag}
              </span>
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
}

export function PeekSongsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack } = ctx;
  return (
    <PageShell title="音乐" ctx={ctx} refresh={{ kind: 'section', section: 'songs' }} subline="TA 的最近播放列表">
      {pack.songs.length === 0 ? (
        <EmptyHint text="TA 最近没听歌" />
      ) : (
        <div className={`flex flex-col gap-1 rounded-[22px] p-1.5 ${GLASS_SOFT}`}>
          {pack.songs.map((s, i) => (
            <div key={i} className="flex items-center gap-3 rounded-[16px] px-2.5 py-2.5 transition hover:bg-white/60 dark:hover:bg-white/10">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#f08a8a] to-[#e8619c] shadow-sm">
                <Music2 className="h-4 w-4 text-white" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <p className={`truncate text-[14px] font-medium ${INK}`}>{s.song}</p>
                <p className="truncate text-[12px] text-[#7b828a] dark:text-[#a8adb2]">{s.artist}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[12px] text-[#b0b5bb] ${GLASS}`}>{String(i + 1).padStart(2, '0')}</span>
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
}

// ============================================================================
// 联系人（v4.9.81 机主令「联系人APP要与机主手机共用一套UI」：克隆 contacts.tsx
// 大标题+搜索框+分组白卡列表+底部圆角分段 tab+详情独立页；数据 = wxChats ∪ calls ∪ sms 服务号）
// ============================================================================

type PeekContactGroup = 'family' | 'friend' | 'work' | 'other' | 'service';

const PEEK_CONTACT_GROUP_LABEL: Record<PeekContactGroup, string> = {
  family: '家人',
  friend: '朋友',
  work: '同事',
  other: '其他',
  service: '服务',
};

/** relation/名字关键词粗分（家人/朋友/同事/其他） */
function classifyPeekContact(text: string): PeekContactGroup {
  if (/妈|爸|爹|哥|姐|弟|妹|家|爷|奶|姥|婆|叔|姑|舅/.test(text)) return 'family';
  if (/闺蜜|室友|同学|朋友|死党|发小/.test(text)) return 'friend';
  if (/同事|领导|老板|老师|上司|客户/.test(text)) return 'work';
  return 'other';
}

/** 服务号判定（pack.sms 的 from 含快递/银行/运营商等标记） */
const PEEK_SERVICE_RE = /快递|物流|邮政|银行|信用|储蓄|移动|联通|电信|运营|10086|10010|10001|服务号|美团|饿了么|外卖|电影|购票|验证码|12306|车站|机场|联通营业厅/;

/** 服务号行首方瓦片（参照机主通讯录标签瓦片 WxTileIcon） */
function peekServiceTile(name: string): { bg: string; icon: ReactNode } {
  if (/快递|物流|邮政/.test(name)) return { bg: '#FF9500', icon: <Package className="h-[19px] w-[19px] text-white" strokeWidth={2.2} /> };
  if (/银行|信用|储蓄/.test(name)) return { bg: '#34C759', icon: <Landmark className="h-[19px] w-[19px] text-white" strokeWidth={2.2} /> };
  if (/移动|联通|电信|运营/.test(name)) return { bg: '#007AFF', icon: <Signal className="h-[19px] w-[19px] text-white" strokeWidth={2.2} /> };
  return { bg: '#8E8E93', icon: <Bell className="h-[19px] w-[19px] text-white" strokeWidth={2.2} /> };
}

/** v4.9.85：稳定的假手机号（按名字 hash；机主行/服务号特殊处理） */
function peekPhoneOf(name: string, isService?: boolean): string {
  if (isService) return `1069${String(hashOf(name, 71) % 1000000).padStart(6, '0')}`;
  const h = hashOf(name, 73);
  const d2 = '3458'[h % 4];
  const rest = String(100000000 + (h % 899999999));
  return `1${d2}${rest.slice(0, 2)} ${rest.slice(2, 6)} ${rest.slice(6, 9)}`;
}

/** TA 通讯录条目 */
interface PeekContactEntry {
  key: string;
  name: string;
  relation: string;
  /** v4.9.85：TA 给这位好友设的微信备注名（列表主名优先显示它） */
  remark?: string;
  group: PeekContactGroup;
  /** 服务号瓦片（service 组行首） */
  tile?: { bg: string; icon: ReactNode };
}

/** 联系人详情数据（联系人 App 与信息 App 的联系人 tab 共用详情页） */
interface PeekContactDetailData {
  name: string;
  relation: string;
  /** 机主行专用备注（旧字段；v4.9.85 详情页「备注」行改读 peerRemark） */
  remark?: string;
  /** v4.9.85：显示名（= TA 的备注名 || 本名；微信里备注代替昵称） */
  displayName?: string;
  /** v4.9.85：TA 给这位好友设的备注（基本信息「备注」行用；机主行 = pack.remark） */
  peerRemark?: string;
  calls: PeekCall[];
  /** 聊天节选（me=true = TA 发的，靠右） */
  lines: { me: boolean; text: string }[];
  isService?: boolean;
  /** v4.9.94：机主行——头像回落灰剪影（不进陌生人头像池，机主不长陌生人的脸） */
  isOwner?: boolean;
  /** 头像（机主 = ctx.ownerAvatar；缺省 = 剪影） */
  avatar?: string | null;
}

/** 详情分组卡（克隆 contacts.tsx CardGroup：小标题 + 图标 + 白卡） */
function PeekCardGroup({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-4">
      <div className="mb-1.5 flex items-center gap-1.5 px-1.5 text-[12px] font-semibold tracking-wide text-muted-foreground/80">
        {icon}
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </div>
      <div className="overflow-hidden rounded-[20px] bg-white/60 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
        {children}
      </div>
    </div>
  );
}

/** 详情信息行（克隆 contacts.tsx DetailRow） */
function PeekDetailRow({ label, value, block = false }: { label: string; value: string; block?: boolean }) {
  return (
    <div className={`flex gap-3 border-b border-border/45 px-4 py-[11px] last:border-b-0 ${block ? 'items-start' : 'items-center'}`}>
      <span className={`w-[88px] shrink-0 text-[13.5px] leading-[20px] text-muted-foreground ${block ? 'pt-[2px]' : ''}`}>{label}</span>
      <span className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-[15px] leading-[22px] ${block ? '' : 'text-right'}`}>{value}</span>
    </div>
  );
}

/** 联系人详情独立页（机主 FriendDetailPage/DetailView 风格：大头像卡 + 信息行组 +
 *  与TA的最近通话；联系人 App / 信息 App / 电话 App 共用；
 *  v4.9.84：打电话/发信息按钮变真——可替 TA 拨号（对面按人设接电话，有人会察觉）/
 *  在 TA 的微信·短信里给对方发消息；v4.9.85：主名显示 TA 设的备注名，基本信息加备注/手机号） */
function PeekContactDetailPage({
  ctx, data, onBack, msgScene = 'wx',
}: { ctx: PeekPageCtx; data: PeekContactDetailData; onBack: () => void; msgScene?: 'wx' | 'sms' }) {
  const { charName, ownerName } = ctx;
  const [toastMsg, showToast] = usePeekToast();
  /** v4.9.84：真打电话 / 真发消息的整页覆盖层 */
  const [callOpen, setCallOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  /** v4.9.86 机主行「给我发消息」进行中（防重复点） */
  const [ownerMsgBusy, setOwnerMsgBusy] = useState(false);
  const isOwnerRow = data.name === (ownerName || '机主');
  /** 给 live API 的对方上下文：TA 与对方最近的聊天行 */
  const peerCtxLines = useMemo(
    () => data.lines.map((ln) => `${ln.me ? `${charName}：「${ln.text}」` : `${data.name}：「${ln.text}」`}`),
    [charName, data.lines, data.name],
  );
  const peer: PeekPeer = { name: data.name, relation: data.relation, lines: peerCtxLines };

  /** v4.9.86 机主令「可以给我打电话」：TA 的手机拨机主号 → 机主的手机响起来（接听进电话 App 真和 TA 通话） */
  const callMeAsTa = () => {
    const ok = triggerBlockCall(
      ctx.contact,
      `${ctx.charName}突然想${ownerName || '对象'}了，随手拨了个电话过去，想听听TA的声音、说说最近的事`,
    );
    if (!ok) showToast('现在不太方便拨，稍后再试');
  };

  /** v4.9.86 机主令「可以给我发消息」：生成 TA 想发给对象的一条微信 → 投递进真实聊天（去自己的微信看） */
  const msgMeAsTa = () => {
    if (ownerMsgBusy) return;
    setOwnerMsgBusy(true);
    void (async () => {
      try {
        const text = await peekLiveToOwner(
          { contact: ctx.contact, charName, ownerName: ownerName || '机主' },
          [],
        );
        if (!text) throw new Error('TA 没想好说什么，再试一次');
        await deliverProactiveMsg('wx', ctx.contact, [text], {
          kind: 'auto',
          note: '机主在查手机里从 TA 的通讯录点了一下「发消息」',
        });
        // v4.9.87 行动日志：TA 自己发的也记一笔（by='ta'）——真实聊天里 TA 分得清哪些是自己发的
        try {
          pushPeekAction(ctx.contact.id, `TA 给你发了一条微信：“${text}”`, 'ta');
        } catch { /* 日志失败不阻塞 */ }
        showToast('TA 给你发了一条微信，去自己的微信看看吧');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '消息没发出去，再试一次');
      } finally {
        setOwnerMsgBusy(false);
      }
    })();
  };
  const callKindIcon = (kind: PeekCall['kind']) =>
    kind === 'out' ? (
      <ArrowUpRight className="h-[13px] w-[13px] text-muted-foreground" strokeWidth={2.4} />
    ) : (
      <ArrowDownLeft className={`h-[13px] w-[13px] ${kind === 'miss' ? 'text-[#FF3B30] dark:text-[#FF453A]' : 'text-[#34C759]'}`} strokeWidth={2.4} />
    );

  // ---------------- v4.9.84 覆盖层：打电话 / 发消息（整页） ----------------
  if (chatOpen) {
    return (
      <PeekPeerChatPage
        ctx={ctx}
        peer={peer}
        initialLines={data.lines}
        scene={msgScene}
        photos={ctx.pack.album.map((p) => ({ title: p.title, desc: p.desc }))}
        styleCfg={msgScene === 'wx' ? { wx: loadPeekWxStyle(ctx.contact.id), sms: { kind: 'default' as const } } : undefined}
        onBack={() => setChatOpen(false)}
      />
    );
  }

  return (
    <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      {callOpen && (
        <PeekCallScreen
          ctx={ctx}
          peer={peer}
          onEnd={() => showToast('这通电话不会留在 TA 的通话记录里，放心')}
          onClose={() => setCallOpen(false)}
        />
      )}
      <IOSNavBar
        inline
        title={data.displayName || data.name}
        left={<BackToHome className="static!" onClick={onBack} />}
      />
      <div className="min-h-0 flex-1 overflow-y-auto pb-8">
        {/* 头部：渐变底 + 大头像 + 名字 + 关系胶囊（克隆 DetailView 头部） */}
        <div className="relative flex flex-col items-center overflow-hidden pb-5 pt-2">
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[150px] bg-gradient-to-b from-muted/80 to-transparent" />
          <span
            className="relative block overflow-hidden rounded-full shadow-[0_10px_28px_rgba(0,0,0,0.16)] ring-[3px] ring-background"
            style={{ width: 108, height: 108 }}
          >
            {data.avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={data.avatar} alt={`${data.name}的头像`} className="h-full w-full object-cover" />
            ) : data.isService ? (
              <span
                className="flex h-full w-full items-center justify-center"
                style={{ backgroundColor: peekServiceTile(data.name).bg }}
                aria-hidden="true"
              >
                {peekServiceTile(data.name).icon}
              </span>
            ) : data.isOwner ? (
              <DefaultAvatar size={108} />
            ) : (
              <PeekAvatar name={data.name} size={108} />
            )}
          </span>
          <p className="mt-3 text-[24px] font-bold leading-tight">{data.displayName || data.name}</p>
          {data.displayName && data.displayName !== data.name ? (
            <p className="mt-1.5 text-[13px] text-muted-foreground">昵称：{data.name}</p>
          ) : null}
        </div>

        <div className="pb-3 pt-3" aria-hidden="true" />
        {/* 信息行组 */}
        <PeekCardGroup title="基本信息" icon={<UserRound className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />}>
          {data.peerRemark ? <PeekDetailRow label="备注" value={data.peerRemark} /> : null}
          <PeekDetailRow
            label="来源"
            value={isOwnerRow ? '微信置顶聊天' : data.isService ? '短信服务号' : '手机通讯录'}
          />
          <PeekDetailRow
            label="手机号"
            value={isOwnerRow ? (ctx.ownerPhone || peekPhoneOf(data.name, data.isService)) : peekPhoneOf(data.name, data.isService)}
          />
        </PeekCardGroup>

        {/* 与 TA 的最近通话（pack.calls 里同名项） */}
        {data.calls.length > 0 && (
          <>
            <div className="pb-3 pt-3" aria-hidden="true" />
            <PeekCardGroup title="与TA的最近通话" icon={<Phone className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />}>
              {data.calls.map((c, i) => (
                <div key={i} className="flex items-center gap-3 border-b border-border/45 px-4 py-2.5 last:border-b-0">
                  {callKindIcon(c.kind)}
                  <span className="min-w-0 flex-1 truncate text-[14.5px]">
                    {c.kind === 'miss' ? '未接来电' : c.kind === 'in' ? '呼入' : '呼出'}
                  </span>
                  <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{c.when}</span>
                </div>
              ))}
            </PeekCardGroup>
          </>
        )}

        {/* 操作行（v4.9.84 真打电话/发消息；v4.9.86 机主行也能打——TA 打给我、TA 给我发消息；
            机主号提示删除——现在真能打了；服务号仍只能看） */}
        <PeekActionButtons
          onCall={data.isService ? null : isOwnerRow ? callMeAsTa : () => setCallOpen(true)}
          onMessage={data.isService ? null : isOwnerRow ? (ownerMsgBusy ? null : msgMeAsTa) : () => setChatOpen(true)}
          hint={data.isService ? '服务号接不了电话也回不了消息' : isOwnerRow && ownerMsgBusy ? 'TA 正在打字…' : undefined}
        />
      </div>
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

export function PeekContactsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, ownerName, ownerAvatar, charName } = ctx;
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'all' | 'family' | 'friend' | 'work'>('all');
  const [detail, setDetail] = useState<PeekContactDetailData | null>(null);
  const busy = ctx.busySection === 'wxChats';
  /** 数据合成：wxChats（peer+relation）∪ calls 名字（去重、排除机主）+ sms 服务号 */
  const entries = useMemo<PeekContactEntry[]>(() => {
    const map = new Map<string, PeekContactEntry>();
    const owner = ownerName || '机主';
    for (const c of pack.wxChats) {
      if (!c.peer || c.peer === owner || map.has(c.peer)) continue;
      map.set(c.peer, {
        key: `wx-${c.peer}`,
        name: c.peer,
        relation: c.relation || '朋友',
        remark: c.remark || undefined,
        group: classifyPeekContact(`${c.relation}${c.peer}`),
      });
    }
    for (const c of pack.calls) {
      if (!c.name || c.name === owner || map.has(c.name)) continue;
      map.set(c.name, { key: `call-${c.name}`, name: c.name, relation: '通话联系人', group: 'other' });
    }
    for (const s of pack.sms) {
      if (!s.from || map.has(s.from) || !PEEK_SERVICE_RE.test(s.from)) continue;
      map.set(s.from, {
        key: `sms-${s.from}`,
        name: s.from,
        relation: '服务号',
        group: 'service',
        tile: peekServiceTile(s.from),
      });
    }
    return [...map.values()];
  }, [ownerName, pack.calls, pack.sms, pack.wxChats]);

  // ---------------- 联系人详情独立页 ----------------
  if (detail) {
    return <PeekContactDetailPage ctx={ctx} data={detail} onBack={() => setDetail(null)} />;
  }

  const q = query.trim();
  const filtered = entries.filter((e) => (!q || e.name.includes(q) || e.relation.includes(q)));
  const sections: PeekContactGroup[] =
    tab === 'all' ? ['family', 'friend', 'work', 'other', 'service'] : [tab];
  const ownerVisible = !q || (ownerName || '机主').includes(q);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      {/* v4.9.100 机主令「左上角的返回键删除，联系人标签往上移，点击联系人标签返回」：
          与备忘录同款版式——大标题「联系人」提到最上（贴状态栏），点标题即回 TA 主屏；
          右上保留换一批；搜索框紧贴标题下 */}
      <div className="shrink-0 bg-[#F7F7F8] px-4 pt-[54px] backdrop-blur-xl dark:bg-background">
        <div className="flex items-end justify-between">
          <button
            type="button"
            aria-label="返回主屏幕"
            data-testid="peek-contacts-back"
            onClick={ctx.onBack}
            className="-ml-1 active:opacity-60"
          >
            <div className="text-[30px] font-bold leading-tight tracking-tight text-foreground">联系人</div>
          </button>
          <button
            type="button"
            aria-label="换一批联系人"
            disabled={busy}
            onClick={() => ctx.onRefresh('wxChats')}
            className="mb-1.5 flex items-center justify-center rounded-full bg-[#007AFF]/10 px-3 py-[7px] text-[#007AFF] transition-all active:scale-95 disabled:opacity-50 dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]"
          >
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} />
          </button>
        </div>
        <div className={`pb-1 text-[13px] ${MUTED_META_CLS}`}>
          {charName || 'TA'} 的通讯录 · {entries.length} 位
        </div>
      </div>
      {/* 搜索框 */}
      <div className="shrink-0 bg-[#F7F7F8] px-4 pb-2 dark:bg-background">
        <div className="flex h-[36px] items-center gap-1.5 rounded-[10px] bg-muted px-2.5">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索"
            aria-label="搜索联系人"
            className="w-full bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setQuery('')}
              className="shrink-0 text-muted-foreground transition active:scale-90"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {/* 分组白卡列表（v4.9.83：底部悬浮胶囊导航让位） */}
      <div className="min-h-0 flex-1 overflow-y-auto pb-[104px]">
        {/* 机主置顶卡（主名 = TA 给机主设的备注名；v4.9.86 不再描边/不挂「TA 的对象」标签） */}
        {ownerVisible && (
          <div className="mx-4 mb-3 mt-1 overflow-hidden rounded-[20px] bg-white/60 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
            <button
              type="button"
              aria-label={`查看${ownerName || '机主'}`}
              onClick={() =>
                setDetail({
                  name: ownerName || '机主',
                  displayName: pack.remark || ownerName || '机主',
                  relation: 'TA 的对象',
                  peerRemark: pack.remark || '（还没设置）',
                  calls: pack.calls.filter((c) => c.name === (ownerName || '机主')),
                  lines: [],
                  avatar: ownerAvatar,
                  isOwner: true,
                })
              }
              className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors active:bg-muted/60"
            >
              {ownerAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ownerAvatar} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
              ) : (
                <DefaultAvatar size={44} className="shrink-0" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-medium leading-tight">{pack.remark || ownerName || '机主'}</span>
                <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
                  {ownerName || '机主'}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50" aria-hidden="true" />
            </button>
          </div>
        )}
        {/* 各分组一张白卡 */}
        {sections.map((g) => {
          const rows = filtered.filter((e) => e.group === g);
          if (rows.length === 0) return null;
          return (
            <div
              key={g}
              className="mx-4 mb-3 overflow-hidden rounded-[20px] bg-white/60 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]"
            >
              <p className="px-3.5 pb-1 pt-2.5 text-[12px] font-medium text-muted-foreground">
                {PEEK_CONTACT_GROUP_LABEL[g]} · {rows.length} 人
              </p>
              <div className="pb-1">
                {rows.map((e) => (
                  <button
                    key={e.key}
                    type="button"
                    aria-label={`查看${e.name}`}
                    onClick={() =>
                      setDetail({
                        name: e.name,
                        displayName: e.remark || e.name,
                        peerRemark: e.remark,
                        relation: e.relation,
                        calls: pack.calls.filter((c) => c.name === e.name),
                        lines: (pack.wxChats.find((c) => c.peer === e.name)?.lines ?? []).slice(0, 4),
                        isService: e.group === 'service',
                      })
                    }
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors active:bg-muted/60"
                  >
                    {e.tile ? (
                      <WxTileIcon bg={e.tile.bg}>{e.tile.icon}</WxTileIcon>
                    ) : (
                      <PeekAvatar name={e.name} size={44} />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-medium leading-tight">{e.remark || e.name}</span>
                      {e.remark ? (
                        <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">{e.name}</span>
                      ) : null}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        {/* 空态卡 */}
        {filtered.length === 0 && (
          <div className="px-6 py-12 text-center">
            <p className="text-[15px] font-medium text-muted-foreground">
              {q ? `没有叫「${q}」的联系人` : tab === 'all' ? 'TA 的通讯录还是空的' : `TA 还没有${PEEK_CONTACT_GROUP_LABEL[tab]}分组里的联系人`}
            </p>
            <p className="mt-1 text-[13px] text-muted-foreground/70">点右上角图标给 TA 换一拨亲友</p>
          </div>
        )}
      </div>
      {/* 底部圆角分段 tab（v4.9.83 机主令「联系人再美化 iOS风格蓝色 + 底部tab悬浮」：
          脱离 border-t 底栏改毛玻璃悬浮胶囊，选中 iOS 蓝 #007AFF） */}
      <nav
        role="tablist"
        aria-label="联系人分组"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center pb-[max(12px,env(safe-area-inset-bottom))]"
      >
        <div className="pointer-events-auto mx-4 flex w-full max-w-[400px] rounded-full border border-white/70 bg-white/75 p-[3px] shadow-[0_8px_30px_rgba(17,24,39,0.18)] backdrop-blur-2xl dark:border-white/10 dark:bg-white/10">
          {([['all', '全部'], ['family', '家人'], ['friend', '朋友'], ['work', '同事']] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`h-[32px] flex-1 rounded-full text-[13px] font-semibold tracking-wide transition-all active:scale-95 ${
                tab === key
                  ? 'bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.4)] dark:bg-[#0A84FF]'
                  : 'text-muted-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

/** 通用 App 内容页（主屏其余 App 全走这里） */
// ============================================================================
// 文件（v4.9.89 机主令「文件APP再美化一下，iOS风格」：iOS 文件 App 同款观感——
//     浅灰底 + 白卡列表 + 蓝色文件图标 + 「最近项目 / 浏览」底栏 + 浏览页文件夹宫格 +
//     点行开详情抽屉看全文；数据 = pack.apps.files（TA 存的文件，按人设生成））
// ============================================================================

export function PeekFilesPage({ ctx }: { ctx: PeekPageCtx }) {
  const cards = ctx.pack.apps?.files ?? [];
  const attempted = useRef(false);
  const busy = ctx.busyApp === 'files';
  const bootOk = ctx.pack.createdAt > 0;
  const [tab, setTab] = useState<'recents' | 'browse'>('recents');
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (cards.length > 0 || busy || attempted.current || !bootOk) return;
    attempted.current = true;
    ctx.onRefreshApp('files');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, bootOk, cards.length]);

  /** 文件夹 = 卡片 tag 归类（未打 tag 的归「未整理」） */
  const folders = useMemo(() => {
    const m = new Map<string, number>();
    cards.forEach((c) => {
      const key = c.tag?.trim() || '未整理';
      m.set(key, (m.get(key) ?? 0) + 1);
    });
    return Array.from(m.entries());
  }, [cards]);

  const rows = useMemo(() => {
    const q = query.trim();
    return cards
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => !q || c.title.includes(q))
      .filter(({ c }) => !folder || (c.tag?.trim() || '未整理') === folder);
  }, [cards, folder, query]);

  const isFolderTitle = (t: string) => /(文件夹|目录|收藏|合集)$/.test(t.trim());
  const RowIcon = (t: string) => (isFolderTitle(t) ? Folder : FileText);
  const listCard = 'mx-4 overflow-hidden rounded-[12px] bg-white shadow-[0_1px_4px_rgba(17,24,39,0.05)] dark:bg-[#1C1C1E]';

  /* v4.9.90 机主令「文件APP点击文件进入新的页面，单独的页面」：详情整页替代抽屉——
   * iOS 文件同款观感：白卡居中大图标 + 文件名/元信息 + 全文内容卡 */
  if (openIdx !== null && cards[openIdx]) {
    const c = cards[openIdx];
    const DIc = RowIcon(c.title);
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col bg-[#F2F2F7] text-foreground dark:bg-black">
        <IOSNavBar
          inline
          title="文件"
          left={<BackToHome className="static!" onClick={() => setOpenIdx(null)} />}
        />
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-8 pt-4">
          <div className="mx-auto w-full max-w-[520px] rounded-[16px] bg-white p-5 text-center shadow-[0_1px_4px_rgba(17,24,39,0.06)] dark:bg-[#1C1C1E]">
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-[14px] bg-[#007AFF]/10 text-[#007AFF] dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]">
              <DIc className="h-8 w-8" strokeWidth={1.7} aria-hidden="true" />
            </span>
            <h1 className="mt-3 break-words text-[17px] font-semibold leading-snug">{c.title}</h1>
            <p className="mt-1 text-[12px] text-muted-foreground">{[c.tag, c.when].filter(Boolean).join(' · ') || '文件'}</p>
          </div>
          <div className="mx-auto mt-3 w-full max-w-[520px] rounded-[16px] bg-white px-5 py-4 shadow-[0_1px_4px_rgba(17,24,39,0.06)] dark:bg-[#1C1C1E]">
            <p className="text-[11px] font-medium tracking-wide text-muted-foreground/70">内容</p>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">{c.text}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full flex-col bg-[#F2F2F7] text-foreground dark:bg-black">
      <IOSNavBar
        inline
        title="文件"
        left={<BackToHome className="static!" onClick={ctx.onBack} />}
        right={
          <GlassButton
            aria-label="换一批文件"
            disabled={busy}
            onClick={() => ctx.onRefreshApp('files')}
            className="flex h-9 w-9 items-center justify-center rounded-full"
          >
            <RefreshCw className={`h-5 w-5 ${busy ? 'animate-spin' : ''}`} strokeWidth={1.9} />
          </GlassButton>
        }
      />
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto pb-[92px]">
        {/* 搜索框（iOS 同款灰胶囊） */}
        <div className="shrink-0 px-4 pb-2 pt-2">
          <div className="flex h-[36px] items-center gap-1.5 rounded-[10px] bg-muted px-2.5">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索"
              aria-label="搜索文件"
              className="w-full bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
            />
            {query && (
              <button type="button" aria-label="清空搜索" onClick={() => setQuery('')} className="shrink-0 text-muted-foreground transition active:scale-90">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {cards.length === 0 ? (
          busy ? (
            <div className="flex flex-col gap-2.5 px-4" aria-label="正在生成内容">
              {[0, 1, 2].map((i) => (
                <div key={i} className={`h-[62px] animate-pulse rounded-[12px] bg-black/[0.06] dark:bg-white/[0.08]`} />
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 px-10 pt-24 text-center">
              <Folder className="h-12 w-12 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-[16px] font-semibold">没有文件</p>
              <p className="text-[13px] text-muted-foreground">点右上角刷新按钮给 TA 生成一批</p>
            </div>
          )
        ) : tab === 'recents' || folder ? (
          <>
            {/* 列表头：最近项目 / 文件夹名 */}
            <div className="flex items-center gap-2 px-5 pb-1.5 pt-1 text-[13px] font-medium text-muted-foreground">
              {folder ? (
                <button type="button" aria-label="返回浏览" onClick={() => setFolder(null)} className="-ml-1 flex items-center gap-0.5 text-[#007AFF] transition active:opacity-60">
                  <ChevronLeft className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                  浏览
                </button>
              ) : null}
              <span>{folder ?? '最近项目'}</span>
              <span className="tabular-nums">{rows.length} 个项目</span>
            </div>
            {rows.length === 0 ? (
              <p className="px-6 py-10 text-center text-[14px] text-muted-foreground">这里没有匹配的文件</p>
            ) : (
              <div className={listCard}>
                {rows.map(({ c, i }, k) => {
                  const Ic = RowIcon(c.title);
                  return (
                    <button
                      key={i}
                      type="button"
                      aria-label={`打开 ${c.title}`}
                      onClick={() => setOpenIdx(i)}
                      className="relative flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors active:bg-black/[0.05] dark:active:bg-white/[0.07]"
                    >
                      {k > 0 && <span aria-hidden="true" className="absolute inset-x-4 top-0 h-px bg-black/[0.06] dark:bg-white/[0.08]" />}
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[8px] bg-[#007AFF]/10 text-[#007AFF] dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]">
                        <Ic className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium leading-tight">{c.title}</span>
                        <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">
                          {[c.tag, c.when].filter(Boolean).join(' · ') || '文件'}
                        </span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <>
            {/* 浏览页：我的 iPhone 存储卡 + 文件夹宫格 */}
            <div className={`${listCard} mt-1 flex items-center gap-3 px-4 py-3`}>
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[10px] bg-[#8E8E93]/15 text-foreground">
                <Smartphone className="h-6 w-6 text-foreground/70" strokeWidth={1.8} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold leading-tight">{ctx.charName} 的 iPhone</span>
                <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">{ctx.pack.device.storage}</span>
              </span>
            </div>
            <div className="px-5 pb-1.5 pt-3 text-[13px] font-medium text-muted-foreground">位置</div>
            <div className="grid grid-cols-2 gap-3 px-4">
              {folders.map(([name, count]) => (
                <button
                  key={name}
                  type="button"
                  aria-label={`打开文件夹 ${name}`}
                  onClick={() => setFolder(name)}
                  className="flex items-center gap-3 rounded-[12px] bg-white px-3.5 py-3 text-left shadow-[0_1px_4px_rgba(17,24,39,0.05)] transition active:scale-[0.98] dark:bg-[#1C1C1E]"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[8px] bg-[#007AFF]/10 text-[#007AFF] dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]">
                    <Folder className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium leading-tight">{name}</span>
                    <span className="mt-0.5 block text-[12px] tabular-nums text-muted-foreground">{count} 个项目</span>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

      </div>

      {/* 底栏（iOS 文件同款：浏览 / 最近项目） */}
      <nav
        aria-label="文件分区"
        className="absolute inset-x-0 bottom-0 z-20 flex shrink-0 border-t border-black/[0.08] bg-white/85 pb-[max(10px,env(safe-area-inset-bottom))] pt-2 backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#1C1C1E]/85"
      >
        {([['browse', '浏览', Folder], ['recents', '最近项目', Clock]] as const).map(([key, label, Ic]) => {
          const active = tab === key && !(key === 'browse' && folder);
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setTab(key);
                setFolder(null);
              }}
              className={`flex flex-1 flex-col items-center gap-0.5 ${active ? 'text-[#007AFF] dark:text-[#0A84FF]' : 'text-muted-foreground'}`}
            >
              <Ic className="h-[22px] w-[22px]" strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" />
              <span className="text-[10px] font-medium">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export function PeekGenericAppPage({
  ctx, appId, title,
}: { ctx: PeekPageCtx; appId: string; title: string }) {
  const cards = ctx.pack.apps?.[appId] ?? [];
  const attempted = useRef(false);
  const busy = ctx.busyApp === appId;
  const bootOk = ctx.pack.createdAt > 0;
  /** v4.9.80 机主令「点击能打开看里面的内容」：点卡片开底部详情抽屉看全文 */
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  useEffect(() => {
    if (cards.length > 0 || busy || attempted.current || !bootOk) return;
    attempted.current = true;
    ctx.onRefreshApp(appId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, cards.length, busy, bootOk]);

  return (
    <PageShell
      title={title}
      ctx={ctx}
      refresh={{ kind: 'app', appId }}
      subline={`TA 的${title} · 点开任一条可看全部内容`}
    >
      {cards.length === 0 ? (
        busy ? (
          <div className="flex flex-col gap-2.5" aria-label="正在生成内容">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={`rounded-[22px] p-4 ${GLASS_SOFT}`}>
                <div className="flex items-center justify-between">
                  <span className="h-3.5 w-2/5 animate-pulse rounded-full bg-black/10 dark:bg-white/15" />
                  <span className="h-3 w-10 animate-pulse rounded-full bg-black/10 dark:bg-white/15" />
                </div>
                <span className="mt-2.5 block h-3 w-full animate-pulse rounded-full bg-black/[0.07] dark:bg-white/10" />
                <span className="mt-1.5 block h-3 w-3/5 animate-pulse rounded-full bg-black/[0.07] dark:bg-white/10" />
              </div>
            ))}
            <p className={`mt-1 flex items-center justify-center gap-1.5 text-[12px] ${INK_SOFT}`}>
              <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
              正在翻 TA 的{title}…
            </p>
          </div>
        ) : bootOk ? (
          <EmptyHint text={`还没翻到 TA 的${title}内容（上次生成可能失败了）`} />
        ) : (
          <div className={`mt-10 rounded-[22px] px-6 py-8 text-center text-[13px] ${GLASS_SOFT} ${INK_SOFT}`}>
            TA 的手机内容还没有生成成功
            <div className="mt-1 text-[11px]">先回到 TA 的主屏，点「重新生成 TA 的手机内容」再来</div>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-2.5">
          {cards.map((c, i) => (
            <button
              key={i}
              type="button"
              aria-label={`查看 ${c.title}`}
              onClick={() => setOpenIdx(i)}
              className={`rounded-[22px] p-4 text-left transition active:scale-[0.98] ${GLASS_SOFT}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <h3 className={`min-w-0 flex-1 truncate text-[14px] font-semibold ${INK}`}>{c.title}</h3>
                {c.when ? (
                  <span className="shrink-0 rounded-full bg-black/[0.04] px-2 py-0.5 text-[10.5px] text-[#9aa0a6] dark:bg-white/10">{c.when}</span>
                ) : null}
              </div>
              <p className="mt-1.5 line-clamp-3 break-words text-[13.5px] leading-relaxed text-[#5b6167] dark:text-[#a8adb2]">{c.text}</p>
              {c.tag ? (
                <span className="mt-2 inline-block rounded-full bg-white/80 px-2.5 py-0.5 text-[10.5px] font-medium text-[#7b828a] shadow-sm dark:bg-white/10 dark:text-[#a8adb2]">
                  {c.tag}
                </span>
              ) : null}
            </button>
          ))}

          {/* v4.9.80 机主令「点击能打开看里面的内容」：详情抽屉看全文 */}
          <SheetShell open={openIdx !== null} onClose={() => setOpenIdx(null)} ariaLabel={`${title}详情`}>
            <div className="mx-2 pb-[calc(14px+env(safe-area-inset-bottom))]">
              <div className="max-h-[70vh] overflow-y-auto rounded-[16px] bg-white px-4 py-4 shadow-[0_10px_36px_rgba(17,24,39,0.14)] dark:bg-[#2a2a2c]">
                {openIdx !== null && cards[openIdx] && (
                  <>
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="text-[18px] font-semibold text-foreground">{cards[openIdx].title}</h3>
                      <span className="shrink-0 text-[12px] text-muted-foreground">{cards[openIdx].when || '最近'}</span>
                    </div>
                    {cards[openIdx].tag ? (
                      <span className="mt-2 inline-block rounded-full bg-black/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-[#7b828a] dark:bg-white/10 dark:text-[#a8adb2]">
                        {cards[openIdx].tag}
                      </span>
                    ) : null}
                    <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">
                      {cards[openIdx].text}
                    </p>
                    <button
                      type="button"
                      onClick={() => setOpenIdx(null)}
                      className="mt-4 w-full rounded-[14px] bg-white py-2.5 text-[16px] font-medium text-[#c98d4a] ring-1 ring-black/[0.04] transition active:bg-black/[0.02] dark:bg-[#2a2a2c] dark:ring-white/[0.08] dark:active:bg-white/[0.05]"
                    >
                      完成
                    </button>
                  </>
                )}
              </div>
            </div>
          </SheetShell>
        </div>
      )}
    </PageShell>
  );
}

// ---------------- 五游戏专属界面（v4.9.93 机主令「查手机里面的五游戏再美化一下，
//     点击要单独的界面」：五个游戏不再开「通用战绩内容页」，各开一副游戏本体样式的
//     全屏专属界面——游戏主题渐变底 + 游戏场景主视觉（跳一跳平台棋子起跳 / 斗地主地主徽
//     扑克扇 / 五子棋连五金环棋盘 / 你画我猜手绘涂鸦纸 / 谁是卧底夜幕金面具）+ 战绩数据条
//     （按联系人哈希稳定）+ TA 的战绩卡（沿用 v4.9.92 主题色卡与详情抽屉；懒生成/换一批/
//     busy 骨架/空态逻辑原样保留；副题沿用 v4.9.92 文案口径） ----------------

/* ---------- 五个游戏的本体场景（纯展示主视觉；各 168px 圆角横幅） ---------- */

/** 跳一跳：三个错落平台 + 立在中台的棋子 + 起跳虚线弧 + 得分浮标 */
function JumpJumpScene() {
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <svg viewBox="0 0 320 168" className="h-full w-full">
        <ellipse cx="52" cy="34" rx="34" ry="12" fill="#ffffff" opacity="0.75" />
        <ellipse cx="268" cy="22" rx="26" ry="9" fill="#ffffff" opacity="0.6" />
        <ellipse cx="196" cy="46" rx="20" ry="7" fill="#ffffff" opacity="0.5" />
        <rect x="18" y="128" width="72" height="20" rx="7" fill="#2f6bdf" />
        <rect x="18" y="128" width="72" height="6" rx="3" fill="#4c8cf0" />
        <rect x="126" y="100" width="64" height="18" rx="6" fill="#245ecb" />
        <rect x="126" y="100" width="64" height="5" rx="2.5" fill="#3f7ce6" />
        <rect x="230" y="70" width="60" height="17" rx="6" fill="#1b4fb8" />
        <rect x="230" y="70" width="60" height="5" rx="2.5" fill="#3169d6" />
        <ellipse cx="158" cy="99" rx="11" ry="4.5" fill="#101c3a" opacity="0.22" />
        <path d="M150 96 C150 84 152 78 158 78 C164 78 166 84 166 96 Z" fill="#f2f6ff" stroke="#9db6e4" strokeWidth="1.5" />
        <circle cx="158" cy="76" r="6.5" fill="#f2f6ff" stroke="#9db6e4" strokeWidth="1.5" />
        <path d="M169 70 C198 32 240 38 256 60" stroke="#ffffff" strokeWidth="2" strokeDasharray="4 6" fill="none" opacity="0.9" strokeLinecap="round" />
        <rect x="198" y="12" rx="11" width="52" height="22" fill="#ffffff" opacity="0.92" />
        <text x="224" y="28" textAnchor="middle" fontSize="13" fontWeight="700" fill="#2f6bdf">+2</text>
      </svg>
    </div>
  );
}

/** 斗地主：三张扑克扇 + 金色「地主」徽 + 欢乐豆浮签 */
function DdzScene() {
  const card = (rot: number, suit: string, rank: string, red: boolean) => (
    <span
      className="absolute left-1/2 top-[32px] flex h-[104px] w-[72px] -translate-x-1/2 flex-col items-center justify-center rounded-[10px] bg-[#f8faf4] shadow-[0_10px_22px_rgba(0,0,0,0.35)] ring-1 ring-black/10"
      style={{ transform: `translateX(-50%) rotate(${rot}deg)` }}
    >
      <span className="text-[30px] font-black leading-none" style={{ color: red ? '#d92b2b' : '#22262b' }}>{suit}</span>
      <span className="mt-1 text-[15px] font-bold" style={{ color: red ? '#d92b2b' : '#22262b' }}>{rank}</span>
    </span>
  );
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <span className="absolute left-1/2 top-[12px] z-10 -translate-x-1/2 rounded-full bg-gradient-to-b from-[#ffd76b] to-[#e8a821] px-3 py-1 text-[12px] font-black text-[#5b3a12] shadow-[0_3px_10px_rgba(0,0,0,0.3)]">
        地主
      </span>
      {card(-14, '♥', 'A', true)}
      {card(0, '♠', 'K', false)}
      {card(14, '♦', 'Q', true)}
      <span className="absolute bottom-[14px] left-1/2 -translate-x-1/2 rounded-full bg-black/35 px-3.5 py-1 text-[12px] font-bold tabular-nums text-[#ffd76b] backdrop-blur-sm">
        欢乐豆 +5200
      </span>
    </div>
  );
}

/** 五子棋：木纹棋盘 + 黑方连五一排（金环高亮）+ 散落的白子 */
function GomokuScene() {
  const stones: { x: number; y: number; black: boolean; win?: boolean }[] = [
    { x: 2, y: 5, black: true, win: true },
    { x: 3, y: 5, black: true, win: true },
    { x: 4, y: 5, black: true, win: true },
    { x: 5, y: 5, black: true, win: true },
    { x: 6, y: 5, black: true, win: true },
    { x: 4, y: 2, black: false },
    { x: 6, y: 3, black: false },
    { x: 3, y: 7, black: false },
    { x: 7, y: 5, black: false },
    { x: 2, y: 1, black: false },
  ];
  const gx = (x: number) => 86 + x * 18;
  const gy = (y: number) => 32 + y * 13;
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <svg viewBox="0 0 320 168" className="h-full w-full">
        <rect x="70" y="16" width="180" height="136" rx="10" fill="#e9c68c" stroke="#c9a15e" strokeWidth="3" />
        <rect x="76" y="22" width="168" height="124" rx="6" fill="#eed7a4" />
        {Array.from({ length: 9 }, (_, i) => (
          <g key={i}>
            <line x1={gx(i)} y1={gy(0)} x2={gx(i)} y2={gy(8)} stroke="#a97f3d" strokeWidth="1" opacity="0.7" />
            <line x1={gx(0)} y1={gy(i)} x2={gx(8)} y2={gy(i)} stroke="#a97f3d" strokeWidth="1" opacity="0.7" />
          </g>
        ))}
        <circle cx={gx(4)} cy={gy(4)} r="3" fill="#a97f3d" opacity="0.85" />
        {stones.map((st, i) => (
          <g key={i}>
            {st.win ? <circle cx={gx(st.x)} cy={gy(st.y)} r="10" fill="none" stroke="#e8a821" strokeWidth="2.5" /> : null}
            <circle cx={gx(st.x)} cy={gy(st.y)} r="7.5" fill={st.black ? '#23262b' : '#ffffff'} stroke={st.black ? '#000000' : '#c9c9ce'} strokeWidth="1" />
            <circle cx={gx(st.x) - 2.5} cy={gy(st.y) - 2.5} r="2" fill="#ffffff" opacity={st.black ? 0.35 : 0.9} />
          </g>
        ))}
      </svg>
      <span className="absolute bottom-[10px] right-[14px] rounded-full bg-[#5b3a12]/12 px-2.5 py-1 text-[10.5px] font-bold text-[#5b3a12]">
        黑棋连五 · 胜
      </span>
    </div>
  );
}

/** 你画我猜：画纸卡（格纹 + 手绘太阳/小房/山丘/笑脸）+ 胶带贴角 + 调色盘圆点 */
function DrawGuessScene() {
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <span className="absolute left-[26px] top-[6px] z-10 h-[16px] w-[54px] -rotate-6 rounded-[2px] bg-[#ffe9a8]/90 shadow-sm" />
      <span className="absolute right-[26px] top-[6px] z-10 h-[16px] w-[54px] rotate-3 rounded-[2px] bg-[#ffe9a8]/90 shadow-sm" />
      <div className="absolute inset-x-[24px] top-[14px] bottom-[26px] -rotate-1 overflow-hidden rounded-[6px] bg-[#fffdf6] shadow-[0_10px_24px_rgba(120,70,20,0.18)] ring-1 ring-black/5">
        <svg viewBox="0 0 272 118" className="h-full w-full">
          {Array.from({ length: 9 }, (_, i) => (
            <line key={'v' + i} x1={30 * (i + 1)} y1="0" x2={30 * (i + 1)} y2="118" stroke="#dce8f5" strokeWidth="1" />
          ))}
          {Array.from({ length: 4 }, (_, i) => (
            <line key={'h' + i} x1="0" y1={29 * (i + 1)} x2="272" y2={29 * (i + 1)} stroke="#dce8f5" strokeWidth="1" />
          ))}
          <circle cx="42" cy="30" r="12" fill="none" stroke="#f5a623" strokeWidth="2.5" strokeLinejoin="round" />
          {Array.from({ length: 8 }, (_, i) => {
            const a = (i * Math.PI) / 4;
            return (
              <line
                key={'ray' + i}
                x1={42 + Math.cos(a) * 16}
                y1={30 + Math.sin(a) * 16}
                x2={42 + Math.cos(a) * 22}
                y2={30 + Math.sin(a) * 22}
                stroke="#f5a623"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            );
          })}
          <path d="M96 76 L96 48 L124 30 L152 48 L152 76 Z" fill="none" stroke="#e8617c" strokeWidth="2.5" strokeLinejoin="round" />
          <rect x="112" y="56" width="24" height="20" fill="none" stroke="#e8617c" strokeWidth="2.5" />
          <path d="M180 84 C190 66 208 62 222 70 C232 76 240 82 246 84" fill="none" stroke="#34C759" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="214" cy="38" r="14" fill="none" stroke="#5856D6" strokeWidth="2.5" />
          <circle cx="209" cy="35" r="1.8" fill="#5856D6" />
          <circle cx="219" cy="35" r="1.8" fill="#5856D6" />
          <path d="M207 43 C210 47 218 47 221 43" fill="none" stroke="#5856D6" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      </div>
      <span className="absolute bottom-[4px] left-1/2 flex -translate-x-1/2 items-center gap-2">
        {['#e8617c', '#f5a623', '#34C759', '#5856D6', '#22262b'].map((c) => (
          <span key={c} className="h-[9px] w-[9px] rounded-full ring-1 ring-black/10" style={{ background: c }} />
        ))}
      </span>
    </div>
  );
}

/** 谁是卧底：夜幕 + 月亮柔光 + 错落问号 + 居中金面具 */
function UndercoverScene() {
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <span className="absolute right-[34px] top-[16px] h-[44px] w-[44px] rounded-full bg-[#fff6d8] opacity-90 blur-[1px] shadow-[0_0_34px_rgba(255,240,200,0.5)]" />
      <span className="absolute left-[30px] top-[24px] rotate-[-12deg] text-[26px] font-black text-white/25">?</span>
      <span className="absolute left-[76px] bottom-[22px] rotate-[10deg] text-[18px] font-black text-white/20">?</span>
      <span className="absolute right-[92px] top-[52px] rotate-[14deg] text-[14px] font-black text-white/15">?</span>
      <span className="absolute right-[54px] bottom-[30px] rotate-[-8deg] text-[22px] font-black text-white/20">?</span>
      <span className="absolute left-1/2 top-1/2 grid h-[84px] w-[84px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-gradient-to-br from-[#ffd76b]/25 to-[#e8a821]/10 ring-2 ring-[#ffd76b]/50 shadow-[0_0_44px_rgba(255,215,107,0.35)]">
        <VenetianMask className="h-[42px] w-[42px] text-[#ffd76b]" strokeWidth={1.6} />
      </span>
    </div>
  );
}

/** 海龟汤：深夜汤馆——汤锅 + 三缕蒸汽 + 大问号 + 金字招牌（v4.9.104 新游戏） */
function TurtleSoupScene() {
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <span className="absolute left-[26px] top-[14px] rotate-[-10deg] text-[24px] font-black text-white/20">?</span>
      <span className="absolute right-[30px] top-[40px] rotate-[12deg] text-[15px] font-black text-white/15">?</span>
      <svg viewBox="0 0 320 168" className="h-full w-full">
        <defs>
          <linearGradient id="peek-ts-pot" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#3b4d78" />
            <stop offset="100%" stopColor="#1a2338" />
          </linearGradient>
        </defs>
        <path d="M118 44 C114 34 120 28 116 18" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" fill="none" opacity="0.55" />
        <path d="M136 46 C142 36 132 30 138 20" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" fill="none" opacity="0.45" />
        <path d="M152 44 C148 38 156 32 150 24" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" fill="none" opacity="0.4" />
        <ellipse cx="132" cy="106" rx="42" ry="5" fill="#00000044" />
        <path d="M92 84 C92 110 106 118 132 118 C158 118 172 110 172 84 Z" fill="url(#peek-ts-pot)" stroke="#8f9cb8" strokeWidth="1.2" />
        <ellipse cx="132" cy="87" rx="37" ry="4" fill="#ffd76b" opacity="0.9" />
        <rect x="100" y="74" width="64" height="9" rx="4.5" fill="#a8b4cc" />
        <rect x="89" y="87" width="9" height="4" rx="2" fill="#8f9cb8" />
        <rect x="166" y="87" width="9" height="4" rx="2" fill="#8f9cb8" />
        <text x="240" y="66" fontSize="34" fontWeight="900" fill="#ffd76b" opacity="0.92" textAnchor="middle">?</text>
        <text x="240" y="94" fontSize="11" fontWeight="700" fill="#bfc9e8" textAnchor="middle">汤底是什么？</text>
      </svg>
      <span className="absolute bottom-[10px] right-[14px] rounded-full bg-[#ffd76b]/18 px-2.5 py-1 text-[10.5px] font-bold text-[#ffd76b]">
        本周揭底 6 锅
      </span>
    </div>
  );
}

/** 成语接龙：宣纸墨宝——大字「接龙」+ 虚线首字 + 朱印 + 毛笔（v4.9.104 新游戏） */
function IdiomScene() {
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <svg viewBox="0 0 320 168" className="h-full w-full">
        <rect x="0" y="0" width="320" height="168" fill="#f7f1e3" />
        {Array.from({ length: 9 }, (_, i) => (
          <line key={'v' + i} x1={32 * (i + 1)} y1="0" x2={32 * (i + 1)} y2="168" stroke="#8a6d3b" strokeWidth="0.6" opacity="0.14" />
        ))}
        {Array.from({ length: 5 }, (_, i) => (
          <line key={'h' + i} x1="0" y1={34 * (i + 1)} x2="320" y2={34 * (i + 1)} stroke="#8a6d3b" strokeWidth="0.6" opacity="0.14" />
        ))}
        <text x="132" y="96" fontSize="52" fontWeight="900" fill="#2b2620" textAnchor="middle" opacity="0.92">接龙</text>
        <rect x="52" y="58" width="42" height="42" rx="10" fill="none" stroke="#b03a2e" strokeWidth="2" strokeDasharray="5 5" opacity="0.75" />
        <text x="73" y="88" fontSize="24" fontWeight="900" fill="#b03a2e" textAnchor="middle">一</text>
        <rect x="238" y="104" width="34" height="34" rx="6" fill="#b03a2e" transform="rotate(8 255 121)" />
        <text x="255" y="122" fontSize="9" fontWeight="900" fill="#f7f1e3" textAnchor="middle" transform="rotate(8 255 121)">连胜</text>
        <g transform="rotate(26 250 50)">
          <rect x="246" y="14" width="7" height="44" rx="3" fill="#8a5a22" />
          <path d="M249.5 58 C252 66 252 72 249.5 82 C247 72 247 66 249.5 58 Z" fill="#2b2620" />
        </g>
      </svg>
      <span className="absolute bottom-[10px] left-[14px] rounded-full bg-[#b03a2e]/10 px-2.5 py-1 text-[10.5px] font-bold text-[#8a2a1e]">
        连击 x9 · 势如破竹
      </span>
    </div>
  );
}

/** 游戏专属界面配置：bg 页面底渐变 / dark 整体深色字 / chrome 强调文字色 / accent 数据强调色 /
 *  sub 副题（沿用 v4.9.92 文案口径）/ stats 战绩数据条（按联系人+游戏哈希稳定取值） */
const GAME_SCENE: Record<
  string,
  {
    bg: string;
    dark: boolean;
    accent: string;
    sub: string;
    scene: ReactNode;
    stats: (H: (salt: number, lo: number, hi: number) => number) => { label: string; value: string }[];
  }
> = {
  jumpjump: {
    bg: 'linear-gradient(180deg,#cfe7ff 0%,#e9f4ff 34%,#f3f7fb 100%)',
    dark: false,
    accent: '#2f6bdf',
    sub: '和机主比谁跳得远 · TA 的手感都在这',
    scene: <JumpJumpScene />,
    stats: (H) => [
      { label: '最高分', value: `${H(11, 180, 620)}` },
      { label: '本周对局', value: `${H(13, 6, 48)} 局` },
      { label: '最远一跳', value: `${H(17, 2, 5)}.${H(19, 1, 9)} 格` },
    ],
  },
  ddz: {
    bg: 'linear-gradient(180deg,#0e3a2b 0%,#146a4a 46%,#1b7a56 100%)',
    dark: true,
    accent: '#ffd76b',
    sub: '炸弹与春天齐飞的牌桌 · TA 的输赢账本',
    scene: <DdzScene />,
    stats: (H) => [
      { label: '本周胜率', value: `${H(11, 42, 74)}%` },
      { label: '欢乐豆', value: `${H(13, 20, 96) * 500}` },
      { label: '炸弹次数', value: `${H(17, 9, 120)} 次` },
    ],
  },
  gomoku: {
    bg: 'linear-gradient(180deg,#f7e3bc 0%,#eed39a 50%,#e3bf7d 100%)',
    dark: false,
    accent: '#a5761f',
    sub: '执黑执白都是 TA · 连五的高光时刻',
    scene: <GomokuScene />,
    stats: (H) => [
      { label: '当前连胜', value: `${H(11, 2, 9)} 把` },
      { label: '执黑胜率', value: `${H(13, 45, 74)}%` },
      { label: '总对局', value: `${H(17, 60, 220)} 局` },
    ],
  },
  drawguess: {
    bg: 'linear-gradient(180deg,#fff6df 0%,#ffe9c2 50%,#ffd9a1 100%)',
    dark: false,
    accent: '#e8890c',
    sub: '灵魂画作收藏夹 · 机主猜没猜中都在这',
    scene: <DrawGuessScene />,
    stats: (H) => [
      { label: '猜中率', value: `${H(11, 50, 85)}%` },
      { label: '最快猜中', value: `${H(13, 2, 7)} 秒` },
      { label: '灵魂画作', value: `${H(17, 20, 90)} 幅` },
    ],
  },
  undercover: {
    bg: 'linear-gradient(180deg,#1d2340 0%,#2d1f4e 55%,#191536 100%)',
    dark: true,
    accent: '#ffd23f',
    sub: 'TA 的隐藏身份档案 · 谁是卧底一翻便知',
    scene: <UndercoverScene />,
    stats: (H) => [
      { label: '当卧底', value: `${H(11, 6, 19)} 次` },
      { label: '藏到决赛', value: `${H(13, 2, 9)} 次` },
      { label: '猜词王', value: `${H(17, 3, 15)} 次` },
    ],
  },
  // v4.9.104 两款新游戏（机主令「查手机接入——TA 的战绩页」）
  turtlesoup: {
    bg: 'linear-gradient(180deg,#232f4d 0%,#1a2338 55%,#12172a 100%)',
    dark: true,
    accent: '#ffd76b',
    sub: '深夜汤馆的常客 · 一锅一锅揭开真相',
    scene: <TurtleSoupScene />,
    stats: (H) => [
      { label: '本周揭底', value: `${H(11, 3, 16)} 锅` },
      { label: '累计提问', value: `${H(13, 40, 320)} 次` },
      { label: '最快猜中', value: `${H(17, 3, 15)} 分钟` },
    ],
  },
  idiom: {
    bg: 'linear-gradient(180deg,#f7f1e3 0%,#efe6d2 55%,#e6dabf 100%)',
    dark: false,
    accent: '#b03a2e',
    sub: '词库越接越厚 · TA 的连击都在这',
    scene: <IdiomScene />,
    stats: (H) => [
      { label: '接过成语', value: `${H(11, 120, 980)} 条` },
      { label: '最高连击', value: `x${H(13, 4, 18)}` },
      { label: '错题本', value: `${H(17, 2, 26)} 词` },
    ],
  },
};

export function PeekGameRecordPage({
  ctx, appId, title,
}: { ctx: PeekPageCtx; appId: string; title: string }) {
  const cards = ctx.pack.apps?.[appId] ?? [];
  const attempted = useRef(false);
  const busy = ctx.busyApp === appId;
  const bootOk = ctx.pack.createdAt > 0;
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  useEffect(() => {
    if (cards.length > 0 || busy || attempted.current || !bootOk) return;
    attempted.current = true;
    ctx.onRefreshApp(appId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, cards.length, busy, bootOk]);

  const conf = GAME_SCENE[appId];
  const stats = useMemo(() => {
    const H = (salt: number, lo: number, hi: number) =>
      lo + (hashOf(`${appId}:${ctx.contact.id}`, salt) % (hi - lo + 1));
    return conf?.stats(H) ?? [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, ctx.contact.id]);

  const inkCls = conf?.dark ? 'text-white' : 'text-[#22262b]';
  const subCls = conf?.dark ? 'text-white/70' : 'text-[#5b6167]';
  const chipCls = conf?.dark
    ? 'bg-white/15 text-white ring-1 ring-white/15'
    : 'bg-black/[0.06] text-[#22262b] ring-1 ring-black/[0.05]';

  return (
    <div
      data-testid="peek-game-page"
      className="relative flex h-full w-full flex-col overflow-hidden"
      style={{ background: conf?.bg ?? 'linear-gradient(180deg,#f2f4f7 0%,#e6e9ee 100%)' }}
    >
      {/* 顶栏：返回 + 游戏名 + 换一批（游戏主题色 chrome） */}
      <div className="relative z-20 flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
        <button
          type="button"
          onClick={ctx.onBack}
          aria-label="返回主屏幕"
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${chipCls}`}
        >
          <ChevronLeft className={`h-5 w-5 ${inkCls}`} strokeWidth={2.4} />
        </button>
        <div className={`min-w-0 flex-1 truncate text-center text-[16px] font-bold ${inkCls}`}>{title}</div>
        <button
          type="button"
          aria-label={`换一批${title}`}
          disabled={busy}
          onClick={() => ctx.onRefreshApp(appId)}
          className={`flex h-9 shrink-0 items-center justify-center rounded-full px-3 transition active:scale-95 disabled:opacity-50 ${chipCls}`}
        >
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
        </button>
      </div>

      <div className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[104px] pt-2">
        <div className="mx-auto w-full max-w-[520px]">
          {/* 游戏本体场景（「点击要单独的界面」主视觉：每游戏各不相同） */}
          {conf && (
            <div data-testid="peek-game-scene" className="relative">
              {conf.scene}
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[22px] ring-1 ring-inset ring-black/[0.08]" />
            </div>
          )}

          {/* 标题块：TA 的XX + 副题 + 条数徽（口径沿 v4.9.92） */}
          <div className="mt-4 flex items-end justify-between gap-2">
            <div className="min-w-0">
              <h2 className={`truncate text-[19px] font-black leading-tight ${inkCls}`}>TA 的{title}</h2>
              <p className={`mt-1 truncate text-[12px] ${subCls}`}>{conf?.sub ?? 'TA 的游戏痕迹'}</p>
            </div>
            <span
              data-testid="peek-game-count"
              className={`shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-bold tabular-nums ${chipCls}`}
            >
              {cards.length} 条
            </span>
          </div>

          {/* 战绩数据条（按联系人哈希稳定——刷新不乱跳） */}
          {stats.length > 0 && (
            <div data-testid="peek-game-stats" className="mt-3 grid grid-cols-3 gap-2">
              {stats.map((st) => (
                <div
                  key={st.label}
                  className={`rounded-[16px] px-2 py-2.5 text-center ${conf?.dark ? 'bg-white/12 ring-1 ring-white/15' : 'bg-white/75 ring-1 ring-black/[0.05] dark:bg-white/10'}`}
                >
                  <p className="truncate text-[16px] font-black leading-none tabular-nums" style={{ color: conf?.accent }}>
                    {st.value}
                  </p>
                  <p className={`mt-1 truncate text-[10.5px] ${subCls}`}>{st.label}</p>
                </div>
              ))}
            </div>
          )}

          {/* TA 的战绩卡（沿用 v4.9.92 主题色左边条 + 圆饰 + tag 染色） */}
          {cards.length === 0 ? (
            busy ? (
              <div className="mt-4 flex flex-col gap-2.5" aria-label="正在生成内容">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className={`rounded-[22px] p-4 ${conf?.dark ? 'bg-white/10' : 'bg-white/70 dark:bg-white/10'}`}>
                    <div className="flex items-center justify-between">
                      <span className={`h-3.5 w-2/5 animate-pulse rounded-full ${conf?.dark ? 'bg-white/20' : 'bg-black/10 dark:bg-white/15'}`} />
                      <span className={`h-3 w-10 animate-pulse rounded-full ${conf?.dark ? 'bg-white/20' : 'bg-black/10 dark:bg-white/15'}`} />
                    </div>
                    <span className={`mt-2.5 block h-3 w-full animate-pulse rounded-full ${conf?.dark ? 'bg-white/15' : 'bg-black/[0.07] dark:bg-white/10'}`} />
                    <span className={`mt-1.5 block h-3 w-3/5 animate-pulse rounded-full ${conf?.dark ? 'bg-white/15' : 'bg-black/[0.07] dark:bg-white/10'}`} />
                  </div>
                ))}
                <p className={`mt-1 flex items-center justify-center gap-1.5 text-[12px] ${subCls}`}>
                  <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                  正在翻 TA 的{title}…
                </p>
              </div>
            ) : (
              <div
                className={`mt-4 rounded-[22px] px-6 py-8 text-center text-[13px] ${conf?.dark ? 'bg-white/10 text-white/80 ring-1 ring-white/15' : 'bg-white/70 text-[#5b6167] ring-1 ring-black/[0.05] dark:bg-white/10 dark:text-[#a8adb2]'}`}
              >
                {bootOk ? '还没翻到 TA 的战绩（上次生成可能失败了）' : 'TA 的手机内容还没有生成成功'}
                <div className="mt-1 text-[11px]">点右上角图标重新生成</div>
              </div>
            )
          ) : (
            <div className="mt-4 flex flex-col gap-2.5">
              {cards.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`查看 ${c.title}`}
                  onClick={() => setOpenIdx(i)}
                  className="relative overflow-hidden rounded-[22px] p-4 pl-5 text-left transition active:scale-[0.98] bg-white shadow-[0_6px_20px_rgba(24,36,54,0.12)] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:ring-white/[0.09]"
                >
                  <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[4px]" style={{ background: conf?.accent ?? '#8a97a3' }} />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-6 -top-8 h-16 w-16 rounded-full"
                    style={{ background: (conf?.accent ?? '#8a97a3') + '14' }}
                  />
                  <div className="relative flex items-baseline justify-between gap-2">
                    <h3 className={`min-w-0 flex-1 truncate text-[14px] font-semibold ${INK}`}>{c.title}</h3>
                    {c.when ? (
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] ${conf?.dark ? 'bg-black/25 text-white/75' : 'bg-black/[0.04] text-[#9aa0a6] dark:bg-white/10'}`}>
                        {c.when}
                      </span>
                    ) : null}
                  </div>
                  <p className="relative mt-1.5 line-clamp-3 break-words text-[13.5px] leading-relaxed text-[#5b6167] dark:text-[#a8adb2]">{c.text}</p>
                  {c.tag ? (
                    <span
                      className="relative mt-2 inline-block rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                      style={{ background: (conf?.accent ?? '#7b828a') + '1a', color: conf?.accent ?? '#7b828a' }}
                    >
                      {c.tag}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          )}

          {/* 详情抽屉（点战绩卡看全文） */}
          <SheetShell open={openIdx !== null} onClose={() => setOpenIdx(null)} ariaLabel={`${title}详情`}>
            <div className="mx-2 pb-[calc(14px+env(safe-area-inset-bottom))]">
              <div className="max-h-[70vh] overflow-y-auto rounded-[16px] bg-white px-4 py-4 shadow-[0_10px_36px_rgba(17,24,39,0.14)] dark:bg-[#2a2a2c]">
                {openIdx !== null && cards[openIdx] && (
                  <>
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="text-[18px] font-semibold text-foreground">{cards[openIdx].title}</h3>
                      <span className="shrink-0 text-[12px] text-muted-foreground">{cards[openIdx].when || '最近'}</span>
                    </div>
                    {cards[openIdx].tag ? (
                      <span
                        className="mt-2 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                        style={{ background: (conf?.accent ?? '#7b828a') + '1a', color: conf?.accent ?? '#7b828a' }}
                      >
                        {cards[openIdx].tag}
                      </span>
                    ) : null}
                    <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">
                      {cards[openIdx].text}
                    </p>
                    <button
                      type="button"
                      onClick={() => setOpenIdx(null)}
                      className="mt-4 w-full rounded-[14px] bg-white py-2.5 text-[16px] font-medium text-[#c98d4a] ring-1 ring-black/[0.04] transition active:bg-black/[0.02] dark:bg-[#2a2a2c] dark:ring-white/[0.08] dark:active:bg-white/[0.05]"
                    >
                      完成
                    </button>
                  </>
                )}
              </div>
            </div>
          </SheetShell>
        </div>
      </div>
    </div>
  );
}


// ---------------- 设置页（v4.9.81 机主令「查手机设置APP再美化一下，跟iOS一样」：
//     克隆机主设置 App RootPage：sticky 头 + Apple ID 卡 + 分组列表 + 51×31 绿开关；shared 组件直接复用） ----------------

/** iOS 设置 token（settings.tsx SETTINGS_LIGHT/DARK_TOKENS 的本地拷贝；按解析后主题注入，
 *  settings/shared 的 MainRow/RowIcon/GroupCard 经语义类自动适配深浅） */
const PEEK_SETTINGS_LIGHT_TOKENS = {
  '--background': '#F2F2F7',
  '--foreground': '#18181B',
  '--card': '#FFFFFF',
  '--card-foreground': '#18181B',
  '--popover': '#FFFFFF',
  '--popover-foreground': '#18181B',
  '--primary': '#007AFF',
  '--primary-foreground': '#FFFFFF',
  '--secondary': '#F4F4F5',
  '--secondary-foreground': '#18181B',
  '--muted': '#F4F4F5',
  '--muted-foreground': '#71717A',
  '--accent': '#F4F4F5',
  '--accent-foreground': '#18181B',
  '--destructive': '#FF3B30',
  '--border': '#E4E4E7',
  '--input': '#E4E4E7',
  '--ring': '#007AFF',
} as CSSProperties;

const PEEK_SETTINGS_DARK_TOKENS = {
  '--background': '#1C1C1E',
  '--foreground': '#F2F2F7',
  '--card': '#2C2C2E',
  '--card-foreground': '#F2F2F7',
  '--popover': '#2C2C2E',
  '--popover-foreground': '#F2F2F7',
  '--primary': '#0A84FF',
  '--primary-foreground': '#FFFFFF',
  '--secondary': '#3A3A3C',
  '--secondary-foreground': '#F2F2F7',
  '--muted': '#3A3A3C',
  '--muted-foreground': '#ABAFB8',
  '--accent': '#3A3A3C',
  '--accent-foreground': '#F2F2F7',
  '--destructive': '#FF453A',
  '--border': 'rgba(255,255,255,0.15)',
  '--input': 'rgba(255,255,255,0.18)',
  '--ring': '#0A84FF',
} as CSSProperties;

/** v4.9.93 屏幕使用时间（机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」）：
 *  本地确定性生成（按联系人 id + 日期哈希：当天刷新稳定、隔天自然变化），不走 LLM——零生成失败面。
 *  v4.9.95 机主令「屏幕使用时间界面变成我发给你的那样」：整页重做成参考图的月视图报告——
 *  近30天日均 hero（较上周期对比红涨绿跌）/ 30 天逐日蓝柱带「最高/最低」标注与虚线平均线
 *  （横轴首尾日期 M/D）/ 应用排行（月度总时长）底部「查看全部 App」展开行看 8 名以外小众
 *  App 的零碎时长 / 类别排行（聊天社交/游戏/时尚购物…聚合）。
 *  v4.9.93 的今日时段与 2×2 统计格退役（贴参考图版式）。 */
interface PeekScreenTimeAppRow {
  name: string;
  /** 月度总时长（分钟） */
  min: number;
  /** 占30天总时长的百分比（行尾小字） */
  share: number;
  icon: LucideIcon;
  bg: string;
}

/** 30 天里的一天（min = 当天总分钟数；peak/low = 最高/最低那两天——图上标注） */
interface PeekScreenTimeDay {
  date: Date;
  min: number;
  peak: boolean;
  low: boolean;
}

/** 类别排行行（由 App 排行按映射聚合 + 少量聊天补值；「实用工具」兜底保证总和=30天总时长） */
interface PeekScreenTimeCat {
  name: string;
  min: number;
}

interface PeekScreenTimeData {
  /** 近30天日均使用（分钟） */
  avgMin: number;
  /** 「9 小时 43 分钟」（hero 大数字用） */
  avgText: string;
  /** 「日均9小时43分」（设置行 value 用——行宽有限取紧凑形） */
  avgShort: string;
  /** 较上周期（前30天日均 - 本期日均；正 = 减少、绿降；负 = 增加、红涨） */
  deltaMin: number;
  days: PeekScreenTimeDay[];
  /** 「13 小时 28 分钟」（最高那天的标注） */
  maxText: string;
  /** 「6 小时 44 分钟」（最低那天的标注） */
  minText: string;
  /** 横轴首尾日期「12/15」「1/5」（真实日期 M/D） */
  axisStart: string;
  axisEnd: string;
  /** 30 天总时长（分钟）——App/类别占比的分母 */
  totalMin: number;
  apps: PeekScreenTimeAppRow[];
  /** 8 名以外的小众 App（「查看全部 App」展开行——月度零碎时长） */
  moreApps: PeekScreenTimeAppRow[];
  cats: PeekScreenTimeCat[];
  wxChatPct: number;
  ownerName: string;
}

function stFmtMin(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? (m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`) : `${m} 分钟`;
}

function stDayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function stAxis(d: Date): string {
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 生成 TA 的屏幕使用时间（确定性：同一天里刷新/重进完全一致，隔天自然变化；
 *  量级对齐参考图：日均 8~11 小时、单日 6.5h~13.7h、小红书/王者/微信为前三名） */
function peekScreenTimeOf(cid: string, ownerName: string): PeekScreenTimeData {
  const now = new Date();
  const H = (salt: number, key: string) => hashOf(`${cid}:${key}`, salt);
  const range = (key: string, lo: number, hi: number, salt: number) => lo + (H(salt, key) % (hi - lo + 1));

  /* 近30天逐日：周末刷得凶、工作日收敛（贴真人作息）；最高/最低两天由数据自然产生 */
  const days: PeekScreenTimeDay[] = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000);
    const dow = d.getDay() === 0 ? 7 : d.getDay();
    const min = dow >= 6 ? range(stDayKey(d), 560, 820, 201) : range(stDayKey(d), 390, 660, 203);
    days.push({ date: d, min, peak: false, low: false });
  }
  const totalMin = days.reduce((a, d) => a + d.min, 0);
  const avgMin = Math.round(totalMin / 30);

  /* 上周期（再往前30天）日均——较上周期对比的基础 */
  let prevSum = 0;
  for (let i = 30; i < 60; i++) {
    const d = new Date(now.getTime() - i * 86_400_000);
    const dow = d.getDay() === 0 ? 7 : d.getDay();
    prevSum += dow >= 6 ? range(stDayKey(d), 560, 820, 205) : range(stDayKey(d), 390, 660, 207);
  }
  const deltaMin = Math.round(prevSum / 30) - avgMin;

  let hi = days[0];
  let lo = days[0];
  days.forEach((d) => {
    if (d.min > hi.min) hi = d;
    if (d.min < lo.min) lo = d;
  });
  hi.peak = true;
  lo.low = true;

  /* 最常用 App（月度总时长）：前二固定小红书/王者荣耀 + 微信第三——贴参考图排行观感；
   * 份额按哈希取区间后归一 */
  const games = ['跳一跳', '斗地主', '五子棋', '你画我猜', '谁是卧底'];
  const g1 = games[H(71, 'g1') % games.length];
  const defs: { name: string; icon: LucideIcon; bg: string; pct: number }[] = [
    { name: '小红书', icon: Heart, bg: '#FF2442', pct: range('xhs', 24, 31, 107) },
    { name: '王者荣耀', icon: Gamepad2, bg: '#5E6BEA', pct: range('wzry', 20, 27, 109) },
    { name: '微信', icon: MessageCircle, bg: '#34C759', pct: range('wx', 10, 15, 111) },
    { name: '短视频', icon: Video, bg: '#FF2D55', pct: range('video', 7, 12, 113) },
    { name: '音乐', icon: Music2, bg: '#FF9500', pct: range('music', 5, 9, 115) },
    { name: 'X论坛', icon: Users, bg: '#111111', pct: range('forum', 4, 8, 117) },
    { name: g1, icon: Gamepad2, bg: '#5856D6', pct: range('g1', 3, 6, 119) },
    { name: '美团', icon: Package, bg: '#F5A623', pct: range('shop', 2, 5, 121) },
  ];
  const pctSum = defs.reduce((acc, d) => acc + d.pct, 0);
  const mkRow = (d: { name: string; icon: LucideIcon; bg: string; pct: number }, total: number): PeekScreenTimeAppRow => {
    const min = Math.max(1, Math.round((total * d.pct) / pctSum));
    return { name: d.name, icon: d.icon, bg: d.bg, min, share: Math.max(1, Math.round((min / Math.max(1, total)) * 100)) };
  };
  const apps: PeekScreenTimeAppRow[] = defs.map((d) => mkRow(d, totalMin)).sort((a, b) => b.min - a.min);

  /* 8 名以外的小众 App：零碎月度时长（分钟级）——「查看全部 App」展开行看它们 */
  const moreDefs: { name: string; icon: LucideIcon; bg: string }[] = [
    { name: '相册', icon: Images, bg: '#FF9500' },
    { name: '时钟', icon: Clock, bg: '#1C1C1E' },
    { name: '备忘录', icon: FileText, bg: '#FECB2E' },
    { name: '浏览器', icon: Search, bg: '#007AFF' },
    { name: '天气', icon: Sun, bg: '#4098FF' },
    { name: '主题', icon: Sparkles, bg: '#BF5AF2' },
    { name: '计算器', icon: Zap, bg: '#30B0C7' },
  ];
  const moreApps: PeekScreenTimeAppRow[] = moreDefs.map((d, i) => {
    const min = range(`more${i}`, 6, 42, 131 + i);
    return { name: d.name, icon: d.icon, bg: d.bg, min, share: Math.max(0, Math.round((min / Math.max(1, totalMin)) * 100)) };
  });

  /* 类别排行：App 按类别聚合（聊天社交=微信+X论坛+信息通话补值 / 游戏 / 时尚购物 / 影音娱乐），
   * 「实用工具」兜底吸收其余（相册时钟等小众）——各类相加恒等于30天总时长 */
  const byName = (n: string) => apps.find((a) => a.name === n)?.min ?? 0;
  const chatMin = byName('微信') + byName('X论坛') + range('chat', 40, 130, 141);
  const gameMin = byName('王者荣耀') + byName(g1);
  const shopMin = byName('小红书') + byName('美团') + range('shop2', 10, 60, 143);
  const mediaMin = byName('短视频') + byName('音乐');
  const toolMin = Math.max(0, totalMin - chatMin - gameMin - shopMin - mediaMin);
  const cats: PeekScreenTimeCat[] = [
    { name: '聊天社交', min: chatMin },
    { name: '游戏', min: gameMin },
    { name: '时尚购物', min: shopMin },
    { name: '影音娱乐', min: mediaMin },
    { name: '实用工具', min: toolMin },
  ].filter((c) => c.min > 0).sort((a, b) => b.min - a.min);

  return {
    avgMin,
    avgText: stFmtMin(avgMin),
    avgShort: avgMin >= 60 ? `日均${Math.floor(avgMin / 60)}小时${avgMin % 60}分` : `日均${avgMin}分钟`,
    deltaMin,
    days,
    maxText: stFmtMin(hi.min),
    minText: stFmtMin(lo.min),
    axisStart: stAxis(days[0].date),
    axisEnd: stAxis(days[days.length - 1].date),
    totalMin,
    apps,
    moreApps,
    cats,
    wxChatPct: range('wxp', 46, 82, 157),
    ownerName,
  };
}

/* v4.9.99 机主令「屏幕使用时间再美化一下，变成我发给你的」：每日报告版式（机主参考图同款）——
 * 日期 + 今日总时长 hero / 本周 7 柱（今天高亮）/ 按小时分布（高峰中午）/ 类别统计（社交、娱乐、
 * 创意 + 其余兜底）/ 最常使用 App（今日分钟）/ 更新时间。量级贴截图：今天 2~5 小时；
 * 同 id 同天稳定不跳、隔天自然变化（与月视图同一哈希口径）。 */
interface PeekScreenTimeCat2 {
  name: string;
  min: number;
  color: string;
}

interface PeekScreenTimeDayView {
  dateText: string;
  todayMin: number;
  todayText: string;
  todayShort: string;
  ystMin: number;
  week: { label: string; min: number; today: boolean }[];
  hours: number[];
  peakHour: number;
  cats: PeekScreenTimeCat2[];
  apps: PeekScreenTimeAppRow[];
  updatedAt: string;
  ownerName: string;
}

function peekScreenTimeDayOf(cid: string, ownerName: string): PeekScreenTimeDayView {
  const now = new Date();
  const H = (salt: number, key: string) => hashOf(`${cid}:${key}`, salt);
  const range = (key: string, lo: number, hi: number, salt: number) => lo + (H(salt, key) % (hi - lo + 1));
  const dk = stDayKey(now);
  const todayMin = range(dk, 120, 310, 301);
  const ystMin = range(stDayKey(new Date(now.getTime() - 86_400_000)), 120, 310, 301);

  /* 本周 7 天（今天收尾且高亮；其余按各自日期哈希） */
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now.getTime() - (6 - i) * 86_400_000);
    const min = i === 6 ? todayMin : range(stDayKey(d), 95, 380, 303);
    const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
    return { label: i === 6 ? '今天' : wd, min, today: i === 6 };
  });

  /* 24 小时分布：真人作息形状（夜里几乎不看、早晚高峰、中午最凶）± 哈希抖动，摊完总和=今日 */
  const shape = [2, 1, 1, 0, 0, 1, 3, 6, 8, 7, 6, 9, 12, 10, 7, 6, 5, 7, 9, 10, 11, 9, 6, 3];
  const raw = shape.map((w, h) => w * (0.7 + (H(305 + h, dk) % 60) / 100));
  const rawSum = raw.reduce((a, b) => a + b, 0);
  const hours = raw.map((w) => Math.max(0, Math.round((w / rawSum) * todayMin)));
  const peakHour = hours.indexOf(Math.max(...hours));
  hours[peakHour] += todayMin - hours.reduce((a, b) => a + b, 0); /* 尾差记进高峰桶，总和恒等 */

  /* 最常用 App（今日分钟）：贴截图排行观感——小红书/微信/优酷/抖音… */
  const defs: { name: string; icon: LucideIcon; bg: string; pct: number }[] = [
    { name: '小红书', icon: Heart, bg: '#FF2442', pct: range('dxhs', 20, 27, 307) },
    { name: '微信', icon: MessageCircle, bg: '#34C759', pct: range('dwx', 17, 24, 309) },
    { name: '优酷', icon: Video, bg: '#1CC6FF', pct: range('dyk', 9, 14, 311) },
    { name: '抖音', icon: Play, bg: '#161823', pct: range('ddy', 8, 13, 313) },
    { name: '王者荣耀', icon: Gamepad2, bg: '#5E6BEA', pct: range('dwz', 6, 10, 315) },
    { name: '网易云音乐', icon: Music2, bg: '#C20C0C', pct: range('dwy', 4, 8, 317) },
    { name: '淘宝', icon: Package, bg: '#FF5000', pct: range('dtb', 3, 6, 319) },
  ];
  const pctSum = defs.reduce((a, d) => a + d.pct, 0);
  const apps: PeekScreenTimeAppRow[] = defs
    .map((d) => {
      const min = Math.max(1, Math.round((todayMin * d.pct) / pctSum));
      return {
        name: d.name, icon: d.icon, bg: d.bg, min,
        share: Math.max(1, Math.round((min / Math.max(1, todayMin)) * 100)),
      };
    })
    .sort((a, b) => b.min - a.min);

  /* 类别统计（截图同款「社交/娱乐/创意」+ 其余兜底行） */
  const byName = (n: string) => apps.find((a) => a.name === n)?.min ?? 0;
  const socialMin = byName('小红书') + byName('微信');
  const funMin = byName('优酷') + byName('抖音') + byName('网易云音乐') + byName('王者荣耀');
  const creativeMin = range('dcre', 5, 24, 321);
  const etcMin = Math.max(0, todayMin - socialMin - funMin - creativeMin);
  const cats: PeekScreenTimeCat2[] = [
    { name: '社交', min: socialMin, color: '#34C759' },
    { name: '娱乐', min: funMin, color: '#FF9500' },
    { name: '创意', min: creativeMin, color: '#BF5AF2' },
  ];
  if (etcMin >= 4) cats.push({ name: '其他', min: etcMin, color: '#8E8E93' });

  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(Math.max(0, now.getMinutes() - (H(323, dk) % 18))).padStart(2, '0');
  return {
    dateText: `${now.getMonth() + 1}月${now.getDate()}日`,
    todayMin,
    todayText: stFmtMin(todayMin),
    todayShort: todayMin >= 60 ? `今日${Math.floor(todayMin / 60)}小时${todayMin % 60}分` : `今日${todayMin}分钟`,
    ystMin,
    week,
    hours,
    peakHour,
    cats,
    apps,
    updatedAt: `${hh}:${mm}`,
    ownerName,
  };
}

/** 应用排行行（App 与展开的小众 App 共用一颗几何） */
function PeekScreenTimeAppRowView({ a, maxApp }: { a: PeekScreenTimeAppRow; maxApp: number }) {
  const Ic = a.icon;
  return (
    <div className="flex items-center gap-3 py-3" data-testid="peek-screentime-app">
      <span className="grid h-[36px] w-[36px] shrink-0 place-items-center rounded-[9px] shadow-[0_2px_6px_rgba(0,0,0,0.12)]" style={{ background: a.bg }}>
        <Ic className="h-[19px] w-[19px] text-white" strokeWidth={2.1} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="truncate text-[15px] font-medium text-foreground">{a.name}</p>
          <div className="flex shrink-0 items-baseline gap-1.5">
            <span className="text-[13px] font-semibold tabular-nums text-foreground">{stFmtMin(a.min)}</span>
            <span className="w-[34px] text-right text-[11px] tabular-nums text-muted-foreground">{a.share}%</span>
          </div>
        </div>
        <div className="mt-1.5 h-[6px] w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/10">
          <div className="h-full rounded-full" style={{ width: `${Math.max(4, Math.round((a.min / Math.max(1, maxApp)) * 100))}%`, background: a.bg }} />
        </div>
      </div>
    </div>
  );
}

/** 屏幕使用时间整页报告（v4.9.95 机主令「界面变成我发给你的那样」——月视图版式） */
function PeekScreenTimeReport({ data }: { data: PeekScreenTimeData }) {
  /* 深色模式扫尾（机主令「查手机个别新页深色下再过一遍对比度」）：全部走 token 语义类 +
   * 蓝色系深色专用 #0A84FF，虚线/标签全带 dark 变体，杜绝深色下看不清 */
  const maxDay = Math.max(...data.days.map((d) => d.min), 1);
  const maxApp = Math.max(...data.apps.map((a) => a.min), 1);
  const maxCat = Math.max(...data.cats.map((c) => c.min), 1);
  const [showAll, setShowAll] = useState(false);
  /* 30 根柱 + 标注层共用的几何：柱区高 96px，上方留标注带 */
  const BAR_H = 96;
  const avgTop = BAR_H - Math.round((data.avgMin / maxDay) * BAR_H);
  return (
    <div data-testid="peek-screentime" className="mt-2 flex flex-col gap-3.5">
      {/* 近30天日均 hero（参考图顶部：小标题 + 特大日均 + 较上周期红涨绿跌） */}
      <GroupCard>
        <div className="px-5 py-5">
          <p className="text-[13px] font-medium text-muted-foreground">近30天日均使用</p>
          <p className="mt-1 text-[34px] font-bold leading-tight tracking-tight tabular-nums text-foreground" data-testid="peek-screentime-avg">
            {data.avgText}
          </p>
          <p
            className={`mt-1 flex items-center gap-1 text-[13px] font-medium ${
              data.deltaMin >= 0 ? 'text-[#34C759]' : 'text-[#FF3B30]'
            }`}
            data-testid="peek-screentime-delta"
          >
            {data.deltaMin >= 0 ? <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
            较上周期{data.deltaMin >= 0 ? '减少' : '增加'} {stFmtMin(Math.abs(data.deltaMin))}
          </p>
        </div>
      </GroupCard>

      {/* 30 天逐日柱状（参考图中段：蓝柱 + 最高/最低标注 + 虚线平均线 + 横轴首尾日期） */}
      <SectionLabel icon={BarChart2} tone={TONE_BLUE}>近30天每日使用</SectionLabel>
      <GroupCard>
        <div className="px-4 pb-3 pt-5" data-testid="peek-screentime-days">
          <div className="relative" style={{ height: BAR_H + 30 }}>
            {/* 虚线平均线 + 右端小签（深色下用亮蓝，浅色 #007AFF） */}
            <div
              className="absolute left-0 right-0 border-t-2 border-dashed border-[#007AFF]/35 dark:border-[#0A84FF]/50"
              style={{ top: 30 + avgTop }}
              aria-hidden="true"
            />
            <span
              className="absolute right-0 z-10 -translate-y-1/2 rounded-full bg-white px-2 py-[2px] text-[9.5px] font-bold tabular-nums text-[#007AFF] ring-1 ring-[#007AFF]/45 dark:bg-[#1C1C1E] dark:text-[#0A84FF] dark:ring-[#0A84FF]/55"
              style={{ top: 30 + avgTop }}
            >
              日均 {data.avgText.replace(/ /g, '')}
            </span>
            <div className="absolute inset-x-0 bottom-0 flex h-[96px] items-end justify-between gap-[3px]">
              {data.days.map((d, i) => (
                <span
                  key={i}
                  aria-hidden="true"
                  className={`relative flex-1 rounded-t-[3px] ${
                    d.peak
                      ? 'bg-gradient-to-b from-[#0A84FF] to-[#007AFF] shadow-[0_2px_10px_rgba(0,122,255,0.45)]'
                      : d.low
                        ? 'bg-[#007AFF]/45 dark:bg-[#0A84FF]/45'
                        : 'bg-[#007AFF]/70 dark:bg-[#0A84FF]/70'
                  }`}
                  style={{ height: Math.max(5, Math.round((d.min / maxDay) * BAR_H)) }}
                />
              ))}
            </div>
            {/* 最高/最低标注（贴着对应柱的顶端挂小签；左右 clamp 防最边柱把小签挤出卡外被裁） */}
            <span
              className="absolute -translate-x-1/2 whitespace-nowrap text-[9.5px] font-bold tabular-nums text-[#FF3B30]"
              style={{ left: `${Math.min(88, Math.max(12, (data.days.findIndex((d) => d.peak) + 0.5) * (100 / 30)))}%`, bottom: 30 + Math.round((data.days.find((d) => d.peak)!.min / maxDay) * BAR_H) + 4 }}
              data-testid="peek-screentime-max"
            >
              ▲ 最高 {data.maxText.replace(/ /g, '')}
            </span>
            <span
              className="absolute -translate-x-1/2 whitespace-nowrap text-[9.5px] font-semibold tabular-nums text-[#34C759]"
              style={{ left: `${Math.min(88, Math.max(12, (data.days.findIndex((d) => d.low) + 0.5) * (100 / 30)))}%`, bottom: 30 + Math.round((data.days.find((d) => d.low)!.min / maxDay) * BAR_H) + 4 }}
              data-testid="peek-screentime-min"
            >
              ▼ 最低 {data.minText.replace(/ /g, '')}
            </span>
          </div>
          <div className="mt-1.5 flex justify-between text-[10px] tabular-nums text-muted-foreground/80">
            <span>{data.axisStart}</span>
            <span>{data.axisEnd}</span>
          </div>
        </div>
      </GroupCard>

      {/* 应用排行（月度总时长；底部「查看全部 App」展开行看 8 名以外小众 App 的零碎时长） */}
      <SectionLabel icon={Smartphone} tone={TONE_PURPLE}>App 排行</SectionLabel>
      <GroupCard>
        <div className="divide-y divide-black/[0.05] px-4 dark:divide-white/10" data-testid="peek-screentime-applist">
          {data.apps.map((a) => (
            <PeekScreenTimeAppRowView key={a.name} a={a} maxApp={maxApp} />
          ))}
          {/* 展开行：8 名以外小众 App */}
          {showAll && (
            <div className="pt-0.5" data-testid="peek-screentime-moreapps">
              {data.moreApps.map((a) => (
                <PeekScreenTimeAppRowView key={a.name} a={a} maxApp={maxApp} />
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-label={showAll ? '收起全部 App' : '查看全部 App'}
            data-testid="peek-screentime-toggle-all"
            className="flex w-full items-center justify-center gap-1 py-2.5 text-[12.5px] font-medium text-[#007AFF] transition active:opacity-60 dark:text-[#0A84FF]"
          >
            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${showAll ? 'rotate-90' : ''}`} strokeWidth={2.4} aria-hidden="true" />
            {showAll ? '收起' : `查看全部 App（还有 ${data.moreApps.length} 个零碎的）`}
          </button>
        </div>
      </GroupCard>

      {/* 类别排行（聊天社交/游戏/时尚购物/影音娱乐/实用工具——App 聚合） */}
      <SectionLabel icon={BarChart2} tone={TONE_CYAN}>类别排行</SectionLabel>
      <GroupCard>
        <div className="divide-y divide-black/[0.05] px-4 dark:divide-white/10">
          {data.cats.map((c) => (
            <div key={c.name} className="flex items-center gap-3 py-3" data-testid="peek-screentime-cat">
              <p className="w-[76px] shrink-0 truncate text-[14.5px] font-medium text-foreground">{c.name}</p>
              <div className="h-[6px] flex-1 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/10">
                <div className="h-full rounded-full bg-[#007AFF] dark:bg-[#0A84FF]" style={{ width: `${Math.max(5, Math.round((c.min / maxCat) * 100))}%` }} />
              </div>
              <span className="shrink-0 text-[13px] font-semibold tabular-nums text-foreground">{stFmtMin(c.min)}</span>
            </div>
          ))}
        </div>
      </GroupCard>

      {/* 底部小心思行（确定性彩蛋：微信时长里大半都在跟机主聊） */}
      <p className="px-2 pb-1 text-center text-[12px] leading-relaxed text-muted-foreground" data-testid="peek-screentime-flavor">
        {data.wxChatPct}% 的微信时间都在跟{data.ownerName || '机主'}聊天
      </p>
      {/* 右下角全局漂浮桌宠让位留白：末几行能滚出桌宠遮挡区 */}
      <div className="h-[76px]" aria-hidden="true" />
    </div>
  );
}

/** 每日报告整页（v4.9.99 机主令「屏幕使用时间变成我发给你的」——iOS 每日报告版式） */
function PeekScreenTimeDailyReport({ data }: { data: PeekScreenTimeDayView }) {
  const maxWeek = Math.max(...data.week.map((d) => d.min), 1);
  const maxHour = Math.max(...data.hours, 1);
  const maxApp = Math.max(...data.apps.map((a) => a.min), 1);
  const maxCat = Math.max(...data.cats.map((c) => c.min), 1);
  const diff = data.todayMin - data.ystMin;
  return (
    <div data-testid="peek-screentime-day" className="mt-2 flex flex-col gap-3.5">
      {/* 日期 + 今日总时长 hero（截图顶部同款） */}
      <GroupCard>
        <div className="px-5 py-5">
          <p className="text-[13px] font-medium text-muted-foreground" data-testid="peek-screentime-day-date">
            {data.dateText} · 今天
          </p>
          <p className="mt-1.5 text-[13.5px] font-medium text-foreground/85">屏幕使用时间</p>
          <p className="text-[34px] font-bold leading-tight tracking-tight tabular-nums text-foreground" data-testid="peek-screentime-today">
            {data.todayText}
          </p>
          <p
            className={`mt-1 flex items-center gap-1 text-[13px] font-medium ${diff <= 0 ? 'text-[#34C759]' : 'text-[#FF3B30]'}`}
            data-testid="peek-screentime-day-diff"
          >
            {diff <= 0 ? <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
            比昨天{diff <= 0 ? '少' : '多'} {stFmtMin(Math.abs(diff))}
          </p>
        </div>
      </GroupCard>

      {/* 本周每日柱状（今天蓝柱高亮，其余浅蓝） */}
      <GroupCard>
        <div className="px-4 pb-3 pt-4">
          <p className="mb-2 text-[12.5px] font-semibold text-muted-foreground">本周每日使用</p>
          <div className="flex h-[104px] items-end justify-between gap-2" data-testid="peek-screentime-week" aria-label="本周每日使用时长">
            {data.week.map((d, i) => (
              <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`w-full rounded-t-[4px] ${
                    d.today
                      ? 'bg-gradient-to-b from-[#0A84FF] to-[#007AFF] shadow-[0_2px_10px_rgba(0,122,255,0.45)]'
                      : 'bg-[#007AFF]/55 dark:bg-[#0A84FF]/55'
                  }`}
                  style={{ height: Math.max(6, Math.round((d.min / maxWeek) * 74)) }}
                />
                <span className={`text-[9.5px] leading-none ${d.today ? 'font-bold text-[#007AFF] dark:text-[#0A84FF]' : 'text-muted-foreground'}`}>
                  {d.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </GroupCard>

      {/* 按时段分布（24 小时；中午高峰标注——截图同款） */}
      <GroupCard>
        <div className="px-4 pb-3 pt-4">
          <p className="mb-2 flex items-baseline justify-between text-[12.5px] font-semibold text-muted-foreground">
            <span>按时段分布</span>
            <span className="text-[10.5px] font-medium tabular-nums text-[#007AFF] dark:text-[#0A84FF]" data-testid="peek-screentime-peak">
              高峰 {data.peakHour}时
            </span>
          </p>
          <div className="flex h-[74px] items-end gap-[2.5px]" data-testid="peek-screentime-hours" aria-label="按小时使用分布">
            {data.hours.map((v, h) => (
              <span
                key={h}
                aria-hidden="true"
                className={`flex-1 rounded-t-[2px] ${h === data.peakHour ? 'bg-[#007AFF] dark:bg-[#0A84FF]' : 'bg-[#007AFF]/45 dark:bg-[#0A84FF]/45'}`}
                style={{ height: Math.max(2, Math.round((v / maxHour) * 56)) }}
              />
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-[9.5px] tabular-nums text-muted-foreground/80">
            <span>0时</span>
            <span>6时</span>
            <span>12时</span>
            <span>18时</span>
            <span>24时</span>
          </div>
        </div>
      </GroupCard>

      {/* 类别统计（社交/娱乐/创意 + 其他兜底；彩色方点 + 时长条） */}
      <GroupCard>
        <div className="px-4 pb-2.5 pt-4">
          <p className="mb-1 text-[12.5px] font-semibold text-muted-foreground">类别统计</p>
          <div className="divide-y divide-black/[0.05] dark:divide-white/10" data-testid="peek-screentime-cat2">
            {data.cats.map((c) => (
              <div key={c.name} className="flex items-center gap-3 py-2.5" data-testid="peek-screentime-catrow">
                <span className="h-[22px] w-[22px] shrink-0 rounded-[7px]" style={{ background: c.color }} aria-hidden="true" />
                <p className="w-[52px] shrink-0 truncate text-[14.5px] font-medium text-foreground">{c.name}</p>
                <div className="h-[6px] flex-1 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/10">
                  <div className="h-full rounded-full" style={{ width: `${Math.max(5, Math.round((c.min / maxCat) * 100))}%`, background: c.color }} />
                </div>
                <span className="shrink-0 text-[13px] font-semibold tabular-nums text-foreground">{stFmtMin(c.min)}</span>
              </div>
            ))}
          </div>
        </div>
      </GroupCard>

      {/* 最常使用 App（今日分钟 + 份额条；月视图行同款几何） */}
      <GroupCard>
        <div className="px-4 pb-1 pt-4">
          <p className="mb-1 text-[12.5px] font-semibold text-muted-foreground">最常使用</p>
          <div className="divide-y divide-black/[0.05] dark:divide-white/10" data-testid="peek-screentime-day-apps">
            {data.apps.map((a) => (
              <PeekScreenTimeAppRowView key={a.name} a={a} maxApp={maxApp} />
            ))}
          </div>
        </div>
      </GroupCard>

      {/* 更新时间 + 底部小心思（截图同款收尾） */}
      <p className="px-2 pb-1 text-center text-[11.5px] text-muted-foreground" data-testid="peek-screentime-updated">
        更新时间 · 今天 {data.updatedAt}
      </p>
      <p className="px-2 pb-1 text-center text-[12px] leading-relaxed text-muted-foreground" data-testid="peek-screentime-flavor-day">
        大半的微信时间，都在跟{data.ownerName || '机主'}聊天
      </p>
      {/* 右下角全局漂浮桌宠让位留白：末几行能滚出桌宠遮挡区 */}
      <div className="h-[76px]" aria-hidden="true" />
    </div>
  );
}

/** 设置子页导航壳（返回键 + 居中标题；pt-54 顶垫，绝对定位覆盖主列表保滚动位置） */
function PeekSettingsSubShell({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return (
    <div className="peek-page-in absolute inset-0 z-30 flex flex-col bg-background text-foreground">
      <div className="relative shrink-0 pt-[54px]">
        <div className="relative flex h-11 shrink-0 items-center justify-center px-14">
          <button
            type="button"
            aria-label="返回"
            onClick={onBack}
            className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-foreground transition active:bg-black/[0.06] dark:active:bg-white/10"
          >
            <ChevronLeft className="h-6 w-6" strokeWidth={2.4} />
          </button>
          <span className="max-w-full truncate text-[17px] font-semibold text-foreground">{title}</span>
        </div>
      </div>
      <div className="no-scrollbar relative flex-1 overflow-y-auto">
        <div className="px-4 pb-[44px] pt-1">{children}</div>
      </div>
    </div>
  );
}

export function PeekSecretPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, charName, ownerName, contact } = ctx;
  const d = pack.device;
  const theme = useSettings((s) => s.theme);
  const systemDark = useSystemDark();
  /* v4.9.89：深浅与「显示与亮度」值跟 TA 的外观走（主题页可选择 + kv 持久化） */
  const dark =
    ctx.look?.appearance === 'dark' ||
    (ctx.look?.appearance !== 'light' && selectResolvedTheme(theme, systemDark) === 'dark');
  const taAvatar = useTaAvatar(contact);
  /* v4.9.93 机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」：
   * 本地确定性生成（按联系人 id + 日期哈希：当天刷新稳定、隔天自然变化），不走 LLM——零生成失败面 */
  const screenTime = useMemo(() => peekScreenTimeOf(contact.id, ownerName || ''), [contact.id, ownerName]);
  /* v4.9.99 每日报告数据 + 视图切换（默认「今天」，可切回「近30天」月视图） */
  const screenTimeDay = useMemo(() => peekScreenTimeDayOf(contact.id, ownerName || ''), [contact.id, ownerName]);
  const [stView, setStView] = useState<'day' | 'month'>('day');
  const [airplane, setAirplane] = useState(false);
  const [sub, setSub] = useState<
    null | { kind: 'profile' } | { kind: 'about' } | { kind: 'screentime' } | { kind: 'plain'; title: string; desc: string }
  >(null);

  const appearanceName =
    TA_APPEARANCES.find((o) => o.value === ctx.look?.appearance)?.name ??
    TA_APPEARANCES[hashOf(ctx.contact.id, 7) % 3].name;
  const wallDesc = ctx.wall?.desc || d.wallpaper || 'TA 的壁纸';
  const wrapCls = 'mx-4 mt-4';

  return (
    <div
      className={`relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground ${dark ? 'settings-dark' : ''}`}
      style={dark ? PEEK_SETTINGS_DARK_TOKENS : PEEK_SETTINGS_LIGHT_TOKENS}
    >
      {/* sticky 头：返回 TA 主屏箭头 + 19px 粗体「设置」（v4.9.93 机主令「右上角的TA的手机删除」——右侧胶囊退役） */}
      <div className="sticky top-0 z-20 shrink-0 bg-background/80 pt-[54px] backdrop-blur-xl">
        <div className="flex h-11 items-center gap-1.5 px-4">
          <button
            type="button"
            onClick={ctx.onBack}
            aria-label="返回 TA 主屏幕"
            className="flex h-11 w-11 items-center justify-center rounded-full text-foreground transition-colors active:bg-black/[0.06]"
          >
            <ChevronLeft className="h-6 w-6" strokeWidth={2.4} />
          </button>
          <span className="truncate text-[19px] font-bold leading-none tracking-tight">设置</span>
        </div>
      </div>
      <div className="no-scrollbar flex-1 overflow-y-auto">
        <div className="pb-[76px]">
          {/* Apple ID 卡（TA 头像 + 名字 + Apple 账户、iCloud、媒体与购买项目） */}
          <div className={`${wrapCls} mt-3 divide-y divide-black/[0.05] dark:divide-white/[0.10]`}>
            <GroupCard>
              <button
                type="button"
                aria-label={`查看${charName}的资料`}
                onClick={() => setSub({ kind: 'profile' })}
                className="flex w-full items-center gap-4 p-4 text-left transition-colors active:bg-black/[0.05] dark:active:bg-white/[0.08]"
              >
                {taAvatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={taAvatar} alt={charName} className="h-[56px] w-[56px] shrink-0 rounded-full object-cover" />
                ) : (
                  <span className="flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#D8D8DD] to-[#AEB0B8]">
                    <User className="h-7 w-7 text-[#7C7C84]" strokeWidth={1.8} aria-hidden="true" />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[22px] font-semibold leading-tight">{charName}</span>
                  <span className="mt-1 block truncate text-[13px] text-zinc-500 dark:text-zinc-400">
                    Apple 账户、iCloud、媒体与购买项目
                  </span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500/60 dark:text-zinc-400" aria-hidden="true" />
              </button>
            </GroupCard>
          </div>

          {/* 无线控制：飞行模式 51×31 绿开关 / 无线局域网 / 蓝牙 */}
          <div className={wrapCls}>
            <GroupCard>
              <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
                <RowIcon icon={Plane} tone={TONE_ORANGE} />
                <span className="min-w-0 flex-1 truncate text-[16px]">飞行模式</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={airplane}
                  aria-label="飞行模式"
                  onClick={() => setAirplane(!airplane)}
                  className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${
                    airplane ? 'bg-[#34C759]' : 'bg-black/15 dark:bg-white/25'
                  }`}
                >
                  <span
                    className={`pointer-events-none absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.25)] transition-transform duration-200 ${
                      airplane ? 'translate-x-[20px]' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
              <MainRow icon={Wifi} tone={TONE_BLUE} label="无线局域网" value="已连接" onClick={() => setSub({ kind: 'plain', title: '无线局域网', desc: `${d.model} 连着「${charName} 家的 Wi-Fi」——信号满格，TA 躲在被窝里也能上网`} )} />
              <MainRow icon={Bluetooth} tone={TONE_BLUE} label="蓝牙" value="已开启" onClick={() => setSub({ kind: 'plain', title: '蓝牙', desc: 'TA 的耳机、手表都连着呢——就是偶尔想连你的设备听听歌'} )} />
            </GroupCard>
          </div>

          {/* v4.9.93 机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」：
              iOS 同款顶层行（沙漏图标），值 = TA 今天的真实使用时长，点开看整页报告 */}
          <div className={wrapCls}>
            <GroupCard>
              <MainRow
                icon={Hourglass}
                tone={TONE_PURPLE}
                label="屏幕使用时间"
                value={screenTimeDay.todayShort}
                onClick={() => setSub({ kind: 'screentime' })}
              />
            </GroupCard>
          </div>

          {/* 通用组：通知 / 声音与触感 / 显示与亮度 / 墙纸 */}
          <div className={wrapCls}>
            <GroupCard>
              <MainRow icon={Bell} tone={TONE_RED} label="通知" onClick={() => setSub({ kind: 'plain', title: '通知', desc: `TA 的手机里，${ownerName || '机主'}的消息永远置顶、永远响铃`} )} />
              <MainRow icon={Volume2} tone={TONE_PINK} label="声音与触感" onClick={() => setSub({ kind: 'plain', title: '声音与触感', desc: '铃声、触感反馈都是 TA 自己挑的——你一找 TA，响的还是那个调调'} )} />
              <MainRow icon={Sun} tone={TONE_BLUE} label="显示与亮度" value={appearanceName} onClick={() => setSub({ kind: 'plain', title: '显示与亮度', desc: `TA 的手机当前用的是${appearanceName}外观，和 TA 的心情保持一致`} )} />
              <MainRow icon={ImageIcon} tone={TONE_CYAN} label="墙纸" value={wallDesc} onClick={() => setSub({ kind: 'plain', title: '墙纸', desc: `${wallDesc}——去「主题」App 能看 TA 的壁纸长什么样，还能给 TA 换一张`} )} />
            </GroupCard>
          </div>

          {/* 电池 */}
          <div className={wrapCls}>
            <GroupCard>
              <MainRow icon={Zap} tone={TONE_GREEN} label="电池" value={`${d.battery}%`} onClick={() => setSub({ kind: 'plain', title: '电池', desc: `电量还剩 ${d.battery}%——${d.battery > 60 ? '刚充满，TA 随时能回你消息' : '快没电了，TA 说不定马上要失联'}`} )} />
            </GroupCard>
          </div>

          {/* 隐私与安全性 */}
          <div className={wrapCls}>
            <GroupCard>
              <MainRow icon={ShieldCheck} tone={TONE_BLUE} label="隐私与安全性" onClick={() => setSub({ kind: 'plain', title: '隐私与安全性', desc: 'TA 没藏什么见不得人的——手机都给你了，随便翻'} )} />
            </GroupCard>
          </div>

          {/* 关于本机组：机型 / 运营商 / 存储 / 系统版本 → 关于页 */}
          <div className={wrapCls}>
            <GroupCard>
              <MainRow icon={Info} tone={TONE_GRAY} label="机型" value={d.model} onClick={() => setSub({ kind: 'about' })} />
              <MainRow icon={Signal} tone={TONE_GREEN} label="运营商" value={d.carrier} onClick={() => setSub({ kind: 'about' })} />
              <MainRow icon={Package} tone={TONE_PURPLE} label="存储空间" value={d.storage} onClick={() => setSub({ kind: 'about' })} />
              <MainRow icon={Lock} tone={TONE_GRAY} label="系统版本" value="iOS Web 1.0.0" onClick={() => setSub({ kind: 'about' })} />
            </GroupCard>
          </div>

          {/* v4.9.89 机主令：类似 AI 提示全部删除 */}
        </div>
      </div>

      {/* ---------------- 子页：TA 资料页（Apple ID 卡点进来） ---------------- */}
      {sub?.kind === 'profile' && (
        <PeekSettingsSubShell title="Apple 账户" onBack={() => setSub(null)}>
          <div className="mt-2 flex flex-col items-center pb-4 pt-2">
            {taAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={taAvatar} alt={charName} className="h-[96px] w-[96px] rounded-full object-cover shadow-[0_10px_28px_rgba(0,0,0,0.16)] ring-[3px] ring-background" />
            ) : (
              <DefaultAvatar size={96} />
            )}
            <p className="mt-3 text-[24px] font-bold leading-tight">{charName}</p>
            <span className="mt-1.5 rounded-full bg-black/[0.05] px-3 py-1 text-[11.5px] font-medium text-muted-foreground dark:bg-white/[0.08]">
              {contact.kind === 'npc' ? '配角' : contact.relation || contact.occupation || 'TA'}
              {contact.region ? ` · ${contact.region}` : ''}
            </span>
          </div>
          <div className="mt-2">
            <GroupCard>
              <PeekDetailRow label="机型" value={d.model} />
              <PeekDetailRow label="运营商" value={d.carrier} />
              <PeekDetailRow label="存储空间" value={d.storage} />
              <PeekDetailRow label="电量" value={`${d.battery}%`} />
              <PeekDetailRow label={`给${ownerName || '机主'}的备注`} value={pack.remark || '（还没设置）'} />
            </GroupCard>
          </div>
          {/* v4.9.89 机主令：人设展示提示删除 */}
        </PeekSettingsSubShell>
      )}

      {/* ---------------- 子页：关于本机 ---------------- */}
      {sub?.kind === 'about' && (
        <PeekSettingsSubShell title="关于本机" onBack={() => setSub(null)}>
          <div className="mt-2">
            <GroupCard>
              <PeekDetailRow label="名称" value={d.model} />
              <PeekDetailRow label="系统版本" value="iOS Web 1.0.0" />
              <PeekDetailRow label="运营商" value={d.carrier} />
              <PeekDetailRow label="存储空间" value={d.storage} />
              <PeekDetailRow label="电量" value={`${d.battery}%`} />
            </GroupCard>
            {/* v4.9.89 机主令：AI 生成说明提示删除 */}
          </div>
        </PeekSettingsSubShell>
      )}

      {/* ---------------- 子页：屏幕使用时间（v4.9.93 机主令「就是可以看他的屏幕使用时间」） ---------------- */}
      {sub?.kind === 'screentime' && (
        <PeekSettingsSubShell title="屏幕使用时间" onBack={() => setSub(null)}>
          {/* v4.9.99 机主令「屏幕使用时间变成我发给你的」：默认每日报告，可切「近30天」月视图 */}
          <div
            className="mx-4 mt-3 flex rounded-[10px] bg-black/[0.05] p-[3px] dark:bg-white/[0.08]"
            role="tablist"
            aria-label="屏幕使用时间视图切换"
            data-testid="peek-screentime-view-switch"
          >
            <button
              type="button"
              role="tab"
              aria-selected={stView === 'day'}
              onClick={() => setStView('day')}
              data-testid="peek-screentime-tab-day"
              className={`flex-1 rounded-[7px] py-[6px] text-[13px] font-semibold leading-none transition ${
                stView === 'day'
                  ? 'bg-white text-black/85 shadow-[0_1px_4px_rgba(0,0,0,0.12)] dark:bg-white/20 dark:text-white'
                  : 'text-black/40 dark:text-white/45'
              }`}
            >
              今天
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stView === 'month'}
              onClick={() => setStView('month')}
              data-testid="peek-screentime-tab-month"
              className={`flex-1 rounded-[7px] py-[6px] text-[13px] font-semibold leading-none transition ${
                stView === 'month'
                  ? 'bg-white text-black/85 shadow-[0_1px_4px_rgba(0,0,0,0.12)] dark:bg-white/20 dark:text-white'
                  : 'text-black/40 dark:text-white/45'
              }`}
            >
              近30天
            </button>
          </div>
          {stView === 'day' ? (
            <PeekScreenTimeDailyReport data={screenTimeDay} />
          ) : (
            <PeekScreenTimeReport data={screenTime} />
          )}
        </PeekSettingsSubShell>
      )}

      {/* ---------------- 子页：通用说明子页（顶栏 + SectionLabel + 说明文字 + 空态卡） ---------------- */}
      {sub?.kind === 'plain' && (
        <PeekSettingsSubShell title={sub.title} onBack={() => setSub(null)}>
          <SectionLabel icon={Info} tone={TONE_GRAY}>
            {charName} 的{sub.title}
          </SectionLabel>
          <GroupCard>
            <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/[0.05] text-muted-foreground dark:bg-white/[0.08]" aria-hidden="true">
                <Info className="h-8 w-8" strokeWidth={1.6} />
              </span>
              <p className="text-[14.5px] font-medium text-foreground">{sub.title}</p>
              <p className="max-w-[280px] text-[13px] leading-relaxed text-muted-foreground">{sub.desc}</p>
            </div>
          </GroupCard>
        </PeekSettingsSubShell>
      )}
    </div>
  );
}
