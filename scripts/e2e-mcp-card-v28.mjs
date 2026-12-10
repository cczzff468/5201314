import { chromium } from 'playwright';

/**
 * v2.8 MCP 交互卡片 E2E：往 assistant 会话 kv 写一张测试卡 → 打开信息 App →
 * 验证卡片渲染（刷新按钮）→ 点「刷新」→ 验证真实天气数据原地更新 → 清理测试数据。
 */
const BASE = 'http://localhost:81';
const token = (await import('node:fs')).readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(640, 650);
  await page.mouse.down();
  await page.mouse.move(640, 150, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(2500);
}
console.log('1. unlocked:', (await page.locator('[aria-label="锁屏"]').count()) === 0);

// 2. 往 kv 写一张测试 MCP 卡片（kind:'mcpapp'，带 refresh 动作）
const injected = await page.evaluate(async () => {
  const TEST_ID = 'test-mcp-card-v28';
  const openDB = () =>
    new Promise((resolve, reject) => {
      const req = indexedDB.open('ios-phone-db');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const db = await openDB();
  const read = (key) =>
    new Promise((resolve) => {
      const tx = db.transaction('kv', 'readonly');
      const r = tx.objectStore('kv').get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(undefined);
    });
  const row = await read('ios-chat-assistant-msgs');
  const list = row && Array.isArray(row.value) ? row.value : [];
  // 摘要备份 + 注入测试卡（模拟 execMcpTool http 成功路径发出的卡片）
  window.__testBackup = JSON.stringify(list);
  const testCard = {
    id: TEST_ID,
    role: 'assistant',
    content: '[天气卡片] 天气 · 北京（实时）',
    time: Date.now(),
    kind: 'mcpapp',
    mcpapp: {
      mcpId: 'weather',
      appName: '天气',
      icon: '⛅',
      tone: '#0095FF',
      title: '天气 · 北京',
      desc: '（测试卡：点「刷新」拉取真实天气）',
      badge: '实时',
      appLink: '',
      webUrl: 'https://tianqi.moji.com/',
      openText: '看天气详情',
      refresh: { mcpId: 'weather', args: { city: '北京' } },
      actions: ['refresh'],
      cancelled: false,
    },
  };
  const next = [...list, testCard];
  await new Promise((resolve) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put({ key: 'ios-chat-assistant-msgs', value: next });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  return next.length;
});
console.log('2. injected test card, msgs total:', injected);

// 3. 打开信息 App（锁屏后自动重锁的风险：每次操作前再解锁一轮）
async function ensureUnlocked() {
  for (let i = 0; i < 3; i++) {
    if ((await page.locator('[aria-label="锁屏"]').count()) === 0) return;
    await page.mouse.move(640, 650);
    await page.mouse.down();
    await page.mouse.move(640, 150, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(2000);
  }
}
await ensureUnlocked();
// 用搜索抽屉打开信息 App（与设置同款链路，绕开桌面遮挡）
await page.click('button[aria-label="搜索应用"]', { timeout: 15000 });
await page.waitForTimeout(3000);
const input = page.locator('input').first();
await input.waitFor({ state: 'visible', timeout: 15000 });
await input.fill('信息');
await page.waitForTimeout(2000);
await page.click('button[aria-label="打开信息"]', { timeout: 15000 });
await page.waitForTimeout(5000);
await ensureUnlocked();
console.log('3. 信息 App 已打开:', (await page.evaluate(() => document.body.innerText)).slice(0, 40).replace(/\n/g, '|'));

// 4. 找到测试卡（可能要进 assistant 会话：点 Angelina/TA 行）
const card = page.locator('[data-testid=mcp-app-card-bubble]').last();
let cardCount = await page.locator('[data-testid=mcp-app-card-bubble]').count();
if (cardCount === 0) {
  // 在会话列表里点开 TA（assistant 线程）
  const rows = page.getByText('Angelina', { exact: false }).first();
  await rows.click({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(4000);
  cardCount = await page.locator('[data-testid=mcp-app-card-bubble]').count();
}
console.log('4. MCP 卡片渲染数量:', cardCount);
if (cardCount > 0) {
  const badge = await card.locator('span').filter({ hasText: '实时' }).count();
  console.log('   卡片带实时徽标:', badge > 0);
  const refreshBtn = card.getByRole('button', { name: '刷新卡片数据' });
  console.log('5. 刷新按钮存在:', (await refreshBtn.count()) > 0);
  if ((await refreshBtn.count()) > 0) {
    await refreshBtn.first().click({ force: true });
    await page.waitForTimeout(9000); // 服务端拉真实天气 + 原地更新
    const desc = await card.evaluate((el) => (el.textContent || '').slice(0, 260));
    console.log('6. 刷新后卡片内容含真实气温:', desc.includes('℃'));
    console.log('   刷新后徽标:', desc.includes('已刷新') ? '已刷新 ✓' : desc.slice(0, 120));
  }
}

// 7. 清理测试数据（恢复备份）
await page.evaluate(async () => {
  const openDB = () =>
    new Promise((resolve, reject) => {
      const req = indexedDB.open('ios-phone-db');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const db = await openDB();
  const backup = window.__testBackup ? JSON.parse(window.__testBackup) : [];
  await new Promise((resolve) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put({ key: 'ios-chat-assistant-msgs', value: backup });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
});
console.log('7. 测试数据已清理');
console.log('8. JS errors:', errors.length === 0 ? '无' : JSON.stringify(errors.slice(0, 4)));
await browser.close();
