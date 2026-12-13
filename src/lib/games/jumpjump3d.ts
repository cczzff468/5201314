/**
 * 跳一跳 3D 渲染 + 跳跃物理引擎（v4.9.58 删除重建；v4.9.59 竖屏化 + 美化）。
 *
 * v4.9.59 机主令「跳一跳再美化一下，不用自动横向了，要竖向就好了」：
 * - 竖屏化：视锥缩放自适应（calcFr）——窄竖屏自动拉远到横向恒可视 ~9.5 世界单位
 *   （当前块→下一块满跨 ≈8.5 + 余量），块面约占屏宽 28%（微信原版竖屏观感）；
 *   宽横屏（桌面）维持经典 80。构图微沉 camBias：竖屏天空留白在上、棋局居中偏下。
 * - 美化：透明画布叠容器渐变天空；清淡糖果色方块（顶面提亮/侧影压暗三段面色）；
 *   高空柔云三朵随相机漂；投影 2048 柔边。
 *
 * 移植自 GitHub 经典开源实现 xmoyKing/jump ——《低配版"跳一跳"，基于 Three.js》
 * （原作者 Jesse Luo / xmoyKing；即被广泛传抄的网页经典版跳一跳）核心玩法机：
 * - 正交等距视角（相机 (60,60,60) 斜俯视），方块浮于浅色天地；
 * - 棋子小人：锥台身 + 圆头（微信原版同款造型），长按蓄力压缩、松手抛物线起跳；
 * - 轴向落点判定：踩中下一块中心 → 得分；踩边/踩空 → 四向跌倒动画；
 * - 相机缓动跟随「当前块与下一块的中点」，灯光投影跟随。
 *
 * 本项目适配：方块序列来自 `jumpjump.ts`（种子化，联机同序列竞速），
 * 计分口径沿用 scoreFor（微信原版：+1 / 完美连击 +2/4/6/8… / 特殊方块加分），
 * 特殊方块（音乐盒/便利店/魔方/井盖）以 3D 造型重绘（六面色魔方、圆柱井盖等）。
 * 帧率无关化：经典版按 60fps 帧步进，这里统一乘 dt 归一系数 nd。
 */
import * as THREE from 'three';
import { scoreFor, SPECIAL_NAME, type JjSequence } from './jumpjump';

/** u/v 引擎单位 → three 世界单位（方块 108u ≈ 2.7，对齐经典版 cubeWidth=3 一档） */
const S = 40;
/** 视锥缩放上限（经典版横屏同参 80）；窄屏按 calcFr 自适应拉远 */
const FR_MAX = 80;
/** 棋子底半径（世界单位）：踩边判定用 */
const JUMPER_HALF = 0.25;

/** 一次得分事件明细（HUD 弹字用） */
export interface Jump3dScoreInfo {
  gained: number;
  perfect: boolean;
  combo: number;
  bonus: number;
  specialName?: string;
}

export interface Jump3dCallbacks {
  onScore: (score: number, info: Jump3dScoreInfo) => void;
  onDeath: (finalScore: number) => void;
  sfx: (name: 'jump' | 'perfect' | 'special' | 'dead') => void;
}

type Phase = 'idle' | 'charging' | 'flying' | 'falling' | 'dead';

/** 柔和糖果色板（v4.9.59 美化：粉笔灰 → 清淡奶油/蜜桃/薄荷…，顶面统一再提亮） */
const PASTEL = [0xf4e0bd, 0xefd7e8, 0xd7ecdc, 0xe2e1f4, 0xf6dcd2, 0xd9e8f0];

export class JumpJump3D {
  private container: HTMLElement;
  private seq: JjSequence;
  private cb: Jump3dCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.OrthographicCamera;
  private dirLight: THREE.DirectionalLight;

  private meshByIndex = new Map<number, THREE.Group>();
  private blockIdx = 0;
  private score = 0;
  private combo = 0;
  private phase: Phase = 'idle';

  /** v4.9.59 竖屏自适应视锥缩放（窄屏拉远，宽屏经典 80）与构图微沉量 */
  private fr = FR_MAX;
  private camBias = 0;
  /** v4.9.59 美化：高空柔云（跟随相机构图，随时间缓漂） */
  private clouds: THREE.Group | null = null;
  private cloudTex: THREE.CanvasTexture | null = null;

  private jumper = new THREE.Group();
  private jumperBody!: THREE.Mesh;
  private jumperHead!: THREE.Mesh;

  /** 蓄力/飞行速度（经典版每帧常量，乘 nd 帧率归一） */
  private xSpeed = 0;
  private ySpeed = 0;
  /** 当前跳沿哪条轴（'u' → three.x，'v' → three.z） */
  private jumpAxis: 'u' | 'v' = 'u';
  /** 跌倒动画参数 */
  private fall = { rotAxis: 'x' as 'x' | 'z', rotSign: 1, rotCap: Math.PI / 2, yEnd: -7, spinning: true };
  private camTarget = new THREE.Vector3();
  private camNext = new THREE.Vector3();

  private raf = 0;
  private lastT = 0;
  private ro: ResizeObserver;
  private disposed = false;

  constructor(container: HTMLElement, seq: JjSequence, cb: Jump3dCallbacks) {
    this.container = container;
    this.seq = seq;
    this.cb = cb;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0); // 透明画布：天空渐变由容器 CSS 提供（v4.9.59）
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // r186 已移除 PCFSoft（控制台警告）
    this.renderer.shadowMap.radius = 3; // PCF 柔边（v4.9.59）
    this.renderer.domElement.style.position = 'absolute';
    this.renderer.domElement.style.inset = '0';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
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

    // 初始块窗口：0..2（当前/下一/再下一）
    for (let i = 0; i <= 2 && i < seq.blocks.length; i++) this.ensureMesh(i);

    this.createJumper();
    this.createClouds();
    this.placeJumperOn(0);

    const b0 = seq.blocks[0];
    const b1 = seq.blocks[Math.min(1, seq.blocks.length - 1)];
    this.camTarget.set((b0.u + b1.u) / 2 / S, 0, (b0.v + b1.v) / 2 / S);
    this.camNext.copy(this.camTarget);
    this.applyCamera();

    // 输入：画布长按/松手（竖屏直接命中，无需 transform 映射）+ 桌面空格键
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('contextmenu', this.onCtx);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);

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
    el.removeEventListener('pointercancel', this.onUp);
    el.removeEventListener('contextmenu', this.onCtx);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else if (mat) mat.dispose();
    });
    this.renderer.dispose();
    this.cloudTex?.dispose();
    el.remove();
  }

  // ---------------- 视锥自适应（v4.9.59 竖屏化） ----------------
  /** 横向恒可视 ~9.5 世界单位（当前→下一块满跨 ≈8.5 + 余量）：窄竖屏（w≈390 → fr≈41）
   *  块面约占屏宽 28%（微信原版竖屏观感）；宽横屏（桌面）维持经典 80。 */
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
  private onDown = (): void => this.startCharge();
  private onUp = (): void => this.release();

  private startCharge(): void {
    if (this.phase !== 'idle') return;
    this.phase = 'charging';
  }

  private release(): void {
    if (this.phase !== 'charging') return;
    this.phase = 'flying';
    this.cb.sfx('jump');
    const cur = this.seq.blocks[this.blockIdx];
    const next = this.seq.blocks[this.blockIdx + 1];
    if (next) this.jumpAxis = Math.abs(next.u - cur.u) > Math.abs(next.v - cur.v) ? 'u' : 'v';
  }

  // ---------------- 主循环 ----------------
  private loop = (t: number): void => {
    if (this.disposed) return;
    const nd = Math.min(3, Math.max(0.2, (t - this.lastT) / 16.667));
    this.lastT = t;
    const body = this.jumperBody;

    if (this.phase === 'charging') {
      // 经典版蓄力：身压缩（0.5 封顶）+ 头下移 + 双速累计（压缩率略提至 0.012/帧便观感更明显，动力学不变）
      if (body.scale.y > 0.5) {
        body.scale.y = Math.max(0.5, body.scale.y - 0.012 * nd);
        this.jumperHead.position.y -= 0.024 * nd;
        this.xSpeed += 0.004 * nd;
        this.ySpeed += 0.008 * nd;
      }
    } else if (this.phase === 'flying') {
      // 抛物线：沿轴向位移 + y 先升后降，身恢复
      if (this.jumpAxis === 'u') this.jumper.position.x -= this.xSpeed * nd;
      else this.jumper.position.z -= this.xSpeed * nd;
      this.jumper.position.y += this.ySpeed * nd;
      this.ySpeed -= 0.01 * nd;
      if (body.scale.y < 1) {
        body.scale.y = Math.min(1, body.scale.y + 0.02 * nd);
        this.jumperHead.position.y += 0.02 * nd;
      }
      // 下降段触到支撑面 → 结算
      if (this.ySpeed <= 0) {
        const supportTop = this.supportTop();
        if (supportTop !== null && this.jumper.position.y <= supportTop) this.settle();
        else if (supportTop === null && this.jumper.position.y < this.standTop() - 4.5) this.beginFall('none');
      }
    } else if (this.phase === 'falling') {
      // 跌倒：旋转到 ±90° 后直落到画外
      if (this.fall.spinning) {
        this.jumper.rotation[this.fall.rotAxis] += this.fall.rotSign * 0.09 * nd;
        if (Math.abs(this.jumper.rotation[this.fall.rotAxis]) >= this.fall.rotCap) this.fall.spinning = false;
      }
      this.jumper.position.y -= 0.18 * nd;
      if (this.jumper.position.y <= this.fall.yEnd) {
        this.phase = 'dead';
        this.cb.sfx('dead');
        this.cb.onDeath(this.score);
      }
    }

    // 相机缓动（经典版：当前 → 下一块中点，0.1/帧）
    if (this.camTarget.distanceTo(this.camNext) > 0.01) {
      this.camTarget.lerp(this.camNext, Math.min(1, 0.08 * nd));
      this.applyCamera();
    }
    this.dirLight.target.position.copy(this.jumper.position);

    // v4.9.59 美化：高空柔云缓漂（围绕相机构图中心横向游荡）
    if (this.clouds) {
      const secs = t / 1000;
      this.clouds.children.forEach((c, i) => {
        const base = (c.userData.baseX as number) ?? 0;
        c.position.x = base + Math.sin(secs * 0.22 + i * 2.1) * 0.55;
      });
    }

    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.loop);
  };

  // ---------------- 落点结算 ----------------
  /** 下降段脚下的支撑面高度（当前块或下一块；不在任何块上 → null） */
  private supportTop(): number | null {
    const cur = this.seq.blocks[this.blockIdx];
    const next = this.seq.blocks[this.blockIdx + 1];
    for (const b of [cur, next]) {
      if (!b) continue;
      if (Math.abs(this.jumper.position.x * S - b.u) <= b.w / 2 + JUMPER_HALF * S
        && Math.abs(this.jumper.position.z * S - b.v) <= b.w / 2 + JUMPER_HALF * S) {
        return b.h / S;
      }
    }
    return null;
  }

  /** 当前站立块顶面高度 */
  private standTop(): number {
    return this.seq.blocks[this.blockIdx].h / S;
  }

  private settle(): void {
    const cur = this.seq.blocks[this.blockIdx];
    const next = this.seq.blocks[this.blockIdx + 1];
    if (!next) {
      this.phase = 'idle';
      return;
    }
    const axis = this.jumpAxis;
    const pos = axis === 'u' ? this.jumper.position.x * S : this.jumper.position.z * S;
    const curPos = axis === 'u' ? cur.u : cur.v;
    const nextPos = axis === 'u' ? next.u : next.v;
    const dCur = Math.abs(pos - curPos);
    const dNext = Math.abs(pos - nextPos);
    const halfCur = cur.w / 2, halfNext = next.w / 2;
    const shouldCur = halfCur + JUMPER_HALF * S;
    const shouldNext = halfNext + JUMPER_HALF * S;

    this.phase = 'idle';
    this.xSpeed = 0;
    this.ySpeed = 0;
    this.jumper.rotation.set(0, 0, 0);
    this.jumperBody.scale.y = 1;
    this.jumperHead.position.y = 0;

    if (dNext < shouldNext) {
      if (dNext < halfNext) {
        // ---- 踩中下一块：结算得分（经典版 _checkInCube === 1） ----
        const accuracy = Math.max(0, 1 - dNext / (halfNext * 1.15));
        const r = scoreFor(accuracy, this.combo, next.sp);
        this.score += r.score;
        this.combo = r.combo;
        this.blockIdx++;
        this.placeJumperOn(this.blockIdx);
        this.trimMeshes();
        for (let i = this.blockIdx + 1; i <= this.blockIdx + 2; i++) this.ensureMesh(i);
        this.retargetCamera();
        if (r.perfect) this.cb.sfx('perfect');
        else if (next.sp) this.cb.sfx('special');
        this.cb.onScore(this.score, {
          gained: r.score, perfect: r.perfect, combo: r.combo, bonus: r.bonus,
          specialName: next.sp ? SPECIAL_NAME[next.sp] : undefined,
        });
      } else {
        // ---- 踩到下一块边沿：向该侧跌倒 ----
        this.jumper.position.y = next.h / S;
        const forward = pos < nextPos ? -1 : 1; // 目标在前方（负方向），越过头/不够头
        this.beginFallEdge(next, forward);
      }
    } else if (dCur < shouldCur) {
      if (dCur < halfCur) {
        // ---- 落回当前块：安全，位置保留可再跳（经典版 result === -1 分支） ----
        this.jumper.position.y = cur.h / S;
        this.jumperHead.position.y = 0;
        this.jumperBody.scale.y = 1;
      } else {
        // ---- 踩到当前块边沿 ----
        this.beginFallEdge(cur, pos < curPos ? -1 : 1);
      }
    } else {
      this.beginFall('none');
    }
  }

  /** 踩边跌倒（经典版 _fallingRotate 四向）：沿跳跃轴翻倒 */
  private beginFallEdge(block: { u: number; v: number; w: number; h: number }, forward: number): void {
    this.phase = 'falling';
    this.fall.spinning = true;
    if (this.jumpAxis === 'u') {
      this.fall.rotAxis = 'z';
      this.fall.rotSign = forward < 0 ? 1 : -1; // -x 前方翻倒 → 绕 z 正转
    } else {
      this.fall.rotAxis = 'x';
      this.fall.rotSign = forward < 0 ? -1 : 1; // -z 前方翻倒 → 绕 x 反转
    }
    this.fall.yEnd = block.h / S - 8;
    this.jumper.position.y = block.h / S;
  }

  /** 踩空直坠（经典版 location === 0） */
  private beginFall(kind: 'none'): void {
    if (kind !== 'none') return;
    this.phase = 'falling';
    this.fall.spinning = false;
    this.fall.rotAxis = 'z';
    this.fall.rotSign = 0;
    this.fall.yEnd = -7;
  }

  // ---------------- 场景搭建 ----------------
  private createJumper(): void {
    const mat = new THREE.MeshLambertMaterial({ color: 0x2e2e35 });
    const bodyGeo = new THREE.CylinderGeometry(0.33, 0.5, 2, 40);
    bodyGeo.translate(0, 1, 0);
    this.jumperBody = new THREE.Mesh(bodyGeo, mat);
    this.jumperBody.castShadow = true;
    const headGeo = new THREE.SphereGeometry(0.5, 32, 32);
    headGeo.translate(0, 2.4, 0);
    this.jumperHead = new THREE.Mesh(headGeo, mat);
    this.jumperHead.castShadow = true;
    this.jumper.add(this.jumperBody);
    this.jumper.add(this.jumperHead);
    this.scene.add(this.jumper);
  }

  private placeJumperOn(idx: number): void {
    const b = this.seq.blocks[idx];
    this.jumper.position.set(b.u / S, b.h / S, b.v / S);
    this.jumper.rotation.set(0, 0, 0);
  }

  private retargetCamera(): void {
    const a = this.seq.blocks[this.blockIdx];
    const b = this.seq.blocks[Math.min(this.blockIdx + 1, this.seq.blocks.length - 1)];
    this.camNext.set((a.u + b.u) / 2 / S, 0, (a.v + b.v) / 2 / S);
  }

  private applyCamera(): void {
    const b = this.camBias; // v4.9.59 构图微沉：天空留白在上、棋局居中偏下（微信原版观感）
    this.camera.position.set(this.camTarget.x + 60, this.camTarget.y + 60 + b, this.camTarget.z + 60);
    this.camera.lookAt(this.camTarget.x, this.camTarget.y + b, this.camTarget.z);
    this.dirLight.position.set(this.camTarget.x + 50, 85, this.camTarget.z + 35);
    if (this.clouds) this.clouds.position.set(this.camTarget.x, 0, this.camTarget.z);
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

  /** 生成/回收块窗口（保留当前块往后 2 块、往前 1 块） */
  private trimMeshes(): void {
    for (const [idx, mesh] of [...this.meshByIndex]) {
      if (idx < this.blockIdx - 1 || idx > this.blockIdx + 2) {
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
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x49525c }));
      mesh.position.y = h / 2;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    } else if (sp === 'cube') {
      // 魔方：六面糖果色（经典版多贴图材质数组玩法）
      const face = (c: number): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ color: c });
      const mats = [face(0xe35d5d), face(0xf2a04c), face(0xf5d25e), face(0x67b25c), face(0x6f96e8), face(0xf7f7f9)];
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), mats);
      mesh.position.y = h / 2;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    } else if (sp === 'music') {
      // 音乐盒：奶油金盒 + 小金顶
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, w),
        new THREE.MeshLambertMaterial({ color: 0xf0d9a8 }),
      );
      body.position.y = h / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.4, h * 0.22, w * 0.4),
        new THREE.MeshLambertMaterial({ color: 0xd8a84e }),
      );
      cap.position.y = h + h * 0.11;
      cap.castShadow = true;
      group.add(body);
      group.add(cap);
    } else if (sp === 'store') {
      // 便利店：白身 + 红遮阳篷
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, w),
        new THREE.MeshLambertMaterial({ color: 0xf1ece4 }),
      );
      body.position.y = h / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      const awning = new THREE.Mesh(
        new THREE.BoxGeometry(w * 1.12, h * 0.16, w * 0.42),
        new THREE.MeshLambertMaterial({ color: 0xd96a5f }),
      );
      awning.position.set(0, h * 0.88, w * 0.34);
      awning.castShadow = true;
      group.add(body);
      group.add(awning);
    } else {
      // 普通块（v4.9.59 美化：清淡糖果色 + 顶面提亮/侧影压暗三段面色）
      const base = new THREE.Color(PASTEL[b.ci % PASTEL.length]);
      const topC = base.clone().offsetHSL(0, 0.015, 0.10);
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
