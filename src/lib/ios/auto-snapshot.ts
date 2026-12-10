'use client';

/**
 * v2.4.45 本地静默自动快照（「全系统稳定性·数据绝对安全」阶段机主令）：
 *
 * 与云备份（cloud-backup.ts，需用户部署 Supabase + 手动开自动备份开关）互补的
 * **零依赖保底层**：不需要任何云端凭证，周期性把核心小数据仓快照进本机独立
 * IndexedDB 库（ios-phone-autosnap）——无论 App 怎么热更/覆盖安装，主库
 * ios-phone-db 意外损坏/升级丢数据时，最近快照永远还在本机。
 *
 * 采集范围（小数据仓全量；照片/录音/音乐/铃声四个大二进制仓不入——体积爆炸无意义，
 * 它们由云备份与全量导出覆盖）：chat-sessions / chat-messages / contacts / notes /
 * events / reminders / alarms / call-logs / voicemails / cities / albums /
 * visionDecisions / settings / kv。
 *
 * 触发：①每 10 分钟轮询 ②visibilitychange 退后台（机主最可能关 App 的时机），
 * 两路都 ≥10 分钟节流；执行全程静默（失败只 console.warn，绝不打扰机主）。
 * 保留最近 5 份快照（更早的自动清理，防磁盘膨胀）；快照为纯 JSON 字符串
 * （Blob 记录跳过——恢复时以聊天文本为准，比丢整库强）。
 *
 * 与恢复：文件 App › 储存空间 › 备份与恢复 的全量导出/云端恢复是第一公民；
 * 本快照是最后防线（数据急救用：IDB 打开主库后按需人工捞回，不提供一键 UI——
 * 防止用户误把旧快照覆盖新数据）。
 */

import { localDB, type IOSStoreName } from './db';
import { APP_VERSION } from '@/lib/app-version';

/** 快照采集的仓（小数据全量；二进制仓不入） */
const SNAP_STORES: readonly IOSStoreName[] = [
  'chat-sessions',
  'chat-messages',
  'contacts',
  'notes',
  'events',
  'reminders',
  'alarms',
  'call-logs',
  'voicemails',
  'cities',
  'albums',
  'visionDecisions',
  'settings',
  'kv',
] as const;

/** 快照独立库（与主库 ios-phone-db 分离：主库升级/损坏不影响快照，反之亦然） */
const SNAP_DB_NAME = 'ios-phone-autosnap';
const SNAP_STORE = 'snapshots';
/** 保留份数（更早自动清理） */
const SNAP_KEEP = 5;
/** 最小间隔（两路触发共用节流） */
const SNAP_MIN_INTERVAL_MS = 10 * 60_000;

interface SnapRecord {
  at: number;
  version: string;
  stores: Record<string, unknown[]>;
  counts: Record<string, number>;
}

let snapDbPromise: Promise<IDBDatabase> | null = null;

function getSnapDb(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.reject(new Error('IndexedDB 不可用'));
  }
  if (!snapDbPromise) {
    snapDbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(SNAP_DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(SNAP_STORE)) {
          req.result.createObjectStore(SNAP_STORE, { keyPath: 'at' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('open autosnap db failed'));
    });
  }
  return snapDbPromise;
}

/** 值是否含 Blob/不可结构化成员（跳过该记录，保快照纯 JSON） */
function isPlainValue(v: unknown): boolean {
  if (typeof Blob !== 'undefined' && v instanceof Blob) return false;
  if (typeof File !== 'undefined' && v instanceof File) return false;
  return true;
}

let lastSnapAt = 0;
let snapping = false;

/** 执行一次快照（节流 + 互斥；全程静默） */
export async function takeAutoSnapshot(force = false): Promise<void> {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (!force && (snapping || now - lastSnapAt < SNAP_MIN_INTERVAL_MS)) return;
  if (snapping) return;
  snapping = true;
  try {
    const stores: Record<string, unknown[]> = {};
    const counts: Record<string, number> = {};
    for (const name of SNAP_STORES) {
      try {
        const all = await localDB.getAll(name);
        const plain = all.filter((r) => isPlainValue(r));
        stores[name] = plain as unknown[];
        counts[name] = plain.length;
      } catch {
        /* 单仓读失败不影响其余仓 */
      }
    }
    const rec: SnapRecord = { at: now, version: APP_VERSION, stores, counts };
    const db = await getSnapDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAP_STORE, 'readwrite');
      tx.objectStore(SNAP_STORE).put(rec);
      // 清理超出保留份数的旧快照（keyPath=at，按游标升序删到只剩 SNAP_KEEP 份）
      const store = tx.objectStore(SNAP_STORE);
      const req = store.openCursor();
      let total = 0;
      const keys: IDBValidKey[] = [];
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) {
          total += 1;
          keys.push(cur.key);
          void cur.continue();
        } else if (total > SNAP_KEEP) {
          // 最旧的（keys 前段）删除
          for (let i = 0; i < total - SNAP_KEEP; i++) store.delete(keys[i]);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('autosnap tx failed'));
      tx.onabort = () => reject(tx.error ?? new Error('autosnap tx aborted'));
    });
    lastSnapAt = now;
  } catch (e) {
    // 静默：快照失败绝不打扰机主（下次再试）
    console.warn('[auto-snapshot] 快照失败（下次自动重试）：', e);
  } finally {
    snapping = false;
  }
}

/** 列出本机快照（数据急救/诊断用；文件 App 或排查时可调） */
export async function listAutoSnapshots(): Promise<Array<{ at: number; version: string; counts: Record<string, number> }>> {
  try {
    const db = await getSnapDb();
    return await new Promise((resolve, reject) => {
      const out: Array<{ at: number; version: string; counts: Record<string, number> }> = [];
      const req = db.transaction(SNAP_STORE, 'readonly').objectStore(SNAP_STORE).getAll();
      req.onsuccess = () => {
        for (const r of (req.result ?? []) as SnapRecord[]) {
          out.push({ at: r.at, version: r.version, counts: r.counts });
        }
        out.sort((a, b) => b.at - a.at);
        resolve(out);
      };
      req.onerror = () => reject(req.error ?? new Error('list autosnap failed'));
    });
  } catch {
    return [];
  }
}

let watcherStarted = false;

/** PhoneShell 挂载时启动（幂等）：10 分钟轮询 + 退后台触发，两路共用节流 */
export function startAutoSnapshotWatcher(): void {
  if (typeof window === 'undefined' || watcherStarted) return;
  watcherStarted = true;
  window.setInterval(() => void takeAutoSnapshot(), SNAP_MIN_INTERVAL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void takeAutoSnapshot();
  });
}
