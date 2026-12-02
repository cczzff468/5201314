import { NextRequest, NextResponse } from 'next/server';

/**
 * 语音 API · 文本转语音代理（POST /api/tts）
 * POST { config: { provider, baseUrl, apiKey, groupId?, model? }, voiceId: string, text: string, speed?: number }
 * 返回音频二进制（第三方服务商 = audio/mpeg；v83 内置 server 通道 = audio/wav）；失败返回
 * JSON { error }（中文文案，不回显 API Key）。客户端统一按 blob → Audio/dataURL 处理，两种格式均可直接播放。
 * 配置由前端「设置 › 语音 API」下发，保存后下一次请求即生效（无缓存、无重启）。
 *
 * v83：provider='server'（内置 SDK 零配置兜底）恢复——由 z-ai-web-dev-sdk（audio.tts.create）
 * 在服务端合成 wav（无需任何 apiKey）；本地 speechSynthesis 哑火与 AI 语音消息的零配置兜底
 * 重新可用。MiniMax / OpenAI 兼容 / Fish Audio 三个用户自配服务商行为不变。 */

import { fishaudioSynthesize, minimaxSynthesize, openaiSynthesize, type TtsProvider, type TtsUpstreamConfig } from '@/lib/server-tts';

export const runtime = 'nodejs';

const MAX_TEXT = 1000;
const PROVIDERS: TtsProvider[] = ['minimax', 'openai', 'fishaudio'];

/** v83 内置 'server' 通道的 SDK 声线 id（z-ai-web-dev-sdk /audio/tts 仅认这 7 个）；
 *  传入其它（第三方音色 / 内置声线 id）一律回落 tongtong */
const SERVER_SDK_VOICES: readonly string[] = ['tongtong', 'chuichui', 'xiaochen', 'jam', 'kazi', 'douji', 'luodo'];

/** v83：内置 'server' 通道合成（z-ai-web-dev-sdk，零配置）：非流式 wav（文本上限 1024 字符，
 *  入参已按 MAX_TEXT=1000 截断，此处再保险截一次）。注：上游 /audio/tts 实测仅支持
 *  wav / pcm（mp3 报 1214「不支持当前response_format值」），wav 有容器头、浏览器 Audio
 *  可直接播放，与客户端 blob → Audio/dataURL 的既有处理链完全兼容 */
async function serverSdkSynthesize(text: string, voiceId: string, speed: number): Promise<NextResponse> {
  const { default: ZAI } = await import('z-ai-web-dev-sdk');
  const zai = await ZAI.create();
  const voice = SERVER_SDK_VOICES.includes(voiceId) ? voiceId : 'tongtong';
  const resp = await zai.audio.tts.create({
    input: text.slice(0, 1024),
    voice,
    speed,
    response_format: 'wav',
    stream: false,
  });
  const buffer = await resp.arrayBuffer();
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'audio/wav',
      'Content-Length': String(buffer.byteLength),
      'Cache-Control': 'no-store',
    },
  });
}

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

  // ---- v83：内置 'server' 通道（z-ai-web-dev-sdk，零配置）——本地引擎哑火时的云端兜底
  //      与 AI 语音消息的零配置合成；无需 apiKey/baseUrl，空音色/SDK 不认识的音色一律回落 tongtong ----
  if (cfgRoot.provider === 'server') {
    try {
      return await serverSdkSynthesize(text, voiceId, speed);
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : '未知错误';
      return NextResponse.json({ error: `内置语音合成失败：${detail}` }, { status: 502 });
    }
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
