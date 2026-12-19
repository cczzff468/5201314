// v4.9.102 目检截图：选择页两列/主屏顶栏/健康 iOS 摘要/五子页/停留详情/浏览器三页
// 用法：node scripts/shot-v49102.mjs   （输出 /tmp/render/*.png）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'http://localhost:3000';
const EMAIL = `shot-v49102-${Date.now().toString(36)}@qq.com`, PWD = 'Test49102Aa1';
const CID = 'shot-v49102-char';
const CID2 = 'shot-v49102-npc';
const db = new PrismaClient();
const OUT = '/tmp/render';
fs.mkdirSync(OUT, { recursive: true });

const MOCK_STATUS = {
  events: [
    { slot: 'morning', what: '被闹钟叫醒赖了十分钟', place: '出租屋', detail: '七点二十的闹钟响到第三遍才爬起来，昨晚和宝宝聊太晚了。', mind: '再睡一分钟，就一分钟。', impact: '一上午都有点困', phone: '睁眼先摸手机看宝宝回消息没' },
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
    { day: 1, when: '08:12', what: '地铁上刷小红书收藏约会攻略', place: '通勤地铁上' },
    { day: 2, when: '14:20', what: '去湘湖散步，又拍了张合影', place: '湘湖露营草坪' },
  ],
  meals: ['便利店三明治加豆浆', '轻食沙拉（加了鸡胸肉）', '麻辣烫微微辣', '热牛奶'],
};

const MOCK_BROWSER = {
  history: {
    sites: [
      { title: '情侣约会人均150的宝藏小店有哪些', domain: 'www.xiaohongshu.com', when: '昨天 21:14', kind: 'search', text: '翻了三十多条笔记，收藏了三家：湖边露台餐厅、老巷子里的日料、还有一家可以自己烤饼干的手作店。', content: '题主问人均150的约会小店，坐标杭州。翻了三十多条笔记，亲测收藏这三家：①湖边露台餐厅，日落位要提前一周订，人均128，招牌是蜂蜜烤鸡；②老巷子日料，只有六个座位，师傅会根据你的忌口现改菜单，人均140；③手作饼干店，可以两个人一起烤一盘饼干带回家，人均98，适合吃完饭去。', comments: [{ name: 'momo', text: '湖边那家我也去过！日落真的绝' }, { name: '阿茶', text: '谢谢收藏了，周末就去' }] },
      { title: '第一次给女朋友送生日礼物，求避坑指南', domain: 'www.zhihu.com', when: '昨天 20:02', kind: 'qa', text: '高赞说别送口红除非你知道她的本命色号，实用又走心的是首饰+手写卡。', content: '匿名用户：别送口红，除非你确切知道她的本命色号。安全牌是首饰（银饰不易踩雷）、香水（小样套装试错成本低）、加上一张手写卡。千万别说「我都行你看着办」，她问你就得有主见。', comments: [{ name: '小王同学', text: '手写卡真的重要，比礼物本身加分' }] },
      { title: '杭州周末骑行路线分享（湘湖环线）', domain: 'www.douban.com', when: '昨天 12:40', kind: 'post', text: 'TA 发的帖子：环湖一圈 12 公里，路上有两段梧桐树影，适合傍晚去。', content: '周末实测湘湖环线：全程 12 公里，路面平缓。从东门出发顺时针骑，大概下午五点到六点这段光线最好，有两段梧桐树影可以拍照。湖边有自动售货机但不多，自己带水。带对象去的话记得给她租带减震的车。', comments: [{ name: '路人甲', text: '蹲一个租车价格' }, { name: '湘湖常客', text: '东门那家租车行周三休息，别白跑' }] },
      { title: '为什么猫在踩奶的时候会发出呼噜声', domain: 'www.zhihu.com', when: '昨天 11:18', kind: 'qa', text: '高赞答主说呼噜声频率 25~150Hz，有促进骨骼愈合的说法（未定论）。', content: '呼噜声的频率在 25~150Hz，这个频段被认为可能促进骨骼愈合——注意这是假说不是定论。踩奶是幼猫吃奶时的遗留行为，成年后保留说明它把毯子当成了妈妈。如果你家猫对着你踩奶，恭喜，它把你当最亲的人了。', comments: [{ name: '铲屎官联盟', text: '我猫只对我的旧毛衣踩奶，吃醋' }] },
    ],
    videos: [
      { title: '一个人去湘湖骑行 vlog', caption: '第一次一个人跑这么远，风把耳机线都吹乱了', platform: 'B站', dur: '12:36', when: '昨天 21:40', nsfw: false, text: '视频开场是TA推车出小区，清晨七点阳光斜着打在车轮上，风吹乱了头发，TA笑着对着镜头说今天要骑到湘湖。画面切到路上，梧桐树影一段一段掠过，链条声混着风声。中途停下买水，TA把手机支在栏杆上自拍，背景是湖面反光。到了湖边，TA坐在草坡上喝水，看着湖面发了一会儿呆，风吹起外套下摆。结尾是夕阳把湖面染成橘色，TA对着镜头比了个耶，说下次带宝宝一起来。', comments: [{ name: '骑行小子', text: '这条路我每周都骑，风景确实好' }, { name: '路人甲', text: '蹲一个导航路线' }, { name: 'momo', text: '最后那句下次带对象来，甜到我了' }] },
      { title: '猫咪踩奶行为大赏', caption: '呼噜声太治愈了，适合睡前看', platform: '抖音', dur: '03:52', when: '昨天 22:10', nsfw: false, text: '', comments: [] },
    ],
  },
  favorites: {
    sites: [
      { title: '两个人一起做的100件小事清单', domain: 'www.douban.com', when: '三天前', kind: 'post', text: 'TA 收藏的帖子：从一起看日出到互写一封信。', content: '清单节选：一起看一次日出、给对方写一封信存进时间胶囊、学做对方家乡的一道菜、去一家只营业到中午的早餐店。', comments: [] },
      { title: '杭州适合两个人去的平价手作店合集', domain: 'www.xiaohongshu.com', when: '上周', kind: 'search', text: '陶艺、香薰、饼干，人均都在一百以内。', content: '合集收录了七家店：陶艺双人套餐98、香薰蜡烛 DIY 88、情侣手绘马克杯 79。建议周末上午去人少，做好的东西一般要等一周取。', comments: [{ name: '阿茶', text: '陶艺那家我排队排了两周' }] },
    ],
    videos: [
      { title: '和宝宝的第一次约会回忆剪影', caption: 'TA 自己收藏的，配了八月我喜欢的歌', platform: '小红书', dur: '08:21', when: '上周', nsfw: false, text: '', comments: [] },
    ],
  },
};

const baseContact = () => ({
  id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004998',
  wechatId: 'v49102peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
});
const npcContact = () => ({
  ...baseContact(), id: CID2, kind: 'npc', name: '阿青', relation: '室友', relationToUser: '女朋友的室友', occupation: '插画师',
});

async function upsertUser() {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '凡凡' } });
  return db.authUser.create({ data: { email: EMAIL, name: '凡凡', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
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
const shot = async (page, name) => {
  await page.waitForTimeout(420);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('SHOT', name);
};

async function main() {
  await upsertUser();
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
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
  await page.evaluate(async ([c1, c2, cid, statusData, browserData]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c1);
    await put('contacts', c2);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: {
      createdAt: Date.now(),
      device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
      remark: '宝宝',
      status: statusData,
      browser: browserData,
      songs: [{ song: '晚风心里吹', artist: '彭佳慧' }],
    } });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户', avatar: null } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [baseContact(), npcContact(), CID, JSON.parse(JSON.stringify(MOCK_STATUS)), JSON.parse(JSON.stringify(MOCK_BROWSER))]).catch((e) => { console.error('seed fail', e); });
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2800);
  await dismissOwnerLock(page);

  const peekWin = page.getByRole('dialog', { name: '查手机' });
  let searchOk = false;
  for (let i = 0; i < 5 && !searchOk; i++) {
    const btn = page.getByRole('button', { name: '搜索应用', exact: true });
    if ((await btn.count()) > 0) { searchOk = true; break; }
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(2500);
    await dismissOwnerLock(page);
  }
  if (!searchOk) throw new Error('搜索应用按钮未出现（登录/解锁失败）');
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(1800);

  // ① 联系人选择页（v4.9.102：一行两人 + 无副标题）
  await shot(page, '49102-1-pick');

  // 进阿萌手机
  await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
  await page.waitForTimeout(2400);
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

  // ② TA 主屏（v4.9.102：右上角通知/退出胶囊退役，只剩左上角「阿萌的手机」）
  await shot(page, '49102-2-ta-home');

  const openTaApp = async (appName) => {
    await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
    await page.waitForTimeout(350);
    const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
    await spot.locator('input').fill(appName);
    await page.waitForTimeout(300);
    await spot.getByRole('button', { name: `打开${appName}` }).click();
    await page.waitForTimeout(1300);
  };
  const backHealth = async () => {
    await peekWin.locator('button[aria-label="返回健康"]').first().click();
    await page.waitForTimeout(500);
  };

  // ③ 健康 iOS 摘要主页 + 五子页 + 停留详情
  await openTaApp('健康');
  await shot(page, '49102-3-status-home');
  for (const tb of ['track', 'health', 'event', 'device', 'activity']) {
    await peekWin.locator(`[data-testid="peek-status-entry-${tb}"]`).click();
    await page.waitForTimeout(600);
    await shot(page, `49102-4-status-${tb}`);
    if (tb === 'track') {
      // 停留详情独立页
      await peekWin.locator('[data-testid="peek-status-track-spot"]').first().click();
      await page.waitForTimeout(600);
      await shot(page, '49102-5-status-spot');
      await peekWin.locator('button[aria-label="返回健康"]').first().click();
      await page.waitForTimeout(500);
    }
    await backHealth();
  }

  // ④ 浏览器：起始页 / 历史列表（iOS 白卡）/ 视频详情（播放中）——先回 TA 主屏
  //    （activity 截完后 backHealth 已把页带回健康主页，主页返回钮 aria = 返回主屏）
  await peekWin.locator('button[aria-label="返回主屏"]').first().click();
  await page.waitForTimeout(700);
  await openTaApp('浏览器');
  await shot(page, '49102-6-browser-home');
  await peekWin.getByRole('button', { name: '历史记录', exact: true }).first().click();
  await page.waitForTimeout(600);
  await shot(page, '49102-7-browser-history');
  // 网站列表切视频
  await peekWin.locator('[role="tab"]').filter({ hasText: '视频' }).first().click();
  await page.waitForTimeout(500);
  await peekWin.locator('[data-testid="peek-br-video-play"], button[aria-label^="用文字看"]').first().click().catch(async () => {
    // 视频行按钮（无 testid 时走 aria）
    const row = peekWin.getByRole('button', { name: /用文字看/ }).first();
    if ((await row.count()) > 0) await row.click();
  });
  await page.waitForTimeout(900);
  await shot(page, '49102-8-browser-video');
  // 点播放看字幕
  const playBtn = peekWin.locator('[data-testid="peek-br-video-stage"]');
  if ((await playBtn.count()) > 0) { await playBtn.click().catch(() => {}); await page.waitForTimeout(1200); }
  await shot(page, '49102-9-browser-video-playing');

  await browser.close();
  await db.$disconnect();
  console.log('DONE');
}

main().catch((e) => { console.error(e); process.exit(1); });
