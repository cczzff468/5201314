#!/usr/bin/env node
/**
 * MCP 端点真实连通性探测脚本（用户令「看看所有的能不能用」）
 * 对每个 HTTP 型 MCP 端点发 MCP JSON-RPC initialize + tools/list，记录真实结果。
 */
const EP = 'https://';

const endpoints = [
  { id: 'mcd', name: '麦当劳', url: 'https://mcp.mcd.cn/mcp' },
  { id: 'dida', name: '滴答清单', url: 'https://mcp.dida365.com/mcp' },
  { id: 'aihot', name: 'AIHOT', url: 'https://aihot.news/api/mcp' },
  { id: 'tuniu', name: '途牛', url: 'https://openapi.tuniu.cn/mcp' },
  { id: 'tuniu2', name: '途牛(alt path)', url: 'https://openapi.tuniu.cn/mcp/' },
  { id: 'variflight', name: '飞常准', url: 'https://flightadsb.variflight.com/mcp' },
  { id: 'amap-open', name: '高德开放平台', url: 'https://restapi.amap.com/v3/geocode/geo?address=北京' },
];

function post(url, body, headers) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(headers || {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
}

async function probeMcp(ep) {
  const out = { id: ep.id, name: ep.name, url: ep.url, ok: false, note: '', tools: null };
  try {
    // 1) initialize
    const init = await post(ep.url, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'cove-probe', version: '1.0' } } });
    out.httpStatus = init.status;
    const ct = init.headers.get('content-type') || '';
    out.contentType = ct;
    if (!init.ok) {
      const t = await init.text().catch(() => '');
      out.note = `HTTP ${init.status}: ${t.slice(0, 160)}`;
      return out;
    }
    // sessionId 握手（Streamable HTTP 惯例）
    const sid = init.headers.get('mcp-session-id');
    out.sessionId = sid ? 'yes' : 'no';
    const h2 = sid ? { 'mcp-session-id': sid } : {};
    // 2) tools/list（需要 initialize notifications/initialized？有些服务器不要求）
    try { await post(ep.url, { jsonrpc: '2.0', method: 'notifications/initialized' }, h2); } catch {}
    const list = await post(ep.url, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, h2);
    if (list.ok) {
      const raw = await list.text();
      // SSE 或 JSON
      let data = raw;
      if (raw.startsWith('event:') || raw.includes('data:')) {
        const lines = raw.split('\n').filter(l => l.startsWith('data:'));
        data = lines.map(l => l.slice(5).trim()).join('') || raw;
      }
      try {
        const j = JSON.parse(data);
        const tools = j?.result?.tools;
        if (Array.isArray(tools)) {
          out.tools = tools.map(t => t.name).slice(0, 30);
          out.toolCount = tools.length;
          out.ok = true;
          out.note = 'initialize + tools/list 成功';
        } else if (j?.error) {
          out.note = `RPC错误: ${JSON.stringify(j.error).slice(0, 200)}`;
          out.ok = init.ok; // 至少 initialize 通了
        } else {
          out.note = `非标准响应: ${data.slice(0, 200)}`;
        }
      } catch {
        out.note = `响应非JSON: ${raw.slice(0, 200)}`;
      }
    } else {
      out.note = `tools/list HTTP ${list.status}`;
      out.ok = init.ok;
    }
  } catch (e) {
    out.note = `异常: ${e.message}`;
  }
  return out;
}

async function main() {
  for (const ep of endpoints) {
    const r = ep.url.includes('restapi.amap') ? await (async () => {
      try {
        const res = await fetch(ep.url, { signal: AbortSignal.timeout(8000) });
        const t = await res.text();
        return { ...ep, ok: res.ok, note: `HTTP ${res.status}: ${t.slice(0, 120)}` };
      } catch (e) { return { ...ep, ok: false, note: e.message }; }
    })() : await probeMcp(ep);
    console.log('='.repeat(70));
    console.log(`${r.name} [${r.id}] ${r.url}`);
    console.log(`  可用: ${r.ok}  备注: ${r.note}`);
    if (r.tools) console.log(`  工具(${r.toolCount}): ${(r.tools || []).join(', ')}`);
  }
}
main().catch(e => { console.error(e); process.exit(1); });
