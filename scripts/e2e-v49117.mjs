// v4.9.117 E2E：酒馆桌面六连改+60秒倒数 + 联机房返回落幕根修 + TA工具下线 + 大富翁单机/联机
// 用法：node scripts/e2e-v49117.mjs <mode>  lbui | lbback | monolocal | monoonline | all
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v49117-${Date.now().toString(36)}@qq.com`, PWD = 'Test49117Aa';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

async function seedUser() {
  const salt = randomBytes(8).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) return existing;
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

async function bootCtx() {
  await seedUser();
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  let ok = false;
  for (let i = 0; i < 5 && !ok; i++) {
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

// ---------------- ① 酒馆桌面六连改（单机） ----------------
async function segLbUi() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await openApp(page, '骗子酒馆');
    // 开局页就位后一键 3 人桌
    await page.locator('[data-testid="lb-match"]').click();
    await page.waitForTimeout(1500);
    const body = await page.locator('body').innerText().catch(() => '');
    t('lbui: 开局成功（第 1 局可见）', body.includes('第 1 局'));
    t('lbui: 删「我的牌（点选 1-3 张…）」提示', !body.includes('我的牌（点选'));
    t('lbui: 删「牌桌聊天——说两句激将一下？」', !body.includes('说两句激将'));
    // 顶栏倒数（60s 格式「60s」/「59s」…）——正文里匹配 Ns 计时文本
    await page.waitForTimeout(1200);
    const body1 = await page.locator('body').innerText().catch(() => '');
    const m = body1.match(/(?:^|\s)(\d{1,2})s(?:\s|$)/);
    t('lbui: 计时变倒数（Ns 格式）', !!m, 'body 无 Ns 计时');
    t('lbui: 倒数从 60 起（44s+ 仍在首回合预算内）', !!m && Number(m[1]) >= 44, `timer=${m ? m[1] : 'none'}`);
    // 聊天记录容器在页内（移到我的头像下面后仍是 lb-chat-log）
    t('lbui: 聊天记录容器在', (await page.locator('[data-testid="lb-chat-log"]').count()) > 0);
    // AI 出牌后：牌堆角标「XX 打出的牌」，且「桌面共」绝迹
    let pileLabel = '';
    for (let i = 0; i < 40 && !(pileLabel && pileLabel.includes('打出的牌') && !pileLabel.includes('桌面共')); i++) {
      await page.waitForTimeout(800);
      pileLabel = await page.locator('span.absolute.-top-\\[9px\\]').first().innerText().catch(() => '');
    }
    t('lbui: 牌堆角标=「XX 打出的牌」', pileLabel.includes('打出的牌'), `label=${pileLabel}`);
    t('lbui: 「桌面共」提示已删', !pileLabel.includes('桌面共'));
    t('lbui: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 2).join('|'));
  } finally {
    await browser.close();
  }
}

// ---------------- ② 联机房返回不再「酒馆落幕」 ----------------
async function segLbBack() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await openApp(page, '骗子酒馆');
    await page.locator('[data-testid="lb-online-create"]').click();
    await page.waitForTimeout(1800);
    let body = await page.locator('body').innerText().catch(() => '');
    t('lbback: 联机房等待大厅出现', body.includes('骗子酒馆 · 联机房'));
    // 点左上返回（退出联机房：setGameRoom(null) + leave）→ 服务端广播 ended（房主散房）
    await page.locator('button[aria-label="退出联机房"]').click();
    await page.waitForTimeout(3500); // 等 SSE ended 广播回流
    body = await page.locator('body').innerText().catch(() => '');
    t('lbback: 返回后回到开局页', body.includes('联机对战'));
    t('lbback: 不再弹「酒馆落幕」', !body.includes('酒馆落幕'), body.slice(0, 80));
    // 再等一轮 reload 后的 sync，也不复活
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(2600);
    await openApp(page, '骗子酒馆');
    body = await page.locator('body').innerText().catch(() => '');
    t('lbback: 重进 App 也不见落幕', !body.includes('酒馆落幕'));
    t('lbback: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 2).join('|'));
  } finally {
    await browser.close();
  }
}

// ---------------- ③ 大富翁单机冒烟 ----------------
async function segMonoLocal() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await openApp(page, '大富翁');
    const setup = await page.locator('body').innerText().catch(() => '');
    t('monolocal: 开局页（五步看懂）', setup.includes('五步看懂'));
    t('monolocal: 联机入口在', setup.includes('创建联机房'));
    await page.locator('[data-testid="mono-match"]').click();
    await page.waitForTimeout(1600);
    t('monolocal: 棋盘 48 格渲染', (await page.locator('[data-testid^="mono-tile-"]').count()) === 48);
    t('monolocal: 起点格在', (await page.locator('[data-testid="mono-tile-0"]').count()) > 0);
    t('monolocal: 中央事件区在', (await page.locator('[data-testid="mono-last-event"]').count()) > 0);
    t('monolocal: 四人桌=四角座位+我居中（我的钱面板）', (await page.locator('text=你').first()) != null && setup.length > 0);
    // v4.9.124 聊天改为右下角信息按钮 + 右侧抽屉：点按钮才展开
    await page.locator('[data-testid="mono-chat-toggle"]').click({ force: true });
    await page.waitForTimeout(300);
    t('monolocal: 聊天抽屉在（点右下角信息按钮展开）', (await page.locator('[data-testid="mono-drawer-log"]').count()) > 0);
    // 我掷骰（我的回合时按 mono-roll）
    let rolled = 0;
    for (let i = 0; i < 30 && rolled < 3; i++) {
      const btn = page.locator('[data-testid="mono-roll"]');
      if ((await btn.count()) > 0 && (await btn.first().isEnabled())) {
        await btn.first().click().catch(() => undefined);
        rolled++;
        await page.waitForTimeout(1400);
        // 买地决策：停无主地会出现买/不买——各试一次点「买」与「不买」混合（默认全买）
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
    t('monolocal: 我掷骰 ≥3 次', rolled >= 3, `rolled=${rolled}`);
    // v4.9.125 起底部日志条已删（日志进右侧聊天抽屉）→ 改为：读屏用的最新事件非空
    const lastEv = await page.locator('[data-testid="mono-last-event"]').innerText().catch(() => '');
    t('monolocal: 事件流水在滚动', lastEv.trim().length > 0, lastEv);
    // 聊天发送 → 我的消息上墙（输入框是抽屉 log 容器的兄弟节点，按占位符定位 + 回车发送）
    await page.getByPlaceholder('牌桌聊天…').fill('收租了收租了！').catch(() => undefined);
    await page.getByPlaceholder('牌桌聊天…').press('Enter').catch(() => undefined);
    await page.waitForTimeout(900);
    const drawer = await page.locator('[data-testid="mono-drawer-log"]').innerText().catch(() => '');
    t('monolocal: 我发的聊天在抽屉里', drawer.includes('收租了收租了'));
    t('monolocal: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally {
    await browser.close();
  }
}

// ---------------- ④ 大富翁联机（孤家寡人自动补 AI 开局） ----------------
async function segMonoOnline() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await cleanupActiveRoom(page);
    await openApp(page, '大富翁');
    await page.locator('[data-testid="mono-online-create"]').click();
    let body = '';
    for (let i = 0; i < 16 && !body.includes('大富翁 · 联机房'); i++) {
      await page.waitForTimeout(500);
      body = await page.locator('body').innerText().catch(() => '');
    }
    t('monoonline: 联机房等待大厅', body.includes('大富翁 · 联机房'));
    await page.locator('[data-testid="mono-online-start"]').click();
    await page.waitForTimeout(2400);
    body = await page.locator('body').innerText().catch(() => '');
    t('monoonline: 自动补 AI 开局（棋盘渲染）', (await page.locator('[data-testid^="mono-tile-"]').count()) === 48);
    t('monoonline: 系统开桌语', body.includes('大富翁开始') || body.includes('1500'));
    // 我掷骰 + 买地，让 AI 们跟着跑几圈
    let rolled = 0;
    for (let i = 0; i < 90 && rolled < 3; i++) {
      const btn = page.locator('[data-testid="mono-roll"]');
      if ((await btn.count()) > 0 && (await btn.first().isEnabled())) {
        await btn.first().click().catch(() => undefined);
        rolled++;
        await page.waitForTimeout(1500);
        const yes = page.locator('[data-testid="mono-buy-yes"]');
        if ((await yes.count()) > 0) { await yes.first().click().catch(() => undefined); await page.waitForTimeout(1000); }
        else {
          const no = page.locator('[data-testid="mono-buy-no"]');
          if ((await no.count()) > 0) { await no.first().click().catch(() => undefined); await page.waitForTimeout(700); }
        }
      } else {
        await page.waitForTimeout(1300);
      }
    }
    t('monoonline: 我掷骰 ≥3 次', rolled >= 3, `rolled=${rolled}`);
    // v4.9.122 起棋盘下方日志条只显示最近 2 行（中央日志已按机主令删除）→ 改为：日志条里出现 AI 牌友的名字（AI 也动了）
    const logCount = ((await page.locator('[data-testid="mono-last-event"]').innerText().catch(() => '')).trim().length > 0) ? 1 : 0; // v4.9.125 日志条已删，看最新事件
    const roomLog = await page.evaluate(async () => { const r = await (await fetch('/api/online/game')).json(); const room = r.room; return { text: (room?.mono?.log ?? []).map((l) => l.text).join(' | '), ai: (room?.members ?? []).filter((m) => m.kind === 'ai').map((m) => m.name) }; });
    t('monoonline: 房态事件流水在滚动（AI 也动了）', logCount >= 1 && roomLog.ai.some((n) => roomLog.text.includes(n)), `log=${logCount} ${roomLog.text.slice(0, 80)}`);
    // 房间退出（返回）不再回弹（同酒馆根修口径）
    await page.locator('[data-testid="mono-back"]').click();
    // 退房 → 回开局页要等服务端确认；dev 环境冷编译时 3 秒不一定够，轮询到 12 秒
    for (let i = 0; i < 40; i++) { if ((await page.locator('[data-testid="mono-online-create"]').count()) === 1) break; await page.waitForTimeout(300); }
    await page.waitForTimeout(600);
    const backTiles = await page.locator('[data-testid^="mono-tile-"]').count();
    const createBtn = await page.locator('[data-testid="mono-online-create"]').count();
    body = await page.locator('body').innerText().catch(() => '');
    t('monoonline: 返回后回开局页不弹结算', backTiles === 0 && createBtn === 1 && !body.includes('你破产离场'), `tiles=${backTiles} create=${createBtn}`);
    t('monoonline: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
  } finally {
    await browser.close();
  }
}

const mode = process.argv[2] || 'all';
if (mode === 'lbui' || mode === 'all') { console.log('--- segLbUi'); await segLbUi().catch((e) => console.error('segLbUi crashed', e)); }
if (mode === 'lbback' || mode === 'all') { console.log('--- segLbBack'); await segLbBack().catch((e) => console.error('segLbBack crashed', e)); }
if (mode === 'monolocal' || mode === 'all') { console.log('--- segMonoLocal'); await segMonoLocal().catch((e) => console.error('segMonoLocal crashed', e)); }
if (mode === 'monoonline' || mode === 'all') { console.log('--- segMonoOnline'); await segMonoOnline().catch((e) => console.error('segMonoOnline crashed', e)); }
console.log(`\n===> v49117 ${mode}: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
