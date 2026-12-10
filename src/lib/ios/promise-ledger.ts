'use client';

/**
 * 【感知·承诺违约追踪】（v2.7 查岗话术随记忆升级的数据层）。
 *
 * 机主在聊天里随口许的「就刷十分钟」「最后一把就回」「看完这集就睡」——
 * 这类口头承诺过去说完就散，AI 查岗只会车轱辘话「你又在玩手机」；本模块把承诺
 * 记成一笔一笔的账（PromiseRec），到期用【前台包名】对账：
 *
 * - notePromiseFromChat：聊天流打点（chat-stream-store 每条真实用户消息后动态 import
 *   调进来；同步、纯本地、异常静默）——正则识别承诺语气 + 时长（≤60 分钟才记账，
 *   时钟时刻/闹钟请求/考试分数等误报源全部排掉），话里提到抖音/快手等娱乐 App 时
 *   顺手推断目标包名；同一联系人 1 小时内不重复记账（打点幂等）；
 * - settlePromises：tick 调——pending 到期对账：还泡在承诺的 App（或无目标 App 但
 *   在任意非聊天前台）→ broken（brokenNote=超时分钟数）并动态 import memory 直写
 *   「TA 说「xx」结果刷了 N 分钟——承诺违约」记忆碎片（sourceTag 'promise'，
 *   下次查岗 prompt 能自然翻旧账）；回了聊天 App / 已换到正经 App → kept；
 *   本轮新 broken 列表返回给主控接主动消息/锁；
 * - promiseRecallBlock：查岗 prompt 注入块（最近 3 条，含违约事实/守约事实/进行中）；
 * - notePromiseKeptByChat：用户回聊天 → 全部 pending 转 kept（说到做到）。
 *
 * 存储：localStorage `jealousy-promise-ledger-v1` + 内存镜像；环形保留最近 50 条；
 * SSR / 任何异常静默（承诺账本是增强能力，绝不影响聊天与 tick）。
 *
 * 依赖方向（无环）：静态零依赖；memory 只在 broken 结算时动态 import（防依赖环）。
 * 包名表是 ENTERTAIN_PRESETS 的本地小拷贝（jealousy-lock 不 import，避免把 2500 行
 * 运行时拉进聊天打点链路）。
 */

// ---------------- 类型 ----------------

/** 一条口头承诺（机主说的，AI 记账；status 由 settlePromises 对账推进） */
export interface PromiseRec {
  id: string;
  contactId: string;
  app: 'wx' | 'qq' | 'sms';
  /** 原话片段（如「就刷十分钟」；记账时截 60 字） */
  text: string;
  /** 可推断的目标 App 包名（抖音/快手等，从话里猜；猜不出留空=任意前台对账） */
  pkg?: string;
  /** 承诺时限（分钟；只记 1~60 的短时承诺） */
  limitMin: number;
  /** 许诺时刻 */
  at: number;
  /** 到期时刻（at + limitMin） */
  dueAt: number;
  status: 'pending' | 'kept' | 'broken';
  /** 违约判定时刻 */
  brokenAt?: number;
  /** 违约附注（超时分钟数） */
  brokenNote?: string;
}

// ---------------- 存储（localStorage + 内存镜像，环形 50 条） ----------------

const LEDGER_KEY = 'jealousy-promise-ledger-v1';
/** 环形上限：只留最近 50 条（账本够翻最近半个月的旧账即可，防 localStorage 无限膨胀） */
const LEDGER_CAP = 50;
/** 同一联系人打点幂等窗口：1 小时内说过一次就算数（连环保证句不重复记账） */
const DEDUPE_MS = 3_600_000;
/** 无前台情报时的僵尸单兜底：到期 12h 仍判不了 → 静默转 kept（不永远挂「进行中」） */
const STALE_PENDING_MS = 12 * 3_600_000;
/** 到期后切去别的 App 的宽限：3 分钟内可能只是切出去回条消息，先别判 kept */
const MISMATCH_GRACE_MS = 3 * 60_000;

/** undefined=未读；[]=已读且空（直接复用空数组哨兵，简化判空） */
let ledgerCache: PromiseRec[] | undefined;

function isPromiseRec(v: unknown): v is PromiseRec {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.contactId === 'string' &&
    (r.app === 'wx' || r.app === 'qq' || r.app === 'sms') &&
    typeof r.text === 'string' &&
    typeof r.limitMin === 'number' &&
    typeof r.at === 'number' &&
    typeof r.dueAt === 'number' &&
    (r.status === 'pending' || r.status === 'kept' || r.status === 'broken')
  );
}

function loadLedger(): PromiseRec[] {
  if (ledgerCache) return ledgerCache;
  if (typeof window === 'undefined') return (ledgerCache = []);
  try {
    const raw = window.localStorage.getItem(LEDGER_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    ledgerCache = Array.isArray(parsed) ? parsed.filter(isPromiseRec).sort((a, b) => a.at - b.at) : [];
  } catch {
    ledgerCache = [];
  }
  return ledgerCache;
}

function saveLedger(list: PromiseRec[]): void {
  try {
    // 环形保留最近 50 条（按许诺时间升序排好后截尾）
    const trimmed = [...list].sort((a, b) => a.at - b.at).slice(-LEDGER_CAP);
    ledgerCache = trimmed;
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(LEDGER_KEY, JSON.stringify(trimmed));
  } catch {
    /* 隐私模式写失败静默（内存镜像仍生效，本会话对账不丢） */
    ledgerCache = list;
  }
}

// ---------------- 承诺解析（正则打点） ----------------

/** 承诺语气词（整句必须命中其一才进入时长解析；后半段兜住「再刷/只玩」这类没有「就」的口头承诺） */
const PROMISE_TONE_RE = /(就|最后|刷完|打完|看完|再说|说好|答应)|(再|只)(刷|玩|看|打|逛)/;
/** 限定词：数字附近要有「就/再/只/最后」才算承诺口吻（排除「考了80分」类陈述） */
const QUALIFIER_RE = /(就|再|只|最后)/;
/** 消遣动词：裸「X分」（无「钟」）必须贴着这些动词才认（「我十分想你」/「考了59分」全挡掉） */
const ENTERTAIN_VERB_RE = /(刷|玩|看|打|睡|等|聊|逛|歇)/;
/** 闹钟/定时类意图：是让 AI 干活，不是承诺时长 → 整句跳过 */
const ALARM_INTENT_RE = /(叫醒|闹钟|提醒我|定时|倒计时|分钟后再叫)/;
/** 时钟时刻（「3点45分」）：匹配前先从句中剔除，防被当成 45 分钟承诺 */
const CLOCK_TIME_RE = /[0-9一二两三四五六七八九十零半]{1,3}\s*[点时:：]\s*[0-9一二两三四五六七八九十零半]{1,3}\s*分(?!钟)/g;

/**
 * 娱乐 App 关键词 → 包名（ENTERTAIN_PRESETS 的本地小拷贝：话里猜目标 App 用；
 * 不 import jealousy-lock——本模块挂在聊天打点链路上，必须保持静态零依赖）。
 */
const PKG_KEYWORDS: [RegExp, string][] = [
  [/抖音/, 'com.ss.android.ugc.aweme'],
  [/快手/, 'com.smile.gifmaker'],
  [/B站|b站|哔哩哔哩|bilibili/i, 'tv.danmaku.bili'],
  [/小红书/, 'com.xingin.xhs'],
  [/王者/, 'com.tencent.tmgp.sgame'],
  [/吃鸡|和平精英/, 'com.tencent.tmgp.pubgmhd'],
  [/微博/, 'com.sina.weibo'],
  [/番茄/, 'com.dragon.read'],
  [/原神/, 'com.miHoYo.Yuanshen'],
];

/** 聊天三件套包名（微信/QQ/信息）：到期时人在这些 App = 回来聊天了 = 说话算话 */
const CHAT_PKGS = new Set(['com.tencent.mm', 'com.tencent.mobileqq', 'com.android.sms']);

/** 中文数字 → 数值（一~九十九；「半」按 0.5 由调用方四舍五入）；解析不了返回 null */
function cnMinutes(raw: string): number | null {
  const t = (raw ?? '').trim();
  if (!t) return null;
  if (/^\d{1,3}$/.test(t)) return parseInt(t, 10);
  const map: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 半: 0.5 };
  if (t === '半') return 0.5;
  if (t === '十') return 10;
  if (t.length === 1) return map[t] ?? null;
  // X十Y / X十 / 十Y（二十五 = 25、十五 = 15、二十 = 20）
  const parts = t.split('十');
  if (parts.length === 2) {
    const head = parts[0] ? map[parts[0]] : 1;
    const tail = parts[1] ? map[parts[1]] : 0;
    if (head == null || tail == null) return null;
    return head * 10 + tail;
  }
  return null;
}

/**
 * 从一句聊天文本里解析短时承诺：
 * ① 「就/再/只/最后 … N分钟/分」（数字或中文数字；限定词必须出现在数字附近）→ N；
 *    裸「分」双保险：阿拉伯数字或前面贴消遣动词才认，且总闸 ≤60 分钟；
 * ② 「半小时/半个钟头」→ 30、「一刻钟」→ 15；
 * ③ 「最后(一局|一把|一场|一集)」→ 30 兜底；
 * ④ 「看完这(一)集/部 就（去）睡」→ 45 兜底。
 * 解析不出 / 闹钟意图 / 超 60 分钟 → null（不记账）。
 */
function parsePromise(text: string): { limitMin: number; pkg: string } | null {
  let t = (text ?? '').trim().slice(0, 300);
  if (!t) return null;
  if (ALARM_INTENT_RE.test(t)) return null;
  if (!PROMISE_TONE_RE.test(t)) return null;
  t = t.replace(CLOCK_TIME_RE, ' '); // 剔除「3点45分」类时钟时刻

  let limitMin: number | null = null;

  // ① 显式分钟数
  const reMin = /(\d{1,3}|[一两二三四五六七八九十半]{1,3})\s*(分钟|分)(?![a-zA-Z])/g;
  for (const m of t.matchAll(reMin)) {
    const numRaw = m[1];
    const unit = m[2];
    const idx = m.index ?? 0;
    const before = t.slice(Math.max(0, idx - 8), idx);
    const after = t.slice(idx + m[0].length, idx + m[0].length + 6);
    if (!QUALIFIER_RE.test(before + after)) continue; // 数字附近没有限定词 → 不是承诺口吻
    if (unit === '分' && !/^\d/.test(numRaw) && !ENTERTAIN_VERB_RE.test(before)) continue; // 裸「分」防误报
    const v = cnMinutes(numRaw);
    if (v == null) continue;
    const mins = Math.round(v);
    if (mins < 1 || mins > 60) continue; // 误报总闸：只解析 ≤60 分钟的承诺
    limitMin = mins;
    break;
  }
  // ② 半小时 / 一刻钟
  if (limitMin == null && /半\s*(小时|个?钟头)/.test(t)) limitMin = 30;
  if (limitMin == null && /一?刻钟/.test(t)) limitMin = 15;
  // ③ 最后一把/一局/一场/一集
  if (limitMin == null && /最后.{0,2}(一局|一把|一场|一集)/.test(t)) limitMin = 30;
  // ④ 看完这(一)集/部就睡
  if (limitMin == null && /看完这?(一)?(集|部)[^，。！？]{0,8}(就去)?睡/.test(t)) limitMin = 45;
  if (limitMin == null) return null;

  // 目标 App 推断（猜不出留空：到期按「任意非聊天前台」对账）
  let pkg = '';
  for (const [re, p] of PKG_KEYWORDS) {
    if (re.test(t)) {
      pkg = p;
      break;
    }
  }
  return { limitMin, pkg };
}

// ---------------- 对外 API ----------------

/**
 * 聊天流打点：从用户消息里识别口头承诺入账（同步、静默）。
 * 幂等：同一联系人 1 小时内已有记账 → 本条不重复入账。
 */
export function notePromiseFromChat(contactId: string, app: 'wx' | 'qq' | 'sms', text: string): void {
  try {
    if (!contactId || typeof window === 'undefined') return;
    const t = (text ?? '').trim();
    if (!t) return;
    const parsed = parsePromise(t);
    if (!parsed) return;
    const list = loadLedger();
    const now = Date.now();
    // 打点幂等：同联系人 1 小时内不重复记账（「就十分钟…真的就十分钟」只记第一句）
    if (list.some((r) => r.contactId === contactId && now - r.at < DEDUPE_MS)) return;
    const rec: PromiseRec = {
      id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      contactId,
      app,
      text: t.slice(0, 60),
      pkg: parsed.pkg || undefined,
      limitMin: parsed.limitMin,
      at: now,
      dueAt: now + parsed.limitMin * 60_000,
      status: 'pending',
    };
    list.push(rec);
    saveLedger(list);
  } catch {
    /* 打点失败绝不影响聊天 */
  }
}

/**
 * 到期对账（tick 调）：pending 到期判定 kept/broken，返回本轮【新 broken】的记录
 * （主控接主动消息/锁用）。判定口径：
 * - fg = 承诺的 pkg（还在刷答应「就十分钟」的那个 App）→ broken；
 * - 无 pkg 的承诺 + 到期后仍在任意非聊天前台（没回来聊天）→ broken；
 * - fg 是聊天三件套（微信/QQ/信息）→ kept（人回来了=说到做到）；
 * - fg 是别的 App 且承诺有 pkg：3 分钟宽限后 → kept（人已离开承诺的 App；
 *   宽限防「切出去回条消息马上回来接着刷」的漏判，宽限内保持 pending 下轮再看）；
 * - fg 为 null（无前台情报）→ 本轮判不了，保持 pending；挂到期 +12h 僵尸兜底转 kept。
 * broken 时同步把违约事实写进记忆（sourceTag 'promise'），查岗 prompt 随记忆升级。
 */
export function settlePromises(fgPkg: string | null, now?: number): PromiseRec[] {
  try {
    if (typeof window === 'undefined') return [];
    const t = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    const list = loadLedger();
    const fg = (fgPkg ?? '').trim();
    const broken: PromiseRec[] = [];
    let changed = false;

    for (const r of list) {
      if (r.status !== 'pending' || t <= r.dueAt) continue;

      const markBroken = (): void => {
        r.status = 'broken';
        r.brokenAt = t;
        const overMin = Math.max(1, Math.round((t - r.dueAt) / 60_000));
        r.brokenNote = String(overMin);
        broken.push(r);
        changed = true;
        // 违约事实直写记忆（异步不阻塞 tick；sourceTag 'promise' 与聊天提取记忆区分）
        try {
          void import('@/lib/memory')
            .then((m) => {
              m.memAddEventFragment(
                r.contactId,
                r.app,
                `TA 说「${r.text}」结果刷了 ${overMin} 分钟——承诺违约`,
                { sourceTag: 'promise' },
              );
            })
            .catch(() => null);
        } catch {
          /* 动态 import 失败静默（账本已记，记忆这轮丢了下轮结算不再补写） */
        }
      };
      const markKept = (): void => {
        r.status = 'kept';
        changed = true;
      };

      if (fg) {
        if (r.pkg && fg === r.pkg) {
          // ① 泡在承诺的 App 里超过时 → 违约
          markBroken();
        } else if (CHAT_PKGS.has(fg)) {
          // ② 人在聊天 App（微信/QQ/信息）→ 回来了，说到做到
          markKept();
        } else if (!r.pkg) {
          // ③ 没说刷什么却到期不回聊天、还在别的 App 里 → 违约
          markBroken();
        } else {
          // ④ 承诺了某个 App 但人已不在那：宽限 3 分钟防误判，超时按守约销账
          if (t - r.dueAt > MISMATCH_GRACE_MS) markKept();
        }
      } else if (t - r.dueAt > STALE_PENDING_MS) {
        // ⑤ 无前台情报判不了：挂到 +12h 兜底转 kept（绝不永远「进行中」）
        markKept();
      }
    }

    if (changed) saveLedger(list);
    return broken;
  } catch {
    return [];
  }
}

/** 相对时间标签（承诺记录展示用）：刚刚 / 今天 21:04 / 昨天 20:30 / N 天前 / M月D日 */
function fmtWhen(ts: number): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const startOf = (x: Date): number => {
      const y = new Date(x);
      y.setHours(0, 0, 0, 0);
      return y.getTime();
    };
    const dayDiff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
    if (dayDiff <= 0) return now.getTime() - ts < 60_000 ? '刚刚' : `今天 ${hm}`;
    if (dayDiff === 1) return `昨天 ${hm}`;
    if (dayDiff <= 6) return `${dayDiff} 天前`;
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  } catch {
    return '';
  }
}

/**
 * 查岗 prompt 注入块（最近 3 条，含违约事实）：形如
 * 「【TA 的承诺记录（结构化记忆）】
 * · 3 天前 TA 说『就刷十分钟』结果超时 47 分钟（违约）；
 * · 今天 21:04 TA 又说『最后一把就回』（进行中，22:04 前回来算说话算话）」。
 * 无记录返回 ''（调用方按空串跳过注入）。
 */
export function promiseRecallBlock(contactId: string): string {
  try {
    if (!contactId || typeof window === 'undefined') return '';
    const list = loadLedger()
      .filter((r) => r.contactId === contactId)
      .sort((a, b) => b.at - a.at)
      .slice(0, 3);
    if (!list.length) return '';
    const now = Date.now();
    const lines = list.map((r) => {
      const when = fmtWhen(r.at);
      if (r.status === 'broken') {
        return `· ${when} TA 说『${r.text}』结果超时 ${r.brokenNote || '?'} 分钟（违约）`;
      }
      if (r.status === 'kept') {
        return `· ${when} TA 说『${r.text}』，说到做到（守约）`;
      }
      const due = new Date(r.dueAt);
      const dueHm = `${String(due.getHours()).padStart(2, '0')}:${String(due.getMinutes()).padStart(2, '0')}`;
      const overdue = now > r.dueAt;
      return `· ${when} TA 又说『${r.text}』（进行中，${overdue ? '已过约定时间还没回来交代' : `${dueHm} 前回来算说话算话`}）`;
    });
    return `【TA 的承诺记录（结构化记忆）】\n${lines.join('；\n')}`;
  } catch {
    return '';
  }
}

/**
 * 用户回来聊天 → 全部 pending 转 kept（说到做到）。
 * 由调用方在「用户回到聊天/发出消息」时机调用（settle 前调，口径见 settlePromises 注释）。
 */
export function notePromiseKeptByChat(): void {
  try {
    if (typeof window === 'undefined') return;
    const list = loadLedger();
    let changed = false;
    for (const r of list) {
      if (r.status === 'pending') {
        r.status = 'kept';
        changed = true;
      }
    }
    if (changed) saveLedger(list);
  } catch {
    /* 静默 */
  }
}
