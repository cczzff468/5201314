// v4.9.89 E2E：查手机第 13 轮 UI 修正全链路（真浏览器）
// ① 选择页：锁屏开关行还在，但说明提示与页脚 AI 提示已删
// ② 进 TA 手机（seed 直接给 pack：微信聊天含 表情包/语音/图片 三种媒体行）
//    外观 dark 生效（根节点 dark 类）+ 微信通讯录无关系标签 + 聊天页右上角无 TA 标签
//    表情包落真图（img）、语音落真气泡（playbackable）、输入框占位符为空
// ③ 信息 App：真人短信会话加号面板 = 机主三宫格（相机/图片/文字图片）；占位符为空
// ④ 钱包：银行卡 → 详情页（卡类型/持卡人/所属银行/银行卡号 + 余额）；提示全删
// ⑤ 主题 App：无「恢复」按钮提示文案；外观/图标可选且持久化（选择深色 → TA 屏 dark 类）
// ⑥ 天气/照片/备忘录：AI 提示全删；照片查看器占位无圆角；备忘录左上无返回、标题可点返回
// ⑦ 文件 App：iOS 同款（浏览/最近项目底栏 + 我的 iPhone 存储卡 + 文件夹宫格 + 详情抽屉）
// ⑧ 音乐首页无一起听横幅（无会话时也不出现）；全程零 pageerror
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4989a@qq.com', PWD = 'Test4989Aa1';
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
    return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: 'v4989a' } });
  }
  return db.authUser.create({ data: { email: EMAIL, name: 'v4989a', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const CID = 'e2e-v4989-char';
const CONTACT = {
  id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友，和机主异地恋，喜欢奶茶和猫',
  background: '在杭州读研，养了只灰猫叫年糕', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004989',
  wechatId: 'v4989peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
};

/** 种入联系人 + 完整 pack（含媒体行）+ 外观（dark）+ 关掉锁屏总开关 */
async function seedAll(page) {
  return page.evaluate(async ([c, pack, look, cid]) => {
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
    await put('kv', { key: `phone-peek-look:${cid}`, value: look });
    await put('kv', { key: 'phone-peek-lock-pref-v1', value: false });
  }, [CONTACT, PACK, LOOK, CID]);
}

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
        { me: false, text: '[表情包：开心小狗]' },
        { me: true, kind: 'voice', text: '好呀好呀，想死你了', dur: 5 },
        { me: false, kind: 'sticker', text: '开心小狗' },
        { me: true, kind: 'image', text: '年糕（我的猫在键盘上睡觉）' },
        { me: false, text: '哈哈这就是你天天说的年糕？' },
      ],
    },
    {
      peer: '妈妈', relation: '妈妈',
      lines: [
        { me: false, text: '天冷了记得加衣服' },
        { me: true, text: '知道啦妈，你也注意身体' },
      ],
    },
  ],
  moments: [{ text: '今天的天空好好看', when: '3小时前', likes: ['王小雨'], comments: [] }],
  album: [{ title: '年糕', desc: '灰猫趴在键盘上睡觉（午后窗边）' }],
  notes: [{ title: '给他的惊喜', text: '订好那家餐厅\n藏好礼物', when: '昨天' }],
  events: [{ when: '周六 14:00', what: '和他视频', tag: '约会' }],
  songs: [
    { song: '小情歌', artist: '苏打绿' },
    { song: '想去海边', artist: '夏日入侵企画' },
    { song: '简单爱', artist: '周杰伦' },
  ],
  sms: [
    { from: '王小雨', text: '奶茶店新口味超好喝！', when: '2小时前' },
    { from: '10086', text: '您本月流量已用尽', when: '昨天' },
  ],
  calls: [
    { name: '妈妈', kind: 'in', when: '昨天 20:12' },
    { name: '王小雨', kind: 'out', when: '周一 10:03' },
  ],
  weather: {
    city: '杭州', temp: 18, cond: '多云', high: 22, low: 12, apparent: 17, humidity: 62, wind: '东风 2 级',
    hours: [{ when: '现在', temp: 18, cond: '多云' }, { when: '15时', temp: 19, cond: '晴' }],
    days: [{ day: '今天', cond: '多云', high: 22, low: 12 }, { day: '明天', cond: '小雨', high: 19, low: 13 }],
  },
  wallet: {
    balance: 520.13,
    bills: [{ title: '一点点奶茶', amount: 18, when: '昨天', kind: 'out' }, { title: '妈妈发的红包', amount: 200, when: '上周', kind: 'in' }],
    bankCards: [{ bank: '招商银行', tail: '6688', balance: 18652.4 }],
    lcq: { balance: 800, yesterday: 0.06, total: 2.3, rate: '1.9130%' },
    familyCards: [{ who: '宝宝', relation: '对象', dir: 'out', monthlyLimit: 520, used: 66 }],
  },
  playlists: [{ name: '想他的时候听', desc: '异地恋电台', when: '上周' }],
  apps: {
    files: [
      { title: '毕业论文初稿.txt', text: '第三章还差实验数据……先睡了，明天再改。', when: '昨天', tag: '学习' },
      { title: '奶茶探店清单.txt', text: '1. 一点点（新口味）\n2. 茶百道\n3. 霸王茶姬', when: '3天前', tag: '生活' },
      { title: '年糕疫苗记录.txt', text: '下次疫苗时间：下个月 8 号', when: '上周', tag: '生活' },
    ],
  },
};

const LOOK = { appearance: 'dark', iconStyle: 'glass' };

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

  const peekWin = page.getByRole('dialog', { name: '查手机' });
  /** 用 TA 手机自带的 Spotlight 打开任意 App（微信在第 3 页，直接点不到） */
  const openTaApp = async (appName) => {
    await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).click();
    await page.waitForTimeout(350);
    const spot = peekWin.locator('div[role="dialog"][aria-label="搜索 TA 的应用"]');
    await spot.locator('input').fill(appName);
    await page.waitForTimeout(300);
    await spot.getByRole('button', { name: `打开${appName}` }).click();
    await page.waitForTimeout(900);
  };
  /** 一路返回 TA 主屏（搜索胶囊重新可见即到底） */
  const backHome = async () => {
    for (let i = 0; i < 16; i++) {
      if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) return;
      let clicked = false;
      for (const nm of ['返回 TA 的主屏', '返回主屏幕', '收起一起听', '返回']) {
        const b = peekWin.getByRole('button', { name: nm, exact: true }).first();
        if ((await b.count()) > 0) {
          await b.click().catch(() => {});
          clicked = true;
          await page.waitForTimeout(320);
          break;
        }
      }
      if (!clicked) {
        const anyBack = peekWin.locator('button[aria-label="返回"]').first();
        if ((await anyBack.count()) > 0) { await anyBack.click().catch(() => {}); await page.waitForTimeout(320); }
      }
    }
  };
  const openPeekApp = async () => {
    await page.getByRole('button', { name: '搜索应用', exact: true }).click();
    await page.getByPlaceholder('搜索应用').fill('查手机');
    await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
    await page.waitForTimeout(1200);
  };
  await openPeekApp();

  // ① 选择页：v4.9.90 机主令「TA 的手机锁屏开关删除，不需要开关」——开关行应已退役
  t('选择页显示 TA 阿萌', (await peekWin.getByRole('button', { name: /阿萌/ }).count()) > 0);
  t('选择页锁屏开关已删（v4.9.90 机主令）', (await peekWin.getByText('TA 的手机锁屏', { exact: true }).count()) === 0);
  t('锁屏开关说明提示已删', (await peekWin.getByText('去问 TA 也许能问到').count()) === 0);
  t('选择页页脚 AI 提示已删', (await peekWin.getByText('TA 手机里的内容由 AI 按人设与你们的记忆生成').count()) === 0);

  // ② 进 TA 手机（锁屏总开关已关：直进主屏）
  await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
  await page.waitForTimeout(1800);
  const peekRoot = peekWin.locator('[data-peek-scope]').first();
  t('TA 屏根节点存在', (await peekRoot.count()) > 0);
  const rootCls = (await peekRoot.getAttribute('class')) || '';
  t('外观 dark 真生效（根节点 dark 类）', rootCls.includes('dark'), rootCls);
  await page.screenshot({ path: '/tmp/v4989-1-home-dark.png' });

  // 微信（Spotlight 打开）
  await openTaApp('微信');
  await peekWin.getByTestId('peek-wx-tab-contacts').click();
  await page.waitForTimeout(400);
  t('微信通讯录无「大学室友」关系标签', (await peekWin.getByText('大学室友').count()) === 0);
  await peekWin.getByRole('button', { name: /雨宝/ }).first().click();
  await page.waitForTimeout(600);
  t('聊天页右上角无关系标签', (await peekWin.getByText('TA 的大学室友').count()) === 0);
  t('表情包行落真图', (await peekWin.locator('img[alt="开心小狗"]').count()) > 0);
  t('语音行落真气泡', (await peekWin.getByTestId('peek-chat-bubble-voice').count()) > 0);
  t('语音气泡带真实时长（5″）', (await peekWin.getByTestId('peek-wx-voice-dur').first().innerText()).includes('5'));
  t('图片行落图片气泡（占位卡带标题/描述）', (await peekWin.getByText('我的猫在键盘上睡觉').count()) > 0);
  t('真实聊天记录提示已删', (await peekWin.getByText('保存在这部手机里的真实聊天记录').count()) === 0);
  const taInput = peekWin.getByTestId('peek-wx-chat-input');
  t('微信输入框占位符为空', ((await taInput.getAttribute('placeholder')) ?? '') === '');
  t('「替TA回一句」占位符已删', (await peekWin.getByText('替 TA 回一句，或说说你是谁').count()) === 0);
  await page.screenshot({ path: '/tmp/v4989-2-wx-chat-media.png' });

  // 语音气泡可点（v4.9.100 起气泡本体就是播放钮——机主同款几何，点气泡任意处播/停）
  const voiceBtn = peekWin.getByTestId('peek-chat-bubble-voice').first();
  const voiceIsBtn = (await voiceBtn.evaluate((el) => el.tagName)).toLowerCase() === 'button';
  t('语音气泡本身是播放钮（机主同款）', voiceIsBtn);
  const voiceAria = (await voiceBtn.getAttribute('aria-label')) ?? '';
  t('语音气泡可播放（aria 播放语音）', /播放语音|暂停语音/.test(voiceAria), voiceAria);

  // 返回微信主页 → 我页提示
  await peekWin.getByRole('button', { name: '返回会话列表' }).click();
  await page.waitForTimeout(300);
  await peekWin.getByTestId('peek-wx-tab-me').click();
  await page.waitForTimeout(400);
  t('我页人设展示提示已删', (await peekWin.getByText('资料按 TA 的人设展示').count()) === 0);

  // 微信钱包：银行卡详情（我 → 服务 → 钱包 → 银行卡 → 详情；服务入口在「我」tab）
  await peekWin.getByTestId('peek-wx-services-entry').click();
  await page.waitForTimeout(500);
  await peekWin.getByText('钱包', { exact: true }).click();
  await page.waitForTimeout(500);
  await peekWin.getByText('银行卡', { exact: true }).first().click();
  await page.waitForTimeout(500);
  t('银行卡页有实体卡', (await peekWin.getByTestId('peek-card-item-0').count()) > 0);
  await peekWin.getByTestId('peek-card-item-0').click();
  await page.waitForTimeout(500);
  t('银行卡详情页打开', (await peekWin.getByTestId('peek-card-detail').count()) > 0);
  t('银行卡详情有持卡人行', (await peekWin.getByText('持卡人', { exact: true }).count()) > 0);
  t('银行卡详情有卡号行', (await peekWin.getByText('银行卡号', { exact: true }).count()) > 0);
  t('支付密码 AI 演示提示已删', (await peekWin.getByText('只在这台「TA 的手机」里演示').count()) === 0);
  await page.screenshot({ path: '/tmp/v4989-3-bankcard-detail.png' });

  // 回 TA 主屏
  await backHome();

  // ③ 信息 App（Dock 常驻）：真人短信会话
  await peekWin.getByRole('button', { name: '打开信息' }).click();
  await page.waitForTimeout(700);
  await peekWin.getByText('王小雨', { exact: true }).first().click();
  await page.waitForTimeout(600);
  const smsInput = peekWin.getByRole('textbox', { name: '消息输入' });
  t('短信输入框占位符为空', ((await smsInput.getAttribute('placeholder')) ?? '') === '');
  t('「替TA回条短信」占位符已删', (await peekWin.getByText('替 TA 回条短信').count()) === 0);
  await peekWin.getByTestId('peek-composer-plus').click();
  await page.waitForTimeout(400);
  const plusLabels = await peekWin.getByTestId('peek-plus-panel').locator('button').allInnerTexts();
  const plusText = plusLabels.join('|');
  t('短信加号面板 = 机主三宫格（相机/图片/文字图片）', plusText.includes('相机') && plusText.includes('图片') && plusText.includes('文字图片') && !plusText.includes('红包'), plusText);
  await page.screenshot({ path: '/tmp/v4989-4-sms-plus.png' });

  // 回主屏 → ④ 主题 App
  await backHome();
  await openTaApp('主题');
  t('主题页无「当前用的是…外观」提示', (await peekWin.getByText('TA 的手机当前用的是').count()) === 0);
  t('主题页无「图标与外观只在这页」提示', (await peekWin.getByText('图标与外观只在这页里看看就好').count()) === 0);
  t('主题页无「分别上传」提示', (await peekWin.getByText('主屏与锁屏可以分别上传不同的图').count()) === 0);
  // 选择浅色外观 → dark 类应消失（真选择）
  await peekWin.getByRole('button', { name: '浅色' }).click();
  await page.waitForTimeout(400);
  const rootCls2 = (await peekRoot.getAttribute('class')) || '';
  t('外观选择真生效（浅色后 dark 类消失）', !rootCls2.includes('dark'), rootCls2);
  // 选回深色 → dark 类回来；图标选毛玻璃
  await peekWin.getByRole('button', { name: '深色' }).click();
  await peekWin.getByRole('button', { name: '毛玻璃图标' }).click();
  await page.waitForTimeout(400);
  const rootCls3 = (await peekRoot.getAttribute('class')) || '';
  t('外观/图标选择持久化（dark 回归）', rootCls3.includes('dark'), rootCls3);
  const lookAfter = await page.evaluate(async (cid) => {
    const dbp = await new Promise((res, rej) => {
      const r = indexedDB.open('ios-phone-db');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return await new Promise((res, rej) => {
      const tx = dbp.transaction('kv', 'readonly');
      const q = tx.objectStore('kv').get(`phone-peek-look:${cid}`);
      q.onsuccess = () => res(q.result?.value ?? null);
      q.onerror = () => rej(q.error);
    });
  }, CID);
  t('外观/图标已落 kv', !!lookAfter && lookAfter.appearance === 'dark' && lookAfter.iconStyle === 'glass', JSON.stringify(lookAfter));
  await page.screenshot({ path: '/tmp/v4989-5-theme.png' });

  // ⑤ 天气
  await backHome();
  await openTaApp('天气');
  t('天气 AI 虚构提示已删', (await peekWin.getByText('由 AI 按 TA 的人设与所在城市虚构').count()) === 0);

  // ⑥ 照片：查看器占位无圆角 + 生图提示删
  await backHome();
  await openTaApp('照片');
  t('照片页生图配置提示已删', (await peekWin.getByText('配置好生图后').count()) === 0);
  await peekWin.getByRole('button', { name: '年糕' }).first().click();
  await page.waitForTimeout(500);
  const viewerCard = peekWin.getByRole('dialog', { name: '照片查看器' }).locator('div.bg-white').first();
  const viewerCls = (await viewerCard.getAttribute('class')) || '';
  t('照片查看器占位无圆角', !viewerCls.includes('rounded-[20px]'), viewerCls);

  // ⑦ 备忘录：左上无返回、点标题返回、无 AI 脚注
  await peekWin.getByRole('button', { name: '关闭查看器' }).click();
  await page.waitForTimeout(300);
  await backHome();
  await openTaApp('备忘录');
  t('备忘录 AI 生成提示已删', (await peekWin.getByText('TA 的备忘录由 AI 按人设').count()) === 0);
  const goldBack = peekWin.getByRole('button', { name: '返回', exact: true });
  t('备忘录左上无返回按钮', (await goldBack.count()) === 0);
  const titleBack = peekWin.getByRole('button', { name: '返回主屏幕' });
  t('备忘录标题可点返回', (await titleBack.count()) > 0);
  await page.screenshot({ path: '/tmp/v4989-6-notes.png' });
  await titleBack.first().click();
  await page.waitForTimeout(400);

  // ⑧ 文件 App（iOS 同款）
  await openTaApp('文件');
  t('文件页有「最近项目」底栏', (await peekWin.getByRole('tab', { name: '最近项目' }).count()) > 0);
  t('文件页有浏览底栏', (await peekWin.getByRole('tab', { name: '浏览' }).count()) > 0);
  t('文件页有文件行', (await peekWin.getByRole('button', { name: /毕业论文初稿/ }).count()) > 0);
  await peekWin.getByRole('tab', { name: '浏览' }).click();
  await page.waitForTimeout(400);
  t('浏览页有「阿萌 的 iPhone」存储卡', (await peekWin.getByText('阿萌 的 iPhone').count()) > 0);
  t('浏览页有文件夹宫格', (await peekWin.getByText('学习', { exact: true }).count()) > 0);
  await peekWin.getByRole('button', { name: '打开文件夹 生活' }).click();
  await page.waitForTimeout(400);
  t('文件夹过滤生效（生活 2 个项目）', (await peekWin.getByText('2 个项目').count()) > 0);
  await peekWin.getByRole('button', { name: /奶茶探店清单/ }).click();
  await page.waitForTimeout(400);
  t('文件详情抽屉看全文', (await peekWin.getByText('茶百道').count()) > 0);
  await page.screenshot({ path: '/tmp/v4989-7-files.png' });
  await peekWin.getByRole('button', { name: '完成' }).click();
  await page.waitForTimeout(300);
  await backHome();

  // ⑨ 音乐首页无一起听横幅（无会话）
  await openTaApp('音乐');
  t('音乐首页无一起听横幅', (await peekWin.getByText('正在和机主一起听').count()) === 0);
  t('音乐 AI 提示已删（加载文案中性）', (await peekWin.getByText('AI 正在翻').count()) === 0);

  t('全程零 pageerror', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

  await browser.close();
  await db.$disconnect();
  console.log(`\n== v4.9.89 peek e2e: ${pass} PASS / ${fail} FAIL ==`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('E2E crashed:', e);
  process.exit(1);
});
