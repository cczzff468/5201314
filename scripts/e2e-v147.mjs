// v147 E2E：备注即时刷新 + 朋友圈/通话备注 + 联机群统一 UI（WxGroupChatPage/QqGroupChatPage）+
// 群 AI 任务派发 + 群转账/拼手气红包服务端链路 + mentionIds
// ① API：点赞/评论带 userId/authorId；建群（真人+AI）；mentionIds 消息；群转账 payload.toUserId；
//    拼手气红包领取；AI 回合任务派发给归属人
// ② UI：联机群进入同一 WxGroupChatPage（wx-groupchat-info）；发消息（服务端回包→镜像上屏）；
//    群语音入口；备注注入后 会话列表/聊天页标题/朋友圈作者/来电横幅 都显示备注而非账号ID
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
const browser = await chromium.launch();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name} ${extra}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function upsertUser(email, name, password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email } });
  if (existing) return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name } });
  return db.authUser.create({ data: { email, name, password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

function client() {
  let cookie = '';
  return {
    async login(account, password) {
      const res = await fetch(`${BASE}/api/auth/login/password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account, password }) });
      cookie = (res.headers.get('set-cookie') || '').split(';')[0];
      return res.ok;
    },
    async get(path) {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    },
    async post(path, body) {
      const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body ?? {}) });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    },
    async patch(path, body) {
      const res = await fetch(`${BASE}${path}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body) });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    },
  };
}

// ---- 建号 + 好友 + 清场 ----
const A = await upsertUser('e2e-v147a@qq.com', 'V147A', 'Test147456');
const B = await upsertUser('e2e-v147b@qq.com', 'V147B', 'Test147456');
{
  const [uA, uB] = [A.id, B.id].sort();
  await db.friendship.upsert({ where: { userA_userB: { userA: uA, userB: uB } }, create: { userA: uA, userB: uB }, update: {} });
  await db.onlineMoment.deleteMany({ where: { authorId: { in: [A.id, B.id] } } });
  await db.onlineGroup.deleteMany({ where: { id: { startsWith: 'e2e-g147' } } });
  await db.onlineGroupMember.deleteMany({ where: { groupId: { startsWith: 'e2e-g147' } } });
  await db.aiTurnTask.deleteMany({ where: { groupId: { startsWith: 'e2e-g147' } } });
  await db.onlineCall.deleteMany({ where: { OR: [{ callerId: A.id }, { calleeId: A.id }, { callerId: B.id }, { calleeId: B.id }] } });
}

const a = client();
const b = client();
t('A 登录', await a.login('e2e-v147a@qq.com', 'Test147456'));
t('B 登录', await b.login('e2e-v147b@qq.com', 'Test147456'));
// B 设微信昵称（平台名），A 侧展示优先级 = A 的本地备注 > B 微信昵称 > 账号名
t('B 设置微信昵称', (await b.patch('/api/online/profile', { wxNickname: 'B的微信名' })).status === 200);

// ---- ① 朋友圈：点赞/评论带 id（客户端按备注解析的依据） ----
let bMomentId = '';
{
  const pub = await b.post('/api/online/moments', { action: 'publish', text: 'V147B发的朋友圈动态', images: [] });
  bMomentId = pub.data?.moment?.id ?? '';
  t('B 发布动态', pub.status === 200 && !!bMomentId);
  await a.post('/api/online/moments', { action: 'like', momentId: bMomentId });
  await a.post('/api/online/moments', { action: 'comment', momentId: bMomentId, text: 'V147A的评论' });
  const feed = await a.get('/api/online/moments');
  const hit = (feed.data?.moments ?? []).find((m) => m.id === bMomentId);
  t('点赞带 userId（A 的 id）', hit?.likes?.some((l) => l.name === 'V147A' && l.userId === A.id), JSON.stringify(hit?.likes ?? []).slice(0, 200));
  t('评论带 authorId（A 的 id）', hit?.comments?.some((c) => c.text === 'V147A的评论' && c.authorId === A.id), JSON.stringify(hit?.comments ?? []).slice(0, 200));
}

// ---- ② 建群（真人 B + AI 成员）+ 消息/mentionIds/转账/红包 ----
let groupId = '';
{
  const create = await a.post('/api/online/groups', {
    action: 'create', name: 'V147统一群', members: [
      { kind: 'user', userId: B.id },
      { kind: 'ai', name: '安安', avatar: '', localCharId: 'e2e-char-an', snapshot: { persona: '安安，A 的青梅竹马，活泼爱开玩笑', relation: '青梅竹马' } },
    ],
  });
  groupId = create.data?.group?.id ?? '';
  t('A 建群（真人 B + AI 安安）', create.status === 200 && !!groupId, JSON.stringify(create.data).slice(0, 200));

  // mentionIds 消息（客户端 @ 的是备注名时按 id 精确推送）
  const m1 = await a.post('/api/online/messages', { action: 'send', convType: 'group', groupId, kind: 'text', content: '@B的微信名 在吗，晚上一起吃饭', payload: { mentionIds: [B.id] } });
  t('mentionIds 消息发送', m1.status === 200 && m1.data?.message?.content?.includes('一起吃饭'));
  const m2 = await a.post('/api/online/messages', { action: 'send', convType: 'group', groupId, kind: 'text', content: 'V147群里的普通消息' });
  t('普通群消息发送', m2.status === 200);

  // AI 回合任务派发给 A（安安的归属人）
  await sleep(600);
  const tasks = await db.aiTurnTask.findMany({ where: { groupId, ownerUserId: A.id, done: false } });
  t('AI 回合任务派发给归属人 A', tasks.length > 0, `tasks=${tasks.length}`);

  // 群转账：payload 带 toUserId（「待你收款」判定依据）
  const members = (await a.get('/api/online/groups')).data?.groups?.find((g) => g.id === groupId)?.members ?? [];
  const bRow = members.find((m) => m.kind === 'user' && m.userId === B.id);
  const tr = await a.post('/api/online/cards', { action: 'send', type: 'transfer', convType: 'group', groupId, amount: 8.8, note: 'V147群转账', targetMemberRowId: bRow?.id });
  t('群转账 payload 带 toUserId', tr.status === 200 && tr.data?.message?.payload?.toUserId === B.id, JSON.stringify(tr.data?.message?.payload ?? {}).slice(0, 200));
  const trOpen = await b.post('/api/online/cards', { action: 'accept', cardId: tr.data?.message?.payload?.cardId });
  t('B 收款群转账', trOpen.status === 200);

  // 拼手气红包：份数进度 + 领取明细同步进消息 payload
  const rp = await a.post('/api/online/cards', { action: 'send', type: 'redpacket', convType: 'group', groupId, amount: 6.66, note: 'V147拼手气', mode: 'lucky', count: 2 });
  t('拼手气红包发送（mode/count 进 payload）', rp.status === 200 && rp.data?.message?.payload?.mode === 'lucky' && rp.data?.message?.payload?.count === 2, JSON.stringify(rp.data?.message?.payload ?? {}).slice(0, 200));
  const rpOpen = await b.post('/api/online/cards', { action: 'open', cardId: rp.data?.message?.payload?.cardId });
  t('B 抢到一份拼手气', rpOpen.status === 200 && typeof rpOpen.data?.amount === 'number');
  const hist = await a.get(`/api/online/messages?convKey=${encodeURIComponent(`g:${groupId}`)}`);
  const rpMsg = (hist.data?.messages ?? []).find((m) => m.id === rp.data?.message?.id);
  t('领取后消息 payload 同步 taken 明细', Array.isArray(rpMsg?.payload?.taken) && rpMsg.payload.taken.some((x) => x.userId === B.id), JSON.stringify(rpMsg?.payload?.taken ?? []).slice(0, 200));
}

// ---- ③ UI：联机群统一 WxGroupChatPage + 备注全链路 ----
{
  const loginRes = await fetch(`${BASE}/api/auth/login/password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: 'e2e-v147a@qq.com', password: 'Test147456' }) });
  const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  // A 给 B 的本地备注：页面加载前注入 localStorage（备注 > 微信昵称 > 账号名）
  await ctx.addInitScript(([bid]) => {
    try { localStorage.setItem('online-remarks', JSON.stringify({ [bid]: { wx: 'A给B的备注' } })); } catch { /* ignore */ }
  }, [B.id]);
  await ctx.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(9000);
  for (let i = 0; i < 3; i++) {
    if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
    await page.mouse.move(195, 750); await page.mouse.down();
    await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
    await page.waitForTimeout(2200);
  }
  for (let i = 0; i < 2; i++) {
    if ((await page.locator('text=通讯录').count()) > 0) break;
    await page.mouse.move(340, 400); await page.mouse.down();
    await page.mouse.move(40, 400, { steps: 12 }); await page.mouse.up();
    await page.waitForTimeout(850);
    await page.locator('[aria-label="打开微信"]').first().click().catch(() => undefined);
    await page.waitForTimeout(2600);
  }
  // 微信账号登录（首启无微信账号：注入机主联系人 + 手机号登录）
  if (await page.locator('[data-testid="wx-login-account"]').count() > 0) {
    await page.evaluate(() => new Promise((resolve) => {
      const rec = {
        id: 'v147-owner-user', kind: 'user', ownerId: null, name: 'V147测试员', nickname: null,
        gender: null, age: null, height: null, persona: null, background: null,
        expressStyle: null, customRules: null, occupation: null, company: null, region: null,
        birthday: null, relation: null, relationToUser: null,
        phone: '13800380147', wechatId: 'v147wx', wechatPassword: null, qqId: '100147456', qqPassword: null,
        avatar: null, avatars: null, isFriend: true, friendWx: true, friendQq: true, friendSms: true,
        realName: null, remark: null, remarks: null, voiceId: null, altOf: null, createdAt: new Date().toISOString(),
      };
      const req = indexedDB.open('ios-phone-db');
      req.onsuccess = () => {
        const idb = req.result;
        const tx = idb.transaction('contacts', 'readwrite');
        tx.objectStore('contacts').put(rec);
        tx.oncomplete = () => { idb.close(); resolve(true); };
        tx.onerror = () => resolve(false);
      };
      req.onerror = () => resolve(false);
    }));
    await page.waitForTimeout(400);
    await page.locator('[data-testid="wx-login-account"]').fill('13800380147');
    await page.locator('[data-testid="wx-login-password"]').fill('147456');
    await page.locator('[data-testid="wx-login-submit"]').click();
    await page.waitForTimeout(3200);
  }
  t('微信主界面打开', (await page.locator('text=通讯录').count()) > 0);

  // 等联机数据就绪（好友/群列表 sync）
  for (let i = 0; i < 20; i++) {
    if ((await page.locator('text=V147统一群').count()) > 0) break;
    await page.waitForTimeout(600);
  }
  t('会话列表出现联机群（V147统一群）', (await page.locator('text=V147统一群').count()) > 0);
  t('会话列表显示 B 的备注（A给B的备注）', (await page.locator('text=A给B的备注').count()) > 0);

  // 打开联机群 → 同一 WxGroupChatPage（机主令「群聊同一套 UI」）
  await page.locator('text=V147统一群').first().click();
  await page.waitForTimeout(2500);
  t('联机群进入同一 WxGroupChatPage', (await page.locator('[data-testid="wx-groupchat-info"]').count()) > 0);
  t('统一群页显示既有消息（服务端真相）', (await page.locator('text=V147群里的普通消息').count()) > 0);
  t('统一群页显示 mention 消息', (await page.locator('text=晚上一起吃饭').count()) > 0);
  t('统一群页有群语音入口', (await page.locator('[data-testid="wx-online-group-call"]').count()) > 0);
  t('统一群页显示群转账卡（V147群转账）', (await page.locator('text=V147群转账').count()) > 0);
  await page.screenshot({ path: '/home/z/my-project/repo/e2e-v147-01-group.png' });

  // 在统一群页发消息（appendMsg → 服务端 → 回包/SSE → 镜像上屏）
  await page.locator('[data-testid="wx-groupchat-input"]').click();
  await page.locator('[data-testid="wx-groupchat-input"]').fill('V147统一页发出的消息');
  await page.keyboard.press('Enter');
  let sent = false;
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(500);
    if ((await page.locator('text=V147统一页发出的消息').count()) > 0) { sent = true; break; }
  }
  t('统一群页发消息上屏（服务端回执→镜像）', sent);

  // 返回 → 单聊：聊天页标题显示备注
  await page.locator('[aria-label="返回"]').first().click();
  await page.waitForTimeout(1500);
  await page.locator('text=A给B的备注').first().click();
  await page.waitForTimeout(2200);
  t('单聊页标题显示备注（同一 ChatPage）', (await page.locator('h1:has-text("A给B的备注"), [class*="truncate"]:has-text("A给B的备注")').count()) > 0);
  await page.screenshot({ path: '/home/z/my-project/repo/e2e-v147-02-direct.png' });

  // 朋友圈：B 的动态作者显示备注
  await page.locator('[aria-label="返回"]').first().click().catch(() => undefined);
  await page.waitForTimeout(1200);
  await page.locator('text=发现').first().click();
  await page.waitForTimeout(900);
  await page.locator('[data-testid="wx-moments-entry"]').first().click();
  for (let i = 0; i < 16; i++) {
    await page.waitForTimeout(700);
    if ((await page.locator('text=V147B发的朋友圈动态').count()) > 0) break;
  }
  await page.waitForTimeout(800);
  t('朋友圈渲染 B 的动态', (await page.locator('text=V147B发的朋友圈动态').count()) > 0);
  t('朋友圈作者显示备注（不再账号ID/昵称）', (await page.locator('text=A给B的备注').count()) > 0);
  await page.screenshot({ path: '/home/z/my-project/repo/e2e-v147-03-moments.png' });

  // 来电：B 呼 A → 灵动岛横幅显示备注（v147 修复点）
  await b.post('/api/online/call', { action: 'invite', peerId: A.id, media: 'voice' });
  let bannerName = '';
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(500);
    if ((await page.locator('[data-testid="incoming-banner-online-big"]').count()) > 0) {
      bannerName = (await page.locator('[data-testid="incoming-banner-online-big"]').textContent() ?? '').trim();
      break;
    }
  }
  t('来电横幅出现且显示备注', bannerName.includes('A给B的备注'), `banner="${bannerName.slice(0, 60)}"`);
  await page.screenshot({ path: '/home/z/my-project/repo/e2e-v147-04-call.png' });
  // 拒接收尾（避免铃声响到下一用例）
  await page.locator('[data-testid="incoming-reject"]').first().click().catch(() => undefined);
  await page.waitForTimeout(1200);

  t('UI 无页面错误', errors.length === 0, errors.slice(0, 4).join(' | ').slice(0, 300));
  await ctx.close();
}

// ---- ④ QQ 侧：联机群进入同一 QqGroupChatPage ----
{
  const loginRes = await fetch(`${BASE}/api/auth/login/password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: 'e2e-v147a@qq.com', password: 'Test147456' }) });
  const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(9000);
  for (let i = 0; i < 3; i++) {
    if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
    await page.mouse.move(195, 750); await page.mouse.down();
    await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
    await page.waitForTimeout(2200);
  }
  const qqInViewport = async () => {
    const box = await page.locator('[aria-label="打开QQ"]').first().boundingBox().catch(() => null);
    return !!box && box.x > -10 && box.x < 340;
  };
  for (let i = 0; i < 4; i++) {
    if (await qqInViewport()) break;
    await page.mouse.move(340, 400); await page.mouse.down();
    await page.mouse.move(40, 400, { steps: 12 }); await page.mouse.up();
    await page.waitForTimeout(850);
  }
  await page.locator('[aria-label="打开QQ"]').first().click();
  await page.waitForTimeout(3200);
  // QQ 首启可能要登录/选号——若出现账号密码登录则注入（QQ 测试账号）
  if ((await page.locator('[data-testid="qq-login-account"]').count()) > 0) {
    await page.evaluate(() => new Promise((resolve) => {
      const rec = {
        id: 'v147-owner-user', kind: 'user', ownerId: null, name: 'V147测试员', nickname: null,
        gender: null, age: null, height: null, persona: null, background: null,
        expressStyle: null, customRules: null, occupation: null, company: null, region: null,
        birthday: null, relation: null, relationToUser: null,
        phone: '13800380147', wechatId: 'v147wx', wechatPassword: null, qqId: '100147456', qqPassword: null,
        avatar: null, avatars: null, isFriend: true, friendWx: true, friendQq: true, friendSms: true,
        realName: null, remark: null, remarks: null, voiceId: null, altOf: null, createdAt: new Date().toISOString(),
      };
      const req = indexedDB.open('ios-phone-db');
      req.onsuccess = () => {
        const idb = req.result;
        const tx = idb.transaction('contacts', 'readwrite');
        tx.objectStore('contacts').put(rec);
        tx.oncomplete = () => { idb.close(); resolve(true); };
        tx.onerror = () => resolve(false);
      };
      req.onerror = () => resolve(false);
    }));
    await page.locator('[data-testid="qq-login-account"]').fill('100147456');
    await page.locator('[data-testid="qq-login-password"]').fill('147456');
    await page.locator('[data-testid="qq-login-agree"]').click().catch(() => undefined);
    await page.waitForTimeout(300);
    await page.locator('[data-testid="qq-login-submit"]').click();
    await page.waitForTimeout(3200);
  }
  for (let i = 0; i < 20; i++) {
    if ((await page.locator('text=V147统一群').count()) > 0) break;
    await page.waitForTimeout(700);
  }
  t('QQ 会话列表出现联机群', (await page.locator('text=V147统一群').count()) > 0);
  await page.locator('text=V147统一群').first().click();
  await page.waitForTimeout(2600);
  t('QQ 联机群进入同一 QqGroupChatPage', (await page.locator('[data-testid="qq-groupchat-info"]').count()) > 0, 'qq-groupchat-info 未出现');
  t('QQ 统一群页显示既有消息', (await page.locator('text=V147群里的普通消息').count()) > 0);
  await page.screenshot({ path: '/home/z/my-project/repo/e2e-v147-05-qq-group.png' });
  t('QQ 无页面错误', errors.length === 0, errors.slice(0, 4).join(' | ').slice(0, 300));
  await ctx.close();
}

console.log(`\n==== v147 E2E: ${pass} PASS / ${fail} FAIL ====`);
await browser.close();
await db.$disconnect();
process.exit(fail > 0 ? 1 : 0);
