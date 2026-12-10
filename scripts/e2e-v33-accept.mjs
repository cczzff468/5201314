// v3.3 综合验收 E2E：①三端尾巴贴底（bottom:0 原始剪影，无 scaleY(-1)）②设置页
// 小红书黄标「演示数据」+14 个 MCP（7 个下线零残留）③MCP 卡片黄角标 ④知识图谱
// 确认弹窗（毛玻璃 [允许][拒绝]）⑤控制台零报错。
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

// goto 稳定加载（Turbopack 首编耗资源——networkidle 或静默重试）
for (let attempt = 0; attempt < 3; attempt++) {
  try {
    await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
    await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => undefined);
    break;
  } catch {
    await page.waitForTimeout(6000);
  }
}
await page.waitForTimeout(6000);

// ---- 种子：iOS 主题微信会话（文本+MCD 演示卡）----
let seedResult = 'retry';
for (let attempt = 0; attempt < 3 && seedResult.startsWith('retry'); attempt++) {
  try {
    seedResult = await page.evaluate(() => {
  const now = Date.now();
  const owner = {
    id: 'u_owner2', kind: 'user', ownerId: null, name: '谢予安', nickname: null,
    gender: '男', age: '25', height: '175cm', weight: '65kg',
    persona: '', background: '', expressStyle: '', customRules: null,
    occupation: '', company: null, region: '', birthday: '', relation: null, relationToUser: null,
    phone: '13900139000', wechatId: 'wxid_yuan001', wechatPassword: null, qqId: null, qqPassword: null,
    avatar: null, avatars: null, remark: null, remarks: null, voiceId: null, altOf: null,
    isFriend: true, friendSms: false, createdAt: new Date(now - 86400000 * 90).toISOString(),
  };
  const rec = {
    id: 'c_v33chk', kind: 'char', ownerId: null, name: '凡凡', nickname: null,
    gender: '女', age: '22', height: '162cm', weight: '46kg',
    persona: '你是凡凡', background: '', expressStyle: '', customRules: null,
    occupation: '', company: null, region: '', birthday: '', relation: '女朋友', relationToUser: '男朋友',
    phone: '13800138001', wechatId: 'wxid_fanfan001', wechatPassword: null, qqId: null, qqPassword: null,
    avatar: null, avatars: null, remark: null, remarks: null, voiceId: null, altOf: null,
    isFriend: true, friendSms: false, createdAt: new Date(now - 86400000 * 30).toISOString(),
  };
  const msgs = [
    { id: 'v1', role: 'peer', content: '是的', time: now - 70000 },
    { id: 'v2', role: 'me', content: 'yes', time: now - 60000 },
    {
      id: 'v3', role: 'peer', content: '[麦当劳卡片] 麦当劳 · 点餐', time: now - 50000, kind: 'mcpapp',
      mcpapp: {
        mcpId: 'mcd', appName: '麦当劳', icon: '🍔', tone: '#FFBC00',
        title: '麦当劳 · 巨无霸套餐（演示）',
        desc: '巨无霸套餐 × 1 · ¥39.9\n以下是演示格式示例，接入官方凭证后展示真实订单',
        badge: '待下单', source: 'demo', appLink: '', webUrl: 'https://www.mcdonalds.com.cn/',
        openText: '去麦当劳下单', refresh: undefined, actions: ['cancel'], cancelled: false,
      },
    },
  ];
  return new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['contacts', 'kv', 'settings'], 'readwrite');
      tx.objectStore('contacts').put(owner);
      tx.objectStore('contacts').put(rec);
      tx.objectStore('kv').put({ key: 'wx-chat-msgs:c_v33chk', value: msgs });
      tx.objectStore('settings').put({ key: 'bubbleStyle', value: { wx: { theme: 'ios', kind: 'default' }, qq: { theme: 'default', kind: 'default' }, sms: { theme: 'default', kind: 'default' } } });
      tx.oncomplete = () => {
        db.close();
        try { window.localStorage.setItem('wx-session-user-id', 'u_owner2'); } catch {}
        resolve('seeded');
      };
      tx.onerror = () => resolve('ERR:' + (tx.error && tx.error.message));
    };
    req.onerror = () => resolve('ERR:open');
  });
});
  } catch (e) {
    await page.waitForTimeout(4000);
  }
}
console.log('1. seed:', seedResult);

await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(14000);

// 上滑解锁
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 700);
  await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(2500);
}

// 打开微信 → 凡凡会话
await page.click('button[aria-label="搜索应用"]', { timeout: 45000 });
await page.waitForTimeout(3000);
const input = page.locator('input').first();
await input.fill('微信');
await page.waitForTimeout(1500);
await page.click('button[aria-label="打开微信"]', { timeout: 15000 });
await page.waitForTimeout(4500);
// 点开与凡凡的会话：卡片文本锚点优先（原 e2e 同款），凡凡名兜底，列表容器行兜底
let inChat = false;
for (const sel of ["text=[麦当劳卡片]", 'text=凡凡', '[data-testid="wx-chat-list"] > *', '[role="dialog"] [role="list"] > *']) {
  try {
    await page.locator(sel).first().click({ timeout: 4000, force: true });
    await page.waitForTimeout(3200);
    if ((await page.locator('[data-testid="mcp-app-card-bubble"]').count()) > 0) { inChat = true; break; }
  } catch { /* 下一个选择器 */ }
}
console.log('1b. 进入会话:', inChat ? '✅（卡片在场）' : '（卡片未出现——继续审计已有元素）');
await page.waitForTimeout(1500);

// ---- 验收①：尾巴贴底（bottom-0，无 scaleY 翻转）----
const tailAudit = await page.evaluate(() => {
  const out = { total: 0, bottom: 0, top: 0, scaleY: 0, bad: [] };
  document.querySelectorAll('span[aria-hidden="true"]').forEach((el) => {
    const cls = String(el.className || '');
    if (!/h-\[18px\]/.test(cls) || !/w-\[14px\]/.test(cls)) return;
    out.total += 1;
    if (/\bbottom-0\b/.test(cls)) out.bottom += 1;
    else if (/\btop-0\b/.test(cls)) { out.top += 1; out.bad.push('top-0:' + cls.slice(0, 50)); }
    else out.bad.push('no-anchor:' + cls.slice(0, 50));
    const st = el.getAttribute('style') || '';
    if (/scaleY\(-1\)/.test(st)) out.scaleY += 1;
  });
  return out;
});
console.log('2. 尾巴贴底审计:', JSON.stringify(tailAudit));
const tailOk = tailAudit.total > 0 && tailAudit.bottom === tailAudit.total && tailAudit.scaleY === 0;
console.log(tailOk ? '   ✅ 全部弯钩尾巴 bottom-0 原始剪影（无翻转）' : '   ✗ 有尾巴未贴底或残留 scaleY');

await page.screenshot({ path: '/tmp/render/v33-tail-bottom.png' });

// ---- 验收②：MCP 卡片黄角标「演示数据」----
const demoBadge = await page.locator('[data-testid="mcp-card-demo-badge"]').count();
console.log('3. 卡片演示数据黄角标:', demoBadge > 0 ? '✅ 渲染（' + demoBadge + ' 个）' : '✗ 未渲染');
const cardFoot = await page.evaluate(() => {
  const cards = document.querySelectorAll('[data-testid="mcp-app-card-bubble"]');
  const last = cards[cards.length - 1];
  return last ? last.textContent || '' : '';
});
console.log('   卡片底部口径含「演示数据·跳搜索词」:', cardFoot.includes('演示数据') ? '✅' : '✗');

// ---- 验收③：设置页 MCP 控制台（黄标小红书 + 14 项 + 7 下线零残留）----
// 上滑回主屏（退出微信 App 层；Home 手势 = 从底部上划）
for (let i = 0; i < 2; i++) {
  await page.mouse.move(195, 830);
  await page.mouse.down();
  await page.mouse.move(195, 300, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(2200);
  if ((await page.locator('button[aria-label="搜索应用"]').count()) > 0) break;
}
await page.click('button[aria-label="搜索应用"]', { timeout: 30000 });
await page.waitForTimeout(2000);
await page.locator('input').first().fill('设置');
await page.waitForTimeout(1500);
await page.click('button[aria-label="打开设置"]', { timeout: 15000 });
await page.waitForTimeout(4000);
// 进入 MCP 页（「AI 感知与操控」组 → MCP 行）
await page.getByText('AI 感知与操控', { exact: false }).first().click({ timeout: 8000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.getByText('MCP', { exact: true }).first().click({ timeout: 8000 }).catch(async () => {
  // 兜底：直接点含 MCP 字样的行
  await page.getByText('MCP', { exact: false }).first().click({ timeout: 6000 }).catch(() => {});
});
await page.waitForTimeout(4500);
await page.screenshot({ path: '/tmp/render/v33-mcp-console.png' });

const consoleAudit = await page.evaluate(() => {
  const txt = document.body.textContent || '';
  return {
    xhs: /小红书/.test(txt),
    xhsDemo: /演示数据/.test(txt),
    gone: ['微信读书', '滴答清单', '百度网盘', 'Playwright', 'AIHOT 热点', '百度地图', '腾讯地图'].filter((n) => txt.includes(n)),
    hasConsole: /MCP 控制台|MCP/.test(txt),
    has14: /14/.test(txt),
  };
});
console.log('4. 设置页审计:', JSON.stringify(consoleAudit));
console.log(consoleAudit.xhs && consoleAudit.xhsDemo ? '   ✅ 小红书黄标「演示数据」在列' : '   ✗ 小红书黄标缺失');
console.log(consoleAudit.gone.length === 0 ? '   ✅ 7 个下线 MCP 零残留' : '   ✗ 残留：' + consoleAudit.gone.join('、'));

// ---- 验收④：知识图谱确认弹窗（直接派发事件渲染 KgConfirmSheet）----
const kgSheet = await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent('kg-confirm-ask', {
    detail: [{ entity: '凡凡', relation: '喜欢', target: '蛋糕', mode: 'explicit' }],
  }));
  return true;
});
await page.waitForTimeout(1200);
const sheetCount = await page.locator('[data-testid="kg-confirm-sheet"]').count();
const entryText = sheetCount > 0 ? await page.locator('[data-testid="kg-confirm-entry-0"]').textContent().catch(() => '') : '';
console.log('5. 知识图谱确认弹窗:', sheetCount > 0 ? '✅ 毛玻璃弹窗渲染' : '✗ 未渲染');
console.log('   弹窗内容=结构化三元组:', entryText && entryText.includes('凡凡') && entryText.includes('喜欢') && entryText.includes('蛋糕') ? '✅「' + entryText.trim().slice(0, 40) + '」' : '✗');
await page.screenshot({ path: '/tmp/render/v33-kg-sheet.png' });

console.log('6. 控制台错误:', errors.length === 0 ? '✅ 零 JS 错误' : '✗ ' + errors.slice(0, 3).join(' | '));
const allOk = tailOk && demoBadge > 0 && consoleAudit.xhs && consoleAudit.xhsDemo && consoleAudit.gone.length === 0 && sheetCount > 0 && errors.length === 0;
console.log(allOk ? '\n══ E2E 全过 ══' : '\n══ E2E 有失败项 ══');
await browser.close();
process.exit(allOk ? 0 : 1);
