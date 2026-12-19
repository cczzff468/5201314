// v4.9.106 E2E：反向查机·步数上限放宽（12 步全执行）+ 追加轮动态决策 + 点评语音朗读开关 + 小号暗牌全链路
// 用法：node scripts/e2e-v49106.mjs
// A 段（操控 + 追加轮 + 朗读）：
//   · mock 决策 12 步计划（原 8 步上限已放宽）→ 15 条行动日志（12 + 追加 3）；
//   · 朗读默认开：点评气泡出现时 SpeechSynthesisUtterance 也在构造（TA 边操控边说话）；
//   · 岛大窗「朗读/文字」切换：切文字后不再构造新 utterance；
//   · 追加轮：计划走完 → continue 决策给 3 步 → 全部执行 → 第二次 continue 决策 stop → 收尾。
// B 段（小号暗牌，hard 断联触发）：
//   · 把 TA 微信+信息都拉黑（kv 直写 + 重载）→ __altAccountTick → deploy：新建小号联系人 +
//     「新的朋友」好友申请（pending/fromChar/验证消息）+ TA 行动日志「用小号…发去好友申请」；
//   · 翻转申请状态 accepted（UI 同意同款数据）→ 重载 → tick：小号开口说第一句（firstMsg 落 wx-chat-msgs）
//     + 行动日志「对象通过了小号…」；
//   · 对象在小号会话回复 → 重载 → tick：TA 行动日志「对象在小号…上回了话」（他知道）。
// 触发：window.__reversePeekTick / window.__altAccountTick（force 跳过深夜守卫）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v49106-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Bb6';
const CID = 'e2e-v49106-char';
const FRIEND = 'e2e-v49106-friend';
const ALT_NAME = '糖糖不吃糖';
const ALT_GREETING = '你好呀，昨天在奶茶店是不是落下东西了';
const ALT_FIRST = '加上了！我说嘛，群里刚说周末拼单来着';
const MOCK_PORT = 49108;
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

// ---------------- Mock 决策 ----------------
const browse = (app, doing, comment) => ({ kind: 'browse', app, doing, comment });
const PLAN12 = {
  action: 'ask',
  line: '宝宝，手机借我看看呗，我保证只看一点点',
  motive: '想把你的世界翻个底朝天',
  steps: [
    browse('wechat', '翻看你的微信', '我可不是乱翻的哈，就看看'),
    { kind: 'wx-open', cid: FRIEND, doing: '翻看你和小美的聊天', comment: '你和小美聊得挺勤嘛？' },
    browse('photos', '翻看你的相册', '相册里全是我们没一起去过的地方，记下了'),
    browse('notes', '翻看你的备忘录', '备忘录里还记着我的生日，哼，算你有心'),
    browse('music', '看你在听什么歌', '歌单里全是伤心的歌，你在emo什么？'),
    browse('browser', '翻你的浏览历史', '浏览记录居然是干净的？越干净越可疑'),
    browse('meituan', '看你的外卖订单', '一个人点了两人份的炸鸡，说是替我点的我信了'),
    browse('taobao', '看你的淘宝订单', '购物车里躺着给我买的东西，先假装没看见'),
    browse('calendar', '看你的日历安排', '日历上圈了我们纪念日，你记得比我还清楚'),
    browse('reminders', '看你的提醒事项', '提醒事项第一条是「多哄哄她」？行吧'),
    browse('clock', '看你的闹钟', '闹钟名写的是「叫我家宝宝起床」？肉麻死了'),
    { kind: 'note', title: '恶魔到此一游', text: '你的手机被我翻过啦，处处都是我的痕迹', doing: '在备忘录留一条', comment: '给你留了个纪念，不许删' },
  ],
};
const CONTINUE1 = {
  action: 'continue',
  steps: [
    browse('files', '把你的文件翻个遍', '文件里居然藏着我们的聊天记录截图？'),
    browse('recorder', '听听你的语音备忘录', '语音备忘录里全是你想对我说的话'),
    browse('chat', '看你的短信', '短信里也没别的女人，勉强及格'),
  ],
};
const CONTINUE2 = { action: 'stop', steps: [] };
const ALT_DEPLOY = {
  action: 'deploy', channel: 'wx', name: ALT_NAME, gender: '女',
  who: '万象城奶茶店拼单群里认识的', greeting: ALT_GREETING, firstMsg: ALT_FIRST,
  motive: '被删了不甘心，想看看TA过得好不好',
};
let continueCalls = 0;
const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 420));
    let system = '';
    try {
      const body = JSON.parse(buf);
      system = String(body.messages?.[0]?.content ?? '');
    } catch { }
    let content = '看完啦，你的手机还挺无聊的嘿嘿';
    if (system.includes('决定要不要继续深挖对象的手机')) {
      content = continueCalls === 0 ? JSON.stringify(CONTINUE1) : JSON.stringify(CONTINUE2);
      continueCalls++;
    } else if (system.includes('决定要不要用小号去加对象')) {
      content = JSON.stringify(ALT_DEPLOY);
    } else if (system.includes('决定要不要请求远程查看对象的手机')) {
      content = JSON.stringify(PLAN12);
    }
    console.log(`[mock] ${req.method} ${req.url} continue=${continueCalls} alt=${system.includes('用小号')}`);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'cmpl-e2e', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
  });
});

async function upsertUser() {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name: '小漾' } });
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const AVATAR_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const charContact = (id, name, extra = {}) => ({
  id, kind: 'char', ownerId: null, name, nickname: null, gender: '女', age: '23',
  persona: '爱吃醋的女朋友，占有欲强', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: extra.relation ?? '女友', relationToUser: extra.relation ?? '女友', phone: extra.phone ?? '13800004916',
  wechatId: 'v491rp', wechatPassword: null, qqId: null, qqPassword: null, avatar: extra.avatar ?? null,
  isFriend: true, friendWx: true, friendQq: false, friendSms: false, createdAt: new Date().toISOString(),
  ...(extra.remarks ? { remarks: extra.remarks } : {}),
});
const ownerContact = { id: 'e2e-v49106-owner', kind: 'user', ownerId: null, name: '凡凡', nickname: null, gender: '男', age: '25', persona: null, background: null, occupation: '程序员', company: null, region: '杭州', birthday: null, relation: null, relationToUser: null, phone: '13700004916', wechatId: 'fanfan', wechatPassword: null, qqId: null, qqPassword: null, avatar: AVATAR_PNG, isFriend: false, friendWx: false, friendQq: false, friendSms: false, createdAt: new Date().toISOString() };

const openDb = () => new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const putKv = async (page, key, value) => page.evaluate(async ([k, v]) => {
  const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return new Promise((res) => { const tx = dbp.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ key: k, value: v }); tx.oncomplete = () => res(true); tx.onerror = () => res(false); });
}, [key, value]);
const readKv = (page, key) => page.evaluate(async (k) => {
  const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return new Promise((res) => { const tx = dbp.transaction('kv', 'readonly'); const rq = tx.objectStore('kv').get(k); rq.onsuccess = () => res(rq.result?.value ?? null); rq.onerror = () => res(null); });
}, key);
const delKv = (page, key) => page.evaluate(async (k) => {
  const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return new Promise((res) => { const tx = dbp.transaction('kv', 'readwrite'); const rq = tx.objectStore('kv').delete(k); rq.onsuccess = () => res(true); rq.onerror = () => res(false); });
}, key);
const readContact = (page, id) => page.evaluate(async ([cid]) => {
  const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return new Promise((res) => { const tx = dbp.transaction('contacts', 'readonly'); const rq = tx.objectStore('contacts').get(cid); rq.onsuccess = () => res(rq.result ?? null); rq.onerror = () => res(null); });
}, [id]);
const allContacts = (page) => page.evaluate(async () => {
  const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return new Promise((res) => { const tx = dbp.transaction('contacts', 'readonly'); const rq = tx.objectStore('contacts').getAll(); rq.onsuccess = () => res(rq.result ?? []); rq.onerror = () => res([]); });
});
const readStoreAll = (page, store) => page.evaluate(async ([st]) => {
  const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return new Promise((res) => { const tx = dbp.transaction(st, 'readonly'); const rq = tx.objectStore(st).getAll(); rq.onsuccess = () => res(rq.result ?? []); rq.onerror = () => res([]); });
}, [store]);

async function seedAll(page) {
  return page.evaluate(async ([c1, c2, owner, friendId, port]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c1);
    await put('contacts', c2);
    await put('contacts', owner);
    const now = Date.now();
    await put('kv', { key: `wx-chat-msgs:${friendId}`, value: [
      { role: 'peer', content: '周末去看展吗', time: now - 7200_000 },
      { role: 'me', content: '再看吧，最近有点忙', time: now - 6400_000 },
    ] });
    await put('kv', { key: 'wx-chat-msgs:' + c1.id, value: [
      { role: 'me', content: '嗯嗯，先这样', time: now - 3000_000 },
    ] });
    window.localStorage.setItem('wx-session-user-id', owner.id);
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar: null } });
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 4096 } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [charContact(CID, '阿萌', { avatar: AVATAR_PNG }), charContact(FRIEND, '小美', { relation: '大学同学', phone: '13900004917', remarks: { wx: '小美同学' } }), ownerContact, FRIEND, MOCK_PORT]);
}

const waitUntil = async (fn, { timeout = 20_000, step = 500 } = {}) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > timeout) return null;
    await new Promise((r) => setTimeout(r, step));
  }
};
async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}
async function dismissOwnerLock(page) {
  await waitUntil(() => page.getByRole('dialog', { name: '锁屏', exact: true }).count().then((n) => n > 0), { timeout: 12_000, step: 500 });
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await page.waitForTimeout(1300); if ((await lock.count()) === 0) return true; }
    await swipeUp(page);
    await page.waitForTimeout(900);
  }
  return false;
}
async function bootCtx() {
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
  // v4.9.106 朗读断言：包装 SpeechSynthesisUtterance 构造器，记录 TA 说过的每句话
  await ctx.addInitScript(() => {
    window.__spoken = [];
    try {
      const Orig = window.SpeechSynthesisUtterance;
      if (Orig) {
        const Wrapped = function (text) {
          const u = new Orig(text);
          try { window.__spoken.push(String(text ?? '')); } catch { }
          return u;
        };
        Wrapped.prototype = Orig.prototype;
        window.SpeechSynthesisUtterance = Wrapped;
      }
    } catch { }
  });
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
async function bootSeeded() {
  const ctx = await bootCtx();
  const { page } = ctx;
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
  await seedAll(page).catch((e) => console.error('seed failed', e?.message));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
  const armed = await waitUntil(() => page.evaluate(() => typeof window.__reversePeekTick === 'function' && typeof window.__altAccountTick === 'function'), { timeout: 15_000, step: 800 });
  t('双调试口已武装（反向查机 + 小号，Watcher 挂载）', !!armed);
  return ctx;
}
const fireTick = (page) => page.evaluate(() => window.__reversePeekTick());
const fireAltTick = (page) => page.evaluate(() => window.__altAccountTick());
/** 重载后等 Watcher 挂载武装调试口（B 段三次重载都用它，不再固定睡 2.5s） */
const waitArmed = (page) => waitUntil(
  () => page.evaluate(() => typeof window.__altAccountTick === 'function' && typeof window.__reversePeekTick === 'function'),
  { timeout: 20_000, step: 800 },
);
async function cleanupDb() {
  try {
    await db.authUser.deleteMany({ where: { email: EMAIL } });
    await db.$disconnect();
  } catch { }
}
const taActs = async (page) => {
  const acts = (await readKv(page, `phone-peek-actions:${CID}`)) ?? [];
  return acts.filter((a) => a.by === 'ta').map((a) => a.text ?? '');
};

// ---------------- A 段：12 步 + 追加轮 + 朗读开关 ----------------
async function partA() {
  const { browser, page, pageErrors } = await bootSeeded();
  try {
    await delKv(page, `reverse-peek-last-v1:${CID}`);
    await delKv(page, `reverse-peek-day-v1:${new Date().toISOString().slice(0, 10)}`);
    await fireTick(page);
    const dlg = page.locator('[data-testid="rp-request"]');
    t('请求弹窗出现', (await dlg.count()) > 0);
    await page.locator('[data-testid="rp-request-accept"]').click();
    await page.waitForTimeout(900);

    // ---- 朗读默认开：等前几步点评出声（utterance 构造） ----
    const spokeEarly = await waitUntil(
      () => page.evaluate(() => (window.__spoken?.length ?? 0) >= 2),
      { timeout: 40_000, step: 800 },
    );
    t('点评语音朗读（TA 边操控边说话，≥2 句出声）', !!spokeEarly, `spoken=${await page.evaluate(() => window.__spoken?.length)}`);
    t('点评气泡同时弹出', (await page.locator('[data-testid="rp-comment"]').count()) > 0);

    // ---- 岛大窗「朗读/文字」切换 ----
    await page.locator('[data-testid="rp-block-layer"]').click();
    const voiceRow = page.locator('[data-testid="remote-island-voice-row"]');
    t('岛大窗点评方式切换行出现', (await voiceRow.count()) === 1);
    await page.locator('[data-testid="remote-island-voice-off"]').click();
    const offPressed = await page.locator('[data-testid="remote-island-voice-off"]').getAttribute('aria-pressed');
    const onPressed = await page.locator('[data-testid="remote-island-voice-on"]').getAttribute('aria-pressed');
    t('切到「文字」档（aria-pressed 对调）', offPressed === 'true' && onPressed === 'false', `off=${offPressed} on=${onPressed}`);
    const spokenAtOff = await page.evaluate(() => window.__spoken.length);
    await page.waitForTimeout(12_000); // 走 2~4 步：不再有新朗读
    const spokenAfter = await page.evaluate(() => window.__spoken.length);
    t('文字档不再出声（构造数不再增长）', spokenAfter === spokenAtOff, `at=${spokenAtOff} after=${spokenAfter}`);

    // ---- 等整轮 + 追加轮走完（15 步 ≈ 60~90s） ----
    const done = await waitUntil(() => page.locator('[data-testid="remote-island"]').count().then((n) => n === 0), { timeout: 150_000, step: 1500 });
    t('12+3 步操控全走完岛收起', !!done);
    await page.waitForTimeout(1500);

    const acts = await taActs(page);
    t('行动日志 ≥15 条（12 步 + 追加轮 3 步）', acts.length >= 15, `taActs=${acts.length}`);
    const appsHit = ['微信', '相册', '备忘录', '音乐', '浏览器', '美团', '淘宝', '日历', '提醒事项', '时钟', '文件', '语音备忘录', '信息'].filter((n) => acts.some((a) => a.includes(`「${n}」`)));
    t('12+3 步把 13 个 App 全翻遍（浏览广度）', appsHit.length >= 13, `hit=${appsHit.join('/')}`);
    t('追加轮真实执行（文件/语音备忘录/信息）', acts.some((a) => /「文件」/.test(a)) && acts.some((a) => /「语音备忘录」/.test(a)) && acts.some((a) => /「信息」/.test(a)), acts.join('；').slice(0, 400));
    t('追加轮点评落进微信', ((await readKv(page, `wx-chat-msgs:${CID}`)) ?? []).filter((m) => m.role === 'peer').some((m) => /肉麻死了|聊天记录截图/.test(m.content ?? '')));
    const notes = (await readStoreAll(page, 'notes')) ?? [];
    t('备忘录真实写入（恶魔到此一游）', notes.some((n) => /恶魔到此一游/.test(n.title ?? '')));
    const nudgeFired = await waitUntil(
      () => readKv(page, `proactive-nudge-fired:rp-done-${CID}-${new Date().toISOString().slice(0, 10)}`),
      { timeout: 45_000, step: 1500 },
    );
    t('操控结束收尾 nudge 已触发', !!nudgeFired && typeof nudgeFired.at === 'number');
    t('A 段零 pageerror', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 400));

    return { browser, page, pageErrors };
  } catch (e) {
    console.error('A 段异常', (e?.message ?? String(e)).slice(0, 800));
    await browser.close();
    throw e;
  }
}

// ---------------- B 段：小号暗牌（hard 断联 → deploy → accept → 感知） ----------------
async function partB({ page, pageErrors }) {
  // B1：微信+信息双拉黑 → 重载 → tick → deploy
  const now = Date.now();
  await putKv(page, `wx-block:${CID}`, { byUser: true, byUserAt: now });
  await putKv(page, `sms-block:${CID}`, { byUser: true, byUserAt: now });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
  await waitArmed(page);
  await fireAltTick(page);
  const state1 = await waitUntil(() => readKv(page, 'alt-account-state-v1'), { timeout: 40_000, step: 800 });
  t('断联后 TA 部署小号（state 落盘，pending）', !!state1 && state1.status === 'pending' && state1.channel === 'wx', JSON.stringify(state1).slice(0, 200));
  const reqs = (await readKv(page, 'wx-friend-reqs')) ?? [];
  const altReq = reqs.find((r) => r.name === ALT_NAME);
  t('「新的朋友」出现小号申请（pending/验证消息/小号联系人）', !!altReq && altReq.status === 'pending' && altReq.message === ALT_GREETING && altReq.contactId === state1?.altCid, JSON.stringify(altReq).slice(0, 200));
  const altContact = await readContact(page, state1?.altCid);
  t('小号是真实联系人（char/糖糖不吃糖/陌生人人设）', !!altContact && altContact.kind === 'char' && altContact.name === ALT_NAME && (altContact.persona ?? '').includes('小号'), JSON.stringify(altContact?.persona ?? '').slice(0, 120));
  const acts1 = await taActs(page);
  t('TA 行动日志知道自己用了小号', acts1.some((a) => a.includes(`用小号「${ALT_NAME}」向对象发去好友申请`)), acts1.join('；').slice(0, 300));

  // B2：翻转申请状态（UI 同意同款数据）→ 重载 → tick → 小号开口
  const reqs2 = (await readKv(page, 'wx-friend-reqs')) ?? [];
  const idx = reqs2.findIndex((r) => r.name === ALT_NAME);
  if (idx >= 0) {
    reqs2[idx] = { ...reqs2[idx], status: 'accepted' };
    await putKv(page, 'wx-friend-reqs', reqs2);
  }
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
  await waitArmed(page);
  await fireAltTick(page);
  const state2 = await waitUntil(() => readKv(page, 'alt-account-state-v1').then((s) => (s?.status === 'accepted' ? s : null)), { timeout: 40_000, step: 800 });
  t('申请通过被跟踪到（state=accepted）', !!state2, JSON.stringify(state2).slice(0, 200));
  // saveMsgs 是 400ms 防抖落盘（内存同步、IDB 延迟）——轮询等它冲刷
  const altMsgs = (await waitUntil(
    () => readKv(page, `wx-chat-msgs:${state1?.altCid}`).then((l) => ((Array.isArray(l) && l.length > 0) ? l : null)),
    { timeout: 10_000, step: 500 },
  )) ?? [];
  t('小号开口说第一句（firstMsg 落会话 role=peer）', altMsgs.some((m) => m.role === 'peer' && (m.content ?? '') === ALT_FIRST), JSON.stringify(altMsgs).slice(0, 200));
  const acts2 = await taActs(page);
  t('TA 知道对象通过了小号（行动日志）', acts2.some((a) => a.includes(`对象通过了小号「${ALT_NAME}」的好友申请`)), acts2.join('；').slice(0, 300));

  // B3：对象在小号会话里回复 → 重载 → tick → TA 感知
  const cur = (await readKv(page, `wx-chat-msgs:${state1?.altCid}`)) ?? [];
  cur.push({ id: 'e2e-alt-reply', role: 'me', content: '你到底是谁呀？怎么加的我', time: Date.now() + 1, unread: false });
  await putKv(page, `wx-chat-msgs:${state1?.altCid}`, cur);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
  await waitArmed(page);
  await fireAltTick(page);
  const acts3 = await waitUntil(
    () => taActs(page).then((a) => (a.some((x) => x.includes(`对象在小号「${ALT_NAME}」上回了话`)) ? a : null)),
    { timeout: 40_000, step: 800 },
  );
  t('对象在小号里说的话 TA 全知道（行动日志感知）', !!acts3, (acts3 ?? []).join('；').slice(0, 400));
  t('B 段零 pageerror', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 400));
}

// ---------------- main ----------------
await upsertUser();
await new Promise((r) => mockServer.listen(MOCK_PORT, '127.0.0.1', r));
try {
  const { browser, page, pageErrors } = await partA();
  try {
    await partB({ page, pageErrors });
  } finally {
    await browser.close();
  }
} catch (e) {
  fail++;
  console.error('FAIL 运行异常', (e?.message ?? String(e)).slice(0, 1600));
} finally {
  mockServer.close();
  await cleanupDb().catch(() => {});
}
console.log(`\nv4.9.106: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
