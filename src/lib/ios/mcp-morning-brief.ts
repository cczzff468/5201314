'use client';

/**
 * ============================================================================
 * MCP 早安简报（v2.8 · 机主令「AI 主动使用 MCP 加强·早安简报卡片」）
 * ============================================================================
 *
 * 形态（对齐 wx-rescan-reminder 常驻模式：PhoneShell 副作用引入一次，模块级单例）：
 * - 7:00–10:30 之间打开网页（或轮询到点）且今天还没发过 → 主动发一次「今日简报」：
 *     · 真实天气（mcp_weather 服务端 Open-Meteo，城市读天气 App 的选择，默认北京）
 *     · 全网热搜（mcp_hotlist 微博榜，取前 3 条）
 *     · 待办汇总（本地滴答清单 mcp-dida-tasks-v1）
 *   → 一张可「刷新」的简报卡片发进 AI 主会话（sms:assistant）+ 系统通知提醒机主来看。
 * - 一天一次（localStorage mcp-brief-at 记日期，跨刷新/重开不重复）；
 * - 数据源任一失败跳过该段（如实——简报里写「暂不可用」），整卡失败静默不刷屏；
 * - 只有至少一个数据源 MCP 开着才发（全关时不打扰）。
 */

import { getMcpEnabled } from './mcp-state';
import { pushMcpCardBubble, type McpAppCardData } from './mcp-card';
import { kvGet } from './idb-kv';
import { localDB } from './db';

// ---------------- 节奏常量 ----------------

/** 轮询间隔（10 分钟：简报窗口内不频繁刷） */
const POLL_MS = 10 * 60_000;
/** 首查延迟（避开首屏挂载高峰） */
const FIRST_CHECK_MS = 18_000;
/** localStorage 防重键（值为 YYYY-MM-DD：一天一次） */
const LS_BRIEF_AT = 'mcp-brief-at';
/** 简报窗口：7:00–10:30 */
const WINDOW_START_H = 7;
const WINDOW_END_MIN = 10 * 60 + 30;
/** 目标会话：AI 主会话（信息 App 的 assistant 线程） */
const BRIEF_SESSION = 'sms:assistant';

// ---------------- 单例 ----------------

let started = false;
// v4.9.75 tsc 收口：值来自 window.setInterval（浏览器恒 number），旧类型 ReturnType<typeof setTimeout>
// 被 @types/node 抢解析成 Timeout —— 对齐 window.setInterval 的真实返回
let timer: number | null = null;
let sending = false;

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 今天是否已发过简报（localStorage 优先，内存兜底由 localStorage 不可用场景静默跳过） */
function sentToday(): boolean {
  try {
    return window.localStorage.getItem(LS_BRIEF_AT) === todayStr();
  } catch {
    return false;
  }
}

function markSent(): void {
  try {
    window.localStorage.setItem(LS_BRIEF_AT, todayStr());
  } catch {
    /* 存储不可用：本次会话内靠 sending 防重入 */
  }
}

/** 现在是否在简报窗口（7:00–10:30） */
function inWindow(): boolean {
  const d = new Date();
  const minutes = d.getHours() * 60 + d.getMinutes();
  return minutes >= WINDOW_START_H * 60 && minutes <= WINDOW_END_MIN;
}

// ---------------- 数据源 ----------------

/** 天气 App 选的城市（IndexedDB settings/weatherCity；读不到用北京） */
async function briefCity(): Promise<string> {
  try {
    const row = await localDB.get('settings', 'weatherCity');
    if (row && typeof row === 'object' && typeof (row as { value?: unknown }).value === 'string' && (row as { value: string }).value.trim()) {
      return (row as { value: string }).value.trim();
    }
  } catch {
    /* IndexedDB 不可用：默认城市 */
  }
  return '北京';
}

/** 调服务端 MCP 代理（POST /api/mcp-proxy），失败返回空串 */
async function callProxy(mcpId: string, args: Record<string, unknown>): Promise<string> {
  try {
    const res = await fetch('/api/mcp-proxy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mcpId, args }),
    });
    const data = (await res.json()) as { ok?: boolean; text?: string };
    if (data.ok === true && typeof data.text === 'string' && data.text) return data.text;
    return '';
  } catch {
    return '';
  }
}

/** 本地滴答待办（与 mcp-client execDida 同库） */
function briefTodos(): string[] {
  const raw = kvGet<unknown[]>('mcp-dida-tasks-v1');
  const list = Array.isArray(raw) ? (raw as Array<{ task?: string; due?: string }>) : [];
  return list
    .filter((t) => t && typeof t.task === 'string' && t.task.trim())
    .slice(-4)
    .map((t) => `- ${String(t.task).trim()}${t.due ? `（${String(t.due).trim()}）` : ''}`);
}

// ---------------- 简报主体 ----------------

async function sendBrief(): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    const city = await briefCity();
    const wantWeather = getMcpEnabled('weather');
    const wantHotlist = getMcpEnabled('hotlist');
    const todos = briefTodos();
    if (!wantWeather && !wantHotlist && todos.length === 0) return; // 数据源全关：不打扰

    const sections: string[] = [];
    let weatherArgs: Record<string, unknown> = { city };
    if (wantWeather) {
      const w = await callProxy('weather', { city });
      if (w) {
        // 取实时行 + 今明后三行 + 建议行（服务端返回的完整文本直接裁前 5 行）
        sections.push(`【${city} · 天气】\n${w.split('\n').slice(0, 6).join('\n')}`);
      } else {
        sections.push(`【${city} · 天气】暂不可用（可稍后点卡片上的「刷新」重试）`);
      }
    }
    if (wantHotlist) {
      const h = await callProxy('hotlist', { source: 'weibo' });
      if (h) {
        const lines = h.split('\n').filter((l) => l.trim()).slice(0, 4);
        sections.push(`【全网热搜】\n${lines.join('\n')}`);
      } else {
        sections.push('【全网热搜】暂不可用');
      }
    }
    if (todos.length > 0) {
      sections.push(`【今天待办 · ${todos.length} 条】\n${todos.join('\n')}`);
    }

    const d = new Date();
    const dateLabel = `${d.getMonth() + 1}月${d.getDate()}日`;
    const hour = d.getHours();
    const greet = hour < 9 ? '早上好呀' : '上午好';
    const card: McpAppCardData = {
      mcpId: 'weather',
      appName: '今日简报',
      icon: '☀️',
      tone: '#FF9500',
      title: `${greet} · 今日简报（${dateLabel}）`,
      desc: sections.join('\n\n').slice(0, 600),
      badge: '早安',
      webUrl: 'https://tianqi.moji.com/',
      openText: '看天气详情',
      refresh: wantWeather ? { mcpId: 'weather', args: weatherArgs } : undefined,
      actions: wantWeather ? ['refresh'] : undefined,
      cancelled: false,
    };
    pushMcpCardBubble(BRIEF_SESSION, card);

    // 系统通知（后台/锁屏可见；失败静默）
    try {
      const { showSystemNotification } = await import('./system-notify');
      await showSystemNotification('今日简报已送达', {
        body: `${greet}——${city}天气、AI 圈热点${todos.length > 0 ? `、${todos.length} 条待办` : ''}都在简报卡片里，去和 TA 聊聊吧`,
        tag: 'mcp-morning-brief',
      });
    } catch {
      /* 通知失败不影响简报本身 */
    }
    markSent();
  } catch {
    /* 任何失败静默（不打扰机主） */
  } finally {
    sending = false;
  }
}

// ---------------- 常驻入口 ----------------

function check(): void {
  if (sentToday() || !inWindow()) return;
  void sendBrief();
}

/** 模块单例启动（PhoneShell 副作用 import 引入一次） */
export function startMcpMorningBrief(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.setTimeout(check, FIRST_CHECK_MS);
  timer = window.setInterval(check, POLL_MS);
  const onVisible = (): void => {
    if (document.visibilityState === 'visible') check();
  };
  document.addEventListener('visibilitychange', onVisible);
}

if (typeof window !== 'undefined') {
  startMcpMorningBrief();
}
