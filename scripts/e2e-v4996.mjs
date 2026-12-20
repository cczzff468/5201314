// v4.9.96 E2E：查手机第 20 轮（真浏览器 + 本地 Mock LLM——全程真实走异步任务管线）
// 用法：node scripts/e2e-v4996.mjs <mode>   browser | wx | ui | full
//   · browser = 根修验证：浏览器单段换一批经 Mock LLM 真实生成成功（此前四轮恒失败）+
//               非阻塞转圈胶囊（不再整屏虚化拦截）+ 生成期间可返回主屏 + 完成绿胶囊 +
//               pack 落库 + ownerName=真名凡凡（昵称天使不再进提示词）+ 显式点按二连成功
//   · wx      = 代发消息换一批后清空（kv+屏内存）+ 头像性别分池（男名男头像/女名女头像）+
//               默认主题气泡几何与机主同款（items-start 多行向下延伸 + 尾巴 top-[11px]）+
//               亲属卡空段兜底永不「未开通」+ 朋友圈好友动态（作者名+点赞评论+分池头像）
//   · ui      = 书架右上角返回键删除 + boot「先去逛逛」后台生成完成提示
//   · full    = 三段连跑（每段独立全新浏览器——本沙箱 renderer 同会话连开多 App 页会被
//               环境静默回收，分 mode 每次全新浏览器每段都验到）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4996a@qq.com', PWD = 'Test4996Aa1';
const CID = 'e2e-v4996-char';
const CID2 = 'e2e-v4996-char2';
const MOCK_PORT = 48996;
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

// ---------------- 本地 Mock LLM（OpenAI 兼容 /chat/completions，延迟 1.2s 稳定时序） ----------------
/** Mock 全量段包：每批请求都回整包，normalizePeekPartial 按本次 sections 各取所需 */
const MOCK_PACK = {
  device: { model: 'iPhone 15 Pro', wallpaper: '一张安静的晚霞', battery: 68, carrier: '中国移动', storage: '256G 还剩 31G' },
  remark: '宝宝',
  wxChats: [
    { peer: '新同事李磊', relation: '同事', lines: [{ me: false, text: '下午的评审会改到三点半了，别迟到' }, { me: true, text: '收到，准时到' }] },
    { peer: '表妹婷婷', relation: '表妹', lines: [{ me: false, text: '哥你上次说的那家日料店叫啥来着' }, { me: true, text: '等放假带你去吃' }] },
  ],
  moments: [
    { text: '今天吃到了学校门口新开的糖水铺，杨枝甘露yyds', when: '1小时前', likes: ['表妹婷婷'], comments: [{ name: '新同事李磊', text: '求店名！' }] },
    { author: '深夜食堂老板', text: '冬天的第一锅关东煮安排上了，下班来吃', when: '3小时前', likes: ['阿萌', '打工人一号'], comments: [{ name: '奶茶不加糖', text: '看着就暖和' }] },
  ],
  album: [{ title: '公司楼下的猫', desc: '楼下花坛里趴着一只橘猫晒太阳，光线很暖' }],
  notes: [{ title: '纪念日倒计时', text: '还有12天，餐厅订周六晚上七点', when: '今天' }],
  events: [{ when: '明天 19:00', what: '和李磊吃火锅', tag: '生活' }],
  songs: [{ song: '晚风心里吹', artist: '彭佳慧' }],
  sms: [{ from: '10086', text: '您本月流量已用80%', when: '1小时前', lines: [{ me: false, text: '您本月流量已用80%，放心使用。' }] }],
  calls: [{ name: '表妹婷婷', kind: 'in', when: '昨天 20:11' }],
  weather: { city: '杭州', temp: 18, cond: '多云', high: 22, low: 12, apparent: 17, humidity: 62, wind: '东风 2 级', hours: [{ when: '现在', temp: 18, cond: '多云' }], days: [{ day: '今天', cond: '多云', high: 22, low: 12 }] },
  forum: [{ author: '奶茶不加糖', text: '杭州入冬失败的第五次尝试，风倒是把我吹清醒了', when: '2小时前', topic: '生活', liked: false, mine: false }],
  browser: {
    history: {
      sites: [
        { title: '蓝桥杯历年真题解析', domain: 'www.zhihu.com', when: '2小时前', kind: 'qa', text: '考前抱佛脚', content: '问题：蓝桥杯国赛怎么突击？高赞：刷近三年真题加背模板，别贪多。', comments: [{ name: 'acmer小王', text: '真题真的有用' }] },
        { title: '杭州周末露营地推荐', domain: 'www.xiaohongshu.com', when: '昨天', kind: 'search', text: '想带对象去', content: '推荐大清谷、湘湖、青山湖，记得提前预约车位。' },
        { title: '被室友的闹钟吵醒的第N天', domain: 'www.weibo.com', when: '3小时前', kind: 'post', text: '吐槽一下', content: '室友的闹钟七点准时响，人却睡得像块砖，我替他关了三年了。', comments: [{ name: '打工人一号', text: '同款室友' }] },
      ],
      videos: [
        { title: '小猫第一次见到雪', caption: '爪爪不敢落地', platform: 'bilibili', dur: '3:12', when: '昨天', nsfw: false, text: '小猫在雪地里试探性踩了踩，最后整只猫蹦了起来。', comments: [{ name: '猫奴本奴', text: '好想rua' }] },
      ],
    },
    favorites: {
      sites: [
        { title: '情侣礼物清单五百以内', domain: 'www.douban.com', when: '上周', kind: 'search', text: '偷偷收藏的', content: '手写信加拍立得加定制项链，心意最重要。' },
      ],
      videos: [
        { title: '求婚惊喜名场面合集', caption: '看哭了', platform: 'weibo', dur: '8:47', when: '3天前', nsfw: false, text: '各种惊喜求婚现场，最后一个是相恋十年的异地恋终于团圆。', comments: [] },
      ],
    },
  },
  meituan: [{ shop: '张记牛杂煲', items: ['牛杂萝卜煲 x1'], what: '牛杂萝卜煲 x1', when: '昨天', tag: '外卖', price: '45.5', withOwner: false, cart: false }],
  taobao: [{ title: '羊绒围巾 燕麦色', reason: '给宝宝买的生日礼物', when: '3天前', tag: '礼物', price: '199', count: 1, forOwner: true, cart: false }],
  wallet: { balance: 128.5, bills: [], bankCards: [{ bank: '招商银行', tail: '0495', balance: 8600 }], lcq: null, familyCards: [{ who: '凡凡', relation: '对象', dir: 'out', monthlyLimit: 2000, used: 156 }] },
  playlists: [{ name: '通勤路上的节奏', desc: '上班路上听', when: '上周' }],
  apps: {
    reading: [
      { title: '云边有个小卖部', text: '读到一半哭了两次，舍不得看完', when: '3天前', tag: '小说' },
      { title: '三体', text: '第二部比第一部还上头', when: '上周', tag: '科幻' },
      { title: '小王子', text: '第无数次重读，每次都有新感触', when: '上周', tag: '童话' },
      { title: '置身事内', text: '看懂了一点新闻背后的经济逻辑', when: '2周前', tag: '社科' },
    ],
  },
};

const completionBodies = [];
const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    try {
      const body = JSON.parse(buf || '{}');
      if (body.messages) completionBodies.push(body);
    } catch { /* 非 JSON 忽略 */ }
    await new Promise((r) => setTimeout(r, 1200));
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

const baseContact = (id, name) => ({
  id, kind: 'char', ownerId: null, name, nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004996',
  wechatId: 'v496peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
});

/** 对方发的长消息（换行气泡几何断言用——两行以上才验得出「向下延伸+尾巴在顶部」） */
const LONG_PEER_TEXT = '这周末去西湖那边玩了一圈拍了好多照片，回头挑几张发给你看看呀，风景真的绝了';

const PACK = {
  createdAt: Date.now(),
  device: { model: 'iPhone 15', wallpaper: '西湖边的晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
  remark: '宝宝',
  wxChats: [
    { peer: '室友大伟', relation: '大学室友', lines: [{ me: false, text: '开黑吗今晚' }, { me: true, text: '来来来' }] },
    { peer: '王小婷', relation: '大学同学', lines: [{ me: false, text: LONG_PEER_TEXT }, { me: true, text: '回！' }] },
  ],
  moments: [
    { text: '和宝宝视频了一个多小时，今天也是想他的一天', when: '2小时前', likes: ['王小婷'], comments: [{ name: '室友大伟', text: '这就是恋爱脑吗' }] },
    { author: '奶茶不加糖', text: '街角新出了冬季限定杯，可爱到舍不得喝', when: '4小时前', likes: ['阿萌', '打工人一号'], comments: [{ name: '奶茶控', text: '哪家店呀' }] },
    { author: '前端摸鱼侠', text: '这周第三次改需求，头发开始告急了', when: '昨天', likes: ['阿萌'], comments: [] },
  ],
  album: [], notes: [], events: [],
  songs: [{ song: '晚风心里吹', artist: '彭佳慧' }],
  sms: [], calls: [],
  weather: { city: '杭州', temp: 18, cond: '多云', high: 22, low: 12, apparent: 17, humidity: 62, wind: '东风 2 级', hours: [{ when: '现在', temp: 18, cond: '多云' }], days: [{ day: '今天', cond: '多云', high: 22, low: 12 }] },
  forum: [],
  browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } },
  playlists: [],
  wallet: { balance: 88.5, bills: [{ title: '一点点奶茶', amount: 15, when: '昨天', kind: 'out' }], bankCards: [], lcq: null, familyCards: [] },
  apps: {
    reading: [
      { title: '云边有个小卖部', text: '读到一半哭了两次', when: '3天前', tag: '小说' },
      { title: '三体', text: '第二部比第一部还上头', when: '上周', tag: '科幻' },
      { title: '小王子', text: '第无数次重读', when: '上周', tag: '童话' },
      { title: '置身事内', text: '看懂了一点经济逻辑', when: '2周前', tag: '社科' },
    ],
  },
};

async function seedAll(page, { cid = CID, pack = PACK, withPack = true, sentFor = null, realChats = true, voiceMsg = false } = {}) {
  return page.evaluate(async ([c, pk, id, wp, sf, rc, vm]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    if (wp) await put('kv', { key: `phone-peek-pack-v1:${id}`, value: pk });
    await put('kv', { key: `phone-peek-lock:${id}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
    if (sf) await put('kv', { key: `phone-peek-peerchat-v1:${id}:wxApp:${sf.name}`, value: sf.turns });
    /* 真实聊天记录（history 标签新：凡凡——昵称退役断言用；vm = 机主发的语音，转写文字断言用） */
    if (rc) {
      const now = Date.now();
      const msgs = [
        { role: 'user', kind: 'text', content: '宝宝今天想我了没', time: now - 3600e3 },
        { role: 'peer', kind: 'text', content: '想啦想啦，一直在等你的消息', time: now - 3500e3 },
      ];
      if (vm) msgs.push({ role: 'user', kind: 'voice', time: now - 3400e3, voice: { transcript: '晚上早点回来吃饭呀，我炖了汤等你', duration: 5 } });
      await put('kv', { key: `wx-chat-msgs:${id}`, value: msgs });
    }
  }, [baseContact(cid, cid === CID ? '阿萌' : '阿青'), pack, cid, withPack, sentFor, realChats, voiceMsg]);
}

/** 种伪 apiConfig（指向本地 Mock LLM）+ 真名 profile「凡凡」（昵称优先链的对照面） */
async function seedConfigAndProfile(page) {
  return page.evaluate(async ([port]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 2048 } });
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar: null } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [MOCK_PORT]);
}

async function readKv(page, key) {
  return page.evaluate(async (k) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return new Promise((res) => {
      const tx = dbp.transaction('kv', 'readonly');
      const rq = tx.objectStore('kv').get(k);
      rq.onsuccess = () => res(rq.result ? rq.result.value : null);
      rq.onerror = () => res(null);
    });
  }, key).catch(() => null);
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
    await db.contact.deleteMany({ where: { id: { in: [CID, CID2] } } });
    await db.authUser.deleteMany({ where: { email: EMAIL } });
    await db.$disconnect();
  } catch { }
}

/** 登录 + 种数据通用前奏（每 mode 独立浏览器） */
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

/** 打开查手机 → 进指定联系人手机 → 解锁 → 回工具组 */
async function enterPeek(page, contactName) {
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(1200);
  const peekWin = page.getByRole('dialog', { name: '查手机' });
  await peekWin.getByRole('button', { name: new RegExp(contactName) }).first().click();
  await page.waitForTimeout(1600);
  await swipeUp(page);
  await page.waitForTimeout(700);
  for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
  await page.waitForTimeout(1200);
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
    for (let i = 0; i < 12; i++) {
      if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) return;
      /* v4.9.100 完成弹窗（取消/去看看）盖整屏——路上碰见先收掉再走 */
      const popCancel = peekWin.locator('[data-testid="peek-done-popup-cancel"]');
      if ((await popCancel.count()) > 0) { await popCancel.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(400); continue; }
      let clicked = false;
      for (const nm of ['返回 TA 主屏幕', '返回主屏幕', '返回会话列表', '返回发现页', '返回微信', '返回']) {
        const b = peekWin.getByRole('button', { name: nm, exact: true }).first();
        if ((await b.count()) > 0) { await b.click({ timeout: 2000 }).catch(() => {}); clicked = true; await page.waitForTimeout(350); break; }
      }
      if (!clicked) {
        const prefBack = peekWin.locator('button[aria-label^="返回"], button[aria-label^="回到"]').first();
        if ((await prefBack.count()) > 0) { await prefBack.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(350); }
      }
    }
    if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) === 0) {
      const dbg = await peekWin.innerText().catch(() => '');
      console.log('  [backHome stuck] ' + dbg.replace(/\n/g, ' | ').slice(0, 220));
    }
  };
  return { peekWin, openTaApp, backHome };
}

/* v4.9.100 完成提示从绿胶囊升级成弹窗卡（取消/去看看）——读标签后点「取消」收掉再继续 */
const waitNotice = async (peekWin, page, re, secs = 22) => {
  let notice = '';
  for (let i = 0; i < secs; i++) {
    notice = await peekWin.locator('[data-testid="peek-done-popup-label"]').innerText().catch(() => '');
    if (notice) break;
    await page.waitForTimeout(1000);
  }
  if (notice) {
    await peekWin.locator('[data-testid="peek-done-popup"]').count();
    await peekWin.locator('[data-testid="peek-done-popup-cancel"]').click().catch(() => {});
    await page.waitForTimeout(400);
  }
  return notice;
};

// ---------------- mode: browser（根修 + 非阻塞后台生成 + 完成提示） ----------------
async function modeBrowser() {
  const { browser, page, pageErrors } = await bootCtx();
  const peekBodies = [];
  await page.route('**/api/phone-peek', async (route) => {
    try { peekBodies.push(JSON.parse(route.request().postData() || '{}')); } catch { }
    await route.continue();
  });
  await loginDone(page);
  await seedAll(page).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await page.waitForTimeout(800);

  const { peekWin, openTaApp, backHome } = await enterPeek(page, '阿萌');
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  // ---- 打开浏览器（旧缓存 browser 为空 → 挂载即自动换一批，正好当第一轮真实生成）----
  await openTaApp('浏览器');
  t('浏览器页：换一批图标按钮在', (await peekWin.locator('button[aria-label="换一批 TA 的浏览内容"]').count()) > 0);

  // ---- 生成进行中：非阻塞胶囊（不再整屏虚化拦截）----
  await page.waitForTimeout(500);
  const veilCount = await peekWin.locator('[data-testid="peek-refresh-veil"]').count();
  t('生成进行中：顶部胶囊出现', veilCount > 0);
  const veilCls = veilCount > 0 ? await peekWin.locator('[data-testid="peek-refresh-veil"]').getAttribute('class') : '';
  t('胶囊非拦截（pointer-events-none，不再整屏虚化）', /pointer-events-none/.test(veilCls || ''), veilCls || '');
  const veilLabel = await peekWin.locator('[data-testid="peek-refresh-veil-label"]').innerText().catch(() => '');
  t('转圈文案「TA的浏览器正在换一批」', /TA的浏览器正在换一批/.test(veilLabel), veilLabel);

  // ---- 生成期间可以返回去玩别的（非阻塞的实证）----
  await peekWin.getByRole('button', { name: '返回主屏幕', exact: true }).click();
  await page.waitForTimeout(600);
  t('生成期间点返回即回 TA 主屏（页面可自由操作）', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  // ---- 完成绿胶囊 ----
  const notice = await waitNotice(peekWin, page, /浏览器/);
  t('生成完成绿胶囊「TA的浏览器已换好一批」', /TA的浏览器已换好一批/.test(notice), notice);
  const genErr = await peekWin.locator('[data-testid="peek-gen-error"]').count();
  t('无失败吐司（不再「生成失败，请重试」）', genErr === 0);

  // ---- 根修数据面：pack 落库含 browser（此前四轮恒失败 → 恒无 browser）----
  const pack = await readKv(page, `phone-peek-pack-v1:${CID}`);
  const sites = pack?.browser?.history?.sites ?? [];
  t('pack 落库：browser.history.sites 3 条', sites.length === 3, `len=${sites.length}`);
  t('pack 落库：site 内容来自 Mock（蓝桥杯真题解析）', sites.some((s) => /蓝桥杯/.test(s.title || '')), JSON.stringify(sites[0] || {}).slice(0, 80));
  t('pack 落库：browser.favorites.sites 1 条', (pack?.browser?.favorites?.sites ?? []).length === 1);
  t('pack 落库：browser.history.videos 1 条', (pack?.browser?.history?.videos ?? []).length === 1);

  // ---- 昵称不进提示词：ownerName = 真名「凡凡」（profile 优先于平台昵称）----
  const post = peekBodies[0] || {};
  t('POST ownerName = 真名凡凡（昵称天使退役）', post.ownerName === '凡凡', JSON.stringify({ ownerName: post.ownerName }));
  t('POST 聊天标签用真名（凡凡：开头）', (post.history || []).some((h) => /^凡凡：/.test(h)), JSON.stringify((post.history || []).slice(0, 2)));

  // ---- 第二轮：显式点换一批（内容非空 → 不再自动，验显式点击路径 + 二连成功）----
  await openTaApp('浏览器');
  await peekWin.locator('button[aria-label="换一批 TA 的浏览内容"]').click();
  await page.waitForTimeout(700);
  t('显式点击：胶囊再出现', (await peekWin.locator('[data-testid="peek-refresh-veil"]').count()) > 0);
  const notice2 = await waitNotice(peekWin, page, /浏览器/);
  t('连续第二次换一批仍成功', /TA的浏览器已换好一批/.test(notice2), notice2);
  await backHome();

  if (pageErrors.length) console.log('  [pageerror]', pageErrors.slice(0, 3).join(' | ').slice(0, 200));
  await browser.close();
}

// ---------------- mode: wx（代发清空 + 性别头像 + 气泡几何 + 亲属卡 + 朋友圈） ----------------
async function modeWx() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  // 种：大伟代发消息（换一批前应显示、换一批后应消失）+ 机主语音（转写文字断言用）
  await seedAll(page, { sentFor: { name: '室友大伟', turns: [{ me: true, text: '今晚一起开黑上分', kind: 'text' }] }, voiceMsg: true }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await page.waitForTimeout(800);

  const { peekWin, openTaApp, backHome } = await enterPeek(page, '阿萌');
  await openTaApp('微信');

  // ---- v4.9.103 机主令「查手机微信APP点击语音，下面显示文字」：
  //      机主发过的语音（带转写）在「我们」会话里是真语音胶囊，点一下转写在气泡下方展开 ----
  const ownerChatRow = peekWin.locator('[data-testid="peek-wx-chat-owner"]').first();
  if ((await ownerChatRow.count()) > 0) {
    await ownerChatRow.click();
    await page.waitForTimeout(800);
    t('机主语音渲染成真语音胶囊', (await peekWin.locator('[data-testid="peek-chat-bubble-voice"]').count()) > 0);
    t('未点击时转写文字不显示', (await peekWin.locator('[data-testid="peek-wx-voice-text"]').count()) === 0);
    await peekWin.locator('[data-testid="peek-chat-bubble-voice"]').first().click();
    await page.waitForTimeout(500);
    const vt = await peekWin.locator('[data-testid="peek-wx-voice-text"]').first().innerText().catch(() => '');
    t('点击语音后转写在气泡下方展开（炖了汤等你）', vt.includes('炖了汤等你'), vt);
    await peekWin.locator('button[aria-label="返回会话列表"]').first().click();
    await page.waitForTimeout(500);
  }

  // ---- 头像性别分池：男名男头像 / 女名女头像 ----
  const avOf = async (rowText) => {
    const row = peekWin.locator('[data-testid^="peek-wx-chat-peer-"]').filter({ hasText: rowText }).first();
    if ((await row.count()) === 0) return '';
    const src = await row.locator('img').first().getAttribute('src').catch(() => '');
    return src || '';
  };
  t('室友大伟（男名）→ 男头像池 /peek-avatars/male/', /\/peek-avatars\/male\//.test(await avOf('室友大伟')));
  t('王小婷（女名）→ 女头像池 /peek-avatars/female/', /\/peek-avatars\/female\//.test(await avOf('王小婷')));

  // ---- 代发消息：换一批之前显示 ----
  await peekWin.locator('[data-testid^="peek-wx-chat-peer-"]').filter({ hasText: '室友大伟' }).first().click();
  await page.waitForTimeout(900);
  t('代发消息换一批前显示（今晚一起开黑上分）', (await peekWin.getByText('今晚一起开黑上分').count()) > 0);
  await peekWin.locator('button[aria-label="返回会话列表"]').click();
  await page.waitForTimeout(600);

  // ---- 气泡几何（默认主题）：进王小婷会话（长消息在内）——多行文字向下延伸 + 尾巴在顶部 ----
  await peekWin.locator('[data-testid^="peek-wx-chat-peer-"]').filter({ hasText: '王小婷' }).first().click();
  await page.waitForTimeout(900);
  const geo = await page.evaluate((long) => {
    /* 气泡体是 div.rounded-[5px]（尾巴 span 无文字，气泡 textContent 恰为正文） */
    const bubble = [...document.querySelectorAll('div')].find((x) => (x.textContent || '').trim() === long && /rounded-\[5px\]/.test(x.className || ''));
    if (!bubble) return null;
    const row = bubble.parentElement;
    if (!row) return null;
    if (!row || !bubble) return null;
    const tail = bubble.querySelector('[data-testid="peek-wx-tail"]');
    const av = row.firstElementChild;
    const b = bubble.getBoundingClientRect();
    const r2 = tail ? tail.getBoundingClientRect() : null;
    const a = av ? av.getBoundingClientRect() : null;
    return {
      rowCls: row.className,
      bubbleTop: b.top, bubbleBottom: b.bottom, bubbleH: b.height,
      tailTop: r2 ? r2.top : -1, tailBottom: r2 ? r2.bottom : -1,
      avTop: a ? a.top : -1,
    };
  }, LONG_PEER_TEXT).catch(() => null);
  t('几何探针取到多行气泡', !!geo, JSON.stringify(geo || {}).slice(0, 140));
  if (geo) {
    t('文字行顶对齐 items-start（多行向下延伸）', /items-start/.test(geo.rowCls) && !/items-end/.test(geo.rowCls), geo.rowCls);
    t('气泡顶 ≈ 头像顶（±6px）', Math.abs(geo.bubbleTop - geo.avTop) <= 6, `bt=${geo.bubbleTop.toFixed(1)} at=${geo.avTop.toFixed(1)}`);
    t('气泡为多行（高度>60px）', geo.bubbleH > 60, `h=${geo.bubbleH.toFixed(1)}`);
    t('小尾巴在气泡顶部（距气泡顶<30px）', geo.tailTop - geo.bubbleTop < 30 && geo.tailTop >= geo.bubbleTop - 2, `tt=${geo.tailTop.toFixed(1)} bt=${geo.bubbleTop.toFixed(1)}`);
    t('小尾巴远离气泡底部（>25px）', geo.bubbleBottom - geo.tailBottom > 25, `bb-tb=${(geo.bubbleBottom - geo.tailBottom).toFixed(1)}`);
  }
  await peekWin.locator('button[aria-label="返回会话列表"]').click();
  await page.waitForTimeout(600);

  // ---- 换一批 wxChats → 代发消息清空（屏内存 + kv）+ 新会话进池 ----
  await page.waitForTimeout(300);
  await peekWin.locator('button[aria-label="换一批内容"]').click();
  const notice = await waitNotice(peekWin, page, /微信/);
  t('换一批微信完成提示（TA的微信已换好一批）', /TA的微信已换好一批/.test(notice), notice);
  await page.waitForTimeout(800);
  t('旧会话（室友大伟）不再出现', (await peekWin.locator('[data-testid^="peek-wx-chat-peer-"]').filter({ hasText: '室友大伟' }).count()) === 0);
  t('新会话（新同事李磊）出现且男头像', /\/peek-avatars\/male\//.test(await avOf('新同事李磊')));
  t('新会话（表妹婷婷）出现且女头像', /\/peek-avatars\/female\//.test(await avOf('表妹婷婷')));
  const sentKv = await readKv(page, `phone-peek-peerchat-v1:${CID}:wxApp:室友大伟`);
  t('代发消息 kv 已清（重新生成后不再显示）', sentKv === null || sentKv === undefined, JSON.stringify(sentKv || '').slice(0, 40));

  // ---- 亲属卡：空段兜底，永不「未开通」（我 → 服务 → 钱包 → 亲属卡） ----
  await peekWin.locator('[data-testid="peek-wx-tab-me"]').click();
  await page.waitForTimeout(500);
  await peekWin.locator('[data-testid="peek-wx-services-entry"]').click();
  await page.waitForTimeout(600);
  await peekWin.locator('[data-testid="peek-wx-services-balance"]').locator('..').click();
  await page.waitForTimeout(900);
  const fcRow = peekWin.locator('button').filter({ hasText: '亲属卡' }).first();
  const fcRowTxt = await fcRow.innerText().catch(() => '');
  t('钱包行亲属卡显示张数（兜底不显示未开通）', /1张/.test(fcRowTxt) && !/未开通/.test(fcRowTxt), fcRowTxt.replace(/\n/g, ' '));
  await fcRow.click();
  await page.waitForTimeout(600);
  t('亲属卡管理页（intro 退役）', (await peekWin.locator('[data-testid="peek-fc-page"]').count()) > 0 && (await peekWin.locator('[data-testid="peek-fc-intro"]').count()) === 0);
  const fcPageTxt = await peekWin.locator('[data-testid="peek-fc-page"]').innerText().catch(() => '');
  t('兜底卡使用中（TA→凡凡 对象卡）', /使用中/.test(fcPageTxt) && /凡凡（对象）/.test(fcPageTxt), fcPageTxt.slice(0, 90));
  t('兜底卡有月额度', /月额度/.test(fcPageTxt));
  await backHome();

  // ---- 朋友圈：好友动态（作者名 + 点赞评论 + 分池头像） ----
  await openTaApp('微信');
  await peekWin.locator('[data-testid="peek-wx-tab-discover"]').click();
  await page.waitForTimeout(500);
  await peekWin.locator('[data-testid="peek-wx-moments-entry"]').click();
  await page.waitForTimeout(800);
  const momentsTxt = await peekWin.locator('[data-testid="peek-wx-moments-list"]').innerText().catch(() => '');
  t('朋友圈：好友动态作者显示（奶茶不加糖）', /奶茶不加糖/.test(momentsTxt));
  t('朋友圈：TA 自己的动态（阿萌）', /阿萌/.test(momentsTxt));
  t('朋友圈：点赞人名显示（打工人一号）', /打工人一号/.test(momentsTxt));
  t('朋友圈：评论显示（哪家店呀）', /哪家店呀/.test(momentsTxt));
  const frAv = await peekWin.locator('article img[src*="/peek-avatars/"]').count();
  t('朋友圈：好友动态头像来自分池', frAv > 0, `count=${frAv}`);

  if (pageErrors.length) console.log('  [pageerror]', pageErrors.slice(0, 3).join(' | ').slice(0, 200));
  await browser.close();
}

// ---------------- mode: ui（书架返回键删除 + boot 后台生成） ----------------
async function modeUi() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  await seedAll(page).catch(() => {});
  // char2 阿青：不种 pack（走 boot 首次生成）
  await seedAll(page, { cid: CID2, withPack: false }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await page.waitForTimeout(800);

  const { peekWin, openTaApp } = await enterPeek(page, '阿萌');

  // ---- 阅读 App 书架：右上角返回键删除 ----
  await openTaApp('阅读');
  const shelfHdr = peekWin.locator('h1').filter({ hasText: '书架' }).first().locator('..');
  t('书架：搜索与换一批按钮保留', (await shelfHdr.locator('button[aria-label="搜索书架"]').count()) === 1 && (await shelfHdr.locator('button[aria-label="换一批 TA 的书架"]').count()) === 1);
  t('书架：顶栏返回键已删除', (await shelfHdr.locator('button[aria-label="返回主屏幕"]').count()) === 0);
  await peekWin.getByRole('button', { name: '首页', exact: true }).click();
  await page.waitForTimeout(600);
  t('回主屏出路保留（首页 Tab 返回键在）', (await peekWin.locator('button[aria-label="返回 TA 的主屏"]').count()) > 0);
  await peekWin.locator('button[aria-label="返回 TA 的主屏"]').first().click();
  await page.waitForTimeout(600);
  t('返回 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  // ---- boot 后台生成：新联系人首次生成 → 先去逛逛 → 完成提示 ----
  /* v4.9.102 机主令「退出按钮删除，点击左上角的xx的手机退出」：主屏退出胶囊退役——改点左上角「TA 的手机」身份胶囊（peek-exit-pill） */
  await peekWin.locator('[data-testid="peek-exit-pill"]').click();
  await page.waitForTimeout(800);
  const peekWin2 = page.getByRole('dialog', { name: '查手机' });
  await peekWin2.getByRole('button', { name: /阿青/ }).first().click();
  await page.waitForTimeout(1200);
  t('boot 页出现「先去逛逛」按钮', (await peekWin2.locator('[data-testid="peek-boot-bg"]').count()) > 0);
  await peekWin2.locator('[data-testid="peek-boot-bg"]').click();
  await page.waitForTimeout(900);
  const inPhone = (await peekWin2.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0;
  const inLock = (await peekWin2.getByRole('dialog', { name: '锁屏', exact: true }).count()) > 0;
  t('点了先去逛逛即进 TA 手机（后台继续生成）', inPhone || inLock);
  // 过 TA 锁屏（阿青 0618）
  await swipeUp(page);
  await page.waitForTimeout(700);
  for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
  await page.waitForTimeout(1000);
  const bootNotice = await waitNotice(peekWin2, page, /手机内容生成好了/, 30);
  t('后台生成完成提示（阿青的手机内容生成好了）', /手机内容生成好了/.test(bootNotice), bootNotice);
  const pack2 = await readKv(page, `phone-peek-pack-v1:${CID2}`);
  t('阿青 pack 后台落库（device.model=iPhone 15 Pro）', pack2?.device?.model === 'iPhone 15 Pro', JSON.stringify(pack2?.device || {}).slice(0, 80));
  t('阿青 pack 后台落库（browser 同步到位）', (pack2?.browser?.history?.sites ?? []).length === 3);

  if (pageErrors.length) console.log('  [pageerror]', pageErrors.slice(0, 3).join(' | ').slice(0, 200));
  await browser.close();
}

async function main() {
  const MODE = (process.argv[2] || 'full').trim();
  await upsertUser();
  await new Promise((res) => mockServer.listen(MOCK_PORT, '127.0.0.1', res));
  try {
    if (MODE === 'browser' || MODE === 'full') { console.log('---- mode: browser ----'); await modeBrowser(); }
    if (MODE === 'wx' || MODE === 'full') { console.log('---- mode: wx ----'); await modeWx(); }
    if (MODE === 'ui' || MODE === 'full') { console.log('---- mode: ui ----'); await modeUi(); }
  } finally {
    mockServer.close();
    await cleanupDb();
  }
  console.log(`\n结果：${pass} PASS / ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}
main().catch(async (e) => { console.error('E2E 崩溃:', e); await cleanupDb(); process.exit(1); });
