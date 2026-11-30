/**
 * ============================================================================
 * cove-mcp-server —— MCP (Model Context Protocol) 服务器 + 设备工具路由中枢
 * ============================================================================
 *
 * 整体链路：
 *   AI 聊天前端 --MCP JSON-RPC 2.0（POST 任意路径，主要是 /）--> 本服务器
 *   本服务器 --任务入队（queue）--> 设备长轮询（GET /device/poll）取走任务
 *   设备执行完 --POST /device/result--> 回传结果 --> resolve 等待中的 tools/call
 *
 * 设备（安卓 App 的 Java 层 / 网页 WebView）通过 POST /device/register 注册自己能
 * 执行的原生工具（查联系人、读步数、调音量等），服务器在 tools/list 里聚合给
 * MCP 客户端，并把 tools/call 的调用路由到提供该工具的在线设备执行。
 *
 * 特性：
 *   - 单进程内存态：无数据库、无持久化，重启即清空
 *   - 在线判定：lastSeen 距今 < 40s；lastSeen 超 5 分钟的设备每 30s 清理一次
 *   - tools/call 最长等设备回传 30s；设备被清理时其等待中的调用立即失败
 *   - 设备用 HTTP 长轮询收任务（非 WebSocket）：最长挂起 24s，有任务入队立即唤醒
 *
 * 运行：bun --hot index.ts（端口硬编码 3030）
 * 网关：外部经 Caddy(:81) 以 /?XTransformPort=3030 形式访问（路径原样保留）
 */

// ---------------------------------------------------------------------------
// 常量配置
// ---------------------------------------------------------------------------
const PORT = 3030;                   // 监听端口（硬编码）
const ONLINE_WINDOW_MS = 40_000;     // 在线判定窗口：lastSeen 距今 < 40s 视为在线
const DEVICE_TTL_MS = 5 * 60_000;    // 清理阈值：lastSeen 超过 5 分钟 → 删除设备
const CLEANUP_INTERVAL_MS = 30_000;  // 清理循环周期：30 秒
const CALL_TIMEOUT_MS = 30_000;      // tools/call 等待设备回传的超时：30 秒
const POLL_SUSPEND_MS = 24_000;      // 设备长轮询最长挂起时间：24 秒

const SERVER_NAME = "cove-mcp-server";
const SERVER_VERSION = "1.0.0";

// CORS：所有响应统一携带；OPTIONS 预检直接 204
const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "GET,POST,OPTIONS",
};

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

/** 设备注册上来的 MCP 工具描述 */
interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** 下发给设备执行的任务（长轮询取走的就是它） */
interface DeviceTask {
  requestId: string;
  name: string;                      // 工具名
  args: Record<string, unknown>;     // 已剔除路由用 deviceId 后的实参
}

/** 挂起中的设备长轮询连接（Promise + setTimeout 实现） */
interface DeviceWaiter {
  wake: (tasks: DeviceTask[]) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** 已注册设备（内存记录；pending 调用不存这里，存全局 pendingCalls） */
interface DeviceInfo {
  deviceId: string;
  kind: string;                      // "android" | "webview"（其他值也接受但记录日志）
  tools: McpTool[];                  // 规范化后的工具列表
  meta?: Record<string, unknown>;    // 设备附加信息（原样保存）
  lastSeen: number;                  // 最后活跃时间（epoch ms），poll/register 时刷新
  registeredAt: number;              // 首次注册时间（epoch ms）
  queue: DeviceTask[];               // 待下发的任务队列
  waiters: DeviceWaiter[];           // 挂起中的长轮询（正常最多 1 个）
}

/** tools/call 的 MCP 标准返回结构 */
interface ToolCallOutcome {
  content: { type: string; text: string }[];
  isError: boolean;
}

/** JSON-RPC 错误对象 */
interface RpcErrorObj {
  code: number;
  message: string;
}

/** JSON-RPC 响应（result 与 error 二选一） */
interface RpcResponse {
  jsonrpc: "2.0";
  id: unknown;
  result?: unknown;
  error?: RpcErrorObj;
}

/** 等待设备回传的 tools/call 调用（pending 状态，全局表管理） */
interface PendingCall {
  requestId: string;
  deviceId: string;                  // 提供工具的设备
  toolName: string;
  resolve: (outcome: ToolCallOutcome) => void;
  reject: (err: RpcErrorObj) => void;
  timer: ReturnType<typeof setTimeout>; // 30s 超时定时器
  createdAt: number;
}

// ---------------------------------------------------------------------------
// 内存态（单进程，无持久化）
// ---------------------------------------------------------------------------
const devices = new Map<string, DeviceInfo>();       // deviceId → 设备记录
const pendingCalls = new Map<string, PendingCall>(); // requestId → 等待回传的调用
const startedAt = Date.now();                        // 启动时间（算 uptime）
let requestSeq = 0;                                  // requestId 自增序号

// ---------------------------------------------------------------------------
// 小工具函数
// ---------------------------------------------------------------------------

/** 统一 JSON 响应：UTF-8 + CORS */
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS_HEADERS },
  });
}

/** 判断是否为普通对象（非 null / 非数组） */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 随机后缀（避免热重载/意外重启后 requestId 撞号） */
function randomSuffix(len = 8): string {
  let s = "";
  while (s.length < len) s += Math.random().toString(36).slice(2);
  return s.slice(0, len);
}

/** 生成 requestId：自增数字 + 随机后缀，如 "17-k3f9qz2a" */
function nextRequestId(): string {
  requestSeq += 1;
  return `${requestSeq}-${randomSuffix()}`;
}

/** 在线判定：lastSeen 距今 < 40s */
function isOnline(dev: DeviceInfo, now = Date.now()): boolean {
  return now - dev.lastSeen < ONLINE_WINDOW_MS;
}

// ---------------------------------------------------------------------------
// 工具聚合与状态
// ---------------------------------------------------------------------------

/** 规范化设备上报的单个工具：缺省 description 补空串、缺省 inputSchema 补空 schema */
function normalizeTool(t: Record<string, unknown>): McpTool {
  return {
    name: t.name as string,
    description: typeof t.description === "string" ? t.description : "",
    inputSchema: isPlainObject(t.inputSchema)
      ? (t.inputSchema as Record<string, unknown>)
      : { type: "object", properties: {} },
  };
}

/**
 * tools/list：聚合所有「在线」设备注册的工具。
 * 同名工具合并（保留第一个注册的描述）；列表末尾始终附加内置工具 mcp_server_status。
 */
function listTools(): McpTool[] {
  const now = Date.now();
  const merged = new Map<string, McpTool>();
  for (const dev of devices.values()) {
    if (!isOnline(dev, now)) continue; // 只聚合在线设备
    for (const tool of dev.tools) {
      if (!merged.has(tool.name)) merged.set(tool.name, tool); // 同名保留第一个
    }
  }
  const tools = [...merged.values()];
  tools.push({
    name: "mcp_server_status",
    description: "查询 MCP 服务器状态与在线设备",
    inputSchema: { type: "object", properties: {} },
  });
  return tools;
}

/** /status 与 mcp_server_status 共用的结构化状态 */
function buildStatus() {
  const now = Date.now();
  const deviceList = [...devices.values()].map((d) => ({
    deviceId: d.deviceId,
    kind: d.kind,
    toolCount: d.tools.length,
    lastSeenMs: d.lastSeen,
    online: isOnline(d, now),
  }));
  return {
    server: SERVER_NAME,
    uptimeSec: Math.floor((now - startedAt) / 1000),
    devices: deviceList,
    onlineCount: deviceList.filter((d) => d.online).length,
    pendingCalls: pendingCalls.size,
  };
}

/** mcp_server_status 的 text：人类可读的多行状态描述 */
function buildStatusText(): string {
  const s = buildStatus();
  const now = Date.now();
  const lines: string[] = [];
  lines.push(
    `MCP 服务器 ${SERVER_NAME} 已运行 ${s.uptimeSec} 秒；在线设备 ${s.onlineCount}/${s.devices.length} 台；待处理调用 ${s.pendingCalls} 个。`,
  );
  if (s.devices.length === 0) {
    lines.push("当前没有任何已注册设备。");
  } else {
    for (const d of s.devices) {
      const secAgo = Math.max(0, Math.round((now - d.lastSeenMs) / 1000));
      lines.push(
        `- ${d.deviceId}（${d.kind}）：${d.toolCount} 个工具，最后活跃 ${secAgo} 秒前${d.online ? "" : "（已离线）"}`,
      );
    }
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// 设备通道：注册 / 长轮询 / 结果回传
// ---------------------------------------------------------------------------

/**
 * POST /device/register  body: {deviceId, kind, tools, meta?}
 * 重复注册 = 更新（同 deviceId 覆盖工具与 meta，任务队列与挂起轮询保留）。
 */
async function handleRegister(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "请求体不是合法 JSON" }, 400);
  }
  const b = isPlainObject(body) ? body : {};

  // deviceId / kind 校验：必须是非空字符串
  const deviceId = b.deviceId;
  const kind = b.kind;
  if (typeof deviceId !== "string" || deviceId.trim() === "") {
    return json({ ok: false, error: "deviceId 必须是非空字符串" }, 400);
  }
  if (typeof kind !== "string" || kind.trim() === "") {
    return json({ ok: false, error: "kind 必须是非空字符串" }, 400);
  }
  if (kind !== "android" && kind !== "webview") {
    console.log(`[mcp] 注意：设备 ${deviceId} 使用了非标准 kind: ${kind}`);
  }

  // 工具列表规范化：容忍缺省字段；没有有效 name 的条目直接丢弃
  let tools: McpTool[] = [];
  if (Array.isArray(b.tools)) {
    tools = b.tools
      .filter((t): t is Record<string, unknown> => isPlainObject(t) && typeof t.name === "string" && t.name !== "")
      .map(normalizeTool);
  } else if (b.tools !== undefined) {
    console.log(`[mcp] 设备 ${deviceId} 的 tools 字段不是数组，按空工具列表处理`);
  }

  const existing = devices.get(deviceId);
  const dev: DeviceInfo = {
    deviceId,
    kind,
    tools,
    meta: isPlainObject(b.meta) ? b.meta : undefined,
    lastSeen: Date.now(),                          // 注册即刷新活跃时间
    registeredAt: existing?.registeredAt ?? Date.now(),
    queue: existing?.queue ?? [],                  // 重复注册：队列保留
    waiters: existing?.waiters ?? [],              // 挂起中的长轮询也保留
  };
  devices.set(deviceId, dev);

  console.log(
    `[mcp] 设备注册${existing ? "（更新）" : ""}: ${deviceId} kind=${kind} 工具=[${tools.map((t) => t.name).join(", ")}]`,
  );
  return json({ ok: true, deviceId, toolCount: tools.length });
}

/**
 * GET /device/poll?deviceId=xxx  设备长轮询。
 *   - 设备不存在 → {calls:[], reRegister:true}（提示重新注册，不做自动注册）
 *   - 刷新 lastSeen；队列有任务 → 立即返回
 *   - 挂起期间设备又 poll（双连接 bug）→ 直接返回 {calls:[]} 不排队
 *   - 否则挂起最多 24s，有新任务入队时立即唤醒，到期返回 {calls:[]}
 */
async function handlePoll(deviceId: string): Promise<Response> {
  const dev = devices.get(deviceId);
  if (!dev) {
    console.log(`[mcp] 轮询的设备未注册（提示重新注册）: ${deviceId || "(空 deviceId)"}`);
    return json({ calls: [], reRegister: true });
  }
  dev.lastSeen = Date.now(); // 刷新活跃时间

  // 队列里已有任务 → 立即整批返回
  if (dev.queue.length > 0) {
    const calls = dev.queue.splice(0, dev.queue.length);
    console.log(`[mcp] 向设备 ${dev.deviceId} 下发 ${calls.length} 个任务: ${calls.map((c) => `${c.name}(${c.requestId})`).join(", ")}`);
    return json({ calls });
  }

  // 已有挂起中的轮询（客户端双连接 bug）→ 直接返回空，不排队
  if (dev.waiters.length > 0) {
    console.log(`[mcp] 设备 ${dev.deviceId} 在挂起期间重复轮询（双连接？），直接返回空`);
    return json({ calls: [] });
  }

  // 挂起等待新任务（Promise + setTimeout + 设备对象上的 waiter 数组）
  const calls = await new Promise<DeviceTask[]>((resolve) => {
    const waiter = {} as DeviceWaiter;
    waiter.wake = (tasks: DeviceTask[]) => {
      clearTimeout(waiter.timer);
      const idx = dev.waiters.indexOf(waiter);
      if (idx >= 0) dev.waiters.splice(idx, 1);
      resolve(tasks);
    };
    waiter.timer = setTimeout(() => waiter.wake([]), POLL_SUSPEND_MS);
    dev.waiters.push(waiter);
  });

  if (calls.length > 0) {
    console.log(`[mcp] 向设备 ${dev.deviceId} 下发 ${calls.length} 个任务（长轮询唤醒）: ${calls.map((c) => `${c.name}(${c.requestId})`).join(", ")}`);
  }
  return json({ calls });
}

/**
 * POST /device/result  body: {requestId, ok, text, error?}
 * 找到对应 pending 调用 → resolve 等待中的 tools/call；找不到 → {ok:false, error:"unknown requestId"}
 */
async function handleDeviceResult(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "请求体不是合法 JSON" }, 400);
  }
  const b = isPlainObject(body) ? body : {};
  const requestId = b.requestId;

  if (typeof requestId !== "string" || requestId === "") {
    return json({ ok: false, error: "unknown requestId" });
  }
  const pending = pendingCalls.get(requestId);
  if (!pending) {
    // 已超时 / 不存在
    console.log(`[mcp] 收到未知 requestId 的结果回传: ${requestId}`);
    return json({ ok: false, error: "unknown requestId" });
  }

  // 清掉 pending 与超时定时器，回传给等待中的 tools/call
  clearTimeout(pending.timer);
  pendingCalls.delete(requestId);

  const ok = b.ok === true;
  // text 透传设备回传的 text；text 为空时用 error 兜底（失败原因不能丢）；都空且失败给占位提示
  let text = typeof b.text === "string" ? b.text : "";
  if (text === "") {
    if (typeof b.error === "string" && b.error !== "") {
      text = ok ? b.error : `设备执行出错: ${b.error}`;
    } else if (!ok) {
      text = "设备执行失败（未回传原因）";
    }
  }
  pending.resolve({ content: [{ type: "text", text }], isError: !ok });

  console.log(`[mcp] 工具调用完成: ${pending.toolName} (${requestId}) ok=${ok}`);
  return json({ ok: true });
}

/** 任务入队：推入设备队列，并逐个唤醒挂起中的长轮询（把现存任务一次性带回） */
function enqueueTask(dev: DeviceInfo, task: DeviceTask): void {
  dev.queue.push(task);
  while (dev.queue.length > 0 && dev.waiters.length > 0) {
    const waiter = dev.waiters.shift();
    if (!waiter) break;
    waiter.wake(dev.queue.splice(0, dev.queue.length));
  }
}

// ---------------------------------------------------------------------------
// MCP JSON-RPC 2.0 端点（POST 任意路径，主要是 /）
// ---------------------------------------------------------------------------

/** 入口：解析 body，支持单对象与 batch 数组；通知（无 id）不产生响应 */
async function handleRpc(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error：请求体不是合法 JSON" } });
  }

  if (Array.isArray(body)) {
    if (body.length === 0) {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request：batch 数组为空" } });
    }
    const responses: RpcResponse[] = [];
    for (const item of body) {
      const r = await handleSingleRpc(item);
      if (r !== null) responses.push(r); // 通知不进响应数组
    }
    if (responses.length === 0) return emptyAccepted(); // 全是通知 → 不返回内容
    return json(responses);
  }

  const r = await handleSingleRpc(body);
  if (r === null) return emptyAccepted(); // 通知 → 不返回内容
  return json(r);
}

/** 通知（无 id）的 HTTP 响应：202 Accepted、无 body（MCP over HTTP 惯例） */
function emptyAccepted(): Response {
  return new Response(null, { status: 202, headers: CORS_HEADERS });
}

/** 处理单条 JSON-RPC 消息，返回响应对象；通知返回 null */
async function handleSingleRpc(msg: unknown): Promise<RpcResponse | null> {
  if (!isPlainObject(msg)) {
    return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request：请求必须是 JSON-RPC 对象" } };
  }
  const id = msg.id;
  const isNotification = id === undefined; // 通知（无 id）不返回
  const method = msg.method;
  if (typeof method !== "string" || method === "") {
    return isNotification ? null : { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request：缺少 method 字符串" } };
  }
  const params = isPlainObject(msg.params) ? msg.params : {};

  let result: unknown;
  let error: RpcErrorObj | null = null;
  try {
    switch (method) {
      case "initialize":
        // MCP 初始化握手
        result = {
          protocolVersion: "2024-11-05",
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        };
        break;
      case "ping":
        result = {};
        break;
      case "tools/list":
        result = { tools: listTools() };
        break;
      case "tools/call":
        result = await executeToolCall(params);
        break;
      default:
        error = { code: -32601, message: `Method not found: ${method}` };
    }
  } catch (e) {
    // executeToolCall 抛出的是 {code, message} 形式的 JSON-RPC 错误（工具不存在/超时/离线）
    if (isPlainObject(e) && typeof e.code === "number" && typeof e.message === "string") {
      error = e as RpcErrorObj;
    } else {
      console.log(`[mcp] 处理 ${method} 时发生内部错误: ${e instanceof Error ? e.message : String(e)}`);
      error = { code: -32603, message: "Internal error" };
    }
  }

  if (isNotification) return null;
  return error !== null ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result };
}

/**
 * tools/call  params: {name, arguments}（arguments 可缺省为 {}）
 * 内置工具本地执行；其他工具路由到在线设备，等待 /device/result 回传（30s 超时）。
 */
async function executeToolCall(params: Record<string, unknown>): Promise<ToolCallOutcome> {
  const name = params.name;
  if (typeof name !== "string" || name === "") {
    throw { code: -32602, message: "Invalid params：tools/call 需要字符串参数 name" };
  }
  const rawArgs = params.arguments;
  const args: Record<string, unknown> = isPlainObject(rawArgs) ? { ...rawArgs } : {};

  // 内置工具：服务器状态，本地直接返回
  if (name === "mcp_server_status") {
    return { content: [{ type: "text", text: buildStatusText() }], isError: false };
  }

  // arguments.deviceId 非空 → 优先路由到指定设备（不可用时回退自动匹配）
  const preferred = args.deviceId;
  const preferredDeviceId = typeof preferred === "string" && preferred !== "" ? preferred : undefined;
  const provider = findProvider(name, preferredDeviceId);
  if (!provider) {
    throw { code: -32602, message: `工具不存在或没有在线设备提供: ${name}` };
  }

  // 路由成功：deviceId 是路由用元字段，下发前从 args 里剔除
  delete args.deviceId;

  const requestId = nextRequestId();
  const task: DeviceTask = { requestId, name, args };
  console.log(`[mcp] 工具调用入队: ${name} → 设备 ${provider.deviceId} (${requestId}) args=${JSON.stringify(args)}`);

  // 注册 pending 调用并入队，等待 /device/result 回传（30s 超时 / 设备离线立即失败）
  return await new Promise<ToolCallOutcome>((resolve, reject) => {
    const pending: PendingCall = {
      requestId,
      deviceId: provider.deviceId,
      toolName: name,
      resolve,
      reject,
      createdAt: Date.now(),
      timer: setTimeout(() => {
        pendingCalls.delete(requestId);
        console.log(`[mcp] 工具调用超时: ${name} (${requestId})`);
        reject({ code: -32000, message: "工具执行超时（30s）：设备无响应" });
      }, CALL_TIMEOUT_MS),
    };
    pendingCalls.set(requestId, pending);
    enqueueTask(provider, task); // 入队后会立即唤醒挂起中的长轮询
  });
}

/** 找工具的 provider：指定 deviceId 优先（须在线且提供该工具），否则按注册顺序找第一台在线的提供者 */
function findProvider(toolName: string, preferredDeviceId?: string): DeviceInfo | null {
  const now = Date.now();
  if (preferredDeviceId) {
    const dev = devices.get(preferredDeviceId);
    if (dev && isOnline(dev, now) && dev.tools.some((t) => t.name === toolName)) return dev;
    console.log(`[mcp] 指定 deviceId=${preferredDeviceId} 不可用（不存在/离线/未提供工具 ${toolName}），回退自动匹配`);
  }
  for (const dev of devices.values()) {
    if (isOnline(dev, now) && dev.tools.some((t) => t.name === toolName)) return dev;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 清理：失败传播 + 定时删除长期离线设备
// ---------------------------------------------------------------------------

/** 让某个 pending 调用立即失败（清定时器、出表、reject） */
function failPendingCall(requestId: string, message: string): void {
  const pending = pendingCalls.get(requestId);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingCalls.delete(requestId);
  console.log(`[mcp] pending 调用失败: ${pending.toolName} (${requestId}) — ${message}`);
  pending.reject({ code: -32000, message });
}

/**
 * 每 30 秒清理：lastSeen 超 5 分钟的设备删除。
 * 删除时：队列中未下发的任务、以及该设备名下所有等待回传的调用，都立即以「设备已离线」失败；
 * 挂起中的长轮询唤醒返回空（客户端下次 poll 会收到 reRegister 提示）。
 */
function cleanupStaleDevices(): void {
  const now = Date.now();
  for (const [deviceId, dev] of [...devices.entries()]) {
    if (now - dev.lastSeen <= DEVICE_TTL_MS) continue;
    for (const task of dev.queue) failPendingCall(task.requestId, "设备已离线");
    dev.queue = [];
    for (const [requestId, pending] of [...pendingCalls.entries()]) {
      if (pending.deviceId === deviceId) failPendingCall(requestId, "设备已离线");
    }
    for (const waiter of dev.waiters.splice(0, dev.waiters.length)) waiter.wake([]);
    devices.delete(deviceId);
    console.log(`[mcp] 清理长期离线设备: ${deviceId}（kind=${dev.kind}，注册于 ${new Date(dev.registeredAt).toISOString()}）`);
  }
}

// ---------------------------------------------------------------------------
// HTTP 路由（Bun.serve）
// ---------------------------------------------------------------------------

async function handleHttpRequest(req: Request): Promise<Response> {
  // CORS 预检：一律 204
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(req.url);
  // 统一去掉末尾斜杠："/device/register/" 与 "/device/register" 等价；"/" 保持不变
  const path = url.pathname.replace(/\/+$/, "") || "/";

  try {
    switch (path) {
      case "/device/register":
        if (req.method !== "POST") return json({ ok: false, error: "method not allowed（请用 POST）" }, 405);
        return await handleRegister(req);
      case "/device/result":
        if (req.method !== "POST") return json({ ok: false, error: "method not allowed（请用 POST）" }, 405);
        return await handleDeviceResult(req);
      case "/device/poll":
        if (req.method !== "GET") return json({ ok: false, error: "method not allowed（请用 GET）" }, 405);
        return await handlePoll(url.searchParams.get("deviceId") ?? "");
      case "/status":
        if (req.method !== "GET") return json({ ok: false, error: "method not allowed（请用 GET）" }, 405);
        return json(buildStatus());
      case "/":
        // MCP JSON-RPC 主入口；GET / 返回服务信息（浏览器调试用）
        if (req.method === "POST") return await handleRpc(req);
        return json({ ok: true, server: SERVER_NAME, version: SERVER_VERSION, hint: "POST MCP JSON-RPC 2.0 到本地址；GET /status 查看状态" });
      default:
        // MCP JSON-RPC 端点接受任意路径的 POST
        if (req.method === "POST") return await handleRpc(req);
        return json({ ok: false, error: "not found" }, 404);
    }
  } catch (e) {
    console.log(`[mcp] 处理请求异常（${req.method} ${path}）: ${e instanceof Error ? e.message : String(e)}`);
    return json({ ok: false, error: "internal server error" }, 500);
  }
}

// ---------------------------------------------------------------------------
// 启动：定时清理 + HTTP 服务
// bun --hot 热重载会重新执行本文件但保留 globalThis：
// 这里用它防止叠加清理定时器 / 重复绑定端口（复用已有 socket，只换 handler）。
// ---------------------------------------------------------------------------
type McpGlobal = typeof globalThis & {
  __mcpCleanupTimer?: ReturnType<typeof setInterval>;
  __mcpServer?: ReturnType<typeof Bun.serve>;
};
const g = globalThis as McpGlobal;

if (g.__mcpCleanupTimer) clearInterval(g.__mcpCleanupTimer);
g.__mcpCleanupTimer = setInterval(cleanupStaleDevices, CLEANUP_INTERVAL_MS);

if (g.__mcpServer) {
  g.__mcpServer.reload({ fetch: handleHttpRequest });
  console.log("[mcp] 热重载完成：请求处理函数已更新（内存设备数据已重置）");
} else {
  g.__mcpServer = Bun.serve({ port: PORT, fetch: handleHttpRequest });
  console.log(`[mcp] MCP server listening on :${PORT}`);
}
