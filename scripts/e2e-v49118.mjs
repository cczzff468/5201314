// v4.9.118 E2E：大富翁棋盘改版（放大 + 对手横排）+ 四款游戏「匹配陌生人可选人数 2/3/4/5/6/自定义」
// 用法：node scripts/e2e-v49118.mjs <mode>  monolocal | monoonline | liarlocal | dghome | uchome | all
// 截图落 /tmp/render/v49118-*.png（临时预览用，不入库）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v49118-${Date.now().toString(36)}@qq.com`, PWD = 'Test49118Aa';
const SHOT_DIR = '/tmp/render';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};
const shot = async (page, name) => {
  try { await page.screenshot({ path: `${SHOT_DIR}/v49118-${name}.png` }); } catch { /* 截图失败不影响断言 */ }
};

async function seedUser() {
  const salt = randomBytes(8).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) return existing;
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

async function bootCtx() {
  mkdirSync(SHOT_DIR, { recursive: true });
  await seedUser();
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  let ok = false;
  for (let i = 0; i < 6 && !ok; i++) {
    try {
      ok = await page.evaluate(async ([account, password]) => {
        const res = await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account, password }) });
        return res.ok;
      }, [EMAIL, PWD]);
    } catch { await page.waitForTimeout(2500); }
  }
  t('登录', ok);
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
    } catch { /* 无房或已散 */ }
  }).catch(() => undefined);
  try { await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2600); } catch { /* 忽略 */ }
}

async function openApp(page, appName) {
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await page.waitForTimeout(1200); if ((await lock.count()) === 0) break; }
    await page.mouse.move(200, 700);
    await page.mouse.down();
    await page.mouse.move(200, 240, { steps: 14 });
    await page.mouse.up();
    await page.waitForTimeout(900);
  }
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill(appName);
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开' + appName + '"]').click();
  await page.waitForTimeout(2600);
}

/** 人数选择器：点某个档位 → 「N 人桌」徽章跟着变 */
async function pickSize(page, kind, n) {
  await page.locator(`[data-testid="match-size-${kind}-${n}"]`).click();
  await page.waitForTimeout(300);
}

// ---------------- ① 大富翁单机：人数选择 + 横排座位 + 放大棋盘 ----------------
async function segMonoLocal() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await openApp(page, '大富翁');
    const setup = await page.locator('body').innerText().catch(() => '');
    t('monolocal: 开局页（五步看懂）', setup.includes('五步看懂'));
    t('monolocal: 人数选择器在', (await page.locator('[data-testid="match-size-monopoly"]').count()) === 1);
    await shot(page, 'mono-setup');
    // 选 6 人 → 「匹配陌生人 AI（6 人桌）」
    await pickSize(page, 'monopoly', 6);
    const matchBtn = await page.locator('[data-testid="mono-match"]').innerText();
    t('monolocal: 选 6 人 → 按钮文案 6 人桌', matchBtn.includes('6 人桌'), matchBtn);
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1600);
    t('monolocal: 棋盘 48 格渲染', (await page.locator('[data-testid^="mono-tile-"]').count()) === 48);
    const rail = page.locator('[data-testid="mono-rail"]');
    const railCards = await page.locator('[data-testid="mono-seat"]').count();
    t('monolocal: 对手 5 位分到四角（6 人桌）', railCards === 5, `cards=${railCards}`);
    t('monolocal: 我的面板在', (await page.locator('[data-testid="mono-me"]').count()) === 1);
    // 棋盘放大：棋盘宽度 ≥ 视口宽 − 20（旧布局两侧各 66px 头像卡，棋盘只有 ~290px）
    const boardBox = await page.locator('[data-testid="mono-board"]').boundingBox();
    t('monolocal: 棋盘占满整行（宽 ≥ 370）', !!boardBox && boardBox.width >= 370, `w=${boardBox ? boardBox.width : 'none'}`);
    // 棋盘 + 我的面板 + 操作区都在视口内（不被裁切）
    const actionsBottom = await page.evaluate(() => {
      const roll = document.querySelector('[data-testid="mono-roll"]');
      return roll ? roll.getBoundingClientRect().bottom : -1;
    });
    const meBox = await page.locator('[data-testid="mono-me"]').boundingBox();
    const rollTop = await page.evaluate(() => { const r = document.querySelector('[data-testid="mono-roll"]'); return r ? r.getBoundingClientRect().top : -1; });
    t('monolocal: 我的面板完整可见（底 ≤ 掷骰钮顶 ≤ 视口）', !!meBox && meBox.y + meBox.height <= rollTop && rollTop <= 874, `me.bottom=${meBox ? Math.round(meBox.y + meBox.height) : 'none'} roll.top=${rollTop}`);
    t('monolocal: 掷骰钮在视口内', actionsBottom > 0 && actionsBottom <= 874, `roll.bottom=${actionsBottom}`);
    await shot(page, 'mono-local-6p');
    // v4.9.124 聊天改为右下角信息按钮 + 右侧抽屉：点按钮展开、点收起关闭
    const logBefore = (await page.locator('[data-testid="mono-drawer-log"]').count()) > 0;
    await page.locator('[data-testid="mono-chat-toggle"]').click({ force: true });
    await page.waitForTimeout(250);
    const logOpen = (await page.locator('[data-testid="mono-drawer-log"]').count()) > 0;
    await page.locator('[data-testid="mono-chat-close"]').click();
    await page.waitForTimeout(250);
    const logAfter = (await page.locator('[data-testid="mono-drawer-log"]').count()) > 0;
    t('monolocal: 聊天抽屉可展开可收起', !logBefore && logOpen && !logAfter);
    await page.waitForTimeout(250);
    // 音效开关在顶栏
    t('monolocal: 音效开关在', (await page.locator('[data-testid="mono-sound"]').count()) === 1);
    // 我掷骰几圈 + 买/不买
    let rolled = 0;
    for (let i = 0; i < 90 && rolled < 3; i++) {
      const btn = page.locator('[data-testid="mono-roll"]');
      if ((await btn.count()) > 0 && (await btn.first().isEnabled())) {
        await btn.first().click().catch(() => undefined);
        rolled++;
        await page.waitForTimeout(1400);
        const yes = page.locator('[data-testid="mono-buy-yes"]');
        if ((await yes.count()) > 0) { await yes.first().click().catch(() => undefined); await page.waitForTimeout(900); }
        else {
          const no = page.locator('[data-testid="mono-buy-no"]');
          if ((await no.count()) > 0) { await no.first().click().catch(() => undefined); await page.waitForTimeout(600); }
        }
      } else {
        await page.waitForTimeout(1200);
      }
    }
    t('monolocal: 我掷骰 ≥3 次（6 人桌轮转）', rolled >= 3, `rolled=${rolled}`);
    // v4.9.125 起底部日志条已删（日志进右侧聊天抽屉）→ 改为：读屏用的最新事件非空
    const lastEv = await page.locator('[data-testid="mono-last-event"]').innerText().catch(() => '');
    t('monolocal: 事件流水在滚动', lastEv.trim().length > 0, lastEv);
    await shot(page, 'mono-local-6p-playing');
    // 返回开局页 → 自定义人数：点「自定义」展开步进 → + 到 8 → 再开 8 人桌
    await page.locator('[data-testid="mono-back"]').click();
    await page.waitForTimeout(800);
    await page.locator('[data-testid="match-size-monopoly-custom"]').click();
    await page.waitForTimeout(200);
    t('monolocal: 自定义步进展开', (await page.locator('[data-testid="match-size-monopoly-plus"]').count()) === 1);
    for (let i = 0; i < 2; i++) { await page.locator('[data-testid="match-size-monopoly-plus"]').click(); await page.waitForTimeout(120); }
    const customVal = await page.locator('[data-testid="match-size-monopoly-value"]').innerText();
    t('monolocal: 自定义 7 → +2 = 9 人', customVal.includes('9'), customVal);
    await shot(page, 'mono-setup-custom');
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1600);
    const railCards8 = await page.locator('[data-testid="mono-seat"]').count();
    t('monolocal: 9 人桌 → 8 位对手（分到四角）', railCards8 === 8, `cards=${railCards8}`);
    await shot(page, 'mono-local-9p');
    t('monolocal: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally {
    await browser.close();
  }
}

// ---------------- ② 大富翁联机：匹配浮层带人数 + 取消 + 开局补 AI ----------------
async function segMonoOnline() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await cleanupActiveRoom(page);
    await openApp(page, '大富翁');
    await pickSize(page, 'monopoly', 4);
    await page.locator('[data-testid="mono-online-match"]').click();
    await page.waitForTimeout(1500);
    const body = await page.locator('body').innerText().catch(() => '');
    t('monoonline: 匹配浮层显示 4 人桌', body.includes('正在匹配') && body.includes('4 人桌'), body.slice(0, 120));
    t('monoonline: 文案「凑满 4 人立刻开局」', body.includes('凑满') && body.includes('4') && body.includes('立刻开局'));
    await shot(page, 'mono-match-overlay');
    await page.getByRole('button', { name: '取消匹配' }).click();
    await page.waitForTimeout(800);
    const after = await page.locator('body').innerText().catch(() => '');
    t('monoonline: 取消后回开局页', !after.includes('正在匹配') && after.includes('创建联机房'));
    // 真匹配一局：5 人档 → 15s 兜底补 AI 成 5 人桌
    await pickSize(page, 'monopoly', 5);
    await page.locator('[data-testid="mono-online-match"]').click();
    let tiles = 0;
    for (let i = 0; i < 24 && tiles === 0; i++) { await page.waitForTimeout(1000); tiles = await page.locator('[data-testid^="mono-tile-"]').count().catch(() => 0); }
    t('monoonline: 15s 兜底成局（棋盘 48 格）', tiles === 48, `tiles=${tiles}`);
    const railCards = await page.locator('[data-testid="mono-seat"]').count();
    t('monoonline: 选 5 人 → 4 位对手上桌', railCards === 4, `cards=${railCards}`);
    await shot(page, 'mono-online-5p');
    // 房态接口确认人数
    const room = await page.evaluate(async () => { const r = await (await fetch('/api/online/game')).json(); return r.room ? { members: r.room.members.length, kind: r.room.kind, status: r.room.status } : null; }).catch(() => null);
    t('monoonline: 房态 5 成员 + monopoly', !!room && room.members === 5 && room.kind === 'monopoly', JSON.stringify(room));
    await page.locator('[data-testid="mono-back"]').click();
    await page.waitForTimeout(1500);
    t('monoonline: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally {
    await browser.close();
  }
}

// ---------------- ③ 骗子酒馆：人数选择 + 多对手横排 ----------------
async function segLiarLocal() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await openApp(page, '骗子酒馆');
    t('liarlocal: 人数选择器在', (await page.locator('[data-testid="match-size-liarbar"]').count()) === 1);
    await pickSize(page, 'liarbar', 6);
    const btn = await page.locator('[data-testid="lb-match"]').innerText();
    t('liarlocal: 选 6 人 → 按钮 6 人桌', btn.includes('6 人桌'), btn);
    await shot(page, 'liar-setup');
    await page.locator('[data-testid="lb-match"]').click();
    await page.waitForTimeout(1800);
    const body = await page.locator('body').innerText().catch(() => '');
    t('liarlocal: 开局成功（第 1 局）', body.includes('第 1 局'));
    const railCards = await page.locator('[data-testid="lb-rail"] > div').count();
    t('liarlocal: 6 人桌 → 对手横排 5 位', railCards === 5, `cards=${railCards}`);
    await shot(page, 'liar-local-6p');
    t('liarlocal: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally {
    await browser.close();
  }
}

// ---------------- ④ 你画我猜：主页人数选择 + 匹配浮层 + 取消 ----------------
async function segDgHome() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await cleanupActiveRoom(page);
    await openApp(page, '你画我猜');
    t('dghome: 人数选择器在', (await page.locator('[data-testid="match-size-drawguess"]').count()) === 1);
    await pickSize(page, 'drawguess', 5);
    const btn = await page.getByText('匹配陌生人', { exact: false }).first().innerText();
    t('dghome: 选 5 人 → 按钮 5 人桌', btn.includes('5 人桌'), btn);
    await shot(page, 'dg-home');
    await page.getByText('匹配陌生人', { exact: false }).first().click();
    await page.waitForTimeout(1500);
    const body = await page.locator('body').innerText().catch(() => '');
    t('dghome: 匹配浮层显示 5 人桌', body.includes('正在匹配') && body.includes('5 人桌'), body.slice(0, 120));
    await shot(page, 'dg-match-overlay');
    await page.getByRole('button', { name: '取消匹配' }).click();
    await page.waitForTimeout(800);
    t('dghome: 取消后回主页', !(await page.locator('body').innerText()).includes('正在匹配'));
    t('dghome: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally {
    await browser.close();
  }
}

// ---------------- ⑤ 谁是卧底：自定义人数 + 匹配 2 人桌兜底成局 ----------------
async function segUcHome() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await cleanupActiveRoom(page);
    await openApp(page, '谁是卧底');
    t('uchome: 人数选择器在', (await page.locator('[data-testid="match-size-undercover"]').count()) === 1);
    await page.locator('[data-testid="match-size-undercover-custom"]').click();
    await page.waitForTimeout(200);
    const val0 = await page.locator('[data-testid="match-size-undercover-value"]').innerText();
    t('uchome: 自定义默认 7 人', val0.includes('7'), val0);
    // v4.9.119 起谁是卧底最低 3 人：− 到 3 即到底
    for (let i = 0; i < 4; i++) { await page.locator('[data-testid="match-size-undercover-minus"]').click(); await page.waitForTimeout(120); } // 7 → 3 即到底（再点已禁用）
    const val = await page.locator('[data-testid="match-size-undercover-value"]').innerText();
    t('uchome: − 到下限 3 人（不越界）', val.includes('3'), val);
    t('uchome: 减号在 3 人时禁用', !(await page.locator('[data-testid="match-size-undercover-minus"]').isEnabled()));
    t('uchome: 档位里没有 2 人', (await page.locator('[data-testid="match-size-undercover-2"]').count()) === 0);
    await shot(page, 'uc-home-custom3');
    // 3 人桌真匹配 → 15s 兜底成局
    await page.getByText('匹配陌生人', { exact: false }).first().click();
    // 轮询房态接口直到成局（15s 兜底），不看页面文案（主页副标就含「描述」会误判）
    let room = null;
    for (let i = 0; i < 30 && !room; i++) {
      await page.waitForTimeout(1000);
      room = await page.evaluate(async () => { const r = await (await fetch('/api/online/game')).json(); return r.room ? { members: r.room.members.length, kind: r.room.kind, status: r.room.status, phase: r.room.uc?.phase, cfg: r.room.uc?.setup } : null; }).catch(() => null);
    }
    await page.waitForTimeout(1500); // 等 SSE 'matched' 把浮层换成对局页
    t('uchome: 浮层已换成对局页', !(await page.locator('body').innerText().catch(() => '')).includes('正在匹配'));
    t('uchome: 3 人桌成局（3 成员 + undercover + playing）', !!room && room.members === 3 && room.kind === 'undercover' && room.status === 'playing', JSON.stringify(room));
    await shot(page, 'uc-online-3p');
    await cleanupActiveRoom(page);
    t('uchome: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally {
    await browser.close();
  }
}

const mode = process.argv[2] || 'all';
if (mode === 'monolocal' || mode === 'all') { console.log('--- segMonoLocal'); await segMonoLocal().catch((e) => console.error('segMonoLocal crashed', e)); }
if (mode === 'monoonline' || mode === 'all') { console.log('--- segMonoOnline'); await segMonoOnline().catch((e) => console.error('segMonoOnline crashed', e)); }
if (mode === 'liarlocal' || mode === 'all') { console.log('--- segLiarLocal'); await segLiarLocal().catch((e) => console.error('segLiarLocal crashed', e)); }
if (mode === 'dghome' || mode === 'all') { console.log('--- segDgHome'); await segDgHome().catch((e) => console.error('segDgHome crashed', e)); }
if (mode === 'uchome' || mode === 'all') { console.log('--- segUcHome'); await segUcHome().catch((e) => console.error('segUcHome crashed', e)); }
console.log(`\n===> v49118 ${mode}: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
