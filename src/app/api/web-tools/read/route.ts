import { NextRequest } from 'next/server';
import * as cheerio from 'cheerio';

/**
 * AI 网页阅读后端（「AI 专属分屏浏览器」配套，Jina Reader 风格）。
 *
 * 把任意 URL 的网页转换成纯文本（标题/摘要/正文/favicon），给 AI「读网页」用：
 * - 用户在聊天里发链接 → 自动读取正文摘要注入 AI 上下文；
 * - AI 调 openWebBrowser 打开网页 → 返回正文让 AI 立刻能讨论内容；
 * - 分屏浏览器「阅读模式」渲染同款数据。
 *
 * 实现：服务端 fetch（桌面 UA + 15s 超时 + 3MB 截断）+ cheerio 正文抽取
 * （剔除 script/style/nav/footer 等噪音节点，优先 article/main 正文容器，
 * 段落文本按 \n 连接；中文页面段落密度打分兜底）。
 *
 * 防护：仅 http(s)、内网地址拒读、60s 内存缓存、每分钟 20 次限流。
 */

export interface WebPageRead {
  url: string;
  title: string;
  desc: string;
  siteName: string;
  favicon: string;
  text: string;
  textLen: number;
  truncated: boolean;
}

const MAX_TEXT = 5000; // 正文上限（AI 上下文友好）
const MAX_HTML = 3 * 1024 * 1024; // 3MB HTML 截断
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
// 小红书专用移动 UA：桌面 UA 会被反爬拦截/回空壳页；移动 Safari UA 拿到的是带
// og 元信息 + window.__INITIAL_STATE__ 的 SSR 页面，正文才有机会抽出来
const UA_MOBILE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

/** 小红书域名（短链 + 主站）：需要移动 UA + __INITIAL_STATE__ 解析特殊照顾 */
function isXhsUrl(u: URL): boolean {
  const h = u.hostname.toLowerCase();
  return h === 'xhslink.cn' || h.endsWith('.xhslink.cn') || h === 'xiaohongshu.com' || h.endsWith('.xiaohongshu.com');
}

/** 小红书 SSR 页 __INITIAL_STATE__ 解析（笔记标题 + 正文 desc）：
 *  XHS 页面正文全在 window.__INITIAL_STATE__ 里，DOM 几乎没文本（cheerio 抽不到）；
 *  实测两种结构都要兼容：分享页 state.noteData.data.noteData，网页版 state.note.noteDetailMap[noteId].note；
 *  状态 JSON 里还有裸 undefined 值，先洗成 null 再 parse。 */
function extractXhsNote(html: string): string {
  try {
    const m = html.match(/window\.__INITIAL_STATE__\s*=\s*([\s\S]*?)<\/script>/);
    if (!m) return '';
    const json = m[1]
      .trim()
      .replace(/\s*;?\s*$/, '')
      .replace(/(:|\[|\{|,)\s*undefined(?=\s*[,\]\}])/g, '$1null');
    const state = JSON.parse(json) as Record<string, unknown>;
    const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
    const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    const pick = (note: Record<string, unknown>): string => {
      const title = str(note.title);
      const desc = str(note.desc);
      const text = [title, desc].filter(Boolean).join('\n');
      return text.replace(/\s/g, '').length >= 10 ? text.slice(0, MAX_TEXT) : '';
    };
    // 路径 1：分享页（未登录 SSR）—— noteData.data.noteData
    const share = asObj(asObj(asObj(state.noteData).data).noteData);
    if (share.title !== undefined || share.desc !== undefined) {
      const hit = pick(share);
      if (hit) return hit;
    }
    // 路径 2：网页版结构 —— note.noteDetailMap[noteId].note
    const map = asObj(asObj(state.note).noteDetailMap);
    for (const v of Object.values(map)) {
      const hit = pick(asObj(asObj(v).note));
      if (hit) return hit;
    }
  } catch {
    /* 解析失败静默，走后面的兑底 */
  }
  return '';
}

/* ---------------- 限流 + 缓存 ---------------- */

const RATE_LIMIT = 20;
const rateWindow: number[] = [];
const CACHE_TTL = 60_000;
const cache = new Map<string, { at: number; page: WebPageRead }>();

function rateLimited(): boolean {
  const now = Date.now();
  while (rateWindow.length > 0 && now - rateWindow[0] > 60_000) rateWindow.shift();
  if (rateWindow.length >= RATE_LIMIT) return true;
  rateWindow.push(now);
  return false;
}

/** 安全校验：仅 http(s) 公网页面（本机/内网/非常规端口拒读，防 SSRF） */
function assertPublicHttpUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('URL 格式不正确');
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('只支持 http/https 链接');
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local') || h === '0.0.0.0') {
    throw new Error('不支持读取本机地址');
  }
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h)) {
    throw new Error('不支持读取内网地址');
  }
  return u;
}

/** 抽取正文（cheerio）：优先语义容器，段落按换行连接，保序去噪 */
function extractWithCheerio(html: string, baseUrl: string): Omit<WebPageRead, 'url' | 'textLen' | 'truncated'> {
  const $ = cheerio.load(html);

  // 元信息
  const title =
    ($('meta[property="og:title"]').attr('content') || $('title').first().text() || $('h1').first().text() || '')
      .trim()
      .slice(0, 160) || '(无标题)';
  const desc =
    (
      $('meta[name="description"]').attr('content') ||
      $('meta[property="og:description"]').attr('content') ||
      ''
    )
      .trim()
      .slice(0, 300);
  const siteName = ($('meta[property="og:site_name"]').attr('content') || '').trim().slice(0, 80);
  let favicon =
    $('link[rel~="icon"]').first().attr('href') ||
    $('link[rel="shortcut icon"]').first().attr('href') ||
    '/favicon.ico';
  try {
    favicon = new URL(favicon, baseUrl).toString();
  } catch {
    favicon = '';
  }

  // 噪音剔除
  $('script,style,noscript,template,svg,iframe,form,button,select,nav,header,footer,aside,'
    + '[role="navigation"],[role="banner"],[role="complementary"],[aria-hidden="true"],.nav,.menu,.sidebar,.footer,.header,.comment,.comments,.breadcrumb,.share,.related,.recommend,.ad,.ads,.advertise,.copyright,.pagination')
    .remove();

  // 正文容器优先级：article > main > [role=main] > #content/.content/.article > body
  // （按候选内文本密度选最佳：导航壳 main 时常被嵌 article 套住，密度最大者正文最纯）
  const candidates = ['article', 'main', '[role="main"]', '#content', '.content', '#article', '.article', '#main'];
  let bestSel = '';
  let bestScore = 0;
  for (const sel of candidates) {
    const el = $(sel).first();
    if (el.length === 0) continue;
    const score = (el.text() || '').replace(/\s+/g, '').length;
    if (score > bestScore) {
      bestScore = score;
      bestSel = sel;
    }
  }
  const scope = bestSel ? $(bestSel).first() : $.root();
  const paragraphs: string[] = [];
  const push = (t: string) => {
    const clean = t.replace(/[ \t\u00a0]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
    if (clean && clean.length >= 2) paragraphs.push(clean);
  };

  const blocks = scope.find('p,li,h1,h2,h3,h4,blockquote,pre,td,dd');
  if (blocks.length > 0) {
    blocks.each((_i, el) => {
      push($(el).text());
    });
  } else {
    // 兜底：整棵树按换行切
    for (const line of (scope.text() || '').split('\n')) push(line);
  }

  // 去重相邻重复行（分页/版权重复）
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const p of paragraphs) {
    const k = p.slice(0, 80);
    if (seen.has(k)) continue;
    seen.add(k);
    lines.push(p);
  }

  const full = lines.join('\n');
  return {
    title,
    desc,
    siteName,
    favicon,
    text: full.slice(0, MAX_TEXT),
  };
}

export async function GET(req: NextRequest) {
  const url = (req.nextUrl.searchParams.get('url') || '').trim();
  if (!url) {
    return Response.json({ ok: false, error: '缺少 url 参数' }, { status: 400 });
  }
  if (rateLimited()) {
    return Response.json({ ok: false, error: '读网页太频繁了，稍等一分钟再试' }, { status: 429 });
  }
  let normUrl: URL;
  try {
    normUrl = assertPublicHttpUrl(url);
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : 'URL 不合法' }, { status: 400 });
  }

  const cacheKey = normUrl.toString();
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL) {
    return Response.json({ ok: true, cached: true, page: hit.page });
  }

  try {
    const xhs = isXhsUrl(normUrl);
    let res = await fetch(cacheKey, {
      headers: {
        'User-Agent': xhs ? UA_MOBILE : UA,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15_000),
      cache: 'no-store',
    });
    // 小红书反爬重试：首个 UA 被拦（461 等）→ 换另一个 UA 再试一次，提高成功率
    if (!res.ok && xhs) {
      res = await fetch(cacheKey, {
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
          Referer: 'https://www.xiaohongshu.com/',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(15_000),
        cache: 'no-store',
      });
    }
    if (!res.ok) {
      return Response.json({ ok: false, error: `网页返回 ${res.status}` }, { status: 502 });
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!/text\/html|application\/xhtml|text\/plain/.test(ct)) {
      return Response.json({ ok: false, error: `不支持的网页类型：${ct.split(';')[0] || '未知'}` }, { status: 415 });
    }
    const html = (await res.text()).slice(0, MAX_HTML);
    const extracted = extractWithCheerio(html, res.url || cacheKey);
    let text = extracted.text;
    // 小红书专治：SSR 壳页 DOM 正文是「打开App查看更多」刷屏重复文案（无意义），
    // 直接改走 __INITIAL_STATE__ 笔记数据，不让他混进正文
    if (xhs) {
      const stateText = extractXhsNote(html);
      if (stateText) {
        text = stateText;
        // 笔记作者等信息补在标题里，让 AI 能聊「谁发的」
        if (extracted.title && extracted.title !== '小红书' && extracted.title !== '(无标题)') {
          text = `${extracted.title}\n${text}`;
        }
      }
    }
    // JS 动态渲染页兑底（其他 SPA）：DOM 抽不到正文时用 og:title/og:description/
    // meta description 元信息拼成最小可读文本
    if (text.replace(/\s/g, '').length < 30) {
      const metaBits = [extracted.title !== '(无标题)' ? extracted.title : '', extracted.desc].filter(Boolean);
      const metaText = metaBits.join('\n').slice(0, MAX_TEXT);
      if (metaText.replace(/\s/g, '').length >= 15) text = metaText;
    }
    const page: WebPageRead = {
      url: res.url || cacheKey,
      ...extracted,
      text: text.slice(0, MAX_TEXT),
      textLen: Math.min(text.length, MAX_TEXT),
      truncated: text.length >= MAX_TEXT,
    };
    if (page.text.replace(/\s/g, '').length < 30) {
      // 诚实报错（反编造链路）：错误文案会透传给 AI，明确告知读不到、不许编造
      const err = xhs
        ? '小红书页面反爬校验/需要登录，服务端读不到正文（不要编造内容，请机主自己看或复制内容给你）'
        : '这个网页没有可读的正文（可能是纯脚本渲染页面）';
      return Response.json({ ok: false, error: err, page }, { status: 422 });
    }
    cache.set(cacheKey, { at: Date.now(), page });
    return Response.json({ ok: true, page });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const friendly = /timeout|aborted/i.test(msg) ? '网页加载超时（15 秒）' : `读取失败：${msg.slice(0, 100)}`;
    return Response.json({ ok: false, error: friendly }, { status: 502 });
  }
}
