'use client';

/**
 * 真人通话引擎（v138）：useOnlineCall 单例 zustand + WebRTC P2P + 分段对讲降级。
 *
 * 链路：
 * - 信令：全部经服务端 SSE 'call' 事件转发（invite/accept/reject/cancel/end/signal），
 *   ICE 候选 trickle 逐个转发（POST /api/online/call action=signal，不落库）；
 * - 媒体：RTCPeerConnection + 多路 STUN（Google/Cloudflare）+ 免费 TURN 中继
 *   （v142 Open Relay Project，metered.ca 免费公开服务：静态凭据零配置，80/443 端口
 *   穿企业防火墙，UDP/TCP/TLS 全支持，每月 20GB 免费）——对称 NAT/防火墙下 P2P
 *   打不通时自动走 TURN 中继，不再降级对讲；
 * - 降级：接通后 15s 内 P2P/TURN 未连通（打洞失败/防火墙）→ 自动切「对讲模式」：
 *   按住说话 → 语音消息（payload.walkie）走现有消息通道 → 对端通话页自动播放，
 *   ~0.5s 到达（对讲机感）；通话中 P2P 断链也降级到对讲而不是挂断；
 * - 通话卡：挂断/未接/拒绝由服务端 finalizeCall 落 callcard 消息，双方聊天记录自动出现。
 *
 * 事件接线：store.ts 的 SSE 'call' 监听 → setOnlineCallEventHandler 注册的本模块处理器
 * （与 ai-runner / listen-sync 同款注册模式，避免循环依赖）。
 */
import { create } from 'zustand';
import { onlineApi } from './api';
import type { OnlineCallInfo } from './types';
// v141 息屏/后台来电通知：页面后台时来电弹系统通知（否则全屏来电页被遮挡用户无感知）
import { notifyIfHidden } from '@/lib/ios/local-notify';

// v147 来电人展示名（备注优先）：store → call 已有依赖边，反向查询用注册器避免循环依赖
//（与 setAiTaskHandler/setListenStateHandler 同款模式；store 初始化时注入好友查询器）
let callFriendNameOf: ((userId: string) => string | null) | null = null;
export function setCallFriendNameResolver(fn: ((userId: string) => string | null) | null): void {
  callFriendNameOf = fn;
}

/** v147 来电人展示名（非组件场景）：好友备注 > 平台槽位昵称 > 服务端档案昵称（=账号名兑底） */
function callPeerDisplayName(peer: { userId: string; nickname: string }): string {
  return callFriendNameOf?.(peer.userId) ?? peer.nickname;
}

export interface ActiveCall {
  id: string;
  role: 'caller' | 'callee';
  media: 'voice' | 'video';
  peer: { userId: string; nickname: string; avatar: string };
  /** ringing-out=我呼出等接听 ringing-in=对方呼入 connecting=接通握手中 active=通话中 ended=已结束 */
  phase: 'ringing-out' | 'ringing-in' | 'connecting' | 'active' | 'ended';
  channel: 'p2p' | 'walkie';
  /** ended 相位的状态文案（已取消/对方已拒绝/未接听/通话结束） */
  endText?: string;
  /** active 起点毫秒（计时用） */
  startedAt: number | null;
  convKey: string;
}

interface OnlineCallState {
  call: ActiveCall | null;
  remoteStream: MediaStream | null;
  micMuted: boolean;
  camOff: boolean;
  speakerOn: boolean;
  /** 对讲模式录音中 */
  walkieRecording: boolean;
  /** v144 来电全屏页展开态：联机来电与微信来电同款——默认只弹灵动岛横幅，
   *  点横幅非按钮区域才展开全屏来电页（接听/挂断/超时自动收回） */
  incomingFull: boolean;
  setIncomingFull: (v: boolean) => void;
  /** v146 最小化小窗（同 AI 通话）：pip=true 时全屏页只做视觉隐藏、引擎保持运行，
   *  桌面显示可拖拽的迷你通话窗（点按回全屏）；通话挂断自动收起 */
  pip: boolean;
  setPip: (v: boolean) => void;
  startCall: (peer: { userId: string; nickname: string; avatar: string }, media: 'voice' | 'video') => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => Promise<void>;
  hangup: () => void;
  toggleMic: () => void;
  toggleCam: () => void;
  toggleSpeaker: () => void;
  /** v146 对讲模式重试实时语音（主叫侧重新握手建链） */
  retryLive: () => void;
}

// ---- 引擎单例（挂 globalThis 防 HMR 重连） ----
interface CallEngine {
  pc: RTCPeerConnection | null;
  localStream: MediaStream | null;
  /** 接通看门狗（12s 未连通 → 降级对讲） */
  watchdog: ReturnType<typeof setTimeout> | null;
  /** 响铃超时（呼出 60s / 呼入等待对端取消兜底） */
  ringTimeout: ReturnType<typeof setTimeout> | null;
  /** 铃声定时器 */
  ringTimer: ReturnType<typeof setInterval> | null;
  /** 音频上下文（铃声） */
  ringCtx: AudioContext | null;
  /** 已收到的远端 offer（被叫可能先于本地 pc 建立收到信令） */
  pendingOffer: RTCSessionDescriptionInit | null;
  pendingIce: RTCIceCandidateInit[];
  connected: boolean;
  /** v4.9.35 信令指纹去重：服务端把每条信令「SSE 直推」+「轮询缓冲」各发一遍，
   *  旧版无去重 → 重复 offer/answer 把 WebRTC 状态机打崩（第二次 answer 在 stable
   *  状态 setRemoteDescription 抛 InvalidStateError → 无条件降级对讲——「接通失败」根因）。 */
  seenSignals: Set<string>;
  /** v4.9.35 最近处理过的 offer sdp（同帧重放直接忽略） */
  lastOfferSdp: string | null;
}
const g = globalThis as unknown as { __onlineCallEngine?: CallEngine };
const eng: CallEngine = (g.__onlineCallEngine ??= {
  pc: null, localStream: null, watchdog: null, ringTimeout: null, ringTimer: null, ringCtx: null,
  pendingOffer: null, pendingIce: [], connected: false,
  seenSignals: (g.__onlineCallEngine?.seenSignals ?? new Set()), lastOfferSdp: null,
});

/** v142 免费零配置 ICE：Google/Cloudflare STUN 打洞 + Open Relay（metered.ca）免费 TURN 中继。
 *  Open Relay 凭据公开（openrelayproject/openrelayproject）无需注册；80/443 端口可穿透
 *  只放行 HTTP(S) 的企业/校园网，443?transport=tcp 与 turns(TLS) 兼容深度包检测防火墙。
 *  v146 追加可达性兑底（Google STUN 在国内不可达 → 打洞全靠单只 cloudflare，超时即误报「网络不佳」）：
 *  syncthing 公共 STUN（全球 anycast，国内可达性好）+ Twilio 公共 NAP——多只并发探测，
 *  谁先回 srflx 候选用谁，同一局域网还有 host 候选直连（根本不需要 STUN）。 */
export const ONLINE_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478', 'stun:stun.syncthing.net:3478', 'stun:global.stun.twilio.com:3478'] },
  { urls: 'stun:openrelay.metered.ca:80' },
  { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
];

// ---------------- 铃声（Web Audio 合成，无音频文件依赖） ----------------
function beepPattern(ctx: AudioContext, pattern: Array<[freq: number, ms: number]>): void {
  let t = ctx.currentTime;
  for (const [freq, ms] of pattern) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.type = 'sine';
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.12, t + 0.03);
    gain.gain.setValueAtTime(0.12, t + ms / 1000 - 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + ms / 1000);
    t += ms / 1000;
  }
}

function startRing(kind: 'in' | 'out'): void {
  stopRing();
  try {
    eng.ringCtx ??= new AudioContext();
    void eng.ringCtx.resume();
    const ctx = eng.ringCtx;
    if (kind === 'in') {
      // 来电：叮-叮-叮（急促双高音循环）
      beepPattern(ctx, [[880, 350], [0, 120], [880, 350], [0, 900]]);
      eng.ringTimer = setInterval(() => beepPattern(ctx, [[880, 350], [0, 120], [880, 350], [0, 900]]), 1720);
    } else {
      // 呼出回铃音：嘟——嘟——（低频长音）
      beepPattern(ctx, [[425, 1000], [0, 2000]]);
      eng.ringTimer = setInterval(() => beepPattern(ctx, [[425, 1000], [0, 2000]]), 3000);
    }
  } catch {
    /* 无音频权限/不支持：静默 */
  }
}

function stopRing(): void {
  if (eng.ringTimer) {
    clearInterval(eng.ringTimer);
    eng.ringTimer = null;
  }
}

// ---------------- 资源回收 ----------------
function teardown(subtle = false): void {
  stopRing();
  if (eng.watchdog) {
    clearTimeout(eng.watchdog);
    eng.watchdog = null;
  }
  if (eng.ringTimeout) {
    clearTimeout(eng.ringTimeout);
    eng.ringTimeout = null;
  }
  try {
    eng.pc?.getSenders().forEach((s) => s.track?.stop());
  } catch { /* 已关 */ }
  try {
    eng.pc?.close();
  } catch { /* 已关 */ }
  eng.pc = null;
  eng.localStream?.getTracks().forEach((t) => t.stop());
  eng.localStream = null;
  eng.pendingOffer = null;
  eng.pendingIce = [];
  eng.connected = false;
  if (eng.seenSignals.size > 400) {
    for (const s of [...eng.seenSignals].slice(0, 200)) eng.seenSignals.delete(s);
  }
  if (!subtle) {
    useOnlineCall.setState({ remoteStream: null, micMuted: false, camOff: false, walkieRecording: false });
  }
}

/** v146 麦克风申请（带重试）：上轮遗留的「Permission denied 误报」高发场景——
 *  刚挂断/对讲录音后立刻再拨，采音轨道还没完全释放（Chrome 在 macOS/Windows 上
 *  会瞬时返回 NotAllowedError/AbortError）；600ms 后重试两次即可拿到。重试期间用户无感。 */
async function getMicStream(): Promise<MediaStream> {
  let lastErr: unknown = null;
  for (let i = 0; i < 3; i += 1) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      lastErr = e;
      const name = (e as Error)?.name ?? '';
      // 权限明确被拒/设备不存在：重试没意义，直接抛（文案区分设备问题与权限问题）
      if (name === 'NotAllowedError' || name === 'SecurityError') break;
      if (i < 2) await new Promise((r) => setTimeout(r, 600));
    }
  }
  throw lastErr ?? new Error('麦克风不可用');
}

/** v146 麦克风错误归类（对讲降级文案不再一律「麦克风不可用」） */
function micErrorText(e: unknown): string {
  const name = (e as Error)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '麦克风权限被拒（浏览器地址栏 › 麦克风 › 允许后重试）';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '未检测到麦克风设备';
  return `麦克风暂时不可用（${String((e as Error)?.message || (e as Error)?.name || '未知').slice(0, 24)}）`;
}

/** 本地流（voice 只要麦克风；video 加摄像头）
 *  v144 麦克风/摄像头分开申请：麦克风是通话刚需（拿不到才降对讲）；摄像头被拒
 *  （Permission denied 高发于摄像头权限，旧版整体 getUserMedia 失败误报「麦克风不可用」）
 *  只把通话降级为语音（微信同款体验），P2P 继续建链；并发 mediadegraded 信令让对端同步切语音 UI。 */
async function ensureLocalStream(media: 'voice' | 'video'): Promise<MediaStream> {
  if (eng.localStream) return eng.localStream;
  const stream = new MediaStream();
  // 麦克风单独申请（v146 带重试）：失败直接抛（调用方降对讲，文案准确报原因）
  const audio = await getMicStream();
  for (const t of audio.getTracks()) stream.addTrack(t);
  if (media === 'video') {
    try {
      const video = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      });
      for (const t of video.getTracks()) stream.addTrack(t);
    } catch {
      // 摄像头不可用/被拒：降级语音通话，通知对端同步（不降对讲——麦克风是好的）
      const callId = useOnlineCall.getState().call?.id;
      useOnlineCall.setState((s) => (s.call && s.call.media === 'video' ? { call: { ...s.call, media: 'voice' } } : {}));
      if (callId) void onlineApi.callSignal(callId, { t: 'mediadegraded' }).catch(() => undefined);
    }
  }
  eng.localStream = stream;
  return stream;
}

// ---------------- P2P 建链 ----------------
function createPc(callId: string): RTCPeerConnection {
  const pc = new RTCPeerConnection({ iceServers: ONLINE_ICE_SERVERS });
  pc.onicecandidate = (e) => {
    if (e.candidate) {
      void onlineApi.callSignal(callId, { t: 'ice', candidate: e.candidate.toJSON() }).catch(() => undefined);
    }
  };
  pc.ontrack = (e) => {
    useOnlineCall.setState({ remoteStream: e.streams[0] });
  };
  // v146 接通信号双通道：connectionState 在部分浏览器（尤其 Safari）报得慢/不报，
  // iceConnectionState 的 connected/completed 同样清除看门狗——「网络是好的却降对讲」再少一类误报
  const markConnected = (): void => {
    eng.connected = true;
    if (eng.watchdog) {
      clearTimeout(eng.watchdog);
      eng.watchdog = null;
    }
    stopRing();
    useOnlineCall.setState((s) => ({
      call: s.call ? { ...s.call, phase: 'active', channel: 'p2p', startedAt: s.call.startedAt ?? Date.now() } : null,
    }));
  };
  pc.oniceconnectionstatechange = () => {
    const st = pc.iceConnectionState;
    if (st === 'connected' || st === 'completed') markConnected();
  };
  pc.onconnectionstatechange = () => {
    const st = pc.connectionState;
    if (st === 'connected') {
      markConnected();
    } else if (st === 'failed' || st === 'disconnected') {
      // v4.9.35 旧 pc（重复 offer 重建后泄漏的那只）的回调不再误伤：只有「当前 pc」断链才降对讲
      if (eng.pc !== pc) return;
      const cur = useOnlineCall.getState().call;
      if (!cur || cur.phase === 'ended') return;
      if (eng.connected) {
        // 通话中断链 → 降级对讲（不挂断，微信没这体验但对讲保底不失联）
        downgradeToWalkie('网络波动，已切换为对讲模式');
      }
    }
  };
  eng.pc = pc;
  return pc;
}

/** 降级对讲：拆 P2P 但保持通话页（按住说话走消息通道）。
 *  v143 修复时长 00:00：降级时若 startedAt 还没记（从未进入 p2p active），从现在起算——
 *  对讲模式下计时器照常跳动，挂断时也能落正确的通话时长。 */
function downgradeToWalkie(text: string): void {
  teardown(true);
  const cur = useOnlineCall.getState().call;
  if (!cur || cur.phase === 'ended') return;
  useOnlineCall.setState((s) => ({
    call: s.call ? { ...s.call, phase: 'active', channel: 'walkie', endText: text, startedAt: s.call.startedAt ?? Date.now() } : null,
    remoteStream: null,
  }));
}

async function callerStartHandshake(callId: string): Promise<void> {
  // 主叫收到 accept：建 pc → offer
  useOnlineCall.setState((s) => ({ call: s.call ? { ...s.call, phase: 'connecting' } : null }));
  const cur = useOnlineCall.getState().call;
  if (!cur) return;
  try {
    const stream = await ensureLocalStream(cur.media);
    const pc = createPc(callId);
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await onlineApi.callSignal(callId, { t: 'offer', sdp: pc.localDescription?.sdp ?? '' });
    armWatchdog(callId);
  } catch (e) {
    // 拿不到麦克风（摄像头失败已在 ensureLocalStream 内降级语音，不会走到这）→ 降级对讲（还能按住说话/打字）
    downgradeToWalkie(`已切换为对讲模式 · ${micErrorText(e)}`);
  }
}

async function calleeHandleOffer(callId: string, sdp: string): Promise<void> {
  // v4.9.35 offer 幂等：同帧重放（SSE+轮询双通道各到一次）直接忽略；本通话已处理过
  //  offer 且 pc 还在（本应用无重协商场景）也忽略——重复处理会重建 pc（旧 pc 泄漏）
  //  再发第二个 answer，被主叫 setRemote 拒绝即误降对讲
  if (eng.lastOfferSdp === sdp) return;
  if (eng.pc && eng.pc.remoteDescription) return;
  eng.lastOfferSdp = sdp;
  const cur = useOnlineCall.getState().call;
  if (!cur) return;
  try {
    const stream = await ensureLocalStream(cur.media);
    const pc = createPc(callId);
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    await pc.setRemoteDescription({ type: 'offer', sdp });
    // 补放排队过的 ICE
    for (const c of eng.pendingIce) {
      void pc.addIceCandidate(c).catch(() => undefined);
    }
    eng.pendingIce = [];
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await onlineApi.callSignal(callId, { t: 'answer', sdp: pc.localDescription?.sdp ?? '' });
    armWatchdog(callId);
  } catch {
    downgradeToWalkie('接通失败，已切换为对讲模式');
  }
}

/** 接通看门狗：20s 没连上 → 降级对讲（v146：15s→20s——TURN 中继握手 + 多只 STUN
 *  并发探测在弱网下确实要这么久；「网络是好的却降对讲」主因就是打得慢不是打不通）。 */
function armWatchdog(callId: string): void {
  if (eng.watchdog) clearTimeout(eng.watchdog);
  eng.watchdog = setTimeout(() => {
    if (!eng.connected) {
      const cur = useOnlineCall.getState().call;
      if (cur && (cur.phase === 'connecting' || cur.phase === 'active')) {
        downgradeToWalkie('已切换为对讲模式 · 实时通道未打通（可点重试，文字消息照常）');
      }
    }
  }, 20_000);
}

// ---------------- SSE 'call' 事件处理 ----------------
type CallEvent =
  | { kind: 'invite'; call: OnlineCallInfo; from: { userId: string; nickname: string; avatar: string } }
  | { kind: 'accept'; callId: string }
  | { kind: 'reject'; callId: string }
  | { kind: 'cancel'; callId: string }
  | { kind: 'end'; callId: string; durationSec: number; channel: string }
  | { kind: 'signal'; callId: string; data: { t?: string; sdp?: string; candidate?: RTCIceCandidateInit } };

function handleCallEvent(ev: CallEvent): void {
  const cur = useOnlineCall.getState().call;
  switch (ev.kind) {
    case 'invite': {
      // v140 轮询兜底重放：同一通电话的重复邀请直接忽略（不触发忙线自动拒绝）
      if (cur && cur.id === ev.call.id) return;
      // 正在通话中 → 自动回忙（服务端已挡大多数，双保险）
      if (cur && cur.phase !== 'ended') {
        void onlineApi.callReject(ev.call.id).catch(() => undefined);
        return;
      }
      useOnlineCall.setState({
        call: {
          id: ev.call.id,
          role: 'callee',
          media: ev.call.media === 'video' ? 'video' : 'voice',
          peer: ev.from,
          phase: 'ringing-in',
          channel: 'p2p',
          startedAt: null,
          convKey: ev.call.convKey,
        },
        remoteStream: null, micMuted: false, camOff: false, incomingFull: false,
      });
      startRing('in');
      try {
        void navigator.vibrate?.([300, 200, 300, 200, 300]);
      } catch { /* 无震动 */ }
      // v141 息屏/后台来电：浏览器后台时弹系统通知（点开即接听页）；前台自静默不干扰全屏来电页
      void notifyIfHidden(callPeerDisplayName(ev.from), `邀请你${ev.call.media === 'video' ? '视频' : '语音'}通话`, {
        tag: `online-call-${ev.call.id}`,
        url: '/',
        icon: ev.from.avatar || undefined,
      });
      break;
    }
    case 'accept': {
      if (cur && cur.id === ev.callId && cur.role === 'caller' && cur.phase === 'ringing-out') {
        stopRing();
        void callerStartHandshake(ev.callId);
      }
      break;
    }
    case 'reject': {
      if (cur && cur.id === ev.callId) {
        stopRing();
        teardown(true);
        useOnlineCall.setState((s) => ({
          call: s.call ? { ...s.call, phase: 'ended', endText: '对方已拒绝' } : null,
          incomingFull: false,
          pip: false,
        }));
        setTimeout(() => useOnlineCall.setState({ call: null }), 1200);
      }
      break;
    }
    case 'cancel': {
      if (cur && cur.id === ev.callId && cur.role === 'callee') {
        stopRing();
        teardown(true);
        useOnlineCall.setState((s) => ({
          call: s.call ? { ...s.call, phase: 'ended', endText: '对方已取消' } : null,
          incomingFull: false,
          pip: false,
        }));
        setTimeout(() => useOnlineCall.setState({ call: null }), 1200);
      }
      break;
    }
    case 'end': {
      if (cur && cur.id === ev.callId) {
        stopRing();
        teardown(true);
        const mins = Math.floor(ev.durationSec / 60);
        const secs = ev.durationSec % 60;
        useOnlineCall.setState((s) => ({
          call: s.call
            ? { ...s.call, phase: 'ended', endText: ev.durationSec > 0 ? `通话结束 ${mins}:${String(secs).padStart(2, '0')}` : '通话结束' }
            : null,
          incomingFull: false,
          pip: false,
        }));
        setTimeout(() => useOnlineCall.setState({ call: null }), 1200);
      }
      break;
    }
    case 'signal': {
      if (!cur || cur.id !== ev.callId) return;
      const d = ev.data;
      // v4.9.35 信令指纹去重（SSE 直推与轮询兑底各送一遍同一帧；指纹=callId+类型+内容）——
      //  重复 offer/answer 是「接通失败已切换为对讲模式」的确定性根因，此处统一拦截
      const fp = `${ev.callId}|${d.t ?? ''}|${d.sdp ?? ''}|${d.candidate ? JSON.stringify(d.candidate) : ''}`;
      if (eng.seenSignals.has(fp)) return;
      eng.seenSignals.add(fp);
      if (d.t === 'offer' && d.sdp) {
        void calleeHandleOffer(ev.callId, d.sdp);
      } else if (d.t === 'mediadegraded') {
        // v144 对端摄像头不可用降语音：同步切语音 UI（视频区收起，头像出现）
        useOnlineCall.setState((s) => (s.call && s.call.media === 'video' ? { call: { ...s.call, media: 'voice' } } : {}));
      } else if (d.t === 'answer' && d.sdp && eng.pc) {
        // v4.9.35 answer 守卫：只在「已发 offer 等答案」状态下接收；重复/迟到帧静默忽略——
        //  旧版无条件 setRemoteDescription，stable 态抛 InvalidStateError 即降对讲，
        //  即使 P2P 已接通也会被重复帧拆链（用户「接通失败变对讲」的直接报错点）
        if (eng.connected || eng.pc.signalingState !== 'have-local-offer') return;
        void eng.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp }).catch(() => {
          // 只有「从未接通」的失败才降对讲；已接通后的异常帧一律忽略（链路活着不动它）
          if (!eng.connected) downgradeToWalkie('接通失败，已切换为对讲模式');
        });
      } else if (d.t === 'ice' && d.candidate) {
        if (eng.pc && eng.pc.remoteDescription) {
          void eng.pc.addIceCandidate(d.candidate).catch(() => undefined);
        } else {
          // 远端还没就绪（被叫未建 pc）→ 排队
          if (eng.pendingIce.length < 40) eng.pendingIce.push(d.candidate);
        }
      }
      break;
    }
  }
}

// 注册标记：store.ts 通过 dispatchOnlineCallEvent 分发 SSE 'call' 事件到本模块
// （store 不 import 本模块，避免循环依赖；本模块 import store 读写消息）

// ---------------- store ----------------
export const useOnlineCall = create<OnlineCallState>((set, get) => ({
  call: null,
  remoteStream: null,
  micMuted: false,
  camOff: false,
  speakerOn: false,
  walkieRecording: false,
  incomingFull: false,
  pip: false,

  setIncomingFull: (v) => set({ incomingFull: v }),

  setPip: (v) => set({ pip: v }),

  /** v146 对讲模式重试实时语音（主叫侧重新 offer 握手；被叫侧等主叫新 offer） */
  retryLive: () => {
    const cur = get().call;
    if (!cur || cur.phase !== 'active' || cur.channel !== 'walkie') return;
    if (cur.role !== 'caller') return;
    // 恢复 connecting 视觉 + 重新握手（teardown 里 pc 已拆，麦克风轨道需重申）
    useOnlineCall.setState((s) => ({ call: s.call ? { ...s.call, channel: 'p2p', endText: undefined } : null }));
    void callerStartHandshake(cur.id);
  },

  startCall: async (peer, media) => {
    if (get().call) return;
    const res = await onlineApi.callInvite(peer.userId, media);
    set({
        call: {
          id: res.call.id,
          role: 'caller',
          media,
          peer: { userId: peer.userId, nickname: peer.nickname, avatar: peer.avatar },
          phase: 'ringing-out',
          channel: 'p2p',
          startedAt: null,
          convKey: res.call.convKey,
        },
        remoteStream: null, micMuted: false, camOff: false, speakerOn: false, incomingFull: false, pip: false,
      });
      startRing('out');
      // 60s 响铃超时（服务端也会清 missed，这里先本地收尾体验更快）
      eng.ringTimeout = setTimeout(() => {
        const c = get().call;
        if (c && c.phase === 'ringing-out') {
          stopRing();
          teardown(true);
          set((s) => ({ call: s.call ? { ...s.call, phase: 'ended', endText: '对方未接听' } : null }));
          setTimeout(() => set({ call: null }), 1200);
        }
      }, 60_000);
  },

  acceptCall: async () => {
    const c = get().call;
    if (!c || c.phase !== 'ringing-in') return;
    stopRing();
    try {
      await onlineApi.callAccept(c.id);
      // 被叫：等主叫 offer（callerStartHandshake 发来 signal offer → calleeHandleOffer）
      set((s) => ({ call: s.call ? { ...s.call, phase: 'connecting' } : null, incomingFull: false }));
      // 主叫设备异常没发 offer → 15s 兜底降级对讲
      eng.watchdog = setTimeout(() => {
        const cc = get().call;
        if (cc && cc.phase === 'connecting' && !eng.connected) {
          downgradeToWalkie('接通超时，已切换为对讲模式');
        }
      }, 15_000);
    } catch (e) {
      teardown(true);
      set((s) => ({ call: s.call ? { ...s.call, phase: 'ended', endText: String((e as Error).message || '接听失败') } : null }));
      setTimeout(() => set({ call: null }), 1200);
    }
  },

  rejectCall: async () => {
    const c = get().call;
    if (!c || c.phase !== 'ringing-in') return;
    stopRing();
    teardown(true);
    set((s) => ({ call: s.call ? { ...s.call, phase: 'ended', endText: '已拒绝' } : null, incomingFull: false, pip: false }));
    setTimeout(() => set({ call: null }), 800);
    void onlineApi.callReject(c.id).catch(() => undefined);
  },

  hangup: () => {
    const c = get().call;
    if (!c) return;
    stopRing();
    const durationSec = c.startedAt ? Math.floor((Date.now() - c.startedAt) / 1000) : 0;
    const wasActive = c.phase === 'active';
    const channel = c.channel;
    teardown(true);
    set((s) => ({
      call: s.call
        ? {
            ...s.call,
            phase: 'ended',
            endText: wasActive
              ? `通话结束 ${Math.floor(durationSec / 60)}:${String(durationSec % 60).padStart(2, '0')}`
              : c.role === 'caller' ? '已取消' : '已结束',
          }
        : null,
      incomingFull: false,
      pip: false,
    }));
    setTimeout(() => set({ call: null }), 1000);
    // 响铃中挂断 = 主叫 cancel / 被叫对端会有 end 事件兜底；接通后挂断 = end
    if (c.role === 'caller' && !wasActive) {
      void onlineApi.callCancel(c.id).catch(() => undefined);
    } else {
      void onlineApi.callEnd(c.id, durationSec, channel).catch(() => undefined);
    }
  },

  toggleMic: () => {
    const next = !get().micMuted;
    eng.localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    set({ micMuted: next });
  },

  toggleCam: () => {
    const next = !get().camOff;
    eng.localStream?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
    set({ camOff: next });
  },

  toggleSpeaker: () => {
    set((s) => ({ speakerOn: !s.speakerOn }));
  },
}));

/** 给 store.ts SSE 分发用的注册器（store 不 import 本模块，避免循环依赖） */
export function dispatchOnlineCallEvent(ev: unknown): void {
  try {
    handleCallEvent(ev as CallEvent);
  } catch {
    /* 坏帧忽略 */
  }
}

/** 对讲录音的收发（通话页大按钮驱动；≤15s 自动发送） */
export function startWalkieRec(onDone: (dataUrl: string, dur: number) => void, onTooShort: () => void): void {
  void (async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 24_000 } : undefined);
      const chunks: Blob[] = [];
      const startAt = Date.now();
      rec.ondataavailable = (e): void => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        useOnlineCall.setState({ walkieRecording: false });
        const dur = (Date.now() - startAt) / 1000;
        if (dur < 0.6) {
          onTooShort();
          return;
        }
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size > 300_000) {
          onTooShort();
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          if (dataUrl.startsWith('data:audio/')) onDone(dataUrl, Math.min(dur, 15));
        };
        reader.readAsDataURL(blob);
      };
      useOnlineCall.setState({ walkieRecording: true });
      rec.start(250);
      // 15s 自动发送
      setTimeout(() => {
        try {
          if (rec.state === 'recording') rec.stop();
        } catch { /* 已停 */ }
      }, 15_000);
      // 存到引擎上以便手动停
      (eng as CallEngine & { walkieRec?: MediaRecorder }).walkieRec = rec;
    } catch {
      useOnlineCall.setState({ walkieRecording: false });
      onTooShort();
    }
  })();
}

export function stopWalkieRec(): void {
  const rec = (eng as CallEngine & { walkieRec?: MediaRecorder }).walkieRec;
  try {
    if (rec && rec.state === 'recording') rec.stop();
  } catch { /* 已停 */ }
}

/** 对讲语音发送（走普通消息通道，payload.walkie 标记；v149 只在通话页实时播放，聊天界面统一过滤不显示） */
export async function sendWalkieVoice(convKey: string, peerId: string, dataUrl: string, dur: number, callId: string): Promise<void> {
  const convType: 'direct' | 'group' | 'listen' = convKey.startsWith('d:') ? 'direct' : convKey.startsWith('g:') ? 'group' : 'listen';
  await onlineApi.send({
    convType,
    ...(convType === 'direct' ? { peerId } : convType === 'group' ? { groupId: convKey.slice(2) } : { roomId: convKey.slice(2) }),
    kind: 'voice',
    content: '',
    payload: { voice: dataUrl, dur: Math.min(dur, 15), walkie: true, callId },
  });
}
