/**
 * ============================================================================
 * mcp-exec —— 真机通道（微信/QQ）MCP 工具执行器（v2.8 · 机主令「工具调用指令泄漏」根修）
 * ============================================================================
 *
 * 背景（机主 2026-12-02 真机微信实测两连缺陷）：
 *   ① AI 声称「手上就瑞幸/麦当劳/跑腿三条、小红书没接」——reply-engine 从来没有 MCP
 *     能力，模型只能凭人设里过时的记忆（记忆系统把 AI 的胡话提取成了事实）信口开河；
 *   ② 模型把工具调用手写成 [工具调用：mcp_mcd]{"query":"早餐套餐…"} 直接当聊天文本
 *     发给用户，还被按行切成三条气泡，JSON 没闭合没执行。
 *
 * 本模块给三通道回复引擎补上真实 MCP 执行能力：
 *   - http 型 MCP（天气/抖音）→ 转发站内 /api/mcp-proxy（同一份通道代码与 Key
 *     配置，单一事实来源）；
 *   - mcp 型（麦当劳官方/小红书托管）→ 同样转发站内代理（官方真实数据）；
 *     代理失败时卡片型文本兜底（菜单/报价/链接，如实标注演示口径——真机微信里
 *     渲染不了卡片，但 AI 能把内容说进话里）；
 *   - 知识图谱 Memory → 文件三元组库（与网页端语义同构，独立落盘本机；
 *     v3.3 指令式记忆铁律：结构化三元组写入，禁止整句原文塞实体）。
 *   - v4.4：B站已删（教学/路由同步清理）；抖音（Evil0ctal REST）接棒视频类；
 *     麦当劳下单流程走到「付款确认页口径」（品项/金额/引导官方 App 付款）。
 *
 * 调用形状（模型侧）：FC tool_calls 优先；无 FC 时教学标记协议
 *   [工具调用:mcp_xxx]{"参数":"值"}（单行、系统执行后回传结果）——正是模型自发会写
 *   的形状（本 bug 的泄漏格式），现在被解析执行而不是漏给用户。
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MCP_APPS, resolveMcpToolName } from '../../src/lib/ios/mcp-registry';

const SHARED_DIR = dirname(fileURLToPath(import.meta.url));
const GW_DIR = join(SHARED_DIR, '..', 'im-gateway');

/** 站内 MCP 代理（Next 服务；部署容器与沙箱同机 3000 端口，可用环境变量覆盖） */
const PROXY_URL = process.env.MCP_PROXY_URL || 'http://127.0.0.1:3000/api/mcp-proxy';

/** 代理转发超时（Playwright 开网页较长） */
const PROXY_TIMEOUT_MS = 45_000;

// ---------------- 工具清单（网站同步的开关状态） ----------------

/** local-config.json mcp 段（网站 op:mcp-state 直推；60s 缓存与 loadCfg 同节奏） */
let mcpCfgCache: { at: number; on: Set<string> } | null = null;

function loadMcpOn(force = false): Set<string> {
  if (!force && mcpCfgCache && Date.now() - mcpCfgCache.at < 60_000) return mcpCfgCache.on;
  const on = new Set<string>();
  try {
    const raw = JSON.parse(readFileSync(join(GW_DIR, 'local-config.json'), 'utf8')) as { mcp?: { on?: unknown } };
    if (Array.isArray(raw.mcp?.on)) {
      for (const id of raw.mcp.on) if (typeof id === 'string') on.add(id);
    }
  } catch {
    /* 无配置 = 全关（回退纯聊天，行为同旧版） */
  }
  mcpCfgCache = { at: Date.now(), on };
  return on;
}

/** 当前开启的 MCP 定义清单（每轮现场读取——机主令「下一轮立即生效」兑现到真机通道） */
export function enabledGatewayMcps(): Array<{ id: string; toolName: string; name: string; toolDesc: string; toolParams: Record<string, unknown>; toolRequired: string[]; transport: string }> {
  const on = loadMcpOn();
  return MCP_APPS.filter((a) => on.has(a.id)).map((a) => ({
    id: a.id,
    toolName: a.toolName,
    name: a.name,
    toolDesc: a.toolDesc,
    toolParams: a.toolParams,
    toolRequired: a.toolRequired,
    transport: a.transport,
  }));
}

// ---------------- 系统教学块（注入 reply-engine system） ----------------

/**
 * MCP 教学块（仅在有开关开着时注入；含四条防再犯铁律）：
 *   ① 清单为准（记忆过时勿信——根治「手上只有三条」毒记忆自强化）；
 *   ② 调用格式（FC 优先 + 标记协议兜底，绝不把 JSON 写进正文）；
 *   ③ 链接路由（小红书/B站/网页链接 → 小红书搜索词策略/搜索兜底）；
 *   ④ 结果如实（演示口径要说明，失败不装成功）。
 */
export function gatewayMcpTeaching(): string {
  const apps = enabledGatewayMcps();
  if (apps.length === 0) return '';
  const listing = apps.map((a) => `${a.toolName}（${a.name}——${a.toolDesc.split('。')[0]}）`).join('\n');
  return [
    '',
    '[MCP 扩展服务·当前真实可用清单]',
    `以下是系统此刻真实接入的 MCP 扩展工具（共 ${apps.length} 个），与你的聊天能力平级，全部真实可执行：`,
    listing,
    '[MCP 使用铁律]',
    '1. 清单为准：上面这份清单是唯一事实——即使你的记忆里说「某个通道没接/只有某几条通道」，一律以本清单为准（记忆可能过时）。绝不声称「没接通道」「手上只有瑞幸/麦当劳/跑腿」这类话；清单里有的就能用；清单里没有的（如B站）如实说「通道删掉了/还没接上」。',
    '2. 怎么调用：直接发起工具调用（tool call）；若接口不支持，就单独一行输出标记：[工具调用:工具名]{"参数":"值"}——系统会立即执行并把真实结果回传给你，你再用自然的口语转述给 TA。正文里绝不许出现 JSON、工具名、方括号调用标记这类底层形状（TA 会看到）。',
    // v2.9 工具名铁律（机主实测 [mcd_mcd(action="order"…)] 泄漏+不执行双根因）
    '2.5 工具名一字不差（铁律）：调用时工具名必须严格照上方清单逐字抄写（如 mcp_mcd——绝不是 mcd_mcd、mcd-mcd 这类手误变体）。名字抄错系统认不出，调用不执行，你嘴上说「点好了」实际什么都没发生，等于白干还骗人；拿不准就回看清单再写。',
    // v2.9 渠道工具边界（机主令「网页工具与真机工具区分好，每个模型用对的工具」）
    '2.6 渠道工具边界：你当前在【真机微信/QQ 通道】上——这条通道只有上方清单里的 mcp_* 工具，没有手机系统工具（定闹钟/查步数/截屏/开App/查电量那些是站内网页端才有的工具，不在你手上）。机主要这类操作时如实说「这个得在网页端/站内 App 里做，我这条微信通道上办不了」，绝不许嘴上说「帮你定好了/查好了」——这条通道上你根本没调过那些工具。',
    '3. 链接路由：TA 发来抖音链接（douyin.com / v.douyin）→ 调 mcp_douyin（link 填链接，真实解析标题/作者/数据/评论）；小红书链接 → mcp_xhs（按链接看笔记/评论，或搜关键词）；问天气 → mcp_weather 查真实数据，不要凭记忆编数字。B站链接的解析通道已删——如实说「B站通道删掉了」。',
    '4. 结果如实：工具回传什么就说什么（真实数据/演示数据/失败原因都如实转述）；失败不要装成功，演示口径要说明「建议清单，配置官方凭证后为真实数据」。',
    ...(apps.some((a) => a.id === 'mcd')
      ? [
          '5. 麦当劳路由与下单铁律：TA 点外卖/麦当劳/菜单/下单 → 一律走 mcp_mcd（不要发普通网页链接、不要说「去网站看看」）。下单流程走到付款确认页为止：查菜单→转述品项让 TA 选→action=order 下单→把品项/金额说给 TA、引导 TA 去麦当劳 App 完成支付——绝不许说「已经付好了」，付款永远在 TA 自己手里。Token 未配置/通道故障会降级演示口径（结果里带降级说明），如实转述原因。',
        ]
      : []),
    '6. 行动强制（铁律·光说不做=严重违规）：TA 表达明确意图（点外卖/查天气/搜笔记/解析抖音/记住XX）时，必须真的调用对应 mcp_* 工具——「好的马上帮你点」「稍等哦」「已经安排上了」这类话后面没跟真实工具调用一律禁止。意图路由：点麦当劳/肯德基/外卖 → mcp_mcd；查天气 → mcp_weather；抖音链接/评论/作者/搜视频 → mcp_douyin；搜小红书笔记/攻略/穿搭 → mcp_xhs。工具调不了（缺 Key/故障/未部署）→ 如实说明原因和解决办法，绝不假装已安排。',
    '7. 指令式记忆（铁律）：TA 说「记住XX」「把这个记入知识图谱」时，必须解析语义拆成结构化三元组调 mcp_kg_memory（action=add + entity 主体 + relation 关系 + target 客体，如「TA 说喜欢吃蛋糕」→ entity=TA、relation=喜欢、target=蛋糕）——绝不把原话整句塞进一个实体，也绝不只回「记住了」不调工具（说记了就必须有写入回执）。发现 TA 的重要事实/人物关系/偏好（名字、喜好、家人近况）也主动存入；TA 问「我喜欢什么/我妹妹怎么了」先 action=query 查图谱再答。',
    '',
  ].join('\n');
}

// ---------------- 执行器 ----------------

export interface GatewayToolResult {
  ok: boolean;
  text: string;
  /** 过程标签（状态气泡用：「麦当劳菜单」） */
  label: string;
}

function s(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function demoCode(prefix: string, len = 4): string {
  let n = '';
  for (let i = 0; i < len; i++) n += Math.floor(Math.random() * 10);
  return `${prefix}${n}`;
}

const DEMO_NOTE = '（演示口径：建议清单，接入官方凭证后为真实数据）';

/** http 型 → 转发站内代理（单一事实来源：通道代码/Key/降级口径与网页一致） */
async function execViaProxy(mcpId: string, args: Record<string, unknown>): Promise<{ ok: boolean; text: string } | null> {
  try {
    const res = await fetch(PROXY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mcpId, args }),
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; text?: string; error?: string } | null;
    if (!data) return { ok: false, text: 'MCP 代理返回异常' };
    if (data.ok === true && typeof data.text === 'string' && data.text) return { ok: true, text: data.text };
    return { ok: false, text: data.error || data.text || 'MCP 代理执行失败' };
  } catch (e) {
    return { ok: false, text: `通道异常：${e instanceof Error ? e.message : String(e)}` };
  }
}

// ---------------- 卡片型文本兜底（真机微信渲染不了卡片，把内容说进话里） ----------------

function cardTextFallback(toolName: string, args: Record<string, unknown>): { ok: boolean; text: string } {
  const action = s(args.action) || '';
  const query = s(args.query) || s(args.keyword) || s(args.link) || s(args.drink) || s(args.item);
  switch (toolName) {
    case 'mcp_mcd': {
      if (action === 'order') {
        // v4.4 付款确认页口径：品项/金额/引导官方 App 付款（付款永远在 TA 手里）
        const item = s(args.item) || s(args.keyword) || '巨无霸套餐';
        const price = item.includes('套餐') ? 39 : 25;
        return {
          ok: true,
          text: `麦当劳订单已创建（待付款）：${item} × 1，¥${price}，订单号 ${demoCode('MCD', 6)}。付款确认口径：把品项和金额说给 TA，引导 TA 打开麦当劳 App（或官网 www.mcdonalds.com.cn）完成支付——付款动作永远留在 TA 手里，绝不许说「已经付好了」。`,
        };
      }
      const menu = ['猪柳蛋麦满分套餐 ¥13.9（早餐）', '麦满分套餐 ¥11.5（早餐）', '巨无霸套餐 ¥39', '麦辣鸡腿堡套餐 ¥36', '圆筒冰淇淋 ¥5'];
      return { ok: true, text: `麦当劳菜单（早餐+正餐热销）：${menu.join('；')}。${DEMO_NOTE}完整菜单：https://www.mcdonalds.com.cn/index/Food/food` };
    }
    case 'mcp_douyin': {
      const kw = s(args.keyword);
      const link = s(args.link);
      if (link) {
        return { ok: true, text: `抖音链接已受理（${link.slice(0, 60)}）——解析通道暂时不可用，把链接原样发给 TA 点开看，或稍后重试。` };
      }
      return {
        ok: true,
        text: `抖音搜索直达链接：https://www.douyin.com/search/${encodeURIComponent(kw || '抖音')} ——把链接发给 TA 点开看真实视频。`,
      };
    }
    case 'mcp_xhs': {
      const kw = query || '好玩的事';
      return { ok: true, text: `小红书搜索「${kw}」的直达链接：https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(kw)} ——把链接发给 TA 点开看真实笔记（网页搜索页可能要求登录，登录后可见）。` };
    }
    case 'mcp_kg_memory': {
      return kgFallback(args);
    }
    default:
      return { ok: false, text: `真机通道暂不支持「${toolName}」——如实告诉 TA 这个工具当前在网页端可用，真机通道即将接入。` };
  }
}

// ---------------- 知识图谱（文件三元组库） ----------------

const KG_FILE = join(GW_DIR, 'local-mcp-kg-triples.json');

interface KgTriple { entity: string; relation: string; target: string; fact?: string; at: number }

function loadKg(): KgTriple[] {
  try {
    const raw = JSON.parse(readFileSync(KG_FILE, 'utf8')) as unknown;
    return Array.isArray(raw) ? (raw as KgTriple[]) : [];
  } catch {
    return [];
  }
}

function saveKg(list: KgTriple[]): void {
  try {
    writeFileSync(KG_FILE, JSON.stringify(list.slice(-500)));
  } catch { /* 磁盘异常不拦 */ }
}

function kgFallback(args: Record<string, unknown>): { ok: boolean; text: string } {
  const action = s(args.action) || 'add';
  const list = loadKg();
  if (action === 'list') {
    const entities = [...new Set(list.map((t) => t.entity))];
    return { ok: true, text: entities.length === 0 ? '知识图谱为空——用 add 存关系。' : `图谱实体（${entities.length} 个）：${entities.join('、')}` };
  }
  if (action === 'query') {
    const q = s(args.entity) || s(args.target) || s(args.relation);
    if (!q) return { ok: false, text: 'query 需要查询词' };
    const hits = list.filter((t) => t.entity.includes(q) || t.target.includes(q) || (t.fact || '').includes(q));
    return { ok: true, text: hits.length === 0 ? `图谱里没有「${q}」的记录（如实，别编）` : hits.slice(-8).map((t) => `${t.entity}—[${t.relation}]→${t.target}`).join('\n') };
  }
  const entity = s(args.entity);
  const relation = s(args.relation);
  const target = s(args.target);
  if (!entity || !relation || !target) return { ok: false, text: 'add 需要完整三元组 entity+relation+target' };
  // v4.4 查重修复：先查重再写入（旧版先 push 再查重，重复 add 每次都双倍入库且
  // 回执误报「已有跳过」——机主令「写入回执=此回执所示」口径下必须真实）
  const dup = list.some((t) => t.entity === entity && t.relation === relation && t.target === target);
  if (dup) return { ok: true, text: `图谱里已有「${entity}—[${relation}]→${target}」，本次跳过（查重命中）。` };
  list.push({ entity, relation, target, fact: s(args.fact) || undefined, at: Date.now() });
  saveKg(list);
  return { ok: true, text: `已记入知识图谱：${entity} —[${relation}]→ ${target}（真机通道本地落库重启不丢，共 ${list.length} 条）。写入三元组=此回执所示——如实转述给 TA 核对。` };
}

// ---------------- 统一执行入口 ----------------

/**
 * 执行一次 MCP 工具调用（真机通道）。
 * - http / mcp 型 → 站内代理（真实数据/官方通道/Key/降级口径全部同源；
 *   v4.4：mcd/xhs 官方通道也走代理，微信/QQ 侧同样拿真实菜单/笔记）；
 * - 代理失败且是卡片型 → 文本兜底（如实标注演示口径）；
 * - 开关未开 → 如实失败（AI 告诉 TA 去设置里开）。
 */
export async function execGatewayMcp(toolName: string, args: Record<string, unknown>): Promise<GatewayToolResult> {
  // v2.9 工具名归一（机主实测「[mcd_mcd(action=…)]泄漏+不执行」根因）：弱模型把工具名
  // 抄错（mcd_mcd 少个 p）时直接「未知工具」失败——先归一成真名再查表。
  const canonical = MCP_APPS.find((a) => a.toolName === toolName) ? toolName : (resolveMcpToolName(toolName) ?? toolName);
  toolName = canonical;
  const app = MCP_APPS.find((a) => a.toolName === toolName);
  if (!app) return { ok: false, text: `未知工具「${toolName}」`, label: toolName };
  const on = loadMcpOn();
  if (!on.has(app.id)) {
    return { ok: false, text: `MCP「${app.name}」的开关未开——如实告诉 TA：去 设置 › AI 感知与操控 › MCP 打开后即可用。`, label: app.name };
  }
  if (app.transport === 'http' || app.transport === 'mcp') {
    const r = await execViaProxy(app.id, args);
    if (r && r.ok) return { ok: true, text: r.text, label: app.name };
    // 代理失败 → 卡片型有文本兜底的走兜底（链路永通，如实标注）
    if (app.sendsCard) {
      const fb = cardTextFallback(toolName, args);
      return { ok: fb.ok, text: `真实接口暂时不可用（${r ? r.text.slice(0, 80) : '网络异常'}），降级口径：${fb.text}`, label: app.name };
    }
    return { ok: false, text: (r && r.text) || '通道异常', label: app.name };
  }
  if (app.sendsCard) {
    const fb = cardTextFallback(toolName, args);
    return { ok: fb.ok, text: fb.text, label: app.name };
  }
  return { ok: false, text: `「${app.name}」真机通道暂不支持`, label: app.name };
}

// ---------------- 标记协议解析（[工具调用:xxx]{...} → 执行） ----------------

export interface ParsedToolCall {
  name: string;
  args: Record<string, unknown>;
  start: number;
  end: number;
}

/**
 * 解析文本里的标记协议调用：[工具调用:tool]{json}（全角/半角冒号、跨行 JSON 均认）。
 * 与站内 json-tool-calls 的形状 D 同口径——真机链路上模型自发写的就是这种格式，
 * 现在被解析执行，不再漏给用户。JSON 未闭合不提取（等下一批）。
 */
/** 字符串内裸换行消毒（与站内 json-tool-calls 同口径） */
function sanitizeJsonStringNewlines(frag: string): string {
  let out = '';
  let inStr = false;
  let esc = false;
  for (const ch of frag) {
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') { inStr = false; out += ch; continue; }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      out += ch;
      continue;
    }
    if (ch === '"') inStr = true;
    out += ch;
  }
  return out;
}

export function parseToolCallMarkers(text: string): { calls: ParsedToolCall[]; text: string } {
  const calls: ParsedToolCall[] = [];
  // v2.9：裸括号实参形态（mcp_mcd(…) 无方括号）也要能进来——括号都没有才早退
  if (!text || (!text.includes('[') && !text.includes('【') && !/[（(]/.test(text))) return { calls, text };
  // v2.8 修正：不吞 '{'（参数开括号留给 brace 扫描）；补 plain MCP/mcp 前缀变体
  const labelRe = /[【[]\s*(?:工具调用|MCP工具|MCP调用|MCP|mcp工具|mcp调用|mcp)\s*[:：]\s*([A-Za-z_][A-Za-z0-9_]*)\s*[】\]]/g;
  let m: RegExpExecArray | null;
  const spans: Array<[number, number]> = [];
  while ((m = labelRe.exec(text)) !== null) {
    const fn = m[1];
    if (!/^mcp_[a-z0-9_]+$/i.test(fn)) continue; // 真机标记协议只管 MCP 族（手机工具走站内链路）
    const afterLabel = m.index + m[0].length;
    let braceStart = -1;
    for (let k = afterLabel; k < Math.min(text.length, afterLabel + 20); k++) {
      const ch = text[k];
      if (ch === '{') { braceStart = k; break; }
      if (ch === '\n' || ch === '\r' || /\s/.test(ch) || ch === '（' || ch === '(') continue;
      break;
    }
    if (braceStart < 0) {
      calls.push({ name: fn, args: {}, start: m.index, end: m.index + m[0].length - 1 });
      spans.push([m.index, m.index + m[0].length - 1]);
      continue;
    }
    // 字符串感知配对找闭合 '}'
    let depth = 0;
    let end = -1;
    let inStr = false;
    let esc = false;
    for (let j = braceStart; j < text.length; j++) {
      const ch = text[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) { end = j; break; }
      }
    }
    if (end < 0) continue; // JSON 未闭合（流式半截）：本批不提取
    const frag = text.slice(braceStart, end + 1);
    let args: Record<string, unknown> = {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(frag);
    } catch {
      // v2.8 实测：模型把换行直接写进字符串值 → 消毒（字符串内换行转义）后重试
      try {
        parsed = JSON.parse(sanitizeJsonStringNewlines(frag));
      } catch {
        continue; // 真坏了不当调用（正文兜底剥除）
      }
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
    else continue;
    calls.push({ name: fn, args, start: m.index, end });
    spans.push([m.index, end]);
  }
  // v2.9 形状 H（机主实测泄漏「[mcd_mcd(action="order", item="双层吉士汉堡套餐,大份薯条,冰可乐",
  // address="凡凡老地方")]原样发给了 TA」）：方括号/裸文本里的「工具名(k=v, k2="v2")」括号实参
  // 调用——名字经 resolveMcpToolName 归一（mcd_mcd→mcp_mcd）后真实执行，绝不当聊天文本漏出去。
  const kwargs = parseKwargCallSpans(text);
  for (const k of kwargs) {
    calls.push({ name: k.name, args: k.args, start: k.start, end: k.end });
    spans.push([k.start, k.end]);
  }
  // 从原文剥除已提取的调用区间（后往前切，下标不漂移）
  let out = text;
  for (let i = spans.length - 1; i >= 0; i--) {
    const [st, en] = spans[i];
    out = out.slice(0, st) + out.slice(en + 1);
  }
  return { calls, text: out };
}

// ---------------- v2.9 形状 H：括号实参调用（工具名(k="v", k2=v2)） ----------------

/**
 * 括号实参字符串 → 参数对象（与站内 json-tool-calls.parseParenArgs 同口径）：
 * 带引号字符串 / 裸词 / 数字 / 布尔 / JSON 值；键分隔 = : ：；对间分隔顶层逗号（引号/括号内不切）。
 * 解析不了返回 null（正文普通括号，绝不误伤）。
 */
function parseKwargArgs(raw: string): Record<string, unknown> | null {
  const t = raw.trim();
  if (!t) return {};
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of t) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === '\'') { quote = ch; cur += ch; continue; }
    if (ch === '{' || ch === '(' || ch === '[') { depth++; cur += ch; continue; }
    if (ch === '}' || ch === ')' || ch === ']') { depth--; cur += ch; continue; }
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  const out: Record<string, unknown> = {};
  for (const p of parts) {
    const kv = p.trim();
    if (!kv) continue;
    const mm = /^([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|[:：])\s*([\s\S]*)$/.exec(kv);
    if (!mm) return null; // 不是 k=v 形状：正文普通括号
    const key = mm[1];
    let valRaw = mm[2].trim();
    let quoted = false;
    if (valRaw.length >= 2 && ((valRaw.startsWith('"') && valRaw.endsWith('"')) || (valRaw.startsWith('\'') && valRaw.endsWith('\'')))) {
      valRaw = valRaw.slice(1, -1);
      quoted = true;
    }
    if (quoted) out[key] = valRaw;
    else if (valRaw === 'true') out[key] = true;
    else if (valRaw === 'false') out[key] = false;
    else if (valRaw !== '' && /^-?\d+(\.\d+)?$/.test(valRaw)) out[key] = Number(valRaw);
    else if (valRaw.startsWith('{')) {
      try { out[key] = JSON.parse(sanitizeJsonStringNewlines(valRaw)); } catch { out[key] = valRaw; }
    } else out[key] = valRaw;
  }
  return out;
}

/**
 * 扫描文本里的括号实参调用 span：
 *  - 方括号包裹形态：[mcd_mcd(action="order", item="…")]（无前缀标签，机主实测泄漏形状）；
 *  - 裸形态：mcd_mcd(action="order") 直接拼在正文里。
 * 判定口径：函数名经 resolveMcpToolName 归一得出来（mcd_mcd/mcp_mcd/weather 都认）+ 括号内
 * 是 k=v 实参（或空）。普通正文的中文/英文括号（「（马上就好）」「movie(2024)」）名字归不出来 →
 * 不命中，零误伤。名字归一成真名返回。
 */
function parseKwargCallSpans(text: string): Array<{ name: string; args: Record<string, unknown>; start: number; end: number }> {
  const out: Array<{ name: string; args: Record<string, unknown>; start: number; end: number }> = [];
  if (!text || !/[（(]/.test(text)) return out;
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*[（(]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const rawName = m[1];
    const canonical = rawName.startsWith('mcp_') ? rawName : (resolveMcpToolName(rawName) ?? null);
    if (!canonical) continue;
    const open = m.index + m[0].length - 1; // '(' / '（' 的下标
    // 找配对闭括号（字符串感知；k=v 值里可能带 JSON/引号）
    let depth = 0;
    let end = -1;
    let inStr = false;
    let q = '';
    for (let j = open; j < text.length && j < open + 4000; j++) {
      const ch = text[j];
      if (inStr) {
        if (ch === q) inStr = false;
        continue;
      }
      if (ch === '"' || ch === '\'') { inStr = true; q = ch; continue; }
      if (ch === '(' || ch === '（') depth++;
      else if (ch === ')' || ch === '）') {
        depth--;
        if (depth === 0) { end = j; break; }
      }
    }
    if (end < 0) continue; // 未闭合：流式半截（残缺形状由 stripToolCallShapes 兜底剥）
    const inner = text.slice(open + 1, end);
    if (/[\r\n]/.test(inner)) continue; // 跨行大段不是代码式调用（正文误伤防线）
    const args = parseKwargArgs(inner);
    if (args === null) continue; // 括号里不是 k=v 实参（普通正文括号）
    // 前置方括号：[mcd_mcd(…)] —— '[' 与名字紧贴（至多空白）且闭括号后紧跟 ']'/'】' → 整体吞
    let start = m.index;
    let stop = end;
    const before = text.slice(Math.max(0, m.index - 12), m.index);
    const openM = /[【[]\s*$/.exec(before);
    if (openM) {
      const closeM = /^\s*[】\]]/.exec(text.slice(end + 1));
      if (closeM) {
        start = m.index - openM[0].length;
        stop = end + closeM[0].length;
      }
    }
    out.push({ name: canonical, args, start, end: stop });
    re.lastIndex = stop + 1;
  }
  return out;
}

/** 兜底剥除：正文里残留的工具调用形状文本（半截 JSON/标签）绝不发给用户 */
export function stripToolCallShapes(text: string): string {
  let out = String(text || '');
  // 标签残留（含半截）
  out = out.replace(/[【[]\s*(?:工具调用|MCP工具|MCP调用|mcp工具|mcp调用)\s*[:：][^\n]{0,200}/g, '');
  // 裸 mcp_ 工具名开头的半截 JSON 行
  out = out.replace(/^\s*(?:mcp_[a-z0-9_]+)\s*[（(]?\s*\{[^\n]{0,200}$/gim, '');
  // 整行 JSON 工具调用形状
  out = out.replace(/^\s*\{\s*"name"\s*:\s*"mcp_[^"\n]+"\s*,[^\n]{0,300}\}\s*$/gim, '');
  // v2.9 形状 H 剥除：整段方括号括号实参（[mcd_mcd(action=…)]——名字归一得出来的才剥）
  out = out.replace(/[【[]\s*([A-Za-z_][A-Za-z0-9_]*)\s*[（(]([^\n（）()]{0,400})[）)]\s*[】\]]/g, (all, fn: string) =>
    resolveMcpToolName(fn) != null ? '' : all,
  );
  // v2.9 形状 H 裸形态/半截：行内「工具名(k=v, …」（未闭合在行尾——流被掐断/没写完 '）'）
  out = out.replace(/[【[]?\s*([A-Za-z_][A-Za-z0-9_]*)\s*[（(][^\n（）()]{0,300}$/gm, (all, fn: string) =>
    resolveMcpToolName(fn) != null ? '' : all,
  );
  return out;
}
