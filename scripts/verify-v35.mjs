// v3.5 气泡问题修复验证：①对齐（引用/翻译/转文字/卡片/表情/图片主内容顶=头像顶）②默认旗帜尾巴
// ③微信iOS主题尾巴恢复 ④QQ转账卡尾巴可见（不被 overflow-hidden 裁剪）
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const fs = await import('node:fs');
const token = fs.readFileSync('/tmp/admin-token.txt', 'utf8').trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: 'cove_session', value: token, url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));

fs.mkdirSync('/tmp/render', { recursive: true });
let pass = 0, fail = 0;
function t(name, cond) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`); }
}

for (let attempt = 0; attempt < 3; attempt++) {
  try {
    await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
    await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => undefined);
    break;
  } catch { await page.waitForTimeout(6000); }
}
await page.waitForTimeout(6000);

const STICKER_URL = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#FFD54F" rx="12"/><text x="60" y="70" font-size="40" text-anchor="middle">CAT</text></svg>').toString('base64');

const seed = await page.evaluate((stickerUrl) => {
  const now = Date.now();
  const owner = {
    id: 'u_v35', kind: 'user', ownerId: null, name: '机主', nickname: null,
    gender: '男', age: '25', height: '175cm', weight: '65kg', persona: '', background: '',
    expressStyle: '', customRules: null, occupation: '', company: null, region: '', birthday: '',
    relation: null, relationToUser: null, phone: '13900139000', wechatId: 'wxid_v35', wechatPassword: null,
    qqId: 'qq_v35', qqPassword: 'test123', avatar: null, avatars: null, remark: null, remarks: null,
    voiceId: null, altOf: null, isFriend: true, friendSms: false, createdAt: new Date(now - 86400000 * 90).toISOString(),
  };
  const wxChar = {
    id: 'c_v35wx', kind: 'char', ownerId: null, name: '凡凡', nickname: null, gender: '女', age: '22',
    height: '162cm', weight: '46kg', persona: '你是凡凡', background: '', expressStyle: '', customRules: null,
    occupation: '', company: null, region: '', birthday: '', relation: '女朋友', relationToUser: '男朋友',
    phone: '13800138001', wechatId: 'wxid_f35', wechatPassword: null, qqId: null, qqPassword: null,
    avatar: null, avatars: null, remark: null, remarks: null, voiceId: null, altOf: null,
    isFriend: true, friendSms: false, createdAt: new Date(now - 86400000 * 30).toISOString(),
  };
  const qqChar = {
    ...wxChar, id: 'c_v35qq', name: '小桃', persona: '你是小桃', relation: '好朋友', relationToUser: '好朋友', wechatId: null, qqId: 'qq_t35',
  };
  const IMG = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="200"><rect width="160" height="200" fill="#8BC34A" rx="8"/><text x="80" y="110" font-size="50" text-anchor="middle">IMG</text></svg>');
  const wxMsgs = [
    { id: 'w1', role: 'peer', content: '普通短消息', time: now - 90000 },
    { id: 'w2', role: 'me', content: '我发的消息', time: now - 85000 },
    { id: 'w3', role: 'peer', content: '这条消息带引用块', time: now - 80000, quote: { name: '凡凡', content: '被引用的旧消息内容', id: null, time: now - 100000 } },
    { id: 'w4', role: 'peer', content: '', time: now - 70000, kind: 'voice', voice: { duration: 4, wave: [3,5,7,4,6,8,5,3,6,4,7,5,3], stt: 'done', transcript: '这是语音转文字的内容，出现在气泡下面' } },
    { id: 'w5', role: 'peer', content: '', time: now - 60000, kind: 'transfer', tr: { amount: 15, note: '请喝奶茶', received: false, status: 'pending' } },
    { id: 'w6', role: 'peer', content: '', time: now - 50000, kind: 'sticker', stk: { url: stickerUrl, meaning: '小猫' } },
    { id: 'w7', role: 'peer', content: '', time: now - 40000, kind: 'image', img: { src: IMG, desc: '测试图' } },
  ];
  const qqMsgs = [
    { id: 'q1', role: 'peer', content: 'QQ默认色气泡', time: now - 70000 },
    { id: 'q2', role: 'peer', content: '', time: now - 60000, kind: 'transfer', packet: { type: 'transfer', amount: 88, note: '请你喝奶茶', received: false, claims: [] } },
    { id: 'q3', role: 'peer', content: '', time: now - 50000, kind: 'redpacket', packet: { type: 'redpacket', amount: 6.6, note: '恭喜发财', received: false, claims: [] } },
  ];
  return new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['contacts', 'kv', 'settings'], 'readwrite');
      tx.objectStore('contacts').put(owner);
      tx.objectStore('contacts').put(wxChar);
      tx.objectStore('contacts').put(qqChar);
      tx.objectStore('kv').put({ key: 'wx-chat-msgs:c_v35wx', value: wxMsgs });
      tx.objectStore('kv').put({ key: 'qq-chat-msgs:c_v35qq', value: qqMsgs });
      tx.objectStore('settings').put({ key: 'bubbleStyle', value: { wx: { theme: 'default', kind: 'default' }, qq: { theme: 'default', kind: 'default' }, sms: { theme: 'default', kind: 'default' } } });
      tx.oncomplete = () => {
        db.close();
        try { window.localStorage.setItem('wx-session-user-id', 'u_v35'); window.localStorage.setItem('sms-session-user-id', 'u_v35'); } catch {}
        resolve('seeded');
      };
      tx.onerror = () => resolve('ERR:' + (tx.error && tx.error.message));
    };
    req.onerror = () => resolve('ERR:open');
  });
}, STICKER_URL);
console.log('seed:', seed);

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

const auditRows = () => page.evaluate(() => {
  const out = [];
  const avatars = [...document.querySelectorAll('[data-testid="wx-peer-avatar"], [data-testid="wx-me-avatar"]')];
  for (const av of avatars) {
    const avatarCol = av.closest('div');
    const row = avatarCol ? avatarCol.parentElement : null;
    if (!row) continue;
    const avRect = av.getBoundingClientRect();
    let main = null;
    for (const child of row.children) {
      if (child.contains(av)) continue;
      const r = child.getBoundingClientRect();
      if (r.height < 4) continue;
      main = child; break;
    }
    if (!main) continue;
    const mRect = main.getBoundingClientRect();
    out.push({
      rowClass: String(row.className).match(/items-(start|end)/)?.[0] || '?',
      avatarTop: Math.round(avRect.top),
      mainTop: Math.round(mRect.top),
      delta: Math.round(mRect.top - avRect.top),
      type: main.querySelector('[data-testid="qq-transfer-bubble"], [data-testid="wx-tr-bubble"]') ? 'transfer' :
            main.querySelector('[data-testid="voice-bubble"]') ? 'voice' :
            main.querySelector('img') ? 'img/stk' : 'text/quote',
    });
  }
  return out;
});

// ---- ① 微信默认主题 ----
await openApp('微信');
await page.locator('text=凡凡', { exact: true }).first().click({ timeout: 6000, force: true }).catch(() => {});
await page.waitForTimeout(4200);

console.log('=== ① WX 默认主题：对齐审计（delta 应≈0） ===');
const wxAudit1 = await auditRows();
console.log(JSON.stringify(wxAudit1));
t('① 默认主题所有消息主内容顶=头像顶（delta 全 0）', wxAudit1.length >= 6 && wxAudit1.every((r) => Math.abs(r.delta) <= 2));

const tails1 = await page.evaluate(() => {
  return [...document.querySelectorAll('span')].filter((el) => /top-0/.test(String(el.className)) && /h-\[13px\]/.test(String(el.className))).map((el) => {
    const r = el.getBoundingClientRect();
    return { cls: String(el.className).replace(/\s+/g, ' ').slice(0, 120), top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width) };
  });
});
console.log('=== ① 旗帜尾巴 ===');
console.log(JSON.stringify(tails1));
t('① 默认主题旗帜尾巴渲染（≥2 个 peer + mine）', tails1.length >= 2 && tails1.some((x) => x.cls.includes('wx-bub-tail-theirs')) && tails1.some((x) => x.cls.includes('wx-bub-tail-mine')));

// 旗帜尾巴应在气泡顶部（与头像顶几乎齐平）
if (tails1.length > 0) {
  const bubbles = await page.evaluate(() => [...document.querySelectorAll('.wx-bub-theirs, .wx-bub-mine')].map((b) => b.getBoundingClientRect()));
  t('① 旗帜尾巴顶=气泡顶（顶部角落）', tails1.every((x) => bubbles.some((b) => Math.abs(b.top - x.top) < 8)));
}
await page.screenshot({ path: '/tmp/render/v35-fixed-wx-default.png' });
await backHome();

// ---- ② 微信 iOS 主题 ----
await page.evaluate(() => {
  return new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['settings'], 'readwrite');
      tx.objectStore('settings').put({ key: 'bubbleStyle', value: { wx: { theme: 'ios', kind: 'default' }, qq: { theme: 'default', kind: 'default' }, sms: { theme: 'default', kind: 'default' } } });
      tx.oncomplete = () => { db.close(); resolve('ios'); };
    };
  });
});
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(14000);
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 700); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2500);
}
await openApp('微信');
await page.locator('text=凡凡', { exact: true }).first().click({ timeout: 6000, force: true }).catch(() => {});
await page.waitForTimeout(4200);
console.log('=== ② WX iOS 主题：对齐审计 ===');
const wxAudit2 = await auditRows();
console.log(JSON.stringify(wxAudit2));
t('② iOS 主题所有消息主内容顶=头像顶（delta≈0）', wxAudit2.length >= 6 && wxAudit2.every((r) => Math.abs(r.delta) <= 2));

const iosTails = await page.evaluate(() => {
  return [...document.querySelectorAll('span')].filter((el) => /h-\[18px\]/.test(String(el.className)) && /w-\[14px\]/.test(String(el.className))).map((el) => {
    const st = el.getAttribute('style') || '';
    return { cls: String(el.className).slice(0, 70), hasClip: /clip-path/.test(st), bg: (el.className.match(/bg-\[#[0-9A-F]+\]/) || [''])[0] };
  });
});
console.log('iOS 弯钩尾巴:', JSON.stringify(iosTails));
t('② iOS 主题恢复小尾巴（组尾弯钩）', iosTails.length >= 1 && iosTails.every((x) => x.hasClip));
await page.screenshot({ path: '/tmp/render/v35-fixed-wx-ios.png' });
await backHome();

// ---- ③ QQ 默认主题 + 转账卡/红包尾巴 ----
await page.evaluate(() => {
  return new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['settings'], 'readwrite');
      tx.objectStore('settings').put({ key: 'bubbleStyle', value: { wx: { theme: 'default', kind: 'default' }, qq: { theme: 'default', kind: 'default' }, sms: { theme: 'default', kind: 'default' } } });
      tx.oncomplete = () => { db.close(); resolve('default'); };
    };
  });
});
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(14000);
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 700); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2500);
}
await openApp('QQ');
// QQ 登录（登录页可能加载较慢，等待输入框出现）
await page.locator('[data-testid="qq-login-account"]').waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
if ((await page.locator('[data-testid="qq-login-account"]').count()) > 0) {
  await page.locator('[data-testid="qq-login-account"]').fill('qq_v35');
  await page.locator('[data-testid="qq-login-password"]').fill('test123');
  await page.locator('[data-testid="qq-login-agree"]').click();
  await page.waitForTimeout(400);
  await page.locator('[data-testid="qq-login-submit"]').click();
  await page.waitForTimeout(5000);
}
// 打开小桃会话（精确点击会话行，避免误点联系人/主屏小部件）
for (const sel of ['[data-testid^="qq-session-"]', 'text=小桃']) {
  try {
    await page.locator(sel).first().click({ timeout: 4000, force: true });
    await page.waitForTimeout(3000);
    if ((await page.locator('[data-testid="qq-transfer-bubble"]').count()) > 0) break;
  } catch {}
}
await page.waitForTimeout(1800);

const qqAudit = await page.evaluate(() => {
  const out = {};
  const trCard = document.querySelector('[data-testid="qq-transfer-bubble"]');
  if (trCard) {
    const cr = trCard.getBoundingClientRect();
    const tail = [...trCard.querySelectorAll('span')].find((el) => String(el.className).includes('chat-card-tail'));
    if (tail) {
      const tr = tail.getBoundingClientRect();
      out.transfer = { cardLeft: Math.round(cr.left), tailLeft: Math.round(tr.left), tailW: Math.round(tr.width), tailH: Math.round(tr.height), visibleOutside: tr.left < cr.left - 2 };
    } else out.transfer = { tail: false };
  }
  const rpCard = document.querySelector('[data-testid="qq-rp-bubble"]');
  if (rpCard) {
    const cr = rpCard.getBoundingClientRect();
    const tail = [...rpCard.querySelectorAll('span')].find((el) => String(el.className).includes('chat-card-tail'));
    if (tail) {
      const tr = tail.getBoundingClientRect();
      out.redpacket = { visibleOutside: tr.left < cr.left - 2 };
    } else out.redpacket = { tail: false };
  }
  // QQ 行对齐
  const avatars = [...document.querySelectorAll('[data-testid="qq-peer-avatar"]')];
  out.rows = avatars.map((av) => {
    const avatarCol = av.closest('div');
    const row = avatarCol ? avatarCol.parentElement : null;
    if (!row) return null;
    const avRect = av.getBoundingClientRect();
    let main = null;
    for (const child of row.children) {
      if (child.contains(av)) continue;
      const r = child.getBoundingClientRect();
      if (r.height < 4) continue;
      main = child; break;
    }
    if (!main) return null;
    const mRect = main.getBoundingClientRect();
    return { rowClass: String(row.className).match(/items-(start|end)/)?.[0] || '?', delta: Math.round(mRect.top - avRect.top) };
  }).filter(Boolean);
  return out;
});
console.log('=== ③ QQ 审计 ===');
console.log(JSON.stringify(qqAudit));
t('③ QQ 转账卡尾巴露出卡外（不被裁）', qqAudit.transfer && qqAudit.transfer.visibleOutside === true);
t('③ QQ 红包卡尾巴露出卡外', qqAudit.redpacket && qqAudit.redpacket.visibleOutside === true);
t('③ QQ 行容器 items-start', (qqAudit.rows || []).every((r) => r.rowClass === 'items-start'));
await page.screenshot({ path: '/tmp/render/v35-fixed-qq-transfer.png' });

console.log(`\n结果: ${pass} pass / ${fail} fail`);
console.log('console errors:', errors.length ? errors.slice(0, 5) : 'none');
await browser.close();
process.exit(fail > 0 ? 1 : 0);
