'use client';

/**
 * ============================================================================
 * MCP 卡片跳转 · 三级路由（v2.8.2 · 机主令「原样透传」铁律）
 * ============================================================================
 *
 * 背景（安卓点麦当劳卡片黑屏 · 根修）：
 * 旧版两步全错——①注册表自拼 scheme「mcdonalds://」（麦当劳中国 App 不注册自定义
 * scheme）塞给 location.href，安卓 Chrome 无 handler 报「网页无法打开」黑屏；
 * ②1.5s 兜底又把 www.mcdonalds.com.cn（实测 X-Frame-Options: SAMEORIGIN 反内嵌）
 * 塞进 AI 内嵌浏览器 iframe，被站点拒嵌 → 双重黑屏。
 *
 * 新规则（机主令「原样透传」）：
 *  - MCP 返回/注册表登记的跳转 URL 原样透传，禁止改拼 scheme、禁止未经探测的
 *    深链跳转、禁止反内嵌站点进 WebView；
 *  - 三级路由：
 *    L1 深链 scheme（仅限真实注册白名单）→ location.href 直拉、不进 WebView；
 *       1.5s 内页面未离开（Web 端 resolveActivity 等价物：无 App handler/黑屏）
 *       → Loading 提示 + Toast + 自动降级系统浏览器开 fallback（黑屏绝不超 2s）；
 *    L2 系统浏览器（window.open 新标签）→ App Links 官方域 / 实测反内嵌域 /
 *       外卖点餐类 MCP（机主令：禁止进内嵌 WebView）；
 *    L3 AI 内嵌浏览器 WebView → 其余 http(s)，打开前走服务端反内嵌探测
 *       （/api/embed-check），拒嵌自动降级系统浏览器（AIBrowserSheet 消费）。
 *  - v2.9 链接清洗（机主令四A）：http 强制升级 https（安卓 9+ 默认禁明文——明文
 *    链接进 WebView 直接黑屏）；裸域名补 https:// 头；相对路径不猜拼。
 *
 * 域名清单依据 2026-12-02 沙箱实测（scripts/probe-card-links.py）：
 *  - assetlinks.json 有效（Android App Links 官方声明）：
 *      weread.qq.com / dida365.com / map.baidu.com / pan.baidu.com
 *    （其余域名 .well-known/assetlinks.json 均为 SPA 兜底 HTML，无效声明）
 *  - 反内嵌实测（XFO/CSP 拒绝）：mcdonalds.com.cn(SAMEORIGIN) / lkcoffee.com
 *    (SAMEORIGIN) / xiaohongshu.com(DENY) / xhslink.cn / aihot.news(SAMEORIGIN)
 *  - h5.luckincoffee.com / run.waimai.meituan.com 沙箱 DNS 解析失败 →
 *    注册表已换官方主域（www.luckincoffee.com / waimai.meituan.com）
 */

import { openAIBrowser } from './ai-browser-store';
import { toast } from 'sonner';

// ---------------- 实测域名清单 ----------------

/**
 * 真实注册 scheme 白名单（公开深链资料佐证 + 注册表登记一致）：
 * imeituan(美团)/diditaxi(滴滴)/xhsdiscover(小红书)/bilibili(B站)/weread(微信读书)/
 * ticktick(滴答)/androidamap(高德)/bdapp(百度地图)/qqmap(腾讯地图)/baidunetdisk(网盘)。
 * 自拼 scheme（mcdonalds://、cn.12306://、luckincoffee:// 无注册佐证）已从注册表删除；
 * 白名单之外的 scheme 一律不直拉（按「禁止未经佐证的深链跳转」直接走 L2/L3）。
 */
const REAL_SCHEMES = new Set([
  'imeituan', 'diditaxi', 'xhsdiscover', 'bilibili', 'weread',
  'ticktick', 'androidamap', 'bdapp', 'qqmap', 'baidunetdisk',
]);

/** App Links 官方域（assetlinks.json 实测有效）：https 直开系统浏览器，系统自决拉 App */
const APP_LINK_DOMAINS = new Set(['weread.qq.com', 'dida365.com', 'map.baidu.com', 'pan.baidu.com']);

/** 实测反内嵌域（拒进 iframe；运行时 /api/embed-check 探测为准，本表是离线硬兜底） */
const EMBED_BLOCKED_DOMAINS = new Set([
  'mcdonalds.com.cn', 'lkcoffee.com', 'xiaohongshu.com', 'xhslink.cn', 'aihot.news',
]);

/** 外卖/点餐/打车购票类 MCP：一律系统浏览器（机主令「其余H5改为系统浏览器，禁止进内嵌WebView」） */
const TAKEOUT_MCP_IDS = new Set(['mcd', 'luckin', 'paotui', 'didi', 'train12306']);

// ---------------- 链接清洗（v2.9 机主令四A） ----------------

/**
 * H5 链接清洗（原样透传的最后一道卫生检查，不改变语义只修传输层）：
 *  - http:// → 强制升级 https://（安卓 9+ 默认禁明文，明文链接进 WebView 直接黑屏——常见坑）；
 *  - 「www.x.com/path」裸域名（无协议头）→ 补 https://（残缺链接补全为合法 https）；
 *  - 相对路径（/pages/…）无法补全域名——前端禁止猜测拼接，原样返回（L3 会如实提示）；
 *  - scheme（imeituan:// 等）原样不动（深链不是 H5，不适用 https 升级）。
 */
export function sanitizeCardLink(url: string): string {
  const u = (url || '').trim();
  if (!u) return u;
  // 深链 scheme：原样透传（禁止改拼）
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(u)) {
    return /^http:\/\//i.test(u) ? `https://${u.slice(7)}` : u;
  }
  // 裸域名（www.x.com/… 或 x.com 形态，含中文路径也认）：补 https://
  if (/^[\w-]+(\.[\w-]+)+(\/|$|\?|#)/.test(u)) return `https://${u}`;
  // 其余（相对路径/口令/空）：原样，交路由层如实处理
  return u;
}

// ---------------- 路由判定（纯函数，可单测） ----------------

export interface CardLinkInput {
  /** MCP id（注册表；外卖类强制 L2 用） */
  mcpId?: string;
  /** 注册表深链（仅真实注册 scheme 白名单内才直拉） */
  appLink?: string;
  /** 跳转 URL：MCP 官方返回（linkOverride）优先，其次注册表 webUrl —— 原样透传 */
  webUrl?: string;
}

export type CardLinkRoute =
  | { level: 1; kind: 'scheme'; scheme: string; fallback: string }
  | {
      level: 2;
      kind: 'system-browser';
      url: string;
      reason: 'app-link' | 'embed-blocked' | 'takeout-rule';
    }
  | { level: 3; kind: 'webview'; url: string };

/** 取 https(s) URL 的 host（去 www. 前缀；解析失败返回空） */
export function cardLinkHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** host 命中域名集合（含任意子域：a.b.c.com 命中 c.com） */
function hostIn(host: string, set: Set<string>): boolean {
  if (!host) return false;
  if (set.has(host)) return true;
  return [...set].some((d) => host.endsWith(`.${d}`));
}

/** scheme 字符串（如 'imeituan://x'）的 scheme 名（'imeituan'）；非 scheme 返回 '' */
export function schemeNameOf(link: string): string {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec((link || '').trim());
  return m ? m[1].toLowerCase() : '';
}

/**
 * 三级路由判定（纯函数）：原样透传，不改拼任何 URL（仅做传输层卫生清洗：
 * http→https 升级 + 裸域名补协议头——语义不变，防安卓 9+ 禁明文黑屏）。
 * - L1：appLink 是真实注册 scheme 且有 https 兜底 → scheme 直拉 + 1.5s 探测降级；
 * - L2：webUrl 命中外卖类 MCP / 反内嵌域 / App Links 域 → 系统浏览器；
 * - L3：其余 http(s) → AI 内嵌浏览器（运行时反内嵌探测兜底）。
 */
export function routeCardLink(input: CardLinkInput): CardLinkRoute {
  const webUrl = sanitizeCardLink((input.webUrl || '').trim());
  const appLink = (input.appLink || '').trim();
  const webIsHttp = /^https?:\/\//i.test(webUrl);

  // L1：真实注册 scheme + https 兜底 → 直拉（1.5s 探测在执行层）
  if (REAL_SCHEMES.has(schemeNameOf(appLink)) && webIsHttp) {
    return { level: 1, kind: 'scheme', scheme: appLink, fallback: webUrl };
  }

  // L2：https 直开系统浏览器（App Links 域 / 反内嵌域 / 外卖点餐类）
  if (webIsHttp) {
    const host = cardLinkHost(webUrl);
    if (hostIn(host, EMBED_BLOCKED_DOMAINS)) {
      return { level: 2, kind: 'system-browser', url: webUrl, reason: 'embed-blocked' };
    }
    if (input.mcpId && TAKEOUT_MCP_IDS.has(input.mcpId)) {
      return { level: 2, kind: 'system-browser', url: webUrl, reason: 'takeout-rule' };
    }
    if (hostIn(host, APP_LINK_DOMAINS)) {
      return { level: 2, kind: 'system-browser', url: webUrl, reason: 'app-link' };
    }
    return { level: 3, kind: 'webview', url: webUrl };
  }

  // 无 https 兜底：scheme 在白名单内仍直拉（1.5s 探测后无路可降，如实静默）；
  // 自拼 scheme 不直拉（黑屏根修）——返回 L2 用 scheme 自身没意义，返回 webview 会
  // 渲染「App 专属协议」提示卡（AIBrowserSheet 已有），交给它如实告知。
  if (REAL_SCHEMES.has(schemeNameOf(appLink))) {
    return { level: 1, kind: 'scheme', scheme: appLink, fallback: '' };
  }
  if (appLink) {
    return { level: 3, kind: 'webview', url: appLink };
  }
  return { level: 3, kind: 'webview', url: webUrl };
}

// ---------------- 路由执行 ----------------

/** 深链探测窗口：拉起后 1.5s 仍未离开页面 = 无 App handler / 黑屏 → 计时降级（机主令） */
const SCHEME_PROBE_MS = 1500;
/** Loading 露出阈值：>1s 仍未离开才显示（避免正常拉起闪烁）（机主令「>1s显示Loading」） */
const LOADING_HINT_MS = 1000;

/** 系统浏览器打开（新标签）：弹窗被拦截时退 location 直跳（等价系统浏览器） */
export function openInSystemBrowser(url: string): void {
  const w = window.open(url, '_blank', 'noopener');
  if (!w) {
    try {
      window.location.href = url;
    } catch {
      /* 非法 URL 静默（路由层已保证 http(s)） */
    }
  }
}

/**
 * L1 执行：scheme 直拉 + 1.5s 计时降级（机主令「拉起后1.5秒检测 app 仍在前台/界面
 * 无内容 → 自动用系统浏览器打开 fallback https 链接」——try-catch 覆盖不了「拉起
 * 成功但黑屏」，必须用计时检测）。
 * - >1s 仍未离开 → Loading toast（不打扰正常拉起）；
 * - 1.5s 仍未离开（pagehide/visibilitychange 均未触发）→ 判定无 handler/黑屏 →
 *   Toast「未找到对应页面，正在为您打开网页版」+ 自动降级系统浏览器（不是只弹提示）。
 */
function execSchemeRoute(scheme: string, fallback: string): void {
  let left = false;
  const onHide = (): void => {
    left = true;
  };
  window.addEventListener('pagehide', onHide, { once: true });
  document.addEventListener('visibilitychange', onHide);
  try {
    window.location.href = scheme;
  } catch {
    /* scheme 无处理器：静默，走 1.5s 计时兜底 */
  }
  // >1s Loading 露出（正常拉起 1s 内已离开页面则永不打扰）
  const loadingTimer = window.setTimeout(() => {
    if (!left && document.visibilityState === 'visible') {
      toast('正在唤起对应应用…', { duration: SCHEME_PROBE_MS - LOADING_HINT_MS + 500 });
    }
  }, LOADING_HINT_MS);
  // 1.5s 计时降级（机主令：任何情况黑屏不超过 2 秒）
  window.setTimeout(
    () => {
      window.clearTimeout(loadingTimer);
      document.removeEventListener('visibilitychange', onHide);
      // 未离开 + 页面仍可见 → 无 handler（或 WebView 不支持 scheme / 拉起黑屏）→ 降级
      if (!left && document.visibilityState === 'visible') {
        if (fallback) {
          toast('未找到对应页面，正在为您打开网页版', { duration: 3000 });
          openInSystemBrowser(fallback);
        } else {
          // 无 fallback（注册表无兜底 H5）：如实告知，不空转
          toast('未能打开对应应用（未安装或链接不被支持）', { duration: 3000 });
        }
      }
    },
    SCHEME_PROBE_MS,
  );
}

/**
 * 执行三级路由（MCP 卡片点击入口·唯一收口）。
 * 常驻跳转日志（机主令「打印卡片按钮最终执行的完整URL/scheme」）：黑屏排查时
 * 看 [card-link] 即知最终执行的是哪级路由、哪个 URL/scheme。
 */
export function openCardLink(input: CardLinkInput): void {
  const route = routeCardLink(input);
  const target = route.kind === 'scheme' ? route.scheme : route.url;
  console.log(
    `[card-link] L${route.level} ${route.kind}${route.kind === 'system-browser' ? `(${route.reason})` : ''} → ${target}` +
      (route.kind === 'scheme' && route.fallback ? `（1.5s 未离开降级 → ${route.fallback}）` : ''),
  );

  if (route.kind === 'scheme') {
    execSchemeRoute(route.scheme, route.fallback);
    return;
  }

  if (route.kind === 'system-browser') {
    openInSystemBrowser(route.url);
    return;
  }

  // L3：AI 内嵌浏览器（AIBrowserSheet 打开时跑 /api/embed-check，拒嵌自动降级）
  openAIBrowser({ url: route.url, origin: 'link' });
}

/**
 * v2.9 统一收口入口（机主令「抽一个公共的 openExternalCard(url, fallback)，所有
 * MCP 卡片按钮统一调用，禁止各卡片自己写跳转」）：
 * - url 为深链 scheme（imeituan:// 等非 http 协议）且给了 fallback → L1 直拉+1.5s
 *   计时降级开 fallback；
 * - url 为 https（App Links 官方域等）→ 原样透传直接打开（系统自决拉起已装 App，
 *   禁止改拼 scheme）；
 * - 反内嵌域 / 外卖类按路由规则走系统浏览器；其余进 AI 内嵌浏览器（拒嵌自动降级）。
 * 新卡片组件一律用它，不要自己 window.open / location.href。
 */
export function openExternalCard(url: string, fallback?: string): void {
  const u = (url || '').trim();
  const isDeepLink = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(u) && !/^https?:\/\//i.test(u);
  openCardLink(isDeepLink && fallback ? { appLink: u, webUrl: fallback } : { webUrl: u });
}
