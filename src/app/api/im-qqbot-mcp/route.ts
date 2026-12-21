/**
 * /api/im-qqbot-mcp —— QQ 通道服务兜底代理（v32 QQ 通道恢复）。
 *
 * 与 /api/im-weixin-mcp（v4.9.34）同款：通道前端（lib/ios/im-channels.ts）fetch 相对路径
 * /api/im-qqbot-mcp?XTransformPort=3130，预览走 Caddy 网关时由 XTransformPort 直接转到
 * :3130 mini-service，本路由不参与；但「直连 dev server（localhost:3000）」访问页面时
 * 请求打到 Next 3000，没有本路由就 404——把请求原样转发到 :3130 通道服务，
 * 网关路径（XTransformPort）与本路径都能通。
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const TARGET = 'http://localhost:3130';

async function proxy(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const upstream = new URL('/', TARGET);
  // 查询参数透传（含 XTransformPort——虽直连场景用不到，保留以防中间层校验）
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
