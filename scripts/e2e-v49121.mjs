// v4.9.121 E2E：大富翁——走子逐格动画 + 棋盘冒钱数 + 手动抵押/赎回 + 玩家间交易（单机 AI 答复 / 联机动作）
//              + 抵押斜纹减淡 + 顶栏对手数扣破产
// 用法：node scripts/e2e-v49121.mjs [all | local | online]
// 截图落 /tmp/render/v49121-*.png（临时预览用，不入库）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const PWD = 'Test49121Aa';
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
  try { await page.screenshot({ path: `${SHOT_DIR}/v49121-${name}.png` }); } catch { /* 截图失败不影响断言 */ }
};

async function seedUser(email, name) {
  const salt = randomBytes(8).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email } });
  if (existing) return existing;
  return db.authUser.create({ data: { email, name, password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

async function boot(tag, viewport = { width: 402, height: 874 }, name = '小漾') {
  mkdirSync(SHOT_DIR, { recursive: true });
  const email = `e2e-v49121-${tag}-${RUN}@qq.com`;
  await seedUser(email, name);
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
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
const myCash = (page) => page.locator('[data-testid="mono-me"]').evaluate((e) => Number(e.innerText.match(/(\d[\d,]*)/)?.[1]?.replace(/,/g, '') ?? -1));
/** 我的现金（面板里「你 ¥N」） */
const meCashText = (page) => page.locator('[data-testid="mono-me"] span.tabular-nums').first().innerText();
const railCash = (page, i) => page.locator('[data-testid="mono-seat"]').nth(i).locator('span.tabular-nums').first().innerText();
/** 我的棋子（座位色 rgb(231, 76, 60)）当前所在的格子号 */
const myTokenTile = (page) => page.evaluate(() => {
  const tok = [...document.querySelectorAll('.mono-token')].find((n) => n.style.background === 'rgb(231, 76, 60)');
  if (!tok) return -1;
  const tile = tok.closest('[data-testid^="mono-tile-"]');
  return tile ? Number(tile.getAttribute('data-testid').split('-').pop()) : -1;
});
/** 轮到我能操作（掷骰钮可用 / 交易钮在） */
const waitMyTurn = async (page, maxMs = 25000) => {
  for (let i = 0; i < maxMs / 150; i++) {
    if ((await page.locator('[data-testid="mono-roll"]').count()) > 0 && (await page.locator('[data-testid="mono-roll"]').first().isEnabled().catch(() => false))) return true;
    const yes = page.locator('[data-testid="mono-buy-yes"]');
    if ((await yes.count()) > 0) { await yes.first().click().catch(() => undefined); continue; }
    const pay = page.locator('[data-testid="mono-jail-pay"]');
    if ((await pay.count()) > 0) { await pay.first().click().catch(() => undefined); continue; }
    await page.waitForTimeout(150);
  }
  return false;
};

// ---------------- ① 单机：走子逐格 / 冒数字 / 抵押赎回 / 交易（AI 答复） ----------------
async function segLocal() {
  const { browser, page, pageErrors } = await boot('local');
  try {
    await openApp(page, '大富翁');
    await page.locator('[data-testid="match-size-monopoly-4"]').click();
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1800);
    t('local: 顶栏 4 人桌 3 位对手', (await page.locator('[data-testid="mono-alive"]').innerText()).includes('3 位对手') && !(await page.locator('[data-testid="mono-alive"]').innerText()).includes('破产'));
    t('local: 开局有「交易」钮', (await page.locator('[data-testid="mono-trade-open"]').count()) === 1);

    // ---- 走子逐格：非快进模式掷一次，采样我的棋子位置应出现中间格 ----
    const startTile = await myTokenTile(page);
    await page.locator('[data-testid="mono-roll"]').click();
    const seen = new Set();
    for (let i = 0; i < 40; i++) { const x = await myTokenTile(page); if (x >= 0) seen.add(x); await page.waitForTimeout(30); }
    t('local: 掷骰后棋子逐格走（采样到中间格）', seen.size >= 3, `seen=${[...seen].join(',')} start=${startTile}`);
    await page.waitForTimeout(1200);
    await shot(page, 'after-roll');

    // ---- 买到地 → 冒「-X 买地」----
    let mine = -1;
    for (let step = 0; step < 400 && mine < 0; step++) {
      const yes = page.locator('[data-testid="mono-buy-yes"]');
      if ((await yes.count()) > 0 && (await yes.first().isEnabled().catch(() => false))) {
        const tileName = (await yes.first().innerText()).replace(/[「」]|买下|¥\d+/g, '').trim();
        await yes.first().click().catch(() => undefined);
        await page.waitForTimeout(200);
        const floats = await page.locator('[data-testid="mono-float"]').allInnerTexts();
        t('local: 买地后棋盘冒「-X 买地」', floats.some((f) => /^-\d+ 买地$/.test(f)), floats.join('|'));
        await shot(page, 'float-buy');
        mine = await page.evaluate((nm) => {
          const el = [...document.querySelectorAll('[data-testid^="mono-tile-"]')].find((n) => n.innerText.includes(nm));
          return el ? Number(el.getAttribute('data-testid').split('-').pop()) : -1;
        }, tileName);
        continue;
      }
      const no = page.locator('[data-testid="mono-buy-no"]');
      if ((await no.count()) > 0) { await no.first().click().catch(() => undefined); continue; }
      if ((await page.locator('[data-testid="mono-roll"]').count()) > 0 && (await page.locator('[data-testid="mono-roll"]').first().isEnabled().catch(() => false))) { await page.locator('[data-testid="mono-roll"]').first().click().catch(() => undefined); await page.waitForTimeout(1800); continue; }
      await page.waitForTimeout(150);
    }
    t('local: 我买到了地', mine >= 0, `tile=${mine}`);
    if (mine < 0) { await browser.close(); return; }

    // ---- 轮到我 → 详情卡里抵押 / 赎回 ----
    t('local: 等到我的回合', await waitMyTurn(page));
    await page.locator('[data-testid="mono-tile-1"]').click();
    await page.waitForTimeout(300);
    t('local: 别人的/无主地详情卡没有抵押钮', (await page.locator('[data-testid="mono-mortgage"]').count()) === 0);
    await page.getByRole('button', { name: '知道了' }).click();
    await page.locator(`[data-testid="mono-tile-${mine}"]`).click();
    await page.waitForTimeout(300);
    const mortBtn = page.locator('[data-testid="mono-mortgage"]');
    t('local: 我的地详情卡有抵押钮', (await mortBtn.count()) === 1);
    const sheetText = await page.locator('[data-testid="mono-tile-sheet"]').innerText({ timeout: 4000 }).catch(() => '');
    if (!sheetText) { await shot(page, 'sheet-lost'); console.error('sheet lost; pageErrors:', pageErrors.slice(0, 3).join(' | '), 'alive:', await page.locator('[data-testid="mono-alive"]').innerText().catch(() => '?')); }
    t('local: 详情卡保持打开', !!sheetText);
    const price = Number((sheetText.match(/标价 ¥(\d+)/) ?? [])[1] ?? 0);
    const cash0 = await meCashText(page);
    await shot(page, 'sheet-mortgage');
    const mortDisabled = await mortBtn.isDisabled();
    if (mortDisabled) console.error('mortgage disabled; hint:', await page.locator('[data-testid="mono-mortgage-hint"]').innerText().catch(() => '?'), 'alive:', await page.locator('[data-testid="mono-alive"]').innerText().catch(() => '?'));
    t('local: 轮到我时抵押钮可点', !mortDisabled, await page.locator('[data-testid="mono-mortgage-hint"]').innerText().catch(() => '?'));
    await mortBtn.click({ force: true }); // 全局语音助手皮肤会盖住弹层右侧（v4.9.125 实测），这里只验证抵押流程
    await page.waitForTimeout(400);
    const m = Number(await meCashText(page));
    t('local: 抵押后现金 + 标价一半', m === Number(cash0) + Math.floor(price / 2), `cash0=${cash0.slice(0, 30)} m=${m} price=${price}`);
    t('local: 抵押后格子有斜纹层', (await page.locator(`[data-testid="mono-tile-${mine}"] .mono-mortgaged`).count()) === 1);
    t('local: 详情卡变成赎回钮', (await page.locator('[data-testid="mono-unmortgage"]').count()) === 1);
    await shot(page, 'sheet-unmortgage');
    await page.locator('[data-testid="mono-unmortgage"]').click({ force: true });
    await page.waitForTimeout(400);
    t('local: 赎回后斜纹消失', (await page.locator(`[data-testid="mono-tile-${mine}"] .mono-mortgaged`).count()) === 0);
    await page.getByRole('button', { name: '知道了' }).click();
    await page.waitForTimeout(200);

    // ---- 交易：白送对手 50 → AI 必接 ----
    await page.locator('[data-testid="mono-trade-open"]').click();
    await page.waitForTimeout(400);
    t('local: 交易面板打开', (await page.locator('[data-testid="mono-trade-sheet"]').count()) === 1);
    await page.locator('[data-testid="mono-trade-give-cash"]').locator('xpath=..').getByRole('button', { name: '增加现金' }).click();
    t('local: 现金步进 +50', (await page.locator('[data-testid="mono-trade-give-cash"]').innerText()).includes('50'));
    const hint = await page.locator('[data-testid="mono-trade-hint"]').innerText();
    t('local: 提示「让利」', hint.includes('让利'), hint);
    await shot(page, 'trade-sheet');
    const cashA = Number(await meCashText(page));
    const railA = Number(await railCash(page, 0));
    await page.locator('[data-testid="mono-trade-send"]').click();
    await page.waitForTimeout(250);
    t('local: 发起后显示等对方答复', (await page.locator('[data-testid="mono-trade-wait"]').count()) === 1);
    await shot(page, 'trade-wait');
    let log = '';
    for (let i = 0; i < 30; i++) { await page.waitForTimeout(300); log = await page.locator('[data-testid="mono-last-event"]').innerText().catch(() => ''); if (log.includes('接受') || log.includes('拒绝')) break; }
    await page.waitForTimeout(400);
    const cashB = Number(await meCashText(page));
    const railB = Number(await railCash(page, 0));
    t('local: AI 接受白送 50 的交易（日志）', log.includes('接受了交易'), log.slice(0, 80));
    t('local: 我 -50 对手 +50', cashB === cashA - 50 && railB === railA + 50, `me ${cashA}->${cashB} ai ${railA}->${railB}`);
    t('local: 交易完成后恢复掷骰钮', (await page.locator('[data-testid="mono-trade-wait"]').count()) === 0 && (await page.locator('[data-testid="mono-roll"]').count()) === 1);

    // ---- 发起后收回 ----
    await page.locator('[data-testid="mono-trade-open"]').click();
    await page.waitForTimeout(300);
    await page.locator('[data-testid="mono-trade-give-cash"]').locator('xpath=..').getByRole('button', { name: '增加现金' }).click();
    await page.locator('[data-testid="mono-trade-send"]').click();
    await page.waitForTimeout(200);
    if ((await page.locator('[data-testid="mono-trade-wait"]').count()) === 1) {
      await page.locator('[data-testid="mono-trade-cancel"]').click();
      await page.waitForTimeout(300);
      t('local: 收回后恢复掷骰钮', (await page.locator('[data-testid="mono-roll"]').count()) === 1);
    } else { t('local: 收回后恢复掷骰钮（AI 已抢先答复，跳过）', true); }
    t('local: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ---------------- ② 联机：交易 / 抵押动作走服务端（我 + 1 个 AI 的 2 人桌） ----------------
async function segOnline() {
  const { browser, page, pageErrors } = await boot('online');
  try {
    await openApp(page, '大富翁');
    await page.locator('[data-testid="match-size-monopoly-2"]').click();
    await page.locator('[data-testid="mono-online-create"]').click();
    await page.waitForTimeout(1200);
    await page.locator('[data-testid="mono-online-start"]').click();
    await page.waitForTimeout(3000);
    t('online: 2 人桌开局', (await page.locator('[data-testid^="mono-tile-"]').count()) === 40);
    // 非法抵押（不是我的地）→ 服务端拒绝 → 吐司
    const r = await page.evaluate(async () => {
      const room = await (await fetch('/api/online/game')).json();
      const me = room.room.members.find((m) => m.isMe);
      const res = await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'monoMortgage', roomId: room.room.id, memberRowId: me.id, tile: 1 }) });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    });
    t('online: 服务端拒绝抵押不是自己的地', r.status >= 400 || r.body?.error, JSON.stringify(r).slice(0, 120));
    // 轮到我 → 交易白送 AI 50：我的浏览器代 AI 答复（monoTradeAnswer 动作）
    if (!(await page.locator('[data-testid="mono-trade-open"]').count())) {
      for (let i = 0; i < 60 && !(await page.locator('[data-testid="mono-trade-open"]').count()); i++) { await page.waitForTimeout(500); }
    }
    t('online: 轮到我有交易钮', (await page.locator('[data-testid="mono-trade-open"]').count()) === 1);
    await page.locator('[data-testid="mono-trade-open"]').click();
    await page.waitForTimeout(400);
    await page.locator('[data-testid="mono-trade-give-cash"]').locator('xpath=..').getByRole('button', { name: '增加现金' }).click();
    const cashA = Number(await meCashText(page));
    await page.locator('[data-testid="mono-trade-send"]').click();
    let log = '';
    for (let i = 0; i < 30; i++) { await page.waitForTimeout(300); log = await page.locator('[data-testid="mono-last-event"]').innerText().catch(() => ''); if (log.includes('接受') || log.includes('拒绝')) break; }
    const cashB = Number(await meCashText(page));
    t('online: 交易经服务端成局（我 -50）', log.includes('接受了交易') && cashB === cashA - 50, `${log.slice(0, 60)} ${cashA}->${cashB}`);
    t('online: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
    await page.evaluate(async () => { const r = await (await fetch('/api/online/game')).json(); if (r.room) await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'leave', roomId: r.room.id }) }); }).catch(() => undefined);
  } finally { await browser.close(); }
}

if (MODE === 'all' || MODE === 'local') await segLocal();
if (MODE === 'all' || MODE === 'online') await segOnline();
await db.$disconnect();
console.log(`\n${MODE}: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
