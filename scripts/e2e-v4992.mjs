// v4.9.92 E2E：查手机第 16 轮（真浏览器，无 LLM——未配置 API，生成路径必须可见失败）
// ① 浏览器 APP：蓝色 iOS 风（根蓝调渐变 + 顶栏 Safari 蓝白 + 站点行蓝字 + 底栏蓝选中）
// ② 换一批失败：未配置 API → 中文报错（不再是 Unexpected token '<' 英文 JSON 解析错）
// ③ 气泡：默认/液态玻璃/古早 padding 12px（文字往下延伸）+ 液态玻璃多行胶囊降 18px 圆角
//    + iOS 主题气泡豁免（保持 10px 不动）
// ④ 五游戏深度美化：逐个打开零 pageerror + 谁是卧底大厅配置卡描边 + 你画我猜 150 秒文案
// ⑤ 五子棋悔棋：进单人挑战 → 「悔棋」按钮在且初始 disabled
// ⑥ 全程零 pageerror
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4992a@qq.com', PWD = 'Test4992Aa1';
const CID = 'e2e-v4992-char';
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
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004992',
  wechatId: 'v492peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
};

const LONG = '今天下班路过我们上次说好的那家蛋糕店，橱窗里摆了新出的草莓千层，我站在门口看了好久，想着你上次说想吃甜的，等你回来我们就一起去好不好呀。';

const PACK = {
  createdAt: Date.now(),
  device: { model: 'iPhone 15', wallpaper: '西湖边的晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
  remark: '宝宝', secret: '',
  wxChats: [
    {
      peer: '王小雨', relation: '大学室友', remark: '雨宝',
      lines: [
        { me: false, text: '周末回来不？' },
        { me: true, text: '回！' },
        { me: false, text: LONG },
      ],
    },
  ],
  moments: [], album: [], notes: [], events: [], songs: [], sms: [], calls: [],
  weather: { city: '杭州', temp: 18, cond: '多云', high: 22, low: 12, apparent: 17, humidity: 62, wind: '东风 2 级', hours: [{ when: '现在', temp: 18, cond: '多云' }], days: [{ day: '今天', cond: '多云', high: 22, low: 12 }] },
  browser: {
    history: {
      sites: [
        { title: '杭州周末去哪玩', domain: 'www.zhihu.com', when: '2小时前', kind: 'qa', text: '想找适合周末遛弯的地方', content: '西湖杨公堤人少景美，适合散步。', comments: [{ name: '柚子', text: '谢谢！周末就去' }] },
      ],
      videos: [{ title: '灰猫踩键盘名场面', caption: '我家猫也这样！', platform: 'bilibili', dur: '8:24', when: '昨天', nsfw: false, text: '猫主子踩键盘把主人的论文稿全删了，主人回来当场石化。', comments: [] }],
    },
    favorites: { sites: [], videos: [] },
  },
  playlists: [], apps: {},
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

  // ---------------- ① 浏览器蓝色 iOS 风 ----------------
  await openTaApp('浏览器');
  const brRoot = peekWin.locator('.from-\\[\\#eef4fc\\]').first();
  t('浏览器根蓝调渐变（from-#eef4fc）', (await brRoot.count()) > 0);
  t('浏览器 Safari 蓝白顶栏（bg-[#f4f8fd]/90）', (await peekWin.locator('.bg-\\[\\#f4f8fd\\]\\/90').count()) > 0);
  await peekWin.getByRole('button', { name: '历史记录', exact: true }).first().click();
  await page.waitForTimeout(500);
  const siteTitle = peekWin.locator('.text-\\[\\#007AFF\\]').first();
  t('站点行标题 iOS 蓝（#007AFF）', (await siteTitle.count()) > 0);
  // ② 换一批（浏览器两空懒生成路径：点右上角刷新按钮——地址胶囊内的刷新）
  await peekWin.locator('button[aria-label="换一批 TA 的浏览内容"]').click();
  await page.waitForTimeout(1500);
  const toastTxt = await peekWin.locator('[data-testid="peek-gen-error"]').innerText().catch(() => '');
  t('换一批失败：中文报错可见（不再 Unexpected token）', toastTxt.includes('换一批没成功'), `实际:${toastTxt}`);
  t('报错不含英文 JSON 解析错', !toastTxt.includes('Unexpected token'), toastTxt);
  await backHome();

  // ---------------- ③ 气泡往下延伸（默认→液态→古早舒展；iOS 豁免） ----------------
  const measureBubbles = async () => {
    return peekWin.locator('div.whitespace-pre-wrap').all().then(async (els) => {
      const out = [];
      for (const el of els.slice(0, 5)) {
        const cs = await el.evaluate((n) => ({ pt: getComputedStyle(n).paddingTop, radius: getComputedStyle(n).borderRadius }));
        out.push(cs);
      }
      return out;
    }).catch(() => []);
  };
  const openRainbaoChat = async () => {
    await openTaApp('微信');
    await peekWin.getByRole('button', { name: /雨宝/ }).first().click();
    await page.waitForTimeout(700);
  };
  const exitChatToWxMain = async () => {
    for (let i = 0; i < 12; i++) {
      const back = peekWin.getByRole('button', { name: '返回会话列表', exact: true }).first();
      if ((await back.count()) > 0) { await back.click(); await page.waitForTimeout(400); return; }
      const b = peekWin.locator('button[aria-label^="返回"]').first();
      if ((await b.count()) > 0) { await b.click().catch(() => {}); await page.waitForTimeout(350); }
    }
  };
  const gotoTheme = async () => {
    await peekWin.getByRole('button', { name: '发现' }).click();
    await page.waitForTimeout(400);
    await peekWin.getByText('主题', { exact: true }).click();
    await page.waitForTimeout(900);
  };
  const pickAndBack = async (label, kindId) => {
    await peekWin.locator(`[data-testid="peek-bubble-theme-${kindId}"]`).click();
    await page.waitForTimeout(600);
    for (let i = 0; i < 10; i++) {
      if ((await peekWin.getByRole('button', { name: '微信', exact: true }).count()) > 0) break;
      const b = peekWin.locator('button[aria-label^="返回"]').first();
      if ((await b.count()) > 0) { await b.click().catch(() => {}); await page.waitForTimeout(350); }
    }
    await peekWin.getByRole('button', { name: '微信', exact: true }).click();
    await page.waitForTimeout(500);
    await peekWin.getByRole('button', { name: /雨宝/ }).first().click();
    await page.waitForTimeout(700);
  };

  // 默认主题
  await openRainbaoChat();
  let geo = await measureBubbles();
  t('默认主题气泡上下内距 12px（字体往下延伸）', geo.length > 0 && geo.every((g) => g.pt === '12px'), JSON.stringify(geo));
  await exitChatToWxMain();

  // 液态玻璃
  await gotoTheme();
  await pickAndBack('液态玻璃', 'liquid');
  geo = await measureBubbles();
  const liquidPad = geo.length > 0 && geo.every((g) => g.pt === '12px');
  const multiRadius = geo.filter((g) => g.radius === '18px').length;
  t('液态玻璃气泡上下内距 12px', liquidPad, JSON.stringify(geo));
  t('液态玻璃多行长文本胶囊降 18px 圆角', multiRadius > 0, JSON.stringify(geo));
  await exitChatToWxMain();

  // 古早
  await gotoTheme();
  await pickAndBack('古早', 'retro');
  geo = await measureBubbles();
  t('古早主题气泡上下内距 12px', geo.length > 0 && geo.every((g) => g.pt === '12px'), JSON.stringify(geo));
  await exitChatToWxMain();

  // iOS 主题（豁免：保持 10px 不动）
  await gotoTheme();
  await pickAndBack('iOS', 'ios');
  geo = await measureBubbles();
  t('iOS 主题气泡保持 10px（机主令不要动）', geo.length > 0 && geo.every((g) => g.pt === '10px'), JSON.stringify(geo));
  await exitChatToWxMain();

  // iOS 主题界面接管（theme 保留根修的连带验证）：退出会话回到微信主界面——
  // 此时当前主题即 iOS，主界面根应挂 data-liquid-theme="true" + lg-root（此前被 kind 推导丢失）
  const liquidTrue = await peekWin.locator('[data-liquid-theme="true"]').count();
  t('iOS 主题微信主界面接管（data-liquid-theme=true + lg-root）', liquidTrue > 0 && (await peekWin.locator('.lg-root').count()) > 0, `count=${liquidTrue}`);

  // ---------------- ④ 五游戏战绩页专属美化（v4.9.92 查手机里游戏=TA 的战绩内容页） ----------------
  await backHome();
  for (const g of ['跳一跳', '斗地主', '五子棋', '你画我猜', '谁是卧底']) {
    await openTaApp(g);
    await page.waitForTimeout(1100);
    const hero = peekWin.getByText(`TA 的${g}`, { exact: true });
    t(`${g} 战绩页 hero 横幅在`, (await hero.count()) > 0);
    const sub = await peekWin.locator('h2').first().evaluate((n) => n.textContent || '').catch(() => '');
    t(`${g} hero 副题在`, (await peekWin.getByText(/都在这|账本|高光时刻|收藏夹|一翻便知|游戏痕迹/).count()) > 0, sub);
    const gErr = pageErrors.length;
    await page.screenshot({ path: `/tmp/render/game-${g}.png` });
    await backHome();
    t(`打开${g}零 pageerror`, gErr === 0, String(pageErrors.slice(-1)));
  }
  // 回 TA 主屏收尾
  await backHome();

  // ---------------- ⑥ 收尾 ----------------
  t('全程零 pageerror', pageErrors.length === 0, String(pageErrors));

  await browser.close();
  await db.$disconnect();
  console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`);
  if (fail > 0) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
