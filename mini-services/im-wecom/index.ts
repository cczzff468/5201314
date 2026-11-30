/**
 * ============================================================================
 * im-wecom —— 企业微信「自建应用」通道（mini-service，端口 3140）
 * ============================================================================
 *
 * 机主令（v2.5.5 「企业接入微信弄错了，这个才是正确的」）：企微接入不用「智能机器人
 * WebSocket」模式，改用教程定调的「自建应用 + 回调」模式——用户在企微后台
 * （work.weixin.qq.com）创建自建应用，填 5 个凭证进来：
 *   ① 企业 ID（CorpID）：后台「我的企业」页最底下
 *   ② AgentId：应用详情页
 *   ③ Secret：应用详情页（点「查看」发到企微）
 *   ④ Token：应用详情页 → 接收消息 → 设置 API 接收 → 点「随机获取」
 *   ⑤ EncodingAESKey：同一页点「随机获取」
 *
 * 接入顺序（与教程一致）：
 *   1. 用户在企微后台「随机获取」Token / EncodingAESKey，连同企业ID/AgentId/Secret
 *      填进本站 ClawBot 页 → 点「启动」→ 本服务先存凭证、再调 gettoken 验真伪
 *      （凭证错→标记「凭证有误」，停自动重试，等人工改好重启）；
 *   2. 页面展示「回调 URL」（本站公网地址 /api/im-wecom?XTransformPort=3140）和
 *      「企业可信 IP」（服务器出口 IP）→ 用户回企微后台：
 *      应用详情页 → 接收消息 → 设置 API 接收 → URL 填回调地址（Token/AESKey 与
 *      填给我们的一致）→ 保存（企微此刻来敲我们的门验 echostr，过了即配通）；
 *   3. 「企业可信 IP」填服务器出口 IP（不然 message/send 报 60020）；
 *   4. 「我的企业 → 微信插件」用大号微信扫「邀请关注」→ 大号微信里直接和 TA 聊。
 *
 * 链路：
 *   企微用户（含插件关注的大号微信）发消息 → 企微 POST 回调（AES 加密 XML）
 *     → 本服务验签解密 → 立即回空串（5s 约束，AI 生成走主动发送）
 *     → genReplies('wecom', fromUser, text)（共享人设+LLM+连发条数）
 *     → qyapi message/send 逐条连发（条间 600~1400ms 真人节奏）
 *
 * HTTP（经 Caddy 网关：浏览器/企微服务器 fetch /api/im-wecom?XTransformPort=3140）：
 * - GET  带 msg_signature+echostr → 回调 URL 验证（验签+AES 解密回明文 echostr）
 * - GET  无回调参数 → 状态 JSON
 * - POST 带 msg_signature → 消息回调（解密→异步处理→回空串）
 * - POST {op:'start', corpId, agentId, secret, token, aesKey} → 存凭证+gettoken 验真
 * - POST {op:'stop'} → 停自动回复（凭证保留；回调照收，只收不回）
 * - POST {op:'auto', on} → 自动回复开关（默认开）
 * - POST {op:'send', chatId, text} → 主动推送（AI 工具/UI 测试）
 * - POST {op:'egress-ip'} → 服务器出口 IP（填企微「企业可信IP」用）
 * - POST {op:'channel-history'} → 本通道全部分桶历史（网站单向同步拉取）
 * - POST {op:'reply-count', n} → 连发条数跟随网站选择（v2.5.5）
 *
 * 运行：bun --hot index.ts（端口硬编码 3140）
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import {
  genReplies,
  noteOutgoing,
  engineSnapshot,
  readHistory,
  readChannelHistory,
  describeImage,
  setChannelReplyCount,
  getChannelReplyCount,
  appendHistory,
} from '../_shared/reply-engine';

const PORT = 3140;
const HERE = dirname(fileURLToPath(import.meta.url));
const CRED_FILE = join(HERE, 'local-wecom.json');
const QYAPI = 'https://qyapi.weixin.qq.com/cgi-bin';

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

// ---------------- 运行态 ----------------

/** 自建应用凭证（5 项齐全才算接入；老版「智能机器人」的 botId/secret 文件直接视为未接入） */
interface Cred {
  corpId: string;
  agentId: string;
  secret: string;
  token: string;
  aesKey: string;
  savedAt: number;
}

let cred: Cred | null = null;
let wantStop = false;                  // 用户主动 stop：只收不回（回调照收，凭证保留）
let autoReply = true;
let authed = false;                    // gettoken 验真通过
let authFailed = false;                // 凭证判错（认证失败自动重试已停——改好凭证重新启动才复位）
// v2.5.7 callbackOk 持久化（机主令「什么都填好了还亮待配回调」）：旧版内存变量——服务重启
// （热重载/机器重启）就清零，明明企微后台回调早配通了，页面却重新亮「待配回调」误导用户；
// 现在落盘到凭证文件旁（收到回调和 echostr 验证时写，启动时读）
let callbackOk = false;                // 收到过企微回调（echostr 验证/消息推送）= 回调 URL 已配通
const CALLBACK_OK_FILE = join(HERE, 'local-wecom-callback-ok.json');

function loadCallbackOk(): void {
  try {
    const j = JSON.parse(readFileSync(CALLBACK_OK_FILE, 'utf8')) as { ok?: boolean };
    callbackOk = Boolean(j.ok);
  } catch {
    callbackOk = false;
  }
}

function saveCallbackOk(v: boolean): void {
  if (callbackOk === v) return;
  callbackOk = v;
  try {
    writeFileSync(CALLBACK_OK_FILE, JSON.stringify({ ok: v, at: Date.now() }));
  } catch { /* 磁盘异常不拦 */ }
}
let lastError = '';
let repliedCount = 0;
let msgCount = 0;
const contacts = new Map<string, { name?: string; lastText?: string; lastAt: number; count: number }>();
let lastMsgAt = 0;
/** access_token 缓存（7200s 有效，600s 提前刷） */
let tokenCache: { token: string; at: number } | null = null;
/** 同对端串行（防连发风暴）：带 5 分钟兜底解锁——单轮生成+连发极端上限也就 4 分钟上下，
 *  超过 5 分钟视为上一轮卡死（热重载半路断在 try 外/上游挂死等），自动放行下一条 */
const processingAt = new Map<string, number>();
const PROCESSING_LOCK_MS = 300_000;

function loadCred(): void {
  try {
    const raw = JSON.parse(readFileSync(CRED_FILE, 'utf8')) as Partial<Cred>;
    // 5 项齐全才是合法自建应用凭证（老版智能机器人文件 botId/secret 不是这个形状）
    if (raw.corpId && raw.agentId && raw.secret && raw.token && raw.aesKey) {
      cred = { corpId: raw.corpId, agentId: raw.agentId, secret: raw.secret, token: raw.token, aesKey: raw.aesKey, savedAt: raw.savedAt ?? 0 };
      return;
    }
  } catch {
    /* 无文件 */
  }
  cred = null;
}

function saveCred(v: Cred): void {
  cred = v;
  try {
    writeFileSync(CRED_FILE, JSON.stringify(v));
  } catch { /* 磁盘异常不拦 */ }
}

// ---------------- 企微加解密（官方回调协议：AES-256-CBC + SHA1 验签） ----------------

/** EncodingAESKey（43 位）→ 32 字节 AES 密钥 */
function aesKeyBytes(aesKey: string): Buffer {
  return Buffer.from(aesKey + '=', 'base64');
}

/** 企微签名：sha1(字典序排序后拼接) */
function wxSig(parts: string[]): string {
  return crypto.createHash('sha1').update([...parts].sort().join('')).digest('hex');
}

/**
 * 解密回调密文（echostr 验证串 / 消息 Encrypt 串同构）：
 * AES-256-CBC（IV = 密钥前 16 字节）→ PKCS#7 去垫 → random(16) + msg_len(4) + msg + receiveid
 * → 取 msg（明文 echostr / 消息 XML）。
 */
function aesDecrypt(aesKey: string, b64Cipher: string): string {
  const key = aesKeyBytes(aesKey);
  if (key.length !== 32) throw new Error('EncodingAESKey 不合法（应为 43 位）');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, key.subarray(0, 16));
  decipher.setAutoPadding(false);
  const buf = Buffer.concat([decipher.update(Buffer.from(b64Cipher, 'base64')), decipher.final()]);
  const pad = buf[buf.length - 1];
  const plain = pad >= 1 && pad <= 32 && pad <= buf.length ? buf.subarray(0, buf.length - pad) : buf;
  if (plain.length < 20) throw new Error('密文解密失败');
  const msgLen = plain.readUInt32BE(16);
  if (20 + msgLen > plain.length) throw new Error('密文长度不合法');
  return plain.subarray(20, 20 + msgLen).toString('utf8');
}

/** XML 字段提取（CDATA 与裸文本都兼容） */
function xmlField(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`));
  return m ? m[1] : '';
}

// ---------------- access_token + 发送 ----------------

/** gettoken 错误码 → 凭证类错误（标记 authFailed、停自动重试；其余按普通错误记 lastError） */
const CRED_ERRCODES = new Set([40013, 40001, 40091, 41004, 40125, 41002, 40056, 40066]);

interface QyErr { errcode?: number; errmsg?: string }

/** 拉 access_token（缓存 6600s；凭证错 → 标记 authFailed 并抛错——认证失败零自动重试） */
async function getAccessToken(force = false): Promise<string> {
  if (!cred) throw new Error('未接入：先填 5 项凭证点「启动」');
  if (!force && tokenCache && Date.now() - tokenCache.at < 6_600_000) return tokenCache.token;
  const res = await fetch(
    `${QYAPI}/gettoken?corpid=${encodeURIComponent(cred.corpId)}&corpsecret=${encodeURIComponent(cred.secret)}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  const j = (await res.json().catch(() => ({}))) as QyErr & { access_token?: string };
  if (j.errcode) {
    const code = j.errcode;
    if (CRED_ERRCODES.has(code)) {
      authed = false;
      authFailed = true;
      lastError = `认证失败：企业ID / Secret 不正确（errcode ${code}）——请核对后重新填写再启动；自动重试已停止`;
    } else {
      lastError = `gettoken ${code}：${String(j.errmsg ?? '').slice(0, 90)}`;
    }
    throw new Error(lastError);
  }
  if (!j.access_token) throw new Error('gettoken 空回复');
  authed = true;
  authFailed = false;
  lastError = '';
  tokenCache = { token: j.access_token, at: Date.now() };
  return j.access_token;
}

/** 发一条文本给企微用户（token 过期自动刷一次重试；60020 → 提示填可信 IP） */
async function sendText(toUser: string, text: string): Promise<void> {
  const send = async (token: string) =>
    fetch(`${QYAPI}/message/send?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        touser: toUser,
        msgtype: 'text',
        agentid: Number(cred!.agentId) || cred!.agentId,
        text: { content: text },
      }),
      signal: AbortSignal.timeout(15_000),
    });
  let res = await send(await getAccessToken());
  let j = (await res.json().catch(() => ({}))) as QyErr;
  if (j.errcode === 40014 || j.errcode === 42001) {
    // token 过期：强刷一次重试
    res = await send(await getAccessToken(true));
    j = (await res.json().catch(() => ({}))) as QyErr;
  }
  if (j.errcode) {
    if (j.errcode === 60020) {
      const ip = /(\d{1,3}(?:\.\d{1,3}){3})/.exec(String(j.errmsg ?? ''))?.[1];
      lastError = `服务器 IP 不在「企业可信IP」里：去企微后台把 ${ip ?? '服务器出口 IP'} 加进可信 IP`;
    } else if (CRED_ERRCODES.has(j.errcode)) {
      authed = false;
      authFailed = true;
      lastError = `认证失败：凭证不正确（errcode ${j.errcode}）——请核对后重新填写再启动；自动重试已停止`;
    } else {
      lastError = `发送失败 ${j.errcode}：${String(j.errmsg ?? '').slice(0, 90)}`;
    }
    throw new Error(lastError);
  }
}

/** 下载企微媒体（入站图片识图用） */
async function downloadMedia(mediaId: string): Promise<Buffer | null> {
  try {
    const token = await getAccessToken();
    const res = await fetch(`${QYAPI}/media/get?access_token=${encodeURIComponent(token)}&media_id=${encodeURIComponent(mediaId)}`, {
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 && buf.length <= 8 * 1024 * 1024 ? buf : null;
  } catch {
    return null;
  }
}

// ---------------- 消息处理 ----------------

async function handleMsgXml(xml: string): Promise<void> {
  const peer = xmlField(xml, 'FromUserName');
  const msgType = xmlField(xml, 'MsgType');
  if (!peer) return;
  lastMsgAt = Date.now();
  msgCount++;
  if (msgType === 'event') return; // 订阅等事件：不回（真人不会这么干）

  if (!autoReply || wantStop || !cred) return;

  // 入站内容：text 直取；image → 媒体下载 + 识图；voice 优先带 Recognition；其余占位
  let text = '';
  if (msgType === 'text') {
    text = xmlField(xml, 'Content').trim();
  } else if (msgType === 'image') {
    const mediaId = xmlField(xml, 'MediaId');
    let desc: string | null = null;
    if (mediaId) {
      const buf = await downloadMedia(mediaId);
      if (buf) desc = await describeImage({ b64: 'data:image/jpeg;base64,' + buf.toString('base64') });
    }
    text = desc ? `（对方发来一张图片：${desc}）` : '（对方给你发了一个图片，内容看不到）';
  } else if (msgType === 'voice') {
    const recog = xmlField(xml, 'Recognition').trim();
    text = recog || '（对方给你发了一条语音，内容听不到）';
  } else {
    text = `（对方给你发了一个${msgType === 'video' ? '视频' : msgType === 'file' ? '文件' : '消息'}，内容看不到）`;
  }
  if (!text) return;

  contacts.set(peer, { lastText: text.slice(0, 60), lastAt: Date.now(), count: (contacts.get(peer)?.count ?? 0) + 1 });
  const lockAt = processingAt.get(peer);
  if (lockAt && Date.now() - lockAt < PROCESSING_LOCK_MS) {
    // v2.5.7 锁拦不丢记录（机主令「聊的记录没显示在网页」同源修复）：上一条还在生成里，
    // 本条不回但【仍入历史】——网站聊天界面看得到这条消息
    appendHistory('wecom', peer, 'user', text);
    return; // 上一条还在生成，跳过本条（节流防风暴；5 分钟兜底解锁防卡死）
  }
  processingAt.set(peer, Date.now());
  try {
    const out = await genReplies('wecom', peer, text);
    if (out.ok) {
      for (const line of out.replies) {
        try {
          await sendText(peer, line);
          repliedCount++;
        } catch { /* 单条失败继续下一条 */ }
        await sleep(600 + Math.floor(Math.random() * 800)); // 真人节奏
      }
    } else if (out.error === 'no-persona') {
      try { await sendText(peer, '（我这边还没配置好，稍后再试）'); } catch { /* 忽略 */ }
    } else if (out.error) {
      lastError = out.error.slice(0, 120);
    }
  } finally {
    processingAt.delete(peer);
  }
}

function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

// ---------------- 状态 ----------------

function statusJson() {
  return {
    ok: true,
    running: Boolean(cred) && !wantStop,
    authed,
    authFailed,
    callbackOk, // true = 企微后台回调 URL 已保存配通（echostr 验证过 / 收到过消息推送）
    corpId: cred?.corpId || '',
    agentId: cred?.agentId || '',
    autoReply,
    replied: repliedCount,
    msgCount,
    lastMsgAt,
    replyCount: getChannelReplyCount('wecom'),
    lastError: lastError || undefined,
    contacts: Array.from(contacts.entries()).map(([id, v]) => ({ userId: id, ...v })).slice(-50),
    engine: engineSnapshot('wecom'),
  };
}

// ---------------- HTTP 服务 ----------------

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(req.url);

    // —— 企微回调 URL 验证（GET，带 msg_signature + echostr）：验签 → AES 解密 → 回明文 ——
    const sig = url.searchParams.get('msg_signature') ?? '';
    const ts = url.searchParams.get('timestamp') ?? '';
    const nonce = url.searchParams.get('nonce') ?? '';
    const echostr = url.searchParams.get('echostr') ?? '';
    if (req.method === 'GET' && sig && echostr) {
      if (!cred) return new Response('服务未配置凭证', { status: 503 });
      try {
        if (wxSig([cred.token, ts, nonce, echostr]) !== sig) return new Response('签名不匹配', { status: 403 });
        const plain = aesDecrypt(cred.aesKey, echostr);
        saveCallbackOk(true); // 企微后台保存回调 URL 成功（敲过门了）
        return new Response(plain, { status: 200, headers: { 'content-type': 'text/plain' } });
      } catch (e) {
        return new Response('解密失败：' + (e instanceof Error ? e.message : String(e)), { status: 400 });
      }
    }

    // —— 企微消息回调（POST，带 msg_signature）：验签 → 解密 → 回空串，处理转异步 ——
    if (req.method === 'POST' && sig) {
      if (!cred) return new Response('', { status: 503 });
      try {
        const bodyText = await req.text();
        const encrypt = xmlField(bodyText, 'Encrypt');
        if (!encrypt) return new Response('', { status: 200, headers: { 'content-type': 'text/plain' } });
        if (wxSig([cred.token, ts, nonce, encrypt]) !== sig) return new Response('签名不匹配', { status: 403 });
        const msgXml = aesDecrypt(cred.aesKey, encrypt);
        saveCallbackOk(true);
        void handleMsgXml(msgXml).catch((e) => {
          lastError = (e instanceof Error ? e.message : String(e)).slice(0, 120);
        });
        return new Response('', { status: 200, headers: { 'content-type': 'text/plain' } });
      } catch (e) {
        return new Response('解密失败：' + (e instanceof Error ? e.message : String(e)), { status: 400 });
      }
    }

    if (req.method === 'GET') return Response.json(statusJson(), { headers: CORS });
    if (req.method !== 'POST') return Response.json({ ok: false, msg: 'method' }, { status: 405, headers: CORS });

    let body: Record<string, unknown> = {};
    try { body = (await req.json()) as Record<string, unknown>; } catch { /* 空 body 也当 op 缺省 */ }
    const op = String(body.op ?? '');
    switch (op) {
      case 'start': {
        const corpId = String(body.corpId ?? '').trim();
        const agentId = String(body.agentId ?? '').trim();
        const secret = String(body.secret ?? '').trim();
        const token = String(body.token ?? '').trim();
        const aesKey = String(body.aesKey ?? '').trim();
        if (!corpId || !agentId || !secret || !token || !aesKey) {
          return Response.json({ ok: false, msg: '缺凭证：企业ID / AgentId / Secret / Token / EncodingAESKey 共 5 项都要填' }, { headers: CORS });
        }
        saveCred({ corpId, agentId, secret, token, aesKey, savedAt: Date.now() });
        wantStop = false;
        authFailed = false;       // 重新启动即解除「凭证有误」标记
        lastError = '';
        tokenCache = null;
        // 凭证验真（gettoken；凭证错 → 标记 authFailed，零自动重试，等人工改好重启）
        try {
          await getAccessToken(true);
          return Response.json({ ok: true, msg: '凭证有效！去企微后台「接收消息 → 设置 API 接收」填回调 URL（Token/EncodingAESKey 与这里一致）后保存即可' }, { headers: CORS });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return Response.json({ ok: false, msg: msg + '（凭证已保存：改好后重新点「启动」）' }, { headers: CORS });
        }
      }
      case 'stop': {
        wantStop = true;
        return Response.json({ ok: true, msg: '已停止自动回复（凭证保留，回调照收只收不回）' }, { headers: CORS });
      }
      case 'auto': {
        autoReply = Boolean(body.on);
        wantStop = false;
        return Response.json({ ok: true, msg: autoReply ? '自动回复已开启' : '自动回复已关闭（只收不回）' }, { headers: CORS });
      }
      case 'send': {
        // 主动推送（AI 工具/UI 测试）：chatId 缺省时兜底最近联系人（v2.5.7 修「缺 chatId 或
        // text」——UI 测试发送不传 chatId 时旧版直接报错，现在发给最近那个和 TA 聊过的人）
        let chatId = String(body.chatId ?? body.to ?? '').trim();
        const text = String(body.text ?? '').trim();
        if (!cred) return Response.json({ ok: false, msg: '未接入：先填凭证点「启动」' }, { headers: CORS });
        if (!chatId) {
          let best: { id: string; at: number } | null = null;
          for (const [id, v] of contacts.entries()) {
            if (!best || v.lastAt > best.at) best = { id, at: v.lastAt };
          }
          // v2.5.7 contacts 是内存变量（服务重启清零）——空时从持久化历史里找最近聊过的人
          if (!best) {
            try {
              const hist = readChannelHistory('wecom');
              for (const [peer, msgs] of Object.entries(hist)) {
                const last = Array.isArray(msgs) && msgs.length ? Number(msgs[msgs.length - 1]?.ts) || 0 : 0;
                if (peer && (!best || last > best.at)) best = { id: peer, at: last };
              }
            } catch { /* 历史读失败：走下方提示 */ }
          }
          if (!best) return Response.json({ ok: false, msg: '还没有联系人和 TA 聊过——先在企微里给机器人发一条消息，或填上对方的 userId' }, { headers: CORS });
          chatId = best.id;
        }
        if (!text) return Response.json({ ok: false, msg: '缺 text' }, { headers: CORS });
        try {
          await sendText(chatId, text);
          noteOutgoing('wecom', chatId, text);
          repliedCount++;
          return Response.json({ ok: true, msg: '已发送给最近联系人：' + chatId }, { headers: CORS });
        } catch (e) {
          return Response.json({ ok: false, msg: e instanceof Error ? e.message.slice(0, 140) : '发送失败' }, { headers: CORS });
        }
      }
      case 'egress-ip': {
        // 服务器出口 IP（填企微「企业可信IP」用）：qyapi 错误响应自带「from ip: x.x.x.x」，
        // 用固定假凭证调一次 gettoken，无论真假都能拿到出口 IP（40013 也带 from ip）
        try {
          const res = await fetch(`${QYAPI}/gettoken?corpid=echo&corpsecret=echo`, { signal: AbortSignal.timeout(10_000) });
          const txt = await res.text();
          const m = /from ip: (\d{1,3}(?:\.\d{1,3}){3})/.exec(txt);
          if (m) return Response.json({ ok: true, msg: m[1], ip: m[1] }, { headers: CORS });
          return Response.json({ ok: false, msg: '拿不到服务器 IP（企微响应：' + txt.slice(0, 90) + '）' }, { headers: CORS });
        } catch (e) {
          return Response.json({ ok: false, msg: e instanceof Error ? e.message.slice(0, 90) : '网络失败' }, { headers: CORS });
        }
      }
      case 'reply-count': {
        // v2.5.5 连发条数跟随网站选择（im-channel-sync 每轮推送绑定角色会话的档位）
        const n = Math.max(1, Math.min(30, Math.floor(Number(body.n) || 8)));
        setChannelReplyCount('wecom', n);
        return Response.json({ ok: true, msg: `连发条数已设为 ${n} 条` }, { headers: CORS });
      }
      case 'history':
      case 'channel-history': {
        // 网站单向同步：企微上聊的记录合进网站的微信聊天界面（只拉不推）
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

// ---------------- 启动自恢复（5 项凭证齐全则自动恢复；gettoken 不在此处验——避免启动即认证循环） ----------------

loadCred();
loadCallbackOk();
if (cred) {
  console.log(`[im-wecom] 发现自建应用凭证（corpId=${cred.corpId} agentId=${cred.agentId}），回调就绪（${server.port}）`);
  // v2.5.7 启动后台验一次 gettoken（点亮 authed 徽标；凭证错只标记不重试——与认证失败零自动重试的机主令一致）
  void getAccessToken()
    .then(() => console.log('[im-wecom] 启动验 token 成功（authed=true）'))
    .catch((e) => console.log('[im-wecom] 启动验 token 失败：' + (e instanceof Error ? e.message.slice(0, 90) : String(e))));
} else {
  console.log('[im-wecom] 无凭证：等待 设置 → ClawBot 填 5 项凭证（企业ID/AgentId/Secret/Token/EncodingAESKey）');
}
console.log(`[im-wecom] 企业微信自建应用通道就绪 :${server.port}（回调 URL = <本站地址>/api/im-wecom?XTransformPort=3140）`);
