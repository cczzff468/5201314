'use client';

/**
 * ============================================================================
 * sync-deleted —— 已删除同步消息登记（v2.5.8 · 机主令「网页上删真机聊天记录删不掉」根修）
 * ============================================================================
 *
 * 问题：真机微信/QQ 的聊天记录每 15s 由同步模块拉取合并进网站聊天界面
 * （im-channel-sync 的 imch- 条目 / weixin-connect 的 wxcloud- 条目 /
 * qq-connect 的网关条目），服务端历史文件里的记录永远都在——网页上长按删除、
 * 多选批量删除后，下一轮同步又原样合并回来（确定性 id 不在当前列表里 = 视为
 * 新增），「删不掉」。
 *
 * 方案：合并前「对账」——本模块持久化登记每个线程里【我们合并过的同步消息 id】
 * （localStorage，跨会话不失忆）。某条登记过的 id 从线程里消失（= 用户删了它），
 * 就永久标为已删除；之后同步再拉到这条（服务端文件里它还在）直接跳过，不再
 * 复活。线程里新出现的 id（真机上的新消息）不受影响，照常合并。
 *
 * 三处合并点共用：im-channel-sync / weixin-connect.pullWxCloudHistory /
 * qq-connect.pullQqCloudHistory。
 */

const LS_KEY = 'im-sync-seen-v1';
/** 每线程登记上限（环形裁剪，防 localStorage 无限膨胀） */
const CAP = 600;

interface Registry {
  /** threadKey → 该线程里已合并过的同步消息 id 列表 */
  seen: Record<string, string[]>;
  /** threadKey → 已被用户删除的同步消息 id 列表（跳过不再合并） */
  deleted: Record<string, string[]>;
}

function load(): Registry {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return { seen: {}, deleted: {} };
    const j = JSON.parse(raw) as Partial<Registry>;
    return { seen: j.seen && typeof j.seen === 'object' ? j.seen : {}, deleted: j.deleted && typeof j.deleted === 'object' ? j.deleted : {} };
  } catch {
    return { seen: {}, deleted: {} };
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function save(r: Registry): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(r));
  } catch {
    /* 隐私模式/满载：本次登记丢失，下一轮对账重来（删除保护退化为旧行为） */
  }
}

/** 裁剪到 CAP（保留最新） */
function cap(list: string[]): string[] {
  return list.length > CAP ? list.slice(-CAP) : list;
}

/**
 * 合并前对账：登记过的同步 id 现在不在 curSyncIds 里 = 用户删了它 → 记入已删除。
 * 返回该线程当前的【已删除 id 集合】（合并时跳过用）。
 */
export function reconcileSyncSeen(threadKey: string, curSyncIds: Set<string>): Set<string> {
  const r = load();
  const seen = r.seen[threadKey] ?? [];
  const deleted = r.deleted[threadKey] ?? [];
  if (seen.length) {
    const delSet = new Set(deleted);
    let changed = false;
    for (const id of seen) {
      if (!curSyncIds.has(id) && !delSet.has(id)) {
        delSet.add(id);
        deleted.push(id);
        changed = true;
      }
    }
    if (changed) {
      r.deleted[threadKey] = cap(deleted);
      save(r);
    }
  }
  return new Set(r.deleted[threadKey] ?? []);
}

/**
 * 合并成功后登记本轮见过的同步 id（下一轮对账用：它们消失 = 被用户删除）。
 */
export function noteSyncSeen(threadKey: string, ids: string[]): void {
  if (!ids.length) return;
  const r = load();
  const seen = new Set(r.seen[threadKey] ?? []);
  for (const id of ids) seen.add(id);
  r.seen[threadKey] = cap(Array.from(seen));
  save(r);
}
