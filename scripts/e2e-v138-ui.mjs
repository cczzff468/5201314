// v138 UI E2E：登录 A → 微信进联机聊天页 → 通话按钮/呼出页/挂断通话卡 /
// 长按菜单（收藏/转文字）/ 位置发送与卡片 / 联机中心新四入口 / 搜索页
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
// 好友关系（API e2e 已建过，兜底补建）
{
  const [uA, uB] = [A.id, B.id].sort();
  if (!(await db.friendship.findUnique({ where: { userA_userB: { userA: uA, userB: uB } } }))) {
    await db.friendship.create({ data: { userA: uA, userB: uB } });
  }
  // 顺手发一条文本消息（长按菜单测试用）
  const key = `d:${uA}:${uB}`;
  await db.onlineMessage.create({
    data: { convType: 'direct', convKey: key, senderId: B.id, senderKind: 'user', senderName: 'V138B', senderAvatar: '', kind: 'text', content: 'UI测试消息：今天一起去公园散步吧' },
  });
}

// API 登录拿 cookie
const loginRes = await fetch(`${BASE}/api/auth/login/password`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ account: 'e2e-v138a@qq.com', password: 'Test138456' }),
});
const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
t('A API 登录', loginRes.ok && cookie.startsWith('cove_session'));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE }]);
const page = await ctx.newPage();
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);

// 解锁（上滑）
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 750); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2200);
}
await page.screenshot({ path: '/tmp/v138-01-home.png' });

// ---- 打开微信（微信/QQ 在主屏第 3 页：先翻两页） ----
const swipeLeft = async () => {
  await page.mouse.move(340, 400);
  await page.mouse.down();
  await page.mouse.move(40, 400, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(850);
};
await swipeLeft();
await swipeLeft();
await page.locator('[aria-label="打开微信"]').first().click().catch(() => undefined);
// 没翻到就右滑回第一页找（兜底）
if ((await page.locator('[data-testid="wx-login-account"]').count()) === 0 && (await page.locator('text=通讯录').count()) === 0) {
  const swipeRight = async () => {
    await page.mouse.move(40, 400);
    await page.mouse.down();
    await page.mouse.move(340, 400, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(700);
  };
  for (let i = 0; i < 3; i++) await swipeRight();
  await page.locator('[aria-label="打开微信"]').first().click().catch(() => undefined);
}
await page.waitForTimeout(2800);
if (await page.locator('[data-testid="wx-login-account"]').count() > 0) {
  await page.evaluate(() => new Promise((resolve) => {
    const rec = {
      id: 'v138-owner-user', kind: 'user', ownerId: null, name: 'V138测试员', nickname: null,
      gender: null, age: null, height: null, persona: null, background: null,
      expressStyle: null, customRules: null, occupation: null, company: null, region: null,
      birthday: null, relation: null, relationToUser: null,
      phone: '13800380000', wechatId: 'v138wx', wechatPassword: null, qqId: '100138456', qqPassword: null,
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
  await page.locator('[data-testid="wx-login-account"]').fill('13800380000');
  await page.locator('[data-testid="wx-login-password"]').fill('134456');
  await page.locator('[data-testid="wx-login-submit"]').click();
  await page.waitForTimeout(3200);
}
t('微信主界面', (await page.locator('text=通讯录').count()) > 0);
await page.screenshot({ path: '/tmp/v138-02-wx.png' });

// ---- 点开与 V138B 的联机会话 ----
const bRow = page.locator(`[data-testid="wx-online-chat-item-${B.id}"]`).first();
t('会话列表出现 V138B（真人）行', await bRow.count() > 0);
await bRow.click();
await page.waitForTimeout(2200);
await page.screenshot({ path: '/tmp/v138-03-online-chat.png' });
t('联机聊天页打开（输入框在）', (await page.locator('textarea[placeholder="说点什么…"], textarea').count()) > 0);

// ---- 顶栏通话/装饰按钮 ----
t('语音通话按钮', (await page.locator('button[aria-label="语音通话"]').count()) > 0);
t('视频通话按钮', (await page.locator('button[aria-label="视频通话"]').count()) > 0);
t('聊天背景按钮', (await page.locator('button[aria-label="聊天背景"]').count()) > 0);

// ---- 加号面板：位置入口 ----
await page.locator('button[aria-label="更多"]').first().click();
await page.waitForTimeout(600);
t('加号面板含「位置」', (await page.locator('text=位置').count()) > 0);
await page.screenshot({ path: '/tmp/v138-04-plus.png' });

// ---- 发位置：北京·天安门 ----
// PlusItem 是 button：精确定位含「位置」文本的按钮
await page.locator('button:has(span:text-is("位置"))').first().click();
await page.waitForTimeout(1200);
await page.screenshot({ path: '/tmp/v138-04b-locsheet.png' });
const locSheetOk = (await page.locator('text=共享实时位置').count()) > 0 || (await page.locator('button:has-text("发送位置")').count()) > 0;
t('位置选择器打开（搜索框+实时开关）', locSheetOk);
await page.locator('button:text-is("北京·天安门")').first().click();
await page.waitForTimeout(500);
await page.locator('button:has-text("发送位置")').click();
await page.waitForTimeout(1500);
t('位置卡出现在聊天记录', (await page.locator('text=北京·天安门').count()) > 0);
await page.screenshot({ path: '/tmp/v138-05-location-card.png' });

// ---- 长按文本消息 → 菜单（引用/收藏/转文字入口结构验证） ----
const textBubble = page.locator('text=UI测试消息').last();
await textBubble.waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined);
const bb = await textBubble.boundingBox();
if (bb) {
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(750);
  await page.mouse.up();
  await page.waitForTimeout(600);
  const hasQuote = (await page.locator('text=引用').count()) > 0;
  const hasFav = (await page.locator('text=收藏').count()) > 0;
  t('长按菜单出现（引用+收藏）', hasQuote && hasFav);
  await page.screenshot({ path: '/tmp/v138-06-longpress.png' });
  // 收藏
  await page.locator('text=收藏').first().click().catch(() => undefined);
  await page.waitForTimeout(900);
  t('收藏成功提示', (await page.locator('text=已收藏').count()) > 0);
} else {
  t('长按菜单出现（引用+收藏）', false, '找不到文本气泡');
}

// ---- 语音通话：呼出页 → 挂断 → 通话卡 ----
await page.locator('button[aria-label="语音通话"]').first().click();
await page.waitForTimeout(2200);
t('呼出全屏页（正在等待对方接受）', (await page.locator('text=正在等待对方接受').count()) > 0);
await page.screenshot({ path: '/tmp/v138-07-calling.png' });
await page.locator('button[aria-label="挂断"]').first().click();
await page.waitForTimeout(1800);
t('挂断后回到聊天页', (await page.locator('button[aria-label="语音通话"]').count()) > 0);
await page.waitForTimeout(1200);
t('通话卡（已取消）出现在记录', (await page.locator('text=语音通话').count()) > 0 && (await page.locator('text=已取消').count()) > 0);
await page.screenshot({ path: '/tmp/v138-08-callcard.png' });

// ---- 通话卡点按重拨（再呼再挂） ----
await page.locator('text=语音通话').first().click();
await page.waitForTimeout(2000);
const recalling = (await page.locator('text=正在等待对方接受').count()) > 0;
t('点通话卡重拨', recalling);
if (recalling) {
  await page.locator('button[aria-label="挂断"]').first().click();
  await page.waitForTimeout(1500);
}

// ---- 返回 → 联机中心：新四入口 ----
const backBtn = page.locator('button[aria-label="返回"]').first();
await backBtn.click();
await page.waitForTimeout(900);
await page.locator('text=通讯录').first().click();
await page.waitForTimeout(800);
await page.locator('[data-testid="wx-online-center-entry"]').first().click();
await page.waitForTimeout(1400);
t('联机中心含「联机通话」', (await page.locator('text=联机通话').count()) > 0);
t('联机中心含「我的收藏」', (await page.locator('text=我的收藏').count()) > 0);
t('联机中心含「搜索」', (await page.locator('text=搜索').count()) > 0);
t('联机中心含「黑名单」', (await page.locator('text=黑名单').count()) > 0);
await page.screenshot({ path: '/tmp/v138-09-center.png' });

// ---- 通话记录页 ----
await page.locator('button:has(span:text-is("联机通话"))').first().click();
await page.waitForTimeout(1200);
const callRows = await page.locator('text=V138B').count();
t('通话记录页打开（含 V138B 记录）', callRows > 0);
await page.screenshot({ path: '/tmp/v138-10-calls.png' });
await page.locator('button[aria-label="返回"]').first().click();
await page.waitForTimeout(700);

// ---- 我的收藏 ----
await page.locator('button:has(span:text-is("我的收藏"))').first().click();
await page.waitForTimeout(1000);
t('收藏页含刚才收藏的消息', (await page.locator('text=UI测试消息').count()) > 0);
await page.screenshot({ path: '/tmp/v138-11-favorites.png' });
await page.locator('button[aria-label="返回"]').first().click();
await page.waitForTimeout(700);

// ---- 搜索页 ----
await page.locator('button:has(span:text-is("搜索"))').first().click();
await page.waitForTimeout(800);
await page.locator('input[placeholder="搜索联系人 / 群聊 / 聊天记录"]').fill('公园');
await page.waitForTimeout(1400);
t('搜索命中聊天记录', (await page.locator('text=UI测试消息').count()) > 0 || (await page.locator('text=公园').count()) > 0);
await page.screenshot({ path: '/tmp/v138-12-search.png' });
await page.locator('button[aria-label="返回"]').first().click();
await page.waitForTimeout(600);

// ---- 黑名单页 ----
await page.locator('button:has(span:text-is("黑名单"))').first().click();
await page.waitForTimeout(900);
t('黑名单页打开（说明文案）', (await page.locator('text=黑名单是空的').count()) > 0);
await page.screenshot({ path: '/tmp/v138-13-blacklist.png' });

await browser.close();
await db.$disconnect();
console.log(`\n===== v138 UI E2E: ${pass} PASS / ${fail} FAIL =====`);
process.exit(fail > 0 ? 1 : 0);
