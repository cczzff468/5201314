/**
 * 悬浮助手·内置角色皮肤批量处理（v4.9.11 机主令「内置几个悬浮球，我发给你的」）：
 * 机主上传的 4 张 Q 版少女立绘（upload/ 下原图）→ 复用小鲸鲸同款管线：
 * 泛洪去白底（只清与画布边缘连通的背景白，角色内部白色不受影响）
 * → 边缘羽化去白晕 → 按 alpha 包围盒裁边 → 内容高度统一归一化（与小鲸鲸同高）
 * → public/img/float-ball/chars/<id>.webp。
 *
 * 用法：node scripts/make-char-skins.mjs          # 全部 4 个角色（已存在则跳过）
 *       node scripts/make-char-skins.mjs blossom  # 只重处理指定角色
 */
import sharp from 'sharp';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(root, 'public/img/float-ball/chars');

/** 角色皮肤清单：id = 文件名（也是 store.floatBallStyle 取值） */
const CHARS = [
  { id: 'blossom', src: 'upload/1796547210929.png' }, // 小橙花：橙卷发+白洛丽塔碎花裙
  { id: 'vampire', src: 'upload/1796547368035.png' }, // 小血姬：金双马尾+黑哥特洛丽塔
  { id: 'starcat', src: 'upload/share_1796547713130.png' }, // 小星喵：蓝紫渐变猫耳+星尘裙
  { id: 'dragon', src: 'upload/1796546357960.png' }, // 小白龙：银白长发+龙角龙翼龙尾
];

/** 与纯白的欧氏距离（0=纯白） */
function distFromWhite(r, g, b) {
  return Math.sqrt((255 - r) ** 2 + (255 - g) ** 2 + (255 - b) ** 2);
}

const BG_DIST = 42; // 背景白判定阈值
const FEATHER_DIST = 130; // 边缘白晕羽化上限
const PAD = 10; // 包围盒裁边呼吸边
const TARGET_H = 560; // 内容高度统一归一化（与小鲸鲸差分同高）

/** 单图处理：去底 → 羽化 → 裁边 → 归一化 → webp（与小鲸鲸管线逐行同款） */
async function processOne(srcPath, outPath) {
  const { data, info } = await sharp(srcPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const N = W * H;
  const px = (i) => {
    const o = i * 4;
    return [data[o], data[o + 1], data[o + 2]];
  };

  // 1) 从四边泛洪：只标记与画布边缘连通的近白像素为背景
  const bg = new Uint8Array(N);
  const queue = new Int32Array(N);
  let qh = 0;
  let qt = 0;
  const push = (i) => {
    if (bg[i]) return;
    const [r, g, b] = px(i);
    if (distFromWhite(r, g, b) >= BG_DIST) return;
    bg[i] = 1;
    queue[qt++] = i;
  };
  for (let x = 0; x < W; x++) {
    push(x);
    push((H - 1) * W + x);
  }
  for (let y = 0; y < H; y++) {
    push(y * W);
    push(y * W + W - 1);
  }
  while (qh < qt) {
    const i = queue[qh++];
    const x = i % W;
    const y = (i / W) | 0;
    if (x > 0) push(i - 1);
    if (x < W - 1) push(i + 1);
    if (y > 0) push(i - W);
    if (y < H - 1) push(i + W);
  }

  // 2) 边缘羽化：贴着背景的角色淡色描边像素按「离白的距离」折算半透明，去白晕
  const out = Buffer.from(data);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const o = i * 4;
      if (bg[i]) {
        out[o + 3] = 0;
        continue;
      }
      let nearBg = false;
      for (let dy = -1; dy <= 1 && !nearBg; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          if (bg[ny * W + nx]) {
            nearBg = true;
            break;
          }
        }
      }
      if (!nearBg) continue;
      const d = distFromWhite(data[o], data[o + 1], data[o + 2]);
      if (d < FEATHER_DIST) {
        const a = Math.max(0, Math.min(1, (d - BG_DIST) / (FEATHER_DIST - BG_DIST)));
        out[o + 3] = Math.round(255 * a);
      }
    }
  }

  // 3) 按 alpha 包围盒裁边（+PAD）
  let minX = W;
  let minY = H;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (out[(y * W + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) throw new Error('empty content');
  const left = Math.max(0, minX - PAD);
  const top = Math.max(0, minY - PAD);
  const width = Math.min(W, maxX + PAD) - left;
  const height = Math.min(H, maxY + PAD) - top;

  // 4) 内容高度归一化（与小鲸鲸差分一致 → 全家同高，视觉体量对齐）
  const contentH = maxY - minY + 1;
  const scale = TARGET_H / contentH;

  await sharp(out, { raw: { width: W, height: H, channels: 4 } })
    .extract({ left, top, width, height })
    .resize({ width: Math.round(width * scale), height: Math.round(height * scale) })
    .webp({ quality: 88 })
    .toFile(outPath);

  const meta = await sharp(outPath).metadata();
  console.log(`✔ ${outPath.replace(root + '/', '')}  ${meta.width}x${meta.height}`);
}

mkdirSync(OUT_DIR, { recursive: true });
const only = process.argv.slice(2);
for (const c of CHARS) {
  const outPath = join(OUT_DIR, `${c.id}.webp`);
  if (!only.includes(c.id) && existsSync(outPath)) {
    console.log(`– 已存在，跳过 ${c.id}`);
    continue;
  }
  await processOne(join(root, c.src), outPath);
}
console.log('done');
