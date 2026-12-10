/**
 * ============================================================================
 * 官方 MCP 数据通道（v4.2 · 机主令「接官方 MCP 真实数据」）—— 服务端
 * ============================================================================
 *
 * 麦当劳官方 MCP（mcp.mcd.cn · Streamable HTTP + Bearer Token · open.mcd.cn
 * 手机号免费申请 · 33 个工具含真实点餐下单 · 600 次/分钟）与小红书 MCP
 * （v4.4 起默认 SocialDataX 云端托管 https://mcp.socialdatax.com/xhs/mcp · Bearer
 * API Key；仍兼容 xpzouying 自部署 · Cookie）的统一执行层，另含抖音 REST
 * （Evil0ctal/Douyin_TikTok_Download_API）的端点/Key 配置读取（douyinConfigOf）：
 *
 *   ① Key/Token/Cookie 存储（AppConfig 'mcpKeys'，读取脱敏——只回尾号不回原文）；
 *   ② 通用 Streamable HTTP 客户端：initialize → notifications/initialized →
 *      tools/list → tools/call（JSON-RPC over POST；响应兼容 application/json
 *      与 text/event-stream 两种形态；Mcp-Session-Id 会话保持；404 自动重连一次）；
 *   ③ 语义映射：AI 用 action/item/keyword 简单参数调用 → 按官方工具名+描述打分
 *      选最匹配的真实工具 → 按 inputSchema 映射参数 → 调用；
 *   ④ 直连透传：tool=官方工具名 + params=JSON → 跳过映射直连（AI 看过工具清单后
 *      可精确调用任意官方工具——订单/发布等有副作用的动作必须走这条路）；
 *   ⑤ 口径铁律：成功/失败如实（【成功】/【失败】由上层 labText 统一加），参数
 *      凑不齐时把官方工具的 inputSchema 原样吐回给 AI 下一轮修正，绝不假装成功。
 */

import { db } from '@/lib/db';

// ---------------- Key / Token / Cookie 存储 ----------------

const MCP_KEYS_ROW = 'mcpKeys';

export interface McpKeysJson {
  mcd?: { token?: string };
  /** v4.4：apiKey = SocialDataX 托管通道 Bearer Key；endpoint/cookie 留空时走托管默认 */
  xhs?: { endpoint?: string; cookie?: string; apiKey?: string };
  /** v4.4 新：抖音自部署 REST（Evil0ctal）端点 + API Key（选填） */
  douyin?: { endpoint?: string; apiKey?: string };
}

async function readKeys(): Promise<McpKeysJson> {
  try {
    const row = await db.appConfig.findUnique({ where: { key: MCP_KEYS_ROW } });
    if (row?.value) {
      const parsed = JSON.parse(row.value) as McpKeysJson;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    /* DB 异常：视为未配置 */
  }
  return {};
}

function s(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** 校验服务端点必须是合法 http(s) URL（拒绝 file: 等危险形态） */
function safeEndpoint(v: string): string | null {
  const u = s(v);
  if (!u) return null;
  try {
    const url = new URL(u);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** 小红书托管默认端点（v4.4 免部署：SocialDataX 云端托管，实测在线） */
const XHS_HOSTED_ENDPOINT = 'https://mcp.socialdatax.com/xhs/mcp';
/** 抖音自部署默认端点（Evil0ctal/Douyin_TikTok_Download_API docker compose 默认） */
const DOUYIN_DEFAULT_ENDPOINT = 'http://127.0.0.1:8000';

/**
 * 保存某 MCP 的接入配置（机主在 MCP App 详情页「接入配置」提交）。
 * 语义：字段留空 = 保持已存值不变（脱敏回显下重填不丢）；clear=true 整组清除。
 */
export async function saveMcpKeysFor(
  mcpId: string,
  values: Record<string, unknown>,
  clear = false,
): Promise<{ ok: boolean; text: string; code?: string }> {
  if (mcpId !== 'mcd' && mcpId !== 'xhs' && mcpId !== 'douyin') {
    return { ok: false, text: `该 MCP（${mcpId}）不需要配置` };
  }
  try {
    const keys = await readKeys();
    if (clear) {
      if (mcpId === 'mcd') delete keys.mcd;
      else if (mcpId === 'xhs') delete keys.xhs;
      else delete keys.douyin;
      await db.appConfig.upsert({
        where: { key: MCP_KEYS_ROW },
        update: { value: JSON.stringify(keys) },
        create: { key: MCP_KEYS_ROW, value: JSON.stringify(keys) },
      });
      conns.delete(mcpId); // 清除配置同样立即失效缓存连接
      return { ok: true, text: '已清除该 MCP 的接入配置' };
    }
    if (mcpId === 'mcd') {
      const token = s(values.token);
      const cur = keys.mcd || {};
      const next = token ? { token } : cur.token ? cur : {};
      if (!next.token) return { ok: false, text: 'Token 不能为空（open.mcd.cn 申请后填入）' };
      keys.mcd = { token: next.token };
    } else if (mcpId === 'douyin') {
      // v4.4 抖音（Evil0ctal REST）：endpoint 选填（默认 127.0.0.1:8000）+ apiKey 选填（公开端点可空）
      const endpointIn = safeEndpoint(s(values.endpoint));
      const apiKey = s(values.apiKey);
      const cur = keys.douyin || {};
      const endpoint = endpointIn || cur.endpoint || DOUYIN_DEFAULT_ENDPOINT;
      keys.douyin = { endpoint, apiKey: apiKey || cur.apiKey || '' };
    } else {
      // v4.4 小红书托管：apiKey 主通道（socialdatax.com/ai 申请）；endpoint/cookie 选填（自部署切换）
      const apiKey = s(values.apiKey);
      const endpointIn = safeEndpoint(s(values.endpoint));
      const cookie = s(values.cookie);
      const cur = keys.xhs || {};
      const endpoint = endpointIn || cur.endpoint || '';
      if (!apiKey && !cur.apiKey && !cookie && !cur.cookie) {
        return { ok: false, text: 'SocialDataX API Key 不能为空（socialdatax.com/ai 申请；或改用 xpzouying 自部署端点+Cookie）' };
      }
      keys.xhs = { endpoint, cookie: cookie || cur.cookie || '', apiKey: apiKey || cur.apiKey || '' };
    }
    await db.appConfig.upsert({
      where: { key: MCP_KEYS_ROW },
      update: { value: JSON.stringify(keys) },
      create: { key: MCP_KEYS_ROW, value: JSON.stringify(keys) },
    });
    // v5.1 断点①根修（机主令「配置保存后工具清单没刷新进AI会话」）：连接缓存 10 分钟
    // TTL——保存新端点/Key 后旧连接（旧端点/旧鉴权/旧工具清单）继续被用，调用全失败、
    // AI 拿不到新部署的工具（searchNote 等）。保存即失效：下一轮调用强制重新握手，
    // 新端点 + 新 Key + 新工具清单立刻生效。
    conns.delete(mcpId);
    return { ok: true, text: '接入配置已保存（通道连接已刷新，下一轮调用立即用新配置）' };
  } catch (e) {
    return { ok: false, text: `保存失败：${e instanceof Error ? e.message : String(e)}` };
  }
}

/** 脱敏状态（详情页回显用：configured + 尾号/端点；绝不回原文 Token/Key/Cookie） */
export async function buildKeyStatus(mcpId: string): Promise<Record<string, unknown>> {
  const keys = await readKeys();
  if (mcpId === 'mcd') {
    const token = s(keys.mcd?.token);
    return {
      configured: !!token,
      tail: token ? `…${token.slice(-4)}` : '',
      hint: 'open.mcd.cn 手机号验证码登录 → 控制台 → 激活 → 生成 Token',
    };
  }
  if (mcpId === 'xhs') {
    const apiKey = s(keys.xhs?.apiKey);
    const endpoint = s(keys.xhs?.endpoint);
    const cookie = s(keys.xhs?.cookie);
    return {
      configured: !!apiKey || !!cookie,
      keyTail: apiKey ? `…${apiKey.slice(-4)}` : '',
      endpoint: endpoint || XHS_HOSTED_ENDPOINT,
      cookieSet: !!cookie,
      hint: '云端托管免部署：socialdatax.com/ai 申请 API Key 填入即通（按点数计费）；自部署（xpzouying）改端点+Cookie',
    };
  }
  if (mcpId === 'douyin') {
    const apiKey = s(keys.douyin?.apiKey);
    const endpoint = s(keys.douyin?.endpoint);
    return {
      configured: !!apiKey,
      keyTail: apiKey ? `…${apiKey.slice(-4)}` : '',
      endpoint: endpoint || DOUYIN_DEFAULT_ENDPOINT,
      hint: 'Evil0ctal/Douyin_TikTok_Download_API 自部署（docker compose 默认 127.0.0.1:8000）；API Key 选填（实例开放公开端点可留空）',
    };
  }
  return { configured: false };
}

/**
 * v4.4 抖音配置读取（mcp-proxy callDouyin 消费）：
 * endpoint 默认 127.0.0.1:8000（自部署 docker compose 默认端口）；apiKey 选填。
 * 未配置时也返回默认端点（调用会连不上 → 如实报错并引导部署，不假装成功）。
 */
export async function douyinConfigOf(): Promise<{ endpoint: string; apiKey: string }> {
  const keys = await readKeys();
  const endpoint = safeEndpoint(s(keys.douyin?.endpoint)) || DOUYIN_DEFAULT_ENDPOINT;
  const apiKey = s(keys.douyin?.apiKey);
  return { endpoint, apiKey };
}

// ---------------- 通用 Streamable HTTP MCP 客户端 ----------------

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

interface McpConn {
  endpoint: string;
  authHeaders: Record<string, string>;
  sessionId: string;
  protocolVersion: string;
  serverName: string;
  tools: McpToolInfo[];
  at: number;
}

interface JsonRpcMsg {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
  method?: string;
  params?: unknown;
}

/** 带 code 的执行结果（key-missing 供前端决定卡片兜底） */
export interface McpExecResult {
  ok: boolean;
  text: string;
  code?: string;
}

const conns = new Map<string, McpConn>();
const CONN_TTL_MS = 10 * 60_000;
const RPC_TIMEOUT_MS = 20_000;
let rpcSeq = 1;

/** 协议版本协商顺序（新版优先；400/版本错误时逐级回落） */
const PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];

/** 麦当劳官方端点（根路径即端点） */
const MCD_ENDPOINT = 'https://mcp.mcd.cn';

function connConfigOf(mcpId: string, keys: McpKeysJson): { endpoint: string; authHeaders: Record<string, string> } | null {
  if (mcpId === 'mcd') {
    const token = s(keys.mcd?.token);
    if (!token) return null;
    return { endpoint: MCD_ENDPOINT, authHeaders: { authorization: `Bearer ${token}` } };
  }
  if (mcpId === 'xhs') {
    // v4.4 免部署托管：端点缺省 = SocialDataX 云端；鉴权 = Bearer API Key（托管）或
    // Cookie（xpzouying 自部署）。两者都没有 → null（key-missing 引导去配置）。
    const endpoint = safeEndpoint(s(keys.xhs?.endpoint)) || XHS_HOSTED_ENDPOINT;
    const authHeaders: Record<string, string> = {};
    const apiKey = s(keys.xhs?.apiKey);
    const cookie = s(keys.xhs?.cookie);
    if (apiKey) authHeaders.authorization = `Bearer ${apiKey}`;
    if (cookie) authHeaders.cookie = cookie;
    if (Object.keys(authHeaders).length === 0) return null;
    return { endpoint, authHeaders };
  }
  return null;
}

/** POST 一条 JSON-RPC（Streamable HTTP：Accept 兼容 JSON 与 SSE 两种响应形态） */
async function postRpc(
  conn: McpConn,
  body: JsonRpcMsg,
  isNotification = false,
): Promise<{ status: number; msg: JsonRpcMsg | null; raw: string }> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...conn.authHeaders,
  };
  if (conn.sessionId) headers['mcp-session-id'] = conn.sessionId;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RPC_TIMEOUT_MS);
  try {
    const res = await fetch(conn.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: ctrl.signal,
      cache: 'no-store',
    });
    const newSession = res.headers.get('mcp-session-id');
    if (newSession) conn.sessionId = newSession;
    const raw = await res.text();
    if (isNotification || res.status === 202 || !raw) {
      return { status: res.status, msg: null, raw };
    }
    return { status: res.status, msg: parseRpcPayload(raw), raw };
  } finally {
    clearTimeout(timer);
  }
}

/** 解析响应体：application/json 直接 JSON.parse；text/event-stream 取带 id 的 data 帧 */
function parseRpcPayload(raw: string): JsonRpcMsg | null {
  const t = raw.trim();
  if (!t) return null;
  if (t.startsWith('{')) {
    try {
      return JSON.parse(t) as JsonRpcMsg;
    } catch {
      return null;
    }
  }
  // SSE：逐行找 data: 帧，取第一条带 id 的 JSON（请求-响应模式足够）
  for (const line of t.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const j = JSON.parse(payload) as JsonRpcMsg;
      if (j && (j.id != null || j.error || j.result)) return j;
    } catch {
      /* 跳过非 JSON 帧 */
    }
  }
  return null;
}

/** 连接（initialize → notifications/initialized → tools/list），带 10 分钟缓存 */
async function connectMcp(mcpId: string): Promise<McpConn> {
  const cached = conns.get(mcpId);
  if (cached && Date.now() - cached.at < CONN_TTL_MS) return cached;
  const keys = await readKeys();
  const cfg = connConfigOf(mcpId, keys);
  if (!cfg) throw new McpError('key-missing', keyMissingText(mcpId));
  const conn: McpConn = {
    endpoint: cfg.endpoint,
    authHeaders: cfg.authHeaders,
    sessionId: '',
    protocolVersion: PROTOCOL_VERSIONS[0],
    serverName: '',
    tools: [],
    at: Date.now(),
  };
  let initMsg: JsonRpcMsg | null = null;
  let lastErr = '';
  for (const pv of PROTOCOL_VERSIONS) {
    conn.protocolVersion = pv;
    const r = await postRpc(conn, {
      jsonrpc: '2.0',
      id: rpcSeq++,
      method: 'initialize',
      params: {
        protocolVersion: pv,
        capabilities: {},
        clientInfo: { name: 'cove-mcp-client', version: '4.2.0' },
      },
    });
    if (r.msg && !r.msg.error) {
      initMsg = r.msg;
      break;
    }
    lastErr = r.msg?.error?.message || `HTTP ${r.status}`;
    // 协议版本不匹配才降级重试；其它错误（401 鉴权/网络）直接如实报
    const versionRelated =
      r.status === 400 || /protocol|version|unsupported/i.test(lastErr) || r.msg?.error?.code === -32600;
    if (!versionRelated) break;
  }
  if (!initMsg || initMsg.error) {
    const hint401 = /HTTP 401|Unauthorized|401/i.test(lastErr) ? '——Token 无效或已过期，去 open.mcd.cn 重新生成' : '';
    throw new McpError('connect-failed', `initialize 失败（${lastErr || '无响应'}）${hint401}`);
  }
  const si = (initMsg.result || {}) as { serverInfo?: { name?: string; version?: string }; protocolVersion?: string };
  conn.serverName = si.serverInfo?.name ? `${si.serverInfo.name}${si.serverInfo.version ? ` v${si.serverInfo.version}` : ''}` : '';
  if (si.protocolVersion) conn.protocolVersion = si.protocolVersion;
  // notifications/initialized（202/空体均正常）
  await postRpc(conn, { jsonrpc: '2.0', method: 'notifications/initialized' }, true);
  // tools/list
  const lr = await postRpc(conn, { jsonrpc: '2.0', id: rpcSeq++, method: 'tools/list', params: {} });
  if (!lr.msg || lr.msg.error) {
    throw new McpError('connect-failed', `tools/list 失败（${lr.msg?.error?.message || `HTTP ${lr.status}`}）`);
  }
  const toolsRaw = (lr.msg.result || {}) as { tools?: unknown };
  if (Array.isArray(toolsRaw.tools)) {
    conn.tools = toolsRaw.tools
      .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
      .map((t) => ({
        name: s(t.name),
        description: s(t.description),
        inputSchema: (t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : undefined) as
          | Record<string, unknown>
          | undefined,
      }))
      .filter((t) => !!t.name);
  }
  conns.set(mcpId, conn);
  return conn;
}

class McpError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function keyMissingText(mcpId: string): string {
  if (mcpId === 'mcd') {
    return '麦当劳官方 Token 未配置——机主去 open.mcd.cn 免费申请（手机号验证码登录 → 控制台 → 激活 → 生成 Token），填进 MCP App → 麦当劳 → 接入配置。';
  }
  return '小红书托管 API Key 未配置——机主去 socialdatax.com/ai 申请 API Key（云端托管免部署，按点数计费），填进 MCP App → 小红书 → 接入配置；或自部署 xpzouying/xiaohongshu-mcp（改服务端点+Cookie）。';
}

// ---------------- 工具调用与格式化 ----------------

/** 调官方工具（404 会话失效自动重连一次再试） */
async function callTool(mcpId: string, toolName: string, args: Record<string, unknown>): Promise<McpExecResult> {
  let conn: McpConn;
  try {
    conn = await connectMcp(mcpId);
  } catch (e) {
    if (e instanceof McpError) return { ok: false, text: e.message, code: e.code };
    return { ok: false, text: `MCP 连接异常：${e instanceof Error ? e.message : String(e)}` };
  }
  const known = conn.tools.find((t) => t.name === toolName);
  if (!known) {
    return {
      ok: false,
      text: `官方 MCP 里没有「${toolName}」这个工具。${catalogText(conn)}`,
    };
  }
  const doCall = async (): Promise<{ status: number; msg: JsonRpcMsg | null; raw: string }> =>
    postRpc(conn, {
      jsonrpc: '2.0',
      id: rpcSeq++,
      method: 'tools/call',
      params: { name: toolName, arguments: args },
    });
  let r = await doCall();
  if (r.status === 404 || r.status === 410) {
    // 会话过期：丢缓存重连一次
    conns.delete(mcpId);
    try {
      conn = await connectMcp(mcpId);
      r = await doCall();
    } catch (e) {
      return { ok: false, text: `MCP 重连失败：${e instanceof Error ? e.message : String(e)}` };
    }
  }
  if (r.msg?.error) {
    return { ok: false, text: `官方工具「${toolName}」调用被拒：${r.msg.error.message || `code ${r.msg.error.code}`}` };
  }
  if (!r.msg || r.msg.result === undefined) {
    // v5.1 断点②（机主令「调用失败时没有真实报错」）：非 JSON 响应也带原始片段——
    // 报错必须可溯源（HTTP 状态 + 原文前 160 字），AI 能如实转述给机主，绝不笼统「没返回东西」。
    const rawSnippet = r.raw ? `：${r.raw.replace(/\s+/g, ' ').slice(0, 160)}` : '';
    return { ok: false, text: `官方工具「${toolName}」无响应（HTTP ${r.status}${rawSnippet}）` };
  }
  const res = (r.msg.result || {}) as { content?: unknown; isError?: boolean };
  const text = formatContent(res.content);
  if (res.isError) return { ok: false, text: `官方工具「${toolName}」返回错误：${text || '（空）'}` };
  if (!text) return { ok: true, text: `官方工具「${toolName}」执行成功（无文本内容）` };
  return { ok: true, text };
}

/** MCP content 数组 → 纯文本（text 拼接；非 text 项标注形态） */
function formatContent(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const c of content) {
    if (!c || typeof c !== 'object') continue;
    const co = c as { type?: unknown; text?: unknown; mimeType?: unknown };
    if (co.type === 'text' && typeof co.text === 'string') parts.push(co.text);
    else if (co.type === 'image') parts.push('[返回图片]');
    else if (co.type === 'resource') parts.push('[返回资源]');
  }
  return parts.join('\n').trim();
}

/** 工具目录文本（AI 看完可下一轮用 tool+params 精确调用） */
function catalogText(conn: McpConn): string {
  if (conn.tools.length === 0) return '官方工具清单为空。';
  const lines = conn.tools.slice(0, 40).map((t) => {
    const d = t.description ? `——${t.description.slice(0, 120)}` : '';
    return `- ${t.name}${d}`;
  });
  return (
    `官方 MCP 可用工具（${conn.tools.length} 个${conn.serverName ? ` · ${conn.serverName}` : ''}）：\n${lines.join('\n')}` +
    (conn.tools.length > 40 ? `\n…等共 ${conn.tools.length} 个` : '')
  );
}

// ---------------- 参数映射 ----------------

/** 解析 AI 传来的 params（JSON 字符串或对象） */
function parseParams(v: unknown): { ok: boolean; obj?: Record<string, unknown>; err?: string } {
  if (v == null || v === '') return { ok: true, obj: {} };
  if (typeof v === 'object' && !Array.isArray(v)) return { ok: true, obj: v as Record<string, unknown> };
  const str = s(v);
  if (!str) return { ok: true, obj: {} };
  try {
    const parsed = JSON.parse(str) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { ok: true, obj: parsed as Record<string, unknown> };
    return { ok: false, err: 'params 必须是 JSON 对象（如 {"keyword":"巨无霸"}）' };
  } catch {
    return { ok: false, err: 'params 不是合法 JSON（如 {"keyword":"巨无霸"}）' };
  }
}

/** 按关键词给官方工具打分选最匹配的（工具名命中 2 分 / 描述命中 1 分） */
function pickTool(tools: McpToolInfo[], keywords: string[], exclude: string[] = []): McpToolInfo | null {
  let best: McpToolInfo | null = null;
  let bestScore = 0;
  for (const t of tools) {
    const name = t.name.toLowerCase();
    const desc = (t.description || '').toLowerCase();
    if (exclude.some((x) => name.includes(x))) continue;
    let score = 0;
    for (const kw of keywords) {
      const k = kw.toLowerCase();
      if (name.includes(k)) score += 2;
      if (desc.includes(k)) score += 1;
    }
    if (score > bestScore) {
      best = t;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : null;
}

/** inputSchema 摘要（缺参数时吐回给 AI，下一轮修正） */
function schemaText(t: McpToolInfo): string {
  const sch = t.inputSchema as { properties?: Record<string, { type?: unknown; description?: unknown; required?: unknown }>; required?: unknown } | undefined;
  if (!sch || !sch.properties) return `${t.name}（schema 未提供）`;
  const req = Array.isArray(sch.required) ? sch.required.map(String) : [];
  const props = Object.entries(sch.properties)
    .slice(0, 12)
    .map(([k, v]) => `${k}:${typeof v.type === 'string' ? v.type : '?'}${req.includes(k) ? '（必填）' : ''}${typeof v.description === 'string' ? `——${v.description.slice(0, 60)}` : ''}`);
  return `${t.name} 参数：${props.join('；')}${req.length ? `\n必填：${req.join('、')}` : ''}`;
}

/** 按 schema 属性名把已知值映射进参数（属性名候选 → 取值） */
function mapArgs(
  tool: McpToolInfo,
  sources: Record<string, unknown>,
): { args: Record<string, unknown>; missing: string[] } {
  const sch = (tool.inputSchema || {}) as { properties?: Record<string, unknown>; required?: unknown };
  const out: Record<string, unknown> = {};
  const missing: string[] = [];
  const required = Array.isArray(sch.required) ? sch.required.map(String) : [];
  const props = sch.properties ? Object.keys(sch.properties) : [];
  for (const p of props) {
    // 候选名匹配（keyword/query/q/search/word 同义）
    const syns: string[][] = [
      ['keyword', 'query', 'q', 'search', 'searchKey', 'word', 'searchKeyword', 'search_key'],
      ['limit', 'pageSize', 'page_size', 'num', 'count', 'size'],
      ['page', 'pageIndex', 'page_index', 'offset'],
      ['name', 'productName', 'product_name', 'item', 'food', 'title'],
      ['city', 'cityName', 'city_name', 'address', 'location', 'district'],
      ['link', 'url', 'noteId', 'note_id', 'feedId', 'feed_id', 'id', 'note'],
      ['latitude', 'lat'],
      ['longitude', 'lng', 'lon'],
      ['content', 'text', 'body'],
    ];
    let hit: unknown;
    for (const group of syns) {
      if (group.includes(p)) {
        for (const src of group) {
          if (sources[src] != null && sources[src] !== '') {
            hit = sources[src];
            break;
          }
        }
        if (hit != null) break;
      }
    }
    if (hit != null) out[p] = hit;
    else if (required.includes(p)) missing.push(p);
  }
  return { args: out, missing };
}

// ---------------- 语义映射（action/item/keyword → 官方工具） ----------------

const MCD_ACTION_KEYWORDS: Record<string, { kws: string[]; exclude: string[]; sources: (args: Record<string, unknown>) => Record<string, unknown> }> = {
  menu: {
    kws: ['menu', 'product', 'food', 'catalog', 'nutrition', '菜单', '餐品'],
    exclude: ['order', 'cart', 'cancel', 'delete'],
    sources: (a) => ({ keyword: a.item || a.keyword || a.query, limit: 10 }),
  },
  order: {
    kws: ['order', 'cart', 'checkout', 'place', '下单', '订单'],
    exclude: ['cancel', 'delete', 'refund', 'query', 'list'],
    sources: (a) => ({ name: a.item, keyword: a.item, productName: a.item }),
  },
  store: {
    kws: ['store', 'restaurant', 'nearby', 'location', 'store', '门店', 'poi'],
    exclude: ['order', 'cancel'],
    sources: (a) => ({ keyword: a.query || a.item, city: a.city, latitude: a.lat, longitude: a.lng }),
  },
  coupon: {
    kws: ['coupon', 'promotion', 'activity', 'calendar', '优惠', '活动'],
    exclude: ['cancel'],
    sources: (a) => ({ keyword: a.query || a.item }),
  },
  nutrition: {
    kws: ['nutrition', 'nutrition', 'calorie', '卡路里', '营养'],
    exclude: ['order', 'cancel'],
    sources: (a) => ({ keyword: a.item || a.keyword, limit: 10 }),
  },
};

const XHS_TOOL_MAP: Record<string, string[]> = {
  // 语义动作 → 工具名候选：v4.4 双源兼容（SocialDataX 托管 xhs_* / xpzouying 自部署）
  search: ['xhs_search_notes', 'search_feeds', 'search_notes', 'search'],
  feed: ['xhs_get_note_detail_by_note_url', 'xhs_get_note_detail_by_note_id', 'get_feed', 'get_note', 'get_feed_detail'],
  comments: ['xhs_get_note_comments_by_note_url', 'xhs_get_note_comments_by_note_id', 'get_note_comments', 'list_comments'],
  comment: ['xhs_get_note_comments_by_note_url', 'xhs_get_note_comments_by_note_id', 'get_note_comments'],
  publish: ['publish_content', 'publish_note', 'publish'],
};

/** 统一执行入口（/api/mcp-proxy mcpId=mcd/xhs 分发到这里） */
export async function execOfficialMcp(mcpId: string, args: Record<string, unknown>): Promise<McpExecResult> {
  if (mcpId !== 'mcd' && mcpId !== 'xhs') {
    return { ok: false, text: `未知的官方 MCP 通道：${mcpId}` };
  }
  // ① 直连透传：tool + params
  const explicitTool = s(args.tool);
  if (explicitTool) {
    const p = parseParams(args.params);
    if (!p.ok || !p.obj) return { ok: false, text: `【失败】params 解析失败：${p.err}` };
    const r = await callTool(mcpId, explicitTool, p.obj);
    if (r.ok && r.code !== 'key-missing') {
      // 提取官方返回的 https 链接（linkOverride 透传给卡片——原样透传铁律）
      return r;
    }
    return r;
  }
  // ② 工具目录
  const action = s(args.action);
  try {
    const conn = await connectMcp(mcpId);
    if (action === 'tools' || action === 'list') {
      return { ok: true, text: catalogText(conn) };
    }
    // ③ 语义映射
    if (mcpId === 'mcd') {
      const m = MCD_ACTION_KEYWORDS[action || 'menu'] || MCD_ACTION_KEYWORDS.menu;
      const tool = pickTool(conn.tools, m.kws, m.exclude);
      if (!tool) {
        return {
          ok: false,
          text: `官方 33 个工具里没有匹配「${action || 'menu'}」意图的工具。${catalogText(conn)}\n——下一轮用 tool=工具名 + params=JSON 参数直接调用。`,
        };
      }
      const { args: mapped, missing } = mapArgs(tool, m.sources(args));
      if (missing.length > 0) {
        // v4.4 下单流程走到付款页（机主令【三】）：order 缺 storeCode/beType 等门店
        // 参数时，明确指路完整链路（先查门店拿 storeCode → 直连 create-order → 系统
        // 发付款确认卡）——绝不把模型丢在 schema 错误前半路停
        const orderChainHint =
          action === 'order' || action === 'cart' || action === 'checkout'
            ? `\n——下单完整链路（按此顺序走，不要停在半路）：①先用 action=store 查附近门店（拿到 storeCode/beCode）→ ②再用 tool=${tool.name} + params=JSON 直连下单（beType=1 到店取餐 / 2 外送；items 填 [{productId, quantity}] 结构以 schema 为准）→ ③下单成功后系统会自动发【付款确认页卡片】（品项/金额/去付款按钮），你引导机主点「去付款」到麦当劳官方完成支付——付款动作永远留在机主手里。`
            : '';
        return {
          ok: false,
          text: `选中的官方工具「${tool.name}」还缺必填参数（${missing.join('、')}），本层无法从 action/item 推导。\n${schemaText(tool)}${orderChainHint}\n——下一轮用 tool=${tool.name} + params=JSON 补齐参数直接调用。`,
        };
      }
      return await callTool(mcpId, tool.name, mapped);
    }
    // xhs 语义映射
    const kw = s(args.keyword) || s(args.query) || s(args.item);
    const act = action || (kw ? 'search' : 'search');
    const candidates = XHS_TOOL_MAP[act] || [];
    let tool: McpToolInfo | undefined;
    for (const cand of candidates) {
      tool = conn.tools.find((t) => t.name.toLowerCase() === cand.toLowerCase());
      if (tool) break;
    }
    if (!tool) {
      tool = pickTool(conn.tools, [act, 'search', 'feed'], ['delete', 'remove']) || undefined;
    }
    if (!tool) {
      return { ok: false, text: `小红书 MCP 工具清单里没有匹配「${act}」的工具。${catalogText(conn)}` };
    }
    // 读评论（xhs_get_note_comments / get_note_comments）与发布是两回事：
    // 命中的是读评论工具（工具名含 get/list）→ 正常只读调用；只有发布/写评论类
    //（publish_*）才走副作用拦截。
    const isReadCommentsTool = /(^|_)(get|list)_note_comments|get_note_comments|list_comments/i.test(tool.name);
    if ((act === 'publish' || act === 'comment') && !isReadCommentsTool) {
      // 有副作用：必须 AI 显式指定工具与参数，语义层绝不代猜
      return {
        ok: false,
        text: `发布/写评论有真实副作用，不走语义映射。请下一轮用 tool=${tool.name} + params=JSON 明确调用。\n${schemaText(tool)}`,
      };
    }
    const sources: Record<string, unknown> =
      act === 'feed' || isReadCommentsTool
        ? { link: args.link || kw, noteId: args.noteId || kw, id: kw, url: kw }
        : { keyword: kw, limit: args.limit || 10 };
    const { args: mapped, missing } = mapArgs(tool, sources);
    if (missing.length > 0) {
      return {
        ok: false,
        text: `工具「${tool.name}」缺必填参数（${missing.join('、')}）。\n${schemaText(tool)}\n——下一轮用 tool=${tool.name} + params=JSON 直接调用。`,
      };
    }
    if (act === 'search' && !kw) return { ok: false, text: '搜笔记需要关键词（keyword）' };
    return await callTool(mcpId, tool.name, mapped);
  } catch (e) {
    if (e instanceof McpError) return { ok: false, text: e.message, code: e.code };
    return { ok: false, text: `MCP 通道异常：${e instanceof Error ? e.message : String(e)}` };
  }
}

// ---------------- 连接测试（详情页「测试连接」按钮） ----------------

export async function testMcpConnection(mcpId: string): Promise<{
  ok: boolean;
  text: string;
  code?: string;
  tools?: Array<{ name: string; description: string }>;
  serverName?: string;
}> {
  if (mcpId !== 'mcd' && mcpId !== 'xhs' && mcpId !== 'douyin') return { ok: false, text: `该 MCP（${mcpId}）没有可测的官方通道` };
  // v4.4 抖音（REST 通道）：探测实例健康状态 + 鉴权连通性
  if (mcpId === 'douyin') {
    const cfg = await douyinConfigOf();
    try {
      const headers: Record<string, string> = { 'user-agent': 'Mozilla/5.0 CoveMcpProbe' };
      if (cfg.apiKey) {
        headers['x-api-key'] = cfg.apiKey;
        headers.authorization = `Bearer ${cfg.apiKey}`;
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(`${cfg.endpoint.replace(/\/$/, '')}/api/v1/system/status`, {
          headers,
          signal: ctrl.signal,
        });
        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (res.status === 401 || res.status === 403) {
          return { ok: false, text: `实例在线但鉴权失败（HTTP ${res.status}）——到部署实例「Access › API keys」生成 dtk_ Key 填入接入配置`, code: 'key-missing' };
        }
        if (!res.ok) return { ok: false, text: `实例响应异常（HTTP ${res.status}）——确认 Douyin_TikTok_Download_API v5 已部署且端口正确` };
        const caps = data ? Object.keys(data).slice(0, 8).join('、') : '状态正常';
        return { ok: true, text: `连接成功：${cfg.endpoint} 在线（${caps}）——视频解析/评论/作者真实数据通道可用` };
      } finally {
        clearTimeout(timer);
      }
    } catch (e) {
      return {
        ok: false,
        text: `连接失败（${e instanceof Error ? e.message : String(e)}）——${cfg.endpoint} 不可达：确认已 docker compose 部署（默认端口 8000），或在接入配置修改服务端点`,
      };
    }
  }
  try {
    conns.delete(mcpId); // 每次测试强制重新握手
    const conn = await connectMcp(mcpId);
    return {
      ok: true,
      text: `连接成功：${conn.serverName || '官方 MCP'} · 共 ${conn.tools.length} 个工具`,
      serverName: conn.serverName,
      tools: conn.tools.map((t) => ({ name: t.name, description: (t.description || '').slice(0, 80) })),
    };
  } catch (e) {
    // 连接级异常附带端点（机主一眼看出是哪个地址连不上）
    const keys = await readKeys();
    const cfg = connConfigOf(mcpId, keys);
    const where = cfg ? `（${cfg.endpoint}）` : '';
    if (e instanceof McpError) {
      return { ok: false, text: `${e.message}${where}`, code: e.code };
    }
    return { ok: false, text: `连接异常：${e instanceof Error ? e.message : String(e)}${where}` };
  }
}

/** 从官方工具返回文本里提取第一条 http(s) 链接（卡片 linkOverride 原样透传用） */
export function extractHttpsLink(text: string): string {
  const m = /https?:\/\/[^\s"'<>()\u4e00-\u9fff]+/i.exec(text || '');
  return m ? m[0] : '';
}
