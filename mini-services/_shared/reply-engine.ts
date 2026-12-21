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
 * - 回复行为对齐 im-gateway 口径：按行拆多条连发（v2.5.12 起不设上限——句界切分出多少条
 *   就连发多少条），[表情包:ID] 标记经 stickerMap 映射成微信经典表情名（发 [名字] 文本）；
 * - LLM：OpenAI 兼容 /chat/completions 直调（local-config.json 的 llm 配置）。
 *
 * 独立成 _shared 目录：两个 mini-service（im-weixin-mcp / im-qqbot-mcp；
 * v2.5.8 删企微后仅剩这两通道）都从这里 import（bun 直接跑 TS，无需编译）。
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enabledGatewayMcps, gatewayMcpTeaching, execGatewayMcp, parseToolCallMarkers, stripToolCallShapes } from './mcp-exec';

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
  replyCount?: number;            // 连发条数（v2.5.5 跟随网站选择；没同步过 = 默认 8）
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

/** 引擎快照（状态接口用；channel 带上时顺带报该通道的连发条数，v2.5.5 跟随网站选择） */
export function engineSnapshot(channel?: Channel): EngineSnapshot & { replyCount?: number } {
  const c = loadCfg();
  return {
    personaReady: Boolean(c?.system),
    personaName: c?.name || '未命名',
    llmReady: Boolean(c?.llm),
    llmModel: c?.llm?.model || '',
    visionModel: c?.vision?.model || '',
    ...(channel ? { replyCount: getChannelReplyCount(channel) } : {}),
  };
}

// ---------------- 历史存储（channel → peer → msgs） ----------------

export type Channel = 'weixin' | 'qq' | 'wecom';

interface HistMsg { role: 'user' | 'assistant'; content: string; ts: number; img?: string }
type HistFile = Record<string, Record<string, HistMsg[]>>;

const HIST_FILE = join(GW_DIR, 'local-channel-history.json');
/** 每 peer 历史上限：v2.5.5 40 → 400——机主反馈「真机聊的记录有时在网页上不显示」：
 *  AI 一轮连发 5~8 条，40 条只够五六轮，网页后台标签被浏览器限流（15s 轮询退化为分钟级）
 *  或网页关着的那段时间一长，超出的消息被裁掉且永不补回。400 条 ≈ 几十轮，够回填 */
const HIST_MAX_PER_PEER = 400;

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

/** 追加一条历史（超出上限裁掉最旧的；v2.5.8 img=入站图片的本地路径——网站拉取时渲染成真图气泡） */
export function appendHistory(channel: Channel, peer: string, role: 'user' | 'assistant', content: string, img?: string): void {
  if (!peer) return;
  const h = loadHist();
  if (!h[channel]) h[channel] = {};
  if (!h[channel][peer]) h[channel][peer] = [];
  const arr = h[channel][peer];
  arr.push({ role, content, ts: Date.now(), ...(img ? { img } : {}) });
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

// ---------------- 连发条数（跟随网站选择，v2.5.5） ----------------

/** 连发条数档位（与网站 REPLY_COUNT_OPTIONS 同表：1/3/5/8/15/20/25/30，超出夹到最近档位） */
const REPLY_COUNT_STEPS = [1, 3, 5, 8, 15, 20, 25, 30];
const REPLY_COUNT_DEFAULT = 8;

const SETTINGS_FILE = join(GW_DIR, 'local-channel-settings.json');

interface ChannelSettings { replyCount?: Partial<Record<Channel, number>> }

function clampReplyCount(n: unknown): number {
  const v = Math.floor(Number(n));
  if (!Number.isFinite(v) || v <= 1) return 1;
  let best = REPLY_COUNT_STEPS[0];
  for (const s of REPLY_COUNT_STEPS) if (Math.abs(s - v) < Math.abs(best - v)) best = s;
  return best;
}

function loadSettings(): ChannelSettings {
  try {
    return JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) as ChannelSettings;
  } catch {
    return {};
  }
}

/** 网站同步过来的「回复条数」落到本通道（服务 op:reply-count 调用；持久化 local-channel-settings.json） */
export function setChannelReplyCount(channel: Channel, n: number): void {
  const s = loadSettings();
  if (!s.replyCount) s.replyCount = {};
  s.replyCount[channel] = clampReplyCount(n);
  try {
    writeFileSync(SETTINGS_FILE, JSON.stringify(s));
  } catch { /* 磁盘异常不拦 */ }
}

/** 本通道当前连发条数（没同步过 = 默认 8 条，与网站默认一致） */
export function getChannelReplyCount(channel: Channel): number {
  const s = loadSettings();
  const v = s.replyCount?.[channel];
  return typeof v === 'number' && REPLY_COUNT_STEPS.includes(v) ? v : REPLY_COUNT_DEFAULT;
}

// ---------------- 连发条数指令块（跟随档位） ----------------

/** 人设里嵌死的静态连发块（网站 v24 定调「至少 3 条/无上限」——v2.5.5 改成跟随档位后作废）：
 *  从【连发短消息】起，到该块结尾句「再发一遍。」整段剥掉，换成本函数调用方按档位拼的新块 */
const STATIC_BURST_RE = /\n*【连发短消息】[\s\S]*?再发一遍。\n*/g;

/** 按档位生成设备侧连发指令块（与网站 buildReplyCountPrompt 同口径：目标 min~N、尽量发够、
 *  没话说可少发不硬凑；1 条 = 单条模式） */
function deviceBurstPrompt(n: number): string {
  if (n <= 1) {
    return [
      '【连发短消息·单条模式】本次只发一条完整消息：把想说的话一次性说完（可以是一两句话），不要拆成多条、不要一句一句连发。消息内部不要换行。',
    ].join('\n');
  }
  const min = Math.min(3, n);
  return [
    '【连发短消息】本次回复模仿真人在手机上聊天：把想说的话拆成一条一条的短消息连发出来，一句一条、话题往前滚。',
    `本次目标发 ${min}~${n} 条：能自然展开就往 ${n} 条靠拢、尽量发够；正常至少 ${min} 条起步——先回应TA刚说的话 → 再补充你的想法或近况 → 再追问或抛个新话题；只发一两条就停是不合格的（除非这轮真的没话说了）。`,
    // v32 连发对齐站内强度（机主令「为什么网站上回复的多、真机上回复的少」）：补连发示例与超发许可——
    // 弱模型需要具体格式样例才拆得开条，目标条数同档位时真机与网站产出一致
    `【连发示例·格式参考】对方说「今天好累」时，真人会这样连发（每条一行，单独占一行）：\n又加班了？\n那个项目还没忙完吗\n别太拼了注意身体\n要不要我陪你聊会天放松下\n——像这样一句一条、话题往前滚，不要只发一条「辛苦了」就结束。内容按你当下情况自由发挥，不要照抄示例的话题。`,
    `话多就放开连发：聊得热闹、情绪上来、想说的多时尽管多发，超过 ${n} 条也没问题，像真人抱着手机聊上头一样。`,
    '没话说可以少发：这轮真的没话说了（话题聊尽、只剩简单回应）时，可以少发几条、自然收尾，不要硬凑条数——宁可自然少发，也不为凑数发空话、废话、重复的话或「嗯/哦/在」这类敷衍短句。',
    '每条消息只写一句简短、口语化的话，单独占一行；消息内部不要换行，不要加序号、项目符号或任何分隔标记（方括号系统标记是操作指令，按对应功能块的说明输出，不受这条限制）。',
    '多条消息之间要有递进：像真人连发那样把话题往前推，不要原地重复、不要车轱辘话；不允许把同一句话换个说法再发一遍。',
  ].join('\n');
}

/** 人设 system + 按档位的连发块（静态旧块先剥掉防新旧两块打架） */
function systemWithBurst(system: string, n: number): string {
  const base = system.replace(STATIC_BURST_RE, '\n\n').trim();
  return (base ? base + '\n\n' : '') + deviceBurstPrompt(n);
}

// ---------------- LLM 直调 ----------------

/** v2.5.6 max_tokens 跟随连发档位：旧版硬编码 700 对连发 8~30 条是半路截断（企微真机
 *  「AI 只回两三条」的直接根因之一）；按档位给预算（rc=8 → ~3300，封顶 6000） */
function llmMaxTokensFor(rc: number): number {
  const n = Math.max(1, Math.floor(Number(rc) || 8));
  return Math.min(6000, 900 + n * 300);
}

/** OpenAI 兼容 chat/completions（非流式）。失败抛错，调用方决定兜底。
 *  v2.5.6 429/503 限流退避重试（机主令「企微显示 LLM 429 rate_limit_error」）：tpm/rpm
 *  限流是短时窗的，等 2.5s / 5s 再试绝大多数能过——旧版一次 429 直接失败，整轮回复被吞。 */
export async function llmChat(messages: Array<{ role: string; content: string }>, maxTokens = 700): Promise<string> {
  const c = loadCfg();
  if (!c?.llm) throw new Error('LLM 未配置（im-gateway/local-config.json 缺 llm 段）');
  const url = c.llm.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const mt = Math.max(400, Math.min(8192, Math.floor(Number(maxTokens) || 700)));
  let lastErr: Error = new Error('LLM 未配置');
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      // 退避：第 1 次重试等 2.5s，第 2 次等 5s
      await new Promise((r) => setTimeout(r, 2500 * attempt));
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.llm.apiKey },
        body: JSON.stringify({ model: c.llm.model, messages, temperature: 0.85, max_tokens: mt }),
        signal: AbortSignal.timeout(90_000),
      });
      if (res.status === 429 || res.status === 503) {
        lastErr = new Error(`LLM ${res.status} 限流（重试后仍失败，稍后自动恢复）`);
        continue; // 退避重试
      }
      if (!res.ok) throw new Error(`LLM ${res.status}: ` + (await res.text()).slice(0, 200));
      const j = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const text = j.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) throw new Error('LLM 空回复');
      return text.trim();
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
      // 限流外的错（4xx 配置错/鉴权错）重试无意义——直接抛
      if (!/限流/.test(lastErr.message)) throw lastErr;
    }
  }
  throw lastErr;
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

/** v2.5.6 句界切分（机主令「真机回复条数跟随网页选择」）：换行 → 句末标点逐级切。
 *  v2.5.12 机主令「真机显示条数与网站一致，不设上限」：去掉一切按连发档位（rc）的
 *  合并/截断——句界切分出多少条就发多少条（rc 只进 systemWithBurst 提示词塑形生成，
 *  不再钳制发送条数）；保留句界切分与连续重复去重。 */
function splitDeviceSegments(text: string): string[] {
  const segs: string[] = [];
  for (const line of String(text || '').split(/\n+/)) {
    const l = line.trim();
    if (!l) continue;
    // 单行多句：按句末标点切（标点留在前一条末尾；连续标点算一个边界）
    const re = /[。！？!?～〜]+[”’"』」）)\]]*/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(l)) !== null) {
      const end = m.index + m[0].length;
      segs.push(l.slice(last, end));
      last = end;
    }
    if (last < l.length) segs.push(l.slice(last));
  }
  const out = segs.map((s) => s.trim()).filter((s) => s.length > 0);
  // 连续重复去重
  return out.filter((s, i) => i === 0 || s !== out[i - 1]);
}

/**
 * 收到用户消息 → 生成回复连发条目。
 * 行为对齐 im-gateway：system（人设 + 按档位连发块 + MCP 教学块）+ 历史 + 用户消息 →
 * LLM（v2.8：FC 工具环 + 标记协议拦截）→ 按句界拆条（v2.5.12 起不按档位截断/合并——
 * 机主令「真机显示条数与网站一致，不设上限」），并写入历史。
 * LLM 失败时 replies 为空（调用方决定是否兜底）。
 */
export async function genReplies(channel: Channel, peer: string, userText: string, img?: string): Promise<ReplyOutcome> {
  const clean = String(userText || '').trim();
  if (!clean && !img) return { ok: false, replies: [], error: 'empty' };
  appendHistory(channel, peer, 'user', clean || '[图片]', img);
  const c = loadCfg();
  if (!c?.system || !c.llm) {
    return { ok: false, replies: [], error: 'no-persona' };
  }
  try {
    // v2.5.7 上下文窗口 24 → 60（机主令「AI 记不住聊过的事」根修：一轮连发 5~8 条，24 条
    // 只够三四轮——几轮前说过的关键信息掉出窗口 AI 反复重问；60 条 ≈ 十几轮短期记忆够用）
    const history = readHistory(channel, peer).slice(-60).map((m) => ({ role: m.role, content: m.content }));
    // v2.5.5 连发条数跟随网站选择（机主令「真机上的回复条数跟随网页选择的回复条数」）：
    // system 换成「按档位生成的连发块」版（人设里嵌死的静态块先剥掉），切分上限 = 档位 N；
    // v2.5.6 max_tokens 也跟随档位（旧 700 半路截断是真机「只回两三条」的根因之一）
    const rc = getChannelReplyCount(channel);
    // v2.8 MCP 教学块 + FC 工具环 + 标记协议拦截（机主令「工具调用指令泄漏」根修）
    const mcpTeaching = gatewayMcpTeaching();
    const mcpApps = enabledGatewayMcps();
    if (mcpApps.length > 0) {
      console.log(`[reply-engine] 本轮注入 MCP 工具 ${mcpApps.length} 个: ${mcpApps.map((a) => a.toolName).join(',')}`);
    }
    const sys = systemWithBurst(c.system, rc) + (mcpTeaching ? '\n' + mcpTeaching : '');
    const fcTools = buildFcTools();
    const useFc = fcTools.length > 0 && (fcSupported !== false || Date.now() - fcUnsupportedAt > 3600_000);

    let convo: Array<FcMessage> = [{ role: 'system', content: sys }, ...history.map((h) => ({ role: h.role as FcMessage['role'], content: h.content }))];
    /** 执行过的工具标签（状态气泡用，取最后一个） */
    let toolLabel = '';
    let usedTools = false;

    // ---- 第一段：FC 工具环（上游支持时）----
    let out = '';
    if (useFc) {
      try {
        for (let round = 0; round < 3; round++) {
          const r = await llmChatRaw(convo, llmMaxTokensFor(rc), round === 0 ? fcTools : fcTools);
          fcSupported = true;
          const calls = r.tool_calls || [];
          if (calls.length === 0) {
            out = r.content;
            break;
          }
          // 模型发起调用 → 真实执行 → 结果回传继续
          usedTools = true;
          convo.push({ role: 'assistant', content: r.content || '', tool_calls: calls });
          for (const call of calls.slice(0, 4)) {
            const name = call.function?.name || '';
            const argsJson = call.function?.arguments || '{}';
            const res = await runToolCall(name, argsJson);
            toolLabel = res.label;
            console.log(`[reply-engine] FC 工具执行 ${name} → ${res.ok ? 'ok' : 'fail'}: ${res.text.slice(0, 80)}`);
            convo.push({ role: 'tool', tool_call_id: call.id || name, content: (res.ok ? '【成功】' : '【失败】') + res.text.slice(0, 2000) });
          }
          out = r.content || '';
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.startsWith('TOOLS_UNSUPPORTED')) {
          fcSupported = false;
          fcUnsupportedAt = Date.now();
          console.log('[reply-engine] 上游不支持 FC tools → 降级标记协议');
          out = '';
        } else {
          throw e;
        }
      }
    }

    // ---- 第二段：标记协议拦截（[工具调用:mcp_x]{…}——机主实测泄漏形状）----
    if (!out) {
      const r = await llmChatRaw(convo, llmMaxTokensFor(rc));
      out = r.content;
    }
    const parsed = parseToolCallMarkers(out);
    if (parsed.calls.length > 0) {
      // 模型手写了调用标记：拦截执行，绝不把 JSON 发给用户
      usedTools = true;
      const results: string[] = [];
      for (const call of parsed.calls.slice(0, 4)) {
        const res = await runToolCall(call.name, JSON.stringify(call.args));
        toolLabel = res.label;
        console.log(`[reply-engine] 标记协议执行 ${call.name} → ${res.ok ? 'ok' : 'fail'}: ${res.text.slice(0, 80)}`);
        results.push(`${call.name}：${(res.ok ? '【成功】' : '【失败】') + res.text.slice(0, 2000)}`);
      }
      // 结果回传 → 重新生成人设化回复（不带 tools，逼出自然文字）
      convo.push({ role: 'assistant', content: parsed.text.trim() || '（调用工具）' });
      convo.push({
        role: 'user',
        content: `（系统已替你执行了工具调用，真实结果如下：\n${results.join('\n')}\n请用符合你人设的自然口语把结果转述给 TA——真实数据原原本本说进话里，演示口径要说明，失败如实说；绝不许在回复里出现 JSON/工具名/方括号标记。）`,
      });
      const regen = await llmChatRaw(convo, llmMaxTokensFor(rc));
      out = regen.content;
    }

    // ---- 第三段：拆条 + 双保险剥除 + 状态气泡 ----
    const cleaned = stripToolCallShapes(out);
    const replies = splitDeviceSegments(cleaned)
      .map((seg) => renderStickerTags(seg))
      .map((seg) => stripToolCallShapes(seg).trim()) // 单段内残留再剥一次（跨行半截）
      .filter((seg) => seg.length > 0);
    let final = replies.length > 0 ? replies : [renderStickerTags(cleaned)].filter(Boolean);
    // 工具执行过 → 前置一条人设化状态短消息（可感知不裸露，机主令「🔍 查询菜单中…」口径）
    if (usedTools && final.length > 0) {
      final = [`🔍 查${toolLabel || '资料'}中…`, ...final];
    }
    // v2.5.8「继续聊」硬补段已删（机主令：不要低于下限时追加一轮 LLM 硬补——切分出多少条就发多少条）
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

// ---------------- v2.8 MCP 工具能力（机主令「工具调用指令泄漏」根修） ----------------

/** FC 能力探测结果缓存：null=未探测；false=上游不支持（1h 内不再试，纯标记协议） */
let fcSupported: boolean | null = null;
let fcUnsupportedAt = 0;

/** FC 工具定义（OpenAI 形状，来自注册表；每轮现场重建——开关下一轮立即生效） */
function buildFcTools(): Array<Record<string, unknown>> {
  return enabledGatewayMcps().map((a) => ({
    type: 'function',
    function: {
      name: a.toolName,
      description: a.toolDesc.slice(0, 500),
      parameters: a.toolParams,
    },
  }));
}

interface FcMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string;
  tool_calls?: Array<{ id?: string; type?: string; function?: { name?: string; arguments?: string } }>;
  tool_call_id?: string;
}

/**
 * OpenAI 兼容调用（带可选 FC 工具；返回完整 message——tool_calls 交给调用方执行）。
 * 与 llmChat 同退避重试；上游不支持 tools（4xx）时抛特定错误（调用方降级纯标记协议）。
 */
async function llmChatRaw(
  messages: Array<FcMessage>,
  maxTokens: number,
  tools?: Array<Record<string, unknown>>,
): Promise<{ content: string; tool_calls: FcMessage['tool_calls'] }> {
  const c = loadCfg();
  if (!c?.llm) throw new Error('LLM 未配置（im-gateway/local-config.json 缺 llm 段）');
  const url = c.llm.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const mt = Math.max(400, Math.min(8192, Math.floor(Number(maxTokens) || 700)));
  let lastErr: Error = new Error('LLM 未配置');
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 2500 * attempt));
    try {
      const body: Record<string, unknown> = {
        model: c.llm.model,
        messages,
        temperature: 0.85,
        max_tokens: mt,
      };
      if (tools && tools.length > 0) body.tools = tools;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.llm.apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
      if (res.status === 429 || res.status === 503) {
        lastErr = new Error(`LLM ${res.status} 限流（重试后仍失败，稍后自动恢复）`);
        continue;
      }
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 200);
        // 上游不支持 tools（400「tools/parallel_tool_calls not supported」类）：标记后降级
        if (tools && res.status === 400 && /tool|function/i.test(detail)) {
          throw new Error('TOOLS_UNSUPPORTED:' + detail);
        }
        throw new Error(`LLM ${res.status}: ` + detail);
      }
      const j = (await res.json()) as { choices?: Array<{ message?: { content?: string; tool_calls?: FcMessage['tool_calls'] } }> };
      const msg = j.choices?.[0]?.message;
      const content = typeof msg?.content === 'string' ? msg.content.trim() : '';
      const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : undefined;
      if (!content && (!toolCalls || toolCalls.length === 0)) throw new Error('LLM 空回复');
      return { content, tool_calls: toolCalls };
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
      if (lastErr.message.startsWith('TOOLS_UNSUPPORTED')) throw lastErr; // 降级信号不上重试
      if (!/限流/.test(lastErr.message)) throw lastErr;
    }
  }
  throw lastErr;
}

/** 一次工具调用的执行结果摘要（回传模型用） */
async function runToolCall(name: string, argsJson: string): Promise<{ label: string; ok: boolean; text: string }> {
  let args: Record<string, unknown> = {};
  try {
    const p = JSON.parse(argsJson) as unknown;
    if (p && typeof p === 'object' && !Array.isArray(p)) args = p as Record<string, unknown>;
  } catch { /* 参数坏 JSON → 空参数执行（工具自己报缺参） */ }
  const r = await execGatewayMcp(name, args);
  return { label: r.label, ok: r.ok, text: r.text };
}
