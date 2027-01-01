// v4.9.125 E2E：① 大富翁：棋盘放大 / 我的面板沉底 / 删中央房子 / 删日志条（日志进抽屉）/ 圆形不重叠棋子 / 建房入口
//              ② 飞行棋：毛玻璃胶囊 / 简约骰子 / 可爱棋子 / 新背景 / 走子节奏放慢
//              ③ 游戏中心飞行棋封面
// 用法：node scripts/e2e-v49125.mjs [all | mono | build | ap | hub]
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const PWD = 'Test49125Aa';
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
  try { await page.screenshot({ path: `${SHOT_DIR}/v49125-${name}.png` }); } catch { /* 截图失败不影响断言 */ }
};

async function boot(tag, viewport = { width: 402, height: 874 }) {
  mkdirSync(SHOT_DIR, { recursive: true });
  const email = `e2e-v49125-${tag}-${RUN}@qq.com`;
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
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2500);
  await unlock(page);
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill(appName);
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开' + appName + '"]').click();
  await page.waitForTimeout(2500);
}
const inter = (a, b) => !!a && !!b && a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

// ======================= ① 大富翁布局 / 棋子 / 日志进抽屉 =======================
async function segMono() {
  const { browser, page, pageErrors } = await boot('mono');
  try {
    await openApp(page, '大富翁');
    await page.locator('[data-testid="match-size-monopoly-4"]').click();
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1800);
    const board = await page.locator('[data-testid="mono-board"]').boundingBox();
    // v4.9.126 机主令「棋盘可以上下变大一点」：1.16 → 1.26 倍
    t('mono: 棋盘贴边加宽（≥ 396px）且加高到 1.26 倍（高 > 宽）', board.width >= 396 && board.height > board.width * 1.2 && board.height <= board.width * 1.3, JSON.stringify(board));
    const me = await page.locator('[data-testid="mono-me"]').boundingBox();
    const roll = await page.locator('[data-testid="mono-roll"]').boundingBox();
    t('mono: 我的头像面板沉到操作区上方', !!me && !!roll && me.y + me.height <= roll.y + 2 && me.y > 874 - 130, JSON.stringify({ me, roll }));
    t('mono: 中央小城插画已删除', (await page.locator('.mono-town').count()) === 0);
    const bg = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="mono-center"]')).backgroundColor);
    t('mono: 骰子区是白色玻璃（v4.9.126）', bg === 'rgb(255, 255, 255)' || /^rgba\(255, 255, 255, 0\.8\)$/.test(bg), bg);
    t('mono: 底部日志条已删除', (await page.locator('[data-testid="mono-chat-log"]').count()) === 0);
    const last = await page.locator('[data-testid="mono-last-event"]').innerText().catch(() => '');
    t('mono: 读屏用的最新事件仍在（不可见）', last.trim().length > 0, last);
    // 开局 4 颗棋子同在起点：每颗都是完整的圆、互不重叠
    const toks = await page.evaluate(() => [...document.querySelectorAll('[data-testid="mono-token"]')].map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, seat: el.getAttribute('data-seat') }; }));
    const round = toks.every((k) => Math.abs(k.w - k.h) < 0.6);
    let overlap = false;
    for (let i = 0; i < toks.length; i++) for (let j = i + 1; j < toks.length; j++) if (inter(toks[i], toks[j])) overlap = true;
    t('mono: 同格 4 颗棋子都是整圆且互不遮挡', toks.length === 4 && round && !overlap, JSON.stringify(toks));
    await shot(page, 'mono-board');
    // 日志进抽屉：先掷一次骰，再打开抽屉能看到系统行
    await page.locator('[data-testid="mono-roll"]').click();
    await page.waitForTimeout(1200);
    await page.locator('[data-testid="mono-buy-no"]').click().catch(() => undefined);
    await page.waitForTimeout(800);
    await page.locator('[data-testid="mono-chat-toggle"]').click({ force: true });
    await page.waitForTimeout(400);
    const log = await page.locator('[data-testid="mono-drawer-log"]').innerText();
    t('mono: 牌局事件以系统行出现在聊天抽屉里', log.includes('掷'), log.slice(0, 80));
    await page.locator('[data-testid="mono-chat-close"]').click();
    t('mono: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ======================= ①b 建房入口（一直买地直到集齐一组） =======================
async function segBuild() {
  const { browser, page, pageErrors } = await boot('build');
  try {
    await openApp(page, '大富翁');
    // 开局页：选最小的桌（人少 → 我买到的地多）
    const pickSmallest = async () => {
      const ids = await page.locator('button[data-testid^="match-size-monopoly-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')).filter((x) => /-\d+$/.test(x)));
      const nums = ids.map((x) => Number(x.split('-').pop())).sort((a, b) => a - b);
      if (nums.length) await page.locator(`[data-testid="match-size-monopoly-${nums[0]}"]`).click();
    };
    let seen = false, bought = 0;
    // 牌局有随机性（可能破产）：最多开 4 局，哪局集齐同色地就用哪局
    for (let attempt = 1; attempt <= 4 && !seen; attempt++) {
      await pickSmallest();
      await page.locator('[data-testid="mono-match"]').click();
      await page.waitForTimeout(1800);
      await page.locator('[data-testid="mono-fast"]').click().catch(() => undefined);
      bought = 0;
      for (let i = 0; i < 320 && !seen; i++) {
        if (await page.locator('[data-testid="mono-build-open"]').count()) { seen = true; break; }
        const me = await page.locator('[data-testid="mono-me"]').innerText().catch(() => '');
        if (me.includes('已破产')) break;
        const yes = page.locator('[data-testid="mono-buy-yes"]');
        if (await yes.count()) {
          // 买完还剩 ≥ 250 才买（全买容易破产，破产就测不到建房）
          const price = Number((String(await yes.innerText().catch(() => '')).match(/¥(\d+)/) ?? [])[1] ?? 0);
          const cash = Number((String(me).match(/(\d+)\s*地×/) ?? [])[1] ?? 0);
          if (cash - price >= 250 && (await yes.isEnabled().catch(() => false))) { await yes.click().catch(() => undefined); bought++; }
          else await page.locator('[data-testid="mono-buy-no"]').click().catch(() => undefined);
        }
        const roll = page.locator('[data-testid="mono-roll"]');
        if (await roll.count() && (await roll.first().isEnabled().catch(() => false))) await roll.first().click().catch(() => undefined);
        await page.waitForTimeout(320);
      }
      console.log(`  build attempt ${attempt}: bought=${bought} seen=${seen} me="${(await page.locator('[data-testid="mono-me"]').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 70)}"`);
      // 破产 / 没集齐：重开一局（破产后可能弹结算，直接重新进 App 最稳）
      if (!seen) await openApp(page, '大富翁');
    }
    t('build: 集齐同色地后出现「可以建房」按钮', seen, `bought=${bought}`);
    if (seen) {
      const blink = await page.locator('[data-testid="mono-board"] .mono-buildable').count();
      t('build: 能盖房的格子在棋盘上闪烁', blink > 0, String(blink));
      await shot(page, 'build-button');
      await page.locator('[data-testid="mono-build-open"]').click({ force: true });
      await page.waitForTimeout(400);
      t('build: 点开是盖房面板', (await page.locator('[data-testid="mono-build-sheet"]').count()) === 1);
      const item = page.locator('[data-testid^="mono-build-item-"]').first();
      const before = await item.innerText();
      await page.locator('[data-testid^="mono-build-now-"]').first().click({ timeout: 8000 }).catch((e) => console.log('  build-now click:', String(e).split('\n')[0]));
      await page.waitForTimeout(700);
      t('build: 面板里一键盖房（房数 +1）', (await page.locator('[data-testid="mono-build-sheet"]').count()) === 0 && /盖第 1 栋|已有 1 栋|🏠1/.test(before + (await page.locator('[data-testid="mono-me"]').innerText())), before);
      await shot(page, 'build-done');
    }
    t('build: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ======================= ② 飞行棋 =======================
async function segAp() {
  const { browser, page, pageErrors } = await boot('ap');
  try {
    await openApp(page, '飞行棋');
    await page.locator('[data-testid="ap-local-start"]').click();
    await page.waitForTimeout(1500);
    const glass = await page.evaluate(() => {
      const bf = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter : 'none'; };
      return { card: bf('[data-testid="ap-card"]'), banner: bf('[data-testid="ap-turn-banner"]'), tray: bf('[data-testid="ap-roll"]'), back: bf('[data-testid="ap-back"]'), log: bf('[data-testid="ap-log"]') };
    });
    t('ap: 卡片 / 回合胶囊 / 骰盘 / 返回键 / 日志条都是毛玻璃（backdrop-blur）', Object.values(glass).every((v) => v.includes('blur')), JSON.stringify(glass));
    const die = await page.evaluate(() => { const svg = document.querySelector('[data-testid="ap-die"]'); return { grads: svg.querySelectorAll('linearGradient,radialGradient').length, pip: [...svg.querySelectorAll('circle')].every((c) => c.getAttribute('fill') === '#2A6FD6'), body: svg.querySelector('rect[fill="#FFFFFF"]') != null }; });
    t('ap: 骰子简约（纯白方块 + 实心点子，无渐变）', die.grads === 0 && die.pip && die.body, JSON.stringify(die));
    // v4.9.126 机主令「棋子变成♟」「背景简约好看」：螺旋桨 / 小翅膀 / 星星月亮流星都退役，换 ♟ 兵 + 渐变
    const cute = await page.evaluate(() => { const svg = document.querySelector('[data-testid="ap-board"]'); return { blush: svg.querySelectorAll('ellipse[fill="#FF8FA3"]').length, pawns: svg.querySelectorAll('[data-testid="ap-pawn"]').length, props: svg.querySelectorAll('.ap-prop').length }; });
    t('ap: 棋子是 ♟ 兵（16 枚，没头像的带腮红）', cute.pawns === 16 && cute.blush >= 8 && cute.props === 0, JSON.stringify(cute));
    const bg = await page.evaluate(() => ({ moon: !!document.querySelector('.ap-root svg path[fill="#FFE98F"]'), shooting: document.querySelectorAll('.ap-shooting,.ap-shooting2').length, stars: document.querySelectorAll('.ap-twinkle').length }));
    t('ap: 背景简约（无月亮 / 无流星 / 无星星）', !bg.moon && bg.shooting === 0 && bg.stars === 0, JSON.stringify(bg));
    await shot(page, 'ap-board');
    // 走子节奏：轮到我走 ≥3 步时，点完 300ms 棋子还没到终点
    let timed = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 200000 && !timed) {
      const mv = page.locator('button[data-testid^="ap-move-"]');
      if (await mv.count()) {
        const label = await mv.first().innerText();
        const steps = Number((label.match(/前进 (\d+) 步/) ?? [])[1] ?? 0);
        await mv.first().click().catch(() => undefined);
        if (steps >= 3) {
          const posAt = async () => page.evaluate(() => [...document.querySelectorAll('[data-testid="ap-board"] g.ap-bob')].map((g) => g.parentElement?.getAttribute('transform')).join('|'));
          await page.waitForTimeout(300);
          const p300 = await posAt();
          await page.screenshot({ path: `${SHOT_DIR}/v49125-ap-walk.png` }).catch(() => undefined);
          await page.waitForTimeout(1400);
          const pEnd = await posAt();
          timed = { steps, moved: p300 !== pEnd };
        }
        await page.waitForTimeout(1500);
      } else {
        const roll = page.locator('[data-testid="ap-roll"]');
        if ((await roll.count()) > 0 && (await roll.isEnabled().catch(() => false))) await roll.click().catch(() => undefined);
        await page.waitForTimeout(120);
      }
    }
    t('ap: 走子放慢——点完 300ms 棋子还在路上（走完才落定）', !!timed && timed.moved, JSON.stringify(timed));
    t('ap: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

// ======================= ③ 游戏中心封面 =======================
async function segHub() {
  const { browser, page, pageErrors } = await boot('hub');
  try {
    await openApp(page, '游戏中心');
    const cover = page.locator('[data-testid="hub-cover-aeroplane"]');
    t('hub: 飞行棋卡片有单独封面图', (await cover.count()) === 1);
    const nat = await cover.evaluate((img) => ({ w: img.naturalWidth, h: img.naturalHeight, ok: img.complete })).catch(() => null);
    t('hub: 封面图加载成功', !!nat && nat.ok && nat.w > 0, JSON.stringify(nat));
    t('hub: 其他游戏仍是通用图标（没有封面）', (await page.locator('[data-testid="hub-cover-monopoly"]').count()) === 0);
    await page.locator('[data-testid="hub-aeroplane"]').scrollIntoViewIfNeeded();
    await shot(page, 'hub');
    t('hub: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally { await browser.close(); }
}

if (MODE === 'all' || MODE === 'mono') await segMono();
if (MODE === 'all' || MODE === 'build') await segBuild();
if (MODE === 'all' || MODE === 'ap') await segAp();
if (MODE === 'all' || MODE === 'hub') await segHub();
await db.$disconnect();
console.log(`\n${MODE}: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
