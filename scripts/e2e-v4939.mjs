// v4.9.39 E2E：本轮修复的服务端验证
// ① 联机好友昵称跟平台：A 设置 wxNickname/qqNickname → B 侧 search/friends 请求带槽位字段；
//    B 的「新的朋友」显示名服务端字段齐备（displayAvatar + wxNickname/qqNickname）
// ② 已读位往返：B markRead → B sync myReads 回读 ≥ 已读时刻（服务端 lastReadAt 落库）
// ③ 一起听房间：A 邀 B（A 认领房间）→ A sync listenRoom 带 createdAt（客户端时长累计的锚点）
// ④ followup 条数（服务端 prompt 不再恒 1——接口返回直接验证不可行，跳过 LLM 依赖项）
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
      const res = await fetch(`${BASE}${path}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body ?? {}) });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    },
  };
}

const A_EMAIL = 'e2e-v4939a@qq.com', B_EMAIL = 'e2e-v4939b@qq.com', PWD = 'Test4939Aa1';
await upsertUser(A_EMAIL, 'v4939a', PWD);
await upsertUser(B_EMAIL, 'v4939b', PWD);
const a = client(), b = client();
t('A 登录', await a.login(A_EMAIL, PWD));
t('B 登录', await b.login(B_EMAIL, PWD));

// ---- ① 昵称槽位 ----
const aId = (await a.get('/api/online/profile')).data.profile?.userId ?? '';
const bId = (await b.get('/api/online/profile')).data.profile?.userId ?? '';
t('档案可读', !!aId && !!bId);
const patched = await a.patch('/api/online/profile', { wxNickname: '小星微信名', qqNickname: '小星QQ名' });
t('A 写入双端昵称槽位', patched.status === 200 && patched.data.profile?.wxNickname === '小星微信名');

// 搜索带槽位：B 搜 A（按 searchCode 或账号）
let search = await b.get(`/api/online/search?q=${encodeURIComponent('v4939a')}&srcApp=wx`);
let hit = (search.data.users ?? []).find((u) => u.userId === aId);
t('搜索返回槽位昵称（wx）', !!hit && hit.wxNickname === '小星微信名', JSON.stringify(hit ?? {}).slice(0, 200));
search = await b.get(`/api/online/search?q=${encodeURIComponent('v4939a')}&srcApp=qq`);
hit = (search.data.users ?? []).find((u) => u.userId === aId);
t('搜索返回槽位昵称（qq）', !!hit && hit.qqNickname === '小星QQ名');

// 好友申请：A → B；B 侧 requests 的 user 带槽位
await a.post('/api/online/friends', { action: 'request', toUserId: bId, message: '你好呀', srcApp: 'wx' });
let bfriends = await b.get('/api/online/friends');
const reqRow = (bfriends.data.requests ?? []).find((r) => r.user?.userId === aId);
t('B 申请行带 wxNickname', !!reqRow && reqRow.user.wxNickname === '小星微信名', JSON.stringify(reqRow ?? {}).slice(0, 220));
t('B 申请行带 displayAvatar', !!reqRow && typeof reqRow.user.displayAvatar === 'string');
// QQ 通道：A → B 的 QQ 申请（先婉拒 wx 申请解锁重复申请路径，再以 srcApp=qq 重发）
const reqId = reqRow?.id;
await b.post('/api/online/friends', { action: 'respond', requestId: reqId, accept: false });
await a.post('/api/online/friends', { action: 'request', toUserId: bId, message: 'QQ渠道', srcApp: 'qq' });
bfriends = await b.get('/api/online/friends');
const reqRowQq = (bfriends.data.requests ?? []).find((r) => r.user?.userId === aId && r.srcApp === 'qq' && (r.status ?? 'pending') === 'pending');
t('QQ 渠道申请行带 qqNickname', !!reqRowQq && reqRowQq.user.qqNickname === '小星QQ名', JSON.stringify(reqRowQq ?? {}).slice(0, 220));

// ---- ② 已读位 ----
// 互加好友：B 同意 QQ 渠道申请（好友关系 srcApp=qq）
const qqReqId = reqRowQq?.id;
if (qqReqId) await b.post('/api/online/friends', { action: 'respond', requestId: qqReqId, accept: true });
const sent = await a.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: bId, kind: 'text', content: '已读位测试消息' });
t('A 发消息成功', sent.status === 200 && !!sent.data.message?.id);
const convKey = sent.data.message?.convKey ?? '';
const readBefore = Date.now();
const readRes = await b.post('/api/online/messages', { action: 'read', convKey });
t('B 上报已读 200', readRes.status === 200);
const bsync = await b.get('/api/online/sync?since=1970-01-01T00:00:00.000Z');
const myRead = (bsync.data.myReads ?? {})[convKey] ?? 0;
t('B sync 带回已读位 ≥ 上报时刻', myRead >= readBefore - 1000, `myReads=${JSON.stringify(bsync.data.myReads ?? {}).slice(0, 160)} readBefore=${readBefore}`);
t('B sync 带回消息', (bsync.data.messages ?? []).some((m) => m.convKey === convKey));

// ---- ③ 一起听房间（时长累计锚点 createdAt） ----
const invite = await a.post('/api/online/listen', { action: 'invite', peerId: bId, songName: '测试歌', songId: '123', artist: '测试歌手' });
t('A 邀请建房成功', invite.status === 200 && !!invite.data.room?.id, JSON.stringify(invite.data).slice(0, 180));
const room = invite.data.room;
t('房间 createdAt 可解析（时长锚点）', !!room?.createdAt && !Number.isNaN(Date.parse(room.createdAt)));
const async1 = await a.get('/api/online/listen');
t('A sync 拿到当前房间', async1.status === 200 && async1.data.room?.id === room?.id);
// B 接受 → 双方房间状态
const acc = await b.post('/api/online/listen', { action: 'accept', roomId: room.id });
t('B 接受成功', acc.status === 200 && acc.data.room?.id === room.id);
// 房间收尾：A 退出（host 退出=房间结束），避免残留
const left = await a.post('/api/online/listen', { action: 'leave', roomId: room.id });
t('A 退出房间', left.status === 200);

// ---- 清理（不留脏数据：好友关系/消息/申请/邀请码痕迹仅保留账号） ----
await a.post('/api/online/friends', { action: 'delete', userId: bId });
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
await db.$disconnect();
process.exit(fail > 0 ? 1 : 0);
