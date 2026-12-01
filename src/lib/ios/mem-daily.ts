/**
 * 记忆库每日自动归纳（v2.5.10 机主令「记忆库自动归纳——每天把聊天自动总结成记忆条目，越聊越懂你」）
 * ---------------------------------------------------------------------------
 * - 每 Asia/Shanghai 自然日最多跑一次（跨天首轮回话 / 打开记忆面板时惰性触发）；
 * - 对每个有记忆价值的联系人：把最近对话补提为记忆碎片（memExtractNow，静默跳过
 *   「没有可总结的对话/没有新记忆」），再按阈值凝结核心/长期（memAutoThresholdsPass）；
 * - 全程后台静默（不打 toast、不阻塞聊天），失败只 console.warn；
 * - 上次执行结果落 localStorage（记忆面板 SetTab 展示「上次自动归纳」）。
 */
import type { ApiConfig } from '@/lib/ios/store';
import { listContacts } from '@/lib/ios/contacts-store';
import { isPersonGoneEverywhere } from '@/lib/ios/friend-state';
import { memExtractNow, memAutoThresholdsPass } from '@/lib/memory';

/** 每日归纳占位键（localStorage）：值为 'YYYY-MM-DD'（Asia/Shanghai 自然日） */
const DAILY_DAY_KEY = 'mem-daily-auto-day';
/** 每日归纳结果键（localStorage）：{ at, contacts, fragments, cores }（记忆面板展示用） */
const DAILY_STAT_KEY = 'mem-daily-auto-stat';

export interface MemDailyStat {
  /** 上次执行时间戳 */
  at: number;
  /** 触达的联系人数 */
  contacts: number;
  /** 新增记忆碎片数 */
  fragments: number;
  /** 凝结出的核心记忆数 */
  cores: number;
}

/** 当前 Asia/Shanghai 自然日（'YYYY-MM-DD'，与记忆时间锚点同为北京墙上时间） */
function shanghaiDay(ts: number): string {
  const d = new Date(ts + 8 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** 读取上次每日归纳结果（无则 null；记忆面板 SetTab 展示用） */
export function memDailyLastStat(): MemDailyStat | null {
  try {
    const raw = localStorage.getItem(DAILY_STAT_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<MemDailyStat>;
    if (typeof v?.at !== 'number') return null;
    return {
      at: v.at,
      contacts: typeof v.contacts === 'number' ? v.contacts : 0,
      fragments: typeof v.fragments === 'number' ? v.fragments : 0,
      cores: typeof v.cores === 'number' ? v.cores : 0,
    };
  } catch {
    return null;
  }
}

/** 是否已跑过今天（占位检查，零开销直通用） */
function claimedToday(): boolean {
  try {
    return localStorage.getItem(DAILY_DAY_KEY) === shanghaiDay(Date.now());
  } catch {
    return true; // localStorage 不可用（隐私模式等）：不跑，绝不重复轰炸
  }
}

/** 占位今天（跑之前先占，保证当天单次） */
function claimToday(): void {
  try {
    localStorage.setItem(DAILY_DAY_KEY, shanghaiDay(Date.now()));
  } catch {
    /* 隐私模式写失败静默 */
  }
}

/** 单飞保护：同一天只跑一个实例（跨页签/多 App 同时触发） */
let running = false;

/**
 * 每日自动归纳（惰性触发入口）：新的一天 → 后台延迟 8s 静默执行
 * （错开聊天回合的 LLM 请求高峰）；当天已跑 / 正在跑 → 直接返回。
 */
export function memDailyAutoSummarizeMaybe(apiConfig: ApiConfig): void {
  if (running || claimedToday()) return;
  if (!apiConfig || !apiConfig.apiKey || !apiConfig.baseUrl) return;
  claimToday();
  running = true;
  window.setTimeout(() => {
    void runDaily(apiConfig).finally(() => {
      running = false;
    });
  }, 8000);
}

/** 实际执行：遍历有记忆价值的联系人，逐个补提碎片 + 按阈值凝结核心/长期 */
async function runDaily(apiConfig: ApiConfig): Promise<void> {
  const stat: MemDailyStat = { at: Date.now(), contacts: 0, fragments: 0, cores: 0 };
  try {
    const all = await listContacts();
    const people = all.filter((c) => c.kind !== 'user');
    for (const c of people) {
      // 被删好友（两端都不是好友且有过删除）跳过（与记忆面板口径一致）
      try {
        if (await isPersonGoneEverywhere(c.id)) continue;
      } catch {
        /* 状态读取失败按可见处理 */
      }
      // ① 补提最近对话为记忆碎片（没有可总结的对话 / 没有新记忆 → 静默跳过；
      //    触达口径 = 今天有沉淀出新碎片的联系人）
      try {
        const r = await memExtractNow(c.id, apiConfig, null);
        stat.fragments += r.added;
        if (r.added > 0) stat.contacts += 1;
      } catch {
        /* 没有可提的对话/全是重复记忆：正常情况，静默 */
      }
      // ② 按阈值凝结核心/长期（达阈值才触发；与手动「立即总结」同闸门）
      try {
        await memAutoThresholdsPass(c.id, apiConfig, null);
      } catch {
        /* 凝结失败静默（下个窗口重试） */
      }
    }
    try {
      localStorage.setItem(DAILY_STAT_KEY, JSON.stringify(stat));
    } catch {
      /* 隐私模式写失败静默 */
    }
    if (stat.fragments > 0 || stat.contacts > 0) {
      console.info('[memory] 每日自动归纳完成', stat);
    }
  } catch (err) {
    console.warn('[memory] 每日自动归纳失败（明天重试）', err);
  }
}
