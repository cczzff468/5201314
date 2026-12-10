// v4.9.12 验证：删 3D 鲸鲸 + 3D 玻璃球重制 + 补充动作 + 灰白界面 + 角色娘同步
// ① 默认 whale：差分立绘渲染 ② 胶囊六选项（无 whale3d）
// ③ 切 glass：3D 玻璃球（含流光层+呼吸浮动） ④ 切 blossom：角色娘立绘渲染
// ⑤ 点工具球动作 → 演完弹球旁控制面板（灰白风） ⑥ 长按摸头冒爱心 ⑦ 双击翻滚
// ⑧ 无 pageerror（环境已知 404 忽略：未启动的 mini-services）
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
const KNOWN_404 = /im-gateway|im-weixin-mcp|im-qqbot-mcp|netease|kugou|qqmusic|llm-proxy|mcp-server/;
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
page.on('response', (r) => {
  if (r.status() >= 400 && !KNOWN_404.test(r.url())) errors.push(`http${r.status()}: ` + r.url().slice(0, 120));
});
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource/i.test(m.text())) errors.push('console: ' + m.text().slice(0, 200));
});

for (let attempt = 0; attempt < 3; attempt++) {
  try { await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 }); break; }
  catch { await page.waitForTimeout(6000); }
}
await page.waitForTimeout(6000);
// 上滑解锁（锁屏手势）
await page.mouse.move(640, 700);
await page.mouse.down();
await page.mouse.move(640, 150, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(3500);

let pass = 0, fail = 0;
function t(name, cond) { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name}`); } }

// ① 默认 whale：立绘差分渲染 + 无 3D canvas + 无玻璃球
const whaleMode = await page.evaluate(() => ({
  skin: !!document.querySelector('[data-testid="float-ball-whale-skin"]'),
  img: !!document.querySelector('[data-testid="float-ball-whale-skin"] img.object-contain'),
  canvas: document.querySelectorAll('[data-testid="float-ball-whale-skin"] canvas').length,
  glass: document.querySelectorAll('[data-testid="float-ball-glass"]').length,
}));
t('① 默认 whale：差分立绘渲染（无 3D canvas）', whaleMode.skin && whaleMode.img && whaleMode.canvas === 0 && whaleMode.glass === 0);

// ② 胶囊六选项（whale/glass/四角色娘），无 whale3d
const cap = await page.evaluate(() => ({
  options: ['whale', 'glass', 'blossom', 'vampire', 'starcat', 'dragon'].map((id) => !!document.querySelector(`[data-testid="ball-style-${id}"]`)),
  has3d: !!document.querySelector('[data-testid="ball-style-whale3d"]'),
}));
t('② 胶囊六选项齐全（whale/glass/四角色娘）', cap.options.every(Boolean));
t('② 3D 鲸鲸选项已删除', cap.has3d === false);

// ③ 切 glass：3D 玻璃球（流光层 fb-glass-glint + 呼吸浮动 bob）
await page.click('[data-testid="ball-style-glass"]');
await page.waitForTimeout(800);
const glassMode = await page.evaluate(() => ({
  glass: document.querySelectorAll('[data-testid="float-ball-glass"]').length,
  glint: document.querySelectorAll('.fb-glass-glint').length,
  imgs: document.querySelectorAll('[data-testid="float-ball-whale-skin"] img.object-contain').length,
}));
t('③ 切 glass：3D 玻璃球渲染 + 流光层', glassMode.glass >= 1 && glassMode.glint >= 1 && glassMode.imgs === 0);

// ④ 切 blossom（小橙花）：角色娘立绘渲染（动作与鲸鲸同一套）
await page.click('[data-testid="ball-style-blossom"]');
await page.waitForTimeout(800);
const charMode = await page.evaluate(() => ({
  charImg: document.querySelectorAll('[data-testid="float-ball-char-blossom"]').length,
  whaleBodyImgs: document.querySelectorAll('[data-testid="float-ball-whale-skin"] img.object-contain[src*="float-ball/whale/"]').length,
  charBodyImgs: document.querySelectorAll('[data-testid="float-ball-whale-skin"] img.object-contain[src*="float-ball/chars/"]').length,
}));
t('④ 切小橙花：角色娘立绘渲染（鲸鲸差分撤下）', charMode.charImg >= 1 && charMode.charBodyImgs >= 1 && charMode.whaleBodyImgs === 0);
console.log('   ④数据:', JSON.stringify(charMode));

// 切回 whale（后续手势测试在鲸鲸上做）
await page.click('[data-testid="ball-style-whale"]');
await page.waitForTimeout(600);

// ⑤ 点工具球：动作演完后弹球旁控制面板（灰白风）
const ballBox = await page.evaluate(() => {
  const b = document.querySelector('[data-testid="assist-ball"]');
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
if (!ballBox) throw new Error('assist-ball 不在 DOM');
await page.mouse.click(ballBox.x, ballBox.y);
await page.waitForTimeout(3100); // 动作 ~1.6-3.4s + 540ms 面板延迟
const panel = await page.evaluate(() => ({
  exists: !!document.querySelector('[data-testid="assist-panel"]'),
  quickops: !!document.querySelector('[data-testid="assist-panel-quickops"]'),
  title: document.querySelector('[data-testid="assist-panel"]')?.textContent?.slice(0, 30) || '',
  bg: document.querySelector('[data-testid="assist-panel"]')?.className || '',
}));
t('⑤ 点工具球：球旁控制面板弹出（快捷操作入口在位）', panel.exists && panel.quickops);
console.log('   面板头文本:', panel.title);
// 关面板
if (panel.exists) {
  await page.click('[data-testid="assist-panel-close"]');
  await page.waitForTimeout(600);
}

// ⑥ 长按摸头（~700ms 按住不动 → 冒爱心粒子 + 台词气泡）
await page.mouse.move(ballBox.x, ballBox.y);
await page.mouse.down();
await page.waitForTimeout(1200);
await page.mouse.up();
await page.waitForTimeout(700);
const patFx = await page.evaluate(() => ({
  hearts: !!document.querySelector('svg') && document.body.innerHTML.includes('#FF6B81'),
  bubble: !!document.querySelector('[data-testid="float-ball-bubble"]'),
  bubbleText: document.querySelector('[data-testid="float-ball-bubble"]')?.textContent || '',
}));
t('⑥ 长按摸头：爱心粒子/台词气泡', patFx.hearts || patFx.bubble);
console.log('   摸头台词:', patFx.bubbleText || '(无)');

// ⑦ 双击翻滚（340ms 内两连点）
await page.mouse.click(ballBox.x, ballBox.y);
await page.waitForTimeout(150);
await page.mouse.click(ballBox.x, ballBox.y);
await page.waitForTimeout(1200);
const rollFx = await page.evaluate(() => {
  const skin = document.querySelector('[data-testid="float-ball-whale-skin"]');
  return { bubble: document.querySelector('[data-testid="float-ball-bubble"]')?.textContent || '' };
});
t('⑦ 双击翻滚（台词出现）', rollFx.bubble.length > 0);
console.log('   翻滚台词:', rollFx.bubble || '(无)');
await page.waitForTimeout(2200);

// ⑧ 截图存档（最终状态：主屏 + 悬浮球）
await page.screenshot({ path: '/tmp/v4912-final.png' });

// ⑨ 无 pageerror（环境已知 404 忽略）
t('⑨ 无 pageerror / 无未知资源错误', errors.length === 0);
if (errors.length) console.error(errors.slice(0, 6).join('\n'));

console.log(`\n==> ${pass} PASS / ${fail} FAIL`);
await browser.close();
process.exit(fail > 0 ? 1 : 0);
