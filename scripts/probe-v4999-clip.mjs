// 实测屏幕时间每日报告的类别/App 行文字是否溢出被裁（DOM 几何检查）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `probe-v4999-${Date.now().toString(36)}@qq.com`, PWD = 'Test4999Aa1';
const CID = 'probe-v4999-char';
const db = new PrismaClient();

const baseContact = () => ({
  id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23',
  persona: 'x', background: 'x', occupation: 'x', company: null, region: 'x',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800000002',
  wechatId: 'probe2', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
});

async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}

const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 5; i++) {
    const ok = await page.evaluate(async ([a, p]) => (await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: a, password: p }) })).ok, [EMAIL, PWD]).catch(() => false);
    if (ok) break;
    await page.waitForTimeout(2000);
  }
  await page.evaluate(async ([c, cid]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: { createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: 'x', battery: 72, carrier: '中国移动', storage: '256G' }, remark: '宝宝', status: { events: [], dream: '', routine: '', spots: [], activities: [], meals: [] }, browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } } } });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
  }, [baseContact(), CID]).catch(() => {});
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2800);
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await page.waitForTimeout(1000); if ((await lock.count()) === 0) break; }
    await swipeUp(page);
    await page.waitForTimeout(800);
  }
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(1800);
  const peekWin = page.getByRole('dialog', { name: '查手机' });
  await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
  await page.waitForTimeout(2000);
  const taLock = () => page.getByRole('dialog', { name: /阿萌 的手机锁屏/ });
  for (let r = 0; r < 4; r++) {
    if ((await taLock().count()) === 0) break;
    await swipeUp(page);
    await page.waitForTimeout(1300);
    for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
    await page.waitForTimeout(1800);
  }
  await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
  await page.waitForTimeout(400);
  const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
  await spot.locator('input').fill('设置');
  await spot.getByRole('button', { name: '打开设置' }).click();
  await page.waitForTimeout(900);
  await peekWin.locator('button', { hasText: '屏幕使用时间' }).first().click();
  await page.waitForTimeout(700);

  const probe = await page.evaluate(() => {
    const out = [];
    const rows = document.querySelectorAll('[data-testid="peek-screentime-catrow"]');
    rows.forEach((row) => {
      const txt = row.querySelector('span:last-child, p:last-child') || row.lastElementChild;
      const bar = row.querySelector('div.h-\\[6px\\], [class*="h-[6px]"]');
      const r = row.getBoundingClientRect();
      const t = txt.getBoundingClientRect();
      out.push({
        text: txt.textContent,
        rowRight: Math.round(r.right), textRight: Math.round(t.right),
        clipped: t.right > r.right + 0.5,
        barWidth: bar ? Math.round(bar.getBoundingClientRect().width) : null,
      });
    });
    const apps = document.querySelectorAll('[data-testid="peek-screentime-day-apps"] [data-testid="peek-screentime-app"]');
    out.push({ appsRows: apps.length });
    const switchEl = document.querySelector('[data-testid="peek-screentime-view-switch"]');
    out.push({ switchWidth: Math.round(switchEl.getBoundingClientRect().width) });
    return out;
  });
  console.log(JSON.stringify(probe, null, 1));
} catch (e) {
  console.error('CRASH', e);
} finally {
  await browser.close();
  try { await db.contact.deleteMany({ where: { id: CID } }); await db.authUser.deleteMany({ where: { email: EMAIL } }); await db.$disconnect(); } catch { }
}
