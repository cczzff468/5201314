// v4.9.95 E2E：查手机第 19 轮（真浏览器，无真实 LLM——上游不可达）
// 用法：node scripts/e2e-v4995.mjs <mode>   core | screentime | avatars | full
//   · core       = 异步任务管线回归 + 换一批只图标 + 全屏虚化遮罩（TA的浏览器正在换一批…）+ X论坛按钮
//   · screentime = 屏幕使用时间月视图报告（近30天日均 hero / 30柱最高最低标注 / 查看全部App展开行 / 类别排行）
//   · avatars    = avatar-library 头像池（信息/微信/联系人/X论坛新池路径）+ 气泡尾巴对准头像（几何）
//   · full       = 三段连跑（CI 用；本沙箱 renderer 累积内存会中途退出，故日常按 mode 分跑）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4995a@qq.com', PWD = 'Test4995Aa1';
const CID = 'e2e-v4995-char';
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

const CONTACT = {
  id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004995',
  wechatId: 'v495peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
};

/** 对方发的长消息（24 字 → 气泡必然折两行——尾巴对准头像的几何断言用长气泡才有效力） */
const LONG_PEER_TEXT = '这周末去西湖那边玩了一圈拍了好多照片，回头挑几张发给你看看呀，风景真的绝了';

const PACK = {
  createdAt: Date.now(),
  device: { model: 'iPhone 15', wallpaper: '西湖边的晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
  remark: '宝宝',
  wxChats: [
    {
      peer: '王小雨', relation: '大学室友', remark: '雨宝',
      lines: [
        { me: false, text: LONG_PEER_TEXT },
        { me: true, text: '回！' },
        { me: false, text: '带对象来玩呀' },
      ],
    },
    {
      peer: '陈教练', relation: '驾校教练',
      lines: [
        { me: false, text: '科目三约周五下午，来不来' },
        { me: true, text: '来！这次一定稳' },
      ],
    },
  ],
  moments: [], album: [], notes: [], events: [],
  songs: [{ song: '晚风心里吹', artist: '彭佳慧' }],
  sms: [
    { from: '老班长', text: '哈哈哈期待！', when: '10分钟前', lines: [{ me: false, text: '聚会定了，都来啊' }, { me: true, text: '必到！' }] },
    { from: '招商银行', text: '您尾号0495的信用卡已出账', when: '1小时前', lines: [{ me: false, text: '您尾号0495的信用卡10月账单已出，应还¥328.60。' }] },
  ],
  calls: [],
  weather: { city: '杭州', temp: 18, cond: '多云', high: 22, low: 12, apparent: 17, humidity: 62, wind: '东风 2 级', hours: [{ when: '现在', temp: 18, cond: '多云' }], days: [{ day: '今天', cond: '多云', high: 22, low: 12 }] },
  forum: [
    { author: '奶茶不加糖', text: '杭州入冬失败的第五次尝试，风倒是把我吹清醒了', when: '2小时前', topic: '生活', liked: false, mine: false },
    { author: '夜跑小分队队长', text: '今晚滨江夜跑有来的吗？七点半江晖路地铁口集合', when: '昨天', topic: '运动', liked: true, mine: false },
    { author: '攒钱买猫咪', text: '攒了三个月终于把给对象的礼物钱攒够了', when: '3小时前', topic: '恋爱', liked: false, mine: false },
  ],
  browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } },
  playlists: [],
  apps: {},
};

async function seedAll(page) {
  return page.evaluate(async ([c, pack, cid]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: pack });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
  }, [CONTACT, PACK, CID]);
}

/** 种伪 apiConfig（明文 legacy 形态——load() 的自愈路径可读）：
 *  baseUrl 指向 127.0.0.1:1（连接秒拒）→ 点换一批能真实走 busy 遮罩流程 */
async function seedFakeApiConfig(page) {
  return page.evaluate(async () => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'e2e', model: 'e2e', temperature: 0.7, maxTokens: 2048 } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  });
}

async function clearApiConfig(page) {
  return page.evaluate(async () => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').delete('apiConfig');
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }).catch(() => {});
}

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
  try { await db.contact.deleteMany({ where: { id: CID } }); await db.authUser.deleteMany({ where: { email: EMAIL } }); await db.$disconnect(); } catch { }
}

async function main() {
  const MODE = (process.argv[2] || 'full').trim();
  await upsertUser();
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
  await ctx.route('**/api/music/stream*', (route) => route.abort());
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  // ---- setup：登录 → 种数据 → 解锁进 TA 主屏 ----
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
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
  await seedAll(page).catch(() => {});
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
  await page.waitForTimeout(800);

  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(1200);
  const peekWin = page.getByRole('dialog', { name: '查手机' });
  await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
  await page.waitForTimeout(1600);
  await swipeUp(page);
  await page.waitForTimeout(700);
  for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
  await page.waitForTimeout(1200);
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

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
    /* click 一律 2s 超时：Playwright 默认 actionability 30s 超时被 .catch 吞掉会静默挂起
     *（某按钮存在但被浮层挡住时 30s×N 轮 = 整段卡死——Screentime 模式实测教训） */
    for (let i = 0; i < 10; i++) {
      if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) return;
      const playerClose = peekWin.locator('button[aria-label="收起"], [data-testid="peek-music-player-close"]').first();
      if ((await playerClose.count()) > 0) { await playerClose.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(350); continue; }
      let clicked = false;
      for (const nm of ['返回 TA 主屏幕', '返回主屏幕', '回浏览器首页', '返回会话列表', '返回发现页', '返回浏览器首页', '返回']) {
        const b = peekWin.getByRole('button', { name: nm, exact: true }).first();
        if ((await b.count()) > 0) { await b.click({ timeout: 2000 }).catch(() => {}); clicked = true; await page.waitForTimeout(350); break; }
      }
      if (!clicked) {
        const prefBack = peekWin.locator('button[aria-label^="返回"], button[aria-label^="回到"]').first();
        if ((await prefBack.count()) > 0) { await prefBack.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(350); }
      }
    }
  };

  // ---------------- 异步任务管线回归 + 换一批按钮/遮罩（core/full） ----------------
  if (MODE === 'core' || MODE === 'full') {
    const noCfg = await page.evaluate(async () => {
      const res = await fetch('/api/phone-peek', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ charName: '阿萌', sections: ['browser'] }) });
      const txt = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(txt); } catch { }
      return { isJson: !!parsed, error: parsed && parsed.error };
    }).catch((e) => ({ isJson: false, head: String(e) }));
    t('未配置 API：同步 JSON 中文错误（含 AI）', noCfg.isJson && typeof noCfg.error === 'string' && noCfg.error.includes('AI'), JSON.stringify(noCfg));

    const jobStart = await page.evaluate(async () => {
      const res = await fetch('/api/phone-peek', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ charName: '阿萌', sections: ['browser'], config: { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'x', model: 'gpt-4o-mini', temperature: 0.7, maxTokens: 2048 } }),
      });
      const txt = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(txt); } catch { }
      return { isJson: !!parsed, jobId: parsed && parsed.jobId };
    }).catch((e) => ({ isJson: false, head: String(e) }));
    t('伪配置 POST 秒回 JSON { jobId }', jobStart.isJson && typeof jobStart.jobId === 'string', JSON.stringify(jobStart));

    if (jobStart.jobId) {
      let jobDone = null;
      let polls = 0;
      let allJson = true;
      for (let i = 0; i < 14; i++) {
        await page.waitForTimeout(1000);
        const st = await page.evaluate(async (jid) => {
          const res = await fetch(`/api/phone-peek?jobId=${encodeURIComponent(jid)}`);
          const txt = await res.text();
          let parsed = null;
          try { parsed = JSON.parse(txt); } catch { }
          return { isJson: !!parsed, status: parsed && parsed.status, error: parsed && parsed.error, failed: parsed && parsed.failed };
        }, jobStart.jobId).catch((e) => ({ isJson: false, head: String(e) }));
        polls++;
        if (!st.isJson) allJson = false;
        if (st.status === 'done' || st.status === 'error') { jobDone = st; break; }
      }
      t('轮询全程 JSON', allJson);
      t('任务到达终态 done（含网络级重试）', jobDone && jobDone.status === 'done', JSON.stringify(jobDone || {}).slice(0, 100));
      t('上游不可达：中文错误可读', jobDone && typeof jobDone.error === 'string' && /上游|连不上|接口/.test(jobDone.error), JSON.stringify(jobDone || {}).slice(0, 120));
      t('browser 段记入 failed', jobDone && Array.isArray(jobDone.failed) && jobDone.failed.includes('browser'), JSON.stringify(jobDone || {}).slice(0, 120));
    }

    const missing = await page.evaluate(async () => {
      const res = await fetch('/api/phone-peek?jobId=not-exist-xyz');
      const txt = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(txt); } catch { }
      return { isJson: !!parsed, status: parsed && parsed.status };
    }).catch(() => ({ isJson: false }));
    t('查无任务：JSON { status: missing }', missing.isJson && missing.status === 'missing', JSON.stringify(missing));

    // ---- 右上角生成图标只图标：浏览器页 ----
    await openTaApp('浏览器');
    const browserRefreshBtn = peekWin.locator('button[aria-label="换一批 TA 的浏览内容"]');
    t('浏览器页：生成图标按钮在（aria-label）', (await browserRefreshBtn.count()) > 0);
    t('浏览器页：无「换一批」文字', (await peekWin.getByText('换一批', { exact: true }).count()) === 0);
    await backHome();

    // ---- X 论坛：只图标（「刷新」文字删除） ----
    await openTaApp('X论坛');
    t('X 论坛：生成图标按钮在（aria-label）', (await peekWin.locator('button[aria-label="换一批 TA 的帖子"]').count()) > 0);
    t('X 论坛：无「刷新」文字', (await peekWin.getByText('刷新', { exact: true }).count()) === 0);
    await backHome();

    // ---- 全屏虚化遮罩 + 转圈文案（种伪配置 → 浏览器页点换一批 → busy 遮罩与文案 → done 后消失） ----
    await seedFakeApiConfig(page);
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(2500);
    await dismissOwnerLock(page);
    await page.getByRole('button', { name: '搜索应用', exact: true }).click();
    await page.getByPlaceholder('搜索应用').fill('查手机');
    await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
    await page.waitForTimeout(1200);
    await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
    await page.waitForTimeout(1500);
    await swipeUp(page);
    await page.waitForTimeout(600);
    for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
    await page.waitForTimeout(1000);
    await openTaApp('浏览器');
    await peekWin.locator('button[aria-label="换一批 TA 的浏览内容"]').click();
    await page.waitForTimeout(700);
    t('换一批进行中：全屏虚化遮罩出现', (await peekWin.locator('[data-testid="peek-refresh-veil"]').count()) > 0);
    const veilLabel = await peekWin.locator('[data-testid="peek-refresh-veil-label"]').innerText().catch(() => '');
    t('遮罩转圈文案「TA的浏览器正在换一批…」', /TA的浏览器正在换一批/.test(veilLabel), veilLabel);
    /* 伪上游连接秒拒 → 网络级重试一次（3s）→ done → 前端轮询收尾 → 遮罩消失 + 吐司报错 */
    let veilGone = false;
    for (let i = 0; i < 16; i++) {
      await page.waitForTimeout(1000);
      if ((await peekWin.locator('[data-testid="peek-refresh-veil"]').count()) === 0) { veilGone = true; break; }
    }
    t('生成结束：遮罩消失', veilGone);
    const toast = await peekWin.locator('[data-testid="peek-gen-error"]').innerText().catch(() => '');
    t('失败可见中文原因（换一批没成功）', /换一批没成功/.test(toast) && /上游|连不上|接口/.test(toast), toast.slice(0, 80));
    await backHome();
    await clearApiConfig(page);
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(2000);
    await dismissOwnerLock(page);
    await page.getByRole('button', { name: '搜索应用', exact: true }).click();
    await page.getByPlaceholder('搜索应用').fill('查手机');
    await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
    await page.waitForTimeout(1000);
    await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
    await page.waitForTimeout(1200);
  }

  // ---------------- 屏幕使用时间：每日报告（v4.9.99 默认） + 近30天月视图（screentime/full） ----------------
  if (MODE === 'screentime' || MODE === 'full') {
    await openTaApp('设置');
    const stRow = peekWin.locator('button', { hasText: '屏幕使用时间' }).first();
    const stRowTxt = await stRow.innerText().catch(() => '');
    t('设置行值 = 今日使用时长', /今日\d+小时\d+分|今日\d+分钟/.test(stRowTxt), stRowTxt.replace(/\n/g, ' '));
    await stRow.click();
    await page.waitForTimeout(800);

    /* ===== v4.9.99 每日报告（机主令「屏幕使用时间变成我发给你的」——默认视图） ===== */
    t('每日报告默认打开', (await peekWin.locator('[data-testid="peek-screentime-day"]').count()) > 0);
    t('视图切换在（今天 | 近30天）', (await peekWin.locator('[data-testid="peek-screentime-view-switch"]').count()) > 0);
    const dayDate = await peekWin.locator('[data-testid="peek-screentime-day-date"]').innerText().catch(() => '');
    t('日期头在（X月X日 · 今天）', /\d+月\d+日 · 今天/.test(dayDate), dayDate);
    const todayBig = await peekWin.locator('[data-testid="peek-screentime-today"]').innerText().catch(() => '');
    t('今日总时长大数字（小时/分钟）', /(小时|分钟)/.test(todayBig) && todayBig.length >= 2, todayBig);
    const dayDiff = await peekWin.locator('[data-testid="peek-screentime-day-diff"]').innerText().catch(() => '');
    t('比昨天对比行（少/多）', /比昨天(少|多)/.test(dayDiff), dayDiff);
    const weekBars = await peekWin.locator('[data-testid="peek-screentime-week"] > div').count();
    t('本周 7 柱', weekBars === 7, `bars=${weekBars}`);
    t('周柱含「今天」高亮', (await peekWin.locator('[data-testid="peek-screentime-week"]').getByText('今天').count()) > 0);
    const hourBars = await peekWin.locator('[data-testid="peek-screentime-hours"] > span').count();
    t('按时段分布 24 根', hourBars === 24, `bars=${hourBars}`);
    const peakTxt = await peekWin.locator('[data-testid="peek-screentime-peak"]').innerText().catch(() => '');
    t('高峰时段标注在', /高峰 \d+时/.test(peakTxt), peakTxt);
    const cat2Rows = await peekWin.locator('[data-testid="peek-screentime-catrow"]').count();
    t('类别统计 ≥3 行（社交/娱乐/创意）', cat2Rows >= 3 && cat2Rows <= 4, `cats=${cat2Rows}`);
    const cat2Txt = await peekWin.locator('[data-testid="peek-screentime-cat2"]').innerText().catch(() => '');
    t('类别含 社交/娱乐/创意', cat2Txt.includes('社交') && cat2Txt.includes('娱乐') && cat2Txt.includes('创意'), cat2Txt.replace(/\n/g, ' '));
    const dayAppRows = await peekWin.locator('[data-testid="peek-screentime-day-apps"] [data-testid="peek-screentime-app"]').count();
    t('最常用 App 7 行', dayAppRows === 7, `rows=${dayAppRows}`);
    t('最常用含 小红书/微信/优酷/抖音（贴参考图）',
      (await peekWin.locator('[data-testid="peek-screentime-day-apps"]').getByText('小红书').count()) > 0 &&
      (await peekWin.locator('[data-testid="peek-screentime-day-apps"]').getByText('微信').count()) > 0 &&
      (await peekWin.locator('[data-testid="peek-screentime-day-apps"]').getByText('优酷').count()) > 0 &&
      (await peekWin.locator('[data-testid="peek-screentime-day-apps"]').getByText('抖音').count()) > 0);
    const updTxt = await peekWin.locator('[data-testid="peek-screentime-updated"]').innerText().catch(() => '');
    t('更新时间行在（今天 HH:MM）', /更新时间 · 今天 \d{2}:\d{2}/.test(updTxt), updTxt);

    /* ===== 切「近30天」回月视图：原 v4.9.95 断言全保留 ===== */
    await peekWin.locator('[data-testid="peek-screentime-tab-month"]').click();
    await page.waitForTimeout(600);
    t('报告页打开', (await peekWin.locator('[data-testid="peek-screentime"]').count()) > 0);
    const stAvg = await peekWin.locator('[data-testid="peek-screentime-avg"]').innerText().catch(() => '');
    t('近30天日均大数字 hero', /(小时|分钟)/.test(stAvg) && stAvg.length >= 4, stAvg);
    const stDelta = await peekWin.locator('[data-testid="peek-screentime-delta"]').innerText().catch(() => '');
    t('较上周期对比行（减少/增加）', /较上周期(减少|增加)/.test(stDelta), stDelta);
    t('近30天日均小标题在', (await peekWin.getByText('近30天日均使用', { exact: true }).count()) > 0);
    const dayBars = await peekWin.locator('[data-testid="peek-screentime-days"] .absolute.inset-x-0 > span').count();
    t('30 天逐日柱（30 根）', dayBars === 30, `bars=${dayBars}`);
    const stMax = await peekWin.locator('[data-testid="peek-screentime-max"]').innerText().catch(() => '');
    t('最高标注在（最高 X小时X分钟）', /最高 \d+小时\d+分钟/.test(stMax), stMax);
    const stMin = await peekWin.locator('[data-testid="peek-screentime-min"]').innerText().catch(() => '');
    t('最低标注在（最低 X小时X分钟）', /最低 \d+小时\d+分钟/.test(stMin), stMin);
    t('虚线日均签在', (await peekWin.locator('[data-testid="peek-screentime-days"]').getByText(/^日均 ?\d+小时/).count()) > 0);
    const axisCells = await peekWin.locator('[data-testid="peek-screentime-days"] > div:last-child').innerText().catch(() => '');
    t('横轴首尾日期（M/D）', /^\d+\/\d+\s*\n\s*\d+\/\d+$/.test(axisCells.trim()), JSON.stringify(axisCells.trim()));
    const appRows = await peekWin.locator('[data-testid="peek-screentime-applist"] [data-testid="peek-screentime-app"]').count();
    t('App 排行 8 行', appRows === 8, `rows=${appRows}`);
    t('前三是 小红书/王者荣耀/微信（贴参考图）',
      (await peekWin.locator('[data-testid="peek-screentime-app"]').filter({ hasText: '小红书' }).count()) > 0 &&
      (await peekWin.locator('[data-testid="peek-screentime-app"]').filter({ hasText: '王者荣耀' }).count()) > 0 &&
      (await peekWin.locator('[data-testid="peek-screentime-app"]').filter({ hasText: '微信' }).count()) > 0);
    t('App 行带月度时长（X小时X分钟）', (await peekWin.locator('[data-testid="peek-screentime-app"]').getByText(/\d+ 小时 \d+ 分钟/).count()) > 0);
    /* 「查看全部 App」展开行：点开看 8 名以外小众 App 的零碎时长，再收起 */
    const toggleBtn = peekWin.locator('[data-testid="peek-screentime-toggle-all"]');
    t('展开行按钮在（查看全部 App）', (await toggleBtn.count()) > 0 && /查看全部 App/.test(await toggleBtn.innerText()));
    t('展开前：小众 App 不可见', (await peekWin.locator('[data-testid="peek-screentime-moreapps"]').count()) === 0);
    await toggleBtn.click();
    await page.waitForTimeout(500);
    const moreRows = await peekWin.locator('[data-testid="peek-screentime-moreapps"] [data-testid="peek-screentime-app"]').count();
    t('展开后：小众 App 零碎时长 ≥5', moreRows >= 5, `more=${moreRows}`);
    t('小众 App 有「相册」零碎行', (await peekWin.locator('[data-testid="peek-screentime-moreapps"]').filter({ hasText: '相册' }).count()) > 0);
    t('小众 App 零碎时长是分钟级', (await peekWin.locator('[data-testid="peek-screentime-moreapps"]').getByText(/^\d+ 分钟$/).count()) > 0);
    await peekWin.locator('[data-testid="peek-screentime-toggle-all"]').click();
    await page.waitForTimeout(400);
    t('再点收起：小众 App 隐藏', (await peekWin.locator('[data-testid="peek-screentime-moreapps"]').count()) === 0);
    const catRows = await peekWin.locator('[data-testid="peek-screentime-cat"]').count();
    t('类别排行 ≥4', catRows >= 4, `cats=${catRows}`);
    t('类别含 聊天社交/游戏', (await peekWin.locator('[data-testid="peek-screentime-cat"]').filter({ hasText: '聊天社交' }).count()) > 0 && (await peekWin.locator('[data-testid="peek-screentime-cat"]').filter({ hasText: '游戏' }).count()) > 0);
    const stFlavor = await peekWin.locator('[data-testid="peek-screentime-flavor"]').innerText().catch(() => '');
    t('微信时长彩蛋行在', /% 的微信时间都在跟/.test(stFlavor), stFlavor);
    /* 本段为最后一段：报告页直接收尾（backHome 返回链路在设置子页栈上偶发浮层遮挡卡顿，与本轮断言无关） */
  }

  // ---------------- avatar-library 头像池 + 尾巴对准头像（avatars/full） ----------------
  if (MODE === 'avatars' || MODE === 'full') {
    const AV_RE = /\/peek-avatars\/(female|male|real|anime|catdog|abstract)\/\1_\d+\.jpg/;
    await openTaApp('信息');
    const smsRealSrc = await peekWin.locator('.sms-session-row').filter({ hasText: '老班长' }).locator('img').first().getAttribute('src').catch(() => '');
    t('信息列表：真人头像 src 匹配新池结构', AV_RE.test(smsRealSrc), smsRealSrc);
    t('信息列表：银行行不出真人脸', (await peekWin.locator('.sms-session-row').filter({ hasText: '招商银行' }).locator('img[src^="/peek-avatars/"]').count()) === 0);
    await backHome();

    await openTaApp('微信');
    const wxAvatarSrc = await peekWin.locator('img[src^="/peek-avatars/"]').first().getAttribute('src').catch(() => '');
    t('微信会话列表：头像匹配新池结构', AV_RE.test(wxAvatarSrc), wxAvatarSrc);
    await peekWin.getByText('雨宝', { exact: true }).first().click();
    await page.waitForTimeout(900);
    t('微信聊天页照片头像跟着进', (await peekWin.locator('img[src^="/peek-avatars/"]').count()) > 0);
    /* 尾巴对准头像（几何）：对方长消息（折两行）的菱形尾巴中心 y ≈ 头像中线 y */
    const tailGeo = await page.evaluate(() => {
      const tails = [...document.querySelectorAll('[data-testid="peek-wx-tail"]')];
      const leftTail = tails.find((el) => el.className.includes('-left-'));
      if (!leftTail) return { found: false };
      const bubble = leftTail.closest('div');
      const row = bubble.parentElement;
      const avatar = row.querySelector('img');
      if (!avatar) return { found: false, noAvatar: true };
      const tr = leftTail.getBoundingClientRect();
      const ar = avatar.getBoundingClientRect();
      return {
        found: true,
        tailCenterY: tr.top + tr.height / 2,
        avatarCenterY: ar.top + ar.height / 2,
        bubbleBottom: bubble.getBoundingClientRect().bottom,
        avatarBottom: ar.bottom,
        bubbleTop: bubble.getBoundingClientRect().top,
        avatarTop: ar.top,
      };
    }).catch((e) => ({ found: false, err: String(e) }));
    t('长消息菱形尾巴存在（对方 -left-）', tailGeo.found === true, JSON.stringify(tailGeo).slice(0, 90));
    if (tailGeo.found) {
      const dy = Math.abs(tailGeo.tailCenterY - tailGeo.avatarCenterY);
      t('尾巴中心与头像中线对准（|dy|≤6px）', dy <= 6, `dy=${dy.toFixed(1)} tail=${(tailGeo.tailCenterY || 0).toFixed(1)} avatar=${(tailGeo.avatarCenterY || 0).toFixed(1)}`);
      /* v4.9.96 起非 iOS 主题文字行顶对齐（气泡顶=头像顶，多行文字向下生长）——
         底对齐断言随 items-end 一起退役，改验顶对齐 */
      const dyTop = Math.abs(tailGeo.bubbleTop - tailGeo.avatarTop);
      t('气泡顶与头像顶对齐（items-start，多行向下延伸）', dyTop <= 6, `dyTop=${dyTop.toFixed(1)} bubbleTop=${(tailGeo.bubbleTop || 0).toFixed(1)} avatarTop=${(tailGeo.avatarTop || 0).toFixed(1)}`);
    }
    await backHome();

    await openTaApp('联系人');
    await page.waitForTimeout(600);
    const ctAvatarSrc = await peekWin.locator('img[src^="/peek-avatars/"]').first().getAttribute('src').catch(() => '');
    t('联系人页头像匹配新池结构', AV_RE.test(ctAvatarSrc), ctAvatarSrc);
    await backHome();

    await openTaApp('X论坛');
    await page.waitForTimeout(900);
    const forumAvatars = await peekWin.locator('article img[src^="/peek-avatars/"]').count();
    t('X 论坛发帖人头像（新池 ≥2）', forumAvatars >= 2, `photos=${forumAvatars}`);
    const forumSrcs = await peekWin.locator('article img[src^="/peek-avatars/"]').evaluateAll((els) => els.map((e) => e.getAttribute('src') || '')).catch(() => []);
    t('论坛头像全部来自 avatar-library 池', forumSrcs.length > 0 && forumSrcs.every((s) => AV_RE.test(s)), forumSrcs.slice(0, 2).join(' | '));
    await backHome();
  }

  // ---------------- 收尾 ----------------
  t('全程零 pageerror', pageErrors.length === 0, String(pageErrors));

  await browser.close().catch(() => {});
  await cleanupDb();
  console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`);
  if (fail > 0) process.exit(1);
}

main().catch(async (e) => {
  console.error('FATAL', e);
  await cleanupDb();
  process.exit(1);
});
