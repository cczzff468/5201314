'use client';

/**
 * ============================================================================
 * 微信登录过期自动提醒（v2.5.9 · 机主令「加一个『登录过期自动提醒』」）
 * ============================================================================
 *
 * 背景：微信登录态本来就有有效期（也会在别处解绑 / 账号没落盘成功时失效），过期后
 * ClawBot 微信通道静默掉线——用户不看设置页就不知道，真机上 TA 已经不回消息了。
 *
 * 形态（对齐 im-channel-sync 常驻模式：PhoneShell 副作用引入一次，模块级单例）：
 * - 每 60s 查一轮（启动 15s 后首查，避开首屏挂载高峰；回前台立即补查一轮）；
 * - 「登录过期」判定：MCP 微信通道与内置网关微信侧的 lastError 报错原文里出现
 *   登录态失效类字样（登录态失效 / token 过期 / 已在别处解绑 / TOKEN_EXPIRED），
 *   且 MCP 微信通道没在跑、网关微信侧也没在跑（双确认——任一侧还在跑就还在线）；
 * - 命中时双通道提醒：系统通知（showSystemNotification，后台/锁屏可见）+
 *   灵动岛横幅（island-notify.pushToolIslandCard，前台可见；不走聊天免打扰/提示音链路，
 *   点击收起）；同一轮过期 6h 内不重复提醒（localStorage 记上次提醒时间，内存兜底）；
 * - 恢复在线（重新扫码成功）即清提醒账——下次过期第一时间再提醒；
 * - 任何一步失败静默；轮询永不停。
 */

// ---------------- 节奏常量 ----------------

/** 轮询间隔 */
const POLL_MS = 60_000;
/** 首查延迟（避开首屏挂载高峰） */
const FIRST_CHECK_MS = 15_000;
/** 同一轮过期的重复提醒间隔（6h 内提醒过就不再刷屏） */
const REMIND_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** 上次提醒时间（localStorage 持久化——刷新/重开页面也不立刻重复提醒） */
const LS_REMIND_AT = 'wx-rescan-remind-at';

/** 登录态失效类报错原文（通道/网关 lastError 按原文匹配，同 ClawBot 徽标口径） */
const EXPIRE_MARKS = ['登录态失效', 'token 过期', '已在别处解绑', 'TOKEN_EXPIRED'] as const;

// ---------------- 单例状态 ----------------

let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
/** 检查防重入（轮询与回前台补查并发时共享） */
let checking = false;
/** 内存里的上次提醒时间（localStorage 不可用时防每轮重复提醒的兜底） */
let lastRemindAt = 0;

function readLastRemindAt(): number {
  try {
    const v = Number(window.localStorage.getItem(LS_REMIND_AT)) || 0;
    return Math.max(v, lastRemindAt);
  } catch {
    return lastRemindAt;
  }
}

function writeLastRemindAt(v: number | null): void {
  lastRemindAt = v ?? 0;
  try {
    if (v === null) window.localStorage.removeItem(LS_REMIND_AT);
    else window.localStorage.setItem(LS_REMIND_AT, String(v));
  } catch {
    /* 存储不可用：内存兜底（本会话内仍不刷屏） */
  }
}

// ---------------- 过期判定 + 双通道提醒 ----------------

/** 微信登录态是否已过期：MCP 微信通道 + 内置网关微信侧，报错原文含登录态失效类字样
 *  且两边都没在跑（任一侧还在跑 = 还在线，不算过期）。任一 fetch 失败返回 null →
 *  lastError 为空 → 不误报。 */
async function isWxLoginExpired(): Promise<boolean> {
  const chan = await import('./im-channels');
  const gw = await import('./wx-cloud/gateway');
  const [all, s] = await Promise.all([chan.fetchAllImChannels(), gw.fetchImGatewayStatus()]);
  const errText = `${all.weixin?.lastError ?? ''}\n${s?.wx?.lastError ?? ''}`;
  const expiredErr = EXPIRE_MARKS.some((m) => errText.includes(m));
  const notRunning = !all.weixin?.running && !(s?.running && s?.wx?.running);
  return expiredErr && notRunning;
}

/** 提醒一轮（同一轮过期 6h 内只提醒一次）：系统通知（后台）+ 灵动岛横幅（前台） */
async function remindIfNeeded(): Promise<void> {
  const now = Date.now();
  if (now - readLastRemindAt() <= REMIND_INTERVAL_MS) return; // 6h 内提醒过：不刷屏
  writeLastRemindAt(now);
  // ① 系统通知（notify 链路：原生壳/SW/页面构造器，全静默失败）
  try {
    const sys = await import('./system-notify');
    void sys
      .showSystemNotification('微信登录过期', {
        body: 'TA 的微信登录态已失效，到 设置 → ClawBot 重新扫码一次就好——人设和聊天记忆都还在。',
        tag: 'wx-rescan',
        icon: '/icons/wechat.png',
      })
      .catch(() => undefined);
  } catch {
    /* 静默 */
  }
  // ② 前台灵动岛横幅（pushToolIslandCard：不进聊天免打扰/DND/提示音链路，点击即收起；
  //    卡带微信 App 角标，avatar 位是 Sparkles 工具卡样式）
  try {
    const island = await import('./island-notify');
    island.pushToolIslandCard({
      app: 'wechat',
      title: '微信登录过期',
      body: '到 设置 → ClawBot 重新扫码一次（人设和聊天记录都在）',
    });
  } catch {
    /* 静默 */
  }
}

async function check(): Promise<void> {
  if (checking) return;
  checking = true;
  try {
    if (await isWxLoginExpired()) {
      await remindIfNeeded();
    } else if (readLastRemindAt() !== 0) {
      // 恢复在线（重新扫码成功）：清掉提醒账——下次过期第一时间再提醒
      writeLastRemindAt(null);
    }
  } catch {
    /* 单轮失败静默：下一轮重试（永不抛出） */
  } finally {
    checking = false;
  }
}

function scheduleNext(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    void check().finally(() => scheduleNext());
  }, POLL_MS);
}

// ---------------- 启动（PhoneShell 副作用引入） ----------------

function start(): void {
  if (typeof window === 'undefined') return; // SSR 安全：只在客户端常驻
  if (started) return; // 幂等（模块单例）
  started = true;
  window.setTimeout(() => {
    void check().finally(() => scheduleNext());
  }, FIRST_CHECK_MS);
  // 回前台立即补查一轮（切回来马上发现过期，不等 60s）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check();
  });
}

start();

// v4.9.75 tsc 收口：本文件历史上一个 import/export 都没有——tsc 把它当「全局脚本」，
// POLL_MS/started/timer/scheduleNext/start 全进了全局作用域，与其它常驻副作用模块的
// 同名顶层名互撞（Cannot redeclare）。export {} 把它归位成 ES 模块（打包器本就按模块
// 处理，零运行时影响）。
export {};
