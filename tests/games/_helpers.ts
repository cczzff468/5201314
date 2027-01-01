/**
 * 游戏单元测试公用小工具（v4.9.126 机主令「自动化测试」；跑法：bun test tests/games）
 * - seedRandom：固定 Math.random 的种子随机（LCG），让掷骰 / 发牌可复现
 * - queueRandom：按队列依次返回固定值（掷出指定骰子），队列空后回落种子随机
 */
export function seedRandom(seed: number): () => void {
  let s = (seed >>> 0) || 1;
  const orig = Math.random;
  Math.random = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return () => { Math.random = orig; };
}

export function queueRandom(values: number[]): () => void {
  let i = 0;
  const orig = Math.random;
  let fallback = 0.42;
  Math.random = (): number => {
    if (i < values.length) return values[i++];
    fallback = (fallback * 9301 + 49297) % 233280;
    return fallback / 233280;
  };
  return () => { Math.random = orig; };
}

/** 让 `1 + Math.floor(Math.random() * 6)` 掷出指定点数（n=1..6） */
export const dieRand = (n: number): number => (n - 1 + 0.5) / 6;
