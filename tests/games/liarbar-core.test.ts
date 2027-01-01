/**
 * 骗子酒馆规则层单测（v4.9.126 机主令「自动化测试」）：出牌 / 过 / 质疑 / 开枪 / 重发 / 排名 / 离场 + 随机整局。
 * 跑法：bun test tests/games/liarbar-core.test.ts
 */
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import {
  LB_HAND_SIZE, lbAlive, lbChallenge, lbInit, lbIsTruth, lbLeave, lbNextAlive, lbParseDecision, lbPass, lbPlay, lbPull, lbRanking, lbWinner,
  type LbCard, type LbState,
} from '../../src/lib/games/liarbar-core';
import { seedRandom } from './_helpers';

let restore: () => void = () => undefined;
beforeEach(() => { restore = seedRandom(5); });
afterEach(() => restore());

const st3 = (): LbState => lbInit(['a', 'b', 'c']);
/** 把手牌摆成指定样子 */
const setHand = (st: LbState, id: string, hand: LbCard[]): void => { st.hands[id] = [...hand]; };

describe('开局 / 出牌 / 过', () => {
  test('每人 5 张、指定牌是 J/Q/K 之一、左轮子弹位 0~5', () => {
    const st = st3();
    for (const id of st.order) {
      expect(st.hands[id].length).toBe(LB_HAND_SIZE);
      expect(st.guns[id].bullet).toBeGreaterThanOrEqual(0);
      expect(st.guns[id].bullet).toBeLessThanOrEqual(5);
    }
    expect(['J', 'Q', 'K']).toContain(st.claim);
    expect(st.phase).toBe('playing');
    expect(st.turnRowId).toBe('a');
  });
  test('真牌 = 指定牌或王', () => {
    expect(lbIsTruth('Q', 'Q')).toBe(true);
    expect(lbIsTruth('R', 'Q')).toBe(true);
    expect(lbIsTruth('J', 'Q')).toBe(false);
  });
  test('AI 决策文本解析（v4.9.126）：认得否定与啰嗦说法，看不懂给 null', () => {
    expect(lbParseDecision('质疑', 3)).toBe('challenge');
    expect(lbParseDecision('我选择质疑', 3)).toBe('challenge');
    expect(lbParseDecision('不信！', 3)).toBe('challenge');
    expect(lbParseDecision('出牌', 3)).toBe('play');
    expect(lbParseDecision('扣两张', 3)).toBe('play');
    expect(lbParseDecision('过', 0)).toBe('pass');
    expect(lbParseDecision('过', 3)).toBeNull(); // 手牌没空不许过 → 交给兜底
    expect(lbParseDecision('我不质疑，出牌', 3)).toBe('play'); // 旧版会误判成质疑
    expect(lbParseDecision('不过，先出牌。', 3)).toBe('play');
    expect(lbParseDecision('出牌。不过下次我要质疑', 3)).toBe('play'); // 只看第一句
    expect(lbParseDecision('先看看情况再说', 3)).toBeNull();
    expect(lbParseDecision('', 3)).toBeNull();
    expect(lbParseDecision('"质疑"', 2)).toBe('challenge');
  });
  test('出牌：不是你的回合 / 不在手里 / 超 3 张 → 拒绝', () => {
    const st = st3();
    setHand(st, 'a', ['J', 'Q', 'K', 'R', 'J']);
    expect(lbPlay(st, 'b', ['J']).ok).toBe(false);
    expect(lbPlay(st, 'a', ['K', 'K']).ok).toBe(false); // 只有一张 K
    expect(lbPlay(st, 'a', []).ok).toBe(false);
    expect(lbPlay(st, 'a', ['J', 'J', 'Q', 'K']).ok).toBe(false);
  });
  test('出牌扣手牌、牌堆计数、轮到下一位活人', () => {
    const st = st3();
    setHand(st, 'a', ['J', 'Q', 'K', 'R', 'J']);
    const r = lbPlay(st, 'a', ['J', 'J']);
    expect(r.ok).toBe(true);
    expect(st.hands.a).toEqual(['Q', 'K', 'R']);
    expect(st.pileCount).toBe(2);
    expect(st.lastCards).toEqual(['J', 'J']);
    expect(st.lastRowId).toBe('a');
    expect(st.turnRowId).toBe('b');
    // 跳过出局的人
    st.out.push('b');
    expect(lbNextAlive(st, 'a')).toBe('c');
    expect(lbAlive(st)).toEqual(['a', 'c']);
  });
  test('有手牌不能过；手空才能过；活人各过一轮 → 重新发牌换新一轮', () => {
    const st = st3();
    expect(lbPass(st, 'a').ok).toBe(false);
    setHand(st, 'a', []);
    expect(lbPass(st, 'a').ok).toBe(true);
    expect(st.turnRowId).toBe('b');
    setHand(st, 'b', []);
    lbPass(st, 'b');
    setHand(st, 'c', []);
    const r = lbPass(st, 'c');
    expect(r.ok).toBe(true);
    expect(r.sys).toContain('重新发牌');
    expect(st.round).toBe(2);
    for (const id of st.order) expect(st.hands[id].length).toBe(LB_HAND_SIZE);
    expect(st.pileCount).toBe(0);
  });
});

describe('质疑 / 开枪', () => {
  test('没人出过牌不能质疑；不能质疑自己', () => {
    const st = st3();
    expect(lbChallenge(st, 'a').ok).toBe(false);
    setHand(st, 'a', ['J', 'Q', 'K', 'R', 'J']);
    lbPlay(st, 'a', ['J']);
    st.turnRowId = 'a';
    expect(lbChallenge(st, 'a').ok).toBe(false);
  });
  test('有假牌 → 出牌者开枪；全是真牌 → 质疑者开枪；质疑统计入账', () => {
    const st = st3();
    st.claim = 'K';
    setHand(st, 'a', ['J', 'Q', 'K', 'R', 'J']);
    lbPlay(st, 'a', ['J', 'J']); // 撒谎（J 不是 K）
    let r = lbChallenge(st, 'b');
    expect(r.ok).toBe(true);
    expect(st.phase).toBe('roulette');
    expect(st.roulette?.loserRowId).toBe('a');
    expect(st.reveal?.lied).toBe(true);
    expect(st.stats.b.made).toBe(1);
    expect(st.stats.b.caught).toBe(1);
    // 第二局：真牌（K 或王）
    const st2 = st3();
    st2.claim = 'K';
    setHand(st2, 'a', ['K', 'R', 'Q', 'J', 'J']);
    lbPlay(st2, 'a', ['K', 'R']);
    r = lbChallenge(st2, 'b');
    expect(r.ok).toBe(true);
    expect(st2.roulette?.loserRowId).toBe('b');
    expect(st2.reveal?.lied).toBe(false);
    expect(st2.stats.b.caught).toBe(0);
  });
  test('开枪：不是开枪阶段 / 不是本人 → 拒绝；子弹在这一膛 → 中弹出局；只剩一人 → 终局', () => {
    const st = lbInit(['a', 'b']);
    expect(lbPull(st, 'a').ok).toBe(false);
    st.claim = 'K';
    setHand(st, 'a', ['J', 'J', 'Q', 'Q', 'K']);
    lbPlay(st, 'a', ['J']);
    lbChallenge(st, 'b');
    expect(lbPull(st, 'b').ok).toBe(false); // 输家是 a
    st.guns.a.chamber = 2;
    st.guns.a.bullet = 2; // 这一膛有子弹
    const r = lbPull(st, 'a');
    expect(r.ok).toBe(true);
    expect(r.fired).toBe(true);
    expect(st.out).toEqual(['a']);
    expect(st.phase).toBe('over');
    expect(lbWinner(st)).toBe('b');
    expect(lbRanking(st, (id) => id.toUpperCase())[0]).toMatchObject({ rowId: 'b', name: 'B', rank: 1 });
  });
  test('空仓 → 枪膛前进，新一轮从对决赢家说起', () => {
    const st = st3();
    st.claim = 'K';
    setHand(st, 'a', ['J', 'J', 'Q', 'Q', 'K']);
    lbPlay(st, 'a', ['J']);
    lbChallenge(st, 'b'); // 有假牌 → a 开枪
    st.guns.a.bullet = 5;
    st.guns.a.chamber = 0;
    const r = lbPull(st, 'a');
    expect(r.ok).toBe(true);
    expect(r.fired).toBe(false);
    expect(r.chamberNo).toBe(1);
    expect(st.guns.a.chamber).toBe(1);
    expect(st.out).toEqual([]);
    expect(st.phase).toBe('playing');
    expect(st.round).toBe(2);
    expect(st.turnRowId).toBe('b'); // 质疑者赢 → 从 TA 说起
    for (const id of st.order) expect(st.hands[id].length).toBe(LB_HAND_SIZE);
  });
  test('离场记出局；只剩一人 → 收局', () => {
    const st = st3();
    const r1 = lbLeave(st, 'c');
    expect(r1.ended).toBe(false);
    expect(st.out).toEqual(['c']);
    const r2 = lbLeave(st, 'b');
    expect(r2.ended).toBe(true);
    expect(lbWinner(st)).toBe('a');
  });
});

describe('整局随机对局', () => {
  test('看门狗代走 + 随机质疑：多人局能在有限步内打到终局', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const undo = seedRandom(seed * 37);
      const st = lbInit(['a', 'b', 'c', 'd']);
      let steps = 0;
      while (st.phase !== 'over' && steps < 20000) {
        if (st.phase === 'roulette' && st.roulette) {
          lbPull(st, st.roulette.loserRowId);
        } else if (st.phase === 'playing') {
          const cur = st.turnRowId;
          const hand = st.hands[cur] ?? [];
          if (st.lastRowId && Math.random() < 0.25) lbChallenge(st, cur);
          else if (hand.length === 0) lbPass(st, cur);
          else {
            const n = 1 + Math.floor(Math.random() * Math.min(3, hand.length));
            lbPlay(st, cur, hand.slice(0, n));
          }
        }
        steps += 1;
        expect(st.hands.a === undefined || st.hands.a.length <= LB_HAND_SIZE).toBe(true);
      }
      undo();
      expect(st.phase).toBe('over');
      expect(st.out.length).toBe(3);
      expect(lbWinner(st)).not.toBeNull();
    }
  });
});
