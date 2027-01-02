#!/usr/bin/env node
/**
 * Turso 建表 + 演示账号（v4.9.127 机主令「预览站持久化：接 Turso」）。
 *
 * 用法（在仓库根目录）：
 *   TURSO_DATABASE_URL=libsql://<库名>-<org>.turso.io TURSO_AUTH_TOKEN=<token> node scripts/turso-setup.mjs
 *   可选：SEED_EMAIL / SEED_PASSWORD（默认 preview@5201314.app / Preview5201314，status=approved）、
 *        SEED_NAME（默认 预览机主）
 *
 * 做什么：
 *   1. 用 prisma migrate diff 生成全量 DDL，在一个批处理里逐条建表建索引（空库才建；已有表就跳过，绝不删数据）；
 *   2. upsert 演示账号（密码按 src/lib/auth/server.ts 的 scrypt salt:hash 格式）。
 *
 * 之后应用只要设了 TURSO_DATABASE_URL / TURSO_AUTH_TOKEN（src/lib/db.ts）就会走 Prisma driver adapter 连 Turso，
 * 不用改 schema。schema 以后有变更时，用 prisma migrate diff --from-... 生成增量 SQL 再执行。
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import path from 'node:path';
import { createClient } from '@libsql/client';

const url = (process.env.TURSO_DATABASE_URL || '').trim();
const authToken = (process.env.TURSO_AUTH_TOKEN || '').trim();
if (!url) {
  console.error('缺 TURSO_DATABASE_URL（libsql://…）');
  process.exit(1);
}
const SEED_EMAIL = process.env.SEED_EMAIL || 'preview@5201314.app';
const SEED_PASSWORD = process.env.SEED_PASSWORD || 'Preview5201314';
const SEED_NAME = process.env.SEED_NAME || '预览机主';

// 1) 全量 DDL（注释行去掉，按语句切开）
const ddl = execFileSync(
  path.resolve('node_modules/.bin/prisma'),
  ['migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'prisma/schema.prisma', '--script'],
  { encoding: 'utf8' },
);
const statements = ddl
  .split('\n')
  .filter((l) => !l.trim().startsWith('--'))
  .join('\n')
  .split(/;\s*\n/)
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
console.log(`DDL：${statements.length} 条语句（前 3 条：${statements.slice(0, 3).map((s) => s.split(/\s+/).slice(0, 3).join(' ')).join(' | ')}）`);

const client = createClient({ url, authToken: authToken || undefined });

// 2) 空库才建表
// execute() 返回 ResultSet（columns + rows），不是数组
const { rows } = await client.execute("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'");
const n = Number(rows[0]?.n ?? 0);
if (n > 0) {
  console.log(`库里已有 ${n} 张表 → 跳过建表（本脚本只负责从空库初始化）`);
} else {
  await client.batch(
    statements.map((statement) => ({ sql: statement, args: [] })),
    'write',
  );
  console.log('建表完成');
}

// 3) 演示账号（cuid 风格 id：c + 24 位 base36）
const id = 'c' + Array.from(randomBytes(24), (b) => (b % 36).toString(36)).join('');
const salt = randomBytes(8).toString('hex');
const password = `${salt}:${scryptSync(SEED_PASSWORD, salt, 64).toString('hex')}`;
const now = new Date().toISOString();
await client.execute({
  sql: `INSERT INTO "AuthUser" (id, email, password, name, role, status, "createdAt", "updatedAt")
    VALUES (?, ?, ?, ?, 'user', 'approved', ?, ?)
    ON CONFLICT(email) DO UPDATE SET password = excluded.password, status = 'approved'`,
  args: [id, SEED_EMAIL, password, SEED_NAME, now, now],
});
const total = (await client.execute('SELECT count(*) AS total FROM "AuthUser"')).rows[0].total;
console.log(`演示账号就绪：${SEED_EMAIL}（库内共 ${total} 个用户）`);
client.close();
