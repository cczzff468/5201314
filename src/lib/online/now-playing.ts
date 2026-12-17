/**
 * v136 批次四：正在听的歌上报 watcher（登录后常驻，OnlineGlobalLayer 安装）：
 * - 订阅全局播放引擎 useMusic：切歌/恢复播放 → 立即上报；播放中每 20s 心跳续期（服务端 60s 有效窗口）；
 * - 暂停/无歌 → 上报空（清掉「正在听」徽标）；
 * - 好友列表（sync 60s 轮询携带）与聊天页副标题显示「正在听《歌名》」。
 */
import { useMusic } from '@/lib/ios/music-store';
import { songArtistText } from '@/lib/ios/music-api';
import { useOnline } from './store';
import { onlineApi } from './api';

const g = globalThis as unknown as { __npLast?: { key: string; at: number } };

function reportNowPlaying(force = false): void {
  const online = useOnline.getState();
  if (!online.started || !online.me) return; // 未登录联机：不上报
  const st = useMusic.getState();
  const song = st.current;
  const key = song && st.playing ? `${song.id ?? song.name}` : 'idle';
  const now = Date.now();
  const last = g.__npLast;
  if (!force && last && last.key === key && now - last.at < 20_000) return; // 同状态心跳窗口
  if (!force && last && now - last.at < 6_000) return; // 全局节流（切歌快速连点）
  g.__npLast = { key, at: now };
  if (song && st.playing) {
    void onlineApi
      .reportNowPlaying(String(song.name ?? ''), songArtistText(song))
      .catch(() => undefined);
  } else {
    void onlineApi.reportNowPlaying('', '').catch(() => undefined);
  }
}

let installed = false;

/** 安装在听上报（OnlineGlobalLayer 登录后调用一次） */
export function installNowPlayingWatcher(): () => void {
  if (installed) return () => undefined;
  installed = true;
  const un = useMusic.subscribe(() => reportNowPlaying());
  const timer = setInterval(() => reportNowPlaying(), 25_000);
  reportNowPlaying(true);
  return () => {
    installed = false;
    un();
    clearInterval(timer);
  };
}
