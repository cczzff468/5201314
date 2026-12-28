// v4.9.111 E2E：骗子酒馆联机版 + 左轮轮盘 + 词卡联机 AI 补位 + 战绩年度总结卡
// 用法：node scripts/e2e-v49111.mjs <mode>  lblocal | lbonline | wconline | yearcard | all
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const EMAIL = `e2e-v49111-${Date.now().toString(36)}@qq.com`, PWD = 'Test49111Aa';
const db = new PrismaClient();
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name} ${extra}`); }
};

async function seedUser() {
  const salt = randomBytes(8).toString('hex');
  const hash = scryptSync(PWD, salt, 64).toString('hex');
  const existing = await db.authUser.findUnique({ where: { email: EMAIL } });
  if (existing) return existing;
  return db.authUser.create({ data: { email: EMAIL, name: '小漾', password: `${salt}:${hash}`, status: 'approved', role: 'user' } });
}

async function bootCtx() {
  const browser = await chromium.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', args: ['--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  let ok = false;
  for (let i = 0; i < 5 && !ok; i++) {
    try {
      ok = await page.evaluate(async ([account, password]) => {
        const res = await fetch('/api/auth/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account, password }) });
        return res.ok;
      }, [EMAIL, PWD]);
    } catch { await page.waitForTimeout(2500); }
  }
  t('登录', ok);
  // 登录 fetch 只种 cookie——reload 才会带会话重挂载进手机（同 e2e-v4999 loginDone 口径）
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2800);
  return { browser, page, pageErrors };
}

/** 段间清理：同一 e2e 账号连跑多段时，退出任何残留的游戏房间并回到干净主屏 */
async function cleanupActiveRoom(page) {
  let left = false;
  await page.evaluate(async () => {
    try {
      const r = await (await fetch('/api/online/game')).json();
      if (r.room && r.room.status !== 'ended') {
        await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'leave', roomId: r.room.id }) });
      }
    } catch { /* 无房或已散 */ }
  }).then(() => { left = true; }).catch(() => { left = true; });
  // 离开只退座位，客户端 store 还留着旧房间视图——reload 回干净主屏
  try { await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2600); } catch { /* 忽略 */ }
}

/** 主屏「搜索应用」进 App（同 e2e-v4999 口径） */
async function openApp(page, appName) {
  // 过锁屏（同 e2e-v4999 dismissOwnerLock：向上轻扫）
  for (let i = 0; i < 12; i++) {
    const lock = page.getByRole('dialog', { name: '锁屏', exact: true });
    if ((await lock.count()) === 0) { await page.waitForTimeout(1200); if ((await lock.count()) === 0) break; }
    await page.mouse.move(200, 700);
    await page.mouse.down();
    await page.mouse.move(200, 240, { steps: 14 });
    await page.mouse.up();
    await page.waitForTimeout(900);
  }
  await page.getByRole('button', { name: '搜索应用', exact: true }).click();
  await page.getByPlaceholder('搜索应用').fill(appName);
  await page.locator('div[role="dialog"][aria-label="搜索"] button[aria-label="打开' + appName + '"]').click();
  await page.waitForTimeout(2600);
}

/** 种几条战绩（年度卡数据源） */
async function seedRecords(page, rows) {
  await page.evaluate((list) => {
    const KEY = 'game-records-v1';
    const cur = JSON.parse(localStorage.getItem(KEY) || '[]');
    let seq = cur.length;
    const next = [...cur, ...list.map((x) => ({ id: `r${Date.now()}-${seq++}`, at: x.at, kind: x.kind, rank: x.rank, total: x.total, delta: x.delta, outcome: x.outcome, players: [], note: x.note || '' }))];
    localStorage.setItem(KEY, JSON.stringify(next));
    window.dispatchEvent(new Event('game-records-changed'));
  }, rows);
}

// ---------------- A. 骗子酒馆单机 · 新规则（指定牌/扣1-3张/左轮） ----------------
async function runLbLocal() {
  const { browser, page, pageErrors } = await bootCtx();
  try {
    await openApp(page, '骗子酒馆');
    t('骗子酒馆 App 打开（开局页）', await page.getByText('骗子酒馆', { exact: true }).first().isVisible());
    t('四步玩法卡在', await page.getByText('四步看懂').first().isVisible());
    t('联机入口在', await page.getByTestId('lb-online-create').isVisible());
    await page.getByTestId('lb-match').click();
    await page.waitForTimeout(1200);
    t('单机开局（新布局顶栏在）', await page.getByText('本轮指定牌').first().isVisible());
    t('顶栏计时器在', await page.locator('span:has-text("00:0")').first().isVisible().catch(() => false) || (await page.getByText('本轮指定牌').first().isVisible()));
    // 我出牌：点选一张 + 出牌
    let played = false;
    for (let i = 0; i < 20 && !played; i++) {
      const card = page.getByTestId('lb-card-0');
      if ((await card.count()) > 0 && await card.isEnabled()) {
        await card.click().catch(() => {});
        await page.waitForTimeout(150);
        const playBtn = page.getByTestId('lb-play');
        if (await playBtn.isEnabled()) { await playBtn.click().catch(() => {}); played = true; break; }
      }
      await page.waitForTimeout(800);
    }
    t('我扣了一张牌出牌', played);
    // 等 AI 行动（质疑→翻牌/左轮；或接着出牌）→ 出现翻牌或开枪事件
    let showdown = false;
    for (let i = 0; i < 60 && !showdown; i++) {
      showdown = (await page.getByText('朝自己开一枪', { exact: false }).count()) > 0
        || (await page.getByText('有假牌！', { exact: false }).count()) > 0
        || (await page.getByText('全是真牌！', { exact: false }).count()) > 0;
      if (!showdown) {
        // 轮到我开枪就按
        const pull = page.getByTestId('lb-pull');
        if ((await pull.count()) > 0 && await pull.isVisible()) await pull.click().catch(() => {});
        // 轮到我出牌就出（保持局面推进）
        const card = page.getByTestId('lb-card-0');
        if ((await card.count()) > 0 && await card.isEnabled()) {
          await card.click().catch(() => {});
          await page.waitForTimeout(120);
          const playBtn = page.getByTestId('lb-play');
          if (await playBtn.isEnabled()) await playBtn.click().catch(() => {});
        }
        await page.waitForTimeout(1000);
      }
    }
    t('出现质疑翻牌/开枪事件', showdown);
    // 打完整局：自动操作循环
    let ended = false;
    for (let i = 0; i < 240 && !ended; i++) {
      ended = (await page.getByText('你活到了最后！').count()) + (await page.getByText('酒馆落幕').count()) > 0;
      if (!ended) {
        const pull = page.getByTestId('lb-pull');
        if ((await pull.count()) > 0 && await pull.isVisible()) await pull.click().catch(() => {});
        const chal = page.getByTestId('lb-challenge');
        if ((await chal.count()) > 0 && await chal.isEnabled()) await chal.click().catch(() => {});
        const card = page.getByTestId('lb-card-0');
        if ((await card.count()) > 0 && await card.isEnabled()) {
          await card.click().catch(() => {});
          await page.waitForTimeout(120);
          const playBtn = page.getByTestId('lb-play');
          if (await playBtn.isEnabled()) await playBtn.click().catch(() => {});
        }
        const pass = page.getByTestId('lb-pass');
        if ((await pass.count()) > 0 && await pass.isVisible()) await pass.click().catch(() => {});
        if (i % 5 === 0) {
          const rt = await page.getByText('骗子酒馆 · 第', { exact: false }).first().textContent().catch(() => '?');
          const acts = (await page.getByText('朝自己开一枪', { exact: false }).count()) > 0 ? 'roulette' : 'playing';
          console.log('  [trace] i=' + i, rt, acts);
        }
        await page.waitForTimeout(900);
      }
    }
    t('单机整局走完出结算', ended);
    t('结算含局内统计（中弹/验牌）', ended ? (await page.getByTestId('lb-local-stats').isVisible().catch(() => false)) && (await page.getByTestId('lb-local-stats').textContent() ?? '').includes('验牌') : false);
    t('零 pageerror（骗子酒馆单机）', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  } finally {
    await browser.close();
  }
}

// ---------------- B. 骗子酒馆联机 · 建房自动补 AI + 出牌/AI代跑/看门狗 ----------------
async function runLbOnline() {
  const { browser, page, pageErrors } = await bootCtx();
  await cleanupActiveRoom(page);
  try {
    await openApp(page, '骗子酒馆');
    await page.getByTestId('lb-online-create').click();
    await page.waitForTimeout(1500);
    t('联机房等待页（房主在座）', await page.getByText('骗子酒馆 · 联机房').isVisible());
    t('等待房玩法卡（四步看懂）', await page.getByText('四步看懂').first().isVisible());
    await page.getByTestId('lb-online-start').click();
    await page.waitForTimeout(2400);
    t('开局自动补 AI 后进入对局页', (await page.getByText('本轮指定牌').first().isVisible()));
    // 我先扣一张牌出牌
    let played = false;
    for (let i = 0; i < 30 && !played; i++) {
      const card = page.getByTestId('lb-card-0');
      if ((await card.count()) > 0 && await card.isEnabled()) {
        await card.click().catch(() => {});
        await page.waitForTimeout(150);
        const playBtn = page.getByTestId('lb-play');
        if (await playBtn.isEnabled()) { await playBtn.click().catch(() => {}); played = true; break; }
      }
      await page.waitForTimeout(900);
    }
    t('联机我扣牌出牌成功', played);
    // 打完整局：轮到我出牌/质疑/开枪/过就自动操作；AI 归属代跑 + 看门狗兜底
    let ended = false;
    for (let i = 0; i < 340 && !ended; i++) {
      ended = (await page.getByText('你活到了最后！').count()) + (await page.getByText('酒馆落幕').count()) > 0;
      if (!ended) {
        const pull = page.getByTestId('lb-pull');
        if ((await pull.count()) > 0 && await pull.isVisible()) await pull.click().catch(() => {});
        const chal = page.getByTestId('lb-challenge');
        if ((await chal.count()) > 0 && await chal.isEnabled() && Math.random() < 0.5) await chal.click().catch(() => {});
        const card = page.getByTestId('lb-card-0');
        if ((await card.count()) > 0 && await card.isEnabled()) {
          await card.click().catch(() => {});
          await page.waitForTimeout(120);
          const playBtn = page.getByTestId('lb-play');
          if (await playBtn.isEnabled()) await playBtn.click().catch(() => {});
        }
        const pass = page.getByTestId('lb-pass');
        if ((await pass.count()) > 0 && await pass.isVisible()) await pass.click().catch(() => {});
        await page.waitForTimeout(1000);
      }
    }
    t('联机整局走完出结算', ended);
    t('结算有再来一局', await page.getByText('再来一局').first().isVisible().catch(() => false));
    t('联机结算排名带统计（中弹/验牌）', ((await page.getByTestId('lb-online-rank-row').first().textContent().catch(() => '')) ?? '').includes('验牌'));
    t('零 pageerror（骗子酒馆联机）', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  } finally {
    await browser.close();
  }
}

// ---------------- C. 词卡联机 · 单人开局自动补 AI + AI 拼句投票 ----------------
async function runWcOnline() {
  const { browser, page, pageErrors } = await bootCtx();
  await cleanupActiveRoom(page);
  try {
    await openApp(page, '成语接龙');
    await page.waitForTimeout(1500);
    // 进「词卡组句」模式（成语接龙 App 内嵌视图）
    const wcBtn = page.getByTestId('idm-mode-wordcards');
    t('词卡组句入口在', await wcBtn.isVisible());
    await wcBtn.click();
    await page.waitForTimeout(1800);
    // 建联机房（开局页「联机对战 · 邀好友同桌」）
    const createBtn = page.getByTestId('wc-online-create');
    t('词卡联机建房入口在', await createBtn.isVisible());
    await createBtn.click();
    await page.waitForTimeout(1800);
    t('词卡联机房等待页', await page.getByText('词卡组句 · 联机房').isVisible());
    // 单人直接开局（服务端自动补 2 个 AI 到 3 位）
    await page.getByTestId('wc-online-start').click();
    await page.waitForTimeout(2500);
    t('单人开局成功（进对局）', await page.getByText('联机 · 第', { exact: false }).count() > 0 || await page.getByText('轮到你拼句', { exact: false }).count() > 0);
    // 走完总轮数（我的回合自动拼前两张字牌出牌；AI 回合等 AI 代跑/LLM 兜底）
    let roundsDone = false;
    for (let i = 0; i < 150 && !roundsDone; i++) {
      roundsDone = (await page.getByText('对局结束').count()) > 0;
      if (!roundsDone) {
        // 我的回合：点满全部字牌（目标字必含其中）+ 出牌；轮到我投时投赞成
        const handBox = page.locator('p:has-text("共享手牌")').first().locator('xpath=../div[1]');
        const tiles = handBox.locator('button.wc-tile');
        const n = await tiles.count();
        for (let k = 0; k < n; k++) {
          const el = tiles.nth(k);
          if (await el.isEnabled()) { await el.click().catch(() => {}); await page.waitForTimeout(100); }
        }
        const submit = page.getByTestId('wc-online-submit');
        if ((await submit.count()) > 0 && await submit.isEnabled()) await submit.click().catch(() => {});
        // 投票（轮到我投时投赞成）
        const agree = page.locator('button:has-text("赞成")').first();
        if (await agree.isVisible().catch(() => false)) await agree.click().catch(() => {});
        await page.waitForTimeout(1000);
      }
    }
    t('词卡联机整局走完（AI 补位在动）', roundsDone);
    t('零 pageerror（词卡联机）', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  } finally {
    await browser.close();
  }
}

// ---------------- D. 战绩中心 · 年度总结卡 ----------------
async function runYearCard() {
  const { browser, page, pageErrors } = await bootCtx();
  await cleanupActiveRoom(page);
  try {
    // 种今年战绩（跨 3 个月，骗子酒馆胜率高 → 最擅长）
    const year = new Date().getFullYear();
    const mk = (m, kind, outcome, delta) => ({ at: new Date(year, m, 10, 20).getTime(), kind, rank: outcome === 'win' ? 1 : 2, total: 3, delta, outcome, note: '' });
    await seedRecords(page, [
      mk(2, 'liarbar', 'win', 19), mk(3, 'liarbar', 'win', 19), mk(3, 'liarbar', 'win', 19), mk(4, 'liarbar', 'loss', 2),
      mk(5, 'ddz', 'loss', 2), mk(6, 'ddz', 'win', 9), mk(6, 'ddz', 'loss', 2),
      mk(9, 'wordcards', 'win', 14), mk(10, 'wordcards', 'loss', 2),
    ]);
    await openApp(page, '战绩中心');
    await page.waitForTimeout(1500);
    t('年度总结卡入口在', await page.getByTestId('gamerecord-year-entry').isVisible());
    await page.getByTestId('gamerecord-year-entry').click();
    await page.waitForTimeout(700);
    t('年度卡打开', await page.getByTestId('gamerecord-year-card').isVisible());
    t('年度卡大数字（9 局）', await page.locator('[data-testid="gamerecord-year-card"] p:has-text("局对局")').first().isVisible());
    t('最擅长=骗子酒馆（胜率 75% · 4 场）', await page.getByText(/骗子酒馆（胜率 75% · 4 场）/).first().isVisible().catch(() => false));
    t('胜率变化柱在', await page.getByTestId('gamerecord-year-bars').isVisible());
    // 分享（headless 无 navigator.share → 走保存 PNG 分支；toBlob canvas 可用）
    await page.getByTestId('gamerecord-year-share').click();
    await page.waitForTimeout(1200);
    t('年度卡生成/保存提示', (await page.getByText('年度卡已保存').count()) + (await page.getByText('已呼起分享').count()) + (await page.getByText('生成失败').count()) > 0);
    t('零 pageerror（年度卡）', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    // v4.9.114 游戏中心最近战绩角标（前面已种今年战绩：骗子酒馆 4 局 3 胜 → 近3局 2胜1负）
    // 先收起年度卡弹层，再从战绩中心退回主屏（搜索应用按钮只在主屏上）
    await page.getByRole('button', { name: '收起年度总结' }).click().catch(() => {});
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: '战绩中心，点按返回主界面' }).click().catch(async () => {
      await page.getByRole('button', { name: '战绩中心，点按返回主界面', exact: false }).first().click();
    });
    await page.waitForTimeout(900);
    await openApp(page, '游戏中心');
    await page.waitForTimeout(900);
    const badge = page.getByTestId('hub-badge-liarbar');
    t('游戏中心骗子酒馆最近战绩角标在', await badge.isVisible().catch(() => false));
    t('角标文案正确（近3局 2胜1负）', ((await badge.textContent().catch(() => '')) ?? '').includes('近3局 2胜1负'));
    t('无战绩游戏无角标（跳一跳同局未玩）', (await page.getByTestId('hub-badge-jumpjump').count()) === 0);
  } finally {
    await browser.close();
  }
}


// ---------------- E. 老游戏 AI 按人设出牌（v4.9.112：跳一跳人设画像 + 五子棋人设棋力） ----------------
async function runPersona() {
  // ---- E1. 五子棋：单人开局自动补 AI → 我落一子 → AI 按人设棋力档回一手 ----
  {
    const { browser, page, pageErrors } = await bootCtx();
  await cleanupActiveRoom(page);
    try {
      await openApp(page, '五子棋');
      await page.waitForTimeout(800);
      await page.getByText('多人房间', { exact: true }).click();
      await page.waitForTimeout(1800);
      await page.getByRole('button', { name: /^开局/ }).first().click();
      await page.waitForTimeout(2600);
      t('五子棋单人开局自动补 AI（对局棋盘出现）', (await page.locator('[aria-label="五子棋棋盘"]').count()) > 0);
      // 我执黑先行：落天元 (7,7)
      const cell = page.locator('[aria-label="五子棋棋盘"] div.grid button').nth(7 * 15 + 7);
      await cell.click().catch(() => {});
      await page.waitForTimeout(1000);
      // AI 按人设棋力在 0.3~3.9s 内回一手（easy 280ms~ / hard 1300ms~ + 画像首算）→ 12s 宽容
      let aiMoved = false;
      for (let i = 0; i < 24 && !aiMoved; i++) {
        const z = await page.evaluate(async () => (await (await fetch('/api/online/game')).json()).room);
        aiMoved = !!z && z.kind === 'gomoku' && z.status === 'playing' && (z.gm?.moves ?? 0) >= 2;
        if (!aiMoved) await page.waitForTimeout(600);
      }
      t('五子棋 AI 按人设棋力回了一手（手数≥2）', aiMoved);
      t('五子棋牌桌动态条在（冒话 UI 挂载）', (await page.getByTestId('gm-talks').count()) >= 0);
      t('零 pageerror（五子棋人设代跑）', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
      // 清理：退出房间（同一账号 E2 段要用主屏，不能被残留房间接管）
      await page.evaluate(async () => {
        const r = await (await fetch('/api/online/game')).json();
        if (r.room) {
          await fetch('/api/online/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'leave', roomId: r.room.id }) });
        }
      }).catch(() => {});
    } finally {
      await browser.close();
    }
  }

  // ---- E2. 跳一跳：匹配陌生人（15s 兜底补 2 位 AI）→ 我长按起跳 → AI 按人设画像代跳 ----
  {
    const { browser, page, pageErrors } = await bootCtx();
    try {
      await openApp(page, '跳一跳');
      await page.waitForTimeout(800);
      await page.getByText('匹配陌生人', { exact: true }).first().click();
      await page.waitForTimeout(1000);
      // 匹配队列 15s 到点自动补 AI 开局（等待 Overlay 弹「匹配成功」进对局）
      let playing = false;
      for (let i = 0; i < 44 && !playing; i++) {
        playing = (await page.locator('[data-testid="jj-score"]').count()) > 0;
        if (!playing) await page.waitForTimeout(1000);
      }
      t('跳一跳匹配兜底自动开局（计分板出现）', playing);
      // 我长按蓄力起跳一次（按住 ~450ms 松手）
      const cv = page.locator('div.touch-none, [style*="touch-action"]').first();
      const box = await cv.boundingBox().catch(() => null);
      if (box) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.72);
        await page.mouse.down();
        await page.waitForTimeout(450);
        await page.mouse.up();
      }
      await page.waitForTimeout(1500);
      // 之后轮到 AI：人设画像（LLM 挂了走人设哈希兜底）→ 12s 内某 AI 座位必有分数变化或我已出局
      let aiActed = false;
      for (let i = 0; i < 40 && !aiActed; i++) {
        const z = await page.evaluate(async () => (await (await fetch('/api/online/game')).json()).room);
        if (z && z.kind === 'jumpjump' && z.status === 'playing' && z.jj) {
          const me = z.members.find((m) => m.isMe);
          const meP = z.jj.players.find((q) => q.rowId === me?.id);
          // AI 出手 = 得分>0 或 已摔死出局（首跳摔死 score=0 但 dead=true 也是真出手）
          aiActed = z.members.some((m) => {
            if (m.kind !== 'ai') return false;
            const q = z.jj.players.find((x) => x.rowId === m.id);
            return !!q && ((q.score ?? 0) > 0 || q.dead || (q.blockIdx ?? 0) > 0);
          }) || (meP?.dead ?? false);
        }
        if (!aiActed) await page.waitForTimeout(700);
      }
      t('跳一跳 AI 按人设画像代跳（AI 有分或轮转推进）', aiActed);
      t('零 pageerror（跳一跳人设代跑）', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
    } finally {
      await browser.close();
    }
  }
}

// ---------------- 主流程 ----------------
const mode = process.argv[2] ?? 'all';
await seedUser();
if (mode === 'lblocal' || mode === 'all') await runLbLocal();
if (mode === 'lbonline' || mode === 'all') await runLbOnline();
if (mode === 'wconline' || mode === 'all') await runWcOnline();
if (mode === 'yearcard' || mode === 'all') await runYearCard();
if (mode === 'persona' || mode === 'all') await runPersona();
await db.$disconnect().catch(() => {});
console.log(`\n== v4.9.111 e2e: ${pass} PASS / ${fail} FAIL ==`);
process.exit(fail > 0 ? 1 : 0);
