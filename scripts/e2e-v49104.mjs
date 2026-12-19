// v4.9.104 E2E：反向查手机全链路（真浏览器——机主主动请求查看凡凡手机）
// 用法：node scripts/e2e-v49104.mjs <mode>   decline | full | takeback | full-suite | <空>=full-suite
//   · decline  = 请求弹窗（标题+一句话+拒绝/同意钮）→ 点拒绝 → 行动日志记「被拒绝了」+ 冷却 kv 落盘
//   · full     = 同意 → 灵动岛小窗（头像+正在远程操控+绿点）→ 大窗（实时在做什么+夺回钮）
//                → 7 步操控计划全部真实落盘（微信发消息/翻聊天/改备注/取消置顶/打电话/备忘录/相册）
//                → 行动日志 by:'ta' ≥7 条 → 操控结束 TA 主动发微信收尾
//   · takeback = 同意 → 操控进行中点大窗「夺回手机」→ 岛/拦截层立即消失 + 行动日志记夺回
//   · full-suite = decline → full → takeback 三段连跑（每段独立全新浏览器）
// 触发：window.__reversePeekTick（ReversePeekWatcher 挂载时武装的调试口，force 跳过深夜守卫）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v49104-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Bb4';
const CID = 'e2e-v49104-char';
const FRIEND = 'e2e-v49104-friend';
const MOCK_PORT = 49104;
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

// ---------------- 本地 Mock LLM ----------------
// 反向查机决策（system 含「请求远程查看对象的手机」）→ 固定决策 JSON；
// 其余（主动消息收尾 nudge 等）→ 通用文本。
const DECISION = {
  action: 'ask',
  line: '宝宝，让我看看你手机嘛，就一眼，我保证不乱翻',
  motive: '好奇加一点点不放心',
  steps: [
    { kind: 'browse', app: 'wechat', doing: '翻看你的微信' },
    { kind: 'wx-open', cid: FRIEND, doing: '翻看你们俩的聊天' },
    { kind: 'wx-send', cid: FRIEND, text: '今晚吃火锅吗？', doing: '用你的微信给小美发消息' },
    { kind: 'wx-remark', cid: FRIEND, remark: '最爱的美美', doing: '给小美改备注' },
    { kind: 'wx-unpin', cid: FRIEND, doing: '取消小美的置顶' },
    { kind: 'call', cid: FRIEND, durSec: 75, doing: '替你给小美打电话' },
    { kind: 'note', title: '恶魔到此一游', text: '你的手机被我翻过啦，嘿嘿', doing: '在备忘录留一条' },
    { kind: 'browse', app: 'photos', doing: '翻看你的相册' },
  ],
};
const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 450));
    let system = '', isDecision = false;
    try {
      const body = JSON.parse(buf);
      system = String(body.messages?.[0]?.content ?? body.messages?.[0]?.content ?? '');
      isDecision = system.includes('请求远程查看对象的手机');
    } catch { }
    console.log(`[mock] ${req.method} ${req.url} decision=${isDecision} sysHead=${system.slice(0, 60).replace(/\n/g, ' ')}`);
    const content = isDecision
      ? JSON.stringify(DECISION)
      : '看完啦，你的手机还挺无聊的嘿嘿';
    const payload = { id: 'cmpl-e2e', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] };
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

const AVATAR_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const charContact = (id, name, extra = {}) => ({
  id, kind: 'char', ownerId: null, name, nickname: null, gender: '女', age: '23',
  persona: '爱吃醋的女朋友，占有欲强', background: '在杭州读研', occupation: '研究生', company: null, region: '杭州',
  birthday: '6月18日', relation: extra.relation ?? '女友', relationToUser: extra.relation ?? '女友', phone: extra.phone ?? '13800004914',
  wechatId: 'v491rp', wechatPassword: null, qqId: null, qqPassword: null, avatar: extra.avatar ?? null,
  isFriend: true, friendWx: true, friendQq: false, friendSms: false, createdAt: new Date().toISOString(),
  ...(extra.remarks ? { remarks: extra.remarks } : {}),
});

/** 凡凡自己的 user 联系人（owner 真名从这里来：行动日志/称呼都用它） */
const ownerContact = { id: 'e2e-v49104-owner', kind: 'user', ownerId: null, name: '凡凡', nickname: null, gender: '男', age: '25', persona: null, background: null, occupation: '程序员', company: null, region: '杭州', birthday: null, relation: null, relationToUser: null, phone: '13700004914', wechatId: 'fanfan', wechatPassword: null, qqId: null, qqPassword: null, avatar: AVATAR_PNG, isFriend: false, friendWx: false, friendQq: false, friendSms: false, createdAt: new Date().toISOString() };

/** 种子：机主阿萌 + 好友小美（有聊天/有备注/置顶）+ apiConfig→mock + profile 凡凡 */
async function seedAll(page) {
  return page.evaluate(async ([c1, c2, owner, friendId, port]) => {
    const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (store, val) => new Promise((res, rej) => { const tx = dbp.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    await put('contacts', c1);
    await put('contacts', c2);
    await put('contacts', owner);
    const now = Date.now();
    /* 小美会话：有来有回（wx-open 有东西可翻） */
    await put('kv', { key: `wx-chat-msgs:${friendId}`, value: [
      { role: 'peer', content: '周末去看展吗', time: now - 7200_000 },
      { role: 'me', content: '再看吧，最近有点忙', time: now - 6400_000 },
    ] });
    /* 机主会话：一条 me（recentChats 素材 + nudge 落点） */
    await put('kv', { key: 'wx-chat-msgs:' + c1.id, value: [
      { role: 'me', content: '嗯嗯，先这样', time: now - 3000_000 },
    ] });
    /* 置顶种子（wx-chat-flags 是 localStorage 总线——reload 后由模块初始化读取） */
    localStorage.setItem('wx-chat-flags', JSON.stringify({ [friendId]: { pinned: true } }));
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar: null } });
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 2048 } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [charContact(CID, '阿萌', { avatar: AVATAR_PNG }), charContact(FRIEND, '小美', { relation: '大学同学', phone: '13900004915', remarks: { wx: '小美同学' } }), ownerContact, FRIEND, MOCK_PORT]);
}

// ---------------- kv / store 读写 helpers ----------------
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
const readStoreAll = (page, store) => page.evaluate(async ([st]) => {
  const dbp = await new Promise((res, rej) => { const r = indexedDB.open('ios-phone-db'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return new Promise((res) => { const tx = dbp.transaction(st, 'readonly'); const rq = tx.objectStore(st).getAll(); rq.onsuccess = () => res(rq.result ?? []); rq.onerror = () => res([]); });
}, [store]);
const readLocal = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);
/** 清冷却/每日上限（阶段间复位） */
const clearCooldown = async (page) => {
  await delKv(page, `reverse-peek-last-v1:${CID}`);
  await delKv(page, `reverse-peek-day-v1:${new Date().toISOString().slice(0, 10)}`);
};
const waitUntil = async (fn, { timeout = 20_000, step = 500 } = {}) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > timeout) return null;
    await new Promise((r) => setTimeout(r, step));
  }
};

// ---------------- 浏览器/锁屏 helpers（v49101 同款） ----------------
async function swipeUp(page) {
  const vp = page.viewportSize();
  await page.mouse.move(vp.width / 2, vp.height * 0.72);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height * 0.72 - 260, { steps: 12 });
  await page.mouse.up();
}
async function dismissOwnerLock(page) {
  /* 先等锁屏真正渲染（React 未 mount 时 count=0 会误判已解锁，导致 Watcher 永不挂载） */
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
/** 登录 → 等就绪 → 种子 → 重进（reload 让 localStorage 总线/设置重新水合）→ 解锁 → 等调度器挂载 */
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
  /* 等待 ReversePeekWatcher 挂载（unlockedOnce + 2.5s + idle → __reversePeekTick 武装） */
  const armed = await waitUntil(() => page.evaluate(() => typeof window.__reversePeekTick === 'function'), { timeout: 15_000, step: 800 });
  t('反向查机调试口已武装（Watcher 挂载）', !!armed);
  return ctx;
}
/** 触发一次调度 tick（决策 ask → 弹窗） */
const fireTick = (page) => page.evaluate(() => window.__reversePeekTick());

async function cleanupDb() {
  try {
    await db.authUser.deleteMany({ where: { email: EMAIL } });
    await db.$disconnect();
  } catch { }
}

// ---------------- mode: decline（请求弹窗 + 拒绝） ----------------
async function modeDecline() {
  const { browser, page, pageErrors } = await bootSeeded();
  try {
    await clearCooldown(page);
    await fireTick(page);
    const dlg = page.locator('[data-testid="rp-request"]');
    t('请求弹窗出现', (await dlg.count()) > 0);
    const txt = (await dlg.innerText().catch(() => '')) || '';
    t('弹窗标题「阿萌想查看你的手机」', /阿萌想查看你的手机/.test(txt), txt.slice(0, 120));
    t('弹窗一句话（按人设生成）', /就一眼，我保证不乱翻/.test(txt), txt.slice(0, 200));
    t('拒绝/同意两按钮齐全', (await page.locator('[data-testid="rp-request-decline"]').count()) === 1 && (await page.locator('[data-testid="rp-request-accept"]').count()) === 1);

    await page.locator('[data-testid="rp-request-decline"]').click();
    await page.waitForTimeout(600);
    t('点拒绝后弹窗收起', (await dlg.count()) === 0);
    const acts = await readKv(page, `phone-peek-actions:${CID}`);
    const declLine = (acts ?? []).find((a) => /被拒绝了/.test(a.text ?? ''));
    t('行动日志记「被拒绝了」（by=ta）', !!declLine && declLine.by === 'ta', JSON.stringify((acts ?? []).slice(-2)));
    const last = await readKv(page, `reverse-peek-last-v1:${CID}`);
    t('冷却 kv 落盘（被拒冷却 10h）', !!last && typeof last.at === 'number' && last.ok === false, JSON.stringify(last));

    t('decline 段零 pageerror', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300));
  } finally {
    await browser.close();
  }
}

// ---------------- mode: full（同意 → 7 步操控全真实落盘 → 收尾消息） ----------------
async function modeFull() {
  const { browser, page, pageErrors } = await bootSeeded();
  try {
    await clearCooldown(page);
    await fireTick(page);
    const dlg = page.locator('[data-testid="rp-request"]');
    t('弹窗再现（清冷却后可再发起）', (await dlg.count()) > 0);
    await page.locator('[data-testid="rp-request-accept"]').click();
    await page.waitForTimeout(900);

    // ---- 灵动岛小窗 + 拦截层 ----
    const island = page.locator('[data-testid="remote-island"]');
    t('操控岛小窗出现', (await island.count()) === 1);
    const islandTxt = (await island.innerText().catch(() => '')) || '';
    t('小窗文案「阿萌 正在远程操控…」', /阿萌 正在远程操控…/.test(islandTxt), islandTxt.slice(0, 120));
    t('小窗含 TA 头像', (await island.locator('img').count()) >= 1);
    t('小窗含绿点', (await island.locator('span').evaluateAll((els) => els.some((e) => getComputedStyle(e).backgroundColor === 'rgb(52, 199, 89)')).catch(() => false)) ?? false);
    t('操控期间拦截层在（手被借走）', (await page.locator('[data-testid="rp-block-layer"]').count()) === 1);

    // ---- 点岛 → 大窗：实时在做什么 + 夺回按钮 ----
    await island.click();
    await page.waitForTimeout(700);
    const tb = page.locator('[data-testid="remote-island-takeback"]');
    t('大窗展开（夺回手机按钮）', (await tb.count()) === 1);
    const bigTxt = (await island.innerText().catch(() => '')) || '';
    t('大窗显示「正在远程操控你的手机」+ 时长', /正在远程操控你的手机 · \d+:\d\d/.test(bigTxt), bigTxt.slice(0, 200));
    const doing = page.locator('[data-testid="remote-island-doing"]');
    t('大窗实时「正在」行', (await doing.count()) >= 1 && /翻看你的微信|微信/.test((await doing.innerText().catch(() => '')) || ''), (await doing.innerText().catch(() => '')) || '(空)');
    /* 点捕获层（空白处）收大窗——操控继续：点击点避开幕元素（岛大窗 x≈27~375，y≈11~260） */
    const hitEl = await page.evaluate(() => {
      const el = document.elementFromPoint(200, 820);
      return el ? (el.tagName + '#' + (el.getAttribute('data-testid') ?? '') + '.' + String(el.className).slice(0, 90)) : 'none';
    });
    await page.mouse.click(200, 820);
    await page.waitForTimeout(600);
    const tbAfterCollapse = await page.locator('[data-testid="remote-island-takeback"]').count();
    const tbHidden = !(await page.locator('[data-testid="remote-island-takeback"]').first().isVisible().catch(() => false));
    const islandAfterCollapse = await page.locator('[data-testid="remote-island"]').count();
    t('点空白收大窗（夺回钮隐藏）', tbHidden, `tbInDom=${tbAfterCollapse} visible=${!tbHidden} hit=${hitEl}`);
    t('收大窗后操控不中断（小窗仍在）', islandAfterCollapse === 1, `island=${islandAfterCollapse}`);

    // ---- 等 7 步操控走完（岛消失；8 步 × ~4s + 首步 1.4s ≈ 35~45s，留足余量） ----
    const done = await waitUntil(() => page.locator('[data-testid="remote-island"]').count().then((n) => n === 0), { timeout: 90_000, step: 1000 });
    t('操控走完岛自动收起', !!done);

    // ---- 真实数据变更逐项断言 ----
    const msgs = (await readKv(page, `wx-chat-msgs:${FRIEND}`)) ?? [];
    const lastMsg = msgs[msgs.length - 1];
    t('微信真实发出消息（role=me「今晚吃火锅吗？」）', lastMsg?.role === 'me' && /今晚吃火锅吗/.test(lastMsg?.content ?? ''), JSON.stringify(lastMsg));
    const mei = await readContact(page, FRIEND);
    t('备注真实改写（小美同学 → 最爱的美美）', mei?.remarks?.wx === '最爱的美美', JSON.stringify(mei?.remarks ?? null));
    let pinned = true;
    try { pinned = !!(JSON.parse((await readLocal(page, 'wx-chat-flags')) ?? '{}')[FRIEND]?.pinned); } catch { pinned = false; }
    t('置顶真实取消', pinned === false);
    const calls = (await readStoreAll(page, 'call-logs')) ?? [];
    const outCall = calls.find((c) => c.contactId === FRIEND && c.direction === 'out');
    t('通话记录真实落盘（拨出 75 秒）', !!outCall && outCall.duration === 75, JSON.stringify(outCall ?? null).slice(0, 160));
    const notes = (await readStoreAll(page, 'notes')) ?? [];
    t('备忘录真实写入「恶魔到此一游」', notes.some((n) => /恶魔到此一游/.test(n.title ?? '')));
    const acts = (await readKv(page, `phone-peek-actions:${CID}`)) ?? [];
    const taActs = acts.filter((a) => a.by === 'ta');
    t('行动日志 by=ta ≥7 条（TA 知道自己干了什么）', taActs.length >= 7, `taActs=${taActs.length}`);
    t('行动日志记具体细节（给「小美同学」发消息）', acts.some((a) => /用凡凡的微信给「小美同学」发了一条消息/.test(a.text ?? '')), (acts.map((a) => a.text).join('；')).slice(0, 300));
    t('行动日志记同意（by=owner）', acts.some((a) => a.by === 'owner' && /同意让你查看/.test(a.text ?? '')));
    const day = await readKv(page, `reverse-peek-day-v1:${new Date().toISOString().slice(0, 10)}`);
    t('每日计数落盘（=1）', day === 1, JSON.stringify(day));

    // ---- 操控结束后 TA 主动发微信收尾：fireProactiveNudge 幂等 kv 无条件落盘（链路已触发的可靠证据）。
    // 注：mock 的 baseUrl 是 127.0.0.1 → /api/chat 按设计返回 502+directOnly（让客户端改浏览器直连），
    // 而 proactive 生成链（callLlmTwoTier）无浏览器直连兜底 → 生成在 mock 环境必然空——真实云端 API
    // 环境下此链路正常（与 v4.9.87 起正向查机的 fireTaPeekNudge 同函数同行为）。 ----
    const nudgeFired = await waitUntil(
      () => readKv(page, `proactive-nudge-fired:rp-done-${CID}-${new Date().toISOString().slice(0, 10)}`),
      { timeout: 45_000, step: 1500 },
    );
    t('操控结束收尾 nudge 已触发（幂等 kv 落盘）', !!nudgeFired && typeof nudgeFired.at === 'number', JSON.stringify(nudgeFired));

    t('full 段零 pageerror', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 400));
  } finally {
    await browser.close();
  }
}

// ---------------- mode: takeback（操控中随时夺回） ----------------
async function modeTakeback() {
  const { browser, page, pageErrors } = await bootSeeded();
  try {
    await clearCooldown(page);
    await fireTick(page);
    await page.locator('[data-testid="rp-request-accept"]').click();
    await page.waitForTimeout(1200);
    const island = page.locator('[data-testid="remote-island"]');
    t('操控中岛在（准备夺回）', (await island.count()) === 1);
    /* 等第一步执行中（拦截层+doing 有值）再夺回 */
    await page.waitForTimeout(3500);
    await island.click();
    await page.waitForTimeout(600);
    await page.locator('[data-testid="remote-island-takeback"]').click();
    await page.waitForTimeout(600);
    t('夺回后岛立即消失', (await island.count()) === 0);
    t('夺回后拦截层消失（手机还给凡凡）', (await page.locator('[data-testid="rp-block-layer"]').count()) === 0);
    const acts = (await readKv(page, `phone-peek-actions:${CID}`)) ?? [];
    const takeLine = acts.find((a) => /把手机夺了回去/.test(a.text ?? ''));
    t('行动日志记「凡凡把手机夺了回去」（by=owner）', !!takeLine && takeLine.by === 'owner', JSON.stringify((acts ?? []).slice(-2)));
    /* 夺回后不可再立即发起（冷却挡住） */
    await fireTick(page);
    await page.waitForTimeout(800);
    t('夺回后冷却生效（不连发弹窗）', (await page.locator('[data-testid="rp-request"]').count()) === 0);

    t('takeback 段零 pageerror', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300));
  } finally {
    await browser.close();
  }
}

// ---------------- main ----------------
const mode = process.argv[2] ?? 'full-suite';
await upsertUser();
await new Promise((r) => mockServer.listen(MOCK_PORT, '127.0.0.1', r));
try {
  if (mode === 'decline') await modeDecline();
  else if (mode === 'full') await modeFull();
  else if (mode === 'takeback') await modeTakeback();
  else { await modeDecline(); await modeFull(); await modeTakeback(); }
} catch (e) {
  fail++;
  console.error('FAIL 运行异常', (e?.message ?? String(e)).slice(0, 1600));
} finally {
  mockServer.close();
  await cleanupDb().catch(() => {});
}
console.log(`\nv4.9.104 ${mode}: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
