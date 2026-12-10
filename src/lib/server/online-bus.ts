/**
 * 联机定向推送总线（v132 联机功能）：
 * - 与 notify-bus（全站广播）并存：本总线按 userId 定向投递（消息/好友申请/AI 任务/一起听同步）；
 * - `/api/online/stream`（SSE 长连接，cookie 鉴权）把写入器注册到 userId 名下；
 * - 任意 API 路由写库后调 pushToUsers(...) 即时送达在线用户；
 * - 在线状态：连接注册/注销维护内存 Set，兜底 OnlineProfile.lastSeenAt（45s 内视为活跃）；
 * - 状态挂 globalThis（HMR/路由模块热替换后同一实例存活）；写失败的连接惰性剔除。
 */

export interface OnlineSseWriter {
  write: (chunk: string) => boolean;
}

const g = globalThis as unknown as {
  __onlineSseByUser?: Map<string, Set<OnlineSseWriter>>;
};
const byUser: Map<string, Set<OnlineSseWriter>> = (g.__onlineSseByUser ??= new Map());

export function addOnlineClient(userId: string, w: OnlineSseWriter): void {
  let set = byUser.get(userId);
  if (!set) {
    set = new Set();
    byUser.set(userId, set);
  }
  set.add(w);
}

export function removeOnlineClient(userId: string, w: OnlineSseWriter): void {
  const set = byUser.get(userId);
  if (!set) return;
  set.delete(w);
  if (set.size === 0) byUser.delete(userId);
}

/** 内存在线判定（SSE 连接在场） */
export function isUserOnline(userId: string): boolean {
  const set = byUser.get(userId);
  return !!set && set.size > 0;
}

/** 定向推送一条事件；返回成功写入的连接数（失败的连接顺手剔除） */
export function pushToUsers(userIds: Iterable<string>, event: string, data: unknown): number {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  let delivered = 0;
  const seen = new Set<string>();
  for (const uid of userIds) {
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    const set = byUser.get(uid);
    if (!set) continue;
    for (const w of [...set]) {
      if (w.write(payload)) delivered += 1;
      else set.delete(w);
    }
    if (set.size === 0) byUser.delete(uid);
  }
  return delivered;
}

// ---------------- 请求限速（内存滑动窗口，防刷） ----------------

const rateBuckets = globalThis as unknown as { __onlineRate?: Map<string, number[]> };
const buckets: Map<string, number[]> = (rateBuckets.__onlineRate ??= new Map());

// ---------------- v143 通话信令缓冲（轮询兜底） ----------------
// WebRTC offer/answer/ICE 原本只走 SSE 直推——SSE 被代理掐断/重连窗口内信令丢失，
// 双方永远握不了手 → 看门狗 15s 降级对讲（「接通中卡几分钟」「网络不佳·对讲模式」根因）。
// 信令同时写进内存环形缓冲，sync 轮询带回（客户端按 seq 去重，同一条不重放）；
// TTL 30s + 每通话 ≤80 条（ICE trickle 一般 <30 条）防内存膨胀。

export interface BufferedCallSignal {
  seq: number;
  callId: string;
  data: unknown;
  at: number;
}

const sigStore = globalThis as unknown as {
  __onlineCallSignals?: Map<string, BufferedCallSignal[]>;
  __onlineCallSignalSeq?: number;
};
const sigBuf: Map<string, BufferedCallSignal[]> = (sigStore.__onlineCallSignals ??= new Map());

/** 信令入缓冲（call route signal 动作在 SSE 直推后顺手调用） */
export function appendCallSignal(callId: string, data: unknown): void {
  const arr = sigBuf.get(callId) ?? [];
  sigStore.__onlineCallSignalSeq = (sigStore.__onlineCallSignalSeq ?? 0) + 1;
  arr.push({ seq: sigStore.__onlineCallSignalSeq, callId, data, at: Date.now() });
  if (arr.length > 80) arr.splice(0, arr.length - 80);
  sigBuf.set(callId, arr);
  if (sigBuf.size > 200) {
    const now = Date.now();
    for (const [k, v] of [...sigBuf]) {
      if (v.every((s) => now - s.at > 60_000)) sigBuf.delete(k);
    }
  }
}

/** 取我参与的通话在 TTL 窗口内的未过的信令（sync 返回给客户端按 seq 去重消费） */
export function callSignalsFor(callIds: string[]): BufferedCallSignal[] {
  if (callIds.length === 0) return [];
  const now = Date.now();
  const out: BufferedCallSignal[] = [];
  for (const id of callIds) {
    for (const s of sigBuf.get(id) ?? []) {
      if (now - s.at < 30_000) out.push(s);
    }
  }
  return out.sort((a, b) => a.seq - b.seq).slice(-40);
}

/** 滑动窗口限速：windowMs 内最多 maxCount 次；返回 false = 超限 */
export function rateAllow(key: string, maxCount: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= maxCount) {
    buckets.set(key, arr);
    return false;
  }
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 5000) {
    // 防内存膨胀：超量时顺手清扫全表过期桶
    for (const [k, v] of [...buckets]) {
      if (v.every((t) => now - t >= windowMs)) buckets.delete(k);
    }
  }
  return true;
}
