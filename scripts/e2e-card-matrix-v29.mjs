import { chromium } from 'playwright';

/**
 * v2.9 · MCP 卡片跳转回归矩阵 E2E（机主令任务三·第四步）
 *
 * 沙箱即「未装任何 App」态（scheme 无 handler → 1.5s 计时降级）——逐个注入
 * 重点抽查卡（滴滴/高德/B站/小红书）+ 美团跑腿，验证：
 *  □ 每张卡点击 → 1.5s 计时降级 → 系统浏览器打开各自官方 fallback H5
 *  □ [card-link] 常驻日志打印最终执行的 URL/scheme（机主令「打印卡片按钮最终执行的完整URL/scheme」）
 *  □ 小红书（反内嵌域）兜底走系统浏览器，绝不进内嵌 WebView iframe
 * 「已装 App」态（系统自动拉起对应页）无法在 headless 里模拟——由 App Links /
 * 真实 scheme 白名单 + 系统自决拉起的设计保证，需真机验收（见体检表口径）。
 */
const BASE = 'http://localhost:81';
const token = (await import('node:fs')).readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
const cardLogs = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
page.on('console', (m) => {
  const t = m.text();
  if (t.startsWith('[card-link]')) cardLogs.push(t);
});

async function ensureUnlocked() {
  for (let i = 0; i < 3; i++) {
    if ((await page.locator('[aria-label="锁屏"]').count()) === 0) return;
    await page.mouse.move(640, 650);
    await page.mouse.down();
    await page.mouse.move(640, 150, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(2500);
  }
}

async function openInfoAndEnterThread() {
  await page.click('button[aria-label="搜索应用"]', { timeout: 20000 });
  await page.waitForTimeout(3000);
  const input = page.locator('input').first();
  await input.waitFor({ state: 'visible', timeout: 15000 });
  await input.fill('信息');
  await page.waitForTimeout(2000);
  await page.click('button[aria-label="打开信息"]', { timeout: 15000 });
  await page.waitForTimeout(5000);
  await ensureUnlocked();
  await page.getByText('小助手', { exact: true }).first().click({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(3000);
  await ensureUnlocked();
}

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);
await ensureUnlocked();
console.log('1. unlocked:', (await page.locator('[aria-label="锁屏"]').count()) === 0);

await openInfoAndEnterThread();

// 注入回归矩阵卡：滴滴/高德/B站/小红书/美团跑腿（全部带真实 scheme + 官方 fallback）
const injected = await page.evaluate(() => {
  const mk = (id, mcpId, appName, icon, tone, title, appLink, webUrl) => ({
    id, role: 'assistant', content: `[${appName}卡片] ${title}`, time: Date.now(), kind: 'mcpapp',
    mcpapp: { mcpId, appName, icon, tone, title, desc: '（v2.9 回归矩阵测试卡）', badge: 'E2E', appLink, webUrl, openText: '', refresh: undefined, actions: undefined, cancelled: false },
  });
  const cards = [
    mk('mx-didi', 'didi', '滴滴打车', '🚕', '#FF7E33', '滴滴 · 估价', 'diditaxi://gulf?neednav=1', 'https://common.diditaxi.com.cn/'),
    mk('mx-amap', 'amap', '高德地图', '🗺️', '#00A8FF', '高德 · 搜索', 'androidamap://map?sourceApplication=cove', 'https://ditu.amap.com/search?query=%E7%81%AB%E9%94%85'),
    mk('mx-bili', 'bilibili', '哔哩哔哩', '📺', '#FB7299', 'B站 · 搜索', 'bilibili://search?keyword=x', 'https://search.bilibili.com/all?keyword=x'),
    mk('mx-xhs', 'xiaohongshu', '小红书', '📕', '#FF2442', '小红书 · 搜索', 'xhsdiscover://', 'https://www.xiaohongshu.com/search_result?keyword=x'),
    mk('mx-paotui', 'paotui', '美团跑腿', '🏃', '#FFC300', '美团跑腿 · 帮买', 'imeituan://www.meituan.com/track?channel=paotui', 'https://waimai.meituan.com/'),
  ];
  const openDB = () => new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => resolve(req.result);
  });
  return openDB().then((db) => new Promise((resolve) => {
    const tx = db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    const g = store.get('ios-chat-assistant-msgs');
    g.onsuccess = () => {
      const list = g.result && Array.isArray(g.result.value) ? g.result.value : [];
      window.__testBackup = JSON.stringify(list);
      store.put({ key: 'ios-chat-assistant-msgs', value: [...list, ...cards] });
    };
    tx.oncomplete = () => resolve('written');
    tx.onerror = () => resolve('error');
  }));
});
console.log('2. 注入矩阵五卡:', injected);

await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(10000);
await ensureUnlocked();
await openInfoAndEnterThread();
await page.evaluate(() => {
  window.__opens = [];
  window.open = (u, t, f) => {
    window.__opens.push(String(u));
    return { close() {}, focus() {} };
  };
});

let pass = 0, fail = 0;
const check = (name, ok) => { console.log(`${ok ? '✓' : '✗'} ${name}`); ok ? pass++ : fail++; };

// 未装 App 回归矩阵：每张卡 1.5s 计时降级 → 官方 H5（机主令「未装→落H5」）
const matrix = [
  { title: '滴滴 · 估价', domain: 'common.diditaxi.com.cn', log: 'L1 scheme' },
  { title: '高德 · 搜索', domain: 'ditu.amap.com', log: 'L1 scheme' },
  { title: 'B站 · 搜索', domain: 'search.bilibili.com', log: 'L1 scheme' },
  { title: '小红书 · 搜索', domain: 'xiaohongshu.com', log: 'L1 scheme' },
  { title: '美团跑腿 · 帮买', domain: 'waimai.meituan.com', log: 'L1 scheme' },
];
for (const m of matrix) {
  const card = page.locator('[data-testid=mcp-app-card-bubble]', { hasText: m.title }).last();
  if ((await card.count()) === 0) {
    check(`${m.title}：卡未渲染`, false);
    continue;
  }
  await page.evaluate(() => { window.__opens = []; });
  const before = cardLogs.length;
  await card.click({ force: true });
  await page.waitForTimeout(2800); // 1.5s 计时降级 + 余量
  const opens = await page.evaluate(() => window.__opens);
  const iframeCount = await page.locator('[data-testid="ai-browser-sheet"] iframe').count();
  check(`${m.title}：未装App → 1.5s降级系统浏览器开官方H5（${m.domain}）`, opens.some((u) => u.includes(m.domain)));
  check(`${m.title}：[card-link] 日志打印最终跳转`, cardLogs.length > before && cardLogs[cardLogs.length - 1].includes('[card-link] L1 scheme'));
  if (m.domain === 'xiaohongshu.com') {
    check(`${m.title}：反内嵌域兜底不进内嵌WebView`, iframeCount === 0);
  }
}
console.log('3. [card-link] 日志样例:', cardLogs.slice(0, 3).join(' | ') || '（无）');

// 清理
await page.evaluate(() => {
  const openDB = () => new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => resolve(req.result);
  });
  return openDB().then((db) => new Promise((resolve) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put({ key: 'ios-chat-assistant-msgs', value: JSON.parse(window.__testBackup || '[]') });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  })).then(() => {
    try { localStorage.removeItem('ai-browser-state-v2'); } catch { /* 忽略 */ }
  });
});
console.log('4. 测试数据已清理');
console.log(`5. 结果: ${pass} pass / ${fail} fail · JS errors:`, errors.length === 0 ? '无' : JSON.stringify(errors.slice(0, 5)));
await browser.close();
process.exit(fail === 0 ? 0 : 1);
