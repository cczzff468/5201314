// v4.9.120 E2E：大富翁界面美化——色组条贴内侧/地契主色条贴外侧 + 有主的地整格淡染 + 类型淡底色 +
//              四角短名 + 棋子区不压字 + 手绘房子 + 奖牌排行 + 木牌标题 + 钱数变化闪动
// 用法：node scripts/e2e-v49120.mjs [all | ui | play]
// 截图落 /tmp/render/v49120-*.png（临时预览用，不入库）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const PWD = 'Test49120Aa';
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
  try { await page.screenshot({ path: `${SHOT_DIR}/v49120-${name}.png` }); } catch { /* 截图失败不影响断言 */ }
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
  const email = `e2e-v49120-${tag}-${RUN}@qq.com`;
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

/** 某格的「贴边色条」信息：返回每条绝对定位色条的边与厚度/底色 */
const tileBars = (page, idx) => page.evaluate((i) => {
  const el = document.querySelector(`[data-testid="mono-tile-${i}"]`);
  if (!el) return null;
  const bars = [...el.children]
    .filter((c) => c.tagName === 'SPAN' && getComputedStyle(c).position === 'absolute' && c.style.background)
    .map((c) => {
      // 竖条（设了 width）贴左边或右边；横条（设了 height）贴顶边或底边
      // v4.9.122 色条是离边 1.5px 的圆角胶囊：按设了哪一边判断（竖条看 left/right，横条看 top/bottom）
      const edge = c.style.width ? (c.style.left !== '' ? 'left' : 'right') : (c.style.top !== '' ? 'top' : 'bottom');
      return { edge, thick: parseFloat(c.style.height || c.style.width), bg: c.style.background, opacity: c.style.opacity || '' };
    });
  return { bg: getComputedStyle(el).backgroundColor, text: el.innerText.replace(/\s+/g, ' '), bars };
}, idx);

const { browser, page, pageErrors } = await boot('mono');
try {
  await openApp(page, '大富翁');
  await page.locator('[data-testid="match-size-monopoly-4"]').click();
  await page.locator('[data-testid="mono-match"]').click();
  await page.waitForTimeout(1800);

  if (MODE === 'all' || MODE === 'ui') {
    // ---- ① 棋盘 40 格 + 类型淡底色 ----
    t('ui: 棋盘 40 格渲染', (await page.locator('[data-testid^="mono-tile-"]').count()) === 40);
    const st = await tileBars(page, 5), ch = await tileBars(page, 7), pr = await tileBars(page, 1);
    t('ui: 车站格淡蓝底', !!st && st.bg === 'rgb(230, 239, 248)', st?.bg);
    t('ui: 机会格淡橙底', !!ch && ch.bg === 'rgb(254, 239, 217)', ch?.bg);
    t('ui: 地皮格白底', !!pr && pr.bg === 'rgb(255, 255, 255)', pr?.bg);

    // ---- ② 色组条贴棋盘内侧：下排→顶边、左列→右边、上排→底边、右列→左边 ----
    const bandOf = (x) => x?.bars.find((b) => b.thick === 5);
    t('ui: 下排格（1）色组条在顶边', bandOf(pr)?.edge === 'top', JSON.stringify(pr?.bars));
    const l = await tileBars(page, 11), tp = await tileBars(page, 21), r = await tileBars(page, 31);
    t('ui: 左列格（11）色组条在右边', bandOf(l)?.edge === 'right', JSON.stringify(l?.bars));
    t('ui: 上排格（21）色组条在底边', bandOf(tp)?.edge === 'bottom', JSON.stringify(tp?.bars));
    t('ui: 右列格（31）色组条在左边', bandOf(r)?.edge === 'left', JSON.stringify(r?.bars));

    // ---- ③ 四角短名不截断 ----
    const cornerText = async (i) => (await page.locator(`[data-testid="mono-tile-${i}"]`).innerText()).replace(/\s+/g, ' ');
    t('ui: 免费停车角显示全名', (await cornerText(20)).includes('免费停车'), await cornerText(20));
    t('ui: 监狱角显示「监狱」', (await cornerText(10)).includes('监狱'), await cornerText(10));

    // ---- ④ 开局全员在起点：棋子一排 + 站人格不显示「领 200」 ----
    const goTokens = await page.locator('[data-testid="mono-tile-0"] .mono-token').count();
    const goText = await cornerText(0);
    t('ui: 起点格 4 枚棋子', goTokens === 4, `n=${goTokens}`);
    t('ui: 站人的格子暂不显示价格/工资', !goText.includes('200'), goText);
    // v4.9.122 棋子=头像：1 人 16px / 2 人 14px / 3 人 12px / 4~5 人 10px / 6 人以上 8px
    const tokW = await page.locator('[data-testid="mono-tile-0"] .mono-token').first().evaluate((e) => e.getBoundingClientRect().width);
    t('ui: 4 人同格头像棋子 12px（v4.9.125 起整圆不叠放、排两行）', Math.abs(tokW - 12) < 0.6, `w=${tokW}`);
    t('ui: 棋子带座位标记', (await page.locator('[data-testid="mono-tile-0"] .mono-token[data-seat]').count()) === 4);
    t('ui: 地皮是城市名', (await page.locator('[data-testid="mono-tile-1"]').innerText()).includes('南京'));

    // ---- ⑤ 中央：木牌标题 + 奖牌排行 ----
    // v4.9.122 机主令：中央的黑金标题牌 / 资产排行 / 事件日志都删了，换可爱小城
    t('ui: 中央无标题牌和排行', (await page.locator('[data-testid="mono-rank"]').count()) === 0 && !(await page.locator('[data-testid="mono-center"]').innerText()).includes('大富翁'));
    t('ui: 中央小城插画已删除（v4.9.125）', (await page.locator('[data-testid="mono-center"] .mono-town').count()) === 0);
    t('ui: 对手栏无边框盒子', await page.evaluate(() => [...document.querySelectorAll('[data-testid="mono-seat"]')].every((el) => getComputedStyle(el).borderTopWidth === '0px')));
    await shot(page, 'board-start');
  }

  if (MODE === 'all' || MODE === 'play') {
    // ---- ⑥ 走几步并买地：地契主色条贴外侧 + 整格淡染 + 钱数变化闪动 ----
    await page.locator('[data-testid="mono-fast"]').click();
    const rollBtn = page.locator('[data-testid="mono-roll"]');
    let mine = -1, sawFlash = false;
    for (let step = 0; step < 600 && mine < 0; step++) {
      if ((await rollBtn.count()) > 0 && (await rollBtn.first().isEnabled().catch(() => false))) { await rollBtn.first().click().catch(() => undefined); await page.waitForTimeout(700); continue; }
      const yes = page.locator('[data-testid="mono-buy-yes"]');
      if ((await yes.count()) > 0 && (await yes.first().isEnabled().catch(() => false))) {
        const tileName = (await page.locator('[data-testid="mono-buy-yes"]').innerText()).replace(/[「」]|买下|¥\d+/g, '').trim();
        await yes.first().click().catch(() => undefined);
        await page.waitForTimeout(150);
        sawFlash = (await page.locator('[data-testid="mono-me"] .mono-cash-down').count()) > 0;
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
      await page.waitForTimeout(150);
    }
    t('play: 我买到了地', mine >= 0, `tile=${mine}`);
    t('play: 付钱后我的钱数红闪', sawFlash);
    if (mine >= 0) {
      const info = await tileBars(page, mine);
      const myColor = 'rgb(231, 76, 60)'; // 座位 1 = 我
      const tint = info?.bars.find((b) => b.opacity === '0.2');
      const ownerBar = info?.bars.find((b) => b.thick === 3.5);
      t('play: 我的地整格淡染成我的座位色', !!tint && tint.bg === myColor, JSON.stringify(info?.bars));
      t('play: 地契主圆角色条 3.5px 贴外侧', !!ownerBar && ownerBar.bg === myColor, JSON.stringify(ownerBar));
      const { inner, outer } = mine <= 10 ? { inner: 'top', outer: 'bottom' } : mine < 20 ? { inner: 'right', outer: 'left' } : mine <= 30 ? { inner: 'bottom', outer: 'top' } : { inner: 'left', outer: 'right' };
      t(`play: ${mine} 号格主色条在外侧（${outer}）`, ownerBar?.edge === outer, `edge=${ownerBar?.edge}`);
      // 车站/公用没有色组条：只在有 4px 色条时才校验朝向
      const band = info?.bars.find((b) => b.thick === 4);
      t('play: 色组胶囊仍在内侧（有色的地才校验）', !band || band.edge === inner, JSON.stringify(info?.bars));
      // 详情卡显示地契主是我
      await page.locator(`[data-testid="mono-tile-${mine}"]`).click();
      await page.waitForTimeout(400);
      const sheet = await page.locator('[data-testid="mono-tile-sheet"]').innerText().catch(() => '');
      t('play: 详情卡地契主是我', sheet.includes('你') && sheet.includes('现租'), sheet.slice(0, 80));
      await shot(page, 'tile-sheet');
      await page.getByRole('button', { name: '知道了' }).click();
    }
    // 骰子：掷出后中央两颗 30px 骰子 + 合计
    // offsetWidth 不受翻滚动画的 scale 影响
    const dieW = await page.locator('.mono-center .mono-die').first().evaluate((e) => e.offsetWidth).catch(() => -1);
    t('play: 中央骰子 34px（v4.9.125 加大）', Math.abs(dieW - 34) < 1, `w=${dieW}`);
    const center = (await page.locator('.mono-center').innerText()).replace(/\s+/g, ' ');
    t('play: 中央显示骰点合计', /= \d+/.test(center), center.slice(0, 60));
    await shot(page, 'midgame');
  }
  t('mono: 页面零报错', pageErrors.length === 0, pageErrors.slice(0, 3).join('|'));
} finally { await browser.close(); await db.$disconnect(); }
console.log(`\n${MODE}: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
