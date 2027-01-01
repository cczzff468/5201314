/**
 * 飞行棋规则层单测（v4.9.126）：
 * 机主令「飞行棋如果弄了两个棋子，不要两个棋子一起走，让他一个一个走」——核心回归：
 * 同格两架叠子，点哪架走哪架，另一架原地不动；迭子仍当路障。
 * 跑法：bun test tests/games/aeroplane-core.test.ts
 */
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import {
  AP_ENTRANCE, AP_GOAL, AP_PLANES, AP_TRACK, apAbs, apAutoMove, apInit, apLegalMoves, apMove, apNameResolver, apRoll,
  type ApState,
} from '../../src/lib/games/aeroplane-core';
import { seedRandom } from './_helpers';

const NAMES: Record<string, string> = { a: '甲', b: '乙', c: '丙', d: '丁' };
apNameResolver((id) => NAMES[id] ?? id);

const st4 = (): ApState => apInit(['a', 'b', 'c', 'd']);
/** 直接摆到「轮到 rowId、掷出 die、选飞机」阶段 */
function toMove(st: ApState, rowId: string, die: number): void {
  st.turnRowId = rowId;
  st.phase = 'move';
  st.die = die;
  st.sixStreak = die === 6 ? 1 : 0;
  st.legal = apLegalMoves(st, rowId);
}
let restore: () => void = () => undefined;
beforeEach(() => { restore = seedRandom(7); });
afterEach(() => restore());

describe('开局 / 能动的飞机', () => {
  test('每人 4 架全在基地，起始回合是第一位', () => {
    const st = st4();
    for (const id of st.order) {
      expect(st.players[id].planes.length).toBe(AP_PLANES);
      for (const p of st.players[id].planes) expect(p.pos).toBe(-1);
    }
    expect(st.turnRowId).toBe('a');
    expect(st.phase).toBe('roll');
  });
  test('基地里的飞机只有掷 6 才能动；航路上的随时能动', () => {
    const st = st4();
    st.die = 3;
    expect(apLegalMoves(st, 'a')).toEqual([]);
    st.die = 6;
    expect(apLegalMoves(st, 'a')).toEqual([0, 1, 2, 3]);
    st.die = 2;
    st.players.a.planes[2].pos = 10;
    expect(apLegalMoves(st, 'a')).toEqual([2]);
  });
  test('不是自己回合 / 阶段不对不能掷骰', () => {
    const st = st4();
    expect(apRoll(st, 'b').ok).toBe(false);
    st.phase = 'move';
    expect(apRoll(st, 'a').ok).toBe(false);
  });
  test('掷出 6 起飞后还能再掷一次（回合不换人）', () => {
    const st = st4();
    toMove(st, 'a', 6);
    const r = apMove(st, 'a', 2);
    expect(r.ok).toBe(true);
    expect(st.players.a.planes[2].pos).toBe(0);
    expect(st.lastMove?.kind).toBe('takeoff');
    expect(st.phase).toBe('roll');
    expect(st.turnRowId).toBe('a');
  });
});

describe('一个一个走（v4.9.126 机主令）', () => {
  test('同格两架叠子：只走点中的那架，另一架原地不动', () => {
    const st = st4();
    st.players.a.planes[0].pos = 5;
    st.players.a.planes[1].pos = 5;
    toMove(st, 'a', 2);
    const r = apMove(st, 'a', 0);
    expect(r.ok).toBe(true);
    expect(st.players.a.planes[0].pos).toBe(7);
    expect(st.players.a.planes[1].pos).toBe(5);
    expect(st.lastMove?.planes).toEqual([0]);
    // 换成点 1 号：走 1 号，0 号不动（玩家自己选哪架走）
    const st2 = st4();
    st2.players.a.planes[0].pos = 5;
    st2.players.a.planes[1].pos = 5;
    toMove(st2, 'a', 2);
    expect(apMove(st2, 'a', 1).ok).toBe(true);
    expect(st2.players.a.planes[1].pos).toBe(7);
    expect(st2.players.a.planes[0].pos).toBe(5);
  });
  test('四架全叠在一格也只动一架', () => {
    const st = st4();
    st.players.a.planes.forEach((p) => { p.pos = 9; });
    toMove(st, 'a', 2);
    expect(apMove(st, 'a', 3).ok).toBe(true);
    expect(st.players.a.planes.map((p) => p.pos)).toEqual([9, 9, 9, 11]);
  });
});

describe('撞子 / 路障 / 跳跃 / 飞行', () => {
  test('停在落单敌机的格子上：敌机回基地', () => {
    const st = st4();
    st.players.a.planes[0].pos = 5;
    // 丙（红方，起飞点 13）把一架放到全局 7 号格 = 相对 46
    st.players.c.planes[1].pos = (7 - 13 + AP_TRACK) % AP_TRACK;
    toMove(st, 'a', 2);
    expect(apMove(st, 'a', 0).ok).toBe(true);
    expect(st.players.a.planes[0].pos).toBe(7);
    expect(st.players.c.planes[1].pos).toBe(-1);
    expect(st.lastMove?.captured?.length).toBe(1);
  });
  test('敌方迭子是路障：飞不过去，停在迭子上 → 自己回基地', () => {
    const st = st4();
    st.players.a.planes[0].pos = 5;
    const rel = (8 - 26 + AP_TRACK) % AP_TRACK; // 乙（黄方，起飞点 26）两架叠在全局 8 号格
    st.players.b.planes[0].pos = rel;
    st.players.b.planes[1].pos = rel;
    toMove(st, 'a', 3);
    const r = apMove(st, 'a', 0);
    expect(r.ok).toBe(true);
    expect(st.players.a.planes[0].pos).toBe(-1);
    expect(st.lastMove?.kind).toBe('senthome');
    expect(st.players.b.planes[0].pos).toBe(rel); // 迭子毫发无损
  });
  test('落在自己颜色格 → 跳到下一个同色格（+4）', () => {
    const st = st4();
    st.players.a.planes[0].pos = 1;
    toMove(st, 'a', 3);
    expect(apMove(st, 'a', 0).ok).toBe(true);
    expect(st.players.a.planes[0].pos).toBe(8);
    expect(st.lastMove?.kind).toBe('jump');
    expect(st.lastMove?.path).toContain(8);
  });
  test('踩到虚线格 → 沿虚线飞到对面（+12）', () => {
    const st = st4();
    st.players.a.planes[0].pos = 13;
    toMove(st, 'a', 3);
    expect(apMove(st, 'a', 0).ok).toBe(true);
    expect(st.players.a.planes[0].pos).toBe(28);
    expect(st.lastMove?.kind).toBe('fly');
  });
  test('航道里多了往回退（反弹）', () => {
    const st = st4();
    st.players.a.planes[0].pos = 52;
    toMove(st, 'a', 5);
    expect(apMove(st, 'a', 0).ok).toBe(true);
    expect(st.players.a.planes[0].pos).toBe(AP_GOAL * 2 - 57);
    expect(st.lastMove?.kind).toBe('bounce');
  });
  test('恰好走到中心 = 到达；四架全到 = 获胜', () => {
    const st = st4();
    st.players.a.planes.forEach((p, i) => { if (i > 0) { p.done = true; p.pos = AP_GOAL; } });
    st.players.a.planes[0].pos = 52;
    toMove(st, 'a', 3);
    expect(apMove(st, 'a', 0).ok).toBe(true);
    expect(st.players.a.planes[0].done).toBe(true);
    expect(st.lastMove?.kind).toBe('finish');
    expect(st.winner).toBe('a');
    expect(st.phase).toBe('over');
  });
  test('连续三次掷出 6 → 在外的飞机全部回基地并换人', () => {
    const st = st4();
    st.players.a.planes[0].pos = 10;
    st.players.a.planes[1].pos = 12;
    toMove(st, 'a', 6);
    st.sixStreak = 3; // 这是连续第三个 6（apRoll 每掷出 6 就 +1）
    const aliveBefore = st.players.a.planes.filter((p) => p.pos >= 0).length;
    expect(aliveBefore).toBeGreaterThan(0);
    expect(apMove(st, 'a', 1).ok).toBe(true);
    for (const p of st.players.a.planes) expect(p.pos).toBe(-1);
    expect(st.turnRowId).toBe('b');
  });
  test('航道口（48）之前才算航路，之后撞不到人', () => {
    const st = st4();
    st.players.a.planes[0].pos = AP_ENTRANCE - 1;
    toMove(st, 'a', 2);
    expect(apMove(st, 'a', 0).ok).toBe(true);
    expect(st.players.a.planes[0].pos).toBe(AP_ENTRANCE + 1);
  });
});

describe('整局随机对局（看门狗代走）', () => {
  test('多种子都能正常打到有人获胜，位置不越界', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const undo = seedRandom(seed * 101);
      const st = st4();
      let steps = 0;
      while (st.phase !== 'over' && steps < 6000) {
        const r = apAutoMove(st);
        expect(r).not.toBeNull();
        for (const id of st.order) {
          for (const p of st.players[id].planes) {
            expect(p.pos).toBeGreaterThanOrEqual(-1);
            expect(p.pos).toBeLessThanOrEqual(AP_GOAL);
            if (p.done) expect(p.pos).toBe(AP_GOAL);
          }
        }
        steps += 1;
      }
      undo();
      expect(steps).toBeLessThan(6000);
      expect(st.phase).toBe('over');
      expect(st.winner).not.toBeNull();
      const w = st.players[st.winner!];
      expect(w.planes.every((p) => p.done)).toBe(true);
    }
  });
  test('相对位置换算：自己的起飞点就是自己颜色', () => {
    for (let c = 0; c < 4; c++) expect(apAbs(c, 0)).toBe(c * 13);
    expect(apAbs(0, 52)).toBe(0);
  });
});
