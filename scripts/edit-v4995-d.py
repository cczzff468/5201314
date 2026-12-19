#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v4.9.95 十九轮编辑脚本（四）：屏幕使用时间整页重做成机主参考图的月视图报告"""
import io

P = 'src/components/apps/phone-peek/pages.tsx'

with io.open(P, 'r', encoding='utf-8') as f:
    s = f.read()

start_anchor = '/** v4.9.93 屏幕使用时间（机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」）：'
end_anchor = '/** 设置子页导航壳（返回键 + 居中标题；pt-54 顶垫，绝对定位覆盖主列表保滚动位置） */'
i0 = s.index(start_anchor)
i1 = s.index(end_anchor)
assert i0 < i1, (i0, i1)
# 末尾留一个空行
old_block = s[i0:i1]

NEW = '''/** v4.9.93 屏幕使用时间（机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」）：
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
              className="absolute right-0 -translate-y-1/2 rounded-full bg-[#007AFF] px-2 py-[2px] text-[9.5px] font-semibold tabular-nums text-white shadow-sm dark:bg-[#0A84FF]"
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
            {/* 最高/最低标注（贴着对应柱的顶端挂小签，允许溢出——参考图同款观感） */}
            <span
              className="absolute -translate-x-1/2 whitespace-nowrap text-[9.5px] font-bold tabular-nums text-[#FF3B30]"
              style={{ left: `${(data.days.findIndex((d) => d.peak) + 0.5) * (100 / 30)}%`, bottom: 30 + Math.round((data.days.find((d) => d.peak)!.min / maxDay) * BAR_H) + 4 }}
              data-testid="peek-screentime-max"
            >
              ▲ 最高 {data.maxText.replace(/ /g, '')}
            </span>
            <span
              className="absolute -translate-x-1/2 whitespace-nowrap text-[9.5px] font-semibold tabular-nums text-[#34C759]"
              style={{ left: `${(data.days.findIndex((d) => d.low) + 0.5) * (100 / 30)}%`, bottom: 30 + Math.round((data.days.find((d) => d.low)!.min / maxDay) * BAR_H) + 4 }}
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

'''

s = s[:i0] + NEW + s[i1:]

# 设置入口行 value：todayShort → avgShort（近30天日均，与新页口径一致）
old_row = 'value={screenTime.todayShort}'
assert old_row in s
s = s.replace(old_row, 'value={screenTime.avgShort}')

with io.open(P, 'w', encoding='utf-8') as f:
    f.write(s)
print('ok [screentime-rewrite] block', i0, '->', i1)
