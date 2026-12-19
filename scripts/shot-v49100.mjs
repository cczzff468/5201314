// v4.9.100 目检截图：健康主页灰白 / 一起听间距 / 真实语音气泡 / 图片白灰占位 /
// 视频详情（播放中字幕悬浮）/ 联系人大标题 / 最近通话真实镜像 / 备忘录机主写 / 完成弹窗
// 用法：node scripts/shot-v49100.mjs [部分名]   （默认全跑）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `shot-v49100-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Aa1';
const CID = 'shot-v49100-char';
const MOCK_PORT = 49200;
const OUT = '/tmp/shot-v49100';
const db = new PrismaClient();

const AVATAR_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const MOCK_BROWSER = {
  history: { sites: [], videos: [{ title: '南方女孩的雨天 vlog', caption: '下雨天的杭州也太好拍了', platform: 'bilibili', dur: '03:12', when: '2小时前', nsfw: false, text: '雨刚落下来的时候，女孩撑着一把透明伞站在西湖边的石板路上。她穿米白色风衣，镜头怼在脸前笑了一下。伞面上的雨珠越积越多，远处的雷峰塔被雨雾糊成一片灰蓝。她伸手去接屋檐滴下的水，接了一捧又张开手指让水漏掉。路过的大爷牵着柯基慢跑过去，她转身跟拍了一路。最后她坐在湖边长椅上，把伞收起来淋了一会儿小雨，头发贴在脸颊上还在笑。' }] },
  favorites: { sites: [], videos: [] },
};

const SEED_PACK = {
  createdAt: Date.now(),
  device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
  remark: '宝宝',
  status: {
    events: [
      { slot: 'morning', what: '被闹钟叫醒赖了十分钟', place: '出租屋', detail: '七点二十的闹钟响到第三遍才爬起来。', mind: '再睡一分钟。', impact: '一上午有点困', phone: '睁眼先看手机' },
      { slot: 'noon', what: '在公司楼下吃轻食沙拉', place: '公司楼下', detail: '和同事拼的单，边吃边刷小红书。', mind: '下次带宝宝来。', impact: '下午精神不错', phone: '刷了二十分钟手机' },
      { slot: 'afternoon', what: '实验室跑数据改论文', place: '实验室工位', detail: '模型结果不理想，有点烦躁但能扛。', mind: '赶紧跑完早点下班。', impact: '有一点点压力', phone: '一小时没碰手机' },
      { slot: 'evening', what: '和宝宝视频通话一小时', place: '出租屋', detail: '给宝宝看了新买的裙子，被夸了眼光好。', mind: '想他了。', impact: '疲惫都被治愈了', phone: '手机一直在手边' },
      { slot: 'night', what: '洗完澡敷面膜追剧', place: '出租屋', detail: '宝宝发来晚安消息，回完才舍得睡。', mind: '今天也是喜欢宝宝的一天。', impact: '睡意来了', phone: '睡前刷了十分钟' },
    ],
    dream: '梦见和宝宝在海边捡贝壳，浪打过来的时候他把我捞住了。',
    routine: '工作日七点半起，晚上十一点半睡；周末爱睡到十点。',
    spots: [
      { name: '望京SOHO', kind: '公司', when: '工作日全天', note: '楼下咖啡店闭眼点' },
      { name: '湘湖露营草坪', kind: '约会地', when: '周末下午', note: '和宝宝第一次约会的地方' },
      { name: '外婆家', kind: '餐厅', when: '每月一两次', note: '带宝宝来吃过一次' },
      { name: '南山图书馆', kind: '公园', when: '周末上午', note: '赶论文的时候去' },
    ],
    activities: [
      { day: 0, when: '07:30', what: '闹钟三连后爬起来洗漱', place: '出租屋' },
      { day: 0, when: '12:20', what: '和同事拼单吃轻食沙拉', place: '公司楼下' },
      { day: 0, when: '19:40', what: '和宝宝视频通话一小时', place: '出租屋' },
      { day: 1, when: '08:12', what: '地铁上刷小红书收藏约会攻略', place: '通勤地铁上' },
      { day: 2, when: '14:20', what: '去湘湖散步，又拍了张合影', place: '湘湖露营草坪' },
    ],
    meals: ['便利店三明治加豆浆', '轻食沙拉加了鸡胸肉', '睡前热了杯牛奶'],
  },
  wxChats: [
    { peer: '雨宝', relation: '大学室友', lines: [
      { me: false, text: '你上次说的那个奶茶（三分糖去冰）' },
      { me: true, text: '下午拍的那张照片（桌上刚到的芋圆奶茶冒着冷气）', kind: 'image' },
    ] },
  ],
  calls: [
    { name: '妈妈', kind: 'miss', when: '昨天 20:11', note: '萌萌啊，妈给你煲了汤放冰箱了，记得热一下再喝，别老点外卖。' },
    { name: '导师周老师', kind: 'in', when: '昨天 16:40' },
  ],
  notes: [{ title: '给宝宝的生日惊喜', text: '偷偷订了12月的展览票', when: '3天前' }],
  songs: [{ song: '晚风心里吹', artist: '彭佳慧' }],
  browser: MOCK_BROWSER,
};

const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 900));
    /* 段落名藏在 system prompt 文本里（如 "notes": [ { "title": "备忘录标题"）——按关键词识别 */
    const raw = buf;
    const pack = { createdAt: Date.now() };
    if (/备忘录标题/.test(raw)) pack.notes = [{ title: '周末爬山计划', text: '查好路线了，周六早上七点出发', when: '刚刚' }, { title: '还款日提醒', text: '信用卡 12 号到期', when: '2天前' }];
    if (/五个时段各写1条|五个时段/.test(raw)) pack.status = SEED_PACK.status;
    const payload = { id: 'cmpl-shot', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(pack) }, finish_reason: 'stop' }] };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  });
});

const baseContact = (name) => ({
  id: CID, kind: 'char', ownerId: null, name, nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '1380049120',
  wechatId: 'v491shot', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
});

async function seed(page) {
  return page.evaluate(async ([c, cid, pk, avatar]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: pk });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
    await put('kv', { key: `wx-chat-msgs:${cid}`, value: [
      { role: 'user', content: '宝宝晚安', time: Date.now() - 7200_000 },
      { role: 'assistant', kind: 'voice', time: Date.now() - 7100_000, voice: { transcript: '晚安，做个好梦，明天给你带早饭', duration: 5, url: '' } },
    ] });
    await put('call-logs', { id: 'shot-real-1', number: '1380049120', contactId: cid, displayName: '凡凡', peerKind: 'char', avatar: null, direction: 'out', duration: 58, endReason: 'hangup', media: 'voice', createdAt: Date.now() - 26 * 3600_000 });
    await put('call-logs', { id: 'shot-real-2', number: '1380049120', contactId: cid, displayName: '凡凡', peerKind: 'char', avatar: null, direction: 'missed', duration: 0, endReason: 'no-answer', media: 'voice', createdAt: Date.now() - 9 * 3600_000 });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${49200}/v1`, apiKey: 'e2e', model: 'shot-mock', temperature: 0.7, maxTokens: 2048 } });
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [baseContact('阿萌'), CID, SEED_PACK, AVATAR_PNG]);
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
    if ((await lock.count()) === 0) { await page.waitForTimeout(1300); if ((await lock.count()) === 0) return; }
    await swipeUp(page);
    await page.waitForTimeout(900);
  }
}

async function main() {
  await new Promise((r) => mockServer.listen(MOCK_PORT, '127.0.0.1', r));
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  await db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } }).catch(() => {});
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 5; i++) {
    const ok = await page.evaluate(async ([account, password]) => {
      const res = await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account, password }) });
      return res.ok;
    }, [EMAIL, PWD]).catch(() => false);
    if (ok) break;
    await page.waitForTimeout(2000);
  }
  await seed(page).catch(() => {});
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);

  // 进查手机 + 解锁 TA
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(2000);
  const peekWin = page.getByRole('dialog', { name: '查手机' });
  const pickTxt = await peekWin.innerText().catch(() => '');
  console.log('[pick]', pickTxt.replace(/\n/g, ' | ').slice(0, 160));
  if (!/阿萌/.test(pickTxt)) {
    await page.waitForTimeout(2500);
    console.log('[pick-retry]', (await peekWin.innerText().catch(() => '')).replace(/\n/g, ' | ').slice(0, 160));
  }
  await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
  await page.waitForTimeout(2200);
  const taLockDlg = () => page.getByRole('dialog', { name: /阿萌 的手机锁屏/ });
  for (let round = 0; round < 4; round++) {
    if ((await taLockDlg().count()) === 0) break;
    await swipeUp(page);
    await page.waitForTimeout(1400);
    const pad = taLockDlg().locator('[aria-label="密码键盘"]');
    if ((await pad.count()) > 0) {
      for (const d of ['0', '6', '1', '8']) { await pad.getByRole('button', { name: d, exact: true }).first().click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(120); }
      await page.waitForTimeout(2200);
    } else { for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k); await page.waitForTimeout(2000); }
  }
  const openTaApp = async (appName) => {
    await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
    await page.waitForTimeout(350);
    const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
    await spot.locator('input').fill(appName);
    await page.waitForTimeout(300);
    await spot.getByRole('button', { name: `打开${appName}` }).click();
    await page.waitForTimeout(1100);
  };
  const backHome = async () => {
    for (let i = 0; i < 12; i++) {
      if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) return;
      const popCancel = peekWin.locator('[data-testid="peek-done-popup-cancel"]');
      if ((await popCancel.count()) > 0) { await popCancel.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(400); continue; }
      let clicked = false;
      for (const nm of ['返回 TA 主屏幕', '返回主屏幕', '收起', '收起一起听', '回浏览器首页', '返回历史记录', '返回浏览器首页', '返回会话列表', '返回发现页', '返回微信', '返回']) {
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
      console.log('  [backHome stuck] ' + dbg.replace(/\n/g, ' | ').slice(0, 200));
    }
  };
  const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 62 }); console.log('shot:', name); };

  // 1 健康主页（灰白）
  await openTaApp('健康');
  await page.waitForTimeout(1600);
  await shot('01-health-home-gray');
  await backHome();

  // 2 一起听（间距 + 双 tab + 播控）
  await openTaApp('音乐');
  await page.evaluate((cid) => {
    const useMusic = window.__music;
    useMusic.setState({
      together: { contactId: cid, name: '阿萌', avatar: '', distanceKm: 3, since: Date.now() - 12 * 60_000, segStart: Date.now() - 60_000 },
      current: { id: 999, ncmId: 999, name: '晚风心里吹', artist: '彭佳慧', picUrl: '', duration: 213000 },
      playing: true, position: 42, duration: 213,
      togetherMsgs: [{ id: 'm1', role: 'peer', text: '这首真好听', time: Date.now() - 50_000 }],
    });
  }, CID);
  await page.waitForTimeout(1200);
  await peekWin.getByText(/晚风心里吹/).first().click().catch(() => {});
  await page.waitForTimeout(1200);
  await shot('02-together-spacing');
  // 2b 歌词视图（点唱片）
  await peekWin.locator('[data-testid="peek-music-tg-disc"]').click().catch(() => {});
  await page.waitForTimeout(1500);
  await shot('03-together-lyric');
  await page.evaluate(() => { window.__music.setState({ together: null }); }).catch(() => {});
  await backHome();

  // 3 我们会话（真实语音气泡 + 图片白灰占位）
  await openTaApp('微信');
  await page.waitForTimeout(900);
  await peekWin.locator('[data-testid="peek-wx-chat-owner"]').click();
  await page.waitForTimeout(1100);
  await shot('04-owner-voice-bubble');
  await peekWin.getByRole('button', { name: '返回会话列表' }).click();
  await page.waitForTimeout(500);
  await peekWin.locator('[data-testid="peek-wx-chat-peer-0"]').click().catch(() => {});
  await page.waitForTimeout(900);
  await shot('05-image-gray-placeholder');
  await backHome();

  // 4 视频详情（播放中：字幕悬浮 + 播放钮消失）——历史记录 tab → 视频 subtab → 点开
  await openTaApp('浏览器');
  await page.waitForTimeout(900);
  await peekWin.getByRole('button', { name: '历史记录' }).first().click();
  await page.waitForTimeout(500);
  await peekWin.getByRole('tab', { name: '视频' }).click();
  await page.waitForTimeout(500);
  await peekWin.getByRole('button', { name: /南方女孩的雨天/ }).first().click();
  await page.waitForTimeout(900);
  await peekWin.locator('[data-testid="peek-br-video-play"]').click().catch(() => {});
  await page.waitForTimeout(2600);
  await shot('06-video-overlay');
  /* 浏览器历史页无返回钮——先点底部「首页」tab 回浏览器根，再回主屏 */
  await peekWin.getByRole('tab', { name: '首页' }).click().catch(async () => {
    await peekWin.getByText('首页', { exact: true }).first().click().catch(() => {});
  });
  await page.waitForTimeout(500);
  await backHome();

  // 5 联系人（大标题）
  await openTaApp('联系人');
  await page.waitForTimeout(1000);
  await shot('07-contacts-title');
  await backHome();

  // 6 最近通话（真实镜像 + 我的头像）+ 语音留言
  await openTaApp('电话');
  await page.waitForTimeout(1400);
  await shot('08-recents-real');
  await peekWin.getByRole('tab', { name: '语音留言' }).click();
  await page.waitForTimeout(700);
  await shot('09-voicemail');
  await backHome();

  // 7 备忘录（机主写一条 → 标记）+ 完成弹窗（右上换一批）
  await openTaApp('备忘录');
  await page.waitForTimeout(900);
  await peekWin.getByRole('button', { name: '新建备忘录' }).click();
  await page.waitForTimeout(600);
  await peekWin.getByLabel('备忘录标题').fill('周六的惊喜');
  await peekWin.getByLabel('备忘录正文').fill('订了 11:00 的展览，别迟到哦');
  await peekWin.locator('[data-testid="peek-notes-compose-save"]').click();
  await page.waitForTimeout(900);
  await shot('10-notes-owner-mark');
  await backHome();

  // 8 主屏第2页（整理后的格子：Music+Vinyl+8图标）——左滑两次（第1页是资料/日程组件页）
  const vp = page.viewportSize();
  for (let s = 0; s < 2; s++) {
    await page.mouse.move(vp.width / 2, vp.height * 0.55);
    await page.mouse.down();
    await page.mouse.move(vp.width / 8, vp.height * 0.55, { steps: 14 });
    await page.mouse.up();
    await page.waitForTimeout(900);
  }
  await shot('11-home-page2');

  // 9 完成弹窗（换一批触发的 取消/去看看）
  await openTaApp('备忘录');
  await page.waitForTimeout(800);
  await peekWin.getByRole('button', { name: '备忘录操作' }).click().catch(() => {});
  await page.waitForTimeout(500);
  const swapBtn = peekWin.getByRole('button', { name: /换一批 TA 的备忘录/ });
  console.log('[swap] button count =', await swapBtn.count());
  await swapBtn.click().catch(() => {});
  for (let i = 0; i < 22; i++) {
    if ((await peekWin.locator('[data-testid="peek-done-popup"]').count()) > 0) break;
    await page.waitForTimeout(1000);
  }
  console.log('[popup] count =', await peekWin.locator('[data-testid="peek-done-popup"]').count());
  console.log('[gen-error] =', await peekWin.locator('[data-testid="peek-gen-error"]').innerText().catch(() => '(none)'));
  console.log('[veil] count =', await peekWin.locator('[data-testid="peek-refresh-veil"]').count());
  await shot('12-done-popup');

  await browser.close();
  mockServer.close();
  await db.authUser.deleteMany({ where: { email: EMAIL } }).catch(() => {});
  await db.contact.deleteMany({ where: { id: CID } }).catch(() => {});
  await db.$disconnect().catch(() => {});
}
main().catch((e) => { console.error(e); process.exit(1); });
