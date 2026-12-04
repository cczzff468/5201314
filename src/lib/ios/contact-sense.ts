'use client';

/**
 * 联系人级感知隔离（v6.5 contact-sense → v7 sense-refactor 全量扩展）。
 *
 * 机主令演进：
 * - v6.5：感知按联系人三档隔离（full / report / off）——A 角色（谢予安）不该知道
 *   你切去和B角色聊天；各角色的感知权限独立。
 * - v7（本轮）：「应用感知与隐私」整块从全局设置迁入聊天设置（按联系人独立一份）：
 *   总开关 / 黑名单 / 截屏偷窥 / 查岗频次 / 播报策略。三档 radio UI 下线（总开关
 *   一开一关即覆盖 off↔非off；「只播报不查岗」由 查岗频次=关 表达）——数据层
 *   sense 三档保留（full/report 语义由其他开关组合表达，旧存量平滑兼容）。
 * - v7 黑名单内容分级（机主令原文）：加入了黑名单的 APP 只记录「打开了什么应用」，
 *   绝不读取应用内的内容；没加入的 APP 可以读取应用的内容（截图+识图+裁剪取证）。
 *   黑名单判定改为「按联系人」（全局默认名单 + 本联系人增补 − 本联系人移除）。
 * - v7 钝感系数/加急窗口等参数 UI 全部下线，人设驱动（系统内部固定钝感 0.3、
 *   加急度由 AI 决策输出 urgency 字段）。
 *
 * 互斥铁律（A 不该知道 B 的存在）：B 会话内的聊天内容永不进入 A 的上下文——
 * 由记忆层按 contactId 一一隔离（mem-frag:{cid} 等存储键）天然保证；感知事件层
 * 由 app-awareness.buildAppAwarenessBlockForContact 按「通讯 App 事件只对通道匹配的
 * 联系人可见」规则保证。
 *
 * 存储：localStorage `contact-sense-cfg-v1` = { [contactId]: ContactSenseCfg }。
 * 每次现场读（同步 localStorage，小对象零压力）。全局黑名单基线直接读
 * `app-awareness-privacy` 同一 JSON（不 import app-awareness——它静态依赖本模块，
 * 反向 import 会成环；出厂基线走共享叶子模块 privacy-constants）。
 */

import { DEFAULT_BLACKLIST } from './privacy-constants';

export type ContactSenseLevel = 'full' | 'report' | 'off';

/** v7 播报策略（「我打开了xx」气泡的出话口径；AI 是否接话由 AI 自决） */
export type ContactReportPolicy = 'all' | 'merged' | 'off';

/** v7 联系人级查岗频次档位（'inherit'=跟随全局默认；其余同全局档位语义） */
export type ContactWatchTier = 'inherit' | 'off' | '10' | '20' | '30' | '60' | 'custom';

export interface ContactSenseCfg {
  /** 感知档位（默认 full；off=零感知——总开关关） */
  sense: ContactSenseLevel;
  /** 关总开关前的档位记忆（再开时恢复，不丢用户原选择） */
  prevSense?: ContactSenseLevel;
  /** v7 联系人级黑名单增补（叠加在全局基线之上；这些 App 对本联系人只记打开、绝不读内容） */
  blacklistAdd: string[];
  /** v7 从全局基线里移除（本联系人可读取这些 App 的屏幕内容） */
  blacklistRemove: string[];
  /** v7 截屏偷窥（undefined=继承全局 peekEnabled） */
  peek?: boolean;
  /** v7 查岗频次（undefined/'inherit'=继承全局 watchTier） */
  watchTier?: ContactWatchTier;
  /** v7 自定义查岗间隔分钟（watchTier='custom' 时用；缺省跟随全局） */
  watchMin?: number;
  /** v7 播报策略（默认 merged：同App3分钟去重+30秒风暴收口） */
  reportPolicy?: ContactReportPolicy;
}

const KEY = 'contact-sense-cfg-v1';
/** 全局黑名单基线的存储键（与 app-awareness.readPrivacy 同源；直读防 import 环） */
const GLOBAL_PRIVACY_KEY = 'app-awareness-privacy';

function isValidLevel(v: unknown): v is ContactSenseLevel {
  return v === 'full' || v === 'report' || v === 'off';
}

function isValidReportPolicy(v: unknown): v is ContactReportPolicy {
  return v === 'all' || v === 'merged' || v === 'off';
}

function isValidWatchTier(v: unknown): v is ContactWatchTier {
  return v === 'inherit' || v === 'off' || v === '10' || v === '20' || v === '30' || v === '60' || v === 'custom';
}

function normPkg(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const p = v.trim().toLowerCase();
  return p && /^[\w.]+$/.test(p) ? p : null;
}

function strArr(v: unknown, cap = 60): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const p = normPkg(x);
    if (p && !out.includes(p) && out.length < cap) out.push(p);
  }
  return out;
}

/** 全表读（原始 map；无/坏数据 → 空表） */
function readAll(): Record<string, ContactSenseCfg> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Record<string, unknown>;
    if (p && typeof p === 'object') return p as Record<string, ContactSenseCfg>;
  } catch {
    /* 坏数据静默回落默认 */
  }
  return {};
}

/** 读取某联系人的感知配置（未配置/数据损坏 → 默认 full + 空黑名单，绝不因坏数据关掉既有体验） */
export function getContactSense(contactId: string): ContactSenseCfg {
  if (typeof window === 'undefined' || !contactId) return { sense: 'full', blacklistAdd: [], blacklistRemove: [] };
  const row = readAll()[contactId];
  if (row && typeof row === 'object') {
    const sense = isValidLevel(row.sense) ? row.sense : 'full';
    return {
      sense,
      prevSense: isValidLevel(row.prevSense) ? row.prevSense : undefined,
      blacklistAdd: strArr(row.blacklistAdd),
      blacklistRemove: strArr(row.blacklistRemove),
      peek: typeof row.peek === 'boolean' ? row.peek : undefined,
      watchTier: isValidWatchTier(row.watchTier) ? row.watchTier : undefined,
      watchMin: typeof row.watchMin === 'number' && Number.isFinite(row.watchMin) ? Math.max(5, Math.min(120, Math.round(row.watchMin))) : undefined,
      reportPolicy: isValidReportPolicy(row.reportPolicy) ? row.reportPolicy : undefined,
    };
  }
  return { sense: 'full', blacklistAdd: [], blacklistRemove: [] };
}

/** 写入（局部 patch 合并；返回写入后的配置） */
export function setContactSense(contactId: string, cfg: Partial<ContactSenseCfg>): ContactSenseCfg {
  if (typeof window === 'undefined' || !contactId) return getContactSense(contactId);
  try {
    const p = readAll();
    const cur = getContactSense(contactId);
    const next: ContactSenseCfg = {
      ...cur,
      ...cfg,
      sense: isValidLevel(cfg.sense ?? cur.sense) ? (cfg.sense ?? cur.sense) : 'full',
      blacklistAdd: strArr([...cur.blacklistAdd, ...(cfg.blacklistAdd ?? [])]),
      blacklistRemove: strArr([...cur.blacklistRemove, ...(cfg.blacklistRemove ?? [])]),
    };
    if (cfg.blacklistAdd) next.blacklistAdd = strArr(cfg.blacklistAdd);
    if (cfg.blacklistRemove) next.blacklistRemove = strArr(cfg.blacklistRemove);
    p[contactId] = next;
    window.localStorage.setItem(KEY, JSON.stringify(p));
    return next;
  } catch {
    /* 写失败：本次会话内 getContactSense 仍回落默认，用户重试即可 */
  }
  return getContactSense(contactId);
}

/* ---------------- v7 总开关（驱动全局采集总闸） ---------------- */

/** 是否还有任何联系人开着感知（总开关全关 → 采集总闸一并关：停采集+清缓存） */
export function anyContactSenseOn(): boolean {
  const all = readAll();
  for (const id of Object.keys(all)) {
    const lv = (all[id] as { sense?: unknown })?.sense;
    if (lv === 'full' || lv === 'report' || (lv === undefined && Object.keys(all[id] ?? {}).length > 0)) return true;
  }
  return false;
}

/**
 * v7 联系人总开关（聊天设置 › 感知设置 › 应用感知卡）：
 * - 开：恢复关之前的档位（默认 full）+ 打开全局采集总闸（setPrivacyMaster(true)
 *   动态 import 防环——app-awareness 静态依赖本模块）；
 * - 关：sense→off；若全体联系人都关 → 采集总闸一并关（停采集+停上报+清缓存，
 *   旧「两级隐私开关」总闸语义原样保留，只是入口从全局设置迁到了每个联系人）。
 */
export function setContactSenseOn(contactId: string, on: boolean): void {
  if (typeof window === 'undefined' || !contactId) return;
  try {
    if (on) {
      const cur = getContactSense(contactId);
      const restore: ContactSenseLevel = isValidLevel(cur.prevSense) && cur.prevSense !== 'off' ? cur.prevSense : 'full';
      setContactSense(contactId, { sense: restore, prevSense: undefined });
      void import('./app-awareness')
        .then((m) => m.setPrivacyMaster(true))
        .catch(() => null);
    } else {
      const cur = getContactSense(contactId);
      setContactSense(contactId, { sense: 'off', prevSense: cur.sense !== 'off' ? cur.sense : cur.prevSense });
      if (!anyContactSenseOn()) {
        void import('./app-awareness')
          .then((m) => m.setPrivacyMaster(false))
          .catch(() => null);
      }
    }
  } catch {
    /* 静默（UI 层下次读回真实状态） */
  }
}

/** 该联系人是否有查岗权（full 才有——report/off 一律不查岗） */
export function isWatchAllowedForContact(contactId: string): boolean {
  return getContactSense(contactId).sense === 'full';
}

/** 该联系人是否有感知权（注入上下文 + 聊天界面播报；off = 零感知） */
export function isSenseVisibleForContact(contactId: string): boolean {
  const s = getContactSense(contactId).sense;
  return s === 'full' || s === 'report';
}

/* ---------------- v7 黑名单内容分级（按联系人） ---------------- */

/** 全局黑名单基线（直读 app-awareness 同一 localStorage 键，防 import 环；
 *  键不存在时回落 DEFAULT_BLACKLIST（与 app-awareness.readPrivacy 的出厂口径一致，
 *  v7 修复：直读缺省返回空导致「黑名单内容分级」基线两边不一致的隐患） */
function globalBlacklistBase(): string[] {
  if (typeof window === 'undefined') return [...DEFAULT_BLACKLIST];
  try {
    const raw = window.localStorage.getItem(GLOBAL_PRIVACY_KEY);
    if (raw) {
      const p = JSON.parse(raw) as { blacklist?: unknown };
      if (Array.isArray(p?.blacklist)) return strArr(p.blacklist);
      // 有存储但无黑名单字段（异常数据）→ 回落出厂基线
    }
  } catch {
    /* 静默回落出厂基线 */
  }
  return [...DEFAULT_BLACKLIST];
}

/** 本联系人的生效黑名单（全局基线 + 增补 − 移除；比较一律大小写不敏感——
 *  DEFAULT_BLACKLIST 存原大小写（如 AlipayGphone），而增删记录经 normPkg 已归小写） */
export function contactBlacklistOf(contactId: string): string[] {
  const cfg = getContactSense(contactId);
  const removes = new Set(cfg.blacklistRemove.map((p) => p.toLowerCase()));
  const base = globalBlacklistBase().filter((p) => !removes.has(p.toLowerCase()));
  const baseLower = new Set(base.map((p) => p.toLowerCase()));
  const adds = cfg.blacklistAdd.filter((p) => !baseLower.has(p.toLowerCase()));
  return [...base, ...adds];
}

/**
 * v7 内容分级铁律（peek/截图/识图取证的门禁）：
 * 黑名单内 App——只记录「打开了什么应用」，绝不读取应用内的内容；
 * 黑名单外 App——可以截图并读取可见内容（裁剪关键句发图质问）。比较大小写不敏感。
 */
export function isContentReadableForContact(pkg: string, contactId: string): boolean {
  const norm = (pkg ?? '').trim().toLowerCase();
  if (!norm) return false;
  return !contactBlacklistOf(contactId).some((b) => b.toLowerCase() === norm);
}

/** v7 生效截屏偷窥（联系人级覆盖 ?? 全局 peekEnabled） */
export function effectivePeekFor(contactId: string, globalPeek: boolean): boolean {
  const cfg = getContactSense(contactId);
  return typeof cfg.peek === 'boolean' ? cfg.peek : globalPeek;
}

/** v7 生效查岗频次（联系人级覆盖 ?? 全局档位；返回 null=inherit） */
export function contactWatchOverride(
  contactId: string,
): { tier: Exclude<ContactWatchTier, 'inherit'>; watchMin: number } | null {
  const cfg = getContactSense(contactId);
  if (!cfg.watchTier || cfg.watchTier === 'inherit') return null;
  return {
    tier: cfg.watchTier,
    watchMin: typeof cfg.watchMin === 'number' ? cfg.watchMin : 15,
  };
}

/** v7 播报策略（默认 merged：同App3分钟去重+风暴收口） */
export function reportPolicyOf(contactId: string): ContactReportPolicy {
  const cfg = getContactSense(contactId);
  return cfg.reportPolicy ?? 'merged';
}

/** 联系人档位的中文标签（兼容旧引用/测试） */
export function contactSenseLabel(contactId: string): string {
  const s = getContactSense(contactId).sense;
  return s === 'full' ? '全感知 + 查岗' : s === 'report' ? '只播报，不查岗' : '零感知';
}

// ---------------- dev 测试钩子 ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __contactSenseTest?: unknown };
  w.__contactSenseTest = {
    getContactSense,
    setContactSense,
    setContactSenseOn,
    isWatchAllowedForContact,
    contactBlacklistOf,
    isContentReadableForContact,
    effectivePeekFor,
    reportPolicyOf,
    contactWatchOverride,
  };
}
