'use client';

/**
 * ============================================================================
 * MCP 跳转卡片消息（v2.7 → v2.8 · 机主令「需要发卡片的 MCP 都要发卡片」+ 卡片可交互）
 * ============================================================================
 *
 * AI 调用 mcp_* 工具（外卖/地图/打车/小红书/B站…）时，系统自动往当前聊天会话
 * 推一张 kind:'mcpapp' 消息——精美 MCP 卡片（品牌色图标块 + 标题 + 摘要 + 跳转按钮）。
 * 机主点卡片一键直达对应 APP：
 *   - 真机环境：深链 scheme 拉起对应 App（滴滴/瑞幸/B站/小红书…）
 *   - 网页环境：自动降级 AI 分屏浏览器打开网页版（无需离开聊天）
 *
 * v2.8 卡片可交互（机主令「卡片可交互：刷新状态/取消/看详情」）：
 *   - actions 含 'refresh' 的卡片（天气/热搜/快递/汇率/12306/B站）带「刷新」按钮——
 *     点击用快照参数重跑 MCP 工具，结果原地更新进本卡（updateMcpCardBubble）；
 *   - actions 含 'cancel' 的卡片（瑞幸/滴滴/麦当劳/跑腿订单）带「取消订单」按钮——
 *     点击原地置为「已取消」终态；
 *   - 三个聊天端（信息/微信/QQ）的 tool-status-msgs 合并器已同步支持 mcpapp
 *     原地刷新（与 tool_status 同款机制），点完立即看到卡片变化。
 *
 * v2.8.2 原样透传（机主令）：新增 linkOverride——官方 MCP 返回的跳转 URL（如麦当劳
 * 下单返回的 orderId 对应页面链接）原样存卡片、原样交给三级路由，不做任何改拼；
 * 卡片点击优先级 linkOverride > webUrl > appLink（card-link-router 消费）。
 *   - 禁止自拼 scheme（mcdonalds:// 黑屏根修）；
 *   - 外卖/反内嵌域强制系统浏览器；其余 http(s) 进 AI 内嵌浏览器（拒嵌自动降级）。
 *
 * 机制与 web-link-msg / tool-status-bubble 完全同款：写会话 kv 存储 + 广播
 * 'tool-status-msgs'（三端聊天页现有监听器做按会话增量合并，零新增监听）。
 */

import { kvGet, kvSet } from './idb-kv';
import { genId } from './db';
import { kvKeyForSession } from './tool-status-bubble';
import type { McpAppDef } from './mcp-registry';

// ---------------- 卡片数据 ----------------

/**
 * v5.1 付款确认卡结构化数据（机主令【二】卡片视觉重设计 + 【一】数据源切换为真实返回）：
 * 所有字段来自官方 MCP 真实返回——拿不到的字段由渲染层【直接隐藏该行】，
 * 禁止出现「以门店为准/以结算页为准」类占位（唯一保留：合计旁小字「金额以官方结算页为准」）。
 */
export interface McpPayItem {
  /** 品项名（来自官方订单回包或机主点单原文） */
  name: string;
  /** 数量（官方回包 quantity；点单原文「×2」） */
  qty: number;
  /** 单价（官方真实价；null = 拿不到 → 该品项价格列留空） */
  price: number | null;
  /** 菜品缩略图（官方回包图片 URL；空 = 渲染品类图标） */
  img?: string;
}

export interface McpPayCardData {
  /** 门店名（官方查店返回；空 = 头部只显示品牌名） */
  store?: string;
  /** 门店距离（官方返回，如「1.2km」） */
  storeDistance?: string;
  /** 取餐方式（下单口径；卡片上可点选切换，切换只影响配送费行展示） */
  mode: 'pickup' | 'delivery';
  /** 品项清单 */
  items: McpPayItem[];
  /** 优惠说明（官方券/活动名，如「板烧买一送一」） */
  coupon?: string;
  /** 已省金额（官方优惠口径；null = 无优惠 → 优惠行隐藏） */
  couponSaved?: number | null;
  /** 小计（官方品项合计；null = 隐藏） */
  subtotal?: number | null;
  /** 配送费（官方外送口径；null = 隐藏） */
  deliveryFee?: number | null;
  /** 合计/实付（官方合计；null = 隐藏，仅保留小字提示） */
  total?: number | null;
  /** 订单号（官方订单号；空 = 底部不显示） */
  orderId?: string;
  /** P1 机主令「点单卡片自动预填偏好」：机主口味备注串（savePreference 存的
   *  food/drink 域偏好，最多 5 条顿号连接；空 = 无偏好/拉取失败 → 整行隐藏） */
  prefNote?: string;
}

export interface McpAppCardData {
  /** MCP id（注册表） */
  mcpId: string;
  /** MCP 显示名（卡片头） */
  appName: string;
  /** emoji 图标 */
  icon: string;
  /** 品牌色（图标块底色） */
  tone: string;
  /** 卡片主标题（如「瑞幸订单 · 生椰拿铁」） */
  title: string;
  /** 卡片正文摘要（订单明细/结果列表/要点） */
  desc: string;
  /** v3.3 数据真实性分层（机主令「demo/real 强制标记」）：'demo' = 演示数据 →
   *  卡片头部黄底「演示数据」角标（用户第一眼可见，非括号小字）；'real' = 真实接口数据 */
  source?: 'demo' | 'real';
  /** 状态徽标（如「待支付」「已下单」「搜索完成」） */
  badge?: string;
  /** APP 深链（真实注册 scheme 白名单内才直拉；原生 ACTION_VIEW 原样抛给系统） */
  appLink?: string;
  /** 网页版链接（未装 App/拉起失败时系统浏览器打开；v3.1 实测必须有真实内容） */
  webUrl?: string;
  /** v3.3 搜索词策略（小红书防404）：true = 跳转优先 appLink（scheme 带搜索词），
   *  webUrl 作为未装 App 降级兜底——演示/不可信数据 MCP 通用原则（跳搜索词不跳死链） */
  preferAppLink?: boolean;
  /** v3.1 包名映射（服务端可配覆盖后合入）：https 主动探测已装 → setPackage 强制拉起 */
  pkg?: string;
  /** v3.1 备选包名（同应用双包名，逐个尝试） */
  pkgAlt?: string;
  /** v2.8.2 官方 MCP 返回的跳转 URL（原样透传，优先级高于 webUrl；禁止改拼） */
  linkOverride?: string;
  /** 按钮文案（默认「打开 App」） */
  openText?: string;
  /** v2.8 刷新快照：点「刷新」用这组参数重跑工具并原地更新本卡 */
  refresh?: { mcpId: string; args: Record<string, unknown> };
  /** v2.8 可用操作（refresh=可刷新 / cancel=可取消订单） */
  actions?: Array<'refresh' | 'cancel'>;
  /** v2.8 取消终态（已取消后隐藏「取消订单」按钮） */
  cancelled?: boolean;
  /** v5.1 付款确认卡结构化数据（mcd 下单路径；渲染层按新视觉分区布局） */
  payCard?: McpPayCardData;
}

interface McpAppMsg {
  id: string;
  role: 'assistant' | 'peer';
  content: string;
  time: number;
  kind: 'mcpapp';
  mcpapp: McpAppCardData;
}

// ---------------- v3.2 卡片渲染回执（机主令「凭证制」） ----------------

/** 本轮工具环内真实渲染进会话的卡片回执（kv 写入 + tool-status-msgs 广播即视为已渲染；
 *  runPhoneToolRound 开局 reset，收尾时比对话术核验「声称已发 vs 系统回执」） */
let turnCardReceipts: { sessionKey: string; ids: string[] } = { sessionKey: '', ids: [] };

/** 登记一张已渲染卡片（pushMcpCardBubble 写入成功时调用——只有回执才是「已发送」的依据） */
function noteCardReceipt(sessionKey: string, msgId: string): void {
  if (!sessionKey || !msgId) return;
  if (turnCardReceipts.sessionKey !== sessionKey) turnCardReceipts = { sessionKey, ids: [] };
  if (!turnCardReceipts.ids.includes(msgId)) turnCardReceipts.ids.push(msgId);
}

/** 取某会话本轮已渲染的卡片回执（空数组 = 本轮一张都没发） */
export function cardReceiptsOf(sessionKey: string): string[] {
  return turnCardReceipts.sessionKey === sessionKey ? [...turnCardReceipts.ids] : [];
}

/** 开局重置回执（runPhoneToolRound 每轮调用；回执只对当轮负责） */
export function resetCardReceipts(sessionKey: string): void {
  turnCardReceipts = { sessionKey: sessionKey || '', ids: [] };
}

/**
 * 推一张 MCP 跳转卡片进会话（返回消息 id；sessionKey 空则静默跳过——无会话上下文
 * 时卡片无处安放，如实跳过）。不加 sys 标记：mcpapp 是正常可见消息（AI 历史按
 * [MCP·appName] 序列化进上下文）。
 */
export function pushMcpCardBubble(sessionKey: string, card: McpAppCardData): string {
  if (!sessionKey || !card.mcpId) return '';
  const key = kvKeyForSession(sessionKey);
  const existing = kvGet<unknown[]>(key);
  const list = Array.isArray(existing) ? existing : [];
  const role: 'assistant' | 'peer' = sessionKey.startsWith('wx:') || sessionKey.startsWith('qq:') ? 'peer' : 'assistant';
  const id = genId();
  const msg: McpAppMsg = {
    id,
    role,
    content: `[${card.appName}卡片] ${card.title} ${card.badge ? `（${card.badge}）` : ''}`,
    time: Date.now(),
    kind: 'mcpapp',
    mcpapp: {
      mcpId: card.mcpId,
      appName: card.appName || card.mcpId,
      icon: card.icon || '🧩',
      tone: card.tone || '#007AFF',
      title: card.title || '',
      desc: (card.desc || '').slice(0, 600),
      payCard: card.payCard,
      source: card.source,
      badge: card.badge || '',
      appLink: card.appLink || '',
      webUrl: card.webUrl || '',
      pkg: card.pkg || '',
      pkgAlt: card.pkgAlt || '',
      linkOverride: card.linkOverride || '',
      preferAppLink: card.preferAppLink,
      openText: card.openText || '',
      refresh: card.refresh,
      actions: card.actions,
      cancelled: card.cancelled,
    },
  };
  kvSet(key, [...list, msg]);
  try {
    window.dispatchEvent(new CustomEvent('tool-status-msgs', { detail: { sessionKey } }));
  } catch {
    /* 忽略 */
  }
  // v3.2 凭证制：kv 写入 + 广播成功 = 卡片真实渲染回执（「已发送」唯一合法依据）
  noteCardReceipt(sessionKey, id);
  return id;
}

/**
 * v2.8 卡片原地更新（刷新/取消共用）：按消息 id 找到该卡片，patch 进 mcpapp 字段，
 * 写回 kv 并广播 tool-status-msgs——三端聊天页监听器重读 kv 即时重渲染（与
 * tool_status pending→done 同款链路）。
 */
export function updateMcpCardBubble(
  sessionKey: string,
  msgId: string,
  patch: Partial<McpAppCardData>,
): boolean {
  if (!sessionKey || !msgId) return false;
  const key = kvKeyForSession(sessionKey);
  const existing = kvGet<unknown[]>(key);
  if (!Array.isArray(existing)) return false;
  let hit = false;
  const next = existing.map((m) => {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return m;
    const mo = m as { id?: unknown; kind?: unknown; mcpapp?: unknown };
    if (mo.id !== msgId || mo.kind !== 'mcpapp') return m;
    hit = true;
    const card = (mo.mcpapp && typeof mo.mcpapp === 'object' ? mo.mcpapp : {}) as McpAppCardData;
    const nextAppName = (patch.appName ?? card.appName) || 'MCP';
    const nextTitle = patch.title ?? card.title;
    const nextBadge = (patch.badge ?? card.badge) || '';
    return {
      ...mo,
      content: `[${nextAppName}卡片] ${nextTitle}${nextBadge ? `（${nextBadge}）` : ''}`,
      mcpapp: {
        ...card,
        ...patch,
        payCard: patch.payCard ?? card.payCard,
        desc: (patch.desc ?? (card.desc || '')).slice(0, 600),
      },
    };
  });
  if (!hit) return false;
  kvSet(key, next);
  try {
    window.dispatchEvent(new CustomEvent('tool-status-msgs', { detail: { sessionKey } }));
  } catch {
    /* 忽略 */
  }
  return true;
}

// ---------------- 卡片构造（按注册表 + 查询词） ----------------

/** {query} 占位符替换 */
export function mcpCardUrl(template: string, query: string): string {
  if (!template) return '';
  return template.replace('{query}', encodeURIComponent(query || ''));
}

// ---------------- v3.1 包名映射表（服务端可配·机主令） ----------------

/** 服务端包名覆盖（AppConfig 'mcpCardPkgs'，/api/mcp-proxy action=getCardPkgs 下发）：
 *  键 = MCP id，值 = 包名（主）或「主|备」（同应用双包名）；60s 缓存，接口失败静默回退
 *  注册表内置包名（零成本兼容离线/旧 APK）。改包名无需发版。 */
let cardPkgOverrides: { at: number; map: Record<string, string> } | null = null;

/** 拉取服务端包名覆盖（60s 缓存；失败/超时静默用内置值，绝不阻塞卡片点击） */
export async function refreshCardPkgOverrides(): Promise<void> {
  if (cardPkgOverrides && Date.now() - cardPkgOverrides.at < 60_000) return;
  try {
    const res = await fetch('/api/mcp-proxy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'getCardPkgs' }),
      signal: AbortSignal.timeout(3000),
    });
    const data = (await res.json()) as { ok?: boolean; pkgs?: Record<string, string> } | null;
    if (data?.ok && data.pkgs && typeof data.pkgs === 'object') {
      cardPkgOverrides = { at: Date.now(), map: data.pkgs };
    }
  } catch {
    /* 静默：用注册表内置包名 */
  }
}

/** 强刷缓存（设置页改完包名立即生效用） */
export function invalidateCardPkgOverrides(): void {
  cardPkgOverrides = null;
}

/** 取某 MCP 的包名清单（服务端覆盖 > 注册表内置）：返回 [主包名, 备选包名]（去空去重） */
export function cardPkgsOf(mcpId: string, builtinPkg?: string, builtinAlt?: string): string[] {
  const raw = cardPkgOverrides?.map[mcpId] ?? '';
  const parts = raw.split('|').map((x) => x.trim()).filter(Boolean);
  if (parts.length > 0) return parts;
  return [builtinPkg || '', builtinAlt || ''].filter(Boolean);
}

/** 当前包名覆盖快照（诊断/设置页展示用） */
export function currentCardPkgOverrides(): Record<string, string> {
  return cardPkgOverrides ? { ...cardPkgOverrides.map } : {};
}

/** buildMcpCard 的交互配置 */
export interface McpCardOpts {
  query: string;
  title: string;
  desc: string;
  badge?: string;
  /** v3.3 数据真实性（缺省从注册表 dataMode 推导：demo→黄角标，real→无角标） */
  source?: 'demo' | 'real';
  /** v2.8 刷新快照（actions 含 refresh 时必填）：重跑用的参数 */
  refreshArgs?: Record<string, unknown>;
  /** v2.8 卡片可用操作（默认无） */
  actions?: Array<'refresh' | 'cancel'>;
  /** v2.8.2 官方 MCP 返回的跳转 URL（原样透传为卡片主链接，禁止改拼 scheme/深链） */
  linkOverride?: string;
  /** v4.4 按钮文案覆盖（麦当劳付款确认卡「去付款」；缺省用注册表 openText） */
  openText?: string;
  /** v5.1 付款确认卡结构化数据（mcd 下单路径；渲染层按新视觉分区布局） */
  payCard?: McpPayCardData;
}

/**
 * 按注册表配置 + 本次调用上下文构造跳转卡片。
 * desc 由调用方（mcp-client 的各 MCP 数据生成器）传入结果摘要。
 */
export function buildMcpCard(app: McpAppDef, opts: McpCardOpts): McpAppCardData {
  return {
    mcpId: app.id,
    appName: app.name,
    icon: app.icon,
    tone: app.tone,
    title: opts.title,
    desc: opts.desc,
    source: opts.source,
    badge: opts.badge,
    appLink: app.card.appLink ? mcpCardUrl(app.card.appLink, opts.query) : '',
    webUrl: app.card.webUrl ? mcpCardUrl(app.card.webUrl, opts.query) : '',
    preferAppLink: app.card.preferAppLink,
    // v3.1 包名映射：服务端可配覆盖优先，内置包名兑底（cardPkgsOf 双包名去重）
    pkg: cardPkgsOf(app.id, app.card.pkg, app.card.pkgAlt)[0] || '',
    pkgAlt: cardPkgsOf(app.id, app.card.pkg, app.card.pkgAlt)[1] || '',
    linkOverride: opts.linkOverride || '',
    openText: opts.openText || app.card.openText,
    refresh: opts.actions?.includes('refresh') && opts.refreshArgs ? { mcpId: app.id, args: opts.refreshArgs } : undefined,
    actions: opts.actions,
    cancelled: false,
    payCard: opts.payCard,
  };
}
