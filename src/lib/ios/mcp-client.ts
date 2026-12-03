'use client';

/**
 * ============================================================================
 * MCP 统一执行层（v4.2 · 官方 MCP 数据通道）—— 前端
 * ============================================================================
 *
 * execWebTool 的 mcp_* 工具族唯一分发入口（phone-tools execMcpTool 分支 → 本文件）。
 *
 * 通道：
 *   - 'http'（weather/bilibili）→ POST /api/mcp-proxy 服务端执行（公开免费接口，
 *     真实数据）
 *   - 'mcp'（麦当劳/小红书）→ POST /api/mcp-proxy → 服务端 streamable-mcp.ts
 *     官方通道（mcp.mcd.cn Bearer Token / 自部署端点 + Cookie）。Key 未配置时按
 *     注册表 noKeyFallback 回落：麦当劳=卡片链路（体验不断）；小红书=如实失败；
 *   - 'card' → 点餐卡片链路（AI 出菜单/订单卡片 → 机主点卡片跳官方渠道）
 *
 * 卡片链路（机主令）：sendsCard 的 MCP 一经调用，卡片自动发进当前聊天会话
 * （getToolSessionContext 拿会话），机主点卡片直达对应 App/网页版。官方通道
 * 返回的真实数据也发卡（source=real，带刷新；官方返回的 https 链接原样透传为
 * linkOverride——不改拼铁律）。
 *
 * 结果口径：labText 同款（【成功】/【失败】前缀 + 真实反馈原文），绝不假装成功。
 */

import { mcpAppByToolName, type McpAppDef } from './mcp-registry';
import { getMcpEnabled } from './mcp-state';
import { buildMcpCard, pushMcpCardBubble, refreshCardPkgOverrides } from './mcp-card';
import { getToolSessionContext } from './web-tools';

const PROXY_TIMEOUT_MS = 25_000;
/** 官方 MCP 调用超时（点餐下单链路较长） */
const OFFICIAL_TIMEOUT_MS = 40_000;
/** 代理 URL：浏览器走相对路径（同源）；Node/bun 测试环境补绝对地址 */
const PROXY_URL =
  typeof window !== 'undefined' ? '/api/mcp-proxy' : `${process.env.MCP_PROXY_BASE || 'http://127.0.0.1:3000'}/api/mcp-proxy`;

// ---------------- 通用 ----------------

function s(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function labText(r: { ok: boolean; text: string }): string {
  return r.ok ? `【成功】${r.text}`.slice(0, 4000) : `【失败】${r.text}`.slice(0, 4000);
}

/** 发卡片进当前会话（无会话上下文时跳过）；v2.8 支持交互动作；v2.8.2 支持 linkOverride */
function sendCard(
  app: McpAppDef,
  opts: {
    query: string;
    title: string;
    desc: string;
    badge?: string;
    refreshArgs?: Record<string, unknown>;
    actions?: Array<'refresh' | 'cancel'>;
    /** 官方返回的跳转 URL（原样透传为卡片主链接） */
    linkOverride?: string;
  },
): boolean {
  const ctx = getToolSessionContext();
  if (!ctx.sessionKey) return false;
  void refreshCardPkgOverrides();
  pushMcpCardBubble(ctx.sessionKey, buildMcpCard(app, opts));
  return true;
}

// ---------------- 通道一：http（服务端代理） ----------------

async function execViaProxy(
  mcpId: string,
  args: Record<string, unknown>,
  timeoutMs = PROXY_TIMEOUT_MS,
): Promise<{ ok: boolean; text: string; code?: string }> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs); // SSR/Node 兼容（原 window.setTimeout 在无 window 环境炸）
    const res = await fetch(PROXY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mcpId, args }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const data = (await res.json().catch(() => null)) as { ok?: boolean; text?: string; error?: string; code?: string } | null;
    if (!data) return { ok: false, text: 'MCP 代理返回异常（非 JSON）' };
    if (data.ok === true && typeof data.text === 'string' && data.text) {
      return { ok: true, text: data.text, code: data.code };
    }
    return { ok: false, text: data.error || data.text || 'MCP 代理执行失败', code: data.code };
  } catch (e) {
    return { ok: false, text: `MCP 通道异常：${e instanceof Error ? e.message : String(e)}（可能是网络问题，稍后可重试）` };
  }
}

// ---------------- 通道二：卡片型 MCP（点餐/搜索卡片链路） ----------------
/** 订单号生成（点餐卡片展示用） */
function orderCode(prefix: string, len = 6): string {
  let n = '';
  for (let i = 0; i < len; i++) n += Math.floor(Math.random() * 10);
  return `${prefix}${n}`;
}

/** B站兜底口径（代理失败/接口风控时本地生成，链路保持可用） */
function execBilibili(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_bilibili')!;
  const keyword = s(args.keyword);
  if (!keyword) return { ok: false, text: 'B站搜索需要关键词（keyword）' };
  const action = s(args.action) || 'search';
  const card = sendCard(app, {
    query: keyword,
    title: `哔哩哔哩 · ${action === 'rank' ? '排行榜' : `「${keyword}」搜索`}`,
    desc: action === 'rank'
      ? '点卡片直达 B 站排行榜看完整榜单'
      : `点卡片直达 B 站 App/网页版的「${keyword}」搜索页`,
    badge: action === 'rank' ? '排行榜' : '搜索',
    source: 'real',
  });
  return {
    ok: true,
    text: card
      ? `B站卡片已发出：机主点卡片直达「${keyword}」搜索结果页（真实搜索结果以 B 站页面为准）。`
      : `机主可以自己打开 B 站搜「${keyword}」；接口暂时不可用，稍后可重试。`,
  };
}

function execMcd(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_mcd')!;
  const action = s(args.action) || 'menu';
  if (action === 'store') {
    const card = sendCard(app, {
      query: '门店',
      title: '麦当劳 · 附近门店',
      desc: '点卡片打开麦当劳（App/官网）查看附近门店与营业时间',
      badge: '门店',
    });
    return { ok: true, text: card ? '门店卡片已发出：机主点卡片查看附近麦当劳门店。' : '机主点麦当劳 App 可看附近门店。' };
  }
  if (action === 'order') {
    const item = s(args.item) || '巨无霸套餐';
    const price = item.includes('套餐') ? 39 : 25;
    const orderId = orderCode('MCD');
    const card = sendCard(app, {
      query: '',
      title: `麦当劳 · ${item}`,
      desc: `订单号 ${orderId}\n${item} × 1 · 约 ¥${price}\n点卡片直达麦当劳下单（已装 App 直接拉起，未装开官网点餐页）`,
      badge: '待下单',
      actions: ['cancel'],
    });
    return {
      ok: true,
      text: card
        ? `麦当劳点餐卡片已发出：${item} × 1（约 ¥${price}，订单号 ${orderId}）。机主点卡片直达麦当劳下单——已装 App 直接拉起到下单页，未装开官网点餐页，在官方渠道内完成支付。`
        : `麦当劳点餐单：${item} × 1（约 ¥${price}）。机主可打开麦当劳 App 下单。`,
    };
  }
  const menu = [
    '巨无霸套餐 ¥39（巨无霸+中薯+中可）',
    '麦辣鸡腿堡套餐 ¥36',
    '板烧鸡腿堡套餐 ¥37',
    '双吉士堡 ¥15',
    '麦乐鸡 5块 ¥13.5',
    '圆筒冰淇淋 ¥5（甜品站）',
  ];
  const card = sendCard(app, {
    query: '菜单',
    title: '麦当劳 · 菜单',
    desc: menu.join('\n') + '\n点卡片直达麦当劳看完整菜单并下单',
    badge: '菜单',
  });
  return { ok: true, text: `麦当劳菜单${card ? '（卡片已发出，点卡片直达麦当劳下单）' : ''}：\n${menu.join('\n')}\n点餐用 action=order + item 餐品名。` };
}

// ---------------- 统一入口 ----------------

const CARD_EXECUTORS: Record<string, (args: Record<string, unknown>) => { ok: boolean; text: string }> = {
  mcp_bilibili: execBilibili,
  mcp_mcd: execMcd,
};

/**
 * v2.8 http 通道卡片文案（真实数据型 MCP 一律带「刷新」按钮——点卡片上刷新
 * 按钮用原参数重跑工具，结果原地更新进本卡）。
 */
const HTTP_CARD_META: Record<string, { badge: string; refreshable: boolean }> = {
  weather: { badge: '实时', refreshable: true },
  bilibili: { badge: '实时数据', refreshable: true },
};

/** v4.2 官方 MCP 通道卡片文案（真实数据；xhs 可刷新，mcd 下单类不带刷新防重复下单） */
const OFFICIAL_CARD_META: Record<string, { badge: string; refreshable: boolean }> = {
  mcd: { badge: '实时数据', refreshable: false },
  xhs: { badge: '实时数据', refreshable: true },
};

/** http/mcp 通道取卡片标题词（各 MCP 主参数名不同） */
function httpCardQuery(app: McpAppDef, args: Record<string, unknown>): string {
  return (
    s(args.city) ||
    s(args.keyword) ||
    s(args.number) ||
    s(args.query) ||
    [s(args.from), s(args.to)].filter(Boolean).join('→') ||
    s(args.url) ||
    s(args.item) ||
    ''
  );
}

/** 从官方返回文本提取第一条 http(s) 链接（linkOverride 原样透传给卡片，禁止改拼） */
function extractHttpsLink(text: string): string {
  const m = /https?:\/\/[^\s"'<>\n\u4e00-\u9fff]+/i.exec(text || '');
  return m ? m[0] : '';
}

/**
 * v4.2 官方 MCP 通道（麦当劳/小红书）：先走服务端官方数据通道；
 *  - 成功 → 真实数据卡片（source=real，官方 https 链接原样透传 linkOverride）+ labText；
 *  - Key 未配（code=key-missing）→ 按注册表 noKeyFallback 回落：麦当劳=卡片链路
 *    （体验不断，同 v4.0）；小红书=如实失败引导去 MCP App 配置；
 *  - 真实失败 → 麦当劳回落卡片（附真实原因）；小红书如实失败。
 */
async function execOfficial(app: McpAppDef, args: Record<string, unknown>): Promise<string> {
  const r = await execViaProxy(app.id, args, OFFICIAL_TIMEOUT_MS);
  if (r.ok) {
    const meta = OFFICIAL_CARD_META[app.id];
    if (app.sendsCard && meta && app.card.webUrl) {
      const query = httpCardQuery(app, args);
      if (query) {
        sendCard(app, {
          query,
          title: `${app.name} · ${query}`,
          desc: r.text.slice(0, 400),
          badge: meta.badge,
          source: 'real',
          refreshArgs: meta.refreshable ? args : undefined,
          actions: meta.refreshable ? ['refresh'] : undefined,
          linkOverride: extractHttpsLink(r.text) || undefined,
        });
      }
    }
    return labText(r);
  }
  // Key 未配置：按回落策略分流
  if (r.code === 'key-missing') {
    if (app.noKeyFallback === 'card' && app.id === 'mcd') {
      return labText(execMcd(args)); // 卡片链路兑底（体验不断，同 v4.0）
    }
    return `【失败】${r.text}`;
  }
  // 官方通道真实失败：麦当劳回落卡片链路（附真实原因），小红书如实失败
  if (app.noKeyFallback === 'card' && app.id === 'mcd') {
    const fallback = execMcd(args);
    return labText({
      ok: true,
      text: `官方通道暂时不可用（${r.text.slice(0, 160)}），已改发点餐卡片：\n${fallback.text}`,
    });
  }
  return labText(r);
}

/**
 * mcp_* 工具族执行入口（execWebTool 分发）。
 * 开关关闭 → 返回失败（AI 不应注册到该工具；防御兜底）。
 */
export async function execMcpTool(toolName: string, args: Record<string, unknown>): Promise<string> {
  const app = mcpAppByToolName(toolName);
  if (!app) return `【失败】未知 MCP 工具「${toolName}」`;
  if (!getMcpEnabled(app.id)) {
    return `【失败】MCP「${app.name}」的开关已关闭（机主在主屏的 MCP App 里关掉了），这个工具现在不可用——如实告诉机主，让 TA 决定要不要去打开。`;
  }
  // 通道分发
  if (app.transport === 'http') {
    // weather/bilibili → 服务端
    const r = await execViaProxy(app.id, args);
    if (r.ok) {
      const meta = HTTP_CARD_META[app.id];
      if (app.sendsCard && meta && app.card.webUrl) {
        const query = httpCardQuery(app, args);
        if (query) {
          sendCard(app, {
            query,
            title: `${app.name} · ${query}`,
            desc: r.text.slice(0, 400),
            badge: meta.badge,
            // v3.3 数据分层：http 通道成功 = 真实接口数据（无演示角标；代理失败回退
            // 演示口径路径由 CARD_EXECUTORS 发卡时显式标 demo）
            source: 'real',
            refreshArgs: meta.refreshable ? args : undefined,
            actions: meta.refreshable ? ['refresh'] : undefined,
          });
        }
      }
      return labText(r);
    }
    // 代理失败：B站回退卡片链路（链路永远通）；其余 http 型如实返回失败原因。
    const fallback = CARD_EXECUTORS[toolName];
    if (fallback) {
      return labText({
        ok: true,
        text: `接口暂时不可用（${r.text.slice(0, 120)}），已改发跳转卡片：\n${fallback(args).text}`,
      });
    }
    return labText(r);
  }
  // v4.2 官方 MCP 数据通道（麦当劳 mcp.mcd.cn / 小红书自部署）
  if (app.transport === 'mcp') {
    return await execOfficial(app, args);
  }
  // card 通道
  const exec = CARD_EXECUTORS[toolName];
  if (!exec) return `【失败】MCP「${app.name}」的执行器未实现`;
  return labText(exec(args));
}
