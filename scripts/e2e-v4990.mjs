// v4.9.90 E2E：查手机第 14 轮（真浏览器，无 LLM——结构/流程/持久化全链）
// ① 选择页：锁屏总开关行已删（无「TA 的手机锁屏」按钮/switch）
// ② 进 TA 手机恒过锁屏（seed kv 密码 0618）→ 上滑 → 键盘 → 输 0000 报错 → 输 0618 解锁
// ③ 微信：语音气泡宽度随时长（seed dur=4 与 dur=40 两条，宽差 ≥ 60px）
// ④ 持久化：给「雨宝」发一条消息 → 返回会话列表 → 再进 → 消息还在（kv 落盘）
// ⑤ 「对面好像察觉到」横幅全 UI 不存在
// ⑥ 发现→主题：主题/气泡/自定义CSS 三 Tab + 样式/颜色/收藏夹区块；换古早主题 →
//    回聊天根节点 data-rt-theme="true"（换了主题的 UI 跟机主一样换底）
// ⑦ 文件：点文件进独立详情页（无抽屉；内容卡 + 全文可见）
// ⑧ 浏览器：历史/收藏双内层 tab（网站/视频）；问答/TA帖徽标 + 评论；视频 18+ 徽标 →
//    点开出年龄确认弹窗 → 取消不进；普通视频详情 = 文字版 + 评论
// ⑨ 信息 App：给王小雨发消息 → 返回重进 → 消息还在（PeekPeerChatPage kv 持久化）
// ⑩ 全程零 pageerror
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = 'e2e-v4990a@qq.com', PWD = 'Test4990Aa1';
const CID = 'e2e-v4990-char';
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
    return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: 'v4990a' } });
  }
  return db.authUser.create({ data: { email: EMAIL, name: 'v4990a', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const CONTACT = {
  id: CID, kind: 'char', ownerId: null, name: '阿萌', nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友，和机主异地恋，喜欢奶茶和猫',
  background: '在杭州读研，养了只灰猫叫年糕', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004990',
  wechatId: 'v4990peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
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
        { me: true, kind: 'voice', text: '好呀好呀，说定了', dur: 4 },
        { me: false, kind: 'voice', text: '太好了太好了，我把攻略都做好了，就等你回来，咱们周六上午出发先去湖边拍照，中午吃那家浙菜，下午奶茶逛街一条龙，想想就开心', dur: 40 },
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
    history: {
      sites: [
        {
          title: '杭州适合情侣约会的餐厅推荐', domain: 'www.zhihu.com', when: '2小时前', kind: 'qa',
          text: '想给宝宝订纪念日餐厅',
          content: '问题：杭州适合情侣约会的餐厅推荐？高赞回答：西湖国宾馆·湖畔咖啡厅适合看日落，金沙厅适合正式纪念日，记得提前一周订窗边位。',
          comments: [{ name: '糖炒栗子', text: '金沙厅窗边yyds 去年纪念日去的' }, { name: 'momo', text: 'mark了 下个月对象生日用' }],
        },
        {
          title: '异地恋怎么给对方惊喜', domain: 'tieba.baidu.com', when: '昨天', kind: 'post',
          text: 'TA自己发的求助帖',
          content: '男朋友下个月生日，我们异地，想给他寄一箱他念叨过的东西，再写十九封信，会不会太做作呀？',
          comments: [{ name: '路过的小鹿', text: '不会！他收到绝对哭死' }],
        },
      ],
      videos: [
        {
          title: '小猫第一次看到雪', caption: '年糕同款 reactions', platform: 'bilibili', dur: '3:12', when: '昨天',
          text: '视频里一只灰猫第一次见到窗外的雪，先试探地伸出爪子拍了拍玻璃，然后整个扑上去滑了个跟头，爬起来一脸懵地盯着窗外，配了旁白「南方猫对雪的全部想象」，最后猫把脸贴在玻璃上睡着了。',
          comments: [{ name: '猫奴一号', text: '这就是我家猫看雪的样子' }],
        },
        {
          title: '深夜独享的珍藏片单（完整版）', caption: '进来看就知道了', platform: '微博', dur: '18:22', when: '3天前',
          nsfw: true, text: '到底删减了什么，完整版点开看',
          comments: [{ name: '吃瓜群众', text: '居然能刷到这个' }],
        },
      ],
    },
    favorites: { sites: [], videos: [] },
  },
  playlists: [{ name: '想他的时候听', desc: '异地恋电台', when: '上周' }],
  apps: {
    files: [
      { title: '毕业论文初稿.txt', text: '第三章还差实验数据……先睡了，明天再改。', when: '昨天', tag: '学习' },
      { title: '奶茶探店清单.txt', text: '1. 一点点\n2. 茶百道', when: '3天前', tag: '生活' },
    ],
  },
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
    // v4.9.90：seed 锁屏密码（hasPwd 走 kv —— e2e 不依赖 LLM 生成）
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '我们在一起的日子呀', hasPwd: true, setAt: Date.now() } });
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

  // 打开查手机
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(1200);
  const peekWin = page.getByRole('dialog', { name: '查手机' });

  // ① 选择页：锁屏开关行已删
  t('选择页显示 TA 阿萌', (await peekWin.getByRole('button', { name: /阿萌/ }).count()) > 0);
  t('锁屏总开关行已删', (await peekWin.getByRole('switch', { name: 'TA 的手机锁屏开关' }).count()) === 0);
  t('锁屏开关文字行已删', (await peekWin.getByText('TA 的手机锁屏', { exact: true }).count()) === 0);

  // ② 进 TA 手机恒过锁屏
  await peekWin.getByRole('button', { name: /阿萌/ }).first().click();
  await page.waitForTimeout(1600);
  const taLock = page.getByRole('dialog', { name: '阿萌 的手机锁屏' });
  t('TA 锁屏出现（无开关也恒上锁）', (await taLock.count()) > 0);
  await swipeUp(page);
  await page.waitForTimeout(700);
  t('密码键盘出现', (await page.locator('body').innerText()).includes('输入密码'));
  // 输错一次
  for (const k of ['0', '0', '0', '0']) await page.keyboard.press(k);
  await page.waitForTimeout(900);
  t('输 0000 报「密码错误」', (await page.locator('body').innerText()).includes('密码错误'));
  // 输对 → 解锁
  for (const k of ['0', '6', '1', '8']) await page.keyboard.press(k);
  await page.waitForTimeout(1200);
  t('输 0618 解锁进主屏', (await taLock.count()) === 0 && (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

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
      for (const nm of ['返回 TA 的主屏', '回浏览器首页', '返回主屏幕', '收起一起听', '返回']) {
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
        if ((await anyBack.count()) > 0) { await anyBack.click().catch(() => {}); await page.waitForTimeout(320); break; }
        const prefBack = peekWin.locator('button[aria-label^="返回"], button[aria-label^="回到"]').first();
        if ((await prefBack.count()) > 0) { await prefBack.click().catch(() => {}); await page.waitForTimeout(320); }
      }
    }
  };

  // ③ 微信：语音气泡宽度随时长
  await openTaApp('微信');
  await peekWin.getByRole('button', { name: /雨宝/ }).first().click();
  await page.waitForTimeout(700);
  const voices = peekWin.locator('[data-testid="peek-chat-bubble-voice"]');
  const vc = await voices.count();
  t('语音气泡渲染（两条）', vc >= 2, `count=${vc}`);
  if (vc >= 2) {
    const w0 = await voices.nth(0).evaluate((el) => el.getBoundingClientRect().width);
    const w1 = await voices.nth(1).evaluate((el) => el.getBoundingClientRect().width);
    const big = Math.max(w0, w1), small = Math.min(w0, w1);
    t('长语音气泡比短语音宽 ≥ 60px', big - small >= 60, `short=${small.toFixed(0)} long=${big.toFixed(0)}`);
  }
  await page.screenshot({ path: '/tmp/v4990-1-voice-width.png' });

  // ④ 持久化（微信）：发消息 → 退 → 重进还在
  const taInput = peekWin.getByTestId('peek-wx-chat-input');
  await taInput.fill('e2e-persist-wx-4990');
  await taInput.press('Enter');
  await page.waitForTimeout(1200);
  t('发出的消息上屏', (await peekWin.getByText('e2e-persist-wx-4990').count()) > 0);
  await peekWin.getByRole('button', { name: '返回会话列表' }).click();
  await page.waitForTimeout(500);
  await peekWin.getByRole('button', { name: /雨宝/ }).first().click();
  await page.waitForTimeout(800);
  t('退出微信再进：消息还在（kv 持久化）', (await peekWin.getByText('e2e-persist-wx-4990').count()) > 0);

  // ⑤ 察觉横幅不存在
  t('「对面好像察觉到」横幅已删', (await peekWin.getByText(/对面好像察觉到/).count()) === 0);

  // ⑥ 发现→主题：三 Tab + 区块 + 换主题真生效
  await peekWin.getByRole('button', { name: '返回会话列表' }).click();
  await page.waitForTimeout(300);
  await peekWin.getByTestId('peek-wx-tab-discover').click();
  await page.waitForTimeout(400);
  await peekWin.getByText('主题', { exact: true }).first().click();
  await page.waitForTimeout(700);
  t('主题页三 Tab（主题/气泡/自定义CSS）', (await peekWin.getByRole('tab', { name: '气泡' }).count()) > 0 && (await peekWin.getByRole('tab', { name: '自定义CSS' }).count()) > 0);
  await peekWin.getByRole('tab', { name: '气泡' }).click();
  await page.waitForTimeout(500);
  const bubbleTxt = await peekWin.innerText();
  t('气泡 Tab 有「样式/颜色/收藏夹」区块', bubbleTxt.includes('样式') && bubbleTxt.includes('颜色') && bubbleTxt.includes('收藏夹'));
  t('气泡 Tab 有 HSL 三滑条（色相/饱和/明度）', bubbleTxt.includes('色相') && bubbleTxt.includes('饱和') && bubbleTxt.includes('明度'));
  await peekWin.getByRole('tab', { name: '主题' }).click();
  await page.waitForTimeout(500);
  t('主题 Tab 有材质主题卡（默认主题/古早）', (await peekWin.getByTestId('peek-bubble-theme-retro').count()) > 0);
  await page.screenshot({ path: '/tmp/v4990-2-theme-page.png' });
  await peekWin.getByTestId('peek-bubble-theme-retro').click();
  await page.waitForTimeout(500);
  // 回聊天 → 换了主题的 UI（根节点 data-rt-theme）：主题页返回 → 切回微信 tab → 开会话
  await peekWin.getByRole('button', { name: '返回', exact: true }).first().click();
  await page.waitForTimeout(500);
  await peekWin.getByTestId('peek-wx-tab-chats').click();
  await page.waitForTimeout(400);
  await peekWin.getByRole('button', { name: /雨宝/ }).first().click();
  await page.waitForTimeout(800);
  const chatRoot = peekWin.locator('[data-rt-theme="true"]');
  t('换古早主题后聊天页 rt 底色生效', (await chatRoot.count()) > 0);
  await page.screenshot({ path: '/tmp/v4990-3-retro-chat.png' });
  // 换回默认
  await peekWin.getByRole('button', { name: '返回会话列表' }).click();
  await page.waitForTimeout(300);
  await peekWin.getByTestId('peek-wx-tab-discover').click();
  await page.waitForTimeout(300);
  await peekWin.getByText('主题', { exact: true }).first().click();
  await page.waitForTimeout(600);
  await peekWin.getByTestId('peek-bubble-theme-default').click();
  await page.waitForTimeout(400);
  await backHome();

  // ⑦ 文件：独立详情页
  await openTaApp('文件');
  await peekWin.getByRole('button', { name: '打开 毕业论文初稿.txt' }).click();
  await page.waitForTimeout(700);
  const filesTxt = await peekWin.innerText();
  t('文件详情独立页（内容卡）', filesTxt.includes('内容') && filesTxt.includes('第三章还差实验数据'));
  t('详情页无「完成」抽屉按钮', (await peekWin.getByRole('button', { name: '完成', exact: true }).count()) === 0);
  await page.screenshot({ path: '/tmp/v4990-4-file-detail.png' });
  await peekWin.getByRole('button', { name: '返回 TA 的主屏' }).first().click().catch(() => {});
  await page.waitForTimeout(400);
  await backHome();

  // ⑧ 浏览器
  await openTaApp('浏览器');
  await peekWin.getByRole('button', { name: '历史记录', exact: true }).first().click();
  await page.waitForTimeout(800);
  t('历史页内层双 Tab（网站/视频）', (await peekWin.getByRole('tab', { name: '网站' }).count()) > 0 && (await peekWin.getByRole('tab', { name: '视频' }).count()) > 0);
  // 站点详情：内容 + 类型徽标 + 评论
  await peekWin.getByRole('button', { name: /杭州适合情侣约会/ }).click();
  await page.waitForTimeout(700);
  let siteTxt = await peekWin.innerText();
  t('问答帖徽标在', siteTxt.includes('问答'));
  t('站点详情：问答内容在', siteTxt.includes('金沙厅'));
  t('站点详情：评论区在', siteTxt.includes('评论 2') && siteTxt.includes('糖炒栗子'));
  await peekWin.getByRole('button', { name: '返回历史记录' }).click();
  await page.waitForTimeout(600);
  // TA 的帖子徽标（详情页）
  await peekWin.getByRole('button', { name: /异地恋怎么给对方惊喜/ }).click();
  await page.waitForTimeout(700);
  siteTxt = await peekWin.innerText();
  t('TA 的帖子徽标在', siteTxt.includes('TA 的帖子') || siteTxt.includes('TA 发布的内容'));
  await peekWin.getByRole('button', { name: '返回历史记录' }).click();
  await page.waitForTimeout(600);
  // 视频分段：18+ 徽标 → 年龄弹窗
  await peekWin.getByRole('tab', { name: '视频' }).click();
  await page.waitForTimeout(600);
  t('视频行文案在', (await peekWin.getByText('年糕同款 reactions').count()) > 0);
  t('18+ 徽标在', (await peekWin.getByText('18+', { exact: true }).count()) > 0);
  await peekWin.getByRole('button', { name: /珍藏片单/ }).click();
  await page.waitForTimeout(700);
  const alertDlg = page.getByRole('alertdialog', { name: '成人内容提示' });
  t('点 18+ 视频出年龄确认弹窗', (await alertDlg.count()) > 0);
  t('弹窗有「仅限年满 18 周岁」提示', (await alertDlg.innerText()).includes('仅限年满 18 周岁'));
  await page.screenshot({ path: '/tmp/v4990-5-agegate.png' });
  await alertDlg.getByRole('button', { name: '取消' }).click();
  await page.waitForTimeout(500);
  t('取消后不进详情（无内容卡）', (await peekWin.getByText(/视频内容 ·/).count()) === 0);
  // 普通视频详情：文字版 + 评论
  await peekWin.getByRole('button', { name: /小猫第一次看到雪/ }).click();
  await page.waitForTimeout(800);
  /* v4.9.100 详情重做：头部改「视频内容 ·（状态）」——文字版三字退役；点播放后逐句展开 */
  t('普通视频详情：内容卡在', (await peekWin.getByText(/视频内容 ·/).count()) > 0);
  await peekWin.locator('[data-testid="peek-br-video-play"]').click().catch(() => {});
  await page.waitForTimeout(600);
  t('普通视频详情：内容展开（雪的句子出现）', (await peekWin.getByText(/南方猫对雪的全部想象/).count()) > 0 || (await peekWin.getByTestId('peek-br-video-lines').innerText().catch(() => '')).length > 0);
  t('普通视频详情：评论区在', (await peekWin.getByText('猫奴一号').count()) > 0);
  await page.screenshot({ path: '/tmp/v4990-6-video-detail.png' });
  await backHome();

  // ⑨ 信息 App：持久化
  await openTaApp('信息');
  await peekWin.getByText('王小雨', { exact: true }).first().click();
  await page.waitForTimeout(700);
  const smsInput = peekWin.getByRole('textbox', { name: '消息输入' });
  await smsInput.fill('e2e-persist-sms-4990');
  await smsInput.press('Enter');
  await page.waitForTimeout(1200);
  t('短信发出上屏', (await peekWin.getByText('e2e-persist-sms-4990').count()) > 0);
  await peekWin.getByRole('button', { name: /返回/ }).first().click().catch(() => {});
  await page.waitForTimeout(600);
  await backHome();
  await openTaApp('信息');
  await peekWin.getByText('王小雨', { exact: true }).first().click();
  await page.waitForTimeout(800);
  t('退出信息再进：消息还在（kv 持久化）', (await peekWin.getByText('e2e-persist-sms-4990').count()) > 0);
  await page.screenshot({ path: '/tmp/v4990-7-sms-persist.png' });

  // ⑩ pageerror
  t('全程零 pageerror', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

  console.log(`\n===== v4.9.90 e2e: ${pass} PASS / ${fail} FAIL =====`);
  await browser.close();
  await db.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('E2E crashed:', e);
  process.exit(1);
});
