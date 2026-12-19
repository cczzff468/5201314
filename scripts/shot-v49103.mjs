// v4.9.103 目检截图：①浏览器重建起始页（无顶栏+底部Safari工具栏）②书签Sheet三分段 ③微信语音点开下方文字
// ④一起听唱片贴底（无两处文案）⑤歌词界面（无头像+进度条+播控三键）
// 用法：node scripts/shot-v49103.mjs   （输出 /tmp/render/*.png）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'http://localhost:3000';
const EMAIL = `shot-v49103-${Date.now().toString(36)}@qq.com`, PWD = 'Test49103Aa1';
const CID = 'shot-v49103-char';
const db = new PrismaClient();
const OUT = '/tmp/render';
fs.mkdirSync(OUT, { recursive: true });

const MOCK_BROWSER = {
  history: {
    sites: [
      { title: '情侣约会人均150的宝藏小店有哪些', domain: 'www.xiaohongshu.com', when: '昨天 21:14', kind: 'search', text: '翻了三十多条笔记，收藏了三家：湖边露台餐厅、老巷子里的日料、还有一家可以自己烤饼干的手作店。', content: '题主问人均150的约会小店，坐标杭州。亲测收藏这三家：湖边露台餐厅，日落位要提前一周订，人均128，招牌是蜂蜜烤鸡；老巷子日料，只有六个座位，师傅会根据你的忌口现改菜单，人均140；手作饼干店，可以两个人一起烤一盘饼干带回家，人均98。', comments: [{ name: 'momo', text: '湖边那家我也去过！日落真的绝' }, { name: '阿茶', text: '谢谢收藏了，周末就去' }] },
      { title: '第一次给女朋友送生日礼物，求避坑指南', domain: 'www.zhihu.com', when: '昨天 20:02', kind: 'qa', text: '高赞说别送口红除非你知道她的本命色号。', content: '匿名用户：别送口红，除非你确切知道她的本命色号。安全牌是首饰加手写卡。', comments: [{ name: '小王同学', text: '手写卡真的重要' }] },
    ],
    videos: [
      { title: '一个人去湘湖骑行 vlog', caption: '第一次一个人跑这么远，风把耳机线都吹乱了', platform: 'B站', dur: '12:36', when: '昨天 21:40', nsfw: false, text: '开场是TA推车出小区，清晨阳光斜着打在车轮上。中途停下买水，把手机支在栏杆上自拍。到了湖边坐在草坡上喝水看湖面。结尾夕阳把湖面染成橘色，TA对着镜头比了个耶。', comments: [{ name: '骑行小子', text: '这条路我每周都骑' }] },
    ],
  },
  favorites: {
    sites: [{ title: '两个人一起做的100件小事清单', domain: 'www.douban.com', when: '三天前', kind: 'post', text: 'TA 收藏的帖子。', content: '清单节选：一起看一次日出、给对方写一封信存进时间胶囊。', comments: [] }],
    videos: [],
  },
};

const baseContact = () => ({
  id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004913',
  wechatId: 'v49103peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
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
  /* 机主侧全局浮层（迷你音乐条 z-55 / 桌宠浮球）会压在 TA 手机屏底部——
     * 目检脚本里隐藏（它们是可拖动的独立浮层，非本轮改动对象；产品行为不动） */
  const hideChrome = () => page.addStyleTag({
    content: '[data-testid="music-global-mini-bar"], [data-testid="music-global-mini-record"], [data-testid="assist-tools-layer"] { display: none !important; }',
  }).catch(() => {});
  await hideChrome();
  /* 等应用把 ios-phone-db 建好（主屏渲染出来 = IndexedDB 各 store 已就绪），
   * 再种子——否则空库上 put 直接 NotFoundError（本轮踩坑：登录 fetch 成功时 React 应用可能还没 mount 完） */
  for (let i = 0; i < 25; i++) {
    if ((await page.getByRole('button', { name: '搜索应用', exact: true }).count()) > 0) break;
    await page.waitForTimeout(1000);
  }
  await dismissOwnerLock(page);
  await page.evaluate(async ([c, cid, browserData, wxMsgs]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: {
      createdAt: Date.now(),
      device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
      remark: '宝宝',
      wxChats: [{ peer: '雨宝', relation: '大学室友', lines: [{ me: false, text: '周末回学校不' }] }],
      calls: [{ name: '妈妈', kind: 'miss', when: '昨天 20:11', note: '萌萌啊，妈给你煲了汤放冰箱了。' }],
      sms: [{ from: '10086', text: '您本月话费余额已不足10元', when: '今天 09:20' }],
      browser: browserData,
      songs: [{ song: '晚风心里吹', artist: '彭佳慧' }],
    } });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
    /* 真实微信：机主发的语音（转写可知）——我们 会话里点开验证“下方显示文字” */
    await put('kv', { key: `wx-chat-msgs:${cid}`, value: wxMsgs });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户', avatar: null } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [baseContact(), CID, JSON.parse(JSON.stringify(MOCK_BROWSER)), [
    { role: 'assistant', content: '嗯嗯', kind: 'text', time: Date.now() - 9000_000 },
    { role: 'user', kind: 'voice', time: Date.now() - 7200_000, voice: { transcript: '宝宝，今晚下班早点回来嘛，我给你炖了汤，等你一起吃饭呀', duration: 6 } },
    { role: 'assistant', content: '好呀，我尽快', kind: 'text', time: Date.now() - 3600_000 },
  ]]).catch((e) => { console.error('seed fail', e); });
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2800);
  await dismissOwnerLock(page);
  /* reload 把 addStyleTag 洗掉了——补挂机主侧浮层隐藏（浏览器/微信截图阶段音乐未起，无迷你条） */
  await hideChrome();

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

  const openTaApp = async (appName) => {
    await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
    await page.waitForTimeout(350);
    const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
    await spot.locator('input').fill(appName);
    await page.waitForTimeout(300);
    await spot.getByRole('button', { name: `打开${appName}` }).click();
    await page.waitForTimeout(1300);
  };
  const dismissDone = async () => {
    const pop = peekWin.locator('[data-testid="peek-done-popup"]');
    if ((await pop.count()) > 0) {
      await peekWin.locator('[data-testid="peek-done-popup-cancel"]').first().click().catch(() => {});
      await page.waitForTimeout(350);
    }
  };

  // ① 浏览器起始页（v4.9.103：无顶栏 + 底部 Safari 工具栏 + 引擎脚注）
  await openTaApp('浏览器');
  await page.waitForTimeout(800);
  await shot(page, '49103-1-browser-home');
  // ② 书签 Sheet（历史记录分段 + 网站列表）
  await peekWin.locator('[data-testid="peek-br-book"]').click();
  await page.waitForTimeout(700);
  await shot(page, '49103-2-browser-sheet-history');
  // 阅读列表分段
  await peekWin.getByRole('tab', { name: '阅读列表', exact: true }).click();
  await page.waitForTimeout(500);
  await shot(page, '49103-3-browser-sheet-reading');
  await peekWin.locator('[data-testid="peek-br-sheet-done"]').click();
  await page.waitForTimeout(400);
  // 返回 TA 主屏
  await peekWin.locator('button[aria-label="返回主屏幕"]').first().click();
  await page.waitForTimeout(700);

  // ③ 微信「我们」会话：点语音 → 下方展开转写文字（TA 里机主备注是「宝宝」——按 owner 键定位行）
  await openTaApp('微信');
  await page.waitForTimeout(900);
  const wxRow = peekWin.locator('[data-testid="peek-wx-chat-owner"]').first();
  if ((await wxRow.count()) > 0) {
    for (let i = 0; i < 3; i++) {
      await wxRow.click().catch(() => {});
      await page.waitForTimeout(800);
      if ((await peekWin.locator('[data-testid="peek-chat-bubble-voice"]').count()) > 0) break;
    }
  }
  await shot(page, '49103-4-wx-voice-before');
  const voiceBtn = peekWin.locator('[data-testid="peek-chat-bubble-voice"]').first();
  if ((await voiceBtn.count()) > 0) {
    await voiceBtn.click().catch(() => {});
    await page.waitForTimeout(700);
  }
  await shot(page, '49103-5-wx-voice-text');
  await peekWin.locator('button[aria-label="返回会话列表"]').first().click().catch(() => {});
  await page.waitForTimeout(500);
  await peekWin.locator('button[aria-label="返回主屏幕"]').first().click();
  await page.waitForTimeout(700);

  // ④ 一起听（唱片贴底、无「点唱盘看歌词」/「双端同步」文案）——
  //    此时才种一起听会话（种早了迷你音乐条会浮上来盖住浏览器/微信截图）
  await seedTogether(page).catch(() => {});
  await page.waitForTimeout(400);
  await openTaApp('音乐');
  await page.waitForTimeout(800);
  const songBtn = peekWin.locator('[data-testid="peek-music-song"], button:has-text("晚风心里吹")').first();
  if ((await songBtn.count()) > 0) {
    await songBtn.click().catch(() => {});
    await page.waitForTimeout(1000);
  }
  await shot(page, '49103-6-together');
  // ⑤ 歌词界面（无头像 + 底部进度条 + 播控三键）
  const disc = peekWin.locator('[data-testid="peek-music-tg-disc"]');
  if ((await disc.count()) > 0) {
    await disc.click().catch(() => {});
    await page.waitForTimeout(800);
  }
  await shot(page, '49103-7-lyric');

  await browser.close();
  await db.$disconnect();
  console.log('DONE');
}

main().catch((e) => { console.error(e); process.exit(1); });
