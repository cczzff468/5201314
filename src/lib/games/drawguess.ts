/**
 * 你画我猜（v4.9.66 新游戏）共享库：词库 + 轮次状态 + 猜词判定。
 *
 * 玩法（服务端权威状态机，见 /api/online/game 的 dg* handlers）：
 *  ① roles 阶段：每人选「想画 / 想猜」（AI 按人设 LLM 选）——只有一个想画的就 TA 画；
 *     都想猜（或多人想画）→ 骰子摇点决定谁来画（机主令原话：「两个都先猜，那就用骰子来决定」）。
 *  ② drawing 阶段：v4.9.67 机主令「不要用户和 AI 来选择词，随机选择词」——系统直接随机发词；
 *     v4.9.68 机主令「不要一个一个猜了，谁想到就猜，谁猜出来谁赢，猜不出来就过」——猜词改
 *     抢答制：所有非画者随时猜（不再按座位轮转），首个猜中者赢 +3（机主令「画那个不得分」：
 *     画者不计分）；「过」= 本轮弃猜，全员都过 → 提前亮词；90s 没人猜中也亮词。
 *     自定义词库 v4.9.68 机主令「随时可以添加，游戏期间也可以添加」——房内任何成员随时追加，
 *     新词从下一轮就混进随机词池。
 *  ④ reveal 阶段：亮词 → 任何人（或 12s 看门狗）开下一轮，画者按座位轮换——人人都能画到。
 */

/** 官方词库（分类 → 词；画起来有辨识度、猜起来有梯度的常见词） */
export const DG_WORD_BANK: Record<string, string[]> = {
  食物: ['苹果', '香蕉', '西瓜', '草莓', '火锅', '冰淇淋', '饺子', '汉堡', '面条', '蛋糕', '棒棒糖', '煎蛋'],
  动物: ['猫', '大象', '企鹅', '蝴蝶', '恐龙', '兔子', '熊猫', '螃蟹', '蜗牛', '金鱼', '刺猬', '蜜蜂'],
  物品: ['雨伞', '眼镜', '手机', '灯泡', '钥匙', '杯子', '剪刀', '气球', '闹钟', '书包', '口红', '马桶'],
  自然: ['彩虹', '太阳', '月亮', '星星', '火山', '瀑布', '闪电', '雪花', '大海', '森林', '仙人掌', '蒲公英'],
  地点: ['学校', '医院', '电影院', '长城', '桥', '帐篷', '城堡', '摩天轮', '火车站', '灯塔'],
  动作: ['睡觉', '跑步', '游泳', '唱歌', '跳舞', '打篮球', '照相', '弹钢琴', '放风筝', '刷牙', '钓鱼', '滑雪'],
  交通: ['自行车', '火车', '火箭', '热气球', '轮船', '直升机', '消防车', '救护车'],
  情侣: ['拥抱', '亲吻', '告白', '结婚', '牵手', '心动', '约会', '求婚', '玫瑰花', '戒指', '情书', '月老'],
  概念: ['时间', '梦想', '音乐', '情人节', '生日', ' wifi', '考试', '红包', '奶茶', '遛狗'],
};

/** 平铺词表（挑词用）：[词, 分类] */
export const DG_FLAT_BANK: Array<{ w: string; c: string }> = Object.entries(DG_WORD_BANK)
  .flatMap(([c, ws]) => ws.map((w) => ({ w, c: String(c) })));

/** 各阶段时限（秒）：roles 选边 60s 自动补位；drawing 150s（v4.9.71 机主令「时间再长一点，
 * 150 秒」）；reveal 12s 自动下一轮
 *  v4.9.67 机主令「不要用户和 AI 来选择词，随机选择词」：wordPick 阶段退役（老房间存量状态
 *  由 dgTimeup 看门狗自愈），新对局 roles 收口直接随机发词进 drawing。 */
export const DG_PHASE_SECONDS: Record<DgPhase, number> = { roles: 60, wordPick: 45, drawing: 150, reveal: 12 };

export type DgPhase = 'roles' | 'wordPick' | 'drawing' | 'reveal';
export type DgPref = 'draw' | 'guess';

/** 一笔（坐标归一化 0..1000 整数；c=颜色下标 0..5 或 #rrggbb 自定义色；w=线宽：0..2 预设档 / 3..24 像素宽） */
export interface DgStroke { c: DgStrokeColor; w: number; p: number[] }

/** 服务端权威状态（stateJson 全量存） */
export interface DgState {
  phase: DgPhase;
  round: number;
  drawerRowId: string | null;
  /** 每人选边（rowId → draw/guess）；roles 阶段全员表态后收口 */
  prefs: Record<string, DgPref>;
  /** 骰子动画序号（+1 触发客户端重摇）与点数命中的成员 */
  diceSeq: number;
  diceRowId: string | null;
  /** wordPick 阶段的 3 个候选词（只下发画者） */
  candidates: Array<{ w: string; c: string }>;
  word: string | null;
  wordCat: string;
  strokes: DgStroke[];
  /** AI 画者生成的涂鸦图（data URL，全员可见——就是「画」本身） */
  drawerImg: string | null;
  /** v4.9.67 轮转猜词字段（v4.9.68 抢答制后退役，仅老房态兼容保留） */
  guesserRowId: string | null;
  guessSeq: number;
  /** v4.9.68 抢答制：本轮已点「过」的成员 rowId（非画者全员过 → 提前亮词） */
  passes: string[];
  /** v4.9.68 抢答制：本轮每人猜词次数（防刷屏，超限拒猜，每轮重置） */
  guessCounts: Record<string, number>;
  wrongs: Array<{ rowId: string; text: string }>;
  roundLog: Array<{ round: number; word: string; drawerName: string; winnerName: string | null; at: number }>;
  /** 全局守卫键：任何状态推进 +1（客户端看门狗/动画去重的唯一依据） */
  turnSeq: number;
  /** 本阶段开始的时刻（ms，客户端倒计时用） */
  phaseAt: number;
  /** 最近用过的词（去重，最多记 24 个） */
  usedWords: string[];
  /** 房主自定义词库（等待房设置；开局后不可改） */
  customWords: string[];
  /** 本轮画者已发提示词条数（防刷屏，每轮重置；v4.9.67） */
  hintSeq: number;
}

export function initDgState(customWords: string[] = []): DgState {
  return {
    phase: 'roles',
    round: 1,
    drawerRowId: null,
    prefs: {},
    diceSeq: 0,
    diceRowId: null,
    candidates: [],
    word: null,
    wordCat: '',
    strokes: [],
    drawerImg: null,
    guesserRowId: null,
    guessSeq: 0,
    passes: [],
    guessCounts: {},
    wrongs: [],
    roundLog: [],
    turnSeq: 1,
    phaseAt: Date.now(),
    usedWords: [],
    customWords,
    hintSeq: 0,
  };
}

/** 猜词归一：去空白/标点、小写、全角转半角（英文词不区分大小写） */
export function dgNormalize(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[，。、！？…～·,.!?;:'"“”‘’()（）\[\]【】\s]/g, '');
}

/** 编辑距离（猜「很接近」提示用：差一个字 = 就差一点点） */
export function dgLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return Math.max(m, n);
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

export type DgGuessResult = 'exact' | 'close' | 'wrong';

/** 猜词判定：完全一致=exact；差一个字/互含（≥2字）=close；其余 wrong */
export function dgGuessCheck(guessRaw: string, word: string): DgGuessResult {
  const g = dgNormalize(guessRaw);
  const w = dgNormalize(word);
  if (!g || !w) return 'wrong';
  if (g === w) return 'exact';
  if (g.length >= 2 && w.length >= 2 && (g.includes(w) || w.includes(g))) return 'close';
  if (g.length === w.length && dgLevenshtein(g, w) <= 1) return 'close';
  return 'wrong';
}

/** 猜的人看到的词面提示（v4.9.67 机主令「要显示几个字」：字数紧跟词面）：＿＿＿＿ · 2个字 · 食物 */
export function dgHint(word: string, cat: string): string {
  const clean = word.trim();
  return `${'＿'.repeat(Math.min(clean.length, 8))} · ${clean.length}个字${cat && cat !== '自定义' ? ` · ${cat}` : ''}`;
}

/** v4.9.67 机主令「随机选择词」：系统随机发一个词（自定义词库优先、避开最近用过的；
 *  全用光就重置 usedWords 再来）。发到 st.word/wordCat，同时清空候选。 */
export function dgDealWord(st: DgState): { w: string; c: string } | null {
  const seen = new Set(st.usedWords);
  const pool: Array<{ w: string; c: string }> = [];
  const push = (w: string, c: string): void => {
    const t = w.trim().slice(0, 12);
    if (t && !seen.has(t) && !pool.some((x) => x.w === t)) pool.push({ w: t, c });
  };
  for (const raw of st.customWords) push(raw, '自定义');
  if (pool.length < 8) for (const e of DG_FLAT_BANK) push(e.w, e.c);
  if (pool.length === 0) {
    st.usedWords = [];
    seen.clear();
    for (const raw of st.customWords) push(raw, '自定义');
    for (const e of DG_FLAT_BANK) push(e.w, e.c);
  }
  if (pool.length === 0) return null;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  st.word = pick.w;
  st.wordCat = pick.c;
  st.candidates = [];
  st.hintSeq = 0;
  return pick;
}

/** 挑 3 个候选词（v4.9.67 随机发词后退役，保留给老房间存量状态自愈） */
export function dgPickCandidates(st: DgState): Array<{ w: string; c: string }> {
  const pool: Array<{ w: string; c: string }> = [];
  const seen = new Set(st.usedWords);
  for (const raw of st.customWords) {
    const w = raw.trim().slice(0, 12);
    if (w && !seen.has(w) && !pool.some((x) => x.w === w)) pool.push({ w, c: '自定义' });
  }
  if (pool.length < 8) {
    for (const e of DG_FLAT_BANK) {
      if (!seen.has(e.w) && !pool.some((x) => x.w === e.w)) pool.push({ ...e });
    }
  }
  const out: Array<{ w: string; c: string }> = [];
  const idxPool = pool.map((_, i) => i);
  while (out.length < 3 && idxPool.length > 0) {
    const k = Math.floor(Math.random() * idxPool.length);
    out.push(pool[idxPool[k]]);
    idxPool.splice(k, 1);
  }
  return out;
}

/** 一笔的颜色：调色板下标（0..5）或自定义 hex（v4.9.67 机主令「画笔可以自定义颜色」） */
export type DgStrokeColor = number | string;

/** 校验一笔（防脏数据：坐标 0..1000 整数、点数 2..256）。
 *  v4.9.67：c 支持 #rrggbb 自定义色；w 0..24（0..2 = 预设线宽档，3+ = 直接像素宽）。 */
export function dgValidateStroke(s: unknown): DgStroke | null {
  if (typeof s !== 'object' || s === null) return null;
  const r = s as Record<string, unknown>;
  let c: number | string;
  if (typeof r.c === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.c)) c = r.c.toLowerCase();
  else c = Math.max(0, Math.min(5, Math.round(Number(r.c ?? 0))));
  const w = Math.max(0, Math.min(24, Math.round(Number(r.w ?? 1))));
  const p = Array.isArray(r.p) ? r.p : [];
  if (p.length < 4 || p.length > 512 || p.length % 2 !== 0) return null;
  const pts: number[] = [];
  for (const v of p) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n < 0 || n > 1000) return null;
    pts.push(n);
  }
  return { c, w, p: pts };
}

/** v4.9.68 机主令「自定义词库随时可以添加（游戏期间也可以）」：追加式合并——
 *  旧词保留、新词去重，总量封 200。返回合并后的全量词表。 */
export function dgMergeWords(prev: string[], add: string[]): string[] {
  const seen = new Set(prev.map((w) => w.trim()).filter(Boolean));
  const out = [...prev];
  for (const raw of add) {
    const w = raw.trim().slice(0, 12);
    if (!w || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= 200) break;
  }
  return out;
}

/** 自定义词库清洗：去重/去空白、每词 ≤12 字、最多 200 个 */
export function dgCleanCustomWords(raw: string): string[] {
  const parts = raw.split(/[,，、\n;；]+/).map((s) => s.trim()).filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const w = p.slice(0, 12);
    if (seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= 200) break;
  }
  return out;
}
