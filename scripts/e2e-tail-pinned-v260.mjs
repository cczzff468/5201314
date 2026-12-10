// v2.6.0 尾巴钉顶 E2E 目检：iOS 主题（用户截图同款）微信聊天页
// 种子：char 联系人 + 微信消息（文本×2 + 转账卡 + MCP 卡）+ bubbleStyle.wx.theme=ios
// 验收：①全部尾巴钉在气泡【顶部】（弯钩剪影 top:0 + scaleY(-1)）②卡片尾巴 top-[11px]
// ③转账卡/文本泡无布局破损 ④控制台零报错
import { chromium } from 'playwright';

const BASE = 'http://localhost:81';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(6000);

const seedResult = await page.evaluate(() => {
  const now = Date.now();
  const owner = {
    id: 'u_owner', kind: 'user', ownerId: null, name: '谢予安', nickname: null,
    gender: '男', age: '25', height: '175cm', weight: '65kg',
    persona: '', background: '', expressStyle: '', customRules: null,
    occupation: '', company: null, region: '', birthday: '', relation: null, relationToUser: null,
    phone: '13900139000', wechatId: 'wxid_yuan001', wechatPassword: null, qqId: null, qqPassword: null,
    avatar: null, avatars: null, remark: null, remarks: null, voiceId: null, altOf: null,
    isFriend: true, friendSms: false, createdAt: new Date(now - 86400000 * 90).toISOString(),
  };
  const rec = {
    id: 'c_tailchk', kind: 'char', ownerId: null, name: '凡凡', nickname: null,
    gender: '女', age: '22', height: '162cm', weight: '46kg',
    persona: '你是凡凡', background: '', expressStyle: '', customRules: null,
    occupation: '', company: null, region: '', birthday: '', relation: '女朋友', relationToUser: '男朋友',
    phone: '13800138001', wechatId: 'wxid_fanfan001', wechatPassword: null, qqId: null, qqPassword: null,
    avatar: null, avatars: null, remark: null, remarks: null, voiceId: null, altOf: null,
    isFriend: true, friendSms: false, createdAt: new Date(now - 86400000 * 30).toISOString(),
  };
  const msgs = [
    { id: 't1', role: 'peer', content: '宝宝，晚上想吃什么呀？', time: now - 60000 },
    { id: 't2', role: 'me', content: 'yes', time: now - 50000 },
    { id: 't3', role: 'me', content: '麦当劳吧，加杯热的', time: now - 40000 },
    { id: 't4', role: 'peer', content: '好嘞，这就给你点～', time: now - 30000 },
    {
      id: 't5', role: 'me', content: '', time: now - 20000, kind: 'transfer',
      tr: { amount: 15, note: '请喝奶茶', received: false, status: 'pending' },
    },
    {
      id: 't6', role: 'peer', content: '[麦当劳卡片] 麦当劳 · 点餐', time: now - 10000, kind: 'mcpapp',
      mcpapp: {
        mcpId: 'mcd', appName: '麦当劳', icon: '🍔', tone: '#FFBC00', title: '麦当劳 · 巨无霸套餐',
        desc: '巨无霸套餐 × 1 · ¥39.9\n取餐码 M888\n待支付——点卡片去麦当劳完成下单',
        badge: '待支付', appLink: '', webUrl: 'https://www.mcdonalds.com.cn/', openText: '去麦当劳下单',
        refresh: undefined, actions: ['cancel'], cancelled: false,
      },
    },
  ];
  return new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['contacts', 'kv', 'settings'], 'readwrite');
      tx.objectStore('contacts').put(owner);
      tx.objectStore('contacts').put(rec);
      tx.objectStore('kv').put({ key: 'wx-chat-msgs:c_tailchk', value: msgs });
      tx.objectStore('settings').put({ key: 'bubbleStyle', value: { wx: { theme: 'ios', kind: 'default' }, qq: { theme: 'default', kind: 'default' }, sms: { theme: 'default', kind: 'default' } } });
      tx.oncomplete = () => {
        db.close();
        try { window.localStorage.setItem('wx-session-user-id', 'u_owner'); } catch {}
        resolve('seeded');
      };
      tx.onerror = () => resolve('ERR:' + (tx.error && tx.error.message));
    };
    req.onerror = () => resolve('ERR:open');
  });
});
console.log('1. seed:', seedResult);

await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);

// 上滑解锁（最多 3 次）
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 700);
  await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(2500);
}
console.log('2. unlocked:', (await page.locator('[aria-label="锁屏"]').count()) === 0);

// 搜索打开微信
await page.click('button[aria-label="搜索应用"]', { timeout: 20000 });
await page.waitForTimeout(2500);
const input = page.locator('input').first();
await input.waitFor({ state: 'visible', timeout: 15000 });
await input.fill('微信');
await page.waitForTimeout(1800);
await page.click('button[aria-label="打开微信"]', { timeout: 15000 });
await page.waitForTimeout(5000);

// 打开与凡凡的会话
const row = page.locator('text=[麦当劳卡片]').first();
await row.click({ timeout: 10000 }).catch(async () => {
  await page.getByText('凡凡', { exact: true }).first().click({ timeout: 6000 }).catch(() => {});
});
await page.waitForTimeout(3500);

const shot = '/tmp/render/tail-top-check.png';
await page.screenshot({ path: shot });
console.log('3. screenshot saved:', shot);

// DOM 断言：全部尾巴 span 都钉顶（top:0 / top-[11px] / top-[13px]），无 bottom-0 残留
const tailAudit = await page.evaluate(() => {
  const out = { total: 0, pinnedTop: 0, bottom: 0, bad: [] };
  document.querySelectorAll('span[aria-hidden="true"]').forEach((el) => {
    const cls = el.className || '';
    const h18 = /h-\[18px\]/.test(cls) && /w-\[14px\]/.test(cls);
    const diamond = /h-\[13px\]/.test(cls) && /w-\[13px\]/.test(cls);
    const tri = /h-\[8px\]/.test(cls) && /w-\[8px\]/.test(cls);
    if (!h18 && !diamond && !tri) return;
    out.total += 1;
    const hasBottom = /\bbottom-0\b/.test(cls);
    const hasTop = /\btop-0\b/.test(cls) || /top-\[1[013]px\]/.test(cls) || /top-\[10px\]/.test(cls);
    if (hasBottom) { out.bottom += 1; out.bad.push(cls.slice(0, 80)); }
    else if (hasTop) out.pinnedTop += 1;
    else out.bad.push('no-anchor:' + cls.slice(0, 60));
  });
  return out;
});
console.log('4. tail audit:', JSON.stringify(tailAudit));
console.log('5. page errors:', errors.length === 0 ? '零' : errors.slice(0, 5));

await browser.close();
