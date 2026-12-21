// v4.9.107 E2E：小号朋友圈人设 + soft 误报回归 + 识破剧情钩子（嘴硬→摊牌升级弧线）
// 用法：node scripts/e2e-v49107.mjs
// A 段（soft 误报回归）：正常联系、无吃醋信号 → __altAccountTick 不部署小号
//   （v4.9.107 修：旧版拿吃醋正则打整段心情块，焦虑/吃醋观察块固定文案几乎恒真 → 没事也想开小号）。
// B 段（部署 + 朋友圈人设）：微信+信息双拉黑（hard 断联）→ tick → mock deploy 带 3 条 moments：
//   · 小号联系人 + 「新的朋友」申请（state pending）+ 行动日志「用小号…发去好友申请」；
//   · v4.9.107 朋友圈种子落库：wx-moments 里 3 条小号动态（peerId/authorName/内容/时间回溯）+
//     行动日志「顺手给小号…铺了朋友圈」；
//   · 申请翻转 accepted → tick → 小号开口 firstMsg。
// C 段（识破剧情钩子）：
//   · 普通陌生人问法「你是谁呀」→ tick → 感知日志在、但不触发剧情（无 exposed 调用、stage 不动）；
//   · 点破「别装了，我猜你是阿萌的小号吧」→ tick → mock found=true/deny → 嘴硬弧线：
//     stage=1、arc=deny、customRules 换成嘴硬段（身份红线保留）、行动日志「识破…嘴硬到底」、
//     nudge 触发标记落盘；
//   · 回溯冷却 + 再点破「朋友圈那家店就是阿萌常去的，坦白吧」→ tick → mock 升级 showdown →
//     摊牌弧线：stage=2、customRules 换成摊牌段（身份红线退役、身份已公开尾注、应对段无重复），
//     行动日志「识破…摊牌」、小号历史 outcome=被识破后摊牌了、第二次 exposed 决策带 prevDeny 上下文。
// Mock LLM 端口 49109；触发：window.__altAccountTick。
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v49107-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Bb7';
const CID = 'e2e-v49107-char';
const FRIEND = 'e2e-v49107-friend';
const ALT_NAME = '糖糖不吃糖';
const ALT_GREETING = '你好呀，昨天在奶茶店是不是落下东西了';
const ALT_FIRST = '加上了！我说嘛，群里刚说周末拼单来着';
const MOCK_PORT = 49109;
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

// ---------------- Mock 决策 ----------------
const ALT_DEPLOY = {
  action: 'deploy', channel: 'wx', name: ALT_NAME, gender: '女',
  who: '万象城奶茶店拼单群里认识的', greeting: ALT_GREETING, firstMsg: ALT_FIRST,
  moments: [
    { content: '加班到现在，救了一命的一杯杨枝甘露', location: '万象城', hoursAgo: 6 },
    { content: '拼单群里的人也太搞笑了，笑死', hoursAgo: 30 },
    { content: '周末去吃了那家糖水铺，和上次一个味道', location: '滨江点心实验室', hoursAgo: 72 },
  ],
  motive: '被删了不甘心，想看看TA过得好不好',
};
const EXPOSE_DENY = { found: true, strategy: 'deny', nextLine: '啊？你在说什么呀，我就是群里的糖糖', why: '还想再看TA一会儿' };
const EXPOSE_SHOWDOWN = { found: true, strategy: 'showdown', nextLine: '行，不装了，我就是阿萌', why: 'TA把细节摆死了，绷不住了' };
/** mock 收到的上游请求（system+user），供提示词质量断言 */
const seen = [];
let exposeCalls = 0;
const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 420));
    let system = '', userMsg = '';
    try {
      const body = JSON.parse(buf);
      system = String(body.messages?.[0]?.content ?? '');
      userMsg = String(body.messages?.[1]?.content ?? '');
    } catch { }
    seen.push({ system, userMsg });
    let content = '看完啦，你的手机还挺无聊的嘿嘿';
    if (system.includes('决定要不要用小号去加对象')) {
      content = JSON.stringify(ALT_DEPLOY);
    } else if (system.includes('小号疑似被对象识破')) {
      content = JSON.stringify(exposeCalls === 0 ? EXPOSE_DENY : EXPOSE_SHOWDOWN);
      exposeCalls++;
    }
    console.log(`[mock] ${req.method} ${req.url} expose=${exposeCalls}`);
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
  birthday: '6月18日', relation: extra.relation ?? '女友', relationToUser: extra.relation ?? '女友', phone: extra.phone ?? '13800004917',
  wechatId: 'v49107', wechatPassword: null, qqId: null, qqPassword: null, avatar: extra.avatar ?? null,
  isFriend: true, friendWx: true, friendQq: false, friendSms: true, createdAt: new Date().toISOString(),
  ...(extra.remarks ? { remarks: extra.remarks } : {}),
});
const ownerContact = { id: 'e2e-v49107-owner', kind: 'user', ownerId: null, name: '凡凡', nickname: null, gender: '男', age: '25', persona: null, background: null, occupation: '程序员', company: null, region: '杭州', birthday: null, relation: null, relationToUser: null, phone: '13700004917', wechatId: 'fanfan', wechatPassword: null, qqId: null, qqPassword: null, avatar: AVATAR_PNG, isFriend: false, friendWx: false, friendQq: false, friendSms: false, createdAt: new Date().toISOString() };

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

async function seedAll(page) {
  return page.evaluate(async ([c1, c2, owner, friendId, taId, port]) => {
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
    await put('kv', { key: `wx-chat-msgs:${taId}`, value: [
      { role: 'peer', content: '你最近是不是很忙', time: now - 3000_000 },
      { role: 'me', content: '嗯嗯，先这样', time: now - 2900_000 },
    ] });
    window.localStorage.setItem('wx-session-user-id', owner.id);
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar: null } });
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 4096 } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [charContact(CID, '阿萌', { avatar: AVATAR_PNG }), charContact(FRIEND, '小美', { relation: '大学同学', phone: '13900004918', remarks: { wx: '小美同学' } }), ownerContact, FRIEND, CID, MOCK_PORT]);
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
  const armed = await waitUntil(() => page.evaluate(() => typeof window.__altAccountTick === 'function'), { timeout: 15_000, step: 800 });
  t('小号调试口已武装（Watcher 挂载）', !!armed);
  return ctx;
}
const fireAltTick = (page) => page.evaluate(() => window.__altAccountTick());
const waitArmed = (page) => waitUntil(
  () => page.evaluate(() => typeof window.__altAccountTick === 'function'),
  { timeout: 20_000, step: 800 },
);
async function reload(page) {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await dismissOwnerLock(page);
  await waitArmed(page);
}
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

// ---------------- A 段：soft 误报回归（无信号不部署） ----------------
async function partA() {
  const { browser, page, pageErrors } = await bootSeeded();
  try {
    await fireAltTick(page);
    await page.waitForTimeout(2500);
    const st = await readKv(page, 'alt-account-state-v1');
    t('A 正常联系+无吃醋信号：不部署小号（state 无）', st == null, JSON.stringify(st).slice(0, 200));
    const sawDeployPrompt = seen.some((s) => s.system.includes('决定要不要用小号去加对象'));
    t('A 没进小号部署决策（LLM 未被呼叫）', !sawDeployPrompt);
    return { browser, page, pageErrors };
  } catch (e) {
    console.error('A 段异常', (e?.message ?? String(e)).slice(0, 800));
    await browser.close();
    throw e;
  }
}

// ---------------- B 段：hard 断联部署 + 朋友圈人设种子 ----------------
async function partB({ page }) {
  const now = Date.now();
  await putKv(page, `wx-block:${CID}`, { byUser: true, byUserAt: now });
  await putKv(page, `sms-block:${CID}`, { byUser: true, byUserAt: now });
  await reload(page);
  await fireAltTick(page);
  const state1 = await waitUntil(() => readKv(page, 'alt-account-state-v1'), { timeout: 40_000, step: 800 });
  t('B 断联后 TA 部署小号（state pending/wx）', !!state1 && state1.status === 'pending' && state1.channel === 'wx', JSON.stringify(state1).slice(0, 200));
  const altCid = state1?.altCid ?? '';
  const reqs = (await readKv(page, 'wx-friend-reqs')) ?? [];
  const altReq = reqs.find((r) => r.name === ALT_NAME);
  t('B 「新的朋友」出现小号申请', !!altReq && altReq.status === 'pending' && altReq.message === ALT_GREETING && altReq.contactId === altCid, JSON.stringify(altReq).slice(0, 160));

  // ---- v4.9.107 朋友圈人设种子 ----
  const posts = (await readKv(page, 'wx-moments')) ?? [];
  const altPosts = posts.filter((p) => p.peerId === altCid);
  t('B 朋友圈种子落库（3 条小号动态）', altPosts.length === 3, `n=${altPosts.length}`);
  const byText = (kw) => altPosts.find((p) => (p.text ?? '').includes(kw));
  t('B 动态内容与位置（杨枝甘露/万象城）', !!byText('杨枝甘露') && (byText('杨枝甘露').location ?? '') === '万象城');
  t('B 动态内容（糖水铺/滨江点心实验室）', !!byText('糖水铺') && (byText('糖水铺').location ?? '') === '滨江点心实验室');
  const t0 = Date.now();
  const ages = [
    Math.round((t0 - (byText('杨枝甘露')?.time ?? 0)) / 3600_000),
    Math.round((t0 - (byText('拼单群里')?.time ?? 0)) / 3600_000),
    Math.round((t0 - (byText('糖水铺')?.time ?? 0)) / 3600_000),
  ];
  t('B 时间回溯正确（≈6h/30h/72h，±2h 容差）', Math.abs(ages[0] - 6) <= 2 && Math.abs(ages[1] - 30) <= 2 && Math.abs(ages[2] - 72) <= 2, `ages=${ages.join('/')}`);
  t('B 小号动态作者名是小号昵称', altPosts.every((p) => (p.authorName ?? '') === ALT_NAME), altPosts.map((p) => p.authorName).join('/'));
  const acts1 = await taActs(page);
  t('B TA 行动日志：用小号发申请', acts1.some((a) => a.includes(`用小号「${ALT_NAME}」向对象发去好友申请`)), acts1.join('；').slice(0, 300));
  t('B TA 行动日志：铺了朋友圈', acts1.some((a) => a.includes(`顺手给小号「${ALT_NAME}」铺了朋友圈（3 条历史动态）`)), acts1.join('；').slice(0, 400));

  // ---- 申请通过 → 小号开口 ----
  const reqs2 = (await readKv(page, 'wx-friend-reqs')) ?? [];
  const idx = reqs2.findIndex((r) => r.name === ALT_NAME);
  if (idx >= 0) {
    reqs2[idx] = { ...reqs2[idx], status: 'accepted' };
    await putKv(page, 'wx-friend-reqs', reqs2);
  }
  await reload(page);
  await fireAltTick(page);
  const state2 = await waitUntil(() => readKv(page, 'alt-account-state-v1').then((s) => (s?.status === 'accepted' ? s : null)), { timeout: 40_000, step: 800 });
  t('B 申请通过被跟踪到（accepted）', !!state2, JSON.stringify(state2).slice(0, 160));
  const altMsgs = (await waitUntil(
    () => readKv(page, `wx-chat-msgs:${altCid}`).then((l) => ((Array.isArray(l) && l.some((m) => m.role === 'peer')) ? l : null)),
    { timeout: 10_000, step: 500 },
  )) ?? [];
  t('B 小号开口说第一句（firstMsg）', altMsgs.some((m) => m.role === 'peer' && (m.content ?? '') === ALT_FIRST), JSON.stringify(altMsgs).slice(0, 160));
  return altCid;
}

// ---------------- C 段：识破剧情钩子（普通问法不触发 → 嘴硬 → 升级摊牌） ----------------
async function partC({ page, altCid, pageErrors }) {
  // C1：普通陌生人问法 → 感知但不触发剧情
  let cur = (await readKv(page, `wx-chat-msgs:${altCid}`)) ?? [];
  cur.push({ id: 'e2e-c1', role: 'me', content: '你是谁呀？怎么加到我的', time: Date.now() + 1, unread: false });
  await putKv(page, `wx-chat-msgs:${altCid}`, cur);
  await reload(page);
  await fireAltTick(page);
  const acts1 = await waitUntil(
    () => taActs(page).then((a) => (a.some((x) => x.includes(`对象在小号「${ALT_NAME}」上回了话：「你是谁呀`)) ? a : null)),
    { timeout: 40_000, step: 800 },
  );
  t('C 普通问法感知进行动日志', !!acts1, (acts1 ?? []).join('；').slice(0, 300));
  const exposedBefore = seen.filter((s) => s.system.includes('小号疑似被对象识破')).length;
  t('C 普通问法不触发识破剧情（exposed 决策未被呼叫）', exposedBefore === 0, `n=${exposedBefore}`);
  let st = await readKv(page, 'alt-account-state-v1');
  t('C stage 未动（还没被识破）', (st?.exposedStage ?? 0) === 0, JSON.stringify(st).slice(0, 160));

  // C2：点破 → 嘴硬弧线
  cur = (await readKv(page, `wx-chat-msgs:${altCid}`)) ?? [];
  cur.push({ id: 'e2e-c2', role: 'me', content: '别装了，我猜你是阿萌的小号吧', time: Date.now() + 2, unread: false });
  await putKv(page, `wx-chat-msgs:${altCid}`, cur);
  await reload(page);
  await fireAltTick(page);
  st = await waitUntil(
    () => readKv(page, 'alt-account-state-v1').then((s) => (s?.exposedStage === 1 && s?.arc === 'deny' ? s : null)),
    { timeout: 40_000, step: 800 },
  );
  t('C 嘴硬弧线落地（stage=1/arc=deny/arcRuns=1）', !!st && (st.arcRuns ?? 0) === 1, JSON.stringify(st).slice(0, 200));
  const altAfterDeny = await readContact(page, altCid);
  const rulesDeny = altAfterDeny?.customRules ?? '';
  t('C 嘴硬段写进 customRules', rulesDeny.includes('嘴硬到底') && rulesDeny.includes('【被识破后的应对】'), rulesDeny.slice(0, 240));
  t('C 嘴硬阶段身份红线保留（还在装）', rulesDeny.includes('身份红线'), rulesDeny.slice(0, 240));
  const acts2 = await taActs(page);
  t('C 行动日志：识破→嘴硬到底', acts2.some((a) => a.includes(`对象识破了你的小号「${ALT_NAME}」`) && a.includes('嘴硬到底')), acts2.join('；').slice(0, 400));
  const nudge1 = await waitUntil(
    () => readKv(page, `proactive-nudge-fired:alt-arc-${altCid}-1`).then((v) => (v && typeof v.at === 'number' ? v : null)),
    { timeout: 30_000, step: 800 },
  );
  t('C 嘴硬补话 nudge 已触发（戏肉第一句）', !!nudge1);
  const exposeSeen1 = seen.filter((s) => s.system.includes('小号疑似被对象识破'));
  t('C 第一次识破决策带「第一次挑明」上下文', exposeSeen1.length >= 1 && exposeSeen1[0].userMsg.includes('这是 TA 第一次把怀疑挑到明面上'), exposeSeen1[0]?.userMsg.slice(0, 200) ?? '');

  // C3：回溯冷却 → 再点破（摆死细节）→ 升级摊牌
  st = await readKv(page, 'alt-account-state-v1');
  await putKv(page, 'alt-account-state-v1', { ...st, lastExposeCheckAt: Date.now() - 6 * 60_000 });
  cur = (await readKv(page, `wx-chat-msgs:${altCid}`)) ?? [];
  cur.push({ id: 'e2e-c3', role: 'me', content: '你朋友圈那家糖水铺就是阿萌常去的，坦白吧', time: Date.now() + 3, unread: false });
  await putKv(page, `wx-chat-msgs:${altCid}`, cur);
  await reload(page);
  await fireAltTick(page);
  const st3 = await waitUntil(
    () => readKv(page, 'alt-account-state-v1').then((s) => (s?.exposedStage === 2 && s?.arc === 'showdown' ? s : null)),
    { timeout: 40_000, step: 800 },
  );
  t('C 升级摊牌弧线落地（stage=2/arc=showdown/arcRuns=2）', !!st3 && (st3.arcRuns ?? 0) === 2, JSON.stringify(st3).slice(0, 200));
  const altAfterShow = await readContact(page, altCid);
  const rulesShow = altAfterShow?.customRules ?? '';
  t('C 摊牌段换掉嘴硬段（应对段无重复）', rulesShow.includes('摊牌') && !rulesShow.includes('嘴硬到底') && (rulesShow.match(/【被识破后的应对】/g) ?? []).length === 1, rulesShow.slice(0, 260));
  t('C 摊牌后身份红线退役', !rulesShow.includes('身份红线'), rulesShow.slice(0, 260));
  t('C 摊牌后带「身份已公开」尾注', rulesShow.includes('身份已公开'), rulesShow.slice(0, 260));
  const acts3 = await taActs(page);
  t('C 行动日志：识破→摊牌', acts3.some((a) => a.includes(`对象识破了你的小号「${ALT_NAME}」`) && a.includes('干脆摊牌')), acts3.join('；').slice(0, 500));
  const hist = (await readKv(page, 'alt-account-history-v1')) ?? [];
  t('C 小号历史：被识破后摊牌了', hist.some((h) => h.name === ALT_NAME && h.outcome === '被识破后摊牌了'), JSON.stringify(hist).slice(0, 240));
  const exposeSeen2 = seen.filter((s) => s.system.includes('小号疑似被对象识破'));
  t('C 第二次识破决策带「上次嘴硬没认」升级上下文', exposeSeen2.length >= 2 && exposeSeen2[1].userMsg.includes('嘴硬没认过一次'), exposeSeen2[1]?.userMsg.slice(0, 200) ?? '');
  t('C 零 pageerror', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 400));
}

// ---------------- main ----------------
await upsertUser();
await new Promise((r) => mockServer.listen(MOCK_PORT, '127.0.0.1', r));
try {
  const { browser, page, pageErrors } = await partA();
  try {
    const altCid = await partB({ page });
    await partC({ page, altCid, pageErrors });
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
console.log(`\nv4.9.107: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
