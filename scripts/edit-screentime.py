# -*- coding: utf-8 -*-
# v4.9.94 屏幕使用时间按真实 iOS「屏幕使用时间」报告美化（机主令「屏幕使用时间界面再美化一下」）：
# 大数字今日总览hero（含日期）/ 最长使用时段逐时段蓝柱 / 本周逐日 / 最常用App带份额 /
# 拿起·通知·首次·最后 2×2 大数字统计格 / 彩蛋行保留。全部 testid 兼容 e2e-v4993。
import io

P = '/home/z/my-project/src/components/apps/phone-peek/pages.tsx'

with io.open(P, 'r', encoding='utf-8') as f:
    src = f.read()

start_marker = '/** v4.9.93 屏幕使用时间（机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」）：'
end_marker = '/** 设置子页导航壳（返回键 + 居中标题；pt-54 顶垫，绝对定位覆盖主列表保滚动位置） */'

si = src.index(start_marker)
ei = src.index(end_marker)
assert si < ei

NEW = '''/** v4.9.93 屏幕使用时间（机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」）：
 *  纯本地确定性模拟，不走 LLM——按联系人 id + 日期哈希（当天刷新稳定、隔天自然变化、
 *  零生成失败面）。v4.9.94 机主令「屏幕使用时间界面再美化一下」：对齐真实 iOS
 *  「屏幕使用时间」报告——今日大数字 hero（带日期）/ 最长使用时段逐时段蓝柱 /
 *  本周逐日柱 / 最常用 App 带份额条 / 拿起·通知·首次·最后 2×2 大数字统计格 / 彩蛋行。 */
interface PeekScreenTimeAppRow {
  name: string;
  min: number;
  /** 占今日总时长的百分比（行尾小字） */
  share: number;
  icon: LucideIcon;
  bg: string;
}

/** 今日使用时段条（2 小时一桶，7点起 8 桶） */
interface PeekScreenTimeHour {
  label: string;
  end: string;
  min: number;
  peak: boolean;
}

interface PeekScreenTimeData {
  todayMin: number;
  /** 「5 小时 42 分钟」（大数字用） */
  todayText: string;
  /** 「5小时42分」（设置行 value 用——行宽有限取紧凑形） */
  todayShort: string;
  /** 「12月18日 周五」（hero 右上角日期） */
  dateText: string;
  deltaMin: number;
  week: { label: string; min: number; today: boolean }[];
  hours: PeekScreenTimeHour[];
  /** 「最长使用时段 19点–21点 · 1小时32分钟」 */
  peakText: string;
  pickups: number;
  notifs: number;
  firstPick: string;
  lastUse: string;
  /** 平均每次拿起 X 分钟（统计格副题） */
  avgPickupMin: number;
  apps: PeekScreenTimeAppRow[];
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

/** 生成 TA 的屏幕使用时间（确定性：同一天里刷新/重进完全一致，隔天自然变化） */
function peekScreenTimeOf(cid: string, ownerName: string): PeekScreenTimeData {
  const now = new Date();
  const H = (salt: number, key: string) => hashOf(`${cid}:${key}`, salt);
  const range = (key: string, lo: number, hi: number, salt: number) => lo + (H(salt, key) % (hi - lo + 1));

  const todayMin = range(stDayKey(now), 262, 540, 97);
  const yest = new Date(now.getTime() - 86_400_000);
  const deltaMin = todayMin - range(stDayKey(yest), 262, 540, 101);

  /* 本周（周一起到今天；今天这根 = todayMin） */
  const wd = now.getDay() === 0 ? 7 : now.getDay();
  const names = ['一', '二', '三', '四', '五', '六', '日'];
  const week: { label: string; min: number; today: boolean }[] = [];
  for (let i = wd - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000);
    week.push({
      label: `周${names[(d.getDay() === 0 ? 7 : d.getDay()) - 1]}`,
      min: i === 0 ? todayMin : range(stDayKey(d), 230, 555, 103),
      today: i === 0,
    });
  }

  /* 今日使用时段（2 小时一桶 7点→23点；权重 6/9/13/9/11/15/21/16（合计 100），
   * 每桶按哈希 ±25% 抖动——早晚高、午间小高峰，像真人作息；最高的桶 = 最长使用时段 */
  const hourDefs: { label: string; end: string; base: number }[] = [
    { label: '7点', end: '9点', base: 0.06 },
    { label: '9点', end: '11点', base: 0.09 },
    { label: '11点', end: '13点', base: 0.13 },
    { label: '13点', end: '15点', base: 0.09 },
    { label: '15点', end: '17点', base: 0.11 },
    { label: '17点', end: '19点', base: 0.15 },
    { label: '19点', end: '21点', base: 0.21 },
    { label: '21点', end: '23点', base: 0.16 },
  ];
  const hours: PeekScreenTimeHour[] = hourDefs.map((h, i) => ({
    label: h.label,
    end: h.end,
    min: Math.max(2, Math.round((todayMin * h.base * (75 + (H(163 + i, `hr${i}`) % 50))) / 100)),
    peak: false,
  }));
  let peakIdx = 0;
  hours.forEach((h, i) => { if (h.min > hours[peakIdx].min) peakIdx = i; });
  hours[peakIdx].peak = true;
  const peakText = `最长使用时段 ${hours[peakIdx].label}–${hours[peakIdx].end}`;

  /* 最常用 App：核心固定 + 按哈希抽两款游戏与一款购物，份额按哈希取区间后归一 */
  const games = ['跳一跳', '斗地主', '五子棋', '你画我猜', '谁是卧底'];
  const g1 = games[H(71, 'g1') % games.length];
  const g2 = games.filter((x) => x !== g1)[H(73, 'g2') % (games.length - 1)];
  const shop = ['美团', '淘宝'][H(79, 'shop') % 2];
  const defs: { name: string; icon: LucideIcon; bg: string; pct: number }[] = [
    { name: '微信', icon: MessageCircle, bg: '#34C759', pct: range('wx', 26, 36, 107) },
    { name: '短视频', icon: Video, bg: '#FF2D55', pct: range('video', 11, 19, 109) },
    { name: g1, icon: Gamepad2, bg: '#5856D6', pct: range('g1', 8, 13, 111) },
    { name: '音乐', icon: Music2, bg: '#FF9500', pct: range('music', 6, 11, 113) },
    { name: g2, icon: Gamepad2, bg: '#AF52DE', pct: range('g2', 5, 9, 115) },
    { name: 'X论坛', icon: Users, bg: '#00C7BE', pct: range('forum', 5, 9, 117) },
    { name: shop, icon: Package, bg: '#FF9500', pct: range('shop', 2, 5, 119) },
    { name: '相机', icon: Camera, bg: '#8E8E93', pct: range('cam', 1, 3, 121) },
  ];
  const pctSum = defs.reduce((acc, d) => acc + d.pct, 0);
  const apps: PeekScreenTimeAppRow[] = defs
    .map((d) => {
      const min = Math.max(1, Math.round((todayMin * d.pct) / pctSum));
      return { name: d.name, icon: d.icon, bg: d.bg, min, share: Math.max(1, Math.round((min / Math.max(1, todayMin)) * 100)) };
    })
    .sort((a, b) => b.min - a.min);

  const hh = (v: number) => String(v).padStart(2, '0');
  const pickups = range('pk', 38, 108, 151);

  return {
    todayMin,
    todayText: stFmtMin(todayMin),
    todayShort:
      todayMin >= 60 ? `${Math.floor(todayMin / 60)}小时${todayMin % 60}分` : `${todayMin}分钟`,
    dateText: `${now.getMonth() + 1}月${now.getDate()}日 周${names[wd - 1]}`,
    deltaMin,
    week,
    hours,
    peakText,
    pickups,
    notifs: range('nt', 130, 380, 153),
    firstPick: `${hh(7 + (H(131, 'fp') % 2))}:${hh(6 + (H(137, 'fp2') % 48))}`,
    lastUse: `${hh(22 + (H(139, 'lu') % 2))}:${hh(8 + (H(149, 'lu2') % 50))}`,
    avgPickupMin: Math.max(1, Math.round(todayMin / Math.max(1, pickups))),
    apps,
    wxChatPct: range('wxp', 46, 82, 157),
    ownerName,
  };
}

/** 屏幕使用时间整页报告（v4.9.94 对齐真实 iOS「屏幕使用时间」：大数字 hero / 逐时段
 *  蓝柱 / 本周逐日 / 最常用 App 份额 / 2×2 大数字统计格；settings token 语义类配色） */
function PeekScreenTimeReport({ data }: { data: PeekScreenTimeData }) {
  const maxWeek = Math.max(...data.week.map((w) => w.min), 1);
  const maxHour = Math.max(...data.hours.map((h) => h.min), 1);
  const maxApp = Math.max(...data.apps.map((a) => a.min), 1);
  const peakHour = data.hours.find((h) => h.peak);
  return (
    <div data-testid="peek-screentime" className="mt-2 flex flex-col gap-3.5">
      {/* 今日总览（真实 iOS 同款：小标题 + 日期 / 特大数字 / 较昨日对比） */}
      <GroupCard>
        <div className="px-5 py-5">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-[13px] font-medium text-muted-foreground">今日屏幕使用时间</p>
            <p className="shrink-0 text-[11px] text-muted-foreground/80">{data.dateText}</p>
          </div>
          <p className="mt-1 text-[34px] font-bold leading-tight tracking-tight tabular-nums text-foreground" data-testid="peek-screentime-today">
            {data.todayText}
          </p>
          <p
            className={`mt-1 flex items-center gap-1 text-[13px] font-medium ${
              data.deltaMin >= 0 ? 'text-[#FF3B30]' : 'text-[#34C759]'
            }`}
            data-testid="peek-screentime-delta"
          >
            {data.deltaMin >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />}
            较昨日{data.deltaMin >= 0 ? '多' : '少'} {stFmtMin(Math.abs(data.deltaMin))}
          </p>
        </div>
      </GroupCard>

      {/* 今日使用时段（真实 iOS 同款逐时段蓝柱；今天最长的时段高亮 + 小字报出） */}
      <SectionLabel icon={BarChart2} tone={TONE_BLUE}>使用时段</SectionLabel>
      <GroupCard>
        <div className="px-5 pb-4 pt-4">
          {peakHour ? (
            <p className="pb-2.5 text-[12px] font-medium text-muted-foreground" data-testid="peek-screentime-peak">
              {data.peakText} · {stFmtMin(peakHour.min)}
            </p>
          ) : null}
          <div className="flex h-[92px] items-end justify-between gap-[6px]" data-testid="peek-screentime-hours">
            {data.hours.map((h, i) => (
              <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                <span
                  className={`w-full rounded-t-[5px] transition-all ${
                    h.peak ? 'bg-gradient-to-b from-[#0A84FF] to-[#007AFF] shadow-[0_2px_8px_rgba(0,122,255,0.35)]' : 'bg-[#007AFF]/35'
                  }`}
                  style={{ height: `${Math.max(6, Math.round((h.min / maxHour) * 78))}px` }}
                  aria-hidden="true"
                />
                <span className={`text-[9.5px] tabular-nums ${h.peak ? 'font-bold text-[#007AFF]' : 'text-muted-foreground/70'}`}>
                  {h.label.replace('点', '')}
                </span>
              </div>
            ))}
          </div>
        </div>
      </GroupCard>

      {/* 本周每日柱状（今天高亮；值标签 + 周名） */}
      <SectionLabel icon={Clock} tone={TONE_BLUE}>本周每日使用</SectionLabel>
      <GroupCard>
        <div className="flex items-end justify-between gap-1.5 px-4 pb-3 pt-4" data-testid="peek-screentime-week">
          {data.week.map((d, i) => (
            <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
              <span className="text-[10px] font-medium tabular-nums text-muted-foreground">{Math.round(d.min / 60)}h</span>
              <span
                className={`w-full max-w-[30px] rounded-[6px] ${d.today ? 'bg-gradient-to-b from-[#0A84FF] to-[#007AFF]' : 'bg-[#007AFF]/30'}`}
                style={{ height: `${Math.max(10, Math.round((d.min / maxWeek) * 88))}px` }}
              />
              <span className={`text-[10.5px] ${d.today ? 'font-bold text-[#007AFF]' : 'text-muted-foreground'}`}>
                {d.label.slice(1)}
              </span>
            </div>
          ))}
        </div>
      </GroupCard>

      {/* 最常用的 App（真实 iOS 同款：彩瓦片图标 + 时长 + 占比 + 份额条） */}
      <SectionLabel icon={Smartphone} tone={TONE_PURPLE}>最常用的 App</SectionLabel>
      <GroupCard>
        <div className="divide-y divide-black/[0.05] px-4 dark:divide-white/10">
          {data.apps.map((a) => {
            const Ic = a.icon;
            return (
              <div key={a.name} className="flex items-center gap-3 py-3" data-testid="peek-screentime-app">
                <span className="grid h-[36px] w-[36px] shrink-0 place-items-center rounded-[9px] shadow-[0_2px_6px_rgba(0,0,0,0.12)]" style={{ background: a.bg }}>
                  <Ic className="h-[20px] w-[20px] text-white" strokeWidth={2.1} aria-hidden="true" />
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
                    <div className="h-full rounded-full" style={{ width: `${Math.max(6, Math.round((a.min / maxApp) * 100))}%`, background: a.bg }} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </GroupCard>

      {/* 拿起与通知（真实 iOS 同款 2×2 大数字统计格） */}
      <SectionLabel icon={Bell} tone={TONE_ORANGE}>拿起与通知</SectionLabel>
      <div className="grid grid-cols-2 gap-3.5">
        <GroupCard>
          <div className="px-4 py-4" data-testid="peek-screentime-stat">
            <p className="text-[12px] font-medium text-muted-foreground">今日拿起</p>
            <p className="mt-1 text-[26px] font-bold leading-tight tabular-nums text-foreground">{data.pickups} 次</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">平均每次 {data.avgPickupMin} 分钟</p>
          </div>
        </GroupCard>
        <GroupCard>
          <div className="px-4 py-4" data-testid="peek-screentime-stat">
            <p className="text-[12px] font-medium text-muted-foreground">收到通知</p>
            <p className="mt-1 text-[26px] font-bold leading-tight tabular-nums text-foreground">{data.notifs} 条</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">微信占了一大半</p>
          </div>
        </GroupCard>
        <GroupCard>
          <div className="px-4 py-4" data-testid="peek-screentime-stat">
            <p className="text-[12px] font-medium text-muted-foreground">第一次拿起</p>
            <p className="mt-1 text-[26px] font-bold leading-tight tabular-nums text-foreground">{data.firstPick}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">睁眼先给机主发早安</p>
          </div>
        </GroupCard>
        <GroupCard>
          <div className="px-4 py-4" data-testid="peek-screentime-stat">
            <p className="text-[12px] font-medium text-muted-foreground">最后使用</p>
            <p className="mt-1 text-[26px] font-bold leading-tight tabular-nums text-foreground">{data.lastUse}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">睡前还在聊天</p>
          </div>
        </GroupCard>
      </div>

      {/* 底部小心思行（确定性彩蛋：微信时长里大半都在跟机主聊） */}
      <p className="px-2 pb-1 text-center text-[12px] leading-relaxed text-muted-foreground" data-testid="peek-screentime-flavor">
        {data.wxChatPct}% 的微信时间都在跟{data.ownerName || '机主'}聊天
      </p>
      {/* 右下角全局漂浮桌宠让位留白：末几行能滚出桌宠遮挡区 */}
      <div className="h-[76px]" aria-hidden="true" />
    </div>
  );
}

'''

out = src[:si] + NEW + src[ei:]
with io.open(P, 'w', encoding='utf-8') as f:
    f.write(out)
print('screentime block replaced ok')
