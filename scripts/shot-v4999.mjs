// v4.9.99 目检截图（两阶段）：浅色 6 图 + 深色 2 图（colorScheme 模拟系统深色）
// 用法：node scripts/shot-v4999.mjs   （输出 /tmp/render/*.png）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'http://localhost:3000';
const EMAIL = `shot-v4999-${Date.now().toString(36)}@qq.com`, PWD = 'Test4999Aa1';
const CID = 'shot-v4999-char';
const MOCK_PORT = 48998;
const db = new PrismaClient();
const OUT = '/tmp/render';
fs.mkdirSync(OUT, { recursive: true });

const MOCK_STATUS = {
  events: [
    { slot: 'morning', what: '被闹钟叫醒赖了十分钟', place: '出租屋', detail: '七点二十的闹钟响到第三遍才爬起来，昨晚和宝宝聊太晚了。', mind: '再睡一分钟，就一分钟。', impact: '一上午都有点困', phone: '睁眼先摸手机看宝宝回消息没' },
    { slot: 'noon', what: '在公司楼下吃轻食沙拉', place: '公司楼下', detail: '和同事拼的单，加了鸡胸肉，边吃边刷小红书收藏周末约会灵感。', mind: '这家沙拉酱好吃，下次带宝宝来。', impact: '下午精神不错', phone: '吃饭的时候刷了二十分钟手机' },
    { slot: 'afternoon', what: '实验室跑数据改论文', place: '实验室工位', detail: '模型第三轮结果还是不理想，导师下午催进度，有点烦躁但还能扛。', mind: '赶紧跑完早点下班，晚上和宝宝视频。', impact: '有一点点压力', phone: '专心跑数据，一小时没碰手机' },
    { slot: 'evening', what: '和宝宝视频通话一小时', place: '出租屋', detail: '视频里给宝宝看了今天新买的裙子，被夸了眼光好。', mind: '想他了，明天就想见面。', impact: '一整天的疲惫都被治愈了', phone: '视频期间手机一直在手边' },
    { slot: 'night', what: '洗完澡敷面膜追剧', place: '出租屋', detail: '边敷面膜边看新出的韩剧，宝宝发来晚安消息。', mind: '今天也是喜欢宝宝的一天。', impact: '心情很好', phone: '睡前最后刷了十分钟手机' },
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
    { day: 0, when: '14:00', what: '实验室跑数据，有点烦', place: '实验室工位' },
    { day: 1, when: '08:12', what: '地铁上刷小红书收藏约会攻略', place: '通勤地铁上' },
    { day: 2, when: '14:20', what: '去湘湖散步，又拍了张合影', place: '湘湖露营草坪' },
  ],
  meals: ['便利店三明治加豆浆', '轻食沙拉（加了鸡胸肉）', '麻辣烫微微辣', '热牛奶'],
};

const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', () => {
    setTimeout(() => {
      const payload = { id: 'cmpl', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G' }, remark: '宝宝', status: MOCK_STATUS, songs: [{ song: '晚风心里吹', artist: '彭佳慧' }] }) }, finish_reason: 'stop' }] };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    }, 600);
  });
});

const baseContact = () => ({
  id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004998',
  wechatId: 'v498peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
});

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
    if ((await lock.count()) === 0) { await page.waitForTimeout(1300); if ((await lock.count()) === 0) return; }
    await swipeUp(page);
    await page.waitForTimeout(900);
  }
}
const shot = async (page, name) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('SHOT', name);
};

async function bootPhase(colorScheme) {
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, colorScheme });
  const page = await ctx.newPage();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 5; i++) {
    const ok = await page.evaluate(async ([a, p]) => {
      const r = await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: a, password: p }) });
      return r.ok;
    }, [EMAIL, PWD]).catch(() => false);
    if (ok) break;
    await page.waitForTimeout(2000);
  }
  await page.evaluate(async ([c, cid, port, darkFlag]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: { createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' }, remark: '宝宝', status: undefined, songs: [{ song: '晚风心里吹', artist: '彭佳慧' }], browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } } } });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 2048 } });
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户', avatar: null } });
    if (darkFlag) tx.objectStore('settings').put({ key: 'theme', value: 'dark' });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [baseContact(), CID, MOCK_PORT, colorScheme === 'dark']).catch(() => {});
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2800);
  await dismissOwnerLock(page);
  await page.evaluate((cid) => {
    window.__music.setState({
      together: { contactId: cid, name: '阿萌', avatar: '', distanceKm: 3, since: Date.now() - 240 * 60_000, segStart: Date.now() - 60_000 },
      current: { id: 999, ncmId: 999, name: '我不难过', artist: '蔡健雅', picUrl: '', duration: 213000 },
      playing: false, position: 1, duration: 213,
      togetherMsgs: [{ id: 'm1', role: 'me', text: '这首真好听', time: Date.now() - 50_000 }],
    });
  }, CID).catch(() => {});
  const peekWin = page.getByRole('dialog', { name: '查手机' });
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.getByRole('button', { name: '搜索应用', exact: true }).click();
    await page.getByPlaceholder('搜索应用').fill('查手机');
    await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
    await page.waitForTimeout(2600);
    const contactBtn = peekWin.getByRole('button', { name: /阿萌/ }).first();
    if ((await contactBtn.count()) > 0) { await contactBtn.click({ timeout: 8000, force: true }).catch(() => {}); break; }
    console.log('retry contact click, attempt', attempt + 1);
  }
  await page.waitForTimeout(2600);
  await peekWin.locator('text=向上轻扫以解锁').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  const taLockDlg = () => page.getByRole('dialog', { name: /阿萌 的手机锁屏/ });
  for (let round = 0; round < 4; round++) {
    if ((await taLockDlg().count()) === 0) break;
    await swipeUp(page);
    await page.waitForTimeout(1400);
    const pad = taLockDlg().locator('[aria-label="密码键盘"]');
    if ((await pad.count()) > 0) {
      for (const d of ['0', '6', '1', '8']) await pad.getByRole('button', { name: d, exact: true }).first().click().catch(() => {});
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
    await page.waitForTimeout(1200);
  };
  return { browser, page, peekWin, openTaApp };
}

/** 健康子页 → 健康 → 主屏（连续点左上返回） */
async function backToTaHome(page, peekWin) {
  for (let i = 0; i < 8; i++) {
    if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) return;
    const b = peekWin.locator('button[aria-label="返回 TA 主屏幕"], button[aria-label="返回主屏"], button[aria-label="返回健康"], button[aria-label="返回"]').first();
    if ((await b.count()) > 0) { await b.click().catch(() => {}); await page.waitForTimeout(380); }
    else break;
  }
}

mockServer.listen(MOCK_PORT, '127.0.0.1', async () => {
  try {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(PWD, salt, 64).toString('hex');
    const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
    if (existing) await db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
    else await db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });

    /* ===== 阶段一：浅色 ===== */
    if (!process.env.SKIP_LIGHT) {
      const { browser, page, peekWin, openTaApp } = await bootPhase('light');
      await openTaApp('健康');
      await page.waitForTimeout(3500);
      await shot(page, '01-health-home');
      await peekWin.locator('[data-testid="peek-status-entry-track"]').click();
      await page.waitForTimeout(700);
      await shot(page, '02-track');
      await peekWin.locator('[data-testid="peek-status-track-spot"]').first().click();
      await page.waitForTimeout(700);
      await shot(page, '03-spot-detail');
      for (let i = 0; i < 2; i++) { await peekWin.locator('button[aria-label="返回健康"]').first().click().catch(() => {}); await page.waitForTimeout(420); }
      await peekWin.locator('[data-testid="peek-status-entry-health"]').click();
      await page.waitForTimeout(700);
      await shot(page, '04-health-vitals');
      await peekWin.locator('button[aria-label="返回健康"]').first().click();
      await page.waitForTimeout(400);
      await peekWin.locator('[data-testid="peek-status-entry-event"]').click();
      await page.waitForTimeout(700);
      await shot(page, '05-event-fallback');
      await backToTaHome(page, peekWin);
      await openTaApp('设置');
      await peekWin.locator('button', { hasText: '屏幕使用时间' }).first().click();
      await page.waitForTimeout(800);
      await shot(page, '07-screentime-day');
      await peekWin.locator('button[aria-label="返回"]').first().click().catch(() => {});
      await page.waitForTimeout(500);
      await backToTaHome(page, peekWin);
      await openTaApp('音乐');
      await page.waitForTimeout(800);
      const songBtn = peekWin.locator('[data-testid="peek-music-song"], button:has-text("晚风心里吹")').first();
      await songBtn.click().catch(() => {});
      await page.waitForTimeout(1000);
      await shot(page, '06-music-together-controls');
      await browser.close();
    }
    /* ===== 阶段二：深色（colorScheme=dark 模拟系统深色） ===== */
    {
      const { browser, page, peekWin, openTaApp } = await bootPhase('dark');
      await openTaApp('健康');
      await page.waitForTimeout(3500);
      await shot(page, '08-health-home-dark');
      await backToTaHome(page, peekWin);
      await openTaApp('设置');
      await peekWin.locator('button', { hasText: '屏幕使用时间' }).first().click();
      await page.waitForTimeout(800);
      await shot(page, '09-screentime-day-dark');
      await browser.close();
    }
  } catch (e) {
    console.error('CRASH', e);
  } finally {
    mockServer.close();
    try { await db.contact.deleteMany({ where: { id: CID } }); await db.authUser.deleteMany({ where: { email: EMAIL } }); await db.$disconnect(); } catch { }
    process.exit(0);
  }
});
