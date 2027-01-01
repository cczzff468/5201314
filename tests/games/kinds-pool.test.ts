/**
 * 匹配人数规则 + 路人池单测（v4.9.126 机主令「自动化测试」；覆盖 v4.9.118/119 的改动不回退）。
 * 跑法：bun test tests/games/kinds-pool.test.ts
 */
import { describe, test, expect } from 'bun:test';
import {
  MATCH_CUSTOM_MAX, MATCH_SIZE_PRESETS, MATCH_SIZE_MIN, GAME_KIND_META, GAME_KINDS, matchSizeMax, matchSizeMin, normalizeMatchSize,
} from '../../src/lib/games/game-kinds';
import {
  STRANGER_PROFILES, THEMED_STRANGER_POOLS, pickStrangers, pickStrangersFor, strangerAvatarFor, themedStrangerPool,
} from '../../src/lib/games/stranger-pool';

describe('匹配人数（v4.9.118 可选人数 / v4.9.119 卧底最低 3 人）', () => {
  test('档位 2~6，自定义上限 12，下限 2', () => {
    expect(MATCH_SIZE_PRESETS).toEqual([2, 3, 4, 5, 6]);
    expect(MATCH_CUSTOM_MAX).toBe(12);
    expect(MATCH_SIZE_MIN).toBe(2);
  });
  test('谁是卧底最低 3 人，其余 2 人', () => {
    expect(matchSizeMin('undercover')).toBe(3);
    for (const k of ['liarbar', 'monopoly', 'aeroplane', 'drawguess'] as const) expect(matchSizeMin(k)).toBe(2);
  });
  test('各游戏人数上限：飞行棋 4，其余 12', () => {
    expect(matchSizeMax('aeroplane')).toBe(4);
    expect(matchSizeMax('monopoly')).toBe(12);
    expect(matchSizeMax('liarbar')).toBe(12);
    expect(matchSizeMax('undercover')).toBe(12);
    expect(matchSizeMax('drawguess')).toBe(12);
  });
  test('normalizeMatchSize：非数字回落默认、越界夹到范围内、小数取整', () => {
    for (const k of GAME_KINDS) {
      const def = GAME_KIND_META[k].matchSize;
      expect(normalizeMatchSize(k, undefined)).toBe(Math.min(Math.max(def, matchSizeMin(k)), matchSizeMax(k)));
      expect(normalizeMatchSize(k, 1)).toBe(matchSizeMin(k));
      expect(normalizeMatchSize(k, 99)).toBe(matchSizeMax(k));
      expect(normalizeMatchSize(k, 'abc')).toBe(normalizeMatchSize(k, undefined));
      expect(normalizeMatchSize(k, '5')).toBe(Math.min(5, matchSizeMax(k)));
      expect(normalizeMatchSize(k, 4.6)).toBe(Math.min(5, matchSizeMax(k)));
    }
    expect(normalizeMatchSize('undercover', 2)).toBe(3);
    expect(normalizeMatchSize('aeroplane', 9)).toBe(4);
    expect(normalizeMatchSize('unknown-kind', 6)).toBe(2); // 不认识的种类一律回落 2 人
  });
});

describe('路人池（v4.9.119 扩池 + 按游戏主题起名）', () => {
  test('通用池 16 位、名字不重复', () => {
    expect(STRANGER_PROFILES.length).toBe(16);
    expect(new Set(STRANGER_PROFILES.map((p) => p.name)).size).toBe(16);
  });
  test('骗子酒馆 / 大富翁各有 8 位主题路人', () => {
    expect(THEMED_STRANGER_POOLS.liarbar?.length).toBe(8);
    expect(THEMED_STRANGER_POOLS.monopoly?.length).toBe(8);
    expect(themedStrangerPool('monopoly')).toBe(THEMED_STRANGER_POOLS.monopoly);
    expect(themedStrangerPool('undercover')).toBeUndefined();
  });
  test('挑 n 个不重名、不与桌上重名', () => {
    for (let n = 1; n <= 16; n++) {
      const picked = pickStrangers(n, ['阿星']);
      expect(picked.length).toBe(n);
      expect(new Set(picked.map((p) => p.name)).size).toBe(n);
      expect(picked.some((p) => p.name === '阿星')).toBe(false);
    }
  });
  test('12 人桌也补得齐不重名（池子不够时编号后缀）', () => {
    const picked = pickStrangers(20, []);
    expect(picked.length).toBe(20);
    expect(new Set(picked.map((p) => p.name)).size).toBe(20);
  });
  test('按游戏主题分层抽：先主题池，用光再回落通用池', () => {
    for (let seed = 0; seed < 20; seed++) {
      const themedNames = new Set(THEMED_STRANGER_POOLS.monopoly!.map((p) => p.name));
      const five = pickStrangersFor('monopoly', 5, []);
      expect(five.every((p) => themedNames.has(p.name))).toBe(true); // 5 ≤ 8：全是地产商
      const eleven = pickStrangersFor('monopoly', 11, []);
      expect(new Set(eleven.map((p) => p.name)).size).toBe(11);
      expect(eleven.filter((p) => themedNames.has(p.name)).length).toBe(8); // 主题池整池上桌
      const generic = pickStrangersFor('undercover', 5, []);
      expect(generic.every((p) => !themedNames.has(p.name))).toBe(true);
    }
  });
  test('路人头像：同名稳定、纯色圆 data URI', () => {
    const a = strangerAvatarFor('阿星');
    expect(a).toBe(strangerAvatarFor('阿星'));
    expect(a.startsWith('data:image/svg+xml,')).toBe(true);
    expect(decodeURIComponent(a)).toContain('<rect');
  });
});
