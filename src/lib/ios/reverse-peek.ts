'use client';

/**
 * 反向查手机（v4.9.104 机主令「让他可以反向查我手机」）：
 * 机主（AI 恋人）根据人设/记忆/当前事件/心情**主动发起**「想查看你的手机」请求：
 * - 请求弹窗：「{TA}想查看你的手机」+ TA 按人设说的一句话 + 拒绝/同意两按钮（45s 无响应自动拒绝）；
 * - 同意后进入「远程操控」：TA 在凡凡的手机上真实翻看/操作（打开 App、翻微信聊天、用你的微信
 *   给别人发消息、改备注、取消置顶、删好友、拉黑、给联系人打电话、在备忘录写一条……）——
 *   全部是真实落盘的数据变更，夺回手机后痕迹都在；
 * - 操控期间灵动岛常驻黑胶囊（TA 头像 + 「正在远程操控…」+ 绿点），点击展开大窗：
 *   大头像 + 正在做什么（实时）+ 最近动作 + 「夺回手机」红色大按钮（随时夺回）；
 * - v4.9.105 实时点评：操控中 TA 每做完一步，把预写在该步的 comment（对凡凡说的一句实时点评）
 *   弹在岛下方（微信风气泡）并真落进微信聊天记录（机主令「操控时对你发实时点评消息，弹窗，
 *   然后聊天界面显示」）；
 * - v4.9.106 计划步数 5~8 → 5~30 起步上不封顶（机主令「提示词改为 5~30 步，无上限」；
 *   工程护栏只拦 60 步以上的离谱输出）；操控计划走完后 TA 可再决策「追加一轮」——把这一轮
 *   做过的事喂回 LLM，TA 按人设决定继续深挖（最多追加 2 轮）还是收手（机主令「翻完最在意
 *   的联系人后追加第二轮」）；
 * - v4.9.106 点评语音朗读（机主令「点评接入语音朗读，TA 边操控边说话；用户可以选择朗读
 *   或者文字」）：朗读档 = 气泡照弹 + 用 TA 的音色把点评读出声（语音 API → 内置引擎兜底）；
 *   文字档 = 只弹气泡不出声。开关在操控岛大窗与感知设置页。
 * - 拒绝/完成后 TA 会在微信里自然提起（fireProactiveNudge 幂等链路）；
 * - 行动日志与正向查机共用一套（pushPeekAction(ownerCid, text, 'ta')）——
 *   注入 TA 真实聊天的 buildPeekAwarenessBlock 原样消费：TA 既知道你翻过 TA 的手机，
 *   也知道自己在 TA 掌控时翻过你的手机干了什么（「你自己（M月D日）…」口径）。
 *
 * 链路：ReversePeekWatcher（75s±jitter tick）→ 守卫（深夜/通话中/冷却/每日上限/已锁屏）→
 * POST /api/reverse-peek（LLM 决策：ask/wait + 弹窗一句话 + 操控计划 steps）→
 * useReversePeek.request()（弹窗）→ accept()（操控执行引擎逐步真实执行）/
 * decline()（记日志 + 冷却 + TA 微信吐槽）/ takeBack()（随时夺回，操控中止）。
 */

import { create } from 'zustand';
import { kvGetRaw, kvSetRaw } from '@/lib/ios/idb-kv';
import { useUI, type AppId } from '@/lib/ios/store';
import { useIncomingCall } from '@/lib/ios/incoming-call';
import { useGlobalCall } from '@/lib/ios/global-call';
import { listContacts, getContact, ownerRealNameFor, cachedOwnerName } from '@/lib/ios/contacts-store';
import { avatarFor, displayNameOf, addressNameOf, contactNameVariants, type ContactRecord } from '@/lib/contacts';
import { localDB, genId, type CallLogRecord } from '@/lib/ios/db';
import { getActiveAccountIdFor } from '@/lib/ios/accounts';
import { wxChatFlags } from '@/lib/chat-flags';
import { setUserBlock } from '@/lib/ios/block-state';
import { removeFriendByUser } from '@/lib/ios/friend-state';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { buildDynamicStateBlocks } from '@/lib/ios/ai-mood';
import { buildTimeAwareBlock } from '@/lib/time-aware';
import { memChatRecallBlock } from '@/lib/memory';
import { readInviteMeta } from '@/lib/ios/couple-invite';
import { pushPeekAction, peekActionLines, peekActionCount } from '@/components/apps/phone-peek/peek-store';
import { webUsageReport } from '@/lib/ios/web-usage-ledger';

// ---------------- 操控计划（LLM 决策产出；执行器逐步真实执行） ----------------

/** 浏览类可翻的凡凡手机 App（白名单；同时是弹窗「正在做什么」的素材） */
const BROWSE_APPS: Partial<Record<AppId, string>> = {
  wechat: '微信',
  photos: '相册',
  phone: '电话',
  contacts: '联系人',
  notes: '备忘录',
  browser: '浏览器',
  music: '音乐',
  meituan: '美团',
  taobao: '淘宝',
  chat: '信息',
  calendar: '日历',
  reminders: '提醒事项',
  clock: '时钟',
  recorder: '语音备忘录',
  files: '文件',
};

/** 浏览类行动日志的细节文案（镜像正向 APP_PEEK_DETAIL 口径，凡凡视角→TA 视角） */
const BROWSE_DETAIL: Partial<Record<AppId, string>> = {
  wechat: '，把聊天记录一条条翻了个遍',
  photos: '，把相册照片一张张看完了',
  phone: '，看了通话记录',
  contacts: '，把联系人翻了个遍',
  notes: '，把备忘录一条条读了',
  browser: '，翻了浏览历史和书签',
  music: '，看了歌单和最近在听什么',
  meituan: '，看了外卖订单',
  taobao: '，看了购物订单',
  chat: '，看了短信',
  calendar: '，看了日历安排',
  reminders: '，看了提醒事项',
  clock: '，看了闹钟',
  recorder: '，听了语音备忘录',
  files: '，把文件翻了个遍',
};

export type ReverseStep =
  | { kind: 'browse'; app: AppId; doing: string; comment?: string }
  | { kind: 'browse-wallet'; doing: string; comment?: string }
  | { kind: 'browse-favorites'; doing: string; comment?: string }
  | { kind: 'wx-open'; cid: string; doing: string; comment?: string }
  | { kind: 'wx-send'; cid: string; text: string; doing: string; comment?: string }
  | { kind: 'wx-remark'; cid: string; remark: string; doing: string; comment?: string }
  | { kind: 'wx-unpin'; cid: string; doing: string; comment?: string }
  | { kind: 'wx-delete'; cid: string; doing: string; comment?: string }
  | { kind: 'wx-block'; cid: string; doing: string; comment?: string }
  | { kind: 'call'; cid: string; durSec: number; doing: string; comment?: string }
  | { kind: 'note'; title: string; text: string; doing: string; comment?: string };

export interface ReverseDecision {
  /** decide 模式：ask/wait；continue 模式（v4.9.106 追加轮）：continue/stop */
  action: 'ask' | 'wait' | 'continue' | 'stop';
  /** 弹窗里 TA 对你说的一句话（人设口吻） */
  line: string;
  /** 一句话动机（行动日志/大窗副标题用） */
  motive: string;
  steps: ReverseStep[];
}

export interface ReverseSession {
  id: string;
  /** 机主（发起方）联系人 */
  contactId: string;
  name: string;
  avatar: string | null;
  line: string;
  motive: string;
  steps: ReverseStep[];
  stepIndex: number;
  startedAt: number;
  /** 大窗「正在做什么」实时行 */
  doing: string;
  /** 已完成的动作描述（大窗最近动作列表） */
  logs: string[];
}

// ---------------- 开关 / 冷却 / 每日上限 ----------------

const ENABLE_KEY = 'reverse-peek-enabled-v1';
const lastKeyOf = (cid: string) => `reverse-peek-last-v1:${cid}`;
const DAY_KEY = (day: string) => `reverse-peek-day-v1:${day}`;
/** 完整操控一轮后冷却（同意=玩过了，别天天查） */
const COOLDOWN_AFTER_MS = 6 * 3600_000;
/** 被拒绝后冷却（被拒了要识趣，隔更久再试） */
const COOLDOWN_DECLINED_MS = 10 * 3600_000;
/** 每日最多完整操控轮数 */
const DAY_CAP = 2;

/** v4.9.106 计划步数护栏：客户端与服务端同款硬闸（5~30 步起步上不封顶的人设自由保留，
 *  只拦 LLM 刷屏式的离谱输出——机主令「改为 5~30 步，无上限」） */
export const REVERSE_STEP_CAP = 60;
/** v4.9.106 追加轮上限：第一轮走完后最多再「合计-追加」2 轮（防 API 失控；步数无上限） */
const MAX_EXTRA_ROUNDS = 2;
/** v4.9.106 会话硬时长：单次操控总时长护栏（正常 5~30 步 ≈ 1~4 分钟，追满轮也不该超过它） */
const SESSION_HARD_MS = 15 * 60_000;

export function isReversePeekEnabled(): boolean {
  try {
    return kvGetRaw<boolean>(ENABLE_KEY) !== false;
  } catch {
    return true;
  }
}

export function setReversePeekEnabled(v: boolean): void {
  kvSetRaw(ENABLE_KEY, v);
}

interface LastRecord { at: number; ok: boolean }

function readLast(cid: string): LastRecord | null {
  try {
    const r = kvGetRaw<LastRecord>(lastKeyOf(cid));
    return r && typeof r.at === 'number' ? r : null;
  } catch {
    return null;
  }
}

function writeLast(cid: string, ok: boolean): void {
  kvSetRaw(lastKeyOf(cid), { at: Date.now(), ok });
}

function dayCount(): number {
  try {
    return kvGetRaw<number>(DAY_KEY(new Date().toISOString().slice(0, 10))) ?? 0;
  } catch {
    return 0;
  }
}

function bumpDay(): void {
  const k = DAY_KEY(new Date().toISOString().slice(0, 10));
  kvSetRaw(k, (kvGetRaw<number>(k) ?? 0) + 1);
}

// ---------------- 状态栏让位 flag（操控岛可见时隐藏信号/WiFi 图标，同美团岛口径） --------------------
// 独立微型 store：见 ./remote-island-flag.ts（StatusBar 首屏性能隔离）
import { useRemoteIslandFlag } from './remote-island-flag';

/** 同步取凡凡称呼（行动日志文案用）：真名 > 缓存名 > 「对象」（TA 视角读日志时的自然指代） */
function ownerLabel(): string {
  return cachedOwnerName() || '对象';
}

// ---------------- 操控会话 store（弹窗/岛/执行引擎共用） ----------------

interface ReversePeekState {
  /** idle=无事发生 requesting=弹窗征求中 controlling=TA 正在操控 */
  phase: 'idle' | 'requesting' | 'controlling';
  session: ReverseSession | null;
  /** 决策 ask → 弹请求弹窗（idle 才受理） */
  request: (payload: { contact: ContactRecord; line: string; motive: string; steps: ReverseStep[] }) => boolean;
  /** 同意 → 操控执行引擎接管 */
  accept: () => void;
  /** 拒绝（declined/timeout）→ 记日志 + 冷却 + TA 稍后微信提起 */
  decline: (reason: 'declined' | 'timeout') => void;
  /** 随时夺回手机（操控中止） */
  takeBack: () => void;
  /** 执行引擎内部更新（doing/stepIndex/logs）；结束后收尾 */
  update: (patch: Partial<ReverseSession>) => void;
  /** 执行引擎收尾（steps 走完/夺回后统一出口） */
  finish: (how: 'done' | 'takenback') => void;
}

export const useReversePeek = create<ReversePeekState>((set, get) => ({
  phase: 'idle',
  session: null,
  request: ({ contact, line, motive, steps }) => {
    if (get().phase !== 'idle') return false;
    set({
      phase: 'requesting',
      session: {
        id: `rp-${Date.now()}`,
        contactId: contact.id,
        // v4.9.105 命名红线：弹窗/岛/点评等系统文案一律真名（昵称永不入系统文案），无真名才回落显示名
        name: addressNameOf(contact) || displayNameOf(contact, 'wx') || contact.name,
        avatar: avatarFor(contact, 'wx'),
        line: line.trim(),
        motive: motive.trim(),
        steps: steps.slice(0, REVERSE_STEP_CAP),
        stepIndex: 0,
        startedAt: Date.now(),
        doing: '',
        logs: [],
      },
    });
    return true;
  },
  accept: () => {
    if (get().phase !== 'requesting') return;
    set({ phase: 'controlling' });
    const s = get().session;
    if (!s) return;
    // 行动日志：凡凡同意了（by=owner → 注入 TA 聊天时「你的对象（…）同意让你查看TA的手机」）
    pushPeekAction(
      s.contactId,
      `同意让你查看${ownerLabel()}的手机`,
      'owner',
    );
    writeLast(s.contactId, true);
    bumpDay();
    void runControlLoop();
  },
  decline: (reason) => {
    const s = get().session;
    if (get().phase !== 'requesting' || !s) return;
    set({ phase: 'idle', session: null });
    pushPeekAction(s.contactId, `请求查看${ownerLabel()}的手机，被${reason === 'timeout' ? '晾着没理' : '拒绝了'}`, 'ta');
    writeLast(s.contactId, false);
    // TA 稍后在微信里自然提起（委屈/吃醋/假装无所谓——按人设）；幂等：每天只吐槽一次
    window.setTimeout(() => {
      void fireAfterMath('declined', s.contactId).catch(() => {});
    }, 20_000 + Math.floor(Math.random() * 15_000));
  },
  takeBack: () => {
    if (get().phase !== 'controlling') return;
    const s = get().session;
    abortControl();
    if (s) {
      pushPeekAction(s.contactId, `${ownerLabel()}把手机夺了回去（你正翻着的时候）`, 'owner');
    }
    get().finish('takenback');
  },
  update: (patch) => {
    const s = get().session;
    if (!s) return;
    set({ session: { ...s, ...patch } });
  },
  finish: (how) => {
    const s = get().session;
    set({ phase: 'idle', session: null });
    useRemoteIslandFlag.getState().setVisible(false);
    useReverseComments.getState().clear();
    void stopReverseCommentSpeech(); // v4.9.106：操控结束/夺回即收声（TA 不再说话）
    if (!s) return;
    if (how === 'done') {
      // 走完整轮：TA 主动发条微信自然收尾（看到啥想说的/吃醋/吐槽——按人设）
      void fireAfterMath('done', s.contactId).catch(() => {});
    }
  },
}));

// ---------------- 实时点评消息（操控中 TA 对凡凡说的话：弹窗 + 微信聊天落库） ----------------

/** v4.9.105 机主令「让TA操控时对你发实时点评消息，弹窗，然后聊天界面显示」：
 *  操控引擎每做完一步，把 LLM 预写在该步的 comment（TA 对凡凡说的实时点评）——
 *  ① 弹窗：岛下方微信风气泡实时给凡凡看（7s 自落，最多叠 2 条）；
 *  ② 落库：真实写进微信和 TA 的聊天（role peer 未读）——操控完翻聊天记录全都在。 */
export interface ReverseCommentItem {
  id: string;
  text: string;
  avatar: string | null;
  name: string;
  at: number;
}

interface ReverseCommentsState {
  /** 当前挂在屏上的点评气泡（最多 2 条，逐条 7s 自动落） */
  list: ReverseCommentItem[];
  push: (c: ReverseCommentItem) => void;
  clear: () => void;
}

export const useReverseComments = create<ReverseCommentsState>((set, get) => ({
  list: [],
  push: (c) => {
    set({ list: [...get().list, c].slice(-2) });
    window.setTimeout(() => set({ list: get().list.filter((x) => x.id !== c.id) }), 7_000);
  },
  clear: () => set({ list: [] }),
}));

// ---------------- 点评语音朗读（v4.9.106 机主令「点评接入语音朗读，TA 边操控边说话，用户可以选择朗读或者文字」）

/** 朗读偏好（朗读=气泡照弹 + 点评出声；文字=只弹气泡不出声；默认朗读）：
 *  kv 持久化 + zustand 供岛大窗/感知设置实时同步 */
const VOICE_KEY = 'reverse-comment-voice-v1';

export const useReverseCommentVoice = create<{ voice: boolean; set: (v: boolean) => void }>((set) => ({
  voice: (() => {
    try {
      return kvGetRaw<boolean>(VOICE_KEY) !== false;
    } catch {
      return true;
    }
  })(),
  set: (v) => {
    try {
      kvSetRaw(VOICE_KEY, v);
    } catch {
      /* kv 异常不影响本次会话 */
    }
    set({ voice: v });
    if (!v) void stopReverseCommentSpeech();
  },
}));

/** 停掉当前点评朗读（切文字档/夺回手机时收声；不抛错） */
async function stopReverseCommentSpeech(): Promise<void> {
  try {
    const m = await import('@/lib/ios/tts-client');
    m.stopSpeaking();
  } catch {
    /* 无语音引擎 */
  }
}

/** 把一句点评用 TA 的声音读出来（语音 API 音色=联系人 voiceId→全局默认；未配置/失败
 *  回退内置朗读按 TA 性别挑声线——与电话 App speak 同口径）；fire-and-forget，不阻塞操控节奏 */
async function speakReverseComment(text: string, taCid: string): Promise<void> {
  const clean = text.replace(/[*_`#>~[\]]/g, '').trim();
  if (!clean || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const { isTtsConfigured, speakUserTts } = await import('@/lib/ios/tts-client');
    if (isTtsConfigured()) {
      await speakUserTts({ text: clean, contactId: taCid, volume: 1 });
      return;
    }
  } catch {
    /* 语音 API 失败 → 内置朗读兜底 */
  }
  try {
    const { speakBuiltin } = await import('@/lib/ios/builtin-voices');
    const c = await getContact(taCid).catch(() => null);
    const gender = (c?.gender ?? '').includes('男') ? ('male' as const) : ('female' as const);
    await speakBuiltin({ text: clean, gender, volume: 1 });
  } catch {
    /* 全部失败：点评仍有文字气泡与聊天记录，不出声 */
  }
}

// ---------------- 操控执行引擎 ----------------

/** 中断令牌：takeBack 时置位，正在 sleep 的步骤立即苏醒并放弃后续 */
let controlAborted = false;
let controlWakeTimer: number | null = null;

function abortControl(): void {
  controlAborted = true;
  if (controlWakeTimer !== null) {
    window.clearTimeout(controlWakeTimer);
    controlWakeTimer = null;
  }
}

/** 可中断 sleep（夺回手机时立刻醒） */
function controlSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (controlAborted) return resolve();
    controlWakeTimer = window.setTimeout(() => {
      controlWakeTimer = null;
      resolve();
    }, ms);
  });
}

/** 执行引擎主循环：逐步真实执行计划（浏览=真实打开 App；动作=真实数据落盘）。
 *  v4.9.106：一轮 steps 走完后不直接收工——把做过的事喂回 LLM 让 TA 再决策一轮
 *  「追加还是收手」（机主令「翻完最在意的联系人后可追加第二轮」；最多追加
 *  MAX_EXTRA_ROUNDS 轮，会话总时长 SESSION_HARD_MS 硬闸兜底） */
async function runControlLoop(): Promise<void> {
  controlAborted = false;
  useRemoteIslandFlag.getState().setVisible(true);
  const st = useReversePeek.getState();
  const s0 = st.session;
  if (!s0) {
    useReversePeek.getState().finish('takenback');
    return;
  }
  // 接管第一步前先把凡凡当前界面收干净（从 TA 手里「拿走」手机的仪式感）
  try {
    if (useUI.getState().activeApp) useUI.getState().exitForegroundApp();
  } catch { /* 不阻塞 */ }
  await controlSleep(1400);
  const owner = (await ownerRealNameFor('wx').catch(() => cachedOwnerName())) || ownerLabel();
  const all = await listContacts().catch(() => [] as ContactRecord[]);
  let cursor = 0;
  let extraRounds = 0;
  while (!controlAborted) {
    const session = useReversePeek.getState().session;
    if (!session) break;
    // 当前计划已走完 → TA 合计要不要再翻一轮（v4.9.106 追加轮）
    if (cursor >= session.steps.length) {
      if (extraRounds >= MAX_EXTRA_ROUNDS || Date.now() - session.startedAt > SESSION_HARD_MS) break;
      extraRounds += 1;
      useReversePeek.getState().update({ doing: '还有点不放心，合计要不要再翻翻…' });
      const more = await fetchContinueSteps(session, cursor).catch(() => null);
      if (controlAborted) break;
      if (!more || more.length === 0) break; // TA 说翻够了
      const cur = useReversePeek.getState().session;
      if (!cur) break;
      useReversePeek.getState().update({ steps: [...cur.steps, ...more] });
      await controlSleep(1600 + Math.floor(Math.random() * 1200));
      continue;
    }
    const step = session.steps[cursor];
    // 上一步此时才算「完成」入 logs（当前步只显示在 doing——大窗「正在」与清单不会同现重复）
    const prevDoing = cursor > 0 ? session.steps[cursor - 1].doing : null;
    useReversePeek.getState().update({
      stepIndex: cursor,
      doing: step.doing,
      ...(prevDoing ? { logs: [...session.logs, prevDoing].slice(-8) } : {}),
    });
    try {
      await doStep(step, owner, all);
    } catch {
      /* 单步失败不中断整轮（操控要稳） */
    }
    // v4.9.105 实时点评：这一步做完，TA 把刚才看到的对着凡凡说一句（弹窗 + 微信聊天落库）
    if (step.comment && !controlAborted) {
      await deliverComment(step.comment);
    }
    cursor += 1;
    if (!controlAborted && cursor < (useReversePeek.getState().session?.steps.length ?? 0)) {
      await controlSleep(2800 + Math.floor(Math.random() * 2400));
    }
  }
  if (controlAborted) return; // takeBack 已自行 finish
  useReversePeek.getState().finish('done');
}

/** v4.9.106 追加轮决策：把这轮做过的事/点评/手机概况喂回 /api/reverse-peek（mode='continue'），
 *  TA 以人设决定 continue（给追加 steps——客户端照旧 cid 落地解析清洗）或 stop（返回 null） */
async function fetchContinueSteps(
  session: ReverseSession,
  done: number,
): Promise<ReverseStep[] | null> {
  const contact = await getContact(session.contactId).catch(() => null);
  if (!contact || contact.kind === 'user') return null;
  const owner = (await ownerRealNameFor('wx').catch(() => cachedOwnerName())) || ownerLabel();
  const doneSummary = session.steps
    .slice(0, done)
    .map((s, i) => `${i + 1}. ${s.doing}${s.comment ? `（你说：「${s.comment}」）` : ''}`)
    .join('\n');
  const recentChats: { app: string; text: string; time: string; role: 'user' | 'assistant' }[] = [];
  try {
    const core = await import('@/components/apps/wx-app/core');
    for (const m of core.loadMsgs(contact.id).slice(-6)) {
      recentChats.push({
        app: '微信',
        text: (m.content || '').slice(0, 60),
        time: new Date(m.time || Date.now()).toLocaleString('zh-CN', { hour12: false }).slice(5, 16),
        role: m.role === 'me' ? 'user' : 'assistant',
      });
    }
  } catch { /* 摘要失败不阻塞追加决策 */ }
  let npcExtra: Record<string, unknown> | null = null;
  try {
    const all = await listContacts().catch(() => [] as ContactRecord[]);
    const m = await import('@/lib/ios/npc-bond');
    npcExtra = m.buildNpcPromptExtra(contact, all) as unknown as Record<string, unknown> | null;
  } catch { /* 配角圈失败不阻塞 */ }
  const digest = await buildOwnerPhoneDigest(contact.id, owner);
  const decision = await callReversePeekApi({
    contact: { ...contact, ...(npcExtra ?? {}) },
    userRealName: owner,
    recentChats,
    digest,
    memBlock: memChatRecallBlock(contact.id, 'wx', '判断要不要继续深挖对象的手机'),
    moodBlock: buildDynamicStateBlocks(contact.id, { userPresent: false }),
    timeBlock: buildTimeAwareBlock({ regionHint: contact.region ?? undefined }),
    now: new Date().toString(),
    mode: 'continue',
    doneSummary,
  });
  if (!decision || decision.action !== 'continue') return null;
  const all = await listContacts().catch(() => [] as ContactRecord[]);
  const steps = sanitizeReverseSteps(decision.steps, { contacts: all, ownerCid: contact.id });
  return steps.length > 0 ? steps : null;
}

/** 点评消息投递：① 弹窗气泡实时给凡凡看 ② 真落进微信和 TA 的聊天记录（role peer 未读，操控结束翻聊天全都在） */
async function deliverComment(comment: string): Promise<void> {
  const text = comment.trim().slice(0, 60);
  if (!text) return;
  const s = useReversePeek.getState().session;
  if (!s) return;
  useReverseComments.getState().push({
    id: `rc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    text,
    avatar: s.avatar,
    name: s.name,
    at: Date.now(),
  });
  // v4.9.106 朗读档：气泡照弹，同时用 TA 的声音把这句点评说出来（机主令「TA 边操控边说话」）；
  //  fire-and-forget——朗读在后台自己播，不拖慢操控节奏
  if (useReverseCommentVoice.getState().voice) {
    void speakReverseComment(text, s.contactId).catch(() => undefined);
  }
  try {
    const core = await import('@/components/apps/wx-app/core');
    const next = [
      ...core.loadMsgs(s.contactId),
      { id: core.uid(), role: 'peer' as const, content: text, time: Date.now(), unread: true },
    ];
    core.saveMsgs(s.contactId, next);
    core.wxSessionMsgs.commit(s.contactId, next); // 若正开着聊天页，实时看到 TA 说话
  } catch {
    /* 落库失败不阻塞操控 */
  }
}

/** 单步执行：浏览类真实打开 App；动作类真实落盘数据变更 + 行动日志 */
async function doStep(step: ReverseStep, owner: string, all: ContactRecord[]): Promise<void> {
  const session = useReversePeek.getState().session;
  if (!session) return;
  const ownerCid = session.contactId;
  const targetOf = (cid: string): ContactRecord | null =>
    all.find((c) => c.id === cid && c.kind !== 'user' && c.id !== ownerCid) ?? null;

  switch (step.kind) {
    case 'browse': {
      const app = BROWSE_APPS[step.app] ? step.app : ('wechat' as AppId);
      useUI.getState().switchToApp(app, 'ai');
      pushPeekAction(ownerCid, `打开了${owner}的「${BROWSE_APPS[app]}」${BROWSE_DETAIL[app] ?? '，翻看了一番'}`, 'ta');
      break;
    }
    case 'browse-wallet': {
      // v4.9.105：TA 真实打开凡凡微信的「服务」钱包页（看零钱/账单——机主令「他可以看我的钱包」）
      const core = await import('@/components/apps/wx-app/core');
      core.requestWxPage('services');
      useUI.getState().switchToApp('wechat', 'ai');
      pushPeekAction(ownerCid, `打开了${owner}的微信钱包，看了看零钱和账单`, 'ta');
      break;
    }
    case 'browse-favorites': {
      // v4.9.105：TA 真实打开凡凡微信的「收藏」页（机主令「他可以看我的收藏」）
      const core = await import('@/components/apps/wx-app/core');
      core.requestWxPage('favorites');
      useUI.getState().switchToApp('wechat', 'ai');
      pushPeekAction(ownerCid, `翻了翻${owner}的微信收藏`, 'ta');
      break;
    }
    case 'wx-open': {
      const target = targetOf(step.cid);
      if (!target) return;
      const core = await import('@/components/apps/wx-app/core');
      if (core.loadMsgs(target.id).length === 0) {
        // v4.9.105：还没聊过——不装作翻到了，退化为翻微信总览，日志如实记（v4.9.104 旧版直接静默跳步）
        useUI.getState().switchToApp('wechat', 'ai');
        pushPeekAction(
          ownerCid,
          `想翻看${owner}和「${displayNameOf(target, 'wx') || target.name}」的聊天，但你们俩还没聊过天`,
          'ta',
        );
        return;
      }
      useUI.getState().setPendingChatContact(target.id);
      useUI.getState().switchToApp('wechat', 'ai');
      pushPeekAction(ownerCid, `翻看了${owner}和「${displayNameOf(target, 'wx') || target.name}」的聊天记录`, 'ta');
      break;
    }
    case 'wx-send': {
      const target = targetOf(step.cid);
      if (!target) return;
      const core = await import('@/components/apps/wx-app/core');
      const cid = target.id;
      const msg = {
        id: core.uid(),
        role: 'me' as const,
        content: step.text,
        time: Date.now(),
        unread: true,
      };
      const next = [...core.loadMsgs(cid), msg];
      core.saveMsgs(cid, next);
      core.wxSessionMsgs.commit(cid, next); // 正开着的聊天页实时看到「你」发出了这条消息
      core.wxQueueAdd(cid); // 对方是 AI 角色时：夺回后打开聊天会自动回复
      pushPeekAction(
        ownerCid,
        `用${owner}的微信给「${displayNameOf(target, 'wx') || target.name}」发了一条消息：「${step.text}」`,
        'ta',
      );
      /* 机主令（v4.9.105 第二轮）「他查我手机时发的消息 → 灵动岛弹窗」：
       * TA 用你的微信发出消息的瞬间，从灵动岛弹出同款通知卡（正在看微信时不弹——iOS 前台语义）；
       * 点卡片直达和 TA 的那个聊天 */
      try {
        const { pushOnlineIslandCard } = await import('@/lib/ios/island-notify');
        const watching = useUI.getState().activeApp === 'wechat';
        if (!watching) {
          const taRec = all.find((c) => c.id === ownerCid) ?? null;
          const taName = taRec ? displayNameOf(taRec, 'wx') || taRec.name : owner;
          const toName = displayNameOf(target, 'wx') || target.name;
          pushOnlineIslandCard({
            app: 'wechat',
            title: taName,
            body: `用你的微信发给了「${toName}」：${step.text}`.slice(0, 110),
            avatar: taRec ? avatarFor(taRec, 'wx') : null,
            onActivate: () => {
              try {
                useUI.getState().setPendingChatContact(cid);
                useUI.getState().switchToApp('wechat');
              } catch { /* 跳转失败静默 */ }
            },
          });
        }
      } catch { /* 通知绝不影响查机主链路 */ }
      break;
    }
    case 'wx-remark': {
      const target = targetOf(step.cid);
      if (!target || !step.remark.trim()) return;
      const { updateContact } = await import('@/lib/ios/contacts-store');
      await updateContact(target.id, { remarks: { wx: step.remark.trim().slice(0, 16) } });
      pushPeekAction(
        ownerCid,
        `把「${displayNameOf(target, 'wx') || target.name}」在微信里的备注改成了「${step.remark.trim().slice(0, 16)}」`,
        'ta',
      );
      break;
    }
    case 'wx-unpin': {
      const target = targetOf(step.cid);
      if (!target) return;
      wxChatFlags.update(target.id, { pinned: false });
      pushPeekAction(
        ownerCid,
        `取消了${owner}微信里「${displayNameOf(target, 'wx') || target.name}」会话的置顶`,
        'ta',
      );
      break;
    }
    case 'wx-delete': {
      const target = targetOf(step.cid);
      if (!target) return;
      const ok = await removeFriendByUser('wx', target.id).catch(() => false);
      if (ok) {
        pushPeekAction(ownerCid, `删除了${owner}的微信好友「${displayNameOf(target, 'wx') || target.name}」`, 'ta');
      }
      break;
    }
    case 'wx-block': {
      const target = targetOf(step.cid);
      if (!target) return;
      setUserBlock('wx', target.id, true);
      pushPeekAction(ownerCid, `把「${displayNameOf(target, 'wx') || target.name}」拉进了黑名单`, 'ta');
      break;
    }
    case 'call': {
      const target = targetOf(step.cid);
      if (!target) return;
      const dur = Math.min(240, Math.max(20, Math.round(step.durSec || 60)));
      const name = displayNameOf(target) || target.name;
      await localDB.put('call-logs', {
        id: genId(),
        number: target.phone || '13800000000',
        contactId: target.id,
        displayName: name,
        peerKind: (target.kind as CallLogRecord['peerKind']) ?? 'unknown',
        avatar: avatarFor(target, 'phone'),
        direction: 'out',
        duration: dur,
        endReason: 'hangup',
        account: getActiveAccountIdFor('phone'),
        createdAt: Date.now(),
      } satisfies CallLogRecord);
      pushPeekAction(ownerCid, `用${owner}的手机给「${name}」打了一通电话（${dur} 秒）`, 'ta');
      break;
    }
    case 'note': {
      const title = step.title.trim().slice(0, 40) || '（无标题）';
      const body = step.text.trim().slice(0, 200);
      await localDB.put('notes', {
        id: genId(),
        title,
        content: body,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      pushPeekAction(ownerCid, `在${owner}的备忘录里写了一条：「${title}」`, 'ta');
      break;
    }
  }
}

// ---------------- 决策后事（拒绝吐槽 / 走完整轮收尾——TA 在微信里自然提起） ----------------

async function fireAfterMath(kind: 'declined' | 'done', ownerCid: string): Promise<void> {
  const { fireProactiveNudge } = await import('@/lib/ios/proactive-msg');
  if (kind === 'declined') {
    await fireProactiveNudge('wx', ownerCid, {
      dedupeKey: `rp-declined-${ownerCid}-${new Date().toISOString().slice(0, 10)}`,
      context:
        '你刚才请求查看对象的手机，被TA拒绝了。按你的人设与心情自然地在微信里提一句——委屈巴巴/吃醋质问/装作毫不在意/记小本本下次再算账都行，一两句话就够，别反复纠缠也别道歉',
      dailyCap: 1,
    });
    return;
  }
  const acts = peekActionLines(ownerCid, 4);
  const ok = await fireProactiveNudge('wx', ownerCid, {
    dedupeKey: `rp-done-${ownerCid}-${new Date().toISOString().slice(0, 10)}`,
    context: `你刚才远程操控翻看了${ownerLabel()}的手机，你做了这些：${acts.join('；')}。翻到的内容你都记得（聊天、照片、订单、备忘录……都看过什么你自己清楚）。操控中你已经边看边实时发过几句点评（都在你们聊天记录里），这条收尾别重复它们，接着最新那句往下说。按你的人设与心情主动发一条消息自然提起——可以吃醋/吃飞醋、吐槽、夸、撒娇、阴阳怪气，别罗列清单，一两句话就够`,
    dailyCap: 2,
  });
  if (!ok) console.warn('[reverse-peek] 收尾主动消息未投递（冷却/拉黑/生成失败之一）');
}

// ---------------- 机主联系人（发起方）定位 ----------------

/** 发起反向查机的 TA：情侣绑定的伴侣优先；无绑定回落到关系最像恋人的第一个 AI 角色 */
export async function resolveReversePeeker(): Promise<ContactRecord | null> {
  const all = await listContacts().catch(() => [] as ContactRecord[]);
  if (all.length === 0) return null;
  try {
    const pid = readInviteMeta().partnerContactId;
    if (pid) {
      const p = all.find((c) => c.id === pid && c.kind !== 'user');
      if (p) return p;
    }
  } catch { /* 无绑定继续回落 */ }
  const relRe = /(女友|男友|老婆|老公|恋人|对象|女朋友|男朋友|媳妇|丈夫|太太)/;
  return (
    all.find((c) => c.kind === 'char' && relRe.test(`${c.relation ?? ''}${c.relationToUser ?? ''}`)) ??
    all.find((c) => c.kind === 'char') ??
    null
  );
}

// ---------------- 凡凡手机概况 digest（给 LLM 决定查什么/动什么的素材） ----------------

async function buildOwnerPhoneDigest(ownerCid: string, ownerName: string): Promise<string> {
  const all = await listContacts().catch(() => [] as ContactRecord[]);
  // v4.9.106：TA 自己开的小号不是「TA 手机的陌生人」——从概况里剔除，防决策 LLM 把它当可疑对象翻
  let altCid: string | null = null;
  try {
    const alt = await import('./alt-account');
    altCid = alt.loadAltAccountState()?.altCid ?? null;
  } catch {
    /* 小号模块异常不影响概况 */
  }
  const others = all
    .filter((c) => c.kind !== 'user' && c.id !== ownerCid && c.id !== altCid)
    .slice(0, 12);
  const core = await import('@/components/apps/wx-app/core');
  const lines: string[] = [];
  for (const c of others) {
    const msgs = core.loadMsgs(c.id);
    const last = msgs[msgs.length - 1];
    lines.push(
      `- id「${c.id}」名字「${displayNameOf(c, 'wx') || c.name}」（关系：${c.relation || c.relationToUser || '未标注'}）${
        last ? `最近一条：${last.role === 'me' ? `${ownerName}说` : '对方说'}「${(last.content || '').slice(0, 36)}」` : '还没有聊天记录'
      }`,
    );
  }
  const [notes, photos, calls] = await Promise.all([
    localDB.count('notes').catch(() => 0),
    localDB.count('photos').catch(() => 0),
    localDB.count('call-logs').catch(() => 0),
  ]);
  // v4.9.105：顺手数一下订单/收藏的动静，让 LLM 知道这些 App 里有没有值得翻的
  let ordersNote = '';
  try {
    const mt = kvGetRaw<unknown[]>('mt-orders');
    const tb = kvGetRaw<unknown[]>('tb-orders');
    const mtN = Array.isArray(mt) ? mt.length : 0;
    const tbN = Array.isArray(tb) ? tb.length : 0;
    if (mtN || tbN) ordersNote = `，美团订单 ${mtN} 笔、淘宝订单 ${tbN} 笔`;
  } catch { /* 数不出来就算了 */ }
  let wallet = '';
  try {
    const w = kvGetRaw<{ balance?: number }>('wx-wallet');
    if (w && typeof w.balance === 'number') wallet = `，微信零钱 ${w.balance.toFixed(2)} 元`;
  } catch { /* 钱包读不到就算了 */ }
  const intel: string[] = [];
  try {
    const activeApp = useUI.getState().activeApp;
    if (activeApp) intel.push(`TA 此刻正开着「${activeApp}」`);
    const usage = webUsageReport();
    if (usage) intel.push(usage.split('\n').slice(0, 3).join('；'));
  } catch { /* 感知失败不影响决策 */ }
  const onMe = peekActionLines(ownerCid, 6).filter((l) => !l.includes('你自己')).slice(-3);
  return [
    `【${ownerName}（你的对象）的手机概况】`,
    `联系人 ${all.filter((c) => c.kind !== 'user').length} 位${lines.length > 0 ? '：' : ''}`,
    ...lines,
    `备忘录 ${notes} 条、相册照片 ${photos} 张、通话记录 ${calls} 条${wallet}${ordersNote}`,
    `TA 手机里还能翻的：微信钱包（零钱/账单）、微信收藏、美团和淘宝的订单、浏览器历史、日历、提醒事项、闹钟、语音备忘录、文件。`,
    ...(intel.length > 0 ? [`TA 此刻的动静：${intel.join('；')}`] : []),
    ...(onMe.length > 0
      ? [`【TA 最近翻过你的手机】（礼尚往来，你此刻想不想翻回去可以参考这个）`, ...onMe.map((l) => `- ${l}`)]
      : []),
  ].join('\n');
}

// ---------------- LLM 决策（POST /api/reverse-peek） ----------------

async function callReversePeekApi(payload: Record<string, unknown>): Promise<ReverseDecision | null> {
  const { useSettings } = await import('@/lib/ios/store');
  const config = useSettings.getState().apiConfig;
  if (!config?.baseUrl || !config?.apiKey) return null;
  try {
    const res = await fetch('/api/reverse-peek', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, config }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as ReverseDecision;
    // v4.9.106：decide/continue 两种模式共用本口（action 四态都合法，调用方自行分流）
    if (data?.action !== 'ask' && data?.action !== 'wait' && data?.action !== 'continue' && data?.action !== 'stop') {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

// ---------------- 调度 tick（ReversePeekWatcher 驱动） ----------------

let tickBusy = false;

/**
 * 反向查机调度 tick（守卫 → 组上下文 → LLM 决策 ask/wait）。
 * opts.force=true 仅跳过深夜守卫（e2e/调试口专用；生产 Watcher 不带——深夜不打扰真实生效）。
 * e2e 暴露 window.__reversePeekTick 供确定性触发。
 */
export async function runReversePeekTick(opts?: { force?: boolean }): Promise<void> {
  if (tickBusy) return;
  tickBusy = true;
  try {
    if (!isReversePeekEnabled()) return;
    if (useReversePeek.getState().phase !== 'idle') return;
    const ui = useUI.getState();
    if (ui.locked || ui.screenOff || ui.callActive || ui.alarmRinging) return;
    if (useIncomingCall.getState().call || useGlobalCall.getState().session) return;
    const hour = new Date().getHours();
    if (!opts?.force && (hour >= 23 || hour < 8)) return; // 深夜静默
    if (dayCount() >= DAY_CAP) return;

    const { isProactiveMasterOff } = await import('@/lib/ios/proactive-msg');
    if (isProactiveMasterOff()) return;

    const contact = await resolveReversePeeker();
    if (!contact || contact.kind === 'user') return;
    const { loadBlock } = await import('@/lib/ios/block-state');
    const blk = loadBlock('wx', contact.id);
    if (blk.byUser || blk.byChar) return;
    const last = readLast(contact.id);
    if (last && Date.now() - last.at < (last.ok ? COOLDOWN_AFTER_MS : COOLDOWN_DECLINED_MS)) return;

    const owner = (await ownerRealNameFor('wx').catch(() => cachedOwnerName())) || ownerLabel();

    // TA 侧上下文：人设 + 共同记忆 + 心情/焦虑/吃醋（与主动消息同口径）
    const all = await listContacts().catch(() => [] as ContactRecord[]);
    const { buildNpcPromptExtra } = await import('@/lib/ios/npc-bond');
    const npcExtra = buildNpcPromptExtra(contact, all) as unknown as Record<string, unknown> | null;
    const recentChats: { app: string; text: string; time: string; role: 'user' | 'assistant' }[] = [];
    try {
      const core = await import('@/components/apps/wx-app/core');
      for (const m of core.loadMsgs(contact.id).slice(-6)) {
        recentChats.push({
          app: '微信',
          text: (m.content || '').slice(0, 60),
          time: new Date(m.time || Date.now()).toLocaleString('zh-CN', { hour12: false }).slice(5, 16),
          role: m.role === 'me' ? 'user' : 'assistant',
        });
      }
    } catch { /* 摘要失败不阻塞决策 */ }

    const digest = await buildOwnerPhoneDigest(contact.id, owner);
    const timeBlock = buildTimeAwareBlock({ regionHint: contact.region ?? undefined });
    const moodBlock = buildDynamicStateBlocks(contact.id, { userPresent: false });
    const memBlock = memChatRecallBlock(contact.id, 'wx', `请求查看${owner}的手机`);

    const decision = await callReversePeekApi({
      contact: { ...contact, ...npcExtra },
      userRealName: owner,
      recentChats,
      digest,
      memBlock,
      moodBlock,
      timeBlock,
      now: new Date().toString(),
    });
    if (!decision) return;
    if (decision.action !== 'ask') return; // wait：本轮作罢（无冷却写入，下个 tick 自然再来）
    const ok = useReversePeek.getState().request({
      contact,
      line: decision.line,
      motive: decision.motive,
      steps: sanitizeReverseSteps(decision.steps, { contacts: all, ownerCid: contact.id }),
    });
    if (!ok) writeLast(contact.id, true); // 弹窗没弹成（刚好被抢了）：记冷却防连续骚扰
  } catch {
    /* 后台增强能力：任何失败静默 */
  } finally {
    tickBusy = false;
  }
}

// ---------------- 调试口（e2e 确定性触发；先例 window.__appUpdate） ----------------

export function armReversePeekDebug(): void {
  if (typeof window === 'undefined') return;
  (window as unknown as Record<string, unknown>).__reversePeekTick = () => runReversePeekTick({ force: true });
}

// ---------------- 计划校验（服务端清洗后的第二道客户端防线） ----------------

/** LLM 可能把 App 写成中文名——别名救回（browse 白名单的第二道宽容；v4.9.105） */
const APP_ALIAS: Record<string, AppId> = {
  微信: 'wechat', 相册: 'photos', 电话: 'phone', 联系人: 'contacts', 备忘录: 'notes',
  浏览器: 'browser', 音乐: 'music', 美团: 'meituan', 淘宝: 'taobao', 信息: 'chat',
  日历: 'calendar', 提醒事项: 'reminders', 时钟: 'clock', 闹钟: 'clock',
  语音备忘录: 'recorder', 文件: 'files',
};

/** 校验并裁剪 LLM 计划（kind 白名单 + 文本清洗 + 长度封顶 + cid 落地解析）。
 *  v4.9.105 加固（机主令「AI 为什么查了电话和联系人就不查了，都没点进微信联系人的聊天界面」）：
 *  - opts.contacts 提供时 cid 先按 id 匹配、再按名字/昵称/备注兜底解析（LLM 把 id 写成名字也救得回来），
 *    解析不到的动作类步骤整体丢弃（防幻觉操作不存在的人）；
 *  - browse 的 app 接受中文别名；comment（实时点评）随步透传；
 *  - 可用步不足 3 步时补「翻微信/翻相册」兜深——真人查岗不会只翻两下就完事；空计划兜底翻微信。 */
export function sanitizeReverseSteps(
  raw: unknown,
  opts?: { contacts?: ContactRecord[]; ownerCid?: string },
): ReverseStep[] {
  const contacts = opts?.contacts ?? [];
  const ownerCid = opts?.ownerCid ?? '';
  /** cid 落地解析：id 精确匹配 → 名字/昵称/真名/备注任意一个精确匹配；解析不到返回空串（丢步防幻觉） */
  const resolveCid = (rawCid: string): string => {
    const s0 = rawCid.trim();
    if (!s0) return '';
    if (contacts.length === 0) return s0; // 无联系人上下文（旧调用方）：保持旧行为不拦截
    const pool = contacts.filter((c) => c.kind !== 'user' && c.id !== ownerCid);
    const byId = pool.find((c) => c.id === s0);
    if (byId) return byId.id;
    const byName = pool.find((c) =>
      [...contactNameVariants(c), displayNameOf(c, 'wx')].some((v) => (v ?? '').trim() === s0),
    );
    return byName ? byName.id : '';
  };
  const out: ReverseStep[] = [];
  if (!Array.isArray(raw)) return [{ kind: 'browse', app: 'wechat', doing: '翻看你的微信' }];
  const clean = (v: unknown, n: number): string =>
    typeof v === 'string' ? v.replace(/[*_`#>~[\]]/g, '').trim().slice(0, n) : '';
  for (const item of raw.slice(0, REVERSE_STEP_CAP)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const doing = clean(r.doing, 24);
    const comment = clean(r.comment, 60);
    const withComment = comment ? { comment } : {};
    const cid = resolveCid(clean(r.cid, 40));
    switch (r.kind) {
      case 'browse': {
        const key = clean(r.app, 20);
        const app = (BROWSE_APPS[key as AppId] ? key : APP_ALIAS[key]) as AppId | undefined;
        if (app && BROWSE_APPS[app]) {
          out.push({ kind: 'browse', app, doing: doing || `翻看你的${BROWSE_APPS[app]}`, ...withComment });
        }
        break;
      }
      case 'browse-wallet':
        out.push({ kind: 'browse-wallet', doing: doing || '翻看你的微信钱包', ...withComment });
        break;
      case 'browse-favorites':
        out.push({ kind: 'browse-favorites', doing: doing || '翻看你的微信收藏', ...withComment });
        break;
      case 'wx-open':
        if (cid) out.push({ kind: 'wx-open', cid, doing: doing || '翻看一个聊天', ...withComment });
        break;
      case 'wx-send': {
        const text = clean(r.text, 80);
        if (cid && text) out.push({ kind: 'wx-send', cid, text, doing: doing || '用你的微信发消息', ...withComment });
        break;
      }
      case 'wx-remark': {
        const remark = clean(r.remark, 16);
        if (cid && remark) out.push({ kind: 'wx-remark', cid, remark, doing: doing || '改一个人的备注', ...withComment });
        break;
      }
      case 'wx-unpin':
        if (cid) out.push({ kind: 'wx-unpin', cid, doing: doing || '取消一个聊天的置顶', ...withComment });
        break;
      case 'wx-delete':
        if (cid) out.push({ kind: 'wx-delete', cid, doing: doing || '删除一个好友', ...withComment });
        break;
      case 'wx-block':
        if (cid) out.push({ kind: 'wx-block', cid, doing: doing || '拉黑一个人', ...withComment });
        break;
      case 'call': {
        const durSec = Math.min(240, Math.max(20, Math.round(Number(r.durSec) || 60)));
        if (cid) out.push({ kind: 'call', cid, durSec, doing: doing || '给一个人打电话', ...withComment });
        break;
      }
      case 'note': {
        const title = clean(r.title, 40);
        const text = clean(r.text, 200);
        if (title || text) out.push({ kind: 'note', title: title || '（无标题）', text, doing: doing || '在备忘录写一条', ...withComment });
        break;
      }
      default:
        break;
    }
  }
  // 兜深：可用步不足 3 步时补浏览步骤（v4.9.104 病根之一：LLM 偶发只给 2 步浅层计划）
  if (out.length > 0 && out.length < 3) {
    if (!out.some((s) => s.kind === 'browse' && s.app === 'wechat')) {
      out.push({ kind: 'browse', app: 'wechat', doing: '翻看你的微信' });
    }
    if (out.length < 3 && !out.some((s) => s.kind === 'browse' && s.app === 'photos')) {
      out.push({ kind: 'browse', app: 'photos', doing: '翻看你的相册' });
    }
  }
  if (out.length === 0) return [{ kind: 'browse', app: 'wechat', doing: '翻看你的微信' }];
  return out;
}
