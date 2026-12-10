// v148 冒烟测试：联机资金链路（账单对方名/亲属卡赠送与消费扣款/送出卡列表/钱包SSE推送）
// 覆盖本轮修复：
// ① A 发红包/转账给 B → A 的 OnlineBill 带 peerName（此前为空串）
// ② A 送亲属卡给 B → GET /api/online/wallet 返回 sentFamilyCards
// ③ B 用 A 送的亲属卡付红包 → 扣 A 的钱 + A 的账单 kind=familycard 且 peerName=B
// ④ B 领 A 的红包 → B 的账单带 peerName=A（发放人昵称）
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.error(`FAIL ${name} ${extra}`); } };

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

const A = await upsertUser('e2e-v148a@qq.com', 'V148A', 'Test148456');
const B = await upsertUser('e2e-v148b@qq.com', 'V148B', 'Test148456');
{
  const [uA, uB] = [A.id, B.id].sort();
  await db.friendship.upsert({ where: { userA_userB: { userA: uA, userB: uB } }, create: { userA: uA, userB: uB }, update: {} });
  // 清理历史测试数据
  await db.onlineCard.deleteMany({ where: { OR: [{ fromUserId: A.id }, { toUserId: A.id }, { fromUserId: B.id }, { toUserId: B.id }] } });
  await db.onlineMessage.deleteMany({ where: { convKey: { contains: uA } } });
}

const a = client();
const b = client();
t('A 登录', await a.login('e2e-v148a@qq.com', 'Test148456'));
t('B 登录', await b.login('e2e-v148b@qq.com', 'Test148456'));
t('B 设置微信昵称', (await b.patch('/api/online/profile', { wxNickname: 'V148B微信名' })).status === 200);

// ---- ① A 发红包/转账给 B → A 账单带对方名 ----
{
  const rp = await a.post('/api/online/cards', { action: 'send', type: 'redpacket', convType: 'direct', peerId: B.id, amount: 2.5, note: 'v148测试红包' });
  t('A 发红包给 B', rp.status === 200, JSON.stringify(rp.data).slice(0, 160));
  const tr = await a.post('/api/online/cards', { action: 'send', type: 'transfer', convType: 'direct', peerId: B.id, amount: 1.2, note: 'v148测试转账' });
  t('A 转账给 B', tr.status === 200, JSON.stringify(tr.data).slice(0, 160));

  const w = await a.get('/api/online/wallet');
  const bills = w.data?.wallet?.bills ?? w.data?.bills ?? [];
  const rpBill = bills.find((x) => x.kind === 'redpacket' && x.amount === -2.5);
  t('A 账单有红包支出条目', Boolean(rpBill), JSON.stringify(bills).slice(0, 200));
  t('A 红包账单带对方名（V148B微信名）', rpBill?.peerName === 'V148B微信名', JSON.stringify(rpBill ?? {}));
  const trBill = bills.find((x) => x.kind === 'transfer' && x.amount === -1.2);
  t('A 转账账单带对方名', trBill?.peerName === 'V148B微信名', JSON.stringify(trBill ?? {}));
}

// ---- ② A 送亲属卡 → sentFamilyCards ----
let famCardId = '';
{
  const fc = await a.post('/api/online/cards', { action: 'send', type: 'familycard', convType: 'direct', peerId: B.id, monthlyLimit: 100, relation: '家人', message: 'v148亲属卡' });
  t('A 送亲属卡给 B', fc.status === 200, JSON.stringify(fc.data).slice(0, 160));
  const w = await a.get('/api/online/wallet');
  const sent = w.data?.wallet?.sentFamilyCards ?? w.data?.sentFamilyCards ?? [];
  const mine = sent.find((c) => c.toUserId === B.id && c.status === 'active');
  famCardId = mine?.cardId ?? '';
  t('A 钱包返回送出的亲属卡（sentFamilyCards）', Boolean(mine), JSON.stringify(sent).slice(0, 240));
  t('送出卡带对方昵称', mine?.toNickname === 'V148B微信名', JSON.stringify(mine ?? {}));
}

// ---- ③ B 用亲属卡付红包 → 扣 A 的钱 + A 账单 familycard + peerName=B ----
{
  const w0 = await a.get('/api/online/wallet');
  const bal0 = w0.data?.wallet?.balance ?? w0.data?.balance ?? 0;
  const pay = await b.post('/api/online/cards', { action: 'send', type: 'redpacket', convType: 'direct', peerId: A.id, amount: 3.3, note: 'B用亲属卡付的红包', payFrom: `family:${famCardId}` });
  t('B 用亲属卡付红包', pay.status === 200, JSON.stringify(pay.data).slice(0, 200));
  const w1 = await a.get('/api/online/wallet');
  const bal1 = w1.data?.wallet?.balance ?? w1.data?.balance ?? 0;
  t('A 余额被扣 3.3（亲属卡代付）', Math.abs(bal0 - bal1 - 3.3) < 0.001, `${bal0} -> ${bal1}`);
  const bills = w1.data?.wallet?.bills ?? w1.data?.bills ?? [];
  const famBill = bills.find((x) => x.kind === 'familycard' && x.amount === -3.3);
  t('A 账单有亲属卡扣款条目', Boolean(famBill), JSON.stringify(bills).slice(0, 240));
  t('亲属卡扣款带使用人昵称（谁用了亲属卡）', famBill?.peerName === 'V148B微信名', JSON.stringify(famBill ?? {}));
}

// ---- ④ B 领 A 的红包 → B 账单带发放人名 ----
{
  // 找 A 发的 2.5 元红包的消息（B 视角）
  const hist = await b.get(`/api/online/messages?convKey=d:${[A.id, B.id].sort().join(':')}`);
  const msgs = hist.data?.messages ?? [];
  const rpMsg = msgs.find((m) => m.kind === 'redpacket' && m.payload?.cardId);
  t('B 能看到 A 的红包消息', Boolean(rpMsg), JSON.stringify(msgs.slice(0, 3)).slice(0, 200));
  if (rpMsg) {
    const open = await b.post('/api/online/cards', { action: 'open', cardId: rpMsg.payload.cardId });
    t('B 领取红包', open.status === 200, JSON.stringify(open.data).slice(0, 160));
    const w = await b.get('/api/online/wallet');
    const bills = w.data?.wallet?.bills ?? w.data?.bills ?? [];
    const got = bills.find((x) => x.kind === 'redpacket' && x.amount === 2.5);
    t('B 账单有红包收入条目', Boolean(got), JSON.stringify(bills).slice(0, 240));
    t('B 红包收入带发放人名（平台昵称优先，非空）', Boolean(got?.peerName), JSON.stringify(got ?? {}));
  }
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
await db.$disconnect();
process.exit(fail > 0 ? 1 : 0);
