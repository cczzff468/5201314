// v4.9.14 验证：自定义悬浮球样式（从手机上传）
// ① 悬浮助手页自定义卡占位态（虚线 + 线条图标，无删除键）
// ② 上传手机图片（机主的睡觉小鲸鲸 JPG）→ 泛洪去底 + 羽化 → PNG data URL
// ③ 上传后自动切 custom：卡片选中 + 缩略图 + 预览球渲染自定义立绘
// ④ 预览球点按 → 台词气泡 + 动作（与鲸鲸同一套）
// ⑤ 回主屏：真球（语音球/工具球）都渲染自定义立绘 + 胶囊第七枚
// ⑥ 删除自定义 → 回鲸鲸 + 卡片回占位态
// ⑦ 重传 + reload → IndexedDB 持久化（重启仍是自定义球）
// ⑧ 无 pageerror（环境已知 404 忽略：未启动的 mini-services）
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();
const UPLOAD_IMG = '/home/z/my-project/upload/IMG_20261206_180110.jpg';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
const KNOWN_404 = /im-gateway|im-weixin-mcp|im-qqbot-mcp|netease|kugou|qqmusic|llm-proxy|mcp-server/;
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
page.on('response', (r) => {
  if (r.status() >= 400 && !KNOWN_404.test(r.url())) errors.push(`http${r.status()}: ` + r.url().slice(0, 120));
});
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource/i.test(m.text())) errors.push('console: ' + m.text().slice(0, 200));
});

let pass = 0, fail = 0;
function t(name, cond) { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name}`); } }

async function boot() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 }); break; }
    catch { await page.waitForTimeout(6000); }
  }
  await page.waitForTimeout(6000);
  // 上滑解锁（锁屏手势）
  await page.mouse.move(640, 700);
  await page.mouse.down();
  await page.mouse.move(640, 150, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(3500);
}

async function openFloatAssistantPage() {
  await page.click('[aria-label="打开设置"]', { timeout: 15000 });
  await page.waitForTimeout(3500);
  await page.click('[data-testid="settings-floatassist-row"]', { timeout: 15000 });
  await page.waitForTimeout(2000);
}

async function leaveFloatAssistantPage() {
  // 详情页自带返回（chevron）→ 回设置根页，再回主屏
  await page.click('div[data-detail-page] button[aria-label="返回"]', { timeout: 15000 }).catch(async () => {
    await page.click('button[aria-label="返回"]', { timeout: 15000 });
  });
  await page.waitForTimeout(1200);
  await page.click('[aria-label="返回主屏幕"]', { timeout: 15000 });
  await page.waitForTimeout(2500);
}

await boot();

// ---- ① 自定义卡占位态 ----
await openFloatAssistantPage();
const cardBefore = await page.evaluate(() => {
  const card = document.querySelector('[data-testid="fa-style-custom"]');
  return {
    exists: !!card,
    pressed: card?.getAttribute('aria-pressed'),
    thumbImg: card?.querySelector('button img') ? true : false,
    svgIcon: card?.querySelector('svg.lucide-image-plus, svg') ? true : false,
    clearBtn: !!card?.querySelector('[data-testid="fa-custom-clear"]'),
    fileInput: !!card?.querySelector('input[type="file"]'),
    desc: card?.querySelector('button span:nth-child(2)')?.textContent ?? '',
  };
});
t('① 悬浮助手页有自定义卡（未上传占位态）', cardBefore.exists);
t('① 未上传时卡片未选中 + 无缩略图 + 无删除键', cardBefore.pressed === 'false' && !cardBefore.thumbImg && !cardBefore.clearBtn);
t('① 隐藏 file input 在卡内（accept=image/*）', cardBefore.fileInput);

// ---- ② 上传机主的睡觉小鲸鲸 JPG（泛洪去底 → PNG） ----
await page.setInputFiles('[data-testid="fa-custom-file"]', UPLOAD_IMG);
await page.waitForTimeout(2500);
const afterUpload = await page.evaluate(() => {
  const card = document.querySelector('[data-testid="fa-style-custom"]');
  const thumb = card?.querySelector('img');
  const previewSkin = document.querySelector('[data-testid="fa-preview-stage"] [data-testid="float-ball-custom-skin"]');
  return {
    pressed: card?.getAttribute('aria-pressed'),
    thumbSrc: thumb?.getAttribute('src') ?? '',
    clearBtn: !!card?.querySelector('[data-testid="fa-custom-clear"]'),
    previewCustom: !!previewSkin,
    previewSrc: previewSkin?.getAttribute('src') ?? '',
    whaleImgs: document.querySelectorAll('[data-testid="fa-preview-stage"] img[src*="float-ball/whale/"]').length,
  };
});
t('② 上传后卡片自动选中 custom（aria-pressed）', afterUpload.pressed === 'true');
t('② 卡片缩略图 = data URL', afterUpload.thumbSrc.startsWith('data:image/'));
t('② 去底成功 → PNG（保 alpha）', afterUpload.previewSrc.startsWith('data:image/png'), );
t('② 预览球渲染自定义立绘（float-ball-custom-skin）', afterUpload.previewCustom && afterUpload.previewSrc.startsWith('data:image/'));
t('② 预览球鲸鲸差分撤下', afterUpload.whaleImgs === 0);

// ---- ④ 预览球点按：动作 + 台词气泡（与鲸鲸同一套） ----
await page.click('[data-testid="fa-preview-ball"]', { timeout: 8000 });
await page.waitForTimeout(900);
const tapAct = await page.evaluate(() => {
  const bubble = document.querySelector('[data-testid="fa-preview-stage"] [data-testid="float-ball-bubble"]');
  return { bubble: !!bubble, text: bubble?.textContent ?? '' };
});
t('④ 点按预览球 → 台词气泡出现（鲸鲸台词池）', tapAct.bubble && tapAct.text.trim().length > 0);
console.log('   ④台词:', tapAct.text.trim().slice(0, 24));

// ---- ⑤ 回主屏：真球渲染自定义立绘 + 胶囊第七枚 ----
await leaveFloatAssistantPage();
await page.waitForTimeout(500);
const homeCustom = await page.evaluate(() => {
  const skins = document.querySelectorAll('[data-testid="float-ball-custom-skin"]');
  const capsuleCustom = document.querySelector('[data-testid="ball-style-custom"]');
  // 只数皮肤本体（object-contain）；胶囊里 whale 选项缩略不算残留
  const whaleSkins = document.querySelectorAll('[data-testid="float-ball-whale-skin"] img.object-contain[src*="float-ball/whale/"]');
  return { skins: skins.length, capsuleCustom: !!capsuleCustom, whaleImgs: whaleSkins.length };
});
t('⑤ 主屏双球渲染自定义立绘（语音球 + 工具球）', homeCustom.skins >= 2);
t('⑤ 胶囊出现第七枚自定义缩略', homeCustom.capsuleCustom);
t('⑤ 主屏无鲸鲸差分残留', homeCustom.whaleImgs === 0);
await page.screenshot({ path: '/tmp/v4914-custom-home.png' });

// ---- ⑥ 删除自定义 → 回鲸鲸 + 卡片回占位态 ----
await openFloatAssistantPage();
await page.click('[data-testid="fa-custom-clear"]', { timeout: 8000 });
await page.waitForTimeout(1500);
const afterClear = await page.evaluate(() => {
  const card = document.querySelector('[data-testid="fa-style-custom"]');
  const whaleActive = document.querySelector('[data-testid="fa-style-whale"]')?.getAttribute('aria-pressed');
  const previewWhale = document.querySelectorAll('[data-testid="fa-preview-stage"] img[src*="float-ball/whale/"]').length;
  const previewCustom = document.querySelectorAll('[data-testid="fa-preview-custom-skin"], [data-testid="float-ball-custom-skin"]').length;
  return {
    pressed: card?.getAttribute('aria-pressed'),
    thumbImg: card?.querySelector('img') ? true : false,
    whaleActive, previewWhale, previewCustom,
  };
});
t('⑥ 删除后卡片回占位态（未选中/无缩略图）', afterClear.pressed === 'false' && !afterClear.thumbImg);
t('⑥ 删除后样式自动回鲸鲸（预览渲染鲸鲸差分）', afterClear.whaleActive === 'true' && afterClear.previewWhale >= 1 && afterClear.previewCustom === 0);

// ---- ⑦ 重传 + reload → IndexedDB 持久化（重启仍是自定义球） ----
await page.setInputFiles('[data-testid="fa-custom-file"]', UPLOAD_IMG);
await page.waitForTimeout(2000);
await leaveFloatAssistantPage();
await page.waitForTimeout(500);
await boot(); // 冷启动路径：load() 从 IndexedDB 读回
const afterReload = await page.evaluate(() => ({
  customSkins: document.querySelectorAll('[data-testid="float-ball-custom-skin"]').length,
  capsuleCustom: !!document.querySelector('[data-testid="ball-style-custom"]'),
  whaleImgs: document.querySelectorAll('[data-testid="float-ball-whale-skin"] img.object-contain[src*="float-ball/whale/"]').length,
}));
t('⑦ reload 后主屏仍渲染自定义球（持久化）', afterReload.customSkins >= 2);
t('⑦ reload 后胶囊仍有自定义第七枚', afterReload.capsuleCustom);
t('⑦ reload 后无鲸鲸差分残留', afterReload.whaleImgs === 0);
await page.screenshot({ path: '/tmp/v4914-custom-reload.png' });

// ---- ⑧ 错误收集 ----
t('⑧ 无 pageerror / 非已知 404 / console error', errors.length === 0);
if (errors.length) console.error(errors.slice(0, 8));

await browser.close();
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
