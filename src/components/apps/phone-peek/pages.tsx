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
  type ChangeEvent, type CSSProperties, type ReactNode,
} from 'react';
import { motion } from 'framer-motion';
import {
  ArrowDownLeft, ArrowUpRight, CalendarDays, CameraOff, Check, ChevronLeft, ChevronRight,
  Clock, Delete, Droplets, Grid3X3, Heart, Image as ImageIcon, Images, Info, Lock,
  MessageCircle, MoreHorizontal, Music2, Phone, PhoneIncoming, PhoneMissed,
  Plus, RefreshCw, Search, Share2, Signal, SlidersHorizontal, Sparkles, Star, Sun, Thermometer,
  Timer, Trash2, User, UserPlus, UserRound, Users, Video, Voicemail, Wind, X, Zap,
} from 'lucide-react';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { BackToHome } from '@/components/ios/BackToHome';
import { GlassButton } from '@/components/ios/GlassButton';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AppStylePreview } from '@/components/apps/registry';
import { weatherGradient, weatherCodeInfo } from '@/components/apps/weather';
import { WxAvatar, WxMenuRow, WxTileIcon } from '@/components/apps/wx-app/widgets';
import {
  WxIcChannels, WxIcFavorites, WxIcGames, WxIcListen, WxIcMoments, WxIcScan, WxIcSearch,
  WxIcSettings, WxIcSticker, WxIcTheme, WxTabCompassIcon,
} from '@/components/apps/wx-icons';
import {
  BottomToolbar, GoldMoreButton, GoldNavButton, GroupHeader, NoteCard, SearchBox, SheetShell,
} from '@/components/apps/notes/notes-ui';
import { BG_WARM, GOLD_DARK, GOLD_LIGHT, MUTED_META_CLS } from '@/components/apps/notes/notes-shared';
import type { NoteRecord } from '@/lib/ios/db';
import {
  peekAlbumKey, type PeekPack, type PeekSection, type PeekSms, type PeekWeather,
} from '@/lib/phone-peek';
import { generateCharacterPhoto, imgGenConfigReady } from '@/lib/imggen';
import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import { selectResolvedTheme, useSettings, useSystemDark, type AppId, type IconStyle } from '@/lib/ios/store';
import { avatarFor, type ContactRecord } from '@/lib/contacts';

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
  /** TA 的壁纸（主题页/朋友圈封面预览用） */
  wall?: { desc: string; src: string | null } | null;
  /** 机主从自己手机上传 TA 的壁纸（dataURL；主屏+锁屏+朋友圈封面即时生效并缓存） */
  onWallUpload?: (src: string) => void;
  /** 换回 AI 生成的壁纸（清掉机主上传的那张，回到 AI 描述生成） */
  onWallReset?: () => void;
}

/** 真实聊天行（机主手机里存的那份记录；me=true 为机主发的） */
export interface RealChatLine {
  me: boolean;
  text: string;
  time: number;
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
            className={`flex shrink-0 items-center gap-1 px-3 py-1.5 text-[12px] font-medium transition active:scale-95 disabled:opacity-50 ${PILL} ${AMBER_TXT}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
            换一批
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
      <div className="mt-1 text-[11px]">点右上角「换一批」重新生成</div>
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
  /** me=true = TA 发的（TA 手机里靠右绿泡） */
  lines: { me: boolean; text: string }[];
}

/** 微信聊天页气泡：TA 自己 = 右侧 #95EC69 绿泡；对方 = 左侧白泡（深色 #2C2C2E） */
function WxChatBubble({ me, text, avatar }: { me: boolean; text: string; avatar: ReactNode }) {
  return (
    <div className={`flex w-full items-end gap-2 ${me ? 'justify-end' : 'justify-start'}`}>
      {!me && avatar}
      <div
        className={`max-w-[70%] whitespace-pre-wrap break-words rounded-[6px] px-3 py-[7px] text-[15px] leading-relaxed shadow-sm ${
          me ? 'bg-[#95EC69] text-black' : 'bg-white text-black dark:bg-[#2C2C2E] dark:text-white'
        }`}
      >
        {text}
      </div>
      {me && avatar}
    </div>
  );
}

export function PeekWxPage({ ctx, realMsgs, realSource }: { ctx: PeekPageCtx; realMsgs: RealChatLine[]; realSource: string }) {
  const { pack, contact, charName, ownerName, ownerAvatar } = ctx;
  const taAvatar = useTaAvatar(contact);
  const [tab, setTab] = useState<WxTab>('chats');
  const [openChat, setOpenChat] = useState<WxSession | null>(null);
  const [momentsOpen, setMomentsOpen] = useState(false);
  const [toastMsg, showToast] = usePeekToast();
  const busy = ctx.busySection === 'wxChats' || ctx.busySection === 'moments';

  const sessions = useMemo<WxSession[]>(() => {
    const ownerSession: WxSession = {
      key: 'owner',
      name: pack.remark || ownerName || '机主',
      sub: ownerName || '机主',
      avatar: ownerAvatar,
      preview: realMsgs.length > 0 ? realMsgs[realMsgs.length - 1].text : '（和机主的聊天记录存在这部手机里）',
      time: realMsgs.length > 0 ? realMsgs[realMsgs.length - 1].time : 0,
      pinned: true,
      // 真实聊天：me=true 是机主发的 → 在 TA 手机里 TA 的消息靠右，取反
      lines: realMsgs.map((m) => ({ me: !m.me, text: m.text })),
    };
    const peerSessions: WxSession[] = pack.wxChats.map((chat, i) => ({
      key: `peer-${i}`,
      name: chat.peer,
      sub: chat.relation,
      avatar: null,
      preview: chat.lines.length > 0 ? chat.lines[chat.lines.length - 1].text : '',
      time: 0,
      pinned: false,
      lines: chat.lines.map((ln) => ({ me: ln.me, text: ln.text })),
    }));
    return [ownerSession, ...peerSessions];
  }, [ownerAvatar, ownerName, pack.remark, pack.wxChats, realMsgs]);

  const backOut = useCallback(() => {
    if (openChat) setOpenChat(null);
    else if (momentsOpen) setMomentsOpen(false);
    else ctx.onBack();
  }, [ctx, momentsOpen, openChat]);

  const refreshSection: PeekSection = momentsOpen ? 'moments' : 'wxChats';
  const taAvatarEl = <WxAvatar src={taAvatar} alt={charName} size={38} />;

  // ---------------- 聊天详情页（同款绿泡聊天页） ----------------
  if (openChat) {
    return (
      <div className="relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
        <div className="flex min-h-11 shrink-0 items-center gap-1 border-b border-black/5 bg-[#EDEDED] px-2 pt-[54px] dark:border-white/10 dark:bg-[#111111]">
          <button
            type="button"
            aria-label="返回会话列表"
            onClick={() => setOpenChat(null)}
            className="-ml-1 p-1 text-black/75 transition active:opacity-50 dark:text-white/75"
          >
            <ChevronLeft className="h-[23px] w-[23px]" strokeWidth={2.2} />
          </button>
          <span className="flex-1 truncate text-center text-[17px] font-medium">{openChat.name}</span>
          <span className="w-6" aria-hidden="true" />
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="flex flex-col gap-3.5">
            {openChat.lines.length === 0 ? (
              <p className="py-10 text-center text-[13px] text-black/35 dark:text-white/35">还没有聊天记录</p>
            ) : (
              openChat.lines.map((ln, i) => (
                <WxChatBubble
                  key={i}
                  me={ln.me}
                  text={ln.text}
                  avatar={ln.me ? taAvatarEl : <WxAvatar src={openChat.avatar} alt={openChat.name} size={38} />}
                />
              ))
            )}
            {openChat.key === 'owner' && (
              <p className="pt-1 text-center text-[10px] leading-relaxed text-black/30 dark:text-white/30">
                ↑ 保存在这部手机里的真实聊天记录（来自机主的{realSource}）
              </p>
            )}
          </div>
        </div>
        <div className="shrink-0 border-t border-black/10 bg-[#F7F7F7] px-3 py-2 dark:border-white/10 dark:bg-[#1A1A1A]">
          <div className="flex h-9 items-center rounded-[4px] bg-white px-3 text-[13px] text-black/30 dark:bg-[#2C2C2E] dark:text-white/30">
            只能看 TA 的聊天，发不了消息
          </div>
        </div>
      </div>
    );
  }

  // ---------------- 朋友圈页（同款朋友圈：封面 + 蓝名字 + 互动灰盒） ----------------
  if (momentsOpen) {
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-white text-black dark:bg-[#111111] dark:text-white">
        <div className="flex min-h-11 shrink-0 items-center gap-1 border-b border-black/5 bg-white px-2 pt-[54px] dark:border-white/10 dark:bg-[#111111]">
          <button
            type="button"
            aria-label="返回发现页"
            onClick={() => setMomentsOpen(false)}
            className="-ml-1 p-1 text-black/75 transition active:opacity-50 dark:text-white/75"
          >
            <ChevronLeft className="h-[23px] w-[23px]" strokeWidth={2.2} />
          </button>
          <span className="flex-1 truncate text-center text-[17px] font-medium">朋友圈</span>
          <button
            type="button"
            aria-label="换一批朋友圈"
            disabled={busy}
            onClick={() => ctx.onRefresh('moments')}
            className="flex h-8 items-center gap-1 rounded-full bg-black/[0.06] px-2.5 text-[11px] font-medium text-black/60 transition active:scale-95 disabled:opacity-40 dark:bg-white/[0.08] dark:text-white/60"
          >
            <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
            换一批
          </button>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
          {/* 封面区 */}
          <div className="relative h-[200px] overflow-hidden">
            {ctx.wall?.src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={ctx.wall.src} alt="" className="absolute inset-0 h-full w-full object-cover" />
            ) : (
              <div
                className="absolute inset-0"
                style={{ background: 'linear-gradient(160deg,#f3c9a5 0%,#e8977c 50%,#c96f66 100%)' }}
              />
            )}
            <div className="absolute inset-0 bg-black/10" />
            <div className="absolute bottom-3 right-4 flex items-end gap-2.5">
              <p className="mb-1 text-[17px] font-semibold text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.5)]">{charName}</p>
              <WxAvatar src={taAvatar} alt={charName} size={56} />
            </div>
          </div>
          {/* 动态列表 */}
          {pack.moments.length === 0 ? (
            <p className="py-14 text-center text-[14px] text-black/35 dark:text-white/35">TA 最近没发朋友圈</p>
          ) : (
            <div className="flex flex-col px-4 pt-3">
              {pack.moments.map((m, i) => (
                <article key={i} className="flex gap-2.5 border-b border-black/5 py-3 last:border-0 dark:border-white/10">
                  <WxAvatar src={taAvatar} alt={charName} size={42} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-medium leading-snug text-[#576B95]">{charName}</p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed">{m.text}</p>
                    {(m.likes.length > 0 || m.comments.length > 0) && (
                      <div className="mt-2 rounded-[4px] bg-[#F7F7F7] px-2.5 py-1.5 text-[13px] leading-relaxed text-black/70 dark:bg-[#1A1A1A] dark:text-white/70">
                        {m.likes.length > 0 && <div>♡ {m.likes.join('、')}</div>}
                        {m.comments.map((c, ci) => (
                          <div key={ci}>
                            <span className="font-medium text-[#576B95]">{c.name}</span>：{c.text}
                          </div>
                        ))}
                      </div>
                    )}
                    <p className="mt-1.5 text-[12px] text-black/35 dark:text-white/35">{m.when}</p>
                  </div>
                </article>
              ))}
              <p className="py-3 text-center text-[11px] text-black/30 dark:text-white/30">
                TA 的朋友圈由 AI 按人设生成 · 「我们」的聊天是真实记录
              </p>
            </div>
          )}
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
      onClick={() => setOpenChat(s)}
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
    <div className="relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
      {/* 顶栏（同款 wx-nav；pt-54 顶垫——页面底色铺到物理屏顶，全局状态栏浮在上方） */}
      <div className="wx-nav shrink-0 pt-[54px]">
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
              className="flex h-8 items-center gap-1 rounded-full bg-black/[0.06] px-2.5 text-[11px] font-medium text-black/60 transition active:scale-95 disabled:opacity-40 dark:bg-white/[0.08] dark:text-white/60"
            >
              <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
              换一批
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
            <p className="px-4 py-3 text-center text-[10px] leading-relaxed text-black/30 dark:text-white/30">
              TA 与亲友的聊天由 AI 按人设生成 · 置顶的「{pack.remark || ownerName || '机主'}」是真实聊天记录
            </p>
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
                  onClick={() => setOpenChat(s)}
                  className="wx-menu-row relative flex w-full items-center gap-3 px-4 py-[11px] text-left transition active:bg-black/[0.04] dark:active:bg-white/[0.06]"
                >
                  <WxAvatar src={s.avatar} alt={s.name} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px]">{s.name}</span>
                    <span className="mt-0.5 block truncate text-[12px] text-black/40 dark:text-white/40">
                      {s.key === 'owner' ? `TA 给你设的备注就在这格 · ${s.sub}` : s.sub}
                    </span>
                  </span>
                </button>
              ))}
              <p className="px-4 py-3 text-[11px] text-black/30 dark:text-white/30">TA 通讯录里的亲友由 AI 按人设生成</p>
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
              <WxMenuRow label="视频号" icon={<WxIcChannels />} onClick={() => showToast('TA 的视频号还是个秘密')} />
            </div>
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              <WxMenuRow first label="扫一扫" icon={<WxIcScan />} onClick={() => showToast('扫不出来，TA 把二维码捂住了')} />
              <WxMenuRow label="听一听" icon={<WxIcListen />} onClick={() => showToast('去音乐 App 看 TA 在听什么歌吧')} />
            </div>
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              <WxMenuRow first label="搜一搜" icon={<WxIcSearch />} onClick={() => showToast('TA 藏得太深，搜不到')} />
              <WxMenuRow label="游戏" icon={<WxIcGames />} onClick={() => ctx.onOpenApp?.('gamerecord')} />
              <WxMenuRow label="主题" icon={<WxIcTheme />} onClick={() => ctx.onOpenApp?.('themes')} />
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
                  <span className="mt-1.5 inline-block rounded-[4px] bg-[#F2F2F2] px-2 py-[3px] text-[11px] text-black/50 dark:bg-white/10 dark:text-white/50">
                    {contact.kind === 'npc' ? '配角' : contact.relation || contact.occupation || 'TA'}
                  </span>
                </div>
                <ChevronRight className="h-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} aria-hidden="true" />
              </div>
            </div>
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              <WxMenuRow first label="收藏" icon={<WxIcFavorites />} onClick={() => showToast('TA 收藏的都是和你的回忆')} />
              <WxMenuRow label="表情" icon={<WxIcSticker />} onClick={() => showToast('TA 的表情包太多，就不给你看了')} />
            </div>
            <div className="wx-panel bg-white dark:bg-[#1A1A1A]">
              <WxMenuRow first label="设置" icon={<WxIcSettings />} onClick={() => showToast('设置里的小心思在「设置」App 里')} />
            </div>
            <p className="px-4 pt-1 text-center text-[11px] text-black/30 dark:text-white/30">
              {charName} 的微信 · 资料按 TA 的人设展示
            </p>
          </div>
        )}
      </div>

      {/* 底部 tab 栏（同款 wx-tabbar） */}
      <div className="wx-tabbar shrink-0 border-t border-black/10 bg-[#F7F7F7] pb-[16px] dark:border-white/10 dark:bg-[#1A1A1A]">
        <div className="flex h-[46px] items-stretch">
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
  const busy = ctx.busySection === 'sms';

  if (openThread) {
    return (
      <IOSScreen>
        <IOSNavBar
          inline
          title={openThread.from}
          left={<BackToHome className="static!" onClick={() => setOpenThread(null)} />}
        />
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-label="短信内容">
          <p className="mb-3 text-center text-[11px] text-muted-foreground">{openThread.when || '最近'}</p>
          <div className="flex justify-start">
            <div className="max-w-[78%] whitespace-pre-wrap break-words rounded-[18px] rounded-bl-[5px] bg-muted px-3.5 py-2 text-[15px] leading-relaxed text-foreground">
              {openThread.text}
            </div>
          </div>
          <p className="mt-6 text-center text-[11px] text-muted-foreground">TA 的收件箱只能看，回不了</p>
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
                <DefaultAvatar size={52} className="shrink-0" />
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
            <div className={`relative flex items-center gap-3 overflow-hidden rounded-[22px] p-3.5 ${GLASS}`}>
              <Heart className="absolute -right-3 -top-3 h-16 w-16 fill-[#e8617c] opacity-10" aria-hidden="true" />
              {ownerAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ownerAvatar} alt="" className="h-[52px] w-[52px] shrink-0 rounded-full object-cover ring-2 ring-[#f2b6c1]" />
              ) : (
                <DefaultAvatar size={52} className="shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-foreground">{ownerName || '机主'}</p>
                <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                  TA 给你设的备注：<span className="font-medium text-[#c2707e]">{pack.remark || '（还没设置）'}</span>
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-[#f7d9df] px-2.5 py-1 text-[10.5px] font-semibold text-[#a2454f] dark:bg-[#3a2a2c] dark:text-[#f0b8c0]">
                置顶 · 最重要的人
              </span>
            </div>
            {pack.wxChats.map((c, i) => (
              <div key={i} className={`flex items-center gap-3 rounded-[22px] p-3.5 ${GLASS_SOFT}`}>
                <DefaultAvatar size={44} className="shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14.5px] font-medium text-foreground">{c.peer}</p>
                  <p className="truncate text-[12px] text-muted-foreground">{c.relation}</p>
                </div>
                <MessageCircle className="h-4 w-4 shrink-0 text-muted-foreground/50" strokeWidth={2.2} aria-hidden="true" />
              </div>
            ))}
            <p className="mt-1 text-center text-[11px] text-muted-foreground/70">
              TA 通讯录里的其他亲友由 AI 按人设生成
            </p>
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

export function PeekCallsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, ownerName, ownerAvatar } = ctx;
  const [tab, setTab] = useState<PeekPhoneTab>('recents');
  const [seg, setSeg] = useState<'all' | 'miss'>('all');
  const [query, setQuery] = useState('');
  const [dial, setDial] = useState('');
  const [toastMsg, showToast] = usePeekToast();
  const busy = ctx.busySection === 'calls';

  const logs = useMemo(() => {
    const q = query.trim();
    return pack.calls
      .filter((c) => (seg === 'all' ? true : c.kind === 'miss'))
      .filter((c) => (q ? c.name.includes(q) : true));
  }, [pack.calls, query, seg]);

  const dirIcon = (kind: 'miss' | 'in' | 'out') => {
    if (kind === 'out') return <ArrowUpRight className="h-[13px] w-[13px] text-muted-foreground" strokeWidth={2.4} />;
    const color = kind === 'miss' ? 'text-[#FF3B30] dark:text-[#FF453A]' : 'text-[#34C759]';
    return <ArrowDownLeft className={`h-[13px] w-[13px] ${color}`} strokeWidth={2.4} />;
  };
  const dirLabel = (kind: 'miss' | 'in' | 'out') => (kind === 'miss' ? '未接来电' : kind === 'in' ? '呼入' : '呼出');

  const renderCallRow = (name: string, kind: 'miss' | 'in' | 'out', when: string, topBorder: boolean) => (
    <li className={topBorder ? 'border-t border-border/50' : ''}>
      <div className="flex items-center gap-1.5 pl-3.5 pr-2 transition-colors active:bg-muted/60">
        <span className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left">
          <DefaultAvatar size={44} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-[16px] font-semibold leading-snug ${kind === 'miss' ? 'text-[#FF3B30] dark:text-[#FF453A]' : 'text-foreground'}`}>
              {name}
            </span>
            <span className="mt-0.5 flex items-center gap-1 text-[12.5px] text-muted-foreground">
              {dirIcon(kind)}
              <span className="truncate tabular-nums">{dirLabel(kind)}</span>
            </span>
          </span>
          <span className="shrink-0 text-[13.5px] tabular-nums text-muted-foreground">{when}</span>
        </span>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" aria-hidden="true">
          <Info className="h-[19px] w-[19px] text-[#0A84FF]" strokeWidth={1.8} />
        </span>
      </div>
    </li>
  );

  return (
    <IOSScreen>
      <div className="relative flex h-full w-full flex-col overflow-hidden">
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
                className="flex items-center gap-1.5 rounded-full bg-foreground/[0.08] px-3.5 py-[7px] text-[13px] font-medium leading-none text-foreground transition-all active:scale-95 active:bg-foreground/[0.16] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} />
                换一批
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
                    {pack.calls.length === 0 ? '点右上角「换一批」给 TA 生成通话记录' : '切换回「所有」看看全部记录'}
                  </p>
                </div>
              ) : (
                <ul className="mx-4 overflow-hidden rounded-[14px] bg-card" data-testid="peek-recents-list">
                  {logs.map((c, i) => renderCallRow(c.name, c.kind, c.when, i > 0))}
                </ul>
              )}
            </div>
          </div>
        )}

        {tab === 'favorites' && (
          <div className="flex-1 overflow-y-auto px-4 pb-2">
            <div className="flex flex-col items-center justify-center gap-2 px-10 pt-24 text-center">
              <Star className="h-10 w-10 fill-[#F5B800] text-[#F5B800]" aria-hidden="true" />
              <p className="text-[15px] font-semibold text-foreground">TA 的个人收藏</p>
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {ownerName || '机主'}排在 TA 收藏夹的第一位，其次是 TA 最常联系的人
              </p>
            </div>
            <ul className="mt-4 overflow-hidden rounded-[14px] bg-card">
              <li>
                <div className="flex items-center gap-1.5 pl-3.5 pr-2">
                  <span className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left">
                    {ownerAvatar ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={ownerAvatar} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
                    ) : (
                      <DefaultAvatar size={44} className="shrink-0" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold leading-snug text-foreground">{ownerName || '机主'}</span>
                      <span className="mt-0.5 flex items-center gap-1 text-[12.5px] text-muted-foreground">
                        <Star className="h-[13px] w-[13px] fill-[#F5B800] text-[#F5B800]" strokeWidth={0} />
                        <span>最爱 · TA 的置顶联系人</span>
                      </span>
                    </span>
                    <PhoneIncoming className="h-4 w-4 shrink-0 text-[#34C759]" strokeWidth={2.2} aria-hidden="true" />
                  </span>
                </div>
              </li>
              {pack.wxChats.slice(0, 2).map((c, i) => (
                <li key={i} className="border-t border-border/50">
                  <div className="flex items-center gap-1.5 pl-3.5 pr-2">
                    <span className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left">
                      <DefaultAvatar size={44} className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[16px] font-semibold leading-snug text-foreground">{c.peer}</span>
                        <span className="mt-0.5 flex items-center gap-1 text-[12.5px] text-muted-foreground">
                          <Star className="h-[13px] w-[13px] text-[#F5B800]" strokeWidth={1.8} />
                          <span>常联系 · {c.relation}</span>
                        </span>
                      </span>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {tab === 'contacts' && (
          <div className="flex-1 overflow-y-auto px-4 pb-2">
            <ul className="mt-1 overflow-hidden rounded-[14px] bg-card">
              <li>
                <div className="flex items-center gap-3 px-3.5 py-2.5">
                  {ownerAvatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={ownerAvatar} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover ring-2 ring-[#f2b6c1]" />
                  ) : (
                    <DefaultAvatar size={44} className="shrink-0" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold leading-snug text-foreground">{ownerName || '机主'}</span>
                    <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">
                      TA 给你设的备注：{pack.remark || '（还没设置）'}
                    </span>
                  </span>
                  <Heart className="h-4 w-4 shrink-0 fill-[#e8617c] text-[#e8617c]" aria-hidden="true" />
                </div>
              </li>
              {pack.wxChats.map((c, i) => (
                <li key={i} className="border-t border-border/50">
                  <div className="flex items-center gap-3 px-3.5 py-2.5">
                    <DefaultAvatar size={44} className="shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold leading-snug text-foreground">{c.peer}</span>
                      <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">{c.relation}</span>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-center text-[11px] text-muted-foreground/70">TA 通讯录里的亲友由 AI 按人设生成</p>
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
                onClick={() => showToast('这是 TA 的手机，可不能真拨出去')}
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
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-10 text-center">
            <Voicemail className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
            <p className="text-[15px] font-semibold text-foreground">没有语音留言</p>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              想听 TA 的声音，去「设置」看看 TA 藏在手机里的心里话吧
            </p>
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
        {!canGen && pack.album.length > 0 && (
          <p className="px-5 pt-2 text-[11px] leading-relaxed text-muted-foreground">
            在「设置 → 图像生成」配置好生图后，AI 能真的画出 TA 的照片；现在先看照片描述
          </p>
        )}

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
          <div className="pb-4">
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
              <div className="flex h-full w-full items-center justify-center bg-black px-6">
                <div className="w-full max-w-[300px] rounded-[20px] bg-white px-5 py-6 text-center shadow-2xl dark:bg-[#2C2C2E]">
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
  const { pack, charName } = ctx;
  const theme = useSettings((s) => s.theme);
  const systemDark = useSystemDark();
  const dark = selectResolvedTheme(theme, systemDark) === 'dark';
  const gold = dark ? GOLD_DARK : GOLD_LIGHT;
  const [openNote, setOpenNote] = useState<number | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [toastMsg, showToast] = usePeekToast();
  const busy = ctx.busySection === 'notes';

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

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
      style={dark ? goldVar : { ...goldVar, backgroundColor: BG_WARM }}
    >
      {/* 页头（同款金色导航 + 大标题） */}
      <div className="shrink-0 bg-[#F3F2F8] px-4 pt-[54px] backdrop-blur-xl dark:bg-background">
        <div className="flex h-12 items-center justify-between">
          <div className="flex min-w-[68px] items-center">
            <GoldNavButton label="返回" onClick={ctx.onBack} />
          </div>
          <div className="flex min-w-[68px] items-center justify-end">
            <GoldMoreButton onClick={() => setMoreOpen(true)} label="备忘录操作" />
          </div>
        </div>
        <div className="text-[30px] font-bold leading-tight tracking-tight text-foreground">备忘录</div>
        <div className={`mt-0.5 pb-2 text-[13px] ${MUTED_META_CLS}`}>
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
              <p className="mt-3 text-center text-[11px] text-muted-foreground/70">
                TA 的备忘录由 AI 按人设与你们的记忆生成
              </p>
            </div>
          )}
        </div>
      </div>

      {/* 底部悬浮工具栏（同款金钮） */}
      <BottomToolbar
        onNewFolder={() => showToast('TA 的文件夹动不了')}
        onCompose={() => showToast('只能看 TA 的备忘录，写不了')}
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

      {/* 单条备忘录详情抽屉 */}
      <SheetShell open={openNote !== null} onClose={() => setOpenNote(null)} ariaLabel="备忘录详情">
        <div className="mx-2 pb-[calc(14px+env(safe-area-inset-bottom))]">
          <div className="max-h-[70vh] overflow-y-auto rounded-[16px] bg-white px-4 py-4 shadow-[0_10px_36px_rgba(17,24,39,0.14)] dark:bg-[#2a2a2c]">
            {openNote !== null && pack.notes[openNote] && (
              <>
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="text-[18px] font-semibold text-foreground">{pack.notes[openNote].title}</h3>
                  <span className={`shrink-0 text-[12px] ${MUTED_META_CLS}`}>{pack.notes[openNote].when || '最近'}</span>
                </div>
                <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">
                  {pack.notes[openNote].text}
                </p>
                <button
                  type="button"
                  onClick={() => setOpenNote(null)}
                  className="mt-4 w-full rounded-[14px] bg-white py-2.5 text-[16px] font-medium ring-1 ring-black/[0.04] transition active:bg-black/[0.02] dark:bg-[#2a2a2c] dark:ring-white/[0.08] dark:active:bg-white/[0.05]"
                  style={{ color: gold }}
                >
                  完成
                </button>
              </>
            )}
          </div>
        </div>
      </SheetShell>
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

              <p className="mt-5 text-center text-[11px] text-white/50">
                TA 那边的天气 · 由 AI 按 TA 的人设与所在城市虚构
              </p>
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
  const [appearance, setAppearance] = useState<'light' | 'dark' | 'auto'>(['light', 'dark', 'auto'][hashOf(ctx.contact.id, 7) % 3] as 'light' | 'dark' | 'auto');
  const [iconStyle, setIconStyle] = useState<IconStyle>(TA_ICON_STYLES[hashOf(ctx.contact.id, 13) % 3].value);
  /** 机主上传壁纸的标记 desc（「换回 AI 壁纸」按钮按它判断） */
  const UPLOADED_DESC = '机主上传';
  const uploaded = ctx.wall?.desc === UPLOADED_DESC && !!ctx.wall?.src;
  const fileRef = useRef<HTMLInputElement | null>(null);

  /** v4.9.80 机主令「TA 的壁纸可以从手机上传」：从机主手机选图，缩到最长边 1280 的
   *  JPEG dataURL（巨图防撑爆 IndexedDB），交给 ctx.onWallUpload 全局生效并缓存 */
  const onPickWall = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f || !f.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || '');
      if (!url) return;
      const img = new window.Image();
      img.onload = () => {
        const max = 1280;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        if (scale >= 1) { ctx.onWallUpload?.(url); return; }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const g = canvas.getContext('2d');
        if (!g) { ctx.onWallUpload?.(url); return; }
        g.drawImage(img, 0, 0, canvas.width, canvas.height);
        try { ctx.onWallUpload?.(canvas.toDataURL('image/jpeg', 0.86)); }
        catch { ctx.onWallUpload?.(url); }
      };
      img.onerror = () => ctx.onWallUpload?.(url);
      img.src = url;
    };
    reader.readAsDataURL(f);
  };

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
                onClick={() => setAppearance(o.value)}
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
        <p className="px-8 pt-2 text-[13px] text-muted-foreground">
          TA 的手机当前用的是{TA_APPEARANCES.find((o) => o.value === appearance)?.name}外观
        </p>

        {/* 壁纸 */}
        <div className={sectionTitle}>壁纸</div>
        <div className="grid grid-cols-2 items-stretch gap-3 px-0">
          <div className="flex flex-col overflow-hidden rounded-[20px] bg-white/60 p-3 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
            <div className="flex min-h-[20px] items-center gap-1.5">
              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={2.2} aria-hidden="true" />
              <span className="text-[13px] font-semibold leading-tight text-foreground">TA 的壁纸</span>
            </div>
            <div className="relative mt-2 h-[118px] w-[62px] self-center overflow-hidden rounded-[12px] border border-border/70 shadow-[0_2px_8px_rgba(0,0,0,0.18)]">
              {ctx.wall?.src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ctx.wall.src} alt="TA 的壁纸" className="absolute inset-0 h-full w-full object-cover" />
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
              {uploaded ? '机主给 TA 传的壁纸' : (ctx.pack.device.wallpaper || 'TA 的壁纸')}
            </p>
          </div>
          <div className="flex flex-col overflow-hidden rounded-[20px] bg-white/60 p-3 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
            <div className="flex min-h-[20px] items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={2.2} aria-hidden="true" />
              <span className="text-[13px] font-semibold leading-tight text-foreground">TA 的锁屏</span>
            </div>
            <div className="relative mt-2 h-[118px] w-[62px] self-center overflow-hidden rounded-[12px] border border-border/70 shadow-[0_2px_8px_rgba(0,0,0,0.18)]">
              {ctx.wall?.src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ctx.wall.src} alt="TA 的锁屏壁纸" className="absolute inset-0 h-full w-full object-cover" />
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
              {uploaded ? '锁屏也换上了机主传的壁纸' : '锁屏同款壁纸 · 时间是 TA 想你的时刻'}
            </p>
          </div>
        </div>

        {/* 机主上传壁纸（v4.9.80 机主令「TA 的壁纸可以从手机上传」） */}
        <div className="mt-3 flex items-center justify-center gap-2.5 px-4">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1.5 rounded-full bg-white/70 px-4 py-2 text-[13px] font-medium text-foreground shadow-sm ring-1 ring-white/70 backdrop-blur-xl transition active:scale-95 dark:bg-white/10 dark:ring-white/10"
          >
            <ImageIcon className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
            从手机上传壁纸
          </button>
          {uploaded && (
            <button
              type="button"
              onClick={() => ctx.onWallReset?.()}
              className="flex items-center gap-1.5 rounded-full bg-white/70 px-4 py-2 text-[13px] font-medium text-[#a17207] shadow-sm ring-1 ring-white/70 backdrop-blur-xl transition active:scale-95 dark:bg-white/10 dark:ring-white/10 dark:text-[#ffd35c]"
            >
              <Sparkles className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              换回 AI 壁纸
            </button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          aria-label="从手机上传 TA 的壁纸"
          className="hidden"
          onChange={onPickWall}
        />
        <p className="mt-2 px-8 text-center text-[11px] leading-relaxed text-muted-foreground">
          上传后 TA 的主屏和锁屏立刻换上这张壁纸 · 没传图时由 AI 按 TA 人设自动生成
        </p>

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
                  onClick={() => setIconStyle(opt.value)}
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

        <p className="mt-4 px-8 text-center text-[11px] leading-relaxed text-muted-foreground">
          图标与外观只在这页里看看就好 · 壁纸可以真的给 TA 换
        </p>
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

export function PeekContactsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, charName, ownerName, ownerAvatar } = ctx;
  return (
    <PageShell
      title="联系人"
      ctx={ctx}
      refresh={{ kind: 'section', section: 'wxChats' }}
      subline={`TA 的通讯录 · TA 给机主设的备注是「${pack.remark || '（还没设置备注）'}」`}
    >
      <div className="flex flex-col gap-2.5">
        <div className={`relative flex items-center gap-3 overflow-hidden rounded-[22px] p-3.5 ${GLASS}`}>
          <Heart className="absolute -right-3 -top-3 h-16 w-16 fill-[#e8617c] opacity-10" aria-hidden="true" />
          {ownerAvatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ownerAvatar} alt="" className="h-[52px] w-[52px] shrink-0 rounded-full object-cover ring-2 ring-[#f2b6c1]" />
          ) : (
            <DefaultAvatar size={52} className="shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <p className={`truncate text-[15px] font-semibold ${INK}`}>{ownerName || '机主'}</p>
            <p className="mt-0.5 truncate text-[12px] text-[#7b828a] dark:text-[#a8adb2]">
              TA 给你设的备注：<span className="font-medium text-[#c2707e]">{pack.remark || '（还没设置）'}</span>
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-[#f7d9df] px-2.5 py-1 text-[10.5px] font-semibold text-[#a2454f] dark:bg-[#3a2a2c] dark:text-[#f0b8c0]">
            置顶 · 最重要的人
          </span>
        </div>
        {pack.wxChats.map((chat, i) => (
          <div key={i} className={`flex items-center gap-3 rounded-[22px] p-3.5 ${GLASS_SOFT}`}>
            <DefaultAvatar size={44} className="shrink-0" />
            <div className="min-w-0 flex-1">
              <p className={`truncate text-[14.5px] font-medium ${INK}`}>{chat.peer}</p>
              <p className="truncate text-[12px] text-[#7b828a] dark:text-[#a8adb2]">{chat.relation}</p>
            </div>
            <MessageCircle className="h-4 w-4 shrink-0 text-[#b0b5bb]" strokeWidth={2.2} aria-hidden="true" />
          </div>
        ))}
        <p className="mt-1 text-center text-[11px] text-[#b0b5bb]">
          TA 通讯录里的其他亲友由 AI 按 {charName} 的人设生成 · 点「换一批」换一拨人
        </p>
      </div>
    </PageShell>
  );
}

/** 通用 App 内容页（主屏其余 App 全走这里） */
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
              AI 正在翻 TA 的{title}…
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

// ---------------- 设置页（关于 TA 的手机 · 心里话彩蛋；未点名，维持旧风格） ----------------

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
      <span className="text-[13.5px] text-[#5b6167] dark:text-[#a8adb2]">{label}</span>
      <span className={`min-w-0 truncate text-[13.5px] font-medium ${INK}`}>{value}</span>
    </div>
  );
}

export function PeekSecretPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, charName, ownerName } = ctx;
  const d = pack.device;
  return (
    <PageShell title="设置" ctx={ctx} refresh={{ kind: 'section', section: 'secret' }}>
      <div className={`mb-3 flex items-center gap-2.5 rounded-full px-4 py-2.5 ${GLASS}`}>
        <Signal className="h-4 w-4 text-[#8a8f95]" strokeWidth={2.2} aria-hidden="true" />
        <span className={`text-[13px] font-medium ${INK}`}>{d.carrier}</span>
        <span className="ml-auto flex items-center gap-1.5 text-[12.5px] text-[#5b6167] dark:text-[#a8adb2]">
          <Zap className="h-4 w-4 text-[#3e8e5a]" strokeWidth={2.2} aria-hidden="true" />
          {d.battery}%
        </span>
      </div>

      <div className={`mb-3 divide-y divide-black/5 overflow-hidden rounded-[22px] ${GLASS_SOFT}`}>
        <InfoRow label="机型" value={d.model} />
        <InfoRow label="壁纸" value={d.wallpaper} />
        {d.storage ? <InfoRow label="存储空间" value={d.storage} /> : null}
        <InfoRow label="电量" value={`${d.battery}%`} />
        {pack.remark ? <InfoRow label={`给${ownerName || '机主'}的备注`} value={pack.remark} /> : null}
      </div>

      {pack.secret ? (
        <div className="relative overflow-hidden rounded-[22px] border border-[#f2c1c1] bg-gradient-to-br from-[#fdf1f1] to-[#fbe4e4] p-4 shadow-sm dark:border-[#5c3535] dark:from-[#332323] dark:to-[#2b1c1c]">
          <div className="flex items-center gap-2">
            <Heart className="h-4 w-4 fill-[#e8617c] text-[#e8617c]" aria-hidden="true" />
            <span className="text-[13px] font-semibold text-[#a2454f] dark:text-[#f0b8c0]">TA 藏在手机里的心里话</span>
          </div>
          <p className="mt-2 whitespace-pre-wrap text-[14px] leading-relaxed text-[#7a3b44] dark:text-[#e8cbd0]">{pack.secret}</p>
          <p className="mt-2 text-right text-[11px] text-[#c49aa0] dark:text-[#7a5a60]">—— {charName}</p>
        </div>
      ) : (
        <EmptyHint text="TA 没藏什么心里话（点右上角换一批试试）" />
      )}

      <p className="mt-4 text-center text-[11px] leading-relaxed text-[#b0b5bb]">
        内容由 AI 按 {charName} 的人设与你们的记忆生成 · 仅供娱乐
      </p>
    </PageShell>
  );
}
