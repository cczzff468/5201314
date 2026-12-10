/**
 * 联机一起听同步（两位真实用户）：
 * - 房主（host）权威：playSong/toggle/seek/切歌时防抖上报播放锚点；
 * - 对端（peer）跟随：songId 不同 → playSong；播放态不同 → toggle；进度漂移 >3s → seek 外推校准；
 * - 复用全局 useMusic 播放引擎（音频焦点/队列/歌词全兼容），本模块只做状态搬运；
 * - 由 listen-page 挂载（房间页在场才跟随），store 的 listen 事件路由到这里。
 */
import { useMusic } from '@/lib/ios/music-store';
import type { NcmSong } from '@/lib/ios/music-api';
import { songArtistText } from '@/lib/ios/music-api';
import { setListenStateHandler, useOnline } from './store';
import { onlineApi } from './api';
import type { OnlineListenRoom } from './types';

const syncState = globalThis as unknown as {
  __listenSyncLast?: { songId: string; isPlaying: boolean; position: number; at: number };
  __listenSyncTimer?: ReturnType<typeof setInterval> | null;
  __listenSyncRoom?: string | null;
};

/** host：上报当前播放状态（防抖 900ms；song 变化立即上报） */
export function reportListenState(force = false): void {
  const room = useOnline.getState().listenRoom;
  if (!room || room.status !== 'active') return;
  const me = useOnline.getState().me?.userId;
  if (!me || me !== room.hostId) return; // 只有 host 上报
  const st = useMusic.getState();
  const song = st.current;
  const songId = song ? String(song.id) : '';
  const now = Date.now();
  const last = syncState.__listenSyncLast;
  const changed =
    !last ||
    last.songId !== songId ||
    last.isPlaying !== st.playing ||
    Math.abs(last.position - st.position) > 2.5;
  if (!force && !changed) return;
  if (!force && last && now - last.at < 900) return; // 防抖
  syncState.__listenSyncLast = { songId, isPlaying: st.playing, position: st.position, at: now };
  void onlineApi
    .listenState(room.id, {
      songId,
      songName: song?.name ?? '',
      artist: song ? songArtistText(song) : '',
      cover: '',
      positionSec: st.position,
      isPlaying: st.playing,
    })
    .catch(() => undefined);
}

/** peer：把 host 的房间状态作用到本地播放器 */
function applyRoomState(room: OnlineListenRoom | null): void {
  if (!room || room.status !== 'active') return;
  const me = useOnline.getState().me?.userId;
  if (!me || me === room.hostId) return; // host 不跟随自己
  if (!room.peerAccepted) return; // 未接受前不抢播放器
  const st = useMusic.getState();
  const songId = Number(room.songId || 0);
  // 1) 切歌
  if (songId && (!st.current || st.current.id !== songId)) {
    const song = {
      id: songId,
      name: room.songName || `歌曲 ${room.songId}`,
      artists: room.artist ? [{ name: room.artist }] : undefined,
      fee: 0,
    } as unknown as NcmSong;
    try {
      st.playSong(song);
    } catch {
      /* 播放失败静默（房间页有歌曲信息兜底展示） */
    }
    return; // 切歌后位置自然从头，本轮不再校准
  }
  // 2) 播放/暂停
  if (st.current && st.playing !== room.isPlaying) {
    st.toggle();
  }
  // 3) 进度校准（锚点外推，漂移 >3s 才动）
  const anchorMs = new Date(room.anchorAt).getTime();
  const elapsed = room.isPlaying ? (Date.now() - anchorMs) / 1000 : 0;
  const expect = room.positionSec + elapsed;
  if (st.current && Math.abs(st.position - expect) > 3) {
    st.seek(Math.max(0, expect));
  }
}

let installed = false;

/** 安装一起听同步处理器（listen-page 挂载时调用） */
export function installListenSync(): () => void {
  if (installed) return () => undefined;
  installed = true;
  setListenStateHandler((room) => {
    if (!room) return;
    applyRoomState(room);
  });
  return () => {
    installed = false;
    setListenStateHandler(null);
  };
}

/** 房间页在场心跳：host 每 8s 补报一次（防 SSE 掉帧） */
export function startListenHeartbeat(roomId: string): () => void {
  stopListenHeartbeat();
  syncState.__listenSyncRoom = roomId;
  syncState.__listenSyncTimer = setInterval(() => {
    if (syncState.__listenSyncRoom !== roomId) return;
    reportListenState(true);
  }, 8000);
  return stopListenHeartbeat;
}

export function stopListenHeartbeat(): void {
  if (syncState.__listenSyncTimer) clearInterval(syncState.__listenSyncTimer);
  syncState.__listenSyncTimer = null;
  syncState.__listenSyncRoom = null;
}
