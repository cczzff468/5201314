/**
 * 「AI 说话」总开关 + 「游戏音效」总开关的存储逻辑（v4.9.126 机主令「游戏设置里添加一个 AI 说话开关」）。
 * bun 没有 DOM，这里给 window.localStorage 装一个内存垫片再动态 import。
 * 跑法：bun test tests/games/ai-talk-switch.test.ts
 */
import { describe, test, expect, beforeAll, beforeEach } from 'bun:test';

type Store = Map<string, string>;
let store: Store = new Map();
const events: Array<{ type: string; detail: unknown }> = [];

beforeAll(() => {
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
    },
    dispatchEvent: (e: { type: string; detail: unknown }) => { events.push({ type: e.type, detail: e.detail }); return true; },
  };
});

beforeEach(() => { store = new Map(); events.length = 0; });

describe('AI 说话总开关（默认开）', () => {
  test('默认开；关了读到 false；再开回到 true', async () => {
    const rec = await import('../../src/lib/games/records');
    expect(rec.gameAiTalkOn()).toBe(true);
    rec.setGameAiTalk(false);
    expect(store.get('game-ai-talk')).toBe('0');
    expect(rec.gameAiTalkOn()).toBe(false);
    rec.setGameAiTalk(true);
    expect(rec.gameAiTalkOn()).toBe(true);
    expect(events.some((e) => e.type === 'game-ai-talk-changed' && e.detail === false)).toBe(true);
  });
  test('游戏音效总开关同一套存储口径', async () => {
    const rec = await import('../../src/lib/games/records');
    expect(rec.gameSoundAllOn()).toBe(true);
    rec.setGameSoundAll(false);
    expect(rec.gameSoundAllOn()).toBe(false);
    expect(store.get('game-sound-all')).toBe('0');
  });
  test('localStorage 抛异常（隐私模式）时按「开」处理、不崩', async () => {
    const rec = await import('../../src/lib/games/records');
    const win = (globalThis as unknown as { window: { localStorage: { getItem: (k: string) => string | null } } }).window;
    const orig = win.localStorage.getItem;
    win.localStorage.getItem = () => { throw new Error('denied'); };
    try {
      expect(rec.gameAiTalkOn()).toBe(true);
      expect(rec.gameSoundAllOn()).toBe(true);
    } finally {
      win.localStorage.getItem = orig;
    }
  });
});
