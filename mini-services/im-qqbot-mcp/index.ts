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
 * v2.5.4 修复（机主反馈「QQ 显示 Event transport is websocket but the gateway…」）：
 * - 网关非 ready 时 wait_events 抛的英文 JSON 原文糊脸 → 全部译成人话：
 *   connecting/reconnecting（瞬时态）→「QQ 网关连接中…」；fatal / 深层错误含
 *   「机器人不存在」等凭证错 → 判「凭证有误」停循环（机主令：认证失败不自动重试）；
 * - 启动即验网关（最多 12s 查 event_stream_status）：凭证错当场返回 ok:false，
 *   前端弹窗直说「AppID/AppSecret 不正确」，不用等 90s 循环才发现；
 * - 防僵尸：bun --hot 模块重载会丢掉旧模块的子进程引用（旧子进程变成孤儿挂在
 *   内存里）——子进程/服务器登记到 globalThis，重载时先杀上一代；启动前再扫一遍
 *   遗留的 cli.js 孤儿（历史包袱也能清干净）。
 *
 * 运行：bun --hot index.ts（端口硬编码 3130）
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { genReplies, noteOutgoing, engineSnapshot, readChannelHistory, describeImage, setChannelReplyCount, getChannelReplyCount } from '../_shared/reply-engine';
import { saveInboundImage } from '../_shared/im-img';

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

/** v2.5.4 globalThis 登记（bun --hot 重载防孤儿）：模块重评估时上一代的子进程/服务器
 *  引用会随旧模块一起丢，子进程却还活着 → 僵尸。登记到全局，新一代模块加载时先收掉。 */
const G = globalThis as unknown as {
  __qqbotBridgeProc?: Bun.Subprocess<'pipe', 'pipe', 'pipe'> | null;
  __qqbotBridgeSrv?: { stop: (force?: boolean) => void; port: number } | null;
};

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
  if (childAlive()) return true;
  if (!cred?.appId || !cred?.appSecret) { lastError = '缺 AppID/AppSecret'; return false; }
  killOrphanChildren();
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
    G.__qqbotBridgeProc = proc;
    // 逐行解析 stdout（MCP stdio：一行一个 JSON-RPC 消息）
    void pumpStdout();
    void pumpStderr();
    /* 子进程意外退出：清状态（前端能看到 lastError；认证失败场景不覆盖中文提示）。
       v2.5.11 根修「MCP 初始化失败：subprocess exited」：退出处理器只处理【自己这一代】——
       旧代被 stopProc 杀掉后 exit 事件晚到几毫秒才触发，恰好落在新子进程 spawn 之后——
       旧处理器无守卫会①把新子进程刚挂进 pending 的 initialize 一并 reject（start() 误报
       「MCP 初始化失败：subprocess exited」）②无条件把模块级 proc 置空（新子进程沦为
       无人管理的孤儿：网关其实连上了，状态页却显示未运行）。加 proc === child 守卫后，
       旧代的退出只清旧代自己的登记，不再波及新一代。 */
    const child = proc;
    void child.exited.then((code) => {
      if (proc !== child) return; // 退出的是旧代子进程——新一代已接管，安静收场
      if (!authFailed) lastError = `qqbot-mcp 子进程退出（code=${code}）——请重新点「启动」`;
      if (G.__qqbotBridgeProc === proc) G.__qqbotBridgeProc = null;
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

/** 子进程是否还活着（exitCode/signalCode 在退出后被赋值） */
function childAlive(): boolean {
  return Boolean(proc && proc.exitCode === null && proc.signalCode === null);
}

/** v2.5.4 清遗留孤儿：按命令行特征扫掉所有旧代 qqbot-mcp 子进程
 *  （globalThis 登记只管得到上一代；更早/外部遗留的用 pkill 兑底清干净）。 */
function killOrphanChildren(): void {
  const prev = G.__qqbotBridgeProc;
  if (prev && prev !== proc) {
    try { prev.kill(); } catch { /* 幂等 */ }
  }
  G.__qqbotBridgeProc = null;
  try {
    Bun.spawnSync(['pkill', '-f', 'qqbot-mcp/dist/cli.js']);
  } catch { /* 无 pkill 环境就算了（globalThis 兜底仍在） */ }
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
 * QQ 官方 API 假凭证回 `{"code":100007,"message":"appid invalid"}` 或
 * `机器人不存在`，qqbot-mcp 内部包装成事件流 fatal：`Event transport is websocket
 * but the gateway is fatal.`
 */
function isAuthFailureError(msg: string): boolean {
  return /gateway is fatal|机器人不存在|机器人被禁|appid invalid|appsecret|secret invalid|invalid app|100007|100016|10014[0-9]?|unauthorized|auth.*fail/i.test(msg);
}

const AUTH_FAIL_MSG = 'QQ 凭证认证失败：机器人不存在或凭证不正确——自动重试已停止。检查填的是 q.qq.com 开放平台的 AppID/AppSecret（9~11 位纯数字 AppID + 对应 Secret），企业微信的凭证不能用在 QQ。核对后重新点「启动」';

/** wait_events 在网关非 ready 时抛的英文原文里拍出网关状态（connecting/fatal/…） */
function parseGatewayState(msg: string): string | null {
  const m = msg.match(/gateway is (\w+)/i);
  return m ? m[1].toLowerCase() : null;
}

/** 查网关底层真实错误（event_stream_status → gateway.last_error，如「机器人不存在」） */
async function probeGatewayError(): Promise<string> {
  try {
    const st = (await callTool('event_stream_status', {}, 12_000)) as { gateway?: { last_error?: string } };
    return String(st?.gateway?.last_error ?? '').trim();
  } catch { return ''; }
}

/** 启动即验网关（v2.5.4）：最多等 timeoutMs，查 event_stream_status 直到出结果。
 * ready → 正常；fatal / 深层错误是凭证错 → 判死（机主令：认证失败不自动重试）；
 * 超时仍在 connecting → 交 eventLoop 继续盯（90s 后查根因）。
 * v2.5.7（机主令「启动通道失败：signal timed out」根修）：单次 callTool 超时受
 * 剩余 deadline 约束（旧版每次最多 10s，两轮就 22s+ 超过前端 20s 超时——前端等不到
 * 回包报「连不上通道服务：signal timed out」，其实服务还在跑）；fatal 时把深层错误带回。 */
async function awaitGatewayVerdict(timeoutMs: number): Promise<{ ready: boolean; authFailed: boolean; deep?: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && childAlive()) {
    try {
      const remain = Math.max(3_000, deadline - Date.now());
      const st = (await callTool('event_stream_status', {}, Math.min(10_000, remain))) as { gateway?: { state?: string; last_error?: string } };
      const state = String(st?.gateway?.state ?? '');
      const deep = String(st?.gateway?.last_error ?? '');
      if (state === 'ready') return { ready: true, authFailed: false };
      if (state === 'fatal' || isAuthFailureError(deep)) return { ready: false, authFailed: true, deep: deep || state };
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (isAuthFailureError(m)) return { ready: false, authFailed: true, deep: m };
    }
    await new Promise((r) => setTimeout(r, 1_500));
  }
  return { ready: false, authFailed: false };
}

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

/** v2.5.8 入站图片落盘（public/im-img）：网站聊天界面显示真图（不只显示描述）。失败返回 ''。 */
async function qqImageSave(url: string): Promise<string> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) return '';
    const bytes = new Uint8Array(await r.arrayBuffer());
    return saveInboundImage(bytes) ?? '';
  } catch {
    return '';
  }
}

async function handleEvent(ev: QqEvent): Promise<void> {
  const hit = eventPeer(ev);
  let text = String(ev.data?.content ?? '').trim();
  if (!hit) return;
  // v2.5.8 入站图片：① 下载落盘（public/im-img）——网站聊天界面显示真图（机主令「网页上
  // 显示的是图片描述，不是真正的图片」根修）；② 识图描述拼进上下文（旧链路不变）。
  let imgPath = '';
  const imgUrls = qqImageUrls(ev);
  if (imgUrls.length > 0) {
    imgPath = await qqImageSave(imgUrls[0]);
    const desc = await describeImage({ url: imgUrls[0] });
    const imgText = desc ? `（对方发来一张图片：${desc}）` : '（对方发来一张图片，内容看不到）';
    text = text ? `${text}\n${imgText}` : imgText;
  }
  if (!text && !imgPath) return;
  lastMsgAt = Date.now();
  msgCount++;
  const key = hit.peerType + ':' + hit.peerId;
  const c = contacts.get(key) || { peerType: hit.peerType, lastAt: 0, count: 0 };
  contacts.set(key, { peerType: hit.peerType, lastText: text.slice(0, 60), lastAt: Date.now(), count: c.count + 1 });
  if (!autoReply) return;
  if (processing.has(key)) return;
  processing.add(key);
  try {
    const out = await genReplies('qq', key, text, imgPath || undefined);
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
let notReadySince = 0;   // v2.5.4 网关非 ready 起点（瞬时态静等，90s 仍连不上查根因）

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
      notReadySince = 0;
      lastError = '';
      const events = (res.events ?? []) as QqEvent[];
      for (const ev of events) {
        if (!loopRunning) break;
        await handleEvent(ev);
      }
    } catch (e) {
      if (!loopRunning || !proc) break;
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
      // v2.5.4 译人话：wait_events 在网关非 ready 时抛英文
      // "Event transport is websocket but the gateway is X"——原文 JSON 直接糊
      // 用户脸上看不懂；v2.5.7（机主令「一直显示正在连接」根修）：fatal 等非瞬时态
      // 立即查根因判死（旧版不管 fatal 还是 connecting 都先等 90s——凭证错也白等 90 秒，
      // 状态页一直挂着「连接中」）；只有 connecting/reconnecting 瞬时态才静等 90s 兜底
      const gs = parseGatewayState(msg);
      if (gs) {
        if (gs === 'connecting' || gs === 'reconnecting') {
          if (!notReadySince) notReadySince = Date.now();
          if (Date.now() - notReadySince > 90_000) {
            const deepErr = await probeGatewayError();
            if (isAuthFailureError(deepErr)) {
              authFailed = true;
              loopRunning = false;
              stopProc('凭证认证失败');
              lastError = AUTH_FAIL_MSG;
              console.log('[im-qqbot-mcp] 认证失败（凭证错）：停止自动重试，等人工重新填凭证');
              break;
            }
            lastError = deepErr
              ? `QQ 网关连不上：${deepErr.slice(0, 80)}——请核对 AppID/AppSecret（q.qq.com 机器人管理）后重新点「启动」`
              : 'QQ 网关长时间（90 秒+）连不上：请核对 AppID / AppSecret 是否正确后重新点「启动」';
          } else {
            lastError = 'QQ 网关连接中…';
          }
        } else {
          // fatal 等终态：立即查根因（机器人不存在/凭证错 → 判死停循环；其余等下轮）
          const deepNow = await probeGatewayError();
          if (isAuthFailureError(deepNow) || gs === 'fatal') {
            authFailed = true;
            loopRunning = false;
            stopProc('凭证认证失败');
            lastError = AUTH_FAIL_MSG + (deepNow ? `（QQ 官方返回：${deepNow.slice(0, 60)}）` : '');
            console.log('[im-qqbot-mcp] 网关终态 ' + gs + '：停止自动重试，等人工重新填凭证');
            break;
          }
          lastError = `QQ 网关状态异常：${deepNow ? deepNow.slice(0, 80) : gs}——请核对 AppID/AppSecret 后重新点「启动」`;
        }
      } else {
        lastError = msg.slice(0, 140);
      }
      await new Promise((r) => setTimeout(r, 4_000));
    }
  }
}

// ---------------- 生命周期 ----------------

async function start(appId?: string, appSecret?: string): Promise<{ ok: boolean; msg: string }> {
  const id = (appId || cred?.appId || '').trim();
  const sec = (appSecret || cred?.appSecret || '').trim();
  if (!id || !sec) return { ok: false, msg: '缺 AppID / AppSecret（q.qq.com 开放平台 → 机器人管理获取）' };
  if (childAlive() && cred?.appId === id) {
    return { ok: true, msg: '已在运行' };
  }
  stopProc('换凭证');
  authFailed = false;                  // v2.5.2 重新启动即解除「凭证有误」标记
  notReadySince = 0;
  saveCred({ appId: id, appSecret: sec, savedAt: Date.now() });
  if (!spawnServer()) return { ok: false, msg: lastError };
  try {
    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'cove-qq-bridge', version: '1.0' },
    }, 15_000);
    try { proc!.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'); } catch { /* 忽略 */ }
    void eventLoop();
    // v2.5.4 启动即验网关（最多 12s）：凭证错当场判死返回，前端弹窗直说原因——
    // 不用等用户看状态页的 lastError 才知道凭证错了（机主令：认证失败不自动重试）
    const verdict = await awaitGatewayVerdict(12_000);
    if (verdict.authFailed) {
      authFailed = true;
      loopRunning = false;
      stopProc('凭证认证失败');
      lastError = AUTH_FAIL_MSG + (verdict.deep ? `（QQ 官方返回：${verdict.deep.slice(0, 60)}）` : '');
      console.log('[im-qqbot-mcp] 认证失败（凭证错）：停止自动重试，等人工重新填凭证');
      return { ok: false, msg: lastError };
    }
    gatewayReady = verdict.ready;
    return { ok: true, msg: verdict.ready ? 'QQ 通道已启动（网关已就绪）' : 'QQ 通道已启动，网关连接中…（就绪后自动回复）' };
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
    if (G.__qqbotBridgeProc === proc) G.__qqbotBridgeProc = null;
    proc = null;
  }
  gatewayReady = false;
  console.log(`[im-qqbot-mcp] 停止：${reason}`);
}

// ---------------- HTTP ----------------

// v2.5.4 收上一代（bun --hot 重载后旧代还在跑）：先杀旧子进程/停旧服务器/扫遗留孤儿，
// 再起本代服务器——必须放在 Bun.serve 之前（放尾部会把自己刚起的服务器停掉）。
// 保证任意时刻只有一代在干活。
if (G.__qqbotBridgeProc && G.__qqbotBridgeProc !== proc) {
  try { G.__qqbotBridgeProc.kill(); } catch { /* 幂等 */ }
}
if (G.__qqbotBridgeSrv) {
  try { G.__qqbotBridgeSrv.stop(true); } catch { /* 幂等 */ }
  G.__qqbotBridgeSrv = null;
}
killOrphanChildren();

function statusJson() {
  return {
    ok: true,
    running: childAlive(),
    gatewayReady,
    authFailed,
    appId: cred?.appId || '',
    autoReply,
    replied: repliedCount,
    msgCount,
    lastMsgAt,
    lastError: lastError || undefined,
    contacts: Array.from(contacts.entries()).map(([key, v]) => ({ key, ...v })).slice(-50),
    engine: engineSnapshot('qq'),
    replyCount: getChannelReplyCount('qq'),
  };
}

G.__qqbotBridgeSrv = Bun.serve({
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
        if (!childAlive()) return Response.json({ ok: false, msg: '通道未运行' }, { headers: CORS });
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
      case 'reply-count': {
        // v2.5.5 连发条数跟随网站选择（im-channel-sync 每轮推送绑定角色会话的档位）
        const n = Math.max(1, Math.min(30, Math.floor(Number(body.n) || 8)));
        setChannelReplyCount('qq', n);
        return Response.json({ ok: true, msg: `连发条数已设为 ${n} 条` }, { headers: CORS });
      }
      default:
        return Response.json({ ok: false, msg: '未知 op: ' + (op || '(空)') }, { status: 400, headers: CORS });
    }
  },
});
const server = G.__qqbotBridgeSrv;

// ---------------- 启动自恢复 ----------------

loadCred();
if (cred?.appId && cred?.appSecret) {
  console.log(`[im-qqbot-mcp] 发现凭证（AppID=${cred.appId}），自动启动…`);
  void start();
} else {
  console.log('[im-qqbot-mcp] 暂无凭证：等待 设置 → 消息通道 填入 AppID/AppSecret');
}

console.log(`[im-qqbot-mcp] QQ 通道服务就绪 :${server.port}`);
