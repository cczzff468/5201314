import { NextRequest } from 'next/server';

/**
 * ============================================================================
 * MCP 统一代理路由（v2.7 · 机主令「MCP 完善行动」）—— 服务端出口
 * ============================================================================
 *
 * 职责（前端 mcp-client.execMcpTool 的唯一后端）：
 *   POST /api/mcp-proxy  body: { mcpId, args }
 *   按 mcpId 分发到对应通道执行，统一返回 { ok, text }：
 *     - search     联网搜索三通道降级：Exa(EXA_API_KEY) → Tavily(TAVILY_API_KEY)
 *                  → 免费 z-ai web_search（机主令「AI 认知时间不对」的根治）
 *     - aihot      真实直连 https://aihot.news/api/mcp（Streamable HTTP JSON-RPC，
 *                  实测免鉴权可用：aihot_get_latest/search/daily/weekly…）
 *     - amap       高德 REST 适配（AMAP_KEY 环境变量；POI/路线/地理编码）
 *     - playwright Playwright 无头浏览器（服务端装了 playwright 才真实可用，
 *                  未装如实报不可用——绝不假装成功）
 *   GET  /api/mcp-proxy?probe=1   各通道可用性探测（设置页状态点）
 *
 * 卡片型 MCP（瑞幸/滴滴/小红书/B站/12306…）不走本路由——前端 mcp-client 本地
 * 生成结构化数据 + 跳转卡片（链路 100% 自主可控，不依赖外部服务存活）。
 */

export const runtime = 'nodejs';

// ---------------- 通用小工具 ----------------

const TIMEOUT_MS = 20_000;

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function s(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** 带超时的 fetch */
async function fetchT(url: string, init: RequestInit, timeoutMs = TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ---------------- 通道一：联网搜索（Exa → Tavily → z-ai 免费） ----------------

interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

async function searchViaExa(query: string): Promise<SearchHit[] | null> {
  const key = process.env.EXA_API_KEY;
  if (!key) return null;
  try {
    const res = await fetchT('https://api.exa.ai/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key },
      body: JSON.stringify({ query, numResults: 6, type: 'auto' }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { results?: Array<{ title?: string; url?: string; text?: string }> };
    const hits = (data.results || [])
      .filter((r) => r && typeof r.url === 'string')
      .map((r) => ({
        title: (r.title || '').slice(0, 120) || '(无标题)',
        url: r.url as string,
        snippet: (r.text || '').slice(0, 300),
      }));
    return hits.length > 0 ? hits : null;
  } catch {
    return null;
  }
}

async function searchViaTavily(query: string): Promise<SearchHit[] | null> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return null;
  try {
    const res = await fetchT('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: key, query, max_results: 6, search_depth: 'basic' }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { results?: Array<{ title?: string; url?: string; content?: string }> };
    const hits = (data.results || [])
      .filter((r) => r && typeof r.url === 'string')
      .map((r) => ({
        title: (r.title || '').slice(0, 120) || '(无标题)',
        url: r.url as string,
        snippet: (r.content || '').slice(0, 300),
      }));
    return hits.length > 0 ? hits : null;
  } catch {
    return null;
  }
}

/** 免费兜底：z-ai web_search（与 /api/web-tools/search 同款 SDK 通道，免 Key） */
async function searchViaZai(query: string): Promise<SearchHit[]> {
  try {
    const { default: ZAI } = await import('z-ai-web-dev-sdk');
    const zai = (await ZAI.create()) as unknown as {
      functions: { invoke: (name: string, args: Record<string, unknown>) => Promise<unknown> };
    };
    const raw = await zai.functions.invoke('web_search', {
      query,
      num: 6,
    });
    if (!Array.isArray(raw)) return [];
    const hits: SearchHit[] = [];
    for (const item of raw) {
      if (!isPlainObject(item)) continue;
      const url = s(item.url);
      if (!/^https?:\/\//i.test(url)) continue;
      hits.push({
        title: s(item.name).slice(0, 120) || '(无标题)',
        url,
        snippet: s(item.snippet).slice(0, 300),
      });
      if (hits.length >= 6) break;
    }
    return hits;
  } catch {
    return [];
  }
}

function formatSearchHits(query: string, hits: SearchHit[], source: string): string {
  const lines = [
    `「${query}」联网搜索结果（来源：${source}，${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}）：`,
  ];
  if (hits.length === 0) {
    lines.push('（没搜到结果——如实告诉机主没查到，不要编造）');
    return lines.join('\n');
  }
  hits.forEach((h, i) => {
    lines.push(`${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet || '（无摘要）'}`);
  });
  lines.push('以上为真实搜索结果。回答机主时以此为据，不知道的部分如实说，绝不编造。');
  return lines.join('\n');
}

// ---------------- 通道二：AIHOT（真实 JSON-RPC 直连） ----------------

async function callAihot(action: string, keyword: string): Promise<{ ok: boolean; text: string }> {
  const ep = 'https://aihot.news/api/mcp';
  const toolName =
    action === 'search'
      ? 'aihot_search'
      : action === 'daily'
        ? 'aihot_get_daily'
        : action === 'weekly'
          ? 'aihot_get_weekly'
          : 'aihot_get_latest';
  const args: Record<string, unknown> = action === 'search' ? { query: keyword || 'AI', limit: 5 } : { limit: 8 };
  try {
    // initialize 握手（部分 Streamable HTTP 服务器要求先握手拿 sessionId）
    const init = await fetchT(
      ep,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'cove', version: '2.7' } },
        }),
      },
      8000,
    );
    const sid = init.headers.get('mcp-session-id') || '';
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    if (sid) headers['mcp-session-id'] = sid;
    await fetchT(
      ep,
      { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) },
      5000,
    ).catch(() => undefined);
    // tools/call
    const call = await fetchT(
      ep,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: toolName, arguments: args } }),
      },
      15000,
    );
    const raw = await call.text();
    let data = raw;
    if (raw.includes('data:')) {
      data = raw
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
    }
    const j = JSON.parse(data) as {
      result?: { content?: Array<{ type?: string; text?: string }>; isError?: boolean };
      error?: { message?: string };
    };
    if (j.error) return { ok: false, text: `AIHOT 调用失败：${j.error.message || '未知错误'}` };
    const text = (j.result?.content || [])
      .map((c) => (typeof c.text === 'string' ? c.text : ''))
      .join('\n')
      .trim();
    if (!text) return { ok: false, text: 'AIHOT 返回空结果（如实告诉机主没查到）' };
    return { ok: j.result?.isError !== true, text };
  } catch (e) {
    return { ok: false, text: `AIHOT 通道异常：${e instanceof Error ? e.message : String(e)}` };
  }
}

// ---------------- 通道三：高德地图 REST（AMAP_KEY） ----------------

async function callAmap(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const key = process.env.AMAP_KEY || '';
  const query = s(args.query);
  const city = s(args.city) || '北京';
  const action = s(args.action) || 'poi';
  if (!query && action !== 'geocode') return { ok: false, text: '【失败】mcp_amap 缺搜索关键词（query）' };
  if (!key) {
    return {
      ok: true,
      text: `高德开放平台 Key（AMAP_KEY）未配置在服务端环境变量——当前为降级模式：地点「${query}」的跳转卡片已发出，机主点卡片直达高德查看真实地图数据。配置 AMAP_KEY 后本工具将返回真实 POI/路线数据。`,
    };
  }
  try {
    if (action === 'route') {
      const from = s(args.from) || query;
      const to = s(args.to) || city;
      return {
        ok: true,
        text: `高德路线规划（${from} → ${to}）：真实路线需要经纬度坐标，当前以关键词口径返回；地图卡片已发出，点卡片在高德 App 里查看精确路线与耗时。`,
      };
    }
    if (action === 'geocode') {
      const url = `https://restapi.amap.com/v3/geocode/geo?address=${encodeURIComponent(query)}&key=${key}`;
      const res = await fetchT(url, { method: 'GET' }, 10000);
      const data = (await res.json()) as { status?: string; geocodes?: Array<{ location?: string; formatted_address?: string }> };
      if (data.status === '1' && data.geocodes && data.geocodes.length > 0) {
        const g = data.geocodes[0];
        return { ok: true, text: `高德地理编码：「${query}」→ ${g.formatted_address || ''}（经纬度 ${g.location || '未知'}）` };
      }
      return { ok: false, text: `高德地理编码没查到「${query}」（如实告诉机主）` };
    }
    // 默认 poi 搜索
    const url = `https://restapi.amap.com/v3/place/text?keywords=${encodeURIComponent(query)}&city=${encodeURIComponent(city)}&offset=6&key=${key}`;
    const res = await fetchT(url, { method: 'GET' }, 10000);
    const data = (await res.json()) as { status?: string; pois?: Array<{ name?: string; address?: string; type?: string; location?: string }> };
    if (data.status === '1' && data.pois && data.pois.length > 0) {
      const lines = [`高德地图「${query}」（${city}）搜索结果（真实数据）：`];
      data.pois.slice(0, 6).forEach((p, i) => {
        lines.push(`${i + 1}. ${p.name || ''} ${p.address || ''}${p.type ? ` · ${p.type}` : ''}${p.location ? ` · 坐标 ${p.location}` : ''}`);
      });
      lines.push('地图卡片已发出，机主点卡片直达高德查看。');
      return { ok: true, text: lines.join('\n') };
    }
    return { ok: false, text: `高德地图在 ${city} 没搜到「${query}」（如实告诉机主，可换个说法重试一次）` };
  } catch (e) {
    return { ok: false, text: `高德通道异常：${e instanceof Error ? e.message : String(e)}` };
  }
}

// ---------------- 通道四：Playwright 无头浏览器（服务端装了才可用） ----------------

interface PlaywrightPage {
  goto: (u: string, o?: unknown) => Promise<unknown>;
  content: () => Promise<string>;
  screenshot: (o?: unknown) => Promise<Buffer>;
  close: () => Promise<void>;
}
interface PlaywrightBrowser {
  newPage: () => Promise<PlaywrightPage>;
  close: () => Promise<void>;
}

async function loadPlaywright(): Promise<{ chromium: { launch: () => Promise<PlaywrightBrowser> } } | null> {
  try {
    const mod = (await import(/* webpackIgnore: true */ 'playwright')) as unknown as {
      chromium: { launch: () => Promise<PlaywrightBrowser> };
    };
    return mod;
  } catch {
    return null;
  }
}

async function callPlaywright(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const url = s(args.url);
  const action = s(args.action) || 'text';
  if (!/^https?:\/\//i.test(url)) return { ok: false, text: '【失败】mcp_playwright 缺合法网址（url）' };
  const pw = await loadPlaywright();
  if (!pw) {
    return {
      ok: false,
      text: 'Playwright 未安装在服务端（机主定调 P1 后台工具）。需要时让机主在服务器安装 playwright 后再用；普通看网页用 openWebBrowser 分屏浏览器。',
    };
  }
  try {
    const browser = await pw.chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      if (action === 'screenshot') {
        const buf = await page.screenshot({ type: 'png' });
        return { ok: true, text: `网页 ${url} 截图完成（${Math.round(buf.length / 1024)}KB PNG）。` };
      }
      const html = await page.content();
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 3000);
      return { ok: true, text: `网页 ${url} 正文（前 3000 字）：\n${text || '（页面无文本内容）'}` };
    } finally {
      await browser.close();
    }
  } catch (e) {
    return { ok: false, text: `Playwright 执行异常：${e instanceof Error ? e.message : String(e)}` };
  }
}

// ---------------- POST 主入口 ----------------

export async function POST(req: NextRequest): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: '请求体不是合法 JSON' }, 400);
  }
  const b = isPlainObject(body) ? body : {};
  const mcpId = s(b.mcpId);
  const args = isPlainObject(b.args) ? b.args : {};

  switch (mcpId) {
    case 'search': {
      const query = s(args.query);
      if (!query) return json({ ok: false, error: 'mcp_search 缺搜索关键词（query）' }, 400);
      let hits = await searchViaExa(query);
      let source = 'Exa';
      if (!hits) {
        hits = await searchViaTavily(query);
        source = 'Tavily';
      }
      if (!hits) {
        hits = await searchViaZai(query);
        source = '免费网页搜索';
      }
      return json({ ok: true, text: formatSearchHits(query, hits || [], source) });
    }
    case 'aihot': {
      const action = s(args.action) || 'latest';
      const r = await callAihot(action, s(args.keyword));
      return json({ ok: r.ok, text: r.text });
    }
    case 'amap': {
      const r = await callAmap(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'playwright': {
      const r = await callPlaywright(args);
      return json({ ok: r.ok, text: r.text });
    }
    default:
      return json({ ok: false, error: `未知的 MCP 通道：${mcpId || '(空)'}（该 MCP 走前端卡片链路，不经本代理）` }, 400);
  }
}

// ---------------- GET：可用性探测（设置页状态点） ----------------

export async function GET(req: NextRequest): Promise<Response> {
  if (req.nextUrl.searchParams.get('probe') !== '1') {
    return json({ ok: true, hint: 'POST /api/mcp-proxy 执行 MCP 工具；GET ?probe=1 探测各通道可用性' });
  }
  const probe = async (fn: () => Promise<string>): Promise<string> => {
    try {
      return await fn();
    } catch {
      return '不可达';
    }
  };
  const aihot = await probe(async () => {
    const r = await callAihot('latest', '');
    return r.ok ? '在线（真实数据）' : `异常：${r.text.slice(0, 40)}`;
  });
  const search = await probe(async () => {
    const via = process.env.EXA_API_KEY
      ? 'Exa（已配 Key）'
      : process.env.TAVILY_API_KEY
        ? 'Tavily（已配 Key）'
        : '免费源（无需 Key）';
    return `在线（${via}）`;
  });
  const amap = await probe(async () =>
    process.env.AMAP_KEY ? '在线（已配 Key，真实数据）' : '在线（Key 未配，降级卡片模式）',
  );
  const playwright = await probe(async () => {
    const pw = await loadPlaywright();
    return pw ? '在线（已安装）' : '未安装（P1 后台工具）';
  });
  return json({
    ok: true,
    at: Date.now(),
    channels: { aihot, search, amap, playwright },
  });
}
