// v4.9.95 截图目检：屏幕使用时间月视图（浅/深）/ 微信气泡尾巴 / 换一批遮罩
// 用法：node scripts/shot-v4995.mjs <light|dark>
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';
import fs from 'node:fs';

const MODE = process.argv[2] === 'dark' ? 'dark' : 'light';
const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4995s@qq.com', PWD = 'Test4995Ss1';
const CID = 'e2e-v4995-shot';
const OUT = '/tmp/render';
const db = new PrismaClient();

async function upsertUser() {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const CONTACT = {
  id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004995',
  wechatId: 'v495shot', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
};
const PACK = {
  createdAt: Date.now(),
  device: { model: 'iPhone 15', wallpaper: '西湖边的晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
  remark: '宝宝',
  wxChats: [
    { peer: '王小雨', relation: '大学室友', remark: '雨宝', lines: [
      { me: false, text: '这周末去西湖那边玩了一圈拍了好多照片，回头挑几张发给你看看呀，风景真的绝了' },
      { me: true, text: '好呀好呀，我最喜欢看风景照了' },
      { me: false, text: '那就说定了，等我修修图' },
      { me: true, text: '直接发原图也行，你拍的一直都好看' },
    ] },
  ],
  moments: [], album: [], notes: [], events: [], songs: [],
  sms: [], calls: [],
  weather: { city: '杭州', temp: 18, cond: '多云', high: 22, low: 12, apparent: 17, humidity: 62, wind: '东风 2 级', hours: [{ when: '现在', temp: 18, cond: '多云' }], days: [{ day: '今天', cond: '多云', high: 22, low: 12 }] },
  forum: [], browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } },
  playlists: [], apps: {},
};

async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}
async function dismissOwnerLock(page) {
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await page.waitForTimeout(1300); if ((await lock.count()) === 0) return true; }
    await swipeUp(page);
    await page.waitForTimeout(900);
  }
  return false;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await upsertUser();
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
  await ctx.route('**/api/music/stream*', (r) => r.abort());
  const page = await ctx.newPage();

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  let ok = false;
  for (let i = 0; i < 5 && !ok; i++) {
    try { ok = await page.evaluate(async ([a, p]) => (await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: a, password: p }) })).ok, [EMAIL, PWD]); } catch { await page.waitForTimeout(2500); }
  }
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);

  await page.evaluate(async ([c, pack, cid, dark]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: pack });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
    await put('kv', { key: `phone-peek-look:${cid}`, value: { appearance: dark ? 'dark' : 'light', iconStyle: 'real' } });
  }, [CONTACT, PACK, CID, MODE === 'dark']);

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(1200);
  const peekWin = page.getByRole('dialog', { name: '查手机' });
  await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
  await page.waitForTimeout(1600);
  await swipeUp(page);
  await page.waitForTimeout(700);
  for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
  await page.waitForTimeout(1200);

  const openTaApp = async (appName) => {
    await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
    await page.waitForTimeout(350);
    const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
    await spot.locator('input').fill(appName);
    await page.waitForTimeout(300);
    await spot.getByRole('button', { name: `打开${appName}` }).click();
    await page.waitForTimeout(1000);
  };
  const clip = () => peekWin.locator('div[data-peek-scope]').first();
  /* 重进查手机（避免跨 App 返回链路的浮层遮挡卡顿——每次全新进） */
  const reenter = async () => {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(2500);
    await dismissOwnerLock(page);
    await page.getByRole('button', { name: '搜索应用', exact: true }).click();
    await page.getByPlaceholder('搜索应用').fill('查手机');
    await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
    await page.waitForTimeout(1000);
    await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
    await page.waitForTimeout(1500);
    await swipeUp(page);
    await page.waitForTimeout(500);
    for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
    await page.waitForTimeout(900);
  };

  // 1) 屏幕使用时间报告（展开全部 App）
  await openTaApp('设置');
  await peekWin.locator('button', { hasText: '屏幕使用时间' }).first().click();
  await page.waitForTimeout(700);
  await peekWin.locator('[data-testid="peek-screentime-toggle-all"]').click().catch(() => {});
  await page.waitForTimeout(500);
  await peekWin.screenshot({ path: `${OUT}/st-${MODE}.png` }).catch(() => page.screenshot({ path: `${OUT}/st-${MODE}.png` }));
  // 报告页中部滚动（柱状图）
  await peekWin.locator('[data-testid="peek-screentime-days"]').scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(300);
  await peekWin.screenshot({ path: `${OUT}/st-chart-${MODE}.png` }).catch(() => page.screenshot({ path: `${OUT}/st-chart-${MODE}.png` }));

  // 2) 微信聊天页（尾巴对准头像；重进绕开返回链路）
  await reenter();
  await openTaApp('微信');
  await peekWin.getByText('雨宝', { exact: true }).first().click();
  await page.waitForTimeout(900);
  await peekWin.screenshot({ path: `${OUT}/wx-chat-${MODE}.png` }).catch(() => page.screenshot({ path: `${OUT}/wx-chat-${MODE}.png` }));

  // 3) 换一批遮罩态（伪配置 → 浏览器页点换一批 → 遮罩出现瞬间）
  await page.evaluate(async () => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'e2e', model: 'e2e', temperature: 0.7, maxTokens: 2048 } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  });
  await reenter();
  await openTaApp('浏览器');
  await peekWin.locator('button[aria-label="换一批 TA 的浏览内容"]').click();
  await page.waitForTimeout(600);
  await peekWin.screenshot({ path: `${OUT}/veil-${MODE}.png` }).catch(() => page.screenshot({ path: `${OUT}/veil-${MODE}.png` }));

  await browser.close().catch(() => {});
  try { await db.contact.deleteMany({ where: { id: CID } }); await db.authUser.deleteMany({ where: { email: EMAIL } }); await db.$disconnect(); } catch { }
  console.log(`shots done [${MODE}] -> ${OUT}`);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
