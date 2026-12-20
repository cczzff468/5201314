// v4.9.104 目检截图：反向查手机三态（请求弹窗 / 灵动岛小窗 / 灵动岛大窗）
// 用法：node scripts/shot-v49104.mjs   → download/v49104-*.png
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `shot-v49104-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Bb4';
const CID = 'e2e-v49104-char';
const FRIEND = 'e2e-v49104-friend';
const MOCK_PORT = 49105;
const db = new PrismaClient();

const DECISION = {
  action: 'ask',
  line: '宝宝，让我看看你手机嘛，就一眼，我保证不乱翻',
  motive: '好奇加一点点不放心',
  steps: [
    { kind: 'browse', app: 'wechat', doing: '翻看你的微信' },
    { kind: 'wx-open', cid: FRIEND, doing: '翻看你和小美的聊天' },
    { kind: 'browse', app: 'photos', doing: '翻看你的相册' },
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
const ownerContact = { id: 'e2e-v49104-owner', kind: 'user', ownerId: null, name: '凡凡', nickname: null, gender: '男', age: '25', persona: null, background: null, occupation: '程序员', company: null, region: '杭州', birthday: null, relation: null, relationToUser: null, phone: '13700004914', wechatId: 'fanfan', wechatPassword: null, qqId: null, qqPassword: null, avatar: AVATAR_PNG, isFriend: false, friendWx: false, friendQq: false, friendSms: false, createdAt: new Date().toISOString() };

async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}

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
    await put('kv', { key: `wx-chat-msgs:${friendId}`, value: [{ role: 'peer', content: '周末去看展吗', time: now - 7200_000 }, { role: 'me', content: '再看吧', time: now - 6400_000 }] });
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
  await page.evaluate(() => window.__reversePeekTick());
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'download/v49104-1-request.png' });
  console.log('shot 1: 请求弹窗');
  await page.locator('[data-testid="rp-request-accept"]').click();
  await page.waitForTimeout(2600);
  await page.screenshot({ path: 'download/v49104-2-island-pill.png' });
  console.log('shot 2: 操控中灵动岛小窗');
  await page.locator('[data-testid="remote-island"]').click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'download/v49104-3-island-big.png' });
  console.log('shot 3: 灵动岛大窗（夺回手机）');
  // 夺回后截图（手机归还后的主屏）
  await page.locator('[data-testid="remote-island-takeback"]').click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'download/v49104-4-after-takeback.png' });
  console.log('shot 4: 夺回手机后');
} catch (e) {
  console.error('shot failed:', e?.message);
} finally {
  await browser.close();
  mockServer.close();
  await db.authUser.deleteMany({ where: { email: EMAIL } }).catch(() => {});
  await db.$disconnect().catch(() => {});
}
console.log('done');
