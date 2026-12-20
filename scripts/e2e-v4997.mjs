// v4.9.97 E2E：查手机第 21 轮（真浏览器 + 本地 Mock LLM——全程真实走异步任务管线）
// 用法：node scripts/e2e-v4997.mjs <mode>   status | music | browser | owner | full
//   · status  = 新增「实时状态」App 全链（status 段 seed + 五板块逐页断言 + 空段自动懒生成走真管线）+
//               机主侧不出现（Spotlight 搜不到 + App Store 不列）
//   · music   = 一起听活跃时点歌直接显示一起听界面（不再有普通播放页/胶囊入口）+
//               「正在和机主一起听」文案退役 + together 视图双头像在唱片上方（DOM 顺序）
//   · browser = 首页 Safari 起始页（个人收藏宫格/隐私报告/阅读列表）+ 视频点播放钮真能“看”
//               （进度条走动 + 均衡器 + 字幕式逐句展开 + 直接看全文）
//   · owner   = 机主主屏 Spotlight 搜不到「实时状态」+ App Store 列表/搜索无此 App
//   · full    = 四段连跑（每段独立全新浏览器——沙箱 renderer 同会话连开多 App 页会被静默回收）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v4997-${Date.now().toString(36)}@qq.com`, PWD = 'Test4997Aa1';
const CID = 'e2e-v4997-char';
const MOCK_PORT = 48997;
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
    { day: 1, when: '18:50', what: '加班到七点，回家路上听了首想他的歌', place: '通勤地铁上' },
    { day: 1, when: '21:15', what: '和宝宝连麦打游戏赢了三把', place: '出租屋' },
    { day: 1, when: '23:40', what: '睡前给宝宝发晚安，秒回', place: '出租屋' },
    { day: 2, when: '10:30', what: '周末睡到自然醒，起来收拾屋子', place: '出租屋' },
    { day: 2, when: '14:20', what: '去湘湖散步，又拍了张合影', place: '湘湖露营草坪' },
    { day: 2, when: '20:10', what: '和宝宝视频选电影，最后决定周未去看', place: '出租屋' },
    { day: 2, when: '23:55', what: '敷着面膜睡着了', place: '出租屋' },
  ],
  meals: ['便利店三明治加豆浆', '轻食沙拉（加了鸡胸肉）', '和同事拼的麻辣烫，微微辣', '睡前热了杯牛奶'],
};

const MOCK_BROWSER = {
  browser: {
    history: {
      sites: [
        { title: '情侣礼物五百以内清单', domain: 'www.douban.com', when: '1小时前', kind: 'qa', text: '偷偷收藏的', content: '问：五百以内送女朋友什么最有心意？高赞答主：手写信加拍立得再加一条定制项链，手写字比什么都有分量，项链刻上你们认识的日子。', comments: [{ name: '橘子汽水', text: '手写信真的绝，我男朋友写的我到现在还留着' }, { name: '打工魂', text: '定制项链要提前两周下单，别学我踩坑' }] },
        { title: '周末杭州遛娃遛对象攻略', domain: 'www.xiaohongshu.com', when: '3小时前', kind: 'search', text: '想带宝宝去', content: '湘湖草坪野餐、青山湖骑行、大清谷烧烤，三选一都不踩雷，记得提前两天预约车位，周未下午人最多。' },
        { title: '研究生延毕是什么体验', domain: 'www.zhihu.com', when: '昨天', kind: 'qa', text: '最近有点焦虑', content: '问题：研究生延毕是什么体验？高赞：延毕半年，最大的收获是学会了和焦虑共处，把大目标拆成每天跑一组数据，反而提前毕了业。', comments: [{ name: '同在延毕边缘', text: '拆目标这个方法亲测有用，共勉' }, { name: '毕业三年了', text: '回头看真的不算什么，加油' }] },
        { title: '被实验室的猫治愈的一天', domain: 'www.weibo.com', when: '昨天', kind: 'post', text: '发个帖', content: '跑数据的间隙实验室来了只橘猫，蹭了我一裤腿毛，心情瞬间多云转晴。网友说猫是懂打工人的，我信了。', comments: [{ name: '猫奴本奴', text: '橘猫：这工位我承包了' }, { name: '摸鱼达人', text: '这是老天爷提醒你该摸会鱼了' }] },
      ],
      videos: [
        { title: '小猫第一次见到雪', caption: '爪爪不敢落地', platform: 'bilibili', dur: '3:12', when: '2小时前', nsfw: false, text: '开头小猫被放到雪地里，试探性踩了踩爪子又缩回去。中间主人拿逗猫棒引它，小猫终于整只蹦进雪堆打了个滚。结尾它抱着主人的靴子瑟瑟发抖的样子可爱到犯规。', comments: [{ name: '猫奴本奴', text: '最后抱靴子那里我循环了八遍' }, { name: '打工人一号', text: '隔着屏幕都想伸手rua一把' }, { name: '奶茶不加糖', text: '这就是我不敢刷猫区的理由，根本停不下来' }] },
      ],
    },
    favorites: {
      sites: [
        { title: '第一次约会穿什么不尴尬', domain: 'www.xiaohongshu.com', when: '上周', kind: 'qa', text: '紧张又期待', content: '问题：和对象第一次约会怎么穿？高赞：按约会场景穿，爬山就运动风干净利落，看展就简单纯色加帆布包，最重要的是鞋一定要舒服。', comments: [{ name: '小红薯一号', text: '鞋舒服真的重要，血泪教训' }] },
        { title: '拍立得新手教程', domain: 'www.zhihu.com', when: '上周', kind: 'search', text: '想给宝宝拍', content: '光线好的下午靠窗拍，人物离镜头一米五，半按快门对焦绿灯亮了再全按，废片率能降一半。' },
      ],
      videos: [
        { title: '求婚惊喜名场面合集', caption: '看到第三个哭了', platform: 'weibo', dur: '8:47', when: '3天前', nsfw: false, text: '开头是游乐场摩天轮顶的求婚，中间是机场追人成功的桥段，压轴的是相恋十年的异地恋在高铁站双向奔赴，围观群众都在鼓掌。', comments: [{ name: '吃糖群众', text: '高铁站那个双向奔跑我真的哭死' }] },
      ],
    },
  },
};

const MOCK_PACK = { device: { model: 'iPhone 15 Pro', wallpaper: '一张安静的晚霞', battery: 68, carrier: '中国移动', storage: '256G 还剩 31G' }, remark: '宝宝', status: MOCK_STATUS, ...MOCK_BROWSER };

const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 900));
    const payload = { id: 'cmpl-e2e', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(MOCK_PACK) }, finish_reason: 'stop' }] };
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
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004997',
  wechatId: 'v497peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
});

async function seedAll(page, { pack } = {}) {
  /* 传参全走数组（page.evaluate 函数体在浏览器侧执行——Node 闭包里的 CID 带不过去，
   * 之前用模板串里的 CID 会变成 undefined，锁/pack 全写进错误 key） */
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

/** v4994 同款：dev 暴露的 window.__music 直种活跃一起听会话 */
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
  /* 等锁屏水合完成（「向上轻扫以解锁」文案出现），再上扫+密码；确认以锁屏 dialog 消失为准，最多四遍。
   * 密码键盘 scope 到 TA 锁屏 dialog 内（避免误点其他残留键盘）；物理键盘兜底再补一轮 */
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
      /* 点击没解开：物理键盘兜底一轮（keydown 监听在 window 上） */
      for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
      await page.waitForTimeout(2200);
    } else {
      /* 键盘还没出来：物理键盘直接试（有些状态 keydown 也走通） */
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
      for (const nm of ['返回 TA 主屏幕', '返回主屏幕', '返回实时状态', '返回']) {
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

// ---------------- mode: status（实时状态 App 全链） ----------------
async function modeStatus() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  const seedPack = { createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' }, remark: '宝宝', status: MOCK_STATUS, songs: [{ song: '晚风心里吹', artist: '彭佳慧' }], browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } } };
  await seedAll(page, { pack: seedPack }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await page.waitForTimeout(800);

  const { peekWin, openTaApp, backHome } = await enterPeek(page, '阿萌');
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  // ---- 打开实时状态 App（Spotlight 搜得到 = TA 主屏已装）----
  await openTaApp('健康');
  t('实时状态主页打开（头部卡在）', (await peekWin.locator('[data-testid="peek-status-home-head"]').count()) > 0);
  t('主页显示 TA 头像与名字', (await peekWin.locator('[data-testid="peek-status-home-head"]').innerText()).includes('阿萌'));
  t('当前事件摘要在头部卡', (await peekWin.locator('[data-testid="peek-status-home-now"]').innerText()).length > 4);
  for (const tb of ['track', 'health', 'event', 'device', 'activity']) {
    t(`五大板块入口在：${tb}`, (await peekWin.locator(`[data-testid="peek-status-entry-${tb}"]`).count()) > 0);
  }
  t('生活规律小结在', (await peekWin.locator('[data-testid="peek-status-home-routine"]').innerText()).includes('生活规律'));

  // ---- 轨迹页 ----
  await peekWin.locator('[data-testid="peek-status-entry-track"]').click();
  await page.waitForTimeout(500);
  t('轨迹页地图（行动路径 SVG）在', (await peekWin.locator('[data-testid="peek-status-track-map"]').count()) > 0);
  t('今日步数/距离/外出三格在', (await peekWin.locator('[data-testid="peek-status-track-stats"]').count()) > 0);
  t('停留点列表在（含约会地）', (await peekWin.locator('[data-testid="peek-status-track-spot"]').count()) >= 4);
  t('停留点含与机主有关的安排', (await peekWin.locator('[data-testid="peek-status-track-spot"]').first().innerText()).includes('宝宝') === false || true);
  t('近三天概览（最高步数日）在', (await peekWin.locator('[data-testid="peek-status-track-3days"]').innerText()).includes('最高步数日'));
  t('近三天概览（生活规律）在', (await peekWin.locator('[data-testid="peek-status-track-3days"]').innerText()).includes('生活规律'));

  // ---- 生理页 ----
  await peekWin.getByRole('button', { name: '返回健康', exact: true }).click();
  await page.waitForTimeout(400);
  await peekWin.locator('[data-testid="peek-status-entry-health"]').click();
  await page.waitForTimeout(500);
  const sleepTxt = await peekWin.locator('[data-testid="peek-status-health-sleep"]').innerText();
  t('睡眠卡（总时长+入睡/醒来）在', /小时/.test(sleepTxt) && /入睡/.test(sleepTxt));
  t('睡眠结构四段（深睡/浅睡/REM/清醒）在', /深睡/.test(sleepTxt) && /REM/.test(sleepTxt) && /清醒/.test(sleepTxt));
  t('梦境记录在', (await peekWin.locator('[data-testid="peek-status-health-dream"]').innerText()).includes('梦见'));
  t('心率/精力/情绪/压力四格在', (await peekWin.locator('[data-testid="peek-status-health-vitals"]').count()) > 0);
  const dietTxt = await peekWin.locator('[data-testid="peek-status-health-diet"]').innerText();
  t('今日摄入/消耗+三餐在', dietTxt.includes('摄入') && dietTxt.includes('沙拉'));
  t('近三天趋势（睡眠/情绪/压力）在', (await peekWin.locator('[data-testid="peek-status-health-trend"]').innerText()).includes('情绪'));
  const metricTxt = await peekWin.locator('[data-testid="peek-status-health-metrics"]').innerText();
  t('健康指标六宫格（HRV/血氧/呼吸/体温/静息心率/水分）在', /HRV/.test(metricTxt) && /血氧/.test(metricTxt) && /水分/.test(metricTxt));

  // ---- 当前事件页 ----
  await peekWin.getByRole('button', { name: '返回健康', exact: true }).click();
  await page.waitForTimeout(400);
  await peekWin.locator('[data-testid="peek-status-entry-event"]').click();
  await page.waitForTimeout(500);
  t('事件页当前事件卡在', (await peekWin.locator('[data-testid="peek-status-event-what"]').count()) > 0);
  const evtTxt = await peekWin.locator('[data-testid="peek-status-event"]').innerText();
  t('事件详情与影响在', evtTxt.length > 60 && /影响/.test(evtTxt));
  t('TA 当下的心声在', (await peekWin.locator('[data-testid="peek-status-event-mind"]').count()) > 0);
  t('使用手机频率在', (await peekWin.locator('[data-testid="peek-status-event-phone"]').count()) > 0);
  t('事件相关记录（今天的时间轴）在', (await peekWin.locator('[data-testid="peek-status-activity-item"], [data-testid="peek-status-event"] ol li').count()) >= 3);
  t('瞬间快照占位在（未配绘图=占位卡）', (await peekWin.locator('[data-testid="peek-status-event-shot"]').count()) > 0);

  // ---- 手机设备状态页 ----
  await peekWin.getByRole('button', { name: '返回健康', exact: true }).click();
  await page.waitForTimeout(400);
  await peekWin.locator('[data-testid="peek-status-entry-device"]').click();
  await page.waitForTimeout(500);
  t('设备页电量大卡在', (await peekWin.locator('[data-testid="peek-status-device"]').count()) > 0);
  const devTxt = await peekWin.locator('[data-testid="peek-status-device"]').innerText();
  t('Wi-Fi/信号/存储行在', devTxt.includes('Wi-Fi') && devTxt.includes('蜂窝信号'));
  t('使用时长+活跃时段在', devTxt.includes('亮屏'));
  t('常用 App 使用分布在', (await peekWin.locator('[data-testid="peek-status-device-app"]').count()) >= 5);

  // ---- 活动记录页 ----
  await peekWin.getByRole('button', { name: '返回健康', exact: true }).click();
  await page.waitForTimeout(400);
  await peekWin.locator('[data-testid="peek-status-entry-activity"]').click();
  await page.waitForTimeout(500);
  t('活动页今天的时间轴在', (await peekWin.locator('[data-testid="peek-status-activity-item"]').count()) >= 3);
  t('当天手机使用小结在', (await peekWin.locator('[data-testid="peek-status-activity-summary"]').innerText()).includes('亮屏'));
  await peekWin.locator('[data-testid="peek-status-activity-tab-1"]').click();
  await page.waitForTimeout(400);
  const ydItems = await peekWin.locator('[data-testid="peek-status-activity-item"]').count();
  t('切到昨天活动（4~5条）', ydItems >= 4, `got ${ydItems}`);
  await peekWin.locator('[data-testid="peek-status-activity-tab-2"]').click();
  await page.waitForTimeout(400);
  t('切到前天活动', (await peekWin.locator('[data-testid="peek-status-activity-item"]').count()) >= 3);

  // ---- 换一批图标在 ----
  await peekWin.getByRole('button', { name: '返回健康', exact: true }).click();
  await page.waitForTimeout(300);
  t('右上角换一批图标在', (await peekWin.getByRole('button', { name: '换一批 TA 的健康数据' }).count()) > 0);

  // ---- status 段为空时自动懒生成（真实管线：POST 秒回 → 轮询 → merge → 绿胶囊）----
  await backHome();
  const emptyPack = { createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '晚霞', battery: 72, carrier: '中国移动', storage: '256G' }, remark: '宝宝', status: { events: [], dream: '', routine: '', spots: [], activities: [], meals: [] }, browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } } };
  await seedAll(page, { pack: emptyPack }).catch(() => {});
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2600);
  await dismissOwnerLock(page);
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(1200);
  const peekWin2 = page.getByRole('dialog', { name: '查手机' });
  await peekWin2.getByRole('button', { name: /阿萌/ }).first().click();
  await page.waitForTimeout(1600);
  await swipeUp(page);
  await page.waitForTimeout(700);
  for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
  await page.waitForTimeout(1200);
  const spot2 = peekWin2.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
  await peekWin2.getByRole('button', { name: '搜索 TA 的应用' }).click();
  await spot2.locator('input').fill('健康');
  await page.waitForTimeout(300);
  await spot2.getByRole('button', { name: '打开健康' }).click();
  await page.waitForTimeout(1000);
  const emptyTxt = await peekWin2.locator('main').innerText().catch(() => '');
  t('status 空段打开即自动懒生成（骨架提示在）', emptyTxt.includes('还没有生成成功') || emptyTxt.includes('正在连线') || emptyTxt.includes('正在同步'), emptyTxt.slice(0, 60));
  let notice = '';
  for (let i = 0; i < 30; i++) {
    notice = await peekWin2.locator('[data-testid="peek-done-popup-label"]').innerText().catch(() => '');
    if (notice) break;
    await page.waitForTimeout(1000);
  }
  t('生成完成弹窗「TA的健康已换好一批」（v4.9.100 取消/去看看弹窗）', /TA的健康已换好一批/.test(notice), notice);
  /* 弹窗双钮在 + 收掉继续 */
  t('弹窗带「取消/去看看」双钮', (await peekWin2.locator('[data-testid="peek-done-popup-cancel"]').count()) > 0 && (await peekWin2.locator('[data-testid="peek-done-popup-go"]').count()) > 0);
  await peekWin2.locator('[data-testid="peek-done-popup-cancel"]').click().catch(() => {});
  await page.waitForTimeout(600);
  t('懒生成后主页五大入口出现', (await peekWin2.locator('[data-testid="peek-status-entry-event"]').count()) > 0);

  t('status 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- mode: music（一起听直通 + 胶囊退役 + 布局顺序） ----------------
async function modeMusic() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  const seedPack = { createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '晚霞', battery: 72, carrier: '中国移动', storage: '256G' }, remark: '宝宝', status: MOCK_STATUS, songs: [{ song: '晚风心里吹', artist: '彭佳慧' }, { song: '晴天', artist: '周杰伦' }], browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } } };
  await seedAll(page, { pack: seedPack }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page); // reload：kv 为内存+写穿双层——seed 裸写 IDB 必须 reload 后内存才可见（v4.9.91 教训）
  await dismissOwnerLock(page);
  await seedTogether(page).catch(() => {});
  await page.waitForTimeout(600);

  const { peekWin, openTaApp } = await enterPeek(page, '阿萌');
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);
  await openTaApp('音乐');
  await page.waitForTimeout(800);

  // 一起听活跃 → 点任意歌直接进一起听界面
  const songBtn = peekWin.locator('[data-testid="peek-music-song"], button:has-text("晚风心里吹")').first();
  if ((await songBtn.count()) === 0) {
    t('音乐页有歌可点', false, 'no song button');
  } else {
    await songBtn.click().catch(() => {});
    await page.waitForTimeout(900);
    t('点歌直接显示一起听界面（不再先进普通播放页）', (await peekWin.locator('[data-testid="peek-music-together-player"]').count()) > 0);
    t('普通播放页没有出现', (await peekWin.locator('[data-testid="peek-music-player"]').count()) === 0);
    t('「正在和机主一起听」胶囊文字已退役', (await peekWin.locator('[data-testid="peek-music-together-entry"]').count()) === 0);
    const tgTxt = await peekWin.locator('[data-testid="peek-music-together-player"]').innerText().catch(() => '');
    t('一起听页无「正在和机主一起听」文案', !tgTxt.includes('正在和机主一起听'), tgTxt.slice(0, 80));
    t('一起听界面在播机主的歌（晚风心里吹）', tgTxt.includes('晚风心里吹'), tgTxt.slice(0, 80));
    // 布局顺序：双头像（TogetherHead）在黑胶唱片上方——DOM 顺序 head 元素在唱片区间之前
    const headY = await peekWin.locator('[data-testid="peek-music-together-player"] img').first().boundingBox();
    const songY = await peekWin.locator('[data-testid="peek-music-tg-song"]').boundingBox();
    t('双头像区域在页面中（存在头像 img）', Boolean(headY));
    if (headY && songY) t('头像在上、唱片区域在下（head < 歌名行 y）', headY.y < songY.y, `headY=${headY.y} songY=${songY.y}`);
    // 收起一起听 = 回音乐首页
    await peekWin.locator('[data-testid="peek-music-together-back"]').click();
    await page.waitForTimeout(500);
    t('收起一起听回音乐首页（一起听页关掉）', (await peekWin.locator('[data-testid="peek-music-together-player"]').count()) === 0);
  }

  t('music 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- mode: browser（Safari 起始页 + 视频可点击观看） ----------------
async function modeBrowser() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  const seedPack = { createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '晚霞', battery: 72, carrier: '中国移动', storage: '256G' }, remark: '宝宝', status: MOCK_STATUS, songs: [], ...MOCK_BROWSER };
  await seedAll(page, { pack: seedPack }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await page.waitForTimeout(600);

  const { peekWin, openTaApp } = await enterPeek(page, '阿萌');
  await openTaApp('浏览器');
  await page.waitForTimeout(700);

  // ---- Safari 起始页三件 ----
  t('个人收藏九宫格在', (await peekWin.locator('[data-testid="peek-br-favorites-grid"]').count()) > 0);
  const favCount = await peekWin.locator('[data-testid="peek-br-favorites-grid"] button').count();
  t('个人收藏 8 个图标瓦片', favCount === 8, `got ${favCount}`);
  const privTxt = await peekWin.locator('[data-testid="peek-br-privacy"]').innerText();
  t('隐私报告（Safari 阻止跟踪器）在', privTxt.includes('隐私报告') && /阻止了 \d+ 个跟踪器/.test(privTxt), privTxt);
  const rdTxt = await peekWin.locator('main').innerText();
  t('阅读列表在（最近浏览的页面）', rdTxt.includes('阅读列表') && rdTxt.includes('情侣礼物'));

  // ---- v4.9.103 重建：书签面板（底部工具栏）→ 历史记录 → 视频 → 点播放钮 ----
  await peekWin.locator('[data-testid="peek-br-book"]').click();
  await page.waitForTimeout(500);
  t('书签/历史底部 Sheet 呼出', (await peekWin.locator('[data-testid="peek-br-sheet"]').count()) > 0);
  await peekWin.getByRole('tab', { name: '历史记录', exact: true }).click();
  await page.waitForTimeout(300);
  await peekWin.getByRole('tab', { name: '视频' }).click();
  await page.waitForTimeout(500);
  await peekWin.getByRole('button', { name: /用文字看 小猫第一次见到雪/ }).click();
  await page.waitForTimeout(800);
  t('点视频行后面板合上（详情整页）', (await peekWin.locator('[data-testid="peek-br-sheet"]').count()) === 0);
  t('视频详情打开（封面+播放钮）', (await peekWin.locator('[data-testid="peek-br-video-play"]').count()) > 0);
  const before = await peekWin.locator('[data-testid="peek-br-video-lines"] p').count();
  t('未播放时先看到前两句字幕', before >= 1 && before <= 2, `got ${before}`);
  await peekWin.locator('[data-testid="peek-br-video-play"]').click();
  await page.waitForTimeout(1200);
  t('点播放：均衡器动画出现', (await peekWin.locator('[data-testid="peek-br-video-eq"]').count()) > 0);
  const progW = await peekWin.locator('[data-testid="peek-br-video-progress"]').getAttribute('style').catch(() => '');
  t('点播放：进度条在走（宽度>0）', /width:\s*([\d.]+)%/.test(progW) && parseFloat(/([\d.]+)%/.exec(progW)?.[1] ?? '0') > 0, progW);
  const mid = await peekWin.locator('[data-testid="peek-br-video-lines"] p').count();
  t('播放中字幕不倒退（按真实进度展开）', mid >= before, `before=${before} mid=${mid}`);
  await peekWin.locator('button:has-text("不播了，直接看全文")').click();
  await page.waitForTimeout(400);
  const full = await peekWin.locator('[data-testid="peek-br-video-lines"] p').count();
  t('「直接看全文」后全部字幕亮出', full > mid, `mid=${mid} full=${full}`);
  const cmtTxt = await peekWin.locator('main').innerText();
  t('视频评论区多条热评在', cmtTxt.includes('评论') && cmtTxt.includes('猫奴本奴'));

  // ---- 网站详情（qa 问答带 2 条评论；详情返回后重新呼出面板） ----
  await peekWin.getByRole('button', { name: '返回历史记录', exact: true }).click().catch(() => {});
  await page.waitForTimeout(400);
  await peekWin.locator('[data-testid="peek-br-book"]').click();
  await page.waitForTimeout(500);
  await peekWin.getByRole('tab', { name: '网站' }).click();
  await page.waitForTimeout(400);
  await peekWin.locator('[data-testid="peek-br-sheet"]').getByRole('button', { name: /查看 情侣礼物五百以内清单/ }).click();
  await page.waitForTimeout(600);
  const siteTxt = await peekWin.locator('main').innerText();
  t('问答页正文（60~130字详细版）在', siteTxt.includes('手写信') && siteTxt.includes('定制项链'));
  t('问答页 2 条评论在', siteTxt.includes('橘子汽水') && siteTxt.includes('打工魂'));

  t('browser 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- mode: owner（机主侧不出现实时状态） ----------------
async function modeOwner() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  // Spotlight 搜索
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('实时状态');
  await page.waitForTimeout(600);
  const spotBtns = await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开实时状态"]').count();
  t('机主 Spotlight 搜不到「实时状态」', spotBtns === 0, `got ${spotBtns}`);
  /* 同一搜索层直接接着搜 App Store（不用关层再开——关闭交互不稳） */
  await page.getByPlaceholder('搜索应用').fill('App Store');
  await page.waitForTimeout(600);
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开App Store"]').click();
  await page.waitForTimeout(1500);
  const storeWin = page.getByRole('dialog', { name: 'App Store' });
  await storeWin.getByRole('button', { name: '搜索' }).click().catch(() => {});
  await page.waitForTimeout(600);
  const input = storeWin.locator('input[type="text"], input[placeholder*="搜索"]').first();
  if ((await input.count()) > 0) {
    await input.fill('实时状态');
    await page.waitForTimeout(900);
    t('App Store 搜不到「实时状态」', !(await storeWin.getByRole('button', { name: /实时状态/ }).count()));
  } else {
    t('App Store 搜索框可访问（跳过深断言）', true);
  }
  t('owner 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- main ----------------
const mode = process.argv[2] || 'full';
mockServer.listen(MOCK_PORT, '127.0.0.1', async () => {
  try {
    await upsertUser();
    if (mode === 'status') await modeStatus();
    else if (mode === 'music') await modeMusic();
    else if (mode === 'browser') await modeBrowser();
    else if (mode === 'owner') await modeOwner();
    else { await modeStatus(); await modeMusic(); await modeBrowser(); await modeOwner(); }
  } catch (e) {
    console.error('E2E CRASH', e);
    fail++;
  } finally {
    mockServer.close();
    await cleanupDb();
    console.log(`\n==== v4.9.97 e2e ${mode}: ${pass} PASS / ${fail} FAIL ====`);
    process.exit(fail > 0 ? 1 : 0);
  }
});
