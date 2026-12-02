import { chromium } from 'playwright';

/**
 * v2.8 MCP 升级 E2E（Playwright force-click 版）
 * 验证：登录 → 设置 → MCP 页（标题「MCP」/21 项/Key 配置中心/探测 10 通道/开关）→ 图标美化。
 */
const BASE = 'http://localhost:81';
const token = (await import('node:fs')).readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 200));
});

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);
console.log('1. loaded:', await page.title());

// 解锁（锁屏 z-65 覆盖一切——上滑手势解锁）
for (let i = 0; i < 3; i++) {
  const locked = await page.locator('[aria-label="锁屏"]').count();
  if (locked === 0) break;
  await page.mouse.move(640, 650);
  await page.mouse.down();
  await page.mouse.move(640, 150, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(2500);
}
console.log('1b. unlocked (no 锁屏):', (await page.locator('[aria-label="锁屏"]').count()) === 0);

// force-click 搜索应用 → 输入「设置」→ 点搜索结果里的设置
await page.click('button[aria-label="搜索应用"]', { timeout: 15000 });
await page.waitForTimeout(3000);
const input = page.locator('input').first();
await input.waitFor({ state: 'visible', timeout: 15000 });
await input.fill('设置');
await page.waitForTimeout(2000);
await page.click('button[aria-label="打开设置"]', { timeout: 15000 });
await page.waitForTimeout(6000);
console.log('2. settings text has API 配置:', (await page.evaluate(() => document.body.innerText)).includes('API 配置'));

// 进入 MCP 页
const mcpEntry = page.locator('[data-testid=settings-mcp-entry]');
console.log('3. MCP entry present:', await mcpEntry.count() > 0);
if ((await mcpEntry.count()) > 0) {
  await mcpEntry.click({ force: true });
  await page.waitForTimeout(4000);
  const txt = await page.evaluate(() => document.body.innerText);
  console.log('4. MCP 标题出现:', txt.includes('MCP 扩展服务'));
  console.log('5. Key 配置中心:', txt.includes('Key 配置中心'));
  console.log('6. 通道可用性检测:', txt.includes('通道可用性检测'));
  // 21 个 MCP（含天气/热搜/快递/汇率；无途牛/飞常准）
  const switches = await page.locator('[role=switch]').count();
  console.log('7. 开关数量（MCP 页应为 21）:', switches);
  for (const name of ['天气', '全网热搜', '快递查询', '汇率换算', '12306', '哔哩哔哩', '知识图谱', 'Playwright']) {
    console.log(`   - ${name}:`, txt.includes(name));
  }
  console.log('   - 已移除途牛:', !txt.includes('途牛'));
  console.log('   - 已移除飞常准:', !txt.includes('飞常准'));
  // 图标渐变（取第一个图标块的背景）
  const iconBg = await page.evaluate(() => {
    const el = document.querySelector('[role=switch]')?.closest('div')?.parentElement?.querySelector('span[style*=background]');
    return el ? el.getAttribute('style') : 'not-found';
  });
  console.log('8. 图标块背景（渐变=美化生效）:', String(iconBg).slice(0, 90));
  // 展开天气详情看 longDesc
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[role=switch]')];
    // 点击第一个开关左边的名称按钮展开
    const nameBtn = rows[0]?.closest('div')?.querySelector('button');
    if (nameBtn) nameBtn.click();
  });
  await page.waitForTimeout(800);
  const txt2 = await page.evaluate(() => document.body.innerText);
  console.log('9. 展开详情（Open-Meteo 说明）:', txt2.includes('Open-Meteo'));
  // Key 配置中心展开
  await page.click('[data-testid=mcp-key-center-toggle]', { force: true }).catch(() => {});
  await page.waitForTimeout(2500);
  const txt3 = await page.evaluate(() => document.body.innerText);
  console.log('10. Key 配置中心展开（高德 Key 输入）:', txt3.includes('高德地图 Key'));
  // 探测按钮
  await page.click('[data-testid=mcp-probe-btn]', { force: true }).catch(() => {});
  await page.waitForTimeout(9000);
  const probeText = await page.evaluate(() => {
    const el = [...document.querySelectorAll('p')].find((p) => p.textContent && p.textContent.includes('：'));
    return (el?.textContent || '').slice(0, 400);
  });
  console.log('11. 探测结果:', probeText.slice(0, 300));
}

await page.screenshot({ path: '/tmp/e2e-mcp-v28.png' });
console.log('12. JS errors:', errors.length === 0 ? '无' : JSON.stringify(errors.slice(0, 5)));
await browser.close();
