'use client';

/**
 * 计数一致性（v6.6 count-integrity）——「防嘴演校验」真正落地。
 *
 * 机主令（Bug：我没点被锁的应用，AI 却说我点了 2 次；抖音 18 次同款病）：
 * AI 说的次数必须对得上系统真实计数——对不上就重生成；重生成还不行就确定性纠数。
 * 之前定过这条但没真正落地，本版三段式落地：
 * ① Grounding（事前）：把「本轮唯一可信计数」注入 system（次数只能引用这里的数字）；
 * ② 校验+重生成（事后）：生成完提取「点了/开了/玩了 X 次」类断言，与真实计数比对，
 *    对不上 → 带纠错注记重生成一次（llm 回调由调用方注入——本模块不依赖上层防环）；
 * ③ 兜底纠数（最后防线）：重生成仍嘴演 → 确定性改写（把假数字换成真数字；真数为 0
 *    时把断言改成疑问句式），绝不把假数字送到机主眼前。
 *
 * 真实计数口径（与 app-awareness v6.6 同源）：
 * - App 打开次数：近 1 小时机主「主动打开」（passive 剔除 + 3 秒去抖）；
 * - 被锁 App 尝试次数：webLockAttemptCount（只认机主真实点击 + 3 秒去抖）；
 * - 没有数据的应用 = 没有证据 → 断言任何次数都算嘴演。
 *
 * 依赖方向：只静态依赖 app-awareness / web-app-lock / global-singletone（低层，
 * 被 jealousy-lock / proactive-msg 引用无环）；LLM 调用方注入。
 */

import { getAppAwarenessSnapshot, KNOWN_APP_NAMES } from './app-awareness';
import { getWebFrozenMap, webLockAttemptCount, WEB_LOCK_APPS } from './web-app-lock';

/* ---------------- 真实计数事实 ---------------- */

export interface CountFact {
  /** 应用中文名（断言匹配用） */
  label: string;
  /** 近 1 小时机主主动打开次数 */
  opens: number;
  /** AI/系统被动拉起次数（不算机主头上） */
  passiveOpens: number;
  /** 被锁 App 的尝试打开次数（未锁 = 0） */
  lockAttempts: number;
  /** 是否被锁定 */
  locked: boolean;
}

/** 包名 → 中文名（web 锁名单 + 常用应用 + 感知快照兜底） */
const PKG_LABEL = new Map<string, string>([
  ...WEB_LOCK_APPS.map((a) => [a.pkg, a.name] as [string, string]),
  ...Object.entries(KNOWN_APP_NAMES),
]);

/** 收集「当前一切可被断言次数」的真实事实（同步读，注入/校验共用） */
export function trueCountFacts(): CountFact[] {
  if (typeof window === 'undefined') return [];
  const out: CountFact[] = [];
  const seen = new Map<string, CountFact>();
  try {
    const snap = getAppAwarenessSnapshot();
    for (const r of snap.recentApps) {
      seen.set(r.pkg, {
        label: r.label || PKG_LABEL.get(r.pkg) || r.pkg,
        opens: r.opens,
        passiveOpens: r.passiveOpens,
        lockAttempts: 0,
        locked: false,
      });
    }
  } catch {
    /* 感知快照失败：仍有锁尝试计数可用 */
  }
  try {
    const frozen = getWebFrozenMap();
    for (const [pkg, rec] of Object.entries(frozen)) {
      const attempts = webLockAttemptCount(pkg);
      const label = PKG_LABEL.get(pkg) || pkg;
      const prev = seen.get(pkg);
      if (prev) {
        prev.lockAttempts = attempts;
        prev.locked = true;
      } else {
        seen.set(pkg, { label, opens: 0, passiveOpens: 0, lockAttempts: attempts, locked: true });
      }
      void rec;
    }
  } catch {
    /* 冻结表失败：只剩打开次数 */
  }
  out.push(...seen.values());
  return out;
}

/** 事实的「TA 主动干的次数」（锁定的看尝试次数，没锁的看主动打开次数） */
function activeCountOf(f: CountFact): number {
  return f.locked ? f.lockAttempts : f.opens;
}

/* ---------------- ① Grounding（事前注入） ---------------- */

/**
 * 本轮唯一可信计数块（注入 system / user prompt）：列出全部有数据的应用的真实次数
 * + 硬规则（次数只能引用这里；没列出的应用没有数据，不许说次数）。无数据返回 ''。
 */
export function buildCountGroundingBlock(): string {
  const facts = trueCountFacts();
  if (facts.length === 0) return '';
  const lines = facts.map((f) => {
    const label = f.locked ? `被你锁住的${f.label}` : f.label;
    const cnt = activeCountOf(f);
    const passive = f.passiveOpens > 0 ? `（另有${f.passiveOpens}次是你自己/系统拉起的，不算TA主动）` : '';
    return `- ${label}：TA ${f.locked ? `试图打开被拦了${cnt}次` : `主动打开了${cnt}次`}${passive}`;
  });
  return [
    '【本轮唯一可信计数（系统实时计算）】',
    ...lines,
    '规则：你要说「TA点了几次/开了几次/玩了多久」这类次数时，只能用上面的真实数字；上面没列出的应用你没有任何数据，绝不能凭感觉编一个次数（包括「好几次」「都第N次了」这种模糊量词也必须与真实数字相符——数字为0就别提次数）。',
  ].join('\n');
}

/* ---------------- ② 断言提取与校验 ---------------- */

export interface CountClaimIssue {
  /** 命中的断言原句（纠数/重生成定位用） */
  claim: string;
  /** AI 声称的次数 */
  claimed: number;
  /** 真实次数（null = 无数据却断言） */
  truth: number | null;
  /** 涉及的应用名 */
  label: string;
}

/**
 * 「X 了 N 次」断言模式：捕获应用语境 + 次数。只校验语境里能匹配到已知应用名的断言
 * （「问了你三次」这类无应用语境的不碰——防误伤）。
 */
const CLAIM_RE = /([^\n。！？!?，,;；]{0,28}?)(点|打开|开|进|玩|刷|看|碰|试|碰了|动了)(了|过)([^\n。！？!?，,;；]{0,22}?)([0-9]{1,4}|[一二两三四五六七八九十]{1,3})\s*次/g;

/** 中文数字转阿拉伯（一到九十九） */
function zhNum(s: string): number | null {
  if (/^[0-9]+$/.test(s)) return Number(s);
  const digit: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (s === '十') return 10;
  const m = s.match(/^([一二两三四五六七八九])?十?([一二两三四五六七八九])?$/);
  if (!m) return null;
  const tens = m[1] ? digit[m[1]] : s.includes('十') ? 1 : 0;
  const ones = m[2] ? digit[m[2]] : 0;
  if (!s.includes('十')) return ones || null;
  return tens * 10 + ones;
}

/** 提取文本里的次数断言并校验（issues 空 = 干净） */
export function findFabricatedCounts(text: string): CountClaimIssue[] {
  const facts = trueCountFacts();
  if (facts.length === 0) return [];
  const issues: CountClaimIssue[] = [];
  const t = text ?? '';
  let m: RegExpExecArray | null;
  CLAIM_RE.lastIndex = 0;
  while ((m = CLAIM_RE.exec(t)) !== null) {
    const context = `${m[1]}${m[4]}`;
    const claimed = zhNum(m[5]);
    if (claimed === null || claimed === 0) continue;
    // 语境匹配应用：命中已知应用名才校验（防误伤无关断言）
    const fact = facts.find((f) => f.label && context.includes(f.label));
    if (!fact) continue;
    const truth = activeCountOf(fact);
    if (claimed !== truth) {
      issues.push({ claim: m[0], claimed, truth, label: fact.label });
    }
  }
  return issues;
}

/* ---------------- ③ 兜底纠数（确定性改写） ---------------- */

/**
 * 把假数字改成真数字（最后防线，重生成失败后用）：
 * - 真实次数 > 0：直接替换数字；
 * - 真实次数 = 0：把断言改成疑问句（「你是不是又去点X了」）——绝不能保留「你点了N次」。
 */
export function sanitizeCountClaims(text: string): string {
  const issues = findFabricatedCounts(text);
  if (issues.length === 0) return text;
  let out = text;
  for (const it of issues) {
    if (it.truth !== null && it.truth > 0) {
      out = out.replace(it.claim, it.claim.replace(/([0-9]{1,4}|[一二两三四五六七八九十]{1,3})\s*次/, `${it.truth}次`));
    } else {
      // 真数为 0：整句改成疑问口径（不指控）
      out = out.replace(it.claim, `是不是又想碰${it.label}了`);
    }
  }
  return out;
}

/* ---------------- ②b 校验 + 重生成包装（LLM 调用方注入） ---------------- */

/**
 * 生成→校验→（嘴演则）带纠错重生成一次→（仍嘴演则）确定性纠数。
 * llm(system, user) 由调用方注入（proactive-msg callLlmTwoTier / jealousy callJealousyLlm），
 * 本模块不依赖上层防环。返回最终安全文本。
 */
export async function generateWithCountIntegrity(
  llm: (system: string, user: string) => Promise<string>,
  system: string,
  user: string,
  opts?: { maxRegen?: number },
): Promise<string> {
  const maxRegen = opts?.maxRegen ?? 1;
  let text = (await llm(system, user)) ?? '';
  for (let i = 0; i < maxRegen; i++) {
    const issues = findFabricatedCounts(text);
    if (issues.length === 0) return text;
    // 纠错注记：把真实计数塞回去，明确指出上一版哪里编了
    const facts = buildCountGroundingBlock() || '（当前没有任何应用使用/锁定数据——TA 没点过任何被锁应用）';
    const wrong = issues.map((x) => `「${x.claim}」（你说的${x.claimed}次）`).join('；');
    const fixNote = [
      `【数字纠错——必须重写】你上一版回复里的次数断言与系统真实数据不符：${wrong}。`,
      facts,
      '重写你的回复：除内容按真实数字修正外，语气、人设、句式保持一致；没有数据的应用绝对不要提次数；真实次数为 0 就不要用「点了X次」这种说法。',
    ].join('\n');
    const retry = (await llm(`${system}\n\n${fixNote}`, user)) ?? '';
    if (retry.trim()) text = retry;
    const still = findFabricatedCounts(text);
    if (still.length === 0) return text;
  }
  // 重生成后仍有嘴演 → 确定性纠数（绝不放行假数字）
  return sanitizeCountClaims(text);
}

/* ---------------- dev 测试钩子（仅 dev） ---------------- */

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __countIntegrityTest?: unknown };
  w.__countIntegrityTest = { trueCountFacts, buildCountGroundingBlock, findFabricatedCounts, sanitizeCountClaims };
}
