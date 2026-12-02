// 全局语音悬浮球 · 显隐抑制（v2.6 ClawBot 页专用）：
// ClawBot 页（ClawBoxPage）挂载期间隐藏悬浮球——步骤二的二维码主视觉卡不再被
// 屏幕右缘的悬浮球遮挡（机主截图实测遮挡）；离开页面自动恢复。
// 轻量模块级 pub/sub（刻意不引 React/不进组件树）：设置页写（挂载/卸载），
// 悬浮球组件读（订阅同步）；默认不抑制，同一时刻至多一个 ClawBot 页，无需引用计数。

let suppressed = false;
const listeners = new Set<(v: boolean) => void>();

/** 抑制/恢复悬浮球显示（幂等；值不变时不通知） */
export function setAgentBallSuppressed(v: boolean): void {
  if (suppressed === v) return;
  suppressed = v;
  for (const fn of listeners) {
    try {
      fn(v);
    } catch {
      /* 单个订阅者异常不影响其它订阅者 */
    }
  }
}

/** 当前是否抑制（订阅前的初值读取） */
export function isAgentBallSuppressed(): boolean {
  return suppressed;
}

/** 订阅抑制变化；返回退订函数 */
export function subscribeAgentBallSuppressed(fn: (v: boolean) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
