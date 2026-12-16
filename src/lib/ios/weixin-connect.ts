'use client';

/**
 * 真机微信接入（微信官方 iLink Bot 通道）——连接状态中心 · v3。
 *
 * v3 协议对齐（根治「此 OpenClaw 的运行环境存在风险，暂无法连接」）：
 * 此前实现与官方插件协议（Tencent/openclaw-weixin docs/protocol_zh_CN.md，2026-11 现行）
 * 有七处偏差——①状态轮询 3s 猖狂打接口（官方是 35s 长轮询，猖狂轮询本身就是风控信号）；
 * ②取码请求体空（官方要带 local_token_list，后端靠它认出「这台环境之前绑过哪个 bot」，
 * 直接关系到重绑能否放行）；③请求头缺失（取码要 AuthorizationType+X-WECHAT-UIN，状态
 * 轮询要 iLink-App-Id/ClientVersion，代理已按路径自动补齐）；④base_info 版本过老（1.0.2 →
 * 2.4.10，后端按版本识别客户端代际）；⑤不支持 PIN 校验（微信即将强制：扫码后手机上
 * 显示数字，需回传 verify_code）；⑥不支持 scaned_but_redirect 换域轮询；⑦不支持
 * binded_redirect（已绑到其它环境）与 verify_code_blocked（错太多次换码重试）。
 *
 * v3 全部补齐：取码带 local_token_list（本机 bot token 历史，断开重接同一环境能认出亲缘）；
 * 状态改为串行长轮询（服务端挂 ~35s，网络失败视作 wait 续轮）；PIN 状态机（need_verifycode →
 * UI 输入 → verify_code 随下一轮上报，错码重输，verify_code_blocked 自动换码≤3次）；
 * scaned_but_redirect 切 redirect_host 续轮；binded_redirect 给出解绑引导；confirmed 保存
 * baseurl 并用于后续 Bot API（代理 host 白名单转发）。
 *
 * v13 回退路径同源（真机与网站同口径：机主定调「网站上怎么回复的，真机微信就怎么回复的」）：
 * 内置网关（im-gateway）在线时本机收发让位，只有网关不可达时才回落本机轮询代答
 * （handleIncoming）——这条回退路径的提示词与发送行为对齐云端核心 v13 / 站内聊天：连发
 * 条数块（afterPersona）/世界书六位置/深度思考注入同一套，回复按站内句界切分逐条连发
 * （上限 8 条、条间真人节奏），思考块与 [M编号] 引用标记发送前剥除（不做引用转换）；
 * 线程逐条落库（= 站内/云端一样的多条气泡）。
 *
 * v2 方向不变：接入的目的是「你本人在真机微信上和 TA（AI 角色）聊天」，不是替你自动回复好友。
 * 用法：拿一个微信号（建议小号）扫我们生成的二维码 → 那个微信号就变成绑定的 AI 角色 →
 * 用你常用的微信加 TA 为好友，直接聊。
 *
 * 通道说明：ilinkai.weixin.qq.com 是微信官方对 Bot 开放的通道，扫码授权拿 bot_token，
 * 收发全是无状态 HTTP（getupdates 长轮询 + sendmessage）。二维码：iLink 返回的
 * qrcode_img_content 是授权页 URL（不是图片！），用 qrcode 库在本地生成二维码图。
 *
 * 持久化（同 music-login-qq 模式：内存明文 + AES-GCM 密文 kv）：
 * - kv 'wx-ilink-login'：登录凭证（botToken 等，密文）
 * - kv 'wx-ilink-msgs'：收发日志（明文，上限 200 条，接入页展示用）
 * - kv 'wx-ilink-auto'：本机自动回复开关
 * - kv 'wx-ilink-token-history'：本机最近 10 个 bot token（明文；取码时随 local_token_list
 *   上报，后端靠它认出环境亲缘——断开重连/换绑时不再被当作陌生环境风控）
 *
 * 24 小时在线：设置 → 云端助手，部署到用户自己的 Supabase / HF / ClawCloud（wx-cloud 模块）。
 * 接入/换绑/断开后自动重推运行包到云端（cloudAutoSync，已部署过才推；动态 import 避免循环依赖）。
 */

import { create } from 'zustand';
import QRCode from 'qrcode';
import { ensureKvReady, kvGet, kvSet, kvDel } from './idb-kv';
import { decryptSecret, encryptSecret, isEncrypted } from './secret-box';
import { buildPersonaSystemPrompt } from './persona';
import { buildMoodBlock } from './ai-mood';
import { buildDeviceBurstPrompt, splitReplySegments } from '@/lib/reply-count';
import { collectWbBlocks, wbRulesBlock } from './worldbook';
import { getDeepThinkOn, DEEP_THINK_RULE } from '@/lib/deep-think';
import { promptRule } from '@/lib/prompt-entries';
import { memChatRecallBlock } from '@/lib/memory';
import { getContact, ownerProfileFor } from './contacts-store';
import { getActiveAccountIdFor } from './accounts';
import { useSettings } from './store';
import { loadMsgs, saveMsgs, type WxMsg } from '@/components/apps/wx-app/core';
import { wxCloudSnapshot } from './wx-cloud/store';
import { fetchImGatewayStatus } from './wx-cloud/gateway';
// v22 云端健康断路器：云端历史读在熔断冷却期静默跳过（网关本地通道优先，云端只是镜像）
import { cloudCooling, noteCloudIo } from './wx-cloud/cloud-health';
import type { ContactRecord } from '@/lib/contacts';
import { BUILTIN_WX_STICKERS } from './builtin-stickers';
// v2.5.0 MCP 三通道：扫码登录成功后把 token 同步给 weixin-mcp 通道服务（:3120）
import { pushWeixinTokenToChannel } from './im-channels';

// ---------------- 类型 ----------------

/** 接入/换绑/断开后自动重推运行包到云端（已部署过才推；动态 import 避免与 wx-cloud 的循环依赖） */
function cloudAutoSync(reason: string): void {
  void import('./wx-cloud/supabase')
    .then((m) => m.autoSyncRunPackageIfDeployed(reason, 'wx'))
    .catch(() => undefined);
}

export interface WxIlinkLogin {
  botToken: string;
  botId: string;
  /** confirmed 回包的 baseurl（后续 Bot API 用；缺省回 ilinkai.weixin.qq.com） */
  baseUrl?: string;
  /** 扫码用户（ilink_user_id，绑定的是哪个微信号） */
  ilinkUserId?: string;
  /** 绑定的联系人（AI 角色）id：这个微信号扫完码就「变成」TA */
  boundContactId: string;
  /** 绑定联系人名快照（联系人被删后 UI 仍能显示） */
  boundContactName: string;
  connectedAt: number;
}

export interface WxIlinkMsg {
  id: string;
  fromUserId: string;
  text: string;
  /** AI 的回复（生成中为空） */
  reply?: string;
  replyErr?: string;
  ts: number;
}

export type WxQrStatus =
  | 'wait'
  | 'scaned'
  | 'confirmed'
  | 'expired'
  /** 微信要求 PIN：手机上显示数字，需在本页输入后随下一轮轮询上报 verify_code */
  | 'need_verifycode'
  /** PIN 错太多次被锁：自动换一张码（上限 3 次） */
  | 'verify_code_blocked'
  /** 这个微信号已绑定到其它环境：需先在原环境解绑或换号 */
  | 'binded_redirect';

export interface WxIlinkQr {
  qrcode: string;
  /** 本地生成的二维码图（data URL，直接 <img src>） */
  img: string;
  status: WxQrStatus;
  /** 需要输入 PIN 时的错误提示（输错码时展示；空 = 首次要求输入） */
  pinErr?: string;
  /** binded_redirect 等终态的引导文案 */
  hint?: string;
}

// ---------------- iLink 请求层 ----------------

/** base_info：版本对齐官方插件代际（协议文档：后端按 channel_version 识别客户端代际，认不出记 0.0.0 按不支持处理） */
const BASE_INFO = { channel_version: '2.4.10', bot_agent: 'OpenClaw' };

/** host 覆盖：login.baseUrl（confirmed 回包）去掉协议头后的裸域名；空 = 默认 ilinkai */
function hostOf(baseUrl?: string): string | undefined {
  const m = /^https:\/\/([a-z0-9.-]+)$/i.exec(String(baseUrl || '').trim());
  return m ? m[1].toLowerCase() : undefined;
}

async function ilink<T = Record<string, unknown>>(
  path: string,
  opts: { botToken?: string; body?: unknown; method?: 'GET' | 'POST'; host?: string; timeoutMs?: number } = {},
): Promise<T> {
  const res = await fetch('/api/weixin-ilink', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path,
      method: opts.method ?? 'POST',
      botToken: opts.botToken,
      body: opts.body ?? {},
      ...(opts.host ? { host: opts.host } : {}),
    }),
    // 状态长轮询与 getupdates 服务端挂 ~35s：客户端窗留足 50s，其余 40s
    signal: AbortSignal.timeout(opts.timeoutMs ?? 40_000),
  });
  const text = await res.text();
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(`iLink 响应异常（${res.status}）：${text.slice(0, 120)}`);
  }
  if (!res.ok) {
    const rec = j as { error?: string; message?: string };
    throw new Error(rec.message || rec.error || `iLink 请求失败（${res.status}）`);
  }
  return j as T;
}

// ---------------- 持久化（密文凭证 + 明文日志） ----------------

const LOGIN_KEY = 'wx-ilink-login';
const MSGS_KEY = 'wx-ilink-msgs';
const AUTO_KEY = 'wx-ilink-auto';
const MSGS_CAP = 200;
/** v5 游标持久化：页面刷新/重开后不再从空游标重收整批积压（重复回复风暴的根因） */
const BUF_KEY = 'wx-ilink-updates-buf';

let memLogin: WxIlinkLogin | null = null;
let wxConnectReady = false;

/** 同步读登录凭证（boot 后有效；供设置页云端模块等非 React 场景使用） */
export function wxIlinkLoginSnapshot(): WxIlinkLogin | null {
  return memLogin;
}

async function readEncJson<T>(key: string): Promise<T | null> {
  try {
    const raw = kvGet<string>(key);
    if (!raw) return null;
    const plain = isEncrypted(raw) ? await decryptSecret(raw) : raw;
    return JSON.parse(plain) as T;
  } catch {
    return null;
  }
}

async function writeEncJson(key: string, value: unknown): Promise<void> {
  try {
    const cipher = await encryptSecret(JSON.stringify(value));
    kvSet(key, cipher);
  } catch {
    // 加密失败不阻塞功能（secret-box 内部已有降级）
  }
}

// ---------------- bot token 历史（取码时随 local_token_list 上报，后端认环境亲缘） ----------------

const TOKEN_HISTORY_KEY = 'wx-ilink-token-history';
const TOKEN_HISTORY_CAP = 10;

let memTokenHistory: string[] = [];

/** 本机 token 历史（boot 后有效）：取码时作为 local_token_list 上报（最新在前，上限 10） */
function tokenHistorySnapshot(): string[] {
  return memTokenHistory.slice(0, TOKEN_HISTORY_CAP);
}

/** 记一个新 token（去重前置；断开不清空——重连同一环境靠它认亲缘） */
function rememberToken(token: string): void {
  if (!token) return;
  memTokenHistory = [token, ...memTokenHistory.filter((t) => t !== token)].slice(0, TOKEN_HISTORY_CAP);
  try {
    kvSet(TOKEN_HISTORY_KEY, JSON.stringify(memTokenHistory));
  } catch {
    /* 忽略 */
  }
}

function loadTokenHistory(): void {
  try {
    const raw = kvGet<string>(TOKEN_HISTORY_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    memTokenHistory = Array.isArray(list) ? list.filter((t) => typeof t === 'string' && t).slice(0, TOKEN_HISTORY_CAP) : [];
  } catch {
    memTokenHistory = [];
  }
}

// ---------------- v4.7.0 服务端 token 登记簿（binded_redirect 自动接管的根基） ----------------

/** 机主令「已连到其它环境能不能自动断开，接入新的」：
 *  iLink 协议没有解绑 API——断开只清本地凭证，微信侧绑定一直活着；手机 KV 丢了再扫
 *  同一个微信号会得到 binded_redirect（已绑定到当前环境，不再签发新凭证）。官方插件的
 *  处理是「复用本地已有凭证」；本地丢了就卡死。服务端登记簿（/api/weixin-ilink/tokens）
 *  把每次接入成功的 token 都记在服务器上（网关配置/官方账号目录里的也会被自动并入）：
 *  ① 取码时并入 local_token_list（后端认环境亲缘，换机/清数据也认得出来）；
 *  ② binded_redirect 时逐个校验登记簿 token，第一个活的 = 原有绑定 → 直接采纳接管。 */

/** 服务端登记簿快照缓存（30s：取码长轮询里多次合并不重复打接口） */
let serverTokensCache: { at: number; tokens: string[] } | null = null;

/** 服务端登记簿候选 token（含 botId/baseUrl 附件；GET 失败/未登录静默空表） */
async function fetchServerTokenRegistry(): Promise<Array<{ token: string; botId?: string; baseUrl?: string }>> {
  try {
    const res = await fetch('/api/weixin-ilink/tokens', { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    const j = (await res.json().catch(() => null)) as { tokens?: Array<{ token?: string; botId?: string; baseUrl?: string }> } | null;
    // v4.9.75 tsc 收口：filter 收窄进不了返回推断——显式类型守卫把 token 落成必填
    return (j?.tokens ?? []).filter((t): t is { token: string; botId?: string; baseUrl?: string } => !!t && typeof t.token === 'string' && !!t.token);
  } catch {
    return [];
  }
}

/** local_token_list 合并口径：本机历史 + 服务端登记簿（去重，最新在前，上限 10） */
async function mergedTokenList(): Promise<string[]> {
  const list: string[] = [];
  const seen = new Set<string>();
  for (const t of tokenHistorySnapshot()) {
    if (!seen.has(t)) {
      seen.add(t);
      list.push(t);
    }
  }
  try {
    if (!serverTokensCache || Date.now() - serverTokensCache.at > 30_000) {
      const reg = await fetchServerTokenRegistry();
      serverTokensCache = { at: Date.now(), tokens: reg.map((r) => r.token) };
    }
    for (const t of serverTokensCache.tokens) {
      if (!seen.has(t)) {
        seen.add(t);
        list.push(t);
      }
    }
  } catch {
    /* 服务端不可达：只用本机历史（原口径） */
  }
  return list.slice(0, TOKEN_HISTORY_CAP);
}

/** 把新 token 登记到服务端（接入成功后调用；fire-and-forget 静默） */
function registerTokenToServer(token: string, botId?: string, baseUrl?: string): void {
  if (!token) return;
  void fetch('/api/weixin-ilink/tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, ...(botId ? { botId } : {}), ...(baseUrl ? { baseUrl } : {}) }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => undefined);
}

/** 单个候选 token 校验（getupdates 空游标一次：活 token 快速返回，过期/无效抛错或 code -14） */
async function probeTokenAlive(token: string, baseUrl?: string): Promise<boolean> {
  try {
    const d = await ilink<{ ret?: number; error_code?: number }>('/ilink/bot/getupdates', {
      botToken: token,
      host: hostOf(baseUrl),
      timeoutMs: 12_000,
      body: { get_updates_buf: '', base_info: BASE_INFO },
    });
    return d.error_code !== -14;
  } catch {
    return false;
  }
}

// ---------------- 聊天线程同步（真机微信 ↔ 手机 App 聊天界面） ----------------

/** 往绑定联系人的微信聊天线程追加一条消息，并广播刷新事件（正在开着的聊天页实时上屏） */
function appendThreadMsg(contactId: string, m: WxMsg): void {
  try {
    const list = loadMsgs(contactId);
    if (list.some((x) => x.id === m.id)) return;
    saveMsgs(contactId, [...list, m]);
    window.dispatchEvent(new CustomEvent('chat-stream-sysline', { detail: { sessionKey: `wx:${contactId}` } }));
  } catch {
    /* 线程写入失败不影响微信收发 */
  }
}

/** 最近一条来消息的上下文（网站侧新回复转发回微信时用） */
let lastCtx: { fromUserId: string; contextToken: string } | null = null;

// ---------------- 人设 prompt（与站内聊天同一套：人设/连发条数/世界书/深度思考/心情/记忆召回） ----------------

/** 轮询代数：disconnect/关开关时 +1，旧循环自然退出 */
let loopGen = 0;
/** getupdates 游标（会话内有效；微信不补发历史消息，新会话从「现在」开始收） */
let updatesBuf = '';
/** 绑定联系人人设快照（v13 同源后仅作兜底记录、不早退：世界书挂载/深度思考开关/连发条数
 *  依赖现场状态，每次整体重算（成本可接受）；换绑/断开时照旧清空） */
let personaCache: { contactId: string; system: string } | null = null;

function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

// ---------------- 真机微信出站文本净化（iLink 通道只能发文字） ----------------

/** 微信经典表情代码名全集（wxb- 内置清单的 meaning；真机微信客户端会把 [名字] 文本渲染成真表情） */
const WX_CLASSIC_EMOJI_SET = new Set(BUILTIN_WX_STICKERS.map((s) => s.meaning));

/** 纯表情净化后的兜底颜文字（回复整条只剩大表情标记时，不至于变空消息） */
const WX_EMOJI_FALLBACKS = ['(¬‿¬)', '(๑•̀ㅂ•́)و✧', '٩(˃ᴗ˂)۶', '(っ˘ω˘ς)'];

/**
 * 真机微信出站净化：大表情标记 → 经典表情代码（能发的最大化），发不了的剥除。
 * - [表情包:wxb-调皮] / [表情包:wwb-调皮] / [表情:调皮] 等标记：去 ID 前缀后名字在经典
 *   表情清单内 → 转 [调皮]（真机微信直接显示成真表情，AI 等于真会发表情了）；不在清单
 *   （用户收藏大表情）→ 剥除（文字通道发不了图，留着只会是奇怪文字）
 * - [图片:xx] / [照片:xx] / [语音:xx] 等媒体标记 → 剥除
 * - 已是 [微笑] 形态的经典代码零改动；净空后拿颜文字兑底
 * 根因（用户实拍）：本机历史里站内微信的 [表情包:ID] 消息教会了 LLM 这个格式，而真机
 * 通道发不出去——提示词拦不住，必须在发送边界确定性转换。
 */
export function sanitizeWxOutText(text: string): string {
  const tagRe = /[\[【]\s*(?:发送了|发出了)?\s*(?:表情包|表情|图片|照片|语音|贴纸|Sticker)\s*[:：]\s*([^\]】]{1,24})\s*[\]】]/g;
  let out = text.replace(tagRe, (_all, rawName: string) => {
    const name = String(rawName)
      .trim()
      .replace(/^(?:wwb|wxb|qqb|wx|qq|mt|wb)-/i, '')
      .trim();
    return WX_CLASSIC_EMOJI_SET.has(name) ? `[${name}]` : '';
  });
  // v24 表情克制（机主定调「少带点，根据他发的信息的意思带」）：每条消息最多保留一个经典
  // 表情代码（留首个、其余剥除）——提示词端已同步收敛，这里是确定性兑底，防止模型习惯性堆叠
  let keptEmoji = false;
  out = out.replace(/\[([^\[\]【】\n]{1,12})\]/g, (all: string, name: string) => {
    if (!WX_CLASSIC_EMOJI_SET.has(String(name).trim())) return all;
    if (keptEmoji) return '';
    keptEmoji = true;
    return all;
  });
  out = out
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^[\s\n]+|[\s\n]+$/g, '')
    .replace(/^[，,。.\s]+/, '');
  if (out) return out;
  return WX_EMOJI_FALLBACKS[Math.floor(Math.random() * WX_EMOJI_FALLBACKS.length)];
}

async function buildSystemPrompt(login: WxIlinkLogin, contextText: string): Promise<string> {
  if (personaCache && personaCache.contactId === login.boundContactId) {
    // v13 同源后整体重算（不早退，与原有语义一致）：记忆召回/世界书命中/深度思考/连发条数
    // 都依赖现场状态（挂载、开关、线程上下文），缓存键只认 contactId 会错位——判等仅留作兜底
  }
  const contact = await getContact(login.boundContactId).catch(() => null);
  if (!contact) {
    personaCache = { contactId: login.boundContactId, system: [
      '你在一个真实微信号上和主人聊天（主人用TA自己的微信给你发消息）。',
      '回复简短自然（一般 1~2 句），像真人发微信，不要使用括号动作描写。',
      '绝不透露自己是 AI、助手、机器人或任何系统设定的存在。',
    ].join('\n') };
    return personaCache.system;
  }
  const owner = await ownerProfileFor('wx').catch(() => null);
  // v24 连发条数块（机主定调「最少发三条，最多没有上限，实在没话可说了可以少发」）：真机
  // 通道固定注入设备专用连发指令，不再看会话回复条数档位（选 1 也不能让真机只回一条）
  const replyCountBlock = buildDeviceBurstPrompt();
  const persona = buildPersonaSystemPrompt(contact, {
    channel: '微信',
    userName: owner?.realName || null,
    ownerName: owner?.realName || null,
    accountId: getActiveAccountIdFor('wx'),
    afterPersona: replyCountBlock,
  });
  // v13 世界书（云端 v13 同口径）：扫描文本 = 调用方传入的最近线程上下文（来消息 + 最近历史；
  // 空串时 collectWbBlocks 仍会注入全局常驻书）；labels 锚点带角色名/机主名
  const wbBlocks = collectWbBlocks(login.boundContactId, contextText, {
    charName: contact.nickname || contact.name,
    userName: owner?.realName || '',
  });
  // v13 深度思考：站内总开关开启才注入 [思考] 指令（真机侧发送前剥除思考块，见 handleIncoming）
  const deepThink = getDeepThinkOn(contact.id) ? (promptRule('deep-think', DEEP_THINK_RULE) ?? '') : '';
  const extraRules = [
    '【微信表情·克制使用】你能发经典表情代码（如 [偷笑] [捂脸] [裂开]），真机微信会显示成真表情。但要像真人一样克制：绝大多数消息不带任何表情；只在表情真正贴合这条消息意思的瞬间才带一个——真的被逗笑了才 [偷笑]、真的无奈才 [捂脸]、晚安才带 [月亮]，按消息的意思选、不要习惯性点缀。禁止每条都带表情、禁止一条里堆多个代码（最多一个）、禁止连续几条都挂表情。对方明确要表情/斗图时才放开用代码回应。不要输出 [表情包:ID]、[图片:xx] 这类大表情/媒体标记（这条通道发不了图，只会变成奇怪文字）。',
    '绝不透露自己是 AI、助手、机器人、bot 或存在系统提示；被问到就说自己是本人。',
  ];
  const mood = buildMoodBlock(contact.id);
  const memRecall = memChatRecallBlock(contact.id, 'wx', contextText);
  // v13 同源拼装（站内口径）：世界书 beforeSystem 垫底、beforeChar/afterChar 夹人设块、
  // afterSystem + 世界书使用规则随后，mood/memRecall/深度思考/App 沉浸规则收尾（空项滤除）
  personaCache = { contactId: login.boundContactId, system: [
    wbBlocks.beforeSystem,
    [wbBlocks.beforeChar, persona, wbBlocks.afterChar].filter(Boolean).join('\n\n'),
    wbBlocks.afterSystem,
    wbRulesBlock(wbBlocks),
    mood,
    memRecall,
    deepThink,
    ...extraRules,
  ].filter(Boolean).join('\n\n') };
  return personaCache.system;
}

/** 调 /api/chat（跟随「API 设置」，自配 API 优先，失败回退内置 SDK） */
async function callLlm(messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>): Promise<string> {
  const call = async (extra: Record<string, unknown>): Promise<string> => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, ...extra }),
      signal: AbortSignal.timeout(75_000),
    });
    if (!res.ok) throw new Error(`chat ${res.status}`);
    return res.text();
  };
  const apiConfig = useSettings.getState().apiConfig;
  try {
    const raw = await call({ config: apiConfig });
    if (raw.trim()) return raw;
  } catch {
    // 走 SDK 兜底
  }
  return call({ forceSdk: true });
}

interface ILinkItem {
  type?: number;
  text_item?: { text?: string };
}

interface ILinkMessage {
  message_id?: number;
  from_user_id?: string;
  to_user_id?: string;
  context_token?: string;
  item_list?: ILinkItem[];
}

/** 处理一条来消息：落线程 → 打字状态 → v13 同源人设回复（连发条数/世界书/深度思考）→ 逐条连发回微信 + 逐条落线程 */
async function handleIncoming(st: WxConnectStore, login: WxIlinkLogin, msg: ILinkMessage): Promise<void> {
  const textItem = (msg.item_list ?? []).find((i) => i.type === 1);
  const text = (textItem?.text_item?.text ?? '').trim();
  if (!text || !msg.from_user_id || !msg.context_token) return;
  if (msg.from_user_id === login.botId || msg.from_user_id.includes('@im.bot')) return; // 自己发出的（多端同收；@im.bot 后缀=机器人账号自发，与 botId 可能不同格式）

  const entry: WxIlinkMsg = {
    id: `${msg.message_id ?? Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    fromUserId: msg.from_user_id,
    text: text.slice(0, 2000),
    ts: Date.now(),
  };
  st.pushMsg(entry);
  // 对方（通常是你自己）说的 → 线程里记为「我方(me)」消息
  appendThreadMsg(login.boundContactId, { id: `wxr-${entry.id}`, role: 'me', content: text.slice(0, 2000), time: Date.now() });
  lastCtx = { fromUserId: msg.from_user_id, contextToken: msg.context_token };

  // 「正在输入」：getconfig 拿 ticket，回复期间每 4.5s 续一次（host 跟随 login.baseUrl）
  const api = { host: hostOf(login.baseUrl) };
  let typingTicket = '';
  let typingTimer: ReturnType<typeof setInterval> | null = null;
  try {
    const cfg = await ilink<{ ret?: number; typing_ticket?: string }>('/ilink/bot/getconfig', {
      botToken: login.botToken,
      host: api.host,
      body: { ilink_user_id: msg.from_user_id, context_token: msg.context_token, base_info: BASE_INFO },
    });
    typingTicket = cfg.typing_ticket ?? '';
  } catch {
    /* 打字状态可有可无 */
  }
  const stopTyping = () => {
    if (typingTimer) clearInterval(typingTimer);
    typingTimer = null;
    if (typingTicket) {
      void ilink('/ilink/bot/sendtyping', {
        botToken: login.botToken,
        host: api.host,
        body: { ilink_user_id: msg.from_user_id, typing_ticket: typingTicket, status: 2, base_info: BASE_INFO },
      }).catch(() => undefined);
    }
  };
  if (typingTicket) {
    const beat = () =>
      void ilink('/ilink/bot/sendtyping', {
        botToken: login.botToken,
        host: api.host,
        body: { ilink_user_id: msg.from_user_id, typing_ticket: typingTicket, status: 1, base_info: BASE_INFO },
      }).catch(() => undefined);
    beat();
    typingTimer = setInterval(beat, 4500);
  }

  try {
    // 组 prompt：人设 system + 绑定联系人线程的最近历史（真机/网页两侧聊天都在线程里，天然互通）
    const thread = loadMsgs(login.boundContactId).filter((m) => !m.kind || m.kind === 'text').slice(-14);
    const history = thread.slice(0, -1).map((m) => ({ role: m.role === 'me' ? ('user' as const) : ('assistant' as const), content: m.content.slice(0, 800) }));
    const contextText = thread.map((m) => `${m.role === 'me' ? '我' : 'TA'}: ${m.content}`).join('\n').slice(-1500);
    const system = await buildSystemPrompt(login, contextText);
    const reply = String((await callLlm([...history, { role: 'user', content: text.slice(0, 2000) }])).trim());
    // v13 剥除思考块与引用标记（回退路径不做 [M编号] 引用转换——云端核心才转文字引用行，这里剥除即可）
    const cleaned = reply
      .replace(/\[思考\][\s\S]*?\[\/思考\]/g, '')
      .replace(/[\[【]\s*引用\s*[:：]\s*M\s*\d{1,5}\s*[\]】]/g, '')
      .replace(/\[\s*M\s*\d{1,5}\s*\]/g, '');
    // v24 连发切分（机主定调「最少发三条，最多没有上限」）：真机通道恒为多条模式
    // （system 已带 buildDeviceBurstPrompt 的至少 3 条/无上限指令），不再按会话回复条数档位切换
    let segs = splitReplySegments(cleaned, true);
    // 每条单独过出站净化（大表情→经典代码/媒体标记剥除；净空时 sanitizeWxOutText 自带颜文字兜底）
    segs = segs.map((s) => sanitizeWxOutText(s)).filter(Boolean);
    if (!segs.length) throw new Error('生成了空回复');

    // 逐条连发（真人节奏）：条间随机 280~700ms；「正在输入」保活定时器全程照常续
    //（stopTyping 在 finally 收尾发 status 2），全部发完后照旧收尾；每条发出即落线程一条
    //「对方(peer)」消息（v13 同源：连发多条 = 站内/云端一样的多条气泡，后续历史与世界书扫描
    // 都按多条走），并标记为我们转发的（别再往微信发一遍）
    // v30 连发不吞段：逐条 try/catch + 单次重试——第 N 条失败（限流/超时）不再炸掉整个循环
    //  吞掉后面的段；只有真正发出的段落线程（网站不显示没发出去的段）；全部失败才记 replyErr
    let sentCount = 0;
    for (let i = 0; i < segs.length; i++) {
      let segOk = false;
      for (let attempt = 0; attempt < 2 && !segOk; attempt++) {
        try {
          await ilink('/ilink/bot/sendmessage', {
            botToken: login.botToken,
            host: api.host,
            body: {
              msg: {
                from_user_id: '',
                to_user_id: msg.from_user_id,
                client_id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
                message_type: 2,
                message_state: 2,
                context_token: msg.context_token,
                item_list: [{ type: 1, text_item: { text: segs[i].slice(0, 2000) } }],
              },
              base_info: BASE_INFO,
            },
          });
          segOk = true;
        } catch (sendErr) {
          if (attempt === 0) {
            await sleep(800 + Math.floor(Math.random() * 400)); // 单次重试（限流/抖动大多一次过）
          } else {
            console.warn('[wx-fallback] 第 ' + (i + 1) + '/' + segs.length + ' 条发送失败：', sendErr);
          }
        }
      }
      if (segOk) {
        sentCount++;
        const peerId = i === 0 ? `wxr-${entry.id}-r` : `wxr-${entry.id}-r${i + 1}`;
        knownPeerIds.add(peerId);
        appendThreadMsg(login.boundContactId, { id: peerId, role: 'peer', content: segs[i].slice(0, 2000), time: Date.now() });
      }
      if (i < segs.length - 1) await sleep(280 + Math.floor(Math.random() * 420));
    }
    if (!sentCount) throw new Error('微信连发全部失败（本机回退通道）');
    st.patchMsg(entry.id, { reply: segs.join('\n').slice(0, 2000) });
  } catch (e) {
    st.patchMsg(entry.id, { replyErr: e instanceof Error ? e.message : String(e) });
  } finally {
    stopTyping();
  }
}

// ---------------- 网页侧新回复 → 转发回真机微信 ----------------

/** 已知「对方(peer)」消息 id 集合：我们自己落的不转发；boot 时把存量全部视为已知（不发历史） */
const knownPeerIds = new Set<string>();

async function forwardThreadWatcher(login: WxIlinkLogin): Promise<void> {
  try {
    const list = loadMsgs(login.boundContactId);
    const fresh = list.filter((m) => m.role === 'peer' && (!m.kind || m.kind === 'text') && !knownPeerIds.has(m.id));
    for (const m of fresh) {
      knownPeerIds.add(m.id);
      if (!lastCtx) continue; // 还没有任何微信来消息，没有 context_token 可用
      await ilink('/ilink/bot/sendmessage', {
        botToken: login.botToken,
        host: hostOf(login.baseUrl),
        body: {
          msg: {
            from_user_id: '',
            to_user_id: lastCtx.fromUserId,
            client_id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            message_type: 2,
            message_state: 2,
            context_token: lastCtx.contextToken,
            item_list: [{ type: 1, text_item: { text: sanitizeWxOutText(m.content).slice(0, 2000) } }],
          },
          base_info: BASE_INFO,
        },
      }).catch(() => undefined);
    }
  } catch {
    /* 转发尽力而为 */
  }
}

// ---------------- 本机轮询主循环 ----------------

async function runLoop(gen: number): Promise<void> {
  const st = useWxConnect.getState();
  st.setLoop('running', '');
  while (gen === loopGen) {
    const { login, autoReply } = useWxConnect.getState();
    if (!login || !autoReply) break;
    // v8 双收双回防抖（全页面生效——原来只有接入页让位）：内置网关在跑时本机轮询让位，
    // 同一 botToken 两个轮询器会同收同回（重复回复）。让位期间仍跑网页侧新回复转发
    // （网站里打的字仍要送到真机微信），15s 后再看网关状态；网关停了自动收回本机轮询。
    try {
      const gw = await fetchImGatewayStatus();
      if (gw?.running) {
        await forwardThreadWatcher(login);
        await sleep(15000);
        continue;
      }
    } catch {
      /* 状态探不到（网关服务未起）不影响本机轮询 */
    }
    try {
      const d = await ilink<{ ret?: number; error_code?: number; msgs?: ILinkMessage[]; get_updates_buf?: string }>(
        '/ilink/bot/getupdates',
        // host 跟随 confirmed 回包的 baseurl（换域后继续可用）；长轮询窗 50s
        { botToken: login.botToken, host: hostOf(login.baseUrl), timeoutMs: 50_000, body: { get_updates_buf: updatesBuf, base_info: BASE_INFO } },
      );
      if (gen !== loopGen) break;
      if (d.error_code === -14) {
        useWxConnect.getState().setLoop('error', 'Token 已过期，请回到微信重新扫码接入');
        return;
      }
      if (typeof d.get_updates_buf === 'string' && d.get_updates_buf) {
        updatesBuf = d.get_updates_buf;
        // v5：游标落盘（页面刷新后不重收积压——重复回复风暴的根因）
        try {
          kvSet(BUF_KEY, updatesBuf);
        } catch {
          /* 忽略 */
        }
      }
      for (const m of d.msgs ?? []) {
        if (gen !== loopGen) break;
        await handleIncoming(useWxConnect.getState(), login, m).catch(() => undefined);
      }
      // 网页侧新回复转发（每轮一次）
      await forwardThreadWatcher(login);
      useWxConnect.setState({ lastPollAt: Date.now() });
      if (useWxConnect.getState().loopStatus === 'error') {
        useWxConnect.getState().setLoop('running', '');
      }
    } catch (e) {
      if (gen !== loopGen) return;
      useWxConnect.getState().setLoop('error', e instanceof Error ? e.message : String(e));
      await sleep(5000);
    }
  }
  if (gen === loopGen) useWxConnect.getState().setLoop('off', '');
}

// ---------------- Store ----------------

interface WxConnectStore {
  ready: boolean;
  login: WxIlinkLogin | null;
  autoReply: boolean;
  loopStatus: 'off' | 'running' | 'error';
  loopError: string;
  lastPollAt: number | null;
  msgs: WxIlinkMsg[];
  qr: WxIlinkQr | null;
  qrLoading: boolean;
  testing: boolean;
  lastTest: { ok: boolean; msg: string; at: number } | null;
  /** 云端聊天记录拉取中（拉取云端代答的真机微信对话合进手机聊天界面） */
  pulling: boolean;

  boot: () => Promise<void>;
  /** 选好绑定联系人后取二维码并开始官方协议状态机（长轮询 + PIN + 重定向 + 换码） */
  startQr: (contactId: string, contactName: string) => Promise<void>;
  /** 提交微信 PIN（need_verifycode 时 UI 输入 → 下一轮轮询带 verify_code） */
  submitPin: (pin: string) => void;
  cancelQr: () => void;
  /** 换绑角色（不重新扫码，只改绑定的联系人） */
  rebindContact: (contactId: string, contactName: string) => Promise<void>;
  disconnect: () => Promise<void>;
  /** 测试连接：getupdates 一次（有效 token 会快速返回，无效/过期会报错） */
  test: () => Promise<boolean>;
  setAutoReply: (v: boolean) => void;
  pushMsg: (m: WxIlinkMsg) => void;
  patchMsg: (id: string, patch: Partial<WxIlinkMsg>) => void;
  clearMsgs: () => void;
  /** 拉取云端微信聊天记录（测试云端/云端轮询代答的对话同步进手机聊天界面） */
  pullHistory: () => Promise<void>;
  setLoop: (s: 'off' | 'running' | 'error', err: string) => void;
}

/** 扫码状态机代数：start/stop/cancel 递增，旧循环自动退出 */
let qrGen = 0;
/** PIN 待提交的 resolver（need_verifycode 时 UI 输入后唤醒轮询循环） */
let pinResolve: ((pin: string) => void) | null = null;

export const useWxConnect = create<WxConnectStore>((set, get) => ({
  ready: false,
  login: null,
  autoReply: false,
  loopStatus: 'off',
  loopError: '',
  lastPollAt: null,
  msgs: [],
  qr: null,
  qrLoading: false,
  testing: false,
  lastTest: null,
  pulling: false,

  boot: async () => {
    if (wxConnectReady) return;
    wxConnectReady = true;
    try {
      await ensureKvReady();
      loadTokenHistory();
      memLogin = await readEncJson<WxIlinkLogin>(LOGIN_KEY);
      if (memLogin?.botToken) rememberToken(memLogin.botToken);
      const msgs = await readEncJson<WxIlinkMsg[]>(MSGS_KEY).catch(() => null);
      // v5：恢复游标（上次会话收过的不再重收——刷新页面后不会把积压重新回一遍）
      try {
        const savedBuf = kvGet<string>(BUF_KEY);
        if (savedBuf) updatesBuf = savedBuf;
      } catch {
        /* 忽略 */
      }
      const auto = (() => {
        try {
          return kvGet<string>(AUTO_KEY) === '1';
        } catch {
          return false;
        }
      })();
      const list = Array.isArray(msgs) ? msgs.slice(-MSGS_CAP) : [];
      set({ login: memLogin, msgs: list, autoReply: auto && !!memLogin, ready: true });
      if (memLogin) {
        // 存量对方消息全部视为已知（不把历史回复重发到微信）
        try {
          for (const m of loadMsgs(memLogin.boundContactId)) {
            if (m.role === 'peer') knownPeerIds.add(m.id);
          }
        } catch {
          /* 忽略 */
        }
        if (auto) {
          loopGen++;
          void runLoop(loopGen);
        }
      }
    } catch {
      set({ ready: true });
    }
  },

  /**
   * 官方协议状态机（Tencent/openclaw-weixin docs/protocol_zh_CN.md）：
   * ① POST get_bot_qrcode?bot_type=3，请求体 {local_token_list}（本机最近 10 个 bot token——
   *   后端靠它认出环境亲缘，重绑不被当陌生环境风控）
   * ② GET get_qrcode_status?qrcode=… 串行长轮询（服务端挂 ~35s；超时/网络错 = wait 续轮）。
   *    状态：wait / scaned / confirmed（保存 bot_token+ilink_bot_id+baseurl+ilink_user_id）/
   *    expired / 含 need_verifycode（手机显示数字 → 用户输入 → 下一轮带 verify_code，
   *    再遇 need_verifycode = 输错重输）/ verify_code_blocked（错太多，换码重试 ≤3）/
   *    scaned_but_redirect（后续轮询切 redirect_host）/ binded_redirect（已绑其它环境，终态引导）
   * ③ 过期/锁死自动换码重试 3 次，超限提示稍后再试。
   */
  startQr: async (contactId, contactName) => {
    if (get().qrLoading) return;
    const myGen = ++qrGen;
    set({ qrLoading: true, qr: null });
    try {
      await ensureKvReady();
      // v4.7.0 取码前重查服务端登记簿（binded_redirect 自动接管的候选集保持最新）
      serverTokensCache = null;
      // 换码重试外环（expired / verify_code_blocked ≤ 3 次）
      for (let refresh = 0; refresh <= 3 && qrGen === myGen; refresh++) {
        const d = await ilink<{ qrcode?: string; qrcode_img_content?: string; ret?: number }>(
          '/ilink/bot/get_bot_qrcode?bot_type=3',
          // local_token_list：本机 token 历史 + 服务端登记簿（v4.7.0 合并口径——后端认
          // 环境亲缘的依据；协议上限 10 个）
          { body: { local_token_list: await mergedTokenList() } },
        );
        if (qrGen !== myGen) return;
        if (!d.qrcode || !d.qrcode_img_content) throw new Error('iLink 未返回二维码');
        // qrcode_img_content 是授权页 URL（不是图片）——本地生成二维码 data URL
        const img = await QRCode.toDataURL(d.qrcode_img_content, { width: 320, margin: 2 });
        set({ qr: { qrcode: d.qrcode, img, status: 'wait' }, qrLoading: false });

        const qrcode = d.qrcode;
        let statusHost: string | undefined; // scaned_but_redirect 后续切 redirect_host
        let pin = ''; // 暂存 PIN：仅随「下一次」轮询上报（协议约定）
        let wasPin = false; // 上一轮是否处于 PIN 输入（区分首次要求与输错重输）
        interface QrStatusResp {
          status?: string;
          bot_token?: string;
          ilink_bot_id?: string;
          baseurl?: string;
          ilink_user_id?: string;
          redirect_host?: string;
        }
        // 串行长轮询内环
        while (qrGen === myGen) {
          const cur = get().qr;
          if (!cur || cur.qrcode !== qrcode) return; // 被新码/取消取代
          const qs = `qrcode=${encodeURIComponent(qrcode)}${pin ? `&verify_code=${encodeURIComponent(pin)}` : ''}`;
          let s: QrStatusResp | null = null;
          try {
            s = await ilink<QrStatusResp>(`/ilink/bot/get_qrcode_status?${qs}`, {
              method: 'GET',
              body: {},
              host: statusHost,
              timeoutMs: 50_000,
            });
          } catch {
            // 协议：单次失败/超时按 wait 续轮（短歇后重试）
            await sleep(1000);
            continue;
          }
          if (qrGen !== myGen) return;
          const status = String(s?.status || 'wait');
          // ① confirmed：保存凭证（含 baseurl / ilink_user_id）
          if (status === 'confirmed' && s?.bot_token && s?.ilink_bot_id) {
            const login: WxIlinkLogin = {
              botToken: s.bot_token,
              botId: s.ilink_bot_id,
              ...(typeof s.baseurl === 'string' && s.baseurl ? { baseUrl: s.baseurl } : {}),
              ...(typeof s.ilink_user_id === 'string' && s.ilink_user_id ? { ilinkUserId: s.ilink_user_id } : {}),
              boundContactId: contactId,
              boundContactName: contactName,
              connectedAt: Date.now(),
            };
            memLogin = login;
            await writeEncJson(LOGIN_KEY, login);
            rememberToken(login.botToken);
            // v4.7.0 服务端登记簿：新 token 落服务器（换机/清数据后 binded_redirect 自动接管的候选）
            registerTokenToServer(login.botToken, login.botId, login.baseUrl);
            personaCache = null;
            lastCtx = null;
            updatesBuf = '';
            pinResolve = null;
            set({ login, qr: { ...cur, status: 'confirmed', pinErr: undefined }, msgs: [], lastTest: null });
            // 扫码接入成功后默认开启本机自动回复（用户可关；24h 在线建议部署云端）
            get().setAutoReply(true);
            // v2.5.0：同步给 weixin-mcp 通道服务（新通道即刻起轮询；服务未起静默跳过）
            void pushWeixinTokenToChannel(login.botToken, login.baseUrl || 'https://ilinkai.weixin.qq.com', login.botId);
            // 已部署过云端则自动重推运行包（微信通道即刻生效，无需手动点同步）
            cloudAutoSync('微信接入成功');
            // v30 接入即秒回：接入成功 ≠ 网关在跑（网关 rt 可能因热重载/自恢复失败已静默丢失，
            //  开关 UI 仍显示开）——已部署过云端就顺带确保网关在线，免去「接入后发消息不回、
            //  要手动关开秒回加速才回」的坑。动态 import 避免与 wx-cloud 的循环依赖。
            void import('./wx-cloud/gateway')
              .then((m) => m.ensureImGatewayRunning('微信接入成功'))
              .catch(() => undefined);
            return;
          }
          // ② 需要输入 PIN（含 need_verifycode / confirmed_but_need_verifycode）
          if (status.includes('need_verifycode')) {
            set({
              qr: {
                ...cur,
                status: 'need_verifycode',
                pinErr: wasPin ? '数字不对，看看微信上显示的是多少，重新输一次' : undefined,
              },
            });
            const typed = await new Promise<string>((resolve) => {
              pinResolve = resolve;
            });
            if (qrGen !== myGen) return;
            pin = typed.trim().replace(/\D/g, '').slice(0, 8);
            wasPin = true;
            continue; // 下一轮带 verify_code（返回 need_verifycode 依旧 = 输错）
          }
          // ③ 已扫码（带过 verify_code 时表示数字已接受 → 丢弃）
          if (status === 'scaned') {
            pin = '';
            wasPin = false;
            if (cur.status !== 'scaned') set({ qr: { ...cur, status: 'scaned', pinErr: undefined } });
            continue;
          }
          // ④ 过期 / 错码锁死：换码重试（≤3），超限退出引导
          if (status === 'expired' || status === 'verify_code_blocked') {
            pin = '';
            pinResolve = null;
            if (refresh >= 3) {
              set({
                qr: {
                  ...cur,
                  status: 'expired',
                  hint: status === 'verify_code_blocked' ? '数字错太多次被锁：稍后再试，或点重新获取' : undefined,
                },
              });
              return;
            }
            break; // 外环换新码
          }
          // ⑤ 扫码后换域：后续轮询切 redirect_host
          if (status === 'scaned_but_redirect') {
            const rh = String(s?.redirect_host || '').trim();
            if (rh) statusHost = rh.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
            if (cur.status !== 'scaned') set({ qr: { ...cur, status: 'scaned', pinErr: undefined } });
            continue;
          }
          // ⑥ 已绑到本环境（v4.7.0 自动接管）：官方语义是「这个 Bot 已绑定到当前 OpenClaw，
          //    不再签发新凭证——复用本地已有凭证」。本地凭证丢了就取服务端登记簿候选逐个
          //    校验，第一个活的 = 原有绑定 → 直接采纳（重存登录态 + 推网关/通道 + 恢复
          //    已连接视图）——「自动断开旧的、接入新的」的等价实现（绑定本来就是同一条）。
          //    没有活候选才落回原终态引导。
          if (status === 'binded_redirect') {
            pinResolve = null;
            set({
              qr: {
                ...cur,
                status: 'binded_redirect',
                hint: '这个微信号已连接到本环境——正在自动接管原有接入…',
              },
            });
            const adopted = await adoptExistingBinding(contactId, contactName);
            if (adopted && qrGen === myGen) return; // 接管成功：confirmed 语义已接管（已连接视图）
            if (qrGen !== myGen) return;
            set({
              qr: {
                ...cur,
                status: 'binded_redirect',
                hint: '没能自动接管：换一个微信号扫，或稍后再试（绑定还活在原环境里）',
              },
            });
            return;
          }
          // ⑦ wait：继续长轮询
          if (cur.status !== 'wait') set({ qr: { ...cur, status: 'wait', pinErr: undefined } });
        }
      }
    } catch (e) {
      set({ qrLoading: false });
      throw e;
    }
  },

  submitPin: (pin) => {
    const r = pinResolve;
    pinResolve = null;
    if (r) r(pin);
  },

  cancelQr: () => {
    qrGen++;
    const r = pinResolve;
    pinResolve = null;
    if (r) r('');
    set({ qr: null });
  },

  rebindContact: async (contactId, contactName) => {
    const login = get().login;
    if (!login) return;
    const next: WxIlinkLogin = { ...login, boundContactId: contactId, boundContactName: contactName };
    memLogin = next;
    personaCache = null;
    await writeEncJson(LOGIN_KEY, next);
    set({ login: next });
    // 换绑后云端人设同步更新
    cloudAutoSync('微信换绑角色');
  },

  disconnect: async () => {
    loopGen++;
    qrGen++;
    const r = pinResolve;
    pinResolve = null;
    if (r) r('');
    updatesBuf = '';
    try {
      kvDel(BUF_KEY);
    } catch {
      /* 忽略 */
    }
    personaCache = null;
    lastCtx = null;
    knownPeerIds.clear();
    memLogin = null;
    try {
      await kvDel(LOGIN_KEY);
      kvDel(AUTO_KEY);
    } catch {
      /* 忽略 */
    }
    // token 历史保留（断开重接同一环境靠它认亲缘）
    set({ login: null, autoReply: false, qr: null, loopStatus: 'off', loopError: '', lastPollAt: null, lastTest: null });
    // 断开后自动重推（云端立即停用微信通道）
    cloudAutoSync('微信已断开');
  },

  test: async () => {
    const login = get().login;
    if (!login) return false;
    set({ testing: true });
    try {
      const d = await ilink<{ ret?: number; error_code?: number; get_updates_buf?: string }>('/ilink/bot/getupdates', {
        botToken: login.botToken,
        body: { get_updates_buf: '', base_info: BASE_INFO },
      });
      const expired = d.error_code === -14;
      const ok = !expired;
      const msg = expired ? 'Token 已过期，请重新扫码接入' : ok ? '连接正常，通道可用' : `通道返回异常（code ${d.error_code}）`;
      set({ testing: false, lastTest: { ok, msg, at: Date.now() } });
      return ok;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      set({ testing: false, lastTest: { ok: false, msg, at: Date.now() } });
      return false;
    }
  },

  setAutoReply: (v) => {
    const login = get().login;
    try {
      kvSet(AUTO_KEY, v ? '1' : '0');
    } catch {
      /* 忽略 */
    }
    if (!v) {
      loopGen++;
      set({ autoReply: false, loopStatus: 'off', loopError: '' });
      return;
    }
    set({ autoReply: true });
    if (login && get().loopStatus === 'off') {
      loopGen++;
      void runLoop(loopGen);
    }
  },

  pushMsg: (m) => {
    const list = [...get().msgs, m].slice(-MSGS_CAP);
    set({ msgs: list });
    try {
      kvSet(MSGS_KEY, JSON.stringify(list));
    } catch {
      /* 忽略 */
    }
  },

  patchMsg: (id, patch) => {
    const list = get().msgs.map((m) => (m.id === id ? { ...m, ...patch } : m));
    set({ msgs: list });
    try {
      kvSet(MSGS_KEY, JSON.stringify(list));
    } catch {
      /* 忽略 */
    }
  },

  clearMsgs: () => {
    set({ msgs: [] });
    try {
      kvDel(MSGS_KEY);
    } catch {
      /* 忽略 */
    }
  },

  setLoop: (s, err) => set({ loopStatus: s, loopError: err }),

  pullHistory: async () => {
    if (get().pulling) return;
    set({ pulling: true });
    try {
      await pullWxCloudHistory();
    } finally {
      set({ pulling: false });
    }
  },
}));

// ---------------- v4.7.0 binded_redirect 自动接管（机主令「自动断开旧的，接入新的」） ----------------

/**
 * 采纳服务端登记簿里的原有绑定（startQr 遇 binded_redirect 时调用）：
 * 候选 = 服务端登记簿（最新在前）+ 本机 KV 历史，逐个 getupdates 空游标校验；
 * 第一个活的 token 就是微信侧还活着的原绑定 → 直接当 confirmed 采纳（同
 * confirmed 语义全套：落登录态 + 开自动回复 + 推通道服务 + 云同步 + 拉起网关）。
 * 返回 true = 已接管（调用方按 confirmed 收场）；false = 没有活候选（回终态引导）。
 */
async function adoptExistingBinding(contactId: string, contactName: string): Promise<boolean> {
  try {
    // 候选集：服务端登记簿（绕过缓存取最新）在前，本机历史兜底
    serverTokensCache = null;
    const registry = await fetchServerTokenRegistry();
    const byToken = new Map<string, { token: string; botId?: string; baseUrl?: string }>(
      registry.map((r) => [r.token, r]),
    );
    for (const t of tokenHistorySnapshot()) if (!byToken.has(t)) byToken.set(t, { token: t });
    const candidates = [...byToken.values()];
    for (const cand of candidates) {
      if (!(await probeTokenAlive(cand.token, cand.baseUrl))) continue;
      // 活 token = 原有绑定：按 confirmed 同款语义采纳
      const login: WxIlinkLogin = {
        botToken: cand.token,
        botId: cand.botId ?? '',
        ...(cand.baseUrl ? { baseUrl: cand.baseUrl } : {}),
        boundContactId: contactId,
        boundContactName: contactName,
        connectedAt: Date.now(),
      };
      memLogin = login;
      await writeEncJson(LOGIN_KEY, login);
      rememberToken(login.botToken);
      registerTokenToServer(login.botToken, login.botId, login.baseUrl);
      personaCache = null;
      lastCtx = null;
      updatesBuf = '';
      pinResolve = null;
      const curQr = useWxConnect.getState().qr;
      useWxConnect.setState({
        login,
        qr: curQr ? { ...curQr, status: 'confirmed', pinErr: undefined, hint: '已自动接管原有接入' } : null,
        msgs: [],
        lastTest: null,
      });
      useWxConnect.getState().setAutoReply(true);
      void pushWeixinTokenToChannel(login.botToken, login.baseUrl || 'https://ilinkai.weixin.qq.com', login.botId);
      cloudAutoSync('微信自动接管接入');
      void import('./wx-cloud/gateway')
        .then((m) => m.ensureImGatewayRunning('微信自动接管接入'))
        .catch(() => undefined);
      console.log('[weixin-connect] binded_redirect 自动接管成功：已复用原有绑定 token');
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** 读消息日志（云部署模块组运行包历史用；同步读内存态） */
export function wxIlinkMsgsSnapshot(): WxIlinkMsg[] {
  return useWxConnect.getState().msgs;
}

// ---------------- 云端聊天记录拉取（云端代答的真机微信对话合进手机聊天界面） ----------------

/** 云端 wx-cloud/history.json 的条目（角色视角：user=真机微信上发消息的人、assistant=TA 的回复）。
 *  v2.5.8 img=入站图片落盘路径（/im-img/xxx，网关通道条目）——合并渲染成真图气泡。 */
interface WxCloudHistItem {
  role?: string;
  content?: string;
  ts?: number;
  img?: string;
}

/**
 * 拉取云端微信聊天记录：云端助手代答（测试云端/定时轮询代跑）收发的对话存在 Supabase
 * Storage wx-cloud/history.json（最近 30 条）——拉回来按「真机微信上的人=me、TA=peer」合进
 * 手机里与绑定角色的微信聊天界面（去重：确定性 id，拉过的不会重复入列）。
 * 与「本机实时回复」互不干扰：本机路径的消息已直接落聊天界面；这里只补云端路径的记录
 * （用户实测反馈：点「测试云端」后 TA 在真机微信里回复了，但网站聊天界面里看不到——
 * 云端代答的对话只有云端有，拉一次即合进来看）。
 * v12 单飞闸：手动按钮 / 接入页 / cloud-history-sync 自动轮询 / store 动作多路并发
 * 调用时共享同一轮在飞结果——防并发双写本地线程（同 QQ 侧 pullQqCloudHistory）。
 */
let wxPullInFlight: Promise<{ ok: boolean; msg: string; added?: number }> | null = null;

export function pullWxCloudHistory(): Promise<{ ok: boolean; msg: string; added?: number }> {
  if (!wxPullInFlight) {
    wxPullInFlight = doPullWxCloudHistory().finally(() => {
      wxPullInFlight = null;
    });
  }
  return wxPullInFlight;
}

async function doPullWxCloudHistory(): Promise<{ ok: boolean; msg: string; added?: number }> {
  const cloud = wxCloudSnapshot();
  const supa = cloud.supabase;
  const login = memLogin;
  if (!login) return { ok: false, msg: '还没接入真机微信' };
  if (!login.boundContactId) return { ok: false, msg: '还没绑定角色：请先选择一个 AI 角色' };
  // v2.5.8 删除保护（机主令「网页上删真机聊天记录删不掉」根修）：对账 sync-deleted——
  // 登记过的同步 id 从线程里消失 = 用户删了它 → 永久跳过（服务端历史文件里的记录永远都在，
  // 不登记的话下一轮又合并回来）
  const delMod = await import('./sync-deleted');
  const delThreadKey = `wxcloud:${login.boundContactId}`;
  // v21 网关本地通道优先：网关在线期间真机微信收发的每条记录都在本机文件里（核心
  // saveWxHistory 镜像落盘，与 Supabase Storage 无关）——Storage 被 402/502 限制/项目
  // 暂停期间网站微信聊天界面照常显示。网关不在线/连不上时本通道为空，走下方云端双
  // 通道（v8 原逻辑：serviceKey 直连 / 云端函数 read-file 中继）。
  const gwList: WxCloudHistItem[] = [];
  try {
    const { fetchGatewayLocalHistory } = await import('./wx-cloud/gateway');
    const gw = await fetchGatewayLocalHistory('wx');
    for (const m of gw || []) {
      const content = m && typeof m.content === 'string' ? m.content : '';
      const img = m && typeof (m as { img?: string }).img === 'string' ? (m as { img?: string }).img! : '';
      if (!content.trim() && !img) continue;
      // v2.5.8 img=入站图片落盘路径（网关核心落 public/im-img）——合并成真图气泡
      gwList.push({ role: m.role, content, ts: Number(m.ts) || Date.now(), ...(img ? { img } : {}) });
    }
  } catch {
    /* 网关通道失败：回退云端 */
  }
  // 云端双通道（v21：失败不再拦截本地通道合并——两路按确定性 id 去重，云端只是镜像）；
  // v22 熔断冷却期：云端段整体跳过（免 402 报错风暴）——网关本地通道已取到的照常合并，
  // 受限期间真机收发记录仍照常显示（本地权威，云端只是镜像）
  let cloudMsg = '';
  let cloudList: WxCloudHistItem[] = [];
  if (supa?.ref && (supa.serviceKey || supa.secret) && !cloudCooling()) {
    try {
      let j: { msgs?: WxCloudHistItem[] } | null = null;
      if (supa.serviceKey) {
        // 新式 sb_secret_ key 只能放 apikey 头（Bearer 会被当 JWT 报 400 Invalid Compact JWS）
        const k = supa.serviceKey;
        const isNewStyle = k.startsWith('sb_secret_') || k.startsWith('sb_publishable_');
        const res = await fetch(`https://${supa.ref}.supabase.co/storage/v1/object/wx-cloud/history.json`, {
          headers: isNewStyle ? { apikey: k } : { apikey: k, Authorization: `Bearer ${k}` },
          signal: AbortSignal.timeout(15_000),
        });
        // v22 熔断证据采集：直读 Storage 的成败计入站内熔断器（402/5xx 连续 3 次 → 冷却）
        noteCloudIo(res.ok, res.status);
        if (!res.ok) cloudMsg = '云端还没有微信聊天记录（真机微信上和 TA 聊过之后才有）';
        else j = (await res.json()) as { msgs?: WxCloudHistItem[] };
      } else {
        // 动态 import 防模块环（supabase.ts → run-package.ts → 本文件）
        const { readBucketJsonViaRelay } = await import('./wx-cloud/supabase');
        j = await readBucketJsonViaRelay<{ msgs?: WxCloudHistItem[] }>(supa.ref, 'history.json');
        if (!j) {
          cloudMsg =
            '云端还没有微信聊天记录（真机微信上和 TA 聊过之后才有）。若 TA 在真机上一直不回：回 设置 → 云端助手 重新点一次「一键部署」（升级云端函数）再看';
        }
      }
      if (j && Array.isArray(j.msgs)) cloudList = j.msgs;
    } catch (e) {
      cloudMsg = e instanceof Error ? e.message : String(e);
    }
  } else {
    cloudMsg = '云端未就绪：请先到 设置 → 云端助手 完成部署';
  }
  const list = [...gwList, ...cloudList];
  if (!list.length) return { ok: false, msg: cloudMsg || '云端还没有微信聊天记录（真机微信上和 TA 聊过之后才有）' };
    const cur = loadMsgs(login.boundContactId);
    const seen = new Set(cur.map((m) => m.id));
    // v2.5.8 删除保护：对账（登记过的同步 id 消失 = 已删）→ 已删的跳过不再合并
    const deletedIds = delMod.reconcileSyncSeen(delThreadKey, seen);
    const add: WxMsg[] = [];
    // v2.4.46 排序根修（机主令「同一秒内的多条消息保留原始顺序」）：列表顺序（网关文件/云端
    // 数组的追加序）即真实收发序——合并前先把时间戳归一成非递减（平局/回退一律 +1ms 顺位拉开），
    // 之后任何按 time 的排序都不会把先发的句子排到后面。
    let mergePrevTs = 0;
    for (const m of list) {
      if (!m) continue;
      if (!m.img && (typeof m.content !== 'string' || !m.content.trim())) continue; // v2.5.8 纯图条目（无 content 有 img）也合并
      const mine = m.role === 'user'; // 云端视角：user=真机微信上发消息的人（=机主）→ 站内 me
      let ts = Number(m.ts) || Date.now();
      if (ts <= mergePrevTs) ts = mergePrevTs + 1;
      mergePrevTs = ts;
      // 确定性 id：ts+角色+内容散列——同一云端记录重复拉取不重复入列（head 截断不撞号）
      let h = 0;
      const c = (m.img ? m.img + '|' : '') + String(m.content || '').slice(0, 64);
      for (let i = 0; i < c.length; i++) h = (h * 31 + c.charCodeAt(i)) >>> 0;
      const id = `wxcloud-${ts}-${mine ? 'u' : 'a'}-${h % 9973}`;
      if (seen.has(id)) continue;
      if (deletedIds.has(id)) continue; // v2.5.8 用户删过的不再合并回来
      // v10 近似重复防护：本机实时回复开着、云端（cron/网关）也回了同一条时，主人自己那条
      // 消息会同时从两条路落线程（本机一条 + 云端拉回一条）——同角色同内容 ±150s 内已有
      // 就不重复入列（TA 的回复两边内容不同，不去重，避免误删不同回复）。
      if (mine && !m.img && cur.some((x) => x.role === 'me' && Math.abs((x.time ?? 0) - ts) < 150_000 && x.content === m.content)) continue;
      // v11 列内去重：同 id（云端同一条被双写时确定性 id 相同）只入一次——不回填 seen
      // 的话两条都会进 add，本地出现重复 key（QQ 侧同款问题的微信版）。
      seen.add(id);
      // v2.5.8 带图条目 → 图片消息（kind:'image'：网页聊天界面显示真图，机主令「网页上显示
      // 的是图片描述，不是真正的图片」根修）；desc 从 content 提取（AI 历史可见）
      // v2.5.9 已读回执（机主令「没打开还显示已读」根修）：同步进来的 TA（peer）消息带 unread: true——
      // 没打开会话就一直显示未读，打开看了（聊天页「看了就算已读」effect）/回话才转已读。
      // 我方（me）消息：真机上发出时多半已被回复，不带 unread（已读态）。
      if (m.img) {
        // v2.4.52 表情包气泡（机主令「网页上的聊天记录显示表情包，不是文字」）：AI 在真机
        // 发的表情包（存档行 [表情:名字] + img）→ 合并成贴纸消息（kind:'sticker' + stk，
        // 聊天页渲染成真表情图，不再是文字）
        const emoName = String(m.content || '').match(/[\[【]\s*表情\s*[:：]\s*([^\]】]{0,24})\s*[\]】]/)?.[1]?.trim() ?? '';
        if (emoName) {
          add.push({ id, role: mine ? 'me' : 'peer', content: '', time: ts, kind: 'sticker', stk: { url: m.img, meaning: emoName }, ...(mine ? {} : { unread: true }) });
        } else {
          const dm = String(m.content || '').match(/对方发来一张图片：([^）]*)/) || String(m.content || '').match(/对方发的图片内容：([^）]*)/);
          const desc = dm ? dm[1].trim() : '';
          add.push({ id, role: mine ? 'me' : 'peer', content: '[图片]', time: ts, kind: 'image', img: { src: m.img, ...(desc ? { desc } : {}) }, ...(mine ? {} : { unread: true }) });
        }
      } else {
        add.push({ id, role: mine ? 'me' : 'peer', content: String(m.content).slice(0, 2000), time: ts, ...(mine ? {} : { unread: true }) });
      }
    }
    if (add.length) {
      // v2.4.46：已归一非递减，此排序仅为安全兑底（稳定排序 + 平局保序见 sortMsgsByTime）
      add.sort((a, b) => a.time - b.time);
      saveMsgs(login.boundContactId, [...cur, ...add]);
      // v2.5.8 删除保护：登记本轮合并的 id（下一轮它们消失 = 被用户删除）
      delMod.noteSyncSeen(delThreadKey, add.map((m) => m.id));
      // 聊天页开着时实时增量合并（与工具轮系统行同款事件）
      window.dispatchEvent(new CustomEvent('chat-stream-sysline', { detail: { sessionKey: `wx:${login.boundContactId}` } }));
    }
    return { ok: true, msg: add.length ? `已同步 ${add.length} 条到微信聊天界面` : '云端暂无新记录', added: add.length };
}
