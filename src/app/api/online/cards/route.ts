/**
 * 联机资金卡（服务端钱包记账）：
 * POST /api/online/cards {action}
 *   - send {type:'redpacket'|'transfer', convType, peerId?/groupId?, amount, note?, payFrom?}
 *       · 扣发起人钱包（或亲属卡额度）→ 建卡 pending（24h 过期退回）→ 落卡片消息 → 双方 SSE
 *       · 群红包：先到先得；群转账：指定群内成员（targetMemberRowId）
 *       · 群红包可选拼手气：mode:'lucky' + count 份数（随机拆分，每人限领一份，剩余 24h 退回）
 *   - send {type:'familycard', peerId, monthlyLimit, relation, message?} → 送亲属卡（direct）
 *   - send {type:'gift', peerId, gift:{source:'meituan'|'taobao', title, image?, detail, countLabel?, value?, note?}}
 *       → 送实物礼物（好友单聊；不扣钱——东西在发送方自己的美团/淘宝里已买过，收方点「收下」闭环）
 *   - open    {cardId}          → 领红包（普通先到先得；拼手气按份领取，每人限一份）
 *   - accept  {cardId}          → 收转账 / 收下亲属卡 / 收下礼物（gift 别名，v135）
 *   - claim   {cardId}          → 收下礼物（v135；与 accept 同义，语义化入口）
 *   - reject  {cardId}          → 拒收（原路退回；礼物无金额不退款）
 *   - return  {cardId}          → 亲属卡停止赠送
 *   - detail  {cardId}          → 卡片详情（亲属卡额度用量/礼物内容/红包进度；发收双方可查）
 */
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { db } from '@/lib/db';
import { pushToUsers } from '@/lib/server/online-bus';
import {
  areFriends, CARD_EXPIRE_MS, directConvKey, ensureProfile, fail, groupConvKey, groupUserIds,
  insertSystemMsg, isGroupUserMember, msgToJson, ok, ONLINE_AVATAR_MAX, rateAllow, safeParse,
  splitLuckyParts, type LuckyExtra, walletGain, walletSpend, displayAvatarFor,
} from '@/lib/server/online-core';

interface FamilyExtra {
  monthlyLimit: number;
  usedThisMonth: number;
  month: string;
  relation: string;
  message: string;
  /** v144 接收方「收下」标记（幂等；status 保持 active 供付款扣额度） */
  claimedName?: string;
  claimedAt?: number;
}

/** v135 礼物卡附加信息（实物心意：来源/标题/图/明细/份数标签/留言） */
interface GiftExtra {
  source: string;
  title: string;
  image: string;
  detail: string;
  countLabel: string;
  claimedName?: string;
}

function monthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function notifyCardUpdate(cardId: string): Promise<void> {
  const card = await db.onlineCard.findUnique({ where: { id: cardId } });
  if (!card) return;
  const notify = new Set<string>([card.fromUserId]);
  if (card.toUserId) notify.add(card.toUserId);
  if (card.groupId) for (const u of await groupUserIds(card.groupId)) notify.add(u);
  const payload = card.messageId
    ? safeParse<Record<string, unknown>>((await db.onlineMessage.findUnique({ where: { id: card.messageId } }))?.payload ?? '{}', {})
    : {};
  payload.status = card.status;
  if (card.type === 'redpacket') {
    const extra = safeParse<Partial<LuckyExtra> & Record<string, unknown>>(card.extra, {});
    if (extra.mode === 'lucky') {
      // 拼手气：同步份数进度 + 领取明细（含手气最佳标记）
      payload.mode = 'lucky';
      payload.count = extra.parts?.length ?? 0;
      payload.taken = extra.taken ?? [];
      const amounts = (extra.taken ?? []).map((x) => x.amount);
      const best = amounts.length > 0 ? Math.max(...amounts) : 0;
      payload.takenDetail = (extra.taken ?? []).map((x) => ({ name: x.name, amount: x.amount, best: x.amount === best && best > 0 }));
    } else if (card.status === 'opened') {
      payload.openedBy = extra.openedName ?? '';
    }
  }
  // v144 亲属卡：接收方「收下」后同步 claimedBy（双方气泡同步已领取态；status 保持 active 供支付用）
  if (card.type === 'familycard') {
    const fam = safeParse<Partial<FamilyExtra>>(card.extra, {});
    if (fam.claimedName) payload.claimedBy = fam.claimedName;
  }
  if (card.messageId) {
    await db.onlineMessage.update({ where: { id: card.messageId }, data: { payload: JSON.stringify(payload) } });
  }
  // v135 礼物卡：收下后同步收下人昵称（气泡「已收下 · X」用）
  if (card.type === 'gift') {
    const extra = safeParse<Partial<GiftExtra>>(card.extra, {});
    if (extra.claimedName) payload.claimedBy = extra.claimedName;
    if (card.messageId) {
      await db.onlineMessage.update({ where: { id: card.messageId }, data: { payload: JSON.stringify(payload) } });
    }
  }
  pushToUsers([...notify], 'card', { messageId: card.messageId, cardId: card.id, status: card.status, payload });
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await getSessionUser(req);
  if (!user || user.status !== 'approved') return fail('未登录', 401);
  if (!rateAllow(`cards:${user.id}`, 20, 60_000)) return fail('操作太频繁，稍后再试', 429);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');
  const myProfile = await ensureProfile(user.id, user.name);

  if (action === 'send') {
    const type = String(body.type ?? '');
    const convType = String(body.convType ?? 'direct');
    // 金额校验：红包/转账用 amount；亲属卡用 monthlyLimit；礼物在 gift 分支内校验（下面分支内校验）
    if (type === 'redpacket' || type === 'transfer') {
      const amount = Math.round(Number(body.amount ?? 0) * 100) / 100;
      if (!Number.isFinite(amount) || amount <= 0) return fail('金额无效');
      if (amount > 100000) return fail('金额太大');
    } else if (type !== 'familycard' && type !== 'gift') {
      return fail('卡片类型无效');
    }

    let convKey = '';
    let notify: string[] = [];
    let toUserId: string | null = null;
    let groupId: string | null = null;

    if (convType === 'direct') {
      const peerId = String(body.peerId ?? '');
      if (!peerId || peerId === user.id) return fail('参数无效');
      if (!(await areFriends(user.id, peerId))) return fail('你们不是好友');
      convKey = directConvKey(user.id, peerId);
      toUserId = peerId;
      notify = [user.id, peerId];
    } else if (convType === 'group') {
      groupId = String(body.groupId ?? '');
      if (!(await isGroupUserMember(groupId, user.id))) return fail('你不是群成员', 403);
      convKey = groupConvKey(groupId);
      notify = await groupUserIds(groupId);
    } else {
      return fail('会话类型无效');
    }

    if (type === 'familycard') {
      if (convType !== 'direct' || !toUserId) return fail('亲属卡只能送给好友');
      const monthlyLimit = Math.round(Number(body.monthlyLimit ?? 0) * 100) / 100;
      if (!Number.isFinite(monthlyLimit) || monthlyLimit < 10 || monthlyLimit > 5000) return fail('每月额度需在 10~5000 之间');
      const relation = String(body.relation ?? '亲人').slice(0, 10);
      const message = String(body.message ?? '').slice(0, 60);
      const card = await db.onlineCard.create({
        data: {
          type: 'familycard', fromUserId: user.id, toUserId, amount: monthlyLimit,
          note: message, status: 'active',
          extra: JSON.stringify({ monthlyLimit, usedThisMonth: 0, month: monthKey(), relation, message } satisfies FamilyExtra),
        },
      });
      const row = await db.onlineMessage.create({
        data: {
          convType: 'direct', convKey, senderId: user.id, senderKind: 'user',
          senderName: myProfile.nickname, senderAvatar: myProfile.avatar, kind: 'familycard',
          content: message, payload: JSON.stringify({ cardId: card.id, monthlyLimit, relation, message, status: 'active' }),
        },
      });
      pushToUsers(notify, 'msg', msgToJson(row));
      return ok({ message: msgToJson(row) });
    }

    // ---- v135 实物礼物（好友单聊）：把发送方自己美团/淘宝已买的东西送给对方，收方点「收下」闭环 ----
    if (type === 'gift') {
      if (convType !== 'direct' || !toUserId) return fail('礼物只能送给好友（单聊）');
      const g = (body.gift && typeof body.gift === 'object' ? body.gift : {}) as Record<string, unknown>;
      const source = String(g.source ?? 'meituan') === 'taobao' ? 'taobao' : 'meituan';
      const title = String(g.title ?? '').trim().slice(0, 60) || '一份心意';
      const image = String(g.image ?? '').slice(0, ONLINE_AVATAR_MAX);
      const detail = String(g.detail ?? '').slice(0, 300);
      const countLabel = String(g.countLabel ?? '').slice(0, 40);
      const note = String(g.note ?? '').slice(0, 60);
      const value = Math.round(Number(g.value ?? 0) * 100) / 100;
      if (!Number.isFinite(value) || value < 0 || value > 100000) return fail('礼物价值无效');
      const extra: GiftExtra = { source, title, image, detail, countLabel };
      const card = await db.onlineCard.create({
        data: { type: 'gift', fromUserId: user.id, toUserId, amount: value, note, status: 'pending', extra: JSON.stringify(extra) },
      });
      const payload: Record<string, unknown> = {
        cardId: card.id, source, title, image, detail, countLabel, note, value,
        status: 'pending', fromName: myProfile.nickname,
      };
      const row = await db.onlineMessage.create({
        data: {
          convType: 'direct', convKey, senderId: user.id, senderKind: 'user',
          senderName: myProfile.nickname, senderAvatar: myProfile.avatar, kind: 'giftcard',
          content: note, payload: JSON.stringify(payload),
        },
      });
      await db.onlineCard.update({ where: { id: card.id }, data: { messageId: row.id } });
      pushToUsers(notify, 'msg', msgToJson(row));
      return ok({ message: msgToJson(row) });
    }

    if (type !== 'redpacket' && type !== 'transfer') return fail('卡片类型无效');
    const amount = Math.round(Number(body.amount ?? 0) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) return fail('金额无效');
    if (amount > 100000) return fail('金额太大');
    // 群转账指定成员
    let targetLabel = '';
    if (type === 'transfer' && convType === 'group') {
      const memberRowId = String(body.targetMemberRowId ?? '');
      const member = await db.onlineGroupMember.findUnique({ where: { id: memberRowId } });
      if (!member || member.groupId !== groupId) return fail('转账目标不在群里');
      if (member.kind === 'ai') return fail('不能给 AI 转账');
      toUserId = member.userId ?? null;
      if (!toUserId) return fail('转账目标无效');
      targetLabel = member.name;
    }
    // 拼手气红包（仅群聊）：金额随机拆 count 份，每人限领一份
    let luckyExtra: LuckyExtra | null = null;
    if (type === 'redpacket' && body.mode === 'lucky') {
      if (convType !== 'group' || !groupId) return fail('拼手气红包只能发到群里');
      const count = Math.min(Math.max(1, Math.round(Number(body.count ?? 1))), 50);
      if (!Number.isFinite(count) || count < 1) return fail('份数无效');
      if (amount < count * 0.01) return fail('金额至少够每份 0.01 元');
      const members = await db.onlineGroupMember.count({ where: { groupId, kind: 'user' } });
      if (count > members) return fail(`群里只有 ${members} 位真人成员，最多分 ${members} 份`);
      luckyExtra = { mode: 'lucky', parts: splitLuckyParts(amount, count), taken: [] };
    }

    // 扣款：钱包 或 亲属卡额度（payFrom = 'family:{cardId}'）
    // v148 账单补齐：流水记上对方名（发给联机好友的钱在账单里能看到是给谁的）
    let spendPeer = targetLabel || '';
    if (!spendPeer && convType === 'direct' && toUserId) {
      const toProfile = await db.onlineProfile.findUnique({ where: { userId: toUserId } });
      /* v148 账单显示名与全站同口径：平台昵称（微信名/QQ名）优先，回退账号昵称 */
      spendPeer = toProfile?.wxNickname || toProfile?.qqNickname || toProfile?.nickname || '';
    }
    if (!spendPeer && convType === 'group') spendPeer = '群聊';
    const payFrom = String(body.payFrom ?? 'wallet');
    if (payFrom.startsWith('family:')) {
      const famId = payFrom.slice(7);
      const fam = await db.onlineCard.findUnique({ where: { id: famId } });
      if (!fam || fam.type !== 'familycard' || fam.toUserId !== user.id || fam.status !== 'active') return fail('亲属卡不可用');
      const extra = safeParse<FamilyExtra>(fam.extra, { monthlyLimit: 0, usedThisMonth: 0, month: '', relation: '', message: '' });
      const month = monthKey();
      const used = extra.month === month ? extra.usedThisMonth : 0;
      if (used + amount > extra.monthlyLimit) return fail('超出亲属卡本月额度');
      await db.onlineCard.update({
        where: { id: famId },
        data: { extra: JSON.stringify({ ...extra, month, usedThisMonth: used + amount }) },
      });
      // v148：亲属卡消费扣的是赠卡人的钱——推送 wallet 事件让赠卡人余额/账单即时刷新
      await walletSpend(fam.fromUserId, amount, 'familycard', myProfile.wxNickname || myProfile.qqNickname || myProfile.nickname);
      pushToUsers([fam.fromUserId], 'wallet', { kind: 'balance' });
    } else {
      const spent = await walletSpend(user.id, amount, type, spendPeer);
      if (!spent) return fail('零钱余额不足（可在「我的-钱包」每日领取）');
      // v148：发送后推送 wallet 事件，付款方余额/账单即时刷新（不用等 12s 轮询）
      pushToUsers([user.id], 'wallet', { kind: 'balance' });
    }

    const card = await db.onlineCard.create({
      data: {
        type, fromUserId: user.id, toUserId, groupId, amount,
        note: String(body.note ?? '').slice(0, 60),
        status: 'pending', expiresAt: new Date(Date.now() + CARD_EXPIRE_MS),
        ...(luckyExtra ? { extra: JSON.stringify(luckyExtra) } : {}),
      },
    });
    const payload: Record<string, unknown> = {
      cardId: card.id, amount, status: 'pending',
      note: card.note, fromName: myProfile.nickname, targetLabel,
      // v147 群转账目标 userId（客户端判定「待我收款」用；与 targetLabel 同为群内公开信息）
      ...(toUserId && convType === 'group' ? { toUserId } : {}),
      ...(luckyExtra ? { mode: 'lucky', count: luckyExtra.parts.length, taken: [], takenDetail: [] } : {}),
    };
    const row = await db.onlineMessage.create({
      data: {
        convType, convKey, senderId: user.id, senderKind: 'user',
        senderName: myProfile.nickname, senderAvatar: myProfile.avatar,
        kind: type, content: card.note, payload: JSON.stringify(payload),
      },
    });
    await db.onlineCard.update({ where: { id: card.id }, data: { messageId: row.id } });
    pushToUsers(notify, 'msg', msgToJson(row));
    return ok({ message: msgToJson(row) });
  }

  // ---- v135 收下礼物（gift：pending → received；系统消息报喜 + 双方卡片状态同步）----
  if (action === 'claim') {
    const cardId = String(body.cardId ?? '');
    const card = await db.onlineCard.findUnique({ where: { id: cardId } });
    if (!card || card.type !== 'gift') return fail('礼物卡不存在');
    if (card.toUserId !== user.id) return fail('这份礼物不是送给你的', 403);
    if (card.status === 'received') return fail('你已经收下这份礼物了');
    if (card.status !== 'pending') return fail('该礼物已处理过');
    const extra = safeParse<Partial<GiftExtra>>(card.extra, {});
    await db.onlineCard.update({
      where: { id: cardId },
      data: {
        status: 'received', openedAt: new Date(),
        extra: JSON.stringify({ ...extra, claimedName: myProfile.nickname }),
      },
    });
    const fromProfile = await db.onlineProfile.findUnique({ where: { userId: card.fromUserId } });
    const giftName = extra.title || '礼物';
    await insertSystemMsg(
      'direct', directConvKey(card.fromUserId, user.id),
      `${myProfile.nickname} 收下了${fromProfile?.nickname ?? '对方'}送的${extra.source === 'taobao' ? '淘宝' : '美团'}礼物「${giftName}」`,
      [card.fromUserId, user.id],
    );
    await notifyCardUpdate(cardId);
    return ok({ title: giftName, source: extra.source ?? '' });
  }

  if (action === 'open' || action === 'accept') {
    const cardId = String(body.cardId ?? '');
    const card = await db.onlineCard.findUnique({ where: { id: cardId } });
    if (!card) return fail('卡片不存在');
    if (card.type === 'gift') return fail('礼物卡请用 claim 收下');
    if (card.fromUserId !== user.id) {
      const inGroup = card.groupId ? await isGroupUserMember(card.groupId, user.id) : false;
      const isTarget = card.toUserId === user.id;
      if (!isTarget && !inGroup) return fail('无权操作该卡片', 403);
    }
    // ---- v144 亲属卡：状态机是 active（赠送即生效，供付款扣额度），不走 pending 检查 ----
    // accept = 接收方确认收下（幂等：首次记 claimedName + 凭据卡；再点直接 ok）
    if (card.type === 'familycard') {
      if (card.toUserId !== user.id) return fail('这张亲属卡不是送给你的', 403);
      if (card.status !== 'active') return fail('该亲属卡已停止');
      const extra = safeParse<Partial<FamilyExtra>>(card.extra, {});
      if (!extra.claimedName) {
        await db.onlineCard.update({
          where: { id: cardId },
          data: { extra: JSON.stringify({ ...extra, claimedName: myProfile.nickname, claimedAt: Date.now() } satisfies Partial<FamilyExtra> & { claimedName: string; claimedAt: number }) },
        });
        // v146 机主令：删「XX 收下了XX送的亲属卡」系统提示 → 收卡方自动回一张「已收下」凭据卡
        await notifyCardUpdate(cardId);
        const receiptRow = await db.onlineMessage.create({
          data: {
            convType: 'direct', convKey: directConvKey(card.fromUserId, user.id),
            senderId: user.id, senderKind: 'user',
            senderName: myProfile.nickname, senderAvatar: displayAvatarFor(myProfile, 'wx'),
            kind: 'familycard', content: card.note,
            payload: JSON.stringify({
              cardId: card.id, monthlyLimit: card.amount, relation: extra.relation ?? '亲属',
              message: card.note, status: 'active', claimedBy: myProfile.nickname, receiptOf: 'peer',
            }),
          },
        });
        pushToUsers([card.fromUserId, user.id], 'msg', msgToJson(receiptRow));
        return ok({ receipt: msgToJson(receiptRow) });
      }
      return ok();
    }
    if (card.status !== 'pending') {
      const extra = safeParse<Partial<LuckyExtra>>(card.extra, {});
      if (extra.mode === 'lucky' && card.status === 'opened' && extra.taken?.some((x) => x.userId === user.id)) {
        return fail('你已经领过了');
      }
      return fail('该卡片已处理过');
    }
    if (card.expiresAt && card.expiresAt.getTime() < Date.now()) {
      const updated = await db.onlineCard.updateMany({ where: { id: cardId, status: 'pending' }, data: { status: 'returned' } });
      if (updated.count > 0) {
        // 拼手气红包只退无人领取的份额
        const extra = safeParse<Partial<LuckyExtra>>(card.extra, {});
        let refund = card.amount;
        if (extra.mode === 'lucky' && Array.isArray(extra.taken)) {
          refund = Math.round((card.amount - extra.taken.reduce((a, b) => a + b.amount, 0)) * 100) / 100;
        }
        if (refund > 0) await walletGain(card.fromUserId, refund, 'refund', '过期退回');
      }
      await notifyCardUpdate(cardId);
      return fail('已过期，剩余金额已退回对方零钱');
    }
    if (card.fromUserId === user.id) return fail('不能领取自己发出的' + (card.type === 'redpacket' ? '红包' : '转账'));

    // ---- 拼手气红包：按份领取（takenCount 乐观锁 + 冲突重试，两人同时抢不同份额都能成功） ----
    const luckyExtra0 = safeParse<Partial<LuckyExtra>>(card.extra, {});
    if (card.type === 'redpacket' && luckyExtra0.mode === 'lucky') {
      for (let attempt = 0; attempt < 6; attempt++) {
        const cur = attempt === 0 ? card : await db.onlineCard.findUnique({ where: { id: cardId } });
        if (!cur) return fail('卡片不存在');
        if (cur.status !== 'pending') {
          const doneExtra = safeParse<Partial<LuckyExtra>>(cur.extra, {});
          if (doneExtra.taken?.some((x) => x.userId === user.id)) return fail('你已经领过了');
          return fail(cur.status === 'returned' ? '红包已过期，剩余金额已退回' : '红包已被抢完');
        }
        const extra = safeParse<Partial<LuckyExtra>>(cur.extra, {});
        const taken = extra.taken ?? [];
        const parts = extra.parts ?? [];
        if (taken.some((x) => x.userId === user.id)) return fail('你已经领过这个红包了');
        if (taken.length >= parts.length) return fail('红包已被抢完');
        const part = parts[taken.length];
        const newTaken = [...taken, { userId: user.id, name: myProfile.nickname, amount: part, at: Date.now() }];
        const done = newTaken.length >= parts.length;
        const updated = await db.onlineCard.updateMany({
          where: { id: cardId, status: 'pending', takenCount: taken.length },
          data: {
            takenCount: taken.length + 1,
            ...(done ? { status: 'opened', openedAt: new Date() } : {}),
            extra: JSON.stringify({ mode: 'lucky', parts, taken: newTaken } satisfies LuckyExtra),
          },
        });
        if (updated.count === 0) continue; // 与并发抢的人撞了：重读重试
        const luckyFromProfile = await db.onlineProfile.findUnique({ where: { userId: cur.fromUserId } });
        await walletGain(user.id, part, 'redpacket', luckyFromProfile?.wxNickname || luckyFromProfile?.qqNickname || luckyFromProfile?.nickname || '');
        // v146 机主令：删「XX 抢到了XX的拼手气红包」系统提示（只保留卡片状态同步）
        await notifyCardUpdate(cardId);
        pushToUsers([user.id, cur.fromUserId], 'wallet', { kind: 'balance' });
        const luckyMsg = card.messageId ? await db.onlineMessage.findUnique({ where: { id: card.messageId } }) : null;
        return ok({ amount: part, message: luckyMsg ? msgToJson(luckyMsg) : null });
      }
      return fail('抢的人太多，再点一次试试');
    }

    if (card.type === 'redpacket' && card.toUserId && card.toUserId !== user.id) return fail('这个红包不是发给你的');
    if (card.type === 'transfer' && card.toUserId !== user.id) return fail('这个转账不是发给你的');
    await db.onlineCard.update({
      where: { id: cardId, status: 'pending' },
      data: {
        status: card.type === 'redpacket' ? 'opened' : 'received',
        openedAt: new Date(),
        toUserId: user.id,
        extra: JSON.stringify({ ...safeParse<Record<string, unknown>>(card.extra, {}), openedBy: user.id, openedName: myProfile.nickname }),
      },
    });
    const fromProfileForGain = await db.onlineProfile.findUnique({ where: { userId: card.fromUserId } });
    await walletGain(user.id, card.amount, card.type === 'redpacket' ? 'redpacket' : 'transfer', fromProfileForGain?.wxNickname || fromProfileForGain?.qqNickname || fromProfileForGain?.nickname || '');
    // v146 机主令：删「XX 领取了XX的红包 / XX 接收了XX的转账」系统提示；
    // 转账改为收款方自动回一张「已收款」凭据卡（红包靠原卡置灰同步，与微信同款）
    await notifyCardUpdate(cardId);
    let receipt: Record<string, unknown> | null = null;
    if (card.type === 'transfer') {
      // 凭据卡落在原卡片所在会话（群转账进群、单聊进单聊）；发送方 = 收款人（TA 的气泡侧）
      const receiptKey = card.groupId
        ? groupConvKey(card.groupId)
        : directConvKey(card.fromUserId, card.toUserId ?? user.id);
      const receiptRow = await db.onlineMessage.create({
        data: {
          convType: card.groupId ? 'group' : 'direct', convKey: receiptKey,
          senderId: user.id, senderKind: 'user',
          senderName: myProfile.nickname, senderAvatar: displayAvatarFor(myProfile, 'wx'),
          kind: 'transfer', content: card.note,
          payload: JSON.stringify({
            cardId: card.id, amount: card.amount, status: 'received', receiptOf: 'peer',
            fromName: myProfile.nickname, note: card.note, targetLabel: card.note,
          }),
        },
      });
      const receiptNotify = card.groupId ? await groupUserIds(card.groupId) : [card.fromUserId, user.id];
      pushToUsers(receiptNotify, 'msg', msgToJson(receiptRow));
      receipt = msgToJson(receiptRow);
    }
    const updatedMsg = card.messageId ? await db.onlineMessage.findUnique({ where: { id: card.messageId } }) : null;
    pushToUsers([user.id, card.fromUserId], 'wallet', { kind: 'balance' });
    return ok({ amount: card.amount, message: updatedMsg ? msgToJson(updatedMsg) : null, receipt });
  }

  // ---- v135 卡片详情（亲属卡用量/礼物内容/红包进度；发收双方可查，其他群成员可查群卡） ----
  if (action === 'detail') {
    const cardId = String(body.cardId ?? '');
    const card = await db.onlineCard.findUnique({ where: { id: cardId } });
    if (!card) return fail('卡片不存在');
    // 权限：发送人 / 收款人 / 群内成员
    if (card.fromUserId !== user.id && card.toUserId !== user.id) {
      const inGroup = card.groupId ? await isGroupUserMember(card.groupId, user.id) : false;
      if (!inGroup) return fail('无权查看该卡片', 403);
    }
    const fromProfile = await db.onlineProfile.findUnique({ where: { userId: card.fromUserId } });
    const toProfile = card.toUserId ? await db.onlineProfile.findUnique({ where: { userId: card.toUserId } }) : null;
    const extra = safeParse<Record<string, unknown>>(card.extra, {});
    const month = monthKey();
    const detail: Record<string, unknown> = {
      cardId: card.id, type: card.type, status: card.status,
      fromUserId: card.fromUserId, fromName: fromProfile?.nickname ?? '',
      toName: toProfile?.nickname ?? '', amount: card.amount, note: card.note,
      createdAt: card.createdAt.toISOString(), openedAt: card.openedAt?.toISOString() ?? null,
    };
    if (card.type === 'familycard') {
      const fam = extra as Partial<FamilyExtra>;
      detail.monthlyLimit = fam.monthlyLimit ?? card.amount;
      detail.relation = fam.relation ?? '';
      detail.usedThisMonth = fam.month === month ? fam.usedThisMonth ?? 0 : 0;
      detail.month = month;
    }
    if (card.type === 'gift') {
      const g = extra as Partial<GiftExtra>;
      detail.source = g.source ?? '';
      detail.title = g.title ?? '';
      detail.image = g.image ?? '';
      detail.giftDetail = g.detail ?? '';
      detail.countLabel = g.countLabel ?? '';
      detail.claimedBy = g.claimedName ?? '';
    }
    if (card.type === 'redpacket') {
      const lucky = extra as Partial<LuckyExtra>;
      if (lucky.mode === 'lucky') {
        detail.mode = 'lucky';
        detail.count = lucky.parts?.length ?? 0;
        detail.takenDetail = lucky.taken ?? [];
      }
    }
    return ok({ detail });
  }

  if (action === 'reject') {
    const cardId = String(body.cardId ?? '');
    const card = await db.onlineCard.findUnique({ where: { id: cardId } });
    if (!card) return fail('卡片不存在');
    if (card.toUserId !== user.id) return fail('无权操作', 403);
    if (card.status !== 'pending') return fail('该卡片已处理过');
    await db.onlineCard.update({ where: { id: cardId, status: 'pending' }, data: { status: 'rejected' } });
    await walletGain(card.fromUserId, card.amount, 'refund', '对方拒收');
    const fromProfile = await db.onlineProfile.findUnique({ where: { userId: card.fromUserId } });
    await insertSystemMsg('direct', directConvKey(card.fromUserId, user.id), `${myProfile.nickname} 拒收了${fromProfile?.nickname ?? '对方'}的转账（¥${card.amount.toFixed(2)}），金额已退回`, [card.fromUserId, user.id]);
    await notifyCardUpdate(cardId);
    return ok();
  }

  if (action === 'return') {
    const cardId = String(body.cardId ?? '');
    const card = await db.onlineCard.findUnique({ where: { id: cardId } });
    if (!card || card.type !== 'familycard') return fail('卡片无效');
    if (card.fromUserId !== user.id) return fail('只有赠送人可以停止', 403);
    if (card.status !== 'active') return fail('该亲属卡已停止');
    await db.onlineCard.update({ where: { id: cardId }, data: { status: 'returned' } });
    const toProfile = await db.onlineProfile.findUnique({ where: { userId: card.toUserId ?? '' } });
    await insertSystemMsg('direct', directConvKey(card.fromUserId, card.toUserId ?? ''), `${myProfile.nickname} 收回了送给${toProfile?.nickname ?? '对方'}的亲属卡`, [card.fromUserId, card.toUserId ?? '']);
    await notifyCardUpdate(cardId);
    return ok();
  }

  return fail('未知操作');
}
