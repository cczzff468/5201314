// v4.9.108 E2E：真机 QQ 通道回迁冒烟（ClawBot 三 tab + QQ 接入页渲染 + 最近对话卡 + 文档 QQ 提及）
// 用法：node scripts/e2e-v49108.mjs
// 链路：登录 → 解锁 → 设置 → ClawBot → QQ tab（未接入态：步骤一选角色入口/填写凭证入口/
//       最近对话卡在已接入后才出现——未接入断言不渲染）→ 文档 tab 提及 QQ → 零 pageerror
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v49108-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Bb8';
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
  if (existing) return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const AVATAR_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const charContact = (id, name) => ({
  id, kind: 'char', ownerId: null, name, nickname: null, gender: '女', age: '23',
  persona: '爱吃醋的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800049108',
  wechatId: 'v491qq', wechatPassword: null, qqId: 'qq108', qqPassword: null, avatar: AVATAR_PNG,
  tags: [], createdAt: new Date(), updatedAt: new Date(), memo: null, blocked: false, source: 'e2e',
});

async function seedAll(page) {
  await page.evaluate(async (char) => {
    const open = (db, store) => new Promise((res, rej) => { const r = indexedDB.open(db); r.onsuccess = () => { const d = r.result; const tx = d.transaction(store, 'readwrite'); tx.objectStore(store).put(char); tx.oncomplete = () => { d.close(); res(); }; tx.onerror = () => rej(tx.error); }; r.onerror = () => rej(r.error); });
    await open('ios-phone-db', 'contacts');
    const tx2 = indexedDB.open('ios-phone-db');
    await new Promise((res) => { tx2.onsuccess = () => { const d = tx2.result; const s = d.transaction('settings', 'readwrite'); s.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: 'http://127.0.0.1:48999/v1', apiKey: 'e2e', model: 'e2e-mock' } }); s.oncomplete = () => { d.close(); res(); }; }; });
  }, charContact('e2e-v49108-char', '小柔'));
}

async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}

const waitUntil = (fn, { timeout = 12_000, step = 500 } = {}) => {
  const t0 = Date.now();
  return new Promise((res) => {
    const tick = async () => {
      try { if (await fn()) return res(true); } catch { }
      if (Date.now() - t0 > timeout) return res(false);
      setTimeout(tick, step);
    };
    tick();
  });
};

async function dismissOwnerLock(page) {
  /* 先等锁屏真正渲染（React 未 mount 时 count=0 会误判已解锁） */
  await waitUntil(() => page.getByRole('dialog', { name: '锁屏', exact: true }).count().then((n) => n > 0), { timeout: 12_000, step: 500 });
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await page.waitForTimeout(1300); if ((await lock.count()) === 0) return true; }
    await swipeUp(page);
    await page.waitForTimeout(900);
  }
  return false;
}

async function main() {
  await upsertUser();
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
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
  await seedAll(page).catch((e) => console.error('seed failed', e?.message));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2800);
  await dismissOwnerLock(page);

  // 进设置 → ClawBot
  // 悬浮球层（assist-tools-layer）会拦截 pointer events 命中测试——JS 直点绕过
  await page.evaluate(() => { const el = document.querySelector('[aria-label="打开设置"]'); if (el) el.click(); });
  await page.waitForTimeout(1500);
  const clawEntry = page.locator('text=ClawBot').first();
  await clawEntry.click({ timeout: 12000 });
  await page.waitForTimeout(1800);
  t('ClawBot 页打开（标题在）', await page.locator('text=ClawBot').first().isVisible());
  // 三 tab 胶囊：微信 / QQ / 文档
  const tabWx = await page.locator('[data-testid="clawbot-tab-wx"]').count();
  const tabQq = await page.locator('[data-testid="clawbot-tab-qq"]').count();
  const tabDoc = await page.locator('[data-testid="clawbot-tab-doc"]').count();
  t('底部 tab：微信在', tabWx === 1);
  t('底部 tab：QQ 在（v32 回迁）', tabQq === 1);
  t('底部 tab：文档在', tabDoc === 1);

  // 切 QQ tab：接入页直出（未接入态：步骤一 选角色 / 扫码 / 填凭证 三入口）
  await page.evaluate(() => { const el = document.querySelector('[data-testid="clawbot-tab-qq"]'); if (el) el.click(); });
  await page.waitForTimeout(2500);
  const qqPickRole = await page.locator('[data-testid="qq-bot-pick-role"], [data-testid="qq-bot-role-entry"]').count();
  const qqScanOrManual = await page.locator('text=扫码连接').count() + await page.locator('text=填写凭证').count();
  t('QQ tab 接入页渲染（选角色/凭证入口在）', qqPickRole >= 1 || qqScanOrManual >= 1, `pick=${qqPickRole} scan=${qqScanOrManual}`);
  await page.screenshot({ path: 'download/v49108-01-qq-tab.png' });

  // QQ tab 角色选择弹窗（步骤一）：点开选角色 → 候选里能看到种子的「小柔」
  const roleEntry = page.locator('[data-testid="qq-bot-pick-role"], [data-testid="qq-bot-role-entry"]').first();
  if (await roleEntry.count()) {
    await roleEntry.click();
    await page.waitForTimeout(900);
    const roleRow = (await page.locator('[data-testid="qq-bot-contact-0"]').count()) + (await page.locator('text=小柔').count());
    t('QQ 选角色弹窗：候选角色（小柔）在', roleRow >= 1);
    await page.screenshot({ path: 'download/v49108-02-qq-role-sheet.png' });
    // 关弹窗：点右上「关闭」（Escape 会误伤宿主页层级）
    await page.evaluate(() => { const el = document.querySelector('[aria-label="关闭"]'); if (el) el.click(); });
    await page.waitForTimeout(800);
  } else {
    t('QQ 选角色弹窗：候选角色（小柔）在', false, '无选角色入口');
  }

  // 最近对话卡：未接入（未绑定）不渲染；接入后才出现——这里只断言卡片不误渲染
  const histCardEarly = await page.locator('[data-testid="qq-bot-history-card"]').count();
  t('最近对话卡未接入不误渲染', histCardEarly === 0, `count=${histCardEarly}`);

  // 文档 tab：QQ 接入说明在
  await page.evaluate(() => { const el = document.querySelector('[data-testid="clawbot-tab-doc"]'); if (el) el.click(); });
  await page.waitForTimeout(1800);
  const qqDoc = await page.locator('text=想接 QQ？').count();
  t('文档 tab 提及 QQ 接入（v32）', qqDoc >= 1);
  await page.screenshot({ path: 'download/v49108-03-doc-qq.png' });

  // 网关状态接口：qq 段 + 双档位回显——从 Node 侧直查网关真实端口（浏览器经 dev server
  // 直连时 XTransformPort 不生效是环境限制，Caddy 预览路径不受影响；网关断言与页面无关）
  const gw = await (async () => {
    try { const r = await fetch('http://127.0.0.1:3100/api/im-gateway', { signal: AbortSignal.timeout(6000) }); return r.ok ? await r.json() : null; } catch { return null; }
  })();
  t('网关状态可达且带 qq 段', !!gw && typeof gw.qq === 'object' && 'state' in gw.qq);
  t('网关档位回显含 qq', !!gw && gw.replyCount && typeof gw.replyCount.qq === 'number', JSON.stringify(gw?.replyCount || {}));

  t('零 pageerror', pageErrors.length === 0, pageErrors[0] || '');
  await page.screenshot({ path: 'download/v49108-04-final.png' });
  await browser.close();
  console.log(`v4.9.108 QQ通道冒烟: ${pass} PASS / ${fail} FAIL`);
  await cleanupDb();
  process.exit(fail ? 1 : 0);
}

async function cleanupDb() {
  try {
    await db.authUser.deleteMany({ where: { email: EMAIL } });
    await db.$disconnect();
  } catch { }
}

main().catch(async (e) => { console.error('SUITE ERROR', e?.message); await cleanupDb(); process.exit(1); });
