# -*- coding: utf-8 -*-
"""v4.9.99 status.tsx 补丁：健康主页单页毛玻璃胶囊 + 五卡迷你折线 + 停留详情页 + 梦境AI配图 + 快照文字兜底"""
import io

P = 'src/components/apps/phone-peek/status.tsx'
src = io.open(P, encoding='utf-8').read()


def rep(old, new, cnt=1):
    global src
    assert src.count(old) == cnt, f'expect {cnt} got {src.count(old)}: {old[:70]!r}'
    src = src.replace(old, new)


# ---------- R1 头注释 ----------
rep(
    """ * 本地哈希稳定生成——当天刷新不乱跳、隔天自然变化、零生成失败面（与屏幕使用时间同口径）。
 */""",
    """ * 本地哈希稳定生成——当天刷新不乱跳、隔天自然变化、零生成失败面（与屏幕使用时间同口径）。
 *
 * v4.9.99 机主令（健康主页重做）：
 *   · 健康主页单页毛玻璃胶囊化——「选择式」入口列表退役，五大板块直接以数据胶囊卡平铺在
 *     同一页（渐变彩底 + 磨砂玻璃卡），今日数据迷你折线直接画在主页卡片上（步数分布/心率
 *     曲线/活跃时段/电量曲线/近7天亮屏）；点卡片仍进各板块详情，不再有「先选择再看」。
 *   · 轨迹页停留点可点开「停留详情」独立页（到达/离开/停留时长/常来指数/相关活动）。
 *   · 梦境记录支持 AI 配图（配置好绘图接口才画、画不出纯文字）；瞬间快照未配图时文字兜底。
 */""")

# ---------- R2 图标导入 ----------
rep(
    """  TrendingUp, UtensilsCrossed, Wifi, Wind, Zap,
} from 'lucide-react';""",
    """  History, Star,
  TrendingUp, UtensilsCrossed, Wifi, Wind, Zap,
} from 'lucide-react';""")

# ---------- R2b 类型导入 ----------
rep(
    "import type { PeekStatus, PeekStatusEvent } from '@/lib/phone-peek';",
    "import type { PeekStatus, PeekStatusEvent, PeekStatusSpot } from '@/lib/phone-peek';")

# ---------- R3 GLASS + spreadSeries（CHIP 之后） ----------
rep(
    """const CHIP =
  'rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-foreground/70 dark:bg-white/10 dark:text-zinc-300';""",
    """const CHIP =
  'rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-foreground/70 dark:bg-white/10 dark:text-zinc-300';
/** v4.9.99 主页毛玻璃胶囊卡（渐变彩底 + 彩色光斑透出磨砂白玻璃） */
const GLASS =
  'rounded-[22px] bg-white/55 ring-1 ring-white/70 shadow-[0_10px_30px_rgba(17,24,39,0.08),0_2px_8px_rgba(17,24,39,0.04)] backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.10]';

/** 把 total 按哈希权重摊成 n 个点（主页迷你折线数据；同 id 同天稳定不跳） */
function spreadSeries(id: string, key: string, total: number, n: number, salt: number): number[] {
  const w = Array.from({ length: n }, (_, i) => 0.45 + (hashOf(`${id}|${key}|sp${i}`, salt) % 100) / 100);
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => Math.max(1, Math.round((x / sum) * total)));
}""")

# ---------- R4 StatusTab 加 spot ----------
rep(
    "type StatusTab = 'home' | 'track' | 'health' | 'event' | 'device' | 'activity';",
    "type StatusTab = 'home' | 'track' | 'health' | 'event' | 'device' | 'activity' | 'spot';")

# ---------- R5 spotIdx 状态 ----------
rep(
    """  const [tab, setTab] = useState<StatusTab>(() => {
    const t = pendingStatusTab ?? 'home';
    pendingStatusTab = null;
    return t;
  });""",
    """  const [tab, setTab] = useState<StatusTab>(() => {
    const t = pendingStatusTab ?? 'home';
    pendingStatusTab = null;
    return t;
  });
  /* v4.9.99 停留详情独立页：当前看的是第几个停留点（轨迹页点开时带进来） */
  const [spotIdx, setSpotIdx] = useState(0);
  const openSpot = useCallback((i: number) => {
    setSpotIdx(i);
    setTab('spot');
  }, []);""")

# ---------- R6 TopBar：spot 返回轨迹 + z-20 ----------
rep(
    "          onClick={() => (tab === 'home' ? ctx.onBack() : setTab('home'))}",
    "          onClick={() => (tab === 'spot' ? setTab('track') : tab === 'home' ? ctx.onBack() : setTab('home'))}")
rep(
    "      className=\"shrink-0 border-b border-black/[0.06] bg-white/85 pt-[54px] backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#1C1C1E]/90\"",
    "      className=\"relative z-20 shrink-0 border-b border-black/[0.06] bg-white/85 pt-[54px] backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#1C1C1E]/90\"")

# ---------- R7 PageBody switch ----------
rep(
    """    switch (tab) {
      case 'track': return <TrackPage ctx={ctx} m={m} />;
      case 'health': return <HealthPage ctx={ctx} m={m} />;
      case 'event': return <EventPage ctx={ctx} m={m} nowEvent={nowEvent} onToast={showToast} />;
      case 'device': return <DevicePage ctx={ctx} m={m} />;
      case 'activity': return <ActivityPage ctx={ctx} m={m} />;""",
    """    switch (tab) {
      case 'track': return <TrackPage ctx={ctx} m={m} onOpenSpot={openSpot} />;
      case 'health': return <HealthPage ctx={ctx} m={m} />;
      case 'event': return <EventPage ctx={ctx} m={m} nowEvent={nowEvent} onToast={showToast} />;
      case 'device': return <DevicePage ctx={ctx} m={m} />;
      case 'activity': return <ActivityPage ctx={ctx} m={m} />;
      case 'spot': {
        const spot = status.spots[spotIdx];
        return spot ? <SpotDetailPage ctx={ctx} spot={spot} /> : <TrackPage ctx={ctx} m={m} onOpenSpot={openSpot} />;
      }""")

# ---------- R8 titles ----------
rep(
    """    device: 'TA 的手机设备状态',
    activity: '看看TA这几天都在干嘛',
  };""",
    """    device: 'TA 的手机设备状态',
    activity: '看看TA这几天都在干嘛',
    spot: '停留详情',
  };""")

# ---------- R9 根容器渐变 + 光斑 + main z-10 ----------
rep(
    """  return (
    <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F2F2F7] text-foreground dark:bg-[#0D0D0F]">
      <TopBar label={titles[tab]} testid={`peek-status-topbar-${tab}`} />
      <main className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(118px,calc(env(safe-area-inset-bottom)+92px))]">""",
    """  return (
    <div
      className={`peek-page-in relative flex h-full w-full flex-col overflow-hidden text-foreground ${
        tab === 'home'
          ? 'bg-gradient-to-b from-[#FFEDEE] via-[#EEF1FD] to-[#E4F7F2] dark:from-[#1D1520] dark:via-[#121524] dark:to-[#0E1B1E]'
          : 'bg-[#F2F2F7] dark:bg-[#0D0D0F]'
      }`}
    >
      {tab === 'home' ? (
        <span className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <span className="absolute -left-16 top-20 h-44 w-44 rounded-full bg-[#FF9EC6]/40 blur-3xl dark:bg-[#c2447a]/20" />
          <span className="absolute -right-20 top-[38%] h-48 w-48 rounded-full bg-[#9DB2FF]/45 blur-3xl dark:bg-[#3d55b0]/20" />
          <span className="absolute -bottom-12 left-1/4 h-40 w-40 rounded-full bg-[#8EE8D8]/40 blur-3xl dark:bg-[#1f7a6a]/20" />
          <span className="absolute left-[58%] top-4 h-28 w-28 rounded-full bg-[#FFD9A0]/40 blur-3xl dark:bg-[#8a5a20]/20" />
        </span>
      ) : null}
      <TopBar label={titles[tab]} testid={`peek-status-topbar-${tab}`} />
      <main className="thin-scrollbar relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(118px,calc(env(safe-area-inset-bottom)+92px))]">""")

# ---------- R10 HomePage 整函数替换 ----------
old_home = """function HomePage({
  ctx, avatar, charName, nowEvent, m, onOpen,
}: {
  ctx: PeekPageCtx;
  avatar: string | null;
  charName: string;
  nowEvent: PeekStatusEvent | null;
  m: Metrics;
  onOpen: (t: StatusTab) => void;
}) {
  const status = ctx.pack.status;
  const entries: { tab: StatusTab; label: string; sub: string; icon: typeof Footprints; from: string; to: string }[] = [
    { tab: 'track', label: '看看TA在哪里', sub: `今日 ${m.steps.toLocaleString()} 步 · ${m.distKm} 公里 · 外出 ${hm(m.outMin)}`, icon: Footprints, from: '#FFEDD4', to: '#FF9500' },
    { tab: 'health', label: '看看TA最近怎么样', sub: `心率 ${m.hrNow} · 精力 ${m.energy}% · 昨夜睡了 ${hm(m.totalSleep)}`, icon: HeartPulse, from: '#FFE0EA', to: '#FF2D55' },
    { tab: 'event', label: '看看TA在做什么！', sub: nowEvent ? `${SLOT_LABEL[nowEvent.slot]} · ${nowEvent.what}` : 'TA 此刻在做的事', icon: Zap, from: '#E4E4FB', to: '#5E5CE6' },
    { tab: 'device', label: '看看TA的手机设备状态', sub: `电量 ${m.battNow}% · 已解锁 ${m.unlocks} 次 · 屏幕亮了 ${hm(m.useMin)}`, icon: Smartphone, from: '#DCF1F5', to: '#30B0C7' },
    { tab: 'activity', label: '看看TA这几天都在干嘛', sub: `${status.activities.length} 条近三天活动 · 含手机使用轨迹`, icon: Route, from: '#DFF3E3', to: '#34C759' },
  ];
  return (
    <div className="flex flex-col gap-3.5 px-5 pt-4">
      {/* 头部卡：TA 头像 + 当前事件摘要 */}
      <section className={`${CARD} flex items-center gap-3.5`} data-testid="peek-status-home-head">
        {avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatar} alt={charName} className="h-[54px] w-[54px] shrink-0 rounded-full object-cover ring-2 ring-[#FF2D55]/25" />
        ) : (
          <DefaultAvatar size={54} />
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[16px] font-bold leading-tight text-foreground">
            {charName}
            <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#07C160] opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[#07C160]" />
            </span>
            <span className="text-[11px] font-medium text-[#07C160]">在线</span>
          </p>
          <p className="mt-1 truncate text-[12.5px] leading-snug text-muted-foreground" data-testid="peek-status-home-now">
            {nowEvent ? `${SLOT_LABEL[nowEvent.slot]}在 ${nowEvent.place} · ${nowEvent.what}` : `现在 · ${SLOT_LABEL[SLOT_NOW()]}`}
          </p>
        </div>
      </section>

      {/* 五大板块入口 */}
      <nav aria-label="健康板块" className="flex flex-col gap-2.5">
        {entries.map((e) => {
          const Icon = e.icon;
          return (
            <button
              key={e.tab}
              type="button"
              onClick={() => onOpen(e.tab)}
              aria-label={e.label}
              data-testid={`peek-status-entry-${e.tab}`}
              className={`${CARD} flex items-center gap-3.5 !p-3.5 text-left transition active:scale-[0.98]`}
            >
              <span
                aria-hidden="true"
                className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[14px]"
                style={{ background: `linear-gradient(135deg, ${e.from}, ${e.to})` }}
              >
                <Icon className="h-[22px] w-[22px] text-white" strokeWidth={2} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15.5px] font-semibold leading-tight text-foreground">{e.label}</span>
                <span className="mt-1 block truncate text-[11.5px] leading-tight text-muted-foreground">{e.sub}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" strokeWidth={2.2} aria-hidden="true" />
            </button>
          );
        })}
      </nav>

      {/* 生活规律小结（status.routine） */}
      {status.routine ? (
        <section className={`${CARD} flex gap-3`} data-testid="peek-status-home-routine">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#FF2D55]/10 text-[#FF2D55] dark:bg-[#FF6482]/15 dark:text-[#FF6482]">
            <BookOpenCheck className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold text-muted-foreground">TA 最近的生活规律</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-foreground">{status.routine}</p>
          </div>
        </section>
      ) : null}
    </div>
  );
}"""
assert src.count(old_home) == 1, f'HomePage count={src.count(old_home)}'

new_home = """/** v4.9.99 迷你折线（主页胶囊卡上的今日数据小图表）：渐变面积 + 圆头折线 */
function Spark({ vals, color, sparkId }: { vals: number[]; color: string; sparkId: string }) {
  const n = vals.length;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const pts = vals.map((v, i) => `${(i / Math.max(1, n - 1)) * 100},${38 - ((v - min) / span) * 30}`);
  const gid = `pk-spark-${sparkId}`;
  return (
    <svg viewBox="0 0 100 44" preserveAspectRatio="none" className="block h-[46px] w-full" aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.30" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <line x1="0" y1="43" x2="100" y2="43" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" className="text-foreground/10" />
      <polygon points={`0,44 ${pts.join(' ')} 100,44`} fill={`url(#${gid})`} />
      <polyline
        points={pts.join(' ')}
        fill="none"
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function HomePage({
  ctx, avatar, charName, nowEvent, m, onOpen,
}: {
  ctx: PeekPageCtx;
  avatar: string | null;
  charName: string;
  nowEvent: PeekStatusEvent | null;
  m: Metrics;
  onOpen: (t: StatusTab) => void;
}) {
  const status = ctx.pack.status;
  const id = ctx.contact.id;
  /* v4.9.99 各板块「今日数据」序列（迷你折线；同 id 当天稳定不跳） */
  const stepsHour = useMemo(() => spreadSeries(id, 'stp', Math.max(8, m.steps), 8, 71), [id, m.steps]);
  const hrCurve = useMemo(() => {
    const n = 8;
    return Array.from({ length: n }, (_, i) => {
      const base = m.hrRest + ((m.hrNow - m.hrRest) * i) / (n - 1);
      return Math.max(52, Math.round(base + (i === n - 1 ? 0 : (hashOf(`${id}|hrc${i}`, 74) % 11) - 5)));
    });
  }, [id, m.hrNow, m.hrRest]);
  const useWeek = useMemo(
    () => Array.from({ length: 7 }, (_, i) => (i === 6 ? m.useMin : range(`${id}|uw${i}`, 75, 140, 430, 5))),
    [id, m.useMin],
  );
  const firstClock = `${String(Math.floor(m.firstPickup / 60)).padStart(2, '0')}:${String(m.firstPickup % 60).padStart(2, '0')}`;
  const todayActs = status.activities.filter((a) => a.day === 0).length;
  const acts3 = status.activities.length;

  const entries: {
    tab: StatusTab; label: string; icon: typeof Footprints; hue: string;
    sub: string; stats: string[]; spark: number[]; sparkLabel: string;
  }[] = [
    {
      tab: 'track', label: '看看TA在哪里', icon: Footprints, hue: '#FF9500',
      sub: nowEvent ? `现在在 ${nowEvent.place}` : 'TA 的位置与今日足迹',
      stats: [`${m.steps.toLocaleString()} 步`, `${m.distKm} 公里`],
      spark: stepsHour, sparkLabel: '今日步数分布',
    },
    {
      tab: 'health', label: '看看TA最近怎么样', icon: HeartPulse, hue: '#FF2D55',
      sub: `心率 ${m.hrNow} bpm · 昨夜睡了 ${hm(m.totalSleep)}`,
      stats: [`精力 ${m.energy}%`, moodOf(m.mood3[0]).label],
      spark: hrCurve, sparkLabel: '今日心率',
    },
    {
      tab: 'event', label: '看看TA在做什么！', icon: Zap, hue: '#5E5CE6',
      sub: nowEvent ? `${SLOT_LABEL[nowEvent.slot]} · ${nowEvent.what}` : `现在 · ${SLOT_LABEL[SLOT_NOW()]}`,
      stats: [`解锁 ${m.unlocks} 次`, `亮屏 ${hm(m.useMin)}`],
      spark: m.buckets, sparkLabel: '今日活跃时段',
    },
    {
      tab: 'device', label: '看看TA的设备', icon: Smartphone, hue: '#30B0C7',
      sub: `电量 ${m.battNow}% · ${m.wifiName}`,
      stats: [`亮屏 ${hm(m.useMin)}`, `${firstClock} 首次拿起`],
      spark: m.battCurve, sparkLabel: '今日电量',
    },
    {
      tab: 'activity', label: '看看TA这几天都在干嘛', icon: Route, hue: '#34C759',
      sub: `${todayActs} 条今天的记录 · 手机使用轨迹`,
      stats: [`今天 ${todayActs} 条`, `近三天 ${acts3} 条`],
      spark: useWeek, sparkLabel: '近 7 天亮屏',
    },
  ];

  return (
    <div className="flex flex-col gap-3 px-5 pt-4">
      {/* 头部胶囊卡：TA 头像 + 当前事件摘要（毛玻璃） */}
      <section className={`${GLASS} flex items-center gap-3.5 !p-4`} data-testid="peek-status-home-head">
        {avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatar} alt={charName} className="h-[54px] w-[54px] shrink-0 rounded-full object-cover ring-2 ring-white/80 dark:ring-white/20" />
        ) : (
          <DefaultAvatar size={54} />
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[16px] font-bold leading-tight text-foreground">
            {charName}
            <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#07C160] opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[#07C160]" />
            </span>
            <span className="text-[11px] font-medium text-[#07C160]">在线</span>
          </p>
          <p className="mt-1 truncate text-[12.5px] leading-snug text-foreground/60 dark:text-zinc-300" data-testid="peek-status-home-now">
            {nowEvent ? `${SLOT_LABEL[nowEvent.slot]}在 ${nowEvent.place} · ${nowEvent.what}` : `现在 · ${SLOT_LABEL[SLOT_NOW()]}`}
          </p>
        </div>
      </section>

      {/* 五大板块数据胶囊：今日数据迷你折线直接画在卡片上（点开进详情，同一页看全不再「选择」） */}
      <nav aria-label="健康板块" className="flex flex-col gap-3">
        {entries.map((e) => {
          const Icon = e.icon;
          return (
            <button
              key={e.tab}
              type="button"
              onClick={() => onOpen(e.tab)}
              aria-label={e.label}
              data-testid={`peek-status-entry-${e.tab}`}
              className={`${GLASS} !p-0 overflow-hidden text-left transition active:scale-[0.985]`}
            >
              <span className="flex items-center gap-3 px-4 pb-1 pt-3.5">
                <span
                  aria-hidden="true"
                  className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-[14px] shadow-sm"
                  style={{ background: `linear-gradient(135deg, ${e.hue}30, ${e.hue})` }}
                >
                  <Icon className="h-[21px] w-[21px] text-white" strokeWidth={2.1} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15.5px] font-bold leading-tight text-foreground">{e.label}</span>
                  <span className="mt-[3px] block truncate text-[11.5px] font-medium leading-tight text-foreground/55 dark:text-zinc-400">{e.sub}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-foreground/30" strokeWidth={2.6} aria-hidden="true" />
              </span>
              <span className="mt-0.5 block px-1" aria-hidden="true">
                <Spark vals={e.spark} color={e.hue} sparkId={e.tab} />
              </span>
              <span className="flex items-center justify-between gap-2 px-4 pb-3 pt-0.5">
                <span className="shrink-0 text-[10.5px] font-medium tracking-wide text-foreground/45 dark:text-zinc-500">{e.sparkLabel}</span>
                <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                  {e.stats.map((s, i) => (
                    <span
                      key={i}
                      className="shrink-0 whitespace-nowrap rounded-full bg-foreground/[0.05] px-2 py-[3px] text-[10.5px] font-semibold tabular-nums text-foreground/70 dark:bg-white/10 dark:text-zinc-300"
                    >
                      {s}
                    </span>
                  ))}
                </span>
              </span>
            </button>
          );
        })}
      </nav>

      {/* 生活规律小结（status.routine；毛玻璃） */}
      {status.routine ? (
        <section className={`${GLASS} flex gap-3 !p-4`} data-testid="peek-status-home-routine">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#FF2D55]/10 text-[#FF2D55] dark:bg-[#FF6482]/15 dark:text-[#FF6482]">
            <BookOpenCheck className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold text-foreground/50 dark:text-zinc-400">TA 最近的生活规律</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-foreground">{status.routine}</p>
          </div>
        </section>
      ) : null}
    </div>
  );
}"""
src = src.replace(old_home, new_home)

# ---------- R11 TrackPage 签名 + 停留点按钮化 ----------
rep(
    "function TrackPage({ ctx, m }: { ctx: PeekPageCtx; m: Metrics }) {",
    "function TrackPage({ ctx, m, onOpenSpot }: { ctx: PeekPageCtx; m: Metrics; onOpenSpot: (i: number) => void }) {")

old_spot = """          {status.spots.map((s, i) => (
            <div key={`${s.name}-${i}`} className={`${CARD} !p-3`} data-testid="peek-status-track-spot">
              <div className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[#FF9500]/10 text-[#FF9500] dark:bg-[#FFB340]/15 dark:text-[#FFB340]">
                  <MapIcon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-[14px] font-semibold text-foreground">{s.name}</span>
                    <span className="shrink-0 rounded-full bg-black/[0.05] px-1.5 py-px text-[10px] text-muted-foreground dark:bg-white/10">{s.kind}</span>
                  </span>
                  <span className="mt-0.5 block text-[11.5px] text-muted-foreground">{s.when || '常来'}</span>
                </span>
              </div>
              {s.note ? <p className="mt-1.5 text-[12.5px] leading-relaxed text-foreground/80 dark:text-zinc-300">{s.note}</p> : null}
            </div>
          ))}"""
new_spot = """          {status.spots.map((s, i) => (
            /* v4.9.99 机主令「停留点支持点开看停留详情」：行升级成按钮，点开进独立详情页 */
            <button
              key={`${s.name}-${i}`}
              type="button"
              onClick={() => onOpenSpot(i)}
              aria-label={`查看${s.name}的停留详情`}
              className={`${CARD} !p-3 w-full text-left transition active:scale-[0.985]`}
              data-testid="peek-status-track-spot"
            >
              <span className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[#FF9500]/10 text-[#FF9500] dark:bg-[#FFB340]/15 dark:text-[#FFB340]">
                  <MapIcon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-[14px] font-semibold text-foreground">{s.name}</span>
                    <span className="shrink-0 rounded-full bg-black/[0.05] px-1.5 py-px text-[10px] text-muted-foreground dark:bg-white/10">{s.kind}</span>
                  </span>
                  <span className="mt-0.5 block text-[11.5px] text-muted-foreground">{s.when || '常来'}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50" strokeWidth={2.2} aria-hidden="true" />
              </span>
              {s.note ? <p className="mt-1.5 text-[12.5px] leading-relaxed text-foreground/80 dark:text-zinc-300">{s.note}</p> : null}
            </button>
          ))}"""
rep(old_spot, new_spot)

# ---------- R12 梦境 AI 配图组件 + 挂进 HealthPage ----------
rep(
    """function HealthPage({ ctx, m }: { ctx: PeekPageCtx; m: Metrics }) {""",
    """/** v4.9.99 机主令「梦境记录支持 AI 配图」：配置好 AI 绘图才画（没配置→纯文字记录，无占位）；
 *  kv 缓存按梦境文本哈希——换一批换新梦境会画新图 */
const peekDreamImgKey = (cid: string, dream: string) => `phone-peek-dream-img-v1:${cid}:${hashOf(dream, 981)}`;

function DreamImage({ ctx, dream }: { ctx: PeekPageCtx; dream: string }) {
  const imgCfg = useSettings((s) => s.imgGenConfig);
  const ready = Boolean(imgCfg.enabled && imgGenConfigReady(imgCfg));
  const [src, setSrc] = useState<string | null>(() =>
    ready ? kvGet<string | null>(peekDreamImgKey(ctx.contact.id, dream)) ?? null : null,
  );
  const [loading, setLoading] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (!ready || src || loading || started.current) return;
    started.current = true;
    setLoading(true);
    (async () => {
      try {
        const r = await generateCharacterPhoto({
          cfg: imgCfg,
          contactId: ctx.contact.id,
          desc: `TA 昨晚的梦境：${dream}——柔和梦幻的插画，朦胧温暖的色调`,
          charName: ctx.charName || 'TA',
        });
        setSrc(r.src);
        kvSet(peekDreamImgKey(ctx.contact.id, dream), r.src);
      } catch {
        /* 画不出来就纯文字 */
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, src]);

  if (!ready) return null;
  if (!src && loading) {
    return (
      <div
        className="mt-2 flex h-[118px] items-center justify-center overflow-hidden rounded-[10px] bg-black/[0.05] dark:bg-white/[0.06]"
        data-testid="peek-status-health-dream-img-loading"
      >
        <span className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" strokeWidth={2.2} aria-hidden="true" />
          正在给 TA 的梦画一张画…
        </span>
      </div>
    );
  }
  if (!src) return null;
  return (
    <div className="relative mt-2 overflow-hidden rounded-[10px]" data-testid="peek-status-health-dream-img">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="TA 的梦境插画" className="h-[118px] w-full object-cover" />
      <span className="absolute left-2 top-2 z-10 flex items-center gap-1 rounded-full bg-black/50 px-2 py-[3px] text-[10px] font-medium text-white backdrop-blur-md">
        <Sparkles className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
        AI 梦境插画
      </span>
    </div>
  );
}

function HealthPage({ ctx, m }: { ctx: PeekPageCtx; m: Metrics }) {""")

rep(
    """            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#5E5CE6] dark:text-[#9BA3F2]">
              <BedDouble className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              TA 记下的梦境
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-foreground/90 dark:text-zinc-200" data-testid="peek-status-health-dream">""",
    """            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#5E5CE6] dark:text-[#9BA3F2]">
              <BedDouble className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              TA 记下的梦境
            </p>
            <DreamImage ctx={ctx} dream={status.dream} />
            <p className="mt-1 text-[13px] leading-relaxed text-foreground/90 dark:text-zinc-200" data-testid="peek-status-health-dream">""")

# ---------- R13 快照文字兜底 ----------
old_snap = """      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={`${nowEvent.what}的瞬间快照`} className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center" onClick={() => !loading && !failed && onToast('配置好 AI 绘图接口后，这里会画出 TA 此刻的画面')}>
          <span className="grid h-11 w-11 place-items-center rounded-full bg-white/10 ring-1 ring-white/20">
            {loading ? (
              <RefreshCw className="h-5 w-5 animate-spin text-white/85" aria-hidden="true" />
            ) : (
              <Sparkles className="h-5 w-5 text-white/85" strokeWidth={1.8} aria-hidden="true" />
            )}
          </span>
          <p className="text-[12px] leading-relaxed text-white/80">
            {loading ? '正在画 TA 此刻的画面…' : failed ? '这张快照没画出来' : 'TA 此刻的瞬间快照'}
          </p>
        </div>
      )}"""
new_snap = """      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={`${nowEvent.what}的瞬间快照`} className="h-full w-full object-cover" />
      ) : loading ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-white/10 ring-1 ring-white/20">
            <RefreshCw className="h-5 w-5 animate-spin text-white/85" aria-hidden="true" />
          </span>
          <p className="text-[12px] leading-relaxed text-white/80">正在画 TA 此刻的画面…</p>
        </div>
      ) : (
        /* v4.9.99 机主令「瞬间快照未配图时用文字兜底」：没配图/画失败不再放占位卡，
         * 直接用文字把 TA 此刻在干什么讲清楚 */
        <div className="flex h-full flex-col justify-center gap-1.5 px-5 py-4" data-testid="peek-status-event-shot-fallback">
          <p className="text-[10.5px] font-semibold tracking-wide text-white/55">{SLOT_LABEL[nowEvent.slot]} · 此刻速写</p>
          <p className="text-[15.5px] font-bold leading-snug text-white">{nowEvent.what}</p>
          <p className="line-clamp-3 text-[12.5px] leading-relaxed text-white/70">
            在{nowEvent.place} · {nowEvent.detail || nowEvent.what}
          </p>
        </div>
      )}"""
rep(old_snap, new_snap)

# ---------- R14 SpotDetailPage 独立页（插在子页 2 之前） ----------
rep(
    """// ============================================================================
// 子页 2：生理状态（看看TA最近怎么样）
// ============================================================================""",
    """// ============================================================================
// 子页 1.5：停留详情（v4.9.99 机主令「轨迹页停留点支持点开看停留详情独立页」）
// ============================================================================

function SpotDetailPage({ ctx, spot }: { ctx: PeekPageCtx; spot: PeekStatusSpot }) {
  const seed = `${ctx.contact.id}|${spot.name}`;
  /* 停留时段/频次：按地点名哈希（同一天稳定不跳） */
  const arriveMin = range(seed, 81, 8 * 60, 19 * 60, 5);
  const stayMin = range(seed, 82, 35, 130, 5);
  const leaveMin = Math.min(23 * 60 + 50, arriveMin + stayMin);
  const visitsToday = range(seed, 83, 1, 3);
  const visitsWeek = range(seed, 84, Math.max(2, visitsToday), Math.max(4, visitsToday + 6));
  const lastVisit = ['昨天傍晚', '昨天中午', '前天下午', '上周六下午', '三天前的晚上'][hashOf(seed, 85) % 5];
  const clockOf = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  /* 今天在这里的相关活动（地点对得上才列，没对上就不编） */
  const actsHere = ctx.pack.status.activities.filter(
    (a) => a.day === 0 && a.place && (a.place.includes(spot.name.slice(0, 2)) || spot.name.includes(a.place.slice(0, 2))),
  );
  return (
    <div className="flex flex-col gap-3.5 px-5 pt-4" data-testid="peek-status-spot">
      {/* 地点 hero（暖橙渐变 + 大定位标） */}
      <section className="overflow-hidden rounded-[16px] shadow-[0_1px_3px_rgba(0,0,0,0.06),0_8px_20px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.05] dark:ring-white/[0.08]">
        <div className="relative flex flex-col items-center bg-gradient-to-br from-[#FFEDD4] via-[#FFE2C2] to-[#FFD4A8] px-5 pb-5 pt-7 dark:from-[#4b3521] dark:via-[#3d2c1c] dark:to-[#2f2218]">
          <span className="relative grid h-[58px] w-[58px] place-items-center rounded-full bg-white/75 text-[#FF9500] shadow-[0_6px_18px_rgba(255,149,0,0.28)] dark:bg-white/10 dark:text-[#FFB340]">
            <MapPin className="h-8 w-8" strokeWidth={2} aria-hidden="true" />
          </span>
          <h2 className="mt-2.5 text-[20px] font-bold leading-tight text-[#7A4A12] dark:text-[#F0C583]">{spot.name}</h2>
          <span className="mt-1.5 rounded-full bg-white/70 px-2.5 py-[3px] text-[11px] font-medium text-[#7A4A12] dark:bg-white/10 dark:text-[#F0C583]">
            {spot.kind} · {spot.when || '常来'}
          </span>
        </div>
      </section>

      {/* 停留时段三格 */}
      <section className="grid grid-cols-3 gap-2.5" data-testid="peek-status-spot-times">
        {[
          { icon: Navigation, label: '到达', val: clockOf(arriveMin) },
          { icon: Clock3, label: '离开', val: clockOf(leaveMin) },
          { icon: MapPin, label: '停留时长', val: hm(stayMin) },
        ].map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.label} className={`${CARD} !p-3 text-center`}>
              <Icon className="mx-auto h-[18px] w-[18px] text-[#FF9500] dark:text-[#FFB340]" strokeWidth={2} aria-hidden="true" />
              <p className="mt-1.5 break-words text-[15px] font-bold tabular-nums leading-tight text-foreground">{s.val}</p>
              <p className="mt-0.5 text-[10.5px] text-muted-foreground">{s.label}</p>
            </div>
          );
        })}
      </section>

      {/* TA 在这里常干啥 */}
      <section className={`${CARD}`} data-testid="peek-status-spot-note">
        <p className="text-[12px] font-semibold text-muted-foreground">TA 在这里</p>
        <p className="mt-1 text-[13.5px] leading-relaxed text-foreground/90 dark:text-zinc-200">
          {spot.note || 'TA 常来这里待一会儿，做点自己的事'}
        </p>
      </section>

      {/* 常来指数 */}
      <section className={`${CARD} grid grid-cols-3 gap-2 !py-4`}>
        {[
          { icon: History, label: '今日经过', val: `${visitsToday} 次` },
          { icon: Star, label: '近一周来过', val: `${visitsWeek} 次` },
          { icon: Clock3, label: '最近一次', val: lastVisit },
        ].map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.label} className="flex flex-col items-center gap-1 text-center">
              <Icon className="h-[17px] w-[17px] text-[#FF9500] dark:text-[#FFB340]" strokeWidth={2} aria-hidden="true" />
              <p className="text-[13px] font-bold tabular-nums leading-none text-foreground">{s.val}</p>
              <p className="text-[10px] text-muted-foreground">{s.label}</p>
            </div>
          );
        })}
      </section>

      {/* 今天在这里的活动（地点对得上的才算） */}
      {actsHere.length > 0 ? (
        <section className="px-1">
          <p className="mb-2 text-[13px] font-semibold tracking-wide text-foreground/85 dark:text-zinc-200">今天在这里的记录</p>
          <div className={`${CARD} !p-3.5`}>
            <ol className="relative flex flex-col gap-3 pl-4">
              <span className="absolute left-[3px] top-1.5 bottom-1.5 w-px bg-black/[0.10] dark:bg-white/[0.14]" aria-hidden="true" />
              {actsHere.map((a, i) => (
                <li key={`${a.when}-${i}`} className="relative">
                  <span className="absolute -left-4 top-[5px] h-[7px] w-[7px] rounded-full bg-[#FF9500] ring-2 ring-white dark:ring-[#0D0D0F]" aria-hidden="true" />
                  <p className="flex items-baseline gap-2">
                    <span className="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">{a.when}</span>
                    <span className="min-w-0 flex-1 text-[13px] leading-snug text-foreground">{a.what}</span>
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      ) : null}
      <BottomCap text="TA 的常去地，都在「看看TA在哪里」里" />
    </div>
  );
}

// ============================================================================
// 子页 2：生理状态（看看TA最近怎么样）
// ============================================================================""")

io.open(P, 'w', encoding='utf-8').write(src)
print('status.tsx patched OK, lines =', src.count('\n') + 1)
