// v4.9.100 E2E：查手机第 24 轮（真浏览器——真实通话镜像 / 我的头像 / 语音留言 /
// 机主添加（备忘录·提醒·闹钟·日程）/ 真实语音气泡·机主同款几何 / 联系人大标题 / 主屏整理）
// 用法：node scripts/e2e-v49100.mjs <mode>   calls | add | wx | full
//   · calls = 电话 App：机主与 TA 的真实通话（call-logs 镜像：呼入 + 通话时长 + 机主头像）+
//             生成的「与机主通话」退役 + 语音留言 tab（miss 带 note 可念）
//   · add   = 机主在 TA 手机里添加：备忘录（新建备忘录钮→整页→保存→「凡凡写」标记）/
//             提醒事项（新提醒→弹层→保存）/ 闹钟（+→07:30）/ 日历（+→日程）+ 行动日志落 kv
//   · wx    = 我们会话：真实语音消息渲染机主同款语音气泡（气泡本体是播放钮 + 时长 + 无波形条）+
//             图片占位白灰卡（无渐变）+ 未配置时点按不出声不炸
//   · full  = 三段连跑（每段独立全新浏览器——沙箱 renderer 同会话连开多页会被静默回收）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v49100-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Aa1';
const CID = 'e2e-v49100-char';
const MOCK_PORT = 49100;
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

// ---------------- 本地 Mock LLM（换一批只点名单段，回一份只带该段的包） ----------------
const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 700));
    let sections = [];
    try { sections = JSON.parse(buf).sections ?? []; } catch { }
    const payloadPack = {};
    if (sections.includes('calls')) {
      payloadPack.calls = [
        { name: '妈妈', kind: 'miss', when: '昨天 20:11', note: '萌萌啊，妈给你煲了汤放冰箱了，记得热一下再喝，别老点外卖。' },
        { name: '导师周老师', kind: 'in', when: '昨天 16:40' },
        { name: '凡凡', kind: 'in', when: '前天 21:04' },
      ];
    }
    const payload = { id: 'cmpl-e2e', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ createdAt: Date.now(), ...payloadPack }) }, finish_reason: 'stop' }] };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  });
});

async function upsertUser() {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const AVATAR_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const baseContact = (name) => ({
  id: CID, kind: 'char', ownerId: null, name, nickname: null, gender: '女', age: '23',
  persona: '活泼爱撒娇的女朋友', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: '女友', relationToUser: '女友', phone: '13800004910',
  wechatId: 'v491peek', wechatPassword: null, qqId: null, qqPassword: null, avatar: null,
  isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date().toISOString(),
});

const SEED_PACK = {
  createdAt: Date.now(),
  device: { model: 'iPhone 15', wallpaper: '西湖晚霞', battery: 72, carrier: '中国移动', storage: '256G 还剩 88G' },
  remark: '宝宝',
  calls: [
    { name: '凡凡', kind: 'in', when: '昨天 21:04' }, // 生成版「与机主通话」——应被真实通话顶掉
    { name: '妈妈', kind: 'miss', when: '昨天 20:11', note: '萌萌啊，妈给你煲了汤放冰箱了，记得热一下再喝，别老点外卖。' },
  ],
  wxChats: [
    { peer: '雨宝', relation: '大学室友', lines: [{ me: false, text: '周末回学校不' }, { me: true, text: '回！约食堂' }] },
  ],
  notes: [{ title: '给宝宝的生日惊喜', text: '偷偷订了12月的展览票', when: '3天前' }],
  events: [{ when: '周六 19:00', what: '和宝宝看电影', tag: '约会' }],
  status: { events: [], spots: [], activities: [], dream: '', routine: '' },
  songs: [{ song: '晚风心里吹', artist: '彭佳慧' }],
  browser: { history: { sites: [], videos: [] }, favorites: { sites: [], videos: [] } },
  apps: { reminders: [{ title: '交论文初稿', text: '周五前', when: '明天 10:00', tag: '未完成' }], clock: [{ title: '07:12', text: '起床闹钟', when: '', tag: '' }], recorder: [{ title: '哼歌片段', text: '随便哼的两句', when: '昨天', tag: '' }] },
};

async function seedAll(page, { pack, realCalls = false, realVoice = false }) {
  return page.evaluate(async ([c, cid, pk, doCalls, doVoice, avatar]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c);
    await put('kv', { key: `phone-peek-pack-v1:${cid}`, value: pk });
    await put('kv', { key: `phone-peek-lock:${cid}`, value: { pwd: '0618', hint: '', hasPwd: true, setAt: Date.now() } });
    if (doCalls) {
      /* 机主手机里的真实通话：昨晚 23:41 打给 TA 聊了 58 秒（direction=out → TA 手机里=呼入）；
         今早 TA 打来没接上（direction=missed → TA 手机里=呼出·未接通） */
      const t1 = Date.now() - 26 * 3600_000;
      const t2 = Date.now() - 9 * 3600_000;
      await put('call-logs', { id: 'e2e-real-1', number: '13800004910', contactId: cid, displayName: '凡凡', peerKind: 'char', avatar: null, direction: 'out', duration: 58, endReason: 'hangup', media: 'voice', createdAt: t1 });
      await put('call-logs', { id: 'e2e-real-2', number: '13800004910', contactId: cid, displayName: '凡凡', peerKind: 'char', avatar: null, direction: 'missed', duration: 0, endReason: 'no-answer', media: 'voice', createdAt: t2 });
      await put('voicemails', { id: 'e2e-vm-1', number: '13800004910', contactId: cid, displayName: '凡凡', peerKind: 'char', avatar: null, text: '我：晚上想吃什么？TA：想吃你上次带我去的那家火锅', kind: 'call', createdAt: t1 });
    }
    if (doVoice) {
      /* 机主微信里存的真实语音（TA 发的 5 秒）：进 TA 手机要渲染成真语音气泡 */
      await put('kv', { key: `wx-chat-msgs:${cid}`, value: [
        { role: 'user', content: '宝宝晚安', time: Date.now() - 7200_000 },
        { role: 'assistant', kind: 'voice', time: Date.now() - 7100_000, voice: { transcript: '晚安，做个好梦，明天给你带早饭', duration: 5, url: '' } },
      ] });
    }
    /* 机主头像（真实通话行/详情页头像断言用） */
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [baseContact('阿萌'), CID, pack, realCalls, realVoice, AVATAR_PNG]);
}

async function seedConfigAndProfile(page) {
  return page.evaluate(async ([port]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 2048 } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [MOCK_PORT]);
}

const readKv = (page, key) => page.evaluate(async (k) => {
  const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return new Promise((res) => { const tx = dbp.transaction('kv', 'readonly'); const rq = tx.objectStore('kv').get(k); rq.onsuccess = () => res(rq.result?.value ?? null); rq.onerror = () => res(null); });
}, key);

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

async function cleanupDb() {
  try {
    await db.contact.deleteMany({ where: { id: CID } });
    await db.authUser.deleteMany({ where: { email: EMAIL } });
    await db.$disconnect();
  } catch { }
}

async function bootCtx() {
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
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
  return { browser, page, pageErrors };
}

async function loginDone(page) {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
}

async function enterPeek(page, contactName) {
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill('查手机');
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开查手机"]').click();
  await page.waitForTimeout(1500);
  const peekWin = page.getByRole('dialog', { name: '查手机' });
  await peekWin.getByRole('button', { name: new RegExp(contactName) }).first().click();
  await page.waitForTimeout(2200);
  await peekWin.locator('text=向上轻扫以解锁').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(900);
  const taLockDlg = () => page.getByRole('dialog', { name: new RegExp(contactName + ' 的手机锁屏') });
  for (let round = 0; round < 4; round++) {
    if ((await taLockDlg().count()) === 0) break;
    await swipeUp(page);
    await page.waitForTimeout(1400);
    const pad = taLockDlg().locator('[aria-label="密码键盘"]');
    if ((await pad.count()) > 0) {
      for (const d of ['0', '6', '1', '8']) {
        await pad.getByRole('button', { name: d, exact: true }).first().click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(150);
      }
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
    await page.waitForTimeout(1000);
  };
  const backHome = async () => {
    for (let i = 0; i < 3; i++) {
      const back = peekWin.getByRole('button', { name: '返回主屏幕', exact: true }).first();
      if ((await back.count()) > 0) { await back.click(); await page.waitForTimeout(600); }
      if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) return;
    }
  };
  return { peekWin, openTaApp, backHome };
}

// ---------------- mode: calls（真实通话镜像 + 我的头像 + 语音留言） ----------------
async function modeCalls() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  await seedAll(page, { pack: SEED_PACK, realCalls: true }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await page.waitForTimeout(800);

  const { peekWin, openTaApp } = await enterPeek(page, '阿萌');
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);
  await openTaApp('电话');
  await page.waitForTimeout(1000);

  // ---- 最近通话：真实通话置顶（凡凡=机主，行内头像=机主头像 dataURL，呼入 + 通话 58 秒）----
  const listTxt = await peekWin.locator('[data-testid="peek-recents-list"]').innerText().catch(() => '');
  t('真实通话行在（凡凡）', /凡凡/.test(listTxt), listTxt.slice(0, 90));
  t('真实通话方向镜像（呼入 · 58秒）', /呼入/.test(listTxt) && /58\s*秒|58秒|58分58秒|通话 58/.test(listTxt), listTxt.slice(0, 120));
  t('真实通话（呼出 · 未接通）在', /未接通/.test(listTxt), listTxt.slice(0, 120));
  const ownerRow = peekWin.locator('[data-testid="peek-call-row-凡凡"]').first();
  const ownerRowHtml = (await ownerRow.innerHTML().catch(() => '')).slice(0, 400);
  t('凡凡行用机主真头像（data:image）', /<img[^>]+data:image/.test(ownerRowHtml), ownerRowHtml.slice(0, 120));
  t('生成版「与机主通话」退役（前天 21:04 不出现）', !/前天/.test(listTxt), listTxt.slice(0, 160));
  t('生成的其他通话还在（妈妈）', /妈妈/.test(listTxt), listTxt.slice(0, 120));

  // ---- 凡凡通话详情：真实时长 + 真实转写（voicemails kind=call 就近匹配；呼入行才带真转写）----
  await ownerRow.click();
  await page.waitForTimeout(1000);
  const realDetail = peekWin.getByText('你们真实打过的电话');
  t('真实通话详情（你们真实打过的电话）', (await realDetail.count()) > 0);
  const detailAll = await peekWin.innerText().catch(() => '');
  t('真实通话时长行（通话 58 秒）', /58\s*秒/.test(detailAll), detailAll.slice(0, 300));
  /* 点选呼入（00:21 那通）——真实转写就近匹配这一通 */
  const inRow = peekWin.locator('button[aria-label*="的通话内容"]').filter({ hasText: '呼入' }).first();
  if ((await inRow.count()) > 0) { await inRow.click(); await page.waitForTimeout(800); }
  const detailAll2 = await peekWin.innerText().catch(() => '');
  t('真实通话转写（想吃火锅）', /火锅/.test(detailAll2), detailAll2.slice(0, 300));

  // ---- 退出详情页回主屏（详情→列表→主屏两跳），再进电话翻语音留言 ----
  for (let i = 0; i < 4; i++) {
    const back = peekWin.getByRole('button', { name: '返回主屏幕', exact: true }).first();
    if ((await back.count()) > 0) { await back.click(); await page.waitForTimeout(700); }
    if ((await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0) break;
  }
  t('退回主屏成功', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);
  await openTaApp('电话');
  await page.waitForTimeout(900);
  await peekWin.getByRole('tab', { name: '语音留言' }).click();
  await page.waitForTimeout(700);
  const vmTxt = await peekWin.locator('[data-testid="peek-voicemail-list"]').innerText().catch(() => '');
  t('语音留言列表在（妈妈的留言）', /妈妈/.test(vmTxt) && /煲了汤/.test(vmTxt), vmTxt.slice(0, 120));
  t('留言行带播放钮', (await peekWin.locator('[data-testid="peek-voicemail-play"]').count()) > 0);

  t('calls 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- mode: add（机主在 TA 手机里添加四件套） ----------------
async function modeAdd() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  await seedAll(page, { pack: SEED_PACK }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await page.waitForTimeout(800);

  const { peekWin, openTaApp, backHome } = await enterPeek(page, '阿萌');
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  // ---- 备忘录：新建备忘录 → 整页 → 保存 → 「凡凡写的」标记 + kv ----
  await openTaApp('备忘录');
  await page.waitForTimeout(900);
  await peekWin.getByRole('button', { name: '新建备忘录' }).click();
  await page.waitForTimeout(700);
  t('新备忘录整页打开', (await peekWin.locator('[data-testid="peek-notes-compose-save"]').count()) > 0);
  await peekWin.getByLabel('备忘录标题').fill('周六的惊喜');
  await peekWin.getByLabel('备忘录正文').fill('订了 11:00 的展览，别迟到哦');
  await peekWin.locator('[data-testid="peek-notes-compose-save"]').click();
  await page.waitForTimeout(900);
  const notesTxt = await peekWin.innerText().catch(() => '');
  t('备忘录保存上屏（凡凡写的标记）', /凡凡写的/.test(notesTxt) && /周六的惊喜/.test(notesTxt), notesTxt.slice(0, 200));
  const notesExtra = await readKv(page, `phone-peek-extra-v1:${CID}:notes`);
  t('备忘录落 kv（换一批不清）', (notesExtra?.length ?? 0) >= 1 && /周六的惊喜/.test(notesExtra?.[0]?.title ?? ''), JSON.stringify(notesExtra ?? []).slice(0, 80));
  await backHome();

  // ---- 提醒事项：新提醒 → 弹层 → 保存 ----
  await openTaApp('提醒事项');
  await page.waitForTimeout(900);
  await peekWin.locator('[data-testid="peek-rem-add"]').click();
  await page.waitForTimeout(600);
  await peekWin.getByPlaceholder(/要提醒 TA 什么/).fill('记得吃胃药');
  await peekWin.locator('[data-testid="peek-rem-save"]').click();
  await page.waitForTimeout(800);
  const remTxt = await peekWin.innerText().catch(() => '');
  t('提醒保存上屏（凡凡加的）', /凡凡加的/.test(remTxt) && /记得吃胃药/.test(remTxt), remTxt.slice(0, 160));
  await backHome();

  // ---- 时钟：闹钟 + → 07:30 ----
  await openTaApp('时钟');
  await page.waitForTimeout(900);
  await peekWin.locator('[data-testid="peek-clock-add"]').click();
  await page.waitForTimeout(600);
  await peekWin.getByPlaceholder(/时间（如 07:30）/).fill('07:30');
  await peekWin.getByPlaceholder(/标签/).fill('叫 TA 起床');
  await peekWin.locator('[data-testid="peek-clock-save"]').click();
  await page.waitForTimeout(800);
  const clockTxt = await peekWin.innerText().catch(() => '');
  t('闹钟保存上屏（07:30 + 凡凡加的）', /07:30/.test(clockTxt) && /凡凡加的/.test(clockTxt), clockTxt.slice(0, 160));
  await backHome();

  // ---- 日历：+ → 日程 ----
  await openTaApp('日历');
  await page.waitForTimeout(900);
  await peekWin.locator('[data-testid="peek-cal-add"]').click();
  await page.waitForTimeout(600);
  await peekWin.getByPlaceholder(/日程内容/).fill('一起去西湖骑行');
  await peekWin.locator('[data-testid="peek-cal-save"]').click();
  await page.waitForTimeout(800);
  const calTxt = await peekWin.innerText().catch(() => '');
  t('日程保存上屏（凡凡加的 · 共 1 条）', /凡凡加的/.test(calTxt) && /一起去西湖骑行/.test(calTxt), calTxt.slice(0, 180));
  await backHome();

  // ---- 行动日志：四条都记了（TA 在真实聊天里都知道）----
  const actions = await readKv(page, `phone-peek-actions:${CID}`);
  const acts = (actions ?? []).map((a) => a.text ?? '').join('；');
  t('行动日志：备忘录已记', /备忘录/.test(acts), acts.slice(0, 120));
  t('行动日志：提醒已记', /提醒事项/.test(acts), acts.slice(0, 120));
  t('行动日志：闹钟已记', /闹钟/.test(acts), acts.slice(0, 120));
  t('行动日志：日程已记', /日历/.test(acts), acts.slice(0, 120));
  t('行动日志：翻了哪些 App 也记了', /打开了你的/.test(acts), acts.slice(0, 200));

  t('add 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- mode: wx（真实语音气泡·机主同款 + 图片白灰卡 + 联系人大标题） ----------------
async function modeWx() {
  const { browser, page, pageErrors } = await bootCtx();
  await loginDone(page);
  await seedAll(page, { pack: SEED_PACK, realVoice: true }).catch(() => {});
  await seedConfigAndProfile(page).catch(() => {});
  await loginDone(page);
  await page.waitForTimeout(800);

  const { peekWin, openTaApp, backHome } = await enterPeek(page, '阿萌');
  t('解锁进 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  // ---- 微信 → 我们（置顶会话）→ 真实语音消息渲染机主同款语音气泡 ----
  await openTaApp('微信');
  await page.waitForTimeout(1000);
  await peekWin.locator('[data-testid="peek-wx-chat-owner"]').click();
  await page.waitForTimeout(1000);
  const voice = peekWin.getByTestId('peek-chat-bubble-voice').first();
  t('真实语音消息渲染成语音气泡', (await voice.count()) > 0);
  if ((await voice.count()) > 0) {
    const voiceTag = (await voice.evaluate((el) => el.tagName)).toLowerCase();
    t('气泡本体是播放钮（机主同款，点气泡任意处播/停）', voiceTag === 'button', voiceTag);
    const voiceCls = (await voice.getAttribute('class')) ?? '';
    t('气泡是机主同款 wx-voice-bubble（42px 胶囊）', /wx-voice-bubble/.test(voiceCls) && /h-\[42px\]/.test(voiceCls), voiceCls.slice(0, 100));
    const voiceTxt = await voice.innerText();
    t('语音带时长（5″）', /5″/.test(voiceTxt), voiceTxt);
    const svgN = await voice.locator('svg.wx-voice-wave').count();
    t('机主同款喇叭图标在（菱形+弧线，无旧版波形条）', svgN >= 1, `svg=${svgN}`);
    const waveOld = await voice.locator('span[class*="w-[2.5px]"]').count();
    t('旧版波形条退役（微信端真机无波形）', waveOld === 0, `oldWave=${waveOld}`);
  }

  // ---- 会话列表预览：语音不折叠成「[语音]」，带转写 ----
  await peekWin.getByRole('button', { name: '返回会话列表' }).click();
  await page.waitForTimeout(600);
  const ownerRowTxt = await peekWin.locator('[data-testid="peek-wx-chat-owner"]').innerText().catch(() => '');
  t('会话预览带语音转写（晚安，做个好梦）', /晚安，做个好梦/.test(ownerRowTxt), ownerRowTxt.slice(0, 80));

  // ---- 联系人 App：大标题上移 + 无左上返回键 + 点标题返回 ----
  await backHome();
  await openTaApp('联系人');
  await page.waitForTimeout(1000);
  const ctTitle = peekWin.locator('[data-testid="peek-contacts-back"]');
  t('联系人页大标题在（可点返回）', (await ctTitle.count()) > 0 && /联系人/.test((await ctTitle.innerText()) ?? ''));
  const ctRootCls = await page.evaluate(() => document.querySelector('[data-testid="peek-contacts-back"]')?.closest('.relative')?.className ?? '');
  /* 左上角箭头式返回键（BackToHome）退役：返回主屏幕只剩大标题按钮（无 svg 图标钮） */
  const navBackIcon = await peekWin.locator('button[aria-label="返回主屏幕"] svg').count();
  t('左上角返回键已删（无箭头式返回钮，只剩大标题返回）', navBackIcon === 0, `navBackIcon=${navBackIcon}`);
  await ctTitle.click();
  await page.waitForTimeout(800);
  t('点「联系人」标题回 TA 主屏', (await peekWin.getByRole('button', { name: '搜索 TA 的应用' }).count()) > 0);

  // ---- 主屏整理：4 页（尾页补齐进 2/3 页后不再有空的第 5 页）----
  const pageCount = await page.evaluate(() => document.querySelectorAll('[data-testid="peek-pages-track"] > div').length);
  t('主屏整理成 4 页（无空尾页）', pageCount === 4, `pages=${pageCount}`);

  t('wx 模式零 pageerror', pageErrors.length === 0, pageErrors.join('; ').slice(0, 200));
  await browser.close();
}

// ---------------- main ----------------
const mode = process.argv[2] || 'full';
if (!['calls', 'add', 'wx', 'full'].includes(mode)) {
  console.error('用法: node scripts/e2e-v49100.mjs <calls|add|wx|full>');
  process.exit(1);
}
await new Promise((r) => mockServer.listen(MOCK_PORT, '127.0.0.1', r));
try {
  await upsertUser();
  if (mode === 'full') {
    await modeCalls();
    await modeAdd();
    await modeWx();
  } else if (mode === 'calls') await modeCalls();
  else if (mode === 'add') await modeAdd();
  else await modeWx();
} catch (err) {
  fail++;
  console.error('FATAL', err);
} finally {
  mockServer.close();
  await cleanupDb();
}
console.log(`\n== v4.9.100 e2e (${mode}): ${pass} PASS / ${fail} FAIL ==`);
process.exit(fail > 0 ? 1 : 0);
