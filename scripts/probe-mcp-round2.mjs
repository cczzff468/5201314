#!/usr/bin/env node
/** 第二轮探测：路径变体 + AIHOT 真实工具调用测试 */
async function post(url, body, headers) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(headers || {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
}
async function get(url) {
  return fetch(url, { signal: AbortSignal.timeout(8000), headers: { accept: 'text/event-stream, application/json' } });
}

const initMsg = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'cove', version: '1' } } };

const urls = [
  'https://mcp.mcd.cn/',
  'https://mcp.mcd.cn/sse',
  'https://mcp.mcd.cn/api/mcp',
  'https://mcp.dida365.com/',
  'https://mcp.dida365.com/sse',
  'https://mcp.dida365.com/openapi/mcp',
  'https://openapi.tuniu.cn/',
  'https://openapi.tuniu.cn/mcp-server',
  'https://mcp.tuniu.com/mcp',
];

async function main() {
  for (const u of urls) {
    try {
      const r = await post(u, initMsg);
      const t = await r.text().catch(() => '');
      console.log(`${u}  POST→${r.status} [${(r.headers.get('content-type')||'').slice(0,40)}] ${t.slice(0, 100).replace(/\n/g, ' ')}`);
      if (r.status === 405 || r.status === 404) {
        const g = await get(u).catch(() => null);
        if (g) console.log(`   GET→${g.status} [${(g.headers.get('content-type')||'').slice(0,40)}]`);
      }
    } catch (e) {
      console.log(`${u}  ERR ${e.message}`);
    }
  }
  console.log('=== AIHOT 真实调用测试 ===');
  try {
    const url = 'https://aihot.news/api/mcp';
    const init = await post(url, initMsg);
    const sid = init.headers.get('mcp-session-id');
    const h = sid ? { 'mcp-session-id': sid } : {};
    await post(url, { jsonrpc: '2.0', method: 'notifications/initialized' }, h).catch(() => {});
    const call = await post(url, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'aihot_get_latest', arguments: {} } }, h);
    const raw = await call.text();
    let data = raw;
    if (raw.includes('data:')) {
      data = raw.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
    }
    try {
      const j = JSON.parse(data);
      const txt = j?.result?.content?.map(c => c.text).join('') || JSON.stringify(j).slice(0, 300);
      console.log('aihot_get_latest 返回前500字:', txt.slice(0, 500));
    } catch { console.log('原始:', raw.slice(0, 300)); }
  } catch (e) { console.log('AIHOT 调用失败:', e.message); }
}
main();
