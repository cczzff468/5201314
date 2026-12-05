'use client';

/**
 * 联系人自定义分组（v4.8.1 机主令「在QQ和微信联系人界面添加一个分组，可以自定义分组」）：
 * QQ「联系人 › 分组」与微信「通讯录」共用同一套分组数据结构（按 app 分命名空间隔离——
 * QQ 的分组与微信的分组各自独立，跟各自的好友名单对齐）。
 *
 * 存储（idb-kv：内存同步读 + IndexedDB 持久化，与聊天记录同模式）：
 * - 键 `contact-groups:${app}`：{ groups: [{id, name, order, createdAt}], assignments: {contactId → groupId} }
 * - 分组本体：新建/重命名/删除；order 恒增（新分组排最后）；
 * - 成员归属：联系人 → 分组多对一映射；删除分组时成员自动移出（回到默认「我的好友」/字母列表区）。
 *
 * 事件（跨实例同步）：任何变更后派发 `contact-groups-changed` CustomEvent——同一页可能挂着
 * 多个消费实例（QQ/微信各自的分组区），监听重读即可全量一致。
 */

import { kvGet, kvSet } from './idb-kv';

export type ContactGroupApp = 'qq' | 'wx';

/** 自定义分组本体 */
export interface CustomContactGroup {
  id: string;
  name: string;
  /** 排序权重（创建时刻；新分组恒排最后） */
  order: number;
  createdAt: number;
}

/** 分组存储（groups + 成员映射） */
export interface ContactGroupStore {
  groups: CustomContactGroup[];
  /** 联系人 id → 分组 id（未分配 = 不在键里） */
  assignments: Record<string, string>;
  /** v4.9.1 默认标签已播种标记（true = 不再重复播种；删掉的默认标签不会复活） */
  seeded?: boolean;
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
    return { groups, assignments, seeded: r.seeded === true };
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

/** v4.9.1 默认标签（机主令：默认标签有「全部/好友/工作/群聊/服务号」；可删，删后不复活） */
export const DEFAULT_TAG_NAMES = ['全部', '好友', '工作', '群聊', '服务号'] as const;

/**
 * 播种默认标签（幂等；每个 app 命名空间只播一次）：
 * - 首次（store 无 seeded 标记）补齐缺失的默认标签，order 用 1~5 —— 恒小于任何
 *   自建分组的 Date.now()，默认标签永远排在自建前面；
 * - 已播种后用户删掉默认标签 → seeded 已置位，不会复活；
 * - 由分组/标签 UI 挂载时调用（渲染期 loadContactGroups 保持纯读）。 */
export function ensureDefaultTags(app: ContactGroupApp): void {
  let store: ContactGroupStore;
  try {
    store = loadContactGroups(app);
  } catch {
    return;
  }
  if (store.seeded) return;
  DEFAULT_TAG_NAMES.forEach((name, i) => {
    if (store.groups.some((g) => g.name === name)) return;
    store.groups.push({ id: genId(), name, order: i + 1, createdAt: Date.now() });
  });
  store.seeded = true;
  persist(app, store);
}

/** 新建分组（重名不拦——QQ/微信原生分组也允许同名，靠 id 区分）；名字钳 1~12 字 */
export function createContactGroup(app: ContactGroupApp, nameRaw: string): CustomContactGroup | null {
  const name = nameRaw.trim().slice(0, 12);
  if (!name) return null;
  const store = loadContactGroups(app);
  const g: CustomContactGroup = { id: genId(), name, order: Date.now(), createdAt: Date.now() };
  store.groups.push(g);
  persist(app, store);
  return g;
}

/** 重命名分组（不存在/空名静默失败返回 false） */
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

/** 删除分组（成员自动移出：assignment 清空，联系人回到默认区） */
export function deleteContactGroup(app: ContactGroupApp, groupId: string): boolean {
  const store = loadContactGroups(app);
  if (!store.groups.some((x) => x.id === groupId)) return false;
  store.groups = store.groups.filter((x) => x.id !== groupId);
  for (const cid of Object.keys(store.assignments)) {
    if (store.assignments[cid] === groupId) delete store.assignments[cid];
  }
  persist(app, store);
  return true;
}

/** 设置联系人所属分组（groupId=null = 移出分组） */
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

/** 批量设置（成员管理 sheet 保存用：把整组名单一次性写入） */
export function setGroupMembers(app: ContactGroupApp, groupId: string, memberIds: string[]): void {
  const store = loadContactGroups(app);
  if (!store.groups.some((x) => x.id === groupId)) return;
  const set = new Set(memberIds);
  for (const cid of Object.keys(store.assignments)) {
    if (store.assignments[cid] === groupId && !set.has(cid)) delete store.assignments[cid];
  }
  for (const cid of set) store.assignments[cid] = groupId;
  persist(app, store);
}

/** 分组按 order 升序 */
export function orderedGroups(app: ContactGroupApp): CustomContactGroup[] {
  return loadContactGroups(app).groups.slice().sort((a, b) => a.order - b.order);
}

/** 某分组的成员 id 列表 */
export function memberIdsOf(app: ContactGroupApp, groupId: string): string[] {
  const store = loadContactGroups(app);
  return Object.keys(store.assignments).filter((cid) => store.assignments[cid] === groupId);
}

/** 订阅变更（返回退订函数；挂载实例重读用） */
export function onContactGroupsChanged(cb: () => void): () => void {
  window.addEventListener(CHANGED_EVENT, cb as EventListener);
  return () => window.removeEventListener(CHANGED_EVENT, cb as EventListener);
}

/** 请求打开「新建分组」弹层（微信「标签」行等外部入口触发；分组区监听） */
export function requestCreateContactGroup(app: ContactGroupApp): void {
  try {
    window.dispatchEvent(new CustomEvent('contact-groups-create-req', { detail: { app } }));
  } catch {
    /* 静默 */
  }
}
