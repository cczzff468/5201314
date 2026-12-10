import { PrismaClient } from '@prisma/client'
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

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ['query'],
    datasources: { db: { url: resolveDatabaseUrl() } },
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
