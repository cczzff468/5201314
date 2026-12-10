/**
 * 联机统一钱包（v142「联机零钱」退役，与微信零钱/AI 联系人钱包合并为同一账户）：
 * GET  /api/online/wallet → 余额 + 可用亲属卡 + 收到的礼物（v135）+ 账单（最近 50 条）
 * POST /api/online/wallet {action:'adjust', delta, kind, peer?}
 *     → 微信零钱变动同步（delta>0 入账 / delta<0 扣款）：机主在微信里给 AI 联系人发红包、
 *       充值、美团/淘宝消费等本地零钱操作经 wxPatchBalance 桥接到这里记账，
 *       联机红包/转账/亲属卡与微信零钱从此同一笔钱（跨设备同步）。
 *     （原 action:'claim' 每日领取已下线——资金来源改为微信钱包「充值」。）
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { ensureWallet, fail, ok, rateAllow, safeParse, walletGain, walletSpend } from '@/lib/server/online-core';

export async function GET(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  const wallet = await ensureWallet(user.id);
  const bills = await db.onlineBill.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  // 我收到的可用亲属卡
  const familyCards = await db.onlineCard.findMany({
    where: { type: 'familycard', toUserId: user.id, status: 'active' },
    orderBy: { createdAt: 'desc' },
  });
  // v135 我收下的礼物（实物心意：美团/淘宝）
  const giftRows = await db.onlineCard.findMany({
    where: { type: 'gift', toUserId: user.id, status: 'received' },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  const senderIds = [...new Set(giftRows.map((c) => c.fromUserId))];
  const senders = senderIds.length > 0
    ? await db.onlineProfile.findMany({ where: { userId: { in: senderIds } } })
    : [];
  const senderMap = new Map(senders.map((p) => [p.userId, p]));
  const receivedGifts = giftRows.map((c) => {
    const extra = safeParse<{ source: string; title: string; image: string; countLabel: string }>(c.extra, {
      source: '', title: '', image: '', countLabel: '',
    });
    const sp = senderMap.get(c.fromUserId);
    return {
      id: c.id,
      cardId: c.id,
      fromUserId: c.fromUserId,
      fromNickname: sp?.nickname ?? '好友',
      source: extra.source,
      title: extra.title,
      image: extra.image,
      countLabel: extra.countLabel,
      value: c.amount,
      note: c.note,
      createdAt: c.createdAt.toISOString(),
    };
  });
  const month = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const cards = familyCards.map((c) => {
    const extra = safeParse<{ monthlyLimit: number; usedThisMonth: number; month: string; relation: string }>(c.extra, {
      monthlyLimit: c.amount, usedThisMonth: 0, month, relation: '',
    });
    const used = extra.month === month ? extra.usedThisMonth : 0;
    return { id: c.id, fromUserId: c.fromUserId, monthlyLimit: extra.monthlyLimit, used, relation: extra.relation, cardId: c.id };
  });
  // v148 我送出的亲属卡（微信钱包「亲属卡-我赠送的」合并展示 + 停止赠送入口）
  const sentRows = await db.onlineCard.findMany({
    where: { type: 'familycard', fromUserId: user.id },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  const sentIds = [...new Set(sentRows.map((c) => c.toUserId).filter((x): x is string => Boolean(x)))];
  const sentProfiles = sentIds.length > 0 ? await db.onlineProfile.findMany({ where: { userId: { in: sentIds } } }) : [];
  const sentMap = new Map(sentProfiles.map((p) => [p.userId, p]));
  const sentFamilyCards = sentRows.map((c) => {
    const extra = safeParse<{ monthlyLimit: number; usedThisMonth: number; month: string; relation: string }>(c.extra, {
      monthlyLimit: c.amount, usedThisMonth: 0, month, relation: '',
    });
    const used = extra.month === month ? extra.usedThisMonth : 0;
    const tp = c.toUserId ? sentMap.get(c.toUserId) : undefined;
    return {
      id: c.id,
      cardId: c.id,
      toUserId: c.toUserId ?? '',
      toNickname: tp?.wxNickname || tp?.qqNickname || tp?.nickname || '好友',
      toAvatar: tp?.wxAvatar || tp?.qqAvatar || tp?.avatar || null,
      monthlyLimit: extra.monthlyLimit,
      used,
      relation: extra.relation || '亲属',
      status: c.status,
      createdAt: c.createdAt.toISOString(),
    };
  });
  return ok({
    balance: wallet.balance,
    lastClaimAt: wallet.lastClaimAt?.toISOString() ?? null,
    familyCards: cards,
    sentFamilyCards,
    receivedGifts,
    bills: bills.map((b) => ({ id: b.id, kind: b.kind, amount: b.amount, peerName: b.peerName, createdAt: b.createdAt.toISOString() })),
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  if (!rateAllow(`wallet:${user.id}`, 40, 60_000)) return fail('操作太频繁，稍后再试', 429);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');

  // v142 微信零钱变动同步（wxPatchBalance 桥接；本地已拦截余额不足，这里服务端兜底）
  if (action === 'adjust') {
    const delta = Math.round(Number(body.delta ?? 0) * 100) / 100;
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 100000) return fail('金额无效');
    const kind = String(body.kind ?? '零钱变动').slice(0, 20);
    const peer = String(body.peer ?? '').slice(0, 40);
    if (delta > 0) {
      await walletGain(user.id, delta, kind, peer);
      return ok({ balance: (await ensureWallet(user.id)).balance });
    }
    const spent = await walletSpend(user.id, -delta, kind, peer);
    if (!spent) return fail('零钱余额不足');
    return ok({ balance: (await ensureWallet(user.id)).balance });
  }

  return fail('未知操作');
}
