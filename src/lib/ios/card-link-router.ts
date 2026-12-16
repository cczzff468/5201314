'use client';

/**
 * ============================================================================
 * MCP 卡片跳转 · 原生 Intent 直唤（v3.0 · 机主令「全权交给 MCP 卡片跳转」）
 * ============================================================================
 *
 * v3.0 重写（机主令：点卡片还是一片黑，彻底废弃旧点击逻辑）：
 *  - 绝对禁止在 App 内用隐藏 iframe / 新建 WebView 渲染卡片链接——旧 L3「AI 内嵌
 *    浏览器」路由从卡片链路整体删除（麦当劳等站点反内嵌，内嵌必黑屏）；
 *  - 一切卡片点击优先走【原生 Intent】（Capacitor 自建桥 → NativePerceptionPlugin
 *    .openUrl：Intent.ACTION_VIEW + FLAG_ACTIVITY_NEW_TASK）。https 链接交给系统后，
 *    安卓自动弹「用浏览器打开 / 用麦当劳 App 打开」选择菜单，系统自决拉起；
 *  - 深链 scheme（imeituan:// 等）经同一 Intent 抛给系统：装了对应 App 直接拉起；
 *    ActivityNotFoundException（未安装/无 handler）→ 原生端自动降级 fallback 网页
 *    （PackageManager 等价能力：resolveActivity 失败即没有 App 接）；
 *  - 原生桥不可用（纯网页环境 / 旧 APK 未含 openUrl）→ 无缝回落 Web 通道：
 *    真实注册 scheme 直拉 + 1.5s 计时探测降级；https 用 window.open（系统浏览器）；
 *  - 空链接/非法链接前置拦截：提示「卡片链接已失效」，绝不带着坏链接去拉系统。
 *
 * v2.9 传输层卫生（保留）：http 强升 https（安卓 9+ 默认禁明文）；裸域名补协议头；
 * 相对路径不猜拼。原样透传铁律（保留）：不改拼 scheme、不猜参数——MCP 返回什么就
 * 交给系统什么，系统比前端聪明。
 *
 * 域名实测依据 2026-12-02（scripts/probe-card-links.py）：assetlinks.json 有效仅
 * weread.qq.com / dida365.com / map.baidu.com / pan.baidu.com；反内嵌实锤
 * mcdonalds.com.cn / lkcoffee.com / xiaohongshu.com / xhslink.cn / aihot.news。
 * 这些清单在新架构下只剩日志用途（全部交给系统 Intent，由系统自决），不再决定路由。
 */

import { toast } from 'sonner';
import { nativeOpenUrl } from './native-perception';

// ---------------- 实测域名清单（仅日志参考；路由已全交系统 Intent） ----------------

/**
 * 真实注册 scheme 白名单（公开深链资料佐证 + 注册表登记一致）：
 * imeituan(美团)/diditaxi(滴滴)/xhsdiscover(小红书)/androidamap(高德)/mcdapp(麦当劳)/
 * snssdk1128(抖音)。v4.4：B站 MCP 已删——bilibili scheme 移出白名单（B站链接走 https）。
 * （v3.3：微信读书/滴答/百度地图/腾讯地图/网盘五个 MCP 已下线——白名单同步收缩）
 * v3.0：白名单只用于「原生桥不可用时的 Web 兜底直拉」——原生通道下 scheme 与 https
 * 一样直接 ACTION_VIEW，由系统 PackageManager 决定谁能接。
 */
const REAL_SCHEMES = new Set([
  'imeituan', 'diditaxi', 'xhsdiscover', 'androidamap', 'mcdapp', 'snssdk1128',
]);

// ---------------- 链接清洗（v2.9 保留：传输层卫生，不改语义） ----------------

/**
 * H5 链接清洗（原样透传的最后一道卫生检查，不改变语义只修传输层）：
 *  - http:// → 强制升级 https://（安卓 9+ 默认禁明文，明文链接直接黑屏——常见坑）；
 *  - 「www.x.com/path」裸域名（无协议头）→ 补 https://（残缺链接补全为合法 https）；
 *  - 相对路径（/pages/…）无法补全域名——前端禁止猜测拼接，原样返回（路由层如实拦截）；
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
  /** MCP id（注册表；日志用） */
  mcpId?: string;
  /** 注册表深链 scheme（原生 Intent 直抛给系统；Web 兜底时仅白名单直拉） */
  appLink?: string;
  /** 跳转 URL：MCP 官方返回（linkOverride）优先，其次注册表 webUrl —— 原样透传 */
  webUrl?: string;
  /** v3.1 目标 App 主包名（https 主动探测已装 → setPackage 强制拉起；服务端可配覆盖后合入） */
  pkg?: string;
  /** v3.1 备选包名（同应用双包名，探测逐个尝试） */
  pkgAlt?: string;
  /** v3.3 搜索词策略（机主令「拿到不可信的具体链接时，跳搜索词（永远有效）而不是跳
   *  链接本身（大概率死）」）：true = 主链接取 appLink（scheme 带搜索词，如小红书
   *  xhsdiscover://discover/search/?keyword=…），webUrl 降级为未装 App 的兜底。 */
  preferAppLink?: boolean;
}

/** v3.0 路由结果：一切交原生 Intent；Web 兜底只剩 scheme 探测 / 系统浏览器两态 */
export type CardLinkRoute =
  | { kind: 'native'; url: string; fallback: string }
  | { kind: 'web-scheme'; scheme: string; fallback: string }
  | { kind: 'web-browser'; url: string }
  | { kind: 'invalid'; raw: string };

/** 取 https(s) URL 的 host（去 www. 前缀；解析失败返回空） */
export function cardLinkHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** scheme 字符串（如 'imeituan://x'）的 scheme 名（'imeituan'）；非 scheme 返回 '' */
export function schemeNameOf(link: string): string {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec((link || '').trim());
  return m ? m[1].toLowerCase() : '';
}

/** 链接是否「可交给系统」：http(s) 或任意 scheme:// 形态（相对路径/空/纯文字都不算） */
function isActionableLink(u: string): boolean {
  return /^https?:\/\//i.test(u) || /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(u);
}

/**
 * v3.0 路由判定（纯函数）：
 * 1. 主链接（linkOverride/webUrl 优先，其次 appLink）清洗后非法 → invalid（前端拦截提示）；
 * 2. 合法 → native：url 原样 + fallback（https 兜底）交给原生 Intent；
 * 3. 原生不可用时 Web 兜底才分：白名单 scheme → web-scheme（1.5s 探测降级）；
 *    其余（https / 非白名单 scheme 有兜底）→ web-browser 系统浏览器直开。
 */
export function routeCardLink(input: CardLinkInput): CardLinkRoute {
  const webUrl = sanitizeCardLink((input.webUrl || '').trim());
  const appLink = (input.appLink || '').trim();
  const webIsHttp = /^https?:\/\//i.test(webUrl);

  // v3.3 搜索词策略：优先 appLink（scheme 带搜索词，永远有效），webUrl 只做未装 App
  // 的降级兜底——演示/不可信数据 MCP 绝不跳「具体链接」（大概率编的/404）
  if (input.preferAppLink && isActionableLink(appLink)) {
    return { kind: 'native', url: appLink, fallback: webIsHttp ? webUrl : '' };
  }

  // 主链接：webUrl（linkOverride 优先级在调用方已合并）> appLink
  const primary = webIsHttp ? webUrl : appLink && isActionableLink(appLink) ? appLink : '';
  const fallback = webIsHttp ? webUrl : '';

  if (!primary || !isActionableLink(primary)) {
    return { kind: 'invalid', raw: (input.webUrl || input.appLink || '').trim() };
  }
  return { kind: 'native', url: primary, fallback };
}

/** Web 兜底路由（纯函数）：原生桥不可用时才被消费（白名单 scheme 直拉优先于系统浏览器） */
export function routeWebFallback(input: CardLinkInput): CardLinkRoute {
  const webUrl = sanitizeCardLink((input.webUrl || '').trim());
  const appLink = (input.appLink || '').trim();
  const webIsHttp = /^https?:\/\//i.test(webUrl);

  // 白名单 scheme 优先：直拉（1.5s 探测在执行层；有 https 兜底则可降级）
  if (REAL_SCHEMES.has(schemeNameOf(appLink))) {
    return { kind: 'web-scheme', scheme: appLink, fallback: webIsHttp ? webUrl : '' };
  }
  // 其余：https 走系统浏览器
  if (webIsHttp) return { kind: 'web-browser', url: webUrl };
  // 非白名单 scheme / 相对路径：有 https 兜底开兜底，没有如实拦截
  if (webUrl && isActionableLink(webUrl)) return { kind: 'web-browser', url: webUrl };
  return { kind: 'invalid', raw: (input.webUrl || input.appLink || '').trim() };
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

/** 原生 openUrl 结果（Java NativePerceptionPlugin.openUrl 回执；fellBack/via 为 v3.1 字段） */
interface NativeOpenUrlResult {
  ok?: boolean;
  /** 主链接拉起失败后已自动降级打开 fallback（未装 App 场景） */
  fellBack?: boolean;
  /** v3.1 实际走通的通道：app=setPackage 强制拉起已装 App / browser=系统浏览器 / fallback=降级网页版 */
  via?: 'app' | 'browser' | 'fallback';
  reason?: string;
}

/**
 * Web 兜底 L1：scheme 直拉 + 1.5s 计时降级（机主令「拉起后1.5秒检测 app 仍在前台/
 * 界面无内容 → 自动用系统浏览器打开 fallback https 链接」——try-catch 覆盖不了
 * 「拉起成功但黑屏」，必须用计时检测）。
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
 * 执行卡片跳转（MCP 卡片点击入口·唯一收口）。
 * v3.1：①非法链接拦截提示「卡片链接已失效」→ ②原生 Intent（机主令「https 主动探测 +
 * setPackage」：原生层 queryIntentActivities 探测已装 App（包名映射表服务端可配）→
 * ACTION_VIEW + setPackage 强制拉起，不赌 App Links 自动验证；未装 → 系统浏览器开
 * fallback）→ ③拉起失败/降级后 Toast +【重试】【打开网页版】按钮（关4兜底闭环，无静默
 * 黑屏）→ ④原生桥不在场才走 Web 兜底（scheme 探测 / 系统浏览器）。
 * 常驻跳转日志（黑屏排查看 [card-link]）：最终执行哪级路由、哪个 URL/scheme、哪个包名。
 */
export function openCardLink(input: CardLinkInput): void {
  const route = routeCardLink(input);
  console.log(
    `[card-link] ${route.kind}${input.mcpId ? `(${input.mcpId})` : ''} → ` +
      (route.kind === 'native' || route.kind === 'web-scheme'
        ? `${'url' in route ? route.url : route.scheme}${route.fallback ? `（兜底 → ${route.fallback}）` : ''}${input.pkg ? `（pkg → ${input.pkg}${input.pkgAlt ? ` | ${input.pkgAlt}` : ''}）` : ''}`
        : route.kind === 'web-browser'
          ? route.url
          : `「${route.raw}」非法已拦截`),
  );

  // ① 非法/空链接：前置拦截，绝不让系统去消化坏链接
  if (route.kind === 'invalid') {
    toast('卡片链接已失效', { duration: 2600 });
    return;
  }

  // ② 原生 Intent（唯一主通道）：v3.1 包名映射透传给原生层做主动探测 + setPackage
  if (route.kind === 'native') {
    void (async () => {
      // v4.9.75 tsc 收口：filter(Boolean) 收窄不出 string[]（TS 推断不进隐式谓词）——显式类型守卫
      const r = (await nativeOpenUrl(route.url, route.fallback, [input.pkg, input.pkgAlt].filter((p): p is string => !!p))) as
        | NativeOpenUrlResult
        | null;
      if (r === null) {
        // 原生桥不在/旧 APK：Web 兜底（scheme 探测直拉 / 系统浏览器）
        const web = routeWebFallback(input);
        if (web.kind === 'web-scheme') {
          execSchemeRoute(web.scheme, web.fallback);
        } else if (web.kind === 'web-browser') {
          openInSystemBrowser(web.url);
        } else {
          toast('卡片链接已失效', { duration: 2600 });
        }
        return;
      }
      if (r.ok) {
        // v3.1 通道如实播报：已装 App 直进 App（不再落浏览器）；未装自动开网页版
        if (r.via === 'app') toast('已拉起对应 App', { duration: 1600 });
        else if (r.fellBack) toast('未安装对应应用，已为您打开网页版', { duration: 2600 });
        return;
      }
      // ③ 原生如实报失败（深链无 handler 且无兜底等）：Toast + 一键重试/换链路（关4兜底闭环）
      cardLinkFailedToast(input, r.reason === 'no-handler' ? '未安装对应应用，且卡片未提供网页版' : '未能打开对应应用，请稍后再试');
    })();
    return;
  }

  // ④ 纯 Web 环境兜底（routeCardLink 正常不产这两态，防御性保留）
  if (route.kind === 'web-scheme') {
    execSchemeRoute(route.scheme, route.fallback);
    return;
  }
  openInSystemBrowser(route.url);
}

/**
 * v3.1 关4兜底闭环（机主令「拉起失败和白屏时，要有 Toast 提示 + 一键重试/换链路按钮，
 * 无静默黑屏」）：拉起失败 → Toast 附【重试】（原链路重跳）与【打开网页版】
 * （换链路开 fallback）两枚操作按钮；无 fallback 时只给重试。
 */
function cardLinkFailedToast(input: CardLinkInput, message: string): void {
  const route = routeCardLink(input);
  const fallback = route.kind === 'native' || route.kind === 'web-scheme' ? route.fallback : '';
  const retry = (): void => {
    toast('正在重试…', { duration: 1200 });
    openCardLink(input);
  };
  toast(message, {
    duration: 4200,
    action: fallback
      ? {
          label: '打开网页版',
          onClick: (): void => {
            toast('正在打开网页版…', { duration: 1200 });
            openInSystemBrowser(fallback);
          },
        }
      : { label: '重试', onClick: retry },
  });
}

/**
 * 统一收口入口（机主令「抽一个公共的 openExternalCard(url, fallback)，所有
 * MCP 卡片按钮统一调用，禁止各卡片自己写跳转」）：
 * - url 为深链 scheme（imeituan:// 等非 http 协议）且给了 fallback → 原生 Intent
 *   拉起 + 未装 App 自动降级 fallback；
 * - url 为 https → 原样透传直接交给系统（系统自决拉起已装 App 或弹选择菜单，
 *   禁止改拼 scheme）。
 * 新卡片组件一律用它，不要自己 window.open / location.href。
 */
export function openExternalCard(url: string, fallback?: string, pkgs?: string[]): void {
  const u = (url || '').trim();
  const isDeepLink = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(u) && !/^https?:\/\//i.test(u);
  openCardLink(
    isDeepLink && fallback
      ? { appLink: u, webUrl: fallback, pkg: pkgs?.[0], pkgAlt: pkgs?.[1] }
      : { webUrl: u, pkg: pkgs?.[0], pkgAlt: pkgs?.[1] },
  );
}
