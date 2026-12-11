/**
 * /api/im-qqbot-mcp —— QQ 通道服务兜底代理（v4.9.34，与 im-weixin-mcp 同款）。
 *
 * 网关路径（?XTransformPort=3130 → :3130）不受影响；本路由兜住「直连 dev server
 * (localhost:3000)」访问时打到 Next 的通道请求，避免 404。
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const TARGET = 'http://localhost:3130';

async function proxy(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const upstream = new URL('/', TARGET);
  upstream.search = url.search;
  try {
    const init: RequestInit = {
      method: req.method,
      headers: { 'content-type': req.headers.get('content-type') ?? 'application/json' },
      signal: AbortSignal.timeout(60_000),
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      init.body = await req.text();
    }
    const r = await fetch(upstream, init);
    const body = await r.text();
    return new Response(body, {
      status: r.status,
      headers: { 'content-type': r.headers.get('content-type') ?? 'application/json' },
    });
  } catch (e) {
    return Response.json(
      { ok: false, msg: '通道服务未响应：' + (e instanceof Error ? e.message.slice(0, 80) : '网络错误') },
      { status: 502 },
    );
  }
}

export async function GET(req: Request): Promise<Response> {
  return proxy(req);
}

export async function POST(req: Request): Promise<Response> {
  return proxy(req);
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    },
  });
}
