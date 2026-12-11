// v134-b1 联机增强 E2E（API 层）：输入中 / 已读回执 / 亲密度计数
// 两个真实用户 A/B 直接建好友 → 发消息 → 验证亲密度计数、已读位、sync 返回的 peerReadAt
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';
import { scryptSync, randomBytes } from 'node:crypto';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
const browser = await chromium.launch();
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

const A = await upsertUser('e2e-v134a@qq.com', 'V134A', 'Test134456');
const B = await upsertUser('e2e-v134b@qq.com', 'V134B', 'Test134456');

// 清残留：删旧好友行/旧消息，保证计数从零可断言
{
  await db.friendship.deleteMany({ where: { OR: [{ userA: A.id, userB: B.id }, { userA: B.id, userB: A.id }] } });
  const key = `d:${[A.id, B.id].sort().join(':')}`;
  await db.onlineMessage.deleteMany({ where: { convKey: key } });
  await db.onlineConvRead.deleteMany({ where: { convKey: key } });
  // 建好友关系（走 API 的 respond 太绕，直接落行——好友语义与服务端一致）
  const [uA, uB] = [A.id, B.id].sort();
  await db.friendship.create({ data: { userA: uA, userB: uB } });
}

const ca = client();
const cb = client();
t('A 登录', await ca.login('e2e-v134a@qq.com', 'Test134456'));
t('B 登录', await cb.login('e2e-v134b@qq.com', 'Test134456'));

const convKey = `d:${[A.id, B.id].sort().join(':')}`;

// ---- ① typing：A 上报输入中 → 200 ok（瞬时事件不落库） ----
{
  const r = await ca.post('/api/online/messages', { action: 'typing', convKey });
  t('输入中上报 ok', r.status === 200 && r.data.ok !== false, JSON.stringify(r.data).slice(0, 80));
  const rows = await db.onlineMessage.count({ where: { convKey } });
  t('typing 不落库', rows === 0);
  // 非成员探听 → 403
  const c3 = client();
  await upsertUser('e2e-v134c@qq.com', 'V134C', 'Test134456');
  await c3.login('e2e-v134c@qq.com', 'Test134456');
  const r3 = await c3.post('/api/online/messages', { action: 'typing', convKey });
  t('非会话成员 typing 被拒（403）', r3.status === 403);
}

// ---- ② 发消息 → 亲密度计数 ----
{
  const r = await ca.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: B.id, kind: 'text', content: '你好，亲密度测试' });
  t('A 发消息 ok', r.status === 200 && !!r.data.message?.id);
  const ship = await db.friendship.findFirst({ where: { OR: [{ userA: A.id, userB: B.id }, { userA: B.id, userB: A.id }] } });
  t('亲密度 msgCount=1', ship?.msgCount === 1, `实际=${ship?.msgCount}`);
  t('亲密度 firstMsgAt 已写', !!ship?.firstMsgAt);
  t('亲密度 streakDays=1（跨天首条）', ship?.streakDays === 1, `实际=${ship?.streakDays}`);
  t('亲密度 lastChatDay=今天', ship?.lastChatDay === new Date().toISOString().slice(0, 10), `实际=${ship?.lastChatDay}`);
  // 同日第二条：streak 不变、msgCount=2
  await ca.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: B.id, kind: 'text', content: '第二条' });
  const ship2 = await db.friendship.findFirst({ where: { OR: [{ userA: A.id, userB: B.id }, { userA: B.id, userB: A.id }] } });
  t('同日第二条 msgCount=2 / streak 不变', ship2?.msgCount === 2 && ship2?.streakDays === 1, `msgCount=${ship2?.msgCount} streak=${ship2?.streakDays}`);
}

// ---- ③ B 读 → 已读位 + A 的 sync 收到 peerReadAt ----
{
  const r = await cb.post('/api/online/messages', { action: 'read', convKey });
  t('B 上报已读 ok', r.status === 200);
  const readRow = await db.onlineConvRead.findUnique({ where: { userId_convKey: { userId: B.id, convKey } } });
  t('已读位已落库', !!readRow && Date.now() - readRow.lastReadAt.getTime() < 10_000);
  // B 自己的已读位不该推给 B 自己；A 的 sync 里应有 peerReadAt
  const sync = await ca.get('/api/online/sync?since=1970-01-01T00:00:00.000Z');
  const peerAt = sync.data.peerReadAt?.[convKey];
  t('A 的 sync 带 peerReadAt（对端已读）', typeof peerAt === 'number' && peerAt > 0, JSON.stringify(sync.data.peerReadAt ?? {}).slice(0, 80));
  // 已读判定：peerReadAt ≥ A 末条消息时间 → 已读
  const msgs = await db.onlineMessage.findMany({ where: { convKey } });
  const lastMine = msgs.filter((m) => m.senderId === A.id).sort((a, b) => b.createdAt - a.createdAt)[0];
  t('已读判定成立（peerReadAt ≥ 末条时间）', peerAt >= lastMine.createdAt.getTime());
  // sync friends 带亲密度字段
  const f = (sync.data.friends ?? []).find((x) => x.userId === B.id);
  t('sync 好友带 msgCount=2 / streakDays=1', f?.msgCount === 2 && f?.streakDays === 1, JSON.stringify(f ?? {}).slice(0, 100));
}

// ---- ④ B 回消息 → B 侧亲密度也累计；A 未读+1 ----
{
  await cb.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: A.id, kind: 'text', content: '收到！' });
  const ship = await db.friendship.findFirst({ where: { OR: [{ userA: A.id, userB: B.id }, { userA: B.id, userB: A.id }] } });
  t('B 回消息后 msgCount=3（双方累计）', ship?.msgCount === 3, `实际=${ship?.msgCount}`);
  // A 再读 → A 已读位
  const r = await ca.post('/api/online/messages', { action: 'read', convKey });
  t('A 上报已读 ok', r.status === 200);
  const readA = await db.onlineConvRead.findUnique({ where: { userId_convKey: { userId: A.id, convKey } } });
  t('A 已读位已落库', !!readA);
}

console.log(`\n== v134-b1 联机增强：${pass} 通过 / ${fail} 失败 ==`);
await browser.close();
await db.$disconnect();
process.exit(fail > 0 ? 1 : 0);
