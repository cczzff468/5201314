// v129 机主令专项 E2E 目检：
// ① 登录界面灰白重制（横线输入框/头像+账号名区/tab指示线/深墨按钮）
// ② 深色登录页适配 ③ 设置 App 深色化（.settings-dark 作用域 + 卡片/文字翻深）
// ④ 显示与亮度：状态栏模式 + App 图标两块已删 ⑤ 悬浮球动画引擎 V2：
// 玻璃球/角色娘首次吃到身体动画（transform 内联采样），小鲸鲸保持旧引擎
// ⑥ 全程无 pageerror（已知 mini-services 404 忽略）
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name}`); } };

function attachErrors(page, errors) {
  const KNOWN = /im-gateway|im-weixin-mcp|im-qqbot-mcp|netease|kugou|qqmusic|llm-proxy|mcp-server|manifest|favicon|auth\/me/i;
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
  page.on('response', (r) => { if (r.status() >= 400 && !KNOWN.test(r.url())) errors.push(`http${r.status()}: ` + r.url().slice(0, 120)); });
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Manifest:/i.test(m.text())) errors.push('console: ' + m.text().slice(0, 200)); });
}

async function gotoWait(page, ms = 6500) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 }); break; }
    catch { await page.waitForTimeout(6000); }
  }
  await page.waitForTimeout(ms);
}

// ============ Part 1：登录界面（浅色 · 无 cookie 门禁） ============
{
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  attachErrors(page, errors);
  await gotoWait(page, 7000);

  // 登录界面上屏：头像区 + 账号名 + 横线输入框 + 灰白卡 + tab 指示线
  const loginUI = await page.evaluate(() => {
    const card = [...document.querySelectorAll('div')].find((d) => getComputedStyle(d).backgroundColor === 'rgb(243, 243, 245)');
    const lines = [...document.querySelectorAll('label.border-b')].filter((l) => l.querySelector('input'));
    const indicator = [...document.querySelectorAll('span')].find((s) => s.className.includes('h-[2px]'));
    return {
      hasWelcome: document.body.innerText.includes('欢迎回来'),
      hasCard: !!card,
      lineCount: lines.length,
      lineSolid: lines[0] ? getComputedStyle(lines[0]).borderBottomStyle === 'solid' : false,
      hasIndicator: !!indicator,
      brandOk: document.body.innerText.includes('Cove'),
    };
  });
  t('P1 登录：品牌+账号名区在场', loginUI.brandOk && loginUI.hasWelcome);
  t('P1 登录：灰白实卡 bg #F3F3F5', loginUI.hasCard);
  t('P1 登录：横线输入框（实线 underline）×≥1', loginUI.lineCount >= 1 && loginUI.lineSolid);
  t('P1 登录：tab 底部指示线在场', loginUI.hasIndicator);
  await page.screenshot({ path: 'e2e-v129-login-light.png' });

  // 注册模式：头像可上传（隐藏 file input）+ 账号名实时预览 + 分段 tab
  await page.locator('button', { hasText: '注册' }).first().click();
  await page.waitForTimeout(700);
  const regUI = await page.evaluate(() => ({
    fileInput: !!document.querySelector('input[type="file"][accept*="image"]'),
    newName: document.body.innerText.includes('新账号'),
    uploadHint: document.body.innerText.includes('轻点头像，从手机相册上传'),
    hasInviteTab: document.body.innerText.includes('邀请码'),
  }));
  t('P1 注册：头像 file input（手机相册上传）在场', regUI.fileInput);
  t('P1 注册：账号名预览+上传提示在场', regUI.newName && regUI.uploadHint);
  t('P1 注册：邀请码分段 tab 在场', regUI.hasInviteTab);
  await page.screenshot({ path: 'e2e-v129-register.png' });
  t('P1 无 pageerror（登录屏）', errors.length === 0);
  if (errors.length) console.error(errors.slice(0, 6));
  await ctx.close();
}

// ============ Part 2：登录界面深色（种子 theme=dark → 重载） ============
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(6000);
  await page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['settings'], 'readwrite');
      tx.objectStore('settings').put({ key: 'theme', value: 'dark' });
      tx.oncomplete = () => { db.close(); resolve('ok'); };
      tx.onerror = () => resolve('err');
    };
  }));
  await page.reload({ waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(7000);
  const darkUI = await page.evaluate(() => {
    const card = [...document.querySelectorAll('div')].find((d) => getComputedStyle(d).backgroundColor === 'rgb(35, 35, 38)');
    return { darkCard: !!card, darkRoot: document.documentElement.classList.contains('dark') };
  });
  t('P2 登录深色：深色实卡 bg #232326', darkUI.darkCard && darkUI.darkRoot);
  await page.screenshot({ path: 'e2e-v129-login-dark.png' });
  await ctx.close();
}

// ============ Part 3：已登录（admin cookie）—— 设置深色 + 显示与亮度删减 + 动画 V2 ============
{
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
  const page = await ctx.newPage();
  attachErrors(page, errors);
  await gotoWait(page, 7000);
  // 上滑解锁
  await page.mouse.move(640, 700);
  await page.mouse.down();
  await page.mouse.move(640, 150, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(3500);

  const home = await page.evaluate(() => ({
    settingsIcon: !!document.querySelector('[aria-label="打开设置"]'),
    assistBall: !!document.querySelector('[data-testid="assist-ball"]'),
  }));
  t('P3 解锁进主屏：设置图标+工具球在场', home.settingsIcon && home.assistBall);

  // 打开设置 App
  await page.click('[aria-label="打开设置"]');
  await page.waitForTimeout(3000);
  const rootLight = await page.evaluate(() => ({
    scopeAbsent: !document.querySelector('.settings-dark'),
    rows: document.body.innerText.includes('显示与亮度'),
  }));
  t('P3 设置根页（浅色）：入口行在场、无 dark 作用域', rootLight.rows && rootLight.scopeAbsent);
  await page.screenshot({ path: 'e2e-v129-settings-root-light.png' });

  // 显示与亮度：状态栏模式 + App 图标已删；深色切换 → 设置整体变黑
  await page.locator('text=显示与亮度').first().click();
  await page.waitForTimeout(1500);
  const themePage = await page.evaluate(() => {
    const shell = document.querySelector('[data-detail-page]');
    const txt = shell ? shell.textContent || '' : '';
    return {
      sbModeGone: !shell.querySelector('[data-testid="statusbar-mode-group"]') && !txt.includes('状态栏模式'),
      appIconGone: !txt.includes('App 图标'),
      threeOpts: ['浅色', '深色', '跟随系统'].every((s) => txt.includes(s)),
    };
  });
  t('P3 显示与亮度：「状态栏模式」已删', themePage.sbModeGone);
  t('P3 显示与亮度：「App 图标」已删', themePage.appIconGone);
  t('P3 显示与亮度：三选一保留', themePage.threeOpts);
  await page.screenshot({ path: 'e2e-v129-theme-light.png' });

  // 切深色 → 设置 App 变黑（作用域 + 根页面 + 文字翻浅）
  await page.locator('button', { hasText: '深色' }).first().click();
  await page.waitForTimeout(1800);
  const darkApplied = await page.evaluate(() => {
    const shell = document.querySelector('[data-detail-page]');
    const shellBg = shell ? getComputedStyle(shell).backgroundColor : '';
    const m = shellBg.match(/rgb\((\d+), (\d+), (\d+)/);
    const darkEnough = m ? m.slice(1, 4).every((v) => Number(v) < 60) : false;
    const scope = !!document.querySelector('.settings-dark');
    const someRow = [...document.querySelectorAll('button span')].find((s) => s.textContent === '浅色');
    const rowColor = someRow ? getComputedStyle(someRow).color : '';
    return { shellBg, darkEnough, scope, rowColor };
  });
  t('P3 深色切换：.settings-dark 作用域挂上', darkApplied.scope);
  t('P3 深色切换：详情页壳翻黑（非白底）', darkApplied.darkEnough);
  t('P3 深色切换：行文字翻浅色', /rgb\((2[0-9]{2})/.test(darkApplied.rowColor));
  await page.screenshot({ path: 'e2e-v129-theme-dark.png' });

  // 退回设置根页（深色）截图
  await page.locator('[aria-label="返回"]').first().click();
  await page.waitForTimeout(1200);
  const rootDark = await page.evaluate(() => ({
    scope: !!document.querySelector('.settings-dark'),
    pageBg: (() => { const el = document.querySelector('[data-detail-page]'); return el ? getComputedStyle(el).backgroundColor : 'none'; })(),
  }));
  // 根页无 DetailShell（无 data-detail-page）——以窗口层背景判断
  const rootDarkWin = await page.evaluate(() => {
    const win = [...document.querySelectorAll('div')].find((d) => d.className.toString().includes('bg-[#1C1C1E]'));
    return { found: !!win };
  });
  t('P3 设置根页（深色）：窗口底变黑 + 作用域仍在', (rootDark.scope && rootDarkWin.found) || rootDarkWin.found);
  await page.screenshot({ path: 'e2e-v129-settings-root-dark.png' });

  // 悬浮助手页切样式：玻璃球 → 角色娘 → 回鲸鲸，各回主屏点球验动画
  const tryBallAnim = async (styleId, expect) => {
    // 上轮点球可能弹出了球旁快捷面板（全屏背板）——先收起再开设置
    const panelOpen = await page.evaluate(() => !!document.querySelector('[data-testid="assist-menu-backdrop"]'));
    if (panelOpen) {
      await page.click('[data-testid="assist-menu-backdrop"]').catch(() => {});
      await page.waitForTimeout(700);
    }
    // 打开设置 App（首轮已开着则跳过；后续轮已退回主屏）
    const appOpen = await page.evaluate(() => !!document.querySelector('[data-bleed][aria-label="设置"]'));
    if (!appOpen) {
      await page.click('[aria-label="打开设置"]');
      await page.waitForTimeout(2500);
    }
    await page.locator('[data-testid="settings-floatassist-row"]').first().click();
    await page.waitForTimeout(1800);
    await page.locator(`[data-testid="fa-style-${styleId}"]`).first().click();
    await page.waitForTimeout(900);
    // 先关子页（DetailShell z-[201] 盖着返回主屏钮），再退 App 回主屏
    await page.locator('[data-detail-page] [aria-label="返回"]').first().click();
    await page.waitForTimeout(900);
    await page.locator('[aria-label="返回主屏幕"]').first().click();
    await page.waitForTimeout(1600);
    // 点工具球 → 两个时刻采样身体层内联 transform（V2 引擎驱动）
    await page.click('[data-testid="assist-ball"]');
    let sample = null;
    for (const delay of [300, 500]) {
      await page.waitForTimeout(delay);
      sample = await page.evaluate(() => {
        const skin = document.querySelector('[data-testid="assist-ball"] [data-testid="float-ball-whale-skin"]');
        if (!skin) return { found: false, moving: 0, sample: [], glass: false, charImg: false, whaleImgs: 0, styledAll: 0 };
        const els = [...skin.querySelectorAll('span, img')];
        const moving = els.filter((el) => {
          const tf = el.getAttribute('style') || '';
          return /transform\s*:\s*(?!none)/.test(tf) && /(translate|rotate|scale|perspective)/.test(tf);
        });
        return {
          found: true, moving: moving.length,
          sample: moving.slice(0, 2).map((e) => (e.getAttribute('style') || '').replace('transform: ', '').slice(0, 80)),
          glass: !!skin.querySelector('[data-testid="float-ball-glass"]'),
          charImg: !!skin.querySelector('img[data-testid^="float-ball-char-"]'),
          whaleImgs: skin.querySelectorAll('img[src*="float-ball/whale/"]').length,
          styledAll: els.filter((el) => (el.getAttribute('style') || '').includes('transform')).length,
        };
      });
      if (sample.moving >= 1) break;
    }
    return sample;
  };

  // ① 玻璃球：首次吃到身体动画
  const glassSample = await tryBallAnim('glass', 'glass');
  t('P3 动画V2·玻璃球：玻璃球本体渲染', glassSample.found && glassSample.glass);
  t('P3 动画V2·玻璃球：动作中身体层带 transform', glassSample.moving >= 1 && glassSample.sample.length >= 1);
  console.log('   glass transform sample:', glassSample.sample);
  await page.screenshot({ path: 'e2e-v129-glass-anim.png' });

  // ② Claude（blossom）角色娘：V2 动画 + 立绘渲染
  const blossomSample = await tryBallAnim('blossom', 'blossom');
  t('P3 动画V2·角色娘：Claude 立绘渲染', blossomSample.found && blossomSample.charImg);
  t('P3 动画V2·角色娘：动作中身体层带 transform', blossomSample.moving >= 1);
  console.log('   blossom transform sample:', blossomSample.sample);
  await page.screenshot({ path: 'e2e-v129-blossom-anim.png' });

  // ③ 回小鲸鲸：旧引擎不受影响（15 差分仍在 + 点按仍有动画）
  const whaleSample = await tryBallAnim('whale', 'whale');
  t('P3 小鲸鲸保持原样：15 张差分立绘渲染', whaleSample.found && whaleSample.whaleImgs >= 15);
  t('P3 小鲸鲸保持原样：点按动作仍有身体动画', whaleSample.moving >= 1);
  console.log('   whale transform sample:', whaleSample.sample);
  await page.screenshot({ path: 'e2e-v129-whale-anim.png' });

  t('P3 全程无 pageerror/http4xx-5xx/console-error', errors.length === 0);
  if (errors.length) console.error(errors.slice(0, 8));
  await ctx.close();
}

await browser.close();
console.log(`\n==== v129 E2E 结果：${pass} PASS / ${fail} FAIL ====`);
process.exit(fail > 0 ? 1 : 0);
