import { PrismaClient } from '@prisma/client'
import type { PrismaLibSQL } from '@prisma/adapter-libsql'
import fs from 'node:fs'
import path from 'node:path'

/**
 * 数据库地址可移植解析（审核「操作失败」根治）：
 *
 * 背景：仓库 .env 曾把 DATABASE_URL 写死为原开发沙盒的绝对路径
 * （file:/home/z/my-project/.../custom.db）。任何人把仓库克隆到其他目录、
 * 或部署到 Docker/Koyeb/Render 等平台时，SQLite 找不到该路径 →
 * 「Error code 14: Unable to open the database file」→ 全部 API 500 →
 * 前端所有写操作一律弹「操作失败」。
 *
 * 本函数在 PrismaClient 实例化前解析出「确定可用」的绝对地址，经
 * datasources 覆盖传入（仅影响运行时连接；prisma CLI 仍按 .env +
 * schema 目录语义解析，两条链路互不干扰）：
 *   1. 非 file: 前缀 → 原样透传（将来换 Postgres/MySQL 不受影响）；
 *   2. file: 绝对路径 → 目标文件或其父目录存在才采用（保留沙盒全局变量、
 *      容器注入、数据卷挂载等「显式指定」的语义；写死的失效路径直接忽略）；
 *   3. file: 相对路径 → 依次尝试 [相对 cwd]（dev=仓库根 / Docker standalone
 *      =部署根 / Render=仓库根）与 [相对 prisma 目录]（CLI 同款语义），取先命中；
 *   4. 全部落空 → 兜底 ${cwd}/db/custom.db（仓库自带带表带数据的库文件）。
 */
function resolveDatabaseUrl(): string {
  const env = (process.env.DATABASE_URL || '').trim()
  if (env && !env.startsWith('file:')) return env

  const candidates: string[] = []
  if (env.startsWith('file:')) {
    const p = env.slice('file:'.length)
    if (path.isAbsolute(p)) {
      candidates.push(p)
    } else {
      // 相对路径：先按「运行目录」解析（dev=仓库根、Docker standalone=/app、Render=仓库根）
      candidates.push(path.resolve(process.cwd(), p))
      // 再按「prisma schema 目录」解析（与 prisma CLI 的相对语义一致：file:../db → 仓库/db）
      candidates.push(path.resolve(process.cwd(), 'prisma', p))
    }
  }
  // 兜底：仓库自带的库（dev cwd=仓库根；standalone 部署根同样有 db/ 目录）
  candidates.push(path.join(process.cwd(), 'db', 'custom.db'))

  for (const p of candidates) {
    if (fs.existsSync(p) || fs.existsSync(path.dirname(p))) {
      return `file:${p}`
    }
  }
  return `file:${candidates[candidates.length - 1]}`
}

/**
 * Prisma 日志口径（v4.9.127 机主令「生产环境关掉 Prisma SQL 日志」）：
 * 以前写死 log: ['query']，生产环境每条 SQL 都往 stdout 打一遍——纯开销还刷日志
 * （预览站实例只有 1 GB）。现在：开发环境照打 SQL 方便排查；生产只留 warn / error。
 */
const PRISMA_LOG: Array<'query' | 'warn' | 'error'> =
  process.env.NODE_ENV === 'production' ? ['warn', 'error'] : ['query']

/**
 * Turso 云端库（v4.9.127 机主令「预览站持久化：接 Turso」）：
 * 环境变量 TURSO_DATABASE_URL（libsql://xxx.turso.io，可选 TURSO_AUTH_TOKEN）设了就走
 * Prisma driver adapter 连 Turso；没设一切照旧（本地 SQLite 文件）。Turso 就是托管的
 * SQLite，schema / 查询一行不用改。建表用 scripts/turso-setup.mjs。
 * - driver adapter 要配纯 WASM 的 client 引擎（PRISMA_CLIENT_ENGINE_TYPE=client），这里兜底设上；
 * - @prisma/adapter-libsql 一加载就会去取原生 libsql 绑定，所以只在真正用 Turso、首次 connect 时才动态 import，
 *   本地 / 自建部署完全不碰它，不会因为缺原生绑定起不来；
 * - Turso 模式下不再传 datasources（adapter 模式 Prisma 不允许），库连接只由 adapter 负责。
 */
function tursoAdapter(): PrismaLibSQL | null {
  const url = (process.env.TURSO_DATABASE_URL || '').trim()
  if (!url) return null
  const opts = { url, authToken: (process.env.TURSO_AUTH_TOKEN || '').trim() || undefined }
  process.env.PRISMA_CLIENT_ENGINE_TYPE ||= 'client'
  let real: Promise<PrismaLibSQL> | null = null
  const get = (): Promise<PrismaLibSQL> =>
    (real ??= import('@prisma/adapter-libsql').then((m) => new m.PrismaLibSQL(opts)))
  // Prisma 只认 adapter 的 provider / adapterName 和 connect()：首次连接时才真正加载模块、建实例
  return {
    provider: 'sqlite',
    adapterName: '@prisma/adapter-libsql',
    connect: async () => (await get()).connect(),
    connectToShadowDb: async () => (await get()).connectToShadowDb(),
  } as unknown as PrismaLibSQL
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

const TURSO = tursoAdapter()
export const db =
  globalForPrisma.prisma ??
  (TURSO
    ? // Turso：adapter 自己连库（adapter 模式不允许再传 datasources）
      new PrismaClient({ log: PRISMA_LOG, adapter: TURSO })
    : // 本地 SQLite：datasources 覆盖地址（adapter 必须显式传 null 才算关闭）
      new PrismaClient({ log: PRISMA_LOG, adapter: null, datasources: { db: { url: resolveDatabaseUrl() } } }))

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
