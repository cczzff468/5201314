/**
 * 联机 SSE 定向长连接：GET /api/online/stream
 * - cookie 鉴权（cove_session），未登录 401；
 * - 注册进 online-bus 的 userId 名下，此后消息/申请/AI 任务/一起听事件即时推送；
 * - 每 10s 心跳注释行保活（v142：25s→10s——中间代理空闲超时普遍 15~60s，长心跳被掐导致
 *   SSE 频繁掉线重连 → 黄条误报 + 消息延迟），顺带刷新 OnlineProfile.lastSeenAt（在线状态兜底）；
 * - 断开自动注销（EventSource 客户端自动重连）。
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { addOnlineClient, removeOnlineClient } from '@/lib/server/online-bus';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

const HEARTBEAT_MS = 10_000;

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') {
    return new Response('unauthorized', { status: 401 });
  }
  const enc = new TextEncoder();
  let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const writer = {
    write: (chunk: string): boolean => {
      if (!ctrl) return false;
      try {
        ctrl.enqueue(enc.encode(chunk));
        return true;
      } catch {
        return false;
      }
    },
  };
  const cleanup = (): void => {
    removeOnlineClient(user.id, writer);
    if (heartbeat !== null) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      ctrl = c;
      addOnlineClient(user.id, writer);
      writer.write(': connect\n\n');
      void db.onlineProfile
        .update({ where: { userId: user.id }, data: { lastSeenAt: new Date() } })
        .catch(() => undefined);
      heartbeat = setInterval(() => {
        if (!writer.write(': ping\n\n')) {
          cleanup();
          return;
        }
        void db.onlineProfile
          .update({ where: { userId: user.id }, data: { lastSeenAt: new Date() } })
          .catch(() => undefined);
      }, HEARTBEAT_MS);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
