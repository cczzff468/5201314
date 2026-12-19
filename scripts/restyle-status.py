#!/usr/bin/env python3
# v4.9.98 status.tsx Apple Health 风格美化：灰底白卡/板块专属色/去蓝调/更名健康
import io, sys

P = '/home/z/my-project/src/components/apps/phone-peek/status.tsx'
s = io.open(P, encoding='utf-8').read()

def rep(old, new, cnt=1):
    global s
    n = s.count(old)
    assert n == cnt, f'expect {cnt} got {n}: {old[:80]}'
    s = s.replace(old, new)

# ---------- 0) 文件头注释 ----------
rep("""/**
 * v4.9.97 查手机新增「实时状态」App（机主令五板块）：""",
"""/**
 * v4.9.97 查手机新增「实时状态」App（机主令五板块）；
 * v4.9.98 机主令「把实时状态 App 变成健康 APP + 界面再美化」——更名「健康」并整体
 * 换 Apple Health 风格：systemGray6 灰底 + 白卡去蓝描边 + 五板块专属色（轨迹橙/生理粉/
 * 事件靛/设备青/活动绿，与 Apple 健康分类色同源）；生理页新增异常红色关怀提示；导出
 * computeStatusMetrics / mapPointsOf / openPeekStatusAt / peekStatusSlotNow 供
 * PhonePeekApp 主屏小组件与时段推送复用。原 v4.9.97 五板块：""")

# ---------- 1) 卡片与胶囊常量（白卡无描边 + 中性胶囊） ----------
rep("""const CARD =
  'rounded-[16px] bg-white p-4 shadow-[0_6px_18px_rgba(28,80,180,0.10)] ring-1 ring-[#007AFF]/[0.07] dark:bg-white/[0.06] dark:ring-white/[0.09]';
const CHIP =
  'rounded-full bg-[#007AFF]/[0.10] px-2 py-0.5 text-[11px] font-medium text-[#007AFF] dark:bg-[#6FB1FF]/15 dark:text-[#6FB1FF]';""",
"""const CARD =
  'rounded-[16px] bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_6px_16px_rgba(0,0,0,0.04)] dark:bg-[#1C1C1E]';
const CHIP =
  'rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-foreground/70 dark:bg-white/10 dark:text-zinc-300';""")

# ---------- 2) 顶栏（白玻璃无蓝调） ----------
rep('className="shrink-0 border-b border-[#007AFF]/[0.08] bg-[#f4f8fd]/90 pt-[54px] shadow-[0_1px_0_rgba(120,160,210,0.25)] backdrop-blur-2xl dark:border-white/[0.09] dark:bg-[#1a1f27]/95"',
    'className="shrink-0 border-b border-black/[0.06] bg-white/85 pt-[54px] backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#1C1C1E]/90"')

# ---------- 3) 空态卡（中性白卡 + 粉色品牌图标） ----------
rep('''          <div className="flex flex-col items-center gap-3 rounded-[16px] bg-white px-6 py-10 text-center shadow-[0_6px_18px_rgba(28,80,180,0.10)] ring-1 ring-[#007AFF]/[0.07] dark:bg-white/[0.06] dark:ring-white/[0.09]">
            <Sparkles className="h-9 w-9 animate-pulse text-[#007AFF] dark:text-[#6FB1FF]" strokeWidth={1.6} aria-hidden="true" />''',
'''          <div className="flex flex-col items-center gap-3 rounded-[16px] bg-white px-6 py-10 text-center shadow-[0_1px_3px_rgba(0,0,0,0.06),0_6px_16px_rgba(0,0,0,0.04)] dark:bg-[#1C1C1E]">
            <Sparkles className="h-9 w-9 animate-pulse text-[#FF2D55] dark:text-[#FF6482]" strokeWidth={1.6} aria-hidden="true" />''')

# ---------- 4) 根底色（Apple systemGray6 平底） ----------
rep("    <div className=\"peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-[#eef4fc] via-[#e9f0f8] to-[#e3ebf6] text-foreground dark:from-[#161a21] dark:via-[#12171f] dark:to-[#0e1218]\">",
    '    <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F2F2F7] text-foreground dark:bg-[#0D0D0F]">')

# ---------- 5) 文案更名 ----------
rep("          aria-label={tab === 'home' ? '返回主屏' : '返回实时状态'}",
    "          aria-label={tab === 'home' ? '返回主屏' : '返回健康'}")
rep('          aria-label="换一批 TA 的实时状态"',
    '          aria-label="换一批 TA 的健康数据"')
rep("              {busy ? `正在连线 ${charName} 的实时状态…` : bootOk ? `${charName} 的实时状态还没有生成成功` : 'TA 的手机内容还没有生成成功'}",
    "              {busy ? `正在同步 ${charName} 的健康数据…` : bootOk ? `${charName} 的健康数据还没有生成成功` : 'TA 的手机内容还没有生成成功'}")
rep("    home: '实时状态',", "    home: '健康',")
rep('      <nav aria-label="实时状态板块" className="flex flex-col gap-2.5">',
    '      <nav aria-label="健康板块" className="flex flex-col gap-2.5">')

# ---------- 6) 主页入口渐变（五板块专属色：橙/粉/靛/青/绿） ----------
rep("    { tab: 'track', label: '看看TA在哪里', sub: `今日 ${m.steps.toLocaleString()} 步 · ${m.distKm} 公里 · 外出 ${hm(m.outMin)}`, icon: Footprints, from: '#E8F3FF', to: '#0A84FF' },",
    "    { tab: 'track', label: '看看TA在哪里', sub: `今日 ${m.steps.toLocaleString()} 步 · ${m.distKm} 公里 · 外出 ${hm(m.outMin)}`, icon: Footprints, from: '#FFEDD4', to: '#FF9500' },")
rep("    { tab: 'health', label: '看看TA最近怎么样', sub: `心率 ${m.hrNow} · 精力 ${m.energy}% · 昨夜睡了 ${hm(m.totalSleep)}`, icon: HeartPulse, from: '#FFE8F1', to: '#FF2D7E' },",
    "    { tab: 'health', label: '看看TA最近怎么样', sub: `心率 ${m.hrNow} · 精力 ${m.energy}% · 昨夜睡了 ${hm(m.totalSleep)}`, icon: HeartPulse, from: '#FFE0EA', to: '#FF2D55' },")
rep("    { tab: 'event', label: '看看TA在做什么！', sub: nowEvent ? `${SLOT_LABEL[nowEvent.slot]} · ${nowEvent.what}` : 'TA 此刻在做的事', icon: Zap, from: '#FFF4E0', to: '#F7A42C' },",
    "    { tab: 'event', label: '看看TA在做什么！', sub: nowEvent ? `${SLOT_LABEL[nowEvent.slot]} · ${nowEvent.what}` : 'TA 此刻在做的事', icon: Zap, from: '#E4E4FB', to: '#5E5CE6' },")
rep("    { tab: 'device', label: '看看TA的手机设备状态', sub: `电量 ${m.battNow}% · 已解锁 ${m.unlocks} 次 · 屏幕亮了 ${hm(m.useMin)}`, icon: Smartphone, from: '#E8F8EF', to: '#07C160' },",
    "    { tab: 'device', label: '看看TA的手机设备状态', sub: `电量 ${m.battNow}% · 已解锁 ${m.unlocks} 次 · 屏幕亮了 ${hm(m.useMin)}`, icon: Smartphone, from: '#DCF1F5', to: '#30B0C7' },")
rep("    { tab: 'activity', label: '看看TA这几天都在干嘛', sub: `${status.activities.length} 条近三天活动 · 含手机使用轨迹`, icon: Route, from: '#F0E8FF', to: '#7C5CFC' },",
    "    { tab: 'activity', label: '看看TA这几天都在干嘛', sub: `${status.activities.length} 条近三天活动 · 含手机使用轨迹`, icon: Route, from: '#DFF3E3', to: '#34C759' },")

# ---------- 7) 主页头部卡与生活规律（品牌粉） ----------
rep('className="h-[54px] w-[54px] shrink-0 rounded-full object-cover ring-2 ring-[#007AFF]/20"',
    'className="h-[54px] w-[54px] shrink-0 rounded-full object-cover ring-2 ring-[#FF2D55]/25"')
rep('          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#007AFF]/[0.10] text-[#007AFF] dark:bg-[#6FB1FF]/15 dark:text-[#6FB1FF]">',
    '          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#FF2D55]/10 text-[#FF2D55] dark:bg-[#FF6482]/15 dark:text-[#FF6482]">')

# ---------- 8) 轨迹页：地图环 + 橙色系 ----------
rep('      <section className="overflow-hidden rounded-[16px] shadow-[0_8px_26px_rgba(28,80,180,0.16)] ring-1 ring-[#007AFF]/[0.10] dark:ring-white/[0.10]" data-testid="peek-status-track-map">',
    '      <section className="overflow-hidden rounded-[16px] shadow-[0_1px_3px_rgba(0,0,0,0.06),0_8px_20px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.05] dark:ring-white/[0.08]" data-testid="peek-status-track-map">')
rep('              <Icon className="mx-auto h-[18px] w-[18px] text-[#007AFF] dark:text-[#6FB1FF]" strokeWidth={2} aria-hidden="true" />',
    '              <Icon className="mx-auto h-[18px] w-[18px] text-[#FF9500] dark:text-[#FFB340]" strokeWidth={2} aria-hidden="true" />')
rep('                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[#0A84FF]/[0.10] text-[#007AFF] dark:bg-[#6FB1FF]/15 dark:text-[#6FB1FF]">',
    '                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[#FF9500]/10 text-[#FF9500] dark:bg-[#FFB340]/15 dark:text-[#FFB340]">')
rep("                  <span className={`text-[10px] font-medium tabular-nums ${isMax ? 'text-[#007AFF]' : 'text-muted-foreground'}`}>",
    "                  <span className={`text-[10px] font-medium tabular-nums ${isMax ? 'text-[#FF9500] dark:text-[#FFB340]' : 'text-muted-foreground'}`}>")
rep("                    className={`w-[34px] rounded-t-[6px] ${isMax ? 'bg-gradient-to-t from-[#0A84FF] to-[#5AC8FA]' : 'bg-[#B9D7F2] dark:bg-[#33507a]'}`}",
    "                    className={`w-[34px] rounded-t-[6px] ${isMax ? 'bg-gradient-to-t from-[#FF9500] to-[#FFB340]' : 'bg-[#F2D5B0] dark:bg-[#6b5230]'}`}")

# ---------- 9) 睡眠/生理：靛紫系（Apple Sleep indigo） ----------
rep("    { label: '深睡', pct: m.deepPct, color: '#3A5BC7' },\n    { label: '浅睡', pct: m.lightPct, color: '#7FA6F0' },\n    { label: 'REM', pct: m.remPct, color: '#9C7BF0' },",
    "    { label: '深睡', pct: m.deepPct, color: '#5E5CE6' },\n    { label: '浅睡', pct: m.lightPct, color: '#9BA3F2' },\n    { label: 'REM', pct: m.remPct, color: '#BF5AF2' },")
rep("          <span className=\"grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#3A5BC7]/[0.12] text-[#3A5BC7]\">",
    '          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#5E5CE6]/10 text-[#5E5CE6]">')
rep("            <p className=\"flex items-center gap-1.5 text-[11px] font-semibold text-[#3A5BC7] dark:text-[#8FA9F0]\">",
    '            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#5E5CE6] dark:text-[#9BA3F2]">')
rep("        <div className=\"mt-3 rounded-[12px] bg-[#F0F3FA] p-3 dark:bg-white/[0.05]\">",
    '        <div className="mt-3 rounded-[12px] bg-black/[0.035] p-3 dark:bg-white/[0.05]">')
rep("            { label: '睡眠', vals: m.sleep3, fmt: (v: number) => `${(v / 60).toFixed(1)}h`, max: 10, color: '#3A5BC7' },",
    "            { label: '睡眠', vals: m.sleep3, fmt: (v: number) => `${(v / 60).toFixed(1)}h`, max: 10, color: '#5E5CE6' },")

# ---------- 10) 指标六宫格（每格专属色） ----------
rep('''          { icon: HeartPulse, label: 'HRV', val: `${m.hrv}`, unit: 'ms' },
          { icon: Activity, label: '血氧', val: `${m.spo2}`, unit: '%' },
          { icon: Wind, label: '呼吸', val: `${m.breath}`, unit: '次/分' },
          { icon: Thermometer, label: '体温', val: `${m.temp}`, unit: '°C' },
          { icon: HeartPulse, label: '静息心率', val: `${m.hrRest}`, unit: 'bpm' },
          { icon: GlassWater, label: '水分摄入', val: `${(m.water / 1000).toFixed(1)}`, unit: 'L' },
        ].map((v) => {
          const Icon = v.icon;
          return (
            <div key={v.label} className={`${CARD} !p-2.5 text-center`}>
              <Icon className="mx-auto h-4 w-4 text-[#007AFF] dark:text-[#6FB1FF]" strokeWidth={2} aria-hidden="true" />''',
'''          { icon: HeartPulse, label: 'HRV', val: `${m.hrv}`, unit: 'ms', tone: '#FF375F' },
          { icon: Activity, label: '血氧', val: `${m.spo2}`, unit: '%', tone: '#32ADE6' },
          { icon: Wind, label: '呼吸', val: `${m.breath}`, unit: '次/分', tone: '#30B0C7' },
          { icon: Thermometer, label: '体温', val: `${m.temp}`, unit: '°C', tone: '#FF9F0A' },
          { icon: HeartPulse, label: '静息心率', val: `${m.hrRest}`, unit: 'bpm', tone: '#FF2D55' },
          { icon: GlassWater, label: '水分摄入', val: `${(m.water / 1000).toFixed(1)}`, unit: 'L', tone: '#0A84FF' },
        ].map((v) => {
          const Icon = v.icon;
          return (
            <div key={v.label} className={`${CARD} !p-2.5 text-center`}>
              <Icon className="mx-auto h-4 w-4" style={{ color: v.tone }} strokeWidth={2} aria-hidden="true" />''')

# ---------- 11) 事件页：靛紫系 ----------
rep('        <section className="rounded-[16px] rounded-tl-[4px] bg-[#E8F3FF] p-4 shadow-[0_6px_18px_rgba(28,80,180,0.10)] dark:bg-[#0A84FF]/15" data-testid="peek-status-event-mind">',
    '        <section className="rounded-[16px] rounded-tl-[4px] bg-[#5E5CE6]/[0.10] p-4 dark:bg-[#5E5CE6]/15" data-testid="peek-status-event-mind">')
rep('          <p className="text-[11px] font-semibold text-[#007AFF] dark:text-[#6FB1FF]">TA 当下的心声</p>',
    '          <p className="text-[11px] font-semibold text-[#5E5CE6] dark:text-[#9BA3F2]">TA 当下的心声</p>')
rep('                  <span className="absolute -left-4 top-[5px] h-[7px] w-[7px] rounded-full bg-[#007AFF] ring-2 ring-white dark:ring-[#1a1f27]" aria-hidden="true" />',
    '                  <span className="absolute -left-4 top-[5px] h-[7px] w-[7px] rounded-full bg-[#5E5CE6] ring-2 ring-white dark:ring-[#0D0D0F]" aria-hidden="true" />')

# ---------- 12) 设备页：青色系（电量折线/网络行/亮屏桶） ----------
rep('                <stop offset="0%" stopColor="#0A84FF" stopOpacity="0.28" />',
    '                <stop offset="0%" stopColor="#30B0C7" stopOpacity="0.28" />')
rep('                <stop offset="100%" stopColor="#0A84FF" stopOpacity="0.02" />',
    '                <stop offset="100%" stopColor="#30B0C7" stopOpacity="0.02" />')
rep('                  <polyline points={pts.join(\' \')} fill="none" stroke="#0A84FF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />',
    '                  <polyline points={pts.join(\' \')} fill="none" stroke="#30B0C7" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />')
rep('                    <circle key={i} cx={12 + (i * 276) / 5} cy={56 - (v / 100) * 46} r={i === 5 ? 4 : 2.6} fill="#0A84FF" stroke="#fff" strokeWidth="1.5" />',
    '                    <circle key={i} cx={12 + (i * 276) / 5} cy={56 - (v / 100) * 46} r={i === 5 ? 4 : 2.6} fill="#30B0C7" stroke="#fff" strokeWidth="1.5" />')
rep('              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[#0A84FF]/[0.10] text-[#007AFF] dark:bg-[#6FB1FF]/15 dark:text-[#6FB1FF]">',
    '              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[#30B0C7]/10 text-[#30B0C7] dark:bg-[#30B0C7]/20 dark:text-[#7BD8E8]">')
rep('          <Clock3 className="h-4 w-4 shrink-0 text-[#007AFF] dark:text-[#6FB1FF]" strokeWidth={2} aria-hidden="true" />',
    '          <Clock3 className="h-4 w-4 shrink-0 text-[#30B0C7] dark:text-[#7BD8E8]" strokeWidth={2} aria-hidden="true" />')
rep("                  className={`w-full rounded-t-[4px] ${i === m.buckets.indexOf(max) ? 'bg-gradient-to-t from-[#0A84FF] to-[#5AC8FA]' : 'bg-[#B9D7F2] dark:bg-[#33507a]'}`}",
    "                  className={`w-full rounded-t-[4px] ${i === m.buckets.indexOf(max) ? 'bg-gradient-to-t from-[#30B0C7] to-[#7BD8E8]' : 'bg-[#C5E8F0] dark:bg-[#265a68]'}`}")

# ---------- 13) 活动页：绿色系 ----------
rep('        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#007AFF]/[0.10] text-[#007AFF] dark:bg-[#6FB1FF]/15 dark:text-[#6FB1FF]">',
    '        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#34C759]/10 text-[#34C759] dark:bg-[#30D158]/15 dark:text-[#30D158]">')
rep('                  <span className="absolute -left-5 top-[5px] h-[9px] w-[9px] rounded-full bg-[#7C5CFC] ring-2 ring-white dark:ring-[#1a1f27]" aria-hidden="true" />',
    '                  <span className="absolute -left-5 top-[5px] h-[9px] w-[9px] rounded-full bg-[#34C759] ring-2 ring-white dark:ring-[#0D0D0F]" aria-hidden="true" />')
rep("                    <span className=\"shrink-0 text-[11px] font-semibold tabular-nums text-[#7C5CFC]\">{a.when}</span>",
    "                    <span className=\"shrink-0 text-[11px] font-semibold tabular-nums text-[#34C759] dark:text-[#30D158]\">{a.when}</span>")

io.open(P, 'w', encoding='utf-8').write(s)
print('status.tsx 美化替换完成')
