'use client';

/**
 * MCP 客户端桥（v2.4.51 · 机主令「MCP 听你的做」）——网页侧与 MCP Server
 * （mini-services/mcp-server :3030，经网关 ?XTransformPort=3030）的标准
 * JSON-RPC 2.0 通道 + 常驻设备配置下发。
 *
 * 【链路全景】
 *   AI 工具调用（phone-tools execWebTool）
 *     → mcpAndroidToolCall(name, args)          ← 本文件
 *       → POST /mcp?XTransformPort=3030（MCP tools/call）
 *         → MCP Server 路由到「安卓 MCP 设备」
 *           → McpClientService（Java 常驻前台服务，HTTP 长轮询接任务）
 *             → 原生系统 API 执行（通讯录/步数/音量/电量/亮度）
 *           ← {requestId, ok, text} 回传
 *       ← {content:[{text}], isError}
 *
 * 【为什么】旧链路工具全在 WebView JS 执行（androidBridge）——App 退后台 WebView
 * 被冻结，回调永远不回，机主实测查联系人/读步数/调音量全部失败，AI 只能编
 * 「原生接口未挂载」。MCP 常驻通道由 Java 层直连服务器，WebView 冻结也照常执行。
 *
 * 【降级铁律（零回归）】任何一步不通（服务器不可达/设备离线/工具未注册/超时）
 * 都返回 null —— phone-tools 立即回落旧 WebView 桥链路，行为与从前完全一致；
 * 只有「安卓设备在线且成功路由」才用 MCP 结果。旧 APK（无 McpClientService）
 * 永远不会注册为 MCP 设备 → 自动全程走旧链路。
 */

// ---------------- 配置 ----------------

/** MCP Server 网关端口（Caddy ?XTransformPort= 查询参数转发） */
const MCP_PORT = 3030;
/** 工具调用超时（前端先于 MCP Server 侧 30s 设备等待上限放弃——超时快速降级旧链路，
 *  死设备窗口期（40s 在线判定）内每次调用最多白等这一回，不至于卡住工具轮） */
const MCP_CALL_TIMEOUT_MS = 15_000;
/** 设备在线探测超时 */
const MCP_PROBE_TIMEOUT_MS = 3_500;
/** 在线状态正缓存有效期（期间直接复用结论，不再探测） */
const MCP_ONLINE_TTL_MS = 10_000;
/** 探测失败负缓存有效期（服务器不可达时别每轮工具调用都白等 3.5s） */
const MCP_OFFLINE_TTL_MS = 60_000;

/**
 * 安卓 MCP 设备可执行的工具集（McpClientService.McpToolExecutor 注册清单）。
 * 只有这张表里的工具才会尝试 MCP 通道；其余真机工具（截屏/点按/打开 App 等
 * 依赖无障碍与 Activity 上下文的）恒走旧 WebView 桥。
 */
export const MCP_ANDROID_TOOLS: ReadonlySet<string> = new Set([
  'searchRealContact',
  'getStepCount',
  'getVolume',
  'setVolume',
  'getBatteryStatus',
  'getBrightness',
  'setBrightness',
  // v2.4.52（机主令「查文件必须返回真实文件名清单，不能空」）：文件工具上 MCP 常驻通道——
  // App 退后台 WebView 冻结时照常执行（纯 Context 文件操作，不依赖无障碍/Activity）
  'listFiles',
  'readFileContent',
]);

/** MCP 工具执行结果（与 device-ops 的 DeviceOpResult 同构） */
export interface McpToolResult {
  ok: boolean;
  text: string;
}

// ---------------- 设备在线状态（带正负缓存） ----------------

type OnlineState = { checking: Promise<boolean> | null; online: boolean | null; at: number };
const onlineState: OnlineState = { checking: null, online: null, at: 0 };

/** 探测 MCP Server 是否有在线的安卓设备（kind=android） */
async function probeAndroidOnline(): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), MCP_PROBE_TIMEOUT_MS);
    const res = await fetch(`/status?XTransformPort=${MCP_PORT}`, { signal: ctrl.signal });
    window.clearTimeout(timer);
    if (!res.ok) return false;
    const data = (await res.json()) as { devices?: Array<{ kind?: string; online?: boolean }> };
    const list = Array.isArray(data.devices) ? data.devices : [];
    return list.some((d) => d && d.kind === 'android' && d.online === true);
  } catch {
    return false;
  }
}

/**
 * 安卓 MCP 设备是否在线（带缓存；结论陈旧时后台刷新并返回旧值，绝不阻塞调用方）。
 * 首次调用（无缓存）会同步等待一次探测（≤3.5s）——工具轮预算 120s 可承受。
 */
async function androidDeviceOnline(): Promise<boolean> {
  const now = Date.now();
  const fresh = onlineState.online !== null
    && now - onlineState.at < (onlineState.online ? MCP_ONLINE_TTL_MS : MCP_OFFLINE_TTL_MS);
  if (fresh) return onlineState.online === true;
  if (onlineState.checking) return onlineState.checking;
  const job = probeAndroidOnline().finally(() => {
    onlineState.checking = null;
  });
  onlineState.checking = job;
  const r = await job;
  onlineState.online = r;
  onlineState.at = Date.now();
  return r;
}

// ---------------- MCP JSON-RPC 调用 ----------------

interface JsonRpcResult {
  content?: Array<{ type?: string; text?: string }>;
  isError?: boolean;
}

/** 发一次 MCP JSON-RPC 请求（POST /mcp?XTransformPort=3030；非 200/异常返回 null） */
async function mcpRpc(method: string, params: Record<string, unknown>, timeoutMs: number): Promise<JsonRpcResult | null> {
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(`/mcp?XTransformPort=${MCP_PORT}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
      signal: ctrl.signal,
    });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: JsonRpcResult; error?: { message?: string } };
    if (data.error) return null; // JSON-RPC 错误（工具不存在/设备离线/超时）→ 降级信号
    return data.result ?? null;
  } catch {
    return null;
  }
}

/**
 * 经 MCP 通道调用安卓真机工具。
 * 返回 null = 通道不可用/设备离线/未注册（phone-tools 回落旧 WebView 桥）；
 * 非 null = MCP 设备真实执行完毕（成功与失败都如实带回，绝不降级——失败原因
 * 是真机侧真实反馈，比旧链路「桥无响应」质量更高）。
 */
export async function mcpAndroidToolCall(
  name: string,
  args: Record<string, unknown>,
): Promise<McpToolResult | null> {
  if (!MCP_ANDROID_TOOLS.has(name)) return null;
  if (!(await androidDeviceOnline())) return null;
  // 参数适配：旧链路 setVolume 用 streamType，MCP 执行器读 stream
  const params: Record<string, unknown> = { name, arguments: args };
  if (name === 'setVolume' && typeof args.streamType === 'string' && args.stream !== undefined) {
    params.arguments = { ...args, stream: args.streamType };
  }
  const result = await mcpRpc('tools/call', params, MCP_CALL_TIMEOUT_MS);
  if (!result) {
    // 通道异常（超时/不可达/设备离线/工具未注册）：负缓存 60s——期间所有工具直接走
    // 旧链路，不再对同一台死设备逐个白等 15s（服务器 40s 在线窗口期的体验兑底）
    onlineState.online = false;
    onlineState.at = Date.now();
    return null;
  }
  const text = Array.isArray(result.content)
    ? result.content.map((c) => (typeof c.text === 'string' ? c.text : '')).join('\n').trim()
    : '';
  if (!text) return null; // 空结果视为通道异常 → 降级
  return { ok: result.isError !== true, text };
}

// ---------------- 常驻设备配置下发（原生桥 AIPhoneNative.setMcpConfig） ----------------

interface AIPhoneNativeMcp {
  setMcpConfig?: (json: string) => void;
}

/**
 * 把服务器 origin 下发给原生 McpClientService 并拉起（enabled=true）。
 * 幂等：服务已运行时原生侧只是刷新配置；旧 APK 无此方法时静默跳过（全程走旧桥）。
 * 与 bg-relay-watcher 的 setBgNotifyConfig 同款模式。
 */
export function ensureMcpDeviceConfig(): void {
  if (typeof window === 'undefined') return;
  try {
    const N = (window as unknown as { AIPhoneNative?: AIPhoneNativeMcp }).AIPhoneNative;
    if (!N || typeof N.setMcpConfig !== 'function') return;
    N.setMcpConfig(JSON.stringify({ url: window.location.origin, enabled: true }));
  } catch {
    // 非原生环境/旧壳：静默
  }
}

/** 在线状态调试快照（设置页/日志用） */
export function mcpOnlineSnapshot(): { online: boolean | null; checkedAt: number } {
  return { online: onlineState.online, checkedAt: onlineState.at };
}

// ---------------- 模块加载即接管（与 bg-relay-watcher 同款自启动模式） ----------------
// 挂载点：模块被引入（PhoneShell 链路）即下发配置；每 5 分钟重发一次（服务被系统
// 回收后自动重拉）+ 回前台立即重发。全部 fire-and-forget，零阻塞。

if (typeof window !== 'undefined') {
  ensureMcpDeviceConfig();
  window.setInterval(ensureMcpDeviceConfig, 5 * 60_000);
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') ensureMcpDeviceConfig();
  });
  window.addEventListener('online', ensureMcpDeviceConfig);
}
