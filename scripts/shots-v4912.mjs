// 视觉截图集：玻璃球模式 / 面板打开 / 角色娘模式 / 设置页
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
await page.mouse.move(640, 700);
await page.mouse.down();
await page.mouse.move(640, 150, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(3500);

// 玻璃球模式（3D 玻璃球 + 流光）
await page.click('[data-testid="ball-style-glass"]');
await page.waitForTimeout(1500);
await page.screenshot({ path: '/tmp/shot-glass.png' });

// 打开球旁控制面板（灰白风）
const ballBox = await page.evaluate(() => {
  const b = document.querySelector('[data-testid="assist-ball"]');
  const r = b.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await page.click('[data-testid="ball-style-whale"]'); // 回鲸鲸再测面板
await page.waitForTimeout(600);
await page.mouse.click(ballBox.x, ballBox.y);
await page.waitForTimeout(3200);
await page.screenshot({ path: '/tmp/shot-panel.png' });
const panelInfo = await page.evaluate(() => {
  const p = document.querySelector('[data-testid="assist-panel"]');
  return { open: !!p };
});
console.log('panel open:', JSON.stringify(panelInfo));
if (panelInfo.open) {
  await page.click('[data-testid="assist-panel-close"]');
  await page.waitForTimeout(600);
}

// 角色娘模式（小星喵）
await page.click('[data-testid="ball-style-starcat"]');
await page.waitForTimeout(1500);
await page.screenshot({ path: '/tmp/shot-char.png' });

// 回鲸鲸
await page.click('[data-testid="ball-style-whale"]');
await page.waitForTimeout(600);
await browser.close();
console.log('done');
