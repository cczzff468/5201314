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
  /** v4.9.38 回声抑制：刚应用完对端推送的房间态时刻（此窗口内不把应用结果再上报） */
  __listenApplyingAt?: number;
  /** v4.9.38 音乐库订阅卸载器（安装时挂、卸载时清） */
  __listenSyncMusicUnsub?: (() => void) | null;
};

/** 上报当前播放状态（防抖 900ms；song 变化立即上报）。
 *  v4.9.35 机主令「双方可以换歌、前进后退」：上报方放开为「任一已接受成员」——
 *  host 心跳照旧，被邀方在手动操作（切歌/上/下一首/进度/暂停）时 force 上报，对端跟随。 */
export function reportListenState(force = false): void {
  const room = useOnline.getState().listenRoom;
  if (!room || room.status !== 'active') return;
  const me = useOnline.getState().me?.userId;
  if (!me) return;
  // 任一已接受成员都可上报（host 天然已接受；peer/成员需已接受）
  const iAmAccepted =
    me === room.hostId ||
    (!!room.peerId && room.peerId === me && room.peerAccepted) ||
    (room.members ?? []).some((m) => m.userId === me && m.accepted);
  if (!iAmAccepted) return;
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

/** 把对端上报的房间状态作用到本地播放器（v4.9.35：host 也跟随——双向同步）。
 *  自我回声防护：房间态与「我最近上报的快照」一致（同歌/同播放态/位置在 5s 内）时跳过——
 *  自己 force 上报的广播回到自己不再重放（防自激）；对端真实变更（不同内容）仍照常应用。 */
function applyRoomState(room: OnlineListenRoom | null): void {
  if (!room || room.status !== 'active') return;
  const me = useOnline.getState().me?.userId;
  if (!me) return;
  const iAmAcceptedOrHost =
    me === room.hostId ||
    (!!room.peerId && room.peerId === me && room.peerAccepted) ||
    (room.members ?? []).some((m) => m.userId === me && m.accepted);
  if (!iAmAcceptedOrHost) return; // 未接受前不抢播放器
  // 自我回声：与我最近上报的一致 → 跳过（内容相同，应用也是空操作，跳过更稳）
  const last = syncState.__listenSyncLast;
  if (
    last &&
    String(room.songId) === last.songId &&
    room.isPlaying === last.isPlaying &&
    Math.abs(room.positionSec - last.position) < 5
  ) {
    return;
  }
  // v4.9.38 回声抑制：应用对端态会触发音乐库订阅，订阅在窗口内不把应用结果再上报
  syncState.__listenApplyingAt = Date.now();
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

/** v4.9.38 音乐库变更自动上报（机主令「我们换歌/前进后退/打开关闭播放，对方也要跟随我们」）：
 *  订阅 useMusic——换歌 / 播放暂停 / 进度跳变（上一首下一一首/拖进度/自动连播都触发）即上报；
 *  自然播放推进（每步 ≤1s）不算；应用对端态后的 2.6s 回声抑制窗口内不报（防 A→B→A 循环）。 */
function isSignificantMusicChange(
  prev: { current: { id: number | string } | null; playing: boolean; position: number },
  st: { current: { id: number | string } | null; playing: boolean; position: number },
): boolean {
  const songId = st.current ? String(st.current.id) : '';
  const prevSongId = prev.current ? String(prev.current.id) : '';
  if (songId !== prevSongId) return true; // 换歌（上下一首/点歌/自动连播）
  if (st.playing !== prev.playing) return true; // 播放/暂停（打开/关闭歌曲）
  if (!st.current || !prev.current) return false;
  return Math.abs(st.position - prev.position) > 2.5; // 手动拖进度 / seek
}

function installMusicWatcher(): () => void {
  /** 换歌上报延迟器：换歌瞬间播放器的 position 还是旧歌的进度（归零稍滞后）——
   *  延 600ms 等进度归零后再报，对端跟随的锚点才是新歌的真实位置 */
  let songChangeTimer: ReturnType<typeof setTimeout> | null = null;
  const unsub = useMusic.subscribe((st, prev) => {
    const room = useOnline.getState().listenRoom;
    if (!room || room.status !== 'active') return;
    if (syncState.__listenApplyingAt && Date.now() - syncState.__listenApplyingAt < 2600) return; // 回声抑制
    const songId = st.current ? String(st.current.id) : '';
    const prevSongId = prev.current ? String(prev.current.id) : '';
    if (songId !== prevSongId) {
      if (songChangeTimer) clearTimeout(songChangeTimer);
      songChangeTimer = setTimeout(() => {
        songChangeTimer = null;
        reportListenState(true);
      }, 600);
      return;
    }
    if (!isSignificantMusicChange(prev, st)) return;
    reportListenState(true);
  });
  return () => {
    if (songChangeTimer) clearTimeout(songChangeTimer);
    songChangeTimer = null;
    unsub();
    syncState.__listenApplyingAt = 0;
  };
}

/** 安装一起听同步处理器（OnlineGlobalLayer 登录后常驻安装；listen-page 退役后唯一入口） */
export function installListenSync(): () => void {
  if (installed) return () => undefined;
  installed = true;
  setListenStateHandler((room) => {
    if (!room) return;
    applyRoomState(room);
  });
  syncState.__listenSyncMusicUnsub = installMusicWatcher();
  return () => {
    installed = false;
    setListenStateHandler(null);
    syncState.__listenSyncMusicUnsub?.();
    syncState.__listenSyncMusicUnsub = null;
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
