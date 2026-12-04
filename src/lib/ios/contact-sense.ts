'use client';

/**
 * 联系人级感知隔离（v6.5 contact-sense）。
 *
 * 机主令：机主有多个 AI 联系人（或多个角色/多个会话）——「感知你正在用什么 App」的
 * 数据不能让所有联系人都知道。A 角色（谢予安）不该知道你切去和B角色聊天；各角色的
 * 感知权限独立：
 * - full：全感知 + 查岗（该联系人看得到你的 App 动向，且吃醋/查岗链对其生效）；
 * - report：只播报不查岗（看得到动向、聊天里会有「我打开了xx」播报，但绝不查岗质问）；
 * - off：零感知（对这个联系人，你的手机动向完全不存在——不注入、不播报、不查岗）。
 *
 * 与两级隐私开关的关系（叠加不替代）：
 * - app-awareness 总开关（privacy master）仍是隐私总闸：总闸关 = 全体联系人零感知；
 * - 黑名单应用事件在源头就被丢弃，任何联系人都看不到；
 * - 本模块是第三级：在总闸之上按联系人分粒度（默认 full——未配置的联系人行为与
 *   旧版完全一致，向后兼容）。
 *
 * 互斥铁律（A 不该知道 B 的存在）：B 会话内的聊天内容永不进入 A 的上下文——
 * 这由记忆层按 contactId 一一隔离（mem-frag:{cid} 等存储键）天然保证；感知事件层
 * 由 app-awareness.buildAppAwarenessBlockForContact 按「通讯 App 事件只对通道匹配的
 * 联系人可见」规则保证（你在微信里和B聊，QQ上的A连「打开了微信」都看不到）。
 *
 * 存储：localStorage `contact-sense-cfg-v1` = { [contactId]: ContactSenseCfg }。
 * 每次现场读（同步 localStorage，小对象零压力——与 getJealousyConfig 同口径，
 * 保证双实例/热更新下读到的一定是最新值）。
 */

export type ContactSenseLevel = 'full' | 'report' | 'off';

export interface ContactSenseCfg {
  /** 感知档位（默认 full：与旧版行为一致） */
  sense: ContactSenseLevel;
}

const KEY = 'contact-sense-cfg-v1';

function isValidLevel(v: unknown): v is ContactSenseLevel {
  return v === 'full' || v === 'report' || v === 'off';
}

/** 读取某联系人的感知配置（未配置/数据损坏 → 默认 full，绝不因坏数据关掉既有体验） */
export function getContactSense(contactId: string): ContactSenseCfg {
  if (typeof window === 'undefined' || !contactId) return { sense: 'full' };
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { sense: 'full' };
    const p = JSON.parse(raw) as Record<string, unknown>;
    const row = p?.[contactId];
    if (row && typeof row === 'object') {
      const sense = (row as Record<string, unknown>).sense;
      if (isValidLevel(sense)) return { sense };
    }
  } catch {
    /* 坏数据静默回落默认 */
  }
  return { sense: 'full' };
}

/** 写入（局部 patch；返回写入后的配置） */
export function setContactSense(contactId: string, cfg: ContactSenseCfg): ContactSenseCfg {
  if (typeof window === 'undefined' || !contactId) return cfg;
  try {
    const raw = window.localStorage.getItem(KEY);
    const p = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    if (p && typeof p === 'object') {
      p[contactId] = { sense: isValidLevel(cfg.sense) ? cfg.sense : 'full' };
      window.localStorage.setItem(KEY, JSON.stringify(p));
    }
  } catch {
    /* 写失败：本次会话内 getContactSense 仍回落默认（full），用户重试即可 */
  }
  return getContactSense(contactId);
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

/** 联系人档位的中文标签（设置页/测试用） */
export function contactSenseLabel(contactId: string): string {
  const s = getContactSense(contactId).sense;
  return s === 'full' ? '全感知 + 查岗' : s === 'report' ? '只播报，不查岗' : '零感知';
}

// ---------------- dev 测试钩子 ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __contactSenseTest?: unknown };
  w.__contactSenseTest = { getContactSense, setContactSense, isWatchAllowedForContact };
}
