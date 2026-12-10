/**
 * ============================================================================
 * im-weixin-mcp —— 微信通道（mini-service，端口 3120）
 * ============================================================================
 *
 * 机主令（v2.5.0）：微信接入改用现成 MCP Server「bkmashiro/weixin-mcp」
 * （官方 ClawBot / iLink Bot API，npx weixin-mcp 那个包）。
 *
 * 实现形态——「模块直用」而非 daemon 子进程：
 * - weixin-mcp 的 dist/api.js 导出了全部能力（sendTextMessage / getUpdates /
 *   sendTyping / getConfig …），contacts.js 维护联系人本，账号/cursor 存储在
 *   ~/.weixin-mcp/（WEIXIN_MCP_DIR 可覆盖）。直接 import 模块调用，比
 *   「daemon + MCP JSON-RPC + webhook」少两层进程与协议转换，行为完全一致
 *   （daemon 的后台轮询本质也是这几个函数的循环，见其 server-http.js）；
 * - 账号文件格式与官方 CLI 完全兼容（~/.weixin-mcp/accounts/{id}.json 的
 *   {token, baseUrl, userId, savedAt}）——`npx weixin-mcp status / contacts`
 *   等官方工具能看到同一个账号；
 * - 登录复用站内已有的 iLink 扫码流（weixin-connect.ts + /api/weixin-ilink，
 *   v3 协议对齐：PIN/换域/重绑引导都打磨过）：前端扫码成功后把
 *   botToken/baseUrl/botId 推给本服务（op:save-token），本服务落账号并起循环。
 *
 * 链路：
 *   微信用户发消息 → iLink getupdates 长轮询（~30s 挂起）
 *     → updateContactsFromMsgs（联系人本自动维护，官方模块）
 *     → reply-engine.genReplies('weixin', from_user_id, text)
 *     → sendTextMessage(from, line, token, baseUrl, context_token) 逐条连发
 *
 * HTTP（经 Caddy：浏览器 fetch /api/im-weixin-mcp?XTransformPort=3120）：
 * - GET  → 状态（account/contacts 数/autoReply/replied/lastError/engine）
 * - POST {op:'save-token', token, baseUrl, userId} → 存账号 + 启动轮询
 * - POST {op:'stop'} → 停循环（账号保留，可再 start）
 * - POST {op:'start'} → 用已存账号恢复轮询
 * - POST {op:'auto', on} → 自动回复开关
 * - POST {op:'send', to?, text} → 手动发（AI 工具/UI 测试；to 缺省发最近联系人）
 * - POST {op:'contacts'} → 联系人本（官方 contacts.json）
 * - POST {op:'channel-history'} → 本通道全部分桶历史（网站单向同步拉取：真机微信的
 *   聊天记录合进网站的微信聊天界面）
 *
 * 运行：bun --hot index.ts（端口硬编码 3120）
 */

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import {
  sendTextMessage,
  getUpdates,
  loadCursor,
  saveCursor,
  WeixinAuthError,
  WeixinNetworkError,
} from 'weixin-mcp/dist/api.js';
import { loadContacts, updateContactsFromMsgs, type Contact } from 'weixin-mcp/dist/contacts.js';
import { downloadMedia } from 'weixin-mcp/dist/cdn.js';
import { genReplies, noteOutgoing, engineSnapshot, readChannelHistory, describeImage, setChannelReplyCount, getChannelReplyCount } from '../_shared/reply-engine';
import { saveInboundImage } from '../_shared/im-img';

const PORT = 3120;
const HERE = dirname(fileURLToPath(import.meta.url));

/** weixin-mcp 官方数据目录（与其 paths.js 逻辑对齐：WEIXIN_MCP_DIR 可覆盖） */
const WX_DIR = process.env.WEIXIN_MCP_DIR?.trim() || join(homedir(), '.weixin-mcp');
const ACCOUNTS_DIR = join(WX_DIR, 'accounts');

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

// ---------------- 运行态 ----------------

interface WxAccount { token: string; baseUrl: string; userId?: string; savedAt?: string }

let account: WxAccount | null = null;      // 当前账号（内存）
let accountId = '';                        // 账号文件名（不含 .json）
let loopGen = 0;                           // 循环代际（热重载/换绑拆旧循环）
let autoReply = true;
let polling = false;

// ---------------- v2.5.14 双回复根修：内置网关在线时本服务只收不发 ----------------

/** 机主令「接入微信以后在真机上聊天会多回复一次」根修：
 *  接入扫码成功后，token 同时被推到【本服务（:3120）】和【内置网关 im-gateway（:3100）】
 *  ——两个服务各自挂一条 getupdates 长轮询、各自调 LLM、各自 sendTextMessage → 同一条
 *  消息被回两遍（QQ 无此问题：官方 WS 单连接，网关独占，qqbot-mcp 子进程永远连不上）。
 *  修复：本服务回消息前先看内置网关的微信循环是否活着（15s 缓存 + 1.2s 超时探测）；
 *  网关在线 = 它是 7×24 收发主路径，本服务只收不发（联系人本/历史照常维护——ClawBot
 *  页的联系人列表与测试发送不受影响）；网关不在（崩溃/被停）时本服务兜底回复。 */
const GW_STATUS_URL = 'http://127.0.0.1:3100/api/im-gateway';
let gwWxCache: { at: number; on: boolean } | null = null;

async function gatewayWxActive(): Promise<boolean> {
  if (gwWxCache && Date.now() - gwWxCache.at < 15_000) return gwWxCache.on;
  let on = false;
  try {
    const r = await fetch(GW_STATUS_URL, { signal: AbortSignal.timeout(1200) });
    if (r.ok) {
      const j = (await r.json().catch(() => null)) as { running?: boolean; wx?: { running?: boolean } } | null;
      on = Boolean(j?.running && j.wx?.running);
    }
  } catch {
    /* 网关没起/不可达：本服务兜底回复 */
  }
  gwWxCache = { at: Date.now(), on };
  return on;
}
let lastError = '';
let lastMsgAt = 0;
let msgCount = 0;
let repliedCount = 0;
const processing = new Set<string>();      // 同对端串行（防连发风暴）

/** 读最新账号文件（按 savedAt 最新的一个；v1 单账号） */
function loadLatestAccount(): { id: string; acc: WxAccount } | null {
  try {
    if (!existsSync(ACCOUNTS_DIR)) return null;
    let best: { id: string; acc: WxAccount; at: number } | null = null;
    for (const f of readdirSync(ACCOUNTS_DIR)) {
      if (!f.endsWith('.json') || f.endsWith('.cursor.json')) continue;
      try {
        const acc = JSON.parse(readFileSync(join(ACCOUNTS_DIR, f), 'utf8')) as WxAccount;
        if (!acc.token || !acc.baseUrl) continue;
        const at = acc.savedAt ? Date.parse(acc.savedAt) : 0;
        if (!best || at > best.at) best = { id: f.replace(/\.json$/, ''), acc, at };
      } catch { /* 坏文件跳过 */ }
    }
    return best ? { id: best.id, acc: best.acc } : null;
  } catch {
    return null;
  }
}

function saveAccountFile(id: string, acc: WxAccount): void {
  try {
    // v2.5.7 修「账号落盘失败 ENOENT」（机主令）：官方 CLI 只在扫码流程里建 accounts 目录，
    // 本服务先落 token 再等扫码时目录还不存在——写前先建（recursive 幂等）
    mkdirSync(ACCOUNTS_DIR, { recursive: true });
    writeFileSync(join(ACCOUNTS_DIR, `${id}.json`), JSON.stringify({ ...acc, savedAt: new Date().toISOString() }, null, 2));
  } catch (e) {
    lastError = '账号落盘失败：' + (e instanceof Error ? e.message.slice(0, 80) : String(e));
  }
}

// ---------------- 消息解析（与官方 contacts.js 同构） ----------------

interface IlinkImgItem {
  url?: string;
  aeskey?: string;
  media?: { encrypt_query_param?: string; full_url?: string };
  full_url?: string;
}

interface IlinkMsg {
  from_user_id?: string;
  context_token?: string;
  item_list?: Array<{ type?: number; text_item?: { text?: string }; image_item?: IlinkImgItem }>;
}

function msgText(m: IlinkMsg): string {
  return String(m.item_list?.find((i) => i.type === 1)?.text_item?.text ?? '').trim();
}

/** 入站图片提取（item_list type 2）：优先直链 url / full_url，其次 CDN 密文
 *  （encrypt_query_param + aeskey，官方 downloadMedia 下载并 AES 解密） */
function msgImage(m: IlinkMsg): { url?: string; param?: string; aeskey?: string } | null {
  const item = m.item_list?.find((i) => i.type === 2 && i.image_item);
  const img = item?.image_item;
  if (!img) return null;
  const direct = String(img.url || img.full_url || img.media?.full_url || '');
  if (direct && /^https?:\/\//i.test(direct)) return { url: direct };
  const param = String(img.media?.encrypt_query_param || '');
  if (param && img.aeskey) return { param, aeskey: String(img.aeskey) };
  return null;
}

/** 媒体消息提示（对齐 im-gateway：让对方知道这条通道暂时收不了媒体内容） */
function msgMediaHint(m: IlinkMsg): string | null {
  const hasText = m.item_list?.some((i) => i.type === 1 && i.text_item?.text);
  if (hasText) return null;
  const hasOther = (m.item_list?.length ?? 0) > 0;
  return hasOther ? '（对方发了一个表情包/图片，内容看不到）' : null;
}

/** v2.5.3 入站图片识图：直链直接给识图模型；CDN 密文先 downloadMedia（下载+AES 解密）
 *  转 base64 再识。识图链路（识图模型→主模型）都失败时回 null，退「看不到」占位。 */
async function msgImageText(m: IlinkMsg): Promise<string | null> {
  const img = msgImage(m);
  if (!img) return null;
  try {
    if (img.url) return await describeImage({ url: img.url });
    const buf = await downloadMedia({ encryptQueryParam: img.param!, aesKey: img.aeskey! });
    if (!buf?.length || buf.length > 8 * 1024 * 1024) return null;
    return await describeImage({ b64: 'data:image/jpeg;base64,' + Buffer.from(buf).toString('base64') });
  } catch {
    return null;
  }
}

/** v2.5.8 入站图片字节提取（微信）：直链 fetch / CDN 密文 downloadMedia（下载+AES 解密）。
 *  失败/超限 → null。 */
async function msgImageBytes(m: IlinkMsg): Promise<Uint8Array | null> {
  const img = msgImage(m);
  if (!img) return null;
  try {
    if (img.url) {
      const r = await fetch(img.url, { signal: AbortSignal.timeout(30_000) });
      if (!r.ok) return null;
      const bytes = new Uint8Array(await r.arrayBuffer());
      return bytes.length ? bytes : null;
    }
    const buf = await downloadMedia({ encryptQueryParam: img.param!, aesKey: img.aeskey! });
    if (!buf?.length || buf.length > 8 * 1024 * 1024) return null;
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

// ---------------- 轮询循环 ----------------

function stopLoop(reason: string): void {
  loopGen++;
  polling = false;
  console.log(`[im-weixin-mcp] 停止轮询：${reason}`);
}

async function startLoop(): Promise<void> {
  if (!account || polling) return;
  polling = true;
  const gen = ++loopGen;
  console.log(`[im-weixin-mcp] 轮询启动（account=${accountId}）`);
  while (gen === loopGen && account) {
    try {
      const cursor = loadCursor(accountId);
      const resp = await getUpdates(account.token, account.baseUrl, cursor);
      if (gen !== loopGen) return;
      if (resp.get_updates_buf) saveCursor(accountId, resp.get_updates_buf);
      const msgs = (resp.msgs ?? []) as IlinkMsg[];
      if (msgs.length > 0) {
        updateContactsFromMsgs(msgs);
        for (const m of msgs) {
          if (gen !== loopGen) return;
          await handleMsg(m);
        }
      }
      lastError = '';
    } catch (e) {
      if (gen !== loopGen) return;
      if (e instanceof WeixinAuthError) {
        lastError = '登录态失效（token 过期/已在别处解绑）：请到 设置 → ClawBot 重新扫码接入';
        stopLoop('auth');
        return;
      }
      const msg = e instanceof Error ? e.message : String(e);
      lastError = (e instanceof WeixinNetworkError ? '网络' : '') + msg.slice(0, 120);
      await new Promise((r) => setTimeout(r, 5_000));  // 网络抖动 5s 后续轮
    }
  }
}

async function handleMsg(m: IlinkMsg): Promise<void> {
  const from = String(m.from_user_id ?? '');
  if (!from || from.includes('@im.bot')) return;   // 自己发的
  let text = msgText(m);
  // v2.5.8 入站图片：① 下载落盘（public/im-img）——网站聊天界面显示真图（机主令
  // 「网页上显示的是图片描述，不是真正的图片」根修）；② 识图描述进 LLM（旧链路不变）。
  // 图片与文字同带时也处理（旧版只处理纯图消息）。
  let imgPath = '';
  const hasImg = Boolean(msgImage(m));
  if (hasImg) {
    const bytes = await msgImageBytes(m);
    if (bytes) imgPath = saveInboundImage(bytes) ?? '';
    if (!text) {
      const desc = imgPath && bytes
        ? await describeImage({ b64: 'data:image/jpeg;base64,' + Buffer.from(bytes).toString('base64') }).catch(() => null)
        : await msgImageText(m);
      text = desc ? `（对方发来一张图片：${desc}）` : msgMediaHint(m);
    }
  } else if (!text) {
    text = msgMediaHint(m) ?? '';
  }
  if (!text && !imgPath) return;
  if (!text) text = '（对方发来一张图片，内容看不到）';
  lastMsgAt = Date.now();
  msgCount++;
  if (!autoReply) return;
  // v2.5.14 双回复根修：内置网关的微信循环在线时，本服务只收不发（网关是 7×24 收发主路径，
  // 两条 getupdates 长轮询各自回复会「多回复一次」）——网关不在时本服务兜底回复
  if (await gatewayWxActive()) return;
  if (processing.has(from)) return;
  processing.add(from);
  try {
    const out = await genReplies('weixin', from, text, imgPath || undefined);
    if (out.ok) {
      for (const line of out.replies) {
        try {
          await sendTextMessage(from, line, account!.token, account!.baseUrl, m.context_token);
          repliedCount++;
        } catch { /* 单条失败继续 */ }
        await new Promise((r) => setTimeout(r, 500 + Math.floor(Math.random() * 700)));
      }
    } else if (out.error === 'no-persona') {
      try { await sendTextMessage(from, '（我这边还没配置好，稍后再试）', account!.token, account!.baseUrl, m.context_token); } catch { /* 忽略 */ }
    } else {
      lastError = out.error || 'LLM 失败';
    }
  } finally {
    processing.delete(from);
  }
}

// ---------------- 状态 ----------------

function statusJson() {
  const contacts = loadContacts();
  const list = Object.values(contacts as Record<string, Contact>);
  return {
    ok: true,
    running: polling,
    hasAccount: Boolean(account),
    accountId,
    autoReply,
    replied: repliedCount,
    msgCount,
    lastMsgAt,
    lastError: lastError || undefined,
    contacts: list
      .map((c) => ({ userId: c.userId, lastText: c.lastText, msgCount: c.msgCount }))
      .sort((a, b) => b.msgCount - a.msgCount)
      .slice(0, 50),
    engine: engineSnapshot('weixin'),
    replyCount: getChannelReplyCount('weixin'),
  };
}

// ---------------- HTTP ----------------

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
      case 'save-token': {
        // 前端 iLink 扫码登录成功后推送：token + baseUrl + userId（bot id）
        const token = String(body.token ?? '').trim();
        const baseUrl = String(body.baseUrl ?? '').trim().replace(/\/+$/, '');
        const userId = String(body.userId ?? '').trim();
        if (!token || !/^https?:\/\//.test(baseUrl)) {
          return Response.json({ ok: false, msg: '缺 token 或 baseUrl 不合法' }, { headers: CORS });
        }
        // 账号 id：优先 bot userId，其次沿用现有账号（同 bot 换 token 不换档）
        const id = userId || accountId || 'cove-main';
        stopLoop('换绑');
        const acc: WxAccount = { token, baseUrl, ...(userId ? { userId } : {}) };
        saveAccountFile(id, acc);
        account = acc;
        accountId = id;
        void startLoop();
        return Response.json({ ok: true, msg: '微信通道已接入并开始收发' }, { headers: CORS });
      }
      case 'start': {
        if (account) { void startLoop(); return Response.json({ ok: true, msg: '已恢复轮询' }, { headers: CORS }); }
        const latest = loadLatestAccount();
        if (!latest) return Response.json({ ok: false, msg: '没有已保存的微信账号：先在 设置 → ClawBot 扫码接入' }, { headers: CORS });
        account = latest.acc;
        accountId = latest.id;
        void startLoop();
        return Response.json({ ok: true, msg: '已用保存的账号恢复' }, { headers: CORS });
      }
      case 'stop': {
        stopLoop('用户停止');
        return Response.json({ ok: true, msg: '已停止（账号保留）' }, { headers: CORS });
      }
      case 'auto': {
        autoReply = Boolean(body.on);
        return Response.json({ ok: true, msg: autoReply ? '自动回复已开启' : '已关闭（只收不回）' }, { headers: CORS });
      }
      case 'send': {
        const text = String(body.text ?? '').trim();
        if (!account || !polling) return Response.json({ ok: false, msg: '通道未接入或未运行' }, { headers: CORS });
        if (!text) return Response.json({ ok: false, msg: '缺 text' }, { headers: CORS });
        let to = String(body.to ?? '').trim();
        if (!to) {
          const contacts = loadContacts() as Record<string, Contact>;
          const recent = Object.values(contacts).sort((a, b) => (b.lastSeen > a.lastSeen ? 1 : -1))[0];
          to = recent?.userId || '';
        }
        if (!to) return Response.json({ ok: false, msg: '没有可发的联系人（对方先给你发一条消息）' }, { headers: CORS });
        try {
          await sendTextMessage(to, text, account.token, account.baseUrl);
          noteOutgoing('weixin', to, text);
          repliedCount++;
          return Response.json({ ok: true, msg: '已发送给 ' + to.slice(0, 12) + '…' }, { headers: CORS });
        } catch (e) {
          return Response.json({ ok: false, msg: e instanceof Error ? e.message.slice(0, 120) : '发送失败' }, { headers: CORS });
        }
      }
      case 'contacts': {
        return Response.json({ ok: true, contacts: statusJson().contacts }, { headers: CORS });
      }
      case 'channel-history': {
        // v2.5.1 网站单向同步：真机微信上聊的记录合进网站的微信聊天界面（只拉不推）
        return Response.json({ ok: true, channel: 'weixin', history: readChannelHistory('weixin') }, { headers: CORS });
      }
      case 'reply-count': {
        // v2.5.5 连发条数跟随网站选择（im-channel-sync 每轮推送绑定角色会话的档位）
        const n = Math.max(1, Math.min(30, Math.floor(Number(body.n) || 8)));
        setChannelReplyCount('weixin', n);
        return Response.json({ ok: true, msg: `连发条数已设为 ${n} 条` }, { headers: CORS });
      }
      default:
        return Response.json({ ok: false, msg: '未知 op: ' + (op || '(空)') }, { status: 400, headers: CORS });
    }
  },
});

// ---------------- 启动自恢复 ----------------

{
  const latest = loadLatestAccount();
  if (latest) {
    account = latest.acc;
    accountId = latest.id;
    console.log(`[im-weixin-mcp] 发现账号 ${accountId}，自动恢复轮询`);
    void startLoop();
  } else {
    console.log('[im-weixin-mcp] 暂无账号：等待 设置 → ClawBot 扫码接入（op:save-token）');
  }
}

console.log(`[im-weixin-mcp] 微信通道服务就绪 :${server.port}`);
