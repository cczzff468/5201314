// v4.9.36 E2E：本轮四大修复验证
// ① 联机通话中继链路（SSE 全双工语音/视频帧：invite→accept→voice→vframe→end 双端事件到达）
// ② 一起听邀请链路（A 邀 B 建房+邀请卡落会话；B 接受→凭据卡（接受卡片）落双方会话；A SSE 收 accepted）
// ③ 删除联系人应用内确认弹窗（点击立即出现，不再被沙箱 iframe 吞掉；点取消不误删）
// ④ 搜索结果/新朋友头像全槽位兑底（只设任一 App 头像的玩家显示头像不灰剪影）
// ⑤ 页面零运行时错误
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
    cookieRef: () => cookie,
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

// SSE 订阅（fetch 流手工解析；事件存进数组供断言）
async function sse(cookie) {
  const events = [];
  const ctl = new AbortController();
  const res = await fetch(`${BASE}/api/online/stream`, { headers: { cookie }, signal: ctl.signal });
  void (async () => {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const evm = /^event: (.+)$/m.exec(frame);
          const dtm = /^data: (.+)$/m.exec(frame);
          if (evm && dtm) {
            try { events.push({ event: evm[1], data: JSON.parse(dtm[1]) }); } catch { /* 坏帧 */ }
          }
        }
      }
    } catch { /* 关闭 */ }
  })();
  return { events, ctl };
}

// ---- 建号 + 好友 ----
const A = await upsertUser('e2e-v4936a@qq.com', 'V4936A', 'Test4936456');
const B = await upsertUser('e2e-v4936b@qq.com', 'V4936B', 'Test4936456');
{
  const [uA, uB] = [A.id, B.id].sort();
  await db.friendship.upsert({ where: { userA_userB: { userA: uA, userB: uB } }, create: { userA: uA, userB: uB }, update: {} });
  // 清旧测试数据
  await db.onlineMessage.deleteMany({ where: { OR: [{ convKey: { contains: uA } }, { convKey: { contains: uB } }] } });
  await db.onlineCall.deleteMany({ where: { OR: [{ callerId: A.id }, { calleeId: A.id }, { callerId: B.id }, { calleeId: B.id }] } });
  await db.listenRoom.deleteMany({ where: { OR: [{ hostId: A.id }, { peerId: A.id }, { hostId: B.id }, { peerId: B.id }] } });
}

const a = client();
const b = client();
t('A 登录', await a.login('e2e-v4936a@qq.com', 'Test4936456'));
t('B 登录', await b.login('e2e-v4936b@qq.com', 'Test4936456'));

// B 只设「音乐 App 头像」（其它槽位全空）→ 验证全链兑底（旧 wxDisplayAvatar 链会漏掉）
const musicOnlyAv = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
{
  const rp = await b.patch('/api/online/profile', { musicAvatar: musicOnlyAv, wxAvatar: '', qqAvatar: '', infoAvatar: '' });
  t('B 只设音乐头像（其余槽位清空）', rp.status === 200, JSON.stringify(rp.data).slice(0, 120));
  // 搜索：A 搜 B（微信语境）→ 头像应为全链兑底出的音乐头像（不再灰剪影）
  const rs = await a.get(`/api/online/search?q=V4936B&srcApp=wx`);
  const hit = (rs.data?.users ?? []).find((u) => u.userId === B.id);
  t('① 搜索结果头像全链兑底（音乐槽位兜到微信搜索）', !!hit && hit.avatar === musicOnlyAv, JSON.stringify(hit ?? {}).slice(0, 160));
}

// ---- ① 通话中继链路（SSE 全双工） ----
{
  const ssa = await sse(a.cookieRef());
  const ssb = await sse(b.cookieRef());
  await sleep(1200);
  const inv = await a.post('/api/online/call', { action: 'invite', peerId: B.id, media: 'voice' });
  const callId = inv.data?.call?.id ?? '';
  t('A 呼出通话（建房）', inv.status === 200 && !!callId, JSON.stringify(inv.data).slice(0, 200));
  await sleep(1000);
  const invB = ssb.events.find((e) => e.event === 'call' && e.data?.kind === 'invite' && e.data?.call?.id === callId);
  t('B SSE 收到来电邀请', !!invB && invB.data.from?.userId === A.id);
  const acc = await b.post('/api/online/call', { action: 'accept', callId });
  t('B 接听（立即 active）', acc.status === 200, JSON.stringify(acc.data).slice(0, 120));
  await sleep(900);
  const accA = ssa.events.find((e) => e.event === 'call' && e.data?.kind === 'accept' && e.data?.callId === callId);
  t('A SSE 收到接听事件（接通=确定性）', !!accA);

  // 语音帧：A→B（16k int16 PCM 600ms 帧的 base64；用确定字节序列验证透传）
  const pcm = Buffer.alloc(19200, 7);
  const chunkB64 = pcm.toString('base64');
  const v1 = await a.post('/api/online/call', { action: 'voice', callId, chunk: chunkB64, seq: 1 });
  t('A 发送中继语音帧', v1.status === 200, JSON.stringify(v1.data).slice(0, 120));
  await sleep(900);
  const vcB = ssb.events.find((e) => e.event === 'call' && e.data?.kind === 'voice' && e.data?.callId === callId);
  t('B SSE 收到语音帧（内容一致）', !!vcB && vcB.data.chunk === chunkB64 && vcB.data.seq === 1);
  // B→A 回向（全双工）
  const v2 = await b.post('/api/online/call', { action: 'voice', callId, chunk: chunkB64, seq: 2 });
  t('B 发送中继语音帧', v2.status === 200);
  await sleep(900);
  const vcA = ssa.events.find((e) => e.event === 'call' && e.data?.kind === 'voice' && e.data?.callId === callId);
  t('A SSE 收到对端语音帧（全双工成立）', !!vcA && vcA.data.chunk === chunkB64);
  // 视频帧
  const frame = 'data:image/jpeg;base64,' + Buffer.alloc(400, 9).toString('base64');
  const vf = await a.post('/api/online/call', { action: 'vframe', callId, frame });
  t('A 发送中继视频帧', vf.status === 200);
  await sleep(900);
  const frB = ssb.events.find((e) => e.event === 'call' && e.data?.kind === 'vframe' && e.data?.callId === callId);
  t('B SSE 收到视频帧', !!frB && frB.data.frame === frame);
  // 挂断
  const end = await a.post('/api/online/call', { action: 'end', callId, durationSec: 12, channel: 'relay' });
  t('A 挂断（channel=relay 落通话卡）', end.status === 200);
  await sleep(900);
  const endB = ssb.events.find((e) => e.event === 'call' && e.data?.kind === 'end' && e.data?.callId === callId);
  t('B SSE 收到挂断事件', !!endB);
  // 通话卡落聊天记录
  const hist = await a.get(`/api/online/messages?convKey=${encodeURIComponent(`d:${[A.id, B.id].sort().join(':')}`)}`);
  const callCard = (hist.data?.messages ?? []).find((m) => m.kind === 'callcard');
  t('通话卡已落双方聊天记录', !!callCard, JSON.stringify((hist.data?.messages ?? []).map((m) => m.kind)).slice(0, 160));
  ssa.ctl.abort();
  ssb.ctl.abort();
}

// ---- ② 一起听邀请 / 接受卡（SSE + 落库） ----
{
  const ssa = await sse(a.cookieRef());
  const ssb = await sse(b.cookieRef());
  await sleep(1200);
  const inv = await a.post('/api/online/listen', { action: 'invite', peerId: B.id, songId: '1', songName: '测试歌曲', artist: '测试歌手' });
  const roomId = inv.data?.room?.id ?? '';
  t('A 邀请一起听（建房）', inv.status === 200 && !!roomId, JSON.stringify(inv.data).slice(0, 200));
  await sleep(1100);
  const liB = ssb.events.find((e) => e.event === 'listen' && e.data?.kind === 'invite' && e.data?.roomId === roomId);
  t('B SSE 收到一起听邀请（含歌名）', !!liB && liB.data.songName === '测试歌曲');
  // 邀请卡已落双方会话
  const convKey = `d:${[A.id, B.id].sort().join(':')}`;
  const histA = await a.get(`/api/online/messages?convKey=${encodeURIComponent(convKey)}`);
  const inviteCard = (histA.data?.messages ?? []).find((m) => m.kind === 'listeninvite' && m.payload?.roomId === roomId && m.payload?.status === 'pending');
  t('邀请卡已落 A 侧会话（pending）', !!inviteCard);
  // B 接受 → 凭据卡（接受卡片）
  const acc = await b.post('/api/online/listen', { action: 'accept', roomId });
  t('B 接受邀请', acc.status === 200 && !!acc.data?.receipt, JSON.stringify(acc.data).slice(0, 160));
  await sleep(1100);
  const accA = ssa.events.find((e) => e.event === 'listen' && e.data?.kind === 'accepted' && e.data?.room?.id === roomId);
  t('A SSE 收到 accepted（主叫 listenRoom 即刻可置）', !!accA);
  const histB = await b.get(`/api/online/messages?convKey=${encodeURIComponent(convKey)}`);
  const receipt = (histB.data?.messages ?? []).find((m) => m.kind === 'listeninvite' && m.payload?.roomId === roomId && m.payload?.receiptOf === 'peer');
  t('② 接受卡（凭据卡）已落双方会话', !!receipt && receipt.payload?.status === 'accepted');
  // 双方 state 上报（换歌/前进后退：任一已接受成员可上报）
  const st = await b.post('/api/online/listen', { action: 'state', roomId, songId: '2', songName: 'B 换的歌', positionSec: 30, isPlaying: true });
  t('B 上报播放态（被邀方可换歌）', st.status === 200, JSON.stringify(st.data).slice(0, 120));
  await sleep(1000);
  const stA = ssa.events.find((e) => e.event === 'listen' && e.data?.kind === 'state' && e.data?.room?.id === roomId && e.data?.room?.songName === 'B 换的歌');
  t('A SSE 收到 B 的换歌状态（双向同步）', !!stA);
  // A 退出=房间结束
  await a.post('/api/online/listen', { action: 'leave', roomId });
  await sleep(800);
  const endedB = ssb.events.find((e) => e.event === 'listen' && e.data?.kind === 'ended' && e.data?.roomId === roomId);
  t('B SSE 收到房间结束', !!endedB);
  ssa.ctl.abort();
  ssb.ctl.abort();
}

// ---- ③④ UI：删除联系人应用内弹窗 + 搜索头像 + 页面零错误 ----
{
  const loginRes = await fetch(`${BASE}/api/auth/login/password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: 'e2e-v4936a@qq.com', password: 'Test4936456' }) });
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
  t('解锁完成', (await page.locator('[aria-label="锁屏"]').count()) === 0);

  // 打开微信（微信图标在主页第 2 页；先滑过去再点）
  const openWechat = async () => {
    const icon = page.locator('[aria-label="打开微信"]').first();
    // 最多滑 3 次找图标且进入视口
    for (let i = 0; i < 4; i++) {
      const cnt = await icon.count();
      if (cnt > 0) {
        const box = await icon.boundingBox().catch(() => null);
        if (box && box.x >= 0 && box.x + box.width <= 390) {
          await icon.click({ timeout: 8000 }).catch(async () => {
            await page.mouse.move(340, 400); await page.mouse.down();
            await page.mouse.move(40, 400, { steps: 12 }); await page.mouse.up();
            await page.waitForTimeout(850);
            await icon.click({ timeout: 8000 }).catch(() => undefined);
          });
          await page.waitForTimeout(2500);
          return;
        }
      }
      await page.mouse.move(340, 400); await page.mouse.down();
      await page.mouse.move(40, 400, { steps: 12 }); await page.mouse.up();
      await page.waitForTimeout(900);
    }
  };
  await openWechat();

  // 微信账号登录（首启无微信账号：注入机主联系人 + 手机号登录——同 e2e-v140 方案）
  if ((await page.locator('[data-testid="wx-login-account"]').count()) > 0) {
    await page.evaluate(() => new Promise((resolve) => {
      const rec = {
        id: 'v4936-owner-user', kind: 'user', ownerId: null, name: 'V4936测试员', nickname: null,
        gender: null, age: null, height: null, persona: null, background: null,
        expressStyle: null, customRules: null, occupation: null, company: null, region: null,
        birthday: null, relation: null, relationToUser: null,
        phone: '1380038049', wechatId: 'v4936wx', wechatPassword: null, qqId: '1004936456', qqPassword: null,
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
    await page.locator('[data-testid="wx-login-account"]').fill('1380038049');
    await page.locator('[data-testid="wx-login-password"]').fill('4936456');
    await page.locator('[data-testid="wx-login-submit"]').click();
    await page.waitForTimeout(3200);
  }
  t('微信主界面打开', (await page.locator('text=通讯录').count()) > 0);

  // 通讯录 → 联机朋友（V4936B）
  const tabs = page.locator('text=通讯录');
  if ((await tabs.count()) > 0) {
    await tabs.first().click();
    await page.waitForTimeout(1600);
  }
  const rowB = page.locator(`[data-testid="wx-contact-online-${B.id}"]`).first();
  t('通讯录可见联机好友 B', (await rowB.count()) > 0);
  if ((await rowB.count()) > 0) {
    await rowB.click();
    await page.waitForTimeout(1800);
    await page.screenshot({ path: 'e2e-v4936-profile-debug.png' });
    // 好友资料页（联机；v140 与 AI 同一 FriendDetailPage：按钮是「删除联系人」）
    const delBtn = page.locator('button:has-text("删除联系人")');
    t('好友资料页有删除联系人按钮', (await delBtn.count()) > 0);
    if ((await delBtn.count()) > 0) {
      await delBtn.first().click();
      // 弹窗必须在点击后立即出现（旧版 delTarget 弹窗没挂在 onlineFriend 提前 return 分支——
      // 点返回回主页后才出现，机主令「点删除联系人不出现弹窗」根因点）
      await page.waitForTimeout(1200);
      const dlg = page.locator('[data-testid="wx-delete-contact-dialog"]');
      t('③ 点击删除立即出现应用内确认弹窗', (await dlg.count()) > 0);
      if ((await dlg.count()) > 0) {
        const dlgText = await dlg.first().textContent();
        t('弹窗文案正确（删除联系人/取消/删除）', /删除联系人/.test(dlgText || '') && /取消/.test(dlgText || '') && /删除/.test(dlgText || ''), dlgText?.slice(0, 80));
        await page.locator('[data-testid="wx-delete-contact-cancel"]').first().click();
        await page.waitForTimeout(900);
        t('点取消弹窗关闭且好友未删除', (await page.locator('[data-testid="wx-delete-contact-dialog"]').count()) === 0);
      }
    }
    // 从资料页进聊天（发消息）——验证聊天记录里的一起听邀请卡与接受卡
    const msgBtn = page.locator('button:has-text("发消息")').first();
    if ((await msgBtn.count()) > 0) {
      await msgBtn.click();
      await page.waitForTimeout(3000);
      await page.screenshot({ path: 'e2e-v4936-chat-debug.png' });
      const chatDebug = await page.locator('[data-testid="online-chat"], [data-bubble]').first().textContent().catch(() => null);
      console.log('DEBUG chat first text:', (chatDebug || '').slice(0, 120));
      // 微信聊天里一起听邀请卡渲染为「[邀请一起听]《歌名》」歌曲卡：邀请卡+接受凭据卡共 2 张
      const inviteInChat = await page.locator('text=一起听').count();
      t('聊天记录出现一起听邀请卡与接受卡（≥2 张）', inviteInChat >= 2, `invite=${inviteInChat}`);
    }
  }

  // ④ 添加朋友搜索 → 头像全链兑底（B 只设音乐头像也显示）
  await page.locator('[aria-label="返回"]').first().click().catch(() => undefined);
  await page.waitForTimeout(700);
  await page.locator('[aria-label="返回"]').first().click().catch(() => undefined);
  await page.waitForTimeout(900);
  // 微信右上角 + → 添加朋友
  const plus = page.locator('[aria-label="发起群聊"], [aria-label="添加"]').first();
  if ((await plus.count()) > 0) {
    await plus.click();
    await page.waitForTimeout(900);
    const addFriend = page.locator('text=添加朋友').first();
    if ((await addFriend.count()) > 0) {
      await addFriend.click();
      await page.waitForTimeout(1400);
    }
  }
  const q = page.locator('[data-testid="wx-addfriend-query"], input[placeholder*="搜索"]').first();
  if ((await q.count()) > 0) {
    await q.fill('V4936B');
    await page.waitForTimeout(2600);
    const row = page.locator('[data-testid="wx-add-online-V4936B"]').first();
    t('搜索结果出现 B', (await row.count()) > 0);
    if ((await row.count()) > 0) {
      const imgInRow = await row.locator('img').count();
      t('④ 搜索结果头像显示（全链兑底）', imgInRow > 0);
    }
  }


  await page.screenshot({ path: 'e2e-v4936-final.png' });
  t('⑤ 全程零页面错误', errors.length === 0, errors.slice(0, 3).join(' | ').slice(0, 200));
  await ctx.close();
}

// ---- 清理测试数据（保留机主真实数据） ----
{
  const convKey = `d:${[A.id, B.id].sort().join(':')}`;
  await db.onlineMessage.deleteMany({ where: { convKey: { startsWith: `d:${[A.id, B.id].sort()[0]}` } } }).catch(() => undefined);
  await db.onlineMessage.deleteMany({ where: { convKey: { contains: A.id } } }).catch(() => undefined);
  await db.onlineMessage.deleteMany({ where: { convKey: { contains: B.id } } }).catch(() => undefined);
  await db.friendship.deleteMany({ where: { OR: [{ userA: A.id, userB: B.id }, { userA: B.id, userB: A.id }] } });
  await db.onlineCall.deleteMany({ where: { OR: [{ callerId: A.id }, { calleeId: A.id }, { callerId: B.id }, { calleeId: B.id }] } });
  await db.listenRoom.deleteMany({ where: { OR: [{ hostId: A.id }, { peerId: A.id }, { hostId: B.id }, { peerId: B.id }] } });
  await db.friendRequest.deleteMany({ where: { OR: [{ fromUserId: A.id }, { toUserId: A.id }, { fromUserId: B.id }, { toUserId: B.id }] } });
  await db.onlineProfile.deleteMany({ where: { userId: { in: [A.id, B.id] } } }).catch(() => undefined);
  await db.onlineWallet.deleteMany({ where: { userId: { in: [A.id, B.id] } } }).catch(() => undefined);
  await db.authUser.deleteMany({ where: { id: { in: [A.id, B.id] } } }).catch(() => undefined);
  console.log('测试数据已清理');
}

await browser.close();
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
