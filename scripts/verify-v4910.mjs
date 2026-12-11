// v4.9.10 验证：小鲸鲸回滚 2D 立绘版（默认）+ 悬浮球样式选择胶囊（球上方，三选一全局生效）
// ① 默认 whale：差分立绘渲染 ② 胶囊三选项渲染 ③ 切 glass：玻璃球+立绘消失
// ④ 切 whale3d：3D canvas ⑤ 切回 whale：立绘回来 ⑥ 三球同步（工具球）
// ⑦ 持久化：reload 后保持 whale3d ⑧ 气泡出现时胶囊暂避让 ⑨ 无 pageerror
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });

for (let attempt = 0; attempt < 3; attempt++) {
  try { await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 }); break; }
  catch { await page.waitForTimeout(6000); }
}
await page.waitForTimeout(5000);
await page.mouse.move(640, 700);
await page.mouse.down();
await page.mouse.move(640, 150, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(2800);

let pass = 0, fail = 0;
function t(name, cond) { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name}`); } }

// ① 默认 whale：立绘渲染（差分 img）+ 无 canvas + 无玻璃球
const whaleMode = await page.evaluate(() => ({
  skin: !!document.querySelector('[data-testid="float-ball-whale-skin"]'),
  img: !!document.querySelector('[data-testid="float-ball-whale-skin"] img.object-contain'),
  canvas: document.querySelectorAll('[data-testid="float-ball-whale-skin"] canvas').length,
  glass: document.querySelectorAll('[data-testid="float-ball-glass"]').length,
}));
t('默认 whale：立绘差分渲染', whaleMode.skin && whaleMode.img && whaleMode.canvas === 0 && whaleMode.glass === 0);

// ② 胶囊三选项在球上方渲染
const cap = await page.evaluate(() => {
  const capEl = document.querySelector('[data-testid="ball-style-capsule"]');
  const r = capEl?.getBoundingClientRect();
  const ball = document.querySelector('[data-testid="agent-voice-ball"]')?.getBoundingClientRect();
  return {
    exists: !!capEl,
    options: ['glass', 'whale', 'whale3d'].map((id) => !!document.querySelector(`[data-testid="ball-style-${id}"]`)),
    aboveBall: !!(r && ball && r.bottom <= ball.top + 2),
  };
});
t('选择胶囊渲染（三选项齐全）', cap.exists && cap.options.every(Boolean));
t('胶囊悬浮在球上方', cap.aboveBall);

// ③ 切 glass：玻璃球出现 + 立绘消失（且不冒泡触发球点击）
await page.click('[data-testid="ball-style-glass"]');
await page.waitForTimeout(600);
const glassMode = await page.evaluate(() => ({
  glass: document.querySelectorAll('[data-testid="float-ball-glass"]').length,
  img: document.querySelectorAll('[data-testid="float-ball-whale-skin"] img.object-contain').length,
}));
t('切 glass：玻璃球渲染+立绘消失', glassMode.glass >= 1 && glassMode.img === 0);

// ④ 切 whale3d：3D canvas 渲染
await page.click('[data-testid="ball-style-whale3d"]');
await page.waitForTimeout(900);
const mode3d = await page.evaluate(() => ({
  canvas: document.querySelectorAll('[data-testid="float-ball-whale-skin"] canvas').length,
  img: document.querySelectorAll('[data-testid="float-ball-whale-skin"] img.object-contain').length,
  glass: document.querySelectorAll('[data-testid="float-ball-glass"]').length,
}));
t('切 whale3d：3D canvas 渲染（无立绘无玻璃球）', mode3d.canvas >= 1 && mode3d.img === 0 && mode3d.glass === 0);

// ⑤ 切回 whale：立绘回来
await page.click('[data-testid="ball-style-whale"]');
await page.waitForTimeout(600);
const backMode = await page.evaluate(() => ({
  img: !!document.querySelector('[data-testid="float-ball-whale-skin"] img.object-contain'),
  canvas: document.querySelectorAll('[data-testid="float-ball-whale-skin"] canvas').length,
}));
t('切回 whale：立绘回来', backMode.img && backMode.canvas === 0);

// ⑥ 三球同步：切 whale3d 后工具球（若在桌面）也 3D
await page.click('[data-testid="ball-style-whale3d"]');
await page.waitForTimeout(1800);
const sync = await page.evaluate(() => {
  const skins = Array.from(document.querySelectorAll('[data-testid="float-ball-whale-skin"]'));
  return { total: skins.length, withCanvas: skins.filter((s) => s.querySelector('canvas')).length, withImg: skins.filter((s) => s.querySelector('img.object-contain')).length };
});
t(`三球同步 3D（在桌 ${sync.total} 球全 canvas）`, sync.total >= 1 && sync.withCanvas === sync.total && sync.withImg === 0);
console.log('sync detail:', JSON.stringify(sync));

// ⑦ 持久化：reload 后保持 whale3d
await page.reload({ waitUntil: 'load' });
await page.waitForTimeout(4000);
await page.mouse.move(640, 700);
await page.mouse.down();
await page.mouse.move(640, 150, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(2800);
const persist = await page.evaluate(() => ({
  canvas: document.querySelectorAll('[data-testid="float-ball-whale-skin"] canvas').length,
  img: document.querySelectorAll('[data-testid="float-ball-whale-skin"] img.object-contain').length,
}));
t('持久化：reload 后仍 3D', persist.canvas >= 1 && persist.img === 0);

// ⑧ 气泡出现时胶囊暂避让（点语音球 → 台词气泡 → 胶囊 opacity 低）
await page.click('[data-testid="ball-style-whale"]');
await page.waitForTimeout(500);
const ballBox = await page.evaluate(() => {
  const r = document.querySelector('[data-testid="agent-voice-ball"]')?.getBoundingClientRect();
  return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
});
let capsuleDodged = false;
if (ballBox) {
  await page.mouse.click(ballBox.x, ballBox.y);
  await page.waitForTimeout(250);
  const dodge = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="ball-style-capsule"]');
    if (!c) return null;
    return Number(getComputedStyle(c).opacity);
  });
  capsuleDodged = dodge !== null && dodge < 0.5;
  t('气泡出现时胶囊暂避让（透明）', capsuleDodged);
  await page.waitForTimeout(2100);
  const back = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="ball-style-capsule"]');
    if (!c) return null;
    return Number(getComputedStyle(c).opacity);
  });
  t('气泡结束后胶囊回来', back !== null && back > 0.9);
}

console.log(`---- ${pass} pass / ${fail} fail ----`);
console.log('---- errors ----');
console.log(errors.length ? errors.slice(0, 6).join('\n') : '(none)');
await browser.close();
