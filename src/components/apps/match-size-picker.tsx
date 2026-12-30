'use client';

/**
 * 匹配陌生人 · 人数选择器（v4.9.118 机主令「匹配陌生人也可以选择人数，2.3.4.5.6，或者自定义人数」）。
 *
 * 四款游戏共用：大富翁 / 骗子酒馆 / 你画我猜 / 谁是卧底。
 * - 快捷档 2/3/4/5/6 人（含我）+「自定义」：点自定义展开 −/数字/+ 步进（2 ~ 该游戏上限）；
 * - 选择按游戏记在 localStorage（match-size:<kind>），下次进 App 还是上次的人数；
 * - 两套配色 tone：'paper'=骗子酒馆/大富翁的暖纸硬阴影卡通风，'cartoon'=你画我猜/谁是卧底的
 *   黄色黑描边卡通风（含深色模式）。
 * 人数上限/默认值口径都在 game-kinds 注册表（matchSizeMax / GAME_KIND_META.matchSize）。
 */
import { useCallback, useEffect, useState } from 'react';
import { Minus, Plus, Users } from 'lucide-react';
import { GAME_KIND_META, MATCH_SIZE_PRESETS, MATCH_SIZE_MIN, matchSizeMax, type GameKindId } from '@/lib/games/game-kinds';

type MatchSizeGameKind = Extract<GameKindId, 'drawguess' | 'undercover' | 'liarbar' | 'monopoly'>;

const storageKey = (kind: string): string => `match-size:${kind}`;

/** 某游戏的匹配人数（含持久化）：[当前人数, 设置]；首帧先用注册表默认值，挂载后读本地记忆 */
export function useMatchSize(kind: MatchSizeGameKind): [number, (v: number) => void] {
  const fallback = GAME_KIND_META[kind].matchSize;
  const max = matchSizeMax(kind);
  const [size, setSizeState] = useState<number>(fallback);
  useEffect(() => {
    let stored: number | null = null;
    try { stored = Number(localStorage.getItem(storageKey(kind))); } catch { stored = null; }
    if (stored != null && Number.isFinite(stored) && stored >= MATCH_SIZE_MIN && stored <= max) setSizeState(stored);
  }, [kind, max]);
  const setSize = useCallback((v: number) => {
    const n = Math.max(MATCH_SIZE_MIN, Math.min(max, Math.round(Number(v)) || fallback));
    setSizeState(n);
    try { localStorage.setItem(storageKey(kind), String(n)); } catch { /* 隐私模式等 */ }
  }, [kind, max, fallback]);
  return [size, setSize];
}

export function MatchSizePicker({ kind, value, onChange, tone = 'cartoon', className = '' }: {
  kind: MatchSizeGameKind;
  value: number;
  onChange: (v: number) => void;
  tone?: 'paper' | 'cartoon';
  className?: string;
}) {
  const max = matchSizeMax(kind);
  // 「自定义」是独立编辑态：点「自定义」进入（步进器常驻，减到预设值也不收起），点任一档位才退出
  const [editing, setEditing] = useState(false);
  const custom = editing || !MATCH_SIZE_PRESETS.includes(value);
  const paper = tone === 'paper';
  // 点「自定义」：落到档位外的第一个数（7），上限不足时贴上限
  const customStart = Math.min(max, (MATCH_SIZE_PRESETS[MATCH_SIZE_PRESETS.length - 1] ?? 6) + 1);
  const chipOn = paper
    ? 'border-[#2b2620] bg-[#F5C86E] text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.6)]'
    : 'border-[#1d2b38] bg-gradient-to-b from-[#ffe066] to-[#ffd23f] text-[#22303c] shadow-[0_2px_0_rgba(29,43,56,0.9)] dark:text-[#22303c]';
  const chipOff = paper
    ? 'border-[#C9A96A]/70 bg-white/85 text-[#2b2620]'
    : 'border-[#1d2b38]/25 bg-white/85 text-[#22303c] dark:border-white/20 dark:bg-white/10 dark:text-[#e8eaec]';
  const stepBtn = paper
    ? 'grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2 border-[#2b2620]/25 bg-white text-[#2b2620] shadow-sm active:scale-95 disabled:opacity-30'
    : 'grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[#d5dce1] bg-white text-[#22303c] shadow-sm active:scale-95 disabled:opacity-30 dark:border-white/20 dark:bg-white/10 dark:text-[#e8eaec]';

  return (
    <div className={className} data-testid={`match-size-${kind}`}>
      <div className={`flex items-center gap-1 text-[11.5px] font-bold ${paper ? 'text-[#2b2620]/70' : 'text-[#5b6b78] dark:text-[#a8adb2]'}`}>
        <Users className={`h-3.5 w-3.5 ${paper ? 'text-[#A0522D]' : 'text-[#3a4a56] dark:text-[#a8b4bd]'}`} strokeWidth={2.4} />
        匹配人数
        <span className="opacity-70">（含我）</span>
        <span className={`ml-auto rounded-full px-2 py-[1px] text-[10.5px] font-black ${paper ? 'bg-[#A0522D]/10 text-[#A0522D]' : 'bg-[#ffd23f]/40 text-[#8a6200] dark:text-[#ffd23f]'}`}>{value} 人桌</span>
      </div>
      <div className="no-scrollbar mt-1.5 flex items-center gap-1 overflow-x-auto">
        {MATCH_SIZE_PRESETS.filter((n) => n <= max).map((n) => {
          const on = value === n;
          return (
            <button
              key={n}
              type="button"
              data-testid={`match-size-${kind}-${n}`}
              aria-pressed={on}
              onClick={() => { setEditing(false); onChange(n); }}
              className={`shrink-0 rounded-full border-2 px-2.5 py-1 text-[12px] font-black transition active:scale-95 ${on ? chipOn : chipOff}`}
            >
              {n} 人
            </button>
          );
        })}
        <button
          type="button"
          data-testid={`match-size-${kind}-custom`}
          aria-pressed={custom}
          onClick={() => { if (editing) return; setEditing(true); if (!MATCH_SIZE_PRESETS.includes(value)) return; onChange(customStart); }}
          className={`shrink-0 rounded-full border-2 px-2.5 py-1 text-[12px] font-black transition active:scale-95 ${custom ? chipOn : chipOff}`}
        >
          自定义
        </button>
        {custom && (
          <span className={`flex shrink-0 items-center gap-1.5 rounded-full border-2 px-1.5 py-0.5 ${paper ? 'border-[#2b2620]/20 bg-white/70' : 'border-[#1d2b38]/15 bg-[#f2f3f5] dark:border-white/15 dark:bg-white/8'}`}>
            <button type="button" aria-label="人数减少" data-testid={`match-size-${kind}-minus`} disabled={value <= MATCH_SIZE_MIN} onClick={() => onChange(value - 1)} className={stepBtn}>
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span data-testid={`match-size-${kind}-value`} className={`w-9 text-center text-[14px] font-black tabular-nums ${paper ? 'text-[#2b2620]' : 'text-[#22303c] dark:text-[#e8eaec]'}`}>{value} 人</span>
            <button type="button" aria-label="人数增加" data-testid={`match-size-${kind}-plus`} disabled={value >= max} onClick={() => onChange(value + 1)} className={stepBtn}>
              <Plus className="h-3.5 w-3.5" />
            </button>
          </span>
        )}
      </div>
      <p className={`mt-1 text-[10.5px] font-bold leading-relaxed ${paper ? 'text-[#2b2620]/55' : 'text-[#5b6b78]/90 dark:text-[#a8adb2]'}`}>
        最多 {max} 人 · 选同样人数的玩家才会匹配到一桌 · 15 秒凑不满自动补 AI 路人开局
      </p>
    </div>
  );
}
