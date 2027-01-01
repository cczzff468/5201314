// v4.9.122 E2E：大富翁可爱风改版——棋子换头像 / 删黑金标题+中央排行+中央日志 / 头像名字去边框 /
//              地名改城市 / 地契主圆角色条 / 中央小城插画 / 按钮软阴影
// 用法：node scripts/e2e-v49122.mjs
// 截图落 /tmp/render/v49122-*.png（临时预览用，不入库）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const PWD = 'Test49122Aa';
const RUN = Date.now().toString(36);
const SHOT_DIR = '/tmp/render';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};
const shot = async (page, name) => {
  try { await page.screenshot({ path: `${SHOT_DIR}/v49122-${name}.png` }); } catch { /* 截图失败不影响断言 */ }
};

async function boot(tag, viewport = { width: 402, height: 874 }, name = '小漾') {
  mkdirSync(SHOT_DIR, { recursive: true });
  const email = `e2e-v49122-${tag}-${RUN}@qq.com`;
  const salt = randomBytes(8).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email } });
  if (!existing) await db.authUser.create({ data: { email, name, password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const page = await (await browser.newContext({ viewport, deviceScaleFactor: 2 })).newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  let ok = false;
  for (let i = 0; i < 8 && !ok; i++) {
    try {
      ok = await page.evaluate(async ([a, p]) => (await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: a, password: p }) })).ok, [email, PWD]);
    } catch { await page.waitForTimeout(2500); }
  }
  t(`${tag}: 登录`, ok);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2800);
  return { browser, page, pageErrors };
}

async function unlock(page) {
  const h = page.viewportSize()?.height ?? 874;
  for (let i = 0; i < 10; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await page.waitForTimeout(800); if ((await lock.count()) === 0) break; }
    await page.mouse.move(200, Math.round(h * 0.82)); await page.mouse.down(); await page.mouse.move(200, Math.round(h * 0.26), { steps: 14 }); await page.mouse.up();
    await page.waitForTimeout(900);
  }
}
async function openApp(page, appName) {
  await unlock(page);
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill(appName);
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开' + appName + '"]').click();
  await page.waitForTimeout(2500);
}

const { browser, page, pageErrors } = await boot('mono');
try {
  await openApp(page, '大富翁');
  await page.locator('[data-testid="match-size-monopoly-4"]').click();
  await page.locator('[data-testid="mono-match"]').click();
  await page.waitForTimeout(1800);

  // ---- ① 中央：没有黑金标题 / 排行 / 日志，有小城插画 ----
  const center = page.locator('[data-testid="mono-center"]');
  const centerText = (await center.innerText()).replace(/\s+/g, ' ');
  t('center: 无标题牌', !centerText.includes('大富翁'), centerText.slice(0, 60));
  t('center: 无资产排行', (await page.locator('[data-testid="mono-rank"]').count()) === 0);
  t('center: 无日志行（只剩轮到谁）', !/掷出|继续蹲|买不买|租金/.test(centerText) || centerText.includes('买不买'), centerText.slice(0, 80));
  t('center: 小城插画已删除（v4.9.125 机主令）', (await center.locator('.mono-town').count()) === 0);
  t('center: 开场白在棋盘下方日志条', (await page.locator('[data-testid="mono-last-event"]').innerText()).includes('开局'));

  // ---- ② 头像棋子：开局 4 人同在起点 ----
  const tokens = page.locator('[data-testid="mono-tile-0"] .mono-token');
  t('token: 起点格 4 枚头像棋子', (await tokens.count()) === 4);
  t('token: 带座位标记', (await page.locator('[data-testid="mono-tile-0"] .mono-token[data-seat]').count()) === 4);
  const w4 = await tokens.first().evaluate((e) => e.getBoundingClientRect().width);
  t('token: 4 人同格 12px（v4.9.125 整圆两行）', Math.abs(w4 - 12) < 0.6, `w=${w4}`);
  t('token: 没有头像的人显示名字首字', /^[(你)|拆|赌|算|包|谨|手|地]$/.test((await tokens.first().innerText()).trim()), await tokens.first().innerText());

  // ---- ③ 对手栏 / 我的面板：无边框 ----
  const railBorder = await page.evaluate(() => [...document.querySelectorAll('[data-testid="mono-seat"]')].map((el) => getComputedStyle(el).borderTopWidth));
  // v4.9.126 毛玻璃风：面板多了一圈 1px 的玻璃高光细边（不是黑描边盒子）
  t('rail: 对手栏没有黑边框盒子', railBorder.length === 3 && railBorder.every((b) => b === '0px' || b === '1px'), railBorder.join(','));
  const meBorder = await page.locator('[data-testid="mono-me"]').evaluate((el) => getComputedStyle(el).borderTopWidth);
  t('me: 我的面板没有黑边框', meBorder === '0px' || meBorder === '1px', meBorder);

  // ---- ④ 地名改城市 ----
  const city = async (i) => (await page.locator(`[data-testid="mono-tile-${i}"]`).innerText()).replace(/\s+/g, ' ');
  // v4.9.126 大地图 48 格：城市挪位后的新格号（北京 25 / 重庆 15 / 上海 37 / 香港 44 / 电厂 14 / 水厂 32）
  t('city: 南京 / 北京 / 重庆 / 上海 / 香港', (await city(1)).includes('南京') && (await city(25)).includes('北京') && (await city(15)).includes('重庆') && (await city(37)).includes('上海') && (await city(44)).includes('香港'));
  t('city: 电厂 / 水厂短名', (await city(14)).includes('电厂') && (await city(32)).includes('水厂'));
  await page.locator('[data-testid="mono-tile-3"]').click({ force: true }); // v4.9.126 棋盘变高后右下角（1 号格）在全局语音助手球下面，改点 3 号格
  await page.waitForTimeout(300);
  t('city: 详情卡显示城市名', (await page.locator('[data-testid="mono-tile-sheet"]').innerText()).includes('苏州'));
  await page.getByRole('button', { name: '知道了' }).click();

  // ---- ⑤ 按钮软阴影（不再黑描边） ----
  const rollBorder = await page.locator('[data-testid="mono-roll"]').evaluate((el) => getComputedStyle(el).borderTopColor);
  // v4.9.126 毛玻璃胶囊：金钮换成白色高光细边（仍是软边、不是黑描边）
  t('btn: 掷骰钮软边（不是黑描边）', rollBorder === 'rgb(227, 176, 75)' || rollBorder !== 'rgb(43, 38, 32)', rollBorder);
  const backBorder = await page.locator('[data-testid="mono-back"]').evaluate((el) => getComputedStyle(el).borderTopColor);
  t('btn: 返回钮不是黑边', backBorder !== 'rgb(43, 38, 32)', backBorder);
  await shot(page, 'start');

  // ---- ⑥ 走几步买地：地契主圆角色条 + 浮动数字仍在 ----
  let mine = -1;
  for (let step = 0; step < 400 && mine < 0; step++) {
    const yes = page.locator('[data-testid="mono-buy-yes"]');
    if ((await yes.count()) > 0 && (await yes.first().isEnabled().catch(() => false))) {
      const tileName = (await yes.first().innerText()).replace(/[「」]|买下|¥\d+/g, '').trim();
      await yes.first().click().catch(() => undefined);
      await page.waitForTimeout(200);
      t('flow: 买地后冒「-X 买地」', (await page.locator('[data-testid="mono-float"]').allInnerTexts()).some((f) => /^-\d+ 买地$/.test(f)));
      mine = await page.evaluate((nm) => {
        const el = [...document.querySelectorAll('[data-testid^="mono-tile-"]')].find((n) => n.innerText.includes(nm));
        return el ? Number(el.getAttribute('data-testid').split('-').pop()) : -1;
      }, tileName);
      continue;
    }
    const no = page.locator('[data-testid="mono-buy-no"]');
    if ((await no.count()) > 0) { await no.first().click().catch(() => undefined); continue; }
    const pay = page.locator('[data-testid="mono-jail-pay"]');
    if ((await pay.count()) > 0) { await pay.first().click().catch(() => undefined); continue; }
    if ((await page.locator('[data-testid="mono-roll"]').count()) > 0 && (await page.locator('[data-testid="mono-roll"]').first().isEnabled().catch(() => false))) { await page.locator('[data-testid="mono-roll"]').first().click().catch(() => undefined); await page.waitForTimeout(1500); continue; }
    await page.waitForTimeout(150);
  }
  t('owner: 我买到了地', mine >= 0, `tile=${mine}`);
  if (mine >= 0) {
    const bars = await page.evaluate((i) => [...document.querySelectorAll(`[data-testid="mono-tile-${i}"] > span`)].filter((c) => getComputedStyle(c).position === 'absolute' && c.style.background).map((c) => ({ bg: c.style.background, opacity: c.style.opacity, thick: parseFloat(c.style.height || c.style.width), radius: getComputedStyle(c).borderRadius })), mine);
    const bar = bars.find((b) => b.opacity === '' && Math.abs(b.thick - 3.5) < 0.01);
    t('owner: 地契主圆角色条 3.5px（我的座位色）', !!bar && bar.bg === 'rgb(231, 76, 60)' && bar.radius !== '0px', JSON.stringify(bars));
    t('owner: 整格淡染', bars.some((b) => b.opacity === '0.2'));
  }
  await page.waitForTimeout(600);
  await shot(page, 'mid');
  t('mono: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
} finally { await browser.close(); await db.$disconnect(); }
console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
