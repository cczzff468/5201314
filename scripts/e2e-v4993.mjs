// v4.9.93 E2E：查手机第 17 轮（真浏览器，无 LLM——未配置 API，生成路径必须可见失败不炸 JSON）
// ① 设置 App：右上「TA 的手机」胶囊删除 + 「TA 藏在这里的一句话/点开看全文」全删
// ② 设置 App：屏幕使用时间（行 + 整页报告：今日时长/周柱状/最常用App/拿起通知/彩蛋行）
// ③ 五游戏专属界面：逐个打开——游戏场景 + 战绩数据条 + TA 的XX + 战绩卡 + 换一批 + 零 pageerror
// ④ 音乐：歌曲行打开播放页正常（回归）；一起听胶囊未活跃不出现（分层修复的回归面）
// ⑤ /api/phone-peek browser 段：未配置 API 时返回 JSON 错误（绝不能是 HTML——浏览器生成不了根修）
// ⑥ 全程零 pageerror
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4993a@qq.com', PWD = 'Test4993Aa1';
const CID = 'e2e-v4993-char';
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
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004993',
  wechatId: 'v493peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
};

const GAMES = ['跳一跳', '斗地主', '五子棋', '你画我猜', '谁是卧底'];
const GAME_IDS = { 跳一跳: 'jumpjump', 斗地主: 'ddz', 五子棋: 'gomoku', 你画我猜: 'drawguess', 谁是卧底: 'undercover' };
/** 每款游戏种子卡的第一张标题（断言「种子战绩卡可见」用） */
const GAME_TITLES = {
  jumpjump: '巅峰一跳 586 分', ddz: '春天炸全场', gomoku: '执黑连五',
  drawguess: '把西瓜画成地雷', undercover: '卧底苟到最后',
};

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
      ],
    },
  ],
  moments: [], album: [], notes: [], events: [],
  songs: [
    { song: '晚风心里吹', artist: '彭佳慧' },
    { song: '雨天', artist: '孙燕姿' },
  ],
  sms: [], calls: [],
  weather: { city: '杭州', temp: 18, cond: '多云', high: 22, low: 12, apparent: 17, humidity: 62, wind: '东风 2 级', hours: [{ when: '现在', temp: 18, cond: '多云' }], days: [{ day: '今天', cond: '多云', high: 22, low: 12 }] },
  browser: {
    history: {
      sites: [
        { title: '杭州周末去哪玩', domain: 'www.zhihu.com', when: '2小时前', kind: 'qa', text: '想找适合周末遛弯的地方', content: '西湖杨公堤人少景美，适合散步。', comments: [{ name: '柚子', text: '谢谢！周末就去' }] },
      ],
      videos: [],
    },
    favorites: { sites: [], videos: [] },
  },
  playlists: [],
  apps: {
    jumpjump: [
      { title: '巅峰一跳 586 分', text: '和机主比分的那一晚，手感热得发烫，连着三个中心点没落空。', when: '昨天', tag: '新纪录' },
      { title: '摔在第十块', text: '机主在旁边一直喊「稳住」，结果手一抖直接跳空。', when: '3天前', tag: '翻车现场' },
    ],
    ddz: [
      { title: '春天炸全场', text: '一手春天直接把机主的欢乐豆炸没了，笑到拍桌。', when: '昨天', tag: '大胜' },
      { title: '地主三连败', text: '抢到地主三把全输，机主说再也不跟我一队了。', when: '上周', tag: '惨案' },
    ],
    gomoku: [
      { title: '执黑连五', text: '机主盯着棋盘找了半天，愣是没看见我已经连五了。', when: '昨天', tag: '连胜' },
      { title: '让三子还是赢', text: '机主要求让子，让了三子照样赢，气得她去翻了规则书。', when: '5天前', tag: '碾压' },
    ],
    drawguess: [
      { title: '把西瓜画成地雷', text: '机主猜了八轮都没猜中，最后看到答案直接笑倒。', when: '昨天', tag: '名场面' },
      { title: '一笔被猜中', text: '刚画了个圆，机主就猜出是月亮，默契值拉满。', when: '3天前', tag: '心有灵犀' },
    ],
    undercover: [
      { title: '卧底苟到最后', text: '拿到的词是「豆浆」，硬是靠描述混到决赛圈才被投出去。', when: '昨天', tag: '影帝' },
      { title: '一秒看穿机主', text: '机主当卧底描述得太正常，第一轮就被我票出去了。', when: '4天前', tag: '火眼金睛' },
    ],
  },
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

async function main() {
  await upsertUser();
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome' });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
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

  // ---------------- ①② 设置 App：胶囊/藏话删除 + 屏幕使用时间 ----------------
  await openTaApp('设置');
  t('设置头右上「TA 的手机」胶囊已删', (await peekWin.getByText('TA 的手机', { exact: true }).count()) === 0);
  t('「TA 藏在这里的一句话」已删', (await peekWin.getByText('TA 藏在这里的一句话').count()) === 0);
  t('「点开看全文」已删', (await peekWin.getByText('点开看全文', { exact: true }).count()) === 0);
  const stRow = peekWin.getByText('屏幕使用时间', { exact: true }).first();
  t('「屏幕使用时间」行在', (await stRow.count()) > 0);
  await stRow.click();
  await page.waitForTimeout(700);
  t('屏幕使用时间报告页打开', (await peekWin.locator('[data-testid="peek-screentime"]').count()) > 0);
  /* v4.9.95 机主令「屏幕使用时间界面变成我发给你的那样」：报告整页重做成月视图
   *（近30天日均 hero / 30 天柱 / App+类别排行）——本组断言同步换成月视图口径
   *（细断言在 e2e-v4995 screentime 段，此处保回归下限）。 */
  const stAvg = await peekWin.locator('[data-testid="peek-screentime-avg"]').innerText().catch(() => '');
  t('近30天日均大数字在（X 小时 X 分钟）', /(小时|分钟)/.test(stAvg), stAvg);
  t('30 天柱状在（30 根）', (await peekWin.locator('[data-testid="peek-screentime-days"] .absolute.inset-x-0 > span').count()) === 30);
  t('最常用 App 行在', (await peekWin.locator('[data-testid="peek-screentime-app"]').count()) >= 6);
  const stFlavor = await peekWin.locator('[data-testid="peek-screentime-flavor"]').innerText().catch(() => '');
  t('微信时长彩蛋行在', /% 的微信时间都在跟/.test(stFlavor), stFlavor);
  const stDelta = await peekWin.locator('[data-testid="peek-screentime-delta"]').innerText().catch(() => '');
  t('较上周期对比行在', /较上周期(减少|增加)/.test(stDelta), stDelta);
  await page.screenshot({ path: '/tmp/render/st-v4993.png' });
  await peekWin.getByRole('button', { name: '返回', exact: true }).click();
  await page.waitForTimeout(500);
  t('返回回设置列表（屏幕使用时间行还在）', (await peekWin.getByText('屏幕使用时间', { exact: true }).count()) > 0);
  await backHome();

  // ---------------- ③ 五游戏专属界面 ----------------
  for (const g of GAMES) {
    await openTaApp(g);
    await page.waitForTimeout(900);
    t(`${g} 专属页打开`, (await peekWin.locator('[data-testid="peek-game-page"]').count()) > 0);
    t(`${g} 游戏场景主视觉在`, (await peekWin.locator('[data-testid="peek-game-scene"]').count()) > 0);
    t(`${g} 战绩数据条三格在`, (await peekWin.locator('[data-testid="peek-game-stats"] > div').count()) === 3);
    t(`${g} 「TA 的${g}」标题在`, (await peekWin.getByText(`TA 的${g}`, { exact: true }).count()) > 0);
    t(`${g} 副题在`, (await peekWin.getByText(/都在这|账本|高光时刻|收藏夹|一翻便知|游戏痕迹/).count()) > 0);
    t(`${g} 换一批按钮在`, (await peekWin.getByRole('button', { name: `换一批${g}`, exact: true }).count()) > 0);
    t(`${g} 种子战绩卡可见`, (await peekWin.getByText(GAME_TITLES[GAME_IDS[g]], { exact: true }).count()) > 0);
    await page.screenshot({ path: `/tmp/render/game-v4993-${GAME_IDS[g]}.png` });
    await backHome();
  }

  // ---------------- ④ 音乐回归 ----------------
  await openTaApp('音乐');
  await page.waitForTimeout(900);
  const songRow = peekWin.locator('[data-testid="peek-music-song-晚风心里吹"]');
  t('音乐首页歌曲行在', (await songRow.count()) > 0);
  await songRow.click();
  await page.waitForTimeout(1200);
  t('点歌打开全屏播放页', (await peekWin.locator('[data-testid="peek-music-player"]').count()) > 0);
  t('一起听胶囊未活跃不出现', (await peekWin.locator('[data-testid="peek-music-together-entry"]').count()) === 0);
  await peekWin.locator('button[aria-label="收起"]').first().click().catch(() => {});
  await page.waitForTimeout(600);
  await backHome();

  // ---------------- ⑤ /api/phone-peek browser 段返回 JSON（不是 HTML） ----------------
  const apiCheck = await page.evaluate(async () => {
    const res = await fetch('/api/phone-peek', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ charName: '阿萌', sections: ['browser'] }),
    });
    const txt = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(txt); } catch { /* HTML/非 JSON */ }
    return { status: res.status, isJson: !!parsed, head: txt.trim().slice(0, 30), error: parsed && parsed.error };
  }).catch((e) => ({ isJson: false, head: String(e) }));
  t('browser 段响应是 JSON（绝不 HTML）', apiCheck.isJson, JSON.stringify(apiCheck));
  t('browser 段错误信息是中文（未配置 API 场景）', typeof apiCheck.error === 'string' && apiCheck.error.includes('AI'), JSON.stringify(apiCheck));

  // ---------------- ⑥ 收尾 ----------------
  t('全程零 pageerror', pageErrors.length === 0, String(pageErrors));

  await browser.close();
  await db.$disconnect();
  console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`);
  if (fail > 0) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
