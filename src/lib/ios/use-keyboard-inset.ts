'use client';

/**
 * 底部弹层键盘避让（v3.7 机主令「输入文字的时候输入框被挡住」根修）：
 * 移动端软键盘弹起时 fixed 底部弹层会被键盘盖住（visual viewport 缩小但布局视口不变）。
 * 监听 window.visualViewport 的 resize/scroll，实时返回键盘高度（px）——
 * 弹层容器把它加到 padding-bottom 上即可抬到键盘上方；桌面端/无 visualViewport 返回 0。
 */
import { useSyncExternalStore } from 'react';

function subscribe(cb: () => void): () => void {
  if (typeof window === 'undefined' || !window.visualViewport) return () => {};
  const vv = window.visualViewport;
  vv.addEventListener('resize', cb);
  vv.addEventListener('scroll', cb);
  window.addEventListener('orientationchange', cb);
  return () => {
    vv.removeEventListener('resize', cb);
    vv.removeEventListener('scroll', cb);
    window.removeEventListener('orientationchange', cb);
  };
}

let cached = 0;

function getSnapshot(): number {
  if (typeof window === 'undefined' || !window.visualViewport) return 0;
  const vv = window.visualViewport;
  const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  if (inset !== cached) cached = inset;
  return cached;
}

/** 当前软键盘占用的视口高度（px；无键盘/桌面端 = 0）。useSyncExternalStore 订阅，输入法弹收实时更新 */
export function useKeyboardInset(): number {
  return useSyncExternalStore(subscribe, getSnapshot, () => 0);
}
