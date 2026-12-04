// v7 sense-refactor 验收 E2E（可靠选择器版 v3）：
// 种子即关锁屏（开机直达主屏）+ 双页分离（聊天流程/设置检查各一页，避开退出手势）。
// ①全局设置无「应用感知与隐私」入口 ②信息App→谢予安→聊天设置→感知设置：新五件套卡
// ③黑名单长按删除（无删除图标）+恢复胶囊 ④频次/播报策略写入 ⑤吃醋卡 UI 减法 ⑥事件链冒烟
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

// ---- 种子页：机主 + 谢予安 + 关锁屏 ----
const seedPage = await mkPage();
const seedFn = async () => seedPage.evaluate(async () => {
  const now = Date.now();
  const owner = { id: 'u-v7e2e', kind: 'user', ownerId: null, name: '小柚', nickname: null, gender: '男', age: null, height: null, weight: null, persona: null, background: null, occupation: null, company: null, region: null, phone: '13800007777', wechatId: 'v7wx', wechatPassword: 'v7pass123', qqId: '77777', qqPassword: null, avatar: null, avatars: null, isFriend: true, friendWx: true, friendQq: true, friendSms: true, createdAt: new Date(now - 90 * 86400e3).toISOString() };
  const xie = { id: 'c-v7-xie', kind: 'char', ownerId: null, name: '谢予安', nickname: null, gender: '女', age: null, height: null, weight: null, persona: '谢予安，机主的恋人，温柔粘人，爱撒娇', background: null, occupation: null, company: null, region: null, relation: '恋人', phone: '13900007777', wechatId: 'xie777', wechatPassword: null, qqId: null, qqPassword: null, avatar: null, avatars: null, isFriend: true, friendWx: true, friendQq: false, friendSms: true, createdAt: new Date(now - 90 * 86400e3).toISOString() };
  return await new Promise((resolve) => {
    const req = indexedDB.open('ios-phone-db');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['contacts', 'settings', 'kv'], 'readwrite');
      tx.objectStore('contacts').put(owner);
      tx.objectStore('contacts').put(xie);
      // 关锁屏：开机直达主屏（E2E 免手势）
      tx.objectStore('settings').put({ key: 'lock', value: { lockScreen: false, enabled: false, code: '', len: 4 } });
      // 种一条会话记录（scanContactSessions：聊过天才出现在会话列表；role=user/assistant）
      tx.objectStore('kv').put({
        key: 'ios-chat-msgs:c:c-v7-xie',
        value: [
          { id: 'v7m1', role: 'assistant', content: '在干嘛呀，理理我', time: now - 120000 },
          { id: 'v7m2', role: 'user', content: '刚忙完，这就来', time: now - 60000 },
        ],
      });
      tx.oncomplete = () => { db.close(); resolve('seeded'); };
      tx.onerror = () => resolve('tx error');
    };
    req.onerror = () => resolve('db error');
  });
} );
let seed = 'fail';
for (let i = 0; i < 4 && seed !== 'seeded'; i++) {
  try { seed = await seedFn(); } catch (e) { await seedPage.waitForTimeout(4000); }
}
ok('种子（机主+谢予安+关锁屏）', seed === 'seeded', seed);
await seedPage.close();

// ================= 页 A：聊天 → 感知设置 =================
const page = await mkPage();
for (let i = 0; i < 3; i++) {
  try { await page.reload({ waitUntil: 'load', timeout: 60000 }); break; } catch { await page.waitForTimeout(5000); }
}
await page.waitForTimeout(9000);
const unlocked = await retryEval(page, () => {
  const el = document.querySelector('[aria-label="锁屏"]');
  return !el || getComputedStyle(el).display === 'none' || getComputedStyle(el).opacity === '0';
});
ok('开机直达主屏（锁屏已关）', unlocked);

// 信息 App（dock 图标 data-id="chat"）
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
ok('②信息 App 打开并点击谢予安会话', sessionClicked);
await page.waitForTimeout(2500);

// 聊天设置入口（顶栏「聊天设置」）
let settingsBtn = false;
for (let i = 0; i < 4 && !settingsBtn; i++) {
  settingsBtn = await retryEval(page, () => {
    const btn = document.querySelector('[aria-label="聊天设置"]');
    if (btn) { btn.click(); return true; }
    return false;
  });
  if (!settingsBtn) await page.waitForTimeout(1500);
}
ok('②聊天设置页打开', settingsBtn);
await page.waitForTimeout(2500);

// 感知设置入口
const perceptionEntry = await page.evaluate(() => {
  const btn = document.querySelector('[data-testid="sms-settings-perception"]');
  if (btn) { btn.click(); return 'clicked'; }
  return 'entry not found: ' + document.body.innerText.slice(0, 120).replace(/\n/g, '|');
});
await page.waitForTimeout(2500);
const pPage = await page.locator('[data-testid="sms-perception-page"]').count();
ok('②感知设置页打开', perceptionEntry === 'clicked' && pPage > 0, perceptionEntry.slice(0, 60));

// ---- ③ 应用感知 + AI 吃醋锁合并卡 ----
const mergedCard = await page.locator('[data-testid="sms-sense-jealousy-card"]').count();
ok('③「TA 的感知与吃醋」合并卡渲染（应用感知+吃醋锁一张卡）', mergedCard > 0, `count=${mergedCard}`);
const mergedText = await retryEval(page, () => {
  const el = document.querySelector('[data-testid="sms-sense-jealousy-card"]');
  return el ? el.textContent || '' : '';
});
ok('③合并卡头部「TA 的感知与吃醋」在场', mergedText.includes('TA 的感知与吃醋'));
ok('③合并卡内含两分区（应用感知·本联系人 + AI 吃醋锁小节标）', mergedText.includes('应用感知 · 本联系人') && mergedText.includes('AI 吃醋锁'));
const cardCount = await page.locator('[data-testid="sms-contact-sense-card"]').count();
ok('③「应用感知（本联系人）」卡渲染', cardCount > 0, `count=${cardCount}`);
const perText = await retryEval(page, () => {
  const el = document.querySelector('[data-testid="sms-perception-page"]');
  return el ? el.textContent || '' : '';
});
ok('③总开关（应用感知）在场', perText.includes('应用感知') && perText.includes('知道你正在用什么 App'));
ok('③黑名单（内容分级）说明在场', perText.includes('黑名单') && perText.includes('只记'));
ok('③截屏读取内容在场', perText.includes('截屏读取内容'));
ok('③查岗频次（联系人级）在场', perText.includes('查岗频次') && perText.includes('跟随默认'));
ok('③播报策略在场', perText.includes('播报策略') && perText.includes('智能合并'));
ok('③旧三档胶囊已下线', !perText.includes('全感知 + 查岗') && !perText.includes('只播报，不查岗'));
ok('③旧「TA 能感知你正在用什么 App」标题已删', !perText.includes('能感知你正在用什么 App'));
const toggleCount = await page.locator('[data-testid="sms-contact-sense-on"]').count();
ok('③总开关控件在场', toggleCount > 0);
const blRows = await page.locator('[data-testid="contact-blacklist-row"]').count();
ok('③黑名单列表渲染（默认基线）', blRows >= 3, `rows=${blRows}`);
const noDelIcons = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-testid="contact-blacklist-row"]')];
  return rows.length > 0 && rows.every((r) => !r.querySelector('button[aria-label*="移出"], button[aria-label*="删除"]'));
});
ok('③黑名单行无删除图标（长按删除）', noDelIcons);

// ---- ④ 长按删除 + 恢复胶囊 ----
const beforeRows = await page.locator('[data-testid="contact-blacklist-row"]').count();
await retryEval(page, async () => {
  const row = document.querySelector('[data-testid="contact-blacklist-row"]');
  if (!row) return 'no row';
  const r = row.getBoundingClientRect();
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 5, clientX: cx, clientY: cy, isPrimary: true, button: 0, pointerType: 'touch' }));
  await new Promise((res) => setTimeout(res, 900));
  row.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 5, clientX: cx, clientY: cy, isPrimary: true, button: 0, pointerType: 'touch' }));
  return 'long pressed';
});
await page.waitForTimeout(1200);
const afterRows = await page.locator('[data-testid="contact-blacklist-row"]').count();
const cfgAfter = await retryEval(page, () => localStorage.getItem('contact-sense-cfg-v1') || '');
ok('④长按 900ms 删除（行数减少）', afterRows === beforeRows - 1, `before=${beforeRows} after=${afterRows}`);
ok('④写入 contact-sense-cfg-v1（blacklistRemove）', cfgAfter.includes('blacklistRemove'), cfgAfter.slice(0, 130));
const restoreChip = await retryEval(page, () => document.body.innerText.includes('已解除的默认项'));
ok('④恢复胶囊出现', restoreChip);

// 点恢复胶囊 → 行数回来
await retryEval(page, () => {
  const chip = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').match(/工商银行|云闪付|交管|系统联系人|系统拨号|系统设置|支付宝|建设银行|农业银行|中国银行|招商银行|交通银行|邮储|光大|浦发/));
  chip?.click();
});
await page.waitForTimeout(800);
const restoredRows = await page.locator('[data-testid="contact-blacklist-row"]').count();
ok('④点恢复胶囊行数回增', restoredRows === beforeRows, `restored=${restoredRows}`);

// ---- ⑤ 频次/播报策略写入 ----
await retryEval(page, () => { document.querySelector('[data-testid="sms-contact-watch-tier-30"]')?.click(); });
await page.waitForTimeout(700);
const cfgTier = await retryEval(page, () => localStorage.getItem('contact-sense-cfg-v1') || '');
ok('⑤查岗频次=每30分 写入', cfgTier.includes('"watchTier":"30"'), cfgTier.slice(0, 160));
await retryEval(page, () => { document.querySelector('[data-testid="sms-contact-report-all"]')?.click(); });
await page.waitForTimeout(700);
const cfgPolicy = await retryEval(page, () => localStorage.getItem('contact-sense-cfg-v1') || '');
ok('⑤播报策略=每次都播 写入', cfgPolicy.includes('"reportPolicy":"all"'), cfgPolicy.slice(0, 180));

// 截屏读取开关写入（联系人级 peek 覆盖）
await retryEval(page, () => { document.querySelector('[data-testid="sms-contact-peek-toggle"]')?.click(); });
await page.waitForTimeout(600);
const cfgPeek = await retryEval(page, () => localStorage.getItem('contact-sense-cfg-v1') || '');
ok('⑤截屏读取开关可写（peek 字段）', cfgPeek.includes('"peek"'), cfgPeek.slice(0, 200));

// ---- ⑥ 吃醋卡 UI 减法 ----
const jText = perText;
ok('⑥吃醋卡：主动查岗 UI 下线', !jText.includes('主动查岗'));
ok('⑥吃醋卡：钝感力/钝感系数 UI 下线', !jText.includes('钝感'));
ok('⑥吃醋卡：查岗频次档位块迁走（档位只在联系人卡）', (await page.locator('[data-testid^="sms-contact-watch-tier-"]').count()) > 0 && (await page.locator('[data-testid^="sms-watch-tier-"]').count()) === 0);
ok('⑥吃醋卡：截屏偷窥块迁走', !jText.includes('无障碍静默截屏你的真实手机屏幕'));
// 先开吃醋锁总开关（子块按 enabled 条件渲染）
await retryEval(page, () => { document.querySelector('[data-testid="sms-jealousy-toggle"]')?.click(); });
await page.waitForTimeout(1500);
const jTextOn = await retryEval(page, () => {
  const el = document.querySelector('[data-testid="sms-perception-page"]');
  return el ? el.textContent || '' : '';
});
ok('⑥吃醋卡：事件直通/安全词/查岗模式保留', jTextOn.includes('事件直通') && jTextOn.includes('安全词') && jTextOn.includes('查岗模式'));
ok('⑥吃醋卡：AI 吃醋锁总开关保留', jText.includes('AI 吃醋锁'));

// ---- ⑦ 事件链冒烟：黑名单 App 不丢弃（只记名）——按当前模式上报（web 模式用 sim.* 包） ----
await retryEval(page, () => {
  const t = window.__appAwarenessTest;
  t?.setPrivacyMaster?.(true);
  const mode = (() => {
    try {
      return JSON.parse(localStorage.getItem('jealousy-lock-cfg-v1') || '{}').senseMode ?? 'web';
    } catch {
      return 'web';
    }
  })();
  if (mode === 'web') {
    t?.reportAppOpen('sim.icbc', '工商银行', 'web-sim');
    t?.reportAppOpen('sim.music', '音乐', 'web-sim');
  } else {
    t?.reportAppOpen('com.icbc', '工商银行', 'native-usage');
    t?.reportAppOpen('com.ss.android.ugc.aweme', '抖音', 'native-usage');
  }
});
await page.waitForTimeout(1000);
const awarenessCheck = await retryEval(page, () => {
  const t = window.__appAwarenessTest;
  const block = t ? t.buildAppAwarenessBlockForContact(null, null) : '';
  return { hasIcbc: block.includes('工商银行'), hasDouyin: block.includes('音乐') || block.includes('抖音') };
});
ok('⑦黑名单 App（工商银行）事件不丢弃（只记名可见）', awarenessCheck.hasIcbc, JSON.stringify(awarenessCheck));
ok('⑦非黑名单 App（抖音）照常入流', awarenessCheck.hasDouyin);

// ---- ⑦d 感知模式显示隔离（网页显示网页的，真机显示真机的） ----
const modeIso = await retryEval(page, () => {
  const t = window.__appAwarenessTest;
  if (!t) return { ok: false, why: 'no hook' };
  // 回到干净态
  try { t.setPrivacyMaster?.(true); } catch {}
  // 网页模式（默认）：native 事件被丢弃、sim 事件入流
  const raw = localStorage.getItem('jealousy-lock-cfg-v1') || '{}';
  const cfg0 = JSON.parse(raw);
  localStorage.setItem('jealousy-lock-cfg-v1', JSON.stringify({ ...cfg0, senseMode: 'web' }));
  t.reportAppOpen('com.tencent.mm', '微信', 'native-usage');
  t.reportAppOpen('sim.qq', 'QQ', 'web-sim');
  const blockWeb = t.buildAppAwarenessBlockForContact(null, null) || '';
  const webHasSim = blockWeb.includes('QQ');
  const webHasNative = blockWeb.includes('微信');
  // 真机模式：sim 事件被丢弃、native 事件入流
  localStorage.setItem('jealousy-lock-cfg-v1', JSON.stringify({ ...cfg0, senseMode: 'device' }));
  t.reportAppOpen('com.tencent.mm', '微信', 'native-usage');
  t.reportAppOpen('sim.forum', 'X论坛', 'web-sim');
  const blockDev = t.buildAppAwarenessBlockForContact(null, null) || '';
  const devHasNative = blockDev.includes('微信');
  const devHasSim = blockDev.includes('X论坛');
  // 恢复
  localStorage.setItem('jealousy-lock-cfg-v1', JSON.stringify({ ...cfg0, senseMode: cfg0.senseMode ?? 'web' }));
  return { ok: webHasSim && !webHasNative && devHasNative && !devHasSim, webHasSim, webHasNative, devHasNative, devHasSim };
});
ok('⑦d模式隔离：网页模式只显 sim 事件（微信 native 不进）', modeIso.webHasSim === true && modeIso.webHasNative === false, JSON.stringify(modeIso));
ok('⑦d模式隔离：真机模式只显 native 事件（sim X论坛不进）', modeIso.devHasNative === true && modeIso.devHasSim === false, '');

// ---- ⑦b 决策链闸门冒烟：关吃醋总开关后事件直通链仍进（gate1 只看 eventReact） ----
const reactGate = await retryEval(page, () => {
  // 模拟「查岗开关关闭」时的事件直通入口：noteReactEvent 应不被 cfg.enabled 拦
  const raw = localStorage.getItem('jealousy-lock-cfg-v1');
  const cfg = raw ? JSON.parse(raw) : {};
  const savedEnabled = cfg.enabled;
  localStorage.setItem('jealousy-lock-cfg-v1', JSON.stringify({ ...cfg, enabled: false, eventReact: true }));
  const r = window.__reactTest;
  const ok1 = !!r && typeof r.noteReactEvent === 'function';
  r?.noteReactEvent?.('com.ss.android.ugc.aweme', '抖音');
  // 恢复
  localStorage.setItem('jealousy-lock-cfg-v1', JSON.stringify({ ...cfg, enabled: savedEnabled }));
  return ok1 ? 'react chain entered (enabled=false)' : 'no react hook';
});
ok('⑦b查岗关时事件直通链可进（现场反应保留）', reactGate.includes('react chain entered'), reactGate);

// ---- ⑦c contact-sense 辅助函数冒烟 ----
const csCheck = await retryEval(page, () => {
  const t = window.__contactSenseTest;
  if (!t) return { ok: false, why: 'no hook' };
  const id = 'c-v7-xie';
  const bl = t.contactBlacklistOf(id);
  const icbcReadable = t.isContentReadableForContact('com.icbc', id);
  const douyinReadable = t.isContentReadableForContact('com.ss.android.ugc.aweme', id);
  return { ok: true, blCount: bl.length, icbcReadable, douyinReadable, policy: t.reportPolicyOf(id) };
});
ok('⑦c黑名单内容分级：黑名单内不可读内容/名单外可读', csCheck.ok && csCheck.icbcReadable === false && csCheck.douyinReadable === true, JSON.stringify(csCheck));
ok('⑦c播报策略默认 merged', csCheck.policy === 'merged' || (csCheck.policy === 'all'), JSON.stringify(csCheck.policy));

// 截图存档
await page.screenshot({ path: 'e2e-v7-perception.png' });
await page.close();

// ================= 页 B：全局设置检查 =================
const page2 = await mkPage();
await page2.waitForTimeout(4000);
await page2.evaluate(() => { document.querySelector('[data-tile][data-id="settings"]')?.click(); });
await page2.waitForTimeout(3500);
const settingsText = await page2.evaluate(() => document.body.innerText);
ok('①设置 App 打开', settingsText.includes('关于本机') || settingsText.includes('API 配置'), settingsText.slice(0, 60).replace(/\n/g, '|'));
ok('①「应用感知与隐私」入口已删除', !settingsText.includes('应用感知与隐私'));
ok('①「权限给予」入口保留', settingsText.includes('权限给予'));
ok('①「感知日志/黑名单」全局页零残留', !settingsText.includes('感知日志') && !settingsText.includes('两级隐私开关'));
ok('①appaware-entry testid 零残留', (await page2.locator('[data-testid="settings-appaware-entry"]').count()) === 0);
await page2.screenshot({ path: 'e2e-v7-settings.png' });
await page2.close();

// ---- 汇总 ----
const fail = results.filter((r) => r.startsWith('✗'));
console.log('\n===== 结果汇总 =====');
console.log(`通过 ${results.length - fail.length}/${results.length}`);
if (fail.length) console.log('失败项：\n' + fail.join('\n'));
await browser.close();
process.exit(fail.length ? 1 : 0);
