/**
 * 登录失败锁定（v4.9.34 登录安全加固·机主令）：
 * - 同一账号连续失败 5 次 → 锁 10 分钟（锁内再试直接拒绝，不查库不比密码）；
 * - 成功登录清零计数；锁定到期自动解除；
 * - 进程内存实现（Map）——单进程 dev/部署即全量生效，重启清零可接受
 *  （攻击者无法重启我们的服务进程；库表持久化对 SQLite 收益有限）；
 * - 统一脚本化攻击场景：5 次/锁 10 分钟 = 每小时最多 30 次尝试，暴力枚举密码不现实。
 */

const MAX_FAILURES = 5;
const LOCK_MS = 10 * 60 * 1000;

interface Attempt {
  failures: number;
  firstAt: number;
  lockedUntil: number;
}

const attempts = new Map<string, Attempt>();

/** 归一化账号 key：trim + 小写（与登录路由的邮箱小写/用户名匹配口径对齐） */
function keyOf(account: string): string {
  return account.trim().toLowerCase();
}

/** 当前是否处于锁定期；若是返回剩余毫秒数，否则 0 */
export function lockRemainingMs(account: string): number {
  const a = attempts.get(keyOf(account));
  if (!a) return 0;
  return Math.max(0, a.lockedUntil - Date.now());
}

/** 记一次失败。达到阈值时进入锁定并返回锁定期毫秒数（用于提示文案）。 */
export function noteFailure(account: string): number {
  const key = keyOf(account);
  const now = Date.now();
  const a = attempts.get(key) ?? { failures: 0, firstAt: now, lockedUntil: 0 };
  // 锁定过期后重新计数
  if (a.lockedUntil && a.lockedUntil <= now) a.failures = 0;
  a.failures += 1;
  a.firstAt = a.firstAt || now;
  if (a.failures >= MAX_FAILURES) {
    a.lockedUntil = now + LOCK_MS;
    a.failures = 0; // 锁定期结束后重新数
  }
  attempts.set(key, a);
  return a.lockedUntil ? Math.max(0, a.lockedUntil - now) : 0;
}

/** 登录成功：清计数（账号填对密码即不应再被累计惩罚） */
export function noteSuccess(account: string): void {
  attempts.delete(keyOf(account));
}

/** 锁定剩余分钟文案（供 429 响应） */
export function lockMessage(remainingMs: number): string {
  const min = Math.max(1, Math.ceil(remainingMs / 60_000));
  return `失败次数过多，账号已临时锁定：请 ${min} 分钟后再试（防暴力破解保护）`;
}
