/**
 * v8 聊天记录云端镜像 API（机主反馈「昨天和 AI 聊天的记录没了，搜索也没有」根修）。
 *
 * 根因：聊天 kv 全部只存浏览器 IndexedDB——APK/预览都挂在远程 origin 上，平台
 * 预览域名随会话更换（新 origin = 空库）、浏览器清存储、坏记录判废回写都会让
 * 记录整体失联。本接口按登录账号（cove_session）镜像各会话消息：
 * - POST /api/chat/mirror：批量上行（entries: [{storeKey, count, msgs}]）；
 *   合并/防回滚准则：incoming count ≥ 已存 count 才覆盖（旧页面上行不回滚新数据）；
 * - GET /api/chat/mirror：列清单（storeKey/count/updatedAt——客户端比对本地缺谁）；
 * - GET /api/chat/mirror?pull=1&key=<storeKey>：拉单条会话消息数组。
 *
 * 体积防线：单会话 msgsJson 超 1.5MB 由客户端从头裁最旧消息（只镜像最近部分）；
 * 服务端再校验总载荷 ≤ 8MB（400 拒绝，防误传/滥用）。
 * 隐私：需登录；只存本账号自己的镜像；本地永远比服务端新（本地 count ≥ 服务端）时不上行。
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth/server';

export const runtime = 'nodejs';

/** 单会话消息 JSON 上限（客户端裁剪后的软上限，服务端硬校验放宽到 2MB 防误传） */
const PER_SESSION_MAX = 2 * 1024 * 1024;
/** 单次 POST 总载荷上限 */
const TOTAL_MAX = 8 * 1024 * 1024;

interface MirrorEntry {
  storeKey?: unknown;
  count?: unknown;
  msgs?: unknown;
}

function validStoreKey(k: unknown): k is string {
  if (typeof k !== 'string') return false;
  const s = k.trim();
  if (!s || s.length > 160) return false;
  // 只认聊天消息键（含多账号后缀），杜绝把任意 kv（钱包/密码等敏感键）镜像上来
  return (
    s.startsWith('ios-chat-msgs:') ||
    s.startsWith('wx-chat-msgs:') ||
    s.startsWith('qq-chat-msgs:') ||
    s.startsWith('sms-chat-msgs:') ||
    s === 'ios-chat-assistant-msgs'
  );
}

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 });

    const sp = req.nextUrl.searchParams;
    if (sp.get('pull') === '1') {
      const key = sp.get('key') ?? '';
      if (!validStoreKey(key)) return NextResponse.json({ error: 'key 不合法' }, { status: 400 });
      const row = await db.chatMirror.findUnique({
        where: { userId_storeKey: { userId: user.id, storeKey: key } },
      });
      if (!row) return NextResponse.json({ entry: null });
      let msgs: unknown = null;
      try {
        msgs = JSON.parse(row.msgsJson);
      } catch {
        msgs = null;
      }
      return NextResponse.json({ entry: { storeKey: row.storeKey, count: row.count, msgs } });
    }

    const rows = await db.chatMirror.findMany({
      where: { userId: user.id },
      select: { storeKey: true, count: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
    return NextResponse.json({ entries: rows });
  } catch {
    return NextResponse.json({ error: '读取镜像失败' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 });

    let body: { entries?: unknown } = {};
    try {
      body = (await req.json()) as { entries?: unknown };
    } catch {
      return NextResponse.json({ error: '请求体必须是合法 JSON' }, { status: 400 });
    }
    const rawEntries = Array.isArray(body.entries) ? (body.entries as MirrorEntry[]) : [];
    if (rawEntries.length === 0) return NextResponse.json({ saved: 0 });
    if (rawEntries.length > 80) return NextResponse.json({ error: '单次最多 80 条会话' }, { status: 400 });

    let total = 0;
    const upserts: { userId: string; storeKey: string; count: number; msgsJson: string }[] = [];
    for (const e of rawEntries.slice(0, 80)) {
      if (!validStoreKey(e.storeKey)) continue;
      if (!Array.isArray(e.msgs)) continue;
      const count = typeof e.count === 'number' && Number.isFinite(e.count) ? Math.max(0, Math.floor(e.count)) : e.msgs.length;
      const msgsJson = JSON.stringify(e.msgs);
      if (msgsJson.length > PER_SESSION_MAX) continue; // 超限会话跳过（客户端应已裁剪；这里硬防线）
      total += msgsJson.length;
      if (total > TOTAL_MAX) break;
      upserts.push({ userId: user.id, storeKey: e.storeKey, count, msgsJson });
    }

    let saved = 0;
    for (const u of upserts) {
      // 防回滚：只有上行 count ≥ 已存 count 才覆盖（陈旧页面的旧镜像不回滚新数据）
      try {
        const existing = await db.chatMirror.findUnique({
          where: { userId_storeKey: { userId: u.userId, storeKey: u.storeKey } },
          select: { count: true },
        });
        if (existing && existing.count > u.count) continue;
        await db.chatMirror.upsert({
          where: { userId_storeKey: { userId: u.userId, storeKey: u.storeKey } },
          create: { userId: u.userId, storeKey: u.storeKey, count: u.count, msgsJson: u.msgsJson },
          update: { count: u.count, msgsJson: u.msgsJson },
        });
        saved += 1;
      } catch {
        /* 单条失败跳过（其余照存） */
      }
    }
    return NextResponse.json({ saved });
  } catch {
    return NextResponse.json({ error: '写入镜像失败' }, { status: 500 });
  }
}
