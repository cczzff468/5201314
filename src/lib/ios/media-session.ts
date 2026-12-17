'use client';

/**
 * v4.9.40 系统级听歌卡片（机主令「听歌的时候在系统通知显示一个听歌卡片，跟网易云音乐一样」）：
 *
 * 两条系统通道并行：
 * ① MediaSession API——把播放状态接入操作系统媒体中心（Windows/Android 通知栏常驻媒体卡、
 *   macOS/iOS 控制中心「正在播放」）：封面 + 歌名 + 歌手，系统层直接 上一首/暂停/下一首/拖进度，
 *   与网易云 App 在系统通知栏的媒体控制卡同款体验（音乐真正「连接到系统」的标准 Web 通路）；
 * ② 页面后台时的网易云同款「正在播放」系统通知——切到别的窗口/最小化浏览器时换歌
 *   补一条通知（同 tag 替换不堆叠），点回页面继续听。
 *
 * 元数据随切歌/播放暂停实时刷新；进度经 setPositionState 告知系统（播放中 5s 校准一次）。
 * 全程静默失败：不支持 MediaSession 的环境只走通知通道，互不影响。
 *
 * v4.9.41 封面兑底：部分歌曲（现场版/B 站源等）无专辑封面时，系统媒体卡不留空，
 * 改展 App 主屏图标（icon-3，与 PWA manifest/favicon 同源）——网易云无封面时也用自家 logo 卡片。
 */

import { useMusic, mediaProxyUrl } from './music-store';
import { songAlbumText, songArtistText, songCover, type NcmSong } from './music-api';
import { PLATFORM_FULL } from './music-multi';
import { notifyIfHidden } from './local-notify';

/** App 主屏图标（无封面歌曲的媒体卡兑底，与 manifest/favicon 同源） */
const APP_ICON = '/icons/app/icon-3-256.png';

/** http 封面走同源流代理（规避 https 预览环境混合内容拦截，与 SongCoverImg 同口径）；
 *  无封面歌曲用 App 图标兑底（sizes/mime 按实际资源填，系统据此选最优档） */
function artworkOf(song: NcmSong): Array<{ src: string; sizes: string; type: string }> {
  const raw = songCover(song);
  if (!raw) return [{ src: APP_ICON, sizes: '256x256', type: 'image/png' }];
  const url = raw.startsWith('http://') ? mediaProxyUrl(raw) : raw;
  return [{ src: url, sizes: '300x300', type: 'image/jpeg' }];
}

/** 系统媒体中心元数据（歌名/歌手/专辑/封面；专辑缺省用当前音源 App 名，网易云同款卡片观感） */
function syncMetadata(song: NcmSong | null): void {
  try {
    const ms = navigator.mediaSession;
    if (!song) {
      ms.metadata = null;
      return;
    }
    ms.metadata = new MediaMetadata({
      title: song.name || '未知歌曲',
      artist: songArtistText(song),
      album: songAlbumText(song) || PLATFORM_FULL[useMusic.getState().platform] || '音乐',
      artwork: artworkOf(song),
    });
  } catch {
    /* 环境不支持 MediaMetadata：静默 */
  }
}

/** 播放态 + 进度（系统据此显示 播放/暂停 按钮形态与进度条；播放中定期校准） */
function syncPlaybackState(): void {
  try {
    const ms = navigator.mediaSession;
    const st = useMusic.getState();
    ms.playbackState = st.playing ? 'playing' : 'paused';
    const d = st.duration;
    if (Number.isFinite(d) && d > 0) {
      ms.setPositionState?.({
        duration: d,
        position: Math.min(st.position, d),
        playbackRate: st.playing ? 1 : 0,
      });
    }
  } catch {
    /* 不支持 setPositionState 的环境静默 */
  }
}

/** 系统媒体控制按钮 → 应用内播放引擎（通知栏/锁屏/控制中心直接切歌） */
function bindActionHandlers(): void {
  try {
    const ms = navigator.mediaSession;
    // 逐项绑定：任一动作不支持只跳过该项，不拖垮其它按钮
    // v4.9.75 tsc 收口：seekto/seekbackward/seekforward 的官方处理器带 details 参数
    // （seekTime/seekOffset），签名放宽成可选参数——无参处理器（play/pause 等）照旧兼容
    const set = (action: MediaSessionAction, fn: ((details?: MediaSessionActionDetails) => void) | null): void => {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        /* 该动作当前环境不支持 */
      }
    };
    set('play', () => {
      const s = useMusic.getState();
      if (!s.playing) s.toggle();
    });
    set('pause', () => {
      const s = useMusic.getState();
      if (s.playing) s.toggle();
    });
    set('previoustrack', () => void useMusic.getState().prev());
    set('nexttrack', () => void useMusic.getState().next());
    set('seekto', (d) => {
      const t = (d as { seekTime?: number } | null)?.seekTime;
      if (typeof t === 'number' && Number.isFinite(t)) useMusic.getState().seek(t);
    });
    // v4.9.42 线控扩展：seekbackward/seekforward（部分耳机长按/语音助手「后退快进」）——
    // 未给 offset 时默认 ±10s，钳在 [0, duration]；stop（系统通知栏划掉媒体卡）= 暂停 + 摘卡。
    set('seekbackward', (d) => {
      const st = useMusic.getState();
      const off = (d as { seekOffset?: number } | null)?.seekOffset ?? 10;
      st.seek(Math.max(0, st.position - off));
    });
    set('seekforward', (d) => {
      const st = useMusic.getState();
      const off = (d as { seekOffset?: number } | null)?.seekOffset ?? 10;
      st.seek(Math.min(st.duration || Infinity, st.position + off));
    });
    set('stop', () => {
      const st = useMusic.getState();
      if (st.playing) st.toggle();
      try {
        navigator.mediaSession.metadata = null;
      } catch {
        /* 静默 */
      }
    });
  } catch {
    /* 环境不支持 action handlers：静默 */
  }
}

/** 后台切歌的网易云同款「正在播放」系统通知（同 tag 替换，前台静默不弹；无封面时同展 App 图标） */
function notifySongChange(song: NcmSong): void {
  try {
    const cover = artworkOf(song)[0]?.src ?? '';
    void notifyIfHidden(`正在播放：${song.name || '未知歌曲'}`, songArtistText(song), {
      tag: 'music-playing',
      url: '/',
      ...(cover ? { icon: cover, avatar: cover } : {}),
    });
  } catch {
    /* 通知失败不影响播放 */
  }
}

let installed = false;

/** 安装系统听歌卡片 watcher（MediaSessionWatcher 挂载调用；幂等） */
export function installMediaSession(): () => void {
  if (typeof window === 'undefined' || !('mediaSession' in navigator)) {
    // 环境不支持 MediaSession：仍保留「后台换歌系统通知」（notifyIfHidden 自带通道自适应）
  }
  if (installed) return () => undefined;
  installed = true;

  let lastKey = '';
  const apply = (notify: boolean): void => {
    const st = useMusic.getState();
    const song = st.current;
    const key = song ? `${st.platform}:${song.id ?? song.name}` : 'idle';
    if (key !== lastKey) {
      const prev = lastKey;
      lastKey = key;
      if (song) {
        syncMetadata(song);
        if (notify && prev !== 'idle') notifySongChange(song); // 开播第一首不弹（前台自己点的）
      } else {
        syncMetadata(null);
      }
    }
    syncPlaybackState();
  };

  bindActionHandlers();
  apply(false);
  const un = useMusic.subscribe(() => apply(true));
  // 播放中定期校准进度（系统按 playbackRate 外推，5s 收敛一次防漂移）
  const timer = window.setInterval(() => {
    if (useMusic.getState().playing) syncPlaybackState();
  }, 5_000);
  return () => {
    installed = false;
    un();
    window.clearInterval(timer);
    try {
      navigator.mediaSession.metadata = null;
    } catch {
      /* 静默 */
    }
  };
}
