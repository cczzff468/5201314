'use client';

/**
 * 【解锁互动·问答解锁 / 步数任务】（v2.7 第四解锁通道数据层）。
 *
 * 吃醋锁 / AI 冻结原本只有三条解锁路：去哄哄 TA（onCoax）/ 强制解锁（onForce）/
 * 倒计时到点——本模块给 JealousyLockOverlay 提供「回答 TA 的问题解锁」的出题与判卷：
 *
 * - buildUnlockChallenge：按优先级尝试三类题（全部拿不到 → null，按钮置灰）：
 *   ① days      「我们在一起多少天了」——关系起点 = ContactRecord 的日期字段
 *               （createdAt，联系人表唯一日期字段，无 anniversary）> 记忆库最早碎片
 *               事件时间（eventTime ?? sourceTime ?? createdAt），两者都没有 → 跳过；
 *               answer.type='number' + tolerance=1（差一天也算对）；
 *   ② preference「你跟我说过你最喜欢的X」——GET /api/preferences（savePreference 工具
 *               提取的机主口味/生活习惯，Prisma preference 表）抽一条，answer=content
 *               文本 + 别名模糊命中；接口失败/超时 → 跳过；
 *   ③ memory    「上次我为什么锁你」——读该联系人 sourceTag='jealousy-lock' 的记忆
 *               碎片（最近 30 天），从碎片原文里认出锁的是哪个 App（本地中文名映射，
 *               不 import jealousy-lock 防依赖环），answer=App 名 + 别名模糊命中。
 *
 * - checkUnlockAnswer：number 型 parseInt（±tolerance）；text 型归一化（去空格/标点/
 *   toLowerCase）后 equals / aliases / 长短句包含兜底（口算题别把人卡死在标点上）。
 *
 * - buildStepChallenge / checkStepChallenge：真机步数任务（getStepCount 起点计数）——
 *   网页端 nativeGetStepCount 恒 not-native → build 返回 null（不可用不出题）。
 *
 * 存储：localStorage `unlock-quiz-v1` 只存「最近出题指纹」（同锁不重复出同题：
 * 缓存 key=contactId+app，30 分钟新鲜度内命中上一题就换下一优先级的题）。
 *
 * 依赖方向（无环）：本模块不 import 任何 ios 运行时库——contacts-store / memory /
 * native-perception 全部按需动态 import（防依赖环 + 出题才加载）。
 * SSR / 异常一律静默降级（null / 'wrong' / 'unknown'），绝不抛错影响解锁主流程。
 */

import type { ContactRecord } from '@/lib/contacts';

// ---------------- 类型 ----------------

/** 问答解锁的一道题（TA 出题、机主作答；answer 判卷口径内嵌） */
export interface UnlockChallenge {
  id: string;
  /** 题面（第一人称 AI 口吻，如「我们在一起多少天了？老实答」） */
  question: string;
  kind: 'days' | 'preference' | 'memory';
  /** 不至于太送分的提示 */
  hint: string;
  contactId: string;
  app: 'wx' | 'qq' | 'sms';
  createdAt: number;
  answer: { type: 'number' | 'text'; value: number | string; aliases?: string[]; tolerance?: number };
}

/** 真机步数任务（网页端不可用；target 为「再走 N 步」的增量口径） */
export interface StepChallenge {
  contactId: string;
  /** 发起任务时的今日步数起点 */
  baseSteps: number;
  /** 再走多少步达标（增量；checkStepChallenge 差值口径） */
  target: number;
  startedAt: number;
}

/** 步数任务目标（再走 100 步放行：手机不离手的量级，一两分钟溜达即可完成） */
const STEP_TARGET = 100;
/** 步数达标容差：差值 ≥ target-10 即算完成（计步器本身有误差，别卡在 99 步） */
const STEP_TOLERANCE = 10;

// ---------------- 出题缓存（同锁不重复出同题） ----------------

/** localStorage 键：{ [contactId:app]: { id, at } }——最近一次出题指纹 */
const QUIZ_CACHE_KEY = 'unlock-quiz-v1';
/** 指纹新鲜度：30 分钟（覆盖一轮 15~30 分钟的典型锁定时长；过期后同题可再出） */
const QUIZ_CACHE_FRESH_MS = 30 * 60_000;

/** 内存镜像（undefined=未读；null=已读且空） */
let quizCache: Record<string, { id: string; at: number }> | null = null;

function loadQuizCache(): Record<string, { id: string; at: number }> {
  if (quizCache) return quizCache;
  if (typeof window === 'undefined') return (quizCache = {});
  try {
    const raw = window.localStorage.getItem(QUIZ_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    quizCache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, { id: string; at: number }>) : {};
  } catch {
    quizCache = {};
  }
  return quizCache;
}

function saveQuizCache(cache: Record<string, { id: string; at: number }>): void {
  quizCache = cache;
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(QUIZ_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* 隐私模式写失败静默（仅本会话生效） */
  }
}

// ---------------- 题型①：days（在一起天数） ----------------

/** days 题面模板（随机人话；答案都是同一个天数，语气换着来） */
const DAYS_TEMPLATES = [
  '考你一下：我们在一起多少天了？答对就放你出来',
  '不许查记录——我们认识多少天了？老实答',
  '证明你心里有数：从我们认识那天到今天，一共几天？',
];

/** 碎片时间字段取值口径：eventTime（内容所指时间）> sourceTime > createdAt */
function fragTime(f: { eventTime?: number; sourceTime: number; createdAt: number }): number {
  const t = f.eventTime ?? f.sourceTime ?? f.createdAt;
  return typeof t === 'number' && Number.isFinite(t) ? t : 0;
}

/**
 * days 题：关系起点优先级 = ContactRecord.createdAt（联系人创建日期，无 anniversary 字段）
 * > 记忆库最早碎片时间 > null（跳过）。天数 <1 或 >100 年（脏数据）不出题。
 */
async function buildDaysChallenge(contactId: string, app: 'wx' | 'qq' | 'sms'): Promise<UnlockChallenge | null> {
  try {
    let start: number | null = null;
    let startFrom: 'contact' | 'memory' | null = null;
    // ① 联系人日期字段（createdAt；序列化为 ISO 字符串）
    try {
      const { listContacts } = await import('./contacts-store');
      const all = await listContacts();
      const c: ContactRecord | undefined = all.find((x) => x.id === contactId);
      const t = c?.createdAt ? Date.parse(c.createdAt) : NaN;
      if (Number.isFinite(t)) {
        start = t;
        startFrom = 'contact';
      }
    } catch {
      /* 联系人读不到 → 走记忆库兜底 */
    }
    // ② 记忆库最早碎片时间（关系起点兜底：最早的记忆 ≈ 认识的起点）
    if (start === null) {
      try {
        const { listFragments, setMemScopeForApp } = await import('@/lib/memory');
        setMemScopeForApp(app); // 与写入侧（memAddEventFragment）同一作用域口径
        const frags = listFragments(contactId);
        let earliest = Infinity;
        for (const f of frags) {
          const t = fragTime(f);
          if (t > 0 && t < earliest) earliest = t;
        }
        if (earliest !== Infinity) {
          start = earliest;
          startFrom = 'memory';
        }
      } catch {
        /* 记忆库读不到 → 跳过 days 题型 */
      }
    }
    if (start === null || startFrom === null) return null;
    const days = Math.floor((Date.now() - start) / 86_400_000);
    if (days < 1 || days > 36_500) return null; // 当天认识/脏数据：天数无意义
    const question = DAYS_TEMPLATES[Math.floor(Math.random() * DAYS_TEMPLATES.length)];
    return {
      id: `days-${contactId}`,
      question,
      kind: 'days',
      hint: startFrom === 'contact' ? '按自然日算，差一天也算你对' : '从我们最早的记忆那天算起，差一天也算你对',
      contactId,
      app,
      createdAt: Date.now(),
      answer: { type: 'number', value: days, tolerance: 1 },
    };
  } catch {
    return null;
  }
}

// ---------------- 题型②：preference（机主偏好回考） ----------------

/** 偏好域中文标签（/api/preferences 的 domain → 题面用词） */
const PREF_DOMAIN_LABEL: Record<string, string> = {
  food: '食物',
  drink: '饮品',
  life: '生活习惯',
  other: '东西',
};

/**
 * preference 题：GET /api/preferences 抽一条。
 * 注意：偏好库存的是【机主自己】说过的话（savePreference 工具从聊天里提取），
 * 所以题面是 TA 考机主「记不记得自己亲口告诉过我的偏好」——吃醋语境下正好是
 * 「我说过替你记着，你呢？」；answer = content 原文，别名按分隔符拆分宽松命中。
 */
async function buildPreferenceChallenge(contactId: string, app: 'wx' | 'qq' | 'sms'): Promise<UnlockChallenge | null> {
  try {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
    // 4.5s 超时兜底：出题在解锁弹窗里进行，接口卡死不能卡住按钮
    const res = await Promise.race([
      fetch('/api/preferences', { cache: 'no-store' }).catch(() => null),
      new Promise<Response | null>((resolve) => setTimeout(() => resolve(null), 4500)),
    ]);
    if (!res || !res.ok) return null;
    const data = (await res.json().catch(() => null)) as { preferences?: { id: string; domain: string; content: string }[] } | null;
    const rows = (data?.preferences ?? []).filter((r) => r && typeof r.id === 'string' && typeof r.content === 'string' && r.content.trim());
    if (!rows.length) return null;
    const row = rows[Math.floor(Math.random() * rows.length)];
    const content = row.content.trim().slice(0, 60);
    const domainLabel = PREF_DOMAIN_LABEL[row.domain] ?? '东西';
    // 别名：长偏好按「、/，/和/与」拆关键词（「热饮要热的、蛋要现做的」单答半句也算对）
    const aliases = content
      .split(/[、,，/；;和与跟]/)
      .map((s) => s.trim())
      .filter((s) => s && s !== content)
      .slice(0, 4);
    return {
      id: `pref-${row.id}`,
      question: `你之前亲口告诉我，你最喜欢的${domainLabel}是什么？答对了就放你出来`,
      kind: 'preference',
      hint: '我可是替你记着呢，你自己说过的话总不会忘吧',
      contactId,
      app,
      createdAt: Date.now(),
      answer: { type: 'text', value: content, aliases },
    };
  } catch {
    return null;
  }
}

// ---------------- 题型③：memory（上次我为什么锁你） ----------------

/**
 * App 中文名 → 答题别名（本地小映射，与 jealousy-lock 的 ENTERTAIN_PRESETS 同源同值，
 * 不 import 防依赖环）。匹配口径：碎片原文 includes 名字或任一别名即认出锁的是哪个 App。
 */
const LOCK_APP_ALIASES: [string, string[]][] = [
  ['抖音', []],
  ['快手', []],
  ['B站', ['b站', '哔哩哔哩', 'bilibili']],
  ['小红书', ['红书']],
  ['微博', []],
  ['番茄小说', ['番茄']],
  ['王者荣耀', ['王者', '农药']],
  ['和平精英', ['吃鸡']],
  ['原神', []],
  ['英雄联盟手游', ['英雄联盟', 'lol手游']],
];

/**
 * memory 题：读最近 30 天 sourceTag='jealousy-lock' 的碎片（jealousy-lock 写入的
 * 「我吃醋了，把对方正在刷的X锁住了。理由：…」/「我暗中观察发现 TA 在玩X…」），
 * 从原文认出锁的是哪个 App → 问「上次我为什么锁你，锁的是哪个软件」。
 * 认不出 App（碎片话术没提到任何已知 App）→ 该题型跳过。
 */
async function buildMemoryChallenge(contactId: string, app: 'wx' | 'qq' | 'sms'): Promise<UnlockChallenge | null> {
  try {
    const { listFragments, setMemScopeForApp } = await import('@/lib/memory');
    setMemScopeForApp(app);
    const now = Date.now();
    const frags = listFragments(contactId).filter(
      (f) => f.sourceTag === 'jealousy-lock' && !f.supersededAt && !f.consumedAt && fragTime(f) > now - 30 * 86_400_000,
    );
    if (!frags.length) return null;
    const f = frags[0]; // listFragments 已按 createdAt 倒序 → 最近一次锁定
    const hit = LOCK_APP_ALIASES.find(([name, aliases]) => f.content.includes(name) || aliases.some((a) => f.content.includes(a)));
    if (!hit) return null;
    const [name, aliases] = hit;
    // 碎片里若带「理由：xxx」，把理由文本也放进别名（答「因为你看到我在刷抖音」也算对）
    const reasonMatch = /理由[：:]\s*(.{2,40})/.exec(f.content);
    const aliasList = [...aliases.filter((a) => a !== name)];
    if (reasonMatch) aliasList.push(reasonMatch[1].trim());
    return {
      id: `mem-${f.id}`,
      question: '还记得上次我为什么锁你吗？我锁的是哪个软件，老实说',
      kind: 'memory',
      hint: '就最近这三十天的事，你自己心里有数',
      contactId,
      app,
      createdAt: Date.now(),
      answer: { type: 'text', value: name, aliases: aliasList },
    };
  } catch {
    return null;
  }
}

// ---------------- 对外：出题 / 判卷 ----------------

/**
 * 出一道解锁题（按 days > preference > memory 优先级取第一个拿得到的；
 * 同锁不重复出同题：30 分钟内命中上一题的指纹就顺延到下一优先级，仅剩一道时允许重复）。
 * 全部拿不到 → null（调用方把按钮置灰「TA 想不起能考你的题了」）。
 */
export async function buildUnlockChallenge(contactId: string, app: 'wx' | 'qq' | 'sms'): Promise<UnlockChallenge | null> {
  try {
    if (!contactId || typeof window === 'undefined') return null;
    const candidates: UnlockChallenge[] = [];
    const days = await buildDaysChallenge(contactId, app);
    if (days) candidates.push(days);
    const pref = await buildPreferenceChallenge(contactId, app);
    if (pref) candidates.push(pref);
    const mem = await buildMemoryChallenge(contactId, app);
    if (mem) candidates.push(mem);
    if (!candidates.length) return null;
    // 同锁不重复出同题（缓存 key=contactId+app，简单实现）
    const cache = loadQuizCache();
    const cacheKey = `${contactId}:${app}`;
    const last = cache[cacheKey];
    let pool = candidates;
    if (last && Date.now() - last.at < QUIZ_CACHE_FRESH_MS && candidates.length > 1) {
      const filtered = candidates.filter((c) => c.id !== last.id);
      if (filtered.length) pool = filtered;
    }
    const chosen = pool[0]; // 优先级顺序取（去重后仍是最高优先级的一道）
    cache[cacheKey] = { id: chosen.id, at: Date.now() };
    saveQuizCache(cache);
    return { ...chosen, createdAt: Date.now() };
  } catch {
    return null;
  }
}

/** 文本归一化：去空格/常见标点/引号 + toLowerCase（判卷只认内容不认书写） */
function normText(s: string): string {
  return (s ?? '')
    .replace(/[\s·、,，.。!！?？；;:：'"「」『』()（）\[\]【】\-—＿~～*#]/g, '')
    .toLowerCase();
}

/**
 * 判卷：
 * - number 型：抽出输入里的第一串数字 parseInt，|输入 - 答案| ≤ tolerance 算对；
 * - text 型：归一化后 equals / aliases 命中；长短句包含兜底（「因为你看到我在刷抖音啊」
 *   包含「抖音」→ 对；用户只答了「哔哩」对「哔哩哔哩」→ 至少 2 字的子串也算对）。
 * 任何异常一律 'wrong'（宁可判错重来，不让判卷崩了解锁流程）。
 */
export function checkUnlockAnswer(c: UnlockChallenge, input: string): 'correct' | 'wrong' {
  try {
    const raw = (input ?? '').trim();
    if (!raw || !c || !c.answer) return 'wrong';
    const a = c.answer;
    if (a.type === 'number') {
      const m = /\d+/.exec(raw);
      if (!m) return 'wrong';
      const v = parseInt(m[0], 10);
      if (!Number.isFinite(v)) return 'wrong';
      const tol = typeof a.tolerance === 'number' && a.tolerance >= 0 ? a.tolerance : 0;
      return Math.abs(v - Number(a.value)) <= tol ? 'correct' : 'wrong';
    }
    const inN = normText(raw);
    if (!inN) return 'wrong';
    const valN = normText(String(a.value ?? ''));
    const aliasN = (a.aliases ?? []).map((x) => normText(String(x ?? ''))).filter(Boolean);
    if (valN && (inN === valN || aliasN.includes(inN))) return 'correct';
    // 机主答题常带语气词：输入里包含完整答案（≥2 字）→ 对
    if (valN.length >= 2 && inN.includes(valN)) return 'correct';
    if (aliasN.some((al) => al.length >= 2 && inN.includes(al))) return 'correct';
    // 答案较长时输入只给核心子串（≥2 字且为答案连续片段）→ 对
    if (valN.length >= 3 && inN.length >= 2 && valN.includes(inN)) return 'correct';
    return 'wrong';
  } catch {
    return 'wrong';
  }
}

// ---------------- 步数任务（真机专属） ----------------

/**
 * 发起步数任务：真机 getStepCount 起点 + 「再走 100 步」目标；
 * 网页端 / 无身体活动权限 / 桥断 → null（不可用就不出步数题）。
 */
export function buildStepChallenge(contactId: string): Promise<StepChallenge | null> {
  return (async () => {
    try {
      if (!contactId || typeof window === 'undefined') return null;
      const { nativeGetStepCount } = await import('./native-perception');
      const r = await nativeGetStepCount();
      if (!r.ok || typeof r.steps !== 'number' || r.steps < 0) return null;
      return { contactId, baseSteps: r.steps, target: STEP_TARGET, startedAt: Date.now() };
    } catch {
      return null;
    }
  })();
}

/**
 * 步数任务判卷：当前步数 - 起点差值 ≥ target-10（容差）→ 'done'；
 * 还没走够 → 'pending'；桥断/无权限（读不到步数）→ 'unknown'（调用方下轮再问）。
 * 注：今日步数跨零点会清零重计，跨午夜的长任务差值可能变负——按 pending 处理，
 * 任务发起方负责超时收尾，这里不做时钟补偿。
 */
export function checkStepChallenge(s: StepChallenge): Promise<'done' | 'pending' | 'unknown'> {
  return (async () => {
    try {
      if (!s || typeof s.baseSteps !== 'number' || typeof s.target !== 'number') return 'unknown';
      if (typeof window === 'undefined') return 'unknown';
      const { nativeGetStepCount } = await import('./native-perception');
      const r = await nativeGetStepCount();
      if (!r.ok || typeof r.steps !== 'number') return 'unknown';
      return r.steps - s.baseSteps >= s.target - STEP_TOLERANCE ? 'done' : 'pending';
    } catch {
      return 'unknown';
    }
  })();
}
