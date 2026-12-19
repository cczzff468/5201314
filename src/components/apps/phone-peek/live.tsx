'use client';

/**
 * 「查手机」实时互动层（v4.9.84 第八轮机主令）：
 * - 帮助函数：把「TA 的人设 + 记忆」组装进 /api/phone-peek/live 的四种模式
 *   （call 打电话给 TA 的亲友 / chat 在 TA 的微信·短信里发消息 / book 翻开 TA 的书 /
 *    calllog 展开一通电话的通话内容）；书籍与通话记录按联系人缓存 IndexedDB；
 * - PeekCallScreen：通话全屏界面（克隆机主微信语音通话的深色风格：方形圆角头像 +
 *   时长 + 底部三圆钮），机主可以「代表 TA」打字说话，也可以自报身份——
 *   对面由 AI 按人设回应，有的人会察觉不是 TA 本人（界面给出「起疑/没察觉」提示）；
 * - PeekPeerChatPage：给 TA 的某位亲友发消息的聊天页（微信/短信两套气泡皮肤）；
 * - PeekBookReader：TA 书架上的书的阅读器（纸张底 + 宋体 + 章节翻页 + TA 读到哪了）。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  AlertCircle, ArrowLeftRight, ArrowUp, BookOpen, Camera, ChevronDown, ChevronLeft, CirclePlus, CreditCard, Gift,
  Headphones, Image as ImageIcon, Loader2, MapPin, Mic, Phone, PhoneOff, Play, RefreshCw, SendHorizontal, Smile,
  Sparkles, Square, Star, Upload, Video, Volume2, X,
} from 'lucide-react';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { BackToHome } from '@/components/ios/BackToHome';
import { IOSNavBar } from '@/components/ios/IOSNavBar';
import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import { peekAvatarFor } from '@/lib/phone-peek';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { recallRelevantMemories } from '@/lib/ios/memory-recall-engine';
import { useSettings } from '@/lib/ios/store';
import { avatarFor, type ContactRecord } from '@/lib/contacts';
// v4.9.86 机主令「聊天输入条与机主共用一套 UI + 功能」：直接复用机主的真组件——
// 富文本输入框（内置表情代码内联渲染）/ 按住录音（真麦克风 + 波形 + 划区取消·转文字）/
// 录音浮层 / 微信表情面板（收藏表情 + 内置表情）/ 信息表情面板 / 内联表情渲染
import { ChatRichInput, type ChatRichInputHandle } from '@/components/apps/chat-rich-input';
import { RecordOverlayWx, VoiceHoldBar, useVoiceRecorder, type VoiceRecordResult } from '@/components/apps/voice-input';
// v4.9.100 机主令「语音气泡跟机主的一样」：微信端复用机主语音图标/时长/宽度公式
import { WxVoiceIcon, WxDuration, wxBubbleWidth } from '@/components/apps/voice-bubble';
import { WxStickerPanel } from '@/components/apps/wx-app/stickers';
import { SmsStickerPanel } from '@/components/apps/sms-sticker-panel';
import { InlineEmojiText } from '@/components/apps/inline-emoji';
import { loadStickers, type Sticker } from '@/lib/ios/stickers';
import { KeyboardGlyph, VoiceWaveGlyph } from '@/components/apps/wx-app/widgets';
// v4.9.87 支付密码/行动日志/钱包增量（TA 手机侧的本地持久层）；
// v4.9.88 锁屏密码（TA 按人设+记忆设的 4 位锁屏密码，锁屏键盘校验 + 真实聊天感知）
import { loadPeekLock, loadPeekPay, loadPeekPeerChat, loadPeekWxStyle, pushPeekAction, savePeekLock, savePeekPay, savePeekPeerChat, type PeekLockInfo, type PeekPersistTurn } from './peek-store';
// v4.9.87 第 11 轮机主令「信息/微信加号面板跟机主一样（从手机上传 + 文字图片）」+
// 「气泡跟机主的一样（可换主题）」：加号面板对齐机主 wx-app PlusPanel；气泡走机主
// bubbleVisual（主题 + 尾巴三态）；卡片气泡用 wx-pay 的克隆卡片；选图复用机主 readImageFile 压缩。
import { bubbleVisual, TAIL_CLIP_LEFT, TAIL_CLIP_RIGHT, type BubbleStyleConfig } from '@/lib/ios/bubble-style';
import { readImageFile } from '@/components/apps/wx-app/core';
import {
  PeekFamCard, PeekLocCard, PeekRpCard, PeekTextCard, PeekTrCard,
  PeekWxFamilyGive, PeekWxRedPacketCompose, PeekWxTransferCompose,
} from './wx-pay';
import type { PeekPageCtx } from './pages';

// ---------------- 基础帮助（人设/记忆/配置 + POST） ----------------

export interface PeekLiveBase {
  contact: ContactRecord;
  charName: string;
  ownerName: string;
}

/** 对方（TA 的亲友）信息 */
export interface PeekPeer {
  name: string;
  relation: string;
  /** TA 与对方最近的聊天（格式化好的行，供对方「熟悉TA近况」） */
  lines?: string[];
}

/** 人设缓存 + 记忆按上下文召回（v4.9.89 机主令「信息APP回信息没有根据人设记忆上下文来回复」：
 * 旧版用固定查询词召回一次缓存到底，聊什么都是同一批记忆——现在每次调用按「最近聊天内容 +
 * 对方名字/关系」现查，聊到什么召回什么）；persona 组装贵，仍按联系人缓存 */
const personaCache = new WeakMap<ContactRecord, string>();

function liveBase(b: PeekLiveBase, ctxText?: string): { persona: string; memories: string } {
  let persona = '';
  if (personaCache.has(b.contact)) {
    persona = personaCache.get(b.contact) || '';
  } else {
    try {
      persona = buildPersonaSystemPrompt(b.contact, { channel: '查手机', userName: b.ownerName || null });
    } catch { /* 人设组装异常退化为仅名字 */ }
    personaCache.set(b.contact, persona);
  }
  const query = (ctxText && ctxText.trim()) || `${b.ownerName} 我们 约会 见面 纪念日 生日 最近聊天 心情`;
  let memories = '';
  try {
    memories = recallRelevantMemories(b.contact.id, query, { maxRows: 8, minScore: 0 })
      .map((h) => `- ${h.content}`)
      .join('\n')
      .slice(0, 2400);
  } catch { /* 记忆库异常不阻塞 */ }
  return { persona, memories };
}

/** 与 /api/phone-peek 同口径：把设置里的聊天 API 配置带给服务端（书籍要更大的 maxTokens） */
function liveConfig(minTokens = 1200) {
  const cfg = useSettings.getState().apiConfig;
  return { ...cfg, maxTokens: Math.max(cfg.maxTokens || 0, minTokens) };
}

async function livePost(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch('/api/phone-peek/live', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : '请求失败');
  return data;
}

// ---------------- 四种模式的客户端封装 ----------------

/** 打电话：对方接电话的回应（text=说的话；aware=是否察觉不是TA本人；hangup=对方挂断） */
export async function peekLiveCall(
  b: PeekLiveBase,
  peer: PeekPeer,
  turns: { me: boolean; text: string }[],
): Promise<{ text: string; aware: boolean; hangup: boolean }> {
  const ctx = [`${peer.name} ${peer.relation}`, ...turns.slice(-6).map((t) => t.text)].join(' ');
  const { persona, memories } = liveBase(b, ctx);
  const data = await livePost({
    config: liveConfig(),
    mode: 'call',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    memories,
    peer: { name: peer.name, relation: peer.relation, lines: peer.lines ?? [] },
    turns,
  });
  const r = (data.reply ?? {}) as Record<string, unknown>;
  return {
    text: typeof r.text === 'string' ? r.text : '',
    aware: r.aware === true,
    hangup: r.hangup === true,
  };
}

/** 一条聊天消息（v4.9.85 kind=voice/image；v4.9.86 加 kind=sticker + 真语音可回放；
 *  v4.9.87 加红包/转账/亲属卡/位置/文字图片五种卡片消息（amount = 金额）） */
export interface PeekChatTurn {
  me: boolean;
  text: string;
  kind?: 'text' | 'voice' | 'image' | 'sticker' | 'redpacket' | 'transfer' | 'family' | 'location' | 'textcard';
  /** 语音时长（秒，kind=voice 用） */
  dur?: number;
  /** v4.9.86 语音可回放的 blobURL / 表情包图片地址（kind=voice|sticker 用） */
  src?: string;
  /** v4.9.86 真录音波形（22 根 0~1，气泡按真实振幅画） */
  wave?: number[];
  /** v4.9.87 红包/转账/亲属卡金额（亲属卡=每月上限） */
  amount?: number;
}

/** v4.9.89 机主令「微信语音和表情，还有图片等等显示真实的，不要用文字来显示」：
 * TA 聊天行（历史 pack 数据 + AI 回复）里的媒体消息全部落成真气泡——
 * pack 行带 kind（新提示词）直接用；旧数据/AI 回复里写文字标记
 * （[表情包：开心小狗] / [语音]宝宝我想你 / [图片：奶茶（桌上的奶茶）]）的解析标记落真媒体。 */

/** 含义 → 真表情图（内置表情库命中含义优先，否则按含义哈希稳定挑一张）。
 *  v4.9.91 导出共享：持久化回种丢 src 后气泡就地重找图（查手机表情包退出再进不消失） */
let __taStickers: Sticker[] | null = null;
export function taStickerFor(meaning: string): string {
  try {
    if (!__taStickers) __taStickers = loadStickers('wx');
    const pool = __taStickers;
    if (pool.length === 0) return '';
    const kw = meaning.trim();
    if (kw) {
      const hit = pool.find((s) => s.meaning && (s.meaning.includes(kw) || kw.includes(s.meaning)));
      if (hit) return hit.url;
    }
    let h = 7;
    const key = kw || 'ta';
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    return pool[h % pool.length].url;
  } catch {
    return '';
  }
}

/** 一行 TA 聊天记录（pack 历史行；kind/dur/amount 为可选字段——amount = 红包/转账/亲属卡金额） */
export type PeekRawLine = { me: boolean; text: string; kind?: string; dur?: number; amount?: number };

/** pack 历史/AI 回复里的一行 → 真消息（媒体标记解析 + 无音频语音的时长估算）。
 *  v4.9.91：卡片类 kind（红包/转账/亲属卡/位置/文字图片）原样透传——持久化回种后
 *  金额与卡片样式不丢，不再退化成文字气泡 */
export function peekTurnOfLine(ln: PeekRawLine): PeekChatTurn {
  const k = typeof ln.kind === 'string' ? ln.kind : '';
  if (k === 'sticker') {
    const src = taStickerFor(ln.text);
    if (src) return { me: ln.me, text: ln.text, kind: 'sticker', src };
    return { me: ln.me, text: ln.text, kind: 'text' };
  }
  if (k === 'voice') {
    const dur = ln.dur && ln.dur > 0 ? ln.dur : Math.max(1, Math.min(60, Math.round(ln.text.length / 3) || 3));
    return { me: ln.me, text: ln.text, kind: 'voice', dur };
  }
  if (k === 'image') return { me: ln.me, text: ln.text, kind: 'image' };
  if (k === 'redpacket' || k === 'transfer' || k === 'family' || k === 'location' || k === 'textcard') {
    const turn: PeekChatTurn = { me: ln.me, text: ln.text, kind: k as PeekChatTurn['kind'] };
    if (typeof ln.amount === 'number' && ln.amount > 0) turn.amount = ln.amount;
    return turn;
  }
  return peekTurnFromText(ln.me, ln.text);
}

/** 纯文本里的媒体标记 → 真消息；无标记原样文字返回（AI 回复也走这里）
 *  v4.9.91 机主令「发完表情以后，他又发了一个表情的意思」根修：标记写法放宽——
 *  半角/全角/中文括号、带不带冒号、[表情] 简写都认；整条就是标记时不再退化成文字。 */
export function peekTurnFromText(me: boolean, raw: string): PeekChatTurn {
  const t = (raw || '').trim();
  let m = t.match(/^[\[【（(]\s*(?:表情包|表情)[:：]?\s*([^\]】）)]*)[\]】）)]\s*(.*)$/);
  if (m) {
    const meaning = (m[1] || m[2] || '').trim();
    const src = taStickerFor(meaning);
    if (src) return { me, kind: 'sticker', text: meaning, src };
    if (meaning) return { me, text: meaning, kind: 'text' };
  }
  m = t.match(/^[\[【（(]\s*(?:语音|声音)[:：]?\s*(.+)$/);
  if (m) {
    const content = m[1].replace(/[\]】）)]+$/, '').trim();
    return { me, kind: 'voice', text: content, dur: Math.max(1, Math.min(60, Math.round(content.length / 3) || 3)) };
  }
  m = t.match(/^（?(\d{1,2})秒语音）?$/);
  if (m) return { me, kind: 'voice', text: '', dur: Math.max(1, Math.min(60, Number(m[1]) || 3)) };
  m = t.match(/^[\[【（(]\s*(?:图片|照片)[:：]?\s*([^\]】）)]*)[\]】）)]\s*(.*)$/);
  if (m) {
    const cap = (m[1] || m[2] || '').trim();
    return { me, kind: 'image', text: cap || '一张照片' };
  }
  return { me, text: raw, kind: 'text' };
}

/** v4.9.91：一条 AI 回复 → 一条或多条真消息（标记夹在句子里时拆开：
 *  「哈哈哈[表情包：笑死]」→ [文字「哈哈哈」, 表情包]；整条就是标记 → 只有表情） */
export function peekTurnsFromText(me: boolean, raw: string): PeekChatTurn[] {
  const t = (raw || '').trim();
  if (t.length > 0 && t.length <= 60) {
    const m = t.match(/[\[【（(]\s*(?:表情包|表情)\s*[:：]\s*([^\]】）)]{1,24})[\]】）)]/);
    if (m) {
      const meaning = m[1].trim();
      const src = taStickerFor(meaning);
      if (src) {
        const rest = t.replace(m[0], '').replace(/^[，。,.\s]+|[，。,.\s]+$/g, '').trim();
        const out: PeekChatTurn[] = [];
        if (rest) out.push({ me, text: rest, kind: 'text' });
        out.push({ me, kind: 'sticker', text: meaning, src });
        return out;
      }
    }
  }
  return [peekTurnFromText(me, raw)];
}

/** 发消息：对方在微信/短信/X私信里的回复（v4.9.90 机主令「让他们多条回复，3-20，多的多发，
 *  少的少发，不要有上限」：msgs = 对面连发的多条短消息；aware = 是否已起疑不是TA本人——语音必 true） */
export async function peekLiveChat(
  b: PeekLiveBase,
  peer: PeekPeer,
  turns: PeekChatTurn[],
  scene: 'wx' | 'sms' | 'x',
): Promise<{ msgs: string[]; aware: boolean }> {
  /** 记忆召回上下文：最近几条消息 + 对方名字/关系——聊到什么召回到什么 */
  const ctx = [
    `${peer.name} ${peer.relation}`,
    ...turns.slice(-6).map((t) => t.text),
  ].join(' ');
  const { persona, memories } = liveBase(b, ctx);
  const data = await livePost({
    config: liveConfig(),
    mode: 'chat',
    scene,
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    memories,
    peer: { name: peer.name, relation: peer.relation, lines: peer.lines ?? [] },
    turns: turns.map((t) => ({ me: t.me, text: t.text, kind: t.kind ?? 'text', dur: t.dur ?? 0, amount: t.amount ?? 0 })),
  });
  const r = (data.reply ?? {}) as Record<string, unknown>;
  /* msgs 数组优先（新后端）；旧字段 text → 单条兜底 */
  const msgs: string[] = Array.isArray(r.msgs)
    ? (r.msgs as unknown[])
        .map((m) => (typeof m === 'string' ? m : m && typeof m === 'object' ? String((m as Record<string, unknown>).text ?? '') : ''))
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  if (msgs.length === 0 && typeof r.text === 'string' && r.text.trim()) msgs.push(r.text.trim());
  return { msgs, aware: r.aware === true };
}

/** v4.9.86 机主令（联系人详情页机主行「可以给我发消息」）：TA 此刻想发给对象的一条微信 */
export async function peekLiveToOwner(b: PeekLiveBase, recent: string[]): Promise<string> {
  const { persona, memories } = liveBase(b);
  const data = await livePost({
    config: liveConfig(),
    mode: 'toOwner',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    memories,
    recent,
  });
  const m = (data.msg ?? {}) as Record<string, unknown>;
  return typeof m.text === 'string' ? m.text : '';
}

/** v4.9.87 机主令「他可以根据人设记忆上下文来设置支付密码」：
 * TA 按人设+记忆生成 6 位支付密码（纪念日/生日等），存进 peek-store（kv）；
 * 支付密码键盘拿它校验 + buildPeekAwarenessBlock 注进真实聊天（问 TA 要能答上来）。
 * ensurePeekPayInfo = 缓存优先的懒生成（首次支付/打开支付设置时调一次）。 */
export async function peekLivePayPwd(b: PeekLiveBase): Promise<{ pwd: string; hint: string }> {
  const { persona, memories } = liveBase(b);
  const data = await livePost({
    config: liveConfig(),
    mode: 'paypwd',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    memories,
  });
  const pay = (data.pay ?? {}) as Record<string, unknown>;
  const pwd = typeof pay.pwd === 'string' && /^\d{6}$/.test(pay.pwd) ? pay.pwd : '';
  if (!pwd) throw new Error('TA 没想好支付密码，再试一次');
  return { pwd, hint: typeof pay.hint === 'string' ? pay.hint : '' };
}

/** 懒确保 TA 的支付密码存在（存在即返回；没有才调 LLM 生成一次并落 kv） */
export async function ensurePeekPayInfo(
  b: PeekLiveBase,
): Promise<{ pwd: string; hint: string } | null> {
  const cached = loadPeekPay(b.contact.id);
  if (cached) return { pwd: cached.pwd, hint: cached.hint };
  try {
    const { pwd, hint } = await peekLivePayPwd(b);
    savePeekPay(b.contact.id, { pwd, hint, enabled: true, setAt: Date.now() });
    return { pwd, hint };
  } catch {
    return null;
  }
}

/** v4.9.88 机主令「查手机APP添加一个锁屏，他可以根据人设记忆上下文来设密码」：
 * TA 按人设+记忆生成 4 位锁屏密码（生日月日/在一起的日子等），存进 peek-store（kv）；
 * 锁屏键盘（机主同款 PasscodePad）拿它校验 + buildPeekAwarenessBlock 注进真实聊天
 * （TA 被问起时按人设与心情决定告不告诉——与支付密码的「必须告知」不同）。 */
export async function peekLiveLockPwd(b: PeekLiveBase): Promise<{ pwd: string; hint: string; hasPwd: boolean }> {
  const { persona, memories } = liveBase(b);
  const data = await livePost({
    config: liveConfig(),
    mode: 'lockpwd',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    memories,
  });
  const lock = (data.lock ?? {}) as Record<string, unknown>;
  /* v4.9.90 机主令「让他根据人设记忆上下文来决定要不要设密码」：hasPwd=false = TA 没设锁屏密码 */
  if (lock.hasPwd === false) return { pwd: '', hint: typeof lock.hint === 'string' ? lock.hint : '', hasPwd: false };
  const pwd = typeof lock.pwd === 'string' && /^\d{4}$/.test(lock.pwd) ? lock.pwd : '';
  if (!pwd) throw new Error('TA 没想好锁屏密码，再试一次');
  return { pwd, hint: typeof lock.hint === 'string' ? lock.hint : '', hasPwd: true };
}

/** 懒确保 TA 的锁屏密码存在（缓存优先；LLM 失败兜底哈希出稳定的 4 位——
 *  感知块读的就是 kv 里这串数字，TA 在真实聊天里照样「知道」它，手机也永远不会解不开）。 */
export async function ensurePeekLockInfo(b: PeekLiveBase): Promise<PeekLockInfo> {
  const cached = loadPeekLock(b.contact.id);
  if (cached) return cached;
  try {
    const { pwd, hint, hasPwd } = await peekLiveLockPwd(b);
    const info: PeekLockInfo = { pwd, hint, hasPwd, setAt: Date.now() };
    savePeekLock(b.contact.id, info);
    return info;
  } catch {
    let h = 5381;
    const s = `${b.contact.id}|${b.charName}|${b.ownerName}`;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    const info: PeekLockInfo = { pwd: String(1000 + (h % 9000)), hint: '', hasPwd: true, setAt: Date.now() };
    savePeekLock(b.contact.id, info);
    return info;
  }
}

// ---------------- 浏览器视频内容（v4.9.90 机主令「点击视频用文字显示内容，可以有18禁」） ----------------

/** 一条视频展开出的完整文字内容 + 评论区（按视频标题缓存 kv） */
export interface PeekBvideoData {
  content: string;
  comments: { name: string; text: string }[];
}

export const peekBvideoKey = (cid: string, title: string) => `phone-peek-bvideo-v1:${cid}:${title.slice(0, 32)}`;

/** 把 TA 看过的一条视频展开成完整文字内容（缓存优先；nsfw = 18+，前端已过年龄确认弹窗） */
export async function peekLiveBrowserVideo(
  b: PeekLiveBase,
  video: { title: string; caption?: string; platform?: string; nsfw?: boolean },
  force = false,
): Promise<PeekBvideoData> {
  const key = peekBvideoKey(b.contact.id, video.title);
  if (!force) {
    const cached = kvGet<PeekBvideoData>(key);
    if (cached && typeof cached.content === 'string' && cached.content.trim()) return cached;
  }
  const { persona, memories } = liveBase(b, `${video.title} ${video.caption ?? ''} ${video.nsfw ? '成人 亲密' : '视频'}`);
  const data = await livePost({
    config: liveConfig(video.nsfw ? 4000 : 1600),
    mode: 'bvideo',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    memories,
    video: { title: video.title, caption: video.caption ?? '', platform: video.platform ?? '', nsfw: video.nsfw === true },
  });
  const v = (data.video ?? {}) as Record<string, unknown>;
  const content = typeof v.content === 'string' ? v.content : '';
  if (!content) throw new Error('这个视频的内容没加载出来，再试一次');
  const comments = Array.isArray(v.comments)
    ? (v.comments as unknown[])
        .map((c) => {
          const oc = c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
          const text = typeof oc.text === 'string' ? oc.text : '';
          if (!text) return null;
          return { name: typeof oc.name === 'string' && oc.name ? oc.name : '网友', text };
        })
        .filter((c): c is { name: string; text: string } => Boolean(c))
        .slice(0, 6)
    : [];
  const out: PeekBvideoData = { content, comments };
  kvSet(key, out);
  return out;
}

// ---------------- 书籍内容（缓存 IndexedDB） ----------------

export interface PeekBookData {
  author: string;
  intro: string;
  chapters: { title: string; paras: string[] }[];
}

export const peekBookKey = (cid: string, title: string) => `phone-peek-book-v1:${cid}:${title.slice(0, 24)}`;

/** 翻开一本书（缓存优先；force=重新生成） */
export async function peekLiveBook(
  b: PeekLiveBase,
  book: { title: string; author?: string; note?: string },
  force = false,
): Promise<PeekBookData> {
  const key = peekBookKey(b.contact.id, book.title);
  if (!force) {
    const cached = kvGet<PeekBookData>(key);
    if (cached?.chapters?.length) return cached;
  }
  const { persona } = liveBase(b);
  const data = await livePost({
    config: liveConfig(3000),
    mode: 'book',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    book: { title: book.title, author: book.author ?? '', note: book.note ?? '' },
  });
  const bk = (data.book ?? {}) as Record<string, unknown>;
  const chapters = Array.isArray(bk.chapters)
    ? (bk.chapters as unknown[]).map((c) => {
        const oc = c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
        const paras = Array.isArray(oc.paras)
          ? (oc.paras as unknown[]).filter((p): p is string => typeof p === 'string' && Boolean(p.trim())).slice(0, 8)
          : [];
        return { title: typeof oc.title === 'string' ? oc.title : '正文', paras };
      }).filter((c) => c.paras.length)
    : [];
  const out: PeekBookData = {
    author: typeof bk.author === 'string' ? bk.author : book.author ?? '',
    intro: typeof bk.intro === 'string' ? bk.intro : '',
    chapters,
  };
  if (chapters.length) kvSet(key, out);
  return out;
}

/** v4.9.86 机主令「翻到底继续生成下一章」：接着已读章节只续「下一章」（缓存由调用方追加） */
export async function peekLiveBookNext(
  b: PeekLiveBase,
  book: { title: string; author?: string },
  chapters: { title: string; paras: string[] }[],
): Promise<{ title: string; paras: string[] }> {
  const { persona } = liveBase(b);
  const data = await livePost({
    config: liveConfig(1600),
    mode: 'book',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    book: {
      title: book.title,
      author: book.author ?? '',
      note: '',
      continueFrom: chapters.map((c) => ({ title: c.title, paras: c.paras })),
    },
  });
  const bk = (data.book ?? {}) as Record<string, unknown>;
  const ch = bk.chapter && typeof bk.chapter === 'object' ? (bk.chapter as Record<string, unknown>) : null;
  if (!ch) throw new Error('下一章没写出来，再试一次');
  const paras = Array.isArray(ch.paras)
    ? (ch.paras as unknown[]).filter((p): p is string => typeof p === 'string' && Boolean(p.trim())).slice(0, 8)
    : [];
  if (!paras.length) throw new Error('下一章没写出来，再试一次');
  return { title: typeof ch.title === 'string' && ch.title.trim() ? ch.title : '正文', paras };
}

// ---------------- 通话记录展开（缓存 IndexedDB） ----------------

export interface PeekCallLogData {
  lines: { me: boolean; text: string }[];
  dur: string;
}

export const peekCallLogKey = (cid: string, name: string, when: string) =>
  `phone-peek-calllog-v1:${cid}:${name}:${when}`;

/** 展开一通电话的通话内容（缓存优先；force=重新生成） */
export async function peekLiveCallLog(
  b: PeekLiveBase,
  peer: PeekPeer,
  call: { kind: 'miss' | 'in' | 'out'; when: string },
  force = false,
): Promise<PeekCallLogData> {
  const key = peekCallLogKey(b.contact.id, peer.name, call.when);
  if (!force) {
    const cached = kvGet<PeekCallLogData>(key);
    if (cached?.lines?.length) return cached;
  }
  const { persona, memories } = liveBase(b);
  const data = await livePost({
    config: liveConfig(),
    mode: 'calllog',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    memories,
    peer: { name: peer.name, relation: peer.relation, lines: peer.lines ?? [] },
    call,
  });
  const log = (data.log ?? {}) as Record<string, unknown>;
  const lines = Array.isArray(log.lines)
    ? (log.lines as unknown[]).map((l) => {
        const ol = l && typeof l === 'object' ? (l as Record<string, unknown>) : {};
        return { me: ol.me === true, text: typeof ol.text === 'string' ? ol.text : '' };
      }).filter((l) => l.text)
    : [];
  const out: PeekCallLogData = {
    lines,
    dur: typeof log.dur === 'string' ? log.dur : '',
  };
  if (lines.length) kvSet(key, out);
  return out;
}

// ---------------- 通用小件 ----------------

/** 轻量吐司（样式同 pages.tsx 的 PeekToast） */
function LiveToast({ msg }: { msg: string }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute left-1/2 top-[92px] z-[90] -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-4 py-1.5 text-[13px] text-white ring-1 ring-white/[0.14] backdrop-blur-xl"
    >
      {msg}
    </div>
  );
}

function useLiveToast(): [string, (msg: string) => void] {
  const [msg, setMsg] = useState('');
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  const show = useCallback((m: string) => {
    setMsg(m);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(''), 2600);
  }, []);
  return [msg, show];
}

/** TA 头像（微信 → 短信 → 全局） */
function useTaAvatar(contact: ContactRecord): string | null {
  return useMemo(() => avatarFor(contact, 'wx') ?? avatarFor(contact, 'sms') ?? contact.avatar, [contact]);
}

/** 对方头像：无真图 → 暖色渐变圆 + 名字首字 */
const PEER_GRADS = [
  'from-[#f3a884] to-[#d0684b]',
  'from-[#f2b8c6] to-[#c96a8e]',
  'from-[#eccf8f] to-[#c99a4a]',
  'from-[#b9d3a8] to-[#7fa465]',
  'from-[#d9c0a8] to-[#a3815e]',
  'from-[#f0a8a8] to-[#b8625c]',
];
function peerGrad(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return PEER_GRADS[h % PEER_GRADS.length];
}

/** v4.9.94 机主令「所有查手机里面的陌生人的头像，像 X 论坛发帖人那样」：
 *  真人网友/联系人按名字稳定哈希分头像池真照片（真人随手拍风为主，掺猫/狗/动漫/风景）；
 *  官方/服务号（银行/快递/验证码/纯号码）不长人样——回落原渐变首字母。 */
export function PeerAvatar({ name, size = 44, className = '' }: { name: string; size?: number; className?: string }) {
  const photo = peekAvatarFor(name);
  if (photo) {
    return (
      <span
        aria-hidden="true"
        className={`shrink-0 select-none overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/10 ${className}`}
        style={{ width: size, height: size }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo} alt="" draggable={false} loading="lazy" className="h-full w-full object-cover" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 select-none place-items-center overflow-hidden rounded-full bg-gradient-to-br ${peerGrad(name)} font-semibold text-white ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

/** mm:ss */
function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// ============================================================================
// 通话全屏界面（v4.9.91 机主令：来电的永远是机主——对面一听声音就知道不是 TA 本人、
// 认识机主的直接喊真名；界面去掉关系副题/头像/察觉徽章/快捷话术/替TA占位符）
// ============================================================================

export function PeekCallScreen({
  ctx,
  peer,
  onEnd,
  onClose,
  media = 'voice',
}: {
  ctx: PeekPageCtx;
  peer: PeekPeer;
  /** 通话结束（含挂断）：onEnd(时长文案) */
  onEnd?: (dur: string) => void;
  onClose: () => void;
  /** v4.9.87 第 11 轮：加号面板「语音/视频通话」入口——视频 = 同一界面 + 顶部「视频通话」徽标 */
  media?: 'voice' | 'video';
}) {
  const { charName, ownerName } = ctx;
  const taAvatar = useTaAvatar(ctx.contact);
  const [phase, setPhase] = useState<'dialing' | 'active' | 'ended'>('dialing');
  const [endNote, setEndNote] = useState('');
  const [turns, setTurns] = useState<{ me: boolean; text: string }[]>([]);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [toastMsg, showToast] = useLiveToast();
  const listRef = useRef<HTMLDivElement | null>(null);
  const aliveRef = useRef(true);
  const turnsRef = useRef<{ me: boolean; text: string }[]>([]);
  turnsRef.current = turns;
  const busyRef = useRef(false);

  // 卸载保护
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // 拨号 → 2.2s 接通，开始计时并要对方的第一句
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (!aliveRef.current) return;
      setPhase('active');
      void (async () => {
        setTyping(true);
        try {
          const r = await peekLiveCall({ contact: ctx.contact, charName, ownerName }, peer, []);
          if (!aliveRef.current) return;
          setTurns([{ me: false, text: r.text }]);
        } catch (err) {
          if (!aliveRef.current) return;
          setTurns([{ me: false, text: '……' }]);
          showToast(err instanceof Error ? err.message : '电话信号不太好');
        } finally {
          if (aliveRef.current) setTyping(false);
        }
      })();
    }, 2200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 通话计时
  useEffect(() => {
    if (phase !== 'active') return;
    const t = window.setInterval(() => {
      if (aliveRef.current) setSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(t);
  }, [phase]);

  // 新消息滚到底
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, typing]);

  const hangup = useCallback(
    (note: string) => {
      if (!aliveRef.current) return;
      setPhase('ended');
      setEndNote(note);
      onEnd?.(fmtSec(seconds));
      window.setTimeout(() => {
        if (aliveRef.current) onClose();
      }, 1300);
    },
    [onClose, onEnd, seconds],
  );

  /** 发一句（替 TA 说 / 自报身份） */
  const send = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text || phase !== 'active' || busyRef.current) return;
      setInput('');
      const next = [...turnsRef.current, { me: true, text }];
      setTurns(next);
      setTyping(true);
      busyRef.current = true;
      void (async () => {
        try {
          const r = await peekLiveCall({ contact: ctx.contact, charName, ownerName }, peer, next);
          if (!aliveRef.current) return;
          setTurns((cur) => [...cur, { me: false, text: r.text }]);
          if (r.hangup) hangup(`${peer.name} 挂断了通话`);
        } catch (err) {
          if (!aliveRef.current) return;
          showToast(err instanceof Error ? err.message : '对方没听清，再说说');
        } finally {
          busyRef.current = false;
          if (aliveRef.current) setTyping(false);
        }
      })();
    },
    [charName, hangup, ownerName, peer, phase, showToast, ctx.contact],
  );


  return (
    <div
      className="absolute inset-0 z-[80] flex flex-col overflow-hidden bg-gradient-to-b from-[#2b2b30] via-[#1c1c1e] to-[#101012]"
      data-testid="peek-call-screen"
      role="dialog"
      aria-label={`与${peer.name}${media === 'video' ? '视频' : ''}通话`}
    >
      {/* 顶部：对方名 + 关系 + 状态 */}
      <div className="flex shrink-0 flex-col items-center gap-1 px-6 pb-2 pt-[70px]">
        <p className="text-[21px] font-bold text-white" data-testid="peek-call-name">
          {peer.name}
        </p>
        <p className="mt-1 text-[13px] tabular-nums text-white/75" data-testid="peek-call-status">
          {phase === 'dialing' ? '正在呼叫…' : phase === 'active' ? fmtSec(seconds) : endNote || '通话结束'}
        </p>
        {media === 'video' && phase !== 'ended' ? (
          <span className="mt-0.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[10.5px] font-medium text-white/60 ring-1 ring-white/15 backdrop-blur-md">
            视频通话
          </span>
        ) : null}
      </div>

      {/* 字幕区（通话内容：你说的在右、对方在左） */}
      <div
        ref={listRef}
        className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pt-4"
        data-testid="peek-call-turns"
        aria-live="polite"
      >
        <div className="mx-auto flex max-w-[320px] flex-col gap-2.5 pb-2">
          {turns.map((t, i) => (
            <div key={i} className={`flex ${t.me ? 'justify-end' : 'justify-start'}`}>
              <p
                className={`max-w-[86%] rounded-[16px] px-3.5 py-2 text-[14px] leading-relaxed ${
                  t.me
                    ? 'rounded-br-[5px] bg-[#3d8f63]/85 text-white'
                    : 'rounded-bl-[5px] bg-white/[0.13] text-white/95 ring-1 ring-white/10'
                }`}
              >
                {t.text}
              </p>
            </div>
          ))}
          {typing && (
            <div className="flex justify-start">
              <span className="flex items-center gap-1.5 rounded-[16px] rounded-bl-[5px] bg-white/[0.13] px-3.5 py-2.5 ring-1 ring-white/10">
                {[0, 1, 2].map((k) => (
                  <span
                    key={k}
                    aria-hidden="true"
                    className="h-1.5 w-1.5 animate-bounce rounded-full bg-white/70"
                    style={{ animationDelay: `${k * 0.15}s` }}
                  />
                ))}
              </span>
            </div>
          )}
          </div>
      </div>

      {/* 输入行（机主以自己的身份说话） */}
      <div className="flex shrink-0 items-center gap-2 px-4 pb-3">
        <div className="flex h-[40px] min-w-0 flex-1 items-center rounded-full bg-white/[0.12] px-4 ring-1 ring-white/15 backdrop-blur-md">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') send(input);
            }}
            disabled={phase !== 'active'}
            placeholder={phase === 'active' ? '' : '等待接通…'}
            aria-label="通话输入"
            data-testid="peek-call-input"
            className="w-full bg-transparent text-[14px] text-white outline-none placeholder:text-white/40 disabled:opacity-50"
          />
        </div>
        <button
          type="button"
          aria-label="发送"
          disabled={phase !== 'active' || !input.trim() || typing}
          onClick={() => send(input)}
          data-testid="peek-call-send"
          className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full bg-[#34C759] text-white transition active:scale-95 disabled:opacity-40"
        >
          <SendHorizontal className="h-[18px] w-[18px]" />
        </button>
      </div>

      {/* 底部三圆钮（麦克风 / 挂断 / 扬声器——机主微信通话同款布局） */}
      <div className="flex shrink-0 items-center justify-center gap-9 px-8 pb-[max(26px,env(safe-area-inset-bottom))] pt-1">
        <button
          type="button"
          aria-label="静音"
          onClick={() => showToast('装装样子：已经帮你静音了')}
          className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-white/[0.12] text-white/90 ring-1 ring-white/15 backdrop-blur-md transition active:scale-95"
        >
          <Mic className="h-[24px] w-[24px]" />
        </button>
        <button
          type="button"
          aria-label="挂断"
          data-testid="peek-call-hangup"
          onClick={() => hangup('通话结束')}
          className="flex h-[62px] w-[62px] items-center justify-center rounded-full bg-[#FA5151] text-white shadow-[0_8px_24px_rgba(250,81,81,0.45)] transition active:scale-95"
        >
          <PhoneOff className="h-[26px] w-[26px]" />
        </button>
        <button
          type="button"
          aria-label="免提"
          onClick={() => showToast('免提开着呢')}
          className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-white/[0.12] text-white/90 ring-1 ring-white/15 backdrop-blur-md transition active:scale-95"
        >
          <Volume2 className="h-[24px] w-[24px]" />
        </button>
      </div>

      {toastMsg && <LiveToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// v4.9.85 机主令「信息聊天界面与机主共用一套UI，表情包/语音/图片都加上」：
// PeekChatComposer —— v4.9.86 机主令「聊天输入条与机主共用一套 UI + 功能」：
// - 微信皮肤 = 机主微信聊天页同款：30px 圆圈语音钮（⇄ 按住说话）/ ChatRichInput 白框
//   （内置表情代码内联渲染）/ 表情钮 = 机主 WxStickerPanel（收藏表情直发 + 内置表情插框）
// - 短信皮肤 = 机主信息 App iOS 主题同款：白圆加号 + 白圆表情 + 白色胶囊输入框
//   （框内右侧麦克风 ⇄ 蓝色上箭头发送）+ 机主 SmsStickerPanel + 按住说话
// - 语音 = 机主同款 useVoiceRecorder 真录音（按住说话 / 上滑取消 / 右滑转文字）——
//   发出去的是真语音（可回放 + 真实波形 + 转写给对面），对面一定听出不是 TA
// - v4.9.87 第 11 轮机主令「加号里面的功能要和机主的一样」：CirclePlus 常驻（开合旋转 45°），
//   面板 = 机主 PlusPanel 同款 12 格（相机/图片/语音通话/视频通话/红包/转账/位置/文字图片/
//   亲属卡/一起听/礼物/收藏）；相机 + 图片里的「从手机上传」走真设备选图（机主 readImageFile
//   压缩 → 待发预览条 → 点发送才真发，一次 9 张）；红包/转账/亲属卡走 onComposeOpen 发起页，
//   位置/文字图片走内联小页；两场景同一面板（短信里支付项给吐司）
// ============================================================================

/** 照片面板条目（TA 相册有图就用 TA 的；没有给两条通用「随手拍」） */
export interface PeekComposerPhoto {
  title: string;
  desc: string;
}

/** 红包图标（线描红信封：克隆机主 cards.tsx RedPacketIcon——矩形 + 封口弧 + 圆形封印，
 *  避免与「礼物」撞形的 Gift 图标） */
function RedPacketIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="3" width="16" height="18" rx="2.5" />
      <path d="M4 6.5 C7.5 9.5, 16.5 9.5, 20 6.5" />
      <circle cx="12" cy="13.5" r="2.6" />
    </svg>
  );
}

export function PeekChatComposer({
  scene,
  value,
  onChange,
  onSend,
  onSendVoice,
  onSendImage,
  onSendSticker,
  photos,
  busy,
  placeholder,
  testId,
  onComposeOpen,
  onSendLocation,
  onSendTextCard,
  onStartCall,
}: {
  scene: 'wx' | 'sms';
  value: string;
  onChange: (v: string) => void;
  /** 发文字（可含内置表情代码，气泡里内联渲染） */
  onSend: (text: string) => void;
  /** 发真语音（秒数 + 真实波形 + 可回放 blobURL + 实时转写文本） */
  onSendVoice: (v: { sec: number; wave: number[]; audioUrl: string; transcript: string }) => void;
  /** 发图片（caption = 照片内容描述；src = 实拍 dataURL，气泡里显示真图） */
  onSendImage: (caption: string, src?: string) => void;
  /** 发表情包（机主表情库里的收藏表情，直发大图） */
  onSendSticker: (s: { src: string; meaning: string }) => void;
  /** 照片面板条目（缺省给通用条目） */
  photos?: PeekComposerPhoto[];
  /** 对面回复中（禁发） */
  busy?: boolean;
  placeholder?: string;
  testId?: string;
  /** v4.9.87 第 11 轮：打开红包/转账/亲属卡发起页（发起页由聊天页渲染；仅微信场景会调） */
  onComposeOpen?: (kind: 'redpacket' | 'transfer' | 'family') => void;
  /** 发位置（内联小页填好地点后回调） */
  onSendLocation?: (name: string) => void;
  /** 发文字图片（内联小页写好后回调） */
  onSendTextCard?: (text: string) => void;
  /** 语音/视频通话（打给对面；缺省给吐司） */
  onStartCall?: (media: 'voice' | 'video') => void;
}) {
  const isWx = scene === 'wx';
  /** 语音输入模式：输入框替换为机主同款「按住说话」 */
  const [voiceMode, setVoiceMode] = useState(false);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [toastMsg, showToast] = useLiveToast();
  const richRef = useRef<ChatRichInputHandle | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const camRef = useRef<HTMLInputElement | null>(null);
  /** 从手机上传（图片 chooser 里的「从手机上传」行；多选） */
  const uploadRef = useRef<HTMLInputElement | null>(null);
  /** 待发送图片（真设备选的：相机/从手机上传；点发送才真发，机主同款预览条） */
  const [staged, setStaged] = useState<{ id: number; src: string; caption: string }[]>([]);
  /** 加号面板内联小页：图片选择 / 位置 / 文字图片（返回键回宫格） */
  const [subSheet, setSubSheet] = useState<'image' | 'location' | 'textcard' | null>(null);
  const [locName, setLocName] = useState('公司楼下');
  const [textDraft, setTextDraft] = useState('');
  /** 信息 App 表情全集（机主 chat.tsx 的 smsStickers 同口径：微信库全量 + QQ 收藏合并） */
  const smsStickersList = useMemo<Sticker[]>(() => {
    const wx = loadStickers('wx');
    const seen = new Set(wx.map((s) => s.id));
    return [...wx, ...loadStickers('qq').filter((s) => !s.builtin && !seen.has(s.id))];
  }, []);

  /** 机主同款真录音：按住说话，松开发送；上滑取消（result=null 不发）、右滑转文字 */
  const rec = useVoiceRecorder({
    onResult: (r: VoiceRecordResult | null) => {
      if (!r) return; // 上滑取消（或录音失败）：不发
      let audioUrl = '';
      try {
        audioUrl = URL.createObjectURL(r.blob);
      } catch {
        /* 回放降级：气泡仍显示波形与时长 */
      }
      onSendVoice({ sec: r.duration, wave: r.wave, audioUrl, transcript: (r.transcript ?? '').trim() });
    },
    onStartError: (m) => showToast(m),
  });

  const sendText = () => {
    const t = value.trim();
    if ((!t && staged.length === 0) || busy) return;
    setStickerOpen(false);
    setPlusOpen(false);
    setSubSheet(null);
    /* 机主同款：有字先发字，再把待发图逐张发出去（组合发送） */
    if (t) onSend(t);
    const out = staged;
    setStaged([]);
    out.forEach((p) => onSendImage(p.caption, p.src));
  };

  const photoList: PeekComposerPhoto[] =
    photos && photos.length > 0
      ? photos.slice(0, 7)
      : [
          { title: '随手拍', desc: '窗外刚好的晚霞' },
          { title: '随手的日常', desc: '桌上的奶茶和小零食' },
        ];

  /** 加号面板（微信 = 机主 PlusPanel 同款 12 格 + 亲属卡；短信 = 机主 SmsPlusPanel 同款三宫格） */
  const wxPlusItems: { key: string; label: string; icon: ReactNode; go: () => void }[] = [
    { key: 'camera', label: '相机', icon: <Camera className="h-[26px] w-[26px]" strokeWidth={1.6} />, go: () => camRef.current?.click() },
    { key: 'image', label: '图片', icon: <ImageIcon className="h-[26px] w-[26px]" strokeWidth={1.6} />, go: () => setSubSheet('image') },
    {
      key: 'voicecall',
      label: '语音通话',
      icon: <Phone className="h-[25px] w-[25px]" strokeWidth={1.6} />,
      go: () => {
        if (!onStartCall) {
          showToast('这通电话暂时拨不出去');
          return;
        }
        setPlusOpen(false);
        onStartCall('voice');
      },
    },
    {
      key: 'videocall',
      label: '视频通话',
      icon: <Video className="h-[25px] w-[25px]" strokeWidth={1.6} />,
      go: () => {
        if (!onStartCall) {
          showToast('视频通话暂时拨不出去');
          return;
        }
        setPlusOpen(false);
        onStartCall('video');
      },
    },
    {
      key: 'redpacket',
      label: '红包',
      icon: <RedPacketIcon />,
      go: () => {
        if (!isWx) {
          showToast('短信里发不了红包');
          return;
        }
        if (!onComposeOpen) {
          showToast('这个聊天里发不了红包');
          return;
        }
        setPlusOpen(false);
        onComposeOpen('redpacket');
      },
    },
    {
      key: 'transfer',
      label: '转账',
      icon: <ArrowLeftRight className="h-[25px] w-[25px]" strokeWidth={1.6} />,
      go: () => {
        if (!isWx) {
          showToast('短信里转不了账');
          return;
        }
        if (!onComposeOpen) {
          showToast('这个聊天里转不了账');
          return;
        }
        setPlusOpen(false);
        onComposeOpen('transfer');
      },
    },
    { key: 'location', label: '位置', icon: <MapPin className="h-[26px] w-[26px]" strokeWidth={1.6} />, go: () => setSubSheet('location') },
    { key: 'textcard', label: '文字图片', icon: <Sparkles className="h-[25px] w-[25px]" strokeWidth={1.6} />, go: () => setSubSheet('textcard') },
    {
      key: 'family',
      label: '亲属卡',
      icon: <CreditCard className="h-[25px] w-[25px] text-[#F5A623] dark:text-[#FFCE43]" strokeWidth={1.6} />,
      go: () => {
        if (!isWx) {
          showToast('短信里发不了亲属卡');
          return;
        }
        if (!onComposeOpen) {
          showToast('这个聊天里送不了亲属卡');
          return;
        }
        setPlusOpen(false);
        onComposeOpen('family');
      },
    },
    { key: 'together', label: '一起听', icon: <Headphones className="h-[25px] w-[25px]" strokeWidth={1.6} />, go: () => showToast('TA 的手机听不了') },
    { key: 'gift', label: '礼物', icon: <Gift className="h-[25px] w-[25px]" strokeWidth={1.6} />, go: () => showToast('礼物得TA自己送') },
    { key: 'favorites', label: '收藏', icon: <Star className="h-[25px] w-[25px]" strokeWidth={1.6} />, go: () => showToast('TA 的收藏在「我-收藏」里') },
  ];
  /** v4.9.89 机主令「信息APP的加号和表情功能和机主的一样」：短信加号面板对齐机主
   *  SmsPlusPanel——相机/图片/文字图片三宫格（微信专属项不再混进短信） */
  const plusItems = isWx ? wxPlusItems : wxPlusItems.filter((it) => it.key === 'camera' || it.key === 'image' || it.key === 'textcard');

  /** 真设备选图（相机单拍 / 从手机上传多选）：机主 readImageFile 压缩成 dataURL 后进
   *  待发预览条（不上屏不触发对面）；累计最多 9 张，满了给吐司 */
  const stageFiles = async (files: FileList | null, caption: string) => {
    if (!files || files.length === 0) return;
    const room = Math.max(0, 9 - staged.length);
    if (room === 0) {
      showToast('一次最多发 9 张图片');
      return;
    }
    const next: { id: number; src: string; caption: string }[] = [];
    for (const f of Array.from(files).slice(0, room)) {
      try {
        next.push({ id: Date.now() + Math.random(), src: await readImageFile(f), caption });
      } catch {
        showToast('图片读取失败');
      }
    }
    if (next.length > 0) {
      setStaged((prev) => [...prev, ...next].slice(0, 9));
      setSubSheet(null);
      setPlusOpen(false); // 收起面板让预览条露出来（机主同款反馈）
    }
  };

  /** 内置表情代码插到光标处（短信 textarea 版；微信走 ChatRichInputHandle.insertEmoji） */
  const insertSmsEmoji = (name: string) => {
    const code = `[${name}]`;
    const ta = taRef.current;
    if (!ta) {
      onChange(value + code);
      return;
    }
    const s = ta.selectionStart ?? value.length;
    const e = ta.selectionEnd ?? s;
    onChange(value.slice(0, s) + code + value.slice(e));
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(s + code.length, s + code.length);
    });
  };

  const sendSticker = (s: Sticker) => {
    setStickerOpen(false);
    onSendSticker({ src: s.url, meaning: s.meaning });
  };

  return (
    <div
      className={`shrink-0 ${
        isWx
          ? 'border-t border-black/10 bg-[#F7F7F7] dark:border-white/10 dark:bg-[#1A1A1A]'
          : 'z-20 border-t border-white/60 bg-white/60 backdrop-blur-2xl dark:border-white/[0.09] dark:bg-white/[0.06]'
      }`}
    >
      {/* 录音浮层（机主同款：按住时全屏压暗 + 波形气泡 + 划区提示；absolute 挂到聊天页根） */}
      <RecordOverlayWx rec={rec} theme={isWx ? 'wx' : 'im'} />
      <div className={`flex items-center gap-3 px-3 pt-2 ${isWx ? 'gap-2 pb-2' : 'pb-[max(10px,env(safe-area-inset-bottom))]'}`}>
        {isWx ? (
          <>
            {/* 语音钮（机主默认主题同款 30px 圆圈）：⇄ 按住说话 */}
            <button
              type="button"
              aria-label={voiceMode ? '切换到键盘输入' : '语音输入'}
              data-testid="peek-composer-voice"
              disabled={busy}
              onClick={() => {
                if (rec.phase !== 'idle') return;
                setVoiceMode((v) => !v);
                setStickerOpen(false);
                setPlusOpen(false);
              }}
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-black/85 text-black/90 transition-colors active:bg-black/[0.05] disabled:opacity-40 dark:border-white/70 dark:text-white/90 dark:active:bg-white/10"
            >
              {voiceMode ? <KeyboardGlyph size={16} /> : <VoiceWaveGlyph size={17} />}
            </button>
            {voiceMode ? (
              /* 按住说话（机主同款胶囊：按住录音 / 上滑取消 / 右滑转文字） */
              <VoiceHoldBar rec={rec} testId="peek-voice-hold" />
            ) : (
              <div className="relative min-w-0 flex-1">
                <ChatRichInput
                  app="wx"
                  ref={richRef}
                  value={value}
                  onChange={onChange}
                  onKeyDown={(e) => {
                    // v4.9.91 根修「发完消息输入框里还有」：必须 preventDefault 阻断
                    // ChatRichInput 内部的 Enter 插入换行逻辑——否则换行先落 DOM、
                    // emitFromDom 把「旧文本+换行」再报回来，把刚清空的输入框填回去
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      sendText();
                    }
                  }}
                  placeholder={placeholder ?? ''}
                  placeholderClass="absolute inset-0 flex items-center pl-2 pr-1 text-[16px] text-black/30 dark:text-white/30"
                  testId={testId}
                  className="block max-h-[132px] min-h-[40px] w-full overflow-y-auto rounded-[6px] bg-white py-[9px] pl-2 text-[16px] leading-[22px] shadow-[0_1px_3px_rgba(0,0,0,0.06)] outline-none transition-all duration-200 dark:bg-[#232323] dark:text-white dark:shadow-none"
                />
              </div>
            )}
            {/* 表情钮（机主同款独立圆钮；有字/有待发图时让位发送键） */}
            {!value.trim() && staged.length === 0 && !voiceMode ? (
              <button
                type="button"
                aria-label="表情"
                aria-expanded={stickerOpen}
                data-testid="peek-composer-emoji"
                disabled={busy}
                onClick={() => {
                  if (rec.phase !== 'idle') return;
                  setStickerOpen((o) => !o);
                  setPlusOpen(false);
                  setSubSheet(null);
                }}
                className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-black/60 transition active:scale-90 disabled:opacity-40 dark:text-white/65"
              >
                <Smile className="h-[22px] w-[22px]" strokeWidth={1.9} />
              </button>
            ) : null}
            {value.trim() || staged.length > 0 ? (
              /* 有字或待发图：机主同款绿色圆角发送键 */
              <button
                type="button"
                aria-label={staged.length > 0 ? (value.trim() ? `发送文字和 ${staged.length} 张图片` : `发送 ${staged.length} 张图片`) : '发送'}
                data-testid="peek-composer-send"
                disabled={busy}
                onClick={sendText}
                className="flex h-[32px] shrink-0 items-center justify-center rounded-[5px] bg-[#07C160] px-4 text-[14px] font-medium text-white transition active:scale-90 disabled:opacity-40"
              >
                发送
              </button>
            ) : null}
            {/* 加号（机主同款 CirclePlus，peek 常驻——加号面板是主入口；开合旋转 45°） */}
            <button
              type="button"
              aria-label={plusOpen ? '收起更多功能' : '更多功能'}
              aria-expanded={plusOpen}
              data-testid="peek-composer-plus"
              disabled={busy}
              onClick={() => {
                if (rec.phase !== 'idle') return;
                setVoiceMode(false);
                setStickerOpen(false);
                setSubSheet(null);
                setPlusOpen((o) => !o);
              }}
              className="-ml-1.5 flex h-10 w-[30px] shrink-0 items-center justify-center active:opacity-60"
            >
              <CirclePlus
                className={`h-[24px] w-[24px] text-black/85 transition-transform duration-200 dark:text-white/85 ${plusOpen ? 'rotate-45' : ''}`}
                strokeWidth={1.8}
              />
            </button>
          </>
        ) : (
          <>
            {/* 加号（机主 iOS 主题同款 34px 纯白正圆钮 + CirclePlus 黑图标，开合旋转 45°） */}
            <button
              type="button"
              aria-label={plusOpen ? '收起更多功能' : '更多功能'}
              aria-expanded={plusOpen}
              data-testid="peek-composer-plus"
              disabled={busy}
              onClick={() => {
                if (rec.phase !== 'idle') return;
                setVoiceMode(false);
                setStickerOpen(false);
                setSubSheet(null);
                setPlusOpen((o) => !o);
              }}
              className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-white text-foreground shadow-[0_2px_10px_rgba(0,0,0,0.10)] transition-all active:opacity-60 disabled:opacity-40 dark:bg-[#1C1C1E] dark:text-white dark:shadow-[0_2px_10px_rgba(0,0,0,0.55)]"
            >
              <CirclePlus className={`h-[19px] w-[19px] transition-transform duration-200 ${plusOpen ? 'rotate-45' : ''}`} strokeWidth={2.4} aria-hidden="true" />
            </button>
            {/* 表情（机主 iOS 主题同款 34px 纯白正圆钮） */}
            <button
              type="button"
              aria-label={stickerOpen ? '收起表情面板' : '表情'}
              aria-expanded={stickerOpen}
              data-testid="peek-composer-emoji"
              disabled={busy}
              onClick={() => {
                if (voiceMode) setVoiceMode(false);
                setStickerOpen((o) => !o);
                setPlusOpen(false);
              }}
              className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-white text-foreground shadow-[0_2px_10px_rgba(0,0,0,0.10)] transition-all active:opacity-60 disabled:opacity-40 dark:bg-[#1C1C1E] dark:text-white dark:shadow-[0_2px_10px_rgba(0,0,0,0.55)]"
            >
              <Smile className="h-[19px] w-[19px]" strokeWidth={2.2} aria-hidden="true" />
              {/* v4.9.89 根修：旧版这里有个 absolute -inset-[5.5px] 的隐形扩大热区，
                  把左边的加号钮整个盖住（真机上短信加号点不到）——退役 */}
            </button>
            {/* 白色胶囊输入框（机主 iOS 主题同款：内嵌麦克风 ⇄ 蓝色上箭头发送） */}
            <div className="flex min-h-[36px] min-w-0 flex-1 items-center rounded-full bg-white pl-3.5 pr-1.5 shadow-[0_2px_10px_rgba(0,0,0,0.08)] dark:bg-[#1C1C1E] dark:shadow-[0_2px_10px_rgba(0,0,0,0.55)]">
              {voiceMode ? (
                <VoiceHoldBar rec={rec} testId="peek-voice-hold" />
              ) : (
                <div className="relative min-w-0 flex-1">
                  <textarea
                    ref={taRef}
                    rows={1}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        sendText();
                      }
                    }}
                    placeholder={placeholder ?? ''}
                    aria-label="消息输入"
                    data-testid={testId}
                    className="max-h-[110px] min-h-[22px] w-full resize-none overflow-y-auto bg-transparent py-[7px] pr-10 text-[17px] leading-[23px] outline-none placeholder:text-muted-foreground/50 dark:text-white"
                  />
                </div>
              )}
              {!voiceMode && (value.trim() || staged.length > 0) ? (
                <button
                  type="button"
                  aria-label="发送"
                  data-testid="peek-composer-send"
                  disabled={busy}
                  onClick={sendText}
                  className="flex h-[27px] w-[27px] shrink-0 items-center justify-center rounded-full bg-[#007AFF] text-white transition active:scale-90 disabled:opacity-40 dark:bg-[#0A84FF]"
                >
                  <ArrowUp className="h-[18px] w-[18px]" strokeWidth={2.6} aria-hidden="true" />
                </button>
              ) : !voiceMode ? (
                <button
                  type="button"
                  aria-label="语音输入"
                  aria-pressed={voiceMode}
                  data-testid="peek-composer-voice"
                  disabled={busy}
                  onClick={() => {
                    if (rec.phase !== 'idle') return;
                    setVoiceMode((v) => !v);
                    setStickerOpen(false);
                    setPlusOpen(false);
                  }}
                  className="mx-1 flex h-[27px] w-[27px] shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors active:opacity-70 disabled:opacity-40"
                >
                  <Mic className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>

      {/* 待发送图片预览条（机主同款：真设备选的图先进这里，点发送才真发；面板展开时隐藏） */}
      {staged.length > 0 && !plusOpen && !stickerOpen ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 px-3" data-testid="peek-img-preview-bar">
          {staged.map((p, k) => (
            <div key={p.id} className="relative h-[62px] w-[62px] shrink-0 overflow-hidden rounded-[8px] ring-1 ring-black/[0.06] dark:ring-white/10">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.src} alt={`待发送图片 ${k + 1}`} className="h-full w-full object-cover" />
              <button
                type="button"
                aria-label="移除图片"
                data-testid={`peek-img-preview-remove-${k}`}
                onClick={() => setStaged((prev) => prev.filter((x) => x.id !== p.id))}
                className="absolute right-0.5 top-0.5 grid h-[18px] w-[18px] place-items-center rounded-full bg-black/55 text-white active:opacity-70"
              >
                <X className="h-[11px] w-[11px]" strokeWidth={2.5} />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {/* 表情面板（微信 = 机主 WxStickerPanel；短信 = 机主 SmsStickerPanel） */}
      {stickerOpen ? (
        isWx ? (
          <WxStickerPanel
            onPick={sendSticker}
            onPickBuiltin={(s) => richRef.current?.insertEmoji(s.meaning, s.url)}
            onClose={() => setStickerOpen(false)}
            onToast={(m) => showToast(m)}
          />
        ) : (
          <SmsStickerPanel
            stickers={smsStickersList}
            onInsertCode={insertSmsEmoji}
            onSendSticker={sendSticker}
          />
        )
      ) : null}

      {/* 加号面板（机主 wx-app PlusPanel 同款 12 格；内联小页：选图 / 位置 / 文字图片） */}
      {plusOpen ? (
        <div
          className="border-t border-black/[0.05] bg-[#F7F7F7] px-2 pt-4 pb-[max(16px,env(safe-area-inset-bottom))] dark:border-white/[0.06] dark:bg-[#161616]"
          data-testid="peek-plus-panel"
        >
          {subSheet === 'image' ? (
            /* 图片选择：从手机上传（真设备多选进待发条）+ TA 的相册宫格（点选直发） */
            <div className="rounded-t-[14px]">
              <div className="flex items-center gap-1 pb-2 pl-1 text-[13px] font-medium text-black/70 dark:text-white/75">
                <button
                  type="button"
                  aria-label="返回"
                  onClick={() => setSubSheet(null)}
                  className="-ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:opacity-60"
                >
                  <ChevronLeft className="h-[20px] w-[20px]" strokeWidth={2.2} />
                </button>
                选择图片
              </div>
              <button
                type="button"
                aria-label="从手机上传"
                data-testid="peek-plus-upload"
                onClick={() => uploadRef.current?.click()}
                className="flex w-full items-center gap-3 rounded-[10px] bg-white px-4 py-[13px] text-[16px] active:bg-black/[0.03] dark:bg-[#242428] dark:active:bg-white/[0.06]"
              >
                <Upload className="h-[20px] w-[20px] text-black/45 dark:text-white/45" strokeWidth={1.8} aria-hidden="true" />
                从手机上传
                <span className="ml-auto text-[12px] text-black/35 dark:text-white/35">
                  {staged.length > 0 ? `已选 ${staged.length} 张` : '最多 9 张'}
                </span>
              </button>
              <p className="px-1 pb-1.5 pt-3 text-[12px] font-medium text-black/45 dark:text-white/50">TA 的相册</p>
              <div className="grid grid-cols-3 gap-1.5">
                {photoList.map((p) => (
                  <button
                    key={p.title}
                    type="button"
                    aria-label={`发送照片 ${p.title}`}
                    onClick={() => {
                      setPlusOpen(false);
                      setSubSheet(null);
                      onSendImage(`${p.title}（${p.desc}）`);
                    }}
                    className="overflow-hidden rounded-xl bg-gradient-to-br from-[#ffd9c0] to-[#e2a58c] px-1.5 pb-1 pt-2 text-left transition active:scale-95 dark:from-[#5a4638] dark:to-[#3d2f26]"
                  >
                    <span className="flex h-9 items-end">
                      <ImageIcon className="h-5 w-5 text-white/85" strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <span className="mt-1 block truncate text-[10.5px] font-medium leading-tight text-white drop-shadow">{p.title}</span>
                    <span className="block truncate text-[9px] leading-tight text-white/80">{p.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : subSheet === 'location' ? (
            /* 位置：填好地点名发送（composer 没有 ctx，预填「公司楼下」可改） */
            <div className="rounded-t-[14px]">
              <div className="flex items-center gap-1 pb-2 pl-1 text-[13px] font-medium text-black/70 dark:text-white/75">
                <button
                  type="button"
                  aria-label="返回"
                  onClick={() => setSubSheet(null)}
                  className="-ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:opacity-60"
                >
                  <ChevronLeft className="h-[20px] w-[20px]" strokeWidth={2.2} />
                </button>
                发送位置
              </div>
              <div className="flex items-center gap-2 rounded-[10px] bg-white px-3 py-2.5 dark:bg-[#242428]">
                <MapPin className="h-[18px] w-[18px] shrink-0 text-black/40 dark:text-white/40" strokeWidth={1.8} aria-hidden="true" />
                <input
                  value={locName}
                  onChange={(e) => setLocName(e.target.value.slice(0, 20))}
                  aria-label="位置名称"
                  className="h-8 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-black/25 dark:placeholder:text-white/25"
                />
              </div>
              <button
                type="button"
                aria-label="发送位置"
                disabled={busy}
                onClick={() => {
                  const n = locName.trim();
                  if (!onSendLocation) {
                    showToast('位置发不出去');
                    return;
                  }
                  if (!n) {
                    showToast('先填个地点');
                    return;
                  }
                  setPlusOpen(false);
                  setSubSheet(null);
                  onSendLocation(n);
                }}
                className="mt-3 h-[42px] w-full rounded-[8px] bg-[#07C160] text-[16px] font-medium text-white active:brightness-95 disabled:opacity-40"
              >
                发送位置
              </button>
            </div>
          ) : subSheet === 'textcard' ? (
            /* 文字图片：写一句话（≤60 字）生成卡片发出 */
            <div className="rounded-t-[14px]">
              <div className="flex items-center gap-1 pb-2 pl-1 text-[13px] font-medium text-black/70 dark:text-white/75">
                <button
                  type="button"
                  aria-label="返回"
                  onClick={() => setSubSheet(null)}
                  className="-ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:opacity-60"
                >
                  <ChevronLeft className="h-[20px] w-[20px]" strokeWidth={2.2} />
                </button>
                文字图片
                <span className="ml-auto pr-1 text-[11px] text-black/35 dark:text-white/35">{textDraft.length}/60</span>
              </div>
              <textarea
                value={textDraft}
                rows={3}
                maxLength={60}
                onChange={(e) => setTextDraft(e.target.value)}
                aria-label="文字图片内容"
                placeholder="想替 TA 写的话，放在一张图上…"
                className="w-full resize-none rounded-[10px] bg-white px-3 py-2.5 text-[15px] leading-relaxed outline-none placeholder:text-black/25 dark:bg-[#242428] dark:placeholder:text-white/25"
              />
              <button
                type="button"
                aria-label="生成并发送文字图片"
                disabled={busy || !textDraft.trim()}
                onClick={() => {
                  const t = textDraft.trim();
                  if (!onSendTextCard) {
                    showToast('文字图片发不出去');
                    return;
                  }
                  if (!t) {
                    showToast('先写点什么');
                    return;
                  }
                  setTextDraft('');
                  setPlusOpen(false);
                  setSubSheet(null);
                  onSendTextCard(t);
                }}
                className="mt-3 h-[42px] w-full rounded-[8px] bg-[#07C160] text-[16px] font-medium text-white active:brightness-95 disabled:opacity-40"
              >
                生成并发送
              </button>
              <p className="mt-1.5 text-center text-[11px] text-black/35 dark:text-white/35">以 TA 的身份发出，对面会看到卡片上的字</p>
            </div>
          ) : (
            /* 宫格：机主 PlusPanel 同款 12 格（3 行 × 4） */
            <div className="grid grid-cols-4">
              {plusItems.map((it) => (
                <button
                  key={it.key}
                  type="button"
                  data-testid={`peek-plus-${it.key}`}
                  onClick={it.go}
                  className="flex flex-col items-center gap-[7px] py-2 active:bg-black/[0.04] dark:active:bg-white/[0.06]"
                >
                  <span className="flex h-[57px] w-[57px] items-center justify-center rounded-[14px] bg-white text-black/70 shadow-[0_1px_5px_rgba(0,0,0,0.05)] dark:bg-[#242428] dark:text-white/75">
                    {it.icon}
                  </span>
                  <span className="text-[12px] text-black/60 dark:text-white/60">{it.label}</span>
                </button>
              ))}
            </div>
          )}
          {/* 真设备选图入口：相机单拍（后置）/ 从手机上传多选（图片小页里） */}
          <input
            ref={camRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => {
              void stageFiles(e.target.files, '实拍照片');
              e.target.value = '';
            }}
          />
          <input
            ref={uploadRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              void stageFiles(e.target.files, '从手机上传的照片');
              e.target.value = '';
            }}
          />
        </div>
      ) : null}
      {toastMsg && <LiveToast msg={toastMsg} />}
    </div>
  );
}


/** 聊天气泡（v4.9.87 第 11 轮机主令「气泡跟机主的一样」）：
 *  - 微信：机主同款 5px 圆角绿/白泡（px-[14px] py-[10px] 16px/1.5）+ 8px 菱形小尾巴 top-[11px] ±3px；
 *    可换主题（loadPeekWxStyle → bubbleVisual：native 菱形 / im·ios 底部弯钩 / none 三态尾巴）；
 *  - 短信：机主信息 App iMessage 同款 16px 圆角 iOS 蓝泡 / 灰泡 + 组尾弯钩剪影尾巴；
 *  - 卡片：wx-pay 克隆卡片（红包/转账/亲属卡/位置/文字图片）顶对齐；图片/表情包同机主几何；
 *  - 语音：机主同款 42px 胶囊（宽 65+2.25px/秒 封顶 200）+ globals 菱形尾巴类 + 真波形可回放 */
export function PeekChatMsgBubble({
  scene,
  ln,
  peerName,
  taAvatarNode,
  charName,
  styleCfg,
  i,
  lastOfGroup = true,
}: {
  scene: 'wx' | 'sms' | 'x';
  ln: PeekChatTurn;
  peerName: string;
  taAvatarNode: ReactNode;
  charName: string;
  /** v4.9.87 TA 手机微信的气泡装扮（缺省 = 原生绿/白直通） */
  styleCfg?: BubbleStyleConfig;
  /** 消息序号（七彩循环取色用） */
  i?: number;
  /** 组尾（连续同侧最后一条）——短信弯钩尾巴只挂组尾 */
  lastOfGroup?: boolean;
}) {
  const isWx = scene === 'wx';
  const me = ln.me;
  const kind = ln.kind ?? 'text';
  const showAvatars = isWx;
  /** 装扮视觉（机主 bubbleVisual 同源：七彩按序号循环；原生默认零覆盖直通绿/白） */
  const bvis = bubbleVisual(me ? 'mine' : 'theirs', styleCfg, i ?? 0, 'wx');
  const retro = bvis.override && bvis.className.includes('bub-retro');
  /* v4.9.96 机主令「默认/液体玻璃/古早主题气泡：换行文字向下延伸，小尾巴往上一点，
   *  和机主的一样」：微信文字/语音行顶对齐 items-start（气泡顶=头像顶，多行文字
   *  向下生长），仅 iOS 主题保持机主「往上延伸」档 items-end；短信行几何不动 */
  const iosLike = isWx && (bvis.tail === 'ios' || styleCfg?.wx?.theme === 'ios');
  /** 行几何（v4.9.96 与机主同款）：图片/表情/卡片顶对齐；非 iOS 微信文字/语音也顶对齐；
   *  图片/表情/文字图片 gap-[3px]，红包/转账/亲属卡/位置 gap-2 */
  const tightGap = kind === 'image' || kind === 'sticker' || kind === 'textcard';
  const top = kind !== 'text' && kind !== 'voice';
  const rowCls = `flex ${!isWx || top || !iosLike ? 'items-start' : 'items-end'} ${isWx ? (tightGap ? 'gap-[3px]' : 'gap-2') : ''} ${me ? 'flex-row-reverse' : 'justify-start'}`;

  /** 真语音回放（机主同款：点气泡播放/停） */
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** 本气泡正在用系统语音念（卸载时收声用） */
  const speakingRef = useRef(false);
  useEffect(
    () => () => {
      audioRef.current?.pause();
      audioRef.current = null;
      if (speakingRef.current) {
        try {
          window.speechSynthesis?.cancel();
        } catch { /* 无语音引擎 */ }
      }
    },
    [],
  );
  const togglePlay = () => {
    if (ln.src) {
      if (playing) {
        audioRef.current?.pause();
        setPlaying(false);
        return;
      }
      const a = audioRef.current ?? new Audio(ln.src);
      audioRef.current = a;
      a.onended = () => setPlaying(false);
      void a.play().then(() => setPlaying(true)).catch(() => undefined);
      return;
    }
    /* v4.9.89 机主令「语音显示真实的」：TA 的历史/AI 语音没有音频文件——点按用系统语音
     * 实时念出内容，真出声；再点停 */
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      if (playing) {
        synth.cancel();
        speakingRef.current = false;
        setPlaying(false);
        return;
      }
      synth.cancel();
      const u = new SpeechSynthesisUtterance(ln.text?.trim() || '……');
      u.lang = 'zh-CN';
      u.rate = 1;
      u.onend = () => {
        speakingRef.current = false;
        setPlaying(false);
      };
      u.onerror = () => {
        speakingRef.current = false;
        setPlaying(false);
      };
      speakingRef.current = true;
      synth.speak(u);
      setPlaying(true);
    } catch { /* 无语音引擎：气泡照旧，不出声 */ }
  };

  /** 真实波形（无波形时回退静态样条） */
  const waveBars = ln.wave && ln.wave.length > 0 ? ln.wave.slice(0, 22) : [0.35, 0.6, 0.45, 0.75, 0.55, 0.85, 0.5, 0.3, 0.65, 0.4, 0.7, 0.45, 0.58, 0.8, 0.36, 0.62, 0.48, 0.72, 0.42, 0.66, 0.38, 0.56];

  /** 表情包大图（机主 StickerMsgBubble 同款：无气泡底，直接大表情）。
   *  v4.9.91 根修「表情包退出以后就不显示了」：持久化回种只有含义没有 src——
   *  就地按含义重找图；实在没图退化成文字气泡，绝不渲染空 <img> */
  if (kind === 'sticker') {
    const stkSrc = ln.src || taStickerFor(ln.text || '');
    if (stkSrc) {
      return (
        <div className={rowCls}>
          {showAvatars && !me && <PeerAvatar name={peerName} size={38} />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={stkSrc} alt={ln.text || '表情包'} className="max-h-[110px] w-auto max-w-[118px] rounded-[10px] object-contain" draggable={false} />
          {showAvatars && me && taAvatarNode}
        </div>
      );
    }
    /* 表情库里没这张图：落到下方文字气泡显示意思 */
  }

  /** 卡片气泡：红包/转账/亲属卡/位置/文字图片（wx-pay 克隆机主卡片，顶对齐） */
  if (kind === 'redpacket' || kind === 'transfer' || kind === 'family' || kind === 'location' || kind === 'textcard') {
    const amt = typeof ln.amount === 'number' ? ln.amount : 0;
    const card: ReactNode =
      kind === 'redpacket' ? (
        <PeekRpCard me={me} amount={amt} blessing={ln.text} sub="待领取" />
      ) : kind === 'transfer' ? (
        <PeekTrCard me={me} amount={amt} note={ln.text} sub="待收款" />
      ) : kind === 'family' ? (
        <PeekFamCard me={me} peerName={peerName} monthlyLimit={amt} message={ln.text} />
      ) : kind === 'location' ? (
        <PeekLocCard name={ln.text} me={me} />
      ) : (
        <PeekTextCard text={ln.text} me={me} />
      );
    return (
      <div className={rowCls}>
        {showAvatars && !me && <PeerAvatar name={peerName} size={38} />}
        {card}
        {showAvatars && me && taAvatarNode}
      </div>
    );
  }

  /** 图片消息：实拍真图 = 机主 ImageMsgBubble 同款几何；TA 相册占位（无 src）=
   * v4.9.100 机主令「图片变成白灰色，上面显示文字内容，不要渐变」：暖色渐变占位退役——
   * 白灰实底卡 + 文字直接写在图上（标题 + 描述，与相册 PhotoTextTile 同风） */
  if (kind === 'image') {
    const m = ln.text.match(/^(.*?)[（(](.*?)[）)]$/);
    const title = m ? m[1] : ln.text;
    const desc = m ? m[2] : '';
    const body: ReactNode = ln.src ? (
      <span className="block overflow-hidden rounded-[6px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={ln.src} alt={title} className="block max-h-[220px] w-auto min-w-[110px] max-w-[168px] object-cover" draggable={false} />
      </span>
    ) : (
      <span className="relative flex h-[130px] w-[168px] flex-col items-center justify-center gap-1 overflow-hidden rounded-[10px] bg-[#EFEFF2] px-2.5 text-center ring-1 ring-black/[0.04] dark:bg-white/[0.08] dark:ring-white/[0.08]">
        <ImageIcon className="h-4 w-4 shrink-0 text-foreground/30" strokeWidth={1.6} aria-hidden="true" />
        <span className="line-clamp-2 text-[12.5px] font-semibold leading-tight text-foreground/85">{title}</span>
        {desc ? <span className="line-clamp-2 text-[10.5px] leading-tight text-foreground/50">{desc}</span> : null}
      </span>
    );
    return (
      <div className={rowCls}>
        {showAvatars && !me && <PeerAvatar name={peerName} size={38} />}
        {body}
        {showAvatars && me && taAvatarNode}
      </div>
    );
  }

  /** 语音气泡：v4.9.100 机主令「有的语音气泡有问题，没有跟机主的一样」——
   *  微信分支换机主同款几何（42px 胶囊宽 65+2.25px/秒封顶 200；无波形条：我方 [时长→镜像喇叭]
   *  菱形贴右缘、对方 [喇叭→时长]；点气泡任意处播/停，播放中弧线闪烁）。
   *  短信分支 = 机主信息 App 同款：圆形播放钮 + 波形条 + 时长固定右侧（不再重复时长）。 */
  if (kind === 'voice') {
    const dur = Math.max(1, Math.round(ln.dur ?? 3));
    if (isWx) {
      return (
        <div className={rowCls}>
          {showAvatars && !me && <PeerAvatar name={peerName} size={38} />}
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? '暂停语音' : '播放语音'}
            className={`wx-voice-bubble relative flex h-[42px] shrink-0 select-none items-center gap-[8px] rounded-[4px] px-3 transition active:scale-[0.98] ${
              me ? 'justify-end' : 'justify-start'
            } ${
              bvis.override ? bvis.className : me ? 'bg-[#95EC69] text-black dark:bg-[#3EB575] dark:text-black' : 'bg-white text-black dark:bg-[#1E1E1E] dark:text-white'
            } ${bvis.override && bvis.tail === 'none' ? '' : me ? 'wx-voice-tail-right' : 'wx-voice-tail-left'}${playing ? ' wx-voice-playing' : ''}`}
            style={{ width: wxBubbleWidth(dur), ...(bvis.override ? bvis.style : undefined) }}
            data-testid="peek-chat-bubble-voice"
          >
            <span className="flex shrink-0 items-center gap-[8px]" data-testid="peek-wx-voice-inner">
              {me ? (
                <>
                  <WxDuration label={`${dur}″`} testId="peek-wx-voice-dur" />
                  <WxVoiceIcon playing={playing} mirrored />
                </>
              ) : (
                <>
                  <WxVoiceIcon playing={playing} />
                  <WxDuration label={`${dur}″`} testId="peek-wx-voice-dur" />
                </>
              )}
            </span>
          </button>
          {showAvatars && me && taAvatarNode}
        </div>
      );
    }
    /* 短信：机主信息 App im 同款 18px 圆角胶囊（我方 iOS 蓝 / 对方灰）——
     *  圆形播放钮 + 波形 + 时长右侧，不再双时长 */
    return (
      <div className={rowCls}>
        <span
          className={`relative flex h-[40px] shrink-0 select-none items-center gap-[5px] rounded-[18px] px-[6px] ${me ? 'bg-[#007AFF] text-white' : 'bg-muted text-foreground'}`}
          style={{ width: Math.min(240, Math.round(60 + dur * 3)) }}
          data-testid="peek-chat-bubble-voice"
        >
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? '暂停语音' : '播放语音'}
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition active:scale-90 ${me ? 'bg-white/25 text-white' : 'bg-[#007AFF] text-white'}`}
          >
            {playing ? (
              <Square className="h-[10px] w-[10px] fill-current" aria-hidden="true" />
            ) : (
              <Play className="h-[10px] w-[10px] translate-x-[1px] fill-current" aria-hidden="true" />
            )}
          </button>
          <span className="flex h-[18px] min-w-0 flex-1 items-center gap-[3px] overflow-hidden" aria-hidden="true">
            {waveBars.map((v, k) => (
              <span
                key={k}
                className="w-[2.5px] shrink-0 rounded-full bg-current transition-opacity duration-150"
                style={{ height: Math.round(4 + v * 14), opacity: playing ? 0.9 : 0.35 }}
              />
            ))}
          </span>
          <span className="shrink-0 pl-0.5 text-[13px] leading-none tabular-nums" data-testid="peek-wx-voice-dur">{dur}″</span>
        </span>
      </div>
    );
  }

  /** 文字气泡（微信 = 机主同款绿/白 + 尾巴三态；短信 = iMessage 蓝/灰 + 组尾弯钩尾巴） */
  const bubCls = isWx
    ? `relative inline-flex w-fit max-w-[76%] select-none whitespace-pre-wrap break-words box-border rounded-[5px] px-[14px] py-[10px] text-[16px] leading-[1.5] ${
        bvis.override ? bvis.className : me ? 'bg-[#95EC69] text-black dark:bg-[#3EB575] dark:text-black' : 'bg-white text-black dark:bg-[#1E1E1E] dark:text-white'
      }`
    : `relative inline-flex w-fit max-w-[76%] select-none whitespace-pre-wrap break-words box-border rounded-[16px] px-[14px] py-[10px] text-[15px] leading-[1.5] ${
        me ? 'bg-[#007AFF] text-white' : 'bg-muted text-foreground'
      }`;
  const bubStyle: CSSProperties | undefined = isWx
    ? bvis.override
      ? {
          /* im/ios 底部弯钩尾巴：尾巴侧底角收 4px（机主同款规格，盖掉装扮基角） */
          ...bvis.style,
          ...(bvis.tail === 'im' || bvis.tail === 'ios' ? { borderRadius: me ? '16px 16px 4px 16px' : '16px 16px 16px 4px' } : {}),
        }
      : undefined
    : /* 短信组尾：尾巴侧底角收 4px（机主 chat.tsx 同款 inline 圆角） */
      lastOfGroup
      ? { borderRadius: me ? '16px 16px 4px 16px' : '16px 16px 16px 4px' }
      : undefined;
  return (
    <div className={rowCls}>
      {showAvatars && !me && <PeerAvatar name={peerName} size={38} />}
      <p className={bubCls} style={bubStyle} data-testid={kind === 'text' ? 'peek-chat-bubble-text' : `peek-chat-bubble-${kind}`}>
        {/* 小尾巴（v4.9.96 与机主同款几何）：微信 native 菱形挂气泡顶部 top-[11px]±3px、
            古早 top-[10px]±4px（行容器 items-start 气泡顶=头像顶，多行气泡尾巴恒在
            头像侧上方同一位置）；im/ios 剪影挂底角不变；短信 = 组尾弯钩剪影不动 */}
        {isWx ? (
          <>
            {bvis.override && (bvis.tail === 'im' || bvis.tail === 'ios') ? (
              <span
                aria-hidden="true"
                className={`absolute bottom-0 ${me ? '-right-[6px]' : '-left-[6px]'} h-[18px] w-[14px]${bvis.tailClass ? ` ${bvis.tailClass}` : ''}`}
                style={{ clipPath: me ? TAIL_CLIP_RIGHT : TAIL_CLIP_LEFT, ...(bvis.tailColor ? { backgroundColor: bvis.tailColor } : {}) }}
              />
            ) : null}
            {!bvis.override ? (
              <span
                aria-hidden="true"
                data-testid="peek-wx-tail"
                className={`absolute h-[8px] w-[8px] rotate-45 top-[11px] ${me ? '-right-[3px] bg-[#95EC69] dark:bg-[#3EB575]' : '-left-[3px] bg-white dark:bg-[#1E1E1E]'}`}
              />
            ) : bvis.tail === 'native' ? (
              <span
                aria-hidden="true"
                data-testid="peek-wx-tail"
                className={`absolute h-[8px] w-[8px] rotate-45 ${
                  retro
                    ? `top-[10px] ${me ? '-right-[4px]' : '-left-[4px]'}${bvis.tailClass ? ` ${bvis.tailClass}` : ''}`
                    : `top-[11px] ${me ? '-right-[3px]' : '-left-[3px]'} ${
                        bvis.tailColor
                          ? ''
                          : me
                            ? 'wx-bub-tail-mine bg-[#95EC69] dark:bg-[#3EB575]'
                            : 'wx-bub-tail-theirs bg-white dark:bg-[#1E1E1E]'
                      }`
                }`}
                style={bvis.tailColor && !bvis.tailClass ? { backgroundColor: bvis.tailColor } : undefined}
              />
            ) : null}
          </>
        ) : lastOfGroup ? (
          <span
            aria-hidden="true"
            className={`absolute bottom-0 ${me ? '-right-[6px]' : '-left-[6px]'} h-[18px] w-[14px] ${me ? 'bg-[#007AFF]' : 'bg-muted'}`}
            style={{ clipPath: me ? TAIL_CLIP_RIGHT : TAIL_CLIP_LEFT }}
          />
        ) : null}
        <span className="sr-only">{`${me ? charName : peerName}：`}</span>
        <InlineEmojiText app={isWx ? 'wx' : 'sms'} text={ln.text} imgSize={22} className="inline" />
      </p>
      {showAvatars && me && taAvatarNode}
    </div>
  );
}

// ============================================================================
// 给 TA 的亲友发消息的聊天页（微信 / 短信两套皮肤；TA 的消息靠右；
// v4.9.85：表情/语音/图片全能发——语音对面必察觉不是 TA（aware 徽章亮起））
// ============================================================================

export function PeekPeerChatPage({
  ctx,
  peer,
  initialLines,
  initialTime,
  scene,
  photos,
  styleCfg,
  onBack,
}: {
  ctx: PeekPageCtx;
  peer: PeekPeer;
  /** TA 手机里已存的记录（me=true 为 TA 发的） */
  initialLines: { me: boolean; text: string }[];
  initialTime?: string;
  scene: 'wx' | 'sms';
  /** 图片面板候选照片（TA 相册） */
  photos?: PeekComposerPhoto[];
  /** v4.9.90：微信皮肤时传 TA 的气泡装扮（与机主同款 bubbleVisual 渲染） */
  styleCfg?: BubbleStyleConfig;
  onBack: () => void;
}) {
  const { charName, ownerName } = ctx;
  const taAvatar = useTaAvatar(ctx.contact);
  /* v4.9.90 机主令「用TA的手机给别人发信息，退出微信再进消息没了」：会话落 kv——
   * 退出再进，发过的消息与对面的回复都还在（scene+联系人名定位；blob 语音/实拍图
   * 不落盘，重进后语音气泡用系统语音念转写、相册占位图按描述重建） */
  const persistKey = useMemo(
    () => ({ cid: ctx.contact.id, scene: scene === 'wx' ? 'wx' : 'sms', name: peer.name }),
    [ctx.contact.id, peer.name, scene],
  );
  const [lines, setLines] = useState<PeekChatTurn[]>(() => {
    const base = initialLines.map((l) => peekTurnOfLine(l));
    const saved = loadPeekPeerChat(persistKey.cid, persistKey.scene, persistKey.name);
    if (saved.length > 0) {
      return [...base, ...saved.map((t) => peekTurnOfLine({ me: t.me, text: t.text, kind: t.kind, dur: t.dur, amount: t.amount }))];
    }
    return base;
  });
  const persistNow = useCallback(
    (cur: PeekChatTurn[]) => {
      const serializable: PeekPersistTurn[] = cur.map((t) => ({
        me: t.me,
        text: t.text,
        kind: t.kind ?? 'text',
        ...(typeof t.dur === 'number' ? { dur: t.dur } : {}),
        ...(typeof t.amount === 'number' ? { amount: t.amount } : {}),
      }));
      savePeekPeerChat(persistKey.cid, persistKey.scene, persistKey.name, serializable);
    },
    [persistKey],
  );
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const [toastMsg, showToast] = useLiveToast();
  const listRef = useRef<HTMLDivElement | null>(null);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const busyRef = useRef(false);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [lines, typing]);

  const sendTurn = useCallback(
    (turn: PeekChatTurn) => {
      if (busyRef.current) return;
      const next = [...linesRef.current, turn];
      setLines(next);
      persistNow(next);
      setInput('');
      setTyping(true);
      busyRef.current = true;
      // v4.9.87 行动日志：替 TA 发的每条消息都记着（TA 在真实聊天里分得清哪些是自己发的）
      try {
        const kind = turn.kind ?? 'text';
        const via = scene === 'sms' ? '短信' : '微信';
        const act =
          kind === 'text' ? `发了一条消息：“${turn.text}”`
          : kind === 'voice' ? `发了一条${turn.dur ?? 3}秒语音`
          : kind === 'image' ? '发了一张照片'
          : kind === 'sticker' ? '发了一个表情包'
          : kind === 'location' ? `发了一个位置：${turn.text}`
          : kind === 'textcard' ? `发了一张文字图片：“${turn.text}”`
          : '';
        if (act) pushPeekAction(ctx.contact.id, `用TA的${via}给「${peer.name}」${act}`);
      } catch { /* 日志失败不阻塞聊天 */ }
      void (async () => {
        try {
          /* v4.9.90 机主令「让他们多条回复，3-20」：对面一次连发多条短消息，逐条上屏 */
          const reply = await peekLiveChat({ contact: ctx.contact, charName, ownerName }, peer, next, scene);
          if (reply.msgs.length > 0) {
            const turns = reply.msgs.flatMap((m) => peekTurnsFromText(false, m));
            setLines((cur) => {
              const merged = [...cur, ...turns];
              persistNow(merged);
              return merged;
            });
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : '消息好像没发出去');
        } finally {
          busyRef.current = false;
          setTyping(false);
        }
      })();
    },
    [charName, ctx.contact, ownerName, peer, persistNow, scene, showToast],
  );

  const isWx = scene === 'wx';
  const taAvatarNode = taAvatar ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={taAvatar} alt={charName} className="h-[34px] w-[34px] shrink-0 rounded-full object-cover" />
  ) : (
    <DefaultAvatar size={34} />
  );

  /* v4.9.91 机主令「换了主题的UI也要一样」：微信皮肤时根底随 TA 的装扮走
   *  （液态/iOS = lg-root 液态底；古早 = rt-chat-bg 纸感底；默认 = 微信灰） */
  const bubbleKind = (styleCfg?.wx.kind ?? 'default') as 'default' | 'rainbow' | 'frosted' | 'liquid' | 'retro' | 'ios';
  return (
    <div
      data-liquid-theme={isWx && (bubbleKind === 'liquid' || bubbleKind === 'ios') ? 'true' : 'false'}
      data-rt-theme={isWx && bubbleKind === 'retro' ? 'true' : 'false'}
      className={`peek-page-in relative flex h-full w-full flex-col overflow-hidden ${
        isWx
          ? bubbleKind === 'retro'
            ? 'rt-chat-bg text-black dark:text-white'
            : bubbleKind === 'liquid' || bubbleKind === 'ios'
              ? 'lg-root text-black dark:text-white'
              : 'bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white'
          : 'bg-[#F2F2F7] text-black dark:bg-black dark:text-white'
      }`}
      data-testid="peek-peer-chat"
    >
      <IOSNavBar
        inline
        title={peer.name}
        left={<BackToHome className="static!" onClick={onBack} />}
      />
      {/* v4.9.90 机主令「对面好像察觉到，这不是X本人在用手机——这个提示删除」：
          横幅退役；对面的起疑只体现在回复内容里（疑惑/追问/试探的语气），不再出界面提示 */}
      <div ref={listRef} className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-3" aria-live="polite">
        {initialTime && <p className="pb-2 text-center text-[11px] text-black/40 dark:text-white/40">{initialTime}</p>}
        <div className="flex flex-col gap-3">
          {lines.map((ln, i) => (
            <PeekChatMsgBubble key={i} scene={scene} ln={ln} peerName={peer.name} taAvatarNode={taAvatarNode} charName={charName} styleCfg={styleCfg} i={i} />
          ))}
          {typing && (
            <div className={`flex ${isWx ? 'items-end gap-2 justify-start' : 'justify-start'}`}>
              {isWx && <PeerAvatar name={peer.name} size={34} />}
              <span
                className={`flex items-center gap-1.5 px-3.5 py-2.5 ${
                  isWx ? 'rounded-[10px] bg-white ring-1 ring-black/[0.04] dark:bg-[#2C2C2E]' : 'rounded-[18px] rounded-bl-[5px] bg-[#E9E9EB] dark:bg-[#26262A]'
                }`}
                aria-label="对方正在输入"
              >
                {[0, 1, 2].map((k) => (
                  <span
                    key={k}
                    aria-hidden="true"
                    className="h-1.5 w-1.5 animate-bounce rounded-full bg-black/40 dark:bg-white/50"
                    style={{ animationDelay: `${k * 0.15}s` }}
                  />
                ))}
              </span>
            </div>
          )}
        </div>
      </div>
      <PeekChatComposer
        scene={scene}
        value={input}
        onChange={setInput}
        onSend={(t) => sendTurn({ me: true, text: t, kind: 'text' })}
        onSendVoice={(v) =>
          sendTurn({
            me: true,
            text: v.transcript || `（${v.sec}秒语音）`,
            kind: 'voice',
            dur: v.sec,
            wave: v.wave,
            src: v.audioUrl || undefined,
          })
        }
        onSendImage={(caption, src) => sendTurn({ me: true, text: caption, kind: 'image', src })}
        onSendSticker={(s) => sendTurn({ me: true, text: s.meaning, kind: 'sticker', src: s.src })}
        photos={photos}
        busy={typing}
      />
      {toastMsg && <LiveToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 书籍阅读器（翻开 TA 书架上的一本书）
// ============================================================================

export function PeekBookReader({
  ctx,
  book,
  progressLine,
  onBack,
}: {
  ctx: PeekPageCtx;
  book: { title: string; author?: string; note?: string };
  /** 「TA 读到第 N 章」之类的进度文案 */
  progressLine?: string;
  onBack: () => void;
}) {
  const [data, setData] = useState<PeekBookData | null>(() =>
    kvGet<PeekBookData>(peekBookKey(ctx.contact.id, book.title)),
  );
  const [loading, setLoading] = useState(!data);
  const [error, setError] = useState('');
  const [chIdx, setChIdx] = useState(0);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  /** v4.9.86 机主令「翻到底继续生成下一章」：正在续写下一章 */
  const [extending, setExtending] = useState(false);
  const [toastMsg, showToast] = useLiveToast();

  const load = useCallback(
    async (force = false) => {
      setLoading(true);
      setError('');
      try {
        const d = await peekLiveBook({ contact: ctx.contact, charName: ctx.charName, ownerName: ctx.ownerName }, book, force);
        setData(d);
        setChIdx(0);
      } catch (err) {
        setError(err instanceof Error ? err.message : '翻开失败');
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book.title],
  );

  useEffect(() => {
    if (!data) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [chIdx]);

  /** 续写下一章（接着已读章节生成，成功后追加进缓存并直接翻过去） */
  const extendNext = useCallback(async () => {
    if (!data || extending) return;
    setExtending(true);
    try {
      const ch = await peekLiveBookNext(
        { contact: ctx.contact, charName: ctx.charName, ownerName: ctx.ownerName },
        { title: book.title, author: data.author || book.author },
        data.chapters,
      );
      const next: PeekBookData = { ...data, chapters: [...data.chapters, ch] };
      setData(next);
      kvSet(peekBookKey(ctx.contact.id, book.title), next);
      setChIdx(next.chapters.length - 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '下一章没写出来，再试一次');
    } finally {
      setExtending(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.title, ctx.contact.id, data, extending]);

  const chapters = data?.chapters ?? [];
  const cur = chapters[chIdx];
  const last = chIdx >= chapters.length - 1;

  return (
    <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#f6efe3] text-[#3a3428] dark:bg-[#1d1a15] dark:text-[#d8d2c4]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-1 px-3 pb-1 pt-[54px]">
        <button
          type="button"
          aria-label="返回"
          onClick={onBack}
          data-testid="peek-book-back"
          className="-ml-1 flex h-10 w-10 items-center justify-center rounded-full transition active:scale-90"
        >
          <ChevronLeft className="h-[23px] w-[23px]" strokeWidth={2.2} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-[15px] font-semibold">{book.title}</p>
          {data?.author && <p className="truncate text-[11px] opacity-60">{data.author} 著</p>}
        </div>
        <button
          type="button"
          aria-label="重新生成这本书的内容"
          onClick={() => void load(true)}
          className="-mr-1 flex h-10 w-10 items-center justify-center rounded-full transition active:scale-90"
        >
          <RefreshCw className={`h-[18px] w-[18px] opacity-70 ${loading ? 'animate-spin' : ''}`} strokeWidth={2} />
        </button>
      </div>

      {/* 正文 */}
      <div ref={bodyRef} className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-6 pb-6" data-testid="peek-book-body">
        {loading ? (
          <div className="flex flex-col items-center gap-3 pt-24" aria-label="正在生成书的内容">
            <Loader2 className="h-7 w-7 animate-spin opacity-60" />
            <p className="text-[13.5px] opacity-70">正在翻开这本书…</p>
            <p className="text-[11.5px] opacity-45">第一次翻开要现排版，稍等一会儿</p>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center gap-3 pt-24">
            <AlertCircle className="h-7 w-7 opacity-60" />
            <p className="px-8 text-center text-[13px] opacity-70">{error}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="rounded-full bg-[#3a3428]/10 px-5 py-2 text-[13px] font-medium dark:bg-white/10"
            >
              再试一次
            </button>
          </div>
        ) : !chapters.length ? (
          <div className="flex flex-col items-center gap-3 pt-24">
            <BookOpen className="h-7 w-7 opacity-50" />
            <p className="text-[13.5px] opacity-60">这本书没翻开成功</p>
          </div>
        ) : (
          <article className="font-serif">
            {data?.intro && chIdx === 0 && (
              <p className="mb-5 rounded-xl bg-[#3a3428]/[0.05] px-4 py-3 text-center text-[12.5px] leading-relaxed opacity-75 dark:bg-white/[0.05]">
                {data.intro}
              </p>
            )}
            <h2 className="mb-5 text-center text-[19px] font-bold tracking-wide">{cur.title}</h2>
            <div className="flex flex-col gap-4">
              {cur.paras.map((p, i) => (
                <p key={i} className="text-justify text-[16.5px] leading-[1.95] tracking-[0.01em]">
                  {p}
                </p>
              ))}
            </div>
            {last && (
              <div className="mt-8 rounded-2xl border border-dashed border-[#3a3428]/20 px-4 py-3 text-center dark:border-white/15">
                <p className="text-[12px] opacity-70">TA 也刚读到这儿——点「继续读」接着往下写</p>
                {progressLine && <p className="mt-1 text-[11px] opacity-45">{progressLine}</p>}
              </div>
            )}
            {!last && (
              <p className="pt-8 text-center text-[12px] opacity-40">—— 未完，翻到下一章 ——</p>
            )}
          </article>
        )}
      </div>

      {/* 底部章节导航 */}
      {!loading && !error && chapters.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#3a3428]/10 px-5 pb-[max(14px,env(safe-area-inset-bottom))] pt-2.5 dark:border-white/10">
          <button
            type="button"
            aria-label="上一章"
            disabled={chIdx === 0}
            onClick={() => setChIdx((i) => Math.max(0, i - 1))}
            className="rounded-full bg-[#3a3428]/[0.07] px-4 py-2 text-[13px] font-medium transition active:scale-95 disabled:opacity-30 dark:bg-white/[0.07]"
          >
            上一章
          </button>
          <span className="text-[12px] tabular-nums opacity-60">
            第 {chIdx + 1} / {chapters.length} 章
          </span>
          <button
            type="button"
            aria-label={last ? '继续读下一章（现写现续）' : '下一章'}
            disabled={last ? extending : false}
            data-testid="peek-book-next"
            onClick={() => {
              if (!last) {
                setChIdx((i) => Math.min(chapters.length - 1, i + 1));
              } else {
                void extendNext();
              }
            }}
            className="rounded-full bg-[#b3894d] px-4 py-2 text-[13px] font-medium text-white transition active:scale-95 disabled:opacity-50"
          >
            {extending ? (
              <span className="flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                正在写下一页…
              </span>
            ) : last ? (
              '继续读'
            ) : (
              '下一章'
            )}
          </button>
        </div>
      )}
      {toastMsg && <LiveToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 通话内容卡（把一通电话展开成对话记录；详情页内嵌用）
// ============================================================================

export function PeekCallLogCard({
  ctx,
  peer,
  call,
}: {
  ctx: PeekPageCtx;
  peer: PeekPeer;
  call: { kind: 'miss' | 'in' | 'out'; when: string };
}) {
  const { charName, ownerName } = ctx;
  const [log, setLog] = useState<PeekCallLogData | null>(() =>
    kvGet<PeekCallLogData>(peekCallLogKey(ctx.contact.id, peer.name, call.when)),
  );
  const [loading, setLoading] = useState(!log);
  const [error, setError] = useState('');
  const triedRef = useRef(false);

  const load = useCallback(
    async (force = false) => {
      setLoading(true);
      setError('');
      try {
        const d = await peekLiveCallLog({ contact: ctx.contact, charName, ownerName }, peer, call, force);
        setLog(d);
      } catch (err) {
        setError(err instanceof Error ? err.message : '还原失败');
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [peer.name, call.when, call.kind],
  );

  useEffect(() => {
    if (!log && !triedRef.current) {
      triedRef.current = true;
      void load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="overflow-hidden rounded-[14px] bg-card ring-1 ring-border/60"
      data-testid="peek-call-log-card"
    >
      <div className="flex items-center gap-2 border-b border-border/50 bg-muted/40 px-3.5 py-2">
        <span className="text-[12px] font-semibold text-foreground">通话内容</span>
        {log?.dur && <span className="text-[11px] text-muted-foreground">· {log.dur}</span>}
        <span className="flex-1" />
        <button
          type="button"
          aria-label="换一段通话内容"
          onClick={() => void load(true)}
          className="flex items-center gap-1 rounded-full bg-foreground/[0.06] px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition active:scale-95"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} strokeWidth={2.2} />
          换内容
        </button>
      </div>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-7 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在还原这通电话聊了什么…
        </div>
      ) : error ? (
        <div className="flex flex-col items-center gap-2 px-4 py-6">
          <p className="text-center text-[12.5px] text-muted-foreground">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-full bg-foreground/[0.06] px-4 py-1.5 text-[12px] font-medium text-foreground"
          >
            再试一次
          </button>
        </div>
      ) : !log || log.lines.length === 0 ? (
        <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">这通电话没有留下内容</p>
      ) : (
        <div className="flex flex-col gap-2.5 px-3 py-3">
          {log.lines.map((ln, i) => (
            <div key={i} className={`flex ${ln.me ? 'justify-end' : 'justify-start'}`}>
              <p
                className={`max-w-[80%] whitespace-pre-wrap break-words rounded-[14px] px-3 py-1.5 text-[13.5px] leading-relaxed ${
                  ln.me
                    ? 'rounded-br-[4px] bg-[#95EC69] text-black dark:bg-[#2E7B4F] dark:text-white'
                    : 'rounded-bl-[4px] bg-muted text-foreground'
                }`}
              >
                <span className="sr-only">{ln.me ? `${charName}说：` : `${peer.name}说：`}</span>
                {ln.text}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** 供详情页等地复用的小按钮行（v4.9.85 机主令「下面再添加一个发消息按钮」：
 *  带文字标签的大胶囊钮——打电话（绿）/ 发消息（iOS 蓝）；hint 仅机主行/服务号行保留说明） */
export function PeekActionButtons({
  onCall,
  onMessage,
  hint,
}: {
  onCall: (() => void) | null;
  onMessage: (() => void) | null;
  hint?: ReactNode;
}) {
  const phoneGlyph = (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true">
      <path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24 11.36 11.36 0 0 0 3.57.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.36 11.36 0 0 0 .57 3.57 1 1 0 0 1-.25 1.02z" />
    </svg>
  );
  const msgGlyph = (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true">
      <path d="M12 3c5.5 0 10 3.58 10 8 0 4.42-4.5 8-10 8-1.13 0-2.22-.15-3.24-.44L4 21l1.62-3.94C4.02 15.75 2 13.1 2 11c0-4.42 4.5-8 10-8z" />
    </svg>
  );
  const act = (on: (() => void) | null, label: string, glyph: ReactNode, tone: string, testId: string) => {
    if (!on) return null;
    return (
      <button
        type="button"
        aria-label={label}
        onClick={on}
        data-testid={testId}
        className={`flex h-[46px] min-w-[118px] flex-1 items-center justify-center gap-2 rounded-full px-5 text-[15px] font-semibold text-white shadow-sm transition active:scale-95 ${tone}`}
      >
        {glyph}
        {label}
      </button>
    );
  };
  return (
    <div className="flex flex-col items-center gap-2.5 px-4 pt-4">
      <div className="flex w-full max-w-[300px] items-center justify-center gap-3">
        {act(onCall, '打电话', phoneGlyph, 'bg-[#34C759]', 'peek-detail-call')}
        {act(onMessage, '发消息', msgGlyph, 'bg-[#007AFF] dark:bg-[#0A84FF]', 'peek-detail-message')}
      </div>
      {hint && <p className="text-center text-[11px] leading-relaxed text-muted-foreground/70">{hint}</p>}
    </div>
  );
}
