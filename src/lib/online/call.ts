'use client';

/**
 * 真人通话引擎（v4.9.36 全面切换「服务器中继实时语音」）：
 *
 * 背景：旧版 WebRTC P2P（STUN 打洞 + 免费 TURN 中继）在两位真机用户的国内移动网络下
 * 打洞/TURN 皆不可达，20s 看门狗必超时 → 永久复现「接通失败，已切换为对讲模式」。
 * 机主令：不能修就换更好的方法——中继方案接通是确定性事件，不再有任何握手/看门狗。
 *
 * 链路：
 * - 呼叫流程沿用服务端状态机：invite(ringing) → accept(active) → end（callcard 落聊天记录）；
 * - 接通后双方立即进入 active（无「接通中…」握手阶段）：
 *   · 发送：麦克风 → AudioContext 采集（默认采样率，软件降至 16kHz 单声道）
 *     → int16 PCM → base64 → POST /api/online/call {action:'voice'}（~600ms/帧）
 *     → 服务端 SSE 直推对端 → 对端 WebAudio 顺序播放（120ms 抖动缓冲，断流自动续播）；
 *   · 视频：本地摄像头每 2.5s 抓帧 JPEG(q0.55, 288×216) → {action:'vframe'} → 对端
 *     显示帧画面（低帧率但真实可用——P2P 视频在国内同样不可达，帧中继保真可用性）；
 * - 兼容性：纯 WebAudio + getUserMedia + ScriptProcessor（全浏览器可用含 iOS Safari），
 *   PCM 裸流不依赖任何编解码器（旧对讲 audio/webm 在 iPhone 上无法播放的问题一并消除）；
 * - 静音 = 停止发送（对端停播）；说话指示 = 收帧 RMS 电平检测；
 * - 事件接线：store.ts 的 SSE 'call' 监听 → dispatchOnlineCallEvent（注册模式防循环依赖）。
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
  /** ringing-out=我呼出等接听 ringing-in=对方呼入 active=通话中 ended=已结束 */
  phase: 'ringing-out' | 'ringing-in' | 'active' | 'ended';
  /** v4.9.36 中继直连（唯一通道；字段保留向后兼容） */
  channel: 'relay';
  /** ended 相位的状态文案（已取消/对方已拒绝/未接听/通话结束） */
  endText?: string;
  /** active 起点毫秒（计时用） */
  startedAt: number | null;
  convKey: string;
}

interface OnlineCallState {
  call: ActiveCall | null;
  /** v4.9.36 中继视频：对端最近一帧 JPEG dataURL（voice 通话为 null） */
  remoteFrame: string | null;
  /** 对端正在说话（收帧 RMS 检测） */
  peerTalking: boolean;
  micMuted: boolean;
  camOff: boolean;
  speakerOn: boolean;
  /** 麦克风不可用原因（接通后仍然连着：听得到对方说不了话） */
  micError: string | null;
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
}

// ---- 引擎单例（挂 globalThis 防 HMR 重连） ----
interface CallEngine {
  /** 采集/播放共用音频上下文（挂通话即建） */
  ctx: AudioContext | null;
  /** 主输出音量（扬声器开关） */
  outGain: GainNode | null;
  /** 麦克风流 */
  localStream: MediaStream | null;
  /** ScriptProcessor 采集节点（已废弃但全兼容，含 iOS Safari） */
  proc: ScriptProcessorNode | null;
  srcNode: MediaStreamAudioSourceNode | null;
  /** 待发送采样（ctx 采样率 Float32 源数据线性降到 16k 后 int16 存放） */
  pend: number[];
  seq: number;
  /** 播放游标（ctx.currentTime 域；断流/欠载时重置） */
  nextPlayAt: number;
  /** 上次收到帧时间（断流检测） */
  lastFrameAt: number;
  /** 视频帧采集 */
  frameTimer: ReturnType<typeof setInterval> | null;
  frameVideo: HTMLVideoElement | null;
  frameCanvas: HTMLCanvasElement | null;
  /** peerTalking 恢复计时 */
  talkingTimer: ReturnType<typeof setTimeout> | null;
  /** 响铃超时（呼出 60s） */
  ringTimeout: ReturnType<typeof setTimeout> | null;
  /** 铃声定时器 */
  ringTimer: ReturnType<typeof setInterval> | null;
  /** 铃声音频上下文 */
  ringCtx: AudioContext | null;
}
const g = globalThis as unknown as { __onlineCallEngine?: CallEngine };
const eng: CallEngine = (g.__onlineCallEngine ??= {
  ctx: null, outGain: null, localStream: null, proc: null, srcNode: null, pend: [], seq: 0,
  nextPlayAt: 0, lastFrameAt: 0, frameTimer: null, frameVideo: null, frameCanvas: null,
  talkingTimer: null, ringTimeout: null, ringTimer: null, ringCtx: null,
});

// ---------------- 常量 ----------------

/** 目标语音采样率（16kHz 单声道：电话音质，600ms ≈ 26KB base64，流量友好） */
const PCM_RATE = 16000;
/** 每帧目标时长（毫秒） */
const CHUNK_MS = 600;
/** 每帧采样数 */
const CHUNK_LEN = (PCM_RATE * CHUNK_MS) / 1000;
/** 播放抖动缓冲（秒）：新会话首帧延迟，之后顺序接排；欠载超过则重置游标 */
const JITTER_S = 0.12;

/** v142 免费零配置 ICE（gcall 群语音仍在用；1v1 已切中继） */
export const ONLINE_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478', 'stun:stun.syncthing.net:3478', 'stun:global.stun.twilio.com:3478'] },
  { urls: 'stun:openrelay.metered.ca:80' },
  { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
];

// ---------------- 基础工具 ----------------

function b64Encode(bytes: Uint8Array): string {
  let bin = '';
  const STEP = 0x8000;
  for (let i = 0; i < bytes.length; i += STEP) {
    bin += String.fromCharCode(...bytes.subarray(i, i + STEP));
  }
  return btoa(bin);
}

function b64DecodeToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 线性插值重采样（任意采样率 → 目标采样率，单声道） */
function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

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
  if (eng.ringTimeout) {
    clearTimeout(eng.ringTimeout);
    eng.ringTimeout = null;
  }
  if (eng.frameTimer) {
    clearInterval(eng.frameTimer);
    eng.frameTimer = null;
  }
  if (eng.frameVideo) {
    try {
      eng.frameVideo.pause();
      eng.frameVideo.srcObject = null;
      eng.frameVideo.remove();
    } catch { /* 无 */ }
    eng.frameVideo = null;
  }
  eng.frameCanvas = null;
  if (eng.proc) {
    try {
      eng.proc.onaudioprocess = null;
      eng.proc.disconnect();
    } catch { /* 已断 */ }
    eng.proc = null;
  }
  if (eng.srcNode) {
    try {
      eng.srcNode.disconnect();
    } catch { /* 已断 */ }
    eng.srcNode = null;
  }
  eng.localStream?.getTracks().forEach((t) => t.stop());
  eng.localStream = null;
  if (eng.ctx) {
    try {
      void eng.ctx.close().catch(() => undefined);
    } catch { /* 已关 */ }
    eng.ctx = null;
  }
  eng.outGain = null;
  eng.pend = [];
  eng.seq = 0;
  eng.nextPlayAt = 0;
  eng.lastFrameAt = 0;
  if (eng.talkingTimer) {
    clearTimeout(eng.talkingTimer);
    eng.talkingTimer = null;
  }
  if (!subtle) {
    useOnlineCall.setState({ remoteFrame: null, micMuted: false, peerTalking: false, walkieRecording: false });
  }
}

/** v146 麦克风申请（带重试）：上轮遗留的「Permission denied 误报」高发场景——
 *  刚挂断/对讲录音后立刻再拨，采音轨道还没完全释放（Chrome 在 macOS/Windows 上
 *  会瞬时返回 NotAllowedError/AbortError）；600ms 后重试两次即可拿到。重试期间用户无感。 */
async function getMicStream(): Promise<MediaStream> {
  if (eng.localStream?.getAudioTracks().some((t) => t.readyState === 'live')) return eng.localStream;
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

/** v146 麦克风错误归类（中继模式提示「你能听到对方」不会全断） */
function micErrorText(e: unknown): string {
  const name = (e as Error)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '麦克风权限被拒（浏览器地址栏 › 麦克风 › 允许后重拨）';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '未检测到麦克风设备';
  return `麦克风暂时不可用（${String((e as Error)?.message || (e as Error)?.name || '未知').slice(0, 24)}）`;
}

// ---------------- v4.9.36 中继引擎 ----------------

/** 确保音频上下文（用户手势上下文里调用才不会被 iOS 挂起） */
function ensureCtx(): AudioContext {
  if (!eng.ctx || eng.ctx.state === 'closed') {
    eng.ctx = new AudioContext();
    eng.outGain = eng.ctx.createGain();
    eng.outGain.gain.value = 0.95;
    eng.outGain.connect(eng.ctx.destination);
  }
  void eng.ctx.resume().catch(() => undefined);
  return eng.ctx;
}

/** 发送一帧语音（int16 采样 → base64 → POST；静音状态由调用点跳过） */
function sendChunk(int16: Int16Array, callId: string): void {
  if (int16.length === 0) return;
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  const b64 = b64Encode(bytes);
  eng.seq += 1;
  void onlineApi
    .callVoiceChunk(callId, b64, eng.seq)
    .catch(() => undefined); // 丢帧=短促静音，不重试不报错
}

/** 启动中继发送（麦克风采集 → 600ms 帧软降到 16k 发出） */
async function startRelayCapture(callId: string, media: 'voice' | 'video'): Promise<void> {
  const ctx = ensureCtx();
  const stream = await getMicStream();
  eng.localStream = stream;
  const src = ctx.createMediaStreamSource(stream);
  eng.srcNode = src;
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  eng.proc = proc;
  const inRate = ctx.sampleRate;
  proc.onaudioprocess = (e): void => {
    try {
      const cur = useOnlineCall.getState().call;
      if (!cur || cur.phase !== 'active') return;
      const raw = e.inputBuffer.getChannelData(0);
      // ctx 采样率 → 16k 线性降采样 → int16 累积
      const ds = resample(raw, inRate, PCM_RATE);
      for (let i = 0; i < ds.length; i++) {
        const v = Math.max(-1, Math.min(1, ds[i]));
        eng.pend.push(v < 0 ? v * 0x8000 : v * 0x7fff);
      }
      if (eng.pend.length >= CHUNK_LEN) {
        const slice = eng.pend.splice(0, CHUNK_LEN);
        const arr = new Int16Array(slice.length);
        for (let i = 0; i < slice.length; i++) arr[i] = slice[i];
        // 静音：不发（对端自然静音，带宽省）
        if (!useOnlineCall.getState().micMuted) sendChunk(arr, callId);
      }
    } catch {
      /* 单帧失败忽略 */
    }
  };
  src.connect(proc);
  // ScriptProcessor 需要接到 destination 才跑（iOS 必须）；音量 0 避免本地回放自己
  const silent = ctx.createGain();
  silent.gain.value = 0;
  proc.connect(silent);
  silent.connect(ctx.destination);

  // 视频通话：抓帧通道（摄像头并行申请，失败降语音）
  if (media === 'video') {
    void navigator.mediaDevices
      .getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } })
      .then((cam) => {
        for (const t of cam.getTracks()) eng.localStream?.addTrack(t);
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        v.autoplay = true;
        v.style.display = 'none';
        v.srcObject = cam;
        document.body.appendChild(v);
        void v.play().catch(() => undefined);
        eng.frameVideo = v;
        const canvas = document.createElement('canvas');
        canvas.width = 288;
        canvas.height = 216;
        eng.frameCanvas = canvas;
        if (eng.frameTimer) clearInterval(eng.frameTimer);
        eng.frameTimer = setInterval(() => {
          const cur = useOnlineCall.getState().call;
          if (!cur || cur.phase !== 'active' || !eng.frameVideo || !eng.frameCanvas) return;
          if (useOnlineCall.getState().camOff) return; // 摄像头关闭：停发帧（轨道已停，双保险）
          try {
            const c2d = eng.frameCanvas.getContext('2d');
            if (!c2d) return;
            c2d.drawImage(eng.frameVideo, 0, 0, eng.frameCanvas.width, eng.frameCanvas.height);
            const frame = eng.frameCanvas.toDataURL('image/jpeg', 0.55);
            if (frame.length > 4_000) void onlineApi.callVideoFrame(callId, frame).catch(() => undefined);
          } catch {
            /* 帧失败忽略 */
          }
        }, 2500);
      })
      .catch(() => {
        // 摄像头不可用/被拒：降级语音通话（麦克风继续；通知对端同步 UI）
        useOnlineCall.setState((s) => (s.call && s.call.media === 'video' ? { call: { ...s.call, media: 'voice' } } : {}));
      });
  }
}

/** 接通（双方各自调用；确定性事件——无握手） */
async function startRelay(callId: string, media: 'voice' | 'video'): Promise<void> {
  useOnlineCall.setState((s) => ({
    call: s.call
      ? { ...s.call, phase: 'active', channel: 'relay', startedAt: s.call.startedAt ?? Date.now(), endText: undefined }
      : null,
    micError: null,
  }));
  try {
    await startRelayCapture(callId, media);
  } catch (e) {
    // 麦克风拿不到：通话仍然接着（能听能打字，说不了话）——不再降级/不再断
    useOnlineCall.setState({ micError: micErrorText(e) });
  }
}

/** 收到对端语音帧：解码 → 顺序排播（抖动缓冲 + 欠载重置）+ RMS 说话检测 */
function handleVoiceChunk(chunk: string): void {
  const cur = useOnlineCall.getState().call;
  if (!cur || cur.phase !== 'active' || !eng.ctx || !eng.outGain) return;
  try {
    const bytes = b64DecodeToBytes(chunk);
    const i16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    const f32 = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
    // 16k → ctx 采样率（线性插值回放，Safari 不支持异采样率 AudioBuffer 的兼容路径）
    const outRate = eng.ctx.sampleRate;
    const up = resample(f32, PCM_RATE, outRate);
    const buf = eng.ctx.createBuffer(1, up.length, outRate);
    // v4.9.75 tsc 收口：TS 5.7 起 Float32Array 带缓冲区泛型——copyToChannel 收
    // Float32Array<ArrayBuffer>，resample 的裸返回是 ArrayBufferLike，边界处收窄
    buf.copyToChannel(up as Float32Array<ArrayBuffer>, 0);
    const src = eng.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(eng.outGain);
    const now = eng.ctx.currentTime;
    // 断流/首帧：重置播放游标（JITTER_S 缓冲起步）
    if (eng.nextPlayAt < now + 0.03 || eng.nextPlayAt - now > 1.5) {
      eng.nextPlayAt = now + JITTER_S;
    }
    src.start(eng.nextPlayAt);
    eng.nextPlayAt += up.length / outRate;
    eng.lastFrameAt = Date.now();
    // RMS 说话检测（阈值与群通话一致）
    let sum = 0;
    for (let i = 0; i < f32.length; i++) sum += f32[i] * f32[i];
    const rms = Math.sqrt(sum / f32.length);
    if (rms > 0.012) {
      if (!useOnlineCall.getState().peerTalking) useOnlineCall.setState({ peerTalking: true });
      if (eng.talkingTimer) clearTimeout(eng.talkingTimer);
      eng.talkingTimer = setTimeout(() => useOnlineCall.setState({ peerTalking: false }), 1400);
    }
  } catch {
    /* 坏帧忽略 */
  }
}

/** 收到对端视频帧 */
function handleVideoFrame(frame: string): void {
  const cur = useOnlineCall.getState().call;
  if (!cur || cur.phase !== 'active') return;
  useOnlineCall.setState({ remoteFrame: frame });
}

// ---------------- SSE 'call' 事件处理 ----------------
type CallEvent =
  | { kind: 'invite'; call: OnlineCallInfo; from: { userId: string; nickname: string; avatar: string } }
  | { kind: 'accept'; callId: string }
  | { kind: 'reject'; callId: string }
  | { kind: 'cancel'; callId: string }
  | { kind: 'end'; callId: string; durationSec: number; channel: string }
  | { kind: 'voice'; callId: string; from: string; seq: number; chunk: string }
  | { kind: 'vframe'; callId: string; from: string; frame: string }
  | { kind: 'signal'; callId: string; data: { t?: string } };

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
          channel: 'relay',
          startedAt: null,
          convKey: ev.call.convKey,
        },
        remoteFrame: null, micMuted: false, camOff: false, micError: null, incomingFull: false,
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
        // v4.9.36 中继：接听即接通（确定性）
        void startRelay(ev.callId, cur.media);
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
    case 'voice': {
      if (!cur || cur.id !== ev.callId) return;
      handleVoiceChunk(ev.chunk);
      break;
    }
    case 'vframe': {
      if (!cur || cur.id !== ev.callId) return;
      handleVideoFrame(ev.frame);
      break;
    }
    case 'signal': {
      // v4.9.36 新客户端不再走 WebRTC；旧帧（跨端版本差）静默忽略
      break;
    }
  }
}

// ---------------- store ----------------
export const useOnlineCall = create<OnlineCallState & { walkieRecording?: boolean }>((set, get) => ({
  call: null,
  remoteFrame: null,
  peerTalking: false,
  micMuted: false,
  camOff: false,
  speakerOn: false,
  micError: null,
  incomingFull: false,
  pip: false,

  setIncomingFull: (v) => set({ incomingFull: v }),

  setPip: (v) => set({ pip: v }),

  startCall: async (peer, media) => {
    if (get().call) return;
    const res = await onlineApi.callInvite(peer.userId, media);
    // v4.9.36 iOS AudioContext 需用户手势解锁：呼出（点击=手势）时就建好音频上下文
    ensureCtx();
    set({
      call: {
        id: res.call.id,
        role: 'caller',
        media,
        peer: { userId: peer.userId, nickname: peer.nickname, avatar: peer.avatar },
        phase: 'ringing-out',
        channel: 'relay',
        startedAt: null,
        convKey: res.call.convKey,
      },
      remoteFrame: null, micMuted: false, camOff: false, speakerOn: false, micError: null, incomingFull: false, pip: false,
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
    // v4.9.36 iOS：接听（点击=手势）时就建好音频上下文，随后的中继全程可用
    ensureCtx();
    try {
      await onlineApi.callAccept(c.id);
      // 接听即接通：中继立即启动（麦克风失败也不挂断，见 startRelay）
      await startRelay(c.id, c.media);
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
      void onlineApi.callEnd(c.id, durationSec, 'relay').catch(() => undefined);
    }
  },

  toggleMic: () => {
    const next = !get().micMuted;
    // 中继静音 = 停止发送帧（采集照旧，恢复即时）
    set({ micMuted: next });
  },

  toggleCam: () => {
    const next = !get().camOff;
    set({ camOff: next });
    // 视频帧通道暂停/恢复（摄像头轨道本身保持活，恢复无延迟）
    eng.localStream?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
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

/** v4.9.36 兼容层：旧 UI 引用的对讲接口（不再使用；保留导出避免编译错） */
export function startWalkieRec(): void { /* v4.9.36 中继模式下已退役 */ }
export function stopWalkieRec(): void { /* 已退役 */ }
