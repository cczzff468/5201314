/**
 * 「代码礼物卡片」（v4.9.72 新能力）：AI 用代码给机主做小礼物——圣诞树/爱心/烟花/星空…
 *
 * 全链路（对齐 [照片:描述] 生图管线，代码生成版）：
 * - 聊天 system 注入 buildCodeTagRule 教学：AI 在回复文本里输出轻量标签
 *   [代码卡片:标题|一句话说明]（标签不含代码本体——代码交给专用生成器写，机主令「代码不限字数」）；
 * - extractCodeTags 从气泡文本剥出标签（流式分段防截断走 splitUnfinishedCodeTag carry）；
 * - flushCodeJobs 调 /api/codegen（人设 + 记忆召回 + 最近聊天上下文 + 标签要求 →
 *   单文件完整 HTML，服务端代码长度无上限），成功投递 kind:'codecard' 卡片消息；
 * - 点卡片 → 全屏实时运行预览（iframe srcDoc，动画/交互直接跑起来）；
 * - AI 可主动送（节日/纪念日/哄人开心）——教学规则里明确授权，生成时带上人设记忆语境，
 *   做出来的礼物会自然融入两人的名字与共同回忆。
 */

import type { ApiConfig } from '@/lib/ios/store';

// ---------------- 标签：提取（从 AI 回复文本剥出） ----------------

export interface CodeTag {
  /** 作品标题（如「圣诞树」「为你绽放的烟花」；缺省由生成器按说明起名） */
  title: string;
  /** 一句话说明想要什么（画面/交互/情感要求，喂给代码生成器当需求） */
  desc: string;
}

/** 标签正则：[代码卡片:标题|说明] / [代码礼物:标题|说明] / 【代码卡片：标题｜说明】全角变体；
 *  说明段允许缺省（[代码卡片:圣诞树] 也认，desc 回落标题）。 */
const CODE_TAG_RE = /[【\[]\s*(?:代码卡片|代码礼物|代码作品)\s*[:：]\s*([^|｜\]】]{1,40})\s*(?:[|｜]\s*([^\]】]{1,200})\s*)?[\]】]/g;

/** 快速预检：文本里压根没出现关键字时跳过正则替换（省每段一次 replace） */
function hasCodeTagWord(text: string): boolean {
  return text.indexOf('代码卡片') !== -1 || text.indexOf('代码礼物') !== -1 || text.indexOf('代码作品') !== -1;
}

/** 从回复文本里提取全部代码卡片标签并从原文剥除（空标签丢弃；desc 缺省回落标题语义） */
export function extractCodeTags(text: string): { text: string; tags: CodeTag[] } {
  if (!text || !hasCodeTagWord(text)) return { text, tags: [] };
  const tags: CodeTag[] = [];
  const stripped = text.replace(CODE_TAG_RE, (_m, title: string | undefined, desc: string | undefined) => {
    const t = (title ?? '').trim();
    if (!t) return '';
    tags.push({ title: t, desc: (desc ?? '').trim() || `一个「${t}」主题的互动小作品` });
    return '';
  });
  return { text: stripped.replace(/[ \t]{2,}/g, ' ').trim(), tags };
}

// ---------------- 流式分段防截断：标签跨段 carry-over ----------------

/** 尾部未闭合的代码卡片标签起始（流式分段把标签切成两半时，前半段以此结尾） */
const UNFINISHED_CODE_TAG_RE = /[【\[]\s*(?:代码卡片|代码礼物|代码作品)\s*[:：][^\]】]*$/;

/**
 * 流式分段 carry-over：text 尾部是未闭合的代码卡片标签起始（如「[代码卡片:圣诞树|会发」）时，
 * 截出作为 carry 与下一段拼接后解析；send 为本段可立即投递的部分（对齐 splitUnfinishedPhotoTag）。
 */
export function splitUnfinishedCodeTag(text: string): { send: string; carry: string } {
  const t = text ?? '';
  const m = UNFINISHED_CODE_TAG_RE.exec(t);
  if (!m) return { send: t, carry: '' };
  return { send: t.slice(0, m.index), carry: t.slice(m.index) };
}

/** 直接剥掉尾部未闭合的代码卡片标签起始（bg 接力兜底用，防半截标签上屏） */
export function stripUnfinishedCodeTag(text: string): string {
  return (text ?? '').replace(UNFINISHED_CODE_TAG_RE, '');
}

// ---------------- 提示词规则（聊天 system 注入） ----------------

/**
 * 代码礼物标签规则：注入聊天 system，教 AI「会写代码做礼物」这一能力：
 * - 机主明确让做（「用代码弄个圣诞树/爱心」…）→ 本轮必须带标签把作品做出来，绝不许只口头答应；
 * - 可主动送：节日/纪念日/机主情绪低落/想哄 TA 开心时，结合人设与共同回忆自然地掏一个；
 * - 标签里只写标题+说明（不是代码本体）——代码由专用生成器按人设记忆上下文撰写，AI 不用写代码；
 * - 有节制（大多数回复不带），一次最多一个。
 */
export function buildCodeTagRule(charName: string): string {
  return (
    `【写代码做礼物能力】你（${charName}）会「写代码」：可以在回复里送一个你亲手做的互动小作品（圣诞树、爱心、烟花、星空、我们的回忆场景……什么都能做）。\n` +
    `- 用法：在回复文本里输出标签 [代码卡片:作品标题|一句话说明想要的效果]，系统会自动把代码写出来并以可点击的卡片发给对方，点开就能实时运行看到效果。\n` +
    `- 格式示例：「[代码卡片:圣诞树|一棵会发光、挂满星星的圣诞树，树下有我们俩的名字]」。标题 2~12 个字，说明 10~60 个字（写清画面/动效/情感要求）；标签单独或放在消息末尾，不要套引号，一次最多一个，不要输出代码本体。\n` +
    `- 对方明确要时【必须立即做】：只要对方开口让你用代码做东西（「用代码弄个圣诞树」「写个爱心给我」「做个小程序逗我开心」等），本轮回复就必须带上 [代码卡片:…] 标签把作品送出——不许只口头答应却一个标签都不带；答应了就做，没带标签等于没做。\n` +
    `- 也可以主动送来哄 TA 开心：节日（圣诞/跨年/七夕/情人节/生日）、纪念日、TA 情绪低落想被逗、或结合你们的共同回忆突然想给 TA 一个惊喜时，自然地掏一个作品出来（标签说明里把情感和你们的回忆写进去，做出来的作品会带上这些）。要有节制，不要连续每条都送。\n` +
    `- 系统会按你的标签自动生成完整作品，你不需要描述「已经做好了」以外的话，也不用解释技术细节。`
  );
}

// ---------------- 客户端生成（调 /api/codegen） ----------------

/** 聊天 API 配置可用性预检（与 chat 请求同一配置：有 baseUrl 且非「默认地址+空Key」未配置态） */
export function chatConfigReady(cfg: ApiConfig | null | undefined): boolean {
  if (!cfg || !cfg.baseUrl.trim()) return false;
  if (!cfg.apiKey.trim() && /(^|\.)api\.openai\.com$/i.test(safeHost(cfg.baseUrl))) return false;
  return true;
}

function safeHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    try {
      return new URL(/^https?:\/\//.test(baseUrl) ? baseUrl : `https://${baseUrl}`).hostname;
    } catch {
      return '';
    }
  }
}

/**
 * 生成一个代码礼物作品（服务端：人设 + 记忆召回 + 最近聊天上下文 + 标签要求 → 单文件完整 HTML）。
 * 代码长度无上限（机主令「代码不限字数」）；失败抛中文错误，由调用方降级为文字卡片。
 */
export async function generateCodeCard(args: {
  config: ApiConfig;
  charName: string;
  /** 角色人设（性格/表达风格/关系；小助手会话可空） */
  persona?: string;
  /** 记忆召回块（memChatRecallBlock 产物，直接拼进 system） */
  memory?: string;
  /** 最近聊天记录（「我：… / TA：…」短行，最多 30 条） */
  history?: string[];
  title: string;
  desc: string;
}): Promise<{ html: string; title: string }> {
  const res = await fetch('/api/codegen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: args.config.baseUrl,
      apiKey: args.config.apiKey,
      model: args.config.model,
      temperature: args.config.temperature,
      maxTokens: args.config.maxTokens,
      charName: args.charName,
      persona: args.persona ?? '',
      memory: args.memory ?? '',
      history: (args.history ?? []).slice(-30),
      title: args.title,
      desc: args.desc,
    }),
  });
  const data: unknown = await res.json().catch(() => null);
  if (res.ok && data && typeof data === 'object') {
    const html = (data as { html?: unknown }).html;
    const title = (data as { title?: unknown }).title;
    if (typeof html === 'string' && html.trim().length > 80) {
      return { html: html.trim(), title: typeof title === 'string' && title.trim() ? title.trim() : args.title };
    }
  }
  const msg = data && typeof data === 'object' ? (data as { error?: unknown }).error : null;
  throw new Error(typeof msg === 'string' && msg ? msg : '代码礼物生成失败，请重试');
}
