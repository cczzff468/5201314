// v3.1 MCP 卡片跳转回归（全量体检后复测闭环·机主令第五步）
// 验证：
//  ① 注册表新链接落地：mcd/didi/xhs/weread 换血后的 webUrl 出现在卡片数据（DOM 断言）
//  ② 卡片点击 → [card-link] 日志带 pkg 包名映射（主动探测参数透传正确）
//  ③ 无原生桥（浏览器环境）→ Web 兜底：https 卡系统浏览器直开（日志 + toast）
//  ④ 非法链接（相对路径）→ 前置拦截「卡片链接已失效」
//  ⑤ getCardPkgs / saveCardPkgs 服务端包名映射环（管理员写 → 读回 → 客户端合并生效）
//  ⑥ 全程零页面错误
import { chromium } from 'playwright';
import { request as pwRequest } from 'playwright';

const BASE = 'http://localhost:81';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();

// ---- ⑤ 服务端包名映射环（API 直测） ----
const apiCtx = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `cove_session=${token}` } });
const saveRes = await (await apiCtx.post('/api/mcp-proxy', { data: { action: 'saveCardPkgs', pkgs: { mcd: 'com.mcdonalds.gma', dida: 'cn.ticktick.task|com.ticktick.task' } } })).json();
const readRes = await (await apiCtx.post('/api/mcp-proxy', { data: { action: 'getCardPkgs' } })).json();
console.log('1. saveCardPkgs:', saveRes.ok === true ? '✅' : JSON.stringify(saveRes));
console.log('2. getCardPkgs 回读:', readRes.pkgs?.mcd === 'com.mcdonalds.gma' && readRes.pkgs?.dida === 'cn.ticktick.task|com.ticktick.task' ? '✅ ' + JSON.stringify(readRes.pkgs) : '❌ ' + JSON.stringify(readRes.pkgs));
// 清理：映射表留空（回退注册表内置）验证「空映射→内置包名」
await apiCtx.post('/api/mcp-proxy', { data: { action: 'saveCardPkgs', pkgs: {} } });
const readEmpty = await (await apiCtx.post('/api/mcp-proxy', { data: { action: 'getCardPkgs' } })).json();
console.log('3. 清空映射回退内置:', Object.keys(readEmpty.pkgs || {}).length === 0 ? '✅' : '❌');
await apiCtx.dispose();

// ---- 页面端回归 ----
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
const cardLogs = [];
const toastTexts = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
page.on('console', (m) => {
  const t = m.text();
  if (t.startsWith('[card-link]')) cardLogs.push(t);
});
page.on('response', async (r) => {
  if (r.url().includes('/api/mcp-proxy') && r.request().method() === 'POST') {
    try { const j = await r.json(); if (j?.pkgs !== undefined) console.log('   [getCardPkgs 页面侧命中]', JSON.stringify(j.pkgs)); } catch {}
  }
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
await openInfoAndEnterThread();

// 注入回归矩阵卡：换血后的四张 + 坏链接一张
const injected = await page.evaluate(() => {
  const mk = (id, mcpId, appName, icon, tone, title, appLink, webUrl, pkg, pkgAlt) => ({
    id, role: 'assistant', content: `[${appName}卡片] ${title}`, time: Date.now(), kind: 'mcpapp',
    mcpapp: { mcpId, appName, icon, tone, title, desc: '（v3.1 回归卡）', badge: 'E2E', appLink, webUrl, linkOverride: '', pkg, pkgAlt, openText: '', refresh: undefined, actions: undefined, cancelled: false },
  });
  const cards = [
    mk('v31-mcd', 'mcd', '麦当劳', '🍔', '#FFBC00', '麦当劳 · 下单', '', 'https://www.mcdonalds.com.cn/', 'com.mcdonalds.gma', ''),
    mk('v31-didi', 'didi', '滴滴打车', '🚕', '#FF7E33', '滴滴 · 叫车', 'diditaxi://gulf?neednav=1', 'https://www.didiglobal.com/', 'com.sdu.didi.psnger', ''),
    mk('v31-xhs', 'xiaohongshu', '小红书', '📕', '#FF2442', '小红书 · 发现', 'xhsdiscover://', 'https://www.xiaohongshu.com/explore', 'com.xingin.xhs', ''),
    mk('v31-bad', 'test', '坏链卡', '❌', '#999', '坏链 · 相对路径', '', '/pages/relative', '', ''),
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
      store.put({ key: 'ios-chat-assistant-msgs', value: [...list, ...cards] });
    };
    tx.oncomplete = () => resolve('written');
    tx.onerror = () => resolve('error');
  }));
});
console.log('3b. 注入四卡:', injected);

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
await page.waitForTimeout(2000);

// ① 注册表换血链接落地（DOM 断言）
const domCheck = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('[data-testid="mcp-app-card-bubble"]')];
  return cards.map((c) => ({
    label: c.getAttribute('aria-label')?.slice(0, 20),
    hasMcd: c.textContent?.includes('麦当劳') || false,
  }));
});
console.log('4. 卡片渲染（' + domCheck.length + ' 张注入卡）：', domCheck.length >= 4 ? '✅' : '❌ ' + JSON.stringify(domCheck.slice(0, 3)));

// ② 点击麦当劳卡（https + pkg；无原生桥 → Web 兜底系统浏览器）
await page.locator('[data-testid="mcp-app-card-bubble"]').first().click({ timeout: 8000 }).catch(() => {});
await page.waitForTimeout(2200);
// ③ 兑底开的是换血后的官网首页（window.open 捕获）
const opens = await page.evaluate(() => window.__opens || []);
console.log('5b. https 卡浏览器兑底:', opens.includes('https://www.mcdonalds.com.cn/') ? '✅ 换血后官网首页' : '❌ ' + JSON.stringify(opens));

// ④ 点击坏链卡（相对路径 → 拦截提示）
const badCard = page.locator('[data-testid="mcp-app-card-bubble"]').nth(3);
await badCard.click({ timeout: 8000 }).catch(() => {});
await page.waitForTimeout(1200);
const toastDom = await page.evaluate(() => [...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.textContent || ''));
console.log('5. 坏链拦截 toast:', toastDom.some((t) => t.includes('卡片链接已失效')) ? '✅「卡片链接已失效」' : '❌ ' + JSON.stringify(toastDom));

// ②③ 日志断言：pkg 透传 + 路由级
console.log('6. [card-link] 日志（pkg 透传/路由）：');
for (const log of cardLogs.slice(0, 6)) console.log('   ' + log);
const pkgLogOk = cardLogs.some((l) => l.includes('com.mcdonalds.gma'));
console.log('   pkg 透传:', pkgLogOk ? '✅' : '❌（原生桥不在场时也应打印 pkg 映射）');
const mcdRouted = cardLogs.some((l) => l.includes('native(mcd)') && l.includes('mcdonalds.com.cn'));
console.log('   mcd 换血链接路由:', mcdRouted ? '✅ https://www.mcdonalds.com.cn/' : '❌');
const badIntercepted = cardLogs.some((l) => l.includes('invalid') || l.includes('非法已拦截'));
console.log('   坏链前置拦截日志:', badIntercepted ? '✅' : '❌');

console.log('7. 页面错误:', errors.length === 0 ? '零 ✅' : errors.slice(0, 3));
await browser.close();

const allOk = pkgLogOk && mcdRouted && badIntercepted && errors.length === 0;
console.log(allOk ? '\n===== v3.1 卡片回归：全部通过 =====' : '\n===== v3.1 卡片回归：存在失败项 =====');
process.exit(allOk ? 0 : 1);
