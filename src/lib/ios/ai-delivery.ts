/**
 * AI 回复逐条投递调度器（收到即投递）：
 * 每条到达时才落盘（IndexedDB/localStorage）+ 弹灵动岛通知 + 语音频率判定，
 * 每条投递后广播 tick，让聊天页把新落盘的消息合并进本地 state。
 *
 * 调度器在模块层运行，与聊天页是否存活无关（退出聊天页/切 App 都继续投递，重进后无缝接上）。
 * 同一会话的批次串行排队（上一批投完才跑下一批），保证多轮/群聊多角色的消息上屏顺序与落盘顺序一致。
 *
 * v4.6.0（机主令「删掉JS定时器队列——出问题的部件整个不存在了，不是修是删」）：
 * 旧版按真人打字节奏逐条停顿（setTimeout 链 450ms~1.4s/条），后台被 Chromium 节流成分钟级，
 * 回前台消息一条一条蹦出来（网页直接全显示）。现删掉全部打字节奏：收到即投递（同步连投，
 * 仅按 CHUNK=5 分块 + MessageChannel 让出保住主线程不卡、顺序不乱），新消息上屏观感由
 * 聊天页的 CSS 淡入（.msg-fade-in）接管——动画由渲染进程合成器驱动，后台冻结期间积压的
 * DOM 变更回前台批量触发淡入，网页/App 同一套行为。
 * delay/initialDelay/flushNow/shouldFastDeliver 等节奏参数全部失效（保留入参兼容既有调用方）。
 */

// v1.9.17 后台通知停深根治：页面隐藏/失焦判定与系统通知同口径（visibilityState + focus 双信号）；
// 后台页 setTimeout 会被 Chromium 强节流（先 1s 对齐、约 5 分钟后降到 1 次/分钟）甚至暂停，
// 所有「页面不在前台」的调度路径一律改走 MessageChannel 让出（非定时器任务源，后台不被节流）
// v4.6.0：打字节奏删除后投递路径统一为「同步分块连投」，MessageChannel 让出只为大批次不卡主线程；
// useUI 导入随 shouldFastDeliver 节奏判定一并删除（收到即投，无前后台之分）。
import { isPageBackground } from './system-notify';

/** 单批投递选项（v4.6.0 起节奏字段全部失效——收到即投递，无定时器） */
export interface AiDeliveryOptions {
  /** @deprecated v4.6.0 打字节奏已删——收到即投递，此参数被忽略 */
  delay?: (index: number, total: number) => number;
  /** @deprecated v4.6.0 打字节奏已删——首批也立即投递，此参数被忽略 */
  initialDelay?: number;
  /**
   * 本批从队列移除（投递完成或被失效丢弃）时的收尾回调：与 resolve 同步触发、
   * 先于 pump 跑下一批 —— beginChatStream 的 M6 边界清位用它保证「旧尾巴全部投完」
   * 与「新回合照旧追加」之间没有同步投递的空隙（.then 微任务会晚于下一批的同步首条）。
   */
  onDrained?: () => void;
}

interface Batch {
  items: readonly unknown[];
  deliver: (item: unknown, index: number) => void;
  opts?: AiDeliveryOptions;
  resolve: () => void;
  /** 已投递条数（peekPendingMsgs 用：运行中批的未投递尾部 = items.slice(deliveredIndex)） */
  deliveredIndex: number;
}

/** 每会话待投递批次队列（首批 = 正在跑） */
const queues = new Map<string, Batch[]>();
/** 会话是否正在投递（队列非空或当前批未跑完） */
const running = new Set<string>();
/** 每条投递后的 tick 订阅（聊天页用：把新落盘消息合并进本地 state） */
const tickListeners = new Map<string, Set<() => void>>();
/** 投递状态变化订阅（聊天页用：「正在输入」指示） */
const activeListeners = new Set<() => void>();
/** v2.4.35「点进聊天消息已在」：机主刚打开的会话键——队列里剩余的连发消息
 *  跳过打字节奏立即投完（通知都已弹过，点进来就该看到全部消息，而不是看着
 *  剩下的消息一条一条挤出来）；队列清空时自动解除。 */
const flushNowKeys = new Set<string>();

/**
 * 页面不在前台（切走标签页 / 最小化 / APP 退后台 / 桌面切到别的窗口）——与系统通知同口径。
 * v4.6.0：仅用于 dev 测试钩子暴露；投递节奏已统一（收到即投），不再分前后台通道。
 */
function isPageHidden(): boolean {
  return isPageBackground();
}

/** @deprecated v4.6.0 打字节奏已删（保留导出兼容旧调用方，恒返 0） */
export function typingDelayOf(_text: string): number {
  return 0;
}

/**
 * 让出主事件循环（v1.9.17）：MessageChannel 宏任务让出——非定时器任务源，后台页
 * setTimeout 被强节流（隐藏分块投递的旧实现每块间 setTimeout(0)，先被拖到 1s、
 * 约 5 分钟后 1 次/分钟，用户感知就是「消息积在后台，点进 APP 才一次性冒出来」）
 * 时 MessageChannel 依旧即时，后台投递节奏不再退化。导出给 bg-relay-watcher 复用。
 */
export function yieldToEventLoop(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof MessageChannel !== 'undefined') {
      const mc = new MessageChannel();
      mc.port1.onmessage = (): void => {
        mc.port1.close();
        resolve();
      };
      mc.port2.postMessage(0);
    } else {
      window.setTimeout(resolve, 0);
    }
  });
}

// ---------------- v4.6.0 节奏删除（收到即投递） ----------------

/** 会话键 → 通知归属 App（与 island-notify/bg-relay-watcher 的前缀约定一致）
 *  v4.6.0：仅保留给外部同构判定复用，不再参与投递节奏。 */
export function sessionAppOf(sessionKey: string): 'wechat' | 'qq' | 'chat' | null {
  if (sessionKey.startsWith('wx:')) return 'wechat';
  if (sessionKey.startsWith('qq:')) return 'qq';
  if (sessionKey.startsWith('sms:')) return 'chat';
  return null;
}

function emitActive(): void {
  for (const fn of activeListeners) fn();
}

function emitTick(sessionKey: string): void {
  const set = tickListeners.get(sessionKey);
  if (!set) return;
  for (const fn of [...set]) fn();
}

/** 泵：跑掉队列里的一批；v4.6.0 收到即投递（零定时器）——
 *  同步分块连投（CHUNK=5/块 + MessageChannel 让出），无任何 setTimeout 节奏链：
 *  消息到达即落盘即上屏（上屏观感由聊天页 .msg-fade-in CSS 淡入接管），
 *  后台定时器节流/冻结对投递彻底免疫（冻结期间本就不投，解冻后一次连投）。 */
function pump(sessionKey: string): void {
  const queue = queues.get(sessionKey);
  const batch = queue?.[0];
  if (!batch) {
    // 队列空：释放 running 与 queues 的空数组引用（避免 Map 保留空数组永不释放）
    running.delete(sessionKey);
    queues.delete(sessionKey);
    flushNowKeys.delete(sessionKey);
    emitActive();
    return;
  }
  const { items, deliver, resolve } = batch;
  let index = 0;
  running.add(sessionKey);
  emitActive();
  void (async () => {
    while (index < items.length) {
      // 每块迭代开头（尤其 await 让出后）重新校验队列头：purge/失效后旧批停止投递，
      // 与旧实现的失效路径同款收尾（resolve + onDrained + 泵下一批 + 退出）——
      // 否则换号/清队列后旧批的剩余消息仍会继续落盘（L8 重入校验缺口）
      const head = queues.get(sessionKey);
      if (!head || head[0] !== batch) {
        resolve();
        batch.opts?.onDrained?.();
        pump(sessionKey);
        return;
      }
      for (let k = 0; k < 5 && index < items.length; k++) {
        const item = items[index];
        try {
          deliver(item, index);
        } catch {
          // 单条投递异常不阻断后续
        }
        batch.deliveredIndex = index + 1;
        emitTick(sessionKey);
        index += 1;
      }
      if (index < items.length) {
        // MessageChannel 让出替代 setTimeout(0)——非定时器任务源，后台不被节流；
        // 大批量（如 30 条）分块连投不阻塞主线程，顺序不变
        await yieldToEventLoop();
      }
    }
    const q = queues.get(sessionKey);
    if (q && q[0] === batch) q.shift();
    resolve();
    batch.opts?.onDrained?.();
    pump(sessionKey);
  })();
}

/**
 * 调度一批逐条投递；同一会话的批次串行排队（上一批投完才跑本批）。
 * 空批次也参与排队（仅作占位）：调用方靠返回的 Promise 等待「本批及此前排队的同会话批次
 * 全部投递完」（记忆提取等「一轮结束」动作挂在它后面，保证读到完整落盘数据）。
 */
export function scheduleAiDelivery<T>(
  sessionKey: string,
  items: readonly T[],
  deliver: (item: T, index: number) => void,
  opts?: AiDeliveryOptions
): Promise<void> {
  return new Promise<void>((resolve) => {
    let queue = queues.get(sessionKey);
    if (!queue) {
      queue = [];
      queues.set(sessionKey, queue);
    }
    queue.push({
      items,
      deliver: deliver as (item: unknown, index: number) => void,
      opts,
      resolve,
      deliveredIndex: 0,
    });
    if (!running.has(sessionKey)) pump(sessionKey);
  });
}

/**
 * 该会话是否正在投递（含排队中的批次）——聊天页用来显示「正在输入」。
 * v6.0 根修（机主令「AI 回复完最后一条消息后三个点还跳出来」）：只统计【还有真实
 * 待投条目】的批次——队列里仅剩空占位批（finalize 收尾/防死锁收尾排的空批，只作
 * 「等它投完」的 Promise 锚点）时不再视为投递中，三个点随最后一条真实消息落地即灭，
 * 不再闪跳；空批自身的 resolve/pump 链路完全不受影响（isAiDelivering 只是展示口径）。
 */
export function isAiDelivering(sessionKey: string): boolean {
  const queue = queues.get(sessionKey);
  if (queue && queue.length > 0) {
    // 首批按已投进度扣减；后续批整批都是待投
    return queue.some((b, i) => (i === 0 ? Math.max(0, b.items.length - b.deliveredIndex) : b.items.length) > 0);
  }
  return false;
}

/**
 * v2.4.35「点进聊天消息已在」→ v4.6.0 无操作化：打字节奏已删，所有消息本就收到即投，
 * 无需再标记加速（保留导出兼容既有调用方，幂等空操作）。
 */
export function markSessionFlushNow(_sessionKey: string): void {
  /* v4.6.0：节奏已删，收到即投 */
}

/** 全部正在投递（含排队）的会话键快照：pagehide 时逐会话上报未落盘尾部（bg-turn 接力用） */
export function getDeliveringSessionKeys(): string[] {
  const out: string[] = [];
  running.forEach((key) => out.push(key));
  queues.forEach((_q, key) => {
    if (!out.includes(key)) out.push(key);
  });
  return out;
}

/**
 * 偷看某会话「已调度但还没落盘投递」的消息（按投递顺序）：
 * - 运行中批：返回未投递尾部（deliveredIndex 之后的部分）；
 * - 排队中的后续批：全部返回。
 * 群聊多成员回合用（#22 修复）：下一位成员组装上下文时，上一位成员的消息可能还在打字节奏的
 * 投递队列里（逐条停顿几百毫秒到几秒）——只读已落盘消息会漏看，把队列尾部拼进历史即可完整衔接。
 */
export function peekPendingMsgs<T>(sessionKey: string): T[] {
  const out: T[] = [];
  const queue = queues.get(sessionKey);
  if (!queue) return out;
  queue.forEach((batch, i) => {
    const items = batch.items as readonly T[];
    const start = i === 0 ? Math.max(0, batch.deliveredIndex) : 0;
    for (let j = start; j < items.length; j++) out.push(items[j]);
  });
  return out;
}

/**
 * 投递插入边界（#35 上下文时序修复）：
 * 用户在「上一轮还在流式/连发投递」时发消息（busy 排队路径），该消息立刻落库上屏，
 * 而上一轮的回复还在投递队列里、之后才逐条落库——若照旧追加到末尾，旧回复会排在
 * 用户新消息之后（落库顺序 ≠ 对话时序）：显示上旧气泡倒挂在用户新消息下面，
 * 下一轮 AI 上下文以自己的旧消息收尾 → 无视用户最新消息、自言自语。
 *
 * 边界 = busy 路径里那条（批）用户消息的 id：之后投递的 AI 消息插到它前面而不是追加，
 * 落库顺序即对话时序。同会话第一条用户消息为界（连发多条时都插在第一条之前）；
 * 新回合开始（beginChatStream）时清除——此后投递的都是对新消息的回复，照旧追加。
 */
const insertBeforeIds = new Map<string, string>();

/** 标记插入边界（busy 排队路径调用；已有边界时保留第一条——连发的多条用户消息都在边界之后） */
export function markDeliverBoundary(sessionKey: string, userMsgId: string): void {
  if (!userMsgId) return;
  if (!insertBeforeIds.has(sessionKey)) insertBeforeIds.set(sessionKey, userMsgId);
}

/** 清除插入边界（新回合开始时调用；此后投递照旧追加） */
export function clearDeliverBoundary(sessionKey: string): void {
  insertBeforeIds.delete(sessionKey);
}

/**
 * 清空会话键以 prefix 开头的全部待投递批次并复位投递状态（换号 purge 用，审计 #3）：
 * - 运行中批：队列被移除后，step 的下一节拍会发现「队列头 ≠ 当前批」而自行 resolve 退出
 *  （现有重入校验，无需新增取消标记），未投递的尾巴不再落盘——旧账号会话的回复不会
 *   在换号后写进对应聊天记录键；
 * - 排队中的后续批：随队列整体丢弃，但逐批补调 resolve（Promise 幂等，与运行中批的
 *   失效路径双调无害）——原实现直接整队丢弃，排队批的 resolve 永不调用，挂在其后的
 *   await scheduleAiDelivery(...)（回合结算/记忆提取等）会永远悬挂；resolve 后挂在其上的
 *   回调按「投递完成」收尾（不 reject，不阻塞）；
 * - 投递插入边界（markDeliverBoundary）一并清除。
 * 只影响前缀匹配的会话（如 'qq:'），其他端（wx: / sms:）的投递队列不受影响。
 * 返回被清理的会话键数量（0 = 该前缀无待投递项）。
 */
export function purgeDeliveryQueueByPrefix(prefix: string): number {
  const keys: string[] = [];
  queues.forEach((_queue, key) => {
    if (key.startsWith(prefix)) keys.push(key);
  });
  for (const key of keys) {
    purgeDeliveryQueueExact(key);
  }
  return keys.length;
}

/**
 * v2.4.27（第四十六轮·后台通知根修）：清空【精确会话键】的待投递批次并复位状态。
 * APK 退后台交接（bg-turn visibilitychange→hidden）用：把未投递尾巴上报给服务端
 * pending 队列（deliver 接力）后，本地队列同步清空——否则用户回前台时本地投递
 * 与聊天页 pullBgPending 各投一遍（双消息）。语义与 purgeDeliveryQueueByPrefix
 * 完全一致（resolve 防悬挂 + 清插入边界），只是按精确键而非前缀。
 * 返回是否确有清理（false = 该会话本就无队列）。
 */
export function purgeDeliveryQueueExact(sessionKey: string): boolean {
  const queue = queues.get(sessionKey);
  if (!queue) return false;
  for (const batch of queue) {
    try {
      batch.resolve();
    } catch {
      // resolve 回调异常不影响清理
    }
  }
  queues.delete(sessionKey);
  insertBeforeIds.delete(sessionKey);
  emitActive();
  return true;
}

/** 带边界的落库拼接：有边界且边界消息还在列表里时，把 item 插到边界消息之前；否则照旧追加 */
export function appendWithBoundary<T extends { id: string }>(sessionKey: string, list: readonly T[], item: T): T[] {
  const boundaryId = insertBeforeIds.get(sessionKey);
  const idx = boundaryId ? list.findIndex((x) => x.id === boundaryId) : -1;
  if (idx < 0) return [...list, item];
  return [...list.slice(0, idx), item, ...list.slice(idx)];
}

/**
 * 按消息创建时间稳定排序（#35 时序兜底）：落库合并/state 合并历史上可能把「上一轮还在投递
 * 队列里的回复」排到用户新消息之后（旧数据或竞态窗口），时间戳记录的是真实创建顺序，
 * 稳定排序只修复倒置、不改动正常数据（同时间戳保持原相对顺序）。历史构建与 state 合并共用。
 * v2.4.46（机主令「同一秒内的多条消息保留原始顺序」）：平局打破显式化——decorate-sort
 * 带原下标比较（time 相同者按原数组顺序），不再依赖引擎 sort 的稳定性实现细节；
 * 网关整轮同毫秒时间戳的历史数据（旧病根）在稳定平局下也严格保序。
 */
export function sortMsgsByTime<T extends { time: number }>(list: readonly T[]): T[] {
  return list
    .map((m, i) => ({ m, i }))
    .sort((a, b) => a.m.time - b.m.time || a.i - b.i)
    .map((x) => x.m);
}

/* ---------------- v3.6 群聊消息时间戳单调逻辑钟（机主令「AI 群聊回复的条数弄乱了」根修） ----------------
 *  病根：群聊 AI 回复的时间戳是「合成未来时间」（每条 +600~1200ms），而下一批次/下一位成员
 *  重新取 Date.now() 起步——排序时后来批次的真实时间早于前一批的未来时间戳 → 后来生成的回复
 *  被排到前面（机主报告「先发出来的两条原本在后面，后来插到中间」）；机主/系统消息的真实时间
 *  也可能落进未来窗口。私聊 v2.4.43 的 lastSegTime 哨兵只治单成员流内，群聊跨成员/跨批次缺失。
 *  修复：会话级共享逻辑钟——AI 批次构建与机主/系统消息落盘统一取 nextMonoTime()
 *  （max(Date.now(), 钟面+1)），钟面单调递增 → 时间戳顺序恒等于入列顺序，排序不再倒置；
 *  页面重载后钟面由首条落盘消息的 floor（存储尾时间）续走（loadGroupMsgs 已按 time 排序，
 *  尾条即最大值）。 */
const monoClock = new Map<string, number>();

/** 取下一个单调时间戳并推进钟面（floor：重载续钟用——传存储里最大消息时间） */
export function nextMonoTime(sessionKey: string, floor = 0): number {
  const last = Math.max(monoClock.get(sessionKey) ?? 0, floor);
  const t = Math.max(Date.now(), last + 1);
  monoClock.set(sessionKey, t);
  return t;
}

/** 只推进钟面不取值（AI 批次构建后把批次末条合成时间记入钟面——
 *  让随后机主消息的 nextMonoTime 必然落在整批未来时间戳之后，保住插入边界语义） */
export function markMonoTime(sessionKey: string, t: number): void {
  const cur = monoClock.get(sessionKey) ?? 0;
  if (t > cur) monoClock.set(sessionKey, t);
}

/** 订阅每条投递后的 tick（返回退订函数） */
export function subscribeAiDelivery(sessionKey: string, cb: () => void): () => void {
  let set = tickListeners.get(sessionKey);
  if (!set) {
    set = new Set();
    tickListeners.set(sessionKey, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
    if (set && set.size === 0) tickListeners.delete(sessionKey);
  };
}

/**
 * v4.1 主动广播一次该会话的 tick（机主令「AI 主动发消息，发图片也要有占位」配套）：
 * 消息已在 kv 里【原地变更】（不是新增投递——生图占位卡生成完成后原地替换为真实图片 /
 * 失败时原地移除）的路径，调它让正开着的聊天页走一遍既有 tick 回调（重读落盘记录、
 * 同 id 以落盘为准覆盖本地 state）——原地替换立即可见，不用重进会话。
 * 无监听者时是空操作。
 */
export function notifyAiDeliveryTick(sessionKey: string): void {
  emitTick(sessionKey);
}

/** 订阅投递状态变化（任意会话开始/结束投递时触发；返回退订函数） */
export function subscribeAiDeliveryActive(cb: () => void): () => void {
  activeListeners.add(cb);
  return () => activeListeners.delete(cb);
}

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  // dev 测试钩子（仅 dev）：E2E 验证后台分块投递 / 让出机制用（生产构建被 NODE_ENV 闸挡掉）
  const w = window as unknown as {
    __aiDeliveryTest?: {
      schedule: typeof scheduleAiDelivery;
      peekPending: (sessionKey: string) => unknown[];
      delivering: (key: string) => boolean;
      hidden: () => boolean;
    };
  };
  w.__aiDeliveryTest = {
    schedule: (sessionKey, items, deliver) => scheduleAiDelivery(sessionKey, items, deliver),
    peekPending: (sessionKey) => peekPendingMsgs<unknown>(sessionKey),
    delivering: (key) => isAiDelivering(key),
    hidden: () => isPageHidden(),
  };
}
