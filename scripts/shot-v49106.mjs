// v4.9.106 目检截图：操控中 ①岛大窗（含「朗读/文字」切换行）②收起后岛胶囊+点评气泡
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { PrismaClient } from '@prisma/client';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `shot-v49106-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Bb5';
const CID = 'shot-v49106-char';
const MOCK_PORT = 49109;
const db = new PrismaClient();
const PLAN = {
  action: 'ask', line: '宝宝，手机给我看看，就翻一下下', motive: '想吃醋地翻一翻',
  steps: [
    { kind: 'browse', app: 'wechat', doing: '翻看你的微信', comment: '我可不是乱翻的哈，你坐着别动' },
    { kind: 'browse', app: 'photos', doing: '翻看你的相册', comment: '这张照片什么时候拍的？我怎么不知道' },
    { kind: 'browse', app: 'music', doing: '看你在听什么歌', comment: '歌单里全是情歌，哼，是不是想我了' },
    { kind: 'browse', app: 'notes', doing: '翻看你的备忘录', comment: '备忘录居然还存着我们的纪念日' },
    { kind: 'browse', app: 'taobao', doing: '看你的淘宝订单', comment: '购物车里是不是又给我偷偷买礼物了' },
  ],
};
const mock = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 380));
    let system = '';
    try { system = String((JSON.parse(buf)).messages?.[0]?.content ?? ''); } catch { }
    const content = system.includes('决定要不要请求远程查看对象的手机') ? JSON.stringify(PLAN) : '看完啦，你的手机还挺无聊的嘿嘿';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'cmpl-e2e', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
  });
});
const AVATAR_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const char = { id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23', persona: '爱吃醋的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州', birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004918', wechatId: 's49106', wechatPassword: null, qqId: null, qqPassword: null, avatar: AVATAR_PNG, isFriend: true, friendWx: true, friendQq: false, friendSms: false, createdAt: new Date().toISOString() };
const owner = { id: 'shot-v49106-owner', kind: 'user', ownerId: null, name: '凡凡', nickname: null, gender: '男', age: '25', persona: null, background: null, occupation: '程序员', company: null, region: '杭州', birthday: null, relation: null, relationToUser: null, phone: '13700004918', wechatId: 'fanfan', wechatPassword: null, qqId: null, qqPassword: null, avatar: AVATAR_PNG, isFriend: false, friendWx: false, friendQq: false, friendSms: false, createdAt: new Date().toISOString() };

async function upsertUser() {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await upsertUser();
await new Promise((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 5; i++) {
    try { if (await page.evaluate(async ([a, p]) => (await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: a, password: p }) })).ok, [EMAIL, PWD])) break; } catch { await sleep(2000); }
  }
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  // 种子
  await page.evaluate(async ([c1, o, port]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c1); await put('contacts', o);
    window.localStorage.setItem('wx-session-user-id', o.id);
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar: null } });
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 4096 } });
    await new Promise((res) => { tx.oncomplete = () => res(); tx.onerror = () => res(); });
  }, [char, owner, MOCK_PORT]);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3000);
  // 解锁
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await sleep(1200); if ((await lock.count()) === 0) break; }
    const vp = page.viewportSize();
    await page.mouse.move(vp.width / 2, vp.height * 0.72); await page.mouse.down();
    await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 }); await page.mouse.up();
    await sleep(800);
  }
  // 等调试口
  for (let i = 0; i < 20; i++) { if (await page.evaluate(() => typeof window.__reversePeekTick === 'function').catch(() => false)) break; await sleep(800); }
  await page.evaluate(() => window.__reversePeekTick());
  await page.locator('[data-testid="rp-request-accept"]').click();
  await sleep(4000);
  // 点评气泡 + 岛胶囊（小窗）
  await page.screenshot({ path: '/tmp/render/v49106-island-pill.png' });
  // 展开大窗（含朗读/文字切换行）
  await page.locator('[data-testid="rp-block-layer"]').click();
  await sleep(900);
  await page.screenshot({ path: '/tmp/render/v49106-island-expanded.png' });
  console.log('shots done');
} finally {
  await browser.close();
  mock.close();
  await db.authUser.deleteMany({ where: { email: EMAIL } }).catch(() => {});
  await db.$disconnect().catch(() => {});
}
