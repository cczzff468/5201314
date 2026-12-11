import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';

export const runtime = 'nodejs';

/**
 * 机主偏好记忆 API（P1 机主令「偏好记忆要落地存 DB，点单卡片自动预填」）
 *
 * AI 在聊天里用 savePreference 工具提取的口味/生活习惯（domain=food/drink/life/other）
 * 统一落 Preference 表（SQLite，Prisma）；麦当劳点单卡片（mcp-client sendMcdPayCard）
 * 生成时 GET 本接口取 food/drink 域偏好，自动在卡片备注区预填「【口味备注】热饮要热的、
 * 蛋要现做的」——fetch 失败静默跳过，卡片照发，绝不因偏好接口挂了断点单链路。
 *
 * - GET    → { preferences: [{ id, domain, content, source, originText, createdAt }] }
 *            （全部偏好按插入时间正序；按 domain 分组不必须，直接列表）
 * - POST   → { domain, content, originText?, source? }
 *            content 去重：同 domain+content 已存在 → 200 { ok:true, duplicate:true, id }
 * - DELETE → ?id=xxx 删除（不存在静默 200，幂等）
 *
 * 单机应用，与既有 API 一致不设鉴权。
 */

/** 合法偏好域白名单（与 savePreference 工具的 enum 同口径） */
const DOMAINS = new Set(['food', 'drink', 'life', 'other']);
/** 偏好内容长度上限（自然语言短句） */
const MAX_CONTENT = 120;
/** 机主原话长度上限（追溯用） */
const MAX_ORIGIN = 400;

function cleanStr(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export async function GET() {
  try {
    const preferences = await db.preference.findMany({ orderBy: { createdAt: 'asc' } });
    return NextResponse.json({ preferences });
  } catch {
    return NextResponse.json({ error: 'db-error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'bad-request' }, { status: 400 });
  }
  const content = cleanStr(body.content, MAX_CONTENT);
  if (!content) return NextResponse.json({ error: 'content-required' }, { status: 400 });
  // domain 非白名单值兜底 other（永不拒存——偏好落地优先，模型偶发乱填不丢数据）
  const domainRaw = cleanStr(body.domain, 16).toLowerCase();
  const domain = DOMAINS.has(domainRaw) ? domainRaw : 'other';
  const source = cleanStr(body.source, 16).toLowerCase() === 'manual' ? 'manual' : 'chat';
  const originText = cleanStr(body.originText, MAX_ORIGIN) || undefined;
  try {
    // 去重：同 domain+content 已存在 → 200 返回已存在（AI 重复提取幂等，不打扰机主）
    const existing = await db.preference.findFirst({ where: { domain, content } });
    if (existing) {
      return NextResponse.json({ ok: true, duplicate: true, id: existing.id });
    }
    const row = await db.preference.create({ data: { domain, content, source, originText } });
    return NextResponse.json({ ok: true, duplicate: false, id: row.id });
  } catch {
    return NextResponse.json({ error: 'db-error' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id')?.trim().slice(0, 64) || '';
  if (!id) return NextResponse.json({ error: 'id-required' }, { status: 400 });
  try {
    await db.preference.delete({ where: { id } }).catch(() => null);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'db-error' }, { status: 500 });
  }
}
