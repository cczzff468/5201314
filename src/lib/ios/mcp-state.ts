'use client';

/**
 * ============================================================================
 * MCP开关状态
 * ============================================================================
 *
 * 语义（机主定调）：
 *   - 开关关闭 → 该 MCP 的工具不注册进 FC 工具数组 + system 工具清单不提它
 *     → AI 完全不知道这个 MCP 存在，物理上不可能调用
 *   - 开关打开 → 工具注册 + 清单教学 + 主动使用引导 → AI 可用且会主动用
 *
 * v4.0（机主令「MCP 精简行动」）：外卖互斥机制整体移除（delivery 分类已不存在，
 * 内置美团/淘宝通道恢复常开）。
 *
 * 持久化：localStorage 单键 JSON map（「即点即存、下一轮发送现场读取，无需重启」
 * ——与感知设置 perception.ts 同款范式）。
 */

import { MCP_APPS, type McpAppDef, REMOVED_MCP_TERMS, MCP_TRUTH_VERSION } from './mcp-registry';
import { runMcpTruthSyncOnce } from './mcp-truth';

const MCP_STATE_KEY = 'mcp-apps-v1';

// ---------------- 读写 ----------------

interface McpStateJson {
  /** id → 开关（未记录的 id 取注册表 defaultOn） */
  on: Record<string, boolean>;
  /** 状态版本（未来结构升级用） */
  v: 1;
}

function loadState(): McpStateJson {
  if (typeof window === 'undefined') return { on: {}, v: 1 };
  try {
    const raw = window.localStorage.getItem(MCP_STATE_KEY);
    if (!raw) return { on: {}, v: 1 };
    const parsed = JSON.parse(raw) as Partial<McpStateJson>;
    if (!parsed || typeof parsed !== 'object' || !parsed.on || typeof parsed.on !== 'object') {
      return { on: {}, v: 1 };
    }
    return { on: parsed.on, v: 1 };
  } catch {
    return { on: {}, v: 1 };
  }
}

function saveState(st: McpStateJson): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MCP_STATE_KEY, JSON.stringify(st));
  } catch {
    /* 隐私模式写入失败静默 */
  }
}

/** 单个 MCP 是否开启（未记录取注册表默认值） */
export function getMcpEnabled(id: string): boolean {
  const st = loadState();
  const app = MCP_APPS.find((a) => a.id === id);
  if (!app) return false;
  const v = st.on[id];
  return typeof v === 'boolean' ? v : app.defaultOn;
}

// ---------------- v2.8 真机网关同步（机主令「真机微信也能用 MCP」） ----------------

/**
 * 把当前 MCP 开关清单直推本机网关（op:mcp-state → local-config.json mcp 段）。
 * reply-engine 60s 缓存自动吸收 → 真机微信/QQ 的回复引擎下一轮就按新清单注入工具。
 * fire-and-forget：网关没跑/连不上静默（下次同步再推），绝不阻塞开关交互。
 */
export function syncMcpStateToGateway(): void {
  if (typeof window === 'undefined') return;
  try {
    const on = enabledMcpApps().map((a) => a.id);
    // v4.3：附带已删名单与版本——网关侧回复引擎的「清单为准铁律」能拿到具体名单
    // （未知字段旧网关忽略，零破坏）
    void fetch('/api/im-gateway?XTransformPort=3100', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'mcp-state', on, removed: [...REMOVED_MCP_TERMS], truthVersion: MCP_TRUTH_VERSION }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => undefined);
  } catch {
    /* 静默 */
  }
}

/** 开关变更后的防抖同步（1.5s 内连续切换只推一次） */
let syncTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleGatewaySync(): void {
  if (typeof window === 'undefined') return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    syncMcpStateToGateway();
  }, 1500);
}

// v4.3 工具清单单一事实源（同步点 a+b）：开关变更 → 同步点a（清 Memory 毒记忆，
// 防抖 2s——1.5s 内连续切换只清一次）+ 同步点b（教学清单/工具注册下一轮即新——
// 站内每轮现场重建，无需显式刷新）。版本戳强制重跑（force）：开关变化可能伴随
// 注册表变更，重跑一次 purge 幂等安全（无命中零删除）。
let truthSyncTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleTruthSync(): void {
  if (typeof window === 'undefined') return;
  if (truthSyncTimer) clearTimeout(truthSyncTimer);
  truthSyncTimer = setTimeout(() => {
    truthSyncTimer = null;
    runMcpTruthSyncOnce(true);
  }, 2000);
}

/** 设置单个 MCP 开关（立即生效；工具注册/教学注入/互斥判定下一轮全按新值；
 *  v2.8：同时防抖直推真机网关——微信/QQ 通道的回复引擎下一轮也用新清单；
 *  v4.3：同时触发三同步点——清 Memory 毒记忆（防抖幂等）+ 已删名单校验器自动生效） */
export function setMcpEnabled(id: string, on: boolean): void {
  const st = loadState();
  st.on[id] = on;
  saveState(st);
  scheduleGatewaySync();
  scheduleTruthSync();
}

/** 全量开关快照（设置页渲染用；返回新数组避免外部篡改） */
export function allMcpStates(): Array<{ app: McpAppDef; on: boolean }> {
  const st = loadState();
  return MCP_APPS.map((app) => ({
    app,
    on: typeof st.on[app.id] === 'boolean' ? (st.on[app.id] as boolean) : app.defaultOn,
  }));
}

/** 当前开启的 MCP 清单（buildPhoneTools / 教学清单按它注册） */
export function enabledMcpApps(): McpAppDef[] {
  const st = loadState();
  return MCP_APPS.filter((app) => (typeof st.on[app.id] === 'boolean' ? st.on[app.id] : app.defaultOn));
}
