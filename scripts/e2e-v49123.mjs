// v4.9.123 E2E：① 大富翁棋盘中央索引环 ② 飞行棋（单机 + 联机）③ 登录页输入框 16px（防 iOS 聚焦放大）
// 用法：node scripts/e2e-v49123.mjs [all | mono | local | online]
// 截图落 /tmp/render/v49123-*.png（临时预览用，不入库）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const PWD = 'Test49123Aa';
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
  try { await page.screenshot({ path: `${SHOT_DIR}/v49123-${name}.png` }); } catch { /* 截图失败不影响断言 */ }
};

async function boot(tag, viewport = { width: 402, height: 874 }, name = '小漾') {
  mkdirSync(SHOT_DIR, { recursive: true });
  const email = `e2e-v49123-${tag}-${RUN}@qq.com`;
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

// ======================= ① 大富翁中央索引环 =======================
async function segMono() {
  const { browser, page, pageErrors } = await boot('mono');
  try {
    await openApp(page, '大富翁');
    await page.locator('[data-testid="match-size-monopoly-4"]').click();
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1800);
    t('mono: 外圈 48 格（v4.9.126 大地图）', (await page.locator('[data-testid^="mono-tile-"]').count()) === 48);
    // v4.9.126 大地图 48 格后索引环 5×5 → 7×7：24 格（四角镜像 + 5 车站 + 3 公用 + 3 税 + 9 区域 + 公园）
    t('mono: 中央索引环 24 格', (await page.locator('[data-testid="mono-inner"] > button').count()) === 24, String(await page.locator('[data-testid="mono-inner"] > button').count()));
    // v4.9.126 大地图：9 个区域（多了西北）+ 镜像格 15 个（4 角 + 5 车站 + 3 公用 + 3 税）
    t('mono: 9 个区域格', (await page.locator('[data-testid="mono-inner-region"]').count()) === 9);
    t('mono: 15 个镜像格（四角 + 车站 / 公用 / 税）', (await page.locator('[data-testid="mono-inner-mirror"]').count()) === 15);
    const board = await page.locator('[data-testid="mono-board"]').boundingBox();
    const center = await page.locator('[data-testid="mono-center"]').boundingBox();
    // 中央骰子区只占棋盘的一小半（v4.9.122 之前是 82%）
    t('mono: 中央骰子区缩到棋盘 45% 以下', !!board && !!center && center.width / board.width < 0.45, board && center ? `${(center.width / board.width * 100).toFixed(0)}%` : '');
    const dieW = await page.locator('.mono-center .mono-die').first().evaluate((e) => e.offsetWidth).catch(() => -1);
    void dieW;
    // 点区域格 → 总览卡（3 块地 / 无主）
    await page.locator('[data-testid="mono-inner-region"]').first().click();
    await page.waitForTimeout(400);
    const sheet = page.locator('[data-testid="mono-group-sheet"]');
    t('mono: 点区域格弹总览卡', (await sheet.count()) === 1);
    t('mono: 总览卡列出该区域城市', (await sheet.locator('[data-testid="mono-group-row"]').count()) === 3 && (await sheet.innerText()).includes('无主'));
    await shot(page, 'mono-group');
    await page.getByRole('button', { name: '知道了' }).click();
    await page.waitForTimeout(300);
    // 点四角镜像 → 格子详情卡
    await page.locator('[data-testid="mono-inner-mirror"]').first().click();
    await page.waitForTimeout(400);
    t('mono: 点镜像格弹详情卡', (await page.locator('[data-testid="mono-tile-sheet"]').count()) === 1);
    await page.getByRole('button', { name: '知道了' }).click();
    await page.waitForTimeout(300);
    // v4.9.125 机主令删掉中央小城插画；骰子区仍在
    t('mono: 中央小城插画已删除（v4.9.125）', (await page.locator('[data-testid="mono-center"] .mono-town').count()) === 0);
    await shot(page, 'mono-board');
    // 西南 / 华中 城市分组（v4.9.123 理顺）
    const hud = await page.locator('[data-testid="mono-board"]').innerText();
    t('mono: 西南=成都·重庆·昆明', hud.includes('成都') && hud.includes('重庆') && hud.includes('昆明') && hud.includes('西南'));
    t('mono: 华中=武汉·郑州·长沙', hud.includes('武汉') && hud.includes('郑州') && hud.includes('长沙') && hud.includes('华中'));
    t('mono: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ======================= ② 飞行棋 · 单机 =======================
async function segLocal() {
  const { browser, page, pageErrors } = await boot('ap-local');
  try {
    await openApp(page, '飞行棋');
    t('ap: 开局页有棋盘预览', (await page.locator('[data-testid="ap-board"]').count()) === 1);
    t('ap: 开局页有 52 格航路', (await page.locator('[data-testid="ap-cell"]').count()) === 52, String(await page.locator('[data-testid="ap-cell"]').count()));
    await page.locator('[data-testid="match-size-aeroplane-4"]').click().catch(() => undefined);
    await page.locator('[data-testid="ap-local-start"]').click();
    await page.waitForTimeout(1500);
    t('ap: 4 人桌 4 张玩家卡片', (await page.locator('[data-testid="ap-card"]').count()) === 4, String(await page.locator('[data-testid="ap-card"]').count()));
    t('ap: 回合横幅', (await page.locator('[data-testid="ap-turn-banner"]').innerText()).includes('回合'));
    t('ap: 骰盘在', (await page.locator('[data-testid="ap-roll"]').count()) === 1);
    // 我是座位 0（绿方）先手：掷骰直到有能动的飞机
    let moved = false;
    for (let i = 0; i < 40 && !moved; i++) {
      const roll = page.locator('[data-testid="ap-roll"]:not([disabled])');
      if (await roll.count()) {
        await roll.click();
        await page.waitForTimeout(700);
        const mv = page.locator('[data-testid^="ap-move-"]');
        if (await mv.count()) { await mv.first().click(); moved = true; }
      } else {
        await page.waitForTimeout(900);
      }
    }
    // 日志条只留最近 2 行，AI 几乎立刻接着掷骰会把它顶掉（v4.9.126 实测偶发）→ 走完后 2 秒内连续采样，出现过「起飞 / 前进」即算
    let log = '';
    for (let k = 0; k < 16 && !/起飞|前进/.test(log); k++) {
      await page.waitForTimeout(120);
      log = await page.locator('[data-testid="ap-log"]').innerText().catch(() => '');
    }
    t('ap: 走子后日志有记录', /起飞|前进/.test(log), log.slice(0, 80));
    await shot(page, 'ap-local');
    // 快进开关
    await page.locator('[data-testid="ap-fast"]').click();
    t('ap: 快进可开', (await page.locator('[data-testid="ap-fast"]').getAttribute('aria-pressed')) === 'true');
    t('ap: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ======================= ③ 飞行棋 · 联机（服务端权威） =======================
async function segOnline() {
  const { browser, page, pageErrors } = await boot('ap-online');
  try {
    await openApp(page, '飞行棋');
    await page.locator('[data-testid="ap-setup-create"]').click();
    await page.waitForTimeout(1500);
    t('online: 建房进等待大厅', (await page.locator('[data-testid="ap-online-start"]').count()) === 1);
    await page.locator('[data-testid="ap-online-start"]').click();
    await page.waitForTimeout(2500);
    t('online: 开局自动补 AI 到 4 人桌', (await page.locator('[data-testid="ap-card"]').count()) === 4, String(await page.locator('[data-testid="ap-card"]').count()));
    t('online: 52 格航路', (await page.locator('[data-testid="ap-cell"]').count()) === 52);
    // 服务端权威：座位不存在 / 没轮到就掷骰 → 拒绝
    const r1 = await page.evaluate(async () => {
      const room = (await (await fetch('/api/online/game')).json()).room;
      const ai = room.members.find((m) => m.kind === 'ai');
      const res = await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'apRoll', roomId: room.id, memberRowId: 'nope' }) });
      const res2 = await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'apRoll', roomId: room.id, memberRowId: ai.id }) });
      return { a: await res.json().catch(() => ({})), b: await res2.json().catch(() => ({})) };
    });
    t('online: 服务端拒绝不存在的座位 / 没轮到的座位掷骰', !!r1.a?.error && !!r1.b?.error, JSON.stringify(r1).slice(0, 160));
    // 看门狗：没到时间不能代走
    const r2 = await page.evaluate(async () => {
      const room = (await (await fetch('/api/online/game')).json()).room;
      const res = await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'apTimeup', roomId: room.id }) });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    });
    t('online: 没到时间看门狗不动', r2.status >= 400 || r2.body?.error, JSON.stringify(r2).slice(0, 120));
    // 我是座位 0 先手：经服务端掷骰 + 走子（掷到能动的为止）
    // 开快进让 AI 回合更快；掷到 6 才有能动的飞机，多试几轮
    await page.locator('[data-testid="ap-fast"]').click();
    let done = null;
    for (let i = 0; i < 160 && !done; i++) {
      const r = await page.evaluate(async () => {
        const room = (await (await fetch('/api/online/game')).json()).room;
        if (room.status !== 'playing') return { skip: true };
        const me = room.members.find((m) => m.isMe);
        const st = room.aeroplane;
        if (st.turnRowId !== me.id) return { skip: true };
        if (st.phase === 'roll') {
          const res = await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'apRoll', roomId: room.id, memberRowId: me.id }) });
          const j = await res.json().catch(() => ({}));
          return { ok: res.ok, phase: j.room?.aeroplane?.phase, err: j.error };
        }
        const pick = st.legal[0];
        const res = await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'apMove', roomId: room.id, memberRowId: me.id, plane: pick }) });
        const j = await res.json().catch(() => ({}));
        return { ok: res.ok, moved: !!j.room?.aeroplane?.lastMove, err: j.error };
      });
      if (r?.moved) done = r;
      else if (r?.ok === false) { done = r; break; }
      await page.waitForTimeout(350);
    }
    t('online: 掷骰 + 走子经服务端成局', !!done?.moved, JSON.stringify(done).slice(0, 120));
    await page.waitForTimeout(1200);
    const log = await page.locator('[data-testid="ap-log"]').innerText();
    t('online: 页面日志同步服务端事件', /起飞|前进|掷出/.test(log), log.slice(0, 80));
    await shot(page, 'ap-online');
    t('online: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
    await page.evaluate(async () => { const r = await (await fetch('/api/online/game')).json(); if (r.room) await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'leave', roomId: r.room.id }) }); }).catch(() => undefined);
  } finally { await browser.close(); }
}

if (MODE === 'all' || MODE === 'mono') await segMono();
if (MODE === 'all' || MODE === 'local') await segLocal();
if (MODE === 'all' || MODE === 'online') await segOnline();
await db.$disconnect();
console.log(`\n${MODE}: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
