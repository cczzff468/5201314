// v133 联机功能完善 E2E：三个真实用户（A 群主 / B / C）
// ① 群转账修复：带 targetMemberRowId 的群转账成功收款；不带目标仍被拒
// ② 拼手气红包：随机拆分/每人限领一份/冒领被拒/并发双开各得其一/余额精确核对
// ③ 拼手气过期清算：剩余无人领的份额原路退回（sweep 部分退款）
// ④ 群管理员：setRole 设/撤 + 管理员权限生效/失效
// ⑤ 一起听邀请超时：2 分钟未接受 → 房间 expired → 再接受被拒
// ⑥ 快递分享卡（API 层 sharecard tag=快递）
// ⑦ UI 目检：群聊红包气泡（拼手气明细/手气最佳）+ 群转账选人面板 + 拼手气开关 + 群信息设管理
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';
import fs from 'node:fs';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
const browser = await chromium.launch();
let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name}`); } };
const r2 = (n) => Math.round(n * 100) / 100;

function client() {
  let cookie = '';
  return {
    async login(account, password) {
      const res = await fetch(`${BASE}/api/auth/login/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account, password }),
      });
      cookie = (res.headers.get('set-cookie') || '').split(';')[0];
      return res.ok;
    },
    async get(path) {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    },
    async post(path, body) {
      const res = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify(body ?? {}),
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    },
    cookieHeader: () => cookie,
  };
}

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

// 清上一轮残留
{
  const olds = await db.authUser.findMany({ where: { email: { startsWith: 'e2e-v133-' } } });
  for (const u of olds) {
    await db.friendship.deleteMany({ where: { OR: [{ userA: u.id }, { userB: u.id }] } });
    await db.friendRequest.deleteMany({ where: { OR: [{ fromUserId: u.id }, { toUserId: u.id }] } });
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
    await db.onlineCard.deleteMany({ where: { OR: [{ fromUserId: u.id }, { toUserId: u.id }] } });
    await db.onlineWallet.deleteMany({ where: { userId: u.id } });
    await db.onlineBill.deleteMany({ where: { userId: u.id } });
    await db.onlineMessage.deleteMany({ where: { senderId: u.id } });
    await db.onlineProfile.deleteMany({ where: { userId: u.id } });
    await db.authUser.delete({ where: { id: u.id } });
  }
}

const userA = await upsertUser('e2e-v133-a@qq.com', '拼手气A', 'Test133456');
const userB = await upsertUser('e2e-v133-b@qq.com', '拼手气B', 'Test133456');
const userC = await upsertUser('e2e-v133-c@qq.com', '拼手气C', 'Test133456');
t('建号：A/B/C 三个 approved 用户', [userA, userB, userC].every((u) => u.status === 'approved'));

const A = client(), B = client(), C = client();
t('登录 A/B/C', (await A.login('e2e-v133-a@qq.com', 'Test133456')) && (await B.login('e2e-v133-b@qq.com', 'Test133456')) && (await C.login('e2e-v133-c@qq.com', 'Test133456')));

const pa = (await A.get('/api/online/profile')).data;
const pb = (await B.get('/api/online/profile')).data;
const pc = (await C.get('/api/online/profile')).data;
const aId = pa.profile.userId, bId = pb.profile.userId, cId = pc.profile.userId;
const bal = async (cl) => (await cl.get('/api/online/wallet')).data.balance;

// ---- 好友三角：A-B、A-C ----
await A.post('/api/online/friends', { action: 'request', toUserId: bId, message: 'e2e' });
await A.post('/api/online/friends', { action: 'request', toUserId: cId, message: 'e2e' });
for (const [cl, uid] of [[B, aId], [C, aId]]) {
  const fr = (await cl.get('/api/online/friends')).data.requests.find((x) => x.direction === 'in');
  await cl.post('/api/online/friends', { action: 'respond', requestId: fr.id, accept: true });
}
const fA = (await A.get('/api/online/friends')).data.friends;
t('A 与 B/C 互为好友', fA.some((f) => f.userId === bId) && fA.some((f) => f.userId === cId));

// ---- 建群（A 拉 B、C + AI）----
const grp = (await A.post('/api/online/groups', {
  action: 'create', name: 'e2e v133 群',
  members: [
    { kind: 'user', userId: bId }, { kind: 'user', userId: cId },
    { kind: 'ai', name: '小福', snapshot: { persona: '活泼的群宠' }, localCharId: 'char-v133' },
  ],
})).data;
t('A 建群（B+C+AI 共4成员）', grp.ok && grp.group.members.length === 4);
const gid = grp.group.id;
const bRow = grp.group.members.find((m) => m.kind === 'user' && m.userId === bId);
const cRow = grp.group.members.find((m) => m.kind === 'user' && m.userId === cId);

// ---- ① 群转账修复 ----
const noTarget = await A.post('/api/online/cards', { action: 'send', type: 'transfer', convType: 'group', groupId: gid, amount: 5, note: '无目标' });
t('群转账不带目标仍被拒（修复的是 UI 侧选人）', !noTarget.data.ok);
const gtr = await A.post('/api/online/cards', { action: 'send', type: 'transfer', convType: 'group', groupId: gid, amount: 15, targetMemberRowId: bRow.id, note: '群转 B' });
t('A 群转账给 B（targetMemberRowId）', gtr.data.ok && gtr.data.message.payload.targetLabel === '拼手气B');
const gtrCard = gtr.data.message.payload.cardId;
const gtrAccept = await B.post('/api/online/cards', { action: 'accept', cardId: gtrCard });
t('B 收群转账 +15（888→903）', gtrAccept.data.ok && r2(await bal(B)) === 903);
const gtrHijack = await C.post('/api/online/cards', { action: 'accept', cardId: gtrCard });
t('C 不能收 B 的转账', !gtrHijack.data.ok);

// ---- A 领每日 + 群转账扣款核对 ----
await A.post('/api/online/wallet', { action: 'claim' });
t('A 领取后余额 973（888+100-15）', r2(await bal(A)) === 973);

// ---- ② 拼手气红包 ----
const lucky1 = await A.post('/api/online/cards', { action: 'send', type: 'redpacket', convType: 'group', groupId: gid, amount: 10, mode: 'lucky', count: 3, note: '拼手气试试' });
t('A 发 10 元 3 份拼手气红包', lucky1.data.ok && lucky1.data.message.payload.mode === 'lucky' && lucky1.data.message.payload.count === 3);
const lucky1Card = lucky1.data.message.payload.cardId;
t('A 扣款 10（973→963）', r2(await bal(A)) === 963);
const selfGrab = await A.post('/api/online/cards', { action: 'open', cardId: lucky1Card });
t('A 不能抢自己的拼手气', !selfGrab.data.ok);
const bGrab1 = await B.post('/api/online/cards', { action: 'open', cardId: lucky1Card });
const bPart = bGrab1.data.amount ?? 0;
t('B 抢到一份（金额>0）', bGrab1.data.ok && bPart > 0 && r2(await bal(B)) === r2(903 + bPart));
const bGrabAgain = await B.post('/api/online/cards', { action: 'open', cardId: lucky1Card });
t('B 再抢被拒（每人限一份）', !bGrabAgain.data.ok);
const cGrab1 = await C.post('/api/online/cards', { action: 'open', cardId: lucky1Card });
const cPart = cGrab1.data.amount ?? 0;
t('C 抢到一份', cGrab1.data.ok && cPart > 0 && r2(await bal(C)) === r2(888 + cPart));
// 消息 payload 同步（领取明细 + 手气最佳标记）
const gHist = (await A.get(`/api/online/messages?convKey=${encodeURIComponent(`g:${gid}`)}`)).data.messages;
const lucky1Msg = gHist.find((m) => m.payload.cardId === lucky1Card);
t('红包消息明细：已领2/3份 + 两人明细 + 手气最佳', lucky1Msg.payload.takenDetail.length === 2 && lucky1Msg.payload.takenDetail.filter((x) => x.best).length === 1);
t('红包仍 pending（剩 1 份）', lucky1Msg.payload.status === 'pending');

// 并发：第二发包 6 元 3 份，B/C 同时抢 → 各得一份不冲突
const lucky2 = await A.post('/api/online/cards', { action: 'send', type: 'redpacket', convType: 'group', groupId: gid, amount: 6, mode: 'lucky', count: 3, note: '并发抢' });
const lucky2Card = lucky2.data.message.payload.cardId;
const [bG2, cG2] = await Promise.all([
  B.post('/api/online/cards', { action: 'open', cardId: lucky2Card }),
  C.post('/api/online/cards', { action: 'open', cardId: lucky2Card }),
]);
const bPart2 = bG2.data.amount ?? 0, cPart2 = cG2.data.amount ?? 0;
t('B/C 并发抢各得一份（互不覆盖）', bG2.data.ok && cG2.data.ok && bPart2 > 0 && cPart2 > 0);
t('并发后余额核对', r2(await bal(B)) === r2(903 + bPart + bPart2) && r2(await bal(C)) === r2(888 + cPart + cPart2));
t('A 扣款 6（963→957）', r2(await bal(A)) === 957);

// 普通群红包回归（整包先到先得不受影响）
const normalRp = await A.post('/api/online/cards', { action: 'send', type: 'redpacket', convType: 'group', groupId: gid, amount: 5, note: '整包' });
const nOpen = await B.post('/api/online/cards', { action: 'open', cardId: normalRp.data.message.payload.cardId });
t('普通群红包回归：B 整包开到 5', nOpen.data.ok && nOpen.data.amount === 5);
t('A 余额 952', r2(await bal(A)) === 952);

// ---- ③ 拼手气过期清算：剩余份额退回 ----
await db.onlineCard.updateMany({
  where: { id: { in: [lucky1Card, lucky2Card] } },
  data: { expiresAt: new Date(Date.now() - 60_000) },
});
await B.get('/api/online/sync?since=1970-01-01T00:00:00.000Z'); // 触发 sweep
const leftover = r2(10 - bPart - cPart + 6 - bPart2 - cPart2);
t('过期 sweep：无人领份额退回 A（952→%s）', r2(await bal(A)) === r2(952 + leftover), );
console.log(`  (B份=${bPart} C份=${cPart} B份2=${bPart2} C份2=${cPart2} 退回=${leftover})`);
const gHist2 = (await A.get(`/api/online/messages?convKey=${encodeURIComponent(`g:${gid}`)}`)).data.messages;
const lucky1Msg2 = gHist2.find((m) => m.payload.cardId === lucky1Card);
t('红包消息状态变已退回 + 明细保留', lucky1Msg2.payload.status === 'returned' && lucky1Msg2.payload.takenDetail.length === 2);
const expiredReopen = await B.post('/api/online/cards', { action: 'open', cardId: lucky1Card });
t('过期后不能再抢', !expiredReopen.data.ok);

// ---- ④ 群管理员 setRole ----
const setAdmin = await A.post('/api/online/groups', { action: 'setRole', groupId: gid, memberRowId: bRow.id, role: 'admin' });
t('A 设 B 为管理员', setAdmin.data.ok && setAdmin.data.role === 'admin');
const annByAdmin = await B.post('/api/online/groups', { action: 'update', groupId: gid, announcement: '管理员公告测试' });
t('B（管理员）可改群公告', annByAdmin.data.ok);
const setByAdmin = await B.post('/api/online/groups', { action: 'setRole', groupId: gid, memberRowId: cRow.id, role: 'admin' });
t('管理员不能设管理员（仅群主）', setByAdmin.status === 403);
const revoke = await A.post('/api/online/groups', { action: 'setRole', groupId: gid, memberRowId: bRow.id, role: 'member' });
t('A 撤销 B 管理员', revoke.data.ok);
const annAfter = await B.post('/api/online/groups', { action: 'update', groupId: gid, announcement: '再试试' });
t('撤销后 B 改公告被拒', annAfter.status === 403);

// ---- ⑤ 一起听邀请超时 ----
const li = await A.post('/api/online/listen', { action: 'invite', peerId: bId, songName: '拖延症之歌' });
t('A 邀 B 一起听（未接受）', li.data.ok && li.data.room.peerAccepted === false);
const roomId = li.data.room.id;
await db.listenRoom.update({ where: { id: roomId }, data: { createdAt: new Date(Date.now() - 180_000) } });
await C.get('/api/online/sync?since=1970-01-01T00:00:00.000Z'); // 触发 sweep（B 侧 2 分钟未接受）
const lateAccept = await B.post('/api/online/listen', { action: 'accept', roomId });
t('超时后 B 再接受被拒（房间 expired）', !lateAccept.data.ok);
const roomAfter = await db.listenRoom.findUnique({ where: { id: roomId } });
t('房间状态=expired', roomAfter.status === 'expired');

// ---- ⑥ 快递分享卡 ----
const exp = await A.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: bId, kind: 'sharecard', payload: { tag: '快递', title: '小熊玩偶', subtitle: '运输中：包裹已到达杭州转运中心', image: '', inTransit: true } });
t('快递物流分享卡（tag=快递）', exp.data.ok && exp.data.message.payload.tag === '快递');

// ---- ⑦ UI 目检 ----
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
  const loginRes = await fetch(`${BASE}/api/auth/login/password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: 'e2e-v133-a@qq.com', password: 'Test133456' }),
  });
  const token = (loginRes.headers.get('set-cookie') || '').split(';')[0];
  await page.goto(`${BASE}/`, { waitUntil: 'load', timeout: 90000 }).catch(() => undefined);
  await ctx.addCookies([{ name: 'cove_session', value: token.split('=')[1], url: BASE }]);
  await page.reload({ waitUntil: 'load', timeout: 90000 }).catch(() => undefined);
  await page.waitForSelector('text=向上轻扫以解锁', { timeout: 25000 }).catch(() => undefined);
  await page.waitForSelector('[data-testid="cove-boot-splash"]', { state: 'detached', timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  const swipeUp = async () => {
    await page.mouse.move(640, 700);
    await page.mouse.down();
    await page.mouse.move(640, 150, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(2600);
  };
  await swipeUp();
  await swipeUp();
  const iconInViewport = async () => {
    const box = await page.locator('text=联机').first().boundingBox().catch(() => null);
    return !!box && box.x >= 0 && box.x + box.width <= 1280;
  };
  let turns = 0;
  while (!(await iconInViewport()) && turns < 5) {
    const lastDot = page.locator('[aria-label^="第 "]').last();
    if (turns === 0 && (await lastDot.count()) > 0) {
      await lastDot.click({ timeout: 4000 }).catch(() => undefined);
    } else {
      await page.mouse.move(770, 660);
      await page.mouse.down();
      await page.mouse.move(510, 660, { steps: 14 });
      await page.mouse.up();
    }
    await page.waitForTimeout(1400);
    turns++;
  }
  t('UI：主屏出现联机图标', await iconInViewport());
  await page.screenshot({ path: 'e2e-v133-01-home.png' });

  await page.locator('text=联机').first().click();
  await page.waitForTimeout(5000);
  // 打开群聊
  await page.locator('button', { hasText: 'e2e v133 群' }).first().click();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'e2e-v133-02-group-chat.png' });
  const grpUI = await page.evaluate(() => document.body.innerText);
  t('UI：拼手气红包气泡（标题/明细/退回）', grpUI.includes('拼手气红包') && grpUI.includes('已领') && grpUI.includes('已退回'));
  t('UI：手气最佳标记', grpUI.includes('👑'));
  t('UI：群转账气泡显示转给目标', grpUI.includes('转给 拼手气B'));

  // 加号面板 → 转账：群转账选人面板（bug 修复验证）；force=true 绕过透明悬浮球层的 actionability 检查
  await page.locator('[aria-label="更多"]').first().click({ force: true });
  await page.waitForTimeout(800);
  await page.locator('.grid.grid-cols-4 button', { hasText: '转账' }).first().click({ force: true });
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'e2e-v133-03-transfer-picker.png' });
  const trUI = await page.evaluate(() => document.body.innerText);
  t('UI：群转账出现成员选择（转给群里的谁）', trUI.includes('转给群里的谁') && trUI.includes('拼手气B'));
  // 选 B → 显示金额输入（sheet 容器内的 chip，排除消息气泡与 @ 快捷条）
  await page.locator('div.rounded-t-3xl button.rounded-full').filter({ hasText: '拼手气B' }).first().click({ force: true });
  await page.waitForTimeout(400);
  t('UI：选中后进入金额输入', (await page.locator('div.rounded-t-3xl input[placeholder^="金额"]').count()) > 0);
  // 关闭弹层：点 sheet 自身的全屏 overlay（:has 精确定位，避开常驻 z-40 层）
  const closeSheet = async () => {
    const ov = page.locator('div.absolute.inset-0.z-40:has(div.rounded-t-3xl)').first();
    if (await ov.count()) await ov.click({ force: true, position: { x: 30, y: 30 } });
    await page.waitForTimeout(500);
  };
  await closeSheet();

  // 红包面板：拼手气开关 + 份数输入（面板若已收起则重新打开）
  const plusOpen = async () => (await page.locator('.grid.grid-cols-4').count()) > 0;
  if (!(await plusOpen())) {
    await page.locator('[aria-label="更多"]').first().click({ force: true });
    await page.waitForTimeout(500);
  }
  await page.locator('.grid.grid-cols-4 button', { hasText: '红包' }).first().click({ force: true });
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'e2e-v133-04-lucky-rp.png' });
  const rpUI = await page.evaluate(() => document.body.innerText);
  t('UI：红包面板有拼手气/整包切换', rpUI.includes('拼手气') && rpUI.includes('整包'));
  t('UI：有份数输入提示', (await page.locator('div.rounded-t-3xl input[placeholder*="每人限领一份"]').count()) > 0);

  // 群信息页：设管理按钮（先关弹层再点右上角群信息）
  await closeSheet();
  await page.locator('[aria-label="群信息"]').first().click({ force: true });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: 'e2e-v133-05-group-info.png' });
  const giUI = await page.evaluate(() => document.body.innerText);
  if (!(giUI.includes('设管理') || giUI.includes('撤管理'))) {
    console.error('  [debug] 群信息页文本片段：', giUI.slice(0, 300).replace(/\n/g, '|'));
  }
  t('UI：群信息页有设管理入口 + 管理员角标', giUI.includes('设管理') || giUI.includes('撤管理'));
  t('UI：无 pageerror', errors.length === 0);
  if (errors.length) console.error('UI errors:', errors.slice(0, 5));
  await ctx.close();
}

await browser.close();
await db.$disconnect();
console.log(`\n===== e2e-v133: ${pass} PASS / ${fail} FAIL =====`);
if (fail > 0) {
  console.log('截图：', fs.readdirSync('.').filter((f) => f.startsWith('e2e-v133')).join(', '));
  process.exit(1);
}
