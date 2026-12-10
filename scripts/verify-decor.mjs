import { chromium } from 'playwright';
const BASE = 'http://localhost:3000';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
await page.waitForTimeout(8000);
const seed = await page.evaluate(() => {
  const now = Date.now();
  const owner = { id: 'u_v35', kind: 'user', ownerId: null, name: '机主', nickname: null, gender: '男', age: '25', height: '175cm', weight: '65kg', persona: '', background: '', expressStyle: '', customRules: null, occupation: '', company: null, region: '', birthday: '', relation: null, relationToUser: null, phone: '13900139000', wechatId: 'wxid_v35', wechatPassword: null, qqId: 'qq_v35', qqPassword: null, avatar: null, avatars: null, remark: null, remarks: null, voiceId: null, altOf: null, isFriend: true, friendSms: false, createdAt: new Date(now - 86400000 * 90).toISOString() };
  const wxChar = { id: 'c_v35wx', kind: 'char', ownerId: null, name: '凡凡', nickname: null, gender: '女', age: '22', height: '162cm', weight: '46kg', persona: '你是凡凡', background: '', expressStyle: '', customRules: null, occupation: '', company: null, region: '', birthday: '', relation: '女朋友', relationToUser: '男朋友', phone: '13800138001', wechatId: 'wxid_f35', wechatPassword: null, qqId: null, qqPassword: null, avatar: null, avatars: null, remark: null, remarks: null, voiceId: null, altOf: null, isFriend: true, friendSms: false, createdAt: new Date(now - 86400000 * 30).toISOString() };
  const wxMsgs = [
    { id: 'w1', role: 'peer', content: '普通短消息', time: now - 90000 },
    { id: 'w2', role: 'me', content: '我发的消息', time: now - 85000 },
    { id: 'w3', role: 'peer', content: '带引用块的消息', time: now - 80000, quote: { name: '凡凡', content: '被引用的内容', id: null, time: now - 100000 } },
    { id: 'w4', role: 'peer', content: '', time: now - 70000, kind: 'voice', voice: { duration: 4, wave: [3,5,7,4,6,8,5,3], stt: 'done', transcript: '语音转文字内容在气泡下面' } },
    { id: 'w5', role: 'peer', content: '', time: now - 60000, kind: 'transfer', tr: { amount: 15, note: '请喝奶茶', received: false, status: 'pending' } },
  ];
  return new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['contacts', 'kv', 'settings'], 'readwrite');
      tx.objectStore('contacts').put(owner);
      tx.objectStore('contacts').put(wxChar);
      tx.objectStore('kv').put({ key: 'wx-chat-msgs:c_v35wx', value: wxMsgs });
      tx.objectStore('settings').put({ key: 'bubbleStyle', value: { wx: { theme: 'default', kind: 'rainbow' }, qq: { theme: 'default', kind: 'default' }, sms: { theme: 'default', kind: 'default' } } });
      tx.oncomplete = () => { db.close(); try { window.localStorage.setItem('wx-session-user-id', 'u_v35'); } catch {} resolve('ok'); };
    };
  });
});
console.log('seed:', seed);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(12000);
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 700); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2500);
}
await page.click('button[aria-label="搜索应用"]', { timeout: 45000 });
await page.waitForTimeout(2600);
await page.locator('input').first().fill('微信');
await page.waitForTimeout(1600);
await page.click('button[aria-label="打开微信"]');
await page.waitForTimeout(4200);
await page.locator('[data-testid^="wx-chat-item-"]').first().click({ timeout: 6000, force: true }).catch(() => {});
await page.waitForTimeout(4000);
const audit = await page.evaluate(() => {
  const avatars = [...document.querySelectorAll('[data-testid="wx-peer-avatar"], [data-testid="wx-me-avatar"]')];
  return avatars.map((av) => {
    const avatarCol = av.closest('div');
    const row = avatarCol ? avatarCol.parentElement : null;
    if (!row) return null;
    const avRect = av.getBoundingClientRect();
    let main = null;
    for (const child of row.children) {
      if (child.contains(av)) continue;
      const r = child.getBoundingClientRect();
      if (r.height < 4) continue;
      main = child; break;
    }
    if (!main) return null;
    return { row: String(row.className).match(/items-(start|end)/)?.[0], delta: Math.round(main.getBoundingClientRect().top - avRect.top) };
  }).filter(Boolean);
});
console.log('七彩装扮对齐:', JSON.stringify(audit));
await page.screenshot({ path: '/tmp/render/v35-decor-rainbow.png' });

// 古早装扮
await page.evaluate(() => {
  return new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['settings'], 'readwrite');
      tx.objectStore('settings').put({ key: 'bubbleStyle', value: { wx: { theme: 'retro', kind: 'retro' }, qq: { theme: 'default', kind: 'default' }, sms: { theme: 'default', kind: 'default' } } });
      tx.oncomplete = () => { db.close(); resolve('retro'); };
    };
  });
});
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(12000);
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 700); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2500);
}
await page.click('button[aria-label="搜索应用"]', { timeout: 45000 });
await page.waitForTimeout(2600);
await page.locator('input').first().fill('微信');
await page.waitForTimeout(1600);
await page.click('button[aria-label="打开微信"]');
await page.waitForTimeout(4200);
await page.locator('[data-testid^="wx-chat-item-"]').first().click({ timeout: 6000, force: true }).catch(() => {});
await page.waitForTimeout(4000);
const audit2 = await page.evaluate(() => {
  const avatars = [...document.querySelectorAll('[data-testid="wx-peer-avatar"], [data-testid="wx-me-avatar"]')];
  return avatars.map((av) => {
    const avatarCol = av.closest('div');
    const row = avatarCol ? avatarCol.parentElement : null;
    if (!row) return null;
    const avRect = av.getBoundingClientRect();
    let main = null;
    for (const child of row.children) {
      if (child.contains(av)) continue;
      const r = child.getBoundingClientRect();
      if (r.height < 4) continue;
      main = child; break;
    }
    if (!main) return null;
    return { row: String(row.className).match(/items-(start|end)/)?.[0], delta: Math.round(main.getBoundingClientRect().top - avRect.top) };
  }).filter(Boolean);
});
console.log('古早装扮对齐:', JSON.stringify(audit2));
await page.screenshot({ path: '/tmp/render/v35-decor-retro.png' });
console.log('errors:', errors.slice(0, 3));
await browser.close();
