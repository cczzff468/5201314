// v4.9.119 E2E：联机房按所选人数补 AI + 快进 + 排队人数实时显示 + 座位栏跟随 + 格子详情卡 +
//              资产排行 + 卧底最低 3 人 + 主题路人池 + 桌宠半透明 + 矮屏折叠聊天
// 用法：node scripts/e2e-v49119.mjs <mode>  lobby | mono | queues | rail | short | liar | uc | all
// 截图落 /tmp/render/v49119-*.png（临时预览用，不入库）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const PWD = 'Test49119Aa';
const RUN = Date.now().toString(36);
const SHOT_DIR = '/tmp/render';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};
const shot = async (page, name) => {
  try { await page.screenshot({ path: `${SHOT_DIR}/v49119-${name}.png` }); } catch { /* 截图失败不影响断言 */ }
};

async function seedUser(email, name) {
  const salt = randomBytes(8).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email } });
  if (existing) return existing;
  return db.authUser.create({ data: { email, name, password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

/** 建一个登录态页面（viewport 可定制） */
async function boot(tag, viewport = { width: 402, height: 874 }, name = '小漾') {
  mkdirSync(SHOT_DIR, { recursive: true });
  const email = `e2e-v49119-${tag}-${RUN}@qq.com`;
  await seedUser(email, name);
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  let ok = false;
  for (let i = 0; i < 6 && !ok; i++) {
    try {
      ok = await page.evaluate(async ([a, p]) => (await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: a, password: p }) })).ok, [email, PWD]);
    } catch { await page.waitForTimeout(2500); }
  }
  t(`${tag}: 登录`, ok);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2800);
  return { browser, page, pageErrors };
}

async function cleanupActiveRoom(page) {
  await page.evaluate(async () => {
    try {
      const r = await (await fetch('/api/online/game')).json();
      if (r.room && r.room.status !== 'ended') {
        await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'leave', roomId: r.room.id }) });
      }
      await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancelMatch', kind: 'drawguess' }) });
    } catch { /* 无房或已散 */ }
  }).catch(() => undefined);
  try { await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2600); } catch { /* 忽略 */ }
}

async function unlock(page) {
  // 上滑手势按视口高度取坐标（矮屏 667 时 700 已在屏幕外，手势会落空）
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
/** 排队标记文案（元素不存在立即返回空串，不等待） */
const badgeText = async (page, sel) => (await page.locator(sel).count()) > 0 ? page.locator(sel).innerText().catch(() => '') : '';
const myRoom = (page) => page.evaluate(async () => { const r = await (await fetch('/api/online/game')).json(); return r.room ? { id: r.room.id, members: r.room.members.length, kind: r.room.kind, status: r.room.status } : null; }).catch(() => null);
const leaveRoom = (page) => page.evaluate(async () => { const r = await (await fetch('/api/online/game')).json(); if (r.room) await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'leave', roomId: r.room.id }) }); }).catch(() => undefined);

const MONO_THEMED = ['银行家老周', '拆迁户丽姐', '算账阿宝', '赌狗小马', '包租婆金姨', '地皮大王', '谨慎温总', '手气王'];
const LIAR_THEMED = ['酒吧老板', '神秘赌客', '醉醺醺诗人', '酒馆老板娘', '老兵张', '流浪赌客', '酒保小柯', '赌场发牌员'];

// ---------------- ① 联机房「开始对局」按所选人数补 AI（大富翁 + 骗子酒馆） ----------------
async function segLobby() {
  const { browser, page, pageErrors } = await boot('lobby');
  try {
    for (const [app, kind, createId, startId] of [['大富翁', 'monopoly', 'mono-online-create', 'mono-online-start'], ['骗子酒馆', 'liarbar', 'lb-online-create', 'lb-online-start']]) {
      await openApp(page, app);
      await page.locator(`[data-testid="match-size-${kind}-6"]`).click();
      await page.locator(`[data-testid="${createId}"]`).click();
      await page.waitForTimeout(1500);
      const label = await page.locator(`[data-testid="${startId}"]`).innerText();
      t(`lobby: ${app} 开局按钮提示「补到 6 人桌」`, label.includes('补到 6 人桌'), label);
      await page.locator(`[data-testid="${startId}"]`).click();
      await page.waitForTimeout(2500);
      const room = await myRoom(page);
      t(`lobby: ${app} 一个人开局补到 6 人`, !!room && room.members === 6 && room.kind === kind && room.status === 'playing', JSON.stringify(room));
      await shot(page, `lobby-${kind}-6p`);
      await leaveRoom(page);
      await page.waitForTimeout(1200);
      await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2500);
    }
    t('lobby: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ---------------- ② 大富翁单机：快进 / 主题池 / 格子详情卡 / 资产排行 / 桌宠半透明 ----------------
async function segMono() {
  const { browser, page, pageErrors } = await boot('mono');
  try {
    // 桌宠透明度：对局中封顶 0.28；回桌面恢复（基线放在测完之后量——桌面球有入场动画，刚解锁时实例还没挂上）
    // 多个球共用同一皮肤层：取所有实例里的最大透明度（可见的那只）
    // 皮肤层根节点（data-testid）的第一个子 span 是透明度包裹层；多个球共用同一皮肤层时取最大值
    const petOpacity = () => page.evaluate(() => { const els = [...document.querySelectorAll('[data-testid="float-ball-whale-skin"]')]; const ops = els.map((el) => Number(el.firstElementChild?.style?.opacity)).filter((n) => Number.isFinite(n)); return ops.length ? Math.max(...ops) : null; });
    await openApp(page, '大富翁');
    const inGameOp = await petOpacity();
    t('mono: 大富翁里桌宠半透明（=0.28）', inGameOp !== null && Math.abs(inGameOp - 0.28) < 0.01, `op=${inGameOp}`);
    await page.locator('[data-testid="match-size-monopoly-6"]').click();
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1500);
    // 快进开关（桌面顶栏；开局页没有）
    await page.locator('[data-testid="mono-fast"]').click();
    await page.waitForTimeout(200);
    t('mono: 快进开关按下态', (await page.locator('[data-testid="mono-fast"]').getAttribute('aria-pressed')) === 'true');
    const names = await page.locator('[data-testid="mono-seat"]').allInnerTexts();
    t('mono: 6 人桌 5 位对手', names.length === 5, `n=${names.length}`);
    const themed = names.filter((n) => MONO_THEMED.some((nm) => n.includes(nm))).length;
    t('mono: 对手来自地产商主题池（≥4/5）', themed >= 4, `themed=${themed} ${names.map((n) => n.split('\n')[0]).join('/')}`);
    // 快进下 AI 节奏：我掷骰后，5 位 AI 走完一轮让掷骰钮重新可点（非快进 6 人桌约 15~25 秒，快进 < 9 秒）；
    // 双骰会再掷一次（还是我的回合，AI 没动）→ 以「见过别人行动又轮回我」计一轮，最多试 3 轮
    const rollBtn = page.locator('[data-testid="mono-roll"]');
    const seen = new Set();
    let roundSec = -1;
    for (let round = 0; round < 3 && roundSec < 0; round++) {
      for (let i = 0; i < 20; i++) { if ((await rollBtn.count()) > 0 && (await rollBtn.first().isEnabled().catch(() => false))) { await rollBtn.first().click().catch(() => undefined); break; } await page.waitForTimeout(250); }
      const t0 = Date.now();
      let sawOtherTurn = false;
      for (let i = 0; i < 70; i++) {
        await page.waitForTimeout(200);
        const txt = await page.locator('[data-testid="mono-last-event"]').innerText().catch(() => '');
        if (txt) seen.add(txt);
        const yes = page.locator('[data-testid="mono-buy-yes"]');
        if ((await yes.count()) > 0) { await yes.first().click().catch(() => undefined); continue; }
        const no = page.locator('[data-testid="mono-buy-no"]');
        if ((await no.count()) > 0) { await no.first().click().catch(() => undefined); continue; }
        const mine = (await rollBtn.count()) > 0 && (await rollBtn.first().isEnabled().catch(() => false));
        if (!mine) sawOtherTurn = true;
        if (sawOtherTurn && mine) { roundSec = (Date.now() - t0) / 1000; break; }
      }
    }
    t('mono: 快进下 5 位 AI 一轮 < 9 秒', roundSec > 0 && roundSec < 9, `sec=${roundSec.toFixed(1)}`);
    t('mono: 期间事件在滚动（≥4 条不同）', seen.size >= 4, `distinct=${seen.size}`);    // 资产排行
    // v4.9.122 机主令删除了中央资产排行 / 标题牌 / 事件日志，换成可爱小城插画
    t('mono: 中央已无资产排行（v4.9.122）', (await page.locator('[data-testid="mono-rank"]').count()) === 0);
    t('mono: 中央小城插画已删除（v4.9.125 机主令）', (await page.locator('[data-testid="mono-center"] .mono-town').count()) === 0);
    await shot(page, 'mono-local-6p-fast');
    // 格子详情卡：无主地皮（v4.9.126 棋盘变高后 1 号格在全局语音助手球下面，改点 3 号苏州）
    await page.locator('[data-testid="mono-tile-3"]').click();
    await page.waitForTimeout(400);
    const sheet = await page.locator('[data-testid="mono-tile-sheet"]').innerText().catch(() => '');
    t('mono: 点格子弹详情卡（租金表 + 无主 + 抵押价）', sheet.includes('租金') && sheet.includes('无主') && sheet.includes('抵押') && sheet.includes('建房'), sheet.slice(0, 120));
    await shot(page, 'mono-tile-sheet');
    await page.getByRole('button', { name: '知道了' }).click();
    await page.waitForTimeout(250);
    t('mono: 详情卡可关', (await page.locator('[data-testid="mono-tile-sheet"]').count()) === 0);
    // 车站 / 机会格
    await page.locator('[data-testid="mono-tile-5"]').click();
    await page.waitForTimeout(300);
    const st = await page.locator('[data-testid="mono-tile-sheet"]').innerText().catch(() => '');
    t('mono: 车站卡（按站数租金）', st.includes('车站') && st.includes('200'), st.slice(0, 80));
    await page.getByRole('button', { name: '知道了' }).click();
    await page.locator('[data-testid="mono-tile-7"]').click();
    await page.waitForTimeout(300);
    const ch = await page.locator('[data-testid="mono-tile-sheet"]').innerText().catch(() => '');
    t('mono: 机会卡（说明文字）', ch.includes('机会') && ch.includes('机会卡'), ch.slice(0, 80));
    await page.getByRole('button', { name: '知道了' }).click();
    // 回桌面：桌宠透明度恢复（不再封顶）
    await page.locator('[data-testid="mono-back"]').click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: '大富翁，点按返回主界面' }).click();
    await page.waitForTimeout(1500);
    const homeOp = await petOpacity();
    t('mono: 回桌面桌宠透明度恢复（>0.28）', homeOp !== null && homeOp > 0.28, `op=${homeOp}`);
    t('mono: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ---------------- ③ 排队人数实时显示 + 浮层实时人数（两个用户，你画我猜） ----------------
async function segQueues() {
  // 两个用户都先登录进好 App（A 入队 15s 后会带上当时在队里的 B 自动成局，所以后面的动作要快）
  const b = await boot('qb', undefined, '乙');
  const a = await boot('qa', undefined, '甲');
  try {
    await openApp(b.page, '你画我猜');
    await openApp(a.page, '你画我猜');
    // A：选 6 人档入队（浮层常驻）
    await a.page.locator('[data-testid="match-size-drawguess-6"]').click();
    await a.page.getByText('匹配陌生人', { exact: false }).first().click();
    await a.page.waitForTimeout(600);
    t('queues: A 浮层打开', (await a.page.locator('body').innerText()).includes('正在匹配'));
    // B：人数选择器上 6 人档显示「1 等」
    let badge = '';
    for (let i = 0; i < 14 && !badge; i++) { await b.page.waitForTimeout(500); badge = await badgeText(b.page, '[data-testid="match-size-drawguess-6-waiting"]'); }
    t('queues: B 选择器 6 人档显示排队人数', badge.includes('1'), `badge=${badge}`);
    t('queues: B 选择器 3 人档无排队标记', (await b.page.locator('[data-testid="match-size-drawguess-3-waiting"]').count()) === 0);
    await shot(b.page, 'dg-picker-queues');
    // B 也选 6 人档 → 两人在队 → B 浮层「匹配池已有 2 人」（6 人档差 4 人不成局）
    await b.page.locator('[data-testid="match-size-drawguess-6"]').click();
    await b.page.getByText('匹配陌生人', { exact: false }).first().click();
    let body = '';
    for (let i = 0; i < 14 && !body.includes('2 人'); i++) { await b.page.waitForTimeout(500); body = await b.page.locator('body').innerText().catch(() => ''); }
    t('queues: B 浮层实时「匹配池已有 2 人」+ 还差 4 人', body.includes('匹配池已有 2 人') && body.includes('还差 4 人'), body.slice(0, 160));
    await shot(b.page, 'dg-overlay-live');
    await b.page.getByRole('button', { name: '取消匹配' }).click({ timeout: 5000 }).catch(() => undefined);
    await b.page.waitForTimeout(600);
    // A 的选择器（浮层下面）每 5s 轮询：B 取消后应回落「1 等」
    let badge2 = 'x';
    for (let i = 0; i < 16 && !(badge2 === '' || badge2.includes('1')); i++) { await b.page.waitForTimeout(500); badge2 = await badgeText(a.page, '[data-testid="match-size-drawguess-6-waiting"]'); }
    t('queues: B 取消后 A 端排队数回落 1', badge2 === '' || badge2.includes('1'), `badge=${badge2}`);
    await a.page.getByRole('button', { name: '取消匹配' }).click().catch(() => undefined);
    t('queues: A 零报错', a.pageErrors.length === 0, a.pageErrors.slice(0, 2).join('|'));
    t('queues: B 零报错', b.pageErrors.length === 0, b.pageErrors.slice(0, 2).join('|'));
  } finally { await a.browser.close(); await b.browser.close(); }
}

// ---------------- ④ 座位栏跟随（9 人桌快进） ----------------
async function segRail() {
  const { browser, page, pageErrors } = await boot('rail');
  try {
    await openApp(page, '大富翁');
    await page.locator('[data-testid="match-size-monopoly-custom"]').click();
    await page.locator('[data-testid="match-size-monopoly-plus"]').click();
    await page.locator('[data-testid="match-size-monopoly-plus"]').click();
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1500);
    await page.locator('[data-testid="mono-fast"]').click();
    t('rail: 9 人桌 8 位对手（v4.9.124 分到棋盘四角）', (await page.locator('[data-testid="mono-seat"]').count()) === 8);
    const perCorner = await page.evaluate(() => [...document.querySelectorAll('[data-testid="mono-corner"]')].map((el) => el.querySelectorAll('[data-testid="mono-seat"]').length));
    t('rail: 8 位对手分到四角、每角不超过 3 张', perCorner.length === 4 && perCorner.reduce((a, b) => a + b, 0) === 8 && Math.max(...perCorner) <= 3, JSON.stringify(perCorner));
    // 开局是我的回合（AI 要等我走）。掷一次后等 AI 一轮走完、掷骰钮重新可点，座位栏应已滚到右侧；
    // 双骰会再掷一次（还是我的回合，座位栏不动）→ 最多试 4 轮
    const rollBtn = page.locator('[data-testid="mono-roll"]');
    let railSl = 0;
    let rolled = 0;
    for (let round = 0; round < 4 && railSl <= 0; round++) {
      for (let i = 0; i < 20; i++) { if ((await rollBtn.count()) > 0 && (await rollBtn.first().isEnabled().catch(() => false))) { await rollBtn.first().click().catch(() => undefined); rolled++; break; } await page.waitForTimeout(250); }
      let sawOtherTurn = false;
      for (let i = 0; i < 70; i++) {
        await page.waitForTimeout(200);
        const yes = page.locator('[data-testid="mono-buy-yes"]');
        if ((await yes.count()) > 0) { await yes.first().click().catch(() => undefined); continue; }
        const no = page.locator('[data-testid="mono-buy-no"]');
        if ((await no.count()) > 0) { await no.first().click().catch(() => undefined); continue; }
        const mine = (await rollBtn.count()) > 0 && (await rollBtn.first().isEnabled().catch(() => false));
        if (!mine) sawOtherTurn = true;
        if (sawOtherTurn && mine) break;
      }
      await page.waitForTimeout(400);
      railSl = await page.evaluate(() => document.querySelectorAll('[data-testid="mono-seat"]').length);
    }
    t('rail: AI 一轮走完后座位仍在四角', rolled > 0 && railSl === 8, `rolled=${rolled} seats=${railSl}`);
    await shot(page, 'mono-rail-9p-follow');
    t('rail: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ---------------- ⑤ 矮屏（667 高）默认折叠聊天抽屉 ----------------
async function segShort() {
  const { browser, page, pageErrors } = await boot('short', { width: 375, height: 667 });
  try {
    await openApp(page, '大富翁');
    await page.locator('[data-testid="mono-match"]').click({ force: true });
    await page.waitForTimeout(1500);
    t('short: 矮屏聊天抽屉默认收起', (await page.locator('[data-testid="mono-drawer-log"]').count()) === 0);
    t('short: 聊天开关在', (await page.locator('[data-testid="mono-chat-toggle"]').count()) === 1);
    const roll = await page.evaluate(() => { const r = document.querySelector('[data-testid="mono-roll"]'); if (!r) return null; const b = r.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; });
    t('short: 掷骰钮一屏可见', !!roll && roll.bottom <= 667 && roll.top > 0, JSON.stringify(roll));
    await shot(page, 'mono-short-667');
    await page.locator('[data-testid="mono-chat-toggle"]').click({ force: true });
    await page.waitForTimeout(250);
    t('short: 点开关可展开聊天（右侧抽屉）', (await page.locator('[data-testid="mono-drawer-log"]').count()) === 1);
    t('short: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ---------------- ⑥ 骗子酒馆：主题池 + 快进 ----------------
async function segLiar() {
  const { browser, page, pageErrors } = await boot('liar');
  try {
    await openApp(page, '骗子酒馆');
    await page.locator('[data-testid="match-size-liarbar-6"]').click();
    await page.locator('[data-testid="lb-match"]').click();
    await page.waitForTimeout(1600);
    t('liar: 开局成功（第 1 局）', (await page.locator('body').innerText()).includes('第 1 局'));
    await page.locator('[data-testid="lb-fast"]').click();
    await page.waitForTimeout(150);
    t('liar: 快进开关按下态', (await page.locator('[data-testid="lb-fast"]').getAttribute('aria-pressed')) === 'true');
    // 座位卡首行是无头像时的首字占位，主题名要拿整卡文本比对
    const names = await page.locator('[data-testid="lb-rail"] > div').allInnerTexts();
    const themed = names.filter((n) => LIAR_THEMED.some((nm) => n.includes(nm))).length;
    t('liar: 6 人桌 5 位对手来自酒馆客主题池（≥4/5）', names.length === 5 && themed >= 4, `themed=${themed} ${names.join('/')}`);
    await shot(page, 'liar-local-6p-fast');
    t('liar: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ---------------- ⑦ 谁是卧底：最低 3 人 ----------------
async function segUc() {
  const { browser, page, pageErrors } = await boot('uc');
  try {
    await openApp(page, '谁是卧底');
    t('uc: 档位无 2 人', (await page.locator('[data-testid="match-size-undercover-2"]').count()) === 0);
    let chipsOk = true;
    for (const n of ['3', '4', '5', '6']) if ((await page.locator(`[data-testid="match-size-undercover-${n}"]`).count()) !== 1) chipsOk = false;
    t('uc: 档位有 3~6 人', chipsOk);
    // 服务端：size=2 被夹回 3（直接打接口）
    const api = await page.evaluate(async () => { const r = await (await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'match', kind: 'undercover', size: 2 }) })).json(); await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancelMatch', kind: 'undercover' }) }); return { ok: r.ok !== false, size: r.size, queued: r.queued }; }).catch(() => null);
    t('uc: size=2 服务端夹回 3', !!api && api.queued && api.size === 3, JSON.stringify(api));
    await shot(page, 'uc-home-min3');
    t('uc: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

const mode = process.argv[2] || 'all';
const segs = { lobby: segLobby, mono: segMono, queues: segQueues, rail: segRail, short: segShort, liar: segLiar, uc: segUc };
for (const [name, fn] of Object.entries(segs)) {
  if (mode !== name && mode !== 'all') continue;
  console.log(`--- seg${name}`);
  await fn().catch((e) => console.error(`seg${name} crashed`, e));
  await db.gameRoom.updateMany({ where: { status: { in: ['waiting', 'playing'] } }, data: { status: 'ended', resultJson: JSON.stringify({ interrupted: true }) } }).catch(() => undefined);
}
console.log(`\n===> v49119 ${mode}: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
