/**
 * v4.9.63 机主令「真实采样音效+BGM：现在是 WebAudio 合成音，可换发牌沙沙、真爆炸、
 * 胜利号角，加轻快背景音乐（带开关）」：共享游戏音频引擎。
 *
 * 纯 WebAudio 实现（无外链音频资源，离线可用）：
 * - 噪声层：白/粉噪 buffer 一次生成复用 → 滤波+包络塑形，模拟「采样感」实体音——
 *   发牌沙沙（带通噪声串）、爆炸（低通轰鸣+下潜低频+轰鸣尾）、落地闷响（低频噪+正弦叩）
 * - 号角层：谐波叠加（锯齿+泛音列）+ 颤音 + 开口亮化 → 铜管胜利号角
 * - BGM：轻快循环小曲（和弦分解 + 旋律 + 软鼓点），lookahead 调度器 25ms 精度，
 *   音量 0.055 级别（不压游戏音效）；每游戏独立开关（localStorage 'ddz-bgm'/'jj-bgm'，
 *   默认开），开关即时生效广播事件。
 */

// ---------------- AudioContext 单例 ----------------
let ac: AudioContext | null = null;
export function gameAudioCtx(): AudioContext | null {
  try {
    if (!ac) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ac = new Ctor();
    }
    if (ac.state === 'suspended') void ac.resume();
    return ac;
  } catch {
    return null;
  }
}

// ---------------- 噪声 buffer 缓存 ----------------
let noiseBuf: AudioBuffer | null = null;
function getNoise(ctx: AudioContext): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const len = Math.floor(ctx.sampleRate * 1.2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  // 粉噪近似（相邻平滑）：更接近纸牌摩擦/空气声的频谱
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + w * 0.14) * 0.985;
    d[i] = w * 0.6 + last * 2.4;
  }
  noiseBuf = buf;
  return buf;
}

/** 噪声一发（带通滤波 + 指数包络） */
function noiseBurst(ctx: AudioContext, t0: number, o: {
  dur: number; gain: number; type?: BiquadFilterType; freq?: number; q?: number;
  sweepTo?: number; attack?: number;
}): void {
  const src = ctx.createBufferSource();
  src.buffer = getNoise(ctx);
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = o.type ?? 'bandpass';
  f.frequency.setValueAtTime(o.freq ?? 1200, t0);
  if (o.sweepTo) f.frequency.exponentialRampToValueAtTime(o.sweepTo, t0 + o.dur);
  f.Q.value = o.q ?? 0.9;
  const g = ctx.createGain();
  const atk = o.attack ?? 0.006;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(o.gain, t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  src.connect(f); f.connect(g); g.connect(ctx.destination);
  src.start(t0); src.stop(t0 + o.dur + 0.08);
}

/** 单音（可选滑音 + 包络） */
function tone(ctx: AudioContext, t0: number, o: {
  freq: number; dur: number; gain?: number; type?: OscillatorType;
  slideTo?: number; attack?: number; vibrato?: number;
}): void {
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, t0);
  if (o.slideTo) osc.frequency.exponentialRampToValueAtTime(o.slideTo, t0 + o.dur);
  const g = ctx.createGain();
  const atk = o.attack ?? 0.012;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(o.gain ?? 0.05, t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  osc.connect(g); g.connect(ctx.destination);
  if (o.vibrato) {
    const lfo = ctx.createOscillator();
    const lg = ctx.createGain();
    lfo.frequency.value = 5.5;
    lg.gain.value = o.vibrato;
    lfo.connect(lg); lg.connect(osc.frequency);
    lfo.start(t0); lfo.stop(t0 + o.dur + 0.05);
  }
  osc.start(t0); osc.stop(t0 + o.dur + 0.05);
}

// ---------------- 真实感游戏音效 ----------------
export interface GameSoundOpts { enabled(): boolean }

/** 发牌沙沙（三连牌擦声——起局/发牌用） */
export function sndDeal(enabled: () => boolean): void {
  if (!enabled()) return;
  const ctx = gameAudioCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  for (let i = 0; i < 3; i++) {
    noiseBurst(ctx, t0 + i * 0.085, { dur: 0.11, gain: 0.16, freq: 2600 + i * 500, q: 0.7, sweepTo: 1300 + i * 260, attack: 0.012 });
  }
  tone(ctx, t0 + 0.02, { freq: 900, slideTo: 500, dur: 0.1, gain: 0.02, type: 'triangle' });
}

/** 出牌轻擦（出牌/选牌） */
export function sndCardFlick(enabled: () => boolean): void {
  if (!enabled()) return;
  const ctx = gameAudioCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  noiseBurst(ctx, t0, { dur: 0.08, gain: 0.13, freq: 3000, q: 0.6, sweepTo: 1100 });
  tone(ctx, t0 + 0.015, { freq: 720, slideTo: 420, dur: 0.09, gain: 0.035, type: 'triangle' });
}

/** 真爆炸（炸弹/王炸）：低频轰鸣 + 下潜 + 噪声冲击 + 轰鸣尾 */
export function sndExplosion(enabled: () => boolean): void {
  if (!enabled()) return;
  const ctx = gameAudioCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  // 冲击波：全频噪声瞬间爆开再收
  noiseBurst(ctx, t0, { dur: 0.5, gain: 0.34, type: 'lowpass', freq: 3200, sweepTo: 260, q: 0.4, attack: 0.003 });
  // 低频下潜（sub drop 80→24Hz）
  tone(ctx, t0, { freq: 82, slideTo: 26, dur: 0.55, gain: 0.22, type: 'sine', attack: 0.004 });
  // 中低频轰鸣体
  tone(ctx, t0 + 0.02, { freq: 140, slideTo: 52, dur: 0.42, gain: 0.1, type: 'triangle' });
  // 碎屑尾响
  noiseBurst(ctx, t0 + 0.14, { dur: 0.42, gain: 0.1, freq: 900, q: 0.5, sweepTo: 300 });
}

/** 胜利号角（铜管合成：谐波列 + 颤音 + 亮化）；单声 or 三连号角 */
export function sndHorn(enabled: () => boolean, fanfare = false): void {
  if (!enabled()) return;
  const ctx = gameAudioCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  const horn = (t: number, base: number, dur: number, gain = 0.075): void => {
    // 铜管 ≈ 锯齿 + 强二次/三次谐波 + 轻颤
    tone(ctx, t, { freq: base, dur, gain, type: 'sawtooth', vibrato: 3, attack: 0.05 });
    tone(ctx, t, { freq: base * 2, dur, gain: gain * 0.42, type: 'sawtooth', attack: 0.06 });
    tone(ctx, t, { freq: base * 3, dur, gain: gain * 0.18, type: 'triangle', attack: 0.07 });
    tone(ctx, t, { freq: base / 2, dur, gain: gain * 0.3, type: 'sine', attack: 0.05 });
  };
  if (fanfare) {
    // 胜利三连号角：5-so-do 上扬 + 长音解决
    horn(t0, 392, 0.26);
    horn(t0 + 0.3, 523.25, 0.26);
    horn(t0 + 0.6, 659.25, 0.24);
    horn(t0 + 0.88, 784, 0.85, 0.085);
    // 收尾小军鼓点
    noiseBurst(ctx, t0 + 0.88, { dur: 0.16, gain: 0.06, type: 'highpass', freq: 2200 });
  } else {
    horn(t0, 523.25, 0.5);
    horn(t0 + 0.4, 659.25, 0.6);
  }
}

/** 惜败（下行小调三音 + 闷鼓收） */
export function sndDefeat(enabled: () => boolean): void {
  if (!enabled()) return;
  const ctx = gameAudioCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  tone(ctx, t0, { freq: 392, dur: 0.22, gain: 0.05, type: 'triangle' });
  tone(ctx, t0 + 0.22, { freq: 330, dur: 0.22, gain: 0.05, type: 'triangle' });
  tone(ctx, t0 + 0.44, { freq: 262, dur: 0.5, gain: 0.05, type: 'triangle' });
  tone(ctx, t0 + 0.44, { freq: 131, dur: 0.5, gain: 0.045, type: 'sine' });
}

/** 落地闷响（跳一跳落地）：低频叩 + 短噪声垫 */
export function sndThud(enabled: () => boolean): void {
  if (!enabled()) return;
  const ctx = gameAudioCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  tone(ctx, t0, { freq: 170, slideTo: 88, dur: 0.14, gain: 0.09, type: 'sine', attack: 0.004 });
  noiseBurst(ctx, t0, { dur: 0.09, gain: 0.07, type: 'lowpass', freq: 700, q: 0.6, attack: 0.003 });
}

/** 起跳嗖声（跳一跳）：短噪声上扫 */
export function sndWhoosh(enabled: () => boolean): void {
  if (!enabled()) return;
  const ctx = gameAudioCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  noiseBurst(ctx, t0, { dur: 0.12, gain: 0.09, freq: 700, q: 0.8, sweepTo: 2600, attack: 0.01 });
  tone(ctx, t0, { freq: 340, slideTo: 620, dur: 0.1, gain: 0.025, type: 'triangle' });
}

// ---------------- v4.9.64 机主令「APK 端起跳/炸弹/胜利加触感」：navigator.vibrate 震动反馈 ----------------
// 网页/浏览器无此 API 时静默跳过（iOS Safari 不支持，安卓 APK/Chrome 支持）。
function haptic(pattern: number | number[]): void {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    if (nav && typeof nav.vibrate === 'function') nav.vibrate(pattern);
  } catch { /* 忽略 */ }
}
/** 起跳轻震（跳一跳松手起跳）：一记短脉冲 */
export function hapticJump(): void { haptic(14); }
/** 炸弹重震（斗地主炸弹/王炸落地）：双短一长轰鸣感 */
export function hapticBomb(): void { haptic([26, 46, 26, 46, 90]); }
/** 胜利欢庆震（对局获胜/跳一跳夺冠）：轻快三连 + 长收 */
export function hapticWin(): void { haptic([24, 50, 24, 50, 24, 50, 130]); }
/** v4.9.65 落子轻点（五子棋落子/你画我猜挑词落定）：极短一记 */
export function hapticStone(): void { haptic(10); }
/** v4.9.65 双短轻点（骰子落定/轮到谁猜）：双短触感 */
export function hapticSpin(): void { haptic([16, 40, 16]); }
/** v4.9.114 左轮蓄势心跳（骗子酒馆开枪前 3 秒渐强）：低频双跳「咚-咚」，
 *  间隔从 750ms 收紧到 300ms，到点自动停。返回 stop()——组件卸载/阶段切换时收声。 */
export function startHeartbeat(enabled: () => boolean): () => void {
  let stopped = false;
  const ctx = gameAudioCtx();
  const thump = (t0: number, gain: number): void => {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(82, t0);
    osc.frequency.exponentialRampToValueAtTime(48, t0 + 0.14);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.2);
  };
  void (async () => {
    // 3 秒渐强：750 → 300ms 间隔，音量 0.06 → 0.16
    const steps = [750, 660, 580, 500, 430, 370, 320, 300, 290, 280, 270, 260];
    for (const gap of steps) {
      if (stopped || !enabled()) return;
      if (ctx) thump(ctx.currentTime, 0.06 + (1 - gap / 750) * 0.1);
      await new Promise((r) => setTimeout(r, gap));
    }
  })();
  return () => { stopped = true; };
}

/** v4.9.111 机主令「游戏震动反馈（出牌/扣血/胜利时手机震动）」：
 *  出牌翻面轻震（骗子酒馆背面出牌/词卡摆牌/斗地主出牌上桌）——干脆一记 */
export function hapticCard(): void { haptic(12); }
/** 扣血/中弹重震（骗子酒馆扣血·左轮中弹/出局时刻）——长轰 + 双顿挫 */
export function hapticHit(): void { haptic([70, 40, 30, 40, 120]); }

// ---------------- BGM 引擎（轻快循环小曲 · lookahead 调度） ----------------
export interface BgmHandle { stop(): void }

/** 音阶（半音）→ 频率 */
const nf = (semi: number): number => 261.626 * Math.pow(2, semi / 12);

/**
 * 轻快 BGM：每 8 拍一个循环——
 * 旋律（八度内五声小跳）+ 低音（根五交替）+ 软踩镲（噪声 hp），三角波主音色。
 * tempo: 拍速 ms。返回句柄 stop() 清定时器即静。
 */
export function startBgm(kind: 'ddz' | 'jj' | 'gm' | 'dg', gain = 0.05): BgmHandle {
  const ctx = gameAudioCtx();
  if (!ctx) return { stop(): void {} };
  // 每 8 拍的旋律/低音（C 大调五声，欢快不闹）；v4.9.65 五子棋沉静木韵 / v4.9.66 你画我猜涂鸦俏皮
  const lead = kind === 'ddz'
    ? [0, 4, 7, 9, 7, 4, 12, 7, 9, 12, 9, 7, 4, 0, 2, 4]
    : kind === 'gm'
      ? [7, -1, 4, -1, 0, -1, 4, -1, 7, -1, 9, -1, 7, -1, 4, -1]
      : kind === 'dg'
        ? [0, 4, 9, 4, 7, 9, 7, 4, 12, 9, 7, 9, 4, 7, 0, 2]
        : [7, 9, 12, 9, 7, 4, 7, 9, 12, 14, 12, 9, 7, 9, 12, 7];
  const bass = kind === 'gm'
    ? [-12, -5, -9, -5, -12, -5, -7, -5, -12, -5, -9, -5, -8, -5, -7, -5]
    : [-12, -5, -12, -5, -9, -5, -7, -5, -12, -5, -9, -5, -8, -5, -7, -5];
  const beat = kind === 'ddz' ? 300 : kind === 'gm' ? 340 : kind === 'dg' ? 250 : 260; // 从容/轻快/俏皮
  let step = 0;
  let nextT = ctx.currentTime + 0.1;
  const gNode = ctx.createGain();
  gNode.gain.value = gain;
  gNode.connect(ctx.destination);
  const master = gNode;
  let stopped = false;

  const sched = (): void => {
    if (stopped || !ac) return;
    while (nextT < ac.currentTime + 0.35) {
      const t = nextT;
      const s = step % 16;
      // 旋律音（三角波，软包络）
      const semi = lead[s];
      if (semi != null && semi >= 0) {
        const osc = ac.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = nf(semi) * 2;
        const g = ac.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.9, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t + beat / 1000 * 0.85);
        osc.connect(g); g.connect(master);
        osc.start(t); osc.stop(t + beat / 1000 + 0.05);
      }
      // 低音（正弦，根五交替，每 2 步一发）
      if (s % 2 === 0) {
        const b = bass[s];
        const osc = ac.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = nf(b);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.8, t + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, t + beat / 1000 * 1.6);
        osc.connect(g); g.connect(master);
        osc.start(t); osc.stop(t + beat / 1000 * 2);
      }
      // 软踩镲（每 2 步一个轻噪点）
      if (s % 2 === 1) {
        const src = ac.createBufferSource();
        src.buffer = getNoise(ac);
        src.loop = true;
        const f = ac.createBiquadFilter();
        f.type = 'highpass';
        f.frequency.value = 6500;
        const g = ac.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.09, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
        src.connect(f); f.connect(g); g.connect(master);
        src.start(t); src.stop(t + 0.1);
      }
      step += 1;
      nextT += beat / 1000;
    }
  };
  sched();
  const iv = window.setInterval(sched, 120);
  return {
    stop(): void {
      stopped = true;
      window.clearInterval(iv);
      try {
        master.gain.setValueAtTime(master.gain.value, ac?.currentTime ?? 0);
        master.gain.exponentialRampToValueAtTime(0.0001, (ac?.currentTime ?? 0) + 0.4);
        window.setTimeout(() => { try { master.disconnect(); } catch { /* 忽略 */ } }, 600);
      } catch { /* 忽略 */ }
    },
  };
}

// ---------------- 开关存取（localStorage，事件广播） ----------------
function flag(key: string): { on(): boolean; set(v: boolean): void } {
  let cache: boolean | null = null;
  const evName = `${key}-change`;
  return {
    on(): boolean {
      if (cache == null) {
        try { cache = window.localStorage.getItem(key) !== '0'; } catch { cache = true; }
      }
      return cache;
    },
    set(v: boolean): void {
      try { window.localStorage.setItem(key, v ? '1' : '0'); } catch { /* 忽略 */ }
      cache = v;
      window.dispatchEvent(new CustomEvent(evName, { detail: v }));
    },
  };
}
export const ddzBgmFlag = flag('ddz-bgm');
export const jjBgmFlag = flag('jj-bgm');
export const gmBgmFlag = flag('gm-bgm');
export const dgBgmFlag = flag('dg-bgm');

/** 游戏内 BGM 绑定助手：App 挂载即按开关起乐，开关翻转/卸载即停 */
export function bindBgm(kind: 'ddz' | 'jj' | 'gm' | 'dg'): () => void {
  const f = kind === 'ddz' ? ddzBgmFlag : kind === 'jj' ? jjBgmFlag : kind === 'gm' ? gmBgmFlag : dgBgmFlag;
  const evName = (kind === 'ddz' ? 'ddz-bgm' : kind === 'jj' ? 'jj-bgm' : kind === 'gm' ? 'gm-bgm' : 'dg-bgm') + '-change';
  let h: BgmHandle | null = null;
  const start = (): void => { if (f.on() && !h) h = startBgm(kind); };
  const stop = (): void => { h?.stop(); h = null; };
  start();
  const onChange = (ev: Event): void => {
    const v = (ev as CustomEvent<boolean>).detail !== false;
    if (v) start(); else stop();
  };
  window.addEventListener(evName, onChange);
  return () => { window.removeEventListener(evName, onChange); stop(); };
}

// ---------------- 新游戏音效（v4.9.104 海龟汤/成语接龙） ----------------

/** 海龟汤·提问（汤主回应前的神秘短拨——低音弦拨 + 空灵泛音） */
export function sndSoupAsk(enabled: () => boolean): void {
  const ctx = gameAudioCtx();
  if (!ctx || !enabled()) return;
  const t0 = ctx.currentTime + 0.01;
  // 低音拨弦（正弦快速衰减 + 微滑）
  tone(ctx, t0, { freq: 196, slideTo: 168, dur: 0.22, gain: 0.16, type: 'sine' });
  // 空灵泛音（五度）
  tone(ctx, t0 + 0.05, { freq: 587, dur: 0.3, gain: 0.05, type: 'sine', attack: 0.04 });
  // 轻气声（汤面雾气感）
  noiseBurst(ctx, t0, { dur: 0.18, gain: 0.03, type: 'bandpass', freq: 5200, q: 0.6 });
}

/** 海龟汤·汤底揭晓（铜锣 + 上行琶音微光——揭晓动画的高光时刻） */
export function sndSoupReveal(enabled: () => boolean, win: boolean): void {
  const ctx = gameAudioCtx();
  if (!ctx || !enabled()) return;
  const t0 = ctx.currentTime + 0.01;
  // 铜锣本体（低频轰 + 噪声余韵）
  tone(ctx, t0, { freq: win ? 220 : 174, slideTo: win ? 208 : 148, dur: 1.5, gain: 0.14, type: 'triangle', attack: 0.004, vibrato: 5 });
  noiseBurst(ctx, t0, { dur: 1.2, gain: 0.05, type: 'lowpass', freq: 900, sweepTo: 300, attack: 0.01 });
  if (win) {
    // 上行微光琶音（胜利揭底）
    const notes = [523, 659, 784, 1047];
    notes.forEach((f, i) => tone(ctx, t0 + 0.18 + i * 0.09, { freq: f, dur: 0.34, gain: 0.07, type: 'sine', attack: 0.02 }));
  } else {
    // 下行二声（超时/败北的怅然）
    tone(ctx, t0 + 0.25, { freq: 392, slideTo: 294, dur: 0.5, gain: 0.07, type: 'sine', attack: 0.03 });
  }
}

/** 成语接龙·落笔（毛笔触纸：短噪声簇 + 低频叩） */
export function sndInk(enabled: () => boolean): void {
  const ctx = gameAudioCtx();
  if (!ctx || !enabled()) return;
  const t0 = ctx.currentTime + 0.01;
  noiseBurst(ctx, t0, { dur: 0.09, gain: 0.09, type: 'bandpass', freq: 2400, q: 1.4, sweepTo: 1100 });
  tone(ctx, t0 + 0.02, { freq: 240, dur: 0.08, gain: 0.07, type: 'sine' });
}

/** 成语接龙·连击（随连击数上行的一串风铃音——combo 音阶爬升） */
export function sndCombo(enabled: () => boolean, combo: number): void {
  const ctx = gameAudioCtx();
  if (!ctx || !enabled()) return;
  const t0 = ctx.currentTime + 0.01;
  // 五声音阶爬升，combo 每 +1 上移一级（封顶 12 级）
  const scale = [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760, 2093, 2349];
  const n = scale[Math.min(Math.max(combo, 1) - 1, scale.length - 1)];
  tone(ctx, t0, { freq: n, dur: 0.16, gain: 0.09, type: 'sine', attack: 0.008 });
  tone(ctx, t0 + 0.05, { freq: n * 1.5, dur: 0.12, gain: 0.035, type: 'sine', attack: 0.01 });
}

/** 胜利撒花（号角 + 彩纸沙沙 + 高频星尘闪——和 confetti 动效同步） */
export function sndConfetti(enabled: () => boolean): void {
  const ctx = gameAudioCtx();
  if (!ctx || !enabled()) return;
  const t0 = ctx.currentTime + 0.01;
  // 号角（既有 fanfare 语义，轻量版两声）
  tone(ctx, t0, { freq: 523, dur: 0.18, gain: 0.1, type: 'sawtooth' });
  tone(ctx, t0 + 0.16, { freq: 659, dur: 0.22, gain: 0.1, type: 'sawtooth' });
  tone(ctx, t0 + 0.34, { freq: 784, dur: 0.3, gain: 0.1, type: 'sawtooth' });
  // 彩纸沙沙（高通噪声簇）
  noiseBurst(ctx, t0 + 0.3, { dur: 0.5, gain: 0.06, type: 'highpass', freq: 3200 });
  noiseBurst(ctx, t0 + 0.55, { dur: 0.3, gain: 0.04, type: 'highpass', freq: 5000 });
  // 星尘闪（高频随机三连）
  [1, 2, 3].forEach((i) => tone(ctx, t0 + 0.35 + i * 0.12, { freq: 1760 + i * 233, dur: 0.1, gain: 0.035, type: 'sine', attack: 0.005 }));
}

// ---------------- v4.9.108 词卡组句三件套音效（机主令「翻牌/投票/计分独立音效」） ----------------

/** 词卡·翻牌（点手牌进出出牌区：轻快的木牌拍点） */
export function sndWcFlip(enabled: () => boolean): void {
  const ctx = gameAudioCtx();
  if (!ctx || !enabled()) return;
  const t0 = ctx.currentTime + 0.01;
  tone(ctx, t0, { freq: 660, slideTo: 880, dur: 0.07, gain: 0.05, type: 'triangle' });
  noiseBurst(ctx, t0, { dur: 0.05, gain: 0.07, type: 'bandpass', freq: 3200, q: 0.8, sweepTo: 1600 });
}

/** 词卡·投票（同桌亮票：赞成上行「叮·咚」/ 反对下行「咚·叮」） */
export function sndWcVote(enabled: () => boolean, agree: boolean): void {
  const ctx = gameAudioCtx();
  if (!ctx || !enabled()) return;
  const t0 = ctx.currentTime + 0.01;
  if (agree) {
    tone(ctx, t0, { freq: 620, dur: 0.09, gain: 0.055, type: 'sine' });
    tone(ctx, t0 + 0.09, { freq: 930, dur: 0.13, gain: 0.055, type: 'sine' });
  } else {
    tone(ctx, t0, { freq: 520, dur: 0.09, gain: 0.055, type: 'sine' });
    tone(ctx, t0 + 0.09, { freq: 350, dur: 0.14, gain: 0.055, type: 'sine' });
  }
}

/** 词卡·计分（句子通过：金币落袋三连音） */
export function sndWcScore(enabled: () => boolean): void {
  const ctx = gameAudioCtx();
  if (!ctx || !enabled()) return;
  const t0 = ctx.currentTime + 0.01;
  tone(ctx, t0, { freq: 740, dur: 0.08, gain: 0.05, type: 'square' });
  tone(ctx, t0 + 0.07, { freq: 990, dur: 0.08, gain: 0.05, type: 'square' });
  tone(ctx, t0 + 0.14, { freq: 1320, dur: 0.16, gain: 0.05, type: 'square' });
  noiseBurst(ctx, t0 + 0.14, { dur: 0.1, gain: 0.04, type: 'highpass', freq: 5200, q: 0.6 });
}
