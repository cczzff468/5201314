# -*- coding: utf-8 -*-
"""v4.9.93 设置 App 三连（pages.tsx PeekSecretPage）：
①机主令「设置APP里面右上角的TA的手机删除」——sticky 头右侧胶囊退役；
②机主令「TA藏在这里的一句话 点开看全文删除」——粉卡+整页子页全删（secret 段已在 lib/route 下线）；
③机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」——iOS 同款顶层行 + 整页报告
  （本地确定性生成：当天稳定、每天自然变化、零生成失败面）。
"""
import io

P = '/home/z/my-project/src/components/apps/phone-peek/pages.tsx'
s = io.open(P, encoding='utf-8').read()


def sub(old, new, must=1):
    global s
    n = s.count(old)
    assert n == must, f'expect {must} got {n}: {old[:60]!r}'
    s = s.replace(old, new)
    print('OK:', old[:44].replace('\n', '⏎'))


# ① sticky 头注释 + 右侧「TA 的手机」胶囊删除
sub(
    '''      {/* sticky 头：返回 TA 主屏箭头 + 19px 粗体「设置」+ 右侧小胶囊「TA的手机」 */}''',
    '''      {/* sticky 头：返回 TA 主屏箭头 + 19px 粗体「设置」（v4.9.93 机主令「右上角的TA的手机删除」——右侧胶囊退役） */}''',
)
sub(
    '''          <span className="truncate text-[19px] font-bold leading-none tracking-tight">设置</span>
          <span className="ml-auto rounded-full bg-black/[0.06] px-2.5 py-1 text-[11px] font-medium text-muted-foreground dark:bg-white/[0.1]">
            TA 的手机
          </span>''',
    '''          <span className="truncate text-[19px] font-bold leading-none tracking-tight">设置</span>''',
)

# ② sub 联合类型：secret 换 screentime
sub(
    "    null | { kind: 'profile' } | { kind: 'about' } | { kind: 'secret' } | { kind: 'plain'; title: string; desc: string }",
    "    null | { kind: 'profile' } | { kind: 'about' } | { kind: 'screentime' } | { kind: 'plain'; title: string; desc: string }",
)

# ③ screenTime memo（挂在 taAvatar 之后）
sub(
    '''  const taAvatar = useTaAvatar(contact);
  const [airplane, setAirplane] = useState(false);''',
    '''  const taAvatar = useTaAvatar(contact);
  /* v4.9.93 机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」：
   * 本地确定性生成（按联系人 id + 日期哈希：当天刷新稳定、隔天自然变化），不走 LLM——零生成失败面 */
  const screenTime = useMemo(() => peekScreenTimeOf(contact.id, ownerName || ''), [contact.id, ownerName]);
  const [airplane, setAirplane] = useState(false);''',
)

# ④ 无线组后插「屏幕使用时间」顶层行
sub(
    '''              <MainRow icon={Bluetooth} tone={TONE_BLUE} label="蓝牙" value="已开启" onClick={() => setSub({ kind: 'plain', title: '蓝牙', desc: 'TA 的耳机、手表都连着呢——就是偶尔想连你的设备听听歌'} )} />
            </GroupCard>
          </div>''',
    '''              <MainRow icon={Bluetooth} tone={TONE_BLUE} label="蓝牙" value="已开启" onClick={() => setSub({ kind: 'plain', title: '蓝牙', desc: 'TA 的耳机、手表都连着呢——就是偶尔想连你的设备听听歌'} )} />
            </GroupCard>
          </div>

          {/* v4.9.93 机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」：
              iOS 同款顶层行（沙漏图标），值 = TA 今天的真实使用时长，点开看整页报告 */}
          <div className={wrapCls}>
            <GroupCard>
              <MainRow
                icon={Hourglass}
                tone={TONE_PURPLE}
                label="屏幕使用时间"
                value={screenTime.todayShort}
                onClick={() => setSub({ kind: 'screentime' })}
              />
            </GroupCard>
          </div>''',
)

# ⑤ 隐私与安全性副语去掉「粉色的卡片」引用（那张卡在本轮被机主令删除）
sub(
    "<MainRow icon={ShieldCheck} tone={TONE_BLUE} label=\"隐私与安全性\" onClick={() => setSub({ kind: 'plain', title: '隐私与安全性', desc: 'TA 没藏什么见不得人的……除了下面那张粉色的卡片'} )} />",
    "<MainRow icon={ShieldCheck} tone={TONE_BLUE} label=\"隐私与安全性\" onClick={() => setSub({ kind: 'plain', title: '隐私与安全性', desc: 'TA 没藏什么见不得人的——手机都给你了，随便翻'} )} />",
)

# ⑥ 删「TA 藏在这里的一句话」粉卡（v4.9.93 机主令「点开看全文删除」）
sub(
    '''          {/* 特别卡：心里话（粉色高亮行 → 点开整页看全文） */}
          <div className={wrapCls}>
            <button
              type="button"
              aria-label="看 TA 藏在这里的一句话"
              onClick={() => setSub({ kind: 'secret' })}
              className="flex w-full items-center gap-3 overflow-hidden rounded-[24px] border border-[#f2c1c1] bg-gradient-to-br from-[#fdf1f1] to-[#fbe4e4] px-4 py-3.5 text-left shadow-[0_2px_8px_rgba(226,110,135,0.08)] ring-1 ring-white/50 backdrop-blur-2xl transition active:scale-[0.98] dark:border-[#5c3535] dark:from-[#332323] dark:to-[#2b1c1c] dark:ring-white/[0.06]"
            >
              <Heart className="h-5 w-5 shrink-0 fill-[#e8617c] text-[#e8617c]" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold text-[#a2454f] dark:text-[#f0b8c0]">TA 藏在这里的一句话</span>
                <span className="mt-0.5 block truncate text-[12px] text-[#c49aa0] dark:text-[#9a6f76]">
                  {pack.secret ? '点开看全文' : 'TA 这次没藏话（点换一批试试）'}
                </span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-[#c49aa0] dark:text-[#9a6f76]" aria-hidden="true" />
            </button>
          </div>

''',
    '',
)

# ⑦ secret 整页子页 → 屏幕使用时间整页子页
sub(
    '''      {/* ---------------- 子页：心里话（粉渐变卡风格做整页） ---------------- */}
      {sub?.kind === 'secret' && (
        <PeekSettingsSubShell title="TA 藏在这里的一句话" onBack={() => setSub(null)}>
          {pack.secret ? (
            <div className="relative mt-2 overflow-hidden rounded-[22px] border border-[#f2c1c1] bg-gradient-to-br from-[#fdf1f1] to-[#fbe4e4] p-5 shadow-sm dark:border-[#5c3535] dark:from-[#332323] dark:to-[#2b1c1c]">
              <div className="flex items-center gap-2">
                <Heart className="h-4 w-4 fill-[#e8617c] text-[#e8617c]" aria-hidden="true" />
                <span className="text-[13px] font-semibold text-[#a2454f] dark:text-[#f0b8c0]">TA 藏在手机里没告诉机主的一段小心思</span>
              </div>
              <p className="mt-3 whitespace-pre-wrap text-[16px] leading-[1.8] text-[#7a3b44] dark:text-[#e8cbd0]">{pack.secret}</p>
              <p className="mt-3 text-right text-[12px] text-[#c49aa0] dark:text-[#7a5a60]">—— {charName}</p>
            </div>
          ) : (
            <div className="mt-10 rounded-[22px] bg-white/60 px-6 py-10 text-center ring-1 ring-white/70 backdrop-blur-2xl dark:bg-white/[0.06] dark:ring-white/[0.09]">
              <Heart className="mx-auto h-8 w-8 text-[#e8617c]/40" aria-hidden="true" />
              <p className="mt-3 text-[14px] text-muted-foreground">TA 这次没藏什么心里话</p>
              <p className="mt-1 text-[12px] text-muted-foreground/70">回到设置列表，等下一次生成再来看看</p>
            </div>
          )}
        </PeekSettingsSubShell>
      )}''',
    '''      {/* ---------------- 子页：屏幕使用时间（v4.9.93 机主令「就是可以看他的屏幕使用时间」） ---------------- */}
      {sub?.kind === 'screentime' && (
        <PeekSettingsSubShell title="屏幕使用时间" onBack={() => setSub(null)}>
          <PeekScreenTimeReport data={screenTime} />
        </PeekSettingsSubShell>
      )}''',
)

# ⑧ 屏幕使用时间数据 + 报告组件（插在 PeekSettingsSubShell 之前）
anchor = '/** 设置子页导航壳（返回键 + 居中标题；pt-54 顶垫，绝对定位覆盖主列表保滚动位置） */'
assert s.count(anchor) == 1

NEW_COMP = r'''/** v4.9.93 屏幕使用时间（机主令「再添加一个屏幕使用时间，就是可以看他的屏幕使用时间」）：
 *  纯本地确定性模拟，不走 LLM——按联系人 id + 日期哈希（当天刷新稳定、隔天自然变化、
 *  零生成失败面）。口径贴 iOS 设置 › 屏幕使用时间：今日时长 / 较昨日 / 本周逐日柱状 /
 *  最常用 App 份额条 / 拿起与通知。 */
interface PeekScreenTimeAppRow {
  name: string;
  min: number;
  icon: LucideIcon;
  bg: string;
}

interface PeekScreenTimeData {
  todayMin: number;
  /** 「5 小时 42 分钟」（大数字用） */
  todayText: string;
  /** 「5小时42分」（设置行 value 用——行宽有限取紧凑形） */
  todayShort: string;
  deltaMin: number;
  week: { label: string; min: number; today: boolean }[];
  pickups: number;
  notifs: number;
  firstPick: string;
  lastUse: string;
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
    .map((d) => ({ name: d.name, icon: d.icon, bg: d.bg, min: Math.max(1, Math.round((todayMin * d.pct) / pctSum)) }))
    .sort((a, b) => b.min - a.min);

  const hh = (v: number) => String(v).padStart(2, '0');

  return {
    todayMin,
    todayText: stFmtMin(todayMin),
    todayShort:
      todayMin >= 60 ? `${Math.floor(todayMin / 60)}小时${todayMin % 60}分` : `${todayMin}分钟`,
    deltaMin,
    week,
    pickups: range('pk', 38, 108, 151),
    notifs: range('nt', 130, 380, 153),
    firstPick: `${hh(7 + (H(131, 'fp') % 2))}:${hh(6 + (H(137, 'fp2') % 48))}`,
    lastUse: `${hh(22 + (H(139, 'lu') % 2))}:${hh(8 + (H(149, 'lu2') % 50))}`,
    apps,
    wxChatPct: range('wxp', 46, 82, 157),
    ownerName,
  };
}

/** 屏幕使用时间整页报告（iOS 设置 › 屏幕使用时间 同款口径；settings token 语义类配色） */
function PeekScreenTimeReport({ data }: { data: PeekScreenTimeData }) {
  const maxWeek = Math.max(...data.week.map((w) => w.min), 1);
  const maxApp = Math.max(...data.apps.map((a) => a.min), 1);
  return (
    <div data-testid="peek-screentime" className="mt-2 flex flex-col gap-3.5">
      {/* 今日总览 */}
      <GroupCard>
        <div className="px-4 py-4">
          <p className="text-[13px] font-medium text-muted-foreground">今天</p>
          <p className="mt-1 text-[30px] font-bold leading-tight tabular-nums text-foreground" data-testid="peek-screentime-today">
            {data.todayText}
          </p>
          <p
            className={`mt-1 flex items-center gap-1 text-[12.5px] font-medium ${
              data.deltaMin >= 0 ? 'text-[#FF3B30]' : 'text-[#34C759]'
            }`}
            data-testid="peek-screentime-delta"
          >
            {data.deltaMin >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />}
            较昨日{data.deltaMin >= 0 ? '多' : '少'} {stFmtMin(Math.abs(data.deltaMin))}
          </p>
        </div>
      </GroupCard>

      {/* 本周每日柱状 */}
      <SectionLabel icon={Clock} tone={TONE_BLUE}>本周每日使用</SectionLabel>
      <GroupCard>
        <div className="flex items-end justify-between gap-1.5 px-4 pb-3 pt-4" data-testid="peek-screentime-week">
          {data.week.map((d, i) => (
            <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
              <span className="text-[10px] font-medium tabular-nums text-muted-foreground">{Math.round(d.min / 60)}h</span>
              <span
                className={`w-full max-w-[30px] rounded-[6px] ${d.today ? 'bg-[#007AFF]' : 'bg-[#007AFF]/30'}`}
                style={{ height: `${Math.max(10, Math.round((d.min / maxWeek) * 88))}px` }}
              />
              <span className={`text-[10.5px] ${d.today ? 'font-bold text-[#007AFF]' : 'text-muted-foreground'}`}>
                {d.label.slice(1)}
              </span>
            </div>
          ))}
        </div>
      </GroupCard>

      {/* 最常用的 App */}
      <SectionLabel icon={Smartphone} tone={TONE_PURPLE}>最常用的 App</SectionLabel>
      <GroupCard>
        <div className="divide-y divide-black/[0.05] px-4 dark:divide-white/10">
          {data.apps.map((a) => {
            const Ic = a.icon;
            return (
              <div key={a.name} className="flex items-center gap-3 py-3" data-testid="peek-screentime-app">
                <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[9px]" style={{ background: a.bg }}>
                  <Ic className="h-[19px] w-[19px] text-white" strokeWidth={2.1} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-[15px] font-medium text-foreground">{a.name}</p>
                    <p className="shrink-0 text-[13px] font-semibold tabular-nums text-muted-foreground">{stFmtMin(a.min)}</p>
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

      {/* 拿起与通知 */}
      <SectionLabel icon={Bell} tone={TONE_ORANGE}>拿起与通知</SectionLabel>
      <GroupCard>
        <div className="divide-y divide-black/[0.05] px-4 dark:divide-white/10">
          <PeekDetailRow label="今日拿起" value={`${data.pickups} 次`} />
          <PeekDetailRow label="第一次拿起" value={data.firstPick} />
          <PeekDetailRow label="最后使用" value={data.lastUse} />
          <PeekDetailRow label="收到通知" value={`${data.notifs} 条`} />
        </div>
      </GroupCard>

      {/* 底部小心思行（确定性彩蛋：微信时长里大半都在跟机主聊） */}
      <p className="px-2 pb-1 text-center text-[12px] leading-relaxed text-muted-foreground" data-testid="peek-screentime-flavor">
        {data.wxChatPct}% 的微信时间都在跟{data.ownerName || '机主'}聊天
      </p>
    </div>
  );
}

''' + anchor

s = s.replace(anchor, NEW_COMP)

io.open(P, 'w', encoding='utf-8').write(s)
print('设置页三连完成')
