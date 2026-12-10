'use client';

import { useSyncExternalStore } from 'react';
import { useMusic } from '@/lib/ios/music-store';
import { getImmersive } from '@/lib/ios/immersive-store';
import { getBatterySnapshot } from '@/lib/ios/battery';

/**
 * v4.9.16 机主令「场景联动状态机」：
 *
 * 【原理】
 *  □ 全局维护 UserState 枚举：IDLE / MUSIC / TYPING / READING / NAVI / CHARGING / NIGHT / LOWBATTERY
 *  □ 各场景只做一件事：往状态机上报状态（打字监听 / 音乐播放 / 阅读沉浸 / 电量时钟）
 *  □ 桌宠渲染层只订阅状态机：状态变化 → 播对应的「场景动画」+ 场景小道具
 *  □ 优先级：TYPING > MUSIC > READING > CHARGING > LOWBATTERY > NIGHT > IDLE
 *    （同时听歌又打字时 → 桌宠显示打字但保留耳机；插电用手机时 → 照常陪你，
 *    充电线道具保留叠加；只有闲下来才趴线上睡 zZZ——道具可叠加是核心原则）
 *
 * 【各场景检测】（本机浏览器模拟 Android 对应能力）
 *  · TYPING：全局 keydown（输入框聚焦且按键为可打印/退格/回车）→ 最近 2.2s 内有击键 = 打字中；
 *    打字速率（近 10s 击键数）驱动「敲键盘速度跟你的打字速度联动」
 *  · MUSIC：useMusic.playing（模拟 MediaSession 的播放状态）+ 当前歌名
 *    （气泡「♪ 正和你在听：《歌名》」；暂停 → 摘耳机）
 *  · READING：阅读 App 沉浸模式（等价「进入阅读界面 → READING」，翻页对齐阅读节奏）
 *  · CHARGING / LOWBATTERY：Battery Status API（charging = 躺在充电线上睡觉，充满醒来挥手；
 *    level < 20% 且未充电 = 着急举「省电!」牌跳脚催充电）
 *  · NIGHT：真实时钟 23:00–05:00（还在用手机 → 打哈欠冒 zZZ）
 *
 * 检测源全部模块内自启动（首个订阅者出现时启动一次；打字 keydown + 400ms 心跳统一裁决），
 * 不依赖任何 React 组件挂载——桌宠所有球（工具球/语音球/浏览器球/悬浮助手预览）共享同一份状态。
 */

export type UserScenario =
  | 'idle'
  | 'music'
  | 'typing'
  | 'reading'
  | 'navi'
  | 'charging'
  | 'night'
  | 'lowbattery';

export interface UserScenarioState {
  /** 生效场景（已按优先级裁决） */
  scenario: UserScenario;
  /** 音乐还在播（道具叠加：打字时也保留耳机） */
  musicOn: boolean;
  /** 当前歌名（听歌气泡用；未播放为 ''） */
  musicTitle: string;
  /** 正在充电 */
  charging: boolean;
  /** 电量 0-100（Battery API 不可用时 null） */
  battery: number | null;
  /** 打字速率：近 10s 击键数（0 = 无；驱动敲键盘动画快慢） */
  typingRate: number;
  /** 场景切换时间戳（起手台词/入场上效用） */
  since: number;
}

const initial: UserScenarioState = {
  scenario: 'idle',
  musicOn: false,
  musicTitle: '',
  charging: false,
  battery: null,
  typingRate: 0,
  since: Date.now(),
};

// ---------------- 模块级状态（外部系统，所有球共享一份） ----------------

let state: UserScenarioState = initial;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* 订阅者异常不影响其他订阅者 */
    }
  }
}

// ---------------- 打字检测（全局 keydown） ----------------

/** 打字判定窗口：最近一次击键距今 2.2s 内 = 打字中（停止输入 2s → 伸懒腰） */
const TYPING_WINDOW_MS = 2200;
/** 打字速率统计窗口 */
const RATE_WINDOW_MS = 10_000;
let keystrokes: number[] = [];
let keyListenerOn = false;

function isEditable(t: EventTarget | null): boolean {
  if (!t || !(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || t.isContentEditable;
}

function startKeyListener(): void {
  if (keyListenerOn || typeof document === 'undefined') return;
  keyListenerOn = true;
  document.addEventListener(
    'keydown',
    (e) => {
      if (!isEditable(e.target)) return;
      // 可打印键 / 退格 / 回车 / 输入法上屏 = 真打字（Shift/Ctrl 等修饰键不算）
      // e.key 在部分移动端/输入法事件中可能为 undefined，先取安全副本
      const key = typeof e.key === 'string' ? e.key : '';
      if (key.length === 1 || key === 'Backspace' || key === 'Enter' || key === 'Process') {
        keystrokes.push(Date.now());
        if (keystrokes.length > 200) keystrokes = keystrokes.slice(-160);
        tickerDirty = true;
        // 击键即时上线（打字开始 0 延迟进入 TYPING——桌宠立刻陪你一起敲）
        resolveNow();
      }
    },
    true,
  );
}

function typingActive(): boolean {
  const now = Date.now();
  return keystrokes.some((t) => now - t < TYPING_WINDOW_MS);
}

function typingRateNow(): number {
  const now = Date.now();
  keystrokes = keystrokes.filter((t) => now - t < RATE_WINDOW_MS);
  return keystrokes.length;
}

// ---------------- 400ms 心跳：统一裁决所有检测源 ----------------

let tickerOn = false;
let tickerDirty = false;

function startTicker(): void {
  if (tickerOn || typeof window === 'undefined') return;
  tickerOn = true;
  window.setInterval(() => {
    resolveNow();
  }, 400);
}

/** 现场裁决：读所有检测源快照 → 优先级合并 → 有变化才广播 */
function resolveNow(): void {
  startKeyListener();
  const typing = typingActive();
  const rate = typingRateNow();
  const bat = getBatterySnapshot();
  const battery = bat ? Math.round(bat.level) : null;
  const charging = bat?.charging === true;
  const hour = new Date().getHours();
  const music = useMusic.getState();
  const musicPlaying = music.playing;
  const musicTitle = music.current?.name ?? '';
  const reading = getImmersive();

  const lowBattery = battery != null && battery < 20 && !charging;
  const night = hour >= 23 || hour < 5;
  // v4.9.16 优先级（道具可叠加）：打字 > 听歌 > 阅读 > 充电睡觉 > 低电着急 > 深夜困 > 空闲。
  //  充电不再是最高优先——插着电用手机（很常见）时，打字/听歌/阅读照常触发（宠物醒来陪你玩，
  //  充电线道具保留叠加）；只有闲下来才趴到充电线上睡 zZZ。低电/深夜同理垫底。
  let scenario: UserScenario = 'idle';
  if (typing) scenario = 'typing';
  else if (musicPlaying) scenario = 'music';
  else if (reading) scenario = 'reading';
  else if (charging) scenario = 'charging';
  else if (lowBattery) scenario = 'lowbattery';
  else if (night) scenario = 'night';

  const scenarioChanged = scenario !== state.scenario;
  if (
    scenarioChanged ||
    musicPlaying !== state.musicOn ||
    musicTitle !== state.musicTitle ||
    charging !== state.charging ||
    battery !== state.battery ||
    Math.abs(rate - state.typingRate) > 3
  ) {
    state = {
      scenario,
      musicOn: musicPlaying,
      musicTitle,
      charging,
      battery,
      typingRate: rate,
      since: scenarioChanged || musicPlaying !== state.musicOn ? Date.now() : state.since,
    };
    emit();
  } else {
    state = { ...state, typingRate: rate };
  }
  tickerDirty = false;
}

function getSnapshot(): UserScenarioState {
  return state;
}

function getServerSnapshot(): UserScenarioState {
  return initial;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  startKeyListener();
  startTicker();
  // 订阅即拍一次（首帧拿到当前场景，而非等 400ms 心跳）
  resolveNow();
  return () => {
    listeners.delete(cb);
  };
}

/** 桌宠渲染层订阅：场景变化 → 播对应「场景动画」+ 场景小道具 */
export function useUserScenario(): UserScenarioState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** 非组件环境读取（提示/台词现场读取用） */
export function getUserScenario(): UserScenarioState {
  return state;
}
