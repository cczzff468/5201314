/**
 * 四位 AI 娘差分立绘批量处理（v4.9.20，配合 gen-char-variants.mjs）：
 * upload/char-variants/<id>/<expr>.png（白底 1024）→ 泛洪去白底 + 边缘羽化 →
 * 与底图精灵像素级对格（内容高度 = 底图内容高度，内容包围盒落位 = 底图内容位，
 * 画布 = 底图画布）→ public/img/float-ball/chars/<id>/<expr>.webp。
 *
 * 对格细节（换帧零抖动的关键）：
 * - 读底图 chars/<id>.webp 的 alpha 包围盒（真实内容位与内容高）；
 * - 差分去底后按「内容高度 = 底图内容高度」缩放（更宽的按宽度收进画布）；
 * - 把差分内容包围盒对齐到 底图内容包围盒的原点 —— 每一帧身体都在同一像素位。
 *
 * 用法：bun scripts/make-char-variants.mjs            # 全部缺失差分（增量）
 *       bun scripts/make-char-variants.mjs blossom    # 单角色
 *       bun scripts/make-char-variants.mjs blossom:happy  # 指定差分
 */
import sharp from 'sharp';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const VAR_DIR = join(root, 'upload/char-variants');
const OUT_DIR = join(root, 'public/img/float-ball/chars');

/** 与纯白的欧氏距离（0=纯白） */
function distFromWhite(r, g, b) {
  return Math.sqrt((255 - r) ** 2 + (255 - g) ** 2 + (255 - b) ** 2);
}

const BG_DIST = 42; // 背景白判定阈值（与鲸鲸/角色娘管线同款）
const FEATHER_DIST = 130; // 边缘白晕羽化上限

/** alpha 包围盒（>threshold 视为内容） */
async function alphaBbox(buf, W, H, threshold = 8) {
  let minX = W;
  let minY = H;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (buf[(y * W + x) * 4 + 3] > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** 去白底 → 羽化 → 返回 RGBA raw 与包围盒 */
async function floodStripWhite(srcPath) {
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

  // 2) 边缘羽化：贴着背景的淡色描边按离白距离折算半透明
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
  return { raw: out, W, H };
}

/** 单差分处理：去底 → 与底图对格 → webp
 *  base = 底图精灵元数据 { canvas: {W,H}, content: {x,y,w,h} } */
async function processVariant(srcPath, outPath, base) {
  const stripped = await floodStripWhite(srcPath);
  const bbox = await alphaBbox(stripped.raw, stripped.W, stripped.H);
  if (!bbox) throw new Error('empty content');
  // 内容按「高度 = 底图内容高」缩放；若更宽（比耶/抱抱等伸手的差分）按宽度收进画布
  let scale = base.content.h / bbox.h;
  if (bbox.w * scale > base.canvas.W) scale = base.canvas.W / bbox.w;
  const cw = Math.max(1, Math.round(bbox.w * scale));
  const ch = Math.max(1, Math.round(bbox.h * scale));
  const content = await sharp(stripped.raw, { raw: { width: stripped.W, height: stripped.H, channels: 4 } })
    .extract({ left: bbox.minX, top: bbox.minY, width: bbox.w, height: bbox.h })
    .resize({ width: cw, height: ch })
    .png()
    .toBuffer();
  // 画布 = 底图画布，内容落位 = 底图内容原点（左右出界收进画布）
  const left = Math.min(Math.max(base.content.x, 0), base.canvas.W - cw);
  const top = Math.min(Math.max(base.content.y, 0), base.canvas.H - ch);
  await sharp({
    create: { width: base.canvas.W, height: base.canvas.H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: content, left, top }])
    .webp({ quality: 88 })
    .toFile(outPath);
}

mkdirSync(OUT_DIR, { recursive: true });
const args = process.argv.slice(2);
const charDirs = existsSync(VAR_DIR) ? readdirSync(VAR_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
const forced = args.filter((a) => a.includes(':')).map((a) => a.split(':'));

for (const id of charDirs) {
  const sprite = join(OUT_DIR, `${id}.webp`);
  if (!existsSync(sprite)) {
    console.log(`skip ${id}: base sprite missing`);
    continue;
  }
  // 底图元信息：画布 + alpha 内容包围盒
  const basePng = await sharp(sprite).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const baseBox = await alphaBbox(basePng.data, basePng.info.width, basePng.info.height);
  if (!baseBox) throw new Error(`base empty: ${id}`);
  const base = {
    canvas: { W: basePng.info.width, H: basePng.info.height },
    content: { x: baseBox.minX, y: baseBox.minY, w: baseBox.w, h: baseBox.h },
  };
  console.log(`base ${id}: canvas ${base.canvas.W}x${base.canvas.H}, content ${base.content.w}x${base.content.h} @ (${base.content.x},${base.content.y})`);

  const varDir = join(VAR_DIR, id);
  const pngs = readdirSync(varDir).filter((f) => f.endsWith('.png'));
  for (const f of pngs) {
    const expr = f.replace('.png', '');
    const outPath = join(OUT_DIR, id, `${expr}.webp`);
    if (!forced.length && existsSync(outPath)) {
      console.log(`– 已存在，跳过 ${id}/${expr}`);
      continue;
    }
    if (forced.length && !forced.some(([fid, fe]) => fid === id && fe === expr)) continue;
    mkdirSync(join(OUT_DIR, id), { recursive: true });
    await processVariant(join(varDir, f), outPath, base);
    const meta = await sharp(outPath).metadata();
    console.log(`✔ ${id}/${expr}.webp ${meta.width}x${meta.height}`);
  }
}
console.log('done');
