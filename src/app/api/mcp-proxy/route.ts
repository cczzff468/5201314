import { NextRequest } from 'next/server';

/**
 * ============================================================================
 * MCP 统一代理路由（v4.2 · 官方 MCP 数据通道）—— 服务端出口
 * ============================================================================
 *
 * 职责（前端 mcp-client.execMcpTool 的唯一后端）：
 *   POST /api/mcp-proxy  body: { mcpId, args }，按 mcpId 分发：
 *     - weather     Open-Meteo 免费无 Key：实时天气 + 3 天预报 + 穿衣建议
 *     - douyin      抖音（Evil0ctal/Douyin_TikTok_Download_API 自部署 REST：
 *                  视频解析/评论/作者/作者视频，免登录访客池真实数据）
 *     - kgmemory    知识图谱（内部记忆通道：[已知事实] 注入查询用）
 *     - mcd         麦当劳官方 MCP（mcp.mcd.cn · Streamable HTTP + Bearer Token）
 *     - xhs         小红书 MCP（SocialDataX 云端托管 / 自部署 · Streamable HTTP）
 *
 * v4.4：bilibili 通道整体下线（机主令「把哔哩哔哩mcp删除」）——注册表已删、
 * REMOVED_MCP_TERMS 已加 B站词，本代理不再提供 bilibili 分发。
 *
 *   附属动作（Key / 路由 / 包名映射管理）：
 *     POST { action: 'getKeyStatus' | 'saveKeys' }     接入配置（Token/端点/Cookie）
 *     POST { action: 'testMcp' }                        官方通道连接测试（工具清单）
 *     POST { action: 'getRouting' | 'saveRouting' }     工具路由降级开关
 *     POST { action: 'getCardPkgs' | 'saveCardPkgs' }   卡片包名映射表
 *
 * mcd/xhs 的实际执行在 src/lib/server/streamable-mcp.ts（通用 JSON-RPC 客户端
 * + 语义映射 + 直连透传）。鉴权凭证只存服务端 AppConfig，读取永远脱敏（只回尾号）。
 */

import { db } from '@/lib/db';
import { kgSearchNodes, kgWriteTriple, kgReadGraph, kgStatus, kgPurgeTerms } from '@/lib/server/memory-graph';
import { getSessionUser } from '@/lib/auth/server';
import { execOfficialMcp, saveMcpKeysFor, buildKeyStatus, testMcpConnection, douyinConfigOf } from '@/lib/server/streamable-mcp';
import { REMOVED_MCP_TERMS, MCP_TRUTH_VERSION } from '@/lib/ios/mcp-registry';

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

// ---------------- 工具路由降级开关（服务端可配） ----------------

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

// ---------------- 卡片包名映射表（服务端可配） ----------------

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

// ---------------- 通道：知识图谱（内部记忆 · [已知事实] 注入查询） ----------------

async function kgQuery(keyword: string): Promise<string> {
  const lines = await kgSearchNodes(keyword);
  if (lines.length === 0) {
    return `知识图谱里没有关于「${keyword}」的记录（如实口径：没查到就是没查到，不要编）。`;
  }
  return `知识图谱「${keyword}」检索结果（${lines.length} 条）：\n${lines.map((l) => `- ${l}`).join('\n')}`;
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

// ---------------- 通道十：抖音（v4.4 新 · Evil0ctal/Douyin_TikTok_Download_API 自部署 REST） ----------------

/**
 * 抖音真实数据通道（机主令「添加抖音：Evil0ctal/Douyin_TikTok_Download_API」）：
 * 自部署 REST /api/v1（docker compose 默认 127.0.0.1:8000，免登录访客池自动铸造
 * 访客身份）。支持：视频/分享链接解析、评论列表、作者主页、作者视频列表——全部
 * 真实数据；抖音关键词搜索需登录态（官方 2483 风控），访客池搜不了 → 如实失败。
 * 响应为异步优先（202 + task_id）：本层用 ?wait= 同步等待 + 任务轮询兑底。
 */
interface DouyinTextResult {
  ok: boolean;
  text: string;
}

/** 数字格式化：播放/点赞数 → 1.2万 / 3.4亿 */
function douyinNum(n: unknown): string {
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return '?';
  if (v >= 100_000_000) return `${(v / 100_000_000).toFixed(1)}亿`;
  if (v >= 10_000) return `${(v / 10_000).toFixed(1)}万`;
  return String(v);
}

/** 从任意形状的响应里按多路径取第一个非空字段（EvilOctal v5 字段名兼容容错） */
function douyinPick(obj: unknown, paths: string[][]): unknown {
  const walk = (o: unknown, path: string[]): unknown => {
    let cur: unknown = o;
    for (const key of path) {
      if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
      cur = (cur as Record<string, unknown>)[key];
    }
    return cur;
  };
  for (const p of paths) {
    const v = walk(obj, p);
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

/** 视频对象 → 可读文本行（标题/作者/数据/链接） */
function douyinVideoLines(item: unknown): string {
  const o = (item ?? {}) as Record<string, unknown>;
  const desc = s(douyinPick(o, [['desc'], ['title'], ['item_desc'], ['video', 'desc']])) || '(无标题)';
  const author = s(douyinPick(o, [['author', 'nickname'], ['nickname'], ['author', 'name']])) || '';
  const digg = douyinNum(douyinPick(o, [['statistics', 'digg_count'], ['digg_count']]));
  const comment = douyinNum(douyinPick(o, [['statistics', 'comment_count'], ['comment_count']]));
  const share = douyinNum(douyinPick(o, [['statistics', 'share_count'], ['share_count']]));
  const play = douyinNum(douyinPick(o, [['statistics', 'play_count'], ['play_count'], ['video', 'play_cnt']]));
  const url = s(douyinPick(o, [['share_url'], ['video', 'share_url'], ['aweme_url'], ['url']])) || '';
  const parts = [
    `《${desc}》`,
    author ? `作者：${author}` : '',
    `点赞 ${digg} · 评论 ${comment} · 分享 ${share}${play !== '?' ? ` · 播放 ${play}` : ''}`,
    url ? `链接：${url}` : '',
  ].filter(Boolean);
  return parts.join('\n');
}

/** 抖音 API 单次请求 + 202 异步任务轮询兑底（最多 3 次、每次 2s） */
async function douyinFetch(
  base: string,
  path: string,
  apiKey: string,
): Promise<{ status: number; data: unknown; err?: string }> {
  const headers: Record<string, string> = { 'user-agent': BROWSER_UA, accept: 'application/json' };
  if (apiKey) {
    headers['x-api-key'] = apiKey;
    headers.authorization = `Bearer ${apiKey}`;
  }
  const doFetch = async (p: string): Promise<{ status: number; data: unknown }> => {
    const res = await fetchT(`${base}${p}`, { headers }, 15000);
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, data };
  };
  try {
    let r = await doFetch(path);
    // 异步任务（202 + task_id）：轮询 /api/v1/tasks/{id} 直到完成（带 wait 优先）
    if (r.status === 202) {
      const taskId = s((r.data as Record<string, unknown> | null)?.task_id);
      if (taskId) {
        for (let i = 0; i < 3; i++) {
          await new Promise((res) => setTimeout(res, 2000));
          const t = await doFetch(`/api/v1/tasks/${encodeURIComponent(taskId)}`);
          const st = s((t.data as Record<string, unknown> | null)?.status);
          if (t.status === 200 && (st === 'done' || st === 'succeeded' || st === 'completed')) {
            return { status: 200, data: (t.data as Record<string, unknown>)?.result ?? t.data };
          }
          if (st === 'failed') return { status: 502, data: t.data, err: '任务执行失败' };
        }
        return { status: 504, data: r.data, err: '异步任务超时（15 秒内未完成）' };
      }
    }
    return r;
  } catch (e) {
    return { status: 0, data: null, err: e instanceof Error ? e.message : String(e) };
  }
}

/** 错误响应 → 如实话术（连接不上/鉴权/风控各给真实原因） */
function douyinErrText(r: { status: number; data: unknown; err?: string }, endpoint: string): string {
  if (r.status === 0) {
    return `抖音服务连不上（${r.err || '网络错误'}）——服务端点 ${endpoint} 不可达。请机主确认 Douyin_TikTok_Download_API 已部署（docker compose -p dtk up -d，默认端口 8000），或到 MCP App › 抖音 › 接入配置修改端点。`;
  }
  if (r.status === 401 || r.status === 403) {
    return `抖音服务鉴权失败（HTTP ${r.status}）——API Key 无效或实例未开放公开端点。请到部署实例「Access › API keys」生成 dtk_ 开头的 Key，填到 MCP App › 抖音 › 接入配置。`;
  }
  const msg = s((r.data as Record<string, unknown> | null)?.message) || s((r.data as Record<string, unknown> | null)?.detail) || r.err || `HTTP ${r.status}`;
  return `抖音通道返回失败：${msg}`;
}

async function callDouyin(args: Record<string, unknown>): Promise<DouyinTextResult> {
  const cfg = await douyinConfigOf();
  const base = cfg.endpoint.replace(/\/$/, '');
  const link = s(args.link) || s(args.url) || s(args.keyword);
  const action = (s(args.action) || (/(comments|评论)/.test(s(args.action) + s(args.keyword)) ? 'comments' : 'parse')).toLowerCase();
  const cursor = s(args.cursor);
  const count = Math.min(50, Math.max(1, Number(args.count) || 20));
  if (!link && action !== 'search') {
    return { ok: false, text: '【失败】mcp_douyin 需要 link（抖音视频/分享/作者页链接，或 sec_user_id）；关键词搜索用 action=search + keyword' };
  }
  try {
    // ---- action=search：抖音关键词搜索（需登录态，访客池大概率 2483 风控 → 如实失败） ----
    if (action === 'search') {
      const kw = s(args.keyword) || link;
      if (!kw) return { ok: false, text: '【失败】mcp_douyin search 需要 keyword' };
      const r = await douyinFetch(base, `/api/v1/douyin/search/posts?keyword=${encodeURIComponent(kw)}&count=${count}`, cfg.apiKey);
      if (r.status !== 200) {
        return { ok: false, text: `抖音关键词搜索失败（${douyinErrText(r, cfg.endpoint)}）。注意：抖音关键词搜索需要登录态（官方 2483 风控，访客池搜不了）——请机主把想看的视频链接发过来，我可以直接解析（action=parse）。` };
      }
      const items = (douyinPick(r.data, [['data', 'items'], ['data', 'videos'], ['data', 'aweme_list'], ['items']]) ?? []) as unknown[];
      if (!Array.isArray(items) || items.length === 0) {
        return { ok: false, text: `抖音搜「${kw}」没查到结果（访客池搜不了或无结果——如实告诉机主，可请 TA 贴视频链接用解析通道）` };
      }
      const lines = [`抖音搜「${kw}」结果（真实数据，前 ${Math.min(items.length, 8)} 条）：`];
      items.slice(0, 8).forEach((v, i) => lines.push(`${i + 1}. ${douyinVideoLines(v)}`));
      return { ok: true, text: lines.join('\n\n') };
    }
    // ---- action=comments：视频评论列表 ----
    if (action === 'comments') {
      const q = /[\d]{6,}/.test(link) && !/^https?:/i.test(link) ? `aweme_id=${encodeURIComponent(link)}` : `url=${encodeURIComponent(link)}`;
      const r = await douyinFetch(base, `/api/v1/douyin/video/comments?${q}&cursor=${encodeURIComponent(cursor || '0')}&count=${count}&sort=hot`, cfg.apiKey);
      if (r.status !== 200) return { ok: false, text: `抖音评论查询失败：${douyinErrText(r, cfg.endpoint)}` };
      const list = (douyinPick(r.data, [['data', 'comments'], ['data', 'list'], ['comments']]) ?? []) as unknown[];
      if (!Array.isArray(list) || list.length === 0) {
        return { ok: true, text: `这条视频的评论没查到（返回空——如实告诉机主，可能视频无评论或风控）` };
      }
      const lines = [`抖音视频评论（真实数据，前 ${Math.min(list.length, 15)} 条热门）：`];
      list.slice(0, 15).forEach((c, i) => {
        const o = (c ?? {}) as Record<string, unknown>;
        const text = s(o.text) || s(o.content) || '(空评论)';
        const nick = s(douyinPick(o, [['user', 'nickname'], ['nickname'], ['user', 'name']])) || '网友';
        const likes = douyinNum(o.digg_count);
        lines.push(`${i + 1}. ${nick}（赞 ${likes}）：${text}`);
      });
      const hasMore = douyinPick(r.data, [['data', 'has_more'], ['has_more']]);
      if (hasMore === true || hasMore === 1) lines.push('（还有更多评论——翻页用 cursor 参数）');
      return { ok: true, text: lines.join('\n') };
    }
    // ---- action=user：作者主页 ----
    if (action === 'user') {
      const q = /^MS4W/.test(link) ? `sec_user_id=${encodeURIComponent(link)}` : `url=${encodeURIComponent(link)}`;
      const r = await douyinFetch(base, `/api/v1/douyin/user?${q}`, cfg.apiKey);
      if (r.status !== 200) return { ok: false, text: `抖音作者查询失败：${douyinErrText(r, cfg.endpoint)}` };
      const u = douyinPick(r.data, [['data', 'user'], ['data'], ['user']]) as Record<string, unknown> | undefined;
      if (!u || typeof u !== 'object') return { ok: false, text: '抖音作者信息返回空（如实告诉机主）' };
      const nick = s(douyinPick(u, [['nickname'], ['name']])) || '(昵称未知)';
      const sig = s(douyinPick(u, [['signature'], ['bio']])).slice(0, 80);
      const followers = douyinNum(douyinPick(u, [['follower_count'], ['follower_cnt'], ['statistics', 'follower_count']]));
      const favorited = douyinNum(douyinPick(u, [['total_favorited'], ['total_favorited_cnt']]));
      const videos = douyinNum(douyinPick(u, [['aweme_count'], ['video_count']]));
      const lines = [
        `抖音作者（真实数据）：${nick}`,
        sig ? `简介：${sig}` : '',
        `粉丝 ${followers} · 获赞 ${favorited} · 作品 ${videos}`,
      ].filter(Boolean);
      return { ok: true, text: lines.join('\n') };
    }
    // ---- action=posts：作者视频列表 ----
    if (action === 'posts') {
      const q = /^MS4W/.test(link) ? `sec_user_id=${encodeURIComponent(link)}` : `url=${encodeURIComponent(link)}`;
      const r = await douyinFetch(base, `/api/v1/douyin/user/posts?${q}&cursor=${encodeURIComponent(cursor || '0')}&count=${count}`, cfg.apiKey);
      if (r.status !== 200) return { ok: false, text: `抖音作者视频查询失败：${douyinErrText(r, cfg.endpoint)}` };
      const items = (douyinPick(r.data, [['data', 'items'], ['data', 'aweme_list'], ['data', 'videos'], ['items']]) ?? []) as unknown[];
      if (!Array.isArray(items) || items.length === 0) return { ok: false, text: '这位作者的视频列表返回空（如实告诉机主；作者页后续页可能需要登录态）' };
      const lines = [`抖音作者视频列表（真实数据，前 ${Math.min(items.length, 8)} 条）：`];
      items.slice(0, 8).forEach((v, i) => lines.push(`${i + 1}. ${douyinVideoLines(v)}`));
      return { ok: true, text: lines.join('\n\n') };
    }
    // ---- action=parse / video（默认）：解析视频链接 ----
    const q = /[\d]{6,}/.test(link) && !/^https?:/i.test(link) ? `aweme_id=${encodeURIComponent(link)}` : `url=${encodeURIComponent(link)}`;
    const r = await douyinFetch(base, `/api/v1/douyin/video?${q}`, cfg.apiKey);
    if (r.status !== 200) return { ok: false, text: `抖音视频解析失败：${douyinErrText(r, cfg.endpoint)}` };
    const item = douyinPick(r.data, [['data', 'aweme_detail'], ['data', 'item'], ['data'], ['aweme_detail']]);
    if (!item || typeof item !== 'object') {
      // 兼容 v4 /api/hybrid/video_data：data 里可能直接嵌视频字段
      const body = douyinPick(r.data, [['data']]) as Record<string, unknown> | undefined;
      if (body && (body.desc || body.title)) {
        return { ok: true, text: `抖音视频解析（真实数据）：\n${douyinVideoLines(body)}` };
      }
      return { ok: false, text: `抖音视频解析返回空（链接可能不是抖音视频/风控拦截——如实告诉机主，请 TA 检查链接）` };
    }
    return { ok: true, text: `抖音视频解析（真实数据）：\n${douyinVideoLines(item)}` };
  } catch (e) {
    return { ok: false, text: `抖音通道异常：${e instanceof Error ? e.message : String(e)}（可能是网络问题，稍后可重试）` };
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

  // ---- 附属动作（路由 / 包名映射） ----
  const action = s(b.action);
  if (action === 'getRouting') {
    return json({ ok: true, routing: { degrade: await readRoutingMode() } });
  }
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
    for (const [cp, v] of Object.entries(pkgsIn)) {
      const raw = s(v);
      if (!raw || !/^[a-zA-Z][a-zA-Z0-9_.]*(\|[a-zA-Z][a-zA-Z0-9_.]*)?$/.test(raw)) continue;
      clean[cp] = raw;
    }
    try {
      await saveCardPkgOverrides(clean);
      return json({ ok: true, text: `包名映射已保存（${Object.keys(clean).length} 项）` });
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
      return json({ ok: true, text: `工具降级开关已设为 ${degrade}` });
    } catch (e) {
      return json({ ok: false, error: `保存失败：${e instanceof Error ? e.message : String(e)}` }, 500);
    }
  }
  if (action === 'getKeyStatus') {
    const mcpId = s(b.mcpId);
    if (!mcpId) return json({ ok: false, error: '缺少 mcpId' }, 400);
    return json({ ok: true, status: await buildKeyStatus(mcpId) });
  }
  if (action === 'saveKeys') {
    const mcpId = s(b.mcpId);
    const values = isPlainObject(b.values) ? b.values : {};
    const clear = b.clear === true;
    const r = await saveMcpKeysFor(mcpId, values, clear);
    return json({ ok: r.ok, text: r.text, error: r.ok ? undefined : r.text });
  }
  if (action === 'testMcp') {
    const mcpId = s(b.mcpId);
    if (!mcpId) return json({ ok: false, error: '缺少 mcpId' }, 400);
    const r = await testMcpConnection(mcpId);
    return json({ ok: r.ok, text: r.text, tools: r.tools, serverName: r.serverName, code: r.code });
  }
  // v4.3 同步点a（机主令「删除MCP时同步清除Memory」）：按注册表已删名单清洗知识图谱。
  // 版本戙5不匹配时客户端 mcp-truth 自动调这里；失败保持 ok=false（下次同步重试）。
  if (action === 'purgeRemovedMcp') {
    // 支持自定义词表（注册表变更前的老客户端兼容）；缺省用注册表已删名单
    const terms = Array.isArray(b.terms)
      ? (b.terms as unknown[]).map((t) => s(t)).filter(Boolean)
      : [...REMOVED_MCP_TERMS];
    const r = await kgPurgeTerms(terms);
    return json({ ok: r.ok, text: r.text, version: MCP_TRUTH_VERSION, removed: { entities: r.removedEntities, relations: r.removedRelations, observations: r.removedObservations } });
  }

  switch (mcpId) {
    case 'mcd':
    case 'xhs': {
      // v4.9.42 自动点单定位（机主令「和地址权限合起来」）：客户端没传坐标时，
      // 用机主联机档案里已授权共享的粗坐标（~1km，联机真实距离同源）——三级兜底第2级。
      // v4.9.75 根修：档案字段叫 locSharedAt（时间戳）——旧代码读 locShared（恒 undefined）
      // 兜底从未生效过；改读 locSharedAt（有共享时间=已授权）。
      let mcdArgs = args;
      if (mcpId === 'mcd' && typeof args.lat !== 'number') {
        try {
          const user = await getSessionUser(req);
          const prof = user ? await db.onlineProfile.findUnique({ where: { userId: user.id } }) : null;
          if (prof?.locSharedAt && typeof prof.lat === 'number' && typeof prof.lng === 'number') {
            mcdArgs = { ...args, lat: prof.lat, lng: prof.lng };
          }
        } catch {
          /* 档案读不到：走默认城市兜底 */
        }
      }
      const r = mcpId === 'mcd' ? await execOfficialMcp(mcpId, mcdArgs) : await execOfficialMcp(mcpId, args);
      return json({ ok: r.ok, text: r.text, error: r.ok ? undefined : r.text, code: r.code });
    }
    case 'kgmemory': {
      const act = s(args.action) || 'query';
      try {
        if (act === 'query') {
          const keyword = s(args.keyword) || s(args.entity) || s(args.target) || s(args.relation);
          if (!keyword) return json({ ok: false, error: 'kgmemory query 需要查询词（keyword）' }, 400);
          return json({ ok: true, text: await kgQuery(keyword) });
        }
        if (act === 'list') {
          const g = await kgReadGraph();
          const entityNames = (g.entities || []).map((e) => e.name || '').filter(Boolean);
          const rels = g.relations || [];
          if (entityNames.length === 0 && rels.length === 0) {
            return json({ ok: true, text: '知识图谱当前为空。' });
          }
          return json({
            ok: true,
            text: `知识图谱（${entityNames.length} 个实体，${rels.length} 条关系）：\n实体：${entityNames.join('、')}\n${rels.map((r) => `- ${r.from || '?'} —[${r.relationType || '?'}]→ ${r.to || '?'}`).join('\n')}`,
          });
        }
        const r = await kgWriteTriple(s(args.entity), s(args.relation), s(args.target), s(args.fact) || undefined);
        return json({ ok: r.ok, text: r.text });
      } catch (e) {
        const st = kgStatus();
        return json({ ok: false, error: `Memory MCP 执行失败（${e instanceof Error ? e.message : String(e)}${st.lastError ? `；子进程：${st.lastError}` : ''}）` }, 500);
      }
    }
    case 'weather': {
      const r = await callWeather(args);
      return json({ ok: r.ok, text: r.text });
    }
    case 'douyin': {
      const r = await callDouyin(args);
      return json({ ok: r.ok, text: r.text });
    }
    default:
      return json({ ok: false, error: `未知的 MCP 通道：${mcpId || '(空)'}（该 MCP 走前端卡片链路，不经本代理）` }, 400);
  }
}

// ---------------- GET（提示信息） ----------------

export async function GET(req: NextRequest): Promise<Response> {
  return json({ ok: true, hint: 'POST /api/mcp-proxy 执行 MCP 工具（weather / douyin / kgmemory / mcd / xhs）' });
}
