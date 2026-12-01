import { NextRequest, NextResponse } from 'next/server';

/**
 * /api/mcp-external —— 外部 MCP 服务 JSON-RPC 2.0 代理（v2.7.0 MCP 应用中心）。
 *
 * 为什么需要代理：浏览器直连外部 MCP 会撞 CORS + 暴露 Key；统一由服务端转发。
 *
 * 协议（Streamable HTTP 形态，兼容纯 JSON 与 SSE 两种响应）：
 *   1. POST initialize（protocolVersion 2024-11-05）→ 捕获 mcp-session-id 响应头（如有）
 *   2. POST notifications/initialized（带会话头；无会话也发，幂等）
 *   3. POST tools/call { name, arguments }（带会话头）→ 解析 result.content[].text
 *   —— initialize 失败（部分服务只支持无状态直调）时跳过握手直接 tools/call。
 *
 * 安全：
 *   - endpoint 必须是 http(s) URL 且限长（不校验内网——本应用常部署于内网，
 *     与既有 geocode/search 代理同口径）；
 *   - 全局速率限制（60 次/分钟）+ 单次调用超时 25s；
 *   - apiKey 只作为 Authorization: Bearer / x-api-key 头转发给目标端点，不落日志。
 */

const MAX_ENDPOINT_LENGTH = 300;
const CALL_TIMEOUT_MS = 25_000;
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
const hitTimes: number[] = [];

function rateLimited(): boolean {
  const now = Date.now();
  while (hitTimes.length && now - hitTimes[0] > RATE_WINDOW_MS) hitTimes.shift();
  if (hitTimes.length >= RATE_LIMIT) return true;
  hitTimes.push(now);
  return false;
}

interface RpcLike {
  jsonrpc?: string;
  id?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string };
}

/** 从 JSON 或 SSE 文本里解出 JSON-RPC 响应（SSE：取最后一条 data: 行）
 *  非 RPC 形态的 JSON（高德风格 {status,info} / {error_msg} / {msg}）也归一成 error 形状 */
async function readRpc(res: Response): Promise<RpcLike | null> {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  try {
    if (ct.includes('text/event-stream')) {
      const text = await res.text();
      const lines = text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith('data:'));
      for (let i = lines.length - 1; i >= 0; i--) {
        const payload = lines[i].slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          return JSON.parse(payload) as RpcLike;
        } catch {
          /* 非 JSON 行继续往前找 */
        }
      }
      return null;
    }
    return asRpc(await res.json());
  } catch {
    return null;
  }
}

/** 非 JSON-RPC 形态的 JSON → 归一（有 result/error 的原样；只有 info/error_msg/msg/message/status 的当错误） */
function asRpc(data: unknown): RpcLike | null {
  if (!data || typeof data !== 'object') return null;
  const r = data as Record<string, unknown>;
  if ('result' in r || 'error' in r || 'tools' in r) return data as RpcLike;
  const bizErr =
    (typeof r.info === 'string' && r.info !== 'OK' && r.info) ||
    (typeof r.error_msg === 'string' && r.error_msg) ||
    (typeof r.msg === 'string' && r.msg) ||
    (typeof r.message === 'string' && r.message) ||
    (typeof r.error === 'string' && r.error);
  if (bizErr) return { error: { code: -32000, message: bizErr } };
  return data as RpcLike;
}

/** 从 JSON-RPC result 里抽 content[].text 合成纯文本（tools/list 则返回工具清单） */
function textOfResult(result: unknown): { text: string; isError: boolean } {
  const r = result as { content?: Array<{ type?: string; text?: unknown }>; isError?: boolean; tools?: unknown[] } | null;
  if (!r || typeof r !== 'object') return { text: '', isError: true };
  if (Array.isArray(r.tools)) {
    const names = (r.tools as Array<{ name?: string }>).map((t) => t?.name ?? '?').filter(Boolean);
    return { text: names.length ? `已连接 · 可用工具 ${names.length} 个：${names.join(', ')}` : '已连接 · 工具清单为空', isError: false };
  }
  const text = Array.isArray(r.content)
    ? r.content.map((c) => (typeof c.text === 'string' ? c.text : '')).join('\n').trim()
    : '';
  return { text, isError: r.isError === true };
}

export async function POST(req: NextRequest) {
  let body: { endpoint?: string; apiKey?: string; tool?: string; args?: Record<string, unknown>; method?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const endpointRaw = (body.endpoint ?? '').trim();
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  if (!endpointRaw || !/^https?:\/\//i.test(endpointRaw) || endpointRaw.length > MAX_ENDPOINT_LENGTH) {
    return NextResponse.json({ error: '端点未配置或不是合法的 http(s) 地址' }, { status: 400 });
  }
  // 端点支持 {key} 占位符（高德等把 Key 放 URL query 的服务，如 https://mcp.amap.com/mcp?key={key}）
  const endpoint = endpointRaw.replace(/\{key\}/g, encodeURIComponent(apiKey));
  if (rateLimited()) {
    return NextResponse.json({ error: '请求过于频繁，请稍后再试' }, { status: 429 });
  }

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
    headers['x-api-key'] = apiKey;
  }

  let session: string | null = null;
  const post = async (method: string, params: Record<string, unknown> | null, withSession: boolean): Promise<{ res: Response; rpc: RpcLike | null }> => {
    const h: Record<string, string> = { ...headers };
    if (withSession && session) h['mcp-session-id'] = session;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now() % 1_000_000 + Math.floor(Math.random() * 1000), method, ...(params ? { params } : {}) }),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) session = sid;
    const rpc = await readRpc(res).catch(() => null);
    return { res, rpc };
  };

  try {
    // ① initialize（失败/不支持也继续——很多服务无状态可直调）
    try {
      await post(
        'initialize',
        { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'cove-mcp-client', version: '1.0.0' } },
        false,
      );
    } catch {
      /* 无状态服务：跳过握手 */
    }
    // ② notifications/initialized（带会话头；失败忽略）
    if (session) {
      try {
        const h: Record<string, string> = { ...headers };
        h['mcp-session-id'] = session;
        await fetch(endpoint, {
          method: 'POST',
          headers: h,
          body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        /* 忽略 */
      }
    }

    // ③ tools/call 或 tools/list（method: 'list' = 连接测试）
    const wantList = body.method === 'list';
    const { res, rpc } = await post(
      wantList ? 'tools/list' : 'tools/call',
      wantList ? {} : { name: body.tool ?? '', arguments: body.args ?? {} },
      true,
    );
    if (res.status !== 200) {
      const detail = res.status === 404 ? '（端点路径可能不对：试试 /mcp 或 /sse 结尾）' : '';
      return NextResponse.json({ error: `上游返回 HTTP ${res.status}${detail}` }, { status: 200 });
    }
    if (!rpc) {
      return NextResponse.json({ error: '上游响应无法解析（非 JSON-RPC 形态）' }, { status: 200 });
    }
    if (rpc.error) {
      return NextResponse.json({ error: rpc.error.message || `JSON-RPC 错误码 ${rpc.error.code ?? '?'}` }, { status: 200 });
    }
    const { text, isError } = textOfResult(rpc.result);
    if (!text) {
      return NextResponse.json({ error: '上游返回空结果（工具不存在或参数不匹配）' }, { status: 200 });
    }
    return NextResponse.json({ ok: true, text, isError });
  } catch (e) {
    const msg = e instanceof Error ? e.message : '网络异常';
    return NextResponse.json({ error: `连接失败：${msg}${/timeout|abort/i.test(msg) ? '（超时：服务不在线或端点不对）' : ''}` }, { status: 200 });
  }
}
