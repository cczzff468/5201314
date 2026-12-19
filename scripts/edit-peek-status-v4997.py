# -*- coding: utf-8 -*-
# v4.9.97 新增「实时状态」段（status）：类型 + Pack 字段 + 段列表 + 标签 + 归一化五处全链
# v4.9.96 教训（browser 段漏 normalizePeekPartial/sectionsOfPartial 造成恒败）——五处一处不漏
import io

P = 'src/lib/phone-peek.ts'
src = io.open(P, encoding='utf-8').read()
n = 0

def rep(old, new):
    global src, n
    assert src.count(old) == 1, f'anchor fail (x{src.count(old)}): {old[:60]}'
    src = src.replace(old, new, 1)
    n += 1

# ---- 1) 类型定义（插在 PeekBrowser 之前） ----
rep("""/** TA 的浏览器（历史记录 + 收藏：网站与视频混合） */
export interface PeekBrowser {
  history: { sites: PeekBrowserSite[]; videos: PeekBrowserVideo[] };
  favorites: { sites: PeekBrowserSite[]; videos: PeekBrowserVideo[] };
}
""",
"""/** TA 的浏览器（历史记录 + 收藏：网站与视频混合） */
export interface PeekBrowser {
  history: { sites: PeekBrowserSite[]; videos: PeekBrowserVideo[] };
  favorites: { sites: PeekBrowserSite[]; videos: PeekBrowserVideo[] };
}

// ---------------- v4.9.97 新增「实时状态」段（机主令：轨迹/生理/当前事件/手机状态/活动记录五板块） ----------------

/** TA 的一天按时段的事件池（morning=早上/noon=中午/afternoon=下午/evening=晚上/night=深夜；
 *  UI 按当前真实时间取对应时段的那条展示——「TA 现在在做什么」） */
export interface PeekStatusEvent {
  /** 时段标签（morning|noon|afternoon|evening|night） */
  slot: string;
  /** TA 这会儿在做的事（12~25字） */
  what: string;
  /** TA 现在的位置（如 公司工位/教室/通勤地铁上/出租屋） */
  place: string;
  /** 这件事的详情记录（40~90字，贴人设与当天时间线） */
  detail: string;
  /** TA 当下的心声（TA 第一人称口吻，15~40字，可以想到机主） */
  mind: string;
  /** 这件事对TA的影响或带来的心情变化（15~30字） */
  impact: string;
  /** 这会儿TA用手机的频率（如 每10分钟摸一下手机/专心干活没碰手机，10~18字） */
  phone: string;
}

/** TA 的常去地点（轨迹页停留点；至少一处与机主有关） */
export interface PeekStatusSpot {
  /** 地点名（具体，如 望京SOHO/万达影城/外婆家） */
  name: string;
  /** 类型（公司/学校/家/餐厅/健身房/商圈/公园/咖啡馆/约会地） */
  kind: string;
  /** TA 一般什么时候去（如 工作日全天/周末下午/每晚睡前） */
  when: string;
  /** TA 在这儿常干啥（15~30字，跟谁/干什么） */
  note: string;
}

/** TA 的近三天活动记录（day=0今天/1昨天/2前天；活动记录页时间轴） */
export interface PeekStatusActivity {
  /** 天偏移（0/1/2） */
  day: number;
  /** 时间段（如 08:30/午休/21:40/深夜） */
  when: string;
  /** 干了什么（15~40字） */
  what: string;
  /** 在哪 */
  place: string;
}

/** 「实时状态」整段：人味内容走 LLM（事件/梦境/心声/常去点/活动）；
 *  数值类（步数/心率/睡眠结构/HRV/血氧/电量…）由 UI 层按联系人 id+日期本地哈希稳定生成——
 *  零生成失败面（与屏幕使用时间同口径） */
export interface PeekStatus {
  /** 一天五时段事件池 */
  events: PeekStatusEvent[];
  /** TA 今早记下的昨夜梦境（TA 第一人称口吻，35~80字） */
  dream: string;
  /** TA 最近的生活规律总结（25~60字：作息/通勤/周末习惯） */
  routine: string;
  /** 常去地点（4~6个） */
  spots: PeekStatusSpot[];
  /** 近三天活动记录（10~14条） */
  activities: PeekStatusActivity[];
  /** 今日三餐与加餐（LLM 生成贴人设；3~4条） */
  meals: string[];
}
""")

# ---- 2) PeekPack 加 status 字段 ----
rep("""  /** TA 的浏览器历史/收藏（网站与视频；v4.9.83：旧缓存缺省时懒生成，或回落 apps.browser 通用卡） */
  browser: PeekBrowser;
  /** 通用 App 内容（按需懒生成，key = AppId；只存生成过的 App） */
  apps: Record<string, PeekAppCard[]>;
}""",
"""  /** TA 的浏览器历史/收藏（网站与视频；v4.9.83：旧缓存缺省时懒生成，或回落 apps.browser 通用卡） */
  browser: PeekBrowser;
  /** v4.9.97 实时状态（事件池/梦境/常去点/活动记录；旧缓存缺省时懒生成） */
  status: PeekStatus;
  /** 通用 App 内容（按需懒生成，key = AppId；只存生成过的 App） */
  apps: Record<string, PeekAppCard[]>;
}""")

# ---- 3) PEEK_SECTIONS 加 status ----
rep("""  // v4.9.83 新增：浏览器历史/收藏（末位同理，缺了懒生成兜底）
  'browser',
];""",
"""  // v4.9.83 新增：浏览器历史/收藏（末位同理，缺了懒生成兜底）
  'browser',
  // v4.9.97 新增：实时状态（事件池/梦境/常去点/活动记录；缺了懒生成兜底）
  'status',
];""")

# ---- 4) PEEK_SECTION_LABELS 加标签（换一批转圈文案用） ----
rep("""  browser: '浏览器',
  meituan: '美团',""",
"""  browser: '浏览器',
  status: '实时状态',
  meituan: '美团',""")

# ---- 5) normStatus 归一化函数（插在 normBrowser 之后） ----
rep("""/** 通用 App 卡片归一化（最多 6 张，title/text 至少有一样） */""",
"""/** v4.9.97 实时状态段归一化：events 五时段 / dream / routine / spots / activities / meals；
 *  逐字段宽容截断，任何字段缺省都不拖垮整段 */
const STATUS_SLOTS = ['morning', 'noon', 'afternoon', 'evening', 'night'] as const;

function normStatus(v: unknown): PeekStatus {
  const o = obj(v);
  const events = arr<PeekStatusEvent>(o.events, 6, (item) => {
    const e = obj(item);
    const slot = str(e.slot, 12, '').toLowerCase();
    const what = str(e.what, 40, '');
    if (!what) return null;
    return {
      slot: (STATUS_SLOTS as readonly string[]).includes(slot) ? slot : 'afternoon',
      what,
      place: str(e.place, 24, '不知在哪'),
      detail: body(e.detail, 300),
      mind: body(e.mind, 160),
      impact: body(e.impact, 120),
      phone: body(e.phone, 80),
    };
  });
  const spots = arr<PeekStatusSpot>(o.spots, 6, (item) => {
    const s = obj(item);
    const name = str(s.name, 24, '');
    if (!name) return null;
    return {
      name,
      kind: str(s.kind, 12, '常去地'),
      when: str(s.when, 20, ''),
      note: body(s.note, 120),
    };
  });
  const activities = arr<PeekStatusActivity>(o.activities, 14, (item) => {
    const a = obj(item);
    const what = str(a.what, 80, '');
    if (!what) return null;
    const d = typeof a.day === 'number' ? a.day : parseInt(String(a.day ?? '0'), 10);
    return {
      day: Number.isFinite(d) ? Math.min(2, Math.max(0, d)) : 0,
      when: str(a.when, 16, ''),
      what,
      place: str(a.place, 24, ''),
    };
  });
  const meals = Array.isArray(o.meals)
    ? (o.meals as unknown[])
        .map((m) => (typeof m === 'string' ? m : obj(m)?.text ?? ''))
        .map((t) => str(t, 40, ''))
        .filter((t) => t.length > 0)
        .slice(0, 4)
    : [];
  return {
    events,
    dream: body(o.dream, 240),
    routine: body(o.routine, 200),
    spots,
    activities,
    meals,
  };
}

/** 通用 App 卡片归一化（最多 6 张，title/text 至少有一样） */""")

# ---- 6) normalizePeekPartial 加 status ----
rep("""  if (want.has('browser')) out.browser = normBrowser(raw.browser);
  if (want.has('apps')) out.apps = normApps(raw.apps, appTargets);""",
"""  if (want.has('browser')) out.browser = normBrowser(raw.browser);
  if (want.has('status')) out.status = normStatus(raw.status);
  if (want.has('apps')) out.apps = normApps(raw.apps, appTargets);""")

# ---- 7) sectionsOfPartial 加 status ----
rep("""  if (p.browser && (p.browser.history.sites.length + p.browser.history.videos.length + p.browser.favorites.sites.length + p.browser.favorites.videos.length > 0)) out.push('browser');
  if (p.apps && Object.keys(p.apps).length > 0) out.push('apps');""",
"""  if (p.browser && (p.browser.history.sites.length + p.browser.history.videos.length + p.browser.favorites.sites.length + p.browser.favorites.videos.length > 0)) out.push('browser');
  if (p.status && (p.status.events.length > 0 || p.status.activities.length > 0 || p.status.spots.length > 0 || p.status.dream || p.status.routine)) out.push('status');
  if (p.apps && Object.keys(p.apps).length > 0) out.push('apps');""")

# ---- 8) mergePeekPack 加 status ----
rep("""    browser: partial.browser ?? b.browser,
    apps: { ...(b.apps ?? {}), ...(partial.apps ?? {}) },
  };
}""",
"""    browser: partial.browser ?? b.browser,
    status: partial.status ?? b.status,
    apps: { ...(b.apps ?? {}), ...(partial.apps ?? {}) },
  };
}""")

# ---- 9) emptyPeekPack 加 status ----
rep("""    browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } },
    apps: {},
  };
}""",
"""    browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } },
    status: { events: [], dream: '', routine: '', spots: [], activities: [], meals: [] },
    apps: {},
  };
}""")

# ---- 10) normalizePeekPack 加 status ----
rep("""      browser: o.browser ? normBrowser(o.browser) : undefined,
      apps: o.apps ? normApps(o.apps) : undefined,""",
"""      browser: o.browser ? normBrowser(o.browser) : undefined,
      status: o.status ? normStatus(o.status) : undefined,
      apps: o.apps ? normApps(o.apps) : undefined,""")

io.open(P, 'w', encoding='utf-8').write(src)
print(f'OK: phone-peek.ts status section wired ({n} anchors)')
