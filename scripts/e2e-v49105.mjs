// v4.9.105 E2E：反向查手机·实时点评 + 查深加固（真浏览器）
// 用法：node scripts/e2e-v49105.mjs <mode>   full | shallow | full-suite | <空>=full-suite
//   · full    = 8 步富计划（每步带 comment 实时点评 + 钱包/收藏深链 + cid 写成名字 + App 写成中文）：
//               ① 同意后点评气泡（rp-comment）实时弹出；② 同一批点评真实落进 wx-chat-msgs:{CID}
//               （role=peer）——操控完翻聊天全都在；③ cid「小美同学」按名字解析落地（不是 id 也救得回来）；
//               ④ browse-wallet/browse-favorites 真实打开微信钱包/收藏（行动日志为证）；⑤ app「相册」
//               中文别名映射到 photos；⑥ wx-remark/wx-send 照常真实落盘；⑦ 收尾 nudge 触发。
//   · shallow = 2 步浅计划（browse phone + contacts——v4.9.104 病根复现）：
//               兜深补「翻微信」→ 行动日志出现「打开了凡凡的『微信』」；无 comment 计划零点评气泡。
// 触发：window.__reversePeekTick（force 跳过深夜守卫）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import http from 'node:http';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v49105-${Date.now().toString(36)}@qq.com`, PWD = 'Test4910Bb5';
const CID = 'e2e-v49105-char';
const FRIEND = 'e2e-v49105-friend';
const MOCK_PORT = 49107;
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

// ---------------- Mock 决策（按模式切换 RICH / SHALLOW） ----------------
const RICH = {
  action: 'ask',
  line: '宝宝，让我看看你手机嘛，就一眼，我保证不乱翻',
  motive: '好奇加一点点不放心',
  steps: [
    { kind: 'browse', app: 'wechat', doing: '翻看你的微信', comment: '我可不是乱翻的哈，就看看' },
    { kind: 'wx-open', cid: '小美同学', doing: '翻看你和小美的聊天', comment: '你和小美聊得挺勤嘛？' },
    { kind: 'browse-wallet', doing: '翻你的微信钱包', comment: '零钱还有点余粮，不错嘛' },
    { kind: 'wx-remark', cid: FRIEND, remark: '不许乱聊的同学', doing: '给小美改备注', comment: '备注我帮你改好了' },
    { kind: 'wx-send', cid: FRIEND, text: '今晚吃火锅吗？', doing: '用你的微信给小美发消息', comment: '替你约了火锅，别谢' },
    { kind: 'browse', app: '相册', doing: '翻看你的相册', comment: '相册里就三张风景照？' },
    { kind: 'browse-favorites', doing: '翻你的微信收藏', comment: '收藏的全是游戏攻略，哼' },
    { kind: 'note', title: '恶魔到此一游', text: '你的手机被我翻过啦', doing: '在备忘录留一条', comment: '给你留了个纪念' },
  ],
};
const SHALLOW = {
  action: 'ask',
  line: '就瞄一眼通话记录，别紧张',
  motive: '随口一查',
  steps: [
    { kind: 'browse', app: 'phone', doing: '看你的通话记录' },
    { kind: 'browse', app: 'contacts', doing: '看你的联系人' },
  ],
};
let CURRENT = RICH;
const mockServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => { buf += c; });
  req.on('end', async () => {
    await new Promise((r) => setTimeout(r, 450));
    let system = '', isDecision = false;
    try {
      const body = JSON.parse(buf);
      system = String(body.messages?.[0]?.content ?? '');
      isDecision = system.includes('请求远程查看对象的手机');
    } catch { }
    console.log(`[mock] ${req.method} ${req.url} decision=${isDecision}`);
    const content = isDecision ? JSON.stringify(CURRENT) : '看完啦，你的手机还挺无聊的嘿嘿';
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
  birthday: '6月18日', relation: extra.relation ?? '女友', relationToUser: extra.relation ?? '女友', phone: extra.phone ?? '13800004914',
  wechatId: 'v491rp', wechatPassword: null, qqId: null, qqPassword: null, avatar: extra.avatar ?? null,
  isFriend: true, friendWx: true, friendQq: false, friendSms: false, createdAt: new Date().toISOString(),
  ...(extra.remarks ? { remarks: extra.remarks } : {}),
});
const ownerContact = { id: 'e2e-v49105-owner', kind: 'user', ownerId: null, name: '凡凡', nickname: null, gender: '男', age: '25', persona: null, background: null, occupation: '程序员', company: null, region: '杭州', birthday: null, relation: null, relationToUser: null, phone: '13700004914', wechatId: 'fanfan', wechatPassword: null, qqId: null, qqPassword: null, avatar: AVATAR_PNG, isFriend: false, friendWx: false, friendQq: false, friendSms: false, createdAt: new Date().toISOString() };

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
    /* v4.9.105：种微信登录态（owner 是 kind=user 联系人，登录态键指向它）——
       没有它微信会停在登录墙，钱包/收藏深链页根本不渲染，测不到真实渲染路径 */
    window.localStorage.setItem('wx-session-user-id', owner.id);
    const tx = dbp.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'profile', value: { name: '凡凡', tag: 'Apple 账户、iCloud', avatar: null } });
    tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'e2e', model: 'e2e-mock', temperature: 0.7, maxTokens: 2048 } });
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  }, [charContact(CID, '阿萌', { avatar: AVATAR_PNG }), charContact(FRIEND, '小美', { relation: '大学同学', phone: '13900004915', remarks: { wx: '小美同学' } }), ownerContact, FRIEND, MOCK_PORT]);
}

// ---------------- helpers（v49104 同款） ----------------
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
  const armed = await waitUntil(() => page.evaluate(() => typeof window.__reversePeekTick === 'function'), { timeout: 15_000, step: 800 });
  t('反向查机调试口已武装（Watcher 挂载）', !!armed);
  return ctx;
}
const fireTick = (page) => page.evaluate(() => window.__reversePeekTick());
async function cleanupDb() {
  try {
    await db.authUser.deleteMany({ where: { email: EMAIL } });
    await db.$disconnect();
  } catch { }
}
/** 读行动日志里 by=ta 的文本列表 */
const taActs = async (page) => {
  const acts = (await readKv(page, `phone-peek-actions:${CID}`)) ?? [];
  return acts.filter((a) => a.by === 'ta').map((a) => a.text ?? '');
};

// ---------------- mode: full（富计划：点评+深链+名字解析+别名） ----------------
async function modeFull() {
  CURRENT = RICH;
  const { browser, page, pageErrors } = await bootSeeded();
  try {
    await clearCooldown(page);
    await fireTick(page);
    const dlg = page.locator('[data-testid="rp-request"]');
    t('请求弹窗出现', (await dlg.count()) > 0);
    const txt = (await dlg.innerText().catch(() => '')) || '';
    t('弹窗标题「阿萌想查看你的手机」（真名口径）', /阿萌想查看你的手机/.test(txt), txt.slice(0, 120));
    await page.locator('[data-testid="rp-request-accept"]').click();
    await page.waitForTimeout(900);

    // ---- 岛在 ----
    const island = page.locator('[data-testid="remote-island"]');
    t('操控岛小窗出现', (await island.count()) === 1);

    // ---- 实时点评气泡（弹窗） ----
    const bubble = await waitUntil(
      () => page.locator('[data-testid="rp-comment"]').count().then((n) => (n > 0 ? n : null)),
      { timeout: 30_000, step: 600 },
    );
    t('实时点评气泡弹出（操控中）', !!bubble, `count=${bubble}`);
    if (bubble) {
      const bt = (await page.locator('[data-testid="rp-comment"]').first().innerText().catch(() => '')) || '';
      t('气泡有内容（TA 的话非空）', bt.trim().length >= 6, bt.slice(0, 60));
    }
    t('气泡不挡夺回入口（pointer-events-none 层在）', (await page.evaluate(() => {
      const el = document.querySelector('[data-testid="rp-comment-layer"]');
      return el ? getComputedStyle(el).pointerEvents === 'none' : true;
    })));

    // ---- 钱包深链页真实渲染（微信已种登录态：TA 翻到「服务」页——收付款/钱包可见） ----
    const payVisible = await waitUntil(
      () => page.getByText('收付款').first().isVisible().catch(() => false),
      { timeout: 25_000, step: 400 },
    );
    t('微信「服务」钱包页真实渲染（收付款/钱包块可见）', !!payVisible);

    // ---- 等 8 步操控走完 ----
    const done = await waitUntil(() => page.locator('[data-testid="remote-island"]').count().then((n) => n === 0), { timeout: 90_000, step: 1000 });
    t('操控走完岛自动收起', !!done);
    await page.waitForTimeout(1500);
    // ---- 最后一步 note 不切 App：屏上应停在微信收藏页（browse-favorites 真实渲染） ----
    const favBack = await page.locator('[data-testid="wx-fav-back"]').count();
    t('操控完停在微信收藏页（wx-fav-back 在）', favBack >= 1, `favBack=${favBack}`);

    // ---- 点评真实落进微信聊天（role=peer）——「然后聊天界面显示」 ----
    const ownerMsgs = (await readKv(page, `wx-chat-msgs:${CID}`)) ?? [];
    const peerMsgs = ownerMsgs.filter((m) => m.role === 'peer');
    t('点评落进微信聊天（peer ≥6 条）', peerMsgs.length >= 6, `peer=${peerMsgs.length} msgs=${ownerMsgs.length}`);
    const joined = peerMsgs.map((m) => m.content ?? '').join('\n');
    t('点评内容逐字在（翻微信/小美/钱包）', /我可不是乱翻的哈/.test(joined) && /聊得挺勤嘛/.test(joined) && /零钱还有点余粮/.test(joined), joined.slice(0, 160));
    t('点评带未读标记（unread=true）', peerMsgs.every((m) => m.unread === true));

    // ---- 查深：cid 写成名字也能落地 ----
    const acts = await taActs(page);
    t('cid 按名字解析（翻看了凡凡和「小美同学」的聊天记录）', acts.some((a) => /翻看了凡凡和「小美同学」的聊天记录/.test(a)), acts.join('；').slice(0, 300));
    // ---- 钱包/收藏深链 ----
    t('钱包深链（打开了凡凡的微信钱包）', acts.some((a) => /打开了凡凡的微信钱包，看了看零钱和账单/.test(a)));
    t('收藏深链（翻了翻凡凡的微信收藏）', acts.some((a) => /翻了翻凡凡的微信收藏/.test(a)));
    // ---- App 中文别名 ----
    t('App 中文名别名（「相册」photos）', acts.some((a) => /打开了凡凡的「相册」/.test(a)));
    // ---- 动作类照常 ----
    const mei = await readContact(page, FRIEND);
    t('备注真实改写（→不许乱聊的同学）', mei?.remarks?.wx === '不许乱聊的同学', JSON.stringify(mei?.remarks ?? null));
    const msgs = (await readKv(page, `wx-chat-msgs:${FRIEND}`)) ?? [];
    const lastMsg = msgs[msgs.length - 1];
    t('微信真实发出消息（role=me 今晚吃火锅吗？）', lastMsg?.role === 'me' && /今晚吃火锅吗/.test(lastMsg?.content ?? ''), JSON.stringify(lastMsg));
    const notes = (await readStoreAll(page, 'notes')) ?? [];
    t('备忘录真实写入「恶魔到此一游」', notes.some((n) => /恶魔到此一游/.test(n.title ?? '')));
    t('行动日志 by=ta ≥7 条', acts.length >= 7, `taActs=${acts.length}`);

    // ---- 收尾 nudge（幂等 kv 落盘=链路触发铁证；mock 内网 502+directOnly 按设计） ----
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

// ---------------- mode: shallow（2 步浅计划 → 兜深补「翻微信」） ----------------
async function modeShallow() {
  CURRENT = SHALLOW;
  const { browser, page, pageErrors } = await bootSeeded();
  try {
    await clearCooldown(page);
    await fireTick(page);
    await page.locator('[data-testid="rp-request-accept"]').click();
    await page.waitForTimeout(1200);
    t('操控岛小窗出现（浅计划）', (await page.locator('[data-testid="remote-island"]').count()) === 1);
    const done = await waitUntil(() => page.locator('[data-testid="remote-island"]').count().then((n) => n === 0), { timeout: 60_000, step: 1000 });
    t('操控走完岛自动收起（浅计划）', !!done);
    await page.waitForTimeout(1200);
    const acts = await taActs(page);
    t('兜深补「翻微信」（浅计划 2 步 → 行动日志含「微信」）', acts.some((a) => /打开了凡凡的「微信」/.test(a)), acts.join('；').slice(0, 200));
    t('浅计划原有 2 步照常执行（电话+联系人）', acts.some((a) => /「电话」/.test(a)) && acts.some((a) => /「联系人」/.test(a)), acts.join('；').slice(0, 200));
    t('无 comment 计划零点评气泡', (await page.locator('[data-testid="rp-comment"]').count()) === 0);
    t('浅计划段零 pageerror', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300));
  } finally {
    await browser.close();
  }
}

// ---------------- main ----------------
const mode = process.argv[2] ?? 'full-suite';
await upsertUser();
await new Promise((r) => mockServer.listen(MOCK_PORT, '127.0.0.1', r));
try {
  if (mode === 'full') await modeFull();
  else if (mode === 'shallow') await modeShallow();
  else { await modeFull(); await modeShallow(); }
} catch (e) {
  fail++;
  console.error('FAIL 运行异常', (e?.message ?? String(e)).slice(0, 1600));
} finally {
  mockServer.close();
  await cleanupDb().catch(() => {});
}
console.log(`\nv4.9.105 ${mode}: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
