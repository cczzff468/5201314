// v4.9.96 视觉检查截图：三主题气泡（默认/液体玻璃/古早）+ 深色 + 朋友圈 + 书架
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';
const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4996a@qq.com', PWD = 'Test4996Aa1';
const CID = 'e2e-v4996-char';
const db = new PrismaClient();

const salt = randomBytes(16).toString('hex');
const hash = scryptSync(PWD, salt, 64).toString('hex');
const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
if (existing) await db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
else await db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });

const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
await page.evaluate(async ([a, p]) => {
  await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: a, password: p }) });
}, [EMAIL, PWD]);
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);

async function swipeUp() {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}
for (let i = 0; i < 12; i++) {
  const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
  if ((await lock.count()) === 0) { await page.waitForTimeout(1300); if ((await lock.count()) === 0) break; }
  await swipeUp();
  await page.waitForTimeout(900);
}

const CONTACT = { id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23', persona: '活泼爱撒娇的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州', birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004996', wechatId: 'v496peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null, isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString() };
const LONG = '这周末去西湖那边玩了一圈拍了好多照片，回头挑几张发给你看看呀，风景真的绝了';
const PACK = { createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: 'x', battery: 72, carrier: '中国移动', storage: 'x' }, remark: '宝宝', wxChats: [{ peer: '室友大伟', relation: '大学室友', lines: [{ me: false, text: '开黑吗今晚' }, { me: true, text: '来来来，带我一个' }, { me: false, text: '行，老位置等你' }] }, { peer: '王小婷', relation: '大学同学', lines: [{ me: false, text: LONG }, { me: true, text: '回！等你照片' }, { me: false, text: '想看的话这周就约起来呀，别光说不练哈哈' }] }], moments: [{ text: '和宝宝视频了一个多小时，今天也是想他的一天', when: '2小时前', likes: ['王小婷'], comments: [{ name: '室友大伟', text: '这就是恋爱脑吗' }] }, { author: '奶茶不加糖', text: '街角新出了冬季限定杯，可爱到舍不得喝', when: '4小时前', likes: ['阿萌', '打工人一号'], comments: [{ name: '奶茶控', text: '哪家店呀' }] }, { author: '前端摸鱼侠', text: '这周第三次改需求，头发开始告急了', when: '昨天', likes: ['阿萌'], comments: [] }], album: [], notes: [], events: [], songs: [], sms: [], calls: [], weather: { city: '杭州', temp: 18, cond: '多云', high: 22, low: 12, apparent: 17, humidity: 62, wind: 'x', hours: [], days: [] }, forum: [], browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } }, playlists: [], wallet: { balance: 88.5, bills: [{ title: '奶茶', amount: 15, when: '昨天', kind: 'out' }], bankCards: [], lcq: null, familyCards: [] }, apps: { reading: [{ title: '云边有个小卖部', text: '读到一半哭了两次', when: '3天前', tag: '小说' }, { title: '三体', text: '第二部比第一部还上头', when: '上周', tag: '科幻' }, { title: '小王子', text: '第无数次重读', when: '上周', tag: '童话' }, { title: '置身事内', text: '看懂了一点经济逻辑', when: '2周前', tag: '社科' }] } };

async function seed(style, appearance) {
  await page.evaluate(async ([c, pk, id, st, ap]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${id}`, value: pk });
    await put('kv', { key: `phone-peek-lock:${id}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
    await put('kv', { key: `phone-peek-wx-style:${id}`, value: st });
    await put('kv', { key: `phone-peek-look:${id}`, value: { appearance: ap, iconStyle: 'real' } });
  }, [CONTACT, PACK, CID, style, appearance]);
}

async function enterAndOpenChat() {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2200);
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await page.waitForTimeout(1300); if ((await lock.count()) === 0) break; }
    await swipeUp();
    await page.waitForTimeout(900);
  }
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(1200);
  const peekWin = page.getByRole('dialog', { name: '查手机' });
  await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
  await page.waitForTimeout(1600);
  await swipeUp();
  await page.waitForTimeout(600);
  for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
  await page.waitForTimeout(1100);
  await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
  await page.waitForTimeout(350);
  const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
  await spot.locator('input').fill('微信');
  await page.waitForTimeout(300);
  await spot.getByRole('button', { name: '打开微信' }).click();
  await page.waitForTimeout(1000);
  await peekWin.locator('[data-testid^="peek-wx-chat-peer-"]').filter({ hasText: '王小婷' }).first().click();
  await page.waitForTimeout(900);
  return peekWin;
}

// 1. 默认主题（浅色）
await seed({ kind: 'default', theme: 'default' }, 'light');
let pw = await enterAndOpenChat();
await page.screenshot({ path: '/tmp/shot-default.png' });

// 2. 液体玻璃
await pw.locator('button[aria-label="退出 TA 的手机，返回联系人选择"]').click().catch(() => {});
await page.waitForTimeout(600);
await seed({ kind: 'liquid', theme: 'liquid' }, 'light');
pw = await enterAndOpenChat();
await page.screenshot({ path: '/tmp/shot-liquid.png' });

// 3. 古早
await pw.locator('button[aria-label="退出 TA 的手机，返回联系人选择"]').click().catch(() => {});
await page.waitForTimeout(600);
await seed({ kind: 'retro', theme: 'retro' }, 'light');
pw = await enterAndOpenChat();
await page.screenshot({ path: '/tmp/shot-retro.png' });

// 4. 深色（默认主题）
await pw.locator('button[aria-label="退出 TA 的手机，返回联系人选择"]').click().catch(() => {});
await page.waitForTimeout(600);
await seed({ kind: 'default', theme: 'default' }, 'dark');
pw = await enterAndOpenChat();
await page.screenshot({ path: '/tmp/shot-dark.png' });

// 5. 朋友圈 + 6. 书架（回到浅色）
await pw.locator('button[aria-label="返回会话列表"]').click();
await page.waitForTimeout(500);
await pw.locator('[data-testid="peek-wx-tab-discover"]').click();
await page.waitForTimeout(400);
await pw.locator('[data-testid="peek-wx-moments-entry"]').click();
await page.waitForTimeout(900);
await page.screenshot({ path: '/tmp/shot-moments.png' });
await pw.locator('button[aria-label="返回发现页"]').click();
await page.waitForTimeout(400);
await pw.locator('button[aria-label="返回主屏幕"]').click();
await page.waitForTimeout(600);
await pw.getByRole('button', { name: '搜索 TA 的应用' }).click();
await page.waitForTimeout(350);
const spot2 = pw.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
await spot2.locator('input').fill('阅读');
await page.waitForTimeout(300);
await spot2.getByRole('button', { name: '打开阅读' }).click();
await page.waitForTimeout(1200);
await page.screenshot({ path: '/tmp/shot-shelf.png' });

await browser.close();
await db.contact.deleteMany({ where: { id: CID } }).catch(() => {});
await db.$disconnect();
console.log('截图完成');
