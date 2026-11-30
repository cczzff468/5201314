/**
 * ============================================================================
 * im-wecom —— 企业微信智能机器人通道（mini-service，端口 3140）
 * ============================================================================
 *
 * 机主令（v2.5.0）：用官方现成 SDK 接入企业微信，让谢予安在企微里可聊。
 *
 * 为什么是「智能机器人 + 长连接」：
 * - 企微「智能机器人」是官方为 AI Agent 开的通道（区别于只能 webhook 的
 *   老式群机器人）：创建后在企微后台拿到 Bot ID + Secret 即可，不需要
 *   企业认证、不需要公网 IP/回调 URL——客户端主动 wss 出站连接
 *   （wss://openws.work.weixin.qq.com），和 QQ 官方 WS 同一个思路；
 * - 官方 Node SDK @wecom/aibot-node-sdk（WecomTeam 维护）把认证帧/心跳/
 *   指数退避重连/消息解析/流式回复全包了——自研协议没有意义，直接用。
 *
 * 链路：
 *   企业微信用户发消息 → wss 推送 aibot_msg_callback（message.text 事件）
 *     → reply-engine.genReplies('wecom', userid, text)（共享人设+LLM）
 *     → wsClient.reply(frame, {msgtype:'text',...}) 逐条连发（对齐 im-gateway
 *       的真人连发节奏，条间 600~1400ms 随机）
 *
 * HTTP（经 Caddy 网关：浏览器 fetch /api/im-wecom?XTransformPort=3140）：
 * - GET  → 状态 JSON（connected/authed/autoReply/replied/contacts/engine）
 * - POST {op:'start', botId, secret} → 连接（凭证持久化 local-wecom.json，
 *   重启自动恢复；同凭证已在跑则幂等返回）
 * - POST {op:'stop'} → 断开
 * - POST {op:'auto', on:bool} → 自动回复开关（默认开；关了只收不回）
 * - POST {op:'send', chatId, text} → 主动推送（AI 工具/UI 测试用）
 * - POST {op:'channel-history'} → 本通道全部分桶历史（网站单向同步拉取：企微聊天
 *   记录合进网站的微信聊天界面；旧 op:history 保留同名返回）
 *
 * 运行：bun --hot index.ts（端口硬编码 3140）
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import AiBot from '@wecom/aibot-node-sdk';
import type { WsFrame } from '@wecom/aibot-node-sdk';
import { genReplies, noteOutgoing, engineSnapshot, readHistory, readChannelHistory, describeImage } from '../_shared/reply-engine';

const PORT = 3140;
const HERE = dirname(fileURLToPath(import.meta.url));
const CRED_FILE = join(HERE, 'local-wecom.json');

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

// ---------------- 运行态 ----------------

interface Cred { botId: string; secret: string; savedAt: number }

let cred: Cred | null = null;          // 当前凭证（内存）
let client: InstanceType<typeof AiBot.WSClient> | null = null;
let wantStop = false;                  // 用户主动 stop 后不再自动重连（SDK 内部重连照跑，但状态标记停）
let autoReply = true;                  // 自动回复开关
let authed = false;
/** v2.5.2 凭证已判错（认证失败）：徽标/状态页展示「凭证有误」，重新填写凭证启动后才复位 */
let authFailed = false;
let lastError = '';
let repliedCount = 0;
let msgCount = 0;
const contacts = new Map<string, { name?: string; lastText?: string; lastAt: number; count: number }>();
let lastMsgAt = 0;

/** 连续回复节流：同一对端 3 秒内多条消息合并处理（防企微侧重发风暴） */
const processing = new Set<string>();

function loadCred(): void {
  try {
    cred = JSON.parse(readFileSync(CRED_FILE, 'utf8')) as Cred;
  } catch {
    cred = null;
  }
}

function saveCred(v: Cred): void {
  cred = v;
  try {
    writeFileSync(CRED_FILE, JSON.stringify(v));
  } catch { /* 磁盘异常不拦连接 */ }
}

// ---------------- 连接管理 ----------------

function statusJson() {
  return {
    ok: true,
    running: Boolean(client) && !wantStop,
    authed,
    authFailed,
    botId: cred?.botId || '',
    autoReply,
    replied: repliedCount,
    msgCount,
    lastMsgAt,
    lastError: lastError || undefined,
    contacts: Array.from(contacts.entries()).map(([id, v]) => ({ userId: id, ...v })).slice(-50),
    engine: engineSnapshot(),
  };
}

function disconnect(): void {
  try { client?.disconnect(); } catch { /* 幂等 */ }
  client = null;
  authed = false;
}

async function connect(botId: string, secret: string): Promise<{ ok: boolean; msg: string }> {
  if (!botId || !secret) return { ok: false, msg: '缺 botId 或 secret（企业微信后台 → 应用管理 → 智能机器人 创建后获取）' };
  if (client && cred?.botId === botId && authed) return { ok: true, msg: '已在运行' };
  disconnect();
  saveCred({ botId, secret, savedAt: Date.now() });
  wantStop = false;
  authFailed = false;                   // v2.5.2 重新启动即解除「凭证有误」标记
  lastError = '';
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean, msg: string) => {
      if (!settled) { settled = true; resolve({ ok, msg }); }
    };
    try {
      const ws = new AiBot.WSClient({
        botId,
        secret,
        maxReconnectAttempts: -1,       // 常驻：无限重连（SDK 指数退避 1s→30s）
        // v2.5.2 认证类失败零重试（机主定调：凭证错重试无意义——连发 N 次只会白等；
        // 0 = 第一次认证失败即抛 WSAuthFailureError，立即断开交人工重新填凭证）
        maxAuthFailureAttempts: 0,
      });
      client = ws;
      ws.on('authenticated', () => {
        authed = true;
        authFailed = false;
        lastError = '';
        done(true, '企业微信机器人已连接');
      });
      ws.on('message.text', (frame: WsFrame) => { void handleText(frame); });
      // v2.5.3 图片：下载 + AES-256-CBC 解密（官方 aeskey）→ 识图模型转描述（识不出退占位）
      ws.on('message.image', (frame: WsFrame) => { void handleImage(frame); });
      // 语音/文件：v1 统一回文字（对方知道这条通道暂时看不了媒体）
      ws.on('message.voice', (frame: WsFrame) => { void handleMediaFallback(frame, '语音'); });
      ws.on('message.file', (frame: WsFrame) => { void handleMediaFallback(frame, '文件'); });
      ws.on('event.enter_chat', () => { /* 进会话事件：不自动发欢迎语（真人不会这么干） */ });
      // 认证失败（凭证错）：v2.5.2 零重试——第一次失败即断开并标记「凭证有误」，
      // 等人工重新填凭证（SDK 的 WSAuthFailureError message 是英文原文
      // 「Max auth failure attempts exceeded (N)」，这里翻译成人话交 UI）
      ws.on('error', (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        const isAuthFailure =
          (err instanceof Error && err.name === 'WSAuthFailureError') ||
          /WS_AUTH_FAILURE|Max auth failure|auth(entical)?\s*(fail|denied|invalid)/i.test(msg);
        if (isAuthFailure) {
          authFailed = true;
          lastError = '认证失败：Bot ID / Secret 不正确（请重新填写后再启动；自动重试已停止）';
          disconnect();
          done(false, lastError);
        } else {
          lastError = msg.slice(0, 120);
        }
      });
      ws.on('disconnected', () => { authed = false; });
      ws.connect();
      // 8 秒没等到 authenticated 也放行（可能网络慢，SDK 会继续重试；状态页能看到进展）
      setTimeout(() => {
        if (authFailed) return;   // 认证失败已即时返回，不覆盖结果
        done(authed, authed ? '已连接' : '连接中（网络较慢，稍后看状态）');
      }, 8_000);
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      disconnect();
      done(false, lastError);
    }
  });
}

// ---------------- 消息处理 ----------------

function framePeer(frame: WsFrame): { peer: string; name?: string } {
  const body = (frame.body ?? {}) as Record<string, unknown>;
  const sender = (body.sender as string) || (body.from as Record<string, unknown> as unknown as string) || '';
  const name = (body.sender_name as string) || (body.username as string) || undefined;
  // 兜底：任何能取到的字符串 id
  const peer = String(sender || body.userid || body.chatid || body.chat_id || '');
  return { peer, name };
}

async function handleText(frame: WsFrame): Promise<void> {
  const body = (frame.body ?? {}) as Record<string, unknown>;
  const content = String((body.text as Record<string, unknown>)?.content ?? '').trim();
  const { peer, name } = framePeer(frame);
  if (!content) return;
  lastMsgAt = Date.now();
  msgCount++;
  if (peer) {
    const c = contacts.get(peer) || { lastAt: 0, count: 0 };
    contacts.set(peer, { name, lastText: content.slice(0, 60), lastAt: Date.now(), count: c.count + 1 });
  }
  if (!autoReply || wantStop) return;
  if (processing.has(peer)) return;  // 上一条还在生成，跳过本条（节流防风暴）
  processing.add(peer);
  try {
    const out = await genReplies('wecom', peer, content);
    if (out.ok) {
      for (const line of out.replies) {
        try {
          await client?.reply(frame, { msgtype: 'text', text: { content: line } });
          repliedCount++;
        } catch { /* 单条失败继续下一条 */ }
        await sleep(600 + Math.floor(Math.random() * 800));   // 真人节奏
      }
    } else if (out.error === 'no-persona') {
      await client?.reply(frame, { msgtype: 'text', text: { content: '（我这边还没配置好，稍后再试）' } });
    } else {
      lastError = out.error || 'LLM 失败';
    }
  } finally {
    processing.delete(peer);
  }
}

/** v2.5.3 入站图片识图：官方 image.url（5 分钟内有效）下载 → aeskey（base64，AES-256-CBC，
 *  IV = 密钥前 16 字节）解密（与官方 SDK decryptFile 同构）→ base64 → 识图模型转描述。
 *  识图链路（识图模型→主模型）都失败时退占位，不影响收发。 */
async function handleImage(frame: WsFrame): Promise<void> {
  const body = (frame.body ?? {}) as Record<string, unknown>;
  const { peer } = framePeer(frame);
  lastMsgAt = Date.now();
  msgCount++;
  if (!autoReply || wantStop || !peer) return;
  let desc: string | null = null;
  try {
    const img = (body.image ?? {}) as { url?: string; aeskey?: string };
    const url = String(img.url || '');
    if (url && /^https?:\/\//i.test(url)) {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 0 && buf.length <= 8 * 1024 * 1024) {
          let plain = buf;
          if (img.aeskey) {
            try {
              // 与 SDK decryptFile 同构：base64 密钥，IV = 密钥前 16 字节；企微对末块不满 16
              // 字节的 padding 与 Node 默认不同——先去自动 padding 手动按 PKCS#7 剥
              const key = Buffer.from(String(img.aeskey), 'base64');
              const iv = key.subarray(0, 16);
              const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
              decipher.setAutoPadding(false);
              const decrypted = Buffer.concat([decipher.update(buf), decipher.final()]);
              const padLen = decrypted[decrypted.length - 1];
              const okPad = padLen >= 1 && padLen <= 32 && padLen <= decrypted.length;
              const cut = okPad ? decrypted.subarray(0, decrypted.length - padLen) : decrypted;
              // 图片魔数嗅探：解密不对（密钥不匹配/非图）时退原始字节再试
              const isImg = (b: Buffer): boolean =>
                b.length > 12 &&
                ((b[0] === 0xff && b[1] === 0xd8) ||
                  (b[0] === 0x89 && b[1] === 0x50) ||
                  (b[0] === 0x47 && b[1] === 0x49) ||
                  (b[8] === 0x57 && b[9] === 0x45));
              if (isImg(cut)) plain = cut;
              else if (isImg(buf)) plain = buf;
            } catch { /* 解密失败退原始字节（部分场景 url 直出明文） */ }
          }
          desc = await describeImage({ b64: 'data:image/jpeg;base64,' + plain.toString('base64') });
        }
      }
    }
  } catch {
    desc = null;
  }
  if (processing.has(peer)) return;
  processing.add(peer);
  try {
    const out = await genReplies('wecom', peer, desc ? `（对方发来一张图片：${desc}）` : '（对方给你发了一个图片，内容看不到）');
    for (const line of out.ok ? out.replies : []) {
      try {
        await client?.reply(frame, { msgtype: 'text', text: { content: line } });
        repliedCount++;
      } catch { /* 忽略单条失败 */ }
      await sleep(600 + Math.floor(Math.random() * 800));
    }
  } finally {
    processing.delete(peer);
  }
}

async function handleMediaFallback(frame: WsFrame, kind: string): Promise<void> {
  const { peer } = framePeer(frame);
  lastMsgAt = Date.now();
  msgCount++;
  if (!autoReply || wantStop || !peer) return;
  if (processing.has(peer)) return;
  processing.add(peer);
  try {
    const out = await genReplies('wecom', peer, `（对方给你发了一个${kind}，内容看不到）`);
    for (const line of out.ok ? out.replies : []) {
      try {
        await client?.reply(frame, { msgtype: 'text', text: { content: line } });
        repliedCount++;
      } catch { /* 忽略单条失败 */ }
      await sleep(600 + Math.floor(Math.random() * 800));
    }
  } finally {
    processing.delete(peer);
  }
}

function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

// ---------------- HTTP 服务 ----------------

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(req.url);
    if (req.method === 'GET') {
      return Response.json(statusJson(), { headers: CORS });
    }
    if (req.method !== 'POST') return Response.json({ ok: false, msg: 'method' }, { status: 405, headers: CORS });
    let body: Record<string, unknown> = {};
    try { body = (await req.json()) as Record<string, unknown>; } catch { /* 空 body 也当 op 缺省 */ }
    const op = String(body.op ?? '');
    switch (op) {
      case 'start': {
        const botId = String(body.botId ?? cred?.botId ?? '').trim();
        const secret = String(body.secret ?? cred?.secret ?? '').trim();
        return Response.json(await connect(botId, secret), { headers: CORS });
      }
      case 'stop': {
        wantStop = true;
        disconnect();
        return Response.json({ ok: true, msg: '已断开' }, { headers: CORS });
      }
      case 'auto': {
        autoReply = Boolean(body.on);
        return Response.json({ ok: true, msg: autoReply ? '自动回复已开启' : '自动回复已关闭（只收不回）' }, { headers: CORS });
      }
      case 'send': {
        // 主动推送（AI 工具/UI 测试）：chatId 必填（从状态 contacts 里取）
        const chatId = String(body.chatId ?? '').trim();
        const text = String(body.text ?? '').trim();
        if (!client || !authed) return Response.json({ ok: false, msg: '机器人未连接' }, { headers: CORS });
        if (!chatId || !text) return Response.json({ ok: false, msg: '缺 chatId 或 text' }, { headers: CORS });
        try {
          await client.sendMessage(chatId, { msgtype: 'markdown', markdown: { content: text } });
          noteOutgoing('wecom', chatId, text);
          repliedCount++;
          return Response.json({ ok: true, msg: '已发送' }, { headers: CORS });
        } catch (e) {
          return Response.json({ ok: false, msg: e instanceof Error ? e.message.slice(0, 120) : '发送失败' }, { headers: CORS });
        }
      }
      case 'history':
      case 'channel-history': {
        // v2.5.1 网站单向同步：企微上聊的记录合进网站的微信聊天界面（只拉不推）。
        // 旧 history op 原返回写死空对象（v1 遗留 bug）——与 channel-history 同口径修复。
        if (typeof body.chatId === 'string' && body.chatId) {
          return Response.json({ ok: true, msgs: readHistory('wecom', body.chatId) }, { headers: CORS });
        }
        return Response.json({ ok: true, channel: 'wecom', history: readChannelHistory('wecom') }, { headers: CORS });
      }
      default:
        return Response.json({ ok: false, msg: '未知 op: ' + (op || '(空)') }, { status: 400, headers: CORS });
    }
  },
});

// ---------------- 启动自恢复（凭证在则自动连） ----------------

loadCred();
if (cred?.botId && cred?.secret) {
  console.log(`[im-wecom] 发现已保存凭证（botId=${cred.botId}），自动重连…`);
  void connect(cred.botId, cred.secret);
}

console.log(`[im-wecom] 企业微信通道服务就绪 :${server.port}（等待凭证或消息）`);
