// v150 UI 冒烟：朋友圈备注统一显示——AI 联系人（name 谢序安 / nickname 恶魔 / remark 安安）
// 落库一条旧帖（authorName=恶魔 旧名快照），朋友圈渲染应实时跟随当前备注名「安安」而非钉死「恶魔」。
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

const EMAIL = 'e2e-v150a@qq.com';
await upsertUser(EMAIL, 'V150A', 'Test150456');

// 登录拿 cookie
const loginRes = await fetch(`${BASE}/api/auth/login/password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: EMAIL, password: 'Test150456' }) });
const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
t('测试号登录', loginRes.ok);

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);

// 解锁（上滑）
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

// 首启微信登录：注入机主联系人 + AI 联系人（谢序安/恶魔/remark 安安）
if (await page.locator('[data-testid="wx-login-account"]').count() > 0) {
  await page.evaluate(() => new Promise((resolve) => {
    const owner = {
      id: 'v150-owner-user', kind: 'user', ownerId: null, name: 'V150测试员', nickname: null,
      gender: null, age: null, height: null, persona: null, background: null,
      expressStyle: null, customRules: null, occupation: null, company: null, region: null,
      birthday: null, relation: null, relationToUser: null,
      phone: '13800380150', wechatId: 'v150wx', wechatPassword: null, qqId: '100150456', qqPassword: null,
      avatar: null, avatars: null, isFriend: true, friendWx: true, friendQq: true, friendSms: true,
      realName: null, remark: null, remarks: null, voiceId: null, altOf: null, createdAt: new Date().toISOString(),
    };
    const char = {
      id: 'v150-char', kind: 'char', ownerId: 'v150-owner-user', name: '谢序安', nickname: '恶魔',
      gender: '男', age: '25', height: null, weight: null, persona: '温柔可靠', background: null,
      expressStyle: null, customRules: null, occupation: null, company: null, region: null,
      birthday: null, relation: '挚友', relationToUser: null,
      phone: null, wechatId: null, wechatPassword: null, qqId: null, qqPassword: null,
      avatar: null, avatars: null, isFriend: true, friendWx: true, friendQq: true, friendSms: true,
      realName: null, remark: '安安', remarks: null, voiceId: null, altOf: null, createdAt: new Date().toISOString(),
    };
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const idb = req.result;
      const tx = idb.transaction('contacts', 'readwrite');
      tx.objectStore('contacts').put(owner);
      tx.objectStore('contacts').put(char);
      tx.oncomplete = () => { idb.close(); resolve(true); };
      tx.onerror = () => resolve(false);
    };
    req.onerror = () => resolve(false);
  }));
  await page.waitForTimeout(400);
  await page.locator('[data-testid="wx-login-account"]').fill('13800380150');
  await page.locator('[data-testid="wx-login-password"]').fill('150456');
  await page.locator('[data-testid="wx-login-submit"]').click();
  await page.waitForTimeout(3200);
}
t('微信已打开', (await page.locator('text=通讯录').count()) > 0);
// 等在途重载/路由安定（登录后可能触发整页刷新，注入前先等3s）
await page.waitForTimeout(3500);

// 注入一条旧名快照动态（authorName=恶魔 模拟历史落库数据）到 kv 的 wx-moments（按实际账号作用域键）
// 放在页面安定后（重载前）执行；导航破坏上下文时重试
let injectInfo = { ok: false, key: 'not-run' };
for (let i = 0; i < 3 && !injectInfo.ok; i++) {
  try {
    injectInfo = await page.evaluate(() => new Promise((resolve) => {
      try {
        const req = indexedDB.open('ios-phone-db');
        req.onsuccess = () => {
          const idb = req.result;
          const tx = idb.transaction('kv', 'readonly');
          const reqKeys = tx.objectStore('kv').getAllKeys();
          reqKeys.onsuccess = () => {
            const keys = reqKeys.result || [];
            const target = keys.find((k) => typeof k === 'string' && k.startsWith('wx-moments')) || 'wx-moments';
            const post = {
              id: 'v150-post', authorName: '恶魔', avatar: null, author: 'char', peerId: 'v150-char',
              text: 'v150 备注跟随测试动态：改了备注以后朋友圈要跟着换名字', time: Date.now() - 3600_000,
              images: [], likes: [], comments: [],
            };
            const tx2 = idb.transaction('kv', 'readwrite');
            // kv store 是 in-line key（keyPath 'key'）——不能传第二个 key 参数
            tx2.objectStore('kv').put({ key: target, value: [post] });
            tx2.oncomplete = () => { idb.close(); resolve({ ok: true, key: target }); };
            tx2.onerror = () => resolve({ ok: false, key: target });
          };
          reqKeys.onerror = () => resolve({ ok: false, key: 'wx-moments' });
        };
        req.onerror = () => resolve({ ok: false, key: 'wx-moments' });
      } catch (e) {
        resolve({ ok: false, key: 'error:' + String(e) });
      }
    }));
  } catch {
    await page.waitForTimeout(2500);
  }
}
t('旧名快照动态已注入 kv（键=' + injectInfo.key + '）', injectInfo.ok === true);
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 750); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2200);
}
await page.locator('[aria-label="打开微信"]').first().evaluate((el) => el.click()).catch(() => undefined);
await page.waitForTimeout(2600);
t('重载后微信已打开', (await page.locator('text=通讯录').count()) > 0);

// 进发现页 → 朋友圈
await page.locator('text=发现').first().click().catch(() => undefined);
await page.waitForTimeout(1200);
const momentsEntry = page.locator('text=朋友圈').first();
await momentsEntry.click().catch(() => undefined);
await page.waitForTimeout(2200);
await page.screenshot({ path: 'e2e-v150-moments.png' });

// 核心断言：朋友圈里该动态作者显示当前备注名「安安」，不再是旧昵称「恶魔」
const showsRemark = (await page.locator('text=安安').count()) > 0;
t('朋友圈动态作者显示当前备注名（安安）', showsRemark);
const showsOldNick = (await page.locator('text=恶魔').count()) > 0;
t('旧昵称（恶魔）不再出现在朋友圈', !showsOldNick);
t('动态正文可见', (await page.locator('text=v150 备注跟随测试动态').count()) > 0);

// 页面错误检查
t('无页面运行时错误', errors.length === 0, errors.slice(0, 3).join(' | ').slice(0, 300));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
await browser.close();
// 清理测试号（服务器侧；浏览器 IDB 数据随 context 丢弃）
const u = await db.authUser.findUnique({ where: { email: EMAIL } });
if (u) {
  await db.onlineProfile.deleteMany({ where: { userId: u.id } });
  await db.authUser.delete({ where: { id: u.id } }).catch(() => undefined);
}
await db.$disconnect();
process.exit(fail > 0 ? 1 : 0);
