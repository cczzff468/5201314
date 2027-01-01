/**
 * 游戏邀请卡（本地 AI 好友侧 · v4.9.57 机主令 / v4.9.64 双游戏化）：
 * - appendLocalGameCard：往本地聊天（信息 'ios-chat-msgs:c:<id>' / 微信 'wx-chat-msgs:<id>'）
 *   追加一张 kind='gamecard' 卡片消息。空 content/〔开头 → 两侧 AI 上下文过滤器都剔除，
 *   不进 AI 上下文/记忆；写入同时广播 'local-gamecard' 事件——聊天页正开着时由组件
 *   自己把卡片接进内存态（避免组件防抖落盘把直写覆盖掉），没开着则下次进会话从盘上读到。
 * - maybeGameAutoInvite（v4.9.64 机主令「AI 根据人设记忆上下文主动邀请我斗地主和跳一跳」）：
 *   斗地主+跳一跳双游戏。我说想玩哪个 → 高概率（0.95）马上邀对应游戏（卡片正文优先走
 *   LLM 按人设+记忆生成，挂了回落 canned）；聊到无聊且记忆里玩过 → 中概率；平时低概率
 *   想起来就邀；带冷却。
 * - openDdzInviteCard：点击卡片 → （自动邀请卡）现场建房+拉上该 AI / （真实房间卡）直接
 *   回房间 → 按游戏直达斗地主/跳一跳房间大厅（v4.9.64 起跳一跳卡也能建跳一跳房）。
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
import type { GameCardKind, GameKindId } from '@/lib/games/game-kinds';
import { gameCardKindAppId, gameCardKindName, gameKindAppId, gameKindName, isGameKindId, isLocalGameKind } from '@/lib/games/game-kinds';

export interface LocalGameCardData {
  /** 联机五款或本地两款（v4.9.104 海龟汤/成语接龙——点卡直接开游戏） */
  gameKind: GameCardKind;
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

/** 读取记忆里是否与这位玩过某游戏（人设记忆上下文 → 主动邀请的依据；v4.9.65 扩四款） */
async function hasGameMemory(contactId: string, game: GameCardKind): Promise<boolean> {
  try {
    const { memRecallPreview } = await import('@/lib/memory');
    const p = memRecallPreview(contactId);
    const text = [
      ...p.longs.map((x) => x.content),
      ...p.cores.map((x) => x.content),
      ...p.frags.map((x) => x.content),
    ].join('\n');
    return text.includes(gameCardKindName(game));
  } catch {
    return false;
  }
}

/** canned 邀请语（LLM 挂了/超时的回落；老玩家/新玩家两套；v4.9.65 扩四款） */
const CANNED_INVITE: Record<GameCardKind, { old: string[]; fresh: string[] }> = {
  liarbar: {
    old: [
      '上次那局你就靠一张王骗到我扣血，这把必须讨回来！房间开好了，点卡片进来~',
      '手痒了，骗子酒馆三缺一。点卡片直接进房间，看谁先被揭穿！',
    ],
    fresh: [
      '发现一个超刺激的骗人游戏！我开了骗子酒馆房间，点卡片进来一起耍~',
      '出牌·声称·质疑，全程斗心眼！点卡片进房间，骗子酒馆开桌了~',
    ],
  },
  aeroplane: {
    old: [
      '上次你那架飞机把我撞回基地的仇还没报！飞行棋房间开好了，点卡片进来~',
      '飞行棋三缺一，就差你这个机长！点卡片直接进房间起飞~',
    ],
    fresh: [
      '发现一个超好玩的飞行棋！我开了房间，掷 6 起飞、踩同色格还能飞，点卡片进来~',
      '起飞·跳跃·飞行·撞子，先把 4 架飞机送到中心就赢！点卡片进桌，飞行棋开桌了~',
    ],
  },
  monopoly: {
    old: [
      '上次那块王者大道本来该我买的！这把重新开桌，点卡片进来清算~',
      '大富翁三缺一，来收 TA 的租！房间开好了，点卡片进桌~',
    ],
    fresh: [
      '发现一个超解压的买地游戏！我开了大富翁房间，点卡片进来当地主~',
      '掷骰·买地·收租·盖房，看谁先破产！点卡片进桌，大富翁开桌了~',
    ],
  },
  wordcards: {
    old: [
      '上次你拼的那句我到现在还记得，这次必须扳回来！房间开好了，点卡片进来~',
      '词卡组句三缺一，就等你了！点卡片直接进房间，看谁拼得最离谱~',
    ],
    fresh: [
      '发现一个超好玩的拼句游戏！我开了房间，点卡片进来一起玩词卡组句~',
      '一人拼句大家投票，超欢乐！点卡片进房间，词卡组句走一个~',
    ],
  },
  'wordcards-local': {
    old: [
      '上次你拼的那句我到现在还记得！点卡片进来，再来一把词卡组句~',
      '手痒了，想看你拼句。点卡片进来一起玩词卡组句呀！',
    ],
    fresh: [
      '发现一个超好玩的拼句游戏！点卡片进来，我开好桌了~',
      '一人拼句大家投票，超欢乐！点卡片进来一起玩呀~',
    ],
  },
  ddz: {
    old: [
      '想起上次跟你斗地主那局了，这把必须分个高下！房间开好了，点卡片进来~',
      '手痒了，就想跟你斗地主。我先把房间开好，你点卡片就能进！',
      '上次那把牌意难平，再来一局？点卡片直接进房间，我等你！',
    ],
    fresh: [
      '想不想来局斗地主？我房间都开好了，点卡片直接进来，就缺你一个~',
      '闲着也是闲着，斗地主走一个？点卡片进房间，三缺一就等你啦！',
    ],
  },
  jumpjump: {
    old: [
      '还记得上次跳一跳输给我那几分吗？房间开好了，点卡片来报仇~',
      '又想跟你比跳一跳了！我先把房间开好，点卡片就能进！',
      '上次那局差一格就追上你了，再来？点卡片进房间，我先起跳~',
    ],
    fresh: [
      '来玩跳一跳吧？轮流跳的那种！我房间开好了，点卡片进来比比~',
      '跳一跳房间开好了，就等你入座，点卡片直接进~',
    ],
  },
  gomoku: {
    old: [
      '上次那盘五子棋你险胜我半目……不对，是险我一子！报仇局开好了，点卡片来！',
      '又想跟你下五子棋了，我执黑先攻！房间开好了，点卡片进来对弈~',
    ],
    fresh: [
      '来盘五子棋吧？我执黑先行，你执白防守，点卡片直接开棋！',
      '五子棋棋盘都摆好了，就差你这枚白子，点卡片进来下棋！',
    ],
  },
  drawguess: {
    old: [
      '还记得上次你画我猜我把「大象」猜成「土豆」吗？复仇局开好了，点卡片进来！',
      '又想看你画画了，手都痒了。房间开好了，点卡片进来，这轮我先猜~',
    ],
    fresh: [
      '来玩你画我猜吧？多人局随时能开，点卡片进来，我给你留了位置！',
      '你画我猜房间开好了，AI 和你一起玩，点卡片直接进~',
    ],
  },
  undercover: {
    old: [
      '上次谁是卧底你藏得那么深，这局我一定第一个把你揪出来！房间开好了，点卡片进来！',
      '又想跟你斗智了——谁是卧底房间开好了，这局谁也别想骗过我，点卡片进！',
    ],
    fresh: [
      '来玩谁是卧底吧？每人一个词描述互猜，点卡片进来，看看谁先露馅~',
      '谁是卧底房间开好了，就缺你一个「侦探」，点卡片直接进！',
    ],
  },
  // v4.9.104 两款本地新游戏（AI 主动聊/主动邀——机主令「AI 主动聊这两款新游戏」）
  turtlesoup: {
    old: [
      '上次那锅汤你差一个问题就揭底了！我又炖了一锅新的，点卡片来喝！',
      '想起你猜「雨夜的出租车」那局了……新汤已上桌，点卡片直接开喝！',
    ],
    fresh: [
      '发现一个超上头的推理游戏「海龟汤」——你问是非题，我当汤主，点卡片来试试？',
      '这锅汤很邪门：一个女人半夜上了出租车却一分钱没付……点卡片来推理！',
    ],
  },
  idiom: {
    old: [
      '上次接龙你把我接到词穷……这局我要报仇，点卡片开局！',
      '还欠你一场接龙呢——我最近偷偷背了三百个成语，点卡片来战！',
    ],
    fresh: [
      '来玩成语接龙吧？接上还能看释义涨知识，点卡片直接开局~',
      '我出了个「一」字头，接得上吗？点卡片来跟我连击！',
    ],
  },
};

/**
 * AI 好友自动邀请我玩游戏（v4.9.57 斗地主 → v4.9.64 双游戏·机主令「让 AI 根据人设
 * 记忆上下文来主动邀请我斗地主和跳一跳；我说想玩，他会根据人设记忆上下文来邀请我」）。
 * 在 AI 回合完全结束后调用；命中条件 + 冷却 + 概率后往该联系人聊天里落一张对应游戏的
 * 邀请卡（不建房——点了卡片才建，避免僵尸房堵匹配/建房入口）：
 * - 我明说想玩斗地主/跳一跳 → 对应游戏 0.95 马上邀（正文优先按人设+记忆 LLM 生成）；
 * - 我喊无聊 + 记忆里玩过 → 从玩过的游戏里挑一个中概率（0.5）邀；
 * - 平时低概率（0.06）想起来就邀（也只邀玩过的游戏，不打扰没玩过的）。
 */
export async function maybeGameAutoInvite(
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
    const userText = args.userText ?? '';
    // v4.9.64 机主令「我说想玩斗地主和跳一跳，他会根据人设记忆上下文来邀请我」：
    // 明说想玩 → 高概率马上邀对应游戏（说想玩哪个邀哪个；多个都提 → 随机挑一个）
    // v4.9.66 四款：五子棋/你画我猜同规则
    const ddzHit = /斗地主|打牌|玩牌|牌局|打一局|来一局|地主/.test(userText);
    const jjHit = /跳一跳|跳跳|跳一/.test(userText);
    const gmHit = /五子棋|下棋|连珠/.test(userText);
    const dgHit = /你画我猜|画一画|画画|画图|猜词|你画/.test(userText);
    const ucHit = /谁是卧底|卧底|猜词|猜猜/.test(userText);
    const tsHit = /海龟汤|喝汤|汤面|汤底|推理|解谜|猜谜/.test(userText);
    const idmHit = /成语接龙|接龙|成语/.test(userText);
    const bored = /无聊|没意思|好闲|闲着|玩点|来玩|解闷|解解闷/.test(`${userText} ${args.aiText ?? ''}`);
    const hitPool: GameCardKind[] = [
      ...(ddzHit ? (['ddz'] as const) : []),
      ...(jjHit ? (['jumpjump'] as const) : []),
      ...(gmHit ? (['gomoku'] as const) : []),
      ...(dgHit ? (['drawguess'] as const) : []),
      ...(ucHit ? (['undercover'] as const) : []),
      ...(tsHit ? (['turtlesoup'] as const) : []),
      ...(idmHit ? (['idiom'] as const) : []),
    ];
    let gameKind: GameCardKind | null = null;
    let p = 0;
    let cd = 6 * 3600_000;
    if (hitPool.length > 0) {
      gameKind = hitPool[Math.floor(Math.random() * hitPool.length)];
      p = 0.95;
      cd = 8 * 60_000;
    } else {
      const played = await Promise.all([
        hasGameMemory(contactId, 'ddz'),
        hasGameMemory(contactId, 'jumpjump'),
        hasGameMemory(contactId, 'gomoku'),
        hasGameMemory(contactId, 'drawguess'),
        hasGameMemory(contactId, 'undercover'),
        hasGameMemory(contactId, 'turtlesoup'),
        hasGameMemory(contactId, 'idiom'),
      ]);
      const pool: GameCardKind[] = (['ddz', 'jumpjump', 'gomoku', 'drawguess', 'undercover', 'turtlesoup', 'idiom'] as const).filter((_, i) => played[i]);
      if (pool.length === 0) return; // 没玩过也没聊到 → 不打扰
      gameKind = pool[Math.floor(Math.random() * pool.length)];
      if (bored) { p = 0.5; cd = 30 * 60_000; } // 喊无聊 + 玩过 → 中概率
      else { p = 0.06; cd = 4 * 3600_000; } // 平时低概率想起来就邀
    }
    const cdKey = `game-invite-cd:${app}:${contactId}:${gameKind}`;
    const last = Number(window.localStorage.getItem(cdKey) ?? 0);
    if (Date.now() - last < cd) return;
    if (Math.random() > p) return;
    try { window.localStorage.setItem(cdKey, String(Date.now())); } catch { /* 忽略 */ }
    // v4.9.64 正文优先按人设+记忆 LLM 生成一句（6 秒内不回来就回落 canned，不拖卡片）
    // v4.9.104 本地两款（海龟汤/成语接龙）不走 LLM 邀请语——canned 已是成品文案
    const playedBefore = await hasGameMemory(contactId, gameKind);
    let note = '';
    const isLocal = isLocalGameKind(gameKind);
    try {
      if (isLocal) throw new Error('local-canned');
      const [gameAiMod, contactsMod] = await Promise.all([
        import('@/lib/games/game-ai'),
        import('@/lib/ios/contacts-store'),
      ]);
      const { gameInviteLine } = gameAiMod;
      const { ownerRealName } = contactsMod;
      const contact = (await listContactsFor('wx')).find((c) => c.id === contactId);
      if (contact) {
        const owner = await ownerRealName().catch(() => '');
        const personaLine = await Promise.race([
          gameInviteLine(
            {
              name: displayNameOf(contact), persona: contact.persona, background: contact.background,
              expressStyle: contact.expressStyle, relation: contact.relation, nickname: contact.nickname,
              localCharId: contact.id,
            },
            gameKind,
            { playedBefore, ownerName: owner },
          ),
          new Promise<string>((r) => window.setTimeout(() => r(''), 6000)),
        ]);
        if (personaLine) note = personaLine;
      }
    } catch { /* 人设生成失败 → canned */ }
    if (!note) {
      const pool = playedBefore ? CANNED_INVITE[gameKind].old : CANNED_INVITE[gameKind].fresh;
      note = pool[Math.floor(Math.random() * pool.length)];
    }
    appendLocalGameCard(app, contactId, {
      gameKind, roomId: null, contactId,
      fromName: args.aiName, note, cardType: 'invite',
    });
  } catch {
    /* 静默：邀请是彩蛋，失败不影响聊天 */
  }
}

/** 点击本地邀请卡 → 进房间（真实房间卡直接回房；自动邀请卡现场建房+拉上该 AI）。
 *  v4.9.64 双游戏：跳一跳卡建跳一跳房、直达跳一跳 App；同意卡文案带游戏名。
 *  v4.9.64 同意卡回原会话：邀请卡从哪个 App 聊天里点的（opts.app）就回哪个 App 落卡
 * （旧版固定写 wx——自动邀请卡经信息侧进来时同意卡落错了地方）；缺省 wx 向后兼容。 */
export async function openDdzInviteCard(
  card: LocalGameCardData,
  opts?: { onToast?: (m: string) => void; onBusy?: (b: boolean) => void; app?: 'sms' | 'wx' },
): Promise<void> {
  const toast = opts?.onToast ?? ((): void => undefined);
  // v4.9.104 本地两款（海龟汤/成语接龙）：没有房间概念——点卡直接打开游戏 App
  if (isLocalGameKind(card.gameKind)) {
    useUI.getState().switchToApp(gameCardKindAppId(card.gameKind));
    // 我点 AI 发的邀请卡 = 应约——回一张由我发出的同意卡（同 v4.9.62 联机口径）
    if (!card.mine) {
      const meProfile = useOnline.getState().me;
      const myName = meProfile ? (platformName(meProfile, 'wx') || meProfile.nickname || '我') : '我';
      const gameName = gameCardKindAppId(card.gameKind) === 'turtlesoup' ? '海龟汤' : '成语接龙';
      appendLocalGameCard(opts?.app === 'sms' ? 'sms' : 'wx', card.contactId, {
        gameKind: card.gameKind, roomId: null, contactId: card.contactId,
        fromName: myName, mine: true, cardType: 'agree', toName: card.fromName,
        note: `来啦！${gameName}这就开玩，点卡片进游戏~`,
      });
    }
    return;
  }
  // v4.9.64 卡片自带游戏类型；v4.9.65 扩四款经 game-kinds 注册表（旧卡缺省斗地主——向后兼容）
  const kind: GameKindId = isGameKindId(card.gameKind) ? card.gameKind : 'ddz';
  const appId = gameKindAppId(kind);
  const gameName = gameKindName(kind);
  try {
    opts?.onBusy?.(true);
    if (!useOnline.getState().me) { toast('先登录联机账号，就能进房间了'); return; }
    // 已在进行中的同游戏房间 → 直接进去
    const cur = useOnline.getState().gameRoom;
    if (cur && cur.kind === kind && cur.status !== 'ended') {
      useUI.getState().switchToApp(appId);
      return;
    }
    // 卡片带真实房间（AI 接受卡）→ 拉房态直接回房
    if (card.roomId) {
      const r = await onlineApi.gameCall('state', { roomId: card.roomId }).catch(() => null);
      const room = (r as { room?: GameRoomView | null } | null)?.room ?? null;
      if (room && room.status !== 'ended') {
        useOnline.getState().setGameRoom(room);
        useUI.getState().switchToApp(appId);
        return;
      }
    }
    // 自动邀请卡（无房间）→ 现在建房 + 把这位 AI 拉上桌
    const contact = (await listContactsFor('wx')).find((c) => c.id === card.contactId);
    if (!contact) { toast('找不到这位好友了'); return; }
    const created = await onlineApi.gameCreate(kind);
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
      `来啦！${gameName}房间我进好了，点这张卡回房间开局~`,
      `收到收到，马上进${gameName}房间，点卡片就能回来~`,
      kind === 'jumpjump'
        ? `这就来！我已经站上起跳格了，点卡片进房间跟我汇合~`
        : `这就来！房间开好了，点卡片进房间跟我汇合~`,
    ];
    appendLocalGameCard(opts?.app === 'sms' ? 'sms' : 'wx', card.contactId, {
      gameKind: kind, roomId: created.room.id, roomNo: created.room.id.slice(-6).toUpperCase(),
      contactId: card.contactId, fromName: myName, mine: true, cardType: 'agree',
      toName: displayNameOf(contact), note: agreeNotes[Math.floor(Math.random() * agreeNotes.length)],
    });
    useUI.getState().switchToApp(appId);
  } catch (e) {
    toast((e as Error).message);
  } finally {
    opts?.onBusy?.(false);
  }
}
