'use client';

/**
 * ============================================================================
 * MCP 三通道聊天记录「单向同步」常驻模块（v2.5.1 · 机主定调单向规则）
 * ============================================================================
 *
 * 机主规则（原文拆解）：
 * 1. 接入微信后，真机微信上聊的聊天记录 → 同步到网站的「微信」聊天界面；
 * 2. 接入企业微信后，企微上聊的聊天记录 → 出现在网站的「微信」聊天界面（与微信合流）；
 * 3. 接入 QQ 后，真机 QQ 上聊的聊天记录 → 出现在网站的「QQ」聊天界面；
 * 4. 网站上聊的（打的字 + AI 回复）一律只留在网站，绝不同步/发送到真机微信/QQ
 *    （「网站回复同步真机」开关 v2.5.1 起默认关闭，见 website-reply-sync.ts）。
 *
 * 实现形态（对齐 cloud-history-sync 的常驻模式：PhoneShell 副作用引入一次，模块级单例）：
 * - 每 15s 拉一次三个 MCP 通道服务（im-weixin-mcp :3120 / im-qqbot-mcp :3130 /
 *   im-wecom :3140）的全量分桶历史（op:channel-history，本地文件读取，零成本）；
 *   同时把绑定角色会话的「回复条数」档位推给通道（op:reply-count，值变才推）——
 *   v2.5.5 机主令「真机上的回复条数跟随网页选择的回复条数」；
 * - 微信 + 企微历史 → 合进网站微信聊天界面的「微信绑定角色」线程（wx-chat-msgs:{id}）；
 * - QQ 历史 → 合进网站 QQ 聊天界面的「QQ 绑定角色」线程（qq-chat-msgs:{id}）；
 * - 没绑定角色时跳过拉取（历史留在服务端文件里不丢，绑了角色下一轮自动补上）；
 * - 去重：确定性 id（imch-{通道}-{ts}-{u|a}-{hash}）重复拉取不重复入列；
 *   me 跨来源近重复防护（±75s 同内容且对方来自其它来源——防网关与通道双消费同一条；
 *   同来源真实重发不过滤，v2.5.5 修复真机记录有时不显示）；
 * - 合并后广播 chat-stream-sysline 事件：聊天页开着时实时上屏；
 * - 回前台立即补拉一轮（切回来马上看到真机上的新聊天记录，不等 15s）。
 *
 * 方向铁律：本模块只拉不推——任何「网站 → 真机」的发送都不在这里
 * （AI 工具 sendImMessage 是显式发送功能，不是同步，另算）。
 */

// ---------------- 节奏常量 ----------------

/** 拉取轮询间隔（本地 mini-service 文件读，零成本；真机聊一句最多 15s 后进网站界面） */
const POLL_MS = 15_000;
/** 启动延迟（避开首屏挂载高峰，等微信/QQ 接入 store boot 完） */
const START_DELAY_MS = 6_000;

// ---------------- 单例状态 ----------------

let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
/** 拉取防重入（轮询与回前台补拉并发时共享） */
let pulling = false;

// ---------------- 拍平与去重合并 ----------------

/** 拍平后的条目（ch 只用于确定性 id 前缀区分来源） */
interface FlatItem {
  ch: 'wx' | 'wc' | 'qq';
  role: 'me' | 'peer';
  content: string;
  ts: number;
}

/** 服务端历史条目（宽松解析：坏行/空行直接跳过） */
interface RawHistMsg {
  role?: string;
  content?: string;
  ts?: number;
}

/**
 * 把各通道分桶历史拍平成一条时间线：
 * 服务端视角 user=真机上发消息的人（机主）→ 站内 me；assistant=TA 的回复 → peer。
 * 按 ts 升序排好（多通道混合时微信/企微时间线交错也排得对）。
 */
function flatten(sources: Array<{ ch: FlatItem['ch']; hist: Record<string, RawHistMsg[]> | null }>): FlatItem[] {
  const all: FlatItem[] = [];
  for (const { ch, hist } of sources) {
    if (!hist || typeof hist !== 'object') continue;
    for (const msgs of Object.values(hist)) {
      if (!Array.isArray(msgs)) continue;
      for (const m of msgs) {
        if (!m || typeof m.content !== 'string' || !m.content.trim()) continue;
        all.push({
          ch,
          role: m.role === 'user' ? 'me' : 'peer',
          content: m.content,
          ts: Number(m.ts) || Date.now(),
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

/** 通用线程消息形状（wx-app/core 与 qq-app/core 的公共子集，结构兼容直接落库） */
interface ThreadMsg {
  id: string;
  role: 'me' | 'peer';
  content: string;
  time: number;
}

/**
 * 算增量并入列（只读 cur，不动它）：
 * - 时间戳归一非递减（v2.4.46 口径：列表顺序即真实收发序，平局/回退 +1ms 顺位拉开）；
 * - 确定性 id `imch-{ch}-{ts}-{u|a}-{hash}`：同一通道记录重复拉取不重复入列；
 * - me 近重复防护【v2.5.5 收窄】：只对「另一条同内容记录来自其它来源（非 imch- 前缀）」的
 *   情况做跨路径去重（旧内置网关/云端同步与本通道双消费同一条），窗口 ±150s 收窄到 ±75s；
 *   同来源（同为 imch-）的同内容重复是真机上的真实重发（真人「嗯」「好」连发很常见）——
 *   保留不过滤，修复机主反馈「真机聊的记录有时在网页上不显示」。ts 相同的真重复由
 *   确定性 id 天然去重。
 */
function diffInto(cur: ThreadMsg[], items: FlatItem[]): ThreadMsg[] {
  const seen = new Set(cur.map((m) => m.id));
  const add: ThreadMsg[] = [];
  let prevTs = 0;
  for (const it of items) {
    let ts = it.ts;
    if (ts <= prevTs) ts = prevTs + 1;
    prevTs = ts;
    const id = `imch-${it.ch}-${ts}-${it.role === 'me' ? 'u' : 'a'}-${hashContent(it.content)}`;
    if (seen.has(id)) continue;
    if (
      it.role === 'me' &&
      cur.some((x) => x.role === 'me' && Math.abs((x.time ?? 0) - ts) < 75_000 && x.content === it.content && !x.id.startsWith('imch-'))
    ) continue;
    seen.add(id);
    add.push({ id, role: it.role, content: it.content.slice(0, 2000), time: ts });
  }
  if (add.length) add.sort((a, b) => a.time - b.time);
  return add;
}

// ---------------- 回复条数跟随网站选择（v2.5.5） ----------------

/** 已推送过的档位（值变了才重推；推送失败置 undefined 下一轮重试） */
const pushedReplyCount: Partial<Record<'weixin' | 'qq' | 'wecom', number>> = {};

async function pushReplyCount(
  chanMod: typeof import('./im-channels'),
  kind: 'weixin' | 'qq' | 'wecom',
  n: number,
): Promise<void> {
  if (pushedReplyCount[kind] === n) return; // 没变：不重推
  const r = await chanMod.imChannelOp(kind, 'reply-count', { n });
  pushedReplyCount[kind] = r.ok ? n : undefined; // 失败：下一轮重试
}

// ---------------- v2.5.6 内置网关档位推送（WX iLink / QQ WS 通道跟随网页选择） ----------------

/** 已推给网关的档位快照（wx/qq 一起推；值变了才重推，失败置 null 下一轮重试） */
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

// ---------------- 主循环 ----------------

async function tick(): Promise<void> {
  if (pulling) return;
  pulling = true;
  try {
    const [wxMod, qqMod, chanMod, rcMod] = await Promise.all([
      import('./weixin-connect'),
      import('./qq-connect'),
      import('./im-channels'),
      import('@/lib/reply-count'),
    ]);
    // 绑定角色：微信通道与企微通道共用「微信绑定角色」线程（机主规则：企微记录出现在微信界面）
    const wxTarget = wxMod.wxIlinkLoginSnapshot()?.boundContactId || '';
    const qqTarget = qqMod.qqBotLoginSnapshot()?.boundContactId || '';

    // v2.5.5 连发条数跟随网站选择（机主令「真机上的回复条数跟随网页选择的回复条数」）：
    // 每轮把绑定角色会话的「回复条数」档位推给对应通道服务（没绑角色也推默认档——让通道
    // 与网站默认保持一致；值变了才重推，失败下一轮重试）
    const wxCount = wxTarget ? rcMod.getReplyCount(`wx:${wxTarget}`, rcMod.DEFAULT_REPLY_COUNT) : rcMod.DEFAULT_REPLY_COUNT;
    const qqCount = qqTarget ? rcMod.getReplyCount(`qq:${qqTarget}`, rcMod.DEFAULT_REPLY_COUNT) : rcMod.DEFAULT_REPLY_COUNT;
    await pushReplyCount(chanMod, 'weixin', wxCount);
    await pushReplyCount(chanMod, 'wecom', wxCount); // 企微与微信共用微信绑定角色档位
    await pushReplyCount(chanMod, 'qq', qqCount);
    // v2.5.6 内置网关通道（WX iLink / QQ 官方 WS）也跟随网页选择（机主令「真机上的回复条数
    // 跟随网页选择的回复条数」——四通道全覆盖）
    await pushGatewayReplyCount(wxCount, qqCount);

    // 没绑定任何角色：历史留在服务端，绑了角色下一轮自动补全
    if (!wxTarget && !qqTarget) return;

    // v2.5.7 网关历史常驻拉取（机主令「真机聊的记录没显示在网页聊天界面」第三轮根修）：
    // 真机微信消息由内置网关（3100）7×24 处理，历史在网关本机文件（local-wx-history.json）
    // ——旧链路里这份历史只有 cloud-history-sync 拉，而它没部署 Supabase 时整体 return、
    // 有部署时也只靠 12s 计数触发 + 60s 全量，Storage 402 受限/没绑角色等场景下真机记录
    // 永远进不了网页聊天界面。现在本模块每 15s 一轮直接调 weixin-connect / qq-connect 的
    // 「拉取云端聊天记录」单飞管线（网关本地文件优先 + 云端镜像，与手动按钮/接入页同一条
    // 合并路径——wxcloud-/qqcloud- 确定性 id，两条模块并发拉也不会双份入列）。
    if (wxTarget) {
      try { void (await import('./weixin-connect')).pullWxCloudHistory(); } catch { /* 静默 */ }
    }
    if (qqTarget) {
      try { void (await import('./qq-connect')).pullQqCloudHistory(); } catch { /* 静默 */ }
    }

    // 并行拉三通道（只拉有合并目标的那路，省请求）
    const [wxHist, wcHist, qqHist] = await Promise.all([
      wxTarget ? chanMod.fetchImChannelHistory('weixin') : Promise.resolve(null),
      wxTarget ? chanMod.fetchImChannelHistory('wecom') : Promise.resolve(null),
      qqTarget ? chanMod.fetchImChannelHistory('qq') : Promise.resolve(null),
    ]);

    // —— 微信界面：微信 + 企微两路合流进同一个绑定角色线程 ——
    if (wxTarget && (wxHist || wcHist)) {
      const core = await import('@/components/apps/wx-app/core');
      const cur = core.loadMsgs(wxTarget);
      const add = diffInto(cur, flatten([
        { ch: 'wx', hist: wxHist },
        { ch: 'wc', hist: wcHist },
      ]));
      if (add.length) {
        core.saveMsgs(wxTarget, [...cur, ...add]);
        window.dispatchEvent(new CustomEvent('chat-stream-sysline', { detail: { sessionKey: `wx:${wxTarget}` } }));
      }
    }

    // —— QQ 界面：QQ 通道历史进 QQ 绑定角色线程 ——
    if (qqTarget && qqHist) {
      const core = await import('@/components/apps/qq-app/core');
      const cur = core.loadMsgs(qqTarget);
      const add = diffInto(cur, flatten([{ ch: 'qq', hist: qqHist }]));
      if (add.length) {
        core.saveMsgs(qqTarget, [...cur, ...add]);
        window.dispatchEvent(new CustomEvent('chat-stream-sysline', { detail: { sessionKey: `qq:${qqTarget}` } }));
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
