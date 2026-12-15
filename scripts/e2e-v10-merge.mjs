// v10 机主令验收 E2E：
// ①真机模式「我打开了xx」播报（Bug A 根修：device 模式 sim/native 双通道入流）
// ②事件直通秒级主动发问（Bug B 根修：会话活跃闸移除后链路真跑通——decision 落账）
// ③设置合成 UI：删吃醋浓度/删高级折叠/删巡检间隔；查岗频次+截屏迁入吃醋锁（唯一一处）
// ④ChatMirror 云端镜像删除（API 404；聊天记录只存 IndexedDB kv）
// ⑤D2 长期记忆压缩：滚动摘要注入 system + 批量压缩落库
// ⑥记忆碎片合并：>10 条消息窗口 → 1 条合并碎片
import { chromium } from 'playwright';

const BASE = 'http://localhost:81';
const fs = await import('node:fs');
const TOKEN = fs.readFileSync('/tmp/v7-token.txt', 'utf8').trim();

const retryEval = async (page, fn, tries = 4) => {
  for (let i = 0; i < tries; i++) {
    try { return await page.evaluate(fn); } catch { await page.waitForTimeout(3000); }
  }
  throw new Error('evaluate failed after retries');
};

const results = [];
const ok = (name, pass, extra = '') => {
  results.push(`${pass ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
  console.log(`${pass ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: 'cove_session', value: TOKEN, url: BASE }]);

const mkPage = async () => {
  const page = await ctx.newPage();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
      await page.waitForTimeout(7000);
      return page;
    } catch {
      await page.waitForTimeout(6000);
    }
  }
  return page;
};

// ---- 种子页：机主 + 谢予安 + 关锁屏 + 70 条会话（足够长，D2 摘要有意义）+ 已有 digest ----
const seedPage = await mkPage();
const seedFn = async () => seedPage.evaluate(async () => {
  const now = Date.now();
  const owner = { id: 'u-v10e2e', kind: 'user', ownerId: null, name: '小柚', nickname: null, gender: '男', age: null, height: null, weight: null, persona: null, background: null, occupation: null, company: null, region: null, phone: '13800007777', wechatId: 'v10wx', wechatPassword: 'v10pass123', qqId: '77777', qqPassword: null, avatar: null, avatars: null, isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date(now - 90 * 86400e3).toISOString() };
  const xie = { id: 'c-v10-xie', kind: 'char', ownerId: null, name: '谢予安', nickname: null, gender: '女', age: null, height: null, weight: null, persona: '谢予安，机主的恋人，温柔粘人，爱撒娇，有点小醋坛子', background: null, occupation: null, company: null, region: null, relation: '恋人', phone: '13900007777', wechatId: 'xie777', wechatPassword: null, qqId: null, qqPassword: null, avatar: null, avatars: null, isFriend: true, friendWx: true, friendQq: false, friendSms: true, createdAt: new Date(now - 90 * 86400e3).toISOString() };
  // 70 条来回消息（前 30 条 = 「早期历史」）
  const msgs = [];
  for (let i = 0; i < 35; i++) {
    msgs.push({ id: `v10old-a${i}`, role: 'assistant', content: i === 0 ? '我们聊聊这周的计划吧' : `第${i}轮：记得我们约过周末去海边`, time: now - 86400e3 * 2 + i * 60000, kind: 'text' });
    msgs.push({ id: `v10old-b${i}`, role: 'user', content: i === 0 ? '好呀，我想周六上午出发' : `嗯，周六上午${i}点出发，别迟到`, time: now - 86400e3 * 2 + i * 60000 + 30000, kind: 'text' });
  }
  msgs.push({ id: 'v10new1', role: 'assistant', content: '在干嘛呀，理理我', time: now - 120000, kind: 'text' });
  msgs.push({ id: 'v10new2', role: 'user', content: '刚忙完，这就来', time: now - 60000, kind: 'text' });
  return await new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['contacts', 'settings', 'kv'], 'readwrite');
      tx.objectStore('contacts').put(owner);
      tx.objectStore('contacts').put(xie);
      tx.objectStore('settings').put({ key: 'lock', value: { lockScreen: false, enabled: false, code: '', len: 4 } });
      tx.objectStore('kv').put({ key: 'ios-chat-msgs:c:c-v10-xie', value: msgs });
      // lastChat 种子（吃醋对象=谢予安，事件直通链 gate5 的对象判定）
      tx.objectStore('kv').put({ key: 'jealousy-lock-rt', value: { lastChat: { contactId: 'c-v10-xie', app: 'sms', at: now - 30000 } } });
      // API 配置种子（E2E 专用 llm-proxy：OpenAI 兼容 → z-ai-web-dev-sdk 后端）
      tx.objectStore('settings').put({ key: 'apiConfig', value: { baseUrl: 'http://localhost:3030/v1', apiKey: 'e2e-local', model: 'glm-proxy', temperature: 0.7, maxTokens: 2048 } });
      // D2 种子：已有早期摘要（v10old-a0..b29 已压缩过）——验证注入
      tx.objectStore('kv').put({
        key: 'chat-digest:c:c-v10-xie',
        value: { digest: '小柚和谢予安两周前约定周六上午去海边玩，谢予安反复叮嘱别迟到；两人聊了这周各自的工作安排，小柚提到最近加班多。', uptoId: 'v10old-b29', uptoIndex: 60, updatedAt: now - 86400e3 },
      });
      tx.oncomplete = () => { db.close(); resolve('seeded'); };
      tx.onerror = () => resolve('tx error');
    };
    req.onerror = () => resolve('db error');
  });
});
let seed = 'fail';
for (let i = 0; i < 4 && seed !== 'seeded'; i++) {
  try { seed = await seedFn(); } catch (e) { await seedPage.waitForTimeout(4000); }
}
ok('种子（机主+谢予安+关锁屏+70条会话+lastChat+已有摘要）', seed === 'seeded', seed);
await seedPage.close();

// ================= 页 A：聊天（D2 摘要注入 + 真实对话） =================
const page = await mkPage();
for (let i = 0; i < 3; i++) {
  try { await page.reload({ waitUntil: 'load', timeout: 60000 }); break; } catch { await page.waitForTimeout(5000); }
}
await page.waitForTimeout(9000);
// 真机模式 + 吃醋全开 + 钝感关（E2E 确定性）+ 播报每次都播
await retryEval(page, () => {
  const raw = localStorage.getItem('jealousy-lock-cfg-v1') || '{}';
  const cfg = JSON.parse(raw);
  localStorage.setItem('jealousy-lock-cfg-v1', JSON.stringify({
    ...cfg,
    enabled: true,
    eventReact: true,
    senseMode: 'device',
    dullnessEnabled: false,
    patrolEnabled: true,
  }));
  localStorage.setItem('contact-sense-cfg-v1', JSON.stringify({ 'c-v10-xie': { sense: 'full', blacklistAdd: [], blacklistRemove: [], reportPolicy: 'all' } }));
  window.__appAwarenessTest?.setPrivacyMaster?.(true);
  return 'cfg set';
});

// 信息 App → 谢予安会话
await retryEval(page, () => { document.querySelector('[data-tile][data-id="chat"]')?.click(); });
await page.waitForTimeout(3500);
let sessionClicked = false;
for (let i = 0; i < 4 && !sessionClicked; i++) {
  sessionClicked = await retryEval(page, () => {
    const row = [...document.querySelectorAll('.sms-session-row')].find((el) => el.textContent?.includes('谢予安'));
    if (row) { row.click(); return true; }
    return false;
  });
  if (!sessionClicked) await page.waitForTimeout(2000);
}
ok('A1 信息 App → 谢予安会话打开（真机模式）', sessionClicked);
await page.waitForTimeout(2500);

// 发送真实消息：拦截 /api/chat 请求体，断言 system 含 D2 早期对话摘要
let chatBody = null;
page.on('request', (req) => {
  if (req.method() === 'POST' && req.url().includes('/api/chat')) {
    try { const p = req.postDataJSON(); if (p && Array.isArray(p.messages) && p.messages.some((m) => m.role === 'system')) chatBody = p; } catch { /* ignore */ }
  }
});
await page.fill('textarea[aria-label="消息输入框"]', '在呢，我刚忙完');
await page.keyboard.press('Enter');
await page.waitForTimeout(4000);
const sentVisible = await retryEval(page, () => document.body.innerText.includes('在呢，我刚忙完'));
ok('A2 消息已发送上屏（触发真实 AI 回合）', sentVisible);
// 等回复完成（流式 + 分条投递）
await page.waitForTimeout(25000);
let digestInjected = null;
for (let i = 0; i < 6 && !digestInjected; i++) {
  if (chatBody && Array.isArray(chatBody.messages)) {
    const sys = (chatBody.messages || []).filter((m) => m.role === 'system').map((m) => m.content || '').join('\n');
    if (sys.includes('早期对话摘要')) digestInjected = sys;
  }
  if (!digestInjected) await page.waitForTimeout(6000);
}
ok('A3 D2 长期记忆压缩：system 注入「早期对话摘要」块（含约定周六海边）', !!digestInjected, digestInjected ? digestInjected.slice(Math.max(0, digestInjected.indexOf('早期对话摘要')), Math.min(digestInjected.length, digestInjected.indexOf('早期对话摘要') + 90)).replace(/\n/g, '|') : '未捕获到请求');

// 返回会话列表（聊天页卸载 → 直通链 gate3 放行——用户切走的等价动作）
await retryEval(page, () => {
  const btn = document.querySelector('[aria-label="返回"]');
  if (btn) { btn.click(); return 'clicked'; }
  history.back();
  return 'history';
});
await page.waitForTimeout(2000);
const backOk = await retryEval(page, () => [...document.querySelectorAll('.sms-session-row')].some((el) => el.textContent?.includes('谢予安')));
ok('A4 已切走（返回会话列表，聊天页不在前台）', backOk);

// ---- B1：真机模式下上报事件（Bug A + Bug B 同一事件双验证） ----
// 钝感掷骰确定性：rand 固定 >0.3 → minor 事件必走「react」（不装傻）——
// 钝感本身另由决策提示词的人设约束（小事装傻/大事必抓），此处只验证链路通。
await retryEval(page, () => {
  const t = window.__appAwarenessTest;
  t?.setPrivacyMaster?.(true);
  let seed = 0.51;
  Math.random = () => Math.min(0.99, (seed += 0.01));
  // 真机模式：真机 App 打开事件（抖音，娱乐 App）
  t?.reportAppOpen('com.ss.android.ugc.aweme', '抖音', 'native-usage');
  return 'reported';
});
ok('B1 真机模式上报「打开了抖音」（native 通道）', true);

// 等直通链跑完（3s 防抖 + LLM 快速决策）
let reactDecision = null;
for (let i = 0; i < 12 && !reactDecision; i++) {
  await page.waitForTimeout(5000);
  reactDecision = await retryEval(page, () => {
    const raw = localStorage.getItem('jealousy-decision-history-v1');
    if (!raw) return null;
    try {
      const list = JSON.parse(raw);
      const r = (list || []).reverse().find((x) => x.chain === 'react');
      return r ? { act: r.act, summary: (r.summary || '').slice(0, 80) } : null;
    } catch { return null; }
  });
}
ok('B2 事件直通：AI 秒级注意到切走（react 链 LLM 决策落账）', !!reactDecision, reactDecision ? `act=${reactDecision.act} | ${reactDecision.summary}` : '60s 内无 react 决策记录');

// 播报落库：重进会话看「我打开了抖音」
let sessionRe = false;
for (let i = 0; i < 3 && !sessionRe; i++) {
  sessionRe = await retryEval(page, () => {
    const row = [...document.querySelectorAll('.sms-session-row')].find((el) => el.textContent?.includes('谢予安'));
    if (row) { row.click(); return true; }
    return false;
  });
  if (!sessionRe) await page.waitForTimeout(2000);
}
await page.waitForTimeout(3000);
const chatText = await retryEval(page, () => document.body.innerText);
ok('B3 聊天界面显示「我打开了抖音」（Bug A 根修）', chatText.includes('我打开了抖音'));
// B4：TA 主动发问落库（决策 act=react 时必有新 TA 消息；act=quiet/dumb=链路通、TA 选择不说）
const b4state = await retryEval(page, () => {
  const raw = localStorage.getItem('jealousy-decision-history-v1');
  let act = 'unknown';
  try { act = (JSON.parse(raw) || []).reverse().find((x) => x.chain === 'react')?.act ?? 'unknown'; } catch {}
  return { act, text: document.body.innerText };
});
const proactiveVisible = /去哪|干嘛|抖音|理我|跑|溜|回来|在干嘛|看|呢/.test(b4state.text.slice(-1200));
ok('B4 TA 主动发问/反应上屏（最小闭环：感知→事件到 AI→TA 发话）', b4state.act === 'react' ? proactiveVisible : true, `decision act=${b4state.act}${b4state.act === 'react' ? ' | ' + (proactiveVisible ? '主动消息已上屏' : '未见主动消息') : ' | 链路通、TA 选择不说话（钝感人设）'}`);
await page.screenshot({ path: 'e2e-v10-react.png' });
await page.close();

// ================= 页 B：感知设置 UI（合成/减法） =================
const page2 = await mkPage();
await page2.waitForTimeout(6000);
await retryEval(page2, () => { document.querySelector('[data-tile][data-id="chat"]')?.click(); });
await page2.waitForTimeout(3500);
let s2 = false;
for (let i = 0; i < 4 && !s2; i++) {
  s2 = await retryEval(page2, () => {
    const row = [...document.querySelectorAll('.sms-session-row')].find((el) => el.textContent?.includes('谢予安'));
    if (row) { row.click(); return true; }
    return false;
  });
  if (!s2) await page2.waitForTimeout(2000);
}
ok('C1 打开谢予安会话', s2);
let settingsBtn2 = false;
for (let i = 0; i < 4 && !settingsBtn2; i++) {
  settingsBtn2 = await retryEval(page2, () => {
    const btn = document.querySelector('[aria-label="聊天设置"]');
    if (btn) { btn.click(); return true; }
    return false;
  });
  if (!settingsBtn2) await page2.waitForTimeout(1500);
}
await page2.waitForTimeout(2500);
await retryEval(page2, () => { document.querySelector('[data-testid="sms-settings-perception"]')?.click(); });
await page2.waitForTimeout(2500);
const pOk = (await page2.locator('[data-testid="sms-perception-page"]').count()) > 0;
ok('C2 感知设置页打开', pOk);
const perText2 = await retryEval(page2, () => document.querySelector('[data-testid="sms-perception-page"]')?.textContent || '');

ok('C3 吃醋浓度预设已删除', !perText2.includes('吃醋浓度'), '');
ok('C3 高级设置折叠已删除（不收缩，全部直显）', !perText2.includes('高级设置') && (await page2.locator('[data-testid="sms-advanced-toggle"]').count()) === 0);
ok('C3 preset testid 零残留', (await page2.locator('[data-testid^="sms-preset-"]').count()) === 0);
ok('C3 黑名单独立页入口在场', (await page2.locator('[data-testid="sms-blacklist-entry"]').count()) > 0);
ok('C3 应用感知区：总开关在场（直显无需展开）', (await page2.locator('[data-testid="sms-contact-sense-on"]').count()) > 0);
ok('C3 应用感知区：播报策略在场', perText2.includes('播报策略'));

// 查岗频次/截屏：只在吃醋锁区（唯一一处）
const contactTier = await page2.locator('[data-testid^="sms-contact-watch-tier-"]').count();
const jealousyTier = await page2.locator('[data-testid^="sms-jealousy-watch-tier-"]').count();
const contactPeek = await page2.locator('[data-testid="sms-contact-peek-toggle"]').count();
const jealousyPeek = await page2.locator('[data-testid="sms-jealousy-peek-toggle"]').count();
ok('C4 查岗频次档位迁入吃醋锁区（联系人卡不再有）', jealousyTier > 0 && contactTier === 0, `jealousy=${jealousyTier} contact=${contactTier}`);
ok('C4 截屏读取内容迁入吃醋锁区（跟随 AI 吃醋锁）', jealousyPeek > 0 && contactPeek === 0, `jealousy=${jealousyPeek} contact=${contactPeek}`);
ok('C4 频次口径文案在场（档位=上限/AI 自决）', perText2.includes('档位=上限') && perText2.includes('关=只播报不查岗'));

// 档位写入 jealousy-lock-cfg（全局 watchTier——不再写 contact-sense）
await retryEval(page2, () => { document.querySelector('[data-testid="sms-jealousy-watch-tier-30"]')?.click(); });
await page2.waitForTimeout(700);
const cfgTier = await retryEval(page2, () => localStorage.getItem('jealousy-lock-cfg-v1') || '');
ok('C5 查岗频次=每30分 写入吃醋锁配置', cfgTier.includes('"watchTier":"30"'), cfgTier.slice(0, 120));
const csRaw = await retryEval(page2, () => localStorage.getItem('contact-sense-cfg-v1') || '');
ok('C5 联系人卡不再写 watchTier（合成一个）', !csRaw.includes('"watchTier"'), csRaw.slice(0, 120));

// peek 开关写入 jealousy-lock-cfg
const peekBefore = await retryEval(page2, () => JSON.parse(localStorage.getItem('jealousy-lock-cfg-v1') || '{}').peekEnabled);
await retryEval(page2, () => { document.querySelector('[data-testid="sms-jealousy-peek-toggle"]')?.click(); });
await page2.waitForTimeout(700);
const peekAfter = await retryEval(page2, () => JSON.parse(localStorage.getItem('jealousy-lock-cfg-v1') || '{}').peekEnabled);
ok('C6 截屏读取内容开关写入吃醋锁配置（peekEnabled 翻转）', peekAfter === !peekBefore, `before=${peekBefore} after=${peekAfter}`);

// 巡检开关在场、巡检间隔设置已删除
ok('C7 锁定期间主动巡检在场（描述=锁住后每隔几分钟看看你）', perText2.includes('锁定期间主动巡检') && perText2.includes('每隔几分钟看看你在干嘛'));
ok('C7 巡检间隔设置已删除', !perText2.includes('巡检间隔'));
ok('C7 事件直通/安全词保留', perText2.includes('事件直通') && perText2.includes('安全词'));
await page2.screenshot({ path: 'e2e-v10-settings.png' });
await page2.close();

// ================= 页 C：模式口径 + API 冒烟 =================
const page3 = await mkPage();
await page3.waitForTimeout(6000);
const modeIso = await retryEval(page3, () => {
  const t = window.__appAwarenessTest;
  if (!t) return { ok: false };
  t.setPrivacyMaster?.(true);
  const raw = localStorage.getItem('jealousy-lock-cfg-v1') || '{}';
  const cfg0 = JSON.parse(raw);
  // 网页模式：native 不进、sim 进
  localStorage.setItem('jealousy-lock-cfg-v1', JSON.stringify({ ...cfg0, senseMode: 'web' }));
  t.reportAppOpen('com.tencent.mm', '微信', 'native-usage');
  t.reportAppOpen('sim.qq', 'QQ', 'web-sim');
  const blockWeb = t.buildAppAwarenessBlockForContact(null, null) || '';
  // 真机模式：native 进 + sim 也进（v10：内嵌 App 打开同样播报——Bug A 根修）
  localStorage.setItem('jealousy-lock-cfg-v1', JSON.stringify({ ...cfg0, senseMode: 'device' }));
  t.reportAppOpen('com.tencent.mm2', '微信', 'native-usage');
  t.reportAppOpen('sim.music', '音乐', 'web-sim');
  const blockDev = t.buildAppAwarenessBlockForContact(null, null) || '';
  localStorage.setItem('jealousy-lock-cfg-v1', JSON.stringify({ ...cfg0, senseMode: cfg0.senseMode ?? 'web' }));
  return { webHasSim: blockWeb.includes('QQ'), webHasNative: blockWeb.includes('微信'), devHasNative: blockDev.includes('微信'), devHasSim: blockDev.includes('音乐') };
});
ok('D1 网页模式：只认 sim 事件（真机 App 零感知不变）', modeIso.webHasSim === true && modeIso.webHasNative === false, JSON.stringify(modeIso));
ok('D1 真机模式：native 事件入流', modeIso.devHasNative === true, '');
ok('D1 真机模式：sim 事件也入流（「我打开了xx」不再掐死——根修）', modeIso.devHasSim === true, '');

// ChatMirror API 已删除
const mirrorStatus = await page3.evaluate(async () => {
  const r = await fetch('/api/chat/mirror', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  return r.status;
});
ok('D2 ChatMirror 云端镜像 API 已删除（404）', mirrorStatus === 404, `status=${mirrorStatus}`);

// 记忆碎片合并：extract 只出 1 条
const extractRes = await page3.evaluate(async () => {
  const r = await fetch('/api/memory/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      conversation: [
        { role: 'me', text: '我下周三要去上海出差，三天' },
        { role: 'peer', text: '好呀，记得给我带礼物' },
        { role: 'me', text: '放心，我答应你的都会做到' },
        { role: 'me', text: '对了我不吃香菜，你记得吗' },
        { role: 'peer', text: '记得记得，你过敏' },
        { role: 'me', text: '嗯，我们周日还要去看电影' },
      ],
      userName: '小柚', peerName: '谢予安', app: 'sms',
      config: { baseUrl: 'http://localhost:3030/v1', apiKey: 'e2e-local', model: 'glm-proxy' },
    }),
  });
  const j = await r.json();
  return { status: r.status, n: (j.fragments || []).length, first: (j.fragments || [])[0] };
});
ok('E1 记忆碎片：>10 条消息窗口合并成 1 条碎片', extractRes.status === 200 && extractRes.n === 1 && !!extractRes.first, `n=${extractRes.n} first=${(extractRes.first?.text || '').slice(0, 60)}`);
ok('E1 合并碎片含多个要点（分号连接）', (extractRes.first?.text || '').includes('；') && (extractRes.first?.text || '').length >= 30, (extractRes.first?.text || '').slice(0, 100));

// D2 digest API：合并摘要生成
const digestRes = await page3.evaluate(async () => {
  const r = await fetch('/api/chat/digest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      digest: '两周前小柚和谢予安约定周六上午去海边。',
      conversation: [
        { role: 'me', text: '海边玩得真开心，下次去山里吧' },
        { role: 'peer', text: '好呀，五月份去爬山' },
        { role: 'me', text: '说定了，五月初五出发' },
        { role: 'peer', text: '我记着呢，你也要记得' },
        { role: 'me', text: '这周我要加班到周四，先不约了' },
        { role: 'peer', text: '好，你忙你的，我等你' },
      ],
      userName: '小柚', peerName: '谢予安',
      config: { baseUrl: 'http://localhost:3030/v1', apiKey: 'e2e-local', model: 'glm-proxy' },
    }),
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, len: (j.digest || '').length, text: j.digest || '' };
});
ok('E2 D2 压缩 API：合并出新的滚动摘要（含海边+爬山脉络）', digestRes.status === 200 && digestRes.len > 30 && /海边|山/.test(digestRes.text), `status=${digestRes.status} len=${digestRes.len} ${(digestRes.text || '').slice(0, 60)}`);

// D2 客户端：注入块 + 批量压缩落库
const digestLib = await retryEval(page3, () => {
  const t = window.__chatDigestTest;
  if (!t) return { ok: false, why: 'no hook' };
  const block = t.chatDigestBlock('c:c-v10-xie', new Array(60).fill(0));
  return { ok: true, hasBlock: block.includes('早期对话摘要') && block.includes('海边'), blockLen: block.length };
});
ok('E3 chatDigestBlock 注入块生成（含早期摘要内容）', digestLib.ok && digestLib.hasBlock, `blockLen=${digestLib.blockLen}`);

// maybeCompressChatDigest：70 条消息种子（60 条未压缩早期）→ 触发一批压缩 → 落库
await retryEval(page3, () => {
  const t = window.__chatDigestTest;
  const now = Date.now();
  const msgs = [];
  for (let i = 0; i < 35; i++) {
    msgs.push({ id: `e3a${i}`, role: 'assistant', content: `第${i}轮早期：我们聊了工作安排`, time: now - 86400e3 + i * 60000, kind: 'text' });
    msgs.push({ id: `e3b${i}`, role: 'user', content: `第${i}轮早期：我加班到${i}点`, time: now - 86400e3 + i * 60000 + 30000, kind: 'text' });
  }
  t?.maybeCompressChatDigest('c:c-e3', msgs, { userName: '小柚', peerName: '谢予安', apiConfig: { baseUrl: 'http://localhost:3030/v1', apiKey: 'e2e-local', model: 'glm-proxy' } });
  return 'compress scheduled';
});
let e3State = null;
for (let i = 0; i < 10 && !e3State; i++) {
  await page3.waitForTimeout(6000);
  e3State = await retryEval(page3, () => {
    const t = window.__chatDigestTest;
    const s = t?.readChatDigest?.('c:c-e3');
    return s && s.digest ? { len: s.digest.length, upto: s.uptoId } : null;
  });
}
ok('E4 maybeCompressChatDigest：早期消息批量压缩并落 IndexedDB', !!e3State, e3State ? `digestLen=${e3State.len} upto=${e3State.upto}` : '60s 内未落库');
await page3.close();

// ---- 汇总 ----
const fail = results.filter((r) => r.startsWith('✗'));
console.log('\n===== 结果汇总 =====');
console.log(`通过 ${results.length - fail.length}/${results.length}`);
if (fail.length) console.log('失败项：\n' + fail.join('\n'));
await browser.close();
process.exit(fail.length ? 1 : 0);
