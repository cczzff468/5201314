/**
 * 大富翁规则层单测（v4.9.126 机主令「加格子的大地图」+「自动化测试」）：
 * 48 格棋盘形状、卡牌目标格按名字引用、买地 / 收租 / 税 / 三连双骰坐牢 / 破产 / 均匀建房 / 经过起点领工资。
 * 跑法：bun test tests/games/monopoly-core.test.ts
 */
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import {
  MONO_BOARD_SIZE, MONO_CHANCE_CARDS, MONO_GROUP_TILES, MONO_JAIL_POS, MONO_GO_JAIL_POS, MONO_PARK_POS, MONO_START_CASH, MONO_TILES,
  monoBuild, monoBuy, monoCanBuild, monoInit, monoNameResolver, monoNetWorth, monoRentOf, monoRoll, monoTile, monoTileIdx,
  type MonoState,
} from '../../src/lib/games/monopoly-core';
import { dieRand, seedRandom } from './_helpers';

monoNameResolver((id) => ({ a: '甲', b: '乙', c: '丙' } as Record<string, string>)[id] ?? id);

let restore: () => void = () => undefined;
beforeEach(() => { restore = seedRandom(11); });
afterEach(() => restore());

const st3 = (): MonoState => monoInit(['a', 'b', 'c']);
/** 掷出指定两颗骰子（队列：第一颗、第二颗；之后回落种子随机——抽卡等仍可复现） */
function roll(st: MonoState, who: string, d1: number, d2: number) {
  const undo = seedRandom(3);
  const q = [dieRand(d1), dieRand(d2)];
  let i = 0;
  Math.random = (): number => (i < q.length ? q[i++] : 0.99); // 队列空后 = 0.99：rnd(n) = n-1（可复现）
  try {
    return monoRoll(st, who);
  } finally {
    undo();
  }
}

describe('48 格大地图的形状', () => {
  test('共 48 格、编号连续', () => {
    expect(MONO_BOARD_SIZE).toBe(48);
    expect(MONO_TILES.length).toBe(48);
    MONO_TILES.forEach((t, i) => expect(t.idx).toBe(i));
  });
  test('四角：起点 0 / 监狱 12 / 免费停车 24 / 进监狱 36', () => {
    expect(MONO_JAIL_POS).toBe(12);
    expect(MONO_PARK_POS).toBe(24);
    expect(MONO_GO_JAIL_POS).toBe(36);
    expect(monoTile(0).kind).toBe('go');
    expect(monoTile(MONO_JAIL_POS).kind).toBe('jail');
    expect(monoTile(MONO_PARK_POS).kind).toBe('park');
    expect(monoTile(MONO_GO_JAIL_POS).kind).toBe('gojail');
    // 13×13 外环：每边 11 格 + 四角
    for (const corner of [0, 12, 24, 36]) expect(corner % 12).toBe(0);
  });
  test('地皮 / 车站 / 公用 / 机会 / 命运 / 税齐全，名字不重复', () => {
    const count = (k: string) => MONO_TILES.filter((t) => t.kind === k).length;
    expect(count('prop')).toBe(24);
    expect(count('station')).toBe(5);
    expect(count('utility')).toBe(3);
    expect(count('chance')).toBe(4);
    expect(count('fortune')).toBe(4);
    expect(count('tax')).toBe(3);
    // 可买 / 可交税的格子名字各不相同（机会 / 命运是同类重复格）
    const named = MONO_TILES.filter((t) => ['prop', 'station', 'utility', 'tax'].includes(t.kind)).map((t) => t.name);
    expect(new Set(named).size).toBe(named.length);
    expect(MONO_TILES.filter((t) => t.name === '机会').every((t) => t.kind === 'chance')).toBe(true);
    expect(MONO_TILES.filter((t) => t.name === '命运').every((t) => t.kind === 'fortune')).toBe(true);
  });
  test('每块地皮有买价 + 6 档租金 + 建房费；9 个色组各 2~3 块且相邻成组', () => {
    for (const t of MONO_TILES) {
      if (t.kind !== 'prop') continue;
      expect(t.price).toBeGreaterThan(0);
      expect(t.rent?.length).toBe(6);
      expect(t.houseCost).toBeGreaterThan(0);
      expect(MONO_GROUP_TILES[t.group!]).toContain(t.idx);
    }
    expect(Object.keys(MONO_GROUP_TILES).sort()).toEqual(['brown', 'darkblue', 'green', 'lightblue', 'orange', 'pink', 'red', 'teal', 'yellow'].sort());
    for (const tiles of Object.values(MONO_GROUP_TILES)) {
      expect(tiles.length).toBeGreaterThanOrEqual(2);
      expect(tiles.length).toBeLessThanOrEqual(3);
      // 同组相邻：只被监狱角（10/11 → 13 中间隔着 12 号角）这种角不算
      // 相邻成组：整组跨度 ≤ 3 格（中间最多夹一个机会 / 命运 / 车站格）
      const span = Math.max(...tiles) - Math.min(...tiles);
      expect(span).toBeLessThanOrEqual(3);
    }
  });
  test('新增：西北组（西安 / 兰州）、电信局、机场、公园、旅游税', () => {
    expect(MONO_GROUP_TILES.teal).toEqual([10, 11]);
    expect(monoTileIdx('西安')).toBe(10);
    expect(monoTile(35)).toMatchObject({ kind: 'utility', name: '电信局' });
    expect(monoTile(47)).toMatchObject({ kind: 'station', name: '机场' });
    expect(monoTile(46)).toMatchObject({ kind: 'park', name: '公园' });
    expect(monoTile(23)).toMatchObject({ kind: 'tax', name: '旅游税', price: 75 });
  });
  test('卡牌目标格按名字引用（青岛挪位不漂移）', () => {
    const c2 = MONO_CHANCE_CARDS.find((c) => c.id === 'c2');
    expect(c2?.kind).toBe('move');
    if (c2?.kind === 'move') {
      expect(c2.to).toBe(monoTileIdx('青岛'));
      expect(monoTile(c2.to).name).toBe('青岛');
      expect(c2.text).toContain(`青岛（${c2.to} 号格）`);
    }
  });
  test('monoTile 负数 / 越界自动绕回', () => {
    expect(monoTile(-1).idx).toBe(47);
    expect(monoTile(48 + 5).idx).toBe(5);
  });
});

describe('开局 / 买地 / 收租 / 税', () => {
  test('每人 1500 起步、在起点、轮到第一位', () => {
    const st = st3();
    for (const id of st.order) {
      expect(st.players[id].cash).toBe(MONO_START_CASH);
      expect(st.players[id].pos).toBe(0);
    }
    expect(st.turnRowId).toBe('a');
    expect(st.phase).toBe('turn');
  });
  test('停在无主地 → 进入买不买 → 买下扣钱', () => {
    const st = st3();
    const r = roll(st, 'a', 3, 3); // 6 → 杭州（6 号）
    expect(r.ok).toBe(true);
    expect(st.players.a.pos).toBe(6);
    expect(st.phase).toBe('buy');
    expect(st.buyTile).toBe(6);
    expect(monoBuy(st, 'a', true).ok).toBe(true);
    expect(st.props['6'].owner).toBe('a');
    expect(st.players.a.cash).toBe(MONO_START_CASH - 100);
    expect(st.phase).toBe('turn');
    expect(st.doubles).toBe(1); // 双骰还能再掷
  });
  test('不买 → 地仍无主，不拍卖', () => {
    const st = st3();
    roll(st, 'a', 3, 3);
    expect(monoBuy(st, 'a', false).ok).toBe(true);
    expect(st.props['6']?.owner ?? '').toBe('');
    expect(st.players.a.cash).toBe(MONO_START_CASH);
  });
  test('踩到别人的地付租；集齐全套基础租翻倍', () => {
    const st = st3();
    roll(st, 'a', 3, 3);
    monoBuy(st, 'a', true);
    // 轮到乙：从 4 号格走 2 步到 6 号（杭州）付租 6
    st.turnRowId = 'b';
    st.players.b.pos = 4;
    st.doubles = 0;
    roll(st, 'b', 1, 1);
    expect(st.players.b.cash).toBe(MONO_START_CASH - 6);
    expect(st.players.a.cash).toBe(MONO_START_CASH - 100 + 6);
    // 甲集齐浙江（6/8/9）后基础租 ×2 = 12
    st.props['8'] = { owner: 'a', houses: 0, mortgaged: false };
    st.props['9'] = { owner: 'a', houses: 0, mortgaged: false };
    expect(monoRentOf(st, 6, 7)).toBe(12);
  });
  test('车站按拥有数 25/50/100/200/300；五座车站全有 = 300', () => {
    const st = st3();
    for (const t of [5, 17, 29, 41, 47]) st.props[String(t)] = { owner: 'a', houses: 0, mortgaged: false };
    expect(monoRentOf(st, 5, 0)).toBe(300);
    st.props['47'].mortgaged = true; // 抵押的车站不计数
    expect(monoRentOf(st, 5, 0)).toBe(200);
    expect(monoRentOf(st, 47, 0)).toBe(0); // 抵押地不收租
  });
  test('公用：一家 ×4，两家及以上 ×10（点数）', () => {
    const st = st3();
    st.props['14'] = { owner: 'a', houses: 0, mortgaged: false };
    expect(monoRentOf(st, 14, 9)).toBe(36);
    st.props['32'] = { owner: 'a', houses: 0, mortgaged: false };
    st.props['35'] = { owner: 'a', houses: 0, mortgaged: false };
    expect(monoRentOf(st, 14, 9)).toBe(90);
  });
  test('停在税格按标价交税', () => {
    const st = st3();
    st.players.a.pos = 2;
    const r = roll(st, 'a', 1, 1); // 2 → 所得税 200
    expect(r.ok).toBe(true);
    expect(st.players.a.pos).toBe(4);
    expect(st.players.a.cash).toBe(MONO_START_CASH - 200);
  });
  test('经过或停在起点领 200', () => {
    const st = st3();
    st.players.a.pos = 44;
    const r = roll(st, 'a', 2, 2); // 4 → 48 = 起点
    expect(r.ok).toBe(true);
    expect(st.players.a.pos).toBe(0);
    expect(st.players.a.cash).toBe(MONO_START_CASH + 200);
    expect(st.flows.some((f) => f.kind === 'go' && f.delta === 200)).toBe(true);
  });
  test('还没轮到你 / 不是你买地 → 拒绝', () => {
    const st = st3();
    expect(monoRoll(st, 'b').ok).toBe(false);
    expect(monoBuy(st, 'a', true).ok).toBe(false);
  });
});

describe('监狱 / 破产 / 建房', () => {
  test('三连双骰 → 进监狱（12 号）；蹲牢时掷出双骰 → 出狱走人', () => {
    const st = st3();
    // 每次随机数都取 0：骰子 1+1（双骰）、命运卡 = 第 0 张（退 200）
    const undo = seedRandom(1);
    Math.random = (): number => 0;
    try {
      const r1 = monoRoll(st, 'a'); // → 2 命运 +200
      const r2 = monoRoll(st, 'a'); // → 4 所得税 -200（双骰不换人）
      const r3 = monoRoll(st, 'a'); // 第三次双骰 → 坐牢
      expect(r1.ok && r2.ok && r3.ok).toBe(true);
      expect(r3.sys).toContain('监狱');
    } finally {
      undo();
    }
    expect(st.turnRowId).toBe('a'); // 坐牢后仍是甲的回合（下一轮掷双骰出狱）
    expect(st.players.a.pos).toBe(MONO_JAIL_POS);
    expect(st.players.a.jailTurns).toBe(1);
    // 甲蹲牢：再掷双骰 → 出狱并走 2 步到 14 发电厂（无主 → 买不买）
    const r = roll(st, 'a', 1, 1);
    expect(r.ok).toBe(true);
    expect(r.sys).toContain('出狱');
    expect(st.players.a.jailTurns).toBe(0);
    expect(st.players.a.pos).toBe(14);
    expect(st.phase).toBe('buy');
  });
  test('蹲牢没掷出双骰 → 继续蹲（本桌口径：还是 TA 的回合，可再掷 / 交 50 / 用卡）；蹲满三轮强制交 50 出狱，出狱后踩地照常付租', () => {
    const st = st3();
    st.players.a.pos = MONO_JAIL_POS;
    st.players.a.jailTurns = 1;
    st.props['14'] = { owner: 'b', houses: 0, mortgaged: false };
    const r = roll(st, 'a', 1, 2); // 非双骰
    expect(r.ok).toBe(true);
    expect(r.sys).toContain('继续蹲');
    expect(st.players.a.jailTurns).toBe(2);
    expect(st.players.a.pos).toBe(MONO_JAIL_POS);
    expect(st.turnRowId).toBe('a'); // 不换人：TA 可以交 50 / 用出狱卡 / 继续掷
    // 乙蹲到第 3 轮还没掷出双骰：强制交 50 出狱，走 3 步踩到甲的地——人已经出狱，租金照付（重庆无房 10）
    const st2 = st3();
    st2.players.b.pos = MONO_JAIL_POS;
    st2.players.b.jailTurns = 3;
    st2.turnRowId = 'b';
    st2.props['15'] = { owner: 'a', houses: 0, mortgaged: false };
    const cash = st2.players.b.cash;
    const r2 = roll(st2, 'b', 1, 2); // 没掷出双骰 → 强制交 50 出狱 → 走 3 步到 15 重庆（甲的地）
    expect(r2.ok).toBe(true);
    expect(r2.sys).toContain('出狱');
    expect(st2.players.b.jailTurns).toBe(0);
    expect(st2.players.b.cash).toBe(cash - 50 - 10);
    expect(st2.players.a.cash).toBe(MONO_START_CASH + 10);
  });
  test('付不起租金 → 自动抵押地皮凑钱 → 付租后活着', () => {
    const st = st3();
    st.props['45'] = { owner: 'b', houses: 0, mortgaged: false }; // 澳门 无房租 50
    st.props['10'] = { owner: 'a', houses: 0, mortgaged: false }; // 西安 抵押价 65
    st.players.a.cash = 10;
    st.players.a.pos = 43;
    const r = roll(st, 'a', 1, 1); // 2 → 45 澳门
    expect(r.ok).toBe(true);
    expect(st.players.a.out).toBe(false);
    expect(st.props['10'].mortgaged).toBe(true);
    expect(st.players.a.cash).toBe(10 + 65 - 50);
    expect(st.players.b.cash).toBe(MONO_START_CASH + 50);
    expect(st.flows.some((f) => f.kind === 'mortgage' && f.delta === 65)).toBe(true);
  });
  test('抵押了也不够 → 破产出局：现金 + 地契归债主', () => {
    const st = st3();
    st.props['44'] = { owner: 'b', houses: 1, mortgaged: false }; // 香港 1 栋房租 175
    st.props['10'] = { owner: 'a', houses: 0, mortgaged: false };
    st.players.a.cash = 10;
    st.players.a.pos = 42;
    const r = roll(st, 'a', 1, 1); // 2 → 44 香港
    expect(r.ok).toBe(true);
    expect(st.players.a.out).toBe(true);
    expect(st.players.a.cash).toBe(0);
    expect(st.props['10'].owner).toBe('b');
    expect(st.props['10'].mortgaged).toBe(true); // 抵押状态跟着地契走，债主要花钱赎回
    expect(st.players.b.cash).toBe(MONO_START_CASH + 75); // 10 现金 + 抵押所得 65
    expect(monoRoll(st, 'a').ok).toBe(false); // 出局后不能再掷骰
  });
  test('集齐全套同色才能建房，且必须均匀', () => {
    const st = st3();
    st.props['6'] = { owner: 'a', houses: 0, mortgaged: false };
    expect(monoCanBuild(st, 'a', 6).ok).toBe(false); // 没集齐
    st.props['8'] = { owner: 'a', houses: 0, mortgaged: false };
    st.props['9'] = { owner: 'a', houses: 0, mortgaged: false };
    expect(monoCanBuild(st, 'a', 6).ok).toBe(true);
    expect(monoBuild(st, 'a', 6).ok).toBe(true);
    expect(st.props['6'].houses).toBe(1);
    expect(st.players.a.cash).toBe(MONO_START_CASH - 50);
    expect(monoCanBuild(st, 'a', 6).ok).toBe(false); // 要先给房少的盖
    expect(monoCanBuild(st, 'a', 8).ok).toBe(true);
    expect(monoRentOf(st, 6, 7)).toBe(30); // 1 栋房 30
    // 同组有抵押地 → 不能建房
    st.props['9'].mortgaged = true;
    expect(monoCanBuild(st, 'a', 8).ok).toBe(false);
  });
  test('净值 = 现金 + 地契原价 + 房成本', () => {
    const st = st3();
    st.props['6'] = { owner: 'a', houses: 2, mortgaged: false };
    st.players.a.cash = 1000;
    expect(monoNetWorth(st, 'a')).toBe(1000 + 100 + 2 * 50);
  });
});
