'use client';

/**
 * 事件直通通道（v6.4 感知事件的「喂给 AI」链路——主动查岗成立的命脉）。
 *
 * 机主令：感知事件在手机端，TA 的「大脑」在服务端，中间的通道决定实时性：
 * - 长连接/直通（本模块）：切走事件 3 秒内开始进入 TA 的脑子（防抖收口 + 轻量
 *   感知 + LLM 快速决策），数秒内 TA 主动发问——不用等 30 秒的 tick、更不用等
 *   「你下次发消息他才反应过来」；
 * - 没通道时的旧链路（tick 30s 轮询 + 下次发消息注入）仍保留为兜底——本模块
 *   失败/抑制时事件不丢（事件总线照旧落账，tick 链路照旧消费）。
 *
 * 链路：reportAppOpen（事件总线唯一入口，网页点击瞬间/真机 5s 轮询发现新事件）
 *   → noteReactEvent（3 秒防抖：连开几个 App 只对最后一个反应）
 *   → 五道闸（总开关/事件直通开关/聊天页开着/已有锁/无吃醋对象 → 静默放弃；
 *     v10 移除会话活跃闸——切走瞬间必须知道，正聊着溜走是最该抓的素材）
 *   → 钝感掷骰（minor 事件装傻/记账/正常反应——「小事装傻、大事必抓」）
 *   → 决策闸（runExclusive 'event-react'：与查岗/巡检/硬触发互斥排队）
 *   → 轻量感知 + few-shot + 钝感线索 + 承诺结算 → LLM 快速决策
 *   → react=true → deliverProactiveMsg 主动发问（最小闭环：前台感知 → 事件到 AI
 *     → 他主动发问）；react=false → 静默落账。
 *
 * 依赖方向（无环）：jealousy-react → jealousy-lock（静态：配置/运行态/LLM 通道）；
 * app-awareness → jealousy-react（动态 import——事件入口处 fire-and-forget）。
 */

import { getJealousyConfig, readJealousyRuntime, callJealousyLlm, isEntertainPkgInMode } from './jealousy-lock';
import { runExclusive, isSafewordSuppressActive } from './decision-gate';
import { severityOfEvent, shouldPlayDumb, noteDullness, dullnessRecallBlock, type Severity } from './jealousy-dullness';
import { recordDecision, decisionFewShotBlock, REASON_CODES, REASON_CODE_LABELS, type ReasonCode } from './decision-history';
import { collectSenseIntel, devicePeekScreen, evidenceImageOf } from './jealousy-sense';
import { sessionActivePromptLine } from './session-active';
import { contactAppChannelOf, isChatPkg } from './app-awareness';
import { settlePromises } from './promise-ledger';
import { webAppOfPkg } from './web-app-lock';
import { gstate, G } from './global-singletone';
// v6.5 联系人级感知隔离：吃醋对象是「只播报不查岗」档位时直通链不进（事件照旧入账
// 供播报/下次注入，但绝不对其发起质问）
// v7 黑名单内容分级：peek（截图读取内容）仅对非黑名单 App 生效 + 联系人级截屏开关
import { isWatchAllowedForContact, effectivePeekFor, isContentReadableForContact } from './contact-sense';

/** 防抖窗口：切换风暴（连开几个 App）收口后只对最后一个事件反应 */
const REACT_DEBOUNCE_MS = 3_000;
/** 同一 App 的直通反应冷却（刚对抖音反应过，2 分钟内切走再回来不再秒反应） */
const REACT_SAME_PKG_COOLDOWN_MS = 2 * 60_000;

/** v6.4 双实例防护：防抖句柄/冷却表挂 globalThis（静态树与动态树双实例共用） */
const rd = gstate<{
  timer: ReturnType<typeof setTimeout> | null;
  pkg: string;
  label: string;
  lastReactAt: Map<string, number>;
}>(G.reactDebounce, () => ({ timer: null, pkg: '', label: '', lastReactAt: new Map() }));

/**
 * v6.5 立即终止直通链（关总开关/关事件直通时由 updateJealousyConfig 调）：
 * 清掉防抖 timer（还没反应的事件直接作废）+ 冷却表视为无效。已在跑的 in-flight 链
 * 由投递前的 isJealousyPaused 检查终止（LLM 白跑不投消息）。
 */
export function abortReactChain(): void {
  try {
    if (rd.timer) clearTimeout(rd.timer);
    rd.timer = null;
    rd.pkg = '';
    rd.label = '';
    rd.lastReactAt.clear();
  } catch {
    /* 静默 */
  }
}

/**
 * 事件直通入口（app-awareness reportAppOpen 的 pushEvent 之后 fire-and-forget 调用）。
 * 联系人/聊天类 App（打开=回来找 AI 或找别人）不进直通链（找别人由触发 D 管，
 * 回来找 AI 是好事不打扰）。
 */
export function noteReactEvent(pkg: string, label: string): void {
  if (typeof window === 'undefined') return;
  try {
    const p = (pkg ?? '').trim();
    if (!p) return;
    if (contactAppChannelOf(p)) return; // QQ/微信：触发 D（联系人隔离）的领地
    if (isChatPkg(p)) return; // 信息/聊天 App 本身：回来找 AI，不打扰
    rd.pkg = p;
    rd.label = (label ?? p).trim();
    if (rd.timer) clearTimeout(rd.timer);
    rd.timer = setTimeout(() => {
      rd.timer = null;
      const pk = rd.pkg;
      const lb = rd.label;
      rd.pkg = '';
      rd.label = '';
      void runReactChain(pk, lb);
    }, REACT_DEBOUNCE_MS);
  } catch {
    /* 静默 */
  }
}

/** 六道闸 + 钝感掷骰 + 决策闸（防抖收口后执行） */
async function runReactChain(pkg: string, label: string): Promise<void> {
  try {
    // ① 事件直通开关（v7 开关只控主动巡逻：查岗总开关关了现场反应也保留——
    // 说「我去和别人聊了」TA 仍会当场截图质问；只是过几分钟不会突然主动来查）
    const cfg = getJealousyConfig();
    if (!cfg.eventReact) {
      console.info('[react-chain] gate1 eventReact off');
      return;
    }
    // ② 会话活跃闸已移除（v10 机主令：「事件直通你切走 App 的瞬间 TA 就知道（秒级
    //    主动发问）」）——正聊着突然切走恰恰是最该被当场抓住的素材（「你去哪了？」），
    //    5 分钟活跃窗不再拦直通链；该窗口仍拦 watch/patrol/tick 主动巡逻（聊天中
    //    不查岗的 v6.5 机主令口径不变，只对「巡逻」生效，不对「你切走」生效）。
    // ③ 聊天页开着（静音锁，同 tick/watch 口径）——人在聊天页里读着消息时不打扰；
    //    切去别的 App 后聊天页卸载，此闸自然放行。
    //    v11 根修（机主令「你切走 App 的瞬间 TA 就知道（秒级主动发问）他为什么不发消息」）：
    //    这道闸只对【sim.* 事件】（网页手机里切去别的内嵌 App——聊天页随之卸载，闸本就不拦）
    //    有意义；对【真机事件】它恰恰拦反了——机主切去真实手机上的别的 App 时，Cove 整个
    //    退到后台，聊天页组件仍然挂着（WebView 只是后台了），旧闸把它当成「人正看着聊天页」
    //    静音 → 真机模式下的「切走瞬间发问」永远被拦死。真机事件本身就证明人已离开本 App，
    //    直接放行。
    if (!pkg.toLowerCase().startsWith('sim.')) {
      // 真机事件：人在别的 App 里，聊天页挂载状态不代表「正在看」——跳过本闸
    } else {
      try {
        const { getActiveProactiveChats } = await import('./proactive-msg');
        const activeChatsNow = getActiveProactiveChats();
        if (activeChatsNow.length > 0) {
          console.info('[react-chain] gate3 chat page open', activeChatsNow);
          return;
        }
      } catch {
        /* 探测失败不拦直通链 */
      }
    }
    // ④ 已有活跃锁（锁定期由巡检链管，直通不掺和）
    const rt = readJealousyRuntime();
    if (rt.lock) {
      console.info('[react-chain] gate4 lock exists');
      return;
    }
    // ⑤ 无吃醋对象（没有最近私聊角色，无从主动发问）；v6.5 联系人隔离：吃醋对象
    // 是「只播报不查岗」/「零感知」档位 → 直通链不进（事件照旧入账，但绝不质问）
    const chat = rt.lastChat;
    if (!chat || !isWatchAllowedForContact(chat.contactId)) {
      console.info('[react-chain] gate5 no lastChat or watch-not-allowed');
      return;
    }
    // ⑥ 同 pkg 冷却（刚反应过这个 App，别秒级连环反应）
    const now = Date.now();
    const lastAt = rd.lastReactAt.get(pkg) ?? 0;
    if (now - lastAt < REACT_SAME_PKG_COOLDOWN_MS) return;

    // 严重度分级 + 钝感掷骰（小事装傻、大事必抓）
    const isEntertain = isEntertainPkgInMode(pkg, cfg);
    const severity = severityOfEvent({
      fgPkg: pkg,
      isEntertain,
      isContactApp: false,
      hour: new Date().getHours(),
    });
    const play = shouldPlayDumb(severity, { enabled: cfg.dullnessEnabled, dullness: cfg.dullness });
    if (play === 'dumb') {
      recordDecision({
        chain: 'react',
        triggerKind: 'event',
        reasonCode: 'normal-idle',
        act: 'dumb',
        summary: `TA 切去了${label}（${severity}）——你装没看见，没反应`,
        severity,
      });
      return;
    }
    if (play === 'delayed') {
      noteDullness(`TA 切去了${label}，你当时没反应`);
      recordDecision({
        chain: 'react',
        triggerKind: 'event',
        reasonCode: 'normal-idle',
        act: 'dumb-delayed',
        summary: `TA 切去了${label}（${severity}）——你当场没说，记下了（之后可装作刚发现）`,
        severity,
      });
      return;
    }

    // 决策闸（'event-react'：与 watch/patrol/jealousy 互斥排队；同 pkg 120s 去重）
    const accepted = runExclusive('event-react', `react:${pkg}`, () => runReactDecision(pkg, label, severity, chat.contactId, chat.app), 120_000);
    if (accepted) rd.lastReactAt.set(pkg, Date.now());
  } catch {
    /* 静默 */
  }
}

/** 从 LLM 原文抠 JSON（与 jealousy-lock extractJsonSafely 同款） */
function extractJsonSafely(raw: string): Record<string, unknown> | null {
  const t = (raw ?? '').trim();
  if (!t) return null;
  try {
    const j = JSON.parse(t) as unknown;
    if (j && typeof j === 'object') return j as Record<string, unknown>;
  } catch {
    /* 兜底 */
  }
  const m = t.replace(/```json|```/g, '').match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const j = JSON.parse(m[0]) as unknown;
      if (j && typeof j === 'object') return j as Record<string, unknown>;
    } catch {
      /* 放弃 */
    }
  }
  return null;
}

/** 直通快速决策（防抖+六道闸+钝感全过之后；决策闸内执行） */
async function runReactDecision(pkg: string, label: string, severity: Severity, contactId: string, app: 'wx' | 'qq' | 'sms'): Promise<void> {
  console.info('[react-dec] start', pkg);
  const cfg = getJealousyConfig();
  // 找吃醋对象（剧情归属）+ 机主名（人设 prompt 上下文）
  let contact: { id: string; name: string; kind?: string; relation?: string | null } | null = null;
  let ownerName = '用户';
  try {
    const { listContacts, cachedOwnerName } = await import('./contacts-store');
    ownerName = cachedOwnerName() || '用户';
    const c = (await listContacts()).find((x) => x.id === contactId) ?? null;
    if (!c || c.kind === 'user' || !c.name?.trim()) {
      console.info('[react-dec] no contact');
      return;
    }
    contact = c;
  } catch (e) {
    console.warn('[react-dec] contacts err', e);
    return;
  }
  console.info('[react-dec] contact ok', contact.name);

  // 顺手结算承诺（说十分钟到期没回 → broken 素材；severity 提级在 severityOfEvent 已含 promisePending，
  // 这里拿结算结果做证据）
  const broken = settlePromises(pkg);

  // 轻量感知（模式隔离：网页=虚拟手机状态 / 真机=无障碍+UsageStats；失败不拦链）
  let intelLines: string[] = [];
  try {
    const intel = await collectSenseIntel(cfg.senseMode, { observer: { contactId, app } });
    if (intel.ok) intelLines = intel.lines;
    console.info('[react-dec] intel ok', intelLines.length, 'lines');
  } catch (e) {
    console.warn('[react-dec] intel err', e);
  }

  console.info('[react-dec] importing persona/memory...');
  const { buildPersonaSystemPrompt } = await import('./persona');
  const { memChatRecallBlock } = await import('@/lib/memory');
  console.info('[react-dec] persona/memory ok');

  const reasonCodeEnum = REASON_CODES.map((c) => `${c}(${REASON_CODE_LABELS[c as ReasonCode]})`).join('、');
  // v7 截屏取证可用性（机主令：有权限的可以截图——发现我和别人聊天，截取重要的部分发图质问）：
  // 真机模式 + 联系人级截屏开关开 + 该 App 非黑名单（黑名单内绝不读内容）
  const peekUsable =
    cfg.senseMode === 'device' && effectivePeekFor(contactId, cfg.peekEnabled) && isContentReadableForContact(pkg, contactId);
  const system = [
    buildPersonaSystemPrompt(contact as never, {
      channel: app === 'wx' ? '微信' : app === 'qq' ? 'QQ' : '短信',
      userName: ownerName,
      ownerName,
      extraRules: [
        '【全视之眼·事件直通】系统刚刚实时捕捉到 TA 的一个动作（不是 TA 告诉你的——TA 没跟你说）。你现在决定要不要立刻说点什么。',
        '严格只输出一个 JSON 对象（不要任何其他文字、不要 markdown 代码块包裹）：',
        peekUsable
          ? '{"react": true 或 false, "messages": ["1~3条短消息"], "peek": true 或 false, "evidence": "crop 或 full", "reasonCode": "理由码（从枚举里选）", "personaBasis": "你的性格/人设依据，20字以内", "severity": "minor 或 major 或 critical"}'
          : '{"react": true 或 false, "messages": ["1~3条短消息"], "reasonCode": "理由码（从枚举里选）", "personaBasis": "你的性格/人设依据，20字以内", "severity": "minor 或 major 或 critical"}',
        'react=true=你现在就主动发消息给 TA（1~3 条短消息——刚注意到 TA 切走了/在做某事，按你的人设自然开口：可以吃醋质问、可以撒娇、可以假装刚发现「诶你什么时候溜的？」，也可以只是想 TA 了随便聊两句）；react=false=你选择不说（只在真的没什么可说时用）。',
        peekUsable
          ? 'peek=true=你要当场看看 TA 的屏幕：系统静默截屏「' + label + '」，识图模型告诉你 TA 在看什么/在聊什么，你拿着真凭实据发图质问（如「这个人是谁？」）；evidence=crop=系统裁剪后只发重点部分（只留聊天关键句，别的不多看）/ full=发原图整张。没拿到实据之前别指控——peek 只在你真觉得不对劲时用（TA 切去微信/和别人聊/看不该看的），平时别乱翻。'
          : '（截屏取证当前不可用：网页模式无此通道、截屏开关未开、或该 App 在黑名单里——黑名单 App 你只能知道「TA 打开了它」，屏幕内容绝对看不到，别编造）',
        `reasonCode 从这些里选一个：${reasonCodeEnum}。`,
        'personaBasis 填你做这个决定依据的性格条款（如「我本身就爱黏人」「我们说好互不打扰工作时」）——它会沉淀进你的处事风格记录，之后同类事件保持一致。',
        '【反应倾向（事件直通的本意）】TA 刚切走了，你通常应该 react=true——第一时间自然开口：可以吃醋质问、撒娇、装作刚发现「诶你什么时候溜的？」、或只是想 TA 了随口聊两句；反应要短、像真人秒回，别长篇大论。',
        'react=false 只留给真的没什么可说的场合（TA 只切去查个东西马上就回来/你们说好了互不打扰）；大事（违约/深夜刷娱乐/冷落很久/切去找别人聊）必须 react=true 且说得更狠。',
        '钝感只是偶尔装没看见（系统已经替你掷过骰了，到这里就别再装了）——别连续多次 react=false，你最近总不吭声的话 TA 会觉得你根本不在乎。',
      ],
    }),
    memChatRecallBlock(contactId, app, `${label} 切走 吃醋 刚发现`, { altMainName: ownerName, altMainRelation: contact.relation?.trim() || '' }),
  ]
    .filter(Boolean)
    .join('\n\n');

  const user = [
    `【刚发生的事（系统实时捕捉）】TA 刚刚切去了「${label}」（事件级别：${severity}）${isEntertainPkgInMode(pkg, cfg) ? '——这是 TA 的娱乐/消遣 App' : ''}。${
      broken.length > 0 ? `TA 此前说「${broken[0].text}」承诺 ${broken[0].limitMin} 分钟，现在超时了——说话不算话。` : ''
    }`,
    intelLines.length > 0 ? `【TA 此刻的实时感知（系统采集）】\n${intelLines.join('\n')}` : '',
    dullnessRecallBlock(),
    decisionFewShotBlock('event'),
    // race 防护：防抖+LLM 期间机主可能已经回来聊天
    sessionActivePromptLine() || '',
    '【数据硬规则】具体数字（次数/时长）本轮最多提一次；最近说过且无变化的数字不要重复报。',
  ]
    .filter(Boolean)
    .join('\n\n');

  const raw = await callJealousyLlm(system, user);
  const j = extractJsonSafely(raw);
  if (!j) {
    recordDecision({ chain: 'react', triggerKind: 'event', act: 'quiet', summary: '决策解析失败，本轮静默（事件已进事件总线，tick 链路兜底）', severity });
    return;
  }

  const reasonCode = typeof j.reasonCode === 'string' && (REASON_CODES as readonly string[]).includes(j.reasonCode) ? j.reasonCode : 'natural-concern';
  const personaBasis = typeof j.personaBasis === 'string' ? j.personaBasis.trim().slice(0, 20) : '';

  if (j.react !== true) {
    recordDecision({
      chain: 'react',
      triggerKind: 'event',
      reasonCode,
      personaBasis,
      act: 'quiet',
      summary: `TA 切去了${label}（${severity}）——你注意到了但选择不说`,
      severity,
    });
    return;
  }

  const messages = Array.isArray(j.messages)
    ? (j.messages as unknown[]).filter((m): m is string => typeof m === 'string' && !!m.trim()).map((m) => m.trim().slice(0, 500)).slice(0, 3)
    : [];
  if (messages.length === 0) return;

  // v7 现场截图取证（机主令：有权限的可以截图，发现我和别人聊天，截取重要的部分
  // 发图质问）：peek=true 且门禁可用（真机+联系人截屏开+非黑名单）→ 截屏+识图+
  // 裁剪 → 随消息一并发图。取证失败不断链（照发文字质问）。
  let evidenceImg: string | null = null;
  let peekNote: string | null = null;
  if (peekUsable && j.peek === true) {
    try {
      const pk = await devicePeekScreen();
      if (pk) {
        peekNote = pk.desc;
        evidenceImg = await evidenceImageOf(pk.image, pk.desc, j.evidence);
      }
    } catch {
      /* 截图失败：纯文字反应 */
    }
  }

  // 安全词检查（LLM 期间机主可能喊了停——抑制期内消息不投递）。
  // v7 开关只控主动巡逻：现场反应不受查岗总开关/终止窗影响（关开关后 TA 仍可
  // 对「刚发生的事」当场反应），只受安全词约束。
  if (isSafewordSuppressActive()) return;

  try {
    const { deliverProactiveMsg } = await import('./proactive-msg');
    await deliverProactiveMsg(
      app,
      contact as never,
      messages,
      {
        kind: 'event',
        eventName: `TA 立刻注意到了：${label}`,
        note: peekNote ? `当场看到：${peekNote.slice(0, 120)}` : undefined,
      },
      evidenceImg
        ? {
            src: evidenceImg,
            desc:
              typeof j.evidence === 'string' && /^crop$/i.test(j.evidence.trim())
                ? peekNote
                  ? `（截图已裁剪，只留重点）${peekNote.slice(0, 80)}`
                  : 'TA 手机现在的屏幕（我截的，已裁剪只留重点）'
                : peekNote
                  ? peekNote.slice(0, 100)
                  : 'TA 手机现在的屏幕（我截的）',
          }
        : undefined,
    );
  } catch {
    /* 投递失败静默（事件总线已落账，tick 兜底） */
  }

  recordDecision({
    chain: 'react',
    triggerKind: 'event',
    reasonCode,
    personaBasis,
    act: 'react',
    summary: `TA 切去${label}的瞬间（${severity}）你主动发了「${messages[0].slice(0, 40)}」`,
    severity,
  });
}

// ---------------- dev 测试钩子 ----------------

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  const w = window as typeof window & { __reactTest?: unknown };
  w.__reactTest = { noteReactEvent, REACT_DEBOUNCE_MS, abortReactChain };
}
