'use client';

/**
 * ============================================================================
 * v2.9 工具意图路由（机主令「动态路由（加权，非硬过滤）」）
 * ============================================================================
 *
 * 背景（「配置 21 个 MCP 但 AI 声称只有 3 个通道」排查定调）：
 *  - v2.8.1 已根修毒记忆；v2.9 补齐可观测（fcRequest 常驻 [tools] 日志）与动态路由。
 *  - 实测工具全量注册（网页 67 / 真机 88，含 21 个 mcp_*），无任何截断。
 *
 * 三条铁律（机主令原文口径）：
 *  1. 默认每轮【全量注入】全部工具——buildPhoneTools 恒全量，零 slice/filter；
 *  2. 前端轻量意图识别【仅做排序】：识别到链接/外卖/地图等意图时，相关工具排到
 *     数组前面（模型注意力前置，弱模型对数组头部工具命中率显著更高），绝不删除
 *     任何工具——排序是加权，不是过滤；
 *  3. 仅当模型【确认因工具数过多出错】（上游 4xx 且错误文本点名 tools/functions
 *     超限）才启用降级：只保留意图相关 Top5 + 兜底规则（链接类消息必须携带全部
 *     平台解析工具，永不因路由被过滤）。降级开关服务端可配（AppConfig 'mcpRouting'：
 *     auto=报错才降级（默认）/ on=强制降级 / off=永不降级），带 10 分钟自动恢复。
 *
 * 与 FC_UNSUPPORTED 的分工：那是「上游不支持 FC」的熔断；本模块是「上游支持 FC 但
 * 工具数超限」的降级——两者互不干扰，降级永不吞掉工具能力本身。
 */

/** 与 phone-tools.PhoneToolDef 结构同构（type-only 依赖，避免运行时循环引用） */
export interface RoutableTool {
  type: 'function';
  function: { name: string; description?: string; parameters?: unknown };
}

// ---------------- 意图清单（轻量正则，只排序不过滤） ----------------

/**
 * 意图 → 相关工具（数组顺序 = 优先级顺序）。
 * 链接类意图放最前：发链接解析是「AI 声称没有通道」的重灾区。
 */
const INTENT_RULES: Array<{ re: RegExp; tools: string[] }> = [
  // ---- 平台链接（用户贴链接让 AI 解析——必调对应解析工具） ----
  // v4.4：B站 MCP 已删（bilibili/b23 不再路由）；抖音链接 → mcp_douyin 解析；小红书链接 → mcp_xhs
  { re: /douyin\.com|iesdouyin\.com|v\.douyin|抖音/i, tools: ['mcp_douyin'] },
  { re: /xhslink\.com|xiaohongshu\.com|小红书/i, tools: ['mcp_xhs'] },
  // ---- 点餐 ----
  { re: /外卖|麦当劳|肯德基|汉堡|巨无霸|麦辣|点餐|想吃|巨无霸|麦乐鸡/i, tools: ['mcp_mcd'] },
  // ---- 天气 ----
  { re: /天气|下雨|气温|几度|降温|冷不冷|带什么衣服/i, tools: ['mcp_weather'] },
  // ---- 视频（v4.4：B站删后视频意图路由抖音） ----
  { re: /视频|教程|动漫|追番|无聊|好看/i, tools: ['mcp_douyin'] },
];

/** 消息里是否带链接（降级兜底规则的判定：链接类消息必带全部平台解析工具） */
export function hasLinkIntent(userText: string): boolean {
  return /https?:\/\/\S+|xhslink\.com|b23\.tv|v\.douyin\.com|douyin\.com/i.test(userText || '');
}

/**
 * 意图加权排序（纯函数·只排序不过滤）：
 * 命中意图的相关工具稳定分区到数组头部（按意图优先级），其余保持原顺序。
 * 返回数组长度恒等于输入长度——绝不因路由丢工具。
 */
export function reorderToolsByIntent<T extends RoutableTool>(tools: T[], userText: string): T[] {
  if (!tools || tools.length === 0) return tools;
  const text = userText || '';
  if (!text) return tools;
  // 按规则顺序收集加权工具名（去重，先到先得）
  const boosted: string[] = [];
  for (const rule of INTENT_RULES) {
    if (!rule.re.test(text)) continue;
    for (const name of rule.tools) {
      if (!boosted.includes(name)) boosted.push(name);
    }
  }
  if (boosted.length === 0) return tools;
  const head = boosted
    .map((name) => tools.find((t) => t.function?.name === name))
    .filter((t): t is T => Boolean(t));
  const rest = tools.filter((t) => !boosted.includes(t.function?.name ?? ''));
  const out = [...head, ...rest];
  // 防御：分区逻辑保证不丢；异常时原样返回
  return out.length === tools.length ? out : tools;
}

// ---------------- 降级（仅模型确认工具数过多出错时启用） ----------------

/** 链接类消息降级时必带的解析工具（v4.4：抖音/小红书接棒，B站已删） */
export const PLATFORM_PARSER_TOOLS = ['mcp_douyin', 'mcp_xhs'] as const;

/** 降级保留的意图相关工具数上限（机主令：Top5） */
const DEGRADE_TOP_N = 5;

/**
 * 降级裁剪（机主令原文：只保留意图相关 Top5 + 兜底规则）：
 * - 意图相关 Top5（无意图时取数组头部 5 个核心工具兜底，保证链路不空）；
 * - 链接类消息 → 额外并集全部平台解析工具（xiaohongshu/bilibili/search），
 *   永不因路由被过滤；
 * 仅在 applyToolRouting 判定需要降级时才会调用，正常路径永不执行。
 */
export function degradeTools<T extends RoutableTool>(tools: T[], userText: string): T[] {
  if (!tools || tools.length === 0) return tools;
  const boosted: string[] = [];
  for (const rule of INTENT_RULES) {
    if (!rule.re.test(userText || '')) continue;
    for (const name of rule.tools) {
      if (!boosted.includes(name)) boosted.push(name);
    }
  }
  const keep = new Set<string>(boosted.slice(0, DEGRADE_TOP_N));
  if (keep.size === 0) {
    // 无意图：数组头部 5 个当核心兜底（其余工具这轮缺席，10 分钟后自动恢复全量）
    for (const t of tools.slice(0, DEGRADE_TOP_N)) keep.add(t.function?.name ?? '');
  }
  if (hasLinkIntent(userText)) {
    for (const name of PLATFORM_PARSER_TOOLS) keep.add(name);
  }
  const out = tools.filter((t) => keep.has(t.function?.name ?? ''));
  return out.length > 0 ? out : tools.slice(0, DEGRADE_TOP_N);
}

// ---------------- 工具数超限熔断（模型确认报错才置位） ----------------

const TOOLS_OVERLOAD_TTL_MS = 10 * 60 * 1000;
let toolsOverloadUntil = 0;

/**
 * 「模型确认因工具数过多出错」的文本判定（机主令：仅当模型确认出错才降级）：
 * 上游错误同时命中 ①工具类关键词 ②超限类关键词（中英文）。
 */
export function looksLikeToolsOverloadError(status: number, errText: string): boolean {
  const t = (errText || '').slice(0, 600);
  if (!t) return false;
  const toolWord = /tool|function|工具|函数/i.test(t);
  const limitWord = /(too\s*many|limit|maximum|max\b|exceed|exceeded|not\s*supported|unsupported|过多|超限|上限|数量)/i.test(t);
  return (status === 400 || status === 413 || status === 422 || status === 501) && toolWord && limitWord;
}

/** 标记「当前上游确认工具数超限」——此后 10 分钟内走降级注入，到点自动恢复全量 */
export function markToolsOverload(): void {
  toolsOverloadUntil = Date.now() + TOOLS_OVERLOAD_TTL_MS;
  console.warn('[tools] 上游确认工具数超限——切换降级注入（意图Top5+平台解析兜底，10分钟后自动恢复全量）');
}

/** 熔断是否生效中（含手工复位口） */
export function isToolsOverloaded(): boolean {
  return Date.now() < toolsOverloadUntil;
}

/** 手工复位（诊断/开关切回后立即恢复全量） */
export function resetToolsOverload(): void {
  toolsOverloadUntil = 0;
}

// ---------------- 服务端可配降级开关（AppConfig 'mcpRouting'） ----------------

export type ToolsRoutingMode = 'auto' | 'on' | 'off';

const ROUTING_CACHE_TTL_MS = 60_000;
let routingCache: { at: number; mode: ToolsRoutingMode } | null = null;

/** 读取服务端降级开关（60s 缓存；接口失败按默认 auto 处理，绝不阻塞聊天主链路） */
export async function getToolsRoutingMode(): Promise<ToolsRoutingMode> {
  if (routingCache && Date.now() - routingCache.at < ROUTING_CACHE_TTL_MS) return routingCache.mode;
  let mode: ToolsRoutingMode = 'auto';
  try {
    const res = await fetch('/api/mcp-proxy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'getRouting' }),
      signal: AbortSignal.timeout(3000),
    });
    const data = (await res.json()) as { ok?: boolean; routing?: { degrade?: string } };
    const d = data?.routing?.degrade;
    if (data?.ok && (d === 'auto' || d === 'on' || d === 'off')) mode = d;
  } catch {
    /* 网络失败：默认 auto */
  }
  routingCache = { at: Date.now(), mode };
  return mode;
}

/** 强刷缓存（设置页改开关后立即生效用） */
export function invalidateRoutingCache(): void {
  routingCache = null;
}

// ---------------- 统一入口 ----------------

/**
 * 应用工具路由（runPhoneToolRound / web-agent 每轮构建请求前调用）：
 * 1. 恒全量 + 意图加权排序（加权，非硬过滤）；
 * 2. 服务端开关 off → 永不降级；on → 强制降级；auto（默认）→ 仅上游确认工具数
 *    超限（熔断生效中）才降级；
 * 3. 降级口径：意图 Top5 + 链接类消息必带全部平台解析工具。
 */
export async function applyToolRouting<T extends RoutableTool>(tools: T[], userText: string): Promise<T[]> {
  if (!tools || tools.length === 0) return tools;
  const ordered = reorderToolsByIntent(tools, userText);
  const mode = await getToolsRoutingMode();
  const needDegrade = mode === 'on' || (mode === 'auto' && isToolsOverloaded());
  if (!needDegrade) return ordered;
  const degraded = degradeTools(ordered, userText);
  console.log(
    `[tools] 降级注入（服务端开关=${mode}）：全量 ${tools.length} → 保留 ${degraded.length}（${degraded.map((t) => t.function?.name).join(',')}）`,
  );
  return degraded;
}
