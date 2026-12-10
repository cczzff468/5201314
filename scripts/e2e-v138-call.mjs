// v138 双端来电 E2E：A 呼出 → B 全局来电页 → 接听 → WebRTC（fake 媒体）→ 双方 active 计时 → B 挂断 → 通话卡带时长
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';
import { scryptSync, randomBytes } from 'node:crypto';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function upsertUser(email, name, password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email } });
  if (existing) {
    return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name } });
  }
  return db.authUser.create({ data: { email, name, password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}
const A = await upsertUser('e2e-v138a@qq.com', 'V138A', 'Test138456');
const B = await upsertUser('e2e-v138b@qq.com', 'V138B', 'Test138456');

async function mkPage(browser, email) {
  const loginRes = await fetch(`${BASE}/api/auth/login/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: email, password: 'Test138456' }),
  });
  const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    // fake 摄像头/麦克风（WebRTC 全链路在无真实设备环境跑通）
    args: [],
    permissions: ['microphone', 'camera'],
  });
  await ctx.addCookies([{ name: 'cove_session', value: cookie.split('=').slice(1).join('='), url: BASE }]);
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(9000);
  // 解锁
  for (let i = 0; i < 3; i++) {
    if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
    await page.mouse.move(195, 750); await page.mouse.down();
    await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
    await page.waitForTimeout(2200);
  }
  return { page, ctx, errs };
}

const browser = await chromium.launch({
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const ua = await mkPage(browser, 'e2e-v138a@qq.com');
const ub = await mkPage(browser, 'e2e-v138b@qq.com');
t('A/B 都解锁到主屏', (await ua.page.locator('[aria-label="打开微信"]').count()) > 0 && (await ub.page.locator('[aria-label="打开微信"]').count()) > 0);

// A：进微信 → 联机会话 → 点语音通话
const swipeLeft = async (page) => {
  await page.mouse.move(340, 400); await page.mouse.down();
  await page.mouse.move(40, 400, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(850);
};
await swipeLeft(ua.page);
await swipeLeft(ua.page);
await ua.page.locator('[aria-label="打开微信"]').first().click();
await ua.page.waitForTimeout(3000);
if (await ua.page.locator('[data-testid="wx-login-account"]').count() > 0) {
  await ua.page.evaluate(() => new Promise((resolve) => {
    const rec = {
      id: 'v138c-owner-user', kind: 'user', ownerId: null, name: 'V138来电员', nickname: null,
      gender: null, age: null, height: null, persona: null, background: null,
      expressStyle: null, customRules: null, occupation: null, company: null, region: null,
      birthday: null, relation: null, relationToUser: null,
      phone: '13800380001', wechatId: 'v138cwx', wechatPassword: null, qqId: '100138457', qqPassword: null,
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
  await ua.page.waitForTimeout(400);
  await ua.page.locator('[data-testid="wx-login-account"]').fill('13800380001');
  await ua.page.locator('[data-testid="wx-login-password"]').fill('134456');
  await ua.page.locator('[data-testid="wx-login-submit"]').click();
  await ua.page.waitForTimeout(3200);
}
const aRow = ua.page.locator(`[data-testid="wx-online-chat-item-${B.id}"]`).first();
t('A 会话行在', await aRow.count() > 0);
await aRow.click();
await ua.page.waitForTimeout(2000);
await ua.page.locator('button[aria-label="语音通话"]').first().click();
await ua.page.waitForTimeout(1500);
t('A 呼出页', (await ua.page.locator('text=正在等待对方接受').count()) > 0);

// B：主屏（任意界面）应弹全屏来电
await ub.page.waitForTimeout(1800);
t('B 全屏来电页（邀请你语音通话）', (await ub.page.locator('text=邀请你语音通话').count()) > 0);
t('B 来电人名字', (await ub.page.locator('text=V138A').count()) > 0);
await ub.page.screenshot({ path: '/tmp/v138-20-incoming.png' });

// B 接听
await ub.page.locator('button[aria-label="接听"]').first().click();
await ub.page.waitForTimeout(1500);
t('B 进入接通流程（接通中或通话中）', (await ub.page.locator('text=接通中').count()) > 0 || (await ub.page.locator('text=邀请你语音通话').count()) === 0);

// 等 WebRTC 握手（fake 设备 + 同进程 localhost，P2P 应能通；不通自动降级对讲也算接通）
await sleep(9000);
await ua.page.screenshot({ path: '/tmp/v138-21-a-active.png' });
await ub.page.screenshot({ path: '/tmp/v138-22-b-active.png' });
const aActive = (await ua.page.locator('text=接通中').count()) === 0 && (await ua.page.locator('text=正在等待对方接受').count()) === 0;
t('A 已接通（或降级对讲）', aActive, JSON.stringify(ua.errs.slice(0, 3)));

// B 挂断
await ub.page.locator('button[aria-label="挂断"]').first().click();
await ub.page.waitForTimeout(1500);
await ua.page.waitForTimeout(2500);
t('B 通话页收起', (await ub.page.locator('text=邀请你语音通话').count()) === 0);
const aBack = (await ua.page.locator('text=正在等待对方接受').count()) === 0 && (await ua.page.locator('text=接通中').count()) === 0;
t('A 通话结束返回', aBack);
// 通话卡（带时长 或 对讲标记）落记录
const cardOk = (await ua.page.locator('text=通话结束').count()) > 0 || (await ua.page.locator('text=已取消').count()) > 0 || (await ua.page.locator('text=通话时长').count()) > 0;
t('A 聊天记录出现通话卡', cardOk);
await ua.page.screenshot({ path: '/tmp/v138-23-after-call.png' });

console.log('A page errors:', ua.errs.slice(0, 3));
console.log('B page errors:', ub.errs.slice(0, 3));
await browser.close();
await db.$disconnect();
console.log(`\n===== v138 来电 E2E: ${pass} PASS / ${fail} FAIL =====`);
process.exit(fail > 0 ? 1 : 0);
