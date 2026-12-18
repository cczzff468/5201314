# -*- coding: utf-8 -*-
"""v4.9.93 五游戏专属界面替换（机主令「五游戏再美化一下，点击要单独的界面」）。
替换 pages.tsx 中 v4.9.92 的「五游戏战绩页」区块（GAME_RECORD_HERO + PeekGameRecordPage），
换成每个游戏本体样式的全屏专属界面：主题渐变底 + 游戏场景主视觉 + 战绩数据条 + 战绩卡。
副题沿用 v4.9.92 文案口径（e2e-v4992 的副题断言不回归）。
"""
import io

P = '/home/z/my-project/src/components/apps/phone-peek/pages.tsx'
s = io.open(P, encoding='utf-8').read()

START = "// ---------------- 五游戏战绩页（v4.9.92 机主令「查手机APP里面的跳一跳/斗地主/五子棋/"
END = "// ---------------- 设置页（v4.9.81 机主令「查手机设置APP再美化一下，跟iOS一样」："

i = s.find(START)
j = s.find(END)
assert i > 0 and j > i, (i, j)

NEW_BLOCK = r'''// ---------------- 五游戏专属界面（v4.9.93 机主令「查手机里面的五游戏再美化一下，
//     点击要单独的界面」：五个游戏不再开「通用战绩内容页」，各开一副游戏本体样式的
//     全屏专属界面——游戏主题渐变底 + 游戏场景主视觉（跳一跳平台棋子起跳 / 斗地主地主徽
//     扑克扇 / 五子棋连五金环棋盘 / 你画我猜手绘涂鸦纸 / 谁是卧底夜幕金面具）+ 战绩数据条
//     （按联系人哈希稳定）+ TA 的战绩卡（沿用 v4.9.92 主题色卡与详情抽屉；懒生成/换一批/
//     busy 骨架/空态逻辑原样保留；副题沿用 v4.9.92 文案口径） ----------------

/* ---------- 五个游戏的本体场景（纯展示主视觉；各 168px 圆角横幅） ---------- */

/** 跳一跳：三个错落平台 + 立在中台的棋子 + 起跳虚线弧 + 得分浮标 */
function JumpJumpScene() {
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <svg viewBox="0 0 320 168" className="h-full w-full">
        <ellipse cx="52" cy="34" rx="34" ry="12" fill="#ffffff" opacity="0.75" />
        <ellipse cx="268" cy="22" rx="26" ry="9" fill="#ffffff" opacity="0.6" />
        <ellipse cx="196" cy="46" rx="20" ry="7" fill="#ffffff" opacity="0.5" />
        <rect x="18" y="128" width="72" height="20" rx="7" fill="#2f6bdf" />
        <rect x="18" y="128" width="72" height="6" rx="3" fill="#4c8cf0" />
        <rect x="126" y="100" width="64" height="18" rx="6" fill="#245ecb" />
        <rect x="126" y="100" width="64" height="5" rx="2.5" fill="#3f7ce6" />
        <rect x="230" y="70" width="60" height="17" rx="6" fill="#1b4fb8" />
        <rect x="230" y="70" width="60" height="5" rx="2.5" fill="#3169d6" />
        <ellipse cx="158" cy="99" rx="11" ry="4.5" fill="#101c3a" opacity="0.22" />
        <path d="M150 96 C150 84 152 78 158 78 C164 78 166 84 166 96 Z" fill="#f2f6ff" stroke="#9db6e4" strokeWidth="1.5" />
        <circle cx="158" cy="76" r="6.5" fill="#f2f6ff" stroke="#9db6e4" strokeWidth="1.5" />
        <path d="M169 70 C198 32 240 38 256 60" stroke="#ffffff" strokeWidth="2" strokeDasharray="4 6" fill="none" opacity="0.9" strokeLinecap="round" />
        <rect x="198" y="12" rx="11" width="52" height="22" fill="#ffffff" opacity="0.92" />
        <text x="224" y="28" textAnchor="middle" fontSize="13" fontWeight="700" fill="#2f6bdf">+2</text>
      </svg>
    </div>
  );
}

/** 斗地主：三张扑克扇 + 金色「地主」徽 + 欢乐豆浮签 */
function DdzScene() {
  const card = (rot: number, suit: string, rank: string, red: boolean) => (
    <span
      className="absolute left-1/2 top-[32px] flex h-[104px] w-[72px] -translate-x-1/2 flex-col items-center justify-center rounded-[10px] bg-[#f8faf4] shadow-[0_10px_22px_rgba(0,0,0,0.35)] ring-1 ring-black/10"
      style={{ transform: `translateX(-50%) rotate(${rot}deg)` }}
    >
      <span className="text-[30px] font-black leading-none" style={{ color: red ? '#d92b2b' : '#22262b' }}>{suit}</span>
      <span className="mt-1 text-[15px] font-bold" style={{ color: red ? '#d92b2b' : '#22262b' }}>{rank}</span>
    </span>
  );
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <span className="absolute left-1/2 top-[12px] z-10 -translate-x-1/2 rounded-full bg-gradient-to-b from-[#ffd76b] to-[#e8a821] px-3 py-1 text-[12px] font-black text-[#5b3a12] shadow-[0_3px_10px_rgba(0,0,0,0.3)]">
        地主
      </span>
      {card(-14, '♥', 'A', true)}
      {card(0, '♠', 'K', false)}
      {card(14, '♦', 'Q', true)}
      <span className="absolute bottom-[14px] left-1/2 -translate-x-1/2 rounded-full bg-black/35 px-3.5 py-1 text-[12px] font-bold tabular-nums text-[#ffd76b] backdrop-blur-sm">
        欢乐豆 +5200
      </span>
    </div>
  );
}

/** 五子棋：木纹棋盘 + 黑方连五一排（金环高亮）+ 散落的白子 */
function GomokuScene() {
  const stones: { x: number; y: number; black: boolean; win?: boolean }[] = [
    { x: 2, y: 5, black: true, win: true },
    { x: 3, y: 5, black: true, win: true },
    { x: 4, y: 5, black: true, win: true },
    { x: 5, y: 5, black: true, win: true },
    { x: 6, y: 5, black: true, win: true },
    { x: 4, y: 2, black: false },
    { x: 6, y: 3, black: false },
    { x: 3, y: 7, black: false },
    { x: 7, y: 5, black: false },
    { x: 2, y: 1, black: false },
  ];
  const gx = (x: number) => 86 + x * 18;
  const gy = (y: number) => 32 + y * 13;
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <svg viewBox="0 0 320 168" className="h-full w-full">
        <rect x="70" y="16" width="180" height="136" rx="10" fill="#e9c68c" stroke="#c9a15e" strokeWidth="3" />
        <rect x="76" y="22" width="168" height="124" rx="6" fill="#eed7a4" />
        {Array.from({ length: 9 }, (_, i) => (
          <g key={i}>
            <line x1={gx(i)} y1={gy(0)} x2={gx(i)} y2={gy(8)} stroke="#a97f3d" strokeWidth="1" opacity="0.7" />
            <line x1={gx(0)} y1={gy(i)} x2={gx(8)} y2={gy(i)} stroke="#a97f3d" strokeWidth="1" opacity="0.7" />
          </g>
        ))}
        <circle cx={gx(4)} cy={gy(4)} r="3" fill="#a97f3d" opacity="0.85" />
        {stones.map((st, i) => (
          <g key={i}>
            {st.win ? <circle cx={gx(st.x)} cy={gy(st.y)} r="10" fill="none" stroke="#e8a821" strokeWidth="2.5" /> : null}
            <circle cx={gx(st.x)} cy={gy(st.y)} r="7.5" fill={st.black ? '#23262b' : '#ffffff'} stroke={st.black ? '#000000' : '#c9c9ce'} strokeWidth="1" />
            <circle cx={gx(st.x) - 2.5} cy={gy(st.y) - 2.5} r="2" fill="#ffffff" opacity={st.black ? 0.35 : 0.9} />
          </g>
        ))}
      </svg>
      <span className="absolute bottom-[10px] right-[14px] rounded-full bg-[#5b3a12]/12 px-2.5 py-1 text-[10.5px] font-bold text-[#5b3a12]">
        黑棋连五 · 胜
      </span>
    </div>
  );
}

/** 你画我猜：画纸卡（格纹 + 手绘太阳/小房/山丘/笑脸）+ 胶带贴角 + 调色盘圆点 */
function DrawGuessScene() {
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <span className="absolute left-[26px] top-[6px] z-10 h-[16px] w-[54px] -rotate-6 rounded-[2px] bg-[#ffe9a8]/90 shadow-sm" />
      <span className="absolute right-[26px] top-[6px] z-10 h-[16px] w-[54px] rotate-3 rounded-[2px] bg-[#ffe9a8]/90 shadow-sm" />
      <div className="absolute inset-x-[24px] top-[14px] bottom-[26px] -rotate-1 overflow-hidden rounded-[6px] bg-[#fffdf6] shadow-[0_10px_24px_rgba(120,70,20,0.18)] ring-1 ring-black/5">
        <svg viewBox="0 0 272 118" className="h-full w-full">
          {Array.from({ length: 9 }, (_, i) => (
            <line key={'v' + i} x1={30 * (i + 1)} y1="0" x2={30 * (i + 1)} y2="118" stroke="#dce8f5" strokeWidth="1" />
          ))}
          {Array.from({ length: 4 }, (_, i) => (
            <line key={'h' + i} x1="0" y1={29 * (i + 1)} x2="272" y2={29 * (i + 1)} stroke="#dce8f5" strokeWidth="1" />
          ))}
          <circle cx="42" cy="30" r="12" fill="none" stroke="#f5a623" strokeWidth="2.5" strokeLinejoin="round" />
          {Array.from({ length: 8 }, (_, i) => {
            const a = (i * Math.PI) / 4;
            return (
              <line
                key={'ray' + i}
                x1={42 + Math.cos(a) * 16}
                y1={30 + Math.sin(a) * 16}
                x2={42 + Math.cos(a) * 22}
                y2={30 + Math.sin(a) * 22}
                stroke="#f5a623"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            );
          })}
          <path d="M96 76 L96 48 L124 30 L152 48 L152 76 Z" fill="none" stroke="#e8617c" strokeWidth="2.5" strokeLinejoin="round" />
          <rect x="112" y="56" width="24" height="20" fill="none" stroke="#e8617c" strokeWidth="2.5" />
          <path d="M180 84 C190 66 208 62 222 70 C232 76 240 82 246 84" fill="none" stroke="#34C759" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="214" cy="38" r="14" fill="none" stroke="#5856D6" strokeWidth="2.5" />
          <circle cx="209" cy="35" r="1.8" fill="#5856D6" />
          <circle cx="219" cy="35" r="1.8" fill="#5856D6" />
          <path d="M207 43 C210 47 218 47 221 43" fill="none" stroke="#5856D6" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      </div>
      <span className="absolute bottom-[4px] left-1/2 flex -translate-x-1/2 items-center gap-2">
        {['#e8617c', '#f5a623', '#34C759', '#5856D6', '#22262b'].map((c) => (
          <span key={c} className="h-[9px] w-[9px] rounded-full ring-1 ring-black/10" style={{ background: c }} />
        ))}
      </span>
    </div>
  );
}

/** 谁是卧底：夜幕 + 月亮柔光 + 错落问号 + 居中金面具 */
function UndercoverScene() {
  return (
    <div className="relative h-[168px] w-full select-none overflow-hidden rounded-[22px]" aria-hidden="true">
      <span className="absolute right-[34px] top-[16px] h-[44px] w-[44px] rounded-full bg-[#fff6d8] opacity-90 blur-[1px] shadow-[0_0_34px_rgba(255,240,200,0.5)]" />
      <span className="absolute left-[30px] top-[24px] rotate-[-12deg] text-[26px] font-black text-white/25">?</span>
      <span className="absolute left-[76px] bottom-[22px] rotate-[10deg] text-[18px] font-black text-white/20">?</span>
      <span className="absolute right-[92px] top-[52px] rotate-[14deg] text-[14px] font-black text-white/15">?</span>
      <span className="absolute right-[54px] bottom-[30px] rotate-[-8deg] text-[22px] font-black text-white/20">?</span>
      <span className="absolute left-1/2 top-1/2 grid h-[84px] w-[84px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-gradient-to-br from-[#ffd76b]/25 to-[#e8a821]/10 ring-2 ring-[#ffd76b]/50 shadow-[0_0_44px_rgba(255,215,107,0.35)]">
        <VenetianMask className="h-[42px] w-[42px] text-[#ffd76b]" strokeWidth={1.6} />
      </span>
    </div>
  );
}

/** 游戏专属界面配置：bg 页面底渐变 / dark 整体深色字 / chrome 强调文字色 / accent 数据强调色 /
 *  sub 副题（沿用 v4.9.92 文案口径）/ stats 战绩数据条（按联系人+游戏哈希稳定取值） */
const GAME_SCENE: Record<
  string,
  {
    bg: string;
    dark: boolean;
    accent: string;
    sub: string;
    scene: ReactNode;
    stats: (H: (salt: number, lo: number, hi: number) => number) => { label: string; value: string }[];
  }
> = {
  jumpjump: {
    bg: 'linear-gradient(180deg,#cfe7ff 0%,#e9f4ff 34%,#f3f7fb 100%)',
    dark: false,
    accent: '#2f6bdf',
    sub: '和机主比谁跳得远 · TA 的手感都在这',
    scene: <JumpJumpScene />,
    stats: (H) => [
      { label: '最高分', value: `${H(11, 180, 620)}` },
      { label: '本周对局', value: `${H(13, 6, 48)} 局` },
      { label: '最远一跳', value: `${H(17, 2, 5)}.${H(19, 1, 9)} 格` },
    ],
  },
  ddz: {
    bg: 'linear-gradient(180deg,#0e3a2b 0%,#146a4a 46%,#1b7a56 100%)',
    dark: true,
    accent: '#ffd76b',
    sub: '炸弹与春天齐飞的牌桌 · TA 的输赢账本',
    scene: <DdzScene />,
    stats: (H) => [
      { label: '本周胜率', value: `${H(11, 42, 74)}%` },
      { label: '欢乐豆', value: `${H(13, 20, 96) * 500}` },
      { label: '炸弹次数', value: `${H(17, 9, 120)} 次` },
    ],
  },
  gomoku: {
    bg: 'linear-gradient(180deg,#f7e3bc 0%,#eed39a 50%,#e3bf7d 100%)',
    dark: false,
    accent: '#a5761f',
    sub: '执黑执白都是 TA · 连五的高光时刻',
    scene: <GomokuScene />,
    stats: (H) => [
      { label: '当前连胜', value: `${H(11, 2, 9)} 把` },
      { label: '执黑胜率', value: `${H(13, 45, 74)}%` },
      { label: '总对局', value: `${H(17, 60, 220)} 局` },
    ],
  },
  drawguess: {
    bg: 'linear-gradient(180deg,#fff6df 0%,#ffe9c2 50%,#ffd9a1 100%)',
    dark: false,
    accent: '#e8890c',
    sub: '灵魂画作收藏夹 · 机主猜没猜中都在这',
    scene: <DrawGuessScene />,
    stats: (H) => [
      { label: '猜中率', value: `${H(11, 50, 85)}%` },
      { label: '最快猜中', value: `${H(13, 2, 7)} 秒` },
      { label: '灵魂画作', value: `${H(17, 20, 90)} 幅` },
    ],
  },
  undercover: {
    bg: 'linear-gradient(180deg,#1d2340 0%,#2d1f4e 55%,#191536 100%)',
    dark: true,
    accent: '#ffd23f',
    sub: 'TA 的隐藏身份档案 · 谁是卧底一翻便知',
    scene: <UndercoverScene />,
    stats: (H) => [
      { label: '当卧底', value: `${H(11, 6, 19)} 次` },
      { label: '藏到决赛', value: `${H(13, 2, 9)} 次` },
      { label: '猜词王', value: `${H(17, 3, 15)} 次` },
    ],
  },
};

export function PeekGameRecordPage({
  ctx, appId, title,
}: { ctx: PeekPageCtx; appId: string; title: string }) {
  const cards = ctx.pack.apps?.[appId] ?? [];
  const attempted = useRef(false);
  const busy = ctx.busyApp === appId;
  const bootOk = ctx.pack.createdAt > 0;
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  useEffect(() => {
    if (cards.length > 0 || busy || attempted.current || !bootOk) return;
    attempted.current = true;
    ctx.onRefreshApp(appId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, cards.length, busy, bootOk]);

  const conf = GAME_SCENE[appId];
  const stats = useMemo(() => {
    const H = (salt: number, lo: number, hi: number) =>
      lo + (hashOf(`${appId}:${ctx.contact.id}`, salt) % (hi - lo + 1));
    return conf?.stats(H) ?? [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, ctx.contact.id]);

  const inkCls = conf?.dark ? 'text-white' : 'text-[#22262b]';
  const subCls = conf?.dark ? 'text-white/70' : 'text-[#5b6167]';
  const chipCls = conf?.dark
    ? 'bg-white/15 text-white ring-1 ring-white/15'
    : 'bg-black/[0.06] text-[#22262b] ring-1 ring-black/[0.05]';

  return (
    <div
      data-testid="peek-game-page"
      className="relative flex h-full w-full flex-col overflow-hidden"
      style={{ background: conf?.bg ?? 'linear-gradient(180deg,#f2f4f7 0%,#e6e9ee 100%)' }}
    >
      {/* 顶栏：返回 + 游戏名 + 换一批（游戏主题色 chrome） */}
      <div className="relative z-20 flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
        <button
          type="button"
          onClick={ctx.onBack}
          aria-label="返回主屏幕"
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${chipCls}`}
        >
          <ChevronLeft className={`h-5 w-5 ${inkCls}`} strokeWidth={2.4} />
        </button>
        <div className={`min-w-0 flex-1 truncate text-center text-[16px] font-bold ${inkCls}`}>{title}</div>
        <button
          type="button"
          aria-label={`换一批${title}`}
          disabled={busy}
          onClick={() => ctx.onRefreshApp(appId)}
          className={`flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-semibold transition active:scale-95 disabled:opacity-50 ${chipCls}`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
          换一批
        </button>
      </div>

      <div className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-8 pt-2">
        <div className="mx-auto w-full max-w-[520px]">
          {/* 游戏本体场景（「点击要单独的界面」主视觉：每游戏各不相同） */}
          {conf && (
            <div data-testid="peek-game-scene" className="relative">
              {conf.scene}
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[22px] ring-1 ring-inset ring-black/[0.08]" />
            </div>
          )}

          {/* 标题块：TA 的XX + 副题 + 条数徽（口径沿 v4.9.92） */}
          <div className="mt-4 flex items-end justify-between gap-2">
            <div className="min-w-0">
              <h2 className={`truncate text-[19px] font-black leading-tight ${inkCls}`}>TA 的{title}</h2>
              <p className={`mt-1 truncate text-[12px] ${subCls}`}>{conf?.sub ?? 'TA 的游戏痕迹'}</p>
            </div>
            <span
              data-testid="peek-game-count"
              className={`shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-bold tabular-nums ${chipCls}`}
            >
              {cards.length} 条
            </span>
          </div>

          {/* 战绩数据条（按联系人哈希稳定——刷新不乱跳） */}
          {stats.length > 0 && (
            <div data-testid="peek-game-stats" className="mt-3 grid grid-cols-3 gap-2">
              {stats.map((st) => (
                <div
                  key={st.label}
                  className={`rounded-[16px] px-2 py-2.5 text-center ${conf?.dark ? 'bg-white/12 ring-1 ring-white/15' : 'bg-white/75 ring-1 ring-black/[0.05] dark:bg-white/10'}`}
                >
                  <p className="truncate text-[16px] font-black leading-none tabular-nums" style={{ color: conf?.accent }}>
                    {st.value}
                  </p>
                  <p className={`mt-1 truncate text-[10.5px] ${subCls}`}>{st.label}</p>
                </div>
              ))}
            </div>
          )}

          {/* TA 的战绩卡（沿用 v4.9.92 主题色左边条 + 圆饰 + tag 染色） */}
          {cards.length === 0 ? (
            busy ? (
              <div className="mt-4 flex flex-col gap-2.5" aria-label="正在生成内容">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className={`rounded-[22px] p-4 ${conf?.dark ? 'bg-white/10' : 'bg-white/70 dark:bg-white/10'}`}>
                    <div className="flex items-center justify-between">
                      <span className={`h-3.5 w-2/5 animate-pulse rounded-full ${conf?.dark ? 'bg-white/20' : 'bg-black/10 dark:bg-white/15'}`} />
                      <span className={`h-3 w-10 animate-pulse rounded-full ${conf?.dark ? 'bg-white/20' : 'bg-black/10 dark:bg-white/15'}`} />
                    </div>
                    <span className={`mt-2.5 block h-3 w-full animate-pulse rounded-full ${conf?.dark ? 'bg-white/15' : 'bg-black/[0.07] dark:bg-white/10'}`} />
                    <span className={`mt-1.5 block h-3 w-3/5 animate-pulse rounded-full ${conf?.dark ? 'bg-white/15' : 'bg-black/[0.07] dark:bg-white/10'}`} />
                  </div>
                ))}
                <p className={`mt-1 flex items-center justify-center gap-1.5 text-[12px] ${subCls}`}>
                  <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                  正在翻 TA 的{title}…
                </p>
              </div>
            ) : (
              <div
                className={`mt-4 rounded-[22px] px-6 py-8 text-center text-[13px] ${conf?.dark ? 'bg-white/10 text-white/80 ring-1 ring-white/15' : 'bg-white/70 text-[#5b6167] ring-1 ring-black/[0.05] dark:bg-white/10 dark:text-[#a8adb2]'}`}
              >
                {bootOk ? '还没翻到 TA 的战绩（上次生成可能失败了）' : 'TA 的手机内容还没有生成成功'}
                <div className="mt-1 text-[11px]">点右上角「换一批」重新生成</div>
              </div>
            )
          ) : (
            <div className="mt-4 flex flex-col gap-2.5">
              {cards.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`查看 ${c.title}`}
                  onClick={() => setOpenIdx(i)}
                  className="relative overflow-hidden rounded-[22px] p-4 pl-5 text-left transition active:scale-[0.98] bg-white shadow-[0_6px_20px_rgba(24,36,54,0.12)] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:ring-white/[0.09]"
                >
                  <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[4px]" style={{ background: conf?.accent ?? '#8a97a3' }} />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-6 -top-8 h-16 w-16 rounded-full"
                    style={{ background: (conf?.accent ?? '#8a97a3') + '14' }}
                  />
                  <div className="relative flex items-baseline justify-between gap-2">
                    <h3 className={`min-w-0 flex-1 truncate text-[14px] font-semibold ${INK}`}>{c.title}</h3>
                    {c.when ? (
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] ${conf?.dark ? 'bg-black/25 text-white/75' : 'bg-black/[0.04] text-[#9aa0a6] dark:bg-white/10'}`}>
                        {c.when}
                      </span>
                    ) : null}
                  </div>
                  <p className="relative mt-1.5 line-clamp-3 break-words text-[13.5px] leading-relaxed text-[#5b6167] dark:text-[#a8adb2]">{c.text}</p>
                  {c.tag ? (
                    <span
                      className="relative mt-2 inline-block rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                      style={{ background: (conf?.accent ?? '#7b828a') + '1a', color: conf?.accent ?? '#7b828a' }}
                    >
                      {c.tag}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          )}

          {/* 详情抽屉（点战绩卡看全文） */}
          <SheetShell open={openIdx !== null} onClose={() => setOpenIdx(null)} ariaLabel={`${title}详情`}>
            <div className="mx-2 pb-[calc(14px+env(safe-area-inset-bottom))]">
              <div className="max-h-[70vh] overflow-y-auto rounded-[16px] bg-white px-4 py-4 shadow-[0_10px_36px_rgba(17,24,39,0.14)] dark:bg-[#2a2a2c]">
                {openIdx !== null && cards[openIdx] && (
                  <>
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="text-[18px] font-semibold text-foreground">{cards[openIdx].title}</h3>
                      <span className="shrink-0 text-[12px] text-muted-foreground">{cards[openIdx].when || '最近'}</span>
                    </div>
                    {cards[openIdx].tag ? (
                      <span
                        className="mt-2 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                        style={{ background: (conf?.accent ?? '#7b828a') + '1a', color: conf?.accent ?? '#7b828a' }}
                      >
                        {cards[openIdx].tag}
                      </span>
                    ) : null}
                    <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">
                      {cards[openIdx].text}
                    </p>
                    <button
                      type="button"
                      onClick={() => setOpenIdx(null)}
                      className="mt-4 w-full rounded-[14px] bg-white py-2.5 text-[16px] font-medium text-[#c98d4a] ring-1 ring-black/[0.04] transition active:bg-black/[0.02] dark:bg-[#2a2a2c] dark:ring-white/[0.08] dark:active:bg-white/[0.05]"
                    >
                      完成
                    </button>
                  </>
                )}
              </div>
            </div>
          </SheetShell>
        </div>
      </div>
    </div>
  );
}

'''

# 块尾原本有两个空行再接 END 标记；替换后保持两个空行
s = s[:i] + NEW_BLOCK + '\n' + s[j:]

# import 清理：删掉不再使用的 TrendingUp / Spade / Palette，新增 Hourglass / Gamepad2
old_imp = "  Clock, Delete, Droplets, FileText, Folder, Grid3X3, Heart, Image as ImageIcon, Images, Info, Landmark, Lock,"
new_imp = "  Clock, Delete, Droplets, FileText, Folder, Gamepad2, Grid3X3, Heart, Hourglass, Image as ImageIcon, Images, Info, Landmark, Lock,"
assert s.count(old_imp) == 1
s = s.replace(old_imp, new_imp)

old_imp2 = "  Palette, Plane, Play, Plus, RefreshCw, ScanLine, Search, SendHorizontal, Share2, ShieldCheck, Signal, SlidersHorizontal, Smile,"
new_imp2 = "  Plane, Play, Plus, RefreshCw, ScanLine, Search, SendHorizontal, Share2, ShieldCheck, Signal, SlidersHorizontal, Smile,"
assert s.count(old_imp2) == 1
s = s.replace(old_imp2, new_imp2)

old_imp3 = "  Sparkles, Smartphone, Spade, Square, Star, Sun, Thermometer, Timer, Trash2, TrendingUp, User, UserPlus, UserRound, Users, VenetianMask, Video,"
new_imp3 = "  Sparkles, Smartphone, Square, Star, Sun, Thermometer, Timer, Trash2, User, UserPlus, UserRound, Users, VenetianMask, Video,"
assert s.count(old_imp3) == 1
s = s.replace(old_imp3, new_imp3)

io.open(P, 'w', encoding='utf-8').write(s)
print('五游戏专属界面替换完成，新块长', len(NEW_BLOCK))
