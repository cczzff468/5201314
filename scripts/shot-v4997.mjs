// v4.9.97 目检截图：实时状态五板块 + Safari 起始页 + 视频播放 + 一起听布局
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-shot497-${Date.now().toString(36)}@qq.com`, PWD = 'Test4997Aa1';
const CID = `e2e-shot497-char`;
const MOCK_PORT = 48998;
const db = new PrismaClient();
const OUT = '/tmp/render';

const MOCK_STATUS = {
  events: [
    { slot: 'morning', what: '被闹钟叫醒赖了十分钟', place: '出租屋', detail: '七点二十的闹钟响到第三遍才爬起来，昨晚和宝宝聊太晚了。', mind: '再睡一分钟，就一分钟。', impact: '一上午都有点困', phone: '睁眼先摸手机看宝宝回消息没' },
    { slot: 'noon', what: '在公司楼下吃轻食沙拉', place: '公司楼下', detail: '和同事拼的单，加了鸡胸肉，边吃边刷小红书收藏周末约会灵感。', mind: '这家沙拉酱好吃，下次带宝宝来。', impact: '下午精神不错', phone: '吃饭的时候刷了二十分钟手机' },
    { slot: 'afternoon', what: '实验室跑数据改论文', place: '实验室工位', detail: '模型第三轮结果还是不理想，导师下午催进度，有点烦躁但还能扛。', mind: '赶紧跑完早点下班，晚上和宝宝视频。', impact: '有一点点压力', phone: '专心跑数据，一小时没碰手机' },
    { slot: 'evening', what: '和宝宝视频通话一小时', place: '出租屋', detail: '视频里给宝宝看了今天新买的裙子，被夸了眼光好，嘴角压不下来。', mind: '想他了，明天就想见面。', impact: '一天的疲惫都被治愈了', phone: '视频期间手机一直在手边' },
    { slot: 'night', what: '洗完澡敷面膜追剧', place: '出租屋', detail: '边敷面膜边看新出的韩剧，宝宝发来晚安消息，回完才舍得睡。', mind: '今天也是喜欢宝宝的一天。', impact: '心情很好，睡意也来了', phone: '睡前最后刷了十分钟手机' },
  ],
  dream: '梦见和宝宝在海边捡贝壳，浪打过来的时候他把我捞住了，醒来枕头上全是口水。',
  routine: '工作日七点半起、通勤二十分钟，晚上十一点半睡；周末爱睡到十点，下午常去湖边散步。',
  spots: [
    { name: '望京SOHO', kind: '公司', when: '工作日全天', note: '和同事中午拼单点外卖，楼下的咖啡店闭眼点' },
    { name: '湘湖露营草坪', kind: '约会地', when: '周末下午', note: '和宝宝第一次约会的地方，每次去都拍一张合影' },
    { name: '外婆家', kind: '餐厅', when: '每月一两次', note: '带宝宝来吃过一次，他念叨到现在' },
    { name: '南山图书馆', kind: '公园', when: '周末上午', note: '赶论文的时候去，安静且咖啡机好用' },
  ],
  activities: [
    { day: 0, when: '07:30', what: '闹钟三连后爬起来洗漱', place: '出租屋' },
    { day: 0, when: '09:05', what: '到工位，先给宝宝发了早安', place: '望京SOHO' },
    { day: 0, when: '12:20', what: '和同事拼单吃轻食沙拉', place: '公司楼下轻食店' },
    { day: 0, when: '14:00', what: '实验室跑数据，结果不理想有点烦', place: '实验室工位' },
    { day: 0, when: '19:40', what: '和宝宝视频通话一小时', place: '出租屋' },
    { day: 1, when: '08:12', what: '地铁上刷小红书收藏约会攻略', place: '通勤地铁上' },
    { day: 1, when: '13:30', what: '给宝宝挑生日礼物，收藏了三条项链', place: '实验室工位' },
    { day: 1, when: '18:50', what: '加班到七点，回家路上听了首想他的歌', place: '通勤地铁上' },
    { day: 1, when: '21:15', what: '和宝宝连麦打游戏赢了三把', place: '出租屋' },
    { day: 1, when: '23:40', what: '睡前给宝宝发晚安，秒回', place: '出租屋' },
    { day: 2, when: '10:30', what: '周末睡到自然醒，起来收拾屋子', place: '出租屋' },
    { day: 2, when: '14:20', what: '去湘湖散步，又拍了张合影', place: '湘湖露营草坪' },
    { day: 2, when: '20:10', what: '和宝宝视频选电影', place: '出租屋' },
    { day: 2, when: '23:55', what: '敷着面膜睡着了', place: '出租屋' },
  ],
  meals: ['便利店三明治加豆浆', '轻食沙拉（加了鸡胸肉）', '和同事拼的麻辣烫，微微辣'],
};
const MOCK_BROWSER = {
  browser: {
    history: {
      sites: [
        { title: '情侣礼物五百以内清单', domain: 'www.douban.com', when: '1小时前', kind: 'qa', text: '偷偷收藏的', content: '问：五百以内送女朋友什么最有心意？高赞答主：手写信加拍立得再加一条定制项链，手写字比什么都有分量，项链刻上你们认识的日子。', comments: [{ name: '橘子汽水', text: '手写信真的绝，我男朋友写的我到现在还留着' }, { name: '打工魂', text: '定制项链要提前两周下单，别学我踩坑' }] },
        { title: '周末杭州遛娃遛对象攻略', domain: 'www.xiaohongshu.com', when: '3小时前', kind: 'search', text: '想带宝宝去', content: '湘湖草坪野餐、青山湖骑行、大清谷烧烤，三选一都不踩雷，记得提前两天预约车位，周未下午人最多。' },
        { title: '被实验室的猫治愈的一天', domain: 'www.weibo.com', when: '昨天', kind: 'post', text: '发个帖', content: '跑数据的间隙实验室来了只橘猫，蹭了我一裤腿毛，心情瞬间多云转晴。网友说猫是懂打工人的，我信了。', comments: [{ name: '猫奴本奴', text: '橘猫：这工位我承包了' }, { name: '摸鱼达人', text: '这是老天爷提醒你该摸会鱼了' }] },
      ],
      videos: [{ title: '小猫第一次见到雪', caption: '爪爪不敢落地', platform: 'bilibili', dur: '1:20', when: '2小时前', nsfw: false, text: '开头小猫被放到雪地里，试探性踩了踩爪子又缩回去。中间主人拿逗猫棒引它，小猫终于整只蹦进雪堆打了个滚。结尾它抱着主人的靴子瑟瑟发抖，可爱到犯规。', comments: [{ name: '猫奴本奴', text: '最后抱靴子那里我循环了八遍' }, { name: '打工人一号', text: '隔着屏幕都想rua一把' }] }],
    },
    favorites: { sites: [], videos: [] },
  },
};
const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 500));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'c', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ status: MOCK_STATUS, ...MOCK_BROWSER }) }, finish_reason: 'stop' }] }));
  });
});

const up = async () => {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const e = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (e) return db.authUser.update({ where: { id: e.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
};

async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}

await up();
const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
const page = await browser.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
let ok = false;
for (let i = 0; i < 6 && !ok; i++) {
  ok = await page.evaluate(async ([a, p]) => (await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: a, password: p }) })).ok, [EMAIL, PWD]).catch(() => false);
  if (!ok) await page.waitForTimeout(2500);
}
console.log('LOGIN', ok);
await page.waitForTimeout(2000);
for (let i = 0; i < 10; i++) {
  const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
  if ((await lock.count()) === 0) break;
  await swipeUp(page);
  await page.waitForTimeout(900);
}
// seed
await page.evaluate(async ([c, cid, pk]) => {
  const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  await put('contacts', c);
  await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: pk });
  await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
  const tx = dbp.transaction('settings', 'readwrite');
  tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: '', avatar: null } });
  await new Promise((res) => { tx.oncomplete = () => res(); tx.onerror = () => res(); });
}, [{
  id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友', background: '杭州读研', occupation: '研究生', region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '138',
  wechatId: 's', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
}, CID, { createdAt: Date.now(), device: { model: 'iPhone 15', wallpaper: '晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' }, remark: '宝宝', status: MOCK_STATUS, songs: [{ song: '晚风心里吹', artist: '彭佳慧' }], ...MOCK_BROWSER }]);
// reload
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(3000);
for (let i = 0; i < 10; i++) {
  const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
  if ((await lock.count()) === 0) break;
  await swipeUp(page);
  await page.waitForTimeout(900);
}
// 进查手机
await page.getByRole('button', { name: '搜索应用', exact: true }).click();
await page.getByPlaceholder('搜索应用').fill('查手机');
await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
await page.waitForTimeout(2000);
const peekWin = page.getByRole('dialog', { name: '查手机' });
await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
await page.waitForTimeout(2500);
await peekWin.locator('text=向上轻扫以解锁').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
for (let round = 0; round < 4; round++) {
  if ((await page.getByRole('dialog', { name: /阿萌 的手机锁屏/ }).count()) === 0) break;
  await swipeUp(page);
  await page.waitForTimeout(1300);
  const pad = page.getByRole('dialog', { name: /阿萌 的手机锁屏/ }).locator('[aria-label="密码键盘"]');
  if ((await pad.count()) > 0) for (const d of ['0', '6', '1', '8']) { await pad.getByRole('button', { name: d, exact: true }).click().catch(() => {}); await page.waitForTimeout(120); }
  await page.waitForTimeout(1800);
}
console.log('UNLOCKED', (await page.getByRole('dialog', { name: /阿萌 的手机锁屏/ }).count()) === 0);
const openTaApp = async (n) => {
  await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
  await page.waitForTimeout(350);
  const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
  await spot.locator('input').fill(n);
  await page.waitForTimeout(300);
  await spot.getByRole('button', { name: `打开${n}` }).click();
  await page.waitForTimeout(1100);
};
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log('SHOT', name); };

// ---- 实时状态五板块 ----
await openTaApp('实时状态');
await page.waitForTimeout(900);
await shot('status-home');
for (const [tab, name] of [['track', 'status-track'], ['health', 'status-health'], ['event', 'status-event'], ['device', 'status-device'], ['activity', 'status-activity']]) {
  await peekWin.locator(`[data-testid="peek-status-entry-${tab}"]`).click();
  await page.waitForTimeout(700);
  if (tab === 'device') {
    /* 设备页滚到底再截（桌宠让位验证）：在 App 容器内滚 */
    const main = peekWin.locator('[data-testid="peek-status-device"]').locator('xpath=ancestor::main[1]');
    await main.evaluate((el) => { el.scrollTop = el.scrollHeight; }).catch(() => {});
    await page.waitForTimeout(450);
  }
  await shot(name);
  if (tab === 'device') {
    const main = peekWin.locator('[data-testid="peek-status-device"]').locator('xpath=ancestor::main[1]');
    await main.evaluate((el) => { el.scrollTop = 0; }).catch(() => {});
  }
  await peekWin.getByRole('button', { name: '返回实时状态', exact: true }).click();
  await page.waitForTimeout(450);
}
// ---- 浏览器 Safari 起始页 + 视频播放 ----
/* 实时状态主页的返回钮叫「返回主屏」（不带 TA）——逐级退：子页→状态主页→TA 主屏 */
for (const nm of ['返回实时状态', '返回主屏', '返回 TA 主屏幕']) {
  const b = peekWin.getByRole('button', { name: nm, exact: true }).first();
  if ((await b.count()) > 0) { await b.click().catch(() => {}); await page.waitForTimeout(450); }
}
for (let i = 0; i < 6; i++) { if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) break; await page.waitForTimeout(400); }
await openTaApp('浏览器');
await page.waitForTimeout(900);
await shot('browser-home');
await peekWin.getByRole('button', { name: '历史记录' }).first().click();
await page.waitForTimeout(500);
await peekWin.getByRole('tab', { name: '视频' }).click();
await page.waitForTimeout(400);
await peekWin.getByRole('button', { name: /用文字看 小猫第一次见到雪/ }).click();
await page.waitForTimeout(700);
await peekWin.locator('[data-testid="peek-br-video-play"]').click();
await page.waitForTimeout(1600);
await shot('browser-video');
// ---- 一起听（头像上唱片下）----
await peekWin.getByRole('button', { name: '返回历史记录', exact: true }).click().catch(() => {});
for (const nm of ['返回主屏幕', '返回 TA 主屏幕', '返回主屏']) {
  const b = peekWin.getByRole('button', { name: nm, exact: true }).first();
  if ((await b.count()) > 0) { await b.click().catch(() => {}); await page.waitForTimeout(450); }
}
for (let i = 0; i < 6; i++) { if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) break; await page.waitForTimeout(400); }
await page.evaluate((cid) => {
  window.__music.setState({ together: { contactId: cid, name: '阿萌', avatar: '', distanceKm: 3, since: Date.now() - 600000, segStart: Date.now() - 60000 }, current: { id: 9, ncmId: 9, name: '晚风心里吹', artist: '彭佳慧', picUrl: '', duration: 213000 }, playing: true, position: 42, duration: 213, togetherMsgs: [{ id: 'm1', role: 'peer', text: '这首真好听', time: Date.now() - 50000 }] });
}, CID).catch(() => {});
await openTaApp('音乐');
await page.waitForTimeout(800);
await peekWin.locator('[data-testid="peek-music-song"], button:has-text("晚风心里吹")').first().click().catch(() => {});
await page.waitForTimeout(1400);
await shot('music-together');
await browser.close();
await db.contact.deleteMany({ where: { id: CID } }).catch(() => {});
await db.authUser.deleteMany({ where: { email: EMAIL } }).catch(() => {});
await db.$disconnect().catch(() => {});
mockServer.close();
console.log('SHOTS DONE');
process.exit(0);
