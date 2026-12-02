// 清理 E2E 写入的空 assistant msgs 行（恢复「无行=首次种子」的原生状态）
import { chromium } from 'playwright';
const BASE = 'http://localhost:81';
const token = (await import('node:fs')).readFileSync('/tmp/admin-token.txt', 'utf8').trim();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(6000);
const r = await page.evaluate(async () => {
  const openDB = () => new Promise((resolve, reject) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const db = await openDB();
  const before = await new Promise((resolve) => {
    const tx = db.transaction('kv', 'readonly');
    const g = tx.objectStore('kv').get('ios-chat-assistant-msgs');
    g.onsuccess = () => resolve(g.result ? (Array.isArray(g.result.value) ? `array(${g.result.value.length})` : 'other') : 'absent');
  });
  await new Promise((resolve) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').delete('ios-chat-assistant-msgs');
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  return before;
});
console.log('assistant msgs row before:', r, '→ 已删除（恢复原生 absent 状态）');
await browser.close();
