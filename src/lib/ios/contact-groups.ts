'use client';

/**
 * 联系人标签库（v4.8.1 首建自定义分组 → v4.9.1 播种默认标签 → v4.9.3 定稿，机主令）：
 * QQ「联系人 › 标签」与微信「通讯录 › 标签」共用同一套数据结构（按 app 分命名空间隔离——
 * QQ 的标签与微信的标签各自独立，跟各自的好友名单对齐）。
 *
 * v4.9.3（机主令「QQ/微信联系人自定义分组删除，微信内置五个标签 全部/好友/工作/群聊/服务号，可以改名字」）：
 * - 自定义分组/自建标签整组删除：不再支持新建/删除标签，存储里遗留的自建标签由
 *   ensureBuiltinTags 迁移时清除（成员归属一并清掉）；
 * - 标签库固定为五个内置标签（全部/好友/工作/群聊/服务号），可改名、不可删；
 * - 内置标签语义键 kind（all/friends/work/groups/officials）随分组落库——改名/重建都不再
 *   依赖 order 推断，彻底修掉「联系人打了工作标签、液态/iOS 分类标签栏『工作』却显示
 *   该分类下暂无会话」的错位（v4.9.2 用 order 1~5 推断，被同名自建标签顶掉或删掉默认
 *   标签后推断失准）。
 *
 * 存储（idb-kv：内存同步读 + IndexedDB 持久化，与聊天记录同模式）：
 * - 键 `contact-groups:${app}`：{ groups: [{id, name, order, kind, createdAt}], assignments: {contactId → groupId} }
 * - 分组本体：五个内置标签 order 恒为 1~5（全部/好友/工作/群聊/服务号），只可改名；
 * - 成员归属：联系人 → 标签多对一映射；单人单标签（换标签自动替换）。
 *
 * 事件（跨实例同步）：任何变更后派发 `contact-groups-changed` CustomEvent——同一页可能挂着
 * 多个消费实例（QQ/微信各自的标签区 + 微信分类标签栏），监听重读即可全量一致。
 */

import { kvGet, kvSet } from './idb-kv';

export type ContactGroupApp = 'qq' | 'wx';

/** 内置标签语义键（稳定标识：改名不变语义，分类标签栏据此过滤） */
export type BuiltinTagKind = 'all' | 'friends' | 'work' | 'groups' | 'officials';

/** 五个内置标签的固定顺序（order 1~5） */
export const BUILTIN_TAG_KINDS: BuiltinTagKind[] = ['all', 'friends', 'work', 'groups', 'officials'];

/** 五个内置标签的默认名（可整体改名；改名只改显示文字，语义键不变） */
export const BUILTIN_TAG_DEFAULT_NAMES: Record<BuiltinTagKind, string> = {
  all: '全部',
  friends: '好友',
  work: '工作',
  groups: '群聊',
  officials: '服务号',
};

/** 分组本体 */
export interface CustomContactGroup {
  id: string;
  name: string;
  /** 排序权重（内置标签恒 1~5） */
  order: number;
  /** v4.9.3 内置标签语义键（自建标签无此字段——已随自定义分组一并删除） */
  kind?: BuiltinTagKind;
  createdAt: number;
}

/** 分组存储（groups + 成员映射） */
export interface ContactGroupStore {
  groups: CustomContactGroup[];
  /** 联系人 id → 分组 id（未分配 = 不在键里） */
  assignments: Record<string, string>;
}

const CHANGED_EVENT = 'contact-groups-changed';

function keyOf(app: ContactGroupApp): string {
  return `contact-groups:${app}`;
}

function emptyStore(): ContactGroupStore {
  return { groups: [], assignments: {} };
}

/** 读全量存储（损坏/缺失回落空表） */
export function loadContactGroups(app: ContactGroupApp): ContactGroupStore {
  try {
    const raw = kvGet<unknown>(keyOf(app));
    if (!raw || typeof raw !== 'object') return emptyStore();
    const r = raw as Partial<ContactGroupStore>;
    const groups = Array.isArray(r.groups)
      ? r.groups.filter(
          (g): g is CustomContactGroup =>
            Boolean(g) && typeof g === 'object' && typeof g.id === 'string' && typeof g.name === 'string',
        )
      : [];
    const assignments: Record<string, string> = {};
    if (r.assignments && typeof r.assignments === 'object') {
      for (const [cid, gid] of Object.entries(r.assignments as Record<string, unknown>)) {
        // 只保留指向存在分组的映射（防孤儿键）
        if (typeof gid === 'string' && groups.some((g) => g.id === gid)) assignments[cid] = gid;
      }
    }
    return { groups, assignments };
  } catch {
    return emptyStore();
  }
}

function persist(app: ContactGroupApp, store: ContactGroupStore): void {
  kvSet(keyOf(app), store);
  try {
    window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { app } }));
  } catch {
    /* 派发失败静默（存储已生效，监听方下次挂载重读） */
  }
}

/** 生成短 id（时间基 + 随机） */
function genId(): string {
  return `cg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 识别分组的内置语义键：优先读落库的 kind 字段（v4.9.3 起）；旧库（v4.9.1~v4.9.2 写入、
 * 无 kind）按 order 1~5 兜底推断——迁移（ensureBuiltinTags）落库后即全部带上 kind。
 */
export function builtinTagKindOf(g: CustomContactGroup): BuiltinTagKind | null {
  if (g.kind && (BUILTIN_TAG_KINDS as string[]).includes(g.kind)) return g.kind;
  // 旧库兜底：v4.9.1/2 播种的默认标签 order 恒为 1~5
  if (g.order === 1) return 'all';
  if (g.order === 2) return 'friends';
  if (g.order === 3) return 'work';
  if (g.order === 4) return 'groups';
  if (g.order === 5) return 'officials';
  return null;
}

/**
 * 内置标签守恒 + 自建标签清除（幂等；挂载时调用，渲染期 loadContactGroups 保持纯读）：
 * - 每个语义键恰好一个内置标签：已有（kind 或旧库 order 认出）→ 保留 id/改名/成员归属，
 *   只补写 kind 与规范 order；缺失 → 按默认名新建（v4.9.1/2 曾允许删默认标签，现在五个恒在）；
 * - 同名自建标签收编：曾用 v4.8.1 自建过「工作」等同名标签 → 直接升级为对应内置标签
 *   （id、改名、成员归属全部保留——打过这些标签的联系人立刻出现在对应分类下）；
 * - 其余自建标签（v4.9.3 机主令「自定义分组删除」）全部移除，指向它们的成员归属一并清掉；
 * - 内容无变化时不落盘（不派发事件，防多实例挂载时互相触发写循环）。
 */
export function ensureBuiltinTags(app: ContactGroupApp): void {
  let store: ContactGroupStore;
  try {
    store = loadContactGroups(app);
  } catch {
    return;
  }
  const adopted = new Map<BuiltinTagKind, CustomContactGroup>();
  // 1) 先收编已存在的内置标签（kind 字段或旧库 order 1~5 认出）
  for (const g of store.groups) {
    const kind = builtinTagKindOf(g);
    if (kind && !adopted.has(kind)) adopted.set(kind, g);
  }
  // 2) 缺失的语义键：同名自建标签收编（保 id/改名/成员），否则按默认名新建
  const finalGroups: CustomContactGroup[] = BUILTIN_TAG_KINDS.map((kind, i) => {
    const hit = adopted.get(kind);
    if (hit) return { ...hit, kind, order: i + 1 };
    const sameName = store.groups.find((g) => !builtinTagKindOf(g) && g.name === BUILTIN_TAG_DEFAULT_NAMES[kind]);
    if (sameName) return { ...sameName, kind, order: i + 1 };
    return { id: genId(), name: BUILTIN_TAG_DEFAULT_NAMES[kind], order: i + 1, kind, createdAt: Date.now() };
  });
  // 3) 成员归属：只保留指向五个内置标签的（自建标签的归属随标签一起删除）
  const validIds = new Set(finalGroups.map((g) => g.id));
  const finalAssignments: Record<string, string> = {};
  for (const [cid, gid] of Object.entries(store.assignments)) {
    if (validIds.has(gid)) finalAssignments[cid] = gid;
  }
  const next: ContactGroupStore = { groups: finalGroups, assignments: finalAssignments };
  if (JSON.stringify(next) === JSON.stringify({ groups: store.groups, assignments: store.assignments })) return;
  persist(app, next);
}

/** 重命名分组（内置标签可改名；不存在/空名静默失败返回 false）；名字钳 1~12 字 */
export function renameContactGroup(app: ContactGroupApp, groupId: string, nameRaw: string): boolean {
  const name = nameRaw.trim().slice(0, 12);
  if (!name) return false;
  const store = loadContactGroups(app);
  const g = store.groups.find((x) => x.id === groupId);
  if (!g) return false;
  g.name = name;
  persist(app, store);
  return true;
}

/**
 * 清空某 App 的整个标签库（标签 + 成员归属一并清掉；幂等，已在空库时不落盘不派发）。
 * v4.9.5 机主令「QQ 标签功能删除」：QQ 挂载时调用——五个内置标签与残留归属全部清除，
 * 存储回到空表（微信侧不受影响，仍走 ensureBuiltinTags('wx')）。
 */
export function clearContactGroups(app: ContactGroupApp): void {
  let store: ContactGroupStore;
  try {
    store = loadContactGroups(app);
  } catch {
    return;
  }
  if (store.groups.length === 0 && Object.keys(store.assignments).length === 0) return;
  persist(app, emptyStore());
}

/** 设置联系人所属标签（groupId=null = 移出标签；单人单标签，换标签自动替换） */
export function assignContactGroup(app: ContactGroupApp, contactId: string, groupId: string | null): void {
  const store = loadContactGroups(app);
  if (groupId === null) {
    delete store.assignments[contactId];
  } else {
    if (!store.groups.some((x) => x.id === groupId)) return;
    store.assignments[contactId] = groupId;
  }
  persist(app, store);
}

/** 订阅变更（返回退订函数；挂载实例重读用） */
export function onContactGroupsChanged(cb: () => void): () => void {
  window.addEventListener(CHANGED_EVENT, cb as EventListener);
  return () => window.removeEventListener(CHANGED_EVENT, cb as EventListener);
}
