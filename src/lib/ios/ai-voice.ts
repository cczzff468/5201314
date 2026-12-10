'use client';

import { scopedConvKey } from './accounts';

/**
 * AI 语音消息（AI 回复按频率用语音发送）+ AI 语音发送频率设置：
 *
 * 一、频率设置（按会话独立，localStorage 持久化；群聊成员跟随各自私聊的设置）：
 *   未设置任何档位时默认 = often 经常——未配置语音 API 时用「文字语音」
 *   （浏览器 speechSynthesis 实时朗读）照发语音条，用户显式选过「关闭」才不发
 *   off      关闭        —— AI 不发语音，只发文字
 *   always   每条都发语音 —— AI 的每一条消息都是语音
 *   often    经常        —— 文字消息每 3 条出 1 条语音
 *   sometimes 偶尔       —— 文字消息每 7 条出 1 条语音
 *   rarely   不经常      —— 文字消息每 12 条出 1 条语音
 *
 * 计数口径（B6 披露）：只数「可升级语音的纯文本消息」——红包/转账/表情包/图片等卡片与系统行
 * 不计入周期；TTS 清洗后为空的纯动作行（*...*）不判定不消耗计数
 *
 * 二、计数规则（每个角色独立计数；每个会话独立计数；每条消息独立判定）：
 *   - 计数器按 counterKey 隔离（单聊 = 会话键；群聊 = 「群会话键#角色 id」，群成员互不影响）；
 *   - 每条 AI 消息落盘前调用 decideAiVoiceMessage 判定一次：n = 本周期已发消息数（语音也算 1 条），
 *     n % N === 0 → 本条发语音且计数器重置为 1（语音本身即新周期第 1 条）；否则文字、n+1。
 *     于是第 1、N+1、2N+1…条是语音：经常=第 1/4/7 条，偶尔=第 1/8/15 条，不经常=第 1/13/25 条；
 *   - 一轮生成多条消息时逐条判定（不能只判第一条）；决策只在消息真正落盘时推进，
 *     流被拒绝/出错没有消息落盘就不消耗计数，因此无需回滚；
 *   - 切换角色/会话天然按 key 分别维护，无需手动重置。
 *
 * 三、v3.7 直发语音管线（机主令「AI 语音后台合成以后再发出来，直接发出来语音气泡
 *     + 删除内置 z-ai-web-dev-sdk，语音 API 不管用就用文字语音」）：
 *   - 命中语音频率 → 消息【直接以语音气泡形态落盘】（不再先发文字再升级——旧版
 *     「先文字后变语音」的闪变消失）：先落「文字语音」占位（url=''、synth='builtin'、
 *     localText=清洗后的朗读原文），点击即由 voice-player 按角色音色实时朗读出声；
 *   - 后台合成：配置了语音 API（MiniMax / OpenAI 兼容 / Fish Audio）时在后台调 /api/tts
 *     合成真实音频，成功后原地升级（url=音频 dataURL、synth='api'，重启后仍可播放；
 *     气泡本来就是语音形态，升级无视觉闪变）；未配置/失败/超时 → 保持文字语音形态，
 *     不再降级成文字消息（通知也直接按 [语音] 发，图文恒一致）；
 *   - 内置 SDK（z-ai-web-dev-sdk）零配置通道已删除（v3.7）。
 */

import { hashWaveBars } from './audio-utils';
import { isBuiltinVoiceId, BUILTIN_DEFAULT_FEMALE, BUILTIN_DEFAULT_MALE } from './builtin-voices';
import { cleanTextForTts, expressStyleTtsSpeed, isTtsConfigured, resolveVoiceForContact } from './tts-client';
import { getContact } from './contacts-store';
import { SAFE_VOICE_BY_PROVIDER, useSettings } from './store';

// ---------------- 频率设置 ----------------

export type AiVoiceFreq = 'off' | 'always' | 'often' | 'sometimes' | 'rarely';

export interface AiVoiceFreqOption {
  value: AiVoiceFreq;
  label: string;
  desc: string;
}

export const AI_VOICE_FREQ_OPTIONS: readonly AiVoiceFreqOption[] = [
  { value: 'off', label: '关闭', desc: 'AI 不发语音，只发文字' },
  { value: 'always', label: '每条都发语音', desc: 'AI 的每一条消息都用语音发送' },
  { value: 'often', label: '经常', desc: '文字消息每 3 条出 1 条语音' },
  { value: 'sometimes', label: '偶尔', desc: '文字消息每 7 条出 1 条语音' },
  { value: 'rarely', label: '不经常', desc: '文字消息每 12 条出 1 条语音' },
];

/** 非关闭/每条档位对应的频率倍数（每 N 条消息中 1 条语音） */
const FREQ_EVERY: Record<Exclude<AiVoiceFreq, 'off' | 'always'>, number> = {
  often: 3,
  sometimes: 7,
  rarely: 12,
};

const FREQ_STORE_KEY = 'ai-voice-freq';
const COUNTER_STORE_KEY = 'ai-voice-counters';

export function normalizeAiVoiceFreq(v: unknown): AiVoiceFreq {
  return v === 'always' || v === 'often' || v === 'sometimes' || v === 'rarely' || v === 'off' ? v : 'often';
}

function loadFreqMap(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(FREQ_STORE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** 读取某会话的 AI 语音频率（未设置时默认『经常』——未配置语音 API 也照发文字语音条；freqKey 按账号作用域） */
export function getAiVoiceFreq(freqKey: string): AiVoiceFreq {
  return normalizeAiVoiceFreq(loadFreqMap()[scopedConvKey(freqKey)]);
}

/** 保存某会话的 AI 语音频率（localStorage 持久化，按 freqKey+账号隔离） */
export function saveAiVoiceFreq(freqKey: string, freq: AiVoiceFreq): void {
  if (typeof window === 'undefined') return;
  const k = scopedConvKey(freqKey);
  const map = loadFreqMap();
  if (freq === 'off') map[k] = 'off'; // 显式关闭也要落盘：与「从未设置」区分（未设置=默认发语音，off=用户明确关闭）
  else map[k] = freq;
  try {
    window.localStorage.setItem(FREQ_STORE_KEY, JSON.stringify(map));
  } catch {
    // 持久化失败忽略（本次会话内存态仍生效）
  }
}

/** 频率档位的展示名（入口行摘要用） */
export function aiVoiceFreqLabel(freq: AiVoiceFreq): string {
  return AI_VOICE_FREQ_OPTIONS.find((o) => o.value === freq)?.label ?? '关闭';
}

// ---------------- 计数器（按 counterKey 隔离） ----------------

function loadCounters(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(COUNTER_STORE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function saveCounters(map: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(COUNTER_STORE_KEY, JSON.stringify(map));
  } catch {
    // 持久化失败忽略
  }
}

/**
 * 决定「这一条」AI 消息发文字还是语音（每条消息独立调用一次）：
 * - 关闭 → 永远文字；
 * - 每条都发 → 永远语音；
 * - 经常/偶尔/不经常（每 N 条消息中 1 条语音）→ n % N === 0 → 本条语音且计数器重置为 1
 *   （语音本身算新周期第 1 条），否则文字且 n+1；第 1、N+1、2N+1… 条是语音。
 */
export function decideAiVoiceMessage(freqKey: string, counterKey: string = freqKey): boolean {
  const freq = getAiVoiceFreq(freqKey);
  if (freq === 'off') return false;
  if (freq === 'always') return true;
  const every = FREQ_EVERY[freq];
  const ck = scopedConvKey(counterKey);
  const map = loadCounters();
  const n = map[ck] ?? 0;
  const speak = n % every === 0;
  map[ck] = speak ? 1 : n + 1;
  saveCounters(map);
  return speak;
}

// ---------------- AI 语音（v3.7 直发管线） ----------------

/** AI 语音消息数据（落库时展开进消息的 voice 字段） */
export interface AiVoiceClip {
  /** 音频 dataURL（用户服务商合成）；'' = 文字语音（点击由 voice-player 实时朗读 localText） */
  url: string;
  /** 秒（≥1） */
  duration: number;
  /** 静态波形（0~1，22 根，文本哈希） */
  wave: number[];
  /** 清洗后的朗读原文（长按转文字直接用 / 文字语音点击朗读用） */
  localText: string;
  /** 'api' = 已存真实音频 dataURL；'builtin' = 文字语音（speechSynthesis 实时朗读） */
  synth?: 'builtin' | 'api';
}

/** 仿真朗读时长估算（约 4 字/秒，至少 1 秒）——与文字转语音消息同一公式 */
function estimateDuration(text: string): number {
  return Math.max(1, Math.round(text.length / 4));
}

function blobToDataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('音频编码失败'));
    reader.readAsDataURL(blob);
  });
}

/** 读音频元数据拿真实时长；超时/解析失败回退估算值 */
function readAudioDuration(url: string, fallback: number): Promise<number> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(v);
    };
    const timer = window.setTimeout(() => done(fallback), 3000);
    try {
      const audio = new Audio();
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => {
        const d = audio.duration;
        done(Number.isFinite(d) && d > 0 ? Math.max(1, Math.ceil(d)) : fallback);
      };
      audio.onerror = () => done(fallback);
      audio.src = url;
    } catch {
      done(fallback);
    }
  });
}

/**
 * 解析「当前角色的音色」对应的 API voiceId（服务商合成用）：
 * 角色独立 voiceId → 全局默认 → 服务商安全默认；角色/全局都没设时按联系人性别给内置默认声线；
 * 服务商 API 不认识内置声线 id（builtin:…）→ 替换为该服务商安全默认音色。
 */
export async function resolveAiVoiceIdForApi(contactId: string | null | undefined): Promise<string> {
  const cfg = useSettings.getState().ttsConfig;
  const rv = await resolveVoiceForContact(contactId ?? null);
  let voiceId = rv.voiceId;
  if (rv.source === 'builtin' && rv.gender) {
    voiceId = rv.gender === 'male' ? BUILTIN_DEFAULT_MALE : BUILTIN_DEFAULT_FEMALE;
  }
  if (cfg.provider !== 'builtin' && isBuiltinVoiceId(voiceId)) {
    voiceId = SAFE_VOICE_BY_PROVIDER[cfg.provider] ?? voiceId;
  }
  return voiceId;
}

/**
 * 构造「文字语音」片段（v3.7 直发管线的初始形态）：
 * url='' + synth='builtin' + localText=清洗后的朗读原文——消息直接以语音气泡落盘，
 * 点击由 voice-player 按角色音色（浏览器 speechSynthesis / 用户语音 API）实时朗读出声。
 * 这是未配置语音 API / API 失败时的最终形态（不再降级为文字消息）。
 * TTS 清洗后为空（纯 *动作描写* 行）返回 null——调用方跳过语音判定。
 */
export function buildTextVoiceClip(text: string): AiVoiceClip | null {
  const cleaned = cleanTextForTts(text ?? '').slice(0, 400);
  if (!cleaned) return null;
  return {
    url: '',
    duration: estimateDuration(cleaned),
    wave: hashWaveBars(cleaned, 22),
    localText: cleaned,
    synth: 'builtin',
  };
}

/**
 * 后台升级真实音频（v3.7）：消息已按语音气泡落盘后调用——
 * 配置了语音 API（MiniMax / OpenAI 兼容 / Fish Audio）才发起；成功后回调 apply(clip)
 * （url=真实音频 dataURL、synth='api'，各端原地 patch 消息的 voice 字段）；
 * 未配置 / 失败 / 超时（默认 15s）静默保持文字语音形态（不回滚、不降级文字、不提示）。
 * 返回 Promise 仅为可 await（一般调用方 fire-and-forget）。
 */
export function upgradeVoiceInBackground(opts: {
  text: string;
  contactId: string | null | undefined;
  /** 合成成功：原地升级已落盘语音消息（url/duration/synth='api'） */
  apply: (clip: AiVoiceClip) => void;
  /** 合成等待超时毫秒（默认 15000；超时视为失败，保持文字语音） */
  timeoutMs?: number;
}): Promise<void> {
  const cleaned = cleanTextForTts(opts.text ?? '').slice(0, 400);
  if (!cleaned) return Promise.resolve();
  const cfg = useSettings.getState().ttsConfig;
  // 未配置语音 API / 显式选内置引擎：保持文字语音（speechSynthesis 实时朗读）——零请求零成本
  if (cfg.provider === 'builtin' || !isTtsConfigured(cfg)) return Promise.resolve();
  const wave = hashWaveBars(cleaned, 22);
  const timeoutMs = opts.timeoutMs ?? 15000;
  return (async () => {
    try {
      const voiceId = await resolveAiVoiceIdForApi(opts.contactId ?? null);
      const speed = opts.contactId
        ? expressStyleTtsSpeed((await getContact(opts.contactId).catch(() => null))?.expressStyle)
        : 1;
      const clip = await Promise.race([
        (async () => {
          const res = await fetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ config: cfg, voiceId, text: cleaned, speed }),
          });
          if (!res.ok) return null;
          const blob = await res.blob();
          if (!blob || blob.size === 0) return null;
          const url = await blobToDataURL(blob);
          const duration = await readAudioDuration(url, estimateDuration(cleaned));
          return { url, duration, wave, localText: cleaned, synth: 'api' as const } satisfies AiVoiceClip;
        })(),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs)),
      ]);
      if (clip) opts.apply(clip);
    } catch {
      /* 失败静默：保持文字语音形态（点击仍可实时朗读出声） */
    }
  })();
}
