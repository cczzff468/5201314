/**
 * 跳一跳引擎（纯 TS）：种子化关卡序列（全员同一序列竞速）+ 计分口径。
 * 世界坐标：2D 平面 (u,v)，方块为正方形柱体（边长 w、高 h），路径严格沿 -u / -v
 * 两条轴左右交替延伸（微信原版 L 形路线观感）；渲染与跳跃物理由
 * `jumpjump3d.ts`（移植经典 Three.js 实现）完成，本模块只管序列与计分。
 * v4.9.45 仿微信原版计分：完美中心连击 +2/4/6/8…；特殊方块停靠加分——
 * 音乐盒 +30、便利店 +15、魔方 +10、井盖 +5（落在上面即可，无需中心）。
 */

import { mulberry32, hashSeed } from './ddz';

/** 特殊方块类型（对应微信原版的加分方块） */
export type JjSpecial = 'music' | 'store' | 'cube' | 'manhole';

/** 特殊方块加分值 */
export const SPECIAL_BONUS: Record<JjSpecial, number> = {
  music: 30,
  store: 15,
  cube: 10,
  manhole: 5,
};

export const SPECIAL_NAME: Record<JjSpecial, string> = {
  music: '音乐盒',
  store: '便利店',
  cube: '魔方',
  manhole: '井盖',
};

export interface JjBlock {
  /** 世界坐标中心 */
  u: number;
  v: number;
  /** 边长 */
  w: number;
  /** 柱体高度（视觉差异；判定不影响） */
  h: number;
  /** 配色索引 */
  ci: number;
  /** 特殊方块（加分） */
  sp?: JjSpecial;
}

export interface JjSequence {
  seed: string;
  blocks: JjBlock[];
}

/** 起始方块在 (0,0)，其后沿 -u / -v 两轴左右交替延伸（原版 L 形路线），距离 1.7..2.6 倍边长 */
export function genSequence(seed: string, count = 500): JjSequence {
  const rnd = mulberry32(hashSeed(seed));
  const blocks: JjBlock[] = [
    { u: 0, v: 0, w: 108, h: 40, ci: 0 },
  ];
  let cu = 0;
  let cv = 0;
  let cw = 108;
  let axis: 'u' | 'v' = rnd() < 0.5 ? 'u' : 'v';
  let sinceSpecial = 0;
  for (let i = 1; i < count; i++) {
    // 左右交替（88% 严格交替如原版；12% 同侧连跳一次增加节奏变化）
    if (rnd() < 0.88) axis = axis === 'u' ? 'v' : 'u';
    const dist = (1.6 + rnd() * 0.85) * cw; // 1.6..2.45 倍边长（满蓄力 MAX_JUMP_DIST≈2.8 倍可覆盖）
    const nw = 78 + Math.floor(rnd() * 42); // 78..119
    if (axis === 'u') cu -= dist;
    else cv -= dist;
    cw = nw;
    // 特殊方块：间隔 4..9 块随机放一个（权重：井盖 40% / 魔方 27% / 便利店 20% / 音乐盒 13%）
    const blk: JjBlock = { u: cu, v: cv, w: nw, h: 34 + Math.floor(rnd() * 26), ci: i % 6 };
    sinceSpecial++;
    if (sinceSpecial >= 4 + Math.floor(rnd() * 6)) {
      const roll = rnd();
      blk.sp = roll < 0.4 ? 'manhole' : roll < 0.67 ? 'cube' : roll < 0.87 ? 'store' : 'music';
      // 特殊方块更规整一点（魔方/音乐盒小、便利店高、井盖圆形小）
      if (blk.sp === 'manhole') { blk.w = 74; blk.h = 18; }
      else if (blk.sp === 'cube') { blk.w = 84; blk.h = 58; }
      else if (blk.sp === 'music') { blk.w = 86; blk.h = 62; }
      else if (blk.sp === 'store') { blk.w = 104; blk.h = 96; }
      sinceSpecial = 0;
    }
    blocks.push(blk);
  }
  return { seed, blocks };
}

/** 最大蓄力时间（毫秒）与最大跳距倍率 */
export const MAX_CHARGE_MS = 2400;
/** 满蓄力时的跳跃距离（世界单位；配合序列距离分布：块距 ~110..205） */
export const MAX_JUMP_DIST = 300;

/** 蓄力时长 → 力度（0..1，时长截断） */
export function powerOf(ms: number): number {
  return Math.max(0, Math.min(1, ms / MAX_CHARGE_MS));
}

/** 判定落点：返回命中的块序号（-1=没落上任何块）与精准度（1=中心完美） */
export function landingOf(
  seq: JjSequence,
  fromIdx: number,
  power: number,
): { hitIdx: number; accuracy: number } {
  const from = seq.blocks[fromIdx];
  // 目标方向：朝「下一块」的实际方向（经典跳一跳的自动瞄准感）
  const targetIdx = Math.min(fromIdx + 1, seq.blocks.length - 1);
  const target = seq.blocks[targetIdx];
  let du = target.u - from.u;
  let dv = target.v - from.v;
  const dist = Math.hypot(du, dv);
  if (dist > 0.001) { du /= dist; dv /= dist; }
  const L = power * MAX_JUMP_DIST;
  const lu = from.u + du * L;
  const lv = from.v + dv * L;
  // 检查可能命中的块：下一块或再下一块（过跳）
  for (let k = 1; k <= 2; k++) {
    const idx = fromIdx + k;
    if (idx >= seq.blocks.length) break;
    const b = seq.blocks[idx];
    const half = b.w / 2;
    const ddx = lu - b.u;
    const ddv = lv - b.v;
    if (Math.abs(ddx) <= half && Math.abs(ddv) <= half) {
      const cdist = Math.hypot(ddx, ddv);
      const accuracy = Math.max(0, 1 - cdist / (half * 1.15));
      return { hitIdx: idx, accuracy };
    }
  }
  return { hitIdx: -1, accuracy: 0 };
}

/** 本跳得分（微信原版口径）：
 *  - 落上块 +1（基本分）；
 *  - 中心完美 → 连击 +2/+4/+6/+8…（连击数 ×2，逐跳递增）；
 *  - 停在特殊方块（任意位置）→ 该方块加成（+5/+10/+15/+30）；
 *  - 完美与特殊加成可叠加。 */
export function scoreFor(accuracy: number, combo: number, sp?: JjSpecial): { score: number; perfect: boolean; combo: number; bonus: number } {
  const bonus = sp ? SPECIAL_BONUS[sp] : 0;
  if (accuracy >= 0.86) {
    const nc = combo + 1;
    const comboGain = Math.min(nc * 2, 32); // 2,4,6,8…封顶 32
    return { score: 1 + comboGain + bonus, perfect: true, combo: nc, bonus };
  }
  return { score: 1 + bonus, perfect: false, combo: 0, bonus };
}

/** AI 模拟：目标总分（死前；技能决定上限）——App 端按节奏逐跳上报逼近它 */
export function aiTargetScore(skill: number): number {
  const base = 14 + skill * 210;
  return Math.max(6, Math.round(base * (0.72 + Math.random() * 0.55)));
}

/** 序列种子生成 */
export function freshSeed(): string {
  return `jj-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}
