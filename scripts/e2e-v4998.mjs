// v4.9.98 E2E：查手机第 22 轮（真浏览器 + 本地 Mock LLM 兜底）
// 用法：node scripts/e2e-v4998.mjs <mode>   health | widget | browser | full
//   · health = 「实时状态」更名「健康」（Spotlight 搜健康/顶栏标题）+ Apple Health 风格板块色 +
//              生理页异常红色关怀提示（Node 复算哈希数值对齐预期）+ 电话列表 React key 报错根修
//   · widget = TA 主屏第4页 2x2 轨迹/事件桌面卡片（瞟一眼数据 + 点击直达对应子页）+
//              时段切换绿胶囊推送（seed 一个不同的「上次时段」→ 进 TA 手机即弹 + 点击直达事件页）
//   · browser= 浏览器 iOS 简约美化（systemGray6 平底 + 白玻璃顶栏 + 无蓝环卡片 + 中性地址胶囊 +
//              底部 tab 选中蓝 tint；评论区头像中性化）
//   · full   = 三段连跑（每段独立全新浏览器）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v4998-${Date.now().toString(36)}@qq.com`, PWD = 'Test4998Aa1';
const CID = 'e2e-v4998-char';
const MOCK_PORT = 48998;
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

// ---------------- status.tsx 同口径数值复算（预期关怀提示是否命中） ----------------
function hashOf(id, salt) { let h = salt; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return h; }
function range(seed, salt, min, max, step = 1) { const h = hashOf(seed, salt); const v = min + (h % Math.max(1, Math.round((max - min) / step) + 1)) * step; return Math.min(max, Math.max(min, v)); }
function dateKeyOf(offset = 0) { const d = new Date(); d.setDate(d.getDate() - offset); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }
function slotNow() { const h = new Date().getHours(); if (h < 11) return 'morning'; if (h < 14) return 'noon'; if (h < 18) return 'afternoon'; if (h < 23) return 'evening'; return 'night'; }
const T0 = dateKeyOf(0);
const hrNow = range(`${CID}|${T0}|${slotNow()}`, 31, 62, 96);
const totalSleep = range(`${CID}|${T0}`, 21, 392, 548, 4);
const stressExp = range(`${CID}|${T0}`, 34, 12, 68);
const spo2Exp = range(`${CID}|${T0}`, 36, 95, 99);
const alertExpect = {
  hr: hrNow >= 88, sleep: totalSleep <= 420, stress: stressExp >= 58, spo2: spo2Exp <= 95,
};
const alertCount = Object.values(alertExpect).filter(Boolean).length;
console.log(`[预期] slot=${slotNow()} hr=${hrNow} sleep=${totalSleep}min stress=${stressExp} spo2=${spo2Exp} 关怀项=${alertCount}`);

// ---------------- Mock LLM（seed 完整包基本不会走到；懒生成兜底） ----------------
const MOCK_STATUS = {
  events: [
    { slot: 'morning', what: '被闹钟叫醒赖了十分钟', place: '出租屋', detail: '闹钟响到第三遍才爬起来。', mind: '再睡一分钟。', impact: '一上午有点困', phone: '睁眼先摸手机' },
    { slot: 'noon', what: '在公司楼下吃轻食沙拉', place: '公司楼下', detail: '和同事拼的单。', mind: '下次带宝宝来。', impact: '下午精神不错', phone: '刷了二十分钟手机' },
    { slot: 'afternoon', what: '实验室跑数据改论文', place: '实验室工位', detail: '模型结果不理想，有点烦。', mind: '早点跑完早点见宝宝。', impact: '有一点压力', phone: '一小时没碰手机' },
    { slot: 'evening', what: '和宝宝视频通话一小时', place: '出租屋', detail: '给宝宝看了新买的裙子。', mind: '想他了。', impact: '疲惫被治愈了', phone: '手机一直在手边' },
    { slot: 'night', what: '洗完澡敷面膜追剧', place: '出租屋', detail: '回完宝宝的晚安才舍得睡。', mind: '今天也喜欢宝宝。', impact: '心情很好', phone: '睡前刷了十分钟手机' },
  ],
  dream: '梦见和宝宝在海边捡贝壳，醒来枕头上全是口水。',
  routine: '工作日七点半起，晚上十一点半睡；周末爱睡到十点。',
  spots: [
    { name: '望京SOHO', kind: '公司', when: '工作日全天', note: '楼下咖啡店闭眼点' },
    { name: '湘湖露营草坪', kind: '约会地', when: '周末下午', note: '和宝宝第一次约会的地方' },
    { name: '外婆家', kind: '餐厅', when: '每月一两次', note: '宝宝念叨到现在' },
    { name: '南山图书馆', kind: '公园', when: '周末上午', note: '赶论文的时候去' },
    { name: '公司楼下轻食店', kind: '餐厅', when: '工作日午休', note: '和同事拼单' },
  ],
  activities: [
    { day: 0, when: '07:30', what: '闹钟三连后爬起来', place: '出租屋' },
    { day: 0, when: '09:05', what: '到工位先发早安', place: '望京SOHO' },
    { day: 0, when: '14:00', what: '实验室跑数据', place: '实验室工位' },
    { day: 1, when: '08:12', what: '地铁上刷小红书', place: '通勤地铁上' },
    { day: 2, when: '10:30', what: '周末睡到自然醒', place: '出租屋' },
  ],
  meals: ['三明治加豆浆', '轻食沙拉', '拼的麻辣烫', '睡前热牛奶'],
};
const MOCK_PACK = { device: { model: 'iPhone 15 Pro', wallpaper: '晚霞', battery: 72, carrier: '中国移动', storage: '256G' }, remark: '宝宝', status: MOCK_STATUS };
const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 600));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'cmpl-e2e', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(MOCK_PACK) }, finish_reason: 'stop' }] }));
  });
});

async function upsertUser() {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const baseContact = (name) => ({
  id: CID, kind: 'char', ownerId: null, name, nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004998',
  wechatId: 'v498peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
});

/** seed：联系人 + pack + 锁 + 时段 kv（slotSeed 非空时写「上次看到的时段」——推送测试用） */
async function seedAll(page, { pack, slotSeed } = {}) {
  return page.evaluate(async ([c, cid, pk, slot]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: pk });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
    if (slot) await put('kv', { key: `peek-slot-seen:${cid}`, value: slot });
  }, [baseContact('阿萌'), CID, pack, slotSeed ?? null]);
}

async function seedConfigAndProfile(page) {
  return page.evaluate(async ([port]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 2048 } });
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户', avatar: null } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [MOCK_PORT]);
}

async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}
/** 主屏往左翻一页（下一步进入小组件第4页用） */
async function swipeLeftOnce(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width * 0.78, vp.height * 0.42);
  await page.mouse.down();
  await page.mouse.move(vp.width * 0.18, vp.height * 0.42, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(650);
}
/** 翻到小组件页（第4页）就停：页面容器带 aria-hidden={p!==homePage} 与 inert 双标记——
 *  浏览器侧判断「当前页」；最多翻五下防过翻到尾页 */
async function gotoWidgetPage(page, peekWin) {
  const probeState = () => peekWin.locator('[data-testid="peek-widget-event"]').evaluate((el) => {
    const track = document.querySelector('[data-testid="peek-pages-track"]');
    const pages = track ? track.children.length : 0;
    const activeIdx = track ? [...track.children].findIndex((c) => !c.hasAttribute('inert')) : -1;
    return { transform: track?.style.transform ?? '', pages, activeIdx, ariaUp: el.closest('[aria-hidden="true"]') !== null, inertUp: el.closest('[inert]') !== null };
  }).catch((e) => ({ err: String(e) }));
  const active = () => peekWin.locator('[data-testid="peek-widget-event"]').evaluate((el) => el.closest('[aria-hidden="true"]') === null && el.closest('[inert]') === null).catch(() => false);
  for (let i = 0; i < 5; i++) {
    if (await active()) return true;
    console.log('  [debug] flip before:', JSON.stringify(await probeState()));
    await swipeLeftOnce(page);
  }
  console.log('  [debug] flip final:', JSON.stringify(await probeState()));
  return active();
}
async function dismissOwnerLock(page) {
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await page.waitForTimeout(1300); if ((await lock.count()) === 0) return true; }
    await swipeUp(page);
    await page.waitForTimeout(900);
  }
  return false;
}

async function cleanupDb() {
  try {
    await db.contact.deleteMany({ where: { id: CID } });
    await db.authUser.deleteMany({ where: { email: EMAIL } });
    await db.$disconnect();
  } catch { }
}

async function bootCtx() {
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const pageErrors = [];
  const consoleErrs = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text()); });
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
  return { browser, page, pageErrors, consoleErrs };
}

async function loginDone(page) {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
}

async function enterPeek(page, contactName) {
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(1500);
  const peekWin = page.getByRole('dialog', { name: '查手机' });
  await peekWin.getByRole('button', { name: new RegExp(contactName) }).first().click();
  await page.waitForTimeout(2200);
  await peekWin.locator('text=向上轻扫以解锁').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(900);
  const taLockDlg = () => page.getByRole('dialog', { name: new RegExp(contactName + ' 的手机锁屏') });
  for (let round = 0; round < 4; round++) {
    if ((await taLockDlg().count()) === 0) break;
    await swipeUp(page);
    await page.waitForTimeout(1400);
    const pad = taLockDlg().locator('[aria-label="密码键盘"]');
    if ((await pad.count()) > 0) {
      for (const d of ['0', '6', '1', '8']) {
        await pad.getByRole('button', { name: d, exact: true }).first().click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(150);
      }
      await page.waitForTimeout(2200);
      if ((await taLockDlg().count()) === 0) break;
      for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
      await page.waitForTimeout(2200);
    } else {
      for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
      await page.waitForTimeout(2000);
    }
  }
  await page.waitForTimeout(600);
  const openTaApp = async (appName) => {
    await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
    await page.waitForTimeout(350);
    const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
    await spot.locator('input').fill(appName);
    await page.waitForTimeout(300);
    await spot.getByRole('button', { name: `打开${appName}` }).click();
    await page.waitForTimeout(1000);
  };
  const backHome = async () => {
    for (let i = 0; i < 10; i++) {
      if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) return;
      let clicked = false;
      for (const nm of ['返回 TA 主屏幕', '返回主屏幕', '返回健康', '返回']) {
        const b = peekWin.getByRole('button', { name: nm, exact: true }).first();
        if ((await b.count()) > 0) { await b.click({ timeout: 2000 }).catch(() => {}); clicked = true; await page.waitForTimeout(350); break; }
      }
      if (!clicked) {
        const prefBack = peekWin.locator('button[aria-label^="返回"]').first();
        if ((await prefBack.count()) > 0) { await prefBack.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(350); }
      }
    }
  };
  return { peekWin, openTaApp, backHome };
}

// ---------------- mode: health（健康 App 更名 + 关怀提示 + key 根修） ----------------
async function modeHealth() {
  const { browser, page, pageErrors, consoleErrs } = await bootCtx();
  try {
    await loginDone(page);
    const seedPack = {
      createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G' }, remark: '宝宝', status: MOCK_STATUS,
      calls: [
        { name: '大伟', kind: 'miss', when: '昨天 21:04' }, { name: '大伟', kind: 'out', when: '昨天 18:40' },
        { name: '妈妈', kind: 'in', when: '昨天 12:15' }, { name: '大伟', kind: 'miss', when: '前天 23:02' },
        { name: '导师', kind: 'out', when: '前天 16:30' },
      ],
      browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } },
    };
    await seedAll(page, { pack: seedPack }).catch(() => {});
    await seedConfigAndProfile(page).catch(() => {});
    await loginDone(page);
    await page.waitForTimeout(800);

    const { peekWin, openTaApp, backHome } = await enterPeek(page, '阿萌');
    t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

    // ---- 更名：Spotlight 搜「健康」能打开（原「实时状态」已退役）----
    await openTaApp('健康');
    t('健康 App 从 Spotlight 打开（头部卡在）', (await peekWin.locator('[data-testid="peek-status-home-head"]').count()) > 0);
    const topTxt = (await peekWin.locator('[data-testid="peek-status-topbar-home"]').innerText());
    t('顶栏标题已更名「健康」', topTxt.includes('健康'), topTxt);
    t('不再出现「实时状态」字样', !topTxt.includes('实时状态'));
    for (const tb of ['track', 'health', 'event', 'device', 'activity']) {
      t(`五大板块入口在：${tb}`, (await peekWin.locator(`[data-testid="peek-status-entry-${tb}"]`).count()) > 0);
    }

    // ---- 生理页：红色关怀提示（Node 复算预期 vs DOM 实况） ----
    await peekWin.locator('[data-testid="peek-status-entry-health"]').click();
    await page.waitForTimeout(600);
    const alertEl = peekWin.locator('[data-testid="peek-status-health-alert"]');
    const alertN = await alertEl.count();
    if (alertCount > 0) {
      t(`红色关怀提示出现（预期 ${alertCount} 类异常）`, alertN > 0);
      const atxt = alertN > 0 ? await alertEl.innerText() : '';
      t('关怀提示文案（需要关心一下 TA）', atxt.includes('需要关心一下 TA'), atxt);
      if (alertExpect.hr) t('心率异常项在提示里', /心率/.test(atxt));
      if (alertExpect.sleep) t('睡眠异常项在提示里', /睡眠有点少|睡了/.test(atxt));
    } else {
      t('数值正常时不出现红色提示', alertN === 0);
    }
    t('睡眠卡仍在（结构四段）', /深睡/.test(await peekWin.locator('[data-testid="peek-status-health-sleep"]').innerText()));

    // ---- 轨迹页：板块换橙色系（Apple Health 分类色） ----
    await backHome();
    await openTaApp('健康');
    await peekWin.locator('[data-testid="peek-status-entry-track"]').click();
    await page.waitForTimeout(500);
    t('轨迹页地图在', (await peekWin.locator('[data-testid="peek-status-track-map"]').count()) > 0);
    t('近三天柱已换橙色系', (await peekWin.locator('[data-testid="peek-status-track-3days"] [class*="FF9500"]').count()) > 0);

    // ---- 电话：React key 报错根修（同名多条通话渲染无 unique key 告警） ----
    await backHome();
    await openTaApp('电话');
    await page.waitForTimeout(1200);
    t('通话记录列表在（同名多条渲染）', (await peekWin.locator('[data-testid="peek-recents-list"]').count()) > 0);
    await peekWin.locator('[data-testid="peek-call-row-大伟"]').first().click().catch(() => {});
    await page.waitForTimeout(800);
    const keyWarn = consoleErrs.some((x) => x.includes('unique "key"'));
    t('PeekCallsPage 不再有 unique "key" 告警', !keyWarn, consoleErrs.slice(0, 3).join(' | '));
    t('零 pageerror', pageErrors.length === 0, pageErrors[0] ?? '');
    await backHome();
  } finally {
    await browser.close();
  }
}

// ---------------- mode: widget（2x2 小组件 + 时段推送） ----------------
async function modeWidget() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await loginDone(page);
    // seed 上次看到的是「另一个时段」→ 进 TA 手机应弹绿胶囊
    const order = ['morning', 'noon', 'afternoon', 'evening', 'night'];
    const nextSlot = order[(order.indexOf(slotNow()) + 1) % 5];
    const seedPack = {
      createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 55, carrier: '中国移动', storage: '256G' }, remark: '宝宝', status: MOCK_STATUS,
      browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } },
    };
    await seedAll(page, { pack: seedPack, slotSeed: nextSlot }).catch(() => {});
    await seedConfigAndProfile(page).catch(() => {});
    await loginDone(page);
    await page.waitForTimeout(800);

    const { peekWin, backHome } = await enterPeek(page, '阿萌');
    t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

    // ---- 时段推送：解锁后即弹绿胶囊 ----
    const push = peekWin.locator('[data-testid="peek-slot-push"]');
    let pushTxt = '';
    for (let i = 0; i < 10; i++) {
      if ((await push.count()) > 0) break;
      await page.waitForTimeout(500);
    }
    t('时段切换绿胶囊弹出', (await push.count()) > 0);
    if ((await push.count()) > 0) {
      pushTxt = await push.innerText();
      t('胶囊文案「换成在做什么了」', pushTxt.includes('换成在做什么了'), pushTxt);
      await push.click();
      await page.waitForTimeout(1000);
      t('点击胶囊直达健康·当前事件页', (await peekWin.locator('[data-testid="peek-status-event"]').count()) > 0);
    }
    await backHome();

    // ---- 第4页 2x2 小组件 ----
    t('翻到小组件页（第4页）', await gotoWidgetPage(page, peekWin));
    const trackTile = peekWin.locator('[data-testid="peek-widget-track"]');
    const eventTile = peekWin.locator('[data-testid="peek-widget-event"]');
    t('轨迹 2x2 小组件在（第4页）', (await trackTile.count()) > 0);
    t('事件 2x2 小组件在（第4页）', (await eventTile.count()) > 0);
    const ttTxt = (await trackTile.count()) > 0 ? await trackTile.innerText() : '';
    t('小组件瞟一眼数据（步数·公里·外出）', /步/.test(ttTxt) && /公里/.test(ttTxt), ttTxt);
    const etTxt = (await eventTile.count()) > 0 ? await eventTile.innerText() : '';
    t('事件卡显示当前时段的事', etTxt.replace(/TA 在做什么/, '').length > 4, etTxt);
    t('第4页有健康 App 图标', (await peekWin.locator('button[aria-label="打开健康"]').count()) > 0);

    // ---- 点击轨迹小组件直达轨迹子页 ----
    await trackTile.click();
    await page.waitForTimeout(900);
    t('点击轨迹卡直达健康·轨迹页', (await peekWin.locator('[data-testid="peek-status-track-map"]').count()) > 0);
    await backHome();
    t('回主屏后再到小组件页', await gotoWidgetPage(page, peekWin));
    await eventTile.click();
    await page.waitForTimeout(900);
    t('点击事件卡直达健康·当前事件页', (await peekWin.locator('[data-testid="peek-status-event"]').count()) > 0);
    await backHome();
    t('零 pageerror', pageErrors.length === 0, pageErrors[0] ?? '');
  } finally {
    await browser.close();
  }
}

// ---------------- mode: browser（Safari iOS 简约风） ----------------
async function modeBrowser() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await loginDone(page);
    const seedPack = {
      createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 68, carrier: '中国移动', storage: '256G' }, remark: '宝宝', status: MOCK_STATUS,
      browser: {
        history: {
          sites: [
            { title: '情侣礼物五百以内清单', domain: 'www.douban.com', when: '1小时前', kind: 'qa', text: '偷偷收藏的', content: '问：五百以内送女朋友什么最有心意？高赞：手写信加拍立得再加定制项链。', comments: [{ name: '橘子汽水', text: '手写信真的绝' }, { name: '打工魂', text: '定制要提前两周下单' }] },
            { title: '周末遛对象攻略', domain: 'www.xiaohongshu.com', when: '3小时前', kind: 'search', text: '想带宝宝去', content: '湘湖草坪野餐、青山湖骑行，三选一都不踩雷。' },
          ],
          videos: [{ title: '小猫第一次见到雪', caption: '爪爪不敢落地', platform: 'bilibili', dur: '3:12', when: '2小时前', nsfw: false, text: '开头小猫被放到雪地里，中间蹦进雪堆打了个滚，结尾抱着靴子发抖。', comments: [{ name: '猫奴本奴', text: '循环了八遍' }] }],
        },
        favorites: { sites: [], videos: [] },
      },
    };
    await seedAll(page, { pack: seedPack }).catch(() => {});
    await seedConfigAndProfile(page).catch(() => {});
    await loginDone(page);
    await page.waitForTimeout(800);

    const { peekWin, openTaApp } = await enterPeek(page, '阿萌');
    t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);
    await openTaApp('浏览器');
    await page.waitForTimeout(1200);

    // 底色：systemGray6 平底（不再蓝渐变）
    const grayBg = await peekWin.locator('div[class*="F2F2F7"]').count();
    t('Safari systemGray6 平底（蓝渐变退役）', grayBg > 0);
    const blueGrad = await peekWin.locator('div[class*="eef4fc"]').count();
    t('蓝渐变底退役', blueGrad === 0);

    // 卡片：无蓝描边（ring-#007AFF 全清）
    const gridCls = await peekWin.locator('[data-testid="peek-br-favorites-grid"]').getAttribute('class');
    t('收藏宫格卡无蓝描边', !gridCls.includes('ring-[#007AFF]'), gridCls);

    // 地址胶囊：iOS 中性灰（E9E9EB）——v4.9.103 沉到底部 Safari 工具栏中央
    const addrCls = await peekWin.locator('button[aria-label="地址栏（只能看 TA 的浏览记录）"]').locator('xpath=..').getAttribute('class');
    t('地址胶囊中性灰（E9E9EB）', (addrCls ?? '').includes('E9E9EB'), addrCls);

    // v4.9.103 重建：底部 Safari 工具栏（换一批/地址胶囊/书签面板/标签页）+ 书签 Sheet
    t('底部 Safari 工具栏在', (await peekWin.locator('[data-testid="peek-br-bar"]').count()) > 0);
    const barHas = async (aria) => (await peekWin.locator(`[data-testid="peek-br-bar"] button[aria-label="${aria}"]`).count()) > 0;
    t('工具栏四钮齐（换一批/地址栏/书签与历史/标签页）', (await barHas('换一批 TA 的浏览内容')) && (await barHas('地址栏（只能看 TA 的浏览记录）')) && (await barHas('书签与历史')) && (await barHas('标签页')));
    await peekWin.locator('[data-testid="peek-br-book"]').click();
    await page.waitForTimeout(500);
    t('书签面板 Sheet 呼出（书签/历史记录/阅读列表三分段）', (await peekWin.locator('[data-testid="peek-br-sheet"]').count()) > 0 && (await peekWin.getByRole('tab', { name: '历史记录', exact: true }).count()) > 0);
    await peekWin.locator('[data-testid="peek-br-sheet-done"]').click();
    await page.waitForTimeout(300);
    t('「完成」合上面板', (await peekWin.locator('[data-testid="peek-br-sheet"]').count()) === 0);

    // 隐私报告卡（白卡细投影仍在）
    t('隐私报告卡在', (await peekWin.locator('[data-testid="peek-br-privacy"]').count()) > 0);

    // 打开网站详情：评论区头像中性化 + 无蓝环
    await peekWin.locator('section[aria-label="阅读列表"] button').first().click();
    await page.waitForTimeout(900);
    const cmAv = await peekWin.locator('section[aria-label="评论区"] li span').first().getAttribute('class');
    t('评论头像中性灰（不再蓝圆）', !(cmAv ?? '').includes('007AFF'), cmAv);
    t('评论在（多条）', (await peekWin.locator('section[aria-label="评论区"] li').count()) >= 2);
    const detGray = await peekWin.locator('div[class*="F2F2F7"]').count();
    t('详情页同平底', detGray > 0);
    t('零 pageerror', pageErrors.length === 0, pageErrors[0] ?? '');
  } finally {
    await browser.close();
  }
}

// ---------------- 跑测 ----------------
const mode = process.argv[2] || 'full';
if (process.argv[2] !== 'widget' && process.argv[2] !== 'health' && process.argv[2] !== 'browser') {
  // full：起 Mock，三段连跑
  await new Promise((r) => mockServer.listen(MOCK_PORT, '127.0.0.1', r));
  await upsertUser().catch(() => {});
  await modeHealth();
  await modeWidget();
  await modeBrowser();
  mockServer.close();
} else {
  await new Promise((r) => mockServer.listen(MOCK_PORT, '127.0.0.1', r));
  await upsertUser().catch(() => {});
  if (mode === 'health') await modeHealth();
  if (mode === 'widget') await modeWidget();
  if (mode === 'browser') await modeBrowser();
  mockServer.close();
}
await cleanupDb();
console.log(`\n=== v4.9.98 e2e ${mode}: PASS ${pass} / FAIL ${fail} ===`);
process.exit(fail > 0 ? 1 : 0);
