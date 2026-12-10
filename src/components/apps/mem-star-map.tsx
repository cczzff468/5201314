'use client';

/**
 * 星空模式 · 自由星图 v3（v2.5.13 机主令「星星改五角星 + 滑动/缩放卡顿根修」）
 * ---------------------------------------------------------------------------
 * 渲染架构（性能根修：全程单 canvas，手势帧内零 React 工作）：
 * - 星云 / 记忆星 / 星轨连线 / 摘要标签 / 记忆卡片 / 选中光环全部画在
 *   【一块 canvas】上——旧版每条记忆一个 DOM 按钮 + box-shadow 光晕，几百个按钮的
 *   布局/绘制成本就是「一卡一卡」的根源；星星从 N 个 DOM 元素改为 canvas 绘制后，
 *   拖动/捏合全程只剩 GPU 合成的画布重绘（drawImage 上屏，零 filter/blur）；
 * - 记忆星 = 五角星（☆）：按「类别色 × 联系人光晕色」预渲染 offscreen 精灵（五角星
 *   白核径向渐变 + 光晕），drawImage 缩放上屏——任何倍数都是锐利光点；
 * - 相机 = { scale, tx, ty }：手势过程只改 camRef + rAF 重绘，**帧内零 setState**；
 *   捏合目标走 rAF lerp（系数 0.2）插值，松手平移带惯性衰减（0.95/帧）+ 越界弹簧
 *   回弹，双击缩放走 easeOutCubic 缓动；
 * - 实时倍数读数（右上角胶囊）：draw 循环里直写 DOM textContent（不走 React）；
 *   LOD 档位（<0.8 远景全貌 / ≥0.8 摘要标签 / ≥2.2 完整卡片+星轨连线）跨越阈值时
 *   只切换 canvas 画什么，不触发任何 React 更新；
 * - 手势区 touch-action: none + 全 passive 监听（手势路径零 preventDefault）；
 *   视口容器 contain: strict 独立合成层，画布 will-change: transform。
 *
 * 交互：单指平移（越界阻尼 + 松手回弹）/ 双指捏合 0.5x~4x（中点锚定不漂移）/
 * 滚轮缩放（桌面，光标锚定）/ 双击空白远景↔近景 / 点击星星 → 中央毛玻璃弹窗。
 *
 * 无障碍：prefers-reduced-motion 时星点静止（闪烁停、惯性停、相机动画瞬时，
 * rAF 空闲即停不再空转）；顶部 −/+ 缩放钮；搜索/过滤/弹窗全键盘可达。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Clock,
  Gem,
  History,
  Landmark,
  Layers,
  Loader2,
  Pencil,
  Search,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import {
  deleteCore,
  deleteFragment,
  deleteLongTerm,
  listCores,
  listFragments,
  listLongTerm,
  updateCore,
  updateFragment,
  updateLongTerm,
  type MemCore,
  type MemFragment,
  type MemLongTerm,
  type MemWeight,
} from '@/lib/memory';

// ---------------- 常量 ----------------

/** 缩放范围（机主令：0.5x ~ 4x） */
const MIN_SCALE = 0.5;
const MAX_SCALE = 4;
/** 世界画布 = 视口 × 3.2（机主令「星空画布 3~4 倍屏幕」） */
const WORLD_MULT = 3.2;
/** LOD 档位：<0.8 远景全貌 / ≥0.8 摘要标签 / ≥2.2 完整卡片+星轨连线 */
const LOD_FAR = 0.8;
const LOD_NEAR = 2.2;
/** 拖动阻尼系数（越界后跟手位移的比例）+ 松手弹回 */
const EDGE_DAMP = 0.22;
/** 边缘允许拖出的弹性余量（屏幕 px） */
const EDGE_MARGIN_PX = 90;
/** 捏合 rAF lerp 插值系数（机主规格 ~0.2） */
const PINCH_LERP = 0.2;
/** 松手惯性衰减（0.95/帧 @60fps） */
const INERTIA_DAMP = 0.95;
/** 触发惯性的最小甩动速度（屏幕 px/帧） */
const INERTIA_MIN_V = 2.2;

/** 联系人星轨配色（同联系人星点光晕 / 连线同色） */
const LINK_COLORS = [
  '#8FB8FF',
  '#FFD9A0',
  '#B8A8FF',
  '#9FE8D8',
  '#FFB3C8',
  '#A8E6A3',
  '#FFE59E',
  '#A8C8FF',
];

type Lod = 'far' | 'mid' | 'near';

// ---------------- 类型 ----------------

/** 星星类别（碎片/核心/长期） */
type StarKind = 'frag' | 'ltm' | 'long';
type StarFilter = 'all' | StarKind;

/** 星图上的一颗星（一条记忆的展示形态） */
interface StarItem {
  key: string;
  id: string;
  kind: StarKind;
  contactId: string;
  contactName: string;
  content: string;
  createdAt: number;
  /** 仅碎片：权重（星星大小分档） */
  weight: MemWeight;
  /** 微暗（已过期/已更新/已入长期/已归档——不再参与召回的记忆星光稍暗） */
  dim: boolean;
}

/** 世界坐标（px，原点 = 世界画布左上角） */
interface StarPos {
  x: number;
  y: number;
}

/** 联系人星系（聚簇中心 + 半径 + 星轨色） */
interface Cluster {
  cx: number;
  cy: number;
  r: number;
  color: string;
}

/** 相机（世界 → 屏幕：sx = wx*scale + tx） */
interface Cam {
  scale: number;
  tx: number;
  ty: number;
}

/** 画布绘制条目（React 低频重建，draw 循环只读） */
interface DrawItem {
  it: StarItem;
  p: StarPos;
  /** 五角星白核渐变的类别色 */
  core: string;
  /** 光晕色（联系人星系色，缺省类别色） */
  glow: string;
  /** 五角星外半径（世界 px @1x） */
  ro: number;
  /** 搜索/过滤变暗 */
  dim: boolean;
  /** 闪烁相位/角速度（hash 确定性） */
  phase: number;
  speed: number;
}

// ---------------- 确定性随机 ----------------

/** FNV-1a 字符串散列（星星坐标/闪烁相位的确定性种子） */
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// v2.5.14：背景星尘三层装饰（小圆球）已整层删除——星空上只有记忆星
// （一条记忆一颗五角星，记忆多一颗星就多一颗），mulberry32/背景尘生成器随之退场

// ---------------- 记忆星星规格 ----------------

/** 五角星外接圆半径（屏幕 px @1x）。
 *  v2.5.15（机主令「刚点进去星空页看不见星星」根修）：旧规格半径 1.1~4.3px——五角星本体
 *  仅 2~8px，在 1x 视觉上与背景星尘无异（看不见轮廓）——整体放大：碎片 3~4.8 / 核心 5 /
 *  长期 6.5，1x 打开即见明显五角星，缩放后依然锐利 */
function starRadius(it: StarItem): number {
  if (it.kind === 'long') return 6.5;
  if (it.kind === 'ltm') return 5;
  if (it.weight === 'high') return 4.8;
  if (it.weight === 'low') return 3;
  return 3.75;
}

/** 星色（五角星白核渐变 + 缺省光晕）：长期=暖金 / 核心=蓝白 / 碎片=柔白蓝 */
function starColor(it: StarItem): { core: string; glow: string } {
  if (it.kind === 'long') return { core: '#FFE9BE', glow: 'rgba(255, 214, 138, 0.9)' };
  if (it.kind === 'ltm') return { core: '#DDEBFF', glow: 'rgba(158, 195, 255, 0.9)' };
  return { core: '#E6EDFC', glow: 'rgba(176, 200, 255, 0.75)' };
}

const KIND_LABEL: Record<StarKind, string> = { frag: '碎片', ltm: '核心', long: '长期' };

// v2.5.15 机主令「星海漫游模式把下面的文字删除，只显示星星」：中景摘要文字标签已整段
// 删除——远/中景（星海漫游）只剩五角星星点，仅近景（记忆特写）显示完整卡片；
// 「星海漫游/记忆特写」标签提示胶囊亦已删除（lodShown/lodText 等随之退场）

// ---------------- 布局：按联系人聚簇 ----------------

/** 世界布局：联系人 → 星系中心（铺在世界中央 ≈1.2 倍视口区域，打开 1x 即见全貌）；
 *  每条记忆 → 星系内黄金角散布（长期靠星系核、核心居中、碎片在外缘），
 *  星系之间留出大片暗区。同一批记忆坐标稳定（hash 驱动）。 */
function computeLayout(
  items: StarItem[],
  contacts: ContactRecord[],
  world: { w: number; h: number },
  view: { w: number; h: number }
): { pos: Map<string, StarPos>; clusters: Map<string, Cluster> } {
  const pos = new Map<string, StarPos>();
  const clusters = new Map<string, Cluster>();

  const perContact = new Map<string, StarItem[]>();
  for (const it of items) {
    const arr = perContact.get(it.contactId);
    if (arr) arr.push(it);
    else perContact.set(it.contactId, [it]);
  }

  const ids = contacts.map((c) => c.id).filter((id) => perContact.has(id));
  const n = Math.max(1, ids.length);
  const areaW = Math.min(world.w, view.w * 1.2);
  const areaH = Math.min(world.h, view.h * 1.2);
  const originX = (world.w - areaW) / 2 + areaW * 0.06;
  const originY = (world.h - areaH) / 2 + areaH * 0.06;
  const aspect = areaW / areaH;
  const cols = Math.max(1, Math.ceil(Math.sqrt(n * aspect)));
  const rows = Math.ceil(n / cols);
  const cellW = (areaW * 0.88) / cols;
  const cellH = (areaH * 0.88) / rows;

  ids.forEach((cid, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const h = hashStr(`cluster-${cid}`);
    const jx = (((h >>> 5) % 1000) / 1000 - 0.5) * cellW * 0.38;
    const jy = (((h >>> 17) % 1000) / 1000 - 0.5) * cellH * 0.38;
    const count = perContact.get(cid)!.length;
    const cr = Math.min(cellW, cellH) * (0.24 + Math.min(0.16, count * 0.007));
    clusters.set(cid, {
      cx: originX + (col + 0.5) * cellW + jx,
      cy: originY + (row + 0.5) * cellH + jy,
      r: cr,
      color: LINK_COLORS[hashStr(`link-${cid}`) % LINK_COLORS.length],
    });
  });

  perContact.forEach((list, cid) => {
    const cl = clusters.get(cid);
    if (!cl) return;
    list.forEach((it, i) => {
      const h = hashStr(it.key);
      const ang = i * 2.39996 + ((h % 1000) / 1000) * 0.55;
      const zone = it.kind === 'long' ? 0.42 : it.kind === 'ltm' ? 0.68 : 1;
      const rr = cl.r * zone * (0.3 + 0.7 * ((h >>> 8) % 1000) / 1000);
      const x = cl.cx + Math.cos(ang) * rr + (((h >>> 3) % 100) / 100 - 0.5) * 22;
      const y = cl.cy + Math.sin(ang) * rr + (((h >>> 21) % 100) / 100 - 0.5) * 22;
      pos.set(it.key, {
        x: Math.min(world.w - 16, Math.max(16, x)),
        y: Math.min(world.h - 16, Math.max(16, y)),
      });
    });
  });

  return { pos, clusters };
}

/** 同联系人星轨连线（MST 最小生成树，Prim O(n²)——记忆星本就聚簇，连线短而自然） */
function mstEdges(pts: StarPos[]): [number, number][] {
  const n = pts.length;
  if (n < 2) return [];
  const edges: [number, number][] = [];
  const inTree = new Array<boolean>(n).fill(false);
  const bestDist = new Array<number>(n).fill(Infinity);
  const bestFrom = new Array<number>(n).fill(-1);
  inTree[0] = true;
  for (let i = 1; i < n; i++) {
    const dx = pts[i].x - pts[0].x;
    const dy = pts[i].y - pts[0].y;
    bestDist[i] = dx * dx + dy * dy;
    bestFrom[i] = 0;
  }
  for (let k = 1; k < n; k++) {
    let mi = -1;
    let md = Infinity;
    for (let i = 0; i < n; i++) {
      if (!inTree[i] && bestDist[i] < md) {
        md = bestDist[i];
        mi = i;
      }
    }
    if (mi < 0) break;
    inTree[mi] = true;
    edges.push([bestFrom[mi], mi]);
    for (let i = 0; i < n; i++) {
      if (!inTree[i]) {
        const dx = pts[i].x - pts[mi].x;
        const dy = pts[i].y - pts[mi].y;
        const d = dx * dx + dy * dy;
        if (d < bestDist[i]) {
          bestDist[i] = d;
          bestFrom[i] = mi;
        }
      }
    }
  }
  return edges;
}

/** 同联系人星轨连线绘制清单（世界坐标线段；≥2.2x 才上屏） */
function computeLinks(
  items: StarItem[],
  pos: Map<string, StarPos>,
  clusters: Map<string, Cluster>
): { x1: number; y1: number; x2: number; y2: number; color: string }[] {
  const out: { x1: number; y1: number; x2: number; y2: number; color: string }[] = [];
  const byContact = new Map<string, StarItem[]>();
  for (const it of items) {
    const arr = byContact.get(it.contactId);
    if (arr) arr.push(it);
    else byContact.set(it.contactId, [it]);
  }
  byContact.forEach((list, cid) => {
    if (list.length < 2 || list.length > 64) return;
    const pts = list.map((it) => pos.get(it.key)).filter(Boolean) as StarPos[];
    if (pts.length < 2) return;
    const color = clusters.get(cid)?.color ?? '#8FB8FF';
    for (const [a, b] of mstEdges(pts)) {
      out.push({ x1: pts[a].x, y1: pts[a].y, x2: pts[b].x, y2: pts[b].y, color });
    }
  });
  return out;
}

// ---------------- 五角星精灵（预渲染 offscreen） ----------------

/** 精灵设计规格：外半径 12px，光晕半径 30px（五角星本体占比更高——光晕过大会把星形
 *  读成圆点），画布 64×64（drawImage 时按需缩放） */
const SPRITE_R = 12;
const SPRITE_GLOW = 30;
const SPRITE_SIZE = 64;

/** 颜色（#RRGGBB / rgb / rgba）→ 指定透明度 rgba 字符串 */
function rgbaOf(color: string, a: number): string {
  if (color.startsWith('rgba')) return color.replace(/[\d.]+\)$/, `${a})`);
  if (color.startsWith('rgb(')) return color.replace(')', `, ${a})`);
  const hex = color.replace('#', '');
  if (hex.length === 6) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  return color;
}

/** 五角星路径（一角朝上；ratio = 内外半径比，越小越尖） */
function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, ratio = 0.42) {
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const ao = -Math.PI / 2 + (i * Math.PI * 2) / 5;
    ctx.lineTo(cx + Math.cos(ao) * r, cy + Math.sin(ao) * r);
    const ai = ao + Math.PI / 5;
    ctx.lineTo(cx + Math.cos(ai) * r * ratio, cy + Math.sin(ai) * r * ratio);
  }
  ctx.closePath();
}

/** 精灵缓存（类别白核色 × 光晕色；上限 64 组防膨胀） */
const spriteCache = new Map<string, HTMLCanvasElement>();

/** 预渲染一颗五角星精灵：径向渐变光晕（零 blur）+ 白核→类别色→光晕色五角星本体 */
function starSprite(core: string, glow: string): HTMLCanvasElement | null {
  const key = `${core}|${glow}`;
  const cached = spriteCache.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = SPRITE_SIZE;
  cv.height = SPRITE_SIZE;
  const c = cv.getContext('2d');
  if (!c) return null;
  const m = SPRITE_SIZE / 2;
  // 光晕：径向渐变（本体零 blur，禁 filter:blur）——紧凑光晕（核心占比高，星形不被淹没）
  const gg = c.createRadialGradient(m, m, SPRITE_R * 0.3, m, m, SPRITE_GLOW);
  gg.addColorStop(0, rgbaOf(glow, 0.46));
  gg.addColorStop(0.45, rgbaOf(glow, 0.16));
  gg.addColorStop(1, rgbaOf(glow, 0));
  c.fillStyle = gg;
  c.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  // 五角星本体：白核 → 类别色 → 光晕色（锐利边缘）
  const sg = c.createRadialGradient(m, m - SPRITE_R * 0.16, 0, m, m, SPRITE_R);
  sg.addColorStop(0, '#FFFFFF');
  sg.addColorStop(0.55, core);
  sg.addColorStop(1, rgbaOf(glow, 0.94));
  c.fillStyle = sg;
  starPath(c, m, m, SPRITE_R);
  c.fill();
  spriteCache.set(key, cv);
  if (spriteCache.size > 64) {
    const oldest = spriteCache.keys().next().value;
    if (oldest !== undefined) spriteCache.delete(oldest);
  }
  return cv;
}

// ---------------- 记忆卡片文本换行（measureText 缓存） ----------------

const CARD_W = 178;
const CARD_PAD_X = 11;
const CARD_PAD_Y = 8;
const CARD_TEXT_W = CARD_W - CARD_PAD_X * 2;

let measureCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx;
  measureCtx = null;
  if (typeof document !== 'undefined') {
    try {
      measureCtx = document.createElement('canvas').getContext('2d');
    } catch {
      measureCtx = null;
    }
  }
  return measureCtx;
}

const FONT_BODY = '400 11.5px system-ui, -apple-system, "PingFang SC", sans-serif';
const FONT_HEAD = '600 10px system-ui, -apple-system, "PingFang SC", sans-serif';
const FONT_KIND = '400 9.5px system-ui, -apple-system, "PingFang SC", sans-serif';
const FONT_LABEL = '500 10.5px system-ui, -apple-system, "PingFang SC", sans-serif';

const wrapCache = new Map<string, string[]>();

/** 卡片正文两行换行（measureText + 缓存；超出加省略号） */
function wrapCardLines(key: string, content: string): string[] {
  const ck = `${key}|${content}`;
  const cached = wrapCache.get(ck);
  if (cached) return cached;
  const ctx = getMeasureCtx();
  const text = content.replace(/\s+/g, ' ').trim();
  let out: string[];
  if (!ctx || !text) {
    out = [text.slice(0, 26)];
  } else {
    ctx.font = FONT_BODY;
    const lines: string[] = [];
    let line = '';
    for (const ch of text) {
      const next = line + ch;
      if (ctx.measureText(next).width > CARD_TEXT_W && line) {
        lines.push(line);
        line = ch === ' ' ? '' : ch;
        if (lines.length === 2) break;
      } else {
        line = next;
      }
    }
    if (line && lines.length < 2) lines.push(line);
    if (lines.length === 2 && lines.join('').length < text.length) {
      let l = lines[1];
      while (l && ctx.measureText(l + '…').width > CARD_TEXT_W) l = l.slice(0, -1);
      lines[1] = l + '…';
    }
    out = lines.length ? lines : [''];
  }
  if (wrapCache.size > 800) wrapCache.clear();
  wrapCache.set(ck, out);
  return out;
}

/** 圆角矩形路径（不依赖较新的 ctx.roundRect） */
function rrPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
}

// ---------------- 主组件 ----------------

export default function MemStarMap({
  contacts,
  loaded,
  showToast,
}: {
  contacts: ContactRecord[];
  loaded: boolean;
  showToast: (m: string) => void;
}) {
  // ---- 数据状态（低频 React；编辑/删除后重读 localStorage 重建星图） ----
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StarFilter>('all');
  const [selected, setSelected] = useState<StarItem | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const [rev, setRev] = useState(0);
  const [reduced, setReduced] = useState(false);

  // ---- DOM / 画布引用 ----
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef({ w: 1, h: 1 });
  const zoomValRef = useRef<HTMLSpanElement | null>(null);
  const zoomShownRef = useRef(-1);

  // ---- 相机（手势高频直写 ref；帧内零 React） ----
  const camRef = useRef<Cam>({ scale: 1, tx: 0, ty: 0 });
  /** 捏合目标（rAF lerp 逼近；松手后继续收敛） */
  const pinchTargetRef = useRef<Cam | null>(null);
  /** 相机缓动动画（双击缩放 / 越界回弹 / −/+ 钮） */
  const animRef = useRef<{ from: Cam; to: Cam; t0: number; dur: number } | null>(null);
  /** 松手惯性（屏幕 px/帧，0.95/帧衰减） */
  const inertiaRef = useRef<{ vx: number; vy: number } | null>(null);
  const reducedRef = useRef(false);
  const rafRef = useRef(0);
  const dirtyRef = useRef(true);

  // ---- 手势簿记 ----
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const panLastRef = useRef({ x: 0, y: 0 });
  const velRef = useRef({ vx: 0, vy: 0, t: 0 });
  const pinchRef = useRef<null | {
    d0: number;
    cx0: number;
    cy0: number;
    cam0: Cam;
  }>(null);
  const movedRef = useRef(0);
  const tapRef = useRef({ t: 0, x: 0, y: 0 });

  useEffect(() => {
    const on = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    reducedRef.current = on;
    setReduced(on);
    dirtyRef.current = true;
  }, []);

  // ---- 视口尺寸 → 世界尺寸 ----
  const [vp, setVp] = useState({ w: 390, h: 520 });
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) setVp({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const world = useMemo(
    () => ({ w: Math.max(1150, vp.w * WORLD_MULT), h: Math.max(1600, vp.h * WORLD_MULT) }),
    [vp]
  );
  /** 世界尺寸 ref（clampCam/手势闭包经 ref 读最新值，永不留过期闭包） */
  const worldRef = useRef(world);
  worldRef.current = world;

  // ---- 记忆 → 星星清单 ----
  const items = useMemo<StarItem[]>(() => {
    if (!loaded) return [];
    const out: StarItem[] = [];
    for (const c of contacts) {
      const name = displayNameOf(c) || c.name;
      for (const f of listFragments(c.id) as MemFragment[]) {
        out.push({
          key: `frag-${f.id}`,
          id: f.id,
          kind: 'frag',
          contactId: c.id,
          contactName: name,
          content: f.content,
          createdAt: f.sourceTime ?? f.createdAt,
          weight: f.weight ?? 'normal',
          dim: Boolean(f.expiredAt || f.supersededAt || f.consumedAt),
        });
      }
      for (const m of listCores(c.id) as MemCore[]) {
        out.push({
          key: `ltm-${m.id}`,
          id: m.id,
          kind: 'ltm',
          contactId: c.id,
          contactName: name,
          content: m.content,
          createdAt: m.createdAt,
          weight: 'normal',
          dim: Boolean(m.archivedAt || m.supersededAt),
        });
      }
      for (const l of listLongTerm(c.id) as MemLongTerm[]) {
        out.push({
          key: `long-${l.id}`,
          id: l.id,
          kind: 'long',
          contactId: c.id,
          contactName: name,
          content: l.content,
          createdAt: l.createdAt,
          weight: 'normal',
          dim: false,
        });
      }
    }
    return out;
  }, [contacts, loaded, rev]);

  const { pos, clusters } = useMemo(
    () => computeLayout(items, contacts, world, vp),
    [items, contacts, world, vp]
  );

  /** 画布绘制清单（低频重建：数据/搜索/过滤变化时；draw 循环只读引用） */
  const drawData = useMemo<DrawItem[]>(() => {
    const q = query.trim().toLowerCase();
    return items.reduce<DrawItem[]>((acc, it) => {
      const p = pos.get(it.key);
      if (!p) return acc;
      const dim =
        (filter !== 'all' && it.kind !== filter) ||
        (q !== '' && !it.content.toLowerCase().includes(q) && !it.contactName.toLowerCase().includes(q));
      const h = hashStr(`tw-${it.key}`);
      const col = starColor(it);
      acc.push({
        it,
        p,
        core: col.core,
        glow: clusters.get(it.contactId)?.color ?? col.glow,
        ro: starRadius(it),
        dim,
        phase: ((h >>> 7) % 6283) / 1000,
        speed: (Math.PI * 2) / (2400 + (h % 2600)),
      });
      return acc;
    }, []);
  }, [items, pos, clusters, query, filter]);

  const drawDataRef = useRef<DrawItem[]>(drawData);
  drawDataRef.current = drawData;

  /** 星轨连线（世界坐标；≥2.2x 才绘制） */
  const links = useMemo(() => computeLinks(items, pos, clusters), [items, pos, clusters]);
  const linksRef = useRef(links);
  linksRef.current = links;

  /** v2.5.14 机主令「把上面的小圆球全部删除，记忆多一个就出现一颗星」：背景星尘（三层装饰圆点/
   *  亮星）整层删除——星空上只有记忆星（一条记忆一颗五角星），星云底色保留 */

  /** 星云（2 团，随相机变换）：世界坐标固定，营造深空层次 */
  const nebulas = useMemo(
    () => [
      { x: world.w * 0.3, y: world.h * 0.26, r: Math.min(world.w, world.h) * 0.42, hue: 232 },
      { x: world.w * 0.72, y: world.h * 0.68, r: Math.min(world.w, world.h) * 0.5, hue: 258 },
    ],
    [world]
  );
  const nebulaRef = useRef(nebulas);
  nebulaRef.current = nebulas;

  const selectedRef = useRef<StarItem | null>(selected);
  selectedRef.current = selected;

  // ---- 相机工具（全部只读 ref，闭包永不过期；手势/rAF 闭包共用） ----

  const vpSize = useCallback(() => {
    const el = viewportRef.current;
    return { w: el?.clientWidth || vp.w, h: el?.clientHeight || vp.h };
  }, [vp]);

  /** vpSize 的 ref 版（rAF/手势闭包共用，避免闭包依赖重建） */
  const vpSizeRef = useRef(vpSize);
  vpSizeRef.current = vpSize;

  /** 相机硬边界（世界必须覆盖视口或贴边） */
  const clampCam = useCallback((c: Cam): Cam => {
    const { w: vpw, h: vph } = vpSizeRef.current();
    const wd = worldRef.current;
    const m = EDGE_MARGIN_PX / c.scale;
    const minX = -m;
    const minY = -m;
    const maxX = wd.w - vpw / c.scale + m;
    const maxY = wd.h - vph / c.scale + m;
    const camX = Math.min(Math.max(-c.tx / c.scale, minX), maxX);
    const camY = Math.min(Math.max(-c.ty / c.scale, minY), maxY);
    return { scale: c.scale, tx: -camX * c.scale, ty: -camY * c.scale };
  }, []);

  /** 是否越界（决定松手回弹） */
  const isOutsideCam = useCallback((c: Cam): boolean => {
    const { w: vpw, h: vph } = vpSizeRef.current();
    const wd = worldRef.current;
    const m = EDGE_MARGIN_PX / c.scale;
    const camX = -c.tx / c.scale;
    const camY = -c.ty / c.scale;
    return (
      camX < -m - 1 ||
      camX > wd.w - vpw / c.scale + m + 1 ||
      camY < -m - 1 ||
      camY > wd.h - vph / c.scale + m + 1
    );
  }, []);

  // ---- rAF 主循环（手势/动画/惯性推进 + 画布重绘；空闲且 reduced 时自动停） ----

  /** 相机推进一帧：捏合 lerp → 缓动动画 → 惯性衰减（优先级从高到低） */
  const stepCam = useCallback(() => {
    const pt = pinchTargetRef.current;
    if (pt) {
      const c = camRef.current;
      const k = reducedRef.current ? 1 : PINCH_LERP;
      const ns = c.scale + (pt.scale - c.scale) * k;
      const ntx = c.tx + (pt.tx - c.tx) * k;
      const nty = c.ty + (pt.ty - c.ty) * k;
      if (
        !reducedRef.current &&
        Math.abs(pt.scale - ns) < 0.0004 &&
        Math.abs(pt.tx - ntx) < 0.3 &&
        Math.abs(pt.ty - nty) < 0.3
      ) {
        camRef.current = { ...pt };
        pinchTargetRef.current = null;
      } else {
        camRef.current = { scale: ns, tx: ntx, ty: nty };
      }
      return;
    }
    const a = animRef.current;
    if (a) {
      const k = Math.min(1, (performance.now() - a.t0) / a.dur);
      const e = 1 - Math.pow(1 - k, 3);
      camRef.current = {
        scale: a.from.scale + (a.to.scale - a.from.scale) * e,
        tx: a.from.tx + (a.to.tx - a.from.tx) * e,
        ty: a.from.ty + (a.to.ty - a.from.ty) * e,
      };
      if (k >= 1) animRef.current = null;
      return;
    }
    const inertia = inertiaRef.current;
    if (inertia) {
      const cam = camRef.current;
      camRef.current = { scale: cam.scale, tx: cam.tx + inertia.vx, ty: cam.ty + inertia.vy };
      const vx = inertia.vx * INERTIA_DAMP;
      const vy = inertia.vy * INERTIA_DAMP;
      inertiaRef.current = Math.abs(vx) < 0.05 && Math.abs(vy) < 0.05 ? null : { vx, vy };
      // 冲出边界：惯性让位弹簧回弹
      if (isOutsideCam(camRef.current)) {
        inertiaRef.current = null;
        animRef.current = {
          from: { ...camRef.current },
          to: clampCam(camRef.current),
          t0: performance.now(),
          dur: 460,
        };
      }
    }
  }, [clampCam, isOutsideCam]);

  // ---------------- 画布绘制（全部读 ref；帧内零 React 工作） ----------------

  const drawFrame = useCallback((t: number) => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const { w, h } = sizeRef.current;
    const cam = camRef.current;
    const lod: Lod = cam.scale < LOD_FAR ? 'far' : cam.scale < LOD_NEAR ? 'mid' : 'near';
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = 1;

    // ① 星云（径向渐变，极淡，随相机变换）
    for (const nb of nebulaRef.current) {
      const cx = nb.x * cam.scale + cam.tx;
      const cy = nb.y * cam.scale + cam.ty;
      const r = nb.r * cam.scale;
      if (cx + r < 0 || cx - r > w || cy + r < 0 || cy - r > h) continue;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, `hsla(${nb.hue}, 70%, 58%, 0.09)`);
      g.addColorStop(0.55, `hsla(${nb.hue}, 62%, 44%, 0.04)`);
      g.addColorStop(1, 'hsla(232, 60%, 20%, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }

    // ② （v2.5.14 已删）背景星尘三层装饰——小圆球全部删除，一条记忆一颗五角星

    // ③ 星轨连线（近景：同色 = 同一个人）
    if (lod === 'near') {
      ctx.lineWidth = 1.1;
      ctx.globalAlpha = 0.26;
      for (const l of linksRef.current) {
        const x1 = l.x1 * cam.scale + cam.tx;
        const y1 = l.y1 * cam.scale + cam.ty;
        const x2 = l.x2 * cam.scale + cam.tx;
        const y2 = l.y2 * cam.scale + cam.ty;
        if (Math.max(x1, x2) < -20 || Math.min(x1, x2) > w + 20) continue;
        if (Math.max(y1, y2) < -20 || Math.min(y1, y2) > h + 20) continue;
        ctx.strokeStyle = l.color;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // ④ 记忆星（五角星精灵 + 呼吸闪烁）
    const data = drawDataRef.current;
    const twinkle = !reducedRef.current;
    for (const d of data) {
      const sx = d.p.x * cam.scale + cam.tx;
      const sy = d.p.y * cam.scale + cam.ty;
      if (sx < -60 || sx > w + 60 || sy < -60 || sy > h + 60) continue;
      const sp = starSprite(d.core, d.glow);
      if (!sp) continue;
      /** 星光峰值亮度：变暗 0.13 / 沉淀 0.55 / 正常 0.95 */
      const max = d.dim ? 0.13 : d.it.dim ? 0.55 : 0.95;
      const k = twinkle ? 0.66 + 0.34 * (0.5 + 0.5 * Math.sin(t * d.speed + d.phase)) : 1;
      const ro = Math.max(1.05, d.ro * cam.scale);
      const size = (ro / SPRITE_R) * SPRITE_SIZE;
      ctx.globalAlpha = max * k;
      ctx.drawImage(sp, sx - size / 2, sy - size / 2, size, size);
    }
    ctx.globalAlpha = 1;

    // ⑤ （v2.5.15 已删）中景摘要文字标签——机主令「星海漫游模式只显示星星」：
    //    远/中景只剩五角星星点，仅近景（记忆特写）画完整卡片

    // ⑥ 完整记忆卡片（近景：类别点 + 联系人名 + 正文两行，屏幕恒定大小；
    //    避开顶部透明头部/悬浮搜索框/缩放钮和底部类别筛选栏——被悬浮栏遮住的卡片不画）
    if (lod === 'near') {
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      let cards = 0;
      for (const d of data) {
        if (cards >= 120) break;
        const sx = d.p.x * cam.scale + cam.tx;
        const sy = d.p.y * cam.scale + cam.ty;
        if (sy < 176 || sy > h - 66) continue;
        if (sx < -CARD_W - 40 || sx > w + CARD_W + 40) continue;
        cards++;
        const lines = wrapCardLines(d.it.key, d.it.content);
        const alpha = d.dim ? 0.35 : 1;
        const cH = CARD_PAD_Y * 2 + 12 + 6 + Math.max(1, lines.length) * 16.5;
        const flip = sx + 13 + CARD_W > w - 8;
        const x = flip ? sx - 13 - CARD_W : sx + 13;
        const y = sy - cH / 2;
        ctx.globalAlpha = alpha;
        rrPath(ctx, x, y, CARD_W, cH, 12);
        ctx.fillStyle = 'rgba(13, 18, 42, 0.88)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
        ctx.lineWidth = 1;
        ctx.stroke();
        // 头部：类别色点 + 联系人名 + 类别
        ctx.beginPath();
        ctx.arc(x + CARD_PAD_X + 2.5, y + CARD_PAD_Y + 6, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = d.glow;
        ctx.fill();
        ctx.font = FONT_HEAD;
        ctx.fillStyle = d.glow;
        const name = d.it.contactName;
        ctx.fillText(name, x + CARD_PAD_X + 9, y + CARD_PAD_Y + 6.5);
        const nameW = ctx.measureText(name).width;
        ctx.font = FONT_KIND;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.fillText(KIND_LABEL[d.it.kind], x + CARD_PAD_X + 9 + nameW + 7, y + CARD_PAD_Y + 6.5);
        // 正文两行
        ctx.font = FONT_BODY;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        let by = y + CARD_PAD_Y + 12 + 6 + 4;
        for (const ln of lines) {
          ctx.fillText(ln, x + CARD_PAD_X, by);
          by += 16.5;
        }
        ctx.globalAlpha = 1;
      }
    }

    // ⑦ 选中星光环（脉冲呼吸；reduced 时静态）
    const sel = selectedRef.current;
    if (sel) {
      const p = drawDataRef.current.find((d) => d.it.key === sel.key)?.p;
      if (p) {
        const sx = p.x * cam.scale + cam.tx;
        const sy = p.y * cam.scale + cam.ty;
        const ro = Math.max(8, 10 * cam.scale);
        const pulse = reducedRef.current ? 1 : 1 + 0.16 * Math.sin(t / 300);
        ctx.beginPath();
        ctx.arc(sx, sy, ro * pulse, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sx, sy, ro * pulse + 5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(160, 190, 255, 0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // ⑧ 实时倍数读数（DOM 直写，零 React；v2.5.15：LOD 标签提示胶囊已删，
    //    只剩倍数读数）
    const zNow = Math.round(cam.scale * 100);
    if (zoomShownRef.current !== zNow) {
      zoomShownRef.current = zNow;
      if (zoomValRef.current) {
        zoomValRef.current.textContent = `${(zNow / 100).toFixed(2).replace(/\.?0+$/, '')}×`;
      }
    }
  }, []);

  /** 标脏 + 拉起 rAF（任何「需要重绘」的事件都走这里） */
  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    if (!rafRef.current) rafRef.current = requestAnimationFrame(tickRef.current);
  }, []);

  /** rAF 主体（经 ref 间接引用，避免闭包依赖）；v2.5.15：drawFrame 包 try/catch——
   *  单帧绘制异常不再永久杀死 rAF 循环（旧版一次抛错=循环永停=画布静默空白，
   *  机主令「刚点进去星空页有时候星星不渲染」的候选根因之一） */
  const tickRef = useRef<(t: number) => void>(() => {});
  tickRef.current = (t: number) => {
    rafRef.current = 0;
    stepCam();
    try {
      drawFrame(t);
    } catch {
      /* 单帧绘制异常：吞掉保循环存活，下一帧继续 */
    }
    const busy =
      !!pinchTargetRef.current || !!animRef.current || !!inertiaRef.current || dirtyRef.current;
    dirtyRef.current = false;
    // 非动画帧也停不下来的一件事：星星呼吸闪烁（reduced 时空闲即停，省电）
    if (busy || !reducedRef.current) {
      rafRef.current = requestAnimationFrame(tickRef.current);
    }
  };

  useEffect(() => {
    markDirty();
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [markDirty]);

  // ---- 数据变化 → 标脏重绘（低频） ----
  useEffect(() => {
    markDirty();
  }, [drawData, links, nebulas, selected, markDirty]);

  // ---- 画布尺寸/DPR + 上下文自愈（v2.5.15 机主令「刚点进去星空页有时候星星不渲染」根修） ----
  // 真机画布静默空白的三个候选根因全兜底：
  //  a) 移动端内存压力下 getContext('2d') 偶发返回 null（旧版直接 return，画布永远空白）——获取重试；
  //  b) 2D 上下文被系统回收（contextlost）——监听恢复事件，恢复后重取上下文 + 重测尺寸；
  //  c) 挂载时机早于布局稳定（rect=0×0 且 ResizeObserver 未触发）——前 4s 每 400ms 尺寸看门狗。
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    let dead = false;
    let retryTimer = 0;
    let retryCount = 0;
    let watchdog = 0;
    let watchdogStop = 0;
    const ro = new ResizeObserver(() => {
      if (!dead) resize();
    });

    const resize = () => {
      const ctx = ctxRef.current;
      if (!ctx) return;
      const rect = cv.getBoundingClientRect();
      const cw = Math.max(1, rect.width);
      const ch = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const bw = Math.round(cw * dpr);
      const bh = Math.round(ch * dpr);
      if (cv.width !== bw || cv.height !== bh) {
        cv.width = bw;
        cv.height = bh;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sizeRef.current = { w: cw, h: ch };
      markDirty();
    };

    /** 上下文获取（失败重试：真机内存压力下首轮可能拿不到） */
    const acquire = () => {
      if (dead) return;
      const ctx = cv.getContext('2d');
      if (!ctx) {
        if (retryCount++ < 24) retryTimer = window.setTimeout(acquire, 250);
        return;
      }
      retryCount = 0;
      ctxRef.current = ctx;
      resize();
      ro.observe(cv);
    };

    /** 2D 上下文被系统回收 → preventDefault 允许恢复；恢复事件里重取上下文重测尺寸 */
    const onLost = (e: Event) => {
      e.preventDefault();
      ctxRef.current = null;
    };
    const onRestored = () => {
      ctxRef.current = cv.getContext('2d');
      resize();
    };
    /** 回到前台补一次尺寸测量 + 重绘（后台挂起期间 RO 不触发） */
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        if (!ctxRef.current) acquire();
        else resize();
      }
    };
    cv.addEventListener('contextlost', onLost);
    cv.addEventListener('contextrestored', onRestored);
    document.addEventListener('visibilitychange', onVis);

    // 尺寸看门狗：挂载后前 4s 每 400ms 复查（0×0 挂载 / 布局晚稳场景，RO 漏触兜底）
    const checkSize = () => {
      if (dead) return;
      const rect = cv.getBoundingClientRect();
      const { w } = sizeRef.current;
      if (rect.width > 40 && Math.abs(w - rect.width) > 1) resize();
    };
    watchdog = window.setInterval(checkSize, 400);
    watchdogStop = window.setTimeout(() => window.clearInterval(watchdog), 4000);

    acquire();

    return () => {
      dead = true;
      window.clearTimeout(retryTimer);
      window.clearInterval(watchdog);
      window.clearTimeout(watchdogStop);
      document.removeEventListener('visibilitychange', onVis);
      cv.removeEventListener('contextlost', onLost);
      cv.removeEventListener('contextrestored', onRestored);
      ro.disconnect();
    };
  }, [markDirty]);

  // ---- 世界/视口变化：相机复位到世界中心（1x） ----
  useEffect(() => {
    const { w: vpw, h: vph } = vpSizeRef.current();
    camRef.current = {
      scale: 1,
      tx: vpw / 2 - world.w / 2,
      ty: vph / 2 - world.h / 2,
    };
    pinchTargetRef.current = null;
    animRef.current = null;
    inertiaRef.current = null;
    markDirty();
  }, [world, vpSize, markDirty]);

  // ---- 相机缓动 / 缩放一步 ----

  /** 相机动画（easeOutCubic；reduced-motion 瞬时直落） */
  const animateTo = useCallback(
    (to: Cam, dur = 380) => {
      inertiaRef.current = null;
      if (reducedRef.current) {
        pinchTargetRef.current = null;
        camRef.current = to;
        markDirty();
        return;
      }
      pinchTargetRef.current = null;
      animRef.current = { from: { ...camRef.current }, to, t0: performance.now(), dur };
      markDirty();
    },
    [markDirty]
  );

  /** 缩放一步（右上 −/+ 钮 & 双击空白）：以视口中心为锚 */
  const zoomStep = useCallback(
    (factor: number, dur = 380) => {
      const { w: vpw, h: vph } = vpSize();
      const cur = camRef.current;
      const ns = Math.min(MAX_SCALE, Math.max(MIN_SCALE, cur.scale * factor));
      const cxw = (vpw / 2 - cur.tx) / cur.scale;
      const cyw = (vph / 2 - cur.ty) / cur.scale;
      animateTo(clampCam({ scale: ns, tx: vpw / 2 - cxw * ns, ty: vph / 2 - cyw * ns }), dur);
    },
    [animateTo, clampCam, vpSize]
  );

  // ---- 命中测试（点击星星 → 弹窗） ----

  const hitTest = useCallback((clientX: number, clientY: number): StarItem | null => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const cam = camRef.current;
    let best: StarItem | null = null;
    let bd = Infinity;
    for (const d of drawDataRef.current) {
      const sx = d.p.x * cam.scale + cam.tx;
      const sy = d.p.y * cam.scale + cam.ty;
      const dist = Math.hypot(sx - px, sy - py);
      const rad = Math.max(15, d.ro * cam.scale + 10);
      if (dist < rad && dist < bd) {
        bd = dist;
        best = d.it;
      }
    }
    return best;
  }, []);

  // ---- 手势（Pointer Events：单指平移 / 双指捏合；全程零 preventDefault） ----

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (selected) return; // 弹窗打开：遮罩已拦截，防御
    // 跟手优先：清掉进行中的动画/惯性/捏合收敛
    animRef.current = null;
    inertiaRef.current = null;
    // 指针捕获到视口（手指移过缩放钮/标签时手势不断流）；合成指针/已释放指针会抛
    // NotFoundError——防御吞掉，簿记照常（不因捕获失败废掉整次手势）
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* 无效指针 id：忽略 */
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 1) {
      panLastRef.current = { x: e.clientX, y: e.clientY };
      movedRef.current = 0;
      velRef.current = { vx: 0, vy: 0, t: e.timeStamp };
    } else if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      pinchRef.current = {
        d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        cx0: (a.x + b.x) / 2,
        cy0: (a.y + b.y) / 2,
        cam0: { ...camRef.current },
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pts = pointersRef.current;
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pts.size === 1) {
      // 单指平移（越界阻尼）+ 速度采样（惯性用）
      const dx = e.clientX - panLastRef.current.x;
      const dy = e.clientY - panLastRef.current.y;
      panLastRef.current = { x: e.clientX, y: e.clientY };
      movedRef.current += Math.abs(dx) + Math.abs(dy);
      // 平移接管：捏合收敛中的目标清掉（否则跟手会被 lerp 拽住）
      pinchTargetRef.current = null;
      const cam = camRef.current;
      const vpw = vpSize().w;
      const vph = vpSize().h;
      const viewW = vpw / cam.scale;
      const viewH = vph / cam.scale;
      const maxX = world.w - viewW + EDGE_MARGIN_PX / cam.scale;
      const maxY = world.h - viewH + EDGE_MARGIN_PX / cam.scale;
      let camX = -cam.tx / cam.scale - dx / cam.scale;
      let camY = -cam.ty / cam.scale - dy / cam.scale;
      if (camX < -EDGE_MARGIN_PX / cam.scale) camX = -EDGE_MARGIN_PX / cam.scale + (camX + EDGE_MARGIN_PX / cam.scale) * EDGE_DAMP;
      if (camX > maxX) camX = maxX + (camX - maxX) * EDGE_DAMP;
      if (camY < -EDGE_MARGIN_PX / cam.scale) camY = -EDGE_MARGIN_PX / cam.scale + (camY + EDGE_MARGIN_PX / cam.scale) * EDGE_DAMP;
      if (camY > maxY) camY = maxY + (camY - maxY) * EDGE_DAMP;
      camRef.current = { scale: cam.scale, tx: -camX * cam.scale, ty: -camY * cam.scale };
      // 速度（屏幕 px/帧 @60fps，低通滤波防抖）
      const dt = Math.max(1, e.timeStamp - velRef.current.t);
      velRef.current = {
        vx: velRef.current.vx * 0.6 + (dx / dt) * 16.7 * 0.4,
        vy: velRef.current.vy * 0.6 + (dy / dt) * 16.7 * 0.4,
        t: e.timeStamp,
      };
      markDirty();
    } else if (pts.size === 2 && pinchRef.current) {
      // 双指捏合：中点锚定 + rAF lerp 收敛（目标写 ref，主循环逼近）
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const p = pinchRef.current;
      const ns = Math.min(MAX_SCALE, Math.max(MIN_SCALE, (p.cam0.scale * d) / p.d0));
      const wx = (p.cx0 - p.cam0.tx) / p.cam0.scale;
      const wy = (p.cy0 - p.cam0.ty) / p.cam0.scale;
      pinchTargetRef.current = clampCam({ scale: ns, tx: cx - wx * ns, ty: cy - wy * ns });
      movedRef.current += 8;
      markDirty();
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const pts = pointersRef.current;
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size === 0) {
      const wasPinch = pinchRef.current !== null;
      pinchRef.current = null;
      // 捏合目标留给主循环继续收敛（lerp 到指尖位）；松手不再接管
      const cam = camRef.current;
      const vx = velRef.current.vx;
      const vy = velRef.current.vy;
      const speed = Math.hypot(vx, vy);
      // 越界松手：弹簧回弹接管（优先于惯性）
      if (isOutsideCam(cam)) {
        pinchTargetRef.current = null;
        animateTo(clampCam({ ...cam }), 460);
      } else if (!wasPinch && movedRef.current >= 7 && speed > INERTIA_MIN_V) {
        // 甩动惯性（reduced 不做）
        if (!reducedRef.current) {
          inertiaRef.current = { vx, vy };
          markDirty();
        }
      }
      // 双击空白（远景↔近景）与单击命中星星（弹详情）
      if (!wasPinch && movedRef.current < 7) {
        const rect = viewportRef.current?.getBoundingClientRect();
        const lx = rect ? e.clientX - rect.left : e.clientX;
        const ly = rect ? e.clientY - rect.top : e.clientY;
        const now = performance.now();
        if (now - tapRef.current.t < 340 && Math.hypot(lx - tapRef.current.x, ly - tapRef.current.y) < 30) {
          tapRef.current.t = 0;
          if (!hitTest(e.clientX, e.clientY)) {
            zoomStep(camRef.current.scale < 1 ? 1.15 / camRef.current.scale : 0.58 / camRef.current.scale);
          }
        } else {
          tapRef.current = { t: now, x: lx, y: ly };
          const hit = hitTest(e.clientX, e.clientY);
          if (hit) {
            setSelected(hit);
            setEditing(false);
            setConfirmDel(false);
          }
        }
      }
    } else if (pts.size === 1) {
      // 双指 → 单指：重置平移基线（剩余手指继续平移；捏合目标被平移接管清除）
      const [p] = [...pts.values()];
      panLastRef.current = { x: p.x, y: p.y };
      movedRef.current = 99;
      velRef.current = { vx: 0, vy: 0, t: performance.now() };
    }
  };

  /** 滚轮缩放（桌面；锚点 = 光标；passive，零 preventDefault） */
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (selectedRef.current) return;
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const cur = camRef.current;
      const factor = Math.exp(-e.deltaY * 0.0016);
      const ns = Math.min(MAX_SCALE, Math.max(MIN_SCALE, cur.scale * factor));
      const wx = (mx - cur.tx) / cur.scale;
      const wy = (my - cur.ty) / cur.scale;
      animRef.current = null;
      inertiaRef.current = null;
      pinchTargetRef.current = null;
      camRef.current = clampCam({ scale: ns, tx: mx - wx * ns, ty: my - wy * ns });
      markDirty();
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    return () => el.removeEventListener('wheel', onWheel);
  }, [clampCam, markDirty]);

  // ---- 编辑 / 删除（承袭 v2.5.11 弹窗流程） ----
  /** 时间线当前节点 ref：弹窗打开/切换时把当前星滚进可视区 */
  const tlCurRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    tlCurRef.current?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [selected?.key]);

  const saveEdit = () => {
    if (!selected) return;
    const text = draft.trim();
    if (!text) return;
    let ok = false;
    if (selected.kind === 'frag') ok = updateFragment(selected.contactId, selected.id, text);
    else if (selected.kind === 'ltm') ok = updateCore(selected.contactId, selected.id, text);
    else ok = updateLongTerm(selected.contactId, selected.id, text);
    showToast(ok ? '记忆已修改' : '保存失败，请稍后再试');
    setSelected(ok ? { ...selected, content: text } : null);
    setEditing(false);
    setRev((x) => x + 1);
  };

  const doDelete = () => {
    if (!selected) return;
    let ok = false;
    if (selected.kind === 'frag') ok = deleteFragment(selected.contactId, selected.id);
    else if (selected.kind === 'ltm') ok = deleteCore(selected.contactId, selected.id);
    else ok = deleteLongTerm(selected.contactId, selected.id);
    showToast(ok ? '这颗星星已坠落' : '删除失败，请稍后再试');
    setSelected(null);
    setConfirmDel(false);
    setRev((x) => x + 1);
  };

  const filters: [StarFilter, string][] = [
    ['all', '全部'],
    ['frag', '碎片'],
    ['ltm', '核心'],
    ['long', '长期'],
  ];

  // dev 测试钩子（生产构建被 NODE_ENV 闸挡掉；keepalive/bg-relay-watcher 同款口径）：
  // window.__memStarMap.state() 看相机/数据计数；stars() 拿全部星星屏幕坐标（tap 验证用）
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return;
    const w = window as unknown as {
      __memStarMap?: {
        state: () => Record<string, unknown>;
        stars: () => { key: string; name: string; kind: string; sx: number; sy: number }[];
      };
    };
    w.__memStarMap = {
      state: () => ({
        cam: { ...camRef.current },
        items: drawDataRef.current.length,
        // v2.5.15：画布诊断位（真机偶发静默空白排查用：上下文是否在手/画布尺寸）
        ctx: !!ctxRef.current,
        canvas: { ...sizeRef.current },
        anim: !!animRef.current,
        inertia: !!inertiaRef.current,
        pinchTarget: !!pinchTargetRef.current,
        raf: rafRef.current !== 0,
        pointers: pointersRef.current.size,
        moved: movedRef.current,
        dirty: dirtyRef.current,
      }),
      stars: () => {
        const cam = camRef.current;
        const rect = viewportRef.current?.getBoundingClientRect();
        const ox = rect?.left ?? 0;
        const oy = rect?.top ?? 0;
        return drawDataRef.current.map((d) => ({
          key: d.it.key,
          name: d.it.contactName,
          kind: d.it.kind,
          dim: d.dim,
          sx: Math.round(d.p.x * cam.scale + cam.tx + ox),
          sy: Math.round(d.p.y * cam.scale + cam.ty + oy),
        }));
      },
    };
    return () => {
      delete w.__memStarMap;
    };
  }, []);

  return (
    /* v2.5.15 机主令「顶部搜索框悬浮 + 记忆库头部透明悬浮」：星图视口铺满全屏
       （延伸到透明头部底下），搜索框改为悬浮胶囊（不占布局空间，浮在星图上方） */
    <div className="relative h-full">
      {/* 星图视口：单 canvas 渲染（手势区：平移/捏合 0.5x~4x/双击/滚轮）。
          contain: strict 独立合成层 + touch-action: none + 全 passive 监听（零 preventDefault）。
          v2.5.15 起全屏铺满（absolute inset-0，星空一直铺到透明头部底下） */}
      <div
        ref={viewportRef}
        className="mem-map-viewport absolute inset-0 overflow-hidden"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{ cursor: 'grab' }}
      >
        {/* 实时倍数读数（悬浮搜索框下方右侧胶囊）：draw 循环直写 DOM，零 React */}
        <div
          className="pointer-events-auto absolute right-3 top-[160px] z-10 flex items-center gap-0.5 rounded-full py-[3px] pl-1.5 pr-2 backdrop-blur-2xl"
          style={{
            background: 'rgba(12,16,38,0.66)',
            boxShadow:
              'inset 0 0 0 1px rgba(255,255,255,0.12), inset 0 1px 1px rgba(255,255,255,0.08), 0 6px 22px rgba(0,0,0,0.4)',
          }}
        >
          <button
            type="button"
            aria-label="缩小星图"
            data-testid="mem-star-zoom-out"
            onClick={() => zoomStep(1 / 1.6)}
            className="grid h-7 w-7 place-items-center rounded-full text-white/75 transition active:scale-90 active:bg-white/10"
          >
            <ZoomOut className="h-[15px] w-[15px]" strokeWidth={2.2} />
          </button>
          <span
            ref={zoomValRef}
            data-testid="mem-star-zoom-label"
            className="min-w-[50px] text-center text-[12.5px] font-semibold tabular-nums text-white/95"
          >
            1×
          </span>
          <button
            type="button"
            aria-label="放大星图"
            data-testid="mem-star-zoom-in"
            onClick={() => zoomStep(1.6)}
            className="grid h-7 w-7 place-items-center rounded-full text-white/75 transition active:scale-90 active:bg-white/10"
          >
            <ZoomIn className="h-[15px] w-[15px]" strokeWidth={2.2} />
          </button>
        </div>

        {/* 边缘暗角（世界边界外渐隐，营造无限深空） */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[6]"
          style={{
            background:
              'radial-gradient(ellipse at center, transparent 52%, rgba(3,5,14,0.5) 100%)',
          }}
        />

        {/* 单画布：星云 + 五角星记忆星 + 星轨连线 + 标签/卡片 + 选中光环。
            常驻渲染（加载中/空星空只是叠层）——挂载时机稳定，尺寸/DPR 观测器不会错过首帧 */}
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="记忆星空图：单指拖动漫游，双指捏合缩放，双击空白切换远近景，点击星星查看记忆"
          className="mem-map-canvas pointer-events-none absolute inset-0 z-[2] h-full w-full"
        />

        {!loaded && (
          <div className="absolute inset-0 z-[7] grid place-items-center text-[#7FA8FF]/70">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        )}
        {loaded && items.length === 0 && (
          <div className="absolute inset-0 z-[7] grid place-items-center px-10 text-center">
            <p className="text-[13.5px] leading-relaxed text-white/45">
              这片星空还没有记忆
              <br />
              和TA多聊聊，回忆会化作星星亮起
            </p>
          </div>
        )}
      </div>

      {/* 顶部悬浮搜索胶囊（v2.5.15 机主令「顶部的搜索框让他悬浮」）：不占布局空间，
          悬浮在星图上方（头部 98px 下方 6px）；内容/联系人名双匹配，星星亮暗联动 */}
      <div className="pointer-events-none absolute inset-x-4 top-[104px] z-20">
        <div className="relative pointer-events-auto">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 h-[16px] w-[16px] -translate-y-1/2 text-white/35"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="mem-star-search"
            aria-label="搜索记忆内容"
            placeholder="搜索记忆 · 星星会为你亮起"
            className="mem-search-input h-9 w-full rounded-full bg-white/[0.07] pl-9 pr-4 text-[13.5px] text-white outline-none ring-1 ring-white/[0.12] backdrop-blur-2xl transition placeholder:text-white/30 focus:bg-white/[0.10] focus:ring-[#7FA8FF]/[0.5]"
          />
        </div>
      </div>

      {/* 底部悬浮毛玻璃胶囊：类别切换（只亮对应类别，其他星星变暗） */}
      <nav
        aria-label="记忆类别"
        data-testid="mem-star-filter"
        className="absolute inset-x-6 bottom-[calc(10px+env(safe-area-inset-bottom))] z-20 flex items-center justify-center gap-1 rounded-full p-[5px] backdrop-blur-2xl"
        style={{
          background: 'rgba(14,18,40,0.62)',
          boxShadow:
            'inset 0 0 0 1px rgba(255,255,255,0.12), inset 0 1px 1px rgba(255,255,255,0.08), 0 0 26px rgba(120,150,255,0.14), 0 14px 36px rgba(0,0,0,0.5)',
        }}
      >
        {filters.map(([id, label]) => {
          const on = filter === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              data-testid={`mem-star-filter-${id}`}
              onClick={() => setFilter(id)}
              className={`flex h-8 flex-1 items-center justify-center gap-1 rounded-full text-[12.5px] font-medium leading-none transition active:scale-[0.96] ${
                on
                  ? 'bg-[#4D8DFF] text-white shadow-[0_4px_14px_rgba(77,141,255,0.45)]'
                  : 'text-white/50 active:text-white/80'
              }`}
            >
              {id === 'frag' ? (
                <Layers className="h-3.5 w-3.5" strokeWidth={2} />
              ) : id === 'ltm' ? (
                <Gem className="h-3.5 w-3.5" strokeWidth={2} />
              ) : id === 'long' ? (
                <Landmark className="h-3.5 w-3.5" strokeWidth={2} />
              ) : null}
              {label}
            </button>
          );
        })}
      </nav>

      {/* 点击星星 → 毛玻璃卡片弹窗（屏幕中央平滑浮起；点空白处消失） */}
      <AnimatePresence>
        {selected && (
          <motion.div
            key="star-pop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            className="absolute inset-0 z-30 flex items-center justify-center px-6"
            onClick={() => {
              if (editing || confirmDel) return;
              setSelected(null);
            }}
            role="dialog"
            aria-modal="true"
            aria-label="记忆详情"
          >
            <div className="absolute inset-0 bg-black/45 backdrop-blur-[3px]" aria-hidden="true" />
            <motion.div
              initial={{ scale: 0.86, opacity: 0, y: 14 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 8 }}
              transition={{ type: 'spring', stiffness: 380, damping: 30 }}
              onClick={(e) => e.stopPropagation()}
              data-testid="mem-star-popup"
              className="relative w-full max-w-[330px] rounded-[24px] p-5 backdrop-blur-2xl"
              style={{
                background: 'rgba(16,22,48,0.66)',
                boxShadow:
                  'inset 0 0 0 1px rgba(255,255,255,0.14), inset 0 1px 1px rgba(255,255,255,0.10), 0 0 34px rgba(120,150,255,0.16), 0 22px 54px rgba(0,0,0,0.55)',
              }}
            >
              {/* 头部：类别徽章 + 联系人名 */}
              <div className="flex items-center gap-2">
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-[3px] text-[11.5px] font-semibold"
                  style={{ background: 'rgba(110,150,255,0.16)', color: '#C7D9FF', boxShadow: 'inset 0 0 0 1px rgba(120,160,255,0.32)' }}
                >
                  {selected.kind === 'frag' ? (
                    <Layers className="h-3 w-3" />
                  ) : selected.kind === 'ltm' ? (
                    <Gem className="h-3 w-3" />
                  ) : (
                    <Landmark className="h-3 w-3" />
                  )}
                  {KIND_LABEL[selected.kind]}
                </span>
                <span className="truncate text-[12.5px] font-medium text-white/70">{selected.contactName}</span>
                {selected.dim && <span className="ml-auto shrink-0 text-[10.5px] text-white/35">已沉淀</span>}
              </div>

              {/* 内容 / 编辑态 */}
              {editing ? (
                <div className="pt-3.5">
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    rows={4}
                    maxLength={300}
                    autoFocus
                    aria-label="编辑记忆内容"
                    className="w-full resize-none rounded-xl bg-white/[0.07] p-2.5 text-[14px] leading-relaxed text-white outline-none ring-1 ring-white/[0.14] focus:ring-[#7FA8FF]/[0.6]"
                  />
                  <div className="mt-2.5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="rounded-full px-3.5 py-1.5 text-[13px] text-white/50 active:bg-white/10"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={saveEdit}
                      data-testid="mem-star-save"
                      className="rounded-full bg-[#4D8DFF] px-3.5 py-1.5 text-[13px] font-medium text-white shadow-[0_4px_14px_rgba(77,141,255,0.45)] active:opacity-80"
                    >
                      保存
                    </button>
                  </div>
                </div>
              ) : confirmDel ? (
                <div className="pt-4">
                  <p className="text-[13.5px] text-white/80">确定删除这段记忆吗？</p>
                  <p className="mt-1 text-[11.5px] text-white/40">这颗星星将从星空中坠落，不再回来。</p>
                  <div className="mt-3.5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDel(false)}
                      className="rounded-full px-3.5 py-1.5 text-[13px] text-white/50 active:bg-white/10"
                    >
                      再想想
                    </button>
                    <button
                      type="button"
                      onClick={doDelete}
                      data-testid="mem-star-del-confirm"
                      className="rounded-full bg-[#FF5A6E] px-3.5 py-1.5 text-[13px] font-medium text-white shadow-[0_4px_14px_rgba(255,90,110,0.4)] active:opacity-80"
                    >
                      删除
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="whitespace-pre-wrap break-words pt-3.5 text-[14.5px] leading-relaxed text-white">
                    {selected.content}
                  </p>
                  <p className="mt-3 flex items-center gap-1 text-[11px] text-white/35">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    {new Date(selected.createdAt).getMonth() + 1}月
                    {new Date(selected.createdAt).getDate()}日
                    {' · '}
                    {KIND_LABEL[selected.kind]}记忆
                  </p>
                  {/* 记忆的时间线（v2.5.15 机主令「星星点击弹窗加记忆的时间线——同一联系人的
                      星星按时间连线成星座轨迹」）：同一联系人的全部记忆星按时间先后连成
                      星座轨迹——左旧右新、当前星高亮放大，点任意节点切到那颗星 */}
                  {(() => {
                    const tl = items
                      .filter((it) => it.contactId === selected.contactId)
                      .sort((a, b) => a.createdAt - b.createdAt);
                    if (tl.length < 2) return null;
                    return (
                      <div className="mt-4" data-testid="mem-star-timeline">
                        <p className="flex items-center gap-1.5 text-[11px] font-medium text-white/40">
                          <History className="h-3 w-3" aria-hidden="true" />
                          记忆的时间线 · {tl.length} 颗星连成 TA 的星座
                        </p>
                        <div className="mem-tl-scroll mt-2.5 flex items-center overflow-x-auto pb-1">
                          {tl.map((it, k) => {
                            const cur = it.key === selected.key;
                            const nodeColor =
                              it.kind === 'long' ? '#FFE9BE' : it.kind === 'ltm' ? '#DDEBFF' : '#E6EDFC';
                            const d = new Date(it.createdAt);
                            return (
                              <div key={it.key} className="flex items-center">
                                {k > 0 && (
                                  <span
                                    aria-hidden="true"
                                    className="h-px w-[18px] shrink-0 bg-gradient-to-r from-white/30 to-white/10"
                                  />
                                )}
                                <button
                                  type="button"
                                  aria-label={`切换到 ${d.getMonth() + 1}月${d.getDate()}日 的记忆`}
                                  aria-current={cur}
                                  data-testid={`mem-star-tl-${k}`}
                                  onClick={() => {
                                    setSelected(it);
                                    setEditing(false);
                                    setConfirmDel(false);
                                  }}
                                  className="flex shrink-0 flex-col items-center gap-[3px] rounded-md px-[3px] py-[2px] transition active:scale-90"
                                >
                                  <span
                                    ref={cur ? tlCurRef : undefined}
                                    className="relative grid place-items-center"
                                  >
                                    {cur && (
                                      <span
                                        aria-hidden="true"
                                        className="absolute -inset-[5px] rounded-full bg-[#7FA8FF]/20 ring-1 ring-[#7FA8FF]/50"
                                      />
                                    )}
                                    <svg
                                      viewBox="0 0 24 24"
                                      width={cur ? 17 : 13}
                                      height={cur ? 17 : 13}
                                      fill={nodeColor}
                                      className={`transition ${it.dim ? 'opacity-40' : ''} ${
                                        cur ? 'drop-shadow-[0_0_5px_rgba(127,168,255,0.9)]' : 'drop-shadow-[0_0_3px_rgba(255,255,255,0.35)]'
                                      }`}
                                      aria-hidden="true"
                                      focusable="false"
                                    >
                                      <path d="M12 2.6l2.7 6.3 6.8.5-5.2 4.5 1.6 6.6L12 16.7l-5.9 3.8 1.6-6.6-5.2-4.5 6.8-.5z" />
                                    </svg>
                                  </span>
                                  <span className="text-[8.5px] leading-none tabular-nums text-white/35">
                                    {d.getMonth() + 1}/{d.getDate()}
                                  </span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                  {/* 操作行：【编辑】【删除】 */}
                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDraft(selected.content);
                        setEditing(true);
                      }}
                      data-testid="mem-star-edit"
                      className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full text-[13px] font-medium text-[#AECBFF] ring-1 ring-[#7FA8FF]/[0.35] transition active:scale-[0.97]"
                      style={{ background: 'rgba(110,150,255,0.10)' }}
                    >
                      <Pencil className="h-3.5 w-3.5" /> 编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDel(true)}
                      data-testid="mem-star-del"
                      className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full text-[13px] font-medium text-[#FFB3BC] ring-1 ring-[#FF5A6E]/[0.35] transition active:scale-[0.97]"
                      style={{ background: 'rgba(255,90,110,0.10)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> 删除
                    </button>
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
