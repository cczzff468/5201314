'use client';

/**
 * ============================================================================
 * MCP 微信通道聊天记录「单向同步」常驻模块（v2.5.1 · 机主定调单向规则；v2.5.8 改版；
 * v32 QQ 通道回迁——QQ 档位推送/历史拉取恢复，见 tick 内 v32 注段）
 * ============================================================================
 *
 * 机主规则（原文拆解）：
 * 1. 接入微信后，真机微信上聊的聊天记录 → 同步到网站的「微信」聊天界面；
 * 2. 网站上聊的（打的字 + AI 回复）一律只留在网站，绝不同步/发送到真机微信
 *    （「网站回复同步真机」开关 v2.5.1 起默认关闭，见 website-reply-sync.ts）。
 *
 * 实现形态（对齐 cloud-history-sync 的常驻模式：PhoneShell 副作用引入一次，模块级单例）：
 * - 每 15s 拉一次 MCP 通道服务（im-weixin-mcp :3120）的
 *   全量分桶历史（op:channel-history，本地文件读取，零成本）；
 *   同时把绑定角色会话的「回复条数」档位推给通道（op:reply-count，值变才推）——
 *   v2.5.5 机主令「真机上的回复条数跟随网页选择的回复条数」；
 * - 微信历史 → 合进网站微信聊天界面的「微信绑定角色」线程（wx-chat-msgs:{id}）；
 * - 没绑定角色时跳过拉取（历史留在服务端文件里不丢，绑了角色下一轮自动补上）；
 * - 去重：确定性 id（imch-{通道}-{ts}-{u|a}-{hash}）重复拉取不重复入列；
 *   me 跨来源近重复防护（±75s 同内容且对方来自其它来源——防网关与通道双消费同一条；
 *   同来源真实重发不过滤，v2.5.5 修复真机记录有时不显示）；
 * - v2.5.8 真图渲染：历史条目带 img 字段（服务端已把入站图片落到 public/im-img/）
 *   → 合并成 kind:'image' 的图片消息（微信 img.src），网页聊天界面
 *   显示真正的图片（机主令「网页上显示的是图片描述，不是真正的图片」根修）；
 * - v2.5.8 删除保护：合并前对账 sync-deleted（登记过的同步 id 从线程里消失 = 用户
 *   删了它）——已删除的 id 跳过不再合并（机主令「网页上删真机聊天记录删不掉」根修）；
 * - 合并后广播 chat-stream-sysline 事件：聊天页开着时实时上屏；
 * - 回前台立即补拉一轮（切回来马上看到真机上的新聊天记录，不等 15s）。
 *
 * 方向铁律：本模块只拉不推——任何「网站 → 真机」的发送都不在这里
 * （AI 工具 sendImMessage 是显式发送功能，不是同步，另算）。
 */

// ---------------- 节奏常量 ----------------

/** 拉取轮询间隔（v31 15s → 5s：网关本地文件读零成本——机主令「真机上发消息，网页聊天
 *  界面聊天记录显示的很慢」根修，真机聊一句最多 5s 后进网站界面） */
const POLL_MS = 5_000;
/** 启动延迟（避开首屏挂载高峰，等微信接入 store boot 完） */
const START_DELAY_MS = 6_000;

// ---------------- 单例状态 ----------------

let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
/** 拉取防重入（轮询与回前台补拉并发时共享） */
let pulling = false;

// ---------------- 拍平与去重合并 ----------------

/** 拍平后的条目（ch 只用于确定性 id 前缀区分来源） */
interface FlatItem {
  ch: 'wx';
  role: 'me' | 'peer';
  content: string;
  ts: number;
  /** v2.5.8 入站图片落盘路径（/im-img/xxx）——渲染成真图气泡 */
  img?: string;
}

/** 服务端历史条目（宽松解析：坏行/空行直接跳过） */
interface RawHistMsg {
  role?: string;
  content?: string;
  ts?: number;
  img?: string;
}

/**
 * 把各通道分桶历史拍平成一条时间线：
 * 服务端视角 user=真机上发消息的人（机主）→ 站内 me；assistant=TA 的回复 → peer。
 * 按 ts 升序排好（多通道混合时时间线交错也排得对）。
 */
function flatten(sources: Array<{ ch: FlatItem['ch']; hist: Record<string, RawHistMsg[]> | null }>): FlatItem[] {
  const all: FlatItem[] = [];
  for (const { ch, hist } of sources) {
    if (!hist || typeof hist !== 'object') continue;
    for (const msgs of Object.values(hist)) {
      if (!Array.isArray(msgs)) continue;
      for (const m of msgs) {
        const content = typeof m?.content === 'string' ? m.content : '';
        const img = typeof m?.img === 'string' && m.img ? m.img : '';
        if (!content.trim() && !img) continue;
        all.push({
          ch,
          role: m.role === 'user' ? 'me' : 'peer',
          content,
          ts: Number(m.ts) || Date.now(),
          ...(img ? { img } : {}),
        });
      }
    }
  }
  all.sort((a, b) => a.ts - b.ts);
  return all;
}

/** 内容散列（确定性 id 用；与 wxcloud- 的 %9973 同风格） */
function hashContent(s: string): number {
  let h = 0;
  const c = s.slice(0, 64);
  for (let i = 0; i < c.length; i++) h = (h * 31 + c.charCodeAt(i)) >>> 0;
  return h % 9973;
}

/** 从历史 content 里提取识图描述（服务端格式：「（对方发来一张图片：desc）」/「（对方发的图片内容：desc）」） */
function imgDescFrom(content: string): string {
  const m = content.match(/对方发来一张图片：([^）]*)/) || content.match(/对方发的图片内容：([^）]*)/);
  return m ? m[1].trim() : '';
}

/** 通用线程消息形状（wx-app/core 的子集，结构兼容直接落库） */
interface ThreadMsg {
  id: string;
  role: 'me' | 'peer';
  content: string;
  time: number;
  /** v2.5.8 图片消息：微信 img.src；
   *  v2.4.52 加 sticker：真机表情包存档行合并成贴纸消息（stk 形状） */
  kind?: 'image' | 'sticker';
  img?: { src?: string; desc?: string; fromCard?: boolean; prevSrc?: string };
  /** v2.4.52 表情包消息（机主令「网页聊天记录显示表情包，不是文字」）：真机发表情包的
   *  历史条目（[表情:名字] + img）→ 合并成贴纸气泡（与站内发表情同款 stk 形状） */
  stk?: { url: string; meaning?: string };
  /** v2.5.9 已读回执（机主令「没打开还显示已读」根修）：同步进来的 TA 消息带未读标记 */
  unread?: boolean;
}

/** 从 [表情:名字] /【表情:名字】标记里提取表情名（真机表情包存档行的标记形态） */
function stickerNameFrom(content: string): string {
  const m = content.match(/[\[【]\s*表情\s*[:：]\s*([^\]】]{0,24})\s*[\]】]/);
  return m ? m[1].trim() : '';
}

/**
 * 算增量并入列（只读 cur，不动它）：
 * - 时间戳归一非递减（v2.4.46 口径：列表顺序即真实收发序，平局/回退 +1ms 顺位拉开）；
 * - 确定性 id `imch-{ch}-{ts}-{u|a}-{hash}`：同一通道记录重复拉取不重复入列；
 * - me 近重复防护【v2.5.5 收窄】：只对「另一条同内容记录来自其它来源（非 imch- 前缀）」的
 *   情况做跨路径去重（旧内置网关/云端同步与本通道双消费同一条），窗口 ±150s 收窄到 ±75s；
 *   同来源（同为 imch-）的同内容重复是真机上的真实重发（真人「嗯」「好」连发很常见）——
 *   保留不过滤，修复机主反馈「真机聊的记录有时在网页上不显示」。ts 相同的真重复由
 *   确定性 id 天然去重；
 * - v2.5.8：带 img 的条目合并成图片消息（kind:'image'）——微信 img.src=图，
 *   desc 从 content 里提取（AI 历史可见「[图片 ID:xx]（图片内容：desc）」）。
 */
function diffInto(app: 'wx', cur: ThreadMsg[], items: FlatItem[]): ThreadMsg[] {
  const seen = new Set(cur.map((m) => m.id));
  const add: ThreadMsg[] = [];
  let prevTs = 0;
  for (const it of items) {
    let ts = it.ts;
    if (ts <= prevTs) ts = prevTs + 1;
    prevTs = ts;
    const id = `imch-${it.ch}-${ts}-${it.role === 'me' ? 'u' : 'a'}-${hashContent(it.img ? it.img + '|' + it.content : it.content)}`;
    if (seen.has(id)) continue;
    if (
      it.role === 'me' &&
      !it.img &&
      cur.some((x) => x.role === 'me' && Math.abs((x.time ?? 0) - ts) < 75_000 && x.content === it.content && !x.id.startsWith('imch-'))
    ) continue;
    seen.add(id);
    // v2.5.9 已读回执（机主令「没打开还显示已读」根修）：同步进来的 TA（peer）消息带 unread: true——
    // 没打开会话就一直显示未读，打开看了（聊天页「看了就算已读」effect）/回话才转已读。
    // 我方（me）消息：真机上发出时多半已被回复，不带 unread（已读态）。
    if (it.img) {
      // v2.4.52 表情包气泡（机主令「网页上的聊天记录显示表情包，不是文字」）：AI 在真机
      // 发的表情包（存档行 [表情:名字] + img）→ 合并成贴纸消息（两端 App 的 kind:'sticker'
      // + stk 同款形状，聊天页渲染成真表情图，不再是文字）
      const emoName = stickerNameFrom(it.content);
      if (emoName) {
        add.push({ id, role: it.role, content: '', time: ts, kind: 'sticker', stk: { url: it.img, meaning: emoName }, ...(it.role === 'peer' ? { unread: true } : {}) });
        continue;
      }
      // v2.5.8 真图气泡：微信 App 图片消息 src 在 img.src
      if (app === 'wx') {
        add.push({ id, role: it.role, content: '[图片]', time: ts, kind: 'image', img: { src: it.img, desc: imgDescFrom(it.content) || undefined }, ...(it.role === 'peer' ? { unread: true } : {}) });
      }
    } else {
      add.push({ id, role: it.role, content: it.content.slice(0, 2000), time: ts, ...(it.role === 'peer' ? { unread: true } : {}) });
    }
  }
  if (add.length) add.sort((a, b) => a.time - b.time);
  return add;
}

// ---------------- 回复条数跟随网站选择（v2.5.5） ----------------

/** 已推送过的档位（值变了才重推；推送失败置 undefined 下一轮重试） */
const pushedReplyCount: Partial<Record<'weixin' | 'qq', number>> = {};

async function pushReplyCount(
  chanMod: typeof import('./im-channels'),
  kind: 'weixin' | 'qq',
  n: number,
): Promise<void> {
  if (pushedReplyCount[kind] === n) return; // 没变：不重推
  const r = await chanMod.imChannelOp(kind, 'reply-count', { n });
  pushedReplyCount[kind] = r.ok ? n : undefined; // 失败：下一轮重试
}

// ---------------- v6.3 sense-final：真机 IM 会话活跃心跳 ----------------

/** 真机 IM 机主新消息打点窗口：仅近 10 分钟内的「me」消息算真实互动（回灌历史不算） */
const REALIM_ENGAGE_WINDOW_MS = 10 * 60_000;

/**
 * 真机 IM 通道机主新消息并入时的互动打点（机主实测「等了我50分钟」误触发的根修）：
 * 机主在真机微信上发给 TA 的消息经本模块并入网页线程——这里把三件事一次做齐：
 * ① noteGlobalEngagement 全通道心跳（吃醋 tick 的会话活跃门）；
 * ② noteUserReply 焦虑引擎 lastUserAt 打点（真机聊天不再被算成「冷落」）；
 * ③ noteJealousyEngagement（lastChat 归属刷新 + 「说去看剧」意图词）。
 * 任一步失败静默（绝不影响同步主链路）。
 */
async function noteRealImEngagement(app: 'wx', contactId: string, add: Array<{ role?: string; text?: string; content?: string; t?: number; ts?: number; time?: number }>): Promise<void> {
  try {
    const now = Date.now();
    // 取最新一条近窗口内的机主消息（role=me / user 均算；时间字段宽松兼容三种形状）
    let lastMine: { text: string; at: number } | null = null;
    for (const m of add) {
      const isMine = m.role === 'me' || m.role === 'user';
      if (!isMine) continue;
      const at = typeof m.ts === 'number' ? m.ts : typeof m.time === 'number' ? m.time : typeof m.t === 'number' ? m.t : 0;
      const text = typeof m.text === 'string' ? m.text : typeof m.content === 'string' ? m.content : '';
      if (!text.trim() || at <= 0 || now - at > REALIM_ENGAGE_WINDOW_MS) continue;
      if (!lastMine || at > lastMine.at) lastMine = { text, at };
    }
    if (!lastMine) return;
    const { noteGlobalEngagement } = await import('./session-active');
    const { noteUserReply, noteUserActivityHeat } = await import('./anxiety');
    const { noteJealousyEngagement } = await import('./jealousy-lock');
    noteUserActivityHeat();
    noteGlobalEngagement(app, contactId);
    noteUserReply(contactId, app, lastMine.text.slice(0, 200));
    noteJealousyEngagement(contactId, app, lastMine.text.slice(0, 200));
  } catch {
    /* 静默：打点失败绝不影响同步 */
  }
}

// ---------------- v31 延迟回复档位推送（用户可设时长） ----------------

/** 延迟档位存取（localStorage，与 website-reply-sync 同模式）：
 *  im-reply-delay-wx / im-reply-delay-qq = 秒数（0 = 立即）。QQ/微信接入页的选择卡写入，
 *  本模块每轮读到新值就推给网关（op:reply-delay → local-channel-settings.json 的
 *  delayReply 段 → 网关核心 __GW_REPLY_DELAY 槽位 → 真机消息进合并队列、窗口到期一次回）。 */
export function getImReplyDelay(app: 'wx' | 'qq'): number {
  try {
    if (typeof window === 'undefined') return 0;
    const v = window.localStorage.getItem('im-reply-delay-' + app);
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n >= 0 && n <= 3600 ? n : 0;
  } catch {
    return 0;
  }
}

/** 用户是否设置过该通道的延迟（localStorage 键不存在 = 从未设置）：
 *  未设置过就不推网关——避免默认 0/0 白写 local-channel-settings.json 触发
 *  dev watcher 重建（v4.6.0 同款坑：项目内文件被写 → 页面无限重载） */
function hasImReplyDelaySet(app: 'wx' | 'qq'): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('im-reply-delay-' + app) !== null;
  } catch {
    return false;
  }
}

export function saveImReplyDelay(app: 'wx' | 'qq', seconds: number): void {
  try {
    if (typeof window === 'undefined') return;
    const n = Math.floor(Number(seconds));
    if (!Number.isFinite(n) || n < 0 || n > 3600) return;
    window.localStorage.setItem('im-reply-delay-' + app, String(n));
    // 值变立即推一轮（不用等下个 tick）
    void pushGatewayReplyDelay();
    // 通知同页其它监听者（接入页状态卡跨组件同步用）
    try {
      window.dispatchEvent(new CustomEvent('im-reply-delay-changed', { detail: { app, seconds: n } }));
    } catch {
      /* 事件派发失败忽略 */
    }
  } catch {
    /* 存储失败：本会话读不到就维持 0 */
  }
}

/** 已推送过的延迟档位（值变才重推；失败置 null 下一轮重试） */
let pushedGwReplyDelay: { wx: number; qq: number } | null = null;

async function pushGatewayReplyDelay(): Promise<void> {
  const wxSet = hasImReplyDelaySet('wx');
  const qqSet = hasImReplyDelaySet('qq');
  // 两通道都没设置过：不推（免得默认 0/0 白写网关文件——项目内文件被写会触发 dev watcher 重建）
  if (!wxSet && !qqSet) return;
  const wxDelay = getImReplyDelay('wx');
  const qqDelay = getImReplyDelay('qq');
  if (pushedGwReplyDelay && pushedGwReplyDelay.wx === wxDelay && pushedGwReplyDelay.qq === qqDelay) return;
  try {
    const res = await fetch(GATEWAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'reply-delay', wx: wxDelay, qq: qqDelay }),
      signal: AbortSignal.timeout(8000),
    });
    const j = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    if (res.ok && j?.ok) pushedGwReplyDelay = { wx: wxDelay, qq: qqDelay };
    else pushedGwReplyDelay = null;
  } catch {
    pushedGwReplyDelay = null;
  }
}

// ---------------- v2.5.6 内置网关档位推送（WX iLink / QQ WS 通道跟随网页选择） ----------------

/** 已推给网关的档位快照（值变了才重推，失败置 null 下一轮重试）；v32 QQ 档位回迁 */
let pushedGwReplyCount: { wx: number; qq: number } | null = null;

const GATEWAY_URL = '/api/im-gateway?XTransformPort=3100';

async function pushGatewayReplyCount(wx: number, qq: number): Promise<void> {
  if (pushedGwReplyCount && pushedGwReplyCount.wx === wx && pushedGwReplyCount.qq === qq) return;
  try {
    const res = await fetch(GATEWAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'reply-count', wx, qq }),
      signal: AbortSignal.timeout(8000),
    });
    const j = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    if (res.ok && j?.ok) pushedGwReplyCount = { wx, qq };
    else pushedGwReplyCount = null; // 失败：下一轮重试
  } catch {
    pushedGwReplyCount = null;
  }
}

// ---------------- v31 网关 LLM 配置漂移自愈（「真机接入后 AI 不回消息」根修） ----------------

/**
 * 网关 local-config.json 的 llm 段（模型名/中转地址）与站内当前 API 配置漂移时
 * 自动重推运行包。病根实测：站内换了模型（或中转站下架了旧模型名），网关还拿着
 * 旧模型调 LLM——中转站回 HTTP 200 + error: model_not_found，旧版 callLlm 把它吞成
 * 「LLM 空回复」，真机消息每轮生成失败、一条回复都发不出（接入后 AI 不回消息）。
 *
 * 本模块 15s 常驻循环顺手比对（绑定真机角色才查——没接真机不必空转）：
 * - 网关 status 的 engine.llmModel ≠ 站内 apiConfig.model → ensureLocalGatewayConfig
 *   直推最新运行包（网关热重载 local-config.json，下一轮回复即用新模型）；
 * - engine.llmReady=false（llm 段缺失）→ 同样直推自愈；
 * - 引导节流：一次会话最多自愈 3 次（重推后 model 仍不一致说明配置本身有问题，
 *   不再刷屏——用户改对 API 设置后下一轮自然恢复）。
 */
let gwLlmHealCount = 0;
const GW_LLM_HEAL_MAX = 3;
/** 最近一次校验通过的网关模型（相同则跳过——省状态接口往返） */
let gwLlmLastOkModel: string | null = null;

async function healGatewayLlmIfNeeded(bound: boolean): Promise<void> {
  if (!bound) return;
  if (gwLlmHealCount >= GW_LLM_HEAL_MAX) return;
  try {
    const { useSettings } = await import('./store');
    const model = useSettings.getState().apiConfig?.model?.trim() || '';
    if (!model) return; // 站内未配置：无漂移基准，不自愈（引导配置另管）
    if (gwLlmLastOkModel === model) return; // 上轮已对齐且站内没换过模型
    const res = await fetch(GATEWAY_URL, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return;
    const st = (await res.json().catch(() => null)) as { engine?: { llmReady?: boolean; llmModel?: string } } | null;
    const eng = st?.engine;
    if (!eng) return; // 旧网关无 engine 字段：无法判定，不动
    if (eng.llmReady !== false && (eng.llmModel || '') === model) {
      gwLlmLastOkModel = model; // 对齐：记住，站内换模型前不再查
      return;
    }
    // 漂移或缺失：直推最新运行包（网关热生效，local-config.json 的 llm 段换新）
    gwLlmHealCount += 1;
    gwLlmLastOkModel = null;
    const { ensureLocalGatewayConfig } = await import('./wx-cloud/supabase');
    const healed = await ensureLocalGatewayConfig();
    console.log(
      `[im-channel-sync] 网关 LLM 配置漂移自愈（${gwLlmHealCount}/${GW_LLM_HEAL_MAX}）：网关模型「${eng.llmModel || '(未配置)'}」≠ 站内「${model}」→ ${healed ? '运行包已重推' : '重推失败，下轮重试'}`,
    );
    if (!healed) gwLlmHealCount -= 1; // 失败不占额度，下一轮重试
  } catch {
    /* 状态查询/直推失败静默：下一轮再试 */
  }
}

// ---------------- 主循环 ----------------

async function tick(): Promise<void> {
  if (pulling) return;
  pulling = true;
  try {
    const [wxMod, chanMod, rcMod, delMod] = await Promise.all([
      import('./weixin-connect'),
      import('./im-channels'),
      import('@/lib/reply-count'),
      import('./sync-deleted'),
    ]);
    // 绑定角色：微信通道绑定的角色线程
    const wxTarget = wxMod.wxIlinkLoginSnapshot()?.boundContactId || '';
    // v32 QQ 绑定角色：真机 QQ 历史拉取 + 档位跟随用
    const [qqMod] = await Promise.all([import('./qq-connect')]);
    const qqLogin = qqMod.qqBotLoginSnapshot();
    const qqTarget = qqLogin?.boundContactId || '';

    // v2.5.5 连发条数跟随网站选择（机主令「真机上的回复条数跟随网页选择的回复条数」）：
    // 每轮把绑定角色会话的「回复条数」档位推给对应通道服务（没绑角色也推默认档——让通道
    // 与网站默认保持一致；值变了才重推，失败下一轮重试）；v32 QQ 通道回迁双档位
    const wxCount = wxTarget ? rcMod.getReplyCount(`wx:${wxTarget}`, rcMod.DEFAULT_REPLY_COUNT) : rcMod.DEFAULT_REPLY_COUNT;
    const qqCount = qqTarget ? rcMod.getReplyCount(`qq:${qqTarget}`, rcMod.DEFAULT_REPLY_COUNT) : rcMod.DEFAULT_REPLY_COUNT;
    await pushReplyCount(chanMod, 'weixin', wxCount);
    await pushReplyCount(chanMod, 'qq', qqCount);
    // v2.5.6 内置网关通道（WX iLink + QQ WS）也跟随网页选择
    await pushGatewayReplyCount(wxCount, qqCount);
    // v31 延迟回复档位推送（接入页设置卡 → 网关合并队列时长；值变才推）
    await pushGatewayReplyDelay();

    // v32 QQ 历史常驻拉取：真机 QQ 收发记录同步进迷你存档（接入页「最近对话」卡与运行包
    // 历史种子的数据源）——单飞幂等，没接 QQ 时秒退零成本
    if (qqTarget) { try { void qqMod.pullQqCloudHistory(); } catch { /* 静默 */ } }

    // v31 网关 LLM 配置漂移自愈（绑定了真机角色才查）：
    // 网关 local-config.json 的模型与站内 apiConfig.model 漂移（中转站下架旧模型名）时
    // 自动直推最新运行包——「接入后 AI 不回消息」的配置漂移根修。
    void healGatewayLlmIfNeeded(Boolean(wxTarget));

    // 没绑定任何角色：历史留在服务端，绑了角色下一轮自动补全
    if (!wxTarget) return;

    // v2.5.7 网关历史常驻拉取（机主令「真机聊的记录没显示在网页聊天界面」第三轮根修）：
    // 真机微信消息由内置网关（3100）7×24 处理，历史在网关本机文件（local-wx-history.json）
    // ——旧链路里这份历史只有 cloud-history-sync 拉，而它没部署 Supabase 时整体 return、
    // 有部署时也只靠 12s 计数触发 + 60s 全量，Storage 402 受限/没绑角色等场景下真机记录
    // 永远进不了网页聊天界面。现在本模块每 15s 一轮直接调 weixin-connect 的
    // 「拉取云端聊天记录」单飞管线（网关本地文件优先 + 云端镜像，与手动按钮/接入页同一条
    // 合并路径——wxcloud- 确定性 id，两条模块并发拉也不会双份入列）。
    try { void (await import('./weixin-connect')).pullWxCloudHistory(); } catch { /* 静默 */ }

    // 拉通道历史（有合并目标才拉，省请求）
    const wxHist = await chanMod.fetchImChannelHistory('weixin');

    // —— 微信界面：微信通道历史进微信绑定角色线程 ——
    if (wxTarget && wxHist) {
      const core = await import('@/components/apps/wx-app/core');
      const cur = core.loadMsgs(wxTarget);
      // v2.5.8 删除保护：对账（登记过的同步 id 消失 = 已删）→ 已删的跳过
      const deleted = delMod.reconcileSyncSeen(`wx:${wxTarget}`, new Set(cur.map((m) => m.id)));
      const flat = flatten([{ ch: 'wx', hist: wxHist }]);
      const addAll = diffInto('wx', cur as unknown as ThreadMsg[], flat) as unknown as typeof cur;
      const add = addAll.filter((m) => !deleted.has(m.id));
      if (add.length) {
        core.saveMsgs(wxTarget, [...cur, ...add]);
        delMod.noteSyncSeen(`wx:${wxTarget}`, add.map((m) => m.id));
        window.dispatchEvent(new CustomEvent('chat-stream-sysline', { detail: { sessionKey: `wx:${wxTarget}` } }));
        // v6.3 sense-final 会话活跃心跳（真机 IM 侧点位）：机主在真机微信上发给 TA 的新消息
        // 并入 = 真实互动——打心跳 + 焦虑引擎 lastUserAt 打点（旧版真机聊天完全不打点 →
        // 网页侧焦虑空转 50 分钟后吃醋误触发「等了我50分钟」的根修）。仅近 10 分钟内的
        // 机主消息才打点（首次绑定回灌的历史不算互动）。
        noteRealImEngagement('wx', wxTarget, add);
      }
    }
  } catch {
    /* 单轮失败静默：下一轮重试 */
  } finally {
    pulling = false;
  }
}

function scheduleNext(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    void tick().finally(() => scheduleNext());
  }, POLL_MS);
}

// ---------------- 启动（PhoneShell 副作用引入） ----------------

function start(): void {
  if (typeof window === 'undefined') return; // SSR 安全：只在客户端常驻
  if (started) return; // 幂等（模块单例）
  started = true;
  window.setTimeout(() => {
    void tick().finally(() => scheduleNext());
  }, START_DELAY_MS);
  // 回前台立即补一轮（切回来马上看到真机上的新记录）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void tick();
  });
}

start();


// v4.9.75 tsc 收口：本文件与 wx-rescan-reminder 同病——一个 import/export 都没有被 tsc 当
// 全局脚本，START_DELAY_MS/started/timer 等顶层名与其它常驻副作用模块互撞（Cannot redeclare）。
// export {} 归位成 ES 模块（打包器本就按模块处理，零运行时影响）。
export {};
