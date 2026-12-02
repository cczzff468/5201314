/** MCP 设置页 UI 冒烟测试（Playwright 真实打开浏览器验证） */
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`); });

  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(3000);

  // 找设置 App 图标（桌面）并打开
  const settingsIcon = page.locator('[data-testid="app-settings"], [aria-label*="设置"]').first();
  if (await settingsIcon.count() > 0) {
    await settingsIcon.click();
    await page.waitForTimeout(2000);
  } else {
    console.log('(!) 未找到设置图标 testid，尝试文本匹配');
    const alt = page.getByText('设置', { exact: true }).first();
    if (await alt.count() > 0) { await alt.click(); await page.waitForTimeout(2000); }
  }
  await page.screenshot({ path: '/tmp/render/settings-root.png' });

  // 找 MCP 应用入口
  const mcpEntry = page.locator('[data-testid="settings-mcp-entry"]');
  const found = await mcpEntry.count();
  console.log(`MCP 应用入口行: ${found > 0 ? '✅ 找到' : '❌ 未找到'}`);
  if (found > 0) {
    const label = await mcpEntry.textContent();
    console.log('入口内容:', (label || '').replace(/\s+/g, ' ').slice(0, 90));
    await mcpEntry.click();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: '/tmp/render/mcp-page.png' });
    // 验证 MCP 开关数量与关键 MCP 名
    for (const name of ['高德地图', '知识图谱 Memory', '瑞幸咖啡', '滴滴打车', '小红书', '哔哩哔哩', '微信读书', '美团跑腿', 'AIHOT 热点', '12306']) {
      const hit = await page.getByText(name, { exact: false }).count();
      console.log(`  ${hit > 0 ? '✅' : '❌'} ${name}`);
    }
    // 统计开关
    const switches = await page.locator('[role="switch"]').count();
    console.log(`开关总数: ${switches}`);
    // 点击检测按钮
    const probeBtn = page.getByText('检测', { exact: true });
    if (await probeBtn.count() > 0) {
      await probeBtn.click();
      await page.waitForTimeout(9000);
      await page.screenshot({ path: '/tmp/render/mcp-page-probed.png' });
      const probeText = await page.getByText('在线', { exact: false }).count();
      console.log(`探测后「在线」字样出现: ${probeText > 0 ? '✅' : '❌'}`);
    }
  }
  console.log('页面错误:', errors.length === 0 ? '无 ✅' : errors.slice(0, 5));
  await browser.close();
})();
