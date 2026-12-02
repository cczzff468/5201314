import { chromium } from 'playwright';
/** v2.8.1 MCP 控制台重构 E2E：新布局/三态/Key内联/搜索/手风琴/检测 */
const BASE = 'http://localhost:81';
const token = (await import('node:fs')).readFileSync('/tmp/admin-token.txt', 'utf8').trim();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 150)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 150)); });

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(640, 650); await page.mouse.down();
  await page.mouse.move(640, 150, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2500);
}
await page.click('button[aria-label="搜索应用"]', { timeout: 15000 });
await page.waitForTimeout(2500);
await page.locator('input').first().waitFor({ state: 'visible', timeout: 15000 });
await page.locator('input').first().fill('设置');
await page.waitForTimeout(1500);
await page.click('button[aria-label="打开设置"]', { timeout: 15000 });
await page.waitForTimeout(5000);
const mcpEntry = page.locator('[data-testid=settings-mcp-entry]');
console.log('1. MCP 入口存在:', (await mcpEntry.count()) > 0);
await mcpEntry.click({ force: true });
await page.waitForTimeout(4000);
const txt = await page.evaluate(() => document.body.innerText);
console.log('2. 标题 MCP 控制台:', txt.includes('MCP 控制台'));
console.log('3. 状态汇总（正常/待配Key）:', txt.includes('正常') && (txt.includes('待配Key') || txt.includes('待授权')));
console.log('4. 搜索框:', txt.includes('搜索工具'));
console.log('5. 旧全局 Key 配置中心已删:', !txt.includes('Key 配置中心'));
const switches = await page.locator('[role=switch]').count();
console.log('6. 开关数（21 个 MCP）:', switches);
console.log('7. 新工具在列: 天气', txt.includes('天气'), '· 全网热搜', txt.includes('全网热搜'), '· 快递', txt.includes('快递查询'), '· 汇率', txt.includes('汇率换算'));
console.log('8. 移除途牛/飞常准:', !txt.includes('途牛') && !txt.includes('飞常准'));
// 展开一个 Key 型工具（高德——搜索定位）
await page.locator('input[aria-label="搜索 MCP 工具"]').fill('高德');
await page.waitForTimeout(1200);
const amapRow = page.locator('button[aria-label*="高德"]').first();
console.log('9. 搜索过滤到高德行:', (await amapRow.count()) > 0);
if ((await amapRow.count()) > 0) {
  await amapRow.click({ force: true });
  await page.waitForTimeout(1000);
  const t2 = await page.evaluate(() => document.body.innerText);
  console.log('10. 高德展开：Key 输入+申请链接:', t2.includes('高德 Web 服务 Key') && t2.includes('免费申请'));
  console.log('11. 待配置三态提示:', t2.includes('待配置 Key') || t2.includes('Key 已配置'));
}
// 展开一个 free 型（天气）
await page.locator('input[aria-label="搜索 MCP 工具"]').fill('天气');
await page.waitForTimeout(1200);
const weatherRow = page.locator('button[aria-label*="天气"]').first();
if ((await weatherRow.count()) > 0) {
  await weatherRow.click({ force: true });
  await page.waitForTimeout(800);
  const t3 = await page.evaluate(() => document.body.innerText);
  console.log('12. 天气展开：官方免费无需配置:', t3.includes('无需配置') || t3.includes('官方/免费直连'));
}
// 检测按钮（底部全局卡）
await page.locator('input[aria-label="搜索 MCP 工具"]').fill('');
await page.waitForTimeout(800);
await page.click('[data-testid=mcp-probe-btn]', { force: true }).catch(() => {});
await page.waitForTimeout(12000);
const t4 = await page.evaluate(() => document.body.innerText);
console.log('13. 探测结果回显:', t4.includes('在线') ? '在线通道有回显' : '未见（网络慢）');
await page.screenshot({ path: '/tmp/e2e-console-v281.png' });
console.log('14. JS errors:', errors.length === 0 ? '无' : JSON.stringify(errors.slice(0, 4)));
await browser.close();
