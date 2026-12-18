// v4.9.88 E2E：查手机锁屏全链路（真浏览器）
// ① 新用户登录 → 机主主屏 → 搜索打开「查手机」→ 选择页有「TA 的手机锁屏」开关（默认开）
// ② 进 TA 的手机：boot 失败兜底「先进 TA 的手机」→ 锁屏出现（大时钟/小组件胶囊/上滑解锁）
// ③ 上滑 → 密码键盘（机主同款 PasscodePad）→ 输错 1 次：密码错误；第 2 次后面容 ID 兜底出现
// ④ 面容 ID 解锁 → TA 主屏可见；退出 → 开关关掉 → 再进不锁
// ⑤ 开关开回 + 刷新页面 → 再进重新上锁（会话解锁态不跨刷新）
// ⑥ 主题 App：主屏壁纸/锁屏壁纸两张卡 + 各自「从手机上传」；给锁屏传图 →
//    锁屏预览图换成新图（与主屏不同 src）、描述行变「机主给 TA 传的锁屏壁纸」
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4988a@qq.com', PWD = 'Test4988Aa1';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

async function upsertUser() {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) {
    return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: 'v4988a' } });
  }
  return db.authUser.create({ data: { email: EMAIL, name: 'v4988a', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const CONTACT = {
  id: 'e2e-v4988-char',
  kind: 'char',
  ownerId: null,
  name: '小锁',
  nickname: null,
  gender: '女',
  age: '24',
  height: null,
  weight: null,
  persona: '温柔体贴的女朋友，爱撒娇，说话轻声细语，和机主在一起两年了',
  background: '和机主同居中，养了一只橘猫，喜欢画画和逛街',
  occupation: '插画师',
  company: null,
  region: '上海',
  birthday: '5月20日',
  relation: '女友',
  relationToUser: '女友',
  phone: '13800004988',
  wechatId: 'v4988lock',
  wechatPassword: null,
  qqId: null,
  qqPassword: null,
  avatar: null,
  isFriend: true,
  friendWx: true,
  friendQq: true,
  friendSms: true,
  createdAt: new Date().toISOString(),
};

async function seedContact(page) {
  return page.evaluate(async (c) => {
    const dbp = await new Promise((res, rej) => {
      const r = indexedDB.open('ios-phone-db');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise((res, rej) => {
      const tx = dbp.transaction('contacts', 'readwrite');
      tx.objectStore('contacts').put(c);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }, CONTACT);
}

// 上滑手势（从 y 拖到 y-260）
async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}

/** 机主手机开机可能带自己的锁屏（无密码 → 上滑即解）；轮询式确保真的解锁了再操作 */
async function dismissOwnerLock(page) {
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) {
      await page.waitForTimeout(1300);
      if ((await lock.count()) === 0) return true;
    }
    await swipeUp(page);
    await page.waitForTimeout(900);
  }
  return (await page.getByRole('dialog', { name: '锁屏', exact: true }).count()) === 0;
}

async function main() {
  await upsertUser();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.goto(BASE + '/');
  // 登录（页面上下文里拿 cookie）
  const ok = await page.evaluate(async ([account, password]) => {
    const res = await fetch('/api/auth/login/password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account, password }),
    });
    return res.ok;
  }, [EMAIL, PWD]);
  t('登录', ok);
  await page.goto(BASE + '/');
  await page.waitForTimeout(2500);

  // 机主手机可能有自己的锁屏（无密码 → 上滑直接解锁）
  t('机主锁屏上滑解锁', await dismissOwnerLock(page));

  // 等 app 数据库就绪后种入测试联系人，刷新生效
  await seedContact(page);
  await page.goto(BASE + '/');
  await page.waitForTimeout(2500);
  t('机主锁屏二次解锁', await dismissOwnerLock(page));

  // 搜索打开「查手机」（App 窗口是 role=dialog aria-label=查手机；所有查手机内部元素都 scope 进去，
  //  避免命中机主主屏底下的同名元素——如自动生成的「给小锁发消息」联系人小组件）
  const peekWin = page.getByRole('dialog', { name: '查手机' });
  const openPeekApp = async () => {
    await page.getByRole('button', { name: '搜索应用', exact: true }).click();
    await page.getByPlaceholder('搜索应用').fill('查手机');
    await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
    await page.waitForTimeout(1200);
  };
  await openPeekApp();

  // ① 选择页：联系人卡 + 锁屏开关行
  t('选择页显示 TA 小锁', (await peekWin.getByRole('button', { name: /小锁/ }).count()) > 0);
  const prefRow = peekWin.getByText('TA 的手机锁屏', { exact: true });
  t('选择页有锁屏开关行', (await prefRow.count()) > 0);
  const prefSwitch = peekWin.getByRole('switch', { name: 'TA 的手机锁屏开关' });
  t('锁屏开关默认开', (await prefSwitch.getAttribute('aria-checked')) === 'true');
  await page.screenshot({ path: '/tmp/v4988-1-pick.png' });

  // ② 进 TA 的手机（无 LLM 配置 → boot 报错走「先进 TA 的手机」兜底）
  const enterTaPhone = async () => {
    await peekWin.getByRole('button', { name: /小锁/ }).first().click();
    const fallbackBtn = peekWin.getByRole('button', { name: '先进 TA 的手机' });
    try {
      await fallbackBtn.waitFor({ state: 'visible', timeout: 45000 });
      await fallbackBtn.click();
    } catch {
      // LLM 配置存在时直接生成成功进入手机（也 OK）
    }
    await page.waitForTimeout(1800);
  };
  await enterTaPhone();

  const lockDialog = page.getByRole('dialog', { name: '小锁 的手机锁屏' });
  t('锁屏出现', (await lockDialog.count()) > 0);
  const bodyTxt = await page.locator('body').innerText();
  t('锁屏大时钟可见', /\b\d{1,2}:\d{2}\b/.test(bodyTxt));
  t('上滑提示可见', bodyTxt.includes('向上轻扫以解锁'));
  t('锁屏小组件胶囊（小锁的iPhone）', bodyTxt.includes('小锁的iPhone'));
  const lockExitBtn = lockDialog.getByRole('button', { name: '退出 TA 的手机，返回联系人选择' });
  t('锁屏右上退出胶囊', (await lockExitBtn.count()) > 0);
  await page.screenshot({ path: '/tmp/v4988-2-lockscreen.png' });

  // ③ 上滑 → 密码键盘
  await swipeUp(page);
  await page.waitForTimeout(600);
  t('密码键盘标题', (await page.locator('body').innerText()).includes('输入密码'));
  const padVisible = (await page.getByRole('group', { name: '密码键盘' }).count()) > 0;
  t('PasscodePad 渲染', padVisible);
  await page.screenshot({ path: '/tmp/v4988-3-passcode.png' });

  // 输错一次（物理键盘 1111）
  await page.keyboard.press('1'); await page.keyboard.press('1');
  await page.keyboard.press('1'); await page.keyboard.press('1');
  await page.waitForTimeout(900);
  let txt = await page.locator('body').innerText();
  t('第一次输错提示', txt.includes('密码错误，请重试'));

  // 第二次输错 → 面容 ID 兜底出现
  await page.keyboard.press('1'); await page.keyboard.press('1');
  await page.keyboard.press('1'); await page.keyboard.press('1');
  await page.waitForTimeout(900);
  txt = await page.locator('body').innerText();
  const faceBtn = page.getByRole('button', { name: /面容 ID/ });
  t('输错 2 次出现面容 ID', (await faceBtn.count()) > 0);
  t('问问 TA 本人提示条', (await page.getByRole('button', { name: '问问 TA 本人？' }).count()) > 0);

  // ④ 面容 ID 解锁 → TA 主屏
  await faceBtn.click();
  await page.waitForTimeout(1600);
  t('面容 ID 解锁进主屏', (await page.getByText('小锁 的手机').count()) > 0);
  await page.screenshot({ path: '/tmp/v4988-4-tahome.png' });

  // 退出 → 关开关 → 再进不锁
  await peekWin.getByRole('button', { name: '退出 TA 的手机，返回联系人选择' }).first().click();
  await page.waitForTimeout(800);
  await prefSwitch.click();
  await page.waitForTimeout(300);
  t('开关已关', (await prefSwitch.getAttribute('aria-checked')) === 'false');
  await enterTaPhone();
  t('关锁屏后直进主屏（无锁屏弹层）', (await lockDialog.count()) === 0 && (await peekWin.getByText('小锁 的手机').count()) > 0);

  // ⑤ 开回开关 + 刷新 → 重新上锁
  await peekWin.getByRole('button', { name: '退出 TA 的手机，返回联系人选择' }).first().click();
  await page.waitForTimeout(800);
  await prefSwitch.click();
  await page.waitForTimeout(300);
  t('开关重新开', (await prefSwitch.getAttribute('aria-checked')) === 'true');
  await page.goto(BASE + '/');
  await page.waitForTimeout(2500);
  t('刷新后机主锁屏再解锁', await dismissOwnerLock(page));
  await openPeekApp();
  await enterTaPhone();
  t('刷新后重新上锁', (await lockDialog.count()) > 0);

  // ⑥ 主题 App：主屏/锁屏壁纸分别上传
  await swipeUp(page);
  await page.waitForTimeout(500);
  await page.keyboard.press('1'); await page.keyboard.press('1');
  await page.keyboard.press('1'); await page.keyboard.press('1');
  await page.waitForTimeout(800);
  await page.keyboard.press('1'); await page.keyboard.press('1');
  await page.keyboard.press('1'); await page.keyboard.press('1');
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: /面容 ID/ }).click();
  await page.waitForTimeout(1500);
  // 主屏第 1 页有「主题」图标（scope 到 TA 主屏分页轨道，避开机主主屏同名图标）
  await page.locator('[data-testid="peek-pages-track"] button[aria-label="打开主题"]').click();
  await page.waitForTimeout(1200);
  txt = await page.locator('body').innerText();
  t('主题页主屏壁纸卡', txt.includes('主屏壁纸'));
  t('主题页锁屏壁纸卡', txt.includes('锁屏壁纸'));
  const lockUpload = page.getByRole('button', { name: /从手机上传/ });
  t('两个上传按钮', (await lockUpload.count()) === 2);

  // 给锁屏传一张图（1x1 PNG dataURL → buffer）
  const pngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const lockInput = page.getByLabel('从手机上传 TA 的锁屏壁纸');
  await lockInput.setInputFiles({ name: 'lock.png', mimeType: 'image/png', buffer: Buffer.from(pngB64, 'base64') });
  await page.waitForTimeout(1200);
  txt = await page.locator('body').innerText();
  t('锁屏传图后描述行', txt.includes('机主给 TA 传的锁屏壁纸'));
  // 两张预览的状态：锁屏换上刚传的 1x1 PNG（img dataURL），主屏没被动过（仍是渐变占位、无 img）
  const lockImg = page.locator('img[alt="TA 的锁屏壁纸"]');
  t('锁屏预览换上新图', (await lockImg.count()) > 0);
  const lockSrcAttr = await lockImg.first().getAttribute('src');
  t('锁屏预览是上传的 dataURL', (lockSrcAttr || '').startsWith('data:image'));
  t('主屏预览未受影响（仍为占位无图）', (await page.locator('img[alt="TA 的主屏壁纸"]').count()) === 0);
  t('锁屏恢复按钮出现', (await page.getByRole('button', { name: /^恢复$/ }).count()) >= 1);
  await page.screenshot({ path: '/tmp/v4988-5-themes.png' });

  // 锁屏恢复按钮（本测试只有锁屏传过图，只有一个「恢复」）点击回退
  const resetBtns = page.getByRole('button', { name: /^恢复$/ });
  await resetBtns.first().click();
  await page.waitForTimeout(800);
  txt = await page.locator('body').innerText();
  t('锁屏恢复后描述行', txt.includes('没单独传图时跟主屏同一张'));
  t('锁屏恢复后预览回退（无独立图）', (await lockImg.count()) === 0);

  t('全程无 pageerror', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300));

  await browser.close();
  // 清理测试用户（浏览器 profile 是一次性的，联系人无需清理）
  await db.authUser.deleteMany({ where: { email: EMAIL } });
  console.log(`\n== RESULT: ${pass} PASS / ${fail} FAIL ==`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error('ERR', e); process.exit(1); });
