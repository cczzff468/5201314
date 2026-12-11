/**
 * v141 群语音通话客户端（mesh WebRTC 多人语音）：
 *
 * - 拓扑：全连接 mesh（每两人一条 RTCPeerConnection；3~8 人规模语音够用）；
 *   建连规则确定性：一对成员中 userId 字典序大的一方发起 offer（两端跑同一规则，
 *   恰好一方发 offer，无冲突）；
 * - 生命周期：startGroupCall(groupId) 建房即入（发起人）；他人收到 SSE 'gcall' invite
 *   → 全局弹窗（OnlineGlobalLayer）「加入/忽略」→ joinGroupCall(callId)；
 * - 状态同步：服务端广播 'state'（成员表增减/麦况），本端 reconcile：
 *   新成员 → 建 pc（按规则决定谁 offer）；离开成员 → 关 pc 停流；
 * - 信令：'signal' {toUserId, data}（offer/answer/ice）经服务端 SSE 定向转发；
 * - 说话指示：AudioContext 分析器逐流测电平（含本地），500ms 粒度刷新 speaking 表；
 * - 结束：最后一人离开服务端判 ended 广播 → 本端拆机收层；页面关闭自动 leave
 *   （beforeunload 尽力而为 + 服务端 3h 超时兜底）。
 */
import { create } from 'zustand';
// v142 复用 1v1 通话的统一 ICE 配置（STUN + Open Relay 免费 TURN 中继）
import { ONLINE_ICE_SERVERS } from './call';

export interface GCallMember {
  userId: string;
  nickname: string;
  avatar: string;
  micMuted: boolean;
  joinedAt: string;
}

export interface GCallInfo {
  id: string;
  groupId: string;
  groupName: string;
  status: string;
  createdAt: string;
  startedAt: string | null;
  members: GCallMember[];
}

interface GCallState {
  /** 当前通话（null = 不在通话中） */
  call: GCallInfo | null;
  /** 我是否已在房间里（invite 收到但未加入时 call 有值、inRoom=false） */
  inRoom: boolean;
  micMuted: boolean;
  /** 说话指示（含本地 me 键） */
  speaking: Record<string, boolean>;
  /** 远端流版本号（UI 拉最新 remotes 用） */
  remoteVersion: number;
  /** 结束提示文案（短暂展示后收层） */
  endText: string | null;
  myUserId: string;
  startGroupCall: (groupId: string) => Promise<void>;
  joinGroupCall: (callId: string) => Promise<void>;
  leaveGroupCall: () => Promise<void>;
  toggleMic: () => void;
}

/** 远端音频元素表（模块级：播放不进 React 树） */
const remoteAudios = new Map<string, HTMLAudioElement>();
/** 对等连接表 */
const pcs = new Map<string, RTCPeerConnection>();
/** ICE 早到排队（对端 pc 未建时先攒着） */
const pendingIce = new Map<string, RTCIceCandidateInit[]>();
/** 本地麦克风流 */
let localStream: MediaStream | null = null;
/** 说话检测 */
let audioCtx: AudioContext | null = null;
let speakTimer: ReturnType<typeof setInterval> | null = null;
const analysers = new Map<string, { an: AnalyserNode; buf: Uint8Array; src: MediaStreamAudioSourceNode }>();

async function apiPost(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch('/api/online/gcall', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || data.ok === false) {
    throw new Error(typeof data.error === 'string' ? data.error : `请求失败（${res.status}）`);
  }
  return data;
}

function myUserIdNow(): string {
  return useGroupCall.getState().myUserId;
}

/** 挂远端流（隐藏 audio 元素播放） */
function attachRemote(userId: string, stream: MediaStream): void {
  let el = remoteAudios.get(userId);
  if (!el) {
    el = document.createElement('audio');
    el.autoplay = true;
    (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
    el.style.display = 'none';
    document.body.appendChild(el);
    remoteAudios.set(userId, el);
  }
  if (el.srcObject !== stream) {
    el.srcObject = stream;
    void el.play().catch(() => undefined);
  }
  hookAnalyser(userId, stream);
}

/** 说话电平检测（每流一个分析器） */
function hookAnalyser(userId: string, stream: MediaStream): void {
  try {
    if (!audioCtx) audioCtx = new AudioContext();
    if (analysers.has(userId)) return;
    const src = audioCtx.createMediaStreamSource(stream);
    const an = audioCtx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    analysers.set(userId, { an, buf: new Uint8Array(an.frequencyBinCount), src });
  } catch {
    /* AudioContext 不可用：跳过说话指示 */
  }
}

function startSpeakWatchdog(): void {
  if (speakTimer) return;
  speakTimer = setInterval(() => {
    const out: Record<string, boolean> = {};
    let changed = false;
    const prev = useGroupCall.getState().speaking;
    for (const [uid, { an, buf }] of analysers) {
      an.getByteFrequencyData(buf as unknown as Uint8Array<ArrayBuffer>);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      const speaking = rms > 12;
      out[uid] = speaking;
      if (!!prev[uid] !== speaking) changed = true;
    }
    // 本地静音时永不显示在说
    if (useGroupCall.getState().micMuted && out[myUserIdNow()]) {
      out[myUserIdNow()] = false;
      changed = true;
    }
    if (changed) useGroupCall.setState({ speaking: out });
  }, 500);
}

function stopSpeakWatchdog(): void {
  if (speakTimer) {
    clearInterval(speakTimer);
    speakTimer = null;
  }
  for (const { src } of analysers.values()) {
    try {
      src.disconnect();
    } catch { /* 已断 */ }
  }
  analysers.clear();
}

/** 关掉与某个成员的连接 */
function closePeer(userId: string): void {
  const pc = pcs.get(userId);
  if (pc) {
    try {
      pc.close();
    } catch { /* 已关 */ }
    pcs.delete(userId);
  }
  pendingIce.delete(userId);
  const el = remoteAudios.get(userId);
  if (el) {
    try {
      el.remove();
    } catch { /* 无 */ }
    remoteAudios.delete(userId);
  }
  const a = analysers.get(userId);
  if (a) {
    try {
      a.src.disconnect();
    } catch { /* 无 */ }
    analysers.delete(userId);
  }
  const cur = useGroupCall.getState().speaking;
  if (cur[userId]) {
    const next = { ...cur };
    delete next[userId];
    useGroupCall.setState({ speaking: next });
  }
}

/** 全拆（退出/结束） */
function teardown(): void {
  for (const uid of [...pcs.keys()]) closePeer(uid);
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }
  stopSpeakWatchdog();
  void audioCtx?.close().catch(() => undefined);
  audioCtx = null;
}

async function ensureMic(): Promise<MediaStream> {
  if (localStream && localStream.getAudioTracks().some((t) => t.readyState === 'live')) return localStream;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false,
  });
  localStream = stream;
  hookAnalyser(myUserIdNow(), stream);
  return stream;
}

/** 建对等连接（含轨道/回调装配）；返回 pc（v142 复用统一 ICE：STUN + Open Relay 免费 TURN 中继） */
function createPeer(peerId: string): RTCPeerConnection {
  const pc = new RTCPeerConnection({ iceServers: ONLINE_ICE_SERVERS });
  pcs.set(peerId, pc);
  if (localStream) {
    for (const track of localStream.getTracks()) pc.addTrack(track, localStream);
  }
  pc.ontrack = (ev) => {
    const [stream] = ev.streams;
    if (stream) attachRemote(peerId, stream);
  };
  pc.onicecandidate = (ev) => {
    if (ev.candidate) {
      const callId = useGroupCall.getState().call?.id;
      if (callId) {
        void apiPost({ action: 'signal', callId, toUserId: peerId, data: { t: 'ice', candidate: ev.candidate.toJSON() } }).catch(() => undefined);
      }
    }
  };
  return pc;
}

/** 状态 reconcile：成员表 → 建连/拆连（userId 大的一方发起 offer） */
function reconcileMembers(members: GCallMember[]): void {
  const me = myUserIdNow();
  const live = new Set(members.map((m) => m.userId).filter((u) => u !== me));
  // 拆：已离开的成员
  for (const uid of [...pcs.keys()]) {
    if (!live.has(uid)) closePeer(uid);
  }
  // 建：新成员（只处理我没连的；offer 发起权 = userId 字典序大者）
  for (const uid of live) {
    if (pcs.has(uid)) continue;
    const pc = createPeer(uid);
    if (me > uid) {
      void (async () => {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          const callId = useGroupCall.getState().call?.id;
          if (callId) {
            await apiPost({ action: 'signal', callId, toUserId: uid, data: { t: 'offer', sdp: pc.localDescription?.sdp ?? '' } });
          }
        } catch {
          /* 单路失败不影响其他路 */
        }
      })();
    }
  }
}

export const useGroupCall = create<GCallState>((set, get) => ({
  call: null,
  inRoom: false,
  micMuted: false,
  speaking: {},
  remoteVersion: 0,
  endText: null,
  myUserId: '',

  startGroupCall: async (groupId) => {
    if (get().call) throw new Error('你已在群语音通话中');
    await ensureMic();
    const r = (await apiPost({ action: 'start', groupId })) as { call: GCallInfo };
    set({ call: r.call, inRoom: true, micMuted: false, endText: null });
    // myUserId 由 bindGCallIdentity 从在线 store 注入（登录后即绑定，见 OnlineGlobalLayer）
    reconcileMembers(r.call.members);
    startSpeakWatchdog();
  },

  joinGroupCall: async (callId) => {
    await ensureMic();
    const r = (await apiPost({ action: 'join', callId })) as { call: GCallInfo };
    if (!r.call) throw new Error('通话已结束');
    set({ call: r.call, inRoom: true, micMuted: false, endText: null });
    reconcileMembers(r.call.members);
    startSpeakWatchdog();
  },

  leaveGroupCall: async () => {
    const callId = get().call?.id;
    const inRoom = get().inRoom;
    set({ call: null, inRoom: false, speaking: {}, remoteVersion: get().remoteVersion + 1 });
    teardown();
    if (callId && inRoom) {
      await apiPost({ action: 'leave', callId }).catch(() => undefined);
    }
  },

  toggleMic: () => {
    const next = !get().micMuted;
    localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    set({ micMuted: next });
    const callId = get().call?.id;
    if (callId) void apiPost({ action: 'mute', callId, muted: next }).catch(() => undefined);
  },
}));

/** 在线 store 注入我的 userId（登录后调用一次；引擎各处用 myUserIdNow() 读） */
export function bindGCallIdentity(userId: string): void {
  if (useGroupCall.getState().myUserId !== userId) {
    useGroupCall.setState({ myUserId: userId });
  }
}

// ---------------- SSE 'gcall' 事件处理（store.ts 分发） ----------------

type GCallEvent =
  | { kind: 'invite'; call: GCallInfo; from: { userId: string; nickname: string; avatar: string } }
  | { kind: 'state'; call: GCallInfo }
  | { kind: 'ended'; callId: string; groupId: string }
  | { kind: 'signal'; callId: string; from: string; data: { t?: string; sdp?: string; candidate?: RTCIceCandidateInit } };

export async function dispatchGCallEvent(ev: GCallEvent): Promise<void> {
  const st = useGroupCall.getState();
  switch (ev.kind) {
    case 'invite': {
      // 已在同群通话（比如自己是发起人收到回声）忽略；已在别的通话 → 忽略（微信同款不抢线）
      if (st.call && st.call.id === ev.call.id) return;
      if (st.call) return;
      // 存进 store（inRoom=false）：全局层弹「加入/忽略」
      useGroupCall.setState({ call: ev.call, inRoom: false });
      break;
    }
    case 'state': {
      // 只有我关心的这通（在房里或待加入弹窗）才处理
      if (!st.call || st.call.id !== ev.call.id) return;
      useGroupCall.setState({ call: ev.call, remoteVersion: st.remoteVersion + 1 });
      if (st.inRoom) reconcileMembers(ev.call.members);
      break;
    }
    case 'ended': {
      if (!st.call || st.call.id !== ev.callId) return;
      useGroupCall.setState({ call: null, inRoom: false, speaking: {}, endText: '通话已结束', remoteVersion: st.remoteVersion + 1 });
      teardown();
      setTimeout(() => {
        if (!useGroupCall.getState().call) useGroupCall.setState({ endText: null });
      }, 1500);
      break;
    }
    case 'signal': {
      if (!st.call || st.call.id !== ev.callId || !st.inRoom) return;
      const d = ev.data;
      if (d.t === 'offer' && d.sdp) {
        const pc = pcs.get(ev.from) ?? createPeer(ev.from);
        void (async () => {
          try {
            await pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
            for (const c of pendingIce.get(ev.from) ?? []) {
              await pc.addIceCandidate(c).catch(() => undefined);
            }
            pendingIce.delete(ev.from);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await apiPost({ action: 'signal', callId: ev.callId, toUserId: ev.from, data: { t: 'answer', sdp: pc.localDescription?.sdp ?? '' } });
          } catch {
            /* 单路失败忽略 */
          }
        })();
      } else if (d.t === 'answer' && d.sdp) {
        const pc = pcs.get(ev.from);
        if (pc) void pc.setRemoteDescription({ type: 'answer', sdp: d.sdp }).catch(() => undefined);
      } else if (d.t === 'ice' && d.candidate) {
        const pc = pcs.get(ev.from);
        if (pc && pc.remoteDescription) {
          void pc.addIceCandidate(d.candidate).catch(() => undefined);
        } else {
          const q = pendingIce.get(ev.from) ?? [];
          if (q.length < 60) q.push(d.candidate);
          pendingIce.set(ev.from, q);
        }
      }
      break;
    }
  }
}

/** 查群当前进行中的通话（群聊页入口按钮用） */
export async function gcallActiveOf(groupId: string): Promise<GCallInfo | null> {
  try {
    const res = await fetch(`/api/online/gcall?groupId=${encodeURIComponent(groupId)}`, { credentials: 'same-origin' });
    const data = (await res.json()) as { ok?: boolean; call?: GCallInfo | null };
    return data.ok ? (data.call ?? null) : null;
  } catch {
    return null;
  }
}

/** 页面关闭自动退出（尽力而为；服务端 3h 超时兜底） */
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    const st = useGroupCall.getState();
    if (st.call && st.inRoom) {
      const callId = st.call.id;
      void fetch('/api/online/gcall', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'leave', callId }),
        keepalive: true,
      }).catch(() => undefined);
    }
  });
}
