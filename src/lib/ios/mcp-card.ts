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
  /** 状态徽标（如「待支付」「已下单」「搜索完成」） */
  badge?: string;
  /** APP 深链（真实注册 scheme 白名单内才直拉；三级路由 L1+2s 探测） */
  appLink?: string;
  /** 网页版链接（反内嵌/外卖类域名走系统浏览器；其余进 AI 内嵌浏览器） */
  webUrl?: string;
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
}

interface McpAppMsg {
  id: string;
  role: 'assistant' | 'peer';
  content: string;
  time: number;
  kind: 'mcpapp';
  mcpapp: McpAppCardData;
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
      badge: card.badge || '',
      appLink: card.appLink || '',
      webUrl: card.webUrl || '',
      linkOverride: card.linkOverride || '',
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

/** buildMcpCard 的交互配置 */
export interface McpCardOpts {
  query: string;
  title: string;
  desc: string;
  badge?: string;
  /** v2.8 刷新快照（actions 含 refresh 时必填）：重跑用的参数 */
  refreshArgs?: Record<string, unknown>;
  /** v2.8 卡片可用操作（默认无） */
  actions?: Array<'refresh' | 'cancel'>;
  /** v2.8.2 官方 MCP 返回的跳转 URL（原样透传为卡片主链接，禁止改拼 scheme/深链） */
  linkOverride?: string;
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
    badge: opts.badge,
    appLink: app.card.appLink ? mcpCardUrl(app.card.appLink, opts.query) : '',
    webUrl: app.card.webUrl ? mcpCardUrl(app.card.webUrl, opts.query) : '',
    linkOverride: opts.linkOverride || '',
    openText: app.card.openText,
    refresh: opts.actions?.includes('refresh') && opts.refreshArgs ? { mcpId: app.id, args: opts.refreshArgs } : undefined,
    actions: opts.actions,
    cancelled: false,
  };
}
