/**
 * v148 联机消息本地覆盖层（编辑/删除对方消息后不再被服务端镜像打回原样）：
 * - 联机会话的消息以服务端为真相（SSE/轮询 → useOnline.msgs → im-bridge/group-bridge
 *   整表 merge 回本地会话存储），此前本机编辑/删除对方消息只改了本地存储，下一次
 *   镜像 apply 就按 oid 覆盖/插回 → 「等一会儿又恢复原样」。
 * - 这里把两类本机意图持久化（localStorage），并在镜像 merge 之前统一套用：
 *   · deleted（tombstone）：该服务端消息在本机永久不可见；
 *   · edits：该服务端消息的文本内容以本机编辑为准。
 * - 语义 = 微信「删除聊天记录仅对自己不可见 / 编辑仅本机生效」，与 AI 联系人侧
 *   纯本地存储的编辑删除体验完全一致。撤回仍走服务端（recall），不经此层。
 * - 键 = 服务端消息 id（oid），跨刷新/重进会话稳定。
 */

const LS_KEY = 'online-msg-overrides-v1';
/** 每会话最多保留的 tombstone / edit 条数（环形裁剪，防 localStorage 膨胀） */
const CAP = 500;

export interface MsgOverrideData {
  /** convKey → 服务端消息 id 集合（已删除） */
  deleted: Record<string, string[]>;
  /** convKey → 服务端消息 id → 编辑后的文本内容 */
  edits: Record<string, Record<string, string>>;
  savedAt: number;
}

interface OverridableMsg {
  id: string;
  content?: string | null;
}

function load(): MsgOverrideData {
  if (typeof window === 'undefined') return { deleted: {}, edits: {}, savedAt: 0 };
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return { deleted: {}, edits: {}, savedAt: 0 };
    const d = JSON.parse(raw) as MsgOverrideData;
    return {
      deleted: d?.deleted && typeof d.deleted === 'object' ? d.deleted : {},
      edits: d?.edits && typeof d.edits === 'object' ? d.edits : {},
      savedAt: typeof d.savedAt === 'number' ? d.savedAt : 0,
    };
  } catch {
    return { deleted: {}, edits: {}, savedAt: 0 };
  }
}

function save(d: MsgOverrideData): void {
  if (typeof window === 'undefined') return;
  try {
    d.savedAt = Date.now();
    localStorage.setItem(LS_KEY, JSON.stringify(d));
  } catch {
    /* 配额满：丢弃最旧的会话条目后重试一次 */
    try {
      const keys = Object.keys(d.deleted);
      if (keys.length > 0) delete d.deleted[keys[0]];
      const ekeys = Object.keys(d.edits);
      if (ekeys.length > 0) delete d.edits[ekeys[0]];
      localStorage.setItem(LS_KEY, JSON.stringify(d));
    } catch {
      /* 仍失败：静默（内存态仍生效本次会话） */
    }
  }
}

/** 环形裁剪：只保留最近 CAP 条 */
function capList(list: string[]): string[] {
  return list.length > CAP ? list.slice(list.length - CAP) : list;
}

/** 删除一条服务端消息（本机不可见） */
export function noteMsgDeleted(convKey: string, serverMsgId: string): void {
  if (!convKey || !serverMsgId) return;
  const d = load();
  const cur = d.deleted[convKey] ?? [];
  if (!cur.includes(serverMsgId)) {
    d.deleted[convKey] = capList([...cur, serverMsgId]);
    save(d);
  }
}

/** 编辑一条服务端消息的文本（本机生效） */
export function noteMsgEdited(convKey: string, serverMsgId: string, content: string): void {
  if (!convKey || !serverMsgId) return;
  const d = load();
  d.edits[convKey] = { ...(d.edits[convKey] ?? {}), [serverMsgId]: content };
  const keys = Object.keys(d.edits[convKey]);
  if (keys.length > CAP) {
    for (const k of keys.slice(0, keys.length - CAP)) delete d.edits[convKey][k];
  }
  save(d);
}

/** 撤销编辑（恢复服务端原文；删除不提供撤销——与本地删除消息语义一致） */
export function clearMsgEdit(convKey: string, serverMsgId: string): void {
  const d = load();
  if (d.edits[convKey]) {
    delete d.edits[convKey][serverMsgId];
    if (Object.keys(d.edits[convKey]).length === 0) delete d.edits[convKey];
    save(d);
  }
}

/** 镜像 merge 前套用覆盖：过滤已删除 + 应用编辑（返回新数组；无覆盖时原样返回） */
export function applyMsgOverrides<T extends OverridableMsg>(convKey: string, list: T[]): T[] {
  if (typeof window === 'undefined' || list.length === 0) return list;
  const d = load();
  const del = d.deleted[convKey];
  const edits = d.edits[convKey];
  if (!del?.length && !edits) return list;
  const delSet = del ? new Set(del) : null;
  return list.filter((m) => !delSet?.has(m.id)).map((m) => {
    const c = edits?.[m.id];
    return c != null && m.content !== c ? { ...m, content: c } : m;
  });
}

/** 该服务端消息是否已被本机删除（引用改写「原消息已删除」用） */
export function isMsgDeleted(convKey: string, serverMsgId: string): boolean {
  const d = load();
  return (d.deleted[convKey] ?? []).includes(serverMsgId);
}

/** 读取本机编辑后的文本（无编辑返回 null） */
export function msgEditOf(convKey: string, serverMsgId: string): string | null {
  const d = load();
  const c = d.edits[convKey]?.[serverMsgId];
  return typeof c === 'string' ? c : null;
}
