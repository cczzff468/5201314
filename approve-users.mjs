import { PrismaClient } from '@prisma/client';

/** 管理员工具：列出账号注册审核情况，并把全部待审（pending）账号一键通过为 approved。
 *  （AuthUser.status：pending 待审 / approved 已通过 / rejected 已拒绝） */
const db = new PrismaClient();

async function main() {
  const users = await db.authUser.findMany({ select: { id: true, email: true, name: true, status: true }, orderBy: { createdAt: 'desc' } });
  console.log('auth users:', JSON.stringify(users, null, 1));
  const r = await db.authUser.updateMany({ where: { status: { not: 'approved' } }, data: { status: 'approved' } });
  console.log('approved count:', r.count);
}

main()
  .catch((e) => {
    console.error('ERR', e.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
