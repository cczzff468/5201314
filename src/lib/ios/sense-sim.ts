'use client';

/**
 * 网页模式「手机硬件状态」模拟源（v6.4 吃醋链 12 工具的网页数据底座）。
 *
 * 网页模式（虚拟手机）里没有真硬件——电量/充电/WiFi/蓝牙/勿扰/音量这些「查岗素材」
 * 在真机模式经 native-perception 的 nativeCall 读真实手机；网页模式则全部由本模块模拟：
 * - 存储：localStorage `sense-sim-v1`（{ batteryPct, charging, wifiSsid, btDevice, dndOn,
 *   lowPowerOn, volume, lastSettleAt, simAlarm }）+ 模块级内存镜像（同步读零 JSON 解析；
 *   写盘失败仅本会话生效）；
 * - 电量慢放电模型：初始 72%；放电每 6 分钟 -1%、充电每 2 分钟 +1%——**惰性结算**：
 *   读时按 lastSettleAt 差值现算补齐，不靠任何定时器（关着的标签页/刷新后的页面，
 *   第一次读就自动追平，机主无感）；
 * - 今日屏幕总时长：与 jealousy-sense 网页口径同源——读 `web-usage-ledger-v1`
 *   （虚拟手机使用账本）聚合当日总量。解析逻辑本地复制（不 import jealousy-sense /
 *   web-usage-ledger：防 import 环 + 避开 webUsageToday 的 flush 写副作用）；
 * - 闹钟：优先读网页时钟 App 的真实闹钟（IndexedDB `alarms` 表，与时钟 App 同库，
 *   到点真响铃）——镜像异步灌入、导出同步读；IndexedDB 不可读（SSR/隐私模式/损坏）时
 *   退回模拟闹钟（默认明早 07:30，localStorage 可改）。
 *
 * SSR/异常全静默降级（读不到=默认值快照，绝不把异常炸进查岗链）。
 */

// ---------------- 电量/充电/WiFi/蓝牙/勿扰/音量：localStorage + 内存镜像 ----------------

const SIM_KEY = 'sense-sim-v1';

/** 惰性结算步长：放电每 6 分钟 -1%；充电每 2 分钟 +1% */
const DISCHARGE_STEP_MS = 6 * 60_000;
const CHARGE_STEP_MS = 2 * 60_000;

/** 模拟闹钟兜底（网页时钟 IndexedDB 不可读时使用；默认明早 07:30） */
export interface SimAlarm {
  hour: number;
  minute: number;
  label: string;
}

/** sense-sim-v1 完整状态（lastSettleAt 是电量惰性结算的时间锚点） */
export interface SenseSimState {
  batteryPct: number;
  charging: boolean;
  wifiSsid: string;
  btDevice: string | null;
  dndOn: boolean;
  lowPowerOn: boolean;
  /** 0~100 */
  volume: number;
  /** 上次电量结算时刻（epoch ms；放电/充电步长切换时重置） */
  lastSettleAt: number;
  /** 模拟闹钟兜底（真实闹钟镜像不可用时 jt 查询的退路） */
  simAlarm: SimAlarm;
}

function clampPct(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function clampVol(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function defaults(now = Date.now()): SenseSimState {
  return {
    batteryPct: 72,
    charging: false,
    wifiSsid: 'Home_5G',
    btDevice: null,
    dndOn: false,
    lowPowerOn: false,
    volume: 60,
    lastSettleAt: now,
    simAlarm: { hour: 7, minute: 30, label: '闹钟' },
  };
}

function normalizeSimAlarm(x: unknown): SimAlarm | null {
  if (!x || typeof x !== 'object') return null;
  const a = x as Partial<SimAlarm>;
  const h = Math.round(Number(a.hour));
  const m = Math.round(Number(a.minute));
  if (!Number.isInteger(h) || h < 0 || h > 23 || !Number.isInteger(m) || m < 0 || m > 59) return null;
  return { hour: h, minute: m, label: typeof a.label === 'string' && a.label.trim() ? a.label.trim().slice(0, 20) : '闹钟' };
}

/**
 * 电量惰性结算：按「距 lastSettleAt 的差值 ÷ 步长」现算该补的电/该放的电。
 * 满电挂充/空电放电时钳制在 0~100（整步照常消费，余数不丢）。返回同一对象引用
 * 表示「无需结算」（读路径据此跳过落盘，读操作不白写 localStorage）。
 */
function settle(st: SenseSimState, now: number): SenseSimState {
  if (!Number.isFinite(st.lastSettleAt) || st.lastSettleAt <= 0 || st.lastSettleAt > now) {
    return { ...st, lastSettleAt: now };
  }
  const stepMs = st.charging ? CHARGE_STEP_MS : DISCHARGE_STEP_MS;
  const steps = Math.floor((now - st.lastSettleAt) / stepMs);
  if (steps <= 0) return st;
  const pct = clampPct(st.batteryPct + (st.charging ? steps : -steps));
  return { ...st, batteryPct: pct, lastSettleAt: st.lastSettleAt + steps * stepMs };
}

/** 内存镜像（同步快读） */
let mem: SenseSimState | null = null;

function persist(): void {
  if (typeof window === 'undefined' || !mem) return;
  try {
    window.localStorage.setItem(SIM_KEY, JSON.stringify(mem));
  } catch {
    /* 隐私模式/满盘：内存镜像仍有效 */
  }
}

/** 读当前模拟状态（含惰性结算；SSR/存储损坏静默回默认值） */
function read(): SenseSimState {
  if (typeof window === 'undefined') return defaults();
  if (mem) {
    const s = settle(mem, Date.now());
    if (s !== mem) {
      mem = s;
      persist();
    }
    return mem;
  }
  const now = Date.now();
  const d = defaults(now);
  let st = d;
  try {
    const raw = window.localStorage.getItem(SIM_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<SenseSimState>;
      if (p && typeof p === 'object') {
        st = {
          batteryPct: typeof p.batteryPct === 'number' ? clampPct(p.batteryPct) : d.batteryPct,
          charging: p.charging === true,
          wifiSsid: typeof p.wifiSsid === 'string' && p.wifiSsid.trim() ? p.wifiSsid.trim() : d.wifiSsid,
          btDevice: typeof p.btDevice === 'string' && p.btDevice.trim() ? p.btDevice.trim() : null,
          dndOn: p.dndOn === true,
          lowPowerOn: p.lowPowerOn === true,
          volume: typeof p.volume === 'number' ? clampVol(p.volume) : d.volume,
          lastSettleAt: typeof p.lastSettleAt === 'number' && p.lastSettleAt > 0 && p.lastSettleAt <= now ? p.lastSettleAt : now,
          simAlarm: normalizeSimAlarm(p.simAlarm) ?? d.simAlarm,
        };
      }
    }
  } catch {
    /* 记录损坏：按默认值重开 */
  }
  mem = settle(st, now);
  persist();
  return mem;
}

/** 改模拟状态（改前先结算到当下——放电/充电步长切换时余数不串档） */
function mutate(patch: Partial<Omit<SenseSimState, 'lastSettleAt'>>): void {
  const st = read();
  mem = { ...st, ...patch, lastSettleAt: Date.now() };
  persist();
}

// ---------------- 同步读取口（jealousy-query-tools 网页分支的数据源） ----------------

export function simBattery(): { pct: number; charging: boolean } {
  const st = read();
  return { pct: st.batteryPct, charging: st.charging };
}

export function simCharging(): boolean {
  return read().charging;
}

export function simWifiBt(): { wifi: string; bt: string | null } {
  const st = read();
  return { wifi: st.wifiSsid, bt: st.btDevice };
}

export function simDnd(): boolean {
  return read().dndOn;
}

export function simVolume(): number {
  return read().volume;
}

export function simLowPower(): boolean {
  return read().lowPowerOn;
}

// ---------------- 行动工具的写入口（jtActionLowPower / jtActionVolumeDown / 闹钟退路） ----------------

export function simSetLowPower(on: boolean): void {
  mutate({ lowPowerOn: on === true });
}

/** 设媒体音量（0~100 钳制）；返回钳制后的实际值 */
export function simSetVolume(volume: number): number {
  const v = clampVol(Number(volume));
  mutate({ volume: v });
  return v;
}

/** 写模拟闹钟兜底（网页时钟 IndexedDB 不可用时 jtActionSetAlarm 的退路） */
export function simSetAlarm(hour: number, minute: number, label?: string): void {
  const a = normalizeSimAlarm({ hour, minute, label });
  if (a) mutate({ simAlarm: a });
}

// ---------------- 今日屏幕总时长（与 jealousy-sense 网页口径同源） ----------------

const LEDGER_KEY = 'web-usage-ledger-v1';

function dayKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 今日屏幕总时长（毫秒）：读 localStorage `web-usage-ledger-v1`（虚拟手机使用账本）。
 * 口径与 jealousy-sense.collectWebIntel 里 webUsageToday() 合计一致——当日 apps 累计
 * + 当前进行中的一段（now - lastAt）。跨日/无记录=0。
 */
export function simScreenTimeTotalMs(now = Date.now()): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(LEDGER_KEY);
    if (!raw) return 0;
    const p = JSON.parse(raw) as { day?: string; apps?: Record<string, number>; lastAt?: number };
    if (!p || typeof p !== 'object' || p.day !== dayKeyOf(new Date(now)) || !p.apps || typeof p.apps !== 'object') return 0;
    let total = 0;
    for (const v of Object.values(p.apps)) {
      if (typeof v === 'number' && v > 0) total += v;
    }
    // 当前进行中的一段：账本靠 30s 兜底落盘，读时补上未落盘的部分才与 flush 口径对齐
    if (typeof p.lastAt === 'number' && p.lastAt > 0 && p.lastAt <= now) total += now - p.lastAt;
    return total;
  } catch {
    return 0;
  }
}

// ---------------- 闹钟：网页时钟真实数据（IndexedDB alarms 表）优先 ----------------

/** 网页时钟闹钟的本地镜像形状（db.AlarmRecord 的精简读视角） */
export interface SimAlarmRec {
  /** HH:mm（24 小时制） */
  time: string;
  label: string;
  enabled: boolean;
  /** 重复的星期（0=周日..6=周六；空数组=一次性闹钟） */
  repeat: number[];
}

/** IndexedDB alarms 镜像（loaded=true 才可信；否则同步读走模拟闹钟兜底） */
const alarmCache: { loaded: boolean; alarms: SimAlarmRec[] } = { loaded: false, alarms: [] };

function parseHm(t: string): { h: number; m: number } | null {
  const mt = /^(\d{1,2}):(\d{1,2})$/.exec((t ?? '').trim());
  if (!mt) return null;
  const h = Number(mt[1]);
  const m = Number(mt[2]);
  if (h > 23 || m > 59) return null;
  return { h, m };
}

/** 从网页时钟的 IndexedDB alarms 表刷闹钟镜像（与时钟 App 同库；到点真响铃） */
async function loadAlarmsFromDb(): Promise<boolean> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return false;
  try {
    const { localDB } = await import('./db');
    const list = await localDB.getAll('alarms');
    alarmCache.alarms = list
      .filter((a) => a && typeof a.time === 'string')
      .map((a) => ({
        time: a.time,
        label: typeof a.label === 'string' ? a.label : '',
        enabled: a.enabled !== false,
        repeat: Array.isArray(a.repeat) ? a.repeat.filter((n) => typeof n === 'number') : [],
      }));
    alarmCache.loaded = true;
    return true;
  } catch {
    return false; // SSR/隐私模式/库损坏：镜像保持未加载，同步读走模拟兜底
  }
}

/** 刷新网页时钟闹钟镜像（jtQueryAlarm 每次查询前 await；true=真实闹钟数据已就绪） */
export async function refreshSimAlarms(): Promise<boolean> {
  return loadAlarmsFromDb();
}

/** HH:mm 下一次出现时刻（今天这班已过就顺延到明天） */
function nextOccurrenceMs(hour: number, minute: number, now: number): number {
  const c = new Date(now);
  c.setHours(hour, minute, 0, 0);
  if (c.getTime() <= now) c.setDate(c.getDate() + 1);
  return c.getTime();
}

/**
 * 全部启用闹钟里最近的一次触发：一次性闹钟（repeat 空）只看今天这一班（网页时钟
 * 错过即静默、触发后自动禁用，不会次日补响）；重复闹钟按 weekday 向后展开 7 天。
 */
function nextAlarmFromRecords(alarms: SimAlarmRec[], now: number): { triggerAt: number; label: string } | null {
  let best: { triggerAt: number; label: string } | null = null;
  for (const a of alarms) {
    if (!a.enabled) continue;
    const hm = parseHm(a.time);
    if (!hm) continue;
    const oneShot = a.repeat.length === 0;
    for (let d = 0; d <= 7; d++) {
      if (oneShot && d > 0) break; // 一次性闹钟只有今天这一班
      const cand = new Date(now);
      cand.setDate(cand.getDate() + d);
      cand.setHours(hm.h, hm.m, 0, 0);
      if (!oneShot && !a.repeat.includes(cand.getDay())) continue;
      const at = cand.getTime();
      if (at <= now) continue; // 今天这班已经过了
      if (!best || at < best.triggerAt) best = { triggerAt: at, label: a.label || '闹钟' };
      break; // 该闹钟最近一班已入围，看下一个闹钟
    }
  }
  return best;
}

/**
 * 下一个闹钟（网页模式）：
 * - 网页时钟 IndexedDB 镜像已加载 → 读真实闹钟数据（没有启用的闹钟=如实 null，
 *   「没有设任何闹钟」）；
 * - 镜像不可用（SSR/IndexedDB 失败/首读未加载完）→ 模拟闹钟兜底（默认明早 07:30，
 *   localStorage `sense-sim-v1` 的 simAlarm 字段可改）。
 */
export function simNextAlarm(now = Date.now()): { triggerAt: number; label: string } | null {
  if (alarmCache.loaded) return nextAlarmFromRecords(alarmCache.alarms, now);
  const st = read();
  return { triggerAt: nextOccurrenceMs(st.simAlarm.hour, st.simAlarm.minute, now), label: st.simAlarm.label };
}

// ---------------- 模块初始化 + dev 测试钩子 ----------------

// 模块加载即预热闹钟镜像（异步、失败静默）：simNextAlarm 的同步读才能尽快拿到真实闹钟
if (typeof window !== 'undefined') {
  void loadAlarmsFromDb();
}

// dev 测试钩子（仅 dev；生产零暴露）
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __senseSimTest?: unknown };
  w.__senseSimTest = {
    setBattery: (pct: number) => mutate({ batteryPct: clampPct(Number(pct) || 0) }),
    setCharging: (on: boolean) => mutate({ charging: on === true }),
    setWifi: (ssid: string) => mutate({ wifiSsid: String(ssid ?? '').trim() || 'Home_5G' }),
    setBt: (dev: string | null) => mutate({ btDevice: dev && String(dev).trim() ? String(dev).trim() : null }),
    setDnd: (on: boolean) => mutate({ dndOn: on === true }),
    setVolume: (v: number) => mutate({ volume: clampVol(Number(v) || 0) }),
    setLowPower: (on: boolean) => mutate({ lowPowerOn: on === true }),
    setSimAlarm: (hour: number, minute: number, label?: string) => simSetAlarm(hour, minute, label),
    refreshAlarms: () => refreshSimAlarms(),
    screenTimeTotalMs: () => simScreenTimeTotalMs(),
    nextAlarm: () => simNextAlarm(),
    snapshot: () => read(),
  };
}
