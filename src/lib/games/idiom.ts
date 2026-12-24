/**
 * 成语接龙逻辑层（接龙判定 / AI 对手 / 错题本 / 模式与计分）。
 * 拼音由 pinyin-pro 惰性加载生成（不进首屏包体）。
 */

import type { IdiomEntry } from './idiom-data';
import { IDIOMS } from './idiom-data';

// ---------------- pinyin（惰性） ----------------

type PinyinModule = typeof import('pinyin-pro');
let pinyinModPromise: Promise<PinyinModule> | null = null;
function loadPinyin(): Promise<PinyinModule> {
  pinyinModPromise ??= import('pinyin-pro');
  return pinyinModPromise;
}

/** 单字无声调拼音（多音字取最常用读音） */
export async function pyOf(ch: string): Promise<string> {
  try {
    const m = await loadPinyin();
    return m.pinyin(ch, { toneType: 'none', type: 'string' }).trim();
  } catch {
    return ch;
  }
}

/** 整词拼音（空格分隔、无声调；释义卡展示用带调版可选） */
export async function pyWord(word: string, withTone = false): Promise<string> {
  try {
    const m = await loadPinyin();
    return m.pinyin(word, { toneType: withTone ? 'symbol' : 'none', type: 'string', v: true }).replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

// ---------------- 词库索引 ----------------

/** 词库总条数 */
export const IDIOM_COUNT = IDIOMS.length;

/** 成语 → 词条 */
const WORD_MAP = new Map<string, IdiomEntry>(IDIOMS.map((e) => [e.w, e]));
export function idiomOf(w: string): IdiomEntry | undefined {
  return WORD_MAP.get(w.trim());
}
export function isIdiom(w: string): boolean {
  return WORD_MAP.has(w.trim());
}

/** 首字 → 词条列表（AI 应答索引） */
const FIRST_INDEX = new Map<string, IdiomEntry[]>();
for (const e of IDIOMS) {
  const c = e.w[0];
  FIRST_INDEX.set(c, [...(FIRST_INDEX.get(c) ?? []), e]);
}

/** 首字音节 → 词条列表（同音索引，AI 兜底也找同音起头） */
let SYLLABLE_INDEX: Map<string, IdiomEntry[]> | null = null;
async function syllableIndex(): Promise<Map<string, IdiomEntry[]>> {
  if (SYLLABLE_INDEX) return SYLLABLE_INDEX;
  const m = await loadPinyin();
  const idx = new Map<string, IdiomEntry[]>();
  for (const e of IDIOMS) {
    const py = m.pinyin(e.w[0], { toneType: 'none', type: 'string' }).trim();
    idx.set(py, [...(idx.get(py) ?? []), e]);
  }
  SYLLABLE_INDEX = idx;
  return idx;
}

// ---------------- 接龙判定 ----------------

/** 尾字与首字的接龙匹配：sameChar=true 同字（首尾字同接·更难）；否则同音（不计声调） */
export async function chainMatch(prevWord: string, nextWord: string, sameChar: boolean): Promise<boolean> {
  const prev = prevWord.trim();
  const next = nextWord.trim();
  if (!prev || !next) return false;
  const tail = prev[prev.length - 1];
  const head = next[0];
  if (tail === head) return true; // 同字恒过
  if (sameChar) return false; // 同字模式：不同字不过
  return (await pyOf(tail)) === (await pyOf(head));
}

export interface CheckResult {
  ok: boolean;
  /** 词库里没有这个词 */
  unknown?: boolean;
  /** 接不上上一个词（音/字不匹配） */
  mismatch?: boolean;
  /** 期望接的字（提示用） */
  expect?: string;
  entry?: IdiomEntry;
}

/** 校验玩家的接龙：词必须存在 + 必须接得上 */
export async function checkIdiom(prevWord: string, input: string, sameChar: boolean): Promise<CheckResult> {
  const prev = prevWord.trim();
  const w = input.trim();
  const expect = prev ? prev[prev.length - 1] : undefined;
  if (!w) return { ok: false, expect };
  const entry = WORD_MAP.get(w);
  if (!entry) return { ok: false, unknown: true, expect };
  if (!prev) return { ok: true, entry, expect };
  if (!(await chainMatch(prev, w, sameChar))) return { ok: false, mismatch: true, expect, entry };
  return { ok: true, entry, expect };
}

// ---------------- AI 对手 ----------------

export interface AiReply {
  word: string | null;
  entry?: IdiomEntry;
  /** 认输/接不上的反应语 */
  giveUp?: boolean;
  say?: string;
}

/** AI 从词库应答：优先同字起头，其次同音起头；带失误率与「认输」概率 */
export async function aiIdiomReply(prevWord: string, opts: { hard?: boolean; avoid?: Set<string> }): Promise<AiReply> {
  const prev = prevWord.trim();
  if (!prev) {
    const e = IDIOMS[Math.floor(Math.random() * IDIOMS.length)];
    return { word: e.w, entry: e };
  }
  const tail = prev[prev.length - 1];
  const avoid = opts.avoid ?? new Set<string>();
  const hard = opts.hard === true;

  const failRate = hard ? 0.06 : 0.16;
  if (Math.random() < failRate) {
    return { word: null, giveUp: true, say: '这字我一时真接不上……你得分！' };
  }

  // ① 尾字同字起头（最优）
  const sameStart = (FIRST_INDEX.get(tail) ?? []).filter((e) => !avoid.has(e.w));
  if (sameStart.length > 0) {
    const e = sameStart[Math.floor(Math.random() * sameStart.length)];
    return { word: e.w, entry: e };
  }

  // ② 尾字同音起头
  const py = await pyOf(tail);
  const idx = await syllableIndex();
  const homo = (idx.get(py) ?? []).filter((e) => e.w[0] !== tail && !avoid.has(e.w));
  if (homo.length > 0) {
    const e = homo[Math.floor(Math.random() * homo.length)];
    return { word: e.w, entry: e };
  }

  // 词库里真没有 → AI 认输（玩家得分，游戏继续从 AI 新起一词）
  return { word: null, giveUp: true, say: `「${tail}」我词穷了……这回合算你的！` };
}

/** AI 给一个全新起头词（新局/认输后重起） */
export function aiFreshStart(avoid?: Set<string>): IdiomEntry {
  const pool = IDIOMS.filter((e) => !avoid?.has(e.w) && !e.w.startsWith('一'));
  const p = pool.length > 0 ? pool : IDIOMS;
  return p[Math.floor(Math.random() * p.length)];
}

// ---------------- 错题本 ----------------

export interface WrongEntry {
  w: string;
  /** 错因：unknown=词库里没有 / mismatch=没接上 */
  reason: 'unknown' | 'mismatch';
  /** 当时该接的字 */
  expect?: string;
  at: number;
}

const WRONG_KEY = 'idiom-wrongbook-v1';
const WRONG_MAX = 100;

export function loadWrongBook(): WrongEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(WRONG_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as WrongEntry[];
    return Array.isArray(list) ? list.filter((x) => x && typeof x.w === 'string') : [];
  } catch {
    return [];
  }
}

/** 收录错题（同一词 24h 内不重复记） */
export function pushWrong(e: Omit<WrongEntry, 'at'>): void {
  if (typeof window === 'undefined') return;
  try {
    const list = loadWrongBook();
    if (!list.some((x) => x.w === e.w && Date.now() - x.at < 24 * 3600_000)) {
      list.unshift({ ...e, at: Date.now() });
    }
    window.localStorage.setItem(WRONG_KEY, JSON.stringify(list.slice(0, WRONG_MAX)));
    window.dispatchEvent(new CustomEvent('idiom-wrongbook-changed'));
  } catch { /* 静默 */ }
}

export function removeWrong(w: string): void {
  try {
    const list = loadWrongBook().filter((x) => x.w !== w);
    window.localStorage.setItem(WRONG_KEY, JSON.stringify(list));
    window.dispatchEvent(new CustomEvent('idiom-wrongbook-changed'));
  } catch { /* 静默 */ }
}

export function clearWrongBook(): void {
  try {
    window.localStorage.removeItem(WRONG_KEY);
    window.dispatchEvent(new CustomEvent('idiom-wrongbook-changed'));
  } catch { /* 静默 */ }
}

// ---------------- 模式与计分 ----------------

export type IdiomMode = 'classic' | 'speed60' | 'points' | 'samechar' | 'wordcards';

/** 词卡组句（v4.9.105 第二轮机主令「放进词语接龙里面」——成语接龙第 5 模式，实现在 wordcards.tsx） */
type WordCardsStub = 0;
export const IDIOM_MODES: { id: IdiomMode; name: string; desc: string; emoji: string; grad: string }[] = [
  { id: 'classic', name: '经典模式', desc: '同音接龙 · 3 次失误机会 · 无限畅玩', emoji: '🧡', grad: 'from-[#f59e0b] to-[#d97706]' },
  { id: 'speed60', name: '60秒限时挑战', desc: '限时 60 秒 · 连击越多分越高', emoji: '⏱️', grad: 'from-[#ef4444] to-[#b91c1c]' },
  { id: 'points', name: '无淘汰积分赛', desc: '对局 AI 十回合 · 错误只扣分不淘汰', emoji: '🏁', grad: 'from-[#10b981] to-[#047857]' },
  { id: 'samechar', name: '首尾字同接', desc: '必须同字相接（更难）· 高分加倍', emoji: '🔗', grad: 'from-[#6366f1] to-[#3730a3]' },
  { id: 'wordcards', name: '词卡组句', desc: '拼字成句 · 轮流填 · 邀 AI 牌友投票', emoji: '🃏', grad: 'from-[#3ba05f] to-[#2e7d4f]' },
];

/** 计分：基础 2 分 + 连击加成（每 3 连多 +1）；同字模式双倍 */
export function idiomScore(combo: number, mode: IdiomMode): number {
  const base = 2;
  const comboBonus = Math.floor(Math.max(0, combo) / 3);
  const mult = mode === 'samechar' ? 2 : 1;
  return (base + comboBonus) * mult;
}

/** 连击提示语（成语连击动效用） */
export function comboLabel(combo: number): string {
  if (combo <= 1) return '';
  if (combo < 3) return '连击 x2';
  if (combo < 6) return `连击 x${combo}！`;
  if (combo < 10) return `势如破竹 x${combo}！`;
  return `接龙宗师 x${combo}！！`;
}
