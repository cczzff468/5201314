// v134 联机并入微信/QQ · 登录美化 · 主屏图标退役 视觉验证脚本（第2版）
// 流程：登录页截图 → 建号 → 解锁 → 主屏断言 → IndexedDB 注入机主 USER 档案 →
//       微信模拟登录 → 通讯录›联机朋友 → 联机中心 → QQ 模拟登录 → 联系人›联机朋友
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';
import { scryptSync, randomBytes } from 'node:crypto';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name}`); } };

// ---------- ① 登录页 ----------
await page.goto(`${BASE}/`, { waitUntil: 'load', timeout: 90000 }).catch(() => undefined);
await page.waitForSelector('text=Cove', { timeout: 30000 }).catch(() => undefined);
await page.waitForTimeout(1600);
await page.screenshot({ path: '/tmp/v134-login-light.png' });
t('登录页渲染（Cove 标题）', await page.locator('text=Cove').count() > 0);
await page.locator('text=注册').first().click().catch(() => undefined);
await page.waitForTimeout(700);
await page.screenshot({ path: '/tmp/v134-register.png' });
t('注册表单含「名字」字段（账号与名字分开）', await page.locator('input[placeholder*="名字"]').count() > 0);

// ---------- ② 建号登录 + 解锁 ----------
const EMAIL = 'e2e-v134@qq.com';
const PW = 'Test134456';
{
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PW, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) await db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
  else await db.authUser.create({ data: { email: EMAIL, name: 'V134测试员', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}
const loginRes = await fetch(`${BASE}/api/auth/login/password`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ account: EMAIL, password: PW }),
});
t('测试账号登录成功', loginRes.ok);
await ctx.addCookies([{ name: 'cove_session', value: (loginRes.headers.get('set-cookie') || '').split('=')[1].split(';')[0], url: BASE }]);
await page.goto(`${BASE}/`, { waitUntil: 'load', timeout: 90000 }).catch(() => undefined);
await page.waitForSelector('text=向上轻扫以解锁', { timeout: 30000 }).catch(() => undefined);
await page.waitForTimeout(1200);
const swipeUp = async () => {
  await page.mouse.move(195, 700);
  await page.mouse.down();
  await page.mouse.move(195, 160, { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(2400);
};
await swipeUp();
await swipeUp();
await page.waitForTimeout(2200);
await page.screenshot({ path: '/tmp/v134-home.png' });
t('主屏不再有「联机」独立 App 图标', (await page.locator('text=联机').count()) === 0);
t('微信图标在主屏', await page.locator('text=微信').count() > 0);
t('QQ 图标在主屏', await page.locator('text=QQ').count() > 0);

// ---------- ③ 注入机主 USER 档案（IndexedDB） ----------
await page.evaluate(() => new Promise((resolve) => {
  const rec = {
    id: 'v134-owner-user', kind: 'user', ownerId: null, name: 'V134测试员', nickname: null,
    gender: null, age: null, height: null, weight: null, persona: null, background: null,
    expressStyle: null, customRules: null, occupation: null, company: null, region: null,
    birthday: null, relation: null, relationToUser: null,
    phone: '13800138000', wechatId: 'v134wx', wechatPassword: null, qqId: '100134456', qqPassword: null,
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
await page.waitForTimeout(600);

// ---------- ④ 微信：模拟登录 → 通讯录 › 联机朋友 ----------
// 微信/QQ 在第 3 页：先翻两页（右→左滑动）再点图标
const swipeLeft = async () => {
  await page.mouse.move(370, 400);
  await page.mouse.down();
  await page.mouse.move(30, 400, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(900);
};
await swipeLeft();
await swipeLeft();
await page.locator('[aria-label="打开微信"]').first().click().catch(() => undefined);
await page.waitForTimeout(2800);
if (await page.locator('[data-testid="wx-login-account"]').count() > 0) {
  // 默认手机号模式：用注入档案的手机号 + 首次激活密码
  await page.locator('[data-testid="wx-login-account"]').fill('13800138000');
  await page.locator('[data-testid="wx-login-password"]').fill('134456');
  await page.locator('[data-testid="wx-login-submit"]').click();
  await page.waitForTimeout(3200);
}
await page.screenshot({ path: '/tmp/v134-wx-main.png' });
t('微信进入主界面（通讯录 tab 可见）', await page.locator('text=通讯录').count() > 0);
await page.locator('text=通讯录').first().click().catch(() => undefined);
await page.waitForTimeout(900);
await page.screenshot({ path: '/tmp/v134-wx-contacts.png' });
t('微信通讯录含「联机朋友」入口', await page.locator('[data-testid="wx-online-center-entry"]').count() > 0);
await page.locator('[data-testid="wx-online-center-entry"]').click().catch(() => undefined);
await page.waitForTimeout(1400);
await page.screenshot({ path: '/tmp/v134-wx-online-center.png' });
t('联机中心打开（添加朋友/新的朋友/创建联机群入口）',
  (await page.locator('text=添加朋友').count()) > 0 && (await page.locator('text=新的朋友').count()) > 0 && (await page.locator('text=创建联机群').count()) > 0);
t('联机中心好友空态文案', (await page.locator('text=还没有联机好友').count()) > 0);

// ---------- ⑤ QQ：模拟登录 → 联系人 › 联机朋友 ----------
// 退出微信回主屏：底部上滑（home 手势）x2（先出联机中心/微信，再保险）
const homeSwipe = async () => {
  await page.mouse.move(195, 838);
  await page.mouse.down();
  await page.mouse.move(195, 250, { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(1100);
};
await homeSwipe();
await homeSwipe();
await page.waitForTimeout(600);
// 回主屏后页码停在退出前的位置：先右滑回第 1 页，再翻两页到第 3 页找 QQ
const swipeRight = async () => {
  await page.mouse.move(30, 400);
  await page.mouse.down();
  await page.mouse.move(370, 400, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(700);
};
for (let i = 0; i < 5; i++) await swipeRight();
await swipeLeft();
await swipeLeft();
await page.locator('[aria-label="打开QQ"]').first().click().catch(() => undefined);
await page.waitForTimeout(2800);
if (await page.locator('[data-testid="qq-login-account"]').count() > 0) {
  await page.locator('[data-testid="qq-login-account"]').fill('100134456');
  await page.locator('[data-testid="qq-login-password"]').fill('134456');
  const agree = page.locator('[data-testid="qq-login-agree"]');
  if (await agree.count() > 0) {
    const pressed = await agree.getAttribute('aria-pressed').catch(() => 'true');
    if (pressed !== 'true') await agree.click();
  }
  await page.locator('[data-testid="qq-login-submit"]').click();
  await page.waitForTimeout(3000);
}
await page.screenshot({ path: '/tmp/v134-qq-main.png' });
t('QQ 进入主界面（联系人 tab 可见）', (await page.locator('[data-testid="qq-tab-联系人"]').count()) > 0);
await page.locator('[data-testid="qq-tab-联系人"]').click().catch(() => undefined);
await page.waitForSelector('[data-testid="qq-online-center-entry"]', { timeout: 6000 }).catch(() => undefined);
await page.waitForTimeout(400);
await page.screenshot({ path: '/tmp/v134-qq-contacts.png' });
t('QQ 联系人含「联机朋友」入口', await page.locator('[data-testid="qq-online-center-entry"]').count() > 0);
await page.locator('[data-testid="qq-online-center-entry"]').click().catch(() => undefined);
await page.waitForTimeout(1400);
await page.screenshot({ path: '/tmp/v134-qq-online-center.png' });
t('QQ 联机中心打开', (await page.locator('text=添加朋友').count()) > 0);

// ---------- ⑥ 汇总 ----------
console.log(`\n== v134 视觉验证：${pass} 通过 / ${fail} 失败 ==`);
if (errors.length) console.log('页面错误：', errors.slice(0, 4));
await browser.close();
await db.$disconnect();
process.exit(fail > 0 ? 1 : 0);
