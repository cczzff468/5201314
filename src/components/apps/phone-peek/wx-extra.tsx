'use client';

import {
  useCallback, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';

/**
 * 「查手机」微信扩展页（v4.9.81 第 5 轮机主令）：
 * 「微信APP 完全与机主手机共用一套UI，钱包，收藏，朋友圈，聊天界面，聊天设置界面，
 *  换主题等等……主机手机有的，查手机里面都要有」——本文件承载 PeekWxPage 四 tab 之外的
 *  微信子页面栈。真组件（wechat-wallet.tsx / wx-app/pages.tsx / chat-settings.tsx）强依赖
 *  机主 store（useSettings / contacts-store / 联机 kv），不可直接 import 挂载——这里克隆
 *  同款视觉，数据换成 TA 的内容包（pack）：
 *  - PeekWxWalletPage       服务页栈（克隆 ServicesHome/WalletPage/ChangePage/ChangeDetailPage/
 *                           WxBillPage）：收付款/钱包绿卡宫格 → 钱包行（零钱/零钱通/银行卡/
 *                           亲属卡/支付设置）→ 零钱页 → 零钱明细 / 账单（数据 = pack.wallet）
 *  - PeekWxFavoritesPage    收藏页（真微信收藏的类型分段 + 机主 WxFavoritesPage 卡行视觉）；
 *                           数据合成自 pack.moments / songs / album / wxChats
 *  - PeekWxChatSettingsPage 聊天信息页（克隆 ChatSettingsPage + ChatBgPage + ChatSearchPage）：
 *                           备注名 = pack.remark、置顶/免打扰/强提醒开关、聊天背景、
 *                           查找聊天记录、清空聊天记录
 *  - PeekWxSettingsPage      TA 的微信设置页（克隆 WxSettingsPage：消息通知/隐私/通用…）
 *  - PeekWxLookPage          看一看页（克隆 WxLookPage 玻璃卡信息流；数据 = pack.moments）
 *  - PeekWxEmptyPage         通用空状态页（视频号/扫一扫/搜一搜/表情等入口）
 * 所有页面遵循查手机硬约定：根 flex h-full w-full flex-col overflow-hidden + 页面底色铺满物理
 * 屏顶 + 首行 pt-[54px]（全局状态栏浮在页面底色上）；深色模式变体齐全；微信绿 #07C160。
 */

import {
  BedDouble, Building2, CarTaxiFront, Check, ChevronLeft,
  ChevronRight, CircleCheck, CreditCard, FileText, Flower2, Gamepad2, Heart,
  HeartPulse, Image as ImageIcon, Link2, MoreHorizontal, Music2, Navigation, Plus,
  RefreshCw, ScanLine, Search, ShieldCheck, ShoppingBag, ShoppingBasket, Smartphone,
  Star, TrainFront, TrendingUp, Umbrella, Utensils, UtensilsCrossed,
  Video, Wallet as WalletIcon, X,
} from 'lucide-react';
import { WxAvatar } from '@/components/apps/wx-app/widgets';
import {
  WxIcBankCard, WxIcChange, WxIcFamilyCard, WxIcFund,
} from '@/components/apps/wx-icons';
import { avatarFor, type ContactRecord } from '@/lib/contacts';
import type { PeekWalletBill } from '@/lib/phone-peek';
import type { PeekPageCtx } from './pages';

// ---------------- 本地小工具（pages.tsx 同款；跨文件值 import 会成环，这里自带本地版） ----------------

/** 金额格式 ¥x,xxx.xx（微信零钱口径：千分位 + 两位小数） */
function fmtMoney(n: number): string {
  const neg = n < 0;
  const s = Math.abs(n).toFixed(2);
  const [int, dec] = s.split('.');
  return `${neg ? '-' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${dec}`;
}

/** 轻量吐司（同 pages.tsx PeekToast：黑底胶囊浮在内容页顶栏下方） */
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

/** TA 头像（微信槽位优先；pages.tsx useTaAvatar 的本地版） */
function useTaAvatar(contact: ContactRecord): string | null {
  return useMemo(() => avatarFor(contact, 'wx') ?? avatarFor(contact, 'sms') ?? contact.avatar, [contact]);
}

/** 微信子页顶栏（克隆 wechat-wallet.tsx WxNav：pt-[54px] 顶垫 + 返回键 + 居中标题 + 右侧） */
function PeekWxNav({
  title, onBack, right, testId,
}: {
  title?: string;
  onBack: () => void;
  right?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="shrink-0 pt-[54px] text-black dark:text-white">
      <div className="relative flex h-11 items-center px-2">
        <button type="button" aria-label="返回" data-testid={testId} onClick={onBack} className="active:opacity-50">
          <ChevronLeft className="h-7 w-7" strokeWidth={2} />
        </button>
        {title !== undefined && <div className="flex-1 pr-8 text-center text-[17px] font-medium">{title}</div>}
        {right && <div className="absolute right-3 top-0 flex h-11 items-center">{right}</div>}
      </div>
    </div>
  );
}

/** 「换一批」小胶囊（busy 转圈禁点） */
function PeekRefreshPill({
  busy, onClick, label,
}: { busy: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={busy}
      onClick={onClick}
      className="flex h-8 items-center gap-1 rounded-full bg-black/[0.06] px-2.5 text-[11px] font-medium text-black/60 transition active:scale-95 disabled:opacity-40 dark:bg-white/[0.08] dark:text-white/60"
    >
      <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
      换一批
    </button>
  );
}

/** iOS 51×31 绿开关（设置 root-page 同款 class；聊天信息页/飞行模式用） */
function PeekGreenSwitch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${
        on ? 'bg-[#34C759]' : 'bg-black/15 dark:bg-white/25'
      }`}
    >
      <span
        className={`pointer-events-none absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.25)] transition-transform duration-200 ${
          on ? 'translate-x-[20px]' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

// ============================================================================
// 服务 / 钱包（TA 的微信钱包：零钱余额 + 明细 = pack.wallet）
// ============================================================================

type WalletView = 'home' | 'wallet' | 'change' | 'detail' | 'bill';
type BillFilter = 'all' | 'out' | 'in';

/** 明细条目图标（标题关键词 → 圆底图标，克隆 BillIcon 的色板观感） */
function WalletBillIcon({ title }: { title: string }) {
  let color = '#8E8E93';
  let icon: ReactNode = <WalletIcon className="h-4 w-4" strokeWidth={2.2} />;
  if (/红包|转账/.test(title)) {
    color = '#F04A3A';
    icon = <Heart className="h-4 w-4" strokeWidth={2.2} />;
  } else if (/礼物|机主|花/.test(title)) {
    color = '#F04A3A';
    icon = <Heart className="h-4 w-4 fill-current" strokeWidth={2.2} />;
  } else if (/外卖|奶茶|咖啡|饭|吃|火锅/.test(title)) {
    color = '#FFB800';
    icon = <Utensils className="h-4 w-4" strokeWidth={2.2} />;
  } else if (/淘宝|购物|衣服|买/.test(title)) {
    color = '#FF5F00';
    icon = <ShoppingBag className="h-4 w-4" strokeWidth={2.2} />;
  } else if (/车|地铁|出行|火车|机票/.test(title)) {
    color = '#4D9CF8';
    icon = <TrainFront className="h-4 w-4" strokeWidth={2.2} />;
  } else if (/水电|燃气|房租|物业/.test(title)) {
    color = '#34C759';
    icon = <CircleCheck className="h-4 w-4" strokeWidth={2.2} />;
  } else if (/工资|奖金|转入|收|入/.test(title)) {
    color = '#34C759';
    icon = <Plus className="h-4 w-4" strokeWidth={2.2} />;
  } else if (/游戏|会员|视频/.test(title)) {
    color = '#4D9CF8';
    icon = <Gamepad2 className="h-4 w-4" strokeWidth={2.2} />;
  }
  return (
    <span
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
      style={{ backgroundColor: `${color}1A`, color }}
      aria-hidden="true"
    >
      {icon}
    </span>
  );
}

export function PeekWxWalletPage({ ctx, onBack }: { ctx: PeekPageCtx; onBack: () => void }) {
  const { pack } = ctx;
  const [view, setView] = useState<WalletView>('home');
  const [filter, setFilter] = useState<BillFilter>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [toastMsg, showToast] = usePeekToast();
  const busy = ctx.busySection === 'wallet';
  const attempted = useRef(false);
  const balance = pack.wallet.balance;
  const bills = pack.wallet.bills;

  // 旧缓存没有钱包段（bills 为空）→ 打开即懒生成一次（attempted 防重）
  useEffect(() => {
    if (bills.length === 0 && pack.createdAt > 0 && !busy && !attempted.current) {
      attempted.current = true;
      ctx.onRefresh('wallet');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bills.length, pack.createdAt, busy]);

  const refreshPill = <PeekRefreshPill busy={busy} onClick={() => ctx.onRefresh('wallet')} label="换一批钱包账单" />;

  /** 服务宫格瓦片（克隆 ServicesHome.tile：30px 彩色图标 + 12px 标签） */
  const tile = (label: string, color: string, icon: ReactNode, onClick: () => void) => (
    <button
      key={label}
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-[7px] py-[13px] active:bg-black/[0.04] dark:active:bg-white/[0.06]"
    >
      <span className="flex h-[30px] w-[30px] items-center justify-center" style={{ color }} aria-hidden="true">
        {icon}
      </span>
      <span className="text-[12px] leading-none text-black/85 dark:text-white/85">{label}</span>
    </button>
  );
  const section = (title: string, cols: 3 | 4, children: ReactNode) => (
    <div className="mt-3 overflow-hidden rounded-[12px] bg-white px-1 pb-1.5 pt-3 dark:bg-[#1A1A1A]">
      <p className="mb-0.5 px-3 text-[14px] text-black/45 dark:text-white/45">{title}</p>
      <div className={cols === 3 ? 'grid grid-cols-3' : 'grid grid-cols-4'}>{children}</div>
    </div>
  );

  const billRows = (list: PeekWalletBill[]) => (
    <div className="overflow-hidden rounded-[12px] bg-white dark:bg-[#1A1A1A]">
      {list.length === 0 ? (
        <p className="pt-24 pb-16 text-center text-[14px] text-black/35 dark:text-white/35">
          {busy ? '正在翻 TA 的零钱明细…' : '暂无零钱明细'}
        </p>
      ) : (
        list.map((b, i) => (
          <div
            key={i}
            data-testid={`peek-wallet-bill-${i}`}
            className={`relative flex items-center gap-3 px-4 py-3 ${i > 0 ? 'border-t border-black/[0.04] dark:border-white/[0.06]' : ''}`}
          >
            <WalletBillIcon title={b.title} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15.5px]">{b.title}</p>
              <p className="mt-0.5 text-[12px] text-black/40 dark:text-white/40">{b.when || '最近'}</p>
            </div>
            <p className={`text-[16px] font-medium ${b.kind === 'in' ? 'text-[#34C759]' : 'text-[#FA5151]'}`}>
              {b.kind === 'in' ? '+' : '-'}
              {fmtMoney(b.amount)}
            </p>
          </div>
        ))
      )}
    </div>
  );

  // ---------------- 钱包页（克隆 WalletPage：零钱/零钱通/银行卡/亲属卡/支付设置行） ----------------
  if (view === 'wallet') {
    const row = (label: string, icon: ReactNode, right: ReactNode, onClick: () => void, first = false) => (
      <button
        key={label}
        type="button"
        onClick={onClick}
        className="relative flex w-full items-center gap-3 px-4 py-[15px] text-left active:bg-black/[0.04] dark:active:bg-white/[0.06]"
      >
        {!first && <span className="absolute left-[62px] right-0 top-0 h-px bg-black/[0.05] dark:bg-white/[0.08]" aria-hidden="true" />}
        {icon}
        <span className="min-w-0 flex-1 truncate text-[16px]">{label}</span>
        <span className="text-[14px] text-black/45 dark:text-white/45">{right}</span>
        <ChevronRight className="h-[18px] w-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} />
      </button>
    );
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
        <PeekWxNav
          title="钱包"
          onBack={() => setView('home')}
          right={
            <button type="button" onClick={() => setView('bill')} className="text-[15px] active:opacity-50">
              账单
            </button>
          }
        />
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-3">
          <div className="overflow-hidden rounded-[12px] bg-white dark:bg-[#1A1A1A]">
            {row('零钱', <WxIcChange />, `¥${fmtMoney(balance)}`, () => setView('change'), true)}
            {row('零钱通', <WxIcFund />, <span className="text-[#F7A500]">收益率2.08%</span>, () => showToast('TA 的零钱通就不细看啦'))}
            {row('银行卡', <WxIcBankCard />, '未绑定', () => showToast('TA 还没绑银行卡'))}
            {row('亲属卡', <WxIcFamilyCard />, '未开通', () => showToast('TA 的亲属卡还没送出去'))}
            {row(
              '支付设置',
              <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center" aria-hidden="true">
                <ShieldCheck className="h-[24px] w-[24px] text-[#6F7B8C]" strokeWidth={1.8} />
              </span>,
              '未开启',
              () => showToast('TA 的支付密码可不能乱设'),
            )}
          </div>
          <p className="mt-10 text-center text-[12px] text-black/35 dark:text-white/35">本服务由财付通提供</p>
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  // ---------------- 零钱页（克隆 ChangePage：金圆 ¥ + 大余额 + 充值/提现） ----------------
  if (view === 'change') {
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col bg-white text-black dark:bg-[#111111] dark:text-white">
        <PeekWxNav
          onBack={() => setView('wallet')}
          right={
            <button type="button" onClick={() => setView('detail')} className="text-[15px] active:opacity-50">
              零钱明细
            </button>
          }
        />
        <div className="no-scrollbar flex min-h-0 flex-1 flex-col items-center overflow-y-auto pt-[7vh]">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#F7B500] text-[30px] font-semibold text-white" aria-hidden="true">
            ¥
          </span>
          <p className="mt-8 text-[16px]">TA 的零钱</p>
          <p className="mt-3 font-semibold" data-testid="peek-wx-change-balance">
            <span className="text-[24px]">¥</span>
            <span className="ml-1 text-[42px]">{fmtMoney(balance)}</span>
          </p>
          <button
            type="button"
            onClick={() => showToast('TA 的零钱通就先不转啦')}
            className="mt-5 flex items-center gap-0.5 text-[15px] text-[#FA9D3B] active:opacity-60"
          >
            转入零钱通，能赚又能花
            <ChevronRight className="h-4 w-4" strokeWidth={2.2} />
          </button>
        </div>
        <div className="shrink-0 px-[22%] pb-2">
          <button
            type="button"
            onClick={() => showToast('可不能动 TA 的零钱')}
            className="h-12 w-full rounded-[8px] bg-[#07C160] text-[17px] font-medium text-white active:brightness-95"
          >
            充值
          </button>
          <button
            type="button"
            onClick={() => showToast('TA 的零钱一分也提不走')}
            className="mt-4 h-12 w-full rounded-[8px] bg-[#F2F2F2] text-[17px] text-black active:bg-black/5 dark:bg-[#2A2A2A] dark:text-white dark:active:bg-white/10"
          >
            提现
          </button>
        </div>
        <div className="shrink-0 pb-7 pt-5 text-center">
          <button type="button" onClick={() => showToast('常见问题就先不看了')} className="text-[14px] text-[#576B95] active:opacity-60">
            常见问题
          </button>
          <p className="mt-2 text-[12px] text-black/30 dark:text-white/30">本服务由财付通提供</p>
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  // ---------------- 零钱明细页（克隆 ChangeDetailPage；支出红 / 收入绿） ----------------
  if (view === 'detail') {
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
        <PeekWxNav title="零钱明细" onBack={() => setView('change')} />
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-3">
          {billRows(bills)}
          <p className="mt-4 text-center text-[11px] text-black/30 dark:text-white/30">
            TA 的零钱明细由 AI 按 TA 的人设与你们的记忆生成
          </p>
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  // ---------------- 账单页（克隆 WxBillPage 顶栏 + 过滤行；点「账单」打开的明细整页） ----------------
  if (view === 'bill') {
    const shown = bills
      .filter((b) => (filter === 'all' ? true : b.kind === filter))
      .filter((b) => (!searchOpen || !search.trim() || b.title.includes(search.trim())));
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
        {/* 顶栏：× 关闭 + 账单 + ···（克隆 WxBillPage） */}
        <div className="shrink-0 pt-[54px]">
          <div className="relative flex h-11 items-center px-4">
            <button type="button" aria-label="关闭账单" onClick={() => setView('wallet')} className="active:opacity-50">
              <X className="h-6 w-6" strokeWidth={2} />
            </button>
            <div className="flex-1 pr-8 text-center text-[17px] font-medium">账单</div>
            <button type="button" aria-label="更多" onClick={() => showToast('更多功能暂未开放')} className="absolute right-4">
              <MoreHorizontal className="h-5 w-5" strokeWidth={2.2} />
            </button>
          </div>
        </div>
        {/* 过滤行：全部/支出/收入 + 查找交易 + 换一批 */}
        <div className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-3">
          <div className="flex h-[36px] items-center gap-1 rounded-full bg-white p-[2px] dark:bg-[#1E1E1E]">
            {([['all', '全部'], ['out', '支出'], ['in', '收入']] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={`h-[32px] rounded-full px-3 text-[13px] ${filter === key ? 'bg-black/[0.08] font-medium dark:bg-white/[0.16]' : 'text-black/45 dark:text-white/45'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => { setSearchOpen((v) => !v); setSearch(''); }}
            className="flex h-[36px] items-center gap-1.5 rounded-full bg-white px-4 text-[15px] dark:bg-[#1E1E1E]"
          >
            <Search className="h-[15px] w-[15px] text-black/45 dark:text-white/45" strokeWidth={2.2} />
            查找交易
          </button>
          <span className="flex-1" />
          {refreshPill}
        </div>
        {searchOpen && (
          <div className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-1.5">
            <div className="flex h-[36px] flex-1 items-center gap-2 rounded-full bg-white px-4 dark:bg-[#1E1E1E]">
              <Search className="h-[15px] w-[15px] shrink-0 text-black/40 dark:text-white/40" strokeWidth={2.2} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="输入关键词，如「红包」"
                aria-label="查找交易"
                className="h-full w-full bg-transparent text-[15px] outline-none placeholder:text-black/30 dark:placeholder:text-white/30"
              />
            </div>
            <button type="button" onClick={() => { setSearch(''); setSearchOpen(false); }} className="shrink-0 text-[15px] active:opacity-60">
              取消
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-2">
          {billRows(shown)}
          {shown.length > 0 && (
            <p className="mt-4 text-center text-[11px] text-black/30 dark:text-white/30">
              共 {shown.length} 笔 · TA 的账单由 AI 生成
            </p>
          )}
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  // ---------------- 服务主页（克隆 ServicesHome：绿收付款/钱包大卡 + 四宫格区） ----------------
  return (
    <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white" data-testid="peek-wx-services-home">
      <PeekWxNav
        title="服务"
        onBack={onBack}
        right={
          <div className="flex items-center gap-2.5">
            {refreshPill}
            <button type="button" aria-label="更多" onClick={() => showToast('更多功能暂未开放')}>
              <MoreHorizontal className="h-5 w-5" strokeWidth={2.2} />
            </button>
          </div>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8">
        {/* 收付款 | 钱包（微信绿渐变整块，右下角余额） */}
        <div className="grid grid-cols-2 overflow-hidden rounded-[12px] bg-gradient-to-br from-[#0BC268] to-[#069A4E] shadow-sm">
          <button
            type="button"
            data-testid="peek-wx-services-pay"
            onClick={() => showToast('收付款？TA 的钱可动不了')}
            className="flex flex-col items-center justify-center gap-2 py-[26px] active:bg-white/10"
          >
            <ScanLine className="h-[34px] w-[34px] text-white" strokeWidth={1.5} />
            <span className="text-[16px] font-medium text-white">收付款</span>
          </button>
          <button
            type="button"
            data-testid="peek-wx-services-wallet"
            onClick={() => setView('wallet')}
            className="flex flex-col items-center justify-center gap-2 py-[26px] active:bg-white/10"
          >
            <WalletIcon className="h-[34px] w-[34px] text-white" strokeWidth={1.5} />
            <span className="text-[16px] font-medium text-white">钱包</span>
            <span className="-mt-1.5 text-[13px] text-white/75" data-testid="peek-wx-services-balance">
              ¥{fmtMoney(balance)}
            </span>
          </button>
        </div>

        {/* 金融理财 */}
        {section(
          '金融理财',
          3,
          <>
            {tile('信用卡还款', '#34C759', <CreditCard className="h-[25px] w-[25px]" strokeWidth={1.7} />, () => showToast('信用卡还款暂未开放'))}
            {tile('理财通', '#4D9CF8', <TrendingUp className="h-[25px] w-[25px]" strokeWidth={1.7} />, () => showToast('理财通暂未开放'))}
            {tile('保险服务', '#ED6C4E', <Umbrella className="h-[25px] w-[25px]" strokeWidth={1.7} />, () => showToast('保险服务暂未开放'))}
          </>,
        )}

        {/* 生活服务 */}
        {section(
          '生活服务',
          4,
          <>
            {tile('手机充值', '#4D9CF8', <Smartphone className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('手机充值暂未开放'))}
            {tile('生活缴费', '#34C759', <CircleCheck className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('生活缴费暂未开放'))}
            {tile('Q币充值', '#4D9CF8', <Gamepad2 className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('Q币充值暂未开放'))}
            {tile('城市服务', '#34C759', <Building2 className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('城市服务暂未开放'))}
            {tile('腾讯公益', '#FA5151', <Flower2 className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('腾讯公益暂未开放'))}
            {tile('医疗健康', '#ED6C4E', <HeartPulse className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('医疗健康暂未开放'))}
          </>,
        )}

        {/* 交通出行 */}
        {section(
          '交通出行',
          4,
          <>
            {tile('出行服务', '#4D9CF8', <Navigation className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('出行服务暂未开放'))}
            {tile('火车票机票', '#34C759', <TrainFront className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('火车票机票暂未开放'))}
            {tile('滴滴出行', '#F7A500', <CarTaxiFront className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('滴滴出行暂未开放'))}
            {tile('酒店民宿', '#34C759', <BedDouble className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('酒店民宿暂未开放'))}
          </>,
        )}

        {/* 购物消费 */}
        {section(
          '购物消费',
          4,
          <>
            {tile('京东购物', '#ED6C4E', <ShoppingBag className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('京东购物暂未开放'))}
            {tile('拼多多', '#FA5151', <ShoppingBasket className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('拼多多暂未开放'))}
            {tile('美团外卖', '#F7A500', <Utensils className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('去 TA 的美团 App 看订单吧'))}
            {tile('饿了么', '#4D9CF8', <UtensilsCrossed className="h-[24px] w-[24px]" strokeWidth={1.7} />, () => showToast('饿了么暂未开放'))}
          </>,
        )}

        <p className="mt-7 text-center text-[12px] text-black/35 dark:text-white/35">微信支付 · 本服务由财付通提供</p>
      </div>
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 收藏（数据合成：朋友圈文字 / 聊天记录文字 / 音乐 / 相册图片；真微信类型分段）
// ============================================================================

type FavKind = 'text' | 'link' | 'music' | 'image';

interface FavItem {
  key: string;
  kind: FavKind;
  /** 列表标题 */
  title: string;
  /** 详情正文 */
  body: string;
  /** 来源文案 */
  source: string;
  when: string;
}

const FAV_TABS: { key: 'all' | FavKind; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'text', label: '文字' },
  { key: 'link', label: '链接' },
  { key: 'music', label: '音乐' },
  { key: 'image', label: '图片' },
];

/** 收藏行首图钉（文字=灰底文件块 / 链接=链条 / 音乐=绿音符 / 图片=灰底缩略块） */
function FavThumb({ kind }: { kind: FavKind }) {
  if (kind === 'music') {
    return (
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] bg-[#07C160]/15 text-[#07C160]" aria-hidden="true">
        <Music2 className="h-5 w-5" strokeWidth={2} />
      </span>
    );
  }
  if (kind === 'link') {
    return (
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] bg-[#576B95]/15 text-[#576B95]" aria-hidden="true">
        <Link2 className="h-5 w-5" strokeWidth={2} />
      </span>
    );
  }
  if (kind === 'image') {
    return (
      <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-black/[0.06] text-black/30 dark:bg-white/[0.08] dark:text-white/30" aria-hidden="true">
        <ImageIcon className="h-5 w-5" strokeWidth={2} />
      </span>
    );
  }
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] bg-black/[0.06] text-black/40 dark:bg-white/[0.08] dark:text-white/40" aria-hidden="true">
      <FileText className="h-5 w-5" strokeWidth={2} />
    </span>
  );
}

export function PeekWxFavoritesPage({ ctx, onBack }: { ctx: PeekPageCtx; onBack: () => void }) {
  const { pack, charName } = ctx;
  const [tab, setTab] = useState<'all' | FavKind>('all');
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  /** 收藏数据合成：TA 发的朋友圈 / TA 自己说的话 / 在听的歌 / 相册里的照片 */
  const items = useMemo<FavItem[]>(() => {
    const out: FavItem[] = [];
    pack.moments.forEach((m, i) => {
      if (!m.text) return;
      out.push({
        key: `moment-${i}`,
        kind: 'text',
        title: m.text,
        body: m.text,
        source: `${charName} 发的朋友圈`,
        when: m.when || '最近',
      });
    });
    pack.wxChats.forEach((c, ci) => {
      c.lines.forEach((ln, li) => {
        if (!ln.me || !ln.text) return;
        out.push({
          key: `chat-${ci}-${li}`,
          kind: 'text',
          title: ln.text,
          body: ln.text,
          source: `聊天记录 · ${c.peer}`,
          when: '最近',
        });
      });
    });
    pack.songs.forEach((s, i) => {
      out.push({
        key: `song-${i}`,
        kind: 'music',
        title: `${s.song} - ${s.artist}`,
        body: `${s.song}\n${s.artist}\n\nTA 把这首歌收藏了，单曲循环过很多遍。`,
        source: '音乐',
        when: '最近',
      });
    });
    pack.album.forEach((p, i) => {
      out.push({
        key: `photo-${i}`,
        kind: 'image',
        title: p.title,
        body: p.desc,
        source: '相册',
        when: '最近',
      });
    });
    return out;
  }, [charName, pack.album, pack.moments, pack.songs, pack.wxChats]);

  const shown = tab === 'all' ? items : items.filter((x) => x.kind === tab);

  // ---------------- 单条收藏详情（独立整页） ----------------
  if (openIdx !== null && shown[openIdx]) {
    const f = shown[openIdx];
    const kindLabel = FAV_TABS.find((t) => t.key === f.kind)?.label ?? '收藏';
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
        <PeekWxNav title={kindLabel} onBack={() => setOpenIdx(null)} />
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-8 pt-3">
          <div className="rounded-[10px] bg-white p-4 dark:bg-[#1A1A1A]">
            <div className="flex items-center gap-2 border-b border-black/[0.04] pb-3 dark:border-white/[0.06]">
              <FavThumb kind={f.kind} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] text-black/60 dark:text-white/60">{f.source}</span>
                <span className="mt-0.5 block truncate text-[11px] text-black/35 dark:text-white/35">{f.when}</span>
              </span>
            </div>
            <div className="mt-3 rounded-[6px] bg-black/[0.03] px-3 py-3 dark:bg-white/[0.05]">
              {f.kind === 'image' ? (
                <>
                  {/* v4.9.80：未生成真图的收藏图用灰底缩略块 + 文字 */}
                  <div className="flex aspect-[4/3] w-full items-center justify-center rounded-[6px] bg-black/[0.05] dark:bg-white/[0.06]">
                    <ImageIcon className="h-10 w-10 text-black/20 dark:text-white/20" strokeWidth={1.5} aria-hidden="true" />
                  </div>
                  <p className="mt-3 text-[13px] leading-relaxed text-black/50 dark:text-white/50">{f.body}</p>
                </>
              ) : f.kind === 'music' ? (
                <>
                  <span className="flex h-14 w-14 items-center justify-center rounded-[8px] bg-[#07C160]/15 text-[#07C160]" aria-hidden="true">
                    <Music2 className="h-7 w-7" strokeWidth={1.8} />
                  </span>
                  <p className="mt-3 whitespace-pre-wrap break-words text-[14.5px] leading-[1.5]">{f.body}</p>
                </>
              ) : (
                <p className="whitespace-pre-wrap break-words text-[15px] leading-[1.5]">{f.body}</p>
              )}
            </div>
          </div>
          <p className="mt-4 text-center text-[11px] text-black/30 dark:text-white/30">
            TA 的收藏由 AI 从 TA 的朋友圈 / 聊天 / 歌单 / 相册里挑出来
          </p>
        </div>
      </div>
    );
  }

  // ---------------- 收藏列表（顶栏 + 类型分段 + 白卡行） ----------------
  return (
    <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
      <PeekWxNav title="收藏" onBack={onBack} testId="peek-wx-fav-back" />
      {/* 类型分段（真微信收藏页的分段控制器） */}
      <div className="shrink-0 px-3 pb-1 pt-2">
        <div className="flex gap-1 rounded-full bg-black/[0.05] p-[3px] dark:bg-white/[0.08]">
          {FAV_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`flex-1 rounded-full py-1.5 text-[12px] transition-colors ${
                tab === t.key
                  ? 'bg-white font-medium text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                  : 'text-black/45 dark:text-white/45'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-8 pt-2">
        {shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 pt-24 text-black/35 dark:text-white/35" data-testid="peek-wx-fav-empty">
            <Star className="h-10 w-10" strokeWidth={1.2} />
            <p className="text-[13px]">
              {tab === 'all' ? 'TA 还没有收藏过东西' : `TA 还没有收藏过${FAV_TABS.find((t) => t.key === tab)?.label}`}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {shown.map((f, i) => (
              <button
                key={f.key}
                type="button"
                data-testid={`peek-wx-fav-item-${i}`}
                aria-label={`查看收藏 ${f.title.slice(0, 12)}`}
                onClick={() => setOpenIdx(i)}
                className="w-full rounded-[10px] bg-white p-3 text-left active:bg-black/[0.02] dark:bg-[#1A1A1A] dark:active:bg-white/[0.04]"
              >
                <div className="flex items-center gap-3">
                  <FavThumb kind={f.kind} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block break-words text-[14.5px] leading-[1.45]">{f.title}</span>
                    <span className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate text-[12px] text-black/40 dark:text-white/40">{f.source}</span>
                      <span className="shrink-0 text-[11px] text-black/35 dark:text-white/35">{f.when}</span>
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-black/20 dark:text-white/25" strokeWidth={2} aria-hidden="true" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// 聊天信息（克隆 ChatSettingsPage：备注行 + 开关行 + 查找聊天记录 + 聊天背景 + 清空）
// ============================================================================

/** 内置聊天背景卡（默认 + 渐变 + 纯色；选中打勾；仅本地演示态） */
const PEEK_CHAT_BGS: { key: string; name: string; css: string }[] = [
  { key: 'default', name: '默认', css: '#EDEDED' },
  { key: 'sunset', name: '落日', css: 'linear-gradient(160deg,#F6D5A7 0%,#E8977C 55%,#C96F66 100%)' },
  { key: 'mint', name: '薄荷', css: 'linear-gradient(160deg,#D3EFE1 0%,#A8D8B9 55%,#7FBF9A 100%)' },
  { key: 'peach', name: '蜜桃', css: 'linear-gradient(160deg,#FFE3B3 0%,#FFC9D4 100%)' },
  { key: 'sky', name: '晴空', css: 'linear-gradient(160deg,#BAD5E8 0%,#C9E7F5 100%)' },
  { key: 'lavender', name: '薰衣草', css: 'linear-gradient(160deg,#D6C9F0 0%,#F3D9E5 100%)' },
  { key: 'night', name: '夜空', css: 'linear-gradient(160deg,#2C3E50 0%,#4CA1AF 100%)' },
  { key: 'warm', name: '奶油', css: 'linear-gradient(160deg,#FFF6B3 0%,#E5D3BD 100%)' },
];

interface PeekChatLine {
  me: boolean;
  text: string;
}

export function PeekWxChatSettingsPage({
  ctx, peerName, peerAvatar, remark, lines, onBack,
}: {
  ctx: PeekPageCtx;
  /** 聊天对象名（「我们」聊天 = 机主；其余 = TA 的亲友） */
  peerName: string;
  peerAvatar: string | null;
  /** 备注行右侧值（「我们」聊天 = pack.remark） */
  remark: string;
  /** 该会话的消息（me=true = TA 发的） */
  lines: PeekChatLine[];
  onBack: () => void;
}) {
  const { charName, contact } = ctx;
  const taAvatar = useTaAvatar(contact);
  const [pinned, setPinned] = useState(true);
  const [muted, setMuted] = useState(false);
  const [strongAlert, setStrongAlert] = useState(false);
  const [sub, setSub] = useState<null | 'bg' | 'search'>(null);
  const [bgKey, setBgKey] = useState('default');
  const [toastMsg, showToast] = usePeekToast();

  const cardCls = 'rounded-[10px] bg-white dark:bg-[#1A1A1A]';
  const rowCls = 'flex w-full items-center justify-between px-4 py-3 text-left text-[16px] active:bg-black/[0.04] dark:active:bg-white/[0.06]';
  const bgCss = PEEK_CHAT_BGS.find((b) => b.key === bgKey)?.css ?? '#EDEDED';

  // ---------------- 聊天背景子页（克隆 ChatBgPage：9:16 预览 + 背景卡点选） ----------------
  if (sub === 'bg') {
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
        <PeekWxNav title="聊天背景" onBack={() => setSub(null)} testId="peek-wx-bg-page-back" />
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-2">
          <div className={`${cardCls} p-4`}>
            {/* 预览卡（9:16 竖版，模拟聊天效果） */}
            <div
              data-testid="peek-wx-bg-preview"
              className="relative mx-auto w-full max-w-[248px] overflow-hidden rounded-[14px] border border-black/10 shadow-[0_2px_12px_rgba(0,0,0,0.08)] dark:border-white/10"
              style={{ aspectRatio: '9 / 16', background: bgCss }}
            >
              <div className="relative flex h-full flex-col p-3 text-[11px] leading-[1.5]">
                <p className="text-center text-[9px] text-black/35 dark:text-white/40">昨天 20:15</p>
                <div className="mt-2 max-w-[78%] self-start rounded-[7px] bg-white/95 px-2 py-1.5 shadow-sm dark:bg-[#2A2C31]/95 dark:text-white">
                  在吗？
                </div>
                <div className="mt-2 max-w-[78%] self-end rounded-[7px] bg-[#95EC69] px-2 py-1.5 text-black shadow-sm">
                  刚看到消息啦～
                </div>
                <div className="mt-2 max-w-[78%] self-start rounded-[7px] bg-white/95 px-2 py-1.5 shadow-sm dark:bg-[#2A2C31]/95 dark:text-white">
                  周末一起出去玩吗？
                </div>
                <div className="mt-auto max-w-[78%] self-end rounded-[7px] bg-[#95EC69] px-2 py-1.5 text-black shadow-sm">
                  好呀好呀
                </div>
              </div>
            </div>
            <p className="pt-3 text-center text-[12px] text-black/40 dark:text-white/40">
              选一张当作 TA 的聊天背景（演示）
            </p>
            {/* 背景卡网格 */}
            <p className="pb-2.5 pt-4 text-[13px] text-black/40 dark:text-white/40">选择背景</p>
            <div className="grid grid-cols-4 gap-3">
              {PEEK_CHAT_BGS.map((b) => {
                const selected = bgKey === b.key;
                return (
                  <button
                    key={b.key}
                    type="button"
                    aria-label={`聊天背景 ${b.name}`}
                    aria-pressed={selected}
                    onClick={() => {
                      setBgKey(b.key);
                      showToast('已换成TA的聊天背景（演示）');
                    }}
                    className="relative h-16 overflow-hidden rounded-[10px] border border-black/10 active:opacity-70 dark:border-white/15"
                    style={{ background: b.css }}
                  >
                    {selected && (
                      <span className="absolute inset-0 grid place-items-center" style={{ color: b.key === 'night' ? '#fff' : 'rgba(0,0,0,0.55)' }}>
                        <Check className="h-5 w-5" strokeWidth={2.6} />
                      </span>
                    )}
                    <span className="absolute inset-x-0 bottom-0 bg-black/25 py-[2px] text-center text-[10px] leading-none text-white">
                      {b.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  // ---------------- 查找聊天记录子页（克隆 ChatSearchPage：搜索框过滤 + 命中列表） ----------------
  if (sub === 'search') {
    return (
      <PeekChatSearchSub
        lines={lines}
        peerName={peerName}
        peerAvatar={peerAvatar}
        taName={charName}
        taAvatar={taAvatar}
        onBack={() => setSub(null)}
      />
    );
  }

  // ---------------- 聊天信息主页（克隆 ChatSettingsPage 布局） ----------------
  return (
    <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
      <PeekWxNav title="聊天信息" onBack={onBack} testId="peek-wx-chat-settings-back" />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-2">
        {/* 信息卡（头像 + 名字 + 微信号） */}
        <div className={`${cardCls} flex items-center gap-3 overflow-hidden px-4 py-4`}>
          <WxAvatar src={peerAvatar} alt={peerName} size={56} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[17px] font-medium">{peerName}</p>
            <p className="mt-1 truncate text-[13px] text-black/45 dark:text-white/45">
              微信号：ta_wx_{ctx.contact.id.slice(0, 8)}
            </p>
          </div>
        </div>

        {/* 备注行 */}
        <div className={`${cardCls} mt-3 overflow-hidden`}>
          <button type="button" className={rowCls} onClick={() => showToast('TA 设的备注你可改不了')}>
            <span>备注</span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="max-w-[150px] truncate text-[14px] text-black/40 dark:text-white/40">{remark || '未设置'}</span>
              <ChevronRight className="h-[18px] w-[18px] text-black/25 dark:text-white/25" strokeWidth={2} />
            </span>
          </button>
        </div>

        {/* 置顶 / 免打扰 / 强提醒（本地可切开关） */}
        <div className={`${cardCls} mt-3 overflow-hidden`}>
          <div className={rowCls}>
            <span>置顶聊天</span>
            <PeekGreenSwitch on={pinned} onChange={setPinned} label="置顶聊天" />
          </div>
          <div className="border-t border-black/5 dark:border-white/10" />
          <div className={rowCls}>
            <span>消息免打扰</span>
            <PeekGreenSwitch on={muted} onChange={setMuted} label="消息免打扰" />
          </div>
          <div className="border-t border-black/5 dark:border-white/10" />
          <div className={rowCls}>
            <span>强提醒</span>
            <PeekGreenSwitch on={strongAlert} onChange={setStrongAlert} label="强提醒" />
          </div>
        </div>

        {/* 查找聊天记录 */}
        <div className={`${cardCls} mt-3 overflow-hidden`}>
          <button type="button" data-testid="peek-wx-settings-search" onClick={() => setSub('search')} className={rowCls}>
            <span className="flex items-center gap-2.5">
              <Search className="h-[18px] w-[18px] text-black/60 dark:text-white/60" strokeWidth={1.9} aria-hidden="true" />
              查找聊天记录
            </span>
            <ChevronRight className="h-[18px] w-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} />
          </button>
        </div>

        {/* 聊天背景（右侧当前背景迷你预览） */}
        <div className={`${cardCls} mt-3 overflow-hidden`}>
          <button type="button" data-testid="peek-wx-settings-bg" onClick={() => setSub('bg')} className={rowCls}>
            <span>聊天背景</span>
            <span className="flex shrink-0 items-center gap-2">
              <span
                aria-hidden="true"
                className="h-[22px] w-[22px] rounded-[5px] border border-black/10 dark:border-white/15"
                style={{ background: bgCss }}
              />
              <ChevronRight className="h-[18px] w-[18px] text-black/25 dark:text-white/25" strokeWidth={2} />
            </span>
          </button>
        </div>

        {/* 清空聊天记录（红字行） */}
        <div className={`${cardCls} mt-3 overflow-hidden`}>
          <button
            type="button"
            onClick={() => showToast('TA 的手机可不能真清')}
            className={`${rowCls} justify-center text-[#FA5151]`}
          >
            清空聊天记录
          </button>
        </div>

        <p className="mt-6 text-center text-[11px] leading-relaxed text-black/30 dark:text-white/30">
          开关只在这台「TA 的手机」里演示 · 「我们」的聊天是真实记录，动不了
        </p>
      </div>
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

/** 查找聊天记录子页（输入关键词过滤会话消息；克隆 ChatSearchPage 的搜索框+命中列表） */
function PeekChatSearchSub({
  lines, peerName, peerAvatar, taName, taAvatar, onBack,
}: {
  lines: PeekChatLine[];
  peerName: string;
  peerAvatar: string | null;
  taName: string;
  taAvatar: string | null;
  onBack: () => void;
}) {
  const [kw, setKw] = useState('');
  const results = useMemo(() => {
    const key = kw.trim().toLowerCase();
    if (!key) return null;
    return lines.map((ln, i) => ({ ln, i })).filter(({ ln }) => ln.text.toLowerCase().includes(key));
  }, [kw, lines]);
  const key = kw.trim();

  return (
    <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
      <PeekWxNav title="查找聊天记录" onBack={onBack} testId="peek-wx-chat-search-back" />
      {/* 搜索框 */}
      <div className="flex shrink-0 items-center gap-2 px-4 pb-2.5 pt-1">
        <div className="flex h-[34px] flex-1 items-center gap-2 rounded-[9px] bg-black/[0.05] px-2.5 dark:bg-white/[0.08]">
          <Search className="h-[15px] w-[15px] shrink-0 text-black/35 dark:text-white/35" strokeWidth={2.2} aria-hidden="true" />
          <input
            autoFocus
            type="text"
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            placeholder="搜索聊天内容"
            aria-label="搜索聊天内容"
            data-testid="peek-wx-chat-search-input"
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-black/30 dark:placeholder:text-white/30"
          />
          {kw && (
            <button type="button" aria-label="清空" onClick={() => setKw('')} className="shrink-0 active:opacity-60">
              <span className="grid h-[16px] w-[16px] place-items-center rounded-full bg-black/25 text-[10px] leading-none text-white dark:bg-white/30">×</span>
            </button>
          )}
        </div>
        <button type="button" onClick={onBack} className="shrink-0 text-[15px] active:opacity-60">
          取消
        </button>
      </div>
      {/* 结果 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        {results === null ? (
          <div className="mt-16 text-center">
            <Search className="mx-auto h-10 w-10 text-black/15 dark:text-white/15" strokeWidth={1.5} aria-hidden="true" />
            <p className="mt-3 text-[14px] text-black/35 dark:text-white/35">输入关键词查找聊天记录</p>
          </div>
        ) : results.length === 0 ? (
          <p className="mt-16 text-center text-[14px] text-black/35 dark:text-white/35">没有找到与「{key}」相关的聊天记录</p>
        ) : (
          <>
            <p className="px-1 pb-2 pt-1 text-[12.5px] text-black/40 dark:text-white/40">
              共 {results.length} 条与「{key}」相关的记录
            </p>
            <div className="overflow-hidden rounded-[10px] bg-white dark:bg-[#1A1A1A]">
              {results.map(({ ln, i }, n) => (
                <div
                  key={i}
                  className={`flex w-full items-start gap-2.5 px-4 py-3 ${n > 0 ? 'border-t border-black/5 dark:border-white/10' : ''}`}
                >
                  <WxAvatar src={ln.me ? taAvatar : peerAvatar} alt={ln.me ? taName : peerName} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[14.5px]">{ln.me ? taName : peerName}</span>
                      <span className="shrink-0 text-[11.5px] text-black/35 dark:text-white/35">TA 手机里存的</span>
                    </span>
                    <span className="mt-0.5 line-clamp-2 block break-all text-[13.5px] leading-[1.45] text-black/60 dark:text-white/60">
                      {ln.text}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// TA 的微信设置（克隆 WxSettingsPage：设置行列表 + 切换账号/退出登录 + 页脚）
// ============================================================================

export function PeekWxSettingsPage({ ctx, onBack }: { ctx: PeekPageCtx; onBack: () => void }) {
  const { charName } = ctx;
  const [subPage, setSubPage] = useState<string | null>(null);
  const [toastMsg, showToast] = usePeekToast();

  // 通用子页（每行都可点开：顶栏 + 说明 + 空态卡）
  if (subPage) {
    const desc: Record<string, string> = {
      账号与安全: `${charName} 的微信号、手机号与登录设备都锁得好好的，你就别想替 TA 改啦`,
      青少年模式: 'TA 不是青少年（至少心里不是），这功能 TA 没开',
      关怀模式: 'TA 嫌字大显老，没开关怀模式',
      消息通知: `${charName} 的消息通知就交给你想象啦——反正 TA 回你回得挺快的`,
      隐私: 'TA 的朋友圈、通讯录与谁能看，都是 TA 自己设的小心思',
      通用: '多语言、字体大小、清理缓存……TA 的微信通用设置和你的差不多',
      关于微信: '微信 · 版本 8.0.x · TA 也在用和你同一套 UI 的微信',
    };
    return (
      <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
        <PeekWxNav title={subPage} onBack={() => setSubPage(null)} />
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-10 pb-16 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/[0.05] text-black/30 dark:bg-white/[0.08] dark:text-white/30" aria-hidden="true">
            <ShieldCheck className="h-8 w-8" strokeWidth={1.6} />
          </span>
          <p className="text-[15px] font-medium">{subPage}</p>
          <p className="text-[13px] leading-relaxed text-black/40 dark:text-white/40">{desc[subPage] ?? '这里只有 TA 自己的小心思'}</p>
          <p className="text-[11px] text-black/30 dark:text-white/30">内容由 AI 生成</p>
        </div>
        {toastMsg && <PeekToast msg={toastMsg} />}
      </div>
    );
  }

  const rows = ['账号与安全', '青少年模式', '关怀模式', '消息通知', '隐私', '通用', '关于微信'];
  return (
    <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
      <PeekWxNav title="设置" onBack={onBack} testId="peek-wx-settings-back" />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-3">
        <div className="overflow-hidden rounded-[10px] bg-white dark:bg-[#1A1A1A]">
          {rows.map((r, i) => (
            <button
              key={r}
              type="button"
              onClick={() => setSubPage(r)}
              className={`flex w-full items-center justify-between px-4 py-3 text-[16px] active:bg-black/5 ${
                i > 0 ? 'border-t border-black/5 dark:border-white/10' : ''
              }`}
            >
              <span>{r}</span>
              <ChevronRight className="h-4 w-4 opacity-30" strokeWidth={2} />
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => showToast('TA 的手机可不能切账号')}
          className="mt-4 w-full rounded-[10px] bg-white py-3 text-center text-[16px] active:bg-black/5 dark:bg-[#1A1A1A]"
        >
          切换账号
        </button>
        <button
          type="button"
          onClick={() => showToast('退不了，这是 TA 的手机')}
          className="mt-2.5 w-full rounded-[10px] bg-white py-3 text-center text-[16px] text-red-500 active:bg-black/5 dark:bg-[#1A1A1A]"
        >
          退出登录
        </button>
        <p className="mt-6 text-center text-[11px] leading-relaxed text-black/30 dark:text-white/30">
          {charName} 的微信设置 · 内容由 AI 生成
        </p>
      </div>
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 看一看（发现 › 看一看：玻璃卡信息流，数据 = TA 的朋友圈）
// ============================================================================

export function PeekWxLookPage({ ctx, onBack }: { ctx: PeekPageCtx; onBack: () => void }) {
  const { pack, charName, contact } = ctx;
  const taAvatar = useTaAvatar(contact);
  const [toastMsg, showToast] = usePeekToast();

  return (
    <div className="peek-page-in relative flex h-full w-full flex-col bg-[#F6F7F9] text-black dark:bg-[#111214] dark:text-white" data-testid="peek-wx-look-page">
      {/* 顶部玻璃条（克隆 WxLookPage） */}
      <div className="shrink-0 bg-[#F6F7F9]/75 pt-[54px] backdrop-blur-xl dark:bg-[#111214]/75">
        <div className="relative flex h-11 items-center px-2">
          <button type="button" aria-label="返回" data-testid="peek-wx-look-back" onClick={onBack} className="active:opacity-60">
            <ChevronLeft className="h-7 w-7" strokeWidth={2} />
          </button>
          <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-[17px] font-semibold">看一看</div>
        </div>
      </div>
      <div className="no-scrollbar min-h-0 flex-1 space-y-7 overflow-y-auto px-4 pb-10 pt-3">
        <section aria-label="TA 朋友圈里的内容">
          <p className="px-2 text-[12.5px] font-semibold tracking-wide text-black/40 dark:text-white/40">
            TA 的朋友圈动态
          </p>
          <div className="mt-2.5 space-y-2.5">
            {pack.moments.length === 0 ? (
              <div className="flex flex-col items-center gap-2 pt-16 text-black/35 dark:text-white/35">
                <Video className="h-9 w-9" strokeWidth={1.2} aria-hidden="true" />
                <p className="text-[13px]">TA 最近没刷到什么值得看的</p>
              </div>
            ) : (
              pack.moments.map((m, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => showToast('完整内容去发现 › 朋友圈看吧')}
                  className="flex w-full items-center gap-3 rounded-[22px] bg-white/60 px-4 py-3.5 text-left backdrop-blur-xl ring-1 ring-white/70 transition-transform active:scale-[0.98] dark:bg-white/[0.06] dark:ring-white/[0.12]"
                >
                  <WxAvatar src={taAvatar} alt={charName} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block break-words text-[14.5px] font-medium leading-snug">{m.text}</span>
                    <span className="mt-1.5 flex items-center gap-2">
                      <span className="rounded-full bg-black/[0.05] px-2 py-[2px] text-[10.5px] font-medium text-black/50 dark:bg-white/[0.08] dark:text-white/50">
                        {charName} 的朋友圈
                      </span>
                      <span className="text-[10.5px] text-black/35 dark:text-white/35">
                        {m.likes.length > 0 ? `${m.likes.length} 赞` : '发布'} · {m.when || '最近'}
                      </span>
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-black/20 dark:text-white/20" aria-hidden="true" />
                </button>
              ))
            )}
          </div>
        </section>
      </div>
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 通用空状态页（视频号 / 扫一扫 / 搜一搜 / 表情 等：顶栏 + 大 icon + 文案）
// ============================================================================

export function PeekWxEmptyPage({
  title, desc, icon, onBack,
}: {
  title: string;
  desc: string;
  icon: ReactNode;
  onBack: () => void;
}) {
  return (
    <div className="peek-page-in relative flex h-full w-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white">
      <PeekWxNav title={title} onBack={onBack} />
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-10 pb-16 text-center">
        <span className="flex h-20 w-20 items-center justify-center rounded-[24px] bg-black/[0.05] text-black/25 dark:bg-white/[0.08] dark:text-white/25" aria-hidden="true">
          {icon}
        </span>
        <p className="text-[15px] font-medium">{title}</p>
        <p className="text-[13px] leading-relaxed text-black/40 dark:text-white/40">{desc}</p>
        <p className="text-[11px] text-black/30 dark:text-white/30">TA 手机里的内容由 AI 生成</p>
      </div>
    </div>
  );
}
