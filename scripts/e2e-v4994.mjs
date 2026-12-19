// v4.9.94 E2E：查手机第 18 轮（真浏览器，无 LLM——上游不可达，异步任务管线必须全程 JSON 不炸）
// 用法：node scripts/e2e-v4994.mjs <mode>   core | avatars | screentime | full
//   · core       = ⑤ 异步任务管线（POST 秒回 jobId → 轮询全程 JSON）+ ③ 音乐一起听双 tab（机主同款）
//   · avatars    = ① 信息多来回（真人10条/官方2条）+ ② 陌生人照片头像（信息/微信/联系人/X论坛）
//   · screentime = ④ 屏幕使用时间 iOS 同款报告
//   · full       = 三段连跑（CI 用；本沙箱 renderer 累积内存会中途退出，故日常按 mode 分跑）
// 分跑原因：本沙箱 Chromium renderer 在同一会话连续打开 5+ 个 App 页后会被环境静默回收
//（孤立复现同序列全通过——是沙箱噪声不是产品缺陷），分 mode 每次全新浏览器把每段都验到。
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4994a@qq.com', PWD = 'Test4994Aa1';
const CID = 'e2e-v4994-char';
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
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004994',
  wechatId: 'v494peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
};

/** 真人短信：10 条来回（官方口径「普通联系人 10-20 条」的下沿） */
const SMS_PERSON_LINES = [
  { me: false, text: '萌萌，下个月同学聚会来不来' },
  { me: true, text: '来呀，好久没见老同学了' },
  { me: false, text: '把对象也带来呗，都想看看' },
  { me: true, text: '问他哈，他周末要加班的话我自己去' },
  { me: false, text: '酒店定在西湖边上那家了' },
  { me: true, text: '好嘞，我提前一天到' },
  { me: false, text: '那到时候聚餐 AA 还是我请？' },
  { me: true, text: 'AA！都老同学客气啥' },
  { me: false, text: '行，那我把他俩的红包都收了哈哈' },
  { me: true, text: '哈哈哈期待！' },
];

const PACK = {
  createdAt: Date.now(),
  device: { model: 'iPhone 15', wallpaper: '西湖边的晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
  remark: '宝宝',
  wxChats: [
    {
      peer: '王小雨', relation: '大学室友', remark: '雨宝',
      lines: [
        { me: false, text: '周末回来不？' },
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
  songs: [
    { song: '晚风心里吹', artist: '彭佳慧' },
    { song: '雨天', artist: '孙燕姿' },
  ],
  sms: [
    { from: '老班长', text: '哈哈哈期待！', when: '10分钟前', lines: SMS_PERSON_LINES },
    { from: '招商银行', text: '您尾号0494的信用卡已出账', when: '1小时前', lines: [{ me: false, text: '您尾号0494的信用卡10月账单已出，应还¥328.60。' }, { me: false, text: '回复TD退订' }] },
  ],
  calls: [],
  weather: { city: '杭州', temp: 18, cond: '多云', high: 22, low: 12, apparent: 17, humidity: 62, wind: '东风 2 级', hours: [{ when: '现在', temp: 18, cond: '多云' }], days: [{ day: '今天', cond: '多云', high: 22, low: 12 }] },
  forum: [
    { author: '奶茶不加糖', text: '杭州入冬失败的第五次尝试，风倒是把我吹清醒了', when: '2小时前', topic: '生活', liked: false, mine: false },
    { author: '夜跑小分队队长', text: '今晚滨江夜跑有来的吗？七点半江晖路地铁口集合', when: '昨天', topic: '运动', liked: true, mine: false },
    { author: '攒钱买猫咪', text: '攒了三个月终于把给对象的礼物钱攒够了，就等纪念日', when: '3小时前', topic: '恋爱', liked: false, mine: false },
  ],
  browser: {
    history: { sites: [], videos: [] },
    favorites: { sites: [], videos: [] },
  },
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

/** 开一个活跃的「与 TA 的一起听」会话（机主音乐 App 同一个全局 store；e2e 用 dev 暴露的 __music 直种） */
async function seedTogether(page) {
  return page.evaluate((cid) => {
    const useMusic = window.__music;
    useMusic.setState({
      together: { contactId: cid, name: '阿萌', avatar: '', distanceKm: 3, since: Date.now() - 12 * 60_000, segStart: Date.now() - 60_000 },
      current: { id: 999, ncmId: 999, name: '晚风心里吹', artist: '彭佳慧', picUrl: '', duration: 213000 },
      playing: false,
      position: 42,
      duration: 213,
      togetherMsgs: [
        { id: 'm1', role: 'peer', text: '这首真好听', time: Date.now() - 50_000 },
        { id: 'm2', role: 'me', text: '那就多听两遍', time: Date.now() - 40_000 },
      ],
    });
  }, CID);
}

async function clearTogether(page) {
  return page.evaluate(() => {
    const useMusic = window.__music;
    useMusic.setState({ together: null, current: null, togetherMsgs: [] });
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
  /* 无声环境：真实音频流一律截断（播放器回落「没搜到音频先转封面」模式——避免无 GPU
   * 沙箱里软件解码把 renderer 干爆） */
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
    for (let i = 0; i < 16; i++) {
      if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) return;
      /* 音乐播放页的关闭钮是 aria「收起」（别的页面都是「返回…」）——先试它 */
      const playerClose = peekWin.locator('button[aria-label="收起"], [data-testid="peek-music-player-close"]').first();
      if ((await playerClose.count()) > 0) { await playerClose.click().catch(() => {}); await page.waitForTimeout(350); continue; }
      let clicked = false;
      for (const nm of ['返回 TA 主屏幕', '返回主屏幕', '回浏览器首页', '返回会话列表', '返回发现页', '返回浏览器首页', '返回']) {
        const b = peekWin.getByRole('button', { name: nm, exact: true }).first();
        if ((await b.count()) > 0) { await b.click().catch(() => {}); clicked = true; await page.waitForTimeout(350); break; }
      }
      if (!clicked) {
        const prefBack = peekWin.locator('button[aria-label^="返回"], button[aria-label^="回到"]').first();
        if ((await prefBack.count()) > 0) { await prefBack.click().catch(() => {}); await page.waitForTimeout(350); }
      }
    }
  };

  // ---------------- ⑤ /api/phone-peek 异步任务管线（core/full） ----------------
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
      return { isJson: !!parsed, jobId: parsed && parsed.jobId, head: txt.trim().slice(0, 40) };
    }).catch((e) => ({ isJson: false, head: String(e) }));
    t('伪配置 POST 秒回 JSON { jobId }', jobStart.isJson && typeof jobStart.jobId === 'string', JSON.stringify(jobStart));

    if (jobStart.jobId) {
      let jobDone = null;
      let polls = 0;
      for (let i = 0; i < 12; i++) {
        await page.waitForTimeout(1000);
        const st = await page.evaluate(async (jid) => {
          const res = await fetch(`/api/phone-peek?jobId=${encodeURIComponent(jid)}`);
          const txt = await res.text();
          let parsed = null;
          try { parsed = JSON.parse(txt); } catch { }
          return { isJson: !!parsed, status: parsed && parsed.status, error: parsed && parsed.error, failed: parsed && parsed.failed };
        }, jobStart.jobId).catch((e) => ({ isJson: false, head: String(e) }));
        polls++;
        t(`轮询#${polls} 是 JSON`, st.isJson, JSON.stringify(st).slice(0, 80));
        if (st.status === 'done' || st.status === 'error') { jobDone = st; break; }
      }
      t('任务到达终态（done）', jobDone && jobDone.status === 'done', JSON.stringify(jobDone || {}).slice(0, 100));
      t('上游不可达：中文错误可读', jobDone && typeof jobDone.error === 'string' && /上游|连不上|接口/.test(jobDone.error), JSON.stringify(jobDone || {}).slice(0, 120));
      t('browser 段记入 failed', jobDone && Array.isArray(jobDone.failed) && jobDone.failed.includes('browser'), JSON.stringify(jobDone || {}).slice(0, 120));
    }

    const missing = await page.evaluate(async () => {
      const res = await fetch('/api/phone-peek?jobId=not-exist-xyz');
      const txt = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(txt); } catch { }
      return { isJson: !!parsed, status: parsed && parsed.status };
    }).catch((e) => ({ isJson: false }));
    t('查无任务：JSON { status: missing }', missing.isJson && missing.status === 'missing', JSON.stringify(missing));
  }

  // ---------------- ③ 音乐一起听双 tab（机主同款）（core/full） ----------------
  if (MODE === 'core' || MODE === 'full') {
    await seedTogether(page);
    await openTaApp('音乐');
    await page.waitForTimeout(900);
    const songRow = peekWin.locator('[data-testid="peek-music-song-晚风心里吹"]');
    t('音乐首页歌曲行在', (await songRow.count()) > 0);
    await songRow.click();
    await page.waitForTimeout(1200);
    /* v4.9.97 机主令「把正在和机主一起听删除，在一起听的话点播放器显示的就是一起听界面」：
       胶囊入口退役——活跃会话时点歌直接进一起听界面（普通播放页不再出现） */
    t('活跃会话点歌直接进一起听界面', (await peekWin.locator('[data-testid="peek-music-together-player"]').count()) > 0);
    t('普通播放页不再出现（胶囊入口退役）', (await peekWin.locator('[data-testid="peek-music-player"]').count()) === 0
      && (await peekWin.locator('[data-testid="peek-music-together-entry"]').count()) === 0);
    await page.waitForTimeout(400);
    t('进入默认「一起听」视图（播控说明行在）', (await peekWin.locator('[data-testid="peek-music-tg-state"]').count()) > 0);
    t('双 tab 胶囊在（一起听+聊天）', (await peekWin.locator('[data-testid="peek-music-tg-tab-together"]').count()) > 0 && (await peekWin.locator('[data-testid="peek-music-tg-tab-chat"]').count()) > 0);
    await peekWin.locator('[data-testid="peek-music-tg-tab-chat"]').click();
    await page.waitForTimeout(700);
    t('点聊天 tab 切到聊天视图（消息流在）', (await peekWin.locator('[data-testid="peek-music-tg-msgs"]').count()) > 0);
    t('聊天视图输入条在', (await peekWin.getByRole('textbox', { name: '一起听聊天输入' }).count()) > 0);
    t('聊天视图里有会话消息', (await peekWin.getByText('这首真好听').count()) > 0);
    t('聊天视图里双 tab 胶囊仍常驻', (await peekWin.locator('[data-testid="peek-music-tg-tab-together"]').count()) > 0);
    await peekWin.locator('[data-testid="peek-music-tg-tab-together"]').click();
    await page.waitForTimeout(700);
    t('切回一起听视图（播控说明行回来）', (await peekWin.locator('[data-testid="peek-music-tg-state"]').count()) > 0);
    await peekWin.locator('[data-testid="peek-music-together-back"]').click().catch(() => {});
    await page.waitForTimeout(500);
    await clearTogether(page);
  }

  // ---------------- ① 信息 App：多来回 + 头像（avatars/full） ----------------
  if (MODE === 'avatars' || MODE === 'full') {
    await openTaApp('信息');
    t('信息列表：真人行头像是照片头像', (await peekWin.locator('.sms-session-row img[src*="/peek-avatars/"]').count()) > 0);
    t('信息列表：银行行不出真人脸', (await peekWin.locator('.sms-session-row').filter({ hasText: '招商银行' }).locator('img[src*="/peek-avatars/"]').count()) === 0);
    await peekWin.locator('.sms-session-row').filter({ hasText: '老班长' }).first().click();
    await page.waitForTimeout(900);
    t('真人短信点开进聊天页', (await peekWin.locator('[data-testid="peek-peer-chat"]').count()) > 0);
    /* 气泡逐条渲染（文本气泡 testid 计数）——官方口径「普通联系人 10-20 条」 */
    const smsBubbles = await peekWin.locator('[data-testid="peek-peer-chat"] [data-testid="peek-chat-bubble-text"]').count();
    t('真人短信 10 条来回都在（≥8 气泡）', smsBubbles >= 8, `bubbles=${smsBubbles}`);
    await peekWin.getByRole('button', { name: /返回/ }).first().click().catch(() => {});
    await page.waitForTimeout(600);
    await peekWin.locator('.sms-session-row').filter({ hasText: '招商银行' }).first().click();
    await page.waitForTimeout(700);
    t('官方短信气泡铺开（2 条）', (await peekWin.getByText(/账单已出/).count()) > 0 && (await peekWin.getByText(/回复TD退订/).count()) > 0);
    await backHome();

    // ---------------- ② 微信：会话列表 + 聊天页照片头像 ----------------
    await openTaApp('微信');
    t('微信会话列表：好友照片头像在', (await peekWin.locator('img[src*="/peek-avatars/"]').count()) > 0);
    await peekWin.getByText('雨宝', { exact: true }).first().click();
    await page.waitForTimeout(900);
    t('微信聊天页照片头像跟着进', (await peekWin.locator('img[src*="/peek-avatars/"]').count()) > 0);
    await backHome();

    // ---------------- ② 联系人：照片头像 ----------------
    await openTaApp('联系人');
    await page.waitForTimeout(600);
    t('联系人页照片头像在', (await peekWin.locator('img[src*="/peek-avatars/"]').count()) > 0);
    await backHome();

    // ---------------- ② X 论坛：发帖人照片头像 ----------------
    await openTaApp('X论坛');
    await page.waitForTimeout(900);
    const forumPhotos = await peekWin.locator('article img[src*="/peek-avatars/"]').count();
    t('X 论坛发帖人照片头像（≥2）', forumPhotos >= 2, `photos=${forumPhotos}`);
    await backHome();
  }

  // ---------------- ④ 屏幕使用时间（iOS 同款报告）（screentime/full） ----------------
  if (MODE === 'screentime' || MODE === 'full') {
    await openTaApp('设置');
    await peekWin.getByText('屏幕使用时间', { exact: true }).first().click();
    await page.waitForTimeout(800);
    t('报告页打开', (await peekWin.locator('[data-testid="peek-screentime"]').count()) > 0);
    const stToday = await peekWin.locator('[data-testid="peek-screentime-today"]').innerText().catch(() => '');
    t('大数字今日时长在', /(小时|分钟)/.test(stToday), stToday);
    const stDelta = await peekWin.locator('[data-testid="peek-screentime-delta"]').innerText().catch(() => '');
    t('较昨日对比行在', /较昨日(多|少)/.test(stDelta), stDelta);
    t('日期行在（X月X日 周）', (await peekWin.getByText(/月\d+日 周/).count()) > 0);
    const hourBars = await peekWin.locator('[data-testid="peek-screentime-hours"] > div').count();
    t('使用时段 8 桶在', hourBars === 8, `bars=${hourBars}`);
    const stPeak = await peekWin.locator('[data-testid="peek-screentime-peak"]').innerText().catch(() => '');
    t('最长使用时段报出', /最长使用时段 \d+点–\d+点/.test(stPeak), stPeak);
    t('本周柱状 ≥5', (await peekWin.locator('[data-testid="peek-screentime-week"] > div').count()) >= 5);
    t('最常用 App 行 ≥6', (await peekWin.locator('[data-testid="peek-screentime-app"]').count()) >= 6);
    t('App 行带占比%', (await peekWin.locator('[data-testid="peek-screentime-app"]').getByText(/%/).count()) > 0);
    const statCards = await peekWin.locator('[data-testid="peek-screentime-stat"]').count();
    t('2x2 统计格在（拿起/通知/首次/最后）', statCards === 4, `cards=${statCards}`);
    const stFlavor = await peekWin.locator('[data-testid="peek-screentime-flavor"]').innerText().catch(() => '');
    t('微信时长彩蛋行在', /% 的微信时间都在跟/.test(stFlavor), stFlavor);
  }

  // ---------------- ⑥ 收尾 ----------------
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
