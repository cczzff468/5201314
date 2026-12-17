'use client';

/**
 * 吃醋/查岗 12 工具执行器（v6.4）——phone-tools 里的注册接线由主控统一做，本文件只做本体。
 *
 * 双模式铁律（与 jealousy-sense 同口径）：
 * - web（网页模式）：数据全部来自 sense-sim 模拟源 / 网页内部真实存储（网页时钟闹钟、
 *   网页日历、冻结锁记录）。text 一律中文人话，结尾带「（网页模拟数据）」诚实标注——
 *   让 AI 知道这是网页里的模拟/网页态数据，不是真实手机；
 * - device（真机模式）：全部经 nativeCall 走原生桥。既有方法（getBatteryStatus /
 *   getUsageSnapshot / getRealCalendarEvents / setVolume / setRealAlarm / updateLockMessage）
 *   直接按既有契约调；并行原生任务的新方法（getWifiBtState / getDndState / getNextAlarm /
 *   enableLowPowerGuide）先经 nativeMethodState 三态探测——'no'=旧 APK 确认没有 →
 *   秒级如实降级（不挂超时）；'unknown' 按原超时逻辑试调。
 *
 * 诚实原则：真机失败一律 ok:false + 人话降级说明（不编造数据、不装成功）；网页模式
 * 行动写的是模拟状态（低电量/音量）或网页真实存储（闹钟/冻结记录），绝不碰真机桥。
 *
 * 12 工具清单：
 *   查证 7：jtQueryBattery / jtQueryChargingState / jtQueryWifiBt / jtQueryDnd /
 *           jtQueryScreenTimeTotal / jtQueryAlarm / jtQueryCalendar
 *   行动 5：jtActionLowPower / jtActionVolumeDown / jtActionSetAlarm /
 *           requestUsageTimer（App 使用倒计时状态机） / pushStickerUrg（锁遮罩表情包催促）
 *
 * requestUsageTimer 只是状态模块：到期后的决策（警告/锁）由主控在 tick 里接线，
 * 这里只负责记账与查询（localStorage `jealousy-usage-timers-v1` + 内存镜像）。
 */

import {
  simBattery,
  simCharging,
  simWifiBt,
  simDnd,
  simVolume,
  simLowPower,
  simScreenTimeTotalMs,
  simNextAlarm,
  simSetLowPower,
  simSetVolume,
  simSetAlarm,
  refreshSimAlarms,
} from './sense-sim';

/** 统一结果：text 是给 AI 看的中文人话（证据行/结果行）；data 为可选结构化字段 */
export interface QToolResult {
  ok: boolean;
  text: string;
  data?: Record<string, unknown>;
}

export type QMode = 'web' | 'device';

/** 网页模式数据/结果的诚实标注（AI 看得出来这不是真机数据） */
const SIM_TAG = '（网页模拟数据）';

/** 原生感知模块类型（type-only 引用：不把 native-perception 拉进本模块的静态包体） */
type NativePerceptionMod = typeof import('./native-perception');

// ---------------- 通用小工具 ----------------

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 毫秒 → 「X 分钟」/「X 小时 Y 分钟」人话（与 jealousy-sense.fmtMs 同口径的本地复制，防 import 环） */
function fmtMs(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return '不到 1 分钟';
  if (min < 60) return `${min} 分钟`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

/** 原生失败 reason → 人话降级文案（与 jealousy-sense.nativeDegradeText 同口径的本地精简版） */
function reasonText(reason?: string | null): string {
  switch (reason ?? '') {
    case 'not-native':
      return '当前在浏览器里（需要 APK 打开的真机环境）';
    case 'no-permission':
      return '缺少「使用情况访问」或「无障碍服务」权限（设置 › 权限给予 里开启）';
    case 'no-a11y':
      return '无障碍服务未开启（设置 › 权限给予 › 无障碍服务）';
    case 'no-overlay-permission':
      return '悬浮窗权限未开启（设置 › 权限给予 › 悬浮窗权限）';
    case 'not-supported':
      return '此功能需要 Android 11（API 30）及以上';
    case 'old-apk':
      return 'APP 版本过旧（设置 › APP 更新 升级到 v2.0.0+）';
    default:
      return reason ? `原生通道异常：${reason}` : '原生通道异常';
  }
}

/** 今日日期 YYYY-MM-DD（本地时区；getRealCalendarEvents 原生侧只认这个格式或空=今天） */
function todayYmd(now = Date.now()): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 时间戳 → 「今天 HH:mm / 明天 HH:mm / M月D日 HH:mm」人话 */
function fmtClockAt(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const key = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const today = new Date(now);
  if (key(d) === key(today)) return `今天 ${hm}`;
  const tmr = new Date(now);
  tmr.setDate(tmr.getDate() + 1);
  if (key(d) === key(tmr)) return `明天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** HH:mm 下一次出现时刻（今天这班已过就顺延到明天） */
function nextOccurrenceMs(hour: number, minute: number, now: number): number {
  const c = new Date(now);
  c.setHours(hour, minute, 0, 0);
  if (c.getTime() <= now) c.setDate(c.getDate() + 1);
  return c.getTime();
}

/** 加载原生感知模块（非原生环境返回 null → 调用方按「在浏览器里」如实降级） */
async function loadNative(): Promise<NativePerceptionMod | null> {
  try {
    const mod = await import('./native-perception');
    return mod.isNativePerception() ? mod : null;
  } catch {
    return null;
  }
}

function notNative(): QToolResult {
  return {
    ok: false,
    text: '真机模式不可用：当前在浏览器网页里（没有原生桥）——这一项需要用 APK 打开的真机环境才能查/才能动',
  };
}

/** nativeMethodState 三态探测：'no'（=旧 APK 确认没有该方法）→ 秒级如实降级 */
async function methodMissing(mod: NativePerceptionMod, method: string): Promise<boolean> {
  try {
    return (await mod.nativeMethodState(method)) === 'no';
  } catch {
    return false; // 探测不出（unknown/异常）：按原超时逻辑试调
  }
}

function apkMissing(cap: string, method: string): QToolResult {
  return {
    ok: false,
    text: `${cap}不可用：当前 APK 还没有「${method}」能力（到 设置 › APP 更新 升级到带此方法的最新 APK 后可用）`,
  };
}

function bridgeTimeout(cap: string): QToolResult {
  return { ok: false, text: `${cap}失败：原生桥无响应（超时）` };
}

// ============================================================
// 查证类 7 个
// ============================================================

interface BatteryResult {
  ok?: boolean;
  /** 0-100 */
  level?: number;
  charging?: boolean;
  reason?: string;
}

/** 1. 查电量（真机 getBatteryStatus / 网页 simBattery） */
export async function jtQueryBattery(mode: QMode): Promise<QToolResult> {
  if (mode === 'device') {
    const mod = await loadNative();
    if (!mod) return notNative();
    try {
      const r = await mod.nativeCall<BatteryResult>('getBatteryStatus', {}, 6000);
      if (r?.ok !== true || typeof r.level !== 'number') {
        return { ok: false, text: `真机电量读取失败：${reasonText(r?.reason)}` };
      }
      const pct = Math.max(0, Math.min(100, Math.round(r.level)));
      const charging = r.charging === true;
      return { ok: true, text: `真机电池电量 ${pct}%（${charging ? '正在充电' : '未充电'}）`, data: { pct, charging } };
    } catch {
      return bridgeTimeout('真机电量读取');
    }
  }
  const b = simBattery();
  return { ok: true, text: `手机电量 ${b.pct}%（${b.charging ? '正在充电' : '未充电'}）${SIM_TAG}`, data: { pct: b.pct, charging: b.charging } };
}

/** 2. 查充电状态（真机复用 getBatteryStatus 的 charging 字段 / 网页 simCharging） */
export async function jtQueryChargingState(mode: QMode): Promise<QToolResult> {
  if (mode === 'device') {
    const mod = await loadNative();
    if (!mod) return notNative();
    try {
      // 原生没有单独的「充电查询」方法——充电态复用既有 getBatteryStatus 的 charging 字段
      const r = await mod.nativeCall<BatteryResult>('getBatteryStatus', {}, 6000);
      if (r?.ok !== true) {
        return { ok: false, text: `真机充电状态读取失败：${reasonText(r?.reason)}` };
      }
      if (typeof r.charging !== 'boolean') {
        // 既有契约带 charging 字段；万一这版原生没返回，如实降级（不猜）
        return { ok: false, text: '真机充电状态读取失败：原生 getBatteryStatus 返回里没有充电字段（如实降级，不猜）' };
      }
      return { ok: true, text: `真机当前${r.charging ? '正在充电' : '没有在充电'}`, data: { charging: r.charging } };
    } catch {
      return bridgeTimeout('真机充电状态读取');
    }
  }
  const charging = simCharging();
  return { ok: true, text: `手机${charging ? '正在充电' : '没有在充电'}${SIM_TAG}`, data: { charging } };
}

interface WifiBtResult {
  ok?: boolean;
  wifi?: string;
  bt?: string | null;
  /** 原生侧人话说明（如定位权限未开启时的降级说明） */
  note?: string;
  reason?: string;
}

/** 3. 查 Wi-Fi/蓝牙（真机 getWifiBtState〔并行任务实现〕/ 网页 simWifiBt） */
export async function jtQueryWifiBt(mode: QMode): Promise<QToolResult> {
  if (mode === 'device') {
    const mod = await loadNative();
    if (!mod) return notNative();
    if (await methodMissing(mod, 'getWifiBtState')) return apkMissing('真机 Wi-Fi/蓝牙查询', 'getWifiBtState');
    try {
      // 契约：{ wifi, bt, ok, note? }（原生侧由并行任务实现，JS 按此调用）
      const r = await mod.nativeCall<WifiBtResult>('getWifiBtState', {}, 6000);
      if (r?.ok !== true) {
        const note = typeof r?.note === 'string' && r.note.trim() ? r.note.trim() : null;
        return { ok: false, text: `真机 Wi-Fi/蓝牙查询失败：${note ?? reasonText(r?.reason)}` };
      }
      const wifi = typeof r.wifi === 'string' && r.wifi.trim() ? r.wifi.trim() : '未知';
      const bt = typeof r.bt === 'string' && r.bt.trim() ? r.bt.trim() : null;
      return {
        ok: true,
        text: `真机 Wi-Fi：${wifi}；蓝牙：${bt ? `已连接「${bt}」` : '没有连接设备'}`,
        data: { wifi, bt },
      };
    } catch {
      return bridgeTimeout('真机 Wi-Fi/蓝牙查询');
    }
  }
  const wb = simWifiBt();
  return {
    ok: true,
    text: `手机连着 Wi-Fi「${wb.wifi}」，蓝牙${wb.bt ? `连着「${wb.bt}」` : '没有连设备'}${SIM_TAG}`,
    data: { wifi: wb.wifi, bt: wb.bt },
  };
}

interface DndResult {
  ok?: boolean;
  dnd?: boolean;
  filter?: string;
  reason?: string;
}

/** 4. 查勿扰模式（真机 getDndState〔并行任务实现，契约 {dnd, filter}〕/ 网页 simDnd） */
export async function jtQueryDnd(mode: QMode): Promise<QToolResult> {
  if (mode === 'device') {
    const mod = await loadNative();
    if (!mod) return notNative();
    if (await methodMissing(mod, 'getDndState')) return apkMissing('真机勿扰模式查询', 'getDndState');
    try {
      const r = await mod.nativeCall<DndResult>('getDndState', {}, 6000);
      if (!r || typeof r.dnd !== 'boolean') {
        return {
          ok: false,
          text: `真机勿扰模式查询失败：${r?.reason ? reasonText(r.reason) : '原生返回里没有勿扰开关字段（如实降级，不猜）'}`,
        };
      }
      const filter = typeof r.filter === 'string' && r.filter.trim() ? r.filter.trim() : null;
      return {
        ok: true,
        text: `真机勿扰模式${r.dnd ? '已开启' : '未开启'}${filter ? `（过滤模式：${filter}）` : ''}`,
        data: { dnd: r.dnd, filter },
      };
    } catch {
      return bridgeTimeout('真机勿扰模式查询');
    }
  }
  const on = simDnd();
  return { ok: true, text: `手机勿扰模式${on ? '开着' : '没开'}${SIM_TAG}`, data: { dnd: on } };
}

interface UsageSnapLite {
  ok?: boolean;
  needPermission?: boolean;
  reason?: string;
  /** 今日亮屏/前台总毫秒（UsageStats 聚合） */
  todayTotalMs?: number;
}

/** 5. 查今日屏幕总时长（真机 getUsageSnapshot.todayTotalMs / 网页 simScreenTimeTotalMs） */
export async function jtQueryScreenTimeTotal(mode: QMode): Promise<QToolResult> {
  if (mode === 'device') {
    const mod = await loadNative();
    if (!mod) return notNative();
    try {
      const r = await mod.nativeCall<UsageSnapLite>('getUsageSnapshot', {}, 10_000);
      if (r?.ok !== true) {
        const why = r?.needPermission ? '缺少「使用情况访问」权限（设置 › 权限给予 里开启）' : reasonText(r?.reason);
        return { ok: false, text: `今日亮屏时长读取失败：${why}` };
      }
      if (typeof r.todayTotalMs !== 'number' || r.todayTotalMs < 0) {
        return { ok: false, text: '今日亮屏时长读取失败：原生快照里没有今日总时长字段（如实降级，不编数）' };
      }
      return { ok: true, text: `今天真机屏幕亮了 ${fmtMs(r.todayTotalMs)}`, data: { todayTotalMs: r.todayTotalMs } };
    } catch {
      return bridgeTimeout('今日亮屏时长读取');
    }
  }
  const ms = simScreenTimeTotalMs();
  if (ms <= 0) {
    return { ok: true, text: `今天这台手机还没有屏幕使用记录${SIM_TAG}`, data: { todayTotalMs: 0 } };
  }
  return { ok: true, text: `今天屏幕亮了 ${fmtMs(ms)}${SIM_TAG}`, data: { todayTotalMs: ms } };
}

interface NextAlarmResult {
  ok?: boolean;
  /** 下一个闹钟触发时刻（epoch ms）；null=没设闹钟 */
  triggerAt?: number | null;
  label?: string | null;
  reason?: string;
}

/** 6. 查下一个闹钟（真机 getNextAlarm〔并行任务实现〕/ 网页 simNextAlarm：时钟 App 真实闹钟） */
export async function jtQueryAlarm(mode: QMode): Promise<QToolResult> {
  const now = Date.now();
  if (mode === 'device') {
    const mod = await loadNative();
    if (!mod) return notNative();
    if (await methodMissing(mod, 'getNextAlarm')) return apkMissing('真机闹钟查询', 'getNextAlarm');
    try {
      // 契约：{ triggerAt: number|null, label: string|null }（null=没设闹钟）
      const r = await mod.nativeCall<NextAlarmResult>('getNextAlarm', {}, 6000);
      if (!r) return bridgeTimeout('真机闹钟查询');
      if (r.triggerAt === null) return { ok: true, text: '真机没有设任何闹钟', data: { triggerAt: null } };
      if (typeof r.triggerAt !== 'number' || r.triggerAt <= 0) {
        return {
          ok: false,
          text: `真机闹钟查询失败：${r.reason ? reasonText(r.reason) : '原生返回里没有闹钟字段（如实降级，不猜）'}`,
        };
      }
      const label = (r.label ?? '').toString().trim() || '闹钟';
      return {
        ok: true,
        text: `下一个闹钟：${fmtClockAt(r.triggerAt, now)}（「${label}」），距现在还有 ${fmtMs(r.triggerAt - now)}`,
        data: { triggerAt: r.triggerAt, label },
      };
    } catch {
      return bridgeTimeout('真机闹钟查询');
    }
  }
  // 网页模式：先刷网页时钟真实闹钟镜像（IndexedDB alarms 表）再读；镜像不可用走模拟兜底
  await refreshSimAlarms();
  const next = simNextAlarm(now);
  if (!next) return { ok: true, text: `没有设任何闹钟${SIM_TAG}`, data: { triggerAt: null } };
  return {
    ok: true,
    text: `下一个闹钟：${fmtClockAt(next.triggerAt, now)}（「${next.label}」），距现在还有 ${fmtMs(next.triggerAt - now)}${SIM_TAG}`,
    data: { triggerAt: next.triggerAt, label: next.label },
  };
}

interface RealCalResult {
  ok?: boolean;
  events?: { title: string; begin: number; end: number; allDay?: boolean; location?: string }[];
  reason?: string;
}

/** 7. 查今日日历（真机 getRealCalendarEvents〔既有〕/ 网页 web-tools.toolGetCalendarEvents 复用） */
export async function jtQueryCalendar(mode: QMode): Promise<QToolResult> {
  if (mode === 'device') {
    const mod = await loadNative();
    if (!mod) return notNative();
    try {
      // 既有方法：{ date: 'YYYY-MM-DD' }（空=今天）；返回 { ok, events: [{title, begin, end, allDay?, location?}] }
      const r = await mod.nativeCall<RealCalResult>('getRealCalendarEvents', { date: todayYmd() }, 12_000);
      if (r?.ok !== true) {
        const why = r?.reason === 'no-permission' ? '日历权限未开启（设置 › 权限给予 › 日历 里开启）' : reasonText(r?.reason);
        return { ok: false, text: `真机日历查询失败：${why}` };
      }
      const list = Array.isArray(r.events) ? r.events : [];
      if (list.length === 0) return { ok: true, text: '今天真机系统日历里没有任何日程', data: { count: 0 } };
      const clockOf = (ts: number) => {
        const d = new Date(ts);
        return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      };
      const rows = list
        .slice(0, 15)
        .map((e) => `· ${e.allDay ? '全天' : `${clockOf(e.begin)}-${clockOf(e.end)}`} ${e.title ?? ''}${e.location ? `（${e.location}）` : ''}`);
      return { ok: true, text: `【今天的日历日程（真机系统日历）】\n${rows.join('\n')}`, data: { count: list.length } };
    } catch {
      return bridgeTimeout('真机日历查询');
    }
  }
  // 网页模式：直接复用 web-tools 的 toolGetCalendarEvents（IndexedDB events 表，与网页日历 App 同库）
  try {
    const { toolGetCalendarEvents } = await import('./web-tools');
    const r = await toolGetCalendarEvents();
    return { ok: r.ok, text: r.ok ? `${r.text}${SIM_TAG}` : r.text };
  } catch {
    // web-tools/IndexedDB 都不可用：如实说「今天没有日程」（不编造清单）
    return { ok: true, text: `今天没有日程（网页日历暂不可读）${SIM_TAG}`, data: { count: 0 } };
  }
}

// ============================================================
// 行动类 5 个
// ============================================================

/** 8. 开低电量模式（真机 enableLowPowerGuide〔并行任务实现：打开系统省电设置页〕/ 网页 sim 置 lowPowerOn） */
export async function jtActionLowPower(mode: QMode): Promise<QToolResult> {
  if (mode === 'device') {
    const mod = await loadNative();
    if (!mod) return notNative();
    if (await methodMissing(mod, 'enableLowPowerGuide')) return apkMissing('真机省电模式引导', 'enableLowPowerGuide');
    try {
      // 语义=打开系统省电设置页：Android 不允许普通应用直接替用户切省电模式——如实返回
      // 降级文案（已把 TA 带到设置页，开启那一下要 TA 自己点），绝不装「已开启」
      const r = await mod.nativeCall<{ ok?: boolean; reason?: string }>('enableLowPowerGuide', {}, 8000);
      if (r?.ok !== true) return { ok: false, text: `省电模式引导失败：${reasonText(r?.reason)}` };
      return {
        ok: true,
        text: '已打开系统的省电模式设置页（系统不允许普通应用直接替用户开关省电模式——需要 TA 自己在设置页里点一下开启）',
      };
    } catch {
      return bridgeTimeout('省电模式引导');
    }
  }
  simSetLowPower(true);
  return { ok: true, text: `已给这台手机开启低电量模式${SIM_TAG}`, data: { lowPowerOn: simLowPower() } };
}

interface VolumeResult {
  ok?: boolean;
  /** 媒体流真实档位（0~max） */
  volume?: number;
  max?: number;
  reason?: string;
}

/** 9. 调低音量（真机既有 setVolume：{ volume }（档位 0~max）/ 网页 simVolume -10*steps） */
export async function jtActionVolumeDown(mode: QMode, steps = 1): Promise<QToolResult> {
  const raw = Number(steps);
  if (!Number.isFinite(raw) || raw < 1) {
    return { ok: false, text: `音量步数不合法（steps 需 ≥ 1 的档数，收到 ${steps}）` };
  }
  const n = Math.min(10, Math.round(raw)); // 一脚最多踩 10 档，防误传 999 直接闷到静音
  if (mode === 'device') {
    const mod = await loadNative();
    if (!mod) return notNative();
    try {
      // 先读当前档位再减（setVolume 是绝对值不是增量；0~max 原生自动钳制）
      const cur = await mod.nativeCall<VolumeResult>('getVolume', {}, 6000);
      if (cur?.ok !== true || typeof cur.volume !== 'number') {
        return { ok: false, text: `真机音量读取失败：${reasonText(cur?.reason)}` };
      }
      const max = typeof cur.max === 'number' && cur.max > 0 ? cur.max : 15;
      const target = Math.max(0, cur.volume - n);
      if (target === cur.volume) {
        return { ok: true, text: '真机媒体音量已经是 0（最低档），没有再调低的空间', data: { before: cur.volume, after: target, max } };
      }
      const r = await mod.nativeCall<{ ok?: boolean; volume?: number; reason?: string }>('setVolume', { volume: target }, 6000);
      if (r?.ok !== true) return { ok: false, text: `真机音量调低失败：${reasonText(r?.reason)}` };
      const after = typeof r.volume === 'number' ? r.volume : target;
      return { ok: true, text: `真机媒体音量已从 ${cur.volume} 调低到 ${after}（满档 ${max}）`, data: { before: cur.volume, after, max } };
    } catch {
      return bridgeTimeout('真机音量调低');
    }
  }
  const before = simVolume();
  const after = simSetVolume(before - 10 * n);
  if (after === before) {
    return { ok: true, text: `媒体音量已经是 0，没法再调低${SIM_TAG}`, data: { before, after } };
  }
  return { ok: true, text: `媒体音量已从 ${before} 调低到 ${after}${SIM_TAG}`, data: { before, after } };
}

/** 10. 定闹钟（真机既有 setRealAlarm：{ hour, minute, label } / 网页复用 web-tools.toolSetAlarm） */
export async function jtActionSetAlarm(mode: QMode, hour: number, minute: number, label?: string): Promise<QToolResult> {
  const h = Math.round(Number(hour));
  const m = Math.round(Number(minute));
  if (!Number.isInteger(h) || h < 0 || h > 23) return { ok: false, text: `闹钟小时不合法（hour 需 0-23，收到 ${hour}）` };
  if (!Number.isInteger(m) || m < 0 || m > 59) return { ok: false, text: `闹钟分钟不合法（minute 需 0-59，收到 ${minute}）` };
  const name = (label ?? '').trim().slice(0, 20) || '闹钟';
  const hm = `${pad2(h)}:${pad2(m)}`;
  if (mode === 'device') {
    const mod = await loadNative();
    if (!mod) return notNative();
    try {
      // 既有契约：{ hour, minute, label }（AlarmClock.ACTION_SET_ALARM 直进系统时钟）
      const r = await mod.nativeCall<{ ok?: boolean; hour?: number; minute?: number; reason?: string }>(
        'setRealAlarm',
        { hour: h, minute: m, label: name },
        8000,
      );
      if (r?.ok !== true) return { ok: false, text: `真机闹钟设置失败：${reasonText(r?.reason)}` };
      return {
        ok: true,
        text: `已在真机系统时钟里定好闹钟：${hm}（「${name}」）——到点手机会真实响铃`,
        data: { hour: h, minute: m, label: name, triggerAt: nextOccurrenceMs(h, m, Date.now()) },
      };
    } catch {
      return bridgeTimeout('真机闹钟设置');
    }
  }
  // 网页模式：复用 web-tools 的 toolSetAlarm（写进网页时钟 IndexedDB alarms 表，到点真响铃）
  try {
    const { toolSetAlarm } = await import('./web-tools');
    const r = await toolSetAlarm(hm, name);
    return { ok: r.ok, text: r.ok ? `${r.text}${SIM_TAG}` : r.text, data: { hour: h, minute: m, label: name } };
  } catch {
    // 网页时钟不可用（IndexedDB 挂了）：退回 sense-sim 的模拟闹钟存储
    simSetAlarm(h, m, name);
    return {
      ok: true,
      text: `闹钟已定在 ${fmtClockAt(nextOccurrenceMs(h, m, Date.now()), Date.now())}（${hm}·「${name}」）——网页时钟暂不可用，先记成模拟闹钟${SIM_TAG}`,
      data: { hour: h, minute: m, label: name, simulated: true },
    };
  }
}

// ============================================================
// 11. App 使用倒计时状态机（「给你20分钟，倒计时结束自己出来，不出来我可就锁了」）
// ============================================================

/** 一把使用倒计时（同 pkg upsert 续期覆盖：新调用顶掉旧记录重新计时） */
export interface TimerRec {
  /** 被限时的应用包名 */
  pkg: string;
  /** 倒计时到点时刻（epoch ms） */
  dueAt: number;
  /** 设倒计时时带的备注（AI 的狠话，如「给你20分钟，不出来我就锁了」） */
  note: string;
  /** 本轮倒计时的设定时刻（epoch ms） */
  armedAt: number;
  /** 到期已上报主控的时刻（未上报=undefined；主控 tick 消费后回填） */
  firedAt?: number;
}

const TIMERS_KEY = 'jealousy-usage-timers-v1';

/** 内存镜像（同步快读；写盘失败仅本会话生效） */
let timersMem: TimerRec[] | null = null;

function isTimerRec(x: unknown): x is TimerRec {
  if (!x || typeof x !== 'object') return false;
  const r = x as Partial<TimerRec>;
  return typeof r.pkg === 'string' && !!r.pkg && typeof r.dueAt === 'number' && Number.isFinite(r.dueAt) && typeof r.armedAt === 'number';
}

function loadTimers(): TimerRec[] {
  if (typeof window === 'undefined') return [];
  if (timersMem) return timersMem;
  try {
    const raw = window.localStorage.getItem(TIMERS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as unknown;
      if (Array.isArray(p)) {
        timersMem = p.filter(isTimerRec);
        return timersMem;
      }
    }
  } catch {
    /* 记录损坏：按空表重开 */
  }
  timersMem = [];
  return timersMem;
}

function persistTimers(list: TimerRec[]): void {
  timersMem = list;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TIMERS_KEY, JSON.stringify(list));
  } catch {
    /* 隐私模式/满盘：内存镜像仍有效 */
  }
}

/**
 * 给某个 App 上使用倒计时（纯状态模块：到期后的警告/锁定决策由主控在 tick 里接线，
 * 这里只记账）。同 pkg 重复调用=续期覆盖（旧记录顶掉重新计时）。
 */
export function requestUsageTimer(pkg: string, minutes: number, note?: string): QToolResult {
  const p = (pkg ?? '').trim();
  if (!p || !/^[\w.]+$/.test(p)) return { ok: false, text: `包名不合法（${pkg}）` };
  const raw = Number(minutes);
  if (!Number.isFinite(raw) || raw <= 0) {
    return { ok: false, text: `倒计时时长不合法（minutes 需 > 0 分钟，收到 ${minutes}）` };
  }
  const mins = Math.max(1, Math.round(raw));
  const now = Date.now();
  const dueAt = now + mins * 60_000;
  const remark = (note ?? '').trim().slice(0, 80);
  const rec: TimerRec = { pkg: p, dueAt, note: remark, armedAt: now };
  persistTimers([...loadTimers().filter((t) => t.pkg !== p), rec]);
  return {
    ok: true,
    text: `已给「${p}」上了 ${mins} 分钟使用倒计时（${fmtClockAt(dueAt, now)} 到期）——到点 TA 还不出来，倒计时状态机会把到期事件交给上层处理（警告或锁）${remark ? `。备注：「${remark}」` : ''}`,
    data: { pkg: p, dueAt, minutes: mins, note: remark },
  };
}

/** 已到期且未上报的倒计时（主控 tick 每轮消费） */
export function dueTimers(now = Date.now()): TimerRec[] {
  return loadTimers().filter((t) => !t.firedAt && t.dueAt <= now);
}

/** 标记某 pkg 的倒计时已到期上报（主控消费 dueTimers 后回填，防同一把计时器重复触发） */
export function armTimerFired(pkg: string): void {
  const p = (pkg ?? '').trim();
  let changed = false;
  const next = loadTimers().map((t) => {
    if (t.pkg === p && !t.firedAt) {
      changed = true;
      return { ...t, firedAt: Date.now() };
    }
    return t;
  });
  if (changed) persistTimers(next);
}

/** 某 pkg 还在倒数（未到期未上报）的计时器 */
export function activeTimersOfPkg(pkg: string, now = Date.now()): TimerRec[] {
  const p = (pkg ?? '').trim();
  return loadTimers().filter((t) => t.pkg === p && !t.firedAt && t.dueAt > now);
}

/** 清掉某 pkg 的全部倒计时记录（TA 及时出来了/哄好了/手动解除） */
export function clearTimers(pkg: string): void {
  const p = (pkg ?? '').trim();
  persistTimers(loadTimers().filter((t) => t.pkg !== p));
}

/** v6.4 清掉全部倒计时记录（安全词全解锁场景：威胁随安全词一并作废） */
export function clearAllTimers(): void {
  persistTimers([]);
}

// ============================================================
// 12. 锁遮罩表情包催促（pushStickerUrg）
// ============================================================

/** 表情包池：public/wechat-emojis/ 四分类目录里真实存在的文件（已 LS 核对，别编造路径） */
const STICKER_FACE: readonly string[] = [
  '/wechat-emojis/face/发怒.png', '/wechat-emojis/face/皱眉.png', '/wechat-emojis/face/委屈.png',
  '/wechat-emojis/face/抓狂.png', '/wechat-emojis/face/咒骂.png', '/wechat-emojis/face/骷髅.png',
  '/wechat-emojis/face/敲打.png', '/wechat-emojis/face/打脸.png', '/wechat-emojis/face/鄙视.png',
  '/wechat-emojis/face/白眼.png', '/wechat-emojis/face/翻白眼.png', '/wechat-emojis/face/裂开.png',
  '/wechat-emojis/face/流泪.png', '/wechat-emojis/face/大哭.png', '/wechat-emojis/face/快哭了.png',
  '/wechat-emojis/face/衰.png', '/wechat-emojis/face/失望.png', '/wechat-emojis/face/叹气.png',
  '/wechat-emojis/face/苦涩.png', '/wechat-emojis/face/难过.png', '/wechat-emojis/face/可怜.png',
  '/wechat-emojis/face/捂脸.png', '/wechat-emojis/face/无语.png', '/wechat-emojis/face/Emm.png',
  '/wechat-emojis/face/闭嘴.png', '/wechat-emojis/face/嘘.png', '/wechat-emojis/face/疑问.png',
  '/wechat-emojis/face/惊恐.png', '/wechat-emojis/face/恐惧.png', '/wechat-emojis/face/天啊.png',
  '/wechat-emojis/face/惊讶.png', '/wechat-emojis/face/哇.png', '/wechat-emojis/face/吃瓜.png',
  '/wechat-emojis/face/让我看看.png', '/wechat-emojis/face/奸笑.png', '/wechat-emojis/face/阴险.png',
  '/wechat-emojis/face/坏笑.png', '/wechat-emojis/face/偷笑.png', '/wechat-emojis/face/得意.png',
  '/wechat-emojis/face/傲慢.png', '/wechat-emojis/face/机智.png', '/wechat-emojis/face/呲牙.png',
  '/wechat-emojis/face/憨笑.png', '/wechat-emojis/face/调皮.png', '/wechat-emojis/face/愉快.png',
  '/wechat-emojis/face/微笑.png', '/wechat-emojis/face/笑脸.png', '/wechat-emojis/face/破涕为笑.png',
  '/wechat-emojis/face/社会社会.png', '/wechat-emojis/face/旺柴.png', '/wechat-emojis/face/右哼哼.png',
  '/wechat-emojis/face/发呆.png', '/wechat-emojis/face/困.png', '/wechat-emojis/face/睡.png',
  '/wechat-emojis/face/晕.png', '/wechat-emojis/face/汗.png', '/wechat-emojis/face/擦汗.png',
  '/wechat-emojis/face/尴尬.png', '/wechat-emojis/face/囧.png', '/wechat-emojis/face/撇嘴.png',
  '/wechat-emojis/face/抠鼻.png', '/wechat-emojis/face/吐.png', '/wechat-emojis/face/嘿哈.png',
  '/wechat-emojis/face/鼓掌.png', '/wechat-emojis/face/耶.png', '/wechat-emojis/face/好的.png',
  '/wechat-emojis/face/666.png', '/wechat-emojis/face/加油.png', '/wechat-emojis/face/再见.png',
  '/wechat-emojis/face/亲亲.png', '/wechat-emojis/face/害羞.png', '/wechat-emojis/face/脸红.png',
  '/wechat-emojis/face/色.png', '/wechat-emojis/face/悠闲.png', '/wechat-emojis/face/生病.png',
];
const STICKER_ANIMAL: readonly string[] = [
  '/wechat-emojis/animal/发抖.png', '/wechat-emojis/animal/猪头.png', '/wechat-emojis/animal/跳跳.png',
  '/wechat-emojis/animal/转圈.png',
];
const STICKER_GESTURE: readonly string[] = [
  '/wechat-emojis/gesture/OK.png', '/wechat-emojis/gesture/胜利.png', '/wechat-emojis/gesture/勾引.png',
  '/wechat-emojis/gesture/握手.png', '/wechat-emojis/gesture/拳头.png', '/wechat-emojis/gesture/弱.png',
  '/wechat-emojis/gesture/合十.png', '/wechat-emojis/gesture/拥抱.png', '/wechat-emojis/gesture/强.png',
  '/wechat-emojis/gesture/抱拳.png',
];
const STICKER_OTHER: readonly string[] = [
  '/wechat-emojis/other/菜刀.png', '/wechat-emojis/other/心碎.png', '/wechat-emojis/other/炸弹.png',
  '/wechat-emojis/other/凋谢.png', '/wechat-emojis/other/便便.png', '/wechat-emojis/other/月亮.png',
  '/wechat-emojis/other/太阳.png', '/wechat-emojis/other/嘴唇.png', '/wechat-emojis/other/爱心.png',
  '/wechat-emojis/other/玫瑰.png', '/wechat-emojis/other/咖啡.png', '/wechat-emojis/other/啤酒.png',
  '/wechat-emojis/other/蛋糕.png',
];
const STICKER_POOL: readonly string[] = [...STICKER_FACE, ...STICKER_ANIMAL, ...STICKER_GESTURE, ...STICKER_OTHER];

/** 从四分类池里随机挑一张表情图（路径都是真实存在的文件） */
function pickSticker(): string {
  return STICKER_POOL[Math.floor(Math.random() * STICKER_POOL.length)];
}

/**
 * 锁遮罩表情包催促：给 pkg 的锁定界面贴一张表情包 + 催促留言。
 * - 网页模式：写进 web-app-lock 的冻结记录（setWebFrozen v6.4 新增 message/sticker 可选
 *   字段，向后兼容；解锁时间/锁定者不变，只催不动锁）——没在冻结状态=没地方贴，如实 ok:false；
 * - 真机模式：调既有 updateLockMessage（{ message, pkg? }）改原生 LockOverlay 拦截窗留言。
 * 返回 text 里带选中的表情路径（AI 能引用）。
 */
export async function pushStickerUrg(pkg: string, text: string): Promise<QToolResult> {
  const p = (pkg ?? '').trim();
  if (!p || !/^[\w.]+$/.test(p)) return { ok: false, text: `包名不合法（${pkg}）` };
  const msg = (text ?? '').trim();
  if (!msg) return { ok: false, text: '催促内容为空（text 不能为空——总得说点什么再贴表情包）' };
  const sticker = pickSticker();

  // 真机模式（原生环境）：改原生锁定遮罩的留言（既有方法，参数 { message, pkg? }）
  const mod = await loadNative();
  if (mod) {
    try {
      const r = await mod.nativeCall<{ ok?: boolean; reason?: string }>('updateLockMessage', { message: msg, pkg: p }, 8000);
      if (r?.ok === true) {
        return {
          ok: true,
          text: `已在真机锁定遮罩上更新催促留言：「${msg}」（配的表情包：${sticker}）`,
          data: { pkg: p, sticker, message: msg },
        };
      }
      return {
        ok: false,
        text: `锁定遮罩留言更新失败：${reasonText(r?.reason)}（选好的表情包：${sticker}）`,
        data: { pkg: p, sticker, message: msg },
      };
    } catch {
      return { ok: false, text: '锁定遮罩留言更新失败：原生桥无响应（超时）', data: { pkg: p, sticker, message: msg } };
    }
  }

  // 网页模式：贴到 web 冻结记录上（没在冻结状态就没地方贴——如实说，不擅自替 AI 锁人）
  try {
    const { getWebFrozen, setWebFrozen } = await import('./web-app-lock');
    const cur = getWebFrozen(p);
    if (!cur) {
      return {
        ok: false,
        text: `「${p}」当前不在冻结锁定状态，表情包没地方贴——先把 TA 锁上（freezeApp/吃醋锁）再催促${SIM_TAG}`,
        data: { pkg: p, sticker },
      };
    }
    // 只贴表情包+留言：解锁时间/锁定者/来源原样保留（催促 ≠ 加刑）
    setWebFrozen(p, cur.unlockAt, cur.charName, cur.src ?? 'jealousy', {
      reason: cur.reason,
      contactId: cur.contactId,
      app: cur.app,
      message: msg,
      sticker,
    });
    return {
      ok: true,
      text: `已在网页锁定界面上贴了表情包催促：${sticker}（留言：「${msg}」；解锁时间不变）${SIM_TAG}`,
      data: { pkg: p, sticker, message: msg, unlockAt: cur.unlockAt },
    };
  } catch {
    return { ok: false, text: '表情包催促写入失败（网页冻结存储异常）', data: { pkg: p, sticker, message: msg } };
  }
}
