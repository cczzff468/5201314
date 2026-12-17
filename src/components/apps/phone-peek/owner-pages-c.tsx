'use client';

/**
 * 「查手机」TA 手机内容页 · 页组 C（v4.9.82 三 App 全面「东西该放哪放哪」重构）。
 *
 * 机主令（v4.9.82 原话）：「全部APP东西该放哪放哪，跟机主UI一样的，比如美团APP首页界面
 * 不要显示ta的订单，他的订单应该显示在我的界面，订单那里，点击购物车怎么没有反应，
 * 还有情侣空间点击别的界面怎么没有反应，你再看看别的APP，完善一下，要和与机主手机
 * 共用一套UI，要根据人设记忆上下文来生成」——
 *
 * - 情侣空间（PeekCouplePage）：四 tab 全部可切换（此前点「发现/相册/我们」只弹吐司）——
 *   首页=原样（双头像+纪念日气泡+每天想你+板块宫格）；发现=机主同款（一起玩吧两张大卡+
 *   情感升温小技巧 3×4 十二宫格，逐项点开板块详情：先按话题关键词从 apps.couple 卡里匹配，
 *   匹配不到落优雅空态详情）；相册=机主同款（TA 拍的/和机主有关/聊天记录/纪念日相册四张
 *   上传卡观感 + 情侣私密相册区，点开相册→照片网格整页（复用相册 App 的生图缓存，没生成
 *   时白面板+文字）→照片点开全屏查看器）；我们=机主同款（蕾丝恋爱日记卡：方格纸底纹+
 *   双头像+恋爱进度条+在一起天数 + 恋爱资料/纪念日/每天想你…七行列表，可点的开板块详情）。
 * - 美团（PeekMeituanPage）：三 tab 结构与机主完全同款——首页=品牌黄头+分类宫格+
 *   「特价团」聚合卡 + 商家瀑布流（订单店名变出的商家卡：评分/月售/配送时长按店名
 *   稳定哈希，和机主一起的店带黄标——订单不再堆在首页）；购物车=机主同款购物车页
 *   （cart=true 的订单变商家分组：勾选/数量步进/合计结算条，管理模式删除按钮，空态卡）；
 *   我的=机主同款（淡黄头+会员卡+三权益+神券行 + 收藏/浏览记录/红包卡券/骑手宫格 +
 *   订单区四宫格「全部订单/待收货/使用/待评价/退款售后」点开订单列表页（五页签+订单卡，
 *   非全部页签空态）+ 钱包区 + 服务宫格 + 版本行）。
 * - 淘宝（PeekTaobaoPage）：五 tab 结构与机主完全同款——首页=橙头频道+搜索+金刚区+
 *   运营双卡+商品瀑布流（订单和购物车里的每件商品都变成 ProductCard，点开商品详情）；
 *   视频=商品变出的短视频卡（封面色块+播放角标+时长+播放数，点开对应商品详情）；
 *   消息=物流助手/购物车提醒（已下单→已发货派送中、还在购物车→降价提醒，点开商品详情）；
 *   购物车=机主同款（店铺分组行+勾选+数量步进+合计结算条+管理模式）；我的淘宝=机主同款
 *   （奶油粉头+青铜会员+消费明细白卡+快捷入口+我的订单六宫格→订单列表页+超级88领券中心+
 *   消息通知行→消息 tab+猜你喜欢商品宫格）。
 *
 * 三页共守约定（延续 v4.9.81）：
 * - 懒生成：专门段（meituan/taobao）或 apps 段（couple）为空且包就绪时自动刷新一次
 *   （attempted 防重）；busy 骨架屏；空态居中卡+换一批。
 * - 点击看内容：每条记录点开都是【单独整页详情】（peek-page-in 进场），返回用页内 state；
 *   返回 TA 主屏才用 ctx.onBack()。
 * - 顶部状态栏：页面根自带 pt-[54px]，底色从物理屏顶 y=0 铺满（全屏）；订单/商品详情、
 *   订单列表页、相册照片网格、照片查看器均为独立整页/覆盖层，顶栏自带状态栏垫。
 * - 代码零 emoji，图标一律 lucide-react。
 *
 * v4.9.85 机主令「美团/淘宝订单界面换成普通样式」：订单列表/详情删状态徽标、分类胶囊、
 * 赠礼角标与抒情小作文，内容改商品+数量+价格清单；订单页标题去「TA 的」前缀改「订单」；
 * 美团/淘宝各页 AI 生成页脚小字全部清除（首页瀑布流商品卡角标保留）。
 *
 * v4.9.86 机主令「美团淘宝APP让他与机主手机共用一套UI，功能也要一样」：美团金刚区八个分类
 * 全部可点——分类浏览页（店铺列表，本地造数稳定哈希）→ 店铺页（店头卡 + 菜单点菜 +
 * 店内购物车浮条）→ 结算页（收货地址 + 菜品清单 + 配送费 + 提交订单）——新单 kv 持久化
 * （phone-peek-mt-extra:{contactId}）合并进订单视图（新的在前，订单页/详情页直接可见）；
 * 淘宝首页新增「为你推荐」好物瀑布流（详情页可加入购物车/立即购买）+ 购物车结算条真下单
 * （新订单与新加购 kv 持久化：phone-peek-tb-extra:{contactId}，与 pack.taobao 合并渲染）。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Armchair, ArrowLeft, Bell, Bike, BookHeart, BookOpen, Building, Cake, CalendarClock, CalendarDays,
  Camera, CarFront, Check, ChevronLeft, ChevronRight, CircleCheck, Clapperboard, Clock as ClockIcon,
  Coins, Compass, Cross, Crown, Eye, Footprints, Gamepad2, Gem, Gift, Headphones, Heart, House,
  IdCard, Image as ImageIcon, Landmark, LayoutGrid, Leaf, Lightbulb, ListTodo, MapPin, MessageCircleHeart, MessageCircleMore,
  MessageSquare, Minus, MoreHorizontal, Coffee, NotebookPen, Package, Pencil, Pin, Plane, Play, Plus,
  Receipt, RefreshCw, Scale, ScanLine, Search, Settings as SettingsIcon, Share2, Shirt, ShoppingBag,
  ShoppingCart, Smile, Sparkles, Star, Store, Smartphone, Ticket, Timer, Trash2, Truck, User, Users, Utensils,
  Wallet, Zap, type LucideIcon,
} from 'lucide-react';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { avatarFor } from '@/lib/contacts';
import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import { HUNDRED_LIST } from '@/lib/ios/couple-hundred';
import { TAROT_FULL_DECK } from '@/lib/tarot-deck';
import { peekAlbumKey, type PeekAppCard, type PeekMtOrder, type PeekTbItem } from '@/lib/phone-peek';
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

  useEffect(() => {
    if (cards.length === 0 && bootOk && !busy && !attempted.current) {
      attempted.current = true;
      ctx.onRefreshApp(appId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards.length, bootOk, busy]);

  return { cards, busy };
}

/** 美团专门段数据：优先 pack.meituan；空段回落 apps.meituan 通用卡；两空自动懒生成 */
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

/** 美团订单统一视图（PeekMtOrder 字段即视图；旧缓存 apps.meituan 卡片适配映射） */
interface MtOrderView {
  shop: string;
  what: string;
  /** v4.9.85 机主令「订单界面普通样式」：商品清单（每行一项，如 "牛杂萝卜煲 x1"） */
  items: string[];
  when: string;
  tag: string;
  price: string;
  withOwner: boolean;
  /** true = 还加在 TA 的购物车里没下单 */
  cart: boolean;
}

/** 旧缓存卡片里嗅探价格（¥12.5 / 12.5元 / 12.5 块） */
function cardPriceOf(text: string): string {
  const m1 = text.match(/(?:¥|￥)\s?(\d+(?:\.\d{1,2})?)/) ?? text.match(/(\d+(?:\.\d{1,2})?)\s*(?:元|块)/);
  return m1 ? m1[1] : '';
}

function mtViewOf(orders: PeekMtOrder[], cards: PeekAppCard[]): MtOrderView[] {
  if (orders.length > 0) return orders.map((o) => ({ ...o, items: o.items && o.items.length ? o.items : [o.what] }));
  return cards.map((c) => ({
    shop: c.title,
    what: c.text,
    items: [c.text.slice(0, 24)],
    when: c.when,
    tag: c.tag,
    price: cardPriceOf(c.text),
    withOwner: /和机主|一起|俩人|两人|约了|陪我/.test(`${c.title} ${c.text}`),
    cart: /购物车|想点|想吃|加购/.test(`${c.title} ${c.text}`),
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
  /** v4.9.85 机主令「订单界面普通样式」：购买数量（缺省兜底 1） */
  count?: number;
  /** v4.9.85 机主令「订单界面普通样式」：规格（如 白色/L码） */
  spec?: string;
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

/** 稳定伪随机（同一 seed 永远同值：造数/兜底用） */
function hashOf(id: string, salt: number): number {
  let h = salt;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

/** 价格文案转数字（剔除 ¥/元/空格等符号；嗅探失败给 0） */
function priceNumOf(p: string): number {
  const n = parseFloat(String(p).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 美团行价格（真实价格缺失时按店名哈希给个稳定的兆数价，展示与合计同源） */
function mtRowPrice(o: { shop: string; price: string }): number {
  return priceNumOf(o.price) || 20 + (hashOf(o.shop, 53) % 60);
}

/** 淘宝行价格（真实价格缺失时按商品名哈希给个稳定的兆数价，展示与合计同源） */
function tbRowPrice(it: { title: string; price: string }): number {
  return priceNumOf(it.price) || 29 + (hashOf(it.title, 59) % 970);
}

/** 大数缩写（播放/月售：1234 → 1234，23456 → 2.3万） */
function countShort(n: number): string {
  return n >= 10000 ? `${(n / 10000).toFixed(1)}万` : `${n}`;
}

/** v4.9.87 订单清单行拆解：「香米饭 x2」→ 数量 2（缺省 1） */
function lineQtyOf(it: string): number {
  const m = it.match(/[x×]\s*(\d+)\s*$/);
  const n = m ? Number(m[1]) : 1;
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** v4.9.87 订单清单行拆解：去掉「 x2」尾巴只留商品名 */
function lineNameOf(it: string): string {
  return it.replace(/\s*[x×]\s*\d+\s*$/, '');
}

/** v4.9.87 美团订单页空态（机主同款：圆底图标 + 文案 + 去逛逛） */
function MtOrdersEmpty({ onGo }: { onGo: () => void }) {
  return (
    <div className="mt-24 text-center">
      <p className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-black/[0.05]">
        <Receipt className="h-7 w-7 text-black/25" strokeWidth={1.8} aria-hidden="true" />
      </p>
      <p className="mt-3 text-[13px] text-black/40">还没有相关订单，去下一单吧</p>
      <button
        type="button"
        onClick={onGo}
        className="mt-4 rounded-full bg-[#FFD100] px-6 py-2.5 text-[14px] font-medium text-black/85 active:opacity-85"
      >
        去逛逛
      </button>
    </div>
  );
}

// ============================================================================
// 情侣空间（v4.9.83 机主令「情侣空间APP跟随真实的消息来」全面重建）
// —— 机主令口径：「TA的小世界记录删除，他的每天想你我可以帮他按，还有其他功能，我也可以
//    帮他完成，留言板，情侣轨迹，甜蜜小问答，情书，心情日记，爱情塔罗等等全部这些界面都与
//    机主手机共用一套UI，有的根据人设记忆上下文来生成，有的用我们真实的，比如心情日记就用
//    我们真实的，爱情塔罗人设记忆上下文来生成，就是自己一个人生成，两个人就必须用真的」
// —— 数据源：机主情侣空间与查手机跑在同一浏览器 IndexedDB——直接 kvGet 全局键
//    'couple-space:state' 读【真实恋爱数据】（留言板/轨迹/问答/情书/心情日记/100件小事/
//    协议/考试/星座/编年史/三生石/状态/印象/每天想你/纪念日/相册/塔罗双人记录全真实）；
//    「TA 一个人抽的塔罗」按人设由 AI 生成（pack.apps.couple 塔罗卡）。每天想你大圆 =
//    TA 的打卡——机主可以【帮 TA 按】（写真实 taMissYouByDay 并广播 couple-state-changed，
//    机主情侣空间即时刷新）。页面 UI 与机主情侣空间同款（四 tab 毛玻璃底栏 + SubShell 整页）。
// ============================================================================

/** 真实情侣空间数据的最小读取面（只声明查手机用到的字段；不 import 重型 couple-space/shared，
 *  直接 kvGet 全局键——字段口径照抄 couple-space/shared.tsx 的 CoupleState） */
interface PeekCoupleReal {
  meName?: string;
  taName?: string;
  signature?: string;
  coupleNo?: string;
  anniversary?: string | null;
  annivExtra?: { key: string; label: string; date: string }[];
  married?: boolean;
  marriedAt?: number | null;
  invite?: { partnerContactId?: string | null } | null;
  missYou?: number;
  missYouByDay?: Record<string, number>;
  missSince?: string | null;
  taMissYou?: number;
  taMissYouByDay?: Record<string, number>;
  boardNotes?: {
    id: string;
    from: 'me' | 'ta';
    text: string;
    at: number;
    pinned?: boolean;
    comments?: unknown[];
  }[];
  trailFeed?: { id: string; dateKey: string; t: string; kind: string; text: string; detail?: string; at: number }[];
  quiz?: { id: string; q: string; a: string; at: number }[];
  quizTa?: { q: string; a: string; at: number; withMe?: boolean }[];
  letters?: { id: string; text: string; at: number; openAfterDays?: number }[];
  aiLetters?: { id: string; text: string; at: number; replyToId?: string }[];
  moods?: { id: string; emoji: string; text: string; at: number; dateKey?: string; from?: 'me' | 'ta' }[];
  tarotReadings?: Record<string, unknown[]>;
  hundred?: number[];
  hundredItems?: Record<string, { desc?: string; date?: string; place?: string; byTa?: boolean }>;
  pactAt?: number | null;
  pactTitle?: string;
  pactPreamble?: string;
  pactClauses?: string[];
  pactSignMe?: string | null;
  pactSignTa?: string | null;
  pacts?: { id: string; title: string; clauses?: string[]; at: number; status?: string }[];
  examResult?: { title: string; score: number; comment: string; at: number; byTa?: boolean } | null;
  examHistory?: { id: string; title: string; score: number; comment: string; at: number; byTa?: boolean }[];
  zodiac?: { me: string; ta: string } | null;
  zodiacReading?: { me: string; ta: string; score: number; text: string; glow: string; advice: string; watch: string; at: number } | null;
  chronicle?: { id: string; text: string; at: number }[];
  chronicleMonths?: { ym: string; status: string }[];
  stoneEngraved?: boolean;
  status?: string;
  statusExam?: { my?: unknown; ta?: unknown; at?: number } | null;
  impressionsMe?: string[];
  impressionsTa?: string[];
  replies?: { id: string; prompt: string; reply: string; at: number }[];
  replyBest?: number | null;
  albums?: { id?: string; name: string; photos?: unknown[] }[];
}

/** 机主情侣空间的 kv 键（全局作用域，无账号后缀） */
const PC_STATE_KEY = 'couple-space:state';
/** couple-ai.ts 同款状态广播事件名（写入后让机主情侣空间即时刷新） */
const PC_STATE_EVENT = 'couple-state-changed';

/** 读真实情侣空间 state（坏档兜底 null） */
function readCoupleReal(): PeekCoupleReal | null {
  try {
    return kvGet<PeekCoupleReal>(PC_STATE_KEY) ?? null;
  } catch {
    return null;
  }
}

/** 真实 state 的活读 hook：挂载即读 + 监听 couple-state-changed + 8s 轮询兜底（AI 定时任务静默写 kv） */
function useCoupleReal(): PeekCoupleReal | null {
  const [st, setSt] = useState<PeekCoupleReal | null>(() => readCoupleReal());
  useEffect(() => {
    const refresh = () => setSt(readCoupleReal());
    window.addEventListener(PC_STATE_EVENT, refresh);
    const timer = window.setInterval(refresh, 8000);
    return () => {
      window.removeEventListener(PC_STATE_EVENT, refresh);
      window.clearInterval(timer);
    };
  }, []);
  return st;
}

/** 今日 key（couple-space 同款 YYYY-MM-DD 本地时区） */
function pcTodayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 「已相恋 N 天」（照 couple-space daysSince 口径：当天起算最小 1；没设纪念日返回 null） */
function pcDaysSince(anniv: string | null | undefined): number | null {
  if (!anniv || !/^\d{4}-\d{2}-\d{2}$/.test(anniv)) return null;
  const start = new Date(`${anniv}T00:00:00`);
  if (Number.isNaN(start.getTime())) return null;
  return Math.max(1, Math.floor((Date.now() - start.getTime()) / 86_400_000) + 1);
}

/** 时间戳 → 「M月D日 HH:mm」（留言板/日记/情书/轨迹等真实记录的时间行） */
function pcWhen(at: number): string {
  if (!Number.isFinite(at) || at <= 0) return '';
  const d = new Date(at);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** 帮 TA 按「每天想你」：写真实 couple-space:state（taMissYou 累计 + 当日次数），再广播事件——
 *  机主在自己的情侣空间里立刻能看到 TA 想机主的次数涨上来（真实共同数据） */
function pcTapTaMissYou(): number {
  const cur = readCoupleReal() ?? {};
  const today = pcTodayKey();
  const byDay = { ...(cur.taMissYouByDay ?? {}) };
  byDay[today] = (byDay[today] ?? 0) + 1;
  const next: PeekCoupleReal = { ...cur, taMissYou: (cur.taMissYou ?? 0) + 1, taMissYouByDay: byDay };
  kvSet(PC_STATE_KEY, next);
  window.dispatchEvent(new CustomEvent(PC_STATE_EVENT));
  return byDay[today];
}

/** 真实塔罗记录的最小读取面（TarotReading 字段口径照抄 lib/tarot-deck.ts） */
interface PcTarotReading {
  id: string;
  at: number;
  themeLabel?: string;
  question?: string;
  spreadName?: string;
  spread?: string[];
  cards?: { defId: string; reversed?: boolean }[];
  per?: string[];
  overall?: string;
}

/** 轨迹动态 kind → 标签（照 couple-space/board.tsx TRAIL_KIND_LABEL 的常用子集） */
const PC_TRAIL_KINDS: Record<string, string> = {
  unlock: '手机解锁',
  screen: '屏幕使用',
  app: 'App 使用',
  call: '接打电话',
  chat: '聊天',
  music: '听歌',
  photo: '拍照',
  location: '位置',
};

type CoupleTab = 'home' | 'discover' | 'album' | 'us';

/** 子页键（全部对应机主情侣空间的真实板块） */
type PcSub =
  | 'board' | 'track' | 'quiz' | 'letters' | 'mood' | 'tarot' | 'hundred' | 'pact'
  | 'exam' | 'zodiac' | 'chronicle' | 'stone' | 'reply' | 'status' | 'impress'
  | 'missyou' | 'profile' | 'anniv' | 'chapel';

const PC_SUB_TITLES: Record<PcSub, string> = {
  board: '留言板',
  track: '情侣轨迹',
  quiz: '甜蜜小问答',
  letters: '情书',
  mood: '心情日记',
  tarot: '爱情塔罗',
  hundred: '100件小事',
  pact: '恋爱协议',
  exam: '恋爱水平考试',
  zodiac: '星座缘分',
  chronicle: '恋爱编年史',
  stone: '三生石',
  reply: '回复挑战',
  status: '恋爱状态',
  impress: '情侣印象',
  missyou: '每天想你',
  profile: '恋爱资料',
  anniv: '纪念日',
  chapel: '小礼堂',
};

const COUPLE_TABS: { key: CoupleTab; label: string; icon: LucideIcon }[] = [
  { key: 'home', label: '首页', icon: Heart },
  { key: 'discover', label: '发现', icon: Compass },
  { key: 'album', label: '相册', icon: BookHeart },
  { key: 'us', label: '我们', icon: Smile },
];

/** 发现页「情感升温小技巧」3×4 宫格（机主同款十二项；sub = 打开哪个真实子页） */
const COUPLE_DISCOVER_GRID: { label: string; icon: LucideIcon; sub: PcSub | null }[] = [
  { label: '心情日记', icon: NotebookPen, sub: 'mood' },
  { label: '爱情塔罗', icon: Scale, sub: 'tarot' },
  { label: '100件小事', icon: Heart, sub: 'hundred' },
  { label: '恋爱协议', icon: Pencil, sub: 'pact' },
  { label: '恋爱水平考试', icon: CalendarClock, sub: 'exam' },
  { label: '星座缘分', icon: Star, sub: 'zodiac' },
  { label: '恋爱编年史', icon: CalendarDays, sub: 'chronicle' },
  { label: '三生石', icon: Gem, sub: 'stone' },
  { label: '回复挑战', icon: MessageCircleHeart, sub: 'reply' },
  { label: '情侣酒店', icon: Users, sub: null },
  { label: '恋爱状态', icon: Sparkles, sub: 'status' },
  { label: '情侣印象', icon: Smile, sub: 'impress' },
];

/** 发现页两张大卡（情侣轨迹 → 真实轨迹页；情侣小家 → 提示从机主手机进） */
const COUPLE_DISCOVER_BIG: { label: string; sub: string; icon: LucideIcon; cover: string; open: PcSub | null }[] = [
  {
    label: '情侣轨迹', sub: 'TA 和你走过的地方', icon: Footprints,
    cover: 'bg-gradient-to-br from-[#FFE3D6] to-[#FFD2C2] text-[#FF6000]', open: 'track',
  },
  {
    label: '情侣小家', sub: 'TA 布置的小窝', icon: House,
    cover: 'bg-gradient-to-br from-[#FFF6D8] to-[#FFEFC2] text-[#C99A1E]', open: null,
  },
];

/** 相册 tab 兜底四张固定相册卡的底色 */
const COUPLE_ALBUM_TINTS = ['#f5f5f7', '#ededf0', '#f8f8fa', '#eaeaee'];

/** 子页壳（机主 SubShell 同款观感：返回圆钮 + 大标题 + 白玻璃卡内容区） */
function PcShell({
  title, onBack, right, children,
}: {
  title: string;
  onBack: () => void;
  right?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="peek-page-in relative z-10 flex h-full w-full flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-2 px-5 pt-1.5">
        <button
          type="button"
          onClick={onBack}
          aria-label={`返回${title}`}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/80 text-[#3a3a40] shadow-[0_2px_10px_rgba(0,0,0,0.08)] backdrop-blur-sm transition active:opacity-50 dark:bg-zinc-800/85 dark:text-zinc-200"
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
        <span className="truncate text-[22px] font-bold leading-tight tracking-tight">{title}</span>
        {right ? (
          <span className="ml-auto max-w-[112px] shrink-0 truncate text-[12px] text-[#9a9aa2] dark:text-zinc-400">{right}</span>
        ) : null}
      </div>
      <div className="thin-scrollbar relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-8 pt-3">
        {children}
      </div>
    </div>
  );
}

/** 白玻璃卡（子页内容卡统一材质） */
const PC_CARD =
  'rounded-[20px] bg-white/80 p-4 shadow-[0_6px_16px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04] backdrop-blur-xl dark:bg-zinc-800/85 dark:ring-white/10';

/** 空态卡（板块还没有真实记录时的引导文案） */
function PcEmpty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-[20px] bg-white/75 px-6 py-8 text-center shadow-[0_6px_16px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04] backdrop-blur-xl dark:bg-zinc-800/80 dark:ring-white/10">
      <MoreHorizontal className="mx-auto h-8 w-8 text-[#b6b6bd] dark:text-zinc-500" aria-hidden="true" />
      <p className="mt-2 text-[14px] font-medium text-[#4a4a52] dark:text-zinc-200">{title}</p>
      {hint ? <p className="mt-1 text-[12px] leading-relaxed text-[#9a9aa2] dark:text-zinc-400">{hint}</p> : null}
      <p className="mt-2 text-[11px] text-[#9a9aa2] dark:text-zinc-500">这些是你们俩的真实数据——机主手机里操作就会同步过来</p>
    </div>
  );
}

/** from 标签（TA 写的 粉 / 机主写的 灰） */
function PcFromTag({ from, charName }: { from: 'me' | 'ta' | undefined; charName: string }) {
  if (from === 'ta') {
    return (
      <span className="shrink-0 rounded-full bg-[#FFE8F1] px-2 py-0.5 text-[10.5px] font-semibold text-[#e0455c] dark:bg-[#3a2a2c] dark:text-[#ff7a9c]">
        {charName} 写的
      </span>
    );
  }
  if (from === 'me') {
    return (
      <span className="shrink-0 rounded-full bg-black/[0.05] px-2 py-0.5 text-[10.5px] font-semibold text-[#6e6e76] dark:bg-white/10 dark:text-zinc-300">
        机主写的
      </span>
    );
  }
  return null;
}

export function PeekCouplePage({ ctx }: { ctx: PeekPageCtx }) {
  const [toastMsg, showToast] = usePeekToast();
  const [tab, setTab] = useState<CoupleTab>('home');
  /** 打开的真实子页（null = 停在四 tab 层） */
  const [sub, setSub] = useState<PcSub | null>(null);
  /** 全屏照片查看器（真实相册照片 / 兜底生成的 pack.album） */
  const [photoView, setPhotoView] = useState<{ kind: 'real'; src: string } | { kind: 'gen'; idx: number } | null>(null);
  /** 打开的兜底生成相册分组（真实相册为空时回落 pack.album） */
  const [genAlbumOpen, setGenAlbumOpen] = useState<{ name: string; idxs: number[] } | null>(null);

  /** TA 头像 */
  const taAvatar = useMemo(
    () => avatarFor(ctx.contact, 'wx') ?? avatarFor(ctx.contact, 'sms') ?? ctx.contact.avatar,
    [ctx.contact],
  );
  const ownerName = ctx.ownerName || '机主';
  const charName = ctx.charName || 'TA';
  const wallSrc = ctx.wall?.src ?? null;

  /** 真实情侣空间数据（同一浏览器 IndexedDB，机主情侣空间写这里读） */
  const real = useCoupleReal();
  const days = useMemo(() => pcDaysSince(real?.anniversary), [real?.anniversary]);
  const today = pcTodayKey();
  const taTodayMiss = real?.taMissYouByDay?.[today] ?? 0;
  const myTodayMiss = real?.missYouByDay?.[today] ?? 0;
  const taMissTotal = real?.taMissYou ?? 0;
  const myMissTotal = real?.missYou ?? 0;

  /** TA 的塔罗单人卡（人设生成：pack.apps.couple 里带「塔罗」的卡） */
  const tarotCards = useMemo(() => {
    const cards = ctx.pack.apps?.couple ?? [];
    return cards.filter((c) => /塔罗|占卜|牌/.test(`${c.title}${c.tag}`));
  }, [ctx.pack.apps]);

  /** 真实双人塔罗记录（tarotReadings[cid]，cid = 绑定的恋人联系人） */
  const tarotReadings = useMemo<PcTarotReading[]>(() => {
    const cid = real?.invite?.partnerContactId || 'default';
    const raw = real?.tarotReadings?.[cid];
    if (!Array.isArray(raw)) return [];
    return raw
      .map((r) => r as PcTarotReading)
      .filter((r) => r && typeof r.overall === 'string')
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, 6);
  }, [real]);

  /** 兜底生成相册（真实相册为空时回落 pack.album 生图管线） */
  const album = ctx.pack.album;
  const albumFp = useMemo(() => album.map((a) => a.desc).join('¦'), [album]);
  const [photoImgs, setPhotoImgs] = useState<(string | null)[]>([]);
  useEffect(() => {
    const cached = kvGet<{ fp: string; imgs: (string | null)[] } | null>(peekAlbumKey(ctx.contact.id));
    setPhotoImgs(
      cached && cached.fp === albumFp && Array.isArray(cached.imgs) ? cached.imgs : album.map(() => null),
    );
  }, [ctx.contact.id, albumFp, album]);

  /** 真实相册照片展开（string=dataURL / {kind:'img',src} / {kind:'textcard',desc,text}） */
  const realAlbums = useMemo(() => {
    const list = real?.albums ?? [];
    return list.map((a) => {
      const photos = Array.isArray(a.photos) ? a.photos : [];
      const items = photos.map((p) => {
        if (typeof p === 'string' && p) return { kind: 'img' as const, src: p };
        const o = p as { kind?: string; src?: string; desc?: string; text?: string; byTa?: boolean; at?: number };
        if (o && o.kind === 'img' && o.src) return { kind: 'img' as const, src: o.src };
        if (o && typeof o === 'object') {
          return {
            kind: 'textcard' as const,
            desc: o.desc || '',
            text: o.text || '',
            byTa: o.byTa === true,
          };
        }
        return null;
      }).filter((x): x is NonNullable<typeof x> => x !== null);
      return { name: a.name || '相册', items };
    });
  }, [real]);
  const hasRealAlbums = realAlbums.some((a) => a.items.length > 0);
  const [realAlbumOpen, setRealAlbumOpen] = useState<number | null>(null);

  /** 相册分组（兜底：TA 拍的 = 全部；和机主有关 = 提及机主关键词） */
  const genAlbumGroups = useMemo(() => {
    const kw = ownerName.slice(0, 6);
    const ownerHit = album
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => `${p.title}${p.desc}`.includes(kw) || /机主|合照|我们|纪念|一起/.test(`${p.title}${p.desc}`))
      .map(({ i }) => i);
    const pick = (re: RegExp) => {
      const hit = album.map((p, i) => ({ p, i })).filter(({ p }) => re.test(`${p.title}${p.desc}`)).map(({ i }) => i);
      return hit.length > 0 ? hit : album.map((_, i) => i);
    };
    const all = album.map((_, i) => i);
    return [
      { name: 'TA 拍的', icon: Camera, idxs: all },
      { name: '和机主有关', icon: MessageCircleHeart, idxs: ownerHit.length > 0 ? ownerHit : all },
      { name: '聊天记录', icon: MessageSquare, idxs: pick(/截图|聊天|记录|对话/) },
      { name: '纪念日相册', icon: CalendarDays, idxs: pick(/纪念|合照|一起|机主/) },
    ].filter((g) => g.idxs.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [album, ownerName]);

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

  /** 帮 TA 按「每天想你」 */
  const tapTaMissYou = () => {
    const n = pcTapTaMissYou();
    showToast(n > 1 ? `已帮 ${charName} 又想了你一次（今天第 ${n} 次）` : `已帮 ${charName} 想了你一次`);
  };

  // ---------------- 子页渲染 ----------------

  const renderSub = () => {
    if (!sub) return null;
    const title = PC_SUB_TITLES[sub];
    const onBack = () => {
      setSub(null);
      setRealAlbumOpen(null);
      setGenAlbumOpen(null);
    };

    switch (sub) {
      // ---------- 留言板（真实 boardNotes） ----------
      case 'board': {
        const notes = [...(real?.boardNotes ?? [])].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.at - a.at);
        return (
          <PcShell title={title} onBack={onBack} right={`${notes.length} 张便签`}>
            {notes.length === 0 ? (
              <PcEmpty title="留言板还没有便签" hint="在你们俩的情侣空间里贴一张，TA 的手机里立刻能看到" />
            ) : (
              <div className="flex flex-col gap-2.5">
                {notes.map((n) => (
                  <div key={n.id} className={PC_CARD}>
                    <div className="flex items-center gap-2">
                      <PcFromTag from={n.from} charName={charName} />
                      {n.pinned ? (
                        <span className="shrink-0 rounded-full bg-[#FFF3DC] px-2 py-0.5 text-[10.5px] font-semibold text-[#B77900] dark:bg-[#3a3222] dark:text-[#ffd35c]">
                          置顶
                        </span>
                      ) : null}
                      <span className="ml-auto shrink-0 text-[11px] text-[#9a9aa2] dark:text-zinc-500">{pcWhen(n.at)}</span>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">
                      {n.text}
                    </p>
                  </div>
                ))}
                <p className="pt-1 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">留言板是你们俩的真实数据 · 两边写的内容都同步</p>
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 情侣轨迹（真实 trailFeed 时间线） ----------
      case 'track': {
        const feed = [...(real?.trailFeed ?? [])].sort((a, b) => b.at - a.at).slice(0, 30);
        return (
          <PcShell title={title} onBack={onBack} right={`${feed.length} 条动态`}>
            {feed.length === 0 ? (
              <PcEmpty title="还没有你们的轨迹动态" hint="情侣空间的轨迹会记下你们俩解锁手机、听歌、聊天的痕迹" />
            ) : (
              <div className="relative pl-1">
                <span aria-hidden="true" className="absolute bottom-2 left-[7px] top-2 w-[2px] rounded-full bg-[#e7e7ec] dark:bg-zinc-700" />
                <div className="flex flex-col gap-2.5">
                  {feed.map((r) => (
                    <div key={r.id} className="relative pl-6">
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-2 h-[14px] w-[14px] rounded-full bg-[#f2536a]/25 ring-[3px] ring-white dark:ring-zinc-900"
                      >
                        <span className="absolute inset-[3px] rounded-full bg-[#f2536a]" />
                      </span>
                      <div className={`${PC_CARD} p-3.5`}>
                        <div className="flex items-center gap-2">
                          <span className="shrink-0 rounded-full bg-[#FFE8DA] px-2 py-0.5 text-[10.5px] font-semibold text-[#FF6000] dark:bg-[#3a2a22] dark:text-[#ff9d6b]">
                            {PC_TRAIL_KINDS[r.kind] ?? '动态记录'}
                          </span>
                          <span className="ml-auto shrink-0 text-[11px] tabular-nums text-[#9a9aa2] dark:text-zinc-500">
                            {r.dateKey?.slice(5) ?? ''} {r.t}
                          </span>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">
                          {r.text}
                        </p>
                        {r.detail ? (
                          <p className="mt-1 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-[#8e8e96] dark:text-zinc-400">{r.detail}</p>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-2 pl-6 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">轨迹动态是你们俩的真实记录 · 按时间倒序</p>
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 甜蜜小问答（真实 quiz + quizTa） ----------
      case 'quiz': {
        const mine = real?.quiz ?? [];
        const tas = real?.quizTa ?? [];
        return (
          <PcShell title={title} onBack={onBack} right={`你们答过 ${mine.length + tas.length} 题`}>
            {mine.length + tas.length === 0 ? (
              <PcEmpty title="你们还没一起答过小问答" hint="在情侣空间里答一题，答案会同步到 TA 的手机" />
            ) : (
              <div className="flex flex-col gap-3">
                {tas.length > 0 ? (
                  <>
                    <p className="px-1 text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300">{charName} 答过的</p>
                    {tas.map((q, i) => (
                      <div key={`tq-${i}`} className={PC_CARD}>
                        <p className="text-[14.5px] font-semibold text-[#26262b] dark:text-zinc-100">{q.q}</p>
                        <p className="mt-1.5 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[#e0455c] dark:text-[#ff7a9c]">{q.a}</p>
                        <div className="mt-2 flex items-center gap-2">
                          {q.withMe ? (
                            <span className="rounded-full bg-[#FFE8F1] px-2 py-0.5 text-[10.5px] font-semibold text-[#e0455c] dark:bg-[#3a2a2c] dark:text-[#ff7a9c]">
                              和机主一起答的
                            </span>
                          ) : null}
                          <span className="ml-auto text-[11px] text-[#9a9aa2] dark:text-zinc-500">{pcWhen(q.at)}</span>
                        </div>
                      </div>
                    ))}
                  </>
                ) : null}
                {mine.length > 0 ? (
                  <>
                    <p className="px-1 pt-1 text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300">机主答过的</p>
                    {mine.map((q) => (
                      <div key={q.id} className={PC_CARD}>
                        <p className="text-[14.5px] font-semibold text-[#26262b] dark:text-zinc-100">{q.q}</p>
                        <p className="mt-1.5 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">{q.a}</p>
                        <span className="mt-2 block text-right text-[11px] text-[#9a9aa2] dark:text-zinc-500">{pcWhen(q.at)}</span>
                      </div>
                    ))}
                  </>
                ) : null}
                <p className="pt-1 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">小问答是你们俩的真实数据 · 两边的答案都在</p>
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 情书（真实 letters + aiLetters） ----------
      case 'letters': {
        const mine = [...(real?.letters ?? [])].sort((a, b) => b.at - a.at);
        const tas = [...(real?.aiLetters ?? [])].sort((a, b) => b.at - a.at);
        return (
          <PcShell title={title} onBack={onBack} right={`共 ${mine.length + tas.length} 封`}>
            {mine.length + tas.length === 0 ? (
              <PcEmpty title="还没有你们的情书" hint="在情侣空间写一封，或等 TA 的 AI 主动回信" />
            ) : (
              <div className="flex flex-col gap-3">
                {tas.length > 0 ? (
                  <>
                    <p className="px-1 text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300">{charName} 写给机主的</p>
                    {tas.map((l) => (
                      <div
                        key={l.id}
                        className="relative rounded-[20px] bg-[linear-gradient(180deg,#fdf6ec_0%,#f9eddc_100%)] p-4 shadow-[0_6px_16px_rgba(0,0,0,0.06)] ring-1 ring-[#e8d9c2] dark:bg-[linear-gradient(180deg,#2e271d_0%,#272017_100%)] dark:ring-white/10"
                      >
                        <p className="text-[11px] font-semibold tracking-[2px] text-[#b78a4e] dark:text-[#d9b47c]">亲爱的机主：</p>
                        <p className="mt-2 whitespace-pre-wrap break-words text-[14.5px] leading-[1.9] text-[#5b4a33] dark:text-[#e6d6b8]">{l.text}</p>
                        <p className="mt-3 text-right text-[12px] text-[#b78a4e] dark:text-[#d9b47c]">—— {charName} · {pcWhen(l.at)}</p>
                      </div>
                    ))}
                  </>
                ) : null}
                {mine.length > 0 ? (
                  <>
                    <p className="px-1 pt-1 text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300">机主写的</p>
                    {mine.map((l) => {
                      const locked = typeof l.openAfterDays === 'number' && l.openAfterDays > 0 && Date.now() < l.at + l.openAfterDays * 86_400_000;
                      return (
                        <div key={l.id} className={PC_CARD}>
                          {locked ? (
                            <p className="flex items-center gap-2 text-[13px] font-medium text-[#9a9aa2] dark:text-zinc-400">
                              <ClockIcon className="h-4 w-4" aria-hidden="true" />
                              时间胶囊情书 · 还没到开启的日子
                            </p>
                          ) : (
                            <>
                              <p className="whitespace-pre-wrap break-words text-[14.5px] leading-[1.9] text-[#4a4a52] dark:text-zinc-200">{l.text}</p>
                              <span className="mt-2 block text-right text-[11px] text-[#9a9aa2] dark:text-zinc-500">{pcWhen(l.at)}</span>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </>
                ) : null}
                <p className="pt-1 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">情书是你们俩的真实数据</p>
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 心情日记（真实 moods；机主令「心情日记就用我们真实的」） ----------
      case 'mood': {
        const moods = [...(real?.moods ?? [])].sort((a, b) => b.at - a.at).slice(0, 40);
        return (
          <PcShell title={title} onBack={onBack} right={`${moods.length} 篇`}>
            {moods.length === 0 ? (
              <PcEmpty title="还没有你们的心情日记" hint="在情侣空间写一篇日记，TA 的手机里同步可见" />
            ) : (
              <div className="flex flex-col gap-2.5">
                {moods.map((m) => {
                  const key = m.dateKey || pcWhen(m.at).split(' ')[0];
                  return (
                    <div key={m.id} className={PC_CARD}>
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#FFE8F1] text-[18px] leading-none"
                        >
                          {m.emoji}
                        </span>
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <PcFromTag from={m.from} charName={charName} />
                          <span className="truncate text-[11px] text-[#9a9aa2] dark:text-zinc-500">{key} · {pcWhen(m.at).split(' ')[1] ?? ''}</span>
                        </div>
                      </div>
                      {m.text ? (
                        <p className="mt-2 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">{m.text}</p>
                      ) : null}
                    </div>
                  );
                })}
                <p className="pt-1 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">心情日记是你们俩的真实数据（机主与 TA 写的都在）</p>
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 爱情塔罗（TA 单人抽 = 人设生成；双人占卜 = 真实记录） ----------
      case 'tarot': {
        return (
          <PcShell title={title} onBack={onBack} right={`${tarotCards.length + tarotReadings.length} 次占卜`}>
            {/* TA 一个人的抽牌（机主令：人设记忆上下文生成——单人抽的按 TA 人设虚构） */}
            {tarotCards.length > 0 ? (
              <>
                <p className="px-1 text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300">{charName} 一个人抽的牌 · 按人设生成</p>
                <div className="mt-2 flex flex-col gap-2.5">
                  {tarotCards.map((c, i) => (
                    <div key={`tc-${i}`} className={PC_CARD}>
                      <div className="flex items-center gap-2">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#FFFBE0] text-[#B77900] dark:bg-[#3a3222] dark:text-[#ffd35c]">
                          <Scale className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
                        </span>
                        <p className="min-w-0 flex-1 break-words text-[15px] font-semibold text-[#26262b] dark:text-zinc-100">{c.title}</p>
                        {c.when ? <span className="shrink-0 text-[11px] text-[#9a9aa2] dark:text-zinc-500">{c.when}</span> : null}
                      </div>
                      <p className="mt-2 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">{c.text}</p>
                    </div>
                  ))}
                </div>
              </>
            ) : null}

            {/* 你们一起的占卜记录（机主令：两个人就必须用真的——tarotReadings 真实落库） */}
            <p className={`px-1 text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300 ${tarotCards.length > 0 ? 'mt-4' : ''}`}>
              你们一起的占卜记录 · 真实数据
            </p>
            {tarotReadings.length === 0 ? (
              <div className="mt-2">
                <PcEmpty title="你们还没一起抽过塔罗" hint="在情侣空间的「爱情塔罗」里抽一牌阵，记录会同步到这" />
              </div>
            ) : (
              <div className="mt-2 flex flex-col gap-2.5">
                {tarotReadings.map((r) => (
                  <div key={r.id} className={PC_CARD}>
                    <div className="flex items-center gap-2">
                      <span className="shrink-0 rounded-full bg-[#FFFBE0] px-2 py-0.5 text-[10.5px] font-semibold text-[#B77900] dark:bg-[#3a3222] dark:text-[#ffd35c]">
                        {r.themeLabel || '爱情占卜'}
                      </span>
                      {r.spreadName ? (
                        <span className="shrink-0 rounded-full bg-black/[0.05] px-2 py-0.5 text-[10.5px] font-medium text-[#6e6e76] dark:bg-white/10 dark:text-zinc-300">
                          {r.spreadName}
                        </span>
                      ) : null}
                      <span className="ml-auto shrink-0 text-[11px] text-[#9a9aa2] dark:text-zinc-500">{pcWhen(r.at)}</span>
                    </div>
                    {r.question ? (
                      <p className="mt-2 text-[13px] font-medium text-[#8e8e96] dark:text-zinc-400">问：{r.question}</p>
                    ) : null}
                    {/* 牌位展开（spread 标签 + 牌名（正/逆位）+ 每张牌的解读） */}
                    <div className="mt-2 flex flex-col gap-1.5">
                      {(r.spread ?? []).map((pos, i) => {
                        const card = r.cards?.[i] ? TAROT_FULL_DECK.find((c) => c.id === r.cards?.[i]?.defId) : null;
                        const per = r.per?.[i] || '';
                        return (
                          <div key={i} className="rounded-2xl bg-black/[0.03] px-3 py-2 dark:bg-white/[0.06]">
                            <p className="text-[12px] font-semibold text-[#8e8e96] dark:text-zinc-400">{pos}</p>
                            <p className="mt-0.5 text-[14px] font-semibold text-[#26262b] dark:text-zinc-100">
                              {card ? `${card.name}${r.cards?.[i]?.reversed ? '（逆位）' : ''}` : '未知牌'}
                            </p>
                            {per ? (
                              <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[#4a4a52] dark:text-zinc-300">{per}</p>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                    {r.overall ? (
                      <p className="mt-2 whitespace-pre-wrap break-words rounded-2xl bg-[#FFF3DC]/70 px-3 py-2 text-[13.5px] leading-relaxed text-[#7a5a28] dark:bg-[#3a3222]/70 dark:text-[#ffd35c]">
                        {r.overall}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 100件小事（真实勾选进度 + 清单） ----------
      case 'hundred': {
        const done = real?.hundred ?? [];
        const items = real?.hundredItems ?? {};
        return (
          <PcShell title={title} onBack={onBack} right={`${done.length}/100`}>
            {done.length === 0 ? (
              <PcEmpty title="100 件小事还没打卡" hint="在情侣空间勾掉一件，进度就会同步过来" />
            ) : (
              <div className="flex flex-col gap-3">
                <div className={`${PC_CARD} flex items-center gap-4`}>
                  <div className="relative grid h-[62px] w-[62px] shrink-0 place-items-center rounded-full bg-[#FFE8F1] dark:bg-[#3a2a2c]">
                    <span className="text-[19px] font-bold text-[#e0455c] dark:text-[#ff7a9c]">{done.length}</span>
                    <span className="absolute bottom-1 text-[10px] text-[#b6b6bd] dark:text-zinc-500">/100</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold text-[#26262b] dark:text-zinc-100">你们一起完成了 {done.length} 件小事</p>
                    <p className="mt-1 text-[12px] text-[#9a9aa2] dark:text-zinc-500">每点亮一件都是真实的打卡记录</p>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/10">
                      <span className="block h-full rounded-full bg-[linear-gradient(90deg,#f2536a,#e0455c)]" style={{ width: `${Math.min(100, done.length)}%` }} />
                    </div>
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  {done.slice().sort((a, b) => a - b).map((idx) => {
                    const it = items[String(idx)];
                    const label = HUNDRED_LIST[idx] ?? `第 ${idx + 1} 件`;
                    return (
                      <div key={idx} className={`${PC_CARD} flex items-start gap-3 p-3.5`}>
                        <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#E8F7EE] text-[#00A860] dark:bg-[#22392c]">
                          <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-[14.5px] font-medium text-[#26262b] dark:text-zinc-100">{label}</span>
                          {it?.desc ? (
                            <span className="mt-1 block whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-[#8e8e96] dark:text-zinc-400">{it.desc}</span>
                          ) : null}
                          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {it?.byTa ? (
                              <span className="rounded-full bg-[#FFE8F1] px-1.5 py-px text-[10px] font-semibold text-[#e0455c] dark:bg-[#3a2a2c] dark:text-[#ff7a9c]">
                                {charName} 发起的
                              </span>
                            ) : null}
                            {it?.date ? <span className="text-[10.5px] text-[#b6b6bd] dark:text-zinc-500">{it.date}{it.place ? ` · ${it.place}` : ''}</span> : null}
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 恋爱协议（真实 pact + pacts 存档） ----------
      case 'pact': {
        const clauses = real?.pactClauses ?? [];
        const active = Boolean(real?.pactTitle && clauses.length > 0);
        const archives = real?.pacts ?? [];
        return (
          <PcShell title={title} onBack={onBack} right={active ? '已生效' : `${archives.length} 份存档`}>
            {active ? (
              <div
                className="relative overflow-hidden rounded-[22px] bg-[linear-gradient(180deg,#fffdf5_0%,#fdf6e3_100%)] p-5 shadow-[0_8px_20px_rgba(0,0,0,0.08)] ring-1 ring-[#e8d9b8] dark:bg-[linear-gradient(180deg,#2e2a1e_0%,#262216_100%)] dark:ring-white/10"
              >
                <p className="text-center text-[11px] font-semibold tracking-[3px] text-[#b78a4e] dark:text-[#d9b47c]">恋爱协议书</p>
                <p className="mt-1.5 text-center text-[19px] font-bold text-[#26262b] dark:text-zinc-100">{real?.pactTitle}</p>
                {real?.pactPreamble ? (
                  <p className="mt-3 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[#7a6a4e] dark:text-[#c9b28a]">{real.pactPreamble}</p>
                ) : null}
                <div className="mt-3 flex flex-col gap-2">
                  {clauses.map((c, i) => (
                    <p key={i} className="whitespace-pre-wrap break-words rounded-xl bg-black/[0.03] px-3 py-2 text-[13.5px] leading-relaxed text-[#4a4a52] dark:bg-white/[0.06] dark:text-zinc-200">
                      第{i + 1}条 · {c}
                    </p>
                  ))}
                </div>
                <div className="mt-4 flex items-end justify-between px-2">
                  <span className="text-[12px] text-[#7a6a4e] dark:text-[#c9b28a]">立约人：{real?.pactSignMe || ownerName}</span>
                  <span className="text-[12px] text-[#7a6a4e] dark:text-[#c9b28a]">立约人：{real?.pactSignTa || charName}</span>
                </div>
                {real?.pactAt ? (
                  <p className="mt-1 text-right text-[11px] text-[#b78a4e] dark:text-[#d9b47c]">{pcWhen(real.pactAt)} 生效</p>
                ) : null}
              </div>
            ) : archives.length === 0 ? (
              <PcEmpty title="你们还没签过恋爱协议" hint="在情侣空间立一份协议，双方签完同步到这" />
            ) : null}
            {archives.length > 0 ? (
              <div className="mt-3 flex flex-col gap-2">
                <p className="px-1 text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300">协议存档</p>
                {archives.map((p) => (
                  <div key={p.id} className={`${PC_CARD} p-3.5`}>
                    <div className="flex items-center gap-2">
                      <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[#26262b] dark:text-zinc-100">{p.title}</p>
                      <span className="shrink-0 text-[11px] text-[#9a9aa2] dark:text-zinc-500">{pcWhen(p.at)}</span>
                    </div>
                    <p className="mt-1 text-[12.5px] text-[#8e8e96] dark:text-zinc-400">{(p.clauses ?? []).length} 条约定 · 双方已签</p>
                  </div>
                ))}
              </div>
            ) : null}
          </PcShell>
        );
      }

      // ---------- 恋爱水平考试（真实 examResult + examHistory） ----------
      case 'exam': {
        const cur = real?.examResult;
        const history = [...(real?.examHistory ?? [])].sort((a, b) => b.at - a.at).slice(0, 10);
        return (
          <PcShell title={title} onBack={onBack} right={history.length > 0 ? `做过 ${history.length} 卷` : undefined}>
            {cur ? (
              <div className={`${PC_CARD} text-center`}>
                <p className="text-[13px] text-[#8e8e96] dark:text-zinc-400">{cur.title || '最近一次考试成绩'}</p>
                <p className="mt-1 text-[40px] font-black leading-none text-[#e0455c] dark:text-[#ff7a9c]">{cur.score}<span className="text-[16px] font-bold text-[#b6b6bd] dark:text-zinc-500">分</span></p>
                {cur.comment ? (
                  <p className="mt-2.5 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">{cur.comment}</p>
                ) : null}
                <p className="mt-2 text-[11px] text-[#9a9aa2] dark:text-zinc-500">{cur.byTa ? `${charName} 改的卷 · ` : ''}{pcWhen(cur.at)}</p>
              </div>
            ) : null}
            {history.length > 0 ? (
              <div className="mt-3 flex flex-col gap-2">
                <p className="px-1 text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300">做过的卷子</p>
                {history.map((h) => (
                  <div key={h.id} className={`${PC_CARD} flex items-center gap-3 p-3.5`}>
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#FFF3DC] text-[15px] font-bold text-[#B77900] dark:bg-[#3a3222] dark:text-[#ffd35c]">
                      {h.score}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-semibold text-[#26262b] dark:text-zinc-100">{h.title}</span>
                      {h.comment ? (
                        <span className="mt-0.5 block truncate text-[12px] text-[#8e8e96] dark:text-zinc-400">{h.comment}</span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-[11px] text-[#9a9aa2] dark:text-zinc-500">{pcWhen(h.at)}</span>
                  </div>
                ))}
              </div>
            ) : !cur ? (
              <PcEmpty title="你们还没考过恋爱水平考试" hint="在情侣空间出一张卷子互相答题，成绩会同步到这" />
            ) : null}
          </PcShell>
        );
      }

      // ---------- 星座缘分（真实 zodiac + zodiacReading） ----------
      case 'zodiac': {
        const z = real?.zodiac;
        const reading = real?.zodiacReading;
        return (
          <PcShell title={title} onBack={onBack} right={z ? `${z.me} × ${z.ta}` : undefined}>
            {!z ? (
              <PcEmpty title="还没选你们的星座" hint="在情侣空间的「星座缘分」里选好双方星座就能测" />
            ) : (
              <div className="flex flex-col gap-3">
                <div className={`${PC_CARD} text-center`}>
                  <p className="text-[17px] font-bold text-[#26262b] dark:text-zinc-100">{z.me} <span className="text-[#e0455c]">×</span> {z.ta}</p>
                  {reading ? (
                    <>
                      <p className="mt-2 text-[38px] font-black leading-none text-[#e0455c] dark:text-[#ff7a9c]">{reading.score}<span className="text-[15px] font-bold text-[#b6b6bd] dark:text-zinc-500">分</span></p>
                      <p className="mt-2.5 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">{reading.text}</p>
                    </>
                  ) : (
                    <p className="mt-2 text-[13px] text-[#8e8e96] dark:text-zinc-400">星座选好了，还没测过缘分</p>
                  )}
                </div>
                {reading ? (
                  <>
                    {[
                      { label: '心动闪光点', text: reading.glow },
                      { label: '相处建议', text: reading.advice },
                      { label: '要留意', text: reading.watch },
                    ].filter((s) => s.text).map((s) => (
                      <div key={s.label} className={PC_CARD}>
                        <p className="text-[12px] font-semibold text-[#9a9aa2] dark:text-zinc-400">{s.label}</p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">{s.text}</p>
                      </div>
                    ))}
                    <p className="text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">缘分解读按真实占星生成 · {pcWhen(reading.at)}</p>
                  </>
                ) : null}
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 恋爱编年史（真实 chronicle + chronicleMonths） ----------
      case 'chronicle': {
        const entries = [...(real?.chronicle ?? [])].sort((a, b) => b.at - a.at);
        const months = real?.chronicleMonths ?? [];
        return (
          <PcShell title={title} onBack={onBack} right={`${entries.length} 条`}>
            {entries.length === 0 && months.length === 0 ? (
              <PcEmpty title="编年史还没写下第一笔" hint="你们的重要时刻会按月记进编年史" />
            ) : (
              <div className="flex flex-col gap-2.5">
                {months.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 px-1">
                    {[...months].reverse().slice(0, 8).map((m) => (
                      <span key={m.ym} className="rounded-full bg-white/80 px-2.5 py-1 text-[11px] font-medium text-[#6e6e76] shadow-sm ring-1 ring-black/[0.04] dark:bg-zinc-800/80 dark:text-zinc-300 dark:ring-white/10">
                        {m.ym.slice(2)} · {m.status}
                      </span>
                    ))}
                  </div>
                ) : null}
                {entries.map((e) => (
                  <div key={e.id} className={`${PC_CARD} p-3.5`}>
                    <p className="whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">{e.text}</p>
                    <span className="mt-1.5 block text-right text-[11px] text-[#9a9aa2] dark:text-zinc-500">{pcWhen(e.at)}</span>
                  </div>
                ))}
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 三生石（真实 stoneEngraved） ----------
      case 'stone': {
        const engraved = real?.stoneEngraved === true;
        return (
          <PcShell title={title} onBack={onBack}>
            <div className={`${PC_CARD} flex flex-col items-center gap-3 py-8 text-center`}>
              <span className="grid h-[92px] w-[92px] place-items-center rounded-[26px] bg-[linear-gradient(160deg,#e8e4da_0%,#c9c2b2_100%)] shadow-inner dark:bg-[linear-gradient(160deg,#3a3830_0%,#2c2a24_100%)]">
                <Gem className="h-10 w-10 text-[#8a7f66] dark:text-[#c9b28a]" strokeWidth={1.5} aria-hidden="true" />
              </span>
              {engraved ? (
                <>
                  <p className="text-[17px] font-bold text-[#26262b] dark:text-zinc-100">{real?.meName || ownerName} <span className="text-[#e0455c]">×</span> {real?.taName || charName}</p>
                  <p className="text-[12.5px] text-[#8e8e96] dark:text-zinc-400">名字已经刻在三生石上了——真实记录，谁都抹不掉</p>
                </>
              ) : (
                <>
                  <p className="text-[15px] font-semibold text-[#26262b] dark:text-zinc-100">三生石还没刻名</p>
                  <p className="text-[12.5px] text-[#8e8e96] dark:text-zinc-400">在情侣空间把你们的名字刻上去，这里就会亮起来</p>
                </>
              )}
            </div>
          </PcShell>
        );
      }

      // ---------- 回复挑战（真实 replies + replyBest） ----------
      case 'reply': {
        const best = real?.replyBest ?? null;
        const list = [...(real?.replies ?? [])].sort((a, b) => b.at - a.at);
        return (
          <PcShell title={title} onBack={onBack} right={best != null ? `最佳 ${best} 关` : undefined}>
            {list.length === 0 && best == null ? (
              <PcEmpty title="还没玩过回复挑战" hint="在情侣空间闯一关，TA 想听你怎么回" />
            ) : (
              <div className="flex flex-col gap-2.5">
                {best != null ? (
                  <div className={`${PC_CARD} text-center`}>
                    <p className="text-[13px] text-[#8e8e96] dark:text-zinc-400">历史最佳</p>
                    <p className="mt-1 text-[34px] font-black leading-none text-[#e0455c] dark:text-[#ff7a9c]">
                      {best >= 12 ? '通关' : `${best} 关`}
                    </p>
                  </div>
                ) : null}
                {list.map((r) => (
                  <div key={r.id} className={PC_CARD}>
                    <p className="text-[13.5px] font-semibold text-[#26262b] dark:text-zinc-100">{r.prompt}</p>
                    <p className="mt-1.5 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[#4a4a52] dark:text-zinc-200">{r.reply}</p>
                    <span className="mt-2 block text-right text-[11px] text-[#9a9aa2] dark:text-zinc-500">{pcWhen(r.at)}</span>
                  </div>
                ))}
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 恋爱状态（真实 status + statusExam） ----------
      case 'status': {
        const status = real?.status || '';
        const examAt = real?.statusExam?.at;
        return (
          <PcShell title={title} onBack={onBack}>
            {status ? (
              <div className={`${PC_CARD} flex flex-col items-center gap-2 py-7 text-center`}>
                <Sparkles className="h-8 w-8 text-[#f2536a]" strokeWidth={1.6} aria-hidden="true" />
                <p className="px-4 text-[18px] font-bold leading-relaxed text-[#26262b] dark:text-zinc-100">{status}</p>
                <p className="text-[11.5px] text-[#9a9aa2] dark:text-zinc-500">
                  你们俩选定的恋爱状态{examAt ? ` · ${pcWhen(examAt)}双方确认过` : ''}
                </p>
              </div>
            ) : (
              <PcEmpty title="还没选定你们的恋爱状态" hint="在情侣空间互相确认一句状态，两边同步" />
            )}
          </PcShell>
        );
      }

      // ---------- 情侣印象（真实 impressionsMe/Ta 标签） ----------
      case 'impress': {
        const mine = real?.impressionsTa ?? [];
        const tas = real?.impressionsMe ?? [];
        const Chip = ({ text, tone }: { text: string; tone: 'pink' | 'gray' }) => (
          <span
            className={`rounded-full px-3 py-1.5 text-[13px] font-medium shadow-sm ring-1 ${
              tone === 'pink'
                ? 'bg-[#FFE8F1] text-[#e0455c] ring-[#f2c1c1] dark:bg-[#3a2a2c] dark:text-[#ff7a9c] dark:ring-[#5c3535]'
                : 'bg-white/80 text-[#4a4a52] ring-black/[0.05] dark:bg-zinc-800/80 dark:text-zinc-200 dark:ring-white/10'
            }`}
          >
            {text}
          </span>
        );
        return (
          <PcShell title={title} onBack={onBack} right={`${mine.length + tas.length} 个标签`}>
            {mine.length + tas.length === 0 ? (
              <PcEmpty title="还没互相贴过印象标签" hint="在情侣空间给对方贴一个标签" />
            ) : (
              <div className="flex flex-col gap-3">
                {tas.length > 0 ? (
                  <div className={PC_CARD}>
                    <p className="text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300">{charName} 眼中的机主</p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {tas.map((t, i) => <Chip key={`tm-${i}`} text={t} tone="pink" />)}
                    </div>
                  </div>
                ) : null}
                {mine.length > 0 ? (
                  <div className={PC_CARD}>
                    <p className="text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300">机主眼中的 {charName}</p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {mine.map((t, i) => <Chip key={`fm-${i}`} text={t} tone="gray" />)}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </PcShell>
        );
      }

      // ---------- 每天想你（真实 missYou/taMissYou + 帮 TA 按钮在这里也能按） ----------
      case 'missyou': {
        return (
          <PcShell title={title} onBack={onBack} right={`累计 ${myMissTotal + taMissTotal} 次`}>
            <div className="flex flex-col gap-3">
              <div className={`${PC_CARD} flex items-center gap-3.5`}>
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#FFE8F1] dark:bg-[#3a2a2c]">
                  <Heart className="h-5 w-5 text-[#e0455c] dark:text-[#ff7a9c]" fill="currentColor" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-[#26262b] dark:text-zinc-100">机主累计想 {charName}</span>
                  <span className="mt-0.5 block text-[12px] text-[#9a9aa2] dark:text-zinc-500">
                    {myMissTotal} 次{myTodayMiss > 0 ? ` · 今天已经想了 ${myTodayMiss} 次` : ' · 今天还没打卡'}
                  </span>
                </span>
              </div>
              <div className={`${PC_CARD} flex items-center gap-3.5`}>
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#FFF3DC] dark:bg-[#3a3222]">
                  <Heart className="h-5 w-5 text-[#B77900] dark:text-[#ffd35c]" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-[#26262b] dark:text-zinc-100">{charName} 累计想机主</span>
                  <span className="mt-0.5 block text-[12px] text-[#9a9aa2] dark:text-zinc-500">
                    {taMissTotal} 次{taTodayMiss > 0 ? ` · 今天想了 ${taTodayMiss} 次` : ' · 今天还没打卡'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={tapTaMissYou}
                  aria-label={`帮 ${charName} 按每天想你`}
                  className="shrink-0 rounded-full bg-[linear-gradient(135deg,#f2536a,#e0455c)] px-4 py-2 text-[13px] font-semibold text-white shadow-[0_4px_14px_rgba(224,69,92,0.35)] transition active:scale-95"
                >
                  帮 TA 按
                </button>
              </div>
              <p className="px-1 text-[12px] leading-relaxed text-[#9a9aa2] dark:text-zinc-500">
                「每天想你」是你们俩的真实数据——在这里帮 {charName} 按下的每一次，机主自己的情侣空间里立刻同步可见。
              </p>
            </div>
          </PcShell>
        );
      }

      // ---------- 恋爱资料（真实 meName/taName/coupleNo/anniversary） ----------
      case 'profile': {
        const rows: { label: string; value: string }[] = [
          { label: '机主昵称', value: real?.meName || ownerName },
          { label: `${charName} 的昵称`, value: real?.taName || charName },
          { label: '情侣号', value: real?.coupleNo || '还没生成' },
          { label: '纪念日', value: real?.anniversary || '还没设置' },
          { label: '在一起', value: days != null ? `${days} 天` : '—' },
          { label: '签名', value: real?.signature || '还没写你们的签名' },
        ];
        return (
          <PcShell title={title} onBack={onBack}>
            <div className={`${PC_CARD} overflow-hidden p-0`}>
              {rows.map((r, i) => (
                <div
                  key={r.label}
                  className={`flex items-center gap-3 px-4 py-3 ${i > 0 ? 'border-t border-black/[0.05] dark:border-white/10' : ''}`}
                >
                  <span className="w-[92px] shrink-0 text-[13px] text-[#8e8e96] dark:text-zinc-400">{r.label}</span>
                  <span className="min-w-0 flex-1 truncate text-right text-[14.5px] font-medium text-[#26262b] dark:text-zinc-100">{r.value}</span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">恋爱资料是你们俩的真实数据 · 在情侣空间里改这里同步</p>
          </PcShell>
        );
      }

      // ---------- 纪念日（真实 anniversary + annivExtra） ----------
      case 'anniv': {
        const extras = real?.annivExtra ?? [];
        return (
          <PcShell title={title} onBack={onBack} right={days != null ? `${days} 天` : undefined}>
            <div className={`${PC_CARD} flex flex-col items-center gap-2 py-7 text-center`}>
              <CalendarDays className="h-8 w-8 text-[#f2536a]" strokeWidth={1.6} aria-hidden="true" />
              <p className="text-[19px] font-bold text-[#26262b] dark:text-zinc-100">
                {real?.anniversary ? `你们在一起 ${days} 天` : '还没设置纪念日'}
              </p>
              <p className="text-[12.5px] text-[#8e8e96] dark:text-zinc-400">
                {real?.anniversary ? `从 ${real.anniversary} 那天算起` : '在情侣空间点首页的气泡就能设置'}
              </p>
            </div>
            {extras.length > 0 ? (
              <div className="mt-3 flex flex-col gap-2">
                <p className="px-1 text-[13px] font-semibold text-[#6e6e76] dark:text-zinc-300">更多纪念</p>
                {extras.map((e) => (
                  <div key={e.key} className={`${PC_CARD} flex items-center gap-3 p-3.5`}>
                    <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium text-[#26262b] dark:text-zinc-100">{e.label}</span>
                    <span className="shrink-0 text-[13px] tabular-nums text-[#8e8e96] dark:text-zinc-400">{e.date}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </PcShell>
        );
      }

      // ---------- 小礼堂（真实 married） ----------
      case 'chapel': {
        return (
          <PcShell title={title} onBack={onBack}>
            <div className={`${PC_CARD} flex flex-col items-center gap-3 py-8 text-center`}>
              <Landmark className="h-9 w-9 text-[#f2536a]" strokeWidth={1.5} aria-hidden="true" />
              {real?.married ? (
                <>
                  <p className="text-[18px] font-bold text-[#26262b] dark:text-zinc-100">你们在小礼堂完婚了</p>
                  <p className="text-[12.5px] text-[#8e8e96] dark:text-zinc-400">{real.marriedAt ? pcWhen(real.marriedAt) : ''} · 永远的真实记录</p>
                </>
              ) : (
                <>
                  <p className="text-[16px] font-bold text-[#26262b] dark:text-zinc-100">小礼堂的门还关着</p>
                  <p className="text-[12.5px] text-[#8e8e96] dark:text-zinc-400">等你们觉得时候到了，再来这里办一场</p>
                </>
              )}
            </div>
          </PcShell>
        );
      }

      default:
        return null;
    }
  };

  // ---------------- 真实相册内页 ----------------
  const renderRealAlbum = () => {
    if (realAlbumOpen == null) return null;
    const a = realAlbums[realAlbumOpen];
    if (!a) return null;
    return (
      <PcShell title={a.name} onBack={() => setRealAlbumOpen(null)} right={`${a.items.length} 张`}>
        {a.items.length === 0 ? (
          <PcEmpty title="这本相册还是空的" />
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {a.items.map((p, i) => (
              <button
                key={i}
                type="button"
                aria-label={`查看照片 ${i + 1}`}
                onClick={() => (p.kind === 'img' ? setPhotoView({ kind: 'real', src: p.src }) : undefined)}
                className="relative aspect-square overflow-hidden rounded-2xl bg-white ring-1 ring-black/[0.05] transition active:opacity-80 dark:bg-white/[0.06] dark:ring-white/10"
              >
                {p.kind === 'img' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.src} alt="" className="h-full w-full select-none object-cover" draggable={false} loading="lazy" />
                ) : (
                  <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center">
                    <span className="line-clamp-2 text-[13px] font-semibold text-[#4a4a52] dark:text-zinc-200">{p.desc || '字卡照片'}</span>
                    <span className="line-clamp-3 text-[11px] leading-snug text-[#9a9aa2] dark:text-zinc-400">{p.text}</span>
                    {p.byTa ? <PcFromTag from="ta" charName={charName} /> : null}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        <p className="mt-3 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">情侣相册是你们俩的真实数据 · 与机主情侣空间同步</p>
      </PcShell>
    );
  };

  // ---------------- 兜底生成相册内页（真实相册为空时回落 pack.album） ----------------
  const renderGenAlbum = () => {
    if (!genAlbumOpen) return null;
    return (
      <PcShell title={genAlbumOpen.name} onBack={() => setGenAlbumOpen(null)} right={`${genAlbumOpen.idxs.length} 张`}>
        <div className="grid grid-cols-3 gap-[2px]">
          {genAlbumOpen.idxs.map((i) => {
            const p = album[i];
            const src = photoImgs[i];
            const ok = typeof src === 'string' && src !== '__failed__';
            return (
              <button
                key={i}
                type="button"
                aria-label={p?.title ?? '照片'}
                onClick={() => setPhotoView({ kind: 'gen', idx: i })}
                className="relative block aspect-square w-full overflow-hidden bg-white ring-1 ring-black/[0.05] transition-opacity active:opacity-80 dark:bg-white/[0.06] dark:ring-white/10"
              >
                {ok ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={src} alt={p?.title ?? ''} loading="lazy" draggable={false} className="h-full w-full select-none object-cover" />
                ) : (
                  <span className="flex h-full w-full flex-col items-center justify-center gap-1 px-1.5 text-center">
                    <span className="line-clamp-2 text-[11px] font-medium leading-tight text-[#4a4a52] dark:text-zinc-200">{p?.title}</span>
                    <span className="line-clamp-3 text-[10px] leading-tight text-[#9a9aa2] dark:text-zinc-400">
                      {src === '__failed__' ? '这张没生成出来' : p?.desc}
                    </span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">照片由 AI 按 TA 人设生成 · 在 TA 的相册 App 里还能生成真实照片</p>
      </PcShell>
    );
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[linear-gradient(180deg,#ffffff_0%,#f6f6f8_55%,#ececee_100%)] pt-[54px] text-[#2c2c30] dark:bg-[linear-gradient(180deg,#141417_0%,#111114_55%,#0d0d10_100%)] dark:text-zinc-100">
      {/* 背景：TA 的壁纸当合影底 + 白纱 + 装饰大圆 */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0">
        {wallSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={wallSrc} alt="" className="h-full w-full object-cover" draggable={false} />
        ) : null}
        <div className="absolute inset-0 bg-white/55 dark:bg-zinc-800/75" />
        <span className="absolute -left-24 -top-24 h-72 w-72 rounded-full bg-white/70 dark:bg-white/10" />
        <span className="absolute -right-16 top-40 h-56 w-56 rounded-full bg-white/50 dark:bg-white/10" />
        <span className="absolute -left-10 bottom-40 h-44 w-44 rounded-full bg-white/40 dark:bg-white/10" />
        <span className="absolute inset-x-0 top-[80px] h-[420px] bg-[radial-gradient(70%_55%_at_50%_35%,rgba(242,83,106,0.20),transparent)]" />
      </div>

      {sub ? renderSub() : realAlbumOpen != null ? renderRealAlbum() : genAlbumOpen ? renderGenAlbum() : (
        <>
          {/* ---------- 滚动内容区（四 tab） ---------- */}
          <div className="relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {tab === 'home' ? (
              <>
                {/* 标题行 */}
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

                {/* 双头像 + 虚线连接 + 纪念日气泡（真实天数；点开纪念日页） */}
                <div className="relative mt-3 flex items-start justify-between px-4">
                  {avatarCol('me')}
                  <div className="relative flex-1 px-1.5 pt-1">
                    <svg viewBox="0 0 200 40" className="absolute left-1 right-1 top-[22px] h-9 w-[calc(100%-8px)]" aria-hidden="true">
                      <path
                        d="M6 14 C 60 -6, 80 40, 100 20 S 150 6, 194 26"
                        fill="none"
                        stroke="#9a9aa5"
                        strokeWidth="3"
                        strokeDasharray="6 6"
                        strokeLinecap="round"
                        className="dark:opacity-40"
                      />
                    </svg>
                    <button
                      type="button"
                      onClick={() => setSub('anniv')}
                      aria-label="纪念日"
                      className="relative mx-auto flex min-h-[54px] w-[164px] items-center justify-center rounded-full border-2 border-white bg-white/90 px-3 py-2 text-center shadow-[0_6px_16px_rgba(0,0,0,0.09)] backdrop-blur-sm transition-transform active:scale-[0.97] dark:border-white/25 dark:bg-zinc-800/92"
                    >
                      <span className="text-[12.5px] font-semibold leading-snug text-[#4a4a52] dark:text-zinc-200">
                        {days != null ? (
                          <>已相恋<br />{days} 天</>
                        ) : (
                          <>点击设置你们<br />相恋的纪念日</>
                        )}
                      </span>
                    </button>
                  </div>
                  {avatarCol('ta')}
                </div>

                {/* 每天想你大圆（TA 的打卡——机主令「他的每天想你我可以帮他按」：真写 taMissYouByDay）
                    v4.9.84 美化：副文字加黑色投影保证浅壁纸上可读；圆区收紧减少中部空白 */}
                <div className="relative mt-3 flex h-[212px] w-full items-start justify-center">
                  <button
                    type="button"
                    onClick={tapTaMissYou}
                    aria-label={taTodayMiss > 0 ? `帮 ${charName} 再按一次每天想你` : `帮 ${charName} 按每天想你`}
                    className="relative top-[26px] flex h-[150px] w-[150px] items-center justify-center rounded-full border border-white/70 bg-white/25 shadow-[0_16px_40px_rgba(70,70,80,0.32)] backdrop-blur-2xl backdrop-saturate-150 transition-transform active:scale-[0.97]"
                  >
                    <span aria-hidden="true" className="absolute -inset-2.5 rounded-full bg-white/30" />
                    <span className="relative block px-3 text-center">
                      <span className="block text-[20px] font-bold tracking-wide text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.28)]">每天想你</span>
                      <span className="mt-1 block text-[11px] font-medium leading-snug text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)]">
                        {taTodayMiss > 0 ? `TA 今天已想你 ${taTodayMiss} 次 · 再帮 TA 按一次` : '帮 TA 按一下'}
                      </span>
                    </span>
                  </button>
                </div>
                {real?.missSince || taMissTotal > 0 || myMissTotal > 0 ? (
                  <p className="-mt-8 pb-1 text-center text-[11.5px] text-[#8e8e96] dark:text-zinc-400">
                    机主累计想 {charName} {myMissTotal} 次 · {charName} 累计想机主 {taMissTotal} 次
                  </p>
                ) : null}
              </>
            ) : null}

            {tab === 'discover' ? (
              /* ---------- 发现页（机主同款：两张大卡 + 3×4 宫格——全部真实板块） ---------- */
              <div className="pb-5">
                <div className="px-5 pt-3">
                  <h1 className="text-[24px] font-bold leading-tight tracking-tight">发现</h1>
                  <p className="mt-0.5 text-[13px] text-[#8e8e96] dark:text-zinc-400">一起玩吧 · 都是你们俩的真实记录</p>
                </div>

                {/* 两张大卡（情侣轨迹 → 真实轨迹页；情侣小家 → 提示从机主手机进） */}
                <div className="mt-3.5 grid grid-cols-2 gap-2.5 px-3">
                  {COUPLE_DISCOVER_BIG.map((c) => {
                    const Icon = c.icon;
                    return (
                      <button
                        key={c.label}
                        type="button"
                        onClick={() =>
                          c.open ? setSub(c.open) : showToast('情侣小家要从机主自己的手机进')
                        }
                        aria-label={c.label}
                        className="overflow-hidden rounded-2xl bg-white/80 shadow-[0_8px_22px_rgba(0,0,0,0.08)] ring-1 ring-black/[0.04] backdrop-blur-xl transition-transform active:scale-[0.98] dark:bg-zinc-800/85 dark:ring-white/10"
                      >
                        <span className={`relative grid h-[118px] w-full place-items-center ${c.cover}`}>
                          <Icon className="h-12 w-12" strokeWidth={1.6} aria-hidden="true" />
                          <span className="absolute bottom-1.5 left-2.5 rounded-full bg-black/25 px-2 py-0.5 text-[10px] text-white backdrop-blur-sm">
                            {c.sub}
                          </span>
                        </span>
                        <span className="flex h-[44px] items-center justify-center bg-white/80 text-[15px] font-semibold text-[#26262b] ring-1 ring-black/[0.04] backdrop-blur-xl dark:bg-zinc-800/85 dark:text-zinc-100 dark:ring-white/10">
                          {c.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* 情感升温小技巧 3×4 宫格（全部打开真实子页；情侣酒店给提示） */}
                <h2 className="px-4 pb-2.5 pt-5 text-[16px] font-bold">情感升温小技巧</h2>
                <div className="grid grid-cols-3 gap-x-2.5 gap-y-2.5 px-3 pb-3">
                  {COUPLE_DISCOVER_GRID.map((it, i) => {
                    const Icon = it.icon;
                    return (
                      <button
                        key={it.label}
                        type="button"
                        onClick={() =>
                          it.sub ? setSub(it.sub) : showToast('情侣酒店要从机主自己的美团进')
                        }
                        aria-label={it.label}
                        className="flex h-[86px] flex-col items-center justify-center gap-2 rounded-2xl transition-transform active:scale-[0.96]"
                        style={{ background: ['#f7f7f9', '#f1f1f4', '#ebebee'][i % 3] }}
                      >
                        <span className="text-[#5a5a63] dark:text-zinc-300">
                          <Icon className="h-7 w-7" strokeWidth={1.9} aria-hidden="true" />
                        </span>
                        <span className="px-1 text-center text-[12px] font-medium leading-tight text-[#3c3c42] dark:text-zinc-200">{it.label}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">
                  每个小工具都是你们俩的真实数据 · 机主手机里操作这边同步
                </p>
              </div>
            ) : null}

            {tab === 'album' ? (
              /* ---------- 相册页（真实相册优先；没有真实相册回落 AI 生成的 pack.album） ---------- */
              <div className="pb-24">
                <div className="px-5 pt-3">
                  <h1 className="text-[24px] font-bold leading-tight tracking-tight">相册</h1>
                  <p className="mt-0.5 text-[13px] text-[#8e8e96] dark:text-zinc-400">
                    {hasRealAlbums ? `${charName} 和机主的真实情侣相册` : `${charName} 的情侣相册`}
                  </p>
                </div>

                {hasRealAlbums ? (
                  <div className="mt-3 grid grid-cols-2 gap-2.5 px-3">
                    {realAlbums.map((a, i) => (
                      <button
                        key={`${a.name}-${i}`}
                        type="button"
                        onClick={() => setRealAlbumOpen(i)}
                        aria-label={`打开${a.name}`}
                        className="relative overflow-hidden rounded-2xl p-3.5 text-left shadow-[0_6px_16px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.04] transition-transform active:scale-[0.98] dark:ring-white/10"
                        style={{ background: COUPLE_ALBUM_TINTS[i % COUPLE_ALBUM_TINTS.length] }}
                      >
                        <div className="text-[16px] font-bold text-[#3a3a40] dark:text-zinc-200">{a.name}</div>
                        <div className="mt-0.5 text-[11px] leading-snug text-[#9a9aa2] dark:text-zinc-400">你们俩的真实照片</div>
                        <div className="mt-2 flex items-center gap-2">
                          <span className="rounded-full bg-white/75 px-3 py-1 text-[11.5px] font-medium text-[#4a4a52] shadow-sm backdrop-blur-xl dark:bg-zinc-800/80 dark:text-zinc-200">
                            {a.items.length} 张
                          </span>
                        </div>
                        <span aria-hidden="true" className="pointer-events-none absolute -bottom-1.5 -right-1 text-[#d9d9de] dark:text-zinc-600">
                          <BookHeart className="h-12 w-12" strokeWidth={1.5} />
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <>
                    <div className="mt-3 grid grid-cols-2 gap-2.5 px-3">
                      {genAlbumGroups.map((g, i) => {
                        const Icon = g.icon;
                        return (
                          <button
                            key={g.name}
                            type="button"
                            onClick={() => setGenAlbumOpen({ name: g.name, idxs: g.idxs })}
                            aria-label={`打开${g.name}`}
                            className="relative overflow-hidden rounded-2xl p-3.5 text-left shadow-[0_6px_16px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.04] transition-transform active:scale-[0.98] dark:ring-white/10"
                            style={{ background: COUPLE_ALBUM_TINTS[i % COUPLE_ALBUM_TINTS.length] }}
                          >
                            <div className="text-[16px] font-bold text-[#3a3a40] dark:text-zinc-200">{g.name}</div>
                            <div className="mt-0.5 text-[11px] leading-snug text-[#9a9aa2] dark:text-zinc-400">点开看看 TA 藏的照片</div>
                            <div className="mt-2 flex items-center gap-2">
                              <span className="rounded-full bg-white/75 px-3 py-1 text-[11.5px] font-medium text-[#4a4a52] shadow-sm backdrop-blur-xl dark:bg-zinc-800/80 dark:text-zinc-200">
                                {g.idxs.length} 张
                              </span>
                            </div>
                            <span aria-hidden="true" className="pointer-events-none absolute -bottom-1.5 -right-1 text-[#d9d9de] dark:text-zinc-600">
                              <Icon className="h-12 w-12" strokeWidth={1.5} />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-4 px-4 text-center text-[11px] leading-relaxed text-[#9a9aa2] dark:text-zinc-500">
                      还没有你们俩的真实相册——机主在情侣空间建了相册、传了照片，这边立刻同步
                    </p>
                  </>
                )}
              </div>
            ) : null}

            {tab === 'us' ? (
              /* ---------- 我们页（机主同款：蕾丝恋爱日记卡 + 功能列表——全部真实子页） ---------- */
              <div className="h-full pb-6">
                <div className="px-3 pt-3">
                  {/* 恋爱日记卡：方格纸底纹 + 蕾丝拱边 + 双头像 + 进度条 + 天数 */}
                  <div className="relative overflow-hidden rounded-2xl bg-white/80 pb-4 shadow-[0_8px_22px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04] backdrop-blur-xl dark:bg-zinc-800/85 dark:ring-white/10">
                    <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[linear-gradient(#00000007_1px,transparent_1px),linear-gradient(90deg,#00000007_1px,transparent_1px)] bg-[size:14px_14px]" />
                    {/* 顶部蕾丝拱边 */}
                    <div aria-hidden="true" className="relative mx-2 mt-1.5">
                      <svg viewBox="0 0 336 12" preserveAspectRatio="none" className="block h-3 w-full">
                        <path
                          d={Array.from({ length: 14 }, (_, i) => `M${i * 24} 11 Q${i * 24 + 12} -2 ${(i + 1) * 24} 11`).join(' ')}
                          fill="none"
                          stroke="#d9d9de"
                          strokeWidth="2"
                        />
                      </svg>
                      <span className="absolute left-1/2 top-0 -translate-x-1/2 text-[13px] text-[#b9b9c1] dark:text-zinc-500">♡</span>
                    </div>

                    <div className="relative -mt-0.5 text-center text-[13px] font-bold tracking-[2px] text-[#4a4a52] dark:text-zinc-200">
                      我们の恋爱日记
                    </div>

                    {/* 双头像 + 爱心 + 进度条 */}
                    <div className="relative mt-4 flex items-start justify-between px-5">
                      <span aria-hidden="true" className="mt-14 text-[13px] text-[#d9d9de] dark:text-zinc-600">♡</span>
                      <div className="h-[62px] w-[62px] shrink-0 overflow-hidden rounded-full bg-[#ececef] shadow-sm dark:bg-zinc-800">
                        {ctx.ownerAvatar ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={ctx.ownerAvatar} alt={ownerName} className="h-full w-full object-cover" draggable={false} />
                        ) : (
                          <DefaultAvatar size={62} />
                        )}
                      </div>
                      <div className="flex flex-col items-center gap-1 pt-1.5">
                        <Heart className="h-9 w-9 text-[#d6d6dc] dark:text-zinc-600" fill="#e2e2e7" strokeWidth={1.1} aria-hidden="true" />
                        <span className="text-[11px] text-[#8e8e96] dark:text-zinc-400">恋爱进度条</span>
                        <div className="h-1.5 w-[80px] overflow-hidden rounded-full bg-[#ececef] dark:bg-zinc-900/80">
                          <div className="h-full rounded-full bg-[linear-gradient(90deg,#f2536a,#e0455c)]" style={{ width: `${Math.min(100, (((days ?? 0) % 365) / 3.65) + 20)}%` }} />
                        </div>
                      </div>
                      <div className="h-[62px] w-[62px] shrink-0 overflow-hidden rounded-full bg-[#ececef] shadow-sm dark:bg-zinc-800">
                        {taAvatar ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={taAvatar} alt={charName} className="h-full w-full object-cover" draggable={false} />
                        ) : (
                          <DefaultAvatar size={62} />
                        )}
                      </div>
                      <span aria-hidden="true" className="mt-14 text-[13px] text-[#d9d9de] dark:text-zinc-600">♡</span>
                    </div>
                    <div className="relative mt-2.5 text-center text-[21px] font-bold text-[#2c2c30] dark:text-zinc-100">
                      {days != null ? `在一起 ${days} 天` : '还没有纪念日'}
                    </div>
                  </div>

                  {/* 功能列表（全部打开真实子页；客服/设置给提示） */}
                  <div className="mt-3 overflow-hidden rounded-2xl bg-white/95 shadow-[0_8px_22px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.04] backdrop-blur-sm dark:bg-zinc-800/95 dark:ring-white/10">
                    {([
                      { label: '恋爱资料', icon: IdCard, sub: 'profile' as PcSub, right: real?.coupleNo || undefined },
                      { label: '纪念日', icon: CalendarDays, sub: 'anniv' as PcSub, right: days != null ? `${days} 天` : undefined },
                      { label: '每天想你', icon: Heart, sub: 'missyou' as PcSub, right: `${myMissTotal + taMissTotal} 次` },
                      { label: '甜蜜小问答', icon: MessageCircleHeart, sub: 'quiz' as PcSub },
                      { label: '小礼堂', icon: Landmark, sub: 'chapel' as PcSub, right: real?.married ? '已完婚' : undefined },
                      { label: '联系客服', icon: Headphones, sub: null, right: undefined },
                      { label: '设置', icon: SettingsIcon, sub: null, right: undefined },
                    ] as { label: string; icon: LucideIcon; sub: PcSub | null; right?: string }[]).map((r, i, arr) => {
                      const Icon = r.icon;
                      return (
                        <button
                          key={r.label}
                          type="button"
                          onClick={() => {
                            if (r.sub) setSub(r.sub);
                            else showToast(r.label === '设置' ? 'TA 的情侣空间设置就不动啦' : '客服只服务机主本人哦');
                          }}
                          className={`flex h-[52px] w-full items-center gap-3.5 px-4 text-left transition-colors active:bg-[#f6f6f8] dark:active:bg-zinc-900/70 ${i > 0 ? 'border-t border-black/[0.04] dark:border-white/10' : ''} ${i === arr.length - 1 ? 'rounded-b-2xl' : ''}`}
                        >
                          <span className="text-[#5a5a63] dark:text-zinc-300">
                            <Icon className="h-[19px] w-[19px]" strokeWidth={1.8} aria-hidden="true" />
                          </span>
                          <span className="flex-1 text-[15px] font-medium text-[#2c2c30] dark:text-zinc-100">{r.label}</span>
                          {r.right ? (
                            <span className="max-w-[150px] truncate text-[12px] text-[#b6b6bd] dark:text-zinc-500">{r.right}</span>
                          ) : null}
                          <ChevronRight className="h-4 w-4 text-[#c6c6cd] dark:text-zinc-500" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-3 text-center text-[11px] text-[#9a9aa2] dark:text-zinc-500">
                    情侣空间的数据是你们俩的真实记录 · 与机主手机实时同步
                  </p>
                </div>
              </div>
            ) : null}
          </div>

          {/* 底部固定四功能卡（仅首页；留言板/轨迹/问答/情书——全部真实子页） */}
          {tab === 'home' ? (
            <div className="relative z-10 grid shrink-0 grid-cols-4 gap-2 px-3 pb-3 pt-2">
              {([
                { label: '留言板', icon: Pin, sub: 'board' as PcSub },
                { label: '情侣轨迹', icon: Compass, sub: 'track' as PcSub },
                { label: '甜蜜\n小问答', icon: MessageCircleHeart, sub: 'quiz' as PcSub },
                { label: '情书', icon: BookHeart, sub: 'letters' as PcSub },
              ]).map((c) => {
                const Icon = c.icon;
                return (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => setSub(c.sub)}
                    aria-label={c.label.replace('\n', '')}
                    className="flex h-[86px] flex-col items-center justify-center gap-1.5 rounded-2xl bg-white/75 text-[#26262b] shadow-[0_6px_16px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.05] backdrop-blur-xl transition-transform active:scale-[0.96] dark:bg-zinc-800/80 dark:text-zinc-100 dark:ring-white/10"
                  >
                    <Icon className="h-6 w-6" strokeWidth={1.9} aria-hidden="true" />
                    <span className="whitespace-pre-line text-center text-[11px] font-medium leading-tight">{c.label}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* 底部 Tab 栏（四 tab 全部真切换） */}
          <nav
            aria-label="TA 的情侣空间导航"
            className="relative z-20 shrink-0 px-4 pb-[max(10px,env(safe-area-inset-bottom))] pt-2"
          >
            <div className="grid grid-cols-4 rounded-[26px] border border-white/60 bg-white/80 py-[6px] shadow-[0_10px_36px_rgba(0,0,0,0.16)] backdrop-blur-2xl backdrop-saturate-150 dark:border-white/10 dark:bg-zinc-800/85">
              {COUPLE_TABS.map((t) => {
                const active = tab === t.key;
                const Icon = t.icon;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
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

      {/* 全屏照片查看器（真实照片 / 兜底生成照片共用） */}
      {photoView ? (
        <div className="absolute inset-0 z-50 flex flex-col bg-black" role="dialog" aria-label="照片查看器">
          <div className="absolute inset-0 touch-none select-none">
            {photoView.kind === 'real' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photoView.src} alt="" draggable={false} className="h-full w-full object-contain" />
            ) : (() => {
              const p = album[photoView.idx];
              const src = photoImgs[photoView.idx];
              if (typeof src === 'string' && src !== '__failed__') {
                return (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={src} alt={p?.title ?? ''} draggable={false} className="h-full w-full object-contain" />
                );
              }
              return (
                <div className="flex h-full w-full items-center justify-center bg-black px-6">
                  <div className="w-full max-w-[300px] rounded-[20px] bg-white px-5 py-6 text-center shadow-2xl dark:bg-[#2C2C2E]">
                    <p className="text-[17px] font-semibold leading-snug text-[#1c1c1e] dark:text-zinc-100">{p?.title}</p>
                    <p className="mt-2 text-[14px] leading-relaxed text-[#8e8e93] dark:text-zinc-300">{p?.desc}</p>
                  </div>
                </div>
              );
            })()}
          </div>
          {/* 顶栏（状态栏垫 + 关闭） */}
          <div className="absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/70 via-black/30 to-transparent pb-4">
            <div className="h-[54px]" aria-hidden="true" />
            <div className="relative flex h-11 items-center px-2">
              <button
                type="button"
                aria-label="关闭查看器"
                onClick={() => setPhotoView(null)}
                className="rounded-full p-1.5 text-white transition-opacity active:opacity-50"
              >
                <ChevronLeft className="h-7 w-7" strokeWidth={2.5} />
              </button>
              <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-[15px] font-medium text-white">
                {photoView.kind === 'real' ? '情侣空间照片' : album[photoView.idx]?.title}
              </div>
              <div className="w-10" aria-hidden="true" />
            </div>
          </div>
          {/* 底部操作条 */}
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
                aria-label="收藏"
                onClick={() => showToast('已经替 TA 记在心里了')}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-opacity active:opacity-60"
              >
                <Heart className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="删除"
                onClick={() => showToast('不许删你们的照片')}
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
      ) : null}

      {toastMsg ? <PeekToast msg={toastMsg} /> : null}
    </div>
  );
}

// ============================================================================
// 美团（机主同款三 tab：首页 = 黄头 + 宫格 + 特价团 + 商家瀑布流；购物车 / 我的）
// ============================================================================

/** 首页分类宫格瓦片（色块圆底图标 + 名字） */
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

/** 订单/商家缩略色块（按 tag/标题关键词挑图标底色） */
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

/** 商家卡造数（同一店名永远同值） */
function mtRatingOf(seed: string): string {
  return ((45 + (hashOf(seed, 7) % 5)) / 10).toFixed(1);
}
function mtMonthSaleOf(seed: string): string {
  return countShort(200 + (hashOf(seed, 11) % 7800));
}
function mtMinutesOf(seed: string): number {
  return 25 + (hashOf(seed, 13) % 21);
}
function mtMinOrderOf(seed: string): number {
  return 15 + (hashOf(seed, 17) % 15);
}
function mtKmOf(seed: string): string {
  return ((1 + (hashOf(seed, 19) % 26)) / 10).toFixed(1);
}

/* ---------- v4.9.86 本地下单体系（机主令「功能也要一样」）：金刚区可点进分类→店铺→点菜→结算，
   新单 kv 持久化合并进订单视图（phone-peek-mt-extra:{contactId}） ---------- */

/** 查手机内替 TA 下的新单（kv；新的在前；字段口径对齐 PeekMtOrder） */
function mtExtraKey(contactId: string): string {
  return `phone-peek-mt-extra:${contactId}`;
}
/** 从 kv 读回 TA 的新订单（归一成 MtOrderView：items 兜底 [what]） */
function readMtExtra(contactId: string): MtOrderView[] {
  try {
    const v = kvGet<PeekMtOrder[]>(mtExtraKey(contactId));
    if (!Array.isArray(v)) return [];
    return v
      .filter((o) => o && typeof o.shop === 'string' && typeof o.what === 'string')
      .map((o) => ({
        ...o,
        items: o.items && o.items.length ? o.items : [o.what],
        when: o.when || '刚刚',
        tag: o.tag || '外卖',
        price: o.price || '',
        withOwner: o.withOwner === true,
        cart: false,
      }))
      .slice(0, 30);
  } catch {
    return [];
  }
}

/** 店铺模板（店名/招牌菜/公告；每分类按 hashOf(分类名, i) 稳定轮换出 4~6 家） */
const MT_SHOP_TPLS: { name: string; sigs: string[]; notice: string }[] = [
  { name: '巷子口麻辣烫', sigs: ['骨汤麻辣烫', '现切牛肉', '手工虾滑'], notice: '骨汤每天现熬，微辣也很够味' },
  { name: '粤味小馆', sigs: ['豉汁蒸排骨', '蜜汁叉烧饭', '白灼菜心'], notice: '饭点人多，想吃记得提前下单' },
  { name: '川香人家', sigs: ['麻婆豆腐', '回锅肉盖饭', '水煮鱼片'], notice: '师傅是成都人，辣度可以备注' },
  { name: '张记黄焖鸡', sigs: ['黄焖鸡大份', '土豆粉加量', '秘制泡菜'], notice: '现焖十五分钟，趁热吃最好' },
  { name: '深夜食堂小馆', sigs: ['肥牛亲子丼', '唐扬鸡块', '溏心蛋'], notice: '晚上十点后照常接单，慢用' },
  { name: '东北老式盒饭', sigs: ['锅包肉', '地三鲜', '红烧肉炖豆角'], notice: '量大管饱，米饭免费续' },
  { name: '轻食沙拉工坊', sigs: ['牛油果鸡胸碗', '藜麦虾仁沙拉', '鲜榨果蔬汁'], notice: '当日食材当日用完，酱料任选' },
  { name: '老王现包水饺', sigs: ['荠菜鲜肉馄饨', '玉米猪肉水饺', '蛋花汤'], notice: '现包现煮，皮薄馅大' },
  { name: '茶理一世奶茶', sigs: ['杨枝甘露', '烤黑糖珍珠奶茶', '茉莉奶绿'], notice: '三分甜也很够味，欢迎备注' },
  { name: '湘约小炒肉', sigs: ['辣椒炒肉', '紫苏炒田螺', '剁椒鱼头'], notice: '小锅现炒，香辣下饭' },
];

/** 店铺（分类列表页 / 店铺页店头共用；同一分类同一序号永远同值） */
interface MtShop {
  name: string;
  sigs: string[];
  notice: string;
  rating: string;
  monthSale: string;
  minOrder: number;
  shipFee: number;
  minutes: number;
  km: string;
}
function mtShopOf(cat: string, i: number): MtShop {
  const tpl = MT_SHOP_TPLS[(hashOf(cat, 3) + i) % MT_SHOP_TPLS.length];
  const seed = `${cat}|${tpl.name}`;
  return {
    name: tpl.name,
    sigs: tpl.sigs,
    notice: tpl.notice,
    rating: ((42 + (hashOf(seed, 7) % 8)) / 10).toFixed(1),
    monthSale: countShort(120 + (hashOf(seed, 11) % 4600)),
    minOrder: 15 + (hashOf(seed, 17) % 15),
    shipFee: 2 + (hashOf(seed, 23) % 4),
    minutes: 25 + (hashOf(seed, 13) % 21),
    km: ((1 + (hashOf(seed, 19) % 26)) / 10).toFixed(1),
  };
}
function mtShopsOf(cat: string): MtShop[] {
  return Array.from({ length: 4 + (hashOf(cat, 5) % 3) }, (_, i) => mtShopOf(cat, i));
}

/** 通用小菜/主食（每店菜单 6~8 道：招牌菜 + 稳定轮换的通用菜） */
const MT_COMMON_DISHES: { name: string; desc: string }[] = [
  { name: '香米饭', desc: '当日现焖，软糯喷香' },
  { name: '紫菜蛋花汤', desc: '清淡解腻，暖胃首选' },
  { name: '拍黄瓜', desc: '蒜香脆爽，开胃小菜' },
  { name: '冰镇酸梅汤', desc: '古法熬制，解辣降火' },
  { name: '凉拌木耳', desc: '酸辣爽口，餐前必点' },
  { name: '蒜蓉时蔬', desc: '当日鲜蔬，火候刚好' },
];
const MT_SIG_DESCS = ['招牌必点，回购最多', '老板力荐，当日现做', '镇店之味，来晚了就没了', '老客都认这一口', '分量扎实，管饱'] as const;

/** 店铺菜单的一道菜（菜名/价格 ¥8~¥48/简介） */
interface MtDish {
  name: string;
  price: number;
  desc: string;
}
/** 结算页快照的菜：菜 + 份数 */
interface MtPick extends MtDish {
  n: number;
}
function mtMenuOf(shop: MtShop): MtDish[] {
  const sigs: MtDish[] = shop.sigs.map((n, k) => ({
    name: n,
    price: 18 + (hashOf(`${shop.name}|${n}`, 31 + k) % 31),
    desc: MT_SIG_DESCS[hashOf(`${n}|${k}`, 37) % MT_SIG_DESCS.length],
  }));
  const extra = 3 + (hashOf(shop.name, 41) % 2);
  const start = hashOf(shop.name, 43) % MT_COMMON_DISHES.length;
  const commons: MtDish[] = Array.from({ length: extra }, (_, k) => {
    const d = MT_COMMON_DISHES[(start + k) % MT_COMMON_DISHES.length];
    return { name: d.name, desc: d.desc, price: 8 + (hashOf(`${shop.name}|${d.name}`, 47) % 5) };
  });
  return [...sigs, ...commons];
}

type MtTab = 'home' | 'cart' | 'my';
const MT_ORDERS_TABS = ['全部', '待付款', '待收货/待使用', '评价', '退款/售后'] as const;
type MtOrdersTab = (typeof MT_ORDERS_TABS)[number];

export function PeekMeituanPage({ ctx }: { ctx: PeekPageCtx }) {
  const { orders, cards, busy } = useMtOrders(ctx);
  const [toastMsg, showToast] = usePeekToast();
  const [hintIdx, setHintIdx] = useState(0);
  const [tab, setTab] = useState<MtTab>('home');
  /** 订单详情：view 的下标（null = 列表态） */
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  /** 订单列表页（我的 → 订单区点开） */
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [ordersTab, setOrdersTab] = useState<MtOrdersTab>('全部');
  /** v4.9.87 订单页搜索词（机主同款真搜索框，本地过滤店名/菜品） */
  const [orderQ, setOrderQ] = useState('');
  /** v4.9.87 加购单「取消订单」移掉的行（pack 数据只读，会话内隐藏不动 kv） */
  const [cartOff, setCartOff] = useState<Set<string>>(new Set());
  /** v4.9.86 金刚区可点：分类浏览页（当前分类名，null = 没开） */
  const [catOpen, setCatOpen] = useState<string | null>(null);
  /** 店铺页（从分类列表点进的那家店） */
  const [storeOpen, setStoreOpen] = useState<MtShop | null>(null);
  /** 店内购物车：菜名 → 份数 */
  const [dishQty, setDishQty] = useState<Record<string, number>>({});
  /** 结算页快照（进入时定格的店与菜） */
  const [checkout, setCheckout] = useState<{ shop: MtShop; picks: MtPick[] } | null>(null);
  /** 查手机里替 TA 下的新单（kv 持久化，新的在前；与 pack.meituan 合并渲染） */
  const [mtExtra, setMtExtra] = useState<MtOrderView[]>([]);
  useEffect(() => {
    setMtExtra(readMtExtra(ctx.contact.id));
  }, [ctx.contact.id]);
  /** 购物车本地态（勾选/数量/管理） */
  const [manage, setManage] = useState(false);
  const [checked, setChecked] = useState<Set<number> | null>(null); // null = 全选
  const [qty, setQty] = useState<Record<number, number>>({});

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
  /** 订单统一视图（kv 新单在前 + pack 订单/加购） */
  const view = useMemo<MtOrderView[]>(() => [...mtExtra, ...mtViewOf(orders, cards)], [mtExtra, orders, cards]);
  /** 已完成订单 / 购物车单（v4.9.82：机主令「订单应该显示在我的界面」） */
  const doneRows = useMemo(() => view.map((o, i) => ({ o, i })).filter(({ o }) => !o.cart), [view]);
  const cartRows = useMemo(
    () => view.map((o, i) => ({ o, i })).filter(({ o }) => o.cart && !cartOff.has(`${o.shop}|${o.what}`)),
    [view, cartOff],
  );
  /** v4.9.87 订单页搜索命中（店名/菜品/清单行；空词 = 全部） */
  const doneQ = useMemo(() => {
    const q = orderQ.trim().toLowerCase();
    if (!q) return doneRows;
    return doneRows.filter(({ o }) => `${o.shop} ${o.what} ${(o.items ?? []).join(' ')}`.toLowerCase().includes(q));
  }, [doneRows, orderQ]);
  const cartQ = useMemo(() => {
    const q = orderQ.trim().toLowerCase();
    if (!q) return cartRows;
    return cartRows.filter(({ o }) => `${o.shop} ${o.what} ${(o.items ?? []).join(' ')}`.toLowerCase().includes(q));
  }, [cartRows, orderQ]);
  const cur = openIdx !== null ? view[openIdx] ?? null : null;
  const curThumb = cur ? mtThumbOf(`${cur.tag} ${cur.shop} ${cur.what}`) : null;
  const CurThumbIcon = curThumb ? curThumb.icon : null;

  /** 购物车行的勾选态与数量 */
  const qtyOf = (i: number) => qty[i] ?? 1;
  const setQtyOf = (i: number, d: number) =>
    setQty((q) => ({ ...q, [i]: Math.max(1, (q[i] ?? 1) + d) }));
  const checkedSet = checked ?? new Set(cartRows.map(({ i }) => i));
  const toggleRow = (i: number) =>
    setChecked((prev) => {
      const base = prev ?? new Set(cartRows.map(({ i: k }) => k));
      const next = new Set(base);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  const allChecked = cartRows.length > 0 && checkedSet.size === cartRows.length;
  const cartSum = cartRows
    .filter(({ i }) => checkedSet.has(i))
    .reduce((s, { i, o }) => s + mtRowPrice(o) * qtyOf(i), 0);

  /** 打开订单列表页（我的页订单区入口） */
  const openOrders = (t: MtOrdersTab) => {
    setOrdersTab(t);
    setOpenIdx(null);
    setOrderQ('');
    setOrdersOpen(true);
  };

  /** v4.9.87 加购单「取消订单」：会话内从购物车移除（pack 只读，不动 kv） */
  const cancelCartOrder = (o: MtOrderView) => {
    setCartOff((prev) => new Set([...prev, `${o.shop}|${o.what}`]));
    showToast('已从 TA 的购物车移除');
  };

  /** v4.9.87 加购单「去支付/立即支付」：在本地店铺池找得到就进机主同款结算页（记来源行，
     提交成功后销掉该加购），否则提示打烊 */
  const payCartOrder = (o: MtOrderView) => {
    let shop: MtShop | null = null;
    for (const t of MT_TILES) {
      shop = mtShopsOf(t.name).find((s) => s.name === o.shop) ?? null;
      if (shop) break;
    }
    if (!shop) {
      showToast('TA 加购的这家店打烊了');
      return;
    }
    const lines = o.items ?? [o.what];
    const qtySum = lines.reduce((s, it) => s + lineQtyOf(it), 0) || 1;
    const unit = Math.max(1, Math.round((mtRowPrice(o) / qtySum) * 10) / 10);
    setPayFromCart(`${o.shop}|${o.what}`);
    setCheckout({ shop, picks: lines.map((it) => ({ name: lineNameOf(it), price: unit, desc: 'TA 加购的', n: lineQtyOf(it) })) });
  };

  /** v4.9.86 店内购物车步进（菜名计份数；减到 0 即移出） */
  const incDish = (n: string) => setDishQty((q) => ({ ...q, [n]: (q[n] ?? 0) + 1 }));
  const decDish = (n: string) =>
    setDishQty((q) => {
      const c = (q[n] ?? 0) - 1;
      if (c <= 0) {
        const next = { ...q };
        delete next[n];
        return next;
      }
      return { ...q, [n]: c };
    });

  /** v4.9.87 加购单「去支付」来源行（结算提交成功后把该加购行从购物车移除；放弃结算则保留） */
  const [payFromCart, setPayFromCart] = useState<string | null>(null);

  /** 提交订单：kv 持久化（新的在前）→ toast → 关闭整页链 → 回我的-订单列表 */
  const submitMtOrder = () => {
    if (!checkout) return;
    const items = checkout.picks.map((p) => `${p.name} x${p.n}`);
    const goods = checkout.picks.reduce((s, p) => s + p.price * p.n, 0);
    const total = goods + checkout.shop.shipFee;
    const order: MtOrderView = {
      shop: checkout.shop.name,
      what: items.join('、'),
      items,
      when: '刚刚',
      tag: '外卖',
      price: (Math.round(total * 10) / 10).toString(),
      withOwner: false,
      cart: false,
    };
    const next = [order, ...mtExtra].slice(0, 30);
    setMtExtra(next);
    try {
      kvSet(mtExtraKey(ctx.contact.id), next);
    } catch {
      // kv 写失败不影响界面流程
    }
    // 结算来源是加购单：提交成功后把那条加购从购物车里销掉
    if (payFromCart) {
      const key = payFromCart;
      setCartOff((prev) => new Set([...prev, key]));
      setPayFromCart(null);
    }
    showToast('下单成功');
    setCheckout(null);
    setStoreOpen(null);
    setCatOpen(null);
    setDishQty({});
    setTab('my');
    setOrdersTab('全部');
    setOrdersOpen(true);
  };

  /** 订单行渲染（v4.9.87 机主 OrderCard 同款：店名行+状态字+64px 图+黑价格+状态化按钮） */
  const renderOrderRow = (o: MtOrderView, i: number, first: boolean) => {
    const thumb = mtThumbOf(`${o.tag} ${o.shop} ${o.what}`);
    const ThumbIcon = thumb.icon;
    const lines = o.items ?? [o.what];
    const qty = lines.reduce((s, it) => s + lineQtyOf(it), 0);
    return (
      <div key={`${o.shop}-${i}`} className={`px-4 py-3.5 ${first ? '' : 'border-t-[7px] border-[#F5F6F7]'}`}>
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
            {o.withOwner ? (
              <span className="shrink-0 rounded-[3px] border border-[#FFD100]/70 bg-[#FFFBE0] px-1 py-px text-[10px] font-medium leading-[14px] text-[#B77900]">
                和机主一起
              </span>
            ) : null}
            <span className={`shrink-0 text-[13px] ${o.cart ? 'font-medium text-[#FF6000]' : 'text-[#9A9A9A]'}`}>
              {o.cart ? '待付款' : '已完成'}
            </span>
          </span>
          <span className="mt-2.5 flex items-center gap-2.5">
            <span className={`grid h-[64px] w-[64px] shrink-0 place-items-center rounded-lg ${thumb.chip}`}>
              <ThumbIcon className="h-6 w-6" strokeWidth={1.9} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              {lines.slice(0, 2).map((it, k) => (
                <span key={k} className={`block truncate text-[15px] leading-[1.45] text-black/85 ${k > 0 ? 'mt-0.5' : ''}`}>
                  {lineNameOf(it)}
                </span>
              ))}
              <span className="mt-0.5 block truncate text-[13px] text-black/45">{o.when || '最近'}</span>
              <span className="mt-0.5 block text-[12px] text-black/40">{lines.length > 1 ? `等${qty}件商品` : `共${qty}件`}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-[16px] font-semibold text-black/90">¥{mtRowPrice(o)}</span>
            </span>
          </span>
        </button>
        <div className="mt-3 flex items-center justify-end gap-2 border-t border-black/[0.06] pt-2.5">
          <button
            type="button"
            onClick={() => showToast('订单操作就免了')}
            className="mr-auto text-[13px] text-black/45 active:opacity-60"
          >
            更多
          </button>
          {o.cart ? (
            <>
              <button
                type="button"
                onClick={() => cancelCartOrder(o)}
                className="rounded-full border border-black/15 px-4 py-1.5 text-[12px] text-black/60 active:bg-black/5"
              >
                取消订单
              </button>
              <button
                type="button"
                onClick={() => payCartOrder(o)}
                className="rounded-full bg-[#FFD100] px-4 py-1.5 text-[12px] font-semibold text-black/90 active:opacity-85"
              >
                去支付
              </button>
            </>
          ) : (
            <>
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
            </>
          )}
        </div>
      </div>
    );
  };

  /* ---------- 整页订单详情（v4.9.87 机主 OrderDetailPage 同款：灰底白卡 rounded-xl 无影
     + 状态 hero 大字 + 订单信息/商品费用卡 + 状态化底栏；顶栏自带 pt-[54px] 铺到 y=0） ---------- */
  if (cur && curThumb && CurThumbIcon) {
    const lines = cur.items ?? [cur.what];
    const qtySum = lines.reduce((s, it) => s + lineQtyOf(it), 0);
    const total = mtRowPrice(cur);
    const shipFee = total > 12 ? 2 + (hashOf(cur.shop, 23) % 4) : 0;
    const goodsTotal = shipFee > 0 ? Math.max(1, Math.round((total - shipFee) * 10) / 10) : total;
    const unit = Math.max(1, Math.round((goodsTotal / (qtySum || 1)) * 10) / 10);
    const orderNo = `MT${(hashOf(`${cur.shop}|${cur.what}`, 71) % 1_000_000_000).toString().padStart(9, '0')}`;
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F4F5F7]">
        {/* 顶栏（返回圆钮 + 标题 + 分享黄圆钮） */}
        <div className="flex shrink-0 items-center gap-1 px-3 pb-1 pt-[54px]">
          <button
            type="button"
            onClick={() => setOpenIdx(null)}
            aria-label="返回订单列表"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full active:bg-black/5"
          >
            <ChevronLeft className="h-6 w-6 text-black/75" aria-hidden="true" />
          </button>
          <span className="flex-1 truncate text-center text-[17px] font-semibold text-black/90">
            {cur.cart ? '加购详情' : '订单详情'}
          </span>
          <button
            type="button"
            aria-label="分享订单"
            onClick={() => showToast('TA 的订单就别分享啦')}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#FFD100] to-[#FFB800] shadow-[0_2px_8px_rgba(255,180,0,0.45)] active:opacity-80"
          >
            <Share2 className="h-4 w-4 text-white" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
          {/* 状态 hero（白块：订单已完成/待支付 大字 + 副行） */}
          <div className="bg-white px-4 pb-3 pt-3">
            <p className="text-[26px] font-bold leading-tight text-black/90">{cur.cart ? '待支付' : '订单已完成'}</p>
            <p className="mt-1 text-[15px] font-semibold text-black/80">
              {cur.cart ? '超过30分钟未支付，订单将自动取消' : '感谢你在美团订餐'}
            </p>
          </div>
          {/* 订单信息卡（下单时间 / 订单编号 / 商家） */}
          <div className="mx-3 mt-2.5 rounded-xl bg-white px-4 py-4">
            <div className="flex items-center justify-between gap-3 py-2">
              <span className="shrink-0 text-[13px] text-black/35">{cur.cart ? '加购时间' : '下单时间'}</span>
              <span className="min-w-0 truncate text-right text-[14px] text-black/80">{cur.when || '最近'}</span>
            </div>
            <div className="flex items-center justify-between gap-3 py-2">
              <span className="shrink-0 text-[13px] text-black/35">订单编号</span>
              <span className="min-w-0 truncate text-right text-[14px] text-black/80">{orderNo}</span>
            </div>
            <div className="flex items-center justify-between gap-3 py-2">
              <span className="shrink-0 text-[13px] text-black/35">商家</span>
              <span className="min-w-0 truncate text-right text-[14px] text-black/80">{cur.shop}</span>
            </div>
          </div>
          {/* 商品费用卡（店头行 + 和机主一起徽标 + 清单行 + 合计黑字） */}
          <div className="mx-3 mt-2.5 rounded-xl bg-white px-4 py-4">
            <div className="flex items-center gap-2">
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${curThumb.chip}`}>
                <CurThumbIcon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </span>
              <p className="min-w-0 flex-1 truncate text-[16px] font-bold text-black/85">{cur.shop}</p>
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
            <div className="mt-2.5 space-y-2">
              {lines.map((it, k) => (
                <div key={k} className="flex items-center gap-2.5">
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg ${curThumb.chip}`}>
                    <CurThumbIcon className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-black/80">{lineNameOf(it)}</span>
                  <span className="shrink-0 text-[12px] text-black/35">×{lineQtyOf(it)}</span>
                  <span className="w-14 shrink-0 text-right text-[13px] text-black/80">¥{(unit * lineQtyOf(it)).toFixed(1)}</span>
                </div>
              ))}
            </div>
            <div className="mt-3 space-y-1.5 border-t border-black/5 pt-2.5 text-[13px]">
              <p className="flex justify-between text-black/55">
                <span>商品总价</span>
                <span className="tabular-nums">¥{goodsTotal}</span>
              </p>
              {shipFee > 0 ? (
                <p className="flex justify-between text-black/55">
                  <span>配送费</span>
                  <span className="tabular-nums">¥{shipFee}</span>
                </p>
              ) : null}
              <p className="flex items-baseline justify-end gap-2 border-t border-black/5 pt-2.5">
                <span className="text-[13px] text-black/55">合计</span>
                <span className="text-[17px] font-bold text-black/90">¥{total}</span>
              </p>
            </div>
          </div>
        </div>
        {/* 底部操作条（待支付=取消订单+立即支付；已完成=更多+再来一单） */}
        <div className="shrink-0 border-t border-black/5 bg-white px-4 pb-3 pt-3">
          {cur.cart ? (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  cancelCartOrder(cur);
                  setOpenIdx(null);
                }}
                className="shrink-0 rounded-full border border-black/15 px-6 py-2.5 text-[13px] text-black/60 active:bg-black/5"
              >
                取消订单
              </button>
              <button
                type="button"
                onClick={() => payCartOrder(cur)}
                className="h-10 min-w-0 flex-1 truncate rounded-full bg-[#FFD100] text-[15px] font-semibold text-black/90 active:opacity-85"
              >
                立即支付
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => showToast('订单操作就免了')}
                className="mr-auto text-[13px] text-black/45 active:opacity-60"
              >
                更多
              </button>
              <button
                type="button"
                onClick={() => showToast('TA 的美团只能看看')}
                className="rounded-full bg-[#FFD100] px-7 py-2.5 text-[14px] font-semibold text-black/90 active:opacity-85"
              >
                再来一单
              </button>
            </div>
          )}
        </div>
        {toastMsg ? <PeekToast msg={toastMsg} /> : null}
      </div>
    );
  }

  /* ---------- v4.9.86 分类浏览页（金刚区可点：品牌黄顶栏 + 店铺白卡列表） ---------- */
  if (catOpen && !storeOpen && !checkout) {
    const shops = mtShopsOf(catOpen);
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F4F5F7]">
        {/* 顶栏（品牌黄：状态栏区同色铺满 + 返回 + 分类名） */}
        <div className="flex h-11 shrink-0 items-center justify-between bg-[#FFF0A8] px-4 pt-[54px]">
          <button
            type="button"
            onClick={() => setCatOpen(null)}
            aria-label="返回首页"
            className="flex shrink-0 items-center gap-0.5 text-[16px] font-medium text-black/85 active:opacity-60"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
            <span>返回</span>
          </button>
          <span className="text-[17px] font-semibold text-black/85">{catOpen}</span>
          <span className="w-12 shrink-0" aria-hidden="true" />
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 pt-1">
          {shops.map((s, i) => (
            <button
              key={s.name}
              type="button"
              data-testid={`peek-mt-store-${i}`}
              onClick={() => {
                setStoreOpen(s);
                setDishQty({});
              }}
              aria-label={`进入店铺 ${s.name}`}
              className="mt-2.5 block w-full rounded-2xl bg-white p-3.5 text-left shadow-[0_1px_6px_rgba(0,0,0,0.04)] active:opacity-80"
            >
              <span className="flex items-center gap-1.5">
                <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[#FFF3DC]">
                  <Utensils className="h-3 w-3 text-[#FF8A00]" strokeWidth={2.4} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1 truncate text-[16px] font-bold text-black/90">{s.name}</span>
                <span className="shrink-0 text-[11px] text-black/35">{s.km}km</span>
              </span>
              <span className="mt-1.5 flex items-center gap-2 text-[12px]">
                <span className="flex shrink-0 items-center gap-0.5 text-[#FF6000]">
                  <Star className="h-3 w-3 fill-[#FF6000]" strokeWidth={0} aria-hidden="true" />
                  <span className="font-semibold">{s.rating}</span>
                </span>
                <span className="shrink-0 text-black/40">月售{s.monthSale}+</span>
                <span className="min-w-0 flex-1 truncate text-right text-black/40">
                  起送¥{s.minOrder} · 配送¥{s.shipFee} · 约{s.minutes}分钟
                </span>
              </span>
              <span className="mt-1 block truncate text-[12.5px] text-black/45">招牌：{s.sigs.join(' / ')}</span>
            </button>
          ))}
          <p className="py-3 text-center text-[11px] text-black/30">都是 {city} 附近评分不错的店</p>
        </div>
        {toastMsg ? <PeekToast msg={toastMsg} /> : null}
      </div>
    );
  }

  /* ---------- v4.9.86 店铺页（店头卡 + 菜单点菜 + 店内购物车浮条） ---------- */
  if (storeOpen && !checkout) {
    const shopThumb = mtThumbOf(storeOpen.name);
    const ShopIcon = shopThumb.icon;
    const menu = mtMenuOf(storeOpen);
    const picks = menu.map((d) => ({ ...d, n: dishQty[d.name] ?? 0 })).filter((p) => p.n > 0);
    const dishCount = picks.reduce((s, p) => s + p.n, 0);
    const dishSum = picks.reduce((s, p) => s + p.price * p.n, 0);
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F4F5F7]">
        {/* 顶栏（品牌黄） */}
        <div className="flex h-11 shrink-0 items-center justify-between bg-[#FFF0A8] px-4 pt-[54px]">
          <button
            type="button"
            onClick={() => setStoreOpen(null)}
            aria-label="返回分类列表"
            className="flex shrink-0 items-center gap-0.5 text-[16px] font-medium text-black/85 active:opacity-60"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
            <span>返回</span>
          </button>
          <span className="truncate px-2 text-[17px] font-semibold text-black/85">{storeOpen.name}</span>
          <span className="w-12 shrink-0" aria-hidden="true" />
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-24 pt-3">
          {/* 店头卡（店名/评分/月售/起送/配送费/公告） */}
          <div className="rounded-2xl bg-white p-4 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
            <div className="flex items-center gap-2">
              <span className={`grid h-[38px] w-[38px] shrink-0 place-items-center rounded-lg ${shopThumb.chip}`}>
                <ShopIcon className="h-[20px] w-[20px]" strokeWidth={2} aria-hidden="true" />
              </span>
              <p className="min-w-0 flex-1 truncate text-[18px] font-bold text-black/90">{storeOpen.name}</p>
            </div>
            <p className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]">
              <span className="flex shrink-0 items-center gap-0.5 text-[#FF6000]">
                <Star className="h-3 w-3 fill-[#FF6000]" strokeWidth={0} aria-hidden="true" />
                <span className="font-semibold">{storeOpen.rating}</span>
              </span>
              <span className="shrink-0 text-black/40">月售{storeOpen.monthSale}+</span>
              <span className="shrink-0 text-black/40">约{storeOpen.minutes}分钟</span>
              <span className="shrink-0 text-black/40">{storeOpen.km}km</span>
            </p>
            <p className="mt-1 text-[12px] text-black/40">起送 ¥{storeOpen.minOrder} · 配送费 ¥{storeOpen.shipFee}</p>
            <p className="mt-2 rounded-lg bg-[#F7F8FA] px-2.5 py-1.5 text-[11.5px] text-black/50">公告：{storeOpen.notice}</p>
          </div>
          {/* 菜单（菜名/价格/简介 + 每道菜右侧「+」） */}
          <div className="mt-2.5 overflow-hidden rounded-2xl bg-white shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
            <p className="px-4 pb-1 pt-3 text-[14px] font-bold text-black/85">点菜</p>
            {menu.map((d, i) => {
              const n = dishQty[d.name] ?? 0;
              return (
                <div key={d.name} className={`flex items-center gap-3 px-4 py-3 ${i > 0 ? 'border-t border-black/[0.04]' : ''}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14.5px] font-medium text-black/85">{d.name}</p>
                    <p className="mt-0.5 line-clamp-1 text-[11px] text-black/40">{d.desc}</p>
                    <p className="mt-1 text-[15px] font-bold text-[#FF6000]">
                      <span className="text-[11px]">¥</span>
                      {d.price}
                    </p>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {n > 0 ? (
                      <>
                        <button
                          type="button"
                          aria-label={`减少 ${d.name}`}
                          onClick={() => decDish(d.name)}
                          className="grid h-6 w-6 place-items-center rounded-full border border-black/15 text-black/60 active:opacity-60"
                        >
                          <Minus className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                        </button>
                        <span className="w-5 text-center text-[13px] font-semibold tabular-nums text-black/80">{n}</span>
                      </>
                    ) : null}
                    <button
                      type="button"
                      data-testid={`peek-mt-addcart-${i}`}
                      aria-label={`加入购物车 ${d.name}`}
                      onClick={() => incDish(d.name)}
                      className="grid h-7 w-7 place-items-center rounded-full bg-[#FFD100] text-black/85 shadow-sm active:opacity-80"
                    >
                      <Plus className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        {/* 店内购物车浮条（已选 N 件 ¥M · 去结算） */}
        {dishCount > 0 ? (
          <div className="absolute inset-x-3 bottom-3 z-20 flex h-[52px] shrink-0 items-center gap-2.5 rounded-full bg-[#2B2B26] pl-5 pr-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.25)]">
            <ShoppingCart className="h-5 w-5 shrink-0 text-[#FFD100]" strokeWidth={2} aria-hidden="true" />
            <span className="shrink-0 text-[12.5px] text-white/70">已选 {dishCount} 件</span>
            <span className="shrink-0 text-[17px] font-bold text-white">
              <span className="text-[11px]">¥</span>
              {dishSum}
            </span>
            <button
              type="button"
              data-testid="peek-mt-pay"
              onClick={() => {
                setPayFromCart(null);
                setCheckout({ shop: storeOpen, picks });
              }}
              aria-label="去结算"
              className="ml-auto h-[40px] shrink-0 rounded-full bg-[#FFD100] px-6 text-[14.5px] font-bold text-black/85 active:opacity-85"
            >
              去结算
            </button>
          </div>
        ) : null}
        {toastMsg ? <PeekToast msg={toastMsg} /> : null}
      </div>
    );
  }

  /* ---------- v4.9.86 结算页（收货地址 + 菜品清单 + 配送费 + 提交订单） ---------- */
  if (checkout) {
    const goods = checkout.picks.reduce((s, p) => s + p.price * p.n, 0);
    const fee = checkout.shop.shipFee;
    const total = goods + fee;
    const rawCity =
      ctx.pack.weather?.city && ctx.pack.weather.city !== 'TA 的城市'
        ? ctx.pack.weather.city
        : 'TA 的城市';
    const spots = ['老城区的出租屋', '青年公寓', '朝阳小区', '公司附近的老小区', '老街巷子里的小家'];
    const addr = `${rawCity} · ${ctx.charName || 'TA'} 住在${spots[hashOf(ctx.contact.id, 61) % spots.length]}`;
    const phone = `139****${1000 + (hashOf(ctx.contact.id, 67) % 9000)}`;
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F4F5F7]">
        {/* 顶栏（品牌黄） */}
        <div className="flex h-11 shrink-0 items-center justify-between bg-[#FFF0A8] px-4 pt-[54px]">
          <button
            type="button"
            onClick={() => setCheckout(null)}
            aria-label="返回店铺"
            className="flex shrink-0 items-center gap-0.5 text-[16px] font-medium text-black/85 active:opacity-60"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
            <span>返回</span>
          </button>
          <span className="text-[17px] font-semibold text-black/85">确认订单</span>
          <span className="w-12 shrink-0" aria-hidden="true" />
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 pt-3">
          {/* 收货地址卡（按 TA 人设合成一行） */}
          <div className="flex items-start gap-2.5 rounded-2xl bg-white p-4 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
            <MapPin className="mt-0.5 h-[18px] w-[18px] shrink-0 text-[#FF6000]" strokeWidth={2.2} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="flex items-baseline gap-2">
                <span className="shrink-0 text-[15px] font-bold text-black/90">{ctx.charName || 'TA'}</span>
                <span className="shrink-0 text-[12px] text-black/45">{phone}</span>
              </p>
              <p className="mt-0.5 break-words text-[12.5px] leading-relaxed text-black/55">{addr}</p>
            </div>
          </div>
          {/* 订单明细卡（店名 + 菜品清单 + 小计/配送费/实付） */}
          <div className="mt-2.5 rounded-2xl bg-white px-4 py-3.5 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
            <p className="flex items-center gap-1.5">
              <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[#FFF3DC]">
                <Utensils className="h-3 w-3 text-[#FF8A00]" strokeWidth={2.4} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 truncate text-[15.5px] font-bold text-black/90">{checkout.shop.name}</span>
              <span className="shrink-0 text-[11px] text-black/35">外卖</span>
            </p>
            <div className="mt-2.5 flex flex-col gap-2">
              {checkout.picks.map((p) => (
                <p key={p.name} className="flex items-baseline justify-between gap-3 text-[13.5px] text-black/75">
                  <span className="min-w-0 break-words">{p.name} x{p.n}</span>
                  <span className="shrink-0 tabular-nums text-black/55">¥{(p.price * p.n).toFixed(1)}</span>
                </p>
              ))}
            </div>
            <div className="mt-3 border-t border-black/[0.05] pt-2.5">
              <p className="flex items-center justify-between text-[13px] text-black/45">
                <span>菜品小计</span>
                <span className="tabular-nums">¥{goods.toFixed(1)}</span>
              </p>
              <p className="mt-1 flex items-center justify-between text-[13px] text-black/45">
                <span>配送费</span>
                <span className="tabular-nums">¥{fee.toFixed(1)}</span>
              </p>
            </div>
          </div>
          <p className="py-3 text-center text-[11px] text-black/30">用 TA 的美团账号下单，订单会记在 TA 的订单列表里</p>
        </div>
        {/* 底部提交条（实付 + 提交订单） */}
        <div className="flex shrink-0 items-center gap-3 border-t border-black/[0.06] bg-white px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5">
          <span className="shrink-0 text-[13px] text-black/60">
            实付 <span className="text-[20px] font-bold text-[#FF6000]">¥{total.toFixed(1)}</span>
          </span>
          <button
            type="button"
            data-testid="peek-mt-submit"
            onClick={submitMtOrder}
            className="ml-auto h-11 flex-1 rounded-full bg-[#FFD100] text-[15.5px] font-bold text-black/85 shadow-[0_4px_14px_rgba(255,200,0,0.45)] active:opacity-85"
          >
            提交订单
          </button>
        </div>
        {toastMsg ? <PeekToast msg={toastMsg} /> : null}
      </div>
    );
  }

  /* ---------- 主界面（三 tab + 订单列表页）
     v4.9.87 底部 tab 真悬浮（机主令「底部tab没有悬浮，后面有背景」）：nav 改 absolute 覆盖层，
     根不再铺品牌底也不再垫 54px——各页头部自带 pt-[54px] 把品牌色铺到物理屏顶（y=0），
     内容区滚到毛玻璃胶囊底下（pb-24 兜底），胶囊后面不再有实心条 */
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#F4F5F7]">
      {ordersOpen ? (
        /* ---------- 订单列表页（机主 OrdersPage 同款：返回圆钮 + 真搜索 + 筛选/发票 + 下划线页签） ---------- */
        <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-white">
          <div className="shrink-0 border-b border-black/[0.04] bg-white px-3 pb-1 pt-[54px]">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setOrdersOpen(false)}
                aria-label="返回我的"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full active:bg-black/5"
              >
                <ChevronLeft className="h-6 w-6 text-black/75" aria-hidden="true" />
              </button>
              {/* 真搜索框（本地按店名/菜品过滤订单列表） */}
              <div className="flex h-[38px] min-w-0 flex-1 items-center gap-2 rounded-full bg-white px-3.5 shadow-sm">
                <Search className="h-4 w-4 shrink-0 text-black/35" strokeWidth={2.2} aria-hidden="true" />
                <input
                  value={orderQ}
                  onChange={(e) => setOrderQ(e.target.value)}
                  placeholder="搜索商家/菜品/订单号"
                  maxLength={20}
                  aria-label="搜索订单"
                  className="h-full w-full min-w-0 bg-transparent text-[14px] text-black/85 outline-none placeholder:text-black/30"
                />
              </div>
              <button
                type="button"
                onClick={() => showToast('TA 的订单就这些了')}
                className="relative w-9 shrink-0 text-center text-[14px] text-black/70 active:opacity-60"
              >
                <span className="absolute right-0 top-0 h-1.5 w-1.5 rounded-full bg-[#FF6000]" aria-hidden="true" />
                筛选
              </button>
              <button
                type="button"
                onClick={() => showToast('TA 的发票就别开啦')}
                className="w-9 shrink-0 text-center text-[14px] text-black/60 active:opacity-60"
              >
                发票
              </button>
            </div>
            {/* 页签（机主同款下划线：全部/待付款/待收货·待使用/评价/退款售后） */}
            <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1">
              {MT_ORDERS_TABS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setOrdersTab(t)}
                  aria-current={ordersTab === t ? 'page' : undefined}
                  className={`relative pb-2.5 text-[16px] ${ordersTab === t ? 'font-bold text-black/90' : 'text-black/45'}`}
                >
                  {t}
                  {ordersTab === t ? (
                    <span className="absolute inset-x-0 bottom-[6px] mx-auto h-[3px] w-7 rounded-full bg-[#FF6000]" aria-hidden="true" />
                  ) : null}
                </button>
              ))}
            </div>
          </div>
          {/* 列表（平铺行，无卡片壳；页签数据口径与 v4.9.86 一致） */}
          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {busy && view.length === 0 ? (
              <p className="flex items-center justify-center gap-1.5 py-6 text-[12px] text-black/40">
                <RefreshCw className="h-4 w-4 animate-spin text-[#FFC300]" aria-hidden="true" />
                AI 正在翻订单…
              </p>
            ) : ordersTab === '待付款' ? (
              cartQ.length === 0 ? (
                <MtOrdersEmpty onGo={() => { setOrdersOpen(false); setTab('home'); }} />
              ) : (
                <>
                  <p className="px-4 pb-2 pt-3 text-[12px] text-black/40">TA 加了还没下单的都在这</p>
                  {cartQ.map(({ o, i }, k) => renderOrderRow(o, i, k === 0))}
                  <div className="py-3 text-center text-[12px] text-black/35">—— 到底啦 ——</div>
                </>
              )
            ) : ordersTab === '全部' ? (
              doneQ.length === 0 ? (
                <MtOrdersEmpty onGo={() => { setOrdersOpen(false); setTab('home'); }} />
              ) : (
                <>
                  {doneQ.map(({ o, i }, k) => renderOrderRow(o, i, k === 0))}
                  <div className="py-3 text-center text-[12px] text-black/35">—— 到底啦 ——</div>
                </>
              )
            ) : (
              <MtOrdersEmpty onGo={() => { setOrdersOpen(false); setTab('home'); }} />
            )}
          </div>
        </div>
      ) : tab === 'home' ? (
        /* ---------- 首页（机主同款：黄头 + 宫格 + 特价团 + 商家瀑布流；不再堆订单） ---------- */
        <>
          {/* 品牌黄头（淡黄 #FFF0A8 + 毛玻璃装饰光斑；自带 pt-[54px] 把品牌黄铺到 y=0；定位 / 消息 / 换一批 / 扫一扫 / 搜索胶囊） */}
          <div className="relative shrink-0 overflow-hidden bg-[#FFF0A8] px-4 pb-3 pt-[54px]">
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
                aria-label="换一批 TA 的美团"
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

          {/* 内容区（宫格 + 特价团 + TA 常逛的商家瀑布流；pb-24 兜底让内容滚到悬浮 tab 胶囊底下） */}
          <div className="relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#F4F5F7] pb-24">
            {/* 分类宫格（色块圆底瓦片 + 页点） */}
            <div className="bg-white">
              <div className="grid grid-cols-4 gap-y-5 px-2 py-4">
                {MT_TILES.map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.name}
                      type="button"
                      data-testid={`peek-mt-cat-${t.name}`}
                      onClick={() => setCatOpen(t.name)}
                      aria-label={`进入分类 ${t.name}`}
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
                  AI 正在翻 TA 的美团…
                </p>
                <div className="columns-2 gap-2 px-2 pb-2">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="mb-2 break-inside-avoid overflow-hidden rounded-xl bg-white p-2.5 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
                      <span className="block h-[150px] w-full animate-pulse rounded-lg bg-black/[0.05]" />
                      <span className="mt-2 block h-4 w-2/3 animate-pulse rounded bg-black/[0.06]" />
                      <span className="mt-1.5 block h-3 w-1/2 animate-pulse rounded bg-black/[0.05]" />
                    </div>
                  ))}
                </div>
              </>
            ) : view.length === 0 ? (
              <div className="mx-3 mt-4 rounded-2xl bg-white p-8 text-center shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
                <p className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-black/[0.05]">
                  <ShoppingBag className="h-7 w-7 text-black/25" strokeWidth={1.8} aria-hidden="true" />
                </p>
                <p className="mt-3 text-[14px] text-black/45">还没翻到 TA 的足迹</p>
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
                {/* 特价团聚合卡（机主 DealListCard 同款观感：订单店名变出的团购） */}
                {doneRows.length > 0 ? (
                  <div className="mt-2.5 break-inside-avoid rounded-xl bg-white p-3 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
                    <div className="flex items-center gap-1.5">
                      <span className="shrink-0 text-[15px] font-black italic text-[#FF3B30]">拼团</span>
                      <span className="shrink-0 rounded-[4px] bg-[#FF3B30] px-1 py-px text-[10px] font-medium text-white">特价团</span>
                      <span className="ml-auto text-[11px] text-black/35">TA 最近在看的</span>
                    </div>
                    <div className="mt-2.5 space-y-3">
                      {doneRows.slice(0, 2).map(({ o, i }) => {
                        const thumb = mtThumbOf(`${o.tag} ${o.shop} ${o.what}`);
                        const ThumbIcon = thumb.icon;
                        const base = priceNumOf(o.price);
                        const dealPrice = base > 0 ? (base + 19.9).toFixed(1) : '88';
                        return (
                          <button
                            key={`deal-${o.shop}-${i}`}
                            type="button"
                            onClick={() => setOpenIdx(i)}
                            aria-label={`查看团购 ${o.shop}`}
                            className="flex w-full items-center gap-2.5 text-left active:opacity-80"
                          >
                            <span className={`grid h-[56px] w-[56px] shrink-0 place-items-center rounded-lg ${thumb.chip}`}>
                              <ThumbIcon className="h-7 w-7" strokeWidth={1.7} aria-hidden="true" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="line-clamp-2 text-[13px] leading-snug text-black/85">{o.shop} · 招牌双人套餐</span>
                              <span className="mt-1 flex flex-wrap items-baseline gap-x-1 gap-y-0.5">
                                <span className="shrink-0 rounded-[3px] bg-[#FFE8F1] px-1 text-[10px] leading-[1.6] text-[#FF2D7E]">已减20</span>
                                <span className="shrink-0 text-[15px] font-bold leading-none text-[#FF4B33]">¥{dealPrice}</span>
                                <span className="w-full whitespace-nowrap text-[10px] leading-none text-black/30 line-through">¥{base > 0 ? (base + 39.9).toFixed(1) : '128'}</span>
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* 商家瀑布流（订单店名变出的商家卡：评分/月售/配送造数按店名稳定哈希） */}
                {doneRows.length > 0 ? (
                  <>
                    <p className="px-4 pb-1.5 pt-3 text-[13px] font-bold text-black/75">猜你喜欢 · TA 常逛的店</p>
                    <div className="columns-2 gap-2 px-2 pb-2">
                      {doneRows.map(({ o, i }) => {
                        const thumb = mtThumbOf(`${o.tag} ${o.shop} ${o.what}`);
                        const ThumbIcon = thumb.icon;
                        return (
                          <button
                            key={`shop-${o.shop}-${i}`}
                            type="button"
                            onClick={() => setOpenIdx(i)}
                            aria-label={`查看 ${o.shop}`}
                            className="mb-2 block w-full break-inside-avoid overflow-hidden rounded-xl bg-white text-left shadow-[0_1px_6px_rgba(0,0,0,0.04)] active:opacity-90"
                          >
                            <span className={`relative grid h-[150px] w-full place-items-center ${thumb.chip}`}>
                              <ThumbIcon className="h-12 w-12" strokeWidth={1.4} aria-hidden="true" />
                              {o.withOwner ? (
                                <span className="absolute left-2 top-2 rounded-md bg-[#FFD100] px-1.5 py-0.5 text-[10px] font-bold text-black/85 shadow-sm">
                                  和机主一起来过
                                </span>
                              ) : null}
                              {o.tag ? (
                                <span className="absolute bottom-2 left-2 rounded bg-black/45 px-1.5 py-0.5 text-[10px] text-white backdrop-blur-sm">
                                  {o.tag}
                                </span>
                              ) : null}
                            </span>
                            <span className="block px-2.5 pb-2.5 pt-2">
                              <span className="block truncate text-[14px] font-bold text-black/90">{o.shop}</span>
                              <span className="mt-1 flex items-center gap-1.5 text-[11px]">
                                <span className="flex items-center gap-0.5 text-[#FF6000]">
                                  <Star className="h-3 w-3 fill-[#FF6000]" strokeWidth={0} aria-hidden="true" />
                                  <span className="font-semibold">{mtRatingOf(o.shop)}</span>
                                </span>
                                <span className="text-black/40">月售{mtMonthSaleOf(o.shop)}+</span>
                              </span>
                              <span className="mt-0.5 block text-[11px] text-black/45">
                                起送 ¥{mtMinOrderOf(o.shop)} · 约{mtMinutesOf(o.shop)}分钟 · {mtKmOf(o.shop)}km
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : null}
              </>
            )}
          </div>
        </>
      ) : tab === 'cart' ? (
        /* ---------- 购物车（机主同款：勾选/数量/结算条——v4.9.82「点击购物车没有反应」根修） ---------- */
        <div className="relative flex h-full w-full flex-col overflow-hidden bg-white">
          {/* 头部（自带 pt-[54px] 铺白到 y=0） */}
          <div className="flex shrink-0 items-center gap-2 border-b border-black/[0.04] bg-white px-4 pb-2.5 pt-[54px]">
            <p className="shrink-0 text-[22px] font-bold text-black/90">
              购物车
              {cartRows.length > 0 ? (
                <span className="ml-1.5 align-[1px] text-[13px] font-normal text-black/40">({cartRows.length})</span>
              ) : null}
            </p>
            <button
              type="button"
              onClick={() => showToast('TA 附近的店都在首页')}
              className="flex min-w-0 flex-1 items-center gap-1 text-left active:opacity-60"
            >
              <MapPin className="h-3.5 w-3.5 shrink-0 text-black/45" aria-hidden="true" />
              <span className="truncate text-[13px] text-black/50">{city}</span>
            </button>
            {cartRows.length > 0 ? (
              <button
                type="button"
                onClick={() => setManage((m) => !m)}
                className="shrink-0 text-[15px] text-black/75 active:opacity-60"
              >
                {manage ? '完成' : '管理'}
              </button>
            ) : null}
          </div>

          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto pb-36">
            {/* 收藏入口 */}
            <button
              type="button"
              onClick={() => showToast('TA 收藏的店就别翻啦')}
              className="mx-4 mt-2 flex items-center gap-1.5 py-2 text-left active:opacity-70"
            >
              <Star className="h-[18px] w-[18px] fill-[#FFB800] text-[#FFB800]" aria-hidden="true" />
              <span className="text-[14px] text-black/80">收藏</span>
            </button>

            {cartRows.length === 0 ? (
              busy ? (
                <p className="flex items-center justify-center gap-1.5 py-12 text-[12px] text-black/40">
                  <RefreshCw className="h-4 w-4 animate-spin text-[#FFC300]" aria-hidden="true" />
                  AI 正在翻 TA 的购物车…
                </p>
              ) : (
                <div className="py-12 text-center">
                  <div className="relative mx-auto h-16 w-20">
                    <span className="absolute left-1/2 top-2 h-10 w-16 -translate-x-1/2 rotate-[-4deg] rounded-lg bg-gradient-to-br from-[#C9CDFF] to-[#A7AEFF] shadow-sm" />
                    <span className="absolute left-1/2 top-6 h-9 w-16 -translate-x-1/2 rotate-[3deg] rounded-lg bg-gradient-to-br from-[#B5BCFF] to-[#8E96FF] shadow" />
                    <span className="absolute left-[30%] top-[34px] h-1 w-6 rounded bg-white/80" />
                  </div>
                  <p className="mt-4 text-[14px] text-black/45">TA 的购物车空空的，想吃的都直接下单了</p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={refresh}
                    className="mt-4 rounded-full bg-[#FFD100] px-7 py-2.5 text-[14px] font-medium text-black/85 active:opacity-85 disabled:opacity-50"
                  >
                    换一批让 AI 再翻翻
                  </button>
                </div>
              )
            ) : (
              <>
                {/* 商家组（每单一组：TA 加购还没下单的那家店） */}
                <div className="border-t-[7px] border-[#F5F6F7] px-4 py-3.5">
                  {cartRows.map(({ o, i }, k) => {
                    const thumb = mtThumbOf(`${o.tag} ${o.shop} ${o.what}`);
                    const ThumbIcon = thumb.icon;
                    const on = checkedSet.has(i);
                    const q = qtyOf(i);
                    return (
                      <div key={`cart-${o.shop}-${i}`} className={k > 0 ? 'border-t border-black/[0.04] pt-3' : ''}>
                        {/* 店头行 */}
                        <button
                          type="button"
                          onClick={() => setOpenIdx(i)}
                          className="flex w-full items-center gap-1.5 text-left active:opacity-70"
                        >
                          <span className={`grid h-6 w-6 shrink-0 place-items-center overflow-hidden rounded-md ${thumb.chip}`}>
                            <ThumbIcon className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[15px] font-bold text-black/85">{o.shop}</span>
                          <ChevronRight className="h-4 w-4 shrink-0 text-black/30" aria-hidden="true" />
                        </button>
                        {/* 菜品行 */}
                        <div className="mt-1 flex items-center gap-2.5 py-3">
                          <button
                            type="button"
                            aria-label={on ? '取消选择' : '选择'}
                            onClick={() => toggleRow(i)}
                            className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${on ? 'bg-[#FFC300]' : 'border border-black/20'}`}
                          >
                            {on ? <Check className="h-3 w-3 text-black/80" strokeWidth={3} aria-hidden="true" /> : null}
                          </button>
                          <button
                            type="button"
                            aria-label={`查看 ${o.shop} 的加购`}
                            onClick={() => setOpenIdx(i)}
                            className={`grid h-16 w-16 shrink-0 place-items-center rounded-lg ${thumb.chip}`}
                          >
                            <ThumbIcon className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />
                          </button>
                          <div className="flex min-w-0 flex-1 flex-col self-stretch">
                            <span className="flex min-w-0 flex-col">
                              {(o.items ?? [o.what]).map((it, k) => (
                                <span key={k} className="line-clamp-1 text-[13px] leading-[1.45] text-black/80">
                                  {it || '想吃的'}
                                </span>
                              ))}
                            </span>
                            {o.tag ? <p className="mt-0.5 line-clamp-1 text-[11px] text-black/40">{o.tag}</p> : null}
                            {manage ? (
                              <button
                                type="button"
                                onClick={() => showToast('不许删 TA 想吃的')}
                                className="mt-1 w-fit rounded-full border border-[#FF4B33]/40 px-2.5 py-0.5 text-[11px] text-[#FF4B33] active:bg-black/5"
                              >
                                删除
                              </button>
                            ) : null}
                            <div className="mt-auto flex items-center justify-between">
                              <span className="text-[16px] font-bold text-[#FF4B33]">
                                <span className="text-[11px]">¥</span>
                                {mtRowPrice(o)}
                              </span>
                              <span className="flex items-center gap-2">
                                <button
                                  type="button"
                                  aria-label="减少数量"
                                  onClick={() => setQtyOf(i, -1)}
                                  className="grid h-6 w-6 place-items-center rounded-full bg-black/[0.06] text-black/50 active:opacity-60"
                                >
                                  <Minus className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                                </button>
                                <span className="w-6 border-y border-black/15 py-0.5 text-center text-[13px] tabular-nums">{q}</span>
                                <button
                                  type="button"
                                  aria-label="增加数量"
                                  onClick={() => setQtyOf(i, 1)}
                                  className="grid h-6 w-6 place-items-center rounded-full bg-black/[0.06] text-black/50 active:opacity-60"
                                >
                                  <Plus className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                                </button>
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {manage ? (
                  <button
                    type="button"
                    onClick={() => showToast('TA 的购物车就别清空啦')}
                    className="mt-2.5 flex w-full items-center justify-center gap-1.5 border-t-[7px] border-[#F5F6F7] py-3 text-[13px] text-[#FF4B33] active:bg-black/[0.02]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" /> 清空购物车
                  </button>
                ) : null}
                <p className="px-4 pb-2 pt-4 text-center text-[11px] text-black/35">TA 加了还没下单的都在这里</p>
              </>
            )}
          </div>

          {/* 底部结算条（非空才显示；v4.9.87 悬浮在 tab 胶囊上方，机主购物车底栏同位法） */}
          {cartRows.length > 0 ? (
            <div className="absolute inset-x-0 bottom-[76px] z-30 flex items-center gap-2.5 border-t border-black/[0.06] bg-white px-4 py-3">
              <button
                type="button"
                onClick={() => setChecked(allChecked ? new Set<number>() : null)}
                className="flex items-center gap-2 active:opacity-70"
              >
                <span className={`grid h-5 w-5 place-items-center rounded-full ${allChecked ? 'bg-[#FFC300]' : 'border border-black/20'}`}>
                  {allChecked ? <Check className="h-3 w-3 text-black/80" strokeWidth={3} aria-hidden="true" /> : null}
                </span>
                <span className="text-[14px] text-black/60">全选</span>
              </button>
              <span className="flex-1" />
              <span className="text-[14px] text-black/75">
                合计: <span className="text-[19px] font-bold text-[#FF4B33]">¥{cartSum.toFixed(2)}</span>
              </span>
              <button
                type="button"
                onClick={() => showToast('TA 的购物车只能看看')}
                className="rounded-full bg-[#FFD100] px-7 py-2 text-[14px] font-semibold text-black/85 active:opacity-85"
              >
                去结算
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        /* ---------- 我的（机主同款：淡黄头 + 会员卡 + 订单区 + 钱包 + 服务宫格） ---------- */
        <div className="thin-scrollbar relative flex h-full w-full flex-col overflow-y-auto overscroll-contain bg-white pb-24">
          {/* 淡黄头部 + 会员卡（渐变自带 pt-[54px] 铺淡黄到 y=0） */}
          <div className="bg-gradient-to-b from-[#FFF8CF] via-[#FFF2A6] to-white px-4 pb-4 pt-[54px]">
            <div className="flex items-center gap-3">
              <span className="h-[54px] w-[54px] shrink-0 overflow-hidden rounded-full bg-white shadow ring-2 ring-white/70">
                {taAvatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={taAvatar} alt={ctx.charName} className="h-full w-full object-cover" />
                ) : (
                  <DefaultAvatar size={54} />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[22px] font-bold text-black/90">{ctx.charName || 'TA'}</p>
                <p className="mt-0.5 truncate text-[12px] text-black/45">美团账号 · TA 的手机</p>
              </div>
              <button
                type="button"
                onClick={() => showToast('TA 的客服就别打啦')}
                className="flex flex-col items-center gap-0.5 active:opacity-60"
              >
                <Headphones className="h-[22px] w-[22px] text-black/80" strokeWidth={1.8} aria-hidden="true" />
                <span className="text-[10px] text-black/60">客服</span>
              </button>
              <button
                type="button"
                onClick={() => showToast('TA 的设置就别动啦')}
                className="relative ml-2 flex flex-col items-center gap-0.5 active:opacity-60"
              >
                <span className="relative">
                  <SettingsIcon className="h-[22px] w-[22px] text-black/80" strokeWidth={1.8} aria-hidden="true" />
                  <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#FF3B30]" />
                </span>
                <span className="text-[10px] text-black/60">设置</span>
              </button>
            </div>

            {/* 会员卡 */}
            <div className="relative mt-3 overflow-hidden rounded-2xl bg-gradient-to-br from-[#FFEF9E] to-[#FFE14D] p-3.5 pb-3">
              <span className="absolute right-0 top-0 rounded-bl-2xl bg-white/85 pb-1.5 pl-4 pr-3 pt-2 text-right">
                <span className="block text-[12px] font-bold leading-tight text-[#5A4200]">会员中心</span>
                <span className="block text-[9px] leading-tight text-[#5A4200]/65">查看8项权益</span>
              </span>
              <p className="mt-0.5 flex items-center gap-1.5 text-left">
                <Star className="h-[19px] w-[19px] text-[#5A4200]" strokeWidth={2} aria-hidden="true" />
                <span className="text-[17px] font-bold text-[#5A4200]">普通会员</span>
                <span className="ml-0.5 flex items-center gap-0.5">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star
                      key={i}
                      className={`h-3 w-3 ${i === 0 ? 'fill-[#8A4B00] text-[#8A4B00]' : 'text-[#5A4200]/35'}`}
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                  ))}
                </span>
              </p>
              <p className="mt-0.5 text-left text-[12px] text-[#5A4200]/75">
                成长值 {(hashOf(ctx.contact.id, 23) % 480) + 20} / 500
              </p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {([
                  [Bike, '惊喜多选1'],
                  [Coins, '酒店积分抵现'],
                  [Wallet, '会员神券包'],
                ] as [LucideIcon, string][]).map(([Icon, l]) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => showToast('TA 的会员权益只能看看')}
                    className="relative rounded-xl bg-white/90 py-2.5 text-center active:opacity-70"
                  >
                    <span className="mx-auto grid h-[24px] w-[24px] place-items-center">
                      <Icon className="h-[24px] w-[24px] text-[#FFA200]" strokeWidth={1.9} aria-hidden="true" />
                    </span>
                    <span className="mt-1 block text-[11px] text-black/80">{l}</span>
                  </button>
                ))}
              </div>
              <div className="mt-2 flex items-center rounded-xl bg-white/45 px-1 py-2">
                {[
                  ['¥12', '外卖大额神券'],
                  ['¥11', '堂食膨胀神券'],
                  ['¥7', '堂食神券'],
                ].map(([p, l], i) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => showToast('TA 的神券就别领啦')}
                    className={`flex flex-1 flex-col items-center ${i > 0 ? 'border-l border-[#5A4200]/10' : ''}`}
                  >
                    <span className="text-[16px] font-bold leading-tight text-[#5A4200]">{p}</span>
                    <span className="mt-0.5 text-[9px] text-[#5A4200]/65">{l}</span>
                  </button>
                ))}
                <div className="ml-0.5 flex flex-col items-center gap-1 border-l border-[#5A4200]/10 pl-2 pr-0.5">
                  <button
                    type="button"
                    onClick={() => showToast('TA 的券就别领啦')}
                    className="text-[10px] font-medium text-[#5A4200] active:opacity-70"
                  >
                    每日领券
                  </button>
                  <button
                    type="button"
                    onClick={() => showToast('TA 的美团只能看看')}
                    className="rounded-full bg-[#FFD100] px-3 py-1 text-[10px] font-semibold text-black/85 active:opacity-80"
                  >
                    去使用
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 功能宫格（收藏/浏览记录/红包卡券/骑手） */}
          <div className="grid grid-cols-4 gap-y-4 px-2 pb-4 pt-1">
            {([
              [Star, '收藏'],
              [Eye, '浏览记录'],
              [Ticket, '红包卡券'],
              [Bike, '骑手'],
            ] as [LucideIcon, string][]).map(([Icon, l]) => (
              <button
                key={l}
                type="button"
                onClick={() => showToast('TA 的美团只能看看')}
                className="flex flex-col items-center gap-1.5 active:opacity-70"
              >
                <Icon className="h-[22px] w-[22px] text-black/75" strokeWidth={1.8} aria-hidden="true" />
                <span className="text-[11px] text-black/70">{l}</span>
              </button>
            ))}
          </div>

          {/* 订单区（v4.9.82 机主令「订单应该显示在我的界面」：点开订单列表页） */}
          <div className="border-t-[7px] border-[#F7F8FA] px-4 py-3.5">
            <p className="text-[16px] font-bold text-black/85">订单</p>
            <div className="mt-3 grid grid-cols-4">
              {([
                [Receipt, '全部订单', '全部' as MtOrdersTab],
                [ClockIcon, '待收货/使用', '待收货/待使用' as MtOrdersTab],
                [MessageCircleMore, '待评价', '评价' as MtOrdersTab],
                [Wallet, '退款售后', '退款/售后' as MtOrdersTab],
              ] as [LucideIcon, string, MtOrdersTab][]).map(([Icon, l, t]) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => openOrders(t)}
                  className="flex flex-col items-center gap-1.5 active:opacity-70"
                >
                  <span className="relative">
                    <Icon className="h-[22px] w-[22px] text-black/75" strokeWidth={1.8} aria-hidden="true" />
                    {t === '全部' && doneRows.length > 0 ? (
                      <span className="absolute -right-2 -top-1 grid h-[15px] min-w-[15px] place-items-center rounded-full bg-[#FF3B30] px-1 text-[9px] font-bold text-white">
                        {doneRows.length}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-[11px] text-black/70">{l}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 钱包区 */}
          <div className="border-t-[7px] border-[#F7F8FA] px-4 py-3.5">
            <div className="flex items-center">
              <p className="text-[16px] font-bold text-black/85">钱包</p>
              <button
                type="button"
                onClick={() => showToast('TA 的钱包就别翻啦')}
                className="ml-auto flex items-center text-[12px] text-black/40"
              >
                查看全部
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-2.5 grid grid-cols-3">
              {([
                ['***', '美团借钱', '随借随还'],
                ['9.98万', '我的卡额度', '免费申领'],
                ['¥3.00', '购药抵扣金', '去激活'],
              ] as const).map(([v, l, sub]) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => showToast('TA 的钱包就别动啦')}
                  className="flex flex-col items-center gap-0.5 active:opacity-70"
                >
                  <span className="text-[16px] font-bold leading-tight text-black/85">{v}</span>
                  <span className="text-[11px] text-black/70">{l}</span>
                  <span className="text-[9px] text-black/35">{sub}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 服务宫格 */}
          <div className="grid grid-cols-4 gap-y-4 border-t-[7px] border-[#F7F8FA] px-2 py-3.5">
            {([
              [MapPin, '地址'],
              [Receipt, '开发票'],
              [Store, '入驻美团'],
              [Plus, '添加商户'],
              [ImageIcon, '商品图片样式'],
              [Timer, '送达速度'],
              [MoreHorizontal, '更多工具'],
            ] as [LucideIcon, string][]).map(([Icon, l]) => (
              <button
                key={l}
                type="button"
                onClick={() => showToast('TA 的美团只能看看')}
                className="flex flex-col items-center gap-1.5 active:opacity-70"
              >
                <span className="flex h-[46px] items-center justify-center">
                  <Icon className="h-[22px] w-[22px] text-black/75" strokeWidth={1.8} aria-hidden="true" />
                </span>
                <span className="text-[11px] text-black/70">{l}</span>
              </button>
            ))}
          </div>

          <p className="py-4 text-center text-[10px] text-black/25">美团 v10.18.0</p>
        </div>
      )}

      {/* 底部 Tab（v4.9.87 真悬浮：absolute 覆盖层，内容从毛玻璃胶囊底下穿过；三 tab 全部可切换——订单列表页与详情页为整页无底栏） */}
      {!ordersOpen ? (
        <nav
          aria-label="TA 的美团导航"
          className="absolute inset-x-0 bottom-0 z-40 px-4 pb-[max(10px,env(safe-area-inset-bottom))] pt-2"
        >
          <div className="flex items-center rounded-[26px] border border-white/60 bg-white/80 py-[7px] shadow-[0_10px_36px_rgba(0,0,0,0.16)] backdrop-blur-2xl backdrop-saturate-150">
            <button
              type="button"
              onClick={() => setTab('home')}
              aria-current={tab === 'home' ? 'page' : undefined}
              className={`flex flex-1 flex-col items-center gap-[4px] rounded-full py-[3px] active:opacity-70 ${tab === 'home' ? 'bg-[#FFC300]/25' : ''}`}
            >
              <House className={`h-[24px] w-[24px] ${tab === 'home' ? 'text-[#FFC300]' : 'text-black/90'}`} strokeWidth={tab === 'home' ? 2.4 : 1.8} aria-hidden="true" />
              <span className={`text-[10px] leading-none ${tab === 'home' ? 'font-semibold text-[#FFA200]' : 'font-medium text-black/75'}`}>首页</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('cart')}
              aria-current={tab === 'cart' ? 'page' : undefined}
              aria-label="购物车"
              className={`flex flex-1 flex-col items-center gap-[4px] rounded-full py-[3px] active:opacity-70 ${tab === 'cart' ? 'bg-[#FFC300]/25' : ''}`}
            >
              <span className="relative">
                <ShoppingCart className={`h-[24px] w-[24px] ${tab === 'cart' ? 'text-[#FFC300]' : 'text-black/90'}`} strokeWidth={tab === 'cart' ? 2.4 : 1.8} aria-hidden="true" />
                {cartRows.length > 0 && tab !== 'cart' ? (
                  <span className="absolute -right-1.5 -top-1 grid h-[15px] min-w-[15px] place-items-center rounded-full bg-[#FF3B30] px-1 text-[9px] font-bold text-white">
                    {cartRows.length}
                  </span>
                ) : null}
              </span>
              <span className={`text-[10px] leading-none ${tab === 'cart' ? 'font-semibold text-[#FFA200]' : 'font-medium text-black/75'}`}>购物车</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('my')}
              aria-current={tab === 'my' ? 'page' : undefined}
              aria-label="我的"
              className={`flex flex-1 flex-col items-center gap-[4px] rounded-full py-[3px] active:opacity-70 ${tab === 'my' ? 'bg-black/[0.06]' : ''}`}
            >
              <span className="relative">
                <span className={`grid h-[24px] w-[24px] place-items-center rounded-full ${tab === 'my' ? 'bg-gradient-to-b from-[#2E2E2E] to-[#0A0A0A]' : 'bg-gradient-to-b from-[#FFE14D] to-[#FFC300]'}`}>
                  <svg viewBox="0 0 24 24" className="h-[24px] w-[24px]" aria-hidden="true">
                    <circle cx="8.8" cy="10" r="1.5" fill={tab === 'my' ? '#FFD100' : '#3A2B00'} />
                    <circle cx="15.2" cy="10" r="1.5" fill={tab === 'my' ? '#FFD100' : '#3A2B00'} />
                    <path
                      d="M7.8 13.8c1.3 1.8 2.7 2.7 4.2 2.7s2.9-.9 4.2-2.7"
                      stroke={tab === 'my' ? '#FFD100' : '#3A2B00'}
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      fill="none"
                    />
                  </svg>
                </span>
                <Crown className="absolute -right-[7px] -top-[6px] h-[13px] w-[13px] text-[#E8A200]" fill="#FFC93A" strokeWidth={1.4} aria-hidden="true" />
              </span>
              <span className={`text-[10px] leading-none ${tab === 'my' ? 'font-semibold text-black/95' : 'font-medium text-black/75'}`}>我的</span>
            </button>
          </div>
        </nav>
      ) : null}

      {toastMsg ? <PeekToast msg={toastMsg} /> : null}
    </div>
  );
}

// ============================================================================
// 淘宝（机主同款五 tab：首页 / 视频 / 消息 / 购物车 / 我的淘宝）
// ============================================================================

/** 金刚区瓦片（色块圆底图标 + 名字） */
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

/** 淘宝「淘」字标（橙底白字圆标） */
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

/* ---------- v4.9.86 本地下单体系（机主令「功能也要一样」）：首页「为你推荐」好物可加购/购买，
   新订单与加购 kv 持久化（phone-peek-tb-extra:{contactId}），订单/购物车视图自动合并 ---------- */

/** kv 容器：新订单（新的在前）/ 新加购的 / 原购物车里已结算掉的商品名 */
interface TbExtra {
  orders: PeekTbItem[];
  cart: PeekTbItem[];
  packDone: string[];
}

function tbExtraKey(contactId: string): string {
  return `phone-peek-tb-extra:${contactId}`;
}

function readTbExtra(contactId: string): TbExtra {
  try {
    const v = kvGet<TbExtra>(tbExtraKey(contactId));
    const list = (x: unknown): PeekTbItem[] =>
      Array.isArray(x)
        ? (x as PeekTbItem[]).filter((it) => it && typeof it.title === 'string').slice(0, 40)
        : [];
    const done = v?.packDone;
    return {
      orders: list(v?.orders).map((o) => ({ ...o, cart: false })),
      cart: list(v?.cart).map((o) => ({ ...o, cart: true })),
      packDone: Array.isArray(done) ? done.filter((s): s is string => typeof s === 'string').slice(0, 60) : [],
    };
  } catch {
    return { orders: [], cart: [], packDone: [] };
  }
}

/** 首页「为你推荐」好物（本地合成：TA 人设味的名字 + 纯 CSS 渐变封面 + 商品名角标） */
interface TbGoods {
  name: string;
  price: string;
  tag: string;
  spec: string;
  desc: string;
  sold: string;
  grad: string;
  icon: LucideIcon;
}
const TB_GOODS: TbGoods[] = [
  { name: '加厚珊瑚绒家居服（可外穿款）', price: '89', tag: '服饰', spec: '奶油白 / M码', desc: '里外都是绒，冬天在家一件搞定', sold: '2.3万', grad: 'from-[#FFD9E6] to-[#FFA8C8]', icon: Shirt },
  { name: '桌面氛围小夜灯（三档暖光）', price: '29.9', tag: '家居', spec: '暖光 / USB供电', desc: '熬夜赶工也要有点暖光陪着', sold: '8600+', grad: 'from-[#FFE9B8] to-[#FFC46B]', icon: Lightbulb },
  { name: '软乎乎云朵抱枕（沙发靠枕）', price: '35', tag: '家居', spec: '45cm / 奶咖色', desc: '午睡搭在肚子上刚刚好', sold: '1.2万', grad: 'from-[#FFE6CC] to-[#FFC59E]', icon: Smile },
  { name: '大容量焖烧保温杯（带茶隔）', price: '49', tag: '家居', spec: '800ml / 雾灰绿', desc: '早八人自带热水的底气', sold: '5400+', grad: 'from-[#D7F2DF] to-[#A9E4BC]', icon: Coffee },
  { name: '懒人豆袋沙发（小户型神器）', price: '199', tag: '家居', spec: '90cm / 燕麦色', desc: '一坐下去就不想起来的那种', sold: '2100+', grad: 'from-[#FFF3D6] to-[#FFE3A0]', icon: Armchair },
  { name: '加绒加厚雪地袜（5双装）', price: '19.9', tag: '服饰', spec: '均码 / 混色装', desc: '冬天脚丫子的救命神器', sold: '4.7万', grad: 'from-[#FFE0EA] to-[#FFB7D2]', icon: Footprints },
  { name: '香薰蜡烛礼盒（助眠款）', price: '59', tag: '美妆', spec: '3味 / 礼盒装', desc: '睡前点一会儿，房间都是安心的味道', sold: '7300+', grad: 'from-[#FFDCD6] to-[#FFAF9E]', icon: Gift },
  { name: '上班族保温饭盒（双层）', price: '39', tag: '家居', spec: '1.5L / 双层带提手', desc: '带饭人中午能吃口热的全靠它', sold: '9800+', grad: 'from-[#FFEFC9] to-[#FFD98F]', icon: Utensils },
  { name: '降噪睡眠耳塞（软硅胶款）', price: '9.9', tag: '数码', spec: '3对 / 附收纳盒', desc: '室友再吵也能睡个好觉', sold: '6.9万', grad: 'from-[#DCEBE4] to-[#B9D8CB]', icon: Headphones },
  { name: '电热暖手宝（充电两用）', price: '25.9', tag: '数码', spec: '5000mAh / 奶白', desc: '冬天口袋里揣着的小暖炉', sold: '3.1万', grad: 'from-[#FFDCDC] to-[#FFAAAA]', icon: Heart },
  { name: '落地衣帽架（免打孔）', price: '69', tag: '家居', spec: '1.5m / 出租屋友好', desc: '出租屋也要有挂衣服的地方', sold: '4400+', grad: 'from-[#EDE7DA] to-[#D8CBB4]', icon: Pin },
  { name: '速干浴巾两条装（抗菌款）', price: '27', tag: '家居', spec: '70x140cm / 燕麦色', desc: '洗完澡三分钟就干爽', sold: '1.8万', grad: 'from-[#E4F3E7] to-[#C2E4C9]', icon: Leaf },
];

type TbTab = 'home' | 'video' | 'msgs' | 'cart' | 'me';
const TB_ORDERS_TABS = ['全部', '待付款', '待发货', '待收货', '待评价', '退款/售后'] as const;
type TbOrdersTab = (typeof TB_ORDERS_TABS)[number];

/** v4.9.87 订单卡店名合成（同一商品永远同店；机主订单卡店头行用） */
const TB_SHOP_TAILS = ['严选旗舰店', '甄选好物店', '品质生活馆', '官方直营店', '好物优选铺'];
function tbShopOf(tag: string, title: string): string {
  return `${tag || '好物'}${TB_SHOP_TAILS[hashOf(title, 7) % TB_SHOP_TAILS.length]}`;
}

/** 视频标题变体（同一商品按 hash 稳定挑一个） */
const TB_VIDEO_KINDS = ['开箱实测', '好物分享', '买家实测', '同类推荐'];

export function PeekTaobaoPage({ ctx }: { ctx: PeekPageCtx }) {
  const { items, cards, busy } = useTbItems(ctx);
  const [toastMsg, showToast] = usePeekToast();
  const [tab, setTab] = useState<TbTab>('home');
  /** 商品详情：view 的下标（null = 列表态） */
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  /** 订单列表页（我的淘宝 → 我的订单点开） */
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [ordersTab, setOrdersTab] = useState<TbOrdersTab>('全部');
  /** v4.9.87 订单页搜索词（机主同款真搜索框，本地过滤商品名/理由） */
  const [tbOrderQ, setTbOrderQ] = useState('');
  /** v4.9.87 订单频道页签（全部订单/购物） */
  const [channel, setChannel] = useState<'all' | 'shop'>('all');
  /** v4.9.87 淘宝订单详情（view 下标；null = 列表态） */
  const [odOpen, setOdOpen] = useState<number | null>(null);
  /** v4.9.86 为你推荐好物详情（TB_GOODS 下标；null = 列表态） */
  const [goodsOpen, setGoodsOpen] = useState<number | null>(null);
  /** 查手机里的新订单 / 新加购（kv 持久化，与 pack.taobao 合并渲染） */
  const [tbExtra, setTbExtra] = useState<TbExtra>({ orders: [], cart: [], packDone: [] });
  useEffect(() => {
    setTbExtra(readTbExtra(ctx.contact.id));
  }, [ctx.contact.id]);
  /** 购物车本地态 */
  const [manage, setManage] = useState(false);
  const [checked, setChecked] = useState<Set<number> | null>(null);
  const [qty, setQty] = useState<Record<number, number>>({});

  const refresh = () => ctx.onRefresh('taobao');
  const ownerName = ctx.ownerName || '机主';

  /** 商品统一视图（kv 新单在前 + pack 订单/购物车 + kv 新加购垫后） */
  const view = useMemo(() => {
    const base = tbViewOf(items, cards, ownerName).filter((it) => !(it.cart && tbExtra.packDone.includes(it.title)));
    return [...tbExtra.orders, ...base, ...tbExtra.cart];
  }, [items, cards, ownerName, tbExtra]);
  /** 订单（已下单）/ 购物车拆分（保留原数组下标供详情页回查） */
  const orderRows = useMemo(() => view.map((it, i) => ({ it, i })).filter(({ it }) => !it.cart), [view]);
  const cartRows = useMemo(() => view.map((it, i) => ({ it, i })).filter(({ it }) => it.cart), [view]);
  const cur = openIdx !== null ? view[openIdx] ?? null : null;
  const curThumb = cur ? tbThumbOf(`${cur.tag} ${cur.title} ${cur.reason}`) : null;
  const CurThumbIcon = curThumb ? curThumb.icon : null;

  const qtyOf = (i: number) => qty[i] ?? 1;
  const setQtyOf = (i: number, d: number) =>
    setQty((q) => ({ ...q, [i]: Math.max(1, (q[i] ?? 1) + d) }));
  const checkedSet = checked ?? new Set(cartRows.map(({ i }) => i));
  const toggleRow = (i: number) =>
    setChecked((prev) => {
      const base = prev ?? new Set(cartRows.map(({ i: k }) => k));
      const next = new Set(base);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  const allChecked = cartRows.length > 0 && checkedSet.size === cartRows.length;
  const cartSum = cartRows
    .filter(({ i }) => checkedSet.has(i))
    .reduce((s, { i, it }) => s + tbRowPrice(it) * qtyOf(i), 0);

  const openOrders = (t: TbOrdersTab) => {
    setOrdersTab(t);
    setOpenIdx(null);
    setOdOpen(null);
    setTbOrderQ('');
    setOrdersOpen(true);
  };

  /** kv 加购条目垫在 view 尾部：结算时按下标区间识别 */
  const baseLen = view.length - tbExtra.cart.length;
  /** 购物车勾选件数 */
  const checkedCount = cartRows.filter(({ i }) => checkedSet.has(i)).length;

  /** 加购好物：写 kv 购物车（结构对齐 pack.taobao 的 PeekTbItem；同款自动累加数量） */
  const addGoodsToCart = (g: TbGoods) => {
    const cart = [...tbExtra.cart];
    const idx = cart.findIndex((c) => c.title === g.name);
    if (idx >= 0) {
      cart[idx] = { ...cart[idx], count: (cart[idx].count ?? 1) + 1 };
    } else {
      cart.push({
        title: g.name,
        reason: '刚加的',
        when: '刚刚',
        tag: g.tag,
        price: g.price,
        spec: g.spec,
        count: 1,
        forOwner: false,
        cart: true,
      });
    }
    const next: TbExtra = { ...tbExtra, cart: cart.slice(-40) };
    setTbExtra(next);
    try {
      kvSet(tbExtraKey(ctx.contact.id), next);
    } catch {
      // kv 写失败不影响界面流程
    }
    showToast('已加入购物车');
  };

  /** 立即购买：直接生成订单（cart:false）进订单列表 */
  const buyGoodsNow = (g: TbGoods) => {
    const order: PeekTbItem = {
      title: g.name,
      reason: '刚下的单',
      when: '刚刚',
      tag: g.tag,
      price: g.price,
      spec: g.spec,
      count: 1,
      forOwner: false,
      cart: false,
    };
    const next: TbExtra = { ...tbExtra, orders: [order, ...tbExtra.orders].slice(0, 40) };
    setTbExtra(next);
    try {
      kvSet(tbExtraKey(ctx.contact.id), next);
    } catch {
      // kv 写失败不影响界面流程
    }
    showToast('下单成功');
    setGoodsOpen(null);
  };

  /** 购物车结算：勾选条目全部变订单、清 kv 购车 → toast */
  const tbCheckout = () => {
    const rows = cartRows.filter(({ i }) => checkedSet.has(i));
    if (rows.length === 0) {
      showToast('先勾选要结算的宝贝');
      return;
    }
    const newOrders: PeekTbItem[] = rows.map(({ it, i }) => ({
      title: it.title,
      reason: it.reason,
      when: '刚刚',
      tag: it.tag,
      price: it.price,
      count: qtyOf(i),
      spec: it.spec ?? '默认',
      forOwner: it.forOwner,
      cart: false,
    }));
    const kvIdx = new Set(rows.filter(({ i }) => i >= baseLen).map(({ i }) => i - baseLen));
    const next: TbExtra = {
      orders: [...newOrders, ...tbExtra.orders].slice(0, 40),
      cart: tbExtra.cart.filter((_, k) => !kvIdx.has(k)),
      packDone: [...tbExtra.packDone, ...rows.filter(({ i }) => i < baseLen).map(({ it }) => it.title)].slice(0, 60),
    };
    setTbExtra(next);
    try {
      kvSet(tbExtraKey(ctx.contact.id), next);
    } catch {
      // kv 写失败不影响界面流程
    }
    setChecked(null);
    setQty({});
    showToast('下单成功');
  };

  /** v4.9.87 「再买一单」：订单商品放回 TA 的购物车（kv 持久化，与加购同一容器） */
  const rebuyTbItem = (it: TbItemView) => {
    const cart = [...tbExtra.cart];
    const idx = cart.findIndex((c) => c.title === it.title);
    if (idx >= 0) {
      cart[idx] = { ...cart[idx], count: (cart[idx].count ?? 1) + (it.count ?? 1) };
    } else {
      cart.push({
        title: it.title,
        reason: it.reason || '刚加的',
        when: '刚刚',
        tag: it.tag,
        price: it.price,
        spec: it.spec,
        count: it.count ?? 1,
        forOwner: it.forOwner,
        cart: true,
      });
    }
    const next: TbExtra = { ...tbExtra, cart: cart.slice(-40) };
    setTbExtra(next);
    try {
      kvSet(tbExtraKey(ctx.contact.id), next);
    } catch {
      // kv 写失败不影响界面流程
    }
    showToast('已将订单商品加入购物车');
  };

  /** v4.9.87 待付款单「继续付款/立即支付」：这一件单独结成订单（kv 购物车移除 / pack 记 packDone） */
  const payTbItem = (i: number) => {
    const it = view[i];
    if (!it || !it.cart) {
      showToast('TA 的淘宝只能看看');
      return;
    }
    const order: PeekTbItem = { ...it, cart: false, when: '刚刚' };
    let next: TbExtra;
    if (i >= baseLen) {
      const k = i - baseLen;
      next = { ...tbExtra, orders: [order, ...tbExtra.orders].slice(0, 40), cart: tbExtra.cart.filter((_, x) => x !== k) };
    } else {
      next = { ...tbExtra, orders: [order, ...tbExtra.orders].slice(0, 40), packDone: [...tbExtra.packDone, it.title].slice(0, 60) };
    }
    setTbExtra(next);
    try {
      kvSet(tbExtraKey(ctx.contact.id), next);
    } catch {
      // kv 写失败不影响界面流程
    }
    setChecked(null);
    setQty({});
    setOdOpen(null);
    showToast('下单成功');
  };

  /** v4.9.87 订单列表行（频道 × 状态胶囊 × 搜索词；全部订单=含购物车，购物=仅已下单） */
  const odRows = useMemo(() => {
    const base = channel === 'shop' ? orderRows : view.map((it, i) => ({ it, i }));
    const q = tbOrderQ.trim().toLowerCase();
    const hit = base.filter(({ it }) => !q || `${it.title} ${it.reason} ${it.spec ?? ''}`.toLowerCase().includes(q));
    if (ordersTab === '待付款') return hit.filter(({ it }) => it.cart);
    if (ordersTab === '全部') return hit;
    return [];
  }, [channel, orderRows, view, tbOrderQ, ordersTab]);

  /** 商品卡（首页瀑布流 / 我的猜你喜欢共用；机主 ProductCard 同款观感） */
  const renderProductCard = (it: TbItemView, i: number) => {
    const thumb = tbThumbOf(`${it.tag} ${it.title} ${it.reason}`);
    const ThumbIcon = thumb.icon;
    return (
      <button
        key={`p-${it.title}-${i}`}
        type="button"
        onClick={() => setOpenIdx(i)}
        aria-label={`查看 ${it.title}`}
        className="mb-2 block w-full break-inside-avoid overflow-hidden rounded-xl bg-white text-left shadow-[0_1px_6px_rgba(0,0,0,0.04)] active:opacity-90"
      >
        <span className={`relative grid aspect-square w-full place-items-center ${thumb.chip}`}>
          <ThumbIcon className="h-12 w-12" strokeWidth={1.3} aria-hidden="true" />
          {it.cart ? (
            <span className="absolute left-1.5 top-1.5 rounded-full bg-black/45 px-1.5 py-0.5 text-[10px] text-white backdrop-blur-sm">
              还在购物车
            </span>
          ) : it.forOwner ? (
            <span className="absolute left-1.5 top-1.5 rounded-[3px] bg-gradient-to-r from-[#FF2D2D] to-[#FF5000] px-1.5 py-0.5 text-[10px] font-bold text-white">
              送你的
            </span>
          ) : null}
        </span>
        <span className="block px-2 pb-2 pt-1.5">
          <span className="line-clamp-2 text-[13px] leading-snug text-black/85">{it.title}</span>
          <span className="mt-1 flex items-baseline gap-1">
            <span className="text-[16px] font-bold text-[#FF5000]">
              <span className="text-[11px]">¥</span>
              {tbRowPrice(it)}
            </span>
            {it.tag ? (
              <span className="shrink-0 rounded-full bg-[#FFE8DA] px-1.5 py-px text-[10px] font-medium text-[#FF5000]">{it.tag}</span>
            ) : null}
          </span>
          <span className="mt-0.5 block truncate text-[10px] text-black/40">{it.reason}</span>
        </span>
      </button>
    );
  };

  /** v4.9.87 订单卡渲染（机主 OrderCard 同款：淘宝徽标+店头行+状态字+74px 图+黑价格+圆角按钮；点开订单详情） */
  const renderTbOrderCard = (it: TbItemView, i: number) => {
    const thumb = tbThumbOf(`${it.tag} ${it.title} ${it.reason}`);
    const ThumbIcon = thumb.icon;
    const price = tbRowPrice(it);
    const qty = it.count ?? 1;
    return (
      <div
        key={`o-${it.title}-${i}`}
        onClick={() => setOdOpen(i)}
        aria-label={`查看订单 ${it.title}`}
        className="cursor-pointer rounded-2xl bg-white px-3.5 py-3 active:bg-black/[0.015]"
      >
        <div className="flex w-full items-center gap-1.5">
          <span className="mr-0.5 inline-block rounded-[3px] bg-[#FF5000] px-1 py-[1px] text-[10px] font-bold leading-none text-white">淘宝</span>
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-black/85">{tbShopOf(it.tag, it.title)}</span>
          {it.cart ? (
            <span className="shrink-0 rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] font-medium text-black/50">购物车</span>
          ) : null}
          <ChevronRight className="h-4 w-4 shrink-0 text-black/30" aria-hidden="true" />
          <span className={`ml-auto shrink-0 text-[13px] ${it.cart ? 'text-[#FF6A1E]' : 'text-black/50'}`}>
            {it.cart ? '待付款 · 催 TA 付款' : '交易成功'}
          </span>
        </div>
        <div className="mt-2.5 flex items-center gap-2.5">
          <span className={`grid h-[74px] w-[74px] shrink-0 place-items-center rounded-lg ${thumb.chip}`}>
            <ThumbIcon className="h-7 w-7" strokeWidth={1.7} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="line-clamp-1 text-[13.5px] leading-5 text-black/85">{it.title}</div>
            <div className="mt-0.5 flex items-center">
              <span className="min-w-0 truncate text-[12px] text-black/40">{it.spec ? `${it.spec}；` : ''}下单 {it.when || '最近'}</span>
            </div>
            <div className="mt-1 text-[11.5px] text-[#FF6A1E]">退货宝 · 假一赔四 · 极速退款</div>
          </div>
        </div>
        <div className="mt-2.5 flex items-center justify-end">
          <span className="text-[12px] text-black/45">
            {it.cart ? '应付' : '实付款'} <span className="text-[16px] font-semibold text-black/85">¥{price}</span>
            <span className="ml-1">共{qty}件</span>
          </span>
        </div>
        <div className="mt-2.5 flex items-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              showToast('TA 的订单就看到这了');
            }}
            className="text-[13px] text-black/50 active:opacity-60"
          >
            更多
          </button>
          <div className="ml-auto flex gap-2">
            {it.cart ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  payTbItem(i);
                }}
                className="rounded-lg bg-gradient-to-r from-[#FF7A21] to-[#FF4400] px-3.5 py-1.5 text-[13px] font-semibold text-white active:opacity-85"
              >
                继续付款
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    showToast('TA 的订单就看到这了');
                  }}
                  className="rounded-lg bg-[#FFF1E6] px-3.5 py-1.5 text-[13px] font-semibold text-[#FF5000] active:opacity-80"
                >
                  确认收货
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    rebuyTbItem(it);
                  }}
                  className="rounded-lg border border-[#FF5000] px-3.5 py-1.5 text-[13px] font-medium text-[#FF5000] active:opacity-70"
                >
                  再买一单
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  /* ---------- 整页商品详情（v4.9.81 落地；返回按钮文案随来源；
     v4.9.83 状态栏统一（截图2）：根不再垫 54px，橙渐变顶栏自带 pt-[54px] 从 y=0 铺满——
     全局状态栏浮在橙色上，不再米白断层） ---------- */
  if (cur && curThumb && CurThumbIcon) {
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#FBF0E3]">
        {/* 橙顶栏（状态栏区同色铺满） */}
        <div className="flex h-11 shrink-0 items-center justify-between bg-gradient-to-b from-[#FF5000] to-[#FF7A21] px-4 pt-[54px]">
          <button
            type="button"
            onClick={() => setOpenIdx(null)}
            aria-label="返回"
            className="flex shrink-0 items-center gap-0.5 text-[16px] font-medium text-white active:opacity-60"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
            <span>返回</span>
          </button>
          <span className="text-[17px] font-semibold text-white">{cur.cart ? '购物车商品' : '商品详情'}</span>
          <span className="w-12 shrink-0" aria-hidden="true" />
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
          {/* 大色块封面 */}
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
            {/* 购物车=TA 的理由全文；已下单=订单普通样式（规格 / 数量 / 下单时间） */}
            {cur.cart ? (
              <div className="mt-3 border-t border-black/[0.05] pt-3">
                <p className="text-[11px] font-medium text-black/40">TA 的理由 / 订单备注</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-black/85">{cur.reason}</p>
                <p className="mt-2 text-right text-[12px] text-black/40">{cur.when || '最近'}</p>
              </div>
            ) : (
              <div className="mt-3 border-t border-black/[0.05] pt-3">
                {cur.spec ? (
                  <p className="text-[13px] text-black/45">
                    规格<span className="ml-3 text-[14px] text-black/80">{cur.spec}</span>
                  </p>
                ) : null}
                <p className={cur.spec ? 'mt-1.5 text-[13px] text-black/45' : 'text-[13px] text-black/45'}>
                  数量<span className="ml-3 text-[14px] text-black/80">共 {cur.count ?? 1} 件</span>
                </p>
                <p className="mt-1.5 text-[13px] text-black/45">
                  下单时间<span className="ml-3 text-[14px] text-black/80">{cur.when || '最近'}</span>
                </p>
              </div>
            )}
          </div>
        </div>
        {/* 底部操作条 */}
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

  /* ---------- v4.9.86 好物详情页（为你推荐商品：渐变大图 + 规格月销 + 加购/立即购买） ---------- */
  if (goodsOpen !== null) {
    const g = TB_GOODS[goodsOpen];
    const GoodsIcon = g.icon;
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#FBF0E3]">
        {/* 橙顶栏（状态栏区同色铺满） */}
        <div className="flex h-11 shrink-0 items-center justify-between bg-gradient-to-b from-[#FF5000] to-[#FF7A21] px-4 pt-[54px]">
          <button
            type="button"
            onClick={() => setGoodsOpen(null)}
            aria-label="返回首页"
            className="flex shrink-0 items-center gap-0.5 text-[16px] font-medium text-white active:opacity-60"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
            <span>返回</span>
          </button>
          <span className="text-[17px] font-semibold text-white">商品详情</span>
          <span className="w-12 shrink-0" aria-hidden="true" />
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
          {/* 渐变大图 + 商品名角标 + 已售角标 */}
          <div className={`relative grid h-[250px] w-full shrink-0 place-items-center bg-gradient-to-br ${g.grad}`}>
            <GoodsIcon className="h-[76px] w-[76px] text-white/80" strokeWidth={1.2} aria-hidden="true" />
            <span className="absolute left-3 top-3 inline-block max-w-[85%] truncate rounded-full bg-black/40 px-2.5 py-1 text-[12px] font-medium text-white backdrop-blur-sm">
              {g.name}
            </span>
            <span className="absolute bottom-3 right-3 rounded-full bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-[#FF5000]">
              已售{g.sold}
            </span>
          </div>
          {/* 标题 + 价格大字 + 规格行 + 月销 + 配送 */}
          <div className="mx-3 mt-3 rounded-2xl bg-white p-4 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
            <div className="flex items-end justify-between gap-3">
              <p className="min-w-0 flex-1 break-words text-[17px] font-bold leading-snug text-black/90">{g.name}</p>
              <p className="shrink-0 text-[28px] font-black leading-none text-[#FF5000]">
                <span className="text-[15px]">¥</span>
                {g.price}
              </p>
            </div>
            <p className="mt-1.5 break-words text-[12.5px] text-black/45">{g.desc}</p>
            <div className="mt-3 border-t border-black/[0.05] pt-3">
              <p className="flex items-center justify-between text-[13px] text-black/45">
                <span>规格</span>
                <span className="text-[14px] text-black/80">{g.spec}</span>
              </p>
              <p className="mt-1.5 flex items-center justify-between text-[13px] text-black/45">
                <span>月销</span>
                <span className="text-[14px] text-black/80">{g.sold}</span>
              </p>
              <p className="mt-1.5 flex items-center justify-between text-[13px] text-black/45">
                <span>配送</span>
                <span className="text-[14px] text-black/80">免运费 · 48小时内发货</span>
              </p>
            </div>
            <p className="mt-3 flex flex-wrap gap-1.5">
              {['七天无理由', '运费险', '假一赔十'].map((s) => (
                <span key={s} className="rounded-full bg-[#FFF1E8] px-2 py-0.5 text-[11px] text-[#FF5000]">
                  {s}
                </span>
              ))}
            </p>
          </div>
        </div>
        {/* 底部双按钮（加入购物车 / 立即购买） */}
        <div className="relative z-20 shrink-0 border-t border-black/[0.06] bg-white px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              data-testid="peek-tb-addcart"
              onClick={() => addGoodsToCart(g)}
              className="h-10 flex-1 rounded-full border-[1.6px] border-[#FF5000] text-[15px] font-medium text-[#FF5000] active:opacity-75"
            >
              加入购物车
            </button>
            <button
              type="button"
              data-testid="peek-tb-buy"
              onClick={() => buyGoodsNow(g)}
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

  /* ---------- v4.9.87 整页淘宝订单详情（机主 OrderDetailPage 同款：磨砂顶栏 + 状态段 +
     店铺商品卡 + 应付款卡 + 悬浮磨砂底栏；不再复用商品详情页） ---------- */
  const odCur = odOpen !== null ? view[odOpen] ?? null : null;
  if (odCur) {
    const it = odCur;
    const thumb = tbThumbOf(`${it.tag} ${it.title} ${it.reason}`);
    const ThumbIcon = thumb.icon;
    const price = tbRowPrice(it);
    const qty = it.count ?? 1;
    const shop = tbShopOf(it.tag, it.title);
    const orderNo = `TB${(hashOf(it.title, 73) % 1_000_000_000).toString().padStart(9, '0')}`;
    const rawCity =
      ctx.pack.weather?.city && ctx.pack.weather.city !== 'TA 的城市'
        ? ctx.pack.weather.city
        : 'TA 的城市';
    const addr = `${rawCity} · ${ctx.charName || 'TA'} 常用的收货地址`;
    const maskedPhone = `139****${1000 + (hashOf(ctx.contact.id, 67) % 9000)}`;
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#f4f4f4]">
        {/* 磨砂顶栏（返回 + 状态标题 + 更多） */}
        <div className="sticky top-0 z-30 shrink-0 bg-white/80 px-3 pt-[54px] text-black/90 backdrop-blur-2xl backdrop-saturate-150">
          <div className="flex h-12 items-center gap-2">
            <button
              type="button"
              onClick={() => setOdOpen(null)}
              aria-label="返回订单列表"
              className="grid h-9 w-9 place-items-center rounded-full active:bg-black/5"
            >
              <ArrowLeft className="h-[22px] w-[22px]" strokeWidth={2.2} aria-hidden="true" />
            </button>
            <span className="flex-1 truncate text-center text-[17px] font-semibold">{it.cart ? '待支付' : '交易成功'}</span>
            <button
              type="button"
              aria-label="更多操作"
              onClick={() => showToast('TA 的订单就看到这了')}
              className="grid h-9 w-9 place-items-center rounded-full active:bg-black/5"
            >
              <MoreHorizontal className="h-[20px] w-[20px] text-black/75" strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-24">
          {it.cart ? (
            /* 待支付：30 分钟支付提示 + 送货地址 */
            <div className="bg-white px-4 pb-3.5 pt-4">
              <div className="flex items-center gap-2">
                <Truck className="h-5 w-5 shrink-0 text-[#00B578]" strokeWidth={2.1} aria-hidden="true" />
                <span className="text-[15px] font-semibold text-[#FF6A1E]">请在30分钟内完成支付</span>
              </div>
              <div className="my-1 ml-2 h-6 w-px border-l border-dashed border-black/15" aria-hidden="true" />
              <div className="flex items-center gap-2">
                <MapPin className="h-5 w-5 shrink-0 text-black/75" strokeWidth={2.1} aria-hidden="true" />
                <span className="min-w-0 truncate text-[15px] font-semibold text-black/85">送至 {addr}</span>
              </div>
              <div className="mt-1 pl-7 text-[13px] text-black/45">
                {ctx.charName || 'TA'} {maskedPhone}
                <span className="ml-1.5 rounded border border-black/10 px-1 py-px text-[10px] text-black/40">号码保护中</span>
              </div>
            </div>
          ) : (
            <>
              {/* 交易成功：绿色状态行 + 收货地址块 */}
              <div className="bg-white px-4 pb-3.5 pt-4">
                <p className="text-[16px] font-semibold text-[#00B578]">交易成功 · 感谢你在淘宝购物</p>
              </div>
              <div className="mt-2 flex items-start gap-2.5 bg-white px-4 py-3.5">
                <MapPin className="mt-1 h-[18px] w-[18px] shrink-0 text-black/80" strokeWidth={2.1} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[16px] font-semibold text-black/90">{addr}</div>
                  <div className="mt-1 flex items-center gap-1.5 text-[13px] text-black/50">
                    <span className="truncate">{ctx.charName || 'TA'} {maskedPhone}</span>
                    <span className="shrink-0 rounded border border-black/10 px-1 py-px text-[10px] text-black/40">号码保护中</span>
                  </div>
                </div>
              </div>
            </>
          )}
          {/* 店铺 + 商品卡（店头行 + 商品行 + 退货宝服务行） */}
          <div className="mt-2 bg-white px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${thumb.chip}`}>
                <ThumbIcon className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-semibold text-black/85">{shop}</div>
                <div className="mt-0.5 text-[11px] text-black/35">平均2天退款</div>
              </div>
              <button
                type="button"
                onClick={() => showToast('TA 的小店就别逛啦')}
                className="flex shrink-0 items-center text-[13px] text-black/50 active:opacity-70"
              >
                进店逛逛
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-2.5 flex gap-2.5">
              <span className={`grid h-[74px] w-[74px] shrink-0 place-items-center rounded-lg ${thumb.chip}`}>
                <ThumbIcon className="h-8 w-8" strokeWidth={1.5} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex gap-2">
                  <span className="line-clamp-1 min-w-0 flex-1 text-[13.5px] leading-5 text-black/85">{it.title}</span>
                  <span className="shrink-0 text-[13.5px] leading-5 text-black/70">¥{price}</span>
                </div>
                <div className="mt-0.5 flex items-center">
                  <span className="min-w-0 truncate text-[12px] text-black/40">{it.spec || '默认规格'}</span>
                  <span className="ml-auto shrink-0 text-[12px] text-black/40">x{qty}</span>
                </div>
                <div className="mt-1 text-[11.5px] text-[#FF6A1E]">退货宝 · 假一赔四 · 极速退款</div>
              </div>
            </div>
          </div>
          {/* 应付款 / 实付款卡 */}
          <div className="mt-2 bg-white px-4 py-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-semibold text-black/85">{it.cart ? '需付款' : '实付款'}</span>
              <span className="text-[20px] font-semibold text-[#FF4400]">¥{price}</span>
            </div>
            <div className="mt-1.5 text-[12px] text-black/40">共{qty}件 · 下单时间 {it.when || '最近'}</div>
          </div>
          {/* 订单信息卡 */}
          <div className="mt-2 space-y-2.5 bg-white px-4 py-3.5 text-[13px]">
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-black/45">订单编号</span>
              <span className="min-w-0 truncate text-black/70">{orderNo}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-black/45">下单时间</span>
              <span className="min-w-0 truncate text-black/70">{it.when || '最近'}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-black/45">订单保障</span>
              <span className="flex min-w-0 items-center text-black/55">
                <span className="truncate">凭据：今日下单交易快照</span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-black/25" aria-hidden="true" />
              </span>
            </div>
          </div>
        </div>
        {/* 悬浮磨砂底栏（待支付=立即支付；交易成功=更多+再买一单） */}
        <div className="absolute inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t border-black/[0.06] bg-white/95 px-4 pb-6 pt-2 backdrop-blur-md">
          {it.cart ? (
            <button
              type="button"
              onClick={() => payTbItem(odOpen as number)}
              className="h-10 flex-1 rounded-xl bg-gradient-to-r from-[#FF7A21] to-[#FF4400] text-[15px] font-bold text-white active:opacity-85"
            >
              立即支付
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => showToast('TA 的订单就看到这了')}
                className="flex w-11 shrink-0 flex-col items-center gap-0.5 active:opacity-60"
              >
                <MoreHorizontal className="h-[20px] w-[20px] rounded-full bg-black/[0.05] p-0.5 text-black/70" strokeWidth={2.2} aria-hidden="true" />
                <span className="text-[10px] text-black/50">更多</span>
              </button>
              <button
                type="button"
                onClick={() => rebuyTbItem(it)}
                className="ml-auto rounded-lg border border-[#FF5000] px-3.5 py-1.5 text-[13px] font-medium text-[#FF5000] active:opacity-70"
              >
                再买一单
              </button>
            </>
          )}
        </div>
        {toastMsg ? <PeekToast msg={toastMsg} /> : null}
      </div>
    );
  }

  /* ---------- 主界面（五 tab + 订单列表页）
     v4.9.87 底部 tab 真悬浮（机主令「底部tab没有悬浮，后面有背景」）：nav 改 absolute 覆盖层，
     根不再铺品牌底也不再垫 54px——各页头部自带 pt-[54px] 把品牌色铺到物理屏顶（y=0），
     内容区滚到毛玻璃胶囊底下（pb-24 兜底），胶囊后面不再有实心条 */
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#f4f4f4]">
      {ordersOpen ? (
        /* ---------- 订单列表页（机主 OrdersPage 同款：磨砂吸顶 + 真搜索 + 频道页签 + 状态胶囊 + 订单卡） ---------- */
        <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden">
          {/* 磨砂吸顶头部（返回 + 订单搜索 + 工具/更多） */}
          <div className="sticky top-0 z-30 shrink-0 bg-[#f4f4f4]/85 pt-[58px] backdrop-blur-2xl backdrop-saturate-150">
            <div className="flex items-center gap-2 px-3">
              <button
                type="button"
                onClick={() => setOrdersOpen(false)}
                aria-label="返回我的淘宝"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full active:bg-black/5"
              >
                <ArrowLeft className="h-[22px] w-[22px] text-black/80" strokeWidth={2.2} aria-hidden="true" />
              </button>
              {/* 真搜索框（本地按商品名/理由过滤订单列表） */}
              <div className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-full bg-white px-3">
                <Search className="h-4 w-4 shrink-0 text-black/30" strokeWidth={2.2} aria-hidden="true" />
                <input
                  value={tbOrderQ}
                  onChange={(e) => setTbOrderQ(e.target.value)}
                  placeholder="搜索订单"
                  maxLength={20}
                  aria-label="搜索订单"
                  className="min-w-0 flex-1 bg-transparent text-[14px] text-black/80 outline-none placeholder:text-black/30"
                />
              </div>
              <button
                type="button"
                aria-label="订单工具"
                onClick={() => showToast('TA 的订单就这些了')}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full active:bg-black/5"
              >
                <LayoutGrid className="h-[19px] w-[19px] text-black/75" strokeWidth={2} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="更多"
                onClick={() => showToast('TA 的订单就这些了')}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full active:bg-black/5"
              >
                <MoreHorizontal className="h-[20px] w-[20px] text-black/75" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
            {/* 频道页签（全部订单 / 购物） */}
            <div className="mt-1 flex items-center gap-5 px-4">
              {([
                { id: 'all', label: '全部订单' },
                { id: 'shop', label: '购物' },
              ] as const).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setChannel(c.id)}
                  className={`relative shrink-0 pb-2 text-[16px] ${channel === c.id ? 'font-semibold text-black/90' : 'text-black/50'}`}
                >
                  {c.label}
                  {channel === c.id ? (
                    <span className="absolute inset-x-1 bottom-0 h-[3px] rounded-full bg-[#FF5000]" aria-hidden="true" />
                  ) : null}
                </button>
              ))}
            </div>
            {/* 状态筛选胶囊（全部/待付款/待发货/待收货/待评价/退款售后） */}
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-3 pb-2.5 pt-1.5">
              {TB_ORDERS_TABS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setOrdersTab(t)}
                  aria-current={ordersTab === t ? 'page' : undefined}
                  className={`h-8 shrink-0 rounded-full px-3.5 text-[13px] ${
                    ordersTab === t ? 'bg-[#FFE8DA] font-medium text-[#FF5000]' : 'bg-white text-black/60'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          {/* 订单卡列表（机主同款：无影白卡 + 状态字 + 黑价格 + 圆角按钮；点开订单详情） */}
          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
            {busy && view.length === 0 ? (
              <p className="flex items-center justify-center gap-1.5 py-6 text-[12px] text-black/40">
                <RefreshCw className="h-4 w-4 animate-spin text-[#FF5000]" aria-hidden="true" />
                AI 正在翻订单…
              </p>
            ) : odRows.length === 0 ? (
              <div className="grid place-items-center bg-white py-16">
                <ShoppingBag className="h-12 w-12 text-black/10" strokeWidth={1.6} aria-hidden="true" />
                <div className="mt-3 text-[15px] text-black/45">{tbOrderQ.trim() ? '没有找到相关订单' : '暂无相关订单'}</div>
              </div>
            ) : (
              <div className="space-y-2 px-2 pt-1">
                {odRows.map(({ it, i }) => renderTbOrderCard(it, i))}
              </div>
            )}
          </div>
        </div>
      ) : tab === 'home' ? (
        /* ---------- 首页（奶油肉粉头（第八轮机主同款）+ 金刚区 + 运营双卡 + 商品瀑布流） ---------- */
        <>
          {/* 奶油底品牌头（机主同款 bg-[#FDF2E6]：黑字频道 tab + 选中橙字 + 橙色微笑弧；
              自带 pt-[54px] 把奶油色铺到 y=0） */}
          <div className="relative shrink-0 bg-[#FDF2E6] px-1 pb-2 pt-[54px]">
            <div className="flex items-end pt-1">
              <button
                type="button"
                onClick={ctx.onBack}
                aria-label="返回 TA 的主屏幕"
                className="mb-1 ml-2 mr-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full active:bg-black/5"
              >
                <ArrowLeft className="h-[21px] w-[21px] text-black/80" strokeWidth={2.3} aria-hidden="true" />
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
                      className={`relative shrink-0 pb-2 text-[18px] font-semibold transition-colors ${active ? 'text-[#FF5000]' : 'text-black/85'}`}
                    >
                      {t}
                      {active ? (
                        <svg viewBox="0 0 26 7" className="absolute bottom-0 left-1/2 h-[6px] w-[26px] -translate-x-1/2" aria-hidden="true">
                          <path d="M2 1.2 Q13 7.6 24 1.2" stroke="#FF5000" strokeWidth="2.4" fill="none" strokeLinecap="round" />
                        </svg>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                aria-label="换一批 TA 的淘宝"
                disabled={busy}
                onClick={refresh}
                className="absolute right-2 top-[56px] z-10 grid h-9 w-9 place-items-center rounded-full text-black/80 active:bg-black/5 disabled:opacity-60"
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

          {/* 内容区（奶油底：金刚区 + 页点 + 运营双卡 + 商品瀑布流；pb-24 兜底让内容滚到悬浮 tab 胶囊底下） */}
          <div className="no-scrollbar relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#FBF0E3] pb-24">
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
            {/* 页点 */}
            <div aria-hidden="true" className="mt-1.5 flex justify-center gap-1">
              <span className="h-[3.5px] w-[9px] rounded-full bg-[#FF5000]" />
              <span className="h-[3.5px] w-[9px] rounded-full bg-black/15" />
            </div>

            {/* 运营位双卡（领券中心 / 百亿补贴） */}
            <div className="grid grid-cols-2 gap-2 px-2 pt-2.5">
              <button
                type="button"
                onClick={() => showToast('TA 的券就别领啦')}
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

            {/* 商品瀑布流（v4.9.82 机主令「东西该放哪放哪」：首页不再堆购物车/订单两区） */}
            {busy && view.length === 0 ? (
              <>
                <p className="flex items-center justify-center gap-1.5 py-3 text-[12px] text-black/40">
                  <RefreshCw className="h-4 w-4 animate-spin text-[#FF5000]" aria-hidden="true" />
                  AI 正在翻 TA 的购物车和订单…
                </p>
                <div className="columns-2 gap-2 px-2 pb-2">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="mb-2 break-inside-avoid overflow-hidden rounded-xl bg-white p-2 shadow-[0_1px_6px_rgba(0,0,0,0.04)]">
                      <span className="block aspect-square w-full animate-pulse rounded-lg bg-black/[0.05]" />
                      <span className="mt-2 block h-4 w-2/3 animate-pulse rounded bg-black/[0.06]" />
                      <span className="mt-1.5 block h-3 w-1/3 animate-pulse rounded bg-black/[0.05]" />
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
                <p className="px-4 pb-1.5 pt-3 text-[13px] font-bold text-black/75">为你推荐 · TA 在逛的</p>
                <div className="columns-2 gap-2 px-2 pb-2">
                  {view.map((it, i) => renderProductCard(it, i))}
                </div>
              </>
            )}

            {/* v4.9.86 为你推荐（本地合成好物瀑布流：点开详情可加购/立即购买） */}
            <p className="flex items-baseline gap-2 px-4 pb-1.5 pt-3 text-[13px] font-bold text-black/75">
              为你推荐
              <span className="text-[11px] font-normal text-black/35">按 TA 的口味挑的</span>
            </p>
            <div className="columns-2 gap-2 px-2 pb-2">
              {TB_GOODS.map((g, i) => {
                const GoodsIcon = g.icon;
                return (
                  <button
                    key={g.name}
                    type="button"
                    data-testid={`peek-tb-goods-${i}`}
                    onClick={() => setGoodsOpen(i)}
                    aria-label={`查看 ${g.name}`}
                    className="mb-2 block w-full break-inside-avoid overflow-hidden rounded-xl bg-white text-left shadow-[0_1px_6px_rgba(0,0,0,0.04)] active:opacity-90"
                  >
                    <span className={`relative grid aspect-square w-full place-items-center bg-gradient-to-br ${g.grad}`}>
                      <GoodsIcon className="h-12 w-12 text-white/75" strokeWidth={1.3} aria-hidden="true" />
                      <span className="absolute inset-x-1.5 bottom-1.5 truncate rounded-md bg-black/40 px-1.5 py-0.5 text-[10px] text-white backdrop-blur-sm">
                        {g.name}
                      </span>
                    </span>
                    <span className="block px-2 pb-2 pt-1.5">
                      <span className="line-clamp-2 text-[13px] leading-snug text-black/85">{g.name}</span>
                      <span className="mt-1 flex items-baseline gap-1">
                        <span className="text-[16px] font-bold text-[#FF5000]">
                          <span className="text-[11px]">¥</span>
                          {g.price}
                        </span>
                        <span className="ml-auto shrink-0 text-[10px] text-black/40">已售{g.sold}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      ) : tab === 'video' ? (
        /* ---------- 视频（商品变出的短视频卡；点开对应商品详情） ---------- */
        <div className="thin-scrollbar relative flex h-full w-full flex-col overflow-y-auto overscroll-contain bg-[#F4F4F4] pb-24">
          <div className="flex shrink-0 items-center gap-2 bg-[#F4F4F4] px-4 pb-2 pt-[54px]">
            <p className="text-[22px] font-bold text-black/90">视频</p>
            <span className="text-[12px] text-black/40">TA 刷过的开箱和好物</span>
          </div>
          {busy && view.length === 0 ? (
            <p className="flex items-center justify-center gap-1.5 py-8 text-[12px] text-black/40">
              <RefreshCw className="h-4 w-4 animate-spin text-[#FF5000]" aria-hidden="true" />
              AI 正在翻 TA 的足迹…
            </p>
          ) : view.length === 0 ? (
            <p className="py-10 text-center text-[14px] text-black/40">TA 很少刷淘宝视频，购物车倒是塞了不少</p>
          ) : (
            <div className="columns-2 gap-2 px-2">
              {view.map((it, i) => {
                const thumb = tbThumbOf(`${it.tag} ${it.title} ${it.reason}`);
                const ThumbIcon = thumb.icon;
                const kind = TB_VIDEO_KINDS[hashOf(it.title, 29) % TB_VIDEO_KINDS.length];
                const plays = 1000 + (hashOf(`${it.title}v`, 37) % 90000);
                const mins = 1 + (hashOf(it.title, 41) % 8);
                const secs = hashOf(it.title, 43) % 60;
                return (
                  <button
                    key={`v-${it.title}-${i}`}
                    type="button"
                    onClick={() => setOpenIdx(i)}
                    aria-label={`查看视频对应的 ${it.title}`}
                    className="mb-2 block w-full break-inside-avoid overflow-hidden rounded-xl bg-white text-left shadow-[0_1px_6px_rgba(0,0,0,0.04)] active:opacity-90"
                  >
                    <span className={`relative grid aspect-[4/5] w-full place-items-center ${thumb.chip}`}>
                      <ThumbIcon className="h-10 w-10 opacity-70" strokeWidth={1.4} aria-hidden="true" />
                      <span className="absolute inset-0 grid place-items-center">
                        <Play className="h-8 w-8 text-white/90 drop-shadow-[0_2px_6px_rgba(0,0,0,0.35)]" fill="white" strokeWidth={1} aria-hidden="true" />
                      </span>
                      <span className="absolute bottom-1.5 right-1.5 rounded bg-black/50 px-1 py-0.5 text-[10px] tabular-nums text-white">
                        {mins}:{String(secs).padStart(2, '0')}
                      </span>
                    </span>
                    <span className="block px-2 pb-2 pt-1.5">
                      <span className="line-clamp-2 text-[13px] font-medium leading-snug text-black/85">
                        「{it.title}」{kind}
                      </span>
                      <span className="mt-1 flex items-center gap-1 text-[10px] text-black/40">
                        <span className="h-3.5 w-3.5 shrink-0 rounded-full bg-[#FF5000]/15" aria-hidden="true" />
                        <span className="truncate">{countShort(plays)}次播放 · {it.when || '最近'}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : tab === 'msgs' ? (
        /* ---------- 消息（物流助手 / 购物车提醒；点开对应商品详情） ---------- */
        <div className="thin-scrollbar relative flex h-full w-full flex-col overflow-y-auto overscroll-contain bg-[#F4F4F4] pb-24">
          <div className="flex shrink-0 items-center gap-2 bg-[#F4F4F4] px-4 pb-2 pt-[54px]">
            <p className="text-[22px] font-bold text-black/90">消息</p>
            <span className="text-[12px] text-black/40">{view.length > 0 ? `${view.length}条动态` : '暂无消息'}</span>
          </div>
          {busy && view.length === 0 ? (
            <p className="flex items-center justify-center gap-1.5 py-8 text-[12px] text-black/40">
              <RefreshCw className="h-4 w-4 animate-spin text-[#FF5000]" aria-hidden="true" />
              AI 正在翻 TA 的消息…
            </p>
          ) : view.length === 0 ? (
            <p className="py-10 text-center text-[14px] text-black/40">TA 的淘宝消息静悄悄的</p>
          ) : (
            <div className="space-y-2 px-2">
              {view.map((it, i) => (
                <button
                  key={`m-${it.title}-${i}`}
                  type="button"
                  onClick={() => setOpenIdx(i)}
                  aria-label={`查看 ${it.title} 的消息`}
                  className="flex w-full items-center gap-2.5 rounded-2xl bg-white px-3.5 py-3 text-left shadow-[0_1px_6px_rgba(0,0,0,0.04)] active:bg-black/[0.015]"
                >
                  <span className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-[#FF5000]/10">
                    {it.cart ? (
                      <ShoppingCart className="h-5 w-5 text-[#FF5000]" strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <Truck className="h-5 w-5 text-[#FF5000]" strokeWidth={2} aria-hidden="true" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="min-w-0 truncate text-[14px] font-semibold text-black/85">
                        {it.cart ? '购物车提醒' : '物流助手'}
                      </span>
                      <span className="ml-auto shrink-0 text-[11px] text-black/35">{it.when || '最近'}</span>
                      {i === 0 ? <span className="h-2 w-2 shrink-0 rounded-full bg-[#FF4400]" aria-hidden="true" /> : null}
                    </span>
                    <span className="mt-0.5 block truncate text-[12.5px] text-black/55">
                      {it.cart
                        ? `您关注的「${it.title}」还在购物车里，TA 一直没舍得下单`
                        : `您购买的「${it.title}」已发货，正在派送途中，记得提醒 TA 收货`}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'cart' ? (
        /* ---------- 购物车（机主同款：勾选/数量/结算条） ---------- */
        <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#F4F4F4]">
          {/* 顶栏（机主同款：购物车(N) + 管理；自带 pt-[54px] 铺白到 y=0） */}
          <div className="flex shrink-0 items-center bg-white px-3 pb-2.5 pt-[54px] ring-1 ring-black/[0.04]">
            <span className="text-[20px] font-bold text-black/90">
              购物车
              {cartRows.length > 0 ? <span className="ml-1.5 align-[1px] text-[13px] font-normal text-black/40">({cartRows.length})</span> : null}
            </span>
            <span className="flex-1" />
            {cartRows.length > 0 ? (
              <button
                type="button"
                onClick={() => setManage((m) => !m)}
                className="shrink-0 text-[14px] text-black/60 active:opacity-60"
              >
                {manage ? '完成' : '管理'}
              </button>
            ) : null}
          </div>

          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto pb-32">
            {cartRows.length === 0 ? (
              busy ? (
                <p className="flex items-center justify-center gap-1.5 py-12 text-[12px] text-black/40">
                  <RefreshCw className="h-4 w-4 animate-spin text-[#FF5000]" aria-hidden="true" />
                  AI 正在翻 TA 的购物车…
                </p>
              ) : (
                <div className="py-12 text-center">
                  <p className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-black/[0.05]">
                    <ShoppingBag className="h-7 w-7 text-black/25" strokeWidth={1.8} aria-hidden="true" />
                  </p>
                  <p className="mt-3 text-[14px] text-black/45">TA 的购物车空空的，想买的都在首页瀑布流里</p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={refresh}
                    className="mt-4 rounded-full bg-gradient-to-r from-[#FF7A21] to-[#FF4400] px-7 py-2.5 text-[14px] font-medium text-white active:opacity-85 disabled:opacity-50"
                  >
                    换一批让 AI 再翻翻
                  </button>
                </div>
              )
            ) : (
              <>
                {/* 店铺分组行（机主同款：店名行 + 商品行） */}
                <div className="mt-2 rounded-t-2xl bg-white px-3.5 pb-3 pt-3">
                  <button
                    type="button"
                    onClick={() => showToast('TA 关注的店铺就别进啦')}
                    className="flex w-full items-center gap-1.5 text-left active:opacity-70"
                  >
                    <TaLogoMark size={20} />
                    <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-black/85">
                      {ctx.charName || 'TA'} 常逛的小店
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-black/30" aria-hidden="true" />
                  </button>
                  {cartRows.map(({ it, i }, k) => {
                    const thumb = tbThumbOf(`${it.tag} ${it.title} ${it.reason}`);
                    const ThumbIcon = thumb.icon;
                    const on = checkedSet.has(i);
                    const q = qtyOf(i);
                    return (
                      <div key={`cr-${it.title}-${i}`} className={`flex items-center gap-2.5 py-3 ${k > 0 ? 'border-t border-black/[0.04]' : ''}`}>
                        <button
                          type="button"
                          aria-label={on ? '取消选择' : '选择'}
                          onClick={() => toggleRow(i)}
                          className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${on ? 'bg-[#FF5000]' : 'border border-black/20'}`}
                        >
                          {on ? <Check className="h-3 w-3 text-white" strokeWidth={3} aria-hidden="true" /> : null}
                        </button>
                        <button
                          type="button"
                          aria-label={`查看 ${it.title}`}
                          onClick={() => setOpenIdx(i)}
                          className={`grid h-[74px] w-[74px] shrink-0 place-items-center rounded-lg ${thumb.chip}`}
                        >
                          <ThumbIcon className="h-7 w-7" strokeWidth={1.7} aria-hidden="true" />
                        </button>
                        <div className="flex min-w-0 flex-1 flex-col self-stretch">
                          <button type="button" onClick={() => setOpenIdx(i)} className="text-left">
                            <p className="line-clamp-2 text-[13.5px] leading-5 text-black/85">{it.title}</p>
                          </button>
                          {it.tag ? <p className="mt-0.5 line-clamp-1 text-[11px] text-black/40">{it.tag}</p> : null}
                          {manage ? (
                            <button
                              type="button"
                              onClick={() => showToast('不许删 TA 想买的')}
                              className="mt-1 w-fit rounded-full border border-[#FF4B33]/40 px-2.5 py-0.5 text-[11px] text-[#FF4B33] active:bg-black/5"
                            >
                              删除
                            </button>
                          ) : null}
                          <div className="mt-auto flex items-center justify-between">
                            <span className="text-[16px] font-bold text-[#FF5000]">
                              <span className="text-[11px]">¥</span>
                              {tbRowPrice(it)}
                            </span>
                            <span className="flex items-center gap-2">
                              <button
                                type="button"
                                aria-label="减少数量"
                                onClick={() => setQtyOf(i, -1)}
                                className="grid h-6 w-6 place-items-center rounded-full bg-black/[0.06] text-black/50 active:opacity-60"
                              >
                                <Minus className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                              </button>
                              <span className="w-6 border-y border-black/15 py-0.5 text-center text-[13px] tabular-nums">{q}</span>
                              <button
                                type="button"
                                aria-label="增加数量"
                                onClick={() => setQtyOf(i, 1)}
                                className="grid h-6 w-6 place-items-center rounded-full bg-black/[0.06] text-black/50 active:opacity-60"
                              >
                                <Plus className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                              </button>
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="px-4 pb-2 pt-4 text-center text-[11px] text-black/35">TA 加了还没舍得买的都在这里</p>
              </>
            )}
          </div>

          {/* 底部结算条（v4.9.87 悬浮在 tab 胶囊上方，机主购物车底栏同位法） */}
          {cartRows.length > 0 ? (
            <div className="absolute inset-x-0 bottom-[72px] z-30 flex items-center gap-2.5 border-t border-black/[0.06] bg-white px-4 py-3">
              <button
                type="button"
                onClick={() => setChecked(allChecked ? new Set<number>() : null)}
                className="flex items-center gap-2 active:opacity-70"
              >
                <span className={`grid h-5 w-5 place-items-center rounded-full ${allChecked ? 'bg-[#FF5000]' : 'border border-black/20'}`}>
                  {allChecked ? <Check className="h-3 w-3 text-white" strokeWidth={3} aria-hidden="true" /> : null}
                </span>
                <span className="text-[14px] text-black/60">全选</span>
              </button>
              <span className="flex-1" />
              <span className="text-[14px] text-black/75">
                合计: <span className="text-[19px] font-bold text-[#FF5000]">¥{cartSum.toFixed(2)}</span>
              </span>
              <button
                type="button"
                data-testid="peek-tb-checkout"
                onClick={tbCheckout}
                aria-label={`结算${checkedCount}件`}
                className="rounded-full bg-gradient-to-r from-[#FF7A21] to-[#FF4400] px-7 py-2 text-[14px] font-semibold text-white active:opacity-85"
              >
                结算({checkedCount})
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        /* ---------- 我的淘宝（机主同款：奶油粉头 + 消费明细 + 订单宫格 + 猜你喜欢） ---------- */
        <div className="thin-scrollbar relative flex h-full w-full flex-col overflow-y-auto overscroll-contain bg-[#f4f4f4] pb-24">
          {/* 奶油粉头（渐变自带 pt-[54px] 铺奶油粉到 y=0） */}
          <div className="bg-gradient-to-b from-[#FCDBC4] via-[#FDE3D2] to-[#FBEDE2] px-4 pb-4 pt-[54px]">
            <div className="flex items-center gap-3">
              <span className="h-14 w-14 shrink-0 overflow-hidden rounded-full border-2 border-[#FF7A2E]/70 bg-white/60">
                {(() => {
                  const av = avatarFor(ctx.contact, 'wx') ?? avatarFor(ctx.contact, 'sms') ?? ctx.contact.avatar;
                  return av ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={av} alt={ctx.charName} className="h-full w-full object-cover" draggable={false} />
                  ) : (
                    <span className="grid h-full w-full place-items-center text-[20px] font-bold text-[#B4632A]">
                      {(ctx.charName || 'T').slice(0, 1)}
                    </span>
                  );
                })()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[19px] font-bold text-black/90">{ctx.charName || 'TA'}</div>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <span className="rounded bg-gradient-to-r from-[#8A4D16] to-[#A56428] px-1.5 py-[1px] text-[10px] font-bold text-[#FFE3C2]">青铜会员</span>
                  <span className="text-[11px] text-black/55">{2 + (hashOf(ctx.contact.id, 47) % 6)}家关注店铺</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => showToast('TA 的收货地址就别翻啦')}
                className="flex flex-col items-center gap-0.5 text-black/80 active:opacity-60"
              >
                <MapPin className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
                <span className="text-[10px]">地址</span>
              </button>
              <button
                type="button"
                onClick={() => showToast('TA 的客服就别打啦')}
                className="flex flex-col items-center gap-0.5 text-black/80 active:opacity-60"
              >
                <Headphones className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
                <span className="text-[10px]">官方客服</span>
              </button>
              <button
                type="button"
                onClick={() => showToast('TA 的设置就别动啦')}
                className="flex flex-col items-center gap-0.5 text-black/80 active:opacity-60"
              >
                <SettingsIcon className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
                <span className="text-[10px]">设置</span>
              </button>
            </div>
            {/* 消费明细白卡 */}
            <div className="mt-3 rounded-2xl bg-white p-3">
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => showToast('TA 的账单就别翻啦')}
                  className="flex items-center gap-0.5 active:opacity-70"
                >
                  <span className="text-[17px] font-bold text-black/90">我的消费明细</span>
                  <ChevronRight className="h-4 w-4 text-black/35" aria-hidden="true" />
                </button>
              </div>
              <div className="mt-1 flex items-center">
                {([
                  ['优惠券', `${view.length}张`],
                  ['送达速度', '1-2小时'],
                  ['快递员', '运输车'],
                ] as const).map(([l, v]) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => showToast('TA 的淘宝只能看看')}
                    className="flex flex-1 flex-col items-center gap-1 py-1.5 active:opacity-70"
                  >
                    <span className="text-[12px] leading-none text-black/45">{l}</span>
                    <span className="mt-1.5 flex h-[18px] items-center justify-center text-[14px] font-bold leading-none text-black/90">{v}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 快捷入口 */}
          <div className="mx-2 mt-2 grid grid-cols-4 gap-2 rounded-xl bg-white p-3">
            {([
              [Package, '快递'],
              [Star, '收藏'],
              [Store, '关注店铺'],
              [ClockIcon, '足迹'],
            ] as [LucideIcon, string][]).map(([Icon, l]) => (
              <button
                key={l}
                type="button"
                onClick={() => showToast('TA 的淘宝只能看看')}
                className="flex flex-col items-center gap-1.5 py-1 active:opacity-60"
              >
                <Icon className="h-[26px] w-[26px] text-black/85" strokeWidth={1.6} aria-hidden="true" />
                <span className="text-[12px] text-black/70">{l}</span>
              </button>
            ))}
          </div>

          {/* 我的订单（v4.9.82 机主令「订单应该显示在我的界面」） */}
          <div className="mx-2 mt-2 rounded-xl bg-white p-3">
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-semibold text-black/85">我的订单</span>
              <button
                type="button"
                onClick={() => openOrders('全部')}
                className="flex items-center text-[13px] text-black/40 active:opacity-70"
              >
                全部
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-5 gap-1">
              {([
                [Wallet, '待付款', '待付款' as TbOrdersTab],
                [ShoppingBag, '待发货', '待发货' as TbOrdersTab],
                [Truck, '待收货', '待收货' as TbOrdersTab],
                [MessageSquare, '待评价', '待评价' as TbOrdersTab],
                [CircleCheck, '退款/售后', '退款/售后' as TbOrdersTab],
              ] as [LucideIcon, string, TbOrdersTab][]).map(([Icon, l, t]) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => openOrders(t)}
                  className="flex flex-col items-center gap-1.5 py-1 active:opacity-60"
                >
                  <span className="relative">
                    <Icon className="h-[25px] w-[25px] text-black/85" strokeWidth={1.6} aria-hidden="true" />
                    {t === '待付款' && cartRows.length > 0 ? (
                      <span className="absolute -right-1 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[#FF4400] px-1 text-[10px] font-bold text-white">
                        {cartRows.length}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-[11px] text-black/60">{l}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 超级88 领券中心 */}
          <div className="mx-2 mt-2 rounded-xl bg-white p-3">
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => showToast('TA 的券就别领啦')}
                className="flex items-center gap-1.5 active:opacity-70"
              >
                <span className="text-[17px] font-black italic leading-none text-[#FF2600]">超级88</span>
                <span className="text-[15px] font-bold text-black/90">领券中心</span>
              </button>
              <button
                type="button"
                onClick={() => showToast('TA 的券就别领啦')}
                className="ml-auto flex items-center text-[12.5px] text-black/40 active:opacity-70"
              >
                更多
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-2.5 grid grid-cols-4 gap-2">
              {[
                { amount: 38, label: '消费券', btn: '去使用' },
                { amount: 15, label: '母婴加补券', btn: '去领取' },
                { amount: 20, label: '超市加补券', btn: '去领取' },
                { amount: 60, label: '店铺优惠券', btn: '去领取' },
              ].map((t) => (
                <div key={t.label} className="rounded-lg bg-gradient-to-b from-[#FFE9EC] to-[#FFDCE2] p-1.5 text-center">
                  <div className="text-[17px] font-bold leading-[22px] text-[#FF1E00]">
                    <span className="text-[10px]">¥</span>
                    {t.amount}
                  </div>
                  <div className="truncate text-[10.5px] leading-[14px] text-[#a04046]">{t.label}</div>
                  <button
                    type="button"
                    onClick={() => showToast('TA 的券就别领啦')}
                    className="mt-1 w-full rounded-[5px] bg-gradient-to-r from-[#FF3B30] to-[#FF0036] py-[3px] text-[11px] font-semibold text-white active:opacity-85"
                  >
                    {t.btn}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* 消息通知 */}
          <button
            type="button"
            onClick={() => setTab('msgs')}
            className="mx-2 mt-2 flex w-[calc(100%-16px)] items-center gap-2 rounded-xl bg-white px-4 py-3 active:opacity-80"
          >
            <Bell className="h-5 w-5 text-[#FF5000]" aria-hidden="true" />
            <span className="text-[14px] font-medium text-black/80">消息通知</span>
            <span className="ml-auto text-[12px] text-black/35">
              {view.length > 0 ? `${view.length}条动态` : '暂无消息'}
            </span>
            <ChevronRight className="h-4 w-4 text-black/25" aria-hidden="true" />
          </button>

          {/* 猜你喜欢（TA 在逛的商品宫格） */}
          <div className="mx-2 mt-2 rounded-xl bg-white p-3">
            <div className="mb-2 flex items-center gap-4">
              <span className="text-[15px] font-semibold text-[#FF5000]">猜你喜欢</span>
              <span className="text-[14px] text-black/40">购物车</span>
              <span className="text-[14px] text-black/40">评价</span>
            </div>
            {view.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-black/40">还没翻到 TA 在逛的好物</p>
            ) : (
              <div className="columns-2 gap-2">
                {view.map((it, i) => renderProductCard(it, i))}
              </div>
            )}
          </div>
          <p className="pb-2 pt-3 text-center text-[10px] text-black/30">淘宝 v10.30.0</p>
        </div>
      )}

      {/* 底部五 tab（v4.9.87 真悬浮：absolute 覆盖层，内容从毛玻璃胶囊底下穿过；全部可切换） */}
      {!ordersOpen ? (
        <nav
          aria-label="TA 的淘宝导航"
          className="absolute inset-x-0 bottom-0 z-40 px-4 pb-[max(8px,env(safe-area-inset-bottom))] pt-1.5"
        >
          <div className="flex items-center rounded-[26px] border border-white/60 bg-white/80 py-[6px] shadow-[0_10px_36px_rgba(0,0,0,0.16)] backdrop-blur-2xl backdrop-saturate-150">
            <button
              type="button"
              onClick={() => setTab('home')}
              aria-current={tab === 'home' ? 'page' : undefined}
              aria-label="首页"
              className={`flex flex-1 flex-col items-center gap-0 rounded-full py-[3px] active:opacity-60 ${tab === 'home' ? 'bg-[#FF5000]/10' : ''}`}
            >
              <TaLogoMark size={23} />
              <span className={`text-[10px] leading-none ${tab === 'home' ? 'font-medium text-[#FF5000]' : 'text-black/45'}`}>首页</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('video')}
              aria-current={tab === 'video' ? 'page' : undefined}
              aria-label="视频"
              className={`flex flex-1 flex-col items-center gap-0 rounded-full py-[3px] active:opacity-60 ${tab === 'video' ? 'bg-[#FF5000]/10' : ''}`}
            >
              <Play className={`h-[23px] w-[23px] ${tab === 'video' ? 'text-[#FF5000]' : 'text-black/60'}`} strokeWidth={tab === 'video' ? 2.3 : 1.9} aria-hidden="true" />
              <span className={`text-[10px] leading-none ${tab === 'video' ? 'font-medium text-[#FF5000]' : 'text-black/45'}`}>视频</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('msgs')}
              aria-current={tab === 'msgs' ? 'page' : undefined}
              aria-label="消息"
              className={`flex flex-1 flex-col items-center gap-0 rounded-full py-[3px] active:opacity-60 ${tab === 'msgs' ? 'bg-[#FF5000]/10' : ''}`}
            >
              <span className="relative">
                <MessageSquare className={`h-[23px] w-[23px] ${tab === 'msgs' ? 'text-[#FF5000]' : 'text-black/60'}`} strokeWidth={tab === 'msgs' ? 2.3 : 1.9} aria-hidden="true" />
                {view.length > 0 && tab !== 'msgs' ? (
                  <span className="absolute -right-1.5 -top-1 grid h-[14px] min-w-[14px] place-items-center rounded-full bg-[#FF4400] px-1 text-[9px] font-bold text-white">
                    {view.length}
                  </span>
                ) : null}
              </span>
              <span className={`text-[10px] leading-none ${tab === 'msgs' ? 'font-medium text-[#FF5000]' : 'text-black/45'}`}>消息</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('cart')}
              aria-current={tab === 'cart' ? 'page' : undefined}
              aria-label="购物车"
              className={`flex flex-1 flex-col items-center gap-0 rounded-full py-[3px] active:opacity-60 ${tab === 'cart' ? 'bg-[#FF5000]/10' : ''}`}
            >
              <span className="relative">
                <ShoppingCart className={`h-[23px] w-[23px] ${tab === 'cart' ? 'text-[#FF5000]' : 'text-black/60'}`} strokeWidth={tab === 'cart' ? 2.3 : 1.9} aria-hidden="true" />
                {cartRows.length > 0 && tab !== 'cart' ? (
                  <span className="absolute -right-1.5 -top-1 grid h-[14px] min-w-[14px] place-items-center rounded-full bg-[#FF4400] px-1 text-[9px] font-bold text-white">
                    {cartRows.length}
                  </span>
                ) : null}
              </span>
              <span className={`text-[10px] leading-none ${tab === 'cart' ? 'font-medium text-[#FF5000]' : 'text-black/45'}`}>购物车</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('me')}
              aria-current={tab === 'me' ? 'page' : undefined}
              aria-label="我的淘宝"
              className={`flex flex-1 flex-col items-center gap-0 rounded-full py-[3px] active:opacity-60 ${tab === 'me' ? 'bg-[#FF5000]/10' : ''}`}
            >
              <User className={`h-[23px] w-[23px] ${tab === 'me' ? 'text-[#FF5000]' : 'text-black/60'}`} strokeWidth={tab === 'me' ? 2.3 : 1.9} aria-hidden="true" />
              <span className={`text-[10px] leading-none ${tab === 'me' ? 'font-medium text-[#FF5000]' : 'text-black/45'}`}>我的淘宝</span>
            </button>
          </div>
        </nav>
      ) : null}

      {toastMsg ? <PeekToast msg={toastMsg} /> : null}
    </div>
  );
}
