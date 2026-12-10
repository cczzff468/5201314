/**
 * v4.5.0 虚拟返回栈（机主令：模拟页面跟随系统导航返回手势/返回键逐级后退——
 * 「聊天设置 → 聊天界面 → 微信主界面 → 主屏幕」）。
 *
 * v149 网页通道重造「history 锁」（机主令「QQ 换主题后点返回会刷新网页 / 浏览器导航返回
 * 会刷新网页，APK 不会」）：不再逐层 pushState（历史条目数与虚拟栈一旦失步，
 * history.back() 可能落到跨文档条目 → 整页刷新）。改为——
 *   - 全站只维持一条哨兵历史条目（初始文档之上）；pushScreen 只入虚拟栈，不碰 history；
 *   - 浏览器导航返回（popstate）→ 弹一层 + 立刻补哨兵：浏览器永远停在同文档顶部，
 *     绝不跨文档导航 → 不刷新、不被甩出网站；
 *   - 页内返回按钮（virtualBack）→ 直接弹栈重渲染，不走路 history——两边解耦永不失步。
 *
 * 三条纪律（机主指定，违者出诡异 bug）：
 *  1. 初始化时用 UA（原生桥）定好两端走哪条通道，运行期不再变：
 *     - APK 原生壳（isNativeShell）→ onVirtualBack 通道：原生 MainActivity.onBackPressed
 *       经 evaluateJavascript 调 window.onVirtualBack()——返回 true = 弹一层虚拟栈（消费），
 *       false = 原生默认行为（再按一次退后台）。原生通道绝不碰 history（防 Capacitor
 *       抢先 goBack）。
 *     - 纯网页 → history 锁（见上）：popstate 只驱动弹栈，永远补哨兵。
 *  2. 所有模拟页面（含弹窗）一律走 pushScreen 入栈，无例外；出栈只用 popScreens
 *     /virtualBack，绝不旁路改状态。
 *  3. 返回只做「弹栈 + 重渲染」，不做其他副作用。
 *
 * 陈旧条目自动跳过：每层 pop() 返回 false = 该层已不存在（被其他途径关闭），
 * 移除后继续弹下一层——栈与 UI 永远收敛一致。
 */

import { useEffect, useRef } from 'react';
import { isNativeShell } from './native-shell';

/** 一层虚拟页面 */
export interface VirtualScreen {
  /** 稳定 id（同 id 在栈中时不再入栈——React 严格模式双跑/重复挂载防重） */
  id: string;
  /** 归属组前缀（如 'app:wechat'——App 以任何途径关闭时 pruneVirtualStack 整组清掉） */
  owner?: string;
  /** 退这一层（重渲染到上一层）。返回 false = 该层已不在（陈旧），自动跳过继续弹。 */
  pop: () => boolean;
}

/** 通道：native=APK 壳（onVirtualBack 由原生调）；web=浏览器（history 锁驱动） */
let channel: 'native' | 'web' | null = null;
/** 虚拟栈（栈顶=最上层页面） */
let stack: VirtualScreen[] = [];
/** web 通道初始化是否已完成（哨兵 + popstate 监听只挂一次） */
let webReady = false;
/** 正在执行弹栈重渲染（pop() 同步窗口内置位；防「返回引发的入栈」递归） */
let popping = false;

declare global {
  interface Window {
    /** 原生 onBackPressed 拦截后经 evaluateJavascript 调用：true=弹一层虚拟栈已消费；false=虚拟栈空（原生走默认行为） */
    onVirtualBack?: () => boolean;
  }
}

/** 补哨兵（history 锁核心）：永远在同文档顶部多压一条哨兵条目——浏览器后退/手势
 *  返回到它下面的同文档条目时 popstate 已驱动弹栈，再补回来，浏览器位置回到顶部。
 *  效果：无论按多少次返回，浏览器永远在同一文档里 → 绝不刷新、绝不离开网站。 */
function rePushSentinel(): void {
  try {
    window.history.pushState({ vback: 'base' }, '');
  } catch {
    /* 忽略 */
  }
}

/** 初始化（幂等）：定通道 + web 通道挂哨兵/监听 + 挂 window.onVirtualBack（原生通道入口）。
 * 由最外层组件（PhoneShell）挂载时调用一次。 */
export function initVirtualBack(): void {
  if (typeof window === 'undefined') return;
  if (channel === null) {
    channel = isNativeShell() ? 'native' : 'web';
  }
  if (channel === 'web' && !webReady) {
    webReady = true;
    try {
      // 栈底哨兵：初始文档之上的唯一历史条目（之后只补不消费）
      rePushSentinel();
      window.addEventListener('popstate', onPopstate);
    } catch {
      webReady = false;
    }
  }
  // 原生通道：onBackPressed → evaluateJavascript("(window.onVirtualBack())") 消费
  window.onVirtualBack = () => popScreens();
  attachDebug();
}

/** web 通道 popstate（浏览器导航返回/手势）：弹一层虚拟栈（陈旧条目自动跳过），
 *  弹完无条件补哨兵——浏览器永远回到同文档顶部，跨文档导航被哨兵吸收（不刷新网页）。 */
function onPopstate(): void {
  popScreens();
  rePushSentinel();
}

/** 入栈（纪律 2 的唯一入口）：进一层模拟页面/弹窗时调用。
 * - 同 id 已在栈中：不重复入（严格模式/重复挂载防重）；
 * - popping 窗口内不入栈：返回重渲染引发的「返回到某页」绝不误入栈；
 * - v149 history 锁：不碰 history（浏览器导航返回与页内返回都在哨兵层解耦消费）。 */
export function pushScreen(id: string, pop: () => boolean, owner?: string): void {
  if (typeof window === 'undefined') return;
  if (popping) return; // 返回链上的重渲染不算新进入
  if (stack.some((s) => s.id === id)) return;
  stack.push({ id, pop, owner });
}

/** 弹栈直到有一层真的退出（陈旧条目自动跳过）。
 * 返回 true=至少退了一层（返回键已消费）；false=栈空（已在主屏，原生走默认/网页补哨兵）。
 * popping 标志保持到下一个宏任务才复位：返回引发的 setState → React 渲染 → effects
 * 整个链路期间「重进某页」的入栈一律跳过（返回链上的重渲染不算新进入）。 */
function popScreens(): boolean {
  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    stack.pop();
    let consumed = false;
    popping = true;
    try {
      consumed = top.pop() !== false;
    } catch {
      consumed = true; // pop 抛错按已消费（绝不让返回键死循环）
    }
    if (consumed) {
      setTimeout(() => {
        popping = false;
      }, 0);
      return true;
    }
    popping = false; // 陈旧条目跳过，继续弹下一层（下一层 pop() 会再置位）
  }
  return false;
}

/** 统一返回入口（页内返回按钮与系统返回键同源——纪律 3：只做弹栈+重渲染）。
 *  v149 history 锁：不再 history.back()（那是「换主题后点返回整页刷新」的根因——
 *  历史条目与虚拟栈失步时 back() 会落到跨文档条目）；直接弹栈，与浏览器导航解耦。 */
export function virtualBack(): void {
  if (typeof window === 'undefined') return;
  popScreens();
}

/** 整组清栈（App 以任何途径关闭/切换/锁屏时）：把该 App 贡献的所有层从栈里移除。
 * （残留 history 记录无害——下次按返回只会弹到哨兵层补回，绝不误退页面。） */
export function pruneVirtualStack(ownerPrefix: string): void {
  if (!ownerPrefix) return;
  stack = stack.filter((s) => !s.owner || !s.owner.startsWith(ownerPrefix));
}

/** 当前虚拟栈深度（调试/自检用） */
export function virtualStackDepth(): number {
  return stack.length;
}

/** v4.5.0 调试接口（生产无害：只在 window 上暴露只读快照） */
export function __vstackDebug(): Record<string, unknown> {
  return {
    channel,
    depth: stack.length,
    ids: stack.map((s) => s.id),
    owners: stack.map((s) => s.owner ?? '-'),
    popping,
    webReady,
  };
}

/** 初始化时挂调试接口（生产保留：只读，无副作用） */
function attachDebug(): void {
  try {
    (window as unknown as Record<string, unknown>).__vstackDebug = __vstackDebug;
  } catch {
    /* 忽略 */
  }
}

// ---------------------------------------------------------------------------
// React 接入助手：布尔开关层（弹窗/浮层页）一行接入
// ---------------------------------------------------------------------------

/**
 * 布尔开关层接入（「模拟弹窗」走 pushScreen 的纪律助手）：
 * active 为 true 时以 key 入栈，弹栈时执行 exit()（幂等重渲染到下一层）。
 * active 为 false 时无动作（v149 history 锁：层不碰 history，哨兵恒在，无残留）。
 *
 * v4.9.0 陈旧跳过：层还在栈里但该浮层已被页内按钮关闭（active=false）时，
 * pop() 返回 false 让弹栈循环自动跳过本层继续弹下一层——「页内返回后按系统返回」
 * 不再多按一次空返回（这正是「返回直接回主界面」类 bug 的根源之一）。
 */
export function useVirtualLayer(active: boolean, key: string, owner: string, exit: () => void): void {
  const activeRef = useRef(active);
  activeRef.current = active;
  const exitRef = useRef(exit);
  exitRef.current = exit;
  useEffect(() => {
    if (!active) return;
    pushScreen(key, () => {
      if (!activeRef.current) return false; // 已被页内按钮关闭 → 陈旧层，跳过
      exitRef.current();
      return true;
    }, owner);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key]);
}
