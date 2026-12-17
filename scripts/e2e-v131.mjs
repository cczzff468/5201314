// v131 机主令专项 E2E 目检：
// ① 登录界面「名字和账号是两个」：卡顶左头像+右两行（名字/账号标签行），账号实时跟随输入；
//    注册字段改名（名字/账号·QQ邮箱）
// ② 讯飞 MaaS 模型清单：/api/settings/models 对 maas-api.cn-huabei-1.xf-yun.com/v2
//    （无 Key，网关 401）返回 22 个内置常用模型 + 说明 hint；spark-api-open 8 个；
//    未知域名不给内置清单
// ③ 自定义悬浮球脸部动画删除重建：上传未标定 → 无脸部叠层（旧版错位贴片根除）；
//    对齐眼睛编辑器（拖准星/眨眼预览/保存/已对齐徽标/持久化）；标定后动作表情
//    叠层（custom-eyes-*/custom-glasses）长在脸上；内置鲸鲸 15 差分/角色娘 16 差分不受影响
// ④ 全程无 pageerror（已知 404 忽略）
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const browser = await chromium.launch();
let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name}`); } };

function attachErrors(page, errors) {
  const KNOWN = /im-gateway|im-weixin-mcp|im-qqbot-mcp|netease|kugou|qqmusic|llm-proxy|mcp-server|manifest|favicon|auth\/me|maas-api|xf-yun|example\.com|api\/settings\/models/i;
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

// ============ Part 1：登录界面 名字/账号两行（浅色） ============
{
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  attachErrors(page, errors);
  await gotoWait(page, 7000);

  const loginUI = await page.evaluate(() => {
    const card = [...document.querySelectorAll('div')].find((d) => getComputedStyle(d).backgroundColor === 'rgb(243, 243, 245)');
    const txt = (card?.textContent) || '';
    const preview = document.querySelector('[data-testid="auth-account-preview"]');
    return {
      hasCard: !!card,
      nameLabel: txt.includes('名字'),
      accountLabel: txt.includes('账号'),
      previewText: (preview?.textContent || '').trim(),
      avatarInCard: card ? !!card.querySelector('.rounded-full') : false,
      accountFieldPlaceholder: ((card?.querySelector('input[autocomplete="username"]')) || {}).placeholder || '',
    };
  });
  t('P1 灰白实卡在场', loginUI.hasCard);
  t('P1 卡顶两行：名字 + 账号 两个标签都在卡内', loginUI.nameLabel && loginUI.accountLabel);
  t('P1 头像在卡内（左头像布局）', loginUI.avatarInCard);
  t('P1 账号行占位文案「输入邮箱或用户名」', loginUI.previewText === '输入邮箱或用户名');
  t('P1 账号输入框标明「账号（邮箱或用户名）」', loginUI.accountFieldPlaceholder === '账号（邮箱或用户名）');

  // 账号行实时跟随输入
  await page.locator('input[autocomplete="username"]').fill('e2e-v131@qq.com');
  await page.waitForTimeout(300);
  const previewAfter = await page.evaluate(() => (document.querySelector('[data-testid="auth-account-preview"]')?.textContent || '').trim());
  t('P1 输入账号 → 账号行实时更新', previewAfter === 'e2e-v131@qq.com');
  await page.screenshot({ path: 'e2e-v131-login-light.png' });

  // 注册 tab：字段改名（名字 / 账号·QQ邮箱）
  await page.locator('button', { hasText: '注册' }).first().click();
  await page.waitForTimeout(600);
  const regUI = await page.evaluate(() => {
    const inputs = [...document.querySelectorAll('input')].map((i) => i.placeholder);
    return {
      nameField: inputs.some((p) => p === '名字（2~20 位）'),
      accountField: inputs.some((p) => p === '账号 · QQ 邮箱（@qq.com）'),
    };
  });
  t('P1 注册字段：名字（2~20 位）', regUI.nameField);
  t('P1 注册字段：账号 · QQ 邮箱（@qq.com）', regUI.accountField);
  // 注册模式名字行实时预览
  await page.locator('input[autocomplete="username"]').first().fill('测试名字');
  await page.waitForTimeout(300);
  const regName = await page.evaluate(() => {
    const card = [...document.querySelectorAll('div')].find((d) => getComputedStyle(d).backgroundColor === 'rgb(243, 243, 245)');
    return (card?.textContent || '').includes('测试名字');
  });
  t('P1 注册输入名字 → 名字行实时更新', regName);
  await page.screenshot({ path: 'e2e-v131-register.png' });

  // 深色：写 IndexedDB 主题再刷新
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
  const darkUI = await page.evaluate(() => ({
    darkCard: !![...document.querySelectorAll('div')].find((d) => getComputedStyle(d).backgroundColor === 'rgb(35, 35, 38)'),
    darkRoot: document.documentElement.classList.contains('dark'),
    labels: !!document.querySelector('.dark [data-testid="auth-account-preview"]'),
  }));
  t('P1 深色：实卡 #232326 + 名字/账号两行可见', darkUI.darkCard && darkUI.darkRoot && darkUI.labels);
  await page.screenshot({ path: 'e2e-v131-login-dark.png' });

  t('P1 全程无 pageerror（登录浅/深+注册）', errors.length === 0);
  if (errors.length) console.error(errors.slice(0, 6));
  await ctx.close();
}

// ============ Part 2：讯飞 MaaS 内置模型清单（服务器路由） ============
{
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  attachErrors(page, errors);
  await gotoWait(page, 3000);

  // 讯飞星辰 MaaS（用户填的正是这个地址；沙箱无 Key → 网关 401 → 内置清单）
  const xf = await page.evaluate(async () => {
    const res = await fetch('/api/settings/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://maas-api.cn-huabei-1.xf-yun.com/v2', apiKey: '' }),
    });
    return await res.json();
  });
  t('P2 讯飞 MaaS：返回 22 个内置模型', Array.isArray(xf.models) && xf.models.length === 22);
  t('P2 讯飞 MaaS：含 xopqwen36v35b / xsparkx2 / xopglm52', ['xopqwen36v35b', 'xsparkx2', 'xopglm52'].every((m) => xf.models?.includes(m)));
  t('P2 讯飞 MaaS：hint 说明来自官方文档', typeof xf.hint === 'string' && xf.hint.includes('讯飞星辰 MaaS') && xf.hint.includes('官方文档'));

  // 讯飞星火 OpenAI 兼容端点（带 chat/completions 后缀也要能匹配）
  const spark = await page.evaluate(async () => {
    const res = await fetch('/api/settings/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://spark-api-open.xf-yun.com/v1/chat/completions', apiKey: '' }),
    });
    return await res.json();
  });
  t('P2 讯飞星火：返回 8 个内置模型（generalv3.5/4.0Ultra 在）', Array.isArray(spark.models) && spark.models.length === 8 && spark.models.includes('generalv3.5') && spark.models.includes('4.0Ultra'));

  // 未知域名：不得给内置清单（走通用错误/提示，不误匹配）
  const unknown = await page.evaluate(async () => {
    const res = await fetch('/api/settings/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://api.deepseek.com/v1/chat/completions', apiKey: '' }),
    });
    const data = await res.json();
    return { models: data.models ?? [], hint: data.hint ?? '', error: data.error ?? '' };
  });
  t('P2 DeepSeek（未知清单服务商）：不给讯飞清单（正常拉取或通用提示）', !(unknown.models || []).includes('xopqwen36v35b'));

  t('P2 全程无 pageerror', errors.length === 0);
  if (errors.length) console.error(errors.slice(0, 6));
  await ctx.close();
}

// ============ Part 3：超管登录 → 悬浮助手：自定义脸部动画重建 ============
{
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  attachErrors(page, errors);
  await gotoWait(page, 7000);

  // 登录（机主写死超管：用户名 20060620 / 密码 123456）
  await page.locator('input[autocomplete="username"]').fill('20060620');
  await page.locator('input[autocomplete="current-password"]').fill('123456');
  await page.locator('button', { hasText: '登录' }).last().click();
  await page.waitForTimeout(6000);
  // 上滑解锁进主屏
  await page.mouse.move(640, 700);
  await page.mouse.down();
  await page.mouse.move(640, 150, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(3500);
  const home = await page.evaluate(() => ({
    settingsIcon: !!document.querySelector('[aria-label="打开设置"]'),
  }));
  t('P3 登录+解锁进主屏', home.settingsIcon);

  // 打开设置 → 悬浮助手
  await page.click('[aria-label="打开设置"]');
  await page.waitForTimeout(2500);
  await page.locator('[data-testid="settings-floatassist-row"]').first().click();
  await page.waitForTimeout(2500);

  // ---- 3a. 上传一张测试立绘（canvas 画：天蓝底 + 肤色脸 + 双眼在 40%/60% × 32.1%） ----
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 200; c.height = 280;
    const g = c.getContext('2d');
    g.fillStyle = '#7EC8F0'; g.fillRect(0, 0, 200, 280);                 // 天蓝底（与主体色差大，泛洪去底干净）
    g.fillStyle = '#FFE0C7'; g.beginPath(); g.arc(100, 90, 55, 0, Math.PI * 2); g.fill();  // 脸（中心 50%,32.1%）
    g.fillStyle = '#8B5A2B'; g.beginPath(); g.arc(100, 48, 42, Math.PI, 0); g.fill();      // 头发
    g.fillStyle = '#3A2E24';                                              // 双眼：40%/60% × 32.1%
    g.beginPath(); g.ellipse(80, 90, 7, 9, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(120, 90, 7, 9, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#C96A6A'; g.lineWidth = 3; g.beginPath(); g.arc(100, 102, 18, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke(); // 笑嘴
    g.fillStyle = '#FF9EB5'; g.fillRect(72, 196, 56, 74);                // 身体
    return c.toDataURL('image/png');
  });
  await page.evaluate(async ({ url }) => {
    const blob = await (await fetch(url)).blob();
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'e2e-face.png', { type: 'image/png' }));
    const input = document.querySelector('[data-testid="fa-custom-file"]');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, { url: dataUrl });
  await page.waitForTimeout(2500);
  // 命名卡 → 填名 → 保存并使用
  await page.locator('[data-testid="fa-custom-name-input"]').fill('测试球');
  await page.locator('[data-testid="fa-custom-name-save"]').click();
  await page.waitForTimeout(2000);

  const uploaded = await page.evaluate(() => ({
    customBall: !!document.querySelector('[data-testid="float-ball-custom-skin"]'),
    entry: !!document.querySelector('[data-testid="fa-custom-item"]'),
    badge: !!document.querySelector('[data-testid="fa-aligned-badge"]'),
    alignBtn: !!document.querySelector('[data-testid="fa-custom-align"]'),
  }));
  t('P3a 上传入库并即用：预览球=自定义（float-ball-custom-skin）', uploaded.customBall);
  t('P3a 样式库条目在场，未标定无「已对齐」徽标', uploaded.entry && !uploaded.badge);
  t('P3a 对齐眼睛（准星）按钮在场', uploaded.alignBtn);

  // ---- 3b. 未标定：点预览球触发动作，不得出现任何脸部叠层（旧版错位贴片根除） ----
  let sawFaceOverlay = false;
  for (let i = 0; i < 6 && !sawFaceOverlay; i++) {
    await page.locator('[data-testid="fa-preview-ball"]').click({ force: true }).catch(() => {});
    await page.waitForTimeout(900);
    sawFaceOverlay = await page.evaluate(() =>
      !!document.querySelector('[data-testid^="custom-eyes-"], [data-testid="custom-glasses"], [data-testid="custom-blush"], [data-testid="custom-puff"], [data-testid="custom-tears"]'),
    );
  }
  t('P3b 未标定：连点 6 次动作，零脸部叠层（不再瞎猜眼位）', !sawFaceOverlay);

  // ---- 3c. 对齐编辑器：拖两颗准星到双眼 → 眨眼预览 → 保存 ----
  await page.locator('[data-testid="fa-custom-align"]').first().click();
  await page.waitForTimeout(800);
  const editorOpen = await page.evaluate(() => ({
    editor: !!document.querySelector('[data-testid="fa-align-editor"]'),
    box: !!document.querySelector('[data-testid="fa-align-box"]'),
    markers: document.querySelectorAll('[data-testid^="fa-align-marker-"]').length,
  }));
  t('P3c 编辑器展开：图框 + 两颗准星', editorOpen.editor && editorOpen.box && editorOpen.markers === 2);

  // 拖左准星 (38,30) → (40,32.1)；右准星 (62,30) → (60,32.1)（先把编辑器滚进视口）
  const dragMarker = async (sel, fx, fy) => {
    await page.locator('[data-testid="fa-align-box"]').scrollIntoViewIfNeeded();
    const mk = await page.locator(sel).boundingBox();
    const bx = await page.locator('[data-testid="fa-align-box"]').boundingBox();
    await page.mouse.move(mk.x + mk.width / 2, mk.y + mk.height / 2);
    await page.mouse.down();
    await page.mouse.move(bx.x + bx.width * fx, bx.y + bx.height * fy, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(200);
  };
  await dragMarker('[data-testid="fa-align-marker-l"]', 0.40, 0.321);
  await dragMarker('[data-testid="fa-align-marker-r"]', 0.60, 0.321);
  const markerPos = await page.evaluate(() => ({
    l: document.querySelector('[data-testid="fa-align-marker-l"]')?.style.left || '',
    r: document.querySelector('[data-testid="fa-align-marker-r"]')?.style.left || '',
  }));
  t('P3c 拖准星落位：左 ≈40% 右 ≈60%', markerPos.l.startsWith('40') && markerPos.r.startsWith('60'));
  await page.screenshot({ path: 'e2e-v131-align-editor.png' });

  // 眨眼预览
  await page.locator('[data-testid="fa-align-blink"]').click();
  await page.waitForTimeout(250);
  const blinkPreview = await page.evaluate(() =>
    !!document.querySelector('[data-testid="fa-align-box"] [style*="scaleY"], [data-testid="fa-align-box"] .transform-none, [data-testid="fa-align-box"] span[class*="absolute inset-0"]'),
  );
  t('P3c 「眨一下」预览动画播放', blinkPreview);

  // 保存 → 徽标
  await page.locator('[data-testid="fa-align-save"]').click();
  await page.waitForTimeout(1200);
  const saved = await page.evaluate(() => ({
    badge: !!document.querySelector('[data-testid="fa-aligned-badge"]'),
    editorGone: !document.querySelector('[data-testid="fa-align-editor"]'),
    customBall: !!document.querySelector('[data-testid="float-ball-custom-skin"]'),
  }));
  t('P3c 保存标定：编辑器收起 + 「已对齐」徽标 + 预览球仍在', saved.badge && saved.editorGone && saved.customBall);

  // ---- 3d. 已标定：点动作 → 脸部叠层长在脸上 ----
  let sawOverlay = false;
  let overlayTestid = '';
  for (let i = 0; i < 10 && !sawOverlay; i++) {
    await page.locator('[data-testid="fa-preview-ball"]').click({ force: true }).catch(() => {});
    for (let w = 0; w < 6 && !sawOverlay; w++) {
      await page.waitForTimeout(250);
      const hit = await page.evaluate(() => {
        const el = document.querySelector('[data-testid^="custom-eyes-"], [data-testid="custom-glasses"], [data-testid="custom-blush"], [data-testid="custom-puff"], [data-testid="custom-tears"]');
        return el ? el.getAttribute('data-testid') : '';
      });
      if (hit) { sawOverlay = true; overlayTestid = hit; }
    }
  }
  t(`P3d 已标定：动作触发表情叠层（${overlayTestid || '未捕获'}）`, sawOverlay);
  await page.screenshot({ path: 'e2e-v131-custom-calibrated.png' });

  // ---- 3e. 刷新持久化：徽标仍在、样式仍自定义 ----
  await page.reload({ waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(7000);
  await page.mouse.move(640, 700);
  await page.mouse.down();
  await page.mouse.move(640, 150, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(3000);
  await page.click('[aria-label="打开设置"]');
  await page.waitForTimeout(2200);
  await page.locator('[data-testid="settings-floatassist-row"]').first().click();
  await page.waitForTimeout(2200);
  const persisted = await page.evaluate(() => ({
    badge: !!document.querySelector('[data-testid="fa-aligned-badge"]'),
    customBall: !!document.querySelector('[data-testid="float-ball-custom-skin"]'),
  }));
  t('P3e 刷新后标定持久（徽标在 + 仍自定义球）', persisted.badge && persisted.customBall);

  // ---- 3f. 内置皮肤回归：鲸鲸 15 差分 / 角色娘 16 差分不受影响 ----
  await page.locator('[data-testid="fa-style-whale"]').first().click();
  await page.waitForTimeout(1500);
  const whale = await page.evaluate(() => {
    const skin = document.querySelector('[data-testid="float-ball-whale-skin"]');
    return { whaleSkin: !!skin, imgCount: skin ? skin.querySelectorAll('img').length : 0 };
  });
  t('P3f 小鲸鲸：15 张差分叠层原样', whale.whaleSkin && whale.imgCount === 15);
  await page.locator('[data-testid="fa-style-blossom"]').first().click();
  await page.waitForTimeout(1800);
  const char = await page.evaluate(() => {
    const skin = document.querySelector('[data-testid="float-ball-char-blossom"]');
    return { charSkin: !!skin, imgCount: skin ? skin.querySelectorAll('img').length : 0 };
  });
  t('P3f Claude 角色娘：16 张差分叠层原样', char.charSkin && char.imgCount === 16);
  await page.screenshot({ path: 'e2e-v131-whale-regression.png' });
  // 切回自定义
  await page.locator('[data-testid="fa-custom-select"]').first().click();
  await page.waitForTimeout(1500);

  t('P3 全程无 pageerror（悬浮助手链路）', errors.length === 0);
  if (errors.length) console.error(errors.slice(0, 8));
  await ctx.close();
}

console.log(`\n==== e2e-v131 结果：${pass} PASS / ${fail} FAIL ====`);
process.exit(fail > 0 ? 1 : 0);
