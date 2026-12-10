import { NextRequest, NextResponse } from 'next/server';

/**
 * ============================================================================
 * 反内嵌探测 API（v2.8.2 · 机主令「WebView 加"该站点不允许内嵌"失败检测」）
 * ============================================================================
 *
 * AI 内嵌浏览器（iframe WebView）加载 http(s) 前先问本接口：
 * 服务端 fetch 目标 URL（跟随重定向），解析响应头——
 *   - X-Frame-Options: DENY / SAMEORIGIN → 拒内嵌；
 *   - Content-Security-Policy 的 frame-ancestors（不含 *）→ 拒内嵌。
 * 前端拿到 embeddable=false 即：不渲染 iframe，显示「该站点不允许内嵌」提示卡，
 * 并自动降级为系统浏览器打开同一 URL（机主令「失败自动降级为系统浏览器打开」）。
 *
 * 探测失败（网络/超时）≠ 拒嵌：返回 ok:false + embeddable:null，前端按「未知」
 * 照常渲染 iframe（保留原有 6s 慢加载逃生条兜底），绝不误杀可嵌站点。
 *
 * 防护：仅 http(s)、内网地址拒探测（SSRF）、12s 超时、10 分钟内存缓存。
 * 2026-12-02 实测基线（scripts/probe-card-links.py）：mcdonalds.com.cn / lkcoffee.com /
 * xiaohongshu.com / aihot.news 拒内嵌；weather/hotlist/express/exchange 等未见拒绝头。
 */

const PROBE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
const TIMEOUT_MS = 12_000;
const CACHE_TTL_MS = 10 * 60_000;

interface Verdict {
  embeddable: boolean;
  reason: string;
  status: number;
  finalUrl: string;
}

const cache = new Map<string, { at: number; verdict: Verdict }>();

/** SSRF 防护：内网/环回/链路本地地址一律拒探测 */
function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0') return true;
  if (/^(127|10|192\.168|169\.254)\./.test(h)) return true;
  const m = /^172\.(\d+)\./.exec(h);
  if (m) {
    const n = Number(m[1]);
    if (n >= 16 && n <= 31) return true;
  }
  // 十六进制/八进制混淆的内网形态（0x7f.0.0.1 等）
  if (/^(0x|0177|2130706433)/i.test(h)) return true;
  return false;
}

export async function GET(req: NextRequest) {
  const url = (req.nextUrl.searchParams.get('url') || '').trim();
  if (!/^https?:\/\//i.test(url)) {
    return NextResponse.json({ ok: false, error: '仅支持 http(s) 链接' }, { status: 400 });
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return NextResponse.json({ ok: false, error: 'URL 无法解析' }, { status: 400 });
  }
  if (isPrivateHost(parsed.hostname)) {
    return NextResponse.json({ ok: false, error: '内网地址不可探测' }, { status: 400 });
  }

  // 缓存命中（10 分钟内同 URL 直接回）
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json({ ok: true, ...hit.verdict, cached: true });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'user-agent': PROBE_UA, accept: 'text/html,*/*' },
      cache: 'no-store',
    });
    clearTimeout(timer);

    const xfo = (res.headers.get('x-frame-options') || '').trim().toLowerCase();
    const csp =
      (res.headers.get('content-security-policy') || '') +
      '\n' +
      (res.headers.get('content-security-policy-report-only') || '');
    const faMatch = /frame-ancestors[^;\n]*/i.exec(csp);
    const fa = (faMatch ? faMatch[0] : '').trim().toLowerCase();

    let blocked = false;
    let reason = '';
    if (xfo === 'deny' || xfo === 'sameorigin') {
      blocked = true;
      reason = `X-Frame-Options: ${xfo.toUpperCase()}`;
    } else if (fa) {
      // frame-ancestors 显式列白（非通配 *，且不含本站来源）→ 视为拒内嵌
      if (!fa.split(' ').includes('*')) {
        blocked = true;
        reason = `CSP ${fa.slice(0, 80)}`;
      }
    }

    const verdict: Verdict = {
      embeddable: !blocked,
      reason,
      status: res.status,
      finalUrl: res.url || url,
    };
    cache.set(url, { at: Date.now(), verdict });
    return NextResponse.json({ ok: true, ...verdict });
  } catch {
    clearTimeout(timer);
    // 探测失败 ≠ 拒嵌：前端按「未知」渲染 iframe（6s 慢加载逃生条兜底）
    return NextResponse.json({ ok: false, error: '探测失败（网络或超时）', embeddable: null });
  }
}
