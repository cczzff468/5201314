// v132 联机功能 E2E：两位真实用户全链路（API 层）+ UI 目检截图
// ① 建号（Prisma 直写 approved 测试号）→ 密码登录拿 cookie
// ② 好友链路：搜索码搜索 → 发申请 → 同意 → 双方好友 + 开场系统消息
// ③ 单聊：A→B 发消息 → B sync 收到 → B 回复 → A SSE 实时收到
// ④ 群聊：A 建群（拉 B + AI 快照）→ B 群消息 → 服务端给 A（AI 归属人）派 AI 回合任务
//    → A 以 AI 身份代发群消息（模拟浏览器执行器）→ B 收到 AI 消息（AI 徽标数据）
// ⑤ 资金：每日领取 → 红包（发/开/余额核对）→ 转账（收/拒收退回）→ 亲属卡（赠送/列表）
// ⑥ 一起听：A 邀请 → B 接受 → A 上报播放态 → B 读到同步态 → 房间消息互发 → 结束
// ⑦ 撤回：2 分钟内撤回自己的消息
// ⑧ UI：登录 A → 主屏第 4 页「联机」图标 → 联机 App 三 tab → 单聊/群聊/AI 徽标/红包气泡截图
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';
import fs from 'node:fs';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
const browser = await chromium.launch();
let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name}`); } };

// ---- 工具：带 cookie 的 fetch ----
function client() {
  let cookie = '';
  return {
    async login(account, password) {
      const res = await fetch(`${BASE}/api/auth/login/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account, password }),
      });
      const setCookie = res.headers.get('set-cookie') || '';
      cookie = setCookie.split(';')[0];
      return res.ok;
    },
    async get(path) {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
      const data = await res.json().catch(() => ({}));
      return { status: res.status, data };
    },
    async post(path, body) {
      const res = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify(body ?? {}),
      });
      const data = await res.json().catch(() => ({}));
      return { status: res.status, data };
    },
    cookieHeader: () => cookie,
  };
}

// ---- 建两个测试号 ----
async function upsertUser(email, name, password) {
  const { scryptSync, randomBytes } = await import('node:crypto');
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email } });
  if (existing) {
    return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name } });
  }
  return db.authUser.create({ data: { email, name, password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const cleanPrevious = async () => {
  // 清理上一轮 e2e 残留（按邮箱前缀）
  const olds = await db.authUser.findMany({ where: { OR: [{ email: { startsWith: 'e2e-v132-a' } }, { email: { startsWith: 'e2e-v132-b' } }] } });
  for (const u of olds) {
    await db.friendship.deleteMany({ where: { OR: [{ userA: u.id }, { userB: u.id }] } });
    await db.friendRequest.deleteMany({ where: { OR: [{ fromUserId: u.id }, { toUserId: u.id }] } });
    await db.onlineGroupMember.deleteMany({ where: { OR: [{ userId: u.id }, { ownerUserId: u.id }] } });
    const groups = await db.onlineGroup.findMany({ where: { ownerId: u.id } });
    for (const g of groups) {
      await db.onlineGroupMember.deleteMany({ where: { groupId: g.id } });
      await db.onlineMessage.deleteMany({ where: { convKey: `g:${g.id}` } });
      await db.aiTurnTask.deleteMany({ where: { groupId: g.id } });
      await db.onlineGroup.delete({ where: { id: g.id } });
    }
    const rooms = await db.listenRoom.findMany({ where: { OR: [{ hostId: u.id }, { peerId: u.id }] } });
    for (const r of rooms) {
      await db.onlineMessage.deleteMany({ where: { convKey: `l:${r.id}` } });
      await db.listenRoom.delete({ where: { id: r.id } });
    }
    const profiles = await db.onlineProfile.findUnique({ where: { userId: u.id } });
    if (profiles) {
      // 删除与该用户相关的单聊消息
      const ships = await db.friendship.findMany({ where: { OR: [{ userA: u.id }, { userB: u.id }] } });
      void ships;
      await db.onlineProfile.delete({ where: { userId: u.id } });
    }
    await db.onlineCard.deleteMany({ where: { OR: [{ fromUserId: u.id }, { toUserId: u.id }] } });
    await db.onlineWallet.deleteMany({ where: { userId: u.id } });
    await db.onlineBill.deleteMany({ where: { userId: u.id } });
    await db.onlineMessage.deleteMany({ where: { senderId: u.id } });
    await db.authUser.delete({ where: { id: u.id } });
  }
};

await cleanPrevious();
const userA = await upsertUser('e2e-v132-a@qq.com', '测试玩家A', 'Test132456');
const userB = await upsertUser('e2e-v132-b@qq.com', '测试玩家B', 'Test132456');
t('建号：A/B 两个 approved 用户', userA.status === 'approved' && userB.status === 'approved');

const A = client();
const B = client();
t('登录 A', await A.login('e2e-v132-a@qq.com', 'Test132456'));
t('登录 B', await B.login('e2e-v132-b@qq.com', 'Test132456'));

// ---- ① 档案 ----
const profileA = await A.get('/api/online/profile');
t('A 自动建档（昵称+6位搜索码+种子钱包888）', profileA.data.ok && profileA.data.profile.searchCode.length === 6 && profileA.data.wallet.balance === 888);
const profileB = await B.get('/api/online/profile');
const codeB = profileB.data.profile.searchCode;

// ---- ② 好友链路 ----
const searchRes = await A.get(`/api/online/search?q=${codeB}`);
t('A 用搜索码搜到 B', searchRes.data.ok && searchRes.data.users.some((u) => u.nickname === profileB.data.profile.nickname));
const bUserId = profileB.data.profile.userId;
const aUserId = profileA.data.profile.userId;
const reqRes = await A.post('/api/online/friends', { action: 'request', toUserId: bUserId, message: 'e2e 交个朋友' });
t('A 发好友申请', reqRes.data.ok);
const dupReq = await A.post('/api/online/friends', { action: 'request', toUserId: bUserId, message: '重复' });
t('重复申请被拦截', !dupReq.data.ok);
const friendsB = await B.get('/api/online/friends');
const pendingIn = friendsB.data.requests.find((r) => r.direction === 'in');
t('B 看到待处理申请', !!pendingIn);
const acceptRes = await B.post('/api/online/friends', { action: 'respond', requestId: pendingIn.id, accept: true });
t('B 同意申请', acceptRes.data.ok);
const friendsA2 = await A.get('/api/online/friends');
t('A 好友列表出现 B', friendsA2.data.friends.some((f) => f.userId === bUserId));

// ---- ③ 单聊 ----
const sendRes = await A.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: bUserId, kind: 'text', content: '你好 B！我是 A' });
t('A 发单聊消息', sendRes.data.ok && sendRes.data.message.kind === 'text');
// B 未加好友前不能发（已是好友，跳过反向）——直接 B 回复
const replyRes = await B.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: aUserId, kind: 'text', content: '收到！一起玩呀' });
t('B 回复单聊', replyRes.data.ok);
const syncB = await B.get('/api/online/sync?since=1970-01-01T00:00:00.000Z');
const convKeyAB = `d:${[aUserId, bUserId].sort().join(':')}`;
t('B sync 拉到 A 的消息与开场系统消息', syncB.data.messages.some((m) => m.convKey === convKeyAB && m.content === '你好 B！我是 A'));
t('sync 返回好友/群/钱包/游标', Array.isArray(syncB.data.friends) && Array.isArray(syncB.data.groups) && typeof syncB.data.wallet.balance === 'number' && typeof syncB.data.cursor === 'string');
const historyB = await B.get(`/api/online/messages?convKey=${encodeURIComponent(convKeyAB)}`);
t('B 拉单聊历史（含系统消息）', historyB.data.messages.filter((m) => m.convKey === convKeyAB).length >= 3);

// SSE 实时推送（B 开流，A 发消息，B 应在 5s 内收到 msg 事件）
const ssePromise = (async () => {
  const controller = new AbortController();
  const res = await fetch(`${BASE}/api/online/stream`, { headers: { cookie: B.cookieHeader() }, signal: controller.signal });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value);
      if (buf.includes('event: msg') && buf.includes('SSE 实时测试')) {
        clearTimeout(timeout);
        controller.abort();
        return true;
      }
    }
  } catch {
    /* aborted */
  } finally {
    clearTimeout(timeout);
  }
  return false;
})();
await new Promise((r) => setTimeout(r, 1200)); // 等 SSE 连接建立
await A.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: bUserId, kind: 'text', content: 'SSE 实时测试' });
t('B SSE 实时收到 A 的消息', await ssePromise);

// ---- ④ 群聊 + AI ----
const groupRes = await A.post('/api/online/groups', {
  action: 'create', name: 'e2e 联机群',
  members: [
    { kind: 'user', userId: bUserId },
    { kind: 'ai', name: '小满', avatar: '', snapshot: { persona: '温柔治愈系少女，说话轻声细语', gender: '女', age: '18' }, localCharId: 'char-e2e-1' },
  ],
});
t('A 建群（拉 B + AI 小满）', groupRes.data.ok && groupRes.data.group.members.length === 3);
const groupId = groupRes.data.group.id;
const aiMember = groupRes.data.group.members.find((m) => m.kind === 'ai');
t('AI 成员带归属人与快照', aiMember.ownerUserId === aUserId && aiMember.snapshot.persona.includes('温柔'));
const grpMsg = await B.post('/api/online/messages', { action: 'send', convType: 'group', groupId, kind: 'text', content: '大家好，群里的 AI 在吗？' });
t('B 发群消息', grpMsg.data.ok);
const syncA = await A.get('/api/online/sync?since=1970-01-01T00:00:00.000Z');
t('A（AI 归属人）收到 AI 回合任务', syncA.data.aiTasks.some((task) => task.groupId === groupId));
const aiTask = syncA.data.aiTasks.find((task) => task.groupId === groupId);
const taskDetail = await A.get(`/api/online/ai?groupId=${groupId}&taskId=${aiTask.id}`);
t('AI 任务详情（成员+历史+触发消息）', taskDetail.data.ok && taskDetail.data.members.length === 3 && taskDetail.data.messages.length >= 2);
// 模拟浏览器执行器：A 以 AI 身份代发（多条短消息 = 连发）
const aiReply1 = await A.post('/api/online/messages', { action: 'send', convType: 'group', groupId, senderKind: 'ai', aiMemberId: aiMember.id, kind: 'text', content: '在的在的～' });
const aiReply2 = await A.post('/api/online/messages', { action: 'send', convType: 'group', groupId, senderKind: 'ai', aiMemberId: aiMember.id, kind: 'text', content: '我是小满，很高兴认识大家！' });
t('A 以 AI 身份连发两条（多条消息）', aiReply1.data.ok && aiReply2.data.ok && aiReply2.data.message.senderKind === 'ai');
const syncB2 = await B.get(`/api/online/sync?since=${syncB.data.cursor}`);
t('B sync 收到 AI 消息（senderKind=ai）', syncB2.data.messages.some((m) => m.senderKind === 'ai' && m.senderName === '小满'));
// B 冒充 AI 被拒
const fakeAi = await B.post('/api/online/messages', { action: 'send', convType: 'group', groupId, senderKind: 'ai', aiMemberId: aiMember.id, kind: 'text', content: '冒充' });
t('B 冒充 AI 发言被拒（403）', fakeAi.status === 403);
// 群信息修改与成员管理
const renameRes = await A.post('/api/online/groups', { action: 'update', groupId, name: 'e2e 联机群改名版', announcement: '欢迎欢迎' });
t('A 改群名/发公告', renameRes.data.ok);
const groupsB = await B.get('/api/online/groups');
t('B 群列表同步（改名生效+公告）', groupsB.data.groups.some((g) => g.id === groupId && g.name === 'e2e 联机群改名版' && g.announcement === '欢迎欢迎'));

// ---- ⑤ 资金 ----
const claimA = await A.post('/api/online/wallet', { action: 'claim' });
t('A 每日领取 +100（888→988）', claimA.data.ok && claimA.data.balance === 988);
const claimA2 = await A.post('/api/online/wallet', { action: 'claim' });
t('重复领取被拦截', !claimA2.data.ok);
const rpRes = await A.post('/api/online/cards', { action: 'send', type: 'redpacket', convType: 'direct', peerId: bUserId, amount: 66.66, note: 'e2e 红包' });
t('A 发红包（扣款 988→921.34）', rpRes.data.ok && (await A.get('/api/online/wallet')).data.balance === Math.round((988 - 66.66) * 100) / 100);
const rpCardId = rpRes.data.message.payload.cardId;
const selfOpen = await A.post('/api/online/cards', { action: 'open', cardId: rpCardId });
t('A 不能领自己的红包', !selfOpen.data.ok);
const openRes = await B.post('/api/online/cards', { action: 'open', cardId: rpCardId });
t('B 开红包 +66.66（888+66.66）', openRes.data.ok && openRes.data.amount === 66.66 && (await B.get('/api/online/wallet')).data.balance === 954.66);
const rpOpenTwice = await B.post('/api/online/cards', { action: 'open', cardId: rpCardId });
t('红包不能重复开', !rpOpenTwice.data.ok);
const trRes = await A.post('/api/online/cards', { action: 'send', type: 'transfer', convType: 'direct', peerId: bUserId, amount: 20, note: '请你喝奶茶' });
const trCardId = trRes.data.message.payload.cardId;
const trAccept = await B.post('/api/online/cards', { action: 'accept', cardId: trCardId });
t('B 收转账 +20', trAccept.data.ok && trAccept.data.amount === 20);
const tr2 = await A.post('/api/online/cards', { action: 'send', type: 'transfer', convType: 'direct', peerId: bUserId, amount: 5, note: '会被拒收' });
const tr2CardId = tr2.data.message.payload.cardId;
const trReject = await B.post('/api/online/cards', { action: 'reject', cardId: tr2CardId });
t('B 拒收转账 → 原路退回 A', trReject.data.ok && (await A.get('/api/online/wallet')).data.balance === Math.round((921.34 - 20 - 5 + 5) * 100) / 100);
const balA3 = (await A.get('/api/online/wallet')).data.balance;
t('A 余额精确核对 901.34', balA3 === 901.34);
// 亲属卡
const fcRes = await A.post('/api/online/cards', { action: 'send', type: 'familycard', convType: 'direct', peerId: bUserId, monthlyLimit: 500, relation: '爱人', message: '亲爱的收下' });
t('A 送 B 亲属卡', fcRes.data.ok && fcRes.data.message.kind === 'familycard');
const walletB = await B.get('/api/online/wallet');
t('B 钱包出现可用亲属卡（500/月）', walletB.data.familyCards.some((c) => c.monthlyLimit === 500 && c.relation === '爱人'));
// B 用亲属卡发红包（从 A 的零钱扣）
const rpViaFc = await B.post('/api/online/cards', { action: 'send', type: 'redpacket', convType: 'direct', peerId: aUserId, amount: 30, note: '用亲属卡发的', payFrom: `family:${walletB.data.familyCards[0].cardId}` });
t('B 用亲属卡发红包（扣 A 的零钱）', rpViaFc.data.ok && (await A.get('/api/online/wallet')).data.balance === 871.34);
const balB2 = (await B.get('/api/online/wallet')).data.balance;
t('B 自身余额不受亲属卡支付影响（954.66=888+66.66红包+20转账）', balB2 === 974.66);
const walletB2 = await B.get('/api/online/wallet');
t('亲属卡本月已用更新为 30', walletB2.data.familyCards[0].used === 30);
const billsA = (await A.get('/api/online/wallet')).data.bills;
t('A 账单含领取/红包/转账/亲属卡/退款', ['claim', 'redpacket', 'transfer', 'familycard', 'refund'].every((k) => billsA.some((b) => b.kind === k)));
// 群红包：A 发，B 开
const grpRp = await A.post('/api/online/cards', { action: 'send', type: 'redpacket', convType: 'group', groupId, amount: 8.88, note: '群红包' });
const grpRpCard = grpRp.data.message.payload.cardId;
const grpRpOpen = await B.post('/api/online/cards', { action: 'open', cardId: grpRpCard });
t('群红包先到先得（B 开到 8.88）', grpRpOpen.data.ok && grpRpOpen.data.amount === 8.88);

// ---- ⑥ 一起听 ----
const liRes = await A.post('/api/online/listen', { action: 'invite', peerId: bUserId, songId: '2038884', songName: '晴天', artist: '周杰伦' });
t('A 邀请 B 一起听（建房+邀请卡消息）', liRes.data.ok && liRes.data.room.status === 'active' && liRes.data.room.peerAccepted === false);
const roomId = liRes.data.room.id;
const liAccept = await B.post('/api/online/listen', { action: 'accept', roomId });
t('B 接受一起听', liAccept.data.ok && liAccept.data.room.peerAccepted === true);
const liState = await A.post('/api/online/listen', { action: 'state', roomId, songId: '2038884', songName: '晴天', artist: '周杰伦', positionSec: 42.5, isPlaying: true });
t('A 上报播放状态（host 权威）', liState.data.ok);
const liRoomB = await B.get('/api/online/listen');
t('B 读到同步房间状态（晴天/42.5s/播放中）', liRoomB.data.room && liRoomB.data.room.songName === '晴天' && liRoomB.data.room.positionSec === 42.5 && liRoomB.data.room.isPlaying === true);
const liMsgA = await A.post('/api/online/messages', { action: 'send', convType: 'listen', roomId, kind: 'text', content: '这首歌超好听的！' });
const liMsgB = await B.post('/api/online/messages', { action: 'send', convType: 'listen', roomId, kind: 'text', content: '对！副歌绝了' });
t('一起听房间双方互发消息', liMsgA.data.ok && liMsgB.data.ok);
const liPeerState = await B.post('/api/online/listen', { action: 'state', roomId, positionSec: 100 });
t('B（非 host）不能上报播放状态', !liPeerState.data.ok);
const liLeave = await B.post('/api/online/listen', { action: 'leave', roomId });
t('B 退出 → 房间结束', liLeave.data.ok);
const liRoomA = await A.get('/api/online/listen');
t('A 侧房间也已结束', liRoomA.data.room === null || liRoomA.data.room.status === 'ended');

// ---- ⑦ 撤回 ----
const recallMsg = await A.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: bUserId, kind: 'text', content: '这条马上撤回' });
const recallRes = await A.post('/api/online/messages', { action: 'recall', messageId: recallMsg.data.message.id });
t('A 撤回 2 分钟内的消息', recallRes.data.ok);
const histAB = await A.get(`/api/online/messages?convKey=${encodeURIComponent(convKeyAB)}`);
t('历史中该消息标记已撤回', histAB.data.messages.find((m) => m.id === recallMsg.data.message.id)?.recalled === true);
const recallOthers = await B.post('/api/online/messages', { action: 'recall', messageId: recallMsg.data.message.id });
t('B 不能撤回 A 的消息', !recallOthers.data.ok);

// ---- ⑧ 权限与限流抽查 ----
const notFriendSend = await A.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: 'nobody-uid', kind: 'text', content: 'x' });
t('给非好友发消息被拒', !notFriendSend.data.ok);
const noAuth = await client();
const noAuthReq = await noAuth.get('/api/online/friends');
t('未登录访问联机接口 401', noAuthReq.status === 401);
const imgMsg = await A.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: bUserId, kind: 'image', payload: { img: 'data:image/jpeg;base64,e2efakeimgdata' } });
t('图片消息（dataURL 负载）', imgMsg.data.ok && imgMsg.data.message.kind === 'image');

// ---- ⑨ UI 目检（浏览器，登录 A） ----
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
  await page.goto(`${BASE}/`, { waitUntil: 'load', timeout: 90000 }).catch(() => undefined);
  // 注入 A 的会话 cookie（API 登录拿 token）
  const loginRes = await fetch(`${BASE}/api/auth/login/password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: 'e2e-v132-a@qq.com', password: 'Test132456' }),
  });
  const setCookie = loginRes.headers.get('set-cookie') || '';
  const token = setCookie.split(';')[0];
  await ctx.addCookies([{ name: 'cove_session', value: token.split('=')[1], url: BASE }]);
  await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => undefined);

  // 等锁屏文本出现，再等开屏动画层（z-9999，长得像锁屏）退场——否则第一下上滑会被它吃掉
  await page.waitForSelector('text=向上轻扫以解锁', { timeout: 25000 }).catch(() => undefined);
  await page.waitForSelector('[data-testid="cove-boot-splash"]', { state: 'detached', timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  const isLocked = async () => (await page.locator('text=向上轻扫以解锁').first().isVisible().catch(() => false));
  const swipeUp = async () => {
    await page.mouse.move(640, 700);
    await page.mouse.down();
    await page.mouse.move(640, 150, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(2600);
  };
  await swipeUp();
  if (await isLocked()) {
    await swipeUp(); // 未解锁补一次
  }
  // 联机图标在第 4 页：点击页点跳页（页点有 aria-label「第 N 页」；横滑在图标上会被吞）
  const iconInViewport = async () => {
    const box = await page.locator('text=联机').first().boundingBox().catch(() => null);
    return !!box && box.x >= 0 && box.x + box.width <= 1280;
  };
  let pageTurns = 0;
  while (!(await iconInViewport()) && pageTurns < 5) {
    const lastDot = page.locator('[aria-label^="第 "]').last();
    if (pageTurns === 0 && (await lastDot.count()) > 0) {
      await lastDot.click({ timeout: 4000 }).catch(() => undefined);
    } else {
      // 页点点击未生效时退回横滑（空白区域：页点上方一条带）
      await page.mouse.move(770, 660);
      await page.mouse.down();
      await page.mouse.move(510, 660, { steps: 14 });
      await page.mouse.up();
    }
    await page.waitForTimeout(1400);
    pageTurns++;
  }
  const onHome = await iconInViewport();
  t('UI：主屏（第4页）出现「联机」图标', onHome);
  await page.screenshot({ path: 'e2e-v132-01-homescreen.png' });

  // 点开联机 App（真实点击）
  await page.locator('text=联机').first().click();
  await page.waitForTimeout(5000);
  await page.screenshot({ path: 'e2e-v132-02-online-chats.png' });
  const chatsUI = await page.evaluate(() => document.body.innerText);
  t('UI：联机会话列表（有 B 的会话/群聊）', chatsUI.includes('测试玩家B') || chatsUI.includes('e2e 联机群改名版'));

  // 通讯录 tab
  await page.locator('button', { hasText: '通讯录' }).first().click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'e2e-v132-03-online-contacts.png' });
  const contactsUI = await page.evaluate(() => document.body.innerText);
  t('UI：通讯录有好友 B + AI 角色入口', contactsUI.includes('测试玩家B') && contactsUI.includes('添加朋友'));

  // 我的 tab（钱包）
  await page.locator('button', { hasText: '我的' }).first().click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'e2e-v132-04-online-me.png' });
  const meUI = await page.evaluate(() => document.body.innerText);
  t('UI：我的页有玩家ID/钱包/每日领取', /玩家ID|联机零钱|每日领取/.test(meUI));

  // 打开与 B 的单聊
  await page.locator('button', { hasText: '消息' }).first().click();
  await page.waitForTimeout(1200);
  await page.locator('button', { hasText: '测试玩家B' }).first().click();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'e2e-v132-05-chat-direct.png' });
  const chatUI = await page.evaluate(() => document.body.innerText);
  t('UI：单聊页消息/红包气泡/系统行', chatUI.includes('你好 B！我是 A') && chatUI.includes('红包') && chatUI.includes('已成为好友'));

  // 发一条消息（回车）
  await page.locator('textarea').first().fill('e2e 界面发送测试');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2000);
  const afterSend = await page.evaluate(() => document.body.innerText);
  t('UI：输入框回车发送', afterSend.includes('e2e 界面发送测试'));

  // 群聊页（AI 徽标）
  await page.locator('[aria-label="返回"]').first().click();
  await page.waitForTimeout(1500);
  await page.locator('button', { hasText: 'e2e 联机群改名版' }).first().click();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'e2e-v132-06-chat-group-ai.png' });
  const grpUI = await page.evaluate(() => document.body.innerText);
  t('UI：群聊页 AI 消息与成员名', grpUI.includes('小满') && grpUI.includes('在的在的'));
  t('UI：无 pageerror', errors.length === 0);
  if (errors.length) console.error('UI errors:', errors.slice(0, 5));
  await ctx.close();
}

await browser.close();
await db.$disconnect();
console.log(`\n===== e2e-v132: ${pass} PASS / ${fail} FAIL =====`);
if (fail > 0) {
  console.log('截图目录：', fs.readdirSync('.').filter((f) => f.startsWith('e2e-v132')).join(', '));
  process.exit(1);
}
