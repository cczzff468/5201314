// v3.1 全量 MCP 卡片跳转链路体检（机主令五步法·第一/二步：盘点 + 四关检查）
// 从 mcp-registry 提取全部 21 个 MCP 的 appLink/webUrl，逐条真实 HTTP 探测：
//   关1 主链接有效性：格式合法/https 非明文/非相对路径
//   关3 fallback 可用性：真机浏览器等价打开（curl 实测）→ 状态码/页面标题/正文长度
//                       → 白页/空壳判定（JS-only 壳另注「需浏览器验证」）
// 输出：逐行体检表（JSON + Markdown），供报告与批量修复决策
import { MCP_APPS } from '../src/lib/ios/mcp-registry';

const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

function substitute(url) {
  return url.replace('{query}', encodeURIComponent('咖啡'));
}

async function probe(url) {
  const out = { url, dns: '', status: 0, title: '', bodyLen: 0, textLen: 0, xfo: '', csp: '', err: '' };
  try {
    const u = new URL(url);
    out.dns = u.hostname;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8', 'accept-language': 'zh-CN,zh;q=0.9' },
    });
    clearTimeout(t);
    out.status = res.status;
    out.xfo = res.headers.get('x-frame-options') || '';
    out.csp = (res.headers.get('content-security-policy') || '').slice(0, 60);
    const body = await res.text().catch(() => '');
    out.bodyLen = body.length;
    out.textLen = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length;
    const m = /<title[^>]*>([^<]*)<\/title>/i.exec(body);
    out.title = m ? m[1].trim().slice(0, 60) : '';
  } catch (e) {
    out.err = String(e && e.message ? e.message : e).slice(0, 80);
  }
  return out;
}

// 关1 纯格式检查
function formatCheck(url) {
  const issues = [];
  if (!url) return issues;
  if (/^http:\/\//i.test(url)) issues.push('http明文');
  if (!/^https?:\/\//i.test(url) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) issues.push('非绝对链接');
  if (url.includes('{query}')) issues.push('模板未替换');
  if (/\s/.test(url)) issues.push('含空白');
  return issues;
}

const rows = [];
for (const app of MCP_APPS) {
  const card = app.card || { webUrl: '' };
  const appLink = card.appLink || '';
  const webUrl = card.webUrl ? substitute(card.webUrl) : '';
  const row = {
    id: app.id,
    name: app.name,
    sendsCard: app.sendsCard,
    appLink,
    webUrl,
    linkIssues: [],
    primaryProbe: null,
    fallbackProbe: null,
  };
  if (!app.sendsCard) {
    row.note = '不发卡片（纯数据工具）';
    rows.push(row);
    continue;
  }
  // 关1：格式
  if (appLink) row.linkIssues.push(...formatCheck(appLink).map((x) => `scheme:${x}`));
  if (webUrl) row.linkIssues.push(...formatCheck(webUrl).map((x) => `web:${x}`));
  if (!appLink && !webUrl) row.linkIssues.push('无任何链接');
  // 关3：webUrl 真实探测（fallback H5）
  if (webUrl) row.fallbackProbe = await probe(webUrl);
  rows.push(row);
}

// 汇总
console.log('\n===== MCP 卡片跳转体检（v3.1 实测探测）=====\n');
for (const r of rows) {
  if (!r.sendsCard) {
    console.log(`${r.name}（${r.id}）：不发卡片 ✅ 无跳转行为`);
    continue;
  }
  const fmt = r.linkIssues.length ? `❌格式[${r.linkIssues.join(',')}]` : '✅格式';
  const p = r.fallbackProbe;
  let fb = '—';
  if (p) {
    if (p.err) fb = `❌网络错误(${p.err})`;
    else if (p.status >= 400) fb = `❌HTTP ${p.status}`;
    else if (p.status > 0 && p.textLen < 80 && !p.title) fb = `⚠️空壳(status=${p.status},text=${p.textLen}B,title=无)——疑似白屏或纯JS壳`;
    else fb = `✅HTTP ${p.status}「${p.title}」正文~${p.textLen}B${p.xfo ? ` XFO=${p.xfo}` : ''}`;
  }
  console.log(`${r.name}（${r.id}）| scheme=${r.appLink || '无'} | web=${r.webUrl || '无'} | ${fmt} | fallback实测: ${fb}`);
}
const fs = await import('node:fs');
fs.writeFileSync('/tmp/render/mcp-audit-raw.json', JSON.stringify(rows, null, 2));
console.log('\n原始数据: /tmp/render/mcp-audit-raw.json');
