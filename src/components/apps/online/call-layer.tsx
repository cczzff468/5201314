'use client';

/**
 * 真人通话全屏层（v144 重绘：与 AI 联系人通话页同一套微信皮肤——机主令
 * 「联机打电话界面使用 AI 打电话 UI 和功能，联机 UI 与 AI UI 统一」）：
 *
 * - 视觉与 voice-call-screen.tsx 的微信皮肤同款：深色辐射渐变背景、方形圆角头像
 *   （拨号中 ping 光晕）、22px 名字、接通后顶部居中 tabular-nums 计时、
 *   底部 74px 三圆钮（麦克风 / 挂断 / 扬声器，麦克风任何时候都在）；
 * - 来电（ringing-in）：默认只弹灵动岛横幅（IncomingCallLayer 同款 CallBanner，
 *   大窗 5s 缩胶囊），点横幅非按钮区域才展开本页全屏来电页——
 *   红拒(#FA5151)/绿接(#07C160) 大圆钮 + 「1小时内隐藏他的来电」胶囊；
 * - 通话中 WebRTC（p2p）：语音=大头像；视频=对方画面全屏 + 本地小窗 +
 *   底部 [摄像头][挂断][麦克风]；
 * - 对讲降级（walkie）：v146 真实原因文案（麦克风权限/设备/未打通，不再一律
 *   「网络不佳」）+ 大「按住说话」钮 + 主叫侧「重试实时语音」；v149 对讲语音只在
 *   通话页实时播放（不再落聊天记录）；
 * - v146 最小化小窗（机主令：同 AI 通话）：左上角小窗按钮收起全屏页 → 桌面可
 *   拖拽迷你通话窗（绿电话 + 时长，点按回全屏）；全屏页保持挂载（引擎不断）；
 * - v146 通话中打字聊天（机主令）：底部输入条直接发文字消息进会话（走消息
 *   通道），对方在通话页/聊天页都能看到；最近消息浮层显示在输入条上方；
 * - 结束（ended）：状态文案短暂停留后收起；通话卡由服务端落进聊天记录。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Phone, SendHorizontal, Video, VideoOff } from 'lucide-react';
import { useOnlineCall, startWalkieRec, stopWalkieRec, sendWalkieVoice } from '@/lib/online/call';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
// v148 机主令「联机打电话界面和 AI 联系人打电话界面共用一套 UI」：直接复用
// voice-call-screen 的微信/QQ 皮肤（CallScreenEngine 适配 useOnlineCall），本文件不再自绘通话页
import { VoiceCallScreen, type CallScreenEngine } from '@/components/apps/voice-call-screen';
// v143 通话头像修复：服务端给的 peer.avatar 可能是空的全局头像（对方只设了平台头像）——
// 好友列表里拿微信槽位头像兑底，通话页不再显示灰剪影
import { platformAvatar } from '@/lib/online/types';
// v147 通话名字备注优先：peer.nickname 是档案昵称（没设置过就是账号名）——好友备注/平台昵称优先
import { onlineDisplayName, useRemarksTick } from '@/lib/online/remarks';

/** v143 通话页展示头像：微信槽位优先，全局头像兑底（与通讯录/会话列表同口径）。
 *  注意在早退 return 之前调用（hook 顺序恒定）。 */
function useCallAvatar(peer: { userId: string; avatar: string } | null): string {
  const friend = useOnline((s) => (peer ? s.friends.find((f) => f.userId === peer.userId) : undefined));
  if (!peer) return '';
  return platformAvatar(friend, 'wx') || peer.avatar || '';
}

/** v147 通话页展示名：好友备注 > 平台槽位昵称 > 服务端档案昵称（没设置过昵称就是账号名——
 *  通话界面不再只显示账号ID）。备注变化时 useRemarksTick 触发即时重渲染。 */
function useCallName(peer: { userId: string; nickname: string } | null): string {
  const friend = useOnline((s) => (peer ? s.friends.find((f) => f.userId === peer.userId) : undefined));
  useRemarksTick();
  if (!peer) return '';
  return friend ? onlineDisplayName(friend, friend.srcApp === 'qq' ? 'qq' : 'wx') : peer.nickname;
}

function fmtDur(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

/** 对讲模式：自动播放对方发来的对讲语音（仅通话期间新到的 walkie 帧） */
function useWalkieAutoPlay(convKey: string | undefined, active: boolean): { peerTalking: boolean } {
  const msgs = useOnline((s) => (convKey ? s.msgs[convKey] : undefined)) ?? [];
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const [peerTalking, setPeerTalking] = useState(false);
  const playedRef = useRef<Set<string>>(new Set());
  const lastCountRef = useRef(0);
  useEffect(() => {
    if (!active || !convKey) return;
    // 挂载时把已有消息都标记为已播（不重播历史）
    if (lastCountRef.current === 0 && msgs.length > 0) {
      for (const m of msgs) playedRef.current.add(m.id);
      lastCountRef.current = msgs.length;
      return;
    }
    lastCountRef.current = msgs.length;
    for (const m of msgs) {
      if (playedRef.current.has(m.id)) continue;
      playedRef.current.add(m.id);
      const isPeerWalkie = m.payload?.walkie === true
        && !(m.senderKind === 'user' && m.senderId === myUserId)
        && typeof m.payload?.voice === 'string';
      if (!isPeerWalkie) continue;
      try {
        const el = new Audio(String(m.payload.voice));
        setPeerTalking(true);
        el.onended = () => setPeerTalking(false);
        el.onerror = () => setPeerTalking(false);
        void el.play().catch(() => setPeerTalking(false));
      } catch {
        /* 播放失败忽略 */
      }
    }
  }, [msgs, active, convKey, myUserId]);
  return { peerTalking };
}

// ---------------- v146 通话内文字聊天（最近消息浮层 + 输入条） ----------------

/** v149 机主令「联机打电话聊天界面气泡和 AI 联系人打电话聊天界面一样」：
 *  气泡/输入条改用 InlineCallChat（voice-call-screen）同款——我方绿底右对齐、
 *  对方白底左对齐、胶囊输入框 + 白圆发送钮（之前是纯文本行+方输入条，样式不一致）。 */

/** 最近消息浮层：显示通话会话里最近的文字消息（通话中对方打字回复在这里看到） */
function CallChatOverlay({ convKey, myUserId }: { convKey: string; myUserId: string }) {
  const msgs = useOnline((s) => s.msgs[convKey] ?? []);
  const recent = useMemo(
    () =>
      msgs
        .filter((m) => m.senderKind === 'user' && !m.payload?.walkie)
        .slice(-30),
    [msgs],
  );
  const boxRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = boxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [recent.length]);
  if (recent.length === 0) return null;
  return (
    <div
      ref={boxRef}
      className="thin-scrollbar no-scrollbar mx-1 mb-2 flex max-h-[46vh] min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-contain"
      data-testid="online-call-chat-overlay"
    >
      {recent.map((m) => {
        const mine = m.senderId === myUserId;
        return (
          <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
            <p
              className={`flex max-w-[82%] items-start gap-1.5 whitespace-pre-wrap break-words px-3.5 py-2 text-[14.5px] leading-snug shadow-[0_1px_3px_rgba(0,0,0,0.3)] ${
                mine
                  ? 'rounded-[16px] rounded-br-[5px] bg-[#34C759] text-white'
                  : 'rounded-[16px] rounded-bl-[5px] bg-white/15 text-white/95'
              }`}
            >
              <span className="min-w-0">{m.kind === 'text' ? m.content : `[${m.kind === 'voice' ? '语音' : m.kind === 'image' ? '图片' : '消息'}]`}</span>
            </p>
          </div>
        );
      })}
    </div>
  );
}

/** 通话内输入条（InlineCallChat 同款胶囊输入框 + 白圆发送钮）：发文字消息进当前会话
 *  （对讲/实时通话中都可用——对方聊天页与通话浮层都会出现） */
function CallChatInput({ convKey, peerId }: { convKey: string; peerId: string }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const send = async (): Promise<void> => {
    const val = text.trim();
    if (!val || sending) return;
    setSending(true);
    try {
      await onlineApi.send({ convType: 'direct', peerId, kind: 'text', content: val.slice(0, 2000) });
      setText('');
    } catch {
      /* 失败保留输入内容，用户重试 */
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="flex shrink-0 items-center gap-2 pb-1.5" data-testid="online-call-chat-input-row">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }}
        placeholder="输入要说的话…"
        maxLength={500}
        aria-label="通话中发送消息"
        data-testid="online-call-chat-input"
        className="h-10 min-w-0 flex-1 rounded-full border border-white/20 bg-white/10 px-4 text-[15px] text-white outline-none transition-colors placeholder:text-white/35 focus:border-white/45"
      />
      <button
        type="button"
        onClick={() => void send()}
        disabled={!text.trim() || sending}
        aria-label="发送"
        data-testid="online-call-chat-send"
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors active:opacity-70 ${
          text.trim() && !sending ? 'bg-white text-black' : 'bg-white/10 text-white/40'
        }`}
      >
        <SendHorizontal className="h-[18px] w-[18px]" strokeWidth={2} />
      </button>
    </div>
  );
}

// ---------------- v146 迷你通话小窗（可拖拽；点按回全屏） ----------------

const PIP_W = 76;
const PIP_H = 84;
const PIP_TOP_MIN = 58;

function CallPipWindow({ onExpand, durationSec, video }: { onExpand: () => void; durationSec: number; video: boolean }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pid: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const w = el.clientWidth || 390;
    const h = el.clientHeight || 844;
    setPos((p) => p ?? { x: w - PIP_W - 12, y: 120 });
  }, []);

  const endDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch { /* 已释放 */ }
    dragRef.current = null;
  };

  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0 z-[101]" data-testid="online-call-pip-layer">
      {pos && (
        <div
          role="button"
          aria-label={`通话进行中 ${fmtDur(durationSec)}，点击回到通话界面`}
          data-testid="online-call-pip"
          className="pointer-events-auto absolute cursor-pointer select-none overflow-hidden rounded-[14px] bg-white shadow-[0_12px_32px_rgba(0,0,0,0.28)] transition-opacity active:opacity-90"
          style={{ left: pos.x, top: pos.y, width: PIP_W, height: PIP_H, touchAction: 'none' }}
          onPointerDown={(e) => {
            if (dragRef.current || !pos) return;
            dragRef.current = { pid: e.pointerId, sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y, moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d || e.pointerId !== d.pid || !layerRef.current) return;
            const dx = e.clientX - d.sx;
            const dy = e.clientY - d.sy;
            if (!d.moved && Math.hypot(dx, dy) < 6) return;
            d.moved = true;
            const w = layerRef.current.clientWidth || 390;
            const h = layerRef.current.clientHeight || 844;
            setPos({
              x: Math.min(Math.max(2, d.ox + dx), Math.max(2, w - PIP_W - 2)),
              y: Math.min(Math.max(PIP_TOP_MIN, d.oy + dy), Math.max(PIP_TOP_MIN, h - PIP_H - 34)),
            });
          }}
          onPointerUp={(e) => {
            const d = dragRef.current;
            if (!d || e.pointerId !== d.pid) return;
            endDrag(e);
            if (!d.moved) onExpand();
          }}
          onPointerCancel={(e) => {
            const d = dragRef.current;
            if (!d || e.pointerId !== d.pid) return;
            endDrag(e);
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="flex h-full flex-col items-center justify-center gap-1">
            {video ? (
              <Video className="h-[24px] w-[24px] text-[#07C160]" strokeWidth={2.1} aria-hidden="true" />
            ) : (
              <Phone className="h-[24px] w-[24px] text-[#07C160]" strokeWidth={0} fill="currentColor" aria-hidden="true" />
            )}
            <span className="text-[15px] font-medium leading-none tabular-nums text-[#07C160]" data-testid="online-call-pip-duration">
              {fmtDur(durationSec)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export default function OnlineCallLayer() {
  const call = useOnlineCall((s) => s.call);
  const incomingFull = useOnlineCall((s) => s.incomingFull);
  const remoteStream = useOnlineCall((s) => s.remoteStream);
  const micMuted = useOnlineCall((s) => s.micMuted);
  const camOff = useOnlineCall((s) => s.camOff);
  const speakerOn = useOnlineCall((s) => s.speakerOn);
  const walkieRecording = useOnlineCall((s) => s.walkieRecording);
  const pip = useOnlineCall((s) => s.pip);
  const setPip = useOnlineCall((s) => s.setPip);
  const retryLive = useOnlineCall((s) => s.retryLive);
  const acceptCall = useOnlineCall((s) => s.acceptCall);
  const rejectCall = useOnlineCall((s) => s.rejectCall);
  const hangup = useOnlineCall((s) => s.hangup);
  const toggleMic = useOnlineCall((s) => s.toggleMic);
  const toggleCam = useOnlineCall((s) => s.toggleCam);
  const toggleSpeaker = useOnlineCall((s) => s.toggleSpeaker);
  const setIncomingFull = useOnlineCall((s) => s.setIncomingFull);
  const myUserId = useOnline((s) => s.me?.userId ?? '');

  const [tick, setTick] = useState(0);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);

  // 时长计时（active/ended 时每 0.5s 跳动）
  useEffect(() => {
    if (!call || (call.phase !== 'active' && call.phase !== 'ended')) return;
    const t = setInterval(() => setTick((v) => v + 1), 500);
    return () => clearInterval(t);
  }, [call?.phase, call?.id]);

  // 远端流绑到 <video>
  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
      void remoteVideoRef.current.play().catch(() => undefined);
    }
  }, [remoteStream]);

  // 本地预览（视频通话：通话中显示自己的小窗）
  useEffect(() => {
    const el = localVideoRef.current;
    if (!el) return;
    if (call?.phase === 'active') {
      try {
        const eng = (globalThis as unknown as { __onlineCallEngine?: { localStream: MediaStream | null } }).__onlineCallEngine;
        if (eng?.localStream) {
          el.srcObject = eng.localStream;
          void el.play().catch(() => undefined);
        }
      } catch { /* 无 */ }
    }
  }, [call?.phase, call?.id, call?.media]);

  const { peerTalking } = useWalkieAutoPlay(call?.convKey, call?.phase === 'active' && call?.channel === 'walkie');
  // v143 头像兑底（微信槽位优先；在早退前调用保持 hook 顺序）
  const peerAvatar = useCallAvatar(call?.peer ?? null);
  // v147 名字备注优先（好友备注 > 平台昵称 > 档案昵称；在早退前调用保持 hook 顺序）
  const peerName = useCallName(call?.peer ?? null);
  // v148 QQ 好友打电话用 QQ 皮肤（与 AI 联系人同款：微信好友=微信皮肤、QQ 好友=QQ 皮肤）
  const peerSrcApp = useOnline((s) => (call?.peer ? s.friends.find((f) => f.userId === call.peer.userId)?.srcApp : undefined)) ?? 'wx';

  const durationSec = useMemo(() => {
    void tick;
    if (!call?.startedAt) return 0;
    return Math.floor((Date.now() - call.startedAt) / 1000);
  }, [tick, call?.startedAt]);

  if (!call) return null;
  // v144 来电默认只弹灵动岛横幅（IncomingCallLayer），点横幅才展开全屏来电页
  if (call.phase === 'ringing-in' && !incomingFull) return null;

  const { peer, media, phase, channel, endText } = call;
  const showVideo = media === 'video';
  // v146 小窗化：全屏页只做视觉隐藏（引擎/视频元素保持挂载，通话不断），桌面渲染迷你窗
  if (pip && phase !== 'ended') {
    return (
      <>
        <div className="pointer-events-none fixed inset-0 z-[100] opacity-0" aria-hidden="true">
          <video ref={remoteVideoRef} playsInline autoPlay className="h-0 w-0" />
          <video ref={localVideoRef} playsInline autoPlay muted className="h-0 w-0" />
        </div>
        <CallPipWindow onExpand={() => setPip(false)} durationSec={durationSec} video={showVideo} />
      </>
    );
  }

  // ---------------- v148 统一皮肤：联机通话直接复用 AI 通话页（微信/QQ 同一套） ----------------
  // 引擎适配：useOnlineCall → CallScreenEngine（phase 映射 / 按钮直通）
  const engine: CallScreenEngine = {
    phase: phase === 'ringing-in' ? 'incoming' : phase === 'active' ? 'active' : phase === 'ended' ? 'ended' : 'dialing',
    status: 'connecting',
    statusText:
      phase === 'ringing-out'
        ? '等待对方接受邀请'
        : phase === 'connecting'
        ? '接通中…'
        : phase === 'ringing-in'
        ? showVideo
          ? '邀请你视频通话'
          : '邀请你语音通话'
        : phase === 'ended'
        ? endText ?? '通话结束'
        : undefined,
    seconds: durationSec,
    muted: micMuted,
    speakerOn,
    error: null,
    accept: () => void acceptCall(),
    reject: () => void rejectCall(),
    hangup,
    tapMic: toggleMic,
    toggleMute: toggleMic,
    toggleSpeaker,
  };

  // v146 对讲降级真实原因（服务端/引擎给什么显示什么；主叫可重试实时语音）
  const walkieReason = (endText ?? '').replace(/^已切换为对讲模式\s*·?\s*/, '') || '已切换为对讲模式';

  /* 视频画面层（远端全屏 + 本地小窗；摄像头开关画在层内左上角玻璃钮——沉浸布局与 AI 视频通话一致） */
  const mediaLayer =
    showVideo && phase === 'active' ? (
      <>
        <video
          ref={(el) => {
            remoteVideoRef.current = el;
            if (el && remoteStream) {
              el.srcObject = remoteStream;
              void el.play().catch(() => undefined);
            }
          }}
          className="absolute inset-0 h-full w-full bg-black object-cover"
          playsInline
          autoPlay
        />
        {!remoteStream && <div className="absolute inset-0 flex items-center justify-center text-[13px] text-white/50">等待对方画面…</div>}
        <video
          ref={(el) => {
            localVideoRef.current = el;
            if (el) {
              try {
                const eng = (globalThis as unknown as { __onlineCallEngine?: { localStream: MediaStream | null } }).__onlineCallEngine;
                if (eng?.localStream) {
                  el.srcObject = eng.localStream;
                  void el.play().catch(() => undefined);
                }
              } catch {
                /* 无 */
              }
            }
          }}
          className="absolute right-3 top-3 h-32 w-24 rounded-xl border border-white/20 bg-black object-cover"
          playsInline
          autoPlay
          muted
        />
        <button
          type="button"
          aria-label={camOff ? '开启摄像头' : '关闭摄像头'}
          data-testid="online-call-cam"
          onClick={toggleCam}
          className={`absolute left-5 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-[12px] backdrop-blur-sm transition-colors active:opacity-60 ${
            camOff ? 'bg-white/10 text-white/80' : 'bg-white/25 text-white'
          }`}
        >
          {camOff ? <VideoOff className="h-5 w-5" strokeWidth={1.9} /> : <Video className="h-5 w-5" strokeWidth={1.9} />}
        </button>
      </>
    ) : undefined;

  /* 对讲降级面板（v146 真实原因 + 重试实时语音 + 按住说话；占字幕位） */
  const centerSlot =
    phase === 'active' && channel === 'walkie' ? (
      <>
        <div className="rounded-2xl bg-amber-400/12 px-4 py-2.5 text-center text-[12.5px] leading-relaxed text-amber-300/90 ring-1 ring-amber-400/20">
          {walkieReason}
          <br />
          <span className="text-amber-300/60">按住说话松手即达（只在通话页播放，不进聊天记录）</span>
        </div>
        {call.role === 'caller' && (
          <button
            type="button"
            onClick={retryLive}
            data-testid="online-call-retry-live"
            className="rounded-full bg-white/12 px-5 py-2 text-[13px] font-medium text-white/90 ring-1 ring-white/15 backdrop-blur-sm transition active:scale-95"
          >
            重试实时语音
          </button>
        )}
        {peerTalking && (
          <div className="flex items-center gap-2 text-[13px] text-emerald-400">
            <span className="flex items-end gap-[3px]">
              {[0, 1, 2].map((i) => (
                <span key={i} className="w-[3px] animate-pulse rounded-full bg-emerald-400" style={{ height: 8 + i * 4, animationDelay: `${i * 120}ms` }} />
              ))}
            </span>
            {peerName} 正在说话…
          </div>
        )}
        <button
          type="button"
          aria-label={walkieRecording ? '松开发送' : '按住说话'}
          data-testid="online-call-walkie"
          className={`select-none rounded-full px-10 py-5 text-[16px] font-semibold shadow-xl transition active:scale-95 ${
            walkieRecording ? 'bg-white text-black' : 'bg-white/10 text-white backdrop-blur'
          }`}
          onPointerDown={(e) => {
            e.preventDefault();
            startWalkieRec(
              (dataUrl, dur) => {
                void sendWalkieVoice(call.convKey, peer.userId, dataUrl, dur, call.id).catch(() => undefined);
              },
              () => undefined,
            );
          }}
          onPointerUp={() => stopWalkieRec()}
          onPointerCancel={() => stopWalkieRec()}
        >
          {walkieRecording ? '松开 发送' : '按住说话'}
        </button>
      </>
    ) : undefined;

  /* 通话内文字聊天（最近消息浮层 + 输入条；右上角信息图标开关——与 AI 通话同一交互） */
  const chatPanel = (
    <div className="flex min-h-0 w-full flex-1 flex-col justify-end">
      <CallChatOverlay convKey={call.convKey} myUserId={myUserId} />
      <CallChatInput convKey={call.convKey} peerId={peer.userId} />
    </div>
  );

  return (
    <div className="fixed inset-0 z-[100]" data-testid="online-call-screen">
      <VoiceCallScreen
        variant={peerSrcApp === 'qq' ? 'qq' : 'wx'}
        name={peerName}
        avatar={peerAvatar}
        contact={null}
        direction={phase === 'ringing-in' ? 'in' : 'out'}
        initialHistory={[]}
        engine={engine}
        mediaLayer={mediaLayer}
        centerSlot={centerSlot}
        chatPanel={chatPanel}
        hideMicHint
        /* 来电页左上 = 收起回灵动岛横幅；通话中 = 收起为桌面迷你小窗 */
        onMinimize={phase === 'ringing-in' ? () => setIncomingFull(false) : phase === 'active' ? () => setPip(true) : undefined}
      />
    </div>
  );
}
