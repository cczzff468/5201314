/**
 * 词卡组句（机主令 v4.9.105 新游戏）——牌库、发牌与判定。
 *
 * 规则（机主令）：
 * - 每局发 8-10 张词卡（单字 + 标点牌，标点单独一类）；
 * - 玩家用手中的牌组一句通顺的话（任意选牌、任意排列）；
 * - 出牌进入「投票判定」：AI（配了 API 走 LLM 判通顺；没配走源句匹配）与玩家投票；
 * - 赞成过半 = 该句通过计分、牌消耗、下一局；反对过半 = 退回手牌重排；
 * - 总倒计时归零自动结算（本轮组出的句子、得分、用时、重新开始）。
 *
 * 牌库设计：模板句库（搞笑/日常/吐槽）——发牌从真实短句里拆字，
 * 保证每局至少能组出 2 句原话（可解性内建），又能自由混搭等 AI 判定。
 */

export interface CardItem {
  id: string;
  ch: string;
  type: 'word' | 'punct';
}

/** 组句模板库：4-6 字短句（搞笑/日常/吐槽——牌面的字全部从这里来） */
const SENTENCE_BANK: string[] = [
  // 4 字短句（给双句局留组合空间——两句总字数 ≤ 9）
  '我饿死了',
  '真的好累',
  '想你想你',
  '我太难了',
  '睡个好觉',
  '快乐就好',
  '干饭干饭',
  '摸鱼摸鱼',
  '别emo了',
  '有点想你',
  // 5-7 字
  '你今天真好看',
  '我真是个天才',
  '他又在装睡了',
  '钱包空空如也',
  '老板真会画饼',
  '周一真的好累',
  '谁偷吃我的糖',
  '猫主子不理我',
  '减肥明天再说',
  '你是我的宝贝',
  '今天不想上班',
  '快乐很简单',
  '手机又没电了',
  '外卖怎么还不来',
  '夜宵是我的命',
  '别熬夜了朋友',
  '想你想你想你',
  '你笑起来真甜',
  '世界属于吃货',
  '咸鱼也要翻身',
  '摸鱼才是艺术',
  '奶茶不能停',
  '睡觉是头等事',
  '明天再说吧',
  '天塌了先吃饭',
  '你怎么这么坏',
  '谁还不是宝宝',
  '快乐最重要',
  '别卷了行吗',
  '好好活着就行',
  '爱你三千遍',
  '我实在太难了',
  '干饭人干饭魂',
  '打工人打工魂',
  '我真的会谢',
  '小丑竟是我自己',
];

/** 标点牌池（每局随机带 1-2 张） */
export const PUNCT_POOL: string[] = ['，', '。', '！', '？'];

let seq = 0;
const cid = (): string => `c${Date.now().toString(36)}-${(seq++).toString(36)}`;

export interface RoundDeal {
  /** 发到手里 的牌（洗过） */
  cards: CardItem[];
  /** 本局来源句（判定基准 + 离线判定用） */
  targets: string[];
}

/** 发一局牌：抽 2 句源句（首句限短、两句总字数 ≤ 9——保证每局至少组出 2 句原话），
 *  拆成单字牌 + 1-2 张标点牌，洗匀 */
export function dealRound(): RoundDeal {
  const pool = [...SENTENCE_BANK];
  const targets: string[] = [];
  let total = 0;
  // 第一句：从 ≤5 字的短句里抽（给第二句留空间）
  const shortPool = pool.filter((s) => s.length <= 5);
  if (shortPool.length > 0) {
    const s = shortPool[Math.floor(Math.random() * shortPool.length)];
    targets.push(s);
    total = s.length;
    pool.splice(pool.indexOf(s), 1);
  }
  // 第二句：补到总字数 ≤ 9
  while (pool.length) {
    const i = Math.floor(Math.random() * pool.length);
    const s = pool[i];
    if (total + s.length <= 9) {
      pool.splice(i, 1);
      targets.push(s);
      total += s.length;
      break;
    }
    pool.splice(i, 1);
  }
  const cards: CardItem[] = [];
  for (const t of targets) {
    for (const ch of t) cards.push({ id: cid(), ch, type: 'word' });
  }
  const punctCount = 1 + (Math.random() < 0.5 ? 1 : 0);
  for (let i = 0; i < punctCount; i++) {
    cards.push({ id: cid(), ch: PUNCT_POOL[Math.floor(Math.random() * PUNCT_POOL.length)], type: 'punct' });
  }
  // 洗牌
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return { cards, targets };
}

/** 出牌区的牌拼成句（按当前排列顺序） */
export function joinSentence(line: CardItem[]): string {
  return line.map((c) => c.ch).join('');
}

/** 离线判定：拼出的句 = 源句（去标点比对）即通顺 */
export function wcJudgeOffline(sentence: string, targets: string[]): boolean {
  const s = sentence.replace(/[，。！？,.!?、\s]/g, '');
  if (s.length < 2) return false;
  return targets.some((t) => t.replace(/[，。！？,.!?、\s]/g, '') === s);
}

/** LLM 判定的 system 提示（只回答 赞成 / 反对） */
export function wcJudgeSystem(sentence: string): string {
  return [
    `你是「词卡组句」游戏的裁判。玩家用词卡拼出了一句话，你判断这句话是否通顺（语法自然、语义说得通、像一句正常中文），只输出「赞成」或「反对」两个字，绝不输出任何其他内容。`,
    ``,
    `玩家拼的句子：「${sentence}」`,
  ].join('\n');
}

/** LLM 回答解析：赞成/反对；解析失败返回 null（走离线判定） */
export function wcParseVerdict(text: string): boolean | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  if (/赞成|通顺|成立|可以|好/.test(t)) return true;
  if (/反对|不通顺|不成立|不行|差/.test(t)) return false;
  return null;
}

/** 通过一句的得分：基础 10 + 每字 2 */
export function wcSentenceScore(sentence: string): number {
  const n = sentence.replace(/[，。！？,.!?、\s]/g, '').length;
  return 10 + n * 2;
}

import { soupAiReady } from './turtlesoup';

/** AI 裁判可用性（与海龟汤同源：settings 里配了 API 且近期没挂） */
export function wcAiReady(): boolean {
  try {
    return soupAiReady();
  } catch {
    return false;
  }
}
