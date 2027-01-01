/**
 * 联机游戏种类元数据（跳一跳/斗地主/五子棋/你画我猜/谁是卧底）：
 * 之前 gameKind 的名字/容量/跳转 AppId 三元散布在 20+ 处（route.ts/store.ts/
 * im-bridge/四张卡片渲染点……），每加一款游戏要全库找一遍。现在收敛到这一张
 * 注册表——新增游戏只改本文件 + GameKind union。
 * 注意：本模块服务端/客户端共用，只允许 type-only 引用客户端模块。
 */
import type { AppId } from '@/lib/ios/store';

export type GameKindId = 'jumpjump' | 'ddz' | 'gomoku' | 'drawguess' | 'undercover' | 'wordcards' | 'liarbar' | 'monopoly' | 'aeroplane';

export const GAME_KINDS: readonly GameKindId[] = ['jumpjump', 'ddz', 'gomoku', 'drawguess', 'undercover', 'wordcards', 'liarbar', 'monopoly', 'aeroplane'] as const;

/** 每款游戏的元信息：中文名 / 对应 AppId / 房间容量 / 匹配成局人数（AI 补齐基准） */
export const GAME_KIND_META: Record<GameKindId, { name: string; appId: AppId; cap: number; matchSize: number }> = {
  jumpjump: { name: '跳一跳', appId: 'jumpjump', cap: 4, matchSize: 3 },
  ddz: { name: '斗地主', appId: 'ddz', cap: 3, matchSize: 3 },
  gomoku: { name: '五子棋', appId: 'gomoku', cap: 2, matchSize: 2 },
  // v4.9.67 机主令「房间最多6个人」→ v4.9.68 机主令「房间不要限制人数，想邀多少个人就邀多少个人」：
  // 容量放开到 99（等效不限；座位号自增，UI 不再展示上限，大厅座位网格自动换行）
  drawguess: { name: '你画我猜', appId: 'drawguess', cap: 99, matchSize: 3 },
  // v4.9.70 谁是卧底：人数不限（同你画我猜口径）；匹配成局基准 4 人（不足补 AI 路人，
  // 开局至少 3 人——描述/投票才有意义）
  undercover: { name: '谁是卧底', appId: 'undercover', cap: 99, matchSize: 4 },
  // v4.9.107 词卡组句联机：人数不限（≥2 开局）；同桌轮流拼句、全员实时投票
  wordcards: { name: '词卡组句', appId: 'idiom', cap: 99, matchSize: 2 },
  // v4.9.111 骗子酒馆联机版：经典血量 / 左轮轮盘两模式；匹配基准 3 人，
  // 不足补陌生人 AI（开局自动补满 3 位牌友）。
  // v4.9.118 机主令「匹配陌生人可以选择人数 2/3/4/5/6 或自定义」：容量 4 → 12（MATCH_CUSTOM_MAX）
  liarbar: { name: '骗子酒馆', appId: 'liarbar', cap: 12, matchSize: 3 },
  // v4.9.117 大富翁联机版：买地收租建房让对手破产；匹配基准 3 人（不足补陌生人 AI）。
  // v4.9.118 座位改「对手横排 + 我居下」后人数不再受四角限制：容量 5 → 12（MATCH_CUSTOM_MAX）
  monopoly: { name: '大富翁', appId: 'monopoly', cap: 12, matchSize: 3 },
  // v4.9.123 飞行棋联机版：2-4 人（四色四角），掷 6 起飞、跳跃飞行撞子迭子；匹配基准 4 人（不足补陌生人 AI）
  aeroplane: { name: '飞行棋', appId: 'aeroplane', cap: 4, matchSize: 4 },
};

// ---------------- 匹配陌生人 · 人数选择（v4.9.118 机主令「2.3.4.5.6，或者自定义人数」） ----------------

/** 快捷人数档位（含我；四款游戏共用一套选择器） */
export const MATCH_SIZE_PRESETS: readonly number[] = [2, 3, 4, 5, 6];
/** 自定义人数上限（与房间容量取小；防手滑输 99 把 AI 池撑爆） */
export const MATCH_CUSTOM_MAX = 12;
/** 匹配人数下限（自己 + 至少一位对手） */
export const MATCH_SIZE_MIN = 2;

/** 各游戏的额外下限：谁是卧底 2 人桌=1 平民 1 卧底互投必平票、首轮即判卧底胜（v4.9.119 实测走过程）
 *  → 机主令「建议最低 3 人」：匹配与自定义最低 3 人（其余游戏 2 人起） */
export const MATCH_SIZE_MIN_BY_KIND: Partial<Record<GameKindId, number>> = { undercover: 3 };

/** 某游戏匹配陌生人的可选人数下限（≥2；卧底 3） */
export function matchSizeMin(kind: GameKindId): number {
  return Math.max(MATCH_SIZE_MIN, MATCH_SIZE_MIN_BY_KIND[kind] ?? MATCH_SIZE_MIN);
}

type MatchKind = Extract<GameKindId, 'drawguess' | 'undercover' | 'liarbar' | 'monopoly' | 'aeroplane'>;

/** 某游戏匹配陌生人可自选的人数上限：房间容量与 MATCH_CUSTOM_MAX 取小，且不低于 2 */
export function matchSizeMax(kind: GameKindId): number {
  return Math.max(MATCH_SIZE_MIN, Math.min(MATCH_CUSTOM_MAX, GAME_KIND_META[kind].cap));
}

/** 任意值 → 该游戏合法的匹配人数：非法/缺省回落注册表 matchSize；越界夹到 [matchSizeMin, matchSizeMax] */
export function normalizeMatchSize(kind: unknown, raw: unknown): number {
  const fallback = isGameKindId(kind) ? GAME_KIND_META[kind].matchSize : MATCH_SIZE_MIN;
  const n = Math.round(Number(raw));
  if (!isGameKindId(kind)) return fallback;
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(matchSizeMin(kind), Math.min(matchSizeMax(kind), n));
}

/** 四款带人数选择的匹配游戏（大富翁 / 骗子酒馆 / 你画我猜 / 谁是卧底） */
export const MATCH_SIZE_KINDS: readonly MatchKind[] = ['liarbar', 'monopoly', 'aeroplane', 'drawguess', 'undercover'];
export type MatchSizeKind = MatchKind;

/** 「专注游戏」App：对局期间悬浮球桌宠自动压暗半透明（v4.9.119 机主令「桌宠挡住聊天区，
 *  游戏内自动避让或半透明」——皮肤层按 activeApp 命中本清单时透明度封顶） */
export const FOCUS_GAME_APPS: readonly AppId[] = ['jumpjump', 'ddz', 'gomoku', 'drawguess', 'undercover', 'liarbar', 'monopoly', 'aeroplane', 'turtlesoup', 'idiom'];
export function isFocusGameApp(app: unknown): boolean {
  return typeof app === 'string' && (FOCUS_GAME_APPS as readonly string[]).includes(app);
}

/** 任意字符串 → 是否合法游戏种类 */
export function isGameKindId(s: unknown): s is GameKindId {
  return typeof s === 'string' && (GAME_KINDS as readonly string[]).includes(s);
}

/** 游戏种类中文名（未知值原样返回——兜底显示用） */
export function gameKindName(kind: unknown): string {
  return isGameKindId(kind) ? GAME_KIND_META[kind].name : String(kind ?? '');
}

/** 游戏种类 → 联机 App 跳转 id（未知值回落跳一跳——调用方保证 kind 已校验） */
export function gameKindAppId(kind: unknown): AppId {
  return isGameKindId(kind) ? GAME_KIND_META[kind].appId : 'jumpjump';
}

// ---------------- v4.9.104 两款本地新游戏（海龟汤 / 成语接龙） ----------------
// 单机 + AI（汤主/接龙 AI）玩法，不走联机房间——不进 GAME_KINDS（联机建房大厅只认五款），
// 只为「邀请卡 / 战绩」提供名字与 AppId 映射。

export type LocalGameKindId = 'turtlesoup' | 'idiom' | 'wordcards-local';

/** 邀请卡 / 战绩可携带的游戏类型（联机五款 + 本地两款） */
export type GameCardKind = GameKindId | LocalGameKindId;

export const LOCAL_GAME_META: Record<LocalGameKindId, { name: string; appId: AppId }> = {
  turtlesoup: { name: '海龟汤', appId: 'turtlesoup' },
  idiom: { name: '成语接龙', appId: 'idiom' },
  'wordcards-local': { name: '词卡组句', appId: 'idiom' },
};

export function isLocalGameKind(s: unknown): s is LocalGameKindId {
  return s === 'turtlesoup' || s === 'idiom' || s === 'wordcards-local';
}

/** 卡片/战绩场景的游戏名（联机五款 + 本地两款都认；未知值原样返回兜底） */
export function gameCardKindName(kind: unknown): string {
  if (isLocalGameKind(kind)) return LOCAL_GAME_META[kind].name;
  return gameKindName(kind);
}

/** 卡片/战绩场景 → AppId（联机五款 + 本地两款都认；未知回落跳一跳） */
export function gameCardKindAppId(kind: unknown): AppId {
  if (isLocalGameKind(kind)) return LOCAL_GAME_META[kind].appId;
  return gameKindAppId(kind);
}
