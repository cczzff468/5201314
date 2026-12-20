'use client';

/**
 * 反向查手机全局调度（v4.9.104）：机主（AI 恋人）按人设/心情/时机主动发起
 * 「想查看你的手机」请求——首跳 45s，之后每 75s~135s（抖动）tick 一次；
 * 真正的守卫（深夜静默/通话中/锁屏/冷却/每日上限）与 LLM 决策全在
 * lib/ios/reverse-peek.ts 的 runReversePeekTick（本组件零 UI）。
 * 挂载时顺带武装 window.__reversePeekTick 调试口（e2e 确定性触发；先例 window.__appUpdate）。
 */

import { useEffect } from 'react';
import { runReversePeekTick, armReversePeekDebug } from '@/lib/ios/reverse-peek';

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
    let timer: number | null = null;
    const schedule = (delay: number): void => {
      timer = window.setTimeout(() => {
        void runReversePeekTick();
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
