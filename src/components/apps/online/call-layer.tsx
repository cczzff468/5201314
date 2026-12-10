'use client';

/**
 * 真人通话全屏层（v4.9.36 中继版）：
 *
 * - 视觉沿用 voice-call-screen 的微信/QQ 皮肤（与 AI 联系人通话同一套 UI）；
 * - v4.9.36 中继直连：接听即接通（无「接通中…」握手）——「接通失败已切换为对讲
 *   模式」永久退役；语音 = 服务器中继 PCM 实时流（全双工，不再按住说话）；
 * - 视频 = 中继 JPEG 帧画面（约 2.5s 一帧，真实可用；对端无帧时显示等待占位）；
 * - 说话指示：peerTalking（收帧 RMS 检测）；麦克风不可用（micError）：通话保持
 *   可听可打字，顶部黄条提示；
 * - 通话中文字聊天照旧（最近消息浮层 + 胶囊输入条）；
 * - 来电（ringing-in）：默认只弹灵动岛横幅，点横幅非按钮区域才展开全屏来电页；
 * - v146 最小化小窗：左上角按钮收起全屏页 → 桌面可拖拽迷你通话窗（引擎不断）；
 * - 结束（ended）：状态文案短暂停留后收起；通话卡由服务端落进聊天记录。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Phone, SendHorizontal, Video, VideoOff } from 'lucide-react';
import { useOnlineCall } from '@/lib/online/call';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import { VoiceCallScreen, type CallScreenEngine } from '@/components/apps/voice-call-screen';
import { platformAvatar } from '@/lib/online/types';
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

// ---------------- v146 通话内文字聊天（最近消息浮层 + 输入条） ----------------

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

/** 通话内输入条（InlineCallChat 同款胶囊输入框 + 白圆发送钮）：发文字消息进当前会话 */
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
  const remoteFrame = useOnlineCall((s) => s.remoteFrame);
  const peerTalking = useOnlineCall((s) => s.peerTalking);
  const micMuted = useOnlineCall((s) => s.micMuted);
  const camOff = useOnlineCall((s) => s.camOff);
  const speakerOn = useOnlineCall((s) => s.speakerOn);
  const micError = useOnlineCall((s) => s.micError);
  const pip = useOnlineCall((s) => s.pip);
  const setPip = useOnlineCall((s) => s.setPip);
  const acceptCall = useOnlineCall((s) => s.acceptCall);
  const rejectCall = useOnlineCall((s) => s.rejectCall);
  const hangup = useOnlineCall((s) => s.hangup);
  const toggleMic = useOnlineCall((s) => s.toggleMic);
  const toggleCam = useOnlineCall((s) => s.toggleCam);
  const toggleSpeaker = useOnlineCall((s) => s.toggleSpeaker);
  const setIncomingFull = useOnlineCall((s) => s.setIncomingFull);
  const myUserId = useOnline((s) => s.me?.userId ?? '');

  const [tick, setTick] = useState(0);
  const localVideoRef = useRef<HTMLVideoElement>(null);

  // 时长计时（active/ended 时每 0.5s 跳动）
  useEffect(() => {
    if (!call || (call.phase !== 'active' && call.phase !== 'ended')) return;
    const t = setInterval(() => setTick((v) => v + 1), 500);
    return () => clearInterval(t);
  }, [call?.phase, call?.id]);

  // 本地预览（视频通话：中继帧由引擎抓发，本地摄像头画面显示自己的小窗）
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

  const { peer, media, phase, endText } = call;
  const showVideo = media === 'video';
  // v146 小窗化：全屏页只做视觉隐藏（引擎保持挂载，通话不断），桌面渲染迷你窗
  if (pip && phase !== 'ended') {
    return <CallPipWindow onExpand={() => setPip(false)} durationSec={durationSec} video={showVideo} />;
  }

  // ---------------- v4.9.36 中继统一皮肤：联机通话直接复用 AI 通话页 ----------------
  const engine: CallScreenEngine = {
    phase: phase === 'ringing-in' ? 'incoming' : phase === 'active' ? 'active' : phase === 'ended' ? 'ended' : 'dialing',
    status: 'connecting',
    statusText:
      phase === 'ringing-out'
        ? '等待对方接受邀请'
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

  /* v4.9.36 视频画面层：对端中继帧 <img> 全屏 + 本地摄像头小窗（摄像头开关画在层内左上角玻璃钮） */
  const mediaLayer =
    showVideo && phase === 'active' ? (
      <>
        {remoteFrame ? (
          <img
            src={remoteFrame}
            alt="对方画面"
            className="absolute inset-0 h-full w-full bg-black object-cover"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-[13px] text-white/50">等待对方画面…</div>
        )}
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

  /* v4.9.36 中继状态面板：麦克风异常提示（黄条）+ 对端正在说话指示；正常情况无占位（沉浸通话） */
  const centerSlot =
    phase === 'active' ? (
      <>
        {micError && (
          <div className="rounded-2xl bg-amber-400/12 px-4 py-2.5 text-center text-[12.5px] leading-relaxed text-amber-300/90 ring-1 ring-amber-400/20">
            {micError}
            <br />
            <span className="text-amber-300/60">通话保持中：你可以听到对方、可以打字聊天</span>
          </div>
        )}
        {peerTalking && !micMuted && (
          <div className="flex items-center gap-2 text-[13px] text-emerald-400" aria-live="polite">
            <span className="flex items-end gap-[3px]">
              {[0, 1, 2].map((i) => (
                <span key={i} className="w-[3px] animate-pulse rounded-full bg-emerald-400" style={{ height: 8 + i * 4, animationDelay: `${i * 120}ms` }} />
              ))}
            </span>
            {peerName} 正在说话…
          </div>
        )}
      </>
    ) : undefined;

  /* 通话内文字聊天（最近消息浮层 + 输入条；与 AI 通话同一交互） */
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
