// v130 机主令专项 E2E 目检：
// ① 登录界面布局合理化：头像+账号名区收进表单卡内居中列、顶部留白压缩、
//    主 segment 与次级 tab 双层级指示线、底部切换链不被截断
// ② DevCodeHint 改版：开发模式说明卡 + 一键填入/复制 + 点「填入」验证码入框
// ③ 登录深色实卡 ④ 四位角色娘脸部动画差分化：16 张差分叠层渲染 + 真表情换帧
//    （点按动作帧 + 真眨眼帧）+ 旧「叠层画眼」不再出现 ⑤ 小鲸鲸 15 差分不受影响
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

// ============ Part 1：登录界面布局（浅色）+ DevCodeHint 流程 ============
{
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  attachErrors(page, errors);
  await gotoWait(page, 7000);

  // 布局：头像/账号名区收进表单卡内（卡内含头像元素+账号名+提示文案）
  const loginUI = await page.evaluate(() => {
    const card = [...document.querySelectorAll('div')].find((d) => getComputedStyle(d).backgroundColor === 'rgb(243, 243, 245)');
    const lines = [...document.querySelectorAll('label.border-b')].filter((l) => l.querySelector('input'));
    const bigIndicator = [...document.querySelectorAll('span')].find((s) => s.className.includes('h-[2.5px]'));
    const smallIndicator = [...document.querySelectorAll('span')].find((s) => s.className.includes('h-[1.5px]'));
    // 头像区是否在卡内（卡的后代中有 rounded-full 头像圆 + 「登录后将使用此账号」提示）
    const avatarInCard = card ? !!card.querySelector('.rounded-full') && (card.textContent || '').includes('登录后将使用此账号') : false;
    return {
      brandOk: document.body.innerText.includes('Cove'),
      hasCard: !!card,
      avatarInCard,
      lineCount: lines.length,
      lineSolid: lines[0] ? getComputedStyle(lines[0]).borderBottomStyle === 'solid' : false,
      hasBigIndicator: !!bigIndicator,
      hasSmallIndicator: !!smallIndicator,
      hasBottomLink: document.body.innerText.includes('还没有账号'),
    };
  });
  t('P1 品牌在场', loginUI.brandOk);
  t('P1 头像+账号名区已收进表单卡内（居中列）', loginUI.hasCard && loginUI.avatarInCard);
  t('P1 横线输入框（实线 underline）', loginUI.lineCount >= 1 && loginUI.lineSolid);
  t('P1 双层级 tab：主 segment 粗指示线 + 次级 tab 细指示线', loginUI.hasBigIndicator && loginUI.hasSmallIndicator);
  t('P1 底部切换链在场（未被挤出）', loginUI.hasBottomLink);
  await page.screenshot({ path: 'e2e-v130-login-light.png' });

  // DevCodeHint 流程：注册 → 填 QQ 邮箱 → 获取验证码 → 说明卡 + 一键填入
  await page.locator('button', { hasText: '注册' }).first().click();
  await page.waitForTimeout(900);
  const regUI = await page.evaluate(() => ({
    fileInput: !!document.querySelector('input[type="file"][accept*="image"]'),
    newName: document.body.innerText.includes('新账号'),
    uploadHint: document.body.innerText.includes('轻点头像，从手机相册上传'),
    hasInviteTab: document.body.innerText.includes('邀请码'),
    hasSmallIndicator: [...document.querySelectorAll('span')].some((s) => s.className.includes('h-[1.5px]')),
  }));
  t('P1 注册：头像 file input（手机相册上传）在场', regUI.fileInput);
  t('P1 注册：账号名预览+上传提示在场', regUI.newName && regUI.uploadHint);
  t('P1 注册：邀请码次级 tab 在场', regUI.hasInviteTab && regUI.hasSmallIndicator);

  const devEmail = `e2e130${Math.floor(Math.random() * 900000 + 100000)}@qq.com`;
  await page.locator('input[placeholder*="QQ 邮箱"]').fill(devEmail);
  await page.locator('button', { hasText: '获取验证码' }).click();
  await page.waitForTimeout(2200);
  const devUI = await page.evaluate(() => ({
    devCard: document.body.innerText.includes('开发模式 · 服务器未配置邮箱发信'),
    hasFill: [...document.querySelectorAll('button')].some((b) => (b.textContent || '').includes('填入')),
    hasCopy: [...document.querySelectorAll('button')].some((b) => (b.textContent || '').includes('复制')),
  }));
  t('P1 DevCodeHint：开发模式说明卡在场（一句说清原因）', devUI.devCard);
  t('P1 DevCodeHint：一键填入 + 复制按钮在场', devUI.hasFill && devUI.hasCopy);
  await page.screenshot({ path: 'e2e-v130-register.png' });

  // 点「填入」→ 验证码自动进输入框
  await page.locator('button', { hasText: '填入' }).first().click();
  await page.waitForTimeout(500);
  const codeVal = await page.locator('input[placeholder="6 位验证码"]').first().inputValue();
  t('P1 DevCodeHint：点「填入」验证码自动入框（6 位）', /^\d{6}$/.test(codeVal));
  await page.screenshot({ path: 'e2e-v130-devcode.png' });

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
    const avatarInCard = card ? (card.textContent || '').includes('登录后将使用此账号') : false;
    return { darkCard: !!card, avatarInCard, darkRoot: document.documentElement.classList.contains('dark') };
  });
  t('P2 登录深色：深色实卡 bg #232326 + 头像区在卡内', darkUI.darkCard && darkUI.avatarInCard && darkUI.darkRoot);
  await page.screenshot({ path: 'e2e-v130-login-dark.png' });
  await ctx.close();
}

// ============ Part 3：已登录（admin cookie）—— 角色娘脸部动画差分验证 ============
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

  // 切样式 → 回主屏（v129 同款导航；面板背板先收起）
  const setStyle = async (styleId) => {
    const panelOpen = await page.evaluate(() => !!document.querySelector('[data-testid="assist-menu-backdrop"]'));
    if (panelOpen) {
      await page.click('[data-testid="assist-menu-backdrop"]').catch(() => {});
      await page.waitForTimeout(700);
    }
    const appOpen = await page.evaluate(() => !!document.querySelector('[data-bleed][aria-label="设置"]'));
    if (!appOpen) {
      await page.click('[aria-label="打开设置"]');
      await page.waitForTimeout(2500);
    }
    await page.locator('[data-testid="settings-floatassist-row"]').first().click();
    await page.waitForTimeout(1800);
    await page.locator(`[data-testid="fa-style-${styleId}"]`).first().click();
    await page.waitForTimeout(900);
    await page.locator('[data-detail-page] [aria-label="返回"]').first().click();
    await page.waitForTimeout(900);
    await page.locator('[aria-label="返回主屏幕"]').first().click();
    await page.waitForTimeout(1600);
  };

  // 采当前表情帧（opacity-100 的差分 img src）
  const sampleActive = () => page.evaluate(() => {
    const skin = document.querySelector('[data-testid="assist-ball"] [data-testid="float-ball-whale-skin"]');
    if (!skin) return { found: false };
    const imgs = [...skin.querySelectorAll('img')];
    const active = imgs.find((i) => (i.className || '').includes('opacity-100') && i.complete && i.naturalWidth > 0);
    return {
      found: true,
      activeSrc: active ? active.getAttribute('src') : null,
      imgs: imgs.length,
      overlayEyes: !!skin.querySelector('[data-testid^="char-eyes-"]'),
    };
  });

  // ① Claude（blossom）：16 张差分叠层 + 真表情换帧 + 叠层画眼已退役
  await setStyle('blossom');
  const bStack = await sampleActive();
  t('P3 Claude：差分叠层 16 张（base+15 差分）', bStack.found && bStack.imgs === 16);
  t('P3 Claude：旧「叠层画眼」已退役（无 char-eyes-*）', bStack.found && !bStack.overlayEyes);
  t('P3 Claude：当前帧渲染正常（有激活差分）', bStack.found && !!bStack.activeSrc);

  // 点按动作 → 2s 内采到非 base 表情帧（真差分换帧）
  await page.click('[data-testid="assist-ball"]');
  let actionFrame = null;
  for (const delay of [250, 450, 650, 900]) {
    await page.waitForTimeout(delay);
    const s = await sampleActive();
    if (s.activeSrc && /\/blossom\/(happy|angry|dizzy|xx|shy|sad|think|oh|wink|eat|read|hug|sit|inspect|blink)\.webp/.test(s.activeSrc)) { actionFrame = s.activeSrc; break; }
  }
  t('P3 Claude：点按动作真表情差分帧上场', !!actionFrame);
  console.log('   blossom action frame:', actionFrame);
  await page.screenshot({ path: 'e2e-v130-blossom-face.png' });

  // 真眨眼帧：动作结束后等 idle 随机眨眼（2.4~5.4s 一次，140ms 短）
  let blinkFrame = null;
  for (let i = 0; i < 30 && !blinkFrame; i++) {
    await page.waitForTimeout(300);
    const s = await sampleActive();
    if (s.activeSrc && /\/blossom\/blink\.webp/.test(s.activeSrc)) blinkFrame = s.activeSrc;
  }
  t('P3 Claude：idle 真眨眼 blink 差分帧捕捉到', !!blinkFrame);
  console.log('   blossom blink frame:', blinkFrame);

  // ② Grok（vampire）：差分叠层 16 张速查
  await setStyle('vampire');
  const vStack = await sampleActive();
  t('P3 Grok：差分叠层 16 张', vStack.found && vStack.imgs === 16);

  // ③ Gemini / ChatGPT 差分文件全部可加载（HTTP 200 抽查 src 清单）
  const styleDirs = { starcat: 'starcat', dragon: 'dragon' };
  for (const [styleId, dir] of Object.entries(styleDirs)) {
    const ok = await page.evaluate(async (dir) => {
      const exprs = ['blink','happy','angry','dizzy','xx','shy','sad','think','oh','wink','eat','read','hug','sit','inspect'];
      const results = await Promise.all(exprs.map((e) => new Promise((res) => {
        const img = new Image();
        img.onload = () => res(true);
        img.onerror = () => res(false);
        img.src = `/img/float-ball/chars/${dir}/${e}.webp`;
      })));
      return results.every((r) => r);
    }, dir);
    t(`P3 ${styleId === 'starcat' ? 'Gemini' : 'ChatGPT'}：15 张差分全部可加载`, ok);
  }

  // ④ 回小鲸鲸：15 张差分不受影响
  await setStyle('whale');
  const wStack = await page.evaluate(() => {
    const skin = document.querySelector('[data-testid="assist-ball"] [data-testid="float-ball-whale-skin"]');
    if (!skin) return { found: false, whaleImgs: 0 };
    return { found: true, whaleImgs: skin.querySelectorAll('img[src*="float-ball/whale/"]').length };
  });
  t('P3 小鲸鲸保持原样：15 张差分立绘渲染', wStack.found && wStack.whaleImgs >= 15);
  await page.screenshot({ path: 'e2e-v130-whale.png' });

  t('P3 全程无 pageerror/http4xx-5xx/console-error', errors.length === 0);
  if (errors.length) console.error(errors.slice(0, 8));
  await ctx.close();
}

await browser.close();
console.log(`\n==== v130 E2E 结果：${pass} PASS / ${fail} FAIL ====`);
process.exit(fail > 0 ? 1 : 0);
