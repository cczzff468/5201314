'use client';

/**
 * 感知事件·补充采集器（v6.4「感知事件 + 工具编排」轮 ①）——横竖屏/游戏姿态 + 耳机信号。
 *
 * 职责（纯新增模块，零改动既有文件；挂接点：JealousyWatcher 挂载时调
 * startSenseExtrasEvents()，与 initWebUsageLedger/initAnxietyEvents 同款生命周期）：
 *
 * 一、横竖屏/游戏检测（网页端）
 *   双信号：window.matchMedia('(orientation: landscape)') change + document
 *   fullscreenchange（全屏元素变化）。姿态跳变时读当前前台 App（动态 import
 *   './store' 取 useUI.getState().activeApp → webPkgOfApp 映射真实世界包名），
 *   经 reportSenseEvent('orientation', detail) 记进 app-awareness 事件流
 *   （主控本轮在 app-awareness.ts 新增的统一非 App 事件入口——隐私闸/入流由
 *   该入口统一负责，本模块只管采集与事件口径，绝不自己改事件流）。
 *   事件规则：
 *   - 进入横屏 + 前台是娱乐（webAppOfPkg 命中网页可锁清单，或包名命中游戏关键词
 *     /game|sgame|pubgmhd|yuan?shen|lolm/i）→ 'landscape-game:<pkg>'（横屏游戏/
 *     沉浸娱乐姿态，决策层可换游戏口吻）；
 *   - 进入横屏但前台非娱乐 → 'landscape:<pkg|home>'；
 *   - 主屏（activeApp=null）横屏不上报（桌面上旋转浏览器没有「在玩什么」语义）；
 *   - 回竖屏 → 'portrait'。
 *   防抖：同 detail 30 秒内不重复上报（模块级 Map 记上次时刻）。
 *
 *   姿态近似口径（诚实声明）：网页端没有陀螺仪/加速度计，「横屏」= CSS orientation
 *   媒体查询命中 或 存在全屏元素（手机上全屏看视频/打游戏≈横屏沉浸姿态；桌面端
 *   常驻横屏时，全屏进出是唯一可感知的沉浸信号——进入全屏本身也补一次前台判定，
 *   防抖兜底防刷屏）。
 *
 * 二、耳机拔插（诚实降级）
 *   浏览器没有原生耳机插拔事件（Web Audio 无法可靠区分扬声器/耳机路由；曾评估
 *   visibilitychange hidden→visible 近似「拔耳机后锁屏又点亮」——太玄学，放弃，
 *   本模块最终决定：网页端耳机事件完全不采集）。真机侧经 native-perception 的
 *   nativeGetHeadsetEvents() 轮询（见 pollNativeHeadsetEvents 空壳——非原生/失败
 *   归一为空数组，主控在感知轮询里决定是否接线）。
 *
 * 幂等：startSenseExtrasEvents 模块级 started 标志，重复调用 no-op；SSR 直接 return。
 */

import { webAppOfPkg, webPkgOfApp } from './web-app-lock';
import { reportSenseEvent } from './app-awareness';

/* ---------------- 常量与模块级状态 ---------------- */

/** 游戏包名关键词（王者 sgame / 和平精英 pubgmhd / 原神 yuanshen / LOL 手游 lolm 及带 game 段的游戏包） */
const GAME_PKG_RE = /game|sgame|pubgmhd|yuan?shen|lolm/i;

/** 同 detail 防抖窗：30 秒内不重复上报（旋转抖动/全屏快速进出不刷事件流） */
const DETAIL_DEDUPE_MS = 30_000;

/** 启动标志（幂等：startSenseExtrasEvents 重复调用 no-op） */
let started = false;
/** 上一次姿态判定（true=横屏/沉浸；启动时取当前值不播报，只从跳变起算） */
let lastLandscape = false;
/** dev 强制姿态（null=不干预；__senseExtrasTest.forceLandscape 写） */
let forceLandscape: boolean | null = null;
/** 同 detail 上次上报时刻（防抖） */
const lastReportAt = new Map<string, number>();

/* ---------------- 姿态判定与事件上报 ---------------- */

/** 当前横屏/沉浸姿态（网页近似：orientation 媒体查询命中 或 全屏元素存在；dev 强制值优先） */
function isLandscapeNow(): boolean {
  if (forceLandscape !== null) return forceLandscape;
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(orientation: landscape)').matches) return true;
  } catch {
    /* matchMedia 不可用按竖屏处理 */
  }
  return !!document.fullscreenElement;
}

/** 上报 orientation 事件（过 30 秒同 detail 防抖 → 感知总线统一入口） */
function reportOrientation(detail: string): void {
  const now = Date.now();
  const last = lastReportAt.get(detail) ?? 0;
  if (now - last < DETAIL_DEDUPE_MS) return;
  lastReportAt.set(detail, now);
  try {
    reportSenseEvent('orientation', detail);
  } catch {
    /* 感知总线异常不影响页面交互（采集侧宁丢勿崩） */
  }
}

/**
 * 进入横屏/沉浸：读当前前台 → 判娱乐 → 上报。
 * 主屏（activeApp=null）不上报：主屏/桌面旋转没有「在玩什么」语义。
 */
async function reportLandscapeEnter(): Promise<void> {
  try {
    const { useUI } = await import('./store');
    const active = useUI.getState().activeApp;
    if (!active) return; // 主屏不上报
    const pkg = webPkgOfApp(active);
    // 娱乐判定：网页可锁 App（webAppOfPkg 命中）或包名命中游戏关键词
    const entertain = pkg != null && (webAppOfPkg(pkg) != null || GAME_PKG_RE.test(pkg));
    reportOrientation(entertain ? `landscape-game:${pkg}` : `landscape:${pkg ?? 'home'}`);
  } catch {
    /* store 动态加载失败（极端环境）静默：本轮姿态事件放弃 */
  }
}

/** 姿态信号统一处理：跳变才上报（竖→横走前台判定；横→竖报 portrait） */
function evaluateOrientation(): void {
  const landscape = isLandscapeNow();
  if (landscape === lastLandscape) return;
  lastLandscape = landscape;
  if (!landscape) {
    reportOrientation('portrait');
    return;
  }
  void reportLandscapeEnter();
}

/** fullscreenchange：全屏可能翻转姿态判定（竖→沉浸）；进入全屏本身也重读前台补一次（防抖兜底） */
function onFullscreenChange(): void {
  const entering = !!document.fullscreenElement;
  evaluateOrientation();
  if (entering) void reportLandscapeEnter();
}

/* ---------------- 启动入口（幂等 + SSR 安全） ---------------- */

/**
 * 启动横竖屏/游戏姿态采集（JealousyWatcher 挂载时调用；重复调用 no-op）。
 * 只挂监听不主动播报：启动瞬间的姿态不产生事件，从「跳变」起算。
 */
export function startSenseExtrasEvents(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  lastLandscape = isLandscapeNow();
  try {
    const mq = window.matchMedia('(orientation: landscape)') as MediaQueryList & {
      /** 旧 Safari（<14）回退监听（新浏览器走 addEventListener） */
      addListener?: (cb: (ev?: unknown) => void) => void;
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', evaluateOrientation);
    } else if (typeof mq.addListener === 'function') {
      mq.addListener(evaluateOrientation);
    }
  } catch {
    /* matchMedia 不可用：只剩全屏信号可用 */
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
}

/* ---------------- 耳机事件（真机轮询空壳；网页端不采集） ---------------- */

/**
 * 真机耳机拔插事件轮询（空壳：主控在感知轮询里决定是否接）。
 * 直接调 native-perception 的 nativeGetHeadsetEvents()（非原生/旧 APK 无该方法/桥
 * 失败 → 该函数返回 null → 此处归一为空数组）；空数组=本轮无新事件（有效数据，
 * 非降级）。网页端无耳机通道（诚实降级：调用方按「无耳机信号」处理，绝不编造
 * 插拔事件，见文件头）。
 */
export async function pollNativeHeadsetEvents(): Promise<{ plugged: boolean; at: number }[]> {
  if (typeof window === 'undefined') return [];
  try {
    const { nativeGetHeadsetEvents } = await import('./native-perception');
    const events = await nativeGetHeadsetEvents();
    return events ?? []; // null=降级（含网页端无通道）
  } catch {
    return []; // native-perception 加载失败等极端情况 → 空数组
  }
}

/* ---------------- dev 测试钩子（仅 dev 生效；生产构建零暴露面） ---------------- */

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & {
    __senseExtrasTest?: {
      /** 强制姿态并触发一次跳变判定（true=模拟进入横屏，false=模拟回竖屏；null=清除强制回真实值） */
      forceLandscape: (on: boolean | null) => void;
      /** 当前姿态判定值（含强制值） */
      isLandscapeNow: () => boolean;
    };
  };
  w.__senseExtrasTest = {
    forceLandscape: (on) => {
      if (on === null) {
        forceLandscape = null;
        lastLandscape = isLandscapeNow(); // 回真实姿态不播报
        return;
      }
      forceLandscape = on;
      lastLandscape = !on; // 强制视为「刚跳变」：确保 evaluateOrientation 一定走上报路径
      evaluateOrientation();
    },
    isLandscapeNow: () => isLandscapeNow(),
  };
}
