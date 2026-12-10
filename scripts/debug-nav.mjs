import { chromium } from 'playwright';
const BASE = 'http://localhost:81';
const token = (await import('node:fs')).readFileSync('/tmp/admin-token.txt', 'utf8').trim();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);
// unlock
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(640, 650); await page.mouse.down();
  await page.mouse.move(640, 150, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2500);
}
// 打开搜索抽屉
await page.click('button[aria-label="搜索应用"]', { timeout: 15000 });
await page.waitForTimeout(2000);
await page.locator('input').first().fill('信息');
await page.waitForTimeout(1500);
// 列出所有可点的「信息」相关按钮
const btns = await page.evaluate(() => JSON.stringify([...document.querySelectorAll('button')].filter(b => (b.getAttribute('aria-label')||'').includes('信息')).map(b => ({ a: b.getAttribute('aria-label'), x: Math.round(b.getBoundingClientRect().x), y: Math.round(b.getBoundingClientRect().y) }))));
console.log('candidates:', btns);
// 尝试 App 抽屉（4x4 网格按钮）
const gridBtn = page.locator('button[aria-label="打开 App 抽屉"], button[aria-label*="抽屉"], button[aria-label*="网格"]').first();
if ((await gridBtn.count()) > 0) {
  await gridBtn.click({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(3000);
  const all = await page.evaluate(() => JSON.stringify([...document.querySelectorAll('button,[role=button]')].map(b=>b.getAttribute('aria-label')).filter(Boolean).slice(0,30)));
  console.log('drawer buttons:', all.slice(0, 500));
} else {
  console.log('no grid button; fallback direct click');
  await page.click('button[aria-label="打开信息"]', { timeout: 10000 });
}
await page.waitForTimeout(5000);
const state = await page.evaluate(() => ({
  locked: !!document.querySelector('[aria-label="锁屏"]'),
  hasChatInput: !!document.querySelector('input[placeholder*="消息"], textarea'),
  text: document.body.innerText.slice(0, 60).replace(/\n/g, '|'),
}));
console.log('after click:', JSON.stringify(state));
await page.screenshot({ path: '/tmp/debug-nav.png' });
await browser.close();
