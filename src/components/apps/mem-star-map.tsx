'use client';

/**
 * 星空模式 · 自由星图 v2（v2.5.12 机主令「星空界面全面改造」）
 * ---------------------------------------------------------------------------
 * 视觉（小而锐利的光点 + 三层景深 + 聚簇暗区，杜绝「白色模糊圆球均匀铺满」）：
 * - 记忆星：锐利小圆点（碎片 1.2~2.2px / 核心 3.2px / 长期 4.5px，径向渐变白核，
 *   光晕走 box-shadow，星点本体零 blur）+ 长期/核心十字星芒；
 * - 按联系人聚簇：同一联系人的记忆星散布成一团星系（长期靠星系核心、碎片在外缘），
 *   星系之间是成片暗区；背景星尘（canvas）同样向星系聚拢 + 大片留黑；
 * - 背景星尘 canvas 三层景深：~70% 星尘（1~2px 弱光不闪）/ ~25% 星（2~4px 呼吸闪烁）/
 *   ~5% 亮星（4~6px + 十字星芒），总数 ≤300，随相机一起缩放平移。
 *
 * 交互（星空画布 = 3.2 倍视口，自由漫游）：
 * - 单指拖动平移（越出世界边界时阻尼跟手，松手弹回）；
 * - 双指捏合缩放 0.5x ~ 4x（捏合中点为锚，世界点不漂移）+ 滚轮缩放（桌面）；
 * - 双击空白：远景(0.58x) ↔ 1.15x 一键切换；顶部 −/+ 缩放钮（无障碍）；
 * - 点击星星 → 中央毛玻璃弹窗（内容/编辑/删除，承袭 v2.5.11）；
 *
 * 层级信息披露（LOD）：远景全貌 → 1x 摘要标签（长期/核心星旁联系人名+摘要）→
 * 2.2x+ 完整记忆卡片 + 同联系人星轨连线（MST 最小生成树，同色 = 同一个人）。
 * 顶部层级提示条：实时 zoom 倍数 + 所处层级引导文案。
 *
 * 无障碍：prefers-reduced-motion 时星点静止（canvas 只画一帧、CSS 动画停、
 * 相机动画瞬时）；星星按钮带 aria-label；所有交互均保持 44px 级命中热区。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Clock,
  Gem,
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
/** 边缘允许拖出的弹性余量（屏幕 px → 世界 px 换算） */
const EDGE_MARGIN_PX = 90;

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

/** 背景星尘（canvas 装饰层） */
interface BgStar {
  x: number;
  y: number;
  r: number; // 半径（世界 px @1x）
  base: number; // 基础亮度
  amp: number; // 闪烁幅度（星尘层为 0）
  speed: number;
  phase: number;
  layer: 0 | 1 | 2; // 0 星尘 / 1 星 / 2 亮星
  warm: boolean;
}

// ---------------- 确定性随机 ----------------

/** FNV-1a 字符串散列（星星坐标/抖动/动画相位的确定性种子） */
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32（背景星尘的固定种子伪随机：每次打开分布一致） */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------- 记忆星星规格 ----------------

/** 星点直径（世界 px @1x）：小而锐利——碎片 1.2~2.2 / 核心 3.2 / 长期 4.5 */
function starDiameter(it: StarItem): number {
  if (it.kind === 'long') return 4.5;
  if (it.kind === 'ltm') return 3.2;
  if (it.weight === 'high') return 2.2;
  if (it.weight === 'low') return 1.2;
  return 1.7;
}

/** 星色（白核色缘 + 光晕色）：长期=暖金 / 核心=蓝白 / 碎片=柔白蓝。
 *  光晕一律 box-shadow（本体零 blur，禁 filter:blur） */
function starColor(it: StarItem): { core: string; glow: string } {
  if (it.kind === 'long') return { core: '#FFE9BE', glow: 'rgba(255, 214, 138, 0.9)' };
  if (it.kind === 'ltm') return { core: '#DDEBFF', glow: 'rgba(158, 195, 255, 0.9)' };
  return { core: '#E6EDFC', glow: 'rgba(176, 200, 255, 0.75)' };
}

const KIND_LABEL: Record<StarKind, string> = { frag: '碎片', ltm: '核心', long: '长期' };

// ---------------- 布局：按联系人聚簇 ----------------

/** 世界布局：联系人 → 星系中心（铺在世界中央 ≈1.2 倍视口区域，打开 1x 即见全貌）；
 *  每条记忆 → 星系内黄金角散布（长期靠星系核、核心居中、碎片在外缘），
 *  星系之间留出大片暗区；世界外围是纯背景星尘的漫游星域。
 *  同一批记忆坐标稳定（hash 驱动）。 */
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
  // 星系中心网格铺在【世界中央 ≈1.2 倍视口】区域（打开星图 1x 即见全部星系全貌；
  // 外围大片星域留给漫游探索——只有背景星尘，走近了也别有洞天）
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
    // 星系半径 = 单元格的 24%~40%（记忆越多越摊开）——两团半径之和恒小于格距，
    // 星系之间永远留出大片暗区（「聚簇 + 留黑」的关键约束）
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
      // 黄金角均匀 + hash 微扰：星系内自然散布、绝无网格感
      const ang = i * 2.39996 + ((h % 1000) / 1000) * 0.55;
      // 层次：长期最靠星系核（0.42R）/ 核心 0.68R / 碎片全域（含外缘）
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

// ---------------- 背景星尘 canvas（三层景深） ----------------

/** 背景星尘生成（≤300 颗）：~82% 向联系人星系 + 随机星团聚拢（高斯散布），
 *  ~18% 全图散布 → 星团之间成片暗区。三层：星尘 70%（1~2px 弱光不闪）/
 *  星 25%（2~4px 闪烁）/ 亮星 5%（4~6px + canvas 十字星芒）。 */
function makeBgStars(
  world: { w: number; h: number },
  clusters: Map<string, Cluster>
): BgStar[] {
  const rnd = mulberry32(0x5157a2);
  // 星团中心：联系人星系优先（视觉呼应：记忆星密集处星尘也密集）+ 补随机团
  const centers: { x: number; y: number; r: number }[] = [];
  for (const c of clusters.values()) {
    if (centers.length >= 9) break;
    centers.push({ x: c.cx, y: c.cy, r: Math.max(150, c.r * 1.25) });
  }
  let guard = 0;
  while (centers.length < 7 && guard++ < 60) {
    const x = world.w * (0.1 + rnd() * 0.8);
    const y = world.h * (0.1 + rnd() * 0.8);
    if (centers.every((c) => Math.hypot(c.x - x, c.y - y) > Math.min(world.w, world.h) * 0.16)) {
      centers.push({ x, y, r: 190 + rnd() * 150 });
    }
  }
  const total = 290;
  const out: BgStar[] = [];
  for (let i = 0; i < total; i++) {
    let x: number;
    let y: number;
    if (centers.length && rnd() < 0.82) {
      const c = centers[Math.floor(rnd() * centers.length)];
      // 三重均值近似高斯（聚簇核密外疏）
      const gx = (rnd() + rnd() + rnd()) / 3 - 0.5;
      const gy = (rnd() + rnd() + rnd()) / 3 - 0.5;
      x = c.x + gx * 2 * c.r * 1.7;
      y = c.y + gy * 2 * c.r * 1.7;
    } else {
      x = rnd() * world.w;
      y = rnd() * world.h;
    }
    x = Math.min(world.w - 8, Math.max(8, x));
    y = Math.min(world.h - 8, Math.max(8, y));
    const roll = rnd();
    const layer: 0 | 1 | 2 = roll < 0.7 ? 0 : roll < 0.95 ? 1 : 2;
    if (layer === 0) {
      out.push({ x, y, r: 0.5 + rnd() * 0.5, base: 0.16 + rnd() * 0.26, amp: 0, speed: 0, phase: 0, layer, warm: rnd() < 0.18 });
    } else if (layer === 1) {
      out.push({
        x,
        y,
        r: 1 + rnd() * 1,
        base: 0.4 + rnd() * 0.3,
        amp: 0.18 + rnd() * 0.3,
        speed: 0.4 + rnd() * 1.1,
        phase: rnd() * Math.PI * 2,
        layer,
        warm: rnd() < 0.2,
      });
    } else {
      out.push({
        x,
        y,
        r: 2 + rnd() * 1,
        base: 0.72 + rnd() * 0.26,
        amp: 0.14 + rnd() * 0.2,
        speed: 0.3 + rnd() * 0.8,
        phase: rnd() * Math.PI * 2,
        layer,
        warm: rnd() < 0.3,
      });
    }
  }
  return out;
}

/** 背景星尘画布：屏幕空间尺寸 + 相机变换绘制（与记忆星层同一相机） */
function StarfieldCanvas({
  world,
  clusters,
  camRef,
  reduced,
  redrawRef,
}: {
  world: { w: number; h: number };
  clusters: Map<string, Cluster>;
  camRef: React.RefObject<Cam>;
  reduced: boolean;
  redrawRef: React.RefObject<(() => void) | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stars = useMemo(() => makeBgStars(world, clusters), [world, clusters]);
  // 星云（2 团，随相机缩放平移）：世界坐标固定，营造深空层次
  const nebulas = useMemo(
    () => [
      { x: world.w * 0.3, y: world.h * 0.26, r: Math.min(world.w, world.h) * 0.42, hue: 232 },
      { x: world.w * 0.72, y: world.h * 0.68, r: Math.min(world.w, world.h) * 0.5, hue: 258 },
    ],
    [world]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let vw = 0;
    let vh = 0;
    let raf = 0;
    let running = true;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      vw = Math.max(1, rect.width);
      vh = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (t: number) => {
      const cam = camRef.current ?? { scale: 1, tx: 0, ty: 0 };
      ctx.clearRect(0, 0, vw, vh);

      // 星云（径向渐变，极淡，随相机变换）
      for (const nb of nebulas) {
        const cx = nb.x * cam.scale + cam.tx;
        const cy = nb.y * cam.scale + cam.ty;
        const rr = nb.r * cam.scale;
        if (cx + rr < 0 || cx - rr > vw || cy + rr < 0 || cy - rr > vh) continue;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
        g.addColorStop(0, `hsla(${nb.hue}, 70%, 58%, 0.09)`);
        g.addColorStop(0.55, `hsla(${nb.hue}, 62%, 44%, 0.04)`);
        g.addColorStop(1, 'hsla(232, 60%, 20%, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - rr, cy - rr, rr * 2, rr * 2);
      }

      // 三层星点
      for (const s of stars) {
        const sx = s.x * cam.scale + cam.tx;
        const sy = s.y * cam.scale + cam.ty;
        const r = s.r * cam.scale;
        if (sx < -30 || sx > vw + 30 || sy < -30 || sy > vh + 30) continue;
        const a = s.amp > 0
          ? Math.max(0.04, Math.min(1, s.base + Math.sin(t / 1000 * s.speed + s.phase) * s.amp))
          : s.base;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = s.warm
          ? `rgba(255, 236, 200, ${a})`
          : `rgba(212, 227, 255, ${a})`;
        ctx.fill();
        // 亮星十字星芒（canvas 画线，线宽恒定屏幕 0.8px，不随缩放变粗）
        if (s.layer === 2 && a > 0.35) {
          const L = r * 3.4;
          ctx.strokeStyle = `rgba(216, 231, 255, ${(a - 0.3) * 0.3})`;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(sx - L, sy);
          ctx.lineTo(sx + L, sy);
          ctx.moveTo(sx, sy - L);
          ctx.lineTo(sx, sy + L);
          ctx.stroke();
        }
      }
    };

    const loop = (t: number) => {
      if (!running) return;
      draw(t);
      raf = requestAnimationFrame(loop);
    };

    resize();
    if (reduced) {
      draw(0);
      redrawRef.current = () => draw(0);
    } else {
      raf = requestAnimationFrame(loop);
    }

    const ro = new ResizeObserver(() => {
      resize();
      if (reduced) draw(0);
    });
    ro.observe(canvas);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      redrawRef.current = null;
    };
  }, [stars, nebulas, camRef, reduced, redrawRef]);

  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 h-full w-full" />;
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
  // ---- 数据状态（承袭 v2.5.11）----
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StarFilter>('all');
  const [selected, setSelected] = useState<StarItem | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  /** 数据修订号：编辑/删除后重读 localStorage 重建星图 */
  const [rev, setRev] = useState(0);

  // ---- LOD / 相机显示态 ----
  const [lod, setLod] = useState<Lod>('mid');
  const [zoomLabel, setZoomLabel] = useState(1);
  const lodRef = useRef<Lod>('mid');
  const lastLabelAt = useRef(0);

  // ---- 相机（高频手势直写 DOM，React 只感知档位）----
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const camRef = useRef<Cam>({ scale: 1, tx: 0, ty: 0 });
  const animRef = useRef<number>(0);
  const reducedRef = useRef(false);
  const [reduced, setReduced] = useState(false);
  const redrawBgRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);
  useEffect(() => {
    const on = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    reducedRef.current = on;
    setReduced(on);
  }, []);

  // 手势簿记
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const panLastRef = useRef({ x: 0, y: 0 });
  const pinchRef = useRef<null | {
    d0: number;
    cx0: number;
    cy0: number;
    scale0: number;
    tx0: number;
    ty0: number;
  }>(null);
  const movedRef = useRef(0);
  const tapRef = useRef({ t: 0, x: 0, y: 0 });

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

  /** 星轨连线（近景）：同联系人 MST，line 坐标 = 世界 px */
  const links = useMemo(() => {
    if (lod !== 'near') return [] as { x1: number; y1: number; x2: number; y2: number; color: string }[];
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
  }, [lod, items, pos, clusters]);

  // ---- 相机工具 ----

  /** 世界尺寸 ref（每渲染同步：clampCam/手势闭包永不留过期 world）——
   *  zoomStep/onWheel 等 useCallback 闭包不依赖 world 重建，必须经 ref 读最新值 */
  const worldRef = useRef(world);
  worldRef.current = world;

  const vpSize = () => {
    const el = viewportRef.current;
    return { w: el?.clientWidth || vp.w, h: el?.clientHeight || vp.h };
  };

  /** 相机硬边界（世界必须覆盖视口或贴边） */
  const clampCam = useCallback((c: Cam): Cam => {
    const { w: vpw, h: vph } = vpSize();
    const wd = worldRef.current;
    const m = EDGE_MARGIN_PX / c.scale;
    // 世界坐标下允许的视口左上角范围
    const minX = -m;
    const minY = -m;
    const maxX = wd.w - vpw / c.scale + m;
    const maxY = wd.h - vph / c.scale + m;
    // cam 左上角世界坐标 = -tx/scale
    const camX = Math.min(Math.max(-c.tx / c.scale, minX), maxX);
    const camY = Math.min(Math.max(-c.ty / c.scale, minY), maxY);
    return { scale: c.scale, tx: -camX * c.scale, ty: -camY * c.scale };
  }, []);

  /** 是否越界（决定松手回弹） */
  const isOutside = useCallback((c: Cam): boolean => {
    const { w: vpw, h: vph } = vpSize();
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

  /** 相机 → DOM（transform 直写 + --zoom 注入 + LOD 档位 + 节流 zoom 读数） */
  const apply = useCallback(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const cam = camRef.current;
    layer.style.transform = `translate(${cam.tx}px, ${cam.ty}px) scale(${cam.scale})`;
    layer.style.setProperty('--zoom', String(cam.scale));
    const nextLod: Lod = cam.scale < LOD_FAR ? 'far' : cam.scale < LOD_NEAR ? 'mid' : 'near';
    if (nextLod !== lodRef.current) {
      lodRef.current = nextLod;
      setLod(nextLod);
    }
    const now = performance.now();
    if (now - lastLabelAt.current > 90) {
      lastLabelAt.current = now;
      setZoomLabel(Math.round(cam.scale * 100) / 100);
    }
    if (reducedRef.current) redrawBgRef.current?.();
  }, []);

  /** 相机动画（easeOutCubic；reduced-motion 瞬时） */
  const animateTo = useCallback(
    (target: Cam, dur = 420) => {
      cancelAnimationFrame(animRef.current);
      if (reducedRef.current) {
        camRef.current = target;
        apply();
        return;
      }
      const start = { ...camRef.current };
      const t0 = performance.now();
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / dur);
        const e = 1 - Math.pow(1 - k, 3);
        camRef.current = {
          scale: start.scale + (target.scale - start.scale) * e,
          tx: start.tx + (target.tx - start.tx) * e,
          ty: start.ty + (target.ty - start.ty) * e,
        };
        apply();
        if (k < 1) animRef.current = requestAnimationFrame(step);
      };
      animRef.current = requestAnimationFrame(step);
    },
    [apply]
  );

  /** 世界/视口变化：相机复位到世界中心（1x） */
  useEffect(() => {
    const { w: vpw, h: vph } = vpSize();
    camRef.current = {
      scale: 1,
      tx: vpw / 2 - world.w / 2,
      ty: vph / 2 - world.h / 2,
    };
    apply();
  }, [world, apply]);

  useEffect(() => () => cancelAnimationFrame(animRef.current), []);

  /** 缩放一步（顶部 −/+ 钮 & 双击空白）：以视口中心为锚 */
  const zoomStep = useCallback(
    (factor: number, dur = 380) => {
      const { w: vpw, h: vph } = vpSize();
      const cur = camRef.current;
      const ns = Math.min(MAX_SCALE, Math.max(MIN_SCALE, cur.scale * factor));
      const cxw = (vpw / 2 - cur.tx) / cur.scale;
      const cyw = (vph / 2 - cur.ty) / cur.scale;
      animateTo(clampCam({ scale: ns, tx: vpw / 2 - cxw * ns, ty: vph / 2 - cyw * ns }), dur);
    },
    [animateTo]
  );

  // ---- 手势（Pointer Events：单指平移 / 双指捏合） ----

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (selected) return; // 弹窗打开：遮罩已拦截，防御
    cancelAnimationFrame(animRef.current);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 1) {
      panLastRef.current = { x: e.clientX, y: e.clientY };
      movedRef.current = 0;
    } else if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      const cam = camRef.current;
      pinchRef.current = {
        d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        cx0: (a.x + b.x) / 2,
        cy0: (a.y + b.y) / 2,
        scale0: cam.scale,
        tx0: cam.tx,
        ty0: cam.ty,
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pts = pointersRef.current;
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pts.size === 1) {
      // 单指平移（越界阻尼）
      const dx = e.clientX - panLastRef.current.x;
      const dy = e.clientY - panLastRef.current.y;
      panLastRef.current = { x: e.clientX, y: e.clientY };
      movedRef.current += Math.abs(dx) + Math.abs(dy);
      const cam = camRef.current;
      const vpw = vpSize().w;
      const vph = vpSize().h;
      // 阻尼：先算自由位移，再对越界方向压到 22%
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
      apply();
    } else if (pts.size === 2 && pinchRef.current) {
      // 双指捏合：中点锚定（捏合中点的世界坐标跟随手指中点，不漂移）
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const p = pinchRef.current;
      const ns = Math.min(MAX_SCALE, Math.max(MIN_SCALE, (p.scale0 * d) / p.d0));
      const wx = (p.cx0 - p.tx0) / p.scale0;
      const wy = (p.cy0 - p.ty0) / p.scale0;
      camRef.current = clampCam({ scale: ns, tx: cx - wx * ns, ty: cy - wy * ns });
      movedRef.current += 8;
      apply();
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const pts = pointersRef.current;
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size === 0) {
      const wasPinch = pinchRef.current !== null;
      pinchRef.current = null;
      const cam = camRef.current;
      // 越界松手：阻尼弹回边界
      if (isOutside(cam)) animateTo(clampCam({ ...cam }), 460);
      // 双击空白（非捏合、近 tap 位移、目标不在星星上）：远景 ↔ 1.15x 切换
      const now = performance.now();
      const moved = movedRef.current;
      if (!wasPinch && moved < 7) {
        const rect = viewportRef.current?.getBoundingClientRect();
        const lx = rect ? e.clientX - rect.left : e.clientX;
        const ly = rect ? e.clientY - rect.top : e.clientY;
        const onStar = !!(e.target as Element).closest?.('.mem-star-hit');
        if (now - tapRef.current.t < 340 && Math.hypot(lx - tapRef.current.x, ly - tapRef.current.y) < 30) {
          tapRef.current.t = 0;
          if (!onStar) zoomStep(camRef.current.scale < 1 ? 1.15 / camRef.current.scale : 0.58 / camRef.current.scale);
        } else {
          tapRef.current = { t: now, x: lx, y: ly };
        }
      }
      if (moved >= 7) suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    } else if (pts.size === 1) {
      // 双指 → 单指：重置平移基线
      const [p] = [...pts.values()];
      panLastRef.current = { x: p.x, y: p.y };
      movedRef.current = 99;
      pinchRef.current = null;
    }
  };

  /** 滚轮缩放（桌面；锚点 = 光标） */
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (selected) return;
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const cur = camRef.current;
      const factor = Math.exp(-e.deltaY * 0.0016);
      const ns = Math.min(MAX_SCALE, Math.max(MIN_SCALE, cur.scale * factor));
      const wx = (mx - cur.tx) / cur.scale;
      const wy = (my - cur.ty) / cur.scale;
      cancelAnimationFrame(animRef.current);
      camRef.current = clampCam({ scale: ns, tx: mx - wx * ns, ty: my - wy * ns });
      apply();
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    return () => el.removeEventListener('wheel', onWheel);
  }, [selected, apply]);

  // ---- 搜索 / 过滤（亮暗联动，承袭） ----
  const q = query.trim().toLowerCase();
  const matchSearch = (it: StarItem) =>
    !q || it.content.toLowerCase().includes(q) || it.contactName.toLowerCase().includes(q);
  const isDim = (it: StarItem) => (filter !== 'all' && it.kind !== filter) || !matchSearch(it);

  // ---- 编辑 / 删除（承袭 v2.5.11） ----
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

  /** LOD 文案 */
  const lodHint: Record<Lod, string> = {
    far: '远观星图',
    mid: '星海漫游',
    near: '记忆特写',
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* 顶部：搜索胶囊（保留「可以搜索记忆」——内容/联系人名双匹配，星星亮暗联动） */}
      <div className="relative z-10 shrink-0 px-4 pt-2">
        <div className="relative">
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

      {/* 层级提示条（顶部居中悬浮）：实时 zoom + 层级引导 + −/+ 缩放钮（无障碍） */}
      <div className="pointer-events-none absolute inset-x-0 top-[52px] z-10 flex justify-center px-4">
        <div
          className="pointer-events-auto flex items-center gap-0.5 rounded-full py-[3px] pl-1.5 pr-2 backdrop-blur-2xl"
          style={{
            background: 'rgba(12,16,38,0.6)',
            boxShadow:
              'inset 0 0 0 1px rgba(255,255,255,0.10), inset 0 1px 1px rgba(255,255,255,0.07), 0 6px 22px rgba(0,0,0,0.4)',
          }}
          aria-live="off"
        >
          <button
            type="button"
            aria-label="缩小星图"
            data-testid="mem-star-zoom-out"
            onClick={() => zoomStep(1 / 1.6)}
            className="grid h-7 w-7 place-items-center rounded-full text-white/65 transition active:scale-90 active:bg-white/10"
          >
            <ZoomOut className="h-[15px] w-[15px]" strokeWidth={2.2} />
          </button>
          <span className="min-w-[112px] text-center text-[11px] font-medium tabular-nums text-white/70">
            {zoomLabel.toFixed(2).replace(/0$/, '')}x · {lodHint[lod]}
          </span>
          <button
            type="button"
            aria-label="放大星图"
            data-testid="mem-star-zoom-in"
            onClick={() => zoomStep(1.6)}
            className="grid h-7 w-7 place-items-center rounded-full text-white/65 transition active:scale-90 active:bg-white/10"
          >
            <ZoomIn className="h-[15px] w-[15px]" strokeWidth={2.2} />
          </button>
        </div>
      </div>

      {/* 星图视口：手势区（单指平移 / 双指捏合 0.5x~4x / 双击空白缩放 / 滚轮缩放） */}
      <div
        ref={viewportRef}
        className="mem-map-viewport relative mt-2 min-h-0 flex-1 overflow-hidden rounded-t-[22px]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{ cursor: 'grab' }}
      >
        {/* 边缘暗角（世界边界外渐隐，营造无限深空） */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[6]"
          style={{
            background:
              'radial-gradient(ellipse at center, transparent 52%, rgba(3,5,14,0.5) 100%)',
          }}
        />

        {!loaded ? (
          <div className="absolute inset-0 grid place-items-center text-[#7FA8FF]/70">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : items.length === 0 ? (
          <div className="absolute inset-0 grid place-items-center px-10 text-center">
            <p className="text-[13.5px] leading-relaxed text-white/45">
              这片星空还没有记忆
              <br />
              和TA多聊聊，回忆会化作星星亮起
            </p>
          </div>
        ) : (
          <>
            {/* 背景星尘 canvas（三层景深装饰，随相机缩放平移） */}
            <StarfieldCanvas
              world={world}
              clusters={clusters}
              camRef={camRef}
              reduced={reduced}
              redrawRef={redrawBgRef}
            />

            {/* 世界坐标层（transform = 相机）：记忆星 + 星轨连线 + 摘要标签 + 记忆卡片 */}
            <div ref={layerRef} className="mem-map-layer absolute inset-0 z-[2]" style={{ width: world.w, height: world.h }}>
              {/* 近景星轨连线（同色 = 同一个人） */}
              {lod === 'near' && links.length > 0 && (
                <svg
                  aria-hidden="true"
                  className="absolute inset-0 h-full w-full"
                  width={world.w}
                  height={world.h}
                >
                  {links.map((l, i) => (
                    <line
                      key={i}
                      x1={l.x1}
                      y1={l.y1}
                      x2={l.x2}
                      y2={l.y2}
                      stroke={l.color}
                      strokeWidth={1.1}
                      strokeOpacity={0.26}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </svg>
              )}

              {/* 记忆星星（每条记忆一颗：锐利小圆点 + box-shadow 光晕 + 长期/核心十字星芒） */}
              {items.map((it) => {
                const p = pos.get(it.key);
                if (!p) return null;
                const d = starDiameter(it);
                const col = starColor(it);
                const dim = isDim(it);
                const sel = selected?.key === it.key;
                const glow = clusters.get(it.contactId)?.color ?? col.glow;
                /** 星光峰值亮度（--star-max）：变暗 0.14 / 沉淀 0.55 / 正常 0.95 */
                const max = dim ? 0.14 : it.dim ? 0.55 : 0.95;
                const h = hashStr(`tw-${it.key}`);
                return (
                  <button
                    key={it.key}
                    type="button"
                    aria-label={`${KIND_LABEL[it.kind]}记忆：${it.contactName}`}
                    data-testid={`mem-star-${it.key}`}
                    onClick={() => {
                      if (suppressClickRef.current) return;
                      setSelected(it);
                      setEditing(false);
                      setConfirmDel(false);
                    }}
                    className="mem-star-hit group absolute z-[3] grid place-items-center rounded-full"
                    style={{
                      left: p.x,
                      top: p.y,
                      width: Math.max(26, d + 18),
                      height: Math.max(26, d + 18),
                      transform: `translate(-50%, -50%)${sel ? ' scale(1.5)' : ''}`,
                      transition: 'transform .3s ease',
                    }}
                  >
                    {/* 星光本体：径向渐变白核（锐利）+ box-shadow 光晕（零 blur） */}
                    <span
                      aria-hidden="true"
                      className="mem-star-dot block rounded-full"
                      style={
                        {
                          width: d,
                          height: d,
                          background: `radial-gradient(circle at 42% 40%, #FFFFFF 0%, ${col.core} 58%, ${glow} 100%)`,
                          boxShadow: `0 0 ${Math.max(4, d * 2.4)}px ${Math.max(1, d * 0.55)}px ${glow}, 0 0 ${d * 5}px ${d * 0.9}px ${hexA(glow, 0.28)}`,
                          animationDuration: `${2400 + (h % 2600)}ms`,
                          animationDelay: `${(h >>> 7) % 3600}ms`,
                          '--star-max': max,
                          opacity: max,
                          filter: dim ? 'saturate(0.4)' : undefined,
                        } as React.CSSProperties
                      }
                    />
                    {/* 长期/核心：十字星芒（导航级亮星） */}
                    {(it.kind === 'long' || it.kind === 'ltm') && !dim && (
                      <span
                        aria-hidden="true"
                        className="mem-star-cross pointer-events-none"
                        style={
                          {
                            width: d * 3.4,
                            height: d * 3.4,
                            animationDuration: `${2600 + (h % 2400)}ms`,
                            animationDelay: `${(h >>> 7) % 3600}ms`,
                            '--cross-max': it.dim ? 0.5 : 1,
                          } as React.CSSProperties
                        }
                      />
                    )}
                  </button>
                );
              })}

              {/* 中景摘要标签（LOD mid）：长期/核心星旁的联系人名 + 摘要（屏幕恒定字号） */}
              {lod === 'mid' &&
                items.map((it) => {
                  if (it.kind === 'frag') return null;
                  const p = pos.get(it.key);
                  if (!p) return null;
                  const dim = isDim(it);
                  if (dim) return null; // 变暗的星不亮标签（搜索/过滤聚焦）
                  const flip = p.x > world.w * 0.8;
                  const glow = clusters.get(it.contactId)?.color ?? '#8FB8FF';
                  return (
                    <div
                      key={`lb-${it.key}`}
                      className="mem-map-label"
                      aria-hidden="true"
                      style={{
                        left: p.x,
                        top: p.y,
                        color: it.kind === 'long' ? 'rgba(255,233,190,0.82)' : 'rgba(224,234,255,0.78)',
                        transform: `${flip ? 'translate(calc(-100% - 11px), -50%)' : 'translate(11px, -50%)'} scale(calc(1 / var(--zoom, 1)))`,
                        textShadow: `0 0 8px ${hexA(glow, 0.5)}, 0 1px 6px rgba(4,8,24,0.95)`,
                      }}
                    >
                      {it.contactName} · {it.content.slice(0, 10)}
                    </div>
                  );
                })}

              {/* 近景完整记忆卡片（LOD near）：内容两行摘要 + 类别点 + 联系人名（屏幕恒定大小） */}
              {lod === 'near' &&
                items.slice(0, 400).map((it) => {
                  const p = pos.get(it.key);
                  if (!p) return null;
                  const dim = isDim(it);
                  const glow = clusters.get(it.contactId)?.color ?? '#8FB8FF';
                  const flip = p.x > world.w * 0.78;
                  return (
                    <div
                      key={`cd-${it.key}`}
                      className="mem-map-card"
                      aria-hidden="true"
                      style={{
                        left: p.x,
                        top: p.y,
                        opacity: dim ? 0.35 : 1,
                        transform: `${flip ? 'translate(calc(-100% - 13px), -50%)' : 'translate(13px, -50%)'} scale(calc(1 / var(--zoom, 1)))`,
                      }}
                    >
                      <div
                        className="flex items-center gap-1.5 text-[10px] font-semibold leading-none"
                        style={{ color: glow }}
                      >
                        <span
                          className="inline-block h-[5px] w-[5px] shrink-0 rounded-full"
                          style={{ background: glow, boxShadow: `0 0 5px ${glow}` }}
                        />
                        <span className="truncate">{it.contactName}</span>
                        <span className="shrink-0 font-normal text-white/35">{KIND_LABEL[it.kind]}</span>
                      </div>
                      <p className="mem-map-card-clip mt-1 text-[11.5px] leading-[1.45] text-white/85">
                        {it.content}
                      </p>
                    </div>
                  );
                })}
            </div>
          </>
        )}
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

/** hex/rgba 光晕色 → 指定透明度 rgba 字符串 */
function hexA(color: string, a: number): string {
  if (color.startsWith('rgba')) return color.replace(/[\d.]+\)$/, `${a})`);
  const hex = color.replace('#', '');
  if (hex.length === 6) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  return color;
}
