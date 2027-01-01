'use client';

import { create } from 'zustand';
import { setNativeStatusBarMode, type StatusBarMode } from './native-shell';
import {
  readSplashTheme,
  writeSplashThemeSync,
  writeSplashThemeCookie,
  type CoveSplashTheme,
} from './splash-theme';
import { startKeepAlive, stopKeepAlive } from './keepalive';
import {
  DEFAULT_BUBBLE_STYLE,
  defaultIosChatVerConfig,
  normalizeBubbleSchemes,
  normalizeBubbleStyle,
  normalizeIosChatVerConfig,
  type BubbleAppId,
  type BubbleScheme,
  type BubbleStyleConfig,
  type BubbleTheme,
  type IosChatVer,
  type IosChatVerConfig,
} from './bubble-style';
import {
  defaultLiquidSkinConfig,
  normalizeLiquidSkinConfig,
  type LiquidSkinConfig,
  type LiquidSkinSettings,
} from './liquid-skin';
import {
  defaultChatDecorConfig,
  normalizeChatDecorConfig,
  type ChatDecorConfig,
  type ChatDecorSettings,
  type DecorAppId,
} from './chat-decor';
import {
  defaultCustomCss,
  normalizeCustomCss,
  type CustomCssConfig,
  type CustomCssScheme,
  type CustomCssScope,
} from './custom-css';
import { useSyncExternalStore, useMemo, useState, useEffect, type CSSProperties } from 'react';
import { localDB } from './db';
import { decryptValue } from './secure-store';
import { encryptSecret, decryptSecret, isEncrypted } from './secret-box';
import { clearAllChatCooldowns } from '../chat-errors';
// v1.9.21 吃醋锁网页降级：openApp/switchToApp 拦截被冻结的网页 App（web-app-lock 零运行时依赖，无循环引用）
import { blockWebAppOpen } from './web-app-lock';
import type { CustomSkinEntry, CustomSkinAnchors } from './ball-skins';
// v6.6 聊天界面锁定：聊天锁活跃时按返回/切 App/熄屏都被拦回（仅静态依赖 chat-lock，
// 其 store 引用全部动态 import——无环，与 web-app-lock 同款约束）
import { attemptLeaveChat } from './chat-lock';
// v4.5.0 虚拟返回栈：主屏↔App 全局层入栈/整组清栈（模拟页面跟随系统返回键逐级后退）
import { pushScreen, pruneVirtualStack } from './virtual-back';
import type { AddressMode } from '../contacts';

// ---------------- 密文落库边界（B1：API Key AES-GCM 加密存储） ----------------

/** 加密覆盖清单（含 apiKey 的全部 settings 记录，共 8 条）：
 *  apiConfig / apiPresets / visionConfig / visionPresets /
 *  ttsConfig（顶层字段 + accounts 三个分服务商槽位各含 apiKey）/ sttConfig /
 *  imgGenConfig / imgGenPresets。
 *  写入：整条记录 JSON 序列化 → secret-box AES-GCM 加密 → `enc:v1:<iv>:<cipher>`
 *  密文字符串存 IndexedDB settings.value；内存 store 状态始终明文，业务读取点零改动。 */
async function putSecretRecord(recordKey: string, value: unknown): Promise<void> {
  const enc = await encryptSecret(JSON.stringify(value));
  await localDB.put('settings', { key: recordKey, value: enc });
}

/** 读取一条可能是三种历史形态之一的 settings 记录：
 *  - 新版：`enc:v1:` 密文字符串 → 解密 + JSON.parse（legacy=false，终态）；
 *  - 旧版一：secure-store 密文信封对象 { __enc, iv, ct } → 仍用旧密钥解出（legacy=true，
 *    跨版本兼容防丢 Key，load() 会自愈回写为 enc:v1）；
 *  - 旧版二：明文对象/数组（更早版本数据）→ 原样（legacy=true，同样自愈）。
 *  返回 legacy=true 表示「记录存在但还不是 enc:v1 形态」：含非空 apiKey 的记录会在
 *  load() 里立即重新加密回写。 */
async function readSecretRecord<T>(raw: unknown): Promise<{ value: T | null; legacy: boolean }> {
  if (typeof raw === 'string') {
    if (!isEncrypted(raw)) return { value: null, legacy: false }; // 未知字符串 → 按无记录处理
    try {
      const plain = await decryptSecret(raw);
      return { value: JSON.parse(plain) as T, legacy: false };
    } catch {
      // 密文损坏/种子被清：decryptSecret 原样退回密文串，JSON.parse 必失败 → 视为无配置（用户重填即可）
      return { value: null, legacy: false };
    }
  }
  if (raw && typeof raw === 'object' && '__enc' in (raw as Record<string, unknown>)) {
    // 旧版 secure-store 信封：老密钥解出（解不开返回 null → 上层回默认值）
    const dec = await decryptValue<T>(raw);
    return { value: dec, legacy: true };
  }
  // 旧版明文对象（首次升级）：原样返回并标记 legacy，下次任意一次状态写入即变密文
  return { value: (raw ?? null) as T | null, legacy: raw != null };
}

// ---------------- 类型 ----------------

export type ThemeMode = 'light' | 'dark' | 'auto';
export type ResolvedTheme = 'light' | 'dark';

export interface ApiConfig {
  /** OpenAI 兼容的 chat/completions 完整地址（或以 /v1 结尾的基地址） */
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 0 - 2 */
  temperature: number;
  maxTokens: number;
}

export interface ApiPreset {
  id: string;
  name: string;
  config: ApiConfig;
}

/** 备用渠道（多渠道故障转移）：主渠道请求失败（连接不上/鉴权失败/限流等）且本轮还没有任何
 *  已投递内容时，自动按顺序改用备用渠道重发。每个备用渠道只需地址/Key/模型三项
 *（温度与最大 Token 继承主渠道）；留空地址/模型的项在故障转移时直接跳过。 */
export interface ApiFallback {
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** 识图模型配置：与聊天模型（ApiConfig）完全独立、互不覆盖，只负责「看图」，不负责回复
 *  ——聊天发图时先用它把图片转成文字描述，再交给聊天模型生成最终回复；未配置（baseUrl 空）时不影响文字聊天 */
export interface VisionConfig {
  /** OpenAI 兼容的 chat/completions 完整地址（或以 /v1 结尾的基地址） */
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface VisionPreset {
  id: string;
  name: string;
  config: VisionConfig;
}

/** 默认未配置：发图不触发识图，聊天行为与旧版完全一致 */
export const DEFAULT_VISION_CONFIG: VisionConfig = { baseUrl: '', apiKey: '', model: '' };

/** 复制对象并剔除一个 key（不修改原对象；联系人聊天 CSS 清除时用来删 chats 条目） */
function omitKey<T extends Record<string, unknown>>(obj: T, key: string): T {
  const { [key]: _drop, ...rest } = obj;
  return rest as T;
}

/** 图像生成（生图）配置：与聊天（apiConfig）/识图（visionConfig）完全独立、互不覆盖（含 Key，密文持久化）。
 *  负责把 AI 回复里的照片标签 / 用户手动触发生成图片，支持「锁脸」（角色参考图）保持人物一致。
 *  保存后下一次生成时现场读取 → 自动生效，无需重启 */
export interface ImgGenConfig {
  /** 自动生图总开关：开启后 AI 回复里出现 [照片:描述] 标签时自动生图；关闭后仅手动触发可用 */
  enabled: boolean;
  /** 请求方式：'proxy' = 服务端转发（推荐，避免跨域）；'direct' = 浏览器直连（需接口允许 CORS） */
  mode: 'proxy' | 'direct';
  /** OpenAI 兼容基地址（如 https://api.openai.com/v1）或完整 /images/generations 端点 */
  baseUrl: string;
  apiKey: string;
  /** 模型名（如 gpt-image-2 / flux-pro） */
  model: string;
  /** 尺寸（如 1024x1024 / auto） */
  size: string;
  /** 质量（auto / low / medium / high） */
  quality: string;
  /** 补充提示词（拼在每个生图提示词末尾，如风格要求） */
  extraPrompt: string;
  /** v4.9.3 内置提示词（机主令「把我发给你的生图提示词内置」）：开启时每个生图提示词
   *  自动携带写实随手拍正向 + 防 AI 味/防乱入负向；默认开（旧配置无此字段 = 开） */
  builtinPrompts: boolean;
  /** v4.9.4 机主令「添加内置提示词选项」：内置正向/负向提示词的自定义覆盖——非空时替代内置
   *  默认值拼装（设置›图像生成›内置提示词可查看/编辑/恢复默认）；空串 = 用内置默认 */
  builtinPositive: string;
  builtinNegative: string;
}

export interface ImgGenPreset {
  id: string;
  name: string;
  config: ImgGenConfig;
}

export const DEFAULT_IMGGEN_CONFIG: ImgGenConfig = {
  enabled: false,
  mode: 'proxy',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-image-2',
  size: '1024x1024',
  quality: 'auto',
  extraPrompt: '',
  builtinPrompts: true,
  builtinPositive: '',
  builtinNegative: '',
};

/** 语音 API（TTS）配置：与聊天 API（apiConfig）/识图 API（visionConfig）相互独立、互不覆盖。
 *  服务商支持 内置语音（免费、零配置）与 MiniMax / OpenAI 兼容 / Fish Audio；保存后下一次播放即生效（每次播放现场读取，无缓存无重启）
 *
 *  多服务商分槽（Task 29）：顶层字段始终是「当前激活服务商」的连接配置（运行时读取路径零改动），
 *  accounts 按服务商各存一份快照——切换服务商时快照当前、恢复目标，MiniMax 等已有配置互不覆盖。 */
export type TtsProviderKind = 'minimax' | 'openai' | 'fishaudio';

/** 单个服务商的连接配置快照（accounts 槽位；顶层字段=当前激活服务商的镜像） */
export interface TtsAccount {
  baseUrl: string;
  apiKey: string;
  /** MiniMax 专属 GroupId */
  groupId: string;
  model: string;
  /** 该服务商的全局默认音色（角色未设独立 voiceId 时用） */
  defaultVoiceId: string;
}

export interface TtsConfig {
  /** 'builtin' = 内置语音（浏览器本地引擎，男女声线免配置）；'minimax' = MiniMax（t2a_v2）；
   *  'openai' = OpenAI 兼容（/audio/speech）；'fishaudio' = Fish Audio（/v1/tts，reference_id 即音色） */
  provider: 'builtin' | TtsProviderKind;
  baseUrl: string;
  apiKey: string;
  /** MiniMax 专属：账户 GroupId（get_voice / t2a_v2 必填） */
  groupId: string;
  /** 模型名（如 speech-01-turbo / tts-1；Fish Audio 当前接口无需模型名，可留空） */
  model: string;
  /** 全局默认音色（角色未设独立 voiceId 时用；空 = 用服务商安全默认音色；Fish Audio 空 = 平台默认音色） */
  defaultVoiceId: string;
  /** 各服务商独立配置槽（切换服务商时快照/恢复；旧存档无此字段，首次切换时自动生成） */
  accounts?: Partial<Record<TtsProviderKind, TtsAccount>>;
}

export const DEFAULT_TTS_CONFIG: TtsConfig = {
  provider: 'builtin',
  baseUrl: 'https://api.minimax.chat',
  apiKey: '',
  groupId: '',
  model: 'speech-01-turbo',
  defaultVoiceId: '',
  accounts: {},
};

/** Fish Audio 官方 API 地址（首次切到 Fish Audio 时自动填入，可改） */
export const FISHAUDIO_DEFAULT_BASE_URL = 'https://fishaudio.org/v1';

/** Fish Audio 音色存储前缀：联系人/我的音色绑定 Fish Audio 音色时用
 *  `fishaudio:<音色ID>` 命名空间隔离（其他服务商读到带前缀的音色会忽略，避免拿 MiniMax 的音色 ID 去请求 Fish Audio） */
export const FISH_VOICE_PREFIX = 'fishaudio:';

/** 旧存档的 accounts 槽位净化：非对象返回空对象；每个槽位逐字段校验为字符串（脏数据丢弃回默认） */
function sanitizeTtsAccounts(raw: unknown): TtsConfig['accounts'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: NonNullable<TtsConfig['accounts']> = {};
  const src = raw as Record<string, unknown>;
  for (const kind of ['minimax', 'openai', 'fishaudio'] as const) {
    const slot = src[kind];
    if (!slot || typeof slot !== 'object' || Array.isArray(slot)) continue;
    const s = slot as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    out[kind] = {
      baseUrl: str(s.baseUrl),
      apiKey: str(s.apiKey),
      groupId: str(s.groupId),
      model: str(s.model),
      defaultVoiceId: str(s.defaultVoiceId),
    };
  }
  return out;
}

/** 各服务商的程序安全默认音色（角色/全局都没配时兑底；与服务端 /api/tts 保持一致）。
 *  fishaudio 留空：/v1/tts 不带 reference_id 时 Fish Audio 自动用平台默认音色，不报错 */
export const SAFE_VOICE_BY_PROVIDER: Record<TtsConfig['provider'], string> = {
  builtin: 'builtin:xiaoyue',
  minimax: 'female-shaonv',
  openai: 'alloy',
  fishaudio: '',
};

/** 语音识别（STT）配置：与 TTS 配置相互独立、互不覆盖。
 *  识别主通道 = Web Speech（浏览器原生实时识别，webSpeech 开关控制语音消息实时转写）；
 *  内置识别模型（z-ai ASR）已移除，provider 仅为兼容旧存储保留——服务端兜底只在 'openai' 配置后启用 */
export interface SttConfig {
  /** 旧字段（兼容保留）：'builtin' 已不再使用（等同未配置服务端）；'openai' = OpenAI 兼容服务商 */
  provider: 'builtin' | 'openai';
  /** OpenAI 兼容服务商地址（如 https://api.openai.com/v1） */
  baseUrl: string;
  apiKey: string;
  /** 识别模型名（OpenAI 兼容用；空 = 服务端默认 whisper-1） */
  model: string;
  /** 浏览器实时识别（Web Speech API）：录音按住期间实时转文字，「划到转文字」秒出结果、
   *  直发语音自动附带文字（AI 能读到语音内容）；关闭或浏览器不支持且未配置服务端兜底时，按语音占位处理 */
  webSpeech: boolean;
}

export const DEFAULT_STT_CONFIG: SttConfig = {
  provider: 'builtin',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'whisper-1',
  webSpeech: true,
};

export type PasscodeLength = 4 | 6;

export interface LockConfig {
  /** 是否启用锁屏界面（关闭后开机/电源键不再出现锁屏，直接进主屏幕） */
  lockScreen: boolean;
  /** 是否启用锁屏密码（关闭后锁屏仅需上滑解锁；仅在 lockScreen 开启时生效） */
  enabled: boolean;
  /** 密码（数字字符串，enabled=false 时为 ''） */
  code: string;
  /** 密码位数 */
  len: PasscodeLength;
}

export const DEFAULT_API_CONFIG: ApiConfig = {
  baseUrl: 'https://api.openai.com/v1/chat/completions',
  apiKey: '',
  model: 'gpt-4o-mini',
  temperature: 0.7,
  // v2.2：2048 → 20480（机主要求默认 token 抬高，配合回复条数下限收紧让 AI 有充足 token 空间多发消息）；
  // 用户仍可在 API 设置界面自行修改（maxTokens Input 控件）
  maxTokens: 20480,
};

/** 个人信息（设置根页个人卡片 + 锁屏「×××的iPhone」小组件共用） */
export interface Profile {
  name: string;
  tag: string;
  /** 头像 data URL（上传时已缩至 256px，控住体积） */
  avatar: string | null;
}

export const DEFAULT_PROFILE: Profile = { name: '', tag: 'Apple 账户、iCloud', avatar: null };

/** 锁屏壁纸持久化记录（锁屏壁纸与主屏幕完全独立） */
interface LockWallpaperRecord {
  preset?: string;
  customBlob?: Blob;
}

export interface WallpaperPreset {
  id: string;
  name: string;
  css: string;
  /** 浅色壁纸（状态栏文字用黑色） */
  light: boolean;
  /** 底色兜底：PNG 预设图片异步加载/解码前先铺纯色，避免锁屏/主屏透出下层内容闪现 */
  base: string;
}

/** 壁纸预设（第四十一轮首位更新：机主图五新「雾窗情书」——雨后车窗雨珠滑落 +
 *  雾面手写 Yes + "If only I were in your eye…"，冷灰白治愈系，默认主屏壁纸） */
export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  {
    id: 'fog-window',
    name: '雾窗情书',
    css: 'url(/wallpapers/fog-window.jpg?v=41) center / cover no-repeat',
    light: true,
    base: '#C1C8D3',
  },
  {
    id: 'shark-reef',
    name: '浅滩小鲨',
    css: 'url(/wallpapers/shark-reef.jpg) center / cover no-repeat',
    light: true,
    base: '#d8e0e6',
  },
  {
    id: 'snow-lyrics',
    name: '初雪情书',
    css: 'url(/wallpapers/snow-lyrics.jpg) center / cover no-repeat',
    light: true,
    base: '#d4d7df',
  },
  {
    id: 'dark-stream',
    name: '暗流',
    css: 'url(/wallpapers/dark-stream.png) center / cover no-repeat',
    light: false,
    base: '#0a0a0d',
  },
  {
    id: 'ink-marble',
    name: '墨纹',
    css: 'url(/wallpapers/ink-marble.png) center / cover no-repeat',
    light: false,
    base: '#141417',
  },
  {
    id: 'mist-mountain',
    name: '雾山',
    css: 'url(/wallpapers/mist-mountain.png) center / cover no-repeat',
    light: true,
    base: '#d9dade',
  },
  {
    id: 'graphite',
    name: '石墨黑',
    css: 'radial-gradient(120% 90% at 20% 0%, #2a2a2e 0%, #161618 45%, #050506 100%)',
    light: false,
    base: '#161618',
  },
  {
    id: 'dusk',
    name: '暮色灰',
    css: 'linear-gradient(180deg, #1b1b1f 0%, #33343b 52%, #5c5d66 100%)',
    light: false,
    base: '#1b1b1f',
  },
  {
    id: 'silver',
    name: '银白',
    css: 'linear-gradient(180deg, #fafafc 0%, #e3e3e9 55%, #b7b8c0 100%)',
    light: true,
    base: '#fafafc',
  },
  {
    id: 'mist',
    name: '晨雾',
    css: 'linear-gradient(180deg, #ececf1 0%, #c6c7cf 55%, #90919b 100%)',
    light: true,
    base: '#ececf1',
  },
];

// ---------------- 设置 Store ----------------

/** 主屏图标风格（本轮新增，主题页「图标样式」三选一）：
 *  real=真实图标（实体 PNG，无实体图的 App 保持磨砂线条）；
 *  glass=毛玻璃图标（全部磨砂玻璃底座 + 粗线条，忽略实体图）；
 *  liquid=液态透明（透明液态玻璃 + 高光亮边） */
export type IconStyle = 'real' | 'glass' | 'liquid';

/** 淘宝/美团商品图样式（第六十四轮）：
 *  cartoon=kawaii 卡通插画（默认，public/goods）；
 *  sketch=简笔画线稿（public/goods-sketch，黑白粗线稿，用户参考图风格）；
 *  emoji=Emoji 大字图（柔和马卡龙底色 + 品类 emoji，无图片请求） */
export type GoodsImgStyle = 'cartoon' | 'sketch' | 'emoji';

/** 电量百分比显示方式（v2.4.10）：
 *  outside=电池图标外部（数字+% 在图标左侧，默认/现行样式）；
 *  inside=电池图标内部（iOS 16+ 同款：纯填充块无描边，数字嵌在电池里、无 % 号）；
 *  none=不显示百分比（只显示电池图标）。
 * 持久化 settings.batteryPercent；状态栏电量实时跟随 */
export type BatteryPercentMode = 'outside' | 'inside' | 'none';
/** App 图标（第三十一轮：App 改名 Cove 可选图标 → 第四十一轮：机主换 3 号图 + 新增 5 号，
 *  五变体，第 3 号情书字标（机主原图）为【默认】）：
 *  '1'=云朵 C（原版） / '2'=弧 C 微笑 / '3'=情书字标（机主 Cove 字标设计稿） / '4'=小词灵
 *  / '5'=元气气泡（机主萌系对话气泡图）
 *  持久化 settings.appIcon（开屏动画/设置预览即时跟随）+ 同步服务器 AppConfig（PWA manifest 动态图标）
 *  + appIconChosen 标记（用户是否明确选择过——未选择且为旧默认时一次迁到新默认） */
export type AppIconId = '1' | '2' | '3' | '4' | '5';
export const APP_ICON_IDS: AppIconId[] = ['1', '2', '3', '4', '5'];
/** 开屏动画主题（第三十三轮三选一）：star=星空月夜（默认）/ mist=雾中远山 / moon=静月港湾；
 *  定义在 ./splash-theme（BootSplash 与设置页共用），此处 re-export 供消费方从 store 统一引入 */
export type { CoveSplashTheme } from './splash-theme';
/** 状态栏外观模式（第三十九轮）：transparent=透明融合 / hidden=完全隐藏；
 *  定义在 ./native-shell（桥层），此处 re-export 供设置页等从 store 统一引入 */
export type { StatusBarMode } from './native-shell';
/** App 显示名（第三十一轮改名） */
export const APP_DISPLAY_NAME = 'Cove';

interface SettingsState {
  theme: ThemeMode;
  /** 主屏图标风格（默认 real=真实图标；持久化 settings.iconStyle） */
  iconStyle: IconStyle;
  /** 淘宝/美团商品图样式（默认 cartoon=卡通插画；持久化 settings.goodsImgStyle，全站订单/商品/购物车图实时跟随） */
  goodsImgStyle: GoodsImgStyle;
  wallpaperPreset: string;
  /** 自定义壁纸的 ObjectURL（Blob 存 IndexedDB） */
  customWallpaperUrl: string | null;
  /** 锁屏壁纸预设（锁屏壁纸与主屏幕完全独立，各有各的预设/自定义） */
  lockWallpaperPreset: string;
  /** 锁屏自定义壁纸的 ObjectURL（Blob 存 IndexedDB） */
  lockCustomWallpaperUrl: string | null;
  apiConfig: ApiConfig;
  /** 用户自己保存的 API 预设 */
  apiPresets: ApiPreset[];
  /** 备用渠道列表（故障转移按序尝试；密文持久化） */
  apiFallbacks: ApiFallback[];
  /** 识图模型配置（与 apiConfig 互相独立、互不覆盖；密文持久化） */
  visionConfig: VisionConfig;
  /** 用户自己保存的识图模型预设 */
  visionPresets: VisionPreset[];
  /** 生图配置（与 apiConfig/visionConfig 互相独立；密文持久化） */
  imgGenConfig: ImgGenConfig;
  /** 用户自己保存的生图预设 */
  imgGenPresets: ImgGenPreset[];
  /** 锁屏密码配置（持久化） */
  lockConfig: LockConfig;
  /** 个人信息（头像/名字/标签，持久化） */
  profile: Profile;
  /** AI 对用户的称呼方式：用户已要求移除「AI 称呼方式」设置——昵称只是 App 显示昵称、
   *  名字才是真名，AI 统一用真实名字称呼（load 时固定回 'name'，历史存储的 'nickname' 不再生效）；
   *  【用户的称呼】人设注入保留，AI 仍知道昵称与真名同属一人 */
  addressMode: AddressMode;
  /** 语音 API（TTS）配置：与聊天/识图 API 相互独立（含 Key，密文持久化） */
  ttsConfig: TtsConfig;
  /** 语音识别（STT）配置：与 TTS 相互独立（含 Key，密文持久化） */
  sttConfig: SttConfig;
  /** 自定义 App 图标（AppId → ObjectURL，Blob 存 IndexedDB settings.customIcons） */
  customIcons: Record<string, string>;
  /** 全局字体（''=默认 iOS 系统字体；builtin:/custom: 前缀，应用逻辑见 lib/ios/fonts.ts） */
  appFontId: string;
  /** 全局字体大小倍率（1=标准；范围 0.9~1.45，globals.css 的 text-[Npx]/leading-[Npx] calc 规则只缩放文字，见 lib/ios/fonts.ts） */
  appFontScale: number;
  /** 顶部状态栏显示开关（Task 36）：false = 隐藏时间/信号/电量状态栏（灵动岛为硬件开孔保留） */
  statusBarVisible: boolean;
  /** 状态栏外观模式（第三十九轮新增 → 第四十轮收敛：机主定调「不管透明融合/完全隐藏
   *  都让网页里的状态栏显示出来」）：transparent=透明融合（推荐）/ hidden=完全隐藏——
   *  两模式下自绘状态栏均常驻渲染（透明浮层融入顶部，时间/电量/WiFi 永远在场）；
   *  v2.4.23+ APK 物理系统条两模式均隐藏（自绘是唯一状态栏，模式差异仅原生历史语义）；
   *  持久化 settings.statusBarMode + localStorage 首帧镜像 + 原生 SharedPreferences 三写，
   *  重启自动应用 */
  statusBarMode: StatusBarMode;
  /** 切换状态栏外观模式（即时持久化 + localStorage 镜像 + 原生桥切换物理系统条） */
  setStatusBarMode: (mode: StatusBarMode) => void;
  /** 灵动岛常驻开关：true = 顶部黑色胶囊灵动岛常驻显示；false = 隐藏基础胶囊，
   *  只显示 APP 灵动岛（音乐岛大/小窗、美团/淘宝配送岛、灵动岛通知卡、来电胶囊等）。
   *  与状态栏开关独立：关灵动岛不影响状态栏文字/图标 */
  islandPersistent: boolean;
  /** 电量百分比显示方式（v2.4.10）：outside=图标外部数字+%（默认/现行样式） /
   *  inside=图标内部数字（iOS 16+ 风格：纯填充块、数字嵌电池内、无 % 号） /
   *  none=不显示百分比（只有电池图标）；持久化 settings.batteryPercent */
  batteryPercent: BatteryPercentMode;
  /** App 图标（第四十轮：四选一——1 云朵C / 2 弧C微笑 / 3 情书字标 / 4 小词灵【默认】），
   *  持久化 settings.appIcon；开屏动画与设置预览/favicon 即时跟随；同时同步服务器
   *  （PWA manifest 动态返回所选图标）；APK 端另由原生 activity-alias 切换桌面图标 */
  appIcon: AppIconId;
  /** 切换 App 图标（即时持久化本地 + 异步同步服务器 manifest 图标 + appIconChosen 标记） */
  setAppIcon: (id: AppIconId) => void;
  /** 开屏动画主题三选一（第三十三轮）：star=星空月夜（默认）/ mist=霎中远山 /
   *  moon=雨落成诗（第三十四轮重做）/ chat=对话（第三十四轮新增）；
   *  持久化 settings.splashTheme + localStorage（BootSplash 首帧同步读） */
  splashTheme: CoveSplashTheme;
  /** 切换开屏动画主题（即时持久化：localStorage 同步写（下会冷启动首帧即生效）+ IndexedDB） */
  setSplashTheme: (t: CoveSplashTheme) => void;
  /** 记忆面板 UI 主题（v2.5.10 机主令「记忆面板双主题」）：normal=极简普通版 /
   *  starry=浪漫星空版（夜空渐变 + 星星闪烁动画 + 磨砂玻璃发光卡）；
   *  持久化 settings.memPanelTheme，重启自动应用上次选择 */
  memPanelTheme: 'normal' | 'starry';
  /** 切换记忆面板主题（立即持久化；面板实时生效无需刷新） */
  setMemPanelTheme: (t: 'normal' | 'starry') => void;
  /** 悬浮球样式（v4.9.10 选择胶囊；v4.9.12 删 3D 鲸鲸后六款）：whale=小鲸魦2D差分立绘桌宠
   *  （v4.9.8，默认）/ glass=3D 玻璃球 / blossom Claude / vampire Grok /
   *  starcat Gemini / dragon ChatGPT（机主上传立绘，scripts/make-char-skins.mjs 生成，
   *  单图但动作台词与鲸魦同一套）；持久化 settings.floatBallStyle，重启自动应用
   *  上次选择；历史 whale3d 取值自动迁移回 whale */
  floatBallStyle: 'whale' | 'glass' | 'blossom' | 'vampire' | 'starcat' | 'dragon' | 'custom';
  /** 切换悬浮球样式（立即持久化；三球同步实时生效；custom 需已上传自定义图，
   *  v4.9.14 机主令「添加自定义悬浮球样式，从手机上上传」） */
  setFloatBallStyle: (v: 'whale' | 'glass' | 'blossom' | 'vampire' | 'starcat' | 'dragon' | 'custom') => void;
  /** v4.9.15 语音助手球专属样式（机主令「语音助手悬浮球可以独自选择悬浮球样式」）：
   *  仅作用于语音助手球，不影响工具球/浏览器球的全局 floatBallStyle；取值同七款；
   *  持久化 settings.voiceBallStyle，重启自动应用；球上方胶囊只列玻璃球+四 AI 娘 */
  voiceBallStyle: 'whale' | 'glass' | 'blossom' | 'vampire' | 'starcat' | 'dragon' | 'custom';
  /** 切换语音助手球专属样式（立即持久化；只改语音球；custom 需已上传自定义图） */
  setVoiceBallStyle: (v: 'whale' | 'glass' | 'blossom' | 'vampire' | 'starcat' | 'dragon' | 'custom') => void;
  /** v4.9.17 机主令「语音助手球样式也能调大小和透明度」：语音助手球专属大小倍率
 *  （0.8~1.6，默认 1；仅作用于语音球皮肤层，不影响工具球/浏览器球的全局值；
 *  持久化 settings.voiceBallScale） */
  voiceBallScale: number;
  /** 设置语音助手球大小倍率（钳位 0.8~1.6；立即持久化，语音球皮肤实时缩放） */
  setVoiceBallScale: (v: number) => void;
  /** v4.9.17 语音助手球专属透明度（0.35~1，默认 1；持久化 settings.voiceBallOpacity） */
  voiceBallOpacity: number;
  /** 设置语音助手球透明度（钳位 0.35~1；立即持久化，语音球皮肤实时响应） */
  setVoiceBallOpacity: (v: number) => void;
  /** v4.9.14 自定义悬浮球样式：从手机相册上传的立绘（浏览器内泛洪去底 + 羽化 +
   *  高度归一 ≤566px，存 data URL + 宽高比；持久化 settings.floatBallCustom，
   *  重启自动找回——重启后仍是自定义球）
   *  v4.9.18 语义升级：这是「当前生效的那张」；全部上传过的都在 floatBallCustomList 样式库里 */
  floatBallCustom: { img: string; aspect: number; anchors?: CustomSkinAnchors } | null;
  /** 上传/替换自定义悬浮球样式（立即持久化；同时自动切换到 custom） */
  setFloatBallCustom: (img: string, aspect: number) => void;
  /** 删除自定义悬浮球样式（同时把样式切回 whale 小鲸鲸） */
  clearFloatBallCustom: () => void;
  /** v4.9.18 机主令「自定义样式上传一个保存一个，填写名字」——自定义样式库：
   *  每上传一张填写名字后作为独立条目永久保存（持久化 settings.floatBallCustomList），
   *  列表里每一张随时可再选用；选中 = 拷为当前生效 floatBallCustom */
  floatBallCustomList: CustomSkinEntry[];
  /** 上传入库（带名字）：同时设为当前生效样式；返回入库条目 */
  saveFloatBallCustom: (img: string, aspect: number, name: string, anchors?: CustomSkinAnchors) => CustomSkinEntry;
  /** 从样式库选用某条（拷为当前生效样式并切到 custom） */
  selectFloatBallCustom: (id: string) => void;
  /** 删除库里某条（若正是当前生效样式则一并清空并回 whale） */
  removeFloatBallCustom: (id: string) => void;
  /** 重命名库里某条 */
  renameFloatBallCustom: (id: string, name: string) => void;
  /** v4.9.21 眼位标定（自定义脸部动画重建）：更新库里某条的眼位标定
   *  （null = 清除回未标定）；若正是当前生效样式 → 同步进 floatBallCustom 即时生效 */
  setFloatBallCustomAnchors: (id: string, anchors: CustomSkinAnchors | null) => void;
  /** 悬浮球大小倍率（v4.9.11 悬浮助手：0.8~1.6，默认 1；作用于皮肤层，
   *  宿主拖拽/命中区不变，仅视觉缩放；三球同步；持久化 settings.floatBallScale） */
  floatBallScale: number;
  /** 设置悬浮球大小倍率（钳位 0.8~1.6；立即持久化，三球皮肤实时缩放） */
  setFloatBallScale: (v: number) => void;
  /** 悬浮球透明度（v4.9.11 悬浮助手：0.35~1，默认 1；作用于皮肤层视觉，
   *  上方样式胶囊/台词气泡保持清晰；三球同步；持久化 settings.floatBallOpacity） */
  floatBallOpacity: number;
  /** 设置悬浮球透明度（钳位 0.35~1；立即持久化，三球皮肤实时响应） */
  setFloatBallOpacity: (v: number) => void;
  /** v4.9.57 悬浮助手模式（机主令「悬浮助手弄一个开关可以关闭，还有只显示悬浮球不显示面板」）：
   *  full=完整（球+点击弹快捷面板，默认）/ ballOnly=只显示悬浮球（点击不弹面板）/
   *  off=完全关闭（球也不显示）；持久化 settings.floatAssistantMode，重启记忆 */
  floatAssistantMode: 'full' | 'ballOnly' | 'off';
  /** 切换悬浮助手模式（立即持久化，悬浮球层实时响应） */
  setFloatAssistantMode: (m: 'full' | 'ballOnly' | 'off') => void;
  /** 后台保活开关（v80）：开启后切到后台/锁屏时尽量保持网页运行——Worker 心跳 +
   *  无声音频双通道防节流/防冻结，AI 主动消息与后台接力轮询不中断（代价是略更耗电） */
  bgKeepAlive: boolean;
  /** 全局字重（400=标准；300/400/500/600，未显式设 font-weight 的文本生效） */
  appFontWeight: number;
  /** 聊天气泡装扮（第十八轮重构：微信/QQ 两 App 完全隔离，各持 { kind, mineColor, theirsColor }；
   * 样式不分侧，自定义色区分我的/TA的；持久化 settings.bubbleStyle，聊天实时跟随） */
  bubbleStyle: BubbleStyleConfig;
  /** 「我的气泡」收藏夹已命名方案（归属某个 App，应用时只覆盖该 App；持久化 settings.bubbleSchemes） */
  bubbleSchemes: BubbleScheme[];
  /** 液态玻璃主题皮肤自定义（本轮新增：顶栏名字区模式/分类标签文字/会话列表小组件；三 App 隔离；
   *  持久化 settings.liquidSkin，只在液态主题下生效） */
  liquidSkin: LiquidSkinConfig;
  /** v2.4.39 iOS 主题双版本（微信/QQ）：new = iMessage 风聊天页（默认），old = 聊天页回退
   *  该 App 原生界面（主界面铭件仍液态玻璃）；持久化 settings.iosChatVer */
  iosChatVer: IosChatVerConfig;
  /** 聊天输入框自定义（输入框占位文字 + 输入框上方快捷功能；微信/QQ 两 App 隔离，信息 App 不接入；
   *  持久化 settings.chatDecor，默认/液态两种界面主题下都生效） */
  chatDecor: ChatDecorConfig;
  /** 自定义 CSS（第六十五轮首建 · 第七十轮按联系人隔离）：global=全局所有界面 /
   *  chats=每个联系人一套聊天 CSS（key=app:联系人ID）/ offline=线下模式所有界面 /
   *  schemes=已命名方案收藏。持久化 settings.customCss */
  customCss: CustomCssConfig;
  loaded: boolean;

  /** 设置主屏图标风格（立即持久化；HomeScreen/多任务实时响应） */
  setIconStyle: (s: IconStyle) => void;
  /** 设置商品图样式（立即持久化；淘宝/美团全部图位实时响应） */
  setGoodsImgStyle: (s: GoodsImgStyle) => void;
  /** 设置聊天气泡装扮（立即持久化；微信/QQ 聊天气泡实时响应） */
  setBubbleStyle: (cfg: BubbleStyleConfig) => void;
  /** 设置 App 界面主题（第四十二轮：默认/液态玻璃；立即持久化，微信/QQ 页面铭件实时响应） */
  setBubbleTheme: (app: BubbleAppId, theme: BubbleTheme) => void;
  /** 替换「我的气泡」收藏夹列表（立即持久化） */
  setBubbleSchemes: (list: BubbleScheme[]) => void;
  /** 更新液态玻璃皮肤设置（patch 合并到对应 App；立即持久化，页面实时响应） */
  setLiquidSkin: (app: BubbleAppId, patch: Partial<LiquidSkinSettings>) => void;
  /** 设置 iOS 主题聊天界面版本（v2.4.39：new/old 双版本，仅 wx/qq 生效；立即持久化） */
  setIosChatVer: (app: BubbleAppId, ver: IosChatVer) => void;
  /** 更新聊天输入框自定义（patch 合并到对应 App；立即持久化，聊天页实时响应） */
  setChatDecor: (app: DecorAppId, patch: Partial<ChatDecorSettings>) => void;
  /** 应用/清除某个作用域的自定义 CSS（scope：'global'/'offline'/`chat:app:联系人ID`；
   *  css 传空串 = 清除；立即持久化，对应界面实时响应；第七十轮聊天作用域按联系人隔离） */
  setCustomCssActive: (scope: CustomCssScope, css: string) => void;
  /** 替换自定义 CSS 方案收藏列表（立即持久化） */
  setCustomCssSchemes: (list: CustomCssScheme[]) => void;

  load: () => Promise<void>;
  /** 锁屏总开关：关闭时同时停用密码并立即回到主屏幕 */
  setLockScreen: (on: boolean) => void;
  setTheme: (t: ThemeMode) => void;
  /** 设置全局字体（''=恢复默认）；立即持久化，UI 层随后调 applyAppFont() 实时生效 */
  setAppFont: (id: string) => void;
  /** 设置全局字体大小倍率；立即持久化，UI 层随后调 applyAppFontScale() 实时生效 */
  setAppFontScale: (scale: number) => void;
  /** 设置全局字重；立即持久化，UI 层随后调 applyAppFontWeight() 实时生效 */
  setAppFontWeight: (weight: number) => void;
  /** 顶部状态栏显示开关；立即持久化，PhoneShell/StatusBar 实时响应 */
  setStatusBarVisible: (v: boolean) => void;
  /** 电量百分比显示方式；立即持久化，状态栏电量实时响应 */
  setBatteryPercent: (m: BatteryPercentMode) => void;
  /** 灵动岛常驻开关；立即持久化，PhoneShell 实时响应（APP 灵动岛不受影响） */
  setIslandPersistent: (v: boolean) => void;
  /** 后台保活开关；立即持久化并启停 keepalive 双通道（Worker 心跳 + 无声音频） */
  setBgKeepAlive: (v: boolean) => void;
  setWallpaperPreset: (id: string) => void;
  setCustomWallpaper: (blob: Blob | null) => void;
  /** 设置锁屏壁纸预设（独立于主屏幕壁纸） */
  setLockWallpaperPreset: (id: string) => void;
  /** 设置锁屏自定义壁纸（null=移除自定义，回退到锁屏已选预设） */
  setLockCustomWallpaper: (blob: Blob | null) => void;
  updateApiConfig: (patch: Partial<ApiConfig>) => void;
  setApiPresets: (list: ApiPreset[]) => void;
  /** 设置备用渠道列表（故障转移；含 Key 密文持久化，保存即清聊天重试冷却） */
  setApiFallbacks: (list: ApiFallback[]) => void;
  /** 更新识图模型配置（立即持久化；聊天发送时现场读取 → 保存后自动生效，无需重启） */
  updateVisionConfig: (patch: Partial<VisionConfig>) => void;
  setVisionPresets: (list: VisionPreset[]) => void;
  /** 更新生图配置（立即持久化；生成时现场读取 → 保存后自动生效，无需重启） */
  updateImgGenConfig: (patch: Partial<ImgGenConfig>) => void;
  setImgGenPresets: (list: ImgGenPreset[]) => void;
  applyLockConfig: (cfg: LockConfig) => void;
  /** 更新个人信息（立即持久化） */
  setProfile: (patch: Partial<Profile>) => void;
  /** 设置 AI 称呼方式（无 UI 入口；保留接口兼容，状态恒为 'name'） */
  setAddressMode: (m: AddressMode) => void;
  /** 更新语音 API 配置（立即持久化；播放时现场读取 → 保存后自动生效，无需重启） */
  updateTtsConfig: (patch: Partial<TtsConfig>) => void;
  /** 切换语音服务商（Task 29）：快照当前连接配置进本家槽位 → 恢复目标槽位（首次切换填该家默认值）；
   *  MiniMax 等已有 Key/GroupId/模型/默认音色互不覆盖 */
  switchTtsProvider: (next: TtsConfig['provider']) => void;
  /** 更新语音识别（STT）配置（立即持久化；转文字时现场读取 → 保存后自动生效，无需重启） */
  updateSttConfig: (patch: Partial<SttConfig>) => void;
  /** 设置/移除某 App 的自定义图标（blob=null 恢复默认），同步持久化到 IndexedDB */
  setCustomIcon: (appId: AppId, blob: Blob | null) => void;
  /** 清空全部自定义图标（全部恢复默认） */
  resetAllCustomIcons: () => void;
}

export const useSettings = create<SettingsState>((set, get) => ({
  // 主题默认浅色（用户要求）；load 时无记录/一次性迁移后也回退到浅色
  theme: 'light',
  wallpaperPreset: 'fog-window',
  customWallpaperUrl: null,
  lockWallpaperPreset: 'snow-lyrics',
  lockCustomWallpaperUrl: null,
  apiConfig: { ...DEFAULT_API_CONFIG },
  apiPresets: [],
  apiFallbacks: [],
  visionConfig: { ...DEFAULT_VISION_CONFIG },
  visionPresets: [],
  imgGenConfig: { ...DEFAULT_IMGGEN_CONFIG },
  imgGenPresets: [],
  lockConfig: { lockScreen: true, enabled: false, code: '', len: 4 },
  profile: { ...DEFAULT_PROFILE },
  addressMode: 'name',
  ttsConfig: { ...DEFAULT_TTS_CONFIG },
  sttConfig: { ...DEFAULT_STT_CONFIG },
  customIcons: {},
  // 全局字体默认空 = 默认 iOS 系统字体（globals.css 的 body font-family 回退栈）
  appFontId: '',
  appFontScale: 1,
  appFontWeight: 400,
  statusBarVisible: true,
  statusBarMode: 'transparent',
  islandPersistent: true,
  // 电量百分比默认图标外部（升级用户的现行样式不变）
  batteryPercent: 'outside',
  appIcon: '3',
  splashTheme: 'star',
  memPanelTheme: 'normal',
  floatBallStyle: 'whale',
  voiceBallStyle: 'whale',
  voiceBallScale: 1,
  voiceBallOpacity: 1,
  floatBallCustom: null,
  // v4.9.18 自定义样式库（上传一个保存一个，填写名字；IndexedDB 持久化）
  floatBallCustomList: [],
  floatBallScale: 1,
  floatBallOpacity: 1,
  floatAssistantMode: 'full',
  bgKeepAlive: false,
  iconStyle: 'real',
  goodsImgStyle: 'cartoon',
  bubbleStyle: { wx: { ...DEFAULT_BUBBLE_STYLE.wx }, sms: { ...DEFAULT_BUBBLE_STYLE.sms } },
  bubbleSchemes: [],
  liquidSkin: defaultLiquidSkinConfig(),
  iosChatVer: defaultIosChatVerConfig(),
  chatDecor: defaultChatDecorConfig(),
  customCss: defaultCustomCss(),
  loaded: false,

  load: async () => {
    if (get().loaded) return;
    try {
      const [themeRec, wallpaperRec, lockWallpaperRec, apiRec, presetsRec, apiFallbacksRec, visionRec, visionPresetsRec, lockRec, profileRec, iconsRec, ttsRec, sttRec, imgGenRec, imgGenPresetsRec, fontRec, fontScaleRec, fontWeightRec, statusBarRec, statusBarModeRec, iconStyleRec, goodsImgStyleRec, themeResetRec, islandPersistentRec, bubbleStyleRec, bubbleSchemesRec, liquidSkinRec, iosChatVerRec, chatDecorRec, customCssRec, bgKeepAliveRec, batteryPercentRec, appIconRec, iconChosenRec, icon40Rec, icon41Rec, splashThemeRec, memPanelThemeRec, floatBallStyleRec, floatBallCustomRec, floatBallCustomListRec, voiceBallStyleRec, voiceBallScaleRec, voiceBallOpacityRec, floatBallScaleRec, floatBallOpacityRec, floatAssistantModeRec] = await Promise.all([
        localDB.get('settings', 'theme'),
        localDB.get('settings', 'wallpaper'),
        localDB.get('settings', 'lockWallpaper'),
        localDB.get('settings', 'apiConfig'),
        localDB.get('settings', 'apiPresets'),
        localDB.get('settings', 'apiFallbacks'),
        localDB.get('settings', 'visionConfig'),
        localDB.get('settings', 'visionPresets'),
        localDB.get('settings', 'lock'),
        localDB.get('settings', 'profile'),
        localDB.get('settings', 'customIcons'),
        localDB.get('settings', 'ttsConfig'),
        localDB.get('settings', 'sttConfig'),
        localDB.get('settings', 'imgGenConfig'),
        localDB.get('settings', 'imgGenPresets'),
        localDB.get('settings', 'appFontId'),
        localDB.get('settings', 'appFontScale'),
        localDB.get('settings', 'appFontWeight'),
        localDB.get('settings', 'statusBarVisible'),
        localDB.get('settings', 'statusBarMode'),
        localDB.get('settings', 'iconStyle'),
        localDB.get('settings', 'goodsImgStyle'),
        localDB.get('settings', 'themeDefaultLight'),
        localDB.get('settings', 'islandPersistent'),
        localDB.get('settings', 'bubbleStyle'),
        localDB.get('settings', 'bubbleSchemes'),
        localDB.get('settings', 'liquidSkin'),
        localDB.get('settings', 'iosChatVer'),
        localDB.get('settings', 'chatDecor'),
        localDB.get('settings', 'customCss'),
        localDB.get('settings', 'bgKeepAlive'),
        localDB.get('settings', 'batteryPercent'),
        localDB.get('settings', 'appIcon'),
        localDB.get('settings', 'appIconChosen'),
        localDB.get('settings', 'icon40'),
        localDB.get('settings', 'icon41'),
        localDB.get('settings', 'splashTheme'),
        localDB.get('settings', 'memPanelTheme'),
        localDB.get('settings', 'floatBallStyle'),
        localDB.get('settings', 'floatBallCustom'),
        localDB.get('settings', 'floatBallCustomList'),
        localDB.get('settings', 'voiceBallStyle'),
        localDB.get('settings', 'voiceBallScale'),
        localDB.get('settings', 'voiceBallOpacity'),
        localDB.get('settings', 'floatBallScale'),
        localDB.get('settings', 'floatBallOpacity'),
        localDB.get('settings', 'floatAssistantMode'),
      ]);

      // 性能：八个含敏感 Key 的字段并行解密（secret-box 的 PBKDF2 密钥进程内缓存只派生一次）——
      // 原先逐个 await 串行 ≈ 16 次异步，开机黑屏期的固定开销；保持单轮 Promise.all。
      // 迁移：三种历史形态（enc:v1 密文串 / secure-store 信封 / 明文）统一解出到内存明文；
      // legacy=true 的记录含非空 apiKey 时会在下方各分支立即自愈回写为 enc:v1 密文。
      const [apiRead, presetsRead, apiFallbacksRead, visionRead, visionPresetsRead, ttsRead, sttRead, imgGenRead, imgGenPresetsRead] = await Promise.all([
        readSecretRecord<Partial<ApiConfig>>(apiRec?.value),
        readSecretRecord<ApiPreset[]>(presetsRec?.value),
        readSecretRecord<ApiFallback[]>(apiFallbacksRec?.value),
        readSecretRecord<Partial<VisionConfig>>(visionRec?.value),
        readSecretRecord<VisionPreset[]>(visionPresetsRec?.value),
        readSecretRecord<Partial<TtsConfig>>(ttsRec?.value),
        readSecretRecord<Partial<SttConfig>>(sttRec?.value),
        readSecretRecord<Partial<ImgGenConfig>>(imgGenRec?.value),
        readSecretRecord<ImgGenPreset[]>(imgGenPresetsRec?.value),
      ]);

      // 图标风格：无记录/记录非法 → 'real'（真实图标）
      let iconStyle: IconStyle = 'real';
      const savedIconStyle = iconStyleRec?.value;
      if (savedIconStyle === 'glass' || savedIconStyle === 'liquid') iconStyle = savedIconStyle;

      // 商品图样式：无记录/记录非法 → 'cartoon'（kawaii 卡通插画）
      let goodsImgStyle: GoodsImgStyle = 'cartoon';
      if (goodsImgStyleRec?.value === 'sketch' || goodsImgStyleRec?.value === 'emoji') {
        goodsImgStyle = goodsImgStyleRec.value;
      }

      // 自定义 App 图标：{ AppId: Blob } → 为每个 Blob 建 ObjectURL
      let customIcons: Record<string, string> = {};
      if (iconsRec && typeof iconsRec.value === 'object' && iconsRec.value !== null) {
        for (const [k, v] of Object.entries(iconsRec.value as Record<string, unknown>)) {
          if (v instanceof Blob) customIcons[k] = URL.createObjectURL(v);
        }
      }

      let profile: Profile = { ...DEFAULT_PROFILE };
      if (profileRec && typeof profileRec.value === 'object' && profileRec.value !== null) {
        const v = profileRec.value as Partial<Profile>;
        profile = {
          name: typeof v.name === 'string' ? v.name : '',
          tag: typeof v.tag === 'string' ? v.tag : DEFAULT_PROFILE.tag,
          avatar:
            typeof v.avatar === 'string' && v.avatar.startsWith('data:image/') && v.avatar.length < 600_000
              ? v.avatar
              : null,
        };
      }

      let lockConfig: LockConfig = { lockScreen: true, enabled: false, code: '', len: 4 };
      if (lockRec && typeof lockRec.value === 'object' && lockRec.value !== null) {
        const v = lockRec.value as Partial<LockConfig>;
        lockConfig = {
          lockScreen: v.lockScreen !== false, // 旧记录无此字段 → 默认开启
          enabled: v.enabled === true,
          code: typeof v.code === 'string' ? v.code : '',
          len: v.len === 6 ? 6 : 4,
        };
      }

      // 主题默认浅色（用户要求）：无记录回退浅色；历史存储里的「深色」一次性重置为浅色
      //（否则用户之前测试时持久化的 dark 会让默认值改动不可见；重置后用户再手动切深色仍可保留）
      let theme: ThemeMode = 'light';
      if (themeRec && (themeRec.value === 'light' || themeRec.value === 'dark' || themeRec.value === 'auto')) {
        theme = themeRec.value;
      }
      const themeReset = !themeResetRec;
      if (themeReset && theme === 'dark') {
        theme = 'light';
        void localDB.put('settings', { key: 'theme', value: 'light' });
      }
      if (themeReset) void localDB.put('settings', { key: 'themeDefaultLight', value: true });

      let wallpaperPreset = 'fog-window';
      let customWallpaperUrl: string | null = null;
      if (wallpaperRec && typeof wallpaperRec.value === 'object' && wallpaperRec.value !== null) {
        const w = wallpaperRec.value as { preset?: unknown; customBlob?: unknown };
        if (w.customBlob instanceof Blob) {
          customWallpaperUrl = URL.createObjectURL(w.customBlob);
        } else if (typeof w.preset === 'string' && WALLPAPER_PRESETS.some((p) => p.id === w.preset)) {
          wallpaperPreset = w.preset;
        }
      }

      // 锁屏壁纸（完全独立，默认 snow-lyrics）：{ preset, customBlob } 同时记录，移除自定义后可回退到已选预设
      let lockWallpaperPreset = 'snow-lyrics';
      let lockCustomWallpaperUrl: string | null = null;
      if (lockWallpaperRec && typeof lockWallpaperRec.value === 'object' && lockWallpaperRec.value !== null) {
        const lw = lockWallpaperRec.value as LockWallpaperRecord;
        if (typeof lw.preset === 'string' && WALLPAPER_PRESETS.some((p) => p.id === lw.preset)) {
          lockWallpaperPreset = lw.preset;
        }
        if (lw.customBlob instanceof Blob) {
          lockCustomWallpaperUrl = URL.createObjectURL(lw.customBlob);
        }
      }

      // 第三十九轮一次性壁纸迁移（wp39 标记）：机主上传两张新图设为默认——
      // 主屏 → 浅滩小鲨（航拍浅滩小鲨鱼）/ 锁屏 → 初雪情书（雪景歌词）。存量设备的
      // IndexedDB 里已有旧默认（石墨黑）记录，改默认值对老记录无效——这里无标记时
      // 强制切换一次（仅「无自定义壁纸」时覆盖，上传过的自定义图原样保留），并把新
      // 预设值 + wp39 标记落库，之后重启不再介入（用户此后仍可自由改回任何预设）
      const wp39Rec = await localDB.get('settings', 'wp39');
      if (!wp39Rec) {
        if (!customWallpaperUrl) {
          wallpaperPreset = 'shark-reef';
          void localDB.put('settings', { key: 'wallpaper', value: { preset: 'shark-reef' } });
        }
        if (!lockCustomWallpaperUrl) {
          lockWallpaperPreset = 'snow-lyrics';
          void localDB.put('settings', { key: 'lockWallpaper', value: { preset: 'snow-lyrics' } });
        }
        void localDB.put('settings', { key: 'wp39', value: true });
      }

      // 第四十轮一次性主屏壁纸迁移（wp40 标记）：机主上传图三「雾窗情书」设为默认主屏。
      // 仅「无自定义壁纸 且 当前预设仍是上一轮默认 shark-reef」时切换（用户明确选过
      // 其它预设则尊重选择不覆盖）；锁屏壁纸不动（初雪情书维持）。标记落库后不再介入。
      const wp40Rec = await localDB.get('settings', 'wp40');
      if (!wp40Rec) {
        if (!customWallpaperUrl && wallpaperPreset === 'shark-reef') {
          wallpaperPreset = 'fog-window';
          void localDB.put('settings', { key: 'wallpaper', value: { preset: 'fog-window' } });
        }
        void localDB.put('settings', { key: 'wp40', value: true });
      }

      let apiConfig: ApiConfig = { ...DEFAULT_API_CONFIG };
      // 注意：新版记录 value 是 enc:v1 密文字符串（typeof 'string'），旧版是对象——守卫必须两种都放行
      if (apiRec && apiRec.value != null) {
        // 兼容：旧版明文 / 旧 secure-store 信封 / 新版 enc:v1 密文串都从这里解出
        const v = (apiRead.value ?? apiRec.value) as Partial<ApiConfig>;
        apiConfig = {
          baseUrl: typeof v.baseUrl === 'string' && v.baseUrl ? v.baseUrl : DEFAULT_API_CONFIG.baseUrl,
          apiKey: typeof v.apiKey === 'string' ? v.apiKey : '',
          model: typeof v.model === 'string' && v.model ? v.model : DEFAULT_API_CONFIG.model,
          temperature:
            typeof v.temperature === 'number' && v.temperature >= 0 && v.temperature <= 2
              ? v.temperature
              : DEFAULT_API_CONFIG.temperature,
          maxTokens: typeof v.maxTokens === 'number' ? v.maxTokens : DEFAULT_API_CONFIG.maxTokens,
        };
        // 自愈迁移（无专门迁移函数）：记录还不是 enc:v1 密文形态（旧明文 / 旧 secure-store 信封）
        // 且带非空 apiKey → 立即以 enc:v1 密文回写；无 key 的占位配置不动，避免无谓写放大。
        if (apiRead.legacy && typeof apiConfig.apiKey === 'string' && apiConfig.apiKey.length > 0) {
          void putSecretRecord('apiConfig', apiConfig).catch(() => undefined);
        }
      }

      let apiPresets: ApiPreset[] = [];
      if (presetsRec && presetsRec.value) {
        // 兼容：旧版明文数组 / 旧信封 / 新版 enc:v1 密文串
        const pv = presetsRead.value ?? presetsRec.value;
        if (Array.isArray(pv)) {
          apiPresets = pv.filter(
            (p): p is ApiPreset =>
              typeof p === 'object' &&
              p !== null &&
              typeof (p as ApiPreset).id === 'string' &&
              typeof (p as ApiPreset).name === 'string' &&
              typeof (p as ApiPreset).config === 'object'
          );
          // 旧版明文/旧信封含 apiKey 时自愈升级为 enc:v1 密文
          const hasKey = apiPresets.some((p) => typeof p.config?.apiKey === 'string' && p.config.apiKey.length > 0);
          if (presetsRead.legacy && hasKey) {
            void putSecretRecord('apiPresets', apiPresets).catch(() => undefined);
          }
        }
      }

      // 备用渠道（故障转移；含 apiKey，enc:v1 密文落盘，与 apiPresets 同策略）
      let apiFallbacks: ApiFallback[] = [];
      if (apiFallbacksRec && apiFallbacksRec.value) {
        const fv = apiFallbacksRead.value ?? apiFallbacksRec.value;
        if (Array.isArray(fv)) {
          apiFallbacks = fv.filter(
            (f): f is ApiFallback =>
              typeof f === 'object' &&
              f !== null &&
              typeof (f as ApiFallback).baseUrl === 'string' &&
              typeof (f as ApiFallback).apiKey === 'string' &&
              typeof (f as ApiFallback).model === 'string'
          );
          const fallbackHasKey = apiFallbacks.some((f) => f.apiKey.length > 0);
          if (apiFallbacksRead.legacy && fallbackHasKey) {
            void putSecretRecord('apiFallbacks', apiFallbacks).catch(() => undefined);
          }
        }
      }

      // 识图模型配置（含 apiKey，enc:v1 密文落盘，与 apiConfig 同策略；未配置 = baseUrl 空）
      let visionConfig: VisionConfig = { ...DEFAULT_VISION_CONFIG };
      // 守卫放行 enc:v1 密文串（string）与旧版对象两种形态
      if (visionRec && visionRec.value != null) {
        const v = (visionRead.value ?? visionRec.value) as Partial<VisionConfig>;
        visionConfig = {
          baseUrl: typeof v.baseUrl === 'string' ? v.baseUrl : '',
          apiKey: typeof v.apiKey === 'string' ? v.apiKey : '',
          model: typeof v.model === 'string' ? v.model : '',
        };
        if (visionRead.legacy && visionConfig.apiKey.length > 0) {
          void putSecretRecord('visionConfig', visionConfig).catch(() => undefined);
        }
      }

      let visionPresets: VisionPreset[] = [];
      if (visionPresetsRec && visionPresetsRec.value) {
        const vv = visionPresetsRead.value ?? visionPresetsRec.value;
        if (Array.isArray(vv)) {
          visionPresets = vv.filter(
            (p): p is VisionPreset =>
              typeof p === 'object' &&
              p !== null &&
              typeof (p as VisionPreset).id === 'string' &&
              typeof (p as VisionPreset).name === 'string' &&
              typeof (p as VisionPreset).config === 'object'
          );
          const visionHasKey = visionPresets.some((p) => typeof p.config?.apiKey === 'string' && p.config.apiKey.length > 0);
          if (visionPresetsRead.legacy && visionHasKey) {
            void putSecretRecord('visionPresets', visionPresets).catch(() => undefined);
          }
        }
      }

      // 语音 API 配置（含 apiKey，enc:v1 密文落盘，与 apiConfig 同策略）
      let ttsConfig: TtsConfig = { ...DEFAULT_TTS_CONFIG };
      // 守卫放行 enc:v1 密文串（string）与旧版对象两种形态
      if (ttsRec && ttsRec.value != null) {
        const v = (ttsRead.value ?? ttsRec.value) as Partial<TtsConfig>;
        ttsConfig = {
          // v83：旧版 provider='server'（内置云端语音，v82 曾被下线）→ 'builtin'——
          // 内置通道现带 server SDK 零配置兜底（本地哑火自动云端合成），不再误入 MiniMax 第三方路径
          provider:
            v.provider === 'builtin' || v.provider === 'openai' || v.provider === 'fishaudio'
              ? v.provider
              : (v.provider as string | undefined) === 'server'
                ? 'builtin'
                : 'minimax',
          baseUrl: typeof v.baseUrl === 'string' ? v.baseUrl : DEFAULT_TTS_CONFIG.baseUrl,
          apiKey: typeof v.apiKey === 'string' ? v.apiKey : '',
          groupId: typeof v.groupId === 'string' ? v.groupId : '',
          // 模型允许为空（OpenAI 兼容 / Fish Audio 可以不需要模型）：只有字段缺失/非字符串才回退默认值
          model: typeof v.model === 'string' ? v.model : DEFAULT_TTS_CONFIG.model,
          defaultVoiceId: typeof v.defaultVoiceId === 'string' ? v.defaultVoiceId : '',
          // 多服务商分槽（Task 29）：旧存档无此字段 → 空对象（首次切换服务商时自动把当前配置快照进槽）
          accounts: sanitizeTtsAccounts(v.accounts),
        };
        if (ttsRead.legacy && ttsConfig.apiKey.length > 0) {
          void putSecretRecord('ttsConfig', ttsConfig).catch(() => undefined);
        }
      }

      // 语音识别（STT）配置（含 apiKey，enc:v1 密文落盘，与 TTS 同策略；provider 缺省 builtin）
      let sttConfig: SttConfig = { ...DEFAULT_STT_CONFIG };
      // 守卫放行 enc:v1 密文串（string）与旧版对象两种形态
      if (sttRec && sttRec.value != null) {
        const v = (sttRead.value ?? sttRec.value) as Partial<SttConfig>;
        sttConfig = {
          provider: v.provider === 'openai' ? 'openai' : 'builtin',
          baseUrl: typeof v.baseUrl === 'string' && v.baseUrl ? v.baseUrl : DEFAULT_STT_CONFIG.baseUrl,
          apiKey: typeof v.apiKey === 'string' ? v.apiKey : '',
          model: typeof v.model === 'string' ? v.model : DEFAULT_STT_CONFIG.model,
          // 旧存档无此字段：默认开启浏览器实时识别
          webSpeech: typeof v.webSpeech === 'boolean' ? v.webSpeech : DEFAULT_STT_CONFIG.webSpeech,
        };
        if (sttRead.legacy && sttConfig.apiKey.length > 0) {
          void putSecretRecord('sttConfig', sttConfig).catch(() => undefined);
        }
      }

      // 生图配置（含 apiKey，enc:v1 密文落盘，与 visionConfig 同策略）
      let imgGenConfig: ImgGenConfig = { ...DEFAULT_IMGGEN_CONFIG };
      // 守卫放行 enc:v1 密文串（string）与旧版对象两种形态
      if (imgGenRec && imgGenRec.value != null) {
        const v = (imgGenRead.value ?? imgGenRec.value) as Partial<ImgGenConfig>;
        imgGenConfig = {
          enabled: v.enabled === true,
          mode: v.mode === 'direct' ? 'direct' : 'proxy',
          baseUrl: typeof v.baseUrl === 'string' && v.baseUrl ? v.baseUrl : DEFAULT_IMGGEN_CONFIG.baseUrl,
          apiKey: typeof v.apiKey === 'string' ? v.apiKey : '',
          model: typeof v.model === 'string' && v.model ? v.model : DEFAULT_IMGGEN_CONFIG.model,
          size: typeof v.size === 'string' && v.size ? v.size : DEFAULT_IMGGEN_CONFIG.size,
          quality: typeof v.quality === 'string' && v.quality ? v.quality : DEFAULT_IMGGEN_CONFIG.quality,
          extraPrompt: typeof v.extraPrompt === 'string' ? v.extraPrompt : '',
          builtinPrompts: typeof v.builtinPrompts === 'boolean' ? v.builtinPrompts : true,
          builtinPositive: typeof v.builtinPositive === 'string' ? v.builtinPositive : '',
          builtinNegative: typeof v.builtinNegative === 'string' ? v.builtinNegative : '',
        };
        if (imgGenRead.legacy && imgGenConfig.apiKey.length > 0) {
          void putSecretRecord('imgGenConfig', imgGenConfig).catch(() => undefined);
        }
      }

      let imgGenPresets: ImgGenPreset[] = [];
      if (imgGenPresetsRec && imgGenPresetsRec.value) {
        const gv = imgGenPresetsRead.value ?? imgGenPresetsRec.value;
        if (Array.isArray(gv)) {
          imgGenPresets = gv.filter(
            (p): p is ImgGenPreset =>
              typeof p === 'object' &&
              p !== null &&
              typeof (p as ImgGenPreset).id === 'string' &&
              typeof (p as ImgGenPreset).name === 'string' &&
              typeof (p as ImgGenPreset).config === 'object'
          );
          const imgGenHasKey = imgGenPresets.some((p) => typeof p.config?.apiKey === 'string' && p.config.apiKey.length > 0);
          if (imgGenPresetsRead.legacy && imgGenHasKey) {
            void putSecretRecord('imgGenPresets', imgGenPresets).catch(() => undefined);
          }
        }
      }

      // 开机门控收尾前预载主屏/锁屏壁纸（最多等 600ms 兜底，原 1500ms——亮度实测+解码通常
      // 百毫秒级完成，慢网大图场景宁可首帧稍晚铺图也不再多黑屏近一秒）:
      // 锁屏/主屏挂载首帧即完整壁纸 + 正确前景色，修复刚打开网页时锁屏壁纸「闪一下」
      const bootUrls: (string | null | undefined)[] = [customWallpaperUrl, lockCustomWallpaperUrl];
      for (const pid of [wallpaperPreset, lockWallpaperPreset]) {
        const bg = resolveWallpaperStyle(pid, null).backgroundImage;
        if (bg) bootUrls.push(bgImageUrlOf(bg));
      }
      await preloadWallpapersForBoot(bootUrls, 600);

      // v4.9.16 自定义悬浮球样式记录：校验形状（data URL + 宽高比钳位），脏数据回 null；
      // IndexedDB 缺失/脏时兜底 localStorage 镜像（机主令「可以永久保存」——双存储互备，
      // 任意一份活着重启都能找回）；v4.9.21 眼位标定（可选）形状校验后随记录带回
      const parseAnchors = (v: unknown): CustomSkinAnchors | undefined => {
        if (!v || typeof v !== 'object') return undefined;
        const o = v as { left?: unknown; right?: unknown };
        const pt = (p: unknown): p is [number, number] =>
          Array.isArray(p) &&
          p.length === 2 &&
          p.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100);
        return pt(o.left) && pt(o.right) ? { left: [o.left[0], o.left[1]], right: [o.right[0], o.right[1]] } : undefined;
      };
      const floatBallCustom: { img: string; aspect: number; anchors?: CustomSkinAnchors } | null = (() => {
        const v = floatBallCustomRec?.value as { img?: unknown; aspect?: unknown } | undefined;
        const valid = (c: unknown): c is { img: string; aspect: number } =>
          !!c &&
          typeof (c as { img?: unknown }).img === 'string' &&
          (c as { img: string }).img.startsWith('data:image/') &&
          (c as { img: string }).img.length > 128 &&
          typeof (c as { img: string; aspect?: unknown }).aspect === 'number' &&
          Number.isFinite((c as { img: string; aspect: number }).aspect) &&
          (c as { img: string; aspect: number }).aspect >= 0.4 &&
          (c as { img: string; aspect: number }).aspect <= 2.0;
        if (valid(v)) {
          const anc = parseAnchors((v as { anchors?: unknown }).anchors);
          return { img: v.img, aspect: v.aspect as number, ...(anc ? { anchors: anc } : {}) };
        }
        // localStorage 镜像兜底（IndexedDB 被清/写入失败的极端情况）
        try {
          const raw = window.localStorage.getItem('floatBallCustomImg');
          const asp = Number(window.localStorage.getItem('floatBallCustomAspect'));
          const mirror = { img: raw ?? '', aspect: asp };
          if (valid(mirror)) return mirror;
        } catch {
          /* 存储不可用静默 */
        }
        return null;
      })();

      // v4.9.18 自定义样式库（上传一个保存一个，填写名字）：读取 + 形状校验；
      // 旧版「单张即传即用」升级迁移：库为空但存在旧 floatBallCustom 记录 →
      // 旧图自动补进库里（名「自定义样式」），旧样式不丢
      const floatBallCustomList = (() => {
        const validEntry = (c: unknown): c is CustomSkinEntry =>
          !!c &&
          typeof (c as { id?: unknown }).id === 'string' &&
          (c as { id: string }).id.length > 0 &&
          typeof (c as { name?: unknown }).name === 'string' &&
          typeof (c as { img?: unknown }).img === 'string' &&
          (c as { img: string }).img.startsWith('data:image/') &&
          (c as { img: string }).img.length > 128 &&
          typeof (c as { aspect?: unknown }).aspect === 'number' &&
          Number.isFinite((c as { aspect: number }).aspect) &&
          (c as { aspect: number }).aspect >= 0.4 &&
          (c as { aspect: number }).aspect <= 2.0;
        const rawList = floatBallCustomListRec?.value as unknown[] | undefined;
        // v4.9.21：眼位标定逐条清洗（形状非法 → 视为未标定，不影响条目本身）
        const list: CustomSkinEntry[] = (
          Array.isArray(rawList) ? rawList.filter(validEntry) : []
        ).map((e) => {
          const anc = parseAnchors((e as { anchors?: unknown }).anchors);
          return anc ? { ...e, anchors: anc } : { ...e, anchors: undefined };
        });
        if (!list.length && floatBallCustom) {
          list.push({
            id: `migrated-${Date.now()}`,
            name: '自定义样式',
            img: floatBallCustom.img,
            aspect: floatBallCustom.aspect,
            ...(floatBallCustom.anchors ? { anchors: floatBallCustom.anchors } : {}),
            addedAt: Date.now(),
          });
          void localDB.put('settings', { key: 'floatBallCustomList', value: list });
        }
        // 最多 20 张（每张几百 KB data URL，IndexedDB 富余但别无限增）
        return list.slice(0, 20);
      })();

      set({
        theme,
        wallpaperPreset,
        customWallpaperUrl,
        lockWallpaperPreset,
        lockCustomWallpaperUrl,
        apiConfig,
        apiPresets,
        apiFallbacks,
        visionConfig,
        visionPresets,
        imgGenConfig,
        imgGenPresets,
        lockConfig,
        profile,
        // 称呼方式已按用户要求固定为「用真实名字」：昵称只是 App 显示昵称，不再是可选项
        addressMode: 'name',
        ttsConfig,
        sttConfig,
        customIcons,
        // 全局字体：无记录/记录非法 → ''（默认 iOS 系统字体；应用由 PhoneShell 的 ensureAppFontApplied 完成）
        appFontId: typeof fontRec?.value === 'string' ? fontRec.value : '',
        appFontScale:
          typeof fontScaleRec?.value === 'number' && fontScaleRec.value >= 0.7 && fontScaleRec.value <= 1.6
            ? fontScaleRec.value
            : 1,
        appFontWeight:
          typeof fontWeightRec?.value === 'number' && [200, 300, 400, 500, 600].includes(fontWeightRec.value)
            ? fontWeightRec.value
            : 400,
        // 状态栏开关：无记录 = 显示（默认开）；仅接受布尔值
        statusBarVisible: typeof statusBarRec?.value === 'boolean' ? statusBarRec.value : true,
        // 状态栏外观模式（第三十九轮）：无记录/非法值 = 透明融合（推荐默认）
        statusBarMode: statusBarModeRec?.value === 'hidden' ? 'hidden' : 'transparent',
        // 灵动岛常驻：无记录 = 常驻（默认开）；仅接受布尔值
        islandPersistent: typeof islandPersistentRec?.value === 'boolean' ? islandPersistentRec.value : true,
        // 后台保活：无记录 = 关（默认关，省电；用户按需开启）
        bgKeepAlive: bgKeepAliveRec?.value === true,
        // 电量百分比显示方式：无记录/非法值 = 图标外部（默认，升级用户现行样式不变）
        batteryPercent:
          batteryPercentRec?.value === 'inside' || batteryPercentRec?.value === 'none'
            ? batteryPercentRec.value
            : 'outside',
        // App 图标五选一（第四十一轮：3 号换机主原图 + 新增 5 号元气气泡 + 默认 3 号）：
        // 无记录/非法值 = '3'；icon40/icon41 一次性迁移链（未明确选过才介入）见下
        appIcon: (() => {
          // 第四十一轮：五变体；非法值回落新默认 '3'（第 3 号情书字标·机主原图）
          let saved = APP_ICON_IDS.includes(appIconRec?.value as AppIconId)
            ? (appIconRec?.value as AppIconId)
            : '3';
          // 一次性迁移（icon40 标记·第四十轮历史语义保留）：从未明确选过且旧默认 '1' → '4'
          if (!icon40Rec) {
            if (!iconChosenRec && saved === '1') {
              saved = '4';
            }
            void localDB.put('settings', { key: 'icon40', value: true });
          }
          // 一次性迁移（icon41 标记·第四十一轮）：从未明确选过（无 appIconChosen 记录）且
          // 仍是上轮默认 '4' → 切到新默认 '3'（情书字标·机主原图）；明确选过任何变体则
          // 尊重选择不覆盖。标记落库后不再介入（此后用户可自由换任意变体）。
          if (!icon41Rec) {
            if (!iconChosenRec && saved === '4') {
              saved = '3';
              void localDB.put('settings', { key: 'appIcon', value: '3' });
            }
            void localDB.put('settings', { key: 'icon41', value: true });
          }
          return saved;
        })(),
        // 开屏动画主题（第三十四轮四选一）：IndexedDB 无记录/非法值时再兜底读一次
        // localStorage（同步）——冷启动 BootSplash 首帧就是它，设置页显示与之一致
        splashTheme:
          splashThemeRec?.value === 'mist' ||
            splashThemeRec?.value === 'moon' ||
            splashThemeRec?.value === 'star' ||
            splashThemeRec?.value === 'none'
            ? splashThemeRec.value
            : readSplashTheme(),
        // 记忆面板主题（v2.5.10 双主题）：非法值/无记录回极简普通版
        memPanelTheme: memPanelThemeRec?.value === 'starry' ? 'starry' : 'normal',
      // 悬浮球样式：无记录/非法值（含历史 whale3d——v4.9.12 删除）→ whale（小鲸鲸 2D 差分立绘桌宠为默认）；
      // custom 但自定义图已不存在（记录被清/脏数据）→ 回 whale
      floatBallStyle: (() => {
        const v = floatBallStyleRec?.value;
        if (v === 'custom') return floatBallCustom ? 'custom' : 'whale';
        return v === 'glass' || v === 'blossom' || v === 'vampire' || v === 'starcat' || v === 'dragon'
          ? v
          : 'whale';
      })(),
      // v4.9.15 语音助手球专属样式：无记录/非法值 → whale；custom 但自定义图不存在 → whale
      voiceBallStyle: (() => {
        const v = voiceBallStyleRec?.value;
        if (v === 'custom') return floatBallCustom ? 'custom' : 'whale';
        return v === 'glass' || v === 'blossom' || v === 'vampire' || v === 'starcat' || v === 'dragon'
          ? v
          : 'whale';
      })(),
      // v4.9.17 语音助手球专属大小/透明度：无记录/越界回默认（与全局球同区间）
      voiceBallScale:
        typeof voiceBallScaleRec?.value === 'number' && voiceBallScaleRec.value >= 0.8 && voiceBallScaleRec.value <= 1.6
          ? voiceBallScaleRec.value
          : 1,
      voiceBallOpacity:
        typeof voiceBallOpacityRec?.value === 'number' && voiceBallOpacityRec.value >= 0.35 && voiceBallOpacityRec.value <= 1
          ? voiceBallOpacityRec.value
          : 1,
      floatBallCustom,
      floatBallCustomList,
      // v4.9.11 悬浮助手：大小 0.8~1.6 / 透明度 0.35~1（无记录/越界回默认）
      floatBallScale:
        typeof floatBallScaleRec?.value === 'number' && floatBallScaleRec.value >= 0.8 && floatBallScaleRec.value <= 1.6
          ? floatBallScaleRec.value
          : 1,
      floatBallOpacity:
        typeof floatBallOpacityRec?.value === 'number' && floatBallOpacityRec.value >= 0.35 && floatBallOpacityRec.value <= 1
          ? floatBallOpacityRec.value
          : 1,
      // v4.9.57 悬浮助手模式（full/ballOnly/off；脏数据回默认 full）
      floatAssistantMode:
        floatAssistantModeRec?.value === 'ballOnly' || floatAssistantModeRec?.value === 'off'
          ? floatAssistantModeRec.value
          : 'full',
        iconStyle,
        goodsImgStyle,
        // 聊天气泡装扮 + 收藏夹：无记录/脏数据回默认（normalize 内部校验 kind/color/结构）
        bubbleStyle: normalizeBubbleStyle(bubbleStyleRec?.value),
        bubbleSchemes: normalizeBubbleSchemes(bubbleSchemesRec?.value),
        // 液态玻璃皮肤：无记录/脏数据回默认（normalize 内部校验模式/文字/开关）
        liquidSkin: normalizeLiquidSkinConfig(liquidSkinRec?.value),
        // iOS 主题双版本：无记录/脏数据回默认 new（信息 App 恒 new）
        iosChatVer: normalizeIosChatVerConfig(iosChatVerRec?.value),
        // 聊天输入框自定义：无记录/脏数据回默认（normalize 内部校验文字长度/功能 key）
        chatDecor: normalizeChatDecorConfig(chatDecorRec?.value),
        // 自定义 CSS：无记录/脏数据回默认（normalize 内部夹长度/方案数量）
        customCss: normalizeCustomCss(customCssRec?.value),
        loaded: true,
      });
      // 锁屏被用户关闭：本次开机直接进主屏幕（跳过锁屏）
      if (!lockConfig.lockScreen) useUI.setState({ locked: false });
      // v80 后台保活：开机即按持久化状态拉起（冷启动无手势时音频通道等第一次交互自动续播）
      if (get().bgKeepAlive) startKeepAlive();
      // 第三十五轮 cookie 自愈：老用户 localStorage/IndexedDB 已有主题但还没写过 cookie
      //（cookie 是本轮才加的第三持久化源）——水合时补写，下次冷启动 SSR 首屏即正确主题
      writeSplashThemeCookie(get().splashTheme);
      // 第三十九轮状态栏模式自愈与同步：装载值回写 localStorage 镜像（首帧 CSS 首次
      // 冷启动未及写入时补齐）+ 送原生桥对齐（APK onCreate 已按 SharedPreferences 先行，
      // 此处幂等重申——两源漂移时以 IndexedDB 为准）
      try {
        window.localStorage.setItem('cove-statusbar-mode', get().statusBarMode);
      } catch {
        /* 写失败静默 */
      }
      setNativeStatusBarMode(get().statusBarMode);
    } catch {
      set({ loaded: true });
    }
  },

  setLockScreen: (on) => {
    const cur = get().lockConfig;
    const cfg: LockConfig = on
      ? { ...cur, lockScreen: true }
      : { lockScreen: false, enabled: false, code: '', len: cur.len }; // 关锁屏即停用密码
    set({ lockConfig: cfg });
    void localDB.put('settings', { key: 'lock', value: { ...cfg } });
    if (!on) useUI.setState({ locked: false, screenOff: false, lockCameraOpen: false, torchOpen: false });
  },

  setAddressMode: (m) => {
    set({ addressMode: m });
    void localDB.put('settings', { key: 'addressMode', value: m });
  },

  setTheme: (t) => {
    set({ theme: t });
    void localDB.put('settings', { key: 'theme', value: t });
  },

  setIconStyle: (s) => {
    set({ iconStyle: s });
    void localDB.put('settings', { key: 'iconStyle', value: s });
  },

  setGoodsImgStyle: (s) => {
    set({ goodsImgStyle: s });
    void localDB.put('settings', { key: 'goodsImgStyle', value: s });
  },

  setBubbleStyle: (cfg) => {
    const safe = normalizeBubbleStyle(cfg);
    set({ bubbleStyle: safe });
    void localDB.put('settings', { key: 'bubbleStyle', value: safe });
  },

  setBubbleTheme: (app, theme) => {
    const cur = get().bubbleStyle;
    // 第四十五轮（用户指定）：切换主题时气泡跟着换——液态玻璃主题 → 液态玻璃气泡，
    // 古早主题 → 古早气泡，默认主题 → 原生默认气泡（自定义色一并还原）；
    // 之后再单独切气泡样式不再动主题（patchAppStyle 只写 kind）。
    // v2.4.38：iOS 主题 → kind 还原默认（聊天页读 isIosTheme 自行渲染 iMessage 风气泡），
    // 之后用户仍可在「气泡」Tab 单独换气泡样式（装扮优先于主题气泡）。
    const next = normalizeBubbleStyle({
      ...cur,
      [app]: {
        ...cur[app],
        theme,
        kind: theme === 'liquid' ? 'liquid' : theme === 'retro' ? 'retro' : 'default',
        mineColor: undefined,
        theirsColor: undefined,
      },
    });
    set({ bubbleStyle: next });
    void localDB.put('settings', { key: 'bubbleStyle', value: next });
  },

  setBubbleSchemes: (list) => {
    const safe = normalizeBubbleSchemes(list);
    set({ bubbleSchemes: safe });
    void localDB.put('settings', { key: 'bubbleSchemes', value: safe });
  },

  setLiquidSkin: (app, patch) => {
    const cur = get().liquidSkin;
    const next = normalizeLiquidSkinConfig({ ...cur, [app]: { ...cur[app], ...patch } });
    set({ liquidSkin: next });
    void localDB.put('settings', { key: 'liquidSkin', value: next });
  },

  setIosChatVer: (app, ver) => {
    if (app !== 'wx') return; // v2.4.43：iOS 主题「新版」聊天页已全端删除，档位恒 old（此 setter 仅存档兼容）
    const cur = get().iosChatVer;
    const next = normalizeIosChatVerConfig({ ...cur, [app]: ver });
    set({ iosChatVer: next });
    void localDB.put('settings', { key: 'iosChatVer', value: next });
  },

  setChatDecor: (app, patch) => {
    const cur = get().chatDecor;
    const next = normalizeChatDecorConfig({ ...cur, [app]: { ...cur[app], ...patch } });
    set({ chatDecor: next });
    void localDB.put('settings', { key: 'chatDecor', value: next });
  },

  setCustomCssActive: (scope, css) => {
    const cur = get().customCss;
    // 第七十轮（按联系人隔离）：chat:app:联系人ID → 写进 chats[key]（空串 = 删除该联系人的条目）；
    // global / offline 仍是独立字段
    const next =
      scope === 'global' || scope === 'offline'
        ? normalizeCustomCss({ ...cur, [scope]: css })
        : normalizeCustomCss({ ...cur, chats: css.trim() ? { ...cur.chats, [scope.slice('chat:'.length)]: css } : omitKey(cur.chats, scope.slice('chat:'.length)) });
    set({ customCss: next });
    void localDB.put('settings', { key: 'customCss', value: next });
  },

  setCustomCssSchemes: (list) => {
    const cur = get().customCss;
    const next = normalizeCustomCss({ ...cur, schemes: list });
    set({ customCss: next });
    void localDB.put('settings', { key: 'customCss', value: next });
  },

  setAppFont: (id) => {
    set({ appFontId: id });
    void localDB.put('settings', { key: 'appFontId', value: id });
  },

  setAppFontScale: (scale) => {
    set({ appFontScale: scale });
    void localDB.put('settings', { key: 'appFontScale', value: scale });
  },

  setAppFontWeight: (weight) => {
    set({ appFontWeight: weight });
    void localDB.put('settings', { key: 'appFontWeight', value: weight });
  },

  setStatusBarVisible: (v) => {
    set({ statusBarVisible: v });
    void localDB.put('settings', { key: 'statusBarVisible', value: v });
  },

  setStatusBarMode: (mode) => {
    if (mode !== 'transparent' && mode !== 'hidden') return;
    set({ statusBarMode: mode });
    // ① IndexedDB 持久化（本地数据库：重启后 load 读回自动应用）
    void localDB.put('settings', { key: 'statusBarMode', value: mode });
    // ② localStorage 镜像（同步源）：layout 内联脚本冷启动首帧即读到（第四十轮收敛后
    // 无 CSS 隐藏分支消费，仅作标记与调试，仍双写保持一致性）
    try {
      if (typeof window !== 'undefined') window.localStorage.setItem('cove-statusbar-mode', mode);
    } catch {
      /* 隐私模式写失败静默：IndexedDB 仍在 */
    }
    // ③ 原生桥（v2.4.22+ APK）：物理系统条 transparent 常驻透明 / hidden 三通道隐藏；
    // 原生侧同步写 SharedPreferences，冷启动 onCreate 即按记忆模式布局；旧壳/浏览器
    // 静默（返回 false 不影响流程——浏览器端 CSS 行为已生效）
    setNativeStatusBarMode(mode);
  },

  setBatteryPercent: (m) => {
    set({ batteryPercent: m });
    void localDB.put('settings', { key: 'batteryPercent', value: m });
  },

  setAppIcon: (id) => {
    // 第四十一轮：五选一（'1' 云朵C / '2' 弧C微笑 / '3' 情书字标 / '4' 小词灵 / '5' 元气气泡；非法值拒绝写入）
    if (id !== '1' && id !== '2' && id !== '3' && id !== '4' && id !== '5') return;
    set({ appIcon: id });
    void localDB.put('settings', { key: 'appIcon', value: id });
    // 用户明确选择标记（icon40 一次性迁移的判据；此后默认值变化不再自动覆盖）
    void localDB.put('settings', { key: 'appIconChosen', value: true });
    // 第三十四轮「立马生效」：浏览器标签页 favicon 即时换新所选图标（无需刷新/重装）——
    // <link rel="icon"> 全部重写指向 icon-{id}，下一帧标签页图标就是新选择
    try {
      if (typeof document !== 'undefined') {
        document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]').forEach((l) => {
          l.href = l.href.replace(/icon-[12345]-/, `icon-${id}-`);
        });
      }
    } catch {
      /* favicon 换写失败静默（不影响主流程） */
    }
    // 同步服务器：PWA manifest 动态返回所选图标（添加到主屏幕/安装时生效）
    void fetch('/api/pwa/app-icon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ icon: id }),
    }).catch(() => undefined);
  },

  setSplashTheme: (t) => {
    // 第三十九轮：删星空对话（chat）——三选一，非法值拒绝写入
    // v2.4.52 加 'none'（机主令「开屏动画让他可以选择没有开屏动画」）：四选一
    if (t !== 'star' && t !== 'mist' && t !== 'moon' && t !== 'none') return;
    set({ splashTheme: t });
    // localStorage 同步写：下次冷启动 BootSplash 首帧（useLayoutEffect）即读到新主题；
    // cookie 同步写（第三十五轮）：下次冷启动 SSR 首屏就烤出所选主题——修「刚打开
    // 先显示另一个开屏、几秒后才变所选」（APK WebView 水合前绘制的就是错误主题）
    writeSplashThemeSync(t);
    writeSplashThemeCookie(t);
    void localDB.put('settings', { key: 'splashTheme', value: t });
  },

  setMemPanelTheme: (t) => {
    // v2.5.10 记忆面板双主题：normal=极简普通版 / starry=浪漫星空版；非法值拒绝写入
    if (t !== 'normal' && t !== 'starry') return;
    set({ memPanelTheme: t });
    // IndexedDB 持久化（本地数据库）：重启后 load 读回自动应用上次选择
    void localDB.put('settings', { key: 'memPanelTheme', value: t });
  },

  setFloatBallStyle: (v) => {
    // v4.9.12 悬浮助手：六款内置悬浮球（删 3D 鲸鲸）；v4.9.14 新增 custom 自定义上传；
    // 非法值拒绝写入；custom 但自定义图未上传也拒绝（上传入口会自动切换过去）
    if (v === 'custom' && !get().floatBallCustom) return;
    if (
      v !== 'whale' &&
      v !== 'glass' &&
      v !== 'blossom' &&
      v !== 'vampire' &&
      v !== 'starcat' &&
      v !== 'dragon' &&
      v !== 'custom'
    )
      return;
    set({ floatBallStyle: v });
    void localDB.put('settings', { key: 'floatBallStyle', value: v });
  },

  // v4.9.15 语音助手球专属样式：只改语音球，不动工具球/浏览器球的全局样式
  setVoiceBallStyle: (v) => {
    if (v === 'custom' && !get().floatBallCustom) return;
    if (
      v !== 'whale' &&
      v !== 'glass' &&
      v !== 'blossom' &&
      v !== 'vampire' &&
      v !== 'starcat' &&
      v !== 'dragon' &&
      v !== 'custom'
    )
      return;
    set({ voiceBallStyle: v });
    void localDB.put('settings', { key: 'voiceBallStyle', value: v });
  },

  // v4.9.17 机主令「语音助手球样式也能调大小和透明度」：语音球专属大小/透明度
  //（与全局球同区间：0.8~1.6 / 0.35~1；仅作用于语音球皮肤层）
  setVoiceBallScale: (v) => {
    const scale = Math.min(1.6, Math.max(0.8, Number.isFinite(v) ? v : 1));
    set({ voiceBallScale: scale });
    void localDB.put('settings', { key: 'voiceBallScale', value: scale });
  },

  setVoiceBallOpacity: (v) => {
    const opacity = Math.min(1, Math.max(0.35, Number.isFinite(v) ? v : 1));
    set({ voiceBallOpacity: opacity });
    void localDB.put('settings', { key: 'voiceBallOpacity', value: opacity });
  },

  // v4.9.14 自定义悬浮球样式：上传/替换（data URL + 宽高比；钳位 0.4~2.0）
  // 并自动切换到 custom——即传即用
  // v4.9.16 机主令「可以永久保存」：IndexedDB + localStorage 双写互备——
  // 重启/刷新/任一存储异常都能找回（localStorage ~5MB 配额，一张去底 PNG 通常几百 KB）
  setFloatBallCustom: (img, aspect) => {
    const a = Math.min(2.0, Math.max(0.4, Number.isFinite(aspect) ? aspect : 1));
    const rec = { img, aspect: a };
    set({ floatBallCustom: rec, floatBallStyle: 'custom' });
    void localDB.put('settings', { key: 'floatBallCustom', value: rec });
    void localDB.put('settings', { key: 'floatBallStyle', value: 'custom' });
    try {
      window.localStorage.setItem('floatBallCustomImg', img);
      window.localStorage.setItem('floatBallCustomAspect', String(a));
    } catch {
      /* localStorage 满/不可用——IndexedDB 仍为主存 */
    }
  },

  // v4.9.14 删除自定义悬浮球样式：清记录 + 样式回 whale（小鲸鲸）；语音球若停在 custom 也一并回 whale
  // v4.9.16 双存储同步清
  clearFloatBallCustom: () => {
    set({
      floatBallCustom: null,
      floatBallStyle: 'whale',
      ...(get().voiceBallStyle === 'custom' ? { voiceBallStyle: 'whale' as const } : {}),
    });
    void localDB.delete('settings', 'floatBallCustom');
    void localDB.put('settings', { key: 'floatBallStyle', value: 'whale' });
    if (get().voiceBallStyle === 'whale') void localDB.put('settings', { key: 'voiceBallStyle', value: 'whale' });
    try {
      window.localStorage.removeItem('floatBallCustomImg');
      window.localStorage.removeItem('floatBallCustomAspect');
    } catch {
      /* 存储不可用静默 */
    }
  },

  // v4.9.18 机主令「自定义样式上传一个保存一个，填写名字」：上传入库（带名字）
  // —— 同时设为当前生效样式（即传即用语义保留）；列表最前，上限 20 张
  // v4.9.21：带上可选眼位标定（上传后可在样式库再标定，也可不标）
  saveFloatBallCustom: (img, aspect, name, anchors) => {
    const a = Math.min(2.0, Math.max(0.4, Number.isFinite(aspect) ? aspect : 1));
    const trimmed = name.trim().slice(0, 12);
    const entry: CustomSkinEntry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name: trimmed || `自定义 ${get().floatBallCustomList.length + 1}`,
      img,
      aspect: a,
      addedAt: Date.now(),
      ...(anchors ? { anchors } : {}),
    };
    const rec = { img, aspect: a, ...(anchors ? { anchors } : {}) };
    set((s) => ({
      floatBallCustomList: [entry, ...s.floatBallCustomList].slice(0, 20),
      floatBallCustom: rec,
      floatBallStyle: 'custom',
    }));
    void localDB.put('settings', { key: 'floatBallCustomList', value: get().floatBallCustomList });
    void localDB.put('settings', { key: 'floatBallCustom', value: rec });
    void localDB.put('settings', { key: 'floatBallStyle', value: 'custom' });
    try {
      window.localStorage.setItem('floatBallCustomImg', img);
      window.localStorage.setItem('floatBallCustomAspect', String(a));
    } catch {
      /* localStorage 满/不可用——IndexedDB 仍为主存 */
    }
    return entry;
  },

  // v4.9.18 从样式库选用某条：拷为当前生效样式并切到 custom
  // v4.9.21：眼位标定随条目一起拷贝（选用即带表情，不用重新标）
  selectFloatBallCustom: (id) => {
    const entry = get().floatBallCustomList.find((e) => e.id === id);
    if (!entry) return;
    const rec = { img: entry.img, aspect: entry.aspect, ...(entry.anchors ? { anchors: entry.anchors } : {}) };
    set({ floatBallCustom: rec, floatBallStyle: 'custom' });
    void localDB.put('settings', { key: 'floatBallCustom', value: rec });
    void localDB.put('settings', { key: 'floatBallStyle', value: 'custom' });
    try {
      window.localStorage.setItem('floatBallCustomImg', entry.img);
      window.localStorage.setItem('floatBallCustomAspect', String(entry.aspect));
    } catch {
      /* 存储不可用静默 */
    }
  },

  // v4.9.18 删除库里某条：若正是当前生效样式（img 相同）→ 一并清空回 whale；
  // 库里其它条目保留——「上传一个保存一个」的库不因删一张而清空
  removeFloatBallCustom: (id) => {
    const entry = get().floatBallCustomList.find((e) => e.id === id);
    if (!entry) return;
    const active = get().floatBallCustom;
    const wasActive = !!active && active.img === entry.img;
    const nextList = get().floatBallCustomList.filter((e) => e.id !== id);
    set({
      floatBallCustomList: nextList,
      ...(wasActive
        ? {
            floatBallCustom: null,
            floatBallStyle: 'whale' as const,
            ...(get().voiceBallStyle === 'custom' ? { voiceBallStyle: 'whale' as const } : {}),
          }
        : {}),
    });
    void localDB.put('settings', { key: 'floatBallCustomList', value: nextList });
    if (wasActive) {
      void localDB.delete('settings', 'floatBallCustom');
      void localDB.put('settings', { key: 'floatBallStyle', value: 'whale' });
      try {
        window.localStorage.removeItem('floatBallCustomImg');
        window.localStorage.removeItem('floatBallCustomAspect');
      } catch {
        /* 存储不可用静默 */
      }
    }
  },

  // v4.9.21 眼位标定（自定义脸部动画重建）：更新某条的眼位标定；
  // 若正是当前生效样式 → 同步进 floatBallCustom，正在展示的球即时生效
  setFloatBallCustomAnchors: (id, anchors) => {
    const list = get().floatBallCustomList.map((e) =>
      e.id === id ? { ...e, ...(anchors ? { anchors } : { anchors: undefined }) } : e,
    );
    set({ floatBallCustomList: list });
    void localDB.put('settings', { key: 'floatBallCustomList', value: list });
    const entry = list.find((e) => e.id === id);
    const active = get().floatBallCustom;
    if (entry && active && active.img === entry.img) {
      const rec = { img: entry.img, aspect: entry.aspect, ...(entry.anchors ? { anchors: entry.anchors } : {}) };
      set({ floatBallCustom: rec });
      void localDB.put('settings', { key: 'floatBallCustom', value: rec });
    }
  },

  // v4.9.18 重命名库里某条（名字截 12 字）
  renameFloatBallCustom: (id, name) => {
    const trimmed = name.trim().slice(0, 12);
    if (!trimmed) return;
    const nextList = get().floatBallCustomList.map((e) => (e.id === id ? { ...e, name: trimmed } : e));
    set({ floatBallCustomList: nextList });
    void localDB.put('settings', { key: 'floatBallCustomList', value: nextList });
  },

  setFloatBallScale: (v) => {
    // v4.9.11 悬浮助手：悬浮球大小倍率（钳位 0.8~1.6，默认 1）
    const scale = Math.min(1.6, Math.max(0.8, Number.isFinite(v) ? v : 1));
    set({ floatBallScale: scale });
    void localDB.put('settings', { key: 'floatBallScale', value: scale });
  },

  setFloatBallOpacity: (v) => {
    // v4.9.11 悬浮助手：悬浮球透明度（钳位 0.35~1，默认 1）
    const opacity = Math.min(1, Math.max(0.35, Number.isFinite(v) ? v : 1));
    set({ floatBallOpacity: opacity });
    void localDB.put('settings', { key: 'floatBallOpacity', value: opacity });
  },

  setFloatAssistantMode: (m) => {
    // v4.9.57 悬浮助手模式：full（球+面板）/ ballOnly（只球不弹面板）/ off（完全关闭）
    const mode = m === 'ballOnly' || m === 'off' ? m : 'full';
    set({ floatAssistantMode: mode });
    void localDB.put('settings', { key: 'floatAssistantMode', value: mode });
  },

  setIslandPersistent: (v) => {
    set({ islandPersistent: v });
    void localDB.put('settings', { key: 'islandPersistent', value: v });
  },

  setBgKeepAlive: (v) => {
    set({ bgKeepAlive: v });
    void localDB.put('settings', { key: 'bgKeepAlive', value: v });
    // 开关点击本身就是用户手势：开启时 AudioContext 可直接 resume；关闭立即全停
    if (v) startKeepAlive();
    else stopKeepAlive();
  },

  setWallpaperPreset: (id) => {
    const old = get().customWallpaperUrl;
    if (old) URL.revokeObjectURL(old);
    set({ wallpaperPreset: id, customWallpaperUrl: null });
    void localDB.put('settings', { key: 'wallpaper', value: { preset: id } });
  },

  setCustomWallpaper: (blob) => {
    const old = get().customWallpaperUrl;
    if (old) URL.revokeObjectURL(old);
    if (!blob) {
      set({ customWallpaperUrl: null });
      void localDB.put('settings', { key: 'wallpaper', value: { preset: get().wallpaperPreset } });
      return;
    }
    const url = URL.createObjectURL(blob);
    set({ customWallpaperUrl: url });
    void localDB.put('settings', { key: 'wallpaper', value: { customBlob: blob } });
  },

  setLockWallpaperPreset: (id) => {
    const old = get().lockCustomWallpaperUrl;
    if (old) URL.revokeObjectURL(old);
    set({ lockWallpaperPreset: id, lockCustomWallpaperUrl: null });
    void localDB.put('settings', { key: 'lockWallpaper', value: { preset: id } });
  },

  setLockCustomWallpaper: (blob) => {
    const old = get().lockCustomWallpaperUrl;
    if (old) URL.revokeObjectURL(old);
    const preset = get().lockWallpaperPreset;
    if (!blob) {
      set({ lockCustomWallpaperUrl: null });
      void localDB.put('settings', { key: 'lockWallpaper', value: { preset } });
      return;
    }
    const url = URL.createObjectURL(blob);
    set({ lockCustomWallpaperUrl: url });
    void localDB.put('settings', { key: 'lockWallpaper', value: { preset, customBlob: blob } });
  },

  updateApiConfig: (patch) => {
    const apiConfig = { ...get().apiConfig, ...patch };
    set({ apiConfig });
    // 「设置 › API 配置」保存即清空聊天重试冷却：用户填好配置回来重试立即放行，
    // 不再被「失败次数较多，请 N 秒后再试」拦住（配置已变，旧失败计数作废）
    clearAllChatCooldowns();
    // 安全：含 apiKey，整条记录经 secret-box 加密为 enc:v1 密文串落盘，IndexedDB 不存明文
    void putSecretRecord('apiConfig', apiConfig).catch(() => undefined);
  },

  setApiPresets: (list) => {
    set({ apiPresets: list });
    // 安全：预设的 config 可能含 apiKey，同样 enc:v1 密文落盘
    void putSecretRecord('apiPresets', list).catch(() => undefined);
  },

  setApiFallbacks: (list) => {
    // 编辑中的未填完空行原样保留（防「正在填第 1 行时第 2 行凭空消失」）；
    // 发送时刻由渠道链（apiChainOf）自动跳过地址/模型为空的项
    const apiFallbacks = list.slice(0, 5);
    set({ apiFallbacks });
    // 渠道配置已变：与 updateApiConfig 同口径清空聊天重试冷却（旧失败计数作废）
    clearAllChatCooldowns();
    // 安全：含 apiKey，enc:v1 密文落盘（与 apiConfig 同策略）
    void putSecretRecord('apiFallbacks', apiFallbacks).catch(() => undefined);
  },

  updateVisionConfig: (patch) => {
    const visionConfig = { ...get().visionConfig, ...patch };
    set({ visionConfig });
    // 安全：含 apiKey，enc:v1 密文落盘（与 apiConfig 同策略）
    void putSecretRecord('visionConfig', visionConfig).catch(() => undefined);
  },

  setVisionPresets: (list) => {
    set({ visionPresets: list });
    void putSecretRecord('visionPresets', list).catch(() => undefined);
  },

  updateImgGenConfig: (patch) => {
    const imgGenConfig = { ...get().imgGenConfig, ...patch };
    set({ imgGenConfig });
    // 安全：含 apiKey，enc:v1 密文落盘（与 visionConfig 同策略）
    void putSecretRecord('imgGenConfig', imgGenConfig).catch(() => undefined);
  },

  setImgGenPresets: (list) => {
    set({ imgGenPresets: list });
    void putSecretRecord('imgGenPresets', list).catch(() => undefined);
  },

  updateTtsConfig: (patch) => {
    const ttsConfig = { ...get().ttsConfig, ...patch };
    // 多服务商分槽（Task 29）：当前是 API 服务商时把连接配置同步写进本家槽位（保证切换回来时是最新值）
    if (ttsConfig.provider !== 'builtin') {
      ttsConfig.accounts = {
        ...(ttsConfig.accounts ?? {}),
        [ttsConfig.provider]: {
          baseUrl: ttsConfig.baseUrl,
          apiKey: ttsConfig.apiKey,
          groupId: ttsConfig.groupId,
          model: ttsConfig.model,
          defaultVoiceId: ttsConfig.defaultVoiceId,
        },
      };
    }
    set({ ttsConfig });
    // 安全：含 apiKey（含 accounts 槽位），enc:v1 密文落盘（与 apiConfig 同策略）
    void putSecretRecord('ttsConfig', ttsConfig).catch(() => undefined);
  },

  /** 切换语音服务商（Task 29）：快照当前连接配置进本家槽位 → 恢复目标槽位（首次切换填该家默认值）。
   *  MiniMax 等已有 Key/GroupId/模型/默认音色互不覆盖 */
  switchTtsProvider: (next) => {
    const cur = get().ttsConfig;
    if (cur.provider === next) return;
    const accounts: NonNullable<TtsConfig['accounts']> = { ...(cur.accounts ?? {}) };
    if (cur.provider !== 'builtin') {
      accounts[cur.provider] = {
        baseUrl: cur.baseUrl,
        apiKey: cur.apiKey,
        groupId: cur.groupId,
        model: cur.model,
        defaultVoiceId: cur.defaultVoiceId,
      };
    }
    const saved = next === 'builtin' ? undefined : accounts[next];
    const firstDefaults: Record<TtsProviderKind, { baseUrl: string; model: string }> = {
      minimax: { baseUrl: 'https://api.minimax.chat', model: 'speech-01-turbo' },
      openai: { baseUrl: 'https://api.openai.com/v1', model: 'tts-1' },
      fishaudio: { baseUrl: FISHAUDIO_DEFAULT_BASE_URL, model: '' },
    };
    const d = next === 'builtin' ? undefined : firstDefaults[next];
    const ttsConfig: TtsConfig = {
      ...cur,
      provider: next,
      baseUrl: saved ? saved.baseUrl : d?.baseUrl ?? '',
      apiKey: saved?.apiKey ?? '',
      groupId: saved?.groupId ?? '',
      model: saved ? saved.model : d?.model ?? '',
      defaultVoiceId: saved?.defaultVoiceId ?? '',
      accounts,
    };
    set({ ttsConfig });
    void putSecretRecord('ttsConfig', ttsConfig).catch(() => undefined);
  },

  updateSttConfig: (patch) => {
    const sttConfig = { ...get().sttConfig, ...patch };
    set({ sttConfig });
    // 安全：含 apiKey，enc:v1 密文落盘（与 TTS 同策略）
    void putSecretRecord('sttConfig', sttConfig).catch(() => undefined);
  },

  applyLockConfig: (cfg) => {
    set({ lockConfig: { ...cfg } });
    void localDB.put('settings', { key: 'lock', value: { ...cfg } });
  },

  setProfile: (patch) => {
    const profile = { ...get().profile, ...patch };
    set({ profile });
    void localDB.put('settings', { key: 'profile', value: profile });
  },

  setCustomIcon: (appId, blob) => {
    set((s) => {
      const urls = { ...s.customIcons };
      if (blob) urls[appId] = URL.createObjectURL(blob);
      else delete urls[appId];
      return { customIcons: urls };
    });
    // 持久化：读出完整 Blob 映射，改完写回（store 内只保留 ObjectURL）
    void (async () => {
      try {
        const rec = await localDB.get('settings', 'customIcons');
        const value: Record<string, Blob> = {};
        if (rec && typeof rec.value === 'object' && rec.value !== null) {
          for (const [k, v] of Object.entries(rec.value as Record<string, unknown>)) {
            if (v instanceof Blob) value[k] = v;
          }
        }
        if (blob) value[appId] = blob;
        else delete value[appId];
        await localDB.put('settings', { key: 'customIcons', value });
      } catch {
        /* 持久化失败忽略：本次会话内仍生效 */
      }
    })();
  },

  resetAllCustomIcons: () => {
    for (const u of Object.values(get().customIcons)) URL.revokeObjectURL(u);
    set({ customIcons: {} });
    void localDB.put('settings', { key: 'customIcons', value: {} });
  },
}));

/** 解析后的实际主题（auto 跟随系统） */
export function selectResolvedTheme(theme: ThemeMode, systemDark: boolean): ResolvedTheme {
  if (theme === 'auto') return systemDark ? 'dark' : 'light';
  return theme;
}

/** 由预设 id + 自定义 URL 解析壁纸背景样式（手机壳/锁屏/前景明暗共用，故导出）。
 *  自定义优先；预设 css 可能是 background 简写，需拆解。
 *  始终带 backgroundColor 底色：PNG 壁纸异步加载/解码前先铺不透明纯色，
 *  否则锁屏/主屏头几帧透明，会透出下层界面（刷新时主界面一闪而过的根因） */
export function resolveWallpaperStyle(presetId: string, customUrl: string | null): CSSProperties {
  if (customUrl) {
    return {
      backgroundColor: '#1c1c1e',
      backgroundImage: `url(${customUrl})`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      backgroundRepeat: 'no-repeat',
    };
  }
  const preset = WALLPAPER_PRESETS.find((w) => w.id === presetId) ?? WALLPAPER_PRESETS[0];
  // 预设 css 可能是 background 简写（如 "url(...) center / cover no-repeat"），
  // 不能整体赋给 backgroundImage（浏览器会丢弃整条声明），需拆解
  if (preset.css.startsWith('url(')) {
    const end = preset.css.indexOf(')');
    const url = end > 4 ? preset.css.slice(4, end) : '';
    return {
      backgroundColor: preset.base,
      backgroundImage: `url(${url})`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      backgroundRepeat: 'no-repeat',
    };
  }
  return { backgroundColor: preset.base, backgroundImage: preset.css };
}

/** 主屏幕壁纸背景样式（手机壳用）。锁屏/前景明暗实测也需要它，故导出 */
export function useWallpaperStyle(): CSSProperties {
  const wallpaperPreset = useSettings((s) => s.wallpaperPreset);
  const customWallpaperUrl = useSettings((s) => s.customWallpaperUrl);
  return useMemo(
    () => resolveWallpaperStyle(wallpaperPreset, customWallpaperUrl),
    [customWallpaperUrl, wallpaperPreset]
  );
}

/**
 * 锁屏壁纸（样式 + 明暗）：锁屏壁纸与主屏幕壁纸完全独立，永远用自己的预设/自定义，
 * 不再跟随主屏幕。手机壳壁纸层是主屏幕壁纸，锁屏自绘壁纸层盖住主屏幕。
 */
export function useLockWallpaper(): { style: CSSProperties; light: boolean } {
  const lockPreset = useSettings((s) => s.lockWallpaperPreset);
  const lockCustom = useSettings((s) => s.lockCustomWallpaperUrl);
  return useMemo(() => {
    if (lockCustom) {
      return {
        style: {
          backgroundImage: `url(${lockCustom})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        } as CSSProperties,
        light: false, // 自定义壁纸按深色处理（与主屏逻辑一致）
      };
    }
    const preset = WALLPAPER_PRESETS.find((w) => w.id === lockPreset);
    return {
      style: resolveWallpaperStyle(preset?.id ?? WALLPAPER_PRESETS[0].id, null),
      light: preset?.light ?? false,
    };
  }, [lockCustom, lockPreset]);
}

// ---------------- 壁纸亮度实测（锁屏文字跟随背景色） ----------------

/** 区域平均亮度高于该值视为偏浅（该区域文字用黑色） */
const LIGHT_LUMINANCE_THRESHOLD = 0.5;

/** 图片壁纸亮度实测结果的模块级缓存（url → 三区域结果）：
 *  同一张壁纸被多处独立 hook消费（图标底座 ×N / 锁屏 / 状态栏 / 页点），
 *  共享缓存避免每个实例重复解码测量；后挂载的实例（如打开 Spotlight/多任务）
 *  首帧即命中，不会闪「测量中回退静态标记」的错误颜色。上限 32 条防泄漏 */
const wallpaperLightCache = new Map<string, { top: boolean; bottom: boolean; all: boolean }>();
const WALLPAPER_LIGHT_CACHE_MAX = 32;

/** 用已解码的图片实测三区域亮度并写入共享缓存（与 useMeasuredWallpaperLight 同一算法）。
 *  开机预热调用：锁屏/主屏挂载首帧即拿到正确前景色，不闪「测量中回退静态标记」的跳变 */
function measureWallpaperLightInto(url: string, img: HTMLImageElement): void {
  if (wallpaperLightCache.has(url)) return;
  try {
    const W = 32;
    const H = 64;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, W, H);
    const { data } = ctx.getImageData(0, 0, W, H);
    const rowLum: number[] = [];
    for (let y = 0; y < H; y++) {
      let sum = 0;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        sum += luminanceOf([data[i], data[i + 1], data[i + 2]]);
      }
      rowLum.push(sum / W);
    }
    const avgRows = (a: number, b: number) => {
      let sum = 0;
      for (let y = a; y < b; y++) sum += rowLum[y];
      return sum / (b - a);
    };
    if (wallpaperLightCache.size >= WALLPAPER_LIGHT_CACHE_MAX) {
      wallpaperLightCache.delete(wallpaperLightCache.keys().next().value as string);
    }
    wallpaperLightCache.set(url, {
      top: avgRows(0, Math.floor(H * 0.35)) > LIGHT_LUMINANCE_THRESHOLD,
      bottom: avgRows(Math.floor(H * 0.86), H) > LIGHT_LUMINANCE_THRESHOLD,
      all: avgRows(0, H) > LIGHT_LUMINANCE_THRESHOLD,
    });
  } catch {
    // 画布被污染等异常：静默放弃，hook 内回退预设静态标记
  }
}

/**
 * 开机预载壁纸（修复刚打开网页时锁屏「闪一下」）：
 * 黑屏开机门控期间把主屏/锁屏壁纸图提前拉取解码并预热亮度实测缓存，
 * 锁屏/主屏挂载首帧即完整壁纸 + 正确前景色，不再「先铺底色 → 图片弹入」。
 * data:/blob: 之外全部适用（data URL 无网络请求无需预载）；
 * 整体带超时兜底，最坏多等 timeoutMs 即放行，绝不卡死开机。
 */
async function preloadWallpapersForBoot(urls: (string | null | undefined)[], timeoutMs = 1500): Promise<void> {
  const list = [...new Set(urls.filter((u): u is string => !!u && !u.startsWith('data:')))];
  if (list.length === 0) return;
  const work = list.map(
    (url) =>
      new Promise<void>((res) => {
        const img = new Image();
        img.onload = () => {
          measureWallpaperLightInto(url, img);
          res();
        };
        img.onerror = () => res();
        img.src = url;
      })
  );
  await Promise.race([Promise.all(work), new Promise<void>((r) => setTimeout(r, timeoutMs))]);
}

export interface WallpaperLightness {
  /** 顶部区域（状态栏/日期/大时钟/小组件，0–35%）是否偏浅：true=用黑字 */
  top: boolean | null;
  /** 底部区域（上滑提示/快捷按钮/Home 横杠，86–100%）是否偏浅：true=用黑字 */
  bottom: boolean | null;
  /** 整体平均亮度是否偏浅（主屏图标标签/页点分布在全屏，用整体判定）：true=用黑字 */
  all: boolean | null;
}

/** 从 backgroundImage 里提取第一张 url(...) 的图片地址 */
function bgImageUrlOf(bgImage: string): string | null {
  const m = bgImage.match(/url\((['"]?)([^'")]+)\1\)/);
  return m ? m[2] : null;
}

/** 解析 CSS 颜色为 [r,g,b]（支持 #rgb/#rrggbb/#rrggbbaa 与 rgb()/rgba()） */
function parseCssColor(input: string): [number, number, number] | null {
  const s = input.trim();
  let m = s.match(/^#([0-9a-f]{3,8})$/i);
  if (m) {
    let hex = m[1];
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join('');
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    return null;
  }
  m = s.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
      return [parts[0], parts[1], parts[2]];
    }
  }
  return null;
}

function luminanceOf([r, g, b]: [number, number, number]): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * 分区域实测壁纸亮度（锁屏文字随背景变色）：
 * - 图片壁纸：解码后缩到 32×64 逐行取 Rec.709 亮度，顶部 0–35%（状态栏/时钟/小组件）与
 *   底部 86–100%（上滑提示/快捷按钮/Home 横杠）分别求均值 —— 解决「上亮下暗」壁纸
 *   （如雾山上白山+下深林）一刀切判色导致某端文字看不清的问题；
 * - 纯色/渐变壁纸：解析样式里的色值，按出现顺序（渐变自上而下）前半=顶/后半=底；
 * 返回 true=偏浅（黑字）/ false=偏深（白字）/ null=测量中或失败（调用方回退预设静态标记）。
 */
export function useMeasuredWallpaperLight(style: CSSProperties): WallpaperLightness {
  const bgImage = typeof style.backgroundImage === 'string' ? style.backgroundImage : '';
  const bgColor = typeof style.backgroundColor === 'string' ? style.backgroundColor : '';
  const url = useMemo(() => bgImageUrlOf(bgImage), [bgImage]);

  // 纯色/渐变壁纸：同步纯函数推导
  const colorLight = useMemo<WallpaperLightness>(() => {
    if (url) return { top: null, bottom: null, all: null }; // 图片壁纸走异步实测
    const tokens = `${bgColor} ${bgImage}`.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\)/g) ?? [];
    const lums = tokens
      .map(parseCssColor)
      .filter((c): c is [number, number, number] => c !== null)
      .map(luminanceOf);
    if (lums.length === 0) return { top: null, bottom: null, all: null };
    const half = Math.max(1, Math.ceil(lums.length / 2));
    const avg = (arr: number[]) => arr.reduce((acc, v) => acc + v, 0) / arr.length;
    return {
      top: avg(lums.slice(0, half)) > LIGHT_LUMINANCE_THRESHOLD,
      bottom: avg(lums.slice(Math.max(0, lums.length - half))) > LIGHT_LUMINANCE_THRESHOLD,
      all: avg(lums) > LIGHT_LUMINANCE_THRESHOLD,
    };
  }, [bgColor, bgImage, url]);

  // 图片壁纸：解码后异步实测。结果绑定当时的 url，防止换壁纸瞬间新旧串值
  const [imgState, setImgState] = useState<{ url: string; top: boolean; bottom: boolean; all: boolean } | null>(null);
  useEffect(() => {
    if (!url) return;
    // 共享缓存已命中：渲染时已同步消费，无需重复解码测量
    if (wallpaperLightCache.has(url)) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      try {
        const W = 32;
        const H = 64;
        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return; // 保持 null → 回退静态标记
        ctx.drawImage(img, 0, 0, W, H);
        const { data } = ctx.getImageData(0, 0, W, H);
        const rowLum: number[] = [];
        for (let y = 0; y < H; y++) {
          let sum = 0;
          for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            sum += luminanceOf([data[i], data[i + 1], data[i + 2]]);
          }
          rowLum.push(sum / W);
        }
        const avgRows = (a: number, b: number) => {
          let sum = 0;
          for (let y = a; y < b; y++) sum += rowLum[y];
          return sum / (b - a);
        };
        const result = {
          top: avgRows(0, Math.floor(H * 0.35)) > LIGHT_LUMINANCE_THRESHOLD,
          bottom: avgRows(Math.floor(H * 0.86), H) > LIGHT_LUMINANCE_THRESHOLD,
          all: avgRows(0, H) > LIGHT_LUMINANCE_THRESHOLD,
        };
        // 写入共享缓存（简单上限淘汰，防长会话换壁纸累积泄漏）
        if (wallpaperLightCache.size >= WALLPAPER_LIGHT_CACHE_MAX) {
          wallpaperLightCache.delete(wallpaperLightCache.keys().next().value as string);
        }
        wallpaperLightCache.set(url, result);
        setImgState({ url, ...result });
      } catch {
        // 画布被污染等异常：保持 null 回退静态标记
      }
    };
    img.onerror = () => {
      if (!cancelled) setImgState(null);
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (url) {
    // 共享缓存命中：同步返回（后挂载的图标/多任务/Spotlight 首帧即拿到结果，
    // 不闪「测量中回退静态标记」的错误颜色，也避免 effect 内 setState）
    const cached = wallpaperLightCache.get(url);
    if (cached) return cached;
    return imgState && imgState.url === url
      ? { top: imgState.top, bottom: imgState.bottom, all: imgState.all }
      : { top: null, bottom: null, all: null };
  }
  return colorLight;
}

const darkMQ =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

/** 是否为系统深色模式（useSyncExternalStore 安全订阅） */
export function useSystemDark(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (!darkMQ) return () => undefined;
      darkMQ.addEventListener('change', onChange);
      return () => darkMQ.removeEventListener('change', onChange);
    },
    () => darkMQ?.matches ?? false,
    () => false
  );
}

// ---------------- UI Store ----------------

export type AppId =
  | 'chat'
  | 'wechat'
  | 'taobao'
  | 'phone'
  | 'photos'
  | 'camera'
  | 'music'
  | 'browser'
  | 'weather'
  | 'clock'
  | 'themes'
  | 'files'
  | 'reminders'
  | 'calculator'
  | 'notes'
  | 'calendar'
  | 'recorder'
  | 'contacts'
  | 'settings'
  | 'appstore'
  | 'memory'
  | 'worldbook'
  | 'meituan'
  | 'couple'
  | 'cottage'
  | 'forum'
  | 'reading'
  
  | 'review'
  | 'jumpjump'
  | 'ddz'
  | 'gomoku'
  | 'drawguess'
  | 'undercover'
  | 'tastatus'
  | 'phonepeek'
  | 'turtlesoup'
  | 'idiom'
  | 'liarbar'
  | 'monopoly'
  | 'aeroplane'
  | 'gamehub'
  | 'gamerecord';

export type AppPhase = 'closed' | 'opening' | 'open' | 'closing';

/** 多任务卡片上限（最新在前） */
const MAX_RECENT_APPS = 6;

interface UIState {
  activeApp: AppId | null;
  phase: AppPhase;
  /** 最近使用过的 App（第三十七轮：切换器已删，仅供 AI 感知上报「最近用过」；最新在前） */
  recentApps: AppId[];
  /** v4.9.124 机主令「游戏中心点进去有个游戏再返回，怎么返回的是主页面」：从游戏中心 switchToApp 进游戏时记下来源，
   *  游戏里按返回 = 回游戏中心（而不是回主屏）；上滑回主屏 / 从主屏打开 App 都会清掉 */
  returnTo: AppId | null;
  /** 【已废弃】多任务切换器开关——第三十七轮整件删除，恒 false（保留字段防外部读点报错） */
  switcherOpen: boolean;
  /** 锁屏是否激活（页面加载即锁定；锁定时覆盖全部交互） */
  locked: boolean;
  /** 熄屏（电源键：亮屏锁定 ↔ 熄屏，黑屏遮罩） */
  screenOff: boolean;
  /** 锁屏直达相机（不解锁，关闭相机回锁屏） */
  lockCameraOpen: boolean;
  /** 锁屏手电筒补光开启（全屏白，前景需转黑） */
  torchOpen: boolean;
  /** 闹钟响铃弹层全屏显示中（背景色，前景随主题） */
  alarmRinging: boolean;
  /** 电话 App 通话全屏层显示中（深色背景，状态栏/Home 横杠需白前景） */
  callActive: boolean;
  /** 主屏幕编辑（抖动）模式进行中：底部边缘上滑手势不触发回主屏 */
  homeEdit: boolean;
  /** by='ai'（缺省 'user'）：AI/工具自主拉起——感知计数不算机主自己打开（v6.6 口径根修） */
  openApp: (id: AppId, by?: 'user' | 'ai') => void;
  closeApp: () => void;
  /** 【已废弃】切换器已删——保留空实现防旧调用点报错（恒无动作） */
  openSwitcher: () => void;
  /** 【已废弃】同上 */
  closeSwitcher: () => void;
  /** 退出前台 App 回主屏幕（底部上滑手势调用——iOS 同语义） */
  exitForegroundApp: () => void;
  /** 跨 App 直达：切到该 App（无论当前是否已有 App 在前台）；by 同 openApp（AI 拉起不计机主次数） */
  switchToApp: (id: AppId, by?: 'user' | 'ai') => void;
  /** 解锁（锁屏上滑验证通过） */
  unlock: () => void;
  /** 立即锁定（关闭一切 App/切换器/锁屏相机，回到锁屏） */
  lock: () => void;
  /** 电源键：熄屏 ↔ 亮屏锁定 */
  pressPower: () => void;
  setLockCameraOpen: (v: boolean) => void;
  setTorchOpen: (v: boolean) => void;
  setAlarmRinging: (v: boolean) => void;
  setCallActive: (v: boolean) => void;
  /** 跨 App 跳转：电话 App 联系人详情点「信息」→ 打开信息 App 后自动进入该联系人会话（相当于添加好友），消费后置回 null */
  pendingChatContact: string | null;
  setPendingChatContact: (id: string | null) => void;
  /** 跨 App 跳转：微信好友详情页「朋友资料」→ 打开联系人 App 后直接进入该联系人的编辑页，消费后置回 null */
  pendingContactEdit: string | null;
  setPendingContactEdit: (id: string | null) => void;
  /** 跨 App 跳转：世界书「绑定角色」名单为空的「去创建」→ 打开联系人 App 后直接进入对应类型的新建表单（恒为 char），消费后置回 null */
  pendingContactCreate: 'char' | 'user' | 'npc' | null;
  setPendingContactCreate: (v: 'char' | 'user' | 'npc' | null) => void;
  /** 跨 App 跳转：微信搜索页网络结果 → 打开浏览器 App 后直接导航到该网页，消费后置回 null */
  pendingBrowserUrl: string | null;
  setPendingBrowserUrl: (url: string | null) => void;
  /** 跨 App 跳转：X 论坛「生图模型」入口等 → 打开设置 App 后直接进入指定设置页（如 imggen 图像生成），消费后置回 null */
  pendingSettingsPage: string | null;
  setPendingSettingsPage: (v: string | null) => void;
}

export const useUI = create<UIState>((set, get) => ({
  activeApp: null,
  phase: 'closed',
  recentApps: [],
  returnTo: null,
  switcherOpen: false,
  locked: true,
  screenOff: false,
  lockCameraOpen: false,
  torchOpen: false,
  alarmRinging: false,
  callActive: false,
  homeEdit: false,
  pendingChatContact: null,
  setPendingChatContact: (v) => {
    set({ pendingChatContact: v });
  },
  pendingContactEdit: null,
  setPendingContactEdit: (v) => {
    set({ pendingContactEdit: v });
  },
  pendingContactCreate: null,
  setPendingContactCreate: (v) => {
    set({ pendingContactCreate: v });
  },
  pendingBrowserUrl: null,
  setPendingBrowserUrl: (v) => {
    set({ pendingBrowserUrl: v });
  },
  pendingSettingsPage: null,
  setPendingSettingsPage: (v) => {
    set({ pendingSettingsPage: v });
  },
  openApp: (id, by) => {
    if (get().locked) return; // 锁屏时禁止打开 App（锁屏直达相机走 lockCameraOpen）
    if (get().activeApp || get().phase !== 'closed') return;
    // v6.6 聊天锁：锁定期切去别的 App（非白名单）→ 拦回 + TA 知道次数（目标即聊天 App 本身放行）
    if (attemptLeaveChat('switch', { callActive: get().callActive, alarmRinging: get().alarmRinging }, id)) return;
    // v1.9.21 吃醋锁网页降级：被 TA 冻结的 App 拦截打开，并弹全屏锁定提示（与真机 pm suspend 后点灰图标同体验）
    if (blockWebAppOpen(id, by)) return;
    set({
      activeApp: id,
      phase: 'opening',
      switcherOpen: false,
      returnTo: null, // 从主屏打开：没有「上一站」
      recentApps: [id, ...get().recentApps.filter((a) => a !== id)].slice(0, MAX_RECENT_APPS),
    });
    // Task 2 应用实时感知：机主在模拟器里打开 App → 事件进感知流（web-sim 源，与真机
    // native 事件同流；reportSimAppOpen 内部过两级隐私闸+噪声过滤，fire-and-forget 静默）
    // v6.6 口径：by='ai' 标记被动打开（AI 拉起不算「TA 点了 X 次」）
    void (async () => {
      const m = await import('@/lib/ios/app-awareness');
      m.reportSimAppOpen(id, by);
    })().catch(() => {});
    // v4.5.0 虚拟返回栈全局层：主屏→App 这一层入栈（弹栈=closeApp 回主屏；
    // 聊天锁拦截时 closeApp 无效但返回仍算消费——「按返回无反应+TA 知道」语义不变）
    pushScreen('app:' + id, () => {
      useUI.getState().closeApp();
      return true;
    }, 'app:' + id);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (useUI.getState().phase === 'opening') set({ phase: 'open' });
      });
    });
  },
  closeApp: () => {
    if (get().locked) return;
    if (!get().activeApp || get().phase === 'closing') return;
    // v6.6 聊天锁：被锁在聊天 App 里按「返回/回主屏」→ 拦回（无反应）+ TA 知道（机主令方案 B）
    if (attemptLeaveChat('back', { callActive: get().callActive, alarmRinging: get().alarmRinging })) return;
    // v4.5.0 虚拟返回栈：App 以任何途径关闭 → 该 App 贡献的全部虚拟层整组清掉
    pruneVirtualStack('app:' + get().activeApp);
    // v4.9.124 从游戏中心进来的游戏：返回 = 回游戏中心（不回主屏）
    const back = get().returnTo;
    if (back && back !== get().activeApp) {
      set({ activeApp: back, phase: 'open', returnTo: null, recentApps: [back, ...get().recentApps.filter((a) => a !== back)].slice(0, MAX_RECENT_APPS) });
      pushScreen('app:' + back, () => { useUI.getState().closeApp(); return true; }, 'app:' + back);
      return;
    }
    set({ phase: 'closing', returnTo: null });
    window.setTimeout(() => {
      if (useUI.getState().phase === 'closing') set({ activeApp: null, phase: 'closed' });
    }, 380);
  },
  openSwitcher: () => {
    // 第三十七轮：多任务切换器整件删除（Android WebView 卡片渲染始终不稳）。
    // 本 action 保留为空实现——防旧调用点（如有）报错；切换器永不打开。
  },
  closeSwitcher: () => {
    // 同上：恒无动作（switcherOpen 永远 false）
  },
  exitForegroundApp: () => {
    // v6.6 聊天锁：底部上滑回主屏同样拦（与返回键同口径）
    if (attemptLeaveChat('home', { callActive: get().callActive, alarmRinging: get().alarmRinging })) return;
    // v4.5.0 虚拟返回栈：上滑退主屏 = App 关闭，整组清（与 closeApp 同口径）
    if (get().activeApp) pruneVirtualStack('app:' + get().activeApp);
    if (get().activeApp) set({ activeApp: null, phase: 'closed', returnTo: null });
  },
  switchToApp: (id, by) => {
    if (get().locked) return;
    // v6.6 聊天锁：锁定期跨 App 直达去别的 App → 拦回（by='ai' 的拉起放行——那是 TA 把你拽回来/拽进去）
    if (by !== 'ai' && attemptLeaveChat('switch', { callActive: get().callActive, alarmRinging: get().alarmRinging }, id)) return;
    if (blockWebAppOpen(id, by)) return; // v1.9.21：多任务切换/跨 App 跳转同样拦截冻结 App
    // v4.5.0 虚拟返回栈：切 App = 旧 App 整组清 + 新 App 这一层入栈
    if (get().activeApp && get().activeApp !== id) pruneVirtualStack('app:' + get().activeApp);
    // v4.9.124 从游戏中心点进游戏 → 记下「上一站」，游戏里按返回回游戏中心；切到别的地方则清掉
    const prev = get().activeApp;
    const returnTo = id === 'gamehub' ? null : prev === 'gamehub' ? 'gamehub' : prev === id ? get().returnTo : null;
    set({
      activeApp: id,
      phase: 'open',
      switcherOpen: false,
      returnTo,
      recentApps: [id, ...get().recentApps.filter((a) => a !== id)].slice(0, MAX_RECENT_APPS),
    });
    // Task 2 应用实时感知：跨 App 直达/多任务切换同样是「打开了一个 App」（web-sim 源）
    // v6.6 口径：by='ai' 标记被动打开（AI 拉起不算「TA 点了 X 次」）
    void (async () => {
      const m = await import('@/lib/ios/app-awareness');
      m.reportSimAppOpen(id, by);
    })().catch(() => {});
    pushScreen('app:' + id, () => {
      useUI.getState().closeApp();
      return true;
    }, 'app:' + id);
  },
  unlock: () => {
    set({ locked: false, screenOff: false, lockCameraOpen: false, torchOpen: false });
  },
  lock: () => {
    // v4.5.0 虚拟返回栈：锁屏清台（关闭一切前台界面）→ 全部虚拟层清空
    if (get().activeApp) pruneVirtualStack('app:' + get().activeApp);
    set({
      locked: true,
      screenOff: false,
      lockCameraOpen: false,
      torchOpen: false,
      activeApp: null,
      phase: 'closed',
      switcherOpen: false,
    });
  },
  pressPower: () => {
    const s = get();
    const lockScreen = useSettings.getState().lockConfig.lockScreen;
    if (s.screenOff) {
      // 熄屏 → 亮屏：有锁屏回锁定界面；无锁屏保持原界面（亮屏不算逃逸——可能是回来回消息）
      set(lockScreen ? { screenOff: false, locked: true } : { screenOff: false });
    } else {
      // v6.6 聊天锁：醒着按电源键=想熄屏跑路 → 拦回 + TA 知道（来电/闹钟白名单在 attemptLeaveChat 内）
      if (attemptLeaveChat('power', { callActive: s.callActive, alarmRinging: s.alarmRinging })) return;
    }
    if (s.screenOff) return;
    if (lockScreen) {
      // 熄屏并锁定（退出一切前台界面）
      // v4.5.0 虚拟返回栈：熄屏锁清台 → 全部虚拟层清空
      if (get().activeApp) pruneVirtualStack('app:' + get().activeApp);
      set({
        screenOff: true,
        locked: true,
        lockCameraOpen: false,
        torchOpen: false,
        activeApp: null,
        phase: 'closed',
        switcherOpen: false,
      });
    } else {
      // 无锁屏：仅熄屏，保留当前界面
      set({ screenOff: true });
    }
  },
  setLockCameraOpen: (v) => {
    set({ lockCameraOpen: v });
  },
  setTorchOpen: (v) => {
    set({ torchOpen: v });
  },
  setAlarmRinging: (v) => {
    set({ alarmRinging: v });
  },
  setCallActive: (v) => {
    set({ callActive: v });
  },
}));
