/**
 * 任务A（机主令）：五个不可用 MCP 四层诊断修复 —— 逐个输出诊断表
 * 对象：12306火车票 / 滴滴打车 / 小红书 / 哔哩哔哩 / 快递查询
 * 四层：① 进程层（服务端代理进程存活）② 配置层（Key 是否已配）
 *       ③ 通道层（probe 红绿）④ 输出层（真实 tools/call 实测——能调但返回空/报错？）
 * 跑法：node scripts/diagnose-5mcps.mjs（需 dev server 在 3000 端口）
 */
const BASE = 'http://localhost:3000';

async function j(url, init) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(45_000) });
    const text = await res.text();
    try { return JSON.parse(text); } catch { return { raw: text.slice(0, 300) }; }
  } catch (e) {
    return { error: String(e).slice(0, 160) };
  }
}

// ---- 层1 进程层 ----
const probe = await j(`${BASE}/api/mcp-proxy?probe=1`);
const procOk = probe && probe.ok === true;
console.log('━━━ 层1 进程层：服务端 MCP 代理进程 ━━━');
console.log(procOk ? '✅ 存活（probe 握手 ok）' : `🔴 异常：${JSON.stringify(probe).slice(0, 200)}`);

// ---- 层2 配置层 ----
const keys = await j(`${BASE}/api/mcp-proxy`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'getKeys' }),
});
console.log('\n━━━ 层2 配置层：Key 配置状态（掩码） ━━━');
console.log(JSON.stringify(keys, null, 2).slice(0, 600));

// ---- 层4 输出层（真实调用） ----
const CASES = [
  { id: 'train12306', args: { from: '北京', to: '上海' }, label: '12306 查车次（北京→上海）' },
  { id: 'didi', args: { action: 'quote', from: '望京SOHO', to: '首都机场T3' }, label: '滴滴 估价卡' },
  { id: 'xiaohongshu', args: { keyword: '周末去哪玩' }, label: '小红书 搜笔记（演示口径）' },
  { id: 'bilibili', args: { keyword: 'asmr' }, label: 'B站 搜视频（真实接口）' },
  { id: 'express', args: { number: 'SF1562628977493' }, label: '快递100 查轨迹（探针单号）' },
];

console.log('\n━━━ 层3+4 通道层/输出层：逐个真实调用 ━━━');
const rows = [];
for (const c of CASES) {
  const ch = probe?.channels?.[c.id] || '（卡片型 MCP 无独立通道——走本地执行器）';
  const out = await j(`${BASE}/api/mcp-proxy`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mcpId: c.id, args: c.args }),
  });
  const ok = out && out.ok === true;
  const text = (out && (out.text || out.error || '')) || JSON.stringify(out).slice(0, 150);
  rows.push({ mcp: c.id, label: c.label, channel: ch, callOk: ok, snippet: String(text).slice(0, 220).replace(/\n/g, ' ⏎ ') });
}

console.log('\n诊断表（MCP名 | 通道层 | 输出层 | 返回摘要）：');
for (const r of rows) {
  console.log(`\n【${r.mcp}】${r.label}`);
  console.log(`  通道层：${r.channel}`);
  console.log(`  输出层：${r.callOk ? '✅ 可调（真实返回）' : '🔴 异常'}`);
  console.log(`  摘要：${r.snippet}`);
}
