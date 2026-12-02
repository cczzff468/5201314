'use client';

/**
 * ============================================================================
 * MCP开关状态（v2.7 · 机主令「MCP 完善行动」）
 * ============================================================================
 *
 * 语义（机主定调）：
 *   - 开关关闭 → 该 MCP 的工具不注册进 FC 工具数组 + system 工具清单不提它
 *     → AI 完全不知道这个 MCP 存在，物理上不可能调用
 *   - 开关打开 → 工具注册 + 清单教学 + 主动使用引导 → AI 可用且会主动用
 *
 * 外卖互斥（机主令原话「打开外卖 mcp 以后，AI 就不能用网站里面的美团和淘宝 APP 了，
 * 关闭以后 AI 用网站里面的」）：
 *   - delivery 类 MCP（瑞幸/麦当劳/美团跑腿）任一开启 → nativeDeliveryBlocked()=true
 *   - 生效点（三处闸门）：
 *     ① 教学源头：mt-ai-engage.buildMtEngageCtx / tb-ai-engage.buildTbEngageCtx
 *        互斥时不注入原教学，换注入「外卖已由 MCP 接管」说明——AI 学不会内置标记
 *     ② 执行硬拦：applyMtEngageAction / applyTbEngageAction 入口直接拦截
 *     ③ 工具层：execWebTool 的 openScreen/searchWebApp 对 meituan/taobao 拦截
 *
 * 持久化：localStorage 单键 JSON map（「即点即存、下一轮发送现场读取，无需重启」
 * ——与感知设置 perception.ts 同款范式）。
 */

import { MCP_APPS, DELIVERY_MCPS, type McpAppDef } from './mcp-registry';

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
    void fetch('/api/im-gateway?XTransformPort=3100', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'mcp-state', on }),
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

/** 设置单个 MCP 开关（立即生效；工具注册/教学注入/互斥判定下一轮全按新值；
 *  v2.8：同时防抖直推真机网关——微信/QQ 通道的回复引擎下一轮也用新清单） */
export function setMcpEnabled(id: string, on: boolean): void {
  const st = loadState();
  st.on[id] = on;
  saveState(st);
  scheduleGatewaySync();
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

// ---------------- 外卖互斥（机主令） ----------------

/** 外卖到家类 MCP 当前开启的清单 */
export function enabledDeliveryMcps(): McpAppDef[] {
  return DELIVERY_MCPS.filter((a) => getMcpEnabled(a.id));
}

/**
 * 内置美团/淘宝是否已被外卖 MCP 接管（机主令互斥逻辑核心判定）。
 * true  → AI 禁用网站内置美团/淘宝的下单通道（教学不注入+标记不执行+打开拦截）
 * false → AI 照常使用网站内置美团/淘宝
 */
export function nativeDeliveryBlocked(): boolean {
  return enabledDeliveryMcps().length > 0;
}

/**
 * 互斥时注入给 AI 的替代说明（替换原美团/淘宝教学块）。
 * 告诉 AI：外卖已由 MCP 接管、内置应用通道已封、请用哪个工具。
 */
export function buildDeliveryTakeoverNotice(): string {
  const on = enabledDeliveryMcps();
  if (on.length === 0) return '';
  const names = on.map((a) => `${a.name}（${a.toolName}）`).join('、');
  return [
    '【外卖到家·已由 MCP 接管】',
    `当前外卖到家类 MCP 已开启：${names}。网站内置的美团 App 和淘宝 App 的 AI 下单通道已被接管关闭——【绝对不要】输出 [帮点外卖] [自己点外卖] [请客点外卖] [代付] [帮你买] [自己买] [帮付淘宝] 这些内置美团/淘宝动作标记，也不要打开内置美团/淘宝 App 去点餐或购物。`,
    `机主要点外卖/买吃的/跑腿时，一律使用 MCP 工具：${on.map((a) => a.toolName).join(' / ')}（调用后会自动把可点击的下单卡片发进聊天，机主点卡片直达对应平台完成下单/支付）。`,
    '若机主要用的平台没有对应 MCP（如饿了么），如实说明当前 MCP 列表里没有，不要退回内置美团/淘宝通道。',
  ].join('\n');
}
