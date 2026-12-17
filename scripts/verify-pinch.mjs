// 验证捏脸蛋手势：合成两路 pointerdown（不同 pointerId）→ pinch 动作触发
import { chromium } from 'playwright';
const BASE = 'http://localhost:3000';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR:', String(e).slice(0, 200)));
await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
await page.waitForTimeout(6000);
await page.mouse.move(640, 700);
await page.mouse.down();
await page.mouse.move(640, 150, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(3500);

const ballCenter = await page.evaluate(() => {
  const b = document.querySelector('[data-testid="assist-ball"]');
  const r = b.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});

// 合成双指按下（两个不同 pointerId 的 pointerdown 直接派发到球上）
const pinchFired = await page.evaluate((c) => {
  const ball = document.querySelector('[data-testid="assist-ball"]');
  const mk = (id) => new PointerEvent('pointerdown', {
    bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: c.x, clientY: c.y,
  });
  ball.dispatchEvent(mk(1));
  ball.dispatchEvent(mk(2));
  return true;
}, ballCenter);
await page.waitForTimeout(900);
const st1 = await page.evaluate(() => ({
  bubble: document.querySelector('[data-testid="float-ball-bubble"]')?.textContent || '',
}));
console.log('捏脸蛋台词:', st1.bubble);

// 连捏 3 次（8s 内）→ 捏狠了（眼眶水汪汪委屈低头 + 眼泪粒子）
for (let i = 0; i < 2; i++) {
  await page.waitForTimeout(1000);
  await page.evaluate((c) => {
    const ball = document.querySelector('[data-testid="assist-ball"]');
    const mk = (id) => new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: c.x, clientY: c.y,
    });
    ball.dispatchEvent(mk(1));
    ball.dispatchEvent(mk(2));
  }, ballCenter);
  await page.waitForTimeout(1000);
}
await page.waitForTimeout(900);
const st2 = await page.evaluate(() => ({
  bubble: document.querySelector('[data-testid="float-ball-bubble"]')?.textContent || '',
}));
console.log('捏狠了台词:', st2.bubble);
const ok1 = st1.bubble.includes('捏') || st1.bubble.includes('脸');
const ok2 = st2.bubble.includes('捏') || st2.bubble.includes('疼') || st2.bubble.includes('哭') || st2.bubble.includes('湿');
console.log(ok1 ? 'PASS 捏脸蛋动作触发' : 'FAIL 捏脸蛋动作触发');
console.log(ok2 ? 'PASS 捏狠了触发' : 'FAIL 捏狠了触发');
await page.screenshot({ path: '/tmp/shot-pinch.png' });
await browser.close();
process.exit(ok1 && ok2 ? 0 : 1);
