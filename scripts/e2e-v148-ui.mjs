// v148 UI 冒烟：联机列表秒开（快照水合）+ 联机群设置统一 WxGroupInfoPage + 群头部无多余电话图标
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
const browser = await chromium.launch();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name} ${extra}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function upsertUser(email, name, password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email } });
  if (existing) return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name } });
  return db.authUser.create({ data: { email, name, password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const A = await upsertUser('e2e-v148a@qq.com', 'V148A', 'Test148456');
const B = await upsertUser('e2e-v148b@qq.com', 'V148B', 'Test148456');
// 建一个联机群（若没有）
let groupId = '';
{
  const gs = (await (await fetch(`${BASE}/api/online/groups`, { headers: { cookie: '' } })).json().catch(() => ({})));
  void gs;
}

// A 登录拿 cookie
const loginRes = await fetch(`${BASE}/api/auth/login/password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: 'e2e-v148a@qq.com', password: 'Test148456' }) });
const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];

// A 建群（API）
{
  const res = await fetch(`${BASE}/api/online/groups`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ action: 'create', name: 'V148统一群', members: [{ kind: 'user', userId: B.id }] }) });
  const data = await res.json().catch(() => ({}));
  groupId = data?.group?.id ?? '';
  t('A 建联机群', res.ok && !!groupId, JSON.stringify(data).slice(0, 120));
  await fetch(`${BASE}/api/online/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ action: 'send', convType: 'group', groupId, kind: 'text', content: 'v148群消息' }) });
}

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);
// 解锁
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 750); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2200);
}
// 打开微信
for (let i = 0; i < 2; i++) {
  if ((await page.locator('text=通讯录').count()) > 0) break;
  await page.mouse.move(340, 400); await page.mouse.down();
  await page.mouse.move(40, 400, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(850);
  await page.locator('[aria-label="打开微信"]').first().evaluate((el) => el.click()).catch(() => undefined);
  await page.waitForTimeout(2600);
}
// 微信账号登录（首启无微信账号：注入机主联系人 + 手机号登录）
if (await page.locator('[data-testid="wx-login-account"]').count() > 0) {
  await page.evaluate(() => new Promise((resolve) => {
    const rec = {
      id: 'v148-owner-user', kind: 'user', ownerId: null, name: 'V148测试员', nickname: null,
      gender: null, age: null, height: null, persona: null, background: null,
      expressStyle: null, customRules: null, occupation: null, company: null, region: null,
      birthday: null, relation: null, relationToUser: null,
      phone: '13800380148', wechatId: 'v148wx', wechatPassword: null, qqId: '100148456', qqPassword: null,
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
  await page.locator('[data-testid="wx-login-account"]').fill('13800380148');
  await page.locator('[data-testid="wx-login-password"]').fill('148456');
  await page.locator('[data-testid="wx-login-submit"]').click();
  await page.waitForTimeout(3200);
}
t('微信已打开', (await page.locator('text=通讯录').count()) > 0);

// 快照水合：等联机会话行出现（首次访问需网络 sync；记录时间）
const t0 = Date.now();
let onlineRow = false;
for (let i = 0; i < 25; i++) {
  onlineRow = (await page.locator('text=V148统一群').count()) > 0 || (await page.locator('[data-testid^="wx-online-session-"]').count()) > 0;
  if (onlineRow) break;
  await page.waitForTimeout(500);
}
t('联机会话行出现（首次 sync）', onlineRow, `等待 ${(Date.now() - t0) / 1000}s`);

// 快照已落盘（下次打开秒开的依据）
t('联机快照已写入 localStorage', await page.evaluate(() => Boolean(localStorage.getItem('online-snapshot-v1'))));

// 进联机群聊
const grp = page.locator('text=V148统一群').first();
if (await grp.count()) { await grp.click(); } else { await page.locator('[data-testid^="wx-online-session-"]').first().click().catch(() => undefined); }
await page.waitForTimeout(2500);
const inGroupChat = (await page.locator('[data-testid="wx-groupchat-info"]').count()) > 0;
t('进入联机群聊（WxGroupChatPage）', inGroupChat);
const phoneIcon = (await page.locator('[data-testid="wx-online-group-call"]').count()) > 0;
t('群头部无多余电话图标', !phoneIcon);

// 打开群设置（聊天信息）
await page.locator('[data-testid="wx-groupchat-info"]').first().click().catch(() => undefined);
await page.waitForTimeout(1800);
const isWxInfo = (await page.locator('text=聊天信息').count()) > 0;
t('群设置页是 WxGroupInfoPage（聊天信息 标题）', isWxInfo);
t('群设置含「置顶聊天」开关（AI 群同款功能）', (await page.locator('text=置顶聊天').count()) > 0);
t('群设置含「邀请成员」入口（成员格点）', (await page.locator('[aria-label="邀请成员"]').count()) > 0);
t('群设置含「退出群聊」', (await page.locator('text=退出群聊').count()) > 0);
await page.screenshot({ path: 'e2e-v148-groupinfo.png' });

// 页面错误检查
t('无页面运行时错误', errors.length === 0, errors.slice(0, 3).join(' | ').slice(0, 300));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
await browser.close();
await db.$disconnect();
process.exit(fail > 0 ? 1 : 0);
