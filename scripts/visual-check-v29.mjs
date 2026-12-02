import { chromium } from 'playwright';

/** v2.9 视觉检查：MCP 卡片降级 Toast + AI 浏览器 + MCP 控制台截图 */
const BASE = 'http://localhost:81';
const token = (await import('node:fs')).readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();

async function ensureUnlocked() {
  for (let i = 0; i < 3; i++) {
    if ((await page.locator('[aria-label="锁屏"]').count()) === 0) return;
    await page.mouse.move(640, 650);
    await page.mouse.down();
    await page.mouse.move(640, 150, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(2500);
  }
}
async function openInfoAndEnterThread() {
  await page.click('button[aria-label="搜索应用"]', { timeout: 20000 });
  await page.waitForTimeout(3000);
  const input = page.locator('input').first();
  await input.waitFor({ state: 'visible', timeout: 15000 });
  await input.fill('信息');
  await page.waitForTimeout(2000);
  await page.click('button[aria-label="打开信息"]', { timeout: 15000 });
  await page.waitForTimeout(5000);
  await ensureUnlocked();
  await page.getByText('小助手', { exact: true }).first().click({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(3000);
  await ensureUnlocked();
}

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);
await ensureUnlocked();
await openInfoAndEnterThread();

// 注入两张卡：跑腿（L1 降级+Toast）、天气（L3）
await page.evaluate(() => {
  const mk = (id, mcpId, appName, icon, tone, title, appLink, webUrl) => ({
    id, role: 'assistant', content: `[${appName}卡片] ${title}`, time: Date.now(), kind: 'mcpapp',
    mcpapp: { mcpId, appName, icon, tone, title, desc: '（视觉检查测试卡）订单号 PT2026\n买：一杯奶茶\n送到：指定地址', badge: '待支付', appLink, webUrl, openText: '', refresh: undefined, actions: undefined, cancelled: false },
  });
  const cards = [
    mk('vis-paotui', 'paotui', '美团跑腿', '🏃', '#FFC300', '美团跑腿 · 帮买', 'imeituan://www.meituan.com/track?channel=paotui', 'https://waimai.meituan.com/'),
    mk('vis-weather', 'weather', '天气', '⛅', '#0095FF', '天气 · 北京', '', 'https://tianqi.moji.com/'),
  ];
  const openDB = () => new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => resolve(req.result);
  });
  return openDB().then((db) => new Promise((resolve) => {
    const tx = db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    const g = store.get('ios-chat-assistant-msgs');
    g.onsuccess = () => {
      const list = g.result && Array.isArray(g.result.value) ? g.result.value : [];
      window.__testBackup = JSON.stringify(list);
      store.put({ key: 'ios-chat-assistant-msgs', value: [...list, ...cards] });
    };
    tx.oncomplete = () => resolve('written');
    tx.onerror = () => resolve('error');
  }));
});
await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(10000);
await ensureUnlocked();
await openInfoAndEnterThread();

// 截图1：卡片列表（未点击）
await page.screenshot({ path: '/tmp/render/v29-1-cards.png' });

// 点击跑腿卡 → 1.2s 时截 Loading toast / 1.9s 时截降级 toast
const paotui = page.locator('[data-testid=mcp-app-card-bubble]', { hasText: '美团跑腿 · 帮买' }).last();
await paotui.click({ force: true });
await page.waitForTimeout(1250);
await page.screenshot({ path: '/tmp/render/v29-2-loading-toast.png' });
await page.waitForTimeout(900);
await page.screenshot({ path: '/tmp/render/v29-3-degrade-toast.png' });
await page.waitForTimeout(3000);

// 点击天气卡 → AI 浏览器（L3）→ 截图
const weather = page.locator('[data-testid=mcp-app-card-bubble]', { hasText: '天气 · 北京' }).last();
await weather.click({ force: true });
await page.waitForTimeout(3500);
await page.screenshot({ path: '/tmp/render/v29-4-ai-browser.png' });

// 清理
await page.evaluate(() => {
  const openDB = () => new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => resolve(req.result);
  });
  return openDB().then((db) => new Promise((resolve) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put({ key: 'ios-chat-assistant-msgs', value: JSON.parse(window.__testBackup || '[]') });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  })).then(() => {
    try { localStorage.removeItem('ai-browser-state-v2'); } catch { /* 忽略 */ }
  });
});

// MCP 控制台截图
await page.click('button[aria-label="搜索应用"]', { timeout: 20000 });
await page.waitForTimeout(3000);
const input = page.locator('input').first();
await input.fill('设置');
await page.waitForTimeout(2000);
await page.click('button[aria-label="打开设置"]', { timeout: 15000 });
await page.waitForTimeout(5000);
const mcpEntry = page.locator('[data-testid=settings-mcp-entry]');
if ((await mcpEntry.count()) > 0) {
  await mcpEntry.click({ force: true });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: '/tmp/render/v29-5-mcp-console.png' });
}
console.log('done');
await browser.close();
