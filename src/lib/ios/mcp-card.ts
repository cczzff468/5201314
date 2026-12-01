'use client';

/**
 * ============================================================================
 * MCP 跳转卡片消息（v2.7 · 机主令「需要发卡片的 MCP 都要发卡片」）
 * ============================================================================
 *
 * AI 调用 mcp_* 工具（外卖/地图/打车/小红书/B站…）时，系统自动往当前聊天会话
 * 推一张 kind:'mcpapp' 消息——精美 MCP 卡片（品牌色图标块 + 标题 + 摘要 + 跳转按钮）。
 * 机主点卡片一键直达对应 APP：
 *   - 真机环境：深链 scheme 拉起对应 App（滴滴/瑞幸/B站/小红书…）
 *   - 网页环境：自动降级 AI 分屏浏览器打开网页版（无需离开聊天）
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
  /** APP 深链（真机拉起 App；网页环境自动降级 webUrl） */
  appLink?: string;
  /** 网页版链接（AI 分屏浏览器打开） */
  webUrl?: string;
  /** 按钮文案（默认「打开 App」） */
  openText?: string;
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
      openText: card.openText || '',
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

// ---------------- 卡片构造（按注册表 + 查询词） ----------------

/** {query} 占位符替换 */
export function mcpCardUrl(template: string, query: string): string {
  if (!template) return '';
  return template.replace('{query}', encodeURIComponent(query || ''));
}

/**
 * 按注册表配置 + 本次调用上下文构造跳转卡片。
 * desc 由调用方（mcp-client 的各 MCP 数据生成器）传入结果摘要。
 */
export function buildMcpCard(app: McpAppDef, opts: { query: string; title: string; desc: string; badge?: string }): McpAppCardData {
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
    openText: app.card.openText,
  };
}
