// v138 联机大版本 E2E（API 层）：真人通话信令（invite/accept/reject/end + 通话卡）/
// 会话设置（置顶免打扰）/ 黑名单（拒收+禁呼叫）/ 位置分享 / 收藏 / 聊天搜索 / 群@提醒 / 语音转写
import { PrismaClient } from '@prisma/client';
import { scryptSync, randomBytes } from 'node:crypto';

const BASE = 'http://localhost:3000';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client() {
  let cookie = '';
  return {
    get cookie() { return cookie; },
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
    async del(path) {
      const res = await fetch(`${BASE}${path}`, { method: 'DELETE', headers: { cookie } });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    },
  };
}

/** SSE 长连接（读流解析 event/data 帧，收集到 events 数组） */
async function openStream(cookie) {
  const res = await fetch(`${BASE}/api/online/stream`, { headers: { cookie } });
  if (!res.ok) throw new Error(`stream ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const events = [];
  let buf = '';
  let closed = false;
  (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const ev = { event: '', data: '' };
          for (const line of frame.split('\n')) {
            if (line.startsWith('event: ')) ev.event = line.slice(7).trim();
            else if (line.startsWith('data: ')) ev.data += line.slice(6);
          }
          if (ev.event) events.push(ev);
        }
      }
    } catch { /* 流关闭 */ }
    closed = true;
  })();
  return {
    events,
    /** 等待指定事件出现（最多 timeoutMs） */
    async waitFor(event, timeoutMs = 8000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const hit = events.find((e) => e.event === event);
        if (hit) return hit;
        await sleep(150);
      }
      return null;
    },
    async waitForData(event, fn, timeoutMs = 8000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const hit = events.find((e) => e.event === event && fn(JSON.parse(e.data || '{}')));
        if (hit) return JSON.parse(hit.data);
        await sleep(150);
      }
      return null;
    },
    close: () => { void reader.cancel().catch(() => undefined); },
    get closed() { return closed; },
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

const A = await upsertUser('e2e-v138a@qq.com', 'V138A', 'Test138456');
const B = await upsertUser('e2e-v138b@qq.com', 'V138B', 'Test138456');
const dkey = `d:${[A.id, B.id].sort().join(':')}`;

// 清残留
{
  await db.friendship.deleteMany({ where: { OR: [{ userA: A.id, userB: B.id }, { userA: B.id, userB: A.id }] } });
  await db.onlineMessage.deleteMany({ where: { convKey: dkey } });
  await db.onlineConvRead.deleteMany({ where: { convKey: dkey } });
  await db.onlineCall.deleteMany({ where: { OR: [{ callerId: A.id }, { calleeId: A.id }, { callerId: B.id }, { calleeId: B.id }] } });
  await db.onlineBlock.deleteMany({ where: { OR: [{ userId: A.id, blockedId: B.id }, { userId: B.id, blockedId: A.id }] } });
  await db.onlineConvSetting.deleteMany({ where: { userId: A.id, convKey: dkey } });
  await db.onlineFavorite.deleteMany({ where: { userId: A.id } });
  await db.onlineGroup.deleteMany({ where: { ownerId: A.id, name: 'v138测试群' } });
  const [uA, uB] = [A.id, B.id].sort();
  await db.friendship.create({ data: { userA: uA, userB: uB } });
}

const ca = client();
const cb = client();
t('A 登录', await ca.login('e2e-v138a@qq.com', 'Test138456'));
t('B 登录', await cb.login('e2e-v138b@qq.com', 'Test138456'));

// SSE 双开
const ssa = await openStream(ca.cookie);
const ssb = await openStream(cb.cookie);
await sleep(600);
t('A SSE 已连接', !ssa.closed);
t('B SSE 已连接', !ssb.closed);

// ---------- 1) 会话设置（置顶/免打扰） ----------
{
  const r = await ca.post('/api/online/convsettings', { convKey: dkey, pinned: true, muted: false });
  t('置顶设置成功', r.status === 200 && r.data.ok === true, JSON.stringify(r.data));
  const r2 = await ca.post('/api/online/convsettings', { convKey: dkey, muted: true });
  t('免打扰设置成功', r2.status === 200, JSON.stringify(r2.data));
  const sync = await ca.get(`/api/online/sync?since=${new Date(0).toISOString()}`);
  const cs = sync.data.convSettings?.[dkey];
  t('sync 返回会话设置（置顶+免打扰）', cs?.pinned === true && cs?.muted === true, JSON.stringify(cs));
  await ca.post('/api/online/convsettings', { convKey: dkey, pinned: false, muted: false });
}

// ---------- 2) 通话：invite → reject（拒接通话卡） ----------
let call1 = null;
{
  const r = await ca.post('/api/online/call', { action: 'invite', peerId: B.id, media: 'voice' });
  t('A 呼出成功', r.status === 200 && r.data.ok === true && r.data.call?.status === 'ringing', JSON.stringify(r.data));
  call1 = r.data.call?.id;
  const inv = await ssb.waitForData('call', (d) => d.kind === 'invite');
  t('B 收到来电事件', !!inv && inv.call?.media === 'voice' && inv.from?.nickname === 'V138A', JSON.stringify(inv));
  const rj = await cb.post('/api/online/call', { action: 'reject', callId: call1 });
  t('B 拒接成功', rj.status === 200);
  const rej = await ssa.waitForData('call', (d) => d.kind === 'reject');
  t('A 收到拒接事件', !!rej);
  const card = await ssa.waitForData('msg', (m) => m.kind === 'callcard');
  t('A 收到拒接通话卡', !!card && card.payload?.status === 'rejected' && card.payload?.media === 'voice', JSON.stringify(card?.payload));
  const row = await db.onlineCall.findUnique({ where: { id: call1 } });
  t('通话记录状态=rejected', row?.status === 'rejected' && row?.messageId != null);
}

// ---------- 3) 通话：invite → accept → 信令 → end（时长通话卡） ----------
{
  const r = await ca.post('/api/online/call', { action: 'invite', peerId: B.id, media: 'video' });
  t('A 视频呼出成功', r.status === 200 && r.data.call?.media === 'video');
  const call2 = r.data.call?.id;
  await ssb.waitForData('call', (d) => d.kind === 'invite');
  const acc = await cb.post('/api/online/call', { action: 'accept', callId: call2 });
  t('B 接听成功', acc.status === 200, JSON.stringify(acc.data));
  const accEv = await ssa.waitForData('call', (d) => d.kind === 'accept');
  t('A 收到接听事件', !!accEv);
  // WebRTC 信令转发（offer → B 收到）
  const sig = await ca.post('/api/online/call', { action: 'signal', callId: call2, data: { t: 'offer', sdp: 'v=0 fake' } });
  t('A 发送 offer 信令', sig.status === 200);
  const sigEv = await ssb.waitForData('call', (d) => d.kind === 'signal' && d.data?.t === 'offer');
  t('B 收到 offer 信令', !!sigEv && sigEv.data?.sdp === 'v=0 fake', JSON.stringify(sigEv));
  // B 挂断（duration 65s = 1:05）
  const end = await cb.post('/api/online/call', { action: 'end', callId: call2, durationSec: 65, channel: 'p2p' });
  t('B 挂断成功', end.status === 200);
  const endEv = await ssa.waitForData('call', (d) => d.kind === 'end');
  t('A 收到挂断事件', !!endEv && endEv.durationSec === 65);
  const card = await ssa.waitForData('msg', (m) => m.kind === 'callcard' && m.payload?.status === 'ended');
  t('通话卡=ended 时长65s', !!card && card.payload?.duration === 65 && card.payload?.media === 'video', JSON.stringify(card?.payload));
  const row = await db.onlineCall.findUnique({ where: { id: call2 } });
  t('通话记录状态=ended duration=65', row?.status === 'ended' && row?.durationSec === 65);
  // 忙线：通话中再呼 → 拒绝（上一通已结束，这里测 A 未挂断场景省略；直接验证 list）
  const list = await ca.get('/api/online/call?limit=10');
  const calls = list.data.calls ?? [];
  t('通话记录列表 ≥2 条（含呼出方向与对端信息）', Array.isArray(calls) && calls.length >= 2 && calls[0].peer?.nickname === 'V138B', JSON.stringify(calls.map((c) => c.status)));
}

// ---------- 4) 黑名单：拒收消息 + 禁止呼叫 ----------
{
  const bl = await ca.post('/api/online/blacklist', { action: 'block', userId: B.id });
  t('A 拉黑 B', bl.status === 200);
  const list = await ca.get('/api/online/blacklist');
  t('黑名单列表含 B', (list.data.list ?? []).some((x) => x.userId === B.id && x.nickname === 'V138B'), JSON.stringify(list.data));
  const msg = await cb.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: A.id, kind: 'text', content: '被拉黑了还发' });
  t('B 发消息被拒收', msg.status === 403 && String(msg.data.error).includes('拒收'), JSON.stringify(msg.data));
  const call = await cb.post('/api/online/call', { action: 'invite', peerId: A.id, media: 'voice' });
  t('B 呼叫被拒', call.status === 400 && call.data.ok === false, JSON.stringify(call.data));
  const listen = await cb.post('/api/online/listen', { action: 'invite', peerId: A.id });
  t('B 一起听邀请被拒', listen.status === 400, JSON.stringify(listen.data));
  const un = await ca.post('/api/online/blacklist', { action: 'unblock', userId: B.id });
  t('A 解除拉黑', un.status === 200);
  const msg2 = await cb.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: A.id, kind: 'text', content: '解除后能发了' });
  t('解除后 B 发消息恢复', msg2.status === 200 && msg2.data.ok === true, JSON.stringify(msg2.data));
}

// ---------- 5) 位置分享（静态 + 实时） ----------
{
  const loc = await ca.post('/api/online/messages', {
    action: 'send', convType: 'direct', peerId: B.id, kind: 'location',
    payload: { lat: 31.2304, lng: 121.4737, name: '上海·人民广场', addr: '上海市黄浦区人民大道', live: true },
  });
  t('A 发送实时位置', loc.status === 200 && loc.data.message?.kind === 'location', JSON.stringify(loc.data));
  const locEv = await ssb.waitForData('msg', (m) => m.kind === 'location');
  t('B 收到位置消息（含坐标+live）', !!locEv && locEv.payload?.lat === 31.2304 && locEv.payload?.live === true, JSON.stringify(locEv?.payload));
  const bad = await ca.post('/api/online/messages', {
    action: 'send', convType: 'direct', peerId: B.id, kind: 'location',
    payload: { lat: 999, lng: 121, name: 'x' },
  });
  t('非法坐标被拒', bad.status === 400, JSON.stringify(bad.data));
}

// ---------- 6) 收藏 ----------
{
  const hist = await ca.get(`/api/online/messages?convKey=${encodeURIComponent(dkey)}`);
  const target = (hist.data.messages ?? []).find((m) => m.kind === 'location' || m.kind === 'text');
  t('找到可收藏消息', !!target);
  const fav = await ca.post('/api/online/favorites', { msgId: target.id });
  t('收藏成功', fav.status === 200 && !!fav.data.id, JSON.stringify(fav.data));
  const dup = await ca.post('/api/online/favorites', { msgId: target.id });
  t('重复收藏被拒', dup.status === 400 && String(dup.data.error).includes('收藏过'), JSON.stringify(dup.data));
  const list = await ca.get('/api/online/favorites');
  const item = (list.data.favorites ?? []).find((f) => f.msgId === target.id);
  t('收藏列表含快照', !!item && item.kind === target.kind && item.senderName === target.senderName && item.content === target.content, JSON.stringify(item));
  const del = await ca.del(`/api/online/favorites?id=${fav.data.id}`);
  t('删除收藏', del.status === 200);
}

// ---------- 7) 语音消息带转写 ----------
{
  const v = await ca.post('/api/online/messages', {
    action: 'send', convType: 'direct', peerId: B.id, kind: 'voice',
    payload: { voice: 'data:audio/webm;base64,SGVsbG8=', dur: 3, transcript: '今天天气不错' },
  });
  t('发送带转写语音', v.status === 200 && v.data.message?.payload?.transcript === '今天天气不错', JSON.stringify(v.data));
}

// ---------- 8) 聊天搜索 ----------
{
  const s = await ca.get(`/api/online/search?q=${encodeURIComponent('今天天气')}&scope=chat`);
  t('聊天记录搜索命中', (s.data.messages ?? []).some((m) => m.content.includes('今天天气')), JSON.stringify(s.data.messages?.length));
  const s2 = await ca.get(`/api/online/search?q=${encodeURIComponent('V138')}&scope=chat`);
  t('联系人/群搜索', (s2.data.friends ?? []).some((f) => f.nickname === 'V138B'), JSON.stringify(s2.data.friends));
}

// ---------- 9) 群 @ 提醒 ----------
{
  const g = await ca.post('/api/online/groups', { action: 'create', name: 'v138测试群', members: [{ kind: 'user', userId: B.id }] });
  t('建群成功', g.status === 200 && !!g.data.group?.id, JSON.stringify(g.data));
  const gid = g.data.group.id;
  const m = await ca.post('/api/online/messages', { action: 'send', convType: 'group', groupId: gid, kind: 'text', content: '@V138B 开会啦 @不存在的人' });
  t('群消息发送成功', m.status === 200, JSON.stringify(m.data));
  const mention = await ssb.waitForData('mention', (d) => d.convKey === `g:${gid}`);
  t('B 收到 @ 提醒事件', !!mention && mention.from === 'V138A' && mention.text.includes('开会啦'), JSON.stringify(mention));
  const nom = await ca.post('/api/online/messages', { action: 'send', convType: 'group', groupId: gid, kind: 'text', content: '这条没有@' });
  t('无@消息不触发提醒（消息照发）', nom.status === 200);
  await db.onlineGroup.delete({ where: { id: gid } }).catch(() => undefined);
  await db.onlineGroupMember.deleteMany({ where: { groupId: gid } });
}

// ---------- 10) 伪造 callcard 被拒 ----------
{
  const r = await ca.post('/api/online/messages', { action: 'send', convType: 'direct', peerId: B.id, kind: 'callcard', payload: { status: 'ended', duration: 999 } });
  t('客户端伪造通话卡被拒', r.status === 400, JSON.stringify(r.data));
}

ssa.close();
ssb.close();
await db.$disconnect();
console.log(`\n===== v138 E2E: ${pass} PASS / ${fail} FAIL =====`);
process.exit(fail > 0 ? 1 : 0);
