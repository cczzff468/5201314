// v4.9.124 E2E：① 大富翁四角座位 + 白色骰子区 + 右下角信息按钮 / 右侧聊天抽屉 ② 飞行棋新卡片布局 + 右侧聊天抽屉 + 联机房邀请好友入口
//              ③ 游戏中心 → 游戏 → 返回回游戏中心 ④ 预览站平台角标 / 悬浮球挡住右下角时信息按钮自动避让，抽屉发送键不被盖住
// 用法：node scripts/e2e-v49124.mjs [all | mono | ap | hub | badge]
// 截图落 /tmp/render/v49124-*.png（临时预览用，不入库）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const PWD = 'Test49124Aa';
const RUN = Date.now().toString(36);
const SHOT_DIR = '/tmp/render';
const MODE = process.argv[2] || 'all';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};
const shot = async (page, name) => {
  try { await page.screenshot({ path: `${SHOT_DIR}/v49124-${name}.png` }); } catch { /* 截图失败不影响断言 */ }
};

async function boot(tag, viewport = { width: 402, height: 874 }) {
  mkdirSync(SHOT_DIR, { recursive: true });
  const email = `e2e-v49124-${tag}-${RUN}@qq.com`;
  const salt = randomBytes(8).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email } });
  if (!existing) await db.authUser.create({ data: { email, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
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
/** 右侧抽屉几何：贴右边缘、从顶部到底部、宽度不超过 85% 视口 */
async function drawerGeom(page, testid) {
  return page.evaluate((id) => { const el = document.querySelector(`[data-testid="${id}"]`); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, vw: window.innerWidth, vh: window.innerHeight }; }, testid);
}

// ======================= ① 大富翁 =======================
async function segMono() {
  const { browser, page, pageErrors } = await boot('mono');
  try {
    await openApp(page, '大富翁');
    await page.locator('[data-testid="match-size-monopoly-4"]').click();
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1800);
    t('mono: 4 人桌 3 位对手在四角', (await page.locator('[data-testid="mono-seat"]').count()) === 3 && (await page.locator('[data-testid="mono-corner"]').count()) === 4);
    // 四角按位置识别（上/下 × 左/右），DOM 顺序是 左上、右上、左下、右下
    const corners = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll('[data-testid="mono-corner"]')].map((el) => { const r = el.getBoundingClientRect(); return { top: r.top < 400, left: r.left < 200, n: el.querySelectorAll('[data-testid="mono-seat"]').length }; });
      const at = (top, left) => boxes.find((b) => b.top === top && b.left === left)?.n ?? -1;
      return [at(true, true), at(true, false), at(false, false), at(false, true)]; // 左上 / 右上 / 右下 / 左下
    });
    t('mono: 对手按左上 / 右上 / 右下 / 左下依次入角', corners[0] === 1 && corners[1] === 1 && corners[2] === 1 && corners[3] === 0, JSON.stringify(corners));
    const bg = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="mono-center"]')).backgroundColor);
    // v4.9.126 毛玻璃：白色玻璃底（半透明白）而不是实心纯白
    t('mono: 骰子区背景是白色玻璃', bg === 'rgb(255, 255, 255)' || /^rgba\(255, 255, 255, 0\.8\)$/.test(bg), bg);
    // 骰子在白色区域水平居中（骰子图标的中心 ≈ 白色区域中心）
    const dieC = await page.evaluate(() => { const box = document.querySelector('[data-testid="mono-center"]').getBoundingClientRect(); const d = document.querySelector('[data-testid="mono-center"] svg'); if (!d) return null; const r = d.getBoundingClientRect(); return { dx: Math.abs((r.left + r.right) / 2 - (box.left + box.right) / 2) }; });
    t('mono: 骰子在白色区域正中', !!dieC && dieC.dx < 8, JSON.stringify(dieC?.dx));
    // 右下角信息按钮 + 右侧抽屉
    t('mono: 聊天抽屉默认收起', (await page.locator('[data-testid="mono-drawer-log"]').count()) === 0);
    t('mono: 右下角信息按钮在', (await page.locator('[data-testid="mono-chat-toggle"]').count()) === 1);
    const fab = await page.locator('[data-testid="mono-chat-toggle"]').boundingBox();
    const roll = await page.locator('[data-testid="mono-roll"]').boundingBox();
    t('mono: 信息按钮不压住掷骰钮', !!fab && !!roll && fab.x >= roll.x + roll.width - 1, fab && roll ? `fab.x=${fab.x} roll.right=${roll.x + roll.width}` : '');
    t('mono: 信息按钮在右下角', !!fab && fab.x > 402 - 70 && fab.y + fab.height > 874 - 70, JSON.stringify(fab));
    await page.locator('[data-testid="mono-chat-toggle"]').click({ force: true });
    await page.waitForTimeout(400);
    const g = await drawerGeom(page, 'mono-chat-panel');
    t('mono: 抽屉从右侧滑出（贴右边缘、通高）', !!g && Math.abs(g.right - g.vw) < 1 && g.top <= 1 && g.bottom >= g.vh - 1 && g.w < g.vw * 0.85, JSON.stringify(g));
    await page.locator('[data-testid="mono-chat-input"]').fill('收租了收租了！');
    await page.locator('[data-testid="mono-chat-send"]').click();
    await page.waitForTimeout(500);
    const log = await page.locator('[data-testid="mono-drawer-log"]').innerText();
    t('mono: 我发的消息在右侧抽屉里', log.includes('收租了收租了'), log.slice(0, 60));
    await shot(page, 'mono-chat');
    await page.locator('[data-testid="mono-chat-close"]').click();
    await page.waitForTimeout(300);
    t('mono: 点收起按钮关闭抽屉', (await page.locator('[data-testid="mono-drawer-log"]').count()) === 0);
    await shot(page, 'mono-board');
    t('mono: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ======================= ② 飞行棋（单机卡片 / 聊天抽屉 + 联机房邀请入口） =======================
async function segAp() {
  const { browser, page, pageErrors } = await boot('ap');
  try {
    await openApp(page, '飞行棋');
    await page.locator('[data-testid="ap-local-start"]').click();
    await page.waitForTimeout(1500);
    const cards = page.locator('[data-testid="ap-card"]');
    t('ap: 4 人桌 4 张玩家卡片', (await cards.count()) === 4);
    const texts = await cards.allInnerTexts();
    // v4.9.124 机主令卡片布局：头像 + 名字在左，停 / 飞 / 到 三行在右
    t('ap: 每张卡片有 停 / 飞 / 到 三行', texts.every((x) => /停\d/.test(x) && /飞\d/.test(x) && /到\d/.test(x)), JSON.stringify(texts));
    const layout = await page.evaluate(() => { const el = [...document.querySelectorAll('[data-testid="ap-card"]')].find((c) => c.querySelector('img')); if (!el) return null; const img = el.querySelector('img'); const lines = [...el.querySelectorAll('span')].filter((s) => /^[停飞到]\d$/.test(s.textContent?.trim() ?? '')); if (!img || lines.length < 3) return null; const a = img.getBoundingClientRect(); const l0 = lines[0].getBoundingClientRect(); const l1 = lines[1].getBoundingClientRect(); const name = img.parentElement?.parentElement?.querySelector('span.truncate')?.getBoundingClientRect(); return { avatarLeftOfLines: a.right <= l0.left + 1, linesStacked: Math.abs(l0.left - l1.left) < 1 && l1.top > l0.top, nameUnderAvatar: !!name && name.top >= a.bottom - 1 }; });
    t('ap: 头像在左（名字在头像下）、停 / 飞 / 到 三行竖排在右', !!layout && layout.avatarLeftOfLines && layout.linesStacked && layout.nameUnderAvatar, JSON.stringify(layout));
    // 头像跟随全局：路人 AI 也有头像（纯色圆 data URI）
    const avatars = await page.evaluate(() => [...document.querySelectorAll('[data-testid="ap-card"] img')].map((i) => i.getAttribute('src') ?? ''));
    t('ap: AI 卡片头像都非空（路人纯色圆，跟随全局头像规则）', avatars.length >= 3 && avatars.every((s) => s.length > 0), JSON.stringify(avatars.map((s) => s.slice(0, 20))));
    // 骰盘里的骰子居中
    const dieInTray = await page.evaluate(() => { const tray = document.querySelector('[data-testid="ap-roll"]').getBoundingClientRect(); const die = document.querySelector('[data-testid="ap-die"]').getBoundingClientRect(); return { dx: Math.abs((die.left + die.right) / 2 - (tray.left + tray.right) / 2), dy: Math.abs((die.top + die.bottom) / 2 - (tray.top + tray.bottom) / 2) }; });
    t('ap: 骰子在骰盘正中', dieInTray.dx < 6 && dieInTray.dy < 10, JSON.stringify(dieInTray));
    // 右下角信息按钮 + 右侧抽屉
    t('ap: 聊天抽屉默认收起', (await page.locator('[data-testid="ap-drawer-log"]').count()) === 0);
    await page.locator('[data-testid="ap-chat-toggle"]').click({ force: true });
    await page.waitForTimeout(400);
    const g = await drawerGeom(page, 'ap-chat-panel');
    t('ap: 抽屉从右侧滑出（贴右边缘、通高）', !!g && Math.abs(g.right - g.vw) < 1 && g.top <= 1 && g.bottom >= g.vh - 1, JSON.stringify(g));
    await page.locator('[data-testid="ap-chat-input"]').fill('大家起飞了没？');
    await page.locator('[data-testid="ap-chat-send"]').click();
    await page.waitForTimeout(400);
    t('ap: 我发的消息在抽屉里', (await page.locator('[data-testid="ap-drawer-log"]').innerText()).includes('大家起飞了没'));
    t('ap: 我的卡片冒出说话气泡', (await page.locator('[data-testid="ap-card"] .ap-bubble').count()) === 1);
    await shot(page, 'ap-chat');
    await page.locator('[data-testid="ap-chat-close"]').click();
    // 棋子：投影 + 外环 + 小飞机标
    const token = await page.evaluate(() => { const svg = document.querySelector('[data-testid="ap-board"]'); const ellipses = svg.querySelectorAll('ellipse').length; return { ellipses }; });
    t('ap: 棋子带投影', token.ellipses >= 4, JSON.stringify(token));
    await shot(page, 'ap-play');
    await page.locator('[data-testid="ap-back"]').click();
    await page.waitForTimeout(600);
    // 联机房：邀请好友入口
    await page.locator('[data-testid="ap-setup-create"]').click();
    await page.waitForTimeout(1500);
    t('ap: 联机房有「邀请好友」按钮', (await page.locator('[data-testid="ap-invite-open"]').count()) === 1);
    await page.locator('[data-testid="ap-invite-open"]').click();
    await page.waitForTimeout(400);
    t('ap: 点邀请好友弹出好友列表（没有好友时提示去加好友）', (await page.locator('[data-testid="ap-invite-sheet"]').count()) === 1 && (await page.locator('[data-testid="ap-invite-sheet"]').innerText()).includes('联机好友'));
    await shot(page, 'ap-invite');
    await page.evaluate(async () => { const r = await (await fetch('/api/online/game')).json(); if (r.room) await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'leave', roomId: r.room.id }) }); }).catch(() => undefined);
    t('ap: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ======================= ③ 游戏中心 → 游戏 → 返回 =======================
async function segHub() {
  const { browser, page, pageErrors } = await boot('hub');
  try {
    await openApp(page, '游戏中心');
    const hubBack = 'button[aria-label="游戏中心，点按返回主界面"]';
    t('hub: 游戏中心已打开', (await page.locator(hubBack).count()) === 1);
    await page.locator('button:has-text("飞行棋")').first().click();
    await page.waitForTimeout(2500);
    t('hub: 从游戏中心进入飞行棋', (await page.locator('[data-testid="ap-setup-back"]').count()) === 1);
    await page.locator('[data-testid="ap-setup-back"]').click();
    await page.waitForTimeout(1500);
    t('hub: 飞行棋里按返回回到游戏中心（不是主屏）', (await page.locator(hubBack).count()) === 1 && (await page.locator('[data-testid="ap-setup-back"]').count()) === 0);
    // 游戏中心再按返回 → 主屏
    await page.locator(hubBack).click();
    await page.waitForTimeout(1200);
    const home = await page.evaluate(() => !!document.querySelector('button[aria-label="搜索应用"]') || !!document.querySelector('[aria-label="搜索应用"]'));
    t('hub: 游戏中心再返回才回主屏', home && (await page.locator(hubBack).count()) === 0);
    // 主屏直接打开的飞行棋：返回回主屏（不会误回游戏中心）
    await openApp(page, '飞行棋');
    await page.locator('[data-testid="ap-setup-back"]').click();
    await page.waitForTimeout(1200);
    t('hub: 从主屏打开的游戏返回仍是主屏', (await page.locator(hubBack).count()) === 0);
    t('hub: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ======================= ④ 右下角被平台角标 / 悬浮球挡住时的避让 =======================
/** 模拟预览站的平台角标：贴视口右下角、z-index 最高、整块可点（与线上的 #zcode-site-badge 同尺寸位置） */
async function injectBadge(page) {
  await page.evaluate(() => {
    if (document.getElementById('zcode-site-badge')) return;
    const b = document.createElement('div');
    b.id = 'zcode-site-badge';
    b.style.cssText = 'position:fixed;right:12px;bottom:12px;width:106px;height:26px;z-index:2147483647;background:rgba(0,0,0,.75);border-radius:8px;color:#fff;font:12px sans-serif;text-align:center;line-height:26px';
    b.textContent = 'Made in Z.ai';
    document.body.appendChild(b);
  });
}
const inter = (a, b) => !!a && !!b && a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
async function segBadge() {
  const { browser, page, pageErrors } = await boot('badge');
  try {
    await openApp(page, '大富翁');
    await page.locator('[data-testid="match-size-monopoly-4"]').click();
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1800);
    const fab = page.locator('[data-testid="mono-chat-toggle"]');
    const before = await fab.boundingBox();
    t('badge: 注入前信息按钮在右下角原位', (await fab.getAttribute('data-fab-dx')) === '0' && (await fab.getAttribute('data-fab-up')) === '0', JSON.stringify(before));
    await injectBadge(page);
    await page.waitForTimeout(1500); // 避让探测每秒跑一次
    const badgeBox = await page.locator('#zcode-site-badge').boundingBox();
    const after = await fab.boundingBox();
    t('badge: 按钮自动让开平台角标', !inter(after, badgeBox), JSON.stringify({ after, badgeBox }));
    t('badge: 悬浮球皮肤也在右边缘时按钮向左让（dx > 0）', Number(await fab.getAttribute('data-fab-dx')) > 0, `dx=${await fab.getAttribute('data-fab-dx')} up=${await fab.getAttribute('data-fab-up')}`);
    // 新位置上没有别的东西挡着，而且没压到游戏里的按钮
    const top = await page.evaluate(() => { const el = document.querySelector('[data-testid="mono-chat-toggle"]'); const r = el.getBoundingClientRect(); const t = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)[0]; return t === el || el.contains(t); });
    t('badge: 新位置上按钮是最上层（可点）', top);
    const roll = await page.locator('[data-testid="mono-roll"]').boundingBox();
    t('badge: 避让后不压住掷骰钮 / 交易钮', !inter(after, roll) && !inter(after, await page.locator('[data-testid="mono-trade-open"]').first().boundingBox().catch(() => null)), JSON.stringify({ after, roll }));
    await fab.click(); // 真实点击（不加 force）
    await page.waitForTimeout(500);
    t('badge: 真实点击信息按钮打开抽屉', (await page.locator('[data-testid="mono-chat-panel"]').count()) === 1);
    const send = await page.locator('[data-testid="mono-chat-send"]').boundingBox();
    const sendTop = await page.evaluate(() => { const el = document.querySelector('[data-testid="mono-chat-send"]'); const r = el.getBoundingClientRect(); const t = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)[0]; return t === el || el.contains(t); });
    t('badge: 抽屉发送键抬到角标上方、没被盖住', !!send && send.y + send.height <= badgeBox.y && sendTop, JSON.stringify({ send, badgeBox }));
    await page.locator('[data-testid="mono-chat-input"]').fill('角标挡不住我');
    await page.locator('[data-testid="mono-chat-send"]').click();
    await page.waitForTimeout(500);
    t('badge: 发送成功', (await page.locator('[data-testid="mono-drawer-log"]').innerText()).includes('角标挡不住我'));
    await shot(page, 'mono-badge-chat');
    await page.locator('[data-testid="mono-chat-close"]').click();
    await page.waitForTimeout(300);
    await shot(page, 'mono-badge-fab');
    t('badge(mono): 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
  // 飞行棋同样验证（新开一个浏览器）
  const second = await boot('badge-ap');
  const page2 = second.page;
  try {
    await openApp(page2, '飞行棋');
    await page2.locator('[data-testid="ap-local-start"]').click();
    await page2.waitForTimeout(1500);
    await injectBadge(page2);
    await page2.waitForTimeout(1500);
    const badgeBox = await page2.locator('#zcode-site-badge').boundingBox();
    const apFab = page2.locator('[data-testid="ap-chat-toggle"]');
    const apBox = await apFab.boundingBox();
    const apDie = await page2.locator('[data-testid="ap-die"]').boundingBox();
    t('badge: 飞行棋按钮让开角标且不压骰子', Number(await apFab.getAttribute('data-fab-dx')) > 0 && !inter(apBox, badgeBox) && !inter(apBox, apDie), JSON.stringify({ apBox, apDie }));
    await apFab.click();
    await page2.waitForTimeout(500);
    t('badge: 飞行棋真实点击打开抽屉', (await page2.locator('[data-testid="ap-chat-panel"]').count()) === 1);
    const apSend = await page2.locator('[data-testid="ap-chat-send"]').boundingBox();
    t('badge: 飞行棋发送键在角标上方', !!apSend && apSend.y + apSend.height <= badgeBox.y, JSON.stringify({ apSend }));
    await shot(page, 'ap-badge-chat');
    t('badge(ap): 页面零报错', second.pageErrors.length === 0, second.pageErrors.slice(0, 3).join('|'));
  } finally { await second.browser.close(); }
}

if (MODE === 'all' || MODE === 'mono') await segMono();
if (MODE === 'all' || MODE === 'ap') await segAp();
if (MODE === 'all' || MODE === 'hub') await segHub();
if (MODE === 'all' || MODE === 'badge') await segBadge();
await db.$disconnect();
console.log(`\n${MODE}: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
