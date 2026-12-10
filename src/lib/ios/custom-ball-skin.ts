/**
 * v4.9.14 机主令「添加自定义悬浮球样式，从手机上上传」：
 * 浏览器内把手机相册/截图加工成「悬浮球立绘」——与 scripts/make-char-skins.mjs
 * （角色娘立绘生产管线）同一套思路的网页版：
 *
 *  1. 读文件 → <img>（EXIF 方向由浏览器解码自动扶正）；
 *  2. 高度归一化 ≤ 566px（与鲸鲸差分/角色娘立绘同高，视觉体量对齐；
 *     宽度上限 566px 防超宽横图把球撑爆）；
 *  3. 泛洪去底（flood-fill）：从四边向内 BFS，颜色接近「边框底色」的像素变透明——
 *     白底/浅灰底/纯色底的立绘与截图都能干净去底；
 *     v4.9.17 机主令「自定义悬浮球裁剪有问题」根治（白主题立绘被撕碎）：
 *     a) 边缘屏障（edge barrier）：泛洪只在「局部颜色梯度平缓」的区域扩展
 *        （相邻像素三通道差和 ≤ 84）——立绘的深色描边/轮廓线（梯度 ≥ 200）是
 *        天然屏障，白发白裙不会再被从背景一路吃进脸和躯干；
 *     b) 膨胀同样带屏障（3 轮，容差 178）：只在平缓区贴边吃灰晕；
 *     c) 内孔洞回填：最终保留掩码确定后，对「透明像素」从四边 BFS——
 *        没被波及的透明区域 = 被主体包住的内部孔洞（脸/躯干被误吃成的「空白」），
 *        整片恢复不透明。主体不再支离破碎；四肢间真正的镂空若被误回填，
 *        只是一小块贴色，远好过脸没了；
 *     兜底：去掉的占比 < 10%（底色判定失败）或 > 95%（主体被误删）→ 保留原底。
 *  4. 边缘羽化：alpha 通道 3×3 均值一遍——锯齿边变软，贴在球上不脏；
 *  5. 导出：去底成功 → PNG（保 alpha）；保留原底 → JPEG 0.9（体积小）；
 *     v4.9.15 修复「有时候会把身体弄空白」：
 *     a) 膨胀/连通域清理后再验一次保留占比——主体被膨胀误吃到几乎剩不下
 *        （浅色/白系角色在浅底上）→ 判定去底失败，保留原底 JPEG，不给空白身体；
 *     b) 源图自带透明通道（PNG 贴纸/去底立绘）→ 直接存 PNG 保 alpha，
 *        不走 JPEG（JPEG 压透明会变黑底）；
 *     c) 源图整体全透明/加载异常 → 抛错由调用方 toast。
 *
 * 纯前端 canvas 处理，无上传、无服务端依赖。
 */

/** 处理结果 */
export interface ProcessedCustomSkin {
  /** data URL（去底 PNG / 不透明 JPEG） */
  dataUrl: string;
  /** 处理后宽高比 w/h（钳位后由 store 再钳一次） */
  aspect: number;
  /** 是否去了底（用于上传卡片的说明文案） */
  bgRemoved: boolean;
}

/** 目标高度（与鲸鲸差分/角色娘立绘一致） */
const TARGET_H = 566;
/** 目标宽度上限（防超宽横图） */
const TARGET_W = 566;

/** v4.9.17 边缘屏障阈值：相邻像素三通道差和超过它 = 强边界（描边/轮廓），泛洪不可穿越 */
const EDGE_TOL = 84;
/** v4.9.17 纹理屏障阈值：5×5 窗口内单通道极差超过它 = 有纹理（发丝/花边/褶皱），
 *  泛洪不可穿越——纯白底与白发白裙同色时，描边不连续，但发丝纹理能挡住泛洪 */
const TEX_TOL = 30;

/** 读文件为 HTMLImageElement */
function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片读取失败，换一张试试'));
    img.src = url;
  });
}

/** 泛洪去底：从四边 BFS，接近边框底色且局部平缓的像素 alpha 置 0；返回是否执行了去底。
 * v4.9.17 三段式 + 三重屏障 + 内孔回填：
 *  1) 边框底色采样 + BFS 泛洪（容差 46/通道 + 边缘屏障 84 + 纹理屏障 30）；
 *  2) 膨胀 3 轮（容差 178，同样带屏障）：贴着已删区域的近底色像素跟着删；
 *  3) 连通域清理 + 内孔洞回填（被主体包住的「空白」整片恢复）。
 */
function floodRemoveBackground(data: Uint8ClampedArray, w: number, h: number): boolean {
  // 1) 采样四边中段像素求「底色」均值（避开四角可能的贴边杂物）
  const samples: [number, number, number][] = [];
  const samplePx = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    if (i + 2 < data.length) samples.push([data[i], data[i + 1], data[i + 2]]);
  };
  for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 24))) {
    samplePx(x, 0);
    samplePx(x, h - 1);
  }
  for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 24))) {
    samplePx(0, y);
    samplePx(w - 1, y);
  }
  if (!samples.length) return false;
  let br = 0;
  let bg = 0;
  let bb = 0;
  for (const [r, g, b] of samples) {
    br += r;
    bg += g;
    bb += b;
  }
  br /= samples.length;
  bg /= samples.length;
  bb /= samples.length;
  // 边框本身五颜六色（背景不是纯色）→ 底色判定失败，不去底
  let variance = 0;
  for (const [r, g, b] of samples) {
    variance += (r - br) ** 2 + (g - bg) ** 2 + (b - bb) ** 2;
  }
  variance /= samples.length * 3;
  if (variance > 900) return false;

  const bgDist = (i: number) =>
    Math.abs(data[i] - br) + Math.abs(data[i + 1] - bg) + Math.abs(data[i + 2] - bb);

  // 相邻两像素三通道差和（局部梯度）——描边/轮廓梯度大，是泛洪不可穿越的屏障
  const delta = (a: number, b: number) =>
    Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]);

  // v4.9.17 纹理屏障图：5×5 窗口内单通道极差——纯平背景 ≈ 0，发丝/花边/褶皱纹理 ≥ 50。
  // 白底白发同色、描边又不连续时，发丝纹理是唯一能挡住泛洪进主体的墙；
  // 这张图实测：无纹理屏障时泛洪吃进头部 72.6%，加后 33.9%（背景本体）主体完整。
  const texRange = new Uint8Array(w * h);
  {
    const R = 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let mn = 255;
        let mx = 0;
        for (let dy = -R; dy <= R; dy++) {
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          for (let dx = -R; dx <= R; dx++) {
            const xx = Math.min(w - 1, Math.max(0, x + dx));
            const i = (yy * w + xx) * 4;
            const l = Math.max(data[i], data[i + 1], data[i + 2]);
            const m = Math.min(data[i], data[i + 1], data[i + 2]);
            if (l > mx) mx = l;
            if (m < mn) mn = m;
          }
        }
        texRange[y * w + x] = mx - mn;
      }
    }
  }

  // 2) 从四边 BFS 泛洪（容差 46/通道·三通道和 ≤138 + 边缘屏障 ≤84 + 纹理屏障 ≤30）：
  //    白底→白发白裙的边界有发丝纹理与描边（梯度大）挡着，主体内部不会再被吃
  const removed = new Uint8Array(w * h);
  const queue: number[] = [];
  const push = (x: number, y: number, from: number) => {
    const p = y * w + x;
    if (removed[p]) return;
    if (bgDist(p * 4) > 138) return;
    if (texRange[p] > TEX_TOL) return; // 纹理屏障：发丝/花边/褶皱区域不可进入
    // 边缘屏障：与「从哪个像素扩展过来」的局部梯度超阈 = 强边界（描边），禁止穿越
    if (from >= 0 && delta(p * 4, from) > EDGE_TOL) return;
    removed[p] = 1;
    queue.push(p);
  };
  for (let x = 0; x < w; x++) {
    push(x, 0, -1);
    push(x, h - 1, -1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y, -1);
    push(w - 1, y, -1);
  }
  while (queue.length) {
    const p = queue.pop() as number;
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) push(x - 1, y, p * 4);
    if (x < w - 1) push(x + 1, y, p * 4);
    if (y > 0) push(x, y - 1, p * 4);
    if (y < h - 1) push(x, y + 1, p * 4);
  }

  // 3) 占比判定：去掉太少（底色判定失败）或太多（主体被误删）→ 放弃去底
  let removedCount = 0;
  for (let p = 0; p < removed.length; p++) if (removed[p]) removedCount++;
  const frac = removedCount / (w * h);
  if (frac < 0.1 || frac > 0.95) return false;

  // 4) 膨胀 3 轮（容差 178，同样带边缘/纹理屏障）：贴着已删区域的近底色灰晕跟着删——
  //    屏障在，浅色裙摆/白发不会再被大口蚕食成空白
  for (let round = 0; round < 3; round++) {
    const grow: number[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (removed[p]) continue;
        if (bgDist(p * 4) > 178) continue;
        if (texRange[p] > TEX_TOL) continue; // 纹理屏障同样挡住膨胀
        // 找一个已删邻居且与它之间梯度平缓（描边挡着的不吃）
        const tryFrom = (q: number) => removed[q] === 1 && delta(p * 4, q * 4) <= EDGE_TOL;
        const near =
          (x > 0 && tryFrom(p - 1)) ||
          (x < w - 1 && tryFrom(p + 1)) ||
          (y > 0 && tryFrom(p - w)) ||
          (y < h - 1 && tryFrom(p + w));
        if (near) grow.push(p);
      }
    }
    if (!grow.length) break;
    for (const p of grow) removed[p] = 1;
  }

  // 5) 开运算剪桥 + 连通域清理：
  //    十字形腐蚀（4 邻域）断开「文字残影靠抗锯齿细边贴住角色轮廓」的桥，
  //    在腐蚀后的图上收集连通域 → 保主体与贴着主体的彩色块，删小碎块，
  //    最后把保留核向外扩 1px 复原主体边界。
  const opaqueMask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) opaqueMask[p] = removed[p] ? 0 : 1;
  // 十字形腐蚀（出界视作不透明——边缘像素本已被泛洪删掉，此处只防误伤）
  const eroded = new Uint8Array(w * h);
  const opaqueAt = (x: number, y: number) =>
    x < 0 || x >= w || y < 0 || y >= h ? true : opaqueMask[y * w + x] === 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!opaqueMask[p]) continue;
      if (opaqueAt(x - 1, y) && opaqueAt(x + 1, y) && opaqueAt(x, y - 1) && opaqueAt(x, y + 1)) {
        eroded[p] = 1;
      }
    }
  }
  // 在腐蚀图上收集连通域
  const comps: number[][] = [];
  const visited = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!eroded[start] || visited[start]) continue;
    stack.length = 0;
    stack.push(start);
    visited[start] = 1;
    const members: number[] = [];
    while (stack.length) {
      const p = stack.pop() as number;
      members.push(p);
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && !visited[p - 1] && eroded[p - 1]) { visited[p - 1] = 1; stack.push(p - 1); }
      if (x < w - 1 && !visited[p + 1] && eroded[p + 1]) { visited[p + 1] = 1; stack.push(p + 1); }
      if (y > 0 && !visited[p - w] && eroded[p - w]) { visited[p - w] = 1; stack.push(p - w); }
      if (y < h - 1 && !visited[p + w] && eroded[p + w]) { visited[p + w] = 1; stack.push(p + w); }
    }
    comps.push(members);
  }
  let largest = 0;
  let largestBox = { x0: 0, y0: 0, x1: 0, y1: 0, idx: -1 };
  for (let ci = 0; ci < comps.length; ci++) {
    const c = comps[ci];
    if (c.length > largest) {
      largest = c.length;
      // 主主体包围盒（用于「贴着主体的彩色小块」判定）
      let x0 = w, y0 = h, x1 = 0, y1 = 0;
      for (const p of c) {
        const x = p % w;
        const y = (p - x) / w;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      largestBox = { x0, y0, x1, y1, idx: ci };
    }
  }
  // 保留阈值：≥主体 0.5% 或 ≥240px 的独立块再进一步判颜色；
  // 贴着主体包围盒（外扩 6%）的彩色小块（分离的袖子/蝴蝶结/发饰）也保。
  // 块内 72% 以上像素都是底色（浅灰/白）→ 判为背景残影（灰弧/灰晕）删；主体最大域永远保。
  const minKeep = Math.max(240, Math.floor(largest * 0.005));
  const nearSubject = (c: number[]): boolean => {
    const m = Math.max(4, Math.round(w * 0.06));
    for (const p of c) {
      const x = p % w;
      const y = (p - x) / w;
      if (x >= largestBox.x0 - m && x <= largestBox.x1 + m && y >= largestBox.y0 - m && y <= largestBox.y1 + m) return true;
    }
    return false;
  };
  const keptCore = new Uint8Array(w * h);
  for (let ci = 0; ci < comps.length; ci++) {
    const c = comps[ci];
    if (ci !== largestBox.idx && c.length < minKeep && !nearSubject(c)) continue;
    if (c.length !== largest) {
      let bgish = 0;
      for (const p of c) if (bgDist(p * 4) <= 178) bgish++;
      if (bgish / c.length > 0.72) continue; // 底色为主的块 = 背景残影 → 删
    }
    for (const p of c) keptCore[p] = 1;
  }
  // 开运算第二步：保留核向外扩 1px 复原主体边界（只在原不透明像素上扩）
  const keepMask = new Uint8Array(w * h);
  const coreAt = (x: number, y: number) =>
    x >= 0 && x < w && y >= 0 && y < h && keptCore[y * w + x] === 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!opaqueMask[p]) continue;
      let near = keptCore[p] === 1;
      if (!near) {
        outer: for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (coreAt(x + dx, y + dy)) { near = true; break outer; }
          }
        }
      }
      if (near) keepMask[p] = 1;
    }
  }

  // 6) v4.9.17 内孔洞回填（机主令「上传的样式有的地方是空白」根治）：
  //    对「将被变透明」的像素从四边 BFS——没能从外部波及的透明区域 = 被主体
  //    包住的内部孔洞（脸/躯干被误吃成的空白）→ 整片恢复不透明（颜色本来还在 data 里）。
  //    四肢间真正的镂空若被一并回填只是一小块贴色，远好过脸没了。
  const willTransparent = (p: number) => removed[p] === 1 || keepMask[p] === 0;
  const reach = new Uint8Array(w * h);
  const holeQueue: number[] = [];
  const pushT = (x: number, y: number) => {
    const p = y * w + x;
    if (reach[p] || !willTransparent(p)) return;
    reach[p] = 1;
    holeQueue.push(p);
  };
  for (let x = 0; x < w; x++) {
    pushT(x, 0);
    pushT(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    pushT(0, y);
    pushT(w - 1, y);
  }
  while (holeQueue.length) {
    const p = holeQueue.pop() as number;
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) pushT(x - 1, y);
    if (x < w - 1) pushT(x + 1, y);
    if (y > 0) pushT(x, y - 1);
    if (y < h - 1) pushT(x, y + 1);
  }
  let holeCount = 0;
  for (let p = 0; p < w * h; p++) {
    if (willTransparent(p) && !reach[p]) {
      keepMask[p] = 1;
      removed[p] = 0;
      holeCount++;
    }
  }

  // 7) 写 alpha：非保留的像素全透明
  for (let p = 0; p < w * h; p++) {
    if (removed[p] || !keepMask[p]) data[p * 4 + 3] = 0;
  }
  // 保底判定：清理+回填后主体还是剩不下（<4% 或最大连域 <0.6%）→ 判定去底失败，
  // 保留原图（调用方走不透明 JPEG 兜底）；内孔回填量过大（>25%，说明判定已乱）同样放弃
  let keptCount = 0;
  for (let p = 0; p < w * h; p++) if (data[p * 4 + 3] > 24) keptCount++;
  if (keptCount < w * h * 0.04 || largest < w * h * 0.006) return false;
  if (holeCount > w * h * 0.25) return false;
  return true;
}

/** alpha 通道 3×3 均值羽化一遍（只动 alpha，不动颜色——边缘软但不晕色） */
function featherAlpha(data: Uint8ClampedArray, w: number, h: number) {
  const src = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) src[p] = data[p * 4 + 3];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          sum += src[yy * w + xx];
          n++;
        }
      }
      data[(y * w + x) * 4 + 3] = sum / n;
    }
  }
}

/**
 * 处理上传的自定义悬浮球立绘（灰白球风格的灰白管线外的唯一入口）。
 * 抛错场景：文件不是图片/解码失败——由调用方 toast。
 */
export async function processCustomBallImage(file: File): Promise<ProcessedCustomSkin> {
  const img = await loadImage(file);

  // 高度归一 ≤566 / 宽度上限 566（超宽横图按宽缩，保 aspect）
  const scale = Math.min(1, TARGET_H / img.naturalHeight, TARGET_W / img.naturalWidth || 0);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('画布初始化失败');
  ctx.drawImage(img, 0, 0, w, h);
  URL.revokeObjectURL(img.src);

  const imageData = ctx.getImageData(0, 0, w, h);
  // v4.9.15：源图自带透明通道（PNG 贴纸/已去底立绘）→ 导出始终用 PNG 保 alpha
  // （JPEG 会把透明压成黑底——「身体发黑/空白」的另一路来源）
  const srcHasAlpha = (() => {
    const d = imageData.data;
    for (let p = 3; p < d.length; p += 4) {
      if (d[p] < 250) return true;
    }
    return false;
  })();
  const bgRemoved = srcHasAlpha ? false : floodRemoveBackground(imageData.data, w, h);
  if (bgRemoved) featherAlpha(imageData.data, w, h);
  ctx.putImageData(imageData, 0, 0);

  // 去底成功 / 源图带 alpha → PNG（保 alpha）；否则 JPEG（体积小）
  const dataUrl = bgRemoved || srcHasAlpha ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.9);
  const aspect = w / h;
  return { dataUrl, aspect, bgRemoved };
}
