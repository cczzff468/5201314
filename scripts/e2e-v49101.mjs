// v4.9.101 E2E：查手机第 25 轮（真浏览器——TA 通知中心 + 主屏未读角标 + 内容级行动日志）
// 用法：node scripts/e2e-v49101.mjs <mode>   nc | peek | full
//   · nc   = 主屏未读角标（微信2/电话1/信息1）+ 通知中心（顶栏铃铛 + 顶部下拉手势 +
//            机主微信/好友未读/未接来电带留言/短信四卡 + 点卡直达 + 清空 + 收起）
//   · peek = 内容级感知：打开敏感 App 的行动日志记下具体翻了什么（微信聊天记录/电话通话记录/
//            健康数据/相机），未列出的 App 落回「翻看了一番」（计算器兜底）
//   · full = 两段连跑（每段独立全新浏览器——沙箱 renderer 同会话连开多页会被静默回收）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v49101-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Bb2';
const CID = 'e2e-v49101-char';
const MOCK_PORT = 49101;
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

// ---------------- 本地 Mock LLM（健康段懒生成兜底——其余段不点名不回） ----------------
const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 500));
    let sections = [];
    try { sections = JSON.parse(buf).sections ?? []; } catch { }
    const payloadPack = {};
    if (sections.includes('status')) {
      payloadPack.status = {
        events: [{ slot: 'night', what: '在出租屋敷面膜看剧', place: '出租屋', detail: '洗完澡边敷面膜边追剧，开了二倍速', mind: '宝宝明天要交周报吧，记得提醒TA早点睡', impact: '整个人松下来了', phone: '每十分钟摸一下手机' }],
        spots: [{ name: '外婆家餐厅', kind: '约会地', when: '周末晚上', note: '跟宝宝常去的这家，酸菜鱼必点' }],
        activities: [{ day: 0, when: '21:30', what: '回出租屋躺平追剧', place: '出租屋' }],
        dream: '梦见和宝宝在海边骑双人自行车', routine: '熬夜星人，不到一点睡不着',
      };
    }
    const payload = { id: 'cmpl-e2e', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ createdAt: Date.now(), ...payloadPack }) }, finish_reason: 'stop' }] };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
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
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004911',
  wechatId: 'v491peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
});

/** nc 模式数据：雨宝未回（微信未读1）+ 妈妈未接带留言（电话1）+ 10086 无来回（信息1）
 *  + 机主最后一条微信（owner 未读1）→ 微信角标=2、电话=1、信息=1、通知卡=4 */
const SEED_NC = {
  createdAt: Date.now(),
  device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
  remark: '宝宝',
  calls: [
    { name: '妈妈', kind: 'miss', when: '昨天 20:11', note: '萌萌啊，妈给你煲了汤放冰箱了，记得热一下再喝。' },
    { name: '导师周老师', kind: 'in', when: '昨天 16:40' },
  ],
  wxChats: [
    { peer: '雨宝', relation: '大学室友', lines: [{ me: false, text: '周末回学校不' }] },
    { peer: '大伟', relation: '同事', lines: [{ me: true, text: '明天见' }] },
  ],
  sms: [{ from: '10086', text: '您本月话费余额已不足10元', when: '今天 09:20' }],
  notes: [{ title: '给宝宝的生日惊喜', text: '偷偷订了12月的展览票', when: '3天前' }],
  events: [], songs: [{ song: '晚风心里吹', artist: '彭佳慧' }],
  status: { events: [], spots: [], activities: [], dream: '', routine: '' },
  browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } },
  apps: {},
};

/** peek 模式数据：只要能把各 App 打开——断的是行动日志文案 */
const SEED_PEEK = {
  ...SEED_NC,
  wxChats: [{ peer: '大伟', relation: '同事', lines: [{ me: true, text: '明天见' }] }],
  sms: [], calls: [{ name: '妈妈', kind: 'in', when: '昨天 16:40' }],
};

async function seedAll(page, { pack, ownerWx = false }) {
  return page.evaluate(async ([c, cid, pk, doOwnerWx]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: pk });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
    if (doOwnerWx) {
      /* 机主微信里最后一条是自己发的 → TA 手机微信对机主也是未读 */
      await put('kv', { key: `wx-chat-msgs:${cid}`, value: [
        { role: 'assistant', content: '嗯嗯', time: Date.now() - 9000_000 },
        { role: 'user', content: '宝宝在干嘛呀', time: Date.now() - 3600_000 },
      ] });
    }
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar: null } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [baseContact('阿萌'), CID, pack, ownerWx]);
}

async function seedConfigAndProfile(page) {
  return page.evaluate(async ([port]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 2048 } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [MOCK_PORT]);
}

const readKv = (page, key) => page.evaluate(async (k) => {
  const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return new Promise((res) => { const tx = dbp.transaction('kv', 'readonly'); const rq = tx.objectStore('kv').get(k); rq.onsuccess = () => res(rq.result?.value ?? null); rq.onerror = () => res(null); });
}, key);

async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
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
  return { browser, page, pageErrors };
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
    } else {
      for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
      await page.waitForTimeout(2000);
    }
  }
  await page.waitForTimeout(600);
  /* 生成完成弹窗（取消/去看看）全屏 z-[95] 会盖住主屏——路上先收掉（点取消）再继续 */
  const dismissDone = async () => {
    const pop = peekWin.locator('[data-testid="peek-done-popup"]');
    if ((await pop.count()) > 0) {
      await peekWin.locator('[data-testid="peek-done-popup-cancel"]').first().click().catch(() => {});
      await page.waitForTimeout(350);
    }
  };
  const openTaApp = async (appName) => {
    /* 点搜索胶囊带重试：健康空段懒生成完成后弹窗会盖住主屏——每次重试前先收掉 */
    let clicked = false;
    for (let i = 0; i < 5 && !clicked; i++) {
      await dismissDone();
      try {
        await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click({ timeout: 5000 });
        clicked = true;
      } catch { /* 健康空段懒生成完成弹窗可能刚好冒出来，收掉再试 */ }
    }
    if (!clicked) throw new Error('搜索胶囊点不开');
    await page.waitForTimeout(350);
    const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
    await spot.locator('input').fill(appName);
    await page.waitForTimeout(300);
    await spot.getByRole('button', { name: `打开${appName}` }).click();
    await page.waitForTimeout(1000);
  };
  const backHome = async () => {
    for (let i = 0; i < 5; i++) {
      await dismissDone();
      /* 健康页返回钮是「返回主屏」（无幕字），其余多为 BackToHome 的「返回主屏幕」——两个都试 */
      let back = peekWin.getByRole('button', { name: '返回主屏幕', exact: true }).first();
      if ((await back.count()) === 0) back = peekWin.getByRole('button', { name: '返回主屏', exact: true }).first();
      if ((await back.count()) > 0) { await back.click({ timeout: 6000 }).catch(() => {}); await page.waitForTimeout(600); }
      await dismissDone();
      if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) return;
    }
  };
  /** 横滑翻页（页点带不拦截——从 y=500 中部横拖） */
  const flip = async () => {
    await page.mouse.move(370, 500);
    await page.mouse.down();
    await page.mouse.move(30, 500, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(450);
  };
  return { peekWin, openTaApp, backHome, flip };
}

// ---------------- mode: nc（通知中心 + 未读角标） ----------------
async function modeNc() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  await seedAll(page, { pack: SEED_NC, ownerWx: true }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await page.waitForTimeout(800);

  const { peekWin, backHome, flip } = await enterPeek(page, '阿萌');
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);
  /* 打开 App 的轻封装：nc 模式不进 spotlight——直接点第 3 页微信图标（需先翻页） */
  const openTaAppByName = async (appName) => {
    const icons = peekWin.locator(`button[aria-label="打开${appName}"]`);
    if ((await icons.count()) > 0) { await icons.first().click(); return; }
    await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
    const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
    await spot.locator('input').fill(appName);
    await page.waitForTimeout(300);
    await spot.getByRole('button', { name: `打开${appName}` }).click();
    await page.waitForTimeout(900);
  };

  // ---- Dock 未读角标（电话=1 未接 / 信息=1 官方短信）----
  const badgeTxt = async (id) => (await peekWin.locator(`[data-testid="peek-badge-${id}"]`).first().innerText().catch(() => ''));
  t('Dock 电话角标=1（妈妈未接来电）', (await badgeTxt('phone')) === '1', await badgeTxt('phone'));
  t('Dock 信息角标=1（10086 短信）', (await badgeTxt('chat')) === '1', await badgeTxt('chat'));

  // ---- v4.9.102 机主令「主界面右上角的6条通知删除」：通知入口胶囊退役——
  //      主屏右上角不再有「N 条通知」铃铛；通知中心只保留顶部下拉手势呼出 ----
  t('通知入口胶囊已退役（主屏右上角无条数铃铛）', (await peekWin.locator('[data-testid="peek-nc-entry"]').count()) === 0);

  // ---- 顶部下拉手势呼出通知中心 ----
  const pullDown = async () => {
    await page.mouse.move(201, 90);
    await page.mouse.down();
    await page.mouse.move(201, 300, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(500);
  };
  await pullDown();
  let panel = peekWin.locator('[data-testid="peek-nc-panel"]');
  t('顶部下拉呼出通知中心', (await panel.count()) > 0);

  // ---- 四张通知卡（拉出面板直接断言，不再先收起再走铃铛入口） ----
  t('通知中心头部（TA 的通知中心）', /TA 的通知中心/.test(await panel.innerText()));
  const cardTxt = async (i) => (await panel.locator(`[data-testid="peek-nc-card-${i}"]`).first().innerText().catch(() => ''));
  const c0 = await cardTxt(0), c1 = await cardTxt(1), c2 = await cardTxt(2), c3 = await cardTxt(3);
  t('card0 机主微信通知（凡凡·宝宝在干嘛呀）', /凡凡/.test(c0) && /宝宝在干嘛呀/.test(c0), c0);
  t('card1 好友微信未读（雨宝·周末回学校不）', /雨宝/.test(c1) && /周末回学校不/.test(c1), c1);
  t('card2 未接来电带语音留言（妈妈）', /妈妈/.test(c2) && /未接来电/.test(c2) && /语音留言/.test(c2), c2);
  t('card3 官方短信（10086·话费）', /10086/.test(c3) && /话费/.test(c3), c3);

  // ---- 点卡直达：未接来电卡 → 电话 App ----
  await panel.locator('[data-testid="peek-nc-card-2"]').first().click();
  await page.waitForTimeout(900);
  t('点未接来电卡直达电话 App（最近通话在）', (await peekWin.getByText('最近通话').count()) > 0);
  t('点卡后面板收起', (await peekWin.locator('[data-testid="peek-nc-panel"]').count()) === 0);
  /* v4.9.103 角标点进 App 清零：打开过电话 App → 回主屏后未接来电红点消失 */
  await backHome();
  await page.waitForTimeout(400);
  t('打开过电话后角标清零（回主屏不亮灯）', (await badgeTxt('phone')) === '', await badgeTxt('phone'));

  // ---- 清空通知（本次会话不再出现；已读水位不因清空通知而回退）----
  await pullDown();
  await peekWin.locator('[data-testid="peek-nc-clear"]').click();
  await page.waitForTimeout(300);
  t('清空后空态（没有通知）', (await peekWin.locator('[data-testid="peek-nc-empty"]').count()) > 0);
  await peekWin.locator('[data-testid="peek-nc-close"]').click();
  await page.waitForTimeout(300);
  t('清空通知不复活已读角标（电话仍已清零）', (await badgeTxt('phone')) === '', await badgeTxt('phone'));
  t('未打开的 App 角标不受影响（信息仍=1）', (await badgeTxt('chat')) === '1', await badgeTxt('chat'));

  // ---- 翻到第 3 页：微信角标=2（机主1+雨宝1）----
  await flip(); await flip();
  await page.waitForTimeout(300);
  const wxBadge = await badgeTxt('wechat');
  t('微信角标=2（机主未读+好友未回）', wxBadge === '2', wxBadge);

  // ---- v4.9.103 打开微信 → 角标清零（回主屏验证） ----
  await openTaAppByName('微信');
  await page.waitForTimeout(700);
  await backHome();
  await page.waitForTimeout(400);
  t('打开过微信后角标清零', (await badgeTxt('wechat')) === '', await badgeTxt('wechat'));
  const readLv = await readKv(page, `phone-peek-badge-read-v1:${CID}`);
  t('kv 已读水位落盘（wechat=2 / phone=1）', (readLv?.wechat ?? 0) === 2 && (readLv?.phone ?? 0) === 1, JSON.stringify(readLv));

  t('nc 模式零 pageerror', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300));
  await browser.close();
}

// ---------------- mode: peek（内容级行动日志） ----------------
async function modePeek() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  await seedAll(page, { pack: SEED_PEEK, ownerWx: false }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await page.waitForTimeout(800);

  const { peekWin, openTaApp, backHome } = await enterPeek(page, '阿萌');
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  /* 相机页仿真 iOS 相机无返回钮（跳相册再出来）——放最后开着读日志，前四个开完即退 */
  for (const appName of ['微信', '电话', '健康', '计算器']) {
    await openTaApp(appName);
    await backHome();
  }
  await openTaApp('相机');
  await page.waitForTimeout(700);

  const actions = await readKv(page, `phone-peek-actions:${CID}`);
  const acts = (actions ?? []).map((a) => a.text ?? '').join('；');
  t('微信日志记具体细节（聊天记录一条条翻了个遍）', /打开了你的「微信」，把聊天记录一条条翻了个遍/.test(acts), acts.slice(0, 260));
  t('电话日志记具体细节（通话记录和语音留言）', /打开了你的「电话」，看了通话记录和语音留言/.test(acts), acts.slice(0, 260));
  t('健康日志记具体细节（在哪/在做什么/睡得怎么样）', /打开了你的「健康」，查了你在哪、在做什么、睡得怎么样/.test(acts), acts.slice(0, 260));
  t('相机日志记具体细节（摆弄了相机）', /打开了你的「相机」，摆弄了相机/.test(acts), acts.slice(0, 260));
  t('未列出 App 落回「翻看了一番」（计算器）', /打开了你的「计算器」翻看了一番/.test(acts), acts.slice(0, 260));
  t('既有「打开了你的」前缀口径不回归', /打开了你的/.test(acts), acts.slice(0, 120));

  t('peek 模式零 pageerror', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300));
  await browser.close();
}

// ---------------- main ----------------
const mode = process.argv[2] ?? 'full';
await upsertUser();
await new Promise((r) => mockServer.listen(MOCK_PORT, '127.0.0.1', r));
try {
  if (mode === 'nc') await modeNc();
  else if (mode === 'peek') await modePeek();
  else { await modeNc(); await modePeek(); }
} catch (e) {
  fail++;
  console.error('FAIL 运行异常', (e?.message ?? String(e)).slice(0, 1600));
} finally {
  mockServer.close();
  await cleanupDb().catch(() => {});
}
console.log(`\nv4.9.101 ${mode}: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
