/**
 * ============================================================================
 * im-qqbot-mcp —— QQ 通道（mini-service，端口 3130）
 * ============================================================================
 *
 * 机主令（v2.5.0）：QQ 接入改用现成 MCP Server「Pheobe-Southwood/qqbot-mcp」
 * （QQ 官方机器人 OpenAPI 封装，npx qqbot-mcp，MIT）。
 *
 * 实现形态——「stdio JSON-RPC 子进程」：
 * - qqbot-mcp 的 MCP server 是 stdio 模式（--mcp），本服务 spawn 它做宿主：
 *   凭证经环境变量注入（QQBOT_APP_ID / QQBOT_APP_SECRET），事件流自动启动
 *   （QQBOT_MCP_EVENT_TRANSPORT=websocket + QQBOT_MCP_EVENT_AUTOSTART=true
 *   ——它内部就是连 QQ 官方网关 api.bot.qq.com 的 WebSocket，与内置网关
 *   im-gateway 的 QQ 通道同一官方协议，互为替代可并存）；
 * - 本服务对网页暴露简单 HTTP（Caddy /api/im-qqbot-mcp?XTransformPort=3130），
 *   对内把 MCP tools/call（wait_events 长轮询 / reply_message / send_message /
 *   bot_status）翻译成「收消息 → 回复」的自动回复循环。
 *
 * 链路：
 *   QQ 用户私聊/@机器人 → QQ 官方 WS 网关 → qqbot-mcp 事件缓冲
 *     → 本服务 wait_events 长轮询（50s）
 *     → reply-engine.genReplies('qq', peer, text)（共享人设+LLM）
 *     → reply_message(target, msg_id, text) 被动回复逐条连发（条间 600~1400ms）
 *
 * 凭证：q.qq.com 开放平台创建机器人 → AppID + AppSecret（settings 消息通道页填）。
 * 持久化：local-qq.json（明文，与 im-gateway local-config.json 同风格）。
 *
 * 运行：bun --hot index.ts（端口硬编码 3130）
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { genReplies, noteOutgoing, engineSnapshot, readChannelHistory, describeImage } from '../_shared/reply-engine';

const PORT = 3130;
const HERE = dirname(fileURLToPath(import.meta.url));
const CRED_FILE = join(HERE, 'local-qq.json');
/** qqbot-mcp 的 CLI 入口（--mcp = stdio MCP server） */
const QQBOT_CLI = join(HERE, 'node_modules', 'qqbot-mcp', 'dist', 'cli.js');

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

// ---------------- 运行态 ----------------

interface Cred { appId: string; appSecret: string; savedAt: number }

let cred: Cred | null = null;
let proc: Bun.Subprocess<'pipe', 'pipe', 'pipe'> | null = null;
let rpcId = 0;
let autoReply = true;
let gatewayReady = false;
/** v2.5.2 凭证已判错（认证失败）：状态页展示「凭证有误」，重新填凭证启动后复位 */
let authFailed = false;
let lastError = '';
let lastMsgAt = 0;
let msgCount = 0;
let repliedCount = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const contacts = new Map<string, { peerType: 'c2c' | 'group'; lastText?: string; lastAt: number; count: number }>();
const processing = new Set<string>();
let loopRunning = false;
let stdoutBuf = '';

function loadCred(): void {
  try { cred = JSON.parse(readFileSync(CRED_FILE, 'utf8')) as Cred; } catch { cred = null; }
}

function saveCred(v: Cred): void {
  cred = v;
  try { writeFileSync(CRED_FILE, JSON.stringify(v)); } catch { /* 不拦流程 */ }
}

// ---------------- MCP stdio JSON-RPC ----------------

interface McpToolResult { content?: Array<{ type: string; text?: string }>; isError?: boolean }

function spawnServer(): boolean {
  if (proc) return true;
  if (!cred?.appId || !cred?.appSecret) { lastError = '缺 AppID/AppSecret'; return false; }
  try {
    proc = Bun.spawn(['node', QQBOT_CLI, '--mcp'], {
      cwd: HERE,
      env: {
        ...process.env,
        QQBOT_APP_ID: cred.appId,
        QQBOT_APP_SECRET: cred.appSecret,
        QQBOT_MCP_MODE: 'write',
        QQBOT_MCP_EVENT_TRANSPORT: 'websocket',
        QQBOT_MCP_EVENT_AUTOSTART: 'true',
      },
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    // 逐行解析 stdout（MCP stdio：一行一个 JSON-RPC 消息）
    void pumpStdout();
    void pumpStderr();
    // 子进程意外退出：清状态（前端能看到 lastError；认证失败场景不覆盖中文提示）
    void proc.exited.then((code) => {
      if (!authFailed) lastError = `qqbot-mcp 子进程退出（code=${code}）`;
      proc = null;
      gatewayReady = false;
      loopRunning = false;
      for (const [, p] of pending) p.reject(new Error('subprocess exited'));
      pending.clear();
    });
    return true;
  } catch (e) {
    lastError = '拉起 qqbot-mcp 失败：' + (e instanceof Error ? e.message.slice(0, 100) : String(e));
    return false;
  }
}

async function pumpStdout(): Promise<void> {
  if (!proc) return;
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      stdoutBuf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } };
          if (typeof msg.id === 'number' && pending.has(msg.id)) {
            const p = pending.get(msg.id)!;
            pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message || 'rpc error'));
            else p.resolve(msg.result);
          }
        } catch { /* 非 JSON 行忽略 */ }
      }
    }
  } catch { /* 流关闭 */ }
}

async function pumpStderr(): Promise<void> {
  if (!proc) return;
  const reader = proc.stderr.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const t = decoder.decode(value, { stream: true }).trim();
      if (t) console.log('[qqbot-mcp]', t.slice(0, 200));   // 排障线索进服务日志
    }
  } catch { /* 流关闭 */ }
}

function rpc(method: string, params?: Record<string, unknown>, timeoutMs = 70_000): Promise<unknown> {
  if (!proc) return Promise.reject(new Error('子进程未运行'));
  const id = ++rpcId;
  const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params: params ?? {} }) + '\n';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(method + ' 超时'));
    }, timeoutMs);
    pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    // Bun 的 stdin.write 是同步语义（返回字节数），不返回 Promise——try/catch 兜底
    try {
      proc!.stdin.write(payload);
    } catch (e) {
      pending.delete(id);
      clearTimeout(timer);
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

/** tools/call 快捷方式：返回解析后的 JSON（MCP text 内容二次 parse） */
async function callTool(name: string, args: Record<string, unknown> = {}, timeoutMs = 70_000): Promise<Record<string, unknown>> {
  const res = (await rpc('tools/call', { name, arguments: args }, timeoutMs)) as McpToolResult;
  const text = res?.content?.find((c) => c.type === 'text')?.text;
  if (res?.isError) throw new Error(text || `工具 ${name} 失败`);
  if (!text) return {};
  try { return JSON.parse(text) as Record<string, unknown>; } catch { return { raw: text }; }
}

/**
 * 认证类失败识别（v2.5.2 机主定调：认证类失败自动重试没有意义——凭证错重试永远错，
 * 连发只会白等/触发锁定；只有人工重新填凭证才能解决）。
 * QQ 官方 API 假凭证回 `{"code":100007,"message":"appid invalid"}`，
 * qqbot-mcp 内部包装成事件流 fatal：`Event transport is websocket but the gateway is fatal.`
 */
function isAuthFailureError(msg: string): boolean {
  return /gateway is fatal|appid invalid|appsecret|secret invalid|invalid app|100007|10014[0-9]?|unauthorized|auth.*fail/i.test(msg);
}

const AUTH_FAIL_MSG = 'QQ 凭证认证失败：AppID / AppSecret 不正确——自动重试已停止，请到 设置 → ClawBot 核对凭证后重新点「启动」';

// ---------------- 事件处理 ----------------

interface QqEventData {
  author?: { id?: string; openid?: string; member_openid?: string };
  group_openid?: string;
  content?: string;
  msg_id?: string;
  timestamp?: string;
  /** v2.5.3 入站附件（官方把用户发的图/文件以 attachments 下发，url 是 QQ 服务器直链） */
  attachments?: Array<{ content_type?: string; url?: string; image_url?: string }>;
}

interface QqEvent { seq?: number; type?: string; data?: QqEventData }

function eventPeer(ev: QqEvent): { peerType: 'c2c' | 'group'; peerId: string; msgId: string } | null {
  const d = ev.data ?? {};
  const msgId = String(d.msg_id ?? '');
  if (ev.type === 'C2C_MESSAGE_CREATE') {
    const uid = String(d.author?.openid || d.author?.id || '');
    if (!uid || !msgId) return null;
    return { peerType: 'c2c', peerId: uid, msgId };
  }
  if (ev.type === 'GROUP_AT_MESSAGE_CREATE') {
    const gid = String(d.group_openid ?? '');
    if (!gid || !msgId) return null;
    return { peerType: 'group', peerId: gid, msgId };
  }
  return null;
}

/** v2.5.3 入站图片 URL 提取（attachments）：官方直链（临时有效）去重后取第一张（≤2MB） */
function qqImageUrls(ev: QqEvent): string[] {
  const out: string[] = [];
  for (const a of ev.data?.attachments ?? []) {
    const u = String(a?.url || a?.image_url || '');
    if (u && /^https?:\/\//i.test(u) && !out.includes(u)) out.push(u);
  }
  return out.slice(0, 1);
}

async function handleEvent(ev: QqEvent): Promise<void> {
  const hit = eventPeer(ev);
  let text = String(ev.data?.content ?? '').trim();
  if (!hit) return;
  // v2.5.3 入站图片识图：content 里的 markdown 图（旧形态）+ attachments（新形态）→
  // 识图描述拼进上下文；识不出退占位（AI 知道对方发了图但看不到）
  const imgUrls = qqImageUrls(ev);
  if (imgUrls.length > 0) {
    const desc = await describeImage({ url: imgUrls[0] });
    const imgText = desc ? `（对方发来一张图片：${desc}）` : '（对方发来一张图片，内容看不到）';
    text = text ? `${text}\n${imgText}` : imgText;
  }
  if (!text) return;
  lastMsgAt = Date.now();
  msgCount++;
  const key = hit.peerType + ':' + hit.peerId;
  const c = contacts.get(key) || { peerType: hit.peerType, lastAt: 0, count: 0 };
  contacts.set(key, { peerType: hit.peerType, lastText: text.slice(0, 60), lastAt: Date.now(), count: c.count + 1 });
  if (!autoReply) return;
  if (processing.has(key)) return;
  processing.add(key);
  try {
    const out = await genReplies('qq', key, text);
    if (out.ok) {
      for (const line of out.replies) {
        try {
          await callTool('reply_message', {
            target: { type: hit.peerType, id: hit.peerId },
            msg_id: hit.msgId,
            text: line,
          });
          repliedCount++;
        } catch { /* 单条失败继续（被动回复 msg_id 有时效，超时就停） */ break; }
        await new Promise((r) => setTimeout(r, 600 + Math.floor(Math.random() * 800)));
      }
    } else if (out.error === 'no-persona') {
      try {
        await callTool('reply_message', { target: { type: hit.peerType, id: hit.peerId }, msg_id: hit.msgId, text: '（我这边还没配置好，稍后再试）' });
      } catch { /* 忽略 */ }
    } else {
      lastError = out.error || 'LLM 失败';
    }
  } finally {
    processing.delete(key);
  }
}

/** 事件长轮询主循环（wait_events 50s 挂起；单次批量处理完再续） */
async function eventLoop(): Promise<void> {
  if (loopRunning) return;
  loopRunning = true;
  while (loopRunning && proc) {
    try {
      const res = await callTool('wait_events', {
        types: ['C2C_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE'],
        timeout_ms: 50_000,
        limit: 20,
      }, 70_000);
      gatewayReady = true;
      lastError = '';
      const events = (res.events ?? []) as QqEvent[];
      for (const ev of events) {
        if (!loopRunning) break;
        await handleEvent(ev);
      }
    } catch (e) {
      if (!loopRunning) break;
      const msg = e instanceof Error ? e.message : String(e);
      // v2.5.2 认证类失败：立即停止重试循环（凭证错重试无意义），标记「凭证有误」交人工
      if (isAuthFailureError(msg)) {
        authFailed = true;
        loopRunning = false;
        stopProc('凭证认证失败');
        lastError = AUTH_FAIL_MSG;
        console.log('[im-qqbot-mcp] 认证失败（凭证错）：停止自动重试，等人工重新填凭证');
        break;
      }
      lastError = msg.slice(0, 140);
      await new Promise((r) => setTimeout(r, 4_000));
    }
  }
}

// ---------------- 生命周期 ----------------

async function start(appId?: string, appSecret?: string): Promise<{ ok: boolean; msg: string }> {
  const id = (appId || cred?.appId || '').trim();
  const sec = (appSecret || cred?.appSecret || '').trim();
  if (!id || !sec) return { ok: false, msg: '缺 AppID / AppSecret（q.qq.com 开放平台 → 机器人管理获取）' };
  if (proc && cred?.appId === id) {
    return { ok: true, msg: '已在运行' };
  }
  stopProc('换凭证');
  authFailed = false;                  // v2.5.2 重新启动即解除「凭证有误」标记
  saveCred({ appId: id, appSecret: sec, savedAt: Date.now() });
  if (!spawnServer()) return { ok: false, msg: lastError };
  try {
    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'cove-qq-bridge', version: '1.0' },
    }, 15_000);
    try { proc!.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'); } catch { /* 忽略 */ }
    // 事件流 AUTOSTART 已开；bot_status 确认网关状态（fatal 事件流：认证失败交 eventLoop 的识别处理）
    void callTool('bot_status', {}, 20_000).then((st) => {
      const gs = (st as { gateway_state?: string }).gateway_state;
      gatewayReady = gs === 'ready';
      if (!gatewayReady && !authFailed) lastError = 'QQ 网关未就绪（' + String(gs) + '）：检查 AppID/Secret 与事件订阅配置';
    }).catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : 'bot_status 失败';
      if (isAuthFailureError(msg)) {
        authFailed = true;
        lastError = AUTH_FAIL_MSG;
      } else if (!authFailed) {
        lastError = msg.slice(0, 120);
      }
    });
    void eventLoop();
    return { ok: true, msg: 'QQ 通道已启动（WebSocket 事件流）' };
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
    stopProc('初始化失败');
    return { ok: false, msg: 'MCP 初始化失败：' + lastError.slice(0, 120) };
  }
}

function stopProc(reason: string): void {
  loopRunning = false;
  if (proc) {
    try { proc.kill(); } catch { /* 幂等 */ }
    proc = null;
  }
  gatewayReady = false;
  console.log(`[im-qqbot-mcp] 停止：${reason}`);
}

// ---------------- HTTP ----------------

function statusJson() {
  return {
    ok: true,
    running: Boolean(proc),
    gatewayReady,
    authFailed,
    appId: cred?.appId || '',
    autoReply,
    replied: repliedCount,
    msgCount,
    lastMsgAt,
    lastError: lastError || undefined,
    contacts: Array.from(contacts.entries()).map(([key, v]) => ({ key, ...v })).slice(-50),
    engine: engineSnapshot(),
  };
}

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method === 'GET') return Response.json(statusJson(), { headers: CORS });
    if (req.method !== 'POST') return Response.json({ ok: false, msg: 'method' }, { status: 405, headers: CORS });
    let body: Record<string, unknown> = {};
    try { body = (await req.json()) as Record<string, unknown>; } catch { /* 空 body */ }
    const op = String(body.op ?? '');
    switch (op) {
      case 'start': return Response.json(await start(String(body.appId ?? ''), String(body.appSecret ?? '')), { headers: CORS });
      case 'stop': {
        stopProc('用户停止');
        return Response.json({ ok: true, msg: '已停止（凭证保留）' }, { headers: CORS });
      }
      case 'auto': {
        autoReply = Boolean(body.on);
        return Response.json({ ok: true, msg: autoReply ? '自动回复已开启' : '已关闭（只收不回）' }, { headers: CORS });
      }
      case 'send': {
        // 主动发（AI 工具/UI 测试）：targetType c2c/group + id + text
        const text = String(body.text ?? '').trim();
        const targetType = body.targetType === 'group' ? 'group' : 'c2c';
        const id = String(body.targetId ?? body.id ?? '').trim();
        if (!proc) return Response.json({ ok: false, msg: '通道未运行' }, { headers: CORS });
        if (!text || !id) return Response.json({ ok: false, msg: '缺 targetId 或 text' }, { headers: CORS });
        try {
          await callTool('send_message', { target: { type: targetType, id }, text });
          noteOutgoing('qq', targetType + ':' + id, text);
          repliedCount++;
          return Response.json({ ok: true, msg: '已发送' }, { headers: CORS });
        } catch (e) {
          return Response.json({ ok: false, msg: (e instanceof Error ? e.message : '发送失败').slice(0, 140) }, { headers: CORS });
        }
      }
      case 'channel-history': {
        // v2.5.1 网站单向同步：真机 QQ 上聊的记录合进网站的 QQ 聊天界面（只拉不推）
        return Response.json({ ok: true, channel: 'qq', history: readChannelHistory('qq') }, { headers: CORS });
      }
      default:
        return Response.json({ ok: false, msg: '未知 op: ' + (op || '(空)') }, { status: 400, headers: CORS });
    }
  },
});

// ---------------- 启动自恢复 ----------------

loadCred();
if (cred?.appId && cred?.appSecret) {
  console.log(`[im-qqbot-mcp] 发现凭证（AppID=${cred.appId}），自动启动…`);
  void start();
} else {
  console.log('[im-qqbot-mcp] 暂无凭证：等待 设置 → 消息通道 填入 AppID/AppSecret');
}

console.log(`[im-qqbot-mcp] QQ 通道服务就绪 :${server.port}`);
