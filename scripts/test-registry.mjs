process.env.DATABASE_URL = 'file:../db/custom.db';
import { PrismaClient } from '@prisma/client';
const db = new PrismaClient();
const row = await db.appConfig.findUnique({ where: { key: 'weixin-token-registry' } });
console.log('row:', row ? row.value.slice(0, 120) : 'NULL');
await db.$disconnect();
