'use client';

/**
 * 决策历史（v6.4 AI 决策一致性·防人设漂移）。
 *
 * 机主令：同一个事件，今天锁你手机明天装没看见——AI 每次生成是独立的，会前后矛盾。
 * ① 决策器输出结构化结果（动作 + 理由码 reasonCode + 依据的人设条款 personaBasis），
 *    而不是自由发挥；
 * ② 同类事件近期的处理记录作为 few-shot 注入决策 prompt，保证「他处事风格稳定」，
 *    情侣感才可信。
 *
 * 落账链路：所有决策链（硬触发/暗中观察/巡检/事件直通/安全词/解锁/问答/超时器）
 * 执行完都调 recordDecision；决策 prompt 组装时注入 decisionFewShotBlock(kind)。
 * 存储：localStorage `jealousy-decision-history-v1` + 内存镜像，环形 60 条。
 */

// ---------------- reasonCode 枚举（决策锚点：结构化理由码） ----------------

/**
 * 理由码枚举（v6.4 口径；与 docs/tool-orchestration.md §5 一致）。
 * 作用：① few-shot 展示时同类归并；② 防漂移——近期同 reasonCode 的处置风格
 * 会被注入 prompt，AI 对同类事件保持一致的处事口径。
 */
export const REASON_CODES = [
  'overuse', // 娱乐超时
  'depart-confirmed', // 说去玩后坐实
  'anxiety-spike', // 焦虑阈值
  'contact-isolation', // 联系人隔离（聊到一半切走）
  'broken-promise', // 承诺违约（说十分钟刷到三点）
  'late-night-recreation', // 深夜娱乐
  'battery-low', // 电量焦虑
  'charging-while-playing', // 边充边玩
  'alarm-conflict', // 闹钟冲突（明早 8 点闹钟，现在 2 点还在玩）
  'calendar-tomorrow', // 明日日程
  'dnd-whitelist', // 勿扰白名单疑问
  'game-marathon', // 游戏马拉松（横屏游戏检测）
  'headset-sleepy', // 耳机拔出·睡前信号
  'natural-concern', // 自然关怀（非吃醋）
  'normal-idle', // 一切正常
  'timer-overdue', // 倒计时超时（给了 20 分钟没出来）
  'safeword-hit', // 安全词
] as const;

export type ReasonCode = (typeof REASON_CODES)[number];

export const REASON_CODE_LABELS: Record<ReasonCode, string> = {
  overuse: '刷太久了',
  'depart-confirmed': '说去玩真去了',
  'anxiety-spike': '等太久焦虑',
  'contact-isolation': '聊到一半找别人',
  'broken-promise': '说话不算话',
  'late-night-recreation': '深夜还在刷',
  'battery-low': '电量见底还在玩',
  'charging-while-playing': '边充边玩',
  'alarm-conflict': '闹钟要响了还不睡',
  'calendar-tomorrow': '明天有事还熬夜',
  'dnd-whitelist': '勿扰里有猫腻',
  'game-marathon': '游戏一局接一局',
  'headset-sleepy': '摘耳机要睡了',
  'natural-concern': '自然关心',
  'normal-idle': '一切正常',
  'timer-overdue': '倒计时到了没出来',
  'safeword-hit': '安全词生效',
};

// ---------------- 决策记录 ----------------

export type DecisionChain = 'trigger' | 'watch' | 'patrol' | 'react' | 'breach' | 'quiz' | 'safeword' | 'timeout' | 'timer';

export interface DecisionRecord {
  id: string;
  at: number;
  /** 哪条链产出（trigger 硬触发 / watch 暗中观察 / patrol 巡检 / react 事件直通 …） */
  chain: DecisionChain;
  /** 触发素材类型（entertain/depart/anxiety/contact/promise/timer/…） */
  triggerKind?: string;
  /** 结构化理由码（防漂移锚点） */
  reasonCode?: string;
  /** AI 自报的人设依据（≤20 字，如「我本来就爱计较这个」） */
  personaBasis?: string;
  /** 实际动作：lock / warn / quiet / screen-off / sticker / dumb / react / unlock-all … */
  act: string;
  /** 人话摘要（few-shot 展示/面板展示用） */
  summary: string;
  severity?: 'minor' | 'major' | 'critical';
}

const HIST_KEY = 'jealousy-decision-history-v1';
const HIST_CAP = 60;

// v6.4 双实例防护：镜像挂 globalThis（静态树/动态树双实例共用，recordDecision 与
// decisionFewShotBlock 不再各自一份）
import { gstate, G } from './global-singletone';
const histRef = gstate<{ list: DecisionRecord[] | null; seq: number }>(G.decisionHistory, () => ({ list: null, seq: 0 }));

function load(): DecisionRecord[] {
  if (histRef.list) return histRef.list;
  try {
    const raw = window.localStorage.getItem(HIST_KEY);
    const p = raw ? (JSON.parse(raw) as unknown) : null;
    histRef.list = Array.isArray(p) ? (p as DecisionRecord[]) : [];
  } catch {
    histRef.list = [];
  }
  return histRef.list;
}

function persist(): void {
  try {
    window.localStorage.setItem(HIST_KEY, JSON.stringify(histRef.list ?? []));
  } catch {
    /* 满盘/隐私模式：内存镜像仍有效 */
  }
}

/** 落一条决策记录（所有决策链统一出口；id/at 自动生成） */
export function recordDecision(rec: Omit<DecisionRecord, 'id' | 'at'> & { at?: number }): void {
  if (typeof window === 'undefined') return;
  try {
    const list = load();
    list.push({
      ...rec,
      id: `dec-${Date.now().toString(36)}-${++histRef.seq}`,
      at: rec.at ?? Date.now(),
    });
    if (list.length > HIST_CAP) list.splice(0, list.length - HIST_CAP);
    persist();
  } catch {
    /* 静默 */
  }
}

/** 最近 N 条（面板/调试） */
export function recentDecisions(limit = 12): DecisionRecord[] {
  if (typeof window === 'undefined') return [];
  return load().slice(-limit).reverse();
}

/** 同触发类型的近期处理记录（few-shot 源：triggerKind 精确匹配优先，退而求 reasonCode） */
export function recentDecisionsOfKind(triggerKind: string, limit = 3): DecisionRecord[] {
  const list = load();
  const exact = list.filter((r) => r.triggerKind === triggerKind).slice(-limit);
  if (exact.length >= limit) return exact.reverse();
  // 同类不足 → 补充「吃醋语义相近」的记录（act 有实际动作的优先）
  const related = list
    .filter((r) => r.triggerKind !== triggerKind && r.act !== 'quiet')
    .slice(-(limit * 2))
    .reverse();
  return [...exact.reverse(), ...related].slice(0, limit);
}

/**
 * few-shot 注入块（决策 prompt 用）：近期同类处理记录——保持「他处事风格稳定」。
 * 注入规则（v6.4）：① 最多 3 条；② quiet/静默记录也展示（风格=不轻易打扰）；
 * ③ 结尾硬规则：同类事件的处理口径与近期保持一致（除非人设/记忆给出新理由）。
 */
export function decisionFewShotBlock(triggerKind?: string): string {
  if (typeof window === 'undefined') return '';
  let recs: DecisionRecord[];
  try {
    recs = triggerKind ? recentDecisionsOfKind(triggerKind, 3) : recentDecisions(3);
  } catch {
    return '';
  }
  const usable = recs.filter((r) => r.summary?.trim());
  if (usable.length === 0) return '';
  const fmt = (r: DecisionRecord) => {
    const t = new Date(r.at);
    const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    const sameDay = new Date().toDateString() === t.toDateString();
    const when = sameDay ? `今天 ${hhmm}` : `${t.getMonth() + 1}月${t.getDate()}日 ${hhmm}`;
    const basis = r.personaBasis ? `（人设依据：${r.personaBasis}）` : '';
    return `· ${when} [${r.reasonCode ? (REASON_CODE_LABELS[r.reasonCode as ReasonCode] ?? r.reasonCode) : r.chain}] 你${r.summary}${basis}`;
  };
  return [
    '【你近期对同类事件的处理记录（few-shot：你的处事风格必须前后一致）】',
    ...usable.map(fmt),
    '硬规则：同类事件的处理口径与上面这些保持一致——近期锁了就说明你确实会锁，近期只是嘴上说说就继续嘴上说说；性格不能这次一个样下次另一个样（除非记忆/新证据给了明确理由）。理由码 reasonCode 相同的事件尤其要保持同等力度。',
  ].join('\n');
}

// ---------------- dev 测试钩子 ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __decisionHistoryTest?: unknown };
  w.__decisionHistoryTest = { recentDecisions, recordDecision, decisionFewShotBlock, REASON_CODES };
}
