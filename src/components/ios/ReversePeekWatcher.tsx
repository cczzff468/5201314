'use client';

/**
 * 反向查手机 + 小号 全局调度（v4.9.104 / v4.9.106）：
 * - runReversePeekTick：机主（AI 恋人）按人设/心情/时机主动发起「想查看你的手机」请求；
 * - runAltAccountTick（v4.9.106）：机主的「小号暗牌」——被删/被拉黑断联后用小号加回、
 *   吃醋/怀疑时用小号试探（lib/ios/alt-account.ts，与反向查机同频但守卫独立）。
 * 首跳 45s，之后每 75s~135s（抖动）tick 一次；真正的守卫（深夜静默/通话中/锁屏/冷却/
 * 每日上限）与 LLM 决策全在两个 lib 里（本组件零 UI）。
 * 挂载时顺带武装 window.__reversePeekTick / window.__altAccountTick 调试口
 * （e2e 确定性触发；先例 window.__appUpdate）。
 */

import { useEffect } from 'react';
import { runReversePeekTick, armReversePeekDebug } from '@/lib/ios/reverse-peek';
import { runAltAccountTick, armAltAccountDebug } from '@/lib/ios/alt-account';

/** 首跳延迟（避开开机风暴：IndexedDB 注水/其他调度器挂载） */
const FIRST_DELAY_MS = 45_000;
/** tick 间隔（加抖动，避免与其他调度器同频共振） */
const TICK_MS = 75_000;
const JITTER_MS = 60_000;

let owned = false;

export default function ReversePeekWatcher() {
  useEffect(() => {
    if (owned) return;
    owned = true;
    armReversePeekDebug();
    armAltAccountDebug();
    let timer: number | null = null;
    const schedule = (delay: number): void => {
      timer = window.setTimeout(() => {
        void runReversePeekTick();
        void runAltAccountTick();
        schedule(TICK_MS + Math.floor(Math.random() * JITTER_MS));
      }, delay);
    };
    schedule(FIRST_DELAY_MS);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      owned = false;
    };
  }, []);
  return null;
}
