/**
 * ============================================================================
 * reply-engine —— 三通道（weixin-mcp / qqbot-mcp / wecom）共享回复引擎
 * ============================================================================
 *
 * 机主令（v2.5.0 · 「用现成 MCP Server 接入微信/企微/QQ」）：新通道不走
 * im-gateway 的 WX_CLOUD_CORE（那是 iLink/QQ-WS 通道的 v13 深度打磨版，含
 * Supabase 运行包物化），独立做一个轻量引擎，直接复用同一份人设与 LLM 配置：
 *
 * - 人设/LLM：读 im-gateway/local-config.json（wechat.persona.system + llm）
 *   ——与内置网关同一份谢予安人设，换人设只改这一处，三通道同步生效；
 * - 历史：im-gateway/local-channel-history.json（按 channel+peer 分桶，
 *   每 peer 上限 40 条）；
 * - 回复行为对齐 im-gateway 口径：按行拆多条连发（上限 8 条），
 *   [表情包:ID] 标记经 stickerMap 映射成微信经典表情名（发 [名字] 文本）；
 * - LLM：OpenAI 兼容 /chat/completions 直调（local-config.json 的 llm 配置）。
 *
 * 独立成 _shared 目录：三个 mini-service（im-weixin-mcp / im-qqbot-mcp /
 * im-wecom）都从这里 import（bun 直接跑 TS，无需编译）。
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHARED_DIR = dirname(fileURLToPath(import.meta.url));
const GW_DIR = join(SHARED_DIR, '..', 'im-gateway');

/** LLM 配置（local-config.json llm 段） */
export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** 识图模型配置（local-config.json vision 段，与运行包同步：「识图模型」设置同步而来） */
export interface VisionLlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** 引擎快照（各服务 GET / 时透传给前端展示） */
export interface EngineSnapshot {
  personaReady: boolean;          // 有没有人设（local-config.json 是否可读）
  personaName: string;            // 人设联系人名（如「谢予安」）
  llmReady: boolean;              // LLM 配置是否齐
  llmModel: string;
  visionModel: string;            // 识图模型名（没配置时空串——收图时改用主聊天模型试）
}

// ---------------- 人设/LLM 配置（60s 缓存，与 im-gateway loadConfig 同节奏） ----

let cfgCache: { at: number; system: string; name: string; stickerMap: Record<string, string>; llm: LlmConfig | null; vision: VisionLlmConfig | null } | null = null;
const CFG_TTL_MS = 60_000;

interface LocalConfigShape {
  wechat?: { persona?: { system?: string; contactName?: string; stickerMap?: Record<string, string> } };
  llm?: { baseUrl?: string; apiKey?: string; model?: string };
  vision?: { baseUrl?: string; apiKey?: string; model?: string };
}

function loadCfg(force = false): typeof cfgCache {
  if (!force && cfgCache && Date.now() - cfgCache.at < CFG_TTL_MS) return cfgCache;
  let system = '';
  let name = '';
  let stickerMap: Record<string, string> = {};
  let llm: LlmConfig | null = null;
  let vision: VisionLlmConfig | null = null;
  try {
    const raw = JSON.parse(readFileSync(join(GW_DIR, 'local-config.json'), 'utf8')) as LocalConfigShape;
    system = String(raw.wechat?.persona?.system ?? '');
    name = String(raw.wechat?.persona?.contactName ?? '');
    stickerMap = raw.wechat?.persona?.stickerMap ?? {};
    const l = raw.llm;
    if (l?.baseUrl && l?.apiKey && l?.model) llm = { baseUrl: l.baseUrl, apiKey: l.apiKey, model: l.model };
    const v = raw.vision;
    if (v?.baseUrl && v?.apiKey && v?.model) vision = { baseUrl: v.baseUrl, apiKey: v.apiKey, model: v.model };
  } catch {
    /* local-config.json 不存在/损坏 → 引擎空跑（各服务收消息只回兜底文案） */
  }
  cfgCache = { at: Date.now(), system, name, stickerMap, llm, vision };
  return cfgCache;
}

/** 引擎快照（状态接口用） */
export function engineSnapshot(): EngineSnapshot {
  const c = loadCfg();
  return {
    personaReady: Boolean(c?.system),
    personaName: c?.name || '未命名',
    llmReady: Boolean(c?.llm),
    llmModel: c?.llm?.model || '',
    visionModel: c?.vision?.model || '',
  };
}

// ---------------- 历史存储（channel → peer → msgs） ----------------

export type Channel = 'weixin' | 'qq' | 'wecom';

interface HistMsg { role: 'user' | 'assistant'; content: string; ts: number }
type HistFile = Record<string, Record<string, HistMsg[]>>;

const HIST_FILE = join(GW_DIR, 'local-channel-history.json');
const HIST_MAX_PER_PEER = 40;

function loadHist(): HistFile {
  try {
    return JSON.parse(readFileSync(HIST_FILE, 'utf8')) as HistFile;
  } catch {
    return {};
  }
}

function saveHist(h: HistFile): void {
  try {
    writeFileSync(HIST_FILE, JSON.stringify(h));
  } catch {
    /* 磁盘异常不中断收发 */
  }
}

/** 追加一条历史（超出上限裁掉最旧的） */
export function appendHistory(channel: Channel, peer: string, role: 'user' | 'assistant', content: string): void {
  if (!peer) return;
  const h = loadHist();
  if (!h[channel]) h[channel] = {};
  if (!h[channel][peer]) h[channel][peer] = [];
  const arr = h[channel][peer];
  arr.push({ role, content, ts: Date.now() });
  if (arr.length > HIST_MAX_PER_PEER) h[channel][peer] = arr.slice(-HIST_MAX_PER_PEER);
  saveHist(h);
}

/** 读某通道某对端历史 */
export function readHistory(channel: Channel, peer: string): HistMsg[] {
  const h = loadHist();
  return (h[channel]?.[peer] ?? []).slice();
}

/** 历史条目类型（网站单向同步拉取用，随 readChannelHistory 一起导出） */
export type { HistMsg };

/**
 * 读某通道全部分桶历史（v2.5.1 网站单向同步用）：
 * 返回 { [peer]: HistMsg[] }——网站拉回去重合并进对应聊天界面
 * （微信/企微 → 网站微信界面，QQ → 网站 QQ 界面）。
 * 不要求通道在跑：历史文件独立于轮询进程，停了也能拉（断开不丢已聊记录）。
 */
export function readChannelHistory(channel: Channel): Record<string, HistMsg[]> {
  const h = loadHist();
  const out: Record<string, HistMsg[]> = {};
  for (const [peer, msgs] of Object.entries(h[channel] ?? {})) {
    if (Array.isArray(msgs)) out[peer] = msgs.slice();
  }
  return out;
}

/** 清某通道历史（断开/换绑时） */
export function clearHistory(channel: Channel, peer?: string): void {
  const h = loadHist();
  if (!h[channel]) return;
  if (peer) delete h[channel][peer];
  else delete h[channel];
  saveHist(h);
}

// ---------------- LLM 直调 ----------------

/** OpenAI 兼容 chat/completions（非流式）。失败抛错，调用方决定兜底。 */
export async function llmChat(messages: Array<{ role: string; content: string }>): Promise<string> {
  const c = loadCfg();
  if (!c?.llm) throw new Error('LLM 未配置（im-gateway/local-config.json 缺 llm 段）');
  const url = c.llm.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.llm.apiKey },
    body: JSON.stringify({ model: c.llm.model, messages, temperature: 0.85, max_tokens: 700 }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`LLM ${res.status}: ` + (await res.text()).slice(0, 200));
  const j = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = j.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('LLM 空回复');
  return text.trim();
}

// ---------------- 识图（图片 → 文字描述） ----------------

/** OpenAI 兼容多模态调用：content 数组（文本 + image_url）。cfg 带哪套配置就用哪套模型。 */
async function visionChat(
  cfg: { baseUrl: string; apiKey: string; model: string },
  imgUrl: string,
  prompt: string,
): Promise<string> {
  const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.apiKey },
    body: JSON.stringify({
      model: cfg.model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: imgUrl } },
          ],
        },
      ],
      max_tokens: 400,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`VLM ${res.status}: ` + (await res.text()).slice(0, 160));
  const j = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = j.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('VLM 空回复');
  return text.trim();
}

const VISION_PROMPT = '用一到两句中文描述这张图片：有什么人/物/动作/场景/情绪，图里若有文字也读出来。给聊天对方看懂用，不要客套。';

/**
 * 识图（v2.5.3 机主令「API 模型用 API 设置里的模型，还有识图模型，API 模型不支持识图就用识图模型」）：
 * - 配置了识图模型（设置 → 识图模型，随运行包同步）→ 直接用它识图（专用，稳）；
 * - 没配置识图模型 → 用主聊天模型（API 设置里的）试识图——模型本身支持图片就能看；
 * - 两条路都失败（主模型不支持图片/接口报错）→ 返回 null，调用方退回「看不到」占位，不影响收发。
 * img.url：公网可直连的图片 URL（QQ 附件）；img.b64：dataURL 或裸 base64（微信/企微解密后的图）。
 */
export async function describeImage(img: { url?: string; b64?: string }): Promise<string | null> {
  const c = loadCfg();
  let src = '';
  if (img.url && /^https?:\/\//i.test(img.url)) src = img.url;
  else if (img.b64) src = img.b64.startsWith('data:') ? img.b64 : 'data:image/jpeg;base64,' + img.b64;
  if (!src) return null;
  try {
    if (c?.vision) return (await visionChat(c.vision, src, VISION_PROMPT)).slice(0, 300);
  } catch {
    /* 识图模型失败 → 继续用主聊天模型试（可能是网络抖动，也可能是配置问题——两条路都试完再放弃） */
  }
  try {
    if (c?.llm) return (await visionChat(c.llm, src, VISION_PROMPT)).slice(0, 300);
  } catch {
    /* 主模型不支持图片（多数纯文本模型收到 image_url 会 4xx）→ 退占位 */
  }
  return null;
}

// ---------------- 表情包标记 → 经典表情名 ----------------

/**
 * [表情包:ID] → [意思]（stickerMap 有映射时）；映射不到剥掉（发出去也只是一段
 * 无害文本）。同时剥掉 [M编号] 门牌号 / [引用:Mx]（新通道 v1 不做引用转换，
 * 与 im-gateway 发送前剥除口径一致）。
 */
function renderStickerTags(text: string): string {
  const c = loadCfg();
  return text
    .replace(/\[引用:M\d+\]/g, '')
    .replace(/\[M\d+\]/g, '')
    .replace(/\[表情包:([^\]\s]+)\]/g, (_m, id: string) => {
      const meaning = c?.stickerMap?.[id];
      return meaning ? `[${meaning}]` : '';
    });
}

// ---------------- 对外主流程 ----------------

export interface ReplyOutcome {
  ok: boolean;
  replies: string[];        // 拆条后的连发内容（已做表情映射/标记剥除）
  error?: string;           // 失败原因（ok=false 时）
}

/**
 * 收到用户消息 → 生成回复连发条目。
 * 行为对齐 im-gateway：system（人设）+ 历史 + 用户消息 → LLM → 按行拆条
 * （上限 8 条），并写入历史。LLM 失败时 replies 为空（调用方决定是否兜底）。
 */
export async function genReplies(channel: Channel, peer: string, userText: string): Promise<ReplyOutcome> {
  const clean = String(userText || '').trim();
  if (!clean) return { ok: false, replies: [], error: 'empty' };
  appendHistory(channel, peer, 'user', clean);
  const c = loadCfg();
  if (!c?.system || !c.llm) {
    return { ok: false, replies: [], error: 'no-persona' };
  }
  try {
    const history = readHistory(channel, peer).slice(-24).map((m) => ({ role: m.role, content: m.content }));
    // 最后一条 history 即刚 append 的用户消息，无需重复拼
    const out = await llmChat([
      { role: 'system', content: c.system },
      ...history,
    ]);
    const replies = out
      .split('\n')
      .map((line) => renderStickerTags(line.trim()))
      .filter((line) => line.length > 0)
      .slice(0, 8);
    const final = replies.length > 0 ? replies : [renderStickerTags(out)].filter(Boolean);
    for (const r of final) appendHistory(channel, peer, 'assistant', r);
    return { ok: true, replies: final };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, replies: [], error: msg };
  }
}

/** 服务端主动发消息（AI 工具调用 / UI 测试发送）也进历史 */
export function noteOutgoing(channel: Channel, peer: string, text: string): void {
  appendHistory(channel, peer, 'assistant', text);
}
