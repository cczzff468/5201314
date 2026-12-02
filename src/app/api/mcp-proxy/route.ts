import { NextRequest } from 'next/server';

/**
 * ============================================================================
 * MCP 统一代理路由（v2.7 → v2.8 · 机主令「MCP 完善行动」+ 本轮升级）—— 服务端出口
 * ============================================================================
 *
 * 职责（前端 mcp-client.execMcpTool 的唯一后端）：
 *   POST /api/mcp-proxy  body: { mcpId, args }
 *   按 mcpId 分发到对应通道执行，统一返回 { ok, text }：
 *     - search      联网搜索三通道降级：Exa(EXA_API_KEY) → Tavily(TAVILY_API_KEY)
 *                   → 免费 z-ai web_search（机主令「AI 认知时间不对」的根治）
 *     - aihot       真实直连 https://aihot.news/api/mcp（Streamable HTTP JSON-RPC，
 *                   实测免鉴权可用：aihot_get_latest/search/daily/weekly…）
 *     - amap        高德 REST 适配（AMAP_KEY；POI/路线/地理编码）
 *     - playwright  Playwright 无头浏览器（服务端装了 playwright 才真实可用，
 *                   未装如实报不可用——绝不假装成功）
 *     - weather     【v2.8 新】Open-Meteo 免费无 Key：真实实时天气 + 3 天预报 + 穿衣建议
 *     - hotlist     【v2.8 新】60s.viki.moe 免费聚合：微博/知乎/头条热搜榜（实测可用）
 *     - express     【v2.8 新】快递100 公开查询：真实物流轨迹（公司自动探测）
 *     - exchange    【v2.8 新】frankfurter.dev（欧洲央行）：真实汇率 + 金额换算
 *     - train12306  【v2.8 升级】12306 公开余票查询：真实车次/时刻/余票（官方端点，
 *                   cookie 引导 + queryG 重定向跟随；失败如实报并回退前端演示口径）
 *     - bilibili    【v2.8 升级】B站公开接口：真实视频搜索（buvid 引导）/排行榜
 *
 *   Key 管理（机主令「网页里配 Key」）：
 *     POST { action: 'getKeys' }  → 已配置 Key 的掩码状态（不回明文）
 *     POST { action: 'saveKeys', keys: { amap?, exa?, tavily? } }  → 存 AppConfig
 *           （管理员登录才可写；数据库 Key 优先于环境变量，写完即时生效无需重启）
 *
 *   GET  /api/mcp-proxy?probe=1   各通道可用性探测（设置页状态点）
 *
 * 卡片型 MCP（瑞幸/滴滴/小红书/微信读书…）不走本路由——前端 mcp-client 本地
 * 生成结构化数据 + 跳转卡片；12306/B站走本路由取真实数据，代理失败时前端
 * 回退本地演示口径（如实标注）。
 */

import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth/server';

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

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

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

// ---------------- Key 中心（机主令「网页里配 Key」：DB 优先于环境变量） ----------------

const MCP_KEYS_ROW = 'mcpKeys';
/**
 * v2.8 Key 字段全集（机主令「每个工具管自己的钥匙」「付费的全归用户配」）：
 * amap/exa/tavily（v2.7）+ baidu_map/tencent_map（地图三选一）+ luckin_token/luckin_expires
 * （瑞幸官方 Token+有效期）+ didi_key（滴滴企业正式接入）。
 */
const MCP_KEY_FIELDS = [
  'amap', 'exa', 'tavily',
  'baidu_map', 'tencent_map',
  'luckin_token', 'luckin_expires',
  'didi_key',
] as const;
type McpKeyField = (typeof MCP_KEY_FIELDS)[number];

/** 环境变量兜底映射（DB 优先，没配走 env——机主已有 env Key 的场景行为不变） */
const KEY_ENV_MAP: Partial<Record<McpKeyField, string>> = {
  amap: 'AMAP_KEY',
  exa: 'EXA_API_KEY',
  tavily: 'TAVILY_API_KEY',
  baidu_map: 'BAIDU_MAP_AK',
  tencent_map: 'TENCENT_MAP_KEY',
};

/** DB Key 缓存（30s TTL：写入后即时失效，读取高频时省一次查询） */
let dbKeysCache: { at: number; v: Record<string, string> } | null = null;

function emptyKeys(): Record<string, string> {
  const v: Record<string, string> = {};
  for (const k of MCP_KEY_FIELDS) v[k] = '';
  return v;
}

async function readDbKeys(): Promise<Record<string, string>> {
  const now = Date.now();
  if (dbKeysCache && now - dbKeysCache.at < 30_000) return dbKeysCache.v;
  const v = emptyKeys();
  try {
    const row = await db.appConfig.findUnique({ where: { key: MCP_KEYS_ROW } });
    if (row?.value) {
      const parsed = JSON.parse(row.value) as Record<string, unknown>;
      if (isPlainObject(parsed)) {
        for (const k of MCP_KEY_FIELDS) v[k] = s(parsed[k]);
      }
    }
  } catch {
    /* DB 异常：全空（各通道自己降级） */
  }
  dbKeysCache = { at: now, v };
  return v;
}

/** 有效值 = 数据库配置 || 环境变量（写库即时生效，热路径 30s 缓存） */
async function effKey(name: McpKeyField): Promise<string> {
  const dbKeys = await readDbKeys();
  const envName = KEY_ENV_MAP[name];
  return dbKeys[name] || (envName ? process.env[envName] || '' : '');
}

async function saveDbKeys(keys: Record<string, string>): Promise<void> {
  const merged = { ...(await readDbKeys()), ...keys };
  const clean: Record<string, string> = {};
  for (const k of MCP_KEY_FIELDS) {
    const v = s(merged[k]);
    if (v) clean[k] = v;
  }
  await db.appConfig.upsert({
    where: { key: MCP_KEYS_ROW },
    update: { value: JSON.stringify(clean) },
    create: { key: MCP_KEYS_ROW, value: JSON.stringify(clean) },
  });
  dbKeysCache = null; // 写完立即失效缓存，下一轮读取即新值
}

// ---------------- v2.9 工具路由降级开关（机主令「降级开关做成服务端可配」） ----------------

/** AppConfig 行：mcpRouting = { degrade: 'auto' | 'on' | 'off' }
 *  - auto（默认）：仅当上游确认因工具数过多报错（客户端熔断标记）才降级注入；
 *  - on：强制降级（意图 Top5 + 平台解析兜底）——特定上游工具数上限很低时用；
 *  - off：永不降级（全量注入是底线，机主令「删除所有截断逻辑」）。 */
const MCP_ROUTING_ROW = 'mcpRouting';

async function readRoutingMode(): Promise<'auto' | 'on' | 'off'> {
  try {
    const row = await db.appConfig.findUnique({ where: { key: MCP_ROUTING_ROW } });
    if (row?.value) {
      const parsed = JSON.parse(row.value) as { degrade?: unknown };
      const d = s(parsed.degrade);
      if (d === 'auto' || d === 'on' || d === 'off') return d;
    }
  } catch {
    /* DB 异常：默认 auto */
  }
  return 'auto';
}

async function saveRoutingMode(degrade: 'auto' | 'on' | 'off'): Promise<void> {
  await db.appConfig.upsert({
    where: { key: MCP_ROUTING_ROW },
    update: { value: JSON.stringify({ degrade }) },
    create: { key: MCP_ROUTING_ROW, value: JSON.stringify({ degrade }) },
  });
}

// ---------------- v3.1 卡片包名映射表（机主令「包名映射表服务端可配」） ----------------

/** AppConfig 行：mcpCardPkgs = { <mcpId>: "pkg" | "pkg|pkgAlt", ... }
 *  覆盖注册表内置包名（mcp-registry card.pkg/pkgAlt）；键缺失 = 回退内置值。
 *  客户端点卡片时 getCardPkgs 拉取合并（60s 缓存）——改包名无需发版/重装 APK。 */
const MCP_CARD_PKGS_ROW = 'mcpCardPkgs';

async function readCardPkgOverrides(): Promise<Record<string, string>> {
  try {
    const row = await db.appConfig.findUnique({ where: { key: MCP_CARD_PKGS_ROW } });
    if (row?.value) {
      const parsed = JSON.parse(row.value) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed || {})) {
        const val = s(v);
        if (val && /^[a-zA-Z][a-zA-Z0-9_.]*(\|[a-zA-Z][a-zA-Z0-9_.]*)?$/.test(val)) out[k] = val;
      }
      return out;
    }
  } catch {
    /* DB 异常：回退内置包名 */
  }
  return {};
}

async function saveCardPkgOverrides(map: Record<string, string>): Promise<void> {
  await db.appConfig.upsert({
    where: { key: MCP_CARD_PKGS_ROW },
    update: { value: JSON.stringify(map) },
    create: { key: MCP_CARD_PKGS_ROW, value: JSON.stringify(map) },
  });
}

/**
 * Key 掩码（v2.8 机主口径：前 6 后 4；短 Key 全打码）——绝不回明文。
 * luckin_expires 是日期不是密钥，原样回（UI 显示有效期）。
 */
function maskKey(v: string | undefined, isDate = false): string {
  const t = String(v || '').trim();
  if (!t) return '';
  if (isDate) return t;
  if (t.length <= 12) return `已配置（****${t.slice(-2)}）`;
  return `已配置（${t.slice(0, 6)}…${t.slice(-4)}）`;
}

// ---------------- 通道一：联网搜索（Exa → Tavily → z-ai 免费） ----------------

interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

async function searchViaExa(query: string): Promise<SearchHit[] | null> {
  const key = await effKey('exa');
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
  const key = await effKey('tavily');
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
  const key = await effKey('amap');
  const query = s(args.query);
  const city = s(args.city) || '北京';
  const action = s(args.action) || 'poi';
  if (!query && action !== 'geocode') return { ok: false, text: '【失败】mcp_amap 缺搜索关键词（query）' };
  if (!key) {
    return {
      ok: true,
      text: `高德开放平台 Key（AMAP_KEY）未配置——当前为降级模式：地点「${query}」的跳转卡片已发出，机主点卡片直达高德查看真实地图数据。在本页「高德地图」行展开填写 Key（存服务器即时生效）后即可返回真实 POI/路线数据。`,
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

// ---------------- 通道三B/三C：百度地图 / 腾讯地图（v2.8 · 配 Key 后真实地点检索） ----------------

async function callBaiduMap(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const key = await effKey('baidu_map');
  const query = s(args.query);
  const city = s(args.city) || '北京';
  if (!query) return { ok: false, text: '【失败】mcp_baidu_map 缺搜索关键词（query）' };
  if (!key) {
    return {
      ok: true,
      text: `百度地图 Key 未配置——降级模式：地点「${query}」的跳转卡片已发出，机主点卡片直达百度地图看真实位置。在本页「百度地图」行展开填 AK（lbsyun.baidu.com 免费申请）后返回真实检索数据。`,
    };
  }
  try {
    const url = `https://api.map.baidu.com/place/v2/search?query=${encodeURIComponent(query)}&region=${encodeURIComponent(city)}&city_limit=true&output=json&ak=${key}`;
    const res = await fetchT(url, { method: 'GET' }, 10000);
    const data = (await res.json()) as { status?: number; results?: Array<{ name?: string; address?: string; province?: string; location?: { lat?: number; lng?: number } }> };
    if (data.status === 0 && data.results && data.results.length > 0) {
      const lines = [`百度地图「${query}」（${city}）检索结果（真实数据）：`];
      data.results.slice(0, 6).forEach((r, i) => {
        const loc = r.location ? ` · 坐标 ${r.location.lng ?? '?'},${r.location.lat ?? '?'}` : '';
        lines.push(`${i + 1}. ${r.name || ''} ${r.address || ''}${r.province ? ` · ${r.province}` : ''}${loc}`);
      });
      lines.push('地图卡片已发出，机主点卡片直达百度地图。');
      return { ok: true, text: lines.join('\n') };
    }
    if (data.status === 0) return { ok: false, text: `百度地图在 ${city} 没搜到「${query}」（如实告诉机主）` };
    return { ok: false, text: `百度地图接口返回 status=${data.status}（常见：AK 无效/配额用完——如实告诉机主检查 Key）` };
  } catch (e) {
    return { ok: false, text: `百度地图通道异常：${e instanceof Error ? e.message : String(e)}` };
  }
}

async function callTencentMap(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const key = await effKey('tencent_map');
  const query = s(args.query);
  const city = s(args.city) || '北京';
  if (!query) return { ok: false, text: '【失败】mcp_tencent_map 缺搜索关键词（query）' };
  if (!key) {
    return {
      ok: true,
      text: `腾讯地图 Key 未配置——降级模式：地点「${query}」的跳转卡片已发出，机主点卡片直达腾讯地图看真实位置。在本页「腾讯地图」行展开填 Key（lbs.qq.com 免费申请）后返回真实检索数据。`,
    };
  }
  try {
    const url = `https://apis.map.qq.com/ws/place/v1/search?keyword=${encodeURIComponent(query)}&boundary=region(${encodeURIComponent(city)},0)&page_size=6&key=${key}`;
    const res = await fetchT(url, { method: 'GET' }, 10000);
    const data = (await res.json()) as { status?: number; message?: string; data?: Array<{ title?: string; address?: string; location?: { lat?: number; lng?: number } }> };
    if (data.status === 0 && data.data && data.data.length > 0) {
      const lines = [`腾讯地图「${query}」（${city}）检索结果（真实数据）：`];
      data.data.slice(0, 6).forEach((r, i) => {
        const loc = r.location ? ` · 坐标 ${r.location.lng ?? '?'},${r.location.lat ?? '?'}` : '';
        lines.push(`${i + 1}. ${r.title || ''} ${r.address || ''}${loc}`);
      });
      lines.push('地图卡片已发出，机主点卡片直达腾讯地图。');
      return { ok: true, text: lines.join('\n') };
    }
    if (data.status === 0) return { ok: false, text: `腾讯地图在 ${city} 没搜到「${query}」（如实告诉机主）` };
    return { ok: false, text: `腾讯地图接口返回 status=${data.status}${data.message ? `（${data.message}）` : ''}——常见：Key 无效/配额用完，如实告诉机主` };
  } catch (e) {
    return { ok: false, text: `腾讯地图通道异常：${e instanceof Error ? e.message : String(e)}` };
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

// ---------------- 通道五：天气 Open-Meteo（v2.8 新 · 免费无 Key · 真实数据） ----------------

/** WMO weather code → 中文天气描述 */
function wmoDesc(code: number): string {
  if (code === 0) return '晴';
  if (code === 1 || code === 2) return '多云';
  if (code === 3) return '阴';
  if (code === 45 || code === 48) return '雾';
  if (code >= 51 && code <= 57) return '毛毛雨';
  if (code >= 61 && code <= 67) return '雨';
  if (code >= 71 && code <= 77) return '雪';
  if (code >= 80 && code <= 82) return '阵雨';
  if (code === 85 || code === 86) return '阵雪';
  if (code >= 95 && code <= 99) return '雷阵雨';
  return '未知天气';
}

/** 气温 → 穿衣/出行建议（诚实口径：按数值给常规建议，不带傲慢的断言） */
function clothingAdvice(temp: number, apparent: number, code: number): string {
  const t = Math.min(temp, apparent);
  if (t <= -5) return '天寒地冻：厚羽绒服+帽子手套围巾全副武装，尽量减少户外时间';
  if (t <= 2) return '很冷：羽绒服或厚棉衣，注意路面结冰';
  if (t <= 9) return '偏冷：厚外套/夹棉服，早晚温差大可加围巾';
  if (t <= 15) return '微凉：风衣/薄外套+长袖，早晚添衣';
  if (t <= 22) return '舒适：长袖衬衫/薄卫衣即可';
  if (t <= 28) return '偏暖：短袖 T 恤没问题，户外注意防晒';
  return '炎热：轻薄透气衣物，多补水，中午避免暴晒';
}

async function callWeather(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const city = s(args.city) || s(args.query) || '北京';
  try {
    // 1) 城市名 → 经纬度（Open-Meteo 地理编码，中文支持实测可用）
    const geo = await fetchT(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh&format=json`,
      { headers: { 'user-agent': BROWSER_UA } },
      10000,
    );
    const geoData = (await geo.json()) as {
      results?: Array<{ name?: string; latitude?: number; longitude?: number; admin1?: string; country?: string }>;
    };
    const hit = geoData.results?.[0];
    if (!hit || typeof hit.latitude !== 'number' || typeof hit.longitude !== 'number') {
      return { ok: false, text: `没查到「${city}」这个城市（Open-Meteo 地理编码无结果——如实告诉机主，可换城市名重试）` };
    }
    // 2) 实时 + 3 天预报
    const fc = await fetchT(
      `https://api.open-meteo.com/v1/forecast?latitude=${hit.latitude}&longitude=${hit.longitude}` +
        `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=3`,
      { headers: { 'user-agent': BROWSER_UA } },
      12000,
    );
    const fcData = (await fc.json()) as {
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        apparent_temperature?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      daily?: { time?: string[]; weather_code?: number[]; temperature_2m_max?: number[]; temperature_2m_min?: number[] };
    };
    const cur = fcData.current;
    if (!cur || typeof cur.temperature_2m !== 'number') {
      return { ok: false, text: `「${city}」天气数据获取失败（Open-Meteo 返回空——如实告诉机主）` };
    }
    const place = `${hit.name || city}${hit.admin1 && hit.admin1 !== hit.name ? `（${hit.admin1}）` : ''}`;
    const lines = [
      `${place}实时天气（Open-Meteo 真实数据）：${wmoDesc(cur.weather_code ?? 0)}，气温 ${cur.temperature_2m}℃（体感 ${cur.apparent_temperature ?? '?'}℃），湿度 ${cur.relative_humidity_2m ?? '?'}%，风速 ${cur.wind_speed_10m ?? '?'} km/h。`,
    ];
    const daily = fcData.daily;
    if (daily?.time?.length) {
      const dayNames = ['今天', '明天', '后天'];
      daily.time.slice(0, 3).forEach((d, i) => {
        const code = daily.weather_code?.[i];
        const min = daily.temperature_2m_min?.[i];
        const max = daily.temperature_2m_max?.[i];
        if (typeof code === 'number' && typeof min === 'number' && typeof max === 'number') {
          lines.push(`${dayNames[i] || d}（${d}）：${wmoDesc(code)}，${min}~${max}℃`);
        }
      });
    }
    lines.push(`穿衣/出行建议：${clothingAdvice(cur.temperature_2m, cur.apparent_temperature ?? cur.temperature_2m, cur.weather_code ?? 0)}。`);
    return { ok: true, text: lines.join('\n') };
  } catch (e) {
    return { ok: false, text: `天气通道异常：${e instanceof Error ? e.message : String(e)}（可能是网络问题，可稍后重试）` };
  }
}

// ---------------- 通道六：热搜聚合 60s.viki.moe（v2.8 新 · 免费无 Key · 实测可用） ----------------

interface HotItem {
  title: string;
  hot_value?: number;
  link?: string;
}

const HOTLIST_SOURCES: Record<string, { ep: string; label: string }> = {
  weibo: { ep: 'weibo', label: '微博热搜' },
  zhihu: { ep: 'zhihu', label: '知乎热榜' },
  toutiao: { ep: 'toutiao', label: '今日头条' },
};

async function fetchOneHotlist(ep: string, label: string, topN: number): Promise<string> {
  const res = await fetchT(`https://60s.viki.moe/v2/${ep}`, { headers: { 'user-agent': BROWSER_UA } }, 12000);
  const data = (await res.json()) as { code?: number; data?: HotItem[] };
  if (data.code !== 200 || !Array.isArray(data.data) || data.data.length === 0) {
    throw new Error(`${label}榜单返回空`);
  }
  const lines = data.data.slice(0, topN).map((it, i) => {
    const hot = typeof it.hot_value === 'number' && it.hot_value > 0 ? `（热度 ${(it.hot_value / 10000).toFixed(0)}万）` : '';
    return `${i + 1}. ${it.title}${hot}`;
  });
  return `${label}（实时·前 ${lines.length} 条）：\n${lines.join('\n')}`;
}

async function callHotlist(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const source = (s(args.source) || 'weibo').toLowerCase();
  try {
    if (source === 'all' || source === '全网' || source === '聚合') {
      // 三榜各取前 6，逐个抓取（任一失败跳过该榜，其余照常）
      const parts: string[] = [];
      for (const { ep, label } of Object.values(HOTLIST_SOURCES)) {
        try {
          parts.push(await fetchOneHotlist(ep, label, 6));
        } catch {
          /* 单榜失败跳过 */
        }
      }
      if (parts.length === 0) return { ok: false, text: '热搜聚合全部榜单都获取失败（60s 数据源不可达——如实告诉机主稍后再试）' };
      return { ok: true, text: parts.join('\n\n') };
    }
    const conf = HOTLIST_SOURCES[source];
    if (!conf) {
      return { ok: false, text: `不支持的热榜源「${source}」——可选：weibo（微博热搜）/ zhihu（知乎热榜）/ toutiao（今日头条）/ all（三榜聚合）` };
    }
    const text = await fetchOneHotlist(conf.ep, conf.label, 10);
    return { ok: true, text };
  } catch (e) {
    return { ok: false, text: `热搜通道异常：${e instanceof Error ? e.message : String(e)}（数据源 60s.viki.moe 可能暂时不可用）` };
  }
}

// ---------------- 通道七：快递100 物流查询（v2.8 新 · 公开接口实测可用） ----------------

const EXPRESS_COMPANIES: Array<{ code: string; names: string[] }> = [
  { code: 'shunfeng', names: ['顺丰', 'sf', '顺丰快递', '顺丰速运'] },
  { code: 'zhongtong', names: ['中通', 'zt', '中通快递'] },
  { code: 'yuantong', names: ['圆通', 'yt', '圆通快递'] },
  { code: 'yunda', names: ['韵达', 'yd', '韵达快递'] },
  { code: 'sto', names: ['申通', 'st', '申通快递'] },
  { code: 'jd', names: ['京东', 'jd', '京东快递', '京东物流'] },
  { code: 'ems', names: ['ems', '邮政', '中国邮政', '邮局'] },
  { code: 'debang', names: ['德邦', 'db', '德邦快递'] },
  { code: 'jtexpress', names: ['极兔', 'j t', 'jt', '极兔速运'] },
];

interface KuaidiTrace {
  time: string;
  context: string;
}

async function queryKuaidi(company: string, number: string): Promise<{ found: boolean; com?: string; traces: KuaidiTrace[] }> {
  const res = await fetchT(
    `https://www.kuaidi100.com/query?type=${encodeURIComponent(company)}&postid=${encodeURIComponent(number)}&temp=${Math.random().toFixed(4)}`,
    { headers: { 'user-agent': BROWSER_UA, referer: 'https://www.kuaidi100.com/' } },
    12000,
  );
  const data = (await res.json()) as { message?: string; nu?: string; com?: string; data?: KuaidiTrace[] };
  const traces = (data.data || []).filter((t) => t && t.context && !t.context.includes('查无结果'));
  return { found: traces.length > 0, com: data.com, traces };
}

async function callExpress(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const number = s(args.number) || s(args.query) || s(args.id);
  if (!number || number.length < 6) return { ok: false, text: '【失败】mcp_express 缺快递单号（number，至少 6 位）' };
  const companyInput = s(args.company);
  try {
    if (companyInput) {
      // 指定快递公司（名称/拼音 → 代码）
      const lower = companyInput.toLowerCase();
      const hit = EXPRESS_COMPANIES.find((c) => c.code === lower || c.names.some((n) => n.toLowerCase() === lower || lower.includes(n.toLowerCase())));
      if (!hit) return { ok: false, text: `不认识的快递公司「${companyInput}」——可直接给单号让系统自动探测公司` };
      const r = await queryKuaidi(hit.code, number);
      if (!r.found) return { ok: false, text: `快递100 没查到单号 ${number}（${companyInput}）的物流记录——如实告诉机主：单号可能还没揽收、或公司不对（可让系统自动探测）` };
      const lines = [`快递 ${number}（${companyInput}）物流轨迹（快递100 真实数据，最新在前）：`];
      r.traces.slice(-6).reverse().forEach((t) => lines.push(`- ${t.time} · ${t.context}`));
      return { ok: true, text: lines.join('\n') };
    }
    // 未指定公司：常用快递逐个探测，取第一个有真实轨迹的
    for (const c of EXPRESS_COMPANIES) {
      const r = await queryKuaidi(c.code, number);
      if (r.found) {
        const label = c.names[0];
        const lines = [`快递 ${number}（${label}·自动识别）物流轨迹（快递100 真实数据，最新在前）：`];
        r.traces.slice(-6).reverse().forEach((t) => lines.push(`- ${t.time} · ${t.context}`));
        return { ok: true, text: lines.join('\n') };
      }
    }
    return {
      ok: false,
      text: `自动探测了顺丰/中通/圆通/韵达/申通/京东/EMS/德邦/极兔都没查到单号 ${number} 的物流——如实告诉机主：单号可能未揽收或公司不在常用列表（可带上公司名重查，如「顺丰 SF1234567890123」）`,
    };
  } catch (e) {
    return { ok: false, text: `快递通道异常：${e instanceof Error ? e.message : String(e)}（可能是网络问题，可稍后重试）` };
  }
}

// ---------------- 通道八：汇率 frankfurter.dev（v2.8 新 · 欧洲央行数据 · 实测可用） ----------------

const CURRENCY_NAMES: Record<string, string> = {
  CNY: '人民币', USD: '美元', EUR: '欧元', JPY: '日元', GBP: '英镑', HKD: '港币',
  KRW: '韩元', SGD: '新加坡元', AUD: '澳元', CAD: '加元', CHF: '瑞士法郎', THB: '泰铢',
};

async function callExchange(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const from = (s(args.from) || s(args.base) || 'USD').toUpperCase();
  const to = (s(args.to) || 'CNY').toUpperCase();
  const amount = Number(args.amount) || 0;
  try {
    const res = await fetchT(
      `https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(from)}&symbols=${encodeURIComponent(to)}`,
      { headers: { 'user-agent': BROWSER_UA } },
      12000,
    );
    if (!res.ok) {
      const body = (await res.text()).slice(0, 120);
      return { ok: false, text: `汇率查询失败（frankfurter 返回 ${res.status}${body ? `：${body}` : ''}——常见原因：货币代码不支持，如加密货币/卢布等非欧洲央行牌价币种）` };
    }
    const data = (await res.json()) as { date?: string; rates?: Record<string, number> };
    const rate = data.rates?.[to];
    if (typeof rate !== 'number') {
      return { ok: false, text: `没查到 ${from} → ${to} 的汇率（欧洲央行不提供该币对——如实告诉机主）` };
    }
    const names = (c: string): string => CURRENCY_NAMES[c] || c;
    const lines = [
      `实时汇率（欧洲央行 · ${data.date || '最新'}）：1 ${from}（${names(from)}）= ${rate} ${to}（${names(to)}）`,
    ];
    if (amount > 0) {
      lines.push(`${amount} ${from} ≈ ${(amount * rate).toFixed(2)} ${to}（按牌价计算，实际以银行结算价为准）`);
    }
    lines.push('（汇率数据来自 frankfurter.dev / 欧洲央行，供参考）');
    return { ok: true, text: lines.join('\n') };
  } catch (e) {
    return { ok: false, text: `汇率通道异常：${e instanceof Error ? e.message : String(e)}（可能是网络问题，可稍后重试）` };
  }
}

// ---------------- 通道九：12306 余票查询（v2.8 升级 · 公开端点实测可用） ----------------

/** 站名 ↔ 电报码映射（station_name.js，进程内缓存） */
let stationMapCache: { at: number; name2code: Map<string, string>; code2name: Map<string, string> } | null = null;

async function loadStations(): Promise<{ name2code: Map<string, string>; code2name: Map<string, string> }> {
  if (stationMapCache && Date.now() - stationMapCache.at < 3600_000) {
    return { name2code: stationMapCache.name2code, code2name: stationMapCache.code2name };
  }
  const name2code = new Map<string, string>();
  const code2name = new Map<string, string>();
  try {
    const res = await fetchT('https://kyfw.12306.cn/otn/resources/js/framework/station_name.js', { headers: { 'user-agent': BROWSER_UA } }, 15000);
    const js = await res.text();
    // 格式：@bjb|北京北|VAP|beijingbei|bjb|0|0357|北京|||
    const re = /@([a-z]+)\|([^|]+)\|([A-Z]+)\|/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(js)) !== null) {
      name2code.set(m[2], m[3]);
      code2name.set(m[3], m[2]);
    }
  } catch {
    /* 解析失败：留空映射，查询会如实报错 */
  }
  stationMapCache = { at: Date.now(), name2code, code2name };
  return { name2code, code2name };
}

/** 12306 会话 cookie（JSESSIONID + SF_cookie_2 + BIGipServerotn；两次 init 收全 + 10 分钟缓存） */
let trainCookieCache: { at: number; cookie: string } | null = null;

async function trainCookie(): Promise<string> {
  if (trainCookieCache && Date.now() - trainCookieCache.at < 600_000) return trainCookieCache.cookie;
  const jar = new Map<string, string>();
  const collect = (res: Response): void => {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const line of list) {
      const m = /^([^=]+=[^;]*)/.exec(line);
      if (m) jar.set(m[1].split('=')[0], m[1]);
    }
  };
  // 12306 两次 init 才发全 cookie（JSESSIONID/SF_cookie_2 + BIGipServerotn——实测单次
  // 只拿到部分，缺 BIGipServerotn 时余票接口回 HTML 错误页）
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetchT('https://kyfw.12306.cn/otn/leftTicket/init', { headers: { 'user-agent': BROWSER_UA } }, 12000);
      collect(res);
    } catch {
      /* 网络异常：用现有 jar 尽力一试 */
    }
  }
  const cookie = [...jar.values()].join('; ');
  trainCookieCache = { at: Date.now(), cookie };
  return cookie;
}

interface TrainRow {
  code: string;
  fromName: string;
  toName: string;
  dep: string;
  arr: string;
  duration: string;
  canBuy: boolean;
  seats: string;
}

/** 座位字段（queryG 行内索引 → 座位名），按 2026 实测行结构 */
const TRAIN_SEAT_FIELDS: Array<{ idx: number; name: string }> = [
  { idx: 32, name: '商务座' },
  { idx: 31, name: '一等座' },
  { idx: 30, name: '二等座' },
  { idx: 33, name: '动卧' },
  { idx: 23, name: '软卧' },
  { idx: 28, name: '硬卧' },
  { idx: 29, name: '硬座' },
  { idx: 26, name: '无座' },
];

async function callTrain12306(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const from = s(args.from) || s(args.from_station) || '北京';
  const to = s(args.to) || s(args.to_station) || '上海';
  let date = s(args.date);
  if (!date) {
    const d = new Date(Date.now() + 86400_000); // 默认明天
    date = d.toISOString().slice(0, 10);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, text: `日期格式不对「${date}」——需要 YYYY-MM-DD（如 2026-12-03）` };
  }
  try {
    const { name2code, code2name } = await loadStations();
    const fromCode = name2code.get(from);
    const toCode = name2code.get(to);
    if (!fromCode || !toCode) {
      return { ok: false, text: `没找到车站「${!fromCode ? from : to}」——请用完整站名（如 北京南/上海虹桥/广州南），带城市字更好匹配` };
    }
    const cookie = await trainCookie();
    const qs = `leftTicketDTO.train_date=${date}&leftTicketDTO.from_station=${fromCode}&leftTicketDTO.to_station=${toCode}&purpose_codes=ADULT`;
    const headers: Record<string, string> = { 'user-agent': BROWSER_UA, referer: 'https://kyfw.12306.cn/otn/leftTicket/init' };
    if (cookie) headers.cookie = cookie;
    // 12306 会在 /query 返回重定向提示 c_url（如 queryG）——跟随真实端点
    let res = await fetchT(`https://kyfw.12306.cn/otn/leftTicket/query?${qs}`, { headers }, 15000);
    let text = await res.text();
    if (text.includes('"status":false') && text.includes('c_url')) {
      const cm = /"c_url":"([^"]+)"/.exec(text);
      if (cm) res = await fetchT(`https://kyfw.12306.cn/otn/${cm[1]}?${qs}`, { headers }, 15000);
      text = await res.text();
    }
    const data = JSON.parse(text) as {
      httpstatus?: number;
      data?: { result?: string[]; flag?: boolean; map?: Record<string, string> };
    };
    const result = data.data?.result;
    if (!Array.isArray(result) || result.length === 0) {
      const detail = typeof data.data?.flag === 'boolean' && !data.data.flag ? '（12306 返回空结果：可能该日期/区间无车或查询受限）' : '';
      return { ok: false, text: `12306 没查到 ${date} ${from} → ${to} 的车次${detail}——如实告诉机主` };
    }
    const map = data.data?.map || {}; // 12306 自带的站码 → 简名映射（兜底用）
    const c2n = (code: string): string => code2name.get(code) || map[code] || code;
    const rows: TrainRow[] = [];
    for (const raw of result) {
      const f = raw.split('|');
      if (f.length < 31) continue;
      rows.push({
        code: f[3] || '',
        fromName: c2n(f[4] || ''),
        toName: c2n(f[5] || ''),
        dep: f[8] || '--:--',
        arr: f[9] || '--:--',
        duration: f[10] || '--:--',
        canBuy: f[11] === 'Y',
        seats: TRAIN_SEAT_FIELDS.filter((sf) => f[sf.idx] && f[sf.idx] !== '--' && f[sf.idx] !== '')
          .map((sf) => `${sf.name}:${f[sf.idx]}`)
          .join(' ') || '座位信息暂缺',
      });
    }
    if (rows.length === 0) {
      return { ok: false, text: `12306 返回了 ${result.length} 行但解析不出有效车次（如实告诉机主：可换日期/站名重试）` };
    }
    const lines = [`${date} ${from} → ${to} 余票查询（12306 真实数据，共 ${rows.length} 班，前 8 班）：`];
    rows.slice(0, 8).forEach((r, i) => {
      lines.push(`${i + 1}. ${r.code} · ${r.fromName} ${r.dep} → ${r.toName} ${r.arr}（历时 ${r.duration}）${r.canBuy ? '' : '· 停售/候补'}${r.seats ? ` · ${r.seats}` : ''}`);
    });
    if (rows.length > 8) lines.push(`（其余 ${rows.length - 8} 班可让机主指定具体车次或车次类型再查）`);
    lines.push('「有」=有票可买，数字=剩余张数，「无/候补」=暂无票。购票以 12306 App 实时为准。');
    return { ok: true, text: lines.join('\n') };
  } catch (e) {
    return { ok: false, text: `12306 通道异常：${e instanceof Error ? e.message : String(e)}（官方接口偶发限流——如实告诉机主稍后重试，前端会自动回退演示口径）` };
  }
}

// ---------------- 通道十：B站（v2.8 升级 · 公开接口实测可用） ----------------

/** buvid3 cookie 缓存（B站反爬需要；30 分钟） */
let biliCookieCache: { at: number; cookie: string } | null = null;

async function biliCookie(): Promise<string> {
  if (biliCookieCache && Date.now() - biliCookieCache.at < 1800_000) return biliCookieCache.cookie;
  const res = await fetchT('https://www.bilibili.com/', { headers: { 'user-agent': BROWSER_UA } }, 12000);
  const setCookies = res.headers.get('set-cookie') || '';
  const m = /buvid3=([^;]+)/.exec(setCookies);
  const cookie = m ? `buvid3=${m[1]}` : '';
  biliCookieCache = { at: Date.now(), cookie };
  return cookie;
}

interface BiliVideo {
  title: string;
  author?: string;
  play?: number;
  danmaku?: number;
  duration?: string;
  arcurl?: string;
}

async function callBilibili(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const keyword = s(args.keyword) || s(args.query);
  const action = s(args.action) || (keyword ? 'search' : 'rank');
  try {
    const headers: Record<string, string> = {
      'user-agent': BROWSER_UA,
      referer: 'https://www.bilibili.com/',
    };
    const cookie = await biliCookie();
    if (cookie) headers.cookie = cookie;
    if (action === 'rank') {
      // 排行榜（无需搜索词；公开接口实测可用）
      const res = await fetchT('https://api.bilibili.com/x/web-interface/ranking/v2', { headers }, 12000);
      const data = (await res.json()) as { code?: number; data?: { list?: Array<{ title?: string; owner?: { name?: string }; stat?: { view?: number } }> } };
      const list = data.data?.list || [];
      if (data.code !== 0 || list.length === 0) return { ok: false, text: 'B站排行榜返回空（如实告诉机主）' };
      const lines = ['B站视频排行榜（实时真实数据，前 10）：'];
      list.slice(0, 10).forEach((v, i) => {
        const play = typeof v.stat?.view === 'number' ? ` · 播放 ${(v.stat.view / 10000).toFixed(1)}万` : '';
        lines.push(`${i + 1}. ${v.title || '(无标题)'}${v.owner?.name ? ` · UP：${v.owner.name}` : ''}${play}`);
      });
      return { ok: true, text: lines.join('\n') };
    }
    // 视频搜索（需要关键词；buvid 引导后实测可用）
    if (!keyword) return { ok: false, text: '【失败】mcp_bilibili 搜索需要关键词（keyword），或用 action=rank 看排行榜' };
    const res = await fetchT(
      `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}&page=1`,
      { headers: { ...headers, referer: 'https://search.bilibili.com/' } },
      12000,
    );
    const data = (await res.json()) as { code?: number; data?: { result?: Array<{ title?: string; author?: string; play?: number; duration?: string; arcurl?: string }> } };
    const result = data.data?.result || [];
    if (data.code !== 0 || result.length === 0) {
      // 搜索失败（被风控/无结果）：降级排行榜如实说明
      const rank = await callBilibili({ action: 'rank' });
      if (rank.ok) {
        return { ok: true, text: `B站搜「${keyword}」暂时没出结果（搜索接口偶发风控）——先给机主排行榜：\n\n${rank.text}` };
      }
      return { ok: false, text: `B站搜「${keyword}」没查到结果（搜索与排行榜都为空——如实告诉机主）` };
    }
    const lines = [`B站搜「${keyword}」结果（真实数据，前 8 条）：`];
    result.slice(0, 8).forEach((v, i) => {
      const play = typeof v.play === 'number' ? ` · 播放 ${(v.play / 10000).toFixed(1)}万` : '';
      lines.push(`${i + 1}. ${(v.title || '(无标题)').replace(/<[^>]+>/g, '')}${v.author ? ` · UP：${v.author}` : ''}${v.duration ? ` · 时长 ${v.duration}` : ''}${play}`);
    });
    return { ok: true, text: lines.join('\n') };
  } catch (e) {
    return { ok: false, text: `B站通道异常：${e instanceof Error ? e.message : String(e)}（可能是网络/风控问题，可稍后重试；前端会回退演示口径）` };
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

  // ---- Key 中心动作（机主令「网页里配 Key」） ----
  const action = s(b.action);
  // v2.9 工具路由降级开关（机主令「降级开关做成服务端可配」）：getRouting 谁都可读
  // （客户端每轮构建请求前查询，60s 缓存）；saveRouting 需管理员（防普通用户关全局路由）。
  if (action === 'getRouting') {
    return json({ ok: true, routing: { degrade: await readRoutingMode() } });
  }
  // v3.1 包名映射表（机主令「包名映射表服务端可配」）：getCardPkgs 谁都可读（客户端点卡片时
  // 查询合并，60s 缓存）；saveCardPkgs 需管理员。值 = "包名" 或 "主|备"（同应用双包名）。
  if (action === 'getCardPkgs') {
    return json({ ok: true, pkgs: await readCardPkgOverrides() });
  }
  if (action === 'saveCardPkgs') {
    const user = await getSessionUser(req);
    if (!user || (user.role !== 'admin' && user.role !== 'super_admin')) {
      return json({ ok: false, error: '需要管理员登录才能配置卡片包名映射' }, 403);
    }
    const pkgsIn = isPlainObject(b.pkgs) ? b.pkgs : {};
    const clean: Record<string, string> = {};
    for (const [mcp, v] of Object.entries(pkgsIn)) {
      const raw = s(v);
      if (!raw || !/^[a-zA-Z][a-zA-Z0-9_.]*(\|[a-zA-Z][a-zA-Z0-9_.]*)?$/.test(raw)) continue;
      clean[mcp] = raw;
    }
    try {
      await saveCardPkgOverrides(clean);
      return json({ ok: true, text: `包名映射已保存（${Object.keys(clean).length} 项，客户端点卡片时 60s 内生效；清空某项即回退注册表内置包名）` });
    } catch (e) {
      return json({ ok: false, error: `保存失败：${e instanceof Error ? e.message : String(e)}` }, 500);
    }
  }
  if (action === 'saveRouting') {
    const user = await getSessionUser(req);
    if (!user || (user.role !== 'admin' && user.role !== 'super_admin')) {
      return json({ ok: false, error: '需要管理员登录才能配置工具路由开关' }, 403);
    }
    const degrade = s((b.routing as { degrade?: unknown } | undefined)?.degrade);
    if (degrade !== 'auto' && degrade !== 'on' && degrade !== 'off') {
      return json({ ok: false, error: 'routing.degrade 只支持 auto / on / off' }, 400);
    }
    try {
      await saveRoutingMode(degrade);
      return json({ ok: true, text: `工具降级开关已设为 ${degrade}（auto=报错才降级 / on=强制降级 / off=永不降级，客户端 60s 内生效）` });
    } catch (e) {
      return json({ ok: false, error: `保存失败：${e instanceof Error ? e.message : String(e)}` }, 500);
    }
  }
  if (action === 'getKeys') {
    const dbKeys = await readDbKeys();
    const keys: Record<string, string> = {};
    for (const k of MCP_KEY_FIELDS) {
      const isDate = k === 'luckin_expires';
      const envName = KEY_ENV_MAP[k];
      keys[k] =
        maskKey(dbKeys[k], isDate) ||
        (envName && process.env[envName] ? `环境变量（${maskKey(process.env[envName], isDate)}）` : '');
    }
    return json({ ok: true, keys });
  }
  if (action === 'saveKeys') {
    // 管理员才可写服务端 Key（防普通注册用户改全局配置）
    const user = await getSessionUser(req);
    if (!user || (user.role !== 'admin' && user.role !== 'super_admin')) {
      return json({ ok: false, error: '需要管理员登录才能配置服务端 Key' }, 403);
    }
    const keysIn = isPlainObject(b.keys) ? b.keys : {};
    const clean: Record<string, string> = {};
    for (const k of MCP_KEY_FIELDS) {
      const v = s(keysIn[k]);
      if (v) clean[k] = v;
    }
    if (Object.keys(clean).length === 0) {
      return json({ ok: false, error: `没有可保存的 Key（fields: ${MCP_KEY_FIELDS.join(' / ')}）` }, 400);
    }
    try {
      await saveDbKeys(clean);
      return json({ ok: true, text: `已保存 ${Object.keys(clean).join('、')} 的 Key（数据库即时生效，无需重启）` });
    } catch (e) {
      return json({ ok: false, error: `保存失败：${e instanceof Error ? e.message : String(e)}` }, 500);
    }
  }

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
      const r = await callAihot(s(args.action) || 'latest', s(args.keyword));
      return json({ ok: r.ok, text: r.text });
    }
    case 'amap': {
      const r = await callAmap(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'baidu_map': {
      const r = await callBaiduMap(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'tencent_map': {
      const r = await callTencentMap(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'playwright': {
      const r = await callPlaywright(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'weather': {
      const r = await callWeather(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'hotlist': {
      const r = await callHotlist(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'express': {
      const r = await callExpress(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'exchange': {
      const r = await callExchange(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'train12306': {
      const r = await callTrain12306(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'bilibili': {
      const r = await callBilibili(args);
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
  const dbKeys = await readDbKeys();
  const search = await probe(async () => {
    const via = dbKeys.exa || process.env.EXA_API_KEY
      ? 'Exa（已配 Key）'
      : dbKeys.tavily || process.env.TAVILY_API_KEY
        ? 'Tavily（已配 Key）'
        : '免费源（无需 Key）';
    return `在线（${via}）`;
  });
  const amap = await probe(async () =>
    dbKeys.amap || process.env.AMAP_KEY ? '在线（已配 Key，真实数据）' : '在线（Key 未配，降级卡片模式）',
  );
  const baidu_map = await probe(async () =>
    dbKeys.baidu_map || process.env.BAIDU_MAP_AK ? '在线（已配 AK，真实数据）' : '在线（AK 未配，降级卡片模式）',
  );
  const tencent_map = await probe(async () =>
    dbKeys.tencent_map || process.env.TENCENT_MAP_KEY ? '在线（已配 Key，真实数据）' : '在线（Key 未配，降级卡片模式）',
  );
  const playwright = await probe(async () => {
    const pw = await loadPlaywright();
    return pw ? '在线（已安装）' : '未安装（P1 后台工具）';
  });
  const weather = await probe(async () => {
    const r = await callWeather({ city: '北京' });
    return r.ok ? '在线（真实数据）' : `异常：${r.text.slice(0, 40)}`;
  });
  const hotlist = await probe(async () => {
    const r = await callHotlist({ source: 'weibo' });
    return r.ok ? '在线（实时榜单）' : `异常：${r.text.slice(0, 40)}`;
  });
  const express = await probe(async () => {
    // 轻探测：无单号时验证快递100 域名连通（不实际查询）
    const res = await fetchT('https://www.kuaidi100.com/', { headers: { 'user-agent': BROWSER_UA } }, 8000);
    return res.ok || res.status === 200 ? '在线（快递100）' : `异常（HTTP ${res.status}）`;
  });
  const exchange = await probe(async () => {
    const r = await callExchange({ from: 'USD', to: 'CNY' });
    return r.ok ? '在线（欧洲央行牌价）' : `异常：${r.text.slice(0, 40)}`;
  });
  const train12306 = await probe(async () => {
    const res = await fetchT('https://kyfw.12306.cn/otn/leftTicket/init', { headers: { 'user-agent': BROWSER_UA } }, 8000);
    return res.status === 200 ? '在线（12306 官方）' : `异常（HTTP ${res.status}）`;
  });
  const bilibili = await probe(async () => {
    const r = await callBilibili({ action: 'rank' });
    return r.ok ? '在线（真实数据）' : `异常：${r.text.slice(0, 40)}`;
  });
  return json({
    ok: true,
    at: Date.now(),
    channels: { aihot, search, amap, baidu_map, tencent_map, playwright, weather, hotlist, express, exchange, train12306, bilibili },
  });
}
