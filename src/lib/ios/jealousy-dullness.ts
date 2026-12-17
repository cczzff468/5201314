'use client';

/**
 * 钝感力（v6.4 感知的「钝感力」设计）。
 *
 * 机主令：什么都知道 ≠ 什么都说。再加一层「装不知道」随机性：
 * - 偶尔他明明知道你切走了，却装作刚发现——「诶你什么时候溜的？我怎么没注意」，
 *   比每次都秒抓更有恋人感；
 * - 小事装傻、大事必抓。
 *
 * 实现：
 * 1. severityOfEvent：事件严重度分级（minor/major/critical）——
 *    minor=普通娱乐切换/短停留；major=超时/深夜/焦虑高位；critical=联系人隔离/
 *    深夜娱乐/承诺违约。分级是「必抓」的门槛：major/critical 永不装傻。
 * 2. shouldPlayDumb：minor 事件按钝感系数（dullness，0~1，JealousyConfig 配置，
 *    默认 0.45）掷骰子：
 *    - 'dumb'（概率 dullness）：完全不反应、不记账（真没在意——过去就过去了）；
 *    - 'delayed'（概率 dullness×0.6，与 dumb 互斥叠加）：本轮不反应，但记进
 *      钝感账本——之后 AI 可以「装作刚发现」（素材由 dullnessRecallBlock 注入）；
 *    - 'react'（其余）：正常反应。
 * 3. 钝感账本（dullness ledger）：记录「你其实注意到了但当时没说」的事，
 *    drainDullnessRecall 一次性消费（注入决策 prompt 后标记已用——同一素材不重复用）。
 *
 * 存储：localStorage `jealousy-dullness-ledger-v1` + 内存镜像，环形 30 条。
 */

// ---------------- 严重度分级 ----------------

export type Severity = 'minor' | 'major' | 'critical';

export interface SeverityInput {
  /** 前台包名（null=主屏/无前台） */
  fgPkg: string | null;
  /** 前台是否娱乐 App */
  isEntertain: boolean;
  /** 当前停留时长（毫秒；可缺省） */
  stayMs?: number;
  /** 是否在联系人 App（QQ/微信——联系人隔离线索，critical） */
  isContactApp: boolean;
  /** 小时（0~23；缺省现算） */
  hour?: number;
  /** 焦虑值（0~100） */
  anxietyLevel?: number;
  /** 是否有未兑现的承诺在计时（说十分钟还没到点就算——违约临界） */
  promisePending?: boolean;
  /** 娱乐超时阈值（毫秒；默认 30 分钟） */
  entertainOverMs?: number;
}

/**
 * 事件严重度分级（「小事装傻、大事必抓」的判定核心）：
 * - critical：联系人隔离（聊到一半找别人）/ 深夜娱乐（23:30~05:00）/ 承诺违约临界；
 * - major：娱乐超时 / 焦虑 ≥70 / 深夜时段本身 / 停留 ≥15 分钟的娱乐；
 * - minor：其余（刚开始刷、正常切 App）。
 */
export function severityOfEvent(input: SeverityInput): Severity {
  const hour = typeof input.hour === 'number' ? input.hour : new Date().getHours();
  const lateNight = hour >= 23 || hour <= 5;
  const deepNight = (hour === 23 && new Date().getMinutes() >= 30) || hour < 5;
  const overMs = input.entertainOverMs ?? 30 * 60_000;
  const stayMs = input.stayMs ?? 0;

  if (input.isContactApp) return 'critical';
  if (deepNight && input.isEntertain) return 'critical';
  if (input.promisePending) return 'critical';
  if (input.isEntertain && stayMs >= overMs) return 'major';
  if ((input.anxietyLevel ?? 0) >= 70) return 'major';
  if (input.isEntertain && stayMs >= 15 * 60_000) return 'major';
  if (lateNight && input.isEntertain) return 'major';
  return 'minor';
}

// ---------------- 钝感判定 ----------------

export interface DullnessCfg {
  /** 钝感开关（关=永不装傻，事件必反应） */
  enabled: boolean;
  /** 钝感系数 0~1（越大越容易「装没看见」） */
  dullness: number;
}

export type DullnessPlay = 'react' | 'dumb' | 'delayed';

/**
 * 钝感掷骰（仅 minor 事件参与；major/critical 恒 'react'——大事必抓）。
 * 'dumb'=装没看见（不记账）；'delayed'=记进账本供之后「装刚发现」；'react'=正常反应。
 */
export function shouldPlayDumb(severity: Severity, cfg: DullnessCfg, rand = Math.random()): DullnessPlay {
  if (!cfg.enabled) return 'react';
  if (severity !== 'minor') return 'react'; // 小事装傻、大事必抓
  const d = Math.max(0, Math.min(1, cfg.dullness));
  if (rand < d * 0.6) return 'delayed'; // 先判 delayed（记账装刚发现）
  if (rand < d) return 'dumb'; // 再判 dumb（纯装没看见）
  return 'react';
}

// ---------------- 钝感账本 ----------------

export interface DullnessRec {
  id: string;
  /** 人话摘要（「22:41 TA 切去了抖音，你当时没反应」） */
  summary: string;
  at: number;
  /** 消费时刻（0=未用；注入决策 prompt 后标记——同一素材只供一次「装刚发现」） */
  usedAt: number;
}

const LEDGER_KEY = 'jealousy-dullness-ledger-v1';
const LEDGER_CAP = 30;

let mem: DullnessRec[] | null = null;

function load(): DullnessRec[] {
  if (mem) return mem;
  try {
    const raw = window.localStorage.getItem(LEDGER_KEY);
    const p = raw ? (JSON.parse(raw) as unknown) : null;
    mem = Array.isArray(p) ? (p as DullnessRec[]) : [];
  } catch {
    mem = [];
  }
  return mem!;
}

function persist(): void {
  try {
    window.localStorage.setItem(LEDGER_KEY, JSON.stringify(mem ?? []));
  } catch {
    /* 静默 */
  }
}

let recSeq = 0;

/** 记一笔「你注意到了但当时没说」（delayed 判定时调用） */
export function noteDullness(summary: string): void {
  if (typeof window === 'undefined') return;
  try {
    const list = load();
    list.push({ id: `dull-${Date.now().toString(36)}-${++recSeq}`, summary: summary.slice(0, 120), at: Date.now(), usedAt: 0 });
    if (list.length > LEDGER_CAP) list.splice(0, list.length - LEDGER_CAP);
    persist();
  } catch {
    /* 静默 */
  }
}

/** 取未消费的钝感记录（不标记；注入成功后由 markDullnessUsed 消费） */
export function unusedDullnessRecs(max = 3, ttlMs = 6 * 3600_000): DullnessRec[] {
  if (typeof window === 'undefined') return [];
  const now = Date.now();
  return load()
    .filter((r) => r.usedAt === 0 && now - r.at <= ttlMs)
    .slice(-max)
    .reverse();
}

/** 标记已消费（决策 prompt 注入了这些素材 → 「装刚发现」机会已给过，不复用） */
export function markDullnessUsed(ids: string[]): void {
  if (typeof window === 'undefined' || ids.length === 0) return;
  try {
    const list = load();
    for (const r of list) {
      if (ids.includes(r.id)) r.usedAt = Date.now();
    }
    persist();
  } catch {
    /* 静默 */
  }
}

/**
 * 钝感线索注入块（决策/事件直通 prompt 用）：
 * 给 AI「你其实早就注意到了，只是当时没说」的素材——它可以选择装作刚发现
 * （「诶你什么时候溜的？我怎么没注意」），也可以继续装不知道，按人设自由发挥。
 * 注意：注入即消费（调用方拿到非空块后这些素材已标记），绝不重复翻同一笔。
 */
export function dullnessRecallBlock(): string {
  if (typeof window === 'undefined') return '';
  const recs = unusedDullnessRecs(3);
  if (recs.length === 0) return '';
  markDullnessUsed(recs.map((r) => r.id));
  const fmt = (r: DullnessRec) => {
    const t = new Date(r.at);
    const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    return `· ${hhmm} ${r.summary}`;
  };
  return [
    '【钝感线索（你其实早就注意到了，只是当时没说）】',
    ...recs.map(fmt),
    '这些是你「当时没反应」的事——你现在可以自然地装作刚发现（比如「诶你什么时候溜的？我怎么没注意」，比每次都秒抓更有恋人感），也可以继续装不知道不提。按你的人设和此刻的情境决定，别生硬地列清单。',
  ].join('\n');
}

// ---------------- dev 测试钩子 ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __dullnessTest?: unknown };
  w.__dullnessTest = { severityOfEvent, shouldPlayDumb, noteDullness, unusedDullnessRecs, dullnessRecallBlock };
}
