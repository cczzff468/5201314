/**
 * 跳一跳引擎（纯 TS）：种子化关卡序列（全员同一序列竞速）+ 跳跃/落点判定数学。
 * 世界坐标：2D 平面 (u,v)，方块为正方形柱体（边长 w、高 h）。
 * 渲染由 App 侧 canvas 等轴测投影完成；本模块只管序列与物理判定。
 */

import { mulberry32, hashSeed } from './ddz';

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
}

export interface JjSequence {
  seed: string;
  blocks: JjBlock[];
}

/** 起始方块在 (0,0)，其后随机方向（±20°..45° 内交替）+ 距离 1.15..2.05 倍 */
export function genSequence(seed: string, count = 500): JjSequence {
  const rnd = mulberry32(hashSeed(seed));
  const blocks: JjBlock[] = [
    { u: 0, v: 0, w: 118, h: 46, ci: 0 },
  ];
  let cu = 0;
  let cv = 0;
  let cw = 118;
  let sideFlip = rnd() < 0.5 ? 1 : -1;
  for (let i = 1; i < count; i++) {
    // 方向角：在主轴 ±(22°..48°) 内；左右交替更自然
    sideFlip = rnd() < 0.62 ? -sideFlip : sideFlip;
    const ang = (0.38 + rnd() * 0.34) * (Math.PI / 4) * sideFlip + (rnd() - 0.5) * 0.12;
    const dist = (1.15 + rnd() * 0.75) * ((cw + 96) / 2);
    const nw = 78 + Math.floor(rnd() * 42); // 78..119
    cu += Math.cos(ang) * dist;
    cv += Math.sin(ang) * dist;
    cw = nw;
    blocks.push({ u: cu, v: cv, w: nw, h: 34 + Math.floor(rnd() * 26), ci: i % 6 });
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

/** 本跳得分：普通 +1；中心完美连击加成（2,4,6…经典节奏） */
export function scoreFor(accuracy: number, combo: number): { score: number; perfect: boolean; combo: number } {
  if (accuracy >= 0.86) {
    const nc = combo + 1;
    return { score: 1 + Math.min(nc * 2, 16), perfect: true, combo: nc };
  }
  return { score: 1, perfect: false, combo: 0 };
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
