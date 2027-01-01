/**
 * v4.9.76 游戏战绩中心（新 App「战绩」的数据层）：
 * 五款联机游戏（跳一跳/斗地主/五子棋/你画我猜/谁是卧底）对局结束自动记档到
 * localStorage——写入点在各游戏组件的终局分支（recordGameResult，try/catch 全包
 * 绝不影响游戏本体）；战绩 App 读这里做总积分/场次/胜率/分游戏统计/对局列表。
 *
 * 与五子棋自己的服务端战绩页（gameGmHistory）互不冲突：那是双人联机对局明细，
 * 这里是五游戏聚合的本地战绩流水。
 */

export type RecordGameKind = 'jumpjump' | 'ddz' | 'gomoku' | 'drawguess' | 'undercover' | 'turtlesoup' | 'idiom' | 'wordcards' | 'liarbar' | 'monopoly' | 'aeroplane';

export interface GameRecordPlayer {
  name: string;
  avatar?: string;
}

export interface GameRecord {
  id: string;
  kind: RecordGameKind;
  at: number;
  /** 我的名次（1=冠军；平局取并列最好名次） */
  rank: number;
  /** 参与人数（含我） */
  total: number;
  /** 本局得分变化（+3/-40/0…） */
  delta: number;
  outcome: 'win' | 'loss' | 'draw';
  /** 同局其他玩家（头像名字，最多 5 个） */
  players: GameRecordPlayer[];
  /** 备注：卧底=我的身份 · 你画我猜=词 · 斗地主=身份 … */
  note?: string;
}

const KEY = 'game-records-v1';
/** 最多存 80 条（最新在前，超出裁尾） */
const MAX_RECORDS = 80;

export function loadGameRecords(): GameRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as GameRecord[];
    return Array.isArray(list) ? list.filter((r) => r && typeof r.at === 'number' && typeof r.kind === 'string') : [];
  } catch {
    return [];
  }
}

/** 对局结束记档（任何失败静默吞掉——战绩绝不影响游戏） */
export function recordGameResult(r: Omit<GameRecord, 'id' | 'at'> & { at?: number }): void {
  if (typeof window === 'undefined') return;
  try {
    const rec: GameRecord = {
      ...r,
      players: (r.players ?? []).slice(0, 5),
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      at: r.at ?? Date.now(),
    };
    const list = loadGameRecords();
    list.unshift(rec);
    window.localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_RECORDS)));
    window.dispatchEvent(new CustomEvent('game-records-changed'));
  } catch { /* 存储满/隐私模式：静默 */ }
}

export function clearGameRecords(): void {
  try {
    window.localStorage.removeItem(KEY);
    window.dispatchEvent(new CustomEvent('game-records-changed'));
  } catch { /* 忽略 */ }
}

export interface GameRecordStats {
  games: number;
  wins: number;
  winRate: number;
  points: number;
  byKind: Array<{ kind: RecordGameKind; games: number; wins: number; points: number; bestRank: number }>;
}

/** 聚合统计（战绩 App 总览区） */
export function gameRecordStats(list: GameRecord[]): GameRecordStats {
  const games = list.length;
  const wins = list.filter((r) => r.outcome === 'win').length;
  const points = list.reduce((s, r) => s + (Number.isFinite(r.delta) ? r.delta : 0), 0);
  const map = new Map<RecordGameKind, { games: number; wins: number; points: number; bestRank: number }>();
  for (const r of list) {
    const cur = map.get(r.kind) ?? { games: 0, wins: 0, points: 0, bestRank: r.rank };
    cur.games += 1;
    if (r.outcome === 'win') cur.wins += 1;
    cur.points += Number.isFinite(r.delta) ? r.delta : 0;
    cur.bestRank = Math.min(cur.bestRank, r.rank);
    map.set(r.kind, cur);
  }
  const order: RecordGameKind[] = ['jumpjump', 'ddz', 'gomoku', 'drawguess', 'undercover', 'turtlesoup', 'idiom', 'wordcards', 'liarbar', 'monopoly', 'aeroplane'];
  const byKind = order.filter((k) => map.has(k)).map((k) => ({ kind: k, ...map.get(k)! }));
  return { games, wins, winRate: games > 0 ? Math.round((wins / games) * 100) : 0, points, byKind };
}

// ---------------- 排行榜（战绩中心：按玩家聚合总积分） ----------------

export interface LeaderRow {
  /** 玩家名（机主记为「我」） */
  name: string;
  /** 头像（机主无头像用空） */
  avatar?: string;
  points: number;
  games: number;
  wins: number;
  /** 是否机主本人 */
  me?: boolean;
}

/** 机主在战绩里的显示名（可在组件层覆盖；这里固定「我」） */
const ME_NAME = '我';

/** 聚合排行榜：机主 + 出现过的对局玩家（AI 路人/联系人），按总积分降序 */
export function gameLeaderboard(list: GameRecord[]): LeaderRow[] {
  const map = new Map<string, LeaderRow>();
  const bump = (name: string, avatar: string | undefined, delta: number, win: boolean, me: boolean): void => {
    const key = me ? ME_NAME : name;
    const cur = map.get(key) ?? { name: key, avatar, points: 0, games: 0, wins: 0, me };
    cur.points += Number.isFinite(delta) ? delta : 0;
    cur.games += 1;
    if (win) cur.wins += 1;
    if (!cur.avatar && avatar) cur.avatar = avatar;
    map.set(key, cur);
  };
  for (const r of list) {
    bump(ME_NAME, undefined, r.delta, r.outcome === 'win', true);
    for (const p of r.players ?? []) {
      const n = (p.name ?? '').trim() || '路人';
      if (n === ME_NAME) continue;
      bump(n, p.avatar, 0, false, false);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.points - a.points || b.games - a.games).slice(0, 12);
}

/** 新游戏类别中文名（records 侧的本地映射——game-kinds 的注册表在线上五游戏之外） */
export const RECORD_KIND_NAME: Record<RecordGameKind, string> = {
  jumpjump: '跳一跳',
  ddz: '斗地主',
  gomoku: '五子棋',
  drawguess: '你画我猜',
  undercover: '谁是卧底',
  turtlesoup: '海龟汤',
  idiom: '成语接龙',
  wordcards: '词卡组句',
  liarbar: '骗子酒馆',
  monopoly: '大富翁',
  aeroplane: '飞行棋',
};

// ---------------- v4.9.76 全局游戏音效总开关 ----------------
/** 设置页一处控全场：off → 五款游戏（含真心话大冒险）全静音；各游戏自己的细开关仍管自己 */
const SOUND_ALL_KEY = 'game-sound-all';

export function gameSoundAllOn(): boolean {
  try {
    return window.localStorage.getItem(SOUND_ALL_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setGameSoundAll(on: boolean): void {
  try {
    window.localStorage.setItem(SOUND_ALL_KEY, on ? '1' : '0');
    window.dispatchEvent(new CustomEvent('game-sound-all-changed', { detail: on }));
  } catch { /* 忽略 */ }
}

// ---------------- v4.9.126 AI 说话总开关（机主令「AI 游戏分场景说话，在游戏设置里添加一个 AI 说话开关」） ----------------
/** 设置页 / 游戏中心「游戏设置」一处控全场：off → 牌桌 AI 不再冒话（分场景说话、聊天回复、快语池插话全静）；
 *  AI 照常出牌出招走子（决策类调用不受影响）。默认开。 */
const AI_TALK_KEY = 'game-ai-talk';

export function gameAiTalkOn(): boolean {
  try {
    return window.localStorage.getItem(AI_TALK_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setGameAiTalk(on: boolean): void {
  try {
    window.localStorage.setItem(AI_TALK_KEY, on ? '1' : '0');
    window.dispatchEvent(new CustomEvent('game-ai-talk-changed', { detail: on }));
  } catch { /* 忽略 */ }
}

// ---------------- v4.9.76 你画我猜作品集（每轮亮词自动存画） ----------------

export interface DgArtwork {
  id: string;
  at: number;
  /** 本轮的词 */
  word: string;
  drawerName: string;
  drawerAvatar?: string;
  /** 猜中者（null=没人猜中） */
  winnerName: string | null;
  /** 480×480 jpeg 快照（data URL） */
  shot: string;
}

const DG_KEY = 'dg-gallery-v1';
/** 最多存 12 张（超出裁最旧的——控制 localStorage 体积） */
const MAX_ARTWORKS = 12;

export function loadDgArtworks(): DgArtwork[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DG_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as DgArtwork[];
    return Array.isArray(list) ? list.filter((a) => a && typeof a.shot === 'string' && a.shot) : [];
  } catch {
    return [];
  }
}

/** 存一张作品（失败静默；同一轮 turnSeq 去重由调用方负责） */
export function pushDgArtwork(a: Omit<DgArtwork, 'id'>): void {
  if (typeof window === 'undefined') return;
  try {
    const list = loadDgArtworks();
    list.unshift({ ...a, id: `dg${a.at}` });
    window.localStorage.setItem(DG_KEY, JSON.stringify(list.slice(0, MAX_ARTWORKS)));
    window.dispatchEvent(new CustomEvent('dg-gallery-changed'));
  } catch { /* 体积满：静默放弃最新（保旧的） */ }
}

export function clearDgArtworks(): void {
  try {
    window.localStorage.removeItem(DG_KEY);
    window.dispatchEvent(new CustomEvent('dg-gallery-changed'));
  } catch { /* 忽略 */ }
}
