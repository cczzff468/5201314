// v138 横幅通知 E2E：A 停在主屏（任意界面）→ B 经 API 发消息 → A 顶部横幅 + 点击直达微信联机会话
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

const A = await db.authUser.findUnique({ where: { email: 'e2e-v138a@qq.com' } });
const B = await db.authUser.findUnique({ where: { email: 'e2e-v138b@qq.com' } });

async function loginCookie(email) {
  const res = await fetch(`${BASE}/api/auth/login/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: email, password: 'Test138456' }),
  });
  return (res.headers.get('set-cookie') || '').split(';')[0];
}
const cookieB = await loginCookie('e2e-v138b@qq.com');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: 'cove_session', value: (await loginCookie('e2e-v138a@qq.com')).split('=').slice(1).join('='), url: BASE }]);
const page = await ctx.newPage();
const netLog = [];
page.on('request', (r) => { if (r.url().includes('/api/online/stream') || r.url().includes('/api/online/sync')) netLog.push(`REQ ${r.url().slice(21, 90)}`); });
page.on('response', (r) => { if (r.url().includes('/api/online/stream')) netLog.push(`STREAM status=${r.status()}`); });
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
netLog.push('--- after 9s: ' + netLog.length + ' entries');
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 750); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2200);
}
t('A 在主屏', (await page.locator('[aria-label="打开微信"]').count()) > 0);

// 预登录微信（真实用户场景：微信已登录，横幅点击直达会话）
{
  const swipeLeft0 = async () => {
    await page.mouse.move(340, 400); await page.mouse.down();
    await page.mouse.move(40, 400, { steps: 12 }); await page.mouse.up();
    await page.waitForTimeout(850);
  };
  await swipeLeft0(); await swipeLeft0();
  await page.locator('[aria-label="打开微信"]').first().click();
  await page.waitForTimeout(2800);
  if (await page.locator('[data-testid="wx-login-account"]').count() > 0) {
    await page.evaluate(() => new Promise((resolve) => {
      const rec = {
        id: 'v138b-owner-user', kind: 'user', ownerId: null, name: 'V138横幅员', nickname: null,
        gender: null, age: null, height: null, persona: null, background: null,
        expressStyle: null, customRules: null, occupation: null, company: null, region: null,
        birthday: null, relation: null, relationToUser: null,
        phone: '13800380002', wechatId: 'v138bwx', wechatPassword: null, qqId: '100138458', qqPassword: null,
        avatar: null, avatars: null, isFriend: true, friendWx: true, friendQq: true, friendSms: true,
        realName: null, remark: null, remarks: null, voiceId: null, altOf: null, createdAt: new Date().toISOString(),
      };
      const req = indexedDB.open('ios-phone-db');
      req.onsuccess = () => {
        const idb = req.result;
        const tx = idb.transaction('contacts', 'readwrite');
        tx.objectStore('contacts').put(rec);
        tx.oncomplete = () => { idb.close(); resolve(true); };
        tx.onerror = () => resolve(false);
      };
      req.onerror = () => resolve(false);
    }));
    await page.waitForTimeout(400);
    await page.locator('[data-testid="wx-login-account"]').fill('13800380002');
    await page.locator('[data-testid="wx-login-password"]').fill('134456');
    await page.locator('[data-testid="wx-login-submit"]').click();
    await page.waitForTimeout(3200);
  }
  // 回主屏（home 手势）
  for (let i = 0; i < 2; i++) {
    await page.mouse.move(195, 820); await page.mouse.down();
    await page.mouse.move(195, 300, { steps: 14 }); await page.mouse.up();
    await page.waitForTimeout(1100);
  }
  // 回第 1 页
  for (let i = 0; i < 2; i++) {
    await page.mouse.move(40, 400); await page.mouse.down();
    await page.mouse.move(340, 400, { steps: 12 }); await page.mouse.up();
    await page.waitForTimeout(700);
  }
}

// 等 store 首轮同步 + SSE 接通稳定（消息发在 boot 前会被当历史合并、不弹横幅——真实场景下
// 用户开着页面收消息，这里模拟该状态）
await page.waitForTimeout(3500);

// B 经 API 发一条消息给 A（A 未打开该会话）
const sendRes = await fetch(`${BASE}/api/online/messages`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', cookie: cookieB },
  body: JSON.stringify({ action: 'send', convType: 'direct', peerId: A.id, kind: 'text', content: '横幅测试：在忙吗？' }),
});
t('B 发消息成功', sendRes.ok);

// A 主屏应弹顶部横幅（新消息：V138B · 预览文案 · 回复按钮）
// 轮询兜底最长 12s → 等待窗口放到 15s，每秒探一次
let bannerSeen = false;
for (let i = 0; i < 8; i++) {
  await page.waitForTimeout(1000);
  const body = await page.locator('body').innerText().catch(() => '');
  if (body.includes('横幅测试')) { bannerSeen = true; break; }
}
console.log('DEBUG bannerSeen after wait:', bannerSeen);
{
  const me = await page.evaluate(() => fetch('/api/auth/me', { credentials: 'include' }).then((r) => r.status).catch(() => 'ERR'));
  console.log('DEBUG /api/auth/me status:', me);
}
netLog.push('--- at banner check end');
console.log('DEBUG netLog:', JSON.stringify(netLog.slice(0, 14)));
t('横幅显示发送者与内容', bannerSeen);
t('横幅显示发送者与内容', (await page.locator('text=横幅测试：在忙吗？').count()) > 0, '未找到横幅内容');
t('横幅有「回复」按钮', (await page.locator('button:has-text("回复")').count()) > 0);
await page.screenshot({ path: '/tmp/v138-30-banner.png' });

// 点击回复 → 跳微信并直达联机会话（微信已预登录）
await page.locator('button:has-text("回复")').first().click();
await page.waitForTimeout(3200);
const inChat = (await page.locator('button[aria-label="语音通话"]').count()) > 0 || (await page.locator('textarea').count()) > 0;
t('点击横幅直达联机聊天页', inChat);
await page.screenshot({ path: '/tmp/v138-31-banner-jump.png' });

await browser.close();
await db.$disconnect();
console.log(`\n===== v138 横幅 E2E: ${pass} PASS / ${fail} FAIL =====`);
process.exit(fail > 0 ? 1 : 0);
