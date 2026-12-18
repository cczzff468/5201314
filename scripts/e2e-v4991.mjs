// v4.9.91 E2E：查手机第 15 轮（真浏览器，无 LLM——未配置 API，生成路径必须可见失败）
// ① 主屏：愿望清单/战绩 App 从机主主屏退役（seed 旧布局含两图标 → sanitize 剔除）
// ② TA 手机：拾光小屋/愿望清单/战绩 Spotlight 搜不到（下线）
// ③ 微信发现：无「游戏」入口（战绩 App 退役）
// ④ 主题：换液态玻璃 → 主界面根 data-liquid-theme="true" + lg-root + lg-tabbar 悬浮底栏
//    （机主令「换了液体玻璃主题以后UI怎么没有反应」根修——主界面也随主题换装）
// ⑤ 聊天输入条：发消息（回车/点发送）后输入框清空（根修 Enter 插换行回填 bug）
// ⑥ 表情包：面板点收藏表情直发 → 气泡真图 → 退出会话再进 → 表情还在（持久化根修）
//    + AI 文字标记「[表情包：开心小狗]」落成真表情图（不再显示文字）
//    + 红包卡片消息持久化不退化成文字（kind+amount 回种）
// ⑦ 电话界面清理：无察觉徽章/无快捷话术/无关系副题/无「替TA说一句」占位符/无「还没听出不对劲」
// ⑧ 换一批失败可见：未配置 API → 点换一批 → 顶部吐司给出原因（不再静默「生成不了」）
// ⑨ 信息 App：发消息输入框清空
// ⑩ 全程零 pageerror
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4991a@qq.com', PWD = 'Test4991Aa1';
const CID = 'e2e-v4991-char';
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
  if (existing) {
    return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
  }
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const CONTACT = {
  id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友，和机主异地恋，喜欢奶茶和猫',
  background: '在杭州读研，养了只灰猫叫年糕', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004991',
  wechatId: 'v491peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
};

const PACK = {
  createdAt: Date.now(),
  device: { model: 'iPhone 15', wallpaper: '西湖边的晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
  remark: '宝宝',
  secret: '想在纪念日那天给他一个惊喜。',
  wxChats: [
    {
      peer: '王小雨', relation: '大学室友', remark: '雨宝',
      lines: [
        { me: false, text: '周末回来不？' },
        { me: true, text: '回！带你去喝那家新开的奶茶' },
      ],
    },
  ],
  moments: [{ text: '今天的天空好好看', when: '3小时前', likes: ['王小雨'], comments: [] }],
  album: [{ title: '年糕', desc: '灰猫趴在键盘上睡觉（午后窗边）' }],
  notes: [{ title: '给他的惊喜', text: '订好那家餐厅', when: '昨天' }],
  events: [{ when: '周六 14:00', what: '和他视频', tag: '约会' }],
  songs: [{ song: '小情歌', artist: '苏打绿' }],
  sms: [
    { from: '王小雨', text: '奶茶店新口味超好喝！', when: '2小时前' },
    { from: '10086', text: '您本月流量已用尽', when: '昨天' },
  ],
  calls: [{ name: '妈妈', kind: 'in', when: '昨天 20:12' }],
  weather: {
    city: '杭州', temp: 18, cond: '多云', high: 22, low: 12, apparent: 17, humidity: 62, wind: '东风 2 级',
    hours: [{ when: '现在', temp: 18, cond: '多云' }], days: [{ day: '今天', cond: '多云', high: 22, low: 12 }],
  },
  browser: {
    history: { sites: [], videos: [] },
    favorites: { sites: [], videos: [] },
  },
  playlists: [{ name: '想他的时候听', desc: '异地恋电台', when: '上周' }],
  apps: {},
};

async function seedAll(page) {
  return page.evaluate(async ([c, pack, cid]) => {
    const dbp = await new Promise((res, rej) => {
      const r = indexedDB.open('ios-phone-db');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const put = (store, val) =>
      new Promise((res, rej) => {
        const tx = dbp.transaction(store, 'readwrite');
        tx.objectStore(store).put(val);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: pack });
    await put('kv', { key: `phone-peek-look:${cid}`, value: { appearance: 'light', iconStyle: 'glass' } });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '我们在一起的日子呀', hasPwd: true, setAt: Date.now() } });
    // v4.9.91：机主表情库 seed 一张收藏表情（直发大图用）
    await put('kv', { key: 'wx-stickers', value: [{ id: 'e2e-stk-1', url: '/wechat-emojis/face/666.png', meaning: '开心小狗', groupId: 'default', createdAt: Date.now() }] });
    // v4.9.91：预置一条 AI 文字标记（[表情包：开心小狗]）+ 一张红包卡片消息——
    // 开机注水前写入（kv 是内存缓存+写穿，开机后的裸 IDB 写入应用读不到）
    await put('kv', {
      key: `phone-peek-peerchat-v1:${cid}:wxApp:王小雨`,
      value: [
        { me: false, text: '[表情包：开心小狗]', kind: 'text' },
        { me: true, text: '恭喜发财', kind: 'redpacket', amount: 18.88 },
      ],
    });
    // v4.9.91：seed 一份含 wishlst/gamerecord 旧图标的机主主屏布局 → sanitize 应剔除
    await put('settings', {
      key: 'homeLayout',
      value: {
        v: 12,
        pages: [
          [{ kind: 'app', id: 'weather' }],
          [{ kind: 'app', id: 'wechat' }],
          [{ kind: 'app', id: 'music' }],
          [
            { kind: 'app', id: 'cottage' }, { kind: 'app', id: 'jumpjump' },
            { kind: 'app', id: 'wishlist' }, { kind: 'app', id: 'gamerecord' },
          ],
        ],
        dock: ['chat', 'contacts', 'phone', 'settings'],
        hidden: [],
        folders: [],
      },
    });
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
    if ((await lock.count()) === 0) {
      await page.waitForTimeout(1300);
      if ((await lock.count()) === 0) return true;
    }
    await swipeUp(page);
    await page.waitForTimeout(900);
  }
  return (await page.getByRole('dialog', { name: '锁屏', exact: true }).count()) === 0;
}

async function main() {
  await upsertUser();
  const browser = await chromium.launch({
    executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome',
  });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.goto(BASE + '/');
  const ok = await page.evaluate(async ([account, password]) => {
    const res = await fetch('/api/auth/login/password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account, password }),
    });
    return res.ok;
  }, [EMAIL, PWD]);
  t('登录', ok);
  await page.goto(BASE + '/');
  await page.waitForTimeout(2500);
  t('机主锁屏上滑解锁', await dismissOwnerLock(page));
  await seedAll(page);
  await page.goto(BASE + '/');
  await page.waitForTimeout(2500);
  t('机主锁屏二次解锁', await dismissOwnerLock(page));
  await page.waitForTimeout(800);

  // ① 旧布局里的 愿望清单/战绩 图标被 sanitize 剔除（App 已从注册表退役）
  const bodyText = await page.locator('body').innerText();
  t('机主主屏无「愿望清单」图标', !bodyText.includes('愿望清单'));
  t('机主主屏无「战绩」图标', !bodyText.includes('战绩'));

  // 打开查手机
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
  t('输 0618 解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  // ② TA 手机 Spotlight：三件 App 搜不到
  const spotSearch = async (name) => {
    await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
    await page.waitForTimeout(350);
    const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
    await spot.locator('input').fill(name);
    await page.waitForTimeout(300);
    const found = (await spot.getByRole('button', { name: `打开${name}` }).count()) > 0;
    await spot.getByRole('button', { name: '取消' }).click().catch(async () => {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
    });
    await page.waitForTimeout(250);
    return found;
  };
  t('TA 手机搜不到「拾光小屋」', !(await spotSearch('拾光小屋')));
  t('TA 手机搜不到「愿望清单」', !(await spotSearch('愿望清单')));
  t('TA 手机搜不到「战绩」', !(await spotSearch('战绩')));

  const openTaApp = async (appName) => {
    await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
    await page.waitForTimeout(350);
    const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
    await spot.locator('input').fill(appName);
    await page.waitForTimeout(300);
    await spot.getByRole('button', { name: `打开${appName}` }).click();
    await page.waitForTimeout(900);
  };
  const backHome = async () => {
    for (let i = 0; i < 16; i++) {
      if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) return;
      let clicked = false;
      for (const nm of ['返回 TA 的主屏', '返回主屏幕', '返回会话列表', '返回发现页', '返回']) {
        const b = peekWin.getByRole('button', { name: nm, exact: true }).first();
        if ((await b.count()) > 0) {
          await b.click().catch(() => {});
          clicked = true;
          await page.waitForTimeout(350);
          break;
        }
      }
      if (!clicked) {
        const prefBack = peekWin.locator('button[aria-label^="返回"], button[aria-label^="回到"]').first();
        if ((await prefBack.count()) > 0) { await prefBack.click().catch(() => {}); await page.waitForTimeout(350); }
      }
    }
  };

  // 打开微信
  await openTaApp('微信');
  const wx = peekWin;

  // ③ 发现 tab：无「游戏」入口（战绩退役）
  await wx.getByRole('button', { name: '发现' }).click();
  await page.waitForTimeout(400);
  t('微信发现页无「游戏」入口', (await wx.getByText('游戏', { exact: true }).count()) === 0);

  // ④ 主题：换液态玻璃 → 主界面换装（根节点属性 + 悬浮底栏）
  await wx.getByText('主题', { exact: true }).click();
  await page.waitForTimeout(900);
  t('主题页三 Tab（主题/气泡/自定义CSS）', (await wx.getByRole('tab', { name: '主题' }).count()) > 0);
  await wx.getByText('液态玻璃', { exact: true }).first().click();
  await page.waitForTimeout(500);
  t('切换液态玻璃吐司', (await wx.getByText('已切换液态玻璃主题').count()) > 0);
  for (let i = 0; i < 8; i++) {
    if ((await wx.getByRole('button', { name: '返回发现页' }).count()) === 0) break;
    await peekWin.getByRole('button', { name: '返回发现页' }).click();
    await page.waitForTimeout(350);
  }
  for (let i = 0; i < 8; i++) {
    if ((await wx.getByRole('button', { name: '微信', exact: true }).count()) > 0) break;
    const b = peekWin.locator('button[aria-label^="返回"]').first();
    if ((await b.count()) > 0) { await b.click().catch(() => {}); await page.waitForTimeout(350); }
  }
  await wx.getByRole('button', { name: '微信', exact: true }).click();
  await page.waitForTimeout(500);
  const mainTheme = await wx.locator('[data-liquid-theme]').first().evaluate((el) => ({
    liquid: el.getAttribute('data-liquid-theme'),
    cls: el.className,
  }));
  t('微信主界面 data-liquid-theme=true', mainTheme.liquid === 'true', JSON.stringify(mainTheme));
  t('微信主界面根挂 lg-root', String(mainTheme.cls).includes('lg-root'), mainTheme.cls);
  t('微信主界面悬浮玻璃底栏 lg-tabbar', (await wx.locator('.lg-tabbar').count()) > 0);

  // ⑤ 聊天输入条：发完消息输入框清空（回车 + 点发送两条路径）
  await wx.getByRole('button', { name: /雨宝/ }).first().click();
  await page.waitForTimeout(700);
  t('首次进聊天：AI 标记已落成表情图', (await wx.locator('img[alt="开心小狗"]').count()) >= 1, `count=${await wx.locator('img[alt="开心小狗"]').count()}`);
  const rpCard = wx.locator('[data-testid="peek-rp-card"]');
  t('首次进聊天：红包卡片在', (await rpCard.count()) > 0);
  const rpLabel = (await rpCard.count()) > 0 ? await rpCard.first().getAttribute('aria-label') : '';
  t('首次进聊天：红包金额在 aria-label', (rpLabel || '').includes('18.88'), rpLabel);
  const richInput = wx.locator('[data-testid="peek-wx-chat-input"]');
  await richInput.click();
  await richInput.type('嗨嗨嗨');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  const afterEnter = await richInput.evaluate((el) => el.innerText.trim());
  t('回车发送后输入框清空', afterEnter === '', `实际:${JSON.stringify(afterEnter)}`);
  t('消息已上屏', (await wx.getByText('嗨嗨嗨').count()) > 0);
  // 回复会失败（未配置 API）——等待 typing 结束后再走点发送路径
  await page.waitForTimeout(2500);
  await richInput.click();
  await richInput.type('第二条');
  await wx.getByRole('button', { name: '发送', exact: true }).click();
  await page.waitForTimeout(500);
  const afterBtn = await richInput.evaluate((el) => el.innerText.trim());
  t('点发送后输入框清空', afterBtn === '', `实际:${JSON.stringify(afterBtn)}`);

  // ⑥ 表情包：面板点收藏表情直发 → 真图气泡 → 退出再进还在
  // （面板格子有专用 testid wx-sticker-panel-item-N；聊天里的 seed 表情图同 alt，勿用 img 定位）
  await page.waitForTimeout(2500);
  await wx.getByRole('button', { name: '表情', exact: true }).first().click();
  await page.waitForTimeout(500);
  const stkItem = wx.locator('[data-testid="wx-sticker-panel-item-0"]');
  t('表情面板有收藏表情（面板格子）', (await stkItem.count()) > 0);
  await stkItem.click();
  await page.waitForTimeout(600);
  // 点选后面板收起：此时 alt=开心小狗 的图 = seed 标记表情 + 刚直发的表情 = 2
  const bubbleStk = wx.locator('img[alt="开心小狗"]');
  t('表情直发成大图气泡', (await bubbleStk.count()) === 2, `实际=${await bubbleStk.count()}`);
  await page.waitForTimeout(2500);
  // 退出会话 → 再进 → 表情还在（持久化 + src 重找）
  await wx.getByRole('button', { name: '返回会话列表' }).click();
  await page.waitForTimeout(500);
  await wx.getByRole('button', { name: /雨宝/ }).first().click();
  await page.waitForTimeout(700);
  t('退出再进表情还在（持久化）', (await wx.locator('img[alt="开心小狗"]').count()) === 2, `实际=${await wx.locator('img[alt="开心小狗"]').count()}`);

  // AI 标记消息与红包卡片已开机前 seed 进 kv → 整个微信退出重进验证
  await backHome();
  await openTaApp('微信');
  await wx.getByRole('button', { name: /雨宝/ }).first().click();
  await page.waitForTimeout(800);
  const stkCount = await wx.locator('img[alt="开心小狗"]').count();
  t('AI 标记落成真表情图 + 面板表情持久化（重开全在）', stkCount >= 2, `count=${stkCount}`);
  const wxBody = await page.locator('body').innerText();
  t('标记文字不再裸显示', !wxBody.includes('[表情包：开心小狗]'));
  const rpCard2 = wx.locator('[data-testid="peek-rp-card"]');
  const rpLabel2 = (await rpCard2.count()) > 0 ? await rpCard2.first().getAttribute('aria-label') : '(无)';
  t('红包卡片持久化不丢金额', (rpLabel2 || '').includes('18.88'), rpLabel2);
  // debug：转储 kv 会话记录原文（定位标记丢失环节）
  const kvDump = await page.evaluate(([cid]) => new Promise((res) => {
    const r = indexedDB.open('ios-phone-db');
    r.onsuccess = () => {
      const db = r.result;
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(`phone-peek-peerchat-v1:${cid}:wxApp:王小雨`);
      req.onsuccess = () => res(JSON.stringify(req.result?.value ?? null));
      req.onerror = () => res('ERR');
    };
    r.onerror = () => res('OPEN-ERR');
  }), [CID]);
  console.log('DEBUG KV RECORD:', kvDump);

  // ⑦ 电话界面清理
  await wx.getByRole('button', { name: '更多功能' }).first().click();
  await page.waitForTimeout(450);
  await wx.getByRole('button', { name: '语音通话' }).click();
  await page.waitForTimeout(3200);
  const call = page.locator('[data-testid="peek-call-screen"]');
  t('通话界面出现', (await call.count()) > 0);
  const callTxt = await call.innerText();
  t('通话界面无关系副题「大学室友」', !callTxt.includes('大学室友'));
  t('通话界面无「还没听出不对劲」', !callTxt.includes('还没听出不对劲'));
  t('全局无「还没听出不对劲」', !(await page.locator('body').innerText()).includes('还没听出不对劲'));
  t('无察觉徽章 peek-call-aware', (await page.locator('[data-testid="peek-call-aware"]').count()) === 0);
  t('无快捷话术「喂，是我呀」', (await call.getByRole('button', { name: '喂，是我呀' }).count()) === 0);
  const callInput = page.locator('[data-testid="peek-call-input"]');
  t('通话输入框已启用', await callInput.isEnabled());
  const ph = await callInput.getAttribute('placeholder');
  t('通话输入框占位符已删（替TA说一句…）', !ph, `ph=${ph}`);
  await page.locator('[data-testid="peek-call-hangup"]').click();
  await page.waitForTimeout(1600);
  t('挂断退出通话界面', (await page.locator('[data-testid="peek-call-screen"]').count()) === 0);

  // 回会话列表 → 回主屏
  await backHome();

  // ⑧ 换一批失败可见（未配置 API → 服务端中文报错 → 顶部吐司）
  await openTaApp('微信');
  await wx.getByRole('button', { name: '我', exact: true }).click();
  await page.waitForTimeout(400);
  await wx.getByText('服务', { exact: true }).click();
  await page.waitForTimeout(900);
  t('钱包页有换一批', (await peekWin.getByRole('button', { name: '换一批钱包账单' }).count()) > 0);
  await peekWin.getByRole('button', { name: '换一批钱包账单' }).click();
  let toastSeen = false;
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(500);
    const el = page.locator('[data-testid="peek-gen-error"]');
    if ((await el.count()) > 0) {
      toastSeen = true;
      const txt = await el.innerText();
      t('换一批失败吐司可见（不再静默）', txt.includes('换一批没成功'), txt);
      break;
    }
  }
  if (!toastSeen) t('换一批失败吐司可见（不再静默）', false, '10s 内未出现吐司');

  // ⑨ 信息 App：发消息输入框清空
  await backHome();
  await openTaApp('信息');
  const smsWin = peekWin;
  await smsWin.getByText('王小雨', { exact: true }).first().click();
  await page.waitForTimeout(700);
  const smsInput = smsWin.locator('textarea[aria-label="消息输入"]');
  if ((await smsInput.count()) === 0) {
    t('信息 App 打开王小雨对话', false, '输入框没找到');
  } else {
    await smsInput.click();
    await smsInput.type('短信测试');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    const smsAfter = await smsInput.evaluate((el) => el.value !== undefined ? el.value : el.innerText);
    t('信息 App 发送后输入框清空', smsAfter === '', `实际:${JSON.stringify(smsAfter)}`);
    t('信息 App 消息上屏', (await smsWin.getByText('短信测试').count()) > 0);
  }

  // ⑩ 零 pageerror
  t('全程零 pageerror', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

  console.log(`\n== v4.9.91 e2e: ${pass} PASS / ${fail} FAIL ==`);
  await browser.close();
  await db.$disconnect();
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error('E2E crashed:', e);
  process.exit(1);
});
