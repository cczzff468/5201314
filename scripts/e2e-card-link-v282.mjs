import { chromium } from 'playwright';

/**
 * v2.8.2 → v2.9 · 卡片三级路由 + WebView 反内嵌降级 + 1.5s 计时降级 E2E
 *
 * 注入方式说明：聊天消息 kv（kvGet）是「内存镜像 + 启动时从 IndexedDB 水合」，
 * 直写 IndexedDB 不进内存 → 注入后必须 reload 页面重新水合才会渲染。
 *
 * 链路：进小助手会话 → 注入三张测试卡（麦当劳/美团跑腿/天气）→ reload 水合 →
 *  A. 麦当劳卡点击 → window.open 官方H5（系统浏览器），绝不进内嵌 iframe
 *  B. 美团跑腿卡点击 → scheme 直拉，1.5s 未离开 → Toast + 兜底 window.open 美团H5
 *  C. 天气卡点击 → AI 内嵌浏览器 iframe 加载（L3）
 *  D. AI 浏览器地址栏输麦当劳 URL → 反内嵌探测 blocked → 降级卡 + 自动系统浏览器打开
 *  E. v2.9 地址栏回填旧值 bug 根修：输入→Enter→删空→阅读模式回写（URL 规范化）
 *     → 输入框必须仍为空（旧代码会被回写回填旧值）
 * 清理：恢复会话 kv 备份。
 */
const BASE = 'http://localhost:81';
const token = (await import('node:fs')).readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));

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

// 2. 首轮：打开信息并进小助手会话（初始化 kv），再注入三张测试卡
await openInfoAndEnterThread();
const injected = await page.evaluate(() => {
  const mk = (id, mcpId, appName, icon, tone, title, appLink, webUrl) => ({
    id, role: 'assistant', content: `[${appName}卡片] ${title}`, time: Date.now(), kind: 'mcpapp',
    mcpapp: { mcpId, appName, icon, tone, title, desc: '（v2.8.2 E2E 测试卡）', badge: 'E2E', appLink, webUrl, openText: '', refresh: undefined, actions: undefined, cancelled: false },
  });
  const cards = [
    mk('test-card-mcd-v282', 'mcd', '麦当劳', '🍔', '#FFBC00', '麦当劳 · 巨无霸套餐', '', 'https://www.mcdonalds.com.cn/index/Food/food'),
    mk('test-card-paotui-v282', 'paotui', '美团跑腿', '🏃', '#FFC300', '美团跑腿 · 帮买', 'imeituan://www.meituan.com/track?channel=paotui', 'https://waimai.meituan.com/'),
    mk('test-card-weather-v282', 'weather', '天气', '⛅', '#0095FF', '天气 · 北京', '', 'https://tianqi.moji.com/'),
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
console.log('2. 注入三卡（直写 IndexedDB）:', injected);

// 3. reload 重新水合 → 卡片随聊天记录加载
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
const cardCount = await page.locator('[data-testid=mcp-app-card-bubble]').count();
console.log('3. reload 水合后卡片渲染数量:', cardCount);

const mcdCard = page.locator('[data-testid=mcp-app-card-bubble]', { hasText: '麦当劳 · 巨无霸套餐' }).last();
const paotuiCard = page.locator('[data-testid=mcp-app-card-bubble]', { hasText: '美团跑腿 · 帮买' }).last();
const weatherCard = page.locator('[data-testid=mcp-app-card-bubble]', { hasText: '天气 · 北京' }).last();

let pass = 0, fail = 0;
const check = (name, ok) => { console.log(`${ok ? '✓' : '✗'} ${name}`); ok ? pass++ : fail++; };

// ---- A. 麦当劳卡：L2 系统浏览器直开官方H5，绝不进内嵌 WebView ----
if ((await mcdCard.count()) > 0) {
  await mcdCard.click({ force: true });
  await page.waitForTimeout(1500);
  const opens = await page.evaluate(() => window.__opens);
  const aiSheetOpen = (await page.locator('[data-testid="ai-browser-sheet"]').count()) > 0;
  check('A. 麦当劳卡→系统浏览器打开官方H5', opens.some((u) => u.includes('mcdonalds.com.cn')));
  check('A2. 未进内嵌 WebView（AI浏览器窗未开）', !aiSheetOpen);
} else check('A. SKIP: 麦当劳卡未渲染', false);

// ---- B. 美团跑腿卡：L1 scheme 直拉 + 1.5s 计时降级 window.open + Toast ----
if ((await paotuiCard.count()) > 0) {
  await page.evaluate(() => { window.__opens = []; });
  await paotuiCard.click({ force: true });
  await page.waitForTimeout(2800); // 1.5s 计时降级 + 余量
  const opens = await page.evaluate(() => window.__opens);
  check('B. 跑腿卡 scheme 无handler→1.5s计时降级系统浏览器', opens.some((u) => u.includes('waimai.meituan.com')));
  const degradeToast = await page.locator('[data-sonner-toast]', { hasText: '未找到对应页面' }).count();
  check('B2. 降级 Toast「未找到对应页面，正在为您打开网页版」', degradeToast > 0);
} else check('B. SKIP: 跑腿卡未渲染', false);

// ---- C. 天气卡：L3 AI 内嵌浏览器 iframe ----
if ((await weatherCard.count()) > 0) {
  await page.evaluate(() => { window.__opens = []; });
  await weatherCard.click({ force: true });
  await page.waitForTimeout(2500);
  const sheetVisible = (await page.locator('[data-testid="ai-browser-sheet"]').count()) > 0;
  const iframeSrc = await page.locator('[data-testid="ai-browser-sheet"] iframe').first().getAttribute('src').catch(() => null);
  check('C. 天气卡→AI内嵌浏览器窗打开', sheetVisible);
  check('C2. iframe 加载 moji 天气页', !!(iframeSrc && iframeSrc.includes('tianqi.moji.com')));
} else check('C. SKIP: 天气卡未渲染', false);

// ---- D. AI 浏览器地址栏输麦当劳 URL：反内嵌探测 → 降级卡 + 自动系统浏览器 ----
try {
  const addr = page.locator('input[aria-label="地址栏：搜索或输入网址"]');
  await addr.waitFor({ state: 'visible', timeout: 8000 });
  await page.evaluate(() => { window.__opens = []; });
  await addr.fill('https://www.mcdonalds.com.cn/index/Food/food');
  await addr.press('Enter');
  await page.waitForTimeout(9000); // 服务端探测（已缓存，快）+ 渲染
  const blockedCard = await page.locator('[data-testid="embed-blocked-open"]').count();
  const opens = await page.evaluate(() => window.__opens);
  const iframeNow = await page.locator('[data-testid="ai-browser-sheet"] iframe').count();
  check('D. 反内嵌降级卡「该站点不允许内嵌」', blockedCard > 0);
  check('D2. 自动降级系统浏览器打开麦当劳', opens.some((u) => u.includes('mcdonalds.com.cn')));
  check('D3. blocked 后不渲染 iframe（不出现失败页）', iframeNow === 0);
} catch (e) {
  check('D. SKIP: AI 浏览器地址栏不可用', false);
}

// ---- E. v2.9 地址栏「删除后重渲染回填旧值」根修 ----
// 复现路径：输入→Enter 导航（page.url 入 store）→ 删空输入 → 切阅读模式（服务端抽取
// 回写会把 URL 规范化补尾斜杠 → page?.url 变化 → 旧代码 effect 重跑 setInput(旧值)）。
try {
  const addr = page.locator('input[aria-label="地址栏：搜索或输入网址"]');
  await addr.waitFor({ state: 'visible', timeout: 8000 });
  // 1. 导航建立 URL（无尾斜杠——阅读模式服务端回写会补斜杠，正好构造 page?.url 变化）
  await addr.fill('https://tianqi.moji.com');
  await addr.press('Enter');
  await page.waitForTimeout(1500);
  // 2. 删空输入框（机主操作：全选删除）
  await addr.fill('');
  await page.waitForTimeout(300);
  const afterClear = await addr.inputValue();
  // 3. 触发一次「重渲染/回写」：切阅读模式（服务端抽取回写规范化 URL）+ 切回
  const readerToggle = page.locator('button[aria-label="切换到网页模式"], button[aria-label="切换到阅读模式"]').first();
  if ((await readerToggle.count()) > 0) {
    await readerToggle.click();
    await page.waitForTimeout(4000); // 等抽取回写（网络慢留余量）
  }
  const finalVal = await addr.inputValue();
  check('E. 删除后输入框为空（切页/重渲染不回填）', afterClear === '' && finalVal === '');
} catch (e) {
  check('E. SKIP: AI 浏览器地址栏不可用', false);
}

// 7. 清理（恢复 kv 备份；AI 浏览器窗关闭态重置 localStorage）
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
console.log('7. 测试数据已清理');
console.log(`8. 结果: ${pass} pass / ${fail} fail · JS errors:`, errors.length === 0 ? '无' : JSON.stringify(errors.slice(0, 5)));
await browser.close();
process.exit(fail === 0 ? 0 : 1);
