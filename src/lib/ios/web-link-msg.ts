'use client';

/**
 * 网页分享卡片消息（「AI 专属分屏浏览器」配套，第二十九轮）。
 *
 * sendWebLink 工具 / 用户发链接自动跟卡 往会话里插入 kind:'weblink' 消息：
 * 渲染为精美「网页分享卡片」（favicon + 标题 + 摘要 + 域名条），点击唤起 AI 分屏浏览器。
 *
 * 机制与 tool-status-bubble 完全同款：写会话 kv 存储 + 广播 'tool-status-msgs'
 * （三端聊天页现有监听器做按会话增量合并，无需新增监听）。
 */

import { kvGet, kvSet } from './idb-kv';
import { genId } from './db';
import { kvKeyForSession } from './tool-status-bubble';

export interface WebLinkCardData {
  url: string;
  title: string;
  /** 页面摘要（meta description 或正文前 120 字） */
  desc?: string;
  /** favicon URL（空 = 渲染首字母方块兜底） */
  favicon?: string;
}

interface WebLinkMsg {
  id: string;
  role: 'assistant' | 'peer';
  content: string;
  time: number;
  kind: 'weblink';
  weblink: WebLinkCardData;
}

/** 推一条网页分享卡片消息进会话（返回消息 id；sessionKey 空则静默跳过）。
 *  注意：不加 sys 标记——weblink 是正常可见消息（渲染走 kind 分支的精美卡片、
 *  AI 历史按 [网页] 序列化进上下文），不是 tool_status 那类系统提示行。 */
export function pushWebLinkBubble(sessionKey: string, card: WebLinkCardData): string {
  if (!sessionKey || !card.url) return '';
  const key = kvKeyForSession(sessionKey);
  const existing = kvGet<unknown[]>(key);
  const list = Array.isArray(existing) ? existing : [];
  const role: 'assistant' | 'peer' = sessionKey.startsWith('wx:') || sessionKey.startsWith('qq:') ? 'peer' : 'assistant';
  const id = genId();
  const msg: WebLinkMsg = {
    id,
    role,
    content: `[网页分享] ${card.title} ${card.url}`,
    time: Date.now(),
    kind: 'weblink',
    weblink: { url: card.url, title: card.title || card.url, desc: card.desc || '', favicon: card.favicon || '' },
  };
  kvSet(key, [...list, msg]);
  try {
    window.dispatchEvent(new CustomEvent('tool-status-msgs', { detail: { sessionKey } }));
  } catch {
    /* 忽略 */
  }
  return id;
}

/** 从一段文本里提取第一个 http(s) 链接（无 → null）。
 *  聊天发链接自动识别 + AI 判断「用户发了链接」共用。
 *  分享口令清洗（小红书「复制口令直达」根治）：
 *  - 「…复制口令，直达【小红书】https://xhslink.cn/abc123 打开App查看…」→ 只取纯链接，
 *    前后中文废话全部丢弃；链接尾部的全角关闭括号/书名号（】」』》）与中文标点也截掉，
 *    防止口令文案把 URL 污染成打不开的地址；
 *  - xhslink:// / xhsdiscover:// 等 App 专属 scheme 也认（经 normalizeShareUrl 归一成 https）。 */
export function extractFirstUrl(text: string): string | null {
  if (!text) return null;
  const s = String(text);
  // 1) 标准 http(s) 链接（截断集含全角关闭括号/引号/中文标点——口令常用它们把链接包在中间）
  const m = s.match(/https?:\/\/[^\s<>"'`）)\]】」』》｝，。！？、；：·…]+/i);
  if (m) return normalizeShareUrl(m[0]);
  // 2) App 专属协议（xhslink://a/xyz 等）：认下来交给 normalizeShareUrl 强制换成 https
  const mApp = s.match(/(?:xhslink|xhsdiscover|xiaohongshu):\/\/[^\s<>"'`）)\]】」』》｝，。！？、；：]+/i);
  if (mApp) return normalizeShareUrl(mApp[0]);
  // 3) 常见裸域名写法（www.xxx.com/yyy）——仅当词独立出现才认定，防误伤普通文字
  const m2 = s.match(/(?:^|[\s（(【\[])(www\.[a-z0-9-]+(?:\.[a-z]{2,})+)(\/[^\s<>"'`）)\]】」』》｝，。！？、；：]*)?/i);
  if (m2) return `https://${m2[1]}${m2[2] ?? ''}`;
  return null;
}

/** App 专属 scheme → https 域名映射（口令清洗第二棒） */
const APP_SCHEME_HOSTS: Record<string, string> = {
  xhslink: 'xhslink.cn',
  xhsdiscover: 'xiaohongshu.com',
  xiaohongshu: 'xiaohongshu.com',
};

/** 链接协议归一：App 专属协议 → 浏览器可打开的 https 网页链接。
 *  - xhslink://a/xyz            → https://xhslink.cn/a/xyz（scheme 后是纯路径 → 补映射域名）
 *  - xhslink://xhslink.cn/a/xyz → https://xhslink.cn/a/xyz（scheme 后已带域名 → 只换协议）
 *  - xhsdiscover://… / xiaohongshu://… 同理映射到 xiaohongshu.com
 *  - http(s) 原样返回；其他未知协议原样返回（由调用方拦截提示，不进 iframe）。 */
export function normalizeShareUrl(url: string): string {
  const t = (url || '').trim();
  if (!t) return t;
  if (/^https?:\/\//i.test(t)) return t;
  const m = t.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/(.*)$/);
  if (!m) return t;
  const scheme = m[1].toLowerCase();
  const host = APP_SCHEME_HOSTS[scheme];
  if (!host) return t;
  const rest = m[2].replace(/^\/+/, '');
  // scheme 后面已经跟着「域名/路径」形态（xhslink://xhslink.cn/a/x）→ 只换协议；
  // 否则当成纯路径（xhslink://a/xyz）→ 补上映射域名拼成 https 短链
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\//i.test(rest) || /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(rest)) {
    return `https://${rest}`;
  }
  return `https://${host}/${rest}`;
}
