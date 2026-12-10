import { NextRequest, NextResponse } from 'next/server';

/**
 * POST { config: { provider, baseUrl, apiKey, groupId?, model? }, voiceId: string, text: string, speed?: number }
 * 返回音频二进制（audio/mpeg）；失败返回 JSON { error }（中文文案，不回显 API Key）。
 * 客户端统一按 blob → Audio/dataURL 处理。配置由前端「设置 › 语音 API」下发，保存后下一次请求即生效（无缓存、无重启）。
 *
 * v3.7（机主令「删除内置 z-ai-web-dev-sdk，语音 API 不管用就用文字语音」）：内置 'server'
 * 零配置通道已删除——未配置语音 API / 合成失败时前端回退「文字语音」（浏览器
 * speechSynthesis 实时朗读，见 ai-voice.ts），不再由 SDK 免费合成音频。
 * MiniMax / OpenAI 兼容 / Fish Audio 三个用户自配服务商行为不变。 */

import { fishaudioSynthesize, minimaxSynthesize, openaiSynthesize, type TtsProvider, type TtsUpstreamConfig } from '@/lib/server-tts';

export const runtime = 'nodejs';

const MAX_TEXT = 1000;
const PROVIDERS: TtsProvider[] = ['minimax', 'openai', 'fishaudio'];

/** 各服务商的程序安全默认音色（角色/全局都没配时的兜底）；fishaudio 留空 = 平台默认音色 */
export const SAFE_VOICE: Record<TtsProvider, string> = {
  minimax: 'female-shaonv',
  openai: 'alloy',
  fishaudio: '',
};

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体必须是合法的 JSON' }, { status: 400 });
  }
  const root = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const cfgRoot = typeof root.config === 'object' && root.config !== null ? (root.config as Record<string, unknown>) : {};

  const provider = PROVIDERS.includes(cfgRoot.provider as TtsProvider) ? (cfgRoot.provider as TtsProvider) : null;
  const text = typeof root.text === 'string' ? root.text.trim().slice(0, MAX_TEXT) : '';
  if (!text) {
    return NextResponse.json({ error: '缺少文本' }, { status: 400 });
  }
  const voiceId = typeof root.voiceId === 'string' ? root.voiceId.trim().slice(0, 200) : '';
  const speedRaw = typeof root.speed === 'number' && Number.isFinite(root.speed) ? root.speed : 1;
  const speed = Math.min(2, Math.max(0.5, speedRaw));

  // v3.7：内置 'server' 零配置通道已删除（机主令「删除内置 z-ai-web-dev-sdk」）——
  // 前端未配置语音 API 时不再走本代理，直接回退「文字语音」（speechSynthesis 实时朗读）
  if (cfgRoot.provider === 'server') {
    return NextResponse.json({ error: '内置语音通道已下线：请在设置 › 语音 API 配置服务商，未配置时将使用文字语音朗读' }, { status: 400 });
  }

  if (!provider) {
    return NextResponse.json({ error: '不支持的服务商' }, { status: 400 });
  }
  // Fish Audio 允许空音色（/v1/tts 不带 reference_id = 平台默认音色）；其余服务商必须带
  if (!voiceId && provider !== 'fishaudio') {
    return NextResponse.json({ error: '缺少音色' }, { status: 400 });
  }

  const cfg: TtsUpstreamConfig = {
    provider,
    baseUrl: typeof cfgRoot.baseUrl === 'string' ? cfgRoot.baseUrl : '',
    apiKey: typeof cfgRoot.apiKey === 'string' ? cfgRoot.apiKey : '',
    groupId: typeof cfgRoot.groupId === 'string' ? cfgRoot.groupId : '',
    model: typeof cfgRoot.model === 'string' ? cfgRoot.model : '',
  };
  const voice = voiceId || SAFE_VOICE[provider];

  try {
    const buffer =
      provider === 'minimax'
        ? await minimaxSynthesize(cfg, text, voice, speed)
        : provider === 'fishaudio'
          ? await fishaudioSynthesize(cfg, text, voice, speed)
          : await openaiSynthesize(cfg, text, voice, speed);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(buffer.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    // 安全：只透出错误文案，绝不打印 config/apiKey
    const detail = err instanceof Error && err.message ? err.message : '未知错误';
    return NextResponse.json({ error: detail }, { status: 502 });
  }
}
