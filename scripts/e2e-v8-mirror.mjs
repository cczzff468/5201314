// v8 聊天记录云端镜像 API 验收：POST 上行 → GET 清单 → pull 拉取 → 防回滚（旧 count 不覆盖新数据）
import { chromium } from 'playwright';
const BASE = 'http://localhost:81';
const fs = await import('node:fs');
const TOKEN = fs.readFileSync('/tmp/v7-token.txt', 'utf8').trim();
const results = [];
const ok = (name, pass, extra = '') => { results.push(`${pass ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); console.log(`${pass ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: 'cove_session', value: TOKEN, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
await page.waitForTimeout(8000);

// 直接用页面上下文调 API（带 cookie）
const r1 = await page.evaluate(async () => {
  const msgs = [
    { id: 'm1', role: 'assistant', content: '昨天聊的第一句', time: Date.now() - 86400e3 },
    { id: 'm2', role: 'user', content: '昨天聊的第二句', time: Date.now() - 86400e3 + 60000 },
    { id: 'm3', role: 'assistant', content: '今天补的第三句', time: Date.now() },
  ];
  const post = await fetch('/api/chat/mirror', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entries: [{ storeKey: 'ios-chat-msgs:c:v8mirror', count: 3, msgs }] }),
  });
  return { post: post.status, postBody: await post.json().catch(() => null) };
});
ok('①POST 上行 3 条消息', r1.post === 200 && r1.postBody?.saved === 1, JSON.stringify(r1));

const r2 = await page.evaluate(async () => {
  const res = await fetch('/api/chat/mirror');
  const data = await res.json().catch(() => null);
  return { status: res.status, entries: data?.entries ?? [] };
});
const hit = r2.entries.find((e) => e.storeKey === 'ios-chat-msgs:c:v8mirror');
ok('②GET 清单含该会话（count=3）', r2.status === 200 && hit?.count === 3, JSON.stringify(r2.entries?.slice(0, 2)));

const r3 = await page.evaluate(async () => {
  const res = await fetch('/api/chat/mirror?pull=1&key=' + encodeURIComponent('ios-chat-msgs:c:v8mirror'));
  const data = await res.json().catch(() => null);
  return { status: res.status, count: data?.entry?.count, first: data?.entry?.msgs?.[0]?.content };
});
ok('③pull 拉回完整消息（第一条=昨天聊的第一句）', r3.status === 200 && r3.count === 3 && r3.first === '昨天聊的第一句', JSON.stringify(r3).slice(0, 120));

// 防回滚：用更小 count（旧页面镜像）上行 → 不应覆盖
const r4 = await page.evaluate(async () => {
  const stale = [{ id: 'm1', role: 'assistant', content: '旧回滚数据', time: 1 }];
  const post = await fetch('/api/chat/mirror', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entries: [{ storeKey: 'ios-chat-msgs:c:v8mirror', count: 1, msgs: stale }] }),
  });
  const pull = await fetch('/api/chat/mirror?pull=1&key=' + encodeURIComponent('ios-chat-msgs:c:v8mirror'));
  const data = await pull.json().catch(() => null);
  return { post: post.status, afterCount: data?.entry?.count, afterFirst: data?.entry?.msgs?.[0]?.content };
});
ok('④防回滚：count=1 的旧镜像不覆盖 count=3', r4.afterCount === 3 && r4.afterFirst === '昨天聊的第一句', JSON.stringify(r4).slice(0, 120));

// 客户端恢复链路（模拟本地丢失 → 恢复）
const r5 = await page.evaluate(async () => {
  const t = window.__chatMirrorTest;
  if (!t) return { ok: false, why: 'no hook' };
  // 本地删掉该键 → 恢复应回填
  const { kvDelRaw } = await import('/_next/static/chunks/src_lib_ios_idb-kv_ts.js').catch(() => ({}));
  try { localStorage.removeItem('chat-mirror-counts-v1'); } catch {}
  // 用测试钩子里的恢复（读的是 IndexedDB kv —— 需要真删。用 idb 直删）
  const req = indexedDB.open('ios-phone-db');
  await new Promise((res) => { req.onsuccess = () => { const db = req.result; const tx = db.transaction(['kv'], 'readwrite'); tx.objectStore('kv').delete('ios-chat-msgs:c:v8mirror'); tx.oncomplete = () => { db.close(); res(); }; }; });
  const n = await t.restoreChatMirrorFromServer();
  return { restored: n };
});
ok('⑤本地缺失 → 开机恢复回填 1 个会话', r5.restored === 1, JSON.stringify(r5));
const r6 = await page.evaluate(async () => {
  const t = window.__chatMirrorTest;
  const rows = await t.scanLocalChatRows();
  const hitRow = rows.find((r) => r.key === 'ios-chat-msgs:c:v8mirror');
  return { hasKey: !!hitRow, len: hitRow?.value?.length };
});
ok('⑥恢复后本地 kv 有 3 条消息', r6.hasKey && r6.len === 3, JSON.stringify(r6));

// 清理测试数据
await page.evaluate(async () => { await fetch('/api/chat/mirror'); });
console.log(`页面 JS 错误：${errors.length}`);
const fail = results.filter((r) => r.startsWith('✗'));
console.log(`===== 镜像验收：${results.length - fail.length}/${results.length} =====`);
if (fail.length) console.log(fail.join('\n'));
await browser.close();
process.exit(fail.length ? 1 : 0);
