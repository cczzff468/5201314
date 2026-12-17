/**
 * 跳一跳 3D 渲染 + 跳跃物理引擎（v4.9.58 移植重建；v4.9.59 竖屏化；v4.9.60 回合制多人）。
 *
 * v4.9.60 机主令「多人一起玩跳一跳就是格子上面显示两个人的人物…他跳完一格我跳，
 * 他死了我继续跳…两个人都死了就结束了（三人四人同理）」：
 * - 回合制多人：2~4 枚棋子同屏站在各自格子上，带名字牌；只有「当前回合」的棋子
 *   会响应长按蓄力（其余全部静止观看）；远端玩家跳格由 syncPlayers 广播驱动——
 *   块号前进 → 抛物线补间跳跃动画，出局 → 四向跌倒动画；相机跟随当前行动棋子。
 * - 出局容差根修（机主令「明明感觉能不失败，但他失败了」）：棋子底座视觉半径 0.5
 *   而旧判定半径仅 0.25——视觉上身体还压着方块却判死。JUMPER_HALF 放宽至 0.4、
 *   落点再送 EDGE_GRACE=4(u) 容差，站在视觉安全区内一律算踩中。
 * - 配色换蓝灰白（机主令「跳一跳游戏风格变成蓝灰白」）：天空/方块/棋子全部
 *   蓝灰白系，棋子四人四色可辨（海军蓝/珊瑚/青绿/琥珀）。
 *
 * 血统：移植 GitHub 经典开源 xmoyKing/jump（原作者 Jesse Luo）核心玩法机——
 * 正交等距视角、锥台身 + 圆头棋子、长按蓄力压缩、松手抛物线、轴向落点判定。
 * 本项目适配：方块序列来自 jumpjump.ts（种子化联机同序列），计分沿用 scoreFor。
 * 帧率无关化：经典版 60fps 帧步进统一乘 dt 归一系数 nd。
 */
import * as THREE from 'three';
import { scoreFor, SPECIAL_NAME, type JjSequence } from './jumpjump';

/** u/v 引擎单位 → three 世界单位（方块 108u ≈ 2.7，对齐经典版 cubeWidth=3 一档） */
const S = 40;
/** 视锥缩放上限（经典版横屏同参 80）；窄屏按 calcFr 自适应拉远 */
const FR_MAX = 80;
/** v4.9.60 误判失败根修：棋子碰撞判定半径（旧 0.25 < 视觉底座半径 0.5 → 视觉安全却判死） */
const JUMPER_HALF = 0.4;
/** v4.9.60 成功容差放宽（u 单位）：踩中判定 = 距块中心 < half + EDGE_GRACE */
const EDGE_GRACE = 4;
/** 多人棋子配色（蓝灰白基调下的可辨四色：我=海军蓝，依次珊瑚/青绿/琥珀） */
const PIECE_COLORS = [0x27405e, 0xc9564f, 0x3f9e7a, 0xd9a13b];

/** 一次得分事件明细（HUD 弹字用） */
export interface Jump3dScoreInfo {
  gained: number;
  perfect: boolean;
  combo: number;
  bonus: number;
  specialName?: string;
}

/** 回合同步的玩家渲染态（服务端 jj.players 广播；score 为服务端累计分——续局/重进时棋子分从这初始化） */
export interface JjPlayerRender {
  id: string;
  name: string;
  blockIdx: number;
  dead: boolean;
  score?: number;
}

export interface Jump3dCallbacks {
  /** 本地棋子踩中下一格（score 为该玩家累计分；blockIdx 为落点块号） */
  onScore: (score: number, info: Jump3dScoreInfo, blockIdx: number) => void;
  /** 本地棋子死亡（finalScore 为该玩家累计分定格） */
  onDeath: (finalScore: number) => void;
  /** v4.9.62 加 'land'：落地闷响（与 perfect/special 叠加不冲突） */
  sfx: (name: 'jump' | 'perfect' | 'special' | 'dead' | 'land') => void;
}

export interface Jump3dOptions {
  /** 初始在场玩家（单人 = 一个；多人 = 服务端 jj.players） */
  players: JjPlayerRender[];
  /** 当前回合玩家 id（行动位——只有 TA 响应输入） */
  activeId: string;
  /** 本地玩家 id（输入闸门：activeId === localId 才蓄力） */
  localId: string;
  /** v4.9.61 回合由服务端确认（联机房 true）：跳完一格锁输入到服务端确认；单人 false 完全不锁 */
  serverTurn?: boolean;
}

/** 单枚棋子（多人同屏）：锥台身 + 圆头 + 名字牌 + 补间动画槽 */
interface Piece {
  id: string;
  name: string;
  blockIdx: number;
  dead: boolean;
  score: number;
  combo: number;
  color: number;
  group: THREE.Group;
  body: THREE.Mesh;
  head: THREE.Mesh;
  label: THREE.Sprite;
  labelTex: THREE.CanvasTexture;
  /** 非行动位的补间动画（跳格 / 出局跌倒） */
  anim:
    | null
    | { kind: 'hop'; t: number; dur: number; from: THREE.Vector3; to: THREE.Vector3; peak: number; fromBlock: number; toBlock: number }
    | { kind: 'fall'; t: number; dur: number; rotAxis: 'x' | 'z'; rotSign: number; rotCap: number; y0: number; yEnd: number };
  /** v4.9.62 机主令「动画僵硬优化」：形体弹簧（sy=身体纵轴缩放目标 1；起跳拉伸/
   *  落地压扁给冲击量，阻尼弹簧回弹——替代旧版线性加减） */
  deform: { sy: number; vy: number };
  /** v4.9.62 落地平滑回中：落点 → 块中心的短补间（替代旧版瞬移抽动） */
  recenter: { t: number; dur: number; fromX: number; fromZ: number; toX: number; toZ: number } | null;
}

/** v4.9.62 蓄力时长上限（秒）：与旧版线性压缩到底的时刻完全一致（41.67 帧 ≈ 0.694s），
 *  速度累计窗口不变——只把视觉压缩改成 easeOut，蓄力手感与判定完全不变 */
const CHARGE_MAX = 0.6944;
/** v4.9.62 形体弹簧参数：刚度/阻尼（欠阻尼 → 落地压扁后自然回弹一次，不生硬） */
const SPRING_K = 320;
const SPRING_C = 19;

type Phase = 'idle' | 'charging' | 'flying' | 'falling' | 'dead';

/** 蓝灰白色板（v4.9.60 机主令「跳一跳变成蓝灰白风格」）：雾蓝/雾灰/云白三段面色 */
const PASTEL = [0xdfe9f2, 0xd2e0ec, 0xc8d8e6, 0xe6eef5, 0xcddde9, 0xd6e4f0];

export class JumpJump3D {
  private container: HTMLElement;
  private seq: JjSequence;
  private cb: Jump3dCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.OrthographicCamera;
  private dirLight: THREE.DirectionalLight;

  private meshByIndex = new Map<number, THREE.Group>();
  /** v4.9.60 多人棋子表 */
  private pieces = new Map<string, Piece>();
  private activeId: string | null = null;
  private localId: string;

  /** 本地行动位的蓄力/飞行状态（同屏同一时刻只有一枚棋子在飞） */
  private phase: Phase = 'idle';

  // v4.9.59 竖屏自适应视锥缩放（窄屏拉远，宽屏经典 80）与构图微沉量
  private fr = FR_MAX;
  private camBias = 0;
  /** v4.9.59 美化：高空柔云（跟随相机构图，随时间缓漂） */
  private clouds: THREE.Group | null = null;
  private cloudTex: THREE.CanvasTexture | null = null;

  /** v4.9.60 当前回合光环（压在行动棋子格面上，脉动提示） */
  private ring: THREE.Mesh | null = null;

  /** 蓄力/飞行速度（经典版每帧常量，乘 nd 帧率归一） */
  private xSpeed = 0;
  private ySpeed = 0;
  /** v4.9.60 回合锁：本地棋子跳完一格后，等服务端广播回合切走才重新解锁输入
   *  （防止上报往返间隙里又蓄力多跳一格 → 服务端判「还没轮到」→ 视觉回跳）；
   *  上报丢失时 8s 超时自解锁（配合上层轮询拉回权威态自愈）。
   *  v4.9.61 机主反馈「我跳了一次以后再长按跳没有反应」根修：单人模式没有服务端回合广播，
   *  旧版跳完一格也上锁 → 8 秒内长按全部无效；现在 serverTurn=false（单人）完全不锁，
   *  联机模式仅在服务端确认我落的那一格（syncPlayers 块号追平）或回合切走时解锁 */
  private turnLock = false;
  private turnLockAt = 0;
  /** 我正在等服务端确认「落到这一格」 */
  private awaitBlock = 0;
  private serverTurn = false;
  /** 当前跳沿哪条轴（'u' → three.x，'v' → three.z） */
  private jumpAxis: 'u' | 'v' = 'u';
  /** 本地行动棋子跌倒动画参数 */
  private fall = { rotAxis: 'x' as 'x' | 'z', rotSign: 1, rotCap: Math.PI / 2, yEnd: -7, spinning: true };
  /** v4.9.62 蓄力计时/飞行计时/跌落速度（动画缓动用；不影响蓄力速度累计常量） */
  private chargeT = 0;
  private flyT = 0;
  private fallDrop = 0.1;
  private camTarget = new THREE.Vector3();
  private camNext = new THREE.Vector3();

  private raf = 0;
  private lastT = 0;
  private ro: ResizeObserver;
  private disposed = false;

  constructor(container: HTMLElement, seq: JjSequence, cb: Jump3dCallbacks, opts: Jump3dOptions) {
    this.container = container;
    this.seq = seq;
    this.cb = cb;
    this.localId = opts.localId;
    this.serverTurn = opts.serverTurn === true;
    this.activeId = opts.activeId;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0); // 透明画布：天空渐变由容器 CSS 提供
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // 注：r186 起 WebGLShadowMap.radius 已移除——柔边靠 PCFShadowMap 自身
    this.renderer.domElement.style.position = 'absolute';
    this.renderer.domElement.style.inset = '0';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    // v4.9.70 长按偶发失灵根修配套：iOS/WebView 长按的「选中放大镜/系统呼出菜单」与
    // pointer 事件抢占同源——画布自身再显式声明不可选中/禁呼出（外层 select-none
    // 只作用于 React 容器，SVG/Canvas 命中目标不同时不一定继承，双保险不依赖继承链）
    this.renderer.domElement.style.userSelect = 'none';
    this.renderer.domElement.style.webkitUserSelect = 'none';
    // v4.9.75 tsc 收口：webkitTouchCallout 是 iOS 私有扩展，lib.dom 没收录—— cast 后赋值
    (this.renderer.domElement.style as CSSStyleDeclaration & { webkitTouchCallout?: string }).webkitTouchCallout = 'none';
    container.appendChild(this.renderer.domElement);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.fr = this.calcFr(w);
    this.camBias = this.calcBias(h);
    this.camera = new THREE.OrthographicCamera(-w / this.fr, w / this.fr, h / this.fr, -h / this.fr, 0.1, 600);
    this.renderer.setSize(w, h, false);

    // 灯光：环境 + 跟随投影的平行光（经典版结构）
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.05));
    this.dirLight = new THREE.DirectionalLight(0xffffff, 1.85);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(2048, 2048);
    const sc = this.dirLight.shadow.camera as THREE.OrthographicCamera;
    sc.left = -16; sc.right = 16; sc.top = 16; sc.bottom = -16; sc.near = 1; sc.far = 260;
    this.dirLight.shadow.bias = -0.0006;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    this.createClouds();
    this.createRing();

    // v4.9.60：全部在场棋子入场就位（各自站在自己的格子上；颜色按座位序稳定分配）
    opts.players.forEach((p, i) => this.createPiece(p, i));
    this.activeId = opts.activeId;
    const ap = this.activePiece();
    if (ap) this.placePieceOn(ap, ap.blockIdx);

    // 初始相机：跟随当前行动棋子的窗口（0..2 块）
    const anchor = ap ?? this.pieces.values().next().value as Piece | undefined;
    const b0 = this.seq.blocks[anchor ? anchor.blockIdx : 0];
    const b1 = this.seq.blocks[Math.min((anchor ? anchor.blockIdx : 0) + 1, this.seq.blocks.length - 1)];
    this.camTarget.set((b0.u + b1.u) / 2 / S, 0, (b0.v + b1.v) / 2 / S);
    this.camNext.copy(this.camTarget);
    this.ensureAroundAll();
    this.applyCamera();

    // 输入：画布长按/松手（竖屏直接命中，无需 transform 映射）+ 桌面空格键。
    // v4.9.70 机主反馈「长按蓄力偶发不响应」根修——旧版四条断根性缺陷：
    // ① 监听只挂在画布元素上且不 setPointerCapture：蓄力中指针移出画布（鼠标拖出/触摸
    //   被浮层盖住/元素被重插）时 pointerup 送到别的元素 → 画布永远收不到 up；
    // ② pointercancel 被当作正常松手（release）：系统手势（控制中心下拉/呼出条）打断
    //   时会以当时的蓄力值“幽灵起跳”，还会把一次打断变成一次误操作；
    // ③ 多指无 pointerId 纪律：蓄力中第二根手指（误触/手掌）的 pointerup 也能触发起跳；
    // ④ up 永远收不到时 phase 卡在 'charging'：startCharge 静默早退 → “后续按不动”
    //   （永久死态，直到重开一局）。
    // 根修口径：setPointerCapture 把 up 锁回画布 + pointerId 配对（只有发起蓄力的那根
    // 手指能结束它）+ lostpointercapture/窗口级 pointerup 兑底 + pointercancel 改为
    // 「取消蓄力复位」而非起跳 + blur/后台可见性变化时取消 + 蓄力 12s 看门狗自查。
    // v4.9.71 残留失灵收尾（「连玩几局后/快速点按后偶发按不动」两处残余断点）：
    // ⑤ 撤 isPrimary 硬门禁——iOS WebKit 已知缺陷：系统手势打断（pointercancel）或
    //    快速连点后，「主指针」槽位可能仍挂在已结束的那次触摸上，之后唯一的真实手指
    //    会被错标 isPrimary=false，旧门禁直接吞掉 → 表现为「长按没反应」（见 onDown）；
    //    多指纪律不再依赖 isPrimary：phase 状态机 + chargePid 指针配对已足够。
    // ⑥ charging 态收到新 down 一律「先复位再蓄力」（互斥保护，见 onDown）——旧指针
    //    的 up/cancel 在全部兑底路径都没等到时（极端设备时序），不再干等 12s 看门狗；
    //    另有权威回退复活时清 falling/dead 残留态（见 syncPlayers 重开复位分支）。
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onCancel);
    el.addEventListener('lostpointercapture', this.onLostCapture);
    el.addEventListener('contextmenu', this.onCtx);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    // 窗口级兑底（capture 阶段）：即便画布捕获意外失效/被顶掉，同一 pointerId 的 up
    // 也能在窗口层被拦截到——第五道保险，保证 charging 状态机永不停摆
    window.addEventListener('pointerup', this.onWinUp, true);
    window.addEventListener('pointercancel', this.onWinCancel, true);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onVis);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);

    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointerup', this.onUp);
    el.removeEventListener('pointercancel', this.onCancel);
    el.removeEventListener('lostpointercapture', this.onLostCapture);
    el.removeEventListener('contextmenu', this.onCtx);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointerup', this.onWinUp, true);
    window.removeEventListener('pointercancel', this.onWinCancel, true);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.onVis);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else if (mat) mat.dispose();
    });
    for (const p of this.pieces.values()) p.labelTex.dispose();
    this.renderer.dispose();
    this.cloudTex?.dispose();
    el.remove();
  }

  // ---------------- 视锥自适应（v4.9.59 竖屏化） ----------------
  /** 横向恒可视 ~9.5 世界单位：窄竖屏（w≈390 → fr≈41）块面约占屏宽 28%；宽横屏维持经典 80 */
  private calcFr(w: number): number {
    return Math.min(FR_MAX, Math.max(40, w / 9.5));
  }

  /** 构图微沉：竖屏视野高（≈20 单位）时棋局居中偏下、天空留白在上（上限 2.6） */
  private calcBias(h: number): number {
    return Math.min(2.6, (h / this.fr) * 0.082);
  }

  // ---------------- 输入 ----------------
  private onCtx = (e: Event): void => { e.preventDefault(); };
  private onKey = (e: KeyboardEvent): void => {
    if (e.code !== 'Space' || e.repeat) return;
    e.preventDefault();
    this.startCharge();
  };
  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code !== 'Space') return;
    e.preventDefault();
    this.release();
  };

  /** v4.9.70 发起蓄力的那根指针（null=无蓄力中指针）；up/cancel 只认这个 id */
  private chargePid: number | null = null;
  /** v4.9.70 蓄力开始时刻（12s 看门狗自查用——事件全部丢失时主动复位） */
  private chargeAt = 0;

  private onDown = (e: PointerEvent): void => {
    // v4.9.71 根修⑤：撤 isPrimary 硬门禁（多指纪律改由下方互斥保护 + chargePid 配对
    // 承担）——iOS WebKit 已知缺陷：触摸被系统手势打断（pointercancel）或快速连点后，
    // 「主指针」槽位可能仍挂在已结束的那次触摸上，之后唯一的真实手指会被错标
    // isPrimary=false，旧门禁静默吞掉 = 「连玩几局后/快速点按后长按偶发失灵」残留元凶。
    if (e.pointerType === 'mouse' && e.button !== 0) return; // 鼠标右键/中键不蓄力
    // preventDefault：阻止 iOS 长按选中/拖拽等默认行为抢走后续事件（画布上任何触摸
    // 都不该喂养系统手势——含即将被闸门拒绝的 down，一律掐断默认行为）
    e.preventDefault();
    if (!this.inputMine()) return; // 回合闸门：不是我的行动位不蓄力
    // v4.9.71 根修⑥ down 互斥保护：已是蓄力态时收到新 down，无法区分「旧指针还活着」
    // 与「旧指针的 up 在所有兑底路径都没等到」（也可能是键盘蓄力挂起）——一律按
    // 「旧蓄力作废」处理：先复位再以新指针重新蓄力，保证每次按压必有响应，彻底消灭
    // 「卡在 down 态干等 12s 看门狗」的空窗。代价只是多指误触会重计蓄力（可接受）。
    if (this.phase === 'charging') this.cancelCharge();
    if (this.phase !== 'idle') return; // flying/falling/dead：合法流程态，本地物理/上层重开自会收尾，不抢跳
    // 把后续 up/cancel 锁回画布：即使蓄力中手指移出画布/浮层盖上来，up 也会送达
    try { this.renderer.domElement.setPointerCapture(e.pointerId); } catch { /* 无效指针：窗口兑底会接住 */ }
    this.chargePid = e.pointerId;
    this.startCharge();
  };
  private onUp = (e: PointerEvent): void => {
    if (this.chargePid === null || e.pointerId !== this.chargePid) return;
    this.chargePid = null;
    this.release();
  };
  /** v4.9.70 系统手势打断（控制中心/呼出条/浏览器接管）：取消蓄力回 idle——
   *  旧版把 pointercancel 当正常松手（release）：打断会以随机蓄力值“幽灵起跳”，
   *  既是误操作也可能在打断后留下半吊子状态；取消才是系统打断的诚实语义 */
  private onCancel = (e: PointerEvent): void => {
    if (this.chargePid === null || e.pointerId !== this.chargePid) return;
    this.chargePid = null;
    this.cancelCharge();
  };
  /** 画布捕获被系统收走（元素被移除/重插等）而蓄力未结束 → 取消复位（防卡死态） */
  private onLostCapture = (e: PointerEvent): void => {
    if (this.chargePid === null || e.pointerId !== this.chargePid) return;
    this.chargePid = null;
    this.cancelCharge();
  };
  /** 窗口级兑底：画布层 up/cancel 意外丢失时（捕获失败/浮层顶掉），同一指针也能在
   *  窗口捕获阶段被拦下——唯一要务是“绝不让 charging 悬空” */
  private onWinUp = (e: PointerEvent): void => {
    if (this.chargePid === null || e.pointerId !== this.chargePid) return;
    this.chargePid = null;
    this.release();
  };
  private onWinCancel = (e: PointerEvent): void => {
    if (this.chargePid === null || e.pointerId !== this.chargePid) return;
    this.chargePid = null;
    this.cancelCharge();
  };
  /** 窗口失焦/切后台：系统正在没收交互，取消蓄力 */
  private onBlur = (): void => {
    if (this.chargePid === null) return;
    this.chargePid = null;
    this.cancelCharge();
  };
  private onVis = (): void => {
    if (document.hidden) this.onBlur();
  };

  /** 是否轮到本地棋子行动（输入闸门——观战位不蓄力；跳完一格后锁到服务端确认回合切走） */
  private inputMine(): boolean {
    return this.activeId !== null && this.activeId === this.localId && !this.turnLock;
  }

  private startCharge(): void {
    if (this.phase !== 'idle' || !this.inputMine()) return;
    this.phase = 'charging';
    this.chargeT = 0; // v4.9.62：蓄力缓动计时清零
    this.chargeAt = performance.now(); // v4.9.70 看门狗基准
  }

  /** v4.9.70 取消蓄力：复位 idle（棋子形体由弹簧自然回弹），不触发起跳 */
  private cancelCharge(): void {
    if (this.phase !== 'charging') return;
    this.phase = 'idle';
    this.chargeT = 0;
    this.chargeAt = 0;
  }

  private release(): void {
    if (this.phase !== 'charging') return;
    const ap = this.activePiece();
    if (!ap) { this.phase = 'idle'; return; }
    this.phase = 'flying';
    this.flyT = 0; // v4.9.62：飞行前倾缓动计时
    // v4.9.62 起跳瞬间拉伸冲击（弹簧回弹到 1，替代旧版线性恢复）：蓄得越满拉伸越明显
    ap.deform.sy = 1 + Math.min(0.22, 0.1 + (1 - ap.deform.sy) * 0.24);
    ap.deform.vy = 0;
    this.cb.sfx('jump');
    const cur = this.seq.blocks[ap.blockIdx];
    const next = this.seq.blocks[ap.blockIdx + 1];
    if (next) this.jumpAxis = Math.abs(next.u - cur.u) > Math.abs(next.v - cur.v) ? 'u' : 'v';
  }

  // ---------------- v4.9.60 回合同步（服务端 jj 状态广播 → 棋子动画） ----------------
  /** 服务端权威态同步：新人入场 / 他人跳格补间 / 出局跌倒 / 回合切换 */
  syncPlayers(list: JjPlayerRender[], activeId: string): void {
    if (this.disposed) return;
    const seen = new Set<string>();
    // 颜色按座位序稳定分配（list 服务端按 seat 排序下发 → 所有客户端同色）
    list.forEach((p, i) => {
      seen.add(p.id);
      let piece = this.pieces.get(p.id);
      if (!piece) {
        piece = this.createPiece(p, i);
        this.placePieceOn(piece, p.blockIdx);
      }
      if (p.name && p.name !== piece.name) {
        piece.name = p.name;
        this.redrawLabel(piece);
      }
      // 服务端累计分同步（重进房/续局时棋子分从权威值初始化）
      if (typeof p.score === 'number') piece.score = p.score;
      // 出局（远端死亡广播 → 跌倒动画；本地棋子已自行播放过 → 只标记）
      if (p.dead && !piece.dead) {
        piece.dead = true;
        piece.combo = 0;
        if (!(p.id === this.localId && (this.phase === 'falling' || this.phase === 'dead'))) {
          this.startFallAnim(piece);
        }
      }
      // 块号前进（远端跳格 → 抛物线补间；本地刚跳完的这格已就位 → 幂等跳过）
      if (!p.dead && p.blockIdx > piece.blockIdx && !piece.anim) {
        this.startHopAnim(piece, piece.blockIdx, p.blockIdx);
      } else if (p.blockIdx < piece.blockIdx) {
        // 重开复位 / 服务端权威回退（被拒上报后拉回）：直接瞬移
        piece.blockIdx = p.blockIdx;
        this.placePieceOn(piece, p.blockIdx);
        piece.dead = p.dead;
        piece.anim = null;
        piece.group.rotation.set(0, 0, 0);
        piece.body.scale.y = 1;
        piece.head.position.y = 0;
        if (p.id === this.localId && p.dead) this.phase = 'dead';
        // v4.9.71：权威回退说我没死（回拉纠偏/重开复活）→ 清掉本地 falling/dead 残留态。
        // 旧版只在 p.dead 时置 'dead'，复活时却不复位 → phase 卡死在死亡流程里 →
        // onDown 的流程态闸门把本地回合内所有按压静默吞掉（整局「按不动」，任何
        // 看门狗都救不了——死亡流程没有超时）。复位时顺带作废残留蓄力指针/基准。
        else if (p.id === this.localId && (this.phase === 'dead' || this.phase === 'falling')) {
          this.phase = 'idle';
          this.chargePid = null;
          this.chargeAt = 0;
        }
      }
    });
    // 退场清理（离房成员）
    for (const [id, piece] of [...this.pieces]) {
      if (!seen.has(id)) {
        this.scene.remove(piece.group);
        piece.labelTex.dispose();
        this.pieces.delete(id);
      }
    }
    // 回合切换：冻结旧行动位（吸附回自己格子），启用新行动位 + 解开回合锁
    if (activeId && activeId !== this.activeId && this.pieces.has(activeId)) {
      const old = this.activePiece();
      if (old && !old.dead) {
        // 本地行动位被切走时才需要吸附（飞到一半被切理论不存在，防御性复位）
        this.placePieceOn(old, old.blockIdx);
        old.group.rotation.set(0, 0, 0);
      }
      this.phase = 'idle';
      this.xSpeed = 0;
      this.ySpeed = 0;
      this.turnLock = false;
      this.awaitBlock = 0;
      this.activeId = activeId;
      const ap = this.activePiece();
      if (ap && !ap.dead) this.placePieceOn(ap, ap.blockIdx);
      this.retargetCamera();
      this.ensureAroundAll();
    }
    // v4.9.61 根修「跳完一格后长按没反应」：服务端确认我落到了那一格（块号追平）→
    // 立即解锁（回合切给下家由上面分支处理；回合又回到我（如对手全出局）也在这里解锁）
    if (this.turnLock) {
      const mine = list.find((p) => p.id === this.localId);
      if (mine && mine.blockIdx >= this.awaitBlock) {
        this.turnLock = false;
        this.awaitBlock = 0;
      }
    }
    this.trimMeshes();
    this.ensureAroundAll();
  }

  /** 当前行动棋子 */
  private activePiece(): Piece | null {
    return this.activeId ? this.pieces.get(this.activeId) ?? null : null;
  }

  /** 远端棋子跳格补间：块心 → 块心抛物线（dur 秒，峰高按块距缩放） */
  private startHopAnim(piece: Piece, fromBlock: number, toBlock: number): void {
    const a = this.seq.blocks[fromBlock];
    const b = this.seq.blocks[Math.min(toBlock, this.seq.blocks.length - 1)];
    if (!a || !b || piece.dead) return;
    piece.anim = {
      kind: 'hop', t: 0, dur: 0.62,
      from: new THREE.Vector3(a.u / S, a.h / S, a.v / S),
      to: new THREE.Vector3(b.u / S, b.h / S, b.v / S),
      peak: 1.1 + Math.min(1.2, Math.hypot(b.u - a.u, b.v - a.v) / S * 0.22),
      fromBlock, toBlock,
    };
    piece.blockIdx = toBlock;
  }

  /** 远端棋子出局：四向跌倒（沿它最近一次跳跃轴翻倒） */
  private startFallAnim(piece: Piece): void {
    const b = this.seq.blocks[Math.max(0, piece.blockIdx)];
    const prev = this.seq.blocks[Math.max(0, piece.blockIdx - 1)];
    let rotAxis: 'x' | 'z' = 'z';
    let rotSign = 1;
    if (prev && b) {
      const alongU = Math.abs(b.u - prev.u) > Math.abs(b.v - prev.v);
      rotAxis = alongU ? 'z' : 'x';
      rotSign = alongU ? (b.u < prev.u ? 1 : -1) : (b.v < prev.v ? -1 : 1);
    }
    const y0 = piece.group.position.y;
    piece.anim = {
      kind: 'fall', t: 0, dur: 1.0,
      rotAxis, rotSign, rotCap: Math.PI / 2, y0,
      yEnd: (b ? b.h / S : 0) - 8,
    };
    this.cb.sfx('dead');
  }

  // ---------------- 主循环 ----------------
  private loop = (t: number): void => {
    if (this.disposed) return;
    const nd = Math.min(3, Math.max(0.2, (t - this.lastT) / 16.667));
    this.lastT = t;
    const ap = this.activePiece();
    const apGroup = ap?.group;
    const body = ap?.body;

    if (this.phase === 'charging' && apGroup && body) {
      // v4.9.62 机主令「动画僵硬优化」：蓄力压缩改 easeOut 平滑曲线（先快后缓），
      // 速度累计窗口与旧版完全一致（CHARGE_MAX 秒内累计，满了封顶）——手感不变、
      // 视觉从「线性顿压」变成「顺滑蓄劲」；横向鼓包补偿（压扁时身体变宽）
      this.chargeT += (16.667 * nd) / 1000;
      const ck = Math.min(1, this.chargeT / CHARGE_MAX);
      const sy = 1 - 0.5 * (1 - (1 - ck) * (1 - ck)); // easeOutQuad：1 → 0.5
      ap.deform.sy = sy;
      ap.deform.vy = 0;
      if (ck < 1) {
        this.xSpeed += 0.004 * nd;
        this.ySpeed += 0.008 * nd;
      }
    } else if (this.phase === 'flying' && apGroup && ap) {
      // 抛物线：沿轴向位移 + y 先升后降（物理积分不变）
      if (this.jumpAxis === 'u') apGroup.position.x -= this.xSpeed * nd;
      else apGroup.position.z -= this.xSpeed * nd;
      apGroup.position.y += this.ySpeed * nd;
      this.ySpeed -= 0.01 * nd;
      // v4.9.62 飞行前倾：起飞瞬间快速倾向前进方向（约 6°），落定自动回正
      this.flyT += (16.667 * nd) / 1000;
      const lean = 0.1 * Math.min(1, this.flyT * 6);
      if (this.jumpAxis === 'u') apGroup.rotation.z = lean; // 向 -x 前进 → 顶向 -x 倾
      else apGroup.rotation.x = -lean; // 向 -z 前进 → 顶向 -z 倾
      // 下降段触到支撑面 → 结算
      if (this.ySpeed <= 0) {
        const supportTop = this.supportTop(apGroup);
        if (supportTop !== null && apGroup.position.y <= supportTop) this.settle(ap);
        else if (supportTop === null && apGroup.position.y < this.standTop(ap) - 4.5) this.beginFall(ap, 'none');
      }
    } else if (this.phase === 'falling' && apGroup && ap) {
      // 跌倒：旋转到 ±90° 后加速直落（v4.9.62：初速小 + 重力加速，比匀速直坠自然）
      if (this.fall.spinning) {
        apGroup.rotation[this.fall.rotAxis] += this.fall.rotSign * 0.09 * nd;
        if (Math.abs(apGroup.rotation[this.fall.rotAxis]) >= this.fall.rotCap) this.fall.spinning = false;
      }
      this.fallDrop = Math.min(0.6, this.fallDrop + 0.02 * nd);
      apGroup.position.y -= this.fallDrop * nd;
      if (apGroup.position.y <= this.fall.yEnd) {
        this.phase = 'dead';
        this.cb.sfx('dead');
        this.cb.onDeath(ap.score);
      }
    }

    // v4.9.60 回合锁超时自解锁：上报广播丢失时不至于卡死输入（上层轮询会拉回权威态）
    if (this.turnLock && t - this.turnLockAt > 8000) this.turnLock = false;
    // v4.9.70 蓄力看门狗（第六道保险）：极端环境下 up/cancel/capture 全部丢失时，
    // 蓄力也不允许无限悬空——12s（远超正常人蓄力窗口）自动取消复位，后续长按立即可用
    if (this.phase === 'charging' && this.chargeAt > 0 && t - this.chargeAt > 12000) {
      this.chargePid = null;
      this.cancelCharge();
    }

    // v4.9.60 非行动棋子补间（远端跳格 / 出局跌倒）
    for (const p of this.pieces.values()) {
      if (p.anim && !(p.id === this.activeId && this.phase !== 'idle')) {
        p.anim.t += (16.667 * nd) / 1000;
        const k = Math.min(1, p.anim.t / p.anim.dur);
        if (p.anim.kind === 'hop') {
          const e = k * (2 - k); // easeOut
          p.group.position.lerpVectors(p.anim.from, p.anim.to, e);
          p.group.position.y += Math.sin(Math.PI * k) * p.anim.peak;
          p.group.rotation.set(0, 0, 0);
          if (k >= 1) {
            p.anim = null;
            // v4.9.62 远端棋子落地压扁回弹（与本地同款弹簧）
            p.deform.sy = 0.66;
            p.deform.vy = -1.0;
            this.ensureMeshesFor(p.blockIdx);
          }
        } else {
          // fall
          p.group.rotation[p.anim.rotAxis] += p.anim.rotSign * 0.09 * nd;
          p.group.position.y = p.anim.y0 - (p.anim.y0 - p.anim.yEnd) * (k * k);
          if (k >= 1) p.anim = null;
        }
      }
    }

    // v4.9.62 机主令「动画僵硬优化」：全体棋子形体弹簧（蓄力压缩由相位直接驱动，
    // 其余状态回弹到 1）+ 落地回中补间。压扁时横向鼓包、头随身体下压——不再线性顿动。
    {
      const dt = (16.667 * nd) / 1000;
      for (const p of this.pieces.values()) {
        const chargingThis = this.phase === 'charging' && p.id === this.activeId;
        if (!chargingThis) {
          const acc = SPRING_K * (1 - p.deform.sy) - SPRING_C * p.deform.vy;
          p.deform.vy += acc * dt;
          p.deform.sy += p.deform.vy * dt;
          if (p.deform.sy < 0.42) { p.deform.sy = 0.42; p.deform.vy = Math.max(p.deform.vy, 0); }
          else if (p.deform.sy > 1.35) { p.deform.sy = 1.35; p.deform.vy = Math.min(p.deform.vy, 0); }
        }
        const sy = p.deform.sy;
        p.body.scale.set(1 + (1 - sy) * 0.45, sy, 1 + (1 - sy) * 0.45);
        p.head.position.y = (sy - 1) * 2.0;
        if (p.recenter) {
          p.recenter.t += dt;
          const rk = Math.min(1, p.recenter.t / p.recenter.dur);
          const re = 1 - (1 - rk) * (1 - rk); // easeOutQuad 回中
          p.group.position.x = p.recenter.fromX + (p.recenter.toX - p.recenter.fromX) * re;
          p.group.position.z = p.recenter.fromZ + (p.recenter.toZ - p.recenter.fromZ) * re;
          if (rk >= 1) p.recenter = null;
        }
      }
    }

    // 相机缓动（经典版：行动棋子当前 → 下一块中点，0.1/帧）
    if (this.camTarget.distanceTo(this.camNext) > 0.01) {
      this.camTarget.lerp(this.camNext, Math.min(1, 0.08 * nd));
      this.applyCamera();
    }
    const anchorPos = ap && !ap.dead ? ap.group.position : null;
    if (anchorPos) this.dirLight.target.position.copy(anchorPos);

    // v4.9.59 美化：高空柔云缓漂（围绕相机构图中心横向游荡）
    if (this.clouds) {
      const secs = t / 1000;
      this.clouds.children.forEach((c, i) => {
        const base = (c.userData.baseX as number) ?? 0;
        c.position.x = base + Math.sin(secs * 0.22 + i * 2.1) * 0.55;
      });
    }

    // v4.9.60 回合光环：压在行动棋子格面上，脉动提示「该 TA 跳了」
    if (this.ring) {
      const ringTarget = ap && !ap.dead ? this.seq.blocks[ap.blockIdx] : null;
      if (ringTarget) {
        this.ring.visible = true;
        this.ring.position.set(ringTarget.u / S, ringTarget.h / S + 0.03, ringTarget.v / S);
        const mat = this.ring.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.35 + Math.abs(Math.sin(t / 380)) * 0.35;
      } else {
        this.ring.visible = false;
      }
    }

    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.loop);
  };

  // ---------------- 落点结算 ----------------
  /** 下降段棋子脚下的支撑面高度（当前块或下一块；不在任何块上 → null） */
  private supportTop(g: THREE.Group): number | null {
    const ap = this.activePiece();
    if (!ap) return null;
    const cur = this.seq.blocks[ap.blockIdx];
    const next = this.seq.blocks[ap.blockIdx + 1];
    for (const b of [cur, next]) {
      if (!b) continue;
      if (Math.abs(g.position.x * S - b.u) <= b.w / 2 + JUMPER_HALF * S
        && Math.abs(g.position.z * S - b.v) <= b.w / 2 + JUMPER_HALF * S) {
        return b.h / S;
      }
    }
    return null;
  }

  /** 当前站立块顶面高度 */
  private standTop(ap: Piece): number {
    return (this.seq.blocks[ap.blockIdx]?.h ?? 0) / S;
  }

  /** v4.9.62 机主令「动画僵硬优化」：落地动画三件套——①身体压扁冲击（弹簧回弹）
   *  ②落点 → 块中心平滑回中（0.16s easeOut，替代旧版瞬移抽动）③身体不再硬重置。
   * 蓄力越满落得越重（压得越扁），回弹带一点过冲——像真软体。 */
  private landSquash(ap: Piece, blockIdx: number, ySnap?: number): void {
    const b = this.seq.blocks[Math.max(0, Math.min(blockIdx, this.seq.blocks.length - 1))];
    if (!b) return;
    if (typeof ySnap === 'number') ap.group.position.y = ySnap;
    ap.group.rotation.set(0, 0, 0);
    ap.recenter = {
      t: 0, dur: 0.16,
      fromX: ap.group.position.x, fromZ: ap.group.position.z,
      toX: b.u / S, toZ: b.v / S,
    };
    // 压扁强度随蓄力满度（起跳拉伸量映射）：满蓄力落得更重
    const squash = 0.34 + Math.min(0.18, Math.max(0, 1.35 - ap.deform.sy) * 0.4);
    ap.deform.sy = 1 - squash;
    ap.deform.vy = -1.2;
    this.cb.sfx('land'); // v4.9.62 落地闷响
  }

  private settle(ap: Piece): void {
    const g = ap.group;
    const cur = this.seq.blocks[ap.blockIdx];
    const next = this.seq.blocks[ap.blockIdx + 1];
    if (!next) {
      this.phase = 'idle';
      return;
    }
    const axis = this.jumpAxis;
    const pos = axis === 'u' ? g.position.x * S : g.position.z * S;
    const curPos = axis === 'u' ? cur.u : cur.v;
    const nextPos = axis === 'u' ? next.u : next.v;
    const dCur = Math.abs(pos - curPos);
    const dNext = Math.abs(pos - nextPos);
    const halfCur = cur.w / 2, halfNext = next.w / 2;
    // v4.9.60 误判失败根修：判定半径放宽（JUMPER_HALF 0.4）+ 踩中容差 EDGE_GRACE
    const shouldCur = halfCur + JUMPER_HALF * S;
    const shouldNext = halfNext + JUMPER_HALF * S;
    const hitNext = halfNext + EDGE_GRACE;
    const hitCur = halfCur + EDGE_GRACE;

    this.phase = 'idle';
    this.xSpeed = 0;
    this.ySpeed = 0;

    if (dNext < shouldNext) {
      if (dNext < hitNext) {
        // ---- 踩中下一块：结算得分（经典版 _checkInCube === 1） ----
        const accuracy = Math.max(0, 1 - dNext / (halfNext * 1.15));
        const r = scoreFor(accuracy, ap.combo, next.sp);
        ap.score += r.score;
        ap.combo = r.combo;
        ap.blockIdx++;
        // v4.9.61：只有服务端回合制（联机房）才需要锁——单人模式没有服务端广播，
        // 旧版无差别上锁 = 「跳一次后再长按 8 秒没反应」的直接元凶
        if (this.serverTurn) {
          this.turnLock = true;
          this.turnLockAt = performance.now();
          this.awaitBlock = ap.blockIdx;
        }
        // v4.9.62 落地：压扁回弹 + 平滑回中（不再瞬移重置）
        this.landSquash(ap, ap.blockIdx, next.h / S);
        this.trimMeshes();
        this.ensureMeshesFor(ap.blockIdx + 2);
        this.retargetCamera();
        if (r.perfect) this.cb.sfx('perfect');
        else if (next.sp) this.cb.sfx('special');
        this.cb.onScore(ap.score, {
          gained: r.score, perfect: r.perfect, combo: r.combo, bonus: r.bonus,
          specialName: next.sp ? SPECIAL_NAME[next.sp] : undefined,
        }, ap.blockIdx);
      } else {
        // ---- 踩到下一块边沿：向该侧跌倒 ----
        g.position.y = next.h / S;
        const forward = pos < nextPos ? -1 : 1; // 目标在前方（负方向），越过头/不够头
        this.beginFallEdge(ap, next, forward);
      }
    } else if (dCur < shouldCur) {
      if (dCur < hitCur) {
        // ---- 落回当前块：安全，位置保留可再跳（经典版 result === -1 分支） ----
        this.landSquash(ap, ap.blockIdx, cur.h / S);
      } else {
        // ---- 踩到当前块边沿 ----
        this.beginFallEdge(ap, cur, pos < curPos ? -1 : 1);
      }
    } else {
      this.beginFall(ap, 'none');
    }
  }

  /** 踩边跌倒（经典版 _fallingRotate 四向）：沿跳跃轴翻倒 */
  private beginFallEdge(ap: Piece, block: { u: number; v: number; w: number; h: number }, forward: number): void {
    this.phase = 'falling';
    this.fall.spinning = true;
    this.fallDrop = 0.1; // v4.9.62 跌落从慢到快（重力加速）
    ap.group.rotation.set(0, 0, 0); // v4.9.62 清掉飞行前倾角，从直立开始翻倒
    if (this.jumpAxis === 'u') {
      this.fall.rotAxis = 'z';
      this.fall.rotSign = forward < 0 ? 1 : -1; // -x 前方翻倒 → 绕 z 正转
    } else {
      this.fall.rotAxis = 'x';
      this.fall.rotSign = forward < 0 ? -1 : 1; // -z 前方翻倒 → 绕 x 反转
    }
    this.fall.yEnd = block.h / S - 8;
    ap.group.position.y = block.h / S;
  }

  /** 踩空直坠（经典版 location === 0） */
  private beginFall(ap: Piece, kind: 'none'): void {
    if (kind !== 'none') return;
    this.phase = 'falling';
    this.fall.spinning = false;
    this.fall.rotAxis = 'z';
    this.fall.rotSign = 0;
    this.fall.yEnd = -7;
    this.fallDrop = 0.1; // v4.9.62 跌落从慢到快（重力加速）
    ap.group.rotation.set(0, 0, 0); // v4.9.62 清掉飞行前倾角
    void ap;
  }

  // ---------------- 场景搭建 ----------------
  /** 建一枚棋子（多人同屏各一枚，各自配色 + 名字牌；colorIdx 按座位序 → 全端同色） */
  private createPiece(p: JjPlayerRender, colorIdx: number): Piece {
    const color = PIECE_COLORS[colorIdx % PIECE_COLORS.length];
    const mat = new THREE.MeshLambertMaterial({ color });
    const bodyGeo = new THREE.CylinderGeometry(0.33, 0.5, 2, 40);
    bodyGeo.translate(0, 1, 0);
    const body = new THREE.Mesh(bodyGeo, mat);
    body.castShadow = true;
    const headGeo = new THREE.SphereGeometry(0.5, 32, 32);
    headGeo.translate(0, 2.4, 0);
    const head = new THREE.Mesh(headGeo, mat);
    head.castShadow = true;
    const group = new THREE.Group();
    group.add(body);
    group.add(head);
    this.scene.add(group);

    const { sprite, tex } = this.makeLabel(p.name || '', color);
    group.add(sprite);

    const piece: Piece = {
      id: p.id, name: p.name || '', blockIdx: Math.max(0, p.blockIdx), dead: p.dead, score: p.score ?? 0, combo: 0,
      color, group, body, head, label: sprite, labelTex: tex, anim: null,
      deform: { sy: 1, vy: 0 }, recenter: null, // v4.9.62 形体弹簧 + 落地回中
    };
    this.pieces.set(p.id, piece);
    this.placePieceOn(piece, piece.blockIdx);
    return piece;
  }

  /** 名字牌（canvas 贴图精灵：白胶囊底 + 彩点 + 名字）；v4.9.61 机主令「单人玩不用显示
   *  『我』标签」：名字为空 → 不画胶囊（精灵隐藏，多人模式名字恒非空不受影响） */
  private makeLabel(name: string, color: number): { sprite: THREE.Sprite; tex: THREE.CanvasTexture } {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 72;
    const ctx = c.getContext('2d');
    if (ctx && name) {
      const short = name.length > 7 ? `${name.slice(0, 6)}…` : name;
      ctx.font = '600 30px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
      const w = Math.min(236, ctx.measureText(short).width + 52);
      const x = (256 - w) / 2;
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      const r = 18;
      ctx.beginPath();
      ctx.moveTo(x + r, 8);
      ctx.arcTo(x + w, 8, x + w, 64, r);
      ctx.arcTo(x + w, 64, x, 64, r);
      ctx.arcTo(x, 64, x, 8, r);
      ctx.arcTo(x, 8, x + w, 8, r);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
      ctx.beginPath();
      ctx.arc(x + 24, 36, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1d3552';
      ctx.textBaseline = 'middle';
      ctx.fillText(short, x + 40, 37);
    }
    const tex = new THREE.CanvasTexture(c);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sprite.visible = !!name;
    sprite.scale.set(2.2, 0.62, 1);
    sprite.position.set(0, 3.6, 0);
    return { sprite, tex };
  }

  private redrawLabel(piece: Piece): void {
    const { sprite, tex } = this.makeLabel(piece.name, piece.color);
    piece.group.remove(piece.label);
    (piece.label.material as THREE.SpriteMaterial).dispose();
    piece.labelTex.dispose();
    piece.group.add(sprite);
    piece.label = sprite;
    piece.labelTex = tex;
  }

  private placePieceOn(piece: Piece, idx: number): void {
    const b = this.seq.blocks[Math.max(0, Math.min(idx, this.seq.blocks.length - 1))];
    piece.group.position.set(b.u / S, b.h / S, b.v / S);
    piece.group.rotation.set(0, 0, 0);
    piece.body.scale.y = 1;
    piece.head.position.y = 0;
    this.ensureMeshesFor(idx);
  }

  private retargetCamera(): void {
    const ap = this.activePiece();
    const base = ap && !ap.dead ? ap.blockIdx : 0;
    const a = this.seq.blocks[Math.max(0, base)];
    const b = this.seq.blocks[Math.min(base + 1, this.seq.blocks.length - 1)];
    this.camNext.set((a.u + b.u) / 2 / S, 0, (a.v + b.v) / 2 / S);
  }

  private applyCamera(): void {
    const b = this.camBias; // v4.9.59 构图微沉：天空留白在上、棋局居中偏下
    this.camera.position.set(this.camTarget.x + 60, this.camTarget.y + 60 + b, this.camTarget.z + 60);
    this.camera.lookAt(this.camTarget.x, this.camTarget.y + b, this.camTarget.z);
    this.dirLight.position.set(this.camTarget.x + 50, 85, this.camTarget.z + 35);
    if (this.clouds) this.clouds.position.set(this.camTarget.x, 0, this.camTarget.z);
  }

  /** v4.9.60 当前回合光环（行动棋子脚下白环脉动） */
  private createRing(): void {
    const geo = new THREE.RingGeometry(0.62, 0.88, 40);
    const mat = new THREE.MeshBasicMaterial({ color: 0x2f6bdf, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.visible = false;
    this.ring = mesh;
    this.scene.add(mesh);
  }

  // ---------------- v4.9.59 美化：高空柔云 ----------------
  /** 程序化白云贴图（模糊圆簇，透明边） */
  private makeCloudTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      const blobs: Array<[number, number, number]> = [
        [72, 72, 30], [108, 58, 38], [150, 74, 28], [96, 84, 22], [132, 86, 26],
      ];
      for (const [x, y, r] of blobs) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, 'rgba(255,255,255,0.95)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return new THREE.CanvasTexture(c);
  }

  /** 三朵柔云挂在相机构图中心上方，随缓漂动画轻微游荡（loop 里） */
  private createClouds(): void {
    this.cloudTex = this.makeCloudTexture();
    const group = new THREE.Group();
    // [localX, 世界高 y, localZ, 宽, 高]
    const defs: Array<[number, number, number, number, number]> = [
      [-6.5, 7.5, 2.5, 5.5, 2.2],
      [5.5, 10.5, -3.5, 7.5, 2.9],
      [1.0, 13.5, 4.0, 4.8, 1.9],
    ];
    defs.forEach(([x, y, z, sw, sh], i) => {
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.cloudTex!, transparent: true, opacity: 0.5 + i * 0.08, depthWrite: false,
      }));
      spr.scale.set(sw, sh, 1);
      spr.position.set(x, y, z);
      spr.userData.baseX = x;
      group.add(spr);
    });
    this.clouds = group;
    this.scene.add(group);
  }

  /** v4.9.60：保证所有在场棋子格子 ± 窗口 + 行动位前进方向的方块都在场景里 */
  private ensureAroundAll(): void {
    const ap = this.activePiece();
    const anchor = ap && !ap.dead ? ap.blockIdx : 0;
    for (let i = anchor - 1; i <= anchor + 2; i++) this.ensureMesh(i);
    for (const p of this.pieces.values()) {
      if (p.dead) continue;
      this.ensureMesh(p.blockIdx - 1);
      this.ensureMesh(p.blockIdx);
      this.ensureMesh(p.blockIdx + 1);
    }
  }

  /** 生成/回收块窗口（保留锚点往后 2 块、往前 1 块 + 所有在场棋子的立足块 ±1） */
  private trimMeshes(): void {
    const ap = this.activePiece();
    const anchor = ap && !ap.dead ? ap.blockIdx : 0;
    const keep = new Set<number>();
    for (let i = anchor - 1; i <= anchor + 2; i++) keep.add(i);
    for (const p of this.pieces.values()) {
      if (p.dead) continue;
      for (let i = p.blockIdx - 1; i <= p.blockIdx + 1; i++) keep.add(i);
    }
    for (const [idx, mesh] of [...this.meshByIndex]) {
      if (!keep.has(idx)) {
        this.scene.remove(mesh);
        mesh.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
          const mat = m.material as THREE.Material | THREE.Material[] | undefined;
          if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
          else if (mat) mat.dispose();
        });
        this.meshByIndex.delete(idx);
      }
    }
  }

  private ensureMeshesFor(idx: number): void {
    for (let i = idx - 1; i <= idx + 2; i++) this.ensureMesh(i);
  }

  private ensureMesh(idx: number): void {
    if (this.meshByIndex.has(idx)) return;
    const b = this.seq.blocks[idx];
    if (!b) return;
    const group = new THREE.Group();
    const w = b.w / S, h = b.h / S;
    const sp = b.sp;
    if (sp === 'manhole') {
      // 井盖：深灰圆柱
      const geo = new THREE.CylinderGeometry(w / 2, w / 2, h, 36);
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x5a6472 }));
      mesh.position.y = h / 2;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    } else if (sp === 'cube') {
      // 魔方：六面糖果色（经典版多贴图材质数组玩法）
      const face = (c: number): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ color: c });
      const mats = [face(0x6f96e8), face(0x88a8dd), face(0xa9c3e8), face(0x5f7fb8), face(0x7f9ed2), face(0xe8eef5)];
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), mats);
      mesh.position.y = h / 2;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    } else if (sp === 'music') {
      // 音乐盒：奶油蓝白盒 + 小蓝顶
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, w),
        new THREE.MeshLambertMaterial({ color: 0xdde8f2 }),
      );
      body.position.y = h / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.4, h * 0.22, w * 0.4),
        new THREE.MeshLambertMaterial({ color: 0x5b87c9 }),
      );
      cap.position.y = h + h * 0.11;
      cap.castShadow = true;
      group.add(body);
      group.add(cap);
    } else if (sp === 'store') {
      // 便利店：白身 + 蓝遮阳篷（蓝灰白口径）
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, w),
        new THREE.MeshLambertMaterial({ color: 0xeff2f6 }),
      );
      body.position.y = h / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      const awning = new THREE.Mesh(
        new THREE.BoxGeometry(w * 1.12, h * 0.16, w * 0.42),
        new THREE.MeshLambertMaterial({ color: 0x3f6db5 }),
      );
      awning.position.set(0, h * 0.88, w * 0.34);
      awning.castShadow = true;
      group.add(body);
      group.add(awning);
    } else {
      // 普通块（v4.9.60 蓝灰白：雾蓝/雾灰/云白三段面色）
      const base = new THREE.Color(PASTEL[b.ci % PASTEL.length]);
      const topC = base.clone().offsetHSL(0, 0.01, 0.09);
      const sideC = base.clone().offsetHSL(0, 0, -0.045);
      const botC = base.clone().offsetHSL(0, 0, -0.14);
      const sideMat = new THREE.MeshLambertMaterial({ color: sideC });
      const topMat = new THREE.MeshLambertMaterial({ color: topC });
      const botMat = new THREE.MeshLambertMaterial({ color: botC });
      // BoxGeometry 面序：[+x, -x, +y(顶), -y(底), +z, -z]
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, w),
        [sideMat, sideMat, topMat, botMat, sideMat, sideMat],
      );
      mesh.position.y = h / 2;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    group.position.set(b.u / S, 0, b.v / S);
    this.meshByIndex.set(idx, group);
    this.scene.add(group);
  }

  private resize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.fr = this.calcFr(w);
    this.camBias = this.calcBias(h);
    this.camera.left = -w / this.fr;
    this.camera.right = w / this.fr;
    this.camera.top = h / this.fr;
    this.camera.bottom = -h / this.fr;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.applyCamera();
  }
}
