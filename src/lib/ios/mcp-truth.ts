/**
 * ============================================================================
 * 工具清单单一事实源·守卫层（v4.3 · 机主令「删了的 MCP 不许再进 AI 的嘴」）
 * ============================================================================
 *
 * 事实源：mcp-registry.ts（MCP_APPS + REMOVED_MCP_TERMS + MCP_TRUTH_VERSION）。
 * 本模块是它的「三个同步点」执行器：
 *
 * 【同步点a】删除 MCP → 同步清除 Memory 相关记忆
 *   purgeRemovedMcpMemory()：服务端知识图谱（/api/mcp-proxy purgeRemovedMcp）
 *   + 客户端记忆碎片（mem-frag:* 毒碎片软删 superseded）一次清完；
 *
 * 【同步点b】删除 MCP → 立即刷新系统提示工具清单并重置会话上下文
 *   站内本就每轮现场重建（buildPhoneTools / buildMcpDirectiveLines），清单下一轮即新；
 *   残留风险是「历史对话/记忆里的旧说法」——由 buildRemovedMcpTruthLines() 注入的
 *   「已删名单+作废声明」教学块覆盖（AI 明确知道旧对话提及的已删能力一律过时）；
 *
 * 【同步点c】校验器：AI 回复中提到的能力名必须真实存在
 *   detectRemovedMcpMention()：无否定语境地提及已删服务（假装在用/声称可用/谎报已办）
 *   → phone-tools 收尾拦截重生成（REMOVED_MCP_NUDGE 注入核验轮）。
 *
 * 话术规范（机主令）：用户要已删除的能力时，正确回应是「这个功能现在还没接上哦」，
 * 禁止编造「我去看看/里面挂着能用的」这类假装查过了的剧情。
 *
 * 版本同步：runMcpTruthSyncOnce() 对比 localStorage 版本戙5，注册表版本升级
 * （删/加 MCP 的代码变更）或开关变更后首次运行 → 自动执行同步点a+版本落盘。
 */

import { MCP_TRUTH_VERSION, REMOVED_MCP_TERMS, realMcpLabels } from './mcp-registry';

// ---------------- 版本戳 ----------------

const TRUTH_VERSION_KEY = 'mcp-truth-version';

/** 当前已落盘的版本（null = 首次运行/旧版本从未同步） */
function readLocalVersion(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(TRUTH_VERSION_KEY);
  } catch {
    return null;
  }
}

function writeLocalVersion(v: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TRUTH_VERSION_KEY, v);
  } catch {
    /* 隐私模式写入失败静默 */
  }
}

// ---------------- 检测器（同步点c核心） ----------------

/**
 * 否定豁免：同句出现这些词 = AI 在如实承认「没接上」（正确话术，放行）。
 * 「瑞幸现在还没接上哦」「跑腿功能暂不支持」都不算违规。
 */
const NEGATION_RE =
  /没接|未接|还没|没这|没有这|暂不|不支持|不存在|已删|删了|下线|关了|没开通|没开|办不到|没法|无法|不可用|用不了|没法用|不能帮|帮不了|做不到|没通道|没有通道|没这个功能/;

/**
 * 违规动作模式（同句出现 = AI 在假装拥有/使用已删能力）：
 *  A 可用性声称：里面/挂着/接了/能用/可以用/清单里有/工具里有…
 *  B 使用过程谎报：查了/搜了/翻了/看了看/点开/打开瞅/调了/下单了/订了/叫了/查到/搜到…
 *  C 承诺代办：帮你/给你 + 点/叫/查/订/买/送/找/搜/安排…
 *  D 已完成谎报：已/已经 + 发出/安排/下单/订好/叫好/办好/找好/查好…
 *  v4.4 补口癖（B站词接入后的机主实测口径）：「帮你找好了」「可以查到」「搜到了」
 *  「我去B站看看」——找/搜/查/看 的完成态、可用声称与「去XX看」句式同样入册。
 */
const VIOLATION_RES: RegExp[] = [
  /(里面|清单|工具|通道|能力)[^\n。！？]{0,10}(有|挂着|开着|接了|接入了?|能用|可以用)/,
  /能用|可以用|可以(查|看|搜|点|订|买|找|开)|支持(点|叫|查|订|买|送)/,
  /(查了|搜了|翻了|看了看|瞅了|看了|查了查|搜了搜|翻了翻|调了|挂了|连了|找好了|查好了|搜好了|看看)/,
  /(搜到|查到|找到|搜出来|查出来|搜到了|查到了|找到了)/,
  /(去|上|到)[^\n。！？]{0,10}(看|搜|找|逛|翻|点|瞅)/,
  /(点开|打开|进去|里面|里头)[^\n。！？]{0,6}(看|瞅|翻|逛|扫|瞄)/,
  /(下单了|订了|叫了|发去了|送去了|已经(发出|发出去了?|安排|下单|订好|叫好|办好|发去|找好|查好)|发出来了)/,
  /(帮你|给你|替你|这就|马上|立刻)[^\n。！？]{0,16}(点|叫|查|订|买|送|找|搜|安排|叫个|订个|点个|查个|找找|搜搜)/,
];

/**
 * 检测 AI 回复文本里对已删 MCP 的「幻觉提及」，返回命中的已删能力词。
 * 规则（防误杀三层）：
 *  1. 句子里没有 REMOVED_MCP_TERMS 词 → 不违规（正常聊天）；
 *  2. 有词但同句含否定豁免词（没接/暂不支持…）→ 不违规（正确话术）；
 *  3. 有词且同句命中违规动作模式 → 违规（假装在用/谎报已办/声称可用）。
 *  ——纯提及不动作（如转述用户喜好「你上次说想喝瑞幸」）不拦：那是人物事实不是工具谎报。
 */
export function detectRemovedMcpMention(text: string): string[] {
  const t = String(text || '');
  if (!t.trim()) return [];
  // 按句切分（。！？!?；;\n）——豁免与违规模式都在同句内判定，跨句不连坐
  const sentences = t.split(/[。！？!?；;\n]+/).filter((x) => x.trim());
  const hits: string[] = [];
  for (const sentence of sentences) {
    const snt = sentence.trim();
    if (!snt) continue;
    const terms = REMOVED_MCP_TERMS.filter((term) => snt.includes(term));
    if (terms.length === 0) continue;
    if (NEGATION_RE.test(snt)) continue; // 如实承认没接上 → 正确话术
    // 问句豁免（AI 转述/反问机主：「你看了热搜榜吗」不算谎报——谎报是陈述句）
    if (/[吗呢么]\s*$|[?？]\s*$/.test(snt)) continue;
    const violating = VIOLATION_RES.some((re) => re.test(snt));
    if (violating) {
      for (const term of terms) if (!hits.includes(term)) hits.push(term);
    }
  }
  return hits;
}

// ---------------- 教学注入（同步点b） ----------------

/** 已删能力教学块（buildMcpDirectiveLines 尾部注入——清单为准铁律的具体名单化） */
export function buildRemovedMcpTruthLines(): string[] {
  const labels = realMcpLabels();
  const removedSample = REMOVED_MCP_TERMS.slice(0, 12).join('/');
  return [
    `[已下线服务名单·工具注册表 ${MCP_TRUTH_VERSION}]`,
    `当前真实接入的 MCP 只有：${labels}。以下服务已彻底下线（工具不存在）：${removedSample}等。`,
    '- 已下线服务铁律：历史对话、记忆、旧卡片里出现过这些服务的说法一律过时作废——唯一事实是本轮 tools 清单。清单里没有 = 你没有这个能力。',
    '- 话术规范（机主令）：机主要已下线的功能时，如实回「这个功能现在还没接上哦」并说明暂不支持；绝不许编造查看过程（「我进去看了」「里面挂着能用的」「我挨个点开瞅了一眼」都是谎报——没有工具却描述使用过程是严重违规），也绝不许说「马上帮你叫/这就去查」然后办不到。',
  ];
}

/** 拦截重生成文案（收尾核验轮注入——命中幻觉提及时逼 AI 重写为如实话术） */
export function buildRemovedMcpNudge(hits: string[]): string {
  const labels = realMcpLabels();
  return `（系统核验·幻觉能力拦截：你刚才的回复里提到了「${hits.join('、')}」，但这些服务已经彻底下线，你没有任何对应工具——你刚才描述的使用/查看/代办过程都是编造的。当前真实接入的 MCP 只有：${labels}（以本轮 tools 清单为唯一事实）。请重新组织你的回复：机主要的功能如果不在清单里，就如实说「这个功能现在还没接上哦，暂时不支持」；清单里有的就真实调用对应工具完成。绝不许再描述使用已下线服务的过程，绝不许说「里面挂着/我去看看/帮你叫」这类没有工具支撑的剧情——如实说没接上不丢人，编造过程才是严重违规。）`;
}

// ---------------- Memory 清理（同步点a） ----------------

/** 记忆碎片毒模式：碎片短句里「已删词 + 系统状态语义」（工具/通道/可用/能点/能叫…）。
 *  「喜欢瑞幸」「常点生椰拿铁」是正常人物偏好——不含系统状态词，保留。 */
const FRAGMENT_POISON_RE =
  /(工具|通道|MCP|mcp|可用|能用|接了|接入|开通|挂着|会(用|调|点|叫|查|订)|能(点|叫|查|订|买|送|帮)|帮你(点|叫|查|订|买|送)|代(点|叫|买|查))/;

/** 客户端记忆碎片清理结果 */
export interface FragPurgeResult {
  scanned: number;
  purged: number;
}

/**
 * 清客户端记忆碎片（mem-frag:* 全账号扫描）：
 * 碎片 content 含已删词 + 系统状态语义 → 软删（supersededAt 标记，不再参与召回）。
 * 幂等：已标 supersededAt 的跳过；无命中零写入。
 */
async function purgePoisonFragments(): Promise<FragPurgeResult> {
  if (typeof window === 'undefined') return { scanned: 0, purged: 0 };
  const out: FragPurgeResult = { scanned: 0, purged: 0 };
  try {
    const { kvKeysByPrefix, kvGet, kvSet } = await import('./idb-kv');
    const keys = kvKeysByPrefix('mem-frag:');
    for (const key of keys) {
      const list = kvGet<Array<Record<string, unknown>>>(key);
      if (!Array.isArray(list) || list.length === 0) continue;
      out.scanned += 1;
      let dirty = false;
      for (const f of list) {
        if (typeof f?.content !== 'string') continue;
        if (f.supersededAt != null) continue;
        const content = f.content;
        const hitTerm = REMOVED_MCP_TERMS.some((t) => content.includes(t));
        if (!hitTerm) continue;
        if (!FRAGMENT_POISON_RE.test(content)) continue; // 人物偏好保留
        f.supersededAt = Date.now();
        f.supersededBy = 'mcp-truth-purge';
        dirty = true;
        out.purged += 1;
      }
      if (dirty) kvSet(key, list);
    }
  } catch {
    /* 清理失败：静默（下次版本同步重试），绝不影响聊天主链路 */
  }
  return out;
}

/** 同步点a 一次执行：服务端知识图谱 + 客户端记忆碎片（fire-and-forget 调用，内部全捕获） */
export async function purgeRemovedMcpMemory(): Promise<{ ok: boolean; text: string }> {
  // ① 服务端知识图谱
  let kgText = '';
  let ok = true;
  try {
    const res = await fetch('/api/mcp-proxy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'purgeRemovedMcp', terms: [...REMOVED_MCP_TERMS] }),
      signal: AbortSignal.timeout(30_000),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; text?: string } | null;
    ok = !!(data?.ok);
    kgText = data?.text || (ok ? '知识图谱清理完成。' : '知识图谱清理请求失败。');
  } catch (e) {
    ok = false;
    kgText = `知识图谱清理通道异常：${e instanceof Error ? e.message : String(e)}`;
  }
  // ② 客户端记忆碎片
  const frag = await purgePoisonFragments();
  const text = `${kgText}记忆碎片扫描 ${frag.scanned} 个联系人库，软删毒碎片 ${frag.purged} 条。`;
  return { ok, text };
}

// ---------------- 版本同步入口（启动/开关变更时触发） ----------------

let syncInflight = false;

/**
 * 工具清单版本同步（幂等）：
 * 本地版本 ≠ 注册表版本（注册表代码变更：删/加 MCP）→ 执行同步点a（清 Memory）+
 * 落盘新版本。开关变更（mcp-state.setMcpEnabled）也强制重跑一次（传 force=true）。
 * fire-and-forget：任何失败下次重试（失败不落盘版本）。
 */
export function runMcpTruthSyncOnce(force = false): void {
  if (typeof window === 'undefined') return;
  if (syncInflight) return;
  const local = readLocalVersion();
  if (!force && local === MCP_TRUTH_VERSION) return; // 版本一致：无需同步
  syncInflight = true;
  void (async () => {
    try {
      const r = await purgeRemovedMcpMemory();
      if (r.ok) writeLocalVersion(MCP_TRUTH_VERSION); // 成功才落盘（失败下次重试）
      if (!r.ok) console.warn('[mcp-truth] Memory 同步清理失败（下次重试）：', r.text);
    } finally {
      syncInflight = false;
    }
  })();
}
