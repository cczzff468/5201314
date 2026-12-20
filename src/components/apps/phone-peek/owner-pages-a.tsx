'use client';

/**
 * 「查手机」TA 的同款 App 内容页 · 页组A（v4.9.81 机主令「抽屉改独立页」）。
 *
 * 本文件 5 个页面与机主手机的同名 App 逐像素共用同一套 UI（结构/颜色/字号对齐真 App 源码），
 * 数据换成 LLM 按 TA 人设与你们的记忆生成的内容（PeekAppCard / PeekEvent）：
 * - PeekCalendarPage   TA 的日历：照抄机主小米风日历月视图（红珊瑚主色 + 年/月大标题 +
 *   周日头月历网格 + 今天红块白字/农历小字/日程色点 + 白卡日程列表），点列表行进
 *   【整页日程详情】（机主 EventDetail 同款：NavBar + 色点标题 + 信息白卡）；
 * - PeekRemindersPage  TA 的提醒事项：IOSNavBar + 圆圈行（已完成实心勾选圆/未完成空心圆）+
 *   已完成折叠区 + 底部毛玻璃新建胶囊栏（展示态）；点行进【整页提醒详情】
 *   （事项全文 / 到期时间 / 已完成状态 / 所属清单白卡）；
 * - PeekClockPage      TA 的时钟：毛玻璃胶囊风格，世界时钟/闹钟/秒表/计时器四 tab（默认闹钟）；
 *   闹钟 = TA 的卡片（右侧开关本地可切、纯展示态），点行进【整页闹钟详情】
 *   （大时间 + 重复/标签/开关只读）；世界时钟城市行点开【该城市时钟页】
 *   （大表盘 + 大数字 + 时差胶囊）；秒表/计时器为机主同款表盘展示态，
 *   按了给轻提示「看 TA 的手机呢，就别按了」；
 * - PeekRecorderPage   TA 的语音备忘录：按日期分组 + 左侧小波形行 + 播放圆钮 +
 *   底部录音舞台（机主同款视觉，展示态）；点行进【整页转写详情】
 *   （波形条 + 时长 + 语音转写全文 + 落款时间）；
 * - PeekCalculatorPage TA 的计算器：竖屏顺序计算 reducer 整套照搬机主 calculator.tsx，
 *   按键全可点、运算正确；显示屏上方「TA 最近在算」入口进【整页计算记录列表】，
 *   每条记录再点开【整页记录详情】（算式大字 + TA 在算什么全文）。计算器主体不动。
 *
 * 五页共同约定：
 * - 页面根均为 flex h-full w-full flex-col 且自带 pt-[54px] 顶垫：全局状态栏悬浮在页面最上层，
 *   根背景色从 y=0 铺满、内容从状态栏下方开始（与机主 App 在 AppWindow 里的呈现一致）；
 * - cards 为空且内容包已生成（createdAt > 0）时自动懒生成一次（useRef 防重，写法同
 *   PeekThemesPage）；生成中显示骨架屏；空态给「点右上角刷新再试一次」；
 * - 每条记录点开都是【单独整页详情界面】（不再用底部抽屉），详情页与列表同根底色、
 *   自带 peek-page-in 进场动画；返回列表用页内 state，返回 TA 主屏才用 ctx.onBack()；
 * - 返回按钮照抄对应机主 App（多数用 BackToHome 传 className="static!"，点击 ctx.onBack()）；
 * - 页面底部小字脚注注明内容由 AI 按 TA 人设与你们的记忆生成；代码内无 emoji，图标一律 lucide。
 */

import {
  useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode,
} from 'react';
import {
  AlarmClock, AudioLines, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  Circle, CircleCheck, Clock, Globe, History, Hourglass, Info, ListTodo, MapPin,
  PictureInPicture2, Play, Plus, RefreshCw, Repeat, Sparkles, Square, Tag, Timer, X,
} from 'lucide-react';
import { BackToHome } from '@/components/ios/BackToHome';
import { IOSNavBar } from '@/components/ios/IOSNavBar';
import { Switch } from '@/components/ui/switch';
import type { PeekAppCard } from '@/lib/phone-peek';
// v4.9.100 机主令「提醒事项/闹钟/日历/语音备忘录也是这样（我添加的 TA 知道哪个是我加的）」：
// 机主用 TA 手机加的条目存 kv（换一批不清）+ 行动日志同步记一笔
import { loadPeekExtras, pushPeekAction, pushPeekExtra, type PeekOwnerExtra } from './peek-store';
// v4.9.100 语音备忘录真录音（按住红钮录，松手存转写——机主同款录音链）
import { useVoiceRecorder, type VoiceRecordResult } from '@/components/apps/voice-input';
import {
  ACCENT, ACCENT_SOFT, BG, CARD, TEXT, TEXT_2, TEXT_3,
  formatDayShort, keyToDate, lunarBadge, todayKey, NavBar, NavTextButton,
} from '@/components/apps/calendar/shared';
import { Card, CardDivider, DayGrid } from '@/components/apps/calendar/widgets';
import type { PeekPageCtx } from './pages';

// ---------------- 共享小工具（本文件内自用，不对外导出） ----------------

function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}

/** v4.9.100 「机主加的」标记胶囊（蓝底——TA 的手机里一眼认出哪条是对象加的） */
function OwnerAddChip({ ownerName }: { ownerName: string | null }) {
  return (
    <span className="shrink-0 rounded-full bg-[#007AFF]/12 px-1.5 py-[2px] text-[10px] font-semibold text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#0A84FF]">
      {(ownerName || '机主').slice(0, 4)}加的
    </span>
  );
}

/** v4.9.100 机主添加小表单（底部弹层：主输入 + 次输入 + 保存/取消；提醒/闹钟/日历共用） */
function PeekAddSheet({
  open, appLabel, ownerName,
  primary, setPrimary, primaryPlaceholder,
  secondary, setSecondary, secondaryPlaceholder,
  onSave, onCancel, saveLabel = '保存', testId,
}: {
  open: boolean;
  appLabel: string;
  ownerName: string | null;
  primary: string;
  setPrimary: (v: string) => void;
  primaryPlaceholder: string;
  secondary?: string;
  setSecondary?: (v: string) => void;
  secondaryPlaceholder?: string;
  onSave: () => void;
  onCancel: () => void;
  saveLabel?: string;
  testId?: string;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-label={`给TA加一条${appLabel}`}
      className="absolute inset-0 z-[80] flex items-end bg-black/40 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        className="w-full rounded-t-[22px] bg-background px-4 pb-[calc(16px+env(safe-area-inset-bottom))] pt-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted-foreground/25" aria-hidden="true" />
        <p className="text-center text-[15.5px] font-semibold text-foreground">给 TA 加一条{appLabel}</p>
        <p className="mt-0.5 text-center text-[11.5px] leading-relaxed text-muted-foreground">
          用 TA 的手机写的，保存后带「{(ownerName || '机主').slice(0, 4)}加的」标记，TA 也会知道
        </p>
        <input
          value={primary}
          onChange={(e) => setPrimary(e.target.value)}
          placeholder={primaryPlaceholder}
          aria-label={primaryPlaceholder}
          data-testid={testId ? `${testId}-primary` : undefined}
          className="mt-3 h-11 w-full rounded-[12px] bg-muted px-3.5 text-[15.5px] text-foreground outline-none placeholder:text-muted-foreground/60"
        />
        {setSecondary ? (
          <input
            value={secondary ?? ''}
            onChange={(e) => setSecondary(e.target.value)}
            placeholder={secondaryPlaceholder ?? ''}
            aria-label={secondaryPlaceholder ?? ''}
            className="mt-2.5 h-11 w-full rounded-[12px] bg-muted px-3.5 text-[15.5px] text-foreground outline-none placeholder:text-muted-foreground/60"
          />
        ) : null}
        <div className="mt-3.5 flex gap-2.5">
          <button
            type="button"
            aria-label="取消"
            onClick={onCancel}
            className="h-12 flex-1 rounded-full bg-muted text-[15.5px] font-medium text-foreground transition active:scale-95"
          >
            取消
          </button>
          <button
            type="button"
            aria-label={saveLabel}
            onClick={onSave}
            data-testid={testId ? `${testId}-save` : undefined}
            className="h-12 flex-1 rounded-full bg-[#007AFF] text-[15.5px] font-semibold text-white shadow-[0_6px_18px_rgba(0,122,255,0.3)] transition active:scale-95 dark:bg-[#0A84FF]"
          >
            {saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 骨架条（生成中占位） */
const SKEL = 'animate-pulse rounded-full bg-black/10 dark:bg-white/15';
const SKEL_SOFT = 'animate-pulse rounded-full bg-black/[0.07] dark:bg-white/10';

/** 轻提示吐司（样式同 pages.tsx 的 PeekToast，本文件内自建一份，不导出） */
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
  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);
  const show = useCallback((m: string) => {
    setMsg(m);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(''), 2600);
  }, []);
  return [msg, show];
}

/** 懒生成：内容为空且包已生成时自动「换一批」一次（attempted ref 防重，写法同 PeekThemesPage） */
function useTaLazyGen(count: number, bootOk: boolean, busy: boolean, refresh: () => void) {
  const attempted = useRef(false);
  useEffect(() => {
    if (count === 0 && bootOk && !busy && !attempted.current) {
      attempted.current = true;
      refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, bootOk, busy]);
}

/**
 * 整页详情的行内返回钮（详情页头一行：「← 列表名」；返回列表用页内 state，
 * 返回 TA 主屏才用 ctx.onBack()——这就是机主令「返回列表用内部 state」的口径）。
 */
function PeekBackBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`返回${label}`}
      className="-ml-1 flex shrink-0 items-center text-[17px] text-foreground transition-opacity active:opacity-50"
    >
      <ChevronLeft className="h-6 w-6" strokeWidth={2.5} />
      <span className="max-w-[140px] truncate">{label}</span>
    </button>
  );
}

/** 详情页信息行（白卡内：图标 + 字段名 + 右对齐值；value 可换行为长文本） */
function DetailRow({
  icon, label, value, valueClass = '',
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  valueClass?: string;
}) {
  return (
    <div className="flex min-h-[44px] items-center gap-2.5 px-4 py-1.5">
      <span className="flex shrink-0 items-center text-muted-foreground/70">{icon}</span>
      <span className="min-w-0 flex-1 truncate text-[15px] text-foreground">{label}</span>
      <span className={`min-w-0 text-right text-[14px] text-muted-foreground ${valueClass}`}>{value}</span>
    </div>
  );
}

/** 详情页脚注（v4.9.89 机主令「类似的提示都删除」：AI 生成说明脚注全量退役——恒渲染空） */
function DetailFootNote({ text }: { text: string }) {
  void text;
  return null;
}

// ============================================================================
// 日历（与机主日历同款：小米风月视图——红珊瑚主色/暖白底/白卡列表；DayGrid 直接复用机主组件）
// ============================================================================

/** 深色变量覆盖（照抄机主 calendar/index.tsx 的 CAL_DARK_VARS：html.dark 时 --cal-* 整组换深色值） */
const CAL_DARK_VARS =
  'dark:[--cal-bg:#18181B] dark:[--cal-card:#27272A] dark:[--cal-text:#F4F4F5] dark:[--cal-text-2:#A1A1AA] dark:[--cal-text-3:#71717A] ' +
  'dark:[--cal-divider:rgba(255,255,255,0.09)] dark:[--cal-accent-soft:rgba(229,73,60,0.18)] dark:[--cal-seg-track:#26262B] dark:[--cal-seg-active:#3F3F46]';

/** 视图胶囊轨道/选中片（同机主 chrome.tsx 的 SEG_TRACK/SEG_ACTIVE） */
const SEG_TRACK = 'var(--cal-seg-track, #F0F0F0)';
const SEG_ACTIVE = 'var(--cal-seg-active, #FFFFFF)';

/** 机主同款五视图（TA 的日历只开放月视图，其余点了给轻提示） */
const CAL_VIEW_TABS = [
  { key: 'year', label: '年' },
  { key: 'month', label: '月' },
  { key: 'week', label: '周' },
  { key: 'day', label: '日' },
  { key: 'agenda', label: '日程' },
];

/** 事件 tag → 日程点颜色（沿用机主日历 EVENT_COLORS 的同款 hex；兜底机主默认紫） */
function eventDotColor(tag: string): string {
  const t = tag || '';
  if (t.includes('纪念') || t.includes('生日') || t.includes('周年')) return '#FF453A';
  if (t.includes('约') || t.includes('恋爱') || t.includes('浪漫')) return '#F98CA5';
  if (t.includes('工作') || t.includes('班') || t.includes('会议')) return '#4C8DF6';
  if (t.includes('旅行') || t.includes('出行') || t.includes('机票')) return '#24C6BE';
  if (t.includes('生活') || t.includes('快递') || t.includes('缴费')) return '#35C759';
  return '#9B5DE5';
}

/** 从日程内容里嗅探地点（最后一个「在」后面的场所短语，遇到动词/标点截断）；呼不上返回空串，详情页就不出地点行 */
function eventLocationOf(what: string): string {
  if (!what.includes('在')) return '';
  const seg =
    what
      .slice(what.lastIndexOf('在') + 1)
      .split(/[\s，,。.！!？?;；、]|和|一起|吃|吃|喝|见|看|玩|逛|约|等|做|买|接|拿|出发|拍照|吃饭|散步/)[0] ?? '';
  return seg.length >= 2 && seg.length <= 14 ? seg : '';
}

export function PeekCalendarPage({ ctx }: { ctx: PeekPageCtx }) {
  const events = ctx.pack.events;
  const busy = ctx.busySection === 'events';
  const bootOk = ctx.pack.createdAt > 0;
  const [toastMsg, showToast] = usePeekToast();
  const [selectedKey, setSelectedKey] = useState(() => todayKey());
  /** 整页日程详情：正在看的日程下标（null = 停在月视图列表） */
  const [detailIdx, setDetailIdx] = useState<number | null>(null);
  /* v4.9.100 机主令「日历也是这样（我添加的 TA 知道哪个是我加的）」：机主同款红底加号真能加——
   *  新日程存 kv（换一批不清），列表里带「机主加的」标记，行动日志同步记一笔 */
  const [calExtras, setCalExtras] = useState<PeekOwnerExtra[]>(() => {
    try {
      return loadPeekExtras(ctx.contact.id, 'calendar');
    } catch {
      return [];
    }
  });
  const [calCompose, setCalCompose] = useState(false);
  const [calWhat, setCalWhat] = useState('');
  const [calWhen, setCalWhen] = useState('');
  const now = useMemo(() => new Date(), []);
  const y = now.getFullYear();
  const m = now.getMonth();

  useTaLazyGen(events.length, bootOk, busy, () => ctx.onRefresh('events'));

  /** 保存机主加的日程（落 kv + 行动日志 + 上屏） */
  const saveCalExtra = () => {
    const what = calWhat.trim();
    if (!what) {
      showToast('写上日程内容再保存吧');
      return;
    }
    try {
      pushPeekExtra(ctx.contact.id, 'calendar', { title: what, text: calWhen.trim() || '今天' });
      setCalExtras(loadPeekExtras(ctx.contact.id, 'calendar'));
      pushPeekAction(ctx.contact.id, `在TA的日历里加了一条日程：“${what.slice(0, 24)}”`);
    } catch { /* kv 异常不阻塞 */ }
    setCalCompose(false);
    setCalWhat('');
    setCalWhen('');
    showToast('已加进 TA 的日历，TA 会知道这条是你加的');
  };

  const ev = detailIdx !== null ? events[detailIdx] : undefined;
  const evLoc = ev ? eventLocationOf(ev.what) : '';

  /** TA 的 events 不解析具体日期：月历上统一打点（有色点 = TA 近期有安排，色取首条 tag） */
  const dotFor = useMemo(
    () => (events.length > 0 ? () => eventDotColor(events[0]?.tag ?? '') : undefined),
    [events]
  );

  return (
    <div
      className={`relative flex h-full w-full flex-col overflow-hidden pt-[54px] text-foreground ${CAL_DARK_VARS}`}
      style={{ backgroundColor: BG }}
    >
      {ev ? (
        /* 整页日程详情（v4.9.81 机主令「抽屉改独立页」：机主 EventDetail 同款——NavBar + 色点标题 + 信息白卡） */
        <div className="peek-page-in flex h-full w-full flex-col overflow-hidden">
          <NavBar left={<NavTextButton label="返回日历" onClick={() => setDetailIdx(null)} />} title="日程详情" />
          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-2">
            {/* 标题区：色点 + 日程内容全文 + 时间 + tag 胶囊（机主同款排版） */}
            <div className="px-1">
              <div className="flex items-start gap-2">
                <span
                  aria-hidden="true"
                  className="mt-[5px] h-4 w-4 shrink-0 rounded-full"
                  style={{ backgroundColor: eventDotColor(ev.tag) }}
                />
                <h2 className="min-w-0 break-words text-[20px] font-bold leading-tight" style={{ color: TEXT }}>
                  {ev.what}
                </h2>
              </div>
              <div className="mt-1.5 text-[15px] leading-snug" style={{ color: TEXT }}>
                {ev.when}
              </div>
              {ev.tag ? (
                <span
                  className="mt-2 inline-block rounded-full px-2.5 py-[3px] text-[12px] font-medium"
                  style={{ backgroundColor: ACCENT_SOFT, color: ACCENT }}
                >
                  {ev.tag}
                </span>
              ) : null}
            </div>
            {/* 信息白卡：何时 / 地点位置（嗅探得到才出）/ 分类（机主同款 Card + CardDivider） */}
            <Card className="mt-3">
              <div className="flex min-h-[44px] items-center gap-2.5 px-4 py-1.5">
                <Clock className="h-4 w-4 shrink-0" style={{ color: TEXT_2 }} strokeWidth={2} aria-hidden="true" />
                <span className="min-w-0 flex-1 text-[15px]" style={{ color: TEXT }}>何时</span>
                <span className="max-w-[58%] truncate text-right text-[14px]" style={{ color: TEXT_2 }}>{ev.when}</span>
              </div>
              {evLoc ? (
                <>
                  <CardDivider />
                  <div className="flex min-h-[44px] items-center gap-2.5 px-4 py-1.5">
                    <MapPin className="h-4 w-4 shrink-0" style={{ color: TEXT_2 }} strokeWidth={2} aria-hidden="true" />
                    <span className="min-w-0 flex-1 text-[15px]" style={{ color: TEXT }}>地点位置</span>
                    <span className="max-w-[58%] truncate text-right text-[14px]" style={{ color: TEXT_2 }}>{evLoc}</span>
                  </div>
                </>
              ) : null}
              <CardDivider />
              <div className="flex min-h-[44px] items-center gap-2.5 px-4 py-1.5">
                <Tag className="h-4 w-4 shrink-0" style={{ color: TEXT_2 }} strokeWidth={2} aria-hidden="true" />
                <span className="min-w-0 flex-1 text-[15px]" style={{ color: TEXT }}>分类</span>
                <span className="max-w-[58%] truncate text-right text-[14px]" style={{ color: TEXT_2 }}>{ev.tag || '生活'}</span>
              </div>
            </Card>
            {/* v4.9.89 机主令：AI 生成提示删除 */}
          </div>
        </div>
      ) : (
        <>
      {/* 页头（照抄机主日历 CalChrome：返回 + 白底红图标 + 年/月大标题 + 画中画/换一批） */}
      <div className="flex shrink-0 items-center justify-between pl-1 pr-3">
        <div className="flex items-center gap-2">
          <BackToHome className="static!" onClick={ctx.onBack} />
          <span
            aria-hidden="true"
            className="flex h-[30px] w-[30px] items-center justify-center rounded-[8px] bg-white dark:bg-zinc-800/95"
            style={{ boxShadow: '0 1px 3px rgba(41,36,31,0.10)' }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <rect x="1.5" y="2.5" width="13" height="11.5" rx="3" stroke={ACCENT} strokeWidth="1.7" />
              <line x1="4.6" y1="6.6" x2="11.4" y2="6.6" stroke={ACCENT} strokeWidth="1.6" strokeLinecap="round" />
              <line x1="4.6" y1="9.9" x2="9" y2="9.9" stroke={ACCENT} strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </span>
          <div className="flex flex-col items-start">
            <span className="flex items-baseline leading-none">
              <span className="text-[24px] font-bold tracking-tight" style={{ color: TEXT }}>
                {y}/
              </span>
              <span className="text-[24px] font-bold tracking-tight" style={{ color: ACCENT }}>
                {pad2(m + 1)}
              </span>
            </span>
            <span className="mt-[3px] text-[11px] leading-none" style={{ color: TEXT_2 }}>
              TA 的日程
            </span>
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="机主同款画中画入口（TA 的日历只能看）"
            onClick={() => showToast('TA 的日历就用月视图看吧')}
            className="flex h-8 w-8 items-center justify-center rounded-full transition-opacity active:opacity-50"
            style={{ color: TEXT }}
          >
            <PictureInPicture2 className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="换一批 TA 的日程"
            disabled={busy}
            onClick={() => ctx.onRefresh('events')}
            className="flex h-8 w-8 items-center justify-center rounded-full transition-opacity active:opacity-50 disabled:opacity-40"
            style={{ color: TEXT }}
          >
            <RefreshCw className={`h-[18px] w-[18px] ${busy ? 'animate-spin' : ''}`} strokeWidth={2.1} />
          </button>
        </div>
      </div>

      {/* 视图切换胶囊（机主同款；TA 的日历只看月视图，点其他 tab 给轻提示） */}
      <div
        role="tablist"
        aria-label="视图切换"
        className="mx-4 mt-2.5 grid h-9 shrink-0 grid-cols-5 rounded-full"
        style={{ backgroundColor: SEG_TRACK }}
      >
        {CAL_VIEW_TABS.map((t) => {
          const active = t.key === 'month';
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                if (!active) showToast('翻 TA 的日历，就用月视图看吧');
              }}
              className="flex items-center justify-center rounded-full text-[13px] transition-all duration-200"
              style={
                active
                  ? { backgroundColor: SEG_ACTIVE, boxShadow: '0 1px 4px rgba(41,36,31,0.10)', color: TEXT, fontWeight: 500 }
                  : { color: TEXT_2 }
              }
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 月历网格（机主同款 DayGrid：周日起始、今天红块白字 + 底部红条 + 农历小字 + 日程色点） */}
      <div className="shrink-0 px-2 pt-1.5">
        <DayGrid y={y} m={m} selectedKey={selectedKey} dotFor={dotFor} onSelect={setSelectedKey} cellH={48} />
      </div>

      {/* 当日行（日期 + 今天徽章 + 农历 + 机主同款红底加号；展示态） */}
      <div className="flex shrink-0 items-center justify-between px-5 pt-1.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[16px] font-semibold leading-tight" style={{ color: TEXT }}>
              {formatDayShort(selectedKey)}
            </span>
            {selectedKey === todayKey() && (
              <span
                className="rounded-full px-2 py-[1px] text-[11px] font-medium leading-[16px]"
                style={{ backgroundColor: ACCENT, color: '#FFFFFF' }}
              >
                今天
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate text-[12px] leading-tight" style={{ color: TEXT_3 }}>
            {lunarBadge(keyToDate(selectedKey)).full}
          </div>
        </div>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label="新建日程（用 TA 的手机加一条，TA 会知道是你加的）"
            data-testid="peek-cal-add"
            onClick={() => {
              setCalWhat('');
              setCalWhen('');
              setCalCompose(true);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-full transition active:scale-95"
            style={{ backgroundColor: ACCENT_SOFT, color: ACCENT }}
          >
            <Plus className="h-4 w-4" strokeWidth={2.4} />
          </button>
        </div>
      </div>

      {/* TA 的近期日程列表（白卡行：红竖条 + what + when + tag 胶丸；v4.9.81 点行进整页详情） */}
      <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-2 pt-2">
        {busy && events.length === 0 ? (
          <div
            className="overflow-hidden rounded-[14px] px-4 py-3"
            style={{ backgroundColor: CARD, boxShadow: '0 1px 4px rgba(41,36,31,0.04)' }}
            aria-label="正在生成 TA 的日程"
          >
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3 py-2.5">
                <span className={`h-9 w-[3px] shrink-0 rounded-full ${SKEL}`} />
                <div className="flex-1 space-y-1.5">
                  <span className={`block h-3.5 w-2/5 ${SKEL}`} />
                  <span className={`block h-3 w-3/5 ${SKEL_SOFT}`} />
                </div>
                <span className={`h-4 w-14 shrink-0 ${SKEL}`} />
              </div>
            ))}
            <p className="flex items-center justify-center gap-1.5 pb-1 text-[12px]" style={{ color: TEXT_2 }}>
              <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
              正在翻 TA 的日程…
            </p>
          </div>
        ) : events.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 pt-14 text-center">
            <CalendarDays className="h-10 w-10 opacity-30" style={{ color: TEXT }} aria-hidden="true" />
            <span className="text-[14px]" style={{ color: TEXT_2 }}>
              {bootOk ? '还没翻到 TA 的日程' : 'TA 的手机内容还没有生成成功'}
            </span>
            <span className="text-[12px]" style={{ color: TEXT_3 }}>
              {bootOk ? '点右上角刷新再试一次' : '先回 TA 的主屏重新生成内容'}
            </span>
          </div>
        ) : (
          <>
            {calExtras.length > 0 && (
              <>
                <div className="mb-1.5 px-1 text-[12px]" style={{ color: TEXT_2 }}>
                  {ctx.ownerName || '机主'}加的 · 共 {calExtras.length} 条
                </div>
                <div
                  className="mb-2.5 overflow-hidden rounded-[14px]"
                  style={{ backgroundColor: CARD, boxShadow: '0 1px 4px rgba(41,36,31,0.04)' }}
                >
                  <div className="divide-y" style={{ borderColor: 'rgba(41,36,31,0.05)' }}>
                    {calExtras.map((e) => (
                      <div key={e.id} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                        <span
                          className="h-9 w-[3px] shrink-0 rounded-full"
                          style={{ backgroundColor: ACCENT }}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="min-w-0 flex-1 truncate text-[15px] font-medium leading-tight" style={{ color: TEXT }}>
                              {e.title}
                            </span>
                            <OwnerAddChip ownerName={ctx.ownerName} />
                          </span>
                          <span className="mt-0.5 block truncate text-[12px] leading-tight" style={{ color: TEXT_2 }}>
                            {e.text || '今天'}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
            <div className="mb-1.5 px-1 text-[12px]" style={{ color: TEXT_2 }}>
              TA 的近期日程 · 共 {events.length} 条
            </div>
            <div
              className="overflow-hidden rounded-[14px]"
              style={{ backgroundColor: CARD, boxShadow: '0 1px 4px rgba(41,36,31,0.04)' }}
            >
              <div className="divide-y" style={{ borderColor: 'rgba(41,36,31,0.05)' }}>
                {events.map((e, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setDetailIdx(i)}
                    aria-label={`查看日程 ${e.what}`}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-black/[0.03]"
                  >
                    <span
                      className="h-9 w-[3px] shrink-0 rounded-full"
                      style={{ backgroundColor: eventDotColor(e.tag) }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium leading-tight" style={{ color: TEXT }}>
                        {e.what}
                      </span>
                      <span className="mt-0.5 block truncate text-[12px] leading-tight" style={{ color: TEXT_2 }}>
                        {e.when}
                      </span>
                    </span>
                    {e.tag ? (
                      <span
                        className="shrink-0 rounded-full px-2 py-[2px] text-[11px] font-medium leading-tight"
                        style={{ backgroundColor: ACCENT_SOFT, color: ACCENT }}
                      >
                        {e.tag}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </div>
            {/* v4.9.89 机主令：AI 生成提示删除 */}
          </>
        )}
      </div>
        </>
      )}

      {/* v4.9.100 机主加日程表单（底部弹层） */}
      <PeekAddSheet
        open={calCompose}
        appLabel="日程"
        ownerName={ctx.ownerName}
        primary={calWhat}
        setPrimary={setCalWhat}
        primaryPlaceholder="日程内容（如 周六一起看展）"
        secondary={calWhen}
        setSecondary={setCalWhen}
        secondaryPlaceholder="时间（如 周六 14:00，不填就今天）"
        onSave={saveCalExtra}
        onCancel={() => setCalCompose(false)}
        testId="peek-cal"
      />

      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 提醒事项（与机主提醒事项同款：IOSNavBar + 圆圈行 + 已完成折叠区 + 底部快速新建胶囊栏）
// ============================================================================

/** tag 含「已完成」判完成（注意「未完成/进行中」不算完成） */
function reminderDone(tag: string): boolean {
  const t = (tag || '').trim();
  if (t.includes('未完成') || t.includes('进行中') || t.includes('待办')) return false;
  return t.includes('已完成') || t === '完成' || t.includes('已办');
}

/** 到期小字是否标红（机主口径：今天到期/已过期红字） */
function reminderDueRed(when: string): boolean {
  return when.includes('今天') || when.includes('过期') || when.includes('逾期');
}

/** 归属清单名（提醒数据没带清单，按内容关键词归到 TA 自己的清单里；详情页「所属清单」行用） */
function reminderListOf(c: PeekAppCard): string {
  const s = `${c.title} ${c.text} ${c.tag}`;
  if (/机主|生日|纪念|恋爱|约会|周年|惊喜|礼物/.test(s)) return '和机主的日子';
  if (/工作|会议|项目|汇报|上班|老板/.test(s)) return '工作';
  if (/快递|缴费|房租|水电|超市|体检|牙|剪发/.test(s)) return '生活';
  return '提醒事项';
}

export function PeekRemindersPage({ ctx }: { ctx: PeekPageCtx }) {
  const cards = ctx.pack.apps?.reminders ?? [];
  const busy = ctx.busyApp === 'reminders';
  const bootOk = ctx.pack.createdAt > 0;
  const [toastMsg, showToast] = usePeekToast();
  const [showCompleted, setShowCompleted] = useState(true);
  /** 整页提醒详情：正在看的提醒下标（null = 停在列表） */
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  /* v4.9.100 机主令「提醒事项也是这样（我添加的 TA 知道哪个是我加的）」：底部「新提醒」真能建——
   *  存 kv（换一批不清），列表里带「机主加的」标记，行动日志同步记一笔 */
  const [remExtras, setRemExtras] = useState<PeekOwnerExtra[]>(() => {
    try {
      return loadPeekExtras(ctx.contact.id, 'reminders');
    } catch {
      return [];
    }
  });
  const [remCompose, setRemCompose] = useState(false);
  const [remTitle, setRemTitle] = useState('');
  const [remWhen, setRemWhen] = useState('');

  /** 保存机主加的提醒（落 kv + 行动日志 + 上屏） */
  const saveRemExtra = () => {
    const t = remTitle.trim();
    if (!t) {
      showToast('写上要提醒什么再保存吧');
      return;
    }
    try {
      pushPeekExtra(ctx.contact.id, 'reminders', { title: t, text: remWhen.trim() || '今天' });
      setRemExtras(loadPeekExtras(ctx.contact.id, 'reminders'));
      pushPeekAction(ctx.contact.id, `在TA的提醒事项里加了一条：“${t.slice(0, 24)}”`);
    } catch { /* kv 异常不阻塞 */ }
    setRemCompose(false);
    setRemTitle('');
    setRemWhen('');
    showToast('已加进 TA 的提醒事项，TA 会知道这条是你加的');
  };

  useTaLazyGen(cards.length, bootOk, busy, () => ctx.onRefreshApp('reminders'));

  const pending = useMemo(
    () => cards.map((c, i) => ({ c, i })).filter(({ c }) => !reminderDone(c.tag)),
    [cards]
  );
  const completed = useMemo(
    () => cards.map((c, i) => ({ c, i })).filter(({ c }) => reminderDone(c.tag)),
    [cards]
  );

  const cur = openIdx !== null ? cards[openIdx] : undefined;
  const curDone = cur ? reminderDone(cur.tag) : false;
  const curList = cur ? reminderListOf(cur) : '';

  /** 行渲染（机主 ReminderRow 同款：左圆圈 + 17px 标题 + 13px 到期/备注 + Info 图标） */
  const renderRow = ({ c, i }: { c: PeekAppCard; i: number }) => {
    const done = reminderDone(c.tag);
    return (
      <div
        key={i}
        role="button"
        tabIndex={0}
        onClick={() => setOpenIdx(i)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpenIdx(i);
          }
        }}
        className="flex w-full cursor-pointer items-start gap-3 py-2.5 pl-4 pr-3 text-left transition-colors active:bg-muted/50"
      >
        <span
          aria-hidden="true"
          className={`mt-[2px] flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-all duration-200 ${
            done ? 'border-foreground bg-foreground' : 'border-muted-foreground/40 bg-transparent'
          }`}
        >
          <Check
            className={`h-3 w-3 text-background transition-transform duration-200 ${done ? 'scale-100' : 'scale-0'}`}
            strokeWidth={3.5}
          />
        </span>
        <div className="min-w-0 flex-1">
          <div className={`truncate text-[17px] leading-snug ${done ? 'text-muted-foreground line-through' : ''}`}>
            {c.title}
          </div>
          {c.text ? (
            <div className="mt-0.5 truncate text-[13px] leading-snug text-muted-foreground/70">{c.text}</div>
          ) : null}
          {c.when || c.tag ? (
            <div className="mt-1 flex items-center gap-2">
              {c.when ? (
                <span
                  className={`min-w-0 truncate text-[13px] leading-snug ${
                    reminderDueRed(c.when) ? 'text-[#FF453A]' : 'text-muted-foreground'
                  }`}
                >
                  {c.when}
                </span>
              ) : null}
              {c.tag ? (
                <span className="shrink-0 rounded-full bg-black/[0.04] px-2 py-[1px] text-[11px] font-medium leading-tight text-muted-foreground dark:bg-white/10">
                  {c.tag}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        <span aria-hidden="true" className="shrink-0 self-center p-1">
          <Info className="h-5 w-5 text-muted-foreground/60" strokeWidth={1.8} />
        </span>
      </div>
    );
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-background pt-[54px] text-foreground">
      {cur ? (
        /* 整页提醒详情（v4.9.81 机主令「抽屉改独立页」：事项全文 / 到期时间 / 已完成状态 / 所属清单白卡） */
        <div className="peek-page-in flex h-full w-full flex-col overflow-hidden">
          <IOSNavBar
            inline
            statusPad={false}
            title="提醒详情"
            left={<PeekBackBtn label="提醒事项" onClick={() => setOpenIdx(null)} />}
          />
          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
            <div className="mt-2 rounded-[20px] bg-white/60 p-4 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
              {/* 事项全文（已完成划掉，同列表口径） */}
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className={`mt-[3px] flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-[1.5px] ${
                    curDone ? 'border-foreground bg-foreground' : 'border-muted-foreground/40'
                  }`}
                >
                  <Check
                    className={`h-3.5 w-3.5 text-background transition-transform duration-200 ${curDone ? 'scale-100' : 'scale-0'}`}
                    strokeWidth={3.5}
                  />
                </span>
                <h2
                  className={`min-w-0 flex-1 break-words text-[21px] font-semibold leading-snug ${
                    curDone ? 'text-muted-foreground line-through' : 'text-foreground'
                  }`}
                >
                  {cur.title}
                </h2>
              </div>
              {/* 到期时间 / 已完成状态 / 所属清单 */}
              <div className="mt-3 divide-y divide-border/60">
                <DetailRow
                  icon={<Clock className="h-4 w-4" strokeWidth={2} aria-hidden="true" />}
                  label="到期时间"
                  value={
                    <span className={reminderDueRed(cur.when || '') ? 'text-[#FF453A]' : ''}>
                      {cur.when || 'TA 没设到期'}
                    </span>
                  }
                />
                <DetailRow
                  icon={
                    curDone ? (
                      <CircleCheck className="h-4 w-4 text-[#34C759]" strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <Circle className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    )
                  }
                  label="状态"
                  value={curDone ? '已完成' : '未完成'}
                />
                <DetailRow
                  icon={<ListTodo className="h-4 w-4" strokeWidth={2} aria-hidden="true" />}
                  label="所属清单"
                  value={curList}
                />
              </div>
            </div>
            {/* 备注全文（text 全量展示） */}
            {cur.text ? (
              <div className="mt-3 rounded-[20px] bg-white/60 p-4 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
                <p className="text-[11px] font-medium tracking-wide text-muted-foreground/70">备注</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">
                  {cur.text}
                </p>
              </div>
            ) : null}
            {cur.tag ? (
              <span className="mt-3 inline-block rounded-full bg-black/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground dark:bg-white/10">
                {cur.tag}
              </span>
            ) : null}
            <DetailFootNote text="这条提醒由 AI 按人设与你们的记忆生成" />
          </div>
        </div>
      ) : (
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto">
        <IOSNavBar
          inline
          statusPad={false}
          title="提醒事项"
          left={<BackToHome className="static!" onClick={ctx.onBack} />}
          right={
            <button
              type="button"
              aria-label="换一批 TA 的提醒事项"
              disabled={busy}
              onClick={() => ctx.onRefreshApp('reminders')}
              className="text-foreground transition-opacity active:opacity-50 disabled:opacity-40"
            >
              <RefreshCw className={`h-6 w-6 ${busy ? 'animate-spin' : ''}`} />
            </button>
          }
        />

        {cards.length > 0 ? (
          <div className="px-5 pb-1 pt-0.5 text-[13px] text-muted-foreground">{pending.length} 项未完成</div>
        ) : null}

        <div className="px-4 pb-[124px] pt-1">
          {busy && cards.length === 0 ? (
            <div
              className="overflow-hidden rounded-[20px] bg-white/60 p-4 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]"
              aria-label="正在生成 TA 的提醒事项"
            >
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 border-b border-border/40 py-2.5 last:border-b-0 dark:border-white/[0.06]">
                  <span className={`h-5 w-5 shrink-0 rounded-full ${SKEL}`} />
                  <div className="flex-1 space-y-1.5">
                    <span className={`block h-4 w-2/5 ${SKEL}`} />
                    <span className={`block h-3 w-3/5 ${SKEL_SOFT}`} />
                  </div>
                  <span className={`h-5 w-5 shrink-0 ${SKEL}`} />
                </div>
              ))}
              <p className="mt-3 flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                正在翻 TA 的提醒事项…
              </p>
            </div>
          ) : cards.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 pt-24 text-muted-foreground">
              <CircleCheck className="h-14 w-14 opacity-40" strokeWidth={1.1} />
              <div className="text-[17px] font-medium text-foreground/70">
                {bootOk ? '还没翻到 TA 的提醒事项' : 'TA 的手机内容还没有生成成功'}
              </div>
              <div className="text-[13px]">{bootOk ? '点右上角刷新再试一次' : '先回 TA 的主屏重新生成内容'}</div>
            </div>
          ) : (
            <div className="divide-y divide-border/60 overflow-hidden rounded-[20px] bg-white/60 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
              {/* v4.9.100 机主加的提醒（永远在最上，带标记） */}
              {remExtras.map((e) => (
                <div key={e.id} className="flex w-full items-start gap-3 py-2.5 pl-4 pr-3 text-left">
                  <span
                    aria-hidden="true"
                    className="mt-[2px] flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[#007AFF]/50 bg-[#007AFF]/10"
                  >
                    <Plus className="h-3 w-3 text-[#007AFF]" strokeWidth={3} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-[17px] leading-snug text-foreground">{e.title}</span>
                      <OwnerAddChip ownerName={ctx.ownerName} />
                    </div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <span className="min-w-0 truncate text-[13px] leading-snug text-muted-foreground">{e.text || '今天'}</span>
                    </div>
                  </div>
                </div>
              ))}
              {pending.map(renderRow)}
              {completed.length > 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => setShowCompleted((v) => !v)}
                    className="flex w-full items-center gap-1 px-4 py-2.5 text-left"
                    aria-expanded={showCompleted}
                  >
                    <ChevronRight
                      className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 ${
                        showCompleted ? 'rotate-90' : ''
                      }`}
                      strokeWidth={2.2}
                    />
                    <span className="text-[17px] font-medium text-muted-foreground">已完成</span>
                    <span className="ml-auto text-[13px] text-muted-foreground">{completed.length}</span>
                  </button>
                  {showCompleted ? completed.map(renderRow) : null}
                </>
              ) : null}
            </div>
          )}
          {/* v4.9.89 机主令：AI 生成提示删除 */}
        </div>
      </div>
      )}

      {/* 底部快速新建栏（机主同款视觉；v4.9.100 机主令「提醒事项也是这样」——真能给 TA 建） */}
      {!cur ? (
        <div className="absolute inset-x-4 bottom-[34px] z-30">
          <button
            type="button"
            onClick={() => {
              setRemTitle('');
              setRemWhen('');
              setRemCompose(true);
            }}
            aria-label="新提醒（用 TA 的手机建一条，TA 会知道是你加的）"
            data-testid="peek-rem-add"
            className="flex w-full items-center gap-3 rounded-full bg-white/60 px-4 py-3 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl transition active:scale-[0.98] dark:bg-white/[0.06] dark:ring-white/[0.09]"
          >
            <Plus className="h-6 w-6 shrink-0 text-muted-foreground/70" strokeWidth={2} />
            <span className="h-6 text-[17px] leading-6 text-muted-foreground/60">新提醒</span>
          </button>
        </div>
      ) : null}

      {/* v4.9.100 机主加提醒表单（底部弹层） */}
      <PeekAddSheet
        open={remCompose}
        appLabel="提醒"
        ownerName={ctx.ownerName}
        primary={remTitle}
        setPrimary={setRemTitle}
        primaryPlaceholder="要提醒 TA 什么（如 记得吃胃药）"
        secondary={remWhen}
        setSecondary={setRemWhen}
        secondaryPlaceholder="到期时间（如 明天 9:00，不填就今天）"
        onSave={saveRemExtra}
        onCancel={() => setRemCompose(false)}
        testId="peek-rem"
      />

      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 时钟（与机主时钟同款：毛玻璃胶囊——底渐变 + 浮起胶囊 tab 条；默认落在「闹钟」）
// ============================================================================

/** 毛玻璃卡（机主 clock.tsx 的卡片统一材质） */
const GLASS_CARD =
  'bg-white/[0.62] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-black/[0.05] backdrop-blur-2xl dark:bg-white/[0.07] dark:ring-white/[0.08]';

const CLOCK_TABS = [
  { label: '世界时钟', icon: Globe },
  { label: '闹钟', icon: AlarmClock },
  { label: '秒表', icon: Timer },
  { label: '计时器', icon: Hourglass },
] as const;

/** 每个时区缓存一个 HH:mm:ss 格式化器（机主 clock.tsx 同款口径） */
const tzFmtCache = new Map<string, Intl.DateTimeFormat>();
function tzTime(tz: string, now: Date): string {
  let f = tzFmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('zh-CN', {
      timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    });
    tzFmtCache.set(tz, f);
  }
  return f.format(now).replace(/^24:/, '00:');
}

/** 世界时钟副标题："今天，+N小时"（机主 clock.tsx 的 offsetLabel 同款口径） */
function tzOffsetLabel(tz: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (t: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === t)?.value ?? '0';
  const ymd = `${get('year')}-${get('month')}-${get('day')}`;
  const localYmd = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const day = ymd === localYmd ? '今天' : ymd < localYmd ? '昨天' : '明天';
  let diff = ((parseInt(get('hour'), 10) % 24) * 60 + parseInt(get('minute'), 10)) - (now.getHours() * 60 + now.getMinutes());
  if (diff > 720) diff -= 1440;
  else if (diff <= -720) diff += 1440;
  const abs = Math.abs(diff);
  return `${day}，${diff < 0 ? '-' : '+'}${Math.floor(abs / 60)}小时${abs % 60 > 0 ? `${abs % 60}分` : ''}`;
}

/** SVG 指针表盘（照抄机主 clock.tsx 的 AnalogClockFace：黑白灰刻度 + iOS 橙秒针） */
function PeekAnalogFace({
  h, m, s, size, detailed = false,
}: {
  h: number;
  m: number;
  s: number;
  size: number;
  detailed?: boolean;
}) {
  const hourAngle = ((h % 12) + m / 60) * 30;
  const minuteAngle = (m + s / 60) * 6;
  const secondAngle = s * 6;

  const ticks: ReactNode[] = [];
  if (detailed) {
    for (let i = 0; i < 60; i += 1) {
      const major = i % 5 === 0;
      ticks.push(
        <line
          key={i}
          x1={50}
          y1={6.5}
          x2={50}
          y2={major ? 13 : 10.5}
          stroke="currentColor"
          strokeWidth={major ? 2.4 : 1.1}
          strokeLinecap="round"
          transform={`rotate(${i * 6} 50 50)`}
          className="text-muted-foreground"
          opacity={major ? 0.9 : 0.4}
        />
      );
    }
  } else {
    for (let i = 0; i < 12; i += 1) {
      ticks.push(
        <line
          key={i}
          x1={50}
          y1={7}
          x2={50}
          y2={11}
          stroke="currentColor"
          strokeWidth={2.8}
          strokeLinecap="round"
          transform={`rotate(${i * 30} 50 50)`}
          className="text-muted-foreground"
          opacity={0.5}
        />
      );
    }
  }

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className="text-foreground"
      role="img"
      aria-label={`${pad2(h)}:${pad2(m)}:${pad2(s)}`}
    >
      {detailed && <circle cx={50} cy={50} r={48.5} className="fill-muted/40 stroke-border" strokeWidth={1} />}
      {ticks}
      <line
        x1={50}
        y1={detailed ? 53 : 52}
        x2={50}
        y2={detailed ? 28 : 30}
        stroke="currentColor"
        strokeWidth={detailed ? 5 : 7}
        strokeLinecap="round"
        transform={`rotate(${hourAngle} 50 50)`}
      />
      <line
        x1={50}
        y1={detailed ? 54 : 53}
        x2={50}
        y2={detailed ? 20 : 23}
        stroke="currentColor"
        strokeWidth={detailed ? 3.5 : 5}
        strokeLinecap="round"
        transform={`rotate(${minuteAngle} 50 50)`}
      />
      <line
        x1={50}
        y1={detailed ? 56 : 54}
        x2={50}
        y2={detailed ? 16 : 21}
        stroke="#FF9F0A"
        strokeWidth={detailed ? 1.5 : 2}
        strokeLinecap="round"
        transform={`rotate(${secondAngle} 50 50)`}
      />
      {detailed ? (
        <>
          <circle cx={50} cy={50} r={2.6} fill="currentColor" />
          <circle cx={50} cy={50} r={1.1} fill="#FF9F0A" />
        </>
      ) : (
        <circle cx={50} cy={50} r={2.2} fill="currentColor" />
      )}
    </svg>
  );
}

/** 世界时钟的城市行数据（列表与城市详情页共用） */
interface PeekCity {
  name: string;
  tz: string;
  note: string;
}

/** 世界时钟 tab：英雄时钟 + 城市行（北京 = TA 所在，另有机主城市卡与一座外地城市；点行进城市时钟页） */
function PeekWorldClockTab({ cities, now, onOpenCity }: { cities: PeekCity[]; now: Date; onOpenCity: (c: PeekCity) => void }) {
  const localH = now.getHours();
  const localM = now.getMinutes();
  const localS = now.getSeconds();
  const localDateLabel = `${now.getMonth() + 1}月${now.getDate()}日 星期${'日一二三四五六'.charAt(now.getDay())}`;

  return (
    <div className="relative flex h-full flex-col">
      <div className="thin-scrollbar flex-1 overflow-y-auto pb-[112px]">
        {/* 英雄时钟（机主同款：指针表盘 + 大数字本地时间 + 日期小字） */}
        <div className={`mx-4 mb-3 mt-2 overflow-hidden rounded-[28px] ${GLASS_CARD}`}>
          <div className="flex flex-col items-center px-4 pb-6 pt-7">
            <PeekAnalogFace h={localH} m={localM} s={localS} size={176} detailed />
            <div className="mt-5 flex items-baseline gap-1.5">
              <span className="text-[38px] font-light leading-none tracking-tight tabular-nums">
                {`${pad2(localH)}:${pad2(localM)}`}
              </span>
              <span className="w-[26px] text-[20px] font-light leading-none tabular-nums text-muted-foreground">
                {pad2(localS)}
              </span>
            </div>
            <div className="mt-2.5 text-[13px] leading-none text-muted-foreground">{localDateLabel}</div>
          </div>
        </div>
        {/* 城市行（机主同款排版：城市名 + 时差胶囊 + 迷你表盘 + 大时间 + 小秒；v4.9.81 点行进城市时钟页） */}
        <div className={`mx-4 mt-1 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] ${GLASS_CARD} dark:divide-white/[0.06]`}>
          {cities.map((city) => {
            const full = tzTime(city.tz, now);
            const clockH = parseInt(full.slice(0, 2), 10) % 24;
            const clockM = parseInt(full.slice(3, 5), 10);
            const clockS = parseInt(full.slice(6, 8), 10);
            return (
              <button
                key={city.name}
                type="button"
                onClick={() => onOpenCity(city)}
                aria-label={`查看 ${city.name} 的时钟`}
                className="flex w-full select-none items-center gap-3 py-[15px] pl-5 pr-4 text-left transition-colors active:bg-black/[0.03]"
              >
                <div className="flex min-w-0 flex-1 flex-col items-start gap-[7px]">
                  <div className="flex w-full items-center gap-1.5">
                    <span className="max-w-full truncate text-[20px] font-medium leading-tight">{city.name}</span>
                    {city.note ? (
                      <span className="shrink-0 rounded-full bg-black/[0.04] px-2 py-[3px] text-[10px] font-medium leading-none text-muted-foreground ring-1 ring-black/[0.05] backdrop-blur-xl dark:bg-white/[0.07] dark:ring-white/[0.08]">
                        {city.note}
                      </span>
                    ) : null}
                  </div>
                  <span className="max-w-[170px] truncate rounded-full bg-black/[0.04] px-2.5 py-[3px] text-[11px] font-medium leading-none text-muted-foreground ring-1 ring-black/[0.05] backdrop-blur-xl dark:bg-white/[0.07] dark:ring-white/[0.08]">
                    {tzOffsetLabel(city.tz, now)}
                  </span>
                </div>
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/[0.04] ring-1 ring-black/[0.05] backdrop-blur-xl dark:bg-white/[0.07] dark:ring-white/[0.08]">
                  <PeekAnalogFace h={clockH} m={clockM} s={clockS} size={26} />
                </div>
                <div className="flex shrink-0 items-baseline gap-1">
                  <span className="text-[38px] font-light leading-none tracking-tight tabular-nums">{full.slice(0, 5)}</span>
                  <span className="w-[22px] text-[15px] font-light leading-none tabular-nums text-muted-foreground">
                    {full.slice(6, 8)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** 城市时钟页（世界时钟城市行点开：大表盘 + 大数字当地时间 + 当地日期 + 时差胶囊） */
function PeekCityClockPage({ city, onBack }: { city: PeekCity; onBack: () => void }) {
  const [now, setNow] = useState(() => new Date());
  // 实时时钟：1s 一跳
  useEffect(() => {
    const iv = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(iv);
  }, []);

  const full = tzTime(city.tz, now);
  const clockH = parseInt(full.slice(0, 2), 10) % 24;
  const clockM = parseInt(full.slice(3, 5), 10);
  const clockS = parseInt(full.slice(6, 8), 10);
  let cityDate = '';
  try {
    cityDate = new Intl.DateTimeFormat('zh-CN', {
      timeZone: city.tz, month: 'long', day: 'numeric', weekday: 'long',
    }).format(now);
  } catch {
    cityDate = `${now.getMonth() + 1}月${now.getDate()}日`;
  }

  return (
    <div className="peek-page-in flex h-full w-full flex-col overflow-hidden">
      <IOSNavBar inline statusPad={false} title={city.name} left={<PeekBackBtn label="世界时钟" onClick={onBack} />} />
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 overflow-y-auto px-6 pb-[60px]">
        <div className={`grid h-[208px] w-[208px] place-items-center rounded-full ${GLASS_CARD}`}>
          <PeekAnalogFace h={clockH} m={clockM} s={clockS} size={176} detailed />
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[56px] font-light leading-none tracking-tight tabular-nums">{full.slice(0, 5)}</span>
          <span className="w-[32px] text-[24px] font-light leading-none tabular-nums text-muted-foreground">
            {full.slice(6, 8)}
          </span>
        </div>
        <div className="text-[14px] text-muted-foreground">{cityDate} · {city.name}当地时间</div>
        <span className="rounded-full bg-black/[0.04] px-3.5 py-[5px] text-[12px] font-medium text-muted-foreground ring-1 ring-black/[0.05] backdrop-blur-xl dark:bg-white/[0.07] dark:ring-white/[0.08]">
          与 TA 所在时差 {tzOffsetLabel(city.tz, now)}
        </span>
        {city.note ? <p className="text-[12px] text-muted-foreground/70">{city.note}</p> : null}
      </div>
    </div>
  );
}

/** 闹钟重复文案（从闹钟标签里嗅探；呼不上就「仅响一次」） */
function alarmRepeatOf(text: string): string {
  if (/每天/.test(text)) return '每天';
  if (/工作日/.test(text)) return '工作日';
  if (/周末/.test(text)) return '周末';
  if (/周一|周二|周三|周四|周五|周六|周日|星期/.test(text)) return '每周';
  return '仅响一次';
}

/** 整页闹钟详情（闹钟行点开：大时间 + 重复 / 标签 / 开关状态只读展示） */
function PeekAlarmDetailPage({ card, onBack }: { card: PeekAppCard; onBack: () => void }) {
  const on = !(card.tag || '').includes('关');
  return (
    <div className="peek-page-in flex h-full w-full flex-col overflow-hidden">
      <IOSNavBar inline statusPad={false} title="闹钟详情" left={<PeekBackBtn label="闹钟" onClick={onBack} />} />
      <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
        {/* 大时间（机主同款 44px 再放大） */}
        <div className={`mt-2 rounded-[24px] p-6 ${GLASS_CARD} ${on ? '' : 'opacity-50'}`}>
          <div className="text-[64px] font-light leading-none tracking-tight tabular-nums">{card.title}</div>
          <div className="mt-2.5 truncate text-[15px] leading-snug text-muted-foreground">{card.text || '闹钟'}</div>
        </div>
        {/* 重复 / 标签 / 开关状态（只读展示；Switch 禁用纯展示） */}
        <div className={`mt-3 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] ${GLASS_CARD} dark:divide-white/[0.06]`}>
          <div className="flex min-h-[52px] items-center gap-3 px-5 py-2">
            <Repeat className="h-[18px] w-[18px] shrink-0 text-muted-foreground/70" strokeWidth={2} aria-hidden="true" />
            <span className="min-w-0 flex-1 text-[16px]">重复</span>
            <span className="shrink-0 text-[15px] text-muted-foreground">{alarmRepeatOf(card.text)}</span>
          </div>
          <div className="flex min-h-[52px] items-center gap-3 px-5 py-2">
            <Tag className="h-[18px] w-[18px] shrink-0 text-muted-foreground/70" strokeWidth={2} aria-hidden="true" />
            <span className="min-w-0 flex-1 text-[16px]">标签</span>
            <span className="max-w-[58%] truncate text-right text-[15px] text-muted-foreground">{card.text || '闹钟'}</span>
          </div>
          <div className="flex min-h-[52px] items-center gap-3 px-5 py-2">
            <AlarmClock className="h-[18px] w-[18px] shrink-0 text-muted-foreground/70" strokeWidth={2} aria-hidden="true" />
            <span className="min-w-0 flex-1 text-[16px]">开关状态</span>
            <span className="flex shrink-0 items-center gap-2 text-[15px] text-muted-foreground">
              {on ? '已开启' : '已关闭'}
              <Switch checked={on} disabled aria-label="闹钟开关（只读展示）" />
            </span>
          </div>
        </div>
        {card.when ? (
          <p className="mt-3 text-center text-[12px] text-muted-foreground">闹钟卡片时间：{card.when}</p>
        ) : null}
        <DetailFootNote text="这只闹钟由 AI 按人设与你们的记忆生成" />
      </div>
    </div>
  );
}

/** 闹钟 tab：TA 的闹钟卡片（44px 大时间 + 标签 + 机主同款 Switch；开关本地可切、纯展示态）。
 *  v4.9.100 机主令「闹钟也是这样」：机主给 TA 加的闹钟排在最上（带「机主加的」标记，开关真管用） */
function PeekAlarmsTab({
  cards, busy, bootOk, onOpen, extras, ownerName,
}: {
  cards: PeekAppCard[];
  busy: boolean;
  bootOk: boolean;
  onOpen: (i: number) => void;
  /** v4.9.100 机主加的闹钟（kv 持久化，换一批不清） */
  extras: PeekOwnerExtra[];
  ownerName: string | null;
}) {
  /** 开关本地覆盖（纯展示态，不回写；换一批后自动复位）。
   *  复位按「内容签名」而不是数组引用触发——pack.apps.clock 未生成时上层每次渲染
   *  都会给出新的空数组字面量，若按引用做依赖会陷入 setState 循环 */
  const [overrides, setOverrides] = useState<Record<number, boolean>>({});
  const cardSig = cards.map((c) => `${c.title}|${c.when}|${c.tag}`).join(';');
  useEffect(() => {
    setOverrides({});
  }, [cardSig]);

  const isOn = (i: number, tag: string): boolean => {
    if (i in overrides) return overrides[i];
    return !(tag || '').includes('关');
  };

  if (busy && cards.length === 0) {
    return (
      <div className="relative flex h-full flex-col">
        <div className="thin-scrollbar flex-1 overflow-y-auto pb-[112px]">
          <div className={`mx-4 mt-1 rounded-[24px] p-5 ${GLASS_CARD}`} aria-label="正在生成 TA 的闹钟">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4 pb-5">
                <div className="space-y-2">
                  <span className={`block h-9 w-24 ${SKEL}`} />
                  <span className={`block h-3 w-36 ${SKEL_SOFT}`} />
                </div>
                <span className={`h-[31px] w-[52px] shrink-0 rounded-full ${SKEL}`} />
              </div>
            ))}
            <p className="flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
              正在翻 TA 的闹钟…
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <div className="relative flex h-full flex-col">
        <div className="flex flex-col items-center gap-3 pb-[112px] pt-24 text-muted-foreground">
          <span aria-hidden="true" className={`grid h-16 w-16 place-items-center rounded-full ${GLASS_CARD}`}>
            <AlarmClock className="h-8 w-8" strokeWidth={1.2} />
          </span>
          <div className="text-[15px]">{bootOk ? '还没翻到 TA 的闹钟' : 'TA 的手机内容还没有生成成功'}</div>
          <div className="text-[13px]">{bootOk ? '点右上角刷新再试一次' : '先回 TA 的主屏重新生成内容'}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col">
      <div className="thin-scrollbar flex-1 overflow-y-auto pb-[112px]">
        <div className={`mx-4 mt-1 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] ${GLASS_CARD} dark:divide-white/[0.06]`}>
          {/* v4.9.100 机主加的闹钟（最上；开关真管用） */}
          {extras.map((e) => (
            <div key={e.id} className="flex items-center gap-3 py-[18px] pl-5 pr-4">
              <div className="min-w-0 flex-1 text-left">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[44px] font-light leading-none tracking-tight tabular-nums">{e.title}</span>
                  <OwnerAddChip ownerName={ownerName} />
                </div>
                <div className="mt-2 truncate text-[14px] leading-snug text-muted-foreground">{e.text || '闹钟'} · {(ownerName || '机主')}给 TA 加的</div>
              </div>
              <AlarmClock className="h-5 w-5 shrink-0 text-[#FF453A]/70" strokeWidth={1.8} aria-hidden="true" />
            </div>
          ))}
          {cards.map((c, i) => {
            const on = isOn(i, c.tag);
            return (
              <div key={i} className={`flex items-center gap-3 py-[18px] pl-5 pr-4 ${on ? '' : 'opacity-40'}`}>
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => onOpen(i)}
                  aria-label={`查看闹钟 ${c.title} 详情`}
                >
                  <div className="truncate text-[44px] font-light leading-none tracking-tight tabular-nums">{c.title}</div>
                  <div className="mt-2 truncate text-[14px] leading-snug text-muted-foreground">{c.text || '闹钟'}</div>
                </button>
                <Switch
                  checked={on}
                  onCheckedChange={() => setOverrides((prev) => ({ ...prev, [i]: !on }))}
                  aria-label={`开关闹钟 ${c.title}`}
                />
              </div>
            );
          })}
        </div>
        {/* v4.9.89 机主令：AI 生成提示删除 */}
      </div>
    </div>
  );
}

/** 秒表 tab：机主同款表盘视觉（展示态，点按键给轻提示） */
function PeekStopwatchTab({ onDeny }: { onDeny: () => void }) {
  const ringC = 2 * Math.PI * 88;
  return (
    <div className="flex h-full flex-col pb-[88px]">
      <div className="flex shrink-0 flex-col items-center px-6 pb-3 pt-4">
        <div className={`relative flex h-[204px] w-[204px] items-center justify-center rounded-full ${GLASS_CARD}`}>
          <svg viewBox="0 0 184 184" className="absolute inset-0 m-auto h-[184px] w-[184px] -rotate-90" aria-hidden="true">
            <circle cx="92" cy="92" r={88} fill="none" strokeWidth={4} className="stroke-border" />
            <circle
              cx="92"
              cy="92"
              r={88}
              fill="none"
              strokeWidth={4}
              strokeLinecap="round"
              className="stroke-foreground/70"
              strokeDasharray={ringC}
              strokeDashoffset={ringC}
            />
          </svg>
          <div className="flex items-baseline">
            <span className="text-[44px] font-thin leading-none tabular-nums">00:00</span>
            <span className="w-[40px] text-[22px] font-thin leading-none tabular-nums text-muted-foreground">.00</span>
          </div>
        </div>
        <div className="mt-5 flex items-center justify-between self-stretch px-4">
          <button
            type="button"
            onClick={onDeny}
            className="flex h-20 w-20 items-center justify-center rounded-full bg-white/70 text-[17px] text-foreground shadow-[0_2px_12px_rgba(0,0,0,0.035)] ring-1 ring-black/[0.05] backdrop-blur-2xl transition duration-150 active:scale-[0.92] dark:bg-white/[0.06] dark:ring-white/[0.08]"
          >
            复位
          </button>
          <button
            type="button"
            onClick={onDeny}
            className="flex h-20 w-20 items-center justify-center rounded-full bg-[#30D158]/15 text-[17px] text-[#30D158] shadow-[0_2px_12px_rgba(0,0,0,0.035)] ring-1 ring-[#30D158]/35 backdrop-blur-2xl transition duration-150 active:scale-[0.92] dark:bg-[#30D158]/25"
          >
            启动
          </button>
        </div>
      </div>
      <div className="flex flex-1 flex-col items-center gap-2 pt-7 text-muted-foreground">
        <Timer className="h-6 w-6 opacity-50" aria-hidden="true" />
        <span className="text-[14px]">计次将显示在这里</span>
      </div>
    </div>
  );
}

/** 计时器 tab：机主同款时/分/秒步进表盘视觉（展示态，点按键给轻提示） */
function PeekTimerTab({ onDeny }: { onDeny: () => void }) {
  const stepper = (label: string, value: number) => (
    <div className="flex w-[84px] flex-col items-center gap-2">
      <button
        type="button"
        aria-label={`加${label}`}
        onClick={onDeny}
        className="flex h-10 w-full items-center justify-center rounded-full bg-white/70 text-muted-foreground ring-1 ring-black/[0.05] backdrop-blur-2xl transition-colors active:bg-white/90 dark:bg-white/[0.06] dark:ring-white/[0.08] dark:active:bg-white/[0.1]"
      >
        <ChevronUp className="h-5 w-5" />
      </button>
      <div className="flex h-16 w-full items-center justify-center text-[44px] font-light tabular-nums">{pad2(value)}</div>
      <button
        type="button"
        aria-label={`减${label}`}
        onClick={onDeny}
        className="flex h-10 w-full items-center justify-center rounded-full bg-white/70 text-muted-foreground ring-1 ring-black/[0.05] backdrop-blur-2xl transition-colors active:bg-white/90 dark:bg-white/[0.06] dark:ring-white/[0.08] dark:active:bg-white/[0.1]"
      >
        <ChevronDown className="h-5 w-5" />
      </button>
      <div className="text-[13px] text-muted-foreground">{label}</div>
    </div>
  );
  return (
    <div className="relative flex h-full flex-col pb-[88px]">
      <div className="flex flex-1 flex-col items-center justify-center">
        <div className="flex items-start gap-5 rounded-[28px] bg-white/70 px-6 py-5 shadow-[0_2px_12px_rgba(0,0,0,0.035)] ring-1 ring-black/[0.05] backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.08]">
          {stepper('时', 0)}
          {stepper('分', 5)}
          {stepper('秒', 0)}
        </div>
        <button
          type="button"
          onClick={onDeny}
          className="mt-12 flex h-20 w-20 items-center justify-center rounded-full bg-[#30D158]/15 text-[17px] text-[#30D158] shadow-[0_2px_12px_rgba(0,0,0,0.035)] ring-1 ring-[#30D158]/35 backdrop-blur-2xl transition duration-150 active:scale-[0.92] dark:bg-[#30D158]/25"
        >
          启动
        </button>
      </div>
    </div>
  );
}

export function PeekClockPage({ ctx }: { ctx: PeekPageCtx }) {
  const cards = ctx.pack.apps?.clock ?? [];
  const busy = ctx.busyApp === 'clock';
  const bootOk = ctx.pack.createdAt > 0;
  const [tab, setTab] = useState(1);
  const [toastMsg, showToast] = usePeekToast();
  /** 整页闹钟详情：正在看的闹钟下标（null = 停在 tab 列表） */
  const [alarmIdx, setAlarmIdx] = useState<number | null>(null);
  /** 城市时钟页：世界时钟城市行点开的城市（null = 停在 tab 列表） */
  const [cityOpen, setCityOpen] = useState<PeekCity | null>(null);
  /* v4.9.100 机主令「闹钟也是这样（我添加的 TA 知道哪个是我加的）」：闹钟 tab 右上「+」真能加——
   *  存 kv（换一批不清），列表里带「机主加的」标记，行动日志同步记一笔 */
  const [clockExtras, setClockExtras] = useState<PeekOwnerExtra[]>(() => {
    try {
      return loadPeekExtras(ctx.contact.id, 'clock');
    } catch {
      return [];
    }
  });
  const [alarmCompose, setAlarmCompose] = useState(false);
  const [alarmTime, setAlarmTime] = useState('');
  const [alarmLabel, setAlarmLabel] = useState('');
  const [now, setNow] = useState(() => new Date());
  // 世界时钟的实时秒针：1s 一跳（仅世界时钟 tab 在用，详情页自带独立跳秒）
  useEffect(() => {
    const iv = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(iv);
  }, []);

  /** 保存机主加的闹钟（落 kv + 行动日志 + 上屏） */
  const saveAlarmExtra = () => {
    const t = alarmTime.trim();
    if (!/^\d{1,2}:\d{2}$/.test(t)) {
      showToast('闹钟时间写成 07:30 这样的');
      return;
    }
    const [hh, mm] = t.split(':').map(Number);
    if (hh > 23 || mm > 59) {
      showToast('这个时间不存在哦');
      return;
    }
    try {
      pushPeekExtra(ctx.contact.id, 'clock', { title: `${pad2(hh)}:${pad2(mm)}`, text: alarmLabel.trim() || '闹钟' });
      setClockExtras(loadPeekExtras(ctx.contact.id, 'clock'));
      pushPeekAction(ctx.contact.id, `在TA的手机里加了一只${pad2(hh)}:${pad2(mm)}的闹钟${alarmLabel.trim() ? `（${alarmLabel.trim().slice(0, 12)}）` : ''}`);
    } catch { /* kv 异常不阻塞 */ }
    setAlarmCompose(false);
    setAlarmTime('');
    setAlarmLabel('');
    showToast('已加进 TA 的闹钟，TA 会知道这只是你加的');
  };

  useTaLazyGen(cards.length, bootOk, busy, () => ctx.onRefreshApp('clock'));

  const curAlarm = alarmIdx !== null ? cards[alarmIdx] : undefined;

  const deny = () => showToast('看 TA 的手机呢，就别按了');

  /** TA 所在城市（天气段有真名就用真名，旧缓存兜底北京） */
  const taCity = (() => {
    const c = ctx.pack.weather?.city;
    return c && c !== 'TA 的城市' ? c : '北京';
  })();

  const cities = useMemo<PeekCity[]>(
    () => [
      { name: taCity, tz: 'Asia/Shanghai', note: 'TA 在这里' },
      { name: `${ctx.ownerName || '机主'} 的城市`, tz: 'Asia/Shanghai', note: '和 TA 抬头看的是同一片天' },
      { name: '东京', tz: 'Asia/Tokyo', note: '' },
    ],
    [taCity, ctx.ownerName]
  );

  return (
    /* v4.9.86 机主令「浏览器和闹钟顶部和状态栏那里颜色不统一」根修（时钟/闹钟）：根不再叠
     * 54px 顶垫，IOSNavBar 恢复 statusPad 默认（自带 pt-[54px]）——navbar 底色从物理屏顶
     * y=0 铺到底，状态栏区与导航栏区同一块底色，渐变背景从 navbar 下才开始 */
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-[#F7F7FA] to-[#EFEFF4] text-foreground dark:from-[#141418] dark:to-[#0E0E12]">
      {curAlarm ? (
        /* 整页闹钟详情（v4.9.81 机主令「抽屉改独立页」：大时间 + 重复/标签/开关状态只读） */
        <PeekAlarmDetailPage card={curAlarm} onBack={() => setAlarmIdx(null)} />
      ) : cityOpen ? (
        /* 城市时钟页（世界时钟城市行点开：大表盘 + 大数字 + 时差） */
        <PeekCityClockPage city={cityOpen} onBack={() => setCityOpen(null)} />
      ) : (
        <>
      <IOSNavBar
        inline
        title={CLOCK_TABS[tab].label}
        left={<BackToHome className="static!" onClick={ctx.onBack} />}
        right={
          <>
            {tab === 1 ? (
              <button
                type="button"
                aria-label="给 TA 加一只闹钟"
                data-testid="peek-clock-add"
                onClick={() => {
                  setAlarmTime('');
                  setAlarmLabel('');
                  setAlarmCompose(true);
                }}
                className="mr-1.5 text-foreground transition-opacity active:opacity-50"
              >
                <Plus className="h-6 w-6" strokeWidth={2.2} />
              </button>
            ) : null}
            <button
              type="button"
              aria-label="换一批 TA 的闹钟"
              disabled={busy}
              onClick={() => ctx.onRefreshApp('clock')}
              className="text-foreground transition-opacity active:opacity-50 disabled:opacity-40"
            >
              <RefreshCw className={`h-6 w-6 ${busy ? 'animate-spin' : ''}`} />
            </button>
          </>
        }
      />
      <div className="relative flex-1 overflow-hidden">
        {tab === 0 ? <PeekWorldClockTab cities={cities} now={now} onOpenCity={setCityOpen} /> : null}
        {tab === 1 ? <PeekAlarmsTab cards={cards} busy={busy} bootOk={bootOk} onOpen={setAlarmIdx} extras={clockExtras} ownerName={ctx.ownerName} /> : null}
        {tab === 2 ? <PeekStopwatchTab onDeny={deny} /> : null}
        {tab === 3 ? <PeekTimerTab onDeny={deny} /> : null}
      </div>

      {/* 底部浮起毛玻璃胶囊 tab 条（机主同款：真悬浮液体玻璃，选中白胶囊浮起） */}
      <nav aria-label="时钟分区" className="pointer-events-none absolute inset-x-0 bottom-0 z-50 pb-[28px]">
        <div className="pointer-events-auto mx-3 flex h-[52px] items-stretch rounded-full border-[0.5px] border-white/60 bg-white/40 p-[5px] shadow-[0_8px_28px_rgba(24,24,27,0.10)] backdrop-blur-[20px] dark:border-white/[0.14] dark:bg-white/[0.09]">
          {CLOCK_TABS.map((t, i) => {
            const active = i === tab;
            const Icon = t.icon;
            return (
              <button
                key={t.label}
                type="button"
                onClick={() => setTab(i)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-1 flex-col items-center justify-center gap-[3px] rounded-full transition-colors ${
                  active
                    ? 'bg-white/80 text-foreground shadow-[0_4px_12px_rgba(0,0,0,0.05)] dark:bg-white/[0.18] dark:text-white'
                    : 'text-muted-foreground active:opacity-60'
                }`}
              >
                <Icon className="h-[22px] w-[22px]" fill={active ? 'currentColor' : 'none'} strokeWidth={active ? 1.5 : 1.8} />
                <span className="text-[11px] leading-none">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
        </>
      )}

      {toastMsg && <PeekToast msg={toastMsg} />}

      {/* v4.9.100 机主加闹钟表单（底部弹层；仅闹钟 tab） */}
      <PeekAddSheet
        open={alarmCompose}
        appLabel="闹钟"
        ownerName={ctx.ownerName}
        primary={alarmTime}
        setPrimary={setAlarmTime}
        primaryPlaceholder="时间（如 07:30）"
        secondary={alarmLabel}
        setSecondary={setAlarmLabel}
        secondaryPlaceholder="标签（如 叫 TA 起床，可不填）"
        onSave={saveAlarmExtra}
        onCancel={() => setAlarmCompose(false)}
        testId="peek-clock"
      />
    </div>
  );
}

// ============================================================================
// 语音备忘录（与机主语音备忘录同款：日期分组 + 白卡列表 + 底部录音舞台）
// ============================================================================

/** 相对时间文案 → 大致时间戳（口径同 pages.tsx 的 relTsOf，供按日期分组） */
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
  if (s.includes('刚刚') || s.includes('今天') || /^\d{1,2}:\d{2}/.test(s)) return now;
  if (s.includes('周') || s.includes('星期')) return now - 2 * 86_400_000;
  if (s.includes('月') || s.includes('日')) return now - 7 * 86_400_000;
  return now;
}

/** '今天/昨天/周X/M月D日'（照抄机主 recorder.tsx 的 dateGroupLabel） */
function dateGroupLabel(ts: number): string {
  const d = new Date(ts);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.floor((startOf(new Date()) - startOf(d)) / 86400000);
  if (diffDays <= 0) return '今天';
  if (diffDays === 1) return '昨天';
  const now = new Date();
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  monday.setHours(0, 0, 0, 0);
  if (d.getTime() >= monday.getTime()) {
    const names = ['日', '一', '二', '三', '四', '五', '六'];
    return `周${names[d.getDay()] ?? ''}`;
  }
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 时长：录音名/正文里带的 mm:ss（或 h:mm:ss）原样展示；没有就用 when 顶上 */
function durationOfCard(c: PeekAppCard): string {
  const m = /\d{1,2}:\d{2}(?::\d{2})?/.exec(c.title || '');
  if (m) return m[0];
  const m2 = /\d{1,2}:\d{2}(?::\d{2})?/.exec(c.text || '');
  if (m2) return m2[0];
  return c.when || '';
}

/** 小波形竖条的确定性高度池（按行 index 轮转取高） */
const WAVE_H = [10, 16, 8, 20, 12, 24, 9, 18, 14, 22];

/** v4.9.100 机主录的那条的播放钮（音频不落盘——用系统语音念转写，再点停） */
function RecorderExtraPlayBtn({ extra, small }: { extra: PeekOwnerExtra; small?: boolean }) {
  const [playing, setPlaying] = useState(false);
  useEffect(
    () => () => {
      try {
        window.speechSynthesis?.cancel();
      } catch { /* 无语音引擎 */ }
    },
    [],
  );
  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      if (playing) {
        synth.cancel();
        setPlaying(false);
        return;
      }
      synth.cancel();
      const u = new SpeechSynthesisUtterance((extra.text || '这段没听清说什么').trim());
      u.lang = 'zh-CN';
      u.onend = () => setPlaying(false);
      u.onerror = () => setPlaying(false);
      synth.speak(u);
      setPlaying(true);
    } catch { /* 无语音引擎：不出声 */ }
  };
  const size = small ? 'h-11 w-11' : 'h-14 w-14';
  const icon = small ? 'ml-0.5 h-[18px] w-[18px]' : 'ml-0.5 h-[22px] w-[22px]';
  return (
    <button
      type="button"
      aria-label={playing ? '停止播放' : '播放（用系统语音念转写）'}
      onClick={toggle}
      className={`flex ${size} shrink-0 items-center justify-center rounded-full bg-[#007AFF]/10 text-[#007AFF] shadow-sm ring-1 ring-[#007AFF]/15 transition duration-150 active:scale-90 dark:bg-[#0A84FF]/20 dark:text-[#0A84FF]`}
    >
      {playing ? (
        <Square className="h-4 w-4 fill-current" aria-hidden="true" />
      ) : (
        <Play className={icon} fill="currentColor" aria-hidden="true" />
      )}
    </button>
  );
}

export function PeekRecorderPage({ ctx }: { ctx: PeekPageCtx }) {
  const cards = ctx.pack.apps?.recorder ?? [];
  const busy = ctx.busyApp === 'recorder';
  const bootOk = ctx.pack.createdAt > 0;
  const [toastMsg, showToast] = usePeekToast();
  /** 整页转写详情：正在看的录音下标（null = 停在列表） */
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  /* v4.9.100 机主令「语音备忘录也是这样（我添加的 TA 知道哪个是我加的）」：红钮真录音——
   *  按住录、松手存（转写落 kv，音频不落盘重进后用系统语音念）；机主录的带「机主加的」标记，
   *  排在最上；行动日志同步记一笔（TA 在真实聊天里知道对象往TA手机里录了什么） */
  const [recExtras, setRecExtras] = useState<PeekOwnerExtra[]>(() => {
    try {
      return loadPeekExtras(ctx.contact.id, 'recorder');
    } catch {
      return [];
    }
  });
  const [openExtra, setOpenExtra] = useState<PeekOwnerExtra | null>(null);
  const [recordingNow, setRecordingNow] = useState(false);
  const rec = useVoiceRecorder({
    onResult: (r: VoiceRecordResult | null) => {
      setRecordingNow(false);
      if (!r) return; /* 上滑取消：不存 */
      const text = (r.transcript ?? '').trim();
      const title = text ? `${text.slice(0, 14)}${text.length > 14 ? '…' : ''}` : `新录音 ${new Date().getHours()}:${pad2(new Date().getMinutes())}`;
      try {
        pushPeekExtra(ctx.contact.id, 'recorder', { title, text, dur: r.duration });
        setRecExtras(loadPeekExtras(ctx.contact.id, 'recorder'));
        pushPeekAction(ctx.contact.id, `用TA的语音备忘录录了一段${r.duration}秒的话${text ? `：“${text.slice(0, 24)}”` : ''}`);
      } catch { /* kv 异常不阻塞 */ }
      showToast('已存进 TA 的语音备忘录，TA 会知道是你录的');
    },
    onStartError: (m) => {
      setRecordingNow(false);
      showToast(m);
    },
  });

  useTaLazyGen(cards.length, bootOk, busy, () => ctx.onRefreshApp('recorder'));

  const cur = openIdx !== null ? cards[openIdx] : undefined;
  const curDuration = cur ? durationOfCard(cur) : '';

  /** 按日期分组（今天/昨天/周X/M月D日；机主同款分组口径） */
  const groups = useMemo(() => {
    const sorted = cards
      .map((c, i) => ({ c, i }))
      .sort((a, b) => relTsOf(b.c.when) - relTsOf(a.c.when));
    const out: { label: string; items: { c: PeekAppCard; i: number }[] }[] = [];
    for (const it of sorted) {
      const label = dateGroupLabel(relTsOf(it.c.when));
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(it);
      else out.push({ label, items: [it] });
    }
    return out;
  }, [cards]);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-background pt-[54px] text-foreground">
      {/* v4.9.100 机主录的语音备忘录详情（同款版式：可播放（系统语音念转写）+ 转写全文 + 标记） */}
      {openExtra ? (
        <div className="peek-page-in flex h-full w-full flex-col overflow-hidden">
          <IOSNavBar
            inline
            statusPad={false}
            title={openExtra.title}
            left={<PeekBackBtn label="语音备忘录" onClick={() => setOpenExtra(null)} />}
          />
          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
            <div className="mt-2 rounded-[20px] bg-white/60 p-5 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
              <div className="flex items-center gap-4">
                <RecorderExtraPlayBtn extra={openExtra} />
                <div
                  className="flex h-12 min-w-0 flex-1 items-center justify-center gap-[3px] [mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)]"
                  aria-hidden="true"
                >
                  {Array.from({ length: 30 }, (_, k) => (
                    <span
                      key={k}
                      className="w-[3px] shrink-0 rounded-full bg-foreground/55"
                      style={{ height: 5 + ((k * 11) % 34) }}
                    />
                  ))}
                </div>
                <span className="shrink-0 text-[15px] leading-none tabular-nums text-muted-foreground">
                  {`${pad2(Math.floor((openExtra.dur ?? 3) / 60))}:${pad2((openExtra.dur ?? 3) % 60)}`}
                </span>
              </div>
              <p className="mt-3 text-center text-[12px] text-muted-foreground">{ctx.ownerName || '机主'}用 TA 的手机录的 · TA 知道这条是谁录的</p>
            </div>
            <div className="mt-3 rounded-[20px] bg-white/60 p-4 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
              <p className="text-[11px] font-medium tracking-wide text-muted-foreground/70">语音转写</p>
              <p className="mt-1 whitespace-pre-wrap break-words text-[16px] leading-relaxed text-foreground">
                {openExtra.text || '（这段没听清说什么，但心意到了）'}
              </p>
              <p className="mt-3 text-right text-[12px] text-muted-foreground">刚刚 · {(ctx.ownerName || '机主')}录的</p>
            </div>
          </div>
        </div>
      ) : cur ? (
        /* 整页转写详情（v4.9.81 机主令「抽屉改独立页」：波形条 + 时长 + 语音转写全文 + 落款时间） */
        <div className="peek-page-in flex h-full w-full flex-col overflow-hidden">
          <IOSNavBar
            inline
            statusPad={false}
            title={cur.title}
            left={<PeekBackBtn label="语音备忘录" onClick={() => setOpenIdx(null)} />}
          />
          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
            {/* 波形舞台卡：播放圆钮（听不了，只能看转写）+ 大波形条 + 时长 */}
            <div className="mt-2 rounded-[20px] bg-white/60 p-5 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  aria-label={`播放 ${cur.title}（听不了 TA 的声音）`}
                  onClick={() => showToast('只能看转写，听不了 TA 的声音')}
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white/60 shadow-sm ring-1 ring-white/70 backdrop-blur-xl transition duration-150 active:scale-90 dark:bg-white/[0.08] dark:ring-white/[0.1]"
                >
                  <Play className="ml-0.5 h-[22px] w-[22px]" fill="currentColor" aria-hidden="true" />
                </button>
                <div
                  className="flex h-12 min-w-0 flex-1 items-center justify-center gap-[3px] [mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)]"
                  aria-hidden="true"
                >
                  {Array.from({ length: 30 }, (_, k) => (
                    <span
                      key={k}
                      className="w-[3px] shrink-0 rounded-full bg-foreground/55"
                      style={{ height: 5 + ((k * 11) % 34) }}
                    />
                  ))}
                </div>
                <span className="shrink-0 text-[15px] leading-none tabular-nums text-muted-foreground">
                  {curDuration || '00:00'}
                </span>
              </div>
              <p className="mt-3 text-center text-[12px] text-muted-foreground">按了也听不了，只能看下面的转写</p>
            </div>
            {/* 语音转写全文 + 落款时间 */}
            <div className="mt-3 rounded-[20px] bg-white/60 p-4 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
              <p className="text-[11px] font-medium tracking-wide text-muted-foreground/70">语音转写</p>
              <p className="mt-1 whitespace-pre-wrap break-words text-[16px] leading-relaxed text-foreground">
                {cur.text}
              </p>
              <p className="mt-3 text-right text-[12px] text-muted-foreground">{cur.when || 'TA 没留时间'}</p>
            </div>
            <DetailFootNote text="这条录音由 AI 按人设与你们的记忆生成" />
          </div>
        </div>
      ) : (
        <>
      <IOSNavBar
        inline
        statusPad={false}
        title="语音备忘录"
        left={<BackToHome className="static!" onClick={ctx.onBack} />}
        right={
          <button
            type="button"
            aria-label="换一批 TA 的语音备忘录"
            disabled={busy}
            onClick={() => ctx.onRefreshApp('recorder')}
            className="text-foreground transition-opacity active:opacity-50 disabled:opacity-40"
          >
            <RefreshCw className={`h-6 w-6 ${busy ? 'animate-spin' : ''}`} />
          </button>
        }
      />

      <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto pb-5">
        {/* v4.9.100 机主录的（最上；带标记，点开能念） */}
        {recExtras.length > 0 && (
          <div className="mb-4">
            <div className="sticky top-0 z-10 bg-background/60 px-6 py-1.5 text-[13px] font-semibold text-muted-foreground backdrop-blur-xl">
              {(ctx.ownerName || '机主')}录的 · {recExtras.length} 条
            </div>
            <div className="mx-4 divide-y divide-border/40 overflow-hidden rounded-[20px] bg-white/60 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
              {recExtras.map((e) => (
                <div
                  key={e.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setOpenExtra(e)}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      setOpenExtra(e);
                    }
                  }}
                  className="flex w-full cursor-pointer items-center gap-3 px-5 py-4 text-left transition-colors active:bg-muted/50"
                >
                  <span aria-hidden="true" className="flex h-8 w-11 shrink-0 items-center justify-center gap-[2.5px]">
                    {WAVE_H.slice(0, 6).map((h, k) => (
                      <span key={k} className="w-[2.5px] rounded-full bg-[#007AFF]/60" style={{ height: h }} />
                    ))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-[17px] leading-snug">{e.title}</span>
                      <OwnerAddChip ownerName={ctx.ownerName} />
                    </span>
                    <span className="mt-[3px] block truncate text-[13px] leading-snug text-muted-foreground">刚刚 · {(ctx.ownerName || '机主')}用 TA 的手机录的</span>
                  </span>
                  <span className="shrink-0 text-[14px] leading-none tabular-nums text-muted-foreground">
                    {`${pad2(Math.floor((e.dur ?? 3) / 60))}:${pad2((e.dur ?? 3) % 60)}`}
                  </span>
                  <RecorderExtraPlayBtn extra={e} small />
                </div>
              ))}
            </div>
          </div>
        )}
        {busy && cards.length === 0 ? (
          <div
            className="mx-4 mt-1 rounded-[20px] bg-white/60 p-4 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]"
            aria-label="正在生成 TA 的语音备忘录"
          >
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3 border-b border-border/40 py-3.5 last:border-b-0 dark:border-white/[0.06]">
                <span className={`h-8 w-11 shrink-0 ${SKEL}`} />
                <div className="flex-1 space-y-1.5">
                  <span className={`block h-4 w-2/5 ${SKEL}`} />
                  <span className={`block h-3 w-1/4 ${SKEL_SOFT}`} />
                </div>
                <span className={`h-11 w-11 shrink-0 rounded-full ${SKEL}`} />
              </div>
            ))}
            <p className="mt-3 flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
              正在翻 TA 的语音备忘录…
            </p>
          </div>
        ) : cards.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 pb-10 text-muted-foreground">
            <AudioLines className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
            <div className="text-[15px] font-medium text-foreground">
              {bootOk ? '还没翻到 TA 的语音备忘录' : 'TA 的手机内容还没有生成成功'}
            </div>
            <div className="text-[13px]">{bootOk ? '点右上角刷新再试一次' : '先回 TA 的主屏重新生成内容'}</div>
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.label} className="mb-4">
              <div className="sticky top-0 z-10 bg-background/60 px-6 py-1.5 text-[13px] font-semibold text-muted-foreground backdrop-blur-xl">
                {group.label}
              </div>
              <div className="mx-4 divide-y divide-border/40 overflow-hidden rounded-[20px] bg-white/60 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
                {group.items.map((it) => (
                  <div
                    key={it.i}
                    role="button"
                    tabIndex={0}
                    onClick={() => setOpenIdx(it.i)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setOpenIdx(it.i);
                      }
                    }}
                    className="flex w-full cursor-pointer items-center gap-3 px-5 py-4 text-left transition-colors active:bg-muted/50"
                  >
                    {/* 左侧小波形（竖条按行 index 定高） */}
                    <span aria-hidden="true" className="flex h-8 w-11 shrink-0 items-center justify-center gap-[2.5px]">
                      {WAVE_H.slice(0, 6).map((h, k) => (
                        <span
                          key={k}
                          className="w-[2.5px] rounded-full bg-foreground/60"
                          style={{ height: WAVE_H[(it.i + k) % WAVE_H.length] }}
                        />
                      ))}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[17px] leading-snug">{it.c.title}</span>
                      <span className="mt-[3px] block truncate text-[13px] leading-snug text-muted-foreground">{it.c.when}</span>
                    </span>
                    <span className="shrink-0 text-[14px] leading-none tabular-nums text-muted-foreground">
                      {durationOfCard(it.c)}
                    </span>
                    <button
                      type="button"
                      aria-label={`播放 ${it.c.title}（听不了 TA 的声音）`}
                      onClick={(e) => {
                        e.stopPropagation();
                        showToast('只能看转写，听不了 TA 的声音');
                        setOpenIdx(it.i);
                      }}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/60 shadow-sm ring-1 ring-white/70 backdrop-blur-xl transition duration-150 active:scale-90 dark:bg-white/[0.08] dark:ring-white/[0.1]"
                    >
                      <Play className="ml-0.5 h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      {/* 底部录音舞台（v4.9.100 机主令「语音备忘录也是这样」：红色录音钮真录音——
          按住录、松手存进 TA 的语音备忘录（转写落盘，带「机主加的」标记） */}
      <div className="shrink-0 border-t border-white/70 bg-white/60 px-6 pb-[34px] pt-3 backdrop-blur-2xl dark:border-white/[0.09] dark:bg-white/[0.06]">
        <div
          className="flex h-[40px] items-center justify-center gap-[3px] [mask-image:linear-gradient(to_right,transparent,black_9%,black_91%,transparent)]"
          aria-hidden="true"
        >
          {Array.from({ length: 28 }, (_, i) => (
            <span
              key={i}
              className="w-[3px] rounded-full transition-all duration-150"
              style={{
                height: recordingNow ? 4 + ((i * 7 + rec.seconds * 13) % 26) : 4 + ((i * 7) % 26),
                backgroundColor: recordingNow ? 'rgba(255,69,58,0.55)' : undefined,
              }}
            />
          ))}
        </div>
        <div className="mt-1 flex h-[60px] flex-col items-center justify-center">
          <div className={`text-[44px] font-thin leading-none tabular-nums ${recordingNow ? 'text-[#FF453A]' : 'text-foreground/25'}`}>
            {`${pad2(Math.floor((recordingNow ? rec.seconds : 0) / 60))}:${pad2((recordingNow ? rec.seconds : 0) % 60)}`}
          </div>
          <div className="mt-1 text-[12px] leading-none text-muted-foreground">
            {recordingNow ? '正在用 TA 的手机录音…松手保存' : '按住红钮给 TA 录一句 · 点一行看转写'}
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between">
          <div className="h-[72px] w-[72px]" />
          <button
            type="button"
            aria-label={recordingNow ? '松手保存录音' : '按住录音（录给 TA，TA 会知道是你录的）'}
            data-testid="peek-recorder-record"
            onPointerDown={(e) => {
              e.preventDefault();
              setRecordingNow(true);
              rec.start();
            }}
            onPointerUp={() => {
              if (recordingNow) rec.finish();
            }}
            onPointerLeave={() => {
              if (recordingNow) rec.finish();
            }}
            className="relative flex h-[72px] w-[72px] touch-none select-none items-center justify-center rounded-full transition-transform active:scale-95"
          >
            <span className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-[#FF453A]/10 shadow-[0_8px_24px_rgba(255,69,58,0.3)] dark:bg-white dark:shadow-none dark:outline dark:outline-1 dark:outline-border/60">
              <span className={`flex items-center justify-center rounded-full bg-[#FF453A] transition-all ${recordingNow ? 'h-[26px] w-[26px] rounded-[6px]' : 'h-[28px] w-[28px]'}`} />
            </span>
          </button>
          <div className="h-[72px] w-[72px]" />
        </div>
      </div>
        </>
      )}

      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 计算器（与机主计算器竖屏版同款：大号右对齐显示屏 + 4 列圆角胶囊按键 + 0 跨两列；
// 竖屏顺序计算 reducer 整套照搬自机主 src/components/apps/calculator.tsx，按键全可点、运算正确）
// ============================================================================

/* ---- 以下数字格式化与竖屏顺序计算（portraitReducer / PState 一套，含 #23 pendingNeg 语义）
        照搬自机主 src/components/apps/calculator.tsx，仅去掉横屏科学模式分支 ---- */

function numToString(v: number): string {
  if (!Number.isFinite(v)) return '错误';
  const r = Math.round(v * 1e10) / 1e10;
  if (r === 0) return '0';
  const abs = Math.abs(r);
  if (abs >= 1e15 || abs < 1e-9) return r.toExponential(5);
  if (Number.isInteger(r)) return String(r);
  const s = String(parseFloat(r.toPrecision(12)));
  const digits = s.replace(/[^0-9]/g, '').length;
  return digits > 15 ? r.toExponential(5) : s;
}

const toDisplay = (s: string) => s.replace(/-/g, '−');
const fmt = (v: number) => toDisplay(numToString(v));

type OpSym = '+' | '−' | '×' | '÷';

interface PState {
  disp: string;
  hist: string;
  pendOp: OpSym | null;
  pendVal: number | null;
  typing: boolean;
  lastOp: { op: OpSym; val: number } | null;
  err: boolean;
  /** 运算符挂起中按 +/- 后，下一数字/点/等号应作负数处理 */
  pendingNeg?: boolean;
}

const P_INIT: PState = { disp: '0', hist: '', pendOp: null, pendVal: null, typing: false, lastOp: null, err: false, pendingNeg: false };
const P_ERR: PState = { ...P_INIT, disp: '错误', err: true };

function pCompute(a: number, b: number, op: OpSym): number | null {
  let r = NaN;
  if (op === '+') r = a + b;
  else if (op === '−') r = a - b;
  else if (op === '×') r = a * b;
  else if (op === '÷') r = b === 0 ? NaN : a / b;
  return Number.isFinite(r) ? Math.round(r * 1e10) / 1e10 : null;
}

type PAction =
  | { t: 'digit'; d: string }
  | { t: 'dot' }
  | { t: 'op'; op: OpSym }
  | { t: 'eq' }
  | { t: 'clear' }
  | { t: 'neg' }
  | { t: 'pct' };

function portraitReducer(s: PState, a: PAction): PState {
  switch (a.t) {
    case 'digit': {
      const base = s.err ? P_INIT : s;
      // pendingNeg 时新操作数前缀负号
      if (!base.typing) return { ...base, disp: base.pendingNeg ? `-${a.d}` : a.d, typing: true, pendingNeg: false };
      if (base.disp.length >= 9) return base;
      if (base.disp === '0') return { ...base, disp: a.d === '0' ? '0' : a.d };
      return { ...base, disp: base.disp + a.d };
    }
    case 'dot': {
      const base = s.err ? P_INIT : s;
      // pendingNeg 时小数点前缀负号
      if (!base.typing) return { ...base, disp: base.pendingNeg ? '-0.' : '0.', typing: true, pendingNeg: false };
      if (base.disp.includes('.') || base.disp.length >= 9) return base;
      return { ...base, disp: `${base.disp}.` };
    }
    case 'neg': {
      if (s.err) return s;
      if (s.typing) {
        if (s.disp === '0') return s;
        return s.disp.startsWith('-') ? { ...s, disp: s.disp.slice(1) } : { ...s, disp: `-${s.disp}` };
      }
      // typing=false 时，若运算符挂起中（正在输入第二操作数），标记下一数字为负而非翻转当前显示
      if (s.pendOp !== null && s.pendVal !== null) {
        return { ...s, pendingNeg: !s.pendingNeg };
      }
      // 无挂起运算符（第一操作数/等号后）：直接取反当前显示值
      const v = Number(s.disp);
      if (v === 0) return s;
      return { ...s, disp: numToString(-v) };
    }
    case 'pct': {
      if (s.err) return s;
      // iOS 语义：+/− 挂起时按前一操作数的百分比换算；×/÷ 或无挂起运算时 % 即 /100
      const cur = Number(s.disp) * (s.pendingNeg ? -1 : 1);
      const v =
        (s.pendOp === '+' || s.pendOp === '−') && s.pendVal !== null
          ? (s.pendVal * cur) / 100
          : cur / 100;
      return { ...s, disp: numToString(Math.round(v * 1e10) / 1e10), typing: false, pendingNeg: false };
    }
    case 'op': {
      if (s.err) return s;
      let disp = s.disp;
      let pendVal = s.pendVal;
      if (s.typing) {
        // typing=true 时 pendingNeg 已在 digit 阶段消费（disp 含负号），无需再乘
        if (s.pendOp !== null && pendVal !== null) {
          const r = pCompute(pendVal, Number(s.disp), s.pendOp);
          if (r === null) return P_ERR;
          disp = numToString(r);
          pendVal = r;
        } else {
          pendVal = Number(s.disp);
        }
      } else if (s.pendOp === null || pendVal === null) {
        // 等号后/首次输入：以当前显示值作为第一操作数；pendingNeg 作用于第一操作数
        pendVal = Number(s.disp) * (s.pendingNeg ? -1 : 1);
      }
      return { ...s, disp, pendVal, pendOp: a.op, typing: false, lastOp: null, hist: `${fmt(pendVal)} ${a.op}`, pendingNeg: false };
    }
    case 'eq': {
      if (s.err) return s;
      if (s.pendOp !== null && s.pendVal !== null) {
        // pendingNeg 作用于第二操作数 b
        const b = Number(s.disp) * (s.pendingNeg ? -1 : 1);
        const r = pCompute(s.pendVal, b, s.pendOp);
        if (r === null) return P_ERR;
        return {
          ...s,
          disp: numToString(r),
          hist: `${fmt(s.pendVal)} ${s.pendOp} ${fmt(b)} =`,
          pendOp: null,
          pendVal: null,
          typing: false,
          lastOp: { op: s.pendOp, val: b },
          pendingNeg: false,
        };
      }
      if (s.lastOp !== null) {
        const cur = Number(s.disp) * (s.pendingNeg ? -1 : 1);
        const r = pCompute(cur, s.lastOp.val, s.lastOp.op);
        if (r === null) return P_ERR;
        return { ...s, disp: numToString(r), hist: `${fmt(cur)} ${s.lastOp.op} ${fmt(s.lastOp.val)} =`, typing: false, pendingNeg: false };
      }
      return { ...s, typing: false, pendingNeg: false };
    }
    case 'clear': {
      if (s.err) return P_INIT;
      if (s.typing) return { ...s, disp: '0', typing: false };
      return P_INIT;
    }
  }
}

/* iOS 18 配色（照搬机主 calculator.tsx：数字浅灰/深灰、功能键浅灰、运算橙、激活反白） */
const DIGIT = 'bg-[#E9E9EB] text-black dark:bg-[#333333] dark:text-white';
const FUNC = 'bg-[#D4D4D2] text-black dark:bg-[#A5A5A5] dark:text-black';
const ORANGE = 'bg-[#FF9F0A] text-white';
const OP_ACTIVE = 'bg-white text-[#FF9F0A]';

/** 按键（机主 Key 同款：胶囊圆钮 + 内高光投影 + 按压回弹） */
function CalcKey(props: {
  label: string;
  onPress: () => void;
  tone: string;
  text: string;
  aria?: string;
  square?: boolean;
  wide?: boolean;
  className?: string;
}) {
  const { square = true, wide = false } = props;
  return (
    <button
      type="button"
      aria-label={props.aria ?? props.label}
      onClick={() => {
        // 轻触感反馈（不支持震动的环境静默忽略；机主同款）
        try {
          navigator.vibrate?.(6);
        } catch {
          /* 震动不可用 */
        }
        props.onPress();
      }}
      className={`flex select-none items-center justify-center rounded-full text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.30),inset_0_-1px_0_rgba(0,0,0,0.06),0_2px_6px_rgba(0,0,0,0.10)] transition-all duration-75 active:scale-[0.93] active:brightness-110 ${props.tone} ${props.text} ${
        wide ? 'col-span-2 justify-start' : square ? 'aspect-square' : ''
      } ${props.className ?? ''}`}
    >
      {props.label}
    </button>
  );
}

/** 竖屏按键矩阵（机主 StandardKeys 的 portrait 分支：4 列、0 跨两列左对齐） */
function CalcKeys(props: {
  acLabel: string;
  activeOp: OpSym | null;
  onDigit: (d: string) => void;
  onDot: () => void;
  onOp: (op: OpSym) => void;
  onEq: () => void;
  onAc: () => void;
  onNeg: () => void;
  onPct: () => void;
}) {
  const text = 'text-[32px]';
  const opTone = (op: OpSym) => (props.activeOp === op ? OP_ACTIVE : ORANGE);
  const dig = (d: string) => (
    <CalcKey key={d} label={d} tone={DIGIT} text={text} onPress={() => props.onDigit(d)} />
  );
  return (
    <div className="grid grid-cols-4 gap-3 px-4 pb-9">
      <CalcKey
        label={props.acLabel}
        tone={FUNC}
        text={text}
        onPress={props.onAc}
        aria={props.acLabel === 'AC' ? '全部清除' : '清除当前输入'}
      />
      <CalcKey label="+/−" tone={FUNC} text={text} onPress={props.onNeg} aria="正负号" />
      <CalcKey label="%" tone={FUNC} text={text} onPress={props.onPct} aria="百分比" />
      <CalcKey label="÷" tone={opTone('÷')} text={text} onPress={() => props.onOp('÷')} aria="除以" />
      {dig('7')}
      {dig('8')}
      {dig('9')}
      <CalcKey label="×" tone={opTone('×')} text={text} onPress={() => props.onOp('×')} aria="乘以" />
      {dig('4')}
      {dig('5')}
      {dig('6')}
      <CalcKey label="−" tone={opTone('−')} text={text} onPress={() => props.onOp('−')} aria="减去" />
      {dig('1')}
      {dig('2')}
      {dig('3')}
      <CalcKey label="+" tone={opTone('+')} text={text} onPress={() => props.onOp('+')} aria="加上" />
      <CalcKey label="0" tone={DIGIT} text={text} square={false} wide className="pl-7" onPress={() => props.onDigit('0')} />
      <CalcKey label="." tone={DIGIT} text={text} onPress={props.onDot} aria="小数点" />
      <CalcKey label="=" tone={ORANGE} text={text} onPress={props.onEq} aria="等于" />
    </div>
  );
}

export function PeekCalculatorPage({ ctx }: { ctx: PeekPageCtx }) {
  const cards = ctx.pack.apps?.calculator ?? [];
  const busy = ctx.busyApp === 'calculator';
  const bootOk = ctx.pack.createdAt > 0;
  const [p, dispatch] = useReducer(portraitReducer, P_INIT);
  /** 整页记录列表页（「TA 最近在算」点开）；null = 计算器主体 */
  const [recordsOpen, setRecordsOpen] = useState(false);
  /** 整页记录详情页（记录列表里再点开一条）；null = 记录列表页 */
  const [detailIdx, setDetailIdx] = useState<number | null>(null);

  useTaLazyGen(cards.length, bootOk, busy, () => ctx.onRefreshApp('calculator'));

  const recent = cards[0];
  const cur = detailIdx !== null ? cards[detailIdx] : undefined;
  /** 算式大字拆分：title 含「=」时前段算式 + 后段结果（结果橙色大字，同机主显示屏口径） */
  const eqParts = (() => {
    if (!cur) return null;
    const t = cur.title;
    const i = t.indexOf('=');
    if (i <= 0 || i >= t.length - 1) return null;
    return { expr: t.slice(0, i), result: t.slice(i + 1) };
  })();

  return (
    <div className="relative flex h-full w-full touch-manipulation select-none flex-col overflow-hidden bg-background pt-[54px] text-foreground">
      {cur ? (
        /* 整页记录详情（v4.9.81 机主令「抽屉改独立页」：算式大字 + TA 在算什么全文） */
        <div className="peek-page-in flex h-full w-full flex-col overflow-hidden">
          <div className="flex shrink-0 items-center justify-between px-4 pt-1">
            <PeekBackBtn label="计算记录" onClick={() => setDetailIdx(null)} />
            <span className="truncate text-[17px] font-semibold text-foreground">TA 在算什么</span>
            <span className="w-[64px] shrink-0 text-right text-[12px] text-muted-foreground">{cur.when || ''}</span>
          </div>
          <div className="flex min-h-0 flex-1 flex-col justify-center px-6 pb-10">
            <div className="rounded-[22px] bg-white/60 p-6 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
              {/* 算式大字（含结果则结果单独放大标橙） */}
              {eqParts ? (
                <>
                  <p className="break-words text-[30px] font-light leading-snug tabular-nums text-foreground">
                    {toDisplay(eqParts.expr)}
                  </p>
                  <p className="mt-2 break-words text-[46px] font-light leading-none tabular-nums text-[#FF9F0A]">
                    = {toDisplay(eqParts.result)}
                  </p>
                </>
              ) : (
                <p className="break-words text-[38px] font-light leading-snug tabular-nums text-foreground">
                  {toDisplay(cur.title)}
                </p>
              )}
              {/* TA 在算什么全文 */}
              {cur.text ? (
                <>
                  <p className="mt-5 text-[11px] font-medium tracking-wide text-muted-foreground/70">TA 在算什么</p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">
                    {cur.text}
                  </p>
                </>
              ) : null}
              <p className="mt-4 text-right text-[12px] text-muted-foreground">{cur.when || '最近'}</p>
            </div>
            <DetailFootNote text="这条计算记录由 AI 按人设与你们的记忆生成" />
          </div>
        </div>
      ) : recordsOpen ? (
        /* 整页记录列表（「TA 最近在算」点开，每条再点开进整页详情） */
        <div className="peek-page-in flex h-full w-full flex-col overflow-hidden">
          <div className="flex shrink-0 items-center justify-between px-4 pt-1">
            <PeekBackBtn label="计算器" onClick={() => setRecordsOpen(false)} />
            <span className="truncate text-[17px] font-semibold text-foreground">计算记录</span>
            <span className="w-[64px] shrink-0 text-right text-[12px] text-muted-foreground">
              {cards.length > 0 ? `${cards.length} 条` : ''}
            </span>
          </div>
          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-2">
            {busy && cards.length === 0 ? (
              <div className="space-y-2" aria-label="正在生成 TA 的计算记录">
                {[0, 1].map((i) => (
                  <div key={i} className="rounded-[16px] bg-white/60 px-4 py-3.5 shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
                    <span className={`block h-4 w-2/5 ${SKEL}`} />
                    <span className={`mt-2 block h-3 w-full ${SKEL_SOFT}`} />
                  </div>
                ))}
                <p className="flex items-center justify-center gap-1.5 pt-1 text-[12px] text-muted-foreground">
                  <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                  正在翻 TA 的计算记录…
                </p>
              </div>
            ) : cards.length === 0 ? (
              <p className="pt-16 text-center text-[13px] leading-relaxed text-muted-foreground">
                {bootOk
                  ? '还没翻到 TA 的计算记录（上次生成可能失败了），点右上角刷新再试一次'
                  : 'TA 的手机内容还没有生成成功，先回 TA 的主屏重新生成'}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {cards.map((c, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setDetailIdx(i)}
                    aria-label={`查看计算记录 ${c.title}`}
                    className="w-full rounded-[16px] bg-white/60 px-4 py-3.5 text-left shadow-[0_8px_28px_rgba(17,24,39,0.07)] ring-1 ring-white/70 backdrop-blur-2xl transition active:scale-[0.98] dark:bg-white/[0.06] dark:ring-white/[0.09]"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate text-[18px] font-medium tabular-nums text-foreground">{c.title}</span>
                      {c.when ? <span className="shrink-0 text-[11px] text-muted-foreground">{c.when}</span> : null}
                    </div>
                    {c.text ? (
                      <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">{c.text}</p>
                    ) : null}
                  </button>
                ))}
              </div>
            )}
            <DetailFootNote text="TA 的计算记录由 AI 按人设与你们的记忆生成" />
          </div>
        </div>
      ) : (
        <>
      {/* 返回（机主同款：左上悬浮箭头）+ 右上「换一批」 */}
      <BackToHome onClick={ctx.onBack} />
      <button
        type="button"
        aria-label="换一批 TA 的计算记录"
        disabled={busy}
        onClick={() => ctx.onRefreshApp('calculator')}
        className="absolute right-[10px] top-[60px] z-[45] flex h-11 w-11 items-center justify-center text-foreground transition-opacity active:opacity-50 disabled:opacity-40"
      >
        <RefreshCw className={`h-6 w-6 ${busy ? 'animate-spin' : ''}`} />
      </button>

      {/* 「TA 最近在算」入口（没有记录就不显示；生成中给一行占位；点开整页记录列表） */}
      {recent ? (
        <button
          type="button"
          onClick={() => setRecordsOpen(true)}
          aria-label="看 TA 的计算记录"
          className="flex shrink-0 items-center gap-1.5 px-5 pt-1 text-left transition-opacity active:opacity-60"
        >
          <History className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" strokeWidth={2} aria-hidden="true" />
          <span className="truncate text-[12px] text-muted-foreground">TA 最近在算 · {recent.title}</span>
        </button>
      ) : busy ? (
        <p className="flex shrink-0 items-center gap-1.5 px-5 pt-1 text-[12px] text-muted-foreground">
          <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
          正在翻 TA 的计算记录…
        </p>
      ) : null}

      {/* 显示屏（机主同款：上行历史小字 + 大号右对齐主数；顶垫由页面根承担） */}
      <div className="flex min-h-0 flex-1 flex-col items-end justify-end overflow-hidden px-5 pb-3">
        <div className="h-6 max-w-full truncate text-[17px] font-light leading-6 tabular-nums tracking-wide text-muted-foreground/80">
          {p.hist}
        </div>
        <div
          aria-live="polite"
          className={`max-w-full truncate font-light leading-none tracking-tight tabular-nums text-foreground ${
            p.disp.length <= 9 ? 'text-[72px]' : p.disp.length <= 12 ? 'text-[52px]' : 'text-[34px]'
          }`}
        >
          {toDisplay(p.disp)}
        </div>
      </div>

      {/* 4 列按键矩阵（0 跨两列） */}
      <CalcKeys
        acLabel={p.typing && !p.err ? 'C' : 'AC'}
        activeOp={p.err ? null : p.pendOp}
        onDigit={(d) => dispatch({ t: 'digit', d })}
        onDot={() => dispatch({ t: 'dot' })}
        onOp={(op) => dispatch({ t: 'op', op })}
        onEq={() => dispatch({ t: 'eq' })}
        onAc={() => dispatch({ t: 'clear' })}
        onNeg={() => dispatch({ t: 'neg' })}
        onPct={() => dispatch({ t: 'pct' })}
      />
        </>
      )}
    </div>
  );
}
