'use client';

/**
 * 「查手机」TA 手机内容页 · 页组 C（v4.9.80 批次：情侣空间 / 美团 / 淘宝）。
 *
 * 机主令延续（v4.9.79「和我们共用一套UI」）：TA 手机里的 App 界面与机主手机的同名 App
 * 【同一套 UI】——本文件三个页面只做「首页/主视觉层」的逐像素观感对齐，数据全部换成
 * ctx.pack.apps 里 LLM 按 TA 人设生成的 PeekAppCard（couple / meituan / taobao 三段）：
 *
 * - 情侣空间（PeekCouplePage）：对齐机主情侣空间首页——白灰渐变底 + TA 壁纸当背景合影 +
 *   白纱装饰圆、左上返回 + 「情侣空间」大标题、双头像（机主 + TA）虚线连接 + 中间
 *   「已相恋 N 天」纪念日气泡（N 从恋爱天数卡解析，兜底按联系人稳定伪随机）、
 *   「每天想你」毛玻璃大圆（静态观感版，点击弹吐司）、TA 的板块卡 2 列宫格
 *   （恋爱天数/小事记/待办…v4.9.81 点开【整页板块详情】——板块标题 + 内容全文 + when）、
 *   底部固定四功能卡 + 毛玻璃胶囊四 tab 导航，右下悬浮 想念/换背景/换一批 三圆钮；
 * - 美团（PeekMeituanPage）：对齐机主美团首页——品牌淡黄 #FFF0A8 头（从屏顶 54px 顶垫铺起，
 *   毛玻璃光斑）+ 定位行（点按返回 TA 主屏）/消息/换一批/扫一扫、白底胶囊搜索条
 *   （轮播提示词 + #FFD100 搜索钮）、8 个分类宫格瓦片（色块圆底图标 + 名字，点击弹
 *   「TA 的美团只能看看」）+「TA 的订单」列表（v4.9.81 数据换 pack.meituan 专门段
 *   PeekMtOrder：黄圆标 + 店名 + tag 胶囊 + what 两行 + 下单 when + 右侧橙色加粗 ¥price +
 *   withOwner 双头像「和机主一起」徽标 + 64px 色块缩略）；订单点开【整页订单详情】
 *   （美团订单详情风：店名大字 / 已完成状态条 / 订单信息行（时间/分类/金额/细节全文）/
 *   底部 更多/评价/再来一单 均 toast）；换一批 ctx.onRefresh('meituan')，旧缓存回落 apps.meituan；
 * - 淘宝（PeekTaobaoPage）：对齐机主淘宝首页——#FF5000 橙渐变品牌头（从屏顶铺起）+ 白字
 *   频道 tab（选中白弧）+ 橙描边白底搜索胶囊、奶油底 #FBF0E3 内容区、6 格金刚区瓦片 +
 *   页点、领券中心/百亿补贴运营双卡（静态观感版）+「TA 的购物车」/「TA 的订单」两区
 *   （v4.9.81 数据换 pack.taobao 专门段 PeekTbItem：cart=true 白卡行 + 「购物车」灰胶囊；
 *   cart=false 现有订单卡风格 + 价格 + forOwner「送你的」渐变徽标）；商品点开【整页商品详情】
 *   （橙系：大色块封面/商品名/价格大字/标签/理由全文/已下单 or 还在购物车/底部
 *   加入购物车·立即购买 均 toast）；换一批 ctx.onRefresh('taobao')，旧缓存回落 apps.taobao。
 *
 * 三个页面共守的约定（v4.9.81 机主令「抽屉改独立页」）：
 * - 懒生成：专门段（meituan/taobao）或 apps 段（couple）为空且内容包已就绪时自动刷新
 *   一次（attempted 防重，同 PeekThemesPage 写法）；生成中（busy）显示骨架屏；空态显示居中
 *   空态卡 + 换一批。
 * - 换一批：页内刷新入口（RefreshCw，busy 时 animate-spin + disabled）；meituan/taobao 走
 *   ctx.onRefresh 对应专门段。
 * - 点击看内容：每条记录点开都是【单独整页详情界面】（peek-page-in 进场，返回列表用页内
 *   state，返回 TA 主屏才用 ctx.onBack()），不再用底部抽屉。
 * - 顶部状态栏：页面根 flex h-full w-full flex-col + 自带 pt-[54px] 顶垫，品牌头部背景
 *   从 y=0 铺满物理屏顶（全屏显示）；详情页根自带自己的页面底色（美团详情 #F4F5F7、
 *   淘宝详情 #FBF0E3）；深色模式跟随各自机主版（情侣空间有 zinc 深色变体，
 *   美团/淘宝机主版无深色变体则保持原样）。
 * - 代码零 emoji，图标一律 lucide-react；页底小字注明内容由 AI 按 TA 人设生成。
 * 全部为展示组件，数据由 PhonePeekApp 从内容包（LLM 生成 + kv 缓存）经 PeekPageCtx 传入。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Armchair, ArrowLeft, BookHeart, BookOpen, Building, Cake, Camera, CarFront, Check, CircleCheck,
  ChevronLeft, ChevronRight, Clapperboard, Compass, Cross, Gamepad2, Gift, Headphones, Heart, House,
  Image as ImageIcon, Leaf, ListTodo, MapPin, MessageCircleHeart, MessageCircleMore, MessageSquare,
  MoreHorizontal, NotebookPen, Package, Pencil, Pin, Plane, Play, RefreshCw, ScanLine, Shirt,
  ShoppingBag, ShoppingCart, Smartphone, Smile, Sparkles, Store, Ticket, User, Utensils, Zap,
  Crown, Search, type LucideIcon,
} from 'lucide-react';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { avatarFor } from '@/lib/contacts';
import type { PeekAppCard, PeekMtOrder, PeekTbItem } from '@/lib/phone-peek';
import type { PeekPageCtx } from './pages';

// ---------------- 页组 C 共用小件 ----------------

/** 轻量吐司（同 pages.tsx 的 PeekToast 样式，本文件内自建不导出） */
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
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  const show = (m: string) => {
    setMsg(m);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(''), 2600);
  };
  return [msg, show];
}

/** 通用 App 卡片懒生成（apps 段；照抄 PeekThemesPage 的 attempted 防重写法） */
function useAppCards(ctx: PeekPageCtx, appId: string): { cards: PeekAppCard[]; busy: boolean } {
  const cards = ctx.pack.apps?.[appId] ?? [];
  const busy = ctx.busyApp === appId;
  const bootOk = ctx.pack.createdAt > 0;
  const attempted = useRef(false);

  // 首次打开还没有该 App 的卡片 → 懒生成一次
  useEffect(() => {
    if (cards.length === 0 && bootOk && !busy && !attempted.current) {
      attempted.current = true;
      ctx.onRefreshApp(appId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards.length, bootOk, busy]);

  return { cards, busy };
}

/**
 * v4.9.81 美团专门段数据：优先 pack.meituan（PeekMtOrder）；空段回落 apps.meituan 通用卡；
 * 两空且包已就绪时自动 ctx.onRefresh('meituan') 一次（attempted 防重，写法同 useAppCards）。
 */
function useMtOrders(ctx: PeekPageCtx) {
  const orders = ctx.pack.meituan ?? [];
  const cards = ctx.pack.apps?.meituan ?? [];
  const busy = ctx.busySection === 'meituan';
  const bootOk = ctx.pack.createdAt > 0;
  const attempted = useRef(false);

  useEffect(() => {
    if (orders.length === 0 && cards.length === 0 && bootOk && !busy && !attempted.current) {
      attempted.current = true;
      ctx.onRefresh('meituan');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders.length, cards.length, bootOk, busy]);

  return { orders, cards, busy };
}

/** 淘宝专门段数据（订单 + 购物车），回落与懒生成口径同 useMtOrders */
function useTbItems(ctx: PeekPageCtx) {
  const items = ctx.pack.taobao ?? [];
  const cards = ctx.pack.apps?.taobao ?? [];
  const busy = ctx.busySection === 'taobao';
  const bootOk = ctx.pack.createdAt > 0;
  const attempted = useRef(false);

  useEffect(() => {
    if (items.length === 0 && cards.length === 0 && bootOk && !busy && !attempted.current) {
      attempted.current = true;
      ctx.onRefresh('taobao');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length, cards.length, bootOk, busy]);

  return { items, cards, busy };
}

/** 美团订单统一视图（PeekMtOrder 字段即视图；旧缓存 apps.meituan 卡片适配映射：店名/细节/价格嗅探/和机主判定） */
interface MtOrderView {
  shop: string;
  what: string;
  when: string;
  tag: string;
  price: string;
  withOwner: boolean;
}

/** 旧缓存卡片里嗅探价格（¥12.5 / 12.5元 / 12.5 块） */
function cardPriceOf(text: string): string {
  const m1 = text.match(/(?:¥|￥)\s?(\d+(?:\.\d{1,2})?)/) ?? text.match(/(\d+(?:\.\d{1,2})?)\s*(?:元|块)/);
  return m1 ? m1[1] : '';
}

function mtViewOf(orders: PeekMtOrder[], cards: PeekAppCard[]): MtOrderView[] {
  if (orders.length > 0) return orders;
  return cards.map((c) => ({
    shop: c.title,
    what: c.text,
    when: c.when,
    tag: c.tag,
    price: cardPriceOf(c.text),
    withOwner: /和机主|一起|俩人|两人|约了|陪我/.test(`${c.title} ${c.text}`),
  }));
}

/** 淘宝商品统一视图（PeekTbItem 字段即视图；旧缓存 apps.taobao 卡片适配映射） */
interface TbItemView {
  title: string;
  reason: string;
  when: string;
  tag: string;
  price: string;
  forOwner: boolean;
  cart: boolean;
}

function tbViewOf(items: PeekTbItem[], cards: PeekAppCard[], ownerName: string): TbItemView[] {
  if (items.length > 0) return items;
  return cards.map((c) => ({
    title: c.title,
    reason: c.text,
    when: c.when,
    tag: c.tag,
    price: cardPriceOf(c.text),
    forOwner: /机主|送你|给你买|送 TA|送她|送他/.test(`${c.title} ${c.text}`) || /礼物|送/.test(c.tag || '') || c.text.includes(ownerName),
    cart: /购物车|想买|种草|拔草|加购/.test(`${c.title} ${c.text}`),
  }));
}

/** 稳定伪随机（同一联系人永远同值：纪念日天数兜底用） */
function hashOf(id: string, salt: number): number {
  let h = salt;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

// ============================================================================
// 情侣空间（对齐机主情侣空间首页：白灰渐变 + 双头像 + 纪念日气泡 + 每天想你想你大圆 + 板块卡）
// ============================================================================

/** 板块卡图标皮肤（title 关键词 → 色块圆底图标；全暖色系，不用蓝紫） */
const COUPLE_CARD_SKINS: { re: RegExp; icon: LucideIcon; chip: string }[] = [
  { re: /恋爱天数|纪念日|相恋|天数/, icon: Heart, chip: 'bg-[#FFE8F1] text-[#f2536a]' },
  { re: /小事记|日记|记录|心情|动态/, icon: NotebookPen, chip: 'bg-[#FFF3DC] text-[#FF8A00]' },
  { re: /待办|清单|愿望|打卡|想你/, icon: ListTodo, chip: 'bg-[#E8F7EE] text-[#00A860]' },
  { re: /留言|悄悄话|树洞/, icon: Pin, chip: 'bg-[#FFE8DA] text-[#FF5000]' },
  { re: /相册|照片|拍/, icon: Camera, chip: 'bg-[#FFFBE0] text-[#B77900]' },
  { re: /情书|信件|信纸/, icon: BookHeart, chip: 'bg-[#FFEAF0] text-[#e0455c]' },
  { re: /问答|考试|挑战/, icon: MessageCircleHeart, chip: 'bg-[#FFF0DB] text-[#FF8A21]' },
  { re: /树|种植|浇/, icon: Leaf, chip: 'bg-[#E8F7EE] text-[#00A860]' },
  { re: /协议|约定/, icon: Pencil, chip: 'bg-[#FFF3DC] text-[#B77900]' },
  { re: /塔罗|星座|运势|缘分/, icon: Sparkles, chip: 'bg-[#FFFBE0] text-[#FF8A21]' },
];

function coupleSkinOf(title: string): { icon: LucideIcon; chip: string } {
  return COUPLE_CARD_SKINS.find((s) => s.re.test(title)) ?? { icon: Sparkles, chip: 'bg-[#FFF3DC] text-[#FF8A00]' };
}

/** 纪念日天数：优先从恋爱天数卡解析（标题或正文里的「N 天」），兜底稳定伪随机 */
function coupleDaysOf(cards: PeekAppCard[], seed: string): number {
  for (const c of cards) {
    if (/恋爱天数|纪念日|相恋/.test(c.title)) {
      const m = c.text.match(/(\d{1,5})\s*天/);
      if (m) return Math.min(20000, Math.max(0, Number(m[1])));
    }
  }
  for (const c of cards) {
    const m = c.text.match(/(?:相恋|在一起|恋爱)\D{0,8}?(\d{1,5})\s*天/);
    if (m) return Math.min(20000, Math.max(0, Number(m[1])));
  }
  return (hashOf(seed, 31) % 480) + 21;
}

export function PeekCouplePage({ ctx }: { ctx: PeekPageCtx }) {
  const { cards, busy } = useAppCards(ctx, 'couple');
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [toastMsg, showToast] = usePeekToast();
  /** 整页板块详情：正在看的板块卡下标（null = 停在首页） */
  const curCard = openIdx !== null ? cards[openIdx] ?? null : null;
  const curSkin = curCard ? coupleSkinOf(`${curCard.title} ${curCard.tag}`) : null;
  const CurIcon = curSkin ? curSkin.icon : null;

  const taAvatar = useMemo(
    () => avatarFor(ctx.contact, 'wx') ?? avatarFor(ctx.contact, 'sms') ?? ctx.contact.avatar,
    [ctx.contact],
  );
  const days = useMemo(() => coupleDaysOf(cards, ctx.contact.id), [cards, ctx.contact.id]);
  /** 恋爱天数卡（点纪念日气泡直达这张卡的详情） */
  const daysCardIdx = useMemo(
    () => cards.findIndex((c) => /恋爱天数|纪念日|相恋/.test(c.title) || /恋爱天数/.test(c.text)),
    [cards],
  );
  const wallSrc = ctx.wall?.src ?? null;
  const ownerName = ctx.ownerName || '机主';
  const charName = ctx.charName || 'TA';

  /** 头像列（机主 / TA；对齐机主首页双头像） */
  const avatarCol = (side: 'me' | 'ta') => {
    const src = side === 'me' ? ctx.ownerAvatar : taAvatar;
    const name = side === 'me' ? ownerName : charName;
    return (
      <div className="flex w-[78px] flex-col items-center">
        <div className="h-[52px] w-[52px] shrink-0 overflow-hidden rounded-full bg-[#ececef] shadow-[0_2px_10px_rgba(0,0,0,0.10)] ring-2 ring-white dark:bg-zinc-800 dark:ring-white/20">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt={name} className="h-full w-full object-cover" draggable={false} />
          ) : (
            <DefaultAvatar size={52} />
          )}
        </div>
        <span className="mt-1.5 max-w-[88px] truncate text-[13px] font-medium text-[#5a5a62] dark:text-zinc-300">
          {name}
        </span>
      </div>
    );
  };

  const refresh = () => ctx.onRefreshApp('couple');
  const ghostBtn =
    'flex h-9 w-9 items-center justify-center rounded-full border border-white/70 bg-white/45 text-[#5a5a62] shadow-[0_4px_14px_rgba(0,0,0,0.10)] backdrop-blur-2xl backdrop-saturate-150 transition active:opacity-70 dark:border-white/10 dark:bg-zinc-800/65 dark:text-zinc-300';

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[linear-gradient(180deg,#ffffff_0%,#f6f6f8_55%,#ececee_100%)] pt-[54px] text-[#2c2c30] dark:bg-[linear-gradient(180deg,#141417_0%,#111114_55%,#0d0d10_100%)] dark:text-zinc-100">
      {/* 背景：TA 的壁纸当合影底 + 白纱（机主首页背景铺满 App 的观感）+ 装饰大圆/浮点 */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0">
        {wallSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={wallSrc} alt="" className="h-full w-full object-cover" draggable={false} />
        ) : null}
        <div className="absolute inset-0 bg-white/55 dark:bg-zinc-800/75" />
        <span className="absolute -left-24 -top-24 h-72 w-72 rounded-full bg-white/70 dark:bg-white/10" />
        <span className="absolute -right-16 top-40 h-56 w-56 rounded-full bg-white/50 dark:bg-white/10" />
        <span className="absolute -left-10 bottom-40 h-44 w-44 rounded-full bg-white/40 dark:bg-white/10" />
        {/* 恋爱氛围渐变（机主版主题色 #f2536a 的柔和径向带，衬白字大圆） */}
        <span className="absolute inset-x-0 top-[80px] h-[420px] bg-[radial-gradient(70%_55%_at_50%_35%,rgba(242,83,106,0.20),transparent)]" />
      </div>

      {/* 滚动内容区 / 整页板块详情（v4.9.81 机主令「抽屉改独立页」） */}
      {curCard && curSkin && CurIcon ? (
        <div className="peek-page-in relative z-10 flex h-full w-full flex-col overflow-hidden">
          {/* 详情页头（同首页返回圆钮口径：返回情侣空间） */}
          <div className="flex shrink-0 items-center gap-2 px-5 pt-1.5">
            <button
              type="button"
              onClick={() => setOpenIdx(null)}
              aria-label="返回情侣空间"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/80 text-[#3a3a40] shadow-[0_2px_10px_rgba(0,0,0,0.08)] backdrop-blur-sm transition active:opacity-50 dark:bg-zinc-800/85 dark:text-zinc-200"
            >
              <ChevronLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
            </button>
            <span className="text-[22px] font-bold leading-tight tracking-tight">板块详情</span>
            {curCard.when ? (
              <span className="ml-auto max-w-[112px] truncate text-[12px] text-[#9a9aa2] dark:text-zinc-400">{curCard.when}</span>
            ) : null}
          </div>
          {/* 板块标题 + 内容全文 + when（白卡；背景沿用首页壁纸 + 白纱装饰） */}
          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-8 pt-3">
            <div className="rounded-[22px] bg-white/75 p-4 shadow-[0_6px_16px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.05] backdrop-blur-xl dark:bg-zinc-800/80 dark:ring-white/10">
              <div className="flex items-center gap-2.5">
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${curSkin.chip}`}>
                  <CurIcon className="h-[20px] w-[20px]" strokeWidth={2} aria-hidden="true" />
                </span>
                <h2 className="min-w-0 flex-1 break-words text-[20px] font-bold leading-tight text-[#26262b] dark:text-zinc-100">
                  {curCard.title}
                </h2>
              </div>
              {curCard.tag ? (
                <span className="mt-2.5 inline-block rounded-full bg-black/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-black/60 dark:bg-white/10 dark:text-zinc-300">
                  {curCard.tag}
                </span>
              ) : null}
              {curCard.text ? (
                <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">
                  {curCard.text}
                </p>
              ) : null}
              {curCard.when ? (
                <p className="mt-3 text-right text-[12px] text-[#9a9aa2] dark:text-zinc-500">{curCard.when}</p>
              ) : null}
            </div>
            <p className="mt-3 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">
              TA 的情侣空间内容由 AI 按 TA 人设生成
            </p>
          </div>
        </div>
      ) : (
        <>
      {/* 滚动内容区 */}
      <div className="relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {/* 标题行（机主版点标题返回；这里保留同款观感并加返回圆钮） */}
        <div className="flex items-center gap-2 px-5 pt-1.5">
          <button
            type="button"
            onClick={ctx.onBack}
            aria-label="返回 TA 的主屏幕"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/80 text-[#3a3a40] shadow-[0_2px_10px_rgba(0,0,0,0.08)] backdrop-blur-sm transition active:opacity-50 dark:bg-zinc-800/85 dark:text-zinc-200"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.2} />
          </button>
          <button
            type="button"
            onClick={ctx.onBack}
            className="text-left text-[24px] font-bold leading-tight tracking-tight transition-opacity active:opacity-40"
          >
            情侣空间
          </button>
          <span className="ml-auto max-w-[104px] truncate text-[12px] text-[#9a9aa2] dark:text-zinc-400">
            {charName} 和 {ownerName} 的小世界
          </span>
        </div>

        {/* 双头像 + 虚线连接 + 纪念日气泡 */}
        <div className="relative mt-3 flex items-start justify-between px-4">
          {avatarCol('me')}
          <div className="relative flex-1 px-1.5 pt-1">
            <svg viewBox="0 0 200 40" className="absolute left-1 right-1 top-[22px] h-9 w-[calc(100%-8px)]" aria-hidden="true">
              <path
                d="M6 14 C 60 -6, 80 40, 100 20 S 150 6, 194 26"
                fill="none"
                stroke="#c7c7ce"
                strokeWidth="2.5"
                strokeDasharray="6 6"
                strokeLinecap="round"
                className="dark:opacity-30"
              />
            </svg>
            <button
              type="button"
              onClick={() => (daysCardIdx >= 0 ? setOpenIdx(daysCardIdx) : showToast('这是 TA 和你绑定的小世界'))}
              aria-label="纪念日"
              className="relative mx-auto flex min-h-[54px] w-[164px] items-center justify-center rounded-full border-2 border-white bg-white/90 px-3 py-2 text-center shadow-[0_6px_16px_rgba(0,0,0,0.09)] backdrop-blur-sm transition-transform active:scale-[0.97] dark:border-white/25 dark:bg-zinc-800/92"
            >
              <span className="text-[12.5px] font-semibold leading-snug text-[#4a4a52] dark:text-zinc-200">
                已相恋
                <br />
                {days} 天
              </span>
            </button>
          </div>
          {avatarCol('ta')}
        </div>

        {/* 每天想你想你大圆（静态观感版；机主版打卡视觉） */}
        <div className="relative mt-3 flex h-[240px] w-full items-start justify-center">
          <button
            type="button"
            onClick={() => showToast('TA 的打卡就别替 TA 点啦')}
            aria-label="每天想你（展示）"
            className="relative top-[30px] flex h-[150px] w-[150px] items-center justify-center rounded-full border border-white/70 bg-white/25 shadow-[0_16px_40px_rgba(70,70,80,0.32)] backdrop-blur-2xl backdrop-saturate-150 transition-transform active:scale-[0.97]"
          >
            <span aria-hidden="true" className="absolute -inset-2.5 rounded-full bg-white/30" />
            <span className="relative block text-[20px] font-bold tracking-wide text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.28)]">
              每天想你
            </span>
          </button>
        </div>

        {/* TA 的板块卡（恋爱天数 / 小事记 / 待办…） */}
        <div className="px-3 pb-4 pt-2">
          <div className="mb-2 flex items-center justify-between px-2">
            <span className="text-[13px] font-medium text-[#6e6e76] dark:text-zinc-300">TA 的小世界记录</span>
            <span className="text-[11px] text-[#9a9aa2] dark:text-zinc-400">点卡片看 TA 记了什么</span>
          </div>

          {busy && cards.length === 0 ? (
            <>
              <p className="flex items-center justify-center gap-1.5 pb-3 text-[12px] text-[#9a9aa2] dark:text-zinc-400">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#f2536a]" strokeWidth={2.2} aria-hidden="true" />
                AI 正在生成 TA 的小世界…
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="flex h-[128px] flex-col gap-2 rounded-2xl bg-white/75 p-3 ring-1 ring-black/[0.05] backdrop-blur-xl dark:bg-zinc-800/80 dark:ring-white/10"
                  >
                    <span className="h-9 w-9 animate-pulse rounded-full bg-black/[0.06] dark:bg-white/10" />
                    <span className="h-4 w-2/3 animate-pulse rounded bg-black/[0.06] dark:bg-white/10" />
                    <span className="h-3 w-full animate-pulse rounded bg-black/[0.04] dark:bg-white/[0.07]" />
                    <span className="h-3 w-1/2 animate-pulse rounded bg-black/[0.04] dark:bg-white/[0.07]" />
                  </div>
                ))}
              </div>
            </>
          ) : cards.length === 0 ? (
            <div className="mt-6 rounded-[22px] bg-white/75 px-6 py-8 text-center shadow-[0_6px_16px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.05] backdrop-blur-xl dark:bg-zinc-800/80 dark:ring-white/10">
              <MoreHorizontal className="mx-auto h-8 w-8 text-[#b6b6bd] dark:text-zinc-500" aria-hidden="true" />
              <p className="mt-2 text-[14px] font-medium text-[#4a4a52] dark:text-zinc-200">还没生成 TA 的小世界</p>
              <p className="mt-1 text-[12px] text-[#9a9aa2] dark:text-zinc-400">点下面让 AI 再试一次</p>
              <button
                type="button"
                disabled={busy}
                onClick={refresh}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/90 px-5 py-2 text-[13px] font-medium text-[#e0455c] ring-1 ring-[#f2536a]/25 transition active:scale-95 disabled:opacity-50 dark:bg-zinc-700/80 dark:text-[#ff7a9c] dark:ring-[#ff7a9c]/30"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden="true" />
                换一批
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {cards.map((c, i) => {
                const skin = coupleSkinOf(`${c.title} ${c.tag}`);
                const Icon = skin.icon;
                return (
                  <button
                    key={`${c.title}-${i}`}
                    type="button"
                    onClick={() => setOpenIdx(i)}
                    aria-label={`查看 ${c.title}`}
                    className="flex h-full min-h-[118px] flex-col gap-2 rounded-2xl bg-white/75 p-3 text-left shadow-[0_6px_16px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.05] backdrop-blur-xl transition-transform active:scale-[0.96] dark:bg-zinc-800/80 dark:ring-white/10"
                  >
                    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${skin.chip}`}>
                      <Icon className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
                    </span>
                    <span className="line-clamp-1 text-[14px] font-semibold text-[#26262b] dark:text-zinc-100">{c.title}</span>
                    {c.text ? (
                      <span className="line-clamp-2 text-[12px] leading-relaxed text-[#6e6e76] dark:text-zinc-300">{c.text}</span>
                    ) : null}
                    {c.when ? (
                      <span className="mt-auto text-[10.5px] text-[#9a9aa2] dark:text-zinc-500">{c.when}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}

          <p className="mt-3 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">
            TA 的情侣空间内容由 AI 按 TA 人设生成
          </p>
        </div>
      </div>

      {/* 右侧悬浮操作（想念记录 / 换背景 / 换一批）：对齐机主首页毛玻璃圆钮排 */}
      <div className="absolute bottom-[190px] right-3 z-20 flex flex-col gap-2.5">
        <button
          type="button"
          onClick={() => showToast('TA 的想念记录就不翻啦')}
          aria-label="每天想你记录"
          className={ghostBtn}
        >
          <Heart className="h-4 w-4" fill="none" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => showToast('TA 的背景就别换啦')} aria-label="更换背景" className={ghostBtn}>
          <ImageIcon className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={refresh}
          aria-label="换一批 TA 的小世界"
          className={ghostBtn}
        >
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      {/* 底部固定四功能卡（对齐机主首页浅灰白圆角矩形风；展示态点击弹吐司） */}
      <div className="relative z-10 grid shrink-0 grid-cols-4 gap-2 px-3 pb-3 pt-2">
        {([
          { label: '留言板', icon: Pin },
          { label: '情侣轨迹', icon: Compass },
          { label: '甜蜜\n小问答', icon: MessageCircleHeart },
          { label: '情书', icon: BookHeart },
        ] as const).map((c) => {
          const Icon = c.icon;
          return (
            <button
              key={c.label}
              type="button"
              onClick={() => showToast('TA 的情侣空间只能看看')}
              aria-label={c.label.replace('\n', '')}
              className="flex h-[86px] flex-col items-center justify-center gap-1.5 rounded-2xl bg-white/75 text-[#26262b] shadow-[0_6px_16px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.05] backdrop-blur-xl transition-transform active:scale-[0.96] dark:bg-zinc-800/80 dark:text-zinc-100 dark:ring-white/10"
            >
              <Icon className="h-6 w-6" strokeWidth={1.9} aria-hidden="true" />
              <span className="whitespace-pre-line text-center text-[11px] font-medium leading-tight">{c.label}</span>
            </button>
          );
        })}
      </div>

      {/* 底部 Tab 栏（毛玻璃胶囊悬浮条；仅展示，非首页 tab 弹吐司） */}
      <nav
        aria-label="TA 的情侣空间导航"
        className="relative z-20 shrink-0 px-4 pb-[max(10px,env(safe-area-inset-bottom))] pt-2"
      >
        <div className="grid grid-cols-4 rounded-[26px] border border-white/60 bg-white/80 py-[6px] shadow-[0_10px_36px_rgba(0,0,0,0.16)] backdrop-blur-2xl backdrop-saturate-150 dark:border-white/10 dark:bg-zinc-800/85">
          {([
            { key: 'home', label: '首页', icon: Heart },
            { key: 'discover', label: '发现', icon: Compass },
            { key: 'album', label: '相册', icon: BookHeart },
            { key: 'us', label: '我们', icon: Smile },
          ] as const).map((t) => {
            const active = t.key === 'home';
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => (active ? undefined : showToast('TA 的情侣空间只能看看'))}
                aria-label={t.label}
                aria-current={active ? 'page' : undefined}
                className={`flex h-[42px] flex-col items-center justify-center gap-[2px] rounded-full transition-all active:opacity-60 ${
                  active ? 'bg-[#f2536a]/10' : ''
                }`}
              >
                <Icon
                  className="h-[19px] w-[19px]"
                  strokeWidth={active ? 2.5 : 1.9}
                  fill="none"
                  color={active ? '#e0455c' : '#b6b6bd'}
                  aria-hidden="true"
                />
                <span
                  className={`text-[10px] leading-none ${
                    active ? 'font-semibold text-[#3a3a40] dark:text-zinc-200' : 'text-[#b6b6bd] dark:text-zinc-500'
                  }`}
                >
                  {t.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
        </>
      )}

      {toastMsg ? <PeekToast msg={toastMsg} /> : null}
    </div>
  );
}

// ============================================================================
// 美团（对齐机主美团首页：品牌黄头 + 搜索胶囊 + 分类宫格 + TA 的订单列表 + 三 tab 底栏）
// ============================================================================

/** 首页分类宫格瓦片（色块圆底图标 + 名字；点击弹吐司） */
const MT_TILES: { name: string; icon: LucideIcon; chip: string }[] = [
  { name: '美食', icon: Utensils, chip: 'bg-[#FFF3DC] text-[#FF8A00]' },
  { name: '甜点', icon: Cake, chip: 'bg-[#FFE8F1] text-[#FF2D7E]' },
  { name: '电影演出', icon: Clapperboard, chip: 'bg-[#FFE8DA] text-[#FF5000]' },
  { name: '酒店旅行', icon: Building, chip: 'bg-[#FFFBE0] text-[#B77900]' },
  { name: '打车', icon: CarFront, chip: 'bg-[#FFEDE0] text-[#FF6000]' },
  { name: '看病买药', icon: Cross, chip: 'bg-[#FFECEC] text-[#F53F3F]' },
  { name: '休闲玩乐', icon: Gamepad2, chip: 'bg-[#FFF0DB] text-[#FF8A21]' },
  { name: '闪购', icon: Zap, chip: 'bg-[#FFF3DC] text-[#FFB300]' },
];

/** 订单缩略色块（按 tag/标题关键词挑图标底色） */
const MT_THUMBS: { re: RegExp; icon: LucideIcon; chip: string }[] = [
  { re: /电影|演出|票|影院/, icon: Clapperboard, chip: 'bg-[#FFE8DA] text-[#FF5000]' },
  { re: /酒店|民宿|旅行|房/, icon: Building, chip: 'bg-[#FFFBE0] text-[#B77900]' },
  { re: /甜|蛋糕|面包|烘焙/, icon: Cake, chip: 'bg-[#FFE8F1] text-[#FF2D7E]' },
  { re: /车|出行|驾|打/, icon: CarFront, chip: 'bg-[#FFEDE0] text-[#FF6000]' },
  { re: /药|医|诊/, icon: Cross, chip: 'bg-[#FFECEC] text-[#F53F3F]' },
  { re: /玩|娱乐|ktv|KTV|电玩/, icon: Gamepad2, chip: 'bg-[#FFF0DB] text-[#FF8A21]' },
  { re: /外卖|美食|餐|火锅|烤|奶茶|咖啡|小吃|面|饭|饮/, icon: Utensils, chip: 'bg-[#FFF3DC] text-[#FF8A00]' },
];

function mtThumbOf(t: string): { icon: LucideIcon; chip: string } {
  return MT_THUMBS.find((x) => x.re.test(t)) ?? { icon: Store, chip: 'bg-[#F5F6F7] text-black/40' };
}

const MT_SEARCH_HINTS = ['看看 TA 最近点了什么', 'TA 收藏的那家火锅店', 'TA 常买的那杯奶茶', 'TA 一个人的深夜小馆子'];

export function PeekMeituanPage({ ctx }: { ctx: PeekPageCtx }) {
  const { orders, cards, busy } = useMtOrders(ctx);
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [toastMsg, showToast] = usePeekToast();
  const [hintIdx, setHintIdx] = useState(0);
  /** 双徽标用的 TA / 机主头像（withOwner = 和机主一起） */
  const taAvatar = useMemo(
    () => avatarFor(ctx.contact, 'wx') ?? avatarFor(ctx.contact, 'sms') ?? ctx.contact.avatar,
    [ctx.contact],
  );

  useEffect(() => {
    const iv = window.setInterval(() => setHintIdx((i) => (i + 1) % MT_SEARCH_HINTS.length), 3200);
    return () => window.clearInterval(iv);
  }, []);

  const refresh = () => ctx.onRefresh('meituan');
  const city =
    ctx.pack.weather?.city && ctx.pack.weather.city !== 'TA 的城市'
      ? ctx.pack.weather.city
      : `${ctx.charName || 'TA'} 附近`;
  /** 订单统一视图（专门段 → 旧缓存卡适配） */
  const view = useMemo(() => mtViewOf(orders, cards), [orders, cards]);
  const cur = openIdx !== null ? view[openIdx] ?? null : null;
  const curThumb = cur ? mtThumbOf(`${cur.tag} ${cur.shop} ${cur.what}`) : null;
  const CurThumbIcon = curThumb ? curThumb.icon : null;

  /* 整页订单详情（v4.9.81 机主令「抽屉改独立页」：美团订单详情风，根底色 #F4F5F7 从屏顶铺满） */
  if (cur && curThumb && CurThumbIcon) {
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F4F5F7] pt-[54px]">
        {/* 顶栏（品牌黄：返回订单列表 + 订单详情） */}
        <div className="flex h-11 shrink-0 items-center justify-between bg-[#FFF0A8] px-4">
          <button
            type="button"
            onClick={() => setOpenIdx(null)}
            aria-label="返回订单列表"
            className="flex shrink-0 items-center gap-0.5 text-[16px] font-medium text-black/85 active:opacity-60"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
            <span>订单</span>
          </button>
          <span className="text-[17px] font-semibold text-black/85">订单详情</span>
          <span className="w-12 shrink-0" aria-hidden="true" />
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-24 pt-3">
          {/* 状态条（已完成） */}
          <div className="rounded-2xl bg-white p-4 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
            <div className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#00B578]/10">
                <CircleCheck className="h-5 w-5 text-[#00B578]" strokeWidth={2.2} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[17px] font-bold text-black/90">已完成</p>
                <p className="mt-0.5 truncate text-[12px] text-black/40">
                  {cur.when || '最近'}下单 · 感谢 TA 的消费
                </p>
              </div>
            </div>
          </div>
          {/* 店名大字卡（黄圆标 + 店名 + tag 胶囊 + 和机主一起双徽标） */}
          <div className="mt-2.5 rounded-2xl bg-white px-4 py-3.5 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
            <div className="flex items-center gap-2">
              <span className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-lg ${curThumb.chip}`}>
                <CurThumbIcon className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
              </span>
              <p className="min-w-0 flex-1 truncate text-[19px] font-bold text-black/90">{cur.shop}</p>
              {cur.tag ? (
                <span className="shrink-0 rounded-[3px] border border-black/15 px-1 py-px text-[10px] text-black/45">{cur.tag}</span>
              ) : null}
              {cur.withOwner ? (
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-[#FFE8F1] px-1.5 py-[2px]">
                  <span className="flex -space-x-1.5">
                    <span className="grid h-[15px] w-[15px] place-items-center overflow-hidden rounded-full bg-white ring-1 ring-white">
                      {taAvatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={taAvatar} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <DefaultAvatar size={15} />
                      )}
                    </span>
                    <span className="grid h-[15px] w-[15px] place-items-center overflow-hidden rounded-full bg-white ring-1 ring-white">
                      {ctx.ownerAvatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={ctx.ownerAvatar} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <DefaultAvatar size={15} />
                      )}
                    </span>
                  </span>
                  <span className="text-[10px] font-medium text-[#FF2D7E]">和机主一起</span>
                </span>
              ) : null}
            </div>
          </div>
          {/* 订单信息行（时间 / 分类 / 金额 / 细节全文） */}
          <div className="mt-2.5 overflow-hidden rounded-2xl bg-white px-4 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
            <div className="flex items-center justify-between gap-3 border-b border-black/[0.05] py-2.5">
              <span className="shrink-0 text-[13px] text-black/45">下单时间</span>
              <span className="min-w-0 truncate text-right text-[14px] text-black/80">{cur.when || '最近'}</span>
            </div>
            <div className="flex items-center justify-between gap-3 border-b border-black/[0.05] py-2.5">
              <span className="shrink-0 text-[13px] text-black/45">分类</span>
              <span className="min-w-0 truncate text-right text-[14px] text-black/80">{cur.tag || '外卖'}</span>
            </div>
            {cur.price ? (
              <div className="flex items-center justify-between gap-3 border-b border-black/[0.05] py-2.5">
                <span className="shrink-0 text-[13px] text-black/45">订单金额</span>
                <span className="text-right text-[18px] font-bold text-[#FF6000]">¥{cur.price}</span>
              </div>
            ) : null}
            <div className="py-2.5">
              <span className="block text-[13px] text-black/45">订单细节</span>
              <p className="mt-1 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-black/80">{cur.what}</p>
            </div>
          </div>
          <p className="px-4 pb-2 pt-4 text-center text-[11px] text-black/35">TA 的美团内容由 AI 按 TA 人设生成</p>
        </div>
        {/* 底部操作条（更多 / 评价 / 再来一单，均 toast） */}
        <div className="relative z-20 shrink-0 border-t border-black/[0.06] bg-white px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5">
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => showToast('TA 的订单操作就免了')}
              className="mr-auto text-[13px] text-black/45 active:opacity-60"
            >
              更多
            </button>
            <button
              type="button"
              onClick={() => showToast('TA 的美团只能看看')}
              className="rounded-full border border-black/15 px-4 py-1.5 text-[12px] text-black/60 active:bg-black/5"
            >
              评价
            </button>
            <button
              type="button"
              onClick={() => showToast('TA 的美团只能看看')}
              className="rounded-full bg-[#FF6000] px-4 py-1.5 text-[12px] font-medium text-white active:opacity-85"
            >
              再来一单
            </button>
          </div>
        </div>
        {toastMsg ? <PeekToast msg={toastMsg} /> : null}
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#FFF0A8] pt-[54px]">
      {/* 品牌黄头（淡黄 #FFF0A8 + 毛玻璃装饰光斑；定位 / 消息 / 换一批 / 扫一扫 / 搜索胶囊） */}
      <div className="relative shrink-0 overflow-hidden bg-[#FFF0A8] px-4 pb-3">
        <span aria-hidden="true" className="pointer-events-none absolute -right-7 top-1 h-28 w-28 rounded-full bg-white/55 blur-2xl" />
        <span aria-hidden="true" className="pointer-events-none absolute left-6 top-14 h-24 w-32 rounded-full bg-[#FFD100]/45 blur-2xl" />
        <span aria-hidden="true" className="pointer-events-none absolute right-28 top-20 h-16 w-16 rounded-full bg-[#FF9F1C]/25 blur-xl" />
        <div className="relative flex items-center gap-2">
          <button
            type="button"
            onClick={ctx.onBack}
            aria-label="定位，点按返回 TA 的主屏幕"
            className="flex min-w-0 items-center gap-1 text-left active:opacity-70"
          >
            <MapPin className="h-[17px] w-[17px] shrink-0 text-black/80" strokeWidth={2.1} aria-hidden="true" />
            <span className="truncate text-[17px] font-semibold text-black/90">{city}</span>
          </button>
          <span className="flex-1" />
          <button
            type="button"
            aria-label="消息"
            onClick={() => showToast('TA 的消息就别看啦')}
            className="grid shrink-0 place-items-center rounded-full p-1 active:opacity-60"
          >
            <MessageCircleMore className="h-[22px] w-[22px] text-black/75" strokeWidth={1.9} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="换一批 TA 的美团订单"
            disabled={busy}
            onClick={refresh}
            className="grid shrink-0 place-items-center rounded-full p-1 active:opacity-60 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-[21px] w-[21px] text-black/75 ${busy ? 'animate-spin' : ''}`}
              strokeWidth={1.9}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            aria-label="扫一扫"
            onClick={() => showToast('TA 的美团只能看看')}
            className="grid shrink-0 place-items-center rounded-full p-1 active:opacity-60"
          >
            <ScanLine className="h-[22px] w-[22px] text-black/75" strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>
        <button
          type="button"
          aria-label="搜索（仅展示）"
          onClick={() => showToast('TA 的美团只能看看')}
          className="relative mt-3 flex h-10 w-full items-center gap-2 rounded-full bg-white/55 pl-4 pr-1 text-left shadow-[0_4px_16px_rgba(160,120,0,0.10)] ring-1 ring-white/70 backdrop-blur-xl active:opacity-95"
        >
          <Search className="h-[15px] w-[15px] shrink-0 text-black/45" strokeWidth={2.2} aria-hidden="true" />
          <span key={hintIdx} className="min-w-0 flex-1 truncate text-[14px] text-black/75">
            {MT_SEARCH_HINTS[hintIdx]}
          </span>
          <span className="shrink-0 whitespace-nowrap rounded-full bg-[#FFD100] px-5 py-[7px] text-[14px] font-semibold text-black/85 shadow-[0_2px_8px_rgba(255,180,0,0.35)]">
            搜索
          </span>
        </button>
      </div>

      {/* 内容区（宫格 + TA 的订单） */}
      <div className="relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#F4F5F7] pb-2">
        {/* 分类宫格（色块圆底瓦片 + 页点） */}
        <div className="bg-white">
          <div className="grid grid-cols-4 gap-y-5 px-2 py-4">
            {MT_TILES.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => showToast('TA 的美团只能看看')}
                  aria-label={t.name}
                  className="flex flex-col items-center gap-2 active:opacity-70"
                >
                  <span className={`grid h-[46px] w-[46px] place-items-center rounded-full ${t.chip}`}>
                    <Icon className="h-[24px] w-[24px]" strokeWidth={1.9} aria-hidden="true" />
                  </span>
                  <span className="text-[11px] leading-none text-black/65">{t.name}</span>
                </button>
              );
            })}
          </div>
          <div aria-hidden="true" className="flex items-center justify-center gap-1.5 pb-2.5">
            <span className="h-[5px] w-4 rounded-full bg-[#FFC300]" />
            <span className="h-[5px] w-[5px] rounded-full bg-black/15" />
          </div>
        </div>

        {busy && view.length === 0 ? (
          <>
            <p className="flex items-center justify-center gap-1.5 py-3 text-[12px] text-black/40">
              <RefreshCw className="h-4 w-4 animate-spin text-[#FFC300]" aria-hidden="true" />
              AI 正在生成 TA 的订单…
            </p>
            <div className="mx-3 space-y-3 rounded-2xl bg-white p-4 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="flex items-center gap-2.5">
                  <span className="h-[64px] w-[64px] shrink-0 animate-pulse rounded-lg bg-black/[0.06]" />
                  <span className="min-w-0 flex-1">
                    <span className="block h-4 w-2/3 animate-pulse rounded bg-black/[0.06]" />
                    <span className="mt-2 block h-3 w-full animate-pulse rounded bg-black/[0.05]" />
                    <span className="mt-1.5 block h-3 w-2/5 animate-pulse rounded bg-black/[0.05]" />
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : view.length === 0 ? (
          <div className="mx-3 mt-4 rounded-2xl bg-white p-8 text-center shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
            <p className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-black/[0.05]">
              <ShoppingBag className="h-7 w-7 text-black/25" strokeWidth={1.8} aria-hidden="true" />
            </p>
            <p className="mt-3 text-[14px] text-black/45">还没翻到 TA 的订单</p>
            <button
              type="button"
              disabled={busy}
              onClick={refresh}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#FFD100] px-6 py-2.5 text-[14px] font-medium text-black/85 active:opacity-85 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden="true" />
              换一批
            </button>
          </div>
        ) : (
          <>
            {/* 「TA 的订单」区（v4.9.81 pack.meituan：黄圆标 + 店名 + tag 胶囊 + what 两行 + 下单 when + 价格橙粗 + 和机主一起） */}
            <div className="sticky top-0 z-10 flex items-center gap-1.5 border-b border-black/[0.04] bg-white/95 px-4 py-2.5 backdrop-blur">
              <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[#FFF3DC]">
                <Utensils className="h-3 w-3 text-[#FF8A00]" strokeWidth={2.4} aria-hidden="true" />
              </span>
              <span className="text-[15px] font-bold text-black/90">TA 的订单</span>
              <span className="text-[12px] text-black/40">{view.length} 条</span>
              <span className="ml-auto text-[11px] text-black/35">外卖 / 电影 / 酒店都在这</span>
            </div>
            <div className="bg-white">
              {view.map((o, i) => {
                const thumb = mtThumbOf(`${o.tag} ${o.shop} ${o.what}`);
                const ThumbIcon = thumb.icon;
                return (
                  <div key={`${o.shop}-${i}`} className={`px-4 py-3.5 ${i > 0 ? 'border-t-[7px] border-[#F5F6F7]' : ''}`}>
                    <button
                      type="button"
                      onClick={() => setOpenIdx(i)}
                      aria-label={`查看订单 ${o.shop}`}
                      className="w-full text-left active:opacity-80"
                    >
                      <span className="flex items-center gap-1.5">
                        <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[#FFF3DC]">
                          <Utensils className="h-3 w-3 text-[#FF8A00]" strokeWidth={2.4} aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[16px] font-bold text-black/90">{o.shop}</span>
                        {o.tag ? (
                          <span className="shrink-0 rounded-[3px] border border-black/15 px-1 py-px text-[10px] text-black/45">
                            {o.tag}
                          </span>
                        ) : null}
                        {o.withOwner ? (
                          <span className="flex shrink-0 items-center gap-1 rounded-full bg-[#FFE8F1] px-1.5 py-[2px]">
                            <span className="flex -space-x-1.5">
                              <span className="grid h-[14px] w-[14px] place-items-center overflow-hidden rounded-full bg-white ring-1 ring-white">
                                {taAvatar ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={taAvatar} alt="" className="h-full w-full object-cover" />
                                ) : (
                                  <DefaultAvatar size={14} />
                                )}
                              </span>
                              <span className="grid h-[14px] w-[14px] place-items-center overflow-hidden rounded-full bg-white ring-1 ring-white">
                                {ctx.ownerAvatar ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={ctx.ownerAvatar} alt="" className="h-full w-full object-cover" />
                                ) : (
                                  <DefaultAvatar size={14} />
                                )}
                              </span>
                            </span>
                            <span className="text-[10px] font-medium text-[#FF2D7E]">和机主一起</span>
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-2.5 flex items-center gap-2.5">
                        <span className={`grid h-[64px] w-[64px] shrink-0 place-items-center rounded-lg ${thumb.chip}`}>
                          <ThumbIcon className="h-6 w-6" strokeWidth={1.9} aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 text-[14px] leading-snug text-black/85">{o.what}</span>
                          <span className="mt-1 flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate text-[12px] text-black/40">下单：{o.when || '最近'}</span>
                            {o.price ? (
                              <span className="shrink-0 text-[17px] font-bold leading-none text-[#FF6000]">¥{o.price}</span>
                            ) : null}
                          </span>
                        </span>
                      </span>
                    </button>
                    <div className="mt-3 flex items-center justify-end gap-2 border-t border-black/[0.06] pt-2.5">
                      <button
                        type="button"
                        onClick={() => showToast('TA 的订单操作就免了')}
                        className="mr-auto text-[13px] text-black/45 active:opacity-60"
                      >
                        更多
                      </button>
                      <button
                        type="button"
                        onClick={() => showToast('TA 的美团只能看看')}
                        className="rounded-full border border-black/15 px-4 py-1.5 text-[12px] text-black/60 active:bg-black/5"
                      >
                        评价
                      </button>
                      <button
                        type="button"
                        onClick={() => showToast('TA 的美团只能看看')}
                        className="rounded-full border border-[#FF6000] px-4 py-1.5 text-[12px] font-medium text-[#FF6000] active:opacity-75"
                      >
                        再来一单
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        <p className="px-4 pb-3 pt-4 text-center text-[11px] text-black/35">TA 的美团内容由 AI 按 TA 人设生成</p>
      </div>

      {/* 底部 Tab（毛玻璃胶囊：首页/购物车/我的；非首页 tab 弹吐司） */}
      <nav
        aria-label="TA 的美团导航"
        className="relative z-20 shrink-0 px-4 pb-[max(10px,env(safe-area-inset-bottom))] pt-2"
      >
        <div className="flex items-center rounded-[26px] border border-white/60 bg-white/80 py-[7px] shadow-[0_10px_36px_rgba(0,0,0,0.16)] backdrop-blur-2xl backdrop-saturate-150">
          <button
            type="button"
            aria-current="page"
            className="flex flex-1 flex-col items-center gap-[4px] rounded-full bg-[#FFC300]/25 py-[3px] active:opacity-70"
          >
            <House className="h-[24px] w-[24px] text-[#FFC300]" strokeWidth={2.4} aria-hidden="true" />
            <span className="text-[10px] font-semibold leading-none text-[#FFA200]">首页</span>
          </button>
          <button
            type="button"
            onClick={() => showToast('TA 的购物车只能看看')}
            aria-label="购物车"
            className="flex flex-1 flex-col items-center gap-[4px] rounded-full py-[3px] active:opacity-70"
          >
            <ShoppingCart className="h-[24px] w-[24px] text-black/90" strokeWidth={1.8} aria-hidden="true" />
            <span className="text-[10px] font-medium leading-none text-black/75">购物车</span>
          </button>
          <button
            type="button"
            onClick={() => showToast('TA 的主页只能看看')}
            aria-label="我的"
            className="flex flex-1 flex-col items-center gap-[4px] rounded-full py-[3px] active:opacity-70"
          >
            <span className="relative">
              <span className="grid h-[24px] w-[24px] place-items-center rounded-full bg-gradient-to-b from-[#FFE14D] to-[#FFC300]">
                <svg viewBox="0 0 24 24" className="h-[24px] w-[24px]" aria-hidden="true">
                  <circle cx="8.8" cy="10" r="1.5" fill="#3A2B00" />
                  <circle cx="15.2" cy="10" r="1.5" fill="#3A2B00" />
                  <path
                    d="M7.8 13.8c1.3 1.8 2.7 2.7 4.2 2.7s2.9-.9 4.2-2.7"
                    stroke="#3A2B00"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    fill="none"
                  />
                </svg>
              </span>
              <Crown className="absolute -right-[7px] -top-[6px] h-[13px] w-[13px] text-[#E8A200]" fill="#FFC93A" strokeWidth={1.4} aria-hidden="true" />
            </span>
            <span className="text-[10px] font-medium leading-none text-black/75">我的</span>
          </button>
        </div>
      </nav>

      {toastMsg ? <PeekToast msg={toastMsg} /> : null}
    </div>
  );
}

// ============================================================================
// 淘宝（对齐机主淘宝首页：橙渐变品牌头 + 搜索胶囊 + 金刚区 + 运营双卡 + TA 的购物车/订单）
// ============================================================================

/** 金刚区瓦片（色块圆底图标 + 名字；点击弹吐司） */
const TB_TILES: { name: string; icon: LucideIcon; chip: string }[] = [
  { name: '红包签到', icon: Gift, chip: 'bg-[#FFE8DA] text-[#FF5000]' },
  { name: '淘宝秒杀', icon: Zap, chip: 'bg-[#FFFBE0] text-[#B77900]' },
  { name: '淘票票', icon: Ticket, chip: 'bg-[#FFE8F1] text-[#FF2D7E]' },
  { name: '飞猪', icon: Plane, chip: 'bg-[#FFEDE0] text-[#FF6000]' },
  { name: '芭芭农场', icon: Leaf, chip: 'bg-[#E8F7EE] text-[#00A860]' },
  { name: '会员中心', icon: Crown, chip: 'bg-[#FFF3DC] text-[#FF8A00]' },
];

/** 商品缩略色块（按 tag/标题关键词挑图标底色） */
const TB_THUMBS: { re: RegExp; icon: LucideIcon; chip: string }[] = [
  { re: /服饰|衣|鞋|帽|穿搭|裙|包/, icon: Shirt, chip: 'bg-[#FFE8F1] text-[#FF2D7E]' },
  { re: /数码|手机|电子|耳机|相机|键盘/, icon: Smartphone, chip: 'bg-[#E8F7EE] text-[#00A860]' },
  { re: /家居|家纺|收纳|电器|灯|沙发/, icon: Armchair, chip: 'bg-[#FFFBE0] text-[#B77900]' },
  { re: /美妆|护肤|妆|香水|口红/, icon: Sparkles, chip: 'bg-[#FFE8DA] text-[#FF5000]' },
  { re: /食品|吃|零食|美食|烘焙|茶/, icon: Utensils, chip: 'bg-[#FFF3DC] text-[#FF8A00]' },
  { re: /图书|书|文具|手账/, icon: BookOpen, chip: 'bg-[#FFF0DB] text-[#FF8A21]' },
  { re: /礼物|送|生日|惊喜/, icon: Gift, chip: 'bg-[#FFECEC] text-[#F53F3F]' },
];

function tbThumbOf(t: string): { icon: LucideIcon; chip: string } {
  return TB_THUMBS.find((x) => x.re.test(t)) ?? { icon: Package, chip: 'bg-[#F5F6F7] text-black/40' };
}

/** 淘宝「淘」字标（橙底白字圆标，对齐机主 TbLogoMark） */
function TaLogoMark({ size = 23 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-full bg-[#FF5000] font-bold text-white"
      style={{ width: size, height: size, fontSize: size * 0.62 }}
    >
      淘
    </span>
  );
}

export function PeekTaobaoPage({ ctx }: { ctx: PeekPageCtx }) {
  const { items, cards, busy } = useTbItems(ctx);
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [toastMsg, showToast] = usePeekToast();

  const refresh = () => ctx.onRefresh('taobao');
  const ownerName = ctx.ownerName || '机主';
  /** 商品统一视图（专门段 → 旧缓存卡适配）；「送你的」判定在视图映射里（forOwner） */
  const view = useMemo(() => tbViewOf(items, cards, ownerName), [items, cards, ownerName]);
  /** 两区拆分：购物车（cart=true）与订单（cart=false），保留原数组下标供详情页回查 */
  const cartItems = useMemo(() => view.map((it, i) => ({ it, i })).filter(({ it }) => it.cart), [view]);
  const orderItems = useMemo(() => view.map((it, i) => ({ it, i })).filter(({ it }) => !it.cart), [view]);
  const cur = openIdx !== null ? view[openIdx] ?? null : null;
  const curThumb = cur ? tbThumbOf(`${cur.tag} ${cur.title} ${cur.reason}`) : null;
  const CurThumbIcon = curThumb ? curThumb.icon : null;

  /* 整页商品详情（v4.9.81 机主令「抽屉改独立页」：橙系，根底色 #FBF0E3 从屏顶铺满） */
  if (cur && curThumb && CurThumbIcon) {
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#FBF0E3] pt-[54px]">
        {/* 橙顶栏（同品牌头渐变：返回商品列表 + 商品详情） */}
        <div className="flex h-11 shrink-0 items-center justify-between bg-gradient-to-b from-[#FF5000] to-[#FF7A21] px-4">
          <button
            type="button"
            onClick={() => setOpenIdx(null)}
            aria-label="返回商品列表"
            className="flex shrink-0 items-center gap-0.5 text-[16px] font-medium text-white active:opacity-60"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
            <span>逛逛</span>
          </button>
          <span className="text-[17px] font-semibold text-white">商品详情</span>
          <span className="w-12 shrink-0" aria-hidden="true" />
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
          {/* 大色块封面（按 tag/商品名挑缩略色块，整幅铺开） */}
          <div className={`grid h-[240px] w-full shrink-0 place-items-center ${curThumb.chip}`}>
            <CurThumbIcon className="h-[72px] w-[72px]" strokeWidth={1.4} aria-hidden="true" />
          </div>
          {/* 商品名 + 价格大字 */}
          <div className="mx-3 mt-3 rounded-2xl bg-white p-4 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
            <div className="flex items-end justify-between gap-3">
              <p className="min-w-0 flex-1 break-words text-[17px] font-bold leading-snug text-black/90">{cur.title}</p>
              {cur.price ? (
                <p className="shrink-0 text-[28px] font-black leading-none text-[#FF5000]">¥{cur.price}</p>
              ) : null}
            </div>
            {/* 标签 + 状态（已下单 / 还在购物车）+ 送你的 */}
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {cur.tag ? (
                <span className="shrink-0 rounded-full bg-[#FFE8DA] px-2 py-0.5 text-[10.5px] font-medium text-[#FF5000]">
                  {cur.tag}
                </span>
              ) : null}
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  cur.cart ? 'bg-black/[0.05] text-black/50' : 'bg-[#E8F7EE] text-[#00A860]'
                }`}
              >
                {cur.cart ? '还在购物车' : '已下单'}
              </span>
              {cur.forOwner ? (
                <span className="shrink-0 rounded-[3px] bg-gradient-to-r from-[#FF2D2D] to-[#FF5000] px-1.5 py-0.5 text-[10px] font-bold text-white">
                  送你的
                </span>
              ) : null}
            </div>
            {/* 理由全文 */}
            <div className="mt-3 border-t border-black/[0.05] pt-3">
              <p className="text-[11px] font-medium text-black/40">TA 的理由 / 订单备注</p>
              <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-black/85">{cur.reason}</p>
              <p className="mt-2 text-right text-[12px] text-black/40">{cur.when || '最近'}</p>
            </div>
          </div>
          <p className="px-4 pb-2 pt-4 text-center text-[11px] text-black/35">TA 的淘宝内容由 AI 按 TA 人设生成</p>
        </div>
        {/* 底部操作条（加入购物车 · 立即购买，均 toast） */}
        <div className="relative z-20 shrink-0 border-t border-black/[0.06] bg-white px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => showToast('TA 的购物车就别动啦')}
              className="h-10 flex-1 rounded-full border-[1.6px] border-[#FF5000] text-[15px] font-medium text-[#FF5000] active:opacity-75"
            >
              加入购物车
            </button>
            <button
              type="button"
              onClick={() => showToast('TA 的淘宝只能看看，买不了')}
              className="h-10 flex-1 rounded-full bg-gradient-to-r from-[#FF7A21] to-[#FF4400] text-[15px] font-semibold text-white active:opacity-85"
            >
              立即购买
            </button>
          </div>
        </div>
        {toastMsg ? <PeekToast msg={toastMsg} /> : null}
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#FF5000] pt-[54px]">
      {/* 橙渐变品牌头（#FF5000 系从屏顶铺起：返回 + 白字频道 tab + 橙描边白底搜索胶囊） */}
      <div className="relative shrink-0 bg-gradient-to-b from-[#FF5000] to-[#FF7A21] px-1 pb-2">
        <div className="flex items-end pt-1">
          <button
            type="button"
            onClick={ctx.onBack}
            aria-label="返回 TA 的主屏幕"
            className="mb-1 ml-2 mr-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full active:bg-white/10"
          >
            <ArrowLeft className="h-[21px] w-[21px] text-white" strokeWidth={2.3} aria-hidden="true" />
          </button>
          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-[18px] overflow-x-auto pr-14">
            {(['关注', '推荐', '闪购外卖', '国补'] as const).map((t) => {
              const active = t === '推荐';
              return (
                <button
                  key={t}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => (active ? undefined : showToast('TA 的淘宝只能看看'))}
                  className={`relative shrink-0 pb-2 text-[18px] transition-colors ${active ? 'font-semibold text-white' : 'text-white/85'}`}
                >
                  {t}
                  {active ? (
                    <svg viewBox="0 0 26 7" className="absolute bottom-0 left-1/2 h-[6px] w-[26px] -translate-x-1/2" aria-hidden="true">
                      <path d="M2 1.2 Q13 7.6 24 1.2" stroke="#ffffff" strokeWidth="2.4" fill="none" strokeLinecap="round" />
                    </svg>
                  ) : null}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-label="换一批 TA 的购物车"
            disabled={busy}
            onClick={refresh}
            className="absolute right-2 top-2 z-10 grid h-9 w-9 place-items-center rounded-full text-white active:bg-white/10 disabled:opacity-60"
          >
            <RefreshCw className={`h-[19px] w-[19px] ${busy ? 'animate-spin' : ''}`} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
        <div className="px-3 pt-2">
          <button
            type="button"
            aria-label="搜索（仅展示）"
            onClick={() => showToast('TA 的淘宝只能看看')}
            className="flex h-[42px] w-full items-center rounded-full border-[1.6px] border-[#FF5000] bg-white pl-1.5 pr-1"
          >
            <ScanLine className="ml-1 h-[19px] w-[19px] shrink-0 text-[#FF5000]" strokeWidth={2.2} aria-hidden="true" />
            <span aria-hidden="true" className="mx-2 h-4 w-px shrink-0 bg-black/10" />
            <span className="min-w-0 flex-1 truncate text-left text-[14.5px] text-black/85">看看 TA 想买什么</span>
            <Camera className="mr-2 h-[19px] w-[19px] shrink-0 text-black/50" strokeWidth={2} aria-hidden="true" />
            <span className="grid h-[34px] shrink-0 place-items-center rounded-full bg-gradient-to-r from-[#FF7A21] to-[#FF4400] px-[18px] text-[15px] font-semibold text-white">
              搜索
            </span>
          </button>
        </div>
      </div>

      {/* 内容区（奶油肉色底：金刚区 + 页点 + 运营双卡 + TA 的购物车） */}
      <div className="no-scrollbar relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#FBF0E3]">
        {/* 金刚区瓦片 */}
        <div className="mt-2.5 grid grid-cols-6 px-2">
          {TB_TILES.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.name}
                type="button"
                onClick={() => showToast('TA 的淘宝只能看看')}
                aria-label={t.name}
                className="flex flex-col items-center gap-1 py-0.5 active:opacity-70"
              >
                <span className={`grid h-[32px] w-[32px] place-items-center rounded-full ${t.chip}`}>
                  <Icon className="h-[17px] w-[17px]" strokeWidth={1.9} aria-hidden="true" />
                </span>
                <span className="text-[11.5px] text-black/80">{t.name}</span>
              </button>
            );
          })}
        </div>
        {/* 页点（两页指示，静态观感） */}
        <div aria-hidden="true" className="mt-1.5 flex justify-center gap-1">
          <span className="h-[3.5px] w-[9px] rounded-full bg-[#FF5000]" />
          <span className="h-[3.5px] w-[9px] rounded-full bg-black/15" />
        </div>

        {/* 运营位双卡（领券中心 / 百亿补贴：静态观感版） */}
        <div className="grid grid-cols-2 gap-2 px-2 pt-2.5">
          <button
            type="button"
            onClick={() => showToast('TA 的淘宝只能看看')}
            aria-label="领券中心"
            className="flex flex-col rounded-2xl bg-white p-2.5 text-left active:opacity-80"
          >
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-bold text-black/90">领券中心</span>
              <span className="text-[11px] font-black italic text-[#FF2600]">超级88</span>
            </div>
            <div className="mt-2 flex gap-1.5">
              {[
                { v: 88, label: '消费券' },
                { v: 50, label: '数码券' },
              ].map((c) => (
                <span
                  key={c.label}
                  className="flex h-[72px] w-1/2 flex-col items-center justify-center rounded-lg bg-gradient-to-b from-[#FF5A45] to-[#F5222D] ring-1 ring-[#FFD9CC]"
                >
                  <span className="text-[10px] leading-[13px] text-white/85">{c.label}</span>
                  <span className="text-[22px] font-black leading-[26px] text-[#FFE84D]">¥{c.v}</span>
                  <span className="text-[9px] font-semibold text-white">立即领取</span>
                </span>
              ))}
            </div>
            <div className="mt-1.5 flex justify-between text-[12px] font-bold">
              <span className="text-[#FF2600]">大额券天天领</span>
              <span className="text-black/40">已领10.7万</span>
            </div>
          </button>
          <button
            type="button"
            onClick={() => showToast('TA 的淘宝只能看看')}
            aria-label="百亿补贴"
            className="flex flex-col rounded-2xl bg-white p-2.5 text-left active:opacity-80"
          >
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-bold text-black/90">百亿补贴</span>
              <span className="flex items-center gap-0.5 text-[11px] font-bold text-[#00A860]">
                <span className="grid h-[12px] w-[12px] place-items-center rounded-full bg-[#00A860]">
                  <Check className="h-2 w-2 text-white" strokeWidth={4} aria-hidden="true" />
                </span>
                国家补贴
              </span>
            </div>
            <div className="mt-2 flex gap-1.5">
              <span className="grid h-[72px] w-1/2 place-items-center rounded-lg bg-gradient-to-br from-[#E8F7EE] to-[#D2F2DF]">
                <Smartphone className="h-8 w-8 text-[#00A860]" strokeWidth={1.6} aria-hidden="true" />
              </span>
              <span className="grid h-[72px] w-1/2 place-items-center rounded-lg bg-gradient-to-br from-[#FFF3DC] to-[#FFE7B3]">
                <Headphones className="h-8 w-8 text-[#FF8A00]" strokeWidth={1.6} aria-hidden="true" />
              </span>
            </div>
            <div className="mt-1.5 flex justify-between text-[12px] font-bold text-[#FF0036]">
              <span>补贴价¥3599</span>
              <span>补贴价¥11</span>
            </div>
          </button>
        </div>

        {busy && view.length === 0 ? (
          <>
            <p className="flex items-center justify-center gap-1.5 py-3 text-[12px] text-black/40">
              <RefreshCw className="h-4 w-4 animate-spin text-[#FF5000]" aria-hidden="true" />
              AI 正在翻 TA 的购物车和订单…
            </p>
            <div className="space-y-2 px-2">
              {Array.from({ length: 2 }).map((_, i) => (
                <div key={i} className="rounded-2xl bg-white px-3.5 py-3">
                  <span className="block h-4 w-2/5 animate-pulse rounded bg-black/[0.06]" />
                  <span className="mt-3 flex gap-2.5">
                    <span className="h-[74px] w-[74px] shrink-0 animate-pulse rounded-lg bg-black/[0.06]" />
                    <span className="min-w-0 flex-1">
                      <span className="block h-3.5 w-full animate-pulse rounded bg-black/[0.06]" />
                      <span className="mt-2 block h-3 w-3/4 animate-pulse rounded bg-black/[0.05]" />
                      <span className="mt-1.5 block h-3 w-1/3 animate-pulse rounded bg-black/[0.05]" />
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : view.length === 0 ? (
          <div className="mx-3 mt-4 rounded-2xl bg-white p-8 text-center">
            <p className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-black/[0.05]">
              <ShoppingBag className="h-7 w-7 text-black/25" strokeWidth={1.8} aria-hidden="true" />
            </p>
            <p className="mt-3 text-[15px] text-black/45">TA 的购物车和订单都还没翻到</p>
            <button
              type="button"
              disabled={busy}
              onClick={refresh}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#FF7A21] to-[#FF4400] px-6 py-2.5 text-[14px] font-medium text-white active:opacity-85 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden="true" />
              换一批
            </button>
          </div>
        ) : (
          <>
            {/* 「TA 的购物车」区（v4.9.81 pack.taobao cart=true：白卡行 + 「购物车」灰胶囊 + 价格橙粗） */}
            {cartItems.length > 0 ? (
              <div className="mt-2.5 px-2 pb-2">
                <div className="flex items-center justify-between px-1 pb-2 pt-1">
                  <span className="text-[15px] font-bold text-black/90">TA 的购物车</span>
                  <span className="text-[12px] text-black/40">{cartItems.length} 件 · 还没舍得下单的都在这</span>
                </div>
                <div className="space-y-2">
                  {cartItems.map(({ it, i }) => {
                    const thumb = tbThumbOf(`${it.tag} ${it.title} ${it.reason}`);
                    const ThumbIcon = thumb.icon;
                    return (
                      <div
                        key={`${it.title}-${i}`}
                        onClick={() => setOpenIdx(i)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setOpenIdx(i);
                          }
                        }}
                        aria-label={`查看 ${it.title}`}
                        className="cursor-pointer rounded-2xl bg-white px-3.5 py-3 active:bg-black/[0.015]"
                      >
                        <div className="flex w-full items-center gap-1.5">
                          <span className="mr-0.5 inline-block rounded-[3px] bg-[#FF5000] px-1 py-[1px] text-[10px] font-bold leading-none text-white">
                            淘宝
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-black/85">{it.title}</span>
                          <span className="shrink-0 rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] font-medium text-black/50">
                            购物车
                          </span>
                        </div>
                        <div className="mt-2 flex gap-2.5">
                          <span className={`grid h-[74px] w-[74px] shrink-0 place-items-center rounded-lg ${thumb.chip}`}>
                            <ThumbIcon className="h-7 w-7" strokeWidth={1.7} aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="line-clamp-2 text-[13.5px] leading-5 text-black/85">{it.reason}</div>
                            <div className="mt-1 flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate text-[11.5px] text-[#FF6A1E]">退货宝 · 假一赔四 · 极速退款</span>
                              {it.price ? (
                                <span className="shrink-0 text-[16px] font-bold leading-none text-[#FF5000]">¥{it.price}</span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* 「TA 的订单」区（cart=false：现有订单卡风格 + 价格 + forOwner「送你的」渐变徽标） */}
            {orderItems.length > 0 ? (
              <div className="mt-2.5 px-2 pb-2">
                <div className="flex items-center justify-between px-1 pb-2 pt-1">
                  <span className="text-[15px] font-bold text-black/90">TA 的订单</span>
                  <span className="text-[12px] text-black/40">{orderItems.length} 件 · 点击看 TA 的心思</span>
                </div>
                <div className="space-y-2">
                  {orderItems.map(({ it, i }) => {
                    const thumb = tbThumbOf(`${it.tag} ${it.title} ${it.reason}`);
                    const ThumbIcon = thumb.icon;
                    return (
                      <div
                        key={`${it.title}-${i}`}
                        onClick={() => setOpenIdx(i)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setOpenIdx(i);
                          }
                        }}
                        aria-label={`查看 ${it.title}`}
                        className="cursor-pointer rounded-2xl bg-white px-3.5 py-3 active:bg-black/[0.015]"
                      >
                        <div className="flex w-full items-center gap-1.5">
                          <span className="mr-0.5 inline-block rounded-[3px] bg-[#FF5000] px-1 py-[1px] text-[10px] font-bold leading-none text-white">
                            淘宝
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-black/85">{it.title}</span>
                          {it.forOwner ? (
                            <span className="shrink-0 rounded-[3px] bg-gradient-to-r from-[#FF2D2D] to-[#FF5000] px-1.5 py-0.5 text-[10px] font-bold text-white">
                              送你的
                            </span>
                          ) : null}
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-black/30" aria-hidden="true" />
                          {it.when ? <span className="shrink-0 text-[13px] text-black/40">{it.when}</span> : null}
                        </div>
                        <div className="mt-2.5 flex gap-2.5">
                          <span className={`grid h-[74px] w-[74px] shrink-0 place-items-center rounded-lg ${thumb.chip}`}>
                            <ThumbIcon className="h-7 w-7" strokeWidth={1.7} aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="line-clamp-2 text-[13.5px] leading-5 text-black/85">{it.reason}</div>
                            <div className="mt-1 flex items-center gap-1.5">
                              {it.tag ? (
                                <span className="shrink-0 rounded-full bg-[#FFE8DA] px-2 py-0.5 text-[10px] font-medium text-[#FF5000]">
                                  {it.tag}
                                </span>
                              ) : null}
                              <span className="min-w-0 truncate text-[11.5px] text-[#FF6A1E]">退货宝 · 假一赔四 · 极速退款</span>
                              {it.price ? (
                                <span className="ml-auto shrink-0 text-[16px] font-bold leading-none text-[#FF5000]">¥{it.price}</span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                        <div className="mt-2.5 flex items-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              showToast('TA 的订单操作就免了');
                            }}
                            className="text-[13px] text-black/50 active:opacity-60"
                          >
                            更多
                          </button>
                          <div className="ml-auto flex gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                showToast('TA 的淘宝只能看看');
                              }}
                              className="rounded-lg border border-black/12 px-3.5 py-1.5 text-[13px] text-black/60 active:opacity-70"
                            >
                              申请售后
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                showToast('TA 的淘宝只能看看');
                              }}
                              className="rounded-lg border border-[#FF3676] px-3.5 py-1.5 text-[13px] font-medium text-[#FF3676] active:opacity-70"
                            >
                              查看物流
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </>
        )}

        <p className="px-4 pb-3 pt-4 text-center text-[11px] text-black/35">TA 的淘宝内容由 AI 按 TA 人设生成</p>
      </div>

      {/* 底部 Tab（毛玻璃胶囊五 tab：首页橙淘字圆标选中；其余弹吐司） */}
      <nav
        aria-label="TA 的淘宝导航"
        className="relative z-20 shrink-0 px-4 pb-[max(8px,env(safe-area-inset-bottom))] pt-1.5"
      >
        <div className="flex items-center rounded-[26px] border border-white/60 bg-white/80 py-[6px] shadow-[0_10px_36px_rgba(0,0,0,0.16)] backdrop-blur-2xl backdrop-saturate-150">
          <button
            type="button"
            aria-current="page"
            className="flex flex-1 flex-col items-center gap-0 rounded-full bg-[#FF5000]/10 py-[3px] active:opacity-60"
          >
            <TaLogoMark size={23} />
            <span className="text-[10px] font-medium leading-none text-[#FF5000]">首页</span>
          </button>
          {([
            { label: '视频', icon: Play },
            { label: '消息', icon: MessageSquare },
            { label: '购物车', icon: ShoppingCart },
            { label: '我的淘宝', icon: User },
          ] as const).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.label}
                type="button"
                onClick={() => showToast('TA 的淘宝只能看看')}
                aria-label={t.label}
                className="flex flex-1 flex-col items-center gap-0 rounded-full py-[3px] active:opacity-60"
              >
                <Icon className="h-[23px] w-[23px] text-black/60" strokeWidth={1.9} aria-hidden="true" />
                <span className="text-[10px] leading-none text-black/45">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {toastMsg ? <PeekToast msg={toastMsg} /> : null}
    </div>
  );
}
