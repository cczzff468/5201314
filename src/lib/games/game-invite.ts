/**
 * 游戏邀请卡（本地 AI 好友侧 · v4.9.57 机主令）：
 * - appendLocalGameCard：往本地聊天（信息 'ios-chat-msgs:c:<id>' / 微信 'wx-chat-msgs:<id>'）
 *   追加一张 kind='gamecard' 卡片消息。空 content/〔开头 → 两侧 AI 上下文过滤器都剔除，
 *   不进 AI 上下文/记忆；写入同时广播 'local-gamecard' 事件——聊天页正开着时由组件
 *   自己把卡片接进内存态（避免组件防抖落盘把直写覆盖掉），没开着则下次进会话从盘上读到。
 * - maybeDdzAutoInvite：AI 好友根据人设记忆上下文自动邀请我斗地主（AI 回合结束后调用；
 *   提到斗地主/打牌高概率邀、记忆里打过牌且无聊时中概率、平时低概率；带冷却）。
 * - openDdzInviteCard：点击卡片 → （自动邀请卡）现场建房+拉上该 AI / （真实房间卡）直接
 *   回房间 → 直达斗地主房间大厅。
 */

import { kvGet, kvSetDebounced } from '@/lib/ios/idb-kv';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { useUI } from '@/lib/ios/store';
import { listContactsFor } from '@/lib/ios/contacts-store';
import { displayNameOf } from '@/lib/contacts';
import { platformName } from '@/lib/online/types';
import type { GameRoomView } from '@/lib/online/types';

/** 本地游戏卡数据（挂在消息 gamecard 字段上；跨信息/微信两个聊天面共用一份形状）
 *  v4.9.62 机主令「我邀请AI的由我发出来，我同意以后发一个同意卡片」：
 *  - mine=true：卡片由我发出（右侧气泡，role='me'/'user'）；
 *  - cardType：invite=邀请卡 / agree=同意卡；
 *  - toName：被邀请人名（我发出的卡标题用「邀请XX玩…」）。 */
export interface LocalGameCardData {
  gameKind: 'ddz' | 'jumpjump';
  /** 已存在的房间（AI 接受卡带）；null = 点击时现建房（AI 自动邀请卡） */
  roomId?: string | null;
  roomNo?: string;
  /** 邀请方（AI 角色）的联系人 id（点击建房时用它把这位 AI 拉上桌） */
  contactId: string;
  fromName: string;
  fromAvatar?: string;
  /** 邀请语（卡片正文，AI 的口吻） */
  note: string;
  /** v4.9.62 卡片方向与类型：mine=由我发出；invite/agree */
  mine?: boolean;
  cardType?: 'invite' | 'agree';
  /** 被邀请人名（我发出的卡标题用） */
  toName?: string;
}

/** 本地卡片消息的最小公共形状（读取/查重用；信息 ChatMsg 与微信 WxMsg 都兼容） */
interface LocalMsgLike {
  id: string;
  role?: string;
  content?: string;
  time?: number;
  kind?: string;
  gamecard?: LocalGameCardData;
}

const GAMECARD_EVENT = 'local-gamecard';

function msgsKey(app: 'sms' | 'wx', contactId: string): string {
  return app === 'wx' ? `wx-chat-msgs:${contactId}` : `ios-chat-msgs:c:${contactId}`;
}

function readLocalMsgs(app: 'sms' | 'wx', contactId: string): LocalMsgLike[] {
  try {
    return (kvGet<LocalMsgLike[]>(msgsKey(app, contactId)) ?? []);
  } catch {
    return [];
  }
}

/** 追加一张游戏邀请卡到本地聊天（信息/微信）；v4.9.62 mine=true = 由我发出的卡 */
export function appendLocalGameCard(app: 'sms' | 'wx', contactId: string, card: LocalGameCardData): void {
  try {
    const mine = card.mine === true;
    const msg: LocalMsgLike & { role: string; content: string; time: number; kind: string } = {
      id: `gc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      // v4.9.62 我发出的卡：wx role='me' / sms role='user'（右侧气泡）；AI 发的照旧 peer/assistant
      role: mine ? (app === 'wx' ? 'me' : 'user') : (app === 'wx' ? 'peer' : 'assistant'),
      // 微信侧〔开头 → 会话 AI 上下文过滤器剔除；信息侧空 content → 过滤器剔除
      content: app === 'wx' ? (card.cardType === 'agree' ? '〔游戏卡·已同意〕' : '〔游戏邀请卡〕') : '',
      time: Date.now(),
      kind: 'gamecard',
      gamecard: card,
    };
    const list = readLocalMsgs(app, contactId);
    // 防重：同一房间 5 分钟内不重复落卡（我发出的与 AI 回的两张分开算——cardType 参与键）
    const key = `${card.roomId ?? 'auto'}:${card.cardType ?? 'invite'}:${card.mine ? 'me' : 'ai'}`;
    if (card.roomId && list.some((m) => m.kind === 'gamecard' && `${m.gamecard?.roomId ?? 'auto'}:${m.gamecard?.cardType ?? 'invite'}:${m.gamecard?.mine ? 'me' : 'ai'}` === key && Date.now() - (m.time ?? 0) < 5 * 60_000)) {
      return;
    }
    kvSetDebounced(msgsKey(app, contactId), [...list, msg]);
    // 聊天页开着 → 组件自己接进内存态（防组件稍后落盘覆盖直写）
    window.dispatchEvent(new CustomEvent(GAMECARD_EVENT, { detail: { app, contactId, msg } }));
  } catch {
    /* 存储不可用静默 */
  }
}

/** 聊天页监听本地游戏卡（app + contactId 都对上才接）——返回解绑函数 */
export function listenLocalGameCard(
  app: 'sms' | 'wx',
  contactId: string,
  onCard: (msg: LocalMsgLike) => void,
): () => void {
  const handler = (ev: Event): void => {
    const d = (ev as CustomEvent<{ app: string; contactId: string; msg: LocalMsgLike }>).detail;
    if (d && d.app === app && d.contactId === contactId && d.msg) onCard(d.msg);
  };
  window.addEventListener(GAMECARD_EVENT, handler);
  return () => window.removeEventListener(GAMECARD_EVENT, handler);
}

/** 读取记忆里是否与这位打过斗地主（人设记忆上下文 → 自动邀请的依据） */
async function hasDdzMemory(contactId: string): Promise<boolean> {
  try {
    const { memRecallPreview } = await import('@/lib/memory');
    const p = memRecallPreview(contactId);
    const text = [
      ...p.longs.map((x) => x.content),
      ...p.cores.map((x) => x.content),
      ...p.frags.map((x) => x.content),
    ].join('\n');
    return text.includes('斗地主');
  } catch {
    return false;
  }
}

/**
 * AI 好友自动邀请我斗地主（v4.9.57 机主令「ai好友可以根据人设记忆上下文来自动邀请我斗地主」）。
 * 在 AI 回合完全结束后调用；命中条件 + 冷却 + 概率后往该联系人聊天里落一张邀请卡
 * （不建房——点了卡片才建，避免挂着没人玩的僵尸房把匹配/建房入口堵住）。
 */
export async function maybeDdzAutoInvite(
  app: 'sms' | 'wx',
  contactId: string,
  args: { aiName: string; userText: string; aiText: string },
): Promise<void> {
  try {
    // 已在进行中的房间 → 不邀（正在玩呢）
    const room = useOnline.getState().gameRoom;
    if (room && room.status !== 'ended') return;
    // 两小时内已有未处理的邀请卡 → 不重复邀
    const list = readLocalMsgs(app, contactId);
    if (list.some((m) => m.kind === 'gamecard' && (m.gamecard?.roomId === null || m.gamecard?.roomId === undefined) && Date.now() - (m.time ?? 0) < 2 * 3600_000)) {
      return;
    }
    const text = `${args.userText ?? ''} ${args.aiText ?? ''}`;
    const mentioned = /斗地主|打牌|玩牌|牌局|打一局|来一局/.test(text);
    const playedBefore = await hasDdzMemory(contactId);
    const bored = /无聊|没意思|好闲|闲着|玩点|来玩|解闷/.test(text);
    let p = 0;
    let cd = 6 * 3600_000;
    if (mentioned) { p = 0.85; cd = 10 * 60_000; } // 聊到斗地主/打牌 → 大概率马上邀
    else if (playedBefore && bored) { p = 0.45; cd = 30 * 60_000; } // 打过牌 + 喊无聊 → 中概率
    else if (playedBefore) { p = 0.05; cd = 6 * 3600_000; } // 打过牌 → 平时低概率想起来就邀
    if (p <= 0) return; // 没打过牌也没聊到 → 不打扰
    const cdKey = `ddz-invite-cd:${app}:${contactId}`;
    const last = Number(window.localStorage.getItem(cdKey) ?? 0);
    if (Date.now() - last < cd) return;
    if (Math.random() > p) return;
    try { window.localStorage.setItem(cdKey, String(Date.now())); } catch { /* 忽略 */ }
    const lines = playedBefore
      ? [
          '想起上次跟你斗地主那局了，这把必须分个高下！房间开好了，点下面的卡片进来~',
          '手痒了，就想跟你斗地主。我先把房间开好，你点卡片就能进！',
          '上次那把牌意难平，再来一局？点卡片直接进房间，我等你！',
        ]
      : [
          '想不想来局斗地主？我房间都开好了，点下面的卡片直接进来，就缺你一个~',
          '闲着也是闲着，斗地主走一个？点卡片进房间，三缺一就等你啦！',
        ];
    const note = lines[Math.floor(Math.random() * lines.length)];
    appendLocalGameCard(app, contactId, {
      gameKind: 'ddz', roomId: null, contactId,
      fromName: args.aiName, note, cardType: 'invite',
    });
  } catch {
    /* 静默：邀请是彩蛋，失败不影响聊天 */
  }
}

/** 点击本地邀请卡 → 进房间（真实房间卡直接回房；自动邀请卡现场建房+拉上该 AI） */
export async function openDdzInviteCard(
  card: LocalGameCardData,
  opts?: { onToast?: (m: string) => void; onBusy?: (b: boolean) => void },
): Promise<void> {
  const toast = opts?.onToast ?? ((): void => undefined);
  try {
    opts?.onBusy?.(true);
    if (!useOnline.getState().me) { toast('先登录联机账号，就能进房间了'); return; }
    // 已在进行中的斗地主房 → 直接进去
    const cur = useOnline.getState().gameRoom;
    if (cur && cur.kind === 'ddz' && cur.status !== 'ended') {
      useUI.getState().switchToApp('ddz');
      return;
    }
    // 卡片带真实房间（AI 接受卡）→ 拉房态直接回房
    if (card.roomId) {
      const r = await onlineApi.gameCall('state', { roomId: card.roomId }).catch(() => null);
      const room = (r as { room?: GameRoomView | null } | null)?.room ?? null;
      if (room && room.status !== 'ended') {
        useOnline.getState().setGameRoom(room);
        useUI.getState().switchToApp('ddz');
        return;
      }
    }
    // 自动邀请卡（无房间）→ 现在建房 + 把这位 AI 拉上桌
    const contact = (await listContactsFor('wx')).find((c) => c.id === card.contactId);
    if (!contact) { toast('找不到这位好友了'); return; }
    const created = await onlineApi.gameCreate('ddz');
    if (!created.room) { toast('建房失败，稍后再试'); return; }
    useOnline.getState().setGameRoom(created.room);
    await onlineApi.gameAddAi(created.room.id, {
      name: displayNameOf(contact), avatar: contact.avatar ?? '', localCharId: contact.id,
      persona: contact.persona, background: contact.background, expressStyle: contact.expressStyle,
      customRules: contact.customRules, relation: contact.relation, gender: contact.gender, age: contact.age,
      occupation: contact.occupation, region: contact.region, nickname: contact.nickname,
    }).catch(() => undefined);
    const fresh = await onlineApi.game().catch(() => null);
    if (fresh?.room) useOnline.getState().setGameRoom(fresh.room);
    // v4.9.62 机主令「我同意以后发一个同意卡片」：点 AI 的邀请卡 = 我同意了 →
    // 在该 AI 的微信聊天里落一张由我发出的同意卡（右侧气泡，点卡片回房间）。
    const meProfile = useOnline.getState().me;
    const myName = meProfile ? (platformName(meProfile, 'wx') || meProfile.nickname || '我') : '我';
    const agreeNotes = [
      `来啦！房间我开好了，点这张卡回房间开局~`,
      `收到收到，马上进房间，点卡片就能回来~`,
      `这就来！房间开好了，点卡片进房间跟我汇合~`,
    ];
    appendLocalGameCard('wx', card.contactId, {
      gameKind: 'ddz', roomId: created.room.id, roomNo: created.room.id.slice(-6).toUpperCase(),
      contactId: card.contactId, fromName: myName, mine: true, cardType: 'agree',
      toName: displayNameOf(contact), note: agreeNotes[Math.floor(Math.random() * agreeNotes.length)],
    });
    useUI.getState().switchToApp('ddz');
  } catch (e) {
    toast((e as Error).message);
  } finally {
    opts?.onBusy?.(false);
  }
}
