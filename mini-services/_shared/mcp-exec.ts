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
 *   - http 型 MCP（天气/热搜/快递/汇率/12306/B站/AIHOT/搜索/高德/Playwright/百度/腾讯
 *     地图）→ 转发站内 /api/mcp-proxy（同一份通道代码与 Key 配置，单一事实来源）；
 *   - 卡片型 MCP（瑞幸/麦当劳/跑腿/小红书/微信读书/滴答…）→ 服务端文本兜底（菜单/
 *     报价/链接，如实标注演示口径——真机微信里渲染不了卡片，但 AI 能把内容说进话里）；
 *   - 知识图谱 Memory → 文件三元组库（与网页端语义同构，独立落盘本机）。
 *
 * 调用形状（模型侧）：FC tool_calls 优先；无 FC 时教学标记协议
 *   [工具调用:mcp_xxx]{"参数":"值"}（单行、系统执行后回传结果）——正是模型自发会写
 *   的形状（本 bug 的泄漏格式），现在被解析执行而不是漏给用户。
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MCP_APPS } from '../../src/lib/ios/mcp-registry';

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
 *   ③ 链接路由（小红书/B站/网页链接 → mcp_playwright 读正文）；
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
    '1. 清单为准：上面这份清单是唯一事实——即使你的记忆里说「某个通道没接/只有某几条通道」，一律以本清单为准（记忆可能过时）。绝不声称「没接通道」「手上只有瑞幸/麦当劳/跑腿」这类话；清单里有的就能用。',
    '2. 怎么调用：直接发起工具调用（tool call）；若接口不支持，就单独一行输出标记：[工具调用:工具名]{"参数":"值"}——系统会立即执行并把真实结果回传给你，你再用自然的口语转述给 TA。正文里绝不许出现 JSON、工具名、方括号调用标记这类底层形状（TA 会看到）。',
    '3. 链接路由：TA 发来小红书/B站/微信读书/任意网页链接想让你看 → 调 mcp_playwright（参数 url）提取正文；问「附近有什么/怎么去」→ mcp_amap；问天气/热搜/快递/汇率/车票 → 对应工具查真实数据，不要凭记忆编数字。',
    '4. 结果如实：工具回传什么就说什么（真实数据/演示口径/失败原因都如实转述）；失败不要装成功，演示口径要说明「建议清单，配置官方凭证后为真实数据」。',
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
  const query = s(args.query) || s(args.keyword) || s(args.drink) || s(args.item);
  switch (toolName) {
    case 'mcp_luckin': {
      if (action === 'order') {
        const drink = s(args.drink) || '生椰拿铁';
        const price = drink.includes('生椰') || drink.includes('厚乳') || drink.includes('椰云') ? 18 : 15;
        return { ok: true, text: `瑞幸订单（演示口径）：${drink} × 1，¥${price}，取餐码 ${demoCode('Q', 4)}。真机通道暂不能发卡片——把订单说给 TA 听，真实下单走瑞幸 App。` };
      }
      const menu = ['生椰拿铁 ¥18 · 招牌', '厚乳拿铁 ¥15', '椰云拿铁 ¥18', '丝绒拿铁 ¥16', '橙C美式 ¥13'];
      return { ok: true, text: `瑞幸菜单（${menu.length} 款热销）：${menu.join('；')}。${DEMO_NOTE}` };
    }
    case 'mcp_mcd': {
      if (action === 'order') {
        const item = s(args.item) || '巨无霸套餐';
        const price = item.includes('套餐') ? 39 : 25;
        return { ok: true, text: `麦当劳订单（演示口径）：${item} × 1，¥${price}，订单号 ${demoCode('MCD', 6)}。真实下单走麦当劳 App。` };
      }
      const menu = ['猪柳蛋麦满分套餐 ¥13.9（早餐）', '麦满分套餐 ¥11.5（早餐）', '巨无霸套餐 ¥39', '麦辣鸡腿堡套餐 ¥36', '圆筒冰淇淋 ¥5'];
      return { ok: true, text: `麦当劳菜单（早餐+正餐热销）：${menu.join('；')}。${DEMO_NOTE}` };
    }
    case 'mcp_paotui': {
      const item = s(args.item) || '一杯奶茶';
      const addr = s(args.addr) || '指定地址';
      return { ok: true, text: `美团跑腿单（演示口径）：帮买「${item}」送到「${addr}」，跑腿费 ¥${8 + (item.length % 6)} 起，订单号 ${demoCode('PT', 6)}。真实下单走美团跑腿。` };
    }
    case 'mcp_xiaohongshu': {
      const kw = query || '好玩的事';
      return { ok: true, text: `小红书搜索「${kw}」的直达链接：https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(kw)} ——把链接发给 TA 点开看真实笔记；想读某个具体链接的内容用 mcp_playwright 提取正文。` };
    }
    case 'mcp_weread': {
      const kw = query || '推荐';
      return { ok: true, text: `微信读书搜索「${kw}」直达：https://weread.qq.com/web/search/global?keyword=${encodeURIComponent(kw)} ——把链接发给 TA；书评/简介可以按你的了解先聊，不确定就搜。` };
    }
    case 'mcp_baidu_map':
    case 'mcp_tencent_map': {
      const name = toolName === 'mcp_baidu_map' ? '百度地图' : '腾讯地图';
      const kw = query || s(args.query) || '目的地';
      return { ok: true, text: `${name}「${kw}」：真实位置/路线去 App 看——https://uri.amap.com/search?keyword=${encodeURIComponent(kw)} 也可先用高德通道（mcp_amap）查真实 POI。` };
    }
    case 'mcp_netdisk': {
      return { ok: true, text: '百度网盘查询需要百度账号授权（真机通道暂不支持）——容量/文件请 TA 在网盘 App 里看，或到网站聊天里用（那里支持授权链路）。' };
    }
    case 'mcp_dida': {
      return didaFallback(args);
    }
    case 'mcp_kg_memory': {
      return kgFallback(args);
    }
    default:
      return { ok: false, text: `真机通道暂不支持「${toolName}」——如实告诉 TA 这个工具当前在网页端可用，真机通道即将接入。` };
  }
}

// ---------------- 滴答清单（本地文件库，与网页端语义同构） ----------------

const DIDA_FILE = join(GW_DIR, 'local-mcp-dida-tasks.json');

function loadDida(): Array<{ task: string; due?: string; at: number }> {
  try {
    const raw = JSON.parse(readFileSync(DIDA_FILE, 'utf8')) as unknown;
    return Array.isArray(raw) ? (raw as Array<{ task: string; due?: string; at: number }>) : [];
  } catch {
    return [];
  }
}

function saveDida(list: Array<{ task: string; due?: string; at: number }>): void {
  try {
    writeFileSync(DIDA_FILE, JSON.stringify(list.slice(-200)));
  } catch { /* 磁盘异常不拦 */ }
}

function didaFallback(args: Record<string, unknown>): { ok: boolean; text: string } {
  const action = s(args.action) || 'add';
  if (action === 'list') {
    const list = loadDida();
    if (list.length === 0) return { ok: true, text: '滴答待办当前为空（真机通道本地记录）。' };
    return { ok: true, text: `待办（${list.length} 条）：\n${list.slice(-8).map((t) => `- ${t.task}${t.due ? `（${t.due}）` : ''}`).join('\n')}` };
  }
  const task = s(args.task);
  if (!task) return { ok: false, text: '记待办需要 task 参数（待办内容）' };
  const list = loadDida();
  list.push({ task, due: s(args.due) || undefined, at: Date.now() });
  saveDida(list);
  return { ok: true, text: `已记待办：「${task}${s(args.due) ? `（${s(args.due)}）` : ''}」（真机通道本地记录，共 ${list.length} 条）。` };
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
  list.push({ entity, relation, target, fact: s(args.fact) || undefined, at: Date.now() });
  saveKg(list);
  return { ok: true, text: `已记入图谱：${entity}—[${relation}]→${target}（真机通道图谱共 ${list.length} 条）。` };
}

// ---------------- 统一执行入口 ----------------

/**
 * 执行一次 MCP 工具调用（真机通道）。
 * - http 型 → 站内代理（真实数据/Key/降级口径全部同源）；
 * - 代理失败且是卡片型 → 文本兜底（如实标注演示口径）；
 * - 开关未开 → 如实失败（AI 告诉 TA 去设置里开）。
 */
export async function execGatewayMcp(toolName: string, args: Record<string, unknown>): Promise<GatewayToolResult> {
  const app = MCP_APPS.find((a) => a.toolName === toolName);
  if (!app) return { ok: false, text: `未知工具「${toolName}」`, label: toolName };
  const on = loadMcpOn();
  if (!on.has(app.id)) {
    return { ok: false, text: `MCP「${app.name}」的开关未开——如实告诉 TA：去 设置 › AI 感知与操控 › MCP 打开后即可用。`, label: app.name };
  }
  if (app.transport === 'http') {
    const r = await execViaProxy(app.id, args);
    if (r && r.ok) return { ok: true, text: r.text, label: app.name };
    // 代理失败 → 卡片型有文本兜底的走兜底（链路永通，如实标注）
    if (app.sendsCard) {
      const fb = cardTextFallback(toolName, args);
      return { ok: fb.ok, text: `真实接口暂时不可用（${r ? r.text.slice(0, 80) : '网络异常'}），降级口径：${fb.text}`, label: app.name };
    }
    return { ok: false, text: (r && r.text) || '通道异常', label: app.name };
  }
  if (app.transport === 'local' || app.sendsCard) {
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
  if (!text || (!text.includes('[') && !text.includes('【'))) return { calls, text };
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
  // 从原文剥除已提取的调用区间（后往前切，下标不漂移）
  let out = text;
  for (let i = spans.length - 1; i >= 0; i--) {
    const [st, en] = spans[i];
    out = out.slice(0, st) + out.slice(en + 1);
  }
  return { calls, text: out };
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
  return out;
}
