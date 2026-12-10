'use client';

/**
 * 联机一起听房间（v136 批次四升级：歌词同步 + 3 人以上 + 多成员展示 + 邀请更多好友）：
 * - 歌词：复用全局播放引擎的歌词（host=本机歌词；peer=随房间 songId loadLyric）；
 *   当前行按「播放位置」高亮 + 平滑滚动；点歌词行 seek（host 上报权威态）；
 * - 多成员：头像横排（host / 初代 peer / ListenMember 全员）+ 「等待接受」标记；
 *   host 可点「+ 邀」继续拉好友进房（3 人以上路径）；
 * - host：本机播放器即权威源；peer/成员：跟随 + 本地可控（host 状态推送会校准回来）；
 * - 消息：convKey l:{roomId}，房间全员实时互发（MsgBubble 渲染：文本/语音/贴纸/卡片）；
 * - 退出：host 退出=房间结束；成员退出=只移除自己（房间继续）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import { AvatarImg, MsgBubble } from './bubbles';
import { installListenSync, reportListenState, startListenHeartbeat, stopListenHeartbeat } from '@/lib/online/listen-sync';
import { useMusic } from '@/lib/ios/music-store';
// v140 头像跟随平台：一起听里看音乐 App 头像（我=本机音乐登录头像，好友=TA 同步的音乐头像）
import { platformAvatar } from '@/lib/online/types';
// v147 名字备注优先（一起听成员/邀请名单不再显示账号ID）
import { onlineDisplayName } from '@/lib/online/remarks';
import { getGuestAvatar } from '@/lib/ios/music-store';
// v4.9.35 AI 一起听同款头部（时长格式化与 AI 同源）
import { fmtTogetherDur } from '@/lib/ios/music-ai';
import { useLocalToast, LocalToast } from '@/components/apps/page-toast';
// v4.9.36 应用内确认弹窗（沙箱 iframe 吞 window.confirm 根因修复）
import { requestUserConfirm } from '@/lib/ios/web-agent';

function fmtSec(s: number): string {
  const v = Math.max(0, Math.floor(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
}

export function OnlineListenPage({ roomId, onBack, onLeaveChat }: { roomId: string; onBack: () => void; onLeaveChat: () => void }) {
  const me = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const listenRoom = useOnline((s) => s.listenRoom);
  const msgs = useOnline((s) => s.msgs);
  const loadHistory = useOnline((s) => s.loadHistory);
  const appendMsg = useOnline((s) => s.appendMsg);
  const setOpenConv = useOnline((s) => s.setOpenConv);
  const [toastMsg, toast] = useLocalToast();
  const [input, setInput] = useState('');
  const [tick, setTick] = useState(0);
  /** v136 批次四：邀请更多好友弹层（host 专属：往进行中房间追加成员） */
  const [inviteSheet, setInviteSheet] = useState(false);
  const [imageViewer, setImageViewer] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const room = listenRoom?.id === roomId ? listenRoom : null;
  const convKey = `l:${roomId}`;
  const roomMsgs = msgs[convKey] ?? [];

  const music = useMusic();
  const lyricLines = music.lyricLines;
  const lyricLoading = music.lyricLoading;
  const isHost = me?.userId === room?.hostId;
  const myUserId = me?.userId ?? '';

  // v136 批次四：全员名单（host + 初代 peer + ListenMember；去重、去我）
  // v140 头像跟随平台：一起听里统一展示音乐 App 头像（好友用 TA 同步的 musicAvatar，没设置回退档案默认）
  const others = useMemo(() => {
    if (!room) return [] as Array<{ userId: string; nickname: string; avatar: string; accepted: boolean }>;
    const list: Array<{ userId: string; nickname: string; avatar: string; accepted: boolean }> = [];
    // v147 名字备注优先（一起听成员不再显示账号ID）：好友按「备注 > 昵称」解析
    if (room.hostId && room.hostId !== myUserId) {
      const h = friends.find((f) => f.userId === room.hostId);
      list.push({ userId: room.hostId, nickname: h ? onlineDisplayName(h, 'wx') : '房主', avatar: h ? platformAvatar(h, 'music') : '', accepted: true });
    }
    if (room.peerId && room.peerId !== myUserId && room.peerId !== room.hostId) {
      const p = friends.find((f) => f.userId === room.peerId);
      list.push({ userId: room.peerId, nickname: p ? onlineDisplayName(p, 'wx') : '好友', avatar: p ? platformAvatar(p, 'music') : '', accepted: room.peerAccepted });
    }
    for (const m of room.members ?? []) {
      if (m.userId === myUserId || m.userId === room.hostId || m.userId === room.peerId) continue;
      const f = friends.find((x) => x.userId === m.userId);
      list.push({ userId: m.userId, nickname: f ? onlineDisplayName(f, 'wx') : m.nickname, avatar: f ? platformAvatar(f, 'music') : m.avatar, accepted: m.accepted });
    }
    return list;
  }, [room, friends, myUserId]);

  /** 邀请候选：好友 − 已在房间的人 */
  const inviteCandidates = useMemo(() => {
    if (!room) return [];
    const inRoom = new Set([room.hostId, room.peerId, ...(room.members ?? []).map((m) => m.userId), myUserId]);
    return friends.filter((f) => !inRoom.has(f.userId));
  }, [friends, room, myUserId]);

  useEffect(() => {
    const un = installListenSync();
    void loadHistory(convKey);
    setOpenConv(convKey);
    return () => {
      un();
      stopListenHeartbeat();
      setOpenConv(null);
    };
  }, [convKey, loadHistory, setOpenConv]);

  // host 心跳上报
  useEffect(() => {
    if (room && isHost) {
      reportListenState(true);
      return startListenHeartbeat(roomId);
    }
    return undefined;
  }, [room, isHost, roomId]);

  // 进度/歌词动画 tick
  useEffect(() => {
    const t = setInterval(() => setTick((v) => v + 1), 800);
    return () => clearInterval(t);
  }, []);

  // v136 批次四：peer 端歌词跟随（host 上报的 songId 换歌 → 本机歌词随之重拉）
  useEffect(() => {
    if (!room || isHost) return;
    const sid = Number(room.songId);
    if (sid > 0 && music.lyricFor !== sid) void music.loadLyric(sid);
  }, [room?.songId, isHost, room]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [roomMsgs.length]);

  // 进度（host 用本机播放器；peer 用房间锚点外推）——v4.9.30 提前计算（Hooks 须在早退 return 之前调用）
  const anchorMs = room ? new Date(room.anchorAt).getTime() : 0;
  const elapsed = room?.isPlaying ? (Date.now() - anchorMs) / 1000 : 0;
  const pos = isHost
    ? music.position
    : Math.min((room?.positionSec ?? 0) + elapsed, music.duration || (room?.positionSec ?? 0) + elapsed);

  // v136 批次四：歌词当前行（按播放位置二分查找最后一条 t<=pos）
  const curLyricIdx = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < lyricLines.length; i++) {
      if (lyricLines[i].t <= pos + 0.35) idx = i;
      else break;
    }
    return idx;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyricLines, Math.floor(pos * 1.25)]);
  const lyricRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    const el = lyricRefs.current[curLyricIdx];
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [curLyricIdx]);

  if (!room || room.status !== 'active') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-b from-[#1C2430] to-[#0D1117] text-white">
        <span className="text-4xl">🎧</span>
        <div className="text-[15px] font-semibold">一起听已结束</div>
        <button type="button" className="mt-2 rounded-full bg-white/15 px-6 py-2 text-[14px]" onClick={onLeaveChat}>
          返回
        </button>
      </div>
    );
  }

  const dur = music.duration || 240;
  const songName = isHost ? (music.current?.name ?? room.songName) : room.songName || music.current?.name;
  const artistRaw = isHost
    ? (music.current ? (music.current.ar ?? (music.current.artists ?? []).map((a) => a.name).join('/')) : room.artist)
    : room.artist || (music.current ? (music.current.ar ?? (music.current.artists ?? []).map((a) => a.name).join('/')) : '');
  const artist = typeof artistRaw === 'string' ? artistRaw : String(artistRaw ?? '');

  const iAmAccepted = isHost || (!!room.peerId && room.peerId === myUserId && room.peerAccepted) || (room.members ?? []).some((m) => m.userId === myUserId && m.accepted);

  // v4.9.35 AI 一起听同款头部素材：主对端（others[0]）= 双头像另一半；距离按对端 userId 稳定种子（50~1800km）；
  // 时长 = 本房间开播至今（fmtTogetherDur 与 AI 同源格式）；多人房其余成员小头像行。
  const primary = others[0] ?? null;
  // 纯函数稳定种子（非 Hook——本组件在 room 判空后有早退 return，Hook 须在其之前）
  const distSeed = primary?.userId ?? '';
  let distHash = 0;
  for (let i = 0; i < distSeed.length; i++) distHash = (distHash * 31 + distSeed.charCodeAt(i)) >>> 0;
  const distKm = 50 + (distHash % 1750);
  const roomStart = Date.parse(room.createdAt) || Date.now();
  const tog = (): void => {
    music.toggle();
    setTimeout(() => reportListenState(true), 250);
  };
  const skip = (dir: 1 | -1): void => {
    void (dir === 1 ? music.next(true) : music.prev()).then(() => reportListenState(true));
  };

  const send = async (): Promise<void> => {
    const text = input.trim();
    if (!text) return;
    setInput('');
    try {
      const res = await onlineApi.send({ convType: 'listen', roomId, kind: 'text', content: text });
      appendMsg(res.message);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <div className="relative flex h-full w-full flex-col bg-gradient-to-b from-[#1D2836] via-[#16202B] to-[#0C1218] text-white">
      <LocalToast msg={toastMsg} />
      {imageViewer && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/90" onClick={() => setImageViewer(null)}>
          <img src={imageViewer} alt="图片" className="max-h-full max-w-full object-contain" />
        </div>
      )}

      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-2 pb-2 pt-11">
        <button type="button" className="rounded-full p-1.5 text-white/80" onClick={onBack} aria-label="返回">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="flex-1 text-center text-[15px] font-semibold">
          一起听 {iAmAccepted ? `· ${others.length + 1} 人` : '· 等待接受'}
        </div>
        {/* v136 批次四：host 邀请更多好友（3 人以上路径） */}
        {isHost && (
          <button
            type="button"
            className="rounded-full bg-emerald-500/20 px-2.5 py-1 text-[12px] font-medium text-emerald-300"
            onClick={() => setInviteSheet(true)}
          >
            + 邀好友
          </button>
        )}
        <button
          type="button"
          className="rounded-full px-2 py-1 text-[12px] text-red-300"
          onClick={async () => {
            // v4.9.36 应用内确认弹窗（退出一起听）
            const okGo = await requestUserConfirm('退出一起听', '退出这次一起听？', { confirmText: '退出', danger: true });
            if (!okGo) return;
            try {
              await onlineApi.listenLeave(roomId);
              onLeaveChat();
            } catch (e) {
              toast((e as Error).message);
            }
          }}
        >
          退出
        </button>
      </div>

      {/* v4.9.35 AI 一起听同款头部：双头像 + 耳机线 + 「相距 N 公里 · 一起听了 X」（与 AI TogetherHead 同一套视觉） */}
      <div className="shrink-0 px-5 pt-1">
        <div className="relative flex items-center justify-center pt-2" data-testid="online-tg-head">
          <svg
            viewBox="0 0 118 48"
            className="pointer-events-none absolute top-[32px] z-0 h-[48px] w-[170px]"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="otg-wire-fade" gradientUnits="userSpaceOnUse" x1="0" y1="18" x2="0" y2="40">
                <stop offset="0" stopColor="#ffffff" stopOpacity="0.95" />
                <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.55" />
                <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d="M 0 1 C 1 9, 3 18, 6.5 26 C 9.5 33, 11.5 38, 12.5 43" stroke="url(#otg-wire-fade)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M 118 1 C 117 9, 115 18, 111.5 26 C 108.5 33, 106.5 38, 105.5 43" stroke="url(#otg-wire-fade)" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          {primary ? (
            <span className="relative">
              <AvatarImg src={primary.avatar || undefined} name={primary.nickname} size={64} ring={primary.accepted} />
              {!primary.accepted && (
                <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-[4px] bg-amber-500 px-1 text-[8px] font-bold leading-[13px] text-white">待接受</span>
              )}
            </span>
          ) : (
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 text-xl">🎧</span>
          )}
          <span className="relative -ml-2.5">
            <AvatarImg src={music.loginAvatar || getGuestAvatar()} name={me?.nickname ?? '我'} size={64} ring />
          </span>
        </div>
        <p className="mt-[8px] text-center text-[11px] text-white/70" data-testid="online-tg-dist">
          相距 {distKm} 公里 · 一起听了 {fmtTogetherDur(Date.now() - roomStart)}
        </p>
        {/* 多人房（3 人以上）：其余成员小头像行（主对端已在双头像里） */}
        {others.length > 1 && (
          <div className="mt-1.5 flex items-center justify-center gap-3 overflow-x-auto pb-1">
            {others.slice(1).map((o) => (
              <span key={o.userId} className="flex shrink-0 flex-col items-center gap-0.5">
                <span className="relative">
                  <AvatarImg src={o.avatar || undefined} name={o.nickname} size={34} ring={o.accepted} />
                  {!o.accepted && (
                    <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-[4px] bg-amber-500 px-1 text-[8px] font-bold leading-[13px] text-white">待接受</span>
                  )}
                </span>
                <span className="max-w-[56px] truncate text-[9px] text-white/60">{o.nickname}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 歌曲卡 + 控制（AI 同款：上一首/播放/下一首 + 进度条 + 时间；双方都可控制，操作即上报） */}
      <div className="shrink-0 px-5 pt-2">
        <div className="mx-auto max-w-sm rounded-2xl bg-white/[0.07] p-3.5 backdrop-blur">
          <div className="flex items-center gap-3">
            {music.current ? (
              <div className="relative h-14 w-14 shrink-0">
                <img
                  src={(music.current.al?.picUrl) || ''}
                  alt=""
                  className={`h-14 w-14 rounded-lg object-cover ${room.isPlaying ? 'animate-[spin_12s_linear_infinite]' : ''}`}
                  style={{ animationPlayState: room.isPlaying ? 'running' : 'paused' }}
                />
              </div>
            ) : (
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-white/10 text-2xl">🎵</div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold">{songName || '还没有在放歌'}</div>
              <div className="truncate text-[11px] text-white/50">{artist || '—'}</div>
            </div>
          </div>
          {/* 控制行：上一首 / 播放暂停 / 下一首（v4.9.35 双方可换歌可前进后退） */}
          <div className="mt-2.5 flex items-center justify-center gap-7">
            <button
              type="button"
              aria-label="上一首"
              className="text-white/85 active:opacity-60"
              onClick={() => skip(-1)}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zM19 6l-9.5 6L19 18z" /></svg>
            </button>
            <button
              type="button"
              aria-label={music.playing ? '暂停' : '播放'}
              data-testid="online-tg-toggle"
              className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/90 text-white active:scale-95"
              onClick={tog}
            >
              {music.playing ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              )}
            </button>
            <button
              type="button"
              aria-label="下一首"
              className="text-white/85 active:opacity-60"
              onClick={() => skip(1)}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M16 6h2v12h-2zM5 6l9.5 6L5 18z" /></svg>
            </button>
          </div>
          <div className="mt-2">
            <input
              type="range"
              min={0}
              max={Math.max(dur, 1)}
              step={1}
              value={Math.min(pos, dur)}
              onChange={(e) => {
                const v = Number(e.target.value);
                music.seek(v);
                setTimeout(() => reportListenState(true), 250);
              }}
              className="w-full accent-emerald-400"
            />
            <div className="flex justify-between text-[10px] text-white/40">
              <span>{fmtSec(pos)}</span>
              <span>{fmtSec(dur)}</span>
            </div>
          </div>
          {!iAmAccepted && (
            <button
              type="button"
              className="mt-2 w-full rounded-xl bg-emerald-500 py-2 text-[13px] font-semibold text-white"
              onClick={async () => {
                try {
                  const r = await onlineApi.listenAccept(roomId);
                  // v146 凭据卡即并入（接受方气泡侧「已加入」凭据卡，双方可见——与 AI 接受卡片同款语义）
                  if (r?.receipt) useOnline.getState().appendMsg(r.receipt);
                  toast('已连接，开始同步收听');
                } catch (e) {
                  toast((e as Error).message);
                }
              }}
            >
              接受并一起听
            </button>
          )}
        </div>
      </div>

      {/* v136 批次四：歌词区（同步高亮滚动；点行 seek；host=本机位置，peer=锚点外推） */}
      <div className="relative mt-3 min-h-0 flex-1 overflow-y-auto px-8" data-tick={tick}>
        {lyricLines.length === 0 ? (
          <div className="pt-6 text-center text-[12px] text-white/35">
            {lyricLoading ? '歌词加载中…' : '这首歌没有歌词，安心听'}
          </div>
        ) : (
          <div className="pb-24">
            {lyricLines.map((l, i) => (
              <div
                key={i}
                ref={(el) => {
                  lyricRefs.current[i] = el;
                }}
                className={`cursor-pointer rounded-lg px-2 py-1.5 text-center leading-relaxed transition-all ${
                  i === curLyricIdx
                    ? 'scale-[1.06] text-[15px] font-semibold text-emerald-300'
                    : i < curLyricIdx
                      ? 'text-[13px] text-white/30'
                      : 'text-[13px] text-white/55'
                }`}
                onClick={() => {
                  music.seek(Math.max(0, l.t - 0.4));
                  setTimeout(() => reportListenState(true), 250);
                }}
              >
                {l.text || '♪'}
                {music.lyricShowTr && l.tr ? <div className="text-[11px] text-white/35">{l.tr}</div> : null}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 聊天区（收口为固定高度滚动；MsgBubble 支持文本/语音/贴纸） */}
      <div className="h-[24%] shrink-0 overflow-y-auto border-t border-white/10 px-3 pt-1.5">
        {roomMsgs.length === 0 && (
          <div className="pt-1 text-center text-[11px] text-white/30">边听边聊——发条消息分享此刻感受</div>
        )}
        {roomMsgs.map((m) => {
          const fromMe = m.senderKind === 'user' && m.senderId === myUserId;
          return (
            <MsgBubble
              key={m.id}
              msg={m}
              fromMe={fromMe}
              isGroup={others.length > 0}
              myUserId={myUserId}
              onOpenImage={setImageViewer}
            />
          );
        })}
        <div ref={bottomRef} />
      </div>

      {/* 输入 */}
      <div className="shrink-0 border-t border-white/10 px-3 pb-6 pt-2">
        <div className="flex items-center gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="说点什么…"
            className="flex-1 rounded-full bg-white/10 px-4 py-2.5 text-[14px] text-white outline-none placeholder:text-white/35"
          />
          <button type="button" className="rounded-full bg-emerald-500 px-4 py-2 text-[13px] font-semibold text-white" onClick={() => void send()}>
            发送
          </button>
        </div>
      </div>

      {/* v136 批次四：邀请更多好友弹层（host 往进行中房间追加成员） */}
      {inviteSheet && (
        <div className="absolute inset-0 z-40 flex items-end bg-black/50" onClick={() => setInviteSheet(false)}>
          <div className="w-full rounded-t-3xl bg-[#1C1C1E] p-4 pb-8 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 text-center text-[15px] font-semibold">邀请好友一起听</div>
            <div className="mb-3 text-center text-[11px] text-white/40">现在 {others.length + 1} 人在房间 · 最多再邀 {inviteCandidates.length} 位好友</div>
            {inviteCandidates.length === 0 ? (
              <div className="py-6 text-center text-[12px] text-white/35">没有可邀请的好友了（都在房间里或不是好友）</div>
            ) : (
              <div className="max-h-64 overflow-y-auto">
                {inviteCandidates.map((f) => (
                  <button
                    key={f.userId}
                    type="button"
                    className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition active:bg-white/10"
                    onClick={async () => {
                      try {
                        await onlineApi.listenInvite(f.userId);
                        toast(`已邀请 ${onlineDisplayName(f, 'wx')}，等TA接受`);
                        setInviteSheet(false);
                      } catch (e) {
                        toast((e as Error).message);
                      }
                    }}
                  >
                    <AvatarImg src={f.avatar || undefined} name={onlineDisplayName(f, 'wx')} size={40} ring={f.online} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium">{onlineDisplayName(f, 'wx')}</div>
                      <div className="text-[11px] text-white/40">{f.online ? '在线' : '离线'}{f.nowPlaying ? ` · 正在听《${f.nowPlaying.split('|')[0]}》` : ''}</div>
                    </div>
                    <span className="shrink-0 text-[12px] text-emerald-300">邀请</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
