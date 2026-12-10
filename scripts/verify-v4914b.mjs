// 边路验证：复杂背景图（截图）→ 去底失败兜底（保留原底 JPEG）
import { chromium } from 'playwright';
const BASE = 'http://localhost:3000';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
await page.waitForTimeout(6000);
await page.mouse.move(640, 700); await page.mouse.down();
await page.mouse.move(640, 150, { steps: 12 }); await page.mouse.up();
await page.waitForTimeout(3500);
await page.click('[aria-label="打开设置"]', { timeout: 15000 });
await page.waitForTimeout(3500);
await page.click('[data-testid="settings-floatassist-row"]', { timeout: 15000 });
await page.waitForTimeout(1500);
await page.setInputFiles('[data-testid="fa-custom-file"]', '/home/z/my-project/upload/Screenshot_20261206_175353.jpg');
await page.waitForTimeout(2500);
const res = await page.evaluate(() => {
  const skin = document.querySelector('[data-testid="float-ball-custom-skin"]');
  const src = skin?.getAttribute('src') ?? '';
  const card = document.querySelector('[data-testid="fa-style-custom"]');
  return { pressed: card?.getAttribute('aria-pressed'), isJpeg: src.startsWith('data:image/jpeg'), isPng: src.startsWith('data:image/png'), len: src.length };
});
console.log(JSON.stringify(res));
await browser.close();
