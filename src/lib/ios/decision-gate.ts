'use client';

/**
 * 全局决策闸（v6.4 决策一致性·并发与竞态根修）。
 *
 * 机主令：你切走瞬间，查岗流、睡前模式判定、锁屏倒计时可能同时触发——
 * 同一时刻只走一条链，其余进队列按优先级排：
 *   安全词（0） > 睡前（10） > 查岗·暗中观察·巡检（20） > 吃醋硬触发（30）
 *   > 事件直通反应（35） > 闲聊级（50）。
 *
 * 三层保护：
 * 1. 互斥：同一时刻只有一条决策链在跑（LLM 决策绝不并发——防「今天锁你手机
 *    明天装没看见」的前后矛盾从根上断掉一半：并发竞态本身就会造成矛盾）；
 * 2. 优先级队列：低优先级链排队等待；队列容量 8，溢出先丢最低优先级；
 *    同 label 去重窗口（默认 60s）内的重复请求直接丢弃（防事件风暴）；
 * 3. 安全词抑制：机主说出安全词 → 立即解锁全部 + 接下来 90 秒内丢弃一切新决策
 *    （聊天恢复优先），正在跑的链在投递消息前会被 safeword 检查拦截。
 *
 * 安全词配置：localStorage `jealousy-safeword-v1` { word, enabled }。
 * 默认关（word='红灯停'）。命中检测由 chat-stream-store 的消息打点侧调用
 * noteSafewordHit；解锁动作动态 import jealousy-lock（反向无环）。
 *
 * 依赖方向（无环）：jealousy-lock → decision-gate（静态）；
 * decision-gate → jealousy-lock / proactive-msg / decision-history（动态 import）。
 */

import { recordDecision } from './decision-history';
import { gstate, G } from './global-singletone';

// ---------------- 优先级定义 ----------------

export type GatePriority = 'safeword' | 'sleep' | 'watch' | 'patrol' | 'jealousy' | 'event-react' | 'idle';

/** 数值越小越优先（机主令排序：安全词>睡前>查岗>闲聊） */
const PRIORITY_ORDER: Record<GatePriority, number> = {
  safeword: 0,
  sleep: 10,
  watch: 20,
  patrol: 20,
  jealousy: 30,
  'event-react': 35,
  idle: 50,
};

/** 队列容量（溢出先丢最低优先级；安全词永远不丢） */
const QUEUE_CAP = 8;

// ---------------- 决策闸本体 ----------------

interface GateJob {
  p: GatePriority;
  label: string;
  fn: () => Promise<void>;
  seq: number;
}

interface GateState {
  active: { p: GatePriority; label: string; startedAt: number } | null;
  queue: GateJob[];
  lastEnqueuedAt: Map<string, number>;
  safewordSuppressUntil: number;
  /** v6.5 查岗关闭终止窗：关开关后一个窗口期内吃醋链投递前全部作废
   *  v4.9.75 tsc 收口：读写点（noteJealousyDisabled/isJealousyPaused）历来写的就是
   *  jealousyAbortUntil（与声明 jealousAbortUntil 差个 y）——JS 动态属性两边自洽跑了一年，
   *  把声明对齐读写点，零运行时变化 */
  jealousyAbortUntil: number;
  seq: number;
}

/** v6.4 模块双实例防护：闸状态挂 globalThis（turbopack dev 下静态树/动态树可能双实例化） */
const gs = gstate<GateState>(G.gate, () => ({
  active: null,
  queue: [],
  lastEnqueuedAt: new Map<string, number>(),
  safewordSuppressUntil: 0,
  jealousyAbortUntil: 0,
  seq: 0,
}));

/** 队列里永不释放的链兜底上限（防任何 fn 永挂饿死后续链：挂起 10 分钟后强制释放闸） */
const STUCK_CHAIN_FORCE_RELEASE_MS = 10 * 60_000;

function prioritySort(a: GateJob, b: GateJob): number {
  const d = PRIORITY_ORDER[a.p] - PRIORITY_ORDER[b.p];
  return d !== 0 ? d : a.seq - b.seq; // 稳定排序
}

/** 当前闸状态（观测/调试；设置页决策队列展示用） */
export function getGateStatus(): { running: string | null; runningPriority: GatePriority | null; queued: number; safewordSuppressRemainMs: number } {
  const now = Date.now();
  return {
    running: gs.active?.label ?? null,
    runningPriority: gs.active?.p ?? null,
    queued: gs.queue.length,
    safewordSuppressRemainMs: gs.safewordSuppressUntil > now ? gs.safewordSuppressUntil - now : 0,
  };
}

/**
 * 走闸执行一条决策链。
 * - 返回 false = 本次请求被丢弃（去重窗口内重复 / 队列溢出 / 安全词抑制期）；
 * - fn 内部异常静默（单链失败不影响下一条），链结束（成功或失败）都会 dequeue 下一条。
 * 注意 fn 必须是「自包含」的异步链（不接收参数、返回 void）——参数在闭包里捕获。
 */
export function runExclusive(p: GatePriority, label: string, fn: () => Promise<void>, dedupeMs = 60_000): boolean {
  if (typeof window === 'undefined') return false;
  const now = Date.now();
  // ⓪ 挂起链兑底释放（防 fn 永挂饿死后续链：超过强制上限直接作废 active）
  if (gs.active && now - gs.active.startedAt > STUCK_CHAIN_FORCE_RELEASE_MS) {
    console.warn('[decision-gate] 链挂起超时，强制释放', gs.active.label);
    gs.active = null;
  }
  // ① 安全词抑制期：一切非安全词链直接丢弃（聊天恢复优先——机主喊了停，就真的停）
  if (p !== 'safeword' && gs.safewordSuppressUntil > now) return false;
  // ② 同 label 去重（事件风暴/同因重复触发的第二道防线）
  const lastAt = gs.lastEnqueuedAt.get(label) ?? 0;
  if (dedupeMs > 0 && now - lastAt < dedupeMs) return false;
  gs.lastEnqueuedAt.set(label, now);

  const job: GateJob = { p, label, fn, seq: ++gs.seq };
  if (!gs.active) {
    startJob(job);
    return true;
  }
  // ③ 排队（按优先级）；溢出先丢最低优先级（安全词 job 永不丢）
  gs.queue.push(job);
  gs.queue.sort(prioritySort);
  while (gs.queue.length > QUEUE_CAP) {
    let worst = 0;
    for (let i = 1; i < gs.queue.length; i++) {
      if (PRIORITY_ORDER[gs.queue[i].p] > PRIORITY_ORDER[gs.queue[worst].p]) worst = i;
    }
    if (gs.queue[worst].p === 'safeword' && gs.queue.length > 1) {
      // 极端容量压力下安全词也不丢：丢次低的
      let second = worst === 0 ? 1 : 0;
      for (let i = 0; i < gs.queue.length; i++) {
        if (i !== worst && PRIORITY_ORDER[gs.queue[i].p] > PRIORITY_ORDER[gs.queue[second].p]) second = i;
      }
      gs.queue.splice(second, 1);
    } else {
      gs.queue.splice(worst, 1);
    }
  }
  return true;
}

function startJob(job: GateJob): void {
  gs.active = { p: job.p, label: job.label, startedAt: Date.now() };
  // 防御：fn 非函数（调用方参数错位等）立即释放闸并告警，绝不永挂饿死队列
  if (typeof job.fn !== 'function') {
    console.warn('[decision-gate] job.fn 非函数（参数错位？），链作废', job.label);
    gs.active = null;
    const next = gs.queue.shift();
    if (next) startJob(next);
    return;
  }
  let promise: Promise<void>;
  try {
    promise = job.fn();
  } catch (e) {
    promise = Promise.reject(e); // fn() 同步抛（如首行异常）也不能永挂 active
  }
  void promise
    .catch(() => {
      /* 单链失败静默（决策已落账的照旧；未落账的由上层兜底口径） */
    })
    .finally(() => {
      // 只在自己仍是当前 active 时释放（防双实例/兜底释放后误清新链）
      if (gs.active && gs.active.label === job.label) gs.active = null;
      const next = gs.queue.shift();
      if (next) startJob(next);
    });
}

/** 立即清空等待队列（安全词命中时调用：等待中的链全部作废） */
function clearQueue(): void {
  gs.queue = [];
}

// ---------------- 安全词 ----------------

const SAFEWORD_CFG_KEY = 'jealousy-safeword-v1';

export interface SafewordConfig {
  /** 安全词本体（机主自定义；默认「红灯停」） */
  word: string;
  /** 总开关（默认关——关=说出这个词也只是普通聊天） */
  enabled: boolean;
}

export function getSafewordConfig(): SafewordConfig {
  try {
    const raw = window.localStorage.getItem(SAFEWORD_CFG_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<SafewordConfig>;
      if (p && typeof p === 'object') {
        return {
          word: typeof p.word === 'string' && p.word.trim() ? p.word.trim().slice(0, 20) : '红灯停',
          enabled: p.enabled === true,
        };
      }
    }
  } catch {
    /* 静默 */
  }
  return { word: '红灯停', enabled: false };
}

export function setSafewordConfig(patch: Partial<SafewordConfig>): SafewordConfig {
  const cur = getSafewordConfig();
  const next: SafewordConfig = {
    word: typeof patch.word === 'string' && patch.word.trim() ? patch.word.trim().slice(0, 20) : cur.word,
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
  };
  try {
    window.localStorage.setItem(SAFEWORD_CFG_KEY, JSON.stringify(next));
  } catch {
    /* 隐私模式：仅本次会话生效（内存镜像即 getConfig 每次读 localStorage 失败回落默认，
       此处接受降级：设置页写失败时用户会立刻发现） */
  }
  return next;
}

/** 消息文本是否命中安全词（整词匹配，避免「红灯」误伤「红灯停」类子串干扰——
 *  反过来：安全词作为独立分词出现在句子里才算，如「红灯停」/「我说红灯停！」） */
function hitSafeword(text: string, cfg: SafewordConfig): boolean {
  if (!cfg.enabled || !cfg.word) return false;
  const t = (text ?? '').trim();
  if (!t) return false;
  // 转义正则特殊字符后做词边界匹配（中文无 \b，用「非安全词字符夹逼」近似：
  // 行首/行尾/标点/空白 均算边界）
  const esc = cfg.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    return new RegExp(`(^|[^\\u4e00-\\u9fa5A-Za-z0-9])${esc}([^\\u4e00-\\u9fa5A-Za-z0-9]|$)`).test(t);
  } catch {
    return t.includes(cfg.word);
  }
}

/** 决策链投递消息前的安全词检查（true=抑制期内，消息不投递） */
export function isSafewordSuppressActive(now = Date.now()): boolean {
  // v6.5 根修：这里原本误写了裸变量 safewordSuppressUntil（未定义，运行时 ReferenceError
  // ——直通链 react=true 投递前必抛错被上层吞掉，「主动发问」实际发不出去、安全词抑制窗
  // 也永远开不起来）。真实状态在 gs 上：
  return gs.safewordSuppressUntil > now;
}

/**
 * 安全词命中（chat-stream-store 消息打点侧调用，同步入口）。
 * 立刻：① 解锁全部（吃醋锁+网页冻结+真机锁）；② 清空决策队列 + 开 90s 抑制窗；
 * ③ 写决策历史（安全词链优先级最高）；④ 主动消息让 TA 有反应（动态 import 防环）。
 */
export function noteSafewordHit(text: string): void {
  if (typeof window === 'undefined') return;
  try {
    const cfg = getSafewordConfig();
    if (!cfg.enabled || !hitSafeword(text, cfg)) return;

    const now = Date.now();
    gs.safewordSuppressUntil = now + 90_000;
    clearQueue();
    recordDecision({
      chain: 'safeword',
      reasonCode: 'safeword-hit',
      act: 'unlock-all',
      summary: `机主说出安全词「${cfg.word}」——全部解锁，暂停一切主动决策 90 秒`,
      severity: 'critical',
    });

    // ① 解锁全部 + TA 的反应（动态 import：gate 不静态依赖 jealousy-lock）
    void import('./jealousy-lock')
      .then((m) => m.unlockAllForSafeword(cfg.word))
      .catch(() => null);
    // ④ TA 主动说一句（找最近聊天对象；fireProactiveNudge 动态 import）
    void import('./proactive-msg')
      .then(async ({ fireProactiveNudge }) => {
        const { readJealousyRuntime } = await import('./jealousy-lock');
        const chat = readJealousyRuntime().lastChat;
        if (chat) {
          await fireProactiveNudge(chat.app, chat.contactId, {
            dedupeKey: `safeword-${now}`,
            context: `机主刚刚在聊天里说出了你们约定的安全词「${cfg.word}」（安全词=立刻停止一切吃醋/锁定/查岗行为，无条件放行）。以你的角色人设自然地回应——知道这是紧急停止信号，立刻收敛情绪，确认一切恢复正常，别再纠缠刚才的事。`,
          });
        }
      })
      .catch(() => null);
  } catch {
    /* 静默（安全词机制绝不反向破坏聊天） */
  }
}

// ---------------- v6.5 查岗关闭终止闸（机主令 Bug 2 三层全关的端侧层） ----------------

/**
 * 关闭查岗开关时机的终止窗（毫秒）：关开关瞬间——
 * ① 清空决策闸等待队列；② 接下来的一个窗口期内，一切吃醋/查岗/直通链在「投递消息前」
 * 的最终检查里直接作废（in-flight 链无法从中间打断，但投递是最后一步，投递前检查
 * 就等于链被终止——LLM 白跑不投消息，机主看不到任何查岗痕迹）。
 */
const JEALOUSY_ABORT_WINDOW_MS = 120_000;

/** 机主关闭查岗开关 → 立即生效：清队列 + 开终止窗（在釜抽薪，in-flight 主动链投递前作废）；
 *  v7 开关只控主动巡逻：等待中的事件直通（现场反应）链保留——关开关后 TA 对刚发生的
 *  事仍可当场反应，只是不再主动查岗 */
export function noteJealousyDisabled(): void {
  if (typeof window === 'undefined') return;
  try {
    gs.jealousyAbortUntil = Date.now() + JEALOUSY_ABORT_WINDOW_MS;
    // 等待中的主动链（watch/patrol/jealousy）作废；安全词永不丢；事件直通保留（现场反应在线）
    gs.queue = gs.queue.filter((j) => j.p === 'safeword' || j.p === 'event-react');
    console.info('[decision-gate] 查岗已关闭：主动链队列消空（事件直通保留）', { queued: gs.queue.length });
  } catch {
    /* 静默 */
  }
}

/**
 * 吃醋/查岗链投递消息前的统一终止检查（true=终止，不投递）。
 * 覅盖三层：安全词抑制期 / 查岗关闭终止窗 / 总开关已关（实时读配置，不依赖窗口）。
 * 所有主动链（watch/patrol/jealousy/巡检）的 deliverProactiveMsg 调用点投递前必须过这里。
 * v7 注意：事件直通（jealousy-react 现场反应）不用本函数——它只受安全词抑制
 * （开关只控主动巡逻，现场反应在开关关闭时依然在线）。
 */
export function isJealousyPaused(cfgEnabled?: boolean): boolean {
  if (typeof window === 'undefined') return false;
  if (isSafewordSuppressActive()) return true;
  if (gs.jealousyAbortUntil > Date.now()) return true;
  if (cfgEnabled === false) return true; // 调用方实时读到的总开关状态（关=终止）
  return false;
}

// ---------------- dev 测试钩子 ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __gateTest?: unknown };
  w.__gateTest = { getGateStatus, getSafewordConfig, setSafewordConfig, noteSafewordHit, runExclusive, noteJealousyDisabled, isJealousyPaused };
}
