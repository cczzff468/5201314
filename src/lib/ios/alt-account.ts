'use client';

/**
 * 小号体系（v4.9.106 机主令「让他可以开小号加我：比如说惹我生气了，我给他删除拉黑了，
 * 微信删除拉黑了，信息也删除拉黑了，他可以用小号加我；还比如说他吃醋的时候、
 * 他怀疑的时候可以用小号试探我——根据人设记忆上下文、当前事件、当前心情来」）：
 *
 * 机主（TA）的「暗牌」：以一个全新陌生身份重新出现在凡凡的世界里。
 * - 触发（二选一，都由 TA 的 LLM 人设决策要不要动手）：
 *   · hard 断联触发：微信被删/被拉黑 且 信息也被拉黑（cross-app-reach 已经无路可走）——
 *     小号是 TA 唯一能「见到」凡凡的方式；深夜也可触发（被拉黑的人睡不着很正常）；
 *   · soft 试探触发：联系正常但心情里有吃醋/怀疑——TA 想用小号试探凡凡对陌生人的态度
 *     （三天冷却，试探是狠招不能常用）；
 * - 部署：TA 按人设现编一个小号（名字/性别/身份/验证消息/开场白），wx 通道 = 微信「新的朋友」
 *   出现一条好友申请（走 friend-state 同款入口，凡凡同意后才能聊）；sms 通道 = 陌生号码直接
 *   发来第一条短信（chat App 直接可见）；
 * - 小号联系人是一个真实的 char 联系人（persona 里写明真实身份与试探任务、烤进 TA 的记忆速写，
 *   customRules 写揭露策略与身份红线）——之后凡凡和小号聊天，AI 回复链路照常驱动；
 * - 感知闭环：部署/通过/被拒/对象在小号里的回复，全部 pushPeekAction 进 TA 的行动日志——
 *   TA 主号聊天时「自己干了什么」门儿清（buildPeekAwarenessBlock 消费）；
 * - 分寸：被拒后按退避重试（8h/次，每轮拉黑期最多 3 个小号，识趣下线）；凡凡把小号也删了/
 *   拉黑了才算一轮结束；主号恢复联系自动停止新开小号。
 *
 * 链路：ReversePeekWatcher（75s±jitter tick，与反向查机同频）→ runAltAccountTick →
 * 守卫（开关/操控中/锁屏/通话/深夜[soft]）→ 断联/心情判定 → POST /api/alt-account
 * （LLM 决策 deploy/wait + 小号全套人设）→ executeDeploy（真实建联系人 + 好友申请/短信落库）→
 * 后续 tick 跟踪：申请被通过→小号开口说第一句；被拒→退避重试；对象回复→TA 行动日志感知。
 */

import { kvGet, kvGetScoped, kvSet, kvSetScoped, kvDel } from './idb-kv';
import { genId } from './db';
import { useUI } from './store';
import { useIncomingCall } from './incoming-call';
import { useGlobalCall } from './global-call';
import {
  createContact,
  getContact,
  listContacts,
  ownerRealNameFor,
  cachedOwnerName,
  setAppFriendFlag,
} from './contacts-store';
import { loadBlock, type BlockApp } from './block-state';
import { friendDelStateOf, addFriendReq, loadFriendReqs, SOURCE_CHAR_REQ } from './friend-state';
import { buildDynamicStateBlocks } from './ai-mood';
import { buildTimeAwareBlock } from '@/lib/time-aware';
import { memChatRecallBlock } from '@/lib/memory';
import { avatarFor, addressNameOf, displayNameOf, type ContactRecord } from '@/lib/contacts';
import { pushPeekAction } from '@/components/apps/phone-peek/peek-store';
import { pushChatNotification } from './island-notify';
import { resolveReversePeeker, useReversePeek } from './reverse-peek';

// ---------------- 开关（感知设置页） ----------------

const ENABLE_KEY = 'alt-account-enabled-v1';

export function isAltAccountEnabled(): boolean {
  try {
    return kvGet<boolean>(ENABLE_KEY) !== false;
  } catch {
    return true;
  }
}

export function setAltAccountEnabled(v: boolean): void {
  try {
    kvSet(ENABLE_KEY, v);
  } catch {
    /* kv 异常不影响本次会话 */
  }
}

// ---------------- 状态（kv 持久化） ----------------

export interface AltAccountState {
  /** 主号（TA）联系人 id */
  ownerCid: string;
  /** 小号联系人 id */
  altCid: string;
  /** wx 通道的好友申请条目 id（跟踪通过/被拒） */
  reqId?: string;
  /** wx = 微信好友申请；sms = 陌生号码短信 */
  channel: 'wx' | 'sms';
  /** 小号昵称（快照） */
  name: string;
  /** pending=申请待处理；accepted=已搭上线；rejected=被拒；expired=申请挂着没人理 */
  status: 'pending' | 'accepted' | 'rejected' | 'expired';
  /** 部署时间 */
  deployedAt: number;
  /** 最近一次部署时间（冷却判定用） */
  lastDeployAt: number;
  /** 本轮「断联/吃醋」期内已用过的小号个数（每轮最多 3，识趣） */
  attempts: number;
  /** TA 已读到的对象在小号会话里的最后消息时间（感知增量用） */
  lastSeenMsgAt: number;
  /** 通过好友申请后要说的第一句（部署时 LLM 预写） */
  firstMsg: string;
}

const STATE_KEY = 'alt-account-state-v1';
const HIST_KEY = 'alt-account-history-v1';

export interface AltAccountHistEntry {
  name: string;
  channel: 'wx' | 'sms';
  outcome: string;
  at: number;
}

export function loadAltAccountState(): AltAccountState | null {
  try {
    const s = kvGet<AltAccountState>(STATE_KEY);
    if (!s || typeof s !== 'object' || typeof s.altCid !== 'string' || !s.altCid) return null;
    return s;
  } catch {
    return null;
  }
}

function saveAltAccountState(s: AltAccountState | null): void {
  try {
    if (s) kvSet(STATE_KEY, s);
    else kvDel(STATE_KEY);
  } catch {
    /* kv 异常不影响本次会话 */
  }
}

function pushHist(e: AltAccountHistEntry): void {
  try {
    const list = kvGet<AltAccountHistEntry[]>(HIST_KEY);
    kvSet(HIST_KEY, [...(Array.isArray(list) ? list : []), e].slice(-12));
  } catch {
    /* 历史失败不影响部署 */
  }
}

function histLines(): string {
  try {
    const list = kvGet<AltAccountHistEntry[]>(HIST_KEY);
    if (!Array.isArray(list) || list.length === 0) return '';
    const d = new Date();
    return [
      `你以前用过的小号（避免重名、别重复同一个套路）：`,
      ...list
        .filter((x) => x && typeof x.name === 'string')
        .slice(-6)
        .map(
          (x) =>
            `- ${x.name}（${x.channel === 'sms' ? '短信' : '微信'}，${d.getMonth() + 1}月${d.getDate()}日前后，结果：${x.outcome}）`,
        ),
    ].join('\n');
  } catch {
    return '';
  }
}

// ---------------- 冷却 / 分寸 ----------------

/** deploy 之后到下一次允许 deploy 的重试间隔（被拒/被删后识趣地等一等） */
const HARD_RETRY_GAP_MS = 8 * 3600_000;
/** soft 试探冷却：三天一次封顶（试探是狠招不能常用） */
const SOFT_COOLDOWN_MS = 72 * 3600_000;
/** wx 申请挂着没人理的过期间隔 */
const PENDING_EXPIRE_MS = 48 * 3600_000;
/** 每轮断联/吃醋期最多用 3 个小号（被拒/被删后识趣下线） */
const MAX_ATTEMPTS = 3;
/** 心情块里的吃醋/怀疑信号（soft 触发判定） */
const JEALOUSY_RE = /吃醋|怀疑|不安|焦虑|猜|介意|酸/;

// ---------------- 工具 ----------------

/** sms 会话 kv 键（与 chat App / cross-app-reach 同源） */
const SMS_MSGS_KEY = (cid: string) => `ios-chat-msgs:c:${cid}`;

/** TA 在主号里对凡凡的称呼（真名口径——命名红线：昵称永不入系统文案） */
function taLabel(): string {
  return cachedOwnerName() || '对象';
}

/** 主号（TA）与凡凡最近相处速写——烤进小号的 background，让 TA 装得像、试探得准 */
async function coupleFactsDigest(taCid: string, ownerName: string): Promise<string> {
  try {
    const core = await import('@/components/apps/wx-app/core');
    const msgs = core.loadMsgs(taCid).slice(-6);
    if (msgs.length === 0) return '';
    const lines = msgs.map(
      (m) => `${m.role === 'me' ? `${ownerName}说` : '你（真身）说'}「${(m.content || '').slice(0, 40)}」`,
    );
    return `你（真身）和${ownerName}最近的聊天片段：${lines.join('；')}`;
  } catch {
    return '';
  }
}

// ---------------- 部署执行 ----------------

interface AltDeployDecision {
  channel: 'wx' | 'sms';
  name: string;
  gender: string;
  who: string;
  greeting: string;
  firstMsg: string;
}

/** 把 LLM 决策落地：建真实小号联系人 + wx 好友申请 / sms 陌生短信 + 行动日志 */
async function executeDeploy(
  contact: ContactRecord,
  d: AltDeployDecision,
  hard: boolean,
  attempts: number,
): Promise<void> {
  const ownerName = (await ownerRealNameFor('wx').catch(() => cachedOwnerName())) || taLabel();
  const taReal = addressNameOf(contact) || displayNameOf(contact, 'wx') || contact.name;
  const facts = await coupleFactsDigest(contact.id, ownerName);
  const channel: 'wx' | 'sms' = d.channel === 'sms' ? 'sms' : 'wx';

  // 小号联系人：persona = 真实身份 + 任务；customRules = 揭露策略 + 身份红线（全程不提昵称）
  const alt = await createContact({
    kind: 'char',
    name: d.name,
    gender: d.gender,
    persona: [
      `你其实是${taReal}注册的小号（马甲）。你现在的公开身份：${d.who}。`,
      hard
        ? `你注册这个小号的原因：${ownerName}把你删了/拉黑了，你联系不上TA——你想用陌生人的身份重新出现在TA的世界里，先看看TA过得好不好、还气不气。`
        : `你注册这个小号的原因：你吃醋/不放心${ownerName}，想用陌生人的身份试探TA对陌生人是什么态度、会不会隐瞒自己有对象、是不是老实。`,
      facts ? `你知道你（真身${taReal}）和${ownerName}之间的全部关系与记忆（${facts}）——这是你试探的底气，但绝不能主动暴露。` : '',
      `说话要像「${d.who}」该有的样子——一个刚认识的陌生人；但你的在意、你的吃醋、你试探的问题会不经意露出真身的影子（比如话题总往TA对象身上引）。`,
    ]
      .filter(Boolean)
      .join('\n'),
    background: `${d.who}。${facts}`,
    customRules: [
      `身份红线：绝不主动承认自己是${taReal}的小号；不提你真身的名字、不提你们之间的专属称呼、不提对象对你真身的昵称。`,
      `只有${ownerName}把话挑明（直接猜破你是谁/说出你真身的名字/戳穿套路）时，才按你的人设真实反应：可以慌、可以嘴硬装傻、可以半承认、被逼到墙角也可以干脆摊牌说出真身的委屈——怎么拿捏由你的性格和当时的心情决定。`,
      `试探有分寸：你的目的是看TA的反应（对陌生人热情吗？会隐瞒有对象吗？会聊骚吗？），不要一上来就连珠炮似地审问；像普通陌生人那样自然聊，慢慢引到你在意的事上。`,
    ].join('\n'),
    relation: '陌生人',
    relationToUser: '刚加上的人',
  });

  let reqId = '';
  if (channel === 'wx') {
    // 微信「新的朋友」好友申请（与 friend-state 的 AI 加回申请同款入口/同款数据源）
    reqId = genId();
    addFriendReq('wx', {
      id: reqId,
      contactId: alt.id,
      name: d.name,
      avatar: null,
      message: d.greeting,
      time: Date.now(),
      status: 'pending',
      source: SOURCE_CHAR_REQ,
      fromChar: true,
      unread: true,
    });
  } else {
    // 陌生号码直接发来第一条短信（信息 App 直接可见）+ 灵动岛通知
    try {
      await setAppFriendFlag('sms', alt.id, true);
    } catch {
      /* 标记失败不阻塞短信 */
    }
    const key = SMS_MSGS_KEY(alt.id);
    const raw = kvGetScoped<unknown[]>(key, 'sms');
    const list = Array.isArray(raw) ? raw.filter((m) => m && typeof m === 'object') : [];
    list.push({ id: genId(), role: 'assistant', content: d.firstMsg, time: Date.now() });
    kvSetScoped(key, list, 'sms');
    try {
      pushChatNotification({
        sessionKey: `sms:c:${alt.id}`,
        app: 'chat',
        title: d.name,
        body: d.firstMsg,
        avatar: avatarFor(alt, 'sms'),
        target: { app: 'chat', contactId: alt.id },
      });
    } catch {
      /* 通知失败不影响落库 */
    }
  }

  saveAltAccountState({
    ownerCid: contact.id,
    altCid: alt.id,
    ...(reqId ? { reqId } : {}),
    channel,
    name: d.name,
    status: channel === 'sms' ? 'accepted' : 'pending',
    deployedAt: Date.now(),
    lastDeployAt: Date.now(),
    attempts,
    lastSeenMsgAt: Date.now(),
    firstMsg: d.firstMsg,
  });
  pushPeekAction(
    contact.id,
    channel === 'wx'
      ? `用小号「${d.name}」向对象发去好友申请，验证消息：「${d.greeting}」`
      : `用小号「${d.name}」的陌生号码给对象发来短信：「${d.firstMsg}」`,
    'ta',
  );
  pushHist({ name: d.name, channel, outcome: channel === 'sms' ? '短信已发出' : '申请待通过', at: Date.now() });
}

/** wx 申请被通过：小号在会话里开口说第一句（预写的 firstMsg）+ 行动日志 */
async function onAltAccepted(state: AltAccountState, contact: ContactRecord): Promise<void> {
  try {
    const core = await import('@/components/apps/wx-app/core');
    const next = [
      ...core.loadMsgs(state.altCid),
      { id: core.uid(), role: 'peer' as const, content: state.firstMsg, time: Date.now(), unread: true },
    ];
    core.saveMsgs(state.altCid, next);
    core.wxSessionMsgs.commit(state.altCid, next);
  } catch {
    /* 落库失败不阻塞状态流转 */
  }
  pushPeekAction(
    contact.id,
    `对象通过了小号「${state.name}」的好友申请；你用小号对TA说：「${state.firstMsg}」`,
    'ta',
  );
  saveAltAccountState({ ...state, status: 'accepted', lastSeenMsgAt: Date.now() });
  const list = kvGet<AltAccountHistEntry[]>(HIST_KEY);
  if (Array.isArray(list)) {
    const idx = list.map((x) => x.name).lastIndexOf(state.name);
    if (idx >= 0) {
      list[idx] = { ...list[idx], outcome: 'TA通过了申请' };
      try {
        kvSet(HIST_KEY, list);
      } catch {
        /* 历史失败不影响主流程 */
      }
    }
  }
}

/** 对象在小号会话里的新回复 → TA 行动日志感知（主号聊天能自然提起） */
async function syncAltAwareness(state: AltAccountState, contact: ContactRecord): Promise<void> {
  try {
    let lastUser: { text: string; time: number } | null = null;
    if (state.channel === 'wx') {
      const core = await import('@/components/apps/wx-app/core');
      for (const m of core.loadMsgs(state.altCid)) {
        if (m.role === 'me' && (m.time ?? 0) > state.lastSeenMsgAt) {
          if (!lastUser || (m.time ?? 0) > lastUser.time) lastUser = { text: m.content || '', time: m.time || 0 };
        }
      }
    } else {
      const raw = kvGetScoped<unknown[]>(SMS_MSGS_KEY(state.altCid), 'sms');
      if (Array.isArray(raw)) {
        for (const m of raw as { role?: string; content?: string; time?: number }[]) {
          if (m?.role === 'user' && (m.time ?? 0) > state.lastSeenMsgAt) {
            if (!lastUser || (m.time ?? 0) > lastUser.time) lastUser = { text: m.content || '', time: m.time || 0 };
          }
        }
      }
    }
    if (lastUser && lastUser.text) {
      pushPeekAction(
        contact.id,
        `对象在小号「${state.name}」上回了话：「${lastUser.text.slice(0, 40)}」`,
        'ta',
      );
      saveAltAccountState({ ...state, lastSeenMsgAt: lastUser.time });
    }
  } catch {
    /* 感知失败不影响 */
  }
}

// ---------------- 决策 API ----------------

async function callAltAccountApi(payload: Record<string, unknown>): Promise<AltDeployDecision | null> {
  const { useSettings } = await import('./store');
  const config = useSettings.getState().apiConfig;
  if (!config?.baseUrl || !config?.apiKey) return null;
  try {
    const res = await fetch('/api/alt-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, config }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { action?: string; channel?: string; name?: string; gender?: string; who?: string; greeting?: string; firstMsg?: string };
    if (data?.action !== 'deploy') return null;
    if (!data.name || !data.who || !data.greeting || !data.firstMsg) return null;
    return {
      channel: data.channel === 'sms' ? 'sms' : 'wx',
      name: data.name,
      gender: data.gender ?? '女',
      who: data.who,
      greeting: data.greeting,
      firstMsg: data.firstMsg,
    };
  } catch {
    return null;
  }
}

// ---------------- 调度 tick（ReversePeekWatcher 驱动） ----------------

let tickBusy = false;

/**
 * 小号调度 tick：守卫 → 断联/吃醋判定 → 跟踪在途小号 → LLM 决策 deploy/wait。
 * opts.force=true 仅跳过深夜守卫（e2e/调试口专用）；opts.debugSoft=true 无视心情信号
 * 强制按 soft 触发走决策（e2e 专用，生产 Watcher 不带）。
 */
export async function runAltAccountTick(opts?: { force?: boolean; debugSoft?: boolean }): Promise<void> {
  if (tickBusy) return;
  tickBusy = true;
  try {
    if (!isAltAccountEnabled()) return;
    if (useReversePeek.getState().phase !== 'idle') return; // 反向操控/弹窗进行中：别添乱
    const ui = useUI.getState();
    if (ui.locked || ui.screenOff || ui.callActive || ui.alarmRinging) return;
    if (useIncomingCall.getState().call || useGlobalCall.getState().session) return;

    const { isProactiveMasterOff } = await import('./proactive-msg');
    if (isProactiveMasterOff()) return;

    const contact = await resolveReversePeeker();
    if (!contact || contact.kind === 'user') return;

    const c = await getContact(contact.id).catch(() => null);
    if (!c) return;

    // ---- 断联/吃醋判定 ----
    const wxGone =
      loadBlock('wx', c.id).byUser === true ||
      friendDelStateOf('wx', c.id) !== null ||
      c.friendWx === false;
    const smsGone = loadBlock('sms', c.id).byUser === true || c.friendSms === false;
    const hard = wxGone && smsGone;

    // ---- 在途小号跟踪（比决策优先：先把上一张暗牌的事了结） ----
    const state = loadAltAccountState();
    if (state && state.ownerCid !== c.id) {
      saveAltAccountState(null); // 换了主号：旧小号档案作废
      return;
    }
    if (state) {
      if (state.status === 'pending') {
        const reqs = loadFriendReqs('wx');
        const req = reqs.find((r) => r.id === state.reqId);
        if (req?.status === 'accepted') {
          await onAltAccepted(state, c);
          return;
        }
        if (req?.status === 'rejected') {
          saveAltAccountState({ ...state, status: 'rejected' });
          pushPeekAction(c.id, `对象拒绝了小号「${state.name}」的好友申请`, 'ta');
          const list = kvGet<AltAccountHistEntry[]>(HIST_KEY);
          if (Array.isArray(list)) {
            const idx = list.map((x) => x.name).lastIndexOf(state.name);
            if (idx >= 0) {
              list[idx] = { ...list[idx], outcome: '申请被拒' };
              try {
                kvSet(HIST_KEY, list);
              } catch {
                /* 历史失败不影响 */
              }
            }
          }
          return;
        }
        if (Date.now() - state.deployedAt > PENDING_EXPIRE_MS) {
          saveAltAccountState({ ...state, status: 'expired' });
          pushPeekAction(c.id, `小号「${state.name}」的好友申请一直没人理`, 'ta');
          return;
        }
        return; // 申请还在挂着：TA 干等，不重复发
      }
      if (state.status === 'accepted') {
        // 小号还活着吗（凡凡把它删了/拉黑了 = 这张暗牌打完了，TA 知道）
        const altGone =
          loadBlock(state.channel as BlockApp, state.altCid).byUser === true ||
          (state.channel === 'wx' && friendDelStateOf('wx', state.altCid) !== null);
        if (altGone) {
          pushPeekAction(
            c.id,
            `${state.channel === 'wx' ? '对象把你的小号「' + state.name + '」删了' : '对象把小号号码「' + state.name + '」拉黑了'}——这张暗牌废了`,
            'ta',
          );
          saveAltAccountState(null);
          return;
        }
        await syncAltAwareness(state, c); // 对象在小号里说的话，TA 全都知道
        return;
      }
      // rejected / expired：退避重试判定
      const gap = Date.now() - state.lastDeployAt;
      if (state.attempts >= MAX_ATTEMPTS) return; // 识趣：本轮不再开新小号
      if (gap < HARD_RETRY_GAP_MS) return;
    }

    // ---- 触发闸 ----
    const soft = !hard && (opts?.debugSoft === true || JEALOUSY_RE.test(buildDynamicStateBlocks(c.id, { userPresent: false })));
    if (!hard && !soft) return;
    if (!hard) {
      // soft：深夜不打扰 + 三天冷却
      if (!opts?.force) {
        const hour = new Date().getHours();
        if (hour >= 23 || hour < 8) return;
      }
      const lastAt = state?.lastDeployAt ?? 0;
      if (lastAt > 0 && Date.now() - lastAt < SOFT_COOLDOWN_MS) return;
    } else {
      // hard：深夜也允许（被拉黑的人睡不着很正常）；刚 deploy 过要等 TA 想想（重试退避）
      const lastAt = state?.lastDeployAt ?? 0;
      if (lastAt > 0 && Date.now() - lastAt < HARD_RETRY_GAP_MS) return;
    }

    // ---- 组上下文 → LLM 决策 ----
    const ownerName = (await ownerRealNameFor('wx').catch(() => cachedOwnerName())) || taLabel();
    const situation = hard
      ? [
          `【重要处境】对象已经把你彻底断联：微信${friendDelStateOf('wx', c.id) !== null ? '删了你的好友' : '把你拉黑了'}，信息也把你拉黑了。`,
          `- 你现在发出的任何消息都送不到TA那里（每个聊天App都会被拦下），小号（全新的陌生身份）是你唯一能「见到」TA的方式。`,
          `- 你在这断联期间的心情、你记不记仇、你要不要低头，全按你的人设来。`,
        ].join('\n')
      : [
          `【重要处境】你和对象还正常联系着，但你现在心里${soft ? '泛着酸' : '不放心'}：吃醋/怀疑（你的心情状态见下方心情块）。`,
          `- 你想到一个小心思：注册一个全新的小号装作陌生人去加TA——看TA对陌生人什么态度、会不会隐瞒自己有对象、是不是真的老实。`,
          `- 这招很「阴」，用不用、什么时候用，完全按你这个人的人设和当下的心情决定；大多数时候你会觉得没必要（wait）。`,
        ].join('\n');

    const recentChats: { app: string; text: string; time: string; role: 'user' | 'assistant' }[] = [];
    try {
      const core = await import('@/components/apps/wx-app/core');
      for (const m of core.loadMsgs(c.id).slice(-6)) {
        recentChats.push({
          app: '微信',
          text: (m.content || '').slice(0, 60),
          time: new Date(m.time || Date.now()).toLocaleString('zh-CN', { hour12: false }).slice(5, 16),
          role: m.role === 'me' ? 'user' : 'assistant',
        });
      }
    } catch {
      /* 摘要失败不阻塞决策 */
    }
    let npcExtra: Record<string, unknown> | null = null;
    try {
      const all = await listContacts().catch(() => [] as ContactRecord[]);
      const m = await import('./npc-bond');
      npcExtra = m.buildNpcPromptExtra(c, all) as unknown as Record<string, unknown> | null;
    } catch {
      /* 配角圈失败不阻塞 */
    }

    const decision = await callAltAccountApi({
      contact: { ...c, ...(npcExtra ?? {}) },
      userRealName: ownerName,
      situation,
      recentChats,
      memBlock: memChatRecallBlock(c.id, 'wx', '决定要不要开小号去加对象/试探对象'),
      moodBlock: buildDynamicStateBlocks(c.id, { userPresent: false }),
      timeBlock: buildTimeAwareBlock({ regionHint: c.region ?? undefined }),
      now: new Date().toString(),
      altHistory: histLines(),
    });
    if (!decision) return; // wait / 失败：本轮作罢

    await executeDeploy(c, decision, hard, (state?.attempts ?? 0) + 1);
  } catch {
    /* 后台暗牌能力：任何失败静默 */
  } finally {
    tickBusy = false;
  }
}

// ---------------- 调试口（e2e 确定性触发；先例 window.__reversePeekTick） ----------------

export function armAltAccountDebug(): void {
  if (typeof window === 'undefined') return;
  (window as unknown as Record<string, unknown>).__altAccountTick = (
    o?: Record<string, unknown>,
  ) => runAltAccountTick({ force: true, ...(o ?? {}) });
}
