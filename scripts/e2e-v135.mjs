// v135 联机礼物闭环 E2E（API 层）：美团/淘宝礼物 · 收下闭环 · 卡片详情 · 亲属卡管理 · 钱包 receivedGifts
// 两个真实用户 A/B 建好友 → A 送美团礼物 → B 收下 → 双方状态同步 / 详情 / 二次收下拒绝 / 权限 / 亲属卡详情+收回
import { PrismaClient } from '@prisma/client';
import { scryptSync, randomBytes } from 'node:crypto';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name} ${extra}`); } };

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
    async post(path, body) {
      const res = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify(body ?? {}),
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    },
    async get(path) {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    },
  };
}

async function upsertUser(email, name, password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email } });
  if (existing) {
    return db.authUser.update({ where: { id: existing.id }, data: { password: `${salt}:${hash}`, status: 'approved', role: 'user', name } });
  }
  return db.authUser.create({ data: { email, name, password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

const A = await upsertUser('e2e-v135a@qq.com', 'V135A', 'Test134456');
const B = await upsertUser('e2e-v135b@qq.com', 'V135B', 'Test134456');
const C = await upsertUser('e2e-v135c@qq.com', 'V135C', 'Test134456');

const convKey = `d:${[A.id, B.id].sort().join(':')}`;
// 清残留 + 建好友
{
  await db.friendship.deleteMany({ where: { OR: [{ userA: A.id, userB: B.id }, { userA: B.id, userB: A.id }] } });
  await db.onlineMessage.deleteMany({ where: { convKey } });
  await db.onlineCard.deleteMany({ where: { OR: [{ fromUserId: A.id, toUserId: B.id, type: 'gift' }, { fromUserId: A.id, toUserId: B.id, type: 'familycard' }] } });
  const [uA, uB] = [A.id, B.id].sort();
  await db.friendship.create({ data: { userA: uA, userB: uB } });
}

const ca = client();
const cb = client();
const cc = client();
t('A 登录', await ca.login('e2e-v135a@qq.com', 'Test134456'));
t('B 登录', await cb.login('e2e-v135b@qq.com', 'Test134456'));
t('C 登录', await cc.login('e2e-v135c@qq.com', 'Test134456'));

// ---- ① A 送美团礼物（把 A 自己美团买的一单送给 B） ----
let giftMsg;
{
  const walletBefore = (await ca.get('/api/online/wallet')).data.balance;
  const r = await ca.post('/api/online/cards', {
    action: 'send', type: 'gift', convType: 'direct', peerId: B.id,
    gift: {
      source: 'meituan', title: '肯德基宅急送', image: '', detail: '香辣鸡腿堡×2、可乐×2',
      countLabel: '4 件 · ¥66.00', value: 66, note: '请你吃！',
    },
  });
  giftMsg = r.data.message;
  t('礼物发送 ok（giftcard 消息落库）', r.status === 200 && giftMsg?.kind === 'giftcard', JSON.stringify(r.data).slice(0, 100));
  t('礼物卡带 cardId + pending', !!giftMsg?.payload?.cardId && giftMsg?.payload?.status === 'pending');
  t('礼物卡带来源/标题/明细', giftMsg?.payload?.source === 'meituan' && giftMsg?.payload?.title === '肯德基宅急送' && String(giftMsg?.payload?.detail ?? '').includes('香辣鸡腿堡'));
  t('礼物卡带留言', giftMsg?.payload?.note === '请你吃！');
  const walletAfter = (await ca.get('/api/online/wallet')).data.balance;
  t('礼物不动钱包余额（实物心意非资金卡）', Math.abs(walletAfter - walletBefore) < 0.001, `${walletBefore}→${walletAfter}`);
}

// ---- ② 权限：C 收不了、A 自己收不了、accept 入口被引导走 claim ----
{
  const rC = await cc.post('/api/online/cards', { action: 'claim', cardId: giftMsg.payload.cardId });
  t('非收方 claim 被拒（403）', rC.status === 403);
  const rA = await ca.post('/api/online/cards', { action: 'claim', cardId: giftMsg.payload.cardId });
  t('赠送人自己 claim 被拒（403）', rA.status === 403);
  const rAcc = await cb.post('/api/online/cards', { action: 'accept', cardId: giftMsg.payload.cardId });
  t('accept 对礼物被引导走 claim（报错不误记账）', rAcc.status === 400 && /claim/.test(String(rAcc.data?.error ?? '')), JSON.stringify(rAcc.data).slice(0, 80));
}

// ---- ③ B 收下礼物 → 双方状态同步 + 系统报喜消息 ----
{
  const r = await cb.post('/api/online/cards', { action: 'claim', cardId: giftMsg.payload.cardId });
  t('B 收下 ok', r.status === 200 && r.data?.title === '肯德基宅急送', JSON.stringify(r.data).slice(0, 80));
  // DB 消息 payload 同步（B/A 两侧 history 拉到的都应是 received）
  const hist = await cb.get(`/api/online/messages?convKey=${encodeURIComponent(convKey)}`);
  const updated = (hist.data?.messages ?? []).find((m) => m.id === giftMsg.id);
  t('消息 payload 状态同步 received', updated?.payload?.status === 'received');
  t('payload 带收下人昵称', updated?.payload?.claimedBy === 'V135B', `实际=${updated?.payload?.claimedBy}`);
  const sys = (hist.data?.messages ?? []).filter((m) => m.kind === 'system' || m.senderKind === 'system');
  t('系统报喜消息落库', sys.some((m) => String(m.content).includes('收下了') && String(m.content).includes('肯德基宅急送')), JSON.stringify(sys.map((m) => m.content)));
}

// ---- ④ 二次收下拒绝 ----
{
  const r = await cb.post('/api/online/cards', { action: 'claim', cardId: giftMsg.payload.cardId });
  t('二次收下被拒', r.status === 400 && /已经收下/.test(String(r.data?.error ?? '')));
}

// ---- ⑤ 卡片详情（B 与 A 都能查；含内容/状态/收下人） ----
{
  const rB = await cb.post('/api/online/cards', { action: 'detail', cardId: giftMsg.payload.cardId });
  t('收方查详情 ok', rB.status === 200 && rB.data?.detail?.type === 'gift' && rB.data?.detail?.status === 'received');
  t('详情带明细与价值', String(rB.data?.detail?.giftDetail ?? '').includes('香辣鸡腿堡') && rB.data?.detail?.amount === 66);
  t('详情带收下人', rB.data?.detail?.claimedBy === 'V135B');
  const rA = await ca.post('/api/online/cards', { action: 'detail', cardId: giftMsg.payload.cardId });
  t('赠方查详情 ok', rA.status === 200 && rA.data?.detail?.fromName === 'V135A');
  const rC = await cc.post('/api/online/cards', { action: 'detail', cardId: giftMsg.payload.cardId });
  t('无关人查详情被拒（403）', rC.status === 403);
}

// ---- ⑥ 群聊发礼物被拒（只能送给好友单聊） ----
{
  // 真实建群（A 拉群），确保走到 gift 分支而不是群权限分支
  const r = await ca.post('/api/online/groups', { action: 'create', name: 'v135礼物测试群', members: [{ kind: 'user', userId: B.id }] });
  const groupId = r.data?.group?.id;
  t('建群 ok', !!groupId);
  const rg = await ca.post('/api/online/cards', {
    action: 'send', type: 'gift', convType: 'group', groupId,
    gift: { source: 'taobao', title: '测试' },
  });
  t('群聊礼物被拒', rg.status === 400 && /只能送给好友/.test(String(rg.data?.error ?? '')), JSON.stringify(rg.data).slice(0, 80));
  // 清理测试群
  if (groupId) await db.onlineGroup.deleteMany({ where: { id: groupId } }).catch(() => undefined);
}

// ---- ⑦ B 钱包 receivedGifts 有这份礼物 ----
{
  const w = await cb.get('/api/online/wallet');
  const gifts = w.data?.receivedGifts ?? [];
  t('钱包返回 receivedGifts', Array.isArray(gifts));
  const mine = gifts.find((g) => g.cardId === giftMsg.payload.cardId);
  t('receivedGifts 含这份礼物', !!mine && mine.title === '肯德基宅急送' && mine.fromNickname === 'V135A' && mine.value === 66, JSON.stringify(mine ?? null).slice(0, 100));
}

// ---- ⑧ 亲属卡详情 + 收回（v135 完善项） ----
{
  const balBefore = (await ca.get('/api/online/wallet')).data.balance;
  const r = await ca.post('/api/online/cards', {
    action: 'send', type: 'familycard', convType: 'direct', peerId: B.id,
    monthlyLimit: 500, relation: '爱人', message: '照顾好自己',
  });
  const famMsg = r.data.message;
  t('亲属卡发送 ok', r.status === 200 && famMsg?.kind === 'familycard' && !!famMsg?.payload?.cardId);
  const d = await cb.post('/api/online/cards', { action: 'detail', cardId: famMsg.payload.cardId });
  t('亲属卡详情（额度/关系/用量）', d.status === 200 && d.data?.detail?.monthlyLimit === 500 && d.data?.detail?.relation === '爱人' && d.data?.detail?.usedThisMonth === 0, JSON.stringify(d.data?.detail ?? null).slice(0, 120));
  const ret = await ca.post('/api/online/cards', { action: 'return', cardId: famMsg.payload.cardId });
  t('赠送人收回亲属卡 ok', ret.status === 200);
  const d2 = await ca.post('/api/online/cards', { action: 'detail', cardId: famMsg.payload.cardId });
  t('收回后状态同步', d2.data?.detail?.status === 'returned');
  const retB = await cb.post('/api/online/cards', { action: 'return', cardId: famMsg.payload.cardId });
  t('收方不能收回（403/已停止）', retB.status === 403 || /已停止/.test(String(retB.data?.error ?? '')));
  void balBefore;
}

// ---- ⑨ 淘宝礼物回归（taobao source 正常走闭环） ----
{
  const r = await ca.post('/api/online/cards', {
    action: 'send', type: 'gift', convType: 'direct', peerId: B.id,
    gift: { source: 'taobao', title: '毛绒小熊', detail: '毛绒小熊×1', countLabel: '1 件 · ¥39.90', value: 39.9, note: '送你的～' },
  });
  t('淘宝礼物发送 ok', r.status === 200 && r.data.message?.payload?.source === 'taobao');
  const r2 = await cb.post('/api/online/cards', { action: 'claim', cardId: r.data.message.payload.cardId });
  t('淘宝礼物收下 ok', r2.status === 200 && r2.data?.title === '毛绒小熊');
}

// ---- ⑩ 分享卡（美团订单动态）回归：不建卡、直接消息 ----
{
  const r = await ca.post('/api/online/messages', {
    action: 'send', convType: 'direct', peerId: B.id, kind: 'sharecard',
    payload: { tag: '美团', title: '肯德基 · 香辣鸡腿堡', subtitle: '已送达 · ¥66.00' },
  });
  t('美团分享卡回归 ok', r.status === 200 && r.data.message?.kind === 'sharecard');
}

console.log(`\nv135 结果：${pass} 通过 / ${fail} 失败`);
await db.$disconnect();
process.exit(fail > 0 ? 1 : 0);
