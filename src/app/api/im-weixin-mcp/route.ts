/**
 * /api/im-weixin-mcp —— 微信通道服务兜底代理（v4.9.34）。
 *
 * 背景：通道前端（lib/ios/im-channels.ts）fetch 相对路径 /api/im-weixin-mcp?XTransformPort=3120，
 * 预览走 Caddy 网关时由 XTransformPort 直接转到 :3120 mini-service，本路由不参与；
 * 但「直连 dev server（localhost:3000）」访问页面时（本机调试/agent-browser 验证/某些预览路径），
 * 请求打到 Next 3000，而 src/app/api 下并无 im-weixin-mcp 路由 → 404（日志实锤：
 * POST /api/im-weixin-mcp?XTransformPort=3120 404 in 18.4s）。
 *
 * 对策：本路由把请求原样转发到 :3120 通道服务——网关路径（XTransformPort）与本路径
 * 都能通，通道状态/操作不再因访问入口不同而随机失效。
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const TARGET = 'http://localhost:3120';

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
