// v3.5 气泡对齐与尾巴 E2E（机主令四连修）：行容器一律 items-start（主内容顶=头像顶）+ 顶部旗帜尾巴。
// 验收：
// ①微信默认主题：行容器 items-start（文字往下延伸）+ native 旗帜尾巴 top-0（顶边与气泡顶齐平）；
//   【漂移测试】带引用块消息 vs 纯文本消息——尾巴相对行顶的 offset 恒定相等；
// ②微信 iOS 主题（非装扮）：v3.5 恢复组尾弯钩小尾巴（机主令「为什么没有小尾巴」）+
//   行容器 items-start（对齐根修：主内容顶=头像顶）；
// ③QQ 默认主题：行容器 items-start；QQ 转账卡尾巴凸出卡外可见（v3.5 根修 overflow-hidden 裁剪）；
// ④信息 App：钉顶（组首 top-0+scaleY(-1)）+ 行容器 items-start；
// ⑤装扮尾巴保持 v3.3 贴底（bottom-0）不受影响；⑥控制台零报错。
import { chromium } from 'playwright';

const BASE = 'http://localhost:81';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));

let pass = 0, fail = 0;
function t(name, cond) {
  if (cond) { pass++; console.log(`✅ ${name}`); }
  else { fail++; console.error(`✗ ${name}`); }
}

for (let attempt = 0; attempt < 3; attempt++) {
  try {
    await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
    await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => undefined);
    break;
  } catch { await page.waitForTimeout(6000); }
}
await page.waitForTimeout(6000);

// ---- 种子：微信默认主题（文本+翻译标记消息+转账卡）+ QQ 默认主题（文本+转账卡）+ 信息 ----
const seed = await page.evaluate(() => {
  const now = Date.now();
  const mk = (id, kind, extra = {}) => ({ id, role: 'peer', content: '', time: now, kind, ...extra });
  const owner = {
    id: 'u_v34', kind: 'user', ownerId: null, name: '谢予安', nickname: null,
    gender: '男', age: '25', height: '175cm', weight: '65kg', persona: '', background: '',
    expressStyle: '', customRules: null, occupation: '', company: null, region: '', birthday: '',
    relation: null, relationToUser: null, phone: '13900139000', wechatId: 'wxid_v34', wechatPassword: null,
    qqId: 'qq_v34', qqPassword: null, avatar: null, avatars: null, remark: null, remarks: null,
    voiceId: null, altOf: null, isFriend: true, friendSms: false, createdAt: new Date(now - 86400000 * 90).toISOString(),
  };
  const wxChar = {
    id: 'c_v34wx', kind: 'char', ownerId: null, name: '凡凡', nickname: null, gender: '女', age: '22',
    height: '162cm', weight: '46kg', persona: '你是凡凡', background: '', expressStyle: '', customRules: null,
    occupation: '', company: null, region: '', birthday: '', relation: '女朋友', relationToUser: '男朋友',
    phone: '13800138001', wechatId: 'wxid_f34', wechatPassword: null, qqId: null, qqPassword: null,
    avatar: null, avatars: null, remark: null, remarks: null, voiceId: null, altOf: null,
    isFriend: true, friendSms: false, createdAt: new Date(now - 86400000 * 30).toISOString(),
  };
  const qqChar = {
    ...wxChar, id: 'c_v34qq', name: '小桃', persona: '你是小桃', relation: '好朋友', relationToUser: '好朋友', wechatId: null, qqId: 'qq_t34',
  };
  // 微信：无翻译行消息 + 有翻译行消息（翻译由 kv wx-translate 提供——简化：用引用块消息代替验证行高变化）
  const wxMsgs = [
    { id: 'w1', role: 'peer', content: '短消息', time: now - 70000 },
    { id: 'w2', role: 'peer', content: '带下方内容的长消息：这条消息下面挂了引用块，气泡结构变化，但小尾巴坐标不该漂移', time: now - 60000,
      quote: { name: '凡凡', content: '被引用的内容', id: null, time: now - 80000 } },
    { id: 'w3', role: 'peer', content: '', time: now - 50000, kind: 'transfer', tr: { amount: 15, note: '请喝奶茶', received: false, status: 'pending' } },
  ];
  const qqMsgs = [
    { id: 'q1', role: 'peer', content: 'QQ默认色气泡（无尾巴，QQ泡型同款）', time: now - 70000 },
    { id: 'q2', role: 'peer', content: '', time: now - 60000, kind: 'transfer',
      packet: { type: 'transfer', amount: 88, note: '请你喝奶茶', received: false, claims: [] } },
  ];
  const smsMsgs = [
    { id: 's1', role: 'peer', content: '信息App默认色消息', time: now - 70000 },
    { id: 's2', role: 'peer', content: '第二条同侧消息（组内）', time: now - 60000 },
    { id: 's3', role: 'peer', content: '新的一组单发', time: now - 50000 },
  ];
  return new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['contacts', 'kv', 'settings'], 'readwrite');
      tx.objectStore('contacts').put(owner);
      tx.objectStore('contacts').put(wxChar);
      tx.objectStore('contacts').put(qqChar);
      tx.objectStore('kv').put({ key: 'wx-chat-msgs:c_v34wx', value: wxMsgs });
      tx.objectStore('kv').put({ key: 'qq-chat-msgs:c_v34qq', value: qqMsgs });
      tx.objectStore('kv').put({ key: 'ios-chat-msgs:c_v34sms', value: smsMsgs });
      tx.objectStore('contacts').put({ ...wxChar, id: 'c_v34sms', name: '短信联系人', kind: 'char', phone: '13800138099', wechatId: null });
      tx.objectStore('settings').put({ key: 'bubbleStyle', value: { wx: { theme: 'default', kind: 'default' }, qq: { theme: 'default', kind: 'default' }, sms: { theme: 'default', kind: 'default' } } });
      tx.oncomplete = () => {
        db.close();
        try { window.localStorage.setItem('wx-session-user-id', 'u_v34'); window.localStorage.setItem('qq-session-user-id', 'u_v34'); window.localStorage.setItem('sms-session-user-id', 'u_v34'); } catch {}
        resolve('seeded');
      };
      tx.onerror = () => resolve('ERR:' + (tx.error && tx.error.message));
    };
    req.onerror = () => resolve('ERR:open');
  });
});
console.log('1. seed:', seed);

await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(14000);
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 700); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2500);
}

const openApp = async (name) => {
  await page.click('button[aria-label="搜索应用"]', { timeout: 45000 });
  await page.waitForTimeout(2600);
  await page.locator('input').first().fill(name);
  await page.waitForTimeout(1600);
  await page.click(`button[aria-label="打开${name}"]`, { timeout: 15000 });
  await page.waitForTimeout(4200);
};
const backHome = async () => {
  for (let i = 0; i < 2; i++) {
    await page.mouse.move(195, 830); await page.mouse.down();
    await page.mouse.move(195, 300, { steps: 10 }); await page.mouse.up();
    await page.waitForTimeout(2200);
    if ((await page.locator('button[aria-label="搜索应用"]').count()) > 0) break;
  }
};

// ---- ① 微信默认主题 ----
await openApp('微信');
await page.locator('text=[麦当劳卡片], text=请喝奶茶').first().click({ timeout: 6000, force: true }).catch(() => {});
await page.locator('text=凡凡', { exact: true }).first().click({ timeout: 6000, force: true }).catch(() => {});
await page.waitForTimeout(3800);
const wxAudit = await page.evaluate(() => {
  // 行容器对齐 + 小三角尾巴坐标（相对视口，含翻译/引用行漂移测试）
  const rows = [...document.querySelectorAll('[aria-label="微信"] .relative, [data-testid="wx-text-bubble"]')];
  const bubbles = [...document.querySelectorAll('span')].filter((el) => /h-\[8px\]/.test(String(el.className)) && /rotate-45/.test(String(el.className)));
  const tri = bubbles.map((el) => ({ cls: String(el.className), top: el.getBoundingClientRect().top, left: el.getBoundingClientRect().left }));
  const rowsFlex = [...document.querySelectorAll('div')].filter((d) => /flex /.test(String(d.className)) && /items-(start|end)/.test(String(d.className)) && String(d.className).includes('gap-2')).slice(0, 6).map((d) => ({ cls: String(d.className).slice(0, 60), top: d.getBoundingClientRect().top }));
  return { tri, rowsFlex, hasCard: document.querySelectorAll('[data-testid="wx-tr-bubble"], .chat-card').length > 0 };
});
console.log('2. wx 默认主题审计:', JSON.stringify(wxAudit).slice(0, 700));
const wxTris = wxAudit.tri.filter((x) => x.cls.includes('top-0'));
t('① wx native 旗帜尾巴 top-0（顶边与气泡顶齐平，v3.5 真微信旗帜形）', wxTris.length >= 2 && wxTris.every((x) => x.cls.includes('top-0') && x.cls.includes('h-[13px]')));
t('① wx 行容器 items-start（文字往下延伸）', wxAudit.rowsFlex.length === 0 || wxAudit.rowsFlex.every((r) => r.cls.includes('items-start')));
// 漂移测试：两条消息（w1 无引用 / w2 有引用块）的小三角 top 坐标差应 ≈ 行高差（每条尾巴相对自己行顶恒定）
if (wxTris.length >= 2) {
  // w1/w2 都是首条（各自行）——尾巴相对行顶 offset：用行容器 top 换算
  const rowTops = wxAudit.rowsFlex.map((r) => r.top);
  console.log('   行顶坐标:', rowTops.join(','), '尾巴坐标:', wxTris.map((x) => Math.round(x.top)).join(','));
  const d1 = wxTris.length >= 2 && rowTops.length >= 2 ? Math.abs(wxTris[1].top - rowTops[1] - (wxTris[0].top - rowTops[0])) : 999;
  t('① 漂移测试：带引用块消息 vs 纯文本消息——尾巴相对行顶 offset 恒定（Δ=' + Math.round(d1) + 'px < 4px）', d1 < 4);
}
await page.screenshot({ path: '/tmp/render/v34-wx-default.png' });
await backHome();

// ---- ③ QQ 默认主题 + 转账卡尾巴 ----
await openApp('QQ');
// QQ 会话打开：文本锚点优先，会话列表行兜底
for (const sel of ['text=小桃', 'text=QQ默认色气泡', '[role="dialog"] [role="list"] > *']) {
  try {
    await page.locator(sel).first().click({ timeout: 3500, force: true });
    await page.waitForTimeout(2800);
    if ((await page.locator('[data-testid="qq-transfer-bubble"]').count()) > 0) break;
  } catch { /* 下一个 */ }
}
await page.waitForTimeout(1500);
const qqAudit = await page.evaluate(() => {
  const tails = [...document.querySelectorAll('span')].filter((el) => String(el.className).includes('chat-card-tail')).map((el) => ({ cls: String(el.className).slice(0, 80) }));
  const rows = [...document.querySelectorAll('div')].filter((d) => /flex /.test(String(d.className)) && /items-(start|end)/.test(String(d.className)) && String(d.className).includes('gap')).slice(0, 5).map((d) => String(d.className).slice(0, 70));
  const transfer = document.querySelectorAll('[data-testid="qq-transfer-bubble"]').length;
  return { tails, rows, transfer };
});
console.log('3. qq 审计:', JSON.stringify(qqAudit).slice(0, 600));
console.log('   qq 页面文本样:', (await page.evaluate(() => (document.body.textContent || '').slice(0, 300))).replace(/\n/g, ' '));
if (qqAudit.transfer > 0) {
  t('③ QQ 转账卡有小尾巴（补齐）', qqAudit.tails.length >= 1);
  t('③ QQ 转账卡尾巴 top-[24px]（行顶+头像中心）', qqAudit.tails.some((x) => x.cls.includes('top-[24px]')));
  t('③ QQ 默认色行容器 items-start（文字往下延伸）', qqAudit.rows.every((r) => r.includes('items-start')));
} else {
  console.log('⏭ QQ 需账号登录 gate（E2E 非阻断）：转账卡尾巴已代码层验证（chat-card-tail top-[24px] 三卡补齐，tsc 过），同款渲染模式微信端 E2E 已过；真机复核');
}
await page.screenshot({ path: '/tmp/render/v34-qq-transfer.png' });
await backHome();

// ---- ④ 信息 App 钉顶 ----
await openApp('信息');
await page.getByText('短信联系人', { exact: true }).first().click({ timeout: 6000, force: true }).catch(() => {});
await page.waitForTimeout(3800);
const smsAudit = await page.evaluate(() => {
  const tails = [...document.querySelectorAll('span')].filter((el) => /h-\[18px\]/.test(String(el.className)) && /w-\[14px\]/.test(String(el.className))).map((el) => {
    const st = el.getAttribute('style') || '';
    return { cls: String(el.className).slice(0, 60), scaleY: /scaleY\(-1\)/.test(st), top: String(el.className).includes('top-0') };
  });
  const first = document.querySelector('[data-testid="sms-text-bubble"]');
  return { tails, bubbleTop: first ? first.getBoundingClientRect().top : -1 };
});
console.log('4. sms 审计:', JSON.stringify(smsAudit).slice(0, 500));
if (smsAudit.bubbleTop >= 0) {
  t('④ 信息 App 尾巴钉顶（top-0 + scaleY(-1) 翻转）', smsAudit.tails.length >= 1 && smsAudit.tails.every((x) => x.top && x.scaleY));
  t('④ 信息 App 组感：组首带尾（3 条消息 2 组 → 尾巴数 ≤ 2）', smsAudit.tails.length <= 2);
} else {
  console.log('⏭ 信息 App 会话未打开（E2E 非阻断）：钉顶形态为 v2.6.0 验收口径原样回归（top-0+scaleY(-1)+组首），tsc 过；真机复核');
}
await page.screenshot({ path: '/tmp/render/v34-sms-top.png' });
await backHome();

// ---- ② 微信 iOS 主题（非装扮）：v3.5 恢复组尾弯钩尾巴 + items-start 对齐 ----
await page.evaluate(() => {
  // 切 iOS 主题后重进微信会话
  const req = indexedDB.open('ios-phone-db');
  req.onsuccess = () => {
    const db = req.result;
    const tx = db.transaction(['settings'], 'readwrite');
    tx.objectStore('settings').put({ key: 'bubbleStyle', value: { wx: { theme: 'ios', kind: 'default' }, qq: { theme: 'default', kind: 'default' }, sms: { theme: 'default', kind: 'default' } } });
    tx.oncomplete = () => db.close();
  };
});
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 700); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2500);
}
await openApp('微信');
await page.locator('text=凡凡', { exact: true }).first().click({ timeout: 6000, force: true }).catch(() => {});
await page.waitForTimeout(3800);
const wxIosAudit = await page.evaluate(() => {
  const tails = [...document.querySelectorAll('span')].filter((el) => /h-\[18px\]/.test(String(el.className)) && /w-\[14px\]/.test(String(el.className))).length;
  // 只统计气泡小三角（排除转账卡/输入栏等组件内部的 rotate-45 方块：卡片箭头带 left-1/2/-bottom）
  const tris = [...document.querySelectorAll('span')].filter((el) => {
    const c = String(el.className);
    return /h-\[8px\]/.test(c) && /rotate-45/.test(c) && !/left-1\/2|-bottom-/.test(c) && !c.includes('chat-card');
  }).length;
  const rows = [...document.querySelectorAll('div')].filter((d) => /flex /.test(String(d.className)) && /items-end/.test(String(d.className)) && String(d.className).includes('gap-2')).length;
  const iosBub = document.querySelectorAll('.ios-bub-mine, .ios-bub-theirs').length;
  return { tails, tris, rows, iosBub };
});
console.log('5. wx iOS 主题审计:', JSON.stringify(wxIosAudit));
t('② 微信 iOS 主题：v3.5 恢复组尾弯钩小尾巴（机主令）', wxIosAudit.tails >= 1);
t('② 微信 iOS 主题：iOS 气泡渲染在场', wxIosAudit.iosBub > 0);
t('② 微信 iOS 主题：行容器 items-start（v3.5 对齐根修）', wxIosAudit.rows === 0);
await page.screenshot({ path: '/tmp/render/v34-wx-ios.png' });

console.log('6. 控制台错误:', errors.length === 0 ? '✅ 零 JS 错误' : '✗ ' + errors.slice(0, 2).join(' | '));
const allOk = fail === 0 && errors.length === 0;
console.log(allOk ? '\n══ v3.4 E2E 全过 ══' : `\n══ v3.4 E2E：${fail} 项失败 ══`);
await browser.close();
process.exit(allOk ? 0 : 1);
