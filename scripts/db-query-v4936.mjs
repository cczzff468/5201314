import { db } from '../src/lib/db';
for (const uid of ['cmx1tidla0000nmwenv9diyrq', 'cmxhew6530005oi4s6q1kqqbo']) {
  const p = await db.onlineProfile.findUnique({ where: { userId: uid }, select: { userId: true, nickname: true, wxAvatar: true, qqAvatar: true, infoAvatar: true, musicAvatar: true, avatar: true } });
  console.log(uid, JSON.stringify({
    nickname: p?.nickname,
    wx: (p?.wxAvatar || '').length,
    qq: (p?.qqAvatar || '').length,
    info: (p?.infoAvatar || '').length,
    music: (p?.musicAvatar || '').length,
    global: (p?.avatar || '').length,
  }));
}
const reqs = await db.friendRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 5 });
console.log('requests:', JSON.stringify(reqs.map(r => ({ id: r.id.slice(0, 8), from: r.fromUserId.slice(0, 8), to: r.toUserId.slice(0, 8), status: r.status, srcApp: r.srcApp })), null, 1));
process.exit(0);
