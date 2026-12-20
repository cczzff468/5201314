// v4.9.105 目检截图：反向查机·实时点评 + 钱包/收藏深链 + 聊天记录落库
// 用法：node scripts/shot-v49105.mjs   → download/v49105-*.png
//  1 请求弹窗 / 2 操控中：岛+点评气泡+微信钱包页 / 3 岛大窗 / 4 操控完：微信收藏页 / 5 聊天界面显示点评
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `shot-v49105-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Bb5';
const CID = 'e2e-v49105-char';
const FRIEND = 'e2e-v49105-friend';
const MOCK_PORT = 49108;
const db = new PrismaClient();

const DECISION = {
  action: 'ask',
  line: '宝宝，让我看看你手机嘛，就一眼，我保证不乱翻',
  motive: '好奇加一点点不放心',
  steps: [
    { kind: 'browse', app: 'wechat', doing: '翻看你的微信', comment: '我可不是乱翻的哈，就看看' },
    { kind: 'wx-open', cid: FRIEND, doing: '翻看你和小美的聊天', comment: '你和小美聊得挺勤嘛？' },
    { kind: 'browse-wallet', doing: '翻你的微信钱包', comment: '零钱还有点余粮，不错嘛' },
    { kind: 'browse', app: 'photos', doing: '翻看你的相册', comment: '相册里就三张风景照？' },
    { kind: 'browse-favorites', doing: '翻你的微信收藏', comment: '收藏的全是游戏攻略，哼' },
    { kind: 'note', title: '恶魔到此一游', text: '你的手机被我翻过啦', doing: '在备忘录留一条', comment: '给你留了个纪念' },
  ],
};
const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 350));
    let isDecision = false;
    try { isDecision = String(JSON.parse(buf).messages?.[0]?.content ?? '').includes('请求远程查看对象的手机'); } catch { }
    const content = isDecision ? JSON.stringify(DECISION) : '看完啦';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'cmpl', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
  });
});

async function upsertUser() {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const AVATAR_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const mkContact = (id, name, extra = {}) => ({
  id, kind: 'char', ownerId: null, name, nickname: null, gender: '女', age: '23',
  persona: '爱吃醋的女朋友，占有欲强', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: extra.relation ?? '女友', relationToUser: extra.relation ?? '女友', phone: '13800004914',
  wechatId: 'v491rp', wechatPassword: null, qqId: null, qqPassword: null, avatar: extra.avatar ?? null,
  isFriend: true, friendWx: true, friendQq: false, friendSms: false, createdAt: new Date().toISOString(),
  ...(extra.remarks ? { remarks: extra.remarks } : {}),
});
const ownerContact = { id: 'e2e-v49105-owner', kind: 'user', ownerId: null, name: '凡凡', nickname: null, gender: '男', age: '25', persona: null, background: null, occupation: '程序员', company: null, region: '杭州', birthday: null, relation: null, relationToUser: null, phone: '13700004914', wechatId: 'fanfan', wechatPassword: null, qqId: null, qqPassword: null, avatar: AVATAR_PNG, isFriend: false, friendWx: false, friendQq: false, friendSms: false, createdAt: new Date().toISOString() };

async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}
const waitUntil = async (fn, { timeout = 20_000, step = 400 } = {}) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > timeout) return null;
    await new Promise((r) => setTimeout(r, step));
  }
};

await upsertUser();
await new Promise((r) => mockServer.listen(MOCK_PORT, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
try {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 5; i++) {
    try { if (await page.evaluate(async ([a, p]) => (await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: a, password: p }) })).ok, [EMAIL, PWD])) break; } catch { }
    await page.waitForTimeout(2500);
  }
  await page.waitForTimeout(2500);
  // 种子
  await page.evaluate(async ([c1, c2, owner, friendId, port]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c1); await put('contacts', c2); await put('contacts', owner);
    const now = Date.now();
    await put('kv', { key: `wx-chat-msgs:${friendId}`, value: [{ role: 'peer', content: '周末去看展吗', time: now - 7200_000 }, { role: 'me', content: '再看吧，最近有点忙', time: now - 6400_000 }] });
    await put('kv', { key: 'wx-chat-msgs:' + c1.id, value: [{ role: 'me', content: '嗯嗯，先这样', time: now - 3000_000 }] });
    /* 种微信登录态（owner 是 kind=user 联系人）——不然停在登录墙，钱包/收藏页不渲染 */
    window.localStorage.setItem('wx-session-user-id', owner.id);
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar: null } });
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 2048 } });
    await new Promise((res) => { tx.oncomplete = () => res(); });
  }, [mkContact(CID, '阿萌', { avatar: AVATAR_PNG }), mkContact(FRIEND, '小美', { relation: '大学同学', remarks: { wx: '小美同学' } }), ownerContact, FRIEND, MOCK_PORT]);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await page.waitForTimeout(1300); if ((await lock.count()) === 0) break; }
    await swipeUp(page);
    await page.waitForTimeout(900);
  }
  for (let i = 0; i < 20; i++) {
    if (await page.evaluate(() => typeof window.__reversePeekTick === 'function').catch(() => false)) break;
    await page.waitForTimeout(1000);
  }
  // 隐藏桌宠贴纸等全局浮层（目检脚本惯例）
  await page.addStyleTag({ content: '[data-pet-layer],.pet-sticker,.chibi-layer{display:none!important}' });

  // shot 1：请求弹窗
  await page.evaluate(() => window.__reversePeekTick());
  await page.waitForTimeout(1300);
  await page.screenshot({ path: 'download/v49105-1-request.png' });
  console.log('shot 1: 请求弹窗');

  await page.locator('[data-testid="rp-request-accept"]').click();

  // shot 2：操控中——岛 + 点评气泡 + 微信钱包页（等第 3 步 browse-wallet 的点评「零钱」出现）
  const walletBubble = await waitUntil(() => page
    .locator('[data-testid="rp-comment"]')
    .allInnerTexts()
    .then((ts) => (ts.some((x) => x.includes('零钱')) ? ts.join('|') : null)), { timeout: 45_000, step: 300 });
  console.log('wallet bubble:', walletBubble);
  await page.screenshot({ path: 'download/v49105-2-comment-wallet.png' });
  console.log('shot 2: 岛+实时点评气泡+微信钱包页');

  // shot 3：岛大窗（夺回入口）
  await page.locator('[data-testid="remote-island"]').click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'download/v49105-3-island-big.png' });
  console.log('shot 3: 岛大窗');
  await page.mouse.click(200, 820); // 收大窗（操控不断）

  // 等操控走完（岛消失）——最后一步 note 不切 App，屏上应停在微信收藏页
  const done = await waitUntil(() => page.locator('[data-testid="remote-island"]').count().then((n) => n === 0), { timeout: 90_000, step: 800 });
  console.log('control done:', !!done);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'download/v49105-4-favorites-page.png' });
  console.log('shot 4: 操控完——微信收藏页');

  // shot 5：聊天界面显示点评（收藏页返回 → 微信主页 → 点开和阿萌的聊天）
  try {
    await page.locator('[data-testid="wx-fav-back"]').first().click();
    await page.waitForTimeout(1000);
    /* 「阿萌」要在微信 App 窗口内找——全局 first() 会命中被 App 窗口盖住的背景层元素 */
    const wxWin = page.getByRole('dialog', { name: '微信' });
    const chatRow = wxWin.locator('text=阿萌').first();
    await chatRow.click({ timeout: 8000 });
    await page.waitForTimeout(1600);
    await page.screenshot({ path: 'download/v49105-5-chat-comments.png' });
    console.log('shot 5: 聊天界面显示实时点评');
  } catch (e) {
    console.error('shot 5 failed:', e?.message);
  }
} catch (e) {
  console.error('shot failed:', e?.message);
} finally {
  await browser.close();
  mockServer.close();
  await db.authUser.deleteMany({ where: { email: EMAIL } }).catch(() => {});
  await db.$disconnect().catch(() => {});
}
console.log('done');
