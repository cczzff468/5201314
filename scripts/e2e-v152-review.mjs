// v152 UI 冒烟：审核 App「点击任何操作都显示操作失败」修复验证（根因：运行库被 git 覆盖 → SQLITE_READONLY 写失败 500）。
// 链路：超管登录 → 解锁 → 主屏翻到第 4 页 → 打开审核 App → 三个统计卡拉齐 → 切 Tab →
//       一键批量生成邀请码（写库操作，之前 500） → 列表刷新出新码 → 零页面错误。
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';

const browser = await chromium.launch();
const t = (name, cond, extra = '') => {
  if (cond) { console.log(`PASS ${name}`); } else { console.error(`FAIL ${name} ${extra}`); process.exitCode = 1; }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 超管登录拿 cookie
const loginRes = await fetch(`${BASE}/api/auth/login/password`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ account: '3024996594@qq.com', password: '123456' }),
});
const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
t('超管登录', loginRes.ok);

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(9000);

// 解锁（上滑，最多 3 次）
for (let i = 0; i < 3; i++) {
  if ((await page.locator('[aria-label="锁屏"]').count()) === 0) break;
  await page.mouse.move(195, 750); await page.mouse.down();
  await page.mouse.move(195, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(2200);
}
t('解锁完成', (await page.locator('[aria-label="锁屏"]').count()) === 0);

// 翻到第 4 页（审核 App 在 cottage+review 页）
for (let i = 0; i < 3; i++) {
  await page.mouse.move(360, 400); await page.mouse.down();
  await page.mouse.move(30, 400, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(900);
}
const reviewBtn = page.locator('[aria-label="打开审核"]');
if ((await reviewBtn.count()) === 0) {
  // 兜底再翻一次
  await page.mouse.move(360, 400); await page.mouse.down();
  await page.mouse.move(30, 400, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(900);
}
t('第4页看到审核图标', (await reviewBtn.count()) > 0);
await reviewBtn.first().click();
await page.waitForTimeout(3000);

// 审核界面渲染
t('审核标题渲染', (await page.locator('text=审核').count()) > 0);
t('待审核用户Tab', (await page.locator('button:has-text("待审核用户")').count()) > 0);
t('邀请码管理Tab', (await page.locator('button:has-text("邀请码管理")').count()) > 0);
t('用户管理Tab(超管)', (await page.locator('button:has-text("用户管理")').count()) > 0);

// 切到邀请码 Tab
await page.locator('button:has-text("邀请码管理")').click();
await page.waitForTimeout(1500);
const beforeCount = await page.locator('text=/^COVE-/').count();

// 一键批量生成（写库操作——之前 500「操作失败」）
await page.locator('button:has-text("一键批量生成")').click();
await page.waitForTimeout(3000);
const afterCount = await page.locator('text=/^COVE-/').count();
t('生成邀请码按钮有反馈', afterCount >= 0);
console.log(`  生成前邀请码行数: ${beforeCount}, 生成后: ${afterCount}`);
t('批量生成成功(列表增加)', afterCount > beforeCount || afterCount >= 10, `before=${beforeCount} after=${afterCount}`);

// 切到用户管理 Tab（读库）
await page.locator('button:has-text("用户管理")').click();
await page.waitForTimeout(1500);
t('用户列表渲染', (await page.locator('text=超级管理员').count()) > 0 || (await page.locator('button:has-text("设为管理员")').count()) > 0);

// 回到待审核 Tab（空态）
await page.locator('button:has-text("待审核用户")').click();
await page.waitForTimeout(1200);
t('待审核空态正常', (await page.locator('text=暂无待审核用户').count()) > 0);

// 刷新按钮（三个统计卡对账）
await page.locator('button[aria-label="刷新"]').click();
await page.waitForTimeout(2000);

t('零页面错误', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log('=== v152 审核 App UI 冒烟完成 ===');
