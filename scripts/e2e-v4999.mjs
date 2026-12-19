// v4.9.99 E2E：查手机第 23 轮（真浏览器 + 本地 Mock LLM——健康主页毛玻璃单页 / 停留详情独立页 /
// 梦境配图兜底 + 快照文字兜底 / 音乐一起听播控三键）
// 用法：node scripts/e2e-v4999.mjs <mode>   home | spot | dream | music | full
//   · home  = 健康主页单页毛玻璃胶囊（渐变彩底 + backdrop-blur 玻璃卡）+ 五板块卡上迷你折线 +
//             底部数据小胶囊（不再有「选择式」入口列表的空卡观感）
//   · spot  = 轨迹页停留点点开「停留详情」独立页（hero/到达离开停留/TA在这里/常来指数）+ 返回回轨迹
//   · dream = 梦境 AI 配图：未配置绘图接口时纯文字（无占位卡）；事件页快照未配图时文字兜底（此刻速写）
//   · music = 一起听播控三键（上一首/暂停/下一首，与机主播放页同款几何）+ 点暂停真实生效（双端同步）
//   · full  = 四段连跑（每段独立全新浏览器——沙箱 renderer 同会话连开多页会被静默回收）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v4999-${Date.now().toString(36)}@qq.com`, PWD = 'Test4999Aa1';
const CID = 'e2e-v4999-char';
const MOCK_PORT = 48999;
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

// ---------------- 本地 Mock LLM（OpenAI 兼容 /chat/completions） ----------------
const MOCK_STATUS = {
  events: [
    { slot: 'morning', what: '被闹钟叫醒赖了十分钟', place: '出租屋', detail: '七点二十的闹钟响到第三遍才爬起来，昨晚和宝宝聊太晚了。', mind: '再睡一分钟，就一分钟。', impact: '一上午都有点困', phone: '睁眼先摸手机看宝宝回消息没' },
    { slot: 'noon', what: '在公司楼下吃轻食沙拉', place: '公司楼下', detail: '和同事拼的单，加了鸡胸肉，边吃边刷小红书收藏周末约会灵感。', mind: '这家沙拉酱好吃，下次带宝宝来。', impact: '下午精神不错', phone: '吃饭的时候刷了二十分钟手机' },
    { slot: 'afternoon', what: '实验室跑数据改论文', place: '实验室工位', detail: '模型第三轮结果还是不理想，导师下午催进度，有点烦躁但还能扛。', mind: '赶紧跑完早点下班，晚上和宝宝视频。', impact: '有一点点压力', phone: '专心跑数据，一小时没碰手机' },
    { slot: 'evening', what: '和宝宝视频通话一小时', place: '出租屋', detail: '视频里给宝宝看了今天新买的裙子，被夸了眼光好，嘴角压不下来。', mind: '想他了，明天就想见面。', impact: '一整天的疲惫都被治愈了', phone: '视频期间手机一直在手边' },
    { slot: 'night', what: '洗完澡敷面膜追剧', place: '出租屋', detail: '边敷面膜边看新出的韩剧，宝宝发来晚安消息，回完才舍得睡。', mind: '今天也是喜欢宝宝的一天。', impact: '心情很好，睡意也来了', phone: '睡前最后刷了十分钟手机' },
  ],
  dream: '梦见和宝宝在海边捡贝壳，浪打过来的时候他把我捞住了，醒来枕头上全是口水。',
  routine: '工作日七点半起、通勤二十分钟，晚上十一点半睡；周末爱睡到十点，下午常去湖边散步。',
  spots: [
    { name: '望京SOHO', kind: '公司', when: '工作日全天', note: '和同事中午拼单点外卖，楼下的咖啡店闭眼点' },
    { name: '湘湖露营草坪', kind: '约会地', when: '周末下午', note: '和宝宝第一次约会的地方，每次去都拍一张合影' },
    { name: '外婆家', kind: '餐厅', when: '每月一两次', note: '带宝宝来吃过一次，他念叨到现在' },
    { name: '南山图书馆', kind: '公园', when: '周末上午', note: '赶论文的时候去，安静且咖啡机好用' },
    { name: '公司楼下轻食店', kind: '餐厅', when: '工作日午休', note: '和同事拼单，办了会员卡' },
  ],
  activities: [
    { day: 0, when: '07:30', what: '闹钟三连后爬起来洗漱', place: '出租屋' },
    { day: 0, when: '09:05', what: '到工位，先给宝宝发了早安', place: '望京SOHO' },
    { day: 0, when: '12:20', what: '和同事拼单吃轻食沙拉', place: '公司楼下轻食店' },
    { day: 0, when: '14:00', what: '实验室跑数据，模型结果不理想有点烦', place: '实验室工位' },
    { day: 0, when: '19:40', what: '和宝宝视频通话一小时，被夸眼光好', place: '出租屋' },
    { day: 1, when: '08:12', what: '地铁上刷小红书收藏约会攻略', place: '通勤地铁上' },
    { day: 1, when: '13:30', what: '给宝宝挑生日礼物，收藏了三条项链', place: '实验室工位' },
    { day: 2, when: '10:30', what: '周末睡到自然醒，起来收拾屋子', place: '出租屋' },
    { day: 2, when: '14:20', what: '去湘湖散步，又拍了张合影', place: '湘湖露营草坪' },
    { day: 2, when: '20:10', what: '和宝宝视频选电影，最后决定周末去看', place: '出租屋' },
  ],
  meals: ['便利店三明治加豆浆', '轻食沙拉（加了鸡胸肉）', '和同事拼的麻辣烫，微微辣', '睡前热了杯牛奶'],
};

const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 900));
    const payload = { id: 'cmpl-e2e', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' }, remark: '宝宝', status: MOCK_STATUS }) }, finish_reason: 'stop' }] };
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
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004999',
  wechatId: 'v499peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
});

async function seedAll(page, { pack }) {
  return page.evaluate(async ([c, cid, pk]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: pk });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
  }, [baseContact('阿萌'), CID, pack]);
}

async function seedConfigAndProfile(page) {
  return page.evaluate(async ([port]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 2048 } });
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar: null } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [MOCK_PORT]);
}

/** 直种活跃一起听会话（playing:true——播控三键的暂停功能要真实可测） */
async function seedTogether(page) {
  return page.evaluate((cid) => {
    const useMusic = window.__music;
    useMusic.setState({
      together: { contactId: cid, name: '阿萌', avatar: '', distanceKm: 3, since: Date.now() - 12 * 60_000, segStart: Date.now() - 60_000 },
      current: { id: 999, ncmId: 999, name: '晚风心里吹', artist: '彭佳慧', picUrl: '', duration: 213000 },
      playing: true,
      position: 42,
      duration: 213,
      togetherMsgs: [
        { id: 'm1', role: 'peer', text: '这首真好听', time: Date.now() - 50_000 },
        { id: 'm2', role: 'me', text: '那就多听两遍', time: Date.now() - 40_000 },
      ],
    });
  }, CID);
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
    const padN = await pad.count();
    if (padN > 0) {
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
  return { peekWin, openTaApp };
}

async function seedAndEnter(page) {
  const seedPack = { createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' }, remark: '宝宝', status: MOCK_STATUS, songs: [{ song: '晚风心里吹', artist: '彭佳慧' }], browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } } };
  await seedAll(page, { pack: seedPack }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page); // reload：kv 内存+写穿双层，seed 裸写 IDB 必须 reload 后才可见
  await page.waitForTimeout(800);
  return enterPeek(page, '阿萌');
}

// ---------------- mode: home（健康主页单页毛玻璃 + 五卡迷你折线） ----------------
async function modeHome() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  const { peekWin, openTaApp } = await seedAndEnter(page);
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  await openTaApp('健康');
  await page.waitForTimeout(1200);
  t('健康主页打开（头部卡在）', (await peekWin.locator('[data-testid="peek-status-home-head"]').count()) > 0);
  t('主页显示 TA 名字', (await peekWin.locator('[data-testid="peek-status-home-head"]').innerText()).includes('阿萌'));
  t('当前事件摘要在头部卡', (await peekWin.locator('[data-testid="peek-status-home-now"]').innerText()).length > 4);

  /* v4.9.100 灰白化：卡片纯白实底软阴影（bg-white）+ 页面灰白底（#F2F2F7，无渐变无彩斑） */
  const headCls = await peekWin.locator('[data-testid="peek-status-home-head"]').getAttribute('class').catch(() => '');
  t('头部卡是白卡软阴影（灰白化）', /\bbg-white\b/.test(headCls) && !/backdrop-blur/.test(headCls), headCls);

  /* 灰白页底（v4.9.100：渐变彩底与光斑退役） */
  const rootBg = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="peek-status-topbar-home"]')?.parentElement;
    return el ? el.className : '';
  });
  t('主页灰白底（bg-[#F2F2F7] 且无渐变）', rootBg.includes('bg-[#F2F2F7]') && !/bg-gradient/.test(rootBg), rootBg.slice(0, 90));

  /* 五板块卡：数据直接平铺 + 每卡一条迷你折线 SVG + 数据小胶囊 */
  for (const tb of ['track', 'health', 'event', 'device', 'activity']) {
    const card = peekWin.locator(`[data-testid="peek-status-entry-${tb}"]`);
    t(`板块卡在：${tb}`, (await card.count()) > 0);
    const spark = await card.locator('svg').count();
    t(`卡上迷你折线画在：${tb}`, spark >= 1, `svgs=${spark}`);
  }
  const sparkLabels = ['今日步数分布', '今日心率', '今日活跃时段', '今日电量', '近 7 天亮屏'];
  const homeTxt = await peekWin.locator('[data-testid="peek-status-home-head"]').locator('..').innerText().catch(() => '');
  t('五张折线小图标签全（步数/心率/活跃/电量/亮屏）', sparkLabels.every((l) => homeTxt.includes(l)), homeTxt.slice(0, 120));
  t('数据小胶囊（步数值）', /\d[\d,]* 步/.test(homeTxt));
  t('数据小胶囊（心率值）', /心率 \d+/.test(homeTxt));
  t('生活规律小结在', (await peekWin.locator('[data-testid="peek-status-home-routine"]').count()) > 0);

  /* 点卡片仍能进详情（活动卡 → 活动子页顶栏） */
  await peekWin.locator('[data-testid="peek-status-entry-activity"]').click();
  await page.waitForTimeout(600);
  t('点卡片进板块详情（活动子页顶栏）', (await peekWin.locator('[data-testid="peek-status-topbar-activity"]').count()) > 0);

  t('home 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- mode: spot（停留详情独立页） ----------------
async function modeSpot() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  const { peekWin, openTaApp } = await seedAndEnter(page);
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  await openTaApp('健康');
  await page.waitForTimeout(1000);
  await peekWin.locator('[data-testid="peek-status-entry-track"]').click();
  await page.waitForTimeout(700);
  t('轨迹子页打开', (await peekWin.locator('[data-testid="peek-status-topbar-track"]').count()) > 0);
  const spotRows = await peekWin.locator('[data-testid="peek-status-track-spot"]').count();
  t('停留点列表在（≥4 行可点）', spotRows >= 4, `rows=${spotRows}`);

  const firstName = await peekWin.locator('[data-testid="peek-status-track-spot"]').first().innerText();
  await peekWin.locator('[data-testid="peek-status-track-spot"]').first().click();
  await page.waitForTimeout(700);
  t('点开进停留详情独立页', (await peekWin.locator('[data-testid="peek-status-spot"]').count()) > 0);
  t('顶栏标题 = 停留详情', (await peekWin.locator('[data-testid="peek-status-topbar-spot"]').count()) > 0);
  const spotTxt = await peekWin.locator('[data-testid="peek-status-spot"]').innerText();
  t('hero 显示地点名（与列表行一致）', spotTxt.includes(firstName.split('\n')[0]), firstName.split('\n')[0]);
  t('到达/离开/停留时长三格', (await peekWin.locator('[data-testid="peek-status-spot-times"] > div').count()) === 3);
  t('TA 在这里（note 在详情页）', (await peekWin.locator('[data-testid="peek-status-spot-note"]').count()) > 0);
  t('常来指数在（今日经过/近一周来过/最近一次）', /今日经过/.test(spotTxt) && /近一周来过/.test(spotTxt) && /最近一次/.test(spotTxt));

  /* 返回 = 回轨迹子页（不是回主页） */
  await peekWin.locator('button[aria-label="返回健康"]').click();
  await page.waitForTimeout(600);
  t('返回回轨迹子页', (await peekWin.locator('[data-testid="peek-status-topbar-track"]').count()) > 0);

  t('spot 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- mode: dream（梦境配图兜底 + 快照文字兜底） ----------------
async function modeDream() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  const { peekWin, openTaApp } = await seedAndEnter(page);
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  /* 生理页：未配置 AI 绘图 → 梦境纯文字、无占位卡无 loading */
  await openTaApp('健康');
  await page.waitForTimeout(1000);
  await peekWin.locator('[data-testid="peek-status-entry-health"]').click();
  await page.waitForTimeout(700);
  const dreamTxt = await peekWin.locator('[data-testid="peek-status-health-dream"]').innerText().catch(() => '');
  t('梦境文字记录在', dreamTxt.includes('贝壳'), dreamTxt.slice(0, 60));
  t('未配置绘图：无梦境配图占位（纯文字）', (await peekWin.locator('[data-testid="peek-status-health-dream-img"]').count()) === 0 && (await peekWin.locator('[data-testid="peek-status-health-dream-img-loading"]').count()) === 0);

  /* 事件页：未配图 → 文字兜底「此刻速写」，不再有占位提示 */
  await peekWin.locator('button[aria-label="返回健康"]').click();
  await page.waitForTimeout(500);
  await peekWin.locator('[data-testid="peek-status-entry-event"]').click();
  await page.waitForTimeout(700);
  const fb = await peekWin.locator('[data-testid="peek-status-event-shot-fallback"]').innerText().catch(() => '');
  t('快照文字兜底在（此刻速写）', /此刻速写/.test(fb), fb.slice(0, 80));
  t('文字兜底讲清 TA 在干什么（what 在内）', (await peekWin.locator('[data-testid="peek-status-event-what"]').count()) > 0);
  const shotTxt = await peekWin.locator('[data-testid="peek-status-event-shot"]').innerText().catch(() => '');
  t('占位提示语退役（不再教人配接口）', !shotTxt.includes('配置好 AI 绘图'), shotTxt.slice(0, 80));

  t('dream 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- mode: music（一起听播控三键） ----------------
async function modeMusic() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  const seedPack = { createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '晚霞', battery: 72, carrier: '中国移动', storage: '256G' }, remark: '宝宝', status: MOCK_STATUS, songs: [{ song: '晚风心里吹', artist: '彭佳慧' }, { song: '晴天', artist: '周杰伦' }], browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } } };
  await seedAll(page, { pack: seedPack }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await dismissOwnerLock(page);
  await seedTogether(page).catch(() => {});
  await page.waitForTimeout(600);

  const { peekWin, openTaApp } = await enterPeek(page, '阿萌');
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);
  await openTaApp('音乐');
  await page.waitForTimeout(800);

  const songBtn = peekWin.locator('[data-testid="peek-music-song"], button:has-text("晚风心里吹")').first();
  if ((await songBtn.count()) === 0) {
    t('音乐页有歌可点', false, 'no song button');
  } else {
    await songBtn.click().catch(() => {});
    await page.waitForTimeout(900);
    t('点歌直接显示一起听界面', (await peekWin.locator('[data-testid="peek-music-together-player"]').count()) > 0);

    /* v4.9.99 播控三键：上一首 / 播放暂停（62px 主键）/ 下一首 */
    t('播控区在', (await peekWin.locator('[data-testid="peek-music-tg-controls"]').count()) > 0);
    t('上一首键在', (await peekWin.locator('[data-testid="peek-music-tg-prev"]').count()) > 0);
    const tgBtn = peekWin.locator('[data-testid="peek-music-tg-toggle"]');
    t('播放/暂停主键在', (await tgBtn.count()) > 0);
    const tgBox = await tgBtn.boundingBox();
    t('主键是机主同款大圆键（≈62px）', Boolean(tgBox) && Math.abs(tgBox.width - 62) < 6, JSON.stringify(tgBox));
    t('下一首键在', (await peekWin.locator('[data-testid="peek-music-tg-next"]').count()) > 0);
    /* v4.9.103 机主令：两处说明文案退役（「点唱盘看歌词」「已暂停·双端同步…」） */
    const tgTxtAll = await peekWin.locator('[data-testid="peek-music-together-player"]').innerText();
    t('「点唱盘看歌词」胶囊已退役', !tgTxtAll.includes('点唱盘看歌词'), tgTxtAll.slice(0, 80));
    t('「双端同步，TA和机主都能点」说明行已退役', (await peekWin.locator('[data-testid="peek-music-tg-state"]').count()) === 0 && !tgTxtAll.includes('双端同步'));

    /* 三键真接在共享 useMusic store 上（双端同步的机制本身）：给 toggle/prev/next 套一层计数 spy，
     * 点按钮后计数=1 即证明「TA 这边点的键 → 机主同款播控动作」直连（真音频事件链 e2e 里不可控） */
    await page.evaluate(() => {
      const s = window.__music;
      const st = s.getState();
      const wrap = (name) => {
        const orig = st[name];
        s.setState({ [name]: (...args) => { window.__pk = window.__pk || {}; window.__pk[name] = (window.__pk[name] || 0) + 1; return orig(...args); } });
      };
      wrap('toggle'); wrap('prev'); wrap('next');
    });
    await peekWin.locator('[data-testid="peek-music-tg-toggle"]').click();
    await page.waitForTimeout(400);
    const clicks1 = await page.evaluate(() => window.__pk || {});
    t('点暂停：走到共享 store 的 toggle', (clicks1.toggle || 0) === 1, JSON.stringify(clicks1));
    await peekWin.locator('[data-testid="peek-music-tg-prev"]').click();
    await peekWin.locator('[data-testid="peek-music-tg-next"]').click();
    await page.waitForTimeout(400);
    const clicks2 = await page.evaluate(() => window.__pk || {});
    t('点上一首/下一首：都走到共享 store 播控', (clicks2.prev || 0) === 1 && (clicks2.next || 0) === 1, JSON.stringify(clicks2));
    t('播控点击零 pageerror（空队列优雅早退）', pageErrors.length === 0, pageErrors.join('; ').slice(0, 160));

    /* v4.9.103 歌词界面：点唱片进入；无头像；底部进度条+播控三键；箭头回唱片 */
    await peekWin.locator('[data-testid="peek-music-tg-disc"]').click();
    await page.waitForTimeout(600);
    const lyric = peekWin.locator('[data-testid="peek-music-tg-lyric"]');
    t('点唱片进入歌词界面', (await lyric.count()) > 0);
    t('歌词界面不显示头像（无 img / 无默认头像图）', (await lyric.locator('img').count()) === 0 && !(await lyric.innerText()).includes('头像'));
    t('歌词界面进度条在', (await peekWin.locator('[data-testid="peek-music-tg-lyric-progress"]').count()) > 0);
    t('歌词界面播控三键在（含大暂停键）', (await peekWin.locator('[data-testid="peek-music-tg-lyric-toggle"]').count()) > 0 && (await peekWin.locator('[data-testid="peek-music-tg-lyric-prev"]').count()) > 0 && (await peekWin.locator('[data-testid="peek-music-tg-lyric-next"]').count()) > 0);
    const lyToggleBox = await peekWin.locator('[data-testid="peek-music-tg-lyric-toggle"]').boundingBox();
    t('歌词界面主键是机主同款大圆键（≈62px）', Boolean(lyToggleBox) && Math.abs(lyToggleBox.width - 62) < 6, JSON.stringify(lyToggleBox));
    await peekWin.locator('[data-testid="peek-music-tg-lyric-back"]').click();
    await page.waitForTimeout(500);
    t('箭头回到唱片视图（一起听页还在）', (await peekWin.locator('[data-testid="peek-music-tg-lyric"]').count()) === 0 && (await peekWin.locator('[data-testid="peek-music-together-player"]').count()) > 0);
  }

  t('music 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- main ----------------
const MODE = process.argv[2] || 'full';
mockServer.listen(MOCK_PORT, '127.0.0.1', async () => {
  try {
    await upsertUser();
    if (MODE === 'home' || MODE === 'full') await modeHome();
    if (MODE === 'spot' || MODE === 'full') await modeSpot();
    if (MODE === 'dream' || MODE === 'full') await modeDream();
    if (MODE === 'music' || MODE === 'full') await modeMusic();
  } catch (e) {
    console.error('E2E CRASH', e);
    fail++;
  } finally {
    mockServer.close();
    await cleanupDb();
    console.log(`\n===== v4.9.99 e2e [${MODE}] PASS=${pass} FAIL=${fail} =====`);
    process.exit(fail > 0 ? 1 : 0);
  }
});
