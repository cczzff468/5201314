'use client';

/**
 * 全局单例状态（v6.4 模块双实例防护）。
 *
 * 背景：turbopack dev 下同一模块可能经不同 chunk 上下文（静态 import 树 vs
 * store.ts 的动态 import 树）被实例化两次——模块级 let/const 内存态（缓存镜像、
 * 队列、防抖句柄）随之分裂：A 实例写入 B 实例读不到（实测：dev 钩子注入 lastChat
 * 后事件直通链仍报 no-lastChat）。生产构建单实例不受影响，但 dev/E2E 必须可靠。
 *
 * 治本：一切跨调用必须共享的内存态统一挂 globalThis（按命名空间键存取），
 * 双实例自然收敛到同一份状态。本模块零依赖（被最底层模块引用）。
 */

/** 取（或初始化）一个挂 globalThis 的单例状态 */
export function gstate<T>(key: string, init: () => T): T {
  const g = globalThis as Record<string, unknown>;
  if (g[key] === undefined) {
    g[key] = init();
  }
  return g[key] as T;
}

/** 单例命名空间前缀（防与其他全局变量撞名） */
export const G = {
  jealousyRt: '__aiphone_jealousy_rt',
  gate: '__aiphone_decision_gate',
  decisionHistory: '__aiphone_decision_history',
  dullnessLedger: '__aiphone_dullness_ledger',
  reactDebounce: '__aiphone_react_debounce',
  promiseLedger: '__aiphone_promise_ledger',
  timers: '__aiphone_usage_timers',
  senseSim: '__aiphone_sense_sim',
  /** v6.5 聊天页在场注册表（session-active）：双实例下聊天页 A 树登记、感知树读取收敛同一份 */
  chatUis: '__aiphone_chat_uis',
  /** v6.6 聊天界面锁定（chat-lock）：状态/倒计时/版本收敛同一份 */
  chatLock: '__aiphone_chat_lock',
  /** v6.6 网页锁尝试计数（web-app-lock）：双实例共用同一份计数表 */
  webLockAttempts: '__aiphone_web_lock_attempts',
} as const;
