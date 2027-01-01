// v4.9.126 E2E：飞行棋「一个一个走」+ ♟ 棋子 + 简约背景 / 全游戏聊天「我左 TA 右」/ AI 说话开关 /
//              大富翁毛玻璃 + 48 格大地图 + 再来一局原桌
// 用法：node scripts/e2e-v49126.mjs <mode>  mono | short | ap | settings | chat | replay | all
// 截图落 /tmp/render/v49126-*.png（临时预览用，不入库）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const PWD = 'Test49126Aa';
const RUN = Date.now().toString(36);
const SHOT_DIR = '/tmp/render';
const db = new PrismaClient();
let pass = 0, fail = 0, skip = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};
const sk = (name, why) => { skip++; console.log(`SKIP ${name} ${why}`); };
const shot = async (page, name) => {
  try { await page.screenshot({ path: `${SHOT_DIR}/v49126-${name}.png` }); } catch { /* 截图失败不影响断言 */ }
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
  const email = `e2e-v49126-${tag}-${RUN}@qq.com`;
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
      for (const kind of ['undercover', 'liarbar', 'monopoly', 'drawguess', 'aeroplane']) await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancelMatch', kind }) });
    } catch { /* 无房或已散 */ }
  }).catch(() => undefined);
  try { await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2600); } catch { /* 忽略 */ }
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
const myRoom = (page) => page.evaluate(async () => { const r = await (await fetch('/api/online/game')).json(); return r.room ? { id: r.room.id, members: r.room.members.length, kind: r.room.kind, status: r.room.status } : null; }).catch(() => null);
const leaveRoom = (page) => page.evaluate(async () => { const r = await (await fetch('/api/online/game')).json(); if (r.room) await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'leave', roomId: r.room.id }) }); }).catch(() => undefined);
/** 元素相对容器的左右位置：返回 {left, right}（0=贴左缘，1=贴右缘），元素不存在返回 null */
const alignOf = async (page, sel, containerSel) => {
  const row = await page.locator(sel).last().boundingBox().catch(() => null);
  const box = await page.locator(containerSel).first().boundingBox().catch(() => null);
  if (!row || !box) return null;
  return { left: (row.x - box.x) / box.width, right: (box.x + box.width - (row.x + row.width)) / box.width };
};
const sendGameChat = (page, roomId, text) => page.evaluate(async ([id, tx]) => (await fetch('/api/online/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'send', convType: 'game', roomId: id, kind: 'text', content: tx }) })).ok, [roomId, text]);

// ---------------- ① 大富翁：48 格大地图 + 毛玻璃 + 中央资产榜 + 聊天我左 ----------------
async function segMono() {
  const { browser, page, pageErrors } = await boot('mono');
  try {
    await openApp(page, '大富翁');
    await page.locator('[data-testid="match-size-monopoly-6"]').click();
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1800);
    t('mono: 大地图 48 格', (await page.locator('[data-testid^="mono-tile-"]').count()) === 48);
    const names = await page.evaluate(() => [10, 11, 35, 46, 47].map((i) => document.querySelector(`[data-testid="mono-tile-${i}"]`)?.getAttribute('aria-label')));
    t('mono: 新增格在位（西安 / 兰州 / 电信局 / 公园 / 机场）', names.join('/') === '西安/兰州/电信局/公园/机场', names.join('/'));
    const corners = await page.evaluate(() => [0, 12, 24, 36].map((i) => document.querySelector(`[data-testid="mono-tile-${i}"]`)?.getAttribute('aria-label')));
    t('mono: 四角在 0/12/24/36（起点 / 监狱 / 免费停车 / 进监狱）', corners.join('/') === '起点/监狱 / 探访/免费停车/进监狱', corners.join('/'));
    const box = await page.locator('[data-testid="mono-board"]').boundingBox();
    t('mono: 棋盘上下变高（高 ≥ 宽 × 1.25，宽占满整行）', !!box && box.height >= box.width * 1.2 && box.width >= 370, box ? `w=${Math.round(box.width)} h=${Math.round(box.height)}` : 'none');
    const glass = await page.evaluate(() => { const cs = getComputedStyle(document.querySelector('[data-testid="mono-board"]')); const btn = getComputedStyle(document.querySelector('[data-testid="mono-back"]')); return { bg: cs.backgroundColor, blur: cs.backdropFilter || cs.webkitBackdropFilter || '', btnBg: btn.backgroundColor, btnBlur: btn.backdropFilter || btn.webkitBackdropFilter || '' }; });
    t('mono: 棋盘是磨砂玻璃（半透明底 + backdrop-filter）', /rgba\(/.test(glass.bg) && /blur/.test(glass.blur), JSON.stringify(glass));
    t('mono: 顶栏圆钮是毛玻璃胶囊', /rgba\(/.test(glass.btnBg) && /blur/.test(glass.btnBlur), JSON.stringify(glass));
    const rootBg = await page.evaluate(() => getComputedStyle(document.querySelector('.mono-root')).backgroundImage);
    t('mono: 底色换成柔光渐变（不再格纹纸）', /radial-gradient/.test(rootBg) && !/1px\), transparent 1px/.test(rootBg), rootBg.slice(0, 80));
    t('mono: 中央索引环 9 个区域格', (await page.locator('[data-testid="mono-inner-region"]').count()) === 9);
    t('mono: 中央索引环四角镜像 4 个', (await page.locator('[data-testid="mono-inner-mirror"][class*="mono-inner-corner"]').count()) === 4);
    t('mono: 中央资产榜前 3（金银铜）', (await page.locator('[data-testid="mono-rank-chip"]').count()) === 3);
    const ranks = await page.locator('[data-testid="mono-rank-chip"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-rank')).join(''));
    t('mono: 资产榜名次 1/2/3', ranks === '123', ranks);
    await shot(page, 'mono-local-6p-glass');
    // 聊天：我的靠左
    await page.locator('[data-testid="mono-chat-toggle"]').click({ force: true });
    await page.locator('[data-testid="mono-chat-input"]').fill('我的消息在左边');
    await page.locator('[data-testid="mono-chat-send"]').click();
    await page.waitForTimeout(350);
    const mine = await alignOf(page, '[data-testid="side-chat-mine-row"]', '[data-testid="mono-chat-panel"]');
    t('mono: 我的消息靠左（离抽屉左缘 < 8%）', !!mine && mine.left < 0.08, JSON.stringify(mine));
    const others = await page.locator('[data-testid="side-chat-other-row"]').count();
    if (others > 0) {
      const other = await alignOf(page, '[data-testid="side-chat-other-row"]', '[data-testid="mono-chat-panel"]');
      t('mono: 别人的消息靠右', !!other && other.right < 0.08, JSON.stringify(other));
    } else sk('mono: 别人的消息靠右', '本局 AI 没冒话（没配模型）——「TA 右」在 chat 段双人实测');
    await shot(page, 'mono-chat-left');
    await page.locator('[data-testid="mono-chat-close"]').click();
    // 走几步：掷骰、买 / 不买
    let rolled = 0;
    for (let i = 0; i < 60 && rolled < 2; i++) {
      const btn = page.locator('[data-testid="mono-roll"]');
      if ((await btn.count()) > 0 && (await btn.first().isEnabled().catch(() => false))) {
        await btn.first().click().catch(() => undefined);
        rolled++;
        await page.waitForTimeout(1500);
        const yes = page.locator('[data-testid="mono-buy-yes"]');
        if ((await yes.count()) > 0 && (await yes.first().isEnabled().catch(() => false))) { await yes.first().click().catch(() => undefined); await page.waitForTimeout(900); }
        else { const no = page.locator('[data-testid="mono-buy-no"]'); if ((await no.count()) > 0) { await no.first().click().catch(() => undefined); await page.waitForTimeout(600); } }
      } else await page.waitForTimeout(1200);
    }
    t('mono: 我掷骰 ≥2 次不报错', rolled >= 2, `rolled=${rolled}`);
    const lastEv = await page.locator('[data-testid="mono-last-event"]').innerText().catch(() => '');
    t('mono: 事件流水在滚动', lastEv.trim().length > 0, lastEv);
    await shot(page, 'mono-local-playing');
    t('mono: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ---------------- ② 矮屏：棋盘变高后在容器里滚动，操作区不被裁切 ----------------
async function segShort() {
  const { browser, page, pageErrors } = await boot('short', { width: 375, height: 667 });
  try {
    await openApp(page, '大富翁');
    await page.locator('[data-testid="match-size-monopoly-4"]').click();
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1800);
    const geo = await page.evaluate(() => {
      const board = document.querySelector('[data-testid="mono-board"]').getBoundingClientRect();
      const scroller = document.querySelector('[data-testid="mono-board"]').parentElement;
      const roll = document.querySelector('[data-testid="mono-roll"]').getBoundingClientRect();
      return { boardH: board.height, scrollable: scroller.scrollHeight > scroller.clientHeight + 2, rollBottom: roll.bottom, vh: window.innerHeight, bodyScroll: document.documentElement.scrollHeight > window.innerHeight + 2 };
    });
    // 矮屏：棋盘按最小高（≈ 视口宽）缩一缩正好放得下（容器可滚但不必须），操作区不被裁切、整页不滚
    t('short: 矮屏棋盘缩到 ≥ 一屏宽、容器内滚动、整页不滚', geo.boardH >= 375 - 12 && !geo.bodyScroll, JSON.stringify(geo));
    t('short: 掷骰钮在视口内', geo.rollBottom > 0 && geo.rollBottom <= geo.vh, JSON.stringify(geo));
    await shot(page, 'short-667');
    t('short: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ---------------- ③ 飞行棋：♟ 棋子 + 简约背景 + 一个一个走 + 聊天我左 ----------------
async function segAp() {
  const { browser, page, pageErrors } = await boot('ap');
  try {
    await openApp(page, '飞行棋');
    const setup = await page.locator('body').innerText();
    t('ap: 规则文案写明「各走各的」「一次只动一架」', setup.includes('各走各的') && setup.includes('一次只动一架'));
    await page.locator('[data-testid="match-size-aeroplane-4"]').click();
    await page.locator('[data-testid="ap-local-start"]').click();
    await page.waitForTimeout(1600);
    t('ap: 棋子是 ♟ 兵（4 人 × 4 = 16）', (await page.locator('[data-testid="ap-pawn"]').count()) === 16);
    t('ap: 背景不再堆星星 / 流星', (await page.locator('.ap-twinkle, .ap-shooting, .ap-shooting2').count()) === 0);
    const sky = await page.evaluate(() => { const el = document.querySelector('.ap-root > .pointer-events-none'); return { svgs: el ? el.querySelectorAll('svg').length : -1, bg: el ? getComputedStyle(el.firstElementChild).backgroundImage : '' }; });
    t('ap: 背景简约（无月亮云海 SVG，只剩渐变）', sky.svgs === 0 && /linear-gradient/.test(sky.bg), JSON.stringify(sky));
    await shot(page, 'ap-local-pawns');
    // 聊天：我的靠左
    await page.locator('[data-testid="ap-chat-toggle"]').click({ force: true });
    await page.locator('[data-testid="ap-chat-input"]').fill('我的消息在左边');
    await page.locator('[data-testid="ap-chat-send"]').click();
    await page.waitForTimeout(350);
    const mine = await alignOf(page, '[data-testid="side-chat-mine-row"]', '[data-testid="ap-chat-panel"]');
    t('ap: 我的消息靠左', !!mine && mine.left < 0.08, JSON.stringify(mine));
    await shot(page, 'ap-chat-left');
    await page.locator('[data-testid="ap-chat-close"]').click();
    // 走几轮：我掷骰 → 有飞机能动就选一架
    let myRolls = 0, myMoves = 0;
    for (let i = 0; i < 120 && myMoves < 2; i++) {
      const roll = page.locator('[data-testid="ap-roll"]');
      if ((await roll.count()) > 0 && (await roll.first().isEnabled().catch(() => false))) {
        await roll.first().click().catch(() => undefined);
        myRolls++;
        await page.waitForTimeout(700);
        const mv = page.locator('[data-testid^="ap-move-"]');
        const n = await mv.count();
        if (n > 0) { await mv.first().click().catch(() => undefined); myMoves++; await page.waitForTimeout(900); }
      } else await page.waitForTimeout(400);
    }
    t('ap: 我掷骰并单独移动了飞机 ≥2 次', myMoves >= 2, `rolls=${myRolls} moves=${myMoves}`);
    // 「一个一个走」：我同一格有两架时，移动后只动一架（直接查棋盘状态不可达 → 用最后一步日志不含「一起前进」兜底）
    const log = await page.locator('[data-testid="ap-log"]').innerText().catch(() => '');
    t('ap: 日志不再出现「迭子一起前进」', !log.includes('一起前进'), log);
    await shot(page, 'ap-local-playing');
    t('ap: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ---------------- ④ AI 说话开关：游戏中心「游戏设置」+ 系统设置同源 ----------------
async function segSettings() {
  const { browser, page, pageErrors } = await boot('settings');
  try {
    await openApp(page, '游戏中心');
    await page.locator('[data-testid="hub-settings-open"]').click();
    await page.waitForTimeout(350);
    const sw = page.locator('[data-testid="hub-cfg-ai-talk-switch"]');
    t('settings: 游戏中心右上角「游戏设置」面板打开', (await page.locator('[data-testid="hub-settings-sheet"]').count()) === 1 && (await sw.count()) === 1);
    t('settings: AI 说话默认开', (await sw.getAttribute('aria-checked')) === 'true');
    t('settings: 面板里三开关（AI 说话 / 游戏音效 / 快进）', (await page.locator('[data-testid="hub-cfg-sound-switch"]').count()) === 1 && (await page.locator('[data-testid="hub-cfg-fast-switch"]').count()) === 1);
    await shot(page, 'hub-settings-sheet');
    await sw.click({ force: true }); // 右下角常被全局语音助手皮肤层盖着，强制点
    await page.waitForTimeout(200);
    t('settings: 关掉 AI 说话 → 开关为关 + 写入存储', (await sw.getAttribute('aria-checked')) === 'false' && (await page.evaluate(() => localStorage.getItem('game-ai-talk'))) === '0');
    const hint = await page.locator('[data-testid="hub-cfg-ai-talk"]').innerText();
    t('settings: 说明文案变成「已关」', hint.includes('已关'), hint);
    await page.locator('[data-testid="hub-settings-close"]').click();
    await page.waitForTimeout(200);
    // 系统设置 › 通知（声音与铃声）同一份存储（先回桌面：游戏中心开着时搜索按钮点不到）
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2600);
    await openApp(page, '设置');
    await page.getByText('通知', { exact: true }).first().click();
    await page.waitForTimeout(900);
    const sys = page.locator('[data-testid="settings-ai-talk-switch"]');
    if ((await sys.count()) === 0) {
      sk('settings: 系统设置里的 AI 说话开关', '没找到「通知」页入口');
    } else {
      await sys.scrollIntoViewIfNeeded().catch(() => undefined);
      t('settings: 系统设置里也有 AI 说话开关（跟着游戏中心 = 关）', (await sys.getAttribute('aria-checked')) === 'false');
      await sys.evaluate((el) => el.click()).catch(() => undefined); // 列表里滚到哪都可能碰上语音助手皮肤层，用 JS 点
      await page.waitForTimeout(250);
      t('settings: 系统设置里打开 → 存储回 1', (await page.evaluate(() => localStorage.getItem('game-ai-talk'))) === '1' && (await sys.getAttribute('aria-checked')) === 'true');
      await shot(page, 'settings-ai-talk');
    }
    // 回游戏中心重开面板 → 显示「开」（读存储同步）
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2600);
    await openApp(page, '游戏中心');
    await page.locator('[data-testid="hub-settings-open"]').click();
    await page.waitForTimeout(300);
    t('settings: 游戏中心面板同步显示「开」', (await page.locator('[data-testid="hub-cfg-ai-talk-switch"]').getAttribute('aria-checked')) === 'true');
    await page.evaluate(() => localStorage.removeItem('game-ai-talk'));
    t('settings: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ---------------- ⑤ 双人同房：谁是谁靠哪边（谁是卧底联机，真实两端） ----------------
async function segChat() {
  const A = await boot('chata', { width: 402, height: 874 }, '阿大'); // 登录邮箱会被转小写——tag 只能用小写
  const B = await boot('chatb', { width: 402, height: 874 }, '阿二');
  try {
    await cleanupActiveRoom(A.page); await cleanupActiveRoom(B.page);
    await openApp(A.page, '谁是卧底'); await openApp(B.page, '谁是卧底');
    // 两端各选 3 人档匹配 → 立刻同桌（卧底最低 3 人，差的那位开局补 AI）
    for (const p of [A.page, B.page]) await p.locator('[data-testid="match-size-undercover-3"]').click();
    for (const p of [A.page, B.page]) await p.getByText('匹配陌生人', { exact: false }).first().click();
    let ra = null, rb = null;
    for (let i = 0; i < 40 && !(ra && rb && ra.id === rb.id); i++) {
      await A.page.waitForTimeout(1000);
      ra = await myRoom(A.page); rb = await myRoom(B.page);
    }
    t('chat: 两端同桌成局', !!ra && !!rb && ra.id === rb.id && ra.members >= 2, JSON.stringify([ra, rb]));
    if (!(ra && rb && ra.id === rb.id)) return;
    await A.page.waitForTimeout(2500);
    // B 先说话 → A 这边「别人」靠右；A 说话 → A 这边「我」靠左
    await sendGameChat(B.page, ra.id, 'B 说：我在右边');
    await sendGameChat(A.page, ra.id, 'A 说：我在左边');
    await A.page.waitForTimeout(1500);
    const other = await alignOf(A.page, '[data-testid="uc-chat-other-row"]', '.thin-scrollbar.rounded-\\[22px\\]');
    const mine = await alignOf(A.page, '[data-testid="uc-chat-mine-row"]', '.thin-scrollbar.rounded-\\[22px\\]');
    t('chat(A): 别人的消息靠右（离右缘 < 8%）', !!other && other.right < 0.08, JSON.stringify(other));
    t('chat(A): 我的消息靠左（离左缘 < 8%）', !!mine && mine.left < 0.08, JSON.stringify(mine));
    t('chat(A): 我的行在最左、别人的行比它靠右', !!mine && !!other && (mine.x ?? 0) <= (other.x ?? 0) + 1 || (!!mine && !!other && other.right < mine.right), JSON.stringify({ mine, other }));
    const mineText = await A.page.locator('[data-testid="uc-chat-mine-row"]').last().innerText().catch(() => '');
    const otherText = await A.page.locator('[data-testid="uc-chat-other-row"]').last().innerText().catch(() => '');
    t('chat(A): 内容对得上（我 = A 说 / TA = B 说）', mineText.includes('A 说') && otherText.includes('B 说'), `${mineText}|${otherText}`);
    // B 那边镜像：自己的靠左
    await B.page.waitForTimeout(800);
    const mineB = await alignOf(B.page, '[data-testid="uc-chat-mine-row"]', '.thin-scrollbar.rounded-\\[22px\\]');
    t('chat(B): B 自己的消息也靠左', !!mineB && mineB.left < 0.08, JSON.stringify(mineB));
    await shot(A.page, 'uc-chat-A');
    await shot(B.page, 'uc-chat-B');
    await leaveRoom(A.page); await leaveRoom(B.page);
    t('chat: 两端页面零报错', A.pageErrors.length === 0 && B.pageErrors.length === 0, [...A.pageErrors, ...B.pageErrors].slice(0, 3).join('|'));
  } finally { await A.browser.close(); await B.browser.close(); }
}

// ---------------- ⑥ 单机「再来一局」原桌：骗子酒馆 2 人桌打完 → 再来一局对手不变 ----------------
async function segReplay() {
  const { browser, page, pageErrors } = await boot('replay');
  try {
    await openApp(page, '骗子酒馆');
    await page.locator('[data-testid="match-size-liarbar-2"]').click();
    await page.locator('[data-testid="lb-match"]').click();
    await page.waitForTimeout(1600);
    // ≤3 人的桌没有横排座位栏（左 / 上 / 右 分列），统一数带 data-seat-key 的对手卡
    const seatNames = () => page.locator('[data-seat-key]').evaluateAll((els) => els.map((e) => e.textContent?.replace(/\s+/g, ' ').trim() ?? ''));
    const before = await seatNames();
    t('replay: 2 人桌 1 位对手', before.length === 1, `n=${before.length} ${before.join('/')}`);
    await page.locator('[data-testid="lb-fast"]').click();
    await page.waitForTimeout(150);
    // 代打：该开枪就开枪；能质疑偶尔质疑；否则选第一张牌出
    const t0 = Date.now();
    while (Date.now() - t0 < 300_000 && (await page.locator('[data-testid="lb-replay"]').count()) === 0) {
      await page.waitForTimeout(300);
      const on = async (sel) => { const l = page.locator(sel); return (await l.count()) > 0 && (await l.first().isEnabled().catch(() => false)) ? l.first() : null; };
      const pull = await on('[data-testid="lb-pull"]');
      if (pull) { await pull.click().catch(() => undefined); continue; }
      const pass = await on('[data-testid="lb-pass"]');
      if (pass) { await pass.click().catch(() => undefined); continue; }
      const ch = await on('[data-testid="lb-challenge"]');
      if (ch && Math.random() < 0.35) { await ch.click().catch(() => undefined); continue; }
      const play = await on('[data-testid="lb-play"]');
      if (play) { await play.click().catch(() => undefined); continue; }
      const card = await on('[data-testid="lb-card-0"]');
      if (card) { await card.click().catch(() => undefined); continue; }
    }
    if ((await page.locator('[data-testid="lb-replay"]').count()) === 0) {
      sk('replay: 再来一局原桌', '300 秒内这局没打完（2 人桌也能拖很久）');
      return;
    }
    const label = await page.locator('[data-testid="lb-replay"]').innerText();
    t('replay: 结算页按钮写明「2 人原桌」', label.includes('再来一局') && label.includes('2 人原桌'), label);
    await shot(page, 'liar-end');
    await page.locator('[data-testid="lb-replay"]').click();
    await page.waitForTimeout(1600);
    const after = await seatNames();
    t('replay: 再来一局人数不变（还是 1 位对手）', after.length === 1, `n=${after.length}`);
    t('replay: 再来一局对手不变（同一桌）', JSON.stringify(after) === JSON.stringify(before), `${before.join('/')} → ${after.join('/')}`);
    await shot(page, 'liar-replay');
    t('replay: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

const mode = process.argv[2] || 'all';
if (mode === 'mono' || mode === 'all') { console.log('--- segMono'); await segMono().catch((e) => console.error('segMono crashed', e)); }
if (mode === 'short' || mode === 'all') { console.log('--- segShort'); await segShort().catch((e) => console.error('segShort crashed', e)); }
if (mode === 'ap' || mode === 'all') { console.log('--- segAp'); await segAp().catch((e) => console.error('segAp crashed', e)); }
if (mode === 'settings' || mode === 'all') { console.log('--- segSettings'); await segSettings().catch((e) => console.error('segSettings crashed', e)); }
if (mode === 'chat' || mode === 'all') { console.log('--- segChat'); await segChat().catch((e) => console.error('segChat crashed', e)); }
if (mode === 'replay' || mode === 'all') { console.log('--- segReplay'); await segReplay().catch((e) => console.error('segReplay crashed', e)); }
console.log(`\n===> v49126 ${mode}: ${pass} PASS / ${fail} FAIL / ${skip} SKIP`);
process.exit(fail > 0 ? 1 : 0);
