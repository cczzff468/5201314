# -*- coding: utf-8 -*-
"""v4.9.99 pages.tsx 补丁：屏幕使用时间每日报告版式（机主截图同款）+ 今天/近30天切换"""
import io

P = 'src/components/apps/phone-peek/pages.tsx'
src = io.open(P, encoding='utf-8').read()


def rep(old, new, cnt=1):
    global src
    assert src.count(old) == cnt, f'expect {cnt} got {src.count(old)}: {old[:70]!r}'
    src = src.replace(old, new)


# ---------- 1) 每日数据接口 + 生成器（插在 PeekScreenTimeAppRowView 之前） ----------
rep(
    """/** 应用排行行（App 与展开的小众 App 共用一颗几何） */""",
    """/* v4.9.99 机主令「屏幕使用时间再美化一下，变成我发给你的」：每日报告版式（机主参考图同款）——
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

/** 应用排行行（App 与展开的小众 App 共用一颗几何） */""")

# ---------- 2) 每日报告组件（插在 PeekSettingsSubShell 之前） ----------
rep(
    """/** 设置子页导航壳（返回键 + 居中标题；pt-54 顶垫，绝对定位覆盖主列表保滚动位置） */""",
    """/** 每日报告整页（v4.9.99 机主令「屏幕使用时间变成我发给你的」——iOS 每日报告版式） */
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

/** 设置子页导航壳（返回键 + 居中标题；pt-54 顶垫，绝对定位覆盖主列表保滚动位置） */""")

# ---------- 3) 设置页：stView 状态 + 每日数据 + 行值改今日 ----------
rep(
    """  const screenTime = useMemo(() => peekScreenTimeOf(contact.id, ownerName || ''), [contact.id, ownerName]);""",
    """  const screenTime = useMemo(() => peekScreenTimeOf(contact.id, ownerName || ''), [contact.id, ownerName]);
  /* v4.9.99 每日报告数据 + 视图切换（默认「今天」，可切回「近30天」月视图） */
  const screenTimeDay = useMemo(() => peekScreenTimeDayOf(contact.id, ownerName || ''), [contact.id, ownerName]);
  const [stView, setStView] = useState<'day' | 'month'>('day');""")

rep(
    """              <MainRow
                icon={Hourglass}
                tone={TONE_PURPLE}
                label="屏幕使用时间"
                value={screenTime.avgShort}
                onClick={() => setSub({ kind: 'screentime' })}
              />""",
    """              <MainRow
                icon={Hourglass}
                tone={TONE_PURPLE}
                label="屏幕使用时间"
                value={screenTimeDay.todayShort}
                onClick={() => setSub({ kind: 'screentime' })}
              />""")

# ---------- 4) 子页：切换 + 双视图 ----------
rep(
    """      {sub?.kind === 'screentime' && (
        <PeekSettingsSubShell title="屏幕使用时间" onBack={() => setSub(null)}>
          <PeekScreenTimeReport data={screenTime} />
        </PeekSettingsSubShell>
      )}""",
    """      {sub?.kind === 'screentime' && (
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
      )}""")

io.open(P, 'w', encoding='utf-8').write(src)
print('pages.tsx patched OK, lines =', src.count('\n') + 1)
