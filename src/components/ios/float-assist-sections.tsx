'use client';

/**
 * 悬浮助手共享控制区块（v4.9.11 机主令「点击悬浮球在旁边出现一个面板，里面有 API 设置
 * （包括识图模型，语音模型，生图模型），可以选择字体大小，悬浮球大小，透明度，听歌
 * （可以选择歌曲，开启歌曲，前进后退歌曲）」）。
 *
 * 同一套区块两处复用：
 * - AssistiveTools 悬浮球旁的悬浮助手面板（贴球弹出的快速控制台）；
 * - 设置 › 悬浮工具 › 悬浮助手 独立页（预览 + 全量控制）。
 *
 * 区块速览：
 * - FAApiModelsSection：识图 / 语音 / 生图三类模型快切（内置 + 用户预设 chips，
 *   点选立即生效；「详情」跳完整设置页）；
 * - FAFontSizeSection：字体大小四档（小/标准/大/特大 → appFontScale）；
 * - FABallTuneSection：悬浮球大小（0.8~1.6）+ 透明度（0.35~1）双滑杆；
 * - FAMusicSection：听歌（当前歌 + 上/播放/下 + 进度条 + 歌曲列表）。
 */

import { useMemo } from 'react';
import {
  AudioLines,
  ChevronsLeft,
  ChevronsRight,
  ImagePlus,
  Music,
  Pause,
  Play,
  ScanEye,
} from 'lucide-react';
import { useSettings } from '@/lib/ios/store';
import { useMusic } from '@/lib/ios/music-store';
import type { NcmSong } from '@/lib/ios/music-api';
// 内置预设（与识图/生图设置页同一份常量，快切与完整页行为一致）
import { BUILTIN_VISION_PRESETS } from '@/components/apps/settings/vision';
import { BUILTIN_IMGGEN_PRESET } from '@/components/apps/settings/imagegen';
import { Slider } from '@/components/ui/slider';

/** 区块标题行（v4.9.13 灰白线条风：裸线性图标，无圆片底） */
export function FASectionTitle({ icon, children, right }: { icon: React.ReactNode; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-1 pb-1.5 pt-0.5">
      <span
        aria-hidden
        className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-zinc-500 dark:text-zinc-300"
      >
        {icon}
      </span>
      <span className="text-[13px] font-bold text-foreground">{children}</span>
      {right ? <span className="ml-auto min-w-0 truncate text-[11px] text-muted-foreground">{right}</span> : null}
    </div>
  );
}

/** 小胶囊 chip（预设选项：v4.9.13 灰白风——选中 = 深灰底反白，未选 = 灰白轻底，均无描边） */
function FaChip({
  active,
  onClick,
  children,
  title,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`shrink-0 rounded-full px-3 py-[5px] text-[11.5px] font-semibold transition-all active:scale-95 ${
        active
          ? 'bg-zinc-800 text-white dark:bg-zinc-100 dark:text-zinc-900'
          : 'bg-zinc-500/[0.10] text-foreground/80 hover:bg-zinc-500/[0.18] dark:bg-white/[0.10] dark:text-white/85 dark:hover:bg-white/[0.16]'
      }`}
    >
      {children}
    </button>
  );
}

/* ============================== API 模型快切 ============================== */

/** 语音模型服务商展示名 */
function ttsProviderLabel(p: string): string {
  if (p === 'builtin') return '内置语音';
  if (p === 'minimax') return 'MiniMax';
  if (p === 'openai') return 'OpenAI 兼容';
  if (p === 'fishaudio') return 'Fish Audio';
  return p;
}

const TTS_PROVIDERS = ['builtin', 'minimax', 'openai', 'fishaudio'] as const;

/**
 * API 设置（识图 / 语音 / 生图模型快切）：
 * 每类一行「当前模型 + 预设 chips」，点选立即写入全局配置（与完整设置页同一套 setter，
 * Key 语义保持：识图预设切地址+模型不动 Key；语音切服务商走槽位快照；生图预设整份应用）。
 */
export function FAApiModelsSection({ onOpenFull }: { onOpenFull?: (page: 'vision' | 'voice' | 'imggen') => void }) {
  const visionConfig = useSettings((s) => s.visionConfig);
  const visionPresets = useSettings((s) => s.visionPresets);
  const updateVisionConfig = useSettings((s) => s.updateVisionConfig);
  const ttsConfig = useSettings((s) => s.ttsConfig);
  const switchTtsProvider = useSettings((s) => s.switchTtsProvider);
  const imgGenConfig = useSettings((s) => s.imgGenConfig);
  const imgGenPresets = useSettings((s) => s.imgGenPresets);
  const updateImgGenConfig = useSettings((s) => s.updateImgGenConfig);

  const visionChips = useMemo(
    () => [...BUILTIN_VISION_PRESETS.map((p) => ({ name: p.name, baseUrl: p.baseUrl, model: p.model })), ...visionPresets.map((p) => ({ name: p.name, baseUrl: p.config.baseUrl, model: p.config.model }))],
    [visionPresets],
  );
  const imgChips = useMemo(
    () => [{ name: BUILTIN_IMGGEN_PRESET.name, preset: BUILTIN_IMGGEN_PRESET }, ...imgGenPresets.map((p) => ({ name: p.name, preset: p }))],
    [imgGenPresets],
  );

  return (
    <div data-testid="fa-api-section">
      <FASectionTitle icon={<ScanEye className="h-[15px] w-[15px]" strokeWidth={2} />} right={onOpenFull ? undefined : undefined}>
        API 设置
        {onOpenFull ? (
          <span className="ml-2 flex gap-1.5 normal-case">
            <button
              type="button"
              onClick={() => onOpenFull('vision')}
              className="rounded-full bg-zinc-500/[0.10] px-2 py-[3px] text-[10px] font-medium text-zinc-600 dark:bg-white/[0.10] dark:text-zinc-200"
            >
              识图详情
            </button>
            <button
              type="button"
              onClick={() => onOpenFull('voice')}
              className="rounded-full bg-zinc-500/[0.10] px-2 py-[3px] text-[10px] font-medium text-zinc-600 dark:bg-white/[0.10] dark:text-zinc-200"
            >
              语音详情
            </button>
            <button
              type="button"
              onClick={() => onOpenFull('imggen')}
              className="rounded-full bg-zinc-500/[0.10] px-2 py-[3px] text-[10px] font-medium text-zinc-600 dark:bg-white/[0.10] dark:text-zinc-200"
            >
              生图详情
            </button>
          </span>
        ) : null}
      </FASectionTitle>
      <div className="rounded-[22px] bg-zinc-500/[0.09] p-2 backdrop-blur-xl dark:bg-white/[0.07]" data-fa-group="api">
        {/* 识图模型 */}
        <p className="px-1.5 pb-1 pt-0.5 text-[10.5px] text-muted-foreground">
          识图模型 · 当前 <span className="font-semibold text-foreground/80">{visionConfig.model || '未设置'}</span>
        </p>
        <div className="flex flex-wrap gap-1.5 pb-1">
          {visionChips.map((c) => (
            <FaChip
              key={`v-${c.name}-${c.model}`}
              active={visionConfig.baseUrl.trim() === c.baseUrl && visionConfig.model.trim() === c.model}
              onClick={() => updateVisionConfig({ baseUrl: c.baseUrl, model: c.model })}
              title={`${c.name} · ${c.model}`}
            >
              {c.name}
            </FaChip>
          ))}
        </div>
        {/* 语音模型 */}
        <p className="mt-1.5 px-1.5 pb-1 pt-1 text-[10.5px] text-muted-foreground">
          语音模型 · 当前 <span className="font-semibold text-foreground/80">{ttsProviderLabel(ttsConfig.provider)}</span>
        </p>
        <div className="flex flex-wrap gap-1.5 pb-1">
          {TTS_PROVIDERS.map((p) => (
            <FaChip key={p} active={ttsConfig.provider === p} onClick={() => switchTtsProvider(p)}>
              {ttsProviderLabel(p)}
            </FaChip>
          ))}
        </div>
        {/* 生图模型 */}
        <p className="mt-1.5 px-1.5 pb-1 pt-1 text-[10.5px] text-muted-foreground">
          生图模型 · 当前 <span className="font-semibold text-foreground/80">{imgGenConfig.model || '未设置'}</span>
        </p>
        <div className="flex flex-wrap gap-1.5 pb-1">
          {imgChips.map((c) => (
            <FaChip
              key={`i-${c.preset.id}`}
              active={imgGenConfig.baseUrl.trim() === c.preset.config.baseUrl && imgGenConfig.model.trim() === c.preset.config.model}
              onClick={() =>
                updateImgGenConfig({
                  mode: c.preset.config.mode,
                  baseUrl: c.preset.config.baseUrl,
                  apiKey: c.preset.config.apiKey,
                  model: c.preset.config.model,
                  size: c.preset.config.size,
                  quality: c.preset.config.quality,
                })
              }
              title={`${c.name} · ${c.preset.config.model}`}
            >
              {c.name}
            </FaChip>
          ))}
        </div>
        <p className="px-1.5 pb-0.5 pt-1 text-[10px] leading-relaxed text-muted-foreground/75">
          点选立即生效（识图/生图保留已填 Key；语音切服务商自动快照各家配置）。Key 与完整参数在详情页填。
        </p>
      </div>
    </div>
  );
}

/* ============================== 字体大小 ============================== */

const FONT_STEPS = [
  { label: '小', v: 0.9 },
  { label: '标准', v: 1 },
  { label: '大', v: 1.15 },
  { label: '特大', v: 1.3 },
] as const;

export function FAFontSizeSection() {
  const appFontScale = useSettings((s) => s.appFontScale);
  const setAppFontScale = useSettings((s) => s.setAppFontScale);
  return (
    <div data-testid="fa-font-section">
      <FASectionTitle icon={<span className="text-[10px] font-black">Aa</span>} right={`当前 ${Math.round(appFontScale * 100)}%`}>
        字体大小
      </FASectionTitle>
      <div className="flex items-center gap-1.5 rounded-full bg-zinc-500/[0.09] p-1 backdrop-blur-xl dark:bg-white/[0.07]">
        {FONT_STEPS.map((s) => (
          <button
            key={s.label}
            type="button"
            aria-pressed={Math.abs(appFontScale - s.v) < 0.001}
            onClick={() => setAppFontScale(s.v)}
            className={`flex-1 rounded-full py-[6px] text-[12px] font-semibold transition-all active:scale-95 ${
              Math.abs(appFontScale - s.v) < 0.001
                ? 'bg-zinc-800 text-white dark:bg-zinc-100 dark:text-zinc-900'
                : 'text-foreground/75 hover:bg-zinc-500/[0.10] dark:text-white/75 dark:hover:bg-white/[0.10]'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ============================== 悬浮球大小 / 透明度 ============================== */

export function FABallTuneSection() {
  const scale = useSettings((s) => s.floatBallScale);
  const setScale = useSettings((s) => s.setFloatBallScale);
  const opacity = useSettings((s) => s.floatBallOpacity);
  const setOpacity = useSettings((s) => s.setFloatBallOpacity);
  return (
    <div data-testid="fa-tune-section">
      <FASectionTitle icon={<span className="block h-[13px] w-[13px] rounded-full bg-current opacity-80" aria-hidden />} right="工具球 · 浏览器球">
        悬浮球调节
      </FASectionTitle>
      {/* v4.9.17 蓝灰白卡（与悬浮助手页版式一致；仅该页使用） */}
      <div className="space-y-3 rounded-[16px] bg-slate-50 p-3 ring-1 ring-slate-200/60 dark:bg-white/[0.05] dark:ring-slate-300/10">
        <div>
          <div className="flex items-center justify-between pb-1.5 text-[11px]">
            <span className="text-slate-500 dark:text-slate-400">大小</span>
            <span className="font-semibold tabular-nums text-slate-700 dark:text-slate-200">{Math.round(scale * 100)}%</span>
          </div>
          <Slider value={[scale]} min={0.8} max={1.6} step={0.05} onValueChange={(v) => setScale(v[0] ?? 1)} aria-label="悬浮球大小" data-testid="fa-tune-scale" />
        </div>
        <div>
          <div className="flex items-center justify-between pb-1.5 text-[11px]">
            <span className="text-slate-500 dark:text-slate-400">透明度</span>
            <span className="font-semibold tabular-nums text-slate-700 dark:text-slate-200">{Math.round(opacity * 100)}%</span>
          </div>
          <Slider value={[opacity]} min={0.35} max={1} step={0.05} onValueChange={(v) => setOpacity(v[0] ?? 1)} aria-label="悬浮球透明度" data-testid="fa-tune-opacity" />
        </div>
      </div>
    </div>
  );
}

/* ============================== 听歌 ============================== */

/** 歌名 - 歌手（兼容新旧字段） */
export function songLabel(s: NcmSong): string {
  const artists =
    s.artists?.map((a) => a.name).filter(Boolean).join('/') ||
    (s.ar ? (Array.isArray(s.ar) ? s.ar.map((a) => a.name).join('/') : s.ar.name) : '') ||
    '';
  return artists ? `${s.name} - ${artists}` : s.name;
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * 听歌（机主令：可以选择歌曲，开启歌曲，前进后退歌曲）：
 * - 控制条：上一首 / 播放暂停 / 下一首 + 进度；
 * - 歌曲列表：当前队列 + 最近播放 + 红心去重（最多 30 首），点选即播；
 * - 空态引导去音乐 App。
 */
export function FAMusicSection() {
  const music = useMusic();
  const current = music.current;
  const playing = music.playing;
  const position = music.position;
  const duration = music.duration || (current?.duration ? current.duration / 1000 : 0);

  // 歌曲列表：队列 → 最近播放 → 红心，按 id 去重（正在播的排最前）
  const list = useMemo(() => {
    const map = new Map<number, NcmSong>();
    for (const s of music.queue) if (s?.id) map.set(s.id, s);
    for (const h of music.history) if (h?.song?.id && !map.has(h.song.id)) map.set(h.song.id, h.song);
    for (const s of Object.values(music.likedSongs)) if (s?.id && !map.has(s.id)) map.set(s.id, s);
    let arr = Array.from(map.values());
    if (current?.id) {
      const cur = arr.find((s) => s.id === current.id);
      if (cur) arr = [cur, ...arr.filter((s) => s.id !== current.id)];
    }
    return arr.slice(0, 30);
  }, [music.queue, music.history, music.likedSongs, current?.id]);

  const playAt = (s: NcmSong) => {
    void music.playSong(s, list);
  };

  return (
    <div data-testid="fa-music-section">
      <FASectionTitle icon={<Music className="h-[15px] w-[15px]" strokeWidth={2} />} right={playing ? '播放中' : '暂停'}>
        听歌
      </FASectionTitle>
      <div className="rounded-[22px] bg-zinc-500/[0.09] p-2.5 backdrop-blur-xl dark:bg-white/[0.07]">
        {current ? (
          <>
            {/* 当前歌 + 控制（v4.9.13 灰白线条风：裸 Music 线性图标，按钮无描边） */}
            <div className="flex items-center gap-2">
              <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[13px] bg-zinc-500/[0.14] text-zinc-600 dark:bg-white/[0.12] dark:text-zinc-200" aria-hidden>
                <Music className="h-[18px] w-[18px]" strokeWidth={1.9} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold text-foreground">{current.name}</span>
                <span className="block truncate text-[10.5px] text-muted-foreground">
                  {fmtTime(position)} / {fmtTime(duration)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void music.prev()}
                aria-label="上一首"
                data-testid="fa-music-prev"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-500/[0.10] text-zinc-600 transition active:scale-90 active:bg-zinc-500/[0.18] dark:bg-white/[0.10] dark:text-zinc-200 dark:active:bg-white/[0.18]"
              >
                <ChevronsLeft className="h-[19px] w-[19px]" strokeWidth={2.2} />
              </button>
              <button
                type="button"
                onClick={music.toggle}
                aria-label={playing ? '暂停' : '播放'}
                data-testid="fa-music-toggle"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-800 text-white transition active:scale-90 dark:bg-zinc-100 dark:text-zinc-900"
              >
                {playing ? <Pause className="h-[19px] w-[19px]" strokeWidth={2.2} /> : <Play className="h-[19px] w-[19px] translate-x-[1px]" strokeWidth={2.2} />}
              </button>
              <button
                type="button"
                onClick={() => void music.next()}
                aria-label="下一首"
                data-testid="fa-music-next"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-500/[0.10] text-zinc-600 transition active:scale-90 active:bg-zinc-500/[0.18] dark:bg-white/[0.10] dark:text-zinc-200 dark:active:bg-white/[0.18]"
              >
                <ChevronsRight className="h-[19px] w-[19px]" strokeWidth={2.2} />
              </button>
            </div>
            {/* 进度条（灰白风：中性灰阶填充） */}
            <div
              className="mt-2 h-[4px] overflow-hidden rounded-full bg-zinc-500/[0.18] dark:bg-white/[0.14]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={Math.max(1, Math.round(duration))}
              aria-valuenow={Math.round(position)}
            >
              <div
                className="h-full rounded-full bg-zinc-500 transition-[width] duration-300 dark:bg-zinc-300"
                style={{ width: `${duration > 0 ? Math.min(100, (position / duration) * 100) : 0}%` }}
              />
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2.5 px-1 py-2.5">
            <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[13px] bg-zinc-500/[0.10] text-zinc-400 dark:bg-white/[0.08] dark:text-zinc-400" aria-hidden>
              <AudioLines className="h-[18px] w-[18px]" strokeWidth={1.9} />
            </span>
            <p className="text-[12px] leading-relaxed text-muted-foreground">还没在放歌——下面选一首，或去音乐 App 听。</p>
          </div>
        )}
        {/* 歌曲列表 */}
        {list.length > 0 ? (
          <div className="thin-scrollbar mt-2 max-h-36 overflow-y-auto overscroll-contain" data-testid="fa-music-list">
            {list.map((s) => {
              const isCur = current?.id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => playAt(s)}
                  aria-label={`播放 ${songLabel(s)}`}
                  className={`flex min-h-[36px] w-full items-center gap-2 rounded-full px-2.5 py-1 text-left transition-colors active:bg-black/[0.06] dark:active:bg-white/[0.08] ${
                    isCur ? 'bg-black/[0.055] dark:bg-white/[0.09]' : ''
                  }`}
                >
                  <span className={`min-w-0 flex-1 truncate text-[12.5px] ${isCur ? 'font-semibold text-foreground' : 'text-foreground/85'}`}>
                    {songLabel(s)}
                  </span>
                  {isCur && playing ? (
                    <span className="flex h-4 items-end gap-[2px]" aria-hidden>
                      {[0, 1, 2].map((i) => (
                        <span
                          key={i}
                          className="w-[3px] rounded-full bg-zinc-500 dark:bg-zinc-300"
                          style={{ height: 6 + i * 3, animation: `faEq 0.9s ${i * 0.18}s ease-in-out infinite alternate` }}
                        />
                      ))}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="mt-1 px-1.5 pb-0.5 text-[10.5px] text-muted-foreground/75">在音乐 App 里听过歌，这里就能直接选。</p>
        )}
      </div>
    </div>
  );
}
