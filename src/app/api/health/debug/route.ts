/**
 * 部署健康探针（v4.9.116 起）：云端部署后 curl 验证 DB/crypto/token 链路是否就绪。
 * GET /api/health/debug → { steps: [{ name, ok }] }（不泄露内部路径细节）
 */
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const steps: Array<{ name: string; ok: boolean; ms?: number }> = [];
  const run = async (name: string, fn: () => Promise<unknown>): Promise<void> => {
    const t0 = Date.now();
    try { await fn(); steps.push({ name, ok: true, ms: Date.now() - t0 }); }
    catch { steps.push({ name, ok: false }); }
  };
  await run('db.raw', async () => {
    const { db } = await import('@/lib/db');
    void await db.$queryRaw`SELECT 1`;
  });
  await run('auth.ensure', async () => {
    const m = await import('@/lib/auth/server');
    await m.ensureSuperAdmin();
  });
  return NextResponse.json({ steps });
}
