'use client';

/**
 * 浏览器直连 OpenAI 兼容 API 工具。
 *
 * 背景：本项目前端部署在云端，服务器端代理（/api/chat、/api/settings/*）无法访问
 * 用户所在局域网的 API（如手机/家庭内网跑的网关 http://192.168.1.5:7863/v1）。
 * 对这类地址，改由「用户的浏览器」直接请求目标 API（同网可达），并解析 SSE 流。
 * 若网关未开启跨域（CORS），直连会失败并给出针对性提示。
 */

import type { ApiConfig } from '@/lib/ios/store';
import { lookupKnownProviderModels, knownProviderHint } from '@/lib/known-provider-models';

// ---------------- 地址判断 ----------------

/** 是否私有/本机地址（云端服务器大概率不可达，需浏览器直连） */
export function isPrivateApiUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) return true;
    if (/^10\./.test(host)) return true;
    if (/^192\.168\./.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
    return false;
  } catch {
    return false;
  }
}

// ---------------- 端点归一化（与 /api/chat 服务器端逻辑一致） ----------------

/** baseUrl 归一化候选：完整端点 / /v1 结尾 / 裸域名，自动修 /v1/v1 */
function buildCandidates(baseUrl: string, suffix: 'chat/completions' | 'models'): string[] {
  const trimmed = baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/(\/v\d+)\/v\d+$/, '$1')
    .replace(/(\/v\d+)\/v\d+(?=\/chat\/completions)/, '$1');
  const stripMarker = (u: string): string => {
    const idx = u.indexOf('chat/completions');
    return idx === -1 ? u : u.slice(0, idx).replace(/\/+$/, '');
  };
  const base = suffix === 'chat/completions' ? trimmed : stripMarker(trimmed);
  if (base.endsWith(`/${suffix}`)) return [base];
  if (/\/v\d+$/.test(base)) return [`${base}/${suffix}`];
  return [`${base}/v1/${suffix}`, `${base}/${suffix}`];
}

function authHeaders(apiKey: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(apiKey.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {}),
  };
}

/** 直连失败的统一友好提示（fetch 抛错 = 网络不通或 CORS 拦截，两者无法区分；本机网关给出针对性指引） */
export function directFetchErrorHint(rawUrl?: string): string {
  try {
    const host = rawUrl ? new URL(rawUrl.trim()).hostname.toLowerCase() : '';
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return '浏览器直连失败：本机网关需允许跨域（CORS）——LM Studio 开启「Enable CORS」；Ollama 设 OLLAMA_ORIGINS=*；其他网关请开启跨域支持';
    }
  } catch {
    // URL 解析失败用通用提示
  }
  return '浏览器直连失败：请确认当前设备与该 API 在同一网络，且 API 已允许跨域访问（CORS）';
}

// ---------------- 测试连接（非流式，极小请求） ----------------

export interface DirectTestResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  error?: string;
}

export async function directTest(config: ApiConfig, timeoutMs = 45000): Promise<DirectTestResult> {
  // v2.2.2：20s → 45s——部分中转/冷启动服务商首响应可超过 20s（聊天链路本身 60s），
  // 过短会把「能用但慢」误报成「连接不上」（机主反馈：聊天能发但测试连接总失败）
  const model = config.model.trim() || 'gpt-4o-mini';
  const candidates = buildCandidates(config.baseUrl, 'chat/completions');

  // 参数兼容（与服务器端 /api/settings/test 一致）：新模型要求 max_completion_tokens、只支持默认温度
  let useMaxCompletion = false;
  let curTemperature: number | undefined = config.temperature;

  let lastErr: unknown = null;
  for (const url of candidates) {
    // 参数兼容重试：最多 3 次（原始 → 换 max_completion_tokens → 去掉 temperature）
    for (let attempt = 0; attempt < 3; attempt++) {
      const body = JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'ping' }],
        ...(curTemperature === undefined ? {} : { temperature: curTemperature }),
        ...(useMaxCompletion ? { max_completion_tokens: 16 } : { max_tokens: 16 }),
        stream: false,
      });
      const startedAt = Date.now();
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: authHeaders(config.apiKey),
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        const latencyMs = Date.now() - startedAt;
        if (res.ok) return { ok: true, latencyMs, model };
        // 读错误体给出具体原因（401/403/404/429…）
        const raw = await res.text().catch(() => '');
        let msg = '';
        try {
          const parsed = JSON.parse(raw) as { error?: unknown; message?: unknown };
          if (typeof parsed.error === 'string') msg = parsed.error;
          else if (parsed.error && typeof parsed.error === 'object' && typeof (parsed.error as { message?: unknown }).message === 'string') {
            msg = (parsed.error as { message: string }).message;
          } else if (typeof parsed.message === 'string') msg = parsed.message;
        } catch {
          // 非 JSON
        }
        if (res.status === 400) {
          // 按上游提示逐项调整后重试
          if (!useMaxCompletion && /max_completion_tokens|unsupported parameter.{0,40}max_tokens/i.test(msg)) {
            useMaxCompletion = true;
            continue;
          }
          if (curTemperature !== undefined && /temperature/i.test(msg)) {
            curTemperature = undefined;
            continue;
          }
        }
        const friendly =
          res.status === 401
            ? 'API Key 无效或未授权（401）'
            : res.status === 404
              ? '接口路径或模型不存在（404），请检查 API 地址与模型名'
              : msg || raw.slice(0, 160) || `上游接口返回 ${res.status}`;
        return { ok: false, latencyMs, model, error: friendly };
      } catch (err) {
        lastErr = err;
        // CORS 兑底：改用「简单请求」（text/plain、不带 Authorization，本地网关通常不需要 Key），
        // 不触发预检 OPTIONS。能拉取模型（GET 简单请求）但 POST 被预检拦住的网关可由此修复。
        try {
          const res2 = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body,
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (res2.ok) return { ok: true, latencyMs: Date.now() - startedAt, model };
          if (res2.status === 400) {
            // 兑底路径同样支持参数兼容重试（换 max_completion_tokens / 去温度）
            const raw2 = await res2.text().catch(() => '');
            let msg2 = '';
            try {
              const p2 = JSON.parse(raw2) as { error?: unknown; message?: unknown };
              if (typeof p2.error === 'string') msg2 = p2.error;
              else if (p2.error && typeof p2.error === 'object' && typeof (p2.error as { message?: unknown }).message === 'string') {
                msg2 = (p2.error as { message: string }).message;
              } else if (typeof p2.message === 'string') msg2 = p2.message;
            } catch {
              msg2 = raw2.slice(0, 160);
            }
            if (!useMaxCompletion && /max_completion_tokens|unsupported parameter.{0,40}max_tokens/i.test(msg2)) {
              useMaxCompletion = true;
              continue;
            }
            if (curTemperature !== undefined && /temperature/i.test(msg2)) {
              curTemperature = undefined;
              continue;
            }
          }
        } catch {
          // 兑底也失败：换下一个候选
        }
        break; // 网络不通：换下一个候选
      }
    }
  }
  return {
    ok: false,
    latencyMs: 0,
    model,
    error: lastErr instanceof Error && /timeout|abort/i.test(lastErr.message)
      ? '浏览器直连超时：地址不可达或网络受限'
      : directFetchErrorHint(config.baseUrl),
  };
}

// ---------------- 拉取模型 ----------------

/** 从任意形态的模型列表响应提取 id（{data:[...]} / {models:[...]} / 裸数组） */
function extractModelIds(payload: unknown): string[] {
  const ids: string[] = [];
  const push = (item: unknown): void => {
    if (typeof item === 'string') {
      if (item && !ids.includes(item)) ids.push(item);
      return;
    }
    if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const id = obj.id ?? obj.name ?? obj.model;
      if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id);
    }
  };
  if (Array.isArray(payload)) payload.forEach(push);
  else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.data)) obj.data.forEach(push);
    else if (Array.isArray(obj.models)) obj.models.forEach(push);
  }
  return ids.sort((a, b) => a.localeCompare(b));
}

/** 浏览器直连拉取模型列表；接口可达但无模型列表时返回空数组 + hint */
export async function directFetchModels(
  baseUrl: string,
  apiKey: string,
  timeoutMs = 15000
): Promise<{ models: string[]; error?: string; hint?: string }> {
  const candidates = buildCandidates(baseUrl, 'models');
  const headers: Record<string, string> = {};
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

  let lastErr: unknown = null;
  let sawAnyResponse = false;
  for (const url of candidates) {
    try {
      const res = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(timeoutMs) });
      sawAnyResponse = true;
      if (res.status === 401) {
        // v4.9.21：已知「无模型列表接口」服务商（讯飞 MaaS 等）网关先验签——
        // 没填 Key/Key 未授权也是 401；直接给内置清单（聊天可用与否由测试连接判定）
        const known401 = lookupKnownProviderModels(baseUrl);
        if (known401) return { models: known401.models, hint: knownProviderHint(known401) };
        return { models: [], error: 'API Key 无效或未授权（401）' };
      }
      if (res.status === 404 || res.status === 405 || res.status === 501) {
        // 该路径不存在：尝试下一个候选（很多网关只有 chat/completions）
        continue;
      }
      if (!res.ok) return { models: [], error: `服务返回异常（HTTP ${res.status}）` };
      const payload: unknown = await res.json().catch(() => null);
      if (!payload) continue;
      const models = extractModelIds(payload);
      if (models.length > 0) return { models };
      // v4.9.21 已知无模型列表接口的服务商（讯飞星辰 MaaS 等）：内置文档常用模型
      const known1 = lookupKnownProviderModels(baseUrl);
      if (known1) return { models: known1.models, hint: knownProviderHint(known1) };
      return {
        models: [],
        hint: '该 API 未提供模型列表接口，不影响聊天使用；请直接手动填写模型名。',
      };
    } catch (err) {
      lastErr = err;
    }
  }
  if (sawAnyResponse) {
    // 有响应但都没解析出模型（多候选全 404 等）：先查已知服务商内置清单，
    // 再优雅降级为手动填写，不误报网络错误
    const known2 = lookupKnownProviderModels(baseUrl);
    if (known2) return { models: known2.models, hint: knownProviderHint(known2) };
    return {
      models: [],
      hint: '该 API 未提供模型列表接口，不影响聊天使用；请直接手动填写模型名。',
    };
  }
  return {
    models: [],
    error:
      lastErr instanceof Error && /timeout|abort/i.test(lastErr.message)
        ? '浏览器直连超时：地址不可达或网络受限'
        : directFetchErrorHint(baseUrl),
  };
}

// ---------------- 统一模型拉取（服务器代理 + 浏览器直连双通道并集） ----------------

/**
 * 为什么需要双通道并集：部分 API（中转/反代/WAF）对「云端服务器出口 IP」与「用户本机 IP」
 * 返回不同的模型列表（地区过滤、按 IP 限流、边缘缓存不一致等），单一通道经常只能看到子集
 * ——机主反馈「同一个地址和密钥，拉取模型变少了」正是这种场景。两条通道并行拉取取并集，
 * 再并入本地缓存（按 地址+Key 记忆）：列表只增不减，服务商临时抽风也不会「变少」。
 */

export interface UnifiedModelsResult {
  /** 并集合并后的模型列表（排序去重；可能全部来自本地缓存） */
  models: string[];
  /** 双通道与缓存都没有拿到模型时的致命错误 */
  error?: string;
  /** 接口可达但无模型列表接口 / 本次实时拉取失败仅展示缓存 等降级说明 */
  hint?: string;
  /** 服务器代理通道拿到的模型数 */
  viaServer: number;
  /** 浏览器直连通道拿到的模型数 */
  viaDirect: number;
  /** true = 双通道实时拉取都失败，models 完全来自上次成功拉取的缓存 */
  fromCacheOnly: boolean;
}

const MODELS_CACHE_KEY = 'aiphone:models-cache:v1';
const MODELS_CACHE_MAX_ENTRIES = 20;
const MODELS_CACHE_MAX_MODELS = 800;

interface ModelsCacheEntry {
  models: string[];
  at: number;
}

type ModelsCache = Record<string, ModelsCacheEntry>;

function readModelsCache(): ModelsCache {
  try {
    const raw = window.localStorage.getItem(MODELS_CACHE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: ModelsCache = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const modelsRaw = (v as { models?: unknown }).models;
      if (!Array.isArray(modelsRaw)) continue;
      const models = modelsRaw.filter((m): m is string => typeof m === 'string');
      const atRaw = (v as { at?: unknown }).at;
      out[k] = { models, at: typeof atRaw === 'number' ? atRaw : 0 };
    }
    return out;
  } catch {
    return {};
  }
}

function writeModelsCache(cacheKey: string, models: string[]): void {
  try {
    const cache = readModelsCache();
    cache[cacheKey] = { models: models.slice(0, MODELS_CACHE_MAX_MODELS), at: Date.now() };
    // LRU 收敛：最多保留 20 个「地址+Key」组合，防止长期使用膨胀
    const entries = Object.entries(cache).sort((a, b) => b[1].at - a[1].at);
    const trimmed: ModelsCache = {};
    for (const [k, v] of entries.slice(0, MODELS_CACHE_MAX_ENTRIES)) trimmed[k] = v;
    window.localStorage.setItem(MODELS_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // localStorage 不可用（隐私模式等）：跳过缓存，不影响本次拉取
  }
}

/** 多列表并集去重排序 */
function unionModels(...lists: string[][]): string[] {
  const set = new Set<string>();
  for (const list of lists) for (const m of list) if (typeof m === 'string' && m) set.add(m);
  return [...set].sort((a, b) => a.localeCompare(b));
}

/**
 * 统一拉取模型列表：服务器代理与浏览器直连并行请求、结果并集、并入本地缓存（只增不减）。
 * 任意通道成功即有结果；双通道都失败但有缓存 → 返回缓存（fromCacheOnly）；
 * 双通道都失败且无缓存 → 返回合并后的错误。四个设置页（聊天/识图/语音/画图）共用。
 */
export async function pullModelsUnified(baseUrl: string, apiKey: string): Promise<UnifiedModelsResult> {
  // 服务器代理通道（自身网络异常返回 null，不打断另一条通道）
  const serverPull = fetch('/api/settings/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseUrl, apiKey }),
  })
    .then(
      async (res) =>
        ({
          ok: res.ok,
          data: (await res.json().catch(() => null)) as
            | { models?: string[]; hint?: string; error?: string; url?: string; directOnly?: boolean }
            | null,
        }) as { ok: boolean; data: { models?: string[]; hint?: string; error?: string; url?: string; directOnly?: boolean } | null },
    )
    .catch(() => null);

  // 浏览器直连通道（内网地址 / 对服务器出口受限的服务商经常只有这条路能拿到完整列表）
  const directPull = directFetchModels(baseUrl, apiKey).catch(() => null);

  const [serverOut, directOut] = await Promise.all([serverPull, directPull]);

  const serverModels =
    serverOut?.data && Array.isArray(serverOut.data.models) ? serverOut.data.models : [];
  const directModels = directOut && Array.isArray(directOut.models) ? directOut.models : [];
  const live = unionModels(serverModels, directModels);

  const cacheKey = `${baseUrl.trim()}|${apiKey.trim()}`;
  const cached = readModelsCache()[cacheKey]?.models ?? [];
  const merged = live.length > 0 ? unionModels(live, cached) : cached;

  if (merged.length > 0) {
    if (live.length > 0) {
      writeModelsCache(cacheKey, merged);
      // v4.9.21：拉到模型但带说明（如「讯飞 MaaS 无列表接口，展示的是文档常用模型」）
      // ——hint 一并透传，面板打开的同时说明文案照常展示
      const liveHint =
        (typeof serverOut?.data?.hint === 'string' ? serverOut.data.hint : '') ||
        (directOut && typeof directOut.hint === 'string' ? directOut.hint : '');
      return {
        models: merged,
        viaServer: serverModels.length,
        viaDirect: directModels.length,
        fromCacheOnly: false,
        ...(liveHint ? { hint: liveHint } : {}),
      };
    }
    // 双通道实时拉取都失败，但有历史缓存：展示缓存并说明（不标红，模型选用不受影响）
    return {
      models: merged,
      viaServer: 0,
      viaDirect: 0,
      fromCacheOnly: true,
      hint: `本次实时拉取未成功（网络受限），已展示上次成功拉取的 ${merged.length} 个模型，可直接选用或手动输入`,
    };
  }

  // 没有任何模型：接口可达但没有模型列表接口 → 优雅降级提示；都失败 → 合并错误
  const serverHint = typeof serverOut?.data?.hint === 'string' ? serverOut.data.hint : '';
  const directHint = directOut && typeof directOut.hint === 'string' ? directOut.hint : '';
  if (serverHint || directHint) {
    return { models: [], viaServer: 0, viaDirect: 0, fromCacheOnly: false, hint: serverHint || directHint };
  }
  const serverErr = serverOut?.data?.error ?? (serverOut ? '' : '服务器代理不可达');
  const directErr = directOut?.error ?? '';
  const error =
    serverErr && directErr && serverErr !== directErr
      ? `${serverErr}；浏览器直连也不可用：${directErr}`
      : serverErr || directErr || '拉取模型失败，请稍后重试';
  return { models: [], viaServer: 0, viaDirect: 0, fromCacheOnly: false, error };
}

// ---------------- 识图（非流式多模态，图片理解用） ----------------

/** 从非流式多模态响应提取文本（复用 pickDelta：兼容 string / 分段数组两种 content） */
function pickVisionText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const obj = payload as Record<string, unknown>;
  const choices = Array.isArray(obj.choices) ? obj.choices : [];
  const first: unknown = choices[0];
  if (first && typeof first === 'object') {
    const rec = first as { message?: unknown; delta?: unknown };
    const t = pickDelta(rec.message) || pickDelta(rec.delta);
    if (t) return t;
  }
  if (typeof obj.content === 'string') return obj.content;
  if (typeof obj.response === 'string') return obj.response;
  return '';
}

/**
 * 浏览器直连识图：把图片（data URL）作为多模态 user 消息发给用户配置的接口，
 * 非流式取回描述文本。与 directTest 同款兜底（CORS 简单请求重试）与 400 参数兼容重试。
 */
export async function directVisionDescribe(
  config: Pick<ApiConfig, 'baseUrl' | 'apiKey' | 'model'>,
  images: string[],
  text: string,
  systemPrompt: string,
  timeoutMs = 60000
): Promise<string> {
  const model = config.model.trim();
  const candidates = buildCandidates(config.baseUrl, 'chat/completions');
  const content: unknown[] = [
    { type: 'text', text: text.trim() || '请描述这张图片' },
    ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
  ];
  const body = JSON.stringify({
    ...(model ? { model } : {}),
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content },
    ],
    max_tokens: 512,
    stream: false,
  });

  /** 从非 2xx 响应提取错误 message（同 directTest） */
  const readError = async (res: Response): Promise<string> => {
    const raw = await res.text().catch(() => '');
    try {
      const parsed = JSON.parse(raw) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === 'string') return parsed.error;
      if (parsed.error && typeof parsed.error === 'object' && typeof (parsed.error as { message?: unknown }).message === 'string') {
        return (parsed.error as { message: string }).message;
      }
      if (typeof parsed.message === 'string') return parsed.message;
    } catch {
      // 非 JSON
    }
    return raw.slice(0, 160);
  };

  let lastErr: unknown = null;
  for (const url of candidates) {
    // 参数兼容重试：最多 3 次（原始 → 换 max_completion_tokens → 去 temperature——识图本就不带温度，保留结构对齐）
    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: authHeaders(config.apiKey),
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        lastErr = err;
        // CORS 兜底：简单请求（text/plain、不带 Authorization）避开预检
        try {
          const res2 = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body,
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (res2.ok) return pickVisionText(await res2.json().catch(() => null));
        } catch {
          // 兜底也失败：换下一个候选
        }
        break; // 网络不通：换下一个候选
      }
      if (!res.ok) {
        const msg = await readError(res);
        if (res.status === 400 && attempt === 0 && /max_completion_tokens|unsupported parameter.{0,40}max_tokens/i.test(msg)) {
          // 新模型拒绝 max_tokens：改用 max_completion_tokens 重试一次
          const retryBody = JSON.stringify({
            ...(model ? { model } : {}),
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content },
            ],
            max_completion_tokens: 512,
            stream: false,
          });
          try {
            const res2 = await fetch(url, {
              method: 'POST',
              headers: authHeaders(config.apiKey),
              body: retryBody,
              signal: AbortSignal.timeout(timeoutMs),
            });
            if (res2.ok) return pickVisionText(await res2.json().catch(() => null));
          } catch {
            // 重试失败走统一错误
          }
        }
        throw new Error(
          res.status === 401
            ? 'API Key 无效或未授权（401）'
            : res.status === 404
              ? '接口路径或模型不存在（404），请检查识图 API 地址与模型名'
              : msg || `识图接口返回 ${res.status}`
        );
      }
      const text2 = pickVisionText(await res.json().catch(() => null));
      if (text2.trim()) return text2.trim();
      throw new Error('识图接口返回了空内容');
    }
  }
  throw new Error(
    lastErr instanceof Error && /timeout|abort/i.test(lastErr.message)
      ? '识图直连超时：地址不可达或网络受限'
      : directFetchErrorHint(config.baseUrl)
  );
}

// ---------------- 聊天（SSE 流式） ----------------

interface DirectChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

/** 从 SSE chunk 提取增量文本（兼容 delta / message / 多模态分段） */
function pickDelta(part: unknown): string {
  if (typeof part !== 'object' || part === null) return '';
  const content = (part as { content?: unknown }).content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((p) =>
        p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string'
          ? (p as { text: string }).text
          : ''
      )
      .join('');
  }
  return '';
}

function extractDeltaText(chunk: unknown): string {
  if (typeof chunk !== 'object' || chunk === null) return '';
  let choices = (chunk as { choices?: unknown }).choices;
  if (!Array.isArray(choices)) choices = [chunk];
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first: unknown = choices[0];
  if (typeof first !== 'object' || first === null) return '';
  const rec = first as { delta?: unknown; message?: unknown };
  return pickDelta(rec.delta) || pickDelta(rec.message);
}

/**
 * 浏览器直连流式聊天：请求上游 SSE，逐段回调 onDelta（增量），返回完整文本。
 * 上游返回非流式 JSON / 纯文本时也能解析（一次性回调）。
 */
export async function directChatStream(
  config: ApiConfig,
  messages: DirectChatMessage[],
  onDelta: (delta: string) => void,
  timeoutMs = 120000
): Promise<string> {
  const model = config.model.trim() || 'gpt-4o-mini';
  const candidates = buildCandidates(config.baseUrl, 'chat/completions');

  // 参数兼容（与服务器端 /api/chat 一致）：按上游 400 报错换 max_completion_tokens / 去温度后重试
  let useMaxCompletion = false;
  let curTemperature: number | undefined = config.temperature;

  const makeBody = (): string =>
    JSON.stringify({
      model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      ...(curTemperature === undefined ? {} : { temperature: curTemperature }),
      ...(useMaxCompletion ? { max_completion_tokens: config.maxTokens } : { max_tokens: config.maxTokens }),
      stream: true,
    });

  /** 从非 2xx 响应提取错误 message */
  const readError = async (res: Response): Promise<string> => {
    const raw = await res.text().catch(() => '');
    try {
      const parsed = JSON.parse(raw) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === 'string') return parsed.error;
      if (parsed.error && typeof parsed.error === 'object' && typeof (parsed.error as { message?: unknown }).message === 'string') {
        return (parsed.error as { message: string }).message;
      }
      if (typeof parsed.message === 'string') return parsed.message;
    } catch {
      // 非 JSON
    }
    return raw.slice(0, 160);
  };

  let lastErr: unknown = null;
  for (const url of candidates) {
    // 参数兼容重试：最多 3 次
    for (let attempt = 0; attempt < 3; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: authHeaders(config.apiKey),
          body: makeBody(),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        lastErr = err;
        // CORS 兑底：改用「简单请求」（text/plain、不带 Authorization）避开预检，
        // 供本地网关（未开预检支持）场景使用
        try {
          const res2 = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: makeBody(),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (res2.ok) {
            return await consumeStream(res2, onDelta);
          }
          if (res2.status === 400) {
            // 兑底路径同样支持参数兼容重试
            const msg2 = await readError(res2);
            if (!useMaxCompletion && /max_completion_tokens|unsupported parameter.{0,40}max_tokens/i.test(msg2)) {
              useMaxCompletion = true;
              continue;
            }
            if (curTemperature !== undefined && /temperature/i.test(msg2)) {
              curTemperature = undefined;
              continue;
            }
          }
        } catch {
          // 兑底也失败：换下一个候选
        }
        break; // 网络不通：换下一个候选
      }

      if (!res.ok) {
        const msg = await readError(res);
        if (res.status === 400) {
          if (!useMaxCompletion && /max_completion_tokens|unsupported parameter.{0,40}max_tokens/i.test(msg)) {
            useMaxCompletion = true;
            continue;
          }
          if (curTemperature !== undefined && /temperature/i.test(msg)) {
            curTemperature = undefined;
            continue;
          }
        }
        const friendly =
          res.status === 401
            ? 'API Key 无效或未授权（401）'
            : res.status === 404
              ? '接口路径或模型不存在（404），请检查 API 地址与模型名'
              : msg || `上游接口返回 ${res.status}`;
        throw new Error(friendly);
      }

      // ---- 流式：逐行解析 SSE ----
      return await consumeStream(res, onDelta);
    }
  }

  throw new Error(
    lastErr instanceof Error && /timeout|abort/i.test(lastErr.message)
      ? '浏览器直连超时：地址不可达或网络受限'
      : directFetchErrorHint(config.baseUrl)
  );
}

/** 读取直连响应体：SSE 逐段回调 + 非流式 JSON / 纯文本兜底，返回完整文本 */
async function consumeStream(res: Response, onDelta: (delta: string) => void): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let acc = '';
  const handleLine = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return false;
    const payload = trimmed.slice(5).trim();
    if (!payload) return false;
    if (payload === '[DONE]') return true;
    try {
      const delta = extractDeltaText(JSON.parse(payload));
      if (delta) {
        acc += delta;
        onDelta(delta);
      }
    } catch {
      // 忽略无法解析的行
    }
    return false;
  };
  let done = false;
  for (;;) {
    const { done: streamDone, value } = await reader.read();
    if (streamDone) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (handleLine(line)) {
        done = true;
        break;
      }
    }
    if (done) break;
  }
  if (!done && buffer.trim()) handleLine(buffer);

  // ---- 非流式 JSON / 纯文本响应兜底 ----
  if (!acc.trim()) {
    const raw = buffer.trim();
    if (raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const choices = Array.isArray(parsed.choices) ? (parsed.choices as unknown[]) : [];
        const first = choices[0];
        let text = '';
        if (first && typeof first === 'object') {
          const rec = first as { message?: unknown; delta?: unknown };
          text = pickDelta(rec.message) || pickDelta(rec.delta);
        }
        if (!text && typeof parsed.content === 'string') text = parsed.content;
        if (!text && typeof parsed.response === 'string') text = parsed.response;
        if (text) {
          acc = text;
          onDelta(text);
        }
      } catch {
        // 非 JSON，忽略
      }
    } else if (raw && !raw.startsWith('data:')) {
      acc = raw;
      onDelta(raw);
    }
  }
  return acc;
}

// ---------------- v1.9.23 工具轮直连（Function Calling 非流式） ----------------

/**
 * 浏览器直连·纯文本补全（非流式，无 tools）：给 /api/chat 代理走不通的场合
 * （内网/本机地址被服务器 502 directOnly 拒绝、或代理暂不可用）用的最后兜底——
 * 例如吃醋决策链（jealousy-lock.callJealousyLlm）：messages + config 直接发上游，
 * 取回 choices[0].message.content。失败抛错（调用方静默降级）。
 */
export async function directCompleteText(
  config: Pick<ApiConfig, 'baseUrl' | 'apiKey' | 'model' | 'temperature' | 'maxTokens'>,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  timeoutMs = 75_000,
): Promise<string> {
  const model = (config.model || '').trim() || 'gpt-4o-mini';
  const candidates = buildCandidates(config.baseUrl, 'chat/completions');
  let lastErr = '上游不可用';
  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: authHeaders(config.apiKey),
        body: JSON.stringify({
          model,
          messages,
          temperature: typeof config.temperature === 'number' ? config.temperature : 0.7,
          max_tokens: config.maxTokens > 0 ? config.maxTokens : 2048,
          stream: false,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        lastErr = `直连 ${res.status}`;
        continue;
      }
      const data: unknown = await res.json().catch(() => null);
      const text = pickVisionText(data);
      if (text.trim()) return text;
      lastErr = '直连返回空内容';
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastErr);
}

/** 工具轮直连消息（与 chat-stream-store 的 FcMessage 同形状） */
interface DirectToolMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string | null;
  tool_calls?: unknown;
  tool_call_id?: string;
  name?: string;
}

/** 工具轮直连结果：上游 choices[0].message 最小形状（content + 可选 tool_calls） */
export interface DirectToolRoundResult {
  content: string | null;
  tool_calls?: Array<{ id?: string; type?: string; function?: { name?: string; arguments?: string } }>;
}

/**
 * 浏览器直连工具轮（非流式）：内网地址 / 服务器代理不可达时的 FC 兜底通道。
 * 带 tools + tool_choice:auto 请求上游，返回 choices[0].message（含 tool_calls）。
 * 上游 400 且报 tools 不支持 → 抛 TOOLS_UNSUPPORTED（客户端降级走流式）；
 * 其余错误抛带原因的 Error（与 directChatStream 同风格）。
 */
export async function directChatJson(
  config: ApiConfig,
  messages: DirectToolMessage[],
  tools: Array<{ type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }>,
  timeoutMs = 110_000,
  toolChoice: 'auto' | 'required' | { name: string } = 'auto',
): Promise<DirectToolRoundResult> {
  const model = config.model.trim() || 'gpt-4o-mini';
  const candidates = buildCandidates(config.baseUrl, 'chat/completions');
  const mapped = messages.map((m) => ({
    role: m.role,
    content: m.content ?? '',
    ...(m.tool_calls !== undefined ? { tool_calls: m.tool_calls } : {}),
    ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
    ...(m.name ? { name: m.name } : {}),
  }));
  let useMaxCompletion = false;
  let curTemperature: number | undefined = config.temperature;
  let curChoice: 'auto' | 'required' | { type: 'function'; function: { name: string } } =
    typeof toolChoice === 'object' ? { type: 'function', function: { name: toolChoice.name } } : toolChoice;
  const makeBody = (withTools: boolean): string =>
    JSON.stringify({
      model,
      messages: mapped,
      ...(withTools && tools.length > 0 ? { tools, tool_choice: curChoice } : {}),
      ...(curTemperature === undefined ? {} : { temperature: curTemperature }),
      ...(useMaxCompletion ? { max_completion_tokens: config.maxTokens } : { max_tokens: config.maxTokens }),
      stream: false,
    });

  let lastErr: unknown = null;
  for (const url of candidates) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: authHeaders(config.apiKey),
          body: makeBody(true),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        lastErr = err;
        break; // 网络不通（CORS/断网）：换下一个候选
      }
      if (!res.ok) {
        let msg = '';
        try {
          msg = (await res.text()).slice(0, 400);
        } catch {
          /* 忽略 */
        }
        if (res.status === 400) {
          if (!useMaxCompletion && /max_completion_tokens|unsupported parameter.{0,40}max_tokens/i.test(msg)) {
            useMaxCompletion = true;
            continue;
          }
          if (curTemperature !== undefined && /temperature/i.test(msg)) {
            curTemperature = undefined;
            continue;
          }
          // v1.9.31：上游不支持 tool_choice:'required' → 退回 auto 重试；
          // v6.0：指定函数名（硬路由）不被支持 → 先退 required 再退 auto
          if (typeof curChoice === 'object' && /tool_choice/i.test(msg)) {
            curChoice = 'required';
            continue;
          }
          if (curChoice === 'required' && /tool_choice/i.test(msg)) {
            curChoice = 'auto';
            continue;
          }
          if (/tool|function.?call/i.test(msg)) {
            throw new Error('TOOLS_UNSUPPORTED');
          }
        }
        const friendly =
          res.status === 401
            ? 'API Key 无效或未授权（401）'
            : res.status === 404
              ? '接口路径或模型不存在（404），请检查 API 地址与模型名'
              : msg || `上游接口返回 ${res.status}`;
        throw new Error(friendly);
      }
      // 成功：抽出 choices[0].message
      try {
        const data: unknown = await res.json();
        const message =
          data && typeof data === 'object'
            ? ((data as { choices?: Array<{ message?: unknown }> }).choices?.[0]?.message ?? null)
            : null;
        if (message && typeof message === 'object') {
          const rec = message as { content?: unknown; tool_calls?: DirectToolRoundResult['tool_calls'] };
          return {
            content: typeof rec.content === 'string' ? rec.content : null,
            ...(Array.isArray(rec.tool_calls) ? { tool_calls: rec.tool_calls } : {}),
          };
        }
        throw new Error('上游返回里没有 choices[0].message');
      } catch (e) {
        if (e instanceof Error && e.message !== '上游返回里没有 choices[0].message') throw e;
        throw new Error('上游返回不是合法 JSON');
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('浏览器直连工具轮失败：所有候选端点不可达');
}
